/**
 * Tests for the BIP-129 first address on the way to the screen.
 *
 * Core checks it (INV-COORD-7). These assert the daemon hands the checked
 * address to the screen and lets a refusal through as a refusal, because the
 * screen shows `firstAddress` as this device's own and would be showing a
 * stranger's if the daemon passed the file's line along instead.
 */

import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHandler } from '../src/handler.js'
import { Session } from '../src/session.js'
import type { BootAttestation } from '../src/boot/attestation.js'
import { buildOwnedIndex, changeLookup } from '../src/psbt.js'

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const attestation = { passed: true, version: 'test' } as unknown as BootAttestation

const bsms = (name: string): string =>
  readFileSync(new URL(`../../../spec/interop/sparrow/bsms/${name}`, import.meta.url), 'utf8')

let session: Session
let call: (method: string, params?: Record<string, unknown>) => Promise<unknown>

beforeEach(async () => {
  session = new Session()
  const handler = createHandler({ attestation, session })
  call = (method, params = {}) => handler({ id: '1', method, params })
  await call('wallet.import', { mnemonic: MNEMONIC, passphrase: '' })
})

afterEach(() => {
  session.lock()
})

describe('multisig.importFile and the BIP-129 first address', () => {
  /** INV-COORD-7. The address BIP-129 publishes for its own test vector. */
  it('returns-the-first-address-core-checked', async () => {
    const imported = (await call('multisig.importFile', {
      contents: bsms('multisig-2.bsms'),
    })) as { firstAddress: string | null; unverifiedClaims: readonly string[] }
    expect(imported.firstAddress).toBe(
      'bc1qrgc6p3kylfztu06ysl752gwwuekhvtfh9vr7zg43jvu60mutamcsv948ej'
    )
    expect(imported.unverifiedClaims.join(' ')).not.toContain('bc1q')

    const unstated = (await call('multisig.importFile', {
      contents: bsms('multisig-14.bsms'),
    })) as { firstAddress: string | null }
    expect(unstated.firstAddress).toBeNull()
  })

  /**
   * INV-COORD-10 and INV-MULTI-15. Nunchuk's BSMS export, reconstructed from
   * libnunchuk da183914 as the core test describes, with Core 31.1's checksum
   * and first address. Its first key is this session's multisig key. It was
   * refused as altered; it is now read as the wallet Nunchuk means, and both
   * branches pass review on a device holding one of its keys.
   */
  it('reads-nunchuks-bsms-export-and-reviews-both-branches', async () => {
    const keys = [
      "[73c5da0a/48'/0'/0'/2']xpub6DkFAXWQ2dHxq2vatrt9qyA3bXYU4ToWQwCHbf5XB2mSTexcHZCeKS1VZYcPoBd5X8yVcbXFHJR9R8UCVpt82VX1VhR28mCyxUFL4r6KFrf",
      "[b8688df1/48'/0'/0'/2']xpub6FQya7zGhR92kacYsNnjreouvnHJMpXYsUXnW6NJJAJRCKsa26TzDy4LdnGhEurr3d6y1J8PJ7EEMKQp74XTqYvmGJNogYXSKDszYHtF8mX",
      "[28645006/48'/0'/0'/2']xpub6DnEBNkSJKBYQmsbhS1sP9cNdtU5c9PLFGCjTJmxicxc13WB8zNNGQazabQpyFAGW5bV9tMko4uBxDxjUKL6dSAcx1tEbgEHtgSqyRsekh6",
    ]
    const record =
      `BSMS 1.0\nwsh(sortedmulti(2,${keys.map((key) => `${key}/*`).join(',')}))#v6qwuyyp\n` +
      'No path restrictions\nbc1qm43n7nnev58aj3nrznz2xscgv98t7gxycq5pmp20a5vzfp5t0q2s7r6twa'

    const imported = (await call('multisig.importFile', { contents: record })) as {
      firstAddress: string | null
      joined: boolean
      descriptors: readonly { descriptor: string; change: boolean | null }[]
    }
    expect(imported.firstAddress).toBe(
      'bc1qm43n7nnev58aj3nrznz2xscgv98t7gxycq5pmp20a5vzfp5t0q2s7r6twa'
    )
    // Read as two branches, and offered as the one descriptor holding both
    // (INV-COORD-11).
    expect(imported.joined).toBe(true)
    expect(imported.descriptors).toHaveLength(1)
    expect(imported.descriptors[0]?.descriptor.split('/<0;1>/*')).toHaveLength(4)
    for (const entry of imported.descriptors) {
      const review = (await call('multisig.review', { descriptor: entry.descriptor })) as {
        total: number
        ourPosition: number
      }
      expect(review.total).toBe(3)
    }

    // The same keys pasted as a plain descriptor, with nothing to prove what
    // /* means, are refused with the way to the file that does.
    const plain = record.split('\n')[1] ?? ''
    await expect(call('multisig.review', { descriptor: plain })).rejects.toThrow(
      /Export a BSMS file from Nunchuk instead/
    )
  })

  /** INV-COORD-7. A file whose address is not its descriptor's never arrives. */
  it('refuses-a-file-whose-first-address-is-not-its-own', async () => {
    await expect(
      call('multisig.importFile', { contents: bsms('multisig-address-mismatch.bsms') })
    ).rejects.toThrow(/says the wallet's first address is/)
    expect(session.registrations).toEqual([])
  })

  /**
   * INV-COORD-11, end to end. A Coldcard setup file holding this session's
   * key, read, registered as offered, and then asked what the review asks:
   * is index 0 of the change branch change, and is a coin there this
   * device's to sign? The address is Bitcoin Core 31.1's, for the same three
   * keys as the Nunchuk record. Registered as the receive branch the screen
   * used to offer first, both answers were no.
   */
  it('registers-an-imported-file-whose-change-the-device-then-recognises', async () => {
    const coldcard = [
      '# Coldcard Multisig setup file',
      'Name: Nunchuk keys',
      'Policy: 2 of 3',
      "Derivation: m/48'/0'/0'/2'",
      'Format: P2WSH',
      '',
      '73C5DA0A: xpub6DkFAXWQ2dHxq2vatrt9qyA3bXYU4ToWQwCHbf5XB2mSTexcHZCeKS1VZYcPoBd5X8yVcbXFHJR9R8UCVpt82VX1VhR28mCyxUFL4r6KFrf',
      'B8688DF1: xpub6FQya7zGhR92kacYsNnjreouvnHJMpXYsUXnW6NJJAJRCKsa26TzDy4LdnGhEurr3d6y1J8PJ7EEMKQp74XTqYvmGJNogYXSKDszYHtF8mX',
      '28645006: xpub6DnEBNkSJKBYQmsbhS1sP9cNdtU5c9PLFGCjTJmxicxc13WB8zNNGQazabQpyFAGW5bV9tMko4uBxDxjUKL6dSAcx1tEbgEHtgSqyRsekh6',
    ].join('\n')
    const changeZero = 'bc1qy0qa9lx04k0lk9lrv4542ndehul9spkcafdtcpdv38qx6ft5km2ssnce5d'

    const imported = (await call('multisig.importFile', { contents: coldcard })) as {
      joined: boolean
      descriptors: readonly { descriptor: string }[]
    }
    expect(imported.joined).toBe(true)
    expect(imported.descriptors).toHaveLength(1)
    await call('multisig.register', { descriptor: imported.descriptors[0]?.descriptor })

    const { index } = buildOwnedIndex(session.requireSeed(), session.network, {
      gapLimit: 5,
      registrations: session.registrations,
    })
    expect(changeLookup(index)(changeZero)).toBe("m/48'/0'/0'/2'/1/0")
    expect(index.has(changeZero)).toBe(true)
  })
})
