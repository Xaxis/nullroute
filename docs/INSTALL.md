# Installing it, and what happens at first boot

This device is pre-release and unaudited. Hardware bring-up is next, starting
on a Pi 5. If you flash a card now, use a spare and expect to be part of that
bring-up.

Pick a way in:

1. [Run it on your computer](#running-it-on-your-computer) with `make dev`.
2. Take an unsigned card image from CI, which booted it in an emulator. It
   needs a GitHub login and each one is kept for 14 days:
   [A card from CI](#a-card-from-ci-for-bring-up).
3. [Build a card yourself](#building-a-card) with Docker.

For a card, check [What you need](#what-you-need), then
[flash it](#flashing-it) and [boot it](#what-the-device-does-at-boot).

## Running it on your computer

Needs Linux or macOS, Node 24, git, and about 550 MB of disk, nearly all of
it `node_modules`. `npm ci` refuses any other Node version. On Windows it would
need WSL, which this project has not tested.

```console
$ git clone https://github.com/Xaxis/nullroute
$ cd nullroute
$ npm ci
$ make dev
```

`make dev` builds everything and runs the whole test suite and the
verification system before it starts: about four minutes on a 24-core machine,
longer on a laptop. Then it prints `http://127.0.0.1:5180`, which you open in a
browser. Like the device at boot, it refuses to start if the code and the
specifications disagree.

It opens on the lock screen, as the device does. The manifest root there is
your checkout's, the number `sha256sum MANIFEST.lock` prints, and it moves if
you edit a source file and run `make dev` again. Under System partition it
says there is no dm-verity mapping, because only a card has one. **Open a
wallet** lists the wallets on the device, none yet, and **Add a wallet** makes
one. [The lock screen](USING.md#the-lock-screen) and
[Making a wallet](USING.md#making-a-wallet) say what each step shows.

Your wallet goes in `.nullroute-store/` in the checkout. Your computer has a
network, a swap file and a browser, so treat anything you create here as a toy.

Ctrl-C in that terminal stops it. If a run did not shut down, the next
`make dev` says which process holds the port, and `make restart` stops it and
starts again. Wallets stay in `.nullroute-store/` until you delete it, or run
`make restart FRESH=1`, which says how many it erases as it erases them.

## What you need

- **Board.** The reference build is a Pi 5 with the official 7 inch panel,
  the maintainer's board and the first bring-up. The same card serves a Pi 4,
  a Pi 3B or 3B+ and a Zero 2 W. All of them are in bring-up: a board is supported once a card boots on one with its
  panel lit. The Pi 4 boots Debian's kernel and the others Raspberry Pi's.
- **Screen.** The official 7 inch panel; on a Pi 5 or a Pi 3, Touch Display
  2; on a Zero 2 W, a Pimoroni HyperPixel 4.0. A Pi 4 takes the 7 inch panel
  only, because the card sets up no other panel for it. The kiosk reads which one is
  attached from the device tree and draws at its scale. Anything else is drawn
  at scale 1, and below 360 by 480 pixels the interface refuses to draw.
- **Camera.** A USB (UVC) webcam. A Pi camera module on the CSI connector does
  not work: the pinned kernel has no driver for it. No camera has streamed on a
  Pi yet.
- **No network.** The device never uses one. Every radio driver is removed from
  the image, not switched off.

Prices and the rest of the parts are in the README's
[parts list](../README.md#what-you-need-to-build-one).

## A card from CI, for bring-up

Every push to `main` that touches `provisioning/` builds the card with the same
`make image-system` you would run. CI boots it under QEMU, requires a copy with
one byte changed to be refused, and keeps the card for 14 days as
`nullroute-card-UNSIGNED-<commit>`. No Docker needed.

```console
$ gh run list --workflow card --branch main --status success --limit 1
$ gh run download <run id> --dir card
$ cd card/nullroute-card-UNSIGNED-*
$ sha256sum -c SHA256SUMS
```

You get `nullroute.img`, its dm-verity `root-hash` and the QEMU boot log. Flash
`nullroute.img` as in [Flashing it](#flashing-it).

**Unsigned means nobody has vouched for it.** Only CI built it. It answers "does this
boot on my board" and nothing about whether it is the card it should be. For
that, build it yourself and check with `make image-repro`.

## Building a card

Needs Docker. It builds for arm64: native on Apple silicon, much slower under
emulation on Intel.

```console
$ make image
```

That writes:

```
out/release/nullroute-0.1.0.img    the card
out/release/system.roothash        the dm-verity root hash
out/release/SHA256SUMS             checksums over both
```

Run both before you flash. The second matters most: a device that cannot tell
those two boots apart has an integrity check for decoration.

```console
$ make image-repro       # builds it twice, in separate containers, and compares
$ make image-boot-test   # boots it, then boots a copy with one byte changed
```

## Flashing it

Find the card first: `diskutil list` on macOS, `lsblk` on Linux. **Get this
wrong and you will overwrite something else.** Read the size and confirm it is
the card.

1. Check the image and write it. On Linux the device is `/dev/sdX` or
   `/dev/mmcblkN` and the flag is `bs=4M`. For the card from CI, the image is
   `nullroute.img` in the folder you downloaded.

```console
$ cd out/release
$ shasum -a 256 -c SHA256SUMS
$ diskutil unmountDisk /dev/diskN          # macOS
$ sudo dd if=nullroute-0.1.0.img of=/dev/rdiskN bs=4m status=progress
```

2. Read back exactly as many bytes as the image holds, and compare the hash
   with the image's line in `SHA256SUMS` before you boot it. A whole number of
   4 MB blocks would not do: the image is not a multiple of 4 MB, so the extra
   bytes would change the hash.

```console
$ sudo head -c "$(stat -f %z nullroute-0.1.0.img)" /dev/rdiskN | shasum -a 256    # macOS
$ sudo head -c "$(stat -c %s nullroute-0.1.0.img)" /dev/sdX | sha256sum            # Linux
```

That is provisioning tier 0. See
[the tiers](#verifying-before-you-flash-and-the-tiers).

## What the device does at boot

You type nothing and configure nothing.

1. The Pi firmware reads `config.txt` and starts your board's kernel,
   `kernel8.img` on a Pi 4 or `kernel8-rpi.img` on a Pi 5.
2. The initramfs mounts the system partition read only through dm-verity,
   against `system.roothash`. On a mismatch it stops and says so.
3. `nullroute-state.service` mounts the fourth partition at `/var/lib`,
   making its filesystem the first time only.
4. `nullrouted.service` checks its verification report and prints the manifest
   root. It refuses to start if the report is missing or not for this build.
5. `nullroute-bridge.service` serves the frontend on `127.0.0.1:5180`.
6. `nullroute-kiosk.service` starts Chromium against it, full screen.

The lock screen should appear, showing the manifest root before you type a
passphrase. Compare it with what `make image` printed.

**Steps 2 to 5 are proven under QEMU, on the Pi 4's kernel.** Step 1 and step 6
are not: QEMU loads the kernel itself, so the firmware and `config.txt` are
never read, and it has no virtual terminal for the screen. The Pi 5's kernel
has not booted anywhere yet.
`getty@tty1` and `getty.target` are masked, so no getty competes for the
console, and there is no shell to log in to.

**If the panel stays dark, or it does not boot at all, read the boot over
serial.** On a Pi 5, connect a 3.3 V serial adapter to the three-pin debug UART
connector between the two HDMI ports (Raspberry Pi's Debug Probe fits it) and
open it at 115200 baud. On another computer, add this to the end of the single
line in `cmdline.txt` on the card's boot partition:

```
console=ttyAMA10,115200 systemd.journald.forward_to_console=1
```

Every initramfs step, every unit that starts or fails, and the kiosk's own
errors then print on the serial line. The boot partition is outside dm-verity,
so the edit changes neither number the lock screen shows; take it out when you
are done. The Pi 4's serial console on Debian's kernel has not been worked out
yet.

In that log, for the kiosk:

- `208/STDIN`: no `/dev/tty1`.
- `216/GROUP`: an account or group is missing.
- A `cage` error about a seat: logind gave it none, which `PAMName=login` in
  the unit is for.

### What to record when it boots

Bring-up is evidence for everyone else, so keep:

1. A photo of the lock screen with both numbers on it, beside the manifest root
   `make image` printed or the card's `SHA256SUMS`.
2. The serial log from power-on to the lock screen, saved to a file.
3. The verdict on that log for what only a running device can answer, mount
   flags in force, swap and listening sockets:

   ```console
   $ node tools/verify-image.mjs --console boot.log --require-checked INV-PROV-11,INV-PROV-12,INV-PROV-15
   ```

4. Touch, the camera reading a QR code, and the entropy health screen, which
   should report the hardware RNG as read (INV-PROV-36).

Open an issue with what you found, working or not.

## Verifying before you flash, and the tiers

**Tier 0** is three checks you run yourself, before the card goes into a Pi:

1. Build the image twice and compare, with `make image-repro`
   ([Building a card](#building-a-card)). This is what ties the image to the
   source you checked out; a card from CI skips it, which is why it only
   answers whether a board boots.
2. Check the image against its `SHA256SUMS` before you write it (step 1 of
   [Flashing it](#flashing-it)).
3. Read the card back and compare its hash with the image's line in
   `SHA256SUMS` (step 2 of [Flashing it](#flashing-it)).

It costs nothing irreversible and is the only tier that works on any board.

**Tier 1** is the dm-verity tree on this card. It DETECTS modification of the
system partition and does not prevent it. The root hash sits on the boot
partition, outside the tree, so an attacker who rewrites that partition
supplies their own hash and the device displays it.

Only **tier 2**, a signed boot chain, closes that. It burns one-time fuses and
stays in phase 7.

[Building a device](VERIFICATION.md#building-a-device), in Verification, says
what each tier proves. Read it before relying on one. To check without a Pi, see
[Check it yourself](../README.md#check-it-yourself).

## Where this stands today

**Hardware bring-up is the next milestone, starting on a Pi 5.** The image
boots under QEMU and the signing daemon starts on it. The firmware path from
power-on to the kernel, and the kiosk display, get their first run on a Pi.
Boot it on a Pi and you would be among the first.
