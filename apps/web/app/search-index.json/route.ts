import { loadBook } from '../../lib/docbook'
import { PAGES } from '../../lib/docs'

export const dynamic = 'force-static'

/**
 * The search index, written as a static file at build time.
 *
 * Built from the same book the docs pages are, so search cannot find a page
 * that does not exist or miss one that does. Fetched from this origin only
 * when a reader first opens search, so a page view costs nothing extra.
 */
export interface IndexedPage {
  /** Title */
  readonly t: string
  /** Where it sits: the chapter, or the group for a chapter page. */
  readonly c: string
  /** Path */
  readonly h: string
  /** Subheadings and their anchors, for linking straight to the match. */
  readonly k: readonly (readonly [string, string])[]
  /** The page's text. */
  readonly x: string
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
}

/** Tags that sit inside a line of text. Removing them must not add a space. */
const INLINE =
  /<\/?(?:a|abbr|b|code|del|em|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)\b[^>]*>/g

/**
 * A page as the sentences a search excerpt quotes. Every tag used to become a
 * space, so inline code read "its multisig key , the BIP-48" and a table
 * flattened into a run of cell words with nothing between them.
 */
function plain(html: string): string {
  return (
    html
      // A copy button is a control, not part of the text.
      .replace(/<button\b[^>]*>[\s\S]*?<\/button>/g, ' ')
      .replace(INLINE, '')
      .replace(/<\/t[hd]>\s*(?=<t[hd]\b)/g, ' · ')
      .replace(/<\/tr>/g, '. ')
      // A heading or a list item is a sentence of its own, not the start of the next.
      .replace(/<\/(?:h[1-6]|li|dt)>/g, '. ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (entity) => ENTITIES[entity] ?? entity)
      .replace(/\s+/g, ' ')
      .replace(/\s+([,;:!?)])/g, '$1')
      .replace(/\s+\.(?=\s|$)/g, '.')
      .replace(/([.!?:;,])\s*\.(?=\s|$)/g, '$1')
      .replace(/\(\s+/g, '(')
      .trim()
  )
}

/** The front page, the one page outside the docs. */
const HOME: IndexedPage = {
  t: 'Overview',
  c: 'nullroute',
  h: '/',
  k: [],
  x: 'An air-gapped Bitcoin signer you build from a Raspberry Pi: try it on your computer, build one, and check its manifest root.',
}

export async function GET() {
  const book = await loadBook()
  const pages: IndexedPage[] = [
    ...book.chapters.flatMap((chapter) => [
      {
        t: chapter.meta.title,
        c: chapter.meta.group,
        h: chapter.href,
        k: [],
        x: `${chapter.meta.summary} ${plain(chapter.introHtml)}`.trim(),
      },
      ...chapter.sections.map((section) => ({
        t: section.title,
        c: chapter.meta.title,
        h: section.href,
        k: section.headings.map((h) => [h.text, h.id] as const),
        x: plain(section.html),
      })),
    ]),
    // The docs pages built from data, by their sidebar title and lead.
    ...PAGES.map((page) => ({
      t: page.title,
      c: page.group,
      h: page.href,
      k: [],
      x: page.summary,
    })),
    HOME,
  ]
  return Response.json({ pages })
}
