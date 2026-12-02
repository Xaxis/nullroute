/**
 * BIP-329: labels, in the format every other wallet reads.
 *
 * Spec: core.labels
 *
 * Labels are the part of a wallet that no seed can recreate. A mnemonic
 * restores every key and every address and knows nothing about which output was
 * the rent, which was a gift, or which one must never be spent. That knowledge
 * exists only in whatever the user wrote down, and it is the first thing lost
 * when somebody moves between wallets. BIP-329 exists so it moves with them.
 *
 * THE FORMAT IS JSON LINES, deliberately. One object per line, no wrapping
 * array, so a file can be appended to and a corrupt line can be skipped without
 * losing the ones around it. This module reads it that way: a line it cannot
 * parse is reported and the rest still import.
 *
 * WHAT A LABEL IS NOT. It is not a claim about ownership and nothing here
 * verifies one. A file can say an address is yours, and importing it does not
 * make that true: this device decides what is its own by re-deriving from the
 * seed, and that is the only thing it will ever act on. A label is text shown
 * beside a thing the device already recognises.
 *
 * SO LABELS ARE HOSTILE INPUT. They arrive by QR code from software that may
 * have been compromised, and they are rendered on the screen a user reads
 * before signing. Everything here treats them as such: bounded in size, refused
 * if they carry characters that can forge a rendering, and never allowed to
 * decide anything.
 */

import { hasForgeable } from './forgeable.js'

export class LabelError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LabelError'
  }
}

/** The reference types BIP-329 defines. */
export const LABEL_TYPES = ['tx', 'addr', 'pubkey', 'input', 'output', 'xpub'] as const
export type LabelType = (typeof LABEL_TYPES)[number]

export interface Label {
  readonly type: LabelType
  /** What the label is attached to: a txid, an address, an outpoint. */
  readonly ref: string
  readonly label: string
  /**
   * Present only for outputs. True means "do not spend this".
   *
   * Carried through import and export because dropping it turns a coin the user
   * deliberately froze into an ordinary one, and nothing on screen would say
   * the instruction had been lost.
   */
  readonly spendable?: boolean
}

/**
 * The largest label file this device will read.
 *
 * A megabyte is tens of thousands of labels, which is more than any human
 * wrote. The bound exists because this is a file from another machine and the
 * parser runs on a Pi.
 */
export const MAX_FILE_BYTES = 1_000_000

/** The longest a single label may be. Beyond this it is not read, it is scrolled. */
export const MAX_LABEL_LENGTH = 255

/** The longest a reference may be. An xpub is 112; an outpoint is 71. */
const MAX_REF_LENGTH = 200

export interface ImportResult {
  readonly labels: readonly Label[]
  /**
   * Lines that could not be read, with the reason.
   *
   * Reported rather than thrown, because one bad line in a file of four
   * thousand must not cost the user the other three thousand nine hundred and
   * ninety nine. Surfaced rather than swallowed, because a silent partial
   * import is a user believing they have labels they do not have.
   */
  readonly skipped: readonly { readonly line: number; readonly reason: string }[]
}

function isLabelType(value: unknown): value is LabelType {
  return typeof value === 'string' && (LABEL_TYPES as readonly string[]).includes(value)
}

/**
 * One record as a label, or the reason it is not one. The importer skips a
 * line for that reason and an export refuses the entry, so the two keep one
 * set of rules and a file this device writes is one it reads back whole.
 */
function readRecord(value: unknown): Label | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'not a JSON object'
  }
  const record = value as Record<string, unknown>
  if (!isLabelType(record['type'])) {
    return `type ${JSON.stringify(record['type'])} is not one BIP-329 defines`
  }
  const type = record['type']

  const ref = record['ref']
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > MAX_REF_LENGTH) {
    return 'ref is missing, empty or too long'
  }
  // The labels screen shows the reference under its label, so the same
  // characters are refused in it (INV-LABEL-3). A real one is a txid, an
  // address, an outpoint or a key, and holds none of them.
  if (hasForgeable(ref)) {
    return 'ref contains characters that can make it render as something else'
  }

  // A label MAY be absent, which BIP-329 uses to carry a spendable flag with
  // no text. Absent is read as empty.
  const rawLabel = record['label']
  if (rawLabel !== undefined && typeof rawLabel !== 'string') {
    return 'label is present but not a string'
  }
  const label = rawLabel ?? ''

  if (label.length > MAX_LABEL_LENGTH) {
    return `label is ${String(label.length)} characters, over the ${String(MAX_LABEL_LENGTH)} limit`
  }
  if (hasForgeable(label)) {
    // Refused rather than stripped. A label that displays differently from
    // what it contains sits next to an amount on the signing screen, and
    // quietly repairing it would hide that somebody tried.
    return 'label contains characters that can make it render as something else'
  }

  const spendable = record['spendable']
  if (spendable !== undefined && typeof spendable !== 'boolean') {
    return 'spendable is present but not a boolean'
  }

  return { type, ref, label, ...(spendable === undefined ? {} : { spendable }) }
}

/**
 * Read a BIP-329 file.
 *
 * Never throws on a single bad line. Throws only when the input is not a label
 * file at all, or is too large to be one.
 */
export function importLabels(text: string): ImportResult {
  if (text.length > MAX_FILE_BYTES) {
    throw new LabelError(
      `That label file is ${String(text.length)} bytes and this device reads up to ` +
        `${String(MAX_FILE_BYTES)}. A file that large is not a set of labels somebody wrote.`
    )
  }

  // Keyed by type and reference, in the order lines were read. A Map keeps
  // insertion order, so deleting a key before setting it again moves the
  // label to where its latest line is, in constant time. Searching an array
  // for the earlier line instead made a megabyte file whose repeats come in
  // reverse order take seconds here and far longer on a Zero 2 W, with the
  // daemon answering nothing meanwhile (INV-LABEL-7).
  const labels = new Map<string, Label>()
  const skipped: { line: number; reason: string }[] = []

  text.split('\n').forEach((raw, index) => {
    const line = raw.trim()
    // Blank lines are structure, not an error. JSON Lines files routinely end
    // with a newline and are routinely concatenated.
    if (line.length === 0) return

    const number = index + 1
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      skipped.push({ line: number, reason: 'not readable as JSON' })
      return
    }
    const read = readRecord(parsed)
    if (typeof read === 'string') {
      skipped.push({ line: number, reason: read })
      return
    }
    const { type, ref } = read

    // Later lines win, which is what appending to a JSON Lines file means. The
    // earlier one is not reported as skipped: it was read, and then replaced.
    const key = `${type}:${ref}`
    labels.delete(key)
    labels.set(key, read)
  })

  return { labels: [...labels.values()], skipped }
}

/**
 * Write a BIP-329 file.
 *
 * Keys in the order the standard lists them and one object per line, so the
 * output is diffable and so two exports of the same labels are byte identical.
 * A file that changed every time it was written would be one a user could not
 * check against the last one.
 */
export function exportLabels(labels: readonly Label[]): string {
  const lines = labels.map((entry) => {
    const record: Record<string, unknown> = {
      type: entry.type,
      ref: entry.ref,
      label: entry.label,
    }
    if (entry.spendable !== undefined) record['spendable'] = entry.spendable
    return JSON.stringify(record)
  })
  // Trailing newline, because JSON Lines files are appended to and a file
  // without one silently joins its last record to the next thing written.
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

/**
 * Labels handed in from outside, as labels, before anything writes them.
 *
 * The IPC caller sends an array and nothing made it one of labels: a null in
 * it reached exportLabels as a TypeError, and an entry the importer would skip
 * was written into a file. Each entry is held to the importer's rules, and the
 * first that fails is refused by its position (INV-LABEL-9).
 */
export function readLabels(values: readonly unknown[]): Label[] {
  return values.map((value, index) => {
    const read = readRecord(value)
    if (typeof read === 'string') {
      throw new LabelError(`Label ${String(index + 1)} cannot be written: ${read}.`)
    }
    return read
  })
}

/**
 * Look up a label, without letting the file decide anything.
 *
 * Callers pass a reference this device already recognised. Nothing here checks
 * whether the reference is ours: that is decided by re-deriving from the seed,
 * and a label is only ever text shown beside a thing already recognised.
 */
export function findLabel(
  labels: readonly Label[],
  type: LabelType,
  ref: string
): Label | undefined {
  return labels.find((entry) => entry.type === type && entry.ref === ref)
}
