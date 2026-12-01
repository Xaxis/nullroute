/**
 * Every parser that reads what arrives from outside, fed mutations of the
 * vectors it is tested with, either reads the result or refuses it with its
 * own error.
 *
 * Spec: core.psbt.parse, core.psbt.review, core.qr.bbqr, core.qr.ur,
 * core.qr.ur-keys, core.qr.ur-descriptor, core.qr.pmofn,
 * core.descriptor.key-file, core.descriptor.parse, core.descriptor.coordinator
 *
 * WHAT THIS IS. A seeded mutation fuzzer, written here because adding a
 * fuzzing library means adding a dependency. Its corpus is every string in
 * spec/vectors and spec/interop: the published vectors and the real exports
 * the parsers are already tested against. Each case applies one to four of
 * bit flips, interesting bytes (CBOR heads, 0x00, 0xff), deletions,
 * duplications, insertions, truncations and splices from another seed. The
 * two cases that read deepest start from seeds that read cleanly and change
 * less, so they get past the first refusal: a PSBT has bytes overwritten
 * where they stand, and a quorum is changed around its keys. Each run is the
 * same run: the seed is fixed, so a failure reproduces.
 *
 * WHAT IT ASKS. That nothing else escapes: no TypeError from reading past
 * the end of something, no RangeError, no library error unwrapped, and no
 * case slower than a few seconds. A refusal with the parser's own error is
 * what a screen can show; anything else is a crash with a message nobody
 * wrote. It does not ask that a refusal is right, which the other tests do,
 * and it is not coverage-guided: it reaches what mutations of real inputs
 * reach.
 *
 * FUZZ_CASES and FUZZ_SEED widen a local run. CI runs the default.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { base64 } from '@scure/base'
import { parsePsbt } from '../src/psbt/parse.js'
import { PsbtError, reviewTransaction } from '../src/psbt/review.js'
import { signatureProgress } from '../src/psbt/quorum.js'
import { fingerprintsNamedBy } from '../src/psbt/attribution.js'
import { BbqrCollector, BbqrError, parseBbqrPart } from '../src/qr/bbqr.js'
import { UrDecoder, psbtFromUr } from '../src/qr/ur.js'
import { UrError } from '../src/qr/ur-fountain.js'
import { keyFromUr, textFromUr } from '../src/qr/ur-keys.js'
import { descriptorFromUr } from '../src/qr/ur-descriptor.js'
import { PmofnCollector, PmofnError } from '../src/qr/pmofn.js'
import { KeyFileError, readCosignerKey } from '../src/descriptor/key-file.js'
import { DescriptorParseError, parseDescriptor } from '../src/descriptor/parse.js'
import { DescriptorChecksumError, withChecksum } from '../src/descriptor/checksum.js'
import { multisigShape } from '../src/descriptor/multisig.js'
import { deriveQuorumAddresses } from '../src/descriptor/quorum-addresses.js'
import { CoordinatorFormatError, importCoordinatorFile } from '../src/descriptor/coordinator.js'
import { MAINNET } from '../src/network/networks.js'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const CASES = Number(process.env['FUZZ_CASES'] ?? 300)
const SEED = Number(process.env['FUZZ_SEED'] ?? 20261130)
const SLOWEST_MS = 3000
const TIMEOUT = 120_000

// --- the corpus ------------------------------------------------------------

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

const STRINGS: string[] = []
function collect(value: unknown): void {
  if (typeof value === 'string') STRINGS.push(value)
  else if (Array.isArray(value)) value.forEach(collect)
  else if (value !== null && typeof value === 'object') Object.values(value).forEach(collect)
}

const INTEROP: string[] = []
for (const path of [...files(join(ROOT, 'spec/vectors')), ...files(join(ROOT, 'spec/interop'))]) {
  const raw = readFileSync(path, 'utf8')
  if (path.endsWith('.json')) {
    try {
      collect(JSON.parse(raw))
    } catch {
      // Not every .json under spec/ is meant to parse: some are refusal fixtures.
    }
  }
  if (path.includes('/spec/interop/') && !/(SHA256SUMS|LICENSE|README\.md)$/.test(path)) {
    INTEROP.push(raw)
  }
}

const unique = (list: string[]): string[] => [...new Set(list)]
const PSBTS = unique(STRINGS.filter((s) => s.startsWith('cHNidP')))
const PSBT_BYTES = PSBTS.map((s) => base64.decode(s))
const BBQR = unique(STRINGS.filter((s) => s.startsWith('B$')))
const URS = unique(STRINGS.filter((s) => /^ur:/i.test(s))).map((s) => s.toLowerCase())
const DESCRIPTORS = unique(
  STRINGS.filter((s) => /^(sh|wsh|wpkh|pkh|tr|pk|multi|sortedmulti|combo|addr|raw)\(/.test(s))
).map((s) => s.split('#')[0] ?? s)
const KEY_FILES = INTEROP.filter((raw) => raw.includes('"p2wsh_deriv"'))

/** Every single-part UR in the corpus, decoded: the CBOR a mutation starts from. */
const SINGLES = URS.flatMap((text) => {
  try {
    const decoder = new UrDecoder()
    decoder.receive(text)
    return decoder.complete ? [decoder.result()] : []
  } catch {
    return []
  }
})
const CBORS = SINGLES.map((ur) => ur.cbor)

// --- mutation --------------------------------------------------------------

/** Mulberry32: small, seeded and the same everywhere. Not for anything secret. */
function generator(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Mutator {
  readonly int: (n: number) => number
  readonly pick: <T>(list: readonly T[]) => T
  readonly bytes: (input: Uint8Array, others: readonly Uint8Array[]) => Uint8Array
  /** One to four bytes replaced where they stand, so the framing around them holds. */
  readonly overwrite: (input: Uint8Array) => Uint8Array
  readonly text: (input: string, others: readonly string[], alphabet: string) => string
}

const INTERESTING = [0x00, 0xff, 0x7f, 0x80, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1f, 0x9f, 0xbf, 0xd9]

function mutator(seed: number): Mutator {
  const next = generator(seed)
  const int = (n: number): number => Math.floor(next() * n)
  const pick = <T>(list: readonly T[]): T => {
    const item = list[int(list.length)]
    if (item === undefined) throw new Error('empty corpus')
    return item
  }
  const bytes = (input: Uint8Array, others: readonly Uint8Array[]): Uint8Array => {
    let b = Array.from(input)
    const rounds = 1 + int(4)
    for (let r = 0; r < rounds; r += 1) {
      const at = int(b.length + 1)
      switch (int(8)) {
        case 0:
          if (at < b.length) b[at] = (b[at] ?? 0) ^ (1 << int(8))
          break
        case 1:
          if (at < b.length) b[at] = pick(INTERESTING)
          break
        case 2:
          b.splice(at, 1 + int(8))
          break
        case 3:
          b.splice(at, 0, ...b.slice(at, at + 1 + int(16)))
          break
        case 4:
          b.splice(at, 0, ...Array.from({ length: 1 + int(8) }, () => int(256)))
          break
        case 5:
          b = b.slice(0, at)
          break
        case 6:
          if (at < b.length) b[at] = int(256)
          break
        default: {
          const other = others.length > 0 ? Array.from(pick(others)) : []
          const from = int(other.length + 1)
          b.splice(at, 0, ...other.slice(from, from + 1 + int(32)))
        }
      }
    }
    return Uint8Array.from(b)
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const text = (input: string, others: readonly string[], alphabet: string): string => {
    if (next() < 0.5) {
      // Code points, which is what a mutation should move; a surrogate pair
      // split in two is a case the byte branch below covers.
      const chars = Array.from(input)
      const rounds = 1 + int(4)
      for (let r = 0; r < rounds; r += 1) {
        const at = int(chars.length + 1)
        switch (int(4)) {
          case 0:
            chars[at] = alphabet[int(alphabet.length)] ?? ''
            break
          case 1:
            chars.splice(at, 1 + int(4))
            break
          case 2:
            chars.splice(at, 0, ...chars.slice(at, at + 1 + int(8)))
            break
          default:
            chars.length = at
        }
      }
      return chars.join('')
    }
    return decoder.decode(
      bytes(
        encoder.encode(input),
        others.map((other) => encoder.encode(other))
      )
    )
  }
  const overwrite = (input: Uint8Array): Uint8Array => {
    const b = Uint8Array.from(input)
    const rounds = 1 + int(4)
    for (let r = 0; r < rounds && b.length > 0; r += 1) {
      b[int(b.length)] = next() < 0.5 ? pick(INTERESTING) : int(256)
    }
    return b
  }
  return { int, pick, bytes, overwrite, text }
}

// --- the harness -------------------------------------------------------------

type ErrorClass = abstract new (...args: never[]) => Error

interface Escape {
  readonly error: string
  readonly input: string
}

/**
 * Run `call` on `cases` inputs from `make`, and return every case that threw
 * something other than `allowed`, or took longer than SLOWEST_MS.
 */
async function fuzz<T>(
  name: string,
  allowed: readonly ErrorClass[],
  make: (m: Mutator) => T,
  call: (input: T) => unknown
): Promise<Escape[]> {
  // Each target its own stream, so adding one does not move the others.
  let stream = 7
  for (let i = 0; i < name.length; i += 1) stream = Math.imul(stream, 31) + name.charCodeAt(i)
  const m = mutator(SEED ^ stream)
  const escapes: Escape[] = []
  for (let i = 0; i < CASES; i += 1) {
    const input = make(m)
    const started = performance.now()
    try {
      await call(input)
    } catch (err) {
      if (!allowed.some((type) => err instanceof type)) {
        escapes.push({
          error: `${(err as Error).constructor.name}: ${(err as Error).message}`,
          input: show(input),
        })
      }
    }
    const took = performance.now() - started
    if (took > SLOWEST_MS)
      escapes.push({ error: `took ${String(Math.round(took))} ms`, input: show(input) })
  }
  return escapes
}

function show(input: unknown): string {
  if (input instanceof Uint8Array)
    return Array.from(input, (b) => b.toString(16).padStart(2, '0')).join('')
  return JSON.stringify(input, (_, v: unknown) =>
    v instanceof Uint8Array ? Array.from(v, (b) => b.toString(16).padStart(2, '0')).join('') : v
  )
}

const REVIEW = { network: MAINNET, isChange: () => undefined }
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/='
const BBQR_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$'
const BYTEWORDS = 'abcdefghijklmnopqrstuvwxyz/-:0123456789'
const DESCRIPTOR_ALPHABET = "()[]{},/'h*<>;0123456789abcdefxpubtpubwshsortedmulti"
/** An extended key, or a raw one in hex, without its origin or its steps. */
const BARE_KEY =
  /[a-zA-Z]pub[1-9A-HJ-NP-Za-km-z]{100,}|(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{66}|[0-9a-f]{130})(?![0-9a-f])/g

/** BBQr parts from the vectors, grouped into the transfers they came from. */
const TRANSFERS = Object.values(
  BBQR.reduce<Record<string, string[]>>((groups, part) => {
    ;(groups[part.slice(0, 6)] ??= []).push(part)
    return groups
  }, {})
).filter((group) => group.length > 1)

/** Text from the interop files cut into one to four numbered frames. */
function pmofnFrames(m: Mutator): string[] {
  const text = m.pick(INTEROP).slice(0, 900)
  const n = 1 + m.int(4)
  const len = Math.ceil(text.length / n)
  const frames = Array.from(
    { length: n },
    (_, i) => `p${String(i + 1)}of${String(n)} ${text.slice(i * len, (i + 1) * len)}`
  )
  const k = m.int(frames.length)
  frames[k] = m.text(frames[k] ?? '', frames, 'p0123456789of ')
  return frames
}

describe(
  'fuzz: what arrives from outside is read or refused, never crashes a parser',
  { timeout: TIMEOUT },
  () => {
    it('has-a-corpus-of-every-kind', () => {
      expect(PSBTS.length).toBeGreaterThan(50)
      expect(TRANSFERS.length).toBeGreaterThan(2)
      expect(URS.length).toBeGreaterThan(50)
      expect(new Set(SINGLES.map((ur) => ur.type))).toEqual(
        new Set([
          'bytes',
          'seed',
          'psbt',
          'crypto-output',
          'crypto-account',
          'account-descriptor',
          'hdkey',
          'crypto-hdkey',
        ])
      )
      expect(DESCRIPTORS.length).toBeGreaterThan(100)
      expect(INTEROP.length).toBeGreaterThan(30)
      expect(KEY_FILES).toHaveLength(2)
    })

    /** INV-PSBT-24. */
    it('psbt-parse-refuses-mutations-with-psbt-error', async () => {
      const escapes = [
        ...(await fuzz(
          'psbt-bytes',
          [PsbtError],
          (m) => m.bytes(m.pick(PSBT_BYTES), PSBT_BYTES),
          parsePsbt
        )),
        ...(await fuzz(
          'psbt-text',
          [PsbtError],
          (m) => m.text(m.pick(PSBTS), PSBTS, BASE64),
          parsePsbt
        )),
      ]
      expect(escapes).toEqual([])
    })

    /** INV-PSBT-25. */
    it('psbt-review-of-what-parses-throws-only-psbt-error', async () => {
      let reviewed = 0
      const review = (bytes: Uint8Array): void => {
        let tx
        try {
          tx = parsePsbt(bytes)
        } catch (err) {
          if (err instanceof PsbtError) return
          throw err
        }
        reviewed += 1
        reviewTransaction(tx, REVIEW)
        signatureProgress(tx)
        fingerprintsNamedBy(tx)
      }
      // Half the cases overwrite bytes where they stand. A PSBT is a run of
      // length-prefixed fields, and nearly every insertion or deletion breaks
      // the framing, so without these almost nothing reaches review.
      // Seeds the parser reads as they are: the invalid BIP-174 vectors in the
      // corpus serve the parse case, and here would only be refused again.
      const readable = PSBT_BYTES.filter((bytes) => {
        try {
          parsePsbt(bytes)
          return true
        } catch {
          return false
        }
      })
      expect(readable.length).toBeGreaterThan(20)
      const psbt = (m: Mutator): Uint8Array => {
        const seed = m.pick(readable)
        return m.int(2) === 0 ? m.overwrite(seed) : m.bytes(seed, readable)
      }
      const escapes = await fuzz('psbt-review', [PsbtError], psbt, review)
      expect(escapes).toEqual([])
      // Review is really reached, not only the parser's refusals.
      expect(reviewed).toBeGreaterThan(CASES / 10)
    })

    /** INV-QR-12. */
    it('bbqr-refuses-mutated-parts-and-transfers-with-bbqr-error', async () => {
      const join = async (parts: string[]): Promise<void> => {
        const collector = new BbqrCollector()
        for (const part of parts) collector.add(part)
        if (collector.complete) await collector.assemble()
      }
      const mutated = (m: Mutator): string[] => {
        const parts = [...m.pick(TRANSFERS)]
        const k = m.int(parts.length)
        parts[k] = m.text(parts[k] ?? '', parts, BBQR_ALPHABET)
        return parts
      }
      const escapes = [
        ...(await fuzz(
          'bbqr-part',
          [BbqrError],
          (m) => m.text(m.pick(BBQR), BBQR, BBQR_ALPHABET),
          parseBbqrPart
        )),
        ...(await fuzz('bbqr-join', [BbqrError], mutated, join)),
      ]
      expect(escapes).toEqual([])
    })

    /** INV-UR-7. */
    it('ur-refuses-mutated-frames-and-psbts-with-ur-or-psbt-error', async () => {
      const receive = (text: string): void => {
        new UrDecoder().receive(text)
      }
      const psbt = (m: Mutator) => ({
        type: m.pick(['crypto-psbt', 'psbt']),
        cbor: m.bytes(m.pick(CBORS), CBORS),
      })
      const escapes = [
        ...(await fuzz('ur-text', [UrError], (m) => m.text(m.pick(URS), URS, BYTEWORDS), receive)),
        ...(await fuzz('ur-psbt', [UrError, PsbtError], psbt, psbtFromUr)),
      ]
      expect(escapes).toEqual([])
    })

    /** INV-URKEY-5. */
    it('ur-keys-refuses-mutated-cbor-with-ur-error', async () => {
      const key = (m: Mutator) => ({
        type: m.pick(['crypto-account', 'account-descriptor', 'crypto-hdkey', 'hdkey']),
        cbor: m.bytes(m.pick(CBORS), CBORS),
      })
      const bytes = (m: Mutator) => ({ type: 'bytes', cbor: m.bytes(m.pick(CBORS), CBORS) })
      const escapes = [
        ...(await fuzz('ur-key', [UrError], key, keyFromUr)),
        ...(await fuzz('ur-bytes', [UrError], bytes, textFromUr)),
      ]
      expect(escapes).toEqual([])
    })

    /** INV-URDESC-3. */
    it('ur-descriptor-refuses-mutated-cbor-with-ur-error', async () => {
      const output = (m: Mutator) => ({
        type: 'crypto-output',
        cbor: m.bytes(m.pick(CBORS), CBORS),
      })
      expect(await fuzz('ur-descriptor', [UrError], output, descriptorFromUr)).toEqual([])
    })

    /** INV-PMOFN-3. */
    it('pmofn-refuses-mutated-frames-with-pmofn-error', async () => {
      const join = (frames: string[]): void => {
        const collector = new PmofnCollector()
        for (const frame of frames) collector.add(frame)
        if (collector.complete) collector.text()
      }
      expect(await fuzz('pmofn', [PmofnError], pmofnFrames, join)).toEqual([])
    })

    /** INV-KEYFILE-3. */
    it('key-file-refuses-mutated-files-with-key-file-error', async () => {
      const alphabet = '{}[]":,0123456789abcdefABCDEFhm/\'tpubxpub '
      const file = (m: Mutator): string => m.text(m.pick(KEY_FILES), KEY_FILES, alphabet)
      expect(await fuzz('key-file', [KeyFileError], file, readCosignerKey)).toEqual([])
    })

    /**
     * INV-DPARSE-15. What parses is read on as far as the device reads a
     * quorum, through its shape to its first addresses on both branches,
     * because a key the parser let through failed there with the curve
     * library's own message (INV-DPARSE-14).
     */
    it('descriptor-parse-refuses-mutations-with-its-own-errors', async () => {
      const own = [DescriptorParseError, DescriptorChecksumError]
      const body = (m: Mutator): string =>
        m.text(m.pick(DESCRIPTORS), DESCRIPTORS, DESCRIPTOR_ALPHABET)
      let derived = 0
      const derive = (text: string): void => {
        const descriptor = parseDescriptor(withChecksum(text))
        if (descriptor.script.kind !== 'tr') multisigShape(descriptor)
        for (const change of [false, true]) {
          deriveQuorumAddresses(descriptor, { network: MAINNET, count: 2, change })
        }
        derived += 1
      }
      // Seeds that derive as they are, as for the PSBT review case.
      const quorums = DESCRIPTORS.filter((text) => {
        try {
          derive(text)
          return true
        } catch {
          return false
        }
      })
      expect(quorums.length).toBeGreaterThan(10)
      derived = 0
      // A quorum is mutated around its keys rather than through them: a
      // changed character in an extended key nearly always fails its base58
      // checksum, and then nothing reaches the shape or the addresses. The
      // keys are held aside, the rest is mutated, and the keys go back in
      // order, now and then one from another quorum in place of its own, and
      // now and then a raw one with a digit changed.
      const pool = quorums.flatMap((text) => text.match(BARE_KEY) ?? [])
      const quorum = (m: Mutator): string => {
        const text = m.pick(quorums)
        const keys = text.match(BARE_KEY) ?? []
        const around = text.replace(BARE_KEY, '@')
        const alphabet = "()[]{},/'h*<>;0123456789@"
        // Half the time one character changed where it stands, a threshold
        // or a step or a bracket, which more often still reads as a quorum.
        const at = m.int(around.length)
        const skeleton =
          m.int(2) === 0
            ? m.text(around, [], alphabet)
            : `${around.slice(0, at)}${alphabet[m.int(alphabet.length)] ?? ''}${around.slice(at + 1)}`
        let next = 0
        return skeleton.replace(/@/g, () => {
          const own = keys[next]
          next += 1
          const key = own === undefined || m.int(8) === 0 ? m.pick(pool) : own
          if (!/^[0-9a-f]+$/.test(key) || m.int(4) !== 0) return key
          // A raw key with one hex digit changed: it parses as hex, and about
          // half the time it is no longer a point (INV-DPARSE-14).
          const at = m.int(key.length)
          return `${key.slice(0, at)}${'0123456789abcdef'[m.int(16)] ?? ''}${key.slice(at + 1)}`
        })
      }
      const escapes = [
        // With the checksum recomputed, so a mutation reaches the parser rather
        // than stopping at the checksum.
        ...(await fuzz('descriptor-checksummed', own, body, (text) =>
          parseDescriptor(withChecksum(text))
        )),
        ...(await fuzz('descriptor-unchecked', own, body, (text) =>
          parseDescriptor(text, { allowBadChecksum: true })
        )),
        ...(await fuzz('descriptor-quorum', own, quorum, derive)),
      ]
      expect(escapes).toEqual([])
      // Derivation is really reached, not only the parser's refusals.
      expect(derived).toBeGreaterThan(CASES / 10)
    })

    /** INV-COORD-12. */
    it('coordinator-import-refuses-mutated-files-with-coordinator-format-error', async () => {
      const file = (m: Mutator): string =>
        m.text(m.pick(INTEROP), INTEROP, '{}[]":,\n0123456789abcdef/\'h*<>;#')
      expect(
        await fuzz('coordinator', [CoordinatorFormatError], file, importCoordinatorFile)
      ).toEqual([])
    })
  }
)
