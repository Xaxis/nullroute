/**
 * Tests for a stored wallet's seed leaving only under its own passphrase.
 *
 * A review found that `backup.create` with `includeSeed` asked for nothing
 * but the new file's passphrase. Renaming an open wallet needs its
 * passphrase, because an open wallet is not proof that the person at the
 * device opened it, yet that same person could write the seed out under a
 * passphrase of their own and leave with the money on a card (INV-BACKUP-8).
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHandler } from '../src/handler.js'
import { Session } from '../src/session.js'
import { restoreBackup } from '../src/store/backup.js'
import { WalletRegistry } from '../src/store/registry.js'
import { WalletStore } from '../src/store/store.js'
import type { BootAttestation } from '../src/boot/attestation.js'

const FAST = { m: 8192, t: 1, p: 1 } as const
const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const attestation = { passed: true, version: 'test' } as unknown as BootAttestation

let dir: string
let session: Session
let store: WalletStore
let call: (method: string, params?: Record<string, unknown>) => Promise<unknown>

/** A device with named wallets, or with the single-wallet store alone. */
function device(named: boolean): WalletRegistry | undefined {
  const registry = named ? new WalletRegistry(dir, FAST) : undefined
  const handler = createHandler({
    backupKdf: FAST,
    attestation,
    session,
    store,
    ...(registry === undefined ? {} : { registry }),
  })
  call = (method, params = {}) => handler({ id: '1', method, params })
  return registry
}

/** What the backup holds once opened with the file's own passphrase. */
function seeded(backup: string): boolean {
  const restored = restoreBackup(backup, 'file passphrase')
  const has = restored.seed !== undefined
  restored.seed?.dispose()
  return has
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nullroute-seed-gate-'))
  session = new Session()
  store = new WalletStore(dir, FAST)
})
afterEach(() => {
  session.lock()
  rmSync(dir, { recursive: true, force: true })
})

describe('a seeded backup of a stored wallet', () => {
  /**
   * INV-BACKUP-8. Absent or wrong, nothing is written, and a wrong one is not
   * counted. The right one writes the seed.
   */
  it('asks-a-stored-wallet-for-its-passphrase-before-writing-its-seed', async () => {
    const registry = device(true)
    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: '' })
    const made = (await call('wallets.create', {
      passphrase: 'wallet passphrase',
      label: 'Vault',
      colour: 'teal',
    })) as { id: string }

    await expect(
      call('backup.create', { passphrase: 'file passphrase', includeSeed: true })
    ).rejects.toThrow("Writing this wallet's seed into a backup needs the passphrase")
    await expect(
      call('backup.create', {
        passphrase: 'file passphrase',
        includeSeed: true,
        walletPassphrase: 'file passphrase',
      })
    ).rejects.toThrow('That is not the passphrase this wallet is sealed under, so nothing')
    expect(registry?.store(made.id).status().failedAttempts).toBe(0)

    const written = (await call('backup.create', {
      passphrase: 'file passphrase',
      includeSeed: true,
      walletPassphrase: 'wallet passphrase',
    })) as { backup: string; includesSeed: boolean }
    expect(written.includesSeed).toBe(true)
    expect(seeded(written.backup)).toBe(true)
  })

  /** INV-BACKUP-8. The same after a lock and an unlock, which loads it from the card. */
  it('asks-again-once-the-wallet-is-opened-from-the-card', async () => {
    device(true)
    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: '' })
    const made = (await call('wallets.create', {
      passphrase: 'wallet passphrase',
      label: 'Vault',
      colour: 'teal',
    })) as { id: string }
    await call('session.lock')
    await call('wallets.unlock', { id: made.id, passphrase: 'wallet passphrase' })

    await expect(
      call('backup.create', { passphrase: 'file passphrase', includeSeed: true })
    ).rejects.toThrow('needs the passphrase it is sealed under')
    const written = (await call('backup.create', {
      passphrase: 'file passphrase',
      includeSeed: true,
      walletPassphrase: 'wallet passphrase',
    })) as { backup: string }
    expect(seeded(written.backup)).toBe(true)
  })

  /** INV-BACKUP-8. The single-wallet store's seed is held to the same. */
  it('asks-the-single-wallet-store-for-its-passphrase-too', async () => {
    device(false)
    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: '' })
    await call('store.create', { passphrase: 'wallet passphrase' })
    await call('session.lock')
    await call('store.unlock', { passphrase: 'wallet passphrase' })

    await expect(
      call('backup.create', {
        passphrase: 'file passphrase',
        includeSeed: true,
        walletPassphrase: 'wrong',
      })
    ).rejects.toThrow('not the passphrase this wallet is sealed under')
    expect(store.status().failedAttempts).toBe(0)
    const written = (await call('backup.create', {
      passphrase: 'file passphrase',
      includeSeed: true,
      walletPassphrase: 'wallet passphrase',
    })) as { backup: string }
    expect(seeded(written.backup)).toBe(true)
  })

  /**
   * INV-BACKUP-8. Only the seed is gated. A seedless backup, and the seed of a
   * wallet not yet saved, which has no passphrase to ask for, need none.
   */
  it('asks-nothing-more-of-a-seedless-backup-or-an-unsaved-wallet', async () => {
    device(true)
    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: '' })
    const unsaved = (await call('backup.create', {
      passphrase: 'file passphrase',
      includeSeed: true,
    })) as { backup: string }
    expect(seeded(unsaved.backup)).toBe(true)

    await call('wallets.create', {
      passphrase: 'wallet passphrase',
      label: 'Vault',
      colour: 'teal',
    })
    const seedless = (await call('backup.create', { passphrase: 'file passphrase' })) as {
      backup: string
      includesSeed: boolean
    }
    expect(seedless.includesSeed).toBe(false)
    expect(seeded(seedless.backup)).toBe(false)
  })
})
