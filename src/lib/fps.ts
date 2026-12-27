/** 動きの多い所を探すときの、区切りのフレーム数 */
const WINDOW = 60

/** フレームレートを 23.976 / 29.97 などの一般的な値に寄せる */
function normalizeFps(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 30
  const common = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 90, 100, 120000 / 1001, 120]
  // 最も近い一般的な値を選ぶ（2% 以内のときだけ）。
  // スマートフォンの動画のようにフレームの間隔が揺れる動画は、平均が 29.5 などになるので、近い一般的な値に寄せる
  let best = 0
  let bestErr = 0.02
  for (const c of common) {
    const err = Math.abs(raw - c) / c
    if (err < bestErr) {
      bestErr = err
      best = c
    }
  }
  return best || Math.min(120, Math.max(1, Math.round(raw * 100) / 100))
}

/**
 * 全フレームの時刻（秒）から、編集と書き出しに使うフレームレートを決める。
 * 画面の収録のように、動きのない所でフレームが減る動画では、平均ではなく、いちばん細かい所に合わせる
 */
export function estimateFps(timestamps: number[]): number {
  const t = timestamps.toSorted((a, b) => a - b)
  const last = t.length - 1
  const average = last / (t[last] - t[0])
  const n = Math.min(WINDOW, last)
  let peak = 0
  for (let i = 0; i + n <= last; i++) peak = Math.max(peak, n / (t[i + n] - t[i]))
  // 差が小さいときは、時刻の丸めの誤差が少ない平均を使う
  return normalizeFps(peak > average * 1.02 ? peak : average)
}
