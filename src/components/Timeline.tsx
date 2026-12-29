import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clipDuration, clipStarts, type Clip, type Range } from '../lib/timeline'
import { formatTime } from '../lib/format'
import type { Thumbnail, Waveform } from '../lib/media'
import { PAD, contentWidth, followPlayhead, scrollAfterZoom } from '../lib/timelineView'

const TRACK_H_DEFAULT = 76
const WAVE_H = 14
const SNAP_PX = 7

interface Props {
  clips: Clip[]
  playhead: number
  playing: boolean
  range: Range | null
  selectedClipId: string | null
  pps: number
  minPps: number
  maxPps: number
  aspect: number
  thumbnails: Thumbnail[]
  waveform: Waveform | null
  hasAudio: boolean
  /** 映像のトラックの高さ（px）。指で操作する画面では高くする */
  trackHeight?: number
  sourceDuration: number
  onSeek: (t: number) => void
  onScrubStart: () => void
  onRangeChange: (r: Range | null) => void
  onSelectClip: (id: string | null) => void
  onMoveClip: (from: number, to: number) => void
  onTrimClip: (id: string, edge: 'start' | 'end', srcTime: number, dragId: number) => void
  onPpsChange: (pps: number) => void
}

type Drag =
  | { kind: 'scrub' }
  | { kind: 'range'; anchor: number; edge: 'new' | 'start' | 'end' }
  | { kind: 'clip'; index: number; downX: number; downT: number; moved: boolean; pointerT: number }
  | { kind: 'trim'; id: string; edge: 'start' | 'end'; downT: number; orig: Clip; dragId: number }

let dragSeq = 0

function tickStep(pps: number) {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  return steps.find((s) => s * pps >= 80) ?? 600
}

export function Timeline(props: Props) {
  const { clips, playhead, playing, range, selectedClipId, pps, aspect, thumbnails } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  // タッチでクリップを押したとき：すぐには掴まず、長押しで並べ替えを始める。
  // 動かせば（ブラウザーが横のスクロールを始めれば）何もしない。離せば選ぶ
  const touchRef = useRef<{ id: string; index: number; x: number; t: number; pointerId: number; target: Element; timer: number } | null>(null)
  const [pressing, setPressing] = useState<string | null>(null)
  const [view, setView] = useState({ left: 0, width: 1000 })
  // イベントの処理から最新の props を読むための参照。描画の後に更新する
  const propsRef = useRef(props)
  useLayoutEffect(() => {
    propsRef.current = props
  })

  const starts = useMemo(() => clipStarts(clips), [clips])
  const total = starts.length ? starts[starts.length - 1] + clipDuration(clips[clips.length - 1]) : 0
  const x = (t: number) => PAD + t * pps

  // ---- 表示範囲の追跡（サムネイルの間引き用） ----
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setView({ left: el.scrollLeft, width: el.clientWidth })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [])

  // ---- 再生中と、キーやボタンで動かしたときは、再生位置が見える位置へ自動スクロール ----
  useEffect(() => {
    const el = scrollRef.current
    if (!el || dragRef.current) return // ドラッグしている間は、指やマウスの下から中身を動かさない
    const left = followPlayhead(x(playhead), { left: el.scrollLeft, width: el.clientWidth }, playing)
    if (left !== el.scrollLeft) el.scrollLeft = left
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playhead, playing])

  // ---- 表示倍率が変わったら、基準の位置が画面の同じ所に留まるようにスクロールする ----
  // ホイールとつまむ操作では、その位置（zoomAnchor）を基準にする。ボタンでは、再生位置を基準にする
  const zoomAnchor = useRef<{ t: number; px: number } | null>(null)
  const zoomTo = (next: number, anchor: { t: number; px: number }) => {
    if (next === propsRef.current.pps) return
    zoomAnchor.current = anchor
    propsRef.current.onPpsChange(next)
  }
  const shownPps = useRef(pps)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const from = shownPps.current
    shownPps.current = pps
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    if (!el || from === pps) return
    // 縮めると、ブラウザーが先に scrollLeft を切り詰めるので、変わる前の位置（view）から計算する
    el.scrollLeft = anchor ? PAD + anchor.t * pps - anchor.px : scrollAfterZoom(playhead, from, pps, view)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pps])

  // ---- タッチ：ドラッグ中は横のスクロールを止める。2本指でつまむと表示倍率を変える ----
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let pinch: { dist: number; pps: number; t: number } | null = null
    const span = (e: TouchEvent) => {
      const [a, b] = [e.touches[0], e.touches[1]]
      return { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), mid: (a.clientX + b.clientX) / 2 }
    }
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return
      // 2本目の指が来たら、1本指の操作はやめてつまむ操作にする
      if (touchRef.current) clearTimeout(touchRef.current.timer)
      touchRef.current = null
      setPressing(null)
      dragRef.current = null
      setDrag(null)
      const { dist, mid } = span(e)
      const rect = el.getBoundingClientRect()
      const p = propsRef.current
      pinch = { dist, pps: p.pps, t: (el.scrollLeft + mid - rect.left - PAD) / p.pps }
    }
    const onTouchMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault()
        const { dist, mid } = span(e)
        const p = propsRef.current
        const next = Math.min(p.maxPps, Math.max(p.minPps, (pinch.pps * dist) / Math.max(1, pinch.dist)))
        zoomTo(next, { t: pinch.t, px: mid - el.getBoundingClientRect().left })
        return
      }
      if (dragRef.current) e.preventDefault()
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null
    }
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])

  const clearTouch = () => {
    if (touchRef.current) clearTimeout(touchRef.current.timer)
    touchRef.current = null
    setPressing(null)
  }

  // ---- Ctrl/⌘ + ホイールで拡大縮小（ポインタ位置を基準に） ----
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const p = propsRef.current
      const rect = el.getBoundingClientRect()
      const px = e.clientX - rect.left
      const t = (el.scrollLeft + px - PAD) / p.pps
      const next = Math.min(p.maxPps, Math.max(p.minPps, p.pps * Math.exp(-e.deltaY * 0.01)))
      zoomTo(next, { t, px })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const timeAt = (clientX: number) => {
    const rect = contentRef.current!.getBoundingClientRect()
    return (clientX - rect.left - PAD) / propsRef.current.pps
  }
  const clampT = (t: number) => Math.min(Math.max(t, 0), total)

  // 範囲の端を、クリップの境目と再生位置に吸い付ける。吸い付いたら、その位置に線を出す
  const [snapGuide, setSnapGuide] = useState<number | null>(null)
  const snap = (t: number) => {
    const cands = [0, total, playhead, ...starts]
    let best = t
    let bestD = SNAP_PX / pps
    for (const c of cands) {
      const d = Math.abs(c - t)
      if (d < bestD) {
        bestD = d
        best = c
      }
    }
    setSnapGuide(best !== t ? best : null)
    return best
  }

  const beginDrag = (e: React.PointerEvent, d: Drag) => {
    e.preventDefault()
    e.stopPropagation()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    dragRef.current = d
    setDrag(d)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const tp = touchRef.current
    if (tp && e.pointerId === tp.pointerId && Math.abs(e.clientX - tp.x) > 8) clearTouch() // 長押しの前に動いた：スクロールに任せる
    const d = dragRef.current
    if (!d) return
    const t = timeAt(e.clientX)
    const p = propsRef.current
    if (d.kind === 'scrub') {
      p.onSeek(clampT(t))
    } else if (d.kind === 'range') {
      const v = clampT(snap(t))
      // 動かさない側の端（anchor）はドラッグを始めたときの値に固定する。反対側を越えても、その端を失わない
      p.onRangeChange({ start: Math.min(d.anchor, v), end: Math.max(d.anchor, v) })
    } else if (d.kind === 'clip') {
      const moved = d.moved || Math.abs(e.clientX - d.downX) > 5
      const nd = { ...d, moved, pointerT: t }
      dragRef.current = nd
      setDrag(nd)
    } else if (d.kind === 'trim') {
      const delta = t - d.downT
      const src = (d.edge === 'start' ? d.orig.srcStart : d.orig.srcEnd) + delta
      p.onTrimClip(d.id, d.edge, src, d.dragId)
    }
  }

  const insertionIndex = (d: Extract<Drag, { kind: 'clip' }>) => {
    // ドラッグ中のクリップを除いた並びで、ポインタより左に中心があるクリップの数
    let to = 0
    clips.forEach((c, i) => {
      if (i === d.index) return
      if (starts[i] + clipDuration(c) / 2 < d.pointerT) to++
    })
    return to
  }

  const onPointerUp = (e: React.PointerEvent) => {
    setSnapGuide(null)
    const tp = touchRef.current
    if (tp && e.pointerId === tp.pointerId) {
      // 長押しにならずに離した：タップとしてクリップを選ぶ
      clearTouch()
      if (e.type === 'pointerup') {
        propsRef.current.onSelectClip(tp.id)
        propsRef.current.onScrubStart()
        propsRef.current.onSeek(clampT(tp.t))
      }
      return
    }
    const d = dragRef.current
    dragRef.current = null
    setDrag(null)
    if (!d) return
    const p = propsRef.current
    if (d.kind === 'range' && p.range && (p.range.end - p.range.start) * p.pps < 3) {
      p.onRangeChange(null)
    }
    if (d.kind === 'clip' && d.moved) {
      const to = insertionIndex(d)
      if (to !== d.index) p.onMoveClip(d.index, to)
    }
  }

  // ---- 目盛り ----
  const step = tickStep(pps)
  const minor = step / 5
  const ticks: { t: number; major: boolean }[] = []
  {
    const t0 = Math.max(0, Math.floor((view.left - PAD) / pps / minor) * minor)
    const t1 = (view.left + view.width) / pps + minor
    for (let t = t0; t <= t1; t += minor) {
      const r = Math.round(t / minor)
      ticks.push({ t: r * minor, major: r % 5 === 0 })
    }
  }

  // ---- サムネイル ----
  const TRACK_H = props.trackHeight ?? TRACK_H_DEFAULT
  const waveBand = props.hasAudio ? WAVE_H : 0
  const thumbH = TRACK_H - 20 - waveBand
  const thumbW = Math.max(24, thumbH * aspect)
  const nearestThumb = (srcT: number) => {
    if (thumbnails.length === 0) return null
    let lo = 0
    let hi = thumbnails.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (thumbnails[mid].time < srcT) lo = mid + 1
      else hi = mid
    }
    const a = thumbnails[Math.max(0, lo - 1)]
    const b = thumbnails[lo]
    return Math.abs(a.time - srcT) < Math.abs(b.time - srcT) ? a : b
  }

  const clipDrag = drag?.kind === 'clip' && drag.moved ? drag : null
  const insertAt = clipDrag ? insertionIndex(clipDrag) : null
  // 挿入位置の x 座標（ドラッグ中クリップを除いた並びで計算）
  let insertX: number | null = null
  if (clipDrag && insertAt !== null) {
    // 表示はドラッグ前の並びのままなので、その並びでの境界位置に線を引く
    const boundary =
      insertAt <= clipDrag.index ? starts[insertAt] : starts[insertAt] + clipDuration(clips[insertAt])
    insertX = x(boundary)
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div
        className={`tl-scroll flex-1 touch-pan-x overflow-x-auto overflow-y-hidden ${drag ? 'cursor-grabbing' : ''}`}
        ref={scrollRef}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          if (touchRef.current?.pointerId === e.pointerId) clearTouch()
          else onPointerUp(e)
        }}
      >
        <div className="relative pb-2" ref={contentRef} style={{ width: contentWidth(total, pps, view.width) }}>
          {/*
            目盛り（押す・ドラッグで再生位置を移動）
            見えている範囲より少し先まで描くので、はみ出した分を切る。切らないと、その分だけ横にスクロールできる幅が増え続ける
          */}
          <div
            className="relative z-10 h-7 overflow-x-clip cursor-col-resize touch-none border-b bg-card"
            onPointerDown={(e) => {
              props.onScrubStart()
              beginDrag(e, { kind: 'scrub' })
              props.onSeek(clampT(timeAt(e.clientX)))
            }}
            title="押すかドラッグして、再生位置を移動"
          >
            {ticks.map(({ t, major }) => (
              <div
                key={t.toFixed(3)}
                className={`absolute bottom-0 border-l ${major ? 'h-3 border-muted-foreground' : 'h-1.5 border-border'}`}
                style={{ left: x(t) }}
              >
                {major && (
                  <span className="absolute bottom-3 left-1 bg-card px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {formatTime(t).replace(/\.00$/, '')}
                  </span>
                )}
              </div>
            ))}
            <div className="absolute inset-y-0 border-l-2 border-dashed border-muted-foreground" style={{ left: x(total) }} title="タイムラインの終わり" />
            {/* 再生位置の頭。目盛りの文字より後に置き、文字の手前に出す */}
            <div className="tl-playhead-head absolute top-0 h-3.5 w-3" style={{ left: x(playhead) - 6 }} />
          </div>

          {/* 範囲選択のレーン */}
          <div
            className="relative h-6 cursor-text touch-none border-b bg-muted"
            onPointerDown={(e) => {
              const t = clampT(snap(timeAt(e.clientX)))
              props.onRangeChange({ start: t, end: t })
              beginDrag(e, { kind: 'range', anchor: t, edge: 'new' })
            }}
            title="ドラッグして範囲を選択"
          >
            {range ? (
              <div
                className="tl-range absolute inset-y-0.5 flex items-center rounded-sm"
                style={{ left: x(range.start), width: Math.max(1, (range.end - range.start) * pps) }}
              >
                <div
                  className="tl-handle absolute -inset-y-0.5 -left-1 w-2 cursor-ew-resize rounded-sm bg-primary"
                  onPointerDown={(e) => beginDrag(e, { kind: 'range', anchor: range.end, edge: 'start' })}
                  title="ドラッグして範囲の始まりを調整"
                />
                {(range.end - range.start) * pps > 200 && (
                  <span className="pointer-events-none px-2 text-xs whitespace-nowrap text-foreground tabular-nums">
                    {formatTime(range.start)}〜{formatTime(range.end)}（{(range.end - range.start).toFixed(2)}秒）
                  </span>
                )}
                <div
                  className="tl-handle absolute -inset-y-0.5 -right-1 w-2 cursor-ew-resize rounded-sm bg-primary"
                  onPointerDown={(e) => beginDrag(e, { kind: 'range', anchor: range.start, edge: 'end' })}
                  title="ドラッグして範囲の終わりを調整"
                />
              </div>
            ) : (
              // スクロールしても左端に留める。位置を JavaScript で追うと遅れて揺れるため、sticky で留める
              <span className="pointer-events-none sticky left-2 ml-2 inline-block bg-muted px-1 pt-1 text-xs whitespace-nowrap text-muted-foreground">
                ここをドラッグして範囲を選択
              </span>
            )}
          </div>

          {/* 映像のトラック */}
          <div
            className="relative mt-2"
            style={{ height: TRACK_H }}
            role="listbox"
            aria-label="クリップの並び"
            aria-orientation="horizontal"
            onClick={(e) => {
              if (e.target === e.currentTarget) props.onSelectClip(null)
            }}
          >
            {clips.map((c, i) => {
              const left = x(starts[i])
              const w = clipDuration(c) * pps
              const selected = c.id === selectedClipId
              const isDragged = clipDrag?.index === i
              // 見えている範囲のサムネイルだけ描く
              const visFrom = Math.max(0, view.left - left - thumbW)
              const visTo = Math.min(w, view.left + view.width - left + thumbW)
              const tiles: { px: number; url: string }[] = []
              if (visTo > visFrom && thumbnails.length) {
                for (let px = Math.floor(visFrom / thumbW) * thumbW; px < visTo; px += thumbW) {
                  const th = nearestThumb(c.srcStart + (px + thumbW / 2) / pps)
                  if (th) tiles.push({ px, url: th.url })
                }
              }
              return (
                <div
                  key={c.id}
                  className={`tl-clip absolute inset-y-0 touch-pan-x overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring ${isDragged ? 'z-10 cursor-grabbing shadow-lg' : 'cursor-grab'}`}
                  data-selected={selected}
                  data-dragging={isDragged}
                  data-pressing={pressing === c.id}
                  style={{
                    left,
                    width: Math.max(2, w),
                    transform: isDragged ? `translateX(${(clipDrag!.pointerT - clipDrag!.downT) * pps}px)` : undefined,
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return
                    const t = timeAt(e.clientX)
                    if (e.pointerType === 'touch') {
                      clearTouch()
                      const target = e.currentTarget
                      const pointerId = e.pointerId
                      const x0 = e.clientX
                      touchRef.current = {
                        id: c.id,
                        index: i,
                        x: x0,
                        t,
                        pointerId,
                        target,
                        timer: window.setTimeout(() => {
                          // 長押し：選んで、並べ替えのドラッグを始める
                          touchRef.current = null
                          setPressing(null)
                          props.onSelectClip(c.id)
                          try {
                            target.setPointerCapture(pointerId)
                          } catch {
                            /* 指が離れていれば何もしない */
                          }
                          const d: Drag = { kind: 'clip', index: i, downX: x0, downT: t, moved: true, pointerT: t }
                          dragRef.current = d
                          setDrag(d)
                        }, 350),
                      }
                      setPressing(c.id)
                      return
                    }
                    props.onSelectClip(c.id)
                    props.onScrubStart()
                    props.onSeek(clampT(t))
                    beginDrag(e, { kind: 'clip', index: i, downX: e.clientX, downT: t, moved: false, pointerT: t })
                  }}
                  onDoubleClick={() => props.onRangeChange({ start: starts[i], end: starts[i] + clipDuration(c) })}
                  data-clip-index={i}
                  tabIndex={selected || (!selectedClipId && i === 0) ? 0 : -1}
                  role="option"
                  aria-selected={selected}
                  aria-label={`クリップ ${i + 1}、元の動画の ${formatTime(c.srcStart)}〜${formatTime(c.srcEnd)}`}
                  aria-keyshortcuts="Enter ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight"
                  onKeyDown={(e) => {
                    // Enter と Space で選ぶ。矢印キーで隣のクリップへ、Alt と矢印キーで前後へ動かす
                    if (!e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                      e.preventDefault()
                      e.stopPropagation()
                      const to = e.key === 'ArrowLeft' ? i - 1 : i + 1
                      if (to < 0 || to >= clips.length) return
                      props.onSelectClip(clips[to].id)
                      props.onScrubStart()
                      props.onSeek(starts[to])
                      requestAnimationFrame(() => contentRef.current?.querySelector<HTMLElement>(`[data-clip-index="${to}"]`)?.focus())
                    } else if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      props.onSelectClip(c.id)
                      props.onScrubStart()
                      props.onSeek(starts[i])
                    } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                      e.preventDefault()
                      e.stopPropagation()
                      const to = e.key === 'ArrowLeft' ? i - 1 : i + 1
                      if (to >= 0 && to < clips.length) {
                        props.onMoveClip(i, to)
                        requestAnimationFrame(() => contentRef.current?.querySelector<HTMLElement>(`[data-clip-index="${to}"]`)?.focus())
                      }
                    }
                  }}
                  title="押して選択、ドラッグで並べ替え、両端のドラッグで長さを調整、ダブルクリックで範囲に選択"
                >
                  {props.waveform && visTo > visFrom && (
                    <ClipWave
                      waveform={props.waveform}
                      srcStart={c.srcStart}
                      pps={pps}
                      from={Math.max(0, visFrom)}
                      to={Math.min(w, visTo)}
                    />
                  )}
                  <div className="pointer-events-none absolute inset-x-0" style={{ height: thumbH, bottom: waveBand }}>
                    {tiles.map((tile) => (
                      <div key={tile.px} className="tl-thumb absolute inset-y-0" style={{ left: tile.px, width: thumbW, backgroundImage: `url(${tile.url})` }} />
                    ))}
                  </div>
                  <div className="pointer-events-none relative flex h-5 items-center gap-1 overflow-hidden px-2 text-xs whitespace-nowrap text-card-foreground">
                    <span className="font-semibold">#{i + 1}</span>
                    {w > 80 && <span className="text-muted-foreground tabular-nums">{clipDuration(c).toFixed(2)}秒</span>}
                    {c.zoom !== 1 && w > 40 && <span className="rounded-sm bg-warning-surface px-1 text-warning-surface-foreground">{Math.round(c.zoom * 100)}%</span>}
                  </div>
                  <div
                    className="tl-trim absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize"
                    onPointerDown={(e) => {
                      props.onSelectClip(c.id)
                      beginDrag(e, { kind: 'trim', id: c.id, edge: 'start', downT: timeAt(e.clientX), orig: c, dragId: ++dragSeq })
                    }}
                    title="ドラッグして始まりを調整"
                  />
                  <div
                    className="tl-trim absolute inset-y-0 right-0 z-10 w-2 cursor-ew-resize"
                    onPointerDown={(e) => {
                      props.onSelectClip(c.id)
                      beginDrag(e, { kind: 'trim', id: c.id, edge: 'end', downT: timeAt(e.clientX), orig: c, dragId: ++dragSeq })
                    }}
                    title="ドラッグして終わりを調整"
                  />
                </div>
              )
            })}
            {insertX !== null && <div className="tl-insert absolute -inset-y-1 z-10 w-1 rounded-full" style={{ left: insertX - 2 }} />}
          </div>

          {/* 選択範囲の網掛け（トラックの上まで） */}
          {range && range.end > range.start && (
            <div className="tl-range-shade pointer-events-none absolute top-14 bottom-0" style={{ left: x(range.start), width: (range.end - range.start) * pps }} />
          )}

          {/* 吸い付いた位置の線 */}
          {snapGuide !== null && drag?.kind === 'range' && (
            <div className="pointer-events-none absolute inset-y-0 z-10 w-0 border-l border-dashed border-warning-icon" style={{ left: x(snapGuide) }} />
          )}

          {/* 再生位置 */}
          <div className="tl-playhead pointer-events-none absolute top-7 bottom-0 z-10 w-0" style={{ left: x(playhead) - 1 }} />
        </div>
      </div>
    </div>
  )
}

/** クリップの下端に、音の波形を描く。見えている部分だけを描く */
function ClipWave({ waveform, srcStart, pps, from, to }: { waveform: Waveform; srcStart: number; pps: number; from: number; to: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const width = Math.max(1, Math.ceil(to - from))
  useLayoutEffect(() => {
    const cv = ref.current
    if (!cv) return
    const dpr = window.devicePixelRatio || 1
    cv.width = width * dpr
    cv.height = WAVE_H * dpr
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, WAVE_H)
    ctx.fillStyle = getComputedStyle(cv).color
    const { peaks, bucket } = waveform
    const mid = WAVE_H / 2
    for (let px = 0; px < width; px++) {
      // この1ピクセルに入る区間の最大の振幅
      const t0 = srcStart + (from + px) / pps
      const t1 = srcStart + (from + px + 1) / pps
      let v = 0
      for (let b = Math.floor(t0 / bucket), e = Math.max(b + 1, Math.ceil(t1 / bucket)); b < e && b < peaks.length; b++) v = Math.max(v, peaks[b])
      const h = Math.max(1, v * (WAVE_H - 2))
      ctx.fillRect(px, mid - h / 2, 1, h)
    }
  }, [waveform, srcStart, pps, from, width])
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute bottom-0 bg-muted text-muted-foreground"
      style={{ left: from, width, height: WAVE_H }}
    />
  )
}
