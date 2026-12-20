/**
 * The device's own screens, rendered at the panel's 800x480 by a real browser
 * from the same gallery the layout and contrast checks measure.
 *
 * `make device-shots` writes them and `make device-shots-check` fails the build
 * when the frontend changes and they do not, so these are the device rather
 * than a picture of one. The lock screen carries this build's manifest root,
 * which gen-device-shots passes in; its dm-verity root is a sample from the
 * gallery's fixtures, and every caption that shows it says so.
 *
 * IN THE PANEL'S OWN BLACK GLASS, NOT A DRAWN CASE. The panel is a flat 7 inch
 * rectangle, and a rendered plastic case would be the one dishonest pixel on a
 * page about not being lied to. The border is the drawing's line colour, so a
 * screen reads as part of the same drawing set as the build.
 */

export interface Screen {
  readonly file: string
  readonly caption: string
  readonly detail: string
  /** The spec ids the screen's behaviour is held to. */
  readonly specs: readonly string[]
}

/**
 * Every spec id a screen names must exist in the verification report, or the
 * build stops. A caption that cites a spec nobody wrote is a citation to
 * nothing, and the reader has no way to tell.
 */
export function checkedScreens(has: (specId: string) => boolean): readonly Screen[] {
  for (const screen of SCREENS) {
    for (const id of screen.specs) {
      if (!has(id)) {
        throw new Error(
          `nullroute.diy: the ${screen.file} screen cites ${id}, which the verification report does not list as implemented.`
        )
      }
    }
  }
  return SCREENS
}

const SCREENS: readonly Screen[] = [
  {
    file: 'lock',
    caption: 'Two hashes, before the passphrase',
    detail:
      'The manifest root of the application, and the dm-verity root the kernel is checking every block of the root filesystem against, read from the live device-mapper table rather than from the card. Compare the first against your own build. The manifest root here is this build’s; the dm-verity root is a sample, because only the image build makes one.',
    specs: ['ui.screens.lock'],
  },
  {
    file: 'dice',
    caption: 'A hundred rolls',
    detail:
      'The entropy counter is arithmetic you can repeat. 100 rolls, not 99: 99 is 255.911 bits and this project does not round in its own favour.',
    specs: ['core.entropy.dice'],
  },
  {
    file: 'seed',
    caption: 'The words, once',
    detail:
      'A standard BIP-39 mnemonic. Any wallet can restore it, which is what makes walking away from this project harmless.',
    specs: ['core.bip39.mnemonic'],
  },
  {
    file: 'review-clean',
    caption: 'An ordinary transaction',
    detail:
      'Every output with its amount, its address in full and whether it leaves the wallet, the change marked as change, and the fee in BTC, sat/vB and percent. Sign stays off until you have scrolled to the end.',
    specs: ['core.psbt.review', 'core.psbt.sign'],
  },
  {
    file: 'review',
    caption: 'A transaction it blocks until you override',
    detail:
      'The fee is 8.4 percent of the spend, so Sign is disabled and the reason sits beside it. An output with no address is flagged rather than guessed at. Signing anyway takes a tick that applies to one signature and is not remembered.',
    specs: ['core.psbt.review', 'core.psbt.sign'],
  },
  {
    file: 'receive',
    caption: 'An address to check',
    detail:
      'Shown with its derivation path and its script type, so you can confirm it on a second device rather than trusting this one.',
    specs: ['core.address.derive'],
  },
  {
    file: 'verify',
    caption: "Somebody else's proof",
    detail:
      'Checking a signature needs no key and works with the wallet locked. Verifying a stranger should not cost the passphrase to your money.',
    specs: ['core.message.bip322'],
  },
]

/**
 * The screen as the device draws it: on a phone, its 360 by 640 portrait
 * layout (gen-device-shots draws every screen on both), because the landscape
 * one at a phone's width put its text at about four pixels. One source is
 * fetched, never both.
 */
function Picture({
  screen,
  className,
  eager = false,
}: {
  screen: Screen
  className: string
  eager?: boolean
}) {
  return (
    <picture>
      <source
        media="(max-width: 639px)"
        srcSet={`/device/${screen.file}-portrait.png`}
        width={720}
        height={1280}
      />
      <img
        src={`/device/${screen.file}.png`}
        alt={screen.caption}
        width={1600}
        height={960}
        {...(eager ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })}
        className={className}
      />
    </picture>
  )
}

/** One screen in its glass, linking to the full-size overlay. */
export function Shot({
  screen,
  eager = false,
  link = true,
}: {
  screen: Screen
  eager?: boolean
  /** False where the picture is already large and an overlay adds nothing. */
  link?: boolean
}) {
  const image = (
    <Picture screen={screen} eager={eager} className="block w-full h-auto rounded-[2px]" />
  )
  return link ? (
    <a href={`#shot-${screen.file}`} className="panel panel--link">
      {image}
    </a>
  ) : (
    <div className="panel">{image}</div>
  )
}

/**
 * The full-size copies a linked `Shot` opens, one per screen, closed by any
 * link back to `closeTo`: the id of whatever holds the thumbnails, so closing
 * returns the reader to where they were. The mechanism is `:target`, described
 * with the styles in globals.css.
 */
export function ShotOverlays({
  screens,
  closeTo,
}: {
  screens: readonly Screen[]
  closeTo: string
}) {
  return (
    <>
      {screens.map((screen) => (
        <div key={screen.file} id={`shot-${screen.file}`} className="shot">
          <a href={`#${closeTo}`} className="shot__backdrop" tabIndex={-1} aria-label="Close" />
          <figure className="shot__panel">
            <Picture screen={screen} className="shot__image" />
            <figcaption className="shot__caption">
              <div className="max-w-2xl">
                <strong>{screen.caption}.</strong> {screen.detail}
              </div>
              <a href={`#${closeTo}`} className="shot__close">
                Close
              </a>
            </figcaption>
          </figure>
        </div>
      ))}
    </>
  )
}
