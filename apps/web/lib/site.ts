/**
 * Where this repository lives, in one place.
 *
 * The URL was written out in four files. That is survivable for a link in a
 * footer and not survivable for the one in `rehypeRepoLinks`, which has to
 * build a blob URL for any document the site does not publish: a fifth copy
 * inside a link rewriter is a copy that goes stale silently, on a link a reader
 * follows to check something.
 */
export const REPO_URL = 'https://github.com/Xaxis/nullroute'

/** A repo-relative path, as a link to the file on the default branch. */
export function repoBlobUrl(path: string): string {
  return `${REPO_URL}/blob/main/${path}`
}

/**
 * The social card, shared by every page. Rendered by `make brand` from the same
 * mark as the favicon. Declared once because a page that sets its own
 * `openGraph` replaces the layout's object whole rather than merging into it,
 * and a document page that forgot the image would share as a bare link.
 */
export const OG_IMAGE = {
  url: '/brand/og.png',
  width: 1200,
  height: 630,
  alt: 'nullroute. An air-gapped Bitcoin signer you build from a Raspberry Pi.',
  type: 'image/png',
} as const

/**
 * The visit counter: Overlook, the owner's own cookieless analytics, and the one
 * thing this site loads from another origin.
 *
 * WEBSITE ONLY. The device frontend is a different build (packages/ui) under a
 * different policy (INV-NET-3) and must never carry this. apps/web never ships
 * to the device, so nothing here can reach it.
 *
 * Kept to a visit count on purpose. `outbound: false` stops it reporting link
 * clicks and downloads, and `vitals: 0` stops it loading a second script for Web
 * Vitals. The policy in tools/lib/site-headers.mjs allows exactly `src` and the
 * endpoint beside it, and tools/checks/check-web-isolation.mjs fails the build
 * if a page loads it with any other settings, or loads anything else at all.
 */
export const VISIT_COUNTER = {
  src: 'https://overlook.technology/s.js',
  site: 'ws_5bd4fpcbpb',
} as const

/**
 * Where the contact form sends a message: the admin console (apps/admin), which
 * stores it and then emails the maintainer. It is served at /admin on this
 * origin (ADMIN_PATH and CONTACT_ENDPOINT in tools/lib/site-headers.mjs), so
 * the CSP's 'self' covers it. Nothing is sent until the reader presses Send.
 */
export const CONTACT_ENDPOINT = '/admin/api/contact'

/**
 * The maintainer's way into the admin console, linked quietly from the footer.
 * Signed out, the console sends it on to its sign-in page; signed in, it opens.
 * A plain link, not next/link: /admin is the console's, not a page of this
 * static build, so the client router has no payload to fetch for it.
 */
export const ADMIN_SIGNIN_URL = '/admin'

/**
 * What a message is about. The admin console holds the same list and refuses a
 * topic it does not know, so a value here that it lacks fails loudly in testing.
 */
export const CONTACT_TOPICS: readonly (readonly [string, string])[] = [
  ['question', 'A question'],
  ['feedback', 'Feedback on the device or the docs'],
  ['review', 'Reviewing or contributing'],
  ['funding', 'Funding or grants'],
  ['press', 'Press'],
  ['other', 'Something else'],
]

/**
 * The header: four places, not six. The detail lives in the docs, so the
 * header names the docs, the one task a skeptic arrives to do (verify), the
 * standard this project offers every other signer, and where it stands.
 */
export const NAV: readonly { href: string; label: string }[] = [
  { href: '/docs', label: 'Docs' },
  // The two chapters a newcomer and a reviewer each come for. Without them
  // the only way to the install steps on a phone was a small link in the hero.
  { href: '/docs/install', label: 'Install' },
  { href: '/docs/threat-model', label: 'Threat model' },
  { href: '/docs/verification', label: 'Verification' },
  { href: '/profile', label: 'Signer profile' },
  { href: '/status', label: 'Status' },
]

/** Where "Get started" goes: the first page a newcomer can act on. */
export const START_HREF = '/docs/install'
