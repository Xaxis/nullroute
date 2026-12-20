#!/usr/bin/env node
/**
 * A docs Copy button copies commands, never output and never a seed.
 *
 * WHY. The button used to copy a block as drawn: the `$ ` prompt, the command
 * and the hash it prints, none of which a shell runs as pasted. It also sat on
 * every block, the worked example's twenty-four words and its seed included,
 * on a page about keeping a seed off connected machines. apps/web/lib/commands.ts
 * now decides which blocks get a button and what it copies. This runs that
 * function over every block of the BUILT docs and judges what comes out by
 * rules of its own, so a new block in a doc, or a change to the function, is
 * held to what a reader's clipboard would get.
 *
 * Refused:
 *   - a copy that keeps a `$ ` prompt;
 *   - a copy holding a line of output: a sha256sum line, or a bare run of 32
 *     or more hex digits on a line of its own;
 *   - a copy with twelve or more BIP-39 words in a row, numbering aside;
 *   - the worked example's words block getting a button at all;
 *   - no block anywhere getting one, since a rule that matched nothing would
 *     pass every check above.
 *
 * Run: node tools/checks/check-copy-commands.mjs
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { commandsOf } from '../../apps/web/lib/commands.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DOCS = join(ROOT, 'apps/web/out/docs')
if (!existsSync(DOCS)) {
  console.error('check-copy-commands: apps/web/out/docs is missing. Run `make web-build` first.')
  process.exit(1)
}

const WORDS = new Set(wordlist)
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" }
const decode = (html) =>
  html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ENTITIES[e])

function pages(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? pages(join(dir, d.name)) : d.name.endsWith('.html') ? [join(dir, d.name)] : []
  )
}

function longestWordRun(text) {
  let run = 0
  let best = 0
  for (const token of text.split(/\s+/)) {
    if (/^\d+\.?$/.test(token) || token === '') continue
    run = WORDS.has(token.toLowerCase()) ? run + 1 : 0
    best = Math.max(best, run)
  }
  return best
}

const failures = []
let buttons = 0
let wordsBlock = false
for (const page of pages(DOCS)) {
  const name = page.slice(DOCS.length + 1)
  for (const m of readFileSync(page, 'utf8').matchAll(
    /<pre><code(?: class="language-([^"]+)")?>([\s\S]*?)<\/code><\/pre>/g
  )) {
    const language = m[1] ?? ''
    const text = decode(m[2])
    const copied = commandsOf(text, language)
    if (/\btornado\b[\s\S]*\brandom\b/.test(text) && longestWordRun(text) >= 12) {
      wordsBlock = true
      if (copied !== undefined)
        failures.push(`${name}: the worked example's words get a Copy button`)
    }
    if (copied === undefined) continue
    buttons += 1
    const first = copied.split('\n')[0]
    for (const line of copied.split('\n')) {
      if (line.startsWith('$ ')) failures.push(`${name}: a copy keeps its prompt: ${line}`)
      if (/^[0-9a-f]{64}\s+\S/.test(line) || /^[0-9a-f]{32,}$/.test(line.trim())) {
        failures.push(`${name}: a copy holds output: ${line.slice(0, 72)}`)
      }
    }
    if (longestWordRun(copied) >= 12)
      failures.push(`${name}: a copy holds a run of BIP-39 words, from "${first}"`)
  }
}

if (!wordsBlock) failures.push("the worked example's 24 words were not found in the built docs")
if (buttons === 0) failures.push('no docs block gets a Copy button')
if (failures.length > 0) {
  for (const f of failures) console.error(`check-copy-commands: ${f}`)
  process.exit(1)
}
console.log(
  `check-copy-commands: ${buttons} docs blocks copy commands only, and the worked example's words copy nothing`
)
