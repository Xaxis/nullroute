#!/usr/bin/env node
/**
 * Explanation on this device is written one of three ways, on purpose.
 *
 *   Banner  something is wrong, or is about to be. Toned, boxed.
 *   Info    what this screen is for and what to do. Neutral, a left rule.
 *   Hint    micro-copy belonging to one control. Unboxed, beside it.
 *
 * Before the Info component existed there were only the other two, so guidance
 * about a screen was written as whichever came to hand: 38 uses of `nr-note` at
 * 14px and 69 of `nr-hint` at 13px, the same thing at two brightnesses, chosen
 * by whoever wrote the screen. Seventeen paragraphs of screen-level guidance sat
 * directly in a body in one of those two styles, which is the position an Info
 * belongs in.
 *
 * WHAT THIS ENFORCES, and it is narrow on purpose: prose sitting as a direct
 * child of the screen body is guidance, and guidance is an Info. Inside a card
 * or beside a field it is micro-copy and this says nothing about it.
 *
 * The exception is marked rather than guessed at. `data-prose="result"` is for a
 * line that reports what just happened rather than telling somebody what to do,
 * which from the outside looks identical.
 *
 * Needs: Chrome, and the gallery built (make screens).
 *
 * Run: node tools/checks/check-ui-roles.mjs
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname, normalize } from 'node:path'
import {
  chromeBinary,
  chromeProfile,
  finish,
  reap,
  unreachedBecause,
  waitForDebugEndpoint,
  walkReach,
  freePort,
  galleryScreens,
} from '../lib/browser.mjs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DIST = join(ROOT, 'tools/screens/dist')
const PORT = await freePort()
// Asked of the OS, never fixed: 9229 is Node's inspector port, and another
// project's dev server holding it stopped make check (device-shots, 11 December).
const DEBUG = await freePort()
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
}
const server = createServer((rq, rs) => {
  const u = new URL(rq.url ?? '/', `http://127.0.0.1:${PORT}`)
  let f = join(DIST, normalize(u.pathname).replace(/^(\.\.[/\\])+/, ''))
  if (!f.startsWith(DIST)) return void rs.writeHead(403).end()
  if (!existsSync(f) || statSync(f).isDirectory()) f = join(DIST, 'index.html')
  rs.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' })
  rs.end(readFileSync(f))
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let chrome
function cdp(ws, method, params, st) {
  const id = (st.seq += 1)
  return new Promise((res, rej) => {
    const on = (e) => {
      const m = JSON.parse(e.data)
      if (m.id !== id) return
      ws.removeEventListener('message', on)
      if (m.error) rej(new Error(m.error.message))
      else res(m.result)
    }
    ws.addEventListener('message', on)
    ws.send(JSON.stringify({ id, method, params }))
  })
}
const PROBE = `(() => {
  const body=document.querySelector('.nr-screen__body'); if(!body) return '[]'
  const bad=[]
  for(const el of body.children){
    const c=(el.className||'').toString()
    // Marked, not guessed at: a line reporting what just happened looks like
    // guidance from out here.
    if(el.getAttribute('data-prose') === 'result') continue
    if(/\\bnr-note\\b|\\bnr-hint\\b/.test(c)) bad.push({cls:c, text:(el.textContent||'').trim().slice(0,60)})
  }
  return JSON.stringify(bad)
})()`
async function main() {
  await new Promise((r) => server.listen(PORT, r))
  chrome = spawn(
    chromeBinary('check-ui-roles'),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      `--remote-debugging-port=${DEBUG}`,
      chromeProfile('check-ui-roles'),
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: true }
  )
  const ws = await waitForDebugEndpoint(chrome, DEBUG)
  const st = { seq: 0 }
  const b = new WebSocket(ws)
  await new Promise((r) => b.addEventListener('open', r, { once: true }))
  const { targetId } = await cdp(b, 'Target.createTarget', { url: 'about:blank' }, st)
  const list = await (await fetch(`http://127.0.0.1:${DEBUG}/json/list`)).json()
  const page = new WebSocket(list.find((t) => t.id === targetId).webSocketDebuggerUrl)
  await new Promise((r) => page.addEventListener('open', r, { once: true }))
  await cdp(page, 'Page.enable', {}, st)
  await cdp(
    page,
    'Emulation.setDeviceMetricsOverride',
    { width: 800, height: 480, deviceScaleFactor: 1, mobile: false },
    st
  )
  await cdp(page, 'Page.navigate', { url: `http://127.0.0.1:${PORT}/` }, st)
  const screens = await galleryScreens(async () =>
    JSON.parse(
      (
        await cdp(
          page,
          'Runtime.evaluate',
          { expression: 'JSON.stringify(window.NULLROUTE_SCREENS??[])', returnByValue: true },
          st
        )
      ).result.value
    )
  )
  /*
   * A GALLERY WITH NO SCREENS IS A BLIND CHECK, and this was the only one of
   * the three browser harnesses without this guard. check-screen-fit and
   * check-contrast both refuse in these words. Here the loop below simply did
   * not run, every screen passed by not existing, and the summary said so in a
   * sentence that reads like a result.
   */
  if (screens.length === 0) {
    throw new Error('the gallery listed no screens, so this check is blind')
  }

  const seen = new Map()
  /** Screens this harness could not get to, which is a failure and not a skip. */
  const unreached = []
  for (const { name, reach } of screens) {
    await cdp(page, 'Page.navigate', { url: `http://127.0.0.1:${PORT}/?screen=${name}` }, st)
    await sleep(500)
    /*
     * A STEP THAT NEVER LANDS FAILS, rather than being walked past.
     *
     * reachStep's own contract says so: "the callers poll for the element and
     * give up loudly, so a state that stops arriving fails rather than being
     * quietly skipped, which is the failure mode a fixed delay has". This
     * caller polled and then gave up quietly, which measures the screen BEFORE
     * the step and reports it under the name of the screen after. Every role
     * assertion for that screen was then made against the wrong one, and it
     * passed, because the screen before it is also a screen with correct roles.
     *
     * THE POLLING LIVES IN walkReach NOW, and so does the status. This loop had
     * its own budget of forty attempts at 80ms and kept a boolean, so what it
     * could report was that a step had not landed, with no part of the page's
     * own answer in it. See walkReach for what that cost.
     */
    const walk = await walkReach(reach, async (expression) => {
      const r = await cdp(
        page,
        'Runtime.evaluate',
        { expression, returnByValue: true, awaitPromise: true },
        st
      )
      return r.result.value
    })
    if (!walk.reached) {
      unreached.push({ name, walk })
      continue
    }
    for (const r of JSON.parse(
      (await cdp(page, 'Runtime.evaluate', { expression: PROBE, returnByValue: true }, st)).result
        .value
    )) {
      const k = name + '|' + r.text
      if (!seen.has(k)) seen.set(k, { name, ...r })
    }
  }
  if (unreached.length > 0) {
    console.error(
      `\ncheck-ui-roles: ${unreached.length} screen state(s) were never reached, so they were\n` +
        `never measured:\n`
    )
    for (const { name, walk } of unreached)
      console.error(`    ${name.padEnd(24)} ${unreachedBecause(walk)}`)
    console.error(
      `\n  A reach step that never lands leaves the harness on the screen BEFORE it,\n` +
        `  and every role it then reads is read off that one. Walking past it is how a\n` +
        `  screen passes without existing.\n\n` +
        `  The quoted status is the page's own answer, not a guess. "missing" is a\n` +
        `  testid that is not in the document; "disabled" is a control that is; a\n` +
        `  "typed-N-of-M" is a keyboard walk that got part way. If it is none of\n` +
        `  those, or the same status held for the whole wait on a state that is fine\n` +
        `  when this target is run alone, the machine was busy and this measured that.\n`
    )
    reap(chrome)
    server.close()
    finish(1)
  }
  if (seen.size > 0) {
    console.error(
      `\ncheck-ui-roles: ${seen.size} paragraph(s) of guidance not written as an Info:\n`
    )
    for (const v of seen.values())
      console.error(`    ${v.name.padEnd(24)} ${v.cls.padEnd(22)} ${v.text}`)
    console.error(
      `\n  Prose sitting directly in a screen body is guidance about the screen, and\n` +
        `  guidance is an <Info>. A note or a hint there is the same words in one of the\n` +
        `  two styles that existed before there was a box for this. If it reports what\n` +
        `  just happened rather than telling somebody what to do, mark it\n` +
        `  data-prose="result" and say why.\n`
    )
    reap(chrome)
    server.close()
    finish(1)
  }
  console.log(`check-ui-roles: ${screens.length} screen states, guidance is an Info everywhere`)
  reap(chrome)
  server.close()
  finish(0)
}
main().catch((err) => {
  reap(chrome)
  try {
    server.close()
  } catch {
    /* already closed */
  }
  console.error(`check-ui-roles: ${err.message}`)
  process.exit(1)
})
