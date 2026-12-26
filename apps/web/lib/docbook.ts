import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkRehype from 'remark-rehype'
import rehypeSlug from 'rehype-slug'
import rehypeStringify from 'rehype-stringify'
import { visit } from 'unist-util-visit'
import type { Element, ElementContent, Root, RootContent } from 'hast'
import { DOCS, GROUPS, PAGES, PARTS, type DocGroup, type DocMeta, type PageMeta } from './docs'
import { invariantHomes } from './invariants'
import {
  rehypeInvariantLinks,
  rehypeRequirementAnchors,
  rehypeTables,
  rehypeUnbrokenIds,
} from './markdown'
import { readRepoFile } from './repo'
import { repoBlobUrl } from './site'

/**
 * The documentation as a book: every registered file a chapter, every
 * second-level heading in it a page.
 *
 * SPLIT AFTER RENDERING, NOT BEFORE. Each file goes through the Markdown
 * pipeline whole, so every heading gets the id GitHub gives it in the whole
 * file, duplicates numbered in file order, and only then is the tree cut at
 * its h2 elements. Splitting the Markdown first would restart the numbering in
 * every section, and a link written in the repository as #known-gaps-1 would
 * land nowhere.
 *
 * LINKS ARE RESOLVED ACROSS THE WHOLE BOOK. A fragment names an element in a
 * file, and after the split that element lives on one particular page, so
 * every link is rewritten to the page that holds its target. A target that
 * cannot be found stops the build: check-links proves every anchor exists in
 * the repository, so a miss here is a defect in this file, and a site that
 * quietly links to the top of the wrong page is worse than one that does not
 * build.
 */

export interface Heading {
  readonly depth: number
  readonly text: string
  readonly id: string
}

export interface Section {
  /** The page's path segment: the heading's id without a leading number. */
  readonly slug: string
  /** The id GitHub gives this heading, kept so old links still resolve. */
  readonly id: string
  readonly title: string
  readonly href: string
  readonly html: string
  readonly headings: readonly Heading[]
  /** The section's opening sentence or two, for cards and descriptions. */
  readonly summary: string
}

export interface Chapter {
  readonly meta: DocMeta
  readonly href: string
  /** What comes before the first h2, rendered. Empty when there is none. */
  readonly introHtml: string
  readonly sections: readonly Section[]
  /** The block the chapter page leads with (DocMeta.lead), and where it is from. */
  readonly lead?: { readonly html: string; readonly title: string; readonly href: string }
  /** SHA-256 of the file, shown under every page cut from it. */
  readonly digest: string
}

/** One line of the sidebar: a chapter, with its sections, or a page of its own. */
export type BookItem =
  | { readonly kind: 'chapter'; readonly chapter: Chapter }
  | { readonly kind: 'page'; readonly page: PageMeta }

export interface Book {
  readonly chapters: readonly Chapter[]
  readonly groups: readonly {
    readonly name: DocGroup
    readonly chapters: readonly Chapter[]
    /** The group's chapters and pages, in the sidebar's order. */
    readonly items: readonly BookItem[]
  }[]
  /**
   * Every page in reading order, the sidebar's: each chapter's overview, then
   * its sections, with the pages of their own where they are listed. A page
   * of its own has no chapter.
   */
  readonly pages: readonly {
    readonly href: string
    readonly title: string
    readonly chapter?: Chapter
  }[]
}

/** A group's chapters with its pages placed among them (PageMeta.before). */
function itemsOf(name: DocGroup, chapters: readonly Chapter[]): readonly BookItem[] {
  const items: BookItem[] = chapters.map((chapter) => ({ kind: 'chapter', chapter }))
  for (const page of PAGES.filter((p) => p.group === name)) {
    const at =
      page.before === undefined
        ? items.length
        : items.findIndex((i) => i.kind === 'chapter' && i.chapter.meta.slug === page.before)
    if (at < 0)
      throw new Error(
        `docs: ${page.href} is listed before ${String(page.before)}, which is not a chapter in ${name}`
      )
    items.splice(at, 0, { kind: 'page', page })
  }
  return items
}

function textOf(node: ElementContent | RootContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

function isElement(node: RootContent, tag?: string): node is Element {
  return node.type === 'element' && (tag === undefined || node.tagName === tag)
}

/** "1-the-manifest-and-the-root-hash" reads better as a path without the 1. */
function sectionSlug(id: string): string {
  return id.replace(/^\d+-/, '')
}

function summarise(nodes: readonly RootContent[]): string {
  const paragraphs = nodes.filter((node) => isElement(node, 'p'))
  // Whole sentences, never a cut one. A summary that stopped mid-clause with an
  // ellipsis read as machine-truncated, and could drop the half of a sentence
  // that qualifies the first half, which on this site is an overclaim.
  const sentencesOf = (node: RootContent): string[] =>
    textOf(node)
      .replace(/\s+/g, ' ')
      .trim()
      .split(/(?<=[.!?:])\s+(?=[A-Z])/)
  // A sentence ending in a colon introduces something the card cannot show, so
  // the summary stops before it, and a paragraph that is only a lead-in gives
  // way to the next. Given a full stop instead, it read as "Options." and "Each
  // case ends in one of.", and "It does not mean:" became "It does not mean.",
  // a claim the list after it never made.
  for (const node of paragraphs) {
    const sentences = sentencesOf(node)
    const lead = sentences.findIndex((sentence) => sentence.endsWith(':'))
    const whole = lead === -1 ? sentences : sentences.slice(0, lead)
    if (whole.length > 0) return joinWithin(whole)
  }
  // Every paragraph is a lead-in, as where one sentence introduces a table.
  // That sentence, ended as a statement, is still better than no summary.
  const first = paragraphs[0]
  return first === undefined ? '' : joinWithin(sentencesOf(first).map((s) => s.replace(/:$/, '.')))
}

/**
 * A summary from a section's opening sentences, refused when it cannot stand
 * on its own card: empty, as under a heading over a bare list, or pointing at
 * content the card does not show. "nullroute does not defend against any of
 * the following." summarised the threat model's out-of-scope list, the one
 * section its chapter tells a reader to read before putting money on the
 * device. Such a section gets a summary written by hand in lib/docs.ts.
 */
function standalone(file: string, id: string, summary: string): string {
  if (summary === '' || /\b(the following|below)\b/u.test(summary)) {
    throw new Error(
      `${file}: section #${id} needs a summary written by hand in lib/docs.ts; its opening reads ${JSON.stringify(summary)}`
    )
  }
  return summary
}

function joinWithin(sentences: readonly string[]): string {
  let summary = sentences[0] ?? ''
  for (const next of sentences.slice(1)) {
    if (summary.length + 1 + next.length > 180) break
    summary = `${summary} ${next}`
  }
  return summary
}

function stringify(nodes: readonly RootContent[]): string {
  const root: Root = { type: 'root', children: [...nodes] }
  return unified().use(rehypeStringify).stringify(root)
}

function headingsOf(nodes: readonly RootContent[]): Heading[] {
  const found: Heading[] = []
  for (const node of nodes) {
    if (!isElement(node)) continue
    const depth = node.tagName === 'h3' ? 3 : node.tagName === 'h4' ? 4 : 0
    const id = node.properties.id
    if (depth === 0 || typeof id !== 'string') continue
    found.push({ depth, text: textOf(node).trim(), id })
  }
  return found
}

interface Parsed {
  readonly meta: DocMeta
  readonly tree: Root
  readonly digest: string
}

async function parse(meta: DocMeta): Promise<Parsed> {
  const source = readRepoFile(meta.file)
  const pipeline = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeSlug)
    .use(rehypeTables)
  if (meta.requirements === true) pipeline.use(rehypeRequirementAnchors)
  // A relative link, so rewriteLinks resolves it to the page the table is on
  // the same way it resolves a link written in the file.
  const homes = invariantHomes()
  const table = `${posix.relative(posix.dirname(meta.file), 'docs/THREAT-MODEL.md')}#invariants`
  pipeline.use(rehypeInvariantLinks, {
    hrefOf: (id: string): string | undefined => {
      const home = homes.get(id)
      if (home === undefined) {
        throw new Error(
          `${meta.file}: cites ${id}, which no spec file, provisioning profile or threat model row defines`
        )
      }
      if (home.kind === 'file') return home.url
      // The table itself: a link from a row to the table it is in goes nowhere.
      return meta.file === 'docs/THREAT-MODEL.md' ? undefined : table
    },
  })
  // After the anchors: they link a table cell whose only child is the bare id,
  // and a span around it first left 68 requirement cells unlinked.
  pipeline.use(rehypeUnbrokenIds)
  const tree = await pipeline.run(pipeline.parse(source))
  return {
    meta,
    tree,
    digest: createHash('sha256').update(source, 'utf8').digest('hex'),
  }
}

/** The top-level nodes of a parsed file, cut into the intro and its sections. */
function cut(tree: Root): { intro: RootContent[]; parts: { h2: Element; nodes: RootContent[] }[] } {
  const intro: RootContent[] = []
  const parts: { h2: Element; nodes: RootContent[] }[] = []
  for (const node of tree.children) {
    // The h1 is the chapter's title, which the page draws itself.
    if (isElement(node, 'h1')) continue
    if (isElement(node, 'h2')) {
      parts.push({ h2: node, nodes: [] })
      continue
    }
    const current = parts.at(-1)
    if (current === undefined) intro.push(node)
    else current.nodes.push(node)
  }
  return { intro, parts }
}

/** Where every id in every file ended up: file, then id, then page. */
function locate(parsed: readonly Parsed[]): Map<string, Map<string, string>> {
  const where = new Map<string, Map<string, string>>()
  for (const { meta, tree } of parsed) {
    const ids = new Map<string, string>()
    const chapterHref = `/docs/${meta.slug}`
    const { intro, parts } = cut(tree)
    const record = (nodes: readonly RootContent[], href: string): void => {
      for (const node of nodes) {
        if (!isElement(node)) continue
        visit(node, 'element', (el: Element) => {
          if (typeof el.properties.id === 'string') ids.set(el.properties.id, href)
        })
      }
    }
    record(intro, chapterHref)
    for (const part of parts) {
      const id = part.h2.properties.id
      if (typeof id !== 'string') throw new Error(`${meta.file}: a section heading has no id`)
      const href = `${chapterHref}/${sectionSlug(id)}`
      ids.set(id, href)
      record(part.nodes, href)
    }
    where.set(meta.file, ids)
  }
  return where
}

function rewriteLinks(
  nodes: readonly RootContent[],
  file: string,
  pageHref: string,
  where: Map<string, Map<string, string>>
): void {
  const dir = posix.dirname(file)
  for (const node of nodes) {
    if (!isElement(node)) continue
    visit(node, 'element', (el: Element) => {
      if (el.tagName !== 'a') return
      const href = el.properties.href
      if (typeof href !== 'string') return
      if (/^https?:/.test(href)) {
        el.properties.target = '_blank'
        el.properties.rel = ['noopener', 'noreferrer']
        return
      }
      if (href.startsWith('mailto:')) return

      const [path = '', fragment] = href.split('#', 2)
      const target = path === '' ? file : posix.normalize(posix.join(dir, path)).replace(/\/$/, '')
      const ids = where.get(target)

      if (`${target}#${fragment ?? ''}` === PARTS.readme) {
        el.properties.href = pageHref === PARTS.page ? `#${PARTS.id}` : `${PARTS.page}#${PARTS.id}`
        return
      }
      if (ids === undefined) {
        // Not a chapter: the file on GitHub, which is where it is readable.
        if (target.startsWith('..')) return
        el.properties.href = `${repoBlobUrl(target)}${fragment === undefined ? '' : `#${fragment}`}`
        el.properties.target = '_blank'
        el.properties.rel = ['noopener', 'noreferrer']
        return
      }

      const chapter = DOCS.find((d) => d.file === target)
      if (fragment === undefined || fragment === '') {
        el.properties.href = `/docs/${chapter?.slug ?? ''}`
        return
      }
      const page = ids.get(fragment)
      if (page === undefined) {
        throw new Error(
          `${file}: the link ${href} names #${fragment}, which no heading or anchor in ${target} has`
        )
      }
      // A section's own heading is the page itself, so it needs no fragment.
      const isPageHeading = page === `/docs/${chapter?.slug ?? ''}/${sectionSlug(fragment)}`
      if (isPageHeading) el.properties.href = page
      else if (page === pageHref) el.properties.href = `#${fragment}`
      else el.properties.href = `${page}#${fragment}`
    })
  }
}

/**
 * The chapter page's lead: the run from a heading to the first `pre`, or table
 * box (rehypeTables), directly in the named section, titled by that heading.
 * The run, not the block alone, so the sentence that says what a block needs
 * ("Needs Node 24 and git") comes with it. A copy, so the section's own page
 * is untouched; without ids, so the chapter page does not repeat an anchor the
 * section page owns; and with its links rewritten for the chapter page.
 */
function leadOf(
  meta: DocMeta,
  parts: readonly { h2: Element; nodes: RootContent[] }[],
  href: string,
  where: Map<string, Map<string, string>>
): Chapter['lead'] {
  const want = meta.lead
  if (want === undefined) return undefined
  const part = parts.find((p) => String(p.h2.properties.id) === want.section)
  if (part === undefined) {
    throw new Error(`${meta.file}: the chapter lead names #${want.section}, which is not a section`)
  }
  const sectionHref = `${href}/${sectionSlug(want.section)}`
  let title = textOf(part.h2).trim()
  let at = sectionHref
  let run: RootContent[] = []
  for (const node of part.nodes) {
    if (!isElement(node)) {
      run.push(node)
      continue
    }
    if (/^h[3-6]$/.test(node.tagName) && typeof node.properties.id === 'string') {
      title = textOf(node).trim()
      at = `${sectionHref}#${node.properties.id}`
      run = []
      continue
    }
    run.push(node)
    const cls = node.properties.className
    const isBlock =
      want.block === 'pre'
        ? node.tagName === 'pre'
        : node.tagName === 'div' && Array.isArray(cls) && cls.includes('table-scroll')
    if (!isBlock) continue
    const copy = structuredClone(run)
    for (const el of copy) {
      if (!isElement(el)) continue
      visit(el, 'element', (inner: Element) => {
        delete inner.properties.id
      })
    }
    rewriteLinks(copy, meta.file, href, where)
    return { html: stringify(copy), title, href: at }
  }
  throw new Error(
    `${meta.file}: #${want.section} has no ${want.block} for the chapter to lead with`
  )
}

let cached: Promise<Book> | undefined

async function build(): Promise<Book> {
  const parsed = await Promise.all(DOCS.map(parse))
  const where = locate(parsed)

  const chapters: Chapter[] = parsed.map(({ meta, tree, digest }) => {
    const href = `/docs/${meta.slug}`
    const { intro, parts } = cut(tree)
    rewriteLinks(intro, meta.file, href, where)
    // Before the sections: their links are rewritten for their own pages, and
    // the lead's are for the chapter page.
    const lead = leadOf(meta, parts, href, where)
    const sections = parts.map((part): Section => {
      const id = String(part.h2.properties.id)
      const slug = sectionSlug(id)
      const sectionHref = `${href}/${slug}`
      rewriteLinks(part.nodes, meta.file, sectionHref, where)
      return {
        slug,
        id,
        title: textOf(part.h2).trim(),
        href: sectionHref,
        html: stringify(part.nodes),
        headings: headingsOf(part.nodes),
        summary: meta.sectionSummaries?.[id] ?? standalone(meta.file, id, summarise(part.nodes)),
      }
    })
    const slugs = new Set(sections.map((s) => s.slug))
    if (slugs.size !== sections.length) {
      throw new Error(`${meta.file}: two sections reduce to the same page name`)
    }
    for (const id of Object.keys(meta.sectionSummaries ?? {})) {
      if (!sections.some((s) => s.id === id)) {
        throw new Error(`${meta.file}: a hand-written summary names #${id}, which is not a section`)
      }
    }
    return { meta, href, introHtml: stringify(intro), sections, digest, lead }
  })

  const groups = GROUPS.map((name) => {
    const inGroup = chapters.filter((c) => c.meta.group === name)
    return { name, chapters: inGroup, items: itemsOf(name, inGroup) }
  })
  const pages = groups.flatMap((group) =>
    group.items.flatMap((item) =>
      item.kind === 'page'
        ? [{ href: item.page.href, title: item.page.title }]
        : [
            { href: item.chapter.href, title: item.chapter.meta.title, chapter: item.chapter },
            ...item.chapter.sections.map((s) => ({
              href: s.href,
              title: s.title,
              chapter: item.chapter,
            })),
          ]
    )
  )

  return { chapters, groups, pages }
}

/** The whole book, built once per build. */
export function loadBook(): Promise<Book> {
  cached ??= build()
  return cached
}

/**
 * Where a repository file, and optionally an anchor in it, is published.
 *
 * For pages other than the docs: the home page linking to the entropy worked
 * example, the profile page to a requirement. Throws for a file that is not a
 * chapter or an anchor that is not in it, for the reason given at the top.
 */
/**
 * A citation: where a fragment is published, the heading that names it, and
 * the chapter it is in. The front page's specification labelled five rows
 * "USING.md", each going somewhere different, so the label said nothing about
 * the link. A fragment inside a section is named by its own heading, because
 * the section around it can be as vague as "Everything else".
 */
export async function docCite(
  file: string,
  fragment: string
): Promise<{ readonly href: string; readonly label: string; readonly chapter: string }> {
  const book = await loadBook()
  const chapter = book.chapters.find((c) => c.meta.file === file)
  if (chapter === undefined) throw new Error(`docCite: ${file} is not a chapter of the docs`)
  const heading =
    chapter.sections.find((s) => s.id === fragment)?.title ??
    chapter.sections.flatMap((s) => s.headings).find((h) => h.id === fragment)?.text
  if (heading === undefined) throw new Error(`docCite: ${file} has no heading #${fragment}`)
  return {
    href: await docHref(file, fragment),
    // "4. Reproducing a signature" reads as a list item out of its list.
    label: heading.replace(/^\d+\.\s+/, ''),
    chapter: chapter.meta.title,
  }
}

export async function docHref(file: string, fragment?: string): Promise<string> {
  const book = await loadBook()
  const chapter = book.chapters.find((c) => c.meta.file === file)
  if (chapter === undefined) throw new Error(`docHref: ${file} is not a chapter of the docs`)
  if (fragment === undefined) return chapter.href
  const section = chapter.sections.find((s) => s.id === fragment)
  if (section !== undefined) return section.href
  const holder = chapter.sections.find((s) => s.html.includes(`id="${fragment}"`))
  if (holder !== undefined) return `${holder.href}#${fragment}`
  if (chapter.introHtml.includes(`id="${fragment}"`)) return `${chapter.href}#${fragment}`
  throw new Error(`docHref: ${file} has no #${fragment}`)
}

/**
 * Where each signer profile requirement is published, by lowercase id
 * (sp-ent-1). The requirement anchors are added by rehypeRequirementAnchors,
 * so this reads them back off the rendered sections rather than guessing.
 */
export async function requirementHrefs(): Promise<ReadonlyMap<string, string>> {
  const book = await loadBook()
  const chapter = book.chapters.find((c) => c.meta.requirements === true)
  if (chapter === undefined) throw new Error('requirementHrefs: no chapter carries requirements')
  const found = new Map<string, string>()
  for (const section of chapter.sections) {
    for (const match of section.html.matchAll(/id="(sp-[a-z]+-\d+)"/g)) {
      const id = match[1]
      if (id !== undefined) found.set(id, `${section.href}#${id}`)
    }
  }
  return found
}
