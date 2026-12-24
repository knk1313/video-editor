import { describe, expect, it } from 'vitest'
import { formatTime } from './format'
import { createInitialClips, deleteRange, totalDuration } from './timeline'

describe('formatTime', () => {
  it('分と秒を、小数2桁まで示す', () => {
    expect(formatTime(0)).toBe('00:00.00')
    expect(formatTime(12.4)).toBe('00:12.40')
    expect(formatTime(75.5)).toBe('01:15.50')
    expect(formatTime(3661)).toBe('1:01:01.00')
  })

  it('秒の丸めで60秒になるときは、分を繰り上げる', () => {
    expect(formatTime(59.994)).toBe('00:59.99')
    expect(formatTime(59.996)).toBe('01:00.00')
    expect(formatTime(3599.999)).toBe('1:00:00.00')
  })

  it('クリップの長さを足して誤差が出ても、ちょうど1分は1分と示す', () => {
    const clips = deleteRange(createInitialClips(70), { start: 6 + 1 / 24, end: 16 + 1 / 24 }, 24)
    expect(totalDuration(clips)).toBeCloseTo(60, 6)
    expect(formatTime(totalDuration(clips))).toBe('01:00.00')
  })
})
