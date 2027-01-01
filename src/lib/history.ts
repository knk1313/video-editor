import type { Clip } from './timeline'

export interface History {
  past: Clip[][]
  present: Clip[]
  future: Clip[][]
  lastKey: string | null
  lastAt: number
}

export const emptyHistory: History = { past: [], present: [], future: [], lastKey: null, lastAt: 0 }

/** ドラッグ1回分の key。離すまで、どれだけ時間がかかっても1つの操作にまとめる */
export const dragKey = (dragId: number) => `drag-${dragId}`

/** 中身が同じ並びか。時刻は、フレームの境目に丸めたときの誤差を無視して比べる */
const sameClips = (a: Clip[], b: Clip[]) =>
  a.length === b.length &&
  a.every((c, i) => c.id === b[i].id && (['srcStart', 'srcEnd', 'zoom', 'panX', 'panY'] as const).every((k) => Math.abs(c[k] - b[i][k]) < 1e-6))

/**
 * 編集の結果を履歴に積む。中身が変わらない編集は積まない（元に戻すが空振りし、やり直しが消えるため）。
 * key が直前と同じなら1つの操作としてまとめる。スライダーは同じ key を使い続けるので、1.5秒あいたら別の操作にする
 */
export function record(h: History, next: Clip[], now: number, key?: string): History {
  if (next === h.present || sameClips(next, h.present)) return h
  if (key && key === h.lastKey && (key.startsWith('drag-') || now - h.lastAt < 1500)) {
    return { ...h, present: next, lastAt: now }
  }
  return { past: [...h.past.slice(-99), h.present], present: next, future: [], lastKey: key ?? null, lastAt: now }
}
