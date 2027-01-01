import { describe, expect, it } from 'vitest'
import { dragKey, emptyHistory, record, type History } from './history'
import { createInitialClips, moveClip, splitAt, trimClip, updateClip } from './timeline'

const fps = 30
const opened = (): History => ({ ...emptyHistory, present: createInitialClips(10) })
/** 2つに分けて、1回元に戻した状態（やり直しが1つある） */
const undone = (): History => {
  const h = opened()
  return { ...h, future: [splitAt(h.present, 5, fps)] }
}

describe('record', () => {
  it('編集を積み、やり直しを消す', () => {
    const h = undone()
    const next = record(h, splitAt(h.present, 3, fps), 0)
    expect(next.past).toEqual([h.present])
    expect(next.present).toHaveLength(2)
    expect(next.future).toEqual([])
  })

  it('中身が変わらない編集は積まず、やり直しも残す', () => {
    const h = undone()
    const id = h.present[0].id
    expect(record(h, moveClip(h.present, 0, -1), 0)).toBe(h) // 先頭のクリップで Alt＋←
    expect(record(h, moveClip(h.present, 0, 1), 0)).toBe(h) // 末尾のクリップで Alt＋→
    expect(record(h, trimClip(h.present, id, 'start', -2, 10, fps), 0, dragKey(1))).toBe(h) // 元の動画の外へ伸ばす
    const ntsc = { ...h, present: createInitialClips((301 * 1001) / 30000) } // 端を丸めると、計算の誤差だけずれる
    expect(record(ntsc, trimClip(ntsc.present, ntsc.present[0].id, 'end', 99, (301 * 1001) / 30000, 30000 / 1001), 0, dragKey(1))).toBe(ntsc)
    expect(record(h, updateClip(h.present, id, { zoom: 1, panX: 0, panY: 0 }), 0)).toBe(h) // 100%のまま「100%に戻す」
  })

  it('1回のドラッグは、途中で長く止めても1つの操作にまとめる', () => {
    const start = opened()
    const id = start.present[0].id
    const trim = (h: History, t: number, now: number, dragId: number) => record(h, trimClip(h.present, id, 'end', t, 10, fps), now, dragKey(dragId))
    let h = trim(start, 9, 0, 1)
    h = trim(h, 8, 5000, 1)
    expect(h.past).toEqual([start.present])
    h = trim(h, 7, 5100, 2)
    expect(h.past).toHaveLength(2)
  })

  it('スライダーは、続けて動かした分だけをまとめる', () => {
    const start = opened()
    const id = start.present[0].id
    const zoom = (h: History, value: number, now: number) => record(h, updateClip(h.present, id, { zoom: value }), now, `zoom-${id}`)
    let h = zoom(start, 1.1, 0)
    h = zoom(h, 1.2, 1000)
    expect(h.past).toHaveLength(1)
    h = zoom(h, 1.3, 3000)
    expect(h.past).toHaveLength(2)
  })
})
