// タイムラインのデータモデルと編集操作（すべて純粋関数）。
// 1本の元動画から切り出した「区間（クリップ）」を順番に並べたものがタイムライン。
// クリップは隙間なく前から詰めて配置される（リップル編集）。

export interface Clip {
  id: string
  /** 元動画上の開始秒 */
  srcStart: number
  /** 元動画上の終了秒（含まない） */
  srcEnd: number
  /** 映像の拡大率。1 = 等倍、2 = 200%、0.5 = 50%（周囲は黒） */
  zoom: number
  /** 横位置 -1〜1。拡大時はどこまで端に寄せるか、縮小時は余白内での位置 */
  panX: number
  /** 縦位置 -1〜1 */
  panY: number
}

/** タイムライン上の時間範囲（秒） */
export interface Range {
  start: number
  end: number
}

/** これより短い区間は作らない（秒） */
export const MIN_CLIP = 0.05

let idCounter = 0
export const newClipId = () => `c${++idCounter}`

export function createInitialClips(duration: number): Clip[] {
  return [{ id: newClipId(), srcStart: 0, srcEnd: duration, zoom: 1, panX: 0, panY: 0 }]
}

export const clipDuration = (c: Clip) => c.srcEnd - c.srcStart

export function totalDuration(clips: Clip[]): number {
  return clips.reduce((sum, c) => sum + clipDuration(c), 0)
}

/** 各クリップのタイムライン上の開始秒 */
export function clipStarts(clips: Clip[]): number[] {
  const starts: number[] = []
  let t = 0
  for (const c of clips) {
    starts.push(t)
    t += clipDuration(c)
  }
  return starts
}

/** タイムライン時刻 t がどのクリップのどこに当たるか */
export function locate(clips: Clip[], t: number): { index: number; srcTime: number } | null {
  if (clips.length === 0) return null
  let start = 0
  for (let i = 0; i < clips.length; i++) {
    const d = clipDuration(clips[i])
    if (t < start + d || i === clips.length - 1) {
      const offset = Math.min(Math.max(t - start, 0), d)
      return { index: i, srcTime: clips[i].srcStart + offset }
    }
    start += d
  }
  return null
}

/** 元動画のフレーム境界に丸める */
export function snapToFrame(srcTime: number, fps: number): number {
  return Math.round(srcTime * fps) / fps
}

/** タイムライン時刻 t でクリップを分割する。境界付近なら何もしない */
export function splitAt(clips: Clip[], t: number, fps: number): Clip[] {
  const loc = locate(clips, t)
  if (!loc) return clips
  const c = clips[loc.index]
  const cut = snapToFrame(loc.srcTime, fps)
  if (cut - c.srcStart < MIN_CLIP || c.srcEnd - cut < MIN_CLIP) return clips
  const a: Clip = { ...c, srcEnd: cut }
  const b: Clip = { ...c, id: newClipId(), srcStart: cut }
  return [...clips.slice(0, loc.index), a, b, ...clips.slice(loc.index + 1)]
}

/** タイムライン時刻 t を、クリップ c（開始が start）の元動画の時刻に直す。クリップの外ならその端、中ならフレーム境界にする */
function cutPoint(c: Clip, start: number, t: number, fps: number): number {
  const srcTime = c.srcStart + (t - start)
  if (srcTime <= c.srcStart) return c.srcStart
  if (srcTime >= c.srcEnd) return c.srcEnd
  return Math.min(Math.max(snapToFrame(srcTime, fps), c.srcStart), c.srcEnd)
}

/** 浮動小数点の誤差とみなす長さ（秒） */
const EPS = 1e-6

/** 範囲を削除して後ろを詰める。範囲は1フレームでもよい。切った後に残る MIN_CLIP より短い切れ端は、範囲と一緒に消す */
export function deleteRange(clips: Clip[], range: Range, fps: number): Clip[] {
  const starts = clipStarts(clips)
  return clips.flatMap((c, i) => {
    const from = cutPoint(c, starts[i], range.start, fps)
    const to = cutPoint(c, starts[i], range.end, fps)
    if (to - from < EPS) return [c] // このクリップは範囲に入っていない
    const rest: Clip[] = []
    if (from - c.srcStart >= MIN_CLIP - EPS) rest.push({ ...c, srcEnd: from })
    if (c.srcEnd - to >= MIN_CLIP - EPS) rest.push({ ...c, id: newClipId(), srcStart: to })
    return rest
  })
}

/** 範囲だけを残し、それ以外を削除する。範囲そのものが MIN_CLIP より短いときも、範囲は残す */
export function keepRange(clips: Clip[], range: Range, fps: number): Clip[] {
  const starts = clipStarts(clips)
  const inside = clips
    .map((c, i) => ({ ...c, srcStart: cutPoint(c, starts[i], range.start, fps), srcEnd: cutPoint(c, starts[i], range.end, fps) }))
    .filter((c) => clipDuration(c) >= EPS)
  if (inside.length === 0) return clips
  const long = inside.filter((c) => clipDuration(c) >= MIN_CLIP - EPS)
  return long.length > 0 ? long : inside
}

/** 範囲の両端で分割する（範囲そのものを独立したクリップにする） */
export function splitRange(clips: Clip[], range: Range, fps: number): Clip[] {
  return splitAt(splitAt(clips, range.start, fps), range.end, fps)
}

export function moveClip(clips: Clip[], from: number, to: number): Clip[] {
  if (from === to || from < 0 || from >= clips.length) return clips
  const next = clips.slice()
  const [c] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, c)
  return next
}

export function removeClip(clips: Clip[], id: string): Clip[] {
  return clips.filter((c) => c.id !== id)
}

/** クリップの端をドラッグして長さを変える（元動画の範囲内で） */
export function trimClip(
  clips: Clip[],
  id: string,
  edge: 'start' | 'end',
  srcTime: number,
  sourceDuration: number,
  fps: number,
): Clip[] {
  return clips.map((c) => {
    if (c.id !== id) return c
    const t = snapToFrame(srcTime, fps)
    if (edge === 'start') {
      return { ...c, srcStart: Math.min(Math.max(0, t), c.srcEnd - MIN_CLIP) }
    }
    return { ...c, srcEnd: Math.max(Math.min(sourceDuration, t), c.srcStart + MIN_CLIP) }
  })
}

export function updateClip(clips: Clip[], id: string, patch: Partial<Clip>): Clip[] {
  return clips.map((c) => (c.id === id ? { ...c, ...patch } : c))
}

/**
 * 書き出しで、クリップ c から取り出すフレームの時刻（元の動画の秒）。フレームの中心の時刻にして、境界で前のフレームを拾わないようにする。
 * 映像が音声より遅れて始まる動画では、最初のフレーム（firstFrame 秒）より前に絵がない。黒い画面にせず、最初のフレームを出す
 */
export function frameTimes(c: Clip, count: number, fps: number, firstFrame: number): number[] {
  return Array.from({ length: count }, (_, k) => Math.max(c.srcStart + (k + 0.5) / fps, firstFrame))
}

/**
 * 拡大・位置の設定から、出力フレーム（幅 w, 高さ h）上の描画矩形を求める。
 * プレビュー（CSS）と書き出し（Canvas）で同じ計算を使う。
 */
export function placement(w: number, h: number, zoom: number, panX: number, panY: number) {
  const dw = w * zoom
  const dh = h * zoom
  const dx = (w - dw) / 2 + (panX * Math.abs(dw - w)) / 2
  const dy = (h - dh) / 2 + (panY * Math.abs(dh - h)) / 2
  return { dx, dy, dw, dh }
}
