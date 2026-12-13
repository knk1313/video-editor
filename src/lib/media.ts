// 入力動画の解析。ファイルはブラウザ内で読むだけで、どこにも送信しない。
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny'

export interface SourceInfo {
  file: File
  input: Input
  videoTrack: InputVideoTrack
  audioTrack: InputAudioTrack | null
  /** 音声トラックはあるがデコードできない場合 true */
  audioUndecodable: boolean
  duration: number
  /** 表示上の幅・高さ（回転メタデータ適用後） */
  width: number
  height: number
  fps: number
  videoCodec: string | null
  audioCodec: string | null
  sampleRate: number | null
  channels: number | null
  /** 映像のおおよそのビットレート（bps） */
  videoBitrate: number | null
  containerName: string
}

export class MediaError extends Error {
  hint?: string
  constructor(message: string, hint?: string) {
    super(message)
    this.name = 'MediaError'
    this.hint = hint
  }
}

const CODEC_LABEL: Record<string, string> = {
  avc: 'H.264',
  hevc: 'H.265 / HEVC',
  vp8: 'VP8',
  vp9: 'VP9',
  av1: 'AV1',
  aac: 'AAC',
  opus: 'Opus',
  mp3: 'MP3',
  vorbis: 'Vorbis',
  flac: 'FLAC',
}
export const codecLabel = (c: string | null) => (c ? (CODEC_LABEL[c] ?? c.toUpperCase()) : '不明')

/** フレームレートを 23.976 / 29.97 などの一般的な値に寄せる */
function normalizeFps(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 30
  const common = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 90, 100, 120000 / 1001, 120]
  // 最も近い一般的な値を選ぶ（2% 以内のときだけ）。
  // スマートフォンの動画のようにフレームの間隔が揺れる動画は、平均が 29.5 などになるので、近い一般的な値に寄せる
  let best = raw
  let bestErr = 0.02
  for (const c of common) {
    const err = Math.abs(raw - c) / c
    if (err < bestErr) {
      bestErr = err
      best = c
    }
  }
  return best === raw ? Math.min(120, Math.max(1, Math.round(raw * 100) / 100)) : best
}

export async function loadSource(file: File): Promise<SourceInfo> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    let containerName = ''
    try {
      const format = await input.getFormat()
      containerName = format.name
    } catch {
      throw new MediaError(
        `「${file.name}」は開けない形式です。`,
        'MP4、MOV、WebM、MKVの動画のファイルを選んでください。',
      )
    }

    const videoTrack = await input.getPrimaryVideoTrack()
    if (!videoTrack) {
      throw new MediaError('このファイルには映像が入っていません。', '映像の入った動画のファイルを選んでください。')
    }
    const videoCodec = await videoTrack.getCodec()
    if (!(await videoTrack.canDecode())) {
      throw new MediaError(
        `この動画の映像の形式（${codecLabel(videoCodec)}）は、このブラウザーで読めません。`,
        'H.264、HEVC、VP9、AV1の動画を選ぶか、ほかのアプリでH.264のMP4に変換してから開いてください。ProResには対応していません。',
      )
    }

    let audioTrack = await input.getPrimaryAudioTrack()
    let audioUndecodable = false
    let audioCodec: string | null = null
    if (audioTrack) {
      audioCodec = await audioTrack.getCodec()
      if (!(await audioTrack.canDecode())) {
        audioUndecodable = true
        audioTrack = null
      }
    }

    const duration = await videoTrack.computeDuration()
    if (!(duration > 0)) {
      throw new MediaError('動画の長さを読み取れませんでした。', 'ファイルが壊れていないか確かめて、別のファイルを開いてください。')
    }
    const stats = await videoTrack.computePacketStats(120)
    const width = await videoTrack.getDisplayWidth()
    const height = await videoTrack.getDisplayHeight()

    return {
      file,
      input,
      videoTrack,
      audioTrack,
      audioUndecodable,
      duration,
      width,
      height,
      fps: normalizeFps(stats.averagePacketRate),
      videoCodec,
      audioCodec,
      sampleRate: audioTrack ? audioTrack.sampleRate : null,
      channels: audioTrack ? audioTrack.numberOfChannels : null,
      videoBitrate: Number.isFinite(stats.averageBitrate) ? stats.averageBitrate : null,
      containerName,
    }
  } catch (e) {
    input.dispose()
    if (e instanceof MediaError) throw e
    console.error(e)
    throw new MediaError('動画を読み込めませんでした。', 'ファイルが壊れていないか確かめて、もう一度開いてください。')
  }
}

export interface Thumbnail {
  time: number
  url: string
}

/** タイムライン表示用の小さなサムネイルを作る */
export async function generateThumbnails(
  src: SourceInfo,
  height: number,
  isCancelled: () => boolean,
  onThumb: (t: Thumbnail) => void,
): Promise<void> {
  const count = Math.min(120, Math.max(10, Math.ceil(src.duration / 2)))
  const step = src.duration / count
  const times = Array.from({ length: count }, (_, i) => i * step + step / 2)
  const sink = new CanvasSink(src.videoTrack, {
    height,
    width: Math.round((height * src.width) / src.height),
    fit: 'fill',
    poolSize: 1,
  })
  let i = 0
  for await (const wrapped of sink.canvasesAtTimestamps(times)) {
    if (isCancelled()) return
    const time = times[i++]
    if (!wrapped) continue
    const canvas = wrapped.canvas
    const blob =
      canvas instanceof OffscreenCanvas
        ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })
        : await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.75))
    if (blob) onThumb({ time, url: URL.createObjectURL(blob) })
  }
}

export interface Waveform {
  /** 区間ごとの音の大きさ（0〜1） */
  peaks: Float32Array
  /** 1区間の長さ（秒） */
  bucket: number
}

/** タイムラインに描く音の波形。区間ごとの最大の振幅を求める */
export async function generateWaveform(src: SourceInfo, isCancelled: () => boolean): Promise<Waveform | null> {
  if (!src.audioTrack) return null
  const bucket = 0.02
  const peaks = new Float32Array(Math.ceil(src.duration / bucket) + 1)
  const sink = new AudioBufferSink(src.audioTrack)
  for await (const { buffer, timestamp } of sink.buffers()) {
    if (isCancelled()) return null
    const sr = buffer.sampleRate
    const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
    const n = buffer.length
    for (let i = 0; i < n; i += 4) {
      // 4サンプルおきに見れば足りる
      let v = 0
      for (const d of chans) v = Math.max(v, Math.abs(d[i]))
      const b = Math.floor((timestamp + i / sr) / bucket)
      if (b >= 0 && b < peaks.length && v > peaks[b]) peaks[b] = v
    }
  }
  // いちばん大きい音が上端に届くようにそろえる。平方根で、小さな声の部分も見えるようにする
  let max = 0
  for (const v of peaks) max = Math.max(max, v)
  if (max > 0) for (let i = 0; i < peaks.length; i++) peaks[i] = Math.sqrt(Math.min(1, peaks[i] / max))
  return { peaks, bucket }
}
