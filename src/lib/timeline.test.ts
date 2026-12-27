import { describe, expect, it } from 'vitest'
import {
  clipStarts,
  createInitialClips,
  deleteRange,
  frameTimes,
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

  it.each([24, 25, 30, 60])('1フレームだけの範囲も消す（%i fps）', (fps) => {
    const clips = deleteRange(createInitialClips(12), { start: 5, end: 5 + 1 / fps }, fps)
    expect(clips).toHaveLength(2)
    expect(totalDuration(clips)).toBeCloseTo(12 - 1 / fps, 6)
  })

  it('範囲の隣にある短いクリップは消さない', () => {
    let clips = splitAt(createInitialClips(12), 5, 60)
    clips = trimClip(clips, clips[0].id, 'start', 4.95, 12, 60) // [4.95-5][5-12]
    expect(spans(deleteRange(clips, { start: 0.05, end: 2.05 }, 60))).toEqual([
      [4.95, 5],
      [7, 12],
    ])
  })

  it('切った後に残る、最短の長さより短い切れ端は、範囲と一緒に消す', () => {
    expect(spans(deleteRange(createInitialClips(12), { start: 1 / FPS, end: 4 }, FPS))).toEqual([[4, 12]])
  })

  it('範囲に入らないクリップは、そのまま残す', () => {
    const clips = splitAt(createInitialClips(12), 5, FPS)
    const out = deleteRange(clips, { start: 5, end: 8 }, FPS)
    expect(out[0]).toBe(clips[0])
  })
})

describe('keepRange', () => {
  it('範囲の外を消す', () => {
    const clips = keepRange(createInitialClips(12), { start: 3, end: 7 }, FPS)
    expect(spans(clips)).toEqual([[3, 7]])
  })

  it.each([24, 25, 30, 60])('1フレームだけの範囲も、消さずに残す（%i fps）', (fps) => {
    const clips = keepRange(createInitialClips(12), { start: 5, end: 5 + 1 / fps }, fps)
    expect(clips).toHaveLength(1)
    expect(clips[0].srcStart).toBeCloseTo(5, 6)
    expect(totalDuration(clips)).toBeCloseTo(1 / fps, 6)
  })

  it('複数のクリップにまたがる範囲を残し、隣のクリップの短い切れ端は残さない', () => {
    const clips = splitRange(createInitialClips(12), { start: 3, end: 7 }, FPS) // [0-3][3-7][7-12]
    expect(spans(keepRange(clips, { start: 2, end: 5 }, FPS))).toEqual([
      [2, 3],
      [3, 5],
    ])
    expect(spans(keepRange(clips, { start: 3 - 1 / FPS, end: 7 }, FPS))).toEqual([[3, 7]])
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

describe('frameTimes', () => {
  const clip = (srcStart: number, srcEnd: number): Clip => ({ ...createInitialClips(1)[0], srcStart, srcEnd })

  it('各フレームの中心の時刻を、元の動画の秒で返す', () => {
    const times = frameTimes(clip(2, 2.1), 3, FPS, 0)
    expect(times.map((t) => +t.toFixed(4))).toEqual([2.0167, 2.05, 2.0833])
  })

  it('映像が音声より遅れて始まる動画の先頭では、最初のフレームの時刻にする', () => {
    const times = frameTimes(clip(0, 0.2), 6, FPS, 0.1)
    expect(times.map((t) => +t.toFixed(4))).toEqual([0.1, 0.1, 0.1, 0.1167, 0.15, 0.1833])
  })
})
