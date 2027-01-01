import type { Metadata, Viewport } from 'next'
import Link from 'next/link'
import { Mark } from '@/components/Mark'
import { NavLinks } from '@/components/NavLinks'
import { Search } from '@/components/Search'
import { ShortHash } from '@/components/report'
import { PARTS } from '@/lib/docs'
import { readFacts } from '@/lib/facts'
import { ADMIN_SIGNIN_URL, OG_IMAGE, REPO_URL, START_HREF, VISIT_COUNTER } from '@/lib/site'
import '../styles/globals.css'

export const metadata: Metadata = {
  metadataBase: new URL('https://nullroute.diy'),
  title: {
    default: 'nullroute: an air-gapped Bitcoin signer you build from a Raspberry Pi',
    template: '%s | nullroute',
  },
  description:
    'An air-gapped Bitcoin signer you build from a Raspberry Pi. A seed from dice rolls you can recompute by hand, transactions by QR code, deterministic signatures, and one hash over all of its own code. A draft signer profile and conformance kit any signer can run. Pre-release, unaudited, hardware bring-up next.',
  openGraph: {
    title: 'nullroute',
    description: 'An air-gapped Bitcoin signer you build from a Raspberry Pi.',
    url: 'https://nullroute.diy',
    siteName: 'nullroute',
    type: 'website',
    images: [OG_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'nullroute',
    description: 'An air-gapped Bitcoin signer you build from a Raspberry Pi.',
    images: [OG_IMAGE],
  },
  robots: { index: true, follow: true },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f4f1' },
    { media: '(prefers-color-scheme: dark)', color: '#08090b' },
  ],
  width: 'device-width',
  initialScale: 1,
}

/** The footer's map of the site, in three columns. */
const FOOTER: readonly { title: string; links: readonly { href: string; label: string }[] }[] = [
  {
    title: 'Device',
    links: [
      { href: '/', label: 'Overview' },
      { href: START_HREF, label: 'Install' },
      { href: PARTS.page, label: 'Parts' },
      { href: '/docs/specifications', label: 'Specifications' },
      { href: '/status', label: 'Status and roadmap' },
    ],
  },
  {
    title: 'Docs',
    links: [
      { href: '/docs/before-you-use-it', label: 'Before you use it' },
      { href: '/docs/using', label: 'Using the device' },
      { href: '/docs/threat-model', label: 'Threat model' },
      { href: '/docs/verification', label: 'Verification' },
      { href: '/profile', label: 'Signer profile' },
    ],
  },
  {
    title: 'Project',
    links: [
      { href: REPO_URL, label: 'GitHub' },
      { href: '/docs/contributing', label: 'Contributing' },
      { href: '/docs/security', label: 'Report a flaw' },
      { href: '/about', label: 'About' },
      { href: '/contact', label: 'Contact' },
      { href: `${REPO_URL}/blob/main/LICENSE`, label: 'MIT licence' },
    ],
  },
]

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const facts = readFacts()

  return (
    <html lang="en">
      <head>
        {/* The text face only, which is Plex Sans now that body copy is set
            in it. The others arrive when the first heading or transcript
            needs them, and a page that preloads five fonts is a page that
            waits for five fonts. */}
        <link
          rel="preload"
          href="/fonts/IBMPlexSans-Regular-Latin1.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      </head>
      <body className="min-h-screen flex flex-col">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-[3px] focus:bg-ink focus:px-3 focus:py-2 focus:font-sans focus:text-sm focus:text-paper"
        >
          Skip to the content
        </a>

        {/* The header wraps rather than scrolls. A horizontal scroller with no
            visible affordance had the last links off the right edge of a 320px
            screen, reachable only by a swipe nobody knew to try. */}
        <header className="site-header">
          <div className="frame">
            <Link href="/" className="brand">
              <Mark className="size-[1.125rem] shrink-0 text-signal" />
              nullroute
            </Link>
            <nav aria-label="Site" className="site-nav">
              <NavLinks />
            </nav>
            <div className="site-tools">
              <Search />
              {/* Below lg the header has room for one row only if this goes;
                  the hero and the footer both link the source. */}
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden lg:inline text-body hover:text-ink transition-colors"
              >
                GitHub <span aria-hidden="true">&#8599;</span>
              </a>
            </div>
          </div>
        </header>

        {/* Each page renders its own <main id="main" className="flex-1">, so
            the front page can carry data-page="home": Overlook's uptime probe
            reads that instead of copy, which three edits have removed. */}
        {children}

        <footer className="site-footer">
          <div className="frame">
            <div className="min-w-0 space-y-3">
              <span className="brand">
                <Mark className="size-4 shrink-0 text-signal" />
                nullroute
              </span>
              <p className="max-w-sm">
                An open source, air-gapped Bitcoin signer for the Raspberry Pi. Pre-release and
                unaudited: keep real money off it until it has run on real hardware and someone
                other than the author has reviewed it.
              </p>
              <p className="max-w-sm text-[0.8125rem] text-muted">
                Built from manifest root <ShortHash value={facts.rootHash} /> after a verification
                run that {facts.passed ? 'passed' : 'FAILED'}. Every figure on this site is read
                from the repository at build time.
              </p>
              <p className="text-[0.8125rem] text-muted">
                <a href={ADMIN_SIGNIN_URL} className="hover:text-ink transition-colors">
                  Maintainer sign-in
                </a>
              </p>
            </div>
            {FOOTER.map((column) => (
              <div key={column.title} className="min-w-0">
                <h2>{column.title}</h2>
                <ul>
                  {column.links.map((link) => (
                    <li key={link.href}>
                      {link.href.startsWith('http') ? (
                        <a href={link.href} target="_blank" rel="noopener noreferrer">
                          {link.label} <span aria-hidden="true">&#8599;</span>
                        </a>
                      ) : (
                        <Link href={link.href}>{link.label}</Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {/* SAY WHAT THE COUNTER DOES, on every page it runs on. The site
                is the one part of this project that counts anything, and a
                reader of a threat model is owed the boundary between the two
                stated plainly rather than inferred from a policy header. */}
            <div className="site-footer-note space-y-2">
              <p className="max-w-[88ch]">
                This website counts visits, without cookies: each page view sends the page, the
                referring site, your browser and device type, and how long and how far the page was
                read. Your IP address is used only to count each day&rsquo;s visitors and to find a
                rough location, and is never stored. Open any page with{' '}
                <code className="code">?ov_ignore=1</code> to stop counting this browser. The device
                has no analytics: its frontend can reach nothing but its own daemon (
                <span className="whitespace-nowrap">INV-NET-3</span>).
              </p>
              <p>
                Type is IBM Plex and DejaVu Sans Mono, served from this domain. The drawings are
                made from Raspberry Pi&rsquo;s published mechanical drawings.
              </p>
            </div>
          </div>
        </footer>

        {/* The visit counter (see VISIT_COUNTER in lib/site.ts).

            A plain deferred <script>, not next/script. next/script injects
            the tag from client code after hydration, so it would be absent
            from the served HTML: a reader viewing the source would not see
            it, and tools/checks/check-web-isolation.mjs, which reads the
            built HTML, could not hold it to its settings. Here it is in every
            page's bytes, where both can. */}
        <script
          defer
          src={VISIT_COUNTER.src}
          data-site={VISIT_COUNTER.site}
          data-outbound="false"
          data-vitals="0"
        />
      </body>
    </html>
  )
}
