/**
 * An encrypted backup, edited anywhere, is described or refused and restored or
 * refused in the store's own error, and what a restore hands back is what was
 * sealed.
 *
 * Spec: daemon.store.backup
 *
 * A backup arrives from outside: a file that sat in a drawer, or one somebody
 * else made. The same fast-check fuzzing as packages/core/test/fuzz.test.ts,
 * with the seed vitest.setup.ts pins, but the edits are to the JSON's fields
 * rather than its bytes: an edited byte nearly always stops at JSON.parse, and
 * the checks worth reaching are behind it. Each case replaces or removes one
 * to three fields anywhere in the document, with another JSON value, base64 or
 * hex of other bytes, a number at a bound, or a name every object inherits.
 *
 * TWO KINDS. Edits outside the ciphertext, made by whoever holds the file:
 * the restore refuses, or hands back exactly what was sealed, since nothing
 * outside the envelope may decide anything (INV-BACKUP-2, INV-BACKUP-3). And
 * edits to what is sealed, made by whoever made the file and so knows its
 * passphrase: the restore refuses, or hands back a network this device knows
 * and a seed it can derive from.
 *
 * FUZZ_RUNS and FAST_CHECK_SEED widen a local run. CI runs the default.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { base64, hex } from '@scure/base'
import { NETWORKS, SIGNET, Secret, masterFingerprint } from '@nullroute/core'
import { StoreError, seal } from '../src/store/envelope.js'
import {
  createBackup,
  describeBackup,
  restoreBackup,
  type RestoredBackup,
} from '../src/store/backup.js'

const RUNS = Number(process.env['FUZZ_RUNS'] ?? 300)
const SLOWEST_MS = 3000
const TIMEOUT = 120_000

/** Cheap parameters, so a case that opens costs milliseconds. */
const FAST = { m: 8192, t: 1, p: 1 } as const
const PASSPHRASE = 'correct horse battery staple'
const SEED_HEX = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
const REGISTRATIONS = ['wsh(sortedmulti(2,a,b,c))#aaaaaaaa', 'tr(x,multi_a(2,y,z))#bbbbbbbb']

function write(withSeed: boolean): string {
  using seed = Secret.fromBytes(hex.decode(SEED_HEX), 'fuzz-seed')
  const contents = { network: SIGNET, registrations: REGISTRATIONS, label: 'Family Vault' }
  return createBackup(
    withSeed ? { ...contents, seed, bip39Passphrase: true } : contents,
    PASSPHRASE,
    'v0.1.0-fuzz',
    FAST
  )
}

/** A restore as values, with the seed as hex, and the seed disposed. */
function view(restored: RestoredBackup): Record<string, unknown> {
  const { seed, network, ...rest } = restored
  const seedHex = seed === undefined ? undefined : hex.encode(seed.bytes)
  seed?.dispose()
  return { ...rest, network: network.id, seed: seedHex }
}

const SEEDS = [write(false), write(true)]
const ORIGINALS = SEEDS.map((text) => view(restoreBackup(text, PASSPHRASE)))

// --- edits ---------------------------------------------------------------------

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

/** Every place in a document a value sits, as the keys that lead there. */
function places(value: Json, at: readonly string[] = []): string[][] {
  if (value === null || typeof value !== 'object') return []
  return Object.keys(value).flatMap((key) => {
    const here = [...at, key]
    return [here, ...places((value as Record<string, Json>)[key] ?? null, here)]
  })
}

/** Set or, for undefined, remove the value at a place. */
function put(document: Json, place: readonly string[], value: Json | undefined): void {
  let parent = document as Record<string, Json>
  for (const key of place.slice(0, -1)) parent = parent[key] as Record<string, Json>
  const last = place.at(-1) ?? ''
  if (value === undefined) {
    Reflect.deleteProperty(parent, last)
  } else {
    // Defined rather than assigned, so a key that names a prototype is a key.
    Object.defineProperty(parent, last, { value, enumerable: true, writable: true })
  }
}

const REPLACEMENT: fc.Arbitrary<Json | undefined> = fc.oneof(
  fc.jsonValue() as fc.Arbitrary<Json>,
  fc.uint8Array({ maxLength: 80 }).map((bytes) => base64.encode(bytes)),
  fc.uint8Array({ maxLength: 80 }).map((bytes) => hex.encode(bytes)),
  fc.constantFrom(0, -1, 1, 1.5, 3, 4, 16, 17, 99, 8191, 8192, 65536, 65537, 1048576, 2 ** 31),
  fc.constantFrom(
    'constructor',
    '__proto__',
    'toString',
    'mainnet',
    'signet',
    'nullroute-backup',
    'nullroute-store',
    'argon2id',
    'aes-256-gcm',
    '!!not base64!!',
    ''
  ),
  fc.constant(undefined)
)
const EDITS = fc.array(fc.record({ place: fc.nat(), value: REPLACEMENT }), {
  minLength: 1,
  maxLength: 3,
})

function edited(
  document: Json,
  edits: readonly { place: number; value: Json | undefined }[]
): Json {
  for (const { place, value } of edits) {
    const all = places(document)
    const chosen = all[place % Math.max(1, all.length)]
    if (chosen === undefined) break
    put(document, chosen, value)
  }
  return document
}

/**
 * Milliseconds of CPU this process spent, as ipc.fuzz.test.ts measures. The
 * budget is for a parser that goes quadratic or worse on hostile input, and
 * the clock measured the scheduler instead: under make check beside other
 * work, a 16-key descriptor that reads in 60 ms took 4.4 seconds and failed.
 * Each test file runs in its own process, so this is the parser's own work.
 */
function cpuMs(since: NodeJS.CpuUsage): number {
  const used = process.cpuUsage(since)
  return (used.user + used.system) / 1000
}

/** Pass when `call` returns or throws a StoreError, within SLOWEST_MS of CPU. */
function fuzz<T>(arbitrary: fc.Arbitrary<T>, call: (input: T) => void): void {
  fc.assert(
    fc.property(arbitrary, (input) => {
      const started = process.cpuUsage()
      try {
        call(input)
      } catch (err) {
        if (!(err instanceof StoreError)) throw err
      }
      const took = cpuMs(started)
      if (took > SLOWEST_MS) throw new Error(`took ${String(Math.round(took))} ms of CPU`)
    }),
    { numRuns: RUNS }
  )
}

describe(
  'fuzz: a backup from outside is read or refused, never crashes',
  { timeout: TIMEOUT },
  () => {
    /**
     * INV-BACKUP-7. Whoever holds the file can edit anything outside the
     * ciphertext and the header the envelope authenticates. A restore of it
     * refuses, or is exactly what was sealed.
     */
    it('restores-what-was-sealed-or-refuses-whatever-is-edited-outside', () => {
      let opened = 0
      const outside = fc.tuple(fc.nat({ max: SEEDS.length - 1 }), EDITS).map(([which, edits]) => ({
        which,
        text: JSON.stringify(edited(JSON.parse(SEEDS[which] ?? '{}') as Json, edits)),
      }))
      fuzz(outside, ({ which, text }) => {
        try {
          describeBackup(text)
        } catch (err) {
          if (!(err instanceof StoreError)) throw err
        }
        const restored = view(restoreBackup(text, PASSPHRASE))
        opened += 1
        expect(restored).toEqual(ORIGINALS[which])
      })
      // Edits to the label, network and the like leave the envelope whole, so
      // some cases really open, and they are the ones the comparison is about.
      expect(opened).toBeGreaterThan(RUNS / 20)
    })

    /**
     * INV-BACKUP-7. Whoever made the file knows its passphrase and can seal
     * anything. A restore of it refuses in the store's own words, or hands back
     * a network this device knows and a seed it can derive from.
     */
    it('refuses-or-restores-something-usable-whatever-was-sealed', () => {
      let opened = 0
      const payload = {
        v: 1,
        network: 'signet',
        registrations: REGISTRATIONS,
        label: 'Family Vault',
        createdWith: 'v0.1.0-fuzz',
        seed: SEED_HEX,
        bip39Passphrase: true,
      }
      const sealed = fc
        .oneof(
          {
            arbitrary: EDITS.map((edits) => edited(structuredClone(payload) as Json, edits)),
            weight: 4,
          },
          { arbitrary: fc.jsonValue() as fc.Arbitrary<Json>, weight: 1 }
        )
        .map((inside) => {
          using plaintext = Secret.fromBytes(
            new TextEncoder().encode(JSON.stringify(inside)),
            'fuzz-payload'
          )
          const envelope = seal(plaintext, PASSPHRASE, FAST)
          return JSON.stringify({ ...JSON.parse(SEEDS[1] ?? '{}'), envelope })
        })
      fuzz(sealed, (text) => {
        const restored = restoreBackup(text, PASSPHRASE)
        opened += 1
        try {
          expect(Object.values(NETWORKS)).toContain(restored.network)
          expect(restored.registrations.every((entry) => typeof entry === 'string')).toBe(true)
          expect(typeof restored.label).toBe('string')
          expect(restored.hasSeed).toBe(restored.seed !== undefined)
          if (restored.seed !== undefined) masterFingerprint(restored.seed, restored.network)
        } finally {
          restored.seed?.dispose()
        }
      })
      expect(opened).toBeGreaterThan(RUNS / 20)
    })
  }
)
