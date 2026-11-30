/**
 * Tests for building a quorum on the device from the keys the devices show.
 *
 * Core's tests give assembleQuorum keys already written `/<0;1>/*`. None of
 * them used the form multisig.ourKey exports, `[fingerprint/path]xpub` with
 * nothing after it, which is what the assemble screen puts in slot one and
 * what every other device shows to be scanned. Three of those built a quorum
 * of one address, and review refuses it (INV-MULTI-15), so this asks the whole
 * path, as the screens do, from the export to change being recognised.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deriveAccountXpub, mnemonicToSeed } from '@nullroute/core'
import { createHandler } from '../src/handler.js'
import { Session } from '../src/session.js'
import type { BootAttestation } from '../src/boot/attestation.js'
import { multisigAccountPath } from '../src/multisig.js'
import { buildOwnedIndex, changeLookup } from '../src/psbt.js'

const OURS =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const OTHERS = [
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
]
const attestation = { passed: true, version: 'test' } as unknown as BootAttestation

let session: Session
let call: (method: string, params?: Record<string, unknown>) => Promise<unknown>

beforeEach(async () => {
  session = new Session()
  const handler = createHandler({ attestation, session })
  call = (method, params = {}) => handler({ id: '1', method, params })
  await call('wallet.import', { mnemonic: OURS, passphrase: '' })
})

afterEach(() => {
  session.lock()
})

/** What another device's multisig.ourKey answers, written the way it writes it. */
function exportedKey(mnemonic: string): string {
  using seed = mnemonicToSeed(mnemonic, '')
  const network = session.network
  const account = deriveAccountXpub(seed, network, multisigAccountPath(network))
  return `[${account.masterFingerprint}/${account.path.replace(/^m\//, '')}]${account.xpub}`
}

describe('multisig.assemble from exported keys', () => {
  /**
   * INV-ASM-4. The addresses are Bitcoin Core 31.1's, from `deriveaddresses`
   * on the same three keys as `wsh(sortedmulti(2,.../0/*,...))` and `/1/*`,
   * so the quorum built here is the wallet Core sees, receive and change.
   */
  it('builds-a-quorum-from-the-keys-the-devices-export-that-registers-with-its-change', async () => {
    const receiveZero = 'bc1qm43n7nnev58aj3nrznz2xscgv98t7gxycq5pmp20a5vzfp5t0q2s7r6twa'
    const changeZero = 'bc1qy0qa9lx04k0lk9lrv4542ndehul9spkcafdtcpdv38qx6ft5km2ssnce5d'

    const ours = (await call('multisig.ourKey')) as { keyExpression: string }
    expect(ours.keyExpression).toBe(exportedKey(OURS))
    const built = (await call('multisig.assemble', {
      threshold: 2,
      keys: [ours.keyExpression, ...OTHERS.map(exportedKey)],
    })) as { descriptor: string; branchesAdded: boolean }
    expect(built.branchesAdded).toBe(true)

    const review = (await call('multisig.review', { descriptor: built.descriptor })) as {
      warnings: readonly { kind: string }[]
    }
    expect(review.warnings.map((warning) => warning.kind)).not.toContain('branch')
    await call('multisig.register', { descriptor: built.descriptor })

    const { index } = buildOwnedIndex(session.requireSeed(), session.network, {
      gapLimit: 5,
      registrations: session.registrations,
    })
    expect(index.has(receiveZero)).toBe(true)
    expect(changeLookup(index)(receiveZero)).toBeUndefined()
    expect(changeLookup(index)(changeZero)).toBe("m/48'/0'/0'/2'/1/0")
  })
})
