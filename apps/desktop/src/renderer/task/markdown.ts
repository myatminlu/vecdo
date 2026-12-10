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
