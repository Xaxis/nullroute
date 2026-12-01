/**
 * Coldcard's and Passport's multisig key file, read as the key it names.
 *
 * Spec: core.descriptor.key-file
 *
 * The files are Sparrow's copies of two Coldcard exports, kept verbatim in
 * spec/interop/sparrow/ (Apache-2.0; provenance in spec/interop/README.md).
 * Sparrow's ColdcardMultisigTest.importKeystore2b asserts what the second one
 * is: 6ba6cfd0 at m/48'/1'/0'/2', key Vpub5nUnvPeh...
 *
 * What that key is in standard form comes from Coldcard itself. Coldcard keeps
 * the same two keys as its own fixtures (Coldcard/firmware
 * fab5f64a8346e9a1d71d0792e49bb0f1ca9422a8, testing/data/multisig/
 * ccxp-0F056943.json and ccxp-6BA6CFD0.json), where its exporter has added a
 * `p2wsh_desc` line writing each key as a descriptor. Those lines are quoted
 * below as the expected values. The files themselves are not copied here:
 * Coldcard's licence adds the Commons Clause to MIT, which is not an open
 * source licence, and this repository's fixtures are.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assembleQuorum } from '../src/descriptor/assemble.js'
import { KeyFileError, readCosignerKey } from '../src/descriptor/key-file.js'

const INTEROP = new URL('../../../spec/interop/sparrow/', import.meta.url)

function fixture(name: string): string {
  return readFileSync(new URL(name, INTEROP), 'utf8')
}

/** Coldcard's own `p2wsh_desc` for each key, from its fixtures at fab5f64a. */
const COLDCARD_DESC = {
  '0F056943':
    "wsh(sortedmulti(M,[0f056943/48'/1'/0'/2']tpubDF2rnouQaaYrXF4noGTv6rQYmx87cQ4GrUdhpvXkhtChwQPbdGTi8GA88NUaSrwZBwNsTkC9bFkkC8vDyGBVVAQTZ2AS6gs68RQXtXcCvkP/0/*,...))",
  '6BA6CFD0':
    "wsh(sortedmulti(M,[6ba6cfd0/48'/1'/0'/2']tpubDFcrvj5n7gyaxWQkoX69k2Zij4vthiAwvN2uhYjDrE6wktKoQaE7gKVZRiTbYdrAYH1UFPGdzdtWJc6WfR2gFMq6XpxA12gCdQmoQNU9mgm/0/*,...))",
} as const

/** And its `p2sh_p2wsh_desc` for the second, the nested key beside it. */
const COLDCARD_NESTED_DESC =
  "sh(wsh(sortedmulti(M,[6ba6cfd0/48'/1'/0'/1']tpubDFcrvj5n7gyatVbr8dHCUfHT4CGvL8hREBjtxc4ge7HZgqNuPhFimPRtVg6fRRwfXiQthV9EBjNbwbpgV2VoQeL1ZNXoAWXxP2L9vMtRjax/0/*,...)))"

/** The key expression inside a `p2wsh_desc`, without the /0/* Coldcard puts after it. */
function keyIn(desc: string): string {
  return desc.slice('wsh(sortedmulti(M,'.length, -'/0/*,...))'.length)
}

const FILES = [
  ['cc-multisig-keystore-1.json', '0F056943'],
  ['cc-multisig-keystore-2.json', '6BA6CFD0'],
] as const

/** Sparrow's second fixture as an object, to change one field at a time. */
function second(): Record<string, unknown> {
  return JSON.parse(fixture('cc-multisig-keystore-2.json')) as Record<string, unknown>
}

/**
 * The second file as Coldcard's exporter writes it now
 * (shared/multisig.py export_multisig_xpubs and chains.py
 * MS_STD_DERIVATIONS at fab5f64a): P2SH-P2WSH renamed `p2sh_p2wsh`, a
 * descriptor line after each key, the account, and paths written with h.
 */
function current(): Record<string, unknown> {
  const old = second()
  return {
    p2sh_deriv: 'm/45h',
    p2sh: old['p2sh'],
    p2sh_p2wsh_deriv: 'm/48h/1h/0h/1h',
    p2sh_p2wsh: old['p2wsh_p2sh'],
    p2sh_p2wsh_desc: COLDCARD_NESTED_DESC.replaceAll("'", 'h'),
    p2wsh_deriv: 'm/48h/1h/0h/2h',
    p2wsh: old['p2wsh'],
    p2wsh_desc: COLDCARD_DESC['6BA6CFD0'].replaceAll("'", 'h'),
    account: '0',
    xfp: '6BA6CFD0',
  }
}

function text(file: Record<string, unknown>): string {
  return JSON.stringify(file, null, 2)
}

describe('core.descriptor.key-file', () => {
  /**
   * INV-KEYFILE-1. Each file gives the key Coldcard's own descriptor line
   * writes for it, character for character, and the second gives what
   * Sparrow's test asserts.
   */
  it('reads-coldcards-key-file-as-coldcard-writes-the-key', () => {
    for (const [name, xfp] of FILES) {
      expect(readCosignerKey(fixture(name)), name).toBe(keyIn(COLDCARD_DESC[xfp]))
    }
    expect(readCosignerKey(fixture('cc-multisig-keystore-2.json'))).toMatch(
      /^\[6ba6cfd0\/48'\/1'\/0'\/2'\]tpub/
    )
  })

  /**
   * INV-KEYFILE-1. The file as Coldcard writes it now, with its own
   * descriptor lines, in either hardened spelling; and as Passport writes it
   * (passport2 v2.4.0-beta-7, wallets/multisig_json.py), Coldcard's older
   * field names with a firmware version, sent as a UR `bytes`.
   */
  it('reads-the-file-as-current-coldcard-and-passport-firmware-write-it', () => {
    const expected = keyIn(COLDCARD_DESC['6BA6CFD0'])
    expect(readCosignerKey(text(current()))).toBe(expected)

    const quoted = current()
    quoted['p2wsh_deriv'] = "m/48'/1'/0'/2'"
    quoted['p2wsh_desc'] = COLDCARD_DESC['6BA6CFD0']
    expect(readCosignerKey(text(quoted))).toBe(expected)

    const passport = { ...second(), fw_version: 'v2.4.0' }
    expect(readCosignerKey(`\n${text(passport)}\n`)).toBe(expected)
  })

  /** INV-KEYFILE-1. What comes out is what Build a quorum assembles. */
  it('gives-a-key-build-a-quorum-takes', () => {
    const built = assembleQuorum({
      threshold: 2,
      keys: FILES.map(([name]) => readCosignerKey(fixture(name))),
    })
    expect(built.keys).toEqual([
      `${keyIn(COLDCARD_DESC['0F056943'])}/<0;1>/*`,
      `${keyIn(COLDCARD_DESC['6BA6CFD0'])}/<0;1>/*`,
    ])
  })

  /** INV-KEYFILE-1. Anything that is not a key file is left to the key parser. */
  it('passes-anything-else-on-as-given', () => {
    const typed =
      '[73c5da0a/48h/0h/0h/2h]xpub6DkFAXWQ2dHxq2vatrt9qyA3bXYU4ToWQwCHbf5XB2mSTexcHZCeKS1VZYcPoBd5X8yVcbXFHJR9R8UCVpt82VX1VhR28mCyxUFL4r6KFrf'
    expect(readCosignerKey(`  ${typed}\n`)).toBe(typed)
    expect(readCosignerKey('not a key')).toBe('not a key')
  })

  /**
   * INV-KEYFILE-2. Each of these is refused with a KeyFileError saying why,
   * and never read as a key.
   */
  it('refuses-each-file-it-cannot-take-a-key-from', () => {
    const old = second()
    const without = (field: string): Record<string, unknown> => {
      const copy = second()
      Reflect.deleteProperty(copy, field)
      return copy
    }
    const vpub = old['p2wsh'] as string
    const broken = `${vpub.slice(0, -1)}${vpub.endsWith('a') ? 'b' : 'a'}`
    const cases: readonly [string, string, RegExp][] = [
      ['not json', '{"xfp": ', /begins like a key file and is not one/],
      ['no key', text(without('p2wsh')), /no P2WSH multisig key/],
      ['no path', text(without('p2wsh_deriv')), /no P2WSH multisig key/],
      ['key not text', text({ ...old, p2wsh: 7 }), /no P2WSH multisig key/],
      ['no fingerprint', text(without('xfp')), /master fingerprint/],
      ['short fingerprint', text({ ...old, xfp: '6BA6CFD' }), /master fingerprint/],
      ['zero fingerprint', text({ ...old, xfp: '00000000' }), /as zero/],
      [
        'nested path',
        text({ ...old, p2wsh_deriv: "m/48'/1'/0'/1'" }),
        /A P2WSH multisig key is at/,
      ],
      ['no m', text({ ...old, p2wsh_deriv: "48'/1'/0'/2'" }), /A P2WSH multisig key is at/],
      [
        'another coin',
        text({ ...old, p2wsh_deriv: "m/48'/2'/0'/2'" }),
        /A P2WSH multisig key is at/,
      ],
      [
        'bip-45',
        text({ ...old, p2wsh_deriv: "m/45'", p2wsh: old['p2sh'] }),
        /A P2WSH multisig key is at/,
      ],
      ['unhardened', text({ ...old, p2wsh_deriv: "m/48'/1'/0'/2" }), /A P2WSH multisig key is at/],
      ['suffix', text({ ...old, p2wsh: `${vpub}/0/*` }), /not an extended key/],
      // A real x-only key: 77G's x coordinate, which has no 0 in it, so it
      // passes the base58 alphabet and is refused for what it is. Sixty-four
      // 1s stood here, which is not a point and is now refused as parsed.
      [
        'raw key',
        text({ ...old, p2wsh: '59dbf46f8c94759ba21277c33784f41645f7b44f6c596a58ce92e666191abe3e' }),
        /not an extended key/,
      ],
      [
        'private key',
        text({
          ...old,
          p2wsh:
            'xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi',
        }),
        /cannot be read.*PRIVATE/s,
      ],
      ['mistyped key', text({ ...old, p2wsh: broken }), /cannot be read.*checksum/s],
      [
        'nested key under the p2wsh path',
        text({ ...old, p2wsh: old['p2wsh_p2sh'] }),
        /not the key at m\/48'\/1'\/0'\/2': it is 4 steps from a master key, the last one 1'/,
      ],
      [
        'bip-45 key under the p2wsh path',
        text({ ...old, p2wsh: old['p2sh'] }),
        /it is 1 step from a master key, the last one 45'/,
      ],
      [
        // BIP-32 test vector 1's key at m/0'/1/2' (spec/vectors/bip32.json): its
        // last step is 2', and it is three steps from its master, not four.
        'right last step, wrong depth',
        text({
          ...old,
          p2wsh:
            'xpub6D4BDPcP2GT577Vvch3R8wDkScZWzQzMMUm3PWbmWvVJrZwQY4VUNgqFJPMM3No2dFDFGTsxxpG5uJh7n7epu4trkrX7x7DogT5Uv6fcLW5',
        }),
        /it is 3 steps from a master key, the last one 2'/,
      ],
      ['another account', text({ ...current(), account: '1' }), /says account "1"/],
      ['account as a number', text({ ...current(), account: 0 }), /says account 0/],
      [
        'descriptor naming another key',
        text({
          ...current(),
          p2wsh_desc: COLDCARD_DESC['0F056943'].replace('0f056943', '6ba6cfd0'),
        }),
        /names another key or origin/,
      ],
      [
        'descriptor naming another fingerprint',
        text({
          ...current(),
          p2wsh_desc: COLDCARD_DESC['6BA6CFD0'].replace('6ba6cfd0', '0f056943'),
        }),
        /names another key or origin/,
      ],
      [
        'descriptor naming another path',
        text({
          ...current(),
          p2wsh_desc: COLDCARD_DESC['6BA6CFD0'].replace("/0'/2']", "/0'/1']"),
        }),
        /names another key or origin/,
      ],
      [
        'descriptor for another script',
        text({ ...current(), p2wsh_desc: COLDCARD_NESTED_DESC }),
        /not the descriptor Coldcard writes/,
      ],
      [
        'descriptor for P2SH',
        text({ ...current(), p2wsh_desc: COLDCARD_DESC['6BA6CFD0'].replace('wsh(', 'sh(') }),
        /not the descriptor Coldcard writes/,
      ],
      [
        'descriptor without the other keys',
        text({ ...current(), p2wsh_desc: COLDCARD_DESC['6BA6CFD0'].replace(',...))', '))') }),
        /not the descriptor Coldcard writes/,
      ],
      [
        'descriptor not text',
        text({ ...current(), p2wsh_desc: 1 }),
        /not the descriptor Coldcard writes/,
      ],
      [
        'descriptor key unreadable',
        text({
          ...current(),
          p2wsh_desc: 'wsh(sortedmulti(M,[6ba6cfd0/48h/1h/0h/2h]nope/0/*,...))',
        }),
        /names a key that cannot be read/,
      ],
    ]
    for (const [name, file, why] of cases) {
      let caught: unknown
      try {
        readCosignerKey(file)
      } catch (err) {
        caught = err
      }
      expect(caught, name).toBeInstanceOf(KeyFileError)
      expect((caught as Error).message, name).toMatch(why)
    }
  })
})
