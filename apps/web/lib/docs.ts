import { readRepoFile } from './repo'

/**
 * The documentation set, rendered straight from files in the repository.
 *
 * The site holds no copy of its own. The page you read here and the file a
 * reviewer reads in the repository are the same bytes, so the published
 * documentation cannot drift from the documentation that ships with the code.
 * That matters more than usual for a project whose threat model is a
 * deliverable.
 *
 * EACH FILE IS A CHAPTER AND EACH OF ITS SECTIONS IS A PAGE. The files were
 * published one per page, which made "Using the device" a single 48,000
 * character scroll and gave a reader no map of the whole set. lib/docbook.ts
 * splits every file at its second-level headings, keeping the anchors GitHub
 * gives the whole file, so a link written in the repository still lands on
 * the right paragraph here.
 */
export type DocGroup = 'Get started' | 'Use it' | 'Trust it' | 'Standards' | 'Project'

export const GROUPS: readonly DocGroup[] = [
  'Get started',
  'Use it',
  'Trust it',
  'Standards',
  'Project',
]

export interface DocMeta {
  readonly slug: string
  readonly file: string
  readonly title: string
  readonly group: DocGroup
  /** One sentence for the docs home and the chapter's description. */
  readonly summary: string
  /** Requirement ids (SP-ENT-1) become link targets. The signer profile only. */
  readonly requirements?: boolean
  /**
   * Summaries written by hand, keyed by section id, for the sections whose
   * opening sentences mislead on their own: "Not built yet" over a section
   * three quarters built, "One of them exists", a bare requirement id. Every
   * other section is summarised from its first sentences. A key that names no
   * section stops the build, so a renamed heading cannot strand its summary.
   */
  readonly sectionSummaries?: Readonly<Record<string, string>>
  /**
   * The block a reader comes to the chapter for, shown on its front page
   * above the list of sections: the commands, the five checks and what each
   * misses, what crosses the air gap. A chapter page that was only a list of
   * links made a reader click before learning anything. Named by section id
   * and the kind of block; the first of that kind directly in the section is
   * taken with what leads up to it from its heading, and a name that finds
   * none stops the build.
   */
  readonly lead?: { readonly section: string; readonly block: 'pre' | 'table' }
}

export const DOCS: readonly DocMeta[] = [
  {
    slug: 'install',
    file: 'docs/INSTALL.md',
    title: 'Install',
    group: 'Get started',
    lead: { section: 'running-it-on-your-computer', block: 'pre' },
    summary:
      'Run the whole device on your computer, build or download a card, flash it, and what the device does at first boot.',
    sectionSummaries: {
      'running-it-on-your-computer':
        'The device’s own interface in a browser window, from a clone of the source and four commands. Needs Linux or macOS, Node 24, git and about 550 MB.',
      'what-you-need':
        'A Pi 5, 4, 3B, 3B+ or Zero 2 W, the official 7 inch panel, Touch Display 2 or a HyperPixel 4.0, and a USB webcam. The image has no radio drivers.',
      'what-the-device-does-at-boot':
        'Six steps from firmware to lock screen, with nothing to type: dm-verity mounts the system read only, the daemon checks its verification report, and Chromium draws the lock screen.',
      'verifying-before-you-flash-and-the-tiers':
        'Tier 0 is three checks of your own: build the image twice and compare, check it against SHA256SUMS, and read the card back. Tier 1 detects a modified system partition and does not prevent it.',
    },
  },
  {
    slug: 'using',
    file: 'docs/USING.md',
    title: 'Using the device',
    group: 'Use it',
    summary:
      'Every screen: making a wallet, receiving, signing, multisig, backups, and what the device refuses and why.',
  },
  {
    slug: 'entropy',
    file: 'docs/ENTROPY.md',
    title: 'Entropy and seeds',
    group: 'Use it',
    lead: { section: 'modes', block: 'table' },
    summary:
      'How dice become a seed, byte for byte, with a worked example you can reproduce with sha256sum.',
    sectionSummaries: {
      'why-this-document-exists':
        'Every step from dice to words is published, so you can recompute a seed on another machine with sha256sum and any BIP-39 tool.',
      references:
        'The standards this chapter relies on: HKDF (RFC 5869), BIP-39, BIP-32 and SHA-256 (FIPS 180-4).',
    },
  },
  {
    slug: 'threat-model',
    file: 'docs/THREAT-MODEL.md',
    title: 'Threat model',
    group: 'Trust it',
    lead: { section: 'what-the-air-gap-does-and-does-not-do', block: 'table' },
    summary:
      'What the device defends against, what it only mitigates, and what it cannot do, the air gap included.',
    sectionSummaries: {
      'out-of-scope':
        'No secure element: a copied card is held back by your passphrase and Argon2id alone. Also out: secure erasure, physical and side channel attacks, an image tampered with before first boot, evil maid without secure boot, malicious hardware, and your own operational security.',
      'partially-in-scope-mitigated-but-do-not-rely-on-it':
        'Device substitution, a device left unlocked, and hostile QR codes are mitigated in part. The features for someone under coercion are planned for phase 7 and not built.',
      'what-the-air-gap-does-and-does-not-do':
        'What crosses between the device and your computer, in which direction, what the gap stops, and the attacks it leaves open.',
      'the-trust-boundary-between-the-signer-and-the-wallet-layer':
        'The design keeps a signer and a lower-assurance wallet layer apart, so the wallet can propose transactions and never sign them. Only the signer has been written.',
    },
  },
  {
    slug: 'verification',
    file: 'docs/VERIFICATION.md',
    title: 'Verification',
    group: 'Trust it',
    lead: { section: 'the-five-things-you-can-check', block: 'table' },
    summary:
      'Five checks you can run yourself, with or without this project’s tools, and how to build a device a stranger can check.',
    sectionSummaries: {
      'building-a-device':
        'Building a card whose image a stranger can check: the hardware, what the hardening does, the three provisioning tiers, and verifying an image.',
      '5-recovering-without-nullroute':
        'Check that your export restores in Bitcoin Core and that your words give the same wallet, and what the CI drill proves: Core spending from the words alone, for every wallet type. If this fails, your funds depend on this project.',
      'what-verification-does-not-give-you':
        'It does not verify the operating system, the hardware or the dependencies, or that the specs are the right ones, and it does not prove the absence of bugs.',
    },
  },
  {
    slug: 'security',
    file: 'SECURITY.md',
    title: 'Security policy',
    group: 'Trust it',
    summary:
      'Report a flaw privately through GitHub, acknowledged within 72 hours, and what is in scope.',
  },
  {
    slug: 'signer-profile',
    file: 'spec/signer-profile.md',
    title: 'Signer profile',
    group: 'Standards',
    summary:
      'A draft standard for what any air-gapped signer should show you and refuse to do, written to be met by more than one device.',
    requirements: true,
    sectionSummaries: {
      '1-conventions':
        'How to read a requirement: the RFC 2119 words, the terms used, and the Check line that names how each one is tested.',
      '8-out-of-scope':
        'What no requirement here defends against, among them physical extraction, side channels, an unverified boot chain, malicious hardware, coercion, unfair dice, a user who does not read the screen, and a quantum computer.',
      '9-change-log':
        'Every change to the profile since the first draft of 24 September 2026, and the reason for it.',
      '2-entropy':
        'How a signer turns dice into a seed that anyone can recompute, and what it must say before it chooses a seed itself.',
      '3-pre-signing-review':
        'What a signer shows before it signs: every output and address, change it can prove, the fee, locks, and the warnings that block signing.',
      '6-transport':
        'How transactions and keys cross by QR code: a bare code when one frame holds it, animated BBQr or UR when it does not, and never two transfers mixed into one.',
    },
  },
  {
    slug: 'conformance',
    file: 'conformance/README.md',
    title: 'Conformance kit',
    group: 'Standards',
    summary:
      'Portable test vectors and a runner that holds any signer to the profile through an adapter of its own.',
    sectionSummaries: {
      layout:
        'Where everything is: the vector files and their SHA256SUMS, the runner, an adapter and a known failures list per signer, and the scripts that produced the vectors.',
      'writing-an-adapter':
        'An adapter is an ES module the runner imports, with one function per operation your signer supports. A case whose function is missing is reported as not run.',
      'which-requirements-the-vectors-check':
        'Which requirements a vector file checks, which it checks only in part, which only an implementation’s own tests check, and which need a manual procedure.',
    },
  },
  {
    slug: 'interop',
    file: 'spec/interop/README.md',
    title: 'Interop fixtures',
    group: 'Standards',
    summary:
      'Real files from Sparrow and Bitcoin Core that the device reads or refuses, and every known gap.',
  },
  {
    slug: 'contributing',
    file: 'CONTRIBUTING.md',
    title: 'Contributing',
    group: 'Project',
    summary:
      'The rules a change is held to: a spec with the code, every invariant bound to a test, and no new dependency without asking.',
    sectionSummaries: {
      'the-rules-everything-else-follows-from':
        'No invented cryptography, no dependency without asking, no network capability, no feature whose spec is incomplete, and the requirement wins over convenience.',
      'the-website-is-not-the-device':
        'nullroute.diy is built from this repository and never ships to the device. It sits outside the manifest, so a change to a page cannot move the root.',
    },
  },
]

/**
 * Where the site shows the README's parts table (components/PartsList): a
 * section added to the install chapter's What you need page. A docs link to
 * the README's table lands here instead of on GitHub, because the same rows
 * sit just below the sentence that links to them.
 */
export const PARTS = {
  page: '/docs/install/what-you-need',
  id: 'parts-and-prices',
  title: 'Parts and prices',
  readme: 'README.md#what-you-need-to-build-one',
} as const

/**
 * The pages of the docs that are not cut from a file, in the same frame as
 * the chapters: built at build time from what the repository records (the
 * README's status table, the conformance results, the changelog), or written
 * for the site (about, contact, the limits and the datasheet the front page
 * used to carry). Every page of the site but the front one sits in the
 * sidebar, so a reader is never on a page with no map of the rest.
 */
export interface PageMeta {
  readonly href: string
  readonly title: string
  readonly group: DocGroup
  /** One sentence: the page's lead, and its line on the docs home. */
  readonly summary: string
  /** The chapter it is listed before in its group; after them all when absent. */
  readonly before?: string
}

export const PAGES: readonly PageMeta[] = [
  {
    href: '/docs/before-you-use-it',
    title: 'Before you use it',
    group: 'Get started',
    summary:
      'Five limits that change what you should do with the device: custody, the card, the screens, boot and recovery.',
  },
  {
    href: '/docs/specifications',
    title: 'Specifications',
    group: 'Get started',
    summary:
      'What the device does and refuses, line by line, each with the section that says it in full.',
  },
  {
    href: '/profile',
    title: 'Profile overview',
    group: 'Standards',
    before: 'signer-profile',
    summary:
      'What the signer profile asks of any air-gapped signer, the positions others may reject, where nullroute falls short of it, and what running other signers against it found.',
  },
  {
    href: '/status',
    title: 'Status and roadmap',
    group: 'Project',
    before: 'contributing',
    summary:
      'What is built, what comes next and what each step proves, and the latest changes to the device.',
  },
  {
    href: '/about',
    title: 'About',
    group: 'Project',
    summary:
      'Who writes nullroute, what happens to your funds if the project stops, where help is worth most, and its licence.',
  },
  {
    href: '/contact',
    title: 'Contact',
    group: 'Project',
    summary:
      'A question, feedback or an offer to review, sent to the maintainer. Security flaws go through the security policy instead.',
  },
]

export function pageByHref(href: string): PageMeta {
  const page = PAGES.find((p) => p.href === href)
  if (page === undefined) throw new Error(`docs: no page at ${href} in PAGES`)
  return page
}

export function docBySlug(slug: string): DocMeta | undefined {
  return DOCS.find((d) => d.slug === slug)
}

export function docByFile(file: string): DocMeta | undefined {
  return DOCS.find((d) => d.file === file)
}

export function readDoc(meta: DocMeta): string {
  return readRepoFile(meta.file)
}
