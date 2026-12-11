/**
 * The IPC method table and a request for each method that gets past its
 * validation, shared by the INV-KEY-1 search in ipc.test.ts and the IPC fuzz
 * test, so the two cannot drift apart.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { base64, base64urlnopad } from '@scure/base'
import { withChecksum } from '@nullroute/core'

export const MNEMONIC =
  'legal winner thank year wave sausage worth useful legal winner thank yellow'
export const PASSPHRASE = 'TREZOR'
export const ROLLS = '142536'.repeat(17)
/**
 * A quorum this wallet holds no key in, which every multisig method reads.
 * Checksummed here rather than written out: a stale written checksum sent
 * every multisig method's request back at the parser, and neither test that
 * reads these requests reached a multisig method's body.
 */
export const DESCRIPTOR = withChecksum(
  "wsh(sortedmulti(2,[73c5da0a/48'/0'/0'/2']xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj/<0;1>/*,[aabbccdd/48'/0'/0'/2']xpub6ERApfZwUNrhLCkDtcHTcxd75RbzS1ed54G1LkBUHQVHQKqhMkhgbmJbZRkrgZw4koxb5JaHWkY4ALHY2grBGRjaDMzQLcgJvLJuZZvRcEL/<0;1>/*))"
)

/**
 * The daemon's method table, read from source at test time.
 *
 * The same enumeration tools/checks/check-ipc-reachable.mjs uses. Read rather
 * than listed, so a method added to the daemon cannot quietly escape the
 * INV-KEY-1 search below: it arrives here with no fixture and fails by name.
 */
export function declaredMethods(): string[] {
  const dir = join(import.meta.dirname, '../../src/ipc/methods')
  const names = new Set<string>()
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.ts')) continue
    const source = readFileSync(join(dir, file), 'utf8')
    for (const match of source.matchAll(/^\s*'([a-z][\w]*\.[\w.]+)':\s*(?:async\s*)?\(/gm)) {
      if (match[1] !== undefined) names.add(match[1])
    }
  }
  const found = [...names].sort()
  // A parse that matches nothing would turn this whole test into a no-op that
  // reports success, which is the failure this file exists to prevent.
  if (found.length < 40) {
    throw new Error(
      `Only ${String(found.length)} IPC methods were found in ${dir}. The shape this ` +
        `enumeration reads has changed, and INV-KEY-1 would be checked on almost nothing.`
    )
  }
  return found
}

/**
 * What to send each method, so every one of them is actually reached.
 *
 * Arguments are chosen to get PAST validation and into the body, since a method
 * that throws on a missing parameter never runs the code that could leak. Most
 * of these still fail here, because this daemon is started without a store or a
 * registry, and that is wanted: an error message is a serialisation route.
 */
export const PARAMS: Record<string, Record<string, unknown> | undefined> = {
  'attestation.get': undefined,
  'device.status': undefined,
  'device.identity': undefined,
  'device.setIdentity': { name: 'The attic Pi', colour: 'teal' },
  'device.setTheme': { theme: 'dark' },
  'network.get': undefined,
  'network.set': { id: 'signet' },
  'entropy.account': { rolls: ROLLS },
  'entropy.fromDice': { rolls: ROLLS },
  'entropy.fromMachine': { acknowledged: true },
  'entropy.health': undefined,
  'entropy.rollDice': { count: 10 },
  'mnemonic.validate': { mnemonic: MNEMONIC },
  'wallet.import': { mnemonic: MNEMONIC, passphrase: PASSPHRASE },
  'wallet.fingerprint': undefined,
  'wallet.xpub': { scriptType: 'p2wpkh' },
  'wallet.descriptor': { scriptType: 'p2wpkh' },
  'wallet.addresses': { scriptType: 'p2wpkh', count: 3 },
  'wallet.verifyAddress': { address: 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu' },
  'descriptor.parse': { descriptor: DESCRIPTOR },
  'seed.reveal': undefined,
  'seed.confirmBackup': undefined,
  'seed.checkPositions': undefined,
  'seed.checkWord': { index: 0, word: 'legal' },
  'seed.checkPaper': { words: ['legal', 'winner'] },
  'psbt.review': { psbt: 'cHNidP8BAHUCAAAAAQ==' },
  'psbt.sign': { psbt: 'cHNidP8BAHUCAAAAAQ==' },
  'multisig.ourKey': undefined,
  'multisig.review': { descriptor: DESCRIPTOR },
  'multisig.register': { descriptor: DESCRIPTOR },
  'multisig.registrations': undefined,
  'multisig.forget': { checksum: '8rf6pq2t' },
  'multisig.labelCosigner': { checksum: '8rf6pq2t', xpub: 'xpub', label: 'The attic Pi' },
  'multisig.assemble': { threshold: 2, keys: ['a', 'b'] },
  'multisig.importFile': { text: '{}' },
  'multisig.exportBundle': { descriptor: DESCRIPTOR },
  'multisig.addresses': { descriptor: DESCRIPTOR, change: false, start: 0, count: 2 },
  'multisig.verifyAddress': { descriptor: DESCRIPTOR, address: 'bc1q' },
  'message.review': { message: 'hello' },
  'message.sign': { message: 'hello', scriptType: 'p2wpkh', index: 0 },
  'message.verify': { address: 'bc1q', message: 'hello', signature: 'AA==' },
  'labels.import': { text: '{"type":"addr","ref":"bc1q","label":"Rent"}' },
  'labels.export': { labels: [] },
  'bip85.derive': { application: 'mnemonic', index: 0, size: 12 },
  'store.status': undefined,
  'store.create': { passphrase: PASSPHRASE },
  'store.unlock': { passphrase: PASSPHRASE },
  'store.destroy': undefined,
  'wallets.list': undefined,
  'wallets.create': { label: 'Cold', colour: 'teal', passphrase: PASSPHRASE },
  'wallets.unlock': { id: 'aaaaaaaaaaaaaaaa', passphrase: PASSPHRASE },
  'wallets.rename': {
    id: 'aaaaaaaaaaaaaaaa',
    label: 'Cold',
    colour: 'teal',
    passphrase: PASSPHRASE,
  },
  'wallets.passphrase': { id: 'aaaaaaaaaaaaaaaa', oldPassphrase: PASSPHRASE, newPassphrase: 'x' },
  'wallets.destroy': { id: 'aaaaaaaaaaaaaaaa' },
  'wallets.forget': { id: 'aaaaaaaaaaaaaaaa' },
  'backup.create': {
    passphrase: PASSPHRASE,
    includeSeed: true,
    walletPassphrase: PASSPHRASE,
    label: 'Cold',
  },
  'backup.describe': { backup: '{}' },
  'backup.restore': { backup: '{}', passphrase: PASSPHRASE },
  'session.heartbeat': undefined,
  // Last on purpose: it closes the wallet the rest of these need.
  'session.lock': undefined,
}

/**
 * Ways a JSON response can carry bytes: base64 with and without padding, the
 * URL-safe alphabet, and the array and object shapes JSON.stringify gives a
 * byte array. Twelve bytes of each is plenty to be unmistakable.
 */
export function leakForms(bytes: Uint8Array): readonly (readonly [string, string])[] {
  const head = bytes.subarray(0, 12)
  const b64 = base64.encode(bytes)
  return [
    ['base64', b64.slice(0, 16)],
    ['base64url', base64urlnopad.encode(bytes).slice(0, 16)],
    ['a JSON array', JSON.stringify(Array.from(head)).slice(0, -1)],
    ['a JSON object', JSON.stringify(Object.fromEntries(Array.from(head).entries())).slice(0, -1)],
  ]
}
