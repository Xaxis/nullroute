/**
 * PSBT decoding, and the script-to-address mapping the review depends on.
 *
 * Spec: core.psbt.parse
 *
 * This exists so that nothing outside `packages/core` needs to depend on a
 * Bitcoin library. The daemon reads a PSBT off a QR code or an SD card and has
 * to turn it into something reviewable, and if it imported the signer library
 * directly there would be two places in the tree that know how to interpret a
 * transaction. There is one.
 *
 * Decoding is deliberately unforgiving. A PSBT arrives from the networked world
 * across the air gap and is the single largest piece of attacker-controlled
 * input this device ever accepts, so anything not understood exactly is
 * refused rather than interpreted generously. A parser that guesses is a parser
 * that can be steered.
 */

import * as btc from '@scure/btc-signer'
import { base64, bech32m } from '@scure/base'
import { type Network } from '../network/networks.js'
import { PsbtError } from './review.js'

/** Loose upper bound. A real PSBT is kilobytes; this is a denial-of-service stop. */
const MAX_PSBT_BYTES = 1_000_000

/**
 * Decode a PSBT from base64 text or raw bytes.
 *
 * Accepts either because the two transports differ: a QR code carries base64
 * and an SD card carries a `.psbt` file, and the caller should not have to care
 * which one it got.
 */
export function parsePsbt(input: string | Uint8Array): btc.Transaction {
  let bytes: Uint8Array
  if (typeof input === 'string') {
    // Whitespace is stripped because a base64 blob that has been through a
    // text field, a QR decoder or a file will often carry newlines, and
    // rejecting it for that would be obstructive rather than strict.
    const cleaned = input.replace(/\s+/g, '')
    if (cleaned.length === 0) throw new PsbtError('No PSBT was supplied.')
    try {
      bytes = base64.decode(cleaned)
    } catch {
      throw new PsbtError(
        'That is not valid base64, so it cannot be a PSBT. Check that the whole string was copied.'
      )
    }
  } else {
    bytes = input
  }

  if (bytes.length > MAX_PSBT_BYTES) {
    throw new PsbtError(
      `That PSBT is ${String(bytes.length)} bytes, which is far larger than any real transaction. Refusing it.`
    )
  }

  // The magic prefix is checked here so the error says what is wrong. Without
  // it the library's own failure reads as a generic parse error, and the usual
  // cause is that someone pasted a raw transaction or a descriptor instead.
  const MAGIC = [0x70, 0x73, 0x62, 0x74, 0xff] // "psbt\xff"
  if (bytes.length < MAGIC.length || MAGIC.some((b, i) => bytes[i] !== b)) {
    throw new PsbtError(
      'That does not start with the PSBT magic bytes. It may be a raw transaction, ' +
        'a descriptor, or truncated.'
    )
  }

  let tx: btc.Transaction
  try {
    // 'ignore' keeps key-value pairs this build does not recognise through
    // signing (INV-PSBT-15). Without it they survived parsing and were dropped
    // when the signer updated the input, while the review said they would be
    // passed through, and BIP-174 says a signer must not remove them.
    // @scure/btc-signer 2.4 made 'strip' the default and deprecated the
    // allowUnknown flag this used to pass; proprietary pairs follow this policy.
    tx = btc.Transaction.fromPSBT(bytes, { unknown: 'ignore' })
  } catch (err) {
    // Not swallowed: the library's message names the field it choked on, which
    // is the only useful thing to show someone holding a PSBT that will not load.
    throw new PsbtError(`That PSBT could not be decoded. ${(err as Error).message}`)
  }

  // INV-PSBT-19. Version 0 only. The library reads version 2 (BIP-370) as
  // well, and before this check it was accepted and reviewed down a path no
  // test fed. Version 2 computes the locktime from per-input fields and can
  // declare its inputs and outputs modifiable after signing, and none of that
  // had been checked against what the review screen says. Refusing it is the
  // honest state until it has been; the signer profile requires version 0.
  if (tx.opts.PSBTVersion !== 0) {
    throw new PsbtError(
      `That is a version ${String(tx.opts.PSBTVersion)} PSBT, and this device reads version 0 ` +
        '(BIP-174) only. Export the transaction from your coordinator again as a version 0 PSBT.'
    )
  }
  return tx
}

/** Base64, the form a PSBT travels in. */
export function encodePsbt(bytes: Uint8Array): string {
  return base64.encode(bytes)
}

/**
 * The address a locking script pays to, or undefined when the script is not one
 * of the standard forms.
 *
 * Undefined is a normal answer, not a failure. A bare multisig or an OP_RETURN
 * has no address, and the review shows the script instead. Returning undefined
 * rather than throwing keeps an exotic output from making the whole transaction
 * unreviewable, which would be the wrong trade: the user still needs to see the
 * other outputs.
 */
export function addressFromScript(script: Uint8Array, network: Network): string | undefined {
  try {
    const decoded = btc.OutScript.decode(script)
    if (decoded.type === 'unknown') return futureWitnessAddress(script, network.bech32)
    return btc
      .Address({
        bech32: network.bech32,
        pubKeyHash: network.pubKeyHash,
        scriptHash: network.scriptHash,
        wif: network.wif,
      })
      .encode(decoded)
  } catch {
    return undefined
  }
}

/**
 * BIP-350's address for a witness program no soft fork has defined yet:
 * version 1 to 16 with a program of 2 to 40 bytes, other than the taproot
 * form btc-signer already decodes. btc-signer calls these unknown, which
 * showed one as a script with no address, although it has one and Bitcoin
 * Core displays and pays it as one (INV-PSBT-11, SP-REV-5). A version 0
 * program is valid only at 20 or 32 bytes, both of which btc-signer decodes,
 * so any other version 0 length keeps no address.
 */
function futureWitnessAddress(script: Uint8Array, hrp: string): string | undefined {
  const version = witnessProgramVersion(script)
  if (version === undefined) return undefined
  return bech32m.encode(hrp, [version, ...bech32m.toWords(script.subarray(2))])
}

/** BIP-433's pay-to-anchor: version 1, the two bytes 0x4e73. */
const PAY_TO_ANCHOR = [0x51, 0x02, 0x4e, 0x73] as const

/**
 * The version of a witness program no soft fork this build knows of defines,
 * or undefined for any other script (INV-PSBT-33).
 *
 * Read from the bytes by the rules themselves rather than from btc-signer's
 * names for them: BIP-141 gives version 0 its two lengths, BIP-341 gives
 * version 1 to taproot at 32 bytes, and BIP-433's pay-to-anchor, which anyone
 * may spend by design, is one fixed version 1 program. Every other program,
 * version 2 to 16 or version 1 at another length, has no condition on
 * spending it until a soft fork gives it one.
 */
export function undefinedWitnessVersion(script: Uint8Array): number | undefined {
  const version = witnessProgramVersion(script)
  if (version === undefined) return undefined
  if (version === 1 && script.length === 34) return undefined
  const anchor =
    script.length === PAY_TO_ANCHOR.length && PAY_TO_ANCHOR.every((b, i) => script[i] === b)
  return anchor ? undefined : version
}

/** OP_1 to OP_16 and one push of 2 to 40 bytes, nothing else: BIP-141's shape. */
function witnessProgramVersion(script: Uint8Array): number | undefined {
  const op = script[0]
  const length = script[1]
  if (op === undefined || length === undefined) return undefined
  if (op < 0x51 || op > 0x60) return undefined
  if (length < 2 || length > 40 || script.length !== length + 2) return undefined
  return op - 0x50
}
