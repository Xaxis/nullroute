import type { Metadata } from 'next'
import Link from 'next/link'
import { DocsShell } from '../../components/DocsShell'
import { docHref, loadBook } from '../../lib/docbook'
import { OG_IMAGE } from '../../lib/site'

export const metadata: Metadata = {
  title: 'Documentation',
  description:
    'Install, use and check nullroute: the device, its threat model, the verification procedure, the entropy procedure and the signer profile. Rendered from the repository, byte for byte.',
  openGraph: { title: 'Documentation | nullroute', images: [OG_IMAGE] },
}

/**
 * The front door of the docs: the tasks people arrive to do, then the whole
 * set by group. A reader arrives with a task, not a file name.
 */
export default async function DocsHome() {
  const book = await loadBook()
  const tasks = [
    {
      title: 'Try it on your computer',
      body: 'The device’s own interface in a browser window, from a clone and four commands.',
      href: await docHref('docs/INSTALL.md', 'running-it-on-your-computer'),
    },
    {
      title: 'Get a card for a Pi',
      body: 'Take an unsigned image from CI, which needs a GitHub login and keeps each one 14 days, or build your own.',
      href: await docHref('docs/INSTALL.md', 'a-card-from-ci-for-bring-up'),
    },
    {
      title: 'Sign a transaction',
      body: 'What the review screen shows, and what it blocks or refuses.',
      href: await docHref('docs/USING.md', 'signing-a-transaction'),
    },
    {
      title: 'Check a device',
      body: 'Five checks you can run without trusting this project.',
      href: await docHref('docs/VERIFICATION.md', 'the-five-things-you-can-check'),
    },
  ]

  return (
    <DocsShell book={book} here="/docs">
      <header className="max-w-[46rem]">
        <h1 className="font-semibold text-[2.25rem] leading-[1.1] tracking-[-0.022em] text-ink sm:text-[2.75rem]">
          Documentation
        </h1>
        <p className="mt-4 text-[1.0625rem] leading-relaxed text-body">
          Everything about nullroute, from a first run on your laptop to the threat model. Every
          page is rendered from a file in the repository, and names that file at its foot.
        </p>
      </header>

      <section aria-labelledby="tasks" className="mt-10">
        <h2
          id="tasks"
          className="font-semibold text-[1.25rem] leading-snug tracking-[-0.01em] text-ink"
        >
          Start with a task
        </h2>
        <ul className="mt-3 border-t-[1.5px] border-ink">
          {tasks.map((task) => (
            <li key={task.href} className="border-b border-line">
              <Link
                href={task.href}
                className="group grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[13rem_minmax(0,1fr)_auto] sm:items-baseline"
              >
                <span className="font-semibold text-ink group-hover:text-link">{task.title}</span>
                <span className="text-[0.9375rem] leading-snug text-body">{task.body}</span>
                <span
                  aria-hidden="true"
                  className="hidden text-muted group-hover:text-link sm:inline"
                >
                  &rarr;
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      {/* Every chapter, by group, at every width. Hidden beside the sidebar,
          the desktop page was a title, four tasks and empty paper, less than
          a phone showed; the sidebar names chapters, only this says what each
          one covers. */}
      {book.groups.map((group) => (
        <section key={group.name} aria-label={group.name} className="mt-12">
          <h2 className="font-semibold text-[1.25rem] leading-snug tracking-[-0.01em] text-ink">
            {group.name}
          </h2>
          <ul className="mt-3 border-t-[1.5px] border-ink">
            {group.items.map((item) => {
              const entry =
                item.kind === 'chapter'
                  ? {
                      href: item.chapter.href,
                      title: item.chapter.meta.title,
                      summary: item.chapter.meta.summary,
                      pages: item.chapter.sections.length,
                    }
                  : { href: item.page.href, title: item.page.title, summary: item.page.summary }
              return (
                <li key={entry.href} className="border-b border-line">
                  <Link
                    href={entry.href}
                    className="group grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[13rem_minmax(0,1fr)_4.5rem] sm:items-baseline"
                  >
                    <span className="font-semibold text-ink group-hover:text-link">
                      {entry.title}
                    </span>
                    <span className="text-[0.9375rem] leading-snug text-body">{entry.summary}</span>
                    <span className="text-[0.75rem] text-muted tabular-nums sm:text-right">
                      {entry.pages === undefined ? '' : `${String(entry.pages)} pages`}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </DocsShell>
  )
}
