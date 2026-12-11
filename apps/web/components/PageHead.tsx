import type { ReactNode } from 'react'

/**
 * Every top-level page opens the same way as the front page's sections: a
 * ruled head with the title and its lead. It replaced a dark stage with a 3D
 * scene beside the title, which made each page open on decoration.
 */
export function PageHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="sheet sheet--page">
      <div className="page-head">
        <h1>{title}</h1>
        {children}
      </div>
    </header>
  )
}
