import type { ReactNode } from 'react'
import { Crumbs, DocsShell, PrevNext } from './DocsShell'
import { loadBook } from '../lib/docbook'
import { pageByHref } from '../lib/docs'

/**
 * A page of the docs that is not cut from a file (lib/docs.ts PAGES): the
 * same frame, crumbs, title, lead and way on as a chapter, so the status page
 * and the about page read like the rest of the docs rather than as pages of
 * another site. Its title and lead are the ones the sidebar and the docs home
 * show, from one place.
 */
export async function DocPage({
  href,
  sections = [],
  children,
}: {
  href: string
  /** The page's sections, for its On this page list. */
  sections?: readonly (readonly [id: string, title: string])[]
  children: ReactNode
}) {
  const book = await loadBook()
  const page = pageByHref(href)
  const toc = sections.map(([id, text]) => ({ depth: 3, id, text }))
  return (
    <DocsShell book={book} here={href} toc={toc}>
      <article className="doc-page max-w-[46rem]">
        <Crumbs trail={[{ href: '/docs', label: 'Docs' }]} current={page.group} />
        <h1 className="font-semibold text-[2.25rem] leading-[1.1] tracking-[-0.022em] text-ink sm:text-[2.75rem]">
          {page.title}
        </h1>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-body">{page.summary}</p>
        {children}
        <PrevNext book={book} here={href} />
      </article>
    </DocsShell>
  )
}

/** A section of such a page, headed as a chapter's sections are. */
export function DocSection({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="doc-section">
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  )
}
