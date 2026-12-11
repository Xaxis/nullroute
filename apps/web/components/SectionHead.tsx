import type { ReactNode } from 'react'

/**
 * A section's head on a sheet: the ink rule, the title, and its lead beside
 * it on a wide screen. The front page and the profile share it, so a section
 * reads the same wherever it is.
 */
export function SectionHead({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children?: ReactNode
}) {
  return (
    <header className="sheet-head">
      <h2 id={id}>{title}</h2>
      {children === undefined ? null : <div className="sheet-lead">{children}</div>}
    </header>
  )
}
