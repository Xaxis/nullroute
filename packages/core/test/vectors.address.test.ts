/**
 * Official BIP-84 and BIP-86 address vectors.
 *
 * Both BIPs publish addresses for the same well-known "abandon ... about"
 * mnemonic, which makes them the cleanest end-to-end check available: mnemonic
 * to seed to account key to address, every layer in one assertion.
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mnemonicToSeed } from '../src/bip39/mnemonic.js'
import { DerivationError, rootFromSeed } from '../src/derive/hd.js'
import { MAINNET, SIGNET } from '../src/network/networks.js'
import * as btc from '@scure/btc-signer'
import {
  KEY_EXPOSURE,
  accountPath,
  addressForm,
  addressFromKey,
  deriveAddresses,
  singleKeyScriptType,
  toBtcNetwork,
  type ScriptType,
} from '../src/address/address.js'

const REPO_ROOT = new URL('../../../', import.meta.url).pathname
const V = JSON.parse(
  readFileSync(join(REPO_ROOT, 'spec/vectors/bip84-86-addresses.json'), 'utf8')
) as {
  mnemonic: string
  bip84: {
    accountPath: string
    receive: { index: number; address: string }[]
    change: { index: number; address: string }[]
  }
  bip86: {
    accountPath: string
    receive: { index: number; address: string }[]
    change: { index: number; address: string }[]
  }
}

describe('core.address.derive official vectors', () => {
  // INV-ADDR-1: native segwit.
  it('bip84-native-segwit', () => {
    using seed = mnemonicToSeed(V.mnemonic, '')
    const root = rootFromSeed(seed, MAINNET)
    const account = root.derive(V.bip84.accountPath)

    const receive = deriveAddresses(account, {
      scriptType: 'p2wpkh',
      network: MAINNET,
      change: false,
      start: 0,
      count: V.bip84.receive.length,
    })
    for (const expected of V.bip84.receive) {
      expect(receive[expected.index]?.address, `receive ${String(expected.index)}`).toBe(
        expected.address
      )
    }

    const change = deriveAddresses(account, {
      scriptType: 'p2wpkh',
      network: MAINNET,
      change: true,
      start: 0,
      count: V.bip84.change.length,
    })
    for (const expected of V.bip84.change) {
      expect(change[expected.index]?.address, `change ${String(expected.index)}`).toBe(
        expected.address
      )
    }
    root.wipePrivateData()
  })

  // INV-ADDR-2: taproot. The x-only key conversion is the part that silently
  // goes wrong, so this vector is the one that proves it.
  it('bip86-taproot', () => {
    using seed = mnemonicToSeed(V.mnemonic, '')
    const root = rootFromSeed(seed, MAINNET)
    const account = root.derive(V.bip86.accountPath)

    const receive = deriveAddresses(account, {
      scriptType: 'p2tr',
      network: MAINNET,
      change: false,
      start: 0,
      count: V.bip86.receive.length,
    })
    for (const expected of V.bip86.receive) {
      expect(receive[expected.index]?.address, `receive ${String(expected.index)}`).toBe(
        expected.address
      )
    }

    const change = deriveAddresses(account, {
      scriptType: 'p2tr',
      network: MAINNET,
      change: true,
      start: 0,
      count: V.bip86.change.length,
    })
    for (const expected of V.bip86.change) {
      expect(change[expected.index]?.address, `change ${String(expected.index)}`).toBe(
        expected.address
      )
    }
    root.wipePrivateData()
  })

  // INV-ADDR-3: the account path each BIP specifies.
  it('standard-account-paths', () => {
    expect(accountPath('p2pkh', MAINNET)).toBe("m/44'/0'/0'")
    expect(accountPath('p2sh-p2wpkh', MAINNET)).toBe("m/49'/0'/0'")
    expect(accountPath('p2wpkh', MAINNET)).toBe("m/84'/0'/0'")
    expect(accountPath('p2tr', MAINNET)).toBe("m/86'/0'/0'")
  })

  // INV-ADDR-4: every script type produces its own distinct address from the
  // same key, and each has the prefix its format requires.
  it('script-types-are-distinct', () => {
    using seed = mnemonicToSeed(V.mnemonic, '')
    const root = rootFromSeed(seed, MAINNET)
    const account = root.derive("m/84'/0'/0'")

    const addresses = (['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr'] as const).map(
      (scriptType) =>
        deriveAddresses(account, {
          scriptType,
          network: MAINNET,
          change: false,
          start: 0,
          count: 1,
        })[0]?.address
    )

    expect(new Set(addresses).size).toBe(4)
    expect(addresses[0]?.startsWith('1')).toBe(true)
    expect(addresses[1]?.startsWith('3')).toBe(true)
    expect(addresses[2]?.startsWith('bc1q')).toBe(true)
    expect(addresses[3]?.startsWith('bc1p')).toBe(true)
    root.wipePrivateData()
  })

  // INV-ADDR-5: an address is an unhardened child. Past 2^31 - 1 the key
  // library refused as "Invalid index", in its own words, through IPC.
  it('refuses-an-index-bip32-does-not-number-unhardened', () => {
    using seed = mnemonicToSeed(V.mnemonic, '')
    const root = rootFromSeed(seed, MAINNET)
    const account = root.derive("m/84'/0'/0'")
    const range = (start: number, count: number) => () =>
      deriveAddresses(account, {
        scriptType: 'p2wpkh',
        network: MAINNET,
        change: false,
        start,
        count,
      })

    // The last unhardened child is an address.
    expect(range(2 ** 31 - 1, 1)()).toHaveLength(1)
    expect(range(2 ** 31 - 1, 2)).toThrow(DerivationError)
    expect(range(2 ** 31 - 1, 2)).toThrow(/run from 0 to 2147483647.*ends at 2147483648\.$/)
    for (const [start, count] of [
      [2 ** 31, 1],
      [-1, 1],
      [1.5, 1],
      [0, -1],
      [0, 0.5],
    ] as const) {
      expect(range(start, count)).toThrow(DerivationError)
    }
    root.wipePrivateData()
  })

  // INV-ADDR-6: the type an address can be, which is all a search for it
  // needs to derive, and the form of output it pays to, which is all an
  // index of what a transaction can ask about needs.
  it('reads-which-single-key-type-an-address-can-be', () => {
    const form = { p2pkh: 'p2pkh', 'p2sh-p2wpkh': 'p2sh', p2wpkh: 'p2wpkh', p2tr: 'p2tr' } as const
    using seed = mnemonicToSeed(V.mnemonic, '')
    for (const [network, other] of [
      [MAINNET, SIGNET],
      [SIGNET, MAINNET],
    ] as const) {
      const root = rootFromSeed(seed, network)
      for (const scriptType of ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr'] as const) {
        const account = root.derive(accountPath(scriptType, network))
        for (const change of [false, true]) {
          const [entry] = deriveAddresses(account, {
            scriptType,
            network,
            change,
            start: 7,
            count: 1,
          })
          if (entry === undefined) throw new Error('no address')
          expect(singleKeyScriptType(entry.address, network)).toBe(scriptType)
          expect(singleKeyScriptType(entry.address, other)).toBeUndefined()
          expect(addressForm(entry.address, network)).toBe(form[scriptType])
          expect(addressForm(entry.address, other)).toBeUndefined()
        }
      }
      root.wipePrivateData()
    }
    // BIP-173's P2WSH vector: an address, and no single key's.
    const p2wsh = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'
    expect(singleKeyScriptType(p2wsh, MAINNET)).toBeUndefined()
    expect(addressForm(p2wsh, MAINNET)).toBe('p2wsh')
    // BIP-350's witness version 2 and 16 vectors: addresses of forms this
    // device derives nothing for.
    for (const text of [
      'bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs',
      'BC1SW50QGDZ25J',
      '',
      'bc1q',
      'notanaddress',
      V.mnemonic,
    ]) {
      expect(singleKeyScriptType(text, MAINNET)).toBeUndefined()
      expect(addressForm(text, MAINNET)).toBeUndefined()
    }
  })
  // INV-ADDR-7: the exposure each type claims is read off its own script.
  it('says-when-each-type-puts-its-key-on-chain', () => {
    using seed = mnemonicToSeed(V.mnemonic, '')
    const key = rootFromSeed(seed, MAINNET).derive(`${V.bip84.accountPath}/0/0`)
    const pub = key.publicKey
    if (pub === null) throw new Error('no public key')
    const x = pub.slice(1)
    const tweaked = btc.p2tr(x, undefined, toBtcNetwork(MAINNET)).tweakedPubkey
    const contains = (hay: Uint8Array, needle: Uint8Array): boolean =>
      hay.length >= needle.length &&
      Array.from({ length: hay.length - needle.length + 1 }, (_, i) => i).some((i) =>
        needle.every((b, j) => hay[i + j] === b)
      )
    const types: ScriptType[] = ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']
    const seen = types.map((type) => {
      const { address } = addressFromKey(key, type, MAINNET, 'm/0')
      const script = btc.OutScript.encode(btc.Address(toBtcNetwork(MAINNET)).decode(address))
      const onChain = [pub, x, tweaked].some((k) => contains(script, k))
      return [type, onChain ? 'receipt' : 'spend']
    })
    expect(Object.fromEntries(seen)).toEqual(KEY_EXPOSURE)
    // Not vacuous: one type of each kind, so a table that said the same of
    // all four would fail here rather than pass by agreeing with itself.
    expect(new Set(Object.values(KEY_EXPOSURE))).toEqual(new Set(['receipt', 'spend']))
  })
})
