/**
 * Tests for daemon.psbt.
 *
 * The one that matters is `ignores-a-derivation-hint-in-the-psbt`. A PSBT
 * arrives from the networked world and can say anything it likes about which
 * addresses belong to the wallet. If a hint inside it could earn the change
 * label, an attacker would be able to present a transfer to themselves as money
 * returning to the user. So it is written as the attack rather than as a
 * happy path.
 */

import { describe, expect, it, vi } from 'vitest'
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import {
  MAINNET,
  SIGNET,
  accountPath,
  addressFromScript,
  deriveAddresses,
  mnemonicToSeed,
  normalizePath,
  rootFromSeed,
} from '@nullroute/core'
import {
  deriveAccountXpub,
  deriveMultisigAddresses,
  deriveQuorumAddresses,
  parseDescriptor,
  withChecksum,
} from '@nullroute/core'
import { reviewTransaction } from '@nullroute/core'
import { buildOwnedIndex, changeLookup, signingPathsFor, type OwnedAddress } from '../src/psbt.js'
import { multisigAccountPath } from '../src/multisig.js'
import { DerivedAddresses } from '../src/derived-addresses.js'
import { fundedBy } from './fixtures/funding.js'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

/**
 * NOT ours. Verified: this is the BIP-173 test vector address, and it does not
 * re-derive from the test mnemonic at any path.
 *
 * This constant used to be bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu, which is
 * the BIP-84 vector address FOR THIS EXACT MNEMONIC and therefore belongs to the
 * wallet under test. Tests that meant "a payment to someone else" were quietly
 * asserting things about a self-send, and the change-substitution test was
 * passing for the wrong reason. See the fixture guard at the end of this file.
 */
const STRANGER = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

function ourAddress(change: boolean, index = 0): { address: string; path: string } {
  using seed = mnemonicToSeed(MNEMONIC, '')
  const root = rootFromSeed(seed, MAINNET)
  const base = normalizePath(accountPath('p2wpkh', MAINNET, 0))
  const account = root.derive(base)
  const [entry] = deriveAddresses(account, {
    scriptType: 'p2wpkh',
    network: MAINNET,
    change,
    start: index,
    count: 1,
  })
  root.wipePrivateData()
  if (entry === undefined) throw new Error('no address')
  return { address: entry.address, path: `${base}/${entry.path}` }
}

function scriptFor(address: string): Uint8Array {
  return btc.OutScript.encode(
    btc
      .Address({
        bech32: MAINNET.bech32,
        pubKeyHash: MAINNET.pubKeyHash,
        scriptHash: MAINNET.scriptHash,
        wif: MAINNET.wif,
      })
      .decode(address)
  )
}

/**
 * The index alone, which is all these tests are about.
 *
 * buildOwnedIndex returns the count of registrations it could not read as
 * well, so the review screen can say so instead of labelling their change as
 * a stranger's. Tests that predate that keep asking for the map.
 */
function ownedIndex(
  ...args: Parameters<typeof buildOwnedIndex>
): ReturnType<typeof buildOwnedIndex>['index'] {
  return buildOwnedIndex(...args).index
}

describe('daemon.psbt', () => {
  // INV-PSBT-12
  it('labels-change-only-from-re-derivation', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 20 })
    const isChange = changeLookup(index)

    const change = ourAddress(true, 0)
    expect(isChange(change.address)).toBe(change.path)
    expect(isChange(change.address)).toContain('/1/0')

    // Not ours, so no path, whatever position it occupies.
    expect(isChange(STRANGER)).toBeUndefined()
  })

  /**
   * The attack, written as the attack.
   *
   * The PSBT carries a bip32Derivation entry claiming the stranger's address
   * belongs to this wallet at a change path. Nothing about that claim is
   * consulted, so the answer must still be "not ours".
   */
  it('ignores-a-derivation-hint-in-the-psbt', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 20 })
    const isChange = changeLookup(index)

    /*
     * THE PSBT, WHICH THIS TEST DID NOT USED TO BUILD.
     *
     * It asserted that STRANGER is absent from an index built from the seed,
     * and that every entry of that index re-derives. Both are true by
     * construction: the map is filled from re-derived addresses, so its keys
     * re-derive and an address that is not one of them is not in it. Nothing in
     * the body touched a transaction, a PSBT, or a bip32Derivation, and the
     * docblock above describes all three.
     *
     * Measured: teach reviewTransaction to fall back to the output's own
     * bip32Derivation when re-derivation says no, which is the attack, and all
     * 539 core and daemon tests pass, this one included.
     */
    const ourFunding = ourAddress(false, 0)
    const fundingScript = btc.OutScript.encode(
      btc
        .Address({
          bech32: MAINNET.bech32,
          pubKeyHash: MAINNET.pubKeyHash,
          scriptHash: MAINNET.scriptHash,
          wif: MAINNET.wif,
        })
        .decode(ourFunding.address)
    )
    const strangerScript = btc.OutScript.encode(
      btc
        .Address({
          bech32: MAINNET.bech32,
          pubKeyHash: MAINNET.pubKeyHash,
          scriptHash: MAINNET.scriptHash,
          wif: MAINNET.wif,
        })
        .decode(STRANGER)
    )

    const root = rootFromSeed(seed, MAINNET)
    const child = root.derive(normalizePath(`${accountPath('p2wpkh', MAINNET, 0)}/1/0`))
    const ourPubkey = child.publicKey
    if (ourPubkey === null) throw new Error('no public key')

    const tx = new btc.Transaction({ allowUnknownOutputs: true })
    tx.addInput({
      ...fundedBy(fundingScript, 200_000n),
    })
    // The lie: the stranger's output, carrying a derivation record that names
    // this wallet's fingerprint at a change path. A coordinator that wanted
    // this output counted as "returned to you" would write exactly this.
    tx.addOutput({
      script: strangerScript,
      amount: 150_000n,
      bip32Derivation: [
        [ourPubkey, { fingerprint: 0x73c5da0a, path: [2147483732, 2147483648, 2147483648, 1, 0] }],
      ],
    })
    root.wipePrivateData()

    // Through a serialise and reload, because that is how it would arrive.
    const arrived = btc.Transaction.fromPSBT(tx.toPSBT())
    const review = reviewTransaction(arrived, { network: MAINNET, isChange })

    const paid = review.outputs[0]
    expect(paid?.address).toBe(STRANGER)
    expect(paid?.kind).toBe('payment')
    expect(paid?.changePath).toBeUndefined()
    // Nothing of this transaction is presented as money coming back.
    expect(review.outputs.every((out) => out.kind === 'payment')).toBe(true)

    // And the index it was judged against still says what it always said.
    expect(isChange(STRANGER)).toBeUndefined()
    expect(index.has(STRANGER)).toBe(false)

    /*
     * THE CLAIM IS REPORTED, NOT JUST REFUSED.
     *
     * Refusing it and saying nothing leaves this output looking exactly like an
     * ordinary payment to somebody else, which is the one thing it is not. The
     * field carrying that difference was declared, documented, plumbed across
     * IPC and assigned by nothing, so it was always null.
     */
    expect(paid?.changeRejectedBecause).toContain('does not derive from this wallet')

    // An ordinary payment carries no such record and must not be decorated
    // with a warning about one.
    const plain = new btc.Transaction({ allowUnknownOutputs: true })
    plain.addInput({
      ...fundedBy(fundingScript, 200_000n, 1),
    })
    plain.addOutputAddress(STRANGER, 150_000n, MAINNET)
    const ordinary = reviewTransaction(btc.Transaction.fromPSBT(plain.toPSBT()), {
      network: MAINNET,
      isChange,
    })
    expect(ordinary.outputs[0]?.kind).toBe('payment')
    expect(ordinary.outputs[0]?.changeRejectedBecause).toBeUndefined()
  })

  // INV-PSBT-13. A payment to our own receive address is a self-send. Calling
  // it change would hide it inside the "returned to you" total.
  it('does-not-call-a-self-send-change', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 20 })
    const isChange = changeLookup(index)

    const receive = ourAddress(false, 0)
    // It IS ours...
    expect(index.has(receive.address)).toBe(true)
    expect(index.get(receive.address)?.change).toBe(false)
    // ...and it is still not change.
    expect(isChange(receive.address)).toBeUndefined()
  })

  // INV-PSBT-14
  it('finds-the-path-that-owns-an-input', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 20 })
    const ours = ourAddress(false, 3)

    const paths = signingPathsFor([scriptFor(ours.address)], index, MAINNET)
    expect(paths).toEqual([ours.path])
  })

  it('finds-nothing-for-a-foreign-input', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 20 })

    expect(signingPathsFor([scriptFor(STRANGER)], index, MAINNET)).toEqual([])
    // An input whose script the PSBT did not carry cannot be attributed either.
    expect(signingPathsFor([undefined], index, MAINNET)).toEqual([])
    // Nor can a script with no address form.
    expect(signingPathsFor([Uint8Array.from([0x6a, 0x02, 0xde, 0xad])], index, MAINNET)).toEqual([])
  })

  it('deduplicates-paths-across-inputs', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 20 })
    const ours = ourAddress(false, 0)
    const script = scriptFor(ours.address)

    // Three inputs from the same address need the key derived once.
    expect(signingPathsFor([script, script, script], index, MAINNET)).toEqual([ours.path])
  })

  // The index is network-specific. Building it for one network and querying an
  // address from another must not match, because the two encode differently and
  // a cross-network match would mean signing against the wrong chain.
  it('is-scoped-to-one-network', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const mainnetIndex = ownedIndex(seed, MAINNET, { gapLimit: 10 })
    const signetIndex = ownedIndex(seed, SIGNET, { gapLimit: 10 })

    const mainnetAddress = [...mainnetIndex.keys()][0]
    if (mainnetAddress === undefined) throw new Error('empty index')

    expect(mainnetAddress.startsWith('bc1')).toBe(true)
    expect(signetIndex.has(mainnetAddress)).toBe(false)

    // No address appears in both indexes. Only the bech32 types carry an
    // obvious prefix (tb1 against bc1); legacy and nested segwit differ by
    // version byte and render as m/n and 2, so prefix matching is the wrong
    // check here. Disjointness is the property that actually matters.
    for (const address of signetIndex.keys()) expect(mainnetIndex.has(address)).toBe(false)
    for (const address of mainnetIndex.keys()) expect(signetIndex.has(address)).toBe(false)
  })

  it('covers-every-script-type-and-both-branches', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const gapLimit = 5
    const index = ownedIndex(seed, MAINNET, { gapLimit })

    // Four script types, two branches.
    expect(index.size).toBe(4 * 2 * gapLimit)
    const kinds = new Set([...index.values()].map((o) => o.scriptType))
    expect(kinds).toEqual(new Set(['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh']))
    expect(new Set([...index.values()].map((o) => o.change))).toEqual(new Set([true, false]))
  })

  /*
   * INV-PSBT-26. Given the scripts a transaction holds, the index derives only
   * the single-key types they can be, and every one of those scripts gets the
   * answer the whole index gives. Review and signing each derived all four
   * types, about a second and a half of CPU on a desktop, for lookups only one
   * type could answer.
   */
  it('derives-only-the-types-a-transaction-can-ask-about', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const gapLimit = 5
    const full = ownedIndex(seed, MAINNET, { gapLimit })
    const ours = (scriptType: string, change: boolean, at: number): Uint8Array => {
      const entry = [...full.values()].find(
        (o) => o.scriptType === scriptType && o.change === change && o.index === at
      )
      if (entry === undefined) throw new Error(`no ${scriptType} address`)
      return scriptFor(entry.address)
    }
    const wsh = scriptFor('bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3')
    const opReturn = btc.Script.encode(['RETURN', new Uint8Array([1, 2, 3])])

    const cases: [readonly (Uint8Array | undefined)[], number][] = [
      // A spend from one type, its change, and a stranger of the same type.
      [[ours('p2wpkh', false, 0), scriptFor(STRANGER), ours('p2wpkh', true, 2)], 1],
      // Taproot change, a legacy stranger, and scripts no single key pays to.
      [
        [
          ours('p2tr', true, 3),
          scriptFor('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'),
          wsh,
          opReturn,
          undefined,
        ],
        2,
      ],
      // One of every type: the whole index.
      [
        [
          ours('p2pkh', false, 1),
          ours('p2sh-p2wpkh', true, 4),
          ours('p2wpkh', false, 0),
          ours('p2tr', false, 2),
        ],
        4,
      ],
      // Nothing a single key pays to: nothing derived.
      [[wsh, opReturn], 0],
    ]
    for (const [scripts, types] of cases) {
      const asked = ownedIndex(seed, MAINNET, { gapLimit, scripts })
      expect(asked.size).toBe(types * 2 * gapLimit)
      for (const script of scripts) {
        const address = script === undefined ? undefined : addressFromScript(script, MAINNET)
        if (address === undefined) continue
        expect(asked.get(address)).toEqual(full.get(address))
      }
    }
    const everyType = cases[2]?.[0]
    if (everyType === undefined) throw new Error('no case')
    expect(ownedIndex(seed, MAINNET, { gapLimit, scripts: everyType })).toEqual(full)
  })

  // The gap limit is a real bound, and being wrong beyond it must be safe:
  // an unrecognised change address is a payment, never a verified change label.
  it('treats-change-beyond-the-gap-limit-as-a-payment', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const index = ownedIndex(seed, MAINNET, { gapLimit: 5 })
    const isChange = changeLookup(index)

    const near = ourAddress(true, 2)
    const far = ourAddress(true, 50)

    expect(isChange(near.address)).toBe(near.path)
    // Genuinely ours, but past the limit, so reported as a payment.
    expect(isChange(far.address)).toBeUndefined()
  })

  it('maps-scripts-back-to-addresses-consistently', () => {
    const ours = ourAddress(false, 0)
    expect(addressFromScript(scriptFor(ours.address), MAINNET)).toBe(ours.address)
  })

  /**
   * The fixture guard.
   *
   * STRANGER must not belong to the wallet under test, and this asserts it
   * rather than trusting that whoever picked the constant checked.
   *
   * This exists because the original constant, bc1qcr8te4kr609..., IS the BIP-84
   * vector address for this exact mnemonic. It is the obvious address to reach
   * for when you want "a bitcoin address" in a test, and it is the worst
   * possible choice here. Every test that meant "paying someone else" was
   * actually describing a self-send, and the change-substitution test, which is
   * the single most important test in the PSBT suite, was passing for a reason
   * that had nothing to do with what it claimed to check.
   *
   * A wide gap limit is used deliberately: a foreign address must be foreign at
   * every index, not merely outside the window the other tests happen to use.
   */
  // The wide gap limit derives thousands of addresses on purpose, so this asks
  // for more than the suite's fifteen seconds rather than timing out under load.
  it('uses-a-stranger-address-that-is-genuinely-not-ours', { timeout: 90_000 }, () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const wide = ownedIndex(seed, MAINNET, { gapLimit: 500 })
    expect(wide.has(STRANGER)).toBe(false)
    expect(changeLookup(wide)(STRANGER)).toBeUndefined()
    expect(signingPathsFor([scriptFor(STRANGER)], wide, MAINNET)).toEqual([])
    // Four script types across receive and change at 500 indices is four
    // thousand derivations, each a BIP-32 step and a hash. That is slow on
    // purpose, and slower still when the rest of the suite is competing for
    // cores, so the budget is stated rather than left at the default.
  })

  // --- Registered quorums -------------------------------------------------

  /** The multisig account xpub for a mnemonic, on MAINNET. */
  function msXpub(mnemonic: string): string {
    using seed = mnemonicToSeed(mnemonic, '')
    return deriveAccountXpub(seed, MAINNET, multisigAccountPath(MAINNET)).xpub
  }

  const COSIGNER_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
  const COSIGNER_C =
    'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'

  function quorum(): string {
    const keys = [msXpub(MNEMONIC), msXpub(COSIGNER_B), msXpub(COSIGNER_C)]
    return withChecksum(`wsh(sortedmulti(2,${keys.map((k) => `${k}/<0;1>/*`).join(',')}))`)
  }

  /**
   * INV-PSBT-16. Without this the device shows a multisig wallet's own change
   * as a payment to a stranger, on every transaction that wallet builds. That
   * is the safe direction to be wrong in and it is still wrong: it trains a
   * user to dismiss the warning that matters.
   */
  it('recognises-change-from-a-registered-quorum', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const descriptor = quorum()

    const without = ownedIndex(seed, MAINNET, { gapLimit: 5 })
    const with_ = ownedIndex(seed, MAINNET, { gapLimit: 5, registrations: [descriptor] })

    const parsed = parseDescriptor(descriptor)
    const change = deriveMultisigAddresses(parsed, {
      network: MAINNET,
      change: true,
      start: 0,
      count: 1,
    })[0]
    if (change === undefined) throw new Error('no change address')

    expect(without.has(change.address)).toBe(false)
    expect(changeLookup(without)(change.address)).toBeUndefined()

    expect(with_.has(change.address)).toBe(true)
    // The path recorded is the one THIS device signs with, not the
    // descriptor's: every cosigner reaches the same address differently.
    expect(changeLookup(with_)(change.address)).toBe("m/48'/0'/0'/2'/1/0")
  })

  it('signs-a-multisig-input-with-our-own-derivation', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const descriptor = quorum()
    const index = ownedIndex(seed, MAINNET, { gapLimit: 5, registrations: [descriptor] })

    const receive = deriveMultisigAddresses(parseDescriptor(descriptor), {
      network: MAINNET,
      start: 0,
      count: 1,
    })[0]
    if (receive === undefined) throw new Error('no receive address')

    expect(signingPathsFor([scriptFor(receive.address)], index, MAINNET)).toEqual([
      "m/48'/0'/0'/2'/0/0",
    ])
  })

  // A receive address of the quorum is a self-send, not change, exactly as for
  // a single-signature wallet.
  it('does-not-call-a-multisig-receive-address-change', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const descriptor = quorum()
    const index = ownedIndex(seed, MAINNET, { gapLimit: 5, registrations: [descriptor] })

    const receive = deriveMultisigAddresses(parseDescriptor(descriptor), {
      network: MAINNET,
      start: 0,
      count: 1,
    })[0]
    if (receive === undefined) throw new Error('no receive address')

    expect(index.get(receive.address)?.change).toBe(false)
    expect(changeLookup(index)(receive.address)).toBeUndefined()
  })

  /**
   * A registration this device is not in contributes nothing.
   *
   * It cannot arrive through `multisig.register`, which refuses one. It could
   * arrive from a store written by another device, and the safe reading is to
   * ignore it rather than to derive addresses nobody here can sign for and
   * label them change.
   */
  it('ignores-a-registration-this-device-is-not-in', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const strangers = [msXpub(COSIGNER_B), msXpub(COSIGNER_C)]
    const foreign = withChecksum(
      `wsh(sortedmulti(2,${strangers.map((k) => `${k}/<0;1>/*`).join(',')}))`
    )

    const base = ownedIndex(seed, MAINNET, { gapLimit: 5 })
    const withForeign = ownedIndex(seed, MAINNET, {
      gapLimit: 5,
      registrations: [foreign],
    })
    expect(withForeign.size).toBe(base.size)
  })

  /**
   * INV-PSBT-27. A transaction holding no output of a quorum's form cannot
   * ask about that quorum's addresses, so they are not derived. Before, a
   * P2WPKH spend on a device with a P2WSH quorum registered derived the
   * quorum's two hundred addresses, three keys each, for lookups none of them
   * could answer. A registration that fails at its first address is still
   * counted as unreadable either way, because the review screen says how many
   * it could not read.
   */
  it('derives-only-the-quorums-a-transaction-can-ask-about', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const gapLimit = 5
    const keys = [msXpub(MNEMONIC), msXpub(COSIGNER_B), msXpub(COSIGNER_C)]
    const ranged = keys.map((k) => `${k}/<0;1>/*`).join(',')
    const wsh = quorum()
    const tr = withChecksum(
      `tr(50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0,sortedmulti_a(2,${ranged}))`
    )
    const registrations = [wsh, tr]
    const full = buildOwnedIndex(seed, MAINNET, { gapLimit, registrations }).index
    const of = (index: Map<string, OwnedAddress>, descriptor: string): OwnedAddress[] =>
      [...index.values()].filter((o) => o.descriptor === descriptor)
    expect(of(full, wsh)).toHaveLength(2 * gapLimit)
    expect(of(full, tr)).toHaveLength(2 * gapLimit)

    const single = (scriptType: string): Uint8Array => {
      const entry = [...full.values()].find((o) => o.scriptType === scriptType)
      if (entry === undefined) throw new Error(`no ${scriptType} address`)
      return scriptFor(entry.address)
    }
    const [wshAddress] = deriveQuorumAddresses(parseDescriptor(wsh), {
      network: MAINNET,
      change: true,
      start: 0,
      count: 1,
    })
    if (wshAddress === undefined) throw new Error('no quorum address')
    const strangerWsh = scriptFor('bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3')

    const cases: [readonly Uint8Array[], readonly string[]][] = [
      // A single-key spend: neither quorum can be asked about.
      [[single('p2wpkh'), scriptFor(STRANGER)], []],
      // The quorum's own change, or any P2WSH output: the P2WSH quorum only.
      [[single('p2wpkh'), scriptFor(wshAddress.address)], [wsh]],
      [[strangerWsh], [wsh]],
      // A taproot output, whoever holds it: the taproot quorum only.
      [[single('p2tr')], [tr]],
    ]
    for (const [scripts, derived] of cases) {
      const { index, unreadable } = buildOwnedIndex(seed, MAINNET, {
        gapLimit,
        registrations,
        scripts,
      })
      expect(unreadable).toBe(0)
      for (const descriptor of registrations) {
        expect(of(index, descriptor)).toEqual(
          derived.includes(descriptor) ? of(full, descriptor) : []
        )
      }
    }

    const broken = [
      // A hardened step after an xpub, and one key listed twice (INV-MULTI-17).
      withChecksum(`wsh(sortedmulti(2,${keys[0] ?? ''}/<0;1>/*,${keys[1] ?? ''}/1h/<0;1>/*))`),
      withChecksum(`wsh(sortedmulti(2,${keys[0] ?? ''}/<0;1>/*,${ranged}))`),
    ]
    for (const scripts of [[single('p2wpkh')], [strangerWsh]]) {
      expect(
        buildOwnedIndex(seed, MAINNET, { gapLimit, registrations: broken, scripts }).unreadable
      ).toBe(2)
    }
  })

  /**
   * INV-PSBT-30. The session's cache of derived address lists changes no
   * answer. Its keys are public data, an account's extended public key or a
   * quorum's descriptor with the network, branch and count, so a list cannot
   * reach a wallet, network, account or gap limit it was not derived for. Two
   * wallets in one quorum share that quorum's list, and each records its own
   * path.
   */
  it('builds-the-same-index-with-the-session-cache', () => {
    const cache = new DerivedAddresses()
    const descriptor = quorum()
    const builds: [
      string,
      Parameters<typeof buildOwnedIndex>[1],
      Parameters<typeof buildOwnedIndex>[2],
    ][] = [
      [MNEMONIC, MAINNET, { gapLimit: 5, registrations: [descriptor] }],
      [COSIGNER_B, MAINNET, { gapLimit: 5, registrations: [descriptor] }],
      [MNEMONIC, SIGNET, { gapLimit: 5, registrations: [descriptor] }],
      [MNEMONIC, MAINNET, { gapLimit: 7, registrations: [descriptor] }],
      [MNEMONIC, MAINNET, { gapLimit: 5, account: 1, registrations: [descriptor] }],
      [MNEMONIC, MAINNET, { gapLimit: 5, registrations: [] }],
      [MNEMONIC, MAINNET, { gapLimit: 5, registrations: ['wsh(sortedmulti(2,#bad', descriptor] }],
    ]
    // Each build twice, in two orders, so a list is read back by every other.
    for (const [mnemonic, network, options] of [...builds, ...builds.reverse()]) {
      using seed = mnemonicToSeed(mnemonic, '')
      const fresh = buildOwnedIndex(seed, network, options)
      expect(buildOwnedIndex(seed, network, { ...options, cache })).toEqual(fresh)
    }
    expect(cache.size).toBeGreaterThan(0)
  })

  /**
   * INV-PSBT-30. A repeat build derives no address and no branch: its only
   * child steps are the account keys, three hardened steps for each of the
   * four single-key accounts and four for the multisig account that finds
   * this device's key in the quorum. Signing after a review of a 2-of-3
   * spend took about a second of desktop CPU and takes about 10 ms.
   */
  it('derives-no-address-again-on-a-repeat-build', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const registrations = [quorum()]
    const steps = (run: () => unknown): number => {
      const spy = vi.spyOn(HDKey.prototype, 'deriveChild')
      try {
        run()
        return spy.mock.calls.length
      } finally {
        spy.mockRestore()
      }
    }
    const cache = new DerivedAddresses()
    const first = steps(() =>
      buildOwnedIndex(seed, MAINNET, { gapLimit: 20, registrations, cache })
    )
    const repeat = steps(() =>
      buildOwnedIndex(seed, MAINNET, { gapLimit: 20, registrations, cache })
    )
    expect(repeat).toBe(4 * 3 + 4)
    expect(first).toBeGreaterThan(repeat + 4 * 2 * 20)
  })

  // A descriptor that no longer parses must not stop the device reviewing a
  // transaction at all. Refusing everything would be a worse failure.
  it('skips-an-unreadable-registration-rather-than-throwing', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const base = ownedIndex(seed, MAINNET, { gapLimit: 5 })
    const withJunk = ownedIndex(seed, MAINNET, {
      gapLimit: 5,
      registrations: ['not a descriptor at all', 'wsh(sortedmulti(2,#bad'],
    })
    expect(withJunk.size).toBe(base.size)
  })
})
