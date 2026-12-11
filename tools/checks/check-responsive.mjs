#!/usr/bin/env node
/**
 * No page may scroll sideways on a phone.
 *
 * This exists because the failure is invisible to every other check. A flex item
 * does not shrink below its content by default, so one nowrap element or one wide
 * table can push the whole document wider than the viewport while the build stays
 * green, the types check, and the page looks perfect on a laptop. The reader on a
 * phone gets a page with the right-hand third cut off.
 *
 * It drives a real browser and measures the real layout, because the only way to
 * know a box fits is to lay it out. It talks to Chrome over the DevTools Protocol
 * using Node's built-in WebSocket, so it adds no dependency to a project that
 * counts them.
 *
 * Run: node tools/checks/check-responsive.mjs
 * Needs: a built site (make web-build) and Chrome. Set CHROME_PATH to override.
 */

import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import {
  chromeBinary,
  chromeProfile,
  finish,
  reap,
  waitForDebugEndpoint,
  freePort,
} from '../lib/browser.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const OUT = join(ROOT, 'apps/web/out')

/**
 * 320px is the narrowest phone still in real use; 390px is a current iPhone.
 *
 * THE DESKTOP WIDTHS ARE NOT PADDING, AND `mobile` IS THE WHOLE POINT OF THEM.
 * Phone emulation gives Chrome overlay scrollbars, which take no layout space,
 * so `100vw` and the content box are exactly equal and a full-bleed element
 * sized in viewport units fits perfectly. A desktop viewport reserves a real
 * gutter for the scrollbar, `100vw` then counts it and the content box does
 * not, and the element is a scrollbar wider than the page it sits on.
 *
 * That is not hypothetical. The hero backdrop was `w-screen`, every page long
 * enough to scroll was 8px too wide at 768, 1024, 1280 and 1600, and this file
 * reported "14 page renders fit" on every run because it measured the two
 * widths where the defect is arithmetically impossible. A check that cannot
 * observe the failure it is named after passes for the wrong reason.
 */
const VIEWPORTS = [
  { width: 320, mobile: true },
  { width: 390, mobile: true },
  { width: 768, mobile: false },
  { width: 1024, mobile: false },
  { width: 1440, mobile: false },
]
const PORT = await freePort()
// Asked of the OS, never fixed: 9229 is Node's inspector port, and another
// project's dev server holding it stopped make check (device-shots, 11 December).
const DEBUG = await freePort()

if (!existsSync(OUT)) {
  console.error('check-responsive: no build output at apps/web/out. Run "make web-build" first.')
  process.exit(1)
}

// --- a tiny static server over the exported site ---------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
}

const server = createServer((req, res) => {
  const url = (req.url ?? '/').split('?')[0]
  let file = join(OUT, url === '/' ? 'index.html' : decodeURIComponent(url))
  if (!file.startsWith(OUT)) {
    res.writeHead(403).end()
    return
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`
  readFile(file).then(
    (body) => {
      const ext = file.slice(file.lastIndexOf('.'))
      res.writeHead(200, { 'content-type': MIME[ext] ?? 'application/octet-stream' }).end(body)
    },
    () => {
      res.writeHead(404).end('not found')
    }
  )
})

function htmlPages(dir, found = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) htmlPages(full, found)
    else if (name.endsWith('.html')) found.push(`/${relative(OUT, full)}`)
  }
  return found
}

/**
 * Runs in the page. Returns two different failures.
 *
 * ONE: the document itself scrolls sideways. A flex item does not shrink below
 * its content by default, so one nowrap element pushes the whole page wider
 * than the phone and the right-hand third is cut off.
 *
 * TWO: a link sits outside the viewport. This is the failure the first measure
 * cannot see, and it shipped: the header nav was a horizontal scroller, so the
 * DOCUMENT fitted perfectly while two of the six links were off the right edge
 * of a 320px screen with nothing on screen suggesting a sideways swipe. Wide
 * code blocks and wide tables are read by scrolling and are fine. A link is
 * not read, it is found, and one nobody can see is one nobody follows.
 */
const MEASURE = `(() => {
  const vw = document.documentElement.clientWidth
  const offenders = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    if (r.right <= vw + 1 && r.left >= -1) continue
    // Report only the outermost offender in a chain: a wide parent makes every
    // child look wide, and the parent is the one worth fixing.
    if (offenders.some((o) => o.el.contains(el))) continue
    offenders.push({
      el,
      tag: el.tagName.toLowerCase(),
      cls: (el.getAttribute('class') || '').slice(0, 90),
      left: Math.round(r.left),
      right: Math.round(r.right),
      text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 50),
    })
  }

  const hidden = []
  for (const el of document.querySelectorAll('a[href], button')) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    // Fully inside, with a pixel of slack for subpixel layout.
    if (r.left >= -1 && r.right <= vw + 1) continue
    hidden.push({
      tag: el.tagName.toLowerCase(),
      href: el.getAttribute('href') || '',
      left: Math.round(r.left),
      right: Math.round(r.right),
      text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
    })
  }

  return JSON.stringify({
    viewport: vw,
    scrollWidth: document.documentElement.scrollWidth,
    offenders: offenders.map(({ el, ...rest }) => rest).slice(0, 8),
    hidden: hidden.slice(0, 8),
  })
})()`

async function cdp(ws, id, method, params = {}) {
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id !== id) return
      ws.removeEventListener('message', onMessage)
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`))
      else resolve(msg.result)
    }
    ws.addEventListener('message', onMessage)
    ws.send(JSON.stringify({ id, method, params }))
  })
}

/**
 * Resolves on the next `method` event, or fails after `ms`.
 *
 * Measuring after a fixed sleep measured whatever had arrived by then. On a
 * loaded machine that was a page without its stylesheet, whose code blocks
 * had not yet become scrollers, and the check failed a page that fits
 * (2026-11-20, /docs/entropy/mode-a-dice-only at 768px). This waits for the
 * load event instead, as tools/gen-brand.mjs does.
 */
// Two minutes, not thirty seconds: the pages are static files on loopback, so
// a slow load is the machine, not the page. Under a loaded box a thirty second
// wait aborted make check on a page that was fine (2026-12-10). A page that
// never loads still fails, two minutes later.
function nextEvent(ws, method, ms = 120_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', onMessage)
      reject(new Error(`check-responsive: no ${method} within ${String(ms)} ms`))
    }, ms)
    const onMessage = (event) => {
      if (JSON.parse(event.data).method !== method) return
      clearTimeout(timer)
      ws.removeEventListener('message', onMessage)
      resolve()
    }
    ws.addEventListener('message', onMessage)
  })
}

async function main() {
  await new Promise((resolve) => server.listen(PORT, resolve))
  const pages = htmlPages(OUT).filter((p) => !p.includes('_not-found'))

  const chrome = spawn(
    chromeBinary('check-responsive'),
    [
      '--headless',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      // CI runners execute as a user without the kernel namespaces Chrome's
      // sandbox needs, and Chrome exits before opening the debugging port. The
      // page being driven is a local static file from our own build, so the
      // sandbox is not protecting anything here.
      '--no-sandbox',
      // The default /dev/shm in a container is too small and Chrome crashes
      // partway through rendering rather than failing cleanly.
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${String(DEBUG)}`,
      chromeProfile('check-responsive'),
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )

  const wsUrl = await waitForDebugEndpoint(chrome, DEBUG)
  if (!wsUrl) throw new Error('check-responsive: Chrome did not expose a debugging endpoint')

  const browserWs = new WebSocket(wsUrl)
  await new Promise((resolve) => browserWs.addEventListener('open', resolve, { once: true }))

  let seq = 0
  const { targetId } = await cdp(browserWs, ++seq, 'Target.createTarget', { url: 'about:blank' })
  const targets = await (await fetch(`http://127.0.0.1:${String(DEBUG)}/json/list`)).json()
  const target = targets.find((t) => t.id === targetId)

  const page = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => page.addEventListener('open', resolve, { once: true }))
  // Without this, Page.loadEventFired is never sent and nextEvent times out.
  await cdp(page, ++seq, 'Page.enable')

  let failures = 0
  let checked = 0

  for (const { width, mobile } of VIEWPORTS) {
    await cdp(page, ++seq, 'Emulation.setDeviceMetricsOverride', {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile,
    })

    for (const path of pages) {
      const loaded = nextEvent(page, 'Page.loadEventFired')
      await cdp(page, ++seq, 'Page.navigate', { url: `http://127.0.0.1:${PORT}${path}` })
      await loaded
      // Load fires before web fonts are guaranteed to be laid out, and the
      // fallback face is a different width.
      await cdp(page, ++seq, 'Runtime.evaluate', {
        expression: 'document.fonts.ready.then(() => true)',
        awaitPromise: true,
      })

      const { result } = await cdp(page, ++seq, 'Runtime.evaluate', {
        expression: MEASURE,
        returnByValue: true,
      })
      const measured = JSON.parse(result.value)
      checked += 1

      if (measured.scrollWidth > measured.viewport + 1) {
        failures += 1
        console.error(
          `${path} at ${width}px: content is ${measured.scrollWidth}px wide, viewport is ${measured.viewport}px`
        )
        for (const o of measured.offenders) {
          console.error(`    <${o.tag} class="${o.cls}">`)
          console.error(`      spans ${o.left}..${o.right}   ${JSON.stringify(o.text)}`)
        }
        console.error(
          '    A flex or grid item will not shrink below its content unless it has min-width:0.\n' +
            '    An overhang the width of a scrollbar is a different bug: 100vw (Tailwind\n' +
            '    w-screen) counts the scrollbar gutter and the content box does not, so a\n' +
            '    full-bleed backdrop sized that way is always wider than the page.\n'
        )
      }

      if (measured.hidden.length > 0) {
        failures += 1
        console.error(`${path} at ${width}px: ${measured.hidden.length} link(s) off screen`)
        for (const h of measured.hidden) {
          console.error(
            `    <${h.tag} href="${h.href}"> spans ${h.left}..${h.right}   ${JSON.stringify(h.text)}`
          )
        }
        console.error(
          '    The page fits, so nothing scrolls and nothing looks wrong. The link is\n' +
            '    simply not on the screen. Wrap the row rather than making it scroll: a\n' +
            '    sideways scroller with no visible edge is a link nobody finds.\n'
        )
      }
    }
  }

  page.close()
  browserWs.close()
  reap(chrome)
  server.close()

  if (failures > 0) {
    console.error(`check-responsive: ${failures} of ${checked} page renders scroll sideways`)
    process.exit(1)
  }
  console.log(
    `check-responsive: ${checked} page renders fit at ` +
      `${VIEWPORTS.map((v) => `${v.width}px`).join(', ')}`
  )
  // The verdict is printed and nothing is left to wait for. See tools/lib/reap.mjs.
  finish(0)
}

main().catch((err) => {
  console.error(`check-responsive: ${err.message}`)
  process.exit(1)
})
