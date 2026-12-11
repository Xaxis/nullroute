/**
 * Tests for retired blobs being overwritten in the blocks that held them.
 *
 * What the store retires, an erased wallet or a blob a later write replaced,
 * is rewritten where it lies (INV-STORE-12). Whether that happened is a
 * question about physical blocks, which no mock can answer, so this asks the
 * filesystem: filefrag reads a file's extents through FIEMAP, which needs no
 * privilege, and a descriptor held open keeps each retired blob reachable
 * through /proc after its name is gone.
 *
 * Erasing used to write the path with a truncating write. Measured this way,
 * the noise went to a new block and the ciphertext's own block was freed as
 * it was. The store lives on ext4, so this runs on ext4 and skips elsewhere.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readSync,
  rmSync,
  statfsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SIGNET, Secret } from '@nullroute/core'
import { WalletStore } from '../src/store/store.js'

const FAST = { m: 8192, t: 1, p: 1 } as const
const PASSPHRASE = 'correct horse battery staple'
const EXT4 = 0xef53
const FILEFRAG = ['/usr/sbin/filefrag', '/sbin/filefrag'].find((path) => existsSync(path))
const CAN_MAP =
  process.platform === 'linux' && FILEFRAG !== undefined && statfsSync(tmpdir()).type === EXT4

function seedBytes(): Secret {
  return Secret.fromBytes(new Uint8Array(32).fill(7), 'test-seed')
}

/** The extents of the file a descriptor holds open, physical blocks and flags. */
function extents(descriptor: number): string[] {
  const out = execFileSync(
    FILEFRAG ?? 'filefrag',
    ['-v', '-e', `/proc/${String(process.pid)}/fd/${String(descriptor)}`],
    { encoding: 'utf8' }
  )
  return out
    .split('\n')
    .filter((line) => /^\s*\d+:/.test(line))
    .map((line) => line.trim().replace(/\s+/g, ' '))
}

/** Everything the file a descriptor holds open contains, read from offset 0. */
function contents(descriptor: number): Uint8Array {
  const bytes = new Uint8Array(fstatSync(descriptor).size)
  readSync(descriptor, bytes, 0, bytes.length, 0)
  return bytes
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}

/** A blob held open by descriptor, with where it lies and what it held. */
function hold(path: string): { descriptor: number; blocks: string[]; sealed: Uint8Array } {
  const descriptor = openSync(path, 'r')
  return { descriptor, blocks: extents(descriptor), sealed: contents(descriptor) }
}

/** The held blob is the same blocks, written down, holding something else. */
function expectOverwrittenInPlace(held: ReturnType<typeof hold>): void {
  const blocks = extents(held.descriptor)
  expect(blocks).toEqual(held.blocks)
  expect(blocks.join(' ')).not.toMatch(/delalloc|unknown_loc/)
  const now = contents(held.descriptor)
  expect(now.length).toBe(held.sealed.length)
  expect(same(now, held.sealed)).toBe(false)
  expect(() => JSON.parse(new TextDecoder().decode(now)) as unknown).toThrow()
}

let dir: string
const open: number[] = []
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nullroute-store-erasure-'))
})
afterEach(() => {
  for (const descriptor of open.splice(0)) closeSync(descriptor)
  rmSync(dir, { recursive: true, force: true })
})

describe.runIf(CAN_MAP)('daemon.store: what is retired is overwritten where it lies', () => {
  /**
   * INV-STORE-12. Erased, the wallet's blob is noise in the very blocks that
   * held its ciphertext.
   */
  it('overwrites-the-blocks-an-erased-wallet-was-in', () => {
    const store = new WalletStore(dir, FAST)
    {
      using seed = seedBytes()
      store.create(seed, SIGNET, PASSPHRASE)
    }
    const held = hold(store.path)
    open.push(held.descriptor)

    store.destroy()
    expect(store.exists()).toBe(false)
    expectOverwrittenInPlace(held)
  })

  /**
   * INV-STORE-12. The old files of a store moved elsewhere, as a migration
   * moves one, are noise in their own blocks once they are removed.
   */
  it('overwrites-the-blocks-of-a-store-moved-elsewhere', () => {
    const store = new WalletStore(dir, FAST)
    {
      using seed = seedBytes()
      store.create(seed, SIGNET, PASSPHRASE)
    }
    const held = hold(store.path)
    open.push(held.descriptor)

    store.unlink()
    expect(store.exists()).toBe(false)
    expectOverwrittenInPlace(held)
  })

  /**
   * INV-STORE-12. Each blob a write replaced, a reseal's and a passphrase
   * change's, is noise in its own blocks, and the wallet opens under the new
   * passphrase alone. A copy left by the reseal opened with the old one.
   */
  it('overwrites-the-blocks-of-each-blob-a-write-replaced', () => {
    const store = new WalletStore(dir, FAST)
    using seed = seedBytes()
    store.create(seed, SIGNET, PASSPHRASE)

    const first = hold(store.path)
    open.push(first.descriptor)
    store.resealVerified(seed, SIGNET, PASSPHRASE, ['wsh(sortedmulti(2,a,b))'])

    const second = hold(store.path)
    open.push(second.descriptor)
    expect(
      store.rekey(seed, SIGNET, PASSPHRASE, 'a new passphrase', ['wsh(sortedmulti(2,a,b))'])
    ).toEqual({ overwritten: true })

    expectOverwrittenInPlace(first)
    expectOverwrittenInPlace(second)
    const wallet = store.unlock('a new passphrase')
    wallet.seed.dispose()
    expect(wallet.registrations).toEqual(['wsh(sortedmulti(2,a,b))'])
  })
})
