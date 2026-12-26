import type { ReactNode } from 'react'
import type { OtherResult, Profile } from '../lib/profile'

/**
 * The conformance kit's results, one row per vector file.
 *
 * ONE COLUMN PER OTHER SIGNER, EACH FROM ITS OWN REPORT, in conformance/results/,
 * run by that signer's adapter against the same vectors; the build refuses one
 * made against any others. nullroute has no column. It was written against
 * these vectors, and its column read as the author's kit scoring the author
 * however it was drawn: first, then last, then muted and labelled "built
 * against these". The profile page states its run in the notes instead. A known failure shows as one: for another signer
 * most are questions for the profile, and the findings beside this table say
 * which.
 *
 * NARROW ENOUGH FOR A PHONE WITHOUT SCROLLING. The requirement ids sit under
 * the file name rather than in a column of their own, and below `sm` every
 * signer's result moves there too, as a line each. A table that scrolls
 * sideways puts its links where nobody finds them, which is what the
 * responsive check caught on the first version of this.
 */
/** A requirement's page, or a stopped build: a chip linking nowhere is a citation to nothing. */
export function requirementHref(hrefs: ReadonlyMap<string, string>, id: string): string {
  const href = hrefs.get(id.toLowerCase())
  if (href === undefined) throw new Error(`nullroute.diy: the signer profile has no ${id}`)
  return href
}

/**
 * "5 of 7, 2 known", or "not run" when the adapter ran none of the file. Only
 * a failure nobody listed has a colour of its own. A listed finding (known) is
 * a documented difference, often a question for the profile, so it is muted
 * rather than amber; and a clean column is not green, because this is a kit
 * the same author wrote, and painting its own column the winning colour beside
 * other signers' amber read as a scoreboard the run does not make.
 */
/** "3 gaps" or "1 gap". */
function gapsWord(n: number): string {
  return `${String(n)} ${n === 1 ? 'gap' : 'gaps'}`
}

function cell(r: OtherResult | undefined): ReactNode {
  if (r === undefined || r.notRun === r.cases) return <span className="text-muted">not run</span>
  return (
    <>
      <span className="text-ink">
        {r.pass} of {r.cases}
      </span>
      {r.gaps > 0 && <span className="text-ink">, {gapsWord(r.gaps)}</span>}
      {r.byPosition > 0 && <span className="text-muted">, {r.byPosition} by position</span>}
      {r.fail > 0 && <span className="text-caution">, {r.fail} FAIL</span>}
    </>
  )
}

/**
 * The gaps first. A total that led with passes put every difference of
 * position on the same side of the ledger as a fault, which is the reading
 * the split exists to stop.
 */
function total(results: readonly OtherResult[], cases: number): ReactNode {
  const sum = (pick: (r: OtherResult) => number) => results.reduce((n, r) => n + pick(r), 0)
  const fail = sum((r) => r.fail)
  return (
    <>
      <span className="text-ink">{gapsWord(sum((r) => r.gaps))}</span>
      <span className="text-muted">, {sum((r) => r.byPosition)} by position</span>
      {fail > 0 && <span className="text-caution">, {fail} FAIL</span>}
      <span className="block text-muted">
        {sum((r) => r.pass)} of {cases} pass
      </span>
    </>
  )
}

export function ResultsTable({
  profile,
  hrefs,
}: {
  profile: Profile
  /** Where each requirement is published, by lowercase id. */
  hrefs: ReadonlyMap<string, string>
}) {
  return (
    // Ruled like every other table on the site (.table-scroll): an ink rule
    // over a small mono head, hairlines between rows, no box.
    <div className="table-scroll">
      <table className="w-full border-collapse font-sans text-[0.8125rem] leading-snug sm:text-[0.875rem]">
        <thead>
          <tr className="text-left">
            <th scope="col" className="px-3 py-2.5 sm:px-3.5">
              Vector file
            </th>
            {profile.others.map((o) => (
              <th
                key={o.label}
                scope="col"
                className="hidden px-3.5 py-2.5 text-right sm:table-cell"
              >
                {o.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {profile.vectors.map((v) => {
            return (
              <tr key={v.file} className="border-t border-line align-top">
                <td className="px-3 py-2.5 sm:px-3.5">
                  <div className="font-mono text-[0.78rem] text-ink break-words">
                    {v.file.replace(/\.json$/, '')}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
                    {v.requirements.map((id) => (
                      <a
                        key={id}
                        href={requirementHref(hrefs, id)}
                        className="font-mono text-[0.72rem] text-link hover:text-link-hover"
                      >
                        {id}
                      </a>
                    ))}
                  </div>
                  {profile.others.map((o) => {
                    const theirs = o.results.find((x) => x.file === v.file)
                    return (
                      <div key={o.label} className="mt-1 font-mono text-[0.72rem] sm:hidden">
                        <span className="text-muted">{o.label}</span> <span>{cell(theirs)}</span>
                      </div>
                    )
                  })}
                </td>
                {profile.others.map((o) => {
                  const theirs = o.results.find((x) => x.file === v.file)
                  return (
                    <td
                      key={o.label}
                      className="hidden px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap sm:table-cell"
                    >
                      {cell(theirs)}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-[1.5px] border-ink">
            <th scope="row" className="px-3 py-2.5 text-left font-semibold text-ink sm:px-3.5">
              {profile.caseCount} cases in {profile.vectors.length} files
              {profile.others
                .map((o) => [o.label, o.results] as const)
                .map(([label, results]) => (
                  <div key={label} className="mt-1 font-mono text-[0.72rem] font-normal sm:hidden">
                    <span className="text-muted">{label}</span>{' '}
                    <span>{total(results, profile.caseCount)}</span>
                  </div>
                ))}
            </th>
            {profile.others.map((o) => (
              <td
                key={o.label}
                className="hidden px-3.5 py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap sm:table-cell"
              >
                {total(o.results, profile.caseCount)}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
