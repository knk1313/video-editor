import { Button, Tooltip } from '@knk1313/plain-ui/components'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  Maximize2Icon,
  PauseIcon,
  PlayIcon,
  Redo2Icon,
  SkipBackIcon,
  SkipForwardIcon,
  Undo2Icon,
  ZoomInIcon,
  Volume2Icon,
  VolumeXIcon,
  ZoomOutIcon,
} from '@knk1313/plain-ui/icons'
import { formatTime } from '../lib/format'

interface Props {
  /** 1024px 以上の画面か */
  wide: boolean
  playhead: number
  total: number
  playing: boolean
  canPlay: boolean
  canUndo: boolean
  canRedo: boolean
  /** 1フレームの長さ（秒） */
  frame: number
  onPlay: () => void
  onPause: () => void
  /** 再生を止めて、その時刻へ移る */
  onSeek: (t: number) => void
  onUndo: () => void
  onRedo: () => void
  /** タイムラインの表示倍率を、この倍に変える */
  onZoom: (factor: number) => void
  onFit: () => void
  /** プレビューの音を消しているか */
  muted: boolean
  onToggleMute: () => void
}

/** 再生の操作の行：時刻、再生のボタン、表示倍率、取り消し */
export function Transport({ wide, playhead, total, playing, canPlay, canUndo, canRedo, frame, onPlay, onPause, onSeek, onUndo, onRedo, onZoom, onFit, muted, onToggleMute }: Props) {
  return (
    <section className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-t bg-card px-2 py-1 text-card-foreground lg:col-span-2 lg:px-4" aria-label="再生の操作">
      {/* 狭い画面では、再生位置と全体の長さを2行に分けて幅を抑える */}
      <p className={`text-sm whitespace-nowrap tabular-nums ${wide ? '' : 'flex flex-col leading-tight'}`} aria-label="再生位置">
        <span className="font-semibold">{formatTime(playhead)}</span>
        <span className="text-muted-foreground">
          {wide ? ' / ' : ''}
          {formatTime(total)}
        </span>
      </p>
      <div className="flex items-center gap-1">
        {wide && (
          <Tooltip content="先頭へ（Home）">
            <Button size="icon" variant="ghost" aria-label="先頭へ" onClick={() => onSeek(0)}>
              <SkipBackIcon className="size-5" aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
        <Tooltip content="1フレーム戻る（←）">
          <Button size="icon" variant="ghost" aria-label="1フレーム戻る" onClick={() => onSeek(playhead - frame)}>
            <ChevronLeftIcon className="size-5" aria-hidden="true" />
          </Button>
        </Tooltip>
        <Tooltip content={playing ? '一時停止（Space）' : '再生（Space）'}>
          <Button
            size="icon"
            variant="secondary"
            aria-label={playing ? '一時停止' : '再生'}
            onClick={() => (playing ? onPause() : onPlay())}
            disabled={!canPlay}
          >
            {playing ? <PauseIcon className="size-5" aria-hidden="true" /> : <PlayIcon className="size-5" aria-hidden="true" />}
          </Button>
        </Tooltip>
        <Tooltip content="1フレーム進む（→）">
          <Button size="icon" variant="ghost" aria-label="1フレーム進む" onClick={() => onSeek(playhead + frame)}>
            <ChevronRightIcon className="size-5" aria-hidden="true" />
          </Button>
        </Tooltip>
        {wide && (
          <Tooltip content="末尾へ（End）">
            <Button size="icon" variant="ghost" aria-label="末尾へ" onClick={() => onSeek(total)}>
              <SkipForwardIcon className="size-5" aria-hidden="true" />
            </Button>
          </Tooltip>
        )}
      </div>
      <div className="flex items-center justify-end gap-1">
        {wide && (
          <>
            <Tooltip content="タイムラインを縮小する（⌘＋ホイール）">
              <Button size="icon" variant="ghost" aria-label="タイムラインを縮小する" onClick={() => onZoom(1 / 1.5)}>
                <ZoomOutIcon className="size-5" aria-hidden="true" />
              </Button>
            </Tooltip>
            <Tooltip content="タイムラインを拡大する（⌘＋ホイール）">
              <Button size="icon" variant="ghost" aria-label="タイムラインを拡大する" onClick={() => onZoom(1.5)}>
                <ZoomInIcon className="size-5" aria-hidden="true" />
              </Button>
            </Tooltip>
            <Tooltip content="タイムラインの全体を表示する">
              <Button size="icon" variant="ghost" aria-label="タイムラインの全体を表示する" onClick={onFit}>
                <Maximize2Icon className="size-5" aria-hidden="true" />
              </Button>
            </Tooltip>
            <span className="mx-2 h-6 border-l" aria-hidden="true" />
          </>
        )}
        <Tooltip content={muted ? 'プレビューの音を出す' : 'プレビューの音を消す'}>
          <Button size="icon" variant="ghost" aria-label={muted ? 'プレビューの音を出す' : 'プレビューの音を消す'} aria-pressed={muted} onClick={onToggleMute}>
            {muted ? <VolumeXIcon className="size-5" aria-hidden="true" /> : <Volume2Icon className="size-5" aria-hidden="true" />}
          </Button>
        </Tooltip>
        <Tooltip content="元に戻す（⌘Z）">
          <Button size="icon" variant="ghost" aria-label="元に戻す" aria-keyshortcuts="Meta+Z" onClick={onUndo} disabled={!canUndo}>
            <Undo2Icon className="size-5" aria-hidden="true" />
          </Button>
        </Tooltip>
        <Tooltip content="やり直す（⇧⌘Z）">
          <Button size="icon" variant="ghost" aria-label="やり直す" aria-keyshortcuts="Meta+Shift+Z" onClick={onRedo} disabled={!canRedo}>
            <Redo2Icon className="size-5" aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
    </section>
  )
}
