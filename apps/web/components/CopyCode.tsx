'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { commandsOf } from '../lib/commands'

/**
 * A copy button above each command block in a docs page.
 *
 * ADDED AFTER LOAD, NOT RENDERED. The docs are repository Markdown rendered at
 * build time, and a button that does nothing without JavaScript should not be
 * in the page for a reader who has none. This finds each block once the page
 * is up and wraps it, so the block itself is untouched.
 *
 * Which blocks get one, and what it copies, is lib/commands.ts. The button
 * sits in its own row above the block: in the block's corner it covered the
 * end of the first line, which on the dice worked example is the part of the
 * roll string a reader checks by eye.
 */
export function CopyCode() {
  const path = usePathname()
  useEffect(() => {
    for (const pre of document.querySelectorAll<HTMLPreElement>('.prose-doc pre')) {
      if (pre.parentElement?.classList.contains('code-wrap') === true) continue
      const code = pre.querySelector('code')
      const language = /\blanguage-(\S+)/.exec(code?.className ?? '')?.[1] ?? ''
      const commands = commandsOf(code?.textContent ?? pre.textContent, language)
      if (commands === undefined) continue
      const wrap = document.createElement('div')
      wrap.className = 'code-wrap'
      pre.replaceWith(wrap)
      // A line a backslash carries on is the same command, not another one.
      const count = commands
        .split('\n')
        .filter((_, i, all) => !(all[i - 1] ?? '').endsWith('\\')).length
      const label = language !== 'console' ? 'Copy' : count === 1 ? 'Copy command' : 'Copy commands'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'code-copy'
      button.textContent = label
      button.addEventListener('click', () => {
        navigator.clipboard.writeText(commands).then(
          () => {
            button.textContent = 'Copied'
            setTimeout(() => {
              button.textContent = label
            }, 1600)
          },
          () => {
            button.textContent = 'Select and copy'
          }
        )
      })
      wrap.append(button, pre)
    }
  }, [path])
  return null
}
