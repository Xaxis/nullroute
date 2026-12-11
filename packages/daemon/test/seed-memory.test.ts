/**
 * Tests for the seed leaving no copy in memory that disposal cannot reach.
 *
 * A `Secret` is zeroed when disposed, and that is what "the seed is
 * zeroized" claimed. A review scanned the daemon's own memory after an
 * unlock and a lock and found the seed still there, as hex: the sealed
 * payload is JSON with the seed in hex, and decoding it made JavaScript
 * strings, which nothing can overwrite and the collector frees without
 * clearing. Every unlock, reseal and seeded backup left more.
 *
 * This reads the process's own memory through /proc/self/mem, so it runs
 * on Linux only, and looks for the seed's hex by hash so that the test
 * itself never holds it as a string (INV-STORE-11).
 *
 * NOT THE C ALLOCATOR'S HEAP. node:crypto's AES-GCM decipher allocates its
 * output one byte long, copies it into a buffer of the right size and frees
 * the first without clearing it, so a decrypted payload is left in freed
 * native memory that no JavaScript can reach. Measured at two or three
 * copies after an unlock, in `[heap]`, and with every Buffer the decipher
 * returns zeroed. Closing that needs a cipher whose buffers this code owns,
 * which is a new dependency, so it is stated in docs/THREAT-MODEL.md rather
 * than asserted away here. Everything else, the JavaScript heap included,
 * is scanned.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import v8 from 'node:v8'
import { runInNewContext } from 'node:vm'
import { sha256 } from '@noble/hashes/sha2.js'
import { randomBytes } from '@noble/hashes/utils.js'
import { SIGNET, Secret } from '@nullroute/core'
import { createBackup, restoreBackup } from '../src/store/backup.js'
import { WalletStore } from '../src/store/store.js'
import { Session } from '../src/session.js'

const FAST = { m: 8192, t: 1, p: 1 } as const
const CAN_READ_MEMORY = process.platform === 'linux' && existsSync('/proc/self/mem')

v8.setFlagsFromString('--expose_gc')
const gc = runInNewContext('gc') as () => void

const HEX = new Uint8Array(256)
for (const c of '0123456789abcdef') HEX[c.charCodeAt(0)] = 1

/** The hex of some bytes as ASCII bytes, so the test holds no string of it. */
function hexBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length * 2)
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0
    out[2 * i] = '0123456789abcdef'.charCodeAt(byte >> 4)
    out[2 * i + 1] = '0123456789abcdef'.charCodeAt(byte & 15)
  }
  return out
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

/**
 * For each target, how many runs of 128 hex characters hash to it, in this
 * process's writable memory outside the C allocator's heap. 128 is a 64 byte
 * seed's hex.
 */
function copiesInMemory(targets: readonly Uint8Array[]): number[] {
  const length = 128
  const fd = openSync('/proc/self/mem', 'r')
  const chunk = new Uint8Array(8 << 20)
  const copies = targets.map(() => 0)
  try {
    for (const line of readFileSync('/proc/self/maps', 'utf8').split('\n')) {
      const range = /^([0-9a-f]+)-([0-9a-f]+) rw/.exec(line)
      if (range === null || line.includes('[v') || line.endsWith('[heap]')) continue
      const end = parseInt(range[2] ?? '0', 16)
      for (let at = parseInt(range[1] ?? '0', 16); at < end; at += chunk.length) {
        let read = 0
        try {
          read = readSync(fd, chunk, 0, Math.min(chunk.length, end - at), at)
        } catch {
          continue
        }
        let run = 0
        for (let i = 0; i < read; i += 1) {
          if (HEX[chunk[i] ?? 0] === 1) {
            run += 1
            continue
          }
          if (run === length) {
            const hash = sha256(chunk.subarray(i - length, i))
            targets.forEach((target, n) => {
              if (same(hash, target)) copies[n] = (copies[n] ?? 0) + 1
            })
          }
          run = 0
        }
      }
    }
  } finally {
    chunk.fill(0)
    closeSync(fd)
  }
  return copies
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nullroute-seed-memory-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe.runIf(CAN_READ_MEMORY)('the seed in memory once it is disposed', () => {
  /**
   * INV-STORE-11. Sealed, resealed, opened, backed up with the seed and
   * restored, then disposed and locked: no hex of it is left. Before, the
   * scan found thirteen or fourteen copies. The control puts another seed's hex in a
   * string and finds it, so a scan that could not see a string would fail
   * here rather than pass.
   */
  it('leaves-no-hex-of-the-seed-after-a-store-and-a-backup-are-done-with-it', () => {
    const raw = randomBytes(64)
    const ascii = hexBytes(raw)
    const target = sha256(ascii)
    ascii.fill(0)

    const control = randomBytes(64)
    const controlAscii = hexBytes(control)
    const controlTarget = sha256(controlAscii)
    const held = new TextDecoder().decode(controlAscii)

    const store = new WalletStore(join(dir, 'store'), FAST)
    {
      using seed = Secret.fromBytes(raw, 'test-seed')
      store.create(seed, SIGNET, 'store passphrase')
      store.reseal(seed, SIGNET, 'store passphrase', ['wsh(sortedmulti(2,a,b))'])
    }
    const session = new Session()
    const wallet = store.unlock('store passphrase')
    session.setNetwork(wallet.network)
    session.loadFromStore(wallet.seed)
    const backup = createBackup(
      { network: SIGNET, registrations: [], label: 'test', seed: wallet.seed },
      'backup passphrase',
      'test',
      FAST
    )
    restoreBackup(backup, 'backup passphrase').seed?.dispose()
    session.lock()
    expect(wallet.seed.disposed).toBe(true)

    for (let i = 0; i < 5; i += 1) gc()
    const [controlCopies, seedCopies] = copiesInMemory([controlTarget, target])
    expect(controlCopies).toBeGreaterThan(0)
    expect(seedCopies).toBe(0)
    expect(held.length).toBe(128)
  }, 120_000)
})
