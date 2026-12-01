/**
 * Specter's animated text QR, `pMofN` frames.
 *
 * Spec: core.qr.pmofn
 *
 * No project's tests hold frames Specter wrote, so the frames here are made
 * from real Specter exports already in spec/interop, by the two splitters
 * Specter ships, ported line for line (both MIT):
 *
 * - Specter Desktop f123945100f24bbc76ba7b701c429026575e76d9,
 *   templates/includes/qr-code.html, `split`, lines 278 to 314: as many
 *   frames as 300 characters need, every slice `ceil(length / frames)` long
 *   but the last.
 * - specter-diy 803b795d6a7f831eefe42e8844d1140b6a665313, src/qrencoder.py,
 *   Base64QREncoder: the same with 292 characters, 300 less its 8-character
 *   prefix allowance.
 *
 * What the joined text is gets proved by reading it with the importer that
 * reads the file, and comparing with the file, and for a PSBT by parsing it.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { importCoordinatorFile } from '../src/descriptor/coordinator.js'
import { parsePsbt } from '../src/psbt/parse.js'
import {
  PMOFN_MAX_FRAMES,
  PmofnCollector,
  PmofnError,
  isPmofnFrame,
  parsePmofnFrame,
} from '../src/qr/pmofn.js'

const INTEROP = new URL('../../../spec/interop/', import.meta.url)
const read = (name: string): string => readFileSync(new URL(name, INTEROP), 'utf8')

/** Specter Desktop's split, for text longer than one frame. */
function desktopSplit(text: string, maxLen = 300): string[] {
  const frames = Math.ceil(text.length / maxLen)
  const n = Math.ceil(text.length / frames)
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += n) chunks.push(text.substring(i, i + n))
  return chunks.map((chunk, j) => `p${String(j + 1)}of${String(frames)} ${chunk}`)
}

/** Specter DIY's Base64QREncoder: part_len 300 less MAX_PREFIX_LEN 8. */
function diySplit(text: string, partLen = 300): string[] {
  const len = Math.ceil(text.length / Math.ceil(text.length / (partLen - 8)))
  const count = Math.ceil(text.length / len)
  return Array.from(
    { length: count },
    (_, idx) => `p${String(idx + 1)}of${String(count)} ${text.slice(idx * len, (idx + 1) * len)}`
  )
}

/** Coinkite's test_data/1in20out.psbt from the signer profile vectors, base64. */
function psbtVector(): string {
  const vectors = JSON.parse(
    readFileSync(
      new URL('../../../spec/vectors/signer-profile/bbqr-psbt.json', import.meta.url),
      'utf8'
    )
  ) as { cases: { id: string; input: { psbtBase64?: string } }[] }
  const text = vectors.cases.find((c) => c.id === 'write-1in20out')?.input.psbtBase64
  if (text === undefined) throw new Error('vector missing')
  return text
}

function join(frames: readonly string[]): string {
  const collector = new PmofnCollector()
  for (const frame of frames) collector.add(frame)
  return collector.text()
}

function refusal(run: () => unknown): string {
  try {
    run()
  } catch (err) {
    expect(err).toBeInstanceOf(PmofnError)
    return (err as Error).message
  }
  throw new Error('expected a refusal')
}

describe('core.qr.pmofn', () => {
  /**
   * INV-PMOFN-1. Specter Desktop's frames for a multisig wallet's export to
   * Specter DIY, and for its wallet file, join back into the text exactly,
   * in any order and with frames seen again, and read as the file reads.
   */
  it('joins-specter-desktops-frames-into-the-text-it-split', () => {
    // Specter Desktop puts `addwallet name&descriptor` in the QR with no
    // newline after it; Sparrow's copy of the export ends in one.
    const exported = read('sparrow/specter-diy-export.txt').trimEnd()
    const frames = desktopSplit(exported)
    expect(frames).toHaveLength(2)
    expect(frames[0]?.startsWith('p1of2 addwallet Sparrow Multisig&wsh(')).toBe(true)

    const collector = new PmofnCollector()
    const [first, second] = frames
    if (first === undefined || second === undefined) throw new Error('no frames')
    collector.add(second)
    expect(collector.complete).toBe(false)
    expect(collector.total).toBe(2)
    expect(collector.missing).toEqual([0])
    collector.add(second)
    expect(collector.received).toBe(1)
    collector.add(first)
    expect(collector.complete).toBe(true)
    expect(collector.missing).toEqual([])
    expect(collector.text()).toBe(exported)
    expect(importCoordinatorFile(collector.text())).toEqual(importCoordinatorFile(exported))

    const wallet = read('sparrow/specter-multisig-wallet.json')
    const walletFrames = desktopSplit(wallet)
    expect(walletFrames).toHaveLength(3)
    expect(join([...walletFrames].reverse())).toBe(wallet)
    expect(importCoordinatorFile(join(walletFrames))).toEqual(importCoordinatorFile(wallet))
  })

  /**
   * INV-PMOFN-1. A slice that begins or ends with a space keeps it: nothing
   * is trimmed between frames. And Specter DIY's splitter, which cuts in
   * other places, joins to the same text.
   */
  it('keeps-every-character-of-every-slice', () => {
    // A PSBT is what Specter DIY splits, as base64. Its rule makes seven
    // frames of this one where Specter Desktop's makes six.
    const psbt = psbtVector()
    expect(diySplit(psbt)).toHaveLength(7)
    expect(desktopSplit(psbt)).toHaveLength(6)
    expect(join(diySplit(psbt))).toBe(psbt)
    expect(join(desktopSplit(psbt))).toBe(psbt)
    expect(parsePsbt(join(diySplit(psbt))).id).toBe(parsePsbt(psbt).id)

    const exported = read('sparrow/specter-diy-export.txt').trimEnd()

    // "addwallet " is ten characters, so a slice of ten ends in the space.
    const frames = desktopSplit(exported, 10)
    expect(frames[0]).toBe('p1of46 addwallet ')
    expect(join(frames)).toBe(exported)
    expect(join(['p1of2  a ', 'p2of2  b '])).toBe(' a  b ')
  })

  /** INV-PMOFN-2. Only `p<M>of<N> ` from 1 is a frame. */
  it('tells-a-frame-from-other-text', () => {
    for (const text of ['p1of2 x', 'p12of12 x', 'p999of999 x']) {
      expect(isPmofnFrame(text), text).toBe(true)
    }
    for (const text of [
      'p1of2',
      'p1of2x',
      'P1OF2 x',
      'p0of2 x',
      'p01of2 x',
      'p1of02 x',
      'p1of0 x',
      'p1000of1000 x',
      ' p1of2 x',
      'wsh(sortedmulti(2,...))',
      'addwallet p1of2 x',
      'B$2P0200ABCD',
      'ur:bytes/abc',
    ]) {
      expect(isPmofnFrame(text), text).toBe(false)
    }
    expect(parsePmofnFrame('p3of4 xyz')).toEqual({ index: 2, total: 4, slice: 'xyz' })
  })

  /**
   * INV-PMOFN-2. A frame numbered past its count, an empty frame, a transfer
   * of more frames than the limit, a frame of another count, the same number
   * with a different slice, and a join before every frame is in, are each
   * refused by name.
   */
  it('refuses-each-frame-it-must-not-join', () => {
    expect(refusal(() => parsePmofnFrame('p3of2 x'))).toMatch(/frame 3 of 2/)
    expect(refusal(() => parsePmofnFrame('p1of2 '))).toMatch(/Frame 1 of 2 is empty/)
    expect(refusal(() => parsePmofnFrame(`p1of${String(PMOFN_MAX_FRAMES + 1)} x`))).toMatch(
      /up to 100/
    )
    expect(refusal(() => parsePmofnFrame('wsh(x)'))).toMatch(/not a numbered frame/)
    expect(parsePmofnFrame(`p1of${String(PMOFN_MAX_FRAMES)} x`).total).toBe(100)

    const other = new PmofnCollector()
    other.add('p1of2 abc')
    expect(
      refusal(() => {
        other.add('p2of3 def')
      })
    ).toMatch(/different transfer/)
    expect(
      refusal(() => {
        other.add('p1of2 abd')
      })
    ).toMatch(/Frame 1 arrived twice/)
    expect(refusal(() => other.text())).toMatch(/Not every frame/)
    other.add('p2of2 def')
    expect(other.text()).toBe('abcdef')

    other.reset()
    expect(other.total).toBeUndefined()
    expect(other.received).toBe(0)
    other.add('p1of1 only')
    expect(other.text()).toBe('only')
  })
})
