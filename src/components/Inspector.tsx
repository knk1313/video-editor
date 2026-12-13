import { Button, Label, Segment, SegmentedControl, Slider } from '@knk1313/plain-ui/components'
import type { Clip } from '../lib/timeline'
import { clipDuration } from '../lib/timeline'
import { formatTime } from '../lib/format'

interface Props {
  clip: Clip | null
  index: number
  onChange: (patch: Partial<Clip>, key: string) => void
  onApplyAll: () => void
}

const ZOOM_PRESETS = [50, 100, 150, 200]

export function Inspector({ clip, index, onChange, onApplyAll }: Props) {
  if (!clip) {
    return (
      <section className="space-y-2" aria-labelledby="inspector-title">
        <h2 id="inspector-title" className="text-lg font-medium">
          クリップ
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          タイムラインのクリップを選ぶと、映像の拡大率と位置を調整できます。
        </p>
      </section>
    )
  }
  const zoomPct = Math.round(clip.zoom * 100)
  const panDisabled = clip.zoom === 1
  return (
    <section className="space-y-6" aria-labelledby="inspector-title">
      <div className="space-y-2">
        <h2 id="inspector-title" className="text-lg font-medium">
          クリップ #{index + 1}
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">元の動画の範囲</dt>
          <dd className="tabular-nums">
            {formatTime(clip.srcStart)}〜{formatTime(clip.srcEnd)}
          </dd>
          <dt className="text-muted-foreground">長さ</dt>
          <dd className="tabular-nums">{clipDuration(clip).toFixed(2)}秒</dd>
        </dl>
      </div>

      <div className="space-y-4">
        <h3 className="text-base font-semibold">映像の拡大・縮小</h3>
        <div className="space-y-2">
          <Label htmlFor="zoom">拡大率</Label>
          <Slider
            id="zoom"
            value={zoomPct}
            min={25}
            max={400}
            step={1}
            unit="%"
            onChange={(v) => onChange({ zoom: v / 100 }, `zoom-${clip.id}`)}
          />
          <SegmentedControl
            aria-label="拡大率の候補"
            value={ZOOM_PRESETS.includes(zoomPct) ? String(zoomPct) : ''}
            onChange={(v) => onChange({ zoom: Number(v) / 100 }, `zoomp-${clip.id}-${v}`)}
          >
            {ZOOM_PRESETS.map((p) => (
              <Segment key={p} value={String(p)}>
                {`${p}%`}
              </Segment>
            ))}
          </SegmentedControl>
        </div>

        <div className="space-y-2">
          <Label htmlFor="pan-x">横の位置</Label>
          <Slider
            id="pan-x"
            value={Math.round(clip.panX * 100)}
            min={-100}
            max={100}
            disabled={panDisabled}
            aria-describedby={panDisabled ? 'pan-help' : undefined}
            onChange={(v) => onChange({ panX: v / 100 }, `panx-${clip.id}`)}
          />
          <Label htmlFor="pan-y">縦の位置</Label>
          <Slider
            id="pan-y"
            value={Math.round(clip.panY * 100)}
            min={-100}
            max={100}
            disabled={panDisabled}
            aria-describedby={panDisabled ? 'pan-help' : undefined}
            onChange={(v) => onChange({ panY: v / 100 }, `pany-${clip.id}`)}
          />
          {panDisabled && (
            <p id="pan-help" className="text-sm leading-relaxed text-muted-foreground">
              拡大率が100%以外のときに、位置を動かせます。
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onChange({ zoom: 1, panX: 0, panY: 0 }, `reset-${clip.id}-${Date.now()}`)}>
            100%に戻す
          </Button>
          <Button size="sm" onClick={onApplyAll}>
            すべてのクリップに適用する
          </Button>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          拡大すると、元の画素を引き伸ばすので細部はぼやけます。出力の解像度は変わりません。
        </p>
      </div>
    </section>
  )
}

interface PanelProps {
  clip: Clip
  index: number
  onChange: (patch: Partial<Clip>, key: string) => void
  onClose: () => void
}

/** 1024px 未満の画面で、ツールバーの位置に開く小さな設定。プレビューを見ながら調整できる */
export function ClipAdjustPanel({ clip, index, onChange, onClose }: PanelProps) {
  const zoomPct = Math.round(clip.zoom * 100)
  const panDisabled = clip.zoom === 1
  return (
    <section className="space-y-2" aria-labelledby="adjust-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="adjust-title" className="text-sm font-medium">
          クリップ #{index + 1} の拡大と位置
        </h2>
        <Button size="sm" variant="ghost" onClick={onClose}>
          完了
        </Button>
      </div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
        <Label htmlFor="adjust-zoom">拡大率</Label>
        <Slider id="adjust-zoom" value={zoomPct} min={25} max={400} unit="%" onChange={(v) => onChange({ zoom: v / 100 }, `zoom-${clip.id}`)} />
        <Label htmlFor="adjust-x">横の位置</Label>
        <Slider id="adjust-x" value={Math.round(clip.panX * 100)} min={-100} max={100} disabled={panDisabled} onChange={(v) => onChange({ panX: v / 100 }, `panx-${clip.id}`)} />
        <Label htmlFor="adjust-y">縦の位置</Label>
        <Slider id="adjust-y" value={Math.round(clip.panY * 100)} min={-100} max={100} disabled={panDisabled} onChange={(v) => onChange({ panY: v / 100 }, `pany-${clip.id}`)} />
      </div>
      <div className="flex gap-2 overflow-x-auto *:shrink-0">
        <SegmentedControl
          aria-label="拡大率の候補"
          value={ZOOM_PRESETS.includes(zoomPct) ? String(zoomPct) : ''}
          onChange={(v) => onChange({ zoom: Number(v) / 100 }, `zoomp-${clip.id}-${v}`)}
        >
          {ZOOM_PRESETS.map((p) => (
            <Segment key={p} value={String(p)}>
              {`${p}%`}
            </Segment>
          ))}
        </SegmentedControl>
        <Button size="sm" onClick={() => onChange({ zoom: 1, panX: 0, panY: 0 }, `reset-${clip.id}-${Date.now()}`)}>
          100%に戻す
        </Button>
      </div>
    </section>
  )
}
