import { type ReactElement, type ReactNode, useEffect, useState, useEffectEvent } from 'react'
import { Screen } from '../components/Screen.js'
import { Refusal } from '../components/Refusal.js'
import { Working } from '../components/Working.js'
import { Button } from '../components/Button.js'
import { Hash } from '../components/Hash.js'
import { QrDisplay } from '../components/QrDisplay.js'
import { Info } from '../components/Info.js'
import { TextKeyboard } from '../components/TextKeyboard.js'

/**
 * Registering a quorum.
 *
 * Spec: ui.screens.multisig
 *
 * Two jobs, in the order a user does them. Hand this device's key to the
 * coordinator, then agree to the quorum that comes back.
 *
 * The screen is built around the fact that AGREEING IS THE DANGEROUS PART. A
 * descriptor with the user's key quietly swapped out produces a wallet that
 * accepts deposits and can never be spent from, and every screen after that
 * point looks completely normal. The daemon refuses such a descriptor outright,
 * so this screen's job is to make the thing that was verified legible: which
 * position is ours, what the threshold actually is, and every cosigner laid out
 * so it can be read aloud against the rest of the group.
 *
 * Fingerprints are shown and labelled as unverified. They are four bytes chosen
 * by whoever wrote the descriptor, and displaying one next to a key without
 * saying so would invite exactly the trust the daemon refuses to place in it.
 */

export interface CosignerView {
  readonly position: number
  /** The name the user gave this key. Theirs, never verified. */
  readonly name?: string
  /** The full extended key, so a name can be attached to it. */
  readonly fullXpub?: string
  readonly fingerprint: string | undefined
  readonly origin: string | undefined
  readonly xpub: string
  readonly isThisDevice: boolean
}

export interface RegistrationView {
  readonly descriptor: string
  readonly threshold: number
  readonly total: number
  readonly sorted: boolean
  readonly kind: string
  readonly cosigners: readonly CosignerView[]
  readonly ourPosition: number
  readonly warnings: readonly { readonly kind: string; readonly message: string }[]
}

export interface OurKeyView {
  readonly xpub: string
  readonly path: string
  readonly masterFingerprint: string
  readonly keyExpression: string
}

/**
 * The formats the daemon names, as a person would. The subtitle used to print
 * the identifier, so a file from Bitcoin Core was "Read as
 * core-importdescriptors", and no gallery state imported a file to show it.
 */
const FORMAT_NAMES: Readonly<Record<string, string>> = {
  descriptor: 'Descriptors, one per line',
  coldcard: 'Coldcard setup file',
  caravan: 'Caravan wallet configuration',
  'specter-diy': 'Specter DIY addwallet command',
  bsms: 'BSMS file (BIP-129)',
  json: 'JSON with a descriptor',
  'core-importdescriptors': 'Bitcoin Core importdescriptors',
}

/**
 * One claim as one sentence (INV-UI-46). Core writes each claim as a sentence
 * with its full stop, and this screen joined them with another, so a Coldcard
 * file read "Policy line says 2 of 3.. Derivation line says". Its test fed
 * claims without stops and never showed it.
 */
function sentence(claim: string): string {
  const text = claim.trim()
  return /[.!?]$/.test(text) ? text : `${text}.`
}

/** What a coordinator file said about itself, and what it actually carried. */
export interface ImportedFileView {
  readonly format: string
  readonly name: string | null
  /**
   * Lines the file asserted that this device does not check.
   *
   * A coordinator states its policy and derivation in prose. Those lines are a
   * hint about what the writer intended and never evidence: the descriptor
   * alone determines addresses. Shown so a disagreement can be noticed, and
   * used to decide nothing.
   */
  readonly unverifiedClaims: readonly string[]
  /**
   * A BSMS file's first address, present only once the daemon has derived the
   * same one (INV-COORD-7): a file stating another is refused before it gets
   * here. BIP-129 has the signer show it so every signer can confirm the same
   * address with the others.
   */
  readonly firstAddress?: string | null
  /**
   * The file gave a receive and a change descriptor, and the daemon offers
   * them as the one multipath descriptor that expands to exactly those two
   * (INV-COORD-11). Registered apart, change read as a payment out.
   */
  readonly joined?: boolean
  readonly descriptors: readonly {
    readonly descriptor: string
    readonly change: boolean | null
  }[]
}

export interface MultisigScreenProps {
  /**
   * The navigation menu, when leaving this screen is free.
   *
   * The only signal this device gives for that. It replaced a Home button in
   * the same corner meaning the same thing, which is how that corner came to
   * have three states and no rule.
   */
  readonly nav?: ReactNode
  readonly onOurKey: () => Promise<OurKeyView>
  readonly onReview: (descriptor: string) => Promise<RegistrationView>
  /**
   * Agree to the reviewed quorum.
   *
   * The passphrase is present exactly when `storedWallet` is true, because the
   * daemon writes a registration into the sealed wallet only when it is given
   * one, and refuses one it is given with no stored wallet to write to.
   *
   * `persisted` is the daemon's answer to whether it was written, and the only
   * thing the finished panel goes on. This used to return nothing, the panel
   * said the device would recognise the quorum from now on, and the
   * registration was gone at the next lock (INV-UI-104).
   */
  readonly onRegister: (
    descriptor: string,
    passphrase?: string
  ) => Promise<{ readonly persisted: boolean }>
  /**
   * Whether a wallet saved on this device is open, which is the only case in
   * which a registration can be written anywhere.
   *
   * False for a seed that has not been saved, and false by default, so a
   * caller that says nothing gets the screen that promises least.
   */
  readonly storedWallet?: boolean
  /**
   * Read a file a coordinator exported.
   *
   * Optional, so the screen still works where the only route in is a pasted
   * descriptor. Importing decides nothing: it produces descriptors, and each
   * one still goes through the same review as one typed by hand.
   */
  readonly onImportFile?: (contents: string) => Promise<ImportedFileView>
  /**
   * Write the bundle a coordinator needs to watch this wallet.
   *
   * The other half of registration, and the half that is easy to forget: a
   * quorum every device has agreed to is still invisible to the software that
   * builds the transactions.
   */
  readonly onExportBundle?: () => Promise<{ bundle: string }>
  /**
   * Give one of the other keys a name.
   *
   * Optional. Without it the table reads as a list of extended keys, which is
   * what it always was: on the second device of three you are looking at two
   * strings and trying to remember which physical object each one is.
   */
  readonly onNameCosigner?:
    ((xpub: string, name: string) => Promise<{ readonly persisted: boolean }>) | undefined
  /** How many quorums are registered, so the export is offered only when it carries something. */
  readonly registeredCount?: number
  /**
   * Leaves for building a quorum here rather than importing one.
   *
   * Optional, and offered beside the descriptor field rather than instead of
   * it: importing a descriptor a coordinator built is still the common case
   * when the other cosigners are other vendors' hardware.
   */
  readonly onAssemble?: (() => void) | undefined
  /**
   * Text the camera already read, if the user arrived that way.
   *
   * A descriptor is 200 characters and this device has no keyboard, so typing
   * one on a 7 inch panel is not a route anybody takes twice.
   */
  readonly initialText?: string
  /** Leaves for the camera. Absent where there is no camera to reach. */
  readonly onScan?: (() => void) | undefined
  readonly onBack: () => void
  /** Where this screen sits in a journey, when it is part of one. */
  readonly steps?: ReactElement | null
  /** Who this device is and which wallet it has open. See `Identity`. */
  readonly identity?: ReactNode
  readonly banner?: ReactElement | null
}

/** The longest cosigner name, as the input it replaced allowed. */
const NAME_LIMIT = 32

export function MultisigScreen(props: MultisigScreenProps): ReactElement {
  const {
    onOurKey,
    onReview,
    onRegister,
    onImportFile,
    onExportBundle,
    onNameCosigner,
    storedWallet = false,
    registeredCount = 0,
    onAssemble,
    initialText,
    onScan,
    onBack,
    steps,

    identity,
    banner,
    nav,
  } = props

  const [ourKey, setOurKey] = useState<OurKeyView | null>(null)
  const [descriptor, setDescriptor] = useState(initialText ?? '')
  const [review, setReview] = useState<RegistrationView | null>(null)
  /**
   * What the daemon said about the registration, or null before there is one.
   *
   * Not a boolean "registered": the finished panel says whether the quorum
   * outlives the next lock, and that is this value and nothing inferred.
   */
  const [registered, setRegistered] = useState<{ readonly persisted: boolean } | null>(null)
  /** The passphrase panel, reached from the review when a stored wallet is open. */
  const [saving, setSaving] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  /** Whether the last cosigner name was written into the wallet, per the daemon. */
  const [nameKept, setNameKept] = useState<boolean | null>(null)
  /** The cosigner being named, on its own panel, and what has been typed. */
  const [naming, setNaming] = useState<{ readonly position: number; readonly xpub: string } | null>(
    null
  )
  const [name, setName] = useState('')
  /** Names given here since the review loaded, by full key, so the table shows them. */
  const [named, setNamed] = useState<ReadonlyMap<string, string>>(new Map())
  const nameOf = (cosigner: CosignerView): string =>
    (cosigner.fullXpub === undefined ? undefined : named.get(cosigner.fullXpub)) ??
    cosigner.name ??
    ''
  const [imported, setImported] = useState<ImportedFileView | null>(null)
  const [bundle, setBundle] = useState<string | null>(null)
  /** This device's key on its own panel, as a code, to be handed over. */
  const [showingKey, setShowingKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Through an effect event, so the parent drawing again does not re-run this
  // (INV-UI-109).
  const readOurKey = useEffectEvent(onOurKey)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const key = await readOurKey()
        if (!cancelled) setOurKey(key)
      } catch (err) {
        if (!cancelled) setError((err as Error).message)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError((err as Error).message)
      // Cleared on failure, as the rename panel does, so a retry starts from
      // nothing rather than from a passphrase the user has already seen
      // refused.
      setPassphrase('')
    } finally {
      setBusy(false)
    }
  }

  // --- This device's key, to hand over -------------------------------------
  // THE FIRST HALF OF THE EXCHANGE, AND IT COULD NOT BE DONE. INV-UI-113. The
  // card below showed the key as its first and last eight characters, with
  // the fingerprint and path on rows of their own, beside "Give this to the
  // coordinator". Everything else that leaves this device leaves as a code
  // on screen (check-qr-readback lists them), and this did not, so the rest
  // of the xpub could not be read off at all. Every way of forming a quorum
  // starts here: the guide's first
  // step and Build a quorum's "Read it here by camera" both pointed at a code
  // that did not exist. It is the key expression multisig.ourKey writes, in
  // one bare code, which Build a quorum on the other devices reads into a
  // slot and gives receive and change (INV-ASM-4).
  if (showingKey && ourKey !== null) {
    return (
      <Screen
        title="This device's key"
        subtitle="Public: it cannot spend anything."
        banner={banner}
        nav={nav}
        identity={identity}
        steps={steps}
        testId="multisig-key"
        actions={
          <Button
            onClick={() => {
              setShowingKey(false)
            }}
            testId="multisig-key-back"
          >
            Back
          </Button>
        }
      >
        <QrDisplay text={ourKey.keyExpression} fileType="unicode" testId="multisig-key-qr" />

        <div className="nr-card nr-card--tight">
          <div className="nr-row">
            <span className="nr-label">Fingerprint</span>
            <span className="nr-value nr-mono" data-testid="multisig-key-fingerprint">
              {ourKey.masterFingerprint}
            </span>
          </div>
          <div className="nr-row">
            <span className="nr-label">Path</span>
            <span className="nr-value nr-mono">{ourKey.path}</span>
          </div>
        </div>

        <details className="nr-details">
          <summary className="nr-details__summary">Show it as text</summary>
          <div className="nr-field">
            <textarea
              className="nr-input nr-input--area nr-break"
              readOnly
              rows={4}
              value={ourKey.keyExpression}
              data-testid="multisig-key-text"
            />
          </div>
        </details>

        {/* "Public: it cannot spend anything" is true and was the whole of
            it. An account xpub also gives every key this device adds to the
            quorum's addresses, which is what a quantum computer would need,
            so it says so, as the wallet's own exports do (INV-UI-125,
            INV-UI-120). */}
        <Info label="Where it goes" testId="multisig-key-note">
          Scan it on each other device in the quorum, under Multisig, then I have the other keys,
          build it here, or into the coordinator. A misread key fails its own checksum; the
          fingerprint and path in front of it do not, so compare those with the other side. Whoever
          holds it can work out every public key this device puts in the quorum, spent from or not.
        </Info>
      </Screen>
    )
  }

  // --- The bundle a coordinator needs -------------------------------------
  if (bundle !== null) {
    return (
      <Screen
        title="For the coordinator"
        // Was "Public keys and descriptors. Nothing here can spend.", which ran
        // past its column on the 7 inch panel and both portrait ones and ended
        // in an ellipsis. Nothing had measured this panel until the gallery
        // reached it for INV-UI-125.
        subtitle="Public: nothing here can spend."
        banner={banner}
        nav={nav}
        identity={identity}
        steps={steps}
        testId="multisig-bundle"
        actions={
          <Button
            onClick={() => {
              setBundle(null)
            }}
            testId="multisig-bundle-back"
          >
            Back
          </Button>
        }
      >
        <QrDisplay text={bundle} fileType="json" testId="multisig-bundle-qr" />

        <details className="nr-details">
          <summary className="nr-details__summary">Show it as text</summary>
          <div className="nr-field">
            <textarea
              className="nr-input nr-input--area nr-break"
              readOnly
              rows={8}
              value={bundle}
              data-testid="multisig-bundle-text"
            />
          </div>
        </details>

        <Info label="What has to match" testId="multisig-bundle-note">
          Every cosigner has to register the same descriptor, character for character, and the
          coordinator has to import it too. A quorum that every device agreed to is still invisible
          to the software that builds the transactions until this reaches it. Whoever holds it can
          work out every public key in the quorum, spent from or not.
        </Info>
      </Screen>
    )
  }

  // --- What arrived in a coordinator file ----------------------------------
  // The file is read, and nothing in it is believed. Its name and its policy
  // lines are prose written by whoever exported it; the descriptor is the only
  // part that decides an address, and it still goes through the same review as
  // one typed in by hand.
  if (imported !== null) {
    return (
      <Screen
        title="What that file contains"
        // The format is a row below, not part of this line: named in words it
        // no longer fit beside the identity chip on a 360px panel.
        subtitle="Nothing in it is verified yet."
        banner={banner}
        nav={nav}
        identity={identity}
        steps={steps}
        testId="multisig-imported"
        actions={
          <Button
            onClick={() => {
              setImported(null)
              setError(null)
            }}
            testId="multisig-imported-back"
          >
            Back
          </Button>
        }
      >
        <div className="nr-card nr-card--tight">
          <div className="nr-row">
            <span className="nr-label">Read as</span>
            <span className="nr-value" data-testid="multisig-imported-format">
              {FORMAT_NAMES[imported.format] ?? imported.format}
            </span>
          </div>
          {imported.name !== null && (
            <div className="nr-row">
              <span className="nr-label">Called</span>
              <span className="nr-value" data-testid="multisig-imported-name">
                {imported.name}
              </span>
            </div>
          )}
        </div>

        {imported.firstAddress != null && (
          <div className="nr-card nr-card--tight">
            <span className="nr-label">First address, the one this device derives</span>
            <div className="nr-address nr-break" data-testid="multisig-imported-first-address">
              {imported.firstAddress}
            </div>
          </div>
        )}

        {imported.unverifiedClaims.length > 0 && (
          <div className="nr-banner nr-banner--caution" data-testid="multisig-imported-claims">
            <strong>The file also says this, and the device does not check it</strong>
            <span>
              {imported.unverifiedClaims.map(sentence).join(' ')} Only the descriptor decides an
              address. If one of those lines disagrees with what you were told, stop and ask the
              coordinator before registering anything.
            </span>
          </div>
        )}

        <div className="nr-wlist" data-testid="multisig-imported-descriptors">
          {imported.descriptors.map((entry) => (
            <button
              key={entry.descriptor}
              type="button"
              className="nr-choice"
              onClick={() => {
                setDescriptor(entry.descriptor)
                setImported(null)
                void run(async () => {
                  setReview(await onReview(entry.descriptor))
                })
              }}
              data-testid={`multisig-imported-pick-${String(imported.descriptors.indexOf(entry))}`}
            >
              <span className="nr-choice__title">
                {imported.joined === true
                  ? 'Receive and change'
                  : entry.change === null
                    ? 'Descriptor'
                    : entry.change
                      ? 'Change branch'
                      : 'Receive branch'}
              </span>
              <span className="nr-choice__desc nr-mono nr-break">{entry.descriptor}</span>
            </button>
          ))}
        </div>

        <Info testId="multisig-imported-note">
          {imported.joined === true
            ? 'The file gives its receive and change descriptors separately. They are offered ' +
              'as one, which derives the same addresses on each, so registering it covers ' +
              'change too. Choosing it runs the same check as a descriptor typed in by hand. '
            : 'Choosing one checks it the same way a descriptor typed in by hand is checked. '}
          Reading a file registers nothing.
        </Info>

        {error !== null && (
          <Refusal title="Not registered" testId="multisig-error">
            {error}
          </Refusal>
        )}
      </Screen>
    )
  }

  if (registered !== null && review !== null) {
    return (
      <Screen
        title="Quorum registered"
        subtitle={`${String(review.threshold)} of ${String(review.total)}, and this device is one of them.`}
        banner={banner}
        nav={nav}
        identity={identity}
        steps={steps}
        testId="multisig-registered"
        actions={
          <>
            {onExportBundle !== undefined && (
              <Button
                onClick={() =>
                  void run(async () => {
                    setBundle((await onExportBundle()).bundle)
                  })
                }
                testId="multisig-export-after"
              >
                {busy ? 'Writing' : 'For the coordinator'}
              </Button>
            )}
            <div className="nr-spacer" />
            <Button variant="primary" onClick={onBack} testId="multisig-done">
              Done
            </Button>
          </>
        }
      >
        {/* FROM THE DAEMON'S ANSWER, NEVER FROM WHICH PATH GOT HERE.

            This said the device "will now recognise the quorum's change as its
            own" whatever had happened, while the UI never sent the passphrase
            the daemon needs to write anything. Every quorum registered here
            lasted until the next lock, the ten minute idle one included, and
            after it that quorum's change read as a payment to a stranger.
            INV-UI-104. */}
        {registered.persisted === true ? (
          <div className="nr-banner nr-banner--ok" data-testid="multisig-outcome-saved">
            <strong>Saved with this wallet</strong>
            <span>
              It stays registered after the device locks. This device recognises the quorum&rsquo;s
              change as its own and will sign for it.
            </span>
          </div>
        ) : (
          <div className="nr-banner nr-banner--caution" data-testid="multisig-outcome-session">
            <strong>For this session only</strong>
            <span>
              Nothing was saved with a wallet, so this quorum is gone at the next lock. Until then
              this device recognises its change as its own. After it, register the descriptor again.
            </span>
          </div>
        )}
        <div className="nr-card nr-card--tight">
          <p className="nr-hint">
            Every other cosigner has to register the same descriptor, character for character, or
            their addresses will not match yours.
          </p>
        </div>
        <div className="nr-field">
          <span className="nr-field__label">Registered descriptor</span>
          <textarea
            className="nr-input nr-input--area nr-break"
            readOnly
            rows={5}
            value={review.descriptor}
            data-testid="multisig-descriptor-out"
          />
        </div>
      </Screen>
    )
  }

  // --- Naming one cosigner ---------------------------------------------------
  // A PANEL OF ITS OWN, reached by tapping the cosigner's row. The name used to
  // be an input inside the table, and this device has no keyboard but the one
  // it draws: nothing could type into it, so no cosigner could be named on the
  // device at all (check-typeable). The keyboard is 188px of a 287px body, and
  // under the review's cards and table it would have been off the panel. Here
  // it is whole, the way the passphrase panel below has it. INV-UI-81.
  if (naming !== null && review !== null && onNameCosigner !== undefined) {
    const close = (): void => {
      setNaming(null)
      setName('')
      setError(null)
    }
    return (
      <Screen
        title={`Name cosigner ${String(naming.position + 1)}`}
        subtitle="A label for you, not a fact about the key."
        banner={banner}
        nav={nav}
        identity={identity}
        steps={steps}
        testId="multisig-name"
        actions={
          <>
            <Button onClick={close} testId="multisig-name-back">
              Back
            </Button>
            <div className="nr-spacer" />
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const outcome = await onNameCosigner(naming.xpub, name)
                  setNameKept(outcome.persisted === true)
                  setNamed((before) => new Map(before).set(naming.xpub, name.trim()))
                  close()
                })
              }
              testId="multisig-name-save"
            >
              {busy ? 'Saving' : 'Save'}
            </Button>
          </>
        }
      >
        {error !== null && (
          <Refusal title="Not named" testId="multisig-name-error">
            {error}
          </Refusal>
        )}

        {/* The keyboard's readout is the field, as on the passphrase panel. Not
            a secret, so it shows what was typed, and capped at the length the
            input it replaced allowed. */}
        <TextKeyboard
          value={name}
          secret={false}
          placeholder="Name it, for you"
          onChange={(next) => {
            setError(null)
            setName(next.slice(0, NAME_LIMIT))
          }}
          testId="multisig-name-keyboard"
        />

        {/* Not "saved". Whether the name outlives the next lock is the
            daemon's answer, and the line under the table repeats it once
            there is one. INV-UI-104. */}
        <Info testId="multisig-name-why">An empty name clears it.</Info>
      </Screen>
    )
  }

  // --- Saving it with the wallet -------------------------------------------
  // A panel of its own rather than a field on the review, because the keyboard
  // has to be whole on the panel when it arrives (check-screen-fit) and is
  // 188px of a 287px body. On the review it would have pushed the quorum, the
  // thing being agreed to, below the fold of the screen whose job is to make
  // it legible. The review is read first, and this is what agreeing costs.
  if (saving && review !== null) {
    return (
      <Screen
        title="Save this quorum"
        subtitle="Saving it needs the passphrase."
        banner={banner}
        nav={nav}
        identity={identity}
        steps={steps}
        testId="multisig-save"
        actions={
          <>
            <Button
              onClick={() => {
                setSaving(false)
                setPassphrase('')
                setError(null)
              }}
              testId="multisig-save-back"
            >
              Back
            </Button>
            <div className="nr-spacer" />
            <Button
              variant="primary"
              disabled={passphrase.length === 0 || busy}
              onClick={() =>
                void run(async () => {
                  const outcome = await onRegister(review.descriptor, passphrase)
                  setPassphrase('')
                  setRegistered(outcome)
                  setSaving(false)
                })
              }
              testId="multisig-register"
            >
              {busy ? 'Registering' : 'Register'}
            </Button>
          </>
        }
      >
        {/* First, for the reason it is first on the review: a refusal under
            the keys is a refusal nobody sees. A wrong passphrase lands here and
            leaves the user on this panel with nothing registered. */}
        {error !== null && (
          <Refusal title="Not registered" testId="multisig-error">
            {error}
          </Refusal>
        )}

        {/* THE SLOWEST OF THE FOUR. Registering with a passphrase rewrites the
            wallet, which OPENS the envelope and then SEALS it: two Argon2id
            runs back to back. On a Pi that reads as a device that has stopped
            responding unless it says otherwise. */}
        {busy && (
          <Working label="Rewriting the wallet" testId="multisig-working">
            The wallet file is being rewritten with this quorum in it, so leave the device alone
            until it is finished.
          </Working>
        )}

        {/* THE KEYBOARD'S READOUT IS THE FIELD, under a label, the way the
            backup screen asks for its passphrase. A labelled input above the
            keys, as the rename panel has, measured 13px too tall here: this
            panel is inside a journey, and the step counter in the header takes
            room the rename panel still has. The readout shows dots, the same
            value the input would have shown, and nothing else on this device
            can type into an input anyway. */}
        <span className="nr-field__label">Passphrase for this wallet</span>

        {/* Hidden while it works, as on every screen that derives a key:
            nothing can be typed, and keys that look tappable and do nothing
            are the worst thing to show somebody wondering whether the device
            is alive. */}
        {!busy && (
          <TextKeyboard
            value={passphrase}
            secret
            onChange={(next) => {
              // Cleared on the first key, so the state somebody types in has
              // the whole keyboard on the panel (check-screen-fit).
              setError(null)
              setPassphrase(next)
            }}
            testId="multisig-passphrase-keyboard"
          />
        )}

        <Info testId="multisig-save-why">
          The quorum is sealed into the wallet file with this passphrase, so it is still registered
          after the device locks. A wrong passphrase is refused and costs nothing: it does not count
          against the attempts that erase this wallet.
        </Info>
      </Screen>
    )
  }

  /*
   * "your key" rather than "this device's key", which is the same fact in nine
   * fewer characters. At fifty this subtitle needed 300px of a title column
   * that has 288 when the open wallet carries the longest name the daemon will
   * seal, so its last words were cut. The header names the device two inches
   * away, so whose key it is was never in doubt.
   */
  return (
    <Screen
      title="Multisig"
      subtitle="Share your key, then register the quorum."
      banner={banner}
      nav={nav}
      identity={identity}
      steps={steps}
      testId="multisig-screen"
      actions={
        <>
          <Button variant="ghost" onClick={onBack} testId="multisig-cancel">
            Cancel
          </Button>
          <div className="nr-spacer" />
          {review === null ? (
            <Button
              disabled={descriptor.trim().length === 0 || busy}
              onClick={() =>
                void run(async () => {
                  setReview(await onReview(descriptor))
                })
              }
              testId="multisig-review"
            >
              {busy ? 'Checking' : 'Check quorum'}
            </Button>
          ) : storedWallet ? (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                setError(null)
                setSaving(true)
              }}
              testId="multisig-agree"
            >
              Agree to it
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  // No passphrase, because there is no saved wallet to write
                  // to and the daemon refuses one it cannot use.
                  setRegistered(await onRegister(review.descriptor))
                })
              }
              testId="multisig-register"
            >
              {busy ? 'Registering' : 'Register'}
            </Button>
          )}
        </>
      }
    >
      {/* FIRST, because it is the answer to what just happened.

          This sat after the whole input block and landed 14px under the fold,
          which on a screen somebody has just tapped Review on means the screen
          appears not to have responded. Same shape as the signing screen had.
          data-must-see is what noticed, once the gallery had a state whose
          handlers reject. */}
      {error !== null && (
        <Refusal title="Not registered" testId="multisig-error">
          {error}
        </Refusal>
      )}

      {/* Nothing on this panel writes the wallet file any more. Registering
          with a passphrase happens on the panel above, which says so; what is
          left here (checking, reading a file, a session-only registration or
          name) derives no key. This used to say "Rewriting the wallet" for all
          of them, which was true of none. */}
      {busy && (
        <Working label="Working" testId="multisig-working">
          Leave the device alone until it is finished.
        </Working>
      )}

      {/* Said before agreeing rather than only after. With no saved wallet
          open there is nowhere to write a registration, and a user who learns
          that on the finished panel has already decided. INV-UI-104. */}
      {review !== null && !storedWallet && (
        <Info testId="multisig-session-only">
          No saved wallet is open, so a quorum registered now lasts until the device locks.
        </Info>
      )}

      {/* THE KEY YOU HAND OVER AND THE ONE THAT COMES BACK, SIDE BY SIDE.

          Stacked, this screen was 548px of content in a 317px body, and what
          the panel showed was a card and an empty textarea: the three ways to
          get a descriptor in were all below the fold, on a device where typing
          one by hand is not among them. They are two halves of one exchange and
          they belong in one view. */}
      <div className={review === null ? 'nr-split nr-split--even' : ''}>
        {review === null && ourKey !== null && (
          <div className="nr-card nr-card--tight" data-testid="multisig-our-key">
            <div className="nr-row">
              <span className="nr-label">Our key</span>
              <span className="nr-value nr-mono">{ourKey.path}</span>
            </div>
            <div className="nr-row">
              <span className="nr-label">Fingerprint</span>
              <span className="nr-value nr-mono">{ourKey.masterFingerprint}</span>
            </div>
            <Hash value={ourKey.xpub} />
            <p className="nr-hint">
              A public key: it can derive addresses and cannot spend anything.
            </p>
            <Button
              onClick={() => {
                setShowingKey(true)
              }}
              testId="multisig-key-show"
            >
              Show it to hand over
            </Button>
          </div>
        )}

        {review === null && onExportBundle !== undefined && registeredCount > 0 && (
          <Button
            onClick={() =>
              void run(async () => {
                setBundle((await onExportBundle()).bundle)
              })
            }
            testId="multisig-export"
          >
            {busy ? 'Writing' : `For the coordinator (${String(registeredCount)} registered)`}
          </Button>
        )}

        {/* THE WAYS IN, BESIDE THE BOX RATHER THAN UNDER IT.

          Every one of them was below the fold. The screen showed a large empty
          textarea and nothing else, on a device with no keyboard, where typing
          a descriptor by hand is not a thing anybody does: you scan it, or you
          read a coordinator file, or you build it from keys you already hold.
          The box was the only visible affordance and it was the one that does
          not work here.

          Three rows rather than five for the same reason. It is a paste and
          scan target, not something typed into. */}
        {review === null && (
          <div className="nr-field">
            <span className="nr-field__label">Quorum descriptor</span>
            <div className="nr-split__col">
              <textarea
                className="nr-input nr-input--area nr-break"
                rows={3}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                placeholder="wsh(sortedmulti(2,[...]xpub.../<0;1>/*,...))#checksum"
                value={descriptor}
                onChange={(e) => {
                  setDescriptor(e.target.value)
                }}
                data-testid="multisig-input"
              />
              <div className="nr-split__col">
                {onScan !== undefined && (
                  <Button onClick={onScan} testId="multisig-scan">
                    Scan it with the camera
                  </Button>
                )}

                {/* The same field. A coordinator export is usually a wrapper around
              the descriptor above, and pasting either into one box is fewer
              decisions than choosing which box to paste into. */}
                {onAssemble !== undefined && (
                  <Button onClick={onAssemble} testId="multisig-assemble">
                    I have the other keys, build it here
                  </Button>
                )}
                {onImportFile !== undefined && (
                  <Button
                    disabled={descriptor.trim().length === 0 || busy}
                    onClick={() =>
                      void run(async () => {
                        setImported(await onImportFile(descriptor))
                      })
                    }
                    testId="multisig-import"
                  >
                    {busy ? 'Reading' : 'That is a coordinator file, read it'}
                  </Button>
                )}
              </div>
            </div>
            <p className="nr-hint">
              The checksum is required. It is the only thing standing between a mistyped character
              and a valid descriptor for a completely different wallet.
            </p>
          </div>
        )}
      </div>

      {review !== null && (
        <>
          <div className="nr-card nr-card--tight">
            <div className="nr-row">
              <span className="nr-label">Quorum</span>
              <span className="nr-value" data-testid="multisig-quorum">
                {review.threshold} of {review.total} must sign
              </span>
            </div>
            <div className="nr-row">
              <span className="nr-label">Script</span>
              <span className="nr-value nr-mono">
                {review.kind}, {review.sorted ? 'sortedmulti' : 'multi'}
              </span>
            </div>
            <div className="nr-row">
              <span className="nr-label">This device</span>
              <span className="nr-value nr-ok" data-testid="multisig-our-position">
                cosigner {review.ourPosition + 1} of {review.total}
              </span>
            </div>
            <p className="nr-hint">
              Verified by re-deriving this device&rsquo;s key and matching the key itself. A
              descriptor that did not contain it would have been refused.
            </p>
          </div>

          <div className="nr-card">
            <span className="nr-card__label">Cosigners</span>
            <table className="nr-table nr-table--dense" data-testid="multisig-cosigners">
              <thead>
                <tr>
                  <th className="nr-table__index">#</th>
                  <th>Key</th>
                </tr>
              </thead>
              <tbody>
                {review.cosigners.map((cosigner) => (
                  <tr key={cosigner.position}>
                    <td className="nr-mono nr-table__index">{cosigner.position + 1}</td>
                    <td>
                      {/* The user's own name for this key, above the key
                          itself, because on a device holding one of three it
                          is the only part anybody can act on. Marked as theirs
                          rather than presented as a fact: it says nothing
                          about who controls the key. */}
                      {nameOf(cosigner) !== '' && (
                        <div data-testid={`cosigner-name-${String(cosigner.position)}`}>
                          {nameOf(cosigner)}
                          <span className="nr-hint"> your name for it</span>
                        </div>
                      )}
                      <div className="nr-mono nr-break">{cosigner.xpub}</div>
                      <div className="nr-hint">
                        {cosigner.isThisDevice ? (
                          <span className="nr-ok">this device, verified</span>
                        ) : (
                          <>
                            {cosigner.fingerprint ?? 'no fingerprint'}
                            {cosigner.origin === undefined ? '' : ` at ${cosigner.origin}`},
                            unverified
                          </>
                        )}
                      </div>
                      {onNameCosigner !== undefined &&
                        !cosigner.isThisDevice &&
                        cosigner.fullXpub !== undefined && (
                          // THROUGH run(), NOT `void`, on the panel this opens.
                          // Naming a cosigner can reseal the wallet, and a
                          // write that failed must say so rather than leave a
                          // name looking saved. The daemon's answer is kept
                          // and repeated under this table. INV-UI-104.
                          <Button
                            onClick={() => {
                              const full = cosigner.fullXpub
                              if (full === undefined) return
                              setError(null)
                              setName(nameOf(cosigner))
                              setNaming({ position: cosigner.position, xpub: full })
                            }}
                            testId={`cosigner-rename-${String(cosigner.position)}`}
                          >
                            {nameOf(cosigner) === '' ? 'Name it' : 'Rename'}
                          </Button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="nr-hint">
              Read these against what the other cosigners see. Only the entry marked as this device
              has been verified: a fingerprint is four bytes chosen by whoever wrote the descriptor,
              so it is shown and not believed.
            </p>
            {nameKept !== null && (
              <p className="nr-hint" data-testid="multisig-name-outcome">
                {nameKept
                  ? 'That name is saved with this wallet.'
                  : 'That name is not saved with a wallet. It lasts until the device locks.'}
              </p>
            )}
          </div>

          {review.warnings.map((warning) => (
            <div key={warning.kind + warning.message} className="nr-banner nr-banner--caution">
              <strong>Check this</strong>
              <span>{warning.message}</span>
            </div>
          ))}
        </>
      )}
    </Screen>
  )
}
