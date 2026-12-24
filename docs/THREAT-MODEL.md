# Threat model

This document states what nullroute defends against, what it partially defends
against, and what it does not defend against at all. The third list is the
important one.

Read the [Out of scope](#out-of-scope) section before you put money on this
device.

---

## What nullroute is

A signing-only Bitcoin device. It holds keys, displays transactions, and
produces signatures. It has no network stack reachable from outside loopback,
and it moves data across an air gap by QR code. An SD card transport is planned
and not built: nothing in the image mounts removable media.

It is designed to be **one signer in a vendor-diverse multisig quorum**, not
sole custody. The intended deployment is 2-of-3 or 3-of-5 where the other keys
live on hardware from other vendors, and nullroute is the signer you can fully
audit yourself.

Using it for sole custody of a meaningful amount is a use this project does
not recommend and was not designed for. There is no secure element (see
[Out of scope](#out-of-scope)), so a single nullroute holding everything is a
single physical point of failure.

---

## Assets

The seed comes first: its loss means the funds are gone for good. The rest are
ranked by what their loss costs you.

| Asset | Loss means |
| --- | --- |
| Seed / master private key | Total, irreversible loss of funds |
| BIP-39 passphrase | Total loss of the wallets derived under it |
| Signing authority (the ability to make the device sign) | Loss of funds, bounded by quorum |
| Extended public keys and descriptors | Loss of privacy: full transaction graph and balance history |
| Transaction intent (who you are paying, how much) | Loss of privacy, and targeting information |
| The device's integrity claim (manifest root hash) | Loss of the ability to detect any of the above |
| A backup file that carries a seed | Total loss of the wallets in it, under one passphrase rather than under the mnemonic |
| A BIP-85 child seed | Total loss of that child, and it is derivable by anyone holding the parent mnemonic |

The last row is why the verification system exists. If an attacker can make you
believe you are running verified code when you are not, every other defence in
this document is theatre.

---

## In scope: threats the design must defend against

The threats the design must stop, from a compromised random number generator to
leaking nonces and swapped change, and what stops each. Each row names the
invariants behind it. Most are spec invariants bound to
tests that `make verify` requires to pass; a few are enforced by lint, a check
script or the CI recovery drill instead, and the [Invariants](#invariants)
section says which.

| Threat | Mitigation | Invariant |
| --- | --- | --- |
| Malicious or compromised RNG | Dice-only entropy path whose derivation you can reproduce by hand, and an HKDF combiner for dice plus machine entropy that a stuck second source cannot weaken | INV-DICE-1..3, INV-ENT-4 |
| Key exfiltration through signature nonces | RFC 6979 deterministic ECDSA, BIP-340 Schnorr with `aux_rand` fixed to 32 zero bytes, ECDSA signatures checked byte for byte against libsecp256k1 (`make test-repro`), and ECDSA and Schnorr signatures for six transactions equal to Bitcoin Core's (`sign-deterministic.json`, `make conformance`) | INV-SIG-1, INV-SIG-2 |
| Change address substitution in a malicious PSBT | Every change output re-derived from a registered descriptor and compared exactly | INV-PSBT-2 |
| Fee drain | Fee derived from inputs minus outputs and shown in sats, BTC, sat/vB, and as a percentage of spend, with a warning above a threshold (a warning, not a block). A segwit v0 input whose PSBT does not carry the transaction it spends blocks until overridden, because its amount could be understated | INV-PSBT-4, INV-PSBT-5, INV-PSBT-17 |
| Sighash abuse | Any flag other than `SIGHASH_ALL` or `SIGHASH_DEFAULT` blocks signing. The block lifts only for a request that carries an explicit override for that one signature, and nothing stores it. A type Bitcoin does not define is refused even then, as are a set mixed among this device's own inputs and `SIGHASH_SINGLE` with no output at its index | INV-PSBT-3, INV-PSBT-29, INV-PSBT-31, INV-SIG-3 |
| Hidden timelock or RBF state | BIP-125 replaceability, an `nLockTime` that consensus enforces (and one it ignores, said as ignored), and BIP-68 relative locks on inputs, in human terms on the review screen | INV-PSBT-7, INV-PSBT-20, INV-PSBT-21 |
| Signing for a script the wallet does not own | Only inputs whose script the wallet derives are signed, one at a time by index. Every other input is left unsigned, and a transaction with none of ours is refused | INV-PSBT-1, INV-SIG-13 |
| Hostile input parsing (PSBT, QR) | Size limits, parsers that fail closed, published invalid vectors, a memory-safe language, and a seeded mutation fuzz test that checks only that a parser fails with its own error. Not coverage-guided, and no SD card parser exists | INV-PSBT-1, INV-PSBT-24 |
| Network exfiltration | No network code paths at all, enforced by a lint rule and a runtime listener assertion, not by convention. The one listener is a loopback bridge on 127.0.0.1, whose host is a constant | INV-NET-1, INV-NET-2, INV-NET-3, INV-BRIDGE-1 |
| Key material reaching the frontend | The frontend receives xpubs, addresses, descriptors and PSBTs, plus three named exceptions: the mnemonic once at setup so you can write it down, a BIP-85 child mnemonic, and a backup you asked to include the seed, sealed under your passphrase. Asserted against serialized responses | INV-KEY-1 |
| Data remanence in memory | Typed `Secret` wrapper with explicit `dispose()`, tested for zeroization. Its use is enforced by convention and review, not by lint. A sealed store and a seeded backup are written and read with the seed's hex as bytes, never as a JavaScript string, which nothing can clear: a scan of the daemon's own memory after an unlock, a reseal and a seeded backup, then a lock, found thirteen or fourteen copies of it before and finds none now outside the C allocator's heap. Two things remain. node:crypto's AES-GCM decipher frees a copy of each decrypted payload, seed included, without clearing it, two or three after an unlock, which only a cipher whose buffers this code owns would close and that is a new dependency. And a mnemonic typed in, or shown when a wallet is made, is a string in the daemon and in the browser until something overwrites it | INV-KEY-2, INV-STORE-9, INV-STORE-11 |
| Data remanence on disk | No swap, tmpfs for scratch, seed encrypted at rest under Argon2id and AES-256-GCM | INV-KEY-2, INV-STORE-1 |
| A coordinator substituting a cosigner key | Registration re-derives this device's key and refuses a quorum it is not in; fingerprints are displayed, never trusted | INV-MULTI-6, INV-MULTI-7 |
| One key in two cosigner slots | Registration and Build a quorum compare keys by the x coordinate of the public key, so the same key under another spelling, parent, chain code or parity is refused as a repeat. Two different keys a single person holds look like two cosigners to anything, this device included | INV-MULTI-17 |
| Offline guessing of a stolen card | Argon2id at 64 MiB, parameters authenticated so they cannot be weakened in the file | INV-STORE-3 |
| Supply chain tampering | Exact version pins, committed lockfile, `ignore-scripts=true`, an SBOM, and the lockfile inside the manifest root hash. Reviewing each dependency change is a process the maintainer follows, not a check | INV-BUILD-1 |
| Build tampering | Reproducible builds, manifest root hash displayed at boot and comparable against one you compute from the source. Nothing has been released, so there is no published hash to compare against yet | INV-BUILD-1 |
| Casual physical access | Seed encrypted under an Argon2id-derived key, passphrase gate, failed-attempt counter that erases the sealed blob | INV-STORE-1, INV-STORE-4 |
| Operator error | Address verification mode, descriptor checksums, forced scroll-through review, and the wallet fingerprint at unlock. The signing review does not show it | INV-INTEROP-1 |
| Vendor lock-in becoming a loss vector | Every wallet recoverable from the mnemonic and a standard descriptor with third-party software, drilled in CI with test wallets against Bitcoin Core | INV-INTEROP-1 |
| A message signature being replayable as a transaction | BIP-322 signs a transaction pair that cannot exist on chain: `to_spend` references an all-zeros outpoint at index `0xffffffff`, so the signature commits to something no consensus rule will ever accept. The older signmessage scheme, used for legacy addresses, is not a transaction at all: it commits to a fixed magic string and the message, which no sighash algorithm ever produces | INV-MSG-5, INV-MSG-11 |
| A proof of one scheme being accepted as a proof of the other | The signing scheme is chosen from the script type and the verifying scheme from the address, never from a parameter a caller passes, so no request can ask for one and receive the other. A legacy address presented to the BIP-322 verifier is named as the wrong scheme rather than reported as malformed | INV-MSG-12, INV-DAEMON-23 |
| A valid signature by the wrong key reading as a proof | The key is checked against the address before the signature is checked. This matters most in the legacy scheme, where recovery ALWAYS produces some valid public key, so the signature verifying means nothing until the recovered key is shown to produce the address being claimed | INV-MSG-9, INV-MSG-12 |
| An unlocked device being left, with a seed resident in daemon memory | The wallet closes and the seed's buffers are zeroized after ten minutes with nobody touching the screen. Only a touch resets the clock: an IPC request does not, because a screen that polls would otherwise hold the seed open indefinitely. See the section on an unlocked device that has been left for the three things this does not do | INV-IDLE-1, INV-IDLE-2 |
| A message that displays differently from what is signed | Refused rather than signed with a warning, on the review path and on the signing path, before any key is derived. A proof of such a message is refused when checked as well, before its signature is read, so no pass is shown beside text that is not the bytes it covers | INV-MSG-2, INV-MSG-7 |
| A label, or the reference it is filed under, rendering as text it does not contain, beside an amount on the signing screen | Refused rather than repaired, so a file that tried is visible as a skipped line instead of being quietly cleaned up | INV-LABEL-3 |
| A backup file being a second copy of the money that nobody realised was one | Seedless by default; including the seed changes the action and states what it means beforehand and again on the written file | INV-BACKUP-1 |
| Someone who finds the device unlocked writing the seed out to a card | A backup carrying a saved wallet's seed needs the passphrase that wallet is sealed under, checked without counting a wrong one, as renaming it does. A wallet not yet saved has no passphrase to ask for | INV-BACKUP-8, INV-UI-119 |
| A backup's outer document lying about what is inside it | The label, network, seed presence and writing version outside the ciphertext are unauthenticated, and are only shown to describe the file before it is opened. A restore reads all four from inside the ciphertext, so editing the outside changes nothing restored. The envelope's own header (format, version, KDF parameters and cipher) is authenticated as AAD | INV-BACKUP-2, INV-BACKUP-3, INV-STORE-3 |
| A BIP-85 child being treated as independent of its parent | The screen states, beside the words themselves, that anyone holding the parent mnemonic derives every child it has produced, and names rolling dice as the alternative | INV-UI-49 |

### On the exfiltration threat specifically

A signing device that produces randomised signatures can leak your private key
a few bits at a time, through nothing but valid, correctly verifying
transactions. Grind the nonce until some chosen bits of the signature encode
part of the key, publish the transaction, and an observer who knows the scheme
reads the key off the blockchain over a few dozen spends. Nothing on the device
looks wrong, and the signatures are valid.

The defence is determinism. Given the same key and the same message, the
signature must be byte-identical every time, and any third party who has the
seed must be able to confirm it. There is then no free space in the signature to
hide anything in.

This is why `aux_rand` is fixed to zero for Schnorr rather than randomised. BIP-340
permits randomised `aux_rand` and it defends against certain fault attacks, but it
also reopens exactly the covert channel above. For an air-gapped signer that a
user is expected to be able to audit, verifiability is worth more than fault
resistance. This is a deliberate trade and it is stated here because it is a
real one, not a free win.

---

## Partially in scope: mitigated, but do not rely on it

### Coercion

**Not built yet.** Indistinguishable profiles and a wipe PIN are planned for
phase 7 and no part of either exists in the code today. What the device has
right now is a passphrase and a failed-attempt counter that erases the sealed
blob, and that counter is not a coercion defence: anyone holding the card can
copy it first and guess against the copy forever.

This section describes the intended design so the limits are on record before
anything is built, not after.

**It will not protect you from someone who is willing to hurt you.** The source
code of this project is public. Anyone who reads it will know that multiple
profiles are possible, that an apparently empty device may be hiding one, and
that a wipe PIN exists. An adversary who has done ten minutes of research will
simply keep applying pressure.

What it actually buys you is time and plausibility against an unsophisticated
adversary, for example a thief who wants a quick win and moves on. That is a
real but narrow benefit.

When it is built, the device has to say this in the UI and not only here;
today no screen mentions coercion at all. Nothing in the running system uses the
word "duress", because a screen that says "duress PIN" tells the adversary what
to ask for.

**If you are under credible physical threat, give them the money.**

### Device substitution and evil maid

**Not built.** An anti-phishing phrase shown at unlock, derived from the seed
and the passphrase so that a swapped or reflashed device shows different words,
is planned and does not exist. The device name and colour are not a
substitute: they are a plain file on the card that anyone holding it can edit,
and nothing authenticates them.

When it is built, it will work only if you read the words every time, and only
if you noticed and memorised them in the first place. It is a detection aid with
a human in the loop, which means it fails the way humans fail. There is no secure
boot chain in the current design (it is a phase 7 stretch goal), so a
sufficiently prepared attacker who has had the device unattended can replace the
software.

### An unlocked device that has been left

The wallet closes itself after ten minutes with nobody touching the screen, and
the seed's buffers are zeroized when it does, with the limits given under data
remanence in [the threats it defends against](#in-scope-threats-the-design-must-defend-against). Before that existed, a device unlocked to
check one address stayed unlocked until somebody remembered to lock it or pulled
the power, and the screen that displays a mnemonic for backup was one of the
places it could be left.

**What this defends against is the device being left, and nothing else.** It is
worth nothing against somebody standing at the device, who touches the screen
and keeps it open. It is worth nothing against an attacker who takes an unlocked
device and reads its memory in the next few seconds. And it does nothing about
the window itself: for up to ten minutes after you walk away, the seed is in
memory on a device you are not looking at.

It is not configurable. A setting that turns a lock off is a setting worth
attacking, and one stored where it can be read before a passphrase is one an
attacker with brief access to the card could turn off and hand back.

The countdown appears a minute before the deadline, and any touch clears it. The
warning exists because a lock that arrives with no warning is indistinguishable
from a crash, and a security feature that interrupts somebody mid-review is one
they will find a way around.

### Malicious QR payloads

The PSBT and QR parsers enforce size limits, fail closed, and are tested against
published invalid vectors and real coordinator exports. There is no SD card
transport, so there is no SD parser to attack.

Since 1 December 2026 a fuzz test runs with the rest of the suite
(`packages/core/test/fuzz.test.ts`). It takes every PSBT, BBQr part, UR,
descriptor, key file and coordinator export in `spec/`, applies a few random
mutations (bit flips, CBOR head bytes, deletions, duplications, truncations,
splices from another input), and feeds each to the parser that reads it from
outside: PSBT decoding and review, BBQr, UR and its key and descriptor
readers, Specter's numbered frames, Coldcard key files, the descriptor parser
through to derived addresses, and the coordinator importer. It asks one
thing: that each input is read or refused with that parser's own error, never
a `TypeError`, a `RangeError` or a library's message nobody wrote, and that no
case takes more than three seconds of CPU. It found four faults when it was
written, and following one of them found a fifth:

1. The descriptor parser accepted a raw key that is not a point on the curve,
   which Bitcoin Core refuses (INV-DPARSE-14).
2. Registration refused a bare `sortedmulti()` as "not a multisig one"
   (INV-MULTI-5).
3. That refusal, alone among registration's, escaped as the parser's error
   class (INV-MULTI-18).
4. Address derivation passed a quorum that lists one key twice to the script
   builder, which refused it in its own words (INV-DESC-11).
5. The importer's check of a BSMS file's first address let derivation's
   refusals out unwrapped (INV-COORD-13).

None let a quorum be registered: registration refuses a key listed twice
itself (INV-MULTI-17), and refused the rest with a message nobody wrote. The
off-curve key got furthest, accepted by the importer before registration
refused it.

The same day it was extended to message proofs, armoured signed-message blocks
and BIP-329 label files, and there it asks more, because the answer is the
security property: a proof with its signature, message or address edited
must never pass for a message or an address it was not made for
(INV-MSG-17), and a label file edited anywhere must yield only labels the
screen can show as they are (INV-LABEL-8). Its random cases found nothing
there. Writing it, and running the published BIP-322 vectors through what it
calls, found four faults:

1. The verifier showed a pass for a proof of a message holding a direction
   override or an invisible character, a message this device refuses to sign
   because the screen cannot show its bytes (INV-MSG-2).
2. A label's reference was shown on the labels screen unchecked for the same
   characters its label is refused for (INV-LABEL-3).
3. A label file that repeats its labels in reverse order made each repeat
   search every label read before it: a megabyte took seconds on a fast
   machine, with the daemon answering nothing meanwhile (INV-LABEL-7).
4. A P2WSH quorum's proof, which BIP-322's own vectors give in the simple
   variant, was refused as "a full-variant BIP-322 proof" (INV-MSG-16).

A second fuzz test (`packages/daemon/test/backup.fuzz.test.ts`) does the same
for encrypted backups, editing them field by field rather than byte by byte
so its cases get past `JSON.parse`. Edited outside the ciphertext, a restore
must refuse or return exactly what was sealed; sealed by whoever knows the
passphrase, it must refuse or return a network this device knows and a seed
it can derive from (INV-BACKUP-7). It found an unknown sealed network
escaping as the network table's error, and a one-byte seed that restored and
failed at its first derivation in the key library's words (INV-STORE-9).
Reading the reader before fuzzing it found three more: a salt that is not
base64 escaped as the codec's message, the envelope accepted a key
derivation of 1 GiB and sixteen passes where this build writes 64 MiB and
three (INV-STORE-10), and the network table answered to names every object
inherits, so `constructor` was a network (INV-NET-8). The fuzz test catches
the first of those if it comes back, but not the ceiling, which a unit test
holds alone.

A third (`packages/daemon/test/ipc.fuzz.test.ts`) sends every IPC method its
working request with parameters replaced, removed or added, and names that
are not methods, to a daemon with a wallet loaded. It asks for a result or
an error this project raised, within a few seconds of CPU, with no seed or
entropy in any answer (INV-IPC-4). An error whose stack starts inside
`node_modules` counts as a library's words reaching the screen. It found
three faults:

1. The daemon dispatched names every object inherits: `constructor` answered
   with the request echoed back (INV-IPC-4).
2. `labels.export` wrote whatever it was sent; a null failed with a
   `TypeError` and an entry the importer skips went into the file
   (INV-LABEL-9).
3. An address index past the unhardened range failed in the key library's
   words, for single keys and quorums (INV-ADDR-5, INV-DESC-12).

Writing it also showed the requests the INV-KEY-1 search sends carried a
descriptor with a stale checksum, so that search had never reached a
multisig method's body. It does now. An error this project raises that
quotes a library's message, as an undecodable PSBT does, passes this test:
that wrapping is a choice, not a fault.

A fourth (`packages/daemon/test/sign.fuzz.test.ts`) signs through the call
the screen makes. Its PSBTs spend every kind of input the wallet owns, a
registered quorum's among them, beside a stranger's input and this wallet's
keys under scripts it does not derive. Fields are deleted, copied between
inputs or added, and amounts, scripts, sequences, the locktime and sighash
types replaced. It asks that the PSBT handed back hold every key-value pair
the one sent in held, unchanged, and add only signatures under this
wallet's keys on inputs that spend a script the wallet derives, read by a
reader in the test rather than the library that wrote it; that the same
bytes sign the same way twice; and that nothing the review holds is signed
without the override (INV-PSBT-28). A signer made to sign whatever holds its
key, as this one did before INV-SIG-13, or to rewrite a sequence, fails it.
So does one that writes over a signature the file already held, which this
one did. A review of the test found that it never planted a signature under
the wallet's own keys, and that the key library wrote a taproot key-path
signature over whatever the file held there. The test plants them now, and
signing refuses rather than replace one (INV-PSBT-28). Its refusals found
three things the user was told wrongly:

1. A sighash value Bitcoin does not define was named for its low five bits,
   so 0x41, Bitcoin Cash's FORKID bit on ALL, was called SIGHASH_ALL and said
   to commit to every output in the warning that refused it, and the
   warning offered an override the key library then refused. Its warning is
   now final: no override is offered and none is honoured (INV-PSBT-29).
2. An input stating no sighash followed by one stating NONE was not a mixed
   set, and the transaction was described as SIGHASH_NONE; in the other
   order it was (INV-PSBT-3).
3. An owned input the key library would not sign was refused in the
   library's words after a guess that the transaction belonged to another
   wallet, nearly always wrong for the screen. Its replacement named two
   causes, and the review found a SIGHASH_SINGLE input with no output of its
   own fitting neither. That is refused in this device's words now, and
   other refusals quote the library alone (INV-SIG-14).

None led to a signature the review did not show: the key library refused
each. It runs 300 cases in CI, as the others do.

Know its limits. It is a mutation fuzzer built on fast-check, the
property-testing library the entropy tests already use, and not a
coverage-guided one such as libFuzzer or AFL: it reaches what small changes to
real inputs reach, and nothing steers it toward code those leave alone. A
failure is shrunk to the fewest edits that still fail. The seed is pinned, as
for every property test here, so a failure repeats, which also means CI runs
the same 300 cases per target every time; wider runs are local (`FUZZ_RUNS`,
`FAST_CHECK_SEED`). It does not check that a refusal is the right one, which
the other tests do.

It used to credit removable media being mounted `noexec,nosuid,nodev` as well.
Nothing in this repository mounts removable media for a payload: there is no
automount, no udev rule that mounts removable media and no mount unit, and the
daemon contains no mount call and is forbidden the syscall group. The mounts
that do carry some of those options are the `/tmp`, `/var/tmp` and `/run`
tmpfs mounts and the boot partition, none of which is where a payload arrives.
The state partition that holds the wallet is mounted `nosuid,nodev`, and only
from the disk the verified system booted from: until 20 November 2026 the
script took the first partition named "state" on any disk, USB included.

It is not a proof. These are hand-written parsers in a memory-safe language
processing attacker-controlled input, and the honest claim is "defensively
written and tested against hostile vectors", not "cannot be exploited".

---

## Out of scope

nullroute does **not** defend against any of the following. If your threat model
includes one of them, this is the wrong device.

**No secure element.** This is the most important line in this document. The
seed is encrypted at rest with AES-256-GCM under a key stretched from your
passphrase by Argon2id at 64 MiB and three passes, and that is all. An attacker
holding the SD card is limited only by your passphrase strength and that cost.
The time per guess has not been measured on a Pi, and an attacker would not use
one: native Argon2id on their own hardware is faster than this device's
JavaScript, and the 64 MiB each guess needs is what limits how many run at once.
A short numeric PIN does not survive that. There is no
tamper-resistant chip rate-limiting them, no key that never leaves hardware, and
no self-destruct. A Coldcard or a BitBox02 is genuinely better than nullroute on
this specific axis, and that is exactly why the recommended deployment is a
multisig quorum that includes one of them.

**The retry counter is not a defence against a stolen card.** The device erases
its wallet after ten consecutive failed unlocks. That stops a person who picks
up a running device and starts guessing, and nothing else. The counter has to be
readable before the passphrase is known, so it cannot be authenticated: anyone
holding the card can reset it, or copy the sealed blob first and guess against
the copy indefinitely, with no counter involved at all. On the device itself,
each attempt is counted on the card before it is tried, so pulling the power
after a wrong answer, or a card too full to take the count, buys no guess
(INV-STORE-4). Treat the ten attempts as protection against a passer-by, and
the passphrase as protection against everyone else.

**Erasure is not secure erasure.** Erasing a wallet removes its sealed blob and
then overwrites the bytes it held in place, and syncs them. Every write that
replaces the blob, a passphrase change included, overwrites the copy it
replaced, and so does moving a wallet out of the single-wallet layout
(INV-STORE-12). That reaches the blocks the filesystem keeps: read through the
filesystem, or the partition block by block, the card has noise where the
ciphertext was. It does not reach the card's own flash. An SD card's controller
puts each write somewhere new and can keep the old data until it reuses that
space, and only a direct flash read, out of scope below, gets at it. Copies an
earlier build replaced are not reached either, and a copy of the card made
before a passphrase change still opens with the old passphrase. The property
being relied on is that what was written was encrypted before it reached the
card, not that it was destroyed afterwards.

**Sophisticated physical attack on the SD card or the SoC.** Chip decapping,
glitching, cold boot attacks, and direct flash reads are all out of scope.

**Side channel attacks against the Pi.** Power analysis, electromagnetic
emissions, acoustic, and timing attacks against the hardware are not defended
against. The Pi was not designed for this and neither were we. That includes
unlock timing: a correct and an incorrect passphrase take different paths after
the key derivation, and nothing equalises them. Fixed-cost unlock is planned
for phase 7 (INV-DURESS-2) and is not built.

**A compromised host OS image installed before first boot.** If the image you
flashed was already backdoored, the manifest hash it displays is whatever the
backdoor wants it to say. The application verification system defends the
application, and it cannot bootstrap trust in the thing that runs it.

[Building a device](VERIFICATION.md#building-a-device) states how far each
tier gets:

- **Tier 0** (phase 2) makes the image reproducible and checkable before
  flashing and after reading the card back. What exists today: `make image`
  writes the image, its root hash and a `SHA256SUMS` over both, and `make
  image-repro` builds it twice and compares. Signing and publishing are planned:
  no signing key exists, nothing is signed, and no image has been published. So
  today tier 0 answers "was the build honest" only for an image you built
  yourself. CI's unsigned images are for bring-up, so no published image exists
  to ask "was it tampered with" about.
- **Tier 1** (phase 3) puts the system partition under a dm-verity hash tree and
  shows its root hash at boot. Read carefully: **on its own this moves the gap
  rather than closing it.** Without a signed boot chain, an attacker who
  rewrites the boot partition supplies their own root hash and their own
  initramfs, and the device displays whatever number they chose.
- **Tier 2** (phase 7) is what actually closes it, by chaining the verity root
  hash into a boot image the silicon verifies. It burns one-time fuses, cannot
  be undone, and rests on a closed-source BootROM that nobody outside Raspberry
  Pi can audit. It will never be the default.

Until tier 2, treat the operating system as trusted-by-assumption. The usual
answer would be to build the image yourself or verify a signature on a
published one. The first is available now and the second is not: `make image`
builds a flashable card and prints its checksums, `make image-repro` builds it
twice and compares, and nothing has been published, so there is no signature to
check.

**Evil maid attacks, absent secure boot.** See above. Tier 1 makes an
unsophisticated modification visible to a user who reads the boot screen. It
does not defeat an attacker who also rewrites the boot partition.

**A determined adversary with unlimited time, you in custody, and knowledge of
this codebase.** Nothing in this repository helps you here. Duress profiles will
not help you here either, when they exist.

**Malicious hardware in the supply chain.** The software is pinned by hash in
the lockfile the manifest covers. Nothing here can check that your Pi is a real
Pi.

**Your own operational security.** Photographing your seed, typing your
passphrase into a phone, storing a backup in cloud storage, or telling someone
how much bitcoin you own are all outside what any device can fix.

---

## Quantum computers

A large enough quantum computer running Shor's algorithm would compute a
secp256k1 private key from its public key. Every Bitcoin signature today,
nullroute's included, rests on that being infeasible. No such machine is known
to exist, estimates of when one might range from years to never, and this
document takes no position on the date. NIST does not wait for one: its final
transition report schedules ECDSA, with every other quantum-vulnerable
signature algorithm, to be deprecated after 2030 and disallowed after 2035
under its standards ([NIST IR 8547](https://csrc.nist.gov/pubs/ir/8547/final),
October 2026, Table 2).

This section says what such a machine would break, where your keys are exposed
to it, what nullroute does about it, and what it does not.

### What would break, and what would not

| Primitive | Used here for | Against a quantum computer |
| --- | --- | --- |
| secp256k1, ECDSA and Schnorr | Every key and every signature | Broken. The private key follows from the public key. |
| SHA-256, HMAC-SHA-512 | Dice entropy, BIP-32 derivation, the manifest | Weakened, not broken. Grover's algorithm square-roots a brute-force search, and 256 bits leaves 128. |
| AES-256-GCM under Argon2id | The sealed seed on the card | Weakened, not broken. NIST puts AES-256 in its highest post-quantum category (NIST IR 8547, Table 1). Your passphrase stays the weak point, as it is today. |

So the encryption at rest is not where the exposure is. Do not read that as
"the backup is quantum-proof": the seed it protects still derives secp256k1
keys, and a key is only as safe as the moment its public half becomes known.

### Where your public keys become known

- **Taproot (P2TR) outputs.** The output script is the public key, tweaked. It
  is on chain from the moment the coins arrive, for as long as they stay.
- **SegWit v0 and legacy outputs** (P2WPKH, P2SH-P2WPKH, P2PKH, and P2WSH
  multisig). The output commits to a hash of the key or script. The keys appear
  in the transaction that spends it, first in the mempool and then on chain.
  Coins still sitting at an address whose key has appeared are exposed from
  then on.
- **Extended public keys and descriptors.** Anyone holding an xpub can compute
  every public key in that account, spent or not. BIP-360's own text says so:
  "Extended public keys... and wallet descriptors also reveal quantum vulnerable
  public key information." Every watch-only wallet, coordinator, cloud backup
  and support ticket you have given one to holds that.
- **Reused addresses.** One spend exposes the key for everything else paid to
  that address.
- **Message proofs.** A BIP-322 proof for a native or nested segwit address
  carries the address's public key, and anyone holding a legacy signmessage
  signature and its message recovers the key from them. Proving you control
  such an address shows its key to whoever gets the proof, before any spend
  has. A taproot proof adds nothing: the address is already the key.

### What nullroute does about it

Nothing that protects a coin. It signs with secp256k1 because that is the only
thing Bitcoin accepts: no post-quantum output type is active on the network.
What it does is tell you where your keys are exposed. The wallet screen's
Export tab says, beside the script type you choose, when that type puts each
address's key on chain (INV-ADDR-7, INV-UI-120). The descriptor and xpub
exports each say that whoever holds them can compute every public key in the
wallet, and the quorum's exports (this device's multisig key, the coordinator
bundle and the quorum line offered for backup) say the same of the quorum
(INV-UI-125). Review points out an output that pays back to an address the
transaction spends from, because the spend puts that key on chain if it was not
there already and the coins paid back stay at it (INV-PSBT-32). Before you sign
a message with a native segwit, nested segwit or legacy address, the message
screen says the proof gives away that address's public key (INV-UI-124), and a
test holds the sentence to the proofs the device makes, for every address type
(INV-MSG-18).

Two proposals are in the BIPs repository, both in Draft status:
[BIP-360](https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki)
(Pay-to-Merkle-Root, a Taproot-like output with the key path removed, which
protects coins whose key has not appeared but adds no post-quantum signature
yet) and [BIP-361](https://github.com/bitcoin/bips/blob/master/bip-0361.mediawiki)
(a plan to migrate and eventually sunset legacy signatures). A third, SHRINCS,
a hash-based signature scheme, was opened as
[BIP-363](https://github.com/bitcoin/bips/pull/2407) on 10 December 2026 and is
still a pull request; it defines the signatures and no way to use them on
chain. nullroute will not offer an output type before the network enforces it,
because coins sent to a script nobody enforces are protected by nothing. Review says the same when a
transaction pays one: an output to a witness version no soft fork this
software knows of defines is a warning, and for version 2, the one BIP-360
proposes, the warning names it (INV-PSBT-33). It is not a refusal, because
BIP-350 asks senders to accept higher versions so an activation works without
waiting for every signer, and the device cannot know whether one has.

Planned, not built:

- Signing releases with a hash-based signature (SLH-DSA, FIPS 205) beside the
  classical one, once releases are signed at all. None is signed today.

### What you can do now

- Do not reuse addresses.
- Share an xpub or descriptor only with software that needs it, and count each
  copy as an exposure.
- Count a message proof the same way: whoever gets it has that address's key.
- For savings you will not touch for years, a SegWit v0 address (P2WPKH, or a
  P2WSH quorum) keeps the keys off chain until you spend, where Taproot puts
  one on chain at once. This is a trade, not a free choice: Taproot spends are
  smaller and more private, the protection ends the moment you spend, and a
  machine fast enough to work inside the time a transaction waits in the
  mempool defeats it anyway. Reasonable people weigh it differently.

---

## What the air gap does and does not do

### What crosses, and in which direction

| Direction | What | Carries |
| --- | --- | --- |
| Out | Extended public keys, addresses, output descriptors | Nothing secret |
| Out | Signed transactions | Nothing secret |
| Out | A backup, if you choose to include the seed | The seed, encrypted under the backup's passphrase |
| In | Unsigned transactions (PSBT) | Untrusted |
| In | Output descriptors and coordinator setup files | Untrusted |
| In | Addresses to check | Untrusted |

Nothing carrying a private key crosses unencrypted. The seed is shown once at
setup and written down by you, on paper. A backup can hold an encrypted copy if
you ask for one, it leaves as a QR code like everything else, and the device
says what it holds in those words before it writes anything.

### What it stops, and what it does not

The air gap stops one thing: a remote attacker reaching your keys over a
network. It is very good at that, because the image carries no network
drivers, firmware or services. The radio chip is still on the board, so this
holds only while the image is the one you checked; see
[the assumptions](#assumptions-the-design-makes).

It does not stop:

**A malicious transaction.** Everything arriving is chosen by whoever built it.
A PSBT can name any output, any amount, any fee. The gap does not review it and
neither does the transport. That is what the signing screen is for, and it is
why this device shows you the whole transaction and makes you look at it.

**A malicious address on the other screen.** If the machine that built the
transaction is compromised, the address it shows you and the address in the
transaction are both chosen by the attacker. What defeats this is checking the
address on the device, which re-derives it from your seed rather than comparing
two things an attacker controls.

**A compromised device.** If the code on the Pi is not the code you think it is,
nothing about the transport matters. See [Verification](VERIFICATION.md).

**Someone watching the screen.** A QR code is a picture. A camera pointed at the
device sees everything the device shows, which includes your extended public key
and therefore every address you will ever use. It does not include your seed.

**Someone with physical access.** See [Out of scope](#out-of-scope),
which is specific about this and about how little any of it helps against a
determined adversary who has the device and has you.

---

## The trust boundary between the signer and the wallet layer

nullroute is designed around two assurance tiers. One of them exists.

`packages/wallet` has not been written, phase 5 has not been opened, and the
verifier reports the literal `signer`, so there is nothing to distinguish and
the lock screen does not distinguish it. This section described the boundary in
the present tense, which is the wrong tense for a boundary with one side. What
follows is the design the phase ordering exists to protect, and INV-WALLET-1 is
enforced today by a lint rule in the direction that can be enforced without the
second package.

**Tier 1, the signer** (`packages/core`, `packages/daemon`, `packages/ui`) is
small on purpose. Every parser and every branch that runs near a private key is
a place where a bug becomes a loss. This tier is verified to the standard
described in [Verification](VERIFICATION.md), and it is what a default build contains.

**Tier 2, the wallet layer** (`packages/wallet`) adds UTXO tracking, coin
control, and transaction construction. It roughly doubles the code on the
device, and most of that new code processes attacker-influenceable data: UTXO
snapshots, labels, and transaction history that arrived across the air gap from
a machine that is on the internet.

That is an acceptable trade only because the boundary is enforced rather than
promised:

1. `packages/wallet` may import from `packages/core`. Never the reverse. A lint
   rule enforces the direction and CI tests it. (INV-WALLET-1)
2. The wallet layer proposes transactions. It cannot sign them. Signing is
   reached only through the same review and confirmation path as an externally
   supplied PSBT, with no shortcut for self-constructed transactions.
   (INV-WALLET-2)
3. Removing `packages/wallet` from the build yields a fully functional signer
   with no code changes anywhere else, and changes the manifest root hash so you
   can prove which one you are running.
4. Wallet-tier invariants are about correctness and clarity. Key-safety
   invariants live in core and hold regardless of what the wallet layer does.

If you want the smallest attack surface, run a default signer-only build and
keep your wallet software on a separate machine.

---

## Assumptions the design makes

The design assumes, among other things, that its hashes and curve are unbroken,
that Argon2id makes a passphrase attack expensive, that the libraries it uses are
correct, and that you read the screen. Each is stated here so it can be
challenged:

- SHA-256, HMAC-SHA-512, and secp256k1 are not broken. secp256k1 would fall to
  a large enough quantum computer, and none is known to exist: see
  [Quantum computers](#quantum-computers).
- Argon2id with the configured parameters makes an offline passphrase attack expensive
  enough to matter. This assumption weakens over time as hardware improves, and
  it is worthless if your passphrase is short.
- The audited implementations it depends on (`@noble/*`, `@scure/*`) are correct.
  We cross-check derivation, address generation, and signing against
  `bitcoinjs-lib` as an independent implementation, which catches disagreement
  but would not catch both being wrong in the same way.
- The user reads the screen. Every display-based defence in this document
  assumes this, and it is the assumption most likely to be false.
- The kiosk browser draws what the frontend sends it. The daemon builds the
  review and the browser draws it, so keeping keys in the daemon limits a
  compromised browser to what the daemon hands it (the mnemonic at setup among
  it), and does not stop that browser drawing a review that is not the
  transaction being signed. Chromium is Debian's package, under the
  dm-verity tree with the rest of the system partition.
- The Raspberry Pi's radios stay off once their drivers, firmware and packages
  are removed from the image (INV-PROV-13). The radio hardware is still on the
  board, and nothing disables it at the device tree level.
- On a Pi 5, Raspberry Pi's kernel is what its archive says it is. The Pi 4
  boots Debian's kernel. The Pi 5 boots Raspberry Pi's 6.18.50, because no
  other kernel drives the official 7 inch panel there: the panel sits behind
  RP1's DSI block and mainline has no driver for it. That adds a second
  organisation to trust. The package is pinned by SHA-256 to the digest in
  Raspberry Pi's signed archive index as read on 27 October 2026, so a
  substituted download fails the build. Its binary has not been rebuilt from
  source here, and Raspberry Pi has not shown its kernel builds reproducible.
  Debian's kernel is pinned the same way and not rebuilt here either.

---

## Invariants

The security-critical invariants, each with what enforces it. The full list
lives in the spec files and is checked by `make verify`.

Every row here is enforced unless it is marked *Planned*, which means the
design is on record and nothing implements it yet. Most rows are spec
invariants bound to tests. INV-NET-2, INV-ENT-7, INV-UI-102 and INV-WALLET-1
are enforced by lint, INV-NET-3 by `make device-csp`, and INV-INTEROP-1 and
INV-INTEROP-2 by the recovery drill in CI. A
planned invariant is a statement about a future build and protects you from
nothing today. `make invariant-claims` checks that this page and the spec files
agree about which is which, so a row cannot quietly become a promise the code
does not keep.

| ID | Statement |
| --- | --- |
| INV-NET-1 | The daemon binds only to a Unix domain socket or `127.0.0.1`. No listener exists on any external interface. |
| INV-NET-2 | No source file imports `http`, `https`, `net`, `dgram`, `dns`, or `fetch` outside an allowlisted loopback IPC layer. Enforced by lint. |
| INV-NET-3 | The frontend CSP is `default-src 'none'` and `connect-src 'self'`, so nothing can be fetched from anywhere. No CDN, no remote fonts, no telemetry. Two narrower allowances exist, and `make device-csp` fails on any other: `'wasm-unsafe-eval'` in `script-src` for the QR decoder, and `data:` in `img-src` for the codes this device draws. Neither can reach the network. The camera preview needs no grant, because a camera stream assigned to a video element fetches nothing. |
| INV-BRIDGE-1 | The loopback bridge that serves the kiosk browser binds `127.0.0.1` and nothing else. The host is a constant in `packages/daemon/src/bridge/server.ts`, not a parameter, so no caller and no environment variable can widen it. It exists because a page in a browser speaks HTTP and cannot open a Unix socket. Not numbered INV-NET-4: that id is taken by a `core` invariant about Bitcoin network version bytes, which is a different meaning of the word sharing the same prefix. |
| INV-KEY-1 | Private key material and seed bytes never leave the daemon process, with three named exceptions: `seed.reveal`, which shows a mnemonic only between generation and confirmation and never for a seed loaded from storage; `bip85.derive`, which returns a hardened child mnemonic because writing it down is the point of BIP-85, capped per unlock; and `backup.create` with `includeSeed`, which seals the seed under a caller-chosen passphrase, needs a saved wallet's own passphrase first (INV-BACKUP-8), and says so in its response. |
| INV-KEY-2 | All buffers holding secrets are zeroized after use, through a typed `Secret` wrapper with explicit `dispose()`. |
| INV-SIG-1 | Every ECDSA signature uses RFC 6979 deterministic nonces. Every Schnorr signature uses BIP-340 with `aux_rand` set to 32 zero bytes. |
| INV-SIG-2 | The same seed and the same PSBT produce byte-identical output, confirmed against an independent implementation. |
| INV-PSBT-1 | The device signs only inputs whose script it derives from its own seed or a registered quorum. Any other input is left unsigned, and a transaction with none of ours is refused. |
| INV-SIG-13 | Only inputs the daemon names as owned, each with its key's path, are signed, one at a time, and an owned input that key cannot sign is an error. Until 28 October 2026 the signer signed every input whose script contained the key, including one the review had shown as someone else's. |
| INV-PSBT-2 | Any output not provably derivable from a registered descriptor at a known change path is displayed as an external payment. |
| INV-PSBT-3 | Any sighash flag other than `SIGHASH_ALL` or `SIGHASH_DEFAULT` blocks signing, including every ANYONECANPAY variant and a mixed set. A request may override a blocking warning for that one signature; nothing stores the override (INV-SIG-3). A type Bitcoin does not define is refused under the override too (INV-PSBT-29), and so are a set mixed among this device's own inputs and `SIGHASH_SINGLE` with no output at its index. The sighash the screen names is the one this device's inputs ask for (INV-PSBT-31). |
| INV-BUILD-1 | The daemon starts only on a passing verification report that names the SHA-256 of the `MANIFEST.lock` beside it. The report is produced by `make verify` at build time, not re-run at boot. On failure the daemon exits, and the screen shows that the daemon is not reachable rather than the verification error. |
| INV-ENT-7 | No file in `packages/core` or `packages/daemon` calls `Math.random()`, and the frontend calls neither it nor `crypto.getRandomValues()`, so the frontend generates no randomness. It does carry the dice rolls to the daemon, which does all hashing and derivation. Enforced by lint. |
| INV-UI-102 | A verdict field that crossed the IPC boundary is compared to `true` rather than read for truthiness, so a value that is not a boolean reads as no. Enforced by lint on the frontend, where responses are cast to an interface without being checked. |
| INV-WALLET-1 | `packages/wallet` may import `packages/core`, never the reverse. Removing it leaves a functional signer. |
| INV-WALLET-2 | *Planned, phase 5, not enforced today.* The wallet layer proposes but never signs. `packages/wallet` does not exist yet, so there is nothing to constrain. |
| INV-INTEROP-1 | Every wallet is fully recoverable from the BIP-39 mnemonic plus a standard descriptor, with third-party software and no nullroute code. Drilled in CI against a real Bitcoin Core on regtest for p2wpkh, sh(wpkh), p2pkh and p2tr, each with and without a BIP-39 passphrase: the drill derives each wallet from its words with OpenSSL and Core and requires the device's receive and change addresses, Core spends from the descriptors the device exports, and then a Core wallet restored from the words spends the change with no nullroute code. And for a 2-of-3 quorum, both `wsh(sortedmulti)` and taproot `tr(NUMS, sortedmulti_a)`, with three distinct seeds whose keys are checked against their words, where two separate devices sign in sequence. The words are published test vectors the device imports. |
| INV-INTEROP-2 | A quorum is recoverable from its descriptor, which mnemonics alone cannot replace. The drill asserts that one signature does NOT finalise a 2-of-3, so a threshold that silently became 1 fails the build rather than shipping, and that two cosigners other than the two that signed can spend from their words and the descriptor with Core alone. |
| INV-MULTI-6 | A multisig descriptor in which this device holds no key is refused at registration, rather than producing a wallet that can receive and never spend. |
| INV-MULTI-7 | Quorum membership is decided by key material. A key origin claiming this device's fingerprint does not make a stranger's key ours. |
| INV-STORE-1 | A seed is never written to disk in a form readable without the passphrase. |
| INV-STORE-2 | A wrong passphrase fails authentication and returns nothing. It never produces plaintext. |
| INV-STORE-3 | The key derivation parameters are authenticated, so editing them in the file breaks the open rather than weakening the next guess. |
| INV-STORE-4 | Consecutive failed unlocks are counted, and passing the limit erases the sealed blob before the error is raised. |
| INV-STORE-5 | A store is never left half written and an existing wallet is never silently overwritten. |
| INV-IDLE-1 | Only a touch resets the idle clock. Any other IPC request, however many arrive, leaves the deadline where it was. |
| INV-IDLE-2 | A request arriving after the deadline finds the wallet locked and the seed's buffers zeroized, not merely unreachable. |
| INV-IDLE-3 | Remaining time never reads as more than the window and never reads as negative, whatever the system clock does: the window is timed on a monotonic clock, and a clock that runs backwards locks. |
| INV-DURESS-1 | *Planned, phase 7, not enforced today.* The encrypted store does not reveal how many profiles exist or which slots are in use. |
| INV-DURESS-2 | *Planned, phase 7, not enforced today.* Unlock latency is independent of which PIN was entered and whether it was correct. |

---

## Reporting a vulnerability

Report it privately, as the [security policy](../SECURITY.md) describes. Please do not
open a public issue for anything that affects key material or signing.
