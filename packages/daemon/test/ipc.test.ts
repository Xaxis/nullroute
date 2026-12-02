/**
 * Tests for daemon.ipc.socket, the session, and the method table.
 *
 * The most important test here is `never-returns-key-material`. INV-KEY-1 says
 * private key material never leaves this process, and the way that guarantee
 * actually breaks is not a method that returns a seed on purpose: it is a
 * method returning a richer object than intended, or an error message that
 * interpolates something it should not.
 *
 * So rather than checking method by method, it drives every method and searches
 * the serialised responses for the seed, the entropy and the mnemonic. The one
 * sanctioned exception, `seed.reveal`, is tested separately and is asserted to
 * close permanently once backup is confirmed.
 *
 * "Every method" is now true. It used to be a hand-written array of twelve
 * calls covering ten of the daemon's fifty nine methods, with `wallet.import`,
 * the one call handed the mnemonic, invoked on a line whose response was never
 * searched. The list is read from the method table instead, and a method with
 * no fixture in PARAMS fails this test by name.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { connect, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { bytesToHex } from '@noble/hashes/utils.js'
import { mnemonicToSeed, wordsToEntropy } from '@nullroute/core'
import { startIpcServer, assertNoNetworkListeners } from '../src/ipc/socket.js'
import { createHandler } from '../src/handler.js'
import { Session } from '../src/session.js'
import type { BootAttestation } from '../src/boot/attestation.js'
import {
  MNEMONIC,
  PARAMS,
  PASSPHRASE,
  ROLLS,
  declaredMethods,
  leakForms,
} from './fixtures/ipc-methods.js'

// Backups sealed at a test cost; see DaemonState.backupKdf.
const FAST_BACKUP = { m: 8192, t: 1, p: 1 } as const

const SOCKET = join(tmpdir(), `nullroute-test-${String(process.pid)}.sock`)

const attestation: BootAttestation = {
  rootHash: 'f'.repeat(64),
  // No verity mapping, which is what a test host and a laptop both are.
  verityRootHash: null,
  specCount: 1,
  invariantCount: 1,
  tier: 'signer',
  version: 'test',
  checks: [],
}

let server: Server
let session: Session

function call(method: string, params?: unknown): Promise<{ result?: unknown; error?: unknown }> {
  return new Promise((resolve, reject) => {
    const socket = connect(SOCKET)
    let buffer = ''
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      const newline = buffer.indexOf('\n')
      if (newline === -1) return
      socket.end()
      resolve(JSON.parse(buffer.slice(0, newline)) as { result?: unknown })
    })
    socket.on('error', reject)
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ id: '1', method, params })}\n`)
    })
  })
}

beforeAll(async () => {
  session = new Session()
  server = await startIpcServer({
    socketPath: SOCKET,
    handler: createHandler({
      backupKdf: FAST_BACKUP,
      attestation,
      session,
    }),
  })
})

beforeEach(() => {
  session.lock()
})

afterAll(() => {
  server.close()
  rmSync(SOCKET, { force: true })
})

describe('daemon.ipc.socket', () => {
  // INV-NET-1
  it('holds-no-network-listener', () => {
    expect(() => {
      assertNoNetworkListeners()
    }).not.toThrow()
    // A Unix socket's address is the path string; a TCP listener's is an object
    // carrying a port.
    expect(typeof server.address()).toBe('string')
  })

  it('serves-attestation', async () => {
    const { result } = await call('attestation.get')
    expect((result as { rootHash: string }).rootHash).toBe('f'.repeat(64))
    expect((result as { rootHashShort: string }).rootHashShort).toBe('ffffffff...ffffffff')

    // NULL, NOT ABSENT AND NOT EMPTY. The frontend renders a missing verity
    // hash as "no mapping" and a present one as a number to compare, and it can
    // only tell those apart if the daemon is explicit. An undefined here was
    // how this surfaced: abbreviateHash threw on it and the whole method
    // returned an error rather than an attestation.
    const payload = result as { verityRootHash: string | null; verityRootHashShort: string | null }
    expect(payload.verityRootHash).toBeNull()
    expect(payload.verityRootHashShort).toBeNull()
    expect('verityRootHash' in (result as object)).toBe(true)
  })

  /*
   * INV-KEY-1, over EVERY method rather than a list somebody typed once.
   *
   * The spec says no IPC response contains key material "on any method or any
   * error path". The header of this file says this test "drives every method
   * and searches the serialised responses". It did neither: it drove a
   * hand-written array covering ten of the daemon's fifty nine methods, and
   * `wallet.import`, the one call that is HANDED the mnemonic, was called on
   * its own line and its response never added to the array being searched.
   * Forty nine methods were never looked at, including backup.create,
   * backup.restore, bip85.derive, psbt.sign, message.sign, wallets.unlock and
   * store.unlock.
   *
   * Nothing kept the list and the method table in sync, and nothing could: a
   * list is not a check. So the table is read from source, every method must
   * have a fixture here, and a method with none fails this test by name. The
   * cost of adding a method to the daemon is now a line in PARAMS, which is the
   * point.
   */
  /*
   * THIS TEST MUST NOT OUTLIVE ITSELF. It imports the wallet once per IPC
   * method, about five seconds on an idle machine. Past the timeout vitest
   * abandons it, but a loop in an abandoned async test keeps running: it went
   * on locking and replacing the one shared session underneath every test that
   * followed, and a single timeout under load failed ten tests in this file,
   * among them "fingerprint-changes-with-passphrase" reading one wallet twice.
   * The loop stops when the test is aborted, and the test asks for the time it
   * needs rather than inheriting the default.
   */
  it('never-returns-key-material', { timeout: 60_000 }, async ({ signal }) => {
    using seed = mnemonicToSeed(MNEMONIC, PASSPHRASE)
    using entropy = wordsToEntropy(MNEMONIC)
    const seedHex = bytesToHex(seed.bytes)
    const entropyHex = bytesToHex(entropy.bytes)
    const seedBytes = Uint8Array.from(seed.bytes)
    const entropyBytes = Uint8Array.from(entropy.bytes)

    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: PASSPHRASE })

    const declared = declaredMethods()
    const missing = declared.filter((method) => !(method in PARAMS))
    expect(
      missing,
      `these IPC methods have no fixture in PARAMS, so INV-KEY-1 is not checked on them`
    ).toEqual([])

    /*
     * Sequential, and failures kept. A method that throws is MORE interesting
     * than one that succeeds: an exception message that interpolates what it
     * was given is the serialisation route people forget about, and most of
     * these will throw here because no store is mounted.
     */
    const responses: unknown[] = []
    for (const method of declared) {
      if (signal.aborted) return
      /*
       * The KNOWN seed reloaded before every call, which is not a nicety.
       *
       * The loop runs in sorted order, so entropy.fromDice and
       * entropy.fromMachine come before labels, message, psbt, seed, store,
       * wallet and wallets, and each of them REPLACES the session seed with one
       * derived from the dice fixture. Everything after them was being searched
       * for a seed the daemon was no longer holding: a leak from psbt.sign
       * would have gone straight past. Verified, by making labels.export return
       * the live seed as hex and watching the test pass.
       */
      session.lock()
      await call('wallet.import', { mnemonic: MNEMONIC, passphrase: PASSPHRASE })
      responses.push(await call(method, PARAMS[method]))
    }
    // Plus the import itself, and a method that does not exist.
    responses.push(await call('wallet.import', { mnemonic: MNEMONIC, passphrase: PASSPHRASE }))
    responses.push(await call('nope'))
    responses.push(await call('wallet.xpub', {}))

    const serialized = JSON.stringify(responses)
    /*
     * EVERY ENCODING A LEAK COULD TAKE, not only hex. This searched for the
     * seed as lowercase hex and nothing else, so a method returning the seed
     * as base64 passed: measured, by making wallet.xpub add a field holding
     * it. The forms below are the ones a JSON response can carry bytes in
     * without anyone choosing an unusual encoding on purpose.
     */
    for (const [name, bytes] of [
      ['seed', seedBytes],
      ['entropy', entropyBytes],
    ] as const) {
      for (const [form, text] of leakForms(bytes)) {
        expect(serialized, `the ${name} appears in a response as ${form}`).not.toContain(text)
      }
    }
    expect(serialized.toLowerCase()).not.toContain(seedHex)
    expect(serialized.toLowerCase()).not.toContain(entropyHex)
    expect(serialized).not.toContain(MNEMONIC)
    expect(serialized).not.toContain(PASSPHRASE)
    expect(serialized).not.toContain('xprv')
    expect(serialized).not.toContain('tprv')
    // The words individually, not only the whole phrase: a response leaking
    // three of them in a list would pass a search for the joined string.
    for (const word of MNEMONIC.split(' ')) {
      expect(serialized, `the word "${word}" appears in a response`).not.toContain(`"${word}"`)
    }
  })

  // INV-KEY-6: the only signal a user gets that a passphrase was mistyped.
  it('fingerprint-changes-with-passphrase', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })
    const a = (await call('wallet.fingerprint')).result as { fingerprint: string }
    session.lock()
    await call('wallet.import', { mnemonic: MNEMONIC, passphrase: 'x' })
    const b = (await call('wallet.fingerprint')).result as { fingerprint: string }

    expect(a.fingerprint).not.toBe(b.fingerprint)
    // Both imports SUCCEEDED. Neither errored. That is the hazard.
    expect(a.fingerprint).toMatch(/^[0-9a-f]{8}$/)
    expect(b.fingerprint).toMatch(/^[0-9a-f]{8}$/)
  })

  // INV-IPC-2: the canonical path form is what comes back, whichever went in.
  it('normalizes-path-notation-across-ipc', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })
    const { result } = await call('wallet.xpub', { scriptType: 'p2wpkh' })
    expect((result as { path: string }).path).toBe("m/84'/0'/0'")
  })

  it('reports-errors-without-swallowing-them', async () => {
    for (const [method, params] of [
      ['nope', undefined],
      // INV-IPC-4: a name every object inherits is not a method. "constructor"
      // answered with the request echoed back as its result.
      ['constructor', undefined],
      ['valueOf', undefined],
      ['__proto__', undefined],
      ['network.set', { id: 'nope' }],
      // INV-NET-8: names an object inherits are not networks either.
      ['network.set', { id: 'constructor' }],
      ['network.set', { id: '__proto__' }],
      ['wallet.import', { mnemonic: 'invalid' }],
      ['wallet.xpub', { scriptType: 'nonsense' }],
      ['wallet.xpub', {}],
    ] as const) {
      const response = await call(method, params)
      expect(response.error, `${method} should report an error`).toBeDefined()
      expect(response.result).toBeUndefined()
    }
  })
})

describe('daemon.session', () => {
  // INV-SESS-1: the one sanctioned exception to INV-KEY-1, and its closure.
  it('reveals-a-generated-seed-once-then-never-again', async () => {
    await call('entropy.fromDice', { rolls: ROLLS })

    const revealed = (await call('seed.reveal')).result as { words: string[] }
    expect(revealed.words).toHaveLength(24)

    await call('seed.confirmBackup')

    // The window is closed, permanently, for this wallet.
    const after = await call('seed.reveal')
    expect(after.error).toBeDefined()
    expect(after.result).toBeUndefined()
    expect(JSON.stringify(after)).toContain('already confirmed')
  })

  // INV-SESS-2: an imported seed is never displayed. It already exists on paper.
  it('never-reveals-an-imported-seed', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })
    const response = await call('seed.reveal')
    expect(response.error).toBeDefined()
    expect(JSON.stringify(response)).not.toContain(MNEMONIC)
  })

  // INV-SESS-3: the network is fixed at creation. Changing it afterwards would
  // silently show addresses nobody funded.
  it('locks-the-network-once-a-wallet-exists', async () => {
    await call('network.set', { id: 'signet' })
    await call('wallet.import', { mnemonic: MNEMONIC })

    const response = await call('network.set', { id: 'mainnet' })
    expect(response.error).toBeDefined()
    expect(JSON.stringify(response)).toContain('fixed at wallet creation')
  })

  // INV-SESS-4: locking disposes the seed, and nothing works afterwards.
  it('locking-disposes-the-seed', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })
    expect(((await call('device.status')).result as { unlocked: boolean }).unlocked).toBe(true)

    await call('session.lock')
    const status = (await call('device.status')).result as { unlocked: boolean; hasWallet: boolean }
    expect(status.unlocked).toBe(false)
    expect(status.hasWallet).toBe(false)

    const after = await call('wallet.xpub', { scriptType: 'p2wpkh' })
    expect(after.error).toBeDefined()
  })

  // INV-SESS-5: word checking returns a verdict, never a word.
  it('checks-a-word-without-revealing-one', async () => {
    await call('entropy.fromDice', { rolls: ROLLS })
    const revealed = (await call('seed.reveal')).result as { words: string[] }
    const third = revealed.words[2]
    if (third === undefined) throw new Error('no word')

    const right = await call('seed.checkWord', { index: 2, word: third })
    expect((right.result as { correct: boolean }).correct).toBe(true)

    const wrong = await call('seed.checkWord', { index: 2, word: 'zebra' })
    expect((wrong.result as { correct: boolean }).correct).toBe(false)
    // The response carries a boolean and nothing else.
    expect(JSON.stringify(wrong)).not.toContain(third)
  })
})

describe('daemon wallet surface', () => {
  it('derives-addresses-and-a-checksummed-descriptor', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })

    const addresses = (await call('wallet.addresses', { scriptType: 'p2wpkh', count: 3 }))
      .result as { addresses: { address: string; path: string }[] }
    expect(addresses.addresses).toHaveLength(3)
    expect(addresses.addresses[0]?.address.startsWith('bc1q')).toBe(true)

    const descriptor = (await call('wallet.descriptor', { scriptType: 'p2wpkh' })).result as {
      descriptor: string
      checksum: string
    }
    expect(descriptor.descriptor).toMatch(
      /^wpkh\(\[[0-9a-f]{8}\/84'\/0'\/0'\]xpub.*\/0\/\*\)#\w{8}$/
    )
    expect(descriptor.checksum).toHaveLength(8)
  })

  // INV-ADDRV-1: verification re-derives rather than comparing a stored list.
  it('verifies-an-address-by-re-deriving-it', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })
    const addresses = (await call('wallet.addresses', { scriptType: 'p2wpkh', count: 3 }))
      .result as { addresses: { address: string; path: string }[] }
    const mine = addresses.addresses[1]?.address
    if (mine === undefined) throw new Error('no address')

    const found = (await call('wallet.verifyAddress', { address: mine })).result as {
      found: boolean
      path: string
    }
    expect(found.found).toBe(true)
    expect(found.path).toContain("84'/0'/0'")

    // Somebody else's address. The device says no rather than shrugging.
    const other = (
      await call('wallet.verifyAddress', {
        address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu',
      })
    ).result as { found: boolean }
    expect(other.found).toBe(false)
  })

  /*
   * INV-ADDRV-2. The search derives only the type the address can be, so each
   * type has to be found on both branches by that route, and text no single
   * key pays to is answered no without a search.
   */
  it('finds-every-type-searching-only-its-own', async () => {
    await call('wallet.import', { mnemonic: MNEMONIC })
    for (const scriptType of ['p2pkh', 'p2sh-p2wpkh', 'p2wpkh', 'p2tr']) {
      for (const change of [false, true]) {
        const { addresses } = (
          await call('wallet.addresses', { scriptType, change, start: 97, count: 3 })
        ).result as { addresses: { address: string; path: string }[] }
        const last = addresses[2]
        if (last === undefined) throw new Error('no address')
        const found = (await call('wallet.verifyAddress', { address: last.address })).result as {
          found: boolean
          scriptType: string
          change: boolean
          path: string
        }
        expect(found).toMatchObject({ found: true, scriptType, change })
        expect(found.path.endsWith(change ? '/1/99' : '/0/99')).toBe(true)
      }
    }
    for (const address of [
      // BIP-173's P2WSH vector, a signet address on a mainnet wallet, and text.
      'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3',
      'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx',
      'not an address',
    ]) {
      const answer = (await call('wallet.verifyAddress', { address })).result
      expect(answer).toEqual({ found: false, address, searchedTo: 100 })
    }
  })
})
