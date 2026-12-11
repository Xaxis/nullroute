import { SectionHead } from '../components/SectionHead'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { readFacts } from '../lib/facts'
import { readParts, readPhases } from '../lib/status'
import { changedTheProfile, countWord, readProfile } from '../lib/profile'
import { docHref } from '../lib/docbook'
import { REPO_URL, START_HREF } from '../lib/site'
import { HERO_YAW, heroFrame, partsFrame } from '../lib/drawing/scenes'
import { AssemblingBuild, TurningBuild } from '../components/drawing/Moving'
import { AnnotatedFigure, Callouts, type Callout } from '../components/AnnotatedScreen'
import { readMarks } from '../lib/marks'
import { SigningSequence } from '../components/SigningSequence'
import { PhaseDot, phaseLabel } from '../components/PhaseTable'

/**
 * The front page, laid out as the build's datasheet.
 *
 * WHY A DRAWING SET. The page before this was a dark landing page with a
 * serif headline, a tilted screenshot in a glow, and ten sections of prose,
 * and it read like every other template. This project's whole argument is
 * that a reader can check things, so the page borrows the forms engineers
 * check things in: a title block that carries the build's identity (its
 * manifest root and counts), drawings made from the manufacturer's
 * dimensions, a parameter table that cites its source line by line, a bill of
 * materials keyed to balloons on an exploded view, and a revision list.
 *
 * THE NUMBERS ARE STILL READ, NOT WRITTEN. The root, the counts, the parts,
 * the phases and the changelog come from the repository at build time; the
 * root is quoted whole because check-site-root holds the built page to its
 * tree, and every specification row cites its document through docHref,
 * which stops the build if the anchor is gone.
 *
 * HONEST ABOUT STATE IN THE FIRST SCREEN, beside the call to action.
 */

/** A specification line: the value in a few words, then what qualifies it. */
interface Row {
  readonly term: string
  readonly value: string
  readonly body: ReactNode
  readonly cite: string
  readonly href: string
}

/** Which balloon on the parts drawing each README row is. */
const ITEM: Record<string, number> = { Screen: 1, Board: 2, Storage: 3, Camera: 4, Dice: 5 }

/**
 * What the balloons on the review screen point at. Each id is measured by
 * gen-device-shots on the same render as the picture (lib/marks.ts). The notes
 * say what the screen does, not what this fixture's numbers are, so they hold
 * when the fixture changes.
 */
const REVIEW: readonly Callout[] = [
  {
    id: 'psbt-blocking',
    side: 'left',
    note: 'A refusal comes first, with its reason in words.',
  },
  {
    id: 'psbt-warnings',
    side: 'left',
    note: 'Warnings it would sign despite sit above the outputs, not under them.',
  },
  {
    id: 'psbt-override-note',
    side: 'left',
    note: 'What signing anyway would mean, beside the reason it refuses.',
  },
  {
    id: 'psbt-refusal',
    side: 'bottom',
    note: 'The reason again, in the bar, next to the button it disables.',
  },
  {
    id: 'psbt-override',
    side: 'bottom',
    note: 'Signing anyway takes this tick. It covers one signature and is never remembered.',
  },
  {
    id: 'psbt-sign',
    side: 'bottom',
    note: 'Sign stays disabled while a refusal stands.',
  },
]

/** ", and three of its findings have changed the profile or its vectors", or nothing. */
function kitChanges(profile: ReturnType<typeof readProfile>): string {
  const n = profile.others.reduce(
    (sum, o) => sum + changedTheProfile(profile.findings.get(o.label) ?? []),
    0
  )
  if (n === 0) return ''
  const whose = profile.others.length === 1 ? 'its' : 'their'
  return `, and ${countWord(n)} of ${whose} findings ${n === 1 ? 'has' : 'have'} changed the profile or its vectors`
}

export default async function Home() {
  const facts = readFacts()
  const phases = readPhases()
  const profile = readProfile()
  const { parts, cost } = readParts()
  const reviewIds = REVIEW.map((c) => c.id)
  const reviewMarks = readMarks('review', reviewIds)
  const reviewPortraitMarks = readMarks('review-portrait', reviewIds)
  const built = Math.max(...phases.filter((p) => p.kind !== 'not-started').map((p) => p.number))
  const items = parts
    .map((part) => ({ ...part, item: ITEM[part.part] }))
    .sort((a, b) => (a.item ?? 99) - (b.item ?? 99))

  const spec: readonly Row[] = [
    {
      term: 'Network',
      value: 'None in the image',
      body: 'No Wi-Fi or Bluetooth driver or firmware, no SSH, no DHCP client. The radio chip is still on the board, so anyone who can rewrite the card can put them back.',
      cite: 'VERIFICATION.md',
      href: await docHref('docs/VERIFICATION.md', 'hardware'),
    },
    {
      term: 'Transport',
      value: 'QR codes, both ways',
      body: 'A USB webcam reads them and the screen shows them. Too big for one code, a transaction goes as animated BBQr or UR, which Sparrow, Nunchuk, Coldcard, SeedSigner, Jade and Keystone read.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'codes-too-large-for-one-frame'),
    },
    {
      term: 'Seed',
      value: 'SHA-256 of a hundred d6 rolls',
      body: 'The rolls as ASCII digits with no trailing newline, so printf and sha256sum reproduce it anywhere. The device can choose instead, and says first that its choice cannot be checked by hand.',
      cite: 'ENTROPY.md',
      href: await docHref('docs/ENTROPY.md', 'mode-a-dice-only'),
    },
    {
      term: 'Review',
      value: 'Every output, change marked, the fee three ways',
      body: 'On the device’s own screen, with a quorum’s signatures so far. A blocking warning disables Sign; going past it takes a tick for that one signature.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'signing-a-transaction'),
    },
    {
      term: 'Signatures',
      value: 'Deterministic, never randomised',
      body: (
        <>
          RFC 6979 for ECDSA; BIP-340 with <code className="code">aux_rand</code> fixed to 32 zero
          bytes for Schnorr. Anyone with the seed can recompute the bytes, and on the kit&rsquo;s
          six test transactions Bitcoin Core&rsquo;s own code writes the same signatures.
        </>
      ),
      cite: 'VERIFICATION.md',
      href: await docHref('docs/VERIFICATION.md', '4-reproducing-a-signature'),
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
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'multisig'),
    },
    {
      term: 'Standards',
      value: 'BIP-322 messages, BIP-85 child seeds, BIP-329 labels',
      body: 'Signing a message, and checking someone else’s proof with the wallet locked.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'proving-an-address-and-checking-a-proof'),
    },
    {
      term: 'Storage',
      value: 'AES-256-GCM under Argon2id, 64 MiB and three passes',
      body: 'No secure element. The seed is encrypted on the card under a key stretched from your passphrase, so a copied card is held back by your passphrase and nothing else.',
      cite: 'THREAT-MODEL.md',
      href: await docHref('docs/THREAT-MODEL.md', 'out-of-scope'),
    },
    {
      term: 'Quantum',
      value: 'Not quantum-safe: secp256k1',
      body: 'A large enough quantum computer would break it, and no post-quantum output type is active on Bitcoin. The device says when each address type puts its key on chain, points out a transaction that pays back to an address it spends from, and warns on a payment to an output type no soft fork has defined, as BIP-360’s would be before it activates. None of that protects a coin.',
      cite: 'THREAT-MODEL.md',
      href: await docHref('docs/THREAT-MODEL.md', 'quantum-computers'),
    },
    {
      term: 'Integrity',
      value: 'Two roots on the lock screen, before the PIN',
      body: 'The manifest root, and the dm-verity root of the system partition read from the live kernel table. dm-verity detects modification of that partition; without a signed boot chain it does not prevent it.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'the-lock-screen'),
    },
    {
      term: 'Recovery',
      value: 'Your words and a BIP-380 descriptor, in other software',
      body: 'Every wallet, with no nullroute code in the path.',
      cite: 'VERIFICATION.md',
      href: await docHref('docs/VERIFICATION.md', '5-recovering-without-nullroute'),
    },
    {
      term: 'Cryptography',
      value: '@noble and @scure only',
      body: <>Every primitive from Paul Miller&rsquo;s libraries, and none written here.</>,
      cite: 'CONTRIBUTING.md',
      href: await docHref('CONTRIBUTING.md', 'the-pinned-stack'),
    },
  ]

  return (
    <>
      {/* --- Title sheet ------------------------------------------------ */}
      <section className="sheet sheet--hero" aria-labelledby="title">
        <div className="hero">
          <div className="hero-copy">
            <h1 id="title">An air-gapped Bitcoin signer you build from a Raspberry&nbsp;Pi</h1>
            <p className="hero-lead">
              The seed comes from a hundred rolls of a die, by arithmetic you can redo on any
              computer. Transactions cross by QR code. Before it asks for a PIN, the device shows
              one hash over all of its own code, so you can check it against the source.
            </p>
            <div className="hero-cta">
              <Link href={START_HREF} className="btn btn-primary">
                Get started
              </Link>
              <Link href="/docs" className="sheet-link">
                Read the docs
              </Link>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="sheet-link">
                Source <span aria-hidden="true">&#8599;</span>
              </a>
            </div>
            <p className="hero-state">
              <span className="tag tag--signal">Pre-release</span>
              Unaudited. Hardware bring-up on a Pi&nbsp;5 and a Pi&nbsp;4 is next.
            </p>
          </div>
          <figure className="hero-figure">
            <TurningBuild initial={heroFrame(HERO_YAW.rest).prims} />
            <figcaption>
              The reference build: Raspberry Pi&rsquo;s 7 inch display with a Pi&nbsp;5 on its back
              and a USB webcam on top, drawn from Raspberry Pi&rsquo;s mechanical drawings,
              dimensions in millimetres. On the screen is the lock screen as the device&rsquo;s own
              frontend draws it.
            </figcaption>
          </figure>
        </div>
        {/* The build's title block: what identifies this exact tree. */}
        <dl className="titleblock" aria-label="This build">
          <div className="titleblock-root">
            <dt>Manifest root of this build</dt>
            <dd className="hash">{facts.rootHash.match(/.{4}/g)?.join(' ')}</dd>
          </div>
        </dl>
      </section>

      {/* --- How it signs ----------------------------------------------- */}
      <section className="sheet">
        <SectionHead id="use" title="How it signs">
          <p>
            Your wallet software stays on your computer and never holds a key. The device holds the
            keys and never has a network. Each transaction crosses between them as a QR code you can
            watch.
          </p>
        </SectionHead>
        {/* The notes sit under the sequence on a wide screen, where the figure
            leaves that column empty, and under the figure on a phone, which
            gets the same screen as the device draws it on a portrait panel:
            the landscape one at a phone's width put its text at four pixels. */}
        <div className="sheet-body annotated-split">
          <div className="sheet-aside annotated-seq">
            <SigningSequence />
          </div>
          <div className="annotated-figures">
            <AnnotatedFigure
              file="review"
              className="annotated-figure--wide"
              title="The device's review screen for a transaction it refuses to sign, as its own frontend draws it on the 7 inch panel, with the parts the notes describe numbered."
              callouts={REVIEW}
              marks={reviewMarks}
            />
            <AnnotatedFigure
              file="review-portrait"
              className="annotated-figure--narrow"
              title="The device's review screen for a transaction it refuses to sign, as its own frontend draws it on a 4 inch portrait panel, with the parts the notes describe numbered."
              callouts={REVIEW}
              marks={reviewPortraitMarks}
              sides={{ 'psbt-override': 'left' }}
            />
          </div>
          <div className="sheet-aside annotated-notes">
            <Callouts callouts={REVIEW} />
            <p className="sheet-links">
              <Link href={await docHref('docs/USING.md')} className="sheet-link">
                Every screen, and what each one refuses
              </Link>
            </p>
          </div>
        </div>
      </section>

      {/* --- Check it yourself ------------------------------------------ */}
      <section className="sheet">
        <SectionHead id="root" title="Check it yourself">
          <p>
            The manifest root at the top of this page is the SHA-256 of a plain{' '}
            <code className="code">sha256sum</code> listing of the device&rsquo;s own code (its
            packages, specifications and provisioning, and the lockfile that pins every dependency),
            and the lock screen shows the same number. Build the source, run one command, compare.
            If the two differ, do not type your PIN.
          </p>
        </SectionHead>
        <div className="sheet-body sheet-body--split">
          <div className="sheet-aside">
            <p>
              Nothing has been released yet, so this is the root of the code as it stands, read from
              the repository when this page was built. Signed releases are planned, not built.
            </p>
            <p className="sheet-links">
              <Link
                href={await docHref('docs/VERIFICATION.md', 'the-five-things-you-can-check')}
                className="sheet-link"
              >
                The five checks you can run
              </Link>
              <Link href={await docHref('docs/THREAT-MODEL.md')} className="sheet-link">
                The threat model
              </Link>
            </p>
          </div>
          <pre className="terminal" aria-label="Recomputing this build's manifest root">
            {/* Two commands, not one joined with &&: on a phone the line
                wrapped inside the URL and left "&& cd" on a line of its own. */}
            <span className="terminal-p">$ </span>git clone {REPO_URL}
            {'\n'}
            <span className="terminal-p">$ </span>cd nullroute
            {'\n'}
            <span className="terminal-p">$ </span>sha256sum -c MANIFEST.lock
            {'\n'}
            <span className="terminal-ok">package-lock.json: OK</span>
            {'\n'}
            <span className="terminal-ok">package.json: OK</span>
            {'\n'}
            <span className="terminal-p">{`… and ${String(facts.files - 2)} more, each OK`}</span>
            {'\n'}
            <span className="terminal-p">$ </span>sha256sum MANIFEST.lock
            {'\n'}
            <span className="terminal-h">{facts.rootHash}</span>
            {'  MANIFEST.lock'}
          </pre>
        </div>
      </section>

      {/* --- Specification ---------------------------------------------- */}
      <section className="sheet">
        <SectionHead id="specification" title="Specification">
          <p>
            What it does, what it refuses, and where it is weak. Each line names the document that
            says it in full, and{' '}
            <Link href={await docHref('docs/THREAT-MODEL.md')} className="sheet-link">
              the threat model
            </Link>{' '}
            says what it does not protect against.
          </p>
        </SectionHead>
        <table className="spec">
          <thead>
            <tr>
              <th scope="col">Parameter</th>
              <th scope="col">Value</th>
              <th scope="col" className="spec-ref">
                Document
              </th>
            </tr>
          </thead>
          <tbody>
            {spec.map((row) => (
              <tr key={row.term}>
                <th scope="row">{row.term}</th>
                <td>
                  <span className="spec-value">{row.value}</span>
                  <span className="spec-detail">{row.body}</span>
                </td>
                <td className="spec-ref">
                  <Link href={row.href}>{row.cite}</Link>
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row">Checked by</th>
              <td>
                <span className="spec-value">
                  {facts.specs} specifications, {facts.invariants} invariants, {facts.tests} tests
                </span>
                <span className="spec-detail">
                  Every invariant is bound to tests, and CI runs all of it on every push.
                </span>
              </td>
              <td className="spec-ref">
                <Link href={await docHref('docs/VERIFICATION.md', '3-the-verification-report')}>
                  VERIFICATION.md
                </Link>
              </td>
            </tr>
          </tbody>
        </table>
        <div className="spec-note">
          <p>
            What any air-gapped signer should show you and refuse to do is written down apart from
            this one, in a draft signer profile: {profile.requirementCount} requirements and{' '}
            {profile.caseCount} portable test cases whose expected values come from Bitcoin Core and
            the BIP texts, never from nullroute.
            {profile.others.length === 0
              ? ' The kit runs against any signer through an adapter.'
              : ` The kit already runs against ${profile.others.map((o) => `${o.label}’s`).join(' and ')} own code${kitChanges(profile)}.`}
          </p>
          <p className="sheet-links">
            <Link href="/profile" className="sheet-link">
              Read the profile
            </Link>
            <Link href={await docHref('conformance/README.md')} className="sheet-link">
              Run the kit
            </Link>
          </p>
        </div>
      </section>

      {/* --- Parts ------------------------------------------------------ */}
      <section className="sheet">
        <SectionHead id="hardware" title="Parts">
          <p>
            Off the shelf, nothing to solder, roughly {cost}. Flash the image to the card, check it,
            and assemble. The same card carries a smaller build, a Zero&nbsp;2&nbsp;W behind a 4
            inch panel, in bring-up with the rest.
          </p>
        </SectionHead>
        <div className="sheet-body bom">
          <figure className="bom-figure">
            <AssemblingBuild initial={partsFrame(1).prims} />
            <figcaption>
              The reference build from behind, apart. Board dimensions from Raspberry Pi&rsquo;s
              drawing of the Pi&nbsp;5, in millimetres.
            </figcaption>
          </figure>
          <div className="bom-list">
            <table className="bom-table">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Part</th>
                </tr>
              </thead>
              <tbody>
                {items.map((part) => (
                  <tr key={part.part}>
                    <td className="bom-item">
                      {part.item === undefined ? (
                        <span className="bom-none" aria-hidden="true">
                          &ndash;
                        </span>
                      ) : (
                        <span className="balloon-key">{part.item}</span>
                      )}
                    </td>
                    <td>
                      <span className="bom-part">{part.what}</span>
                      <span className="bom-kind">{part.part}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="sheet-links">
              <Link href={START_HREF} className="sheet-link">
                How to build one
              </Link>
            </p>
          </div>
        </div>
      </section>

      {/* --- Where it stands -------------------------------------------- */}
      <section className="sheet">
        <SectionHead id="status" title="Where it stands">
          <p>
            Phases 1 to {built} of {phases.length} are built, apart from signing and publishing a
            release. One person has written it and nobody else has reviewed it yet, so keep real
            money off it until hardware bring-up and an outside review are both done.
          </p>
        </SectionHead>
        <ol className="phases">
          {phases.map((phase) => (
            <li key={phase.number} className={`phase phase--${phase.kind}`}>
              <span className="phase-no">Phase {phase.number}</span>
              <span className="phase-state">
                <PhaseDot kind={phase.kind} />
                {phaseLabel(phase.kind)}
              </span>
              <span className="phase-scope">{phase.scope}</span>
            </li>
          ))}
        </ol>
        <p className="sheet-links">
          <Link href="/status#log" className="sheet-link">
            Everything that has landed
          </Link>
          <Link href="/status" className="sheet-link">
            The roadmap
          </Link>
          <Link href="/about" className="sheet-link">
            Who maintains it
          </Link>
        </p>
      </section>
    </>
  )
}
