import { describe, expect, it } from 'vitest'
import {
  clipStarts,
  createInitialClips,
  deleteRange,
  keepRange,
  locate,
  moveClip,
  placement,
  splitAt,
  splitRange,
  totalDuration,
  trimClip,
  type Clip,
} from './timeline'

const FPS = 30
const spans = (clips: Clip[]) => clips.map((c) => [+c.srcStart.toFixed(3), +c.srcEnd.toFixed(3)])

describe('splitAt', () => {
  it('再生位置で2つに分け、フレームの境目に合わせる', () => {
    const clips = splitAt(createInitialClips(10), 4.01, FPS)
    expect(spans(clips)).toEqual([
      [0, 4],
      [4, 10],
    ])
    expect(clips[0].id).not.toBe(clips[1].id)
  })

  it('クリップの端のごく近くでは分けない', () => {
    const clips = createInitialClips(10)
    expect(splitAt(clips, 0.01, FPS)).toBe(clips)
    expect(splitAt(clips, 9.99, FPS)).toBe(clips)
  })

  it('並べ替えた後も、タイムラインの時刻で分ける', () => {
    let clips = splitAt(createInitialClips(10), 4, FPS) // [0-4][4-10]
    clips = moveClip(clips, 1, 0) // [4-10][0-4]
    clips = splitAt(clips, 7, FPS) // タイムラインの7秒目は、2つ目のクリップ（元の動画の1秒目）
    expect(spans(clips)).toEqual([
      [4, 10],
      [0, 1],
      [1, 4],
    ])
  })
})

describe('deleteRange', () => {
  it('範囲を消して後ろを詰める', () => {
    const clips = deleteRange(createInitialClips(12), { start: 2, end: 4 }, FPS)
    expect(spans(clips)).toEqual([
      [0, 2],
      [4, 12],
    ])
    expect(totalDuration(clips)).toBeCloseTo(10)
  })

  it('複数のクリップにまたがる範囲を消す', () => {
    let clips = splitAt(createInitialClips(12), 5, FPS) // [0-5][5-12]
    clips = deleteRange(clips, { start: 3, end: 8 }, FPS)
    expect(spans(clips)).toEqual([
      [0, 3],
      [8, 12],
    ])
  })

  it('先頭から末尾までを消すと空になる', () => {
    expect(deleteRange(createInitialClips(5), { start: 0, end: 5 }, FPS)).toEqual([])
  })
})

describe('keepRange', () => {
  it('範囲の外を消す', () => {
    const clips = keepRange(createInitialClips(12), { start: 3, end: 7 }, FPS)
    expect(spans(clips)).toEqual([[3, 7]])
  })
})

describe('splitRange', () => {
  it('範囲の両端で分ける', () => {
    const clips = splitRange(createInitialClips(12), { start: 3, end: 7 }, FPS)
    expect(spans(clips)).toEqual([
      [0, 3],
      [3, 7],
      [7, 12],
    ])
  })
})

describe('moveClip', () => {
  it('クリップを前後に動かす', () => {
    const clips = splitRange(createInitialClips(12), { start: 3, end: 7 }, FPS)
    expect(spans(moveClip(clips, 2, 0))).toEqual([
      [7, 12],
      [0, 3],
      [3, 7],
    ])
    expect(moveClip(clips, 1, 1)).toBe(clips)
  })
})

describe('trimClip', () => {
  it('元の動画の範囲の外へは伸ばせない', () => {
    const clips = splitAt(createInitialClips(10), 5, FPS)
    const id = clips[1].id
    expect(spans(trimClip(clips, id, 'end', 99, 10, FPS))[1]).toEqual([5, 10])
    expect(spans(trimClip(clips, id, 'start', -3, 10, FPS))[1]).toEqual([0, 10])
  })

  it('最短の長さより短くはできない', () => {
    const clips = createInitialClips(10)
    const out = trimClip(clips, clips[0].id, 'end', 0, 10, FPS)
    expect(out[0].srcEnd - out[0].srcStart).toBeGreaterThanOrEqual(0.05)
  })
})

describe('locate と clipStarts', () => {
  it('タイムラインの時刻を、クリップと元の動画の時刻に直す', () => {
    const clips = moveClip(splitAt(createInitialClips(10), 4, FPS), 1, 0) // [4-10][0-4]
    expect(clipStarts(clips)).toEqual([0, 6])
    expect(locate(clips, 1)).toEqual({ index: 0, srcTime: 5 })
    expect(locate(clips, 7)).toEqual({ index: 1, srcTime: 1 })
    expect(locate(clips, 100)).toEqual({ index: 1, srcTime: 4 })
    expect(locate([], 1)).toBeNull()
  })
})

describe('placement', () => {
  it('等倍なら枠いっぱいに描く', () => {
    expect(placement(1920, 1080, 1, 0, 0)).toEqual({ dx: 0, dy: 0, dw: 1920, dh: 1080 })
  })

  it('200%で横の位置を最大にすると、映像が右へ動き、映像の左端が枠の左端にそろう', () => {
    const p = placement(1920, 1080, 2, 1, 0)
    expect(p.dw).toBe(3840)
    expect(p.dx).toBe(0)
    expect(placement(1920, 1080, 2, -1, 0).dx + 3840).toBe(1920)
  })

  it('50%なら中央に小さく描く', () => {
    expect(placement(1000, 500, 0.5, 0, 0)).toEqual({ dx: 250, dy: 125, dw: 500, dh: 250 })
  })
})
