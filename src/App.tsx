import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Accordion, AccordionItem, Badge, Banner, Button, CloseButton, ConfirmDialog, EmptyState, Spinner, Tooltip, useToast } from '@knk1313/plain-ui/components'
import {
  DownloadIcon,
  FilmIcon,
  FolderOpenIcon,
  LockIcon,
} from '@knk1313/plain-ui/icons'
import { Timeline } from './components/Timeline'
import { ClipAdjustPanel, Inspector } from './components/Inspector'
import { ExportDialog } from './components/ExportDialog'
import { EditToolbar } from './components/EditToolbar'
import { Transport } from './components/Transport'
import { usePlayback } from './hooks/usePlayback'
import { MediaError, codecLabel, generateThumbnails, generateWaveform, loadSource, type SourceInfo, type Thumbnail, type Waveform } from './lib/media'
import {
  createInitialClips,
  deleteRange,
  keepRange,
  locate,
  moveClip,
  removeClip,
  splitAt,
  splitRange,
  totalDuration,
  trimClip,
  updateClip,
  type Clip,
  type Range,
} from './lib/timeline'
import { formatTime } from './lib/format'

interface AppError {
  title: string
  message: string
  hint?: string
}

interface History {
  past: Clip[][]
  present: Clip[]
  future: Clip[][]
  lastKey: string | null
  lastAt: number
}

const emptyHistory: History = { past: [], present: [], future: [], lastKey: null, lastAt: 0 }

/** 画面の幅の条件に合うか。構成を切り替えるところ（1024px）だけで使う */
function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const on = () => setMatch(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [query])
  return match
}

export default function App() {
  const [source, setSource] = useState<SourceInfo | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const [error, setError] = useState<AppError | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [hist, setHist] = useState<History>(emptyHistory)
  const clips = hist.present
  const [range, setRange] = useState<Range | null>(null)
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [pps, setPps] = useState(50)
  const [thumbnails, setThumbnails] = useState<Thumbnail[]>([])
  const [waveform, setWaveform] = useState<Waveform | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [adjustOpen, setAdjustOpen] = useState(false)
  const [muted, setMuted] = useState(false)
  const isWide = useMediaQuery('(min-width: 1024px)')
  const showToast = useToast()
  const undo = useCallback(() => {
    setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], lastKey: null, lastAt: 0 } : h))
  }, [])
  // 削除の後に「元に戻す」を出す。狭い画面では、下のツールバーを隠してしまうので出さない（再生の行に元に戻すがある）
  const toast = useCallback(
    (message: string) => {
      if (window.matchMedia('(min-width: 1024px)').matches) showToast(message, { action: { label: '元に戻す', onClick: undo } })
    },
    [showToast, undo],
  )
  const finePointer = useMediaQuery('(pointer: fine)')

  const fileInputRef = useRef<HTMLInputElement>(null)
  const timelineBoxRef = useRef<HTMLDivElement>(null)
  const thumbJob = useRef(0)

  const fps = source?.fps ?? 30
  const { playhead, setPlayhead, playing, previewError, setPreviewError, play, pause, seek, syncVideoTo, activeVid, videoProps } = usePlayback(clips, fps)
  const total = useMemo(() => totalDuration(clips), [clips])
  const current = locate(clips, playhead)
  const currentClip = current ? clips[current.index] : null
  const selectedIndex = clips.findIndex((c) => c.id === selectedClipId)
  const selectedClip = selectedIndex >= 0 ? clips[selectedIndex] : null

  // ------------------------------------------------------------------
  // 履歴つきの編集
  // ------------------------------------------------------------------
  /** key が直前と同じなら1つの操作としてまとめる（スライダーやドラッグ用） */
  const commit = useCallback((fn: (c: Clip[]) => Clip[], key?: string) => {
    setHist((h) => {
      const next = fn(h.present)
      if (next === h.present) return h
      const now = performance.now()
      if (key && key === h.lastKey && now - h.lastAt < 1500) {
        return { ...h, present: next, lastAt: now }
      }
      return { past: [...h.past.slice(-99), h.present], present: next, future: [], lastKey: key ?? null, lastAt: now }
    })
  }, [])

  const redo = useCallback(() => {
    setHist((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), lastKey: null, lastAt: 0 } : h))
  }, [])

  // ------------------------------------------------------------------
  // 再生制御
  // ------------------------------------------------------------------

  // 編集でクリップが変わったら、再生位置、範囲、選択を新しい長さに収める（描画の中で直す）
  const [prevClips, setPrevClips] = useState(clips)
  if (clips !== prevClips) {
    setPrevClips(clips)
    if (playhead > total) setPlayhead(total)
    if (range && range.start >= total) setRange(null)
    else if (range && range.end > total) setRange({ ...range, end: total })
    if (selectedClipId && !clips.some((c) => c.id === selectedClipId)) setSelectedClipId(null)
  }

  // 編集でクリップが変わったら、再生を止めて、プレビューの動画を再生位置に合わせ直す
  useEffect(() => {
    if (!source) return
    pause()
    syncVideoTo(Math.min(playhead, totalDuration(clips)), clips)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips])

  // ------------------------------------------------------------------
  // ファイル読み込み
  // ------------------------------------------------------------------
  // 読み込みの後片付けに使う値。読み込みが重なっても、いちばん新しいものだけを使い、古いものは確実に片付ける
  const loadSeq = useRef(0)
  const sourceRef = useRef<SourceInfo | null>(null)
  const videoUrlRef = useRef<string | null>(null)
  /** 今の動画のために作ったサムネイルの URL（画面にまだ出していないものも含む） */
  const thumbUrlsRef = useRef<string[]>([])

  const loadFile = useCallback(
    async (file: File) => {
      if (exporting) return
      const seq = ++loadSeq.current
      pause()
      setError(null)
      setWarning(null)
      setPreviewError(null)
      setLoading(`「${file.name}」を読み込んでいます`)
      try {
        const info = await loadSource(file)
        if (seq !== loadSeq.current) {
          // 読み込みの途中で、別のファイルが選ばれた
          info.input.dispose()
          return
        }
        // 前の動画の後片付け（サムネイルと波形の作成も止める）
        thumbJob.current++
        sourceRef.current?.input.dispose()
        thumbUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
        thumbUrlsRef.current = []
        if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current)

        const url = URL.createObjectURL(file)
        sourceRef.current = info
        videoUrlRef.current = url
        setSource(info)
        setVideoUrl(url)
        setHist({ ...emptyHistory, present: createInitialClips(info.duration) })
        setPlayhead(0)
        setRange(null)
        setSelectedClipId(null)
        setThumbnails([])

        const warns: string[] = []
        if (info.duration > 5 * 60 + 1) warns.push(`この動画の長さは${formatTime(info.duration)}で、想定の5分を超えています。書き出しに時間とメモリを多く使います。`)
        if (info.width * info.height > 3840 * 2160) warns.push('4Kを超える解像度なので、処理に時間がかかります。書き出すときに解像度を下げられます。')
        if (info.audioUndecodable) warns.push(`この動画の音声（${codecLabel(info.audioCodec)}）はこのブラウザーで読めないので、音声なしで書き出します。`)
        setWarning(warns.length ? warns.join(' ') : null)

        // サムネイルと音の波形は裏で作る
        const job = ++thumbJob.current
        const cancelled = () => job !== thumbJob.current
        setWaveform(null)
        generateWaveform(info, cancelled)
          .then((wf) => !cancelled() && setWaveform(wf))
          .catch(() => {
            /* 波形は無くても編集できる */
          })
        const list: Thumbnail[] = []
        generateThumbnails(info, 96, cancelled, (t) => {
          if (cancelled()) {
            URL.revokeObjectURL(t.url) // 別の動画に替わった後にできたもの
            return
          }
          thumbUrlsRef.current.push(t.url)
          list.push(t)
          if (list.length % 6 === 0) setThumbnails([...list])
        })
          .then(() => !cancelled() && setThumbnails([...list]))
          .catch(() => {
            /* サムネイルは無くても編集できる */
          })
      } catch (e) {
        if (seq !== loadSeq.current) return
        if (e instanceof MediaError) setError({ title: '動画を読み込めませんでした', message: e.message, hint: e.hint })
        else setError({ title: '動画を読み込めませんでした', message: 'もう一度開いてください。' })
      } finally {
        if (seq === loadSeq.current) setLoading(null)
      }
    },
    [exporting, pause, setPlayhead, setPreviewError],
  )

  // 編集中に別の動画を開くときは、編集の内容が消えることを確かめる
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const openFile = useCallback(
    (file: File) => {
      if (exporting) return
      if (source) setPendingFile(file)
      else loadFile(file)
    },
    [exporting, source, loadFile],
  )

  // ページを閉じると編集内容が消えることを警告
  useEffect(() => {
    if (!source) return
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [source])

  // ------------------------------------------------------------------
  // 編集コマンド
  // ------------------------------------------------------------------
  const cmdSplit = useCallback(() => {
    if (range && range.end > range.start) commit((c) => splitRange(c, range, fps))
    else commit((c) => splitAt(c, playhead, fps))
  }, [range, playhead, fps, commit])

  const cmdDeleteRange = useCallback(() => {
    if (!range || range.end <= range.start) return
    commit((c) => deleteRange(c, range, fps))
    setPlayhead(range.start)
    setRange(null)
    toast('範囲を削除しました。')
  }, [range, fps, commit, setPlayhead, toast])

  const cmdKeepRange = useCallback(() => {
    if (!range || range.end <= range.start) return
    commit((c) => keepRange(c, range, fps))
    setPlayhead(0)
    setRange(null)
    toast('範囲の外を削除しました。')
  }, [range, fps, commit, setPlayhead, toast])

  const cmdDeleteClip = useCallback(() => {
    if (!selectedClipId) return
    const n = clips.findIndex((c) => c.id === selectedClipId) + 1
    commit((c) => removeClip(c, selectedClipId))
    setSelectedClipId(null)
    toast(`クリップ #${n} を削除しました。`)
  }, [selectedClipId, clips, commit, toast])

  const cmdMoveSelected = useCallback(
    (dir: -1 | 1) => {
      if (selectedIndex < 0) return
      commit((c) => moveClip(c, selectedIndex, selectedIndex + dir))
    },
    [selectedIndex, commit],
  )

  const setIn = useCallback(() => setRange((r) => ({ start: playhead, end: r && r.end > playhead ? r.end : total })), [playhead, total])
  const setOut = useCallback(() => setRange((r) => ({ start: r && r.start < playhead ? r.start : 0, end: playhead })), [playhead])

  const fitTimeline = useCallback(() => {
    const boxW = timelineBoxRef.current?.clientWidth ?? 1000
    if (total > 0) setPps(Math.min(400, Math.max(2, (boxW - 80) / total)))
  }, [total])

  // 動画を開いたら、タイムラインが描かれた後に全体が収まる倍率にする
  useEffect(() => {
    if (!source) return
    const id = requestAnimationFrame(() => {
      const boxW = timelineBoxRef.current?.clientWidth ?? 1000
      setPps(Math.min(400, Math.max(2, (boxW - 80) / source.duration)))
    })
    return () => cancelAnimationFrame(id)
  }, [source])

  // ------------------------------------------------------------------
  // キーボードショートカット
  // ------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ダイアログを開いている間は、後ろのタイムラインを動かさず、キーをダイアログのボタンに任せる
      if (!source || exportOpen || pendingFile) return
      const el = e.target as HTMLElement
      const tag = el?.tagName
      // 文字を入れる欄では、どのショートカットも使わない
      const textInput = tag === 'TEXTAREA' || tag === 'SELECT' || (tag === 'INPUT' && !['radio', 'checkbox', 'range'].includes((el as HTMLInputElement).type))
      if (textInput) return
      const mod = e.metaKey || e.ctrlKey
      // スライダーやラジオボタンの上では、矢印キーなど部品が使うキーだけは部品に任せる
      if (tag === 'INPUT' && !mod && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', ' '].includes(e.key)) return
      const k = e.key.toLowerCase()
      if (mod && k === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && k === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (mod) return
      // クリップをマウスで選んだときや、ツールバーを押した後は、フォーカスがクリップにないので、ここで受ける
      if (e.altKey && selectedClip && (k === 'arrowleft' || k === 'arrowright')) {
        e.preventDefault()
        cmdMoveSelected(k === 'arrowleft' ? -1 : 1)
        return
      }
      switch (k) {
        case ' ':
          e.preventDefault()
          if (playing) pause()
          else play()
          break
        case 's':
          cmdSplit()
          break
        case 'delete':
        case 'backspace':
          e.preventDefault()
          if (range && range.end > range.start) cmdDeleteRange()
          else cmdDeleteClip()
          break
        case 'i':
          setIn()
          break
        case 'o':
          setOut()
          break
        case 'escape':
          setRange(null)
          setSelectedClipId(null)
          break
        case 'arrowleft':
          e.preventDefault()
          pause()
          seek(playhead - (e.shiftKey ? 1 : 1 / fps))
          break
        case 'arrowright':
          e.preventDefault()
          pause()
          seek(playhead + (e.shiftKey ? 1 : 1 / fps))
          break
        case 'home':
          pause()
          seek(0)
          break
        case 'end':
          pause()
          seek(total)
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [source, exportOpen, pendingFile, playing, play, pause, seek, playhead, fps, total, range, selectedClip, cmdSplit, cmdDeleteRange, cmdDeleteClip, cmdMoveSelected, setIn, setOut, undo, redo])

  // ------------------------------------------------------------------
  // ドラッグ＆ドロップで開く
  // ------------------------------------------------------------------
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        setDragOver(true)
      }
    }
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragOver(false)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDragOver(false)
      const f = e.dataTransfer?.files?.[0]
      if (f) openFile(f)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [openFile])

  // ------------------------------------------------------------------
  // 描画
  // ------------------------------------------------------------------
  const zoomClip = currentClip
  const videoTransform = zoomClip
    ? `translate(${(zoomClip.panX * Math.abs(zoomClip.zoom - 1) * 100) / 2}%, ${(zoomClip.panY * Math.abs(zoomClip.zoom - 1) * 100) / 2}%) scale(${zoomClip.zoom})`
    : undefined
  const hasRange = !!range && range.end > range.start
  const openPicker = () => fileInputRef.current?.click()
  const openExport = () => {
    pause()
    setExportOpen(true)
  }
  const selectClip = (id: string | null) => {
    setSelectedClipId(id)
    if (id) setRange(null)
    else setAdjustOpen(false)
  }
  const updateSelected = (patch: Partial<Clip>, key: string) => selectedClip && commit((c) => updateClip(c, selectedClip.id, patch), key)

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background font-sans text-foreground">
      {/* 動画を開く前と後で高さが変わらないよう、高さを決めておく */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-card px-2 text-card-foreground lg:h-14 lg:gap-4 lg:px-4">
        <h1 className="flex items-center">
          <FilmIcon className="size-5 text-icon" aria-hidden="true" />
          <span className="sr-only">動画エディター</span>
        </h1>
        {source ? (
          <div className="min-w-0 flex-1" title={source.file.name}>
            <p className="truncate text-sm font-medium">{source.file.name}</p>
            <p className="hidden truncate text-xs text-muted-foreground tabular-nums lg:block">
              {source.width}×{source.height}、{source.fps.toFixed(source.fps % 1 ? 2 : 0)} fps、{codecLabel(source.videoCodec)}
              {source.audioTrack ? `、${codecLabel(source.audioCodec)}` : source.audioUndecodable ? '、音声は読めない形式' : '、音声なし'}、元の長さ {formatTime(source.duration)}
            </p>
          </div>
        ) : (
          <div className="flex-1" />
        )}
        <p className={`hidden items-center gap-2 text-sm text-muted-foreground ${source ? 'xl:flex' : ''}`}>
          <LockIcon className="size-4 text-icon" aria-hidden="true" />
          動画はこの端末の中だけで処理します
        </p>
        {!source ? null : isWide ? (
          <Button onClick={openPicker} disabled={exporting || !!loading}>
            動画を開く
          </Button>
        ) : (
          <Tooltip content="動画を開く">
            <Button size="icon" variant="ghost" aria-label="動画を開く" onClick={openPicker} disabled={exporting || !!loading}>
              <FolderOpenIcon className="size-5" aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        {source && (
          <Button variant="primary" onClick={openExport} disabled={clips.length === 0}>
            <DownloadIcon className="size-4" aria-hidden="true" />
            書き出す
          </Button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) openFile(f)
          }}
        />
      </header>

      {(error || warning) && (
        <div className="shrink-0 space-y-2 border-b p-2">
          {error && (
            <Banner variant="danger">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <p className="font-medium">{error.title}</p>
                  <p className="leading-relaxed">{error.message}</p>
                  {error.hint && <p className="leading-relaxed">{error.hint}</p>}
                </div>
                <CloseButton onClick={() => setError(null)} aria-label="エラーを閉じる" />
              </div>
            </Banner>
          )}
          {warning && (
            <Banner variant="warning">
              <div className="flex items-start justify-between gap-4">
                <p className="leading-relaxed">{warning}</p>
                <CloseButton onClick={() => setWarning(null)} aria-label="注意を閉じる" />
              </div>
            </Banner>
          )}
        </div>
      )}

      {!source ? (
        <main className="grid flex-1 place-items-center overflow-y-auto p-4 md:p-6">
          <div className={`w-full max-w-xl space-y-4 rounded-lg border-2 border-dashed p-6 ${dragOver ? 'border-primary bg-accent' : 'bg-card'}`}>
            {loading ? (
              <div className="flex items-center gap-2 text-sm" role="status">
                <Spinner className="size-4" />
                {loading}
              </div>
            ) : (
              <>
                <EmptyState message="まだ動画を開いていません。" actionLabel="動画を開く" onAction={openPicker} />
                <ul className="list-disc space-y-1 pl-6 text-sm leading-relaxed text-muted-foreground">
                  {finePointer && <li>動画のファイルを、この枠にドラッグしても開けます。</li>}
                  <li>MP4、MOV、WebMなどを開けます。長さは5分以内を想定しています。</li>
                  <li>動画はこのブラウザーの中だけで処理し、外部に送りません。</li>
                  <li>編集の内容は保存しません。ページを閉じると消えます。</li>
                </ul>
              </>
            )}
          </div>
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[minmax(10rem,1fr)_auto_auto_auto]">
          {/* プレビュー */}
          <section
            className="flex shrink-0 p-1 lg:h-auto lg:min-h-0 lg:flex-1 lg:p-2"
            style={isWide ? undefined : { height: `min(calc(100vw * ${source.height / source.width}), 45svh)` }}
            aria-label="プレビュー"
          >
            <div className="preview-stage relative grid min-h-0 flex-1 place-items-center rounded-lg lg:bg-muted">
              <div
                className="preview-frame relative overflow-hidden"
                style={{ aspectRatio: `${source.width} / ${source.height}`, ['--ar' as string]: source.width / source.height }}
              >
                {videoUrl &&
                  [0, 1].map((k) => (
                    <video
                      key={k}
                      {...videoProps(k)}
                      src={videoUrl}
                      preload="auto"
                      playsInline
                      muted={muted}
                      className={`absolute inset-0 size-full origin-center object-fill ${k === activeVid ? '' : 'invisible'}`}
                      style={{ transform: videoTransform }}
                    />
                  ))}
                {clips.length === 0 && (
                  <div className="absolute inset-0 grid place-items-center bg-card p-4 text-sm text-muted-foreground">
                    クリップがありません。元に戻すで戻せます。
                  </div>
                )}
                {previewError && (
                  <div className="absolute inset-0 grid place-items-center bg-card p-4">
                    <Banner variant="warning">{previewError}</Banner>
                  </div>
                )}
                {zoomClip && zoomClip.zoom !== 1 && (
                  <Badge variant="warning" className="absolute top-2 right-2">
                    {Math.round(zoomClip.zoom * 100)}%
                  </Badge>
                )}
              </div>
              {loading && (
                <div className="absolute inset-0 grid place-items-center rounded-lg bg-overlay/50">
                  <p className="flex items-center gap-2 rounded-md bg-popover p-4 text-sm text-popover-foreground" role="status">
                    <Spinner className="size-4" />
                    {loading}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* 1024px 以上：右の列にクリップの設定とショートカット */}
          {isWide && (
            <aside className="min-h-0 space-y-8 overflow-auto border-l bg-card p-4 text-card-foreground">
              <Inspector
                clip={selectedClip}
                index={selectedIndex}
                onChange={updateSelected}
                onApplyAll={() =>
                  selectedClip && commit((c) => c.map((x) => ({ ...x, zoom: selectedClip.zoom, panX: selectedClip.panX, panY: selectedClip.panY })))
                }
              />
              <Accordion>
                <AccordionItem label="キーボードの操作">
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                    {SHORTCUTS.map(([k, v]) => (
                      <Fragment key={k}>
                        <dt className="font-medium whitespace-nowrap">{k}</dt>
                        <dd className="text-muted-foreground">{v}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </AccordionItem>
              </Accordion>
            </aside>
          )}

          {/* 再生の操作：時刻、再生のボタン、表示倍率、取り消し */}
          <Transport
            wide={isWide}
            playhead={playhead}
            total={total}
            playing={playing}
            canPlay={!previewError && clips.length > 0}
            canUndo={hist.past.length > 0}
            canRedo={hist.future.length > 0}
            onPlay={play}
            onPause={pause}
            onSeek={(t) => {
              pause()
              seek(t)
            }}
            frame={1 / fps}
            onUndo={undo}
            onRedo={redo}
            onZoom={(f) => setPps((p) => Math.min(400, Math.max(2, p * f)))}
            onFit={fitTimeline}
            muted={muted}
            onToggleMute={() => setMuted((m) => !m)}
          />

          {/* 編集のツールバー（1024px 未満で拡大と位置を開いたときは、その設定に替える） */}
          <section className="order-last shrink-0 border-t bg-card px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] text-card-foreground lg:order-none lg:col-span-2 lg:border-y lg:px-4 lg:py-1" aria-label="編集の操作">
            {!isWide && adjustOpen && selectedClip ? (
              <ClipAdjustPanel clip={selectedClip} index={selectedIndex} onChange={updateSelected} onClose={() => setAdjustOpen(false)} />
            ) : (
              <EditToolbar
                wide={isWide}
                range={hasRange ? range : null}
                clip={selectedClip}
                clipIndex={selectedIndex}
                clipCount={clips.length}
                actions={{
                  setIn,
                  setOut,
                  split: cmdSplit,
                  deleteRange: cmdDeleteRange,
                  keepRange: cmdKeepRange,
                  clearRange: () => setRange(null),
                  moveClip: cmdMoveSelected,
                  adjustClip: () => setAdjustOpen(true),
                  deleteClip: cmdDeleteClip,
                  clearClip: () => selectClip(null),
                  fit: fitTimeline,
                }}
              />
            )}
          </section>

          {/* タイムライン */}
          <section className="relative flex min-h-40 flex-1 flex-col bg-background lg:col-span-2 lg:h-auto lg:min-h-0 lg:flex-none" ref={timelineBoxRef} aria-label="タイムライン">
            <Timeline
              clips={clips}
              playhead={playhead}
              playing={playing}
              range={range}
              selectedClipId={selectedClipId}
              pps={pps}
              minPps={2}
              maxPps={400}
              aspect={source.width / source.height}
              thumbnails={thumbnails}
              waveform={waveform}
              hasAudio={!!source.audioTrack}
              trackHeight={isWide ? 76 : 104}
              sourceDuration={source.duration}
              onSeek={seek}
              onScrubStart={pause}
              onRangeChange={(r) => {
                setRange(r)
                if (r) setSelectedClipId(null)
              }}
              onSelectClip={selectClip}
              onMoveClip={(from, to) => commit((c) => moveClip(c, from, to))}
              onTrimClip={(id, edge, srcTime, dragId) => commit((c) => trimClip(c, id, edge, srcTime, source.duration, fps), `trim-${dragId}`)}
              onPpsChange={setPps}
            />
          </section>
        </main>
      )}

      <ConfirmDialog
        open={!!pendingFile}
        onClose={() => setPendingFile(null)}
        title={`「${pendingFile?.name ?? ''}」を開きますか？`}
        description="今の編集の内容は消えます。元に戻せません。"
        confirmLabel="新しい動画を開く"
        confirmVariant="danger"
        onConfirm={() => {
          if (pendingFile) loadFile(pendingFile)
        }}
      />

      {source && (
        <ExportDialog open={exportOpen} source={source} clips={clips} onClose={() => setExportOpen(false)} onBusyChange={setExporting} />
      )}
    </div>
  )
}

const SHORTCUTS: [string, string][] = [
  ['Space', '再生、一時停止'],
  ['← →', '1フレーム移動（Shiftで1秒）'],
  ['I、O', '範囲の始まり、終わりを再生位置にする'],
  ['S', '分割する'],
  ['Delete', '範囲か、選んだクリップを削除する'],
  ['⌘Z、⇧⌘Z', '元に戻す、やり直す'],
  ['⌘＋ホイール', 'タイムラインの表示倍率を変える'],
  ['Esc', '範囲とクリップの選択を解除する'],
  ['Tab、← →', 'クリップを選ぶ（タイムラインのクリップにいるとき）'],
  ['Alt＋← →', '選んだクリップを前後へ移動する'],
]
