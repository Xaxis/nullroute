/**
 * A cosigner's key, read from the multisig key file Coldcard and Passport
 * export.
 *
 * Spec: core.descriptor.key-file
 *
 * WHY THIS EXISTS. Build a quorum collects each other signer's key by camera.
 * Coldcard (Settings, Multisig Wallets, Export XPUB) and Passport (its
 * multisig export for Sparrow) do not show the key on its own. They show a
 * small JSON file, Coldcard as a BBQr and Passport as a UR `bytes`, and both
 * reach the slot as that file's text, which no key parser reads. Every field
 * the slot needs is in the file, under the same names in both:
 *
 *   "xfp"           the master fingerprint, eight hex digits
 *   "p2wsh_deriv"   m/48'/coin'/account'/2'
 *   "p2wsh"         the account key there, under a SLIP-132 prefix (Zpub, Vpub)
 *
 * and the same again for P2SH and P2SH-P2WSH, which a P2WSH quorum does not
 * use. This writes them as the `[fingerprint/path]xpub` text the slot takes,
 * and that text then goes through the same parse, repeated-key check and
 * review as a key typed in.
 *
 * WHAT IT CHECKS. What Coldcard's own on-device quorum builder checks of the
 * same file (shared/multisig.py, check_xpub), and two things more:
 *
 *   The path is a P2WSH multisig account, 48'/0' or 48'/1', ending 2'.
 *   The key is where the path says: four steps from a master key, the last
 *   one 2'. A key from anywhere else written under this path is an origin
 *   that lies, in a descriptor every cosigner signs with.
 *   The fingerprint is not zero, which is nobody's.
 *   Where the file states its account, it is the path's account, and where it
 *   carries Coldcard's `p2wsh_desc` line, that line names the same key at the
 *   same origin. The line is Coldcard's own writing of this key in standard
 *   form, so a file that disagrees with itself is refused, not half believed.
 *
 * What nothing here can check is that the key is that signer's at all: the
 * account key is three hardened steps below the master, so only the seed
 * connects the two. The fingerprint is on screen beside the slot for that.
 */

import { base58 } from '@scure/base'
import { canonicalKeyExpression, parseKeyExpression } from './parse.js'

export class KeyFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'KeyFileError'
  }
}

/** BIP-48's P2WSH multisig account, as the file writes it: ' or h. */
const P2WSH_DERIV = /^m\/48['h]\/[01]['h]\/[0-9]+['h]\/2['h]$/

/** The same account once parsed, which writes ' and drops leading zeros. */
const P2WSH_ORIGIN = /^m\/48'\/[01]'\/([0-9]+)'\/2'$/

/** Base58 only, so nothing after the key or around it rides into the origin. */
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/

const HARDENED_TWO = 0x80000002

/** How Coldcard writes `p2wsh_desc` around the key (shared/descriptor.py). */
const DESC_OPEN = 'wsh(sortedmulti(M,'
const DESC_CLOSE = ',...))'

/**
 * The key a scanned or pasted cosigner export stands for.
 *
 * A Coldcard or Passport multisig key file, which is JSON and so begins with
 * `{`, is read as its P2WSH key, `[fingerprint/48'/coin'/account'/2']xpub`
 * under the standard prefix, or refused with a KeyFileError saying why.
 * Anything else is returned as given, trimmed, for the key parser to read or
 * refuse.
 */
export function readCosignerKey(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return trimmed

  let file: unknown
  try {
    file = JSON.parse(trimmed)
  } catch (err) {
    throw new KeyFileError(`This begins like a key file and is not one: ${(err as Error).message}`)
  }
  if (typeof file !== 'object' || file === null || Array.isArray(file)) {
    throw new KeyFileError('This begins like a key file and is not one.')
  }
  const fields = file as Record<string, unknown>
  const xfp = fields['xfp']
  const deriv = fields['p2wsh_deriv']
  const key = fields['p2wsh']

  if (typeof key !== 'string' || typeof deriv !== 'string') {
    throw new KeyFileError(
      'This file has no P2WSH multisig key. Coldcard and Passport write it as "p2wsh", ' +
        'with its path as "p2wsh_deriv".'
    )
  }
  if (typeof xfp !== 'string' || !/^[0-9a-fA-F]{8}$/.test(xfp)) {
    throw new KeyFileError(
      'This file has no master fingerprint ("xfp", eight hex digits), so its key cannot be ' +
        'given an origin, and a device restoring the quorum could not tell it holds it.'
    )
  }
  if (xfp === '00000000') {
    throw new KeyFileError("This file gives the master fingerprint as zero, which is nobody's.")
  }
  if (!P2WSH_DERIV.test(deriv)) {
    throw new KeyFileError(
      `This file puts its P2WSH key at ${JSON.stringify(deriv.slice(0, 40))}. A P2WSH ` +
        `multisig key is at m/48'/coin'/account'/2', with coin 0' or 1'.`
    )
  }
  if (!BASE58.test(key)) {
    throw new KeyFileError('This file\'s "p2wsh" is not an extended key.')
  }

  let written: string
  try {
    written = canonicalKeyExpression(`[${xfp}${deriv.slice(1)}]${key}`)
  } catch (err) {
    throw new KeyFileError(`This file's P2WSH key cannot be read: ${(err as Error).message}`)
  }
  const parsed = parseKeyExpression(written)
  const account = P2WSH_ORIGIN.exec(parsed.origin?.path ?? '')?.[1]
  if (parsed.kind !== 'extended' || account === undefined) {
    throw new KeyFileError('This file\'s "p2wsh" is not an extended key.')
  }

  // Where the key says it is, against where the file says it is. INV-KEYFILE-2.
  const raw = base58.decode(parsed.xpub)
  const depth = raw[4] ?? 0
  const child =
    (((raw[9] ?? 0) << 24) | ((raw[10] ?? 0) << 16) | ((raw[11] ?? 0) << 8) | (raw[12] ?? 0)) >>> 0
  if (depth !== 4 || child !== HARDENED_TWO) {
    const index = child >= 0x80000000 ? `${String(child - 0x80000000)}'` : String(child)
    throw new KeyFileError(
      `This file's P2WSH key is not the key at ${deriv}: it is ${String(depth)} ` +
        `step${depth === 1 ? '' : 's'} from a master key, the last one ${index}. Written under ` +
        `that path it would give the quorum ` +
        `an origin that is not the key's.`
    )
  }

  const stated = fields['account']
  if (stated !== undefined && stated !== account) {
    throw new KeyFileError(
      `This file disagrees with itself: it says account ${JSON.stringify(stated)} and its ` +
        `P2WSH key is account ${account}.`
    )
  }

  const described = fields['p2wsh_desc']
  if (described !== undefined) {
    if (
      typeof described !== 'string' ||
      !described.startsWith(DESC_OPEN) ||
      !described.endsWith(DESC_CLOSE)
    ) {
      throw new KeyFileError(
        'This file\'s "p2wsh_desc" is not the descriptor Coldcard writes beside the key.'
      )
    }
    let named: string
    try {
      named = canonicalKeyExpression(described.slice(DESC_OPEN.length, -DESC_CLOSE.length))
    } catch (err) {
      throw new KeyFileError(
        `This file's "p2wsh_desc" names a key that cannot be read: ${(err as Error).message}`
      )
    }
    if (named !== `${written}/0/*`) {
      throw new KeyFileError(
        'This file disagrees with itself: its "p2wsh_desc" names another key or origin than ' +
          'its "p2wsh" and "p2wsh_deriv". Export the key from the signer again.'
      )
    }
  }

  return written
}
