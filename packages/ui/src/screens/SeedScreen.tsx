import { type ReactElement, type ReactNode, useState } from 'react'
import { Screen } from '../components/Screen.js'
import { Button } from '../components/Button.js'
import { WordKeyboard } from '../components/WordKeyboard.js'
import { Info } from '../components/Info.js'
import { Refusal } from '../components/Refusal.js'
import { IpcCallError } from '../lib/client.js'

/**
 * The seed, shown once.
 *
 * Spec: ui.screens.seed
 *
 * This is the one screen that displays key material, and the exception is
 * narrow by construction rather than by policy: the daemon refuses to reveal a
 * mnemonic once backup is confirmed, and refuses outright for a seed loaded
 * from storage. So this screen can only ever be reached once per wallet.
 *
 * Confirming the backup is IRREVERSIBLE and is styled as a danger action for
 * that reason. It is the last moment the words exist anywhere but on paper.
 *
 * A CHECKBOX IS NOT A BACKUP. This screen used to show the words, ask the user
 * to tick "I have written all 24 words down", and hide them forever. Nothing
 * checked. The failure that allows is total and silent: somebody who mistyped a
 * word, skipped one, or wrote them in the wrong order believes they have a
 * backup, and finds out otherwise at the only moment it matters, when the
 * device is gone.
 *
 * So a few words are asked back, by position, before the words go. The daemon
 * already had `seed.checkWord` for exactly this, written so it compares one
 * word and returns a boolean and the untrusted side never learns a word it did
 * not already have. Nothing called it.
 *
 * WHAT THE CHECK IS AND IS NOT. It catches a backup that was not written down,
 * or written wrongly at the positions asked. It cannot catch a wrong word at a
 * position it did not ask about, and it cannot tell paper from a photograph. It
 * is a check against carelessness, which is what loses most coins, and not
 * against anything adversarial: the person answering is the person who was just
 * shown the words.
 *
 * AND IT HAD NO WAY ON ONCE IT CLOSED. Fifteen wrong words close the one-word
 * check for the session, and confirming the backup is reached only through a
 * check, so the screen stopped there: no menu, no other button, and a power
 * cut discards the seed. The whole paper is the way on (INV-UI-121): every
 * word typed back, one verdict from the daemon for all of them.
 */

export interface SeedScreenProps {
  readonly words: readonly string[]
  readonly fingerprint: string
  /**
   * Check one word the user typed back, by position.
   *
   * Goes to the daemon rather than comparing against `words` here. Comparing in
   * the frontend would work and would check nothing that matters: the words are
   * already on this screen, so a bug that showed the wrong ones would be
   * confirmed against itself. The daemon holds the seed and is the only thing
   * that can say a word is right.
   */
  readonly onCheckWord?: ((index: number, word: string) => Promise<boolean>) | undefined
  /**
   * Which positions to ask about, chosen by the daemon.
   *
   * Not chosen here. Math.random is banned on this device and the frontend has
   * no other source, which is the rule doing its job: the daemon has
   * randomBytes and already holds the words.
   */
  readonly onCheckPositions?: ((count: number) => Promise<readonly number[]>) | undefined
  /**
   * Check every word typed back, in order, as one answer.
   *
   * Offered once the daemon has closed the one-word check. Goes to the daemon
   * for the same reason a single word does, and the answer is one boolean for
   * the whole list: the daemon never says which word differs.
   */
  readonly onCheckPaper?: ((words: readonly string[]) => Promise<boolean>) | undefined
  readonly onConfirm: () => void
  /** Where this screen sits in a journey, when it is part of one. */
  readonly steps?: ReactElement | null
  /** Who this device is and which wallet it has open. See `Identity`. */
  readonly identity?: ReactNode
  readonly banner?: ReactElement | null
}

/**
 * How many words are asked back.
 *
 * Three. Enough that answering them by luck is not a thing that happens, and
 * few enough that somebody who genuinely wrote the words down is not made to
 * re-enter all of them, which is how a check gets skipped by being tedious.
 */
const CHECKED_WORDS = 3

/**
 * The daemon's name for the one refusal the whole paper answers. Its error
 * name crosses the socket as the code, so the wording can change without this
 * screen losing the way on.
 */
const WORD_CHECKS_SPENT = 'WordChecksSpentError'

function spent(err: unknown): boolean {
  return err instanceof IpcCallError && err.code === WORD_CHECKS_SPENT
}

export function SeedScreen(props: SeedScreenProps): ReactElement {
  const {
    words,
    fingerprint,
    onCheckWord,
    onCheckPositions,
    onCheckPaper,
    onConfirm,
    steps,
    identity,
    banner,
  } = props
  const [acknowledged, setAcknowledged] = useState(false)
  const [checking, setChecking] = useState(false)
  const [asked, setAsked] = useState<readonly number[]>([])
  const [at, setAt] = useState(0)
  const [typed, setTyped] = useState<readonly string[]>([])
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)
  // Why the check did not start or a word was not checked. Both had a finally
  // and no catch, so a refusal from the daemon, a wallet that locked or a
  // seed already confirmed, put the button back with nothing said (INV-UI-118).
  const [checkError, setCheckError] = useState<string | null>(null)
  // The one-word check is closed for the session, so the button offers the
  // whole paper instead. It does not reopen: nothing on the daemon resets it.
  const [closed, setClosed] = useState(false)
  const [paper, setPaper] = useState(false)
  const [paperTyped, setPaperTyped] = useState<readonly string[]>([])
  const [paperWrong, setPaperWrong] = useState(false)

  /** Whether this build can check at all. Without it the words are not hidden. */
  const canCheck = onCheckWord !== undefined && onCheckPositions !== undefined
  const offerPaper = closed && onCheckPaper !== undefined

  const begin = async (): Promise<void> => {
    if (onCheckPositions === undefined) return
    setBusy(true)
    setCheckError(null)
    try {
      const positions = await onCheckPositions(CHECKED_WORDS)
      setAsked(positions)
      setAt(0)
      setTyped([])
      setWrong(false)
      setChecking(true)
    } catch (err) {
      // One verdict at a time, the newest. The usual way here is a word that
      // did not match and then this, and both banners together left the
      // reason under the fold on every small panel.
      setWrong(false)
      setPaperWrong(false)
      if (spent(err)) setClosed(true)
      setCheckError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const answer = async (): Promise<void> => {
    const position = asked[at]
    const word = typed[0]
    if (onCheckWord === undefined || position === undefined || word === undefined) return

    setBusy(true)
    setCheckError(null)
    try {
      const correct = await onCheckWord(position, word)
      if (!correct) {
        // Back to the words. Somebody who got one wrong does not have the
        // backup they think they have, and the useful thing is to show them
        // the list again rather than to let them guess at the same prompt.
        setWrong(true)
        setChecking(false)
        setAcknowledged(false)
        return
      }
      setTyped([])
      if (at + 1 >= asked.length) {
        // Every word asked was right. This is the only path to hiding them.
        onConfirm()
        return
      }
      setAt(at + 1)
    } catch (err) {
      // Back to the words with the reason. Every refusal the daemon has for a
      // word (no wallet, checks spent, already confirmed) holds for the next
      // word too, so the keyboard is no use, and above it the reason pushed
      // the keys under the action bar on every small panel.
      setWrong(false)
      setPaperWrong(false)
      if (spent(err)) setClosed(true)
      setCheckError((err as Error).message)
      setChecking(false)
    } finally {
      setBusy(false)
    }
  }

  const comparePaper = async (): Promise<void> => {
    if (onCheckPaper === undefined) return
    setBusy(true)
    try {
      const correct = await onCheckPaper(paperTyped)
      if (correct) {
        // Every word, in order. The other path to hiding them.
        onConfirm()
        return
      }
      // Back to the list, which is what has to be compared with the paper.
      // Cleared, so the next attempt is read off the corrected paper rather
      // than edited from what was typed.
      setPaperTyped([])
      setPaperWrong(true)
      setCheckError(null)
      setPaper(false)
      setAcknowledged(false)
    } catch (err) {
      setPaperWrong(false)
      setCheckError((err as Error).message)
      setPaper(false)
    } finally {
      setBusy(false)
    }
  }

  // --- Typing the whole paper back ------------------------------------------
  if (paper) {
    return (
      <Screen
        title="Your whole paper"
        subtitle={`All ${String(words.length)} words, in order, read off the paper.`}
        banner={banner}
        identity={identity}
        steps={steps}
        testId="seed-paper"
        actions={
          <>
            <Button
              onClick={() => {
                setPaper(false)
              }}
              testId="seed-paper-back"
            >
              Show the words again
            </Button>
            <div className="nr-spacer" />
            <Button
              variant="primary"
              disabled={paperTyped.length !== words.length || busy}
              onClick={() => {
                void comparePaper()
              }}
              testId="seed-paper-submit"
            >
              {busy ? 'Comparing' : 'Compare'}
            </Button>
          </>
        }
      >
        {/* The keyboard alone. A note under it, that the device names no word,
            sat half under the action bar at 800x480; the banner a paper that
            does not match comes back to says it when it matters. */}
        <WordKeyboard
          words={paperTyped}
          onChange={setPaperTyped}
          target={words.length}
          testId="seed-paper-keyboard"
        />
      </Screen>
    )
  }

  // --- Checking a word back -------------------------------------------------
  if (checking) {
    const position = asked[at]
    return (
      <Screen
        title={`Word ${String((position ?? 0) + 1)}`}
        subtitle={`From your paper, not from memory. ${String(at + 1)} of ${String(asked.length)}.`}
        banner={banner}
        identity={identity}
        steps={steps}
        testId="seed-check"
        actions={
          <>
            <Button
              onClick={() => {
                // Back to the words, which are still on the device. Nothing has
                // been confirmed, so nothing is lost by looking again.
                setChecking(false)
              }}
              testId="seed-check-back"
            >
              Show the words again
            </Button>
            <div className="nr-spacer" />
            <Button
              variant="primary"
              disabled={typed[0] === undefined || busy}
              onClick={() => {
                void answer()
              }}
              testId="seed-check-submit"
            >
              {busy ? 'Checking' : 'That is the word'}
            </Button>
          </>
        }
      >
        <Info testId="seed-check-ask">
          Read word {(position ?? 0) + 1} off the paper you just wrote. If you have to remember it
          rather than read it, you do not have a backup yet.
        </Info>

        <WordKeyboard
          words={typed}
          onChange={(next) => {
            // One word at a time: the keyboard collects a list, and this prompt
            // asks for exactly one.
            setTyped(next.slice(-1))
          }}
          target={1}
          testId="seed-check-keyboard"
        />
      </Screen>
    )
  }

  return (
    <Screen
      title="Write these down"
      subtitle={`${String(words.length)} words, in order. They are not shown again.`}
      banner={banner}
      identity={identity}
      steps={steps}
      testId="seed-screen"
      actions={
        <>
          {/* The whole label is the tap target, not just the box. An 18px
              checkbox on a 7 inch touch panel is a control that gets missed,
              and this one gates an irreversible action. */}
          <label className="nr-check">
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => {
                setAcknowledged(e.target.checked)
              }}
              data-testid="seed-ack"
            />
            <span className="nr-hint">I have written all {words.length} words down, in order.</span>
          </label>
          <div className="nr-spacer" />
          {/* Irreversible, so never the primary style and never the default.
              It no longer hides anything by itself: it starts the check, and
              answering every word is what hides them. */}
          <Button
            variant="danger"
            disabled={!acknowledged || busy}
            onClick={() => {
              if (offerPaper) {
                setPaper(true)
                return
              }
              if (!canCheck) {
                // No check available in this build. Confirming anyway would be
                // the old behaviour wearing a new label, so it says so instead.
                return
              }
              void begin()
            }}
            testId="seed-confirm"
          >
            {busy
              ? 'Starting'
              : offerPaper
                ? 'Type the whole paper'
                : canCheck
                  ? 'Check my backup'
                  : 'Cannot check'}
          </Button>
        </>
      }
    >
      {checkError !== null && (
        <Refusal title="Not checked" testId="seed-check-error">
          {checkError}
          {offerPaper && ' Type the whole paper back instead.'}
        </Refusal>
      )}

      {/* Said, not merely returned from. Somebody sent back to this list with
          no explanation would assume they mistyped on the keyboard, look at
          the words for a second, and try again. The point is that their paper
          is wrong, and that is worth a sentence. */}
      {paperWrong && (
        <div className="nr-banner nr-banner--danger" data-testid="seed-paper-failed">
          <strong>Your paper does not match</strong>
          <span>
            At least one word differs from what this device generated, and it will not say which.
            Compare your paper with the list below, word by word, and correct it.
          </span>
        </div>
      )}

      {wrong && (
        <div className="nr-banner nr-banner--danger" data-testid="seed-check-failed">
          <strong>That word did not match</strong>
          <span>
            What is on your paper is not what this device generated, so you do not have a working
            backup yet. Write the list out again from this screen, carefully, and check it against
            the words below before trying again.
          </span>
        </div>
      )}

      <div className="nr-words" data-testid="seed-words">
        {words.map((word, i) => (
          <div key={`${String(i)}-${word}`} className="nr-word">
            <span className="nr-word__index">{i + 1}</span>
            <span className="nr-word__text">{word}</span>
          </div>
        ))}
      </div>

      {/* BOTH ON SCREEN WITH THE WORDS, which they were not.

          Stacked under a grid of twenty four words on a 480px panel, with the
          network banner a test device always carries, "Paper only" was entirely
          below the fold. That is the most consequential sentence in this
          product, on the one screen that displays a seed, and reaching it
          needed a scroll nobody has a reason to make: the words are already
          all visible, so the screen looks finished.

          Side by side they both fit under the grid with room to spare.

          ON A NARROW PANEL THEY LEAD (nr-lead-narrow). At 360 pixels wide the
          grid is eight rows and the two stack, and no order puts all three on
          a 601 pixel panel. The words are scrolled through while writing them
          down; the two sentences have to be read before anyone starts.

          AND THEY LEAD ON ANY PANEL UNDER A VERDICT (nr-lead). A check the
          daemon refused adds a banner above the grid, and on the 800x480 panel
          that put both of these 25 to 31px under the fold, the moment the list
          is about to be written again. A word that did not match adds a longer
          one in the same place. */}
      <div
        className={`nr-split nr-split--even ${wrong || paperWrong || checkError !== null ? 'nr-lead' : 'nr-lead-narrow'}`}
      >
        {/* SHORT ENOUGH TO BE ON THE PANEL, which is the only property that
            matters for a sentence like this one. The longer version ran 29px
            under the fold and was cut mid-word, so the part somebody actually
            read was "do not photograph this screen and do not type the". A
            warning that does not fit is a warning that gets truncated at
            whatever word the panel ends on. data-must-see is what measures it. */}
        <div className="nr-banner nr-banner--caution" data-must-see data-testid="seed-paper-only">
          <strong>Paper only</strong>
          <span>
            Do not photograph these words or type them anywhere. Anyone holding them has your money,
            and this device will not show them again.
          </span>
        </div>

        <div className="nr-card nr-card--tight nr-card--snug" data-must-see>
          <div className="nr-row">
            <span className="nr-label">Fingerprint</span>
            <span className="nr-value nr-mono" data-testid="seed-fingerprint">
              {fingerprint}
            </span>
          </div>
          {/* Two lines, not three. The third ran under the fold, and this is
              the only thing on the device that catches a mistyped passphrase. */}
          <p className="nr-hint">
            Write this down too. A mistyped passphrase silently opens a different, empty wallet, and
            only this catches it.
          </p>
        </div>
      </div>
    </Screen>
  )
}
