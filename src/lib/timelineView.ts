// タイムラインの表示（横スクロールの位置と、中身の幅）の計算。単位は px と秒。

/** タイムラインの左右の余白（px） */
export const PAD = 16
/** 全体が収まらないときに、終わりの後ろに空けておく幅（px） */
const TAIL = 200

/** 今見えている範囲。left は横スクロールの位置 */
export interface View {
  left: number
  width: number
}

/**
 * 中身の幅。全体が収まるときは、見えている幅と同じにして、横にスクロールできないようにする。
 * 後ろの空きまで足すと、「全体を表示する」を押しても右へずれたまま残り、始まりが隠れる
 */
export function contentWidth(total: number, pps: number, viewWidth: number): number {
  const width = PAD * 2 + total * pps
  return width <= viewWidth ? viewWidth : width + TAIL
}

/** 再生位置（中身の左端からの px）が見える、横スクロールの位置。見えていれば動かさない */
export function followPlayhead(px: number, view: View, playing: boolean): number {
  const right = view.left + view.width - (playing ? 40 : 0)
  if (px >= view.left && px <= right) return view.left
  // 再生中は左端に寄せて、先を長く見せる。止めて動かしたときは、前後が見えるように真ん中に出す
  return Math.max(0, px - (playing ? 40 : view.width / 2))
}

/** 表示倍率を from から to（px/秒）に変えた後の、横スクロールの位置。再生位置（見えていなければ真ん中）を、同じ所に留める */
export function scrollAfterZoom(playhead: number, from: number, to: number, view: View): number {
  const px = PAD + playhead * from - view.left
  const visible = px >= 0 && px <= view.width
  const x = visible ? px : view.width / 2
  const t = visible ? playhead : (view.left + x - PAD) / from
  return Math.max(0, PAD + t * to - x)
}
