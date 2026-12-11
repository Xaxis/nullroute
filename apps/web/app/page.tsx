import Link from 'next/link'
import type { ReactNode } from 'react'
import { readFacts } from '../lib/facts'
import { readLog, readParts, readPhases, type Phase } from '../lib/status'
import { changedTheProfile, countWord, readProfile } from '../lib/profile'
import { docHref } from '../lib/docbook'
import { REPO_URL, START_HREF } from '../lib/site'
import { HERO_YAW, heroFrame, partsFrame } from '../lib/drawing/scenes'
import { AssemblingBuild, TurningBuild } from '../components/drawing/Moving'
import { Shot, ShotOverlays, checkedScreens, type Screen } from '../components/Device'
import { InlineMd } from '../components/report'
import { SigningSequence } from '../components/SigningSequence'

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

function screenFor(screens: readonly Screen[], file: string): Screen {
  const screen = screens.find((s) => s.file === file)
  if (screen === undefined) throw new Error(`nullroute.diy: no device screen named ${file}`)
  return screen
}

function SectionHead({
  n,
  id,
  title,
  children,
}: {
  n: string
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <header className="sheet-head">
      <h2 id={id}>
        <span className="sheet-no">{n}</span>
        {title}
      </h2>
      <div className="sheet-lead">{children}</div>
    </header>
  )
}

interface Row {
  readonly term: string
  readonly body: ReactNode
  readonly cite: string
  readonly href: string
}

const PHASE_STATE: Record<Phase['kind'], string> = {
  complete: 'Built',
  partial: 'Built, with exceptions',
  'not-started': 'Not started',
}

/** Which balloon on the parts drawing each README row is. */
const ITEM: Record<string, number> = { Screen: 1, Board: 2, Storage: 3, Camera: 4, Dice: 5 }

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
  // The latest entries as they are, not a selection. Entries about this
  // website stay on the roadmap page: this section is about the device.
  const recent = readLog()
    .filter((entry) => !entry.site)
    .slice(0, 4)
  const profile = readProfile()
  const { parts, cost } = readParts()
  const screens = checkedScreens(facts.has)
  const built = Math.max(...phases.filter((p) => p.kind !== 'not-started').map((p) => p.number))
  const items = parts
    .map((part) => ({ ...part, item: ITEM[part.part] }))
    .sort((a, b) => (a.item ?? 99) - (b.item ?? 99))

  const steps = [
    { key: 'A', title: 'Roll a die a hundred times', screen: screenFor(screens, 'dice') },
    { key: 'B', title: 'Write the 24 words down, once', screen: screenFor(screens, 'seed') },
    { key: 'C', title: 'Read the transaction, then sign', screen: screenFor(screens, 'review') },
  ]

  const spec: readonly Row[] = [
    {
      term: 'Network',
      body: 'No Wi-Fi or Bluetooth driver or firmware, no SSH, no DHCP client in the image. The radio chip is still on the board, so anyone who can rewrite the card can put them back.',
      cite: 'VERIFICATION.md',
      href: await docHref('docs/VERIFICATION.md', 'hardware'),
    },
    {
      term: 'Transport',
      body: 'QR codes both ways: a USB webcam reads them, the screen shows them. Too big for one code, a transaction goes as animated BBQr or UR, which Sparrow, Nunchuk, Coldcard, SeedSigner, Jade and Keystone read.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'codes-too-large-for-one-frame'),
    },
    {
      term: 'Seed',
      body: 'SHA-256 of a hundred d6 rolls as ASCII digits, no trailing newline, so printf and sha256sum reproduce it anywhere. The device can choose instead, and says first that its choice cannot be checked by hand.',
      cite: 'ENTROPY.md',
      href: await docHref('docs/ENTROPY.md', 'mode-a-dice-only'),
    },
    {
      term: 'Review',
      body: 'Every output and which are change, the fee three ways, a quorum’s signatures so far, on the device’s own screen. A blocking warning disables Sign; going past it takes a tick for that one signature.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'signing-a-transaction'),
    },
    {
      term: 'Signatures',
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
      body: (
        <>
          Builds <code className="code">wsh(sortedmulti)</code> quorums and signs taproot quorums a
          coordinator registers. Each device re-derives its own key and refuses a quorum it is not
          part of.
        </>
      ),
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'multisig'),
    },
    {
      term: 'Also',
      body: 'BIP-322 message signing, and checking someone else’s proof with the wallet locked. BIP-85 child seeds. BIP-329 labels.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'proving-an-address-and-checking-a-proof'),
    },
    {
      term: 'Storage',
      body: 'No secure element. The seed is encrypted on the card with AES-256-GCM under a key stretched from your passphrase by Argon2id, 64 MiB and three passes. A copied card is held back by your passphrase and nothing else.',
      cite: 'THREAT-MODEL.md',
      href: await docHref('docs/THREAT-MODEL.md', 'out-of-scope'),
    },
    {
      term: 'Quantum',
      body: 'Signs with secp256k1, which a large enough quantum computer would break, because no post-quantum output type is active on Bitcoin. Nothing on the device changes that yet. The threat model says where your public keys become known and what you can do now.',
      cite: 'THREAT-MODEL.md',
      href: await docHref('docs/THREAT-MODEL.md', 'quantum-computers'),
    },
    {
      term: 'Integrity',
      body: 'Before the PIN, the lock screen shows the manifest root and the dm-verity root of the system partition, read from the live kernel table. dm-verity detects modification of that partition; without a signed boot chain it does not prevent it.',
      cite: 'USING.md',
      href: await docHref('docs/USING.md', 'the-lock-screen'),
    },
    {
      term: 'Recovery',
      body: 'Your words and a standard BIP-380 descriptor recover every wallet in other software, with no nullroute code in the path.',
      cite: 'VERIFICATION.md',
      href: await docHref('docs/VERIFICATION.md', '5-recovering-without-nullroute'),
    },
    {
      term: 'Cryptography',
      body: (
        <>
          Every primitive from Paul Miller&rsquo;s <code className="code">@noble</code> and{' '}
          <code className="code">@scure</code> libraries. None is written here, and no signature is
          ever randomised.
        </>
      ),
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
              <Link href="/docs" className="text-link">
                Read the docs
              </Link>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="text-link">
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
          <div>
            <dt>Files</dt>
            <dd>{facts.files}</dd>
          </div>
          <div>
            <dt>Specifications</dt>
            <dd>{facts.specs}</dd>
          </div>
          <div>
            <dt>Invariants</dt>
            <dd>{facts.invariants}</dd>
          </div>
          <div>
            <dt>Tests</dt>
            <dd>{facts.tests}</dd>
          </div>
        </dl>
      </section>

      {/* --- How it signs ----------------------------------------------- */}
      <section className="sheet">
        <SectionHead n="01" id="use" title="How it signs">
          <p>
            Your wallet software stays on your computer and never holds a key. The device holds the
            keys and never has a network. Each transaction crosses between them as a QR code you can
            watch.
          </p>
        </SectionHead>
        <div className="sheet-body sheet-body--split">
          <SigningSequence />
          <ol className="screens" id="steps">
            {steps.map((step) => (
              <li key={step.key}>
                <Shot screen={step.screen} />
                <p className="screens-title">
                  <span className="screens-key">{step.key}</span>
                  {step.title}
                </p>
                <p className="screens-detail">{step.screen.detail}</p>
              </li>
            ))}
          </ol>
        </div>
        <p className="sheet-more">
          <Link href={await docHref('docs/USING.md')} className="text-link">
            Every screen, and what each one refuses
          </Link>
        </p>
        <ShotOverlays screens={steps.map((step) => step.screen)} closeTo="steps" />
      </section>

      {/* --- Check it yourself ------------------------------------------ */}
      <section className="sheet">
        <SectionHead n="02" id="root" title="Check it yourself">
          <p>
            The root in the title block is the SHA-256 of a plain{' '}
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
                className="text-link"
              >
                The five checks you can run
              </Link>
              <Link href={await docHref('docs/THREAT-MODEL.md')} className="text-link">
                The threat model
              </Link>
            </p>
          </div>
          <pre className="terminal" aria-label="Recomputing this build's manifest root">
            <span className="terminal-p">$ </span>git clone {REPO_URL} &amp;&amp; cd nullroute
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
        <SectionHead n="03" id="specification" title="Specification">
          <p>
            What it does, what it refuses, and where it is weak. Each line names the document that
            says it in full, and{' '}
            <Link href={await docHref('docs/THREAT-MODEL.md')} className="text-link">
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
                <td>{row.body}</td>
                <td className="spec-ref">
                  <Link href={row.href}>{row.cite}</Link>
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row">Checked by</th>
              <td>
                {facts.specs} module specifications and {facts.invariants} invariants, each bound to
                tests, and {facts.tests} tests in the suite. CI runs all of it on every push.
              </td>
              <td className="spec-ref">
                <Link href={await docHref('docs/VERIFICATION.md', '3-the-verification-report')}>
                  VERIFICATION.md
                </Link>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* --- Parts ------------------------------------------------------ */}
      <section className="sheet">
        <SectionHead n="04" id="hardware" title="Parts">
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
              <Link href={START_HREF} className="text-link">
                How to build one
              </Link>
            </p>
          </div>
        </div>
      </section>

      {/* --- The profile ------------------------------------------------ */}
      <section className="sheet">
        <SectionHead n="05" id="profile" title="For every signer">
          <p>
            The draft signer profile says what any air-gapped signer should show you and refuse to
            do: {profile.requirementCount} requirements and {profile.caseCount} portable test cases
            whose expected values come from Bitcoin Core and the BIP texts, never from nullroute.
            {profile.others.length === 0
              ? ' The kit runs against any signer through an adapter.'
              : ` The kit already runs against ${profile.others.map((o) => `${o.label}’s`).join(' and ')} own code${kitChanges(profile)}.`}
          </p>
          <p className="sheet-links">
            <Link href="/profile" className="text-link">
              Read the profile
            </Link>
            <Link href={await docHref('conformance/README.md')} className="text-link">
              Run the kit
            </Link>
          </p>
        </SectionHead>
      </section>

      {/* --- Where it stands -------------------------------------------- */}
      <section className="sheet">
        <SectionHead n="06" id="status" title="Where it stands">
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
              <span className="phase-state">{PHASE_STATE[phase.kind]}</span>
              <span className="phase-bar" aria-hidden="true" />
              <span className="phase-scope">{phase.scope}</span>
            </li>
          ))}
        </ol>
        <div className="revisions">
          <h3>Recent revisions</h3>
          <ol>
            {recent.map((entry, i) => (
              <li key={`${entry.date}-${String(i)}`}>
                <time dateTime={entry.date}>{entry.date}</time>
                <span>
                  <InlineMd text={entry.headline} />
                </span>
              </li>
            ))}
          </ol>
        </div>
        <p className="sheet-links">
          <Link href="/status#log" className="text-link">
            Everything that has landed
          </Link>
          <Link href="/status" className="text-link">
            The roadmap
          </Link>
          <Link href="/about" className="text-link">
            Who maintains it
          </Link>
        </p>
      </section>
    </>
  )
}
