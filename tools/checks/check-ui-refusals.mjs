#!/usr/bin/env node
/**
 * A screen that asks the daemon for something says so when it is refused.
 *
 * THE BUG THIS EXISTS FOR, three times on two screens. Each wrapped a daemon
 * call in `try { ... } finally { setBusy(false) }` with no catch, so a
 * refusal put the button back to its label with nothing on screen. On the
 * wallet screen the address list and the descriptor kept the previous
 * answer, a descriptor for another script type under the new one's chip; the
 * address check ended with no verdict; and the backup check, starting it or
 * answering a word, said nothing when the daemon refused. Every test passed,
 * because a handler that resolves never takes that path.
 *
 * WHAT IT CHECKS. Every `try` in packages/ui/src that has a `finally` has a
 * `catch` too, unless a comment directly above the `try` begins
 * `Passed on:` and names what catches the error instead, as the unlock
 * screen's submit handler does by rethrowing to PassphraseScreen.
 *
 * WHAT IT CANNOT CATCH. An awaited call with no `try` at all, under
 * `void run()`, fails just as quietly. That shape has not shipped, and a rule
 * for it would flag every fire-and-forget effect, so it is left to review.
 *
 * Run: node tools/checks/check-ui-refusals.mjs
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const SOURCE = join(ROOT, 'packages/ui/src')
const MARK = /^\s*\/\/\s*Passed on:\s*\S/

function files(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

const found = []
let tries = 0
for (const path of files(SOURCE)) {
  const text = readFileSync(path, 'utf8')
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const visit = (node) => {
    if (ts.isTryStatement(node) && node.finallyBlock !== undefined) {
      tries += 1
      const comments = ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []
      const marked = comments.some((range) => MARK.test(text.slice(range.pos, range.end)))
      if (node.catchClause === undefined && !marked) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart())
        found.push(`${relative(ROOT, path)}:${String(line + 1)}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

// A parse that finds nothing would pass while checking nothing.
if (tries === 0) {
  console.error(
    'check-ui-refusals: found no try with a finally in packages/ui/src; the walk is broken'
  )
  process.exit(1)
}
if (found.length > 0) {
  console.error(
    'check-ui-refusals: a try with a finally and no catch, so a refusal from the daemon\n' +
      'leaves the screen saying nothing. Catch it and show it in a Refusal, or, if it is\n' +
      'rethrown to something that shows it, say so above the try with "// Passed on: ...".\n'
  )
  for (const where of found) console.error(`  ${where}`)
  process.exit(1)
}
console.log(
  `check-ui-refusals: ${String(tries)} try blocks with a finally, each catches or says where its error goes`
)
