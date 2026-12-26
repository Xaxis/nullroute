import type { Metadata } from 'next'
import { DocPage } from '../../../components/DocPage'
import { SpecTable, type SpecRow } from '../../../components/SpecTable'
import { docCite } from '../../../lib/docbook'
import { pageByHref } from '../../../lib/docs'
import { readFacts } from '../../../lib/facts'
import { OG_IMAGE } from '../../../lib/site'

const HREF = '/docs/specifications'

export const metadata: Metadata = {
  title: 'Specifications',
  description: pageByHref(HREF).summary,
  openGraph: { title: 'Specifications | nullroute', images: [OG_IMAGE] },
}

/**
 * The datasheet: what the device does, what it refuses and where it is weak,
 * one line each. It was a sheet of the front page, five screens down, where
 * nobody setting one up needed it and everybody scrolling past paid for it.
 *
 * THE NUMBERS ARE STILL READ, NOT WRITTEN. The counts come from the
 * verification report, and every line cites its section through docCite,
 * which stops the build if the heading is gone.
 */
export default async function SpecificationsPage() {
  const facts = readFacts()
  const checkedBy = await docCite('docs/VERIFICATION.md', '3-the-verification-report')
  const rows: SpecRow[] = [
    {
      term: 'Network',
      value: 'None in the image',
      body: 'No Wi-Fi or Bluetooth driver or firmware, no SSH, no DHCP client. The radio chip is still on the board, so anyone who can rewrite the card can put them back.',
      ...(await docCite('docs/VERIFICATION.md', 'hardware')),
    },
    {
      term: 'Transport',
      value: 'QR codes, both ways',
      body: 'The screen shows them and a USB webcam reads them. A transaction too big for one code goes as animated BBQr or UR, which Sparrow, Nunchuk, Coldcard, SeedSigner, Jade and Keystone read.',
      ...(await docCite('docs/USING.md', 'codes-too-large-for-one-frame')),
    },
    {
      term: 'Seed',
      value: 'SHA-256 of a hundred d6 rolls',
      body: 'The rolls as ASCII digits with no trailing newline, so printf and sha256sum reproduce it on a computer you keep offline. The device can choose instead, and warns first that its choice cannot be checked by hand.',
      ...(await docCite('docs/ENTROPY.md', 'mode-a-dice-only')),
    },
    {
      term: 'Review',
      value: 'Every output, change marked, the fee in BTC, sat/vB and percent',
      body: 'On the device’s own screen, with a quorum’s signatures so far. A blocking warning disables Sign; going past it takes a tick for that one signature.',
      ...(await docCite('docs/USING.md', 'signing-a-transaction')),
    },
    {
      term: 'Signatures',
      value: 'Deterministic, never randomised',
      body: (
        <>
          RFC 6979 for ECDSA; BIP-340 with <code className="code">aux_rand</code> fixed to 32 zero
          bytes for Schnorr. Anyone with the seed can recompute the bytes, and on the conformance
          kit&rsquo;s six test transactions Bitcoin Core&rsquo;s own code writes the same
          signatures.
        </>
      ),
      ...(await docCite('docs/VERIFICATION.md', '4-reproducing-a-signature')),
    },
    {
      term: 'Multisig',
      value: 'Builds wsh(sortedmulti); signs registered taproot quorums',
      body: (
        <>
          Taproot quorums are registered from a coordinator. Each device re-derives its own key and
          refuses a quorum it is not part of.
        </>
      ),
      ...(await docCite('docs/USING.md', 'multisig')),
    },
    {
      term: 'Standards',
      value: 'BIP-322 messages, BIP-85 child seeds, BIP-329 labels',
      body: 'Signing a message, and checking someone else’s proof with the wallet locked.',
      ...(await docCite('docs/USING.md', 'proving-an-address-and-checking-a-proof')),
    },
    {
      term: 'Storage',
      value: 'AES-256-GCM under Argon2id, 64 MiB and three passes',
      body: 'No secure element. The seed is encrypted on the card under a key stretched from the passphrase you seal it with, so a copied card is held back by that passphrase and nothing else.',
      ...(await docCite('docs/THREAT-MODEL.md', 'out-of-scope')),
    },
    {
      term: 'Quantum',
      value: 'Not quantum-safe: secp256k1',
      body: 'A large enough quantum computer would break it, and no post-quantum output type is active on Bitcoin. The device says when each address type puts its key on chain and that a message proof gives it away, points out coins paid back to an address being spent from, and warns on a payment to an output type no soft fork defines, as BIP-360’s would be before it activates. None of that protects a coin.',
      ...(await docCite('docs/THREAT-MODEL.md', 'quantum-computers')),
    },
    {
      term: 'Integrity',
      value: 'Two roots on the lock screen, before the passphrase',
      body: 'The manifest root, and the dm-verity root of the system partition read from the running kernel (so far under QEMU). dm-verity detects modification of that partition; without a signed boot chain it does not prevent it.',
      ...(await docCite('docs/USING.md', 'the-lock-screen')),
    },
    {
      term: 'Recovery',
      value: 'Your words and a BIP-380 descriptor, in other software',
      body: 'On every push, Bitcoin Core restores test wallets of all four types, and two 2-of-3 quorums, from their words and spends from them with no nullroute code. It also spends from the descriptors the device exports.',
      ...(await docCite('docs/VERIFICATION.md', '5-recovering-without-nullroute')),
    },
    {
      term: 'Cryptography',
      value: '@noble and @scure only',
      body: <>Every primitive from Paul Miller&rsquo;s libraries, and none written here.</>,
      ...(await docCite('CONTRIBUTING.md', 'the-pinned-stack')),
    },
  ]
  rows.push({
    term: 'Tested by',
    value: `${String(facts.specs)} specifications, ${String(facts.invariants)} invariants, ${String(facts.tests)} tests`,
    body: 'Each of these invariants is bound to tests. CI runs them all on every push, and beside them the recovery drill against Bitcoin Core, which no spec can declare because it needs a node.',
    ...checkedBy,
  })

  return (
    <DocPage href={HREF}>
      <p className="mt-4 text-[1.0625rem] leading-relaxed text-body">
        The{' '}
        <a href="/docs/threat-model" className="link">
          threat model
        </a>{' '}
        says what none of it protects against.
      </p>
      <div className="doc-wide">
        <SpecTable head="Parameter" rows={rows} />
      </div>
    </DocPage>
  )
}
