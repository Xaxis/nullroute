/**
 * Signing a PSBT adds this device's signatures and changes nothing else.
 *
 * Spec: daemon.psbt
 *
 * A PSBT arrives from the networked machine, which is the side of the air gap
 * an attacker is assumed to hold. The device reviews it, the user approves
 * what the review showed, and the device hands back a PSBT the coordinator
 * broadcasts. If signing could change anything other than adding signatures,
 * an output, an amount, another input's data, the user would have approved
 * one thing and carried another back across the gap.
 *
 * This drives the psbt.sign call the screen makes, on a loaded wallet with a
 * registered 2-of-3 quorum, with PSBTs that spend every kind of input the
 * wallet owns beside a stranger's, edited field by field: a key-value pair
 * deleted, copied from another input, or added (a proprietary field, a
 * stranger's signature, a sighash type), a spent output's amount or script
 * replaced, an output's amount or script replaced, a sequence or the locktime
 * changed. Field by field rather than byte by byte, so cases get past
 * decoding and reach the signer.
 *
 * WHAT IT ASKS, of every case:
 *
 *   - Signed, the returned PSBT holds every key-value pair the one sent in
 *     held, with the same value, and adds only signatures under this device's
 *     keys, on inputs that spend a script this wallet derives. Read by a
 *     reader in this file, not by the library that wrote it.
 *   - Signing the same bytes twice returns the same bytes (INV-SIG-2).
 *   - Without the override, nothing is signed that the review would hold
 *     (INV-SIG-11).
 *   - Refused, the error is the daemon's: never a TypeError, RangeError,
 *     SyntaxError or ReferenceError, and never raised inside node_modules.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as btc from '@scure/btc-signer'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import {
  MAINNET,
  accountPath,
  deriveAccountXpub,
  deriveQuorumAddresses,
  mnemonicToSeed,
  parseDescriptor,
  rootFromSeed,
  signVerdict,
  withChecksum,
  type ScriptType,
} from '@nullroute/core'
import { createHandler } from '../src/handler.js'
import { multisigAccountPath } from '../src/multisig.js'
import { Session } from '../src/session.js'
import { WalletRegistry } from '../src/store/registry.js'
import { WalletStore } from '../src/store/store.js'
import type { BootAttestation } from '../src/boot/attestation.js'
import { fundedBy } from './fixtures/funding.js'

/**
 * A third of the parser fuzz tests' count. Each case is three or four signing
 * calls, each deriving the owned index, about 120 ms of CPU on a desktop.
 */
const RUNS = Math.ceil(Number(process.env['FUZZ_RUNS'] ?? 300) / 3)
/** Room for a wide local run on a busy machine, where a case can take seconds. */
const TIMEOUT = Math.max(300_000, RUNS * 4_000)
const FAST = { m: 8192, t: 1, p: 1 } as const
const GAP = 10

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const COSIGNERS = [
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
]
const STRANGER = 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong'

/** How a value nobody checked shows itself. */
const FAULTS = [TypeError, RangeError, SyntaxError, ReferenceError] as const

const attestation: BootAttestation = {
  rootHash: 'f'.repeat(64),
  verityRootHash: null,
  specCount: 1,
  invariantCount: 1,
  tier: 'signer',
  version: 'test',
  checks: [],
}

const dir = mkdtempSync(join(tmpdir(), 'nullroute-sign-fuzz-'))
const session = new Session()
const handle = createHandler({
  backupKdf: FAST,
  attestation,
  session,
  store: new WalletStore(dir, FAST),
  registry: new WalletRegistry(dir, FAST),
})
let calls = 0
async function call(method: string, params: Record<string, unknown>): Promise<unknown> {
  calls += 1
  return handle({ id: String(calls), method, params })
}

afterAll(() => {
  session.lock()
  rmSync(dir, { recursive: true, force: true })
})

// --- PSBTs as key-value maps, read and written here -------------------------

interface Pair {
  readonly key: Uint8Array
  readonly value: Uint8Array
}

/** A PSBT's maps in order: the global map, one per input, one per output. */
type Maps = Pair[][]

function readCompact(bytes: Uint8Array, at: number): [number, number] {
  const first = bytes[at]
  if (first === undefined) throw new Error('truncated')
  const width = first === 0xfd ? 2 : first === 0xfe ? 4 : first === 0xff ? 8 : 0
  if (width === 0) return [first, at + 1]
  let value = 0
  for (let i = width; i >= 1; i -= 1) value = value * 256 + (bytes[at + i] ?? 0)
  return [value, at + 1 + width]
}

function writeCompact(value: number): number[] {
  if (value < 0xfd) return [value]
  if (value <= 0xffff) return [0xfd, value & 0xff, value >> 8]
  return [0xfe, value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, value >>> 24]
}

const MAGIC = [0x70, 0x73, 0x62, 0x74, 0xff]

function readMaps(bytes: Uint8Array): Maps {
  if (!MAGIC.every((b, i) => bytes[i] === b)) throw new Error('not a PSBT')
  const maps: Maps = []
  let current: Pair[] = []
  let at = MAGIC.length
  while (at < bytes.length) {
    const [keyLength, afterKeyLength] = readCompact(bytes, at)
    if (keyLength === 0) {
      maps.push(current)
      current = []
      at = afterKeyLength
      continue
    }
    const key = bytes.slice(afterKeyLength, afterKeyLength + keyLength)
    const [valueLength, afterValueLength] = readCompact(bytes, afterKeyLength + keyLength)
    const value = bytes.slice(afterValueLength, afterValueLength + valueLength)
    current.push({ key, value })
    at = afterValueLength + valueLength
  }
  if (current.length > 0) throw new Error('unterminated map')
  return maps
}

function writeMaps(maps: Maps): Uint8Array {
  const out: number[] = [...MAGIC]
  for (const map of maps) {
    for (const { key, value } of map) {
      out.push(...writeCompact(key.length), ...key, ...writeCompact(value.length), ...value)
    }
    out.push(0)
  }
  return Uint8Array.from(out)
}

function asRecord(map: readonly Pair[]): Map<string, string> {
  return new Map(map.map(({ key, value }) => [bytesToHex(key), bytesToHex(value)]))
}

/** The unsigned transaction in the global map, and how many inputs and outputs it has. */
function unsignedTx(maps: Maps): ReturnType<typeof btc.RawTx.decode> {
  const pair = maps[0]?.find(({ key }) => key.length === 1 && key[0] === 0x00)
  if (pair === undefined) throw new Error('no unsigned transaction')
  return btc.RawTx.decode(pair.value)
}

function setUnsignedTx(maps: Maps, tx: ReturnType<typeof btc.RawTx.decode>): void {
  const global = maps[0] ?? []
  maps[0] = [
    { key: Uint8Array.of(0x00), value: btc.RawTx.encode(tx) },
    ...global.filter(({ key }) => !(key.length === 1 && key[0] === 0x00)),
  ]
}

function setPair(map: Pair[], key: Uint8Array, value: Uint8Array): void {
  const hex = bytesToHex(key)
  const kept = map.filter((pair) => bytesToHex(pair.key) !== hex)
  map.length = 0
  map.push(...kept, { key, value })
}

function witnessUtxo(script: Uint8Array, amount: bigint): Uint8Array {
  const value = new Uint8Array(8)
  new DataView(value.buffer).setBigUint64(0, amount, true)
  return Uint8Array.from([...value, ...writeCompact(script.length), ...script])
}

/** The scripts an input claims to spend: its witness UTXO's and its previous transaction's. */
function spentScripts(maps: Maps, input: number): string[] {
  const map = maps[1 + input] ?? []
  const scripts: string[] = []
  const tx = unsignedTx(maps)
  for (const { key, value } of map) {
    if (key.length !== 1) continue
    if (key[0] === 0x01) {
      const [length, at] = readCompact(value, 8)
      scripts.push(bytesToHex(value.slice(at, at + length)))
    }
    if (key[0] === 0x00) {
      try {
        const previous = btc.RawTx.decode(value)
        const vout = tx.inputs[input]?.index ?? -1
        const output = previous.outputs[vout]
        if (output !== undefined) scripts.push(bytesToHex(output.script as Uint8Array))
      } catch {
        // A previous transaction that does not decode claims no script.
      }
    }
  }
  return scripts
}

// --- The wallet, its quorum and the PSBTs it is offered ---------------------

interface Wallet {
  /** Every script this wallet derives within the gap limit. */
  readonly scripts: Set<string>
  /** Every public key this wallet signs with, compressed and x-only. */
  readonly keys: Set<string>
  readonly corpus: readonly Uint8Array[]
  /** Scripts to swap in: some the wallet's, some a stranger's. */
  readonly swaps: readonly Uint8Array[]
  /** Public keys of a stranger, to sign under. */
  readonly strangerKeys: readonly Uint8Array[]
}

let wallet: Wallet

const SINGLE: readonly ScriptType[] = ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']

function build(): { wallet: Wallet; descriptor: string } {
  using seed = mnemonicToSeed(MNEMONIC, '')
  const root = rootFromSeed(seed, MAINNET)
  const fingerprint = root.fingerprint
  const scripts = new Set<string>()
  const keys = new Set<string>()
  const keyAt = (path: string): Uint8Array => {
    const key = root.derive(path).publicKey
    if (key === null) throw new Error('no key')
    return key
  }

  /** Our payment of one type at one index, with the fields a coordinator writes. */
  const ours = (scriptType: ScriptType, change: boolean, index: number) => {
    const path = `${accountPath(scriptType, MAINNET)}/${change ? '1' : '0'}/${String(index)}`
    const pubkey = root.derive(path).publicKey
    if (pubkey === null) throw new Error('no key')
    const derivation = { fingerprint, path: btc.bip32Path(path) }
    const xonly = pubkey.slice(1)
    switch (scriptType) {
      case 'p2pkh':
        return {
          script: btc.p2pkh(pubkey).script,
          pubkey,
          extra: { bip32Derivation: [[pubkey, derivation]] },
        }
      case 'p2sh-p2wpkh': {
        const payment = btc.p2sh(btc.p2wpkh(pubkey))
        return {
          script: payment.script,
          pubkey,
          extra: { redeemScript: payment.redeemScript, bip32Derivation: [[pubkey, derivation]] },
        }
      }
      case 'p2wpkh':
        return {
          script: btc.p2wpkh(pubkey).script,
          pubkey,
          extra: { bip32Derivation: [[pubkey, derivation]] },
        }
      case 'p2tr':
        return {
          script: btc.p2tr(xonly).script,
          pubkey,
          extra: {
            tapInternalKey: xonly,
            tapBip32Derivation: [[xonly, { hashes: [], der: derivation }]],
          },
        }
    }
  }

  for (const scriptType of SINGLE) {
    for (const change of [false, true]) {
      for (let index = 0; index < GAP; index += 1) {
        const payment = ours(scriptType, change, index)
        scripts.add(bytesToHex(payment.script))
        keys.add(bytesToHex(payment.pubkey))
        keys.add(bytesToHex(payment.pubkey.slice(1)))
      }
    }
  }

  // The quorum: this wallet's multisig key and two cosigners'.
  const msPath = multisigAccountPath(MAINNET)
  const account = (mnemonic: string): string => {
    using s = mnemonicToSeed(mnemonic, '')
    const xpub = deriveAccountXpub(s, MAINNET, msPath)
    return `[${xpub.masterFingerprint}${msPath.slice(1)}]${xpub.xpub}/<0;1>/*`
  }
  const descriptor = withChecksum(
    `wsh(sortedmulti(2,${[MNEMONIC, ...COSIGNERS].map(account).join(',')}))`
  )
  const parsed = parseDescriptor(descriptor)
  for (const change of [false, true]) {
    for (const entry of deriveQuorumAddresses(parsed, {
      network: MAINNET,
      change,
      start: 0,
      count: GAP,
    })) {
      scripts.add(bytesToHex(btc.OutScript.encode(btc.Address(btc.NETWORK).decode(entry.address))))
    }
    for (let index = 0; index < GAP; index += 1) {
      const pubkey = root.derive(`${msPath}/${change ? '1' : '0'}/${String(index)}`).publicKey
      if (pubkey !== null) keys.add(bytesToHex(pubkey))
    }
  }
  const quorumInput = (index: number) => {
    const pubkeys = [MNEMONIC, ...COSIGNERS].map((mnemonic) => {
      using s = mnemonicToSeed(mnemonic, '')
      const key = rootFromSeed(s, MAINNET).derive(`${msPath}/0/${String(index)}`).publicKey
      if (key === null) throw new Error('no key')
      return key
    })
    const payment = btc.p2wsh(
      btc.p2ms(
        2,
        [...pubkeys].sort((a, b) => Buffer.compare(a, b))
      )
    )
    return { script: payment.script, extra: { witnessScript: payment.witnessScript } }
  }

  using strangerSeed = mnemonicToSeed(STRANGER, '')
  const strangerRoot = rootFromSeed(strangerSeed, MAINNET)
  const strangerKeys = [0, 1, 2].map((index) => {
    const key = strangerRoot.derive(`m/84'/0'/0'/0/${String(index)}`).publicKey
    if (key === null) throw new Error('no key')
    return key
  })
  const strangerScript = btc.p2wpkh(strangerKeys[0] ?? new Uint8Array()).script

  /**
   * A PSBT as a coordinator writes one: each input with the previous
   * transaction, which the review needs to check a segwit v0 amount (SP-REV-3),
   * beside its witness UTXO, except P2PKH, which has no witness, and taproot,
   * whose signature commits to every amount.
   */
  const psbt = (
    inputs: readonly { script: Uint8Array; extra: object }[],
    outputs: readonly { script: Uint8Array; amount: bigint }[]
  ): Uint8Array => {
    const tx = new btc.Transaction({ allowUnknownOutputs: true })
    inputs.forEach(({ script, extra }, salt) => {
      const funded = fundedBy(script, 100_000n + BigInt(salt), salt)
      const kind = btc.OutScript.decode(script).type
      tx.addInput({
        txid: funded.txid,
        index: funded.index,
        sequence: 0xfffffffd,
        ...(kind === 'tr' ? {} : { nonWitnessUtxo: funded.nonWitnessUtxo }),
        ...(kind === 'pkh' ? {} : { witnessUtxo: funded.witnessUtxo }),
        ...extra,
      })
    })
    for (const output of outputs) tx.addOutput(output)
    return tx.toPSBT()
  }

  /** The PSBT with the first cosigner's signature on its quorum input. */
  const cosigned = (bytes: Uint8Array, index: number): Uint8Array => {
    using cosignerSeed = mnemonicToSeed(COSIGNERS[0] ?? '', '')
    const cosigner = rootFromSeed(cosignerSeed, MAINNET)
    const key = cosigner.derive(`${msPath}/0/${String(index)}`).privateKey
    if (key === null) throw new Error('no key')
    const tx = btc.Transaction.fromPSBT(bytes)
    tx.signIdx(key, 0)
    cosigner.wipePrivateData()
    return tx.toPSBT()
  }

  const loose = btc.p2wsh(
    btc.p2ms(
      1,
      [keyAt(`${msPath}/0/5`), strangerKeys[2] ?? new Uint8Array()].sort((a, b) =>
        Buffer.compare(a, b)
      )
    )
  )
  const unregistered = { script: loose.script, extra: { witnessScript: loose.witnessScript } }

  const change = ours('p2wpkh', true, 3)
  const corpus = [
    // Every kind of input this wallet owns, a stranger's, change and a payment.
    psbt(
      [
        ours('p2wpkh', false, 0),
        ours('p2sh-p2wpkh', false, 1),
        ours('p2pkh', false, 2),
        ours('p2tr', true, 4),
        quorumInput(5),
        { script: strangerScript, extra: {} },
        // This wallet's keys under scripts it does not derive (INV-SIG-13):
        // the taproot input's key as P2WPKH, and the quorum input's key in
        // a 1-of-2 with a stranger that is not a registered quorum. A signer
        // that signed whatever holds its key would sign both.
        { script: btc.p2wpkh(keyAt(`${accountPath('p2tr', MAINNET)}/1/4`)).script, extra: {} },
        unregistered,
      ],
      [
        { script: strangerScript, amount: 400_000n },
        { script: change.script, amount: 390_000n },
      ]
    ),
    // The ordinary spend: one input, a payment and change.
    psbt(
      [ours('p2wpkh', false, 7)],
      [
        { script: strangerScript, amount: 60_000n },
        { script: change.script, amount: 39_000n },
      ]
    ),
    // A quorum spend a cosigner has already signed.
    cosigned(psbt([quorumInput(1)], [{ script: strangerScript, amount: 99_000n }]), 1),
  ]

  const swaps = [
    // Scripts of every kind this wallet derives, quorum included.
    ...[...scripts]
      .filter((_, i) => i % 9 === 0)
      .map((hex) => Uint8Array.from(Buffer.from(hex, 'hex'))),
    // This wallet's keys under scripts it does not derive: its P2WPKH key as
    // P2PKH and its taproot key as P2WPKH. Signing whatever holds the key
    // would sign these (INV-SIG-13).
    btc.p2pkh(keyAt(`${accountPath('p2wpkh', MAINNET)}/0/0`)).script,
    btc.p2wpkh(keyAt(`${accountPath('p2tr', MAINNET)}/1/4`)).script,
    strangerScript,
    btc.p2tr(strangerKeys[1]?.slice(1) ?? new Uint8Array()).script,
    Uint8Array.of(0x6a, 0x01, 0x00),
  ]
  root.wipePrivateData()
  strangerRoot.wipePrivateData()
  return { wallet: { scripts, keys, corpus, swaps, strangerKeys }, descriptor }
}

// --- Edits --------------------------------------------------------------------

type Edit =
  | { readonly kind: 'delete'; readonly map: number; readonly pair: number }
  | { readonly kind: 'copy'; readonly from: number; readonly pair: number; readonly to: number }
  | { readonly kind: 'sighash'; readonly input: number; readonly value: number }
  | {
      readonly kind: 'proprietary'
      readonly map: number
      readonly identifier: Uint8Array
      readonly subtype: number
      readonly keydata: Uint8Array
      readonly value: Uint8Array
    }
  | {
      readonly kind: 'strangerSig'
      readonly input: number
      readonly key: number
      readonly sig: Uint8Array
    }
  | {
      readonly kind: 'ownSig'
      readonly input: number
      readonly key: number
      readonly sig: Uint8Array
    }
  | { readonly kind: 'utxoAmount'; readonly input: number; readonly amount: bigint }
  | { readonly kind: 'utxoScript'; readonly input: number; readonly script: number }
  | { readonly kind: 'outputAmount'; readonly output: number; readonly amount: bigint }
  | { readonly kind: 'outputScript'; readonly output: number; readonly script: number }
  | { readonly kind: 'sequence'; readonly input: number; readonly value: number }
  | { readonly kind: 'locktime'; readonly value: number }

const AMOUNT = fc.oneof(
  fc.constantFrom(0n, 1n, 546n, 99_999n, 100_000n, 2_100_000_000_000_000n, 2n ** 63n),
  fc.bigInt({ min: 0n, max: 2n ** 64n - 1n })
)

const EDIT: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({ kind: fc.constant('delete' as const), map: fc.nat(), pair: fc.nat() }),
  fc.record({ kind: fc.constant('copy' as const), from: fc.nat(), pair: fc.nat(), to: fc.nat() }),
  fc.record({
    kind: fc.constant('sighash' as const),
    input: fc.nat(),
    value: fc.oneof(fc.constantFrom(0, 1, 2, 3, 0x81, 0x82, 0x83, 0x41), fc.nat()),
  }),
  fc.record({
    kind: fc.constant('proprietary' as const),
    map: fc.nat(),
    identifier: fc.uint8Array({ maxLength: 8 }),
    subtype: fc.nat({ max: 252 }),
    keydata: fc.uint8Array({ maxLength: 8 }),
    value: fc.uint8Array({ maxLength: 40 }),
  }),
  fc.record({
    kind: fc.constant('strangerSig' as const),
    input: fc.nat(),
    key: fc.nat(),
    sig: fc.uint8Array({ minLength: 8, maxLength: 73 }),
  }),
  // A signature already under this wallet's own key, which signing must not
  // replace. The key library wrote over a taproot key-path one, and nothing
  // here planted one until a review found it (INV-PSBT-28). Weighted, because
  // it only bites on an owned input the rest of the case leaves signable.
  {
    arbitrary: fc.record({
      kind: fc.constant('ownSig' as const),
      input: fc.nat(),
      key: fc.nat(),
      sig: fc.uint8Array({ minLength: 64, maxLength: 64 }),
    }),
    weight: 3,
  },
  fc.record({ kind: fc.constant('utxoAmount' as const), input: fc.nat(), amount: AMOUNT }),
  fc.record({ kind: fc.constant('utxoScript' as const), input: fc.nat(), script: fc.nat() }),
  fc.record({ kind: fc.constant('outputAmount' as const), output: fc.nat(), amount: AMOUNT }),
  fc.record({ kind: fc.constant('outputScript' as const), output: fc.nat(), script: fc.nat() }),
  fc.record({
    kind: fc.constant('sequence' as const),
    input: fc.nat(),
    value: fc.constantFrom(0, 1, 0xfffffffd, 0xfffffffe, 0xffffffff, 0x00400001),
  }),
  fc.record({
    kind: fc.constant('locktime' as const),
    value: fc.constantFrom(0, 1, 499_999_999, 500_000_000, 0xffffffff),
  })
)

function applyEdit(maps: Maps, edit: Edit): void {
  const tx = unsignedTx(maps)
  const inputs = tx.inputs.length
  const outputs = tx.outputs.length
  const inputMap = (n: number): Pair[] => maps[1 + (n % inputs)] ?? []
  switch (edit.kind) {
    case 'delete': {
      // Not the unsigned transaction: without it nothing decodes, which the
      // parser fuzz test already covers, and no case would reach the signer.
      const map = maps[edit.map % maps.length] ?? []
      const at = edit.pair % Math.max(map.length, 1)
      const pair = map[at]
      if (
        pair !== undefined &&
        !(edit.map % maps.length === 0 && pair.key.length === 1 && pair.key[0] === 0x00)
      ) {
        map.splice(at, 1)
      }
      return
    }
    case 'copy': {
      const from = inputMap(edit.from)
      const pair = from[edit.pair % Math.max(from.length, 1)]
      if (pair !== undefined) setPair(inputMap(edit.to), pair.key, pair.value)
      return
    }
    case 'sighash': {
      const value = new Uint8Array(4)
      new DataView(value.buffer).setUint32(0, edit.value >>> 0, true)
      setPair(inputMap(edit.input), Uint8Array.of(0x03), value)
      return
    }
    case 'proprietary': {
      // BIP-174's form: 0xFC, the identifier with its length, a subtype, key data.
      const key = [0xfc, edit.identifier.length, ...edit.identifier, edit.subtype, ...edit.keydata]
      setPair(maps[edit.map % maps.length] ?? [], Uint8Array.from(key), edit.value)
      return
    }
    case 'strangerSig': {
      const key = wallet.strangerKeys[edit.key % wallet.strangerKeys.length] ?? new Uint8Array()
      setPair(inputMap(edit.input), Uint8Array.from([0x02, ...key]), edit.sig)
      return
    }
    case 'ownSig': {
      // Compressed keys sign as partial signatures, x-only ones on the key
      // path, which is planted on an input spending a taproot script when the
      // transaction has one: anywhere else nothing signs over it.
      const keys = [...wallet.keys]
      const key = hexToBytes(keys[edit.key % keys.length] ?? '')
      if (key.length === 33) {
        setPair(inputMap(edit.input), Uint8Array.from([0x02, ...key]), edit.sig)
        return
      }
      const taproot = Array.from({ length: inputs }, (_, n) => n).filter((n) =>
        spentScripts(maps, n).some((script) => script.startsWith('5120') && script.length === 68)
      )
      const at = taproot.length > 0 ? (taproot[edit.input % taproot.length] ?? 0) : edit.input
      setPair(inputMap(at), Uint8Array.of(0x13), edit.sig)
      return
    }
    case 'utxoAmount':
    case 'utxoScript': {
      const map = inputMap(edit.input)
      const current = map.find(({ key }) => key.length === 1 && key[0] === 0x01)
      if (current === undefined) return
      const [length, at] = readCompact(current.value, 8)
      const script =
        edit.kind === 'utxoScript'
          ? (wallet.swaps[edit.script % wallet.swaps.length] ?? new Uint8Array())
          : current.value.slice(at, at + length)
      const amount =
        edit.kind === 'utxoAmount'
          ? edit.amount
          : new DataView(current.value.buffer, current.value.byteOffset).getBigUint64(0, true)
      setPair(map, Uint8Array.of(0x01), witnessUtxo(script, amount))
      return
    }
    case 'outputAmount':
    case 'outputScript': {
      const output = tx.outputs[edit.output % outputs]
      if (output === undefined) return
      if (edit.kind === 'outputAmount') output.amount = edit.amount
      else output.script = wallet.swaps[edit.script % wallet.swaps.length] ?? output.script
      setUnsignedTx(maps, tx)
      return
    }
    case 'sequence': {
      const input = tx.inputs[edit.input % inputs]
      if (input === undefined) return
      input.sequence = edit.value
      setUnsignedTx(maps, tx)
      return
    }
    case 'locktime':
      tx.lockTime = edit.value
      setUnsignedTx(maps, tx)
      return
  }
}

const CASE = fc.record({
  base: fc.nat(),
  edits: fc.array(EDIT, { minLength: 0, maxLength: 4 }),
})

// --- What a returned PSBT may differ in ---------------------------------------

/**
 * Why `after` is not `before` with this device's signatures added, or
 * undefined when it is.
 */
function beyondSignatures(before: Maps, after: Maps): string | undefined {
  if (after.length !== before.length) {
    return `${String(before.length)} maps went in and ${String(after.length)} came out`
  }
  const inputs = unsignedTx(before).inputs.length
  for (let m = 0; m < before.length; m += 1) {
    const was = asRecord(before[m] ?? [])
    const is = asRecord(after[m] ?? [])
    const where =
      m === 0
        ? 'the global map'
        : m <= inputs
          ? `input ${String(m - 1)}`
          : `output ${String(m - 1 - inputs)}`
    for (const [key, value] of was) {
      if (!is.has(key)) return `${where} lost key ${key}`
      if (is.get(key) !== value) return `${where} changed the value of key ${key}`
    }
    for (const key of is.keys()) {
      if (was.has(key)) continue
      if (m === 0 || m > inputs) return `${where} gained key ${key}`
      const type = key.slice(0, 2)
      const signer =
        type === '02' && key.length === 2 + 66
          ? key.slice(2)
          : type === '14' && key.length === 2 + 128
            ? key.slice(2, 66)
            : type === '13' && key.length === 2
              ? 'key path'
              : undefined
      if (signer === undefined) return `${where} gained key ${key}, which is no signature`
      if (signer !== 'key path' && !wallet.keys.has(signer)) {
        return `${where} gained a signature under ${signer}, which is not this wallet's key`
      }
      if (!spentScripts(before, m - 1).some((script) => wallet.scripts.has(script))) {
        return `${where} was signed, and spends no script this wallet derives`
      }
    }
  }
  return undefined
}

function raisedIn(err: Error): string {
  return (err.stack ?? '').split('\n').find((line) => line.trimStart().startsWith('at ')) ?? ''
}

async function attempt(psbt: string, override: boolean): Promise<string | Error> {
  try {
    const result = (await call('psbt.sign', {
      psbt,
      gapLimit: GAP,
      ...(override ? { overrideBlockingWarnings: true } : {}),
    })) as { psbt: string }
    return result.psbt
  } catch (err) {
    if (FAULTS.some((type) => err instanceof type)) throw err
    expect(err).toBeInstanceOf(Error)
    expect(raisedIn(err as Error), (err as Error).message).not.toContain('node_modules')
    return err as Error
  }
}

describe('fuzz: signing adds signatures and nothing else', { timeout: TIMEOUT }, () => {
  beforeAll(async () => {
    const built = build()
    wallet = built.wallet
    await call('network.set', { id: 'mainnet' })
    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: '' })
    await call('multisig.register', { descriptor: built.descriptor })
  })

  /**
   * INV-PSBT-28. Whatever a PSBT carries, signing it returns every key-value
   * pair it held unchanged and adds only signatures under this wallet's keys
   * on inputs that spend this wallet's scripts; the same bytes sign the same
   * way twice; and without the override nothing the review holds is signed.
   */
  it('signs-a-hostile-psbt-adding-only-its-own-signatures', async () => {
    let signed = 0
    let edited = 0
    await fc.assert(
      fc.asyncProperty(CASE, async ({ base, edits }) => {
        const maps = readMaps(wallet.corpus[base % wallet.corpus.length] ?? new Uint8Array())
        for (const edit of edits) applyEdit(maps, edit)
        const sent = writeMaps(maps)
        const text = Buffer.from(sent).toString('base64')

        // Without the override, a signature means the review allowed it.
        const plain = await attempt(text, false)
        if (typeof plain === 'string') {
          const review = (await call('psbt.review', { psbt: text, gapLimit: GAP })) as {
            signable: unknown
            warnings: { blocking: boolean }[]
            ownedInputs: number
          }
          expect(signVerdict(review, review.ownedInputs)).toBe('allow')
        }

        const result = await attempt(text, true)
        if (typeof result !== 'string') return
        signed += 1
        if (edits.length > 0) edited += 1
        const returned = Uint8Array.from(Buffer.from(result, 'base64'))
        const changed = beyondSignatures(readMaps(sent), readMaps(returned))
        if (changed !== undefined) {
          throw new Error(
            `${changed}, after edits ${JSON.stringify(edits, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? bytesToHex(v) : v))}`
          )
        }
        // INV-SIG-2: the same bytes, the same signatures.
        expect(await attempt(text, true)).toBe(result)
      }),
      { numRuns: RUNS }
    )
    // Cases really reach the signer, edited ones among them.
    expect(signed).toBeGreaterThan(RUNS / 10)
    expect(edited).toBeGreaterThan(RUNS / 20)
  })
})
