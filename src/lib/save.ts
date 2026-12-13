// 書き出したファイルを保存する手段を選ぶ。
// 通常のタブでは <a download> と File System Access API を使う。
// claude.ai の非公開ページ（iframe の中）ではどちらも使えないので、
// ページの downloads 機能（window.claude.use("downloads")）で保存する。

export interface HostSaver {
  save(req: { filename: string; data: Blob }): Promise<{ status: 'saved' | 'delivered' }>
}

/** iframe の中で動いているか */
export const inFrame = (() => {
  try {
    return window.self !== window.top
  } catch {
    return true
  }
})()

/** 保存先を先に選ぶ方法（File System Access API）が使えるか */
export const canPickFile = !inFrame && typeof window !== 'undefined' && 'showSaveFilePicker' in window

let saverPromise: Promise<HostSaver | null> | null = null

/** ページの downloads 機能を取り出す。使えない環境では null */
export function getHostSaver(): Promise<HostSaver | null> {
  if (!saverPromise) {
    const c = (window as unknown as { claude?: { use?: (name: string) => Promise<unknown> } }).claude
    saverPromise =
      c && typeof c.use === 'function'
        ? c.use('downloads').then(
            (ns) => (ns as HostSaver | null) ?? null,
            () => null,
          )
        : Promise.resolve(null)
  }
  return saverPromise
}

/** downloads 機能のエラーを、画面に出す文に置き換える */
export function saveErrorMessage(e: unknown): string | null {
  const code = (e as { code?: string } | null)?.code
  switch (code) {
    case 'declined':
      return null // 利用者が保存をやめた。何も出さない
    case 'rate_limited':
      return '保存の確認がまだ開いています。少し待ってから、もう一度保存してください。'
    case 'too_large':
      return 'ファイルが大きすぎて、この画面では保存できません。解像度か画質を下げて書き出してください。'
    case 'host_unavailable':
      return 'この画面では保存できません。パソコンかスマートフォンのブラウザーで開き直してください。'
    default:
      return '保存できませんでした。もう一度保存してください。'
  }
}
