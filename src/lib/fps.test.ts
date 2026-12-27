import { describe, expect, it } from 'vitest'
import { estimateFps } from './fps'

/** start 秒から、fps で count 枚のフレームの時刻 */
const frames = (start: number, fps: number, count: number) => Array.from({ length: count }, (_, i) => start + i / fps)
/** MKV や WebM のように、時刻をミリ秒に丸める */
const ms = (times: number[]) => times.map((t) => Math.round(t * 1000) / 1000)

describe('estimateFps', () => {
  it('一定のフレームレートは、そのまま返す', () => {
    for (const fps of [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60, 120]) {
      expect(estimateFps(frames(0, fps, fps * 20))).toBe(fps)
      expect(estimateFps(ms(frames(0.023, fps, fps * 20)))).toBe(fps)
    }
  })

  it('始めや終わりに動きの少ない所があっても、動いている所のフレームレートにする', () => {
    const still = 4
    const quietStart = [...frames(0, still, 80), ...frames(20, 60, 2400)]
    const quietEnd = [...frames(0, 60, 600), ...frames(10, still, 200)]
    expect(estimateFps(quietStart)).toBe(60)
    expect(estimateFps(quietEnd)).toBe(60)
    expect(estimateFps(ms(quietStart))).toBe(60)
  })

  it('フレームの間隔が揺れるスマートフォンの動画は、近い一般的な値にする', () => {
    const jitter = frames(0, 29.6, 900).map((t, i) => t + [0, 0.003, -0.002, 0.001][i % 4])
    expect(estimateFps(jitter)).toBe(30000 / 1001)
  })

  it('フレームの並びが時刻の順でなくても（Bフレームのある動画）、同じ値になる', () => {
    const shuffled = frames(0, 30, 300).map((_, i, all) => all[i % 3 === 1 && i + 1 < 300 ? i + 1 : i % 3 === 2 ? i - 1 : i])
    expect(estimateFps(shuffled)).toBe(30)
  })

  it('短い動画は、ある分のフレームだけで決める', () => {
    expect(estimateFps(frames(0, 30, 10))).toBe(30)
    expect(estimateFps([0])).toBe(30)
    expect(estimateFps([])).toBe(30)
  })
})
