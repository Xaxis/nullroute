import { readRepoFile } from './repo'

/**
 * Where the parts of a device screenshot are, in the panel's own CSS pixels,
 * as `tools/gen-device-shots.mjs` measured them from the same render as the
 * picture. The front page draws its callouts from these, so a balloon follows
 * the screen when the screen changes instead of pointing at where an element
 * used to be.
 */

export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export interface Panel {
  readonly w: number
  readonly h: number
}

/** One screen's panel, as rendered, and the boxes asked for on it. */
export interface Marks {
  readonly panel: Panel
  readonly boxes: Readonly<Record<string, Box>>
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function parsePanel(screen: string, value: unknown): Panel {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((v) => finite(v) && v > 0)) {
    throw new Error(`nullroute.diy: marks.json gives no panel size for ${screen}`)
  }
  const [w, h] = value as [number, number]
  return { w, h }
}

function parseBox(screen: string, id: string, value: unknown, panel: Panel): Box {
  if (!Array.isArray(value) || value.length !== 4 || !value.every(finite)) {
    throw new Error(`nullroute.diy: marks.json has no usable box for ${id} on ${screen}`)
  }
  const [x, y, w, h] = value as [number, number, number, number]
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > panel.w || y + h > panel.h) {
    throw new Error(`nullroute.diy: ${id} on ${screen} is not on the panel in marks.json`)
  }
  return { x, y, w, h }
}

/**
 * The panel and the boxes measured on one screen for the ids asked for. A
 * missing one stops the build: a callout with nothing measured to point at
 * would be drawn from a guess.
 */
export function readMarks(screen: string, ids: readonly string[]): Marks {
  const all: unknown = JSON.parse(readRepoFile('apps/web/public/device/marks.json'))
  const entry: unknown =
    all !== null && typeof all === 'object' ? (all as Record<string, unknown>)[screen] : undefined
  if (entry === null || typeof entry !== 'object') {
    throw new Error(
      `nullroute.diy: marks.json measures nothing on ${screen}. Run make device-shots.`
    )
  }
  const { panel: rawPanel, boxes: rawBoxes } = entry as Record<string, unknown>
  const panel = parsePanel(screen, rawPanel)
  if (rawBoxes === null || typeof rawBoxes !== 'object') {
    throw new Error(`nullroute.diy: marks.json has no boxes for ${screen}`)
  }
  const boxes = Object.fromEntries(
    ids.map((id) => [id, parseBox(screen, id, (rawBoxes as Record<string, unknown>)[id], panel)])
  )
  return { panel, boxes }
}

/**
 * Every box measured on a screen as one, with `pad` around it, kept on the
 * panel: what a detail view crops to, so it shows the parts measured and a
 * margin of the screen they sit on, and nothing the panel does not have.
 */
export function around(marks: Marks, pad: number): Box {
  const boxes = Object.values(marks.boxes)
  if (boxes.length === 0) throw new Error('nullroute.diy: a detail view of nothing measured')
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad)
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad)
  const x1 = Math.min(marks.panel.w, Math.max(...boxes.map((b) => b.x + b.w)) + pad)
  const y1 = Math.min(marks.panel.h, Math.max(...boxes.map((b) => b.y + b.h)) + pad)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
