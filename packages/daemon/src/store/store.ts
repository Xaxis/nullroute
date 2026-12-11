/**
 * The wallet store: the sealed envelope, on disk, with a retry counter.
 *
 * Spec: daemon.store
 *
 * Everything here is file handling and policy. The cryptography is in
 * envelope.ts and this module does not reach into it.
 *
 * WHAT THE RETRY COUNTER IS AND IS NOT. It counts consecutive failed unlock
 * attempts and, past a limit, destroys the sealed blob. That defends against
 * one thing: a person who picks up a running device and starts guessing. It
 * does NOT defend against anyone who has the card, because the counter lives
 * beside the ciphertext and they can simply restore it, or copy the blob first
 * and guess against the copy forever. Anything written here or on screen that
 * implies otherwise is a lie, and the threat model says so in the same words.
 *
 * The honest summary is that a stolen card is protected by the passphrase and
 * by Argon2id, and by nothing else.
 *
 * DESTRUCTION IS REAL. Passing the limit erases the wallet from this device.
 * The mnemonic on paper is the recovery path, which is why the seed screen
 * gates on confirming it was written down.
 *
 * WHAT IS RETIRED IS OVERWRITTEN WHERE IT LIES (INV-STORE-12). Erasing
 * removes the blob and then rewrites the bytes it held in place, and a write
 * that replaces the blob overwrites the one it replaced. That reaches the blocks the
 * filesystem keeps and no further: an SD card's controller remaps writes and
 * can keep the old data in flash it has not reused. So the property relied on
 * is still that the blob was encrypted before it reached the card, not that
 * it was destroyed afterwards.
 */

import {
  chmodSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Secret, masterFingerprint, networkById, type Network } from '@nullroute/core'
import {
  BadPassphraseError,
  type KdfCost,
  KDF_DEFAULTS,
  StoreError,
  assertEnvelope,
  open,
  seal,
  type Envelope,
} from './envelope.js'
import { parseSeedJson, seedJson } from './seed-json.js'

/**
 * Consecutive failures before the blob is destroyed.
 *
 * Generous on purpose. The counter cannot stop an offline attack, so a tight
 * limit buys almost no security while making it easy for a legitimate user to
 * destroy their own wallet with a sticky keypad. Ten wrong attempts in a row is
 * a person who does not know the passphrase.
 */
export const MAX_ATTEMPTS = 10

interface Sidecar {
  /** Consecutive failures. Reset to zero by any successful unlock. */
  readonly failedAttempts: number
}

/**
 * What is actually sealed.
 *
 * The network is in here rather than beside the ciphertext because it is part
 * of the wallet's identity, not metadata about the file. The same seed derives
 * completely different addresses on mainnet and on signet, so a stored wallet
 * that came back on the wrong network would show a user addresses that are not
 * theirs, under a label saying they are. An early version did exactly that:
 * `lock()` resets the session network to mainnet, nothing restored it, and a
 * signet wallet unlocked into bc1 addresses.
 *
 * Sealing it also means it cannot be edited on the card, which matters more
 * than it first looks: flipping a stored wallet from signet to mainnet would be
 * a way to get a user to treat real addresses as worthless test ones.
 */
interface SealedPayload {
  /**
   * 1 is a store with no sealed identity, which is what every build before
   * multi-wallet wrote and what the legacy single-wallet path still writes.
   * 2 adds a label, colour and fingerprint. Both are read, and which one is
   * written depends only on whether there is an identity to put in it, so a
   * store without one stays readable by an older build.
   */
  readonly v: 1 | 2
  readonly network: string
  /** Hex, because JSON has no bytes. */
  readonly seed: string
  /**
   * Registered multisig descriptors, sealed alongside the seed.
   *
   * Inside the ciphertext rather than beside it, for the same reason the
   * network is: a registration decides which outputs the device calls change,
   * so an attacker who could edit one on the card could make their own address
   * look like money coming back to the user. Optional because a store written
   * before multisig existed simply has none, which is the correct reading.
   */
  readonly registrations?: readonly string[]
  /**
   * The wallet's name and colour, sealed with the seed (v2).
   *
   * Inside the ciphertext for the same reason the network is. A copy lives
   * beside the file so a picker can show something before any passphrase is
   * typed, and that copy is editable by whoever holds the card. If the two
   * disagree, this one is the wallet and the other one is a hint that was
   * wrong, which the registry rewrites and reports.
   */
  readonly label?: string
  readonly colour?: string
  /**
   * The master fingerprint of the sealed seed, on the sealed network.
   *
   * Not a defence against an attacker: it is sealed alongside the thing it
   * describes, so anyone who could change one could change both. It is a check
   * against this code, and it fires if a future change ever seals an identity
   * beside a seed it does not belong to.
   */
  readonly fingerprint?: string
  /**
   * Names the user has given the OTHER keys in their quorums.
   *
   * Keyed by extended key rather than by position, because position is a
   * property of one descriptor and a device is the same device across all of
   * them. It also survives a descriptor being rewritten in a different order,
   * which the on-device assembler does deliberately.
   *
   * Sealed rather than kept beside the file, and that needs a word because
   * these decide nothing: they are cosmetic, so the argument is not integrity.
   * It is privacy. A list mapping extended keys to "Dad's Coldcard" and "the
   * one at the office" beside an encrypted wallet would tell somebody holding
   * the card who the cosigners are and roughly where they live, which is
   * targeting information the ciphertext otherwise withholds.
   *
   * Optional, so a store written before this existed reads correctly as having
   * none.
   */
  readonly cosigners?: readonly { readonly xpub: string; readonly label: string }[]
}

/** A name the user gave one of the other keys in a quorum. */
export interface CosignerLabel {
  readonly xpub: string
  readonly label: string
}

/** A wallet's name and colour, as sealed. */
export interface WalletIdentity {
  /**
   * Absent to seal the colour and fingerprint without a name, which unlock
   * reads as an unconfirmed label, exactly as it reads a v1 store.
   */
  readonly label?: string
  readonly colour: string
  readonly fingerprint: string
}

export interface StoredWallet {
  readonly seed: Secret
  readonly network: Network
  readonly registrations: readonly string[]
  /** Names the user gave the other keys in their quorums. Empty is normal. */
  readonly cosigners: readonly CosignerLabel[]
  /** Absent for a v1 store, which sealed no identity. */
  readonly label?: string
  readonly colour?: string
}

/**
 * What became of the copy a passphrase change replaced (INV-STORE-12).
 *
 * Returned rather than thrown when it was left: the change is made and
 * stands, and an error would read as a change that did not happen.
 */
export type OldCopy =
  { readonly overwritten: true } | { readonly overwritten: false; readonly reason: string }

export interface StoreStatus {
  readonly exists: boolean
  readonly failedAttempts: number
  readonly attemptsRemaining: number
  /** True once the blob has been destroyed by exhausted attempts. */
  readonly destroyed: boolean
}

/**
 * The plaintext a store seals. One builder for creating and resealing, which
 * had drifted into two copies of the same object literal.
 *
 * v1 when there is no identity to seal, and only then. A store with no label
 * is byte-compatible with what every earlier build wrote and can still be
 * opened by one, which the downgrade-and-verify workflow in
 * docs/VERIFICATION.md depends on. Bumping the version for a field that is
 * absent would break that for nothing. Cosigner names, likewise, appear only
 * in a v2 payload.
 *
 * `seed` is a slot for the hex, not the hex: seedJson writes the seed into
 * the payload's bytes, so it never becomes a string (INV-STORE-11).
 */
function sealedPayload(
  seed: string,
  network: Network,
  registrations: readonly string[],
  identity: WalletIdentity | undefined,
  cosigners: readonly CosignerLabel[]
): SealedPayload {
  if (identity === undefined) {
    return { v: 1, network: network.id, seed, registrations }
  }
  return {
    v: 2,
    network: network.id,
    seed,
    registrations,
    // Absent for a placeholder name, which unlock then reports as unverified.
    ...(identity.label === undefined ? {} : { label: identity.label }),
    colour: identity.colour,
    fingerprint: identity.fingerprint,
    ...(cosigners.length > 0 ? { cosigners } : {}),
  }
}

/**
 * Overwrite a file's bytes where they lie, then put the overwrite on the card.
 *
 * Through a descriptor opened `r+`, from offset 0 over the whole length
 * (INV-STORE-12). Erasing used to write the path with writeFileSync, which
 * truncates first: ext4 freed the blocks holding the ciphertext and put the
 * noise in new ones, and the unlink straight after dropped even that unwritten.
 * Measured with FIEMAP, the ciphertext's own block was never touched.
 */
function overwriteInPlace(descriptor: number): void {
  const size = fstatSync(descriptor).size
  const noise = randomBytes(size)
  for (let written = 0; written < size;) {
    written += writeSync(descriptor, noise, written, size - written, written)
  }
  fsyncSync(descriptor)
}

/** Commit a folder's entries, the names in it, to the card. */
function syncFolder(directory: string): void {
  const folder = openSync(directory, 'r')
  try {
    fsyncSync(folder)
  } finally {
    closeSync(folder)
  }
}

export class WalletStore {
  readonly #blob: string
  readonly #sidecar: string
  readonly #kdf: KdfCost

  /**
   * The KDF parameters are a constructor argument because they have to rise
   * over time: today's cost on a Pi 4 is not what it should be on hardware in
   * five years, and every sealed file records the parameters it was written
   * with so raising them never orphans an old store.
   *
   * Callers that leave them alone get the shipped defaults, and a separate test
   * pins those, so lowering the real work factor cannot slip through by way of
   * this argument.
   */
  constructor(directory: string, kdf: KdfCost = KDF_DEFAULTS) {
    this.#blob = join(directory, 'wallet.store')
    this.#sidecar = join(directory, 'wallet.attempts')
    this.#kdf = kdf
  }

  get path(): string {
    return this.#blob
  }

  /** The unauthenticated attempt counter beside the blob. */
  get sidecarPath(): string {
    return this.#sidecar
  }

  exists(): boolean {
    return existsSync(this.#blob)
  }

  status(): StoreStatus {
    const failed = this.#readSidecar().failedAttempts
    return {
      exists: this.exists(),
      failedAttempts: failed,
      attemptsRemaining: Math.max(0, MAX_ATTEMPTS - failed),
      destroyed: !this.exists() && failed >= MAX_ATTEMPTS,
    }
  }

  /**
   * Seal a seed under a passphrase and write it.
   *
   * Refuses to overwrite. Replacing a wallet is a separate, explicit act
   * (`destroy` then `create`), because a create that silently clobbered an
   * existing store would be one mis-click away from erasing a wallet whose
   * mnemonic the user believes is backed up.
   */
  create(
    seed: Secret,
    network: Network,
    passphrase: string,
    registrations: readonly string[] = [],
    identity?: WalletIdentity,
    cosigners: readonly CosignerLabel[] = []
  ): void {
    if (this.exists()) {
      throw new StoreError(
        'A wallet already exists here. Erase it explicitly before creating another.'
      )
    }

    using plaintext = seedJson(
      (slot) => sealedPayload(slot, network, registrations, identity, cosigners),
      seed,
      'store-payload'
    )
    this.#writeAtomic(this.#blob, JSON.stringify(seal(plaintext, passphrase, this.#kdf), null, 2))
    this.#writeSidecar({ failedAttempts: 0 })
  }

  /**
   * Open the store, counting the attempt before it is tried.
   *
   * The attempt is on disk before the key is derived, and a successful unlock
   * resets the counter. Counted after the passphrase failed, as it was, an
   * attempt whose count never reached the card was free: a full or read-only
   * card refused the count and the guess was still tried, and a power cut
   * after "wrong" undid the count while the filesystem had not yet committed
   * it (INV-STORE-4). The last attempt destroys the blob BEFORE this returns,
   * so a caller that crashes on the way out cannot leave an exhausted counter
   * beside an intact wallet.
   */
  unlock(passphrase: string): StoredWallet {
    if (!this.exists()) {
      throw new StoreError('There is no wallet on this device.')
    }
    // Read first, so a damaged file is refused without spending an attempt.
    const envelope = this.#readEnvelope()

    const counted = this.#readSidecar().failedAttempts
    if (counted >= MAX_ATTEMPTS) {
      // The last attempt was counted and never finished: the power went while
      // it was being tried. It was still the last one.
      this.destroy()
      throw new StoreError(
        `The last of ${String(MAX_ATTEMPTS)} attempts was made and never finished. The wallet ` +
          `on this device has been erased. Restore it from your mnemonic.`
      )
    }
    const attempt = counted + 1
    try {
      this.#writeSidecar({ failedAttempts: attempt })
    } catch (err) {
      // Refused untried, whatever the passphrase, so a card that cannot be
      // written gives no guess for free and no answer either.
      throw new StoreError(
        `This attempt could not be counted (${
          err instanceof Error ? err.message : String(err)
        }), so the passphrase was not tried. Nothing on this device changed.`
      )
    }

    let opened: Secret
    try {
      opened = open(envelope, passphrase)
    } catch (err) {
      if (!(err instanceof BadPassphraseError)) throw err
      if (attempt >= MAX_ATTEMPTS) {
        this.destroy()
        throw new StoreError(
          `That was attempt ${String(attempt)} of ${String(MAX_ATTEMPTS)}. The wallet on this ` +
            `device has been erased. Restore it from your mnemonic.`
        )
      }
      throw new BadPassphraseError()
    }
    using plaintext = opened

    // The passphrase was right, so the count goes back to zero before a seed
    // exists: a reset that fails has nothing to abandon (INV-STORE-8), and a
    // payload that then fails to decode does not leave its attempt counted
    // against the right passphrase.
    try {
      this.#writeSidecar({ failedAttempts: 0 })
    } catch (err) {
      throw new StoreError(
        `The passphrase was right and the attempt counter could not be reset (${
          err instanceof Error ? err.message : String(err)
        }). No seed was built. The sealed wallet is untouched.`
      )
    }
    return this.#decodePayload(plaintext)
  }

  /**
   * Re-seal an existing store with a changed registration list.
   *
   * Separate from `create`, which refuses to overwrite. Registering a quorum
   * has to rewrite the file, and doing that through `create` would mean
   * relaxing the guard that stops a mis-tap erasing a wallet.
   */
  reseal(
    seed: Secret,
    network: Network,
    passphrase: string,
    registrations: readonly string[],
    identity?: WalletIdentity,
    cosigners: readonly CosignerLabel[] = []
  ): void {
    if (!this.exists()) {
      throw new StoreError('There is no wallet here to update.')
    }
    // Verified before the old blob is replaced. Re-sealing under a passphrase
    // that does not open the current store would silently change the
    // passphrase, and the user would discover it at the next unlock.
    //
    // This path COUNTS a failure, because it is reachable from registration,
    // which a locked device can be walked into. See `resealVerified` for the
    // cosmetic case, where counting would make renaming a wallet a way to
    // destroy it.
    this.unlock(passphrase).seed.dispose()
    this.#writeSealed(seed, network, passphrase, registrations, identity, cosigners)
  }

  /**
   * Re-seal without counting a failed passphrase against the wallet.
   *
   * For changes made while the wallet is already open: a name, a colour. The
   * passphrase is still verified, so a wrong one changes nothing, but a wrong
   * one also does not spend part of the ten-attempt budget that erases the
   * wallet. The counter exists to slow someone guessing at a locked device, and
   * a caller holding the decrypted seed has already passed that gate.
   */
  resealVerified(
    seed: Secret,
    network: Network,
    passphrase: string,
    registrations: readonly string[],
    identity?: WalletIdentity,
    cosigners: readonly CosignerLabel[] = []
  ): void {
    if (!this.exists()) {
      throw new StoreError('There is no wallet here to update.')
    }
    this.verifyPassphrase(passphrase)
    this.#writeSealed(seed, network, passphrase, registrations, identity, cosigners)
  }

  /**
   * Check a passphrase against the sealed wallet without counting a wrong one.
   *
   * For a caller already holding the open wallet: renaming it, changing its
   * passphrase, writing its seed into a backup. What these ask is whether the
   * person at the device now is the one who opened it. The counter slows
   * somebody guessing at a LOCKED device, and this caller is past that gate,
   * so the envelope is opened directly rather than through `unlock` and the
   * sidecar is untouched either way. A wrong one throws BadPassphraseError.
   */
  verifyPassphrase(passphrase: string): void {
    if (!this.exists()) {
      throw new StoreError('There is no wallet here to check a passphrase against.')
    }
    open(this.#readEnvelope(), passphrase).dispose()
  }

  /**
   * Re-seal under a DIFFERENT passphrase.
   *
   * Separate from `reseal` and `resealVerified`, which use one passphrase for
   * both the check and the write. Here they differ, which is the entire point,
   * and folding it into either by adding a parameter would make the one thing
   * that must not be confused a matter of argument order.
   *
   * The old one is verified against the current blob FIRST, by opening it. A
   * wrong one throws before anything is written, so a rejected change leaves
   * the wallet exactly as it was rather than half rekeyed.
   *
   * Opened directly rather than through `unlock`, so the attempt counter is
   * untouched on both paths. That counter exists to slow somebody guessing at a
   * LOCKED device, and a caller here already holds the decrypted seed. Making a
   * mistyped passphrase a step toward erasing the wallet would be adding a way
   * to lose money to a feature for protecting it.
   *
   * WHAT IT DOES NOT CHANGE is the seed. Every address, xpub and descriptor
   * stays what it was, and the mnemonic still produces them. A BIP-39
   * passphrase is a different thing, feeding the seed derivation rather than
   * the file encryption, and nothing here can change one.
   */
  rekey(
    seed: Secret,
    network: Network,
    oldPassphrase: string,
    newPassphrase: string,
    registrations: readonly string[],
    identity?: WalletIdentity,
    cosigners: readonly CosignerLabel[] = []
  ): OldCopy {
    if (!this.exists()) {
      throw new StoreError('There is no wallet here to change the passphrase of.')
    }
    if (newPassphrase === oldPassphrase) {
      throw new StoreError('That is the passphrase it already has.')
    }
    this.verifyPassphrase(oldPassphrase)
    // Write-then-rename, so a failure part way through leaves the wallet
    // openable under the OLD passphrase rather than under neither.
    const replaced = this.#replaceSealed(
      seed,
      network,
      newPassphrase,
      registrations,
      identity,
      cosigners
    )
    // The copy just replaced opens with the passphrase being moved away from,
    // so a failure to overwrite it goes back to the caller to be said, not
    // swallowed (INV-STORE-12).
    try {
      overwriteInPlace(replaced)
      return { overwritten: true }
    } catch (err) {
      return { overwritten: false, reason: err instanceof Error ? err.message : String(err) }
    } finally {
      closeSync(replaced)
    }
  }

  /**
   * Re-seal, and overwrite the blob this replaced once the new one is on the
   * card (INV-STORE-12).
   *
   * Best effort, unlike `rekey`. The copy replaced here opens with the same
   * passphrase as the new one, so leaving it exposes nothing the live file
   * does not, until the passphrase changes. And every caller updates the
   * session only once this returns, so throwing after the new blob is written
   * would leave the session behind what the card holds.
   */
  #writeSealed(
    seed: Secret,
    network: Network,
    passphrase: string,
    registrations: readonly string[],
    identity?: WalletIdentity,
    cosigners: readonly CosignerLabel[] = []
  ): void {
    const replaced = this.#replaceSealed(
      seed,
      network,
      passphrase,
      registrations,
      identity,
      cosigners
    )
    try {
      overwriteInPlace(replaced)
    } catch {
      // See above: the write this follows has succeeded and must stand.
    } finally {
      closeSync(replaced)
    }
  }

  /**
   * Replace the sealed blob, and return a descriptor of the one replaced.
   *
   * Opened `r+` before the write, because once the rename lands the old blob
   * has no name left to open it by. The caller overwrites and closes it. A
   * write that fails closes it here and leaves the old blob as it was.
   */
  #replaceSealed(
    seed: Secret,
    network: Network,
    passphrase: string,
    registrations: readonly string[],
    identity: WalletIdentity | undefined,
    cosigners: readonly CosignerLabel[]
  ): number {
    const replaced = openSync(this.#blob, 'r+')
    try {
      using plaintext = seedJson(
        (slot) => sealedPayload(slot, network, registrations, identity, cosigners),
        seed,
        'store-payload'
      )
      this.#writeAtomic(this.#blob, JSON.stringify(seal(plaintext, passphrase, this.#kdf), null, 2))
    } catch (err) {
      closeSync(replaced)
      throw err
    }
    return replaced
  }

  /**
   * Write a file beside the blob, atomically.
   *
   * For the registry's unsealed hint. Routed through here rather than written
   * directly so every file in a wallet's directory gets the same 0600 and the
   * same write-then-rename, including the ones that hold nothing secret.
   */
  writeSidecarFile(name: string, contents: string): void {
    if (name.includes('/') || name.includes('\\') || name.includes('..')) {
      throw new StoreError(`"${name}" is not a file name.`)
    }
    this.#writeAtomic(join(dirname(this.#blob), name), contents)
  }

  /**
   * Copy another store's files into this one, without opening either.
   *
   * For moving a pre-multi-wallet store into a directory of its own. No
   * passphrase is involved and the ciphertext is copied verbatim, so a
   * migration cannot depend on the user being able to unlock right now.
   */
  adoptFrom(source: WalletStore): void {
    if (!existsSync(source.path)) {
      throw new StoreError('There is nothing at the source to move.')
    }
    this.#writeAtomic(this.#blob, readFileSync(source.path, 'utf8'))
    if (existsSync(source.sidecarPath)) {
      this.#writeAtomic(this.#sidecar, readFileSync(source.sidecarPath, 'utf8'))
    }
  }

  /**
   * Remove the blob and its counter, after they have been copied elsewhere.
   *
   * The copy is verified and opens with the same passphrase, but only until
   * that passphrase changes, so the old bytes are overwritten all the same,
   * the way a reseal's are (INV-STORE-12). The folder is synced, so a power
   * cut cannot bring them back to be migrated again (INV-MW-6).
   */
  unlink(): void {
    this.#removeThenOverwrite([this.#blob, this.#sidecar])
  }

  /**
   * Erase the wallet from this device.
   *
   * The overwrite reaches the filesystem's blocks, not flash the card's
   * controller has remapped, so what makes this safe is still that the blob
   * was encrypted before it was ever written (INV-STORE-12).
   */
  destroy(): void {
    if (!existsSync(this.#blob)) return
    this.#removeThenOverwrite([this.#blob])
  }

  /**
   * Remove the blob's name, then overwrite the bytes it named (INV-STORE-12).
   *
   * IN THAT ORDER, through a descriptor opened first. Overwritten first, a
   * power cut before the removal left a name holding noise: the next start
   * lists it as a wallet nobody can open, which the registry will not erase
   * without opening, and a migration copies it as a wallet. This way a cut
   * leaves the blob whole or its name gone.
   *
   * Best effort past the removal, which is what the caller asked for and
   * happens whether or not the card lets the old bytes be overwritten.
   */
  #removeThenOverwrite(names: readonly string[]): void {
    let retired: number | undefined
    try {
      retired = openSync(this.#blob, 'r+')
    } catch {
      // Unreadable or already gone: still removed below, with nothing held.
    }
    try {
      for (const name of names) rmSync(name, { force: true })
      syncFolder(dirname(this.#blob))
      if (retired !== undefined) {
        try {
          overwriteInPlace(retired)
        } catch {
          // The removal stands. What is left is ciphertext, as it always was.
        }
      }
    } finally {
      if (retired !== undefined) closeSync(retired)
    }
  }

  /**
   * Turn the decrypted bytes back into a wallet.
   *
   * This runs on authenticated plaintext, so it is not parsing hostile input,
   * but it still validates: a payload written by a future version, or one whose
   * network no longer exists, has to fail loudly rather than derive addresses
   * on a network nobody chose.
   */
  #decodePayload(plaintext: Secret): StoredWallet {
    let parsed: unknown
    let sealedSeed: () => Uint8Array
    try {
      ;({ parsed, seed: sealedSeed } = parseSeedJson(plaintext.bytes))
    } catch {
      throw new StoreError('The store opened but its contents are not readable.')
    }
    if (typeof parsed !== 'object' || parsed === null) {
      throw new StoreError('The store opened but its contents are not an object.')
    }
    const payload = parsed as Partial<SealedPayload>
    if (
      (payload.v !== 1 && payload.v !== 2) ||
      typeof payload.seed !== 'string' ||
      typeof payload.network !== 'string'
    ) {
      throw new StoreError('The store contents are not in a layout this build understands.')
    }
    // Absent is normal for a store written before multisig, and is not the
    // same as a corrupt field. Anything present that is not an array of strings
    // is refused rather than partially read: a half-understood registration
    // decides which outputs count as change.
    const raw: unknown = payload.registrations
    let registrations: readonly string[] = []
    if (raw !== undefined) {
      if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string')) {
        throw new StoreError('The store contains a registration list this build cannot read.')
      }
      registrations = raw as readonly string[]
    }

    // The network is resolved BEFORE the seed becomes a Secret, and the order
    // is load-bearing rather than stylistic. Object literal properties evaluate
    // top to bottom, so building the Secret first and calling networkById in
    // the next line means an unknown network id throws with a decrypted seed
    // already constructed, orphaned, and never disposed. That is an INV-KEY-2
    // violation reachable by opening a store written by a newer build, which
    // the downgrade-and-verify workflow in docs/VERIFICATION.md invites.
    // A v1 store sealed no identity, which is not the same as a corrupt one.
    // A v2 store that carries a label of the wrong type IS corrupt, and is
    // refused rather than half read: a label decides what the signing screen
    // says this wallet is called.
    let label: string | undefined
    let colour: string | undefined
    if (payload.v === 2) {
      if (payload.label !== undefined && typeof payload.label !== 'string') {
        throw new StoreError('The store contains a wallet name this build cannot read.')
      }
      if (payload.colour !== undefined && typeof payload.colour !== 'string') {
        throw new StoreError('The store contains a colour tag this build cannot read.')
      }
      label = payload.label
      colour = payload.colour
    }

    // Cosigner names. Cosmetic, so a malformed list is DROPPED rather than
    // refused, which is the opposite of how registrations are treated three
    // blocks up and deliberately so: a half-read registration decides which
    // outputs count as change, and a half-read name decides nothing. Refusing
    // to open a wallet because somebody's nickname was the wrong type would
    // trade a seed for a label.
    let cosigners: readonly CosignerLabel[] = []
    const rawCosigners: unknown = payload.cosigners
    if (Array.isArray(rawCosigners)) {
      cosigners = rawCosigners.filter(
        (entry): entry is CosignerLabel =>
          entry !== null &&
          typeof entry === 'object' &&
          typeof (entry as CosignerLabel).xpub === 'string' &&
          typeof (entry as CosignerLabel).label === 'string'
      )
    }

    const network = networkById(payload.network)
    const bytes = sealedSeed()

    // The sealed fingerprint is checked against the sealed seed before either
    // is handed out. Both were written by this code under one passphrase, so
    // this catches a bug here rather than an attacker: it fires if an identity
    // is ever sealed beside a seed it does not describe, which would mean the
    // signing screen naming a wallet whose keys are not the ones signing.
    if (typeof payload.fingerprint === 'string') {
      // copyOf, NOT fromBytes. fromBytes takes ownership and disposal zeroizes
      // the buffer in place, so checking through it would hand back a seed of
      // 32 zero bytes: every stored wallet would unlock into the same empty
      // wallet, and the fingerprint on screen would be consistent with it.
      using check = Secret.copyOf(bytes, 'fingerprint-check')
      const actual = masterFingerprint(check, network)
      if (actual !== payload.fingerprint) {
        // `bytes` is a raw buffer holding a decrypted seed and no Secret owns
        // it yet, so nothing else will ever clear it. Zeroized by hand before
        // the throw: an INV-KEY-2 violation on a refusal path is still an
        // INV-KEY-2 violation, and this one is reachable by opening a store
        // whose contents disagree with themselves.
        bytes.fill(0)
        throw new StoreError(
          `This store's sealed identity does not match its seed (says ${payload.fingerprint}, ` +
            `derives ${actual}). Refusing to open it.`
        )
      }
    }

    return {
      seed: Secret.fromBytes(bytes, 'stored-seed'),
      network,
      registrations,
      cosigners,
      ...(label === undefined ? {} : { label }),
      ...(colour === undefined ? {} : { colour }),
    }
  }

  #readEnvelope(): Envelope {
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.#blob, 'utf8'))
    } catch (err) {
      throw new StoreError(`The store file could not be read. ${(err as Error).message}`)
    }
    assertEnvelope(parsed)
    return parsed
  }

  /**
   * The counter, read defensively.
   *
   * A missing, unreadable or nonsensical sidecar reads as zero rather than
   * throwing. It is not authenticated and cannot be: it has to be legible
   * before the passphrase is known. Treating a corrupt one as fatal would turn
   * a scribbled byte into a device that refuses to unlock a perfectly good
   * wallet, which is a worse outcome than resetting a counter that was never
   * load-bearing against an attacker holding the card.
   */
  #readSidecar(): Sidecar {
    try {
      const raw: unknown = JSON.parse(readFileSync(this.#sidecar, 'utf8'))
      if (typeof raw === 'object' && raw !== null) {
        const value: unknown = (raw as { failedAttempts?: unknown }).failedAttempts
        if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
          return { failedAttempts: value }
        }
      }
    } catch {
      // Absent or unparseable. Zero.
    }
    return { failedAttempts: 0 }
  }

  #writeSidecar(value: Sidecar): void {
    this.#writeAtomic(this.#sidecar, JSON.stringify(value))
  }

  /**
   * Write via a temporary file and rename.
   *
   * `rename` within a directory is atomic, so a reader sees either the old
   * contents or the new ones and never a half-written file. Writing in place
   * would mean a power cut during the write leaves a truncated store, and a
   * truncated store is an erased wallet.
   *
   * Permissions are set to 0600 before the rename rather than after, so the
   * file is never briefly world-readable at its final name.
   */
  #writeAtomic(target: string, contents: string): void {
    const directory = dirname(target)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`
    // The contents are on the card before the rename, and the rename before
    // this returns. Without the first, a power cut can leave the new name
    // pointing at nothing written; without the second, at the old contents,
    // which for the counter undoes an attempt already reported (INV-STORE-4).
    const descriptor = openSync(temporary, 'w', 0o600)
    try {
      writeFileSync(descriptor, contents)
      fsyncSync(descriptor)
    } finally {
      closeSync(descriptor)
    }
    chmodSync(temporary, 0o600)
    renameSync(temporary, target)
    syncFolder(directory)
  }
}
