# nullroute: one entry point for everything.
#
# Every target here is also run by CI, so what a contributor runs locally and
# what the build runs cannot drift apart. That is asserted by `make ci-parity`
# rather than remembered: this comment was here from the start and was not
# true, and eighteen checks ran on workstations and nowhere else.
#
#   make          list targets
#   make check    everything CI runs
#   make verify   the spec verification system, the heart of the project

SHELL := /bin/bash
.DEFAULT_GOAL := help

# The manifest covers what ships to the device. apps/web is the public website
# and is deliberately excluded: see docs/VERIFICATION.md.
#
# The two root package files are in it so that the value on the lock screen
# moves when a dependency does (SP-ATT-5). Before they were, a changed
# dependency left that value alone and only the image checksum noticed.
MANIFEST_ROOTS := package.json package-lock.json packages spec provisioning

# The admin console's installed dependencies (see admin-check). Defined up
# here because `lint` names it as a prerequisite, and make expands those as it
# reads each rule.
ADMIN_DEPS := apps/admin/node_modules/.package-lock.json
# Where admin-live-check looks: the console as readers reach it, through the
# site's pass-through of /admin (ADMIN_PATH in tools/lib/site-headers.mjs).
ADMIN_ORIGIN ?= https://nullroute.diy/admin

.PHONY: help install dev build check check-fast verify manifest manifest-check conformance-seedsigner conformance-krux \
	contrast ui-roles \
	qr-readback badges invariant-ids declared-deps \
	manifest-recipe print-manifest-roots \
        lint ui-classes type-check test test-report test-vectors test-differential test-repro \
        test-recovery-drill conformance \
        prose links profiles sbom sbom-check repro-check clean dev-daemon build-app web web-build web-lint web-type-check \
        screens screen-fit ui-race ui-constants dev-check verify-image docs-reachable no-dead-ends \
        image-env image-shell image-system image-repro journeys \
        web-isolation web-csp web-responsive web-site-links device-shots device-shots-check brand brand-check \
        web-check web-root web-copy web-live-check deploy image image-boot-test verify-runtime slow-feedback ui-refusals typeable \
        admin-check admin-deploy admin-live-check

help: ## List available targets
	@grep -hE '^[a-z][a-z-]*:.*?## ' $(MAKEFILE_LIST) \
	  | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[1m%-18s\033[0m %s\n", $$1, $$2}'

install: ## Install dependencies exactly as the lockfile pins them
	# ci, never install. `npm install` may resolve a different tree than the
	# lockfile intends, which breaks the reproducibility claim the manifest
	# root hash rests on.
	npm ci

# --- verification ------------------------------------------------------------
# Each of these is a claim the repository makes about itself.

verify: build test-report ## The five checks from docs/VERIFICATION.md, emits verification-report.json
	@node packages/verify/dist/cli.js

test-report: ## Run the suite and emit the machine-readable report verify consumes
	# verify asserts the status of each individual test rather than trusting the
	# exit code. `it.skip` leaves vitest at exit 0 with success:true, so an
	# exit-code check would certify invariants that never ran.
	@npx vitest run --reporter=json --outputFile=test-report.json > /dev/null

print-manifest-roots: ## The directories MANIFEST.lock covers (for check-manifest-recipe)
	@echo '$(MANIFEST_ROOTS)'

manifest: ## Regenerate MANIFEST.lock from the tracked sources
	# Plain `sha256sum` output format, sorted under LC_ALL=C, so a third party
	# can check it with coreutils rather than with our tool. The root hash is
	# then just `sha256sum MANIFEST.lock`. See docs/VERIFICATION.md.
	#
	# `git ls-files`, not `find` with a list of extensions. The extension list
	# covered .ts/.tsx/.yaml/.json and so left eighteen tracked files unhashed,
	# including packages/ui/index.html (which carries the device CSP), the
	# stylesheet that lays out every screen, all five provisioning verifiers,
	# the digest-pinned Dockerfile, the two patches that pin the verity salt
	# and the ext4 hash seed, and both systemd units. An allowlist of
	# extensions fails open: a file type nobody thought of is silently outside
	# the hash a user compares before entering their PIN. Tracked-or-not is the
	# property that matters, and it is what this target's description has
	# always claimed to use.
	# UNTRACKED FILES ARE REFUSED, because `git ls-files` cannot see them and
	# the hash would be generated as though they did not exist. That is not a
	# hypothetical: this target was run before `git add` on a new device tree
	# overlay, the manifest came out with 320 entries for 321 tracked files, and
	# every check here passed because the lock and the live computation agreed
	# with each other about a file neither could see. CI caught it on the
	# recipe, one commit later. The comment above tells the same story about
	# packages/ui/src/components/Refusal.tsx sitting untracked through a full
	# green run, which is the sharper version: the file was IMPORTED BY NINETEEN
	# SCREENS and contributed nothing to the hash a user compares before
	# entering their PIN.
	@untracked=$$(git ls-files --others --exclude-standard $(MANIFEST_ROOTS)); \
		if [ -n "$$untracked" ]; then \
			echo "make manifest: untracked file(s) under $(MANIFEST_ROOTS):"; \
			echo "$$untracked" | sed 's/^/    /'; \
			echo; \
			echo "  git ls-files does not list these, so the manifest would be written"; \
			echo "  as though they were not there and every check would agree. Stage them"; \
			echo "  first, or delete them."; \
			exit 1; \
		fi
	@git ls-files -z $(MANIFEST_ROOTS) \
	  | LC_ALL=C sort -z | xargs -0 shasum -a 256 > MANIFEST.lock
	@printf 'root hash: '; shasum -a 256 MANIFEST.lock | cut -d' ' -f1
	# docs/VERIFICATION.md prints this hash in a transcript a reader is told to
	# reproduce. Updating it here means it is never a thing someone remembered
	# to do, which is how it came to be four commits out of date.
	@node tools/checks/check-manifest-recipe.mjs --write
	# vercel.json IS DOWNSTREAM OF THIS NUMBER TOO, by a longer route that is
	# easy to miss. The home page renders the verify transcript, whose last
	# line is this root, so moving it rewrites an inline script block, so two
	# of the eight hashes in the site's Content-Security-Policy change. A
	# device commit that never touches apps/web invalidates the published
	# policy. That is not hypothetical either: it is why CI run 34868626168
	# failed on "CSP hashes match the build" with no website change in the
	# commit, and the person reading that failure had no reason to connect it
	# to an overlay they added to provisioning/.
	#
	# Regenerating it needs a full website build, which does not belong in a
	# target that is run while working on the device, so this reports rather
	# than fixes. It reports in three states, because a check that cannot run
	# must not read as a pass: the build output either disagrees with the new
	# root, agrees with it, or is not there to ask.
	@root=$$(shasum -a 256 MANIFEST.lock | cut -d' ' -f1); \
		if [ ! -f apps/web/out/index.html ]; then \
			echo "  site CSP: UNCHECKED, no build at apps/web/out."; \
			echo "            \"make web-check\" settles it before any deploy can."; \
		elif grep -q "$$root" apps/web/out/index.html; then \
			echo "  site CSP: the build at apps/web/out already quotes this root."; \
		else \
			echo "  site CSP: STALE. apps/web/out quotes an older root, so the eight"; \
			echo "            hashes in vercel.json no longer cover the scripts this"; \
			echo "            commit builds. CI fails this as \"CSP hashes match the"; \
			echo "            build\". Fix before pushing:"; \
			echo "                make web-build && node tools/gen-csp.mjs"; \
		fi

manifest-recipe: ## The commands docs/VERIFICATION.md tells you to run print what it says
	# A document is not executable, so the page teaching a stranger how to
	# recompute the root hash had drifted from the tool in four ways at once,
	# including printing a command that omitted a third of the manifest. This
	# runs every transcript in that section.
	@node tools/checks/check-manifest-recipe.mjs

manifest-check: ## Every source under the manifest roots is tracked, and matches MANIFEST.lock
	# BOTH HALVES, because the second one is where the hole was.
	#
	# `shasum -c` answers "does every file the manifest lists still hash to what
	# it says". It cannot answer "does the manifest list every file", and the
	# manifest is built from `git ls-files`, so a source file that has never been
	# staged is outside it and every check in this repository passes. That is not
	# hypothetical: packages/ui/src/components/Refusal.tsx sat untracked through a
	# full green run, imported by nineteen screens, contributing nothing to the
	# root hash a user compares before entering their PIN.
	#
	# An omission is worse than a mismatch. A mismatch is loud; an omission looks
	# exactly like a file that is fine.
	@untracked=$$(git ls-files --others --exclude-standard -- $(MANIFEST_ROOTS)); \
	  if [ -n "$$untracked" ]; then \
	    echo 'UNTRACKED SOURCES UNDER THE MANIFEST ROOTS'; \
	    echo "$$untracked" | sed 's/^/  /'; \
	    echo; \
	    echo '  MANIFEST.lock is built from `git ls-files`, so these are outside the'; \
	    echo '  root hash while being part of the build. Stage them and rerun'; \
	    echo '  `make manifest`, or add them to .gitignore if they are not sources.'; \
	    exit 1; \
	  fi
	@shasum -a 256 -c MANIFEST.lock --status \
	  || { echo 'MANIFEST MISMATCH'; shasum -a 256 -c MANIFEST.lock | grep -v ': OK$$'; exit 1; }
	# AND THE LIST HAS TO BE WHOLE. Everything above passes for a file that was
	# committed without `make manifest`: it is tracked, so it is not untracked,
	# and it is not listed, so shasum never looks at it. Regenerated and
	# compared byte for byte, which is what CI's step has always said it did.
	# By hash rather than `cmp -s`, which stops at the first difference and
	# leaves the generator dying of SIGPIPE in the middle of the report.
	@want=$$(git ls-files -z $(MANIFEST_ROOTS) | LC_ALL=C sort -z | xargs -0 shasum -a 256 | shasum -a 256); \
	  have=$$(shasum -a 256 < MANIFEST.lock); \
	  [ "$$want" = "$$have" ] \
	  || { echo 'MANIFEST.lock IS NOT WHAT `make manifest` WRITES FROM THE TRACKED SOURCES'; \
	       git ls-files -z $(MANIFEST_ROOTS) | LC_ALL=C sort -z | xargs -0 shasum -a 256 \
	         | diff MANIFEST.lock - | grep '^[<>]' | head -20 | sed 's/^/  /'; \
	       exit 1; }
	@printf 'manifest OK, root hash: ' && shasum -a 256 MANIFEST.lock | cut -d' ' -f1

prose: ## No em dashes, no emoji, no overclaiming markers in docs and UI copy
	@node tools/checks/check-prose.mjs

links: ## Every internal link resolves, and every anchor exists on its target
	@node tools/checks/check-links.mjs

invariant-claims: ## The threat model and the specs agree on which invariants hold
	# A row in the threat model's invariant table is a claim about what this
	# device protects. One with no spec behind it is a promise nothing keeps,
	# which this project calls a security bug rather than a documentation chore.
	@node tools/checks/check-invariant-claims.mjs

invariant-ids: ## Every invariant id the tree names is one the tree declares
	# check-invariant-claims reads the threat model and asks whether every id it
	# claims has a spec. Nothing asked the question back, so a comment could name
	# an invariant that did not exist. Five did, including the label on the
	# regression test for the bug where every stored wallet unlocked into 32 zero
	# bytes, and one collided with an unrelated assertion about wireless.
	@node tools/checks/check-invariant-ids.mjs

badges: ## The README's spec and invariant counts are the ones this tree computes
	# The site reads these two numbers out of verification-report.json at build
	# time and fails the build without it. The README types them by hand, so the
	# invariants badge sat at 299 while the verifier counted 300, through every
	# commit that added an invariant. It is the first claim a reader sees and it
	# was the only published number nothing checked.
	#
	# Needs verification-report.json, so it is a prerequisite of `check` and not
	# of `check-fast`. Missing report is a failure there, not a skip.
	@node tools/checks/check-readme-badges.mjs

device-ui: ## The device frontend actually boots under its own CSP. Drives a real browser.
	# check-device-csp reads the policy and judges it, which cannot catch a
	# policy so strict the application never starts. That failure is silent
	# everywhere else: the build succeeds, jsdom tests pass, the panel is black.
	@npm run build:app --workspace @nullroute/ui >/dev/null
	@node tools/checks/check-device-ui.mjs

qr-readback: ## Every code leaving this device fails loudly when it is misread
	# A camera reads a code off this panel into software on a networked machine.
	# If that read is wrong, a plausible-looking result is the failure that costs
	# money. The answer is per payload rather than general, which is why it was
	# never written down: seven codes, seven reasons a misread cannot pass. This
	# keeps the set closed rather than checking the mechanisms, which live in the
	# receiving software and in invariants of this one.
	@node tools/checks/check-qr-readback.mjs

device-csp: ## The device frontend really has the policy INV-NET-3 claims
	# The threat model claimed this policy while packages/ui/index.html carried
	# none: the only CSP in the repo was the website's, and the website is not
	# the device.
	@node tools/checks/check-device-csp.mjs

profiles: ## Hardening profiles validate, and every assertion is falsifiable
	# Enforces the rules a JSON Schema cannot: every assertion carries a
	# verifier, every assertion states what it does NOT cover, and no assertion
	# claims to check at build time a fact only observable on a running device.
	@node tools/checks/check-profiles.mjs
	# A build recipe nothing in CI executes is the same shape of problem: it
	# reads as a working build and checks nothing. This does not check that a
	# recipe works, which it cannot, only that it and the profile declaring it
	# agree and that it says plainly it has never been run.
	@node tools/checks/check-backends.mjs

sbom: ## Emit a CycloneDX SBOM as a build artifact
	@node tools/gen-sbom.mjs

sbom-check: ## The SBOM on disk still matches the installed tree
	@node tools/gen-sbom.mjs --check

declared-deps: ## Every package the device source imports is declared, at an exact version
	# core signed with @noble/curves without declaring it, so its version was
	# whatever @scure pinned and a dependency bump moved it unseen.
	@node tools/checks/check-declared-deps.mjs

repro-check: ## Build twice and assert the output is byte-identical
	@node tools/checks/check-reproducible.mjs

# --- tests -------------------------------------------------------------------

test: ## Unit and property tests across all workspaces
	@npx vitest run

test-vectors: ## Official BIP test vectors from spec/vectors/
	@npx vitest run --project core -t 'official vectors'

test-differential: ## Cross-check against bitcoinjs-lib, an independent implementation
	@npx vitest run --project core -t 'differential'

interop-ur: build ## SeedSigner's own UR decoder reads the frames this device writes (needs the network)
	# The reverse of ur-psbt.json, which cannot be a vector: the frames come from
	# nullroute, so a vector made from them would be nullroute agreeing with
	# itself. See conformance/interop/seedsigner-reads-nullroute.sh.
	@dir=$$(mktemp -d); status=0; \
	conformance/interop/seedsigner-reads-nullroute.sh "$$dir" || status=$$?; \
	rm -rf "$$dir"; exit $$status

conformance-seedsigner: ## The signer profile vectors run against SeedSigner's own code (needs the network once)
	# conformance/adapters/seedsigner.mjs, with SeedSigner and embit fetched at
	# pinned versions and checked by conformance/interop/seedsigner-adapter.sh.
	# Writes conformance/results/seedsigner.json, the report the website's
	# results table reads. SeedSigner has no equivalent for several operations,
	# so cases not run are expected and the runner's own exit status is not the
	# verdict here: a failure missing from conformance/known-failures/seedsigner.json,
	# or a listed one that now passes, fails this target.
	@rm -f conformance/results/seedsigner.json
	@conformance/interop/seedsigner-adapter.sh --report conformance/results/seedsigner.json || true
	@node -e 'const r = JSON.parse(require("node:fs").readFileSync("conformance/results/seedsigner.json", "utf8")); if (r.totals.fail > 0 || r.stale > 0) { console.error(`conformance-seedsigner: $${r.totals.fail} unlisted failures, $${r.stale} listed failures that now pass`); process.exit(1) }'

conformance-krux: ## The signer profile vectors run against Krux's own code (needs the network once)
	# conformance/adapters/krux.mjs, with Krux and its embit submodule fetched
	# at pinned commits and checked by conformance/interop/krux-adapter.sh.
	# Writes conformance/results/krux.json for the website's results table. As
	# for SeedSigner, cases not run are expected, and the verdict is that every
	# failure is listed in conformance/known-failures/krux.json and no listed
	# one now passes.
	@rm -f conformance/results/krux.json
	@conformance/interop/krux-adapter.sh --report conformance/results/krux.json || true
	@node -e 'const r = JSON.parse(require("node:fs").readFileSync("conformance/results/krux.json", "utf8")); if (r.totals.fail > 0 || r.stale > 0) { console.error(`conformance-krux: $${r.totals.fail} unlisted failures, $${r.stale} listed failures that now pass`); process.exit(1) }'

conformance: build ## The signer profile vectors in spec/vectors/signer-profile/, run against this build
	# spec/signer-profile.md is a draft any signer can be checked against, and
	# nullroute is one implementation of it. The expected values come from
	# Bitcoin Core, the BIP texts, coreutils and Coinkite's BBQr code, never from
	# nullroute (conformance/README.md). What nullroute fails today is listed,
	# with the reason, in conformance/known-failures/nullroute.json. Those are
	# findings, not waivers: a new failure fails this target, and so does a
	# listed one that starts passing, so the list cannot outlive the fix.
	@node conformance/run.mjs conformance/adapters/nullroute.mjs \
	  --known-failures conformance/known-failures/nullroute.json \
	  --report conformance-report.json
	# Which requirements a pass covers is stated twice by hand, in the README's
	# coverage table and in each requirement's Check line, and both had drifted
	# from what the cases name. The cases are the ground truth.
	@node tools/checks/check-conformance-coverage.mjs

# Lands with PSBT signing. There is no signature to reproduce until then, and a
# target that passed with nothing to examine would report assurance the project
# has not earned.
test-repro: ## Sign the same PSBT 100 times and cross-check the bytes against libsecp256k1
	# INV-SIG-1 and INV-SIG-2. A hundred signings of one transaction must yield
	# one distinct result, and that result must equal what an independent
	# implementation produces. Self-consistency alone proves nothing: a
	# backdoored nonce is perfectly self-consistent. The second half is the half
	# that means something.
	#
	# By exact name, and failing unless both ran. A vitest name filter that
	# matches nothing passes, and the second name here was a renamed test for
	# long enough that the cross-check had silently stopped running.
	@node tools/run-named-tests.mjs core \
	  produces-byte-identical-signatures agrees-byte-for-byte-on-every-p2wpkh-signature

test-recovery-drill: build ## INV-INTEROP-1. Recover a wallet in Bitcoin Core alone. Needs regtest bitcoind.
	# The most important test here, and the only one that proves this project
	# is ABANDONABLE: the words give the addresses the device shows, derived
	# with OpenSSL and Core, and a Core wallet restored from the words spends
	# with no nullroute code at all. Not part of `make check`, because it
	# needs a bitcoind that most machines do not have, and it exits non-zero
	# rather than skipping when there is none: a vacuous pass on this claim
	# means somebody's funds are unrecoverable and nothing said so.
	@node tools/recovery-drill.mjs

lint: $(ADMIN_DEPS) ## ESLint, including the no-network rule that enforces INV-NET-2
	# The admin console's dependencies first. Type-aware rules resolve its
	# imports from apps/admin/node_modules, and without them every `pg` or
	# `next` import is `any` and the lint fails on code that is fine.
	@npx eslint .

format: ## Apply .prettierrc to everything .prettierignore does not exclude
	@npx prettier --write . --log-level warn
	@echo 'format: applied'

ci-parity: ## Every target `make check` runs is also run by .github/workflows/ci.yml
	# The header of this file has always claimed this and it was not true: CI
	# ran a hand-curated list and eighteen targets were absent from it,
	# including the threat-model honesty gate, the device CSP, and every
	# visual guarantee about the panel. Both comments read as though they
	# covered each other, and only one direction was ever true.
	@node tools/checks/check-ci-parity.mjs

format-check: ## The same, asserted rather than applied
	# WHY THIS IS IN `check` AT ALL. .prettierrc and .prettierignore have been
	# in this repository since the beginning and nothing ever ran them: 142
	# files disagreed with the configuration the project declares, which makes
	# the configuration decoration. That is out of character here, where every
	# other convention is machine-checked rather than remembered, and it is the
	# same failure shape as a lint rule with no test.
	#
	# It also had a cost. ScanScreen's props destructuring had been left half
	# on one line with a blank entry in the middle of it, which is what a
	# botched edit looks like, and it survived because nothing was looking.
	@npx prettier --check . --log-level warn \
	  || { echo; echo '  Run `make format`. The configuration is .prettierrc, and it is'; \
	       echo '  enforced rather than suggested: see the comment on this target.'; exit 1; }
	@echo 'format-check: every file matches .prettierrc'

ui-race: ## The UI tests pass with every mocked daemon answer arriving 50ms late
	# A waitFor satisfied before the answer lands, followed by an assertion about
	# the answer, passes on an idle machine and fails one run in several under
	# load. Twenty-two tests had that shape and read as flakes for weeks. This
	# makes every one of them fail every time instead. See
	# tools/checks/ui-race/rtl-delay-shim.mjs.
	@npx vitest run --config tools/checks/ui-race/vitest.config.mjs

ui-classes: ## Every nr- class the device UI uses has a rule in styles.css
	# The lock screen once shipped entirely unstyled: it used an nr-lock__*
	# naming scheme that was never written into the stylesheet. Types, lint and
	# every unit test passed, because a className is just a string and the tests
	# assert on data-testid. Nothing else in the toolchain checks that a class
	# name refers to something.
	@node tools/checks/check-ui-classes.mjs

type-check: ## TypeScript, no emit, across the whole monorepo, tests included
	@npx tsc --build tsconfig.build.json --force
	# THE TESTS TOO. The build configs cannot include test/, so for the life of
	# the project no test file was type-checked: vitest strips types and runs,
	# and type-aware lint does not report type errors. Thirteen had built up,
	# one of them a test passing two different timeouts, and a library bump
	# rearranged them unseen. Each package's tsconfig.json covers src and test.
	@for config in packages/*/tsconfig.json; do \
	  npx tsc --noEmit -p "$$config" || { echo "type-check: $$config"; exit 1; }; \
	done

# --- build -------------------------------------------------------------------

build: ## Build every package
	# The solution file is named explicitly. A bare `tsc --build` resolves
	# tsconfig.json, which is the lint/IDE config with noEmit and composite off,
	# so it silently emits NOTHING and exits 0. On a workstation that looks fine
	# because dist/ is already there from an earlier build; on a clean checkout
	# the next step cannot find the CLI it just "built". CI caught this.
	@npx tsc --build tsconfig.build.json

# `manifest` before `verify`, on the dev targets only. The daemon refuses to
# start against a stale manifest, which is right on a device and pure friction
# in an edit-run loop: every source change would otherwise need a hand-run
# `make manifest` before the app would launch. Regenerating here does NOT weaken
# the guarantee, because `make manifest-check` in `check` and in CI is what
# asserts the COMMITTED manifest matches the tree, and that is the claim a user
# actually verifies against a release.
dev: build manifest verify ## Run the whole device locally: daemon plus UI at 127.0.0.1:5180
	@bash tools/dev.sh

restart: ## Stop everything and start the local device clean. FRESH=1 also erases local wallets
	# One step instead of two. `make dev` REFUSES to start on top of a previous
	# run, which is right for a script that might be stepping on something you
	# meant to keep, and tedious when you are restarting all afternoon. This is
	# the other half: stop, then start.
	#
	# It does NOT deploy anything. `make deploy` publishes the website to
	# nullroute.diy and has nothing to do with running the device locally.
	#
	# Wallets survive unless you say FRESH=1, which names the directory and
	# counts what it is about to erase.
	@bash tools/dev-restart.sh

dev-daemon: build manifest verify ## Just the daemon, on a Unix socket in /tmp
	@NULLROUTE_SOCKET=$${NULLROUTE_SOCKET:-/tmp/nullrouted.sock} \
	  node --jitless packages/daemon/dist/main.js

build-app: ## Production build of the device UI
	@npm run build:app --workspace @nullroute/ui

# --- the image build host ----------------------------------------------------
# The recipe in provisioning/backends/ needs mmdebstrap, veritysetup and
# genimage, and its README said for months that this repository is developed on
# macOS and therefore cannot run them. A pinned Linux container is a Linux
# machine, and a better one than a borrowed VM: a stranger reproduces it from a
# digest rather than from a description of somebody's laptop.
#
# arm64 on purpose. The target is a Raspberry Pi 4 and cross-building a rootfs
# is a different exercise with different failure modes; on Apple silicon this
# runs natively.
IMAGE_ENV := nullroute-build:local

image-env: ## Build the pinned Linux host the image is built on
	@docker build --platform linux/arm64 -t $(IMAGE_ENV) \
		-f provisioning/build/Dockerfile provisioning/build
	@echo
	@docker run --rm --platform linux/arm64 $(IMAGE_ENV) sh -c '\
		echo "  mmdebstrap  $$(mmdebstrap --version)"; \
		echo "  genimage    $$(genimage --version)"; \
		echo "  veritysetup $$(veritysetup --version)"'
	@echo
	@echo '  This container KERNEL has no dm-verity target, so "veritysetup format"'
	@echo '  computes a root hash here and "veritysetup open" does not work. That'
	@echo '  used to mean nothing here could show a device booting with an'
	@echo '  immutable root, which was a statement about this kernel rather than'
	@echo '  about the work: "make image-boot-test" boots the card under QEMU,'
	@echo '  where the guest kernel does have the target, and requires that a'
	@echo '  modified system partition fails. Raspberry Pi firmware is still not'
	@echo '  exercised, so the boot chain ahead of the kernel is unproven.'

image-shell: image-env ## A shell in the build host, with the repository mounted
	# --privileged for loop devices, which mmdebstrap and genimage both need.
	# SOURCE_DATE_EPOCH from the repository's own last commit, so two builds of
	# one commit produce the same bytes rather than two different timestamps.
	@docker run --rm -it --privileged --platform linux/arm64 \
		-v "$(CURDIR)":/work \
		-e SOURCE_DATE_EPOCH="$$(git log -1 --format=%ct)" \
		$(IMAGE_ENV) bash

# The pinned identifiers, derived once on the host by the same module the
# verifiers use. See provisioning/build/identifiers.mjs for why they are not
# computed in the container.
#
# Through a file rather than repeated -e flags: one of the values is the kernel
# command line, which contains spaces, and a shell that word-splits it hands
# docker seven broken arguments instead of one variable.
IMAGE_ENVFILE := out/build.env

$(IMAGE_ENVFILE):
	@mkdir -p out
	@node provisioning/build/identifiers.mjs > $@

# `build` and `build-app` first: the image carries the daemon's dist/ and the
# frontend's dist-app/, and building them inside the image container would mean
# shipping a toolchain to make a device that never compiles anything.
image-system: build build-app verify image-env $(IMAGE_ENVFILE) ## Build the system partition and print its verity root hash
	@docker run --rm --privileged --platform linux/arm64 \
		-v "$(CURDIR)":/work \
		-e SOURCE_DATE_EPOCH="$$(git log -1 --format=%ct)" \
		-e NULLROUTE_EXPORT_ROOTFS="$${NULLROUTE_EXPORT_ROOTFS:-0}" \
		--env-file $(IMAGE_ENVFILE) \
		$(IMAGE_ENV) /work/provisioning/build/build-system.sh /work/out/system

image-repro: image-env $(IMAGE_ENVFILE) ## Build the card TWICE and run the reproducibility verifier
	# THE ASSERTION THIS WHOLE DIRECTORY EXISTS FOR. A dm-verity root hash that
	# changes between builds of one commit is a number nobody can compare
	# against anything, which makes the lock screen's central claim decorative.
	#
	# Two builds from scratch, not one build hashed twice: the question is
	# whether the pipeline is deterministic, and a second hash of the same bytes
	# cannot answer it.
	#
	# TWO SEPARATE `docker run` INVOCATIONS, and that is the whole point of this
	# recipe rather than a detail of it. Both builds used to run inside one
	# container, and that configuration cannot observe anything the container
	# contributes: mmdebstrap writes the build machine's hostname into
	# /etc/hostname, Docker assigns a fresh random one per run, and the root
	# hash was therefore a function of a container id. Four separate runs gave
	# four different root hashes while this target reported success every time,
	# because inside one container the hostname is constant.
	#
	# A reproducibility check that shares its environment between the two builds
	# measures the half that was never in doubt.
	#
	# Judged by provisioning/checks/, not by a cmp in this file. The whole
	# design rests on the unchanged verifiers deciding, and a Makefile that
	# graded its own output would be the backend influencing its own verdict.
	@docker run --rm --privileged --platform linux/arm64 \
		-v "$(CURDIR)":/work \
		-e SOURCE_DATE_EPOCH="$$(git log -1 --format=%ct)" \
		--env-file $(IMAGE_ENVFILE) \
		$(IMAGE_ENV) /work/provisioning/build/build-system.sh /work/out/repro-a >/dev/null
	@docker run --rm --privileged --platform linux/arm64 \
		-v "$(CURDIR)":/work \
		-e SOURCE_DATE_EPOCH="$$(git log -1 --format=%ct)" \
		--env-file $(IMAGE_ENVFILE) \
		$(IMAGE_ENV) /work/provisioning/build/build-system.sh /work/out/repro-b >/dev/null
	@echo "  build A  $$(cat out/repro-a/root-hash)"
	@echo "  build B  $$(cat out/repro-b/root-hash)"
	@echo
	@$(MAKE) --no-print-directory verify-image \
		IMAGE=out/repro-a/nullroute.img COMPARE=out/repro-b/nullroute.img

image-boot-test: image-env $(IMAGE_ENVFILE) ## Boot the card under QEMU and prove dm-verity rejects a modified partition
	# THE ONLY CHECK HERE THAT ANSWERS TIER 1'S ACTUAL QUESTION. Everything
	# else in provisioning/ reads an artifact at rest and cannot tell a
	# working integrity check from an absent one. This boots the card twice,
	# and the second boot, against an image with one byte flipped inside the
	# system partition, has to fail.
	@docker run --rm --privileged --platform linux/arm64 \
		-v "$(CURDIR)":/work \
		-e SOURCE_DATE_EPOCH="$$(git log -1 --format=%ct)" \
		--env-file $(IMAGE_ENVFILE) \
		$(IMAGE_ENV) sh -c '\
			cd /tmp && \
			eval "$$(grep -E "^(KERNEL_DEB|KERNEL_SHA|KERNEL_VERSION)=" /work/provisioning/build/build-system.sh)" && \
			echo "deb http://snapshot.debian.org/archive/debian/$$NULLROUTE_SNAPSHOT trixie main non-free-firmware" > /etc/apt/sources.list && \
			apt-get update >/dev/null && \
			apt-get download "linux-image-$$KERNEL_VERSION" >/dev/null && \
			echo "$$KERNEL_SHA  $$KERNEL_DEB" | sha256sum -c --quiet - && \
			dpkg-deb -x "$$KERNEL_DEB" /tmp/k && \
			/work/provisioning/build/boot-test.sh \
				/work/out/system/nullroute.img /tmp/k "$$KERNEL_VERSION"'
	# THE GUEST KERNEL IS THE CARD'S OWN, fetched the way build-system.sh
	# fetches it: from the snapshot the card is built from, at the version and
	# digest pinned there and read from there, so the two cannot drift. This
	# used to ask the live mirror for 6.12.94 by name, and failed with apt's
	# exit 100 once Debian moved trixie on to 6.12.107 and dropped it. apt's
	# errors go to the log now; they were discarded, which is why that failure
	# said nothing but its exit code.
	# THE VERDICT IS REACHED HERE, OUTSIDE THE CONTAINER, and that is the
	# design rather than a convenience. The guest printed six /proc files to
	# its console and judged none of them. The image is the artifact under
	# test, so it does not get to grade itself: raw evidence in a log can be
	# re-judged by anyone who has the log, and a PASS printed by a script
	# inside the image can only be believed.
	#
	# It also has to be here. The build container has no node, deliberately.
	@$(MAKE) --no-print-directory verify-runtime

verify-runtime: ## Judge the boot console log from image-boot-test against the profiles
	# The three assertions no inspection of an artifact at rest can answer:
	# mount flags in force, swap in use, sockets listening. REQUIRE makes their
	# absence an error rather than a quiet "not checked", because this target
	# exists for exactly these three and reporting could-not-run and exiting
	# zero would make it decorative.
	@test -f out/system/console-intact.log || { \
	  echo 'make verify-runtime: out/system/console-intact.log does not exist.'; \
	  echo '  It is written by "make image-boot-test", which boots the card.'; \
	  exit 2; \
	}
	@node tools/verify-image.mjs \
	  --console out/system/console-intact.log \
	  --require-checked INV-PROV-11,INV-PROV-12,INV-PROV-15

image: image-system ## Build a flashable card, and the checksum to verify it with
	# IT PRODUCES A CARD NOW, and for a long time it refused to. The refusal was
	# right while the root filesystem had no init and the boot partition had no
	# kernel: a card that boots to nothing wastes an afternoon and reads as a
	# broken project. That is no longer what happens.
	#
	# WHAT IS PROVEN. `make image-boot-test` boots this exact image under QEMU,
	# opens the dm-verity mapping, mounts the erofs root through it, reads every
	# block, pivots into systemd, formats and mounts the state partition, and
	# starts the signing daemon, which checks its own verification report and
	# prints the manifest root before listening. Then it does the same to a copy
	# with one byte changed inside the system partition and requires that one to
	# fail. It does.
	#
	# WHAT IS NOT. No Raspberry Pi has been switched on. QEMU loads the kernel
	# directly, so config.txt, start4.elf and the device trees are carried and
	# never read: the entire firmware path from power-on to the kernel is
	# untested, and it is the part most likely to be wrong. The kiosk browser
	# has never had a display to draw on. Flash this to a spare card, not to the
	# one holding anything.
	@mkdir -p out/release
	@cp out/system/nullroute.img out/release/nullroute-$(shell cat VERSION).img
	@cp out/system/root-hash out/release/system.roothash
	@cd out/release && shasum -a 256 nullroute-$(shell cat VERSION).img system.roothash > SHA256SUMS
	@echo
	@echo "  image        out/release/nullroute-$(shell cat VERSION).img"
	@echo "  root hash    $$(cat out/release/system.roothash)"
	@echo "  checksums    out/release/SHA256SUMS"
	@echo
	@echo "  Verify what you are about to flash, then flash it:"
	@echo
	@echo "    cd out/release && shasum -a 256 -c SHA256SUMS"
	@echo "    sudo dd if=nullroute-$(shell cat VERSION).img of=/dev/diskN bs=4m status=progress"
	@echo
	@echo "  Read the card back and compare before you boot it. docs/INSTALL.md"
	@echo "  has the whole procedure, including how to find the right disk and"
	@echo "  what the device should print on its first boot."

verify-image: ## Check a built artifact against the profiles. ROOT=<dir>, IMAGE=<file>, CONSOLE=<log>, REQUIRE=<ids>
	# ROOT answers what is in the FILES: packages, paths, unit directives, the
	# kernel command line. IMAGE answers what is in the BYTES between and
	# underneath filesystems: the partition table, the verity superblock,
	# filesystem identifiers. Neither can answer the other's questions.
	#
	# Neither is mounted. Mounting needs root, and a verification tool that
	# must run privileged is one people run less often.
	#
	# COMPARE is a second image, for the reproducibility assertion. One image
	# cannot demonstrate that two builds agree, and without it that assertion
	# reports could-not-run rather than passing.
	#
	# An assertion whose verifiers are unwritten prints as "not checked" and is
	# never counted as satisfied. The gap is the status of this work.
	#
	# REQUIRE=INV-PROV-18,INV-PROV-19 names assertions that must come back
	# CHECKED here, not merely not-failing. Reporting could-not-run and exiting
	# zero is this tool's correct behaviour and makes it useless as a gate on its
	# own: a job that exists to check unit exposure goes green on a machine
	# without systemd-analyze, having checked nothing. Whoever runs it knows what
	# their machine was supposed to see, so they say so.
	@test -n "$(ROOT)$(IMAGE)$(CONSOLE)" || { \
	  echo 'make verify-image: pass ROOT=<directory>, IMAGE=<file>, CONSOLE=<log>, or a mix.'; \
	  echo; \
	  echo '  There is no image build system yet, so there is nothing real on'; \
	  echo '  this machine to point it at. To see the image verifiers run:'; \
	  echo; \
	  echo '    make fixture-image'; \
	  exit 2; \
	}
	@node tools/verify-image.mjs \
	  $(if $(ROOT),--root "$(ROOT)") \
	  $(if $(IMAGE),--image "$(IMAGE)") \
	  $(if $(CONSOLE),--console "$(CONSOLE)") \
	  $(if $(COMPARE),--compare "$(COMPARE)") \
	  $(if $(RELEASE),--release "$(RELEASE)") \
	  $(if $(REQUIRE),--require-checked "$(REQUIRE)")

fixture-image: ## Write a synthetic image and run the image verifiers against it
	# Not a build. It writes the superblocks and the partition table at the
	# offsets the published formats put them at, with this release's pinned
	# identifiers, so the verifiers have something to run against before a
	# backend exists. Flashing it produces a card that does nothing.
	#
	# It builds the image TWICE and then a third time with a drifting verity
	# salt, because a verifier nobody has watched fail is a verifier nobody
	# knows works. The third run is expected to fail and says so.
	@mkdir -p .fixture
	@node tools/make-fixture-image.mjs .fixture/a.img
	@node tools/make-fixture-image.mjs .fixture/b.img
	@node tools/verify-image.mjs --image .fixture/a.img --compare .fixture/b.img
	@echo
	@echo 'And now the upstream defect this exists to catch, on purpose:'
	@node tools/make-fixture-image.mjs .fixture/drift.img --drift
	@node tools/verify-image.mjs --image .fixture/drift.img --profile nullroute.os.verity \
	  && { echo 'fixture-image: the drifting salt was NOT caught, which is a bug in the verifier.'; exit 1; } \
	  || echo 'fixture-image: caught, which is the point.'

no-dead-ends: ## No screen traps the user with no way out
	# The device has no back button, no window to close and no keyboard. A
	# screen that renders no exit is a power cycle. SetupScreen shipped that
	# way: "add a wallet", change your mind, and you were stuck.
	@node tools/checks/check-no-dead-ends.mjs
	# A call that changed the device and nothing re-read it. This shipped:
	# wallets.unlock did not refresh, so status.hasWallet stayed false all
	# session and the idle lock never armed. Every test passed.
	@node tools/checks/check-status-refresh.mjs
	# A call type that promises a field the daemon never sends. call() casts
	# parsed JSON and checks nothing, so the compiler will not catch it: the
	# value is undefined at runtime and typed as present.
	@node tools/checks/check-ipc-types.mjs

docs-reachable: ## Every document is registered on the site and linked from the README
	# A document nobody can find is not a published document. This happened
	# twice with the same two files: they built, the sitemap listed them, and
	# the only route in was to type the URL.
	@node tools/checks/check-docs-reachable.mjs

make-targets: ## Every script the Makefile invokes actually exists
	@node tools/checks/check-make-targets.mjs

ipc-reachable: ## Every IPC method the daemon implements is reachable from the UI
	# A feature nobody can reach is not a shipped feature. This has happened
	# twice: the multi-wallet picker, and then message signing, BIP-85 and
	# labels. Both times every test passed, because every test called the
	# daemon directly.
	@node tools/checks/check-ipc-reachable.mjs

header-rule: ## The header offers one exit or none, never one and a half
	# Collapsing three header states into one fixed the look and opened a hole:
	# the identity chip beside the menu is ALSO an exit, since it opens the
	# wallet picker. A screen that withholds the menu and offers a tappable
	# wallet name two inches away has withheld nothing, and the screens that
	# withhold it are the seed words and the transaction review.
	@node tools/checks/check-header-rule.mjs

shell: ## Every shell script this device is built by, checked
	# THE BUG THIS EXISTS FOR, which I wrote today. A comment was put between a
	# line ending in a backslash and the line it continued onto, inside the
	# mmdebstrap invocation that builds the root filesystem. Shell ends the
	# command there, so mmdebstrap ran with no suite and no target, and the
	# image job failed with "No SUITE specified" on a build that had been green
	# an hour earlier.
	#
	# `bash -n` passes on it: the file is valid shell, and what it means is
	# wrong. shellcheck says SC2215, "this flag is used as a command name, bad
	# line break", and points at the exact line. It was installed on this
	# workstation and on the runner, and nothing ran it.
	#
	# Shebang rather than extension: the helpers in provisioning/units have no
	# .sh and the .service files beside them are not shell at all, and feeding
	# those to shellcheck produces pages about unbalanced brackets in a systemd
	# unit. severity=warning, so SC2012's preference for find over ls does not
	# gate a build while SC2215 does.
	@files=$$(grep -rl '^#!.*\(ba\)\?sh' provisioning tools 2>/dev/null | grep -v node_modules); \
		test -n "$$files" || { echo "make shell: found no shell scripts, so this check is blind"; exit 1; }; \
		shellcheck --severity=warning $$files && \
		echo "shell: $$(echo "$$files" | wc -l | tr -d ' ') script(s) clean at warning and above"

screens: build ## Build the screen gallery, a layout harness that never ships to the device
	# BUILT FIRST, DECLARED RATHER THAN LUCKY, which is the same correction
	# `journeys` carries one target below. The gallery imports the screens, the
	# screens import @nullroute/core, and the typecheck below resolves that
	# through packages/core/dist. On a workstation that directory is already
	# there from an earlier build and this passes; on a clean checkout it is not,
	# and tsc reports seven files that cannot find the module.
	#
	# CI IS THE ONLY PLACE THAT EVER SEES A CLEAN CHECKOUT, and CI had not run a
	# job in three days, so nothing saw it. The first green run after the
	# workflow was fixed failed here.
	#
	# TYPECHECKED FIRST. vite builds this with esbuild, which strips types
	# without reading them, and the gallery is not in tsconfig.build.json
	# because it never ships. So a fixture could pass a component anything and
	# three visual guards would go on measuring it: the PSBT fixture spent
	# months rendering a `fee-high` warning, which is not a kind this device
	# emits, on the screen those guards exist to check.
	#
	# A fixture is a claim about what the device can show. An unchecked one is
	# a claim about nothing.
	@npx tsc -p tools/screens/tsconfig.json --noEmit
	@npx vite build --config tools/screens/vite.config.ts

journeys: build-app verify ## Every guided journey completes, in the real app against a real daemon
	# VERIFY TOO, AND THE DAEMON IS THE ONE THAT SAID SO. It refuses to start
	# without a passing verification report describing this exact build, which
	# is the premise of the whole repository, and verification-report.json is
	# written by `make verify`. On a workstation it is there from an earlier run
	# and this dependency is invisible; on a clean checkout the daemon exits 1
	# saying "No verification report was found" and the journeys never begin.
	#
	# CI said that in as many words the first time this harness kept the
	# daemon's output instead of discarding it. Before that it had twelve
	# seconds of silence and "the daemon never created its socket".
	# BUILD FIRST, DECLARED RATHER THAN LUCKY. This serves packages/ui/dist-app,
	# so without the dependency it walks whatever was built last. In a full `make
	# check` that happened to be fresh, because device-ui builds the app inline
	# and runs earlier; on its own it silently drove a stale frontend. That cost
	# real time: a stylesheet change looked like it was not rendering in the real
	# app when it had simply never been built into it.
	# The check that would have caught the device shipping unable to create a
	# wallet. Unit tests run in jsdom, which has no daemon and computes no
	# layout; check-screen-fit measures hand-written fixtures; check-device-ui
	# drives the real frontend and stops at the lock screen because there is
	# nothing behind it. This is the missing half.
	#
	# Its own store directory and its own socket, both temporary, so it never
	# touches wallets on the machine it runs on.
	#
	# Twice: on the 7 inch panel, and on the smallest one the image supports,
	# whose layout is a different one (provisioning/units/panels.tsv, INV-UI-110).
	@node tools/checks/check-journeys.mjs
	@node tools/checks/check-journeys.mjs --panel 360x601

typeable: ## A field somebody has to fill needs something on the panel to fill it with
	# docs/USING.md opens by saying this device has no cursor and no keyboard.
	# No virtual keyboard is installed and cage provides none, so an input with
	# no on-screen TextKeyboard bound to it cannot be filled on the hardware,
	# and can be filled perfectly under `make dev` in a browser. Four screens
	# shipped that way, including the one that answers "is this address mine".
	#
	# Five fields are still unreachable and listed there with the measurement
	# that says why not yet. The list is not permission: it cannot grow without
	# this failing.
	@node tools/checks/check-typeable.mjs

slow-feedback: ## An operation that derives a key has to say so on the screen
	# The bug this exists for shipped on SIX screens and was found by reading.
	# Argon2id at 64 MiB is several seconds on a Pi, and `reseal` is twice
	# that because it opens and then seals. Every one of them showed a
	# disabled button whose label changed to one word, on panels with no
	# other feedback, which is where somebody decides the device has frozen
	# and pulls the power in the middle of a write.
	#
	# It reads the daemon for which methods derive a key rather than trusting
	# the list in the check, because a hand-maintained list of dangerous
	# things is exactly the shape that goes quietly out of date. That half
	# found four paths the hand audit had missed.
	@node tools/checks/check-slow-feedback.mjs

ui-refusals: ## A screen the daemon refuses says why rather than nothing
	# Three times on two screens a daemon call sat in try/finally with no
	# catch, so a refusal put the button back with nothing on screen: the
	# wallet's address list and descriptor, its address check, and the backup
	# check. Every test passed, because a handler that resolves never takes
	# that path. A rethrow to a screen that shows it is marked "Passed on:".
	@node tools/checks/check-ui-refusals.mjs

ui-roles: screens ## Guidance is an info box, not whichever prose style came to hand
	# Three roles, on purpose: a banner means something is wrong, an info box says
	# what the screen is for, a hint is micro-copy beside one control. Before the
	# info box existed there were only the other two, so seventeen paragraphs of
	# screen-level guidance were written as whichever came to hand.
	@node tools/checks/check-ui-roles.mjs

contrast: screens ## No text on the panel is below WCAG AA, in either theme
	# The whole interface is somebody reading characters off a 7 inch panel and
	# acting on them: seed words copied in order, an address compared against a
	# payer's screen, a manifest root compared against a release. In whatever
	# light the room has. Dim text here is the failure mode, not a preference.
	#
	# Measured against what composites under the text rather than read off the
	# tokens, because most of these sit on a translucent mix over a card.
	@node tools/checks/check-contrast.mjs

screen-fit: screens ## Every device screen fits 800x480. Drives a real browser.
	# The panel is fixed hardware: no scrollbar, no window to resize. A control
	# that does not fit is a control that does not exist. jsdom computes no box
	# model, so nothing in the test suite can see this, and check-device-ui
	# reaches only the lock screen because there is no daemon behind it.
	@node tools/checks/check-screen-fit.mjs

dev-check: ## `make dev` still renders a styled application. Drives a real browser.
	# The dev server served the whole device UI with no stylesheet for as long
	# as index.html carried a strict CSP: vite dev injects CSS inline and
	# style-src 'self' blocks it. Every other CSP check reads the production
	# build, where Vite emits an external stylesheet the policy allows.
	@node tools/checks/check-dev-server.mjs

ui-constants: build-app ## Values the frontend restates agree with the daemon that enforces them
	# Same reason as journeys: this reads the built stylesheet, so it has to be
	# built. It was relying on somebody having run build-app first.
	# The UI may not import from packages/daemon, so a few lists exist twice.
	# A colour on one side and not the other is a swatch that produces an
	# error when tapped, and nothing else in the suite looks at both.
	@node tools/checks/check-ui-constants.mjs

clean: ## Remove build output
	rm -rf packages/*/dist apps/web/.next apps/web/out **/*.tsbuildinfo

# --- the website -------------------------------------------------------------
# nullroute.diy. Never ships to the device, never enters MANIFEST.lock.

web: verification-report.json conformance-report.json ## Run the website locally
	@npm run dev --workspace @nullroute/web

# The home page renders the real figures from the last verification run, so the
# site cannot build without a report. The report is generated, never committed
# (committing it would let a stale pass ship), which means a clean checkout has
# to produce one before the site will build at all. Declaring it as a file
# prerequisite rather than calling `verify` unconditionally keeps `make web`
# from re-running the whole suite on every save.
#
# IT DEPENDS ON MANIFEST.lock, and that is not decoration. The report carries
# the manifest root, the home page quotes it, and with no prerequisite at all
# make rebuilt this only when the file was absent. A workstation that had run
# `make verify` once kept the same report across every later device commit and
# built the site around an old root, which `make web-csp` then hashed and
# agreed with. CI could not see it: a fresh checkout has no report and always
# writes a current one, so only a local `make deploy` could publish it, and a
# local `make deploy` is how this site is deployed.
#
# MANIFEST.lock IS NOT THE WHOLE INPUT, which cost a CI run to learn. The report
# also carries the suite's own counts, and the home page renders them: "300
# invariants bound to 811 tests, 1037 tests in the suite". MANIFEST.lock covers
# packages/, spec/ and provisioning/, so a test added under packages/ moves it.
# The tests under this test/ directory are not in any of those, so twenty of
# them were added, the root did not move, make saw nothing to rebuild, and the
# site was built from a report saying 1037 while the suite held 1057. CI builds
# from scratch, got 1057, and the committed CSP hashes covered the other number.
REPORT_INPUTS := MANIFEST.lock vitest.config.ts $(shell git ls-files test 2>/dev/null)

verification-report.json: $(REPORT_INPUTS)
	@$(MAKE) --no-print-directory verify

# THE SAME RULE FOR THE PROFILE'S RESULT. The site's profile section renders
# the conformance run per vector file rather than typing "112 of 112", so it
# needs the run's own report, generated and never committed for the reason the
# verification report is not. Its inputs are the vectors and the implementation
# (both under MANIFEST.lock) and the runner, adapter and known failures under
# conformance/. The site also refuses a report whose vector set is not the one
# on disk, so a stale pass cannot be quoted even if make misses an input.
CONFORMANCE_INPUTS := MANIFEST.lock $(shell git ls-files conformance 2>/dev/null)

conformance-report.json: $(CONFORMANCE_INPUTS)
	@$(MAKE) --no-print-directory conformance

web-build: verification-report.json conformance-report.json ## Production build of the website
	# Always from clean. Turbopack's incremental cache in .next changes the
	# emitted chunk filenames, which changes the inline RSC payload, which
	# changes the sha256 hashes the CSP pins. A warm build and a cold build of
	# identical source therefore produce different hashes. Removing the cache
	# makes the output a function of the source alone, which is what
	# `make web-csp` needs in order to mean anything.
	@rm -rf apps/web/.next apps/web/out
	@npm run build --workspace @nullroute/web

web-lint: ## ESLint the website workspace
	@npm run lint --workspace @nullroute/web

web-type-check: ## TypeScript for the website
	@npm run type-check --workspace @nullroute/web

web-isolation: ## The site loads nothing off-origin but its visit counter, and emits no inline styles
	@node tools/checks/check-web-isolation.mjs

web-csp: ## vercel.json's CSP still matches the built inline script hashes
	@node tools/gen-csp.mjs --check

web-root: ## The built site quotes this tree's manifest root, not an older one
	@node tools/checks/check-site-root.mjs

web-responsive: ## No page scrolls sideways, phone to desktop. Drives a real browser.
	@node tools/checks/check-responsive.mjs

device-shots: screens ## Render real device screens into the website's public directory
	@node tools/gen-device-shots.mjs

device-shots-check: screens ## The committed screenshots still match the frontend
	@node tools/gen-device-shots.mjs --check

# One mark, drawn from apps/web/lib/mark.ts: the header and footer import it,
# and this renders it into icon.svg, the touch icon, favicon.ico and the social
# card. The check needs no browser, so it runs anywhere.
brand: ## Render the site's mark into its favicon, touch icon and social card
	@node tools/gen-brand.mjs

brand-check: ## The committed icons and social card match the mark they are drawn from
	@node tools/gen-brand.mjs --check

web-site-links: ## Every link in the BUILT site resolves, routes and anchors both
	@node tools/checks/check-site-links.mjs

web-copy: ## A docs Copy button copies commands, never output or a seed
	@node tools/checks/check-copy-commands.mjs

web-check: web-lint web-type-check web-build web-isolation web-csp web-root web-responsive web-site-links web-copy ## Every website check

site-check: prose format-check ci-parity links docs-reachable invariant-claims invariant-ids web-check ## Every check CI runs on a docs or website change
	# WHY NOT web-check ALONE. A change to docs/ or apps/web is judged in CI
	# by more than the website's own checks: prose, formatting, links, and the
	# invariant ids the docs cite. A gate typed by hand before each commit
	# missed one of those three times (ci-parity, then web-copy, then
	# format-check), and each time CI failed a commit that was already live.
	# `deploy` depends on this, so nothing ships that CI will reject.
	#
	# It asserts, as CI does, and regenerates nothing. After any change to the
	# site or the docs, run `make web-build && node tools/gen-csp.mjs` first,
	# or web-csp fails on the hashes the change moved.

web-live-check: ## Load the DEPLOYED site in a real browser and assert nothing is broken
	# The one check that caught a broken CSP. Every other check passed while
	# hydration was dead: 200s, correct HTML, perfect screenshots, React #412 in
	# the console and nowhere else.
	@node tools/checks/check-web-live.mjs

deploy: site-check ## Build, hash, and ship those exact bytes to nullroute.diy
	# PREBUILT on purpose. Vercel building the same commit on its own runners
	# emits a different RSC payload than a local build, so the committed CSP
	# hashes would not cover the served scripts. The failure is silent: the page
	# renders and hydration dies with React #412. Deploying prebuilt means what
	# was hashed is what is served.
	@node tools/build-vercel-output.mjs
	# `vercel deploy` prints a warning on every run that package.json declares
	# node 24.x and asks for 22.x. IGNORE IT, and do not resolve it by editing
	# engines. That field is what .npmrc's engine-strict enforces for the build
	# toolchain, and the version it names is the one CI pins in .nvmrc. Vercel
	# reads it to choose a runtime for serverless functions, and this output has
	# none: .vercel/output holds config.json and static, no functions directory.
	# Nothing here runs on their Node at all.
	@npx vercel deploy --prebuilt --prod
	@$(MAKE) --no-print-directory web-live-check

# --- nullroute.diy/admin -----------------------------------------------------
# The owner's console: sign-in, grants, and the contact form's inbox. A server
# with its own lockfile, outside the root workspaces and so outside
# MANIFEST.lock: nothing it installs can move the hash a user compares before
# entering a PIN. Its settings live in apps/admin/.env, never committed.
# Served at nullroute.diy/admin: `make deploy` routes that path to this
# project, so a console deployed before the site's route exists answers only
# at its own vercel.app address.

# npm writes this file at the end of every install, so it is older than the
# lockfile exactly when the installed tree may not match it.
$(ADMIN_DEPS): apps/admin/package-lock.json
	@cd apps/admin && npm ci --no-audit --no-fund --loglevel=error

admin-check: $(ADMIN_DEPS) ## The admin console's types and unit tests
	@cd apps/admin && npx tsc --noEmit && npx vitest run

admin-deploy: admin-check ## Build the admin console, deploy it, and prove it answers as it should
	# A local production build first, as the gate. Vercel then builds the same
	# source on its own runners with the settings it holds; unlike the static
	# site there are no hashes pinned to the build output, so nothing here
	# depends on the two builds being byte-identical.
	@cd apps/admin && npx next build
	@cd apps/admin && npx vercel deploy --prod --yes
	@node tools/checks/check-admin-live.mjs $(ADMIN_ORIGIN)

admin-live-check: ## Ask the DEPLOYED admin console what a stranger would
	@node tools/checks/check-admin-live.mjs $(ADMIN_ORIGIN)

# --- aggregates --------------------------------------------------------------

check-fast: lint shell format-check ci-parity declared-deps ui-race ui-classes ui-constants no-dead-ends header-rule type-check prose links docs-reachable profiles invariant-claims invariant-ids make-targets ipc-reachable slow-feedback ui-refusals typeable device-csp qr-readback test admin-check manifest-check manifest-recipe ## Everything except the slow suites

check: check-fast build verify badges test-vectors test-differential conformance repro-check sbom device-ui screen-fit contrast ui-roles journeys dev-check device-shots-check brand-check web-check ## Everything CI runs
