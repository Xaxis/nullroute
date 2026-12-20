# nullroute

[![CI](https://github.com/Xaxis/nullroute/actions/workflows/ci.yml/badge.svg)](https://github.com/Xaxis/nullroute/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Specs](https://img.shields.io/badge/specs-43-informational)](packages/verify)
[![Invariants](https://img.shields.io/badge/invariants-440-informational)](docs/THREAT-MODEL.md)

An air-gapped Bitcoin signing device you build from a Raspberry Pi. You roll
100 dice, it turns them into a seed by a rule you can repeat with `sha256sum`,
and before it asks for a passphrase it shows a hash over its own source, for
you to compare with your own build.

> **Pre-1.0 and unaudited, with hardware bring-up on a Raspberry Pi 5 and a Pi 4 next.
> Keep real money off it until both are done.** See [Status](#status).

<img src="apps/web/public/device/lock.png" alt="The lock screen, showing the manifest root before a passphrase is entered" width="800">

## Run it in three commands

You do not need a Raspberry Pi. The whole device runs on a Mac or a Linux box.
**Needs Node 24.**

```bash
git clone git@github.com:Xaxis/nullroute.git && cd nullroute
make install
make dev
```

That builds everything, runs the verification system, and opens the device at
<http://127.0.0.1:5180>. It refuses to start if the code and the specifications
disagree, which is the same refusal the real device makes at boot.

**Try this first.** Press **Unlock**, pick **Signet** so nothing is real, and
roll some dice. Watch the entropy counter. Then enter the same digit a hundred
times and read what it says.

Ctrl-C stops it. `make restart` if a previous run is still holding the port,
`make restart FRESH=1` to erase the local wallets first. Your wallet lives in
`.nullroute-store/` and your laptop is not a signing device: treat anything you
make here as a toy.

## Build a card

Needs Docker, and builds for arm64.

```bash
make image             # a flashable card and its checksums
make image-boot-test   # boot it, then boot a copy with one byte changed
make image-repro       # build it twice and check the two agree
```

`make image-boot-test` is the one worth watching. It boots the card, opens the
dm-verity mapping, mounts the root through it, reads every block, starts the
signing daemon, and then does the same to a corrupted copy and requires that
boot to fail. A device that cannot tell those apart has an integrity check for
decoration.

Flashing, and what should appear on the console, is in
[docs/INSTALL.md](docs/INSTALL.md). **Use a spare card.** The firmware path from
power-on to the kernel is on the image and gets its first run at bring-up, on a
Pi.

## Check it yourself

Every step here uses tools that are not ours. This is the part that makes
nullroute different, so it is worth doing once.

```console
$ sha256sum -c MANIFEST.lock   # every file under the manifest roots matches
$ sha256sum MANIFEST.lock      # the number the device shows at boot
```

What you computed and what the lock screen shows should agree. A published
release hash will make it three; nothing has been released yet.

**Check the seed rule by hand.** Dice become a seed by SHA-256 of the ASCII roll
string with no trailing newline. `printf`, not `echo`:

```console
$ printf '%s' '1234561234561234561234561234561234561234561234561234561234561234561234561234561234561234561234561234' | sha256sum
e56403e8522ddeae1b44a1e8148b1ba4d3b4c626ccf20980056eedcc7e0c0f35  -
```

If your device shows something else for the same rolls, it is lying to you. That
is 100 rolls exactly, not 99: 99 rolls is 255.911 bits, which is short of 256.
On macOS use `shasum -a 256`.

**Check a signature.** Signatures are deterministic (RFC 6979, and BIP-340 with
`aux_rand` fixed to zero), so the same key and transaction always produce
identical bytes and anyone with the seed can recompute them. A signature you
have recomputed has no room in it to hide a leaked key. For the six test
transactions in the conformance kit, Bitcoin Core's own code writes the same
bytes.

**Check you do not need us.** Take the descriptors to Bitcoin Core and
confirm it sees the same addresses. `make test-recovery-drill` goes further
against a real regtest Core: it derives each wallet from its words without
nullroute code, then Core spends from the device's export and again from the
words alone. It covers all four address types with and without a passphrase,
a 2-of-3 segwit quorum and a 2-of-3 taproot quorum. If it ever fails, that is
a security report.

The full procedure, written for someone who does not trust this project, is in
[docs/VERIFICATION.md](docs/VERIFICATION.md).

## A profile for other signers

Signers agree by convention on things no BIP writes down: how dice become a
seed, what must be on screen before a signature, and what a device shows about
the software it runs. [spec/signer-profile.md](spec/signer-profile.md) writes
those rules down as a draft for any air-gapped signer, 68 requirements that each
name their check, and nullroute is its reference implementation, not its owner.

[conformance/](conformance/README.md) is the testable part: 168 JSON cases
whose expected values come from Bitcoin Core, the BIP texts, coreutils and
Coinkite's BBQr code, never from nullroute, and a runner that needs only Node.
nullroute passes all of them. `make conformance-seedsigner` and
`make conformance-krux` run SeedSigner's and Krux's own code against the same
cases. Their findings, each tied to the lines of that signer's code that decide
it, include gaps, questions the profile has to answer, and three that have
already changed it or its vectors.

```console
$ make conformance
$ make conformance-seedsigner
$ make conformance-krux
```

## What you need to build one

The design needs capabilities, not one model: a 64-bit Raspberry Pi, enough
memory for Argon2id and a browser, a touch panel the interface is laid out for,
and a camera the kernel has a driver for. One card carries what each board
below needs, and every screen is measured at each size the supported panels
give: 800x480, 480x853, 360x640 and 360x601. A board is supported once a card
boots on it with its panel lit; [research/pi-boards.md](research/pi-boards.md)
and [research/small-boards.md](research/small-boards.md) say what each one
needs first.

Roughly $205 to $245.

The low end is a Pi 5 with the 5 inch Touch Display 2, the top the reference
build. Checked on 19 December 2026. The 4GB boards are at the prices Raspberry Pi's
memory-driven rises of 1 December 2025, 2 February 2026 and 1 April 2026 put
them at: $60 to $70 to $85 to $110 for the Pi 5, $55 to $60 to $75 to $100 for
the Pi 4. Raspberry Pi says it will lower them when memory gets cheaper. Touch
Display 2 is its list price; Raspberry Pi's page gives none for the original 7
inch panel, which retailers sell for about $80. The card, die and webcam are
typical prices for a basic one.

| Part | What to get | Price | Notes |
| --- | --- | --- | --- |
| Board | Raspberry Pi 5 (4GB), or a Raspberry Pi 4 (4GB) | $110 (Pi 5), or $100 (Pi 4) | The Pi 5 is the reference build: the maintainer's board, the first bring-up, and the one drawn on nullroute.diy. It boots Raspberry Pi's own kernel, the only one that drives the 7 inch panel there. The same card carries the Pi 4, which boots Debian's pinned kernel, whose device tree the build checks for the panel. Both are in bring-up: a board is supported once a card boots on one with the panel lit. |
| Screen | Official Raspberry Pi 7 inch touchscreen (the reference build's), or Touch Display 2 (5 or 7 inch) on a Pi 5 | About $80; Touch Display 2 $60 (7 inch) or $40 (5 inch) | DSI panels. A Pi 4 takes the 7 inch panel only: the card sets up no other panel for it. The kiosk reads which one is attached and draws at its scale: the 7 inch panel at 800x480, Touch Display 2 in portrait at 480x853 or 360x640. |
| Storage | 16GB+ A2 SD card | About $10 | The image is about 1.6GB. |
| Dice | One d6 | About $1 | Casino grade if you care. Any die works. |
| Camera | A USB (UVC) webcam | About $20 | How transactions reach the device. Raspberry Pi CSI camera modules come later: the pinned Debian kernel builds neither the Pi's CSI receiver nor a driver for their sensors. The card carries the UVC driver, the kiosk's permission for video devices and a browser policy that grants the camera to the device's own page only. It carries udev, which loads that driver when a camera is plugged in and gives the video node its group. None has streamed on a Pi yet. Without a camera it can still show codes, but receives nothing: an SD card transport is planned and not built. |
| Case and power | Any case, and Raspberry Pi's own supply for the board | About $22: a $10 case and the $12 supply ($8 for a Pi 4's) | An underpowered supply causes strange slowness. |

For a smaller device, in bring-up like everything above:

| Part | What to get | Notes |
| --- | --- | --- |
| Board | Raspberry Pi Zero 2 W, or Raspberry Pi 3B or 3B+ | In bring-up. Raspberry Pi's kernel, as on the Pi 5, with Raspberry Pi's firmware for these boards, both pinned by digest. A Zero 2 W's 512 MB needs swap made of compressed memory, which never reaches the card (INV-PROV-11); unlock will take several seconds. |
| Screen | Pimoroni HyperPixel 4.0, or Touch Display 2 (5 inch) | In bring-up. The HyperPixel sits on the GPIO header and is the only panel a Zero 2 W can take. It is drawn at 360x601, the smallest size the interface draws at, and its targets are 6.4 mm across, the smallest of any listed panel. |

You do **not** need a network connection on the device, ever. That is the point.

## What it does not do

Read [docs/THREAT-MODEL.md](docs/THREAT-MODEL.md) before trusting this with
anything. The headlines:

**No secure element.** Your keys are encrypted with a key derived from your passphrase
and that is the entire physical defence. Someone holding your SD card is limited
only by how good your passphrase is. A Coldcard or a BitBox02 is genuinely better on
this specific point, which is exactly why the recommended setup puts one of them
next to nullroute in a quorum.

**One signer, not your whole wallet.** Designed for 2-of-3 or 3-of-5 alongside
other vendors' hardware.

**Duress features are planned, not built.** Hidden profiles and a wipe PIN are
phase 7 and no part of either exists today. When built, they buy time against
someone unsophisticated and nothing more, because this code is public and anyone
who has read it knows they exist. Under real threat, give them the money.

**Also out of scope:** side channel attacks, sophisticated physical attacks on
the chip, evil maid attacks without secure boot, and a backdoored OS image
flashed before you ever started.

**Deliberately absent:** price display, fiat conversion, Lightning, coinjoin,
and anything involving a cloud.

## Status

**Phases 1 through 4 complete in software. Pi bring-up is next.**

| Phase | Scope | State |
| --- | --- | --- |
| 1 | Spec system, entropy, BIP-39/32, daemon, lock screen, mainnet and test networks | **Complete** |
| 2 | Descriptors, addresses, PSBT review, signing. Provisioning tier 0. | **Complete**, except tier 0 signing and publishing, which are planned. PSBT version 2 is refused by decision, not supported |
| 3 | Encrypted store, passphrase, multisig, cosigner registration, provisioning tier 1 (dm-verity, its root shown at boot) | **Complete**, except that tier 1 has run under QEMU and waits for Pi bring-up |
| 4 | BIP-322 message signing, BIP-85 child seeds, BIP-329 labels | **Complete** |
| 5 | Wallet layer, optional and lower assurance | Not started |
| 6 | Bridge companion, runs on a networked machine | Not started |
| 7 | Miniscript, taproot script paths, SeedXOR. Tier 2. | Not started |

**Working today.** Dice entropy end to end, BIP-39 and BIP-32 against the
official vectors, all four address types, BIP-85 child seeds. Descriptor parsing
with BIP-380 checksums, PSBT review and deterministic signing cross-checked
against libsecp256k1. Multisig with cosigner registration that refuses a quorum
this device holds no key in. An encrypted store, several named wallets, backup
and restore, BIP-329 labels beside the outputs you read before signing, and a
ten minute idle lock. BIP-322 proofs, and checking somebody else's with the
wallet locked. Animated QR in both formats the air-gap world uses, BBQr and UR,
each drawn by code in this repository and checked against its reference
vectors.

**The card boots.** Under QEMU: dm-verity opens, the root mounts through it,
every block verifies, systemd starts, the state partition is created, and the
signing daemon checks its verification report and listens. A copy with one
byte changed is refused. The lock screen shows two numbers now: the manifest
root, which names the application's files, and the dm-verity root hash the
running kernel is checking every block of the root filesystem against, read
from the live device-mapper table rather than from the card. The image is judged against a profile of assertions
rather than a recipe, and twenty-five of the twenty-five verifiers are written.
The last
three answer questions no artifact at rest can: mount flags in force, swap in
use, sockets listening. Reading those from an unbooted image is a confident
false pass, so instead the booted guest prints the kernel's own files to its
console and the verdict is reached on the host, against the profile. The image
does not grade itself.

**What is next: hardware bring-up.** The card boots under QEMU today, and the
first boot on a Pi 5 and a Pi 4, each with the 7 inch panel, is the next
milestone. That boot is
what exercises the firmware path from power-on to the kernel, which is built and
on the card, and what gives the kiosk browser its first display:
`make image-boot-test` reports that component rather than judging it, because
an emulator with no virtual terminal cannot. Tier 1, dm-verity with its root
shown at boot, is built and proven under QEMU. Signing and publishing images come after bring-up.

**Not for funds yet.** It needs somebody other than the author to read the
cryptography, and a finished hardware bring-up, first.

## Documentation

Rendered at [nullroute.diy](https://nullroute.diy) from these exact files.

| Document | Answers |
| --- | --- |
| [Installing it](docs/INSTALL.md) | How do I build, flash and boot a card? |
| [Threat model](docs/THREAT-MODEL.md) | What is this safe against, and what is it not? |
| [Checking and building](docs/VERIFICATION.md) | How do I check the device is honest? |
| [Using it](docs/USING.md) | What are the screens, and what does each one refuse? |
| [Entropy](docs/ENTROPY.md) | How do dice become a seed, and how do I check it? |
| [Signer profile](spec/signer-profile.md) | What should any air-gapped signer do, and how is each rule checked? |
| [Conformance kit](conformance/README.md) | How do I run the profile's vectors against my signer? |

## Repository layout

```
packages/core      Crypto and Bitcoin logic. Pure, no I/O, runs in a browser too.
packages/daemon    Holds the keys. Unix socket only. Refuses to start unverified.
packages/ui        The device screens
packages/verify    The tool that checks code, specs and tests agree
provisioning/      Hardening profiles, as assertions with verifiers
spec/              Spec schema, official BIP test vectors, the signer profile
conformance/       The profile's runner, adapters and vector generators
docs/              The documents above. A deliverable, not an afterthought.
apps/web/          nullroute.diy. Never ships to the device.
```

`make` on its own lists every target. `make check` runs most of what CI runs.
It leaves out the recovery drill (`make test-recovery-drill`, which needs a
regtest `bitcoind`) and the image build, which CI runs as separate jobs.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). The rules that will surprise you: no new
dependency without sign-off, no feature without a passing spec, no network
capability anywhere in `packages/`, and no em dashes.

Security issues go through [SECURITY.md](SECURITY.md), never the public issue
tracker.

## Licence

MIT. See [LICENSE](LICENSE). It is the Bitcoin ecosystem's norm and its
attribution requirement keeps provenance traceable when security code gets
vendored into something else.
