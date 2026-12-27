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
 * Letters of an address that are not shown as they are where it says where it leads: those that do not show, like a zero
 * width space, a Hangul filler or the blank of Braille, those that are a space, and those that turn the words around,
 * like U+202E, which could make `fdp.exe` look like `exe.pdf`.
 */
const UNSEEN = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu

/**
 * An address with its letters, like Burmese, instead of the %-codes of UTF-8 that Markdown puts in for them. Other
 * %-codes, like `%20` or `%2F`, mean something in an address and stay. A letter that does not show or that turns the
 * words around, see `UNSEEN`, is its codes, each by itself among letters that show: also where the address has the
 * letter itself and not its codes, like one in a message of the user. For where a link leads, in a copy and in its tip:
 * the same address, in letters that can be read.
 */
export function readableUrl(href: string): string {
  const letters = href.replace(/(?:%[89a-f][0-9a-f])+/gi, (codes) => {
    try {
      return decodeURIComponent(codes)
    } catch {
      return codes
    }
  })
  return letters.replace(UNSEEN, (letter) => {
    try {
      return encodeURIComponent(letter)
    } catch {
      // Half a letter of two halves, which has no codes: those of U+FFFD, which a browser sends for it.
      return '%EF%BF%BD'
    }
  })
}

/** What a sentence ends with after an address, and what it has between its parts. */
const STOPS = '.,;:!?\'"။၊'

/**
 * An address written in a sentence, without what follows it in the sentence: a full stop, a comma, a closing bracket that
 * was not opened in it, or the Burmese ။ and ၊. The brackets are counted once, and one less for each that goes, so that
 * an address of very many of them is read once and not once for each of them; and what is only a full stop is nothing.
 */
export function bareUrl(written: string): string {
  const count = (mark: string) => written.split(mark).length - 1
  // How many more brackets close in it than open: those belong to the sentence around it.
  let round = count(')') - count('(')
  let square = count(']') - count('[')
  let end = written.length
  for (; end > 0; end--) {
    const last = written[end - 1] as string
    if (STOPS.includes(last)) continue
    if (last === ')' && round > 0) round--
    else if (last === ']' && square > 0) square--
    else break
  }
  return written.slice(0, end)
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
  /`([^`\n]+)`|(?<![\p{L}\p{N}_])\[([^\]\n]+)\]\((https?:\/\/[^()\s]+|[^()\s]*[\\/.][^()\s]*)\)|https?:\/\/[^\s<>"'`]+/gu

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
