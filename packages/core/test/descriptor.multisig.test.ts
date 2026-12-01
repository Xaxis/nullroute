/**
 * Tests for core.descriptor.multisig.
 *
 * Every address here is checked against bitcoinjs-lib rather than against a
 * constant this project wrote down. That matters more for multisig than for
 * anything else in the codebase: a wrong key order does not throw, it produces
 * a perfectly valid address that nobody else in the quorum agrees with, and the
 * mistake surfaces when a coordinator sends funds somewhere the device cannot
 * see them. A vector file we generated ourselves would agree with our own bug.
 */

import { describe, expect, it } from 'vitest'
import * as bitcoin from 'bitcoinjs-lib'
import { BIP32Factory } from 'bip32'
import * as ecc from 'tiny-secp256k1'

import { createBase58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  parseDescriptor,
  parseKeyExpression,
  DescriptorParseError,
} from '../src/descriptor/parse.js'
import {
  deriveMultisigAddresses,
  findOwnKey,
  MAX_MULTISIG_KEYS,
  multisigShape,
  repeatedKey,
} from '../src/descriptor/multisig.js'
import { assembleQuorum } from '../src/descriptor/assemble.js'
import { withChecksum } from '../src/descriptor/checksum.js'
import { MAINNET, TESTNET3 } from '../src/network/networks.js'

const bip32 = BIP32Factory(ecc)

/** Three cosigners, from the BIP-32 vector seeds. */
const SEEDS = [
  '000102030405060708090a0b0c0d0e0f',
  'fffcf9f6f3f0edeae7e4e1dedbd8d5d2cfccc9c6c3c0bdbab7b4b1aeaba8a5a29f9c999693908d8a8784817e7b7875726f6c696663605d5a5754514e4b484542',
  '4b381541583be4423346c643850da4b320e46a87ae3d2a4e6da11eba819cd4acba45d239319ac14f863b8d5ab5a0d0c64d2e8a1e7d1457df2e5a3c51c73235be',
]

/** BIP-48 script type 2 is the native segwit multisig account. */
const XPUBS = SEEDS.map((hex) =>
  bip32.fromSeed(Buffer.from(hex, 'hex')).derivePath("m/48'/0'/0'/2'").neutered().toBase58()
)
const NODES = XPUBS.map((x) => bip32.fromBase58(x))

function parse(body: string) {
  return parseDescriptor(body, { allowBadChecksum: true })
}

/** The oracle's answer, built entirely through bitcoinjs-lib. */
function oracle(
  kind: 'wsh' | 'sh-wsh' | 'sh',
  pubkeys: Buffer[],
  sorted: boolean,
  network = bitcoin.networks.bitcoin
): string {
  const ordered = sorted ? [...pubkeys].sort((a, b) => Buffer.compare(a, b)) : pubkeys
  const ms = bitcoin.payments.p2ms({ m: 2, pubkeys: ordered, network })
  if (kind === 'wsh') return bitcoin.payments.p2wsh({ redeem: ms, network }).address ?? ''
  if (kind === 'sh') return bitcoin.payments.p2sh({ redeem: ms, network }).address ?? ''
  return (
    bitcoin.payments.p2sh({
      redeem: bitcoin.payments.p2wsh({ redeem: ms, network }),
      network,
    }).address ?? ''
  )
}

function keysAt(branch: number, index: number): Buffer[] {
  return NODES.map((n) => Buffer.from(n.derive(branch).derive(index).publicKey))
}

describe('core.descriptor.multisig', () => {
  // INV-MULTI-1. Every supported shape, cross-checked against an independent
  // implementation over a range of indexes.
  it('agrees-with-bitcoinjs-on-every-supported-shape', () => {
    const cases = [
      ['wsh', `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`, true],
      ['wsh', `wsh(multi(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`, false],
      ['sh-wsh', `sh(wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')})))`, true],
      ['sh', `sh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`, true],
    ] as const

    for (const [kind, body, sorted] of cases) {
      const derived = deriveMultisigAddresses(parse(body), {
        network: MAINNET,
        start: 0,
        count: 8,
      })
      expect(derived).toHaveLength(8)
      for (const [i, entry] of derived.entries()) {
        expect(entry.address, `${kind} sorted=${String(sorted)} index ${String(i)}`).toBe(
          oracle(kind, keysAt(0, i), sorted)
        )
      }
    }
  })

  /**
   * INV-MULTI-2, and the reason sorting is done per index.
   *
   * Lexicographic order is not preserved through derivation. If it were, a
   * cheaper implementation could sort the parent xpubs once and reuse the
   * order, and this test exists to show that such an implementation would be
   * wrong. With these three cosigners all six orderings occur within forty
   * indexes.
   */
  it('sorts-at-every-index-because-the-order-changes', () => {
    const orders = new Set<string>()
    for (let i = 0; i < 40; i += 1) {
      const withPosition = keysAt(0, i).map((key, position) => ({ key, position }))
      withPosition.sort((a, b) => Buffer.compare(a.key, b.key))
      orders.add(withPosition.map((k) => k.position).join(''))
    }
    expect(orders.size).toBeGreaterThan(1)

    // And the addresses follow that, rather than one fixed order.
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`
    const derived = deriveMultisigAddresses(parse(body), { network: MAINNET, count: 40 })
    for (const [i, entry] of derived.entries()) {
      expect(entry.address).toBe(oracle('wsh', keysAt(0, i), true))
    }
  })

  // multi and sortedmulti are different wallets. Confusing them produces
  // addresses the rest of the quorum has never heard of.
  it('gives-different-addresses-for-multi-and-sortedmulti', () => {
    const keys = XPUBS.map((x) => `${x}/0/*`).join(',')
    const sorted = deriveMultisigAddresses(parse(`wsh(sortedmulti(2,${keys}))`), {
      network: MAINNET,
      count: 4,
    })
    const unsorted = deriveMultisigAddresses(parse(`wsh(multi(2,${keys}))`), {
      network: MAINNET,
      count: 4,
    })
    const overlap = sorted.filter((s, i) => s.address === unsorted[i]?.address)
    expect(overlap.length).toBeLessThan(4)
  })

  // INV-MULTI-3. BIP-389 multipath picks the branch; a single-branch
  // descriptor already carries its branch and must ignore the flag.
  it('selects-the-branch-of-a-multipath-descriptor', () => {
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/<0;1>/*`).join(',')}))`
    const descriptor = parse(body)

    const receive = deriveMultisigAddresses(descriptor, { network: MAINNET, count: 3 })
    const change = deriveMultisigAddresses(descriptor, {
      network: MAINNET,
      count: 3,
      change: true,
    })

    for (let i = 0; i < 3; i += 1) {
      expect(receive[i]?.address).toBe(oracle('wsh', keysAt(0, i), true))
      expect(change[i]?.address).toBe(oracle('wsh', keysAt(1, i), true))
      expect(receive[i]?.address).not.toBe(change[i]?.address)
    }
  })

  it('ignores-the-change-flag-on-a-single-branch-descriptor', () => {
    // The branch is already written into the descriptor. Applying `change`
    // again would derive 0/1/index and produce a wallet nobody shares.
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/1/*`).join(',')}))`
    const descriptor = parse(body)
    const asReceive = deriveMultisigAddresses(descriptor, { network: MAINNET, count: 3 })
    const asChange = deriveMultisigAddresses(descriptor, {
      network: MAINNET,
      count: 3,
      change: true,
    })
    expect(asChange.map((a) => a.address)).toEqual(asReceive.map((a) => a.address))
    for (const [i, entry] of asReceive.entries()) {
      expect(entry.address).toBe(oracle('wsh', keysAt(1, i), true))
    }
  })

  /**
   * The prefix on an extended key is a label, not key material. BIP-380 treats
   * it that way and coordinators emit xpub, tpub, ypub and Zpub for the same
   * wallet, so derivation accepts whatever prefix arrives and the network only
   * decides how the resulting address is encoded.
   *
   * Network confusion is caught in `findOwnKey` instead, where it can be: this
   * device's account key is derived under the session network's coin type, so a
   * mainnet quorum does not contain the key it holds on signet.
   */
  it('encodes-for-the-network-it-is-given', () => {
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`
    const main = deriveMultisigAddresses(parse(body), { network: MAINNET, count: 1 })
    const test = deriveMultisigAddresses(parse(body), { network: TESTNET3, count: 1 })
    expect(main[0]?.address).toMatch(/^bc1/)
    expect(test[0]?.address).toMatch(/^tb1/)
    expect(test[0]?.address).toBe(oracle('wsh', keysAt(0, 0), true, bitcoin.networks.testnet))
  })

  /**
   * INV-MULTI-4. The check that stops someone registering a quorum they are
   * not in.
   *
   * A coordinator supplying a descriptor with the user's key swapped out
   * produces a wallet that looks entirely normal and cannot be spent from. The
   * match is on the key material, never on the fingerprint in the origin, which
   * is four bytes of unauthenticated hint that an attacker writes by hand.
   */
  it('finds-our-own-key-and-refuses-to-find-one-that-is-absent', () => {
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`
    const descriptor = parse(body)

    expect(findOwnKey(descriptor, XPUBS[1] ?? '')?.position).toBe(1)
    expect(findOwnKey(descriptor, XPUBS[2] ?? '')?.position).toBe(2)

    const stranger = bip32
      .fromSeed(Buffer.from('ab'.repeat(32), 'hex'))
      .derivePath("m/48'/0'/0'/2'")
      .neutered()
      .toBase58()
    expect(findOwnKey(descriptor, stranger)).toBeUndefined()
  })

  /**
   * The same key serialises differently as xpub, ypub and zpub. A wallet that
   * compared the strings would tell a user their key is not in a quorum that
   * demonstrably contains it.
   */
  it('matches-our-key-across-different-serialisation-prefixes', () => {
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`
    const descriptor = parse(body)

    // Re-serialise cosigner 0 under the Zpub version bytes used for segwit
    // multisig accounts, leaving all 74 bytes of key material untouched. Only
    // the four version bytes differ, which is exactly the case a string
    // comparison would get wrong.
    const base58c = createBase58check(sha256)
    const decoded = base58c.decode(XPUBS[0] ?? '')
    const asZpub = base58c.encode(Uint8Array.from([0x02, 0xaa, 0x7e, 0xd3, ...decoded.slice(4)]))

    expect(asZpub).not.toBe(XPUBS[0])
    expect(asZpub.startsWith('Zpub')).toBe(true)
    expect(findOwnKey(descriptor, asZpub)?.position).toBe(0)
  })

  // Shapes this device will not derive are refused, rather than approximated.
  it('refuses-shapes-it-does-not-understand', () => {
    expect(() => multisigShape(parse(`wpkh(${XPUBS[0] ?? ''}/0/*)`))).toThrow(/not a multisig one/)
    // A bare multisig is refused as bare. It was refused as "a sortedmulti
    // descriptor, not a multisig one", which the parser fuzz test found.
    const bare = `sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')})`
    expect(() => multisigShape(parse(bare))).toThrow(/bare sortedmulti\(\) with nothing around it/)
    expect(() => multisigShape(parse(bare))).not.toThrow(/not a multisig one/)
    expect(() => multisigShape(parse(`wsh(pk(${XPUBS[0] ?? ''}/0/*))`))).toThrow(
      /Expected multi\(\) or sortedmulti\(\)/
    )
    // An unsatisfiable quorum is caught by the parser before it ever reaches
    // this module. Asserted here so that the layer responsible is recorded:
    // multisigShape keeps its own threshold check because it takes a public
    // Descriptor a caller could build without parsing text.
    expect(() => parse(`wsh(sortedmulti(4,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`)).toThrow(
      /threshold 4 is out of range/
    )
  })

  it('refuses-an-absurd-derivation-count', () => {
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`
    expect(() => deriveMultisigAddresses(parse(body), { network: MAINNET, count: 5000 })).toThrow(
      DescriptorParseError
    )
  })

  it('reports-the-quorum-it-parsed', () => {
    const body = `wsh(sortedmulti(2,${XPUBS.map((x) => `${x}/0/*`).join(',')}))`
    const shape = multisigShape(parse(body))
    expect(shape).toMatchObject({ kind: 'wsh', threshold: 2, total: 3, sorted: true })
  })

  /**
   * INV-MULTI-14. BIP-382 forbids an uncompressed key anywhere under wsh(),
   * and lists wsh(pk()) over one as invalid. This device derives no pk() under
   * wsh(), so that vector was refused anyway (vectors.bip382.test.ts); the
   * multisig shapes it does derive took the same key and built an address on
   * it. The key is BIP-382's own, the uncompressed form of 03a34b99...
   */
  it('refuses-an-uncompressed-key-under-wsh', () => {
    const uncompressed =
      '04a34b99f22c790c4e36b2b3c2c35a36db06226e41c692fc82b8b56ac1c540c5bd5b8dec5235a0fa8722476c7709c02559e3aa73aa03918ba2d492eea75abea235'
    const node = NODES[0]
    if (node === undefined) throw new Error('no cosigner')
    const compressed = Buffer.from(node.derive(0).derive(0).publicKey).toString('hex')
    const inner = `sortedmulti(1,${compressed},${uncompressed})`

    for (const body of [`wsh(${inner})`, `sh(wsh(${inner}))`]) {
      // Refused at the boundary now (INV-DPARSE-12)...
      expect(() => parse(body), body.slice(0, 9)).toThrow(/uncompressed key cannot go under wsh/)
    }
    // ...and still by the evaluator, for a tree that never went through the
    // parser. Two layers, each tested on its own.
    const keys = [
      { kind: 'raw', hex: compressed, byteLength: 33 },
      { kind: 'raw', hex: uncompressed, byteLength: 65 },
    ] as const
    const wsh = { kind: 'wsh', inner: { kind: 'sortedmulti', threshold: 1, keys } } as const
    for (const script of [wsh, { kind: 'sh', inner: wsh } as const]) {
      expect(() =>
        deriveMultisigAddresses(
          {
            script,
            body: 'built by hand',
            checksum: undefined,
            checksumValid: true,
            ranged: false,
          },
          { network: MAINNET }
        )
      ).toThrow(/uncompressed public key cannot go under wsh/)
    }
    // Bare sh() is legacy script, where an uncompressed key is standard, and
    // it still derives what bitcoinjs-lib derives.
    const [address] = deriveMultisigAddresses(parse(`sh(multi(1,${compressed},${uncompressed}))`), {
      network: MAINNET,
      count: 1,
    })
    const ms = bitcoin.payments.p2ms({
      m: 1,
      pubkeys: [Buffer.from(compressed, 'hex'), Buffer.from(uncompressed, 'hex')],
    })
    expect(address?.address).toBe(bitcoin.payments.p2sh({ redeem: ms }).address)
  })
})

/**
 * The key bound, which three files stated as 20 and one enforced at 15.
 *
 * THE ROUND TRIP IS THE PROPERTY. Each of assembleQuorum, multisigShape and
 * deriveMultisigAddresses had a key bound and no two agreed, so the device
 * wrote descriptors it refused to read and accepted descriptors it could not
 * derive an address for. Neither failure is visible from inside one of them,
 * which is why these go through all three rather than asserting a number.
 */
describe('core.descriptor.multisig key bound', () => {
  /** Distinct real extended keys, as many as the largest case needs. */
  const many = Array.from({ length: 20 }, (_, i) => {
    const node = bip32.fromSeed(Buffer.from(new Uint8Array(64).fill(i + 1)))
    const account = node.derivePath("m/48'/0'/0'/2'")
    const fingerprint = Buffer.from(node.fingerprint).toString('hex')
    return `[${fingerprint}/48'/0'/0'/2']${account.neutered().toBase58()}/<0;1>/*`
  })

  it('assembles-parses-and-derives-at-the-limit', () => {
    for (const script of ['wsh', 'sh-wsh'] as const) {
      const built = assembleQuorum({
        threshold: 2,
        keys: many.slice(0, MAX_MULTISIG_KEYS),
        script,
      })
      const descriptor = parseDescriptor(built.descriptor)
      const shape = multisigShape(descriptor)
      expect(shape.total).toBe(MAX_MULTISIG_KEYS)
      expect(shape.kind).toBe(script)
      // The step that used to throw a library error. An address, not a count.
      const [first] = deriveMultisigAddresses(descriptor, { network: MAINNET, count: 1 })
      expect(first?.address).toMatch(script === 'wsh' ? /^bc1q/ : /^3/)
    }
  })

  /*
   * sh(wsh()) ABOVE 15, which was refused with bare sh()'s reasoning.
   *
   * The redeem script of a sh(wsh()) is the 34 byte witness program whatever
   * the key count, so the 520 byte push limit never applies to it. The device
   * assembled these and then would not parse them back.
   */
  it('allows-nested-segwit-past-the-bare-p2sh-bound', () => {
    const built = assembleQuorum({ threshold: 2, keys: many.slice(0, 16), script: 'sh-wsh' })
    expect(multisigShape(parseDescriptor(built.descriptor)).total).toBe(16)
  })

  /*
   * And bare sh() still stops at 15, for the reason that is true of it: at 16
   * keys the redeem script is 547 bytes and @scure refuses to build it, so the
   * output would be unspendable.
   */
  it('still-bounds-bare-p2sh-at-fifteen', () => {
    const body = (n: number) => withChecksum(`sh(sortedmulti(2,${many.slice(0, n).join(',')}))`)
    expect(multisigShape(parseDescriptor(body(15))).total).toBe(15)
    expect(() => multisigShape(parseDescriptor(body(16)))).toThrow(/bare P2SH redeem script/)
  })

  /*
   * Above the limit, refused where the user can still do something about it.
   *
   * Both doors, because the descriptor does not have to come from this device.
   */
  it('refuses-a-quorum-it-could-not-derive-an-address-for', () => {
    expect(() =>
      assembleQuorum({ threshold: 2, keys: many.slice(0, MAX_MULTISIG_KEYS + 1), script: 'wsh' })
    ).toThrow(/more than the 16 this device can build a script for/)

    const oversize = withChecksum(
      `wsh(sortedmulti(2,${many.slice(0, MAX_MULTISIG_KEYS + 1).join(',')}))`
    )
    expect(() => multisigShape(parseDescriptor(oversize))).toThrow(/more than this device can/)
  })
})

describe('core.descriptor.multisig one holder', () => {
  const check = createBase58check(sha256)

  /** The same public key with bytes of the 78 around it changed, re-checksummed. */
  const respelled = (xpub: string, change: (raw: Uint8Array) => void): string => {
    const raw = check.decode(xpub)
    change(raw)
    return check.encode(raw)
  }
  const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

  /**
   * INV-MULTI-17. Whoever holds a key's secret holds it under any parent,
   * chain code or parity, and a raw key is the same key whether compressed or
   * x-only. Each respelling is found as the key it started as; distinct keys
   * are not.
   */
  it('finds-one-key-listed-twice-however-it-is-written', () => {
    const [a = '', b = ''] = XPUBS
    const key = (text: string) => parseKeyExpression(text)
    expect(repeatedKey([key(a), key(b)])).toBeUndefined()

    const spellings = [
      respelled(a, (raw) => {
        raw.set([1, 2, 3, 4], 5)
      }),
      respelled(a, (raw) => raw.fill(7, 13, 45)),
      respelled(a, (raw) => {
        raw[45] = raw[45] === 2 ? 3 : 2
      }),
    ]
    for (const spelling of spellings) {
      expect(spelling).not.toBe(a)
      expect(repeatedKey([key(a), key(b), key(`${spelling}/<0;1>/*`)])).toEqual([0, 2])
    }

    const point = check.decode(a).slice(45, 78)
    expect(repeatedKey([key(hex(point)), key(a)])).toEqual([0, 1])
    expect(repeatedKey([key(hex(point.slice(1))), key(b), key(hex(point))])).toEqual([0, 2])
  })
})
