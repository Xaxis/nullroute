/**
 * Reading what other wallets export, and writing something they can read.
 *
 * Spec: core.descriptor.coordinator
 *
 * Every coordinator has its own idea of what a multisig setup file looks like.
 * Coldcard writes a text block of key-value lines, Sparrow and Specter write
 * JSON around a descriptor, Specter DIY takes a command with a name and a
 * descriptor in it, Caravan writes JSON around its keys and no descriptor,
 * Bitcoin Core writes an `importdescriptors` array, and BIP-129
 * defines an actual standard that some of them implement. A device
 * that only accepted a bare descriptor string would work with none of them
 * without the user hand-editing a file, which is exactly the moment
 * transcription errors get introduced into a wallet.
 *
 * WHAT THIS MODULE IS NOT. It does not decide whether a descriptor should be
 * trusted, and importing is not registering. Everything here does is turn some
 * vendor's file into a canonical descriptor string; the membership check that
 * proves this device holds a key in the quorum happens afterwards, in the
 * daemon, on the result. Keeping those apart matters: a permissive reader is
 * fine precisely because nothing downstream believes what it produces.
 *
 * The input is a file from another program, arriving across the air gap. It is
 * parsed defensively and every extracted descriptor is re-parsed by our own
 * strict parser before it is returned, so a format-specific reader cannot smuggle
 * through something the descriptor parser would reject.
 */

import { DescriptorParseError, descriptorKeys, parseDescriptor, type Descriptor } from './parse.js'
import { withChecksum } from './checksum.js'
import { deriveQuorumAddresses } from './quorum-addresses.js'
import { networkById } from '../network/networks.js'

export class CoordinatorFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CoordinatorFormatError'
  }
}

export type CoordinatorFormat =
  'descriptor' | 'coldcard' | 'caravan' | 'bsms' | 'json' | 'core-importdescriptors' | 'specter-diy'

export interface ImportedDescriptor {
  /** Canonical descriptor with a valid checksum, whatever arrived. */
  readonly descriptor: string
  /** Parsed, so a caller does not immediately re-parse it. */
  readonly parsed: Descriptor
  /** Which branch this descriptor covers, when the file said. */
  readonly change?: boolean
}

export interface CoordinatorImport {
  readonly format: CoordinatorFormat
  /** The wallet name the file carried, when it had one. */
  readonly name?: string
  readonly descriptors: readonly ImportedDescriptor[]
  /**
   * Anything the file asserted that this device does not verify.
   *
   * A coordinator file states its own policy and derivation in prose. Those
   * lines are a hint about what the writer intended, never evidence: the
   * descriptor is the only part that determines addresses. They are surfaced so
   * a user can notice a disagreement, and are never used to decide anything.
   */
  readonly unverifiedClaims: readonly string[]
  /**
   * The wallet's first address as a BSMS file stated it, present only once it
   * has been checked against this device's own derivation and matched
   * (INV-COORD-7). A file whose statement does not match is refused, so this
   * is never a claim.
   */
  readonly firstAddress?: string
  /**
   * True when the file gave a receive and a change descriptor and joinBranches
   * returned them as one multipath descriptor that expands to exactly those
   * two (INV-COORD-11).
   */
  readonly joined?: true
}

const MAX_INPUT_BYTES = 100_000

/**
 * One descriptor for a wallet a file gave as a receive branch and a change
 * branch, or the import as it was.
 *
 * WHY THEY ARE JOINED. INV-COORD-11. Coldcard, Caravan, Specter DIY, BSMS,
 * Core's JSON and Sparrow's two-line export all arrive as /0/* and /1/*, and
 * the import screen offered each as a registration of its own. The owned index
 * labels an output change only through a key's multipath element (branchOf in
 * the daemon's psbt.ts). Registered as /0/* alone, a quorum read its change as
 * a payment out and never signed a coin that came back as change; registered
 * as /0/* and /1/* apart, it read change as a payment to its own receive
 * address. BIP-389 defines /<0;1>/* as exactly those two descriptors, so the
 * same wallet registers once and both sides are recognised.
 *
 * Joined only when the two are receive then change, by the file's own labels
 * or, with none, by branches 0 then 1; when they differ in nothing but each
 * key's last step before the wildcard; and when expanding the joined text
 * gives back each of them character for character. Anything else is returned
 * as the file gave it.
 */
export function joinBranches(imported: CoordinatorImport): CoordinatorImport {
  const [receive, change] = imported.descriptors
  if (imported.descriptors.length !== 2 || receive === undefined || change === undefined) {
    return imported
  }
  const body = (entry: ImportedDescriptor): string =>
    entry.descriptor.slice(0, entry.descriptor.indexOf('#'))
  const r = body(receive)
  const c = body(change)
  const step = /\/(\d+)\/\*/g
  const rSteps = [...r.matchAll(step)].map((match) => match[1])
  const cSteps = [...c.matchAll(step)].map((match) => match[1])
  const a = rSteps[0]
  const b = cSteps[0]
  if (a === undefined || b === undefined || a === b || rSteps.length !== cSteps.length) {
    return imported
  }
  if (rSteps.some((value) => value !== a) || cSteps.some((value) => value !== b)) return imported

  const labelled = receive.change === false && change.change === true
  const conventional =
    receive.change === undefined && change.change === undefined && a === '0' && b === '1'
  if (!labelled && !conventional) return imported

  const tuple = `/<${a};${b}>/*`
  const joined = r.replace(step, tuple)
  if (joined.replaceAll(tuple, `/${a}/*`) !== r || joined.replaceAll(tuple, `/${b}/*`) !== c) {
    return imported
  }
  return { ...imported, descriptors: [canonicalise(joined)], joined: true }
}

/**
 * Read whatever a coordinator exported.
 *
 * Format is detected from the content rather than from a file extension, since
 * the file arrives by camera or on a card and may have no name at all.
 */
export function importCoordinatorFile(input: string): CoordinatorImport {
  if (input.length > MAX_INPUT_BYTES) {
    throw new CoordinatorFormatError(
      `That file is ${String(input.length)} characters, which is far larger than any wallet ` +
        `export. Refusing it.`
    )
  }
  const text = input.trim()
  if (text.length === 0) throw new CoordinatorFormatError('That file is empty.')

  if (text.startsWith('{') || text.startsWith('[')) return importJson(text)
  if (/^BSMS\s/i.test(text)) return importBsms(text)
  // Specter DIY compares its command bytes exactly and ends them at the first
  // space, so `addwallet` in lower case and then whitespace is the whole test.
  if (/^addwallet\s/.test(text)) return importSpecterDiy(text)
  // Coldcard is recognised by its own lines, a header it builds from or a
  // cosigner line, and not by a `#` comment. Sparrow heads its descriptor export
  // with `# Receive and change descriptor:`, and that file was read as a
  // Coldcard setup naming no cosigners (INV-COORD-1).
  if (
    /^\s*(Name|Policy|Derivation|Format)\s*:/im.test(text) ||
    /^\s*[0-9a-fA-F]{8}\s*:/m.test(text)
  ) {
    return importColdcard(text)
  }
  return importBareDescriptor(text)
}

/**
 * Descriptors one per line, which is what a well-behaved export already is.
 *
 * Read line by line (INV-COORD-1). Sparrow and others write a wallet's receive
 * and change descriptors on separate lines, and the whole file used to be read
 * as one descriptor: the checksum check then took everything after the first
 * `#` as the supplied checksum and refused a correct file as "altered since it
 * was written". That message accuses someone of tampering, so it is the one
 * that must never be wrong. Blank lines and `#` comment lines are skipped; a
 * descriptor's own checksum never starts a line.
 *
 * A line may name its branch first (INV-COORD-9). Bitkey's watching-wallet
 * export writes "External:" and "Internal:" before its two descriptors
 * (proto-at-block/bitkey 9ffe62e8, ExportWatchingDescriptorServiceImpl.kt),
 * and Sparrow keeps a "Receive:" file among its own fixtures. The word is
 * removed and says which branch the line covers, as Core's `internal` flag
 * does. Only these words are removed. Sparrow removes everything up to a
 * line's last colon, but a colon is also part of a descriptor wherever
 * miniscript writes a wrapper such as `v:pk(`, and a word this device does
 * not know names no branch it can report.
 */
function importBareDescriptor(text: string): CoordinatorImport {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
  if (lines.length === 0) {
    throw new CoordinatorFormatError('That file holds comments and no descriptor.')
  }
  return {
    format: 'descriptor',
    descriptors: lines.map((line) => {
      const label = BRANCH_LABEL.exec(line)
      if (label === null) return canonicalise(line)
      const word = (label[1] ?? '').toLowerCase()
      return {
        ...canonicalise(line.slice(label[0].length)),
        change: word === 'change' || word === 'internal',
      }
    }),
    unverifiedClaims: [],
  }
}

const BRANCH_LABEL = /^(receive|change|external|internal)\s*:\s*/i

/**
 * Specter DIY's wallet command, `addwallet <name>&<descriptor>`. Sparrow's
 * Specter DIY export writes it (SpecterDIY.java), and Specter DIY reads it
 * from a QR code or its USB console.
 *
 * Split and completed the way Specter DIY does both (INV-COORD-9;
 * cryptoadvance/specter-diy 803b795d, src/apps/wallets/wallet.py lines
 * 300-318). The descriptor is what follows the LAST `&`, so a name may contain
 * one. When no key in it has a derivation suffix, every key is given Specter
 * DIY's default of /{0,1}/*: receive on /0/* and change on /1/*. Sparrow writes
 * no suffix and reads a missing one the same way, so the 2-of-3 it exports,
 * read as written, would be one fixed address, a wallet neither program
 * means. When any key has a suffix the descriptor is read as written, as
 * Specter DIY reads it. Specter DIY discards the checksum; here a wrong one
 * refuses the file (INV-COORD-3).
 */
function importSpecterDiy(text: string): CoordinatorImport {
  const parts = text.slice('addwallet'.length).split('&')
  const written = canonicalise(parts.pop() ?? '')
  const name = parts.join('&').trim()
  const named = name.length > 0 ? { name } : {}

  const keys = descriptorKeys(written.parsed.script)
  const bare =
    keys.length > 0 &&
    keys.every((key) => key.kind === 'extended' && key.path === '' && !key.ranged)
  if (!bare) {
    return { format: 'specter-diy', ...named, descriptors: [written], unverifiedClaims: [] }
  }

  // Every key is an argument of some function, so each bare one ends at a
  // comma or a closing parenthesis.
  const descriptors = [false, true].map((change) => ({
    ...canonicalise(
      written.parsed.body.replace(BARE_EXTENDED_KEY, (key) => `${key}/${change ? '1' : '0'}/*`)
    ),
    change,
  }))

  return {
    format: 'specter-diy',
    ...named,
    descriptors,
    unverifiedClaims: [
      'No key names a branch, so receive is read on /0/* and change on /1/*, as Specter DIY ' +
        'and Sparrow read it.',
    ],
  }
}

/** An extended public key with nothing after it but the end of its argument. */
const BARE_EXTENDED_KEY = /[xyzYZtuvUV]pub[1-9A-HJ-NP-Za-km-z]{100,112}(?=[,)])/g

/**
 * Coldcard's multisig setup file, and the several wallets that copy it.
 *
 * A header of `Key: value` lines, then one `FINGERPRINT: xpub` line per
 * cosigner, under a Derivation line in the header or one above each cosigner
 * where their paths differ. There is no descriptor in the file at all, so one
 * is assembled from Policy, Derivation and Format. That assembly is the risky
 * part of this module and it is why `Format` is required rather than defaulted:
 * guessing P2WSH for a file that meant P2SH would produce a wallet with
 * entirely different addresses and nothing on screen would say so.
 */
function importColdcard(text: string): CoordinatorImport {
  const header = new Map<string, string>()
  const cosigners: { fingerprint: string; xpub: string; derivation: string | undefined }[] = []

  // INV-COORD-5. A Derivation line applies to the cosigner lines after it, which
  // is how Coldcard and Electrum write a quorum whose cosigners sit on different
  // paths. Read as a single header, the LAST Derivation line was applied to every
  // key, so a key origin the file stated plainly was replaced by another
  // cosigner's, silently, and the device looking for its own key under that
  // origin would not find it.
  let derivation: string | undefined
  const derivations: string[] = []

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue

    const separator = line.indexOf(':')
    if (separator === -1) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()

    if (/^[0-9a-fA-F]{8}$/.test(key)) {
      cosigners.push({ fingerprint: key.toLowerCase(), xpub: value, derivation })
    } else {
      header.set(key.toLowerCase(), value)
      if (key.toLowerCase() === 'derivation') {
        derivation = value
        if (!derivations.includes(value)) derivations.push(value)
      }
    }
  }

  if (cosigners.length === 0) {
    throw new CoordinatorFormatError(
      'That looks like a Coldcard setup file but it names no cosigners. A cosigner line is ' +
        'an eight character fingerprint, a colon, and an extended public key.'
    )
  }

  const policy = header.get('policy')
  const format = header.get('format')
  const underived = cosigners.some((cosigner) => cosigner.derivation === undefined)

  if (policy === undefined || underived || format === undefined) {
    const missing = [
      policy === undefined ? 'Policy' : '',
      underived ? 'Derivation' : '',
      format === undefined ? 'Format' : '',
    ].filter((entry) => entry.length > 0)
    throw new CoordinatorFormatError(
      `That Coldcard setup file is missing ${missing.join(', ')}. The descriptor is assembled ` +
        `from those lines, and guessing any of them would produce a different wallet.`
    )
  }

  // "2 of 3", and nothing else. A file that says something else is not one this
  // device knows how to assemble.
  const quorum = /^\s*(\d+)\s+of\s+(\d+)\s*$/i.exec(policy)
  if (quorum === null) {
    throw new CoordinatorFormatError(`Cannot read the policy ${JSON.stringify(policy)}.`)
  }
  const threshold = Number(quorum[1])
  const total = Number(quorum[2])
  if (total !== cosigners.length) {
    throw new CoordinatorFormatError(
      `The policy says ${String(total)} cosigners and the file lists ` +
        `${String(cosigners.length)}. Refusing to guess which is right.`
    )
  }
  if (threshold < 1 || threshold > total) {
    throw new CoordinatorFormatError(`A ${policy} quorum is not satisfiable.`)
  }

  const keys = cosigners.map((c) => {
    // Refused above; checked again here because this is where it is used.
    if (c.derivation === undefined) {
      throw new CoordinatorFormatError(`Cosigner ${c.fingerprint} has no Derivation line above it.`)
    }
    return `[${c.fingerprint}${c.derivation.replace(/^m/i, '').replace(/h/g, "'")}]${c.xpub}`
  })

  const wrap = wrapperFor(format)
  const descriptors = [false, true].map((change) => {
    const branch = change ? '1' : '0'
    const inner = `sortedmulti(${String(threshold)},${keys.map((k) => `${k}/${branch}/*`).join(',')})`
    return { ...canonicalise(wrap(inner)), change }
  })

  const name = header.get('name')
  return {
    format: 'coldcard',
    ...(name === undefined ? {} : { name }),
    descriptors,
    unverifiedClaims: [
      `Policy line says ${policy}.`,
      ...derivations.map((path) => `Derivation line says ${path}.`),
      `Format line says ${format}.`,
    ],
  }
}

/**
 * The script wrapper a Coldcard `Format:` line names.
 *
 * Unknown formats are refused. P2TR is absent because a Coldcard-style file has
 * no way to express a taproot script tree, so a taproot wallet cannot be
 * described by this format at all and pretending otherwise would produce a
 * descriptor nobody else derives.
 */
function wrapperFor(format: string): (inner: string) => string {
  switch (
    format
      .trim()
      .toUpperCase()
      .replace(/[-_\s]/g, '')
  ) {
    case 'P2WSH':
      return (inner) => `wsh(${inner})`
    case 'P2SHP2WSH':
    case 'P2WSHP2SH':
      return (inner) => `sh(wsh(${inner}))`
    case 'P2SH':
      return (inner) => `sh(${inner})`
    default:
      throw new CoordinatorFormatError(
        `Unknown script format ${JSON.stringify(format)}. Expected P2WSH, P2SH-P2WSH or P2SH.`
      )
  }
}

/**
 * BIP-129 Bitcoin Secure Multisig Setup, round 2.
 *
 * A version line, a descriptor template using `/**` for both branches, the
 * paths that template expands to, and a first address the coordinator computed.
 *
 * THAT ADDRESS IS CHECKED HERE, AND IT CAN ONLY REFUSE (INV-COORD-7). BIP-129
 * has the signer verify it because "an attacker who tampers with the multisig
 * configuration must also change the wallet's first address". This device used
 * to show it as an unverified claim and leave the comparison to the user, while
 * Sparrow refused the same files outright. A check whose only outcome is a
 * refusal cannot make a file more trusted, so it does not break INV-COORD-4:
 * the descriptor still decides every address, and the statement can only stop
 * the import.
 */
function importBsms(text: string): CoordinatorImport {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const version = lines[0] ?? ''
  if (!/^BSMS\s+1\.0$/i.test(version)) {
    throw new CoordinatorFormatError(
      `This build reads BSMS 1.0 and that file says ${JSON.stringify(version)}.`
    )
  }

  const template = lines[1]
  if (template === undefined) {
    throw new CoordinatorFormatError('That BSMS file has no descriptor template.')
  }
  const paths = lines[2] ?? '/0/*,/1/*'
  const firstAddress = lines[3]

  // `/**` is BIP-129 shorthand for the receive and change branches together.
  // Expanded rather than passed through, because our parser deals in explicit
  // paths and a wildcard it does not understand would be refused outright.
  const branches = paths
    .split(',')
    .map((path) => path.trim())
    .filter((path) => path.length > 0)

  // BIP-129: "A descriptor template must be accompanied by derivation path
  // restrictions", and each "must start with /". Checked before expanding
  // (INV-COORD-3). Expanding first spliced "No path restrictions", or the first
  // address when the restrictions line was left blank, into every key, and the
  // refusal that followed said a cosigner's key was not valid base58: it blamed
  // a good key for what the file left out.
  if (
    template.includes('/**') &&
    (branches.length === 0 || !branches.every((path) => path.startsWith('/')))
  ) {
    throw new CoordinatorFormatError(
      `That BSMS file has a descriptor template, and BIP-129 requires a template to come with ` +
        `path restrictions such as /0/*,/1/*. Where they belong it has ${JSON.stringify(paths)}.`
    )
  }

  const descriptors = expandTemplate(template, branches)

  const claims = [`Paths line says ${paths}.`]
  const receive = descriptors[0]
  if (firstAddress === undefined || firstAddress.length === 0 || receive === undefined) {
    // BIP-129 says the line must be there. Without it there is nothing to
    // compare, and this device's own derivation is what the user confirms with
    // the other signers either way, so the file is read rather than refused.
    return { format: 'bsms', descriptors, unverifiedClaims: claims }
  }
  const derived = firstAddresses(receive.parsed)
  if (matches(derived, firstAddress)) {
    return { format: 'bsms', descriptors, unverifiedClaims: claims, firstAddress }
  }

  // NUNCHUK'S BARE WILDCARD. INV-COORD-10. libnunchuk's BSMS export
  // (GetDescriptorRecord, at nunchuk-io/libnunchuk da183914) writes each key as
  // its account key followed by `/*`, then "No path restrictions", then the
  // address at index 0 of `/0/*`: the wallet it means receives on /0/* and
  // takes change on /1/* (DefaultDescriptorPath picks that form only when
  // every signer uses 0 and 1). Read as written, `/*` derives from the account
  // key itself, the stated address did not match, and every Nunchuk export was
  // refused as altered. Nunchuk's reading is taken only when the literal one
  // has failed and the coordinator's own first address is index 0 of /0/*, so
  // the file still decides, and an address that matches neither refuses it.
  const account = accountBranches(template, receive.parsed)
  if (account?.[0] !== undefined && matches(firstAddresses(account[0].parsed), firstAddress)) {
    return {
      format: 'bsms',
      descriptors: account,
      unverifiedClaims: [
        ...claims,
        'Each key ends /* straight after its account key, as Nunchuk writes it. Read as /0/* ' +
          'for receiving, the branch the stated first address comes from, and /1/* for change, ' +
          'which the file does not state.',
      ],
      firstAddress,
    }
  }

  // The refusal shows the address in the family the file wrote, so the two
  // can be compared by eye: a mainnet address beside a testnet one differs in
  // every character and says nothing about which key changed.
  const family = /^bcrt1/i.test(firstAddress) ? 2 : /^(tb1|[mn2])/i.test(firstAddress) ? 1 : 0
  const from = template.includes('/**')
    ? (branches[0] ?? 'the template')
    : 'the descriptor as written'
  throw new CoordinatorFormatError(
    `That BSMS file says the wallet's first address is ${firstAddress}, and its descriptor derives ` +
      `${derived[family] ?? 'nothing'} from ${from}. BIP-129 states that address so a signer ` +
      `can tell the setup was altered after the coordinator computed it. Ask the coordinator ` +
      `for the file again before registering anything.`
  )
}

/** A BIP-129 template with `/**` replaced by each path restriction, the second labelled change. */
function expandTemplate(template: string, branches: readonly string[]): ImportedDescriptor[] {
  return branches.map((path, index) => {
    const expanded = template.replace(/\/\*\*/g, path)
    return { ...canonicalise(expanded), change: index === 1 }
  })
}

/**
 * The receive and change descriptors Nunchuk means by a descriptor whose every
 * key is an extended key followed by `/*` and nothing else, or undefined when
 * the descriptor is not that shape.
 *
 * Every `/*` in such a descriptor is a key's wildcard, which the parse has
 * already established, so writing each as `/**` gives the BIP-129 template
 * Nunchuk's own TEMPLATE path writes, and it expands the way any other does.
 */
function accountBranches(template: string, parsed: Descriptor): ImportedDescriptor[] | undefined {
  if (template.includes('/**')) return undefined
  const keys = descriptorKeys(parsed.script)
  const bare = keys.every(
    (key) => key.kind === 'extended' && key.path === '' && key.ranged && key.multipath === undefined
  )
  const body = template.includes('#') ? template.slice(0, template.indexOf('#')) : template
  if (keys.length === 0 || !bare || body.split('/*').length - 1 !== keys.length) return undefined
  return expandTemplate(body.replaceAll('/*', '/**'), ['/0/*', '/1/*'])
}

/**
 * A descriptor's first address in each address family: mainnet, testnet and
 * regtest, in that order.
 *
 * BIP-129: "If there are path restrictions, use the first address from the
 * first path restriction", so it is index 0 of the first descriptor the file
 * expands to, or the one address a fixed descriptor has. The file does not say
 * which network it is for, and a script is the same script on every network,
 * so the question is only whether this is the descriptor the coordinator
 * computed from.
 */
function firstAddresses(descriptor: Descriptor): (string | undefined)[] {
  try {
    return (['mainnet', 'testnet3', 'regtest'] as const).map(
      (id) => deriveQuorumAddresses(descriptor, { network: networkById(id), count: 1 })[0]?.address
    )
  } catch (err) {
    // A descriptor derivation refuses, a single key or a key listed twice,
    // is refused in this module's own class. It escaped as the parser's,
    // the one path out of here that did (INV-COORD-13). A fault in this
    // code still shows as itself.
    if (!(err instanceof DescriptorParseError)) throw err
    throw new CoordinatorFormatError(
      `That BSMS file describes a wallet this device will not take as a quorum. ${err.message}`
    )
  }
}

/**
 * Whether a stated address is one of them. Compared as written and lowercased,
 * because bech32 may be written in capitals and base58 may not be changed at all.
 */
function matches(derived: readonly (string | undefined)[], stated: string): boolean {
  return derived.some((address) => address === stated || address === stated.toLowerCase())
}

/**
 * JSON, which covers Sparrow, Specter and Bitcoin Core between them.
 *
 * They disagree about the shape but agree that a descriptor is in there
 * somewhere, so this walks the structure looking for descriptor-shaped strings
 * rather than encoding each vendor's schema. A vendor that changes its wrapper
 * keeps working; one that stops emitting a descriptor at all fails loudly.
 */
function importJson(text: string): CoordinatorImport {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    throw new CoordinatorFormatError(`That file is not valid JSON. ${(err as Error).message}`)
  }

  // The two JSON shapes with keys in them and no descriptor, recognised by
  // their own fields, because walking either finds nothing and says only that.
  // Caravan by its key list alone, so a Caravan file missing its quorum is
  // refused for that, not for having no descriptor.
  if (isRecord(parsed) && Array.isArray(parsed['extendedPublicKeys'])) {
    return importCaravan(parsed)
  }
  // Electrum's wallet file is not an export. It is the whole wallet: its
  // history, its labels and, for a wallet that signs, its keys, encrypted or
  // not. It is refused rather than searched for the public keys in it, and the
  // multisig setup Electrum exports for Coldcard is read (INV-COORD-5).
  if (isRecord(parsed) && 'wallet_type' in parsed && 'seed_version' in parsed) {
    throw new CoordinatorFormatError(
      'That is an Electrum wallet file, which holds the whole wallet: its history and, for a ' +
        'wallet that signs, its keys. It is refused rather than searched. This device reads the ' +
        'multisig setup Electrum exports for Coldcard.'
    )
  }

  const found: { descriptor: string; internal?: boolean }[] = []
  let name: string | undefined
  const seen = new Set<string>()

  const walk = (value: unknown, depth: number): void => {
    if (depth > 12 || found.length > 64) return
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1)
      return
    }
    if (typeof value !== 'object' || value === null) return
    const record = value as Record<string, unknown>

    for (const [key, entry] of Object.entries(record)) {
      if (typeof entry === 'string') {
        if (name === undefined && (key === 'name' || key === 'label' || key === 'wallet_name')) {
          name = entry
        }
        if (looksLikeDescriptor(entry) && !seen.has(entry)) {
          seen.add(entry)
          const internal = record['internal']
          found.push({
            descriptor: entry,
            ...(typeof internal === 'boolean' ? { internal } : {}),
          })
        }
      } else {
        walk(entry, depth + 1)
      }
    }
  }
  walk(parsed, 0)

  if (found.length === 0) {
    throw new CoordinatorFormatError(
      'That JSON holds no output descriptor. Sparrow, Specter and Bitcoin Core all put one in ' +
        'a "desc" or "descriptor" field; this file has none.'
    )
  }

  // Bitcoin Core's importdescriptors array is the one shape worth naming, since
  // its `internal` flag is the only reliable statement of which branch a
  // descriptor covers.
  const isCore = Array.isArray(parsed) && found.some((entry) => entry.internal !== undefined)

  return {
    format: isCore ? 'core-importdescriptors' : 'json',
    ...(name === undefined ? {} : { name }),
    descriptors: found.map((entry) => ({
      ...canonicalise(entry.descriptor),
      ...(entry.internal === undefined ? {} : { change: entry.internal }),
    })),
    unverifiedClaims: [],
  }
}

/**
 * Caravan's wallet configuration, the file its "Download Wallet Details"
 * writes (caravan-bitcoin/caravan, apps/coordinator/src/selectors/wallet.ts,
 * getWalletDetailsText).
 *
 * Like a Coldcard file it holds keys and a policy and no descriptor, so one is
 * ASSEMBLED, under the same rule: every field it is built from is required and
 * none is defaulted (INV-COORD-8). Caravan builds every address from its keys
 * sorted (packages/caravan-bitcoin/src/braid.ts, "// BIP67"), deposit on /0/i
 * and change on /1/i below each extended key (WalletGenerator.jsx), so the
 * wallet is sortedmulti over /0/* and /1/*.
 *
 * A key whose origin the file does not know is read WITHOUT one. Caravan
 * writes a placeholder path for a key entered as text and "", "unknown" or
 * 00000000 for a fingerprint it never had. Sparrow puts the script type's
 * default path in its place, which gives the key an origin nobody wrote. The
 * addresses are the same either way, since they derive from the extended key,
 * and registration finds this device's own key by its key material, not its
 * origin. What changes is that the review shows no origin rather than an
 * invented one.
 */
function importCaravan(file: Readonly<Record<string, unknown>>): CoordinatorImport {
  const addressType = file['addressType']
  const wrap = typeof addressType === 'string' ? CARAVAN_WRAPPERS.get(addressType) : undefined
  if (wrap === undefined) {
    throw new CoordinatorFormatError(
      `That Caravan wallet has address type ${JSON.stringify(addressType)}. The descriptor is ` +
        `assembled from it, so only P2WSH, P2SH-P2WSH and P2SH are read.`
    )
  }

  const network = file['network']
  if (typeof network !== 'string' || !CARAVAN_NETWORKS.includes(network)) {
    throw new CoordinatorFormatError(
      `That Caravan wallet names network ${JSON.stringify(network)}. Caravan writes mainnet, ` +
        `testnet, regtest or signet.`
    )
  }

  const quorum = file['quorum']
  const threshold = isRecord(quorum) ? wholeNumber(quorum['requiredSigners']) : undefined
  const signers = isRecord(quorum) ? wholeNumber(quorum['totalSigners']) : undefined
  const entries = file['extendedPublicKeys']
  if (threshold === undefined || signers === undefined || !Array.isArray(entries)) {
    throw new CoordinatorFormatError(
      'That Caravan wallet is missing quorum.requiredSigners, quorum.totalSigners or ' +
        'extendedPublicKeys. The descriptor is assembled from all three, and guessing any of ' +
        'them would produce a different wallet.'
    )
  }
  if (signers !== entries.length) {
    throw new CoordinatorFormatError(
      `The quorum says ${String(signers)} signers and the file lists ` +
        `${String(entries.length)} keys. Refusing to guess which is right.`
    )
  }
  if (threshold < 1 || threshold > signers) {
    throw new CoordinatorFormatError(
      `A ${String(threshold)} of ${String(signers)} quorum is not satisfiable.`
    )
  }

  const claims: string[] = [
    `Quorum says ${String(threshold)} of ${String(signers)}.`,
    `Address type says ${addressType as string}.`,
    `Network says ${network}.`,
  ]
  const mainnet = network === 'mainnet'

  const keys = entries.map((entry, i) => {
    const label = `key ${String(i + 1)}`
    if (!isRecord(entry) || typeof entry['xpub'] !== 'string') {
      throw new CoordinatorFormatError(`The Caravan wallet's ${label} has no xpub.`)
    }
    const xpub = entry['xpub'].trim()
    // The prefix is the one place the key states its network, and the network
    // line is the file's own claim, so the two have to agree.
    if (MAINNET_PREFIXES.includes(xpub.slice(0, 4)) !== mainnet) {
      throw new CoordinatorFormatError(
        `The Caravan wallet says ${network} and its ${label} is ${xpub.slice(0, 4)}, a key for ` +
          `${mainnet ? 'a test network' : 'mainnet'}. Refusing a file that disagrees with itself.`
      )
    }
    const name = typeof entry['name'] === 'string' ? entry['name'] : label
    const fingerprint = caravanFingerprint(entry['xfp'], name)
    const path = caravanPath(entry['bip32Path'], name)
    if (fingerprint === undefined || path === undefined) {
      claims.push(
        `The file records no origin for ${JSON.stringify(name)}, so it is read without one.`
      )
      return xpub
    }
    return `[${fingerprint}${path}]${xpub}`
  })

  const stated = file['startingAddressIndex']
  if (stated !== undefined) {
    const start = wholeNumber(stated)
    if (start === undefined || start < 0 || start >= 2 ** 31) {
      throw new CoordinatorFormatError(
        `Cannot read the starting address index ${JSON.stringify(stated)}.`
      )
    }
    // It changes no address. Caravan begins scanning there and never shows or
    // spends what is below it, so a user comparing receive addresses with
    // Caravan should know where Caravan's list starts.
    if (start > 0) {
      claims.push(
        `Starting address index says ${String(start)}: Caravan ignores this wallet's ` +
          `addresses below it.`
      )
    }
  }

  const descriptors = [false, true].map((change) => {
    const branch = change ? '1' : '0'
    const inner = `sortedmulti(${String(threshold)},${keys.map((k) => `${k}/${branch}/*`).join(',')})`
    return { ...canonicalise(wrap(inner)), change }
  })

  const walletName = file['name']
  return {
    format: 'caravan',
    ...(typeof walletName === 'string' && walletName.length > 0 ? { name: walletName } : {}),
    descriptors,
    unverifiedClaims: claims,
  }
}

/**
 * Caravan's three address types, plus the spelling Sparrow's Caravan export
 * writes for the nested one (CaravanMultisig.java, `replace('-', '_')`). Each
 * names exactly one script. Caravan's types list P2TR, which nothing in it can
 * build, and a file that says so is refused like any other unknown type.
 */
const CARAVAN_WRAPPERS: ReadonlyMap<string, (inner: string) => string> = new Map([
  ['P2WSH', (inner: string) => `wsh(${inner})`],
  ['P2SH-P2WSH', (inner: string) => `sh(wsh(${inner}))`],
  ['P2SH_P2WSH', (inner: string) => `sh(wsh(${inner}))`],
  ['P2SH', (inner: string) => `sh(${inner})`],
])

const CARAVAN_NETWORKS: readonly string[] = ['mainnet', 'testnet', 'regtest', 'signet']

/** Extended public key prefixes on mainnet; every other one parse.ts accepts is a test network's. */
const MAINNET_PREFIXES: readonly string[] = ['xpub', 'ypub', 'zpub', 'Ypub', 'Zpub']

/**
 * A key's master fingerprint, or undefined where Caravan marks it unknown.
 *
 * Caravan writes "" for a key entered as text, "unknown" when it re-exports a
 * file that had none, and 00000000 for one it was given as "Unknown". Any
 * other value that is not eight hex characters is refused, not dropped.
 */
function caravanFingerprint(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '' || /^unknown$/i.test(text) || text === '00000000') return undefined
    if (/^[0-9a-fA-F]{8}$/.test(text)) return text.toLowerCase()
  }
  throw new CoordinatorFormatError(
    `Cannot read the fingerprint ${JSON.stringify(value)} of ${JSON.stringify(name)}.`
  )
}

/**
 * A key's origin path below the master, without the leading `m`, or undefined
 * where Caravan marks it unknown. For a key entered as text Caravan writes
 * "Unknown (make sure you have written this down previously!)".
 */
function caravanPath(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') {
    const text = value.trim()
    if (/unknown/i.test(text)) return undefined
    if (/^m(\/\d+['hH]?)*$/.test(text)) return text.slice(1).replace(/[hH]/g, "'")
  }
  throw new CoordinatorFormatError(
    `Cannot read the derivation path ${JSON.stringify(value)} of ${JSON.stringify(name)}.`
  )
}

/** A JSON number that is a whole number, or undefined for anything else, "2" included. */
function wholeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Cheap shape test, before the real parser is asked. */
function looksLikeDescriptor(value: string): boolean {
  return /^(wsh|sh|wpkh|pkh|pk|tr|combo|addr|raw)\(/.test(value.trim())
}

/**
 * Parse with our own strict parser and re-emit with a checksum.
 *
 * Every path into this module ends here, so a vendor-specific reader cannot
 * produce something the descriptor parser would reject. A checksum is recomputed
 * rather than trusted: some exporters omit it, and one that supplied a wrong one
 * would otherwise be recorded verbatim.
 */
function canonicalise(body: string): { descriptor: string; parsed: Descriptor } {
  const trimmed = body.trim()
  const withoutChecksum = trimmed.includes('#') ? trimmed.slice(0, trimmed.indexOf('#')) : trimmed

  let parsed: Descriptor
  try {
    parsed = parseDescriptor(withChecksum(withoutChecksum))
  } catch (err) {
    throw new CoordinatorFormatError(
      `That file holds something this device will not accept as a descriptor. ` +
        (err as Error).message
    )
  }

  // A checksum that was present and wrong is worth saying out loud: it means
  // the file was edited or corrupted after the exporter wrote it.
  if (trimmed.includes('#')) {
    const supplied = trimmed.slice(trimmed.indexOf('#'))
    const computed = withChecksum(withoutChecksum)
    if (!computed.endsWith(supplied)) {
      throw new CoordinatorFormatError(
        `The descriptor in that file carries checksum ${supplied}, and its contents check to ` +
          `${computed.slice(computed.indexOf('#'))}. The file has been altered since it was written.`
      )
    }
  }

  return { descriptor: withChecksum(withoutChecksum), parsed }
}

/**
 * Write a bundle a coordinator can read back.
 *
 * JSON rather than a vendor's own format, because every coordinator worth using
 * reads a descriptor out of JSON and none of them agree on anything else. The
 * canonical descriptor is the payload; the rest is context for a human.
 */
export interface BundleOptions {
  readonly name: string
  readonly network: string
  readonly descriptors: readonly { readonly descriptor: string; readonly change: boolean }[]
  /** This device's own key, so a coordinator can identify which cosigner we are. */
  readonly ourKey?: { readonly fingerprint: string; readonly path: string; readonly xpub: string }
}

export function exportBundle(options: BundleOptions): string {
  const document = JSON.stringify(
    {
      format: 'nullroute-descriptor-bundle',
      version: 1,
      name: options.name,
      network: options.network,
      descriptors: options.descriptors.map((entry) => ({
        desc: entry.descriptor,
        internal: entry.change,
        active: true,
        timestamp: 'now',
        range: [0, 999],
      })),
      ...(options.ourKey === undefined
        ? {}
        : {
            cosigner: {
              fingerprint: options.ourKey.fingerprint,
              path: options.ourKey.path,
              xpub: options.ourKey.xpub,
              key_expression: `[${options.ourKey.fingerprint}${options.ourKey.path.slice(1)}]${options.ourKey.xpub}`,
            },
          }),
    },
    null,
    2
  )
  // A trailing newline, because this is written to a file and a file that does
  // not end in one is a nuisance in every tool that reads it.
  return document + '\n'
}
