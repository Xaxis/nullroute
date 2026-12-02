/**
 * BIP-380 output descriptor parsing.
 *
 * Spec: core.descriptor.parse
 *
 * A descriptor says which scripts belong to a wallet. Everything downstream
 * rests on it: an output is labelled CHANGE only if its address re-derives from
 * a registered descriptor (INV-PSBT-2), and an input is signable only if its
 * script matches one (INV-PSBT-1). A parser that guesses is a parser that
 * eventually labels an attacker's address as change.
 *
 * So the rule throughout is: understand it exactly, or refuse it. There is no
 * lenient mode, no best-effort fallback, and no branch that returns a partial
 * parse. Unknown function names, trailing characters, malformed key origins and
 * out-of-range indices are all hard errors.
 *
 * This exists because @scure/btc-signer implements no part of BIP-380. That was
 * verified, not assumed.
 *
 * What is supported here is the single-signature surface of phase 2: pk, pkh,
 * wpkh, sh(wpkh), and tr key-path. The AST carries the multisig node types so
 * that phase 3 extends the evaluator rather than reshaping the parse tree, but
 * anything not yet evaluable is refused rather than silently accepted.
 */

import { hexToBytes } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base58 } from '@scure/base'
import { HDKey } from '@scure/bip32'
import * as btc from '@scure/btc-signer'
import { PubT, validatePubkey } from '@scure/btc-signer/utils.js'
import { toBtcNetwork } from '../address/address.js'
import { NETWORKS } from '../network/networks.js'
import { HARDENED_OFFSET, PathError, parsePath } from '../derive/path.js'
import { verifyChecksum } from './checksum.js'

export class DescriptorParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DescriptorParseError'
  }
}

/** Where a key came from, if the descriptor says. */
export interface KeyOrigin {
  /** Master key fingerprint, eight lowercase hex characters. */
  readonly fingerprint: string
  /** Canonical path from the master key to this key. */
  readonly path: string
}

/** A raw public key written directly into the descriptor. */
export interface RawKey {
  readonly kind: 'raw'
  readonly origin?: KeyOrigin
  readonly hex: string
  /** 32 for x-only, 33 for compressed, 65 for uncompressed. */
  readonly byteLength: number
}

/** An extended key, optionally with a derivation suffix. */
export interface ExtendedKey {
  readonly kind: 'extended'
  readonly origin?: KeyOrigin
  readonly xpub: string
  /**
   * Derivation applied to the extended key, canonicalised. Empty when the
   * descriptor names the key with no suffix.
   */
  readonly path: string
  /** True when the descriptor ends in `/*`, making it a range. */
  readonly ranged: boolean
  /**
   * BIP-389 multipath. When present the descriptor described `/<a;b>`, which
   * denotes two descriptors sharing everything else, conventionally receive and
   * change.
   */
  readonly multipath?: readonly number[]
}

export type KeyExpression = RawKey | ExtendedKey

/**
 * A taproot script tree: a leaf, or a branch of exactly two subtrees.
 *
 * BIP-386 writes a branch as `{A,B}` and allows arbitrary nesting. The shape is
 * part of the commitment, so it is preserved rather than normalised.
 */
export type TapTree = { readonly leaf: ScriptNode } | readonly [TapTree, TapTree]

export type ScriptNode =
  | { readonly kind: 'pk'; readonly key: KeyExpression }
  | { readonly kind: 'pkh'; readonly key: KeyExpression }
  | { readonly kind: 'wpkh'; readonly key: KeyExpression }
  | { readonly kind: 'combo'; readonly key: KeyExpression }
  | { readonly kind: 'sh'; readonly inner: ScriptNode }
  | { readonly kind: 'wsh'; readonly inner: ScriptNode }
  | {
      readonly kind: 'tr'
      /** The internal key, spent by the key path. */
      readonly key: KeyExpression
      /**
       * The script path, when the descriptor has one.
       *
       * A binary tree exactly as written. Shape matters: two descriptors with
       * the same leaves in a different tree shape commit to different merkle
       * roots and therefore different addresses, so this is never flattened.
       */
      readonly tree?: TapTree
    }
  | {
      readonly kind: 'multi' | 'sortedmulti' | 'multi_a' | 'sortedmulti_a'
      readonly threshold: number
      readonly keys: readonly KeyExpression[]
    }
  | { readonly kind: 'addr'; readonly address: string }
  | { readonly kind: 'raw'; readonly hex: string }

export interface Descriptor {
  readonly script: ScriptNode
  /** The descriptor without its checksum. */
  readonly body: string
  /** The checksum as written, when one was present. */
  readonly checksum: string | undefined
  readonly checksumValid: boolean
  /** True when any key in the descriptor is ranged. */
  readonly ranged: boolean
}

const FUNCTIONS = new Set([
  'pk',
  'pkh',
  'wpkh',
  'combo',
  'sh',
  'wsh',
  'tr',
  'multi',
  'sortedmulti',
  'multi_a',
  'sortedmulti_a',
  'addr',
  'raw',
])

const HEX = /^[0-9a-fA-F]+$/
const FINGERPRINT = /^[0-9a-fA-F]{8}$/

/**
 * Split a comma-separated argument list at the TOP level only.
 *
 * Nesting matters: `sh(wsh(multi(2,A,B)))` has one top-level argument, and a
 * naive split on commas would produce three. Bracket depth is tracked for the
 * same reason, since a key origin contains slashes and could contain a comma in
 * a malformed descriptor.
 */
function splitArguments(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let bracket = 0
  let brace = 0
  let current = ''

  for (const character of input) {
    if (character === '(') depth += 1
    else if (character === ')') depth -= 1
    else if (character === '[') bracket += 1
    else if (character === ']') bracket -= 1
    // Braces delimit a taproot script tree, whose branches are separated by
    // the same comma that separates arguments. Without this, tr(K,{a,b})
    // splits into three arguments and the tree is lost.
    else if (character === '{') brace += 1
    else if (character === '}') brace -= 1

    if (character === ',' && depth === 0 && bracket === 0 && brace === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += character
  }
  parts.push(current)
  return parts
}

/**
 * Refuse `H` as a hardened marker in a key expression. INV-DPARSE-3.
 *
 * BIP-380 writes a hardened step as `h` or `'`, and since bitcoin/bips
 * 3cc71d7c (July 2025) its test vectors list `[deadbeef/0H/0H/0H]` among the
 * invalid key expressions, which is what Bitcoin Core has always done. This
 * parser accepted `H` and normalised it, so it read descriptors that Core and
 * the BIP both refuse, and a quorum registered from one could not be imported
 * by a coordinator that follows either. parsePath still reads `H` in a plain
 * BIP-32 path, which BIP-380 does not govern; this is the descriptor rule.
 */
function refuseCapitalH(text: string, where: string): void {
  if (!text.includes('H')) return
  throw new DescriptorParseError(
    `${where} ${JSON.stringify(text)} marks a hardened step with H. BIP-380 allows only h ` +
      `or ', and Bitcoin Core refuses H.`
  )
}

/** Parse a `[fingerprint/path]` prefix, returning it and the remainder. */
function parseOrigin(input: string): { origin: KeyOrigin | undefined; rest: string } {
  if (!input.startsWith('[')) return { origin: undefined, rest: input }

  const close = input.indexOf(']')
  if (close === -1) {
    throw new DescriptorParseError(
      `Key origin is missing its closing bracket in ${JSON.stringify(input)}.`
    )
  }

  const inner = input.slice(1, close)
  const slash = inner.indexOf('/')
  const fingerprint = (slash === -1 ? inner : inner.slice(0, slash)).toLowerCase()

  if (!FINGERPRINT.test(fingerprint)) {
    throw new DescriptorParseError(
      `Key origin fingerprint ${JSON.stringify(fingerprint)} must be exactly 8 hex characters.`
    )
  }

  // The origin path is relative to the master key, so it is written without a
  // leading "m". parsePath wants one, and normalising here means both hardened
  // notations work exactly as they do everywhere else.
  const rawPath = slash === -1 ? '' : inner.slice(slash + 1)
  refuseCapitalH(rawPath, 'Key origin path')
  let path = 'm'
  if (rawPath.length > 0) {
    try {
      path = parsePath(`m/${rawPath}`).canonical
    } catch (err) {
      throw new DescriptorParseError(
        `Key origin path ${JSON.stringify(rawPath)} is not valid: ${(err as Error).message}`
      )
    }
  }

  return { origin: { fingerprint, path }, rest: input.slice(close + 1) }
}

/**
 * Parse the derivation suffix on an extended key.
 *
 * Handles a plain path, a trailing `/*` wildcard, and BIP-389 `/<a;b>`
 * multipath. Rejects anything else rather than ignoring it: a suffix nobody
 * understood is a descriptor describing scripts nobody enumerated.
 */
/**
 * An extended key is refused unless it really is one.
 *
 * WHAT THIS CLOSES. The prefix list above answers "does this start with four
 * letters we recognise", and that was the entire test. `xpub` on its own
 * parsed. So did `xpubTHISISNOTAKEYATALL`. So did a real key with one extra
 * character on the end, which is the interesting one, because the descriptor
 * checksum does not help: BIP-380 checksums the descriptor STRING, so every
 * one of those malformed keys has a perfectly valid descriptor checksum of its
 * own, and the error message offers it.
 *
 * Two consequences, and the second is the reason this is here rather than left
 * to fail downstream.
 *
 * The failure arrived late and somewhere else. `HDKey.fromExtendedKey` rejects
 * the key when an address is derived, so a user registering a quorum learned
 * their cosigner's key was mistyped at the point they tried to receive, with an
 * error from a library rather than from the thing that read the descriptor. The
 * rule at the top of this file is "understand it exactly, or refuse it".
 *
 * And it made the duplicate-key refusal avoidable. `keyPayload` in multisig.ts
 * decodes a key and compares the 74 bytes under the version, so that one key
 * spelled xpub and Zpub is recognised as one cosigner. Appending a character
 * changes every one of those bytes, so the same key listed twice, once with a
 * typo, is two distinct cosigners to that check: a 2-of-3 that is really a
 * 2-of-2, accepted because the second copy is no longer the same string.
 *
 * base58check, done here rather than with a library helper, because the four
 * trailing bytes are what distinguish a mistyped key from a key.
 */
function assertExtendedKey(value: string): void {
  let raw: Uint8Array
  try {
    raw = base58.decode(value)
  } catch {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(value.slice(0, 24))} starts like an extended key and is not ` +
        `valid base58.`
    )
  }

  // 4 version + 74 payload + 4 checksum.
  if (raw.length !== 82) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(value.slice(0, 24))} starts like an extended key and decodes to ` +
        `${String(raw.length)} bytes rather than 82. A character has been added or lost.`
    )
  }

  const body = raw.slice(0, 78)
  const expected = sha256(sha256(body)).slice(0, 4)
  const found = raw.slice(78)
  if (!expected.every((byte, index) => byte === found[index])) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(value.slice(0, 24))} has the right shape for an extended key and ` +
        `fails its own checksum, so it has been mistyped or altered. The four check bytes at ` +
        `the end exist to catch exactly this.`
    )
  }

  /*
   * A CHECKSUM PROVES TRANSCRIPTION, NOT THAT THE BYTES ARE A KEY. INV-DPARSE-3.
   *
   * BIP-32 test vector 5 lists extended keys every wallet must refuse, and six
   * of them begin "xpub" and carry a valid checksum: private key bytes under a
   * public version, a key byte of 04 or 01, a point not on the curve, and depth
   * zero with a parent fingerprint or child index. All six parsed here. The
   * library refused them later, when an address was derived, which is the late
   * failure the note above exists to prevent, and keyPayload compared them as
   * keys in the meantime.
   *
   * The version is checked against the public versions this parser reads, and
   * the key byte against the two that begin a compressed public key, before
   * the library sees it: with a 02 or 03 there the library takes the bytes as
   * a public key and its private version, given as 0, is never consulted. The
   * library then applies the rest of BIP-32 (the point, the depth-zero rule),
   * and it is the same call derive-key.ts makes, so what this accepts is what
   * derivation accepts.
   */
  const version =
    (((body[0] ?? 0) << 24) | ((body[1] ?? 0) << 16) | ((body[2] ?? 0) << 8) | (body[3] ?? 0)) >>> 0
  if (!STANDARD_VERSION.has(version)) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(value.slice(0, 24))} passes its checksum and its version bytes are ` +
        `not those of an extended public key this device reads.`
    )
  }
  if (body[45] !== 0x02 && body[45] !== 0x03) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(value.slice(0, 24))} passes its checksum and does not hold a ` +
        `compressed public key: its key data begins ${(body[45] ?? 0).toString(16).padStart(2, '0')} ` +
        `rather than 02 or 03. A 00 there is private key material under a public key's version.`
    )
  }
  try {
    HDKey.fromExtendedKey(value, { public: version, private: 0 })
  } catch (err) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(value.slice(0, 24))} passes its checksum and is not a valid BIP-32 ` +
        `extended public key: ${(err as Error).message}.`
    )
  }
}

function parseDerivation(suffix: string): {
  path: string
  ranged: boolean
  multipath: number[] | undefined
} {
  if (suffix.length === 0) return { path: '', ranged: false, multipath: undefined }
  refuseCapitalH(suffix, 'Derivation')

  let working = suffix
  let ranged = false
  if (working.endsWith('/*')) {
    ranged = true
    working = working.slice(0, -2)
  } else if (working.endsWith("/*'") || working.endsWith('/*h')) {
    // A hardened wildcard requires the private key to derive, so a descriptor
    // carrying only an xpub cannot enumerate it. Refused rather than accepted
    // and failed later at derivation time.
    throw new DescriptorParseError(
      'A hardened wildcard (/*h) cannot be derived from an extended public key.'
    )
  }

  let multipath: number[] | undefined
  const open = working.indexOf('<')
  if (open !== -1) {
    const close = working.indexOf('>')
    if (close === -1 || close < open) {
      throw new DescriptorParseError('Multipath is missing its closing angle bracket.')
    }
    // THE LAST STEP, OR REFUSED. BIP-389 lets <a;b> stand anywhere in a path,
    // but this parser keeps only which alternatives exist, not where they
    // were, and derivation substitutes the chosen one into the final step.
    // `A/<0;1>/7/*` therefore derived /0/0/* and /0/1/* instead of /0/7/*
    // and /1/7/*: valid addresses, silently the wrong ones. Every coordinator
    // this device reads writes the element last, so the position is refused
    // rather than supported.
    if (close !== working.length - 1 || working.slice(open + 1).includes('<')) {
      throw new DescriptorParseError(
        'A multipath element is read only as the last step before the wildcard, as in /<0;1>/*.'
      )
    }
    const options = working.slice(open + 1, close).split(';')
    if (options.length < 2) {
      throw new DescriptorParseError('Multipath must offer at least two alternatives.')
    }
    multipath = options.map((option) => {
      const hardened = /['h]$/.test(option)
      const digits = hardened ? option.slice(0, -1) : option
      if (!/^[0-9]+$/.test(digits)) {
        throw new DescriptorParseError(
          `Multipath element ${JSON.stringify(option)} is not a number.`
        )
      }
      const index = Number(digits)
      if (!Number.isSafeInteger(index) || index >= HARDENED_OFFSET) {
        throw new DescriptorParseError(`Multipath element ${option} is out of range.`)
      }
      return hardened ? index + HARDENED_OFFSET : index
    })
    // NO VALUE TWICE. INV-DPARSE-11. BIP-389 (line 50) does not allow a
    // repeated value in a tuple. `<1;1>` parsed, and its receive and change
    // branches derived the same addresses.
    if (new Set(multipath).size !== multipath.length) {
      throw new DescriptorParseError(
        `Multipath element <${options.join(';')}> names the same step twice. BIP-389 does not ` +
          `allow a repeated value.`
      )
    }
    // Replace the multipath element with a placeholder so the rest of the path
    // parses normally. The alternatives are carried separately.
    working = working.slice(0, open) + '0' + working.slice(close + 1)
  }

  let path = ''
  if (working.length > 0) {
    try {
      path = parsePath(`m${working}`).canonical
    } catch (err) {
      if (err instanceof PathError) {
        throw new DescriptorParseError(`Derivation ${JSON.stringify(suffix)}: ${err.message}`)
      }
      throw err
    }
  }

  return { path, ranged, multipath }
}

/** Parse one key expression: an optional origin followed by a key. */
export function parseKeyExpression(input: string): KeyExpression {
  const trimmed = input.trim()
  if (trimmed.length === 0) {
    throw new DescriptorParseError('Empty key expression.')
  }

  const { origin, rest } = parseOrigin(trimmed)
  if (rest.length === 0) {
    throw new DescriptorParseError('Key origin is present but no key follows it.')
  }

  // An extended key is base58 and starts with a recognised prefix. Everything
  // else must be raw hex; there is no third case, and a WIF private key is
  // deliberately not accepted, because a descriptor holding a private key has
  // no business on this device.
  /*
   * SLIP-132 prefixes, INCLUDING the capitalised ones.
   *
   * Ypub, Zpub, Upub and Vpub are the multisig variants: P2WSH-in-P2SH and
   * P2WSH, on mainnet and testnet. They were missing, so a coordinator export
   * for a P2WSH quorum, which is the commonest kind this device is for, was
   * refused with "neither an extended public key nor hex" and the user's only
   * route forward was to hand-edit the file. That is exactly the transcription
   * risk coordinator.ts exists to remove.
   *
   * Two other places in this package already assumed they parsed.
   * derive-key.ts reads the version bytes off the key rather than assuming the
   * network's, with a comment saying "coordinators legitimately emit xpub,
   * ypub, Zpub and tpub for the same wallet"; and findOwnKey compares the
   * version-stripped payload, so membership has always been prefix-agnostic.
   * The gate here was the only thing in the way.
   *
   * Safe because the prefix carries no key material: the same 74 bytes derive
   * identical public keys whatever four precede them, and what makes a testnet
   * address testnet is the address encoding downstream.
   */
  const prefix = rest.slice(0, 4)
  const isExtended = [
    'xpub',
    'ypub',
    'zpub',
    'Ypub',
    'Zpub',
    'tpub',
    'upub',
    'vpub',
    'Upub',
    'Vpub',
  ].includes(prefix)

  if (isExtended) {
    const slash = rest.indexOf('/')
    const xpub = slash === -1 ? rest : rest.slice(0, slash)
    const suffix = slash === -1 ? '' : rest.slice(slash)
    assertExtendedKey(xpub)
    const { path, ranged, multipath } = parseDerivation(suffix)

    return {
      kind: 'extended',
      ...(origin === undefined ? {} : { origin }),
      xpub,
      path,
      ranged,
      ...(multipath === undefined ? {} : { multipath }),
    }
  }

  if (rest.startsWith('xprv') || rest.startsWith('tprv')) {
    throw new DescriptorParseError(
      'This descriptor contains an extended PRIVATE key. nullroute does not accept private ' +
        'key material in a descriptor: descriptors are for describing which scripts belong to ' +
        'a wallet, and a key belongs in the encrypted store.'
    )
  }

  if (!HEX.test(rest)) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(rest.slice(0, 24))} is neither an extended public key nor hex.`
    )
  }

  // Counted in hex characters, because an odd count is no number of bytes:
  // one character was reported as "got 0.5".
  if (![64, 66, 130].includes(rest.length)) {
    throw new DescriptorParseError(
      `A raw key is 64 hex characters (x-only), 66 (compressed) or 130 (uncompressed), and ` +
        `this one is ${String(rest.length)}.`
    )
  }
  const byteLength = rest.length / 2
  // Read to confirm it is a point on the curve, and discarded: the descriptor
  // keeps the canonical lowercase text. Bitcoin Core refuses a key that is
  // not a point ("Pubkey is invalid") and a hybrid one; this parser read only
  // the length, and the key then failed in address derivation with the curve
  // library's own message (INV-DPARSE-14, found by the parser fuzz test).
  const bytes = hexToBytes(rest)
  if (byteLength === 65 && (bytes[0] === 0x06 || bytes[0] === 0x07)) {
    throw new DescriptorParseError(
      `Key ${JSON.stringify(rest.slice(0, 24))}... is a hybrid public key, which ` +
        `descriptors do not allow. Export the key compressed.`
    )
  }
  try {
    validatePubkey(bytes, byteLength === 32 ? PubT.schnorr : PubT.ecdsa)
  } catch (err) {
    if (err instanceof TypeError) throw err
    throw new DescriptorParseError(
      `Key ${JSON.stringify(rest.slice(0, 24))}... is not a public key: it is not a ` +
        `point on the curve. Check that it was copied whole.`
    )
  }

  return {
    kind: 'raw',
    ...(origin === undefined ? {} : { origin }),
    hex: rest.toLowerCase(),
    byteLength,
  }
}

function parseThreshold(raw: string, keyCount: number, fn: string): number {
  if (!/^[0-9]+$/.test(raw)) {
    throw new DescriptorParseError(`${fn} threshold ${JSON.stringify(raw)} is not a number.`)
  }
  const threshold = Number(raw)
  if (threshold < 1 || threshold > keyCount) {
    throw new DescriptorParseError(
      `${fn} threshold ${String(threshold)} is out of range for ${String(keyCount)} keys.`
    )
  }
  return threshold
}

/** Parse a script expression, recursively. */
function parseScript(input: string): ScriptNode {
  const trimmed = input.trim()
  const open = trimmed.indexOf('(')

  if (open === -1 || !trimmed.endsWith(')')) {
    throw new DescriptorParseError(
      `${JSON.stringify(trimmed.slice(0, 32))} is not a script expression. ` +
        `A descriptor is a function call such as wpkh(...).`
    )
  }

  const fn = trimmed.slice(0, open)
  const args = trimmed.slice(open + 1, -1)

  if (!FUNCTIONS.has(fn)) {
    throw new DescriptorParseError(
      `Unknown descriptor function ${JSON.stringify(fn)}. Refusing to guess what it means.`
    )
  }

  const parts = splitArguments(args)

  switch (fn) {
    case 'pk':
    case 'pkh':
    case 'wpkh':
    case 'combo': {
      if (parts.length !== 1) {
        throw new DescriptorParseError(
          `${fn}() takes exactly one key, got ${String(parts.length)} arguments.`
        )
      }
      const only = parts[0]
      if (only === undefined) throw new DescriptorParseError(`${fn}() has no argument.`)
      return { kind: fn, key: parseKeyExpression(only) }
    }

    case 'tr': {
      // BIP-386: tr(KEY) is key path only, tr(KEY, TREE) adds a script path.
      if (parts.length < 1 || parts.length > 2) {
        throw new DescriptorParseError(
          `tr() takes an internal key and an optional script tree, got ` +
            `${String(parts.length)} arguments.`
        )
      }
      const internal = parts[0]
      if (internal === undefined) throw new DescriptorParseError('tr() has no internal key.')
      const key = parseKeyExpression(internal)
      const treeArgument = parts[1]
      if (treeArgument === undefined) return { kind: 'tr', key }
      return { kind: 'tr', key, tree: parseTapTree(treeArgument) }
    }

    case 'sh':
    case 'wsh': {
      if (parts.length !== 1) {
        throw new DescriptorParseError(`${fn}() takes exactly one inner script.`)
      }
      const only = parts[0]
      if (only === undefined) throw new DescriptorParseError(`${fn}() has no argument.`)
      return { kind: fn, inner: parseScript(only) }
    }

    case 'multi':
    case 'sortedmulti':
    case 'multi_a':
    case 'sortedmulti_a': {
      if (parts.length < 2) {
        throw new DescriptorParseError(`${fn}() needs a threshold and at least one key.`)
      }
      const [thresholdRaw, ...keyParts] = parts
      if (thresholdRaw === undefined) throw new DescriptorParseError(`${fn}() has no threshold.`)
      const keys = keyParts.map((part) => parseKeyExpression(part))
      return { kind: fn, threshold: parseThreshold(thresholdRaw.trim(), keys.length, fn), keys }
    }

    case 'addr': {
      const only = parts[0]
      if (parts.length !== 1 || only === undefined || only.trim().length === 0) {
        throw new DescriptorParseError('addr() takes exactly one address.')
      }
      return { kind: 'addr', address: only.trim() }
    }

    case 'raw': {
      const only = parts[0]
      if (parts.length !== 1 || only === undefined || !HEX.test(only.trim())) {
        throw new DescriptorParseError('raw() takes exactly one hex script.')
      }
      return { kind: 'raw', hex: only.trim().toLowerCase() }
    }

    default:
      throw new DescriptorParseError(`Unhandled descriptor function ${JSON.stringify(fn)}.`)
  }
}

/** True when any key in the tree is ranged. */
function isRanged(node: ScriptNode): boolean {
  switch (node.kind) {
    case 'pk':
    case 'pkh':
    case 'wpkh':
    case 'combo':
      return node.key.kind === 'extended' && node.key.ranged
    case 'tr': {
      if (node.key.kind === 'extended' && node.key.ranged) return true
      // The script path counts. A tr() whose internal key is fixed but whose
      // leaves are ranged is a ranged descriptor, and treating it as fixed
      // would derive one address for a whole wallet.
      if (node.tree === undefined) return false
      return tapTreeLeaves(node.tree).some((leaf) => isRanged(leaf))
    }
    case 'sh':
    case 'wsh':
      return isRanged(node.inner)
    case 'multi':
    case 'sortedmulti':
    case 'multi_a':
    case 'sortedmulti_a':
      return node.keys.some((key) => key.kind === 'extended' && key.ranged)
    case 'addr':
    case 'raw':
      return false
  }
}

export interface ParseOptions {
  /**
   * Accept a descriptor with no checksum or a wrong one.
   *
   * Defaults to false, and should stay false anywhere a descriptor arrives from
   * outside. The checksum is the only defence against a transcription error,
   * and a single wrong character otherwise yields a valid descriptor for a
   * DIFFERENT wallet.
   */
  readonly allowBadChecksum?: boolean
}

/**
 * Parse a descriptor, verifying its checksum.
 *
 * Throws on anything not understood exactly. There is no partial parse: a
 * descriptor decides which scripts belong to the wallet, and a parser that
 * guesses eventually labels someone else's address as change.
 */
export function parseDescriptor(input: string, options: ParseOptions = {}): Descriptor {
  const trimmed = input.trim()
  if (trimmed.length === 0) throw new DescriptorParseError('Empty descriptor.')

  const verdict = verifyChecksum(trimmed)
  if (!verdict.valid && options.allowBadChecksum !== true) {
    throw new DescriptorParseError(
      verdict.provided === undefined
        ? `Descriptor has no checksum. Expected "#${verdict.expected}". ` +
            `The checksum is the only defence against a mistyped character, and a single wrong ` +
            `character produces a valid descriptor for a different wallet.`
        : `Descriptor checksum is "${verdict.provided}" but should be "${verdict.expected}". ` +
            `Something was transcribed incorrectly. Do not use this descriptor.`
    )
  }

  const script = parseScript(verdict.body)

  /*
   * ONE TUPLE LENGTH PER DESCRIPTOR. INV-DPARSE-11.
   *
   * BIP-389 (line 49): every multipath element in a descriptor offers the same
   * number of values, because the descriptor stands for that many descriptors,
   * the first taking each element's first value, and so on. Each key was parsed
   * on its own, so `<0;1>` beside `<0;1;2>` parsed, and derivation took the
   * first two values of each: addresses from a descriptor the BIP lists as
   * invalid, which a coordinator that follows it will not import. Both of the
   * BIP's vectors for this are refused earlier, for an element before the last
   * step, so neither reached the rule; the vector test runs them without that.
   */
  const tuples = new Set(
    descriptorKeys(script).flatMap((key) =>
      key.kind === 'extended' && key.multipath !== undefined ? [key.multipath.length] : []
    )
  )
  if (tuples.size > 1) {
    throw new DescriptorParseError(
      `This descriptor's multipath elements offer ${[...tuples].join(' and ')} values. BIP-389 ` +
        `requires the same number in every one, since the descriptor stands for that many ` +
        `descriptors.`
    )
  }

  checkPlacement(script, 'top', { wsh: false, tr: false })

  return {
    script,
    body: verdict.body,
    checksum: verdict.provided,
    checksumValid: verdict.valid,
    ranged: isRanged(script),
  }
}

/*
 * WHERE A SCRIPT MAY SIT, AND WHICH KEYS IT MAY HOLD. INV-DPARSE-12.
 *
 * Each BIP that defines an expression says where it may appear and what keys
 * it may contain, and a descriptor that breaks either rule is invalid: BIPs 381
 * to 387 publish thirty nine invalid descriptors. This parser used to leave
 * placement to the evaluator, which refused twenty two of them, but only on
 * the paths that evaluate. The descriptor.parse method reported them as
 * parsed, and the refusal held only while every route to an address went
 * through one function. Checked here, an invalid descriptor stops at the
 * boundary, whatever reads it next.
 *
 * The table is the BIPs' own sentences: pk() "can be used in any context"
 * (381); pkh() at the top or inside sh() or wsh() (381); sh() "only as a top
 * level expression" (381); wpkh() and wsh() at the top or inside sh() (382);
 * multi() and sortedmulti() at the top or inside sh() or wsh() (383); combo(),
 * raw() and addr() top level only (384, 385); tr() top level only (386);
 * multi_a() and sortedmulti_a() "only inside of a tr() descriptor" (387).
 */
type Placement = 'top' | 'sh' | 'wsh' | 'tr'

const PLACES: Readonly<Record<ScriptNode['kind'], readonly Placement[]>> = {
  pk: ['top', 'sh', 'wsh', 'tr'],
  pkh: ['top', 'sh', 'wsh'],
  sh: ['top'],
  wpkh: ['top', 'sh'],
  wsh: ['top', 'sh'],
  multi: ['top', 'sh', 'wsh'],
  sortedmulti: ['top', 'sh', 'wsh'],
  combo: ['top'],
  raw: ['top'],
  addr: ['top'],
  tr: ['top'],
  multi_a: ['tr'],
  sortedmulti_a: ['tr'],
}

const AT: Readonly<Record<Placement, string>> = {
  top: 'at the top level',
  sh: 'inside sh()',
  wsh: 'inside wsh()',
  tr: 'inside tr()',
}

/** BIP-383: a bare P2SH redeem script is one script element, at most 520 bytes. */
const MAX_SCRIPT_ELEMENT = 520

function keyBytes(key: KeyExpression): number {
  return key.kind === 'raw' ? key.byteLength : 33
}

/**
 * BIP-382: only compressed keys under wpkh() and anywhere under wsh(). BIP-386:
 * no uncompressed key under tr(), and an x-only key, which has no parity, only
 * there.
 */
function checkKeys(
  keys: readonly KeyExpression[],
  fn: string,
  under: { readonly wsh: boolean; readonly tr: boolean }
): void {
  for (const key of keys) {
    if (key.kind !== 'raw') continue
    if (key.byteLength === 65 && (fn === 'wpkh' || under.wsh || under.tr)) {
      throw new DescriptorParseError(
        `An uncompressed key cannot go ${fn === 'wpkh' ? 'in wpkh()' : under.tr ? 'under tr()' : 'under wsh()'}. ` +
          `${under.tr ? 'BIP-386' : 'BIP-382'} allows only ${under.tr ? 'x-only and compressed' : 'compressed'} keys there.`
      )
    }
    if (key.byteLength === 32 && !under.tr) {
      throw new DescriptorParseError(
        'An x-only key can only go under tr(). BIP-386 defines it there and nowhere else.'
      )
    }
  }
}

function checkPlacement(
  node: ScriptNode,
  at: Placement,
  under: { readonly wsh: boolean; readonly tr: boolean }
): void {
  const allowed = PLACES[node.kind]
  if (!allowed.includes(at)) {
    throw new DescriptorParseError(
      `${node.kind}() cannot go ${AT[at]}. It is allowed only ` +
        `${allowed.map((place) => AT[place]).join(' or ')}.`
    )
  }
  switch (node.kind) {
    case 'pk':
    case 'pkh':
    case 'wpkh':
    case 'combo':
      checkKeys([node.key], node.kind, under)
      return
    case 'sh':
      checkPlacement(node.inner, 'sh', under)
      return
    case 'wsh':
      checkPlacement(node.inner, 'wsh', { ...under, wsh: true })
      return
    case 'tr': {
      const inside = { ...under, tr: true }
      checkKeys([node.key], 'tr', inside)
      if (node.tree !== undefined) {
        for (const leaf of tapTreeLeaves(node.tree)) checkPlacement(leaf, 'tr', inside)
      }
      return
    }
    case 'multi':
    case 'sortedmulti': {
      checkKeys(node.keys, node.kind, under)
      // BIP-383's limits on n: three keys bare, a 520-byte redeem script in
      // sh(), twenty in wsh().
      const n = node.keys.length
      if (at === 'top' && n > 3) {
        throw new DescriptorParseError(
          `${node.kind}() at the top level takes at most 3 keys, got ${String(n)}. BIP-383.`
        )
      }
      if (at === 'sh') {
        const size = 3 + node.keys.reduce((sum, key) => sum + 1 + keyBytes(key), 0)
        if (size > MAX_SCRIPT_ELEMENT) {
          throw new DescriptorParseError(
            `${node.kind}() with ${String(n)} keys makes a ${String(size)}-byte redeem script, ` +
              `which will not fit in a bare P2SH redeem script of at most ` +
              `${String(MAX_SCRIPT_ELEMENT)} bytes. BIP-383.`
          )
        }
      }
      if (at === 'wsh' && n > 20) {
        throw new DescriptorParseError(
          `${node.kind}() inside wsh() takes at most 20 keys, got ${String(n)}. BIP-383.`
        )
      }
      return
    }
    case 'multi_a':
    case 'sortedmulti_a':
      checkKeys(node.keys, node.kind, under)
      return
    case 'addr': {
      // BIP-385: addr(ADDR) names an address. Valid when it decodes on any
      // network this device knows; the network that applies is the
      // evaluator's question, not the parser's. A decode failure is the
      // answer here, so it is caught rather than propagated.
      const decodes = Object.values(NETWORKS).some((network) => {
        try {
          btc.Address(toBtcNetwork(network)).decode(node.address)
          return true
        } catch {
          return false
        }
      })
      if (!decodes) {
        throw new DescriptorParseError(
          `addr(${node.address}) does not name a Bitcoin address on any network.`
        )
      }
      return
    }
    case 'raw':
      return
  }
}

/** Every key expression in a descriptor, in order. */
/**
 * Parse a taproot script tree.
 *
 * `{A,B}` is a branch; anything else is a leaf script. A branch has exactly two
 * children, which is not a stylistic rule: the merkle construction in BIP-341
 * is binary, and `{A,B,C}` has no defined commitment, so it is refused rather
 * than silently re-associated into a shape the writer did not choose.
 */
function parseTapTree(input: string): TapTree {
  const trimmed = input.trim()

  if (!trimmed.startsWith('{')) {
    return { leaf: parseScript(trimmed) }
  }
  if (!trimmed.endsWith('}')) {
    throw new DescriptorParseError('A taproot script tree branch is missing its closing brace.')
  }

  const children = splitArguments(trimmed.slice(1, -1))
  if (children.length !== 2) {
    throw new DescriptorParseError(
      `A taproot tree branch takes exactly two subtrees, got ${String(children.length)}. ` +
        `The merkle construction is binary, so {A,B,C} has no defined commitment.`
    )
  }
  const [left, right] = children
  if (left === undefined || right === undefined) {
    throw new DescriptorParseError('A taproot tree branch has an empty subtree.')
  }
  return [parseTapTree(left), parseTapTree(right)] as const
}

/** Every leaf of a taproot script tree, left to right. */
export function tapTreeLeaves(tree: TapTree): ScriptNode[] {
  if (Array.isArray(tree)) {
    const [left, right] = tree as readonly [TapTree, TapTree]
    return [...tapTreeLeaves(left), ...tapTreeLeaves(right)]
  }
  return [(tree as { readonly leaf: ScriptNode }).leaf]
}

export function descriptorKeys(node: ScriptNode): KeyExpression[] {
  switch (node.kind) {
    case 'pk':
    case 'pkh':
    case 'wpkh':
    case 'combo':
      return [node.key]
    case 'tr':
      return node.tree === undefined
        ? [node.key]
        : [node.key, ...tapTreeLeaves(node.tree).flatMap((leaf) => descriptorKeys(leaf))]
    case 'sh':
    case 'wsh':
      return descriptorKeys(node.inner)
    case 'multi':
    case 'sortedmulti':
    case 'multi_a':
    case 'sortedmulti_a':
      return [...node.keys]
    case 'addr':
    case 'raw':
      return []
  }
}

/**
 * The SLIP-132 version bytes, and the BIP-32 standard each one stands in for.
 *
 * ypub, zpub, Ypub and Zpub are the same key as xpub under a different
 * four-byte prefix, and likewise upub to Vpub for tpub. They are not valid in
 * a descriptor: BIP-380 writes xpub and tpub, and Bitcoin Core refuses the
 * others. Values from SLIP-0132's registry of HD version bytes.
 */
const STANDARD_VERSION: ReadonlyMap<number, number> = new Map([
  // mainnet: xpub, ypub, zpub, Ypub, Zpub
  [0x0488b21e, 0x0488b21e],
  [0x049d7cb2, 0x0488b21e],
  [0x04b24746, 0x0488b21e],
  [0x0295b43f, 0x0488b21e],
  [0x02aa7ed3, 0x0488b21e],
  // test networks: tpub, upub, vpub, Upub, Vpub
  [0x043587cf, 0x043587cf],
  [0x044a5262, 0x043587cf],
  [0x045f1cf6, 0x043587cf],
  [0x024289ef, 0x043587cf],
  [0x02575483, 0x043587cf],
])

/** An extended public key rewritten under its network's standard prefix. */
function standardPrefix(extended: string): string {
  const raw = base58.decode(extended)
  const version =
    ((raw[0] ?? 0) << 24) | ((raw[1] ?? 0) << 16) | ((raw[2] ?? 0) << 8) | (raw[3] ?? 0)
  const standard = STANDARD_VERSION.get(version >>> 0)
  if (standard === undefined || standard === version >>> 0) return extended
  const body = raw.slice(0, 78)
  body.set([
    (standard >>> 24) & 0xff,
    (standard >>> 16) & 0xff,
    (standard >>> 8) & 0xff,
    standard & 0xff,
  ])
  const out = new Uint8Array(82)
  out.set(body)
  out.set(sha256(sha256(body)).slice(0, 4), 78)
  return base58.encode(out)
}

/**
 * One key expression, written the way every device would write it.
 *
 * WHY THIS EXISTS. BIP-380 says a hardened step may be spelled `'` or `h` (it
 * lists `H` as invalid, and the parser refuses it), and BIP-32 fingerprints are
 * hex, which is case-insensitive. The parser already knows this:
 * `[73C5DA0A/48h/0h/0h/2h]xpub…` and
 * `[73c5da0a/48'/0'/0'/2']xpub…` parse to byte-identical objects, which is
 * INV-DPARSE-2.
 *
 * assembleQuorum did not use it. It sorted the keys canonically and then wrote
 * each one out as the user had TYPED it, so the same 2-of-3 assembled on three
 * devices produced three descriptors and three checksums: jjr083g6, ywnhl0n9
 * and 9dpw2jny, measured. docs/USING.md ("Multisig") tells people a checksum difference
 * means a different wallet, so two co-signers who spell their paths differently
 * are told to stop, and they are looking at the same wallet.
 *
 * ROUND TRIPPED RATHER THAN TRUSTED. The canonical text is re-parsed and
 * compared to what the original parsed to, and a mismatch throws. Rewriting a
 * descriptor is exactly the operation where a clever normalisation that changes
 * the meaning would be worst: this device would register a quorum that derives
 * different addresses and report a matching checksum for it. Emitting nothing
 * is safe, emitting something subtly different is not.
 */
export function canonicalKeyExpression(text: string): string {
  const trimmed = text.trim()
  const key = parseKeyExpression(trimmed)

  // The origin comes from the parse, which lowercased the fingerprint and
  // canonicalised the path. `path` is "m/48'/0'/0'/2'", and the bracket form
  // omits the leading m.
  const origin =
    key.origin === undefined ? '' : `[${key.origin.fingerprint}${key.origin.path.slice(1)}]`

  const typed = key.kind === 'extended' ? key.xpub : key.hex
  // THE STANDARD PREFIX, not the one typed. The same three keys assembled
  // with one written as Zpub gave a different checksum from the same keys as
  // xpub, while deriving the same addresses, and docs/USING.md ("Multisig") tells a user
  // that a checksum difference means a different wallet. It also produced a
  // descriptor Bitcoin Core refuses to import.
  const material = key.kind === 'extended' ? standardPrefix(typed) : typed
  const afterOrigin = trimmed.startsWith('[') ? trimmed.slice(trimmed.indexOf(']') + 1) : trimmed

  /*
   * The suffix is taken from the text rather than rebuilt from the parse,
   * because the parse does not keep enough to rebuild it: a multipath element
   * is replaced by a literal `0` at its position in `path`, and nothing records
   * which `0` it was. Only the hardened marker is rewritten, which is the one
   * thing in a suffix that has two spellings. The round trip below is what
   * makes taking it from the text safe.
   */
  const suffix = afterOrigin.slice(typed.length).replace(/(\d)h(?=$|[/>;])/g, "$1'")

  const canonical = `${origin}${material}${suffix}`
  // The guard compares against the typed key with only its prefix replaced:
  // the prefix is the one thing this is allowed to change.
  const expected = key.kind === 'extended' ? { ...key, xpub: material } : key
  if (JSON.stringify(parseKeyExpression(canonical)) !== JSON.stringify(expected)) {
    throw new DescriptorParseError(
      `Rewriting ${JSON.stringify(trimmed.slice(0, 32))} into canonical form changed what it ` +
        `means. Refusing to use it: a descriptor that derives different addresses under a ` +
        `matching checksum is worse than one this device will not assemble.`
    )
  }
  return canonical
}
