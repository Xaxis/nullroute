import { visit } from 'unist-util-visit'
import type { Root, Element, ElementContent } from 'hast'

/**
 * Markdown from the repository, rendered at build time.
 *
 * The same files a reviewer reads in the source are the ones this site
 * renders, so the page and the file cannot say different things. Nothing here
 * runs at request time and no input comes from a visitor.
 */

/**
 * Wrap every table so it scrolls inside its own box, and label every body
 * cell with its column's header.
 *
 * The box is for a wide screen: a table wider than its column used to push
 * the whole document sideways. The labels are for a phone, where the rows
 * stack and each cell shows its header above it (globals.css). Scrolling
 * alone was not enough there: the quantum table's third column, the one that
 * answers the question, sat past the right edge of a scroller nothing
 * announced.
 */
export function rehypeTables() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (node.tagName !== 'table' || parent === undefined || index === undefined) return
      labelCells(node)
      // Four columns or more take the docs column's width rather than the
      // prose measure (globals.css). The five checks in VERIFICATION.md sat
      // in 680 px with each cell wrapped to three lines, beside 360 px of
      // empty gutter.
      const head = children(node, 'thead')[0]
      const row = head === undefined ? undefined : children(head, 'tr')[0]
      const columns = row === undefined ? 0 : children(row, 'th').length
      const wrapper: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: columns >= 4 ? ['table-scroll', 'table-wide'] : ['table-scroll'] },
        children: [node],
      }
      parent.children[index] = wrapper
    })
  }
}

function children(node: Element, tagName: string): Element[] {
  return node.children.filter(
    (child): child is Element => child.type === 'element' && child.tagName === tagName
  )
}

function labelCells(table: Element): void {
  const head = children(table, 'thead')[0]
  const headerRow = head === undefined ? undefined : children(head, 'tr')[0]
  if (headerRow === undefined) return
  const headers = children(headerRow, 'th').map((th) => textOf(th).trim())
  for (const body of children(table, 'tbody')) {
    for (const row of children(body, 'tr')) {
      children(row, 'td').forEach((cell, i) => {
        const label = headers[i]
        if (label !== undefined && label !== '') cell.properties.dataLabel = label
      })
    }
  }
}

/** The text of a hast node and its children. */
function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

const REQUIREMENT = /^(SP-[A-Z]+-\d+)\.$/
const REQUIREMENT_ID = /^SP-[A-Z]+-\d+$/

/**
 * Give each requirement in the signer profile an anchor, and link every bare
 * requirement id in its tables to that anchor.
 *
 * A profile is argued about requirement by requirement, and "see SP-REV-9" is
 * only useful if it can be a link. The paragraph that opens with
 * **SP-REV-9.** gets the id `sp-rev-9`; a table cell holding only `SP-REV-9`
 * becomes a link to it.
 */
export function rehypeRequirementAnchors() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName === 'p') {
        const first = node.children[0]
        if (first?.type === 'element' && first.tagName === 'strong') {
          const match = REQUIREMENT.exec(textOf(first).trim())
          if (match !== null) {
            node.properties.id = (match[1] ?? '').toLowerCase()
            node.properties.className = ['req']
          }
        }
      }
      // The first cell of a row only. An id in a later column is a reference
      // inside a wide table, and a link there is a link the reader has to
      // scroll sideways to find on a phone.
      if (node.tagName === 'tr') {
        const first = node.children.find((c) => c.type === 'element')
        if (first?.type === 'element' && first.tagName === 'td') first.properties.dataFirst = 'true'
      }
      if (node.tagName === 'td' && node.properties.dataFirst === 'true') {
        delete node.properties.dataFirst
        const only = node.children.length === 1 ? node.children[0] : undefined
        if (only?.type === 'text' && REQUIREMENT_ID.test(only.value.trim())) {
          const id = only.value.trim()
          node.children = [
            {
              type: 'element',
              tagName: 'a',
              properties: { href: `#${id.toLowerCase()}` },
              children: [{ type: 'text', value: id }],
            },
          ]
        }
      }
    })
  }
}

/**
 * Keep hyphenated identifiers on one line: BIP-39, SHA-256, INV-PROV-18,
 * SP-REV-15, a 64-byte value. Broken at the hyphen, "BIP-" ended one line and "39"
 * began the next, which reads as two things. Each match is wrapped in a span
 * that does not wrap; the text is unchanged, so search and copy see the same
 * characters. Text inside code and pre is left alone: it is already set.
 */
const UNBROKEN =
  /\b(?:(?:BIP|SLIP|RFC|CVE|SHA)-\d+|(?:INV|SP)-[A-Z]+-\d+|\d+-(?:bit|bits|byte|bytes|word|words))\b/g

export function rehypeUnbrokenIds() {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName === 'code' || node.tagName === 'pre') return 'skip'
      // A span this made, whose text matches again and would be wrapped
      // without end, or an invariant link, which does not wrap already.
      const cls = node.properties.className
      if (Array.isArray(cls) && (cls.includes('nb') || cls.includes('inv'))) return 'skip'
      const next: ElementContent[] = []
      let changed = false
      for (const child of node.children) {
        if (child.type !== 'text') {
          next.push(child)
          continue
        }
        let last = 0
        for (const m of child.value.matchAll(UNBROKEN)) {
          const at = m.index
          if (at > last) next.push({ type: 'text', value: child.value.slice(last, at) })
          next.push({
            type: 'element',
            tagName: 'span',
            properties: { className: ['nb'] },
            children: [{ type: 'text', value: m[0] }],
          })
          last = at + m[0].length
          changed = true
        }
        if (last === 0) next.push(child)
        else if (last < child.value.length)
          next.push({ type: 'text', value: child.value.slice(last) })
      }
      if (changed) node.children = next
      return undefined
    })
  }
}

/**
 * Link every invariant id in the prose to where it is defined.
 *
 * `hrefOf` says where; it throws for an id defined nowhere, because a
 * citation of nothing is a claim nothing backs, and returns undefined where
 * a link would only point at the page it is on. Ids inside code, pre or an
 * existing link are left alone. The link carries `inv`, so it reads quieter
 * than a link in a sentence: a page can cite a dozen.
 */
const INVARIANT = /\bINV-[A-Z]+-\d+\b/g

export function rehypeInvariantLinks(options: {
  readonly hrefOf: (id: string) => string | undefined
}) {
  return (tree: Root): void => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName === 'code' || node.tagName === 'pre' || node.tagName === 'a') return 'skip'
      const next: ElementContent[] = []
      let changed = false
      for (const child of node.children) {
        if (child.type !== 'text') {
          next.push(child)
          continue
        }
        let last = 0
        for (const m of child.value.matchAll(INVARIANT)) {
          const href = options.hrefOf(m[0])
          if (href === undefined) continue
          const at = m.index
          if (at > last) next.push({ type: 'text', value: child.value.slice(last, at) })
          next.push({
            type: 'element',
            tagName: 'a',
            properties: { href, className: ['inv'] },
            children: [{ type: 'text', value: m[0] }],
          })
          last = at + m[0].length
          changed = true
        }
        if (last === 0) next.push(child)
        else if (last < child.value.length)
          next.push({ type: 'text', value: child.value.slice(last) })
      }
      if (changed) node.children = next
      return undefined
    })
  }
}
