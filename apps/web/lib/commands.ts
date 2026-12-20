/**
 * What a docs code block's Copy button puts on the clipboard, or undefined for
 * a block that gets no button.
 *
 * COMMANDS ONLY. A block marked `console` copies its commands: each line after
 * its `$ ` prompt, with any lines a trailing backslash carries on, and none of
 * the output. Copying the block as drawn put `$ printf ...` and the expected
 * hash on the clipboard, and a shell runs neither. A block marked `bash` is all
 * command.
 *
 * NO BUTTON ON ANYTHING ELSE. Every other block is output, a formula, or a
 * worked example's words and seed. A page about keeping a seed off connected
 * machines should not offer to put twenty-four words on the clipboard, even
 * demonstration ones.
 */
export function commandsOf(text: string, language: string): string | undefined {
  if (language === 'bash' || language === 'sh' || language === 'shell') {
    const all = text.trimEnd()
    return all === '' ? undefined : all
  }
  if (language !== 'console') return undefined
  const commands: string[] = []
  let carried = false
  for (const line of text.split('\n')) {
    if (carried) {
      commands.push(line)
      carried = line.endsWith('\\')
    } else if (line.startsWith('$ ')) {
      const command = line.slice(2)
      commands.push(command)
      carried = command.endsWith('\\')
    }
  }
  return commands.length === 0 ? undefined : commands.join('\n')
}
