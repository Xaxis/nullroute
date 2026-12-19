/**
 * The two drawings the site shows, as functions of the one number that moves
 * each: the hero's turn, and the parts drawing's assembly.
 *
 * Shared by the page (the static frame, rendered at build time) and the
 * client (the same drawing in motion), so the frame a reader without
 * JavaScript sees is the moving drawing at rest.
 */

import {
  anchor,
  assemble,
  bounds,
  dimension,
  prims,
  project,
  type Camera,
  type Prim,
} from './model'
import { BOARD_EDGES, CALLOUTS, GLASS_EDGES, LABELLED, die, referenceBuild } from './device'
import type { Box, Panel } from '../marks'

export const LOCK_SCREEN = { href: '/device/lock.png', w: 1600, h: 960 } as const

export interface Frame {
  readonly prims: readonly Prim[]
}

export type ViewBox = readonly [number, number, number, number]

/**
 * The hero is a front elevation, as a mechanical drawing is, not a turning
 * render: turned, the lock screen on it was too oblique to read, and the
 * number on it is the one the title block below quotes.
 */
const HERO_CAM: Camera = { yaw: 0, pitch: 0, scale: 3.1 }

const build = referenceBuild(LOCK_SCREEN)
const heroParts = build

/** The assembled build from the front, with the glass dimensioned. */
export function heroFrame(): Frame {
  const cam = HERO_CAM
  const drawn = project(assemble(heroParts, 0), cam)
  const g = LABELLED.glass
  return {
    prims: [
      ...prims(drawn),
      ...dimension(
        GLASS_EDGES.bottomLeft,
        GLASS_EDGES.bottomRight,
        [0, -1, 0],
        13,
        String(g.w),
        cam
      ),
      ...dimension(GLASS_EDGES.bottomLeft, GLASS_EDGES.topLeft, [-1, 0, 0], 13, String(g.h), cam),
    ],
  }
}

/**
 * DETAIL A: where on the drawn screen the hero's enlarged copy comes from.
 *
 * At the hero's scale the lock screen is about three fifths of its size and
 * its two hashes were about six pixels tall, on the figure that is supposed
 * to show them. A drawing set shows a part too small to read at the sheet's
 * scale as a detail: the part marked on the drawing with a letter, and drawn
 * again larger beside it. The box is measured on the same render as the
 * picture (marks.json), and mapped through the image's own transform, so the
 * mark sits on the hashes whatever the screen's layout does.
 */
export function heroDetail(box: Box, panel: Panel): Prim[] {
  const image = heroFrame().prims.find((p): p is Extract<Prim, { k: 'image' }> => p.k === 'image')
  const [a, b, c, d, e, f] = image?.m ?? []
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined ||
    e === undefined ||
    f === undefined
  ) {
    throw new Error('nullroute.diy: the hero drawing has no screen to mark')
  }
  const sx = LOCK_SCREEN.w / panel.w
  const sy = LOCK_SCREEN.h / panel.h
  const at = (u: number, v: number): readonly [number, number] => [
    a * u * sx + c * v * sy + e,
    b * u * sx + d * v * sy + f,
  ]
  const topRight = at(box.x + box.w, box.y)
  const bottomRight = at(box.x + box.w, box.y + box.h)
  const corners = [at(box.x, box.y), topRight, bottomRight, at(box.x, box.y + box.h)]
  const outline = `M${corners.map(([x, y]) => `${String(n1(x))} ${String(n1(y))}`).join('L')}Z`
  const right = Math.max(...corners.map(([x]) => x))
  const middle = (topRight[1] + bottomRight[1]) / 2
  // Clear of the glass, inside the view box's margin.
  const x = HERO_VIEWBOX[0] + HERO_VIEWBOX[2] - 48 + 24
  const leader = `M${String(n1(right))} ${String(n1(middle))}L${String(n1(x - 11))} ${String(n1(middle))}`
  return [
    { k: 'path', cls: 'detail-edge', d: outline },
    { k: 'path', cls: 'leader-halo', d: leader },
    { k: 'path', cls: 'leader', d: leader },
    { k: 'circle', cls: 'balloon', x, y: middle, r: 11 },
    { k: 'text', cls: 'balloon-text', x, y: middle, angle: 0, text: 'A' },
  ]
}

function n1(n: number): number {
  return Math.round(n * 10) / 10
}

/** A view box that holds every frame of a motion, so nothing jumps. */
function union(boxes: readonly ViewBox[], pad: number): ViewBox {
  const x0 = Math.min(...boxes.map((b) => b[0]))
  const y0 = Math.min(...boxes.map((b) => b[1]))
  const x1 = Math.max(...boxes.map((b) => b[0] + b[2]))
  const y1 = Math.max(...boxes.map((b) => b[1] + b[3]))
  return [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad]
}

function boxOf(cam: Camera, t: number, parts = heroParts): ViewBox {
  const b = bounds(project(assemble(parts, t), cam))
  return [b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0]
}

export const HERO_VIEWBOX: ViewBox = union([boxOf(HERO_CAM, 0)], 48)

const PARTS_CAM: Camera = { yaw: 142, pitch: 18, scale: 2.7 }
const partsBuild = [...build, ...die([-118, -64, -44], 16, [0, 0, 0])]
/** Balloon columns sit this far outside the fully exploded drawing. */
const COLUMN_GAP = 34

const exploded = boxOf(PARTS_CAM, 1, partsBuild)
const COLUMNS = { left: exploded[0] - COLUMN_GAP, right: exploded[0] + exploded[2] + COLUMN_GAP }

/**
 * The build exploded by `t` (0 assembled, 1 apart), seen from behind, with
 * numbered balloons in two columns and the board dimensioned. The balloons
 * keep their columns as the parts move, so the numbers stay where the table
 * beside them can be read against them.
 */
export function partsFrame(t: number): Frame {
  const parts = assemble(partsBuild, t)
  const drawn = project(parts, PARTS_CAM)
  const offsetOf = (name: string): readonly [number, number, number] =>
    parts.find((p) => p.name === name)?.offset ?? [0, 0, 0]
  const mid = COLUMNS.left + (COLUMNS.right - COLUMNS.left) / 2
  const points = [
    ...CALLOUTS.map((c) => ({ n: c.n, xy: anchor(c.at, offsetOf(c.part), PARTS_CAM) })),
    { n: 5, xy: anchor([-118, -56, -44], offsetOf('die'), PARTS_CAM) },
  ]
  const balloons: Prim[] = []
  for (const side of ['left', 'right'] as const) {
    const mine = points
      .filter((p) => p.xy[0] < mid === (side === 'left'))
      .sort((a, b) => a.xy[1] - b.xy[1])
    let last = -Infinity
    for (const p of mine) {
      const y = Math.max(p.xy[1], last + 34)
      last = y
      const x = COLUMNS[side]
      const shoulder = side === 'left' ? x + 25 : x - 25
      const edge = side === 'left' ? x + 11 : x - 11
      balloons.push(
        {
          k: 'path',
          cls: 'leader',
          d: `M${String(p.xy[0])} ${String(p.xy[1])}L${String(shoulder)} ${String(y)}L${String(edge)} ${String(y)}`,
        },
        { k: 'circle', cls: 'leader-dot', x: p.xy[0], y: p.xy[1], r: 2.2 },
        { k: 'circle', cls: 'balloon', x, y, r: 11 },
        { k: 'text', cls: 'balloon-text', x, y, angle: 0, text: String(p.n) }
      )
    }
  }
  const b = LABELLED.board
  const off = offsetOf('board')
  return {
    prims: [
      ...prims(drawn),
      ...dimension(
        BOARD_EDGES.bottomLeft,
        BOARD_EDGES.bottomRight,
        [0, -1, 0],
        10,
        String(b.w),
        PARTS_CAM,
        off
      ),
      ...dimension(
        BOARD_EDGES.bottomLeft,
        BOARD_EDGES.topLeft,
        [-1, 0, 0],
        10,
        String(b.h),
        PARTS_CAM,
        off
      ),
      ...balloons,
    ],
  }
}

export const PARTS_VIEWBOX: ViewBox = union(
  [
    [COLUMNS.left - 12, exploded[1], COLUMNS.right - COLUMNS.left + 24, exploded[3]],
    boxOf(PARTS_CAM, 0, partsBuild),
  ],
  20
)
