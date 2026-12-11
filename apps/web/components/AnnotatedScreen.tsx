import type { ReactNode } from 'react'
import { PANEL, type Box } from '../lib/marks'

/**
 * One device screen, large, with numbered balloons on leaders to the parts
 * the notes beside it describe: the same callout a parts drawing uses, on the
 * screen instead of the hardware.
 *
 * The SVG is in the panel's own CSS pixels, so a box measured by
 * gen-device-shots lands where it was measured. Balloons sit in the left
 * margin for parts of the body and under the screen for the action bar, whose
 * controls a leader from the side would have to cross.
 */

export interface Callout {
  readonly id: string
  readonly side: 'left' | 'bottom'
  readonly note: ReactNode
}

const LEFT = 110
const BELOW = 90
const BALLOON_X = -62
const BALLOON_Y = PANEL.h + 52
const R = 16

export function AnnotatedScreen({
  file,
  title,
  callouts,
  boxes,
}: {
  file: string
  title: string
  callouts: readonly Callout[]
  boxes: Readonly<Record<string, Box>>
}) {
  const placed = callouts.map((c, i) => {
    const box = boxes[c.id]
    if (box === undefined) throw new Error(`nullroute.diy: no box measured for ${c.id}`)
    return { ...c, n: i + 1, box }
  })
  return (
    <div className="annotated">
      <figure className="annotated-figure">
        <svg
          className="drawing"
          viewBox={`${String(-LEFT)} -12 ${String(PANEL.w + LEFT + 12)} ${String(PANEL.h + BELOW + 24)}`}
          role="img"
          aria-labelledby={`annotated-${file}`}
        >
          <title id={`annotated-${file}`}>{title}</title>
          <image href={`/device/${file}.png`} x={0} y={0} width={PANEL.w} height={PANEL.h} />
          <rect className="annotated-glass" x={0} y={0} width={PANEL.w} height={PANEL.h} />
          {placed.map(({ id, side, n, box }) => {
            const cx = side === 'left' ? BALLOON_X : box.x + box.w / 2
            const cy = side === 'left' ? box.y + box.h / 2 : BALLOON_Y
            // The leader ends a few pixels inside the part, on a dot.
            const end =
              side === 'left'
                ? { x: box.x + 8, y: cy }
                : { x: cx, y: box.y + box.h - Math.min(6, box.h / 3) }
            const start = side === 'left' ? { x: cx + R, y: cy } : { x: cx, y: cy - R }
            return (
              <g key={id}>
                <path
                  className="leader"
                  d={`M${String(start.x)} ${String(start.y)}L${String(end.x)} ${String(end.y)}`}
                />
                <circle className="leader-dot" cx={end.x} cy={end.y} r={2.5} />
                <circle className="balloon" cx={cx} cy={cy} r={R} />
                <text className="balloon-text" x={cx} y={cy} dy="0.35em">
                  {n}
                </text>
              </g>
            )
          })}
        </svg>
      </figure>
      <ol className="callouts">
        {placed.map(({ id, n, note }) => (
          <li key={id}>
            <span className="balloon-key" aria-hidden="true">
              {n}
            </span>
            <p>{note}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}
