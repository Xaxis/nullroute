import { PageHead } from '../../components/PageHead'
import type { Metadata } from 'next'
import Link from 'next/link'
import {
  changedTheProfile,
  countWord,
  readProfile,
  statusKind,
  type Finding,
} from '../../lib/profile'
import { docHref, requirementHrefs } from '../../lib/docbook'
import { OG_IMAGE, REPO_URL } from '../../lib/site'
import { ResultsTable, requirementHref } from '../../components/ResultsTable'
import { Ruled } from '../../components/report'
import { SectionHead } from '../../components/SectionHead'

export const metadata: Metadata = {
  title: 'Air-gapped signer profile and conformance kit',
  description:
    'A draft specification for air-gapped Bitcoin signers, with requirements for entropy, pre-signing review, signing, software identity, hardware and transport, and a language-neutral conformance kit any signer can run. No expected value in it was produced by nullroute.',
  openGraph: { title: 'Signer profile and conformance kit | nullroute', images: [OG_IMAGE] },
}

/**
 * The signer profile and its conformance kit.
 *
 * THE PART OF THE PROJECT THAT IS FOR EVERYONE ELSE. The device is one
 * implementation; the profile is a proposal any air-gapped signer could be
 * held to, and the kit is how. So this page is careful in the way a proposal
 * has to be: it says the profile is a draft nobody has adopted, it shows
 * nullroute's own open items before anyone has to look for them, and it
 * leaves the second column of the results empty rather than implying a
 * second implementation exists. The full text and the kit's own documents
 * are chapters of the docs; this page is the case for them.
 */

/** A README table cell: plain text with `code` spans and nothing else. */
function inline(text: string) {
  return text.split('`').map((part, i) =>
    i % 2 === 1 ? (
      <code key={i} className="code">
        {part}
      </code>
    ) : (
      part
    )
  )
}

const QUESTIONS: readonly (readonly [string, string])[] = [
  [
    'Where did the seed come from?',
    'A rule for turning dice into a seed that anyone can repeat with coreutils, and the arithmetic for how many rolls are enough.',
  ],
  [
    'What will this signature authorise?',
    'What a signer must show before it signs, what counts as change, and which findings must disable signing until an explicit, single-use override.',
  ],
  [
    'Which software is asking for my passphrase?',
    'A number the user can recompute from source before entering a PIN, and what that number does and does not prove.',
  ],
  [
    'What hardware does the argument assume?',
    'Capabilities rather than models: a display only the signer drives, a way in that is not a network, and radios absent or with their drivers and firmware removed.',
  ],
]

const POSITIONS: readonly (readonly [string, string])[] = [
  [
    '100 rolls, not 99.',
    'Three signers accept 99, which is 255.911 bits. The profile asks for 100, and the cost is that a 99-roll seed from those devices cannot be reproduced here.',
  ],
  [
    'A segwit v0 input without its previous transaction blocks signing.',
    'Its amount is the coordinator’s word, and BIP-174 describes the attack that exploits it. The block can be lifted for one signature, never stored.',
  ],
  [
    'Schnorr signatures with aux_rand fixed to zero.',
    'BIP-340 notes that fresh randomness there increases protection against fault injection. The profile gives that up so anyone holding the seed can recompute every signature byte for byte.',
  ],
  [
    'Change is only what the signer can re-derive.',
    'Anything the PSBT merely claims is shown as a payment, with the claim reported.',
  ],
]

/** The sentence saying how many of one signer's findings changed the profile. */
function changedBy(findings: readonly Finding[]): string {
  const n = changedTheProfile(findings)
  if (n === 0) return ''
  const word = countWord(n)
  return ` ${word.charAt(0).toUpperCase()}${word.slice(1)} ${n === 1 ? 'has' : 'have'} already changed it or its vectors.`
}

export default async function ProfilePage() {
  const profile = readProfile()
  const ours = profile.results.reduce(
    (n, r) => ({ pass: n.pass + r.pass, known: n.known + r.known, fail: n.fail + r.fail }),
    { pass: 0, known: 0, fail: 0 }
  )
  const hrefs = await requirementHrefs()
  const fullText = await docHref('spec/signer-profile.md')
  const kit = await docHref('conformance/README.md')
  const byArea = profile.areas.map((area) => {
    const rows = profile.conformance.filter((row) => row.id.startsWith(`${area.prefix}-`))
    return {
      ...area,
      met: rows.filter((r) => statusKind(r.status) === 'met').length,
      qualified: rows.filter((r) => statusKind(r.status) === 'qualified').length,
      open: rows.filter((r) => statusKind(r.status) === 'open').length,
    }
  })
  const openRows = profile.conformance.filter((r) => statusKind(r.status) !== 'met')

  return (
    <>
      <PageHead title="The signer profile">
        <p className="mt-6 max-w-2xl text-[1.125rem] leading-relaxed text-body">
          What any air-gapped signer should show you, and what it should refuse to do. Air-gapped
          signers agree by convention on things no BIP writes down. The profile writes them down as
          requirements, each naming the check that decides it, and the conformance kit turns the
          testable ones into JSON vectors any signer can run.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
          <Link href={fullText} className="btn btn-primary">
            Read the profile
          </Link>
          <Link href={kit} className="sheet-link">
            Run the kit
          </Link>
          <a
            href={`${REPO_URL}/issues`}
            target="_blank"
            rel="noopener noreferrer"
            className="sheet-link"
          >
            Open an issue <span aria-hidden="true">&#8599;</span>
          </a>
        </div>
      </PageHead>
      {/* THE DOCUMENT'S STATE, AT THE TOP, the way a standards body puts it
          on a draft. A reader should not have to reach the change log to learn
          that nobody has adopted this yet. The same title block as the front
          page's and the about page's, so a fact reads the same everywhere. */}
      <div className="sheet">
        <dl className="titleblock titleblock--facts" aria-label="The profile's state">
          {(
            [
              ['State', `Draft ${profile.header.version}`],
              ['Last changed', profile.header.changed],
              [
                'Requirements',
                `${String(profile.requirementCount)} in ${String(profile.areas.length)} areas`,
              ],
              [
                'Test cases',
                `${String(profile.caseCount)} in ${String(profile.vectors.length)} files`,
              ],
              ['Adopted by', 'No one yet'],
              [
                'Discussion',
                <a
                  key="issues"
                  href={`${REPO_URL}/issues`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link"
                >
                  GitHub issues
                </a>,
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section className="sheet" aria-labelledby="questions">
        <SectionHead id="questions" title="Four questions a user cannot answer today">
          <p>
            Each is a question about a device you are about to trust with a seed, and no BIP says
            what the answer has to be.
          </p>
        </SectionHead>
        <div className="sheet-body">
          <Ruled items={QUESTIONS} />
        </div>
      </section>

      {/* The positions straight after the questions they answer: after the
          results, the part a signer's developer most wants to argue with sat
          some 8,000 pixels down. */}
      <section className="sheet" id="positions" aria-labelledby="positions-title">
        <SectionHead id="positions-title" title="Positions others may reject">
          <p>
            These are the positions people who build signers and coordinators may reasonably
            dispute.
          </p>
        </SectionHead>
        <div className="sheet-body">
          <Ruled items={POSITIONS} />
          <p className="mt-8 max-w-2xl text-body">
            If you build a signer or a coordinator, the most useful thing you can do is run the kit
            against it, or{' '}
            <a
              href={`${REPO_URL}/issues`}
              target="_blank"
              rel="noopener noreferrer"
              className="link"
            >
              open an issue
            </a>{' '}
            saying which requirement is wrong.
          </p>
        </div>
      </section>

      {/* This device's own gaps before anyone else's results. With its
          column first at "N of N" on every row and line-numbered findings in
          other signers' code above its own, the page read as a scoreboard
          the author had written and then won. */}
      <section className="sheet" id="conformance" aria-labelledby="conformance-title">
        <SectionHead id="conformance-title" title="nullroute against the profile">
          <p>
            nullroute is held to the profile as one implementation among others, not as its
            reference. By its own tests most requirements are met; the rest wait on hardware or a
            manual procedure.
          </p>
        </SectionHead>
        <div className="sheet-body">
          <div className="table-scroll">
            <table className="w-full border-collapse text-[0.875rem] leading-snug max-sm:text-[0.8125rem]">
              <thead>
                <tr className="text-left">
                  <th scope="col" className="px-4 py-3 max-sm:px-2">
                    Area
                  </th>
                  <th scope="col" className="px-4 py-3 max-sm:px-2 text-right">
                    <span className="sm:hidden">Total</span>
                    <span className="max-sm:hidden">Requirements</span>
                  </th>
                  <th scope="col" className="px-4 py-3 max-sm:px-2 text-right">
                    Met
                  </th>
                  <th scope="col" className="px-4 py-3 max-sm:px-2 text-right">
                    <span className="sm:hidden">Caveat</span>
                    <span className="max-sm:hidden">With a caveat</span>
                  </th>
                  <th scope="col" className="px-4 py-3 max-sm:px-2 text-right">
                    Open
                  </th>
                </tr>
              </thead>
              <tbody>
                {byArea.map((area) => (
                  <tr key={area.prefix} className="border-t border-line">
                    <td className="px-4 py-3 max-sm:px-2">
                      <span className="text-ink">{area.title}</span>{' '}
                      <span className="font-mono text-[0.75rem] text-muted max-sm:block">
                        {area.prefix}
                      </span>
                    </td>
                    <td className="px-4 py-3 max-sm:px-2 text-right font-mono tabular-nums text-ink">
                      {area.requirements.length}
                    </td>
                    {/* Colour only a count that has something in it: a green or
                        amber zero reads as a result. */}
                    <td
                      className={`px-4 py-3 max-sm:px-2 text-right font-mono tabular-nums ${area.met === 0 ? 'text-muted' : 'text-ink'}`}
                    >
                      {area.met}
                    </td>
                    <td
                      className={`px-4 py-3 max-sm:px-2 text-right font-mono tabular-nums ${area.qualified === 0 ? 'text-muted' : 'text-signal-text'}`}
                    >
                      {area.qualified}
                    </td>
                    <td className="px-4 py-3 max-sm:px-2 text-right font-mono tabular-nums text-body">
                      {area.open}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="mt-12 font-semibold text-[1.375rem] leading-snug text-ink">
            {openRows.length} requirements this device does not yet fully meet
          </h3>
          <ul className="mt-4 border-t border-line">
            {openRows.map((row) => (
              <li
                key={row.id}
                className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-4 border-b border-line py-3 last:border-b-0"
              >
                <a
                  href={requirementHref(hrefs, row.id)}
                  className="font-mono text-[0.8125rem] leading-snug text-link hover:text-link-hover"
                >
                  {row.id}
                </a>
                <span className="min-w-0">
                  <span className="block text-[0.875rem] leading-snug text-ink">
                    {profile.openings.get(row.id)}
                  </span>
                  <span className="mt-1 block text-[0.8125rem] leading-snug text-muted">
                    {row.status}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="sheet" id="results" aria-labelledby="results-title">
        <SectionHead id="results-title" title="Results">
          <p>
            None of the expected values came from nullroute. Review cases are PSBTs built and judged
            by Bitcoin Core, signatures are computed by Core&rsquo;s own test framework and wallet,
            dice and manifests come from the BIP texts and coreutils, and the QR cases from
            reference encoders. Every file is pinned by a SHA256SUMS that coreutils can check.
          </p>
        </SectionHead>
        <div className="sheet-body sheet-body--split">
          {/* Beside the table on a wide screen, after it on a narrow one:
              the notes say how each column was made, and above the table
              they put it a screen further down. */}
          <div className="sheet-aside max-lg:order-last">
            {/* nullroute is a sentence here, not a column. It was written
                against these vectors, and beside other signers' results its
                column read as the author's kit scoring the author however it
                was drawn: last, muted, and labelled. */}
            <p>
              This build&rsquo;s <code className="code">make conformance</code> passes{' '}
              {`${String(ours.pass)} of ${String(profile.caseCount)}${ours.known > 0 ? `, ${String(ours.known)} known` : ''}${ours.fail > 0 ? `, ${String(ours.fail)} failing` : ''}`}
              . nullroute was written against these vectors, so that is a regression check, not a
              score, and it has no column beside signers that were not. The requirements it does not
              fully meet are listed above, and no vector covers most of them.
            </p>
            {profile.others.map((o) => (
              <p key={o.label}>
                {o.label} is <code className="code">make conformance-{o.label.toLowerCase()}</code>{' '}
                against {o.name}, its own code, with every known failure listed beside the line of
                its code that decides it.
              </p>
            ))}
            <p>
              A pass means the verdict matched, not that the signer refused for the reason the case
              exists: a refusal that ends in a crash counts, and the findings below say where.
              &ldquo;Known&rdquo; counts the failures listed in advance with the code that decides
              each. A column for your signer is one adapter away.
            </p>
          </div>
          <ResultsTable profile={profile} hrefs={hrefs} />
        </div>
      </section>

      {profile.others.map((o) => (
        <section
          key={o.label}
          className="sheet"
          id={o.label.toLowerCase()}
          aria-labelledby={`${o.label.toLowerCase()}-title`}
        >
          <SectionHead
            id={`${o.label.toLowerCase()}-title`}
            title={`What running ${o.label} found`}
          >
            <p>
              {`${o.name}, run against the same vectors. Some findings are gaps in ${o.label}, and some are questions the profile has to answer, which is what a draft is for.${changedBy(profile.findings.get(o.label) ?? [])}`}
            </p>
          </SectionHead>
          <dl className="sheet-body border-t-[1.5px] border-ink">
            {(profile.findings.get(o.label) ?? []).map((f) => (
              <div
                key={f.finding}
                className="grid gap-1.5 border-b border-line py-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:gap-8"
              >
                <dt className="min-w-0">
                  <span className="block text-[0.9375rem] leading-snug text-ink">
                    {inline(f.finding)}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-x-2">
                    {f.requirement.split(', ').map((id) => (
                      <a
                        key={id}
                        href={requirementHref(hrefs, id)}
                        className="font-mono text-[0.72rem] text-link hover:text-link-hover"
                      >
                        {id}
                      </a>
                    ))}
                  </span>
                </dt>
                <dd className="min-w-0 text-[0.9375rem] leading-relaxed text-body">
                  {inline(f.question)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 max-w-[68ch] text-[0.9375rem] leading-relaxed text-body">
            Each case, with the line of {o.label}&rsquo;s code that decides it, is in{' '}
            <a
              href={`${REPO_URL}/blob/main/conformance/known-failures/${o.label.toLowerCase()}.json`}
              className="link"
            >
              <code className="code">known-failures/{o.label.toLowerCase()}.json</code>
            </a>
            .
          </p>
        </section>
      ))}
    </>
  )
}
