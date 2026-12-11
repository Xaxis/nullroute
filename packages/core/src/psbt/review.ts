/**
 * PSBT review: turning a transaction into something a person can check.
 *
 * Spec: core.psbt.review
 *
 * The screen is the trust anchor. A user who reads it carefully must not be
 * defrauded, and every decision in this module follows from that sentence.
 *
 * The two rules that matter most are about what this module REFUSES to take on
 * trust:
 *
 *   1. An output is `change` only if its address re-derives from a registered
 *      descriptor at a valid change path and matches exactly. A PSBT can claim
 *      anything about its outputs. Believing it is how a user signs away their
 *      balance to an attacker's address that was labelled "change".
 *
 *   2. A sighash flag other than SIGHASH_ALL (or SIGHASH_DEFAULT for taproot)
 *      is refused. Those flags exist and have uses, but a signature that does
 *      not commit to the outputs is a signature over a transaction that can
 *      still be rewritten, and no ordinary user has asked for that.
 *
 * Amounts are bigint throughout. Satoshis exceed what a double represents
 * exactly at 2^53, which is only 90 million BTC, but a rounding error in a fee
 * calculation is not something to leave to chance.
 */

import * as btc from '@scure/btc-signer'
import { hex } from '@scure/base'
import { type Network } from '../network/networks.js'
import { signatureProgress, type SignatureProgress } from './quorum.js'
import { addressFromScript, undefinedWitnessVersion } from './parse.js'

export class PsbtError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PsbtError'
  }
}

/** How an output was classified, and why. */
export type OutputKind = 'payment' | 'change'

export interface ReviewedOutput {
  readonly index: number
  readonly address: string | undefined
  /**
   * The scriptPubKey in full, as lowercase hex. What an output with no address
   * form is shown by: SP-REV-5 requires the script there, and this field did
   * not exist, so the screen could only say that a script was there.
   */
  readonly script: string
  readonly amountSats: bigint
  readonly kind: OutputKind
  /** The path the change check matched, when it did. Shown so it is checkable. */
  readonly changePath?: string
  /**
   * Why this is not change, when the PSBT suggested it might be. Present when
   * the PSBT carried derivation data that did not verify.
   */
  readonly changeRejectedBecause?: string
}

export interface ReviewedInput {
  readonly index: number
  readonly txid: string
  readonly vout: number
  readonly amountSats: bigint
  readonly sighashType: number | undefined
  readonly derivationPath?: string
}

/** Sighash flags, named. Displayed in words rather than as a hex constant. */
export const SIGHASH_ALL = 0x01
export const SIGHASH_NONE = 0x02
export const SIGHASH_SINGLE = 0x03
export const SIGHASH_ANYONECANPAY = 0x80
/** Taproot's default, which commits to everything and is encoded as absent. */
export const SIGHASH_DEFAULT = 0x00

export interface SighashVerdict {
  readonly type: number
  readonly name: string
  /** Plain language, not a constant. What this signature does and does not commit to. */
  readonly meaning: string
  readonly acceptable: boolean
}

/**
 * Whether Bitcoin defines a sighash type: DEFAULT (BIP-341, taproot only),
 * ALL, NONE, SINGLE, and each of the last three with ANYONECANPAY. Any other
 * value is refused by the key library and by every node's standardness rules.
 */
export function isDefinedSighash(value: number): boolean {
  return value === SIGHASH_DEFAULT || [1, 2, 3].includes(value & ~SIGHASH_ANYONECANPAY)
}

/**
 * Describe a sighash flag in terms a person can act on.
 *
 * The names are hex constants and mean nothing to most people. What a user
 * needs to know is which parts of the transaction their signature does not
 * cover, because that is what an attacker would change afterwards.
 */
export function describeSighash(type: number | undefined): SighashVerdict {
  const value = type ?? SIGHASH_DEFAULT
  /*
   * A value Bitcoin does not define is named as itself. The base used to be
   * read from the low five bits, so 0x41, Bitcoin Cash's FORKID bit on ALL,
   * was named SIGHASH_ALL and described as committing to every output, and
   * then refused: the review contradicted itself on the one screen a user is
   * asked to read before signing (INV-PSBT-29).
   *
   * WHAT SUCH A SIGNATURE WOULD BE depends on the script, and the text says
   * both rather than the worse. Taproot fails it by consensus (BIP-341, and
   * Bitcoin Core's SignatureHashSchnorr). Older scripts hash it as ALL, NONE
   * or SINGLE by its low five bits, and refuse it only under STRICTENC, which
   * is in Core's standard flags and not its mandatory ones: a valid signature,
   * which default nodes will not relay. A value over one byte fits in no
   * signature, whose type is its last byte.
   */
  if (!isDefinedSighash(value)) {
    return {
      type: value,
      name: `0x${value.toString(16)}`,
      meaning:
        value > 0xff
          ? 'This is not a sighash type Bitcoin defines, and it does not fit in the one byte ' +
            'a signature has for its type, so no valid signature can use it.'
          : 'This is not a sighash type Bitcoin defines. Taproot rejects a signature that ' +
            'uses it, and on older scripts such a signature is non-standard: Bitcoin Core ' +
            'will not relay the transaction.',
      acceptable: false,
    }
  }
  const anyoneCanPay = (value & SIGHASH_ANYONECANPAY) !== 0
  const base = value & 0x1f

  if (value === SIGHASH_DEFAULT) {
    return {
      type: value,
      name: 'SIGHASH_DEFAULT',
      meaning: 'This signature commits to every input and every output.',
      acceptable: true,
    }
  }
  if (value === SIGHASH_ALL) {
    return {
      type: value,
      name: 'SIGHASH_ALL',
      meaning: 'This signature commits to every input and every output.',
      acceptable: true,
    }
  }

  const parts: string[] = []
  /*
   * SIGHASH_ALL with ANYONECANPAY set, which is 0x81 and by far the commonest
   * ANYONECANPAY there is.
   *
   * The two exits above match on the WHOLE byte, so they only catch a bare
   * 0x01. With the high bit set the value is 0x81, it fell past both, and the
   * chain below had no branch for base 0x01: the device told the user "this
   * signature uses a sighash flag nullroute does not recognise" and named it
   * "0x81 | ANYONECANPAY". It recognises it perfectly well, and this is the
   * transaction review screen, which is the one thing on the device a user is
   * asked to read before authorising a spend. A hex fault code there reads as
   * a malfunction rather than as a property of the transaction.
   *
   * "Every output" rather than "every input and every output", because that is
   * what ANYONECANPAY changes: this signature covers all the outputs and only
   * its own input, which is why the clause below is true and worth saying.
   */
  if (base === SIGHASH_ALL) {
    parts.push('This signature commits to every output')
  } else if (base === SIGHASH_NONE) {
    parts.push(
      'This signature does NOT commit to the outputs, so where the money goes can be changed after you sign'
    )
  } else {
    parts.push(
      'This signature commits to only ONE output, so the others can be changed after you sign'
    )
  }
  if (anyoneCanPay) {
    parts.push('and other inputs can be added')
  }

  const names: string[] = []
  if (base === SIGHASH_ALL) names.push('SIGHASH_ALL')
  else if (base === SIGHASH_NONE) names.push('SIGHASH_NONE')
  else names.push('SIGHASH_SINGLE')
  if (anyoneCanPay) names.push('ANYONECANPAY')

  return {
    type: value,
    name: names.join(' | '),
    meaning: `${parts.join(', ')}.`,
    acceptable: false,
  }
}

export interface FeeSummary {
  readonly feeSats: bigint
  readonly totalInSats: bigint
  readonly totalOutSats: bigint
  readonly vsize: number
  /** Rounded down to two places, computed in integer arithmetic. */
  readonly satsPerVbyte: number
  /** Fee as a percentage of what is being spent, to one decimal place. */
  readonly percentOfSpend: number
}

export interface ReviewWarning {
  readonly kind:
    | 'sighash'
    | 'high-fee'
    | 'high-fee-rate'
    | 'unknown-fields'
    | 'not-replaceable'
    | 'locktime'
    | 'locktime-not-enforced'
    | 'relative-locktime'
    | 'no-change-verified'
    | 'unverified-amount'
    | 'address-reuse'
    | 'undefined-witness-version'
  readonly message: string
  /** True when the device will refuse to sign rather than merely warn. */
  readonly blocking: boolean
  /**
   * True when no override lifts it, so the signer refuses whatever the user
   * chooses and the screen offers none. Set only for a sighash type Bitcoin
   * does not define (INV-PSBT-29).
   */
  readonly final?: true
}

/**
 * A BIP-68 relative lock consensus enforces on one input (INV-PSBT-21).
 *
 * The same values the warning's words are built from, returned as data so a
 * conformance adapter reports what the screen says without parsing a sentence
 * (SP-REV-15).
 */
export interface RelativeLock {
  readonly input: number
  /** Blocks, or seconds of median time past, counted in 512 second steps. */
  readonly kind: 'blocks' | 'seconds'
  readonly value: number
}

export interface Review {
  readonly inputs: readonly ReviewedInput[]
  readonly outputs: readonly ReviewedOutput[]
  readonly fee: FeeSummary
  readonly sighash: SighashVerdict
  readonly warnings: readonly ReviewWarning[]
  readonly locktime: number
  /** True when any input signals replaceability, as BIP-125 defines it. */
  readonly replaceable: boolean
  /** Every relative lock consensus enforces, in input order. Empty when none. */
  readonly relativeLocks: readonly RelativeLock[]
  readonly network: Network
  /** True when nothing blocking was found. */
  readonly signable: boolean
  /**
   * How far along the signatures are, read from the PSBT alone.
   *
   * The fleet case: a 2-of-3 walked from device to device needs each one to know
   * whether ITS signature completes the transaction. Without this, the second
   * device cannot tell the user whether to carry the PSBT onward or broadcast it.
   */
  readonly signatures: SignatureProgress
}

export interface ReviewOptions {
  readonly network: Network
  /**
   * Decides whether an address belongs to the wallet, by re-deriving it.
   * Returning a path means verified change; returning undefined means the
   * output is a payment, whatever the PSBT claims.
   */
  readonly isChange: (address: string) => string | undefined
  /** Warn above this fee rate. Default 500 sat/vB. */
  readonly maxFeeRate?: number
  /** Warn above this share of the spend. Default 5 percent. */
  readonly maxFeePercent?: number
  /**
   * The inputs the caller will sign. The sighash the review names, and the
   * refusals that follow from it, are of these inputs' signatures: another
   * wallet's input asking for NONE says nothing about what this device's
   * signature commits to (INV-PSBT-31). Absent or empty, every input.
   */
  readonly signs?: readonly number[]
}

/**
 * Fee rate to two decimal places, without floating point in the division.
 *
 * Satoshi amounts are bigint and vsize is an integer; scaling by 100 before
 * dividing keeps the whole computation exact and rounds once, at the end.
 */
function satsPerVbyte(feeSats: bigint, vsize: number): number {
  if (vsize <= 0) return 0
  return Number((feeSats * 100n) / BigInt(vsize)) / 100
}

/**
 * The BIP-68 relative lock a sequence sets, or undefined when it sets none.
 *
 * Bit 31 set disables the lock, which is every sequence BIP-125 signalling
 * uses (0xfffffffd) and both final values. Otherwise bit 22 picks the unit:
 * clear counts blocks, set counts 512 second intervals of median time past. The
 * low 16 bits are the count, and a count of zero delays nothing.
 */
function relativeLock(sequence: number): Omit<RelativeLock, 'input'> | undefined {
  if ((sequence & 0x80000000) !== 0) return undefined
  const count = sequence & 0xffff
  if (count === 0) return undefined
  return (sequence & 0x00400000) === 0
    ? { kind: 'blocks', value: count }
    : { kind: 'seconds', value: count * 512 }
}

/** A relative lock in the words the review warning uses. */
function relativeLockWords({ kind, value }: Omit<RelativeLock, 'input'>): string {
  if (kind === 'blocks') {
    return `${String(value)} block${value === 1 ? '' : 's'} after the coin it spends confirmed`
  }
  const seconds = value
  const hours = seconds / 3600
  const about = hours >= 48 ? `${(hours / 24).toFixed(1)} days` : `${hours.toFixed(1)} hours`
  return `${String(seconds)} seconds (about ${about}) after the coin it spends confirmed`
}

/**
 * Build the review a user reads before signing.
 *
 * Takes an already-parsed transaction so that parsing failures are handled by
 * the caller and this module has one job.
 */
export function reviewTransaction(tx: btc.Transaction, options: ReviewOptions): Review {
  const { network, isChange } = options
  const maxFeeRate = options.maxFeeRate ?? 500
  const maxFeePercent = options.maxFeePercent ?? 5

  const inputs: ReviewedInput[] = []
  let totalIn = 0n
  // Of the inputs this device signs: what the first asks for, whether they
  // agree, and how many there are and spend taproot outputs. Every input is
  // compared as well, because SP-REV-23 blocks a mixed set whoever signs it.
  const signs =
    options.signs === undefined || options.signs.length === 0 ? undefined : new Set(options.signs)
  let sighashType: number | undefined
  let firstIntent: number | undefined
  let mixedSighash = false
  let ownIntent: number | undefined
  let mixedOwn = false
  let ownInputs = 0
  let taprootInputs = 0
  const singleWithoutOutput: number[] = []
  // The scripts the inputs this device signs spend from, by input, for the
  // address reuse check (INV-PSBT-32).
  const ownSpent: { readonly input: number; readonly script: string }[] = []
  let replaceable = false
  let everyInputFinal = true
  const relativeLocks: RelativeLock[] = []
  // BIP-68 applies only to version 2 and above, compared unsigned as Bitcoin
  // Core does (SequenceLocks casts nVersion to uint32_t).
  const enforcesRelativeLocks = tx.version >>> 0 >= 2

  for (let i = 0; i < tx.inputsLength; i += 1) {
    const input = tx.getInput(i)
    // Narrowed explicitly rather than inferred. The library types these fields
    // loosely, and an `any` flowing into a running total of satoshis is exactly
    // what the strict lint rules exist to stop in this package.
    const amount = inputAmount(input)
    if (amount === undefined) {
      throw new PsbtError(
        `Input ${String(i)} has no amount. A PSBT without input amounts cannot be reviewed: ` +
          `the fee would be unknown, and a wallet that guesses the fee can be made to pay any fee.`
      )
    }
    totalIn += amount

    // A mixed sighash set is refused outright. It is not a scenario an ordinary
    // signer encounters, and reviewing "some of these commit to the outputs" is
    // not something a screen can convey honestly.
    //
    // Compared by what each input asks for, stated or not: stating none is
    // ALL, or DEFAULT on taproot, one intent in two encodings. Compared by the
    // stated value, an input stating none before one stating NONE was not a
    // mixed set, and the whole transaction was described as SIGHASH_NONE;
    // in the other order it was (INV-PSBT-3).
    const intent =
      input.sighashType === SIGHASH_DEFAULT ? SIGHASH_ALL : (input.sighashType ?? SIGHASH_ALL)
    if (firstIntent === undefined) firstIntent = intent
    else if (intent !== firstIntent) mixedSighash = true
    if (signs === undefined || signs.has(i)) {
      ownInputs += 1
      if (ownIntent === undefined) ownIntent = intent
      else if (intent !== ownIntent) mixedOwn = true
      sighashType ??= input.sighashType
      if (isTaproot(input.witnessUtxo?.script)) taprootInputs += 1
      const spent = spentScript(input)
      if (spent !== undefined) ownSpent.push({ input: i, script: hex.encode(spent) })
      // SINGLE commits to the output at the input's own index. With none
      // there, taproot has no signature to make and older scripts sign the
      // constant 1, which any transaction spending this output can reuse.
      // The key library refuses it, so an override would end in a refusal.
      if (isDefinedSighash(intent) && (intent & 0x1f) === SIGHASH_SINGLE && i >= tx.outputsLength) {
        singleWithoutOutput.push(i)
      }
    }

    // BIP-125: a transaction signals replaceability when ANY input has a
    // sequence below 0xfffffffe. This required every input to, so a mixed
    // transaction was reported as not replaceable while Core's mempool treats
    // it as replaceable (INV-PSBT-7, SP-REV-9).
    const sequence = input.sequence ?? 0xffffffff
    if (sequence < 0xfffffffe) replaceable = true
    if (sequence !== 0xffffffff) everyInputFinal = false
    if (enforcesRelativeLocks) {
      const lock = relativeLock(sequence)
      if (lock !== undefined) relativeLocks.push({ input: i, ...lock })
    }

    const txid = input.txid === undefined ? '' : Buffer.from(input.txid).toString('hex')

    inputs.push({
      index: i,
      txid,
      vout: typeof input.index === 'number' ? input.index : 0,
      amountSats: amount,
      sighashType: typeof input.sighashType === 'number' ? input.sighashType : undefined,
    })
  }

  const outputs: ReviewedOutput[] = []
  let totalOut = 0n
  /** Outputs paying to a witness version no soft fork this build knows defines. */
  const unprotected: { index: number; version: number; bytes: number }[] = []

  for (let i = 0; i < tx.outputsLength; i += 1) {
    const output = tx.getOutput(i)
    const amount = output.amount ?? 0n
    totalOut += amount

    // The mapping the daemon uses to recognise its own inputs, and the address
    // the change check and labels key on, so an address is read one way
    // everywhere (INV-PSBT-11). This was a second copy of it, and the two would
    // have parted at the first script one of them learned. A script with no
    // address form is shown by the script itself,
    // as a payment, rather than hidden: an unrenderable output is exactly the
    // kind a user should be told about.
    const script = output.script ?? new Uint8Array()
    const address = addressFromScript(script, network)
    const version = undefinedWitnessVersion(script)
    if (version !== undefined) unprotected.push({ index: i, version, bytes: script.length - 2 })

    // THE RULE. Change is established by re-derivation, never by what the PSBT
    // asserts about the output.
    const changePath = address === undefined ? undefined : isChange(address)

    /*
     * THE CLAIM THE PSBT MADE AND THIS DEVICE DID NOT ACCEPT.
     *
     * `changeRejectedBecause` was declared here, documented as "present when
     * the PSBT carried derivation data that did not verify", plumbed across IPC
     * as `?? null`, and assigned by nothing anywhere. It was structurally
     * always null: a promise of a warning nobody could ever see.
     *
     * Filling it does not change any verdict. The rule above already decided,
     * and an output that fails re-derivation is a payment whatever the PSBT
     * says. What it adds is the difference between two things that look
     * identical on the screen: a plain payment to somebody else, and an output
     * something asserted was yours which this device could not confirm. The
     * second is either a coordinator disagreeing with the device about a gap
     * limit, or the change-substitution attack the daemon's own header
     * describes, and a user who is told nothing cannot tell those from an
     * ordinary payment.
     *
     * The absence of derivation data is not remarkable and says nothing: a
     * coordinator has no key information for a stranger's address.
     */
    // Both record kinds. A taproot output carries its claim in
    // tapBip32Derivation, and reading only bip32Derivation showed a false
    // taproot claim as a plain payment with nothing said (SP-REV-7).
    const records = output as {
      bip32Derivation?: readonly unknown[]
      tapBip32Derivation?: readonly unknown[]
    }
    const wasClaimedOurs = [records.bip32Derivation, records.tapBip32Derivation].some(
      (claimed) => Array.isArray(claimed) && claimed.length > 0
    )
    const changeRejectedBecause =
      changePath === undefined && wasClaimedOurs
        ? 'The transaction carried a derivation record for this output, and it does not ' +
          'derive from this wallet. It is being shown as money leaving, because a claim ' +
          'inside a transaction is not evidence.'
        : undefined

    outputs.push({
      index: i,
      address,
      script: hex.encode(script),
      amountSats: amount,
      kind: changePath === undefined ? 'payment' : 'change',
      ...(changePath === undefined ? {} : { changePath }),
      ...(changeRejectedBecause === undefined ? {} : { changeRejectedBecause }),
    })
  }

  const feeSats = totalIn - totalOut
  if (feeSats < 0n) {
    throw new PsbtError(
      `This transaction spends more than its inputs provide, by ${String(-feeSats)} satoshis. ` +
        `It is invalid and will not be signed.`
    )
  }

  const vsize = estimateVsize(tx)
  const spendSats = outputs
    .filter((o) => o.kind === 'payment')
    .reduce((sum, o) => sum + o.amountSats, 0n)

  const rate = satsPerVbyte(feeSats, vsize)
  // Percentage of what is actually leaving the wallet. Against total spend
  // including change, a large self-send would make any fee look negligible.
  const percentOfSpend =
    spendSats > 0n ? Number((feeSats * 1000n) / spendSats) / 10 : feeSats > 0n ? 100 : 0

  const sighash =
    sighashType === undefined
      ? unstatedSighash(taprootInputs, ownInputs)
      : describeSighash(sighashType)
  const warnings: ReviewWarning[] = []

  // Refusals no override lifts, because the signer refuses each under one
  // too. Offering the override for them, as this did, offered a tick that
  // led only to a refusal. Shown alone: a warning beside them saying an
  // override lifts it would be false.
  const refusals: string[] = []
  if (mixedOwn) {
    // The signer signs one approved type, so under an override it refused
    // whichever of this device's inputs asked for another (INV-PSBT-31).
    refusals.push(
      'The inputs this device would sign do not all use the same sighash flag. nullroute does ' +
        'not sign it, and no override changes that: a screen cannot honestly convey that some ' +
        'of your signatures commit to the outputs and others do not.'
    )
  } else if (!isDefinedSighash(sighash.type)) {
    // Every input this device signs asks for this type (INV-PSBT-29).
    refusals.push(
      `${sighash.name}. ${sighash.meaning} nullroute does not sign it, and no override changes that.`
    )
  } else {
    for (const index of singleWithoutOutput) {
      refusals.push(
        `Input ${String(index)} asks for ${sighash.name}, which commits to the output at its ` +
          `own index, and this transaction has no output ${String(index)}. nullroute does not ` +
          `sign it, and no override changes that.`
      )
    }
  }
  for (const message of refusals) {
    warnings.push({ kind: 'sighash', message, blocking: true, final: true })
  }
  if (refusals.length === 0 && mixedSighash) {
    // Another wallet's inputs differ from this device's, which agree. What
    // this device's signatures commit to is the type named here, and an
    // override signs exactly that (INV-PSBT-3, INV-PSBT-31).
    warnings.push({
      kind: 'sighash',
      message:
        `The inputs of this transaction do not all use the same sighash flag. Yours ask for ` +
        `${sighash.name}, and an input this device does not sign asks for another. nullroute ` +
        `refuses this unless you override it for this one signature, and the override is never ` +
        `remembered.`,
      blocking: true,
    })
  }
  if (refusals.length === 0 && !sighash.acceptable) {
    // INV-PSBT-3.
    warnings.push({
      kind: 'sighash',
      message: `${sighash.name}. ${sighash.meaning} nullroute refuses this unless you override it for this one signature, and the override is never remembered.`,
      blocking: true,
    })
  }

  if (rate > maxFeeRate) {
    warnings.push({
      kind: 'high-fee-rate',
      message: `The fee rate is ${String(rate)} sat/vB, above the ${String(maxFeeRate)} sat/vB warning threshold. Confirm this is what you meant.`,
      blocking: false,
    })
  }

  if (percentOfSpend > maxFeePercent) {
    warnings.push({
      kind: 'high-fee',
      message: `The fee is ${String(percentOfSpend)} percent of what you are sending. Confirm this is what you meant.`,
      blocking: false,
    })
  }

  if (!replaceable) {
    warnings.push({
      kind: 'not-replaceable',
      message:
        'This transaction does not signal replaceability. If it stalls in the mempool you will ' +
        'not be able to bump its fee, and your only option is to wait.',
      blocking: false,
    })
  }

  // INV-PSBT-20. Consensus ignores nLockTime when every input's sequence is
  // 0xffffffff: Bitcoin Core's IsFinalTx returns true before it compares the
  // locktime with anything. This used to say "cannot confirm until" for any
  // locktime above zero, which in that case is false, and somebody deciding
  // whether a payment can wait or be replaced needs the true version.
  const locktime = tx.lockTime
  if (locktime > 0) {
    const when =
      locktime < 500000000
        ? `block ${String(locktime)}`
        : new Date(locktime * 1000).toISOString().slice(0, 10)
    warnings.push(
      everyInputFinal
        ? {
            kind: 'locktime-not-enforced',
            message:
              `This transaction sets a locktime of ${when}, but every input is marked final, ` +
              'so the network ignores it. The locktime does not delay confirmation.',
            blocking: false,
          }
        : {
            kind: 'locktime',
            message: `This transaction cannot confirm until ${when}.`,
            blocking: false,
          }
    )
  }

  // INV-PSBT-21. A relative lock delays this transaction from the moment the
  // coin it spends confirmed, and the sequence field is the only place it is
  // written. The review used to read that field only for BIP-125, so a spend
  // that could not confirm for a month was shown as merely replaceable.
  if (relativeLocks.length > 0) {
    warnings.push({
      kind: 'relative-locktime',
      message:
        `This transaction cannot confirm until ${relativeLocks
          .map((lock) => `input ${String(lock.input)} ${relativeLockWords(lock)}`)
          .join(', and ')}. ` +
        'Each delay counts from when the coin that input spends was confirmed, not from now.',
      blocking: false,
    })
  }

  // Fields this device does not model.
  //
  // BIP-174 requires unknown key-value pairs to be preserved rather than
  // dropped, and the signer does preserve them. The point of saying so is not
  // that they are dangerous in themselves: PSBT metadata is not covered by the
  // signature, so an unknown field cannot change where money goes or what is
  // committed to. The point is that the transaction was produced by something
  // this device does not fully understand, and a user comparing against their
  // coordinator deserves to know the device is not showing them everything the
  // file contains. Non-blocking, because treating an unmodelled field as an
  // attack would make the device refuse ordinary transactions from newer
  // coordinators.
  const unknownFields = countUnknownFields(tx)
  if (unknownFields > 0) {
    warnings.push({
      kind: 'unknown-fields',
      message:
        `This transaction carries ${String(unknownFields)} field${unknownFields === 1 ? '' : 's'} ` +
        `this device does not understand. They are preserved and passed through, and they are ` +
        `metadata: your signature does not cover them, so they cannot change where the money ` +
        `goes. Everything shown above is computed from the parts that are understood.`,
      blocking: false,
    })
  }

  /*
   * AN AMOUNT THE PSBT MERELY STATES, for a segwit v0 or legacy input.
   *
   * The fee shown is what the inputs add up to minus the outputs, and every
   * input amount here came from the PSBT. For taproot that is safe: a BIP-341
   * signature commits to the amount of every input, so a lie makes it invalid.
   * A segwit v0 signature commits only to its own input's amount, so a
   * coordinator can understate one input in one signing round and another in
   * the next, and the fee this screen showed is not the fee that is paid:
   * BIP-174 describes it, and it is the attack hardware wallets closed in 2020
   * by requiring the full previous transaction. When the PSBT carries it, the
   * library already refuses one whose txid or output disagrees, so only the
   * missing case is left, and it blocks until the user overrides it (SP-REV-3).
   */
  const unverified: number[] = []
  for (let i = 0; i < tx.inputsLength; i += 1) {
    const input = tx.getInput(i)
    if (input.nonWitnessUtxo !== undefined) continue
    if (isTaproot(input.witnessUtxo?.script)) continue
    unverified.push(i)
  }
  if (unverified.length > 0) {
    warnings.push({
      kind: 'unverified-amount',
      message:
        `The amount of ${unverified.length === 1 ? 'input' : 'inputs'} ${unverified.join(', ')} ` +
        `is stated by this file and could not be checked, because it does not carry the ` +
        `transaction ${unverified.length === 1 ? 'that input spends' : 'those inputs spend'}. ` +
        `A coordinator that understates it can make the real fee larger than the one shown. ` +
        `Ask it to include the previous transactions.`,
      blocking: true,
    })
  }

  // ADDRESS REUSE INSIDE ONE TRANSACTION (INV-PSBT-32). Spending from an
  // address puts its public key on chain if it was not already, so coins this
  // pays back to it sit at a key anyone can read from then on, which is what
  // a quantum computer running Shor's algorithm would need
  // (docs/THREAT-MODEL.md, "Quantum computers"). It also ties the two
  // together for anyone reading the chain. A warning, not a refusal: the
  // coins are this wallet's either way, and some people choose it.
  for (const output of outputs) {
    const from = ownSpent.filter((s) => s.script === output.script).map((s) => s.input)
    if (from.length === 0) continue
    const which = from.length === 1 ? `input ${String(from[0])}` : `inputs ${from.join(', ')}`
    warnings.push({
      kind: 'address-reuse',
      // One sentence: it shares a 360x601 panel with the must-see warnings
      // above it (INV-UI-122), and docs/USING.md says why it matters. "Is on
      // chain once this is broadcast", not "this puts on chain": a taproot
      // address, or one spent from before, has its key there already.
      message:
        `Output ${String(output.index)} pays back to the address ${which} ` +
        `${from.length === 1 ? 'spends' : 'spend'} from, whose key is on chain once this ` +
        `is broadcast.`,
      blocking: false,
    })
  }

  // A PAYMENT NO RULE PROTECTS YET (INV-PSBT-33). BIP-141 reserves witness
  // versions for soft forks and attaches no condition to spending one that
  // none has defined, so until one does, anyone can take what is paid there.
  // BIP-360's proposed output type is such a version, and a wallet
  // that offers one before it activates is offering exactly this. A warning,
  // not a refusal: BIP-350 asks senders to treat higher versions as valid
  // recipients, so that once a soft fork activates, paying one works without
  // waiting for every signer to update, and this build cannot know whether
  // one has.
  for (const { index, version, bytes } of unprotected) {
    const what =
      version === 1
        ? `a ${String(bytes)}-byte version 1 witness program, a length taproot does not use`
        : `witness version ${String(version)}`
    warnings.push({
      kind: 'undefined-witness-version',
      message:
        `Output ${String(index)} pays to ${what}. No rule this software knows of applies to ` +
        `it, and without one anyone can spend it.` +
        (version === 2
          ? ` BIP-360's proposed output type (bc1z) uses version 2, and was a draft, ` +
            `not active, when this software was built.`
          : ''),
      blocking: false,
    })
  }

  // An output that could not be checked at all is worth saying out loud.
  if (outputs.some((o) => o.address === undefined)) {
    warnings.push({
      kind: 'no-change-verified',
      message:
        'One or more outputs use a script with no standard address form, so it could not be ' +
        'checked against your wallet. It is shown as a payment.',
      blocking: false,
    })
  }

  return {
    inputs,
    outputs,
    fee: {
      feeSats,
      totalInSats: totalIn,
      totalOutSats: totalOut,
      vsize,
      satsPerVbyte: rate,
      percentOfSpend,
    },
    sighash,
    warnings,
    locktime,
    replaceable,
    relativeLocks,
    network,
    signable: !warnings.some((w) => w.blocking),
    signatures: signatureProgress(tx),
  }
}

/**
 * The flag a transaction that states none is signed with (INV-PSBT-23).
 *
 * SIGHASH_DEFAULT is BIP-341's and exists only for taproot. Every other input
 * signs SIGHASH_ALL when the PSBT gives no PSBT_IN_SIGHASH_TYPE, and its
 * signature ends in the byte 0x01. The review named every unstated flag
 * SIGHASH_DEFAULT, so a p2wpkh spend showed a taproot constant on the one
 * screen a person is asked to read before signing. What it commits to was
 * always described correctly; the name was not.
 */
function unstatedSighash(taprootInputs: number, inputCount: number): SighashVerdict {
  if (taprootInputs === inputCount) return describeSighash(SIGHASH_DEFAULT)
  const all = describeSighash(SIGHASH_ALL)
  return taprootInputs === 0 ? all : { ...all, name: 'SIGHASH_ALL, DEFAULT on taproot inputs' }
}

/** Whether a previous output script is a taproot output. */
function isTaproot(script: Uint8Array | undefined): boolean {
  if (script === undefined) return false
  try {
    return (btc.OutScript.decode(script) as { type: string }).type === 'tr'
  } catch {
    return false
  }
}

/**
 * The amount an input spends, in satoshis.
 *
 * Read from the witness UTXO where present, otherwise from the referenced
 * output of the full previous transaction. Returns undefined when the PSBT
 * states neither, which the caller treats as a refusal rather than a zero: a
 * wallet that assumed zero could be made to pay an arbitrary fee.
 */
/**
 * The output script an input spends, from whichever record of the previous
 * output it carries. Read the way `inputAmount` reads the amount, for the
 * same reason: the PSBT library types these loosely.
 */
function spentScript(input: ReturnType<btc.Transaction['getInput']>): Uint8Array | undefined {
  const witness: unknown = input.witnessUtxo
  if (witness !== null && typeof witness === 'object' && 'script' in witness) {
    const script: unknown = witness.script
    if (script instanceof Uint8Array) return script
  }
  const previous: unknown = input.nonWitnessUtxo
  const index = typeof input.index === 'number' ? input.index : 0
  if (previous !== null && typeof previous === 'object' && 'outputs' in previous) {
    const outputs: unknown = previous.outputs
    if (Array.isArray(outputs)) {
      const output: unknown = outputs[index]
      if (output !== null && typeof output === 'object' && 'script' in output) {
        const script: unknown = output.script
        if (script instanceof Uint8Array) return script
      }
    }
  }
  return undefined
}

function inputAmount(input: ReturnType<btc.Transaction['getInput']>): bigint | undefined {
  const witness: unknown = input.witnessUtxo
  if (witness !== null && typeof witness === 'object' && 'amount' in witness) {
    const amount: unknown = witness.amount
    if (typeof amount === 'bigint') return amount
  }

  const previous: unknown = input.nonWitnessUtxo
  const index = typeof input.index === 'number' ? input.index : 0
  if (previous !== null && typeof previous === 'object' && 'outputs' in previous) {
    const outputs: unknown = previous.outputs
    if (Array.isArray(outputs)) {
      const output: unknown = outputs[index]
      if (output !== null && typeof output === 'object' && 'amount' in output) {
        const amount: unknown = output.amount
        if (typeof amount === 'bigint') return amount
      }
    }
  }
  return undefined
}

/**
 * Virtual size, for the fee rate.
 *
 * Uses the library's own estimate where the transaction can be serialised, and
 * falls back to a conservative structural estimate where it cannot (an unsigned
 * PSBT has no witnesses yet). A fee rate is a sanity check rather than a
 * consensus value, and it is better to show an approximate one than none.
 */
function estimateVsize(tx: btc.Transaction): number {
  try {
    return tx.vsize
  } catch {
    // Roughly: 68 vbytes per segwit input, 31 per output, 11 overhead.
    return 11 + tx.inputsLength * 68 + tx.outputsLength * 31
  }
}

/** Satoshis rendered as BTC, exactly, without floating point. */
export function formatBtc(sats: bigint): string {
  const negative = sats < 0n
  const value = negative ? -sats : sats
  const whole = value / 100000000n
  const fraction = (value % 100000000n).toString().padStart(8, '0')
  return `${negative ? '-' : ''}${String(whole)}.${fraction}`
}

/**
 * How many key-value pairs the PSBT carries that this device does not model.
 *
 * Counted across every input and every output. The signer keeps them under
 * `unknown`, as an array of entries, so the count is the sum of those lengths.
 *
 * Global-level unknown pairs are NOT counted, and that is a real limit rather
 * than an oversight: the library keeps the global map private, and reaching
 * into it would mean depending on an internal that can change under a patch
 * release. Undercounting is the safe direction here, because the count drives a
 * non-blocking note and never a refusal. The limit is stated in the spec.
 *
 * Read defensively rather than cast. This walks attacker-supplied structure,
 * and a shape that is not what we expect must produce a count rather than an
 * exception: throwing here would turn an odd but harmless PSBT into one that
 * cannot be reviewed at all, which is a worse failure than a missed note.
 */
function countUnknownFields(tx: btc.Transaction): number {
  const bag = (owner: unknown): number => {
    if (owner === null || typeof owner !== 'object') return 0
    const entries: unknown = (owner as { unknown?: unknown }).unknown
    return Array.isArray(entries) ? entries.length : 0
  }

  let total = 0
  for (let i = 0; i < tx.inputsLength; i += 1) total += bag(tx.getInput(i))
  for (let i = 0; i < tx.outputsLength; i += 1) total += bag(tx.getOutput(i))
  return total
}
