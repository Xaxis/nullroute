/**
 * Every parser that reads what arrives from outside, fed mutations of the
 * vectors it is tested with, either reads the result or refuses it with its
 * own error.
 *
 * Spec: core.psbt.parse, core.psbt.review, core.qr.bbqr, core.qr.ur,
 * core.qr.ur-keys, core.qr.ur-descriptor, core.qr.pmofn,
 * core.descriptor.key-file, core.descriptor.parse, core.descriptor.coordinator
 *
 * WHAT THIS IS. A mutation fuzzer built on fast-check, which the entropy and
 * checksum property tests already use. Its corpus is every string in
 * spec/vectors and spec/interop: the published vectors and the real exports
 * the parsers are already tested against. Each case takes one of them and
 * applies one to four edits: a bit flipped, a byte set (to a CBOR head, 0x00,
 * 0xff, any byte, or a character the format uses), bytes deleted, duplicated
 * or inserted, the end cut off, or a run spliced in from another seed. The
 * edits are fast-check values, so a failure is shrunk to the fewest and
 * smallest edits that still fail, and the seed is the one vitest.setup.ts
 * pins for every property test here, so a failure repeats.
 *
 * The two cases that read deepest start from seeds that read cleanly and
 * change less, so they get past the first refusal: a PSBT has bytes
 * overwritten where they stand, and a quorum is changed around its keys.
 *
 * WHAT IT ASKS. That nothing else escapes: no TypeError from reading past
 * the end of something, no RangeError, no library error unwrapped, and no
 * case slower than a few seconds. A refusal with the parser's own error is
 * what a screen can show; anything else is a crash with a message nobody
 * wrote. It does not ask that a refusal is right, which the other tests do,
 * and it is not coverage-guided: it reaches what edits of real inputs reach.
 *
 * FUZZ_RUNS and FAST_CHECK_SEED widen a local run. CI runs the default.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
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
const RUNS = Number(process.env['FUZZ_RUNS'] ?? 300)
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

/** BBQr parts from the vectors, grouped into the transfers they came from. */
const TRANSFERS = Object.values(
  BBQR.reduce<Record<string, string[]>>((groups, part) => {
    ;(groups[part.slice(0, 6)] ??= []).push(part)
    return groups
  }, {})
).filter((group) => group.length > 1)

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/='
const BBQR_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789$'
const BYTEWORDS = 'abcdefghijklmnopqrstuvwxyz/-:0123456789'
const DESCRIPTOR_ALPHABET = "()[]{},/'h*<>;0123456789abcdefxpubtpubwshsortedmulti"
/** An extended key, or a raw one in hex, without its origin or its steps. */
const BARE_KEY =
  /[a-zA-Z]pub[1-9A-HJ-NP-Za-km-z]{100,}|(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{66}|[0-9a-f]{130})(?![0-9a-f])/g

// --- edits ---------------------------------------------------------------------

/** One change to a seed. Positions are taken modulo its length when applied. */
type Edit =
  | { readonly kind: 'flip'; readonly at: number; readonly bit: number }
  | { readonly kind: 'set'; readonly at: number; readonly byte: number }
  | { readonly kind: 'delete'; readonly at: number; readonly length: number }
  | { readonly kind: 'duplicate'; readonly at: number; readonly length: number }
  | { readonly kind: 'insert'; readonly at: number; readonly bytes: readonly number[] }
  | { readonly kind: 'truncate'; readonly at: number }
  | {
      readonly kind: 'splice'
      readonly at: number
      readonly other: number
      readonly from: number
      readonly length: number
    }

/** CBOR heads for 1, 2, 4 and 8 byte arguments and indefinite length, and the extremes. */
const INTERESTING = [0x00, 0xff, 0x7f, 0x80, 0x17, 0x18, 0x19, 0x1a, 0x1b, 0x1f, 0x9f, 0xbf, 0xd9]
// Unbiased: fast-check favours small numbers, which would put most edits
// in the first bytes of every seed.
const AT = fc.noBias(fc.nat({ max: 0xffff }))

function byteFor(alphabet: string): fc.Arbitrary<number> {
  const codes = Array.from(alphabet, (char) => char.charCodeAt(0))
  return fc.oneof(
    fc.constantFrom(...INTERESTING),
    fc.nat({ max: 255 }),
    ...(codes.length > 0 ? [fc.constantFrom(...codes)] : [])
  )
}

/** Edits that leave the length alone, so the framing around them holds. */
function inPlace(alphabet = ''): fc.Arbitrary<Edit> {
  return fc.oneof(
    fc.record({ kind: fc.constant('flip' as const), at: AT, bit: fc.nat({ max: 7 }) }),
    fc.record({ kind: fc.constant('set' as const), at: AT, byte: byteFor(alphabet) })
  )
}

function anyEdit(alphabet = ''): fc.Arbitrary<Edit> {
  const length = (max: number) => fc.integer({ min: 1, max })
  return fc.oneof(
    inPlace(alphabet),
    fc.record({ kind: fc.constant('delete' as const), at: AT, length: length(8) }),
    fc.record({ kind: fc.constant('duplicate' as const), at: AT, length: length(16) }),
    fc.record({
      kind: fc.constant('insert' as const),
      at: AT,
      bytes: fc.array(byteFor(alphabet), { minLength: 1, maxLength: 8 }),
    }),
    fc.record({ kind: fc.constant('truncate' as const), at: AT }),
    fc.record({
      kind: fc.constant('splice' as const),
      at: AT,
      other: fc.nat(),
      from: AT,
      length: length(32),
    })
  )
}

function apply(
  seed: Uint8Array,
  edits: readonly Edit[],
  others: readonly Uint8Array[]
): Uint8Array {
  let b = Array.from(seed)
  for (const edit of edits) {
    const at = edit.at % (b.length + 1)
    switch (edit.kind) {
      case 'flip':
        if (at < b.length) b[at] = (b[at] ?? 0) ^ (1 << edit.bit)
        break
      case 'set':
        if (at < b.length) b[at] = edit.byte
        break
      case 'delete':
        b.splice(at, edit.length)
        break
      case 'duplicate':
        b.splice(at, 0, ...b.slice(at, at + edit.length))
        break
      case 'insert':
        b.splice(at, 0, ...edit.bytes)
        break
      case 'truncate':
        b = b.slice(0, at)
        break
      case 'splice': {
        const other = others.length > 0 ? (others[edit.other % others.length] ?? seed) : seed
        const from = edit.from % (other.length + 1)
        b.splice(at, 0, ...other.slice(from, from + edit.length))
        break
      }
    }
  }
  return Uint8Array.from(b)
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** One of `seeds` with one to four edits applied. */
function mutated(seeds: readonly Uint8Array[], edit = anyEdit()): fc.Arbitrary<Uint8Array> {
  return fc
    .tuple(fc.constantFrom(...seeds), fc.array(edit, { minLength: 1, maxLength: 4 }))
    .map(([seed, edits]) => apply(seed, edits, seeds))
}

/** The same for text, edited as its UTF-8 bytes. */
function mutatedText(seeds: readonly string[], alphabet: string): fc.Arbitrary<string> {
  return mutated(
    seeds.map((seed) => encoder.encode(seed)),
    anyEdit(alphabet)
  ).map((bytes) => decoder.decode(bytes))
}

function editText(text: string, edits: readonly Edit[], others: readonly string[]): string {
  const bytes = others.map((other) => encoder.encode(other))
  return decoder.decode(apply(encoder.encode(text), edits, bytes))
}

// --- the harness -------------------------------------------------------------

type ErrorClass = abstract new (...args: never[]) => Error

/**
 * Pass when every input is read or refused with one of `allowed`, within
 * SLOWEST_MS. fast-check stops at the first input that throws anything else
 * and reports the fewest edits that still do.
 */
async function fuzz<T>(
  arbitrary: fc.Arbitrary<T>,
  allowed: readonly ErrorClass[],
  call: (input: T) => unknown
): Promise<void> {
  await fc.assert(
    fc.asyncProperty(arbitrary, async (input) => {
      const started = performance.now()
      try {
        await call(input)
      } catch (err) {
        if (!allowed.some((type) => err instanceof type)) throw err
      }
      const took = performance.now() - started
      if (took > SLOWEST_MS) throw new Error(`took ${String(Math.round(took))} ms`)
    }),
    { numRuns: RUNS }
  )
}

const REVIEW = { network: MAINNET, isChange: () => undefined }
const EDITS = (alphabet: string) => fc.array(anyEdit(alphabet), { minLength: 1, maxLength: 4 })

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
      await fuzz(mutated(PSBT_BYTES), [PsbtError], parsePsbt)
      await fuzz(mutatedText(PSBTS, BASE64), [PsbtError], parsePsbt)
    })

    /** INV-PSBT-25. */
    it('psbt-review-of-what-parses-throws-only-psbt-error', async () => {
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
      await fuzz(fc.oneof(mutated(readable, inPlace()), mutated(readable)), [PsbtError], review)
      // Review is really reached, not only the parser's refusals. A check that
      // the case is not empty, not a target: the pinned seed reaches about a
      // tenth, and another seed should not fail on luck.
      expect(reviewed).toBeGreaterThan(RUNS / 20)
    })

    /** INV-QR-12. */
    it('bbqr-refuses-mutated-parts-and-transfers-with-bbqr-error', async () => {
      await fuzz(mutatedText(BBQR, BBQR_ALPHABET), [BbqrError], parseBbqrPart)
      // A real transfer with one of its parts edited.
      const transfer = fc
        .tuple(fc.constantFrom(...TRANSFERS), fc.nat(), EDITS(BBQR_ALPHABET))
        .map(([parts, which, edits]) =>
          parts.map((part, i) => (i === which % parts.length ? editText(part, edits, parts) : part))
        )
      await fuzz(transfer, [BbqrError], async (parts) => {
        const collector = new BbqrCollector()
        for (const part of parts) collector.add(part)
        if (collector.complete) await collector.assemble()
      })
    })

    /** INV-UR-7. */
    it('ur-refuses-mutated-frames-and-psbts-with-ur-or-psbt-error', async () => {
      await fuzz(mutatedText(URS, BYTEWORDS), [UrError], (text) => {
        new UrDecoder().receive(text)
      })
      const psbt = fc
        .tuple(fc.constantFrom('crypto-psbt', 'psbt'), mutated(CBORS))
        .map(([type, cbor]) => ({ type, cbor }))
      await fuzz(psbt, [UrError, PsbtError], psbtFromUr)
    })

    /** INV-URKEY-5. */
    it('ur-keys-refuses-mutated-cbor-with-ur-error', async () => {
      const key = fc
        .tuple(
          fc.constantFrom('crypto-account', 'account-descriptor', 'crypto-hdkey', 'hdkey'),
          mutated(CBORS)
        )
        .map(([type, cbor]) => ({ type, cbor }))
      await fuzz(key, [UrError], keyFromUr)
      await fuzz(
        mutated(CBORS).map((cbor) => ({ type: 'bytes', cbor })),
        [UrError],
        textFromUr
      )
    })

    /** INV-URDESC-3. */
    it('ur-descriptor-refuses-mutated-cbor-with-ur-error', async () => {
      const output = mutated(CBORS).map((cbor) => ({ type: 'crypto-output', cbor }))
      await fuzz(output, [UrError], descriptorFromUr)
    })

    /** INV-PMOFN-3. */
    it('pmofn-refuses-mutated-frames-with-pmofn-error', async () => {
      // Text from the interop files cut into one to four numbered frames, one
      // of them edited.
      const frames = fc
        .tuple(
          fc.constantFrom(...INTEROP),
          fc.integer({ min: 1, max: 4 }),
          fc.nat(),
          EDITS('p0123456789of ')
        )
        .map(([file, n, which, edits]) => {
          const text = file.slice(0, 900)
          const len = Math.ceil(text.length / n)
          const cut = Array.from(
            { length: n },
            (_, i) => `p${String(i + 1)}of${String(n)} ${text.slice(i * len, (i + 1) * len)}`
          )
          return cut.map((frame, i) => (i === which % n ? editText(frame, edits, cut) : frame))
        })
      await fuzz(frames, [PmofnError], (list) => {
        const collector = new PmofnCollector()
        for (const frame of list) collector.add(frame)
        if (collector.complete) collector.text()
      })
    })

    /** INV-KEYFILE-3. */
    it('key-file-refuses-mutated-files-with-key-file-error', async () => {
      const alphabet = '{}[]":,0123456789abcdefABCDEFhm/\'tpubxpub '
      await fuzz(mutatedText(KEY_FILES, alphabet), [KeyFileError], readCosignerKey)
    })

    /**
     * INV-DPARSE-15. What parses is read on as far as the device reads a
     * quorum, through its shape to its first addresses on both branches,
     * because a key the parser let through failed there with the curve
     * library's own message (INV-DPARSE-14).
     */
    it('descriptor-parse-refuses-mutations-with-its-own-errors', async () => {
      const own = [DescriptorParseError, DescriptorChecksumError]
      // With the checksum recomputed, so an edit reaches the parser rather
      // than stopping at the checksum, and without.
      const body = mutatedText(DESCRIPTORS, DESCRIPTOR_ALPHABET)
      await fuzz(body, own, (text) => parseDescriptor(withChecksum(text)))
      await fuzz(body, own, (text) => parseDescriptor(text, { allowBadChecksum: true }))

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

      // A quorum is edited around its keys rather than through them: a changed
      // character in an extended key nearly always fails its base58 checksum,
      // and then nothing reaches the shape or the addresses. The keys are held
      // aside, the rest is edited (half the time one character where it
      // stands), and the keys go back in order, now and then one from another
      // quorum in place of its own, or another of its own, so it lists that
      // key twice (INV-DESC-11).
      const pool = quorums.flatMap((text) => text.match(BARE_KEY) ?? [])
      const around = "()[]{},/'h*<>;0123456789@"
      const swap = fc.oneof(
        { arbitrary: fc.constant(undefined), weight: 6 },
        {
          arbitrary: fc.record({ from: fc.constant('pool' as const), which: fc.nat() }),
          weight: 1,
        },
        { arbitrary: fc.record({ from: fc.constant('own' as const), which: fc.nat() }), weight: 1 }
      )
      const edited = fc
        .tuple(
          fc.constantFrom(...quorums),
          fc.oneof(
            fc
              .record({
                at: AT,
                byte: fc.constantFrom(...Array.from(around, (char) => char.charCodeAt(0))),
              })
              .map(({ at, byte }): Edit[] => [{ kind: 'set', at, byte }]),
            EDITS(around)
          ),
          fc.array(swap, { minLength: 16, maxLength: 16 })
        )
        .map(([text, edits, swaps]) => {
          const keys = text.match(BARE_KEY) ?? []
          let next = 0
          return editText(text.replace(BARE_KEY, '@'), edits, []).replace(/@/g, () => {
            const own = keys[next] ?? pool[next % pool.length] ?? ''
            const other = swaps[next]
            next += 1
            if (other === undefined) return own
            const from = other.from === 'pool' ? pool : keys
            return from[other.which % from.length] ?? own
          })
        })
      // And a quorum of raw keys with one hex digit changed and nothing else:
      // it still parses as hex, and about half the time the key is no longer
      // a point (INV-DPARSE-14). Few quorums in the corpus use raw keys, so
      // they get a branch of their own rather than a share of the one above.
      const RAW = /(?<![0-9a-f])(?:[0-9a-f]{64}|[0-9a-f]{66}|[0-9a-f]{130})(?![0-9a-f])/g
      const raw = quorums.filter((text) => (text.match(RAW) ?? []).length > 0)
      expect(raw.length).toBeGreaterThan(2)
      const digit = fc
        .tuple(fc.constantFrom(...raw), fc.nat(), AT, fc.nat({ max: 15 }))
        .map(([text, which, at, value]) => {
          const keys = text.match(RAW) ?? []
          const target = which % keys.length
          let seen = 0
          return text.replace(RAW, (key) => {
            seen += 1
            if (seen - 1 !== target) return key
            const i = at % key.length
            return `${key.slice(0, i)}${value.toString(16)}${key.slice(i + 1)}`
          })
        })
      const quorum = fc.oneof(edited, digit)
      await fuzz(quorum, own, derive)
      // Derivation is really reached, as for review above.
      expect(derived).toBeGreaterThan(RUNS / 20)
    })

    /** INV-COORD-12. */
    it('coordinator-import-refuses-mutated-files-with-coordinator-format-error', async () => {
      const file = mutatedText(INTEROP, '{}[]":,\n0123456789abcdef/\'h*<>;#')
      await fuzz(file, [CoordinatorFormatError], importCoordinatorFile)
    })
  }
)
