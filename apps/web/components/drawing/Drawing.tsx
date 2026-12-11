import type { Prim } from '../../lib/drawing/model'
import type { ViewBox } from '../../lib/drawing/scenes'

/**
 * A technical drawing's elements as SVG. Styled entirely by class (see
 * `.drawing` in globals.css), so dark mode is a change of tokens and the page
 * emits no inline style. Decorative to a screen reader: the caption beside
 * each drawing says what it shows.
 */
export function Drawing({
  prims,
  viewBox,
  className,
}: {
  prims: readonly Prim[]
  viewBox: ViewBox
  className?: string
}) {
  return (
    <svg
      viewBox={viewBox.map((n) => String(Math.round(n * 10) / 10)).join(' ')}
      className={`drawing${className === undefined ? '' : ` ${className}`}`}
      aria-hidden="true"
      focusable="false"
    >
      {prims.map((p, i) => {
        switch (p.k) {
          case 'path':
            return <path key={i} className={p.cls} d={p.d} />
          case 'image':
            return (
              <image
                key={i}
                href={p.href}
                width={p.w}
                height={p.h}
                preserveAspectRatio="none"
                transform={`matrix(${p.m.join(' ')})`}
              />
            )
          case 'circle':
            return <circle key={i} className={p.cls} cx={p.x} cy={p.y} r={p.r} />
          case 'text':
            return (
              <text
                key={i}
                className={p.cls}
                transform={`translate(${String(p.x)} ${String(p.y)})${p.angle === 0 ? '' : ` rotate(${String(p.angle)})`}`}
                dy="0.35em"
              >
                {p.text}
              </text>
            )
        }
      })}
    </svg>
  )
}
