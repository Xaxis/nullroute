/**
 * Tests for checking somebody else's proof.
 *
 * THE ROUND TRIP IS THE WEAK TEST. This module verifying what the sign module
 * produced proves the two agree, which they would even if both were wrong the
 * same way. It is here because it catches regressions cheaply, and the tests
 * that carry weight are the ones below it: a proof this device did not make,
 * and every way a proof can be wrong while looking right.
 *
 * The failure that matters most is a signature that is valid, deterministic and
 * for the wrong key. Nothing about it is malformed, and a verifier that checked
 * the signature without checking the key against the address would accept it
 * from anybody.
 */

import { describe, expect, it } from 'vitest'
import * as btc from '@scure/btc-signer'
import { taprootTweakPrivKey } from '@scure/btc-signer/utils.js'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64 } from '@scure/base'
import { MAINNET, TESTNET3 } from '../src/network/networks.js'
import { mnemonicToSeed } from '../src/bip39/mnemonic.js'
import { buildToSpend, signMessage, signMessageWithKey } from '../src/message/sign.js'
import { legacyMessageHash, verifyLegacyMessage } from '../src/message/legacy.js'
import { verifyMessage } from '../src/message/verify.js'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const VECTOR_WIF = 'L3VFeEujGtevx9w18HD1fhRbCH67Az2dpCymeRE1SoPK6XQtaN2k'

/**
 * A taproot proof made with nothing from the signing module but to_spend, so
 * it is made for messages that module refuses too.
 */
function taprootProofBuiltOutside(
  key: Uint8Array,
  message: string
): { address: string; signature: string } {
  const payment = btc.p2tr(schnorr.getPublicKey(key), undefined, btc.NETWORK)
  const toSpend = buildToSpend(message, payment.script)
  const toSign = new btc.Transaction({ version: 0, allowUnknownOutputs: true })
  toSign.addInput({
    txid: Uint8Array.from([...sha256(sha256(toSpend))].reverse()),
    index: 0,
    sequence: 0,
    witnessUtxo: { script: payment.script, amount: 0n },
  })
  toSign.addOutput({ script: Uint8Array.from([0x6a]), amount: 0n })

  const signature = schnorr.sign(
    toSign.preimageWitnessV1(0, [payment.script], 0, [0n]),
    taprootTweakPrivKey(key),
    new Uint8Array(32)
  )
  return {
    address: payment.address,
    signature: base64.encode(Uint8Array.from([0x01, 0x40, ...signature])),
  }
}

describe('core.message.bip322 verification', () => {
  /** INV-MSG-9. Every type this device signs, it can also check. */
  it('accepts-every-kind-of-proof-this-device-produces', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const cases = [
      { scriptType: 'p2wpkh', path: "m/84'/0'/0'/0/0" },
      { scriptType: 'p2sh-p2wpkh', path: "m/49'/0'/0'/0/0" },
      { scriptType: 'p2tr', path: "m/86'/0'/0'/0/0" },
    ] as const

    for (const { scriptType, path } of cases) {
      const signed = signMessage(seed, MAINNET, scriptType, path, 'Hello World')
      const checked = verifyMessage(signed.address, 'Hello World', signed.signature, MAINNET)
      expect(checked, scriptType).toEqual({ valid: true, scriptType })
    }
  })

  /**
   * INV-MSG-9. A proof the device did not make. The taproot signature here is
   * produced by an independent path, tweaking and signing directly, so this
   * verifier is checked against something other than its own sibling.
   */
  it('accepts-a-taproot-proof-built-outside-this-module', () => {
    const key = btc.WIF(btc.NETWORK).decode(VECTOR_WIF)
    const proof = taprootProofBuiltOutside(key, 'Hello World')
    expect(verifyMessage(proof.address, 'Hello World', proof.signature, MAINNET)).toEqual({
      valid: true,
      scriptType: 'p2tr',
    })
  })

  /**
   * INV-MSG-9. The official BIP-322 vectors, which nothing in this repository
   * produced. The first two are the current RFC 6979 signatures, the last two
   * the original ones with random nonces; a verifier must accept both kinds.
   */
  it('accepts-the-official-bip322-vectors', () => {
    const address = 'bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l'
    const vectors: readonly (readonly [string, string])[] = [
      [
        '',
        'AkgwRQIhAPkJ1Q4oYS0htvyuSFHLxRQpFAY56b70UvE7Dxazen0ZAiAtZfFz1S6T6I23MWI2lK/pcNTWncuyL8UL+oMdydVgzAEhAsfxIAMZZEKUPYWI4BruhAQjzFT8FSFSajuFwrDL1Yhy',
      ],
      [
        'Hello World',
        'AkgwRQIhAOzyynlqt93lOKJr+wmmxIens//zPzl9tqIOua93wO6MAiBi5n5EyAcPScOjf1lAqIUIQtr3zKNeavYabHyR8eGhowEhAsfxIAMZZEKUPYWI4BruhAQjzFT8FSFSajuFwrDL1Yhy',
      ],
      [
        '',
        'AkcwRAIgM2gBAQqvZX15ZiysmKmQpDrG83avLIT492QBzLnQIxYCIBaTpOaD20qRlEylyxFSeEA2ba9YOixpX8z46TSDtS40ASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI=',
      ],
      [
        'Hello World',
        'AkcwRAIgZRfIY3p7/DoVTty6YZbWS71bc5Vct9p9Fia83eRmw2QCICK/ENGfwLtptFluMGs2KsqoNSk89pO7F29zJLUx9a/sASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI=',
      ],
    ]
    for (const [message, signature] of vectors) {
      expect(verifyMessage(address, message, signature, MAINNET), signature).toEqual({
        valid: true,
        scriptType: 'p2wpkh',
      })
    }
  })

  /**
   * INV-MSG-9. The signature is real and the key is somebody else's. This is
   * the failure a verifier that only checks the signature accepts from anybody,
   * and it is the reason the key is checked against the address FIRST.
   */
  it('refuses-a-valid-signature-by-a-key-that-is-not-this-address', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const mine = signMessage(seed, MAINNET, 'p2wpkh', "m/84'/0'/0'/0/0", 'Hello World')
    const theirs = signMessage(seed, MAINNET, 'p2wpkh', "m/84'/0'/0'/0/1", 'Hello World')

    // Their perfectly good signature, presented against my address.
    const checked = verifyMessage(mine.address, 'Hello World', theirs.signature, MAINNET)
    expect(checked.valid).toBe(false)
    expect(checked.reason).toMatch(/does not produce this address/)
  })

  /** INV-MSG-9. One character of the message, and the proof is gone. */
  it('refuses-a-proof-of-a-message-that-is-not-the-one-shown', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const signed = signMessage(seed, MAINNET, 'p2tr', "m/86'/0'/0'/0/0", 'Hello World')
    const checked = verifyMessage(signed.address, 'Hello world', signed.signature, MAINNET)
    expect(checked.valid).toBe(false)
    expect(checked.reason).toMatch(/does not match this address and this message/)
  })

  /**
   * INV-MSG-10. Nothing throws. A verifier that crashes on hostile input has
   * given a different answer than "no", and the input here is by definition a
   * file somebody else wrote.
   */
  it('returns-a-refusal-rather-than-throwing-on-anything', () => {
    using seed = mnemonicToSeed(MNEMONIC, '')
    const good = signMessage(seed, MAINNET, 'p2wpkh', "m/84'/0'/0'/0/0", 'Hello World')

    const rubbish = [
      '',
      'not base64 at all !!!',
      base64.encode(new Uint8Array(0)),
      base64.encode(Uint8Array.from([0xff])),
      // A count that claims more elements than the buffer holds.
      base64.encode(Uint8Array.from([0x02, 0x40])),
      // A length prefix running past the end.
      base64.encode(Uint8Array.from([0x01, 0x7f, 0x00, 0x00])),
      // Trailing bytes after a well formed stack: two readers could disagree.
      `${good.signature}AAAA`,
      base64.encode(new Uint8Array(600)),
    ]

    for (const signature of rubbish) {
      const checked = verifyMessage(good.address, 'Hello World', signature, MAINNET)
      expect(checked.valid, signature.slice(0, 24)).toBe(false)
      expect(typeof checked.reason).toBe('string')
    }
  })

  /**
   * INV-MSG-10. A legacy address is named as the wrong scheme rather than
   * reported as malformed, because "wrong scheme" is something a user can act
   * on and "malformed" sends them looking for a corrupt file.
   */
  it('names-the-scheme-rather-than-calling-a-legacy-address-broken', () => {
    const checked = verifyMessage(
      '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
      'Hello World',
      base64.encode(new Uint8Array(65)),
      MAINNET
    )
    expect(checked.scriptType).toBe('p2pkh')
    expect(checked.reason).toMatch(/older signmessage scheme/)
  })

  /**
   * INV-MSG-10. Comparing a mainnet address against a testnet wallet is the
   * usual cause of a proof that will not check, so the refusal says so instead
   * of leaving somebody to suspect the signature.
   */
  it('says-which-network-when-the-address-is-for-the-other-one', () => {
    const key = btc.WIF(btc.NETWORK).decode(VECTOR_WIF)
    const signed = signMessageWithKey(key, MAINNET, 'p2wpkh', 'Hello World')
    const checked = verifyMessage(signed.address, 'Hello World', signed.signature, TESTNET3)
    expect(checked.valid).toBe(false)
    expect(checked.reason).toMatch(/not an address on this network/)
  })

  /**
   * INV-MSG-2. A proof of a message the screen cannot show as its bytes is
   * refused before its signature is looked at, on both schemes, although the
   * signature is good. This device will not sign that message, and a pass
   * beside it would vouch for text nobody can read. The proofs are built
   * outside the signing path, which refuses the message; built the same way
   * for the message without the override, they pass. Text in another script,
   * on more than one line, still passes.
   */
  it('will-not-show-a-proof-of-an-unreadable-message-as-checked', () => {
    const key = btc.WIF(btc.NETWORK).decode(VECTOR_WIF)
    const legacy = (message: string): string => {
      const recovered = secp256k1.sign(legacyMessageHash(message), key, {
        prehash: false,
        format: 'recovered',
      })
      return base64.encode(Uint8Array.from([31 + (recovered[0] ?? 0), ...recovered.subarray(1)]))
    }
    const p2pkh = btc.p2pkh(secp256k1.getPublicKey(key, true)).address

    for (const [message, passes] of [
      ['I owe Alice \u202e001\u202c sats', false],
      ['I owe Alice 001 sats', true],
    ] as const) {
      const taproot = taprootProofBuiltOutside(key, message)
      const checked = verifyMessage(taproot.address, message, taproot.signature, MAINNET)
      expect(checked.valid, message).toBe(passes)
      const old = verifyLegacyMessage(p2pkh, message, legacy(message), MAINNET)
      expect(old.valid, message).toBe(passes)
      if (!passes) {
        expect(checked.reason).toMatch(/display as something other than the bytes/)
        expect(old.reason).toMatch(/display as something other than the bytes/)
      }
    }

    const ordinary = 'Payé à Alice\nمرحبا\tשלום'
    const signed = signMessageWithKey(key, MAINNET, 'p2wpkh', ordinary)
    expect(verifyMessage(signed.address, ordinary, signed.signature, MAINNET).valid).toBe(true)
  })
})
