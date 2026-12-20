import { readRepoFile } from './repo'

/**
 * The phases and their state, read out of the README's status table.
 *
 * ONE TABLE, TWO RENDERINGS. The README is where the phase state is decided
 * and reviewed, and a second copy typed into the site would agree with it
 * until the first phase moved. Parsing it means the site cannot claim a phase
 * the README does not, and a README edit that breaks the table's shape breaks
 * the build rather than the page.
 */

export type PhaseState = 'complete' | 'partial' | 'not-started'

export interface Phase {
  readonly number: number
  readonly scope: string
  /** The README's own words for the state, markdown emphasis removed. */
  readonly state: string
  readonly kind: PhaseState
}

const ROW = /^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$/

export function readPhases(): readonly Phase[] {
  const readme = readRepoFile('README.md')
  const start = readme.indexOf('\n## Status\n')
  if (start < 0) {
    throw new Error('nullroute.diy: README.md has no "## Status" section to read the phases from.')
  }
  const section = readme.slice(start, readme.indexOf('\n## ', start + 1))
  const phases: Phase[] = []
  for (const line of section.split('\n')) {
    const match = ROW.exec(line)
    if (match === null) continue
    const [, number = '', scope = '', rawState = ''] = match
    const state = rawState.replace(/\*\*/g, '').trim()
    const kind: PhaseState = /^Complete\b/.test(state)
      ? /except|but/.test(state)
        ? 'partial'
        : 'complete'
      : state.startsWith('Not started')
        ? 'not-started'
        : 'partial'
    phases.push({ number: Number(number), scope, state, kind })
  }
  if (phases.length !== 7 || phases.some((p, i) => p.number !== i + 1)) {
    throw new Error(
      `nullroute.diy: expected phases 1 to 7 in README.md's status table, read ${String(phases.length)}.`
    )
  }
  return phases
}

export interface Part {
  readonly part: string
  readonly what: string
  /** As the README writes it: "$110 (Pi 5), or $100 (Pi 4)", "About $10". */
  readonly price: string
  readonly notes: string
}

/**
 * The parts list, read out of the README's "What you need to build one" table
 * for the same reason as the phases: one table, decided in one place.
 */
export function readParts(): { readonly parts: readonly Part[]; readonly cost: string } {
  const readme = readRepoFile('README.md')
  const start = readme.indexOf('\n## What you need to build one\n')
  if (start < 0) throw new Error('nullroute.diy: README.md has no parts section.')
  const section = readme.slice(start, readme.indexOf('\n## ', start + 1))
  const cost = /^Roughly (\$\d+ to \$\d+)\.$/m.exec(section)?.[1]
  const parts: Part[] = []
  // The first table only. The section goes on to a second one for the small
  // build, whose Board and Screen rows would otherwise be listed again under
  // the first build's Case and PSU as if both were one parts list.
  for (const line of section.split('\n')) {
    // Four columns: part, what to get, price, notes. The small build's
    // table has three and comes after the break below.
    const match = /^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.+?)\s*\|\s*$/.exec(line)
    if (match === null) {
      if (parts.length > 0) break
      continue
    }
    const [, part = '', what = '', price = '', notes = ''] = match
    if (part === 'Part' || /^-+$/.test(part)) continue
    // A row with no figure in its price is a parts list nobody can check,
    // which is what the column exists to end.
    if (!/\$\d/.test(price)) {
      throw new Error(`nullroute.diy: README.md's ${part} row has no price.`)
    }
    parts.push({ part, what, price, notes })
  }
  if (cost === undefined || parts.length < 5) {
    throw new Error('nullroute.diy: could not read the parts table and its cost from README.md.')
  }
  return { parts, cost }
}

export interface LogEntry {
  readonly date: string
  /** Markdown, as written: bold and code spans only. */
  readonly text: string
  /**
   * The first sentence, which CHANGELOG.md's preamble asks to say what is true
   * now. The home page shows it alone and the status page sets it as the
   * entry's headline, so an entry that opens with the bug reads as an open bug.
   */
  readonly headline: string
  /** Everything after the headline, possibly empty. */
  readonly rest: string
  /**
   * About this website or its console rather than the device, the profile or
   * the kit: the entry names nullroute.diy. Both pages leave these out.
   */
  readonly site: boolean
  /**
   * About the test harness rather than what the device does: the entry opens
   * "The test suite". The status page lists changes to the device, and "test
   * hooks get the suite's fifteen seconds" there read as one.
   */
  readonly harness: boolean
}

/** Splits after a sentence's full stop, never inside a code span's `e.g.` or a version. */
function splitHeadline(text: string): { headline: string; rest: string } {
  const [headline = text, ...rest] = text.split(/(?<=[.!?])\s+(?=[A-Z`])/)
  return { headline, rest: rest.join(' ') }
}

/**
 * Dated milestones from CHANGELOG.md, newest first, as the file orders them.
 * Read rather than retyped, and from a file rather than `git log`, because CI
 * checks out one commit and a local deploy has the whole history: a page built
 * from the log would differ between the two and fail the CSP check that pins
 * its scripts.
 */
export function readLog(): readonly LogEntry[] {
  const text = readRepoFile('CHANGELOG.md')
  const entries: LogEntry[] = []
  for (const block of text.split('\n- ').slice(1)) {
    const match = /^\*\*(\d{4}-\d{2}-\d{2})\*\*\s+([\s\S]+?)(?:\n\n|\n##|$)/.exec(block)
    if (match === null) continue
    const text = (match[2] ?? '').replace(/\s*\n\s*/g, ' ').trim()
    entries.push({
      date: match[1] ?? '',
      text,
      ...splitHeadline(text),
      site: text.includes('nullroute.diy'),
      harness: text.startsWith('The test suite'),
    })
  }
  if (entries.length === 0)
    throw new Error('nullroute.diy: read no dated entries from CHANGELOG.md.')
  return entries
}
