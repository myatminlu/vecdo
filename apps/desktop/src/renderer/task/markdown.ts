// What the chat needs of the Markdown that agents write, without React, so that tests can check it.

/** A block of code that an agent wrote. `language`: what it says after its three backticks, in small letters. */
export interface Code {
  text: string
  language: string
}

const SHELLS = new Set(['sh', 'bash', 'shell', 'zsh', 'console', 'terminal'])
/** The first word of a line that a shell runs, for a block that does not say its language. */
const COMMAND =
  /^(cd|git|gh|pnpm|npm|npx|yarn|bun|bunx|node|deno|python3?|pip3?|uv|make|docker|brew|curl|ls|cat|mkdir|cp|mv|export|source|cargo|go|swift|xcodebuild|expo|eas|vercel|vecdo)\b/

/**
 * What a code block of an agent runs in a shell, for its Run button: a block of a shell, or one without a language whose
 * every line is a command. In a "console" block only the lines after "$ ". `null` for anything else.
 */
export function commandIn(part: Code): string | null {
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
 * An address as it was written, without the %-codes that Markdown puts in for letters like ။: what `decodeURI` gives.
 * Where one of its codes is no letter, like one that was cut off in the middle, that one stays as it is and the others
 * around it are read all the same; `decodeURI` reads none of them then.
 */
export function decodedUrl(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      const codes = run.match(/%../g) ?? []
      let read = ''
      // As many codes as the first one of a letter says; when they are no letter, only that one stays.
      for (let at = 0; at < codes.length; ) {
        const first = Number.parseInt((codes[at] ?? '').slice(1), 16)
        const length = first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 1
        const letter = lettersOf(codes.slice(at, at + length).join(''))
        read += letter ?? codes[at]
        at += letter === null ? 1 : length
      }
      return read
    })
  }
}

function lettersOf(codes: string): string | null {
  try {
    return decodeURI(codes)
  } catch {
    return null
  }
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

/** A part of a line of an agent: its words, code as in Markdown, a link of Markdown, or an address of the web. */
export type WordPart =
  | { kind: 'words'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'link'; label: string; target: string }
  | { kind: 'address'; url: string }

/**
 * Code, a link of Markdown, or an address, in a line. A link of Markdown goes to an address or a path, and does not
 * follow a letter, so that code like handlers[i](event) stays as it was written.
 */
const OPENS =
  /`([^`\n]+)`|(?<![\p{L}\p{N}_])\[([^\]\n]+)\]\((https?:\/\/[^()\s]+|[^()\s]*[/.][^()\s]*)\)|https?:\/\/[^\s<>"'`]+/gu

/** What may follow an address in words that are no Markdown, and is not part of it, besides what `bareUrl` takes off. */
const AFTER_ADDRESS = /[*_…。、，]+$/

/**
 * The parts of a line that an agent wrote outside the words of its answer, like a point of its status: its code, and
 * what can be opened in it. Nothing else of Markdown is read, so that the line shows as it was written, like a point
 * that starts with a number.
 */
export function wordParts(text: string): WordPart[] {
  const parts: WordPart[] = []
  const words = (some: string) => {
    if (some) parts.push({ kind: 'words', text: some })
  }
  let at = 0
  for (const match of text.matchAll(OPENS)) {
    const [whole, code, label, target] = match
    words(text.slice(at, match.index))
    at = match.index + whole.length
    if (code !== undefined) parts.push({ kind: 'code', text: code })
    // A label that is code, like [`README.md`](README.md), shows without its backticks.
    else if (label !== undefined && target !== undefined)
      parts.push({ kind: 'link', label: label.replace(/^`(.*)`$/, '$1'), target })
    else {
      // What follows an address in its sentence, like a full stop or the stars around it, is words again.
      let url = bareUrl(whole)
      while (AFTER_ADDRESS.test(url)) url = bareUrl(url.replace(AFTER_ADDRESS, ''))
      parts.push({ kind: 'address', url })
      at = match.index + url.length
    }
  }
  words(text.slice(at))
  return parts
}
