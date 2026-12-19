#!/usr/bin/env node
/**
 * Render real device screens into the website's public directory.
 *
 * WHY SCREENSHOTS AND NOT A DESCRIPTION. docs/USING.md tells a reader what each
 * screen is for, and it renders to 21,181 pixels: about twenty-three laptop
 * screens of continuous prose. Somebody deciding whether this project is worth
 * their evening should be able to see the thing in five seconds. Every one of
 * these images is the actual frontend, laid out by a real browser at the panel's
 * real 800x480, from the same gallery `make screen-fit` and `make contrast`
 * measure. Nothing here is a mockup.
 *
 * WHY THIS IS A GENERATOR AND NOT AN IMPORT. CLAUDE.md is explicit: apps/web
 * must never import from packages/, and device behaviour reaches the site as a
 * static artifact. A PNG is the most static artifact there is.
 *
 * The images are committed, because Vercel builds the site without a browser
 * and a build that silently shipped no screenshots would look fine.
 *
 * Run: node tools/gen-device-shots.mjs [--check]
 * Needs: a built gallery (make screens) and Chrome. Set CHROME_PATH to override.
 */

import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { extname, join } from 'node:path'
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
} from './lib/browser.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const GALLERY = join(ROOT, 'tools/screens/dist')
const OUT = join(ROOT, 'apps/web/public/device')
const PORT = await freePort()
// Asked of the OS, never fixed: 9229 is Node's inspector port, and another
// project's dev server holding it stopped make check (device-shots, 11 December).
const DEBUG = await freePort()
const check = process.argv.includes('--check')
/** SHA-256 of MANIFEST.lock: the root the device and the site both print. */
const MANIFEST_ROOT = createHash('sha256')
  .update(readFileSync(join(ROOT, 'MANIFEST.lock')))
  .digest('hex')

/**
 * The screens the site shows, in the order the argument needs them.
 *
 * SEVEN SCREENS, NOT A HUNDRED AND FOUR. The gallery holds every state the
 * checks measure, including a dozen refusals; a landing page that showed all of
 * them would be the wall of prose again in a different medium. These are the
 * ones a stranger needs to understand what the device is: the number it shows
 * before you trust it, where a seed comes from, what it makes you read before
 * signing on an ordinary day and on a bad one, and what checking somebody
 * else's proof looks like. Each is drawn twice, on a portrait panel as well.
 */
/** The reference build's panel, which every shot is drawn on unless it says otherwise. */
const PANEL = { w: 800, h: 480 }

/** The lock screen's hashes and labels, by their text (see LOCK's entry). */
const LOCK_MARKS = [
  ['root-label', '[data-testid="attestation"] > .nr-attest__label', 'text'],
  ['root-hash', '[data-testid="manifest-root-hash"]', 'text'],
  ['verity-label', '[data-testid="verity-attestation"] .nr-attest__label', 'text'],
  ['verity-hash', '[data-testid="verity-root-hash"]', 'text'],
]

/**
 * Measured on the review screen for the front page's callouts: see `marks`
 * below. A mark is a test id, or a name and a selector for a part that has no
 * test id of its own, and then optionally 'text' to measure the characters
 * rather than the box that holds them. Selectors live here rather than as new ids in
 * packages/ui, because an id added for a website picture would move the
 * manifest root a user compares before entering their PIN.
 */
const REVIEW_MARKS = [
  'psbt-blocking',
  'psbt-warnings',
  'psbt-override-note',
  'psbt-refusal',
  'psbt-override',
  'psbt-sign',
]

/** Measured on the ordinary review, for the figure beside the blocked one. */
const CLEAN_MARKS = [
  'psbt-quorum',
  ['psbt-first-output', '[data-testid="psbt-outputs"] tbody tr'],
  'psbt-refusal',
]
const SCREENS = [
  // The two hashes and their labels, measured as text for the front page's
  // detail view (scenes.ts heroDetail): the crop and the mark on the drawn
  // screen both come from these, so they follow the screen when it changes.
  // As text because each sits in a box the panel's full width, which would
  // crop to a strip of empty screen with the characters at one end.
  { name: 'lock-passing', as: 'lock', caption: 'The hash before the PIN', mark: LOCK_MARKS },
  { name: 'dice', as: 'dice', caption: 'A hundred rolls' },
  { name: 'seed', as: 'seed', caption: 'The words, once' },
  // Reached by tapping Review. The state on its own is the paste box the
  // review starts from, which is what this picture was for a month: a site
  // captioning "Read before signing" over a text field.
  {
    name: 'psbt-review',
    as: 'review',
    caption: 'Read before signing',
    reach: ['psbt-review'],
    mark: REVIEW_MARKS,
  },
  /*
   * THE SAME SCREEN ON A 360 BY 640 PANEL, for the front page on a phone. The
   * 800 by 480 picture scaled to a phone's width put the screen's text at
   * about four pixels, so the one figure that shows what the device makes you
   * read could not be read. The device lays itself out for portrait panels
   * (the small builds), and that layout is phone shaped: drawn near its own
   * size, its text is legible. Not a crop of the landscape one, which would be
   * a screen this device never draws.
   */
  {
    name: 'psbt-review',
    as: 'review-portrait',
    caption: 'Read before signing',
    reach: ['psbt-review'],
    panel: { w: 360, h: 640 },
    mark: REVIEW_MARKS,
  },
  /*
   * AN ORDINARY DAY, beside the blocked one. A front page whose only review
   * was a refusal showed what the device stops and never what it shows you
   * when nothing is wrong, which is what a person reads every other time.
   */
  {
    name: 'psbt-clean',
    as: 'review-clean',
    caption: 'An ordinary review',
    reach: ['psbt-review'],
    mark: CLEAN_MARKS,
  },
  {
    name: 'psbt-clean',
    as: 'review-clean-portrait',
    caption: 'An ordinary review',
    reach: ['psbt-review'],
    panel: { w: 360, h: 640 },
    mark: CLEAN_MARKS,
  },
  { name: 'receive', as: 'receive', caption: 'An address to check' },
  { name: 'verify-message', as: 'verify', caption: "Somebody else's proof" },
]

/*
 * EVERY SCREEN ON A PORTRAIT PANEL TOO, for the docs on a phone. The front
 * page's two reviews had portrait twins and the docs' five other screens did
 * not, so on a phone a docs page showed the lock screen's manifest root at
 * about four pixels a character under a caption telling the reader to compare
 * it. Same reason as the review's twin above: the device's own portrait
 * layout, drawn near its size, never a crop of the landscape one.
 */
for (const screen of [...SCREENS]) {
  if (screen.panel !== undefined || SCREENS.some((s) => s.as === `${screen.as}-portrait`)) continue
  SCREENS.push({ ...screen, as: `${screen.as}-portrait`, panel: { w: 360, h: 640 } })
}

/*
 * THE SHARED RESOLVER, and this used to be a fourth copy of the candidate list.
 *
 * check-make-targets has a rule against exactly that, and the rule scanned
 * tools/checks only, so this file sat next to it for the whole of its life
 * without being asked. The rule's own comment explains the cost: the right
 * answer written out several times is how two of them came to be different,
 * and the machine they are wrong on is the one that runs this on Linux.
 */
const chromePath = chromeBinary('gen-device-shots')
if (!existsSync(GALLERY)) {
  console.error('gen-device-shots: no gallery at tools/screens/dist. Run "make screens" first.')
  process.exit(1)
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
}
const server = createServer((req, res) => {
  const path = (req.url ?? '/').split('?')[0] ?? '/'
  let file = join(GALLERY, path)
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(GALLERY, 'index.html')
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
  res.end(readFileSync(file))
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const seq = { id: 0 }
function cdp(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = (seq.id += 1)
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

async function main() {
  await new Promise((r) => server.listen(PORT, r))
  mkdirSync(OUT, { recursive: true })

  const chrome = spawn(
    chromePath,
    [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${String(DEBUG)}`,
      chromeProfile('gen-device-shots'),
      'about:blank',
    ],
    // Piped, not ignored, so the wait below has something to quote when the
    // browser exits instead of starting.
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )

  /*
   * THE SHARED WAIT, and this used to be its own poll loop.
   *
   * It threw "Chrome did not expose a debugging endpoint", which is the symptom
   * and not the reason, and with stdio 'ignore' the reason had already been
   * discarded. That sentence cannot separate a browser still starting from one
   * that died on the spot, and those want opposite responses.
   */
  const wsUrl = await waitForDebugEndpoint(chrome, DEBUG)

  const browser = new WebSocket(wsUrl)
  await new Promise((r) => browser.addEventListener('open', r, { once: true }))
  const { targetId } = await cdp(browser, 'Target.createTarget', { url: 'about:blank' })
  const targets = await (await fetch(`http://127.0.0.1:${String(DEBUG)}/json/list`)).json()
  const page = new WebSocket(targets.find((t) => t.id === targetId).webSocketDebuggerUrl)
  await new Promise((r) => page.addEventListener('open', r, { once: true }))

  /*
   * WHAT THESE IMAGES WERE RENDERED FROM, AND WHERE.
   *
   * THE PROBLEM WITH COMPARING PIXELS. This check exists so the site cannot go
   * on showing a device that has been redesigned since, and it answered that by
   * hashing the PNG. Chrome rasterises through CoreText on macOS and FreeType
   * on Linux, so the same markup in the same font comes out different: all six
   * images failed the first time CI ran this, and none of them was stale.
   *
   * The staleness question does not need the pixels. It needs to know whether
   * the frontend changed after the images were made, and that is a hash of what
   * they were made from: the gallery bundle these screens are rendered out of.
   * That answer is the same on every machine.
   *
   * So the stamp is the gate everywhere, and the pixels are compared as well on
   * the platform that produced them. Where they cannot be compared this says so
   * rather than passing quietly, which is the same three-state rule the image
   * verifiers use: could-not-check is not a pass.
   */
  /*
   * THE BROWSER BUILD IS PART OF THE RASTERISER TOO. The platform alone was
   * enough while every set of images came from a Mac and every check ran on
   * Linux, because the two never matched. Once images are made on Linux, CI
   * matches on platform and compares pixels drawn by whatever Chrome its setup
   * step installed that day against pixels drawn by another build, and a Skia
   * change between them reads as a redesigned device. So the build is recorded
   * and both have to match before the pixels are asked anything.
   */
  const { product } = await cdp(browser, 'Browser.getVersion')
  const bundle = createHash('sha256')
  for (const name of readdirSync(join(GALLERY, 'assets')).sort()) {
    bundle.update(name).update(readFileSync(join(GALLERY, 'assets', name)))
  }
  const stamp = {
    bundle: bundle.digest('hex'),
    // The lock screen shows this root (see SHOT_ROOT in the gallery), so a
    // shot made before the manifest moved shows a root this build does not
    // have, and the site would print the two side by side.
    root: MANIFEST_ROOT,
    platform: `${process.platform}-${process.arch}`,
    browser: String(product),
    screens: SCREENS.map((s) => s.as).join(','),
  }
  const stampFile = join(OUT, 'rendered-from.json')
  const previous = existsSync(stampFile)
    ? JSON.parse(readFileSync(stampFile, 'utf8'))
    : { bundle: '', platform: '', browser: '', screens: '' }
  const comparable = previous.platform === stamp.platform && previous.browser === stamp.browser
  const madeWith = (s) => `${s.platform} with ${s.browser ?? 'an unrecorded browser'}`

  const stale = []
  /*
   * WHERE THE PARTS OF A SCREEN ARE, for the callouts the front page draws on
   * it. Measured from the same render as the picture, in the panel's own CSS
   * pixels, so a balloon cannot go on pointing at where an element used
   * to be after the screen changes: every run that rewrites the image
   * rewrites these.
   */
  const marks = {}
  const marksFile = join(OUT, 'marks.json')
  for (const screen of SCREENS) {
    const panel = screen.panel ?? PANEL
    // The panel's real size, at 2x so the images hold up on a retina display.
    await cdp(page, 'Emulation.setDeviceMetricsOverride', {
      width: panel.w,
      height: panel.h,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await cdp(page, 'Page.navigate', {
      // `as=shot`: the realistic fixture rather than the worst-case header the
      // layout checks measure. See the comment where the gallery reads it.
      url: `http://127.0.0.1:${String(PORT)}/?screen=${screen.name}&as=shot&root=${MANIFEST_ROOT}`,
    })
    await sleep(1200)
    /*
     * AND THIS ONE TOOK THE PICTURE ANYWAY.
     *
     * The three checks each refuse to walk past a step that never landed, and
     * each carries a comment explaining that measuring the screen before a step
     * and calling it the screen after is the failure being avoided. This loop
     * ran out of attempts, fell through, and photographed whatever was on the
     * panel. The published shot is what nullroute.diy shows a stranger as the
     * device, so a wrong one is worse here than in a check: a check that is
     * wrong fails, and a screenshot that is wrong gets committed.
     *
     * Dormant rather than harmless. No entry in SCREENS sets `reach`, so
     * `screen.reach ?? []` has always been empty and the loop has never run.
     * It was a trap set for whoever adds the first screenshot that needs a
     * reach list, which is the same reason the rule about the browser path was
     * written before any harness was getting it wrong on purpose.
     */
    const walk = await walkReach(screen.reach ?? [], async (expression) => {
      const r = await cdp(page, 'Runtime.evaluate', {
        expression,
        returnByValue: true,
        // A `keys:` step types on the on-screen keyboard and has to wait for
        // React between taps, so it resolves rather than returning. Harmless
        // for the rest: CDP returns a non-promise result unchanged.
        awaitPromise: true,
      })
      return r.result.value
    })
    if (!walk.reached) {
      console.error(`\ngen-device-shots: ${screen.name} was never reached, so there is no`)
      console.error(`picture of it to take:\n`)
      console.error(`    ${unreachedBecause(walk)}\n`)
      console.error(
        '  Shooting the screen this stopped on would publish it under the name of\n' +
          '  the one it did not reach.\n'
      )
      reap(chrome)
      server.close()
      finish(1)
    }
    if (screen.mark !== undefined) {
      const measured = await cdp(page, 'Runtime.evaluate', {
        expression: `JSON.stringify(${JSON.stringify(screen.mark)}.map((mark) => {
          const [id, selector, how] = typeof mark === 'string' ? [mark, '[data-testid="' + mark + '"]'] : mark
          const el = document.querySelector(selector)
          if (el === null) return [id, null]
          const range = document.createRange()
          range.selectNodeContents(el)
          const b = how === 'text' ? range.getBoundingClientRect() : el.getBoundingClientRect()
          // Under the fixed action bar counts as off the panel: on it and
          // drawn over is not something a callout can point at.
          const seen = [b.y + 2, b.y + b.height / 2, b.y + b.height - 2].every((y) => {
            const hit = document.elementFromPoint(b.x + b.width / 2, y)
            return hit !== null && el.contains(hit)
          })
          if (!seen) return [id, null]
          return [id, [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 10) / 10)]
        }))`,
        returnByValue: true,
      })
      const boxes = JSON.parse(measured.result.value)
      // Wholly on the panel and not drawn over, or refused: a leader drawn to
      // something off the screen, under another element, or absent from it,
      // points at nothing.
      const off = boxes.filter(
        ([, b]) =>
          b === null || b[0] < 0 || b[1] < 0 || b[0] + b[2] > panel.w || b[1] + b[3] > panel.h
      )
      if (off.length > 0) {
        console.error(`\ngen-device-shots: on ${screen.name}, not wholly on the panel:`)
        for (const [id, b] of off) {
          console.error(`    ${id} ${b === null ? 'absent or drawn over' : b.join(' ')}`)
        }
        console.error('\n  The front page draws a callout to each of these.\n')
        reap(chrome)
        server.close()
        finish(1)
      }
      // The panel with the boxes, so the site draws on the size they were
      // measured on rather than assuming one.
      marks[screen.as] = { panel: [panel.w, panel.h], boxes: Object.fromEntries(boxes) }
    }
    const shot = await cdp(page, 'Page.captureScreenshot', { format: 'png' })
    const bytes = Buffer.from(shot.data, 'base64')
    const file = join(OUT, `${screen.as}.png`)

    if (check) {
      // Compared by content, not by presence. A committed screenshot of a
      // screen that has since been redesigned is a picture of a device that no
      // longer exists, which is worse than no picture.
      //
      // ONLY WHERE THE PIXELS CAN BE COMPARED AT ALL. See `platform` below:
      // Chrome rasterises through CoreText on macOS and FreeType on Linux, so
      // the same font and the same markup produce different bytes, and all six
      // of these differed by every byte that matters when CI first ran this.
      if (!existsSync(file)) {
        stale.push(`${screen.as} (no committed image)`)
      } else if (untracked(file)) {
        stale.push(`${screen.as} (on disk, never committed)`)
      } else if (comparable) {
        const current = readFileSync(file)
        const same =
          createHash('sha256').update(current).digest('hex') ===
          createHash('sha256').update(bytes).digest('hex')
        if (!same) stale.push(screen.as)
      }
    } else {
      writeFileSync(file, bytes)
    }
  }

  page.close()
  browser.close()
  reap(chrome)
  server.close()

  if (!check) {
    writeFileSync(stampFile, `${JSON.stringify(stamp, null, 2)}\n`)
    writeFileSync(marksFile, `${JSON.stringify(marks, null, 2)}\n`)
  } else if (comparable) {
    // Layout, like pixels, follows the rasteriser's font metrics, so the boxes
    // are compared where the pixels are and the bundle hash is the gate
    // everywhere else.
    const committed = existsSync(marksFile) ? readFileSync(marksFile, 'utf8') : ''
    if (committed !== `${JSON.stringify(marks, null, 2)}\n`) stale.push('marks.json')
  }

  if (check) {
    // THE GATE THAT WORKS EVERYWHERE. The bundle these screens are rendered out
    // of, hashed. If it moved and the images did not, the site is showing a
    // device that has been redesigned since, and that is true whatever machine
    // is asking.
    if (previous.root !== stamp.root) {
      console.error(
        'gen-device-shots: the manifest root has moved since these screenshots were made.\n'
      )
      console.error(
        `  the lock screen shows  ${String(previous.root ?? '(no root recorded)').slice(0, 16)}`
      )
      console.error(`  MANIFEST.lock is now   ${stamp.root.slice(0, 16)}`)
      console.error('\n  Regenerate with "make device-shots" after "make manifest".\n')
      finish(1)
    }
    if (previous.bundle !== stamp.bundle || previous.screens !== stamp.screens) {
      console.error(
        'gen-device-shots: the frontend has changed since these screenshots were made.\n'
      )
      console.error(`  rendered from  ${previous.bundle.slice(0, 16) || '(no stamp)'}`)
      console.error(`  built now      ${stamp.bundle.slice(0, 16)}`)
      console.error('\n  Regenerate with "make device-shots" and look at what changed.\n')
      finish(1)
    }

    if (stale.length > 0) {
      console.error(
        `gen-device-shots: ${String(stale.length)} committed screenshot(s) no longer match the ` +
          `frontend: ${stale.join(', ')}\n`
      )
      console.error('  The site would be showing a device that has been redesigned since.')
      console.error('  Regenerate with "make device-shots" and look at what changed.\n')
      process.exit(1)
    }
    console.log(
      comparable
        ? `gen-device-shots: ${String(SCREENS.length)} screenshots match the frontend, pixel for pixel`
        : `gen-device-shots: ${String(SCREENS.length)} screenshots were rendered from this exact ` +
            `frontend. They were made on ${madeWith(previous)} and this is ${madeWith(stamp)}, ` +
            `and different rasterisers draw the same markup differently, so the pixels are not ` +
            `compared here.`
    )
  } else {
    console.log(
      `gen-device-shots: ${String(SCREENS.length)} screens rendered into apps/web/public/device`
    )
  }
  finish(0)
}

/**
 * Whether git has never been told about a file. An image left untracked
 * passes every other test here on the machine that rendered it and is
 * missing from every clone: the phone figure went live that way from a
 * local deploy, and a build from the repository had no picture to show.
 */
function untracked(file) {
  try {
    execFileSync('git', ['ls-files', '--error-unmatch', file], { stdio: 'ignore' })
    return false
  } catch (err) {
    // 1 is "not tracked". Outside a checkout (an unpacked release, status
    // 128) or without git there is nothing to ask, and the other tests stand.
    return err.status === 1
  }
}

main().catch((err) => {
  console.error(`gen-device-shots: ${err.message}`)
  process.exit(1)
})
