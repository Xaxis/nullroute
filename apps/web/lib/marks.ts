import { readRepoFile } from './repo'

/**
 * Where the parts of a device screenshot are, in the panel's 800 by 480 CSS
 * pixels, as `tools/gen-device-shots.mjs` measured them from the same render
 * as the picture. The front page draws its callouts from these, so a balloon
 * follows the screen when the screen changes instead of pointing at where an
 * element used to be.
 */

export interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export const PANEL = { w: 800, h: 480 } as const

function parseBox(screen: string, id: string, value: unknown): Box {
  if (
    !Array.isArray(value) ||
    value.length !== 4 ||
    !value.every((v): v is number => typeof v === 'number' && Number.isFinite(v))
  ) {
    throw new Error(`nullroute.diy: marks.json has no usable box for ${id} on ${screen}`)
  }
  const [x, y, w, h] = value as [number, number, number, number]
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > PANEL.w || y + h > PANEL.h) {
    throw new Error(`nullroute.diy: ${id} on ${screen} is not on the panel in marks.json`)
  }
  return { x, y, w, h }
}

/**
 * The boxes measured on one screen for the ids asked for. A missing one stops
 * the build: a callout with nothing measured to point at would be drawn from a
 * guess.
 */
export function readMarks(screen: string, ids: readonly string[]): Readonly<Record<string, Box>> {
  const all: unknown = JSON.parse(readRepoFile('apps/web/public/device/marks.json'))
  const marks: unknown =
    all !== null && typeof all === 'object' ? (all as Record<string, unknown>)[screen] : undefined
  if (marks === null || typeof marks !== 'object') {
    throw new Error(
      `nullroute.diy: marks.json measures nothing on ${screen}. Run make device-shots.`
    )
  }
  return Object.fromEntries(
    ids.map((id) => [id, parseBox(screen, id, (marks as Record<string, unknown>)[id])])
  )
}
