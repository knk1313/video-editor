import { useEffect, useMemo, useRef, useState } from 'react'
import { Banner, Button, Dialog, Field, LinkButton, Progress, Radio, RadioGroup, Select } from '@knk1313/plain-ui/components'
import {
  ExportCancelledError,
  ExportError,
  QUALITY_PRESETS,
  exportVideo,
  framesForClip,
  pickVideoCodec,
  resolutionOptions,
  type ExportProgress,
  type ExportResult,
  type QualityPreset,
} from '../lib/exporter'
import { codecLabel, type SourceInfo } from '../lib/media'
import type { Clip } from '../lib/timeline'
import { formatBytes, formatDurationJa, formatTime } from '../lib/format'
import { canPickFile, getHostSaver, inFrame, saveErrorMessage, type HostSaver } from '../lib/save'

interface Props {
  open: boolean
  source: SourceInfo
  clips: Clip[]
  onClose: () => void
  onBusyChange: (busy: boolean) => void
}

type State =
  | { kind: 'settings'; notice?: string }
  | { kind: 'running'; progress: ExportProgress; startedAt: number }
  | { kind: 'done'; result: ExportResult; url: string | null; fileName: string; elapsed: number; saveStatus?: 'saving' | 'saved' | { error: string } }
  | { kind: 'error'; message: string; hint?: string; noAudioEncoder?: boolean }


export function ExportDialog({ open, source, clips, onClose, onBusyChange }: Props) {
  const resOptions = useMemo(() => resolutionOptions(source.width, source.height), [source])
  const [resKey, setResKey] = useState('original')
  const [quality, setQuality] = useState<QualityPreset>('best')
  const [saveMode, setSaveMode] = useState<'pick' | 'download'>(canPickFile ? 'pick' : 'download')
  const [state, setState] = useState<State>({ kind: 'settings' })
  const [plannedCodec, setPlannedCodec] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const [now, setNow] = useState(() => performance.now())
  // claude.ai のページの中では、downloads 機能で保存する
  const [hostSaver, setHostSaver] = useState<HostSaver | null | 'loading'>(inFrame ? 'loading' : null)
  useEffect(() => {
    if (!inFrame) return
    let alive = true
    getHostSaver().then((sv) => alive && setHostSaver(sv))
    return () => {
      alive = false
    }
  }, [])

  const res = resOptions.find((r) => r.key === resKey) ?? resOptions[0]
  const framesTotal = clips.reduce((s, c) => s + framesForClip(c, source.fps), 0)
  const outDuration = framesTotal / source.fps
  const fileName = `${source.file.name.replace(/\.[^.]+$/, '')}_edited.mp4`
  const running = state.kind === 'running'

  useEffect(() => {
    let alive = true
    pickVideoCodec(res.width, res.height).then((c) => alive && setPlannedCodec(c ?? 'none'))
    return () => {
      alive = false
    }
  }, [res.width, res.height])

  useEffect(() => {
    if (!running) return
    const id = setInterval(() => setNow(performance.now()), 500)
    return () => clearInterval(id)
  }, [running])

  useEffect(() => onBusyChange(running), [running, onBusyChange])

  // 閉じたら設定の画面に戻す（描画の中で直す）
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open && !running) setState({ kind: 'settings' })
  }

  useEffect(() => () => abortRef.current?.abort(), [])

  useEffect(() => {
    if (state.kind === 'done' && state.url) {
      const url = state.url
      return () => URL.revokeObjectURL(url)
    }
  }, [state])

  const start = async (dropAudio = false) => {
    let handle: FileSystemFileHandle | null = null
    if (saveMode === 'pick') {
      try {
        handle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'MP4の動画', accept: { 'video/mp4': ['.mp4'] } }],
        })
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return // 保存先を選ぶのをやめた
        setState({ kind: 'error', message: '保存先を選べませんでした。', hint: '保存方法を「書き出した後にダウンロードする」に変えて、もう一度書き出してください。' })
        return
      }
    }
    const ac = new AbortController()
    abortRef.current = ac
    const startedAt = performance.now()
    setNow(startedAt)
    setState({ kind: 'running', startedAt, progress: { phase: 'preparing', ratio: 0, framesDone: 0, framesTotal, outputSeconds: 0 } })
    try {
      const result = await exportVideo({
        source,
        clips,
        settings: { width: res.width, height: res.height, quality, dropAudio },
        fileHandle: handle,
        signal: ac.signal,
        onProgress: (progress) => setState((s) => (s.kind === 'running' ? { ...s, progress } : s)),
      })
      const url = result.blob ? URL.createObjectURL(result.blob) : null
      setState({ kind: 'done', result, url, fileName: handle?.name ?? fileName, elapsed: (performance.now() - startedAt) / 1000 })
      if (url && !inFrame) {
        const a = document.createElement('a')
        a.href = url
        a.download = fileName
        a.click()
      }
    } catch (e) {
      if (e instanceof ExportCancelledError) {
        setState({
          kind: 'settings',
          notice: handle
            ? `書き出しを中止しました。保存先に作られた ${handle.name} は途中までの内容なので、削除してください。`
            : '書き出しを中止しました。',
        })
      } else if (e instanceof ExportError) {
        setState({ kind: 'error', message: e.message, hint: e.hint, noAudioEncoder: e.noAudioEncoder })
      } else {
        setState({ kind: 'error', message: '書き出せませんでした。', hint: '解像度か画質を変えて、もう一度書き出してください。' })
        console.error(e)
      }
    } finally {
      abortRef.current = null
    }
  }

  const saveToHost = async () => {
    if (state.kind !== 'done' || !state.result.blob || !hostSaver || hostSaver === 'loading') return
    const blob = state.result.blob
    setState((s) => (s.kind === 'done' ? { ...s, saveStatus: 'saving' } : s))
    try {
      await hostSaver.save({ filename: fileName, data: blob })
      setState((s) => (s.kind === 'done' ? { ...s, saveStatus: 'saved' } : s))
    } catch (e) {
      const msg = saveErrorMessage(e)
      setState((s) => (s.kind === 'done' ? { ...s, saveStatus: msg ? { error: msg } : undefined } : s))
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="MP4に書き出す" pending={running}>
      <div className="space-y-6">
        {state.kind === 'settings' && (
          <>
            <div className="max-h-[calc(100dvh-14rem)] space-y-6 overflow-y-auto">
            {state.notice && <Banner variant="warning">{state.notice}</Banner>}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-muted p-4 text-sm">
              <dt className="text-muted-foreground">出力の長さ</dt>
              <dd className="font-medium tabular-nums">
                {formatTime(outDuration)}（{clips.length}クリップ）
              </dd>
              <dt className="text-muted-foreground">フレームレート</dt>
              <dd className="font-medium tabular-nums">{source.fps.toFixed(source.fps % 1 ? 2 : 0)} fps</dd>
              <dt className="text-muted-foreground">映像と音声の形式</dt>
              <dd className="font-medium">
                {plannedCodec === null ? '確認中' : plannedCodec === 'none' ? '書き出せない解像度' : codecLabel(plannedCodec)}、
                {source.audioTrack ? 'AAC' : '音声なし'}
              </dd>
            </dl>

            <RadioGroup legend="画質" name="quality" value={quality} onChange={(v) => setQuality(v as QualityPreset)}>
              {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((k) => (
                <Radio key={k} value={k}>
                  <span className="font-medium">{QUALITY_PRESETS[k].label}</span>
                  <span className="block text-sm leading-relaxed text-muted-foreground">{QUALITY_PRESETS[k].description}</span>
                </Radio>
              ))}
            </RadioGroup>

            <Field id="resolution" label="解像度">
              <Select value={resKey} onChange={(e) => setResKey(e.target.value)}>
                {resOptions.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </Field>

            {canPickFile && (
              <RadioGroup legend="保存方法" name="save-mode" value={saveMode} onChange={(v) => setSaveMode(v as 'pick' | 'download')}>
                <Radio value="pick">
                  <span className="font-medium">保存先を選んでから書き出す</span>
                  <span className="block text-sm leading-relaxed text-muted-foreground">ディスクへ直接書き込むので、メモリの使用量を抑えられます。</span>
                </Radio>
                <Radio value="download">
                  <span className="font-medium">書き出した後にダウンロードする</span>
                  <span className="block text-sm leading-relaxed text-muted-foreground">書き出しが終わるまで、動画の全体をメモリに置きます。</span>
                </Radio>
              </RadioGroup>
            )}
            {inFrame && hostSaver === null && (
              <Banner variant="warning">この画面では、書き出した動画を保存できません。パソコンのブラウザーで開き直すと保存できます。</Banner>
            )}

            <Banner variant="info">
              <p className="leading-relaxed">
                書き出すときは映像と音声を圧縮し直す（再エンコード）ので、カットだけの編集でも、元の動画とまったく同じ画質にはなりません。
              </p>
              {source.audioUndecodable && (
                <p className="leading-relaxed">元の動画の音声（{codecLabel(source.audioCodec)}）はこのブラウザーで読めないので、音声なしで書き出します。</p>
              )}
            </Banner>

            </div>
            <div className="flex justify-end gap-2">
              <Button onClick={onClose}>閉じる</Button>
              <Button variant="primary" onClick={() => start()} disabled={plannedCodec === 'none' || clips.length === 0}>
                書き出す
              </Button>
            </div>
          </>
        )}

        {state.kind === 'running' && (
          <>
            <ProgressView progress={state.progress} startedAt={state.startedAt} now={now} />
            <p className="text-sm leading-relaxed text-muted-foreground">
              かかる時間は、解像度、長さ、端末の性能で変わります。書き出している間は、このタブを閉じないでください。タブを裏に回すと遅くなることがあります。
            </p>
            <div className="flex flex-col gap-2 *:w-full md:flex-row md:justify-end md:*:w-auto">
              <Button onClick={() => abortRef.current?.abort()}>書き出しを中止する</Button>
            </div>
          </>
        )}

        {state.kind === 'done' && (
          <>
            <Banner variant="success">
              <p>
                {state.fileName}を書き出しました（{formatDurationJa(state.elapsed)}）。
              </p>
            </Banner>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">ファイルの大きさ</dt>
              <dd className="tabular-nums">{formatBytes(state.result.size)}</dd>
              <dt className="text-muted-foreground">長さ</dt>
              <dd className="tabular-nums">{formatTime(state.result.durationSec)}</dd>
              <dt className="text-muted-foreground">形式</dt>
              <dd>
                MP4（映像は{codecLabel(state.result.videoCodec)}、{state.result.audioCodec ? `音声は${codecLabel(state.result.audioCodec)}` : '音声なし'}）
              </dd>
              {!inFrame && (
                <>
                  <dt className="text-muted-foreground">保存先</dt>
                  <dd>{state.url ? 'ブラウザーのダウンロードのフォルダー' : '選んだ保存先'}</dd>
                </>
              )}
            </dl>
            {inFrame && hostSaver === null && (
              <Banner variant="warning">この画面では動画を保存できません。パソコンのブラウザーで開き直してください。</Banner>
            )}
            {inFrame && typeof state.saveStatus === 'object' && <Banner variant="danger">{state.saveStatus.error}</Banner>}
            {inFrame && state.saveStatus === 'saved' && <Banner variant="success">動画を保存しました。</Banner>}
            <div className="flex flex-col gap-2 *:w-full md:flex-row md:flex-wrap md:justify-end md:*:w-auto">
              {state.url && !inFrame && (
                <LinkButton href={state.url} download={state.fileName}>
                  もう一度ダウンロードする
                </LinkButton>
              )}
              <Button onClick={() => setState({ kind: 'settings' })}>設定を変えて書き出す</Button>
              {inFrame && hostSaver !== null ? (
                <>
                  <Button onClick={onClose}>閉じる</Button>
                  <Button
                    variant="primary"
                    onClick={saveToHost}
                    pending={state.saveStatus === 'saving' || hostSaver === 'loading'}
                    pendingLabel={hostSaver === 'loading' ? '準備中' : '保存中'}
                  >
                    動画を保存する
                  </Button>
                </>
              ) : (
                <Button variant="primary" onClick={onClose}>
                  閉じる
                </Button>
              )}
            </div>
          </>
        )}

        {state.kind === 'error' && (
          <>
            <Banner variant="danger">
              <p className="font-medium">{state.message}</p>
              {state.hint && <p className="leading-relaxed">{state.hint}</p>}
            </Banner>
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={onClose}>閉じる</Button>
              {state.noAudioEncoder ? (
                <>
                  <Button onClick={() => setState({ kind: 'settings' })}>設定に戻る</Button>
                  <Button variant="primary" onClick={() => start(true)}>
                    音声なしで書き出す
                  </Button>
                </>
              ) : (
                <Button variant="primary" onClick={() => setState({ kind: 'settings' })}>
                  設定に戻る
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}

function ProgressView({ progress, startedAt, now }: { progress: ExportProgress; startedAt: number; now: number }) {
  const elapsed = (now - startedAt) / 1000
  const ratio = progress.ratio
  // 2秒たつまでは、見積もりがぶれるので出さない
  const remaining = elapsed >= 2 && ratio > 0.02 ? (elapsed / ratio) * (1 - ratio) : null
  const speed = elapsed >= 2 ? progress.outputSeconds / elapsed : null
  const label = progress.phase === 'preparing' ? '書き出しの準備中' : progress.phase === 'finalizing' ? 'ファイルを仕上げています' : '書き出し中'
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p id="export-progress-label" className="text-sm font-medium" aria-live="polite">
          {label}
        </p>
        {progress.phase === 'encoding' ? (
          <Progress aria-labelledby="export-progress-label" value={progress.framesDone} max={progress.framesTotal} showValue />
        ) : (
          <Progress aria-labelledby="export-progress-label" />
        )}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">フレーム</dt>
        <dd className="tabular-nums">
          {progress.framesDone.toLocaleString()} / {progress.framesTotal.toLocaleString()}
        </dd>
        <dt className="text-muted-foreground">書き出した位置</dt>
        <dd className="tabular-nums">{formatTime(progress.outputSeconds)}</dd>
        <dt className="text-muted-foreground">経過時間</dt>
        <dd className="tabular-nums">{formatDurationJa(elapsed)}</dd>
        <dt className="text-muted-foreground">残りの時間</dt>
        <dd className="tabular-nums">{remaining === null ? '計測中' : `約${formatDurationJa(remaining)}`}</dd>
        <dt className="text-muted-foreground">速さ</dt>
        <dd className="tabular-nums">{speed === null ? '計測中' : `再生の${speed.toFixed(1)}倍`}</dd>
      </dl>
    </div>
  )
}
