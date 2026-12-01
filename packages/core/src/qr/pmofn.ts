/**
 * Specter's animated text QR: a long text split across frames `pMofN text`.
 *
 * Spec: core.qr.pmofn
 *
 * WHY THIS EXISTS. Specter Desktop shows any text longer than 300 characters
 * as a sequence of QR codes, each `p<M>of<N> ` and then the next slice of the
 * text (cryptoadvance/specter-desktop f123945, templates/includes/qr-code.html,
 * `split`, lines 278 to 314). That is how it shows a multisig wallet's export
 * for Specter DIY (`addwallet name&descriptor`), its own wallet file and a
 * PSBT for a Specter DIY, and Specter DIY shows a PSBT the same way
 * (specter-diy 803b795, src/qrencoder.py, Base64QREncoder). A 2-of-3 export
 * is already two frames. The scanner read each frame as a whole text, so the
 * first frame reached the next screen as `p1of2 addwallet ...` and was
 * refused there.
 *
 * FORMAT. `p`, the frame's number from 1, `of`, the number of frames, one
 * space, then the slice. The slices are joined in order with nothing between
 * them; a slice may begin or end with a space, so nothing is trimmed. There is
 * no checksum and no transfer id. QR's own error correction guards each frame,
 * and what the joined text is goes through the same parser and review as the
 * same text pasted in. Specter's reader (src/hosts/qr.py, `parse_prefix`)
 * also takes frame 0 and leading zeros; Specter never writes either, so this
 * does not read them.
 *
 * WHAT TELLS TWO TRANSFERS APART is only the frame count, so a frame whose
 * count differs, or one that repeats a number with a different slice, is
 * refused and the transfer starts over, as BBQr's collector does. Two
 * transfers with the same count and different text cannot be told apart by
 * their frames; what they join into is then not either text, and is refused by
 * whatever reads it next.
 */

export class PmofnError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PmofnError'
  }
}

/**
 * More frames than any text this device reads needs: Specter Desktop puts at
 * most 300 characters in a frame, so this is 30,000 characters.
 */
export const PMOFN_MAX_FRAMES = 100

const PREFIX = /^p([1-9][0-9]{0,2})of([1-9][0-9]{0,2}) /

/** Whether a decoded QR text is a Specter animated frame. */
export function isPmofnFrame(text: string): boolean {
  return PREFIX.test(text)
}

/** One frame: its zero-based index, the frame count, and its slice. */
export interface PmofnFrame {
  readonly index: number
  readonly total: number
  readonly slice: string
}

/** Read one frame, refusing a number past the count or a slice that is empty. */
export function parsePmofnFrame(text: string): PmofnFrame {
  const match = PREFIX.exec(text)
  if (match === null) throw new PmofnError('That QR code is not a numbered frame.')
  const number = Number(match[1])
  const total = Number(match[2])
  if (number > total) {
    throw new PmofnError(`That QR code says it is frame ${String(number)} of ${String(total)}.`)
  }
  if (total > PMOFN_MAX_FRAMES) {
    throw new PmofnError(
      `That transfer has ${String(total)} frames; this device reads up to ${String(PMOFN_MAX_FRAMES)}.`
    )
  }
  const slice = text.slice(match[0].length)
  if (slice === '') {
    throw new PmofnError(`Frame ${String(number)} of ${String(total)} is empty.`)
  }
  return { index: number - 1, total, slice }
}

/**
 * Collect the frames of one transfer in any order, then join them.
 *
 * `missing` is zero-based, as BbqrCollector's is, so the scanner shows both
 * the same way.
 */
export class PmofnCollector {
  readonly #slices = new Map<number, string>()
  #total: number | undefined

  add(text: string): void {
    const frame = parsePmofnFrame(text)
    if (this.#total !== undefined && frame.total !== this.#total) {
      throw new PmofnError('That QR code belongs to a different transfer. Start again.')
    }
    const existing = this.#slices.get(frame.index)
    if (existing !== undefined && existing !== frame.slice) {
      throw new PmofnError(
        `Frame ${String(frame.index + 1)} arrived twice with different contents. Start again.`
      )
    }
    this.#total = frame.total
    this.#slices.set(frame.index, frame.slice)
  }

  get total(): number | undefined {
    return this.#total
  }

  get received(): number {
    return this.#slices.size
  }

  get complete(): boolean {
    return this.#total !== undefined && this.#slices.size === this.#total
  }

  get missing(): readonly number[] {
    const out: number[] = []
    for (let i = 0; i < (this.#total ?? 0); i += 1) if (!this.#slices.has(i)) out.push(i)
    return out
  }

  /** The joined text. Refuses to join a transfer that is not complete. */
  text(): string {
    if (!this.complete) throw new PmofnError('Not every frame has arrived.')
    return Array.from({ length: this.#total ?? 0 }, (_, i) => this.#slices.get(i)).join('')
  }

  reset(): void {
    this.#slices.clear()
    this.#total = undefined
  }
}
