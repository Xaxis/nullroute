/**
 * Tests for checking the seed backup instead of trusting a checkbox.
 *
 * THE FAILURE THIS PREVENTS is total, silent, and discovered only when it is
 * too late. The screen used to show twenty four words, ask the user to tick "I
 * have written all of them down", and hide them forever. Somebody who mistyped
 * a word, skipped one, or wrote them out of order believed they had a backup,
 * and found out otherwise with the device already gone.
 *
 * The daemon has had `seed.checkWord` the whole time, written so it compares
 * one word and returns a boolean and the untrusted side never learns a word it
 * did not already have. Nothing called it, and the reachability exemption list
 * claimed it was used by a flow that did not exist.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SeedScreen } from '../src/screens/SeedScreen.js'
import { IpcCallError } from '../src/lib/client.js'

afterEach(() => {
  cleanup()
})

const WORDS = [
  'abandon',
  'ability',
  'able',
  'about',
  'above',
  'absent',
  'absorb',
  'abstract',
  'absurd',
  'abuse',
  'access',
  'accident',
]

function open(overrides: Record<string, unknown> = {}) {
  const onConfirm = vi.fn()
  const onCheckWord = vi.fn().mockResolvedValue(true)
  const onCheckPositions = vi.fn().mockResolvedValue([1, 4, 9])

  render(
    <SeedScreen
      words={WORDS}
      fingerprint="73c5da0a"
      onCheckWord={onCheckWord}
      onCheckPositions={onCheckPositions}
      onConfirm={onConfirm}
      {...overrides}
    />
  )
  return { onConfirm, onCheckWord, onCheckPositions }
}

/**
 * Enter a word the way the panel does: a few letters, then the suggestion.
 *
 * The keyboard completes from the BIP-39 list rather than accepting free text,
 * which is why the letter keys are shared and the suggestion is the commit.
 */
function typeWord(word: string): void {
  // Committed when the counter moves. Matching the word in kb-words' text also
  // matches its hints and counter, which contain "begin", "below", "enter",
  // "letter" and "word".
  const count = (): number =>
    Number(/^\s*(\d+)/.exec(screen.getByTestId('kb-count').textContent)?.[1])
  const before = count()
  for (const letter of word) {
    // The keyboard auto-commits as soon as one BIP-39 word is left, so the key
    // for a later letter may already be gone. That is the commit, not a
    // failure, and it is why this stops rather than insisting on every letter.
    const key = screen.queryByTestId(`kb-key-${letter}`)
    if (key === null || key.hasAttribute('disabled')) break
    fireEvent.click(key)
    if (count() === before + 1) return
  }
  // Not unique from the prefix alone: commit through the suggestion strip.
  const suggestion = screen.queryByTestId(`kb-suggest-${word}`)
  if (suggestion !== null) fireEvent.click(suggestion)
}

describe('SeedScreen backup verification', () => {
  /**
   * INV-UI-90. Ticking the box no longer hides anything. It starts a check,
   * and the check is what hides them.
   */
  it('does-not-confirm-on-the-checkbox-alone', async () => {
    const { onConfirm, onCheckPositions } = open()

    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))

    expect(onCheckPositions).toHaveBeenCalledWith(3)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  /**
   * INV-UI-90. Every word asked has to be right, and only then are the words
   * hidden. Confirming after the first correct answer would be a check that
   * asks three questions and grades one.
   */
  it('confirms-only-after-every-asked-word-is-right', async () => {
    const { onConfirm, onCheckWord } = open()

    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))

    for (const [answered, position] of [1, 4, 9].entries()) {
      await waitFor(() => {
        expect(screen.getByTestId('seed-check-ask').textContent).toContain(
          `word ${String(position + 1)} off`
        )
      })
      expect(onConfirm).not.toHaveBeenCalled()
      typeWord(WORDS[position] ?? '')
      fireEvent.click(screen.getByTestId('seed-check-submit'))
      await waitFor(() => {
        expect(onCheckWord).toHaveBeenCalledTimes(answered + 1)
      })
    }

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })
  })

  /**
   * INV-UI-90. A wrong word goes back to the list rather than letting somebody
   * guess at the same prompt. They do not have the backup they think they have,
   * and the useful thing is the words, not another attempt.
   */
  it('sends-a-wrong-answer-back-to-the-words-rather-than-to-another-guess', async () => {
    const { onConfirm } = open({ onCheckWord: vi.fn().mockResolvedValue(false) })

    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))

    typeWord('abandon')
    fireEvent.click(screen.getByTestId('seed-check-submit'))

    await waitFor(() => screen.getByTestId('seed-screen'))
    expect(onConfirm).not.toHaveBeenCalled()
    // And the acknowledgement is cleared, so it cannot be tapped straight
    // through a second time.
    expect(screen.getByTestId<HTMLInputElement>('seed-ack').checked).toBe(false)

    // And it SAYS what happened. Returning silently would read as a mistyped
    // key rather than as a wrong backup, which is the whole finding.
    expect(screen.getByTestId('seed-check-failed').textContent).toContain(
      'you do not have a working backup yet'
    )
  })

  /**
   * INV-UI-90. The words stay reachable during the check. They are still on
   * the device and nothing has been confirmed, so looking again costs nothing
   * and refusing would push somebody to guess.
   */
  it('lets-somebody-look-at-the-words-again-mid-check', async () => {
    open()
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))

    fireEvent.click(screen.getByTestId('seed-check-back'))
    await waitFor(() => screen.getByTestId('seed-words'))
  })

  /**
   * INV-UI-90. A build with no check available must not hide the words on the
   * checkbox alone. That is the old behaviour wearing a new label.
   */
  it('will-not-hide-the-words-when-it-cannot-check-them', () => {
    const { onConfirm } = open({ onCheckWord: undefined, onCheckPositions: undefined })

    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))

    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.getByTestId('seed-confirm').textContent).toContain('Cannot check')
  })

  /**
   * INV-UI-118. A check the daemon refuses says why, whether starting it or
   * answering a word, and nothing is confirmed. Both ended with the button
   * back and nothing on screen. A refused word ends the check on the list,
   * with the warning and the fingerprint leading it.
   */
  it('says-why-the-check-did-not-start-or-a-word-was-not-checked', async () => {
    const started = open({
      onCheckPositions: vi.fn().mockRejectedValue(new Error('No wallet is loaded.')),
    })
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => {
      expect(screen.getByTestId('seed-check-error').textContent).toContain('No wallet is loaded.')
    })
    expect(screen.queryByTestId('seed-check')).toBeNull()
    expect(started.onConfirm).not.toHaveBeenCalled()
    cleanup()

    const answered = open({
      onCheckWord: vi
        .fn()
        .mockRejectedValueOnce(new Error('The session ended.'))
        .mockResolvedValue(true),
    })
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))
    typeWord('ability')
    fireEvent.click(screen.getByTestId('seed-check-submit'))
    await waitFor(() => {
      expect(screen.getByTestId('seed-check-error').textContent).toContain('The session ended.')
    })
    expect(screen.queryByTestId('seed-check')).toBeNull()
    expect(screen.getByTestId('seed-words')).toBeDefined()
    expect(screen.getByTestId('seed-paper-only').parentElement?.classList.contains('nr-lead')).toBe(
      true
    )
    expect(answered.onConfirm).not.toHaveBeenCalled()
    // Asked again and answered, the refusal goes.
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))
    expect(screen.queryByTestId('seed-check-error')).toBeNull()
    cleanup()

    // The usual way to the budget refusal: a word that did not match, then
    // "Check my backup" again. The refusal replaces that banner rather than
    // stacking under it.
    open({
      onCheckWord: vi.fn().mockResolvedValue(false),
      onCheckPositions: vi
        .fn()
        .mockResolvedValueOnce([1, 4, 9])
        .mockRejectedValue(new Error('checking is closed for this session')),
    })
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check'))
    typeWord('ability')
    fireEvent.click(screen.getByTestId('seed-check-submit'))
    await waitFor(() => screen.getByTestId('seed-check-failed'))
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check-error'))
    expect(screen.queryByTestId('seed-check-failed')).toBeNull()
  })
})

/*
 * INV-UI-121. The way on once the one-word check is closed. The daemon names
 * that refusal WordChecksSpentError, and it is the only one the whole paper
 * answers: no wallet, or a backup already confirmed, refuse the paper too.
 */
describe('the whole paper, once single words are spent', () => {
  const SPENT = new IpcCallError({
    code: 'WordChecksSpentError',
    message: 'Too many words did not match, so checking one word at a time is closed.',
  })

  function openSpent(onCheckPaper: ReturnType<typeof vi.fn>) {
    const onCheckPositions = vi.fn().mockRejectedValue(SPENT)
    return { ...open({ onCheckPositions, onCheckPaper }), onCheckPositions }
  }

  async function reachPaper(): Promise<void> {
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check-error'))
    expect(screen.getByTestId('seed-confirm').textContent).toBe('Type the whole paper')
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-paper'))
  }

  it('offers-the-whole-paper-once-word-checks-are-spent', async () => {
    const onCheckPaper = vi.fn().mockResolvedValue(true)
    const { onCheckPositions } = openSpent(onCheckPaper)
    await reachPaper()
    // Started without asking the daemon for positions again, which would
    // only be refused again.
    expect(onCheckPositions).toHaveBeenCalledTimes(1)
    // Back to the words and forward again, without losing the way on.
    fireEvent.click(screen.getByTestId('seed-paper-back'))
    expect(screen.getByTestId('seed-words')).toBeTruthy()
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-paper'))
  })

  it('hides-the-words-only-when-the-whole-paper-matches', async () => {
    const onCheckPaper = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const { onConfirm } = openSpent(onCheckPaper)
    await reachPaper()

    // Not until every word is in.
    for (const word of WORDS.slice(0, -1)) typeWord(word)
    expect(screen.getByTestId('seed-paper-submit')).toHaveProperty('disabled', true)
    typeWord(WORDS.at(-1) ?? '')
    fireEvent.click(screen.getByTestId('seed-paper-submit'))

    // A paper that does not match: back to the list, nothing confirmed, and
    // no word named, because the daemon did not name one.
    await waitFor(() => screen.getByTestId('seed-paper-failed'))
    expect(onCheckPaper).toHaveBeenLastCalledWith(WORDS)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.getByTestId('seed-words')).toBeTruthy()
    expect(screen.queryByTestId('seed-check-error')).toBeNull()

    // Typed again from the corrected paper, from the first word.
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-paper'))
    expect(screen.getByTestId('seed-paper-submit')).toHaveProperty('disabled', true)
    for (const word of WORDS) typeWord(word)
    fireEvent.click(screen.getByTestId('seed-paper-submit'))
    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })
    expect(onCheckPaper).toHaveBeenCalledTimes(2)
  })

  it('offers-the-whole-paper-for-no-other-refusal', async () => {
    const onCheckPaper = vi.fn().mockResolvedValue(true)
    open({
      onCheckPositions: vi
        .fn()
        .mockRejectedValue(
          new IpcCallError({ code: 'SessionError', message: 'No wallet is loaded.' })
        ),
      onCheckPaper,
    })
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check-error'))
    expect(screen.getByTestId('seed-confirm').textContent).toBe('Check my backup')
    expect(screen.getByTestId('seed-check-error').textContent).not.toContain('whole paper')
    cleanup()

    // Nor when this build cannot check a paper at all.
    openSpent(undefined as unknown as ReturnType<typeof vi.fn>)
    fireEvent.click(screen.getByTestId('seed-ack'))
    fireEvent.click(screen.getByTestId('seed-confirm'))
    await waitFor(() => screen.getByTestId('seed-check-error'))
    expect(screen.getByTestId('seed-confirm').textContent).toBe('Check my backup')
  })
})
