import { describe, expect, it } from 'vitest'
import { contentWidth, followPlayhead, scrollAfterZoom } from './timelineView'

describe('contentWidth', () => {
  it('全体が収まるときは、横にスクロールできない幅にする', () => {
    // 「全体を表示する」の倍率は（幅 − 80）÷ 長さ
    expect(contentWidth(60, (1000 - 80) / 60, 1000)).toBe(1000)
  })
  it('収まらないときは、終わりの後ろに空きを付ける', () => {
    expect(contentWidth(60, 100, 1000)).toBe(6232)
  })
})

describe('followPlayhead', () => {
  const view = { left: 1000, width: 800 }
  it('見えている間は動かさない（端の近くを押しても、画面がずれない）', () => {
    expect(followPlayhead(1000, view, false)).toBe(1000)
    expect(followPlayhead(1795, view, false)).toBe(1000)
  })
  it('止めているときに外へ出たら、真ん中に出す', () => {
    expect(followPlayhead(1801, view, false)).toBe(1401)
    expect(followPlayhead(990, view, false)).toBe(590)
    expect(followPlayhead(16, view, false)).toBe(0)
  })
  it('再生中は、右端に着く前に左端へ寄せる', () => {
    expect(followPlayhead(1761, view, true)).toBe(1721)
    expect(followPlayhead(1759, view, true)).toBe(1000)
  })
})

describe('scrollAfterZoom', () => {
  it('再生位置を、画面の同じ所に留める', () => {
    // 45秒の位置は、1倍（10px/秒）で左から466px
    const left = scrollAfterZoom(45, 10, 40, { left: 0, width: 800 })
    expect(16 + 45 * 40 - left).toBe(466)
  })
  it('再生位置が見えていなければ、見えている所の真ん中を留める', () => {
    const left = scrollAfterZoom(0, 10, 20, { left: 1000, width: 800 })
    expect((left + 400 - 16) / 20).toBe((1000 + 400 - 16) / 10)
  })
  it('縮めて始まりより前になるときは、始まりに合わせる', () => {
    expect(scrollAfterZoom(1, 100, 10, { left: 100, width: 800 })).toBe(10)
    expect(scrollAfterZoom(0, 100, 10, { left: 0, width: 800 })).toBe(0)
  })
})
