#!/usr/bin/env node
/**
 * Every device screen fits the panel it ships on.
 *
 * Each panel the device supports is a fixed size, and none of them is
 * negotiable: there is no scrollbar to reach for, no window to resize, and no
 * second monitor. A control that does not fit is a control that does not exist,
 * and this device's entire trust model is that the user reads what is on the
 * display and acts on it.
 *
 * EVERY SIZE IN provisioning/units/panels.tsv, which is the table the kiosk
 * reads to choose its scale on the device. It started as one size, 800x480,
 * and a second panel is a second set of measurements, not a second opinion:
 * a screen that fits the 7 inch panel says nothing about a 4 inch one drawn at
 * 320 CSS pixels wide. `--panel 320x533` narrows a run to one of them.
 *
 * NOTHING ELSE IN THE SUITE CAN SEE THIS. The component tests run in jsdom,
 * which computes no cascade and no box model, so every one of them passes on a
 * screen whose action bar has been pushed off the bottom. check-device-ui.mjs
 * drives a real browser and can only reach the lock screen, because there is no
 * daemon behind it.
 *
 * WHAT IT ASSERTS, per screen:
 *   1. The document does not scroll sideways. There is no way to scroll it.
 *   2. The action bar is fully on screen, vertically. It holds the primary
 *      action and the way out of the screen, and it is fixed to the bottom, so
 *      one too many buttons pushes it off rather than wrapping it.
 *   3. Every button and every link is inside the viewport. A button half off
 *      the right edge is a button nobody presses.
 *   4. With the body scrolled to its end, no control is left under the action
 *      bar. The bar is opaque and fixed, so a button still beneath it there is
 *      not one the user has to scroll to reach, it is one they cannot reach.
 *   5. Every control is big enough to hit with a finger, and far enough from
 *      its neighbours. This is a touchscreen with no cursor, no hover and no
 *      keyboard, so a 20px target is not merely awkward, it is a mis-tap next
 *      to a button that erases a wallet.
 *
 * It renders from tools/screens, a gallery outside packages/ so no fixture is
 * shipped to the device or covered by MANIFEST.lock.
 *
 * Run: node tools/checks/check-screen-fit.mjs
 *      [--panel WxH]  one of the sizes provisioning/units/panels.tsv gives
 *      [--shots DIR]  a PNG of every state as it arrives, to look at
 *      [--only A,B]   only the gallery screens named, while working on them.
 *                     Never a pass: the coverage ledger needs every screen.
 * Needs: Chrome, and the gallery built (make screens).
 */

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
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
import { viewportsFromArgs } from '../lib/panels.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DIST = join(ROOT, 'tools/screens/dist')
// 8931 rather than something in the 9400s. Chrome refuses to connect to a list
// of ports it considers unsafe, and does it by failing the navigation while
// Page.navigate still returns a loaderId and no errorText, so the page comes
// back blank and every diagnostic says the load succeeded.
/**
 * Is the scroll shadow actually visible against the ground it is painted on?
 *
 * Most states on this device have content below the fold, and that gradient at
 * the bottom of the body is the only thing that says so. It was written as a
 * literal rgb(0 0 0 / 45%), a black shadow, which over the dark theme's #08090b
 * moves a pixel from (8,9,11) to (5,5,6): a luminance difference of about 3 out
 * of 255, which nobody can see. It was obvious in light mode, which is how it
 * survived being looked at.
 *
 * Composited here rather than sampled from a screenshot, because the question
 * is about two colours and not about a rendering: read the scrim and the ground
 * as the browser resolves them, put one over the other, and compare. That also
 * means it can be asked of a theme without rendering a screen in it.
 */
const SCRIM = `(() => {
  const probe = document.createElement('div')
  document.body.appendChild(probe)
  const read = (value) => {
    probe.style.backgroundColor = ''
    probe.style.backgroundColor = value
    const shown = getComputedStyle(probe).backgroundColor
    const n = shown.match(/[0-9.]+/g)
    if (n === null) return null
    return { r: +n[0], g: +n[1], b: +n[2], a: n.length > 3 ? +n[3] : 1 }
  }
  const style = getComputedStyle(document.documentElement)
  const scrim = read(style.getPropertyValue('--color-scroll-scrim').trim())
  const ground = read(style.getPropertyValue('--color-bg').trim())
  probe.remove()
  if (scrim === null || ground === null) return JSON.stringify({ missing: true })

  // Source-over, which is what the gradient does to the ground beneath it.
  const over = (c) => scrim[c] * scrim.a + ground[c] * (1 - scrim.a)
  const lum = (o) => 0.2126 * o.r + 0.7152 * o.g + 0.0722 * o.b
  const blended = { r: over('r'), g: over('g'), b: over('b') }
  return JSON.stringify({
    delta: Math.abs(lum(blended) - lum(ground)),
    scrim: scrim,
    ground: ground,
  })
})()`

/* Comfortably above the 3 the black-on-black scrim produced and well under the
   40 and 94 the themes measure now. It is a floor on perceptibility, not a
   design target. */
const MIN_SCRIM_DELTA = 12

const DIM = '\u001b[2m'
const OFF = '\u001b[0m'

const PORT = await freePort()
const DEBUG_PORT = await freePort()

/** The panels. Not breakpoints, fixed pieces of hardware, each measured. */
const VIEWPORTS = viewportsFromArgs()
// Where to write what each state looks like when it arrives, if anywhere. A
// pass says the measured rules hold; only looking says the screen is right.
const SHOTS = process.argv.includes('--shots')
  ? process.argv[process.argv.indexOf('--shots') + 1]
  : undefined
if (SHOTS !== undefined) mkdirSync(SHOTS, { recursive: true })
const ONLY = process.argv.includes('--only')
  ? new Set(String(process.argv[process.argv.indexOf('--only') + 1]).split(','))
  : undefined

/**
 * The smallest a control may be, in CSS pixels.
 *
 * 44 is WCAG 2.2's target size (2.5.8 at AA is 24, 2.5.5 at AAA is 44). The
 * higher number is the right one here and not because of the certificate: this
 * is a 7 inch panel operated by a finger, with no cursor, no hover and no
 * keyboard, and the mis-tap lands on whatever is beside it. On several of these
 * screens what is beside it erases a wallet.
 *
 * Measured on the border box, so padding counts and a small label inside a
 * large button passes.
 */
const MIN_TARGET = 44

/**
 * The tallest the header may be, in CSS pixels.
 *
 * The header is a system rather than a per-screen decision: brand, title,
 * identity, menu, in that order, on all thirty six states. A header that is 74px
 * on most screens and 94px on eight of them is not that system, it is that
 * system with eight exceptions, and the exceptions were not chosen. They were
 * subtitles four characters too long for the title column, which wrapped to a
 * second line and took the whole header with them.
 *
 * That costs the body 20px on the screens least able to spare it, and it costs
 * the interface something worse: the title moves between screens, so the one
 * fixed point on a panel with no browser chrome is not fixed.
 *
 * 78 rather than 74, so the floor is set by the type and not by this number.
 * A subtitle that needs two lines is a subtitle to shorten.
 */
const MAX_HEADER = 78

/**
 * The tallest a header may be on a narrow panel, in CSS pixels.
 *
 * Two rows there rather than one: the brand, the identity chip and the menu on
 * the first, the title and its subtitle on the second. A portrait panel 320
 * pixels wide has no row long enough for all four, and it has the height the
 * landscape panel lacks. The same rule holds as above: one height, plus the
 * step counter's line where a journey draws one, and never a third.
 *
 * Which layout a state is in is read from the stylesheet (--nr-layout on the
 * root), so the breakpoint is written down once.
 */
const MAX_HEADER_NARROW = 118

/**
 * The gap two adjacent controls need, in CSS pixels.
 *
 * Targets that meet the size rule and touch each other still produce mis-taps,
 * because a fingertip is wider than the point the browser reports. Only
 * neighbours are checked: a control far from anything else can be any distance
 * from the rest of the screen.
 */
const MIN_GAP = 6

/**
 * Every statement in the product that is marked as one somebody has to see.
 *
 * Read from the source rather than from what the gallery happens to render,
 * because the question this answers is the one the gallery cannot: which of
 * these has NEVER been drawn on a panel.
 *
 * The distinction matters more than it sounds. data-must-see is measured only
 * on states that exist, so marking thirty seven banners and building three
 * states produces a green line that means "the three fit" while reading as
 * "the rule holds". Nineteen error banners were asserted by unit tests and
 * rendered by nothing, and two of them turned out to be off the bottom of the
 * panel the first time anything drew them. jsdom computes no box, so a banner
 * nobody can see passes every assertion written against it.
 *
 * Only the ones carrying a testid, which is the identifier a gallery state and
 * a unit test can both name. One card on the seed screen is marked without one
 * and is on that screen unconditionally.
 */
function markedInSource() {
  const found = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(path)
        continue
      }
      if (!entry.name.endsWith('.tsx')) continue
      const source = readFileSync(path, 'utf8')
      // One JSX opening tag at a time, so an attribute pair is only counted
      // when both attributes are on the same element. Split on '<' and require
      // the fragment to close before the next tag opens.
      for (const fragment of source.split('<')) {
        const end = fragment.indexOf('>')
        if (end === -1) continue
        const tag = fragment.slice(0, end)
        // Either written out, or a Refusal, which renders the marker itself.
        // WITHOUT THE SECOND HALF THIS LEDGER SILENTLY EMPTIES. Twenty four of
        // these banners were hand-written markup and became <Refusal>, and the
        // count went from thirty one to ten on a green run: the marker was
        // still on every one of them, one level down, and the scrape could no
        // longer see it. A coverage check that stops asking is worse than none,
        // because the number it prints still looks like an answer.
        const isRefusal = /^Refusal[\s/>]/.test(tag)
        if (!tag.includes('data-must-see') && !isRefusal) continue
        const id = (isRefusal ? /testId="([^"]+)"/ : /data-testid="([^"]+)"/).exec(tag)
        if (id === null) continue
        const where = found.get(id[1]) ?? new Set()
        where.add(path.slice(path.indexOf('packages/')))
        found.set(id[1], where)
      }
    }
  }
  walk(join(ROOT, 'packages/ui/src'))

  /* The assumption the Refusal half rests on, stated where it is relied upon.
     If that component stops marking itself, every screen using it drops out of
     this ledger at once and nothing else would say so. */
  const refusal = readFileSync(join(ROOT, 'packages/ui/src/components/Refusal.tsx'), 'utf8')
  if (!refusal.includes('data-must-see')) {
    throw new Error(
      'Refusal no longer renders data-must-see, so every refusal on the device has ' +
        'silently left this ledger. Put the marker back or stop counting Refusal here.'
    )
  }
  return found
}

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('check-screen-fit: the screen gallery is not built. Run "make screens" first.')
  process.exit(1)
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${String(PORT)}`)
  const relative = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '')
  let file = join(DIST, relative)
  if (!file.startsWith(DIST)) {
    response.writeHead(403).end()
    return
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html')
  response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  response.end(readFileSync(file))
})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Runs in the page, once the screen has rendered. */
const MEASURE = `(() => {
  const MIN_TARGET = ${MIN_TARGET}
  const MIN_GAP = ${MIN_GAP}
  const de = document.documentElement
  const NARROW = getComputedStyle(de).getPropertyValue('--nr-layout').trim() === 'narrow'
  const MAX_HEADER = NARROW ? ${MAX_HEADER_NARROW} : ${MAX_HEADER}
  const vw = de.clientWidth
  const vh = de.clientHeight
  const problems = []

  if (de.scrollWidth > vw + 1) {
    problems.push({
      kind: 'sideways',
      detail: 'the document is ' + de.scrollWidth + 'px wide in a ' + vw + 'px panel',
    })
  }

  /*
   * A subtitle whose end has been cut off.
   *
   * The stylesheet stops it wrapping, so the header is one of two heights
   * whatever the open wallet is called. What that trades away is the end of the
   * sentence, and a sentence quietly losing its last three words on the screens
   * where somebody has a long wallet name is not something to discover on the
   * hardware. The structure guarantees the height; this guarantees the words.
   *
   * scrollWidth against clientWidth, which is how an element says it is showing
   * less than it holds.
   */
  const subtitle = document.querySelector('.nr-screen__subtitle')
  if (subtitle !== null) {
    /*
     * CLIPPED AS THIS STATE RENDERS, which is a narrower claim than the one
     * this rule started with and the only one that survived being measured.
     *
     * It first asked whether the subtitle would survive the identity chip at
     * the widest the stylesheet lets it get, on the reasoning that the wallet
     * name is chosen by the user and the sentence should not depend on it. With
     * the device's real font that fires on eight subtitles, one of them thirty
     * six characters long, which puts the budget at about thirty four and is
     * not a rule anybody can write copy against.
     *
     * The premise was wrong rather than the threshold. When the header runs out
     * of room something has to give, and it should be the subtitle: the wallet
     * name is what somebody checks before signing, it is already elided with a
     * colour beside it, and it is written out in full on the picker and the
     * manage screen. The sentence is explanatory and the title above it carries
     * the screen's identity. So a subtitle losing its tail to a very long name
     * is the design working, not a defect.
     *
     * What is still a defect is a subtitle clipped at an ORDINARY name, because
     * nobody chose that and nothing says it happened. The header's height is
     * guaranteed separately and structurally: the stylesheet stops the wrap,
     * and two fixtures carry a name at the daemon's limit so header-too-tall is
     * measured against the worst case rather than the usual one.
     */
    if (subtitle.scrollWidth > subtitle.clientWidth + 1) {
      problems.push({
        kind: 'subtitle-clipped',
        detail:
          'it needs ' +
          String(subtitle.scrollWidth) +
          'px and has ' +
          String(subtitle.clientWidth) +
          ', so it ends in an ellipsis on this state rather than on some device ' +
          'with an unusually long wallet name: "' +
          (subtitle.textContent || '').trim() +
          '". Shorten the sentence, or give the title column the room by taking it ' +
          'from the identity chip.',
      })
    }
  }

  /*
   * TEXT CUT OFF AT THE SIDE, with nothing saying so.
   *
   * Found on the 4 inch panel, where a banner heading that never wraps (they
   * are one line at 800 pixels by design) ran past the panel's right edge:
   * "Read it from this screen, not from the one", and the rest of the
   * instruction under the bezel. None of the rules above saw it. The document
   * does not scroll sideways because the shell clips it, the heading is not a
   * control, and the subtitle rule looks at the subtitle.
   *
   * Every run of text is compared with the box of each ancestor that clips,
   * and with the panel. An ellipsis is a deliberate elision with a mark on
   * screen, and is left to the rules that own it (the subtitle's above, and
   * the wallet name, which is written in full elsewhere).
   */
  const cut = new Set()
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    if ((node.textContent || '').trim() === '') continue
    const owner = node.parentElement
    if (owner === null || cut.has(owner)) continue
    let left = 0
    let right = vw
    let elided = false
    for (let a = owner; a !== null; a = a.parentElement) {
      const style = getComputedStyle(a)
      if (style.textOverflow === 'ellipsis') elided = true
      if (/hidden|auto|scroll|clip/.test(style.overflowX)) {
        const box = a.getBoundingClientRect()
        left = Math.max(left, box.left)
        right = Math.min(right, box.right)
      }
    }
    if (elided || right - left < 2) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.width === 0 || r.height === 0) continue
      if (r.right <= right + 1 && r.left >= left - 1) continue
      cut.add(owner)
      problems.push({
        kind: 'text-cut-off',
        detail:
          '"' + (owner.textContent || '').trim().slice(0, 60) + '" spans ' +
          Math.round(r.left) + '..' + Math.round(r.right) + ' and is visible from ' +
          Math.round(left) + ' to ' + Math.round(right) +
          '. Let it wrap, or shorten it.',
      })
      break
    }
  }

  /*
   * TEXT CUT OFF ABOVE OR BELOW. A separate pass because an ellipsis excuses
   * nothing here: it marks a line cut short, not a line cut in half or a box
   * that has lost its lines entirely.
   *
   * Found on the passphrase screen, where the note under the two fields, the
   * guessing cost and "These do not match.", was a flex child with overflow
   * hidden. That gives it no minimum height, so when the body ran out of room
   * the note went to zero pixels and the keyboard below it fitted. Every rule
   * passed, the side pass above excused it for its ellipsis, and the screen
   * showed nobody the cost of their passphrase.
   *
   * Only boxes between the text and the nearest scroller count. What a
   * scroller clips can be scrolled to, and so can whatever the shell outside
   * it clips: the first version of this flagged every line below the fold of
   * every long screen, cut by the 480 pixel shell. The rules about scrolling
   * own those.
   */
  const lines = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = lines.nextNode(); node !== null; node = lines.nextNode()) {
    if ((node.textContent || '').trim() === '') continue
    const owner = node.parentElement
    if (owner === null || cut.has(owner)) continue
    let top = -Infinity
    let bottom = Infinity
    for (let a = owner; a !== null; a = a.parentElement) {
      const overflow = getComputedStyle(a).overflowY
      if (/auto|scroll/.test(overflow)) break
      if (/hidden|clip/.test(overflow)) {
        const box = a.getBoundingClientRect()
        top = Math.max(top, box.top)
        bottom = Math.min(bottom, box.bottom)
      }
    }
    if (top === -Infinity) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.width === 0) continue
      const shown = Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top))
      if (shown >= r.height - 1) continue
      cut.add(owner)
      problems.push({
        kind: 'text-cut-off',
        detail:
          '"' + (owner.textContent || '').trim().slice(0, 60) + '" is a line ' +
          Math.round(r.height) + 'px tall and ' + Math.round(shown) +
          'px of it is visible, because a box that hides its overflow is ' +
          Math.round(Math.max(0, bottom - top)) +
          'px tall around it. Give the box its height back (flex-shrink: 0 on a ' +
          'flex child), or let it scroll.',
      })
      break
    }
  }

  /*
   * AN AMOUNT ON TWO LINES (INV-UI-126). On the 5 inch portrait panel every
   * amount in the review's outputs broke after its fifth decimal, "0.00250"
   * over "000", because the narrow panels let a table cell break anywhere so
   * a file path fits. Two lines of digits in the amount column read as two
   * amounts. Nothing above saw it: the digits were neither cut off nor outside
   * their box, only in two pieces. Every element marked .nr-amount is measured,
   * and the review's tests hold that each amount it draws is marked.
   */
  for (const amount of document.querySelectorAll('.nr-amount')) {
    const range = document.createRange()
    range.selectNodeContents(amount)
    let first = Infinity
    let last = -Infinity
    for (const r of range.getClientRects()) {
      if (r.width === 0 || r.height === 0) continue
      first = Math.min(first, r.top)
      last = Math.max(last, r.top)
    }
    if (last - first > 2) {
      problems.push({
        kind: 'amount-broken',
        detail:
          '"' + (amount.textContent || '').trim() + '" is drawn on more than one line. ' +
          'An amount is one run of digits: give its column the room, and let the text ' +
          'beside it wrap.',
      })
    }
  }

  const head = document.querySelector('.nr-screen__head')
  if (head !== null) {
    const hr = head.getBoundingClientRect()
    // A step counter is a deliberate extra line above the title, on the screens
    // a guided journey passes through, so those headers are legitimately one
    // line taller. The rule is that the header is one of TWO heights and never
    // a third: what it exists to catch is a subtitle four characters too long
    // wrapping and taking the header with it.
    const steps = document.querySelector('.nr-steps')
    const limit = steps === null ? MAX_HEADER : MAX_HEADER + 20
    if (hr.height > limit) {
      const sub = document.querySelector('.nr-screen__subtitle')
      problems.push({
        kind: 'header-too-tall',
        detail: 'the header is ' + Math.round(hr.height) + 'px and the limit ' +
          (steps === null ? 'without' : 'with') + ' a step counter is ' + limit +
          (sub === null ? '' : ', so this subtitle wraps: "' + sub.textContent.trim() + '"'),
      })
    }
  }

  /*
   * THE BODY FILLS THE PANEL, and the banner strip is not empty.
   *
   * Both halves of one bug that shipped and that nothing here could see.
   *
   * .nr-screen was a three row grid and Screen renders four children the moment
   * a banner exists, so grid gave the 1fr to the banner strip and put the body
   * in an implicit auto row. The strip stretched to fill the panel and the body
   * shrank to the height of its own text. Separately, App built the banner as a
   * fragment with two conditional children, which on a mainnet device with no
   * idle warning is an element that renders nothing, so the strip appeared with
   * nothing in it and then took 180px of an 800x480 panel.
   *
   * Every existing assertion passed throughout. The action bar was still at the
   * bottom, every control was still on screen, and the body had stopped
   * overflowing precisely because it had collapsed.
   *
   * So: nothing between the body and the bar, and no strip without content.
   */
  const screenBody = document.querySelector('.nr-screen__body')
  const actionBar = document.querySelector('.nr-screen__actions')
  if (screenBody !== null && actionBar !== null) {
    const gap = Math.round(actionBar.getBoundingClientRect().top - screenBody.getBoundingClientRect().bottom)
    if (gap > 1) {
      problems.push({
        kind: 'body-does-not-fill',
        detail: 'there is a ' + gap + 'px gap between the bottom of the body and the action bar, ' +
          'so something other than the body is taking the panel height',
      })
    }
  }

  const strip = document.querySelector('.nr-screen__banners')
  if (strip !== null && strip.getBoundingClientRect().height > 0) {
    let content = 0
    for (const child of strip.children) {
      const cr = child.getBoundingClientRect()
      if (cr.width > 0 && cr.height > 0) content += 1
    }
    if (content === 0) {
      problems.push({
        kind: 'empty-banner-strip',
        detail: 'the banner strip is rendered and holds nothing, so it is ' +
          Math.round(strip.getBoundingClientRect().height) + 'px of border and padding ' +
          'announcing a warning that is not there',
      })
    }
  }

  const bar = document.querySelector('.nr-screen__actions')
  if (bar === null) {
    problems.push({ kind: 'no-action-bar', detail: 'this screen has no action bar at all' })
  } else {
    const r = bar.getBoundingClientRect()
    if (r.bottom > vh + 1 || r.top < -1) {
      problems.push({
        kind: 'action-bar-off-screen',
        detail: 'the action bar spans ' + Math.round(r.top) + '..' + Math.round(r.bottom) +
          ' in a ' + vh + 'px panel',
      })
    }
    if (bar.scrollWidth > bar.clientWidth + 1) {
      problems.push({
        kind: 'action-bar-overflows',
        detail: 'the action bar needs ' + bar.scrollWidth + 'px and has ' + bar.clientWidth + 'px',
      })
    }
  }

  /**
   * Whether an element is actually on the screen, rather than merely laid out.
   *
   * A closed <details> keeps its contents in the layout tree with a stale box:
   * Chrome hides them with content-visibility rather than display:none, so
   * getBoundingClientRect returns coordinates for something nobody can see.
   * Measuring those reported the import screen's hidden textarea as buried
   * under the action bar, which it was not, because it was not anywhere.
   */
  const visible = (el) =>
    typeof el.checkVisibility === 'function'
      ? el.checkVisibility({
          contentVisibilityAuto: true,
          opacityProperty: true,
          visibilityProperty: true,
        })
      : true

  /**
   * Whether an element is inside the visible box of every scroll container
   * above it.
   *
   * checkVisibility does not know about clipping. A keyboard key scrolled up
   * under the fixed header still reports a rect, and that rect overlaps the
   * header's own controls, so the adjacency rule fired on two things that are
   * nowhere near each other on screen: one of them was not on screen at all.
   *
   * Half or more of the element has to survive the clip. A row peeking out from
   * under a header is genuinely on screen and genuinely close to whatever is
   * above it.
   */
  const onScreen = (el, r) => {
    let clip = { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
    for (let node = el.parentElement; node !== null; node = node.parentElement) {
      const style = getComputedStyle(node)
      const scrolls = /auto|scroll|hidden/.test(style.overflowY + style.overflowX)
      if (!scrolls) continue
      const box = node.getBoundingClientRect()
      clip = {
        top: Math.max(clip.top, box.top),
        bottom: Math.min(clip.bottom, box.bottom),
        left: Math.max(clip.left, box.left),
        right: Math.min(clip.right, box.right),
      }
    }
    const height = Math.min(r.bottom, clip.bottom) - Math.max(r.top, clip.top)
    const width = Math.min(r.right, clip.right) - Math.max(r.left, clip.left)
    return height >= r.height / 2 && width >= r.width / 2
  }

  const label = (el) =>
    (el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
      .trim()
      .slice(0, 40)

  for (const el of document.querySelectorAll('button, a[href], input, textarea')) {
    if (!visible(el)) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    // Inside a scroll container is fine: a long address list is meant to
    // scroll. Outside the panel entirely is not.
    if (r.left >= -1 && r.right <= vw + 1) continue
    problems.push({
      kind: 'control-off-screen',
      detail: '<' + el.tagName.toLowerCase() + '> "' + label(el) +
        '" spans ' + Math.round(r.left) + '..' + Math.round(r.right),
    })
  }

  /*
   * TEXT DRAWN OVER TEXT.
   *
   * Found on the narrow panels, where a split whose columns each scrolled was
   * stacked into one column: each column kept its own scroller in a grid row
   * too short for it and drew its content over the next. The attestation
   * checks ran across the manifest card, and the quorum note across the
   * address table, both legible through each other. Every other rule passed,
   * because every box was on the panel and every target was 44 pixels.
   *
   * Two runs of text from unrelated elements whose boxes cross, where the
   * browser's own stack at the crossing has nothing opaque between them. That
   * last part is what lets a row pass under a sticky table heading, or under
   * the action bar, which are both opaque and both meant.
   */
  const alpha = (colour) => {
    if (colour === 'transparent') return 0
    if (colour.includes('/')) return parseFloat(colour.split('/')[1])
    if (colour.startsWith('rgba(')) return parseFloat(colour.slice(5).split(',')[3])
    return 1
  }
  const opaque = (el) => alpha(getComputedStyle(el).backgroundColor) >= 0.9
  const runs = []
  const runWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = runWalker.nextNode(); node !== null; node = runWalker.nextNode()) {
    if ((node.textContent || '').trim() === '') continue
    const owner = node.parentElement
    if (owner === null || !visible(owner)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 2 || !onScreen(owner, r)) continue
      runs.push({ owner, r })
    }
  }
  const crossed = new Set()
  for (let i = 0; i < runs.length; i++) {
    for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i]
      const b = runs[j]
      if (a.owner.contains(b.owner) || b.owner.contains(a.owner)) continue
      if (crossed.has(a.owner) || crossed.has(b.owner)) continue
      const left = Math.max(a.r.left, b.r.left)
      const right = Math.min(a.r.right, b.r.right)
      const top = Math.max(a.r.top, b.r.top)
      const bottom = Math.min(a.r.bottom, b.r.bottom)
      // Four pixels each way, so two lines set tighter than their glyph boxes
      // do not count as crossing.
      if (right - left < 4 || bottom - top < 4) continue
      const stack = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2)
      const ia = stack.indexOf(a.owner)
      const ib = stack.indexOf(b.owner)
      if (ia === -1 || ib === -1) continue
      const lower = stack[Math.max(ia, ib)]
      let hidden = false
      for (let k = Math.min(ia, ib); k < Math.max(ia, ib); k++) {
        if (stack[k].contains(lower)) continue
        if (opaque(stack[k])) hidden = true
      }
      if (hidden) continue
      crossed.add(a.owner)
      crossed.add(b.owner)
      problems.push({
        kind: 'text-over-text',
        detail:
          '"' + (a.owner.textContent || '').trim().slice(0, 40) + '" and "' +
          (b.owner.textContent || '').trim().slice(0, 40) + '" are drawn across each other at ' +
          Math.round(left) + ',' + Math.round(top),
      })
    }
  }

  /*
   * A SCROLLING REGION WITH NO ROOM. A body holding an .nr-fill hands it the
   * height that is left, and only scrolls itself when what sits around the
   * region is taller than the panel. That is a fallback for data no fixture
   * has, so on a measured state it is a defect: two scrollers nested, and the
   * region down to its 80 pixel floor. It found the export tab of a quorum
   * wallet at 800x480 with its QR code squeezed to nothing, and a failed proof
   * check with the values it asks somebody to compare in a 26 pixel sliver.
   */
  const host = document.querySelector('.nr-screen__body')
  if (host !== null && host.querySelector('.nr-fill') !== null && host.scrollHeight > host.clientHeight + 1) {
    problems.push({
      kind: 'fill-squeezed',
      detail:
        'the body holds a scrolling region and is ' + String(host.scrollHeight - host.clientHeight) +
        'px too tall itself, so the region has no room. Move what sits around it into it, or ' +
        'take something out.',
    })
  }

  // The body is scrolled to its end before this runs, so anything still under
  // the action bar is under it permanently. The bar is opaque and fixed, so
  // that is not a control the user has to scroll to reach, it is one they
  // cannot reach at all.
  const body = document.querySelector('.nr-screen__body')
  if (bar !== null && body !== null) {
    const barTop = bar.getBoundingClientRect().top
    for (const el of body.querySelectorAll('button, a[href], input, textarea')) {
      if (!visible(el)) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      // Half or more of it hidden. A row whose last pixel row is covered is
      // legible; one cut through the middle is not, and one entirely beneath
      // the bar does not exist.
      if (r.top + r.height / 2 <= barTop) continue
      problems.push({
        kind: 'buried-under-action-bar',
        detail: '<' + el.tagName.toLowerCase() + '> "' + label(el) +
          '" sits at ' + Math.round(r.top) + '..' + Math.round(r.bottom) +
          ' with the bar starting at ' + Math.round(barTop) +
          ', and the body is already scrolled to the end',
      })
    }
  }

  // --- 5. Big enough to hit, and far enough apart ---------------------------
  /**
   * The box a finger has to land in, which is not always the element's own.
   *
   * A checkbox inside a <label> is activated by tapping anywhere in the label,
   * so the 24px box is not the target and measuring it reports a screen as
   * unhittable when it is fine. The seed screen does exactly this on purpose:
   * an 18px checkbox gating an irreversible action would be a control that
   * gets missed, so the whole sentence is the target.
   */
  const hitBox = (el) => {
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      const wrapper = el.closest('label')
      if (wrapper !== null) return wrapper.getBoundingClientRect()
    }
    return el.getBoundingClientRect()
  }

  /*
   * A control with something painted over it is not a target.
   *
   * The navigation menu opens a panel over the screen behind it, with a scrim
   * across the rest, and every control underneath keeps its geometry: the
   * harness read a menu entry and a button four layers below it as neighbours
   * 0px apart. They are not neighbours, because a finger landing on either
   * point reaches the panel or the scrim, and never the button.
   *
   * Tested at the centre, and only against the top layer being an ancestor or
   * a descendant, so a control that is genuinely half-buried still fails. This
   * does not weaken the under-the-action-bar check: that one measures whether a
   * control can be SCROLLED clear, and asks a different question of a different
   * geometry.
   */
  const covered = (el, r) => {
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false
    const top = document.elementFromPoint(x, y)
    if (top === null) return false
    return !el.contains(top) && !top.contains(el)
  }

  /*
   * How much of a control is actually painted.
   *
   * A scrolling body clips its children, and the header above it is opaque, so
   * a control scrolled halfway under the header is only tappable from where it
   * emerges. The harness measured the whole rect and read a header button and a
   * body button scrolled beneath it as neighbours 0px apart, when nothing on
   * screen ever showed them touching. That was a blind spot the whole time: it
   * only surfaced once the header had a control in it to compare against.
   *
   * Intersected with every clipping ancestor, so this reports what a finger can
   * reach rather than what the layout would like to exist.
   */
  const painted = (el, r) => {
    let box = { top: r.top, bottom: r.bottom, left: r.left, right: r.right }
    for (let p = el.parentElement; p !== null; p = p.parentElement) {
      const style = getComputedStyle(p)
      const clips =
        style.overflow !== 'visible' ||
        style.overflowX !== 'visible' ||
        style.overflowY !== 'visible'
      if (!clips) continue
      const c = p.getBoundingClientRect()
      box = {
        top: Math.max(box.top, c.top),
        bottom: Math.min(box.bottom, c.bottom),
        left: Math.max(box.left, c.left),
        right: Math.min(box.right, c.right),
      }
    }
    return {
      top: box.top,
      bottom: Math.max(box.top, box.bottom),
      left: box.left,
      right: Math.max(box.left, box.right),
    }
  }

  const targets = []
  for (const el of document.querySelectorAll('button, a[href], input, textarea, summary, [role="button"]')) {
    if (!visible(el)) continue
    const r = hitBox(el)
    if (r.width === 0 && r.height === 0) continue
    if (!onScreen(el, r)) continue
    if (covered(el, r)) continue
    // A field the user types into is sized by its content and is not a target
    // in the same sense: nothing sits beside it to mis-hit.
    const typed = el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type !== 'checkbox')
    // The raw rect for size, because a control clipped by a scroll can be
    // scrolled back into view and is still the size it is. The painted rect for
    // adjacency, because two controls never shown side by side cannot be
    // mis-tapped for each other.
    targets.push({ el, r, p: painted(el, r), typed, name: label(el) })
  }

  for (const t of targets) {
    if (t.r.height + 0.5 < MIN_TARGET || t.r.width + 0.5 < MIN_TARGET) {
      problems.push({
        kind: 'target-too-small',
        detail: '<' + t.el.tagName.toLowerCase() + '> "' + t.name + '" is ' +
          Math.round(t.r.width) + 'x' + Math.round(t.r.height) +
          ', and a finger needs ' + MIN_TARGET + 'x' + MIN_TARGET,
      })
    }
  }

  // Neighbours only, and each pair once.
  for (let i = 0; i < targets.length; i += 1) {
    for (let j = i + 1; j < targets.length; j += 1) {
      const a = targets[i]
      const b = targets[j]
      if (a.typed && b.typed) continue
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue
      // A checkbox and its own label are one target measured twice.
      if (a.r.width === b.r.width && a.r.height === b.r.height && a.r.left === b.r.left &&
          a.r.top === b.r.top) continue

      // Gap along each axis, between the parts that are actually painted. A
      // negative value on both means they overlap.
      const dx = Math.max(a.p.left - b.p.right, b.p.left - a.p.right)
      const dy = Math.max(a.p.top - b.p.bottom, b.p.top - a.p.bottom)
      const gap = Math.max(dx, dy)
      if (gap >= MIN_GAP) continue
      // Only when they actually sit beside each other: two controls in
      // different columns and different rows are not confusable.
      const overlapsX = a.p.left < b.p.right && b.p.left < a.p.right
      const overlapsY = a.p.top < b.p.bottom && b.p.top < a.p.bottom
      if (!overlapsX && !overlapsY) continue

      problems.push({
        kind: 'targets-too-close',
        detail: '"' + a.name + '" and "' + b.name + '" are ' + Math.round(Math.max(gap, 0)) +
          'px apart, and adjacent targets need ' + MIN_GAP + 'px',
      })
    }
  }

  /* How far this screen runs past the fold.
     NOT a failure. Some screens are genuinely lists: a transaction with eight
     outputs does not fit in 480px and should not be made to, and the seed is
     twenty four words. What was wrong was that nobody could see the number.
     This harness printed "68 screen states fit 800x480" while 52 of them had
     content below the fold, which is a different sentence from the one it was
     printing. The body element above is this same one, read after the scroll,
     which changes neither measurement. */
  const overflow = body === null ? 0 : Math.max(0, body.scrollHeight - body.clientHeight)

  return JSON.stringify({ problems: problems.slice(0, 10), overflow: overflow })
})()`

/**
 * Scroll everything scrollable to its end, so the last control is measured
 * where it actually lands.
 *
 * Every container, not just the screen body: a list with its own overflow is
 * still a way to reach a control, and only scrolling the body would report the
 * contents of a nested scroller as unreachable when they are one swipe away.
 *
 * Twice, because scrolling one container can change what fits in another.
 *
 * ONLY WHAT A FINGER CAN SCROLL. A box with overflow hidden has a scrollTop
 * that script can set and a person cannot, so scrolling it here showed the
 * harness content nobody can reach, and cut off text above it that nobody can
 * scroll back to. The export tab and a failed message check both reported
 * their own tabs and headings as cut off for that reason alone.
 *
 * After this, an element still below the action bar is below it permanently:
 * anything reachable by scrolling has been scrolled to.
 */
const SCROLL_TO_END = `(() => {
  for (let pass = 0; pass < 2; pass += 1) {
    for (const el of document.querySelectorAll('*')) {
      if (el.scrollHeight <= el.clientHeight) continue
      if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) continue
      el.scrollTop = el.scrollHeight
    }
  }
  return true
})()`

/**
 * The on-screen keyboard, before anything is scrolled.
 *
 * This device has no other input device. Everything else on a screen may sit
 * below the fold and be scrolled to, which is why MEASURE runs after
 * SCROLL_TO_END, but a keyboard cannot: somebody typing is looking at the keys,
 * and a keyboard whose bottom row is off the panel is one where the keys move
 * under the finger between one character and the next.
 *
 * It found the unlock gate, which is the first screen anybody touches on a
 * provisioned device, with Space and Back 242px past the bottom of the panel.
 * The grid was nine columns wide on a 760px row, spending width it had on
 * height it did not.
 *
 * Measured against the action bar rather than the viewport: the bar is opaque
 * and fixed, so a key beneath it is as gone as one below the screen edge.
 */
/**
 * Statements that have to be on the panel when the screen arrives.
 *
 * Almost everything here may sit below the fold and be scrolled to. A few
 * things may not, and they are the ones where acting without having read them
 * loses the money: the seed screen's "do not photograph this", the fingerprint
 * that is the only thing distinguishing a mistyped passphrase from the right
 * one, the note that a signature on this transaction belongs to nobody in the
 * quorum.
 *
 * WHAT WENT WRONG WITHOUT THIS. SeedScreen carries a comment reading "Side by
 * side they both fit under the grid with room to spare". They do not. Both were
 * cut through the middle of a sentence, on the one screen in the product that
 * shows a seed and then never shows it again. Somebody measured once, a network
 * banner and a step counter arrived later, and nothing re-measured. That is
 * what a comment is worth against a check.
 *
 * Marked in the markup rather than guessed at from the class, because there is
 * no way to tell a warning from a caption by looking: the untraced-signature
 * note was a plain nr-note, the same class as ordinary secondary text.
 *
 * Runs BEFORE the scroll, for the same reason the keyboard does: reachable by
 * scrolling is not the claim being made.
 */
const MUST_SEE = `(() => {
  const body = document.querySelector('.nr-screen__body')
  if (body === null) return JSON.stringify({ problems: [] })
  const limit = body.getBoundingClientRect()
  const problems = []
  for (const el of document.querySelectorAll('[data-must-see]')) {
    const r = el.getBoundingClientRect()
    if (r.height === 0) continue
    const under = Math.round(r.bottom - limit.bottom)
    const over = Math.round(limit.top - r.top)
    if (under <= 1 && over <= 1) continue
    // Doubled, because this is a template literal: the browser has to receive
    // \\s. Written singly it collapsed to the letter s, so the regex replaced
    // every s in the sentence with a space and the failure read "1 ignature on
    // thi tran action". Lint caught it.
    const text = (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60)
    problems.push({
      kind: 'must-see-below-the-fold',
      detail:
        (under > 1 ? under + 'px of it is under the fold' : over + 'px of it is above the top') +
        ' when the screen arrives: "' + text + '"',
    })
  }
  // Which of them this state actually drew, for the coverage ledger below.
  // Height, not presence: a banner React did not render has no box, and one
  // rendered into a collapsed container is not on the panel either.
  const drawn = []
  for (const el of document.querySelectorAll('[data-must-see][data-testid]')) {
    if (el.getBoundingClientRect().height > 0) drawn.push(el.getAttribute('data-testid'))
  }
  return JSON.stringify({ problems: problems, drawn: drawn })
})()`

/**
 * Anything that scrolls inside the body says so.
 *
 * The panel has no mouse, no scrollbar and no hover. `.nr-screen__body` has a
 * scroll shadow for exactly that reason, and its comment says "a user sees text
 * that appears to end at the bottom edge and has no reason to swipe". The same
 * argument applies to every scroller nested inside it, and none of them had
 * one: the wallet list on a device with three wallets is an 89px box holding
 * 156px of rows, cut through the middle of the second, with nothing saying a
 * third exists.
 *
 * Reports what actually overflows on the panel, rather than what the stylesheet
 * says might, so a container that is only theoretically scrollable is not a
 * finding.
 */
/**
 * Resolves after the page has drawn two frames, or after a second if it draws
 * none, so a page that has stopped painting cannot hang the check.
 */
const TWO_FRAMES = `new Promise((resolve) => {
  setTimeout(() => resolve(false), 1000)
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
})`

const INNER_SCROLLERS = `(() => {
  const body = document.querySelector('.nr-screen__body')
  if (body === null) return JSON.stringify([])
  const found = []
  for (const el of body.querySelectorAll('*')) {
    const style = getComputedStyle(el)
    if (!/auto|scroll/.test(style.overflowY)) continue
    if (el.scrollHeight <= el.clientHeight + 1) continue
    /* Form controls are excluded. A textarea somebody is typing into is a
       standard control with its own scrolling conventions and a native
       scrollbar during the gesture, and painting a gradient over one would read
       as a rendering fault rather than as an affordance. The rule is about
       regions of the page that look like they end where they are cut. */
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') continue
    /*
     * Whether the affordance is actually PAINTED, not whether a class is on
     * the element.
     *
     * A class-presence check would have passed on all four of these while
     * nothing was visible. .nr-scrolls draws the shadow as the scroller's own
     * background, and each of them has an opaque child over the bottom edge
     * that covers it, so the class was there and the affordance was not. That
     * is the exact failure this file keeps finding elsewhere, committed here.
     *
     * Two ways to satisfy it. The sticky ::after, which paints over the
     * content and is marked by useMoreBelow: read its computed opacity and
     * height. Or the background trick showing through, for a scroller whose
     * content is transparent: sampled at the bottom edge, where the shadow is.
     */
    const after = getComputedStyle(el, '::after')
    const fading = Number.parseFloat(after.opacity) > 0.5 && Number.parseInt(after.height, 10) > 0
    const box = el.getBoundingClientRect()
    const x = Math.round(box.left + box.width / 2)
    const y = Math.round(box.bottom - 3)
    const exposed = document.elementFromPoint(x, y) === el
    found.push({
      cls: el.className,
      hidden: el.scrollHeight - el.clientHeight,
      marked: fading || exposed,
      why: el.classList.contains('nr-scrolls')
        ? 'marked nr-scrolls, but nothing is painted over the bottom edge'
        : 'no affordance at all',
    })
  }
  return JSON.stringify(found)
})()`

const KEYBOARD = `(() => {
  const bar = document.querySelector('.nr-screen__actions')
  const limit = bar === null ? document.documentElement.clientHeight : bar.getBoundingClientRect().top
  const problems = []

  const kb = document.querySelector('.nr-kb__keys')
  /*
   * THE KEYS, NOT THEIR CONTAINER. On a narrow panel the passphrase keyboard's
   * container is display: contents, so its keys can share the keyboard's grid
   * with the readout, and an element that generates no box has an empty rect.
   * Measured as the container, every passphrase keyboard below 600 pixels
   * reported its keys ending at 0 and passed, while on the message check two
   * rows were under the action bar.
   */
  const keysBox = (keys) => {
    let top = Infinity
    let bottom = -Infinity
    for (const key of keys.querySelectorAll('button')) {
      const r = key.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      top = Math.min(top, r.top)
      bottom = Math.max(bottom, r.bottom)
    }
    return top === Infinity ? keys.getBoundingClientRect() : { top, bottom }
  }
  /*
   * A refusal on screen changes which state this rule is about.
   *
   * The rule is that somebody TYPING can see the keys. A refusal is about the
   * attempt before this one, costs about 50px at the top of the body, and on
   * six screens that was enough to push the bottom row under the action bar.
   * Those screens clear the refusal on the next keystroke, so the state a
   * person types in has no banner in it and the keys are all there.
   *
   * That claim is checked rather than believed: the caller taps a key and asks
   * again. A screen that keeps its refusal while somebody retypes still fails,
   * and now fails saying so.
   */
  const refusal = document.querySelector('.nr-screen__body [data-must-see].nr-banner')
  if (kb !== null) {
    const r = keysBox(kb)
    if (r.bottom > limit + 1) {
      problems.push({
        kind: 'keyboard-below-the-fold',
        clearedByTyping: refusal !== null,
        detail: 'the keys span ' + Math.round(r.top) + '..' + Math.round(r.bottom) +
          ' and the action bar starts at ' + Math.round(limit) +
          ', so ' + Math.round(r.bottom - limit) + 'px of keyboard needs scrolling to' +
          (refusal === null ? '' : ', with a refusal above them taking ' +
            Math.round(refusal.getBoundingClientRect().height) + 'px'),
      })
    }
  }

  /*
   * A QR code, whole.
   *
   * The same rule as the keyboard and for a sharper reason. A code three
   * quarters on screen looks scannable: it is square, it has its quiet zone on
   * three sides, and nothing about it says the bottom rows are missing. The
   * user points a phone at it and gets nothing, and the thing they conclude is
   * that the camera is bad or the light is wrong, because the screen looks
   * right.
   *
   * This is also the whole outbound half of the air gap. Everything this device
   * hands back leaves through one of these.
   */
  for (const el of document.querySelectorAll('.nr-qr__code')) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) continue
    if (r.bottom <= limit + 1) continue
    /*
     * Inside a region that declares itself scrollable is the one exception,
     * and it is a declaration in the markup rather than a list of screen names
     * here. A class of nr-fill means "this is a reference page you scroll",
     * which is true of the export tab: the quorum descriptor comes first on
     * that screen for a reason that has nothing to do with layout, and it is
     * 250px on its own.
     *
     * The exception is narrow on purpose. Everywhere else the code has to be
     * on the screen when the screen arrives, which is what put it beside the
     * text on receive, on the signed transaction, and on the export itself
     * rather than under it.
     */
    if (el.closest('.nr-fill') !== null) continue
    problems.push({
      kind: 'qr-below-the-fold',
      detail: 'the code spans ' + Math.round(r.top) + '..' + Math.round(r.bottom) +
        ' and the action bar starts at ' + Math.round(limit) +
        ', so ' + Math.round(r.bottom - limit) + 'px of it is under the bar, which looks' +
        ' like a scannable code and is not',
    })
  }

  /*
   * Where each key that is a word rather than a character sits.
   *
   * Compared across layers by the caller. These are the keys somebody reaches
   * for by memory while looking at what they are typing, and one of them
   * reveals a passphrase on a lit panel.
   */
  const wide = {}
  for (const el of document.querySelectorAll('.nr-kb__key--wide')) {
    const id = el.getAttribute('data-testid')
    if (id === null) continue
    const r = el.getBoundingClientRect()
    wide[id] = Math.round(r.left) + ',' + Math.round(r.top)
  }

  return JSON.stringify({
    problems: problems,
    // So the caller knows whether there is anything to type on, and where the
    // keys ended, without parsing it back out of a sentence.
    keyboard: kb === null ? null : Math.round(keysBox(kb).bottom),
    limit: Math.round(limit),
    wide: wide,
  })
})()`

async function cdp(ws, method, params, state) {
  const id = (state.seq += 1)
  return new Promise((resolve, reject) => {
    const onMessage = (event) => {
      const message = JSON.parse(event.data)
      if (message.id !== id) return
      ws.removeEventListener('message', onMessage)
      if (message.error) reject(new Error(`${method}: ${message.error.message}`))
      else resolve(message.result)
    }
    ws.addEventListener('message', onMessage)
    ws.send(JSON.stringify({ id, method, params }))
  })
}

async function main() {
  await new Promise((resolve) => {
    server.listen(PORT, resolve)
  })

  const chrome = spawn(
    chromeBinary('check-screen-fit'),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${String(DEBUG_PORT)}`,
      chromeProfile('check-screen-fit'),
      'about:blank',
    ],
    // Piped, because waitForDebugEndpoint reads them to say why a browser that
    // never answered did not answer.
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )

  const wsUrl = await waitForDebugEndpoint(chrome, DEBUG_PORT)

  const state = { seq: 0 }
  const browser = new WebSocket(wsUrl)
  await new Promise((resolve) => browser.addEventListener('open', resolve, { once: true }))

  const { targetId } = await cdp(browser, 'Target.createTarget', { url: 'about:blank' }, state)
  const targets = await (await fetch(`http://127.0.0.1:${String(DEBUG_PORT)}/json/list`)).json()
  const page = new WebSocket(targets.find((t) => t.id === targetId).webSocketDebuggerUrl)
  await new Promise((resolve) => page.addEventListener('open', resolve, { once: true }))

  const atSize = async (viewport) =>
    cdp(
      page,
      'Emulation.setDeviceMetricsOverride',
      { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false },
      state
    )
  await atSize(VIEWPORTS[0])

  // The gallery publishes its own list, so this file cannot drift out of date
  // by holding a stale copy of the screen names.
  await cdp(page, 'Page.navigate', { url: `http://127.0.0.1:${String(PORT)}/` }, state)
  const listed = await galleryScreens(async () =>
    JSON.parse(
      (
        await cdp(
          page,
          'Runtime.evaluate',
          { expression: 'JSON.stringify(window.NULLROUTE_SCREENS ?? [])', returnByValue: true },
          state
        )
      ).result.value
    )
  )
  const screens = listed.filter(({ name }) => ONLY === undefined || ONLY.has(name))
  if (screens.length === 0) {
    throw new Error('the gallery listed no screens, so this check is blind')
  }

  /**
   * Wait for a selector to be in the document, up to a bound.
   *
   * Returns either way: the caller's own assertion is what decides, and a
   * timeout here should read as whatever that assertion says rather than as a
   * separate kind of failure.
   */
  const settled = async (selector) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const there = await cdp(
        page,
        'Runtime.evaluate',
        {
          expression: `document.querySelector(${JSON.stringify(selector)}) !== null`,
          returnByValue: true,
        },
        state
      )
      if (there.result.value === true) {
        // One more frame, so a just-mounted subtree has been laid out.
        await sleep(120)
        return
      }
      await sleep(60)
    }
  }

  let failed = 0
  /** States whose body scrolls, with how far. Reported, never failed. */
  const below = []
  /** Marked statements this run actually drew, and the state that drew each. */
  const drawn = new Map()
  /** Inner scrollers with no affordance, by class, with where they were seen. */
  const unmarkedScrollers = new Map()

  /*
   * The affordance those scrolling states depend on, checked once per theme.
   *
   * Asked here rather than in a stylesheet test because the value is a token
   * whose meaning depends on the theme resolving around it, and asked at all
   * because a scrim the same colour as its ground is not a subtle bug: it looks
   * finished in the source and does nothing on the device.
   */
  for (const theme of ['dark', 'light']) {
    await cdp(
      page,
      'Runtime.evaluate',
      { expression: `document.documentElement.setAttribute('data-theme', '${theme}')` },
      state
    )
    const measured = JSON.parse(
      (await cdp(page, 'Runtime.evaluate', { expression: SCRIM, returnByValue: true }, state))
        .result.value
    )
    if (measured.missing === true) {
      failed += 1
      console.error(
        `\nthe ${theme} theme defines no --color-scroll-scrim, so nothing marks ` +
          `the edge of a scrolling screen.`
      )
      continue
    }
    if (measured.delta < MIN_SCRIM_DELTA) {
      failed += 1
      console.error(
        `\nthe ${theme} theme's scroll shadow is invisible against its own ground:\n` +
          `    --color-scroll-scrim over --color-bg differs by ${measured.delta.toFixed(1)} ` +
          `of 255, and ${String(MIN_SCRIM_DELTA)} is the floor.\n` +
          `    Most states here have content below the fold and this gradient is the only\n` +
          `    thing that says so. A scrim has to contrast with the ground it sits on, which\n` +
          `    means it is a per-theme token and never a literal colour.`
      )
    }
  }
  await cdp(
    page,
    'Runtime.evaluate',
    { expression: `document.documentElement.removeAttribute('data-theme')` },
    state
  )
  for (const viewport of VIEWPORTS) {
    await atSize(viewport)
    for (const { name, reach } of screens) {
      const label =
        (reach.length === 0 ? name : `${name} after ${reach.join(' then ')}`) +
        (VIEWPORTS.length === 1 ? '' : ` at ${viewport.label}`)

      await cdp(
        page,
        'Page.navigate',
        { url: `http://127.0.0.1:${String(PORT)}/?screen=${name}` },
        state
      )
      /* WAIT FOR THE SCREEN, do not guess at 700ms.
       Under load this harness measured states that had not rendered: one
       reported "no action bar at all" and another that a tab it was told to tap
       was missing, on two consecutive runs, in different places. That is a
       timing bug wearing the costume of a layout failure, and a check that
       fails at random is one people learn to re-run rather than read. */
      await settled('.nr-screen__actions, .nr-screen__body')

      // Tapped in order, and a testid that no longer exists fails rather than
      // being skipped: a reach list that quietly stopped reaching anywhere would
      // report every state as fitting while measuring only the first.
      /*
       * THIS IS THE CALLER THE OTHER THREE NOW COPY, and it is here rather than
       * in three shapes because it was here in three shapes. This one waited for
       * the target to exist and then evaluated once, reporting the status; the
       * two other checks polled the full condition for 3.2s and reported a
       * boolean; the screenshot generator polled and then carried on. Three
       * budgets, and the tightest was on the check that walks the most states.
       *
       * walkReach polls the whole condition rather than settling on presence
       * first, which is strictly more patient: a control that is present but
       * still disabled used to fail here on the spot, and now gets the same wait
       * as one that has not mounted. It still ends as `(disabled)`, which is the
       * report the reach lists for the transaction review depend on.
       */
      const walk = await walkReach(reach, async (expression) => {
        const acted = await cdp(
          page,
          'Runtime.evaluate',
          { expression, returnByValue: true, awaitPromise: true },
          state
        )
        return acted.result.value
      })

      if (!walk.reached) {
        failed += 1
        console.error(`\n${label}:`)
        console.error(`    unreachable: ${unreachedBecause(walk)}`)
        continue
      }

      // BEFORE the scroll, deliberately. Everything else here asks what the user
      // can reach; this one asks what they can see while typing.
      let keys = await cdp(
        page,
        'Runtime.evaluate',
        { expression: KEYBOARD, returnByValue: true },
        state
      )
      /*
       * BEFORE the keystroke below, deliberately. This asks what is on the panel
       * when the screen arrives, and the retry's keystroke is not part of that:
       * it dismisses the very refusal being recorded. Ordering these the other
       * way round emptied five screens out of the coverage ledger.
       *
       * For a state reached by a deliberate `scroll`, the PROBLEMS are discarded
       * and the coverage record is kept. Those are two different claims and I
       * conflated them on the first attempt: "fully on the panel when the screen
       * arrives" says nothing about the view after somebody has scrolled past it,
       * while "this banner has been drawn at 800x480 at all" is true either way.
       * Dropping both took psbt-unattributed out of the ledger, because the only
       * state that draws it is reached by scrolling.
       */
      const scrolled = reach.includes('scroll')
      if (SHOTS !== undefined) {
        const { data } = await cdp(page, 'Page.captureScreenshot', { format: 'png' }, state)
        const file = label.replace(/[^a-z0-9.-]+/giu, '_').slice(0, 120)
        // One folder per size, or the second size's states overwrite the first's.
        const folder = VIEWPORTS.length === 1 ? SHOTS : join(SHOTS, viewport.label)
        mkdirSync(folder, { recursive: true })
        writeFileSync(join(folder, `${file}.png`), Buffer.from(data, 'base64'))
      }
      const seen = await cdp(
        page,
        'Runtime.evaluate',
        { expression: MUST_SEE, returnByValue: true },
        state
      )

      /*
       * BEFORE the scroll, like MUST_SEE and for the same reason.
       *
       * This sat after SCROLL_TO_END on the first attempt, which scrolls every
       * scroller to its end: `data-more-below` is correctly gone there, and the
       * check reported four affordances as missing that were working. The
       * question is what somebody sees when the screen arrives, and "more below"
       * is only true before they have gone looking.
       */
      /*
       * AND ASKED AGAIN OVER FRAMES. The mark is set from a ResizeObserver
       * callback, which the browser delivers in its next rendering frame and not
       * when the DOM changes. A reach ends with a tap whose result lands a
       * moment later, and at a load average near 110 this ran before that
       * frame: wallet-xpub-failed at 360x601 failed on 28 November 2026 with
       * its mark working. A scroller is reported only if it is still unmarked
       * after twenty pairs of frames, so a scroller that is never marked still
       * fails, and one marked a frame late, which nobody could see on the
       * panel either, does not.
       */
      let unmarked = []
      for (let attempt = 0; attempt < 20; attempt += 1) {
        unmarked = JSON.parse(
          (
            await cdp(
              page,
              'Runtime.evaluate',
              { expression: INNER_SCROLLERS, returnByValue: true },
              state
            )
          ).result.value
        ).filter((inner) => inner.marked !== true)
        if (unmarked.length === 0) break
        await cdp(
          page,
          'Runtime.evaluate',
          { expression: TWO_FRAMES, awaitPromise: true, returnByValue: true },
          state
        )
      }
      for (const inner of unmarked) {
        const key = `${String(inner.cls)}`
        if (!unmarkedScrollers.has(key)) {
          unmarkedScrollers.set(key, { label, hidden: inner.hidden, why: inner.why })
        }
      }

      /*
       * THE KEYBOARD IS ASKED AGAIN AFTER ONE KEYSTROKE, ALWAYS.
       *
       * It began as the retry for one case: a refusal costs about 50px at the top
       * of the body, on six screens that was enough to push the bottom row of
       * keys under the action bar, and those screens promise the banner goes when
       * typing starts. This is where that promise is tested rather than trusted.
       *
       * IT RUNS UNCONDITIONALLY NOW, because the first measurement is of a state
       * nobody types in. The readout above the keys took its line box from
       * whichever of a 13px placeholder, a 15px value or a row of dots was in it,
       * so every keyboard on the device moved down 3px on the first character.
       *
       * ANY DOWNWARD MOVEMENT AT ALL, rather than only enough to go under the
       * bar. That is the rule the stylesheet states in three places and it is
       * the honest one: a keyboard that drops 3px moves the keys under a finger
       * already on them, and whether the bottom row happens to clear the action
       * bar afterwards is luck rather than design. Measured across every state
       * that carries a keyboard, nothing on the device moves down on a keystroke
       * now, so this is a floor the product already meets rather than an
       * aspiration.
       *
       * UPWARD IS FINE AND USUALLY THE POINT. Eleven states move up by about
       * 54px, which is a refusal being cleared by the first keystroke: those
       * screens promise the banner goes when typing starts, and this is where
       * that promise is kept rather than merely stated.
       *
       * One key: enough to change the value, and the smallest thing a person
       * could do.
       */
      const arrived = JSON.parse(keys.result.value)

      /*
       * THE KEYBOARD IS MEASURED ON ITS TALLEST LAYER, NOT THE ONE IT OPENS ON.
       *
       * 14 columns was chosen so the 26 letters fill two rows with two cells left
       * for Shift, and the 42 symbols fill exactly three, which leaves the wide
       * keys a fourth. So the letter layer is 144px and the symbol layer is 194,
       * and every screen carrying a keyboard needs 50px more headroom than the
       * layer it opens on suggests.
       *
       * Five did not have it, including the unlock gate, which is the first
       * screen anybody touches on a provisioned device: the bottom row of the
       * symbol keys sat 48px under the action bar. A passphrase with a digit in
       * it is the path PassphraseScreen's own strength estimate rewards, so this
       * was not an exotic state. Nothing reported it for as long as the symbol
       * layer has existed, because every measurement here was of the letters.
       *
       * Tapped rather than computed. The layer is a piece of component state and
       * the only honest way to ask how tall it is, is to switch to it.
       */
      let widest = arrived
      /** Faults found by switching layers, which is a state no rule above sees. */
      const layerProblems = []
      if (arrived.keyboard !== null) {
        const flipped = await cdp(
          page,
          'Runtime.evaluate',
          {
            expression: `(() => {
            const key = document.querySelector('[data-testid="pk-symbols"]')
            if (key === null || key.disabled === true) return false
            key.click()
            return true
          })()`,
            returnByValue: true,
          },
          state
        )
        if (flipped.result.value === true) {
          await sleep(220)
          const onSymbols = JSON.parse(
            (
              await cdp(
                page,
                'Runtime.evaluate',
                { expression: KEYBOARD, returnByValue: true },
                state
              )
            ).result.value
          )
          if (onSymbols.keyboard !== null && onSymbols.keyboard > widest.keyboard)
            widest = onSymbols
          /*
           * AND NOTHING IN THE WIDE ROW MOVED, which is a separate hazard from
           * the height and a sharper one.
           *
           * These are the keys somebody reaches for by memory: Space, Back, and
           * the one that reveals what they have typed. Letting them flow with the
           * grid slid every key after Shift two columns between the letter layer
           * and the symbol layer, and on the unlock gate that put Show exactly
           * where Back had been. Tapping ?123 and then reaching for Back by
           * memory would reveal the passphrase on a panel in whatever room the
           * device is in, and nothing would say it had happened.
           *
           * A key present on one layer and absent on the other is fine, and is
           * the deliberate swap that paid for a second page of symbols. A key on
           * both, in two different places, is not.
           */
          for (const [id, where] of Object.entries(arrived.wide ?? {})) {
            const moved = (onSymbols.wide ?? {})[id]
            if (moved === undefined || moved === where) continue
            layerProblems.push({
              kind: 'key-moves-between-layers',
              detail:
                id +
                ' is at ' +
                where +
                ' on the letters and ' +
                moved +
                ' on the symbols. These are reached by memory while somebody is ' +
                'looking at what they type, and one of them reveals it.',
            })
          }
          // Back to letters, so everything measured after this is the state the
          // screen was in rather than one this check put it in.
          await cdp(
            page,
            'Runtime.evaluate',
            {
              expression: `(() => {
              const key = document.querySelector('[data-testid="pk-symbols"]')
              if (key !== null && key.disabled !== true) key.click()
            })()`,
            },
            state
          )
          await sleep(220)
        }
      }

      let afterTyping = null
      if (arrived.keyboard !== null) {
        await cdp(
          page,
          'Runtime.evaluate',
          {
            expression: `(() => {
            const key = document.querySelector('.nr-kb__keys button:not([disabled])')
            if (key !== null) key.click()
          })()`,
          },
          state
        )
        await sleep(220)
        afterTyping = JSON.parse(
          (
            await cdp(
              page,
              'Runtime.evaluate',
              { expression: KEYBOARD, returnByValue: true },
              state
            )
          ).result.value
        )
        // The displaced-by-a-refusal case: the screen said the banner would go,
        // and the state that matters is the one after it has.
        if (arrived.problems.some((p) => p.clearedByTyping === true)) {
          keys = { result: { value: JSON.stringify(afterTyping) } }
        }
      }

      await cdp(page, 'Runtime.evaluate', { expression: SCROLL_TO_END }, state)
      await sleep(150)

      const { result } = await cdp(
        page,
        'Runtime.evaluate',
        { expression: MEASURE, returnByValue: true },
        state
      )
      const measured = JSON.parse(result.value)

      const mustSee = JSON.parse(seen.result.value)
      for (const id of mustSee.drawn) {
        if (!drawn.has(id)) drawn.set(id, label)
      }
      /*
       * The keys were on the panel and then somebody typed a character.
       *
       * Reported separately from `keyboard-below-the-fold` because it is a
       * different defect with a different fix: the screen is not too full, it
       * GREW, and what grew is something above the keys that changed size on a
       * keystroke. Only when the arriving screen was clean, or this would restate
       * a failure already reported against the state it arrived in.
       */
      const grew =
        afterTyping !== null &&
        arrived.problems.length === 0 &&
        afterTyping.keyboard !== null &&
        afterTyping.keyboard > arrived.keyboard
          ? [
              {
                kind: 'keyboard-moved-by-typing',
                detail:
                  'the keys ended at ' +
                  String(arrived.keyboard) +
                  ' when the screen arrived and at ' +
                  String(afterTyping.keyboard) +
                  ' after one character, with the action bar at ' +
                  String(afterTyping.limit) +
                  '. Something above the keyboard grows on a keystroke, which moves ' +
                  'the keys under the finger already on them. Moving up is fine and ' +
                  'is what a cleared refusal does; moving down is this.',
              },
            ]
          : []

      /*
       * The tallest layer, when the layer it opened on was fine.
       *
       * Reported separately because the fix is different: the screen is not too
       * full for the keys it is showing, it is too full for the keys one tap
       * away. Only when the arriving measurement was clean, or this restates a
       * failure already reported against the state the screen arrives in.
       */
      const tallest =
        arrived.problems.length === 0 &&
        widest.keyboard !== null &&
        widest.keyboard > widest.limit + 1
          ? [
              {
                kind: 'keyboard-taller-on-another-layer',
                detail:
                  'the letter keys end at ' +
                  String(arrived.keyboard) +
                  ' and the symbol keys at ' +
                  String(widest.keyboard) +
                  ', with the action bar at ' +
                  String(widest.limit) +
                  '. A passphrase with a digit or a symbol in it is typed on the layer ' +
                  'that does not fit.',
              },
            ]
          : []

      const problems = [
        ...JSON.parse(keys.result.value).problems,
        ...tallest,
        ...layerProblems,
        ...grew,
        ...(scrolled ? [] : mustSee.problems),
        ...measured.problems,
      ]
      if (measured.overflow > 0) below.push({ label, px: measured.overflow })

      if (problems.length > 0) {
        failed += 1
        console.error(`\n${label} does not fit ${viewport.label} (${viewport.names.join(', ')}):`)
        for (const problem of problems) {
          console.error(`    ${problem.kind}: ${problem.detail}`)
        }
      }
    }
  }

  page.close()
  browser.close()
  reap(chrome)
  server.close()

  /*
   * The coverage ledger: which marked statements no state ever drew.
   *
   * Failing rather than reporting, because a marker on a banner nothing
   * renders is worse than no marker. It reads, in the source and in every
   * review, as "this is checked", and the check it names never ran. That is
   * the shape of the bug this whole harness exists for: an assertion that
   * passes because it was never asked.
   *
   * The fix is a gallery state, not a removed marker.
   */
  if (unmarkedScrollers.size > 0) {
    console.error(
      `\ncheck-screen-fit: ${String(unmarkedScrollers.size)} scroller(s) with no affordance:\n`
    )
    for (const [cls, where] of unmarkedScrollers) {
      console.error(
        `    ${cls || '(no class)'}  hides ${String(where.hidden)}px  ${where.why}\n` +
          `        seen in ${where.label}`
      )
    }
    console.error(
      `\n  This panel has no mouse, no scrollbar and no hover, so a region cut off at\n` +
        `  its bottom edge looks exactly like a region that ends there. Add the\n` +
        `  nr-scrolls class AND the useMoreBelow ref: the class alone paints the shadow\n` +
        `  as the scroller's own background, which any opaque child covers, and that is\n` +
        `  measured here rather than assumed. See packages/ui/src/lib/scroll.ts.\n`
    )
    failed += 1
  }

  const marked = markedInSource()
  const uncovered = [...marked.keys()].filter((id) => !drawn.has(id)).sort()
  if (ONLY !== undefined) {
    // A partial run cannot say what no state drew, and must not pass. Exits
    // on its own rather than adding to `failed`, which counts states.
    console.error(
      `\ncheck-screen-fit: --only ${[...ONLY].join(',')} measured part of the gallery; ` +
        `the coverage ledger was not checked, so this is not a pass`
    )
  } else if (uncovered.length > 0) {
    failed += 1
    console.error(
      `\ncheck-screen-fit: ${String(uncovered.length)} of ${String(marked.size)} marked ` +
        `statements were never drawn:\n`
    )
    for (const id of uncovered) {
      console.error(`    ${id}${DIM}  ${[...marked.get(id)].join(', ')}${OFF}`)
    }
    console.error(
      `\n  Each of these is marked data-must-see, which claims it is fully on the\n` +
        `  panel when its screen arrives. No state in tools/screens/gallery.tsx\n` +
        `  renders it, so nothing has ever measured that claim, and a unit test\n` +
        `  cannot: jsdom computes no box model. Add a gallery state that produces\n` +
        `  it, with a reach list if it takes a tap. Do not remove the marker.\n`
    )
  }

  if (failed > 0) {
    console.error(
      `\ncheck-screen-fit: ${String(failed)} of ${String(screens.length * VIEWPORTS.length)} screen states failed ` +
        `across ${VIEWPORTS.map((v) => v.label).join(', ')}.\n\n` +
        `  A state that does not fit: each panel is one fixed screen with no way\n` +
        `  to scroll the document or resize the window, so a control that does not\n` +
        `  fit is a control that does not exist, and a warning under a fixed\n` +
        `  action bar is a warning nobody reads. Move destinations into the body\n` +
        `  rather than adding a button.\n\n` +
        `  A target too small or too close: these are 4 to 7 inch panels operated\n` +
        `  by a finger, with no cursor, no hover and no keyboard. The mis-tap lands on\n` +
        `  whatever is beside it, and on several of these screens what is beside\n` +
        `  it erases a wallet. Give it ${String(MIN_TARGET)}px of box and ${String(MIN_GAP)}px of air.\n\n` +
        `  A must-see statement below the fold: something marked data-must-see is\n` +
        `  not fully on the panel when the screen arrives. That marking means acting\n` +
        `  without having read it loses the money, so scrolling to it is not the\n` +
        `  claim. Shorten it or give it the room, and do not remove the marker to\n` +
        `  make this pass.\n\n` +
        `  Text cut off: a run of words passes the edge of the panel, or of a box\n` +
        `  that clips it, with no ellipsis to say anything is missing, or a line is\n` +
        `  cut above or below, where an ellipsis says nothing. The reader gets part\n` +
        `  of a sentence and no sign there was more.\n\n` +
        `  A scrolling region squeezed: the blocks around an .nr-fill are taller\n` +
        `  than the panel, so the body scrolls as well as the region and the\n` +
        `  region is down to its floor. Move reading matter into the region and\n` +
        `  keep only controls and verdicts outside it.\n\n` +
        `  Text over text: two runs of words are drawn across each other with\n` +
        `  nothing opaque between them, so neither can be read. Usually a box\n` +
        `  that is shorter than what it holds and does not clip it.\n\n` +
        `  A state reported unreachable: the tap list in tools/screens/gallery.tsx\n` +
        `  names a testid that is gone, or one that is disabled in that state.\n` +
        `  Either is a state the harness never reached, so what it measured was\n` +
        `  the screen before it. Fix the list or give the fixture what the\n` +
        `  control needs to be enabled.\n`
    )
    process.exit(1)
  }
  if (ONLY !== undefined) process.exit(1)
  console.log(
    `check-screen-fit: ${String(screens.length)} screen states fit ` +
      `${VIEWPORTS.map((v) => v.label).join(', ')}` +
      (below.length === 0 ? '' : `, ${String(below.length)} with content below the fold`) +
      `, ${String(marked.size)} marked statements all drawn`
  )

  /*
   * The states that scroll, deepest first, printed rather than counted.
   *
   * "Fit" was doing two jobs and only saying one. Everything this harness
   * fails on is a control somebody cannot reach; a screen that scrolls is a
   * screen somebody has to scroll, which is a different and much weaker claim.
   * Reporting the second as the first is how 52 of 68 states came to have
   * content under the fold with a green line above them.
   *
   * Not a failure and not a cap. A transaction with eight outputs does not fit
   * in 480px and should not be made to. What this is for is the next person
   * adding a paragraph to a screen that already ran 300px over.
   */
  if (below.length > 0) {
    const deepest = [...below].sort((a, b) => b.px - a.px).slice(0, 8)
    for (const { label, px } of deepest) {
      console.log(`${DIM}    ${String(px).padStart(4)}px  ${label}${OFF}`)
    }
    if (below.length > deepest.length) {
      console.log(`${DIM}    and ${String(below.length - deepest.length)} more${OFF}`)
    }
  }

  // The verdict is printed and nothing is left to wait for. See tools/lib/reap.mjs.
  finish(0)
}

main().catch((err) => {
  console.error(`check-screen-fit: ${err.message}`)
  process.exit(1)
})
