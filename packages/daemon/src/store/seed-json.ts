/**
 * JSON with a seed in it, without the seed ever becoming a string.
 *
 * Spec: daemon.store (INV-STORE-9, INV-STORE-11)
 *
 * A sealed store and a seeded backup are JSON with the seed in hex, and that
 * format stays: every build has read it, and the downgrade-and-verify workflow
 * in docs/VERIFICATION.md has an older build open a newer store. What changes
 * is how the hex gets in and out. Built with bytesToHex and JSON.stringify and
 * read with TextDecoder and JSON.parse, the seed passed through JavaScript
 * strings, which nothing can overwrite and the collector frees without
 * clearing. A scan of the daemon's memory after an unlock, a reseal and a
 * seeded backup, then a lock, found thirteen or fourteen copies of its hex.
 *
 * So the JSON is built around a slot of zeros and the hex written into its
 * bytes, and read with the hex masked out before the text is decoded, the
 * seed taken from the bytes directly. Each buffer that held it is zeroed
 * by whoever owns it: the Secret this returns, or the one passed in.
 *
 * FINDING THE FIELD. In JSON.stringify's output the bytes `"seed":"` occur
 * only where a key named seed has a string value, because a quote inside a
 * string is always escaped. Every build wrote its payloads that way, with no
 * spaces. A payload naming a seed twice is refused, and a seed laid out any
 * other way is not read.
 */

import { Secret } from '@nullroute/core'
import { StoreError } from './envelope.js'

const MARKER = new TextEncoder().encode('"seed":"')
const QUOTE = 0x22
const ZERO = 0x30

/** Where a seed's hex starts and ends in a payload, or undefined when it names none. */
function seedField(
  bytes: Uint8Array
): { readonly start: number; readonly end: number } | undefined {
  let start: number | undefined
  search: for (let at = 0; at + MARKER.length <= bytes.length; at += 1) {
    for (let i = 0; i < MARKER.length; i += 1) {
      if (bytes[at + i] !== MARKER[i]) continue search
    }
    if (start !== undefined) throw new StoreError('The sealed contents name a seed twice.')
    start = at + MARKER.length
  }
  if (start === undefined) return undefined
  const end = bytes.indexOf(QUOTE, start)
  if (end === -1) throw new StoreError('The sealed seed has no end.')
  return { start, end }
}

/**
 * The payload `build` makes for a seed, as bytes with the seed's hex in them.
 *
 * `build` is handed a slot of zeros the length of the hex to put where the
 * seed goes, and the hex is written over it once the JSON is bytes. The
 * caller owns the result and disposes it, which zeroes the hex.
 */
export function seedJson(build: (slot: string) => unknown, seed: Secret, label: string): Secret {
  const length = seed.bytes.length * 2
  const bytes = new TextEncoder().encode(JSON.stringify(build('0'.repeat(length))))
  const field = seedField(bytes)
  const slot = field === undefined ? undefined : bytes.subarray(field.start, field.end)
  if (field === undefined || slot?.length !== length || slot.some((b) => b !== ZERO)) {
    throw new StoreError('The payload has no slot for the seed. Nothing was written.')
  }
  for (let i = 0; i < seed.bytes.length; i += 1) {
    const byte = seed.bytes[i] ?? 0
    bytes[field.start + 2 * i] = hexDigit(byte >> 4)
    bytes[field.start + 2 * i + 1] = hexDigit(byte & 15)
  }
  return Secret.fromBytes(bytes, label)
}

/**
 * A payload's JSON with the seed's hex masked out, and the seed on request.
 *
 * `parsed` holds a slot of zeros where the hex was. `seed` decodes the hex
 * from `bytes` when called, so a caller can refuse the rest of the payload
 * before a seed exists (INV-KEY-2), and throws when the payload names no seed
 * string or lays one out other than as JSON.stringify does. `bytes` is the
 * caller's, still open, and must outlive the call to `seed`.
 */
export function parseSeedJson(bytes: Uint8Array): {
  readonly parsed: unknown
  readonly seed: () => Uint8Array
} {
  const field = seedField(bytes)
  const masked = bytes.slice()
  let parsed: unknown
  try {
    if (field !== undefined) masked.fill(ZERO, field.start, field.end)
    parsed = JSON.parse(new TextDecoder().decode(masked))
  } finally {
    masked.fill(0)
  }
  return {
    parsed,
    seed: () => {
      if (field === undefined) {
        throw new StoreError('The sealed seed is not laid out as this build writes it.')
      }
      return seedFromHex(bytes.subarray(field.start, field.end))
    },
  }
}

/**
 * A sealed seed's hex, as bytes that no pool shares (INV-KEY-2).
 *
 * Read from the payload's own bytes rather than from a string, and into an
 * array of its own, which becomes the Secret's buffer and is zeroed with it.
 * `Buffer.from(hex, 'hex')` allocated out of Node's shared pool, so the raw
 * seed outlived its Secret, and it silently stopped at the first bad
 * character and returned a shorter seed. Malformed hex is refused.
 *
 * And a length BIP-32 derives from, 16 to 64 bytes, checked on the hex so no
 * buffer holds the refused seed. Whoever made a backup knows its passphrase
 * and can seal any hex; a single byte restored, and the first derivation
 * failed with the key library's own message (INV-STORE-9).
 *
 * The characters are decoded without a branch on any of them, since they are
 * the seed.
 */
export function seedFromHex(hex: Uint8Array): Uint8Array {
  if (hex.length === 0 || hex.length % 2 !== 0) {
    throw new StoreError('The sealed seed is not hex this build can read.')
  }
  if (hex.length < 32 || hex.length > 128) {
    throw new StoreError(
      `The sealed seed is ${String(hex.length / 2)} bytes, and a seed is 16 to 64 bytes (BIP-32).`
    )
  }
  const seed = new Uint8Array(hex.length / 2)
  let bad = 0
  for (let i = 0; i < seed.length; i += 1) {
    const high = nibble(hex[2 * i] ?? 0)
    const low = nibble(hex[2 * i + 1] ?? 0)
    bad |= high | low
    seed[i] = ((high << 4) | low) & 0xff
  }
  if (bad < 0) {
    seed.fill(0)
    throw new StoreError('The sealed seed is not hex this build can read.')
  }
  return seed
}

/** All ones when `low <= value <= high`, else zero. */
function within(value: number, low: number, high: number): number {
  return ~(((value - low) | (high - value)) >> 31)
}

/** A hex character's value, or -1, without branching on the character. */
function nibble(c: number): number {
  const digit = within(c, 0x30, 0x39)
  const lower = within(c, 0x61, 0x66)
  const upper = within(c, 0x41, 0x46)
  return (
    (digit & (c - 0x30)) | (lower & (c - 0x57)) | (upper & (c - 0x37)) | ~(digit | lower | upper)
  )
}

/** A nibble's lowercase hex character, without branching on the nibble. */
function hexDigit(nibble: number): number {
  return nibble + 0x30 + (((9 - nibble) >> 31) & 39)
}
