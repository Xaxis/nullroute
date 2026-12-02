/**
 * Tests for the one place that dispatches on a quorum's script kind.
 *
 * WHY IT IS ONE PLACE. Taproot quorums and the older kinds derive through
 * different functions, and the branch had been written out four times: the
 * owned index, the registration smoke test, and eventually the two IPC methods
 * that show a user an address. The IPC methods were written without it.
 *
 * A taproot quorum could then be registered, signed for and recognised as
 * change, and never displayed. Nothing was wrong with either derivation. What
 * was wrong was that a rule everybody had to remember was remembered in three
 * places out of five.
 */

import { describe, expect, it, vi } from 'vitest'
import { HDKey } from '@scure/bip32'
import {
  DescriptorParseError,
  deriveAccountXpub,
  deriveMultisigAddresses,
  deriveQuorumAddresses,
  deriveTaprootAddresses,
  mnemonicToSeed,
  networkById,
  parseDescriptor,
  withChecksum,
} from '../src/index.js'

const NETWORK = networkById('regtest')
const NUMS = '50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0'
const MNEMONICS = [
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
]

/** Any account path: what is under test is the dispatch, not the derivation. */
const PATH = "m/48'/1'/0'/2'"

function keys(): string[] {
  return MNEMONICS.map((mnemonic) => {
    using seed = mnemonicToSeed(mnemonic, '')
    const account = deriveAccountXpub(seed, NETWORK, PATH)
    return `[${account.masterFingerprint}${PATH.slice(1)}]${account.xpub}/<0;1>/*`
  })
}

describe('core.descriptor.quorum-addresses', () => {
  /**
   * INV-DESC-8. The same answer the wsh function gives, so routing through the
   * dispatch cannot change what an existing quorum derives.
   */
  it('agrees-with-the-multisig-function-for-a-wsh-quorum', () => {
    const descriptor = parseDescriptor(withChecksum(`wsh(sortedmulti(2,${keys().join(',')}))`))
    const options = { network: NETWORK, change: false, start: 0, count: 3 }

    expect(deriveQuorumAddresses(descriptor, options).map((entry) => entry.address)).toEqual(
      deriveMultisigAddresses(descriptor, options).map((entry) => entry.address)
    )
  })

  /**
   * INV-DESC-8. And the taproot function for a taproot quorum, which is the
   * case every un-dispatched call site got wrong.
   */
  it('agrees-with-the-taproot-function-for-a-taproot-quorum', () => {
    const descriptor = parseDescriptor(
      withChecksum(`tr(${NUMS},sortedmulti_a(2,${keys().join(',')}))`)
    )
    const options = { network: NETWORK, change: false, start: 0, count: 3 }

    expect(deriveQuorumAddresses(descriptor, options).map((entry) => entry.address)).toEqual(
      deriveTaprootAddresses(descriptor, options).map((entry) => entry.address)
    )
  })

  /**
   * INV-DESC-8. The two kinds must not derive the same addresses. If they did,
   * every test above would pass while the dispatch did nothing.
   */
  it('derives-genuinely-different-addresses-for-the-two-kinds', () => {
    const options = { network: NETWORK, change: false, start: 0, count: 3 }
    const wsh = deriveQuorumAddresses(
      parseDescriptor(withChecksum(`wsh(sortedmulti(2,${keys().join(',')}))`)),
      options
    )
    const tr = deriveQuorumAddresses(
      parseDescriptor(withChecksum(`tr(${NUMS},sortedmulti_a(2,${keys().join(',')}))`)),
      options
    )

    expect(wsh[0]?.address).not.toBe(tr[0]?.address)
    expect(wsh[0]?.address.startsWith('bcrt1q')).toBe(true)
    expect(tr[0]?.address.startsWith('bcrt1p')).toBe(true)
  })

  /**
   * INV-DESC-8. The change branch too, since that is what change detection
   * asks for and getting it wrong makes a wallet blind to its own money.
   */
  it('derives-the-change-branch-for-both-kinds', () => {
    for (const text of [
      withChecksum(`wsh(sortedmulti(2,${keys().join(',')}))`),
      withChecksum(`tr(${NUMS},sortedmulti_a(2,${keys().join(',')}))`),
    ]) {
      const descriptor = parseDescriptor(text)
      const receive = deriveQuorumAddresses(descriptor, {
        network: NETWORK,
        change: false,
        start: 0,
        count: 1,
      })
      const change = deriveQuorumAddresses(descriptor, {
        network: NETWORK,
        change: true,
        start: 0,
        count: 1,
      })
      expect(change[0]?.address).not.toBe(receive[0]?.address)
    }
  })

  /**
   * INV-DESC-8. A descriptor that is not a quorum is refused by the function
   * that knows why, rather than by a third vaguer message written here.
   */
  /**
   * INV-DESC-11. A quorum that lists one key twice is refused here, in this
   * module's words, for both kinds. It reached the script builder, which
   * threw "Multisig: non-uniq pubkey" with the keys after it; the parser fuzz
   * test found it.
   */
  it('refuses-a-quorum-that-lists-one-key-twice', () => {
    const [first = '', second = ''] = keys()
    const twice = [
      `wsh(sortedmulti(1,${first},${first}))`,
      `wsh(multi(2,${first},${second},${first}))`,
      `tr(${NUMS},sortedmulti_a(1,${second},${second}))`,
      `tr(${NUMS},{pk(${first}),multi_a(1,${first},${first})})`,
    ]
    for (const text of twice) {
      const descriptor = parseDescriptor(withChecksum(text))
      const derive = () => deriveQuorumAddresses(descriptor, { network: NETWORK, count: 1 })
      expect(derive, text.slice(0, 24)).toThrow(DescriptorParseError)
      expect(derive, text.slice(0, 24)).toThrow(/hold the same public key/)
    }
    // One key in two leaves is not a key listed twice: each leaf is its own
    // script, and a tree that reuses a key across leaves derives as before.
    const across = parseDescriptor(withChecksum(`tr(${NUMS},{pk(${first}),pk(${first})})`))
    expect(deriveQuorumAddresses(across, { network: NETWORK, count: 1 })).toHaveLength(1)
  })

  it('refuses-a-single-signature-descriptor-through-the-underlying-error', () => {
    const single = parseDescriptor(withChecksum(`wpkh(${keys()[0] ?? ''})`))
    expect(() => deriveQuorumAddresses(single, { network: NETWORK, start: 0, count: 1 })).toThrow(
      /not a multisig one/
    )
  })
})

/**
 * INV-DPARSE-13. A multipath element a wallet cannot read as receive and
 * change.
 *
 * BIP-389 gives a wallet the first descriptor for receiving and the second for
 * change, and a third no role. This read `<0;1;2>` as /0/* and /1/* and left
 * /2/* out, while Bitcoin Core 31.1 imports the same text receiving on /2/*
 * with no change branch. The descriptor parses either way; what is under test
 * is that no address derives from it, on either side of the wallet, in either
 * kind of quorum.
 */
describe('core.descriptor multipath tuples a wallet reads', () => {
  it('refuses-a-tuple-of-other-than-two-values-for-receive-and-change', () => {
    for (const tuple of ['<0;1;2>', '<0;1;2;3>']) {
      const quorum = keys().map((key) => key.replace('/<0;1>/*', `/${tuple}/*`))
      const values = String(tuple.split(';').length)
      for (const body of [
        `wsh(sortedmulti(2,${quorum.join(',')}))`,
        `tr(${NUMS},sortedmulti_a(2,${quorum.join(',')}))`,
      ]) {
        const descriptor = parseDescriptor(withChecksum(body))
        for (const change of [false, true]) {
          expect(
            () =>
              deriveQuorumAddresses(descriptor, { network: NETWORK, change, start: 0, count: 1 }),
            `${body.slice(0, 16)} ${tuple} change ${String(change)}`
          ).toThrow(
            new RegExp(`offers ${values} values, and a wallet reads it as receive and change`)
          )
        }
      }
    }
  })

  /**
   * INV-DESC-12. The last unhardened child is an address and the next is not,
   * for both kinds. The key library refused past it as "Could not derive
   * hardened child key" and below 0 with a RangeError.
   */
  it('refuses-an-index-bip32-does-not-number-unhardened', () => {
    for (const text of [
      `wsh(sortedmulti(2,${keys().join(',')}))`,
      `tr(${NUMS},sortedmulti_a(2,${keys().join(',')}))`,
    ]) {
      const descriptor = parseDescriptor(withChecksum(text))
      const at = (start: number, count: number) => () =>
        deriveQuorumAddresses(descriptor, { network: NETWORK, change: true, start, count })
      expect(at(2 ** 31 - 1, 1)()).toHaveLength(1)
      expect(at(2 ** 31 - 1, 2)).toThrow(DescriptorParseError)
      expect(at(2 ** 31 - 1, 2)).toThrow('Address index 2147483648 is not one BIP-32 numbers')
      expect(at(-1, 1)).toThrow(DescriptorParseError)
    }
  })

  /**
   * INV-DESC-13. Each key's branch is derived once per call and each address
   * costs one child step per key. Every address used to re-read each extended
   * key and re-derive its whole path, twice the steps for a /<0;1>/* key, and
   * a 2-of-3 quorum's two hundred addresses cost about two seconds of CPU on
   * every review and every signature. The fixed taproot internal key costs
   * nothing.
   */
  it('derives-each-key-branch-once-per-call', () => {
    const count = 25
    for (const text of [
      `wsh(sortedmulti(2,${keys().join(',')}))`,
      `tr(${NUMS},sortedmulti_a(2,${keys().join(',')}))`,
    ]) {
      const descriptor = parseDescriptor(withChecksum(text))
      for (const change of [false, true]) {
        const steps = vi.spyOn(HDKey.prototype, 'deriveChild')
        try {
          const options = { network: NETWORK, change, start: 7, count }
          expect(deriveQuorumAddresses(descriptor, options)).toHaveLength(count)
          expect(steps).toHaveBeenCalledTimes(MNEMONICS.length * (1 + count))
        } finally {
          steps.mockRestore()
        }
      }
    }
  })
})
