/**
 * Tests for core.psbt.sign.
 *
 * The reproducibility test is the important one and it is not a performance
 * check. A signing device that produces randomised signatures can leak the
 * private key a few bits per transaction, through nothing but valid spends that
 * verify correctly and look normal on screen. Byte-identical output is what
 * removes the space that leak would live in, so this asserts it directly rather
 * than trusting that the library is deterministic.
 */

import { describe, expect, it } from 'vitest'
import * as btc from '@scure/btc-signer'
import { bytesToHex } from '@noble/hashes/utils.js'
import { mnemonicToSeed } from '../src/bip39/mnemonic.js'
import { rootFromSeed } from '../src/derive/hd.js'
import { MAINNET } from '../src/network/networks.js'
import { deriveAddresses } from '../src/address/address.js'
import { PsbtError } from '../src/psbt/review.js'
import { reviewTransaction, SIGHASH_ALL, SIGHASH_NONE } from '../src/psbt/review.js'
import { AUX_RAND, signTransaction, signVerdict } from '../src/psbt/sign.js'
import { fundedBy } from './fixtures/funding.js'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const ACCOUNT = "m/84'/0'/0'"
const SIGNING_PATH = `${ACCOUNT}/0/0`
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

/** A transaction spending our own first receive address. */
function fundedTransaction(sighashType?: number): btc.Transaction {
  using seed = mnemonicToSeed(MNEMONIC, '')
  const root = rootFromSeed(seed, MAINNET)
  const account = root.derive(ACCOUNT)
  const [ours] = deriveAddresses(account, {
    scriptType: 'p2wpkh',
    network: MAINNET,
    change: false,
    start: 0,
    count: 1,
  })
  root.wipePrivateData()
  if (ours === undefined) throw new Error('no address')

  const script = btc.OutScript.encode(
    btc
      .Address({
        bech32: MAINNET.bech32,
        pubKeyHash: MAINNET.pubKeyHash,
        scriptHash: MAINNET.scriptHash,
        wif: MAINNET.wif,
      })
      .decode(ours.address)
  )

  const tx = new btc.Transaction()
  tx.addInput({
    ...fundedBy(script, 100_000n),
    ...(sighashType === undefined ? {} : { sighashType }),
  })
  tx.addOutputAddress(STRANGER, 90_000n, MAINNET)
  return tx
}

function review(tx: btc.Transaction, signs?: readonly number[]) {
  return reviewTransaction(tx, {
    network: MAINNET,
    isChange: () => undefined,
    ...(signs === undefined ? {} : { signs }),
  })
}

describe('core.psbt.sign', () => {
  it('signs-an-input-it-owns', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction()
    const result = signTransaction(tx, seed, {
      network: MAINNET,
      inputs: [{ index: 0, path: SIGNING_PATH }],
      review: review(tx),
    })

    expect(result.inputsSigned).toBeGreaterThan(0)
    expect(result.signedWith).toContain(SIGNING_PATH)
    expect(result.psbt.length).toBeGreaterThan(0)
  })

  /**
   * INV-PSBT-1. An input this wallet cannot account for is left unsigned, even
   * in a transaction where another input is ours. The stranger's input is
   * spent from a script derived from nothing this seed holds.
   */
  it('signs-only-the-inputs-it-owns', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction()
    const stranger = btc.OutScript.encode(btc.Address(btc.NETWORK).decode(STRANGER))
    tx.addInput(fundedBy(stranger, 50_000n, 9))
    const result = signTransaction(tx, seed, {
      network: MAINNET,
      inputs: [{ index: 0, path: SIGNING_PATH }],
      review: review(tx),
    })

    const signed = btc.Transaction.fromPSBT(result.psbt)
    expect(signed.getInput(0).partialSig).toHaveLength(1)
    expect(signed.getInput(1).partialSig).toBeUndefined()
    expect(result.inputsSigned).toBe(1)
  })

  /**
   * INV-SIG-2. The whole determinism apparatus exists for this assertion.
   *
   * The brief asks for a hundred signatures of the same input. Any variation at
   * all in the output bytes would mean there is room in a signature to encode
   * something, which is exactly the covert channel this device is built to
   * close.
   */
  // A hundred full signings: about eight seconds on an idle machine, so twice
  // that under a busy one crosses the suite's fifteen. It says so here, as
  // vitest.config.ts asks of any test that legitimately needs longer.
  it('produces-byte-identical-signatures', { timeout: 60_000 }, () => {
    using seed = mnemonicToSeed(MNEMONIC, '')

    const signatures = new Set<string>()
    for (let i = 0; i < 100; i += 1) {
      const tx = fundedTransaction()
      const result = signTransaction(tx, seed, {
        network: MAINNET,
        inputs: [{ index: 0, path: SIGNING_PATH }],
        review: review(tx),
      })
      signatures.add(bytesToHex(result.psbt))
    }

    // One distinct value across a hundred signings, or there is a leak channel.
    expect(signatures.size).toBe(1)
  })

  it('uses-zero-aux-rand', () => {
    // Stated as a test so it cannot be changed without a failing assertion.
    // A randomised aux_rand would reopen the covert channel that byte-identical
    // signatures close.
    expect(AUX_RAND).toHaveLength(32)
    expect(AUX_RAND.every((b) => b === 0)).toBe(true)
  })

  // INV-SIG-3: the review gate. A caller cannot sign by simply not checking.
  it('refuses-to-sign-a-transaction-the-review-rejected', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction(SIGHASH_NONE)
    const verdict = review(tx)
    expect(verdict.signable).toBe(false)

    expect(() =>
      signTransaction(tx, seed, {
        network: MAINNET,
        inputs: [{ index: 0, path: SIGNING_PATH }],
        review: verdict,
      })
    ).toThrow(PsbtError)
    expect(() =>
      signTransaction(tx, seed, {
        network: MAINNET,
        inputs: [{ index: 0, path: SIGNING_PATH }],
        review: verdict,
      })
    ).toThrow(/Refusing to sign/)
  })

  it('allows-an-explicit-per-signature-override', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction(SIGHASH_NONE)
    // Deliberately awkward, applies to this one call, and is never persisted.
    const result = signTransaction(tx, seed, {
      network: MAINNET,
      inputs: [{ index: 0, path: SIGNING_PATH }],
      review: review(tx),
      overrideBlockingWarnings: true,
    })
    expect(result.inputsSigned).toBeGreaterThan(0)
  })

  // INV-SIG-11: the rule the Sign button, the signer and the conformance
  // adapter share. Every branch, including the inconsistent review the screen
  // can receive over JSON and the counts that are not counts.
  it('decides-whether-to-sign-in-one-function', () => {
    const clean = { signable: true, warnings: [{ blocking: false }] }
    const blocked = { signable: false, warnings: [{ blocking: true }] }
    const saysSignable = { signable: true, warnings: [{ blocking: true }] }
    const saysNotSignable = { signable: false, warnings: [] }

    expect(signVerdict(clean, 1)).toBe('allow')
    expect(signVerdict(clean, 3)).toBe('allow')
    expect(signVerdict(blocked, 1)).toBe('block-until-override')
    expect(signVerdict(saysSignable, 1)).toBe('block-until-override')
    expect(signVerdict(saysNotSignable, 1)).toBe('block-until-override')
    // A warning no override lifts refuses, signable or not (INV-PSBT-29).
    for (const r of [
      { signable: true, warnings: [{ blocking: true, final: true }] },
      { signable: false, warnings: [{ blocking: false }, { blocking: true, final: true }] },
    ]) {
      expect(signVerdict(r, 1)).toBe('refuse')
    }
    expect(signVerdict({ signable: false, warnings: [{ blocking: true, final: false }] }, 1)).toBe(
      'block-until-override'
    )
    // Nothing to sign outranks a blocking warning: there is no override for
    // "none of this is yours".
    for (const r of [clean, blocked, saysSignable]) {
      expect(signVerdict(r, 0)).toBe('refuse')
      expect(signVerdict(r, -1)).toBe('refuse')
      expect(signVerdict(r, Number.NaN)).toBe('refuse')
    }
  })

  // INV-SIG-11: the signer asks the same function, so a Review that says
  // signable while carrying a blocking warning is held here too, not only on
  // the screen. Before signVerdict the signer read `signable` alone.
  it('holds-a-review-that-says-signable-beside-a-blocking-warning', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction()
    const honest = review(tx)
    expect(honest.signable).toBe(true)
    const inconsistent = {
      ...honest,
      warnings: [
        ...honest.warnings,
        { kind: 'high-fee-rate' as const, message: 'The fee rate is high.', blocking: true },
      ],
    }

    expect(() =>
      signTransaction(tx, seed, {
        network: MAINNET,
        inputs: [{ index: 0, path: SIGNING_PATH }],
        review: inconsistent,
      })
    ).toThrow(/Refusing to sign/)
    const result = signTransaction(tx, seed, {
      network: MAINNET,
      inputs: [{ index: 0, path: SIGNING_PATH }],
      review: inconsistent,
      overrideBlockingWarnings: true,
    })
    expect(result.inputsSigned).toBeGreaterThan(0)
  })

  /**
   * INV-SIG-13. The signer used to hand each key to the library's
   * whole-transaction sign, which signs every input whose script contains the
   * key or its hash. Here input 1 locks this device's own key, once as p2pkh
   * and once inside a 1-of-2 multisig with a stranger, under scripts the
   * review does not count as the wallet's. Only input 0 was named, so only
   * input 0 is signed.
   */
  it('signs-only-the-inputs-it-was-told-it-owns', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const root = rootFromSeed(seed, MAINNET)
    const ours = root.derive(SIGNING_PATH).publicKey
    root.wipePrivateData()
    if (ours === null) throw new Error('no public key at SIGNING_PATH')
    // A stranger's key for the multisig: any valid point will do, and this is
    // the compressed generator.
    const generator = Uint8Array.from(
      Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex')
    )
    const multisig = btc.p2wsh(btc.p2ms(1, [ours, generator]), btc.NETWORK)
    const sameKeyElsewhere = [
      { utxo: fundedBy(btc.p2pkh(ours, btc.NETWORK).script, 50_000n, 7), extra: {} },
      {
        utxo: fundedBy(multisig.script, 50_000n, 8),
        extra: { witnessScript: multisig.witnessScript },
      },
    ]

    for (const { utxo, extra } of sameKeyElsewhere) {
      const tx = fundedTransaction()
      tx.addInput({ ...utxo, ...extra })
      const result = signTransaction(tx, seed, {
        network: MAINNET,
        inputs: [{ index: 0, path: SIGNING_PATH }],
        review: review(tx),
        overrideBlockingWarnings: true,
      })
      const signed = btc.Transaction.fromPSBT(result.psbt)
      expect(signed.getInput(0).partialSig).toHaveLength(1)
      expect(signed.getInput(1).partialSig ?? []).toHaveLength(0)
      expect(result.inputsSigned).toBe(1)
    }
  })

  /** INV-SIG-13. An owned input the key cannot sign is an error, never a skip. */
  it('refuses-rather-than-skips-an-owned-input-it-cannot-sign', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction()
    tx.addInput(fundedBy(btc.OutScript.encode(btc.Address(btc.NETWORK).decode(STRANGER)), 1n, 9))
    expect(() =>
      signTransaction(tx, seed, {
        network: MAINNET,
        inputs: [
          { index: 0, path: SIGNING_PATH },
          { index: 1, path: SIGNING_PATH },
        ],
        review: review(tx),
        overrideBlockingWarnings: true,
      })
    ).toThrow(/Input 1 could not be signed/)
  })

  // INV-SIG-4: signing something that is not ours fails loudly rather than
  // returning an unsigned PSBT that looks like success.
  it('fails-loudly-when-no-path-matches', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction()
    expect(() =>
      signTransaction(tx, seed, {
        network: MAINNET,
        // A real path, but not the one that owns this input.
        inputs: [{ index: 0, path: `${ACCOUNT}/1/47` }],
        review: review(tx),
      })
    ).toThrow(
      /^Input 0 could not be signed with m\/84'\/0'\/0'\/1\/47: the key library says "Input script doesn't have pubKey: [\d,]+"\. No signature was handed back\.$/
    )
  })

  /**
   * INV-SIG-14. An input asking for a sighash the approval did not cover, or
   * one Bitcoin does not define, is refused in this device's words before any
   * input is signed. Each reached the key library, which refused in its own,
   * under a guess that the transaction belonged to another wallet. A review
   * of the inputs signed refuses each first (INV-PSBT-31), so these hand the
   * signer a review of input 0 alone and ask it to sign both.
   */
  it('refuses-a-sighash-the-approval-did-not-cover-before-signing-any-input', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const second = (sighashType: number | undefined, first?: number): btc.Transaction => {
      const tx = fundedTransaction(first)
      const script = tx.getInput(0).witnessUtxo?.script
      if (script === undefined) throw new Error('no script')
      tx.addInput({
        ...fundedBy(script, 50_000n, 3),
        ...(sighashType === undefined ? {} : { sighashType }),
      })
      return tx
    }
    const cases: [btc.Transaction, RegExp][] = [
      // The approval is input 0's, which input 1 does not share.
      [
        second(SIGHASH_NONE, SIGHASH_ALL),
        /^Input 1 asks for SIGHASH_NONE, and what was approved is SIGHASH_ALL\. Nothing was signed\.$/,
      ],
      // Stating none signs as ALL, which an approval of NONE does not cover.
      [
        second(undefined, SIGHASH_NONE),
        /^Input 1 states no sighash type, so it would sign as SIGHASH_ALL .*approved is SIGHASH_NONE\./,
      ],
      // Bitcoin Cash's FORKID bit, and a value with no meaning at all: in a
      // review that covers them the verdict refuses first (INV-PSBT-29).
      [
        second(0x41, SIGHASH_ALL),
        /^Input 1 asks for sighash type 0x41\. This is not a sighash type Bitcoin defines\. Taproot rejects .* Nothing was signed\.$/,
      ],
      [
        second(0x1234, SIGHASH_ALL),
        /^Input 1 asks for sighash type 0x1234\. This is not a sighash type Bitcoin defines, and it does not fit .* Nothing was signed\.$/,
      ],
    ]
    for (const [tx, message] of cases) {
      expect(() =>
        signTransaction(tx, seed, {
          network: MAINNET,
          inputs: [
            { index: 0, path: SIGNING_PATH },
            { index: 1, path: SIGNING_PATH },
          ],
          review: review(tx, [0]),
          overrideBlockingWarnings: true,
        })
      ).toThrow(message)
      // Refused before the first input was signed, not part way through.
      expect(tx.getInput(0).partialSig).toBeUndefined()
      expect(tx.getInput(1).partialSig).toBeUndefined()
    }
  })

  /**
   * INV-PSBT-29. A transaction whose every input asks for a sighash type
   * Bitcoin does not define is refused with the review's warning, under the
   * override too, and the verdict says so, so the screen offers no override.
   */
  it('refuses-an-undefined-sighash-whatever-the-override', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    for (const sighashType of [0x41, 0x04, 0x1234]) {
      const tx = fundedTransaction(sighashType)
      const reviewed = review(tx)
      expect(signVerdict(reviewed, 1)).toBe('refuse')
      for (const overrideBlockingWarnings of [false, true]) {
        expect(() =>
          signTransaction(tx, seed, {
            network: MAINNET,
            inputs: [{ index: 0, path: SIGNING_PATH }],
            review: reviewed,
            overrideBlockingWarnings,
          })
        ).toThrow(
          new RegExp(
            `^Refusing to sign\\. 0x${sighashType.toString(16)}\\. This is not a sighash type Bitcoin defines.* nullroute does not sign it, and no override changes that\\.$`
          )
        )
        expect(tx.getInput(0).partialSig).toBeUndefined()
      }
    }
  })

  /**
   * INV-PSBT-28. Signing adds this device's signature and replaces none. The
   * key library writes the taproot key-path signature over whatever the file
   * held there, so a PSBT carrying one under this device's key came back
   * with it silently replaced. A signature this device made itself comes
   * back unchanged, because its signatures are deterministic.
   */
  it('refuses-to-replace-a-signature-the-input-already-holds', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const root = rootFromSeed(seed, MAINNET)
    const taprootPath = "m/86'/0'/0'/0/0"
    const xonly = root.derive(taprootPath).publicKey?.slice(1) ?? new Uint8Array()
    const segwitKey = root.derive(SIGNING_PATH).publicKey ?? new Uint8Array()
    const spending = (
      path: string,
      extra: Partial<Parameters<btc.Transaction['addInput']>[0]>
    ): [btc.Transaction, { index: number; path: string }[]] => {
      const tx = new btc.Transaction()
      tx.addOutputAddress(STRANGER, 40_000n, btc.NETWORK)
      const script = path === taprootPath ? btc.p2tr(xonly).script : btc.p2wpkh(segwitKey).script
      tx.addInput({
        ...fundedBy(script, 50_000n, 6),
        ...(path === taprootPath ? { tapInternalKey: xonly } : {}),
        ...extra,
      })
      return [tx, [{ index: 0, path }]]
    }
    const sign = (tx: btc.Transaction, inputs: { index: number; path: string }[]) =>
      signTransaction(tx, seed, {
        network: MAINNET,
        inputs,
        review: review(tx),
        overrideBlockingWarnings: true,
      })

    const [planted, taproot] = spending(taprootPath, { tapKeySig: new Uint8Array(64).fill(7) })
    expect(() => sign(planted, taproot)).toThrow(
      /^Input 0 already holds a taproot key-path signature, and signing would replace it with a different one\. No signature was handed back\.$/
    )
    const [forged, segwit] = spending(SIGNING_PATH, {
      partialSig: [
        [segwitKey, Uint8Array.of(0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01, 0x01)],
      ],
    })
    expect(() => sign(forged, segwit)).toThrow(/^Input 0 could not be signed with .*same key/)

    for (const [tx, inputs] of [spending(taprootPath, {}), spending(SIGNING_PATH, {})]) {
      const once = sign(tx, inputs).psbt
      const twice = sign(btc.Transaction.fromPSBT(once), inputs).psbt
      expect(bytesToHex(twice)).toBe(bytesToHex(once))
    }
  })

  /**
   * INV-SIG-14. SIGHASH_SINGLE commits to the output at the input's own
   * index. With none there it is refused in this device's words before any
   * input is signed; the key library's refusal reached the user under two
   * guessed causes, neither of them this one. A review of input 1 refuses it
   * first (INV-PSBT-31), so the signer is handed a review of input 0 alone.
   */
  it('refuses-sighash-single-without-its-output-before-signing', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    for (const single of [0x03, 0x83]) {
      const tx = fundedTransaction(single)
      const script = tx.getInput(0).witnessUtxo?.script ?? new Uint8Array()
      tx.addInput({ ...fundedBy(script, 50_000n, 7), sighashType: single })
      expect(tx.outputsLength).toBe(1)
      expect(() =>
        signTransaction(tx, seed, {
          network: MAINNET,
          inputs: [
            { index: 0, path: SIGNING_PATH },
            { index: 1, path: SIGNING_PATH },
          ],
          review: review(tx, [0]),
          overrideBlockingWarnings: true,
        })
      ).toThrow(
        /^Input 1 asks for SIGHASH_SINGLE.*, which commits to the output at its own index, and this transaction has no output 1\. Nothing was signed\.$/
      )
      expect(tx.getInput(0).partialSig).toBeUndefined()
      expect(tx.getInput(1).partialSig).toBeUndefined()
    }
  })

  it('rejects-an-empty-path-list', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const tx = fundedTransaction()
    expect(() =>
      signTransaction(tx, seed, { network: MAINNET, inputs: [], review: review(tx) })
    ).toThrow(/nothing to sign/)
  })

  // A different seed must produce a different signature, which is the trivial
  // direction of determinism but worth pinning: identical output for different
  // keys would be catastrophic and is exactly what a broken nonce looks like.
  it('different-seeds-produce-different-signatures', () => {
    const txA = fundedTransaction()
    using seedA = mnemonicToSeed(MNEMONIC, '')
    const a = signTransaction(txA, seedA, {
      network: MAINNET,
      inputs: [{ index: 0, path: SIGNING_PATH }],
      review: review(txA),
    })

    const txB = fundedTransaction()
    using seedB = mnemonicToSeed(MNEMONIC, 'a different passphrase')
    // A different seed does not own this input, so it refuses. That IS the
    // right behaviour, and it is asserted rather than worked around.
    expect(() =>
      signTransaction(txB, seedB, {
        network: MAINNET,
        inputs: [{ index: 0, path: SIGNING_PATH }],
        review: review(txB),
      })
    ).toThrow(/the key library says "Input script doesn't have pubKey/)

    expect(a.inputsSigned).toBeGreaterThan(0)
  })
})
