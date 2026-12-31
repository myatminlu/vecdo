import { ABC, BLANKS, DASHED, DOTTED, endOf, folded, lettersOf, NAME, nextOf } from './letters.ts'
import { isWindows, withDrive } from './platform.ts'

// Paths of Windows with / as all others, in a line and in words of somebody. There a \ takes nothing from the sign after it.

/** Where a path ends that may have spaces in it, and what stands before the first sign of a word. */
const STOPS = lettersOf('"\'|;&<>\n')
const BEFORE_WORD = lettersOf([...BLANKS, '"\'|;&<>=('].join(''))
const SLASHES = lettersOf('\\/')

const isFirst = (text: string, at: number): boolean => at === 0 || BEFORE_WORD.has(text[at - 1] ?? '')

/** One from its drive, C:\work, or from another computer, \\server\work. */
function isWhole(text: string, at: number): boolean {
  if (at > 0 && NAME.has(text[at - 1] ?? '')) return false
  if (text[at] !== '\\') return ABC.has(text[at] ?? '') && text[at + 1] === ':' && text[at + 2] === '\\'
  const end = endOf(text, DOTTED, at + 2)
  return text[at + 1] === '\\' && end > at + 2 && text[end] === '\\'
}

/** What a program or an option is called whose next word is a folder. */
const TAKES_FOLDER = ['cd', 'pushd', 'location', 'cwd', 'dir', 'prefix']
const AFTER_IT = lettersOf(' \t=')
const QUOTES = lettersOf('"\'')

/**
 * One that begins at the top of a drive, \work\shop, or goes up, ..\other and web\..\..\other. Of a folder right at the top
 * only what stands before it tells that it is one, like in cd \work.
 */
function leadsOut(text: string, at: number): boolean {
  if (!isFirst(text, at)) return false
  if (text[at] === '\\') {
    const end = endOf(text, DASHED, at + 1)
    if (end - at > 2 && text[end] === '\\' && endOf(text, DASHED, end + 1) - end > 2) return true
    if (NAME.has(text[at + 1] ?? '')) {
      const gap = QUOTES.has(text[at - 1] ?? '') ? at - 2 : at - 1
      const before = folded(text.slice(Math.max(0, gap - 8), Math.max(0, gap)))
      if (AFTER_IT.has(text[gap] ?? '') && TAKES_FOLDER.some((name) => before.endsWith(name))) return true
    }
  }
  for (let from = at; ; ) {
    if (text.startsWith('..\\', from)) return true
    let end = from
    while (end < text.length && !SLASHES.has(text[end] ?? '') && !BEFORE_WORD.has(text[end] ?? '')) end++
    if (end === from || !SLASHES.has(text[end] ?? '')) return false
    from = endOf(text, SLASHES, end)
  }
}

/** A text with / in every path that begins in this way, up to the sign that ends it. */
function turned(text: string, begins: (text: string, at: number) => boolean): string {
  let made = ''
  let from = 0
  for (let at = 0; at < text.length; at++) {
    if (!begins(text, at)) continue
    const end = nextOf(text, STOPS, at)
    made += text.slice(from, at) + text.slice(at, end).replaceAll('\\', '/')
    at = from = end
  }
  return made + text.slice(from)
}

/** What Git Bash writes for a drive, /c/work, as Windows names it. */
function withDrives(text: string): string {
  let made = ''
  let from = 0
  for (let at = text.indexOf('/'); at >= 0; at = text.indexOf('/', at + 1)) {
    if (!isFirst(text, at) || !ABC.has(text[at + 1] ?? '') || text[at + 2] !== '/') continue
    made += text.slice(from, at) + withDrive(text.slice(at, at + 3))
    from = at + 3
  }
  return made + text.slice(from)
}

/**
 * Paths of Windows with / as all others. What says no drive is one only on Windows itself: elsewhere ..\other is a file that
 * is called ..other.
 */
export function slashed(text: string): string {
  const whole = text.includes('\\') ? turned(text, isWhole) : text
  if (!isWindows) return whole
  return withDrives(whole.includes('\\') ? turned(whole, leadsOut) : whole)
}

/** The same in words that somebody wrote, where on Windows each \ but one before a quote stands in a path. */
export function slashedWords(said: string): string {
  if (!isWindows || !said.includes('\\')) return slashed(said)
  const parts = said.split('\\')
  const begins = lettersOf('"\'`')
  return slashed(parts.map((part, n) => (n === 0 ? part : (begins.has(part[0] ?? '') ? '\\' : '/') + part)).join(''))
}
