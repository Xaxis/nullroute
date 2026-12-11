/**
 * Tests for the wallet screen's quorum panel.
 *
 * The fleet problem stated plainly: three identical Raspberry Pis holding one
 * 2-of-3 all show the same wallet name, because they hold the same wallet.
 * Without a cosigner number there is nothing on any screen that tells them
 * apart, and that is how somebody signs with the wrong device or carries the
 * wrong one somewhere.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WalletScreen, type QuorumView } from '../src/screens/WalletScreen.js'

afterEach(cleanup)

function withQuorums(quorums: readonly QuorumView[]) {
  render(
    <WalletScreen
      fingerprint="73c5da0a"
      quorums={quorums}
      onAddresses={vi.fn(async () => Promise.resolve({ addresses: [] }))}
      onDescriptor={vi.fn(async () => Promise.resolve({ descriptor: 'x', checksum: 'y' }))}
      onVerifyAddress={vi.fn(async () => Promise.resolve({ found: false }))}
    />
  )
}

describe('WalletScreen quorum position', () => {
  /**
   * INV-UI-37. The number that tells three identical devices apart.
   *
   * In the SUBTITLE now. It used to be a card at the top of the body, seventy
   * pixels for one line and a button, on the screen named after an address
   * list that then began below the fold. The header is fixed and already on
   * every screen, so the fact rides for free.
   *
   * The sentence explaining why the number exists moved to the Quorums screen
   * and Name this device, which are about that. It was being charged here on
   * every visit to a screen about something else.
   */
  it('says-which-cosigner-of-how-many-this-device-is', () => {
    withQuorums([
      {
        descriptor: 'wsh(sortedmulti(2,...))#aaaaaaaa',
        threshold: 2,
        total: 3,
        ourPosition: 2,
        unreadable: null,
      },
    ])

    const shown = document.querySelector('.nr-screen__subtitle')?.textContent
    expect(shown).toContain('2 of 3')
    expect(shown).toContain('cosigner 2')
  })

  /**
   * A quorum this device cannot place itself in is shown as exactly that. A
   * position it had to guess at would be worse than none: the whole value of
   * the number is that it is derived from the keys.
   */
  it('says-when-it-cannot-place-itself-rather-than-showing-a-number', () => {
    withQuorums([
      {
        descriptor: 'wsh(unreadable)#bbbbbbbb',
        threshold: null,
        total: null,
        ourPosition: null,
        unreadable: 'no key of ours',
      },
    ])

    const shown = document.querySelector('.nr-screen__subtitle')?.textContent
    expect(shown).toContain('cannot read')
    expect(shown).not.toContain('cosigner')
    // And not "in 1 quorums", which is what a count would have said here and
    // which hides that the device does not know whether it holds a key in it.
    expect(shown).not.toContain('1 quorum')
  })

  it('shows-nothing-for-a-single-signature-wallet', () => {
    withQuorums([])
    const shown = document.querySelector('.nr-screen__subtitle')?.textContent
    expect(shown).toContain('Fingerprint')
    expect(shown).not.toContain('cosigner')
    expect(shown).not.toContain('quorum')
  })

  /**
   * Several quorums are counted rather than listed, and the Quorums
   * destination lists them properly with positions. Three positions in a
   * subtitle is a subtitle nobody reads.
   */
  it('counts-them-when-a-device-is-in-more-than-one', () => {
    withQuorums([
      {
        descriptor: 'wsh(sortedmulti(2,...))#aaaaaaaa',
        threshold: 2,
        total: 3,
        ourPosition: 1,
        unreadable: null,
      },
      {
        descriptor: 'wsh(sortedmulti(3,...))#aaaaaaaa',
        threshold: 3,
        total: 5,
        ourPosition: 4,
        unreadable: null,
      },
    ])
    expect(document.querySelector('.nr-screen__subtitle')?.textContent).toContain('in 2 quorums')
  })

  /** And an unreadable one among them is counted separately rather than hidden. */
  it('says-how-many-of-several-quorums-it-cannot-read', () => {
    withQuorums([
      {
        descriptor: 'wsh(sortedmulti(2,...))#aaaaaaaa',
        threshold: 2,
        total: 3,
        ourPosition: 1,
        unreadable: null,
      },
      {
        descriptor: 'wsh(unreadable)#bbbbbbbb',
        threshold: null,
        total: null,
        ourPosition: null,
        unreadable: 'no key of ours',
      },
    ])
    const shown = document.querySelector('.nr-screen__subtitle')?.textContent
    expect(shown).toContain('in 2 quorums')
    expect(shown).toContain('1 unreadable')
  })
})

/**
 * Tests for the xpub export.
 *
 * The descriptor is the export. An xpub is the one that does not carry its own
 * script type, so software that guesses a different one builds a watch-only
 * wallet showing a zero balance for a wallet that has coins in it, and nothing
 * about that looks like an error. It exists because some software still asks
 * for exactly this, and it is placed and worded so nobody reaches for it first.
 */
describe('ui.screens.wallet xpub', () => {
  const XPUB = {
    xpub: 'xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj',
    path: "m/84'/0'/0'",
    masterFingerprint: '73c5da0a',
  }

  function withXpub(onXpub = vi.fn().mockResolvedValue(XPUB)) {
    render(
      <WalletScreen
        fingerprint="73c5da0a"
        onAddresses={vi.fn(async () => Promise.resolve({ addresses: [] }))}
        onDescriptor={vi.fn(async () =>
          Promise.resolve({
            descriptor: "wpkh([73c5da0a/84'/0'/0']xpub.../0/*)#abcdefgh",
            checksum: 'abcdefgh',
          })
        )}
        onXpub={onXpub}
        onVerifyAddress={vi.fn()}
      />
    )
    return onXpub
  }

  /**
   * INV-UI-51. The xpub is behind a disclosure, second to the descriptor, and
   * shown with the origin and with what an xpub cannot say about itself.
   */
  it('shows-the-origin-and-says-what-an-xpub-leaves-out', async () => {
    const onXpub = withXpub()
    fireEvent.click(screen.getByTestId('tab-export'))
    await waitFor(() => {
      expect(screen.getByTestId('descriptor')).toBeTruthy()
    })

    // Nothing is derived until it is asked for.
    expect(onXpub).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('xpub-show'))
    // The origin, in the brackets a descriptor needs around it, because an
    // xpub pasted without one loses the derivation as well as the type.
    await waitFor(() => {
      expect(screen.getByTestId('xpub-origin').textContent).toBe("[73c5da0a/84'/0'/0']")
    })
    expect(onXpub).toHaveBeenCalledWith('p2wpkh')

    const note = screen.getByTestId('xpub-note').textContent
    expect(note).toContain('does not say which kind of address')
    expect(note).toContain('zero balance')
    expect(note).toContain('Give the descriptor instead')
  })

  /**
   * An xpub read under the wrong script type is the whole hazard, so changing
   * the type cannot leave the previous one on screen.
   */
  it('drops-the-xpub-when-the-script-type-changes', async () => {
    withXpub()
    fireEvent.click(screen.getByTestId('tab-export'))
    await waitFor(() => {
      expect(screen.getByTestId('descriptor')).toBeTruthy()
    })

    fireEvent.click(screen.getByTestId('xpub-show'))
    await waitFor(() => {
      expect(screen.getByTestId('xpub')).toBeTruthy()
    })

    fireEvent.click(screen.getByTestId('script-p2tr'))
    expect(screen.queryByTestId('xpub')).toBeNull()
    // Offered again once the new type's descriptor is in, which it now waits
    // for, since the old descriptor goes the moment the chip changes.
    await waitFor(() => {
      expect(screen.getByTestId('xpub-show')).toBeTruthy()
    })
    expect(screen.queryByTestId('xpub')).toBeNull()
  })

  /**
   * INV-UI-120. When a key reaches the chain differs between the types this
   * picker offers, which is the moment a future quantum computer could start
   * on it, so Export says it beside the choice and follows the choice.
   */
  it('says-when-the-chosen-type-puts-each-key-on-chain', () => {
    withXpub()
    // Not on Addresses, where the list has no line to spare on a small panel.
    expect(screen.queryByTestId('script-note')).toBeNull()
    fireEvent.click(screen.getByTestId('tab-export'))
    const note = (): string => screen.getByTestId('script-note').textContent
    expect(note()).toContain('bc1q')
    expect(note()).toContain('when you first spend from it')
    fireEvent.click(screen.getByTestId('script-p2tr'))
    expect(note()).toContain('bc1p')
    expect(note()).toContain('as soon as coins arrive')
    expect(note()).not.toContain('when you first spend')
    fireEvent.click(screen.getByTestId('script-p2pkh'))
    expect(note()).toContain('when you first spend from it')
  })

  it('says-an-export-reveals-every-public-key', async () => {
    withXpub()
    fireEvent.click(screen.getByTestId('tab-export'))
    await waitFor(() => {
      expect(screen.getByTestId('descriptor-note').textContent).toContain('every public key')
    })
    fireEvent.click(screen.getByTestId('xpub-show'))
    await waitFor(() => {
      expect(screen.getByTestId('xpub-note').textContent).toContain('every public key')
    })
  })

  it('is-absent-rather-than-dead-when-there-is-nowhere-to-get-one', async () => {
    render(
      <WalletScreen
        fingerprint="73c5da0a"
        onAddresses={vi.fn(async () => Promise.resolve({ addresses: [] }))}
        onDescriptor={vi.fn(async () =>
          Promise.resolve({ descriptor: 'wpkh(xpub.../0/*)#abcdefgh', checksum: 'abcdefgh' })
        )}
        onVerifyAddress={vi.fn()}
      />
    )
    fireEvent.click(screen.getByTestId('tab-export'))
    await waitFor(() => {
      expect(screen.getByTestId('descriptor')).toBeTruthy()
    })
    expect(screen.queryByTestId('xpub-show')).toBeNull()
  })
})

/**
 * Tests for the destinations tab.
 *
 * These six routes are the only way to reach six features, and until this tab
 * existed they were buttons in the action bar. That bar reached eight buttons
 * one addition at a time and the last two ended up off the right edge of an
 * 800px panel: not clipped, not scrollable, simply absent, on a device with no
 * way to scroll a document or resize a window.
 *
 * Nothing here could see that, and nothing here can: jsdom computes no box
 * model. tools/checks/check-screen-fit.mjs measures the real layout. What these tests
 * hold is the other half, that each route exists at all and that an absent
 * handler leaves no dead control behind.
 */
describe('ui.screens.wallet destinations', () => {
  function mount(over: Partial<React.ComponentProps<typeof WalletScreen>> = {}) {
    const handlers = {
      onMultisig: vi.fn(),
      onProveControl: vi.fn(),
      onBackup: vi.fn(),
      onLabels: vi.fn(),
      onManage: vi.fn(),
      onChildSeed: vi.fn(),
    }
    render(
      <WalletScreen
        fingerprint="73c5da0a"
        onAddresses={vi.fn(async () => Promise.resolve({ addresses: [] }))}
        onDescriptor={vi.fn(async () =>
          Promise.resolve({ descriptor: 'wpkh(xpub.../0/*)#abcdefgh', checksum: 'abcdefgh' })
        )}
        onVerifyAddress={vi.fn()}
        {...handlers}
        {...over}
      />
    )
    return handlers
  }

  /**
   * The action bar carries what acts on THIS screen and nothing else.
   *
   * It used to hold Lock, Sign a transaction, and the address pagination:
   * a session control, a task and a pager at equal weight. Lock and Sign are
   * destinations, so they moved to the navigation rail, which is reachable
   * from every screen rather than from this one.
   */
  it('keeps-the-action-bar-to-what-acts-on-this-screen', () => {
    mount()
    const bar = document.querySelector('.nr-screen__actions')
    const buttons = [...(bar?.querySelectorAll('button') ?? [])].map((b) => b.textContent)
    expect(buttons).toEqual(['Previous', 'Next'])
  })
})

/**
 * Which branch of the path the list is showing.
 *
 * WHAT WAS WRONG. It was one button, in the same pill as the four script
 * types, in the same row, separated from them by a spacer. Four options with
 * one selected, then a fifth pill reading "Receiving", and the obvious reading
 * is that Receiving is a fifth script type that happens to be off.
 *
 * It was ambiguous on its own terms too. The label named the state rather than
 * the action, so a button reading "Change" is either "you are looking at
 * change" or "tap to change something", and aria-pressed was tracking neither
 * of those consistently.
 */
describe('WalletScreen branch picker', () => {
  function open(): { addresses: ReturnType<typeof vi.fn> } {
    const addresses = vi.fn(async () => Promise.resolve({ addresses: [] }))
    render(
      <WalletScreen
        fingerprint="73c5da0a"
        quorums={[]}
        onAddresses={addresses}
        onDescriptor={vi.fn(async () => Promise.resolve({ descriptor: 'x', checksum: 'y' }))}
        onVerifyAddress={vi.fn(async () => Promise.resolve({ found: false }))}
      />
    )
    return { addresses }
  }

  /**
   * INV-UI-94. Two options, one of them on, in a group of their own with their
   * own label. Not a fifth member of the group above.
   */
  it('offers-the-branch-as-its-own-labelled-pair', () => {
    open()

    const picker = screen.getByTestId('branch-picker')
    expect(picker.textContent).toContain('Branch')

    const options = [...picker.querySelectorAll('button')]
    expect(options).toHaveLength(2)
    expect(options.map((o) => o.textContent)).toEqual(['Receiving', 'Change'])

    // And the script types are somewhere else entirely, rather than four of six
    // buttons in one row.
    const scripts = [...screen.getByTestId('script-picker').querySelectorAll('button')]
    expect(scripts).toHaveLength(4)
    expect(scripts.map((s) => s.textContent)).not.toContain('Receiving')
  })

  /** INV-UI-94. Exactly one is on, and it says which branch you are looking at. */
  it('marks-the-branch-you-are-on-rather-than-the-one-you-would-move-to', () => {
    open()

    expect(screen.getByTestId('branch-receiving').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('branch-change').getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(screen.getByTestId('branch-change'))

    expect(screen.getByTestId('branch-change').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('branch-receiving').getAttribute('aria-pressed')).toBe('false')
  })

  /**
   * INV-UI-94. And it actually asks the daemon for the other branch.
   *
   * The control could have been made unambiguous and still been wired to
   * nothing, which is the version of this fix that looks right in a screenshot.
   */
  it('fetches-the-branch-it-says-it-is-showing', async () => {
    const { addresses } = open()
    await waitFor(() => {
      expect(addresses).toHaveBeenCalled()
    })
    // The second argument is `change`.
    expect(addresses.mock.calls.at(-1)?.[1]).toBe(false)

    fireEvent.click(screen.getByTestId('branch-change'))

    await waitFor(() => {
      expect(addresses.mock.calls.at(-1)?.[1]).toBe(true)
    })
  })

  /**
   * INV-UI-94. Changing branch returns to index 0.
   *
   * Carrying the offset across would show change address 40 to somebody who
   * had paged through receiving addresses, under a heading that says nothing
   * about where they are in the list.
   */
  it('returns-to-the-start-of-the-list-when-the-branch-changes', async () => {
    const { addresses } = open()
    await waitFor(() => {
      expect(addresses).toHaveBeenCalled()
    })

    fireEvent.click(screen.getByTestId('addresses-next'))
    await waitFor(() => {
      expect(addresses.mock.calls.at(-1)?.[2]).not.toBe(0)
    })

    fireEvent.click(screen.getByTestId('branch-change'))
    await waitFor(() => {
      expect(addresses.mock.calls.at(-1)?.[2]).toBe(0)
    })
  })
})

/**
 * What is left on screen when a load fails.
 *
 * Neither load had a catch, and neither cleared the previous answer, so a
 * failure after changing a chip left the old answer under the new chip. On the
 * export tab that is a native segwit descriptor and its QR code under a
 * selected Taproot chip: a description of a different wallet, handed over as
 * this one.
 */
describe('WalletScreen after a failed load', () => {
  const SEGWIT = 'wpkh([73c5da0a/84h/0h/0h]xpubAAA/0/*)#wpkhwpkh'

  function open(): void {
    render(
      <WalletScreen
        fingerprint="73c5da0a"
        quorums={[]}
        onAddresses={vi.fn(async (scriptType: string, change: boolean) => {
          if (scriptType === 'p2wpkh' && !change) {
            return Promise.resolve({
              addresses: [{ index: 0, address: 'bc1qreceivezero', path: "m/84'/0'/0'/0/0" }],
            })
          }
          return Promise.reject(new Error('derivation failed'))
        })}
        onDescriptor={vi.fn(async (scriptType: string) =>
          scriptType === 'p2wpkh'
            ? Promise.resolve({ descriptor: SEGWIT, checksum: 'wpkhwpkh' })
            : Promise.reject(new Error('derivation failed'))
        )}
        onVerifyAddress={vi.fn(async () => Promise.resolve({ found: false }))}
      />
    )
  }

  /**
   * INV-UI-105. A descriptor that failed to load for the chosen script type
   * leaves no descriptor and no QR code, and says why.
   */
  it('shows-no-descriptor-for-a-script-type-it-could-not-derive', async () => {
    open()
    fireEvent.click(screen.getByTestId('tab-export'))
    await waitFor(() => {
      expect(screen.getByTestId('descriptor').textContent).toContain('wpkh(')
    })

    fireEvent.click(screen.getByTestId('script-p2tr'))
    await waitFor(() => {
      expect(screen.getByTestId('descriptor-error').textContent).toContain('derivation failed')
    })
    expect(screen.getByTestId('script-p2tr').getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByTestId('descriptor')).toBeNull()
    expect(screen.queryByTestId('descriptor-qr')).toBeNull()
  })

  /**
   * INV-UI-105. The same for the address list: a branch that failed to load
   * shows no rows from the branch before it.
   */
  it('shows-no-addresses-from-the-branch-before-a-failed-one', async () => {
    open()
    await waitFor(() => {
      expect(screen.getByTestId('address-rows').textContent).toContain('bc1qreceivezero')
    })

    fireEvent.click(screen.getByTestId('branch-change'))
    await waitFor(() => {
      expect(screen.getByTestId('addresses-error').textContent).toContain('derivation failed')
    })
    expect(screen.queryByTestId('address-rows')).toBeNull()
    expect(screen.queryByTestId('addresses-path')).toBeNull()
  })
})

/**
 * INV-UI-118. A check the daemon refuses says why. It had no catch, so the
 * button went from "Searching" back to "Is this mine?" with nothing under it,
 * which reads as the device having no answer.
 */
describe('WalletScreen address check', () => {
  it('says-why-an-address-was-not-checked', async () => {
    const verifyAddress = vi
      .fn()
      .mockRejectedValueOnce(new Error('No wallet is loaded.'))
      .mockResolvedValueOnce({ found: false, searchedTo: 100 })
    render(
      <WalletScreen
        fingerprint="73c5da0a"
        quorums={[]}
        onAddresses={vi.fn(async () => Promise.resolve({ addresses: [] }))}
        onDescriptor={vi.fn(async () => Promise.resolve({ descriptor: 'x', checksum: 'y' }))}
        onVerifyAddress={verifyAddress}
      />
    )
    fireEvent.click(screen.getByTestId('tab-verify'))
    fireEvent.change(screen.getByTestId('verify-input'), {
      target: { value: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' },
    })

    fireEvent.click(screen.getByTestId('verify-run'))
    await waitFor(() => {
      expect(screen.getByTestId('verify-error').textContent).toContain('No wallet is loaded.')
    })
    expect(screen.queryByTestId('verify-not-found')).toBeNull()
    expect(screen.getByTestId('verify-run').textContent).toBe('Is this mine?')

    // Asked again and answered, the refusal goes and the verdict is shown.
    fireEvent.click(screen.getByTestId('verify-run'))
    await waitFor(() => {
      expect(screen.getByTestId('verify-not-found')).toBeTruthy()
    })
    expect(screen.queryByTestId('verify-error')).toBeNull()
  })
})
