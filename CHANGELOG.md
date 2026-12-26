# Changelog

Milestones, newest first. Each line names something you can check in the
repository at that date: a test, a vector file, a command, or a document.
Nothing has been released yet, so there are no version numbers here; the first
tagged release will start them.

The full history is `git log`. This file is the part of it worth reading
first, and the website's status page renders it.

The first sentence of each entry says what is true now, because the website
shows it alone: an entry that opens with the bug reads there as a bug still
open. An entry that names nullroute.diy is about the website and stays off its
status and home pages, and so does one that opens "The test suite", which
is about the harness rather than the device.

## December 2026

- **2026-12-25** embit's `hardened` branch, the one Krux pins, carries this
  project's fix for a signer that signs with any key a derivation record
  names, even in a script that does not use it: jdlcdl merged embit #190 on
  23 December. The embit commit Krux ships does not include it yet, so the
  conformance kit's Krux result is unchanged. scure-btc-signer #145, the
  low-R counter, is confirmed and still open.
- **2026-12-25** nullroute.diy's front page is what the device is and three
  steps to one: try it on your computer, with the install chapter's own
  commands, build one, and check its manifest root. Every other page is a
  page of the docs, with the sidebar, crumbs, On this page and Previous and
  Next: the status page, the profile overview, about and contact, and two
  new pages that hold what the front page used to, Before you use it (the
  five limits) and Specifications. The parts list with prices and the
  exploded drawing moved to the install chapter's What you need, which had
  sent readers to the README for them. The header names four places.
- **2026-12-23** The device's QR decoder is zxing-wasm 3.1.9, on ZXing-C++
  3.2.2, which carries the upstream security fixes of 3.2.0; every code it
  reads still passes through the same parsers and their refusals. Vite, the
  frontend's build, is 8.4.4, and two clean builds of the frontend are
  still identical.
- **2026-12-23** The device signs with `@noble/curves` 2.5.0, `@noble/hashes`
  2.5.0 and the `@scure` 2.5 libraries, one copy of each, and every package
  its source imports is now declared at an exact version (`make
  declared-deps`). Core had signed messages with `@noble/curves` without
  declaring it, so the curve library moved only when `@scure` moved it.
  Read before taking: the 2.5 releases change types and speed, harden HMAC
  and point decoding, and keep ECDSA's default of no extra entropy and the
  zero `aux_rand` this device passes. The BIP vectors, the differential
  suite against bitcoinjs-lib, the conformance kit and two clean builds
  agree.
- **2026-12-20** Every section of nullroute.diy's front page ends with its
  links in the same place, bottom left, where they had sat in either column
  or under a table, and on a phone the drawing's width figure no longer
  touches detail A. Its specification table says which invariants are bound
  to tests, and that the recovery drill (INV-INTEROP-1) is enforced in CI
  rather than declared in a spec.
- **2026-12-19** The build comes to roughly $205 to $245, and the parts list
  on nullroute.diy and in the README gives each part's price: Raspberry Pi's
  rise of 1 April 2026 put $25 on each 4GB board, which the old $180 to $200
  left out. The list says Touch Display 2 is for a Pi 5, because the card
  sets up only the 7 inch panel on a Pi 4. The results table splits each
  signer's known failures into gaps and differences of position, and leads
  its totals with the gaps: SeedSigner's 61 known failures are 44 gaps and
  17 cases that follow only from a position the page lists as disputable,
  such as 100 dice rolls or every address in full. Signing a transaction
  shows its five steps before its screens, the status page lists changes to
  the device and leaves the test harness out, spec ids no longer break at
  the hyphen on the profile page, a chapter page lists each section once,
  wide docs tables take the column's width, both build links go to the parts
  list, and the signing step names the box it skips.
- **2026-12-19** The review names the wallet that signs in full, where the
  header shortened it to "Cold storage, three of...". The lock screen and
  Check this device say to compare the root with `sha256sum MANIFEST.lock`
  and that the build is unreleased, where they pointed at a published
  release that does not exist. When the signing daemon is not running, the
  screen says it refuses to start without a passing verification report and
  where its log is, instead of telling a device to run `make dev`. The
  signature count reads "1 of the 2 needed, from 3 cosigners", and when the
  device cannot tell whether its signature is the last, it says why. The
  screenshots of a blocked review show the warnings the device really
  gives: it never blocks on a high fee, and the picture did, and it gave the
  fee as 8.4 percent where the device, which counts payments alone, says 12. Nothing calls
  the value the device reports about itself an attestation any more, the
  signer profile's section 4 included, because attestation means a claim a
  third party can check. The signer profile, the README and the install and
  verification chapters name one reference build, a Pi 5 with the official 7
  inch panel, where they named a Pi 4, a Pi 5 or either (INV-UI-5,
  INV-UI-127).
- **2026-12-19** nullroute.diy opens with what to do before using the device:
  one key of a quorum, never the only one, a long passphrase because there is
  no secure element, the browser that draws the review, the boot partition
  nothing checks, and checking your own export. The dice chapter says the
  computer you check your rolls on learns your seed, and how to check on one
  kept offline without leaving the rolls in shell history. Several claims are
  narrower: the software supply chain is pinned rather than checked, keeping
  keys in the daemon limits a compromised browser rather than stopping it, a
  failed verification stops the daemon rather than showing on the lock screen,
  three of the five verification checks need none of this project's tools,
  a screen's body scrolls when it is longer than the panel, and the contact
  form names the three services that handle a message.
- **2026-12-19** The recovery drill restores each wallet from its words with no
  nullroute code: OpenSSL makes the seed and master key, Bitcoin Core derives
  every address and must match the device's receive and change addresses, and
  a Core wallet holding only the words spends the money. It now drills the
  descriptors the device actually exports, through the daemon, and every
  address type with and without a BIP-39 passphrase. Before, it derived the
  wallets with nullroute's own code, wrote the descriptors itself, compared
  receive addresses only and signed every spend with nullroute, so the docs
  said more than it checked (INV-INTEROP-1, INV-INTEROP-2).
- **2026-12-19** On nullroute.diy every invariant id the docs cite links to
  where it is defined: the line in its spec file, which lists its tests, its
  provisioning profile, or the threat model's table. The site does not build
  if a page cites an id that nothing defines.
- **2026-12-19** Signing a transaction opens with the five steps from your
  wallet software to a broadcast, and the verification chapter gives the build
  price the README does, roughly $180 to $200, where it still said under
  $120.
- **2026-12-19** The test suite times each parser and backup fuzz case in
  CPU, as the IPC fuzz test already did, and gives test hooks its fifteen
  seconds. On a busy machine a 16-key descriptor that reads in 60 ms took 4.4
  seconds by the clock and failed the three-second budget, which is there to
  catch a parser that slows on hostile input, not a scheduler (INV-PSBT-24).
- **2026-12-19** The lock screen and Check this device say Self-check passed
  where they said Verified, because the device is reporting on itself, which
  the sentence beside it already said. A failed check says the device runs
  other code or code that does not pass its own checks; it said only the first,
  which is wrong when a test failed in the build.
  `calls-a-pass-a-self-check-not-a-verification` in `lock-screen.test.tsx`
  (INV-UI-5).
- **2026-12-19** The install chapter says what running the device on your
  computer needs (Linux or macOS, Node 24, about 550 MB), how long the first
  `make dev` takes and why, that you open the address it prints, and how to
  stop it and keep or erase your wallets.
- **2026-12-19** On nullroute.diy the Install, Threat model, Verification and
  Entropy chapter pages open with the block a reader came for: the four
  commands, what crosses the air gap, the five checks and what each misses, and
  the entropy modes. Each was a list of links before.
- **2026-12-19** On nullroute.diy the sections sit closer together, the docs
  show two device screens stacked on a phone instead of too small to read side
  by side, identifiers such as BIP-39 no longer break at their hyphen, and in
  dark mode each screen has a bezel instead of a black hole.
- **2026-12-19** The verification chapter says what each of its five checks
  does not catch, and no longer says you can check what a running device runs.
  The status page says the spec system binds invariants to passing tests, not
  that it proves the code, and that one review is not an audit. On the signer
  profile, nullroute's own conformance run is a sentence beside the results,
  not a column among other signers'.
- **2026-12-19** The install chapter says what `make dev` opens on: the lock
  screen with your checkout's manifest root, no dm-verity mapping, and the way
  to a first wallet.
- **2026-12-19** On nullroute.diy the entropy chapter links each spec file it
  names, and each specification row on the front page says which document its
  cited section is in.
- **2026-12-19** On nullroute.diy a command block's Copy button copies the
  commands without their prompts or output, and sits above the block instead
  of over its first line. Blocks of output, such as the worked example's words
  and seed, have no Copy button, and long lines wrap inside their box rather
  than running off it.
- **2026-12-19** nullroute.diy says what the boot check is: the device will
  not start unless its build passed verification, and the hash it shows is its
  own report, which catches an accident and not a replaced build. The status
  page no longer says the browser sees only public data, and the threat model
  says a compromised browser could draw a false review.
- **2026-12-19** The signer profile asks other signers to say when a message
  proof or an export gives keys away. Before a message signature, the proof
  gives away a key its address keeps off chain (SP-SIG-2); beside an xpub,
  descriptor or quorum export, whoever holds it can work out every public key
  it covers (SP-TX-8). Both are what a quantum computer would need.
- **2026-12-19** Every amount on the transaction review stays on one line, on
  every panel (INV-UI-126). On the 5 inch portrait panel each output's amount
  broke after its fifth decimal, "0.00250" over "000", which reads as two
  amounts. The screen fit check now fails any amount drawn on two lines.
- **2026-12-19** This device's multisig key, the coordinator bundle and the
  quorum line on Export each say that whoever holds them can work out every
  public key in the quorum, spent from or not, as the single-signature
  descriptor and xpub already did (INV-UI-125). The key's panel used to say only
  that it is public and cannot spend. The bundle's panel is in the screen
  gallery now, which no state had reached, and its subtitle fits: it ended in
  an ellipsis on the 7 inch panel and both portrait ones.
- **2026-12-19** Before a message is signed with a native segwit, nested segwit
  or legacy address, the review says the proof gives away that address's public
  key, which the address otherwise keeps hidden until a spend (INV-UI-124). A
  test checks that sentence against the proofs the device makes, for every type
  in the key exposure table (INV-MSG-18), and the threat model lists message
  proofs among the places a public key becomes known.
- **2026-12-11** The review's note on coins paid back to an address being spent
  from says in one short sentence that the address's key is on chain once the
  transaction is broadcast (INV-PSBT-32). It used to say the coins "stay at a
  public key", which a first read did not parse.
- **2026-12-11** The signer profile asks any signer to flag a payment to a
  witness version no soft fork defines as spendable by anyone today, never as
  protected from a quantum computer, and to point out coins paid back to a key
  its own spend puts on chain (SP-REV-16, SP-REV-17). nullroute meets both
  through INV-PSBT-33 and INV-PSBT-32, and the profile now lists a quantum
  computer as out of scope.
- **2026-12-11** Warnings an override can lift are labelled "Blocked", and
  "Will not sign" appears only where no override exists (INV-UI-123). Both used
  to say "Will not sign", beside a tick that signed anyway.
- **2026-12-11** nullroute.diy is laid out as the build's datasheet: paper and
  ink, ruled tables, and drawings made from Raspberry Pi's mechanical drawings.
  The review screen is drawn large with numbered callouts, and on a phone as
  the device lays it out on a portrait panel. Each specification line leads
  with its value. The profile and the roadmap use the same sections and tables
  as the front page, and docs tables stack on a phone with every column named.
- **2026-12-10** Review warns on an output paying to a witness version no soft
  fork has defined, which anyone can spend until one does, and for version 2
  says that it is the version BIP-360's proposed output type uses
  (INV-PSBT-33). It does not block: BIP-350 asks senders to accept higher
  versions, and the device cannot know whether a soft fork has activated since
  it was built. Taproot and pay-to-anchor outputs are defined and say nothing.
- **2026-12-10** After fifteen wrong words in the backup check, the seed screen
  asks you to type the whole paper back instead, and the daemon gives one
  verdict for all of it (seed.checkPaper, INV-SESS-7, INV-UI-121). Before,
  the screen stopped there with no way forward: confirming the backup is reached
  only through a check, the seed screen has no menu, and a power cut discards an
  unsaved seed. The whole-paper check has no budget, because one answer for the
  whole phrase gives a caller nothing to walk, and it closes where word checking
  does. The budget's refusal is now a WordChecksSpentError, whose name the
  screen reads. docs/USING.md says what to do.
- **2026-12-10** Review points out an output that pays back to an address one
  of this device's inputs spends from, naming both, without blocking the
  signature (INV-PSBT-32). Spending puts that address's key on chain if it was
  not there already, so the coins paid back stay at a public key. The address
  is read from the input's witness UTXO or, without one, its previous
  transaction, and another wallet's input paying back to its own address is
  not reported. It is a note under the warnings rather than one of them,
  because signing past it cannot cost this transaction's money (INV-UI-122).
  docs/USING.md says why it matters.
- **2026-12-10** Export says, under the script type you pick, when that type
  puts each address's key on chain: Taproot as soon as coins arrive, the other
  three at the first spend (INV-ADDR-7, INV-UI-120). That is the moment a large
  enough quantum computer could start work on a key. The table lives in core,
  and a test checks it against the output script each type derives. The
  descriptor and the xpub each say that whoever holds them can work out every
  public key in the wallet. None of this protects a coin, and
  docs/THREAT-MODEL.md says what would.
- **2026-12-10** docs/THREAT-MODEL.md says what a large enough quantum
  computer would break here and what it would not: every secp256k1 key whose
  public half is known, but not SHA-256 or the AES-256 seal on the card. It
  says where each output type and each xpub or descriptor makes a key public,
  that no post-quantum output type is active on the network (BIP-360 and
  BIP-361 are both Draft), and that NIST IR 8547 schedules ECDSA to be
  disallowed under its standards after 2035.
- **2026-12-01** Erasing a wallet overwrites its sealed file in the blocks that
  held it, and changing the passphrase, saving a quorum or renaming a wallet
  overwrites the copy each one replaced (INV-STORE-12). Erasing wrote the file
  through a truncating write it never synced, so the noise went to new blocks
  and the ciphertext's own were freed as they were, and each reseal left the
  copy before it in free space, where it still opened with the passphrase it
  was sealed under after that passphrase changed. A test reads the physical
  blocks through FIEMAP and failed on the old code. After a change, the screen
  says a copy of the card taken before it still opens with the old passphrase,
  and says so of the card itself if the overwrite was refused. This reaches the
  filesystem's blocks, not flash the card's controller keeps, and the threat
  model says so. Found by a review of the store code.
- **2026-12-01** The seed no longer passes through a JavaScript string when a
  wallet is sealed, opened or backed up (INV-STORE-11). Its hex is written
  into and read from the payload's bytes, which are zeroed, and the stored
  format is unchanged. A scan of the daemon's own memory after an unlock, a
  reseal and a seeded backup, then a lock, found thirteen or fourteen
  copies of the seed's hex, which strings keep until something overwrites them, and finds
  none now outside the C allocator's heap. Inside it, node:crypto's decipher
  still frees a copy of each decrypted payload without clearing it, and the
  threat model says so where it said the seed was zeroized. Found by a
  review of the store code.
- **2026-12-01** Moving a wallet from the single-wallet layout into the
  wallet list finishes where an interrupted run stopped, instead of copying
  the wallet again (INV-MW-6). A power cut between the copy and the removal
  of the old files made the next run copy it under a new id, so one wallet
  was listed twice with two attempt counters. The copy is named before the
  old files go, and their removal is synced. Found by a review of the store
  code.
- **2026-12-01** Writing a saved wallet's seed into a backup asks for the
  passphrase you unlock that wallet with, on a step after the file's own
  (INV-BACKUP-8, INV-UI-119). Renaming a wallet already asked, because an
  open wallet is not proof that the person at the device opened it, and the
  backup did not: whoever found the device unlocked could write the seed out
  under a passphrase of their own. Found by a review of the store code.
- **2026-12-01** The ten-minute idle lock is timed on a clock that setting
  the system time cannot move, and a clock that runs backwards locks the
  wallet (INV-IDLE-3). It was timed on the wall clock, so setting that back
  an hour kept the seed open an hour past the window. Found by an outside
  review of the store.
- **2026-12-01** Each unlock attempt is counted on the card before the
  passphrase is tried, and every store write is synced to the card before it
  is reported done (INV-STORE-4, INV-STORE-5). The count was written after a
  wrong answer and never synced: a card that refused the write let every
  guess through uncounted and answered the right one differently, and
  pulling the power after "wrong" could undo the count. A count the card
  will not take now refuses the attempt untried, in the same words for any
  passphrase. Found by a review of the store code.
- **2026-12-01** The signer profile's sighash vectors include type 0x41,
  which Bitcoin does not define and whose low five bits read as ALL, so a
  signer that masks the type before naming it now fails a case. nullroute
  did until INV-PSBT-29. SeedSigner and Krux compare the whole value and sign
  nothing; neither shows the sighash type, which both already failed. The
  kit has 168 cases.
- **2026-12-01** The PSBT screen names the sighash this device's own
  signatures commit to, and refuses outright what no override could sign
  (INV-PSBT-31). It named the first type any input stated, so another
  wallet's input asking for NONE was shown as the transaction's, and the
  override it offered then failed for this wallet's input. A set mixed
  among this device's own inputs, and SIGHASH_SINGLE with no output at its
  index, offered an override that ended the same way.
- **2026-12-01** Checking a second address against the wallet or a quorum
  derives no address: it reads the ones the first check, or a review,
  already derived this session (INV-ADDRV-4). Each quorum check at the
  default gap limit took about 0.9 s of desktop CPU, seconds on a Zero 2 W,
  for every address compared. The lists are keyed by the public data that
  derives them, so the answer is still one the device's own keys give;
  locking forgets them, and with no wallet open none are kept. Not yet
  measured on a Pi.
- **2026-12-01** Signing a transaction right after reviewing it derives no
  address again: a 2-of-3 spend went from about 1 s of desktop CPU to about
  10 ms (INV-PSBT-30). Review and signing built the same index of the
  wallet's addresses twice. The session now keeps each list it derives,
  keyed by the public data that derives it, an account's extended public key
  or a quorum's descriptor, so no list can answer for another wallet,
  network or account, and nothing kept can sign. Locking, or loading
  another wallet, forgets them. Not
  yet measured on a Pi.
- **2026-12-01** Signing a PSBT is checked to hand back exactly what came in
  plus this device's signatures, on inputs spending scripts the wallet
  derives, whatever the PSBT carries (INV-PSBT-28). A fuzz test signs edited
  PSBTs through the call the screen makes and reads the result with its own
  reader. A review of it found one change beyond signatures: a taproot
  key-path signature the file held was replaced by this device's. That is
  refused now, and the test plants such signatures. It found three messages
  that misled: sighash type 0x41, which Bitcoin does not define, was named
  SIGHASH_ALL and offered an override the signer refused (INV-PSBT-29); a
  mixed sighash set went unnoticed when the input stating none came first
  (INV-PSBT-3); and an owned input the key library would not sign was
  blamed on another wallet (INV-SIG-14).
- **2026-12-01** Reviewing or signing a transaction derives a registered
  quorum's addresses only when the transaction holds an output of that
  quorum's form, P2WSH, P2SH or taproot (INV-PSBT-27). A single-key spend
  derived two hundred addresses for every quorum registered, about 2 s of
  CPU each on a desktop. A quorum that cannot be read is still counted and
  shown. Deriving a quorum now takes each key's branch once rather than once
  per address, which took a 2-of-3 quorum's two hundred addresses from about
  1.9 s to about 1.1 s on a desktop (INV-DESC-13). Not yet measured on a Pi.
- **2026-12-01** A refused address check or backup check says why on
  screen (INV-UI-118). Both ended with the button back and nothing shown.
  A refused word ends the backup check on the list of words, and the
  paper-only warning and the fingerprint lead that list whenever a banner
  is above it, since one pushed both under the fold on the 7 inch panel.
  A check closed after too many wrong words no longer says to lock and open
  the wallet again, which never reopened it.
  `make ui-refusals` now fails on any interface code that waits on the
  daemon inside try and finally with no catch, the shape all three such
  faults had.
- **2026-12-01** Reviewing a transaction, signing it and checking an
  address each take under 0.2 s of CPU on a desktop, where they took 1 to
  1.5 s. Not yet measured on a Pi. Each
  derived a hundred addresses on both branches of all four single-key
  types, though an address of one type never derives from another's. They
  now derive only the types the transaction or address can be (INV-PSBT-26,
  INV-ADDRV-2, INV-ADDR-6), and each branch once rather than once per
  address. The daemon answers nothing else while it derives, and a Zero 2 W
  does this several times slower than a desktop.
- **2026-12-01** The daemon answers only the IPC methods it defines, and
  every refusal is in this project's words (INV-IPC-4). A fuzz test sends
  every method requests with parameters changed, removed or added, and names
  that are not methods. It found `constructor` answered with the request
  echoed back, a label export that wrote whatever it was sent (INV-LABEL-9),
  and address indexes past 2^31 refused in the key library's words
  (INV-ADDR-5, INV-DESC-12). The key-material search over every IPC method
  had never reached a multisig method's body, because its descriptor's
  checksum was stale; it does now.
- **2026-12-01** A backup asks for no more key derivation than this build
  does itself, 64 MiB and three passes (INV-STORE-10). It could ask for
  1 GiB and sixteen, more than a Zero 2 W has. A fuzz test edits backups
  field by field and asks that a restore refuse in the store's own words or
  return what was sealed, or something this device can use (INV-BACKUP-7).
  It found an unknown sealed network and a one-byte seed escaping in other
  libraries' words (INV-STORE-9). Reading the reader found a salt that was
  not base64 doing the same, and the network table answering to names every
  object inherits, so `constructor` was a network the IPC call that sets one
  accepted (INV-NET-8).
- **2026-12-01** A proof of a signed message is checked only when the screen
  can show the message as the bytes it covers: one holding a direction
  override or an invisible character is refused, as signing it already was
  (INV-MSG-2). The parser fuzz test now covers message proofs, armoured
  blocks and BIP-329 label files, and asks that an edited proof never passes
  for a message or address it was not made for (INV-MSG-17) and that a label
  file yields only labels the screen can show as they are (INV-LABEL-8).
  Writing those checks and running BIP-322's vectors through them found four
  faults, all fixed. The verifier used to
  pass a proof of such a message. A label's reference was shown
  unchecked for the characters its label is refused for (INV-LABEL-3). A
  megabyte label file that repeats its labels in reverse order took seconds
  to read, because each repeat searched every label before it (INV-LABEL-7). And a P2WSH quorum's proof, which BIP-322's vectors give in
  the simple variant, was refused as the full variant; it is now refused as
  an address type this device does not check (INV-MSG-16), and USING.md no
  longer says a quorum needs the full variant.
- **2026-12-01** The parsers that read PSBTs, QR transfers, descriptors, key
  files and coordinator exports run under a seeded mutation fuzz test with
  the rest of the suite, which asks that each input is read or refused with
  that parser's own error
  (`packages/core/test/fuzz.test.ts`, on fast-check, which shrinks a failure to
  the fewest edits that still fail). It found four faults, and following one
  found a fifth. A raw public key that is not a point on the curve parsed, as
  Bitcoin Core's parser would not, and failed later in address derivation with
  the curve library's own message; it is now refused as it is parsed
  (INV-DPARSE-14). A bare `sortedmulti()` was refused as "not a multisig one"
  (INV-MULTI-5), and that refusal was the one in registration that escaped as
  the parser's error class (INV-MULTI-18). Address derivation handed a quorum
  listing one key twice to the script builder, which refused it in its own
  words (INV-DESC-11), and the importer's check of a BSMS file's first address
  let derivation's refusals out unwrapped (INV-COORD-13). None let a quorum be
  registered. The fuzzer is not coverage-guided, and `docs/THREAT-MODEL.md`
  says what that leaves out.

## November 2026

- **2026-11-30** A code seen in the middle of a BBQr transfer stops it with a
  message, as it already did for UR and Specter's numbered frames
  (INV-UI-24). An address glimpsed beside the frames used to end the scan as
  if it were the payload, dropping the frames already read, and the next
  screen refused it as not a PSBT.
- **2026-11-30** The scanner joins Specter's numbered frames: the `p1of2`,
  `p2of2` sequence Specter Desktop shows for a multisig wallet's export to
  Specter DIY, its wallet file or a PSBT is read in any order as the text it
  split (INV-PMOFN-1 and 2, INV-UI-117). The first frame used to be handed on
  alone, prefix and all, and refused. Tested with real Specter exports split
  by ports of Specter Desktop's and Specter DIY's own splitters.
- **2026-11-30** The multisig screen reads Sparrow's descriptor QR: a UR
  `crypto-output` is read as the quorum's descriptor, each bare account key
  given receive and change as Sparrow reads it, with the checksum computed
  for review (INV-URDESC-1 and 2, INV-UI-116). It used to be refused as not
  being a PSBT. Tested with Bitcoin Core 31.1's 2-of-3 written as Sparrow's
  encoder writes it, which gives Core's keys and Core's receive and change
  addresses; each of BCR-2020-010's five vectors is refused for what it is
  (`spec/vectors/ur-descriptor.json`).
- **2026-11-30** Build a quorum reads a Coldcard's or Passport's multisig key
  file: the JSON a Coldcard Q shows as a QR and Passport sends as a UR goes into
  the slot as its P2WSH key, `[fingerprint/48'/coin'/account'/2']` and the key
  in standard form (INV-KEYFILE-1 and 2, INV-UI-115). Its JSON used to land in
  the slot and be refused as a key that could not be read. The key has to sit
  at the depth and child number its path says, and agree with the file's own
  account and descriptor line. The two files tested are Sparrow's copies of
  Coldcard exports, added to `spec/interop/`, and the expected keys are
  Coldcard's own descriptor lines for them.
- **2026-11-30** Build a quorum reads SeedSigner, Jade and Keystone cosigners by
  camera: their animated multisig key export, a UR `crypto-account`, is read as
  the key's `[fingerprint/path]xpub` text (INV-URKEY-1 to 4, INV-UI-114). Every
  UR used to be read as a PSBT, so those keys were refused as not being one and
  could only be typed in. The positive cases are SeedSigner's and Keystone's
  own test exports and both versions of the Blockchain Commons account vector,
  copied by line into `spec/vectors/ur-keys.json`; a private or master key is
  refused.
- **2026-11-30** A multisig quorum that lists one key twice is refused at
  registration and in Build a quorum, however the two are written: the same
  public key under another parent fingerprint, chain code or parity is the same
  holder, who could sign for both slots (INV-MULTI-17). Registration of a
  quorum from a coordinator did not check for this at all, and Build a
  quorum's check compared the whole extended key, so a 2-of-3 one signer could
  spend from alone registered with three distinct rows on screen.
- **2026-11-29** This device's multisig key can be handed over: under
  Multisig, Show it to hand over draws the key expression as one QR code, with
  the fingerprint and path beside it (INV-UI-113). The screen showed 16 of the
  xpub's characters and no code, beside "Give this to the coordinator", and
  nothing else on the device showed the key before a quorum existed, so neither
  the guide's first step nor Build a quorum's "read it by camera" could be
  done.
- **2026-11-29** A quorum built on the device from the keys the devices show
  registers, with its change recognised: a key with nothing after its account
  key is written `/<0;1>/*` (INV-ASM-4). That is how every device here
  exports its multisig key, so three exported keys assembled as written gave a
  quorum of one address, made from the account keys, which review refuses
  since INV-MULTI-15. A test now takes the path a user does, from
  `multisig.ourKey` to Bitcoin Core's change address being labelled change.
- **2026-11-29** A quorum imported from a coordinator file registers with its
  change recognised: the file's receive and change descriptors are offered as
  the one `/<0;1>/*` descriptor that expands back to both (INV-COORD-11).
  Coldcard, Caravan, Specter DIY, BSMS, Bitcoin Core and Sparrow's two-line
  export all arrive as two, and the import screen offered each as its own
  registration. With either one, change was never labelled change; with the
  receive branch alone, a coin that came back as change was never signed. A
  quorum whose key on this device names one branch is now reviewed with a
  warning saying so (INV-MULTI-16).
- **2026-11-29** Nunchuk's BSMS export is read as the wallet Nunchuk means,
  checked against the first address in the file (INV-COORD-10). Its keys end
  in a bare `/*` after the account key, and its first address is index 0 of
  `/0/*`, so read as written the two disagreed and every Nunchuk file was
  refused as altered. The same keys pasted as a plain descriptor carry no
  address to prove what `/*` means, and registration now refuses them with the
  way to the BSMS file (INV-MULTI-15): accepted, a quorum whose key on this
  device names no branch added nothing to the owned index, so its change read
  as a payment out and its received coins were never signed.
- **2026-11-29** A quorum whose multipath element offers more than two values
  is refused at registration, with the reason (INV-DPARSE-13). It used to
  register as receive on the first value and change on the second, with the
  third branch's addresses never shown and payments to them not recognised as
  the wallet's. BIP-389 gives a wallet only those two roles, and Bitcoin Core
  31.1 imports `<0;1;2>` receiving on /2/* with no change branch, so the same
  text named different wallets in different programs. Such descriptors still
  parse, as BIP-389 publishes them.
- **2026-11-29** SP-REV-15 requires a signer to show each BIP-68 relative lock
  that consensus enforces, by input, and none where consensus applies none:
  bit 31 set, a version 1 transaction, or a count of zero. Before it, SP-REV-9
  covered `nLockTime` and replaceability only, so a signer could meet every
  requirement and show a transaction that cannot confirm for a year as merely
  replaceable, as nullroute did until INV-PSBT-21.
  `review-relative-locks.json` holds nine cases, and Bitcoin Core's mempool
  refuses exactly the five whose lock the coin has not yet met. Core's review
  now returns its locks as data, so nullroute's adapter reports them without
  parsing the warning's sentence. SeedSigner and Krux show no relative lock,
  and fail the six cases that set one.
- **2026-11-29** The test suite's new-wallet journey waits for the seed
  words before it reads them, and for the word check before it answers it.
  Each read the screen once, after it had held still for 80ms, and at a load
  average near 90 the daemon was still deriving the seed by then, so `make
  check` stopped on a device that worked. With the daemon's answers staged
  three seconds late, the old journey stops at each of the two steps and the
  new one completes.
- **2026-11-29** The test suite's `make ui-race` delivers every daemon
  answer it holds back before a test file's page is torn down. It delays
  each mocked answer by 50ms to expose tests that race their fixtures. A
  test that ended straight after a click, asserting what the mock was called
  with, left that answer in flight, and when it was a file's last test on a
  busy machine the answer landed after teardown and failed the run with
  "window is not defined" in a correct test. With teardown staged to run
  before a held answer lands, the old harness fails
  `assemble-quorum-screen.test.tsx` every time, the only one of the 42 UI
  test files that ends with an answer in flight, and the new one passes all
  42.
- **2026-11-29** Specter DIY's `addwallet` command is read, and so is a
  descriptor line with a branch label in front (INV-COORD-9). Both were
  refused before. Sparrow's Specter DIY export writes its keys with no child
  path, and Specter DIY gives such keys receive and change branches, so the
  command is read with /0/* and /1/* added to every key; read as written it
  would be one fixed address. A line may start with `Receive:`, `Change:`,
  `External:` or `Internal:` (Bitkey writes the last two), and any other word
  still refuses it. The addresses for Sparrow's Specter DIY file match Core's.
- **2026-11-28** `check-screen-fit`, `check-contrast` and `check-ui-roles`
  wait for what they measure instead of for a fixed time. On a busy machine
  they had failed a green tree: each opened the gallery, slept 1.2 or 1.4
  seconds and read its list of screens once; under load the bundle had not run
  yet, the list was empty, and check-ui-roles refused itself as blind minutes
  after check-screen-fit had listed all 150 states. All three now poll for the
  list, with a deadline. With the bundle delayed three seconds, the old check
  goes blind and the new one measures every state. check-screen-fit then
  failed wallet-xpub-failed for a missing "more below" shade that was working:
  the shade is set when the browser delivers a resize notice, in its next
  frame, and the check had measured before that frame. It now asks again over
  twenty pairs of frames before it reports a scroller unmarked. With the
  page's notices held back half a second, the old check fails and the new one
  passes, and with the shade never set the new one still fails.
- **2026-11-28** Caravan's wallet configuration is read (INV-COORD-8). It
  holds keys and a policy and no descriptor, and was refused for that. The
  descriptor is now assembled the way Caravan derives: sortedmulti over each
  key's /0/* and /1/*, wrapped as its address type names, with the type,
  network and quorum required and the network checked against every key's
  prefix. A key Caravan marks as of unknown origin is read without one, where
  Sparrow gives it a default path nobody wrote. Bitcoin Core 31.1 derives the
  same addresses from the real export in spec/interop, read by the
  generator's own reader. An Electrum wallet file is still refused, now
  saying why: it is the whole wallet, not an export. The import screen also
  put a second full stop after every claim core writes ("2 of 4.. Derivation
  line"), because its test fed claims without stops, and named the format by
  its identifier, and its closing guidance was a note where every other
  screen uses an info box. No gallery state imported a file, so none of the
  three was ever measured or seen; one does now.
- **2026-11-28** Both upstream reports from the conformance kit are confirmed.
  Krux's most active contributor acknowledged embit #190, and the review's
  three suggestions are in it: one fewer key derivation per input, a test for a key
  passed over before one used, and embit's changelog entry. scure-btc-signer's
  author confirmed #145. `conformance/README.md` and the grant summary say so,
  with dates.
- **2026-11-25** The card carries the files a Pi 3 or a Zero 2 W boots from.
  The device trees, the firmware those boards load off the card and three
  overlays were staged by the build and pinned by INV-PROV-22, but genimage
  puts on the boot partition only the files its config names, and it had not
  been told, so CI's `verify-image` refused the card. `check-profiles` now
  compares that config with the profile on every commit, so a file pinned and
  not placed, or placed and not pinned, fails before any image is built.
- **2026-11-24** The interface is laid out for four panels instead of one:
  the 7 inch Touch Display at 800x480, Touch Display 2 in portrait at
  480x853 (7 inch) and 360x640 (5 inch), and the Pimoroni HyperPixel 4.0 at
  360x601. `check-screen-fit` measures every screen at all four sizes and
  `check-journeys` walks every journey on the smallest. The kiosk reads which
  panel is attached from the device tree and draws at that panel's scale, from
  one table (`provisioning/units/panels.tsv`), and below 360x480 the
  interface shows a refusal instead of a layout nobody measured (INV-UI-110).
  The card now also carries the Zero 2 W and the Pi 3B and 3B+, in bring-up,
  on Raspberry Pi's kernel and firmware pinned by digest; a board under 800 MB
  gets swap made of compressed memory, and INV-PROV-11 now reads "no swap
  reaches storage", checked at runtime against each zram device's backing
  device. `research/small-boards.md` explains the choices, including why a
  Pico 2 cannot run this device.
- **2026-11-24** `check-screen-fit` fails text cut off at an edge with no
  ellipsis, and text drawn across other text. The first found the export
  tab's QR part counter clipped to "2 /" at 800x480, which it had been since
  the tab had a multipart code; the controls now wrap. The quorum receive
  fixture now carries a 62 character P2WSH address rather than a 42
  character single-key one, which no quorum produces. Five counts that can
  be one said "1 characters", "1 bytes", "1 labels" or "1 lines"; they now
  use the singular.
- **2026-11-24** The screen where a passphrase is set fits the 800x480 panel
  on every network. It had never been measured, and its bottom row of keys,
  Space and Enter among them, sat under the action bar on any network but
  mainnet. The network strip is now flat at every size, 26.5 pixels tall
  instead of 46.5, and the passphrase's guessing cost and "These do not
  match." share one line under both fields instead of wrapping or being cut
  beside a label. A mismatch keeps that line while either field is being
  edited, because it is the reason Encrypt is disabled (INV-UI-15). The note
  that says "Do not power the device off" moves itself into view when it
  appears, where it had opened above the top of a scrolled screen
  (INV-UI-111).
- **2026-11-24** `check-screen-fit` fails text cut off above or below by a
  box that hides its overflow, which is how the passphrase's note first
  measured as fitting: it had been squeezed to zero pixels tall. The fit check
  and the journeys had also been scrolling boxes that hide their overflow,
  which script can do and a finger cannot; they now scroll only what a person
  can. That had hidden two defects on the 800x480 panel. A quorum wallet's
  export tab had its QR code squeezed to nothing and the end of "Your
  mnemonics are not enough to rebuild a quorum" out of reach, and a failed
  proof check left the values it asks somebody to compare in a 26 pixel
  sliver. Both now keep their reading matter inside the region that scrolls,
  a scrolling region never goes below 80 pixels, an address list that failed
  to load is no longer drawn empty under its refusal, and the check fails a
  screen whose region has no room (`fill-squeezed`). A scrolling region now
  also shows its shadow for content that arrives after it opens, which the
  export tab's descriptor does (INV-UI-112).
- **2026-11-24** The transaction review names the sighash flag each input is
  signed with: SIGHASH_ALL for segwit v0 and legacy inputs when the PSBT
  states none, SIGHASH_DEFAULT only when every input is taproot
  (INV-PSBT-23). It had named every unstated flag SIGHASH_DEFAULT, a
  taproot-only constant, on a p2wpkh spend. The header names a seed that is
  loaded but not saved as "Unsaved" with its fingerprint and network, where
  it read "No wallet open" above that seed's own review (INV-UI-101). And the
  signed screen no longer tells someone to "ask who produced" a signature
  after a single-signature spend: with no quorum registered, every signature
  was counted as untraced against one, including the device's own
  (INV-QUORUM-6). All three were seen in the screenshots of a new journey,
  `sign-override`, which walks a blocking warning and its one-time override
  in the real app.
- **2026-11-24** The receive screen holds still. It re-derived its address
  once a second while a wallet was open, so the address blanked and came
  back, and the result of "Check it" was gone within a second of appearing.
  The quorum address list emptied the same way. The app redraws every second
  for the idle countdown, and these screens restarted whenever they were
  handed a new callback. No screen restarts on a redraw now, a test reads
  the source to keep it that way, and the receive journey waits after the
  check and fails if the result has gone (INV-UI-109).
- **2026-11-24** Each finding the kit shares with an upstream report names
  that report in `conformance/README.md`: embit #97 and #155 for the taproot
  nonce, embit's `hardened` branch for BIP-174's unsigned transaction,
  SeedSigner #1043 and Krux #965 for OP_RETURN outputs. Those were found
  first by others, and the kit reproduces them. Two are new: embit #190, a
  fix with tests so `sign_with` signs with a derived key only where the
  input's script uses it (the Krux finding, SeedSigner's #1060 class), and
  scure-btc-signer #145, whose low-R option starts counting at 0 where
  Bitcoin Core starts at 1. nullroute signs plain RFC 6979 and is not
  affected by the second.
- **2026-11-23** `make conformance-krux` runs the signer profile's 158 cases
  against Krux's own source (develop at `9180bbc5`, with the embit commit its
  submodule pins): 82 pass, 44 are listed findings with the Krux lines that
  decide them, and 32 test what Krux does not have or what needs its C
  modules. A PSBT with any OP_RETURN output crashes Krux's review (reported
  to Krux by someone else as #965 in October), and an input whose derivation
  record names the wallet's key is signed in a script that does not use it.
  This project wrote the adapter and has not contacted Krux.
- **2026-11-23** SP-ENT-8's count of the rolls the device chose is checked by
  a test (INV-UI-76, "1 of 3 rolls came from the device"), and the profile's
  row and the kit's coverage table say so. Both had called it a manual check.
- **2026-11-23** `make conformance` fails when the kit's coverage table or a
  requirement's Check line in the profile leaves out a requirement some vector
  case checks. Both had drifted: the table still filed SP-REV-1 and SP-REV-22
  as checked only by nullroute's own tests and SP-REV-5 as manual, left SP-TX-7
  out, and five Check lines (SP-ENT-7, SP-REV-3, SP-REV-14, SP-REV-23,
  SP-REV-25) did not name a vector that checks them.
- **2026-11-23** Every output on the review screen is shown by its full
  address or, where it has none, by its whole script, and any signer can now be
  checked for that (SP-REV-5). Until today nullroute showed an output with no
  address as the words "no address (raw script)" without the script, and
  showed a witness version no soft fork has defined yet, which BIP-350 gives a
  bech32m address, as having none; the profile's own table said it met the
  requirement. `review-outputs.json` found both, failing nullroute on 6 of 10
  cases, and nullroute passes all 158 cases now. The review takes each address
  from the function the daemon already uses to recognise its own inputs, rather
  than a second copy that could disagree with it. SeedSigner's current `dev`
  shows every payment address in full, shows an OP_RETURN as its payload with
  no amount (so 0.05 BTC on one is shown nowhere), and ends on System Error for
  a bare public key or a future witness version: 75 pass, 54 findings.
- **2026-11-23** The kit now runs against SeedSigner's current `dev` branch,
  commit `5f321768` of 13 November 2026: 68 cases pass, 51 are listed
  findings, and 29 test things SeedSigner does not have. Four findings from
  the previous pin, `088b144e`, no longer hold, because SeedSigner's
  maintainers have since changed its parser: a derivation record that names
  the seed's key on an input whose script does not use that key is refused
  (SeedSigner #1060), outputs that exceed the inputs are refused (#1041), and
  a previous transaction is checked against the txid the input spends and
  against its witness UTXO (#995). This project has not contacted SeedSigner
  about any finding. A segwit v0 amount from the witness UTXO alone is still
  signed, now with SeedSigner's reasons written beside the code, and inputs of
  mixed script types are still refused. The bridge follows the new review
  flow line by line, including its dedicated refusal screens and its one
  warning view.
- **2026-11-23** The receive and quorum address screens show an address only
  under the index it was derived for, and a check's verdict only beside the
  address it checked. Answers that arrived out of order used to win by landing
  last: paging quickly could leave index 0's address under index 1, or page 0
  under the header for index 10, and a check still running when the user moved
  on put its tick on the next address, which nobody had checked (INV-UI-45,
  INV-UI-61). A failed check now says "Not checked" instead of "Not derived".
  Found by `make ui-race`, which delays every answer by 50ms and failed once
  on a late answer.
- **2026-11-23** Any signer can now be checked for refusing input that is not
  a well-formed PSBT (SP-REV-1), which only nullroute's own tests checked
  before. `review-malformed.json` holds
  BIP-174's 20 invalid PSBTs, copied from the BIP; empty input, a descriptor
  and two truncated PSBTs; and BIP-174's two rules on the unsigned transaction
  (empty scriptSigs, no witness serialization) repeated on a coin the signer
  owns. A parser that skips either rule then reaches its review screen instead
  of refusing for want of an owned input. Bitcoin Core's `decodepsbt` refuses
  all 26, and so does nullroute. SeedSigner reviews both own-coin cases,
  because embit 0.8.0 checks neither rule. embit's master has since fixed the
  scriptSig. It still reads the witness form, and also rejects two of BIP-174's
  valid PSBTs, those with no inputs.
- **2026-11-23** The signer profile has its first portable signature vector,
  and the kit has run against a signer this project did not write.
  `sign-deterministic.json` (SP-SIG-1) gives the exact signature bytes for six
  transactions, computed by Bitcoin Core's own test framework and wallet, with
  every signed transaction accepted by Core's mempool. nullroute matches all
  six, the first comparison of its Schnorr signatures with another
  implementation. `make conformance-seedsigner` runs SeedSigner's own code at a
  pinned commit (dice entry, the review screens, signing and its QR decoder)
  against all 122 cases: 40 pass, 53 are findings, each listed with the lines
  of SeedSigner's code that decide it, and 29 test things SeedSigner does not
  have. Three findings changed the profile or its vectors: SP-SIG-1 now allows
  RFC 6979 ground for a low R exactly as Bitcoin Core grinds, which is what
  SeedSigner and Core's wallet produce; SP-REV-7 lets a signer refuse a false
  change claim outright, as SeedSigner does; and a receiver that drops a
  foreign UR part and keeps scanning now passes, as SP-TX-7's text always
  allowed. Others stand: embit signs taproot without an `aux_rand`, so Core
  cannot reproduce SeedSigner's taproot signatures, and no SeedSigner screen
  shows the locktime or the sighash type.
- **2026-11-21** The maintainer's console moved from a subdomain to
  nullroute.diy/admin. It is still its own server project, holding the
  database password and the mail key; the site's deploy passes `/admin`
  through to it and keeps the site's own headers off its pages, and the
  contact form now posts on the site's own origin, so the CSP allows no
  off-origin request beyond the visit counter. `make admin-live-check` also
  asks that the console's redirects stay on nullroute.diy.
- **2026-11-20** nullroute.diy has a contact page, and the maintainer has a
  console at admin.nullroute.diy (`apps/admin`): sign-in by emailed code for
  listed addresses only, grant applications with their milestones, references,
  checklists and documents, and the contact inbox. The console is a server
  with its own lockfile, outside the root workspaces and so outside
  `MANIFEST.lock`, and lint holds it to the website's rule against importing
  device code. The site's CSP gains exactly one URL, the contact endpoint, and
  the page says what the form keeps. `make admin-live-check` asks the deployed
  console what a stranger would.
- **2026-11-20** The daemon can read a Pi's hardware RNG, so the entropy
  health check can pass on a device (INV-PROV-36). It never could: the kernel
  makes `/dev/hwrng` root only, the daemon is not root, and nothing in the
  image said otherwise, so a machine-only seed would have been refused on
  every device. A udev rule now gives the node to the daemon's group, read
  only. Found by checking the entropy guide against the code, before any card
  had booted on a Pi.
- **2026-11-20** The review shows BIP-68 relative locks (INV-PSBT-21). It read
  each input's sequence only for replaceability, so a spend that could not
  confirm for a month after its coin did was shown as merely replaceable.
- **2026-11-20** A backup's label and writing version are restored from inside
  the ciphertext, like its network (INV-BACKUP-3). The outer copy, which anyone
  holding the file can edit, used to name the restored wallet.
- **2026-11-20** The wallet's state partition is taken only from the disk the
  verified system booted from. `prepare-state` took the first partition named
  "state" on any disk, USB included, and the initramfs would take a USB stick's
  first partition as the boot partition if it appeared before the card's.
- **2026-11-20** `make verify` fails when a tracked file under the manifest
  roots is missing from `MANIFEST.lock`, and when nothing is bound to a test;
  both passed before. `make manifest-check`, which CI described as
  regenerating the manifest, now does, and compares it byte for byte.
- **2026-11-20** Message signing refuses an unsignable message or script type
  before deriving the key, not after (INV-MSG-7). The device frontend's policy
  no longer grants `blob:` to media, which nothing used, and `make device-csp`
  now refuses any source it does not name.
- **2026-11-20** The threat model and the entropy guide are checked against the
  code and narrowed where they overstated: the parsers are not fuzzed, Mode B
  is not hand-reproducible and its machine source is not health-gated, there is
  no "advanced mode", the frontend does receive the mnemonic at setup, and the
  daemon checks a build-time report rather than running `verify` at boot. The
  passphrase screen no longer tells you a guess costs an attacker half a
  second: that was never measured, on any board.
- **2026-11-20** The install guide says how to read a Pi 5's boot over its
  debug UART when the panel stays dark, and lists what to record from a first
  boot. Masking the console getty had left no shell to run the commands it
  suggested.

## October 2026

- **2026-10-28** The verification guide is shorter and 23 statements in it
  that the code contradicts are corrected. Among them: the command for
  recomputing the verity salt used version 0.4.0 and could never match a
  build, and the manual Bitcoin Core recovery imported no change descriptor,
  which Core 31 needs to build a spend. `make test-repro` named a test by an
  old name and had silently stopped running the cross-check against
  libsecp256k1; it now fails unless every named test ran. The boot test now
  needs systemd to report starting the daemon, not merely to mention it.
- **2026-10-28** The signer signs only the inputs the review counted as the
  wallet's (INV-SIG-13). It passed each key to a library call that signs every
  input whose script contains the key, so an input locking this device's key
  under another script, as p2pkh or inside a stranger's multisig, was signed
  while the review showed it as someone else's money; that call also dropped
  every per-input error. Found by checking the threat model against the code.
- **2026-10-28** The descriptor parser refuses what BIPs 381 to 387 call
  invalid: a script where its BIP does not allow it, a key its context does
  not allow, and a multisig past its context's limit (INV-DPARSE-12). Twenty
  two of the BIPs' published invalid descriptors used to parse and be refused
  only by the evaluator, and the device's own descriptor.parse method reported
  them as parsed.
- **2026-10-28** The docs on nullroute.diy can be searched (the header, Ctrl
  K, Cmd K or "/"), from an index this build writes, with nothing sent
  anywhere. Code blocks have a copy button. The install guide opens with the three ways in, and the user
  manual is a third shorter with every refusal kept. Condensing it surfaced
  seven statements the code contradicts, now corrected. Two were also on the
  device's own screens: five places offered an SD card transport that is not
  built, and one said every device in a quorum holds the same wallet. The read-back
  command in the install and verification guides could never match, because
  it read whole 4 MB blocks of an image that is not a multiple of 4 MB; it now
  reads exactly the image's length.
- **2026-10-28** nullroute.diy is a product page and a documentation set. The
  home page says what the device is, how using it goes, how to check it and
  what to buy, in that order. The docs are ten chapters in five groups with a
  sidebar, one page per section: 84 pages cut from the same repository files,
  keeping the anchors GitHub gives them, so every cross-reference resolves.
  The check, device and profile sub-pages folded into the docs, with redirects.
- **2026-10-27** A heartbeat answered after the screen that sent it has gone
  now updates nothing (INV-UI-98). It used to update that screen anyway, and
  under test that threw "window is not defined" into whichever file ran next,
  which is why `make ui-race` failed about one run in several under load.
- **2026-10-27** No radio driver of any kind is on the card, and INV-PROV-13's
  globs fail a card that still carries one. The prune behind it had removed
  802.11 and Bluetooth only, while both kernels also shipped a Realtek SDIO
  Wi-Fi driver in staging, 802.15.4, NFC, packet radio, cellular modems, two FM
  transmitters and HackRF.
- **2026-10-27** The card carries a Pi 5 bring-up path beside the Pi 4's. A
  Pi 5 boots Raspberry Pi's 6.18.50 kernel, pinned by digest, because only that
  kernel drives the official 7 inch panel there; `config.txt` gives each board
  its own section. The Pi 5 is listed under `bring_up:` and not `boards:`
  until it boots with the panel lit. The initramfs now asks the kernel's own
  dependency data which modules to load. The boot partition is typed FAT and
  marked bootable, as Raspberry Pi's builder marks it (INV-PROV-35); every
  earlier card had it typed "Linux filesystem".
- **2026-10-27** BIP-387 and BIP-389's published descriptor vectors are run,
  so every descriptor document the signer profile claims now has its vectors
  run. BIP-389's found a defect: multipath elements of different lengths, and
  a repeated value such as `<1;1>`, parsed and derived addresses. Both are
  refused (INV-DPARSE-11). SP-DEP-1 has a conformance row for the first time.
- **2026-10-27** BIP-174's published Input Finalizer PSBT and Transaction
  Extractor transaction are reproduced byte for byte by the call the signer
  finalises with (INV-SIG-12). The vector file carried them unchecked, on the
  grounds that the device did not play those roles; it plays both whenever its
  signature completes a quorum.
- **2026-10-27** A BSMS file's first address is checked against this device's
  own derivation, and a file stating another is refused (INV-COORD-7), as
  BIP-129 asks of a signer. It had been shown as an unchecked claim, so two of
  Sparrow's tampered test files were read; they are refused now.
- **2026-10-27** Whether to sign is decided by one function, `signVerdict`, that
  the signer, the review screen's Sign button and the conformance adapter all
  call (INV-SIG-11). The signer had read `signable` alone; it now also holds a
  review that carries a blocking warning, as the screen already did.
- **2026-10-26** nullroute.diy is rebuilt as a report: every figure on it is read
  from the repository at build time, the signer profile and conformance kit
  have their own pages, and every document states the SHA-256 of its source.
- **2026-10-26** The conformance kit checks the single-use override
  (SP-REV-22, `sign-override.json`). Two deliberately broken signers, one that
  remembers an override and one that ignores blocks, each fail it.
- **2026-10-26** A locktime that every input being final leaves unenforced is
  reported as ignored, never as a delay (INV-PSBT-20). The profile's SP-REV-9
  is amended to match, with Bitcoin Core's own mempool as the vector's evidence.
- **2026-10-26** Version 2 PSBTs are refused at parse, proven against BIP-370's
  own published vectors (INV-PSBT-19).
- **2026-10-26** The image build reads Debian from one snapshot.debian.org
  timestamp, after a superseded package stopped every build.
- **2026-10-26** The conformance vectors are regenerated on Linux with GNU
  coreutils and glibc. Every expected value is unchanged, and glibc's locale
  order adds a third manifest root that must not be produced.

## September 2026

- **2026-09-25** SeedSigner and nullroute read each other's animated UR, checked
  by `make interop-ur` against SeedSigner's own encoder and decoder.
- **2026-09-25** UR is read and written alongside BBQr, so SeedSigner and Jade
  users share a format with the device (SP-TX-7).
- **2026-09-25** BBQr frames use QR alphanumeric mode, and frames from two
  transfers can no longer join into one payload (SP-TX-5, SP-TX-6).
- **2026-09-25** The card carries a USB webcam's driver and the permission to
  use it; no camera has streamed on a Pi yet.
- **2026-09-24** The draft signer profile and its conformance kit are published:
  requirements for any air-gapped signer, and vectors whose expected values come
  from Bitcoin Core, the BIP texts, coreutils and Coinkite's BBQr code.
- **2026-09-24** BIP-322 proofs match the finished BIP, and the published
  BIP-174, BIP-340 and BIP-341 vectors are checked. BIP-143's follow a day
  later.
- **2026-09-20** The "sign anyway, this once" override is no longer remembered
  between signatures.
- **2026-09-08** The lock screen shows the dm-verity root the kernel is
  checking, read from the live device-mapper table.
- **2026-09-04** The card boots under QEMU, dm-verity opens it, a copy with one
  byte changed is refused, and the signing daemon runs on the booted image.

## August 2026

- **2026-08-25** The card image builds, and its root hash reproduces across two
  builds.
- **2026-08-19** BIP-322 message signing is complete: taproot, verification of
  others' proofs, and the legacy scheme. Multisig recovery is drilled against a
  real Bitcoin Core.
- **2026-08-17** Phase 4: BIP-85 child seeds, BIP-329 labels and BIP-322.
- **2026-08-15** Multisig and taproot multisig, encrypted backup and restore,
  and BBQr. The recovery drill runs, so INV-INTEROP-1 stops being a promise.
- **2026-08-13** The spec system, the daemon that refuses to start without a
  passing verification report, and the lock screen. Phase 1 complete.
