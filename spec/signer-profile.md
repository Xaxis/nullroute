# Air-gapped signer profile

Draft specification, version 0.1, 24 September 2026. Not adopted by anyone,
including by the project that wrote it. It is a proposal for review.

This document says what a device that holds Bitcoin keys offline has to do so
that a user can check, rather than trust, four things: where the seed came
from, what a signature will authorise, which software is asking for the
passphrase, and what hardware the rest of the argument assumes. It names no
board, panel or vendor in a requirement. Where it describes nullroute, it does
so in a conformance column, as one implementation of the profile, and marks
the places nullroute does not meet it.

Every requirement has an identifier and a line saying how it is checked. A
requirement that cannot be checked by a test says so. The vector files named
here are in `spec/vectors/signer-profile/`, pinned by `SHA256SUMS` in that
directory, and `conformance/README.md` says how to run them against any signer.
No expected value in them was produced by nullroute.

## 1. Conventions

### 1.1 Requirement words

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD",
"SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this
document are to be interpreted as described in BCP 14 (RFC 2119, RFC 8174)
when, and only when, they appear in all capitals, as shown here.

### 1.2 Terms

| Term | Meaning in this document |
| --- | --- |
| Signer | The device, and the software on it, that holds a seed and produces signatures. |
| Coordinator | Software on a networked machine that builds transactions and collects signatures. Untrusted by this profile. |
| Review | Everything the signer displays about one transaction before it can sign it. |
| Owned | Re-derived by the signer from its own seed, or from a multisig descriptor the user registered on the signer. Nothing a PSBT asserts makes an input or output owned. |
| Blocking condition | A finding that disables signing until the user gives an explicit, single-use override. |
| Manifest | A text file listing the SHA-256 of every file in the signer's declared source roots. |
| Manifest root | SHA-256 of the manifest file's bytes. |
| Tier | One of the provisioning levels in section 4.3. A lower tier is never described in a higher tier's language. |

### 1.3 Requirement identifiers and check lines

Identifiers take the form `SP-<AREA>-<n>`. Areas: `ENT` entropy, `REV` review,
`SIG` signing, `ATT` software identity, `HW` hardware, `TX` transport, `DEP`
dependencies. `ATT` is the code an earlier draft gave the area when it was
called attestation. It is not one: attestation means a claim a third party can
check through a root of trust, and section 4 asks for a value the software
reports about itself. Review requirements numbered below 20 say what is shown, and
those from 20 say when signing is disabled; the gap leaves room for additions
without renumbering.

Each requirement ends with a **Check** line naming one of:

- a vector file under `spec/vectors/signer-profile/`
- an existing nullroute invariant id and its test, where nullroute already checks it
- a manual procedure, stated in full
- **UNTESTABLE**, with the reason

Each section ends with a table stating whether nullroute's current build meets
each requirement. "Met" means an invariant with a bound test exists in this
repository. It does not mean the requirement has been observed on hardware.

## 2. Entropy

### 2.1 The dice rule

The rule is the one nullroute publishes. Quoted from `docs/ENTROPY.md`, section
"The canonical encoding" (lines 91-96):

> 1. Each roll is recorded as a single ASCII digit in `1`-`6`
>    (bytes `0x31` through `0x36`).
> 2. Rolls are concatenated in the order they were entered, with **no separators,
>    no whitespace, no line breaks, and no trailing newline**.
> 3. The result is exactly `N` bytes for `N` rolls.
> 4. The entropy is `SHA-256` of those bytes, which is exactly 32 bytes.

Quoted from `packages/core/src/entropy/dice.spec.yaml` (`core.entropy.dice`,
algorithm, lines 35-39):

> Each roll is one ASCII digit, 0x31 through 0x36. Rolls are concatenated in
> entry order with no separators and no trailing newline, giving exactly N bytes
> for N rolls. The entropy is SHA-256 of those bytes.
>
>   entropy = SHA-256( ascii(roll_1) || ... || ascii(roll_N) )

The 32 bytes are then BIP-39 entropy with ENT = 256, which BIP-39 turns into a
24-word mnemonic (`bip-0039.mediawiki`: "The allowed size of ENT is 128-256
bits", checksum length `CS = ENT / 32`).

**SP-ENT-1.** A signer that offers dice entry MUST encode each roll as one byte,
the ASCII digit `0x31` to `0x36` for faces one to six, and MUST concatenate the
rolls in entry order with no separator, whitespace, line break or terminator.
Check: vector `dice-to-entropy.json` (positive cases, including the worked
example in 2.5); nullroute INV-DICE-3 (`entropy.dice.test.ts::published-worked-example`).

**SP-ENT-2.** The signer MUST compute the entropy as SHA-256 of exactly those
bytes and MUST use the 32-byte digest, unmodified, as BIP-39 entropy for a
24-word mnemonic. No other value MAY enter the derivation in this mode. Mixing
dice with machine entropy is a different mode and MUST be labelled as one.
Check: vector `dice-to-entropy.json` (digest, mnemonic and BIP-39 seed for each
case); nullroute INV-DICE-4, INV-DICE-7.

**SP-ENT-3.** The signer MUST refuse to derive a seed from fewer than 100 rolls
and MUST accept any count of 100 or more. Check: vector `dice-to-entropy.json`
(a 99-roll case that MUST be refused, a 100-roll and a 150-roll case that MUST
succeed); nullroute INV-DICE-1, INV-UI-7.

**SP-ENT-4.** Input that is not canonical MUST be refused, not normalised. That
includes a trailing newline, any whitespace or separator, and any character
other than `1` to `6` (so `0` and `7` are refused, and a d6 read as 0 to 5 is
not accepted by relabelling). Check: vector `dice-to-entropy.json` (negative
cases); nullroute INV-DICE-2.

**SP-ENT-5.** Any running count of collected entropy MUST be `floor(n * log2(6))`
or lower, so the display never claims more than has been collected. Check:
vector `dice-accounting.json`; nullroute INV-DICE-5.

**SP-ENT-6.** The rolls MUST remain visible, in entry order, before the seed is
derived, so the user can compare them with what was rolled and with what they
will hash by hand. Check: nullroute INV-UI-9; manual: enter 100 rolls, confirm
every roll is shown in order before confirmation.

**SP-ENT-7.** The signer MAY warn about suspicious patterns. It MUST NOT
discard, reorder or alter a roll, and a warning MUST NOT block derivation.
Check: vector `dice-to-entropy.json` (one hundred sixes derive unaltered;
whether a warning appears is not checked); nullroute INV-DICE-6, INV-UI-8.

**SP-ENT-8.** If the signer offers to roll on the user's behalf, it MUST draw
each face uniformly (for example by rejection sampling, not by reduction
modulo 6), MUST hash the result by SP-ENT-1 and SP-ENT-2, and MUST state on
screen how many rolls it chose. Check: nullroute INV-ENTMODE-1 for the
sampling, INV-UI-76 for the on-screen count.

**SP-ENT-9.** A seed from machine entropy alone MUST NOT be produced without an
explicit acknowledgement that the result cannot be checked by the user. Check:
nullroute INV-ENTMODE-2.

**SP-ENT-10.** The implementer MUST publish the rule in this section with at
least one worked example (rolls, digest, mnemonic) and MUST keep its
implementation reproducing that example. Check: vector `dice-to-entropy.json`;
manual: the procedure in 2.5.

**SP-ENT-11.** The signer and its documentation MUST NOT state or imply that it
has assessed whether the dice were fair or whether the rolls were observed.
Check: manual review of on-screen copy and documentation. The underlying
property, that the dice were fair and unobserved, is **UNTESTABLE** by the
signer and is a precondition on the user (section 8).

### 2.2 Why 100 rolls: the arithmetic

A fair six-sided die yields log2(6) bits per roll.

```
log2(6) = ln(6) / ln(2) = 1.791759469228055 / 0.693147180559945
        = 2.584962500721156 bits per roll
```

The count needed for 256 bits:

```
256 / 2.584962500721156 = 99.034318652042...
ceil(99.0343...)        = 100
```

What 99 and 100 rolls give:

```
 99 x 2.584962500721156 = 255.911287571394...   short of 256 by 0.089
100 x 2.584962500721156 = 258.496250072115...   over 256 by 2.496
```

The same result without floating point, since 6^N possible roll strings carry
256 bits only if 6^N is at least 2^256:

```
6^99  < 2^256    (99 rolls: fewer roll strings than 256-bit values)
6^100 > 2^256    (100 rolls: more)
```

These four values were computed for this document (Python `math.log2`, and
exact integer comparison of `6**99`, `6**100` and `2**256`). They agree with
`docs/ENTROPY.md` lines 63-78 and `dice.spec.yaml` lines 44-46.

Hashing does not add entropy. SHA-256 of a 258.496-bit input is a 256-bit
value; the profile treats SHA-256 as a random oracle here, as
`dice.spec.yaml` line 125 does, so the output is taken to carry the full 256
bits and no more.

### 2.3 Bias

The count in 2.2 assumes a fair die. It is not a margin against a biased one,
and the profile does not claim 256 bits for dice it cannot see.

For an attacker guessing the seed, what matters is min-entropy: if the likeliest
face comes up with probability p, each roll gives at most `-log2(p)` bits
against the best guesser. For 100 rolls to reach 256 bits of min-entropy:

```
100 x -log2(p) >= 256
      -log2(p) >= 2.56
             p <= 2^-2.56 = 0.169576
```

A fair die has p = 1/6 = 0.166667. So 100 rolls stay at or above 256 bits only
while the likeliest face is within about 0.3 percentage points of fair.

An example of a die that fails this: one face at p = 0.20, the other five at
0.16 each.

```
min-entropy per roll     -log2(0.20)                 = 2.321928 bits
100 rolls                100 x 2.321928              = 232.19 bits
rolls for 256 bits       256 / 2.321928 = 110.25    -> 111
Shannon entropy per roll -(0.2 log2 0.2 + 5 x 0.16 log2 0.16) = 2.579471 bits
```

Consequences written into the profile:

- SP-ENT-3 requires accepting more than 100 rolls, so a user who doubts their
  dice can roll more under the same rule.
- SP-ENT-7 keeps pattern warnings advisory. nullroute's chi-squared band fires
  on about 1 in 1000 fair sequences by design (`dice.spec.yaml` lines 119-123)
  and its own spec calls the detector "a courtesy, not a security control". No
  test over 100 rolls can certify a die, and SP-ENT-11 forbids implying one did.

### 2.4 Agreement with other projects

No BIP defines a dice-to-seed method (`research/00-current-state.md`, section
4.1, "Dice"). The comparison below is taken from that document's section 4.3,
which quotes each project's source at the revision recorded in
`research/handoff-A.md`.

| Project or document | Encoding hashed | Count for 24 words | Agrees with SP-ENT-1 and SP-ENT-2 | Differs |
| --- | --- | --- | --- | --- |
| Coldcard, dice-only path | SHA-256 over the ASCII digits as keyed (`shared/seed.py:455`, `:481`, `:533`) | `threshold = 99` (`shared/seed.py:448`) | Yes | 99 rolls accepted. Its path that mixes dice with the hardware RNG uses a domain-separated hash (`shared/seed.py:694`) and does not agree |
| SeedSigner 0.8.7 | `hashlib.sha256(roll_data.encode())` over `"1"` to `"6"` | `DICE__NUM_ROLLS__24WORD = 99`, exactly | Yes | Takes exactly 99, so a 100-roll seed cannot be re-entered on it |
| Krux | `"".join(self.rolls)` for d6, then SHA-256 | `D6_24W_MIN_ROLLS = 99`, a minimum | Yes, for d6 | 99 accepted; d20 rolls are hyphen-joined; 12 words by truncating the digest |
| BCR-2020-001 (Blockchain Commons, research proposal) | Bytes `0x01` to `0x06`, SHA-256, then used to seed an HKDF-based generator | Not stated | No | Different bytes and a further derivation step. The paper says "Existing third-party tools do *not* use this proposed system" |

What follows for a user cross-checking on a second device:

- A seed made from 100 or more rolls under this profile can be reproduced on
  Coldcard's dice-only path and on Krux, whose counts are minimums.
- It cannot be reproduced on SeedSigner 0.8.7, which accepts exactly 99.
- A 99-roll seed from any of the three cannot be reproduced on a conforming
  signer, because SP-ENT-3 refuses it.
- The profile defines 24 words only. Coldcard, SeedSigner and Krux also offer
  12 words from 50 rolls; whether a later version of this profile should define
  12-word truncation is an open question (`research/handoff-C.md`).

### 2.5 Hand verification

Worked example, from `docs/ENTROPY.md` lines 131-175. **Do not use this seed.**
It is public.

Rolls: `123456` repeated to 100 digits.

```
1234561234561234561234561234561234561234561234561234561234561234561234561234561234561234561234561234
```

Procedure, for a user checking a signer against their own machine:

1. Write down the rolls the signer shows (SP-ENT-6), in order.
2. On a separate computer, check the length. The count MUST be the number of
   rolls:
   ```console
   $ printf '%s' '<rolls>' | wc -c
   ```
3. Hash the string with `printf`, never `echo`, which appends a newline:
   ```console
   $ printf '%s' '<rolls>' | sha256sum
   ```
   On macOS use `shasum -a 256`. For the example the output is
   `e56403e8522ddeae1b44a1e8148b1ba4d3b4c626ccf20980056eedcc7e0c0f35`.
4. Convert that hex value to a mnemonic with any offline BIP-39 tool, as
   entropy, not as a seed.
5. Compare the 24 words with the words the signer showed. For the example:
   `tornado cactus wheel picture target finish home neither trend picture
   shoulder endless deputy glide open oxygen another ability forum swear side
   alcohol devote random`.
6. If they differ, stop and do not use the signer. Check for a mistyped roll
   first, then the software identity (section 5).

The digest, the 24 words and the BIP-39 seed with an empty passphrase
(`e50a4299...98ab8011`, printed in full in `docs/ENTROPY.md` lines 173-174) were
recomputed for this document: the digest with `shasum -a 256`, the mnemonic and
seed with `@scure/bip39`. All three match what `docs/ENTROPY.md` publishes.

### 2.6 nullroute conformance

| Id | Status | Evidence |
| --- | --- | --- |
| SP-ENT-1 | Met | INV-DICE-2, INV-DICE-3 |
| SP-ENT-2 | Met | INV-DICE-3, INV-DICE-4, INV-DICE-7; Mode B is a separate mode (`docs/ENTROPY.md`, Modes) |
| SP-ENT-3 | Met | INV-DICE-1, INV-UI-7; no upper bound in `packages/core/src/entropy/dice.ts` |
| SP-ENT-4 | Met | INV-DICE-2 |
| SP-ENT-5 | Met | INV-DICE-5 |
| SP-ENT-6 | Met | INV-UI-9 |
| SP-ENT-7 | Met | INV-DICE-6, INV-UI-8 |
| SP-ENT-8 | Met in the headless render; unverified on the panel | INV-ENTMODE-1 for the sampling; INV-UI-76 for the count on screen ("1 of 3 rolls came from the device"), which this row called manual until 23 November |
| SP-ENT-9 | Met | INV-ENTMODE-2 |
| SP-ENT-10 | Met | `docs/ENTROPY.md` worked example, INV-DICE-3 |
| SP-ENT-11 | Manual | `docs/ENTROPY.md`, "What the device does not know" |

## 3. Pre-signing review

### 3.1 Principle

A PSBT is chosen by whoever built it. BIP-174 makes display optional ("The
Signer can additionally compute the addresses and values being sent, and the
transaction fee, optionally showing this data to the user as a confirmation of
intent", `bip-0174.mediawiki` line 421). This profile makes it mandatory, and
it takes every fact on the review from the signer's own computation, never from
a field the PSBT could assert. The requirements are drawn from nullroute's
specs `core.psbt.parse`, `core.psbt.review`, `core.psbt.sign`, `daemon.psbt`
and `ui.screens.lock` in `packages/ui/src/ui.spec.yaml`.

### 3.2 What the review MUST show

**SP-REV-1.** Input that is not a well-formed PSBT MUST be refused before any
review is shown, including empty input, a raw transaction, a descriptor and a
truncated PSBT. Check: vector `review-malformed.json` (BIP-174's own list of
invalid PSBTs, and its two rules on the unsigned transaction repeated on a coin
the signer owns); nullroute INV-PSBT-9.

**SP-REV-2.** Each input's amount MUST come from the UTXO record in the PSBT
(`PSBT_IN_WITNESS_UTXO` or `PSBT_IN_NON_WITNESS_UTXO`). A PSBT missing an
amount for any input MUST be refused, not reviewed with an assumed value.
Check: vector `review-fee-and-amounts.json`; nullroute INV-PSBT-5.

**SP-REV-3.** Unless every signature the signer will produce for the
transaction is a BIP-341 signature without `SIGHASH_ANYONECANPAY`, the signer
MUST, for every input, either confirm the amount from a
`PSBT_IN_NON_WITNESS_UTXO` whose TXID matches the input's prevout, or show the
fee as unverified and treat that as a blocking condition. Where every signature
is a BIP-341 signature without `ANYONECANPAY`, a witness UTXO is enough,
because each of those signatures commits to every input amount and a false
amount makes it invalid. Check: vector `review-input-amounts.json` (segwit v0
inputs with only a witness UTXO; a witness UTXO contradicting its non-witness
UTXO; a non-witness UTXO whose TXID does not match; an all-taproot case that
needs neither); vector `sign-override.json` (signing such an input stays
blocked until a single-use override).

Basis, quoted from the BIPs:

- BIP-174, Signer (`bip-0174.mediawiki` line 415): "The sighash algorithm for
  Segwit specified in BIP 143 is known to have an issue where an attacker could
  trick a user to sending Bitcoin to fees if they are able to convince the user
  to sign a malicious transaction multiple times. This is possible because the
  amounts in `PSBT_IN_WITNESS_UTXO` of other segwit inputs can be modified
  without effecting the signature for a particular input."
- BIP-341 (`bip-0341.mediawiki` line 133): "If the `SIGHASH_ANYONECANPAY` flag
  is not set, the message commits to the amounts of *all* transaction inputs",
  with the stated reason "This eliminates the possibility to lie to offline
  signing devices about the fee of a transaction."

**SP-REV-4.** The fee MUST be computed as the sum of input amounts minus the sum
of output amounts, in integer satoshis, and MUST NOT be read from any field. A
transaction whose outputs exceed its inputs MUST be refused. The fee MUST be
displayed in satoshis; other units MAY be added. Check: vector
`review-fee-and-amounts.json`; nullroute INV-PSBT-4, INV-PSBT-8, and
`psbt-screen.test.tsx::shows-the-fee-in-several-units` under INV-UI-12.

**SP-REV-5.** Every output MUST be displayed with its full address, or with its
script where it has no address form, and its exact amount. An address MAY wrap
across lines and MUST NOT be elided. Check: vector `review-outputs.json` (62
character, legacy and future witness version addresses, OP_RETURN outputs with
and without an amount, a bare public key); nullroute INV-PSBT-8, INV-PSBT-11,
INV-PSBT-22, INV-UI-108; manual: review a transaction paying a 62-character
address (SP-HW-2) and confirm every character is on screen.

**SP-REV-6.** An output MUST be labelled change only when the signer re-derives
its script from its own seed, or from a multisig descriptor registered on the
signer, at a path it then displays beside the output. No PSBT field, including
`PSBT_OUT_BIP32_DERIVATION`, `PSBT_OUT_TAP_BIP32_DERIVATION`, output position
or amount, MAY contribute to that label. An output beyond the signer's search
bound MUST be shown as a payment, and the bound MUST be documented. Check:
vector `review-change.json` (attacker's address in the change position with a
matching derivation hint; change past the search bound); nullroute INV-PSBT-2,
INV-PSBT-12, INV-PSBT-16, INV-UI-12.

**SP-REV-7.** An output the PSBT claims is the wallet's and which does not
re-derive MUST be presented as money leaving the wallet, and SHOULD say that the
transaction claimed it. A signer MAY instead refuse the transaction outright,
since a claim that does not re-derive is evidence the PSBT was tampered with.
Check: vector `review-change.json`; nullroute INV-UI-12
(`says-when-the-transaction-claimed-an-output-was-ours`).

**SP-REV-8.** The sighash type of the signatures to be produced MUST be displayed
in terms of what the signature does not commit to, not only as a number. Check:
vector `review-sighash.json`; nullroute INV-PSBT-6.

**SP-REV-9.** A non-zero `nLockTime` that consensus enforces MUST be displayed
as the block height or date before which the transaction cannot confirm.
Consensus enforces it only when at least one input's `nSequence` is not
0xffffffff (Bitcoin Core, `IsFinalTx`). When every input's is, the locktime is
ignored, and the signer MUST NOT display it as a time before which the
transaction cannot confirm. Whether the transaction signals replaceability
(BIP-125) MUST be displayed. Check: vector `review-timelocks.json`; nullroute
INV-PSBT-7, INV-PSBT-20.

**SP-REV-10.** When the wallet is not on mainnet, the network MUST be named on
screen throughout. Check: nullroute INV-UI-3.

**SP-REV-11.** Key-value pairs the signer does not model MUST be preserved in
the signed PSBT (BIP-174, Signer: "The Signer must only add data to a PSBT",
line 417) and SHOULD be reported as present. Their presence MUST NOT by itself
block signing. Check: vector `review-unknown-fields.json`; nullroute
INV-PSBT-15.

**SP-REV-12.** Where the signer holds one key of a quorum, the review SHOULD
state how many signatures the transaction needs, how many it has, and whether
this signature completes it, and MUST treat a threshold it cannot read as
unmet. Check: nullroute INV-QUORUM-4, INV-QUORUM-8, INV-UI-37, INV-UI-63.

**SP-REV-13.** A fee that is high against the amount leaving the wallet, or a
high fee rate, SHOULD produce a warning. This profile does not make a high fee
a blocking condition. Check: vector `review-fee-and-amounts.json`; nullroute
`review.ts` (`high-fee`, `high-fee-rate`, non-blocking, defaults 5 percent and
500 sat/vB).

**SP-REV-14.** A payment to one of the wallet's own receive addresses SHOULD be
shown as a payment rather than as change. Check: vector `review-change.json`
(a payment to the signer's own receive address); nullroute INV-PSBT-13.

**SP-REV-15.** A relative lock (BIP-68) that consensus enforces MUST be
displayed for each input that sets one, in blocks or in time, as a delay
counted from the confirmation of the coin that input spends. Consensus enforces
one only in a transaction of version 2 or above, on an input whose `nSequence`
has bit 31 clear: bit 22 then selects units of 512 seconds over blocks, and the
low 16 bits are the count (`bip-0068.mediawiki` lines 26 to 40; Bitcoin Core,
`CalculateSequenceLocks`). A sequence with bit 31 set, which includes BIP-125's
0xfffffffd and both final values, any sequence in a version 1 transaction, and
a count of zero set no delay, and the signer MUST NOT display them as one. The
signer cannot see how old a coin is, so it MUST display a lock whether or not
the coin is already old enough to meet it. Check: vector
`review-relative-locks.json`; nullroute INV-PSBT-21.

**SP-REV-16.** An output paying to a witness program whose version no deployed
soft fork defines SHOULD carry a warning, naming the output, that under the
consensus rules in force anyone can spend it. That is version 2 to 16, and
version 1 with a program of any length but BIP-341's 32 bytes, other than
BIP-433's pay-to-anchor. BIP-141 leaves these versions uninterpreted ("no
further interpretation of the witness program or witness stack happens",
`bip-0141.mediawiki` line 109) and calls them "anyone-can-spend" (line 279).
The warning SHOULD NOT block signing: a payment to an output type a future soft
fork may define is not malformed, and the output is still shown with its
address (SP-REV-5). While no deployed soft fork defines the version, the signer
MUST NOT describe the output as protected against any attack, a quantum
computer included, whatever a draft proposal for that version intends. Check:
nullroute INV-PSBT-33; the MUST NOT, by reading the warning's text for each
version the signer names.

**SP-REV-17.** An output paying to the script that an input this signer signs
spends from SHOULD be pointed out, naming the output and the input, without
blocking signing. Spending puts that input's public key on chain, so coins
paid back to the same script sit at a key anyone can read, and the reuse links
the two payments for anyone watching. Change to a fresh address is not reuse,
and neither is another wallet's input paying back to its own address. Check:
nullroute INV-PSBT-32.

### 3.3 When signing MUST stay disabled

**SP-REV-20.** Reviewing MUST NOT sign. Signing MUST be a separate action that
exists only after a review of that exact transaction has rendered. Check:
nullroute INV-UI-11.

**SP-REV-21.** Signing MUST stay disabled until the user has brought the whole
review into view, to its end. The surface the transaction was entered on MUST
NOT count. Once reached, the end MAY latch so that scrolling back does not
withdraw it. Check: nullroute INV-UI-103 (three bound tests); manual on
hardware: load a review taller than the screen and confirm Sign stays disabled
until the last element has been shown.

**SP-REV-22.** Any blocking condition MUST disable signing. It MAY be lifted
only by an explicit override that applies to one signature and is never
stored. The reason MUST be stated beside the disabled control. Check: vector
`sign-override.json`; nullroute INV-UI-13, INV-UI-62, INV-SIG-3.

**SP-REV-23.** Any sighash type other than `SIGHASH_ALL` (0x01) or
`SIGHASH_DEFAULT` (0x00, taproot only) MUST be a blocking condition. That
includes every `ANYONECANPAY` combination, `SIGHASH_NONE`, `SIGHASH_SINGLE`,
any value the signer does not recognise, and a transaction whose inputs do not
all request the same type. BIP-174 requires the refusal where the signer finds
a type unacceptable ("If unacceptable, they must fail", line 435); this profile
fixes which types are acceptable. Check: vector `review-sighash.json` (0x00,
0x01, 0x02, 0x03, 0x81, 0x82, 0x83, an undefined value such as 0x04, 0x41,
whose low five bits read as ALL, and a mixed set); vector `sign-override.json`
(signing a `SIGHASH_NONE` input stays blocked until a single-use override);
nullroute INV-PSBT-3, INV-PSBT-29.

**SP-REV-24.** A transaction with no input the signer owns MUST NOT be signable,
and the screen MUST say why. A signing attempt that produces no signature MUST
fail visibly rather than return an unsigned PSBT. Check: vector
`review-ownership.json`; nullroute INV-PSBT-14, INV-UI-14, INV-SIG-4.

**SP-REV-25.** Signing keys MUST be found by matching each input's own script
to the signer's derivations, not by trusting a derivation path the PSBT
supplies. Check: vector `review-ownership.json` (a PSBT whose derivation record
names the signer's fingerprint for a script it does not own); vector
`sign-override.json` (an input owned by another wallet is refused, override or
not); nullroute INV-PSBT-14.

**SP-REV-26.** A failure to review or to sign MUST be displayed, and MUST NOT
leave an earlier review or result on screen. Check: nullroute INV-UI-14.

### 3.4 Signing

**SP-SIG-1.** Schnorr signatures MUST use BIP-340 with `aux_rand` set to 32
zero bytes. ECDSA signatures MUST use RFC 6979 nonces in one of two ways, and
the signer MUST document which: with no additional data, or ground for a low R
as Bitcoin Core grinds, retrying with additional data LE32(1), LE32(2) and so
on, each a little-endian counter padded with zeros to 32 bytes, until R is below
2^255 (`src/key.cpp`, `CKey::Sign`). Nothing else in the signing path MAY
consume randomness. BIP-340 permits a fixed `aux_rand` and names the cost: "If
randomness is not available at all at signing time, a simple counter ... or
even the constant array with 32 null bytes" may be used, and random `aux_rand`
"increases protection against [fault injection attacks]" (`bip-0340.mediawiki`
line 161). The profile accepts that cost so that anyone holding the seed can
recompute every signature byte for byte.

Either ECDSA scheme leaves the signer no choice to make, since the counter
sequence is fixed and the first low R ends it. The low-R scheme is what
Bitcoin Core's wallet and embit's default signing produce, so a signer that
grinds can be checked against Core directly; Core 31.1 also signs taproot with
an all-zero `aux_rand` (`src/script/sign.cpp`, "Use uint256{} as aux_rnd for
now"). Leaving `aux_rand` out is not the same as setting it to zero: BIP-340
masks the key with `hash_BIP0340/aux(a)` before deriving the nonce, and a
signer that skips the mask produces valid, deterministic signatures that no
BIP-340 implementation given 32 zero bytes reproduces. Check: vector
`sign-deterministic.json`; nullroute INV-SIG-1, INV-SIG-2 (differential against
bitcoinjs-lib, 120 cases); manual: `docs/VERIFICATION.md`, section "4.
Reproducing a signature".

**SP-SIG-2.** A signer that signs messages, in BIP-322's format or the legacy
one, SHOULD say before signing for a P2PKH, P2SH-P2WPKH or P2WPKH address that
the proof gives away that address's public key. Those addresses keep the key
off chain until they are spent from; a BIP-322 proof for them carries it in
its witness, and anyone can recover it from a legacy signature, so the proof
hands it to everyone who sees it. A public key is what a quantum computer
able to derive private keys would need. A P2TR address carries its key
already, and the line is not needed there. Check: nullroute INV-UI-124, with
INV-MSG-18 holding the sentence to the proofs the signer makes for each
address type; manual: start a message signature for each address type the
signer offers and read the screen before confirming.

### 3.5 nullroute conformance

| Id | Status | Evidence |
| --- | --- | --- |
| SP-REV-1 | Met | INV-PSBT-9. Refuses every case in `review-malformed.json`, BIP-174's 20 invalid PSBTs included |
| SP-REV-2 | Met | INV-PSBT-5 |
| SP-REV-3 | Met, more strictly than required | Review blocks, until the user overrides, whenever any input that is not taproot arrives without its previous transaction (INV-PSBT-17, `packages/core/test/psbt.fee-attack.test.ts`), including one this device does not sign, where the profile would permit a witness UTXO. With the previous transaction present, the signing library rejects one whose TXID or output contradicts the input while parsing (`@scure/btc-signer` 2.3.0, `transaction.js` lines 305-345, 536 and 613), and the test pins that. Bitcoin Core 31's `walletcreatefundedpsbt` includes the previous transaction for segwit v0 inputs, checked on regtest, so a Core-built PSBT passes without a warning |
| SP-REV-4 | Met | INV-PSBT-4, INV-PSBT-8, INV-UI-12 |
| SP-REV-5 | Met in the headless render; unverified on the panel | INV-PSBT-11, INV-PSBT-22, INV-UI-108; passes `review-outputs.json`; screens measured at every listed panel size by `tools/checks/check-screen-fit.mjs`. Until 23 November this row said Met while an output with no address showed a placeholder instead of its script |
| SP-REV-6 | Met | INV-PSBT-2, INV-PSBT-12, INV-PSBT-16, INV-UI-12; search bound four script types, two branches, 100 addresses each (`packages/daemon/src/psbt.spec.yaml` lines 77-89) |
| SP-REV-7 | Met, including the SHOULD | INV-UI-12, INV-PSBT-2. A false claim is shown as a payment and reported as claimed, from `PSBT_OUT_BIP32_DERIVATION` and `PSBT_OUT_TAP_BIP32_DERIVATION` alike (`review-change.json`; `psbt.review.test.ts::reports-a-false-taproot-claim-on-an-output`) |
| SP-REV-8 | Met | INV-PSBT-6 |
| SP-REV-9 | Met | INV-PSBT-7. A transaction is replaceable when any input signals, as BIP-125 defines it, checked by `review-timelocks.json` and `psbt.review.test.ts::counts-one-signalling-input-as-replaceable`. INV-PSBT-20: a locktime every final input leaves unenforced is reported as ignored, not as a delay |
| SP-REV-10 | Met | INV-UI-3 |
| SP-REV-11 | Met | Unknown pairs never block and are reported (INV-PSBT-15), and survive parsing and signing in globals, inputs and outputs: `parsePsbt` keeps them for the signer, checked by `review-unknown-fields.json` and `psbt.review.test.ts::keeps-fields-it-does-not-understand-through-signing` |
| SP-REV-12 | Met | INV-QUORUM-4, INV-QUORUM-8, INV-UI-37, INV-UI-63 |
| SP-REV-13 | Met | `review.ts` raises non-blocking warnings above a fee rate and a fee percentage, which is what the requirement asks. `docs/THREAT-MODEL.md` now says so; it used to promise a second confirmation the code never had |
| SP-REV-14 | Met | INV-PSBT-13 |
| SP-REV-15 | Met | INV-PSBT-21; all nine cases of `review-relative-locks.json` pass |
| SP-REV-16 | Met | INV-PSBT-33. For version 2 the warning adds that BIP-360's proposed output type uses that version and was a draft, not active, when the build was made |
| SP-REV-17 | Met | INV-PSBT-32; shown as a note under the warnings that can cost money (INV-UI-122) |
| SP-REV-20 | Met | INV-UI-11 |
| SP-REV-21 | Met in tests; unverified on the panel | INV-UI-103 |
| SP-REV-22 | Met | INV-UI-13, INV-UI-62, INV-SIG-3; `sign-override.json` checks that the override applies to one signature and is not stored |
| SP-REV-23 | Met | INV-PSBT-3, INV-PSBT-29 |
| SP-REV-24 | Met | INV-PSBT-14, INV-UI-14, INV-SIG-4 |
| SP-REV-25 | Met | INV-PSBT-14 |
| SP-REV-26 | Met | INV-UI-14 |
| SP-SIG-1 | Met | INV-SIG-1, INV-SIG-2; plain RFC 6979, and all six cases of `sign-deterministic.json` match Bitcoin Core's bytes |
| SP-SIG-2 | Met | INV-UI-124 on the message screen for native segwit, nested segwit and legacy; INV-MSG-18 finds the key in the proof the device makes for each, and a taproot proof's witness is the signature alone |

## 4. Software identity shown before secrets

### 4.1 What is displayed

Before the user enters a passphrase, PIN or mnemonic, the signer shows a value
that identifies the software it runs, in a form the user can recompute from
source with tools that did not come from the signer's authors.

**SP-ATT-1.** The software identity MUST be displayed before any secret is
entered, and the interface MUST read it before rendering anything else. Check:
nullroute INV-UI-1, INV-UI-64; manual on hardware: power on and confirm the
value is on the first screen that accepts input.

**SP-ATT-2.** The identity MUST be the manifest root, defined exactly as
follows:

1. The manifest lists every file under the implementer's declared source roots
   that is tracked by the implementer's version control.
2. Each line is `<hash><space><space><path><LF>`, where `<hash>` is the file's
   SHA-256 as 64 lowercase hexadecimal characters and `<path>` is relative to
   the repository root. This is the output format of coreutils `sha256sum`.
3. Lines are ordered by path, compared byte by byte, which is `sort` under
   `LC_ALL=C`. Locale-aware ordering MUST NOT be used, because it makes the
   result depend on the verifier's language settings.
4. The manifest root is SHA-256 of the manifest file's bytes, which is
   `sha256sum MANIFEST.lock`.

Check: vector `manifest-root.json` (a small tree whose paths sort differently
under `C` and a common UTF-8 locale, with the expected manifest and root);
nullroute `make manifest-check` and `make manifest-recipe`.

**SP-ATT-3.** A user MUST be able to recompute the root from the published
source using only generic tools. The implementer MUST publish the commands.
For nullroute they are (`docs/VERIFICATION.md`, "Checking it"):

```console
$ sha256sum -c MANIFEST.lock
$ sha256sum MANIFEST.lock
$ git ls-files -z package.json package-lock.json packages spec provisioning | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum
```

Check: manual: run the three commands on a clean checkout of the release
commit, on a machine that has never had the signer's tooling installed, and
compare the last two outputs with each other and with the signer's screen.

**SP-ATT-4.** The implementer MUST state which roots the manifest covers and
which executed code it does not cover. Check: manual review of the published
verification document. For nullroute: `docs/VERIFICATION.md`, "What the
manifest deliberately excludes".

**SP-ATT-5.** The manifest SHOULD also cover the dependency lock file, so that
the displayed value changes when a dependency does. Check: vector
`manifest-root.json` does not cover this; manual: confirm the lock file appears
in the manifest.

**SP-ATT-6.** If the signer's own verification fails, or its record of that
verification does not match the manifest on disk, the signer MUST refuse to
unlock and MUST NOT offer a way to proceed. Check: nullroute INV-UI-2,
INV-UI-70 for the screen, and INV-BUILD-1 for the daemon's refusal to start
(`packages/daemon/test/verification-gate.test.ts`).

**SP-ATT-7.** Wherever the value is shown, the screen MUST state that it is
reported by the software being checked. Check: nullroute INV-UI-5, INV-UI-69.

**SP-ATT-8.** The full value MUST be viewable on the signer. An abbreviated
form MAY be shown first; nullroute shows the first and last eight characters,
grouped in fours, and expands on tap. Check: nullroute INV-UI-1
(`expands-to-the-full-hash`), INV-UI-6.

**SP-ATT-9.** The value shown after unlocking MUST be the one shown before,
not recomputed or fetched again. Check: nullroute INV-UI-72.

**SP-ATT-10.** Where the signer checks its system partition with a hash tree
(dm-verity or equivalent), the root it displays MUST be read from the mapping
the running kernel enforces, not from a file on a partition the tree does not
cover. Where there is no mapping, the signer MUST show that there is none
rather than a blank or a zero. Check: nullroute INV-BOOT-1.

**SP-ATT-11.** The signer SHOULD show the wallet fingerprint before the
passphrase is confirmed, since a wrong BIP-39 passphrase produces a valid,
different wallet rather than an error. Check: nullroute INV-UI-4, INV-KEY-6.

**SP-ATT-12.** The signer and its documentation MUST name the provisioning tier
(section 4.3) a build reaches and MUST NOT describe it in a higher tier's
terms. A hash tree over the system partition "detects modification of the
system partition"; it does not stop it. Check: manual review of screen copy
and documentation; `make prose` catches a narrow list of absolute claims only.

### 4.2 What this does not prove

Stated as plainly as the requirements, because a reviewer will look here first.

1. **The value is drawn by the software it describes.** Software that has been
   replaced can display any number, including the right one. The check catches
   an accident, a failed write and a crude substitution. It does not catch an
   attacker who replaced the code that draws it. SP-ATT-7 puts this sentence on
   the screen.
2. **The root is a hash of a file, not of the running code.** On nullroute the
   build copies `MANIFEST.lock` into the image
   (`provisioning/build/build-system.sh` line 536) and the lock screen hashes
   that copy. It says which source tree the image claims to come from. That the
   running bundle was built from that tree rests on reproducing the image
   (tier 0) and on the hash tree detecting later modification of the
   partition that holds both (tier 1).
3. **Files are not re-hashed at start.** nullroute's daemon compares the root in
   its verification report with SHA-256 of `MANIFEST.lock`; it opens no source
   file (`packages/daemon/src/boot/attestation.ts`, comment above the staleness
   check). File contents are checked by `sha256sum -c` when the report is
   written, and by dm-verity block by block on a tier 1 build.
4. **Dependencies are in the root by reference, not by content.** nullroute's
   manifest covers tracked files under `packages/`, `spec/` and
   `provisioning/`, and the root `package.json` and `package-lock.json`
   (SP-ATT-5), so a changed dependency version or integrity hash moves the
   displayed value. The installed `node_modules` is not hashed into it: npm
   checks each package against the lock file's integrity hash when it
   installs, and the image checksum of tier 0 covers the result.
5. **The boot partition is covered by nothing below tier 2.** Neither the
   manifest nor dm-verity covers the boot partition, the kernel command line or
   the initramfs. An attacker who rewrites it supplies their own verity root and
   their own initramfs, and the device displays the number they chose
   (`docs/VERIFICATION.md`, "The three tiers"; `daemon.spec.yaml` lines
   187-193).
6. **Firmware and hardware are not covered.** The SoC boot ROM, GPU firmware
   and any radio silicon sit below every value in this section.
7. **No release value exists to compare against yet.** Nothing has been
   published or signed (`docs/THREAT-MODEL.md` line 74). Today the comparison
   is against a root the user computes from source.

### 4.3 Tier boundaries

| Tier | Establishes | Does not establish |
| --- | --- | --- |
| 0 | The image is byte-identical to one built from the source, checked before flashing and after reading the card back | That the card still holds that image at the next boot |
| 1 | Modification of the system partition after the build is detected as blocks are read, and the root of the enforced mapping is shown at boot | Anything about the boot partition, which supplies that root |
| 2 | The boot chain is verified by the silicon, so the displayed root is not chosen by whoever last wrote the card | Trust in the closed boot ROM that performs the check |

Source: `docs/VERIFICATION.md`, "The three tiers", and `docs/THREAT-MODEL.md`,
"Out of scope". Tier 2 burns one-time fuses and is irreversible; this profile
does not require it.

### 4.4 nullroute conformance

| Id | Status | Evidence |
| --- | --- | --- |
| SP-ATT-1 | Met in tests; unverified on the panel | INV-UI-1, INV-UI-64 |
| SP-ATT-2 | Met | `Makefile` target `manifest`; INV-BUILD-1 |
| SP-ATT-3 | Met | `docs/VERIFICATION.md` recipe, `make manifest-recipe` |
| SP-ATT-4 | Met | `docs/VERIFICATION.md` |
| SP-ATT-5 | Met | `MANIFEST_ROOTS := package.json package-lock.json packages spec provisioning` in `Makefile`; `package-lock.json` is the first line of `MANIFEST.lock` |
| SP-ATT-6 | Met | Screen half: INV-UI-2, INV-UI-70. Daemon half: `requirePassingVerification`, now INV-BUILD-1 with five tests in `packages/daemon/test/verification-gate.test.ts`, which also refuses a report that records no checks |
| SP-ATT-7 | Met | INV-UI-5, INV-UI-69 |
| SP-ATT-8 | Met | INV-UI-1, INV-UI-6 |
| SP-ATT-9 | Met | INV-UI-72 |
| SP-ATT-10 | Met in tests; unverified on hardware | INV-BOOT-1 |
| SP-ATT-11 | Met | INV-UI-4, INV-KEY-6 |
| SP-ATT-12 | Manual | `docs/THREAT-MODEL.md`, `docs/VERIFICATION.md` |

## 5. Hardware requirements

### 5.1 Stated as capabilities

No requirement here names a board, SoC or panel. Where nullroute's current
profile is described, it is the reference build: the Raspberry Pi 5 with the
official 7 inch DSI touchscreen at 800x480. The same image also carries the
Pi 4, the Pi 3B and 3B+ and the Zero 2 W, and lays the interface out for Touch Display 2 and
the HyperPixel 4.0 as well (`docs/VERIFICATION.md`, "Hardware";
`research/small-boards.md`). First boot on that hardware is the next
milestone. Until it happens, anything that depends on the panel, the camera or
the running kernel is recorded below as unverified, and every such line names
the build-time check that already exists.

**SP-HW-1.** The review (section 3) and the software identity (section 4) MUST
be shown on a display that only the signer's software drives. A display
belonging to a networked machine does not satisfy this. Check: manual
inspection of the hardware.

**SP-HW-2.** The display MUST show a full address without elision (SP-REV-5).
The longest address this profile expects is 62 characters, a mainnet P2WSH or
P2TR address: 2 characters of human-readable part, 1 separator, 1 witness
version, 52 for 32 bytes in 5-bit groups (256 / 5 = 51.2, rounded up), and the
6-character checksum BIP-173 defines (`bip-0173.mediawiki` line 127). Check:
manual on hardware; headless layout check where the implementer has one.

**SP-HW-3.** The display MUST render the largest single QR frame the signer
emits at a module size the intended cameras decode, with a quiet zone. The
profile sets no pixel count, since that depends on panel density and camera.
nullroute caps frames at QR version 12 (65 modules across) at error correction
level M, a choice its spec derives from an 800x480 panel
(`packages/core/src/qr/bbqr.spec.yaml` lines 102-106). Check: nullroute
INV-QR-5 against an independent decoder in software; manual on hardware: scan
every frame of a multi-frame export with at least one coordinator's camera.

**SP-HW-4.** The signer MUST have an input method sufficient to enter dice
digits and a passphrase without a networked device. Check: manual on hardware.

**SP-HW-5.** The signer MUST have at least one inbound path that is not a
network: a camera for QR, removable media, or both. A camera SHOULD be
provided, since a card that has been in both machines is a channel in its own
right (`docs/USING.md`, "The two transports"). Check: manual on hardware.

**SP-HW-6.** The signer MUST have no working network path. Radio hardware MUST
be absent, or the drivers, firmware and userspace that operate it MUST be
absent from the image; the implementer MUST say which. No listener MAY exist
outside loopback. Check: nullroute INV-PROV-13 against the built image and a
radio-module count in the boot test, INV-NET-1 to INV-NET-3 for listeners;
manual on hardware: list network interfaces on the running device.

**SP-HW-7.** Where a seed is stored, it MUST be stored only in encrypted form,
and no swap MAY reach persistent storage. Swap held in memory, such as a zram
device with no backing device, is RAM and satisfies this; the implementer
MUST say whether it has any, and whether the process holding key material can
be swapped into it. Check: nullroute INV-STORE-1, INV-PROV-11.

**SP-HW-8.** The signer SHOULD detect modification of its system partition
(tier 1). Check: nullroute `provisioning/profiles/os-verity.yaml` (INV-PROV-4,
INV-PROV-9 and others), INV-BOOT-1; manual on hardware: modify one block of the
system partition on a card and confirm the device fails to read it.

**SP-HW-9.** A hardware RNG MUST NOT be required for seed generation in dice
mode or for signing: both consume no randomness (SP-ENT-2, SP-SIG-1). A signer
that seals the seed at rest will still use an operating system random source
for salts and nonces, and SHOULD document that dependency. nullroute uses
`node:crypto` `randomBytes` for the Argon2id salt and AES-GCM nonce
(`packages/daemon/src/store/envelope.ts` lines 174-176), and for Modes A', B
and C. Check: vector `dice-to-entropy.json` and INV-SIG-2 for the first
sentence; manual review for the second.

**SP-HW-10.** Cost parameters tuned to one board (key stretching, parse size
limits) SHOULD be re-measured on each board a profile adds. nullroute's
Argon2id at 64 MiB and three passes has not been timed on any board
(`packages/daemon/src/store/store.spec.yaml`). Check: manual timing on the
board.

### 5.2 Hardware assumptions already in nullroute

From `research/00-current-state.md` section 3: the hard dependencies were the
Pi 4 device tree and boot files, the DSI panel overlay and its touch
controller, and 800x480 as the only viewport. None of them is in
`packages/core`. A second board needs its own profile entry, device tree and
overlay, and a second panel needs a layout that passes SP-HW-2 at its size.
Both have since been done for the Pi 3 family and three more panels: the
viewports are the four in `provisioning/units/panels.tsv`, and the interface
refuses to draw below the smallest (INV-UI-110).

### 5.3 nullroute conformance

| Id | Status on Pi 4 with the 7 inch panel | What exists before bring-up |
| --- | --- | --- |
| SP-HW-1 | Unverified until bring-up | INV-PROV-25, INV-PROV-26: config.txt names the panel overlay and the overlay is on the card; the build refuses to finish unless the merged tree enables the DSI node and touch controller |
| SP-HW-2 | Met in the headless render; unverified on the panel | `tools/checks/check-screen-fit.mjs` at 800x480, 480x853, 360x640 and 360x601 |
| SP-HW-3 | Met against a software decoder; unverified with a camera | INV-QR-5 |
| SP-HW-4 | Unverified until bring-up | FT5406 touch controller in the overlay |
| SP-HW-5 | Unverified until bring-up | The camera is a USB (UVC) webcam. The card carries the `uvcvideo` driver, udev to load it when one is plugged in, the kiosk's permission for video devices and a browser policy granting the camera to the device's own page only (udev and the driver: INV-PROV-30); no camera has streamed on a Pi. A Pi CSI camera module has no driver in the pinned kernel. Nothing mounts removable media, so the SD card transport is planned and not built |
| SP-HW-6 | Met in the image; unverified on the running device | INV-PROV-13, INV-NET-1 to INV-NET-3. The radio chip remains on the board (`docs/THREAT-MODEL.md`, Assumptions) |
| SP-HW-7 | Met in the image; zram unverified on a running board | INV-STORE-1, INV-PROV-11. No swap file or partition on any board. Under 800 MB the device turns on a zram device and the runtime check fails one that writes back to anything; the daemon's pages can be compressed into it |
| SP-HW-8 | Met in the build; unverified on hardware | `os-verity.yaml`, INV-BOOT-1 |
| SP-HW-9 | Met | INV-DICE-7, INV-SIG-1, INV-SIG-2 |
| SP-HW-10 | Unverified until bring-up | The cost has not been timed on any board (`store.spec.yaml`) |

## 6. Transport

### 6.1 QR

**SP-TX-1.** A payload that fits in one QR frame SHOULD be sent bare, without a
multi-frame header, so a generic scanner reads it. Check: nullroute INV-UI-22.

**SP-TX-2.** A payload that does not fit MUST be sent as BBQr frames (Coinkite,
`BBQr.md`; the project README gives its status as "Deployed Widely"). A PSBT
MUST be sent as file type `P` carrying the binary PSBT, which is the form
BIP-174 calls the file ("Binary PSBT files should use the .psbt file
extension"). Check: vector `bbqr-psbt.json`, which MUST include at least one
sequence produced by another implementation; nullroute INV-UI-21
(`sends-a-psbt-as-the-binary-file-bbqr-defines`), INV-QR-2, INV-QR-3.

**SP-TX-3.** A receiver MUST read BBQr encodings `H`, `2` and `Z`, since BBQr
states "The above encodings **must** be implemented by receivers". Check:
vector `bbqr-psbt.json`; nullroute INV-QR-2 and the `Z` read test in
`packages/core/test/qr.bbqr.test.ts`.

**SP-TX-4.** A signer MUST NOT write BBQr encoding `Z`, so that no compressor
sits in the path that emits signed transactions. This is stricter than BBQr,
which permits `Z`. Check: nullroute `bbqr.spec.yaml` lines 36-41 and 108-110;
vector `bbqr-psbt.json` (writer output is `2` or `H` only).

**SP-TX-5.** Frames from two transfers MUST NOT be assembled into one payload.
A receiver MUST refuse a frame whose total, file type or encoding differs from
the transfer in progress, or whose index repeats with different contents.
Because BBQr carries no whole-payload checksum ("All "N" QR codes must be
scanned"), the receiver SHOULD also check a digest of the assembled payload
where the sender provides one. Check: nullroute INV-QR-4; vector
`bbqr-psbt.json` (two transfers sharing total, type and encoding with disjoint
indices, which nullroute's collector would join: gap N5 in
`research/00-current-state.md`).

**SP-TX-6.** BBQr frames MUST use the QR alphanumeric mode, which BBQr states as
"Your QR **MUST** use the "alphanumeric" character encoding". Check: vector
`bbqr-psbt.json` (mode indicator of every emitted frame).

**SP-TX-7.** A signer MAY also read and write Blockchain Commons UR
(BCR-2020-005, multipart per BCR-2024-001). One that does MUST read a PSBT
under both `crypto-psbt` and `psbt`, SHOULD write it as `crypto-psbt`, MUST
refuse a part whose sequence length, message length, checksum or fragment
length differs from the transfer in progress, and MUST NOT return a message
whose CRC-32 does not match. Having refused a part, it MAY go on scanning the
transfer in progress or MAY abandon it. The registry (BCR-2020-006) recommends writing
`psbt`; this profile departs from it because SeedSigner and Jade read only
`crypto-psbt` and every wallet checked writes it (`research/ur-notes.md`,
"PSBT types"). Check: vector `ur-psbt.json` (frames written by SeedSigner's own
encoder); vector `spec/vectors/ur-bcr.json` (bc-ur's test suite and the BCR
papers, pinned); nullroute INV-UR-1 to INV-UR-6.

### 6.2 What an export gives away

**SP-TX-8.** Where a signer shows or writes an extended public key, an output
descriptor, its own key for a multisig quorum, or a quorum's descriptor or
coordinator file, it SHOULD say beside the export that whoever holds it can
work out every public key the export covers, spent from or not. Single-key
P2PKH, P2SH-P2WPKH and P2WPKH addresses and P2WSH quorums keep their keys off
chain until each is spent from; an export gives all of them away at once, and
a public key is what a quantum computer able to derive private keys would
need. The export cannot spend, and the line need not call it a secret. Check:
nullroute INV-UI-120 and INV-UI-125; manual: open each export the signer
offers and read the text beside it.

### 6.3 nullroute conformance

| Id | Status | Evidence |
| --- | --- | --- |
| SP-TX-1 | Met | INV-UI-22 |
| SP-TX-2 | Met | INV-UI-21; reads sequences from Coinkite's reference splitter, and the frames it writes join to the binary PSBT (`bbqr-psbt.json`) |
| SP-TX-3 | Met | Reads reference sequences in `2`, `H` and `Z` and a real Coldcard scan (`bbqr-psbt.json`) |
| SP-TX-4 | Met | Writer emits `2` only (`bbqr-psbt.json`) |
| SP-TX-5 | Met for PSBT and transaction frames | INV-QR-4 covers mismatched headers and conflicting repeats. INV-QR-10 refuses a PSBT or transaction set that does not join into exactly one (`bbqr-psbt.json`, `two-transfers-disjoint-indices`). A structural check, not a digest: other file types, and a splice that happens to parse, are not caught |
| SP-TX-6 | Met | Every BBQr frame is drawn in QR alphanumeric mode (INV-QR-8, INV-QR-9); `bbqr-psbt.json`, both writer cases, read the mode indicator from the modules |
| SP-TX-7 | Met | Reads `crypto-psbt` and `psbt`, writes `crypto-psbt`, and reproduces every value in `spec/vectors/ur-bcr.json` (INV-UR-1 to INV-UR-6). Reads every case in `ur-psbt.json`, written by SeedSigner's own encoder, and SeedSigner's own decoder reads what it writes (`make interop-ur`). Stricter than the reference: dCBOR only, and a part from another transfer is refused with a message rather than dropped |
| SP-TX-8 | Met | INV-UI-120 for the single-key descriptor and xpub, INV-UI-125 for this device's multisig key, the coordinator bundle and the quorum line offered for backup |

## 7. Normative dependencies

Fetched from `github.com/bitcoin/bips` at commit `7c7cb232` on 24 September
2026. Status and version are copied from each file's header. "Draft" and
"Complete" are the BIP process's own words; neither means the same as
Deployed.

| Document | File | Status (version) | Used for | nullroute |
| --- | --- | --- | --- | --- |
| BIP-32 | `bip-0032.mediawiki` | Deployed | Key derivation | Vectors 1 to 4 in `spec/vectors/bip32.json`. Vector 5, the invalid extended keys, extracted into `spec/vectors/bip32-invalid-keys.json` (bips `c0644a05`): all 16 refused by `parseExtendedKey` (INV-BIP32-3) and by every path a key from outside takes, through the descriptor parser (INV-DPARSE-3) |
| BIP-39 | `bip-0039.mediawiki` | Deployed | Mnemonic, ENT = 256 | Vectors in `spec/vectors/bip39-english.json` |
| BIP-44, 49, 84, 86 | `bip-0044`, `bip-0049`, `bip-0084`, `bip-0086` | Deployed | Single-key account paths | Vectors in `spec/vectors/bip84-86-addresses.json` for 84 and 86 |
| BIP-48 | `bip-0048.mediawiki` | Deployed | Multisig account paths | Used |
| BIP-67 | `bip-0067.mediawiki` | Complete | `sortedmulti` key order | Used |
| BIP-125 | `bip-0125.mediawiki` | Deployed | Replaceability shown in review | SP-REV-9 |
| BIP-141 | `bip-0141.mediawiki` | Deployed | Witness programs and their versions | SP-REV-16: versions no soft fork defines. nullroute INV-PSBT-33 |
| BIP-143 | `bip-0143.mediawiki` | Deployed | Segwit v0 sighash | SP-REV-3 basis. Examples extracted into `spec/vectors/bip143-sighash.json` (bips `d1d2042c`): all 14 sighashes and all 12 keyed signatures reproduced, the p2wpkh, sh(wpkh) and sh(wsh(multi)) ones through the signing call |
| BIP-173, 350 | `bip-0173`, `bip-0350` | Deployed | Address encoding | SP-HW-2 arithmetic |
| BIP-174 | `bip-0174.mediawiki` | Deployed (1.4.4) | PSBT | Required. Vectors extracted into `spec/vectors/bip174-psbt.json` (bips `d1d2042c`): all 20 invalid refused, all 10 valid parse, both walk-through signer steps reproduced, and the Input Finalizer's PSBT and the Transaction Extractor's transaction reproduced by the call the signer finalises with (INV-SIG-12) |
| BIP-433 | `bip-0433.mediawiki` | Draft | Pay-to-anchor, a version 1 program of 2 bytes | Excluded from SP-REV-16, as Bitcoin Core relays it. nullroute INV-PSBT-33 |
| BIP-370 | `bip-0370.mediawiki` | Deployed | PSBT version 2 | Not supported. This profile requires version 0 only. nullroute refuses every version 2 PSBT the BIP publishes, with a message asking for a version 0 export (INV-PSBT-19, `spec/vectors/bip370-psbt.json`) |
| BIP-340, 341, 342 | `bip-0340`, `bip-0341`, `bip-0342` | Deployed | Taproot signing and scripts | SP-SIG-1, SP-REV-3. Vectors in `spec/vectors/bip340-test-vectors.csv` and `spec/vectors/bip341-wallet-test-vectors.json` (bips `d1d2042c`); BIP-342 publishes none |
| BIP-380, 381, 382, 383, 386, 387 | `bip-0380` and the rest | Deployed | Descriptors, including `multi_a` and `sortedmulti_a` | Checksum required unless explicitly overridden (`core.descriptor.parse`); checksum vectors in `spec/vectors/bip380-checksum.json`. Key expressions extracted into `spec/vectors/bip380-key-expressions.json` (bips `93607da0`): the 10 valid ones with no private key or hardened wildcard parse to what they name, the other 11 are refused by design, and all 16 invalid ones are refused, `H` as a hardened marker included (INV-DPARSE-1, INV-DPARSE-3, INV-DPARSE-4). BIP-381 to 386 vectors extracted into `spec/vectors/bip381-descriptors.json` to `bip386-descriptors.json` (INV-DESC-9, INV-DESC-10): of 52 valid descriptors, 3 derive the published script (`sh(wsh(multi()))`, `tr(KEY)`, `tr(KEY,pk(KEY))`), 23 parse and are refused by the evaluator as kinds it does not derive, and 26 hold a private key and are refused; all 32 invalid ones are refused at parse (INV-DPARSE-12). BIP-387 vectors extracted into `spec/vectors/bip387-descriptors.json` (bips `5aadddb5`, INV-DESC-9, INV-DESC-10): of 6 valid descriptors, 2 derive the published script (`tr(KEY,multi_a())`, and `tr(KEY,sortedmulti_a())` at children 0 to 2) and 4 hold a private key and are refused, though 2 of those, run with each `xprv` replaced by its public half, derive the published script too; all 7 invalid ones are refused at parse. No BIP-387 case failed |
| BIP-384, 385 | `bip-0384`, `bip-0385` | Deployed | `combo()`, `raw()`, `addr()` | Not supported. They parse and nothing is derived from them; their published vectors run with the rows above |
| BIP-389 | `bip-0389.mediawiki` | Draft | Multipath key expressions | A subset: nullroute accepts the multipath element only as the last step before the wildcard, where BIP-389 allows further `/NUM` steps after it (`bip-0389.mediawiki` lines 42-46), and of an element with more than two values derives only the first two, as receive and change (line 53). Vectors extracted into `spec/vectors/bip389-descriptors.json` (bips `5aadddb5`, INV-DPARSE-10, INV-DPARSE-11): of 6 valid descriptors, 2 (`pk()`, `pkh()`) parse and match every descriptor the BIP expands them into, though neither is a kind nullroute derives, 3 are refused for steps after the element and 1 for its private key; all 8 invalid ones are refused at parse. Running them found that elements of different lengths in one descriptor, and a repeated value in one element, were accepted and derived addresses; both are refused now (INV-DPARSE-11) |
| BIP-322 | `bip-0322.mediawiki` | Complete (2.0.0) | Message signing | INV-MSG-6 reproduces the ECDSA signature published in `bip-0322/basic-test-vectors.json` byte for byte |
| BIP-329 | `bip-0329.mediawiki` | Draft | Label import and export | Labels never decide ownership (INV-DAEMON-21) |
| BIP-129 | `bip-0129.mediawiki` | Complete | BSMS setup files | Import only |
| BIP-85 | `bip-0085.mediawiki` | Deployed (2.1.0) | Child seeds | Outside this profile |
| BIP-388 | `bip-0388.mediawiki` | Complete (1.1.0) | Wallet policies | Not used |
| BBQr | `coinkite/BBQr`, `BBQr.md` | "Deployed Widely" (README) | Multi-frame QR | Section 6 |
| RFC 2119, RFC 8174 | rfc-editor.org | BCP 14 | Requirement words | Section 1.1 |
| RFC 6979 | rfc-editor.org | Informational RFC | ECDSA nonces | SP-SIG-1. Not fetched for this document; cited as nullroute's specs cite it |

**SP-DEP-1.** A conforming signer MUST implement BIP-32, BIP-39, BIP-174 and
the descriptor documents it claims, and MUST pass the published vectors of each
where the BIP provides them. Check: nullroute's vectors in `spec/vectors/`;
`research/handoff-D.md`, "BIP vectors for SP-DEP-1", lists per BIP which
published vectors nullroute includes and which it does not. BIP-143, BIP-174,
BIP-340 and BIP-341 are now included (INV-PSBT-9, INV-PSBT-18, INV-SIG-6 to
INV-SIG-10, INV-SIG-12, INV-TR-6), and so are BIP-32 test vector 5 and the
key expression and descriptor vectors of BIP-380 to BIP-387 and BIP-389
(INV-BIP32-3, INV-DPARSE-1, INV-DPARSE-3, INV-DPARSE-4, INV-DPARSE-10,
INV-DPARSE-11, INV-DESC-9, INV-DESC-10). Most valid descriptor vectors are kinds
nullroute does not derive from, or hold a private key; the section 7 rows say
how many of each. Where nullroute's own path cannot take a vector's input (raw
keys rather than a seed, a tapleaf it refuses, or a script with
OP_CODESEPARATOR), the test runs the library call that path makes and says so;
the invariant statements name each such limit.

### 7.1 nullroute conformance

| Id | Status | Evidence |
| --- | --- | --- |
| SP-DEP-1 | Met for what nullroute implements; valid vectors outside that are asserted refused, each with its reason | BIP-32: all five vectors (INV-BIP32-3). BIP-39: all 24 English vectors; the device reads English only, so the other languages' vectors do not apply. BIP-174: every invalid PSBT refused, every valid one parsed, both signer steps and the Input Finalizer and Transaction Extractor outputs reproduced (INV-PSBT-9, INV-PSBT-18, INV-SIG-8, INV-SIG-12); combiner outputs are parsed only, since the device does not combine. BIP-380 to 387 and 389: every published vector run (INV-DPARSE-1, INV-DPARSE-3, INV-DPARSE-4, INV-DPARSE-10, INV-DPARSE-11, INV-DESC-9, INV-DESC-10). Running them found five defects, all fixed: invalid xpubs, the `H` marker, two uncompressed-key cases, and BIP-389 tuples of different lengths or with a repeated value |

## 8. Out of scope

This profile does not defend against the following, and a signer that conforms
to it does not either. Most of the list is `docs/THREAT-MODEL.md`, "Out of
scope", restated without the nullroute specifics.

- **Physical extraction.** No secure element is assumed. An attacker holding
  the storage is limited by the passphrase and the key-stretching cost only.
- **Side channels and fault injection** on the signer's hardware: power,
  electromagnetic, acoustic, timing, glitching. SP-SIG-1 gives up the fault
  injection resistance that random `aux_rand` would add.
- **A signer whose boot chain is not verified by its silicon** (below tier 2),
  where an attacker who rewrites the boot partition controls every value in
  section 4.
- **Evil maid** access without tier 2. Tier 1 makes an unsophisticated change
  visible to a user who reads the boot screen, and nothing more.
- **Malicious hardware** in the supply chain. Nothing in this profile checks
  that the board is what it claims to be.
- **Coercion.** Nothing here helps someone under credible physical threat.
- **Unfair or observed dice.** The signer cannot detect either (SP-ENT-11).
- **A user who does not read the screen.** Every requirement in section 3
  assumes the review is read. SP-REV-21 makes the user scroll through it and
  cannot make them read it.
- **A malicious address the user intended.** The review shows where money goes;
  it cannot know where the user meant it to go. Checking a receive address on
  the signer is the defence against a coordinator showing a different one.
- **Privacy from anyone who sees the screen.** A QR code is a picture, and an
  extended public key reveals every address the wallet will use.
- **Two implementations wrong the same way.** Differential tests catch
  disagreement, not shared error.
- **A quantum computer** large enough to derive a private key from a public
  one. Every key this profile covers is secp256k1, and no output type that
  resists one is active on Bitcoin. SP-REV-16, SP-REV-17, SP-SIG-2 and SP-TX-8
  keep a signer from hiding when a payment is to an undefined output type,
  when it leaves coins at a key already on chain, and when a proof or an
  export gives keys away; none of them protects a coin.
- **The user's own operational security.**

## 9. Change log

| Version | Date | Change |
| --- | --- | --- |
| 0.1 | 24 September 2026 | First draft, from nullroute at commit `00a460a` |
| 0.1 | 24 September 2026 | Vector files published in `spec/vectors/signer-profile/`, with `conformance/`. Check lines and the nullroute conformance column updated from running them. No requirement changed |
| 0.1 | 26 October 2026 | Section 7, BIP-370 row: nullroute refuses version 2 PSBTs (INV-PSBT-19) instead of leaving their support unverified. No requirement changed |
| 0.1 | 26 October 2026 | SP-REV-9 amended: a locktime that every input being final leaves unenforced MUST NOT be shown as delaying confirmation. The old text required showing every non-zero locktime that way, which is false when consensus ignores it. One vector added to `review-timelocks.json` |
| 0.1 | 26 October 2026 | Vector file `sign-override.json` added for SP-REV-22: until now every signing vector asked with no override, so nothing checked that an override lifts a block for one signature only. No requirement changed |
| 0.1 | 23 November 2026 | SP-SIG-1 amended: ECDSA may use RFC 6979 plain or ground for a low R exactly as Bitcoin Core grinds, and the signer documents which. Running SeedSigner's code showed embit grinds that way by default, as Core's wallet does, so the old text failed SeedSigner, and any signer keeping embit's default, on a rule whose purpose, recomputable signatures, both schemes meet. Vector file `sign-deterministic.json` added, with both sets of bytes |
| 0.1 | 23 November 2026 | SP-REV-7 amended: a signer MAY refuse a transaction with a false change claim instead of showing the output as a payment. SeedSigner refuses it as "Likely an Attack!", and the vector failed it for being stricter than the requirement. SP-TX-7 now says a receiver that refuses a foreign part MAY keep scanning, which is what SeedSigner does and what the requirement's text already allowed; the vector had demanded the whole transfer be refused. Both cases in `review-change.json` and `two-transfers` in `ur-psbt.json` accept either |
| 0.1 | 23 November 2026 | Vector file `review-malformed.json` added for SP-REV-1, which had no portable check: BIP-174's 20 invalid PSBTs copied from the BIP, empty input, a descriptor, two truncations, and BIP-174's two rules on the unsigned transaction (empty scriptSigs, no witness serialization) on a coin the signer owns, so a parser that skips them reaches a review instead of refusing for want of an owned input |
| 0.1 | 23 November 2026 | Vector file `review-outputs.json` added for SP-REV-5, which had no portable check: full addresses of every length and form, BIP-350 future witness versions, and the whole script of an output with no address. Writing it showed nullroute failing its own row: the screen said "no address (raw script)" without the script, and a future witness version was shown as having no address. Both fixed; the row had said Met |
| 0.1 | 23 November 2026 | Check lines name every vector file that checks the requirement. SP-ENT-7, SP-REV-3, SP-REV-14, SP-REV-23 and SP-REV-25 were checked by vectors their text did not mention; `make conformance` now fails when a Check line or the kit's coverage table leaves one out |
| 0.1 | 29 November 2026 | SP-REV-15 added: a BIP-68 relative lock that consensus enforces MUST be shown for each input that sets one, and none shown where consensus applies none. SP-REV-9 covered `nLockTime` and replaceability only, so a signer could meet every requirement and show a transaction that cannot confirm for a year as merely replaceable, as nullroute did until INV-PSBT-21. Vector file `review-relative-locks.json` added, each case checked against Bitcoin Core's mempool, which refuses exactly the ones whose lock the coin has not yet met |
| 0.1 | 1 December 2026 | One case added to `review-sighash.json` for SP-REV-23: sighash type 0x41, ALL with Bitcoin Cash's FORKID bit, which Bitcoin does not define. Its low five bits read as ALL, and nullroute named it SIGHASH_ALL in the warning that refused it until INV-PSBT-29. SeedSigner and Krux compare the whole value and sign nothing. No requirement changed |
| 0.1 | 11 December 2026 | SP-REV-16 and SP-REV-17 added. A payment to a witness version no soft fork defines SHOULD be flagged as spendable by anyone under today's rules, and MUST NOT be called protected, by a quantum computer or otherwise, while nothing defines it; a coordinator can build one for a draft output type before it activates. An output paying back to a script an input spends from SHOULD be pointed out, since spending put its key on chain. Both are checked by nullroute invariants for now, and out of scope gains a quantum computer |
| 0.1 | 19 December 2026 | SP-SIG-2 and SP-TX-8 added. Before signing a message for an address that keeps its key off chain, a signer SHOULD say the proof gives that key away; beside an xpub, descriptor or quorum export, that whoever holds it can work out every public key it covers. Both are what a quantum computer would need. Checked by nullroute invariants for now; section 6 gains 6.2, and its conformance table is 6.3 |
