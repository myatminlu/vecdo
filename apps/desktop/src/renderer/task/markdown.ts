// The blocks of the Markdown that agents write, without React, so that tests can check them.

export type Part =
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'heading'; text: string }
  /** `language`: what the block says after its three backticks, in small letters, like "bash". */
  | { kind: 'code'; text: string; language: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'rule' }

const BULLET = /^\s*[-*+]\s+(.*)$/
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/

/** The blocks of a Markdown text. A code block that is not closed yet, while the agent writes, runs to the end. */
export function parts(text: string): Part[] {
  const found: Part[] = []
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    const previous = found.at(-1)
    if (/^\s*```/.test(line)) {
      const language = line.trim().slice(3).trim().split(/\s+/)[0]?.toLowerCase() ?? ''
      const code: string[] = []
      for (index++; index < lines.length && !/^\s*```/.test(lines[index] ?? ''); index++) code.push(lines[index] ?? '')
      found.push({ kind: 'code', text: code.join('\n'), language })
    } else if (!line.trim()) {
    } else if (/^#{1,6}\s/.test(line)) {
      found.push({ kind: 'heading', text: line.replace(/^#{1,6}\s+/, '').replace(/\s+#+\s*$/, '') })
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      found.push({ kind: 'rule' })
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = !BULLET.test(line)
      const item = (BULLET.exec(line) ?? NUMBERED.exec(line))?.[1] ?? ''
      if (previous?.kind === 'list' && previous.ordered === ordered) previous.items.push(item)
      else found.push({ kind: 'list', ordered, items: [item] })
    } else if (/^\s*>/.test(line)) {
      const quoted = line.replace(/^\s*>\s?/, '')
      if (previous?.kind === 'quote') previous.lines.push(quoted)
      else found.push({ kind: 'quote', lines: [quoted] })
    } else if (previous?.kind === 'paragraph' && lines[index - 1]?.trim()) {
      previous.lines.push(line)
    } else if (previous?.kind === 'list' && /^\s{2,}\S/.test(line) && lines[index - 1]?.trim()) {
      // The next line of the same item.
      previous.items[previous.items.length - 1] += ` ${line.trim()}`
    } else {
      found.push({ kind: 'paragraph', lines: [line] })
    }
  }
  return found
}

const SHELLS = new Set(['sh', 'bash', 'shell', 'zsh', 'console', 'terminal'])
/** The first word of a line that a shell runs, for a block that does not say its language. */
const COMMAND =
  /^(cd|git|gh|pnpm|npm|npx|yarn|bun|bunx|node|deno|python3?|pip3?|uv|make|docker|brew|curl|ls|cat|mkdir|cp|mv|export|source|cargo|go|swift|xcodebuild|expo|eas|vercel|vecdo)\b/

/**
 * What a code block of an agent runs in a shell, for its Run button: a block of a shell, or one without a language whose
 * every line is a command. In a "console" block only the lines after "$ ". `null` for anything else.
 */
export function commandIn(part: Part): string | null {
  if (part.kind !== 'code') return null
  const lines = part.text.split('\n').filter((line) => line.trim())
  if (lines.length === 0) return null
  if (part.language === 'console') {
    const typed = lines.filter((line) => /^\s*\$ /.test(line)).map((line) => line.replace(/^\s*\$ /, ''))
    return typed.length > 0 ? typed.join('\n') : null
  }
  if (SHELLS.has(part.language)) return lines.join('\n')
  const commands = lines.every((line) => COMMAND.test(line.trim()) || line.trim().startsWith('#'))
  return part.language === '' && commands ? lines.join('\n') : null
}

/**
 * An address written in a sentence, without what follows it in the sentence: a full stop, a comma, a closing bracket that
 * was not opened in it, or the Burmese ။ and ၊.
 */
export function bareUrl(written: string): string {
  let url = written
  for (;;) {
    const last = url.at(-1) ?? ''
    const opened = (open: string, close: string) => url.split(open).length - 1 >= url.split(close).length - 1
    if ('.,;:!?\'"။၊'.includes(last)) url = url.slice(0, -1)
    else if (last === ')' && !opened('(', ')')) url = url.slice(0, -1)
    else if (last === ']' && !opened('[', ']')) url = url.slice(0, -1)
    else return url
  }
}
