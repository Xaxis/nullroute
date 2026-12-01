/**
 * A quorum's descriptor read from the UR Sparrow shows for it.
 *
 * Spec: core.qr.ur-descriptor
 *
 * The positive case is the quorum Bitcoin Core 31.1 built in
 * spec/interop/bitcoin-core-31.1/ (73c5da0a, 3442193e and bd16bee5 at
 * m/48'/0'/0'/2', regtest), written as Sparrow writes a multisig wallet's
 * descriptor QR: Sparrow d61b2a6, SettingsController.getUROutputDescriptor
 * and getCryptoHDKey (lines 411 to 471), through hummingbird 38b8acf's
 * CryptoOutput, MultiKey, CryptoHDKey, CryptoKeypath and CryptoCoinInfo
 * toCbor. No real Sparrow export of a multisig crypto-output was found in
 * any project's tests. The CBOR is built here from those rules, and the
 * stored copy in spec/vectors/ur-descriptor.json is checked against it.
 *
 * The expected answer is Core's: its keys, and the receive and change
 * addresses `deriveaddresses` gave for its multipath descriptor.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createBase58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { DESCRIPTOR_UR_TYPES, descriptorFromUr } from '../src/qr/ur-descriptor.js'
import { UrDecoder, UrError } from '../src/qr/ur.js'
import { parseDescriptor } from '../src/descriptor/parse.js'
import { verifyChecksum } from '../src/descriptor/checksum.js'
import { deriveQuorumAddresses } from '../src/descriptor/quorum-addresses.js'
import { REGTEST } from '../src/network/networks.js'

const ROOT = new URL('../../../', import.meta.url)
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8')

interface Vectors {
  readonly paper: readonly { name: string; ur: string; refused: string }[]
  readonly sparrow: { readonly cbor: string; readonly ur: string; readonly descriptor: string }
}
const VECTORS = JSON.parse(read('spec/vectors/ur-descriptor.json')) as Vectors

const CORE = JSON.parse(read('spec/interop/bitcoin-core-31.1/listdescriptors-2of3.json')) as {
  descriptors: { desc: string; internal: boolean }[]
}
const CORE_ADDRESSES = (
  JSON.parse(read('spec/interop/bitcoin-core-31.1/deriveaddresses.json')) as {
    descriptor: string
    result: string[][] | string[]
  }[]
).find((entry) => entry.descriptor.includes('sortedmulti') && entry.descriptor.includes('<0;1>'))
  ?.result as string[][]

// --- A CBOR writer, for building what Sparrow writes -------------------------

type Value =
  | number
  | boolean
  | string
  | Uint8Array
  | readonly Value[]
  | { readonly tag: number; readonly value: Value }
  | ReadonlyMap<number, Value>

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n]
  if (n < 0x100) return [(major << 5) | 24, n]
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff]
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

function encode(value: Value): number[] {
  if (typeof value === 'number') return head(0, value)
  if (typeof value === 'boolean') return [value ? 0xf5 : 0xf4]
  if (typeof value === 'string') {
    const bytes = new TextEncoder().encode(value)
    return [...head(3, bytes.length), ...bytes]
  }
  if (value instanceof Uint8Array) return [...head(2, value.length), ...value]
  if (value instanceof Map) {
    // instanceof widens the entries to any; they are the map's own.
    const entries: [number, Value][] = [...(value as ReadonlyMap<number, Value>)]
    return [
      ...head(5, entries.length),
      ...entries.flatMap(([k, v]) => [...encode(k), ...encode(v)]),
    ]
  }
  if (Array.isArray(value)) return [...head(4, value.length), ...value.flatMap(encode)]
  const tagged = value as { tag: number; value: Value }
  return [...head(6, tagged.tag), ...encode(tagged.value)]
}

const cbor = (value: Value): Uint8Array => new Uint8Array(encode(value))
const tag = (number: number, value: Value): Value => ({ tag: number, value })

/**
 * One cosigner as getCryptoHDKey writes it: no children, a name, depth
 * stated. `children`, which Sparrow never writes, is for the cases that
 * need a key with some.
 */
function sparrowKey(fingerprint: string, tpub: string, name: string, children?: Value[]): Value {
  const raw = createBase58check(sha256).decode(tpub)
  const view = new DataView(raw.buffer, raw.byteOffset)
  return tag(
    303,
    new Map<number, Value>([
      [3, raw.slice(45, 78)],
      [4, raw.slice(13, 45)],
      // Network.get() is not MAINNET on regtest, so TESTNET, ordinal 1.
      [
        5,
        tag(
          305,
          new Map<number, Value>([
            [1, 0],
            [2, 1],
          ])
        ),
      ],
      [
        6,
        tag(
          304,
          new Map<number, Value>([
            [1, [48, true, 0, true, 0, true, 2, true]],
            [2, Number.parseInt(fingerprint, 16)],
            [3, 4],
          ])
        ),
      ],
      ...(children === undefined
        ? []
        : [[7, tag(304, new Map<number, Value>([[1, children]]))] as [number, Value]]),
      [8, view.getUint32(5)],
      [9, name],
    ])
  )
}

/** Core's three keys, in Core's order, as Sparrow would write the quorum. */
function sparrowQuorum(keys = coreKeys()): Value {
  return tag(
    401,
    tag(
      407,
      new Map<number, Value>([
        [1, 2],
        [
          2,
          keys.map(([fingerprint, tpub], index) =>
            sparrowKey(fingerprint, tpub, `Cosigner ${String(index + 1)}`)
          ),
        ],
      ])
    )
  )
}

function coreKeys(): [string, string][] {
  const receive = CORE.descriptors.find((entry) => !entry.internal)?.desc ?? ''
  return [
    ...receive.matchAll(/\[([0-9a-f]{8})\/48h\/0h\/0h\/2h\](tpub[1-9A-HJ-NP-Za-km-z]+)/g),
  ].map((match) => [match[1] ?? '', match[2] ?? ''])
}

const output = (value: Value) => ({ type: 'crypto-output', cbor: cbor(value) })

function refusal(run: () => unknown): string {
  try {
    run()
  } catch (err) {
    expect(err).toBeInstanceOf(UrError)
    return (err as Error).message
  }
  throw new Error('expected a refusal')
}

describe('core.qr.ur-descriptor', () => {
  /**
   * INV-URDESC-1. Sparrow's descriptor QR for Core's 2-of-3 reads as Core's
   * quorum: the same keys at the same origins, each given receive and change,
   * with a valid checksum, deriving the receive and change addresses Core
   * derived.
   */
  it('reads-sparrows-descriptor-qr-as-the-quorum-core-built', () => {
    expect(coreKeys()).toHaveLength(3)
    expect(bytesToHex(cbor(sparrowQuorum()))).toBe(VECTORS.sparrow.cbor)

    const decoder = new UrDecoder()
    decoder.receive(VECTORS.sparrow.ur)
    const descriptor = descriptorFromUr(decoder.result())
    expect(descriptor).toBe(VECTORS.sparrow.descriptor)

    const receive = CORE.descriptors.find((entry) => !entry.internal)?.desc ?? ''
    const expected = receive
      .split('#')[0]
      ?.replaceAll('/48h/0h/0h/2h]', "/48'/0'/0'/2']")
      .replaceAll('/0/*', '/<0;1>/*')
    expect(descriptor.split('#')[0]).toBe(expected)
    expect(verifyChecksum(descriptor).valid).toBe(true)

    const parsed = parseDescriptor(descriptor)
    for (const [change, addresses] of [false, true].entries()) {
      const derived = deriveQuorumAddresses(parsed, {
        network: REGTEST,
        count: 3,
        change: addresses,
      })
      expect(derived.map((entry) => entry.address)).toEqual(CORE_ADDRESSES[change])
    }
  })

  /** INV-URDESC-1. Keys with children are written as given, nothing added. */
  it('writes-keys-that-have-children-as-given', () => {
    const [first, ...rest] = coreKeys()
    if (first === undefined) throw new Error('no keys')
    const receive = [0, false, [], false]
    const keys = [first, ...rest].map(([fingerprint, tpub], index) =>
      sparrowKey(fingerprint, tpub, `Cosigner ${String(index + 1)}`, receive)
    )
    const written = descriptorFromUr(
      output(
        tag(
          401,
          tag(
            406,
            new Map<number, Value>([
              [1, 2],
              [2, keys],
            ])
          )
        )
      )
    )
    expect(written.split('#')[0]).toBe(
      (CORE.descriptors.find((entry) => !entry.internal)?.desc ?? '')
        .split('#')[0]
        ?.replace('sortedmulti', 'multi')
        .replaceAll('/48h/0h/0h/2h]', "/48'/0'/0'/2']")
    )

    // One with children beside two without: nothing is added to any of
    // them, and review judges what that is.
    const [one, two, three] = coreKeys()
    if (one === undefined || two === undefined || three === undefined) throw new Error('no keys')
    const mixed = descriptorFromUr(
      output(
        tag(
          401,
          tag(
            407,
            new Map<number, Value>([
              [1, 2],
              [
                2,
                [
                  sparrowKey(one[0], one[1], 'a', receive),
                  sparrowKey(two[0], two[1], 'b'),
                  sparrowKey(three[0], three[1], 'c'),
                ],
              ],
            ])
          )
        )
      )
    )
    expect(mixed.split('#')[0]).toBe(
      `wsh(sortedmulti(2,[${one[0]}/48'/0'/0'/2']${one[1]}/0/*,` +
        `[${two[0]}/48'/0'/0'/2']${two[1]},[${three[0]}/48'/0'/0'/2']${three[1]}))`
    )
  })

  /**
   * INV-URDESC-2. Each of BCR-2020-010's own vectors is refused, for the
   * reason the vector file gives: none is a quorum of extended account keys.
   */
  it('refuses-every-paper-vector-for-what-it-is', () => {
    expect(VECTORS.paper).toHaveLength(5)
    for (const vector of VECTORS.paper) {
      const decoder = new UrDecoder()
      decoder.receive(vector.ur)
      expect(
        refusal(() => descriptorFromUr(decoder.result())),
        vector.name
      ).toMatch(new RegExp(vector.refused))
    }
  })

  /** INV-URDESC-2. And each of these, by name. */
  it('refuses-each-thing-a-quorum-ur-must-not-be', () => {
    const keys = coreKeys().map(([fingerprint, tpub], index) =>
      sparrowKey(fingerprint, tpub, `Cosigner ${String(index + 1)}`)
    )
    const multikey = new Map<number, Value>([
      [1, 2],
      [2, keys],
    ])
    const cases: readonly [string, () => unknown, RegExp][] = [
      [
        'another type',
        () => descriptorFromUr({ type: 'crypto-account', cbor: cbor(sparrowQuorum()) }),
        /not a descriptor/,
      ],
      ['taproot', () => descriptorFromUr(output(tag(409, keys[0] ?? 0))), /describes tr\(/],
      [
        'wsh inside sh inside wsh',
        () => descriptorFromUr(output(tag(401, tag(400, tag(407, multikey))))),
        /describes wsh\(sh\(sortedmulti/,
      ],
      [
        'bare multisig',
        () => descriptorFromUr(output(tag(407, multikey))),
        /describes sortedmulti\(/,
      ],
      [
        'no threshold',
        () => descriptorFromUr(output(tag(401, tag(407, new Map<number, Value>([[2, keys]]))))),
        /no threshold or no keys/,
      ],
      [
        'no keys',
        () =>
          descriptorFromUr(
            output(
              tag(
                401,
                tag(
                  407,
                  new Map<number, Value>([
                    [1, 2],
                    [2, []],
                  ])
                )
              )
            )
          ),
        /no threshold or no keys/,
      ],
      [
        'unknown field',
        () =>
          descriptorFromUr(
            output(tag(401, tag(407, new Map<number, Value>([...multikey, [3, 1]]))))
          ),
        /multisig/,
      ],
      [
        'raw key',
        () =>
          descriptorFromUr(
            output(
              tag(
                401,
                tag(
                  407,
                  new Map<number, Value>([
                    [1, 1],
                    [2, [tag(306, new Map<number, Value>([[3, new Uint8Array(33).fill(2)]]))]],
                  ])
                )
              )
            )
          ),
        /single public key/,
      ],
    ]
    for (const [name, run, why] of cases) {
      expect(refusal(run), name).toMatch(why)
    }
    expect(DESCRIPTOR_UR_TYPES).toEqual(['crypto-output'])
    expect(hexToBytes(VECTORS.sparrow.cbor).length).toBeGreaterThan(300)
  })
})
