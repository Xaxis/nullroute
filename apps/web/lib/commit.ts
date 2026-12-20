import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { REPO_ROOT, repoPath } from './repo'

/**
 * The commit whose MANIFEST.lock is the one this build quotes the root of, or
 * undefined when the working MANIFEST.lock is not committed.
 *
 * WHY THE HOME PAGE NEEDS IT. "Check it yourself" tells a reader to clone the
 * source and recompute the root. A clone gets the newest commit, and the first
 * commit after a deploy that touches the device's code has a different root,
 * so an honest reader would find a mismatch and, as the page tells them, stop.
 * Naming the commit lets them check out the code the page describes.
 *
 * Only when the bytes agree. The landing pipeline builds the site before a
 * unit is committed, so HEAD's MANIFEST.lock can be the previous one; quoting
 * HEAD then would pair a root with a commit that does not have it. Such a build
 * names no commit, tools/build-vercel-output.mjs refuses to publish it, and
 * tools/checks/check-site-root.mjs checks a named commit against the root.
 */
export function manifestCommit(): string | undefined {
  const git = (...args: readonly string[]): Buffer =>
    execFileSync('git', args, { cwd: REPO_ROOT, maxBuffer: 16 * 1024 * 1024 })
  const head = git('rev-parse', 'HEAD').toString('utf8').trim()
  if (!/^[0-9a-f]{40}$/.test(head)) {
    throw new Error(
      `nullroute.diy: git rev-parse HEAD printed ${JSON.stringify(head)}, not a commit`
    )
  }
  const committed = git('show', `${head}:MANIFEST.lock`)
  return committed.equals(readFileSync(repoPath('MANIFEST.lock'))) ? head : undefined
}
