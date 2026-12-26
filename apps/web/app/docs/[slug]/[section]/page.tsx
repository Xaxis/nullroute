import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { PartsList } from '../../../../components/PartsList'
import { Crumbs, DocsShell, PrevNext, SourceNote } from '../../../../components/DocsShell'
import { loadBook } from '../../../../lib/docbook'
import { OG_IMAGE } from '../../../../lib/site'
import { Shot, ShotOverlays, checkedScreens, type Screen } from '../../../../components/Device'
import { readFacts } from '../../../../lib/facts'

interface Props {
  params: Promise<{ slug: string; section: string }>
}

export async function generateStaticParams() {
  const book = await loadBook()
  return book.chapters.flatMap((chapter) =>
    chapter.sections.map((section) => ({ slug: chapter.meta.slug, section: section.slug }))
  )
}

async function find(params: Props['params']) {
  const { slug, section } = await params
  const book = await loadBook()
  const chapter = book.chapters.find((c) => c.meta.slug === slug)
  const page = chapter?.sections.find((s) => s.slug === section)
  return { book, chapter, page }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { chapter, page } = await find(params)
  if (chapter === undefined || page === undefined) return { title: 'Not found' }
  const title = `${page.title}: ${chapter.meta.title}`
  return {
    title,
    description: page.summary === '' ? chapter.meta.summary : page.summary,
    openGraph: {
      title: `${title} | nullroute`,
      description: page.summary === '' ? chapter.meta.summary : page.summary,
      url: page.href,
      siteName: 'nullroute',
      type: 'article',
      images: [OG_IMAGE],
    },
  }
}

/**
 * The sections that describe a screen show it, under the heading, so the page
 * about the lock screen is not the one page about it with no picture of it.
 * Keyed by chapter and section slug; a name that is not a screen stops the build.
 */
const SECTION_SCREENS: Readonly<Record<string, readonly string[]>> = {
  'using/the-lock-screen': ['lock'],
  'using/making-a-wallet': ['dice', 'seed'],
  'using/receiving': ['receive'],
  'using/signing-a-transaction': ['review-clean', 'review'],
}

function screensFor(chapter: string, section: string): readonly Screen[] {
  return (SECTION_SCREENS[`${chapter}/${section}`] ?? []).map((file) => {
    // Through checkedScreens, so a caption citing a spec the verification
    // report does not list stops the build here, the one page that shows them.
    const screen = checkedScreens(readFacts().has).find((s) => s.file === file)
    if (screen === undefined) throw new Error(`docs: no device screen named ${file}`)
    return screen
  })
}

/**
 * A section's opening numbered steps, and everything after them.
 *
 * A procedure shows its steps before its screens. "Signing a transaction"
 * opened with two full-width screenshots, so step 1 sat about 1,100 pixels
 * down at 1440 and 1,500 on a phone, under pictures of the step a reader had
 * not reached. Only an opening list moves: a section that starts with prose
 * keeps its screens under the heading, where they illustrate what follows.
 */
function leadingSteps(html: string): readonly [string, string] {
  const body = html.trimStart()
  if (!body.startsWith('<ol')) return ['', html]
  let depth = 0
  for (const tag of body.matchAll(/<(\/?)ol\b[^>]*>/g)) {
    depth += tag[1] === '/' ? -1 : 1
    if (depth === 0) {
      const end = tag.index + tag[0].length
      return [body.slice(0, end), body.slice(end)]
    }
  }
  return ['', html]
}

/**
 * The screens' captions as one phrase: "An ordinary transaction, and a
 * transaction it blocks until you override". Joined with a semicolon, the
 * second began with a capital mid-sentence.
 */
function captionOf(screens: readonly Screen[]): string {
  return screens
    .map((screen, i) =>
      i === 0 ? screen.caption : screen.caption.charAt(0).toLowerCase() + screen.caption.slice(1)
    )
    .join(', and ')
}

/**
 * One section of one file. The heading carries the id GitHub gives it, so a
 * link that names the section by fragment still resolves on this page.
 */
export default async function SectionPage({ params }: Props) {
  const { book, chapter, page } = await find(params)
  if (chapter === undefined || page === undefined) notFound()
  const screens = screensFor(chapter.meta.slug, page.slug)
  const [steps, rest] = screens.length === 0 ? ['', page.html] : leadingSteps(page.html)
  const parts = `${chapter.meta.slug}/${page.slug}` === 'install/what-you-need'
  const toc = parts
    ? [...page.headings, { depth: 3, id: 'parts-and-prices', text: 'Parts and prices' }]
    : page.headings

  return (
    <DocsShell book={book} here={page.href} toc={toc}>
      <article className="max-w-[46rem]">
        <Crumbs
          trail={[
            { href: '/docs', label: 'Docs' },
            { href: chapter.href, label: chapter.meta.title },
          ]}
        />
        <h1
          id={page.id}
          className="font-semibold text-[2rem] leading-[1.12] tracking-[-0.022em] text-ink sm:text-[2.5rem]"
        >
          {page.title}
        </h1>
        {steps === '' ? null : (
          // Repository content rendered at build time, as below.
          <div className="prose-doc mt-6" dangerouslySetInnerHTML={{ __html: steps }} />
        )}
        {screens.length === 0 ? null : (
          <figure id="screens" className="mt-6">
            {/* On a phone each screen is its portrait layout (Shot's Picture),
                at the column's width, and two stack. Side by side they were
                about 170 pixels wide each and their text did not read; held
                to 18rem they left a dead strip beside them with address text
                near 9 pixels. A 360 by 640 layout at a phone's column is
                about 600 pixels tall, which a phone shows whole. Either
                opens full size. Wider, they stack at the column's width:
                side by side, each 800 by 480 screen was about 330 pixels
                wide. */}
            <div className="grid gap-5">
              {screens.map((screen) => (
                <Shot key={screen.file} screen={screen} />
              ))}
            </div>
            {/* Says only what is true of the screens above it: the line
                about the lock screen's root sat under a review screen too. */}
            <figcaption className="mt-3 font-sans text-[0.8125rem] leading-relaxed text-muted">
              {captionOf(screens)}. {/* Each width says which of the two it is showing. */}
              <span className="hidden sm:inline">
                Rendered by the device frontend at the 7 inch panel&rsquo;s 800 by 480, and opened
                full size from here.
              </span>
              <span className="sm:hidden">
                Rendered by the device frontend for a 5 inch portrait panel, 360 by 640. Tap{' '}
                {screens.length > 1 ? 'one' : 'it'} for full size.
              </span>{' '}
              {screens.some((screen) => screen.file === 'lock')
                ? 'The manifest root on the lock screen is this build’s; every other hash and amount is a sample.'
                : 'Every hash, address and amount is a sample.'}
            </figcaption>
          </figure>
        )}
        {/* Repository content rendered at build time. There is no visitor
            input anywhere in this pipeline and no runtime rendering. */}
        <div className="prose-doc mt-6" dangerouslySetInnerHTML={{ __html: rest }} />
        {/* The parts list with prices, under the section that says what to
            buy, rather than a link away in the README. */}
        {parts ? <PartsList /> : null}
        <ShotOverlays screens={screens} closeTo="screens" />
        <PrevNext book={book} here={page.href} />
        <SourceNote chapter={chapter} />
      </article>
    </DocsShell>
  )
}
