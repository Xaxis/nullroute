import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Crumbs, DocsShell, PrevNext, SourceNote } from '../../../components/DocsShell'
import { loadBook } from '../../../lib/docbook'
import { DOCS, docBySlug } from '../../../lib/docs'
import { OG_IMAGE } from '../../../lib/site'

interface Props {
  params: Promise<{ slug: string }>
}

export function generateStaticParams() {
  return DOCS.map((doc) => ({ slug: doc.slug }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const doc = docBySlug(slug)
  if (doc === undefined) return { title: 'Not found' }
  return {
    title: doc.title,
    description: doc.summary,
    openGraph: {
      title: `${doc.title} | nullroute`,
      description: doc.summary,
      url: `/docs/${doc.slug}`,
      siteName: 'nullroute',
      type: 'article',
      images: [OG_IMAGE],
    },
  }
}

/**
 * A chapter's front page: what it covers, anything the file says before its
 * first section, and every section with what it says. The contents of one
 * file, laid out so a reader picks the page they came for instead of
 * scrolling to it.
 */
export default async function ChapterPage({ params }: Props) {
  const { slug } = await params
  const book = await loadBook()
  const chapter = book.chapters.find((c) => c.meta.slug === slug)
  if (chapter === undefined) notFound()
  // The lead block is a section's opening, linked by its heading. Listed
  // again under it, its summary repeated the chapter's own lede: the install
  // page said "Needs Linux or macOS, Node 24, git" twice in one screen.
  const listed = chapter.sections.filter((section) => section.href !== chapter.lead?.href)

  return (
    <DocsShell book={book} here={chapter.href}>
      <article className="max-w-[46rem]">
        <Crumbs trail={[{ href: '/docs', label: 'Docs' }]} current={chapter.meta.group} />
        <h1 className="font-semibold text-[2.25rem] leading-[1.1] tracking-[-0.022em] text-ink sm:text-[2.75rem]">
          {chapter.meta.title}
        </h1>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-body">{chapter.meta.summary}</p>

        {chapter.introHtml.trim() === '' ? null : (
          // Repository content rendered at build time. There is no visitor
          // input anywhere in this pipeline and no runtime rendering.
          <div className="prose-doc mt-8" dangerouslySetInnerHTML={{ __html: chapter.introHtml }} />
        )}

        {/* The block a reader came for (DocMeta.lead), under the heading it
            sits under in its section, which the heading links to. */}
        {chapter.lead === undefined ? null : (
          <section className="mt-10">
            <h2 className="font-semibold text-[1.25rem] leading-snug tracking-[-0.01em] text-ink">
              <Link href={chapter.lead.href} className="hover:text-link">
                {chapter.lead.title}
              </Link>
            </h2>
            {/* Repository content rendered at build time, as the intro is. */}
            <div
              className="prose-doc mt-3"
              dangerouslySetInnerHTML={{ __html: chapter.lead.html }}
            />
          </section>
        )}
        {/* The sections, with what each says, at every width. Hidden beside
            the sidebar's list, a chapter page on a desktop was its intro and
            a Next link; the sidebar names the sections and only this says
            what is in them. */}
        <div>
          <h2 className="mt-10 font-semibold text-[1.25rem] leading-snug tracking-[-0.01em] text-ink">
            {chapter.lead === undefined ? 'In this chapter' : 'Also in this chapter'}
          </h2>
          <ol className="mt-3 border-t-[1.5px] border-ink">
            {/* No numbers of our own: the sections that are steps carry theirs
              in the title, and a second count beside it ran one ahead. */}
            {listed.map((section) => (
              <li key={section.href} className="border-b border-line">
                <Link href={section.href} className="group flex py-4">
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink leading-snug group-hover:text-link">
                      {section.title}
                    </span>
                    {section.summary === '' ? null : (
                      <span className="mt-1 block text-[0.9375rem] leading-snug text-body">
                        {section.summary}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </div>

        <PrevNext book={book} here={chapter.href} />
        <SourceNote chapter={chapter} />
      </article>
    </DocsShell>
  )
}
