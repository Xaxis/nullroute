/**
 * Addresses already derived, kept for the life of an unlocked session.
 *
 * Spec: daemon.psbt (INV-PSBT-30)
 *
 * Reviewing a transaction and then signing it built the same owned index
 * twice, and a quorum's two hundred addresses are six hundred child steps,
 * each a multiplication on the curve. On a desktop that is about a second per
 * call; on a Zero 2 W, several. Every list here is a pure function of what its
 * key names, and all of that is public: an account's extended public key or a
 * quorum's descriptor, the network, the branch and the count. Two wallets
 * cannot share an entry unless they share the key that derives it, and
 * nothing in here can sign.
 *
 * Bounded, oldest out first, and emptied when the session locks or loads a
 * wallet, so a locked device holds no list of a wallet's addresses and one
 * wallet's lists do not outlive it.
 */

/** An address and its index within the branch it was derived on. */
export interface DerivedAddress {
  readonly address: string
  readonly index: number
}

export class DerivedAddresses {
  private readonly lists = new Map<string, readonly DerivedAddress[]>()
  private readonly limit: number

  /** Thirty-two lists: four types and two branches, with room for quorums. */
  constructor(limit = 32) {
    this.limit = limit
  }

  /**
   * The list for `key`, derived by `derive` when it is not already held. A
   * derivation that throws is not kept, so a failure is met again next time
   * rather than remembered as an empty list.
   */
  get(key: string, derive: () => readonly DerivedAddress[]): readonly DerivedAddress[] {
    const held = this.lists.get(key)
    if (held !== undefined) {
      // Most recently used last, so the first key is the one to drop.
      this.lists.delete(key)
      this.lists.set(key, held)
      return held
    }
    const derived = derive()
    this.lists.set(key, derived)
    for (const oldest of this.lists.keys()) {
      if (this.lists.size <= this.limit) break
      this.lists.delete(oldest)
    }
    return derived
  }

  get size(): number {
    return this.lists.size
  }

  clear(): void {
    this.lists.clear()
  }
}
