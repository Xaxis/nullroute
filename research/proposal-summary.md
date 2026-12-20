# nullroute: summary for a grant application

A plain-language summary for a reader who knows Bitcoin and has
never seen this project. Every number below says where it came from. Numbers
from a command were produced on 23 November 2026, on the tree of the commit
that last changed this file (`git log -1 -- research/proposal-summary.md`).

## Status

- **Pre-1.0.** The version file reads `0.1.0`. Nothing has been released, and
  no image has been signed or published.
- **Unaudited.** Nobody but its author has reviewed the cryptography or the
  code.
- **Where it runs today.** The whole device (signing daemon and touchscreen
  interface) runs on a Mac or a Linux machine with `make dev`. It also builds as
  an SD card image for a Raspberry Pi 4 or 5. CI builds that card on every push
  that touches `provisioning/`, boots it under QEMU, and checks that a copy with
  one byte changed fails to boot.
- **Next milestone: hardware bring-up**, on the maintainer's Pi 5 with the
  official 7 inch touchscreen, flashed from the card CI built. It is what
  exercises the firmware path, the panel, the touch
  controller and the camera.
- **Keep real money off it** until an outside review and hardware bring-up are
  both done. The [README](../README.md#status) says the same.

## What already existed

nullroute builds on published documents and on five signers that already work.
It does not replace any of them.

### Published documents

Status words are each document's own, from the header of the file fetched from
`bitcoin/bips` on 24 September 2026 ([signer profile, section 7](../spec/signer-profile.md#7-normative-dependencies);
[research/00-current-state.md, section 4.1](00-current-state.md#41-published-documents-consulted)).

| Document | Status | What it defines |
| --- | --- | --- |
| BIP-39 | Deployed | Mnemonic words from entropy |
| BIP-32 | Deployed | Hierarchical key derivation |
| BIP-174 | Deployed (1.4.4) | PSBT. Display to the user is optional: "optionally showing this data to the user as a confirmation of intent" |
| BIP-380 to 387 | Deployed | Output descriptors and their checksum |
| BIP-389 | Draft | Multipath descriptor keys |
| BIP-322 | Complete (2.0.0) | Message signing |
| BIP-329 | Draft | Wallet label export |
| BIP-129 | Complete | BSMS multisig setup; points to Blockchain Commons UR for QR transport |
| BBQr (Coinkite) | "Deployed Widely" (its README) | Multi-frame QR, with an eight character header |
| UR (Blockchain Commons) | Its maintainers say its papers "are _not_ standards" | Multi-frame QR with fountain coding |

### Signers that already do this job

From [research/00-current-state.md, section 4.2](00-current-state.md#42-comparison-table),
which quotes each project's source at the revision recorded in
[research/handoff-A.md](handoff-A.md#sources-and-revisions).

| Project | QR transport for PSBTs | Dice | Firmware check |
| --- | --- | --- | --- |
| Coldcard | BBQr, base64, hex | SHA-256 of the ASCII roll string, 99 rolls for 24 words | Factory-signed firmware, secure element checksum |
| SeedSigner (0.8.7) | Reads UR, BBQr and others; writes UR only | Same rule, exactly 99 rolls | Reproducible images, GPG-signed hash file |
| Krux | UR, BBQr and others; replies in kind | Same rule, at least 99 rolls | Signed releases, reproducible build |
| Specter DIY | Base64, UR; no BBQr found | None | Bootloader accepts only signed upgrades after the first install |
| Jade | UR only | None on the device | Only Blockstream-signed firmware runs |

Three things no published document covers, from
[research/00-current-state.md, section 5.2](00-current-state.md#52-where-no-published-document-exists):

1. **How dice become a seed.** Coldcard, SeedSigner and Krux share one rule
   by convention, and it is written down in no BIP.
2. **What a signer must show before it signs.** BIP-174 makes display
   optional. The five projects differ on what counts as change and on what to do
   when a change claim cannot be checked.
3. **What a device must show about the software it runs.** Each project
   uses a vendor signature or a secure element. None, as documented, shows the
   user a number they can recompute from source with coreutils before unlocking.

## What nullroute adds

### A method: code, specs and tests that have to agree

Every module ships with a machine-readable spec. Each spec declares invariants,
and each invariant names the tests that prove it. `make verify` runs five checks
and writes `verification-report.json`. The signing daemon refuses to start
unless that report exists, records a pass, lists at least one check and no
failed one, and names the same `MANIFEST.lock` that is on disk (INV-BUILD-1, five tests in
[`packages/daemon/test/verification-gate.test.ts`](../packages/daemon/test/verification-gate.test.ts)).

Output of `make verify` on this branch:

| Check | Result |
| --- | --- |
| Coverage | 293 of 293 runtime exports of `packages/core` named by a spec |
| Invariants | 439 invariants bound to 1265 tests, each of which ran and passed; 1584 tests in the suite |
| Vectors | 44 of 44 vector files match their pinned hash |
| Differential | 3 modules cross-checked against `bitcoinjs-lib` |
| Integrity | 481 files, root `a09d475328345aa9876d19104e9cb0df216f265de415493e70d3f0aab31a6e98`, and no tracked file under those paths left out |

Totals: 43 specs, 439 invariants. The README badges state the same two numbers,
and `make badges` checks them and every row of this table against
`verification-report.json`.

What this proves and what it does not: the code does what its specs say, on the
inputs the tests use. It does not prove that the specs describe a secure design.
That takes a human reviewer ([docs/VERIFICATION.md](../docs/VERIFICATION.md#what-verification-does-not-give-you)).

### A software identity anyone can recompute with coreutils

Before the PIN is entered, the lock screen shows the manifest root: SHA-256 of
`MANIFEST.lock`, which is plain `sha256sum` output for every tracked file under
`packages/`, `spec/` and `provisioning/` plus the root `package.json` and
`package-lock.json`, sorted under `LC_ALL=C`. Anyone can
recompute it without this project's tools:

```console
$ sha256sum -c MANIFEST.lock
$ sha256sum MANIFEST.lock
$ git ls-files -z package.json package-lock.json packages spec provisioning | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum
```

For this summary the three were run with GNU coreutils 9.4 on Linux, after an
earlier check with macOS `shasum -a 256`. All 442 files
matched, and both roots were the value in the table above.

The screen also says what the number does not prove. It is drawn by the software
it describes, so it catches an accident or a crude substitution, not an attacker
who replaced the code that draws it. Nothing has been released, so there is no
published value to compare against yet
([signer profile, section 4.2](../spec/signer-profile.md#42-what-this-does-not-prove)).

### Dice entropy a user can reproduce by hand

The seed is SHA-256 of the ASCII roll string with no separator and no trailing
newline. The device requires at least 100 rolls, because 99 rolls of a fair die
give 255.911 bits, short of 256. The published worked example
([docs/ENTROPY.md](../docs/ENTROPY.md)) was rechecked for this summary:

```console
$ printf '%s' '1234561234561234561234561234561234561234561234561234561234561234561234561234561234561234561234561234' | shasum -a 256
e56403e8522ddeae1b44a1e8148b1ba4d3b4c626ccf20980056eedcc7e0c0f35  -
```

Signatures are deterministic: RFC 6979 for ECDSA, and BIP-340 with `aux_rand`
fixed to 32 zero bytes. Anyone holding the seed can recompute every signature
byte for byte, and for the six transactions in `sign-deterministic.json`
Bitcoin Core's own code writes the same bytes. The cost is the
fault-injection resistance that random `aux_rand` would add, and the threat
model states that trade.

### A draft signer profile, and a kit to check any signer against it

[`spec/signer-profile.md`](../spec/signer-profile.md) is a draft specification
(version 0.1) for air-gapped signers. It is a proposal. Nobody has adopted it,
including nullroute, which fails parts of it. It has 68 requirements in seven
areas: entropy, pre-signing review, signing, attestation, hardware, transport
and dependencies. No requirement names a board, panel or vendor. Each one names
its check: a vector file, a nullroute invariant, a manual procedure, or
UNTESTABLE with the reason.

[`conformance/`](../conformance/README.md) turns the testable part into
something a second implementation can run:

- **Vectors.** Seventeen JSON files, 168 cases, in
  [`spec/vectors/signer-profile/`](../spec/vectors/signer-profile/SHA256SUMS),
  pinned by a `SHA256SUMS` file that coreutils can check.
- **Expected values from outside nullroute.** Bitcoin Core 31.1 on regtest,
  its Python test framework and its wallet (for signature bytes), the BIP
  texts, `printf | sha256sum`, Coinkite's reference BBQr code plus a real
  Coldcard scan, and SeedSigner's own UR encoder. None was produced by running
  nullroute.
- **A runner.** [`conformance/run.mjs`](../conformance/run.mjs) uses Node
  built-ins only. The signer under test is reached through a small adapter
  module that reports what the signer did; the runner does every comparison and
  parses signed PSBTs, BBQr frames and QR symbols itself.
- **Known failures that expire.** A listed failure that starts passing fails
  the run, so the list cannot outlive a fix.

Another project's signer, written in another language for other hardware, can
claim conformance by passing the vectors. The vectors are JSON and can be read
from any language. The reference runner expects a JavaScript adapter, so a
signer written in something else needs a thin bridge, for example a
subprocess call.

### The kit run against a signer this project did not write

`make conformance-seedsigner` runs SeedSigner's own Python, at commit
`5f321768` (its `dev` branch on 13 November 2026) with embit 0.8.0 installed
from SeedSigner's hash-pinned requirements, against all 158 cases. The bridge
([`conformance/adapters/seedsigner/bridge.py`](../conformance/adapters/seedsigner/bridge.py))
calls the functions SeedSigner's screens call, in their order, and its review
reports only what SeedSigner's screens draw. Result: 78 pass, 60 are listed
findings, and 29 test things SeedSigner does not have (a manifest, BBQr
writing, a bit count on the dice screen). The adapter was written by this
project, not by SeedSigner's maintainers, and has not been checked by them.

| Finding | What it did |
| --- | --- |
| SeedSigner grinds ECDSA nonces for a low R exactly as Bitcoin Core does, and SP-SIG-1 said only "RFC 6979" | Changed the profile: both schemes are allowed, and the signer says which |
| embit signs taproot with no `aux_rand`, skipping BIP-340's mask | Stands: Core cannot reproduce SeedSigner's taproot signatures. Already open upstream: [embit #97](https://github.com/diybitcoinhardware/embit/issues/97) (July 2025) and [embit #155](https://github.com/diybitcoinhardware/embit/pull/155), which adds the zero mask |
| 24 words from exactly 99 rolls | An open question for review (SP-ENT-3) |
| The signed PSBT keeps only the signatures | An open question: whether a signature-only reply meets SP-REV-11 |
| A segwit v0 amount from the witness UTXO alone is trusted, a choice SeedSigner documents and argues | An open question (SP-REV-3) |
| At the previous pin, `088b144e`: a derivation record naming the seed's key was trusted without checking the script, a negative fee could be signed, and a previous transaction was never checked | Fixed in SeedSigner's own `dev` since (SeedSigner #995, #1041, #1060), without contact from this project; those cases pass at `5f321768` |
| A false change claim is refused outright, where the vector asked for it shown as a payment; a foreign UR part is dropped, where the vector asked for the transfer refused | Changed the profile and a vector: refusing is allowed by SP-REV-7, and SP-TX-7's vector accepts either |
| A PSBT whose unsigned transaction has a scriptSig, or is written with a witness, reaches review (SP-REV-1) | A gap from embit 0.8.0's parser, which also fails three of BIP-174's own test vectors. embit's `hardened` branch already fixes it ([`e5e69965`](https://github.com/diybitcoinhardware/embit/commit/e5e69965), October 2026) and passes all 30 |
| An OP_RETURN output is shown as its payload, with no amount (SP-REV-5) | A gap where it carries one: an amount it destroys is shown nowhere. [SeedSigner #1043](https://github.com/SeedSigner/seedsigner/pull/1043), open since September, would show it |
| No screen shows the locktime, replaceability or sighash type | Gaps against SP-REV-8 and SP-REV-9. embit never signs a non-ALL input, so the sighash gap is not a loss |

Each case and the SeedSigner line that decides it is in
[`conformance/known-failures/seedsigner.json`](../conformance/known-failures/seedsigner.json).

`make conformance-krux` does the same for Krux: its MicroPython source at
commit `9180bbc5` (its `develop` branch on 22 November 2026), with embit at the
commit Krux's own submodule pins, run under CPython with the device's C
modules replaced as Krux's own test suite replaces them. Result: 85 pass, 50
are listed findings, and 32 are not run (a manifest, a bit count on the dice
screen, and UR, whose decoder is a C extension). The adapter was written by
this project, not by Krux's maintainers, and has not been checked by them.

| Finding | What it means |
| --- | --- |
| A PSBT with any OP_RETURN output, or paying a bare public key or an undefined witness version, raises a `TypeError` before the review | A gap (SP-REV-5): through the signing flow, those transactions cannot be signed. The kit scores these cases as passes, because the vector allows a refusal. Seen under CPython, not yet on a device. Reported to Krux as [#965](https://github.com/selfcustody/krux/issues/965) on 16 October, before this adapter existed; a fix is open as [#969](https://github.com/selfcustody/krux/pull/969) |
| An input whose derivation record names the wallet's key, in a script that does not use it, is signed with no warning | A gap (SP-REV-24, SP-REV-25), the one SeedSigner fixed in its #1060. Not reported before: a fix with tests is open as [embit #190](https://github.com/diybitcoinhardware/embit/pull/190), on the `hardened` branch Krux pins |
| Taproot signatures use no `aux_rand`, from the same embit code as SeedSigner's | Stands, with the same cause, as measured on embit's Python code. The device signs through MaixPy's own secp256k1 module, which was not run |
| No screen shows the locktime, replaceability or sighash type; change is shown as "1/0", not its full path | Gaps against SP-REV-6, SP-REV-8 and SP-REV-9. A non-ALL sighash is refused at signing |
| Two BBQr transfers with disjoint part numbers complete as one payload, and BBQr is written with encoding `Z` | A gap (SP-TX-5), and a question for the profile, which is stricter than BBQr (SP-TX-4) |
| The two invalid PSBTs from BIP-174 that reach SeedSigner's review are refused | Passes: the embit branch Krux pins checks both, where embit 0.8.0 does not, and all 26 malformed cases pass |

Each case and the Krux line that decides it is in
[`conformance/known-failures/krux.json`](../conformance/known-failures/krux.json).

Several of these gaps were reported upstream by other people before the
adapters existed, and the rows above name those reports. The kit reproduced
them from vectors written for the profile, not for these products; it did not
find them first. Two upstream reports are new. The derivation-record finding
went to embit as a fix, not a report (#190 above). Krux's most active
contributor acknowledged it on 27 November 2026, and a second reviewer did on
29 November after running it through Krux's signing flow. The other is against
nullroute's own dependency: scure-btc-signer's low-R option starts its counter
at 0 where Bitcoin Core starts at 1, so a quarter of its low-R signatures differ
from Core's ([paulmillr/scure-btc-signer#145](https://github.com/paulmillr/scure-btc-signer/issues/145), filed 24 November 2026, with
the Core-computed case from `sign-deterministic.json`). Its author confirmed it
the next day and said a fix is coming. nullroute signs plain RFC 6979 and is
not affected.

The kit holds its own author to the same rules. SP-REV-5, every output shown by
its full address or its script, was checked only by nullroute's tests and a
manual step, and the profile's table said nullroute met it. The portable
vector written for it failed nullroute on 6 of its 10 cases: the review said
"no address (raw script)" without showing the script, and gave no address to
witness versions BIP-350 defines one for. Both are fixed, and the table now
says it had been wrong.

### Saying where a quantum computer would find your keys

Every Bitcoin signature rests on secp256k1, and a large enough quantum computer
running Shor's algorithm would compute a private key from its public key. No
post-quantum output type is active on the network, so no signer can protect a
coin from that today, and nullroute does not claim to. NIST's final transition
report schedules ECDSA to be deprecated after 2030 and disallowed after 2035
under its standards (NIST IR 8547, October 2026, Table 2).

What a signer can do now is tell its user where the keys are exposed, and
nullroute does, each as a specified, tested behaviour:

- The wallet's Export tab says, for each script type, when its keys reach the
  chain: Taproot as soon as coins arrive, the others at the first spend
  (INV-ADDR-7, INV-UI-120). The xpub and descriptor exports say that whoever
  holds them can compute every public key in the wallet, and the multisig key,
  the coordinator bundle and the quorum backup line say it of the quorum
  (INV-UI-125).
- Review points out a transaction that pays back to an address it spends from
  (INV-PSBT-32).
- Before a message is signed with a native segwit, nested segwit or legacy
  address, the screen says the proof gives away that address's public key,
  which the address otherwise keeps hidden until a spend (INV-UI-124). A test
  checks the sentence against the proofs the device makes for every address
  type (INV-MSG-18).
- Review warns on a payment to a witness version no soft fork has defined,
  which anyone can spend until one does, and names BIP-360 for version 2, the
  version its proposed output type uses (INV-PSBT-33). It does not
  refuse, because BIP-350 asks senders to accept higher versions.

[docs/THREAT-MODEL.md](../docs/THREAT-MODEL.md#quantum-computers) says what
would break, what would only weaken (the hashes, and AES-256 at rest), where
public keys become known, and what a user can do now. nullroute will not offer
a post-quantum output type before the network enforces one. Signing releases
with a hash-based signature (SLH-DSA, FIPS 205) beside the classical one is
planned, once releases are signed at all.

## What is done and verified

"Verified" here means a named check passed. It does not mean observed on the
Raspberry Pi, and it does not mean reviewed by anyone but the author.

| Claim | How it is checked | Source of the expected result |
| --- | --- | --- |
| Code, specs and tests agree | `make verify` (run for this summary; output above) | The specs in `packages/*/src/**/*.spec.yaml` |
| BIP-32, BIP-39, BIP-84, BIP-86, BIP-174, BIP-143, BIP-340, BIP-341, BIP-370 and BIP-380 to 386 | `make test-vectors`; `make verify` checks the pins | Vectors from the BIPs, vendored in [`spec/vectors/`](../spec/vectors/bip32.json): BIP-32 vectors 1 to 5, all 24 English BIP-39 vectors, the BIP-84 and BIP-86 addresses, BIP-380's checksums and key expressions, BIP-381 to 386's descriptors, and the PSBT, signing and sighash vectors. BIP-370's version 2 PSBTs are refused by decision |
| Derivation, addresses and signatures agree with a second implementation | `make test-differential` | `bitcoinjs-lib` |
| Signatures are deterministic | `make test-repro` signs one PSBT 100 times | Byte comparison against libsecp256k1 |
| Signatures match an outside implementation, ECDSA and Schnorr | `sign-deterministic.json` in `make conformance`: six transactions, every byte | Bitcoin Core 31.1's test framework and wallet; every signed transaction accepted by Core's mempool |
| The signer profile's testable requirements | `make conformance`: all 168 cases pass, no SHOULD is missed | Bitcoin Core 31.1 regtest, BIP texts, coreutils, Coinkite's BBQr code |
| A wallet can be recovered and spent without nullroute | `make test-recovery-drill` (INV-INTEROP-1) | Bitcoin Core on regtest |
| The manifest root is recomputable | The three commands above | coreutils (`shasum` on macOS) |
| Dice to seed | INV-DICE-1 to INV-DICE-8, and `dice-to-entropy.json` | `printf \| sha256sum`; BIP-39 checked against the Trezor vectors |
| The card image boots, and a modified copy does not | `make image` then `make image-boot-test`, under QEMU (run for this summary: the card booted and started the signing daemon; the copy with one byte flipped reported a corrupted verity block and was rejected) | The kernel's dm-verity mapping in the booted guest, judged on the host from the console log. The kiosk browser needs a display and is not judged, and Raspberry Pi firmware is not exercised |

**The recovery drill** was run for this summary on 2026-12-19 against Bitcoin
Core 28.0 on regtest, the version CI pins, downloaded from bitcoincore.org and
checked against its SHA-256. For p2wpkh, p2sh-p2wpkh, p2pkh and p2tr, each with
and without a BIP-39 passphrase, it derived the wallet from its words with
OpenSSL and Core and matched the device's receive and change addresses, had
Core spend from the descriptors the device exported with the device signing,
then had a Core wallet restored from the words spend the change with no
nullroute code. For a 2-of-3 `wsh(sortedmulti)` and a 2-of-3 taproot quorum it
checked each key against its words, had two devices sign, and had the other
two cosigners spend from their words with Core alone. An earlier version of
the drill, which compared receive addresses only and signed every spend with
nullroute, also passed against Core 31.1.0.

The review rules checked by vectors include: change only when re-derived from
the device's own seed or a registered quorum; the fee computed as inputs minus
outputs, never read from the PSBT; any sighash other than `ALL` or `DEFAULT`
blocks signing; and a segwit v0 input without the transaction it spends blocks
signing until the user overrides, because its amount could be understated
(INV-PSBT-17; BIP-174 describes the attack).

## What remains unverified or known to fail

### Known failures in the conformance run

None. [`conformance/known-failures/nullroute.json`](../conformance/known-failures/nullroute.json)
is empty. Three failures and one advisory were listed here and are fixed:

- **SP-TX-6**, BBQr frames in QR alphanumeric mode: the encoder has an
  alphanumeric path every BBQr frame uses (INV-QR-9).
- **SP-TX-5**, two transfers with disjoint indices joined: a PSBT or
  transaction set that does not join into exactly one is refused (INV-QR-10).
  This is a structural check, not a digest, because BBQr carries no payload
  checksum. Other file types, and a splice that happens to parse, are not
  caught.
- **SP-REV-7** (advisory), a false taproot derivation claim not reported: the
  review reports it as it does the BIP-32 one.

### Not met in the profile's own tables

None now. UR was listed here as unsupported. It is read and written in the
tree with no new dependency (SP-TX-7, INV-UR-1 to INV-UR-5), and written as
`crypto-psbt` rather than the registry's recommended `psbt`, because SeedSigner
and Jade read only `crypto-psbt` ([ur-notes](ur-notes.md)).

### Open items from the earlier reviews ([handoff-C](handoff-C.md), [handoff-D](handoff-D.md))

| Item | State |
| --- | --- |
| SP-TX-5 cannot be fully met from BBQr frames alone | Decided: the assembled payload is validated structurally (INV-QR-10). A digest would need a field BBQr lacks; UR has one, so a UR transfer is told apart exactly |
| BIP-322 variant prefix | Closed. BIP-322 1.0.0 says signers MUST prefix the signature with its variant (`smp`). nullroute now writes it and reproduces the published p2wpkh vector byte for byte, prefix included, against `bip-0322/basic-test-vectors.json` pinned in `spec/vectors/` |
| The override path | Closed. `sign-override.json` asks to sign blocked PSBTs without an override, with one, and without one again; two deliberately broken adapters each fail it (SP-REV-22, `0b94fa5`) |
| Locktime when every input is final | Closed. The review reports such a locktime as ignored, never as a delay (INV-PSBT-20), SP-REV-9 is amended, and a vector carries Bitcoin Core's own mempool acceptance as evidence (`dba42bd`) |
| PSBT version 2 | Closed by decision. Every PSBT BIP-370 publishes is refused at parse with a message asking for version 0 (INV-PSBT-19, `0d8e94f`) |
| Published BIP vectors not included | Closed. BIP-174, 143, 340, 341 and 370, BIP-32 vector 5, BIP-380's key expressions and BIP-381 to 386's descriptors are all in `spec/vectors/`. Running the last three found four bugs, fixed in `09dce4c`. Kinds the device does not derive are asserted case by case ([handoff-D, SP-DEP-1 table](handoff-D.md#bip-vectors-for-sp-dep-1)) |
| Portable vectors for SP-REV-1 and SP-SIG-1 | Closed. SP-SIG-1: `sign-deterministic.json`, from Core's test framework and wallet. SP-REV-1: `review-malformed.json`, from BIP-174's own invalid PSBTs and Core-built coins (`eb3fa7a`) |
| The adapter repeats one piece of UI logic | Closed. Whether a review may be signed is decided once, by `signVerdict` in core, which the signer, the screen and the adapter all call (INV-SIG-11, `48d7db8`) |
| Tools not run | Closed. The vectors were regenerated on Linux with GNU coreutils 9.4 and glibc 2.39; every expected value was unchanged, and glibc's locale order added a third forbidden manifest root (`6a69590`) |

Closed since those handoffs, each by a commit on `main`: segwit v0 input amounts
(SP-REV-3, `8b9272b`), the daemon's start-up refusal and its tests (SP-ATT-6,
`d20a918`), unknown PSBT input pairs dropped at signing (SP-REV-11, `e2cd5d6`),
replaceability computed over every input instead of any (SP-REV-9, `e2cd5d6`),
and the multi-frame PSBT sent as base64 text instead of binary (G1, `a0ed400`).

### Open items from the signer comparison ([handoff-A](handoff-A.md), which numbers its gaps G1 to G9)

- Closed: the reason for reading BBQr `Z` now cites BBQr's receiver
  requirement rather than a Coldcard default it does not have (G5), no source
  cites a document that does not exist (G8, now a check), no build comment
  names a Pi 5 (G9), and `docs/ENTROPY.md` names the dice-only path and where
  compatibility stops (`ad12eff`).
- A 100-roll nullroute seed cannot be re-entered on SeedSigner, which takes
  exactly 99, and a 99-roll seed from Coldcard, SeedSigner or Krux cannot be
  reproduced on nullroute.
- No coordinator has been run against nullroute's QR output. G1 is fixed in
  code and checked against Coinkite's reference joiner, not against a
  coordinator's camera.

### Waiting on hardware bring-up

Everything below exists as code or as a build-time check, and bring-up is what
runs it on a Raspberry Pi.

- The firmware path from power-on to the kernel, which is built and on the card.
- The DSI panel and its touch controller (SP-HW-1, SP-HW-4). The build refuses
  to finish unless the merged device tree enables both.
- The camera, a USB (UVC) webcam. The card carries its driver, udev to load it
  and the kiosk's permission to open it (INV-PROV-30), and none has streamed on
  a Pi (SP-HW-5).
- Layout on the real panel: full addresses (SP-REV-5, SP-HW-2) and the
  read-to-the-end gate before Sign (SP-REV-21) are measured at 800x480 in a
  headless browser only.
- The lock screen as the first screen that accepts input (SP-ATT-1), checked in
  unit tests only, and the dm-verity root read from the live mapping
  (SP-ATT-10), checked in unit tests with the mapping itself exercised under
  QEMU.
- Network interfaces on the running device (SP-HW-6). Radio drivers and
  firmware are removed from the image; the radio chip is still on the board.
- Argon2id cost on the board: not timed on any board (SP-HW-10).
- The hardware RNG read by the daemon's health check. The card gives the node
  to the daemon's group (INV-PROV-36), a rule added after a fact-check found the
  daemon could not have read it.

### Out of scope by design, and not built

No secure element: someone holding the SD card is limited by the passphrase and
Argon2id at 64 MiB and three passes. No signed boot chain (tier 2): an attacker
who rewrites the boot partition controls the numbers the device shows. No
signing key and no published image (tier 0 signing and publishing are planned).
Duress features are planned and not built, and the threat model says they would
buy time against an unsophisticated adversary and nothing more. The image
build reads Debian from one snapshot.debian.org timestamp, so it now depends on
that service rather than on the live mirror standing still. The
full list is in [docs/THREAT-MODEL.md](../docs/THREAT-MODEL.md#out-of-scope).

### Documents that disagreed with the code

The four long documents a user relies on (the verification guide, the user
manual, the threat model and the entropy guide) have been checked against the
code by reading each statement and finding what implements it. On 28 October
the verification guide had 23 statements the code contradicted, and the threat
model check found a real signing-path bug (INV-SIG-13: the signer signed an
input the review showed as someone else's, `54ae16c`). On 20 November the
threat model and entropy guide check found five defects behind the statements,
one a real bring-up bug (INV-PROV-36: the daemon could never have read the
Pi's hardware RNG, `be16af9`). Each was corrected by narrowing the document or
fixing the code, never by widening a claim. The CHANGELOG entries for those
dates list the corrections. The check is not finished: on 23 November the
conformance kit's own README was found misstating which requirements a
vector checks (`7bf23eb`).

Writing this summary in October found four, all corrected in the commit that
added it:
the SD card transport described as available in the README and the threat
model, two stale rows in `spec/signer-profile.md`, the failure count in
`conformance/README.md`, and INV-PSBT-1, which was named in the threat model
and three specs and declared nowhere. It is now declared, with a test that a
transaction mixing an owned and a foreign input is signed only where it is
owned.

## What needs people rather than code

| Need | Why code cannot supply it |
| --- | --- |
| Outside cryptographic and code review | `make verify` proves the code matches its specs. Whether the specs describe a secure design is a human judgement, and so far only the author has made it |
| A second, independent implementation of the profile | Vectors catch a shared mistake only where the expected value came from outside both implementations. SeedSigner's and Krux's code now run against the kit, through adapters this project wrote; their maintainers checking those adapters, and a signer adopting the profile on purpose, are the test of whether it is implementable as written |
| Discussion on bitcoin-dev and Delving Bitcoin | The profile takes positions others may reject: 100 rolls where three products accept 99, a blocking rule for segwit v0 inputs, signatures with `aux_rand` fixed to zero, and a BBQr writer that never compresses, where BBQr permits it and Krux does it. Those need argument from people who build signers and coordinators |
| Coordinator authors testing interoperability | No coordinator has read nullroute's multi-frame QR output with a camera. The kit stands in with Coinkite's reference code, a Coldcard scan and SeedSigner's own UR code, and `spec/interop/` holds 43 real exports from other wallets and Bitcoin Core that nullroute's import is tested against |
| Hardware bring-up | Someone with the board, the panel and the camera has to boot the card, then record what the panel, touch, camera and network interfaces actually do |

## Sources

| Document | What it gives this summary |
| --- | --- |
| [research/00-current-state.md](00-current-state.md) | The comparison with five signers and the published documents, with URLs |
| [research/handoff-A.md](handoff-A.md), [handoff-C.md](handoff-C.md), [handoff-D.md](handoff-D.md) | Decisions, findings and open questions from the earlier workstreams |
| [spec/signer-profile.md](../spec/signer-profile.md) | The draft profile and nullroute's conformance tables |
| [conformance/README.md](../conformance/README.md) | How to run the vectors against any signer |
| [docs/VERIFICATION.md](../docs/VERIFICATION.md) | The manifest recipe, the verification report and the recovery procedure |
| [docs/THREAT-MODEL.md](../docs/THREAT-MODEL.md) | What the device defends against, and the out-of-scope list |
