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
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  MAINNET,
  REGTEST,
  UrDecoder,
  deriveAccountXpub,
  deriveQuorumAddresses,
  descriptorFromUr,
  mnemonicToSeed,
  parseDescriptor,
  type Network,
} from '@nullroute/core'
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

  /**
   * INV-URDESC-1. Sparrow's descriptor QR for Bitcoin Core 31.1's 2-of-3,
   * whose first key is this seed's, scanned and decoded as the scanner
   * decodes it, registers on this device with its change recognised: the
   * keys come with no branches, and the reading gives them receive and
   * change. Its regtest addresses are Core's own; the session is on mainnet,
   * where the same scripts have the addresses expected here.
   */
  it('registers-sparrows-descriptor-qr-with-its-change', async () => {
    const vectors = JSON.parse(
      readFileSync(resolve(process.cwd(), 'spec/vectors/ur-descriptor.json'), 'utf8')
    ) as { sparrow: { ur: string } }
    const core = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'spec/interop/bitcoin-core-31.1/deriveaddresses.json'),
        'utf8'
      )
    ) as { descriptor: string; result: string[][] | string[] }[]
    const decoder = new UrDecoder()
    decoder.receive(vectors.sparrow.ur)
    const descriptor = descriptorFromUr(decoder.result())

    const parsed = parseDescriptor(descriptor)
    const first = (network: Network, change: boolean): string =>
      deriveQuorumAddresses(parsed, { network, count: 1, change })[0]?.address ?? ''
    const coreMultipath = core.find(
      (entry) => entry.descriptor.includes('sortedmulti') && entry.descriptor.includes('<0;1>')
    )?.result as string[][]
    expect([first(REGTEST, false), first(REGTEST, true)]).toEqual([
      coreMultipath[0]?.[0],
      coreMultipath[1]?.[0],
    ])

    const review = (await call('multisig.review', { descriptor })) as {
      warnings: readonly { kind: string }[]
    }
    expect(review.warnings.map((warning) => warning.kind)).not.toContain('branch')
    await call('multisig.register', { descriptor })

    const { index } = buildOwnedIndex(session.requireSeed(), session.network, {
      gapLimit: 5,
      registrations: session.registrations,
    })
    const receiveZero = first(MAINNET, false)
    const changeZero = first(MAINNET, true)
    expect(receiveZero.startsWith('bc1q')).toBe(true)
    expect(index.has(receiveZero)).toBe(true)
    expect(changeLookup(index)(receiveZero)).toBeUndefined()
    expect(changeLookup(index)(changeZero)).toBe("m/48'/0'/0'/2'/1/0")
  })
})
