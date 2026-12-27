// MP4 書き出し。WebCodecs（mediabunny 経由）でブラウザ内でデコード→描画→エンコード→MP4化する。
import {
  AudioBufferSink,
  AudioBufferSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny'
import type { SourceInfo } from './media'
import { clipDuration, frameTimes, placement, type Clip } from './timeline'

export type QualityPreset = 'best' | 'balanced' | 'small'

export const QUALITY_PRESETS: Record<QualityPreset, { label: string; description: string; video: number; audioBitrate: number }> = {
  best: { label: '画質優先', description: '最も高い画質です。ファイルは大きめです。', video: 1, audioBitrate: 256_000 },
  balanced: { label: 'バランス', description: '画質とファイルの大きさの中間です。', video: 0.75, audioBitrate: 192_000 },
  small: { label: 'ファイルの小ささ優先', description: 'ファイルは最も小さく、劣化が見えます。', video: 0.5, audioBitrate: 128_000 },
}

export interface ExportSettings {
  width: number
  height: number
  quality: QualityPreset
  /** 音声を入れずに書き出す（音声を圧縮できないブラウザー向け） */
  dropAudio?: boolean
}

export interface ExportProgress {
  phase: 'preparing' | 'encoding' | 'finalizing'
  /** 0〜1 */
  ratio: number
  framesDone: number
  framesTotal: number
  /** 書き出し済みの出力時間（秒） */
  outputSeconds: number
}

export interface ExportResult {
  /** ダウンロード用 Blob（保存先を指定した場合は null） */
  blob: Blob | null
  size: number
  videoCodec: VideoCodec
  audioCodec: AudioCodec | null
  durationSec: number
}

export class ExportCancelledError extends Error {
  constructor() {
    super('書き出しを中止しました。')
    this.name = 'ExportCancelledError'
  }
}

export class ExportError extends Error {
  hint?: string
  /** 音声を圧縮できないときに立てる。画面は、音声なしで書き出すかを尋ねる */
  noAudioEncoder?: boolean
  constructor(message: string, hint?: string) {
    super(message)
    this.name = 'ExportError'
    this.hint = hint
  }
}

/** 偶数に丸める（H.264 は奇数サイズを扱えない） */
export const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** 出力解像度の候補（元の解像度を超えない） */
export function resolutionOptions(srcW: number, srcH: number) {
  const opts: { key: string; label: string; width: number; height: number }[] = [
    { key: 'original', label: `元の解像度（${srcW}×${srcH}）`, width: even(srcW), height: even(srcH) },
  ]
  const short = Math.min(srcW, srcH)
  for (const target of [2160, 1440, 1080, 720, 480]) {
    if (target >= short) continue
    const scale = target / short
    const w = even(srcW * scale)
    const h = even(srcH * scale)
    opts.push({ key: String(target), label: `${target}p（${w}×${h}）`, width: w, height: h })
  }
  return opts
}

/** タイムライン全体で必要なフレーム数を、クリップごとに求める */
export function framesForClip(c: Clip, fps: number) {
  return Math.max(1, Math.round(clipDuration(c) * fps))
}

export async function pickVideoCodec(width: number, height: number): Promise<VideoCodec | null> {
  // 互換性の高い H.264 を最優先。4K 超などで H.264 が使えない場合は HEVC → AV1 → VP9 の順で試す
  return getFirstEncodableVideoCodec(['avc', 'hevc', 'av1', 'vp9'], { width, height })
}

interface ExportArgs {
  source: SourceInfo
  clips: Clip[]
  settings: ExportSettings
  /** File System Access API で得た書き込み先。null ならメモリ上に作ってダウンロード */
  fileHandle: FileSystemFileHandle | null
  signal: AbortSignal
  onProgress: (p: ExportProgress) => void
}

export async function exportVideo({ source, clips, settings, fileHandle, signal, onProgress }: ExportArgs): Promise<ExportResult> {
  if (clips.length === 0) throw new ExportError('タイムラインにクリップがありません。', '元に戻すでクリップを戻してから書き出してください。')
  const fps = source.fps
  const { width, height } = settings
  const preset = QUALITY_PRESETS[settings.quality]
  const framesPerClip = clips.map((c) => framesForClip(c, fps))
  const framesTotal = framesPerClip.reduce((a, b) => a + b, 0)
  const durationSec = framesTotal / fps

  onProgress({ phase: 'preparing', ratio: 0, framesDone: 0, framesTotal, outputSeconds: 0 })

  // --- コーデック選択 ---
  const videoCodec = await pickVideoCodec(width, height)
  if (!videoCodec) {
    throw new ExportError(
      `${width}×${height}の映像を書き出せる形式が、このブラウザーにありません。`,
      '解像度を下げて、もう一度書き出してください。',
    )
  }

  let audioCodec: AudioCodec | null = null
  let audioTransform: { sampleRate?: number; numberOfChannels?: number } | undefined
  if (source.audioTrack && source.sampleRate && source.channels && !settings.dropAudio) {
    const channels = Math.min(2, source.channels)
    const rateOk = source.sampleRate === 44100 || source.sampleRate === 48000
    const sampleRate = rateOk ? source.sampleRate : 48000
    if (channels !== source.channels || sampleRate !== source.sampleRate) {
      audioTransform = { sampleRate, numberOfChannels: channels }
    }
    const q = new Quality({ bitrate: preset.audioBitrate })
    if (await canEncodeAudio('aac', { numberOfChannels: channels, sampleRate, quality: q })) audioCodec = 'aac'
    else if (await canEncodeAudio('opus', { numberOfChannels: channels, sampleRate: 48000, quality: q })) {
      audioCodec = 'opus'
      audioTransform = { sampleRate: 48000, numberOfChannels: channels }
    } else {
      const err = new ExportError(
        'このブラウザーでは音声を圧縮できないので、音声つきでは書き出せません。',
        '音声なしで書き出すか、パソコンのChromeで開き直してください。',
      )
      err.noAudioEncoder = true
      throw err
    }
  }

  // --- 出力先 ---
  const out: { writable: FileSystemWritableFileStream | null } = { writable: null }
  let target: BufferTarget | StreamTarget
  let bytesWritten = 0
  if (fileHandle) {
    // 保存先のファイルは、最初に書き込むときに開く。準備の途中で失敗しても、開いたままのファイルを残さないため
    const handle = fileHandle
    target = new StreamTarget(
      new WritableStream<StreamTargetChunk>({
        async write(chunk) {
          out.writable ??= await handle.createWritable()
          await out.writable.write({ type: 'write', position: chunk.position, data: chunk.data })
          bytesWritten = Math.max(bytesWritten, chunk.position + chunk.data.byteLength)
        },
      }),
      { chunked: true },
    )
  } else {
    target = new BufferTarget()
  }

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: fileHandle ? false : 'in-memory' }),
    target,
  })

  // --- 映像 ---
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new ExportError('書き出しの準備ができませんでした。', 'ほかのタブを閉じてから、もう一度書き出してください。')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const videoSource = new CanvasSource(canvas, {
    codec: videoCodec,
    quality: new Quality({ quality: preset.video }),
    keyFrameInterval: 2,
    latencyMode: 'quality',
  })
  output.addVideoTrack(videoSource, { frameRate: fps })

  let audioSource: AudioBufferSource | null = null
  if (audioCodec) {
    audioSource = new AudioBufferSource({
      codec: audioCodec,
      quality: new Quality({ bitrate: preset.audioBitrate }),
      transform: audioTransform,
    })
    output.addAudioTrack(audioSource)
  }

  // 映像・音声のどちらかが失敗したら、もう片方もすぐ止める
  let failed = false
  const checkAbort = () => {
    if (signal.aborted) throw new ExportCancelledError()
    if (failed) throw new Error('aborted due to sibling failure')
  }

  let framesDone = 0
  let lastReport = 0
  const report = (force = false) => {
    const now = performance.now()
    if (!force && now - lastReport < 100) return
    lastReport = now
    onProgress({
      phase: 'encoding',
      ratio: framesDone / framesTotal,
      framesDone,
      framesTotal,
      outputSeconds: framesDone / fps,
    })
  }

  const runVideo = async () => {
    const sink = new CanvasSink(source.videoTrack, { poolSize: 2 })
    const firstFrame = await source.videoTrack.getFirstTimestamp()
    let outIndex = 0
    for (let ci = 0; ci < clips.length; ci++) {
      const clip = clips[ci]
      const n = framesPerClip[ci]
      const times = frameTimes(clip, n, fps, firstFrame)
      const { dx, dy, dw, dh } = placement(width, height, clip.zoom, clip.panX, clip.panY)
      let lastCanvas: HTMLCanvasElement | OffscreenCanvas | null = null
      for await (const wrapped of sink.canvasesAtTimestamps(times)) {
        checkAbort()
        if (wrapped) lastCanvas = wrapped.canvas
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, width, height)
        if (lastCanvas) ctx.drawImage(lastCanvas, dx, dy, dw, dh)
        await videoSource.add(outIndex / fps, 1 / fps)
        outIndex++
        framesDone++
        report()
      }
    }
    videoSource.close()
  }

  const runAudio = async () => {
    if (!audioSource || !source.audioTrack) return
    const sink = new AudioBufferSink(source.audioTrack)
    const sr = source.audioTrack.sampleRate
    const ch = source.audioTrack.numberOfChannels

    const push = async (data: Float32Array[], frames: number) => {
      if (frames <= 0) return
      const ab = new AudioBuffer({ length: frames, numberOfChannels: ch, sampleRate: sr })
      for (let c = 0; c < ch; c++) ab.copyToChannel(data[c] as Float32Array<ArrayBuffer>, c)
      await audioSource!.add(ab)
    }
    const pushSilence = async (frames: number) => {
      const chunk = sr // 1秒ずつ
      while (frames > 0) {
        const n = Math.min(chunk, frames)
        await push(Array.from({ length: ch }, () => new Float32Array(n)), n)
        frames -= n
      }
    }

    for (let ci = 0; ci < clips.length; ci++) {
      const clip = clips[ci]
      // 映像のフレーム数と同じ長さにそろえて、クリップをまたいでも音ズレしないようにする
      const targetFrames = Math.round((framesPerClip[ci] / fps) * sr)
      let written = 0
      for await (const { buffer, timestamp } of sink.buffers(clip.srcStart, clip.srcEnd)) {
        checkAbort()
        const relStart = Math.round((timestamp - clip.srcStart) * sr)
        if (relStart > written) {
          const gap = Math.min(relStart, targetFrames) - written
          await pushSilence(gap)
          written += gap
        }
        if (written >= targetFrames) break
        const from = Math.max(0, written - relStart)
        const to = Math.min(buffer.length, targetFrames - relStart)
        if (to > from) {
          const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).subarray(from, to))
          await push(data, to - from)
          written += to - from
        }
        if (written >= targetFrames) break
      }
      checkAbort()
      if (written < targetFrames) await pushSilence(targetFrames - written)
    }
    audioSource.close()
  }

  try {
    await output.start()
    await Promise.all(
      [runVideo(), runAudio()].map((p) =>
        p.catch((e) => {
          failed = true
          throw e
        }),
      ),
    )
    checkAbort()
    report(true)
    onProgress({ phase: 'finalizing', ratio: 1, framesDone, framesTotal, outputSeconds: durationSec })
    await output.finalize()
    if (out.writable) await out.writable.close()
  } catch (e) {
    try {
      if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel()
    } catch {
      /* noop */
    }
    try {
      await out.writable?.abort()
    } catch {
      /* noop */
    }
    if (e instanceof ExportCancelledError || signal.aborted) throw new ExportCancelledError()
    throw toExportError(e)
  }

  if (target instanceof BufferTarget) {
    const buf = target.buffer
    if (!buf) throw new ExportError('書き出した動画が空でした。', 'もう一度書き出してください。')
    return { blob: new Blob([buf], { type: 'video/mp4' }), size: buf.byteLength, videoCodec, audioCodec, durationSec }
  }
  return { blob: null, size: bytesWritten, videoCodec, audioCodec, durationSec }
}

function toExportError(e: unknown): ExportError {
  if (e instanceof ExportError) return e
  console.error(e)
  const msg = e instanceof Error ? e.message : String(e)
  if (e instanceof RangeError || /allocation|out of memory|Array buffer/i.test(msg)) {
    return new ExportError(
      'メモリが足りず、書き出しを続けられませんでした。',
      '保存方法を「保存先を選んでから書き出す」にすると、メモリの使用量を抑えられます。解像度や画質を下げる、ほかのタブを閉じる方法もあります。',
    )
  }
  if (/decod/i.test(msg)) {
    return new ExportError('元の動画を読む途中で失敗しました。', '元の動画の一部が壊れている可能性があります。範囲を変えるか、別のファイルで書き出してください。')
  }
  if (/encod/i.test(msg)) {
    return new ExportError('動画を圧縮し直す途中で失敗しました。', '解像度か画質を変えて、もう一度書き出してください。')
  }
  return new ExportError('書き出せませんでした。', '解像度か画質を変えて、もう一度書き出してください。')
}
