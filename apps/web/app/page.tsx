import { SectionHead } from '../components/SectionHead'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { readFacts } from '../lib/facts'
import { readParts, readPhases } from '../lib/status'
import { changedTheProfile, countWord, readProfile } from '../lib/profile'
import { docCite, docHref } from '../lib/docbook'
import { REPO_URL } from '../lib/site'
import { HERO_VIEWBOX, heroDetail, heroFrame, partsFrame } from '../lib/drawing/scenes'
import { AssemblingBuild } from '../components/drawing/Moving'
import { Drawing } from '../components/drawing/Drawing'
import { AnnotatedFigure, Callouts, type Callout } from '../components/AnnotatedScreen'
import { around, readMarks } from '../lib/marks'
import { Hash } from '../components/report'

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
 * tree, and every specification row cites its section through docCite,
 * which names the section and stops the build if the anchor is gone.
 *
 * HONEST ABOUT STATE IN THE FIRST SCREEN, beside the call to action.
 */

/** A specification line: the value in a few words, then what qualifies it. */
interface Row {
  readonly term: string
  readonly value: string
  readonly body: ReactNode
  /** The heading that says it in full, its chapter, and where it is published. */
  readonly label: string
  readonly chapter: string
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
/** The review on an ordinary day: what a person reads every other time. */
const CLEAN: readonly Callout[] = [
  {
    id: 'psbt-quorum',
    side: 'left',
    note: 'Which wallet signs, its name in full, then the signatures so far and how many the quorum needs.',
  },
  {
    id: 'psbt-first-output',
    side: 'left',
    note: 'Every output: the amount, the address in full, your note, and whether it leaves the wallet.',
  },
  {
    id: 'psbt-refusal',
    side: 'bottom',
    note: 'Sign stays off until you have scrolled to the end, past the change and the fee.',
  },
]

const REVIEW: readonly Callout[] = [
  {
    id: 'psbt-blocking',
    side: 'left',
    note: 'A block comes first, with its reason in words.',
  },
  {
    id: 'psbt-warnings',
    side: 'left',
    note: 'Warnings that do not stop it signing sit above the outputs, where they are read first.',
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
    note: 'Sign stays disabled until the tick.',
  },
]

/**
 * ", and three results from running it have changed the profile or its
 * vectors", or nothing. Not "their findings": read after the other signers'
 * names, that credited their teams with runs this project made.
 */
function kitChanges(profile: ReturnType<typeof readProfile>): string {
  const n = profile.others.reduce(
    (sum, o) => sum + changedTheProfile(profile.findings.get(o.label) ?? []),
    0
  )
  if (n === 0) return ''
  return `, and ${countWord(n)} ${n === 1 ? 'result' : 'results'} from running it ${n === 1 ? 'has' : 'have'} changed the profile or its vectors`
}

export default async function Home() {
  const facts = readFacts()
  const checkedBy = await docCite('docs/VERIFICATION.md', '3-the-verification-report')
  const phases = readPhases()
  const profile = readProfile()
  const { parts, cost } = readParts()
  // "Build one" and "How to build one" landed on the install chapter, whose
  // first option is running it on your computer: neither went anywhere about
  // building one. Both go to the parts, which the chapter follows with the
  // card, the flashing and the first boot.
  const partsHref = await docHref('docs/INSTALL.md', 'what-you-need')
  const cleanIds = CLEAN.map((c) => c.id)
  const cleanMarks = readMarks('review-clean', cleanIds)
  const cleanPortraitMarks = readMarks('review-clean-portrait', cleanIds)
  const reviewIds = REVIEW.map((c) => c.id)
  const reviewMarks = readMarks('review', reviewIds)
  const reviewPortraitMarks = readMarks('review-portrait', reviewIds)
  // Detail A: the two hashes and their labels, by their text, with a margin.
  const lockMarks = readMarks('lock', ['root-label', 'root-hash', 'verity-label', 'verity-hash'])
  const attest = around(lockMarks, 14)
  const built = Math.max(...phases.filter((p) => p.kind !== 'not-started').map((p) => p.number))
  const items = parts
    .map((part) => ({ ...part, item: ITEM[part.part] }))
    .sort((a, b) => (a.item ?? 99) - (b.item ?? 99))

  // Before you use it: the limits that change what a user does, near the top,
  // where the specification's rows sit five screens down. Each says what to
  // do, and links to the section that argues it.
  const limits: readonly Row[] = [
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

  const spec: readonly Row[] = [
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

  return (
    <>
      {/* --- Title sheet ------------------------------------------------ */}
      <section className="sheet sheet--hero" aria-labelledby="title">
        <div className="hero">
          <div className="hero-copy">
            <h1 id="title">An air-gapped Bitcoin signer you build from a Raspberry&nbsp;Pi</h1>
            {/* What sets it apart, then what it takes. This was a run of
                counts and conditions ("43 specifications and 438
                invariants... for that one signature") that a first reading
                could not hold; the counts are in the specification's Checked
                by row, beside their unit. */}
            <p className="hero-lead">
              An unmodified build will not start unless its own verification passed, and before it
              asks for a passphrase it shows a hash over its source that you can recompute with{' '}
              <code className="code">sha256sum</code>. The device reports that hash itself, so it
              catches an accident or a crude substitution, not a replaced build.
            </p>
            <p className="hero-lead hero-lead--next">
              Off-the-shelf parts, roughly {cost}, nothing to solder. Its image has no network
              drivers or firmware, and transactions cross to it and back as QR codes. The
              board&rsquo;s radio chip is still there, so anyone who can rewrite the card can put
              the drivers back.
            </p>
            {/* Before the buttons, in ink: what a stranger needs to know
                before following any of them. */}
            <p className="hero-state">
              Pre-release and unaudited. It runs on your computer today and its card image boots in
              an emulator, QEMU; bring-up on a real Pi is next. Keep real money off it until it has
              run on real hardware and someone other than the author has reviewed it, and then use
              it as one key of a multisig quorum, never the only one.
            </p>
            <div className="hero-cta">
              {/* The most concrete thing on offer: the whole device on your
                  own computer, before anyone buys a part. Not "in your
                  browser": the page behind it starts with git clone, and a
                  button that promised a demo broke trust on the first click. */}
              <Link
                href={await docHref('docs/INSTALL.md', 'running-it-on-your-computer')}
                className="btn btn-primary"
              >
                Run it on your computer
              </Link>
              {/* The two links wrap as one: alone, Source fell to a line of
                  its own under a phone's button. */}
              <span className="hero-cta-links">
                <Link href={partsHref} className="sheet-link">
                  Build one
                </Link>
                <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="sheet-link">
                  Source <span aria-hidden="true">&#8599;</span>
                </a>
              </span>
            </div>
          </div>
          <figure className="hero-figure">
            <Drawing
              prims={[...heroFrame().prims, ...heroDetail(attest, lockMarks.panel)]}
              viewBox={HERO_VIEWBOX}
            />
            {/* Detail A: the box the balloon marks, cropped from the same
                render at the panel's own pixel size, so the two hashes read.
                A view box over the image, not a second screenshot, so it
                cannot drift from the screen it is a detail of. */}
            <div className="hero-detail">
              <span className="balloon-key" aria-hidden="true">
                A
              </span>
              <svg
                className="hero-detail-screen"
                viewBox={`${String(attest.x)} ${String(attest.y)} ${String(attest.w)} ${String(attest.h)}`}
                width={attest.w}
                height={attest.h}
                role="img"
                aria-label="Detail A: the lock screen's manifest root and system partition hashes, at the panel's own size"
              >
                <image
                  href="/device/lock.png"
                  width={lockMarks.panel.w}
                  height={lockMarks.panel.h}
                />
              </svg>
            </div>
            <figcaption>
              The reference build from the front, in millimetres from Raspberry Pi&rsquo;s drawings,
              showing its lock screen. A, the two hashes on it at the panel&rsquo;s own size: the
              first is the root in the title block below, shortened to its first and last eight
              characters. The second is a sample, because only a card image has a system partition
              to hash.
            </figcaption>
          </figure>
        </div>
        {/* The build's title block: what identifies this exact tree. */}
        <dl className="titleblock" aria-label="This build">
          <div className="titleblock-root">
            <dt>Manifest root of the current source</dt>
            <dd>
              <Hash value={facts.rootHash} className="hash-grid titleblock-hash" />
            </dd>
          </div>
        </dl>
      </section>

      {/* --- Before you use it ------------------------------------------ */}
      <section className="sheet">
        <SectionHead id="before" title="Before you use it">
          <p>
            Five limits that change what you should do with it.{' '}
            <Link href={await docHref('docs/THREAT-MODEL.md', 'out-of-scope')} className="link">
              The threat model
            </Link>{' '}
            lists the rest.
          </p>
        </SectionHead>
        <table className="spec">
          <thead>
            <tr>
              <th scope="col">Limit</th>
              <th scope="col">What to do</th>
              <th scope="col" className="spec-ref">
                In full
              </th>
            </tr>
          </thead>
          <tbody>
            {limits.map((row) => (
              <tr key={row.term}>
                <th scope="row">{row.term}</th>
                <td>
                  <span className="spec-value">{row.value}</span>
                  <span className="spec-detail">{row.body}</span>
                </td>
                <td className="spec-ref">
                  <Link href={row.href}>{row.label}</Link>
                  <span className="spec-ref-chapter">{`in ${row.chapter}`}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
        {/* The notes beside the balloons on a wide screen, and under the
            figure on a phone, which gets the same screen as the device draws
            it on a portrait panel: the landscape one at a phone's width put
            its text at four pixels.

            An ordinary review first. With only the blocked one, the page
            showed what the device stops and never what it shows you when
            nothing is wrong, which is every other time. */}
        <div className="sheet-body figure-block">
          <h3 className="figure-head figure-head--top">An ordinary transaction</h3>
          <div className="annotated-split">
            <div className="annotated-figures">
              <AnnotatedFigure
                file="review-clean"
                className="annotated-figure--wide"
                title="The device's review screen for an ordinary transaction with nothing wrong in it, as its own frontend draws it on the 7 inch panel, with the parts the notes describe numbered."
                callouts={CLEAN}
                marks={cleanMarks}
              />
              <AnnotatedFigure
                file="review-clean-portrait"
                className="annotated-figure--narrow"
                title="The device's review screen for an ordinary transaction with nothing wrong in it, as its own frontend draws it on a 5 inch portrait panel, with the parts the notes describe numbered."
                callouts={CLEAN}
                marks={cleanPortraitMarks}
              />
            </div>
            <div className="sheet-aside annotated-notes">
              <h3 className="figure-head figure-head--side">An ordinary transaction</h3>
              <Callouts callouts={CLEAN} />
            </div>
          </div>
        </div>
        <div className="sheet-body figure-block">
          <h3 className="figure-head figure-head--top">A transaction it blocks</h3>
          <div className="annotated-split">
            <div className="annotated-figures">
              <AnnotatedFigure
                file="review"
                className="annotated-figure--wide"
                title="The device's review screen for a transaction it blocks until you override, as its own frontend draws it on the 7 inch panel, with the parts the notes describe numbered."
                callouts={REVIEW}
                marks={reviewMarks}
              />
              <AnnotatedFigure
                file="review-portrait"
                className="annotated-figure--narrow"
                title="The device's review screen for a transaction it blocks until you override, as its own frontend draws it on a 5 inch portrait panel, with the parts the notes describe numbered."
                callouts={REVIEW}
                marks={reviewPortraitMarks}
                sides={{ 'psbt-override': 'left' }}
              />
            </div>
            <div className="sheet-aside annotated-notes">
              <h3 className="figure-head figure-head--side">A transaction it blocks</h3>
              <Callouts callouts={REVIEW} />
            </div>
          </div>
        </div>
        {/* Every section's links end it, bottom left. They sat in the left
            column, the right column or under a table depending on the
            section, so a reader had to look for them each time. */}
        <p className="sheet-links sheet-foot">
          <Link href={await docHref('docs/USING.md')} className="sheet-link">
            Every screen, and what each one refuses
          </Link>
        </p>
      </section>

      {/* --- Parts ------------------------------------------------------ */}
      <section className="sheet">
        <SectionHead id="hardware" title="Parts">
          <p>
            The parts below come to roughly {cost} at the prices listed, checked on 19 December
            2026. Flash the image to the card, check it, and assemble. The same card carries a
            smaller build, a Zero&nbsp;2&nbsp;W or a Pi&nbsp;3 with a 4 or 5 inch panel, in bring-up
            with the rest.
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
                  <th scope="col">Price</th>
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
                    {/* Per part, as the README has it, so the total above
                        can be added up rather than taken on trust. */}
                    <td className="bom-price">{part.price}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="sheet-links sheet-foot">
          <Link href={partsHref} className="sheet-link">
            How to build one
          </Link>
        </p>
      </section>

      {/* --- Check it yourself ------------------------------------------ */}
      <section className="sheet">
        <SectionHead id="root" title="Check it yourself">
          <p>
            The manifest root at the top of this page is the SHA-256 of a plain{' '}
            <code className="code">sha256sum</code> listing of the device&rsquo;s own code (its
            packages, specifications and provisioning, and the lockfile that pins every dependency),
            and the lock screen shows the same number. Clone the source, run two commands, compare.
            If the two differ, do not type your passphrase.
          </p>
        </SectionHead>
        <div className="sheet-body sheet-body--split">
          <div className="sheet-aside">
            {/* No commit hash here. vercel.json pins the hash of every inline
                script, those scripts carry every string this page renders,
                and vercel.json is committed: a page that names the commit
                holding its own policy can never match it. The root depends
                on the tree alone, so it can be quoted. */}
            <p>
              Nothing has been released yet, so this is the root of the newest commit when this page
              was built. A commit since then that changed the device&rsquo;s code has a root of its
              own, and <code className="code">git log -- MANIFEST.lock</code> lists every such
              change. What has to agree is your checkout and the device you built from it. Signed
              releases are planned, not built.
            </p>
            <p>
              The lock screen&rsquo;s five self-checks are the device checking itself. The ones
              below are yours, and need nothing from this project but its source.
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
            {/* A comment, not output: sha256sum prints every line, and a
                made-up summary line on the block that says "check it
                yourself" is invented output. */}
            <span className="terminal-p">{`# ${String(facts.files - 2)} more lines, each ending OK`}</span>
            {'\n'}
            <span className="terminal-p">$ </span>sha256sum MANIFEST.lock
            {'\n'}
            <span className="terminal-h">{facts.rootHash}</span>
            {'  MANIFEST.lock'}
          </pre>
        </div>
        <p className="sheet-links sheet-foot">
          <Link
            href={await docHref('docs/VERIFICATION.md', 'the-five-things-you-can-check')}
            className="sheet-link"
          >
            The checks you run yourself
          </Link>
          <Link href={await docHref('docs/THREAT-MODEL.md')} className="sheet-link">
            The threat model
          </Link>
        </p>
      </section>

      {/* --- Specification ---------------------------------------------- */}
      <section className="sheet">
        <SectionHead id="specification" title="Specification">
          <p>
            What it does, what it refuses, and where it is weak. Each line names the section that
            says it in full, and{' '}
            <Link href={await docHref('docs/THREAT-MODEL.md')} className="link">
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
                In full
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
                  <Link href={row.href}>{row.label}</Link>
                  <span className="spec-ref-chapter">{`in ${row.chapter}`}</span>
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row">Tested by</th>
              <td>
                <span className="spec-value">
                  {facts.specs} specifications, {facts.invariants} invariants, {facts.tests} tests
                </span>
                <span className="spec-detail">
                  Each of these invariants is bound to tests. CI runs them all on every push, and
                  beside them the recovery drill against Bitcoin Core, which no spec can declare
                  because it needs a node.
                </span>
              </td>
              <td className="spec-ref">
                <Link href={checkedBy.href}>{checkedBy.label}</Link>
                <span className="spec-ref-chapter">{`in ${checkedBy.chapter}`}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* --- Signer profile ---------------------------------------------- */}
      {/* Its own sheet, not a note under the specification: the profile is
          the project's second deliverable, and under the table it read as a
          footnote to "Tested by". */}
      <section className="sheet">
        <SectionHead id="profile" title="The signer profile">
          <p>
            A separate draft standard for what any air-gapped signer should show you and refuse to
            do: {profile.requirementCount} requirements and {profile.caseCount} portable test cases,
            whose expected values come from Bitcoin Core and the BIP texts, never from nullroute.
            {profile.others.length === 0
              ? ' The conformance kit runs against any signer through an adapter.'
              : ` The conformance kit already runs against ${profile.others.map((o) => `${o.label}’s`).join(' and ')} own code${kitChanges(profile)}.`}
          </p>
        </SectionHead>
        <p className="sheet-links sheet-foot">
          <Link href="/profile" className="sheet-link">
            Status and results
          </Link>
          <Link href={await docHref('conformance/README.md')} className="sheet-link">
            Run the kit
          </Link>
        </p>
      </section>

      {/* --- Where it stands -------------------------------------------- */}
      <section className="sheet">
        <SectionHead id="status" title="Where it stands">
          <p>
            Phases 1 to {built} of {phases.length} are built, apart from signing and publishing a
            release. Next comes hardware bring-up on a Pi&nbsp;5 and a Pi&nbsp;4, then a review by
            someone other than the author, then a first signed release.
          </p>
        </SectionHead>
        <p className="sheet-links sheet-foot">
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
