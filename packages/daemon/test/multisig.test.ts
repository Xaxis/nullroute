/**
 * Tests for daemon.multisig.
 *
 * Registration is the boundary at which a descriptor stops being a suggestion
 * and becomes the wallet. So these are written as the things a coordinator can
 * hand over: a quorum the user is not in, a quorum with a threshold of one, a
 * descriptor whose checksum does not match, one carrying a fingerprint that
 * lies about whose key it is.
 */

import { describe, expect, it } from 'vitest'
import { MAINNET, SIGNET, deriveAccountXpub, mnemonicToSeed, withChecksum } from '@nullroute/core'
import { createBase58check } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { MultisigError, multisigAccountPath, reviewRegistration } from '../src/multisig.js'

const OURS =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const COSIGNER_B = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const COSIGNER_C = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'

/** The multisig account xpub for a given mnemonic on a given network. */
function accountXpub(mnemonic: string, network = MAINNET): string {
  using seed = mnemonicToSeed(mnemonic, '')
  return deriveAccountXpub(seed, network, multisigAccountPath(network)).xpub
}

function descriptor(
  xpubs: readonly string[],
  { threshold = 2, kind = 'wsh', sorted = true } = {}
): string {
  const keys = xpubs.map((x) => `${x}/<0;1>/*`).join(',')
  const fn = sorted ? 'sortedmulti' : 'multi'
  const inner = `${fn}(${String(threshold)},${keys})`
  const body = kind === 'sh' ? `sh(${inner})` : `wsh(${inner})`
  return withChecksum(body)
}

function review(body: string, mnemonic = OURS, network = MAINNET) {
  using seed = mnemonicToSeed(mnemonic, '')
  return reviewRegistration(body, seed, network)
}

describe('daemon.multisig', () => {
  it('registers-a-quorum-this-device-is-part-of', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const registration = review(descriptor(xpubs))

    expect(registration.threshold).toBe(2)
    expect(registration.total).toBe(3)
    expect(registration.sorted).toBe(true)
    expect(registration.ourPosition).toBe(0)
    expect(registration.cosigners.filter((c) => c.isThisDevice)).toHaveLength(1)
    expect(registration.warnings).toHaveLength(0)
  })

  it('finds-our-key-wherever-it-sits-in-the-quorum', () => {
    const others = [accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    for (const position of [0, 1, 2]) {
      const xpubs = [...others]
      xpubs.splice(position, 0, accountXpub(OURS))
      const registration = review(descriptor(xpubs))
      expect(registration.ourPosition, `position ${String(position)}`).toBe(position)
      expect(registration.cosigners[position]?.isThisDevice).toBe(true)
    }
  })

  /**
   * INV-MULTI-6. The attack that produces a wallet which receives forever and
   * spends never.
   *
   * A descriptor with the user's key swapped out is entirely well formed. Its
   * addresses are valid, deposits confirm, and the failure surfaces the first
   * time somebody tries to spend and finds the quorum cannot be met.
   */
  it('refuses-a-quorum-this-device-is-not-in', () => {
    const strangers = [
      accountXpub(COSIGNER_B),
      accountXpub(COSIGNER_C),
      accountXpub('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'),
    ]
    expect(() => review(descriptor(strangers))).toThrow(MultisigError)
    expect(() => review(descriptor(strangers))).toThrow(/holds no key in that quorum/)
    // And it says which key to look for, so the user can tell the coordinator.
    expect(() => review(descriptor(strangers))).toThrow(/multisig key/)
  })

  /**
   * INV-MULTI-7. A fingerprint is four unauthenticated bytes chosen by whoever
   * wrote the descriptor. Believing one would let a coordinator present a
   * stranger's key as the user's own.
   */
  it('ignores-a-fingerprint-that-claims-to-be-ours', () => {
    using seed = mnemonicToSeed(OURS, '')
    const ourFingerprint = deriveAccountXpub(
      seed,
      MAINNET,
      multisigAccountPath(MAINNET)
    ).masterFingerprint

    // Three keys, none of them ours, but the first one is labelled with our
    // master fingerprint and our exact derivation path.
    const path = multisigAccountPath(MAINNET).replace(/^m\//, '').replace(/'/g, 'h')
    const keys = [
      `[${ourFingerprint}/${path}]${accountXpub(COSIGNER_B)}/<0;1>/*`,
      `${accountXpub(COSIGNER_C)}/<0;1>/*`,
      `${accountXpub('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong')}/<0;1>/*`,
    ]
    const body = withChecksum(`wsh(sortedmulti(2,${keys.join(',')}))`)

    expect(() => review(body)).toThrow(/holds no key in that quorum/)
  })

  // A descriptor arrives from outside, so a transcription error must not
  // silently become a different wallet.
  /**
   * INV-MULTI-17. One key in two slots, written so every row looks distinct:
   * the other cosigner's key, then this device's, each with its parent
   * fingerprint, chain code or parity changed. Whoever holds the secret holds
   * it under all of them, so each is a 2-of-3 one signer spends from alone,
   * and each used to register.
   */
  it('refuses-a-quorum-that-lists-one-key-twice', () => {
    const check = createBase58check(sha256)
    const respell = (xpub: string, change: (raw: Uint8Array) => void): string => {
      const raw = check.decode(xpub)
      change(raw)
      return check.encode(raw)
    }
    const ours = accountXpub(OURS)
    const other = accountXpub(COSIGNER_B)
    const changes = [
      (raw: Uint8Array) => {
        raw.set([1, 2, 3, 4], 5)
      },
      (raw: Uint8Array) => raw.fill(7, 13, 45),
      (raw: Uint8Array) => {
        raw[45] = raw[45] === 2 ? 3 : 2
      },
    ]
    for (const key of [other, ours]) {
      for (const change of changes) {
        const quorum = descriptor([ours, other, respell(key, change)])
        expect(() => review(quorum)).toThrow(MultisigError)
        expect(() => review(quorum)).toThrow(/Cosigners \d and 3 in that quorum hold the same/)
      }
    }
    expect(() => review(descriptor([ours, other, other]))).toThrow(/Cosigners 2 and 3/)
  })

  it('requires-a-valid-checksum', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const good = descriptor(xpubs)
    expect(() => review(good.replace(/#.*$/, ''))).toThrow(MultisigError)
    expect(() => review(good.replace(/#.*$/, '#00000000'))).toThrow(MultisigError)
  })

  // INV-MULTI-8. Quorum shapes that are legal and probably not what the user
  // thinks they agreed to.
  it('warns-about-a-threshold-of-one', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const registration = review(descriptor(xpubs, { threshold: 1 }))
    const warning = registration.warnings.find((w) => w.kind === 'threshold')
    expect(warning?.message).toContain('1-of-3')
    expect(warning?.message).toContain('without you')
  })

  it('warns-when-every-cosigner-is-required', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const registration = review(descriptor(xpubs, { threshold: 3 }))
    expect(registration.warnings.some((w) => w.message.includes('unspendable'))).toBe(true)
  })

  it('warns-when-key-order-is-significant', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const registration = review(descriptor(xpubs, { sorted: false }))
    expect(registration.sorted).toBe(false)
    const warning = registration.warnings.find((w) => w.kind === 'ordering')
    expect(warning?.message).toContain('exactly this order')
  })

  /**
   * INV-MULTI-15. This device's key with no branch after its account key.
   * Both shapes used to be accepted and then add nothing to the owned index,
   * so change to the quorum read as a payment out. `/*` is libnunchuk's
   * descriptor export, and the refusal says what Nunchuk means by it.
   */
  it('refuses-a-quorum-where-this-devices-key-names-no-branch', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const written = (suffix: string): string =>
      withChecksum(`wsh(sortedmulti(2,${xpubs.map((x) => `${x}${suffix}`).join(',')}))`)

    expect(() => review(written('/*'))).toThrow(MultisigError)
    expect(() => review(written('/*'))).toThrow(
      /Nunchuk writes wallets this way and means \/0\/\* for receiving and \/1\/\* for change/
    )
    expect(() => review(written(''))).toThrow(/quorum has one address/)
    // The branch is what matters, not the wildcard: a branch with no range is
    // still a branch the owned index can record.
    expect(review(written('/<0;1>/*')).total).toBe(3)
    expect(review(written('/0/*')).total).toBe(3)
  })

  /**
   * INV-MULTI-16. A key on one branch registers one side of the wallet, and
   * the review says what that costs. Measured before the warning existed:
   * registered as /0/* alone, index 0 of /1/* was neither change nor owned.
   */
  it('warns-when-this-devices-key-names-one-branch', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const written = (suffix: string): string =>
      withChecksum(`wsh(sortedmulti(2,${xpubs.map((x) => `${x}${suffix}`).join(',')}))`)

    const receiveOnly = review(written('/0/*')).warnings.find((w) => w.kind === 'branch')
    expect(receiveOnly?.message).toContain('names one branch, /0/*')
    expect(receiveOnly?.message).toContain('will not read as change')
    expect(review(written('/1/*')).warnings.find((w) => w.kind === 'branch')?.message).toContain(
      '/1/*'
    )
    expect(review(written('/<0;1>/*')).warnings.some((w) => w.kind === 'branch')).toBe(false)
  })

  it('warns-about-legacy-p2sh', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const registration = review(descriptor(xpubs, { kind: 'sh' }))
    expect(registration.kind).toBe('sh')
    expect(registration.warnings.some((w) => w.kind === 'script')).toBe(true)
  })

  /**
   * The multisig account is a different branch from the single-signature one.
   * Reusing the same key across both would link the two wallets on chain, and
   * BIP-48 exists to keep them apart.
   */
  it('uses-a-bip48-account-distinct-from-single-signature', () => {
    expect(multisigAccountPath(MAINNET)).toBe("m/48'/0'/0'/2'")
    expect(multisigAccountPath(SIGNET)).toBe("m/48'/1'/0'/2'")
    expect(accountXpub(OURS, MAINNET)).not.toBe(accountXpub(OURS, SIGNET))
  })

  // A quorum registered on one network is not the same wallet on another, and
  // our key is derived under a different coin type there.
  it('refuses-a-mainnet-quorum-on-signet', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    expect(() => review(descriptor(xpubs), OURS, SIGNET)).toThrow(/holds no key in that quorum/)
  })

  it('reports-each-cosigner-so-a-user-can-compare-them-aloud', () => {
    const xpubs = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const registration = review(descriptor(xpubs))

    expect(registration.cosigners).toHaveLength(3)
    for (const cosigner of registration.cosigners) {
      // Abbreviated rather than full: 111 characters of base58 on a 7 inch
      // panel gets skimmed, and a skimmed key is worse than a short one.
      expect(cosigner.xpub).toContain('...')
      expect(cosigner.xpub.length).toBeLessThan(30)
    }
    // The recorded descriptor always carries a checksum, whatever arrived.
    expect(registration.descriptor).toMatch(/#[a-z0-9]{8}$/)
  })

  it('refuses-something-that-is-not-multisig-at-all', () => {
    const single = withChecksum(`wpkh(${accountXpub(OURS)}/<0;1>/*)`)
    expect(() => review(single)).toThrow(/not a multisig one/)
  })

  // INV-MULTI-18. Every refusal is a MultisigError, a shape it does not
  // register as much as a descriptor that does not parse. The shape refusal
  // escaped as the parser's own class, which the parser fuzz test found
  // through a bare sortedmulti() that also read "not a multisig one".
  it('refuses-whatever-it-will-not-register-with-a-multisig-error', () => {
    const keys = [accountXpub(OURS), accountXpub(COSIGNER_B), accountXpub(COSIGNER_C)]
    const each = keys.map((xpub) => `${xpub}/<0;1>/*`).join(',')
    const refused: [string, RegExp][] = [
      [`sortedmulti(2,${each})`, /bare sortedmulti\(\) with nothing around it/],
      [`wpkh(${keys[0] ?? ''}/<0;1>/*)`, /not a multisig one/],
      [`wsh(pk(${keys[0] ?? ''}/<0;1>/*))`, /Expected multi\(\) or sortedmulti\(\)/],
      // A raw key that is not a point. It parsed, and review then failed in
      // address derivation with the curve library's own message.
      [
        `wsh(sortedmulti(2,${keys[0] ?? ''}/<0;1>/*,02669b8afcec803a0d323e9a27f3ea8e68e8abe5a278020a929adbec52421adbd1))`,
        /not a point on the curve/,
      ],
    ]
    for (const [body, message] of refused) {
      const run = () => review(withChecksum(body))
      expect(run, body.slice(0, 20)).toThrow(MultisigError)
      expect(run, body.slice(0, 20)).toThrow(message)
    }
  })
})
