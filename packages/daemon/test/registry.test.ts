/**
 * Tests for daemon.store.registry.
 *
 * A device holding several wallets has one failure that matters more than every
 * other combined: the user signs with a wallet they did not mean to use. Every
 * other property here exists to make that hard.
 *
 * So the tests are mostly about the boundary between what a wallet SAYS it is
 * and what it IS. The hint file beside each blob is editable by anyone holding
 * the card. The sealed identity is not. Wherever the two can disagree, the
 * sealed one has to win and the user has to be told.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAINNET, SIGNET, Secret, masterFingerprint } from '@nullroute/core'
import { StoreError, BadPassphraseError } from '../src/store/envelope.js'
import { MAX_ATTEMPTS, WalletStore } from '../src/store/store.js'
import {
  MAX_LABEL,
  MAX_WALLETS,
  UNCONFIRMED_LABEL,
  WalletRegistry,
  normaliseLabel,
} from '../src/store/registry.js'

/** Cheap parameters. The plumbing is under test, not the work factor. */
const FAST = { m: 8192, t: 1, p: 1 } as const
const PASSPHRASE = 'correct horse battery staple'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nullroute-registry-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** A distinct seed per index, so two wallets are genuinely different wallets. */
function seedFor(index: number): Secret {
  const bytes = new Uint8Array(32)
  for (let i = 0; i < 32; i += 1) bytes[i] = (index * 37 + i) & 0xff
  return Secret.fromBytes(bytes, 'test-seed')
}

function registry(): WalletRegistry {
  return new WalletRegistry(dir, FAST)
}

function createWallet(
  reg: WalletRegistry,
  index: number,
  label: string,
  network = MAINNET,
  passphrase = PASSPHRASE
): string {
  using seed = seedFor(index)
  return reg.create({ seed, network, passphrase, label, colour: 'teal' }).id
}

function hintPath(id: string): string {
  return join(dir, id, 'wallet.hint')
}

describe('daemon.store.registry', () => {
  // INV-MW-1. Wallets are independent: separate files, separate passphrases.
  it('holds-several-independent-wallets', () => {
    const reg = registry()
    const cold = createWallet(reg, 1, 'Cold storage', MAINNET, 'passphrase one')
    const hot = createWallet(reg, 2, 'Spending', SIGNET, 'passphrase two')

    expect(reg.list()).toHaveLength(2)
    expect(cold).not.toBe(hot)

    // Each opens under its own passphrase and under no other.
    const openedCold = reg.unlock(cold, 'passphrase one')
    expect(openedCold.label).toBe('Cold storage')
    expect(openedCold.network.id).toBe('mainnet')
    openedCold.seed.dispose()

    expect(() => reg.unlock(hot, 'passphrase one')).toThrow(BadPassphraseError)
    const openedHot = reg.unlock(hot, 'passphrase two')
    expect(openedHot.label).toBe('Spending')
    expect(openedHot.network.id).toBe('signet')
    openedHot.seed.dispose()
  })

  /**
   * INV-MW-2. No part of a wallet's path comes from anything a user typed.
   *
   * The directory is a random id. A label that tried to escape the store root
   * would be a label that could overwrite a file elsewhere on the device, and
   * the only reason it cannot is that the label never reaches a path at all.
   */
  it('never-lets-a-name-influence-a-path', () => {
    const reg = registry()
    const nasty = '../../etc/passwd'
    const id = createWallet(reg, 1, nasty)

    expect(id).toMatch(/^[0-9a-f]{16}$/)
    expect(readdirSync(dir)).toEqual([id])
    expect(existsSync(join(dir, id, 'wallet.store'))).toBe(true)

    // And the name survives verbatim as a label, because it is only ever text.
    const opened = reg.unlock(id, PASSPHRASE)
    expect(opened.label).toBe(nasty)
    opened.seed.dispose()

    // An id that did not come from here is refused rather than joined onto.
    expect(() => reg.store('../escape')).toThrow(StoreError)
    expect(() => reg.store('nonsense')).toThrow(/not a wallet id/)
    expect(WalletRegistry.isId('../escape')).toBe(false)
    expect(WalletRegistry.isId(id)).toBe(true)
  })

  /**
   * INV-MW-3. The hint outside is a hint. The sealed identity is the wallet.
   *
   * This is the attack the whole design is shaped around: relabel the picker so
   * a user opens what they think is their signet test wallet and it is really
   * mainnet, or the reverse.
   */
  it('takes-identity-from-inside-the-ciphertext-and-repairs-the-hint', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Signet test', SIGNET)

    writeFileSync(
      hintPath(id),
      JSON.stringify({ label: 'Cold storage', colour: 'rose', network: 'mainnet' })
    )
    // Before unlocking, the picker shows the lie. It has no way not to.
    expect(reg.list()[0]?.hint.label).toBe('Cold storage')

    const opened = reg.unlock(id, PASSPHRASE)
    expect(opened.label).toBe('Signet test')
    expect(opened.colour).toBe('teal')
    expect(opened.network.id).toBe('signet')
    // And the caller is told, so a screen can say the picker was wrong.
    expect(opened.hintCorrected).toBe(true)
    opened.seed.dispose()

    // The lie is gone from disk, not merely ignored in memory.
    const repaired = JSON.parse(readFileSync(hintPath(id), 'utf8')) as Record<string, unknown>
    expect(repaired['label']).toBe('Signet test')
    expect(repaired['network']).toBe('signet')

    // A second unlock has nothing to correct.
    const again = reg.unlock(id, PASSPHRASE)
    expect(again.hintCorrected).toBe(false)
    again.seed.dispose()
  })

  /**
   * INV-MW-4. One seed, one wallet.
   *
   * Sealing the same seed twice under two passphrases means the weaker one
   * governs the money, and a picker showing two different names gives the user
   * no way to notice. The seed is in hand at create time, so this is checkable.
   */
  it('refuses-a-second-wallet-holding-a-seed-it-already-has', () => {
    const reg = registry()
    createWallet(reg, 1, 'Cold storage')

    using same = seedFor(1)
    expect(() =>
      reg.create({
        seed: same,
        network: MAINNET,
        passphrase: 'a much weaker passphrase',
        label: 'Spending',
        colour: 'amber',
      })
    ).toThrow(/already holds this seed/)

    // The same seed on a DIFFERENT network is a different wallet and is allowed,
    // because it derives different addresses and shares nothing a user would
    // confuse.
    using again = seedFor(1)
    expect(() =>
      reg.create({
        seed: again,
        network: SIGNET,
        passphrase: 'another passphrase',
        label: 'Signet copy',
        colour: 'lime',
      })
    ).not.toThrow()
    expect(reg.list()).toHaveLength(2)
  })

  it('refuses-two-wallets-with-the-same-name', () => {
    const reg = registry()
    createWallet(reg, 1, 'Cold storage')
    using other = seedFor(2)
    expect(() =>
      reg.create({
        seed: other,
        network: MAINNET,
        passphrase: PASSPHRASE,
        label: 'cold STORAGE',
        colour: 'rose',
      })
    ).toThrow(/already holds a wallet called/)
  })

  /**
   * INV-MW-5. Renaming must not be able to destroy a wallet.
   *
   * `reseal` verifies the passphrase by calling `unlock`, which counts failures
   * and erases the blob at the limit. Routing a cosmetic change through it would
   * make choosing a different colour a way to lose a wallet, on a screen that
   * shows no attempt counter.
   */
  it('renames-without-spending-the-attempt-budget', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Cold storage')
    using seed = seedFor(1)

    for (let attempt = 0; attempt < MAX_ATTEMPTS + 5; attempt += 1) {
      expect(() =>
        reg.rename(id, {
          seed,
          network: MAINNET,
          passphrase: 'wrong',
          label: 'Renamed',
          colour: 'rose',
          registrations: [],
        })
      ).toThrow(BadPassphraseError)
    }

    // Still here, still openable, counter untouched.
    expect(reg.store(id).status().failedAttempts).toBe(0)
    expect(reg.store(id).exists()).toBe(true)

    const hint = reg.rename(id, {
      seed,
      network: MAINNET,
      passphrase: PASSPHRASE,
      label: 'Renamed',
      colour: 'rose',
      registrations: [],
    })
    expect(hint.label).toBe('Renamed')

    const opened = reg.unlock(id, PASSPHRASE)
    expect(opened.label).toBe('Renamed')
    expect(opened.colour).toBe('rose')
    opened.seed.dispose()
  })

  /**
   * A wrong passphrase at the PICKER still counts, and still erases. That is
   * the behaviour INV-STORE-4 describes and renaming is the exception to it,
   * not the other way round.
   */
  it('still-counts-and-erases-on-repeated-wrong-unlocks', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Cold storage')

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt += 1) {
      expect(() => reg.unlock(id, 'wrong')).toThrow(BadPassphraseError)
    }
    expect(() => reg.unlock(id, 'wrong')).toThrow(/has been erased/)
    expect(reg.store(id).exists()).toBe(false)

    // And it erased only that wallet.
    const other = createWallet(reg, 2, 'Untouched')
    expect(reg.store(other).exists()).toBe(true)
  })

  it('erases-one-wallet-and-leaves-the-others', () => {
    const reg = registry()
    const first = createWallet(reg, 1, 'Cold storage')
    const second = createWallet(reg, 2, 'Spending')

    reg.destroy(first)
    expect(existsSync(join(dir, first))).toBe(false)
    expect(reg.list().map((entry) => entry.id)).toEqual([second])

    const opened = reg.unlock(second, PASSPHRASE)
    expect(opened.label).toBe('Spending')
    opened.seed.dispose()
  })

  /**
   * INV-MW-13. An erased wallet must not hold its slot forever.
   *
   * Exhausting the counter removes the blob and leaves the directory, and
   * `destroy` cannot clear it because that needs the wallet open. Eight of
   * those would fill the device permanently, turning a recoverable mistake
   * into a brick.
   */
  it('frees-the-slot-of-a-wallet-erased-by-exhausted-attempts', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Burned')
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        reg.unlock(id, 'wrong')
      } catch {
        // Counted, and the last one erases. The throw is the point.
      }
    }
    expect(reg.store(id).exists()).toBe(false)

    // The tombstone is still listed, so a user can see what happened, and it
    // no longer counts against the limit.
    const listed = reg.list()
    expect(listed).toHaveLength(1)
    expect(listed[0]?.exists).toBe(false)

    for (let index = 0; index < MAX_WALLETS; index += 1) {
      createWallet(reg, index + 10, `Wallet ${String(index)}`)
    }
    expect(reg.list().filter((entry) => entry.exists)).toHaveLength(MAX_WALLETS)

    // And it can be cleared away, but only because its seed is already gone.
    reg.forget(id)
    expect(reg.list().some((entry) => entry.id === id)).toBe(false)

    const live = reg.list().find((entry) => entry.exists)
    if (live === undefined) throw new Error('no live wallet')
    expect(() => {
      reg.forget(live.id)
    }).toThrow(/still has a sealed seed/)
  })

  it('caps-how-many-wallets-one-device-holds', () => {
    const reg = registry()
    for (let index = 0; index < MAX_WALLETS; index += 1) {
      createWallet(reg, index, `Wallet ${String(index)}`)
    }
    using extra = seedFor(99)
    expect(() =>
      reg.create({
        seed: extra,
        network: MAINNET,
        passphrase: PASSPHRASE,
        label: 'One too many',
        colour: 'cyan',
      })
    ).toThrow(/which is the limit/)
  })

  /**
   * INV-MW-6. A device that already has a wallet keeps it.
   *
   * The single most dangerous path in this change: it runs once, on a device
   * with real money on it, and there is no second chance.
   */
  it('migrates-a-pre-multi-wallet-store-without-losing-it', () => {
    // A store written the old way, at the root, with no identity sealed.
    const legacy = new WalletStore(dir, FAST)
    using seed = seedFor(7)
    legacy.create(seed, SIGNET, PASSPHRASE, ['wsh(sortedmulti(2,a,b,c))#aaaaaaaa'])
    expect(existsSync(join(dir, 'wallet.store'))).toBe(true)

    const reg = registry()
    expect(reg.hasLegacy()).toBe(true)
    const id = reg.migrateLegacy()
    if (id === undefined) throw new Error('nothing migrated')

    // Moved, not copied: the old location is clear so it cannot be found twice.
    expect(existsSync(join(dir, 'wallet.store'))).toBe(false)
    expect(reg.hasLegacy()).toBe(false)
    expect(reg.list().map((entry) => entry.id)).toEqual([id])

    // Same passphrase, same seed, same network, same registrations.
    const opened = reg.unlock(id, PASSPHRASE)
    expect(opened.network.id).toBe('signet')
    expect(opened.registrations).toEqual(['wsh(sortedmulti(2,a,b,c))#aaaaaaaa'])
    expect(Buffer.from(opened.seed.bytes).toString('hex')).toBe(
      Buffer.from(seedFor(7).bytes).toString('hex')
    )
    opened.seed.dispose()

    // Running it again is a no-op rather than a second wallet.
    expect(reg.migrateLegacy()).toBeUndefined()
    expect(reg.list()).toHaveLength(1)
  })

  /**
   * INV-MW-6. A run cut short between the copy and the removal is finished by
   * the next, not repeated. Each run made a fresh id, so the picker listed one
   * wallet twice, with two attempt counters, once per interruption.
   */
  it('finishes-a-migration-cut-short-rather-than-copying-again', () => {
    const legacy = new WalletStore(dir, FAST)
    using seed = seedFor(7)
    legacy.create(seed, SIGNET, PASSPHRASE)

    const reg = registry()
    const cut = vi.spyOn(WalletStore.prototype, 'unlink').mockImplementationOnce(() => {
      throw new Error('the power went before the old files were removed')
    })
    try {
      expect(() => reg.migrateLegacy()).toThrow('the power went')
    } finally {
      cut.mockRestore()
    }
    expect(reg.hasLegacy()).toBe(true)
    const [copy] = reg.list()
    expect(copy?.hint.label).toBe(UNCONFIRMED_LABEL)

    const id = reg.migrateLegacy()
    expect(id).toBe(copy?.id)
    expect(reg.hasLegacy()).toBe(false)
    expect(reg.list().map((entry) => entry.id)).toEqual([id])
    reg.unlock(id ?? '', PASSPHRASE).seed.dispose()
  })

  /**
   * INV-MW-6. The same for a copy the old order left, which removed the old
   * files before naming the copy and so could leave it with no hint.
   */
  it('finishes-a-copy-left-with-no-hint', () => {
    const legacy = new WalletStore(dir, FAST)
    using seed = seedFor(7)
    legacy.create(seed, SIGNET, PASSPHRASE)
    const left = '0123456789abcdef'
    mkdirSync(join(dir, left), { mode: 0o700 })
    writeFileSync(join(dir, left, 'wallet.store'), readFileSync(join(dir, 'wallet.store')))

    const reg = registry()
    expect(reg.migrateLegacy()).toBe(left)
    expect(reg.list().map((entry) => entry.id)).toEqual([left])
    expect(existsSync(hintPath(left))).toBe(true)
    expect(reg.list()[0]?.hint.label).toBe(UNCONFIRMED_LABEL)
    reg.unlock(left, PASSPHRASE).seed.dispose()
  })

  /**
   * A v1 store sealed no label. Reading one must not invent an identity, and
   * must not refuse to open either.
   */
  it('opens-a-v1-store-that-sealed-no-identity', () => {
    const legacy = new WalletStore(dir, FAST)
    using seed = seedFor(3)
    legacy.create(seed, MAINNET, PASSPHRASE)

    const reg = registry()
    const id = reg.migrateLegacy()
    if (id === undefined) throw new Error('nothing migrated')

    const opened = reg.unlock(id, PASSPHRASE)
    // A constant, NOT the hint. A v1 store sealed no name, so falling back to
    // the file beside it would make an editable string the wallet's identity
    // and the disagreement check would be comparing that string to itself.
    expect(opened.label).toBe(UNCONFIRMED_LABEL)
    expect(opened.labelVerified).toBe(false)
    opened.seed.dispose()
  })

  // --- Labels ---------------------------------------------------------------

  it('refuses-a-name-that-does-not-display', () => {
    expect(() => normaliseLabel('')).toThrow(/empty/)
    expect(() => normaliseLabel('   ')).toThrow(/empty/)
    // Zero-width characters only: passes a naive non-empty check, renders blank.
    expect(() => normaliseLabel('​​﻿')).toThrow(/do not display/)
    expect(() => normaliseLabel(' ')).toThrow(/do not display/)
    expect(() => normaliseLabel('x'.repeat(MAX_LABEL + 1))).toThrow(/limit is/)
  })

  it('strips-characters-that-can-forge-another-wallets-name', () => {
    // Bidi override: renders reversed, so this could be made to look like
    // another wallet in the picker.
    expect(normaliseLabel('Cold‮storage')).toBe('Coldstorage')
    // Zero-width joiner hiding inside an otherwise normal name.
    expect(normaliseLabel('Co​ld')).toBe('Cold')
    expect(normaliseLabel('  Cold storage  ')).toBe('Cold storage')
  })

  it('normalises-so-two-identical-looking-names-collide', () => {
    const reg = registry()
    // Precomposed and decomposed forms of the same word.
    createWallet(reg, 1, 'Café')
    using other = seedFor(2)
    expect(() =>
      reg.create({
        seed: other,
        network: MAINNET,
        passphrase: PASSPHRASE,
        label: 'Café',
        colour: 'rose',
      })
    ).toThrow(/already holds a wallet called/)
  })

  it('reads-a-corrupt-hint-as-a-placeholder-rather-than-hiding-the-wallet', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Cold storage')

    writeFileSync(hintPath(id), 'not json at all')
    const listed = reg.list()
    // Still listed. A scribbled hint must not make a good wallet unreachable.
    expect(listed).toHaveLength(1)
    expect(listed[0]?.hint.label).toBe('Unnamed wallet')
    expect(listed[0]?.exists).toBe(true)

    // And it still opens, and repairs itself.
    const opened = reg.unlock(id, PASSPHRASE)
    expect(opened.label).toBe('Cold storage')
    expect(opened.hintCorrected).toBe(true)
    opened.seed.dispose()
  })

  /**
   * INV-MW-10. Housekeeping must not be able to throw away a decrypted seed.
   *
   * The hint rewrite runs AFTER the store has been opened, so a failure there
   * happens with a live Secret in hand. Letting it propagate would abandon that
   * seed undisposed, which is an INV-KEY-2 leak reachable by nothing more
   * exotic than a read-only card or a full disk.
   */
  it('disposes-the-seed-when-the-hint-cannot-be-written-back', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Cold storage')

    // The hint path occupied by a non-empty directory: reading it fails (so a
    // correction is due) and writing it fails too. The blob is untouched.
    rmSync(hintPath(id), { force: true })
    mkdirSync(hintPath(id))
    writeFileSync(join(hintPath(id), 'occupied'), 'x')

    /*
     * AND THE SEED IS LOOKED AT, which this test did not used to do.
     *
     * It asserted the throw and that the blob survived, and the invariant's
     * whole claim is the word "disposes". Deleting the dispose() call in the
     * registry's catch left this green, so the one thing INV-MW-10 is about was
     * the one thing not checked. The argument in its docblock is quoted in two
     * other places in this daemon that needed the same correction, and both of
     * those assert disposal.
     */
    const made: Secret[] = []
    const real = Secret.fromBytes.bind(Secret)
    const spy = vi.spyOn(Secret, 'fromBytes').mockImplementation((bytes, label) => {
      const secret = real(bytes, label)
      if (label === 'stored-seed') made.push(secret)
      return secret
    })

    try {
      expect(() => reg.unlock(id, PASSPHRASE)).toThrow(/could not be written back/)
      // The seed really was decrypted, so this is not passing by never getting
      // as far as the interesting line.
      expect(made).toHaveLength(1)
      expect(made[0]?.disposed).toBe(true)
    } finally {
      spy.mockRestore()
    }

    // The blob is still fine, so this is a reportable failure and not a loss.
    expect(reg.store(id).exists()).toBe(true)
  })

  /**
   * INV-MW-5. Renaming must not destroy what only the hint records.
   *
   * `bip39Passphrase` is sealed nowhere. The hint beside the blob is the only
   * place it has ever lived, and it is what turns on the must-see banner on the
   * unlocked screen: a wrong passphrase does not produce an error, it opens a
   * different, valid, empty wallet, every screen after looks normal, and the
   * mnemonic alone will not recover this one.
   *
   * rename built a fresh hint from the four fields it had just computed and
   * wrote it over the old one, so the flag was dropped. Every path that reseals
   * goes through rename: renaming, registering a quorum, forgetting one, naming
   * a cosigner. Any of them disarmed that warning, permanently, on exactly the
   * wallets it exists for, and nothing anywhere would put it back.
   */
  it('carries-the-passphrase-flag-through-a-rename', () => {
    const reg = registry()
    using seed = seedFor(1)
    const { id } = reg.create({
      seed,
      network: MAINNET,
      passphrase: PASSPHRASE,
      label: 'Cold storage',
      colour: 'teal',
      bip39Passphrase: true,
    })
    const flag = (): unknown =>
      (JSON.parse(readFileSync(hintPath(id), 'utf8')) as Record<string, unknown>)['bip39Passphrase']
    expect(flag()).toBe(true)

    const opened = reg.unlock(id, PASSPHRASE)
    reg.rename(id, {
      seed: opened.seed,
      network: opened.network,
      passphrase: PASSPHRASE,
      label: 'Family Vault',
      colour: 'rose',
      registrations: opened.registrations,
      cosigners: opened.cosigners,
    })
    opened.seed.dispose()

    expect(flag()).toBe(true)
    // And the listing, which is what the daemon reads to tell the session.
    expect(reg.list().find((entry) => entry.id === id)?.hint.bip39Passphrase).toBe(true)
  })

  it('ignores-directories-that-are-not-wallets', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Cold storage')
    writeFileSync(join(dir, '.DS_Store'), 'junk')

    expect(reg.list().map((entry) => entry.id)).toEqual([id])
  })

  /**
   * INV-MW-7. The sealed identity must describe the sealed seed.
   *
   * Not a defence against an attacker, who would edit both. A check against
   * this code: it fires if an identity is ever sealed beside a seed it does not
   * belong to, which would mean the signing screen naming the wrong wallet.
   */
  it('refuses-a-store-whose-sealed-identity-does-not-match-its-seed', () => {
    const reg = registry()
    const id = createWallet(reg, 1, 'Cold storage')
    using wrong = seedFor(2)

    // Re-seal wallet 1's directory with wallet 2's seed under wallet 1's
    // identity, which is the mismatch the check exists for.
    const store = reg.store(id)
    using right = seedFor(1)
    store.resealVerified(wrong, MAINNET, PASSPHRASE, [], {
      label: 'Cold storage',
      colour: 'teal',
      fingerprint: masterFingerprint(right, MAINNET),
    })

    expect(() => reg.unlock(id, PASSPHRASE)).toThrow(/does not match its seed/)
  })
})
