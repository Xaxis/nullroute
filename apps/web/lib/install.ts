import { commandsOf } from './commands'
import { readRepoFile } from './repo'

/**
 * The commands that run the device on a computer, as docs/INSTALL.md gives
 * them: the console block under "Running it on your computer". The front page
 * shows them, read from the file so the two cannot disagree, and a heading or
 * block that moves stops the build rather than leaving the front page with
 * commands the install chapter no longer gives.
 */
export function tryItCommands(): readonly string[] {
  const text = readRepoFile('docs/INSTALL.md')
  const section = text.split(/^## /m).find((s) => s.startsWith('Running it on your computer\n'))
  const block = section === undefined ? undefined : /```console\n([\s\S]*?)```/.exec(section)?.[1]
  const commands = block === undefined ? undefined : commandsOf(block, 'console')
  if (commands === undefined) {
    throw new Error(
      'nullroute.diy: docs/INSTALL.md has no console block under "## Running it on your computer".'
    )
  }
  return commands.split('\n')
}
