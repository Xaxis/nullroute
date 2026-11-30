/**
 * Tests for reading a cosigner's key out of another signer's UR export.
 *
 * Every positive case is a real export or a published vector, copied by line
 * into spec/vectors/ur-keys.json with its source pinned: Keystone's and
 * SeedSigner's own tests, Sparrow's UR library, and the Blockchain Commons
 * papers. Every expected key comes from the same place. The refusals are the
 * Keystone export with one byte changed, so each tests the one rule it names
 * against a structure a device really writes.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { UrDecoder, UrError, cborBytes } from '../src/qr/ur.js'
import { KEY_UR_TYPES, keyFromUr, textFromUr } from '../src/qr/ur-keys.js'
import { parseKeyExpression } from '../src/descriptor/parse.js'
import { keyPayload } from '../src/descriptor/multisig.js'
import { assembleQuorum } from '../src/descriptor/assemble.js'

interface Vector {
  readonly name: string
  readonly cbor?: string
  readonly ur?: string
  readonly parts?: readonly string[]
  readonly expect?: string
  readonly compare?: 'exact' | 'payload'
  readonly prefix?: string
  readonly refuse?: string
  readonly children?: string
}

const VECTORS = JSON.parse(
  readFileSync(new URL('../../../spec/vectors/ur-keys.json', import.meta.url), 'utf8')
) as {
  accounts: readonly Vector[]
  multipart: readonly Vector[]
  children: readonly Vector[]
  keys: readonly Vector[]
}

const hex = (text: string): Uint8Array =>
  Uint8Array.from((text.match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16)))

function decoded(...frames: readonly string[]): { type: string; cbor: Uint8Array } {
  const decoder = new UrDecoder()
  for (const frame of frames) decoder.receive(frame)
  expect(decoder.complete).toBe(true)
  return decoder.result()
}

/** Exact, or the same fingerprint, path and key material under another prefix. */
function agrees(actual: string, vector: Vector): void {
  const wanted = vector.expect ?? ''
  if (vector.compare === 'exact') {
    expect(actual).toBe(wanted)
    return
  }
  const got = parseKeyExpression(actual)
  const want = parseKeyExpression(wanted)
  if (got.kind !== 'extended' || want.kind !== 'extended') throw new Error('not extended keys')
  expect(got.origin).toEqual(want.origin)
  expect(keyPayload(got.xpub)).toBe(keyPayload(want.xpub))
  if (vector.prefix !== undefined) expect(got.xpub.startsWith(vector.prefix)).toBe(true)
}

const account = (name: string): Vector => {
  const found = VECTORS.accounts.find((vector) => vector.name === name)
  if (found === undefined) throw new Error(`no vector ${name}`)
  return found
}

/** The Keystone export with one byte pattern replaced; the pattern must occur once. */
function keystoneWith(from: string, to: string): Uint8Array {
  const original = account('keystone-p2wsh-mainnet').cbor ?? ''
  expect(original.split(from).length - 1).toBe(1)
  return hex(original.replace(from, to))
}

/**
 * Keystone's multisig key on its own, as a `crypto-hdkey`: the account's last
 * item, from its map head (a6, then is-private false) to the end.
 */
function keystoneKey(): string {
  const original = account('keystone-p2wsh-mainnet').cbor ?? ''
  return original.slice(original.indexOf('a602f4'))
}

/** That key with one pattern replaced, which must occur once, read as a crypto-hdkey. */
function keyWith(from: string | RegExp, to: string): string {
  const original = keystoneKey()
  if (typeof from === 'string') expect(original.split(from).length - 1).toBe(1)
  return refusal(hex(original.replace(from, to)), 'crypto-hdkey')
}

/** Keystone's key with a children field (7) inserted before its parent fingerprint (8). */
const withChildren = (children: string): string =>
  keystoneKey()
    .replace(/^a6/, 'a7')
    .replace(/081a1cf29716$/, `07d90130${children}081a1cf29716`)

const refusal = (cbor: Uint8Array, type = 'crypto-account'): string => {
  try {
    keyFromUr({ type, cbor })
  } catch (err) {
    expect(err).toBeInstanceOf(UrError)
    return (err as Error).message
  }
  throw new Error('read without refusing')
}

describe('core.qr.ur-keys', () => {
  /**
   * INV-URKEY-1. Keystone's, the papers' version 1 (308 and cosigner tags)
   * and version 2 (descriptor text) accounts all give the P2WSH multisig key,
   * from the CBOR and from the UR string alike.
   */
  it('reads-every-real-p2wsh-multisig-account-export', () => {
    const readable = VECTORS.accounts.filter((vector) => vector.expect !== undefined)
    expect(readable.length).toBeGreaterThanOrEqual(4)
    for (const vector of readable) {
      const type = vector.name.includes('account-descriptor')
        ? 'account-descriptor'
        : 'crypto-account'
      agrees(keyFromUr({ type, cbor: hex(vector.cbor ?? '') }), vector)
      if (vector.ur !== undefined) {
        const ur = decoded(vector.ur)
        expect(ur.type).toBe(type)
        agrees(keyFromUr(ur), vector)
      }
    }
  })

  /** INV-URKEY-1. SeedSigner's animated export, through the fountain decoder. */
  it('reads-seedsigners-animated-export-from-its-fountain-parts', () => {
    expect(VECTORS.multipart).toHaveLength(2)
    for (const vector of VECTORS.multipart) {
      agrees(keyFromUr(decoded(...(vector.parts ?? []))), vector)
    }
  })

  /**
   * INV-URKEY-1. What comes out is what Build a quorum takes: Keystone's,
   * SeedSigner's and Sparrow's keys, each read off its own export, build a
   * 2-of-3 with all three in it.
   */
  it('builds-a-quorum-from-keys-read-off-other-signers', () => {
    const keystone = keyFromUr({
      type: 'crypto-account',
      cbor: hex(account('keystone-p2wsh-mainnet').cbor ?? ''),
    })
    const [seedsigner] = VECTORS.multipart
    const [sparrow] = VECTORS.children
    const keys = [
      keystone,
      keyFromUr(decoded(...(seedsigner?.parts ?? []))),
      keyFromUr(decoded(sparrow?.ur ?? '')),
    ]
    const built = assembleQuorum({ threshold: 2, keys })
    for (const key of keys) {
      expect(built.descriptor).toContain(key.replace(/\/<0;1>\/\*$/, ''))
    }
    expect(built.descriptor.startsWith('wsh(sortedmulti(2,')).toBe(true)
  })

  /**
   * INV-URKEY-1. An account whose only key is for another script is refused
   * by name, rather than handing Build a quorum a P2SH key it would build a
   * P2WSH wallet from.
   */
  it('refuses-an-account-with-no-p2wsh-multisig-key', () => {
    for (const vector of VECTORS.accounts.filter((each) => each.refuse !== undefined)) {
      expect(refusal(hex(vector.cbor ?? ''))).toContain(vector.refuse)
    }
  })

  /** INV-URKEY-2. One key, in either version's tags. */
  it('reads-a-single-key-in-either-version', () => {
    const readable = VECTORS.keys.filter((vector) => vector.expect !== undefined)
    expect(readable).toHaveLength(2)
    for (const vector of readable) agrees(keyFromUr(decoded(vector.ur ?? '')), vector)
    expect(KEY_UR_TYPES).toEqual(['crypto-account', 'account-descriptor', 'crypto-hdkey', 'hdkey'])
  })

  /**
   * INV-URKEY-2. Keystone's key alone reads as Keystone's key, and with
   * children `<0;1>/*` (BCR-2023-010's pair, then a wildcard) it reads as
   * that key with the suffix. Sparrow's account gives its multisig entry with
   * the children its library decodes there.
   */
  it('writes-a-keys-children-as-its-suffix', () => {
    const vector = account('keystone-p2wsh-mainnet')
    const plain = keyFromUr({ type: 'crypto-hdkey', cbor: hex(keystoneKey()) })
    agrees(plain, vector)
    const paired = keyFromUr({
      type: 'crypto-hdkey',
      cbor: hex(withChildren('a101838400f401f480f4')),
    })
    expect(paired).toBe(`${plain}/<0;1>/*`)
    expect(keyFromUr({ type: 'crypto-hdkey', cbor: hex(withChildren('a1018400f480f4')) })).toBe(
      `${plain}/0/*`
    )

    const [sparrow] = VECTORS.children
    if (sparrow === undefined) throw new Error('no children vector')
    const key = keyFromUr(decoded(sparrow.ur ?? ''))
    expect(key.startsWith("[85e4446b/48'/0'/0'/2']xpub")).toBe(true)
    expect(key.endsWith(`/${sparrow.children ?? ''}`)).toBe(true)
  })

  /** INV-URKEY-3. Each refusal, on the real structure with one thing wrong. */
  it('refuses-each-thing-a-key-export-must-not-be', () => {
    const [master] = VECTORS.keys.filter((vector) => vector.refuse !== undefined)
    expect(refusal(decoded(master?.ur ?? '').cbor, 'hdkey')).toContain(master?.refuse)

    // The hdkey map opens a6 02 f4: is-private, false. True is a private key.
    expect(refusal(keystoneWith('d9012fa602f4', 'd9012fa602f5'))).toContain('PRIVATE key')
    // is-master added in front of it.
    expect(refusal(keystoneWith('d9012fa602f4', 'd9012fa701f502f4'))).toContain('master key')
    // A flag that is not a boolean.
    expect(refusal(keystoneWith('d9012fa602f4', 'd9012fa60200'))).toContain('not true or false')
    // Coin info {1: 0, 2: 0}: a coin type of 2 is not bitcoin.
    expect(refusal(keystoneWith('d90131a201000200', 'd90131a201020200'))).toContain(
      'other than bitcoin'
    )
    // Origin depth 4 for four steps; 5 says the path is partial.
    expect(refusal(keystoneWith('1a73c5da0a0304', '1a73c5da0a0305'))).toContain(
      '5 steps from its master and names 4'
    )
    // Without its parent fingerprint the xpub cannot be written.
    expect(refusal(keystoneWith('d9012fa602f4', 'd9012fa502f4').slice(0, -6))).toContain(
      'no parent fingerprint'
    )
    // A key that is not a point on the curve.
    expect(refusal(keystoneWith('035821021a3bf5', '035821041a3bf5'))).toContain(
      'not a valid public key'
    )
    // Anything after the body.
    expect(refusal(hex(`${account('keystone-p2wsh-mainnet').cbor ?? ''}00`))).toContain(
      'Trailing bytes'
    )
    // A map key given twice, and one no export defines.
    expect(refusal(hex('a2011a73c5da0a011a73c5da0a'))).toContain('key 1 twice')
    expect(refusal(hex('a2011a73c5da0a0380'))).toContain('no key export defines')
    // A negative number, and nesting past the limit.
    expect(refusal(hex('20'), 'hdkey')).toContain('no key export has')
    expect(refusal(hex(`${'81'.repeat(20)}00`), 'hdkey')).toContain('nests deeper')
    // A PSBT is not a key.
    expect(refusal(cborBytes(new Uint8Array([1])), 'crypto-psbt')).toContain('not a key')

    // Fingerprints of zero, written minimally, which BCR-2020-007 forbids:
    // parent, account, source.
    expect(refusal(keystoneWith('081a1cf29716', '0800'))).toContain('parent fingerprint is zero')
    expect(refusal(keystoneWith('a2011a73c5da0a', 'a20100'))).toContain(
      'master fingerprint is zero'
    )
    expect(refusal(keystoneWith('021a73c5da0a0304', '02000304'))).toContain(
      'source fingerprint is zero'
    )
    // Depth zero is a master key, flagged or not.
    expect(keyWith('881830f500f500f502f5021a73c5da0a0304', '80021a73c5da0a0300')).toContain(
      'master key'
    )
    // One step from its source, the source is its parent; a different parent is refused.
    expect(keyWith('881830f500f500f502f5021a73c5da0a0304', '8202f5021a73c5da0a0301')).toContain(
      'different parent'
    )
    // A coin step other than 0' or 1' is not a BIP-48 multisig account.
    expect(refusal(keystoneWith('881830f500f5', '881830f505f5'))).toContain('no P2WSH multisig key')
    // Two P2WSH multisig entries, and nothing to say which is meant.
    const original = account('keystone-p2wsh-mainnet').cbor ?? ''
    const at = original.indexOf('0281d90191')
    const entry = original.slice(at + 4)
    expect(refusal(hex(`${original.slice(0, at)}0282${entry}${entry}`))).toContain(
      'two P2WSH multisig keys'
    )
    // A network past testnet.
    expect(refusal(keystoneWith('d90131a201000200', 'd90131a201000202'))).toContain(
      'network this device does not know'
    )
    // No chain code: a single key, not an extended one.
    expect(
      refusal(
        hex(original.replace('d9012fa602f4', 'd9012fa502f4').replace(/045820[0-9a-f]{64}/, ''))
      )
    ).toContain('no chain code')
    // Origin steps that are not one index and one flag: a wildcard, an index
    // past 2^31, a flag that is not a boolean, and an odd count.
    for (const step of ['8880f5', '881a80000030f5', '88183001']) {
      expect(refusal(keystoneWith('881830f5', step))).toContain('not a single index')
    }
    expect(refusal(keystoneWith('881830f500f500f502f5021a', '871830f500f500f502021a'))).toContain(
      'not a single index'
    )
    // Children this device cannot write: hardened, past 2^31, past a wildcard.
    const children = (field: string): string => refusal(hex(withChildren(field)), 'crypto-hdkey')
    expect(children('a1018200f5')).toContain('hardened child')
    expect(children('a101821a80000000f4')).toContain('hardened child')
    expect(children('a1018480f400f4')).toContain('past a wildcard')
    // A name that is not text.
    const named = keystoneKey()
      .replace(/^a6/, 'a7')
      .replace(/081a1cf29716$/, '0901081a1cf29716')
    expect(refusal(hex(named), 'crypto-hdkey')).toContain('name is not text')
    // CBOR a UR does not allow: an indefinite length, a non-minimal number.
    expect(refusal(hex('9f00ff'), 'hdkey')).toContain('does not allow')
    expect(refusal(hex('1800'), 'hdkey')).toContain('not minimally encoded')
  })

  /** INV-URKEY-4. A `bytes` UR is passed on as its text, and only if it is text. */
  it('passes-a-bytes-ur-on-as-text-and-only-text', () => {
    const file = '# Coldcard Multisig setup file\nPolicy: 2 of 3\n'
    expect(textFromUr({ type: 'bytes', cbor: cborBytes(new TextEncoder().encode(file)) })).toBe(
      file
    )
    expect(() =>
      textFromUr({ type: 'bytes', cbor: cborBytes(new Uint8Array([0xff, 0xfe])) })
    ).toThrow(/not text/)
    expect(() => textFromUr({ type: 'crypto-psbt', cbor: cborBytes(new Uint8Array(1)) })).toThrow(
      /not a file/
    )
    // A byte order mark is a character of the text, kept rather than dropped.
    const marked = '\uFEFFPolicy: 2 of 3\n'
    expect(textFromUr({ type: 'bytes', cbor: cborBytes(new TextEncoder().encode(marked)) })).toBe(
      marked
    )
  })
})
