/**
 * Addresses from a multisig descriptor.
 *
 * Spec: core.descriptor.multisig
 *
 * The descriptor parser already understands `wsh(sortedmulti(...))`. This turns
 * one into addresses, which is the part that decides whether the device can
 * check its own change, and therefore the part that decides whether a multisig
 * wallet is safe to use here at all.
 *
 * KEY ORDER IS THE WHOLE PROBLEM. `multi` uses the order written in the
 * descriptor; `sortedmulti` sorts the derived public keys lexicographically at
 * every index, per BIP-67. They produce different scripts and therefore
 * different addresses from the same keys, and nothing about an address says
 * which was meant. Getting this wrong does not throw: it silently produces a
 * wallet whose addresses nobody else agrees with, and the failure surfaces when
 * a coordinator sends funds somewhere the device cannot see them.
 *
 * The sort is on the DERIVED key at each index, not on the parent xpubs.
 * Sorting parents once would be cheaper and is wrong, because lexicographic
 * order is not preserved through derivation: two cosigners can swap places
 * between index 4 and index 5. That is the single most common way to get
 * sortedmulti subtly wrong, so it is asserted in the tests rather than assumed.
 */

import * as btc from '@scure/btc-signer'
import { base58 } from '@scure/base'
import { type Network } from '../network/networks.js'
import { keysAt } from './derive-key.js'
import { taprootQuorum } from './taproot.js'
import {
  DescriptorParseError,
  type Descriptor,
  type KeyExpression,
  type ScriptNode,
} from './parse.js'

/** The shapes this device will derive. Anything else is refused. */
export type MultisigKind = 'wsh' | 'sh-wsh' | 'sh'

/**
 * The most keys this device can put in a multisig script.
 *
 * THE LIMIT IS OURS, NOT BITCOIN'S, and that distinction is the whole reason
 * this is written down rather than left as a number. OP_CHECKMULTISIG takes up
 * to 20 public keys, and three places in this repository said 20 and called it
 * the consensus limit. @scure/btc-signer's script writer refuses above 16,
 * which is the encoder every address on this device goes through.
 *
 * So a 17 to 20 key quorum assembled cleanly, parsed cleanly, and then threw
 * `Writer(): OutScript/multisig: invalid params` out of deriveMultisigAddresses
 * the first time anybody asked it for an address. That is a library's internal
 * text naming nothing the user did, arriving after the descriptor has already
 * gone to a coordinator, which is the point of assembling one. A quorum whose
 * addresses this device cannot derive is a quorum it cannot check an address
 * against, and checking the address is what the device is for.
 *
 * Refusing at 17 up front is the honest version of a limit we have. Writing
 * the script by hand to get past it is not available: CLAUDE.md rules out both
 * inventing the encoding and taking another dependency for it.
 */
export const MAX_MULTISIG_KEYS = 16

export interface MultisigShape {
  readonly kind: MultisigKind
  readonly threshold: number
  readonly total: number
  /** True when the keys are sorted at each index, per BIP-67. */
  readonly sorted: boolean
  readonly keys: readonly KeyExpression[]
}

export interface MultisigAddress {
  readonly address: string
  /** The index within the branch, not a full path: cosigners differ in path. */
  readonly index: number
  /** Derived public keys in the order they appear in the script. */
  readonly pubkeys: readonly string[]
}

export interface DeriveMultisigOptions {
  readonly network: Network
  /** Which branch. Applied only when the descriptor is multipath or ranged. */
  readonly change?: boolean
  readonly start?: number
  readonly count?: number
}

/**
 * Recognise the multisig shape of a descriptor, or say why not.
 *
 * Deliberately narrow. A descriptor this device does not fully understand must
 * be refused rather than approximated, because the consequence of a near miss
 * is a wallet whose addresses are not the ones the quorum agreed on.
 */
export function multisigShape(descriptor: Descriptor): MultisigShape {
  const { script } = descriptor

  const inner = (node: ScriptNode): ScriptNode => node

  let kind: MultisigKind
  let body: ScriptNode

  if (script.kind === 'wsh') {
    kind = 'wsh'
    body = inner(script.inner)
  } else if (script.kind === 'sh' && script.inner.kind === 'wsh') {
    kind = 'sh-wsh'
    body = inner(script.inner.inner)
  } else if (script.kind === 'sh') {
    kind = 'sh'
    body = inner(script.inner)
  } else if (script.kind === 'multi' || script.kind === 'sortedmulti') {
    // Bare multisig, which BIP-383 allows at the top level (the parser already
    // refuses a bare multi_a). It was refused as "a sortedmulti descriptor,
    // not a multisig one", which contradicts itself; the parser fuzz test
    // found it (INV-MULTI-5).
    throw new DescriptorParseError(
      `That is a bare ${script.kind}() with nothing around it. This device registers a ` +
        `quorum only inside wsh(...), sh(wsh(...)) or sh(...).`
    )
  } else {
    throw new DescriptorParseError(
      `This is a ${script.kind} descriptor, not a multisig one. Expected wsh(...), ` +
        `sh(wsh(...)) or sh(...).`
    )
  }

  // The second sentence said taproot multisig was "not supported by this
  // device yet", which stopped being true when taproot.ts derived it. BIP-387
  // lists sh(multi_a()) and wsh(multi_a()) as invalid, and this is their refusal.
  if (body.kind !== 'multi' && body.kind !== 'sortedmulti') {
    throw new DescriptorParseError(
      `Expected multi() or sortedmulti() inside, found ${body.kind}. ` +
        `Taproot multisig, multi_a() or sortedmulti_a(), goes under tr() only (BIP-387).`
    )
  }

  const total = body.keys.length
  if (body.threshold < 1 || body.threshold > total) {
    throw new DescriptorParseError(
      `A ${String(body.threshold)}-of-${String(total)} quorum is not satisfiable.`
    )
  }
  /*
   * COMPRESSED KEYS ONLY UNDER wsh(). INV-MULTI-14.
   *
   * BIP-382: every key under wsh() must produce a compressed public key, and it
   * lists wsh(pk()) over an uncompressed key as invalid. A spend from a witness
   * script holding one is non-standard, so ordinary nodes will not relay it,
   * and funds received at its address are stuck until a miner includes the
   * spend by hand. The parser accepts a 65-byte key anywhere and
   * @scure/btc-signer builds the script without complaint, so wsh(multi()) and
   * sh(wsh(multi())) over one derived an address. Bare sh() is legacy script,
   * where an uncompressed key is standard, so it keeps them.
   */
  if (kind !== 'sh' && body.keys.some((key) => key.kind === 'raw' && key.byteLength === 65)) {
    throw new DescriptorParseError(
      `An uncompressed public key cannot go under wsh(). BIP-382 requires compressed keys in a ` +
        `witness script, because a spend that reveals an uncompressed one is non-standard.`
    )
  }
  /*
   * BARE sh() ONLY, and this said `kind !== 'wsh'`.
   *
   * The reasoning in the sentence is right and the condition did not match it.
   * In a bare sh() the redeem script IS the multisig script, so 16 keys is 547
   * bytes against a 520 byte push limit and the output cannot be spent.
   * @scure refuses to build one, which is the check behind this one.
   *
   * In sh(wsh(...)) the redeem script is the 34 byte witness program and the
   * multisig script is the WITNESS script, which is bounded at 3600 bytes by
   * policy rather than 520. Measured: sh(wsh()) over 16 keys has a 34 byte
   * redeem script. So this refused a shape that spends perfectly well, and did
   * it while telling the user to "use wsh() for more than 15" about a
   * descriptor that was already inside a wsh.
   *
   * It also meant the device refused to parse a descriptor it had just built:
   * assembleQuorum writes sh(wsh(sortedmulti(...))) without this bound.
   */
  if (kind === 'sh' && total > 15) {
    throw new DescriptorParseError(
      `${String(total)} keys will not fit in a bare P2SH redeem script, which is limited to ` +
        `520 bytes. Use wsh() or sh(wsh()) for more than 15.`
    )
  }
  if (total > MAX_MULTISIG_KEYS) {
    throw new DescriptorParseError(
      `${String(total)} keys is more than this device can build a script for. See ` +
        `MAX_MULTISIG_KEYS: the limit is this device's, not Bitcoin's.`
    )
  }

  return {
    kind,
    threshold: body.threshold,
    total,
    sorted: body.kind === 'sortedmulti',
    keys: body.keys,
  }
}

/** Lexicographic order on the compressed encoding, per BIP-67. */
function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length)
  for (let i = 0; i < length; i += 1) {
    const left = a[i] ?? 0
    const right = b[i] ?? 0
    if (left !== right) return left - right
  }
  return a.length - b.length
}

/**
 * Derive addresses from a multisig descriptor.
 *
 * Every address is built from keys derived at that exact index. Nothing is
 * cached across indexes and no ordering is reused, because for `sortedmulti`
 * the order can differ from one index to the next.
 */
export function deriveMultisigAddresses(
  descriptor: Descriptor,
  options: DeriveMultisigOptions
): MultisigAddress[] {
  const shape = multisigShape(descriptor)
  const { network } = options
  const change = options.change ?? false
  const start = options.start ?? 0
  const count = options.count ?? 20

  if (count < 0 || count > 1000) {
    throw new DescriptorParseError(`Refusing to derive ${String(count)} addresses.`)
  }

  // Each key's branch once, not once per address (INV-DESC-13).
  const at = keysAt(change)
  const out: MultisigAddress[] = []
  for (let i = 0; i < count; i += 1) {
    const index = start + i
    const derived = shape.keys.map((key) => at(key, index))

    // Sorted per index, on the derived keys. See the note at the top of this
    // file: sorting the parent xpubs once would be wrong.
    const ordered = shape.sorted ? [...derived].sort(compareBytes) : derived

    const multisig = btc.p2ms(shape.threshold, ordered)
    const payment =
      shape.kind === 'wsh'
        ? btc.p2wsh(multisig, network)
        : shape.kind === 'sh-wsh'
          ? btc.p2sh(btc.p2wsh(multisig, network), network)
          : btc.p2sh(multisig, network)

    // The library types `address` as always present for these payment kinds,
    // so there is no undefined branch to guard. p2ms, p2wsh and p2sh all
    // produce an address by construction.
    out.push({
      address: payment.address,
      index,
      pubkeys: ordered.map((k) => bytesToHex(k)),
    })
  }
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Whether this device holds one of the keys in a descriptor, and which.
 *
 * The check that stops a user registering a quorum they are not part of. A
 * coordinator that supplied a descriptor with the user's key replaced would
 * produce a wallet that looks entirely normal, shows plausible addresses, and
 * cannot be spent from. Worse, the user would believe they held a key in it.
 *
 * Matched on the extended key itself rather than on the fingerprint in the
 * origin, because a fingerprint is four bytes of unauthenticated hint that an
 * attacker writes into the descriptor by hand. Comparing the actual xpub is the
 * only version of this check worth having.
 */
export function findOwnKey(
  descriptor: Descriptor,
  accountXpub: string
): { readonly position: number; readonly origin?: string } | undefined {
  // Works for both quorum shapes. A taproot quorum keeps its keys in a script
  // leaf rather than in a wsh, and membership means the same thing in both, so
  // splitting this by descriptor kind at every call site would be two places to
  // get the same question wrong.
  const keys = quorumKeys(descriptor)
  if (keys === undefined) return undefined
  const mine = keyPayload(accountXpub)

  for (const [position, key] of keys.entries()) {
    if (key.kind !== 'extended') continue
    if (keyPayload(key.xpub) !== mine) continue
    return key.origin === undefined ? { position } : { position, origin: key.origin.path }
  }
  return undefined
}

/**
 * The cosigner keys of a quorum, whatever script kind expresses it.
 *
 * Returns undefined when the descriptor holds no quorum at all, which is a
 * normal answer for a single-signature descriptor rather than an error.
 */
function quorumKeys(descriptor: Descriptor): readonly KeyExpression[] | undefined {
  if (descriptor.script.kind === 'tr') {
    return taprootQuorum(descriptor)?.keys
  }
  try {
    return multisigShape(descriptor).keys
  } catch {
    return undefined
  }
}

/**
 * Who can sign for a key: the x coordinate of its public key, as hex.
 *
 * INV-MULTI-17. Not keyPayload, which also compares depth, parent
 * fingerprint, child number and chain code. Whoever holds the secret for a
 * public key P holds it for P under any of those, because each child of P is
 * P plus a tweak computed from public data, and holds it for -P too, which
 * shares P's x coordinate. So one key written twice with any of them changed
 * is two cosigners on every screen and one signer on chain, and the x
 * coordinate is the only comparison that says so.
 */
function keyHolder(key: KeyExpression): string {
  if (key.kind === 'raw') {
    // x-only is the coordinate; compressed and uncompressed put a prefix byte first.
    return key.byteLength === 32 ? key.hex : key.hex.slice(2, 66)
  }
  // 4 version, 1 depth, 4 parent fingerprint, 4 child number, 32 chain code,
  // then the key: its prefix byte at 45 and its x coordinate after it.
  return bytesToHex(base58.decode(key.xpub).slice(46, 78))
}

/**
 * The positions of the first public key a quorum lists twice, or undefined.
 *
 * INV-MULTI-17. A 2-of-3 holding one key twice is a 2-of-2 with a spare that
 * looks completely normal on every screen, and the one holding that key signs
 * twice. Compared by keyHolder, so no respelling of the key gets past it.
 */
export function repeatedKey(keys: readonly KeyExpression[]): readonly [number, number] | undefined {
  const seen = new Map<string, number>()
  for (const [position, key] of keys.entries()) {
    const holder = keyHolder(key)
    const earlier = seen.get(holder)
    if (earlier !== undefined) return [earlier, position]
    seen.set(holder, position)
  }
  return undefined
}

/**
 * Compare extended keys by the material they carry, not by their text.
 *
 * The same key serialises differently under xpub, ypub, zpub and their testnet
 * spellings, and a wallet that compared strings would report "your key is not
 * in this quorum" for a descriptor that in fact contains it. Only the version
 * bytes differ, so they are dropped and the remaining 74 bytes compared.
 */
/**
 * An extended key without its version bytes, so two spellings compare equal.
 *
 * For recognising this device's own key, where a different chain code or
 * parent is rightly not ours. Duplicates are found by repeatedKey instead,
 * which this used to do and could be walked past (INV-MULTI-17).
 */
export function keyPayload(value: string): string {
  try {
    const raw = base58.decode(value)
    // 4 version + 74 payload + 4 checksum. Drop version and checksum.
    if (raw.length < 78) return value
    return bytesToHex(raw.slice(4, 78))
  } catch {
    return value
  }
}
