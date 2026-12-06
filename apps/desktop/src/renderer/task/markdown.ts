// The blocks of the Markdown that agents write, without React, so that tests can check them.

export type Part =
  | { kind: 'paragraph'; lines: string[] }
  | { kind: 'heading'; text: string }
  | { kind: 'code'; text: string }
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
      const code: string[] = []
      for (index++; index < lines.length && !/^\s*```/.test(lines[index] ?? ''); index++) code.push(lines[index] ?? '')
      found.push({ kind: 'code', text: code.join('\n') })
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
