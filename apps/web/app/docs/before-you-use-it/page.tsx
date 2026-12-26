import type { Metadata } from 'next'
import Link from 'next/link'
import { DocPage, DocSection } from '../../../components/DocPage'
import type { SpecRow } from '../../../components/SpecTable'
import { docCite, docHref } from '../../../lib/docbook'
import { pageByHref } from '../../../lib/docs'
import { OG_IMAGE } from '../../../lib/site'

const HREF = '/docs/before-you-use-it'

export const metadata: Metadata = {
  title: 'Before you use it',
  description: pageByHref(HREF).summary,
  openGraph: { title: 'Before you use it | nullroute', images: [OG_IMAGE] },
}

/** A section id from a limit's name: "The card" is #the-card. */
function idOf(term: string): string {
  return term.toLowerCase().replace(/[^a-z0-9]+/g, '-')
}

/**
 * The limits that change what a user does, each saying what to do and
 * linking the section that argues it. In the Get started group, beside the
 * install steps, because that is where someone decides whether to put money
 * on it; the front page keeps one line that links here.
 */
export default async function BeforeYouUseIt() {
  const limits: readonly SpecRow[] = [
    {
      term: 'Custody',
      value: 'One key of several, never the only one',
      body: 'Use it as one signer of a 2-of-3 or 3-of-5 quorum with devices from other makers. Keep the quorum’s descriptor with your words: the words alone do not rebuild a quorum.',
      ...(await docCite('docs/THREAT-MODEL.md', 'what-nullroute-is')),
    },
    {
      term: 'The card',
      value: 'No secure element',
      body: 'Anyone who copies the SD card is held back by your passphrase and Argon2id, and nothing else. Make the passphrase long.',
      ...(await docCite('docs/THREAT-MODEL.md', 'out-of-scope')),
    },
    {
      term: 'The screens',
      value: 'A browser draws the review',
      body: 'The keys stay in the signing daemon, but a compromised kiosk browser could show you a transaction other than the one being signed. In a quorum, each other signer shows you its own review.',
      ...(await docCite('docs/THREAT-MODEL.md', 'assumptions-the-design-makes')),
    },
    {
      term: 'Boot',
      value: 'The boot partition is not checked',
      body: 'dm-verity detects a changed system partition. Anyone who can rewrite the boot partition chooses the hash the lock screen shows, until a signed boot chain in phase 7.',
      ...(await docCite('docs/INSTALL.md', 'verifying-before-you-flash-and-the-tiers')),
    },
    {
      term: 'Recovery',
      value: 'Check your own export before you fund it',
      body: 'CI restores test wallets from their words in Bitcoin Core. Restore your wallet’s export in Core and compare the addresses, which takes a few minutes.',
      ...(await docCite('docs/VERIFICATION.md', '5-recovering-without-nullroute')),
    },
  ]

  return (
    <DocPage href={HREF} sections={limits.map((row) => [idOf(row.term), row.value] as const)}>
      <p className="doc-state">
        Pre-release and unaudited. It runs on your computer today and its card image boots in an
        emulator, QEMU; bring-up on a real Pi is next. Keep real money off it until it has run on
        real hardware and someone other than the author has reviewed it, and then use it as one key
        of a multisig quorum, never the only one.
      </p>
      {limits.map((row) => (
        <DocSection key={row.term} id={idOf(row.term)} title={row.value}>
          <p>{row.body}</p>
          <p className="doc-cite">
            {row.term}, in full: <Link href={row.href}>{row.label}</Link> in {row.chapter}.
          </p>
        </DocSection>
      ))}
      <p className="mt-10 text-body">
        These are the five that change what you do. The{' '}
        <Link href={await docHref('docs/THREAT-MODEL.md', 'out-of-scope')} className="link">
          threat model&rsquo;s out of scope list
        </Link>{' '}
        has the rest, and it is long on purpose.
      </p>
    </DocPage>
  )
}
