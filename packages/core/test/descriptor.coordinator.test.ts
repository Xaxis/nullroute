/**
 * Tests for core.descriptor.coordinator.
 *
 * These files arrive from another vendor's program, across an air gap, and the
 * user cannot reasonably audit one by eye: a Coldcard setup file has no
 * descriptor in it at all, so this module ASSEMBLES one from three prose lines.
 * Getting Format wrong turns a P2SH wallet into a P2WSH one with entirely
 * different addresses, and nothing on screen would say so.
 *
 * So the tests here are mostly about refusing: a missing header line, a policy
 * that disagrees with the cosigner count, a checksum that does not match the
 * contents. The happy paths are short because the happy paths are easy.
 */

import { describe, expect, it } from 'vitest'
import {
  CoordinatorFormatError,
  exportBundle,
  importCoordinatorFile,
  joinBranches,
} from '../src/descriptor/coordinator.js'
import { withChecksum } from '../src/descriptor/checksum.js'
import { parseDescriptor } from '../src/descriptor/parse.js'
import { deriveQuorumAddresses } from '../src/descriptor/quorum-addresses.js'
import { MAINNET } from '../src/network/networks.js'

const X1 =
  'xpub6DzhyrnFFYQ1HimDiM388xHnDiRPNdZJFBmmxge3Y1WWcHLtMJLfRuhRHqnQCPbTj3fGKTuKFLHzzwpJkp5Dtc3UtLKZKaVZe1yqMBXd6Vk'
const X2 =
  'xpub6EGx8sPr9FxPPE1rbZazhqWwpMXA3Hf5DYKtZbL7c4BSddzmQktp96UaTvecEkoCZysuaj79GMCFZYT1KKk7Ph2M3Kf5g8B82KZ8TZ9SKQR'
const X3 =
  'xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz'

function coldcard(overrides: Partial<Record<string, string>> = {}, keys = [X1, X2, X3]): string {
  const header: Record<string, string | undefined> = {
    Name: 'Family Vault',
    Policy: `2 of ${String(keys.length)}`,
    Derivation: "m/48'/0'/0'/2'",
    Format: 'P2WSH',
    ...overrides,
  }
  const lines = ['# Coldcard Multisig setup file (created on 4369050F)', '#']
  for (const [key, value] of Object.entries(header)) {
    if (value !== undefined) lines.push(`${key}: ${value}`)
  }
  lines.push('')
  const fingerprints = ['4369050F', '5C9E228D', '2E7D9D1E', '11223344']
  keys.forEach((key, i) => lines.push(`${fingerprints[i] ?? '99999999'}: ${key}`))
  return lines.join('\n')
}

describe('core.descriptor.coordinator', () => {
  // INV-COORD-1. Each format a real wallet actually emits.
  it('reads-a-coldcard-setup-file', () => {
    const result = importCoordinatorFile(coldcard())
    expect(result.format).toBe('coldcard')
    expect(result.name).toBe('Family Vault')
    // Receive and change, because the file describes a wallet rather than a
    // single branch.
    expect(result.descriptors).toHaveLength(2)
    expect(result.descriptors[0]?.change).toBe(false)
    expect(result.descriptors[1]?.change).toBe(true)
    expect(result.descriptors[0]?.descriptor).toContain('wsh(sortedmulti(2,')
    expect(result.descriptors[0]?.descriptor).toContain("[4369050f/48'/0'/0'/2']")
    expect(result.descriptors[0]?.descriptor).toMatch(/#[a-z0-9]{8}$/)
  })

  it('reads-json-from-sparrow-or-specter', () => {
    const body = `wsh(sortedmulti(2,[4369050f/48h/0h/0h/2h]${X1}/0/*,[5c9e228d/48h/0h/0h/2h]${X2}/0/*))`
    const result = importCoordinatorFile(
      JSON.stringify({ label: 'Cold Storage', descriptor: body })
    )
    expect(result.format).toBe('json')
    expect(result.name).toBe('Cold Storage')
    expect(result.descriptors).toHaveLength(1)
  })

  it('reads-a-bitcoin-core-importdescriptors-array', () => {
    const result = importCoordinatorFile(
      JSON.stringify([
        { desc: `wpkh([4369050f/84h/0h/0h]${X1}/0/*)`, internal: false, active: true },
        { desc: `wpkh([4369050f/84h/0h/0h]${X1}/1/*)`, internal: true, active: true },
      ])
    )
    expect(result.format).toBe('core-importdescriptors')
    // `internal` is the only reliable statement of which branch is which.
    expect(result.descriptors.map((d) => d.change)).toEqual([false, true])
  })

  it('reads-a-bsms-file-and-expands-both-branches', () => {
    const template = `wsh(sortedmulti(2,[4369050f/48h/0h/0h/2h]${X1}/**,[5c9e228d/48h/0h/0h/2h]${X2}/**))`
    // No first address line: what it is checked against is the test below.
    const result = importCoordinatorFile(`BSMS 1.0\n${template}\n/0/*,/1/*\n`)

    expect(result.format).toBe('bsms')
    expect(result.descriptors).toHaveLength(2)
    expect(result.descriptors[0]?.descriptor).toContain('/0/*')
    expect(result.descriptors[1]?.descriptor).toContain('/1/*')
    expect(result.descriptors[1]?.change).toBe(true)
  })

  /**
   * INV-COORD-7. BIP-129's first address is checked, and it can only refuse.
   * It used to be surfaced as a claim with "nothing here has checked it",
   * which left the one check BIP-129 gives a signer to the user's eye.
   */
  /**
   * INV-COORD-13. A BSMS file whose descriptor derivation refuses is refused
   * as a CoordinatorFormatError. Checking its first address let the parser's
   * error out for a single key, and the script builder's own message for a
   * key listed twice.
   */
  it('refuses-a-bsms-file-it-cannot-derive-from-in-its-own-error', () => {
    const files: [string, RegExp][] = [
      [`wpkh([4369050f/84h/0h/0h]${X1}/0/*)`, /not a multisig one/],
      [
        `wsh(sortedmulti(1,[4369050f/48h/0h/0h/2h]${X1}/**,[4369050f/48h/0h/0h/2h]${X1}/**))`,
        /hold the same public key/,
      ],
    ]
    for (const [template, why] of files) {
      const read = () => importCoordinatorFile(`BSMS 1.0\n${template}\n/0/*,/1/*\nbc1qstated\n`)
      expect(read, template.slice(0, 20)).toThrow(CoordinatorFormatError)
      expect(read, template.slice(0, 20)).toThrow(why)
    }
  })

  it('refuses-a-bsms-first-address-its-descriptor-does-not-derive', () => {
    const template = `wsh(sortedmulti(2,[4369050f/48h/0h/0h/2h]${X1}/**,[5c9e228d/48h/0h/0h/2h]${X2}/**))`
    const unstated = importCoordinatorFile(`BSMS 1.0\n${template}\n/0/*,/1/*\n`)
    const first = deriveQuorumAddresses(unstated.descriptors[0]!.parsed, {
      network: MAINNET,
      count: 1,
    })[0]!.address

    const stated = importCoordinatorFile(`BSMS 1.0\n${template}\n/0/*,/1/*\n${first}\n`)
    expect(stated.firstAddress).toBe(first)
    // Not a claim any more: it has been checked.
    expect(stated.unverifiedClaims.join(' ')).not.toContain(first)

    // The first path restriction decides which address is first.
    const change = deriveQuorumAddresses(unstated.descriptors[1]!.parsed, {
      network: MAINNET,
      count: 1,
    })[0]!.address
    for (const wrong of [change, 'bc1qcoordinatorclaim']) {
      const attempt = (): unknown =>
        importCoordinatorFile(`BSMS 1.0\n${template}\n/0/*,/1/*\n${wrong}\n`)
      expect(attempt, wrong).toThrow(CoordinatorFormatError)
      expect(attempt, wrong).toThrow(`its descriptor derives ${first} from /0/*`)
    }
  })

  it('still-reads-a-bare-descriptor', () => {
    const result = importCoordinatorFile(`wpkh([4369050f/84h/0h/0h]${X1}/0/*)`)
    expect(result.format).toBe('descriptor')
    expect(result.descriptors).toHaveLength(1)
  })

  /**
   * INV-COORD-1. Sparrow's Export > Output Descriptor, laid out as
   * Descriptor.exportWallet writes it at Sparrow commit d61b2a6, around the
   * three descriptors Sparrow's own DescriptorTest.testExport asserts for that
   * wallet. RECONSTRUCTED from Sparrow's source rather than captured, because
   * Sparrow's test resources hold no such file; spec/interop/ holds only real
   * ones. The leading `#` heading sent this to the Coldcard reader, which
   * refused it for naming no cosigners.
   */
  it('reads-sparrows-commented-descriptor-export', () => {
    const key =
      '[a262308d/84h/0h/0h]xpub6DM7CYgaTMdMbhTcLTUWmNUE5WLXK5hx8ZMa4sRw8qYJPqtqKYiKnwsmT8A6AijDVAUZRivdBnXdR8QE7Y9vVnqvzPL3fXCmu1WtCRLdAoz'
    const both = `wpkh(${key}/<0;1>/*)#cpx4ean7`
    const receive = `wpkh(${key}/0/*)#s5x06kda`
    const change = `wpkh(${key}/1/*)#pqrw8ra9`
    const exported = [
      '# Receive and change descriptor:',
      both,
      '',
      '',
      '# Receive descriptor:',
      receive,
      '',
      '# Change descriptor:',
      change,
      '',
    ].join('\n')

    const result = importCoordinatorFile(exported)
    expect(result.format).toBe('descriptor')
    // Sparrow's checksums, unchanged: each line was read on its own.
    expect(result.descriptors.map((entry) => entry.descriptor)).toEqual([both, receive, change])
    expect(() => importCoordinatorFile('# Receive descriptor:\n')).toThrow(/no descriptor/)
  })

  /**
   * INV-COORD-2. The Coldcard format carries no descriptor, so one is built
   * from Policy, Derivation and Format. Every one of those is required, because
   * a default would silently produce a different wallet.
   */
  it('refuses-a-coldcard-file-missing-any-header-it-builds-from', () => {
    for (const missing of ['Policy', 'Derivation', 'Format']) {
      expect(() => importCoordinatorFile(coldcard({ [missing]: undefined })), missing).toThrow(
        new RegExp(missing)
      )
    }
  })

  it('refuses-a-policy-that-disagrees-with-the-cosigner-count', () => {
    // Says three, lists two. One of them is wrong and guessing which would
    // produce a quorum nobody agreed to.
    expect(() => importCoordinatorFile(coldcard({ Policy: '2 of 3' }, [X1, X2]))).toThrow(
      /Refusing to guess/
    )
    expect(() => importCoordinatorFile(coldcard({ Policy: '4 of 3' }))).toThrow(/not satisfiable/)
    expect(() => importCoordinatorFile(coldcard({ Policy: 'two of three' }))).toThrow(
      /Cannot read the policy/
    )
  })

  it('refuses-a-script-format-it-does-not-know', () => {
    expect(() => importCoordinatorFile(coldcard({ Format: 'P2TR' }))).toThrow(
      /Unknown script format/
    )
    expect(() => importCoordinatorFile(coldcard({ Format: 'nonsense' }))).toThrow(
      /Unknown script format/
    )
  })

  /**
   * INV-COORD-5. A Derivation line governs the cosigner lines after it, so a
   * cosigner listed before any Derivation line has none, and is refused rather
   * than lent the one that comes later. The real multi-derivation file is in
   * interop.fixtures.test.ts.
   */
  it('refuses-a-cosigner-with-no-derivation-line-above-it', () => {
    const file = [
      'Name: Late Derivation',
      'Policy: 2 of 2',
      'Format: P2WSH',
      `4369050F: ${X1}`,
      "Derivation: m/48'/0'/0'/2'",
      `5C9E228D: ${X2}`,
    ].join('\n')
    expect(() => importCoordinatorFile(file)).toThrow(/missing Derivation/)

    // With the line moved above both, the same file assembles.
    const fixed = file
      .replace("Derivation: m/48'/0'/0'/2'\n", '')
      .replace('Format: P2WSH', "Format: P2WSH\nDerivation: m/48'/0'/0'/2'")
    expect(importCoordinatorFile(fixed).descriptors[0]?.descriptor).toContain(
      "[4369050f/48'/0'/0'/2']"
    )
  })

  it('builds-the-script-wrapper-the-format-line-names', () => {
    expect(importCoordinatorFile(coldcard({ Format: 'P2WSH' })).descriptors[0]?.descriptor).toMatch(
      /^wsh\(/
    )
    expect(
      importCoordinatorFile(coldcard({ Format: 'P2SH-P2WSH' })).descriptors[0]?.descriptor
    ).toMatch(/^sh\(wsh\(/)
    expect(importCoordinatorFile(coldcard({ Format: 'P2SH' })).descriptors[0]?.descriptor).toMatch(
      /^sh\(sortedmulti/
    )
  })

  /**
   * INV-COORD-3. A checksum that is present and wrong means the file was
   * altered after its exporter wrote it, which is worth stopping on rather
   * than silently recomputing.
   */
  it('refuses-a-descriptor-whose-checksum-does-not-match', () => {
    const good = importCoordinatorFile(`wpkh([4369050f/84h/0h/0h]${X1}/0/*)`).descriptors[0]
      ?.descriptor
    if (good === undefined) throw new Error('no descriptor')

    const tampered = `${good.slice(0, good.indexOf('#'))}#00000000`
    expect(() => importCoordinatorFile(tampered)).toThrow(/altered since it was written/)

    // And the untampered one round-trips.
    expect(importCoordinatorFile(good).descriptors[0]?.descriptor).toBe(good)
  })

  // Every path ends at the same strict parser, so a format reader cannot
  // smuggle through something the descriptor parser would reject.
  it('re-parses-everything-with-the-strict-parser', () => {
    expect(() => importCoordinatorFile('{"descriptor":"wsh(frobnicate(2))"}')).toThrow(
      CoordinatorFormatError
    )
    expect(() => importCoordinatorFile('{"name":"no descriptor here"}')).toThrow(
      /holds no output descriptor/
    )
    expect(() => importCoordinatorFile('not json {')).toThrow(CoordinatorFormatError)
    expect(() => importCoordinatorFile('')).toThrow(/empty/)
    expect(() => importCoordinatorFile('x'.repeat(200_000))).toThrow(/far larger/)
  })

  it('refuses-a-bsms-version-it-does-not-read', () => {
    expect(() => importCoordinatorFile('BSMS 2.0\nwsh(...)\n/0/*\n')).toThrow(/BSMS 1\.0/)
  })

  /**
   * INV-COORD-4. What a file says about itself is a hint, never evidence.
   * Its paths line and a Coldcard file's policy and format lines are surfaced
   * and decide nothing.
   */
  it('surfaces-what-it-did-not-verify', () => {
    const template = `wsh(sortedmulti(2,[4369050f/48h/0h/0h/2h]${X1}/**,[5c9e228d/48h/0h/0h/2h]${X2}/**))`
    const bsms = importCoordinatorFile(`BSMS 1.0\n${template}\n/0/*,/1/*\n`)
    expect(bsms.unverifiedClaims).toEqual(['Paths line says /0/*,/1/*.'])
    expect(bsms.firstAddress).toBeUndefined()

    const cc = importCoordinatorFile(coldcard())
    expect(cc.unverifiedClaims.join(' ')).toContain('Policy line says 2 of 3')
    expect(cc.unverifiedClaims.join(' ')).toContain('Format line says P2WSH')
  })

  it('exports-a-bundle-a-coordinator-can-read', () => {
    const descriptor = importCoordinatorFile(coldcard()).descriptors[0]?.descriptor
    if (descriptor === undefined) throw new Error('no descriptor')

    const bundle = exportBundle({
      name: 'Family Vault',
      network: 'mainnet',
      descriptors: [{ descriptor, change: false }],
      ourKey: { fingerprint: '4369050f', path: "m/48'/0'/0'/2'", xpub: X1 },
    })
    const parsed: unknown = JSON.parse(bundle)
    const record = parsed as Record<string, unknown>

    expect(record['format']).toBe('nullroute-descriptor-bundle')
    // The shape Bitcoin Core's importdescriptors takes, so it can be fed
    // straight in rather than transcribed.
    const descriptors = record['descriptors'] as { desc: string; internal: boolean }[]
    expect(descriptors[0]?.desc).toBe(descriptor)
    expect(descriptors[0]?.internal).toBe(false)

    const cosigner = record['cosigner'] as Record<string, string>
    expect(cosigner['key_expression']).toBe(`[4369050f/48'/0'/0'/2']${X1}`)

    // And what we wrote is something we would read back.
    expect(importCoordinatorFile(bundle).descriptors[0]?.descriptor).toBe(descriptor)
  })

  it('produces-descriptors-that-parse-under-our-own-rules', () => {
    for (const file of [coldcard(), `wpkh([4369050f/84h/0h/0h]${X1}/0/*)`]) {
      for (const entry of importCoordinatorFile(file).descriptors) {
        expect(() => parseDescriptor(entry.descriptor)).not.toThrow()
      }
    }
  })
})

/**
 * Caravan's wallet configuration: keys and a policy, no descriptor, so it is
 * assembled like a Coldcard file (INV-COORD-8). The real export Sparrow keeps
 * is read in interop.fixtures.test.ts; these build the cases it does not have.
 */
describe('core.descriptor.coordinator caravan', () => {
  // Two cosigners of cc-multisig-export-2.txt in spec/interop/sparrow.
  const T1 =
    'tpubDF2rnouQaaYrUEy2JM1YD3RFzew4onawGM4X2Re67gguTf5CbHonBRiFGe3Xjz7DK88dxBFGf2i7K1hef3PM4cFKyUjcbJXddaY9F5tJBoP'
  const T2 =
    'tpubDFcrvj5n7gyatVbr8dHCUfHT4CGvL8hREBjtxc4ge7HZgqNuPhFimPRtVg6fRRwfXiQthV9EBjNbwbpgV2VoQeL1ZNXoAWXxP2L9vMtRjax'
  const body = (descriptor: string): string => descriptor.split('#')[0] ?? descriptor

  const ATTIC = {
    name: 'Attic',
    bip32Path: "m/48'/0'/0'/2'",
    xpub: X1,
    xfp: '4369050F',
    method: 'coldcard',
  }
  const OFFICE = {
    name: 'Office',
    bip32Path: "m/48'/0'/0'/2'",
    xpub: X2,
    xfp: '5c9e228d',
    method: 'trezor',
  }
  const BANK = {
    name: 'Bank',
    bip32Path: "m/48'/0'/0'/2'",
    xpub: X3,
    xfp: '2e7d9d1e',
    method: 'ledger',
  }
  const KEYS = [ATTIC, OFFICE, BANK]

  /** The shape getWalletDetailsText writes, with any field replaced or removed. */
  function caravan(over: Record<string, unknown> = {}, keys: readonly object[] = KEYS): string {
    const fields: Record<string, unknown> = {
      name: 'Family Vault',
      uuid: '',
      addressType: 'P2WSH',
      network: 'mainnet',
      client: { type: 'public', provider: 'mempool' },
      quorum: { requiredSigners: 2, totalSigners: keys.length },
      extendedPublicKeys: keys,
      startingAddressIndex: 0,
      ledgerPolicyHmacs: [],
      ...over,
    }
    // A field given as undefined is left out, as a writer that never had it would.
    const file = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined)
    )
    return JSON.stringify(file, null, 2)
  }

  const descriptorOf = (file: string, i = 0): string => {
    const entry = importCoordinatorFile(file).descriptors[i]
    if (entry === undefined) throw new Error('no descriptor')
    return entry.descriptor
  }

  it('reads-a-caravan-wallet-configuration', () => {
    const result = importCoordinatorFile(caravan())
    expect(result.format).toBe('caravan')
    expect(result.name).toBe('Family Vault')
    expect(result.descriptors.map((entry) => entry.change)).toEqual([false, true])
    expect(body(result.descriptors[0]!.descriptor)).toBe(
      `wsh(sortedmulti(2,[4369050f/48'/0'/0'/2']${X1}/0/*,[5c9e228d/48'/0'/0'/2']${X2}/0/*,` +
        `[2e7d9d1e/48'/0'/0'/2']${X3}/0/*))`
    )
    expect(body(result.descriptors[1]!.descriptor)).toContain(`${X3}/1/*))`)
    expect(result.unverifiedClaims).toEqual([
      'Quorum says 2 of 3.',
      'Address type says P2WSH.',
      'Network says mainnet.',
    ])

    // The three types Caravan builds, and Sparrow's spelling of the nested one.
    expect(descriptorOf(caravan({ addressType: 'P2SH-P2WSH' }))).toMatch(
      /^sh\(wsh\(sortedmulti\(2,/
    )
    expect(descriptorOf(caravan({ addressType: 'P2SH_P2WSH' }))).toBe(
      descriptorOf(caravan({ addressType: 'P2SH-P2WSH' }))
    )
    expect(descriptorOf(caravan({ addressType: 'P2SH' }))).toMatch(/^sh\(sortedmulti\(2,/)

    // A test network takes test network keys, and says which one it is.
    const testnet = importCoordinatorFile(
      caravan({ network: 'testnet' }, [
        { ...ATTIC, bip32Path: "m/48'/1'/0'/2'", xpub: T1 },
        { ...OFFICE, bip32Path: "m/48'/1'/0'/2'", xpub: T2 },
      ])
    )
    expect(body(testnet.descriptors[0]!.descriptor)).toBe(
      `wsh(sortedmulti(2,[4369050f/48'/1'/0'/2']${T1}/0/*,[5c9e228d/48'/1'/0'/2']${T2}/0/*))`
    )
    expect(testnet.unverifiedClaims).toContain('Network says testnet.')
  })

  it('refuses-a-caravan-file-it-cannot-assemble-exactly', () => {
    const refused: [string, RegExp][] = [
      [caravan({ addressType: 'P2TR' }), /address type "P2TR"/],
      [caravan({ addressType: 'p2wsh' }), /address type "p2wsh"/],
      [caravan({ addressType: undefined }), /address type undefined/],
      [caravan({ network: 'testnet4' }), /network "testnet4"/],
      [caravan({ network: undefined }), /network undefined/],
      [caravan({ quorum: undefined }), /missing quorum.requiredSigners/],
      [caravan({ quorum: { requiredSigners: 2 } }), /missing quorum.requiredSigners/],
      [caravan({ quorum: { requiredSigners: '2', totalSigners: 3 } }), /missing quorum/],
      [caravan({ quorum: { requiredSigners: 2, totalSigners: 4 } }), /Refusing to guess/],
      [caravan({ quorum: { requiredSigners: 0, totalSigners: 3 } }), /not satisfiable/],
      [caravan({ quorum: { requiredSigners: 4, totalSigners: 3 } }), /not satisfiable/],
      [caravan({ network: 'testnet' }), /says testnet and its key 1 is xpub/],
      [
        caravan({ quorum: { requiredSigners: 1, totalSigners: 1 } }, [{ ...ATTIC, xpub: T1 }]),
        /says mainnet and its key 1 is tpub/,
      ],
      [caravan({}, [{ ...ATTIC, xfp: 'zz' }, OFFICE, BANK]), /fingerprint "zz" of "Attic"/],
      [caravan({}, [{ ...ATTIC, bip32Path: "m/48'/0x" }, OFFICE, BANK]), /derivation path/],
      [caravan({}, [{ ...ATTIC, xpub: undefined }, OFFICE, BANK]), /key 1 has no xpub/],
      [caravan({ startingAddressIndex: -1 }), /starting address index -1/],
      [caravan({ startingAddressIndex: '0' }), /starting address index "0"/],
    ]
    for (const [file, message] of refused) {
      expect(() => importCoordinatorFile(file), String(message)).toThrow(message)
      expect(() => importCoordinatorFile(file), String(message)).toThrow(CoordinatorFormatError)
    }
  })

  /**
   * INV-COORD-8. Caravan writes a placeholder for an origin it does not know,
   * and Sparrow replaces it with a default path. Here the key is read with no
   * origin at all, and the addresses are the ones the same keys derive with
   * their origins written out, because an origin changes no address.
   */
  it('reads-a-caravan-key-of-unknown-origin-without-one', () => {
    const known = importCoordinatorFile(caravan())
    for (const unknown of [
      { bip32Path: 'Unknown (make sure you have written this down previously!)', xfp: '' },
      { xfp: 'unknown' },
      { xfp: '00000000' },
      { bip32Path: undefined, xfp: undefined },
    ]) {
      const file = caravan({}, [ATTIC, { ...OFFICE, ...unknown }, BANK])
      const result = importCoordinatorFile(file)
      const label = JSON.stringify(unknown)
      expect(result.descriptors[0]!.descriptor, label).toContain(`,${X2}/0/*,`)
      expect(result.unverifiedClaims, label).toContain(
        'The file records no origin for "Office", so it is read without one.'
      )
      for (const change of [false, true]) {
        const addresses = (imported: typeof result) =>
          deriveQuorumAddresses(imported.descriptors[change ? 1 : 0]!.parsed, {
            network: MAINNET,
            count: 3,
            change,
          }).map((entry) => entry.address)
        expect(addresses(result), label).toEqual(addresses(known))
      }
    }

    // Where Caravan starts is said, and changes nothing.
    const started = importCoordinatorFile(caravan({ startingAddressIndex: 20 }))
    expect(started.descriptors[0]!.descriptor).toBe(known.descriptors[0]!.descriptor)
    expect(started.unverifiedClaims).toContain(
      "Starting address index says 20: Caravan ignores this wallet's addresses below it."
    )
  })
})

/**
 * Specter DIY's wallet command and descriptor lines that name their branch
 * (INV-COORD-9). The real files Sparrow keeps are read in
 * interop.fixtures.test.ts; these build the cases they do not have.
 */
describe('core.descriptor.coordinator specter diy and branch labels', () => {
  const ORIGIN = '/48h/0h/0h/2h]'
  const COSIGNERS = [
    `[4369050f${ORIGIN}${X1}`,
    `[5c9e228d${ORIGIN}${X2}`,
    `[2e7d9d1e${ORIGIN}${X3}`,
  ]
  const body = (descriptor: string): string => descriptor.split('#')[0] ?? descriptor
  const quorum = (suffix: (i: number) => string): string =>
    `wsh(sortedmulti(2,${COSIGNERS.map((key, i) => key + suffix(i)).join(',')}))`

  it('reads-a-specter-diy-wallet-command', () => {
    const result = importCoordinatorFile(`addwallet Family & Friends&${quorum(() => '')}\n`)
    expect(result.format).toBe('specter-diy')
    expect(result.name).toBe('Family & Friends')
    expect(result.descriptors.map((entry) => entry.change)).toEqual([false, true])
    expect(body(result.descriptors[0]!.descriptor)).toBe(quorum(() => '/0/*'))
    expect(body(result.descriptors[1]!.descriptor)).toBe(quorum(() => '/1/*'))
    expect(result.unverifiedClaims).toEqual([
      'No key names a branch, so receive is read on /0/* and change on /1/*, as Specter DIY ' +
        'and Sparrow read it.',
    ])

    // The same wallet written out with its branches derives the same addresses.
    const explicit = importCoordinatorFile(`${quorum(() => '/0/*')}\n${quorum(() => '/1/*')}`)
    for (const [i, change] of [false, true].entries()) {
      const addresses = (entry: { parsed: Parameters<typeof deriveQuorumAddresses>[0] }) =>
        deriveQuorumAddresses(entry.parsed, { network: MAINNET, count: 3, change }).map(
          (derived) => derived.address
        )
      expect(addresses(result.descriptors[i]!)).toEqual(addresses(explicit.descriptors[i]!))
    }

    // Every script kind that holds keys, each key given the branch wherever it
    // sits: a taproot internal key and its leaves, multi_a, nested wrappers.
    for (const shape of [
      (k: readonly string[]) => `tr(${k[0]!},{pk(${k[1]!}),pk(${k[2]!})})`,
      (k: readonly string[]) => `tr(${k[0]!},multi_a(2,${k[1]!},${k[2]!}))`,
      (k: readonly string[]) => `sh(wsh(multi(2,${k.join(',')})))`,
      (k: readonly string[]) => `sh(multi(2,${k.join(',')}))`,
      (k: readonly string[]) => `pkh(${k[0]!})`,
    ]) {
      const read = importCoordinatorFile(`addwallet Vault&${shape(COSIGNERS)}`)
      for (const [i, branch] of ['/0/*', '/1/*'].entries()) {
        expect(body(read.descriptors[i]!.descriptor)).toBe(
          shape(COSIGNERS.map((key) => key + branch))
        )
      }
    }

    // One key, and no name at all.
    const single = importCoordinatorFile(`addwallet wpkh([4369050f/84h/0h/0h]${X1})`)
    expect(single.name).toBeUndefined()
    expect(single.descriptors.map((entry) => body(entry.descriptor))).toEqual([
      `wpkh([4369050f/84h/0h/0h]${X1}/0/*)`,
      `wpkh([4369050f/84h/0h/0h]${X1}/1/*)`,
    ])

    // A key with any suffix means the descriptor says what it derives, and it
    // is read as written: one descriptor, no branch claimed, nothing added.
    for (const suffix of [() => '/0/*', () => '/<0;1>/*']) {
      const written = importCoordinatorFile(`addwallet Vault&${quorum(suffix)}`)
      expect(written.descriptors.map((entry) => body(entry.descriptor))).toEqual([quorum(suffix)])
      expect(written.descriptors[0]!.change).toBeUndefined()
      expect(written.unverifiedClaims).toEqual([])
    }

    // A checksum Specter DIY would discard is held to its word here.
    const checked = importCoordinatorFile(`addwallet Vault&${withChecksum(quorum(() => ''))}`)
    expect(body(checked.descriptors[0]!.descriptor)).toBe(quorum(() => '/0/*'))
    const flipped = withChecksum(quorum(() => '')).replace(/.$/, (c) => (c === 'q' ? 'p' : 'q'))
    expect(() => importCoordinatorFile(`addwallet Vault&${flipped}`)).toThrow(
      /altered since it was written/
    )

    // The descriptor is what follows the last `&`, so text after it is no name.
    for (const file of [
      'addwallet Vault&',
      `addwallet Vault&${quorum(() => '')}&backup`,
      `addwallet Vault&${quorum(() => '')} trailing`,
    ]) {
      expect(() => importCoordinatorFile(file), file).toThrow(CoordinatorFormatError)
    }
  })

  it('reads-a-descriptor-behind-a-branch-label', () => {
    const receive = withChecksum(`wpkh([4369050f/84h/0h/0h]${X1}/0/*)`)
    const change = withChecksum(`wpkh([4369050f/84h/0h/0h]${X1}/1/*)`)
    const plain = importCoordinatorFile(`${receive}\n${change}`)
    expect(plain.descriptors.map((entry) => entry.change)).toEqual([undefined, undefined])

    for (const [first, second] of [
      ['Receive:', 'Change:'],
      ['External: ', 'Internal: '],
      ['receive :', 'CHANGE:'],
    ] as const) {
      const labelled = importCoordinatorFile(`${first}${receive}\n\n${second}${change}\n`)
      expect(labelled.format, first).toBe('descriptor')
      expect(
        labelled.descriptors.map((entry) => entry.change),
        first
      ).toEqual([false, true])
      expect(
        labelled.descriptors.map((entry) => entry.descriptor),
        first
      ).toEqual(plain.descriptors.map((entry) => entry.descriptor))
    }

    // A word this device does not know is not removed, and the line is refused.
    for (const word of ['Savings:', 'Receive descriptor:', 'Account 1:']) {
      expect(() => importCoordinatorFile(`${word} ${receive}`), word).toThrow(
        CoordinatorFormatError
      )
    }
  })
})

/**
 * Nunchuk's BSMS export, INV-COORD-10.
 *
 * Laid out as libnunchuk's GetDescriptorRecord writes it at nunchuk-io/libnunchuk
 * da183914 (src/utils/bsms.hpp): the version line, the descriptor with each key
 * as its BIP-48 account key followed by `/*` and a checksum (DescriptorPath::ANY,
 * src/descriptor.cpp), "No path restrictions", and the address at index 0 of
 * `/0/*`, with no newline after it. Reconstructed from that source, not
 * captured from the app. The keys are the first three test mnemonics at
 * m/48'/0'/0'/2', from embit; the checksum and all three addresses are from
 * Bitcoin Core 31.1 (getdescriptorinfo, deriveaddresses), so nothing here was
 * computed by the code under test.
 */
describe('core.descriptor.coordinator nunchuk', () => {
  const ACCOUNT_KEYS = [
    "[73c5da0a/48'/0'/0'/2']xpub6DkFAXWQ2dHxq2vatrt9qyA3bXYU4ToWQwCHbf5XB2mSTexcHZCeKS1VZYcPoBd5X8yVcbXFHJR9R8UCVpt82VX1VhR28mCyxUFL4r6KFrf",
    "[b8688df1/48'/0'/0'/2']xpub6FQya7zGhR92kacYsNnjreouvnHJMpXYsUXnW6NJJAJRCKsa26TzDy4LdnGhEurr3d6y1J8PJ7EEMKQp74XTqYvmGJNogYXSKDszYHtF8mX",
    "[28645006/48'/0'/0'/2']xpub6DnEBNkSJKBYQmsbhS1sP9cNdtU5c9PLFGCjTJmxicxc13WB8zNNGQazabQpyFAGW5bV9tMko4uBxDxjUKL6dSAcx1tEbgEHtgSqyRsekh6",
  ]
  const DESCRIPTOR = `wsh(sortedmulti(2,${ACCOUNT_KEYS.map((key) => `${key}/*`).join(',')}))#v6qwuyyp`
  /** Core: index 0 of /0/*, which is what Nunchuk states. */
  const RECEIVE_0 = 'bc1qm43n7nnev58aj3nrznz2xscgv98t7gxycq5pmp20a5vzfp5t0q2s7r6twa'
  /** Core: index 0 of /1/*. */
  const CHANGE_0 = 'bc1qy0qa9lx04k0lk9lrv4542ndehul9spkcafdtcpdv38qx6ft5km2ssnce5d'
  /** Core: index 0 of the descriptor as written, which derives from the account key. */
  const LITERAL_0 = 'bc1qemrd3rrypryxtymatwlf9wkpd6fvpadgyq5fw0v66se84zkatlwqeu9kgd'

  const record = (address: string): string =>
    `BSMS 1.0\n${DESCRIPTOR}\nNo path restrictions\n${address}`
  const first = (descriptor: { parsed: Parameters<typeof deriveQuorumAddresses>[0] }): string =>
    deriveQuorumAddresses(descriptor.parsed, { network: MAINNET, count: 1 })[0]?.address ?? ''

  it('reads-nunchuks-bsms-export-as-the-wallet-its-first-address-names', () => {
    const result = importCoordinatorFile(record(RECEIVE_0))

    expect(result.firstAddress).toBe(RECEIVE_0)
    expect(result.descriptors.map((d) => d.change)).toEqual([false, true])
    expect(result.descriptors.map(first)).toEqual([RECEIVE_0, CHANGE_0])
    // Every key, not only the first, moved onto its branch.
    expect(result.descriptors[0]?.descriptor.split('/0/*')).toHaveLength(4)
    expect(result.descriptors[1]?.descriptor.split('/1/*')).toHaveLength(4)
    expect(result.unverifiedClaims.join(' ')).toContain('as Nunchuk writes it')
  })

  it('reads-the-same-descriptor-as-written-when-its-address-is-the-written-one', () => {
    const result = importCoordinatorFile(record(LITERAL_0))

    expect(result.descriptors).toHaveLength(1)
    expect(result.descriptors.map(first)).toEqual([LITERAL_0])
    expect(result.unverifiedClaims.join(' ')).not.toContain('Nunchuk')
  })

  it('refuses-a-bare-wildcard-file-whose-address-neither-reading-derives', () => {
    for (const wrong of [CHANGE_0, 'bc1qcoordinatorclaim']) {
      const attempt = (): unknown => importCoordinatorFile(record(wrong))
      expect(attempt, wrong).toThrow(CoordinatorFormatError)
      expect(attempt, wrong).toThrow(
        `its descriptor derives ${LITERAL_0} from the descriptor as written`
      )
    }
  })

  it('takes-nunchuks-reading-only-when-every-key-is-a-bare-wildcard', () => {
    // One key with its branch written out: not Nunchuk's shape, so the
    // coordinator's /0/0 address cannot rescue it.
    const mixed = `wsh(sortedmulti(2,${ACCOUNT_KEYS[0] ?? ''}/0/*,${ACCOUNT_KEYS.slice(1)
      .map((key) => `${key}/*`)
      .join(',')}))`
    expect(() =>
      importCoordinatorFile(`BSMS 1.0\n${withChecksum(mixed)}\nNo path restrictions\n${RECEIVE_0}`)
    ).toThrow(/from the descriptor as written/)
  })
})

/**
 * INV-COORD-11. What joinBranches leaves alone. A join is only offered when
 * the file itself says, or the universal 0 and 1 convention says, which line
 * receives and which takes change, and when nothing but the branch differs.
 */
describe('core.descriptor.coordinator joinBranches', () => {
  const A = `[4369050f/48h/0h/0h/2h]${X1}`
  const B = `[5c9e228d/48h/0h/0h/2h]${X2}`
  const C = `[2e7d9d1e/48h/0h/0h/2h]${X3}`
  const lines = (...bodies: string[]): string => bodies.map((body) => withChecksum(body)).join('\n')
  const quorum = (a: string, b: string): string => `wsh(sortedmulti(2,${A}${a},${B}${b}))`

  it('joins-a-labelled-pair-on-whatever-branches-it-names', () => {
    const joined = joinBranches(
      importCoordinatorFile(
        `Receive: ${withChecksum(quorum('/2/*', '/2/*'))}\nChange: ${withChecksum(quorum('/3/*', '/3/*'))}`
      )
    )
    expect(joined.joined).toBe(true)
    expect(joined.descriptors[0]?.descriptor).toContain(`${X1}/<2;3>/*`)
    expect(joined.descriptors[0]?.descriptor).toContain(`${X2}/<2;3>/*`)
  })

  it('leaves-a-pair-it-cannot-show-is-one-wallet', () => {
    const cases: Record<string, string> = {
      'change first, unlabelled': lines(quorum('/1/*', '/1/*'), quorum('/0/*', '/0/*')),
      'unlabelled branches other than 0 and 1': lines(
        quorum('/2/*', '/2/*'),
        quorum('/3/*', '/3/*')
      ),
      'labelled change first': `Change: ${withChecksum(quorum('/1/*', '/1/*'))}\nReceive: ${withChecksum(quorum('/0/*', '/0/*'))}`,
      'a different key on each line': lines(
        quorum('/0/*', '/0/*'),
        `wsh(sortedmulti(2,${A}/1/*,${C}/1/*))`
      ),
      'keys on different branches within a line': lines(
        quorum('/0/*', '/2/*'),
        quorum('/1/*', '/3/*')
      ),
      'three lines': lines(quorum('/0/*', '/0/*'), quorum('/1/*', '/1/*'), quorum('/2/*', '/2/*')),
      'one multipath line already': lines(quorum('/<0;1>/*', '/<0;1>/*')),
    }
    for (const [name, text] of Object.entries(cases)) {
      const imported = importCoordinatorFile(text)
      expect(joinBranches(imported), name).toBe(imported)
    }
  })

  it('joins-nunchuks-bsms-export-once-read', () => {
    const keys = [
      "[73c5da0a/48'/0'/0'/2']xpub6DkFAXWQ2dHxq2vatrt9qyA3bXYU4ToWQwCHbf5XB2mSTexcHZCeKS1VZYcPoBd5X8yVcbXFHJR9R8UCVpt82VX1VhR28mCyxUFL4r6KFrf",
      "[b8688df1/48'/0'/0'/2']xpub6FQya7zGhR92kacYsNnjreouvnHJMpXYsUXnW6NJJAJRCKsa26TzDy4LdnGhEurr3d6y1J8PJ7EEMKQp74XTqYvmGJNogYXSKDszYHtF8mX",
      "[28645006/48'/0'/0'/2']xpub6DnEBNkSJKBYQmsbhS1sP9cNdtU5c9PLFGCjTJmxicxc13WB8zNNGQazabQpyFAGW5bV9tMko4uBxDxjUKL6dSAcx1tEbgEHtgSqyRsekh6",
    ]
    const joined = joinBranches(
      importCoordinatorFile(
        `BSMS 1.0\nwsh(sortedmulti(2,${keys.map((key) => `${key}/*`).join(',')}))#v6qwuyyp\n` +
          'No path restrictions\nbc1qm43n7nnev58aj3nrznz2xscgv98t7gxycq5pmp20a5vzfp5t0q2s7r6twa'
      )
    )
    const one = joined.descriptors[0]!
    // Core 31.1's index 0 on /0/* and on /1/*, from the Nunchuk tests above.
    expect(deriveQuorumAddresses(one.parsed, { network: MAINNET, count: 1 })[0]?.address).toBe(
      'bc1qm43n7nnev58aj3nrznz2xscgv98t7gxycq5pmp20a5vzfp5t0q2s7r6twa'
    )
    expect(
      deriveQuorumAddresses(one.parsed, { network: MAINNET, count: 1, change: true })[0]?.address
    ).toBe('bc1qy0qa9lx04k0lk9lrv4542ndehul9spkcafdtcpdv38qx6ft5km2ssnce5d')
  })
})
