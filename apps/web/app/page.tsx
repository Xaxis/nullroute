import Link from 'next/link'
import { Drawing } from '../components/drawing/Drawing'
import { docHref } from '../lib/docbook'
import { HERO_VIEWBOX, PARTS_APART_VIEWBOX, heroFrame, partsApart } from '../lib/drawing/scenes'
import { readFacts } from '../lib/facts'
import { tryItCommands } from '../lib/install'
import { START_HREF } from '../lib/site'
import { readParts } from '../lib/status'

/**
 * The front page: what this is, and the three steps to a device.
 *
 * SHORT ON PURPOSE. It carried nine sheets: the limits, two annotated review
 * screens, the parts, the root and how to recompute it, a datasheet, the
 * profile and the roadmap. Every one of them was true and together they read
 * as a wall, with the way to start buried under the reasons to. Each now has
 * a page in the docs (Before you use it, Specifications, the parts under
 * Install, the profile overview, Status), and this page does one job: get a
 * reader from "what is it" to running it.
 *
 * HONEST ABOUT STATE IN THE FIRST SCREEN, beside the call to action, and the
 * root is quoted whole, because check-site-root holds the built page to the
 * tree it was built from.
 */
export default async function Home() {
  const facts = readFacts()
  const { cost } = readParts()
  const commands = tryItCommands()
  const tryHref = await docHref('docs/INSTALL.md', 'running-it-on-your-computer')
  const partsHref = await docHref('docs/INSTALL.md', 'what-you-need')
  const checkHref = await docHref('docs/VERIFICATION.md', 'the-five-things-you-can-check')

  return (
    <main id="main" className="flex-1" data-page="home">
      <section className="home-hero" aria-labelledby="title">
        <div className="frame home-hero-grid">
          <div>
            <h1 id="title">An air-gapped Bitcoin signer you build from a Raspberry&nbsp;Pi</h1>
            <p className="home-lead">
              Off-the-shelf parts and nothing to solder. The seed comes from dice rolls you can
              recompute with <code className="code">sha256sum</code>, transactions cross by QR code,
              and the image has no network drivers.
            </p>
            <div className="home-cta">
              <Link href={START_HREF} className="btn btn-primary">
                Get started
              </Link>
              <Link href="/docs" className="btn btn-secondary">
                Read the docs
              </Link>
            </div>
            <p className="home-state">
              Pre-release and unaudited, with bring-up on a real Pi next. Keep real money off it for
              now, and read{' '}
              <Link href="/docs/before-you-use-it" className="link">
                Before you use it
              </Link>{' '}
              first.
            </p>
          </div>
          <figure className="home-figure">
            <Drawing prims={heroFrame().prims} viewBox={HERO_VIEWBOX} />
            <figcaption>
              The reference build, a Pi&nbsp;5 behind the official 7 inch display, drawn to
              Raspberry Pi&rsquo;s dimensions in millimetres.
            </figcaption>
          </figure>
        </div>
      </section>

      <section className="home-start" aria-labelledby="start">
        <div className="frame">
          <h2 id="start">Get started</h2>
          <ol className="home-steps">
            <li>
              <span className="home-step-n">1</span>
              <div className="home-step-text">
                <h3>Try it on your computer</h3>
                <p>
                  The device&rsquo;s own screens in a browser window, before you buy a part. Needs
                  Linux or macOS, Node 24 and git.
                </p>
                <Link href={tryHref} className="link">
                  Running it on your computer
                </Link>
              </div>
              {/* Read from docs/INSTALL.md (lib/install.ts), so these are the
                  commands the install chapter gives, not a copy of them. */}
              <pre
                className="terminal home-step-art"
                aria-label="Running nullroute on your computer"
              >
                {commands.map((command) => (
                  <span key={command} className="block">
                    <span className="terminal-p">$ </span>
                    {command}
                  </span>
                ))}
              </pre>
            </li>
            <li>
              <span className="home-step-n">2</span>
              <div className="home-step-text">
                <h3>Build one</h3>
                <p>
                  A Raspberry Pi, a touch display, a USB webcam, a microSD card and dice, roughly{' '}
                  {cost} for the reference build. Take a card image from CI or build your own, flash
                  it, check it, and assemble.
                </p>
                <Link href={partsHref} className="link">
                  What you need
                </Link>
              </div>
              <figure className="home-step-art home-figure">
                <Drawing prims={partsApart()} viewBox={PARTS_APART_VIEWBOX} />
                <figcaption>The reference build from behind, apart.</figcaption>
              </figure>
            </li>
            <li>
              <span className="home-step-n">3</span>
              <div className="home-step-text">
                <h3>Check it</h3>
                <p>
                  One hash covers all of the device&rsquo;s code, and the lock screen shows it
                  before it asks for your passphrase. Compute it from your own checkout and compare.
                  If the two differ, do not type your passphrase.
                </p>
                <p className="home-step-note">
                  The device reports that hash itself, so a match rules out an accident or a crude
                  substitution, not a replaced build.
                </p>
                <Link href={checkHref} className="link">
                  The checks you can run yourself
                </Link>
              </div>
              {/* The root of the newest source when this page was built.
                  Nothing is released, so what has to agree is a checkout and
                  the device built from it. No commit hash: vercel.json pins
                  this page's script hashes and is committed, so a page naming
                  the commit that holds its own policy could never match it. */}
              <div className="home-step-art">
                <pre className="terminal" aria-label="This build's manifest root">
                  <span className="terminal-p">$ </span>sha256sum MANIFEST.lock
                  {'\n'}
                  <span className="terminal-h">{facts.rootHash}</span>
                  {'  MANIFEST.lock'}
                </pre>
                <p className="home-step-caption">
                  The manifest root of the newest source. Nothing has been released yet.
                </p>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </main>
  )
}
