#!/usr/bin/env node
/**
 * The no-lock-in drill. INV-INTEROP-1 and INV-INTEROP-2.
 *
 * Takes the wallets the device hands out, through the same daemon calls its
 * screens make, and proves two things a user restoring without nullroute
 * relies on:
 *
 * 1. THE WORDS ARE THE WALLET. The drill derives each wallet again from its
 *    words, with OpenSSL for the seed and master key and Bitcoin Core for
 *    everything below, and requires the same receive and change addresses the
 *    device shows. Someone who types the twelve words into another wallet gets
 *    those keys, not the ones nullroute exported, so if the two ever differed
 *    the export was a different wallet. With and without a BIP-39 passphrase.
 *
 * 2. THE EXPORT IS ENOUGH. Core imports the descriptors the device exports,
 *    watch-only, finds the money, and builds the spend. The device signs it,
 *    and Core finalises and broadcasts. nullroute's part of the spend is the
 *    signature, which is the one thing a signing device is for.
 *
 * This is the most important test in the repository, and it is worth being
 * precise about why. Every other guarantee here is about nullroute behaving
 * correctly. This one is about nullroute being ABANDONABLE: if the project is
 * hit by a bus, if the code is lost, if a future version is backdoored, a user
 * with their words and a copy of Bitcoin Core still has their coins. A
 * verified wallet you cannot leave is a trap with good paperwork.
 *
 * What it does NOT cover: a mnemonic the device writes, as opposed to one it
 * is given (the words here are published test vectors, imported), the wallet
 * file sealed on the card, and coordinators other than Core.
 *
 * IT MUST NEVER VACUOUSLY PASS. Without a reachable Core this exits non-zero
 * and says so. A drill that quietly skipped would put a green tick against the
 * one claim that, if false, means somebody's funds are unrecoverable.
 *
 * VERSIONS THIS HAS ACTUALLY BEEN RUN AGAINST, because "works with Bitcoin
 * Core" is not one claim. CI pins 28.0; the quorum drill below was written and
 * verified against 31.1.0. Those two have already disagreed once in this file:
 * `walletcreatefundedpsbt` on 31 refuses to invent a change address where 28
 * would, so the drill passed in CI and failed the first time anybody ran it
 * locally. The version is printed on every run for that reason.
 *
 * Run: make test-recovery-drill
 * Needs: bitcoind on regtest. In CI it is fetched and started by the workflow.
 * Locally:
 *   bitcoind -regtest -fallbackfee=0.0002 -rpcuser=nullroute -rpcpassword=drill
 */

import { spawnSync } from 'node:child_process'
import { createECDH, createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { base58 } from '@scure/base'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const RPC_URL = process.env['BITCOIN_RPC_URL'] ?? 'http://127.0.0.1:18443'
const RPC_USER = process.env['BITCOIN_RPC_USER'] ?? 'nullroute'
const RPC_PASSWORD = process.env['BITCOIN_RPC_PASSWORD'] ?? 'drill'

/** A wallet nobody should ever fund. The all-zeros BIP-39 vector. */
const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

/**
 * A BIP-39 passphrase with a character NFKD changes.
 *
 * The precomposed é (U+00E9) becomes e followed by a combining acute accent
 * before it is hashed. A device that skipped the normalisation would derive a
 * different wallet from the one any other BIP-39 wallet derives from the same
 * words and the same typed passphrase, and an ASCII passphrase would never
 * show it.
 */
const PASSPHRASE = 'drill passphrase, café'

/**
 * Two more published vectors, so a quorum has three DISTINCT keys.
 *
 * A 2-of-3 built from one seed three times is not a 2-of-3, and it would pass a
 * drill written carelessly: the addresses derive, Core imports them, and the
 * one device signs twice. These are the other two BIP-39 test vectors, chosen
 * for the same reason as the first: published, worthless, and unmistakable in a
 * block explorer if anybody ever points this at a real chain by accident.
 */
const COSIGNER_MNEMONICS = [
  'legal winner thank year wave sausage worth useful legal winner thank yellow',
  'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
]

/**
 * Script types drilled. All four the device will hand you.
 *
 * Taproot was absent for a long time, with a comment here saying signing one
 * "needs taproot PSBT fields the drill does not build yet". That was wrong in
 * two ways. This drill does not build the PSBT at all: Core does, with
 * `walletcreatefundedpsbt`, and Core populates the taproot fields when the
 * descriptor is tr(). And the signing path already handled taproot, because it
 * passes AUX_RAND to a library that does. Nobody had tried it.
 *
 * The gap mattered: the device hands out p2tr addresses, so an address type it
 * will happily give you had no proof that anybody could recover from it. That
 * is exactly the claim INV-INTEROP-1 makes.
 */
const SCRIPT_TYPES = ['p2wpkh', 'p2sh-p2wpkh', 'p2pkh', 'p2tr']

/** BIP-44, 49, 84 and 86 accounts on a test network: coin type 1, account 0. */
const ACCOUNT_PATH = {
  p2pkh: "44'/1'/0'",
  'p2sh-p2wpkh': "49'/1'/0'",
  p2wpkh: "84'/1'/0'",
  p2tr: "86'/1'/0'",
}

/** BIP-48's native segwit multisig account on a test network. */
const QUORUM_KEY_PATH = "48'/1'/0'/2'"

/** How many receive and change addresses each comparison covers. */
const COUNT = 5

let rpcId = 0

async function rpc(method, params = [], wallet) {
  const url = wallet === undefined ? RPC_URL : `${RPC_URL}/wallet/${wallet}`
  const auth = Buffer.from(`${RPC_USER}:${RPC_PASSWORD}`).toString('base64')

  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Basic ${auth}` },
      body: JSON.stringify({ jsonrpc: '1.0', id: `drill-${String(++rpcId)}`, method, params }),
    })
  } catch (err) {
    throw new Error(
      `Could not reach Bitcoin Core at ${RPC_URL}: ${err.message}\n\n` +
        `  The recovery drill proves that a wallet made here is recoverable with\n` +
        `  Core alone. It cannot be simulated, and it is not allowed to pass\n` +
        `  without running, so this is a failure rather than a skip.\n\n` +
        `  Start one:\n` +
        `    bitcoind -regtest -daemon -fallbackfee=0.0002 \\\n` +
        `      -rpcuser=${RPC_USER} -rpcpassword=${RPC_PASSWORD} -rpcport=18443\n`,
      { cause: err }
    )
  }

  const text = await response.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw new Error(`Bitcoin Core returned non-JSON for ${method}: ${text.slice(0, 200)}`)
  }
  if (body.error !== null && body.error !== undefined) {
    throw new Error(`${method} failed: ${JSON.stringify(body.error)}`)
  }
  return body.result
}

/** A descriptor with the checksum Core computes for it. */
async function checksummed(descriptor) {
  const info = await rpc('getdescriptorinfo', [descriptor])
  return `${descriptor}#${String(info.checksum)}`
}

/** Core's addresses 0 to COUNT - 1 for a descriptor without a checksum. */
async function coreDerives(descriptor) {
  return rpc('deriveaddresses', [await checksummed(descriptor), [0, COUNT - 1]])
}

function sameList(what, expected, actual) {
  for (let i = 0; i < COUNT; i += 1) {
    if (expected[i] === undefined || expected[i] !== actual[i]) {
      throw new Error(
        `${what} differ at index ${String(i)}.\n` +
          `  device: ${String(expected[i])}\n  other:  ${String(actual[i])}`
      )
    }
  }
}

/**
 * Ask the device, through the daemon's IPC handler.
 *
 * The same handler that answers the device's screens, built from the shipped
 * package and run in a child process, so the descriptor Core imports is the
 * one the export screen shows and the signature is the one Sign produces. The
 * wallet is imported ephemeral, so nothing is written, into a store in a
 * temporary directory that is removed afterwards. The boot attestation is a
 * stand-in, because what the lock screen reports is not what this drill tests.
 *
 * Each call gets a fresh daemon, so state carried between two calls is only
 * what the user would carry: the words, and a quorum they register again.
 */
function device(mnemonic, passphrase, calls) {
  const script = `
    import { mkdtempSync, rmSync } from 'node:fs'
    import { tmpdir } from 'node:os'
    import { join } from 'node:path'
    import { createHandler, Session, WalletStore, WalletRegistry } from '@nullroute/daemon'
    const KDF = { m: 8192, t: 1, p: 1 }
    const dir = mkdtempSync(join(tmpdir(), 'nullroute-drill-'))
    const session = new Session()
    const handle = createHandler({
      backupKdf: KDF,
      attestation: {
        rootHash: '0'.repeat(64), verityRootHash: null, specCount: 0, invariantCount: 0,
        tier: 'signer', version: 'drill', checks: [],
      },
      session,
      store: new WalletStore(dir, KDF),
      registry: new WalletRegistry(dir, KDF),
    })
    const answers = []
    try {
      await handle({ id: 'network', method: 'network.set', params: { id: 'regtest' } })
      await handle({
        id: 'import',
        method: 'wallet.import',
        params: {
          mnemonic: ${JSON.stringify(mnemonic)},
          passphrase: ${JSON.stringify(passphrase)},
          ephemeral: true,
        },
      })
      for (const [i, [method, params]] of ${JSON.stringify(calls)}.entries()) {
        answers.push(await handle({ id: String(i), method, params }))
      }
    } finally {
      session.lock()
      rmSync(dir, { recursive: true, force: true })
    }
    process.stdout.write(JSON.stringify(answers) + '\\n', () => process.exit(0))
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    throw new Error(
      `The device refused ${calls.map(([method]) => method).join(', ')}:\n${result.stderr}`
    )
  }
  return JSON.parse(result.stdout.trim())
}

/**
 * The same wallet from its words, with no nullroute code.
 *
 * BIP-39 makes the seed with PBKDF2-HMAC-SHA512 over the NFKD-normalised words,
 * salted with "mnemonic" and the normalised passphrase. BIP-32 makes the master
 * key with HMAC-SHA512 keyed "Bitcoin seed". Both run in OpenSSL here, through
 * node:crypto, where nullroute uses @noble/hashes, and so does the master
 * key's fingerprint. Everything below the master key, every hardened and
 * unhardened step and every address, Bitcoin Core derives from the extended
 * private key this returns.
 *
 * The base58 encoding is @scure/base's, as nullroute's is. Core checks the
 * checksum on the way in, so a wrong encoding would be a refusal here, never
 * a quiet mismatch.
 */
function fromWords(mnemonic, passphrase) {
  const seed = pbkdf2Sync(
    Buffer.from(mnemonic.normalize('NFKD'), 'utf8'),
    Buffer.from(`mnemonic${passphrase.normalize('NFKD')}`, 'utf8'),
    2048,
    64,
    'sha512'
  )
  const master = createHmac('sha512', 'Bitcoin seed').update(seed).digest()
  const key = master.subarray(0, 32)
  const chainCode = master.subarray(32)

  const ecdh = createECDH('secp256k1')
  ecdh.setPrivateKey(key)
  const publicKey = ecdh.getPublicKey(undefined, 'compressed')
  const fingerprint = createHash('ripemd160')
    .update(createHash('sha256').update(publicKey).digest())
    .digest()
    .subarray(0, 4)
    .toString('hex')

  // tprv, the private version for every test network: depth 0, no parent, index 0.
  const payload = Buffer.concat([
    Buffer.from('04358394', 'hex'),
    Buffer.alloc(1),
    Buffer.alloc(4),
    Buffer.alloc(4),
    chainCode,
    Buffer.alloc(1),
    key,
  ])
  const check = createHash('sha256').update(createHash('sha256').update(payload).digest()).digest()
  return { tprv: base58.encode(Buffer.concat([payload, check.subarray(0, 4)])), fingerprint }
}

/** A single-key descriptor body for a script type, around a key expression. */
function wrap(scriptType, key) {
  return scriptType === 'p2pkh'
    ? `pkh(${key})`
    : scriptType === 'p2sh-p2wpkh'
      ? `sh(wpkh(${key}))`
      : scriptType === 'p2wpkh'
        ? `wpkh(${key})`
        : `tr(${key})`
}

/** The origin a key expression names, as [fingerprint, path] with ' for hardened. */
function originOf(text) {
  const match = /\[([0-9a-f]{8})\/([0-9'h/]+)\]/.exec(text)
  if (match === null) throw new Error(`No key origin in ${text}`)
  return [match[1], match[2].replaceAll('h', "'")]
}

/**
 * The device's key at `path` is the key the words give at `path`.
 *
 * The fingerprint and path in the origin are compared as text, and the key by
 * the addresses it derives: Core derives from the exported key, and again from
 * the words' master key down the same path, and the two lists must match.
 */
async function sameKeyAsWords(what, keyExpression, path, words) {
  const [fingerprint, exportedPath] = originOf(keyExpression)
  if (fingerprint !== words.fingerprint) {
    throw new Error(
      `${what}: the device's key names master fingerprint ${fingerprint}, and the words ` +
        `give ${words.fingerprint}. A coordinator would look for this key under another seed.`
    )
  }
  if (exportedPath !== path) {
    throw new Error(`${what}: the device's key is at ${exportedPath}, not ${path}.`)
  }
  const bare = keyExpression.replace(/^\[[^\]]*\]/, '')
  sameList(
    `${what}: addresses from the device's key and from the words`,
    await coreDerives(`pkh(${bare}/0/*)`),
    await coreDerives(`pkh(${words.tprv}/${path}/0/*)`)
  )
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function ensureWallet(name, options = {}) {
  const existing = await rpc('listwallets')
  if (existing.includes(name)) return
  try {
    await rpc('createwallet', [
      name,
      options.disablePrivateKeys ?? false,
      options.blank ?? false,
      '',
      false,
      true,
      true,
    ])
  } catch (err) {
    // Already on disk from a previous run.
    if (!/already exists|Database already/i.test(err.message)) throw err
    await rpc('loadwallet', [name])
  }
}

/**
 * A suffix unique to this run, so every watch-only wallet is a fresh one.
 *
 * Re-importing a descriptor into a wallet that already holds it fails with
 * "new range must include current range", which is Core protecting a keypool
 * and is a confusing way for a drill to fail. Running against a node that has
 * seen an earlier attempt is the normal case on a developer machine, and a
 * check that only passes on a clean node is a check people learn to distrust.
 *
 * Date.now() is fine here and banned in packages/: this is a tool, and nothing
 * it produces goes into the reproducible build.
 */
const RUN = Date.now().toString(36)

/** Fund an address from the funding wallet and wait until `wallet` sees it. */
async function fund(address, wallet, what) {
  await rpc('sendtoaddress', [address, 0.5], 'drill-funding')
  await rpc(
    'generatetoaddress',
    [6, await rpc('getnewaddress', [], 'drill-funding')],
    'drill-funding'
  )
  let balance = 0
  for (let attempt = 0; attempt < 20 && balance === 0; attempt += 1) {
    balance = await rpc('getbalance', ['*', 1, true], wallet)
    if (balance === 0) await sleep(250)
  }
  if (balance <= 0) {
    throw new Error(`${what}: Core sees no balance for the imported descriptors.`)
  }
}

/** Finalise, broadcast, mine, and require the spend to confirm. */
async function broadcast(psbt, wallet, what) {
  const finalised = await rpc('finalizepsbt', [psbt])
  if (finalised.complete !== true) {
    throw new Error(
      `${what}: Core could not finalise the signed PSBT. The signatures the device ` +
        `produced are not ones Core accepts.`
    )
  }
  const txid = await rpc('sendrawtransaction', [finalised.hex])
  await rpc(
    'generatetoaddress',
    [1, await rpc('getnewaddress', [], 'drill-funding')],
    'drill-funding'
  )
  const confirmed = await rpc('gettransaction', [txid, true], wallet)
  if ((confirmed.confirmations ?? 0) < 1) {
    throw new Error(`${what}: the spend did not confirm.`)
  }
  return txid
}

/**
 * Recover from the words alone, and spend with Core alone.
 *
 * The last step of each drill, after the device has signed a spend from its
 * export. A fresh Core wallet with keys imports private descriptors built from
 * the words (fromWords, then Core's own derivation down the path), rescans,
 * finds the change that spend left behind, and sends all of it back. Core
 * signs. No nullroute code runs in this step at all, which is what a user
 * whose device is gone, or whose project is gone, would be doing.
 */
async function spendFromWords(what, receive, change, label, after) {
  const wallet = `drill-words-${label}-${RUN}`
  await ensureWallet(wallet, { blank: true })
  const imported = await rpc(
    'importdescriptors',
    [
      [
        {
          desc: await checksummed(receive),
          timestamp: 0,
          range: [0, 20],
          active: true,
          internal: false,
        },
        {
          desc: await checksummed(change),
          timestamp: 0,
          range: [0, 20],
          active: true,
          internal: true,
        },
      ],
    ],
    wallet
  )
  if (imported.some((entry) => entry.success !== true)) {
    throw new Error(
      `${what}: Core refused the descriptors from the words: ${JSON.stringify(imported)}`
    )
  }
  // The change from THIS run's device spend, not just any balance: a node
  // that has seen earlier runs holds older outputs on the same addresses, and
  // a rescan finds those too.
  const unspent = await rpc('listunspent', [], wallet)
  if (!unspent.some((output) => output.txid === after)) {
    throw new Error(
      `${what}: a Core wallet restored from the words does not see the change from the ` +
        `device's spend ${after}. The words do not lead to the wallet the device spent from.`
    )
  }
  const balance = await rpc('getbalance', [], wallet)
  const sent = await rpc('sendall', [[await rpc('getnewaddress', [], 'drill-funding')]], wallet)
  if (sent.complete !== true) {
    throw new Error(`${what}: Core, holding the words, could not sign the spend alone.`)
  }
  await rpc(
    'generatetoaddress',
    [1, await rpc('getnewaddress', [], 'drill-funding')],
    'drill-funding'
  )
  const confirmed = await rpc('gettransaction', [sent.txid], wallet)
  if ((confirmed.confirmations ?? 0) < 1) {
    throw new Error(`${what}: the spend from the words did not confirm.`)
  }
  return { balance, txid: sent.txid }
}

async function drill(scriptType, passphrase) {
  const name = passphrase === '' ? scriptType : `${scriptType}, passphrase`
  const [receive, change, receiving, changing] = device(MNEMONIC, passphrase, [
    ['wallet.descriptor', { scriptType }],
    ['wallet.descriptor', { scriptType, change: true }],
    ['wallet.addresses', { scriptType, count: COUNT }],
    ['wallet.addresses', { scriptType, change: true, count: COUNT }],
  ])
  const shown = {
    receive: receiving.addresses.map((entry) => entry.address),
    change: changing.addresses.map((entry) => entry.address),
  }

  // --- The words are the wallet -------------------------------------------
  //
  // The export names this seed and the standard account path, and the words,
  // derived without nullroute, give the addresses the device shows. Change
  // too: a wallet restored from paper that did not recognise its own change
  // would find the money and then lose track of it.
  const words = fromWords(MNEMONIC, passphrase)
  const path = ACCOUNT_PATH[scriptType]
  for (const exported of [receive.descriptor, change.descriptor]) {
    const [fingerprint, exportedPath] = originOf(exported)
    if (fingerprint !== words.fingerprint || exportedPath !== path) {
      throw new Error(
        `${name}: the export names [${fingerprint}/${exportedPath}], and the words give ` +
          `[${words.fingerprint}/${path}].`
      )
    }
  }
  sameList(
    `${name}: receive addresses from the device and from the words`,
    shown.receive,
    await coreDerives(wrap(scriptType, `${words.tprv}/${path}/0/*`))
  )
  sameList(
    `${name}: change addresses from the device and from the words`,
    shown.change,
    await coreDerives(wrap(scriptType, `${words.tprv}/${path}/1/*`))
  )

  // --- The export is enough -----------------------------------------------
  //
  // Core derives from the two descriptors the device exports, and they must
  // match what it shows. If they did not, money sent to an address the device
  // displayed would be invisible to the wallet somebody recovers with.
  sameList(
    `${name}: receive addresses from the device and from its export`,
    shown.receive,
    await rpc('deriveaddresses', [receive.descriptor, [0, COUNT - 1]])
  )
  sameList(
    `${name}: change addresses from the device and from its export`,
    shown.change,
    await rpc('deriveaddresses', [change.descriptor, [0, COUNT - 1]])
  )

  // Core imports them watch-only. BOTH branches, and marked ACTIVE: that is
  // what recovering a wallet looks like, and it has to be this way for Core
  // to build a spend at all. With only an inactive external descriptor,
  // `walletcreatefundedpsbt` on Core 31 fails with "Transaction needs a change
  // address, but we can't generate it", which is Core correctly refusing to
  // invent a destination for the remainder. Core 28, which CI pins, was more
  // forgiving, so the drill passed there and failed the first time anybody
  // ran it against a newer node.
  const watchName = `drill-${scriptType}${passphrase === '' ? '' : '-pass'}-${RUN}`
  await ensureWallet(watchName, { disablePrivateKeys: true, blank: true })
  const imported = await rpc(
    'importdescriptors',
    [
      [
        {
          desc: receive.descriptor,
          timestamp: 'now',
          range: [0, 20],
          active: true,
          internal: false,
        },
        { desc: change.descriptor, timestamp: 'now', range: [0, 20], active: true, internal: true },
      ],
    ],
    watchName
  )
  if (imported.some((entry) => entry.success !== true)) {
    throw new Error(`${name}: Core refused the export: ${JSON.stringify(imported)}`)
  }

  await fund(shown.receive[0], watchName, name)

  // Core builds the spend. change_type has to match the descriptor, because
  // Core otherwise reaches for a bech32 change address, and a wallet holding
  // only sh(wpkh()) descriptors has none to give.
  const CHANGE_TYPE = {
    p2pkh: 'legacy',
    'p2sh-p2wpkh': 'p2sh-segwit',
    p2wpkh: 'bech32',
    p2tr: 'bech32m',
  }
  const funded = await rpc(
    'walletcreatefundedpsbt',
    [
      [],
      [{ [await rpc('getnewaddress', [], 'drill-funding')]: 0.1 }],
      0,
      {
        includeWatching: true,
        subtractFeeFromOutputs: [0],
        change_type: CHANGE_TYPE[scriptType],
      },
    ],
    watchName
  )

  // The device signs it, finding its own inputs as it does for any PSBT.
  const [signed] = device(MNEMONIC, passphrase, [
    ['psbt.sign', { psbt: funded.psbt, overrideBlockingWarnings: true }],
  ])
  if (signed.inputsSigned < 1) {
    throw new Error(`${name}: the device signed nothing.`)
  }
  const txid = await broadcast(signed.psbt, watchName, name)

  const recovered = await spendFromWords(
    name,
    wrap(scriptType, `${words.tprv}/${path}/0/*`),
    wrap(scriptType, `${words.tprv}/${path}/1/*`),
    `${scriptType}${passphrase === '' ? '' : '-pass'}`,
    txid
  )

  console.log(
    `  ok      ${name.padEnd(22)} words and export give the same ${String(COUNT)} receive and ` +
      `${String(COUNT)} change addresses; spent from the export (${txid.slice(0, 12)}...), ` +
      `then ${String(recovered.balance)} from the words with Core alone (${recovered.txid.slice(0, 12)}...)`
  )
  return { name, txid }
}

/**
 * A TAPROOT quorum, as a coordinator writes one.
 *
 * assembleQuorum deliberately builds only wsh and sh(wsh), so this is not the
 * device assembling: it is the device being handed a descriptor to register,
 * derive from and sign, which is how a taproot quorum actually arrives.
 *
 * The internal key is a NUMS point with no known discrete log, which is what
 * makes this script-path only: nobody can spend it through the key path, so the
 * 2-of-3 in the leaf is the only way to move the money.
 *
 * The coordinator's checksum on the descriptor it registers comes from
 * nullroute's core package, because Core 28 cannot parse a <0;1> descriptor
 * to compute one. Core computes its own for the two single-branch descriptors
 * it imports.
 */
function coordinatorTaprootQuorum(keys, threshold) {
  const NUMS = '50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0'
  const body = `tr(${NUMS},sortedmulti_a(${String(threshold)},${keys.map((k) => `${k}/<0;1>/*`).join(',')}))`
  const script = `
    import { withChecksum } from '@nullroute/core'
    console.log(withChecksum(${JSON.stringify(body)}))
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  if (result.status !== 0) {
    throw new Error(`taproot quorum construction failed:\n${result.stderr}`)
  }
  return result.stdout.trim()
}

/** A <0;1> descriptor's receive or change branch, without a checksum. */
function branch(descriptor, index) {
  return descriptor
    .slice(0, descriptor.lastIndexOf('#'))
    .replaceAll('/<0;1>/*', `/${String(index)}/*`)
}

/**
 * The drill that matters most for a fleet.
 *
 * INV-INTEROP-2. A quorum is recoverable from its descriptor, and its threshold
 * is the one that was asked for.
 *
 * A 2-of-3 CANNOT BE REBUILT FROM MNEMONICS. Holding all three seed phrases is
 * not enough: the other keys, the threshold and the script type live only in
 * the descriptor. So the single-signature drill above, which proves a mnemonic
 * plus Core recovers a wallet, proves nothing at all about a quorum. What the
 * words do give is each cosigner's key, and that is checked: every key the
 * devices hand over is the key its words give at BIP-48's path.
 *
 * THREE DISTINCT SEEDS, and that is not a detail. A 2-of-3 assembled from one
 * seed three times derives, imports and signs perfectly, and is a 1-of-1 with
 * extra steps. The drill would have passed.
 *
 * TWO DIFFERENT DEVICES SIGN, sequentially, exactly as a fleet does it: each
 * registers the quorum, the first signs and hands the partial PSBT on, the
 * second signs the same PSBT, and only then does Core finalise.
 *
 * Core does all the recovery: Core derives the addresses, Core builds the
 * spend, Core finalises and broadcasts. nullroute assembles the wsh descriptor
 * and produces two signatures.
 */
async function drillQuorum(kind) {
  const mnemonics = [MNEMONIC, ...COSIGNER_MNEMONICS]
  const keys = []
  for (const [index, mnemonic] of mnemonics.entries()) {
    const [ours] = device(mnemonic, '', [['multisig.ourKey', {}]])
    await sameKeyAsWords(
      `quorum: cosigner ${String(index + 1)}`,
      ours.keyExpression,
      QUORUM_KEY_PATH,
      fromWords(mnemonic, '')
    )
    keys.push(ours)
  }

  // Three distinct seeds produce three distinct fingerprints. Asserted rather
  // than assumed, because the failure it guards against is a drill that looks
  // like it tests a quorum and tests one key.
  const fingerprints = new Set(keys.map((key) => key.masterFingerprint))
  if (fingerprints.size !== 3) {
    throw new Error(
      `quorum: the three cosigners share a key. ${String(fingerprints.size)} distinct ` +
        `fingerprints among three mnemonics means this drill would be testing a 1-of-1.`
    )
  }

  // wsh is what the device ASSEMBLES, through the call Build a quorum makes.
  // A taproot quorum arrives from a coordinator instead.
  const expressions = keys.map((key) => key.keyExpression)
  const descriptor =
    kind === 'tr'
      ? coordinatorTaprootQuorum(expressions, 2)
      : device(MNEMONIC, '', [
          ['multisig.assemble', { threshold: 2, keys: expressions.map((key) => `${key}/<0;1>/*`) }],
        ])[0].descriptor
  const receive = await checksummed(branch(descriptor, 0))
  const change = await checksummed(branch(descriptor, 1))

  // The device registers it and shows its addresses, and Core derives the same
  // ones from the descriptor, receive and change.
  const [, receiving, changing] = device(MNEMONIC, '', [
    ['multisig.register', { descriptor }],
    ['multisig.addresses', { descriptor, count: COUNT }],
    ['multisig.addresses', { descriptor, change: true, count: COUNT }],
  ])
  const shown = receiving.addresses.map((entry) => entry.address)
  sameList(
    'quorum: receive addresses from the device and from Core',
    shown,
    await rpc('deriveaddresses', [receive, [0, COUNT - 1]])
  )
  sameList(
    'quorum: change addresses from the device and from Core',
    changing.addresses.map((entry) => entry.address),
    await rpc('deriveaddresses', [change, [0, COUNT - 1]])
  )

  // --- Core imports the quorum as watch-only -------------------------------
  const watchName = `drill-quorum-${kind}-${RUN}`
  await ensureWallet(watchName, { disablePrivateKeys: true, blank: true })
  const imported = await rpc(
    'importdescriptors',
    [
      [
        { desc: receive, timestamp: 'now', range: [0, 20], active: true, internal: false },
        { desc: change, timestamp: 'now', range: [0, 20], active: true, internal: true },
      ],
    ],
    watchName
  )
  if (imported.some((entry) => entry.success !== true)) {
    throw new Error(`quorum: Core refused the descriptor: ${JSON.stringify(imported)}`)
  }

  await fund(shown[0], watchName, 'quorum')

  // --- Core builds the spend ----------------------------------------------
  const funded = await rpc(
    'walletcreatefundedpsbt',
    [
      [],
      [{ [await rpc('getnewaddress', [], 'drill-funding')]: 0.1 }],
      0,
      {
        includeWatching: true,
        subtractFeeFromOutputs: [0],
        // P2WSH is bech32; a taproot quorum pays to bech32m.
        change_type: kind === 'tr' ? 'bech32m' : 'bech32',
      },
    ],
    watchName
  )

  // --- Two DIFFERENT devices sign, one after the other ---------------------
  //
  // Each registers the quorum and signs whatever of the PSBT is its own, as a
  // device does. It is not told which inputs or paths to sign: handing it
  // every path would let one seed appear to satisfy the quorum, which is the
  // thing being disproved.
  let psbt = funded.psbt
  for (const index of [0, 1]) {
    const [, signed] = device(mnemonics[index], '', [
      ['multisig.register', { descriptor }],
      ['psbt.sign', { psbt, overrideBlockingWarnings: true }],
    ])
    if (signed.inputsSigned < 1) {
      throw new Error(`quorum: cosigner ${String(index + 1)} signed nothing.`)
    }
    psbt = signed.psbt

    // INV-INTEROP-2. After ONE signature a 2-of-3 must not finalise. If it
    // does, the threshold is not what the descriptor says and one device can
    // spend the money.
    if (index === 0) {
      const early = await rpc('finalizepsbt', [psbt])
      if (early.complete === true) {
        throw new Error(
          'quorum: Core finalised a 2-of-3 after ONE signature. The threshold in the ' +
            'descriptor is not the one that was asked for, and one device can spend this money.'
        )
      }
    }
  }

  const txid = await broadcast(psbt, watchName, 'quorum')

  // --- Cosigners 2 and 3 recover from their words, with Core alone ---------
  //
  // The descriptor with their two account keys replaced by the extended
  // private keys their words give, and cosigner 1's public key as the device
  // exported it. Any two of three must be able to move the money without
  // nullroute, and not the two that happened to sign above.
  let held = descriptor.slice(0, descriptor.lastIndexOf('#'))
  for (const index of [1, 2]) {
    const exported = `${expressions[index]}/<0;1>/*`
    if (!held.includes(exported)) {
      throw new Error(
        `quorum: cosigner ${String(index + 1)}'s key is not in the descriptor as exported.`
      )
    }
    held = held.replace(
      exported,
      `${fromWords(mnemonics[index], '').tprv}/${QUORUM_KEY_PATH}/<0;1>/*`
    )
  }
  const recovered = await spendFromWords(
    'quorum',
    branch(`${held}#`, 0),
    branch(`${held}#`, 1),
    `quorum-${kind}`,
    txid
  )

  const name = kind === 'tr' ? '2-of-3 tr' : '2-of-3 wsh'
  console.log(
    `  ok      ${name.padEnd(22)} 3 keys match their words, ${String(COUNT)} receive and ` +
      `${String(COUNT)} change addresses match Core; 2 devices signed (${txid.slice(0, 12)}...), ` +
      `then cosigners 2 and 3 spent ${String(recovered.balance)} from their words with Core alone ` +
      `(${recovered.txid.slice(0, 12)}...)`
  )
  return { name, txid }
}

async function main() {
  console.log('\nnullroute recovery drill (INV-INTEROP-1, INV-INTEROP-2)\n')

  const info = await rpc('getblockchaininfo')
  if (info.chain !== 'regtest') {
    throw new Error(
      `Refusing to drill against chain "${info.chain}". This funds and spends coins and ` +
        `must only ever run on regtest.`
    )
  }
  const version = await rpc('getnetworkinfo')
  console.log(`  Bitcoin Core ${String(version.subversion ?? version.version)} on regtest\n`)

  // A funding wallet with keys, distinct from every watch-only wallet under
  // test, so nothing in the recovery path can accidentally borrow its keys.
  await ensureWallet('drill-funding')
  const height = (await rpc('getblockchaininfo')).blocks
  if (height < 101) {
    await rpc(
      'generatetoaddress',
      [101 - height + 1, await rpc('getnewaddress', [], 'drill-funding')],
      'drill-funding'
    )
  }

  const results = []
  for (const passphrase of ['', PASSPHRASE]) {
    for (const scriptType of SCRIPT_TYPES) {
      results.push(await drill(scriptType, passphrase))
    }
  }

  // The quorums, last, because they are the longest and the ones whose failure
  // is most informative once the simple cases are known to work.
  results.push(await drillQuorum('wsh'))
  results.push(await drillQuorum('tr'))

  console.log(
    `\n  ${String(results.length)} of ${String(results.length)} wallets: the words give the ` +
      `device's addresses, Core spent from its export, and Core alone spent from the words.`
  )

  console.log('recovery drill passed\n')
}

main().catch((err) => {
  console.error(`\nrecovery drill FAILED\n\n${err.message}\n`)
  process.exit(1)
})
