import { PageHead } from '../../components/PageHead'
import type { Metadata } from 'next'
import Link from 'next/link'
import { readLog, readPhases, type LogEntry } from '../../lib/status'
import { readProfile, statusKind } from '../../lib/profile'
import { OG_IMAGE, REPO_URL } from '../../lib/site'
import { PhaseTable } from '../../components/PhaseTable'
import { A, InlineMd, Prose, Ruled, Source } from '../../components/report'
import { SectionHead } from '../../components/SectionHead'

/** The log entries shown here. The file has all of them, a link away. */
const RECENT = 8

/**
 * A headline without its trailing spec ids, "(INV-UI-123)". They let a
 * maintainer find the test; on a page about progress they are noise, and the
 * changelog a link away keeps them.
 */
function plain(headline: string): string {
  return headline.replace(/\s*\([^()]*\b(?:INV|SP)-[A-Z]+-\d+[^()]*\)(?=\.?$)/, '')
}

/** Consecutive entries under one date, in the log's own order. */
function byDate(entries: readonly LogEntry[]) {
  const groups: { date: string; entries: LogEntry[] }[] = []
  for (const entry of entries) {
    const last = groups.at(-1)
    if (last?.date === entry.date) last.entries.push(entry)
    else groups.push({ date: entry.date, entries: [entry] })
  }
  return groups
}

export const metadata: Metadata = {
  title: 'Status and roadmap',
  description:
    'Where nullroute stands: phases 1 to 4 of 7 built, hardware bring-up on a Pi 5 and a Pi 4 next, then a review by someone other than the author and a first signed release. What each milestone proves, and what the device does not protect against.',
  openGraph: { title: 'Status and roadmap | nullroute', images: [OG_IMAGE] },
}

/**
 * The plan, as status.
 *
 * A LINE MOVES ONLY WHEN THE THING IT DESCRIBES HAS HAPPENED. The phases are
 * the README's own table, and the milestones say what each one proves and
 * what changes when it lands, so a reader can hold the project to them. There
 * are no dates: a date nobody is accountable to is a guess dressed as a plan.
 */

const NEXT: readonly { title: string; proves: string; changes: string }[] = [
  {
    title: 'Hardware bring-up on a Pi\u00a05 and a Pi\u00a04',
    proves:
      'The firmware path from power-on to the kernel, the panel and its touch controller, the webcam streaming to the kiosk, the layout on the real panel, and the Argon2id cost on the board. Each is recorded with evidence rather than a claim.',
    changes:
      'The profile rows that say "unverified until bring-up" or "unverified on the panel" move, one at a time, as their evidence is committed. Photographs of the real device replace the panel renders.',
  },
  {
    title: 'An outside review of the code that holds keys',
    proves:
      'That somebody other than the author has read the entropy, derivation, review and signing paths and the specs they are held to. The spec system checks that every invariant is bound to a passing test; only a reviewer can say the tests are enough and the specs are right.',
    changes:
      'The site names the reviewer and links the report and its fixes. One review is not an audit, so the word "unaudited" stays until a scoped audit is published.',
  },
  {
    title: 'A first tagged release',
    proves:
      'That a card image can be published with its SHA256SUMS, a signature and a manifest root, so a lock screen has a published number to be compared against. The build already pins its Debian packages to one archive snapshot, so a later build of the same tag sees the same inputs.',
    changes: 'The lock screen stops being comparable only against your own build.',
  },
  {
    title: 'The signer profile through public review',
    proves:
      'Whether people who build signers and coordinators accept the positions the profile takes, and whether a second implementation can meet it as written.',
    changes: 'The profile leaves version 0.1 with a record of each decision and who argued it.',
  },
]

const NOT_COVERED: readonly (readonly [string, string])[] = [
  [
    'No secure element',
    'Someone holding the SD card is limited by your passphrase and Argon2id at 64 MiB and three passes, and nothing else. Use it as one key in a multisig quorum with devices from other makers, never as sole custody.',
  ],
  [
    'The boot partition is not covered',
    'dm-verity detects modification of the system partition and does not prevent it. An attacker who rewrites the boot partition supplies their own root hash. A signed boot chain closes that in phase 7, last because it burns one-time fuses.',
  ],
  [
    'The browser is the weakest part',
    'The screens run in a Chromium kiosk. The daemon holds the keys and hands the screens public data and transactions, with three exceptions you ask for: the mnemonic once at setup, a child mnemonic, and a backup sealed under your passphrase. So keeping keys in the daemon limits a compromised browser to what the daemon hands it, the mnemonic at setup among it. It does not stop that browser from drawing a review that is not the transaction being signed.',
  ],
  [
    'Side channels and physical attack',
    'Power, electromagnetic and timing attacks against the Pi, and sophisticated attacks on the card or the chip, are out of scope and stated so.',
  ],
  [
    'Coercion',
    'Hidden profiles and a wipe PIN are planned for phase 7. When they exist they buy time against somebody unsophisticated and nothing more, because this codebase is public.',
  ],
]

export default function StatusPage() {
  const phases = readPhases()
  // The device, the profile and the kit. Entries about this website are in
  // CHANGELOG.md and the commit log, and leading a reader's first look at
  // progress with CSP headers and a console move says the wrong thing.
  const log = readLog().filter((entry) => !entry.site && !entry.harness)
  const profile = readProfile()
  const open = profile.conformance.filter((r) => statusKind(r.status) !== 'met').length

  return (
    <>
      <PageHead title="Status and roadmap">
        <Prose className="mt-6 text-[1.125rem]">
          <p>
            The signer is phases 1 to 4. The wallet layer, phase 5, is a lower assurance tier, and
            the companion, phase 6, runs on a networked machine and never on the device. Neither
            starts until the signer has run on the board and been reviewed. Keep real money off it
            until then.
          </p>
        </Prose>
      </PageHead>
      {/* Sheets like the front page's and the profile's: the head in the
          left column with its lead beside it, the body full width under both. */}
      <section className="sheet" id="phases" aria-labelledby="phases-title">
        <SectionHead id="phases-title" title="What is built">
          <p>
            The phases run in this order so that a large feature set cannot erode the assurance of
            the small part that holds keys. The wallet layer is specified so that it can propose a
            transaction and never sign one, and so that removing it leaves a working signer with no
            other change. The direction of that dependency is already a lint rule with its own
            tests, before a line of the wallet exists.
          </p>
        </SectionHead>
        <div className="sheet-body">
          <PhaseTable phases={phases} />
          <Source>
            the status table in{' '}
            <A href={`${REPO_URL}#status`} external>
              README.md
            </A>
            , read when this site was built. The state column is quoted, not summarised.
          </Source>
        </div>
      </section>

      <section className="sheet" id="next" aria-labelledby="next-title">
        <SectionHead id="next-title" title="What comes next">
          <p>
            By its own tests the software meets {profile.conformance.length - open} of the
            profile&rsquo;s {profile.conformance.length} requirements; met means a bound test
            passes, not that a Pi has shown it, and Pi bring-up is next. Most of the other {open}{' '}
            wait on the board or a manual check.{' '}
            <Link href="/profile#conformance" className="link">
              Which ones, and why
            </Link>
            .
          </p>
        </SectionHead>
        <div className="sheet-body">
          <ol className="border-t-[1.5px] border-ink">
            {/* One header for the column, rather than the same label in every
                row; each row keeps it for a screen reader. */}
            <li
              aria-hidden="true"
              className="hidden border-b border-ink py-2.5 md:grid md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)] md:gap-6"
            >
              <span />
              <span className="label">Milestone</span>
              <span className="label">What changes</span>
            </li>
            {NEXT.map((step, i) => (
              <li
                key={step.title}
                className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 gap-y-4 border-b border-line py-5 md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)] md:gap-6"
              >
                {/* Beside its heading at every width, on the heading's first
                    line. On a phone it sat alone above the heading, an orange
                    number on a line of its own, which reads as an eyebrow. */}
                <span className="font-mono text-sm leading-[1.71875rem] text-signal-text tabular-nums">
                  {String(i + 1)}
                </span>
                <div className="min-w-0">
                  <h3 className="font-semibold text-[1.25rem] leading-snug text-ink">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-[1rem] leading-relaxed text-body">{step.proves}</p>
                </div>
                <div className="col-start-2 min-w-0 md:col-start-auto">
                  <div className="label md:sr-only">What changes</div>
                  <p className="mt-1.5 font-sans text-[0.9375rem] leading-relaxed text-body">
                    {step.changes}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="sheet" id="log" aria-labelledby="log-title">
        <SectionHead id="log-title" title="What has landed">
          <p>
            The latest {String(RECENT)} changes to the device, the profile and the kit, newest
            first.
          </p>
        </SectionHead>
        <div className="sheet-body">
          {/* Each date once, beside everything that landed on it: printed on
              every entry, a busy day was a column of the same date. */}
          <ol className="border-t-[1.5px] border-ink">
            {byDate(log.slice(0, RECENT)).map(({ date, entries }) => (
              <li
                key={date}
                className="grid gap-1 border-b border-line py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-6"
              >
                <time
                  dateTime={date}
                  className="font-mono text-[0.8125rem] text-muted tabular-nums pt-0.5"
                >
                  {date}
                </time>
                {/* Headlines only. The rest of an entry is written for whoever
                    maintains the code (invariant ids, the fault it fixed), and
                    eight of them in full buried what landed under how. */}
                <ol className="min-w-0 max-w-[72ch] space-y-3">
                  {entries.map((entry) => (
                    <li key={entry.headline} className="text-[1rem] leading-snug text-ink">
                      <InlineMd text={plain(entry.headline)} />
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
          <Source>
            <A href={`${REPO_URL}/blob/main/CHANGELOG.md`} external>
              CHANGELOG.md
            </A>
            , read when this site was built, has every entry in full, with the reasoning and the
            invariants behind it, and the changes to this website, which are left out here.
          </Source>
        </div>
      </section>

      <section className="sheet" id="limits" aria-labelledby="limits-title">
        <SectionHead id="limits-title" title="What it does not protect against">
          <p>
            The full list is in the{' '}
            <Link href="/docs/threat-model" className="link">
              threat model
            </Link>
            , and it is long. If a limit there is understated, that is worth reporting: overclaiming
            in the threat model is itself a security bug here.
          </p>
        </SectionHead>
        <div className="sheet-body">
          <Ruled items={NOT_COVERED} />
        </div>
      </section>
    </>
  )
}
