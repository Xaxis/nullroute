import Link from 'next/link'
import type { ReactNode } from 'react'

/** A specification line: the value in a few words, then what qualifies it. */
export interface SpecRow {
  readonly term: string
  readonly value: string
  readonly body: ReactNode
  /** The heading that says it in full, its chapter, and where it is published. */
  readonly label: string
  readonly chapter: string
  readonly href: string
}

/**
 * A ruled table of specification lines, each citing the section that says
 * it in full by that section's own heading (docCite), so a renamed heading
 * stops the build instead of leaving a link that says nothing.
 */
export function SpecTable({ head, rows }: { head: string; rows: readonly SpecRow[] }) {
  return (
    <table className="spec">
      <thead>
        <tr>
          <th scope="col">{head}</th>
          <th scope="col">Value</th>
          <th scope="col" className="spec-ref">
            In full
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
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
  )
}
