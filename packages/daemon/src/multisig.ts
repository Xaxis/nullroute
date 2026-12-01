/**
 * Registering a multisig quorum on this device.
 *
 * Spec: daemon.multisig
 *
 * A registration is the device agreeing to treat a descriptor as its own
 * wallet: to derive addresses from it, to call its outputs change, and to sign
 * for it. Everything that makes multisig safe here happens at this boundary,
 * because after registration the descriptor is trusted.
 *
 * THE ATTACK THIS EXISTS TO STOP. A coordinator hands over a descriptor. If the
 * device accepts it without checking, several things can be wrong with it and
 * none of them look wrong on screen:
 *
 *   - The user's key is not in it at all. The wallet accepts deposits and can
 *     never be spent from. Every address is valid, every screen is normal.
 *   - The user's key is in it, but the threshold is 1, so any single cosigner
 *     can spend without them.
 *   - It is a different quorum from the one the other cosigners registered, so
 *     change goes to an address the rest of the group cannot see.
 *
 * So registration verifies membership against the device's own key material,
 * refuses a descriptor it is not part of, and reports the quorum in terms a
 * person can compare with the other cosigners out loud. It does not decide
 * whether a 1-of-3 is a good idea; it makes sure the user is told that is what
 * they are agreeing to.
 */

import {
  type Descriptor,
  type Network,
  type Secret,
  DescriptorParseError,
  deriveAccountXpub,
  deriveQuorumAddresses,
  findOwnKey,
  multisigShape,
  parseDescriptor,
  repeatedKey,
  taprootQuorum,
  withChecksum,
} from '@nullroute/core'

export class MultisigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MultisigError'
  }
}

export interface CosignerView {
  readonly position: number
  /**
   * The name the user gave this key, if they gave it one.
   *
   * Theirs, never verified, and never used to decide anything. It exists so a
   * quorum reads as "the attic Pi, this device, the Coldcard" rather than as
   * three extended keys nobody can tell apart on the second device of three.
   */
  readonly name?: string
  /** As written in the descriptor. A hint, never used to decide anything. */
  readonly fingerprint: string | undefined
  readonly origin: string | undefined
  /** Abbreviated, because a full xpub on a 7 inch screen is unreadable. */
  readonly xpub: string
  readonly isThisDevice: boolean
  /** The full extended key, so a screen can attach a name to it. */
  readonly fullXpub?: string
}

export interface Registration {
  /** The descriptor with a valid checksum, as it should be recorded. */
  readonly descriptor: string
  readonly threshold: number
  readonly total: number
  readonly sorted: boolean
  readonly kind: string
  readonly network: string
  readonly cosigners: readonly CosignerView[]
  /** Where this device's key sits in the quorum. */
  readonly ourPosition: number
  readonly warnings: readonly { readonly kind: string; readonly message: string }[]
}

/** BIP-48 script type 2, the native segwit multisig account. */
const MULTISIG_PURPOSE = 48

/**
 * The account path this device uses for its multisig key.
 *
 * BIP-48 separates multisig accounts from single-signature ones so that the
 * same seed used in a quorum and alone does not reuse keys across them.
 */
export function multisigAccountPath(network: Network, account = 0): string {
  const coin = network.isMainnet ? 0 : 1
  return `m/${String(MULTISIG_PURPOSE)}'/${String(coin)}'/${String(account)}'/2'`
}

/**
 * Read a descriptor, confirm this device is in it, and describe the quorum.
 *
 * Throws rather than returning a "not a member" result. Registration is an
 * agreement, and there is nothing useful to agree to in a quorum that does not
 * contain you.
 */
export function reviewRegistration(
  body: string,
  seed: Secret,
  network: Network,
  account = 0,
  /** The user's own names for the other keys, by extended key. Never verified. */
  names: readonly { readonly xpub: string; readonly label: string }[] = []
): Registration {
  let descriptor: Descriptor
  try {
    // The checksum is required. It is the only thing standing between a
    // mistyped character and a valid descriptor for a DIFFERENT wallet, and a
    // descriptor arrives here from outside by definition.
    descriptor = parseDescriptor(body)
  } catch (err) {
    throw new MultisigError((err as Error).message)
  }

  // Taproot and the older script kinds describe a quorum differently, so the
  // shape is read from whichever one this descriptor is. Everything after this
  // point treats them the same.
  const taproot = descriptor.script.kind === 'tr'
  let shape: ReturnType<typeof multisigShape> | ReturnType<typeof taprootShape>
  try {
    shape = taproot ? taprootShape(descriptor) : multisigShape(descriptor)
  } catch (err) {
    // A refusal of the shape is a MultisigError like every other refusal here
    // (INV-MULTI-18); it was the one that escaped as the parser's class. Only
    // a refusal is rewrapped, so a fault in this code still shows as itself.
    if (err instanceof DescriptorParseError) throw new MultisigError(err.message)
    throw err
  }

  // ONE KEY, TWO SLOTS. INV-MULTI-17. A quorum listing one public key twice,
  // under any spelling, chain code, parent or parity, needs one signer fewer
  // than it shows, and every cosigner row would look distinct. Nothing
  // checked a quorum from outside for this at all; Build a quorum's own check
  // compared the whole key and could be walked past.
  const repeated = repeatedKey(shape.keys)
  if (repeated !== undefined) {
    const [first, second] = repeated
    throw new MultisigError(
      `Cosigners ${String(first + 1)} and ${String(second + 1)} in that quorum hold the same ` +
        `public key, written two ways, so whoever holds it can sign twice. It needs fewer ` +
        `distinct devices than it shows. Ask whoever built it which key belongs in that slot.`
    )
  }

  const ours = deriveAccountXpub(seed, network, multisigAccountPath(network, account))
  const found = findOwnKey(descriptor, ours.xpub)
  if (found === undefined) {
    throw new MultisigError(
      'This device holds no key in that quorum. Registering it would produce a wallet that ' +
        'can receive funds and can never spend them. Check that the coordinator used this ' +
        `device's multisig key: ${abbreviate(ours.xpub)}, at ${ours.path}, ` +
        `master fingerprint ${ours.masterFingerprint}.`
    )
  }

  // A BRANCH TO DERIVE THROUGH. INV-MULTI-15. The owned index records this
  // device's addresses by the branch its key names after the account key
  // (branchOf in psbt.ts), and a key with no step there names none. Such a
  // quorum used to be accepted and then contribute nothing to the owned
  // index, silently, so change to it read as a payment out (INV-MULTI-11).
  // `/*` straight after the account key is how libnunchuk's descriptor export
  // writes a wallet that receives on /0/* and takes change on /1/*.
  const own = shape.keys[found.position]
  if (own?.kind === 'extended' && own.path === '' && own.multipath === undefined) {
    throw new MultisigError(
      own.ranged
        ? "This device's key is written as its account key followed by /*, with no receive or " +
            'change branch between them. Read as written, its addresses come from the account ' +
            'key itself, and this device could not tell change in that wallet from a payment ' +
            'out. Nunchuk writes wallets this way and means /0/* for receiving and /1/* for ' +
            'change. Export a BSMS file from Nunchuk instead, which this device reads with that ' +
            'meaning once the first address in it matches, or write each key as /<0;1>/*.'
        : "This device's key is written as its account key with nothing after it, so the " +
            'quorum has one address, made from the account key itself, and this device could not ' +
            'recognise that address or any change as its own. Write each key with its branches, ' +
            'as /<0;1>/*.'
    )
  }

  const named = new Map(names.map((entry) => [entry.xpub, entry.label]))
  const cosigners: CosignerView[] = shape.keys.map((key, position) => {
    // Matched on the FULL extended key, not the abbreviation shown on screen.
    // Two different keys can share the first and last eight characters, and a
    // name attached to the wrong key would be worse than no name.
    const name = key.kind === 'extended' ? named.get(key.xpub) : undefined
    return {
      position,
      fingerprint: key.origin?.fingerprint,
      origin: key.origin?.path,
      xpub: key.kind === 'extended' ? abbreviate(key.xpub) : `raw key (${key.hex.slice(0, 16)}...)`,
      isThisDevice: position === found.position,
      ...(name === undefined ? {} : { name }),
      // The full key, so a screen can name it without re-parsing.
      ...(key.kind === 'extended' ? { fullXpub: key.xpub } : {}),
    }
  })

  const warnings: { kind: string; message: string }[] = []

  if (shape.threshold === 1) {
    warnings.push({
      kind: 'threshold',
      message:
        `This is a 1-of-${String(shape.total)} quorum. Any single cosigner can spend without ` +
        `the others, including without you. That is a shared wallet, not a multisig one.`,
    })
  }
  if (shape.threshold === shape.total && shape.total > 2) {
    warnings.push({
      kind: 'threshold',
      message:
        `This is a ${String(shape.threshold)}-of-${String(shape.total)} quorum, so every ` +
        `cosigner must sign. Losing any one key makes the funds unspendable, with no margin.`,
    })
  }
  if (!shape.sorted) {
    warnings.push({
      kind: 'ordering',
      message:
        'This descriptor uses multi() rather than sortedmulti(), so key order is significant. ' +
        'Every cosigner must register the keys in exactly this order or their addresses will ' +
        'not match yours.',
    })
  }
  // ONE SIDE OF THE WALLET. INV-MULTI-16. A key on one branch, /0/* say, is a
  // quorum the owned index records on that branch only and never as change
  // (branchOf in psbt.ts), so change sent to the other branch reads as a
  // payment out and a coin received there is not signed here. Legal, and
  // what a receive-only export gives, so it is said rather than refused.
  if (own?.kind === 'extended' && own.multipath === undefined && own.ranged) {
    const branch = own.path.split('/').pop() ?? ''
    warnings.push({
      kind: 'branch',
      message:
        `This device's key names one branch, /${branch}/*, so the quorum covers one side of ` +
        'the wallet. An output to the other side will not read as change, and a coin received ' +
        'there will not be signed on this device. Register both sides as /<0;1>/*: importing ' +
        "the coordinator's file offers them that way.",
    })
  }
  if (shape.kind === 'sh') {
    warnings.push({
      kind: 'script',
      message:
        'This is a legacy P2SH multisig. It works, and it costs more in fees than the segwit ' +
        'equivalent for the same quorum.',
    })
  }

  // Derive one address as a smoke test. A descriptor that parses, names this
  // device and then cannot produce an address is one worth failing on now
  // rather than after it has been recorded as the wallet.
  const first = deriveQuorumAddresses(descriptor, { network, start: 0, count: 1 })
  if (first.length !== 1) {
    throw new MultisigError('That descriptor produced no addresses.')
  }

  return {
    descriptor: withChecksum(descriptor.body),
    threshold: shape.threshold,
    total: shape.total,
    sorted: shape.sorted,
    kind: shape.kind,
    network: network.id,
    cosigners,
    ourPosition: found.position,
    warnings,
  }
}

/**
 * The quorum inside a tr() script path, in the same shape the older kinds use.
 *
 * A taproot descriptor with no multisig leaf is refused for registration: this
 * screen exists to agree to a quorum, and tr(key) alone is a single-signature
 * wallet that belongs in the ordinary address flow.
 */
function taprootShape(descriptor: Descriptor): {
  kind: string
  threshold: number
  total: number
  sorted: boolean
  keys: readonly import('@nullroute/core').KeyExpression[]
} {
  const quorum = taprootQuorum(descriptor)
  if (quorum === undefined) {
    throw new MultisigError(
      'That taproot descriptor has no multisig leaf, so there is no quorum to register. ' +
        'A tr() descriptor with only a key path is a single-signature wallet.'
    )
  }
  return {
    kind: 'tr',
    threshold: quorum.threshold,
    total: quorum.total,
    sorted: quorum.sorted,
    keys: quorum.keys,
  }
}

/** First and last eight characters. A full xpub is unreadable on this screen. */
function abbreviate(value: string): string {
  if (value.length <= 20) return value
  return `${value.slice(0, 8)}...${value.slice(-8)}`
}
