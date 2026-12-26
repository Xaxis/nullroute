import type { ReactNode } from 'react'

/**
 * A few facts a reader wants in one glance, term and value, ruled like the
 * docs' tables. The about page's footing and the profile's draft state.
 */
export function Facts({
  label,
  items,
}: {
  label: string
  items: readonly (readonly [string, ReactNode])[]
}) {
  return (
    <dl className="doc-facts" aria-label={label}>
      {items.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
