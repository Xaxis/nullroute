/**
 * Tests for the attempt counter reaching the card before the attempt does,
 * and for what the store retires being overwritten before it is let go.
 *
 * node:fs is wrapped so a test can fail one rename, the way a full or
 * read-only card fails it, and see every fsync and the path it was for; the
 * envelope's `open` is wrapped so a test can stop an attempt part way, the
 * way a power cut stops it. A review found the counter written only after a
 * wrong passphrase, unsynced: a card that refused the write gave every guess
 * free and told the right one apart, and pulling the plug after "wrong" could
 * undo the count (INV-STORE-4, INV-STORE-5, INV-STORE-8). And a write in
 * place, on a descriptor opened `r+`, is recorded with its range, so a test
 * can see a retired blob overwritten and when (INV-STORE-12).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { SIGNET, Secret } from '@nullroute/core'
import { BadPassphraseError } from '../src/store/envelope.js'
import { MAX_ATTEMPTS, WalletStore } from '../src/store/store.js'

type Seen =
  | { op: 'fsync' | 'rename' | 'remove'; path: string }
  | { op: 'overwrite'; path: string; from: number; length: number }

const watch = vi.hoisted(() => ({
  /**
   * What the wrapped fs did, in order: fsyncs and in-place writes by the path
   * opened, renames by target, removals by path.
   */
  seen: [] as Seen[],
  /** A rename target to fail, after letting `after` renames to it through. */
  fail: undefined as { target: string; after: number } | undefined,
  /** Fail every write in place, the way a card failing with EIO would. */
  failOverwrite: false,
  /** Throw from the next `open`, as if the power went while the key was derived. */
  cut: false,
}))

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const opened = new Map<number, string>()
  const inPlace = new Set<number>()
  return {
    ...real,
    openSync: (...args: Parameters<typeof real.openSync>) => {
      const descriptor = real.openSync(...args)
      opened.set(descriptor, String(args[0]))
      if (args[1] === 'r+') inPlace.add(descriptor)
      else inPlace.delete(descriptor)
      return descriptor
    },
    writeSync: (
      descriptor: number,
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number
    ) => {
      if (inPlace.has(descriptor)) {
        if (watch.failOverwrite) {
          throw Object.assign(new Error('EIO: i/o error, write'), { code: 'EIO' })
        }
        const path = opened.get(descriptor) ?? ''
        watch.seen.push({ op: 'overwrite', path, from: position, length })
      }
      return real.writeSync(descriptor, buffer, offset, length, position)
    },
    rmSync: (...args: Parameters<typeof real.rmSync>) => {
      watch.seen.push({ op: 'remove', path: String(args[0]) })
      real.rmSync(...args)
    },
    fsyncSync: (descriptor: number) => {
      watch.seen.push({ op: 'fsync', path: opened.get(descriptor) ?? '' })
      real.fsyncSync(descriptor)
    },
    renameSync: (from: string, to: string) => {
      if (watch.fail?.target === to) {
        if (watch.fail.after === 0) {
          watch.fail = undefined
          throw Object.assign(new Error('ENOSPC: no space left on device, rename'), {
            code: 'ENOSPC',
          })
        }
        watch.fail.after -= 1
      }
      watch.seen.push({ op: 'rename', path: to })
      real.renameSync(from, to)
    },
  }
})

vi.mock('../src/store/envelope.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/store/envelope.js')>()
  return {
    ...real,
    open: (...args: Parameters<typeof real.open>) => {
      if (watch.cut) {
        watch.cut = false
        throw new Error('the power went while the key was being derived')
      }
      return real.open(...args)
    },
  }
})

const FAST = { m: 8192, t: 1, p: 1 } as const
const SEED_HEX = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
const PASSPHRASE = 'correct horse battery staple'

function seedBytes(): Secret {
  return Secret.fromBytes(Uint8Array.from(Buffer.from(SEED_HEX, 'hex')), 'test-seed')
}

/** Every Secret the store decodes as a seed, so a test can ask whether one was built. */
function watchSeeds(): { made: Secret[]; restore: () => void } {
  const made: Secret[] = []
  const real = Secret.fromBytes.bind(Secret)
  const spy = vi.spyOn(Secret, 'fromBytes').mockImplementation((bytes, label) => {
    const secret = real(bytes, label)
    if (label === 'stored-seed') made.push(secret)
    return secret
  })
  return {
    made,
    restore: () => {
      spy.mockRestore()
    },
  }
}

function created(): WalletStore {
  const store = new WalletStore(dir, FAST)
  using seed = seedBytes()
  store.create(seed, SIGNET, PASSPHRASE)
  watch.seen.length = 0
  return store
}

/** The message an unlock throws, or the empty string when it opens. */
function attempt(store: WalletStore, passphrase: string): string {
  try {
    store.unlock(passphrase).seed.dispose()
    return ''
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nullroute-store-durable-'))
  watch.seen.length = 0
  watch.fail = undefined
  watch.failOverwrite = false
  watch.cut = false
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('daemon.store: the attempt counter reaches the card first', () => {
  /**
   * INV-STORE-5. Each write is on the card, contents then name, before it is
   * reported done: the temporary file is synced before the rename, and the
   * folder after it.
   */
  it('syncs-each-write-before-its-rename-and-its-folder-after', () => {
    const store = new WalletStore(dir, FAST)
    using seed = seedBytes()
    store.create(seed, SIGNET, PASSPHRASE)
    store.unlock(PASSPHRASE).seed.dispose()

    const renames = watch.seen.flatMap((event, at) =>
      event.op === 'rename' ? [{ event, at }] : []
    )
    // The blob and its counter at creation, then the count and its reset.
    expect(renames.map(({ event }) => event.path)).toEqual([
      store.path,
      store.sidecarPath,
      store.sidecarPath,
      store.sidecarPath,
    ])
    for (const { event, at } of renames) {
      const before = watch.seen.slice(0, at)
      const after = watch.seen.slice(at + 1)
      expect(
        before.some(
          (e) => e.op === 'fsync' && e.path.startsWith(`${event.path}.`) && e.path.endsWith('.tmp')
        ),
        `contents synced before the rename to ${event.path}`
      ).toBe(true)
      expect(
        after.findIndex((e) => e.op === 'fsync' && e.path === dirname(event.path)),
        `folder synced after the rename to ${event.path}`
      ).toBe(after.findIndex((e) => e.op === 'fsync'))
    }
  })

  /**
   * INV-MW-6, INV-STORE-12. Removing a migrated store's old files is synced
   * as well, so a power cut cannot bring them back to be migrated again, and
   * the old blob's bytes are overwritten once its name is gone.
   */
  it('syncs-the-folder-after-removing-a-migrated-stores-files', () => {
    const store = created()
    const size = statSync(store.path).size
    store.unlink()
    expect(store.exists()).toBe(false)
    expect(watch.seen).toEqual([
      { op: 'remove', path: store.path },
      { op: 'remove', path: store.sidecarPath },
      { op: 'fsync', path: dir },
      { op: 'overwrite', path: store.path, from: 0, length: size },
      { op: 'fsync', path: store.path },
    ])
  })

  /**
   * INV-STORE-12. Erasing removes the name and syncs the folder, then
   * rewrites the bytes it named where they lie, over their whole length,
   * through a descriptor held open, and syncs them. It wrote the path with a
   * truncating write and never synced it, so the blocks holding the
   * ciphertext were freed untouched. And in this order a power cut leaves the
   * wallet whole or its name gone, never a name holding noise.
   */
  it('removes-the-name-then-overwrites-the-bytes-it-held', () => {
    const store = created()
    const size = statSync(store.path).size
    store.destroy()
    expect(store.exists()).toBe(false)
    expect(watch.seen).toEqual([
      { op: 'remove', path: store.path },
      { op: 'fsync', path: dir },
      { op: 'overwrite', path: store.path, from: 0, length: size },
      { op: 'fsync', path: store.path },
    ])
  })

  /**
   * INV-STORE-12. A write that replaces the blob overwrites the one it
   * replaced, and only once the new one and its name are on the card, so a
   * power cut in between leaves a wallet that opens.
   */
  it('overwrites-the-blob-a-reseal-replaced-once-the-new-one-is-on-the-card', () => {
    const store = created()
    const size = statSync(store.path).size
    using seed = seedBytes()
    store.resealVerified(seed, SIGNET, PASSPHRASE, ['wsh(sortedmulti(2,a,b))'])
    expect(watch.seen.slice(-4)).toEqual([
      { op: 'rename', path: store.path },
      { op: 'fsync', path: dir },
      { op: 'overwrite', path: store.path, from: 0, length: size },
      { op: 'fsync', path: store.path },
    ])
  })

  /**
   * INV-STORE-12. The copy a passphrase change replaces opens with the old
   * passphrase, so a card that will not let it be overwritten is reported,
   * returned rather than thrown because the change stands: the new
   * passphrase opens the wallet, the old one does not.
   */
  it('says-the-change-stands-when-the-old-copy-cannot-be-overwritten', () => {
    const store = created()
    using seed = seedBytes()
    watch.failOverwrite = true
    const oldCopy = store.rekey(seed, SIGNET, PASSPHRASE, 'a new passphrase', [])
    watch.failOverwrite = false
    expect(oldCopy).toEqual({ overwritten: false, reason: expect.stringMatching(/^EIO: /) })
    expect(attempt(store, 'a new passphrase')).toBe('')
    expect(() => store.unlock(PASSPHRASE)).toThrow(BadPassphraseError)
  })

  /**
   * INV-STORE-12. A reseal's old copy opens with the passphrase the new one
   * does, and every caller updates the session once the reseal returns, so a
   * refused overwrite there keeps the reseal rather than failing it.
   */
  it('keeps-a-reseal-whose-old-copy-cannot-be-overwritten', () => {
    const store = created()
    using seed = seedBytes()
    watch.failOverwrite = true
    store.resealVerified(seed, SIGNET, PASSPHRASE, ['wsh(sortedmulti(2,a,b))'])
    watch.failOverwrite = false
    const wallet = store.unlock(PASSPHRASE)
    wallet.seed.dispose()
    expect(wallet.registrations).toEqual(['wsh(sortedmulti(2,a,b))'])
  })

  /**
   * INV-STORE-4. An attempt is counted before its key is derived, so one cut
   * short part way has still been spent.
   */
  it('counts-an-attempt-before-deriving-its-key', () => {
    const store = created()
    watch.cut = true
    expect(attempt(store, 'anything at all')).toMatch(/power went/)
    expect(store.status().failedAttempts).toBe(1)
  })

  /**
   * INV-STORE-4. A count the card will not take refuses the attempt untried,
   * with the same words whatever the passphrase. It was tried uncounted, so
   * every guess was free, and the right one alone said "The wallet opened".
   */
  it('refuses-an-attempt-it-cannot-count-without-trying-it', () => {
    const store = created()
    const seeds = watchSeeds()
    try {
      const answers = new Set<string>()
      for (const passphrase of [PASSPHRASE, 'wrong', PASSPHRASE, 'also wrong']) {
        watch.fail = { target: store.sidecarPath, after: 0 }
        answers.add(attempt(store, passphrase))
      }
      expect([...answers]).toEqual([
        expect.stringMatching(
          /^This attempt could not be counted \(ENOSPC: .*\), so the passphrase was not tried\./
        ),
      ])
      expect(seeds.made).toHaveLength(0)
      expect(store.status().failedAttempts).toBe(0)
      expect(store.exists()).toBe(true)

      // Writable again, it counts again.
      expect(() => store.unlock('wrong')).toThrow(BadPassphraseError)
      expect(store.status().failedAttempts).toBe(1)
    } finally {
      seeds.restore()
    }
  })

  /**
   * INV-STORE-8. The count goes back to zero before a seed is built, so a
   * reset the card refuses has no seed to abandon. Before, the seed was built
   * first and had to be disposed on the way out.
   */
  it('builds-no-seed-when-the-counter-cannot-be-reset', () => {
    const store = created()
    const seeds = watchSeeds()
    try {
      // The count lands; the reset after the right passphrase does not.
      watch.fail = { target: store.sidecarPath, after: 1 }
      expect(attempt(store, PASSPHRASE)).toMatch(
        /^The passphrase was right and the attempt counter could not be reset \(ENOSPC: .*\)\. No seed was built\./
      )
      expect(seeds.made).toHaveLength(0)
      expect(store.status().failedAttempts).toBe(1)
      expect(store.exists()).toBe(true)
    } finally {
      seeds.restore()
    }
  })

  /**
   * INV-STORE-4. The last attempt, counted and cut short, was still the last:
   * the next unlock erases the wallet whatever the passphrase.
   */
  it('erases-when-the-last-attempt-was-counted-and-never-finished', () => {
    const store = created()
    writeFileSync(store.sidecarPath, JSON.stringify({ failedAttempts: MAX_ATTEMPTS }))
    expect(attempt(store, PASSPHRASE)).toMatch(
      /never finished\. The wallet on this device has been erased/
    )
    expect(store.exists()).toBe(false)
    expect(store.status().destroyed).toBe(true)
  })
})
