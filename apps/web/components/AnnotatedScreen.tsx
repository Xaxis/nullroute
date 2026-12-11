import type { ReactNode } from 'react'
import type { Box, Marks } from '../lib/marks'

/**
 * One device screen, large, with numbered balloons on leaders to the parts
 * the notes describe: the same callout a parts drawing uses, on the screen
 * instead of the hardware.
 *
 * The SVG is in the panel's own CSS pixels, so a box measured by
 * gen-device-shots lands where it was measured. Balloons sit in the left
 * margin for parts of the body and under the screen for the action bar, whose
 * controls a leader from the side would have to cross.
 *
 * The figure and its notes are separate so the page can put the notes where
 * there is room: beside the figure on a wide screen, under it on a phone.
 */

export interface Callout {
  readonly id: string
  readonly side: 'left' | 'bottom'
  readonly note: ReactNode
}

const R = 16
/** Between a balloon's edge and the panel, and between two balloons. */
const CLEAR = 30
const APART = 6
const LEFT = CLEAR + 2 * R + 8
const BELOW = CLEAR + 2 * R + 8

/**
 * Where each balloon goes along its edge: level with its part, unless that
 * would overlap the one before it. On a portrait panel two parts can sit a
 * few pixels apart, and balloons drawn on top of each other number nothing.
 */
function spread(wanted: readonly number[]): readonly number[] {
  const order = wanted.map((at, i) => ({ at, i })).sort((a, b) => a.at - b.at)
  const placed = new Array<number>(wanted.length)
  let last = -Infinity
  for (const { at, i } of order) {
    const here = Math.max(at, last + 2 * R + APART)
    placed[i] = here
    last = here
  }
  return placed
}

function centre(box: Box, side: Callout['side']): number {
  return side === 'left' ? box.y + box.h / 2 : box.x + box.w / 2
}

export function AnnotatedFigure({
  file,
  title,
  callouts,
  marks,
  sides,
  className,
}: {
  file: string
  title: string
  callouts: readonly Callout[]
  marks: Marks
  /**
   * Edges that differ on this figure. A portrait panel wraps its action bar
   * onto two rows, and a leader from below to the upper row would cross the
   * lower one.
   */
  sides?: Readonly<Record<string, Callout['side']>>
  className?: string
}) {
  const { panel, boxes } = marks
  const placed = callouts.map((c, i) => {
    const box = boxes[c.id]
    if (box === undefined) throw new Error(`nullroute.diy: no box measured for ${c.id}`)
    return { ...c, side: sides?.[c.id] ?? c.side, n: i + 1, box }
  })
  const along = (side: Callout['side']) => {
    const these = placed.filter((p) => p.side === side)
    const at = spread(these.map((p) => centre(p.box, side)))
    return new Map(these.map((p, i) => [p.id, at[i] ?? 0]))
  }
  const left = along('left')
  const bottom = along('bottom')
  const id = `annotated-${file}`
  return (
    <figure className={`annotated-figure${className === undefined ? '' : ` ${className}`}`}>
      <svg
        className="drawing"
        viewBox={`${String(-LEFT)} -12 ${String(panel.w + LEFT + 12)} ${String(panel.h + BELOW + 12)}`}
        role="img"
        aria-labelledby={id}
      >
        <title id={id}>{title}</title>
        <image href={`/device/${file}.png`} x={0} y={0} width={panel.w} height={panel.h} />
        <rect className="annotated-glass" x={0} y={0} width={panel.w} height={panel.h} />
        {placed.map(({ id: part, side, n, box }) => {
          const cx = side === 'left' ? -(CLEAR + R) : (bottom.get(part) ?? 0)
          const cy = side === 'left' ? (left.get(part) ?? 0) : panel.h + CLEAR + R
          // From the side the leader ends just inside the part's edge, on a
          // dot, short of its padding: 8px in sat on the first letter of a
          // portrait card's text. From below it ends just under the part:
          // inside, the dot sat on the glyphs of a line of text ("Blocked: the
          // fee is high") and the leader struck through a word.
          const end =
            side === 'left'
              ? { x: box.x + 4, y: Math.min(Math.max(cy, box.y + 4), box.y + box.h - 4) }
              : { x: cx, y: Math.min(box.y + box.h + 4, panel.h - 2) }
          const start = side === 'left' ? { x: cx + R, y: cy } : { x: cx, y: cy - R }
          return (
            <g key={part}>
              <path
                className="leader-halo"
                d={`M${String(start.x)} ${String(start.y)}L${String(end.x)} ${String(end.y)}`}
              />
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
  )
}

/** The notes, numbered as the balloons are: by their order in `callouts`. */
export function Callouts({ callouts }: { callouts: readonly Callout[] }) {
  return (
    <ol className="callouts">
      {callouts.map(({ id, note }, i) => (
        <li key={id}>
          <span className="balloon-key" aria-hidden="true">
            {i + 1}
          </span>
          <p>{note}</p>
        </li>
      ))}
    </ol>
  )
}
