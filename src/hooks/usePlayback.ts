import { useCallback, useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react'
import { clipDuration, clipStarts, locate, totalDuration, type Clip } from '../lib/timeline'

/**
 * プレビューの再生。タイムラインの並びどおりに、元の動画の範囲を順に再生する。
 * 2つの <video> を交互に使い、次のクリップの頭で待たせておいて、境目で切り替える（途切れを減らすため）。
 */
export function usePlayback(clips: Clip[], fps: number) {
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const vidEls = useRef<(HTMLVideoElement | null)[]>([null, null])
  const [activeVid, setActiveVid] = useState(0)
  const activeVidRef = useRef(0)
  const switchingRef = useRef(false)
  // イベントの処理から最新の値を読むための参照。描画の後に更新する
  const clipsRef = useRef(clips)
  const playheadRef = useRef(playhead)
  useLayoutEffect(() => {
    clipsRef.current = clips
    playheadRef.current = playhead
  })
  const playClipIdx = useRef(0)
  const activeVideo = () => vidEls.current[activeVidRef.current]
  const standbyVideo = () => vidEls.current[1 - activeVidRef.current]

  const syncVideoTo = useCallback((t: number, list: Clip[] = clipsRef.current) => {
    const loc = locate(list, t)
    const v = activeVideo()
    if (!loc || !v) return
    playClipIdx.current = loc.index
    if (Math.abs(v.currentTime - loc.srcTime) > 0.001) v.currentTime = loc.srcTime
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 控えの <video> を、i 番目の次のクリップの頭で待たせる。続きの範囲なら何もしない */
  const prepareStandby = useCallback((i: number, list: Clip[] = clipsRef.current) => {
    const sb = standbyVideo()
    const c = list[i]
    const next = list[i + 1]
    if (!sb || !c || !next) return
    sb.pause()
    if (Math.abs(next.srcStart - c.srcEnd) < 0.5 / fps) return
    if (Math.abs(sb.currentTime - next.srcStart) > 0.001) sb.currentTime = next.srcStart
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fps])

  const pause = useCallback(() => {
    activeVideo()?.pause()
    standbyVideo()?.pause()
    setPlaying(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const seek = useCallback(
    (t: number) => {
      const tot = totalDuration(clipsRef.current)
      const clamped = Math.min(Math.max(0, t), tot)
      setPlayhead(clamped)
      syncVideoTo(clamped)
    },
    [syncVideoTo],
  )

  const play = useCallback(() => {
    const v = activeVideo()
    if (!v || clipsRef.current.length === 0 || previewError) return
    const tot = totalDuration(clipsRef.current)
    let t = playhead
    if (t >= tot - 1 / fps) t = 0
    setPlayhead(t)
    syncVideoTo(t)
    prepareStandby(playClipIdx.current)
    v.play().then(
      () => setPlaying(true),
      (e) => {
        if (e?.name !== 'AbortError') setPreviewError('プレビューを再生できませんでした。動画を開き直してください。')
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playhead, fps, syncVideoTo, prepareStandby, previewError])

  // 再生中：クリップの終わりに達したら次のクリップの頭へ飛ぶ
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = () => {
      const v = activeVideo()
      const list = clipsRef.current
      if (!v || list.length === 0) return
      let i = playClipIdx.current
      if (i >= list.length) i = list.length - 1
      const c = list[i]
      const st = clipStarts(list)
      if (v.currentTime >= c.srcEnd - 0.5 / fps || v.ended) {
        if (i + 1 < list.length) {
          const next = list[i + 1]
          playClipIdx.current = i + 1
          setPlayhead(st[i + 1])
          const sb = standbyVideo()
          if (Math.abs(next.srcStart - c.srcEnd) < 0.5 / fps && !v.ended) {
            // 元の動画の続きの範囲：そのまま再生を続ける
          } else if (sb && sb.readyState >= 2 && Math.abs(sb.currentTime - next.srcStart) < 0.05) {
            // 待たせておいた <video> に切り替える
            switchingRef.current = true
            v.pause()
            switchingRef.current = false
            activeVidRef.current = 1 - activeVidRef.current
            setActiveVid(activeVidRef.current)
            sb.play().catch(() => setPlaying(false))
          } else {
            v.currentTime = next.srcStart
          }
          prepareStandby(i + 1)
        } else {
          v.pause()
          setPlaying(false)
          setPlayhead(totalDuration(list))
          return
        }
      } else {
        const off = Math.min(Math.max(v.currentTime - c.srcStart, 0), clipDuration(c))
        setPlayhead(st[i] + off)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, fps])

  // 元動画の末尾で止まった場合でも、後ろにクリップがあれば続けて再生する
  const onVideoPause = (e: SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget
    if (v !== activeVideo() || switchingRef.current) return // 控えの <video> や、切り替えのときの一時停止は無視する
    const list = clipsRef.current
    const i = playClipIdx.current
    if (v.ended && playing && i + 1 < list.length) {
      playClipIdx.current = i + 1
      v.currentTime = list[i + 1].srcStart
      v.play().catch(() => setPlaying(false))
      return
    }
    setPlaying(false)
  }

  const onVideoError = () => {
    const v = activeVideo()
    const code = v?.error?.code
    setPlaying(false)
    setPreviewError(
      code === 4
        ? 'この動画は、ブラウザーでプレビューできない形式です。編集と書き出しは試せます。'
        : 'プレビューを再生できませんでした。動画を開き直してください。',
    )
  }

  /** k 番目の <video> に渡す属性 */
  const videoProps = (k: number) => ({
    ref: (el: HTMLVideoElement | null) => {
      vidEls.current[k] = el
    },
    'data-active': k === activeVid,
    onLoadedMetadata: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (e.currentTarget === activeVideo()) syncVideoTo(playheadRef.current)
    },
    onError: (e: SyntheticEvent<HTMLVideoElement>) => {
      if (e.currentTarget === activeVideo()) onVideoError()
    },
    onPause: onVideoPause,
  })

  return { playhead, setPlayhead, playing, previewError, setPreviewError, play, pause, seek, syncVideoTo, activeVid, videoProps }
}
