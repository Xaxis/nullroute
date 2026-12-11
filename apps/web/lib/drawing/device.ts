/**
 * The reference build as solids, in millimetres, for the site's drawings.
 *
 * SOURCES. Raspberry Pi's mechanical drawings, which say of themselves that
 * every dimension is approximate and for reference only:
 *   - the 7 inch display: datasheets.raspberrypi.com/display/
 *     7-inch-display-mechanical-drawing.pdf and its product brief, p. 3;
 *   - the Pi 5: datasheets.raspberrypi.com/rpi5/
 *     raspberry-pi-5-mechanical-drawing.pdf.
 * A figure the page prints as a dimension is one of those drawings' own
 * numbers (`LABELLED` below). Where a drawing shows a part without
 * dimensioning it (the Ethernet jack, the USB stacks, the SoC), its size was
 * read off the vector drawing by scale, and the page draws it but never
 * labels it. The webcam is any UVC webcam, so it is drawn generic.
 *
 * Origin at the centre of the cover glass's front face; x right, y up, z
 * toward the viewer. The Pi hangs on the back with its parts facing away.
 */

import { box, prism, type FaceImage, type Part, type Vec3 } from './model'

/** The figures the drawings print, and so the only ones the page labels. */
export const LABELLED = {
  glass: { w: 192.96, h: 110.76 },
  board: { w: 85, h: 56 },
  holes: { x: 58, y: 49 },
} as const

const GLASS = { w: 192.96, h: 110.76, t: 0.7 }
/** Module thickness including the glass, display drawing. */
const MODULE_T = 5.96
/** The rear metal frame: its size and where it sits on the glass. */
const FRAME = { w: 166.2, h: 100.6, left: 11.89, bottom: 3.53 }
const ACTIVE = { w: 154.08, h: 85.92 }

const left = -GLASS.w / 2
const bottom = -GLASS.h / 2
const frameX = left + FRAME.left + FRAME.w / 2
const frameY = bottom + FRAME.bottom + FRAME.h / 2

/**
 * The Pi's mounting bosses. Display drawing: lower pair 30.8 above the
 * frame's bottom edge; first column 48.45 from a reference line 12.54 in from
 * the glass edge; centres 58 by 49.
 */
const HOLE_X0 = left + 12.54 + 48.45
const HOLE_Y0 = bottom + FRAME.bottom + 30.8
const HOLES: readonly (readonly [number, number])[] = [
  [HOLE_X0, HOLE_Y0],
  [HOLE_X0 + 58, HOLE_Y0],
  [HOLE_X0, HOLE_Y0 + 49],
  [HOLE_X0 + 58, HOLE_Y0 + 49],
]

/** The board's lower-left corner: holes sit 3.5 in from its edges. */
const BX = HOLE_X0 - 3.5
const BY = HOLE_Y0 - 3.5
const BOARD_T = 1.41
const ADAPTER_Z = -MODULE_T - 2
const STANDOFF = 8
/** The board's face toward the panel. */
const ZB = ADAPTER_Z - 1.6 - STANDOFF

/** A part on the Pi's far side, placed from the board's lower-left corner. */
function onBoard(
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  d: number,
  cls = 'f'
): Part {
  return box(name, [BX + x, BY + y, ZB - BOARD_T - d / 2], [w, h, d], { cls })
}

/** The pips of one face of a die. */
function pips(
  name: string,
  centre: Vec3,
  u: Vec3,
  v: Vec3,
  n: Vec3,
  count: number,
  size: number
): Part {
  const layouts: Record<number, readonly (readonly [number, number])[]> = {
    1: [[0, 0]],
    2: [
      [-1, -1],
      [1, 1],
    ],
    3: [
      [-1, -1],
      [0, 0],
      [1, 1],
    ],
    4: [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ],
    5: [
      [-1, -1],
      [1, -1],
      [0, 0],
      [-1, 1],
      [1, 1],
    ],
    6: [
      [-1, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [1, 1],
    ],
  }
  const r = size * 0.09
  const step = size * 0.26
  const at = (i: 0 | 1 | 2, a: number, b: number, k: number, t: number): number =>
    centre[i] +
    u[i] * (a * step + r * Math.cos(t) * k) +
    v[i] * (b * step + r * Math.sin(t) * k) +
    n[i] * 0.06
  return {
    name,
    faces: (layouts[count] ?? []).map(([a, b]) => ({
      cls: count === 1 ? 'pip pip-one' : 'pip',
      pts: Array.from({ length: 10 }, (_, j): Vec3 => {
        const t = (2 * Math.PI * j) / 10
        return [at(0, a, b, 1, t), at(1, a, b, 1, t), at(2, a, b, 1, t)]
      }),
    })),
  }
}

/** A d6, opposite faces summing to seven, the one toward the viewer. */
export function die([x, y, z]: Vec3, s: number, explode: Vec3 = [0, 0, 0]): Part[] {
  const h = s / 2
  return [
    box('die', [x, y, z], [s, s, s], { cls: 'f die', explode }),
    { ...pips('die-1', [x, y, z + h], [1, 0, 0], [0, 1, 0], [0, 0, 1], 1, s), explode },
    { ...pips('die-2', [x, y + h, z], [1, 0, 0], [0, 0, -1], [0, 1, 0], 2, s), explode },
    { ...pips('die-3', [x + h, y, z], [0, 0, -1], [0, 1, 0], [1, 0, 0], 3, s), explode },
    { ...pips('die-4', [x - h, y, z], [0, 0, 1], [0, 1, 0], [-1, 0, 0], 4, s), explode },
    { ...pips('die-5', [x, y - h, z], [1, 0, 0], [0, 0, 1], [0, -1, 0], 5, s), explode },
    { ...pips('die-6', [x, y, z - h], [-1, 0, 0], [0, 1, 0], [0, 0, -1], 6, s), explode },
  ]
}

const PANEL_OUT: Vec3 = [0, 0, 0]
const MODULE_OUT: Vec3 = [0, 0, -8]
const ADAPTER_OUT: Vec3 = [0, 0, -22]
const STANDOFF_OUT: Vec3 = [0, 0, -34]
const BOARD_OUT: Vec3 = [0, 0, -50]
const CARD_OUT: Vec3 = [-54, 0, -50]
const CAM_OUT: Vec3 = [0, 34, 0]

/**
 * Every part of the reference build, each with the distance it travels when
 * the drawing is exploded. `screen` is laid on the active area.
 */
export function referenceBuild(screen: FaceImage): Part[] {
  const parts: Part[] = []
  parts.push(
    box('glass', [0, 0, -GLASS.t / 2], [GLASS.w, GLASS.h, GLASS.t], {
      cls: 'f glass',
      explode: PANEL_OUT,
    })
  )
  // The active area, a decal on the glass, centred on the module (the
  // drawings give its size, not its offset, so it is not dimensioned).
  const z = 0.06
  const ax = frameX - ACTIVE.w / 2
  const ay = frameY - ACTIVE.h / 2
  parts.push({
    name: 'active',
    explode: PANEL_OUT,
    faces: [
      {
        pts: [
          [ax, ay, z],
          [ax + ACTIVE.w, ay, z],
          [ax + ACTIVE.w, ay + ACTIVE.h, z],
          [ax, ay + ACTIVE.h, z],
        ],
        image: screen,
      },
    ],
  })
  parts.push(
    box(
      'module',
      [frameX, frameY, -GLASS.t - (MODULE_T - GLASS.t) / 2],
      [FRAME.w, FRAME.h, MODULE_T - GLASS.t],
      {
        explode: MODULE_OUT,
      }
    )
  )
  parts.push(
    box('adapter', [BX + 42.5, BY + 28, ADAPTER_Z - 0.8], [96, 66, 1.6], {
      cls: 'f pcb',
      explode: ADAPTER_OUT,
    })
  )
  HOLES.forEach(([hx, hy], i) => {
    parts.push(
      prism(
        `standoff-${String(i)}`,
        [hx, hy, ADAPTER_Z - 1.6 - STANDOFF / 2],
        2.5,
        STANDOFF,
        'z',
        12,
        {
          explode: STANDOFF_OUT,
        }
      )
    )
  })
  const board: Part[] = [
    box('board', [BX + 42.5, BY + 28, ZB - BOARD_T / 2], [85, 56, BOARD_T], { cls: 'f pcb' }),
    // Read by scale off the Pi 5 drawing; drawn, never labelled.
    onBoard('ethernet', 85 + 3 - 21.2 / 2, 10.2, 21.2, 16, 13.9),
    onBoard('usb-0', 85 + 3 - 16.2 / 2, 29.1, 16.2, 12.3, 15.8),
    onBoard('usb-1', 85 + 3 - 16.2 / 2, 47, 16.2, 12.3, 15.8),
    onBoard('gpio', 3.5 + 29, 52.5, 51, 5, 8.6),
    onBoard('soc', 33.05, 22.85, 17, 17, 2.4, 'f chip'),
    onBoard('rp1', 58.3, 35, 12, 12, 1.2, 'f chip'),
    // Drawing figures: centres from the left edge, heights from the side view.
    onBoard('usb-c', 11.2, 3.6, 9, 7.2, 3.2),
    onBoard('hdmi-0', 25.8, 3.6, 7.4, 7.2, 3.4),
    onBoard('hdmi-1', 39.2, 3.6, 7.4, 7.2, 3.4),
  ]
  for (const p of board) parts.push({ ...p, explode: BOARD_OUT })
  // The microSD card, under the board at its left edge (11 by 15 by 1).
  parts.push(
    box('card', [BX + 15 / 2 - 1.7, BY + 28, ZB + 0.5], [15, 11, 1], {
      cls: 'f card',
      explode: CARD_OUT,
    })
  )

  // Any UVC webcam, clipped to the top edge: a barrel, a lens, a clip.
  const cy = GLASS.h / 2 + 13.5
  parts.push(prism('camera', [0, cy, -4], 12, 74, 'x', 20, { explode: CAM_OUT }))
  parts.push(prism('lens', [0, cy, 8.2], 6.4, 1.2, 'z', 22, { cls: 'f lens', explode: CAM_OUT }))
  parts.push(
    prism('lens-glass', [0, cy, 8.9], 3.6, 0.3, 'z', 22, { cls: 'f glass', explode: CAM_OUT })
  )
  parts.push(box('clip', [0, GLASS.h / 2 + 0.75, -10], [26, 1.5, 18], { explode: CAM_OUT }))
  parts.push(box('clip-back', [0, GLASS.h / 2 - 9, -19.5], [26, 18, 1.5], { explode: CAM_OUT }))
  return parts
}

/** Points on the build the balloons point at, with each part's name. */
export const CALLOUTS: readonly { readonly n: number; readonly part: string; readonly at: Vec3 }[] =
  [
    { n: 1, part: 'glass', at: [left + 5, 30, -GLASS.t] },
    { n: 2, part: 'board', at: [BX + 70, BY + 20, ZB - BOARD_T] },
    { n: 3, part: 'card', at: [BX + 2, BY + 28, ZB + 1] },
    { n: 4, part: 'camera', at: [24, cy0(), -4 - 12] },
  ]

function cy0(): number {
  return GLASS.h / 2 + 13.5
}

/** The board's outline corners, for its dimensions on the parts drawing. */
export const BOARD_EDGES = {
  bottomLeft: [BX, BY, ZB - BOARD_T] as Vec3,
  bottomRight: [BX + 85, BY, ZB - BOARD_T] as Vec3,
  topLeft: [BX, BY + 56, ZB - BOARD_T] as Vec3,
}

export const GLASS_EDGES = {
  bottomLeft: [left, bottom, 0] as Vec3,
  bottomRight: [-left, bottom, 0] as Vec3,
  topLeft: [left, -bottom, 0] as Vec3,
}

export const OFFSETS = { board: BOARD_OUT, panel: PANEL_OUT }
