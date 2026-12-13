import type { ComponentType, ReactNode } from 'react'
import { Button, Menu, MenuItem } from '@knk1313/plain-ui/components'
import {
  ArrowLeftIcon,
  ArrowLeftToLineIcon,
  ArrowRightIcon,
  ArrowRightToLineIcon,
  Maximize2Icon,
  CropIcon,
  EllipsisIcon,
  ScissorsIcon,
  Trash2Icon,
  XIcon,
  ZoomInIcon,
} from '@knk1313/plain-ui/icons'
import { clipDuration, type Clip, type Range } from '../lib/timeline'
import { formatTime } from '../lib/format'

interface Props {
  /** 1024px 以上の画面か */
  wide: boolean
  /** 選んでいる範囲（なければ null） */
  range: Range | null
  /** 選んでいるクリップ（なければ null） */
  clip: Clip | null
  clipIndex: number
  clipCount: number
  actions: {
    setIn: () => void
    setOut: () => void
    split: () => void
    deleteRange: () => void
    keepRange: () => void
    clearRange: () => void
    moveClip: (dir: -1 | 1) => void
    adjustClip: () => void
    deleteClip: () => void
    clearClip: () => void
    fit: () => void
  }
}

interface Tool {
  key: string
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' }>
  label: string
  /** マウスを乗せたときに出す説明（何をするか、ショートカット） */
  hint: string
  onClick: () => void
  danger?: boolean
  /** 1024px 以上でもアイコンを付ける（分割と削除） */
  wideIcon?: boolean
  disabled?: boolean
  keys?: string
  /** 狭い画面では、メニューに入れる */
  more?: boolean
  /** 狭い画面では出さない（空いた所を押せば同じことができる） */
  wideOnly?: boolean
  /** 広い画面では、右端に控えめに置く */
  trailing?: boolean
}

/**
 * 編集のツールバー。選んでいるもの（範囲、クリップ、なし）に合わせて中身を切り替える。
 * 1024px 以上は文字のボタンを横に並べる（アイコンは分割と削除だけ）。
 * それ未満はアイコンの下に文字を置いて4つまで並べ、残りは「その他の操作」のメニューに入れる。
 * 削除は、どの場合も並びの最後に置く。
 */
export function EditToolbar({ wide, range, clip, clipIndex, clipCount, actions }: Props) {
  const inTool: Tool = { key: 'in', icon: ArrowLeftToLineIcon, label: '始点にする', hint: '範囲の始まりを再生位置にする（I）', onClick: actions.setIn, keys: 'I' }
  const outTool: Tool = { key: 'out', icon: ArrowRightToLineIcon, label: '終点にする', hint: '範囲の終わりを再生位置にする（O）', onClick: actions.setOut, keys: 'O' }

  let label: string
  let tools: Tool[]
  if (range) {
    label = `範囲 ${formatTime(range.start)}〜${formatTime(range.end)}（${(range.end - range.start).toFixed(2)}秒）`
    tools = [
      { key: 'split', icon: ScissorsIcon, label: '分割する', hint: '範囲の両端で分割する（S）', onClick: actions.split, wideIcon: true, keys: 'S' },
      { key: 'keep', icon: CropIcon, label: '範囲だけ残す', hint: '範囲の外を削除する', onClick: actions.keepRange },
      { ...inTool, more: true },
      { ...outTool, more: true },
      { key: 'clear', icon: XIcon, label: '範囲を解除する', hint: '範囲の選択をやめる（Esc）', onClick: actions.clearRange, keys: 'Escape', more: true, trailing: true },
      { key: 'del', icon: Trash2Icon, label: '削除する', hint: '範囲を削除して詰める（Delete）', onClick: actions.deleteRange, danger: true, wideIcon: true, keys: 'Delete' },
    ]
  } else if (clip) {
    label = `クリップ #${clipIndex + 1}（${clipDuration(clip).toFixed(2)}秒）`
    tools = [
      { key: 'prev', icon: ArrowLeftIcon, label: '前へ', hint: '選んだクリップを前へ移動する（Alt＋←）', onClick: () => actions.moveClip(-1), disabled: clipIndex <= 0 },
      { key: 'next', icon: ArrowRightIcon, label: '後ろへ', hint: '選んだクリップを後ろへ移動する（Alt＋→）', onClick: () => actions.moveClip(1), disabled: clipIndex >= clipCount - 1 },
      ...(wide ? [] : [{ key: 'adjust', icon: ZoomInIcon, label: '拡大・位置', hint: '映像の拡大率と位置を変える', onClick: actions.adjustClip }]),
      { key: 'clear', icon: XIcon, label: '選択を解除する', hint: 'クリップの選択をやめる（Esc）', onClick: actions.clearClip, keys: 'Escape', wideOnly: true, trailing: true },
      { key: 'del', icon: Trash2Icon, label: '削除する', hint: '選んだクリップを削除する（Delete）', onClick: actions.deleteClip, danger: true, wideIcon: true, keys: 'Delete' },
    ]
  } else {
    label = 'クリップか範囲を選ぶと、ほかの操作が出ます。'
    tools = [
      { key: 'split', icon: ScissorsIcon, label: '分割する', hint: '再生位置で分割する（S）', onClick: actions.split, wideIcon: true, keys: 'S' },
      inTool,
      outTool,
      // 広い画面では、再生の行に同じボタンがある
      ...(wide ? [] : [{ key: 'fit', icon: Maximize2Icon, label: '全体を表示', hint: 'タイムラインの全体を表示する', onClick: actions.fit }]),
    ]
  }
  const selecting = !!range || !!clip

  if (wide) {
    const main = tools.filter((t) => !t.trailing)
    const trailing = tools.filter((t) => t.trailing)
    return (
      <div className="flex items-center gap-4">
        <p className={`shrink-0 text-sm tabular-nums ${selecting ? 'font-medium' : 'text-muted-foreground'}`}>{label}</p>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {main.map((t) => {
            const Icon = t.icon
            return (
              <Button key={t.key} variant={t.danger ? 'danger' : 'secondary'} onClick={t.onClick} disabled={t.disabled} aria-keyshortcuts={t.keys} title={t.hint}>
                {t.wideIcon && <Icon className="size-4" aria-hidden="true" />}
                {t.label}
              </Button>
            )
          })}
          {trailing.map((t) => (
            <Button key={t.key} variant="ghost" className="ml-auto" onClick={t.onClick} aria-keyshortcuts={t.keys} title={t.hint}>
              {t.label}
            </Button>
          ))}
        </div>
      </div>
    )
  }

  // 狭い画面：何を選んでいるかを1行で示し、その下に操作を並べる
  const shown = tools.filter((t) => !t.more && !t.wideOnly)
  const more = tools.filter((t) => t.more)
  const cell = (t: Tool): ReactNode => {
    const Icon = t.icon
    return (
      <Button key={t.key} variant={t.danger ? 'danger' : 'secondary'} onClick={t.onClick} disabled={t.disabled} title={t.hint} className="w-full">
        <span className="flex flex-col items-center gap-1">
          <Icon className="size-5" aria-hidden="true" />
          <span>{t.label}</span>
        </span>
      </Button>
    )
  }
  return (
    <div className="space-y-1">
      {selecting && <p className="text-sm font-medium tabular-nums">{label}</p>}
      <div className="grid min-w-0 auto-cols-fr grid-flow-col items-center gap-2">
        {shown.filter((t) => !t.danger).map(cell)}
        {more.length > 1 && (
          <div className="grid place-items-center">
            <Menu label="その他の操作" icon={<EllipsisIcon className="size-5" aria-hidden="true" />}>
              {more.map((t) => (
                <MenuItem key={t.key} onClick={t.onClick} description={t.hint}>
                  {t.label}
                </MenuItem>
              ))}
            </Menu>
          </div>
        )}
        {shown.filter((t) => t.danger).map(cell)}
      </div>
    </div>
  )
}
