/** 秒を 00:00.00 形式に */
export function formatTime(sec: number, withHours = false): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0
  // 先に小数2桁へ丸める。分と秒に分けてから丸めると、59.996秒が「00:60.00」になる
  sec = Math.round(sec * 100) / 100
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const ss = s.toFixed(2).padStart(5, '0')
  const mm = String(m).padStart(2, '0')
  return withHours || h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

/** 秒と、フレーム番号つき表示（例: 00:12.40 / 372f） */
export function formatTimecode(sec: number, fps: number): string {
  return `${formatTime(sec)}  [${Math.round(sec * fps)}f]`
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}

export function formatDurationJa(sec: number): string {
  if (!Number.isFinite(sec)) return '—'
  const s = Math.max(0, Math.round(sec))
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}分${s % 60}秒` : `${s}秒`
}
