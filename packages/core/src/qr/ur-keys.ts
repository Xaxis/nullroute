/**
 * A cosigner's key, read from the UR another signer shows for it.
 *
 * Spec: core.qr.ur-keys
 *
 * WHY THIS EXISTS. Building a quorum on this device means collecting every
 * other signer's multisig key by camera. Krux shows its key as text, which was
 * always read. SeedSigner, Jade and Keystone show it as a UR `crypto-account`,
 * and the scanner read every UR as a PSBT, so their keys arrived as "That UR
 * holds crypto-account, not a PSBT" and a quorum with them could only be built
 * by typing 111 characters. This turns that UR into the same
 * `[fingerprint/48'/0'/0'/2']xpub` text Krux shows, and nothing more: the text
 * then goes through the same parse, the same duplicate and origin checks and
 * the same review as a key typed by hand.
 *
 * WHAT IS READ, from the formats as devices write them rather than as the
 * papers say (research in the commit that added this):
 *
 *   `crypto-account` (BCR-2020-015) and `account-descriptor` (BCR-2023-019):
 *   a master fingerprint and a list of output descriptors, of which the one
 *   for a P2WSH multisig account, m/48'/coin'/account'/2', is taken. The
 *   paper wraps each entry in tag 308 and the key in `cosigner` (410); Jade,
 *   Keystone and SeedSigner write neither, and Passport's beta writes old
 *   outer tags around new inner ones. So the 308 is optional, 410 is
 *   optional, and the old and new tag of each kind are read at every level.
 *
 *   `crypto-hdkey` and `hdkey` (BCR-2020-007): one key.
 *
 * WHAT IS REFUSED, each by name: a private key, a master key (flagged as one
 * or at depth zero), a key whose depth disagrees with its path, a key with no
 * parent fingerprint to rebuild its xpub from or one the paper forbids (zero,
 * or at depth one not its source's), a fingerprint of zero, coin info naming
 * a coin other than bitcoin, an account with no P2WSH multisig entry at
 * m/48'/0'/x'/2' or m/48'/1'/x'/2' or with two, children this device cannot
 * write, and any CBOR outside what these types use (negative numbers, floats,
 * indefinite lengths, a repeated or unknown map key, nesting past a fixed
 * depth, trailing bytes).
 *
 * A key path with no depth is read as starting at the master, as the papers'
 * own vectors are written (BCR-2020-015's account, BCR-2020-007's second
 * key). The bracketed origin means the same either way: BIP-380 defines its
 * fingerprint as that of the key the path starts from.
 *
 * THE XPUB IS REBUILT, not carried: a UR holds the key and chain code, and the
 * depth, parent fingerprint and child number around them. @scure/bip32 builds
 * the extended key from those parts and rejects a key that is not a point.
 * The result is checked against the real exports it was written from: the
 * Keystone vector is the abandon-seed key this repository already derives.
 */

import { HDKey } from '@scure/bip32'
import { UrError, cborBytesDecode, readHead } from './ur.js'

/**
 * One CBOR data item, of the kinds these types use and no others. This and
 * the readers below are exported for ur-descriptor.ts, which reads a quorum
 * from the same parts under the same rules; they are not package exports.
 */
export type Item =
  | { readonly kind: 'uint'; readonly value: number }
  | { readonly kind: 'bytes'; readonly value: Uint8Array }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'array'; readonly value: readonly Item[] }
  | { readonly kind: 'map'; readonly value: ReadonlyMap<number, Item> }
  | { readonly kind: 'tag'; readonly tag: number; readonly value: Item }
  | { readonly kind: 'bool'; readonly value: boolean }

/** Deeper than any account this reads (seven levels at most), shallow enough to stop a bomb. */
const MAX_NESTING = 16

// ignoreBOM keeps a leading U+FEFF as a character, so it cannot vanish from a
// file's text or slip in front of a descriptor and still match.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function readItem(bytes: Uint8Array, at: number, depth: number): { item: Item; next: number } {
  if (depth > MAX_NESTING) throw new UrError('That UR nests deeper than any key export does.')
  const head = readHead(bytes, at)
  switch (head.major) {
    case 0:
      return { item: { kind: 'uint', value: head.value }, next: head.next }
    case 2:
    case 3: {
      const end = head.next + head.value
      if (end > bytes.length) throw new UrError('CBOR ends early.')
      const slice = bytes.slice(head.next, end)
      if (head.major === 2) return { item: { kind: 'bytes', value: slice }, next: end }
      let text: string
      try {
        text = UTF8.decode(slice)
      } catch {
        throw new UrError('That UR holds text that is not UTF-8.')
      }
      return { item: { kind: 'text', value: text }, next: end }
    }
    case 4: {
      // Every item is at least one byte, so a count past what is left is a lie
      // told to make this loop long.
      if (head.value > bytes.length - head.next) throw new UrError('CBOR ends early.')
      const items: Item[] = []
      let next = head.next
      for (let i = 0; i < head.value; i += 1) {
        const read = readItem(bytes, next, depth + 1)
        items.push(read.item)
        next = read.next
      }
      return { item: { kind: 'array', value: items }, next }
    }
    case 5: {
      if (head.value * 2 > bytes.length - head.next) throw new UrError('CBOR ends early.')
      const entries = new Map<number, Item>()
      let next = head.next
      for (let i = 0; i < head.value; i += 1) {
        const key = readItem(bytes, next, depth + 1)
        if (key.item.kind !== 'uint')
          throw new UrError('A map in that UR has a key that is not a number.')
        if (entries.has(key.item.value)) {
          throw new UrError(`A map in that UR gives key ${String(key.item.value)} twice.`)
        }
        const value = readItem(bytes, key.next, depth + 1)
        entries.set(key.item.value, value.item)
        next = value.next
      }
      return { item: { kind: 'map', value: entries }, next }
    }
    case 6: {
      const inner = readItem(bytes, head.next, depth + 1)
      return { item: { kind: 'tag', tag: head.value, value: inner.item }, next: inner.next }
    }
    case 7:
      if (head.value === 20 || head.value === 21) {
        return { item: { kind: 'bool', value: head.value === 21 }, next: head.next }
      }
      throw new UrError('That UR uses a CBOR value no key export has.')
    default:
      throw new UrError('That UR uses a CBOR value no key export has.')
  }
}

export function readCbor(bytes: Uint8Array): Item {
  const { item, next } = readItem(bytes, 0, 0)
  if (next !== bytes.length) throw new UrError('Trailing bytes after the CBOR body.')
  return item
}

// --- Tags, version 1 and version 2 of each (BCR-2020-006) --------------------

export const HDKEY = [303, 40303]
const KEYPATH = [304, 40304]
const COIN_INFO = [305, 40305]
const OUTPUT = [308, 40308]

/** BCR-2020-010's script expressions, the ones a single account key sits in. */
const SCRIPTS: ReadonlyMap<number, string> = new Map([
  [400, 'sh'],
  [401, 'wsh'],
  [403, 'pkh'],
  [404, 'wpkh'],
  [409, 'tr'],
  [410, 'cosigner'],
])

export function map(item: Item, what: string): ReadonlyMap<number, Item> {
  if (item.kind !== 'map') throw new UrError(`That UR's ${what} is not a map.`)
  return item.value
}

/** The value inside one of `tags`, or the item itself when untagged and that is allowed. */
export function untag(item: Item, tags: readonly number[], what: string, optional: boolean): Item {
  if (item.kind === 'tag') {
    if (!tags.includes(item.tag)) {
      throw new UrError(`That UR has tag ${String(item.tag)} where its ${what} belongs.`)
    }
    return item.value
  }
  if (!optional) throw new UrError(`That UR's ${what} is not tagged as one.`)
  return item
}

export function uint32(item: Item | undefined, what: string): number | undefined {
  if (item === undefined) return undefined
  if (item.kind !== 'uint' || item.value > 0xffffffff) {
    throw new UrError(`That UR's ${what} is not a 32-bit number.`)
  }
  return item.value
}

/** A key fingerprint: BCR-2020-007 makes every one `uint32 .ne 0`. */
function fingerprint32(item: Item | undefined, what: string): number | undefined {
  const value = uint32(item, what)
  if (value === 0) throw new UrError(`That UR's ${what} is zero.`)
  return value
}

export function only(
  entries: ReadonlyMap<number, Item>,
  allowed: readonly number[],
  what: string
): void {
  for (const key of entries.keys()) {
    if (!allowed.includes(key)) {
      throw new UrError(`That UR's ${what} has a field, ${String(key)}, no key export defines.`)
    }
  }
}

function flag(item: Item | undefined, what: string): boolean {
  if (item === undefined) return false
  if (item.kind !== 'bool') throw new UrError(`That UR's ${what} is not true or false.`)
  return item.value
}

// --- Keys --------------------------------------------------------------------

interface Step {
  readonly index: number
  readonly hardened: boolean
}

interface Origin {
  readonly steps: readonly Step[]
  readonly fingerprint: number | undefined
  readonly depth: number | undefined
}

const HARDENED = 0x80000000

/** An origin: plain steps only, each an index and whether it is hardened. */
function readOrigin(item: Item): Origin {
  const fields = map(untag(item, KEYPATH, 'key path', false), 'key path')
  only(fields, [1, 2, 3], 'key path')
  const components = fields.get(1)
  if (components?.kind !== 'array') throw new UrError("That UR's key path has no steps.")
  const steps: Step[] = []
  for (let i = 0; i < components.value.length; i += 2) {
    const index = components.value[i]
    const hardened = components.value[i + 1]
    if (index?.kind !== 'uint' || hardened?.kind !== 'bool' || index.value >= HARDENED) {
      throw new UrError("That UR's key path has a step that is not a single index.")
    }
    steps.push({ index: index.value, hardened: hardened.value })
  }
  const fingerprint = fingerprint32(fields.get(2), 'source fingerprint')
  const depth = fields.get(3)
  if (depth !== undefined && depth.kind !== 'uint') {
    throw new UrError("That UR's key path depth is not a number.")
  }
  return { steps, fingerprint, depth: depth?.value }
}

/**
 * What follows the key: `/0/*`, `/<0;1>/*` and the like, from a `children`
 * key path. A wildcard is `[]` and a pair is `[a, h, b, h]` (bcr-2023-010,
 * lines 262-270); a range is refused, since no descriptor here can hold one.
 */
function readChildren(item: Item): string {
  const fields = map(untag(item, KEYPATH, 'children', false), 'children')
  only(fields, [1], 'children')
  const components = fields.get(1)
  if (components?.kind !== 'array') throw new UrError("That UR's children have no steps.")
  let suffix = ''
  for (let i = 0; i < components.value.length; i += 2) {
    // Nothing is derived past a wildcard: `/*/0` is not a key path.
    if (suffix.endsWith('/*')) throw new UrError("That UR's children go on past a wildcard.")
    const step = components.value[i]
    const hardened = components.value[i + 1]
    if (step?.kind === 'uint' && hardened?.kind === 'bool') {
      if (hardened.value || step.value >= HARDENED) {
        throw new UrError('That UR derives a hardened child from a public key.')
      }
      suffix += `/${String(step.value)}`
      continue
    }
    if (step?.kind === 'array' && step.value.length === 0 && hardened?.kind === 'bool') {
      if (hardened.value) throw new UrError('That UR derives a hardened child from a public key.')
      suffix += '/*'
      continue
    }
    const pair = step?.kind === 'array' ? step.value : []
    const [a, ah, b, bh] = pair
    if (
      pair.length === 4 &&
      a?.kind === 'uint' &&
      b?.kind === 'uint' &&
      ah?.kind === 'bool' &&
      bh?.kind === 'bool' &&
      !ah.value &&
      !bh.value &&
      a.value < HARDENED &&
      b.value < HARDENED
    ) {
      suffix += `/<${String(a.value)};${String(b.value)}>`
      i -= 1 // a pair carries its own hardened flags, with none after it
      continue
    }
    throw new UrError("That UR's children name a step this device cannot write.")
  }
  return suffix
}

export interface Key {
  readonly publicKey: Uint8Array
  readonly chainCode: Uint8Array
  readonly testnet: boolean
  readonly origin: Origin | undefined
  readonly children: string
  readonly parentFingerprint: number | undefined
}

export function readKey(item: Item): Key {
  const fields = map(item, 'key')
  only(fields, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'key')
  // Name and note are shown nowhere, but a field this reads is read as the
  // paper defines it or not at all.
  for (const [field, what] of [
    [9, 'name'],
    [10, 'note'],
  ] as const) {
    const value = fields.get(field)
    if (value !== undefined && value.kind !== 'text') {
      throw new UrError(`That UR's key ${what} is not text.`)
    }
  }
  const publicKey = fields.get(3)
  // A private key either says so or is written with a 0x00 prefix
  // (BCR-2020-007, key-data), and the second is what the paper's own first
  // vector does. Both are named, before anything else is said about the key,
  // because what the person holding it has to do next is not rescan.
  if (
    flag(fields.get(2), 'is-private') ||
    (publicKey?.kind === 'bytes' && publicKey.value[0] === 0)
  ) {
    throw new UrError(
      'That UR holds a PRIVATE key. Nothing that shows a private key belongs near a quorum: ' +
        'treat that key as exposed, and export its public key instead.'
    )
  }
  if (flag(fields.get(1), 'is-master')) {
    throw new UrError(
      'That UR holds a master key, not an account key. Export the multisig account key ' +
        "(m/48'/0'/0'/2') from that device instead."
    )
  }
  const chainCode = fields.get(4)
  if (publicKey?.kind !== 'bytes' || publicKey.value.length !== 33) {
    throw new UrError('That UR has no compressed public key.')
  }
  if (chainCode?.kind !== 'bytes' || chainCode.value.length !== 32) {
    throw new UrError(
      'That UR has no chain code, so it is a single key, not an extended key a wallet ' +
        'derives addresses from.'
    )
  }
  let testnet = false
  const use = fields.get(5)
  if (use !== undefined) {
    const coin = map(untag(use, COIN_INFO, 'coin', false), 'coin')
    only(coin, [1, 2], 'coin')
    const type = coin.get(1)
    const network = coin.get(2)
    if (type !== undefined && (type.kind !== 'uint' || type.value !== 0)) {
      throw new UrError("That UR's key is for a coin other than bitcoin.")
    }
    if (network !== undefined && (network.kind !== 'uint' || network.value > 1)) {
      throw new UrError("That UR's key names a network this device does not know.")
    }
    testnet = network?.value === 1
  }
  const originField = fields.get(6)
  const childrenField = fields.get(7)
  const origin = originField === undefined ? undefined : readOrigin(originField)
  const children = childrenField === undefined ? '' : readChildren(childrenField)
  return {
    publicKey: publicKey.value,
    chainCode: chainCode.value,
    testnet,
    origin,
    children,
    parentFingerprint: fingerprint32(fields.get(8), 'parent fingerprint'),
  }
}

const hex8 = (value: number): string => value.toString(16).padStart(8, '0')

/**
 * The key as a descriptor key expression: `[fingerprint/path]xpub`, then any
 * children. The fingerprint is the key's own source fingerprint, else the
 * account's (BCR-2020-015, line 73); with neither, the bare xpub, which
 * Build a quorum then refuses for having no origin.
 */
export function keyExpression(key: Key, accountFingerprint?: number): string {
  const steps = key.origin?.steps ?? []
  const depth = key.origin?.depth ?? steps.length
  if (depth !== steps.length) {
    throw new UrError(
      `That UR's key is ${String(depth)} steps from its master and names ${String(steps.length)} ` +
        'of them, so where it sits cannot be written down.'
    )
  }
  if (depth > 255) throw new UrError("That UR's key is deeper than an extended key can say.")
  // Depth zero is the master key, whatever its flags say, and its own
  // fingerprint is the only one that could stand in front of it.
  if (depth === 0) {
    throw new UrError(
      'That UR holds a master key, not an account key. Export the multisig account key ' +
        "(m/48'/0'/0'/2') from that device instead."
    )
  }
  const last = steps[steps.length - 1]
  const fingerprint = key.origin?.fingerprint ?? accountFingerprint
  // BCR-2020-007: one step from the source, the source IS the parent.
  if (
    depth === 1 &&
    fingerprint !== undefined &&
    key.parentFingerprint !== undefined &&
    key.parentFingerprint !== fingerprint
  ) {
    throw new UrError(
      "That UR's key is one step from the key it names as its source and gives a different " +
        'parent, so one of the two is wrong.'
    )
  }
  // BCR-2020-007, lines 164-167: the parent fingerprint must be present, or a
  // single step from a stated source fingerprint stands in for it.
  const parent = key.parentFingerprint ?? (depth === 1 ? fingerprint : undefined)
  if (parent === undefined) {
    throw new UrError(
      "That UR's key has no parent fingerprint, which its extended key cannot be written without."
    )
  }
  const versions = key.testnet
    ? { public: 0x043587cf, private: 0x04358394 }
    : { public: 0x0488b21e, private: 0x0488ade4 }
  let built: HDKey
  try {
    built = new HDKey({
      versions,
      depth,
      index: last === undefined ? 0 : last.index + (last.hardened ? HARDENED : 0),
      parentFingerprint: parent,
      chainCode: key.chainCode,
      publicKey: key.publicKey,
    })
  } catch (err) {
    throw new UrError(`That UR's key is not a valid public key: ${(err as Error).message}`)
  }
  const xpub = built.publicExtendedKey
  const path = steps.map((step) => `${String(step.index)}${step.hardened ? "'" : ''}`).join('/')
  const origin =
    fingerprint === undefined ? '' : `[${hex8(fingerprint)}${path === '' ? '' : `/${path}`}]`
  return `${origin}${xpub}${key.children}`
}

// --- Accounts ----------------------------------------------------------------

interface Entry {
  readonly scripts: readonly string[]
  readonly key: Key
}

/** One account entry, version 1 (nested script tags) or version 2 (source text). */
function readEntry(item: Item): Entry {
  let inner = item.kind === 'tag' && OUTPUT.includes(item.tag) ? item.value : item

  if (inner.kind === 'map') {
    // account-descriptor: {1: "wsh(cosigner(@0))", 2: [hdkey]}.
    only(inner.value, [1, 2, 3, 4], 'descriptor')
    const source = inner.value.get(1)
    const keys = inner.value.get(2)
    if (source?.kind !== 'text' || !/^(?:[a-z]+\()+@0\)+$/.test(source.value)) {
      throw new UrError("That UR's descriptor is not one key inside script functions.")
    }
    const scripts = source.value.split('(').slice(0, -1)
    if (source.value.split(')').length - 1 !== scripts.length) {
      throw new UrError("That UR's descriptor has unbalanced parentheses.")
    }
    const [key, ...more] = keys?.kind === 'array' ? keys.value : []
    if (key === undefined || more.length > 0) {
      throw new UrError("That UR's descriptor does not hold exactly one key.")
    }
    return { scripts, key: readKey(untag(key, HDKEY, 'key', false)) }
  }

  const scripts: string[] = []
  while (inner.kind === 'tag') {
    const script = SCRIPTS.get(inner.tag)
    if (script === undefined) break
    scripts.push(script)
    inner = inner.value
  }
  return { scripts, key: readKey(untag(inner, HDKEY, 'key', false)) }
}

/** m/48'/coin'/account'/2', coin 0 or 1: BIP-48's P2WSH multisig account. */
function isMultisigP2wsh(entry: Entry): boolean {
  const scripts = entry.scripts.filter((script) => script !== 'cosigner')
  const steps = entry.key.origin?.steps ?? []
  return (
    scripts.length === 1 &&
    scripts[0] === 'wsh' &&
    steps.length === 4 &&
    steps.every((step) => step.hardened) &&
    steps[0]?.index === 48 &&
    (steps[1]?.index === 0 || steps[1]?.index === 1) &&
    steps[3]?.index === 2
  )
}

function keyFromAccount(item: Item): string {
  const fields = map(item, 'account')
  only(fields, [1, 2], 'account')
  const fingerprint = fingerprint32(fields.get(1), 'master fingerprint')
  const list = fields.get(2)
  if (fingerprint === undefined || list?.kind !== 'array') {
    throw new UrError('That UR is not an account: it has no master fingerprint or no keys.')
  }
  const entries = list.value.map(readEntry)
  const multisig = entries.filter(isMultisigP2wsh)
  if (multisig.length === 0) {
    const held = entries
      .map((entry) => {
        const scripts = entry.scripts.filter((script) => script !== 'cosigner')
        return scripts.length === 0
          ? 'a bare key'
          : `${scripts.join('(')}(...${')'.repeat(scripts.length)}`
      })
      .join(', ')
    throw new UrError(
      `That UR holds ${held === '' ? 'no keys' : held}, and no P2WSH multisig key ` +
        "(m/48'/0'/0'/2'). On that device, export its multisig key."
    )
  }
  const [chosen, ...others] = multisig
  if (chosen === undefined || others.length > 0) {
    throw new UrError('That UR holds two P2WSH multisig keys, and nothing says which is meant.')
  }
  return keyExpression(chosen.key, fingerprint)
}

/** The UR types that carry a cosigner's key. */
export const KEY_UR_TYPES: readonly string[] = [
  'crypto-account',
  'account-descriptor',
  'crypto-hdkey',
  'hdkey',
]

/**
 * The key a key-export UR carries, as a descriptor key expression.
 *
 * For an account, its P2WSH multisig key; for a single key, that key with its
 * origin and any children. Throws `UrError` naming what is wrong rather than
 * returning something partial.
 */
export function keyFromUr(ur: { readonly type: string; readonly cbor: Uint8Array }): string {
  if (!KEY_UR_TYPES.includes(ur.type)) {
    throw new UrError(`That UR holds ${ur.type}, not a key.`)
  }
  const body = readCbor(ur.cbor)
  if (ur.type === 'crypto-account' || ur.type === 'account-descriptor') {
    return keyFromAccount(body)
  }
  return keyExpression(readKey(body))
}

/**
 * The text inside a `bytes` UR, the type Passport and Sparrow use for a file
 * (a Coldcard setup file, Passport's key export). Only UTF-8 text is passed
 * on; the screen that receives it parses it as it parses a paste.
 */
export function textFromUr(ur: { readonly type: string; readonly cbor: Uint8Array }): string {
  if (ur.type !== 'bytes') throw new UrError(`That UR holds ${ur.type}, not a file.`)
  try {
    return UTF8.decode(cborBytesDecode(ur.cbor))
  } catch (err) {
    if (err instanceof UrError) throw err
    throw new UrError('That UR holds a file that is not text.')
  }
}
