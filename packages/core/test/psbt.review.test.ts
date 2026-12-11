/**
 * Tests for core.psbt.review.
 *
 * These build real transactions rather than asserting on fixtures, because the
 * properties under test are relationships (fee equals in minus out, change is
 * what re-derives) and a fixture would only prove the relationship held once.
 *
 * The change-substitution test is the one that matters. It is the attack this
 * module exists to stop, and it is written as the attack rather than as a
 * happy-path assertion.
 */

import { describe, expect, it } from 'vitest'
import * as btc from '@scure/btc-signer'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { mnemonicToSeed } from '../src/bip39/mnemonic.js'
import { rootFromSeed } from '../src/derive/hd.js'
import { MAINNET } from '../src/network/networks.js'
import { deriveAddresses } from '../src/address/address.js'
import {
  PsbtError,
  SIGHASH_ALL,
  SIGHASH_NONE,
  SIGHASH_SINGLE,
  SIGHASH_ANYONECANPAY,
  describeSighash,
  formatBtc,
  isDefinedSighash,
  reviewTransaction,
} from '../src/psbt/review.js'
import { fundedBy } from './fixtures/funding.js'
import { parsePsbt } from '../src/psbt/parse.js'
import { signTransaction, signVerdict } from '../src/psbt/sign.js'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const FAKE_TXID = 'a'.repeat(64)

/** Our own addresses, derived the same way the device would. */
function ourAddresses(): {
  receive: string[]
  change: string[]
  changePathOf: (a: string) => string | undefined
} {
  using seed = mnemonicToSeed(MNEMONIC, '')
  const root = rootFromSeed(seed, MAINNET)
  const account = root.derive("m/84'/0'/0'")
  const receive = deriveAddresses(account, {
    scriptType: 'p2wpkh',
    network: MAINNET,
    change: false,
    start: 0,
    count: 5,
  })
  const change = deriveAddresses(account, {
    scriptType: 'p2wpkh',
    network: MAINNET,
    change: true,
    start: 0,
    count: 5,
  })
  root.wipePrivateData()

  const changeMap = new Map(change.map((c) => [c.address, `m/84'/0'/0'/${c.path}`]))
  return {
    receive: receive.map((r) => r.address),
    change: change.map((c) => c.address),
    changePathOf: (address: string) => changeMap.get(address),
  }
}

interface BuildOptions {
  readonly inputAmount?: bigint
  readonly outputs: { address: string; amount: bigint }[]
  readonly sighashType?: number
  readonly sequence?: number
  readonly locktime?: number
  readonly version?: number
}

function build(options: BuildOptions): btc.Transaction {
  const tx = new btc.Transaction({
    allowUnknownOutputs: true,
    ...(options.locktime === undefined ? {} : { lockTime: options.locktime }),
    ...(options.version === undefined ? {} : { version: options.version }),
  })
  const { receive } = ourAddresses()
  const fundingScript = btc.OutScript.encode(
    btc
      .Address({
        bech32: MAINNET.bech32,
        pubKeyHash: MAINNET.pubKeyHash,
        scriptHash: MAINNET.scriptHash,
        wif: MAINNET.wif,
      })
      .decode(receive[0] ?? '')
  )

  tx.addInput({
    ...fundedBy(fundingScript, options.inputAmount ?? 100_000n),
    ...(options.sighashType === undefined ? {} : { sighashType: options.sighashType }),
    ...(options.sequence === undefined ? {} : { sequence: options.sequence }),
  })

  for (const output of options.outputs) tx.addOutputAddress(output.address, output.amount, MAINNET)
  return tx
}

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

describe('core.psbt.review', () => {
  /**
   * INV-PSBT-22. Every output carries its script in full, so one with no
   * address form can be shown by what it pays to (SP-REV-5).
   */
  it('carries-the-script-of-every-output', () => {
    const opReturn = '6a0b68656c6c6f20776f726c64'
    // OP_TRUE: spendable by anyone, and no address form. btc-signer will not
    // build a bare public key output at all ("non-wrapped pk").
    const anyone = '51'
    const future = '5210751e76e8199196d454941c45d1b3a323'
    const tx = build({ inputAmount: 100_000n, outputs: [{ address: STRANGER, amount: 50_000n }] })
    tx.addOutput({ script: hexToBytes(opReturn), amount: 0n })
    tx.addOutput({ script: hexToBytes(anyone), amount: 20_000n })
    tx.addOutput({ script: hexToBytes(future), amount: 10_000n })
    const { changePathOf } = ourAddresses()

    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    const shown = review.outputs.map((o) => [o.address, o.script, o.amountSats])
    expect(shown).toEqual([
      [STRANGER, '0014751e76e8199196d454941c45d1b3a323f1433bd6', 50_000n],
      [undefined, opReturn, 0n],
      [undefined, anyone, 20_000n],
      ['bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs', future, 10_000n],
    ])
    expect(review.outputs.every((o) => o.kind === 'payment')).toBe(true)
  })

  // INV-PSBT-2: THE attack this module exists to stop.
  it('labels-change-only-when-it-re-derives', () => {
    const { change, changePathOf } = ourAddresses()
    const ourChange = change[0]
    if (ourChange === undefined) throw new Error('no change address')

    const tx = build({
      inputAmount: 100_000n,
      outputs: [
        { address: STRANGER, amount: 60_000n },
        { address: ourChange, amount: 35_000n },
      ],
    })

    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })

    // Ours re-derives, so it is change and the path is shown.
    const changeOut = review.outputs.find((o) => o.address === ourChange)
    expect(changeOut?.kind).toBe('change')
    expect(changeOut?.changePath).toContain("84'/0'/0'/1/0")

    // The stranger's does not, so it is a payment.
    expect(review.outputs.find((o) => o.address === STRANGER)?.kind).toBe('payment')
  })

  // The substitution, written as the attack. An attacker swaps their own
  // address into the change position; only re-derivation catches it.
  it('refuses-to-call-an-attackers-address-change', () => {
    const { changePathOf } = ourAddresses()
    const tx = build({
      inputAmount: 100_000n,
      outputs: [
        { address: STRANGER, amount: 60_000n },
        // Positioned exactly where change would sit, and it is not ours.
        { address: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', amount: 35_000n },
      ],
    })

    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    // BOTH outputs are payments. Nothing about position or shape earns the
    // change label.
    expect(review.outputs.every((o) => o.kind === 'payment')).toBe(true)
    expect(review.outputs.filter((o) => o.changePath !== undefined)).toHaveLength(0)
  })

  // INV-PSBT-3: sighash policy.
  it('refuses-sighash-flags-that-do-not-commit-to-outputs', () => {
    const { changePathOf } = ourAddresses()

    for (const flag of [
      SIGHASH_NONE,
      SIGHASH_SINGLE,
      SIGHASH_ALL | SIGHASH_ANYONECANPAY,
      SIGHASH_NONE | SIGHASH_ANYONECANPAY,
    ]) {
      const tx = build({ outputs: [{ address: STRANGER, amount: 90_000n }], sighashType: flag })
      const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
      expect(review.signable, `flag 0x${flag.toString(16)}`).toBe(false)
      expect(review.warnings.some((w) => w.kind === 'sighash' && w.blocking)).toBe(true)
    }
  })

  it('accepts-sighash-all', () => {
    const { changePathOf } = ourAddresses()
    const tx = build({
      outputs: [{ address: STRANGER, amount: 90_000n }],
      sighashType: SIGHASH_ALL,
    })
    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    expect(review.sighash.acceptable).toBe(true)
    expect(review.signable).toBe(true)
  })

  /**
   * INV-PSBT-23. With no sighash stated, the name is the flag the input is
   * signed with. A p2wpkh input signs SIGHASH_ALL, byte 0x01; the review called
   * it SIGHASH_DEFAULT, which is taproot's and nothing else's. The taproot half
   * is asserted in psbt.sign.taproot.test.ts, which signs one.
   */
  it('names-the-flag-an-unstated-sighash-signs-with', () => {
    const { changePathOf } = ourAddresses()
    const segwit = build({ outputs: [{ address: STRANGER, amount: 90_000n }] })
    expect(segwit.getInput(0).sighashType).toBeUndefined()
    const review = reviewTransaction(segwit, { network: MAINNET, isChange: changePathOf })
    expect(review.sighash.name).toBe('SIGHASH_ALL')
    expect(review.sighash.type).toBe(SIGHASH_ALL)
    expect(review.sighash.meaning).toContain('every input and every output')
    expect(review.sighash.acceptable).toBe(true)

    // A taproot input beside it: each is signed with its own default, and the
    // name says both rather than picking one.
    // OP_1 and an x-only key. The generator's x coordinate, because the
    // library classifies a script as taproot only when the key is on the curve.
    const tapScript = hexToBytes(
      '512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
    )
    segwit.addInput({
      txid: hexToBytes('b'.repeat(64)),
      index: 0,
      witnessUtxo: { script: tapScript, amount: 10_000n },
    })
    const mixed = reviewTransaction(segwit, { network: MAINNET, isChange: changePathOf })
    expect(mixed.sighash.name).toBe('SIGHASH_ALL, DEFAULT on taproot inputs')
    expect(mixed.sighash.acceptable).toBe(true)
  })

  // The flag is explained in words, not as a hex constant, because a constant
  // tells a user nothing about what an attacker could still change.
  it('describes-sighash-in-plain-language', () => {
    expect(describeSighash(SIGHASH_ALL).meaning).toContain('every input and every output')
    expect(describeSighash(SIGHASH_NONE).meaning).toContain('does NOT commit to the outputs')
    expect(describeSighash(SIGHASH_SINGLE).meaning).toContain('only ONE output')
    /*
     * 0x81, asserted on BOTH halves of the sentence.
     *
     * This line used to check only the appended clause, so it passed while the
     * first half read "This signature uses a sighash flag nullroute does not
     * recognise" and the name came back as the hex "0x81 | ANYONECANPAY". The
     * two exits for SIGHASH_ALL match the whole byte and 0x81 is not it, and
     * nothing downstream had a branch for the base. A test that reads one
     * clause of a two-clause sentence is a test that passes on the broken one.
     */
    const anyone = describeSighash(SIGHASH_ALL | SIGHASH_ANYONECANPAY)
    expect(anyone.name).toBe('SIGHASH_ALL | ANYONECANPAY')
    expect(anyone.meaning).toContain('commits to every output')
    expect(anyone.meaning).toContain('other inputs can be added')
    expect(anyone.meaning).not.toContain('does not recognise')
    // Still refused, which is INV-PSBT-3. Naming it correctly is not accepting it.
    expect(anyone.acceptable).toBe(false)
    // The two that were already right, so a regression on either is visible here.
    expect(describeSighash(SIGHASH_NONE | SIGHASH_ANYONECANPAY).name).toBe(
      'SIGHASH_NONE | ANYONECANPAY'
    )
    expect(describeSighash(SIGHASH_SINGLE | SIGHASH_ANYONECANPAY).name).toBe(
      'SIGHASH_SINGLE | ANYONECANPAY'
    )
    // A byte this device genuinely does not know still says so rather than
    // being given a name it does not have.
    expect(describeSighash(0x40).name).toBe('0x40')
    expect(describeSighash(0x40).meaning).toContain('not a sighash type Bitcoin defines')
    // Taproot's default is encoded as absent and commits to everything.
    expect(describeSighash(undefined).acceptable).toBe(true)
  })

  /**
   * INV-PSBT-3, whichever input states its sighash first. Compared by the
   * stated value, an input stating none followed by one stating NONE was not
   * a mixed set and the transaction was described as SIGHASH_NONE, while the
   * same two in the other order were. Stating none and stating ALL are one
   * intent, and are not a mixed set in either order.
   */
  it('detects-a-mixed-sighash-set-in-any-input-order', () => {
    const reviewed = (first: number | undefined, second: number | undefined) => {
      const tx = build({
        outputs: [{ address: STRANGER, amount: 140_000n }],
        ...(first === undefined ? {} : { sighashType: first }),
      })
      const script = tx.getInput(0).witnessUtxo?.script
      if (script === undefined) throw new Error('no script')
      tx.addInput({
        ...fundedBy(script, 50_000n, 5),
        ...(second === undefined ? {} : { sighashType: second }),
      })
      return reviewTransaction(tx, { network: MAINNET, isChange: () => undefined })
    }
    const mixed = /do not all use the same sighash flag/
    for (const [first, second] of [
      [undefined, SIGHASH_NONE],
      [SIGHASH_NONE, undefined],
      [SIGHASH_ALL, SIGHASH_SINGLE],
      [SIGHASH_ALL | SIGHASH_ANYONECANPAY, SIGHASH_ALL],
    ] as const) {
      const sighash = reviewed(first, second).warnings.filter((w) => w.kind === 'sighash')
      expect(sighash.map((w) => w.message)).toEqual([expect.stringMatching(mixed)])
      expect(sighash[0]?.blocking).toBe(true)
    }
    for (const [first, second] of [
      [undefined, SIGHASH_ALL],
      [SIGHASH_ALL, undefined],
      [SIGHASH_ALL, SIGHASH_ALL],
    ] as const) {
      const review = reviewed(first, second)
      expect(review.warnings.filter((w) => w.kind === 'sighash')).toEqual([])
      expect(review.sighash.acceptable).toBe(true)
    }
  })

  /**
   * INV-PSBT-31. The sighash named is the one the inputs this device signs
   * ask for. Another wallet's input asking for NONE, first or not, was named
   * as the transaction's, and the override then approved NONE, which the
   * signer refused for this device's input stating none. A mixed set among
   * this device's own inputs, or SINGLE with no output at its index, is
   * refused outright: an override for either ended in the signer's refusal.
   */
  it('names-the-sighash-of-the-inputs-it-signs', () => {
    // Input 0 and input 1, each stating its type or not, with `outputs`
    // payments.
    const pair = (
      first: number | undefined,
      second: number | undefined,
      outputs = 1
    ): btc.Transaction => {
      const tx = build({
        outputs: Array.from({ length: outputs }, () => ({
          address: STRANGER,
          amount: 140_000n / BigInt(outputs),
        })),
        ...(first === undefined ? {} : { sighashType: first }),
      })
      const script = tx.getInput(0).witnessUtxo?.script
      if (script === undefined) throw new Error('no script')
      tx.addInput({
        ...fundedBy(script, 50_000n, 5),
        ...(second === undefined ? {} : { sighashType: second }),
      })
      return tx
    }
    const reviewed = (tx: btc.Transaction, signs?: number[]) => {
      const review = reviewTransaction(tx, {
        network: MAINNET,
        isChange: () => undefined,
        ...(signs === undefined ? {} : { signs }),
      })
      const sighash = review.warnings.filter((w) => w.kind === 'sighash')
      return { review, sighash, verdict: signVerdict(review, signs?.length ?? 2) }
    }

    // Another wallet's input differs, in either position: this device's
    // signature is named, and the override lifts the mixed set.
    for (const [tx, signs] of [
      [pair(SIGHASH_NONE, undefined), [1]],
      [pair(undefined, SIGHASH_NONE), [0]],
      [pair(0x41, SIGHASH_ALL), [1]],
    ] as const) {
      const { review, sighash, verdict } = reviewed(tx, [...signs])
      expect(review.sighash.name).toBe('SIGHASH_ALL')
      expect(review.sighash.acceptable).toBe(true)
      expect(sighash).toEqual([
        {
          kind: 'sighash',
          message: expect.stringMatching(
            /^The inputs of this transaction do not all use the same sighash flag\. Yours ask for SIGHASH_ALL, .*override/
          ),
          blocking: true,
        },
      ])
      expect(verdict).toBe('block-until-override')
    }

    // This device's own inputs differ: refused, override or not. So when no
    // input is named, as every input is then this device's.
    for (const signs of [[0, 1], undefined]) {
      const { sighash, verdict } = reviewed(pair(SIGHASH_NONE, undefined), signs)
      expect(sighash).toHaveLength(1)
      expect(sighash[0]?.message).toMatch(/^The inputs this device would sign do not all use/)
      expect(sighash[0]?.final).toBe(true)
      expect(verdict).toBe('refuse')
    }

    // SINGLE on an input with no output at its index, alone: the warning
    // that an override lifts SINGLE would be false beside it.
    for (const single of [SIGHASH_SINGLE, SIGHASH_SINGLE | SIGHASH_ANYONECANPAY]) {
      const { review, sighash, verdict } = reviewed(pair(SIGHASH_ALL, single), [1])
      expect(review.sighash.type).toBe(single)
      expect(sighash.map((w) => [w.message, w.final])).toEqual([
        [
          expect.stringMatching(
            /^Input 1 asks for SIGHASH_SINGLE.*, which commits to the output at its own index, and this transaction has no output 1\. .*no override changes that\.$/
          ),
          true,
        ],
      ])
      expect(verdict).toBe('refuse')
      // With its output there, SINGLE is only blocked, as INV-PSBT-3 says.
      const covered = reviewed(pair(SIGHASH_ALL, single, 2), [1])
      expect(covered.sighash.map((w) => w.final)).toEqual([undefined, undefined])
      expect(covered.verdict).toBe('block-until-override')
    }
  })

  /**
   * INV-PSBT-29. A sighash value Bitcoin does not define is named as itself,
   * and described for what a signature with it would be: rejected on taproot
   * and non-standard elsewhere, or, over one byte, no signature at all. The
   * base was read from the low five bits, so 0x41, Bitcoin Cash's FORKID bit
   * on ALL, was named SIGHASH_ALL and described as committing to every
   * output while the same warning said the device refused it. Then it was
   * said that no valid signature could be made with any of them, which is
   * true only of taproot and of values over a byte.
   */
  it('names-a-sighash-type-bitcoin-does-not-define-as-itself', () => {
    for (const value of [0x41, 0xc1, 0x04, 0x80, 0x84, 0x101, 0x181, 0xffffffff]) {
      const described = describeSighash(value)
      expect(isDefinedSighash(value)).toBe(false)
      expect(described.name).toBe(`0x${value.toString(16)}`)
      expect(described.meaning).toMatch(
        value > 0xff
          ? /^This is not a sighash type Bitcoin defines, and it does not fit in the one byte a signature has for its type, so no valid signature can use it\.$/
          : /^This is not a sighash type Bitcoin defines\. Taproot rejects a signature that uses it, and on older scripts such a signature is non-standard: Bitcoin Core will not relay the transaction\.$/
      )
      expect(described.acceptable).toBe(false)
    }
    // The seven BIP-143 and BIP-341 define, each still named for what it is.
    for (const [value, name] of [
      [0x00, 'SIGHASH_DEFAULT'],
      [0x01, 'SIGHASH_ALL'],
      [0x02, 'SIGHASH_NONE'],
      [0x03, 'SIGHASH_SINGLE'],
      [0x81, 'SIGHASH_ALL | ANYONECANPAY'],
      [0x82, 'SIGHASH_NONE | ANYONECANPAY'],
      [0x83, 'SIGHASH_SINGLE | ANYONECANPAY'],
    ] as const) {
      expect(isDefinedSighash(value)).toBe(true)
      expect(describeSighash(value).name).toBe(name)
    }
    // Reviewed, the warning no longer contradicts itself.
    const forkid = reviewTransaction(
      build({ outputs: [{ address: STRANGER, amount: 90_000n }], sighashType: 0x41 }),
      { network: MAINNET, isChange: () => undefined }
    )
    const warning = forkid.warnings.find((w) => w.kind === 'sighash')
    expect(warning?.message).toMatch(/^0x41\. This is not a sighash type Bitcoin defines/)
    expect(warning?.blocking).toBe(true)
    // And it does not offer an override the signer would refuse: it was
    // worded as one any blocking warning has, and the verdict held it for
    // one, so the screen showed a tick that led only to a refusal.
    expect(warning?.message).toMatch(/nullroute does not sign it, and no override changes that\.$/)
    expect(warning?.final).toBe(true)
    expect(signVerdict(forkid, 1)).toBe('refuse')
    // A type Bitcoin does define keeps its override.
    const none = reviewTransaction(
      build({ outputs: [{ address: STRANGER, amount: 90_000n }], sighashType: SIGHASH_NONE }),
      { network: MAINNET, isChange: () => undefined }
    )
    expect(none.warnings.find((w) => w.kind === 'sighash')?.final).toBeUndefined()
    expect(signVerdict(none, 1)).toBe('block-until-override')
  })

  // INV-PSBT-4: the fee is derived, never taken from the PSBT.
  it('computes-the-fee-from-inputs-minus-outputs', () => {
    const { changePathOf } = ourAddresses()
    const tx = build({
      inputAmount: 100_000n,
      outputs: [{ address: STRANGER, amount: 90_000n }],
    })
    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })

    expect(review.fee.feeSats).toBe(10_000n)
    expect(review.fee.totalInSats).toBe(100_000n)
    expect(review.fee.totalOutSats).toBe(90_000n)
    expect(review.fee.satsPerVbyte).toBeGreaterThan(0)
    // 10,000 on a 90,000 spend is 11.1 percent, well past the threshold.
    expect(review.fee.percentOfSpend).toBeCloseTo(11.1, 1)
    expect(review.warnings.some((w) => w.kind === 'high-fee')).toBe(true)
  })

  it('refuses-a-transaction-that-spends-more-than-it-has', () => {
    const { changePathOf } = ourAddresses()
    const tx = build({
      inputAmount: 50_000n,
      outputs: [{ address: STRANGER, amount: 90_000n }],
    })
    expect(() => reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })).toThrow(
      PsbtError
    )
  })

  // A PSBT with no input amount cannot be reviewed. A wallet that guessed the
  // fee here could be made to pay any fee at all.
  it('refuses-a-psbt-with-no-input-amount', () => {
    const { changePathOf } = ourAddresses()
    const tx = new btc.Transaction({ allowUnknownInputs: true, allowUnknownOutputs: true })
    tx.addInput({ txid: hexToBytes(FAKE_TXID), index: 0 })
    tx.addOutputAddress(STRANGER, 1000n, MAINNET)
    expect(() => reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })).toThrow(
      /no amount/
    )
  })

  it('reports-replaceability-and-locktime', () => {
    const { changePathOf } = ourAddresses()

    const final = build({
      outputs: [{ address: STRANGER, amount: 90_000n }],
      sequence: 0xffffffff,
    })
    const finalReview = reviewTransaction(final, { network: MAINNET, isChange: changePathOf })
    expect(finalReview.replaceable).toBe(false)
    expect(finalReview.warnings.some((w) => w.kind === 'not-replaceable')).toBe(true)

    const rbf = build({
      outputs: [{ address: STRANGER, amount: 90_000n }],
      sequence: 0xfffffffd,
      locktime: 800_000,
    })
    const rbfReview = reviewTransaction(rbf, { network: MAINNET, isChange: changePathOf })
    expect(rbfReview.replaceable).toBe(true)
    // A locktime is surfaced in human terms rather than as a raw number.
    expect(rbfReview.warnings.find((w) => w.kind === 'locktime')?.message).toContain('block 800000')
  })

  /**
   * INV-PSBT-20. Consensus ignores nLockTime when every input's sequence is
   * 0xffffffff (Bitcoin Core's IsFinalTx), so "cannot confirm until" would be
   * false there. The same locktime with one non-final input is enforced and
   * says so, which is what makes the first half a statement about sequences
   * rather than about the number.
   */
  /**
   * INV-PSBT-21. The sequence values below are read the way BIP-68 defines
   * them, and the expected words follow from the BIP's own arithmetic: bit 31
   * disables, bit 22 selects 512 second units, the low 16 bits count.
   */
  it('reports-a-relative-lock-where-consensus-enforces-one', () => {
    const { changePathOf } = ourAddresses()
    const relative = (sequence: number, version = 2) =>
      reviewTransaction(
        build({ outputs: [{ address: STRANGER, amount: 90_000n }], sequence, version }),
        { network: MAINNET, isChange: changePathOf }
      ).warnings.find((w) => w.kind === 'relative-locktime')

    // 144 blocks, the common one-day CSV delay.
    const blocks = relative(144)
    expect(blocks?.blocking).toBe(false)
    expect(blocks?.message).toContain('input 0 144 blocks after the coin it spends confirmed')
    expect(relative(1)?.message).toContain('input 0 1 block after')

    // Type flag set: 0x00400000 | 169 is 169 * 512 = 86528 seconds, a day.
    expect(relative(0x00400000 | 169)?.message).toContain('86528 seconds (about 24.0 hours)')
    expect(relative(0x00400000 | 0xffff)?.message).toContain('33553920 seconds (about 388.4 days)')

    // Bits between 16 and 22, and above 22, carry no meaning and change nothing.
    expect(relative(0x00010000 | 144)?.message).toContain('144 blocks')

    // No lock: the disable flag (every BIP-125 and final value has it), a zero
    // count, and a version 1 transaction, which BIP-68 does not apply to.
    for (const sequence of [0xfffffffd, 0xfffffffe, 0xffffffff, 0x80000090, 0, 0x00400000]) {
      expect(relative(sequence)).toBeUndefined()
    }
    expect(relative(144, 1)).toBeUndefined()
    // Compared unsigned, as Core does. The library holds the field signed, so
    // 0xffffffff on the wire is -1 here, and that is above 2 to consensus.
    expect(relative(144, -1)?.message).toContain('144 blocks')

    // The same locks as data, which is what the conformance adapter reports
    // (SP-REV-15): the unit is named, and seconds are seconds, not 512s.
    const locks = (sequence: number, version = 2) =>
      reviewTransaction(
        build({ outputs: [{ address: STRANGER, amount: 90_000n }], sequence, version }),
        { network: MAINNET, isChange: changePathOf }
      ).relativeLocks
    expect(locks(144)).toEqual([{ input: 0, kind: 'blocks', value: 144 }])
    expect(locks(0x00400000 | 169)).toEqual([{ input: 0, kind: 'seconds', value: 86528 }])
    expect(locks(0x7fbf0000 | 1000)).toEqual([{ input: 0, kind: 'blocks', value: 1000 }])
    for (const sequence of [0xfffffffd, 0xffffffff, 0x80000090, 0, 0x00400000]) {
      expect(locks(sequence)).toEqual([])
    }
    expect(locks(144, 1)).toEqual([])
  })

  it('reports-a-locktime-that-final-inputs-leave-unenforced', () => {
    const { changePathOf } = ourAddresses()
    for (const locktime of [800_000, 1_767_225_600]) {
      const final = build({
        outputs: [{ address: STRANGER, amount: 90_000n }],
        sequence: 0xffffffff,
        locktime,
      })
      const finalReview = reviewTransaction(final, { network: MAINNET, isChange: changePathOf })
      expect(finalReview.locktime).toBe(locktime)
      expect(finalReview.warnings.some((w) => w.kind === 'locktime')).toBe(false)
      const ignored = finalReview.warnings.find((w) => w.kind === 'locktime-not-enforced')
      expect(ignored?.blocking).toBe(false)
      expect(ignored?.message).toMatch(/ignores it/)
      expect(ignored?.message).not.toMatch(/cannot confirm/)

      const enforced = build({
        outputs: [{ address: STRANGER, amount: 90_000n }],
        sequence: 0xfffffffe,
        locktime,
      })
      const enforcedReview = reviewTransaction(enforced, {
        network: MAINNET,
        isChange: changePathOf,
      })
      expect(enforcedReview.warnings.some((w) => w.kind === 'locktime-not-enforced')).toBe(false)
      expect(enforcedReview.warnings.find((w) => w.kind === 'locktime')?.message).toMatch(
        /cannot confirm until/
      )
    }

    // One final input beside one that is not: enforced, because consensus
    // needs only one non-final input to apply the locktime.
    const mixed = build({
      outputs: [{ address: STRANGER, amount: 90_000n }],
      sequence: 0xffffffff,
      locktime: 800_000,
    })
    mixed.addInput({
      ...fundedBy(mixed.getInput(0).witnessUtxo?.script ?? new Uint8Array(), 50_000n, 7),
      sequence: 0xfffffffe,
    })
    const mixedReview = reviewTransaction(mixed, { network: MAINNET, isChange: changePathOf })
    expect(mixedReview.warnings.find((w) => w.kind === 'locktime')?.message).toContain(
      'block 800000'
    )
  })

  /**
   * INV-PSBT-7. BIP-125 signals replaceability when ANY input does. Requiring
   * every input to called a mixed transaction not replaceable, and Core's
   * mempool treats it as replaceable.
   */
  it('counts-one-signalling-input-as-replaceable', () => {
    const { changePathOf } = ourAddresses()
    const tx = build({ outputs: [{ address: STRANGER, amount: 90_000n }], sequence: 0xffffffff })
    tx.addInput({
      ...fundedBy(tx.getInput(0).witnessUtxo?.script ?? new Uint8Array(), 50_000n, 7),
      sequence: 0xfffffffd,
    })
    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    expect(review.replaceable).toBe(true)
    expect(review.warnings.some((w) => w.kind === 'not-replaceable')).toBe(false)
  })

  // Amounts are bigint end to end. 21 million BTC exceeds what a double holds
  // exactly, and a fee is not a place to discover that.
  it('handles-amounts-without-floating-point', () => {
    expect(formatBtc(100_000_000n)).toBe('1.00000000')
    expect(formatBtc(1n)).toBe('0.00000001')
    expect(formatBtc(2_100_000_000_000_000n)).toBe('21000000.00000000')
    // A value beyond 2^53 satoshis still renders exactly.
    expect(formatBtc(9_007_199_254_740_993n)).toBe('90071992.54740993')
  })

  /**
   * Splice an unknown key-value pair into the first input's map.
   *
   * Done at the byte level because that is the only way such a pair reaches the
   * device: it arrives inside a file that some other software wrote. The signer
   * will not let one be attached through its own API, which is correct of it
   * and useless for this test.
   *
   * Type 0x60 is unassigned. Picking an arbitrary low number does not work:
   * 0x0f is `output_index` in PSBT v2, so the parser tries to decode it as one
   * and fails on the buffer rather than filing it under unknown.
   */
  function withUnknownInputField(tx: btc.Transaction, type = 0x60): btc.Transaction {
    const bytes = tx.toPSBT()
    let i = 5 // past the "psbt\xff" magic

    const readCompactSize = (): number => {
      const first = bytes[i]
      if (first === undefined) throw new Error('truncated PSBT in test fixture')
      if (first < 0xfd) {
        i += 1
        return first
      }
      if (first === 0xfd) {
        const lo = bytes[i + 1] ?? 0
        const hi = bytes[i + 2] ?? 0
        i += 3
        return lo | (hi << 8)
      }
      throw new Error('test fixture does not handle large varints')
    }

    // Walk the global map to its terminating zero. The next byte begins the
    // first input's map, which is where the pair goes.
    for (;;) {
      const keyLength = readCompactSize()
      if (keyLength === 0) break
      i += keyLength
      // Read into a variable first. `i += readCompactSize()` evaluates `i`
      // BEFORE the call advances it, so the reader's own advance past the
      // length prefix is discarded and the walk drifts one byte per entry.
      const valueLength = readCompactSize()
      i += valueLength
    }

    const spliced = [...bytes]
    spliced.splice(i, 0, 0x01, type, 0x02, 0xde, 0xad)
    // 'ignore', as parsePsbt passes: @scure/btc-signer 2.4 strips unknown
    // pairs by default, which would remove the one this just added.
    const parsed = btc.Transaction.fromPSBT(Uint8Array.from(spliced), { unknown: 'ignore' })

    // The fixture checks itself. Byte surgery that lands one position early
    // puts the pair in the global map instead, where it parses cleanly and is
    // invisible to the input, so the test under it would pass or fail for
    // reasons having nothing to do with the code being tested.
    const attached: unknown = parsed.getInput(0).unknown
    const count = Array.isArray(attached) ? attached.length : 0
    if (count !== 1) {
      throw new Error(
        `fixture did not attach an unknown field to input 0 (found ${String(count)}). ` +
          `The splice offset ${String(i)} is probably not the start of the input map.`
      )
    }
    return parsed
  }

  /**
   * INV-PSBT-15. A PSBT can carry key-value pairs this device does not model.
   *
   * BIP-174 requires them to be preserved rather than dropped, and they are.
   * The reason to say so on screen is not that they are dangerous: PSBT
   * metadata is not covered by the signature, so an unknown field cannot move
   * money. It is that the file was produced by something the device does not
   * fully understand, and a user comparing against their coordinator should
   * know the device is not showing them everything the file contains.
   */
  it('reports-fields-it-does-not-understand', () => {
    const { changePathOf } = ourAddresses()
    const tx = withUnknownInputField(build({ outputs: [{ address: STRANGER, amount: 90_000n }] }))

    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    const warning = review.warnings.find((w) => w.kind === 'unknown-fields')

    expect(warning).toBeDefined()
    expect(warning?.message).toContain('1 field')
    // Informative, never a refusal. Treating an unmodelled field as an attack
    // would make the device reject ordinary transactions from newer software.
    expect(warning?.blocking).toBe(false)
    expect(review.signable).toBe(true)
  })

  // The pair must survive the device, or nullroute would silently strip data
  // its coordinator put there and BIP-174 asks it to preserve.
  it('preserves-fields-it-does-not-understand', () => {
    const tx = withUnknownInputField(build({ outputs: [{ address: STRANGER, amount: 90_000n }] }))
    const roundTripped = parsePsbt(tx.toPSBT())
    const unknown: unknown = roundTripped.getInput(0).unknown
    expect(Array.isArray(unknown) ? unknown.length : 0).toBe(1)
  })

  /**
   * INV-PSBT-15. Through parsing AND signing, which is where it failed. The
   * test above round-trips with the library directly; the device parses with
   * parsePsbt and then the signer updates the input, and the unknown pair was
   * dropped at that update while the review said it would be passed through.
   */
  it('keeps-fields-it-does-not-understand-through-signing', () => {
    const { changePathOf } = ourAddresses()
    const built = withUnknownInputField(
      build({ outputs: [{ address: STRANGER, amount: 90_000n }] })
    )
    const tx = parsePsbt(built.toPSBT())
    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    using seed = mnemonicToSeed(MNEMONIC, '')
    const result = signTransaction(tx, seed, {
      network: MAINNET,
      inputs: [{ index: 0, path: "m/84'/0'/0'/0/0" }],
      review,
    })

    const signed = btc.Transaction.fromPSBT(result.psbt, { unknown: 'ignore' }).getInput(0)
    const unknown: unknown = signed.unknown
    expect(Array.isArray(unknown) ? unknown.length : 0).toBe(1)
    expect(signed.partialSig).toHaveLength(1)
  })

  /**
   * INV-PSBT-2. A false claim that an output is ours is reported for a taproot
   * output too. Only the segwit record was read, so a tapBip32Derivation
   * naming this wallet's fingerprint made the output look like any payment.
   */
  it('reports-a-false-taproot-claim-on-an-output', () => {
    const { changePathOf } = ourAddresses()
    const stranger = btc.p2tr(new Uint8Array(32).fill(7))
    const tx = build({ outputs: [] })
    tx.addOutput({
      script: stranger.script,
      amount: 90_000n,
      tapBip32Derivation: [
        [
          new Uint8Array(32).fill(7),
          {
            hashes: [],
            der: { fingerprint: 0x73c5da0a, path: [2147483734, 2147483648, 2147483648, 1, 0] },
          },
        ],
      ],
    })
    const arrived = btc.Transaction.fromPSBT(tx.toPSBT())
    const review = reviewTransaction(arrived, { network: MAINNET, isChange: changePathOf })
    expect(review.outputs[0]?.kind).toBe('payment')
    expect(review.outputs[0]?.changeRejectedBecause).toContain('does not derive from this wallet')
  })

  /**
   * INV-PSBT-32. Paying back to an address this spend reveals the key of.
   */
  /**
   * INV-PSBT-33. A payment to a witness version no soft fork has defined is
   * reported and does not block: BIP-141 puts no condition on spending one,
   * and BIP-350 asks senders to pay them so an activation works without
   * waiting for every signer.
   */
  it('warns-when-an-output-pays-to-a-witness-version-nothing-defines', () => {
    const { changePathOf } = ourAddresses()
    const paying = (script: string) => {
      const tx = build({ inputAmount: 100_000n, outputs: [{ address: STRANGER, amount: 50_000n }] })
      tx.addOutput({ script: hexToBytes(script), amount: 10_000n })
      const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
      const warned = review.warnings.filter((w) => w.kind === 'undefined-witness-version')
      return { review, warned }
    }

    // BIP-360's own example P2MR output: version 2, 32 bytes.
    const p2mr = paying('522016d947ca4831aee76999aa2820e5c3b48171bf4927241da9ebe644df9b690df0')
    expect(p2mr.warned).toEqual([
      {
        kind: 'undefined-witness-version',
        message:
          'Output 1 pays to witness version 2. No rule this software knows of applies to it, ' +
          "and without one anyone can spend it. BIP-360's proposed output type (bc1z) " +
          'uses version 2, and was a draft, not active, when this software was built.',
        blocking: false,
      },
    ])
    expect(p2mr.review.outputs[1]?.address).toBe(
      'bc1zzmv50jjgxxhww6ve4g5zpewrkjqhr06fyujpm20tuezdlxmfphcqfc80ve'
    )
    expect(signVerdict(p2mr.review, 1)).toBe('allow')

    // Any other version says the same without BIP-360.
    expect(paying(`6028${'00'.repeat(40)}`).warned[0]?.message).toBe(
      'Output 1 pays to witness version 16. No rule this software knows of applies to it, ' +
        'and without one anyone can spend it.'
    )
    // Version 1 is taproot only at 32 bytes.
    expect(paying(`5114${'11'.repeat(20)}`).warned[0]?.message).toContain(
      'Output 1 pays to a 20-byte version 1 witness program, a length taproot does not use.'
    )

    // BIP-141's shortest program counts; a program with anything after it is
    // not one.
    expect(paying('5302abcd').warned).toHaveLength(1)
    expect(paying('5302abcd51').warned).toEqual([])

    // Taproot and BIP-433's pay-to-anchor are defined, and say nothing; nor
    // does an output that is not a witness program at all.
    const taproot = btc.p2tr(
      hexToBytes('79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798')
    ).script
    expect(paying(bytesToHex(taproot)).warned).toEqual([])
    expect(paying('51024e73').warned).toEqual([])
    expect(paying('6a0b68656c6c6f20776f726c64').warned).toEqual([])
    expect(paying('51').warned).toEqual([])
  })

  it('warns-when-it-pays-back-to-an-address-it-spends-from', () => {
    const { receive, change, changePathOf } = ourAddresses()
    const reuse = (tx: btc.Transaction, signs?: number[]) =>
      reviewTransaction(tx, {
        network: MAINNET,
        isChange: changePathOf,
        ...(signs === undefined ? {} : { signs }),
      }).warnings.filter((w) => w.kind === 'address-reuse')

    // `build` funds input 0 from receive[0]. Change back to that address is
    // reported, by output and input, and does not stop the signature.
    const back = build({
      outputs: [
        { address: STRANGER, amount: 60_000n },
        { address: receive[0] ?? '', amount: 30_000n },
      ],
    })
    const warned = reuse(back)
    expect(warned).toHaveLength(1)
    // Whole, so the claim about the key is held to its wording: "is on chain
    // once this is broadcast" is true whether or not the key was there before.
    expect(warned[0]?.message).toBe(
      'Output 1 pays back to the address input 0 spends from, whose key is on chain once this is broadcast.'
    )
    expect(warned[0]?.blocking).toBe(false)
    const review = reviewTransaction(back, { network: MAINNET, isChange: changePathOf })
    expect(signVerdict(review, 1)).toBe('allow')

    // Change to a new address says nothing.
    expect(
      reuse(
        build({
          outputs: [
            { address: STRANGER, amount: 60_000n },
            { address: change[0] ?? '', amount: 30_000n },
          ],
        })
      )
    ).toEqual([])

    // Another wallet's input paying back to its own address is its business:
    // input 1 spends from STRANGER's script and output 0 pays it, so with this
    // device signing input 0 alone nothing is said, and signing input 1 it is.
    const strangerScript = btc.OutScript.encode(btc.Address(btc.NETWORK).decode(STRANGER))
    const joint = build({ outputs: [{ address: STRANGER, amount: 140_000n }] })
    joint.addInput(fundedBy(strangerScript, 50_000n, 7))
    expect(reuse(joint, [0])).toEqual([])
    expect(reuse(joint, [1])[0]?.message).toContain('Output 0 pays back to the address input 1')

    // An input carrying only its previous transaction, as a legacy input
    // does, is read from that.
    const legacy = build({
      outputs: [
        { address: STRANGER, amount: 60_000n },
        { address: receive[0] ?? '', amount: 30_000n },
      ],
    })
    const ownScript = legacy.getInput(0).witnessUtxo?.script
    if (ownScript === undefined) throw new Error('no script')
    const { txid, index, nonWitnessUtxo } = fundedBy(ownScript, 40_000n, 9)
    legacy.addInput({ txid, index, nonWitnessUtxo })
    expect(legacy.getInput(1).witnessUtxo).toBeUndefined()
    expect(reuse(legacy, [1])[0]?.message).toContain('Output 1 pays back to the address input 1')
  })

  it('says-nothing-when-every-field-is-understood', () => {
    const { changePathOf } = ourAddresses()
    const tx = build({ outputs: [{ address: STRANGER, amount: 90_000n }] })
    const review = reviewTransaction(tx, { network: MAINNET, isChange: changePathOf })
    expect(review.warnings.some((w) => w.kind === 'unknown-fields')).toBe(false)
  })
})
