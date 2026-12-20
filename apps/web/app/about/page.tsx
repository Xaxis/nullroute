import { PageHead } from '../../components/PageHead'
import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { OG_IMAGE, REPO_URL } from '../../lib/site'
import { A, C, Ruled } from '../../components/report'
import { SectionHead } from '../../components/SectionHead'

export const metadata: Metadata = {
  title: 'About',
  description:
    'Who maintains nullroute, under what licence, how to help, how to report a flaw, and what happens to your funds if the project stops.',
  openGraph: { title: 'About | nullroute', images: [OG_IMAGE] },
}

/**
 * Who, under what terms, and what happens if they stop.
 *
 * The question a careful reader asks of any key-holding software before they
 * ask about features, and the one this project has the plainest answer to:
 * nothing it makes can only be recovered by it.
 */
const HELP: readonly (readonly [string, string])[] = [
  [
    'Run the kit against another signer',
    'Write an adapter for a signer you know and run the profile’s vectors against it. A second implementation is the test of whether the profile can be met as written, and every disagreement is a finding for one side or the other.',
  ],
  [
    'Read the code that holds keys',
    'packages/core and the signing paths in packages/daemon are where the keys are. Read them against their specs and open an issue where a spec is wrong, not only where the code is.',
  ],
  [
    'Bring up a board',
    'The card targets a Pi\u00a04 or a Pi\u00a05 with the official 7 inch panel, and a Pi\u00a03 or a Zero\u00a02\u00a0W with a 4 or 5 inch one, and boots and verifies itself under QEMU today. Booting it on a board, and recording what the panel, touch, camera and network interfaces actually do, is the next milestone.',
  ],
  [
    'Find an overclaim',
    'This project’s value rests on being honest about its limits. A sentence in the docs or on this site that claims more than the code does is a bug, and reporting it is as useful as reporting one in the code.',
  ],
]

/**
 * What a reader looking for the project's footing wants in one glance, as a
 * title block like the front page's. Every value is a link to where it is
 * stated in full, or a fact this page states. Contact is not one of them: the
 * footer and the section on help both link it.
 */
const FACTS: readonly (readonly [string, ReactNode])[] = [
  [
    'Maintainer',
    <A key="m" href="https://github.com/Xaxis" external>
      Xaxis
    </A>,
  ],
  ['Licence', 'MIT'],
  [
    'Source',
    <A key="s" href={REPO_URL} external>
      GitHub
    </A>,
  ],
  ['State', 'Pre-release, unaudited'],
  ['Next', 'Hardware bring-up on a Pi\u00a05 and a Pi\u00a04'],
  [
    'Security reports',
    <A key="f" href="/docs/security">
      Security policy
    </A>,
  ],
]

export default function AboutPage() {
  return (
    <>
      <PageHead title="About nullroute">
        <p className="mt-5 max-w-[60ch] text-[1.125rem] leading-relaxed text-body">
          What happens to your funds if the project stops, who writes it, and where help would make
          the most difference.
        </p>
      </PageHead>

      <div className="sheet">
        <dl className="titleblock titleblock--facts" aria-label="The project at a glance">
          {FACTS.map(([term, value]) => (
            <div key={term} className="min-w-0">
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section className="sheet" id="who" aria-labelledby="who-title">
        <SectionHead id="who-title" title="Who maintains it">
          {/* The strip above names the maintainer, the licence and the
              source; this says what one maintainer means for the reader. */}
          <p>
            One person has written nullroute, in public, and so far only that person has reviewed
            it. That is the main reason to keep real money off it, and the reason a review by
            someone other than the author is the milestone after hardware bring-up.
          </p>
          <p>
            Contributions follow the rules in <A href="/docs/contributing">CONTRIBUTING.md</A>: the
            spec is written with the code, every invariant names a test that exists, and no
            dependency is added without a written reason, because every package is attack surface on
            a device that holds keys.
          </p>
        </SectionHead>
      </section>

      <section className="sheet" id="stops" aria-labelledby="stops-title">
        <SectionHead id="stops-title" title="Your funds if the project stops">
          <p>
            Nothing happens to them, as long as you keep what any wallet needs: the mnemonic, and
            for a quorum its descriptor as well, since the seeds alone do not say who the other
            cosigners were. A wallet here is a BIP-39 mnemonic and a canonical BIP-380 descriptor,
            and that is a rule rather than a habit: a feature that would make funds recoverable only
            by nullroute is forbidden (INV-INTEROP-1). On every push to <C>main</C>, the recovery
            drill restores test wallets in all four script types from their words, and 2-of-3 quorums
            in <C>wsh</C> and taproot from two cosigners&rsquo; words and the descriptor, and spends
            from each with Bitcoin Core alone.
          </p>
          <p>
            The signer profile and its vectors stand on their own too. They are JSON, pinned by a{' '}
            <C>SHA256SUMS</C> that coreutils checks, and the runner uses nothing but Node built-ins.
            Any signer can be held to them whether or not this device exists.
          </p>
        </SectionHead>
      </section>

      <section className="sheet" id="help" aria-labelledby="help-title">
        <SectionHead id="help-title" title="Where help is worth most">
          <p>
            Report a flaw privately through the <A href="/docs/security">security policy</A>. Code
            is an issue or a pull request on{' '}
            <A href={REPO_URL} external>
              GitHub
            </A>
            , and anything else, from a question to a review offer, goes through the{' '}
            <A href="/contact">contact page</A>.
          </p>
        </SectionHead>
        <div className="sheet-body">
          <Ruled items={HELP} />
        </div>
      </section>

      <section className="sheet" id="licence" aria-labelledby="licence-title">
        <SectionHead id="licence-title" title="Licence">
          <p>
            The repository is MIT licensed. The official BIP test vectors in it are copies, and keep
            the terms of the BIPs they come from, and the wallet exports in{' '}
            <A href="/docs/interop">spec/interop</A> stay under Sparrow&rsquo;s Apache 2.0, its
            licence beside them. The typefaces on this site are IBM Plex under the SIL Open Font
            Licence and DejaVu Sans Mono under its own free licence, self-hosted, with the licence
            texts beside the files.{' '}
            <Link href="/docs/contributing" className="link">
              How to contribute
            </Link>
            .
          </p>
        </SectionHead>
      </section>
    </>
  )
}
