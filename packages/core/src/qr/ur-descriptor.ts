/**
 * A quorum's descriptor, read from the UR Sparrow shows for it.
 *
 * Spec: core.qr.ur-descriptor
 *
 * WHY THIS EXISTS. Registering a quorum on this device means getting its
 * descriptor onto it, and the camera is the way in. Sparrow shows a multisig
 * wallet's descriptor (Settings, Show descriptor QR) as a UR `crypto-output`
 * unless every signer in it is one Sparrow knows reads BBQr, and the scanner
 * read every UR as a PSBT, so that QR was refused as not being one. This
 * writes the UR as the descriptor text it stands for, which then goes through
 * the same review as a descriptor pasted in.
 *
 * WHAT IS READ. BCR-2020-010 version 1: script tags (sh 400, wsh 401) around
 * a multisig tag (multi 406, sortedmulti 407) around {1: threshold, 2: [key]},
 * with every key an hdkey read as ur-keys.ts reads a cosigner's: its origin,
 * its rebuilt xpub, its children. Only quorums: sh, wsh and sh(wsh) around
 * multi or sortedmulti, which is what Sparrow writes for a multisig wallet
 * (Sparrow d61b2a6, SettingsController.getUROutputDescriptor, lines 411 to
 * 431). A single-key output, a raw key and anything else is refused by name.
 *
 * KEYS WITH NOTHING AFTER THEM ARE THE ACCOUNT, RECEIVE AND CHANGE. Sparrow
 * writes each cosigner as its account key alone, with no children
 * (getCryptoHDKey, line 471, passes none), and reads such a UR back as an
 * account wallet with receive and change branches (QRScanDialog lines 599 to
 * 615 pass no child derivation). Written as given, that is a quorum of one
 * address per key, which registration refuses (INV-MULTI-15). So when no key
 * has children, every key is given `/<0;1>/*`, the rule Build a quorum
 * applies to a bare account key (INV-ASM-4). Where any key has children,
 * every key is written as given, and review judges the result.
 *
 * `multi` stays `multi`. Sparrow reads both as sorted; this writes what the UR
 * says, as Core does, and review shows which it is.
 *
 * THE CHECKSUM IS COMPUTED HERE, because a UR carries none: its CRC-32, per
 * part, is what guards the transcription, as the eight characters after `#`
 * do for text. Review requires one (reviewRegistration), and a checksum over
 * the decoded text is what the user then compares across devices.
 */

import { withChecksum } from '../descriptor/checksum.js'
import { UrError } from './ur.js'
import {
  HDKEY,
  keyExpression,
  map,
  only,
  readCbor,
  readKey,
  uint32,
  untag,
  type Item,
} from './ur-keys.js'

/** The script tags a quorum sits in, and what each is written as. */
const WRAPPERS: ReadonlyMap<number, string> = new Map([
  [400, 'sh'],
  [401, 'wsh'],
])

const MULTISIG: ReadonlyMap<number, string> = new Map([
  [406, 'multi'],
  [407, 'sortedmulti'],
])

/** BCR-2020-010's other script tags, named in a refusal. */
const OTHER: ReadonlyMap<number, string> = new Map([
  [402, 'pk'],
  [403, 'pkh'],
  [404, 'wpkh'],
  [405, 'combo'],
  [307, 'addr'],
  [408, 'raw'],
  [409, 'tr'],
  [410, 'cosigner'],
])

const ECKEY = [306, 40306]

/** The nestings a quorum's descriptor can take here. */
const SHAPES = ['sh', 'wsh', 'sh(wsh']

const BOTH_BRANCHES = '/<0;1>/*'

/** The UR types that carry a quorum's descriptor. */
export const DESCRIPTOR_UR_TYPES: readonly string[] = ['crypto-output']

/**
 * The descriptor a `crypto-output` UR carries, as text with its checksum.
 *
 * Throws `UrError` naming what is wrong rather than returning something
 * partial.
 */
export function descriptorFromUr(ur: { readonly type: string; readonly cbor: Uint8Array }): string {
  if (!DESCRIPTOR_UR_TYPES.includes(ur.type)) {
    throw new UrError(`That UR holds ${ur.type}, not a descriptor.`)
  }
  let inner: Item = readCbor(ur.cbor)
  const scripts: string[] = []
  while (inner.kind === 'tag') {
    const script = WRAPPERS.get(inner.tag)
    if (script === undefined) break
    scripts.push(script)
    inner = inner.value
  }
  const shape = scripts.join('(')
  const multisig = inner.kind === 'tag' ? MULTISIG.get(inner.tag) : undefined
  if (inner.kind !== 'tag' || multisig === undefined || !SHAPES.includes(shape)) {
    const named = inner.kind === 'tag' ? (OTHER.get(inner.tag) ?? multisig) : undefined
    const held =
      `${[...scripts, named ?? 'something else'].join('(')}(...)` + ')'.repeat(scripts.length)
    throw new UrError(
      `That UR describes ${held}, not a multisig quorum in sh, wsh or sh(wsh). ` +
        "On the computer, show the multisig wallet's descriptor."
    )
  }

  const fields = map(inner.value, 'multisig')
  only(fields, [1, 2], 'multisig')
  const threshold = uint32(fields.get(1), 'threshold')
  const list = fields.get(2)
  if (threshold === undefined || list?.kind !== 'array' || list.value.length === 0) {
    throw new UrError("That UR's quorum has no threshold or no keys.")
  }
  const keys = list.value.map((item) => {
    if (item.kind === 'tag' && ECKEY.includes(item.tag)) {
      throw new UrError(
        "That UR's quorum has a single public key in it, not an extended key, so it has one " +
          'address and no wallet to register.'
      )
    }
    return readKey(untag(item, HDKEY, 'key', false))
  })
  const bare = keys.every((key) => key.children === '')
  const written = keys.map((key) => `${keyExpression(key)}${bare ? BOTH_BRANCHES : ''}`)

  const open = scripts.map((script) => `${script}(`).join('')
  const close = ')'.repeat(scripts.length + 1)
  return withChecksum(`${open}${multisig}(${String(threshold)},${written.join(',')}${close}`)
}
