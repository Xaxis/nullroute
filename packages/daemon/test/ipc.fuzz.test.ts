/**
 * Every IPC method, sent parameters it did not expect, answers in the daemon's
 * own words.
 *
 * Spec: daemon.ipc.socket
 *
 * The frontend is the only caller, and it sends what its screens build. The
 * daemon checks every parameter anyway, because a frontend is a browser and the
 * daemon holds the seed. This drives the handler the socket calls with what a
 * frontend could send by mistake or on purpose: each method's working request
 * from fixtures/ipc-methods.ts with one to three parameters replaced by another
 * JSON value, a number at a bound, a long string or a name every object
 * inherits, or removed, or given a parameter another method takes, or the
 * whole params replaced. And a method name that is not one: a random string,
 * or a name every object inherits. The same fast-check, seed and FUZZ_RUNS as
 * the parser fuzz tests.
 *
 * WHAT IT ASKS. That the answer is a result the socket can send or an error
 * this project raised: never a TypeError, RangeError, SyntaxError or
 * ReferenceError, which is how a parameter nobody checked shows itself, and
 * never an error whose stack starts inside node_modules, which is a library's
 * words reaching the screen; that no answer carries the seed or its entropy
 * (INV-KEY-1); and that no request costs more than a few seconds of CPU. CPU
 * rather than the clock, because on a busy machine the clock measures the
 * machine. An error this project raises that quotes a library's message, as a
 * PSBT that will not decode does, passes: the wrapping is the choice.
 *
 * A wallet is loaded before each case and the store and registry are real, at
 * a test cost, so methods reach their bodies rather than stopping at "no
 * wallet". Cases share them, so one may find what an earlier one left.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { mnemonicToSeed, wordsToEntropy } from '@nullroute/core'
import { createHandler } from '../src/handler.js'
import { Session } from '../src/session.js'
import { WalletRegistry } from '../src/store/registry.js'
import { WalletStore } from '../src/store/store.js'
import type { BootAttestation } from '../src/boot/attestation.js'
import { MNEMONIC, PARAMS, PASSPHRASE, declaredMethods, leakForms } from './fixtures/ipc-methods.js'

const RUNS = Number(process.env['FUZZ_RUNS'] ?? 300)
const SLOWEST_MS = 3000
const TIMEOUT = 180_000
const FAST = { m: 8192, t: 1, p: 1 } as const

/** How a parameter nobody checked shows itself. */
const FAULTS = [TypeError, RangeError, SyntaxError, ReferenceError] as const

const INHERITED = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']

const attestation: BootAttestation = {
  rootHash: 'f'.repeat(64),
  verityRootHash: null,
  specCount: 1,
  invariantCount: 1,
  tier: 'signer',
  version: 'test',
  checks: [],
}

const dir = mkdtempSync(join(tmpdir(), 'nullroute-ipc-fuzz-'))
const session = new Session()
const handle = createHandler({
  backupKdf: FAST,
  attestation,
  session,
  store: new WalletStore(dir, FAST),
  registry: new WalletRegistry(dir, FAST),
})

afterAll(() => {
  session.lock()
  rmSync(dir, { recursive: true, force: true })
})

const METHODS = declaredMethods()
/**
 * Every parameter some method's working request names, and the optional
 * indexes no fixture sends. Not gapLimit: a larger search costs more by
 * design, and its ceiling is a choice, not a fault.
 */
const KEYS = [
  ...new Set([
    ...Object.values(PARAMS).flatMap((p) => Object.keys(p ?? {})),
    'account',
    'start',
    'index',
  ]),
]

/**
 * Where an error was raised: the first frame of its stack. A frame inside
 * node_modules is a library's words reaching the caller unwrapped.
 */
function raisedIn(err: Error): string {
  return (err.stack ?? '').split('\n').find((line) => line.trimStart().startsWith('at ')) ?? ''
}

/** Milliseconds of CPU this process spent, which a busy machine does not inflate as it does the clock. */
function cpuMs(since: NodeJS.CpuUsage): number {
  const used = process.cpuUsage(since)
  return (used.user + used.system) / 1000
}

/** Every value some method's working request carries, offered to the others. */
const FIXTURE_VALUES = Object.values(PARAMS).flatMap((p) => Object.values(p ?? {}))

const VALUE: fc.Arbitrary<unknown> = fc.oneof(
  fc.jsonValue(),
  fc.constantFrom(-1, 0, 1.5, 2 ** 31, 2 ** 31 - 1, 2 ** 32, Number.MAX_SAFE_INTEGER, 1e9),
  fc.constantFrom(...INHERITED, '', 'x'.repeat(5000), MNEMONIC),
  fc.constantFrom(...FIXTURE_VALUES)
)

type Edit =
  | { readonly kind: 'set'; readonly key: number; readonly value: unknown }
  | { readonly kind: 'remove'; readonly key: number }
  | { readonly kind: 'add'; readonly key: number; readonly value: unknown }

const EDIT: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({ kind: fc.constant('set' as const), key: fc.nat(), value: VALUE }),
  fc.record({ kind: fc.constant('remove' as const), key: fc.nat() }),
  fc.record({ kind: fc.constant('add' as const), key: fc.nat(), value: VALUE })
)

function edited(base: Record<string, unknown> | undefined, edits: readonly Edit[]): unknown {
  const params: Record<string, unknown> = { ...base }
  for (const edit of edits) {
    const own = Object.keys(params)
    if (edit.kind === 'add') {
      params[KEYS[edit.key % KEYS.length] ?? 'x'] = edit.value
    } else if (own.length > 0) {
      const key = own[edit.key % own.length] ?? ''
      if (edit.kind === 'set') params[key] = edit.value
      else Reflect.deleteProperty(params, key)
    }
  }
  return params
}

const REQUEST = fc.oneof(
  {
    weight: 8,
    arbitrary: fc
      .tuple(fc.constantFrom(...METHODS), fc.array(EDIT, { minLength: 1, maxLength: 3 }))
      .map(([method, edits]) => ({ method, params: edited(PARAMS[method], edits) })),
  },
  {
    weight: 1,
    arbitrary: fc.tuple(fc.constantFrom(...METHODS), fc.jsonValue()).map(([method, params]) => ({
      method,
      params,
    })),
  },
  {
    weight: 1,
    arbitrary: fc
      .tuple(fc.oneof(fc.constantFrom(...INHERITED), fc.string()), VALUE)
      .map(([method, params]) => ({ method, params })),
  }
)

describe('fuzz: every IPC method answers in the daemon own words', { timeout: TIMEOUT }, () => {
  /**
   * INV-IPC-4. A request with any parameters, to any method name, is answered
   * with a result the socket can send or an error the daemon raised, within a
   * few seconds, and no answer carries the seed or its entropy.
   */
  it('answers-any-request-in-its-own-words-and-leaks-nothing', async () => {
    using seed = mnemonicToSeed(MNEMONIC, PASSPHRASE)
    using entropy = wordsToEntropy(MNEMONIC)
    const secrets = [
      bytesToHex(seed.bytes),
      bytesToHex(entropy.bytes),
      ...leakForms(seed.bytes).map(([, form]) => form),
      ...leakForms(entropy.bytes).map(([, form]) => form),
    ]
    let answered = 0

    await fc.assert(
      fc.asyncProperty(REQUEST, async ({ method, params }) => {
        if (!session.hasWallet) {
          await handle({
            id: 'setup',
            method: 'wallet.import',
            params: { mnemonic: MNEMONIC, passphrase: PASSPHRASE },
          })
        }
        const started = process.cpuUsage()
        let answer: string
        try {
          const result = await handle({ id: '1', method, params })
          answer = JSON.stringify({ result })
          answered += 1
        } catch (err) {
          if (FAULTS.some((type) => err instanceof type)) throw err
          expect(err).toBeInstanceOf(Error)
          const where = raisedIn(err as Error)
          expect(where, `${method} answered in a library's words`).not.toContain('node_modules')
          answer = (err as Error).message
        }
        const took = cpuMs(started)
        if (took > SLOWEST_MS)
          throw new Error(`${method} took ${String(Math.round(took))} ms of CPU`)
        for (const secret of secrets) expect(answer).not.toContain(secret)
      }),
      { numRuns: RUNS }
    )
    // Methods really answer, not only refuse.
    expect(answered).toBeGreaterThan(RUNS / 20)
  })
})
