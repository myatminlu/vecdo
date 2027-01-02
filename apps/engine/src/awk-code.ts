import { setOf } from './letters.ts'

// Of what code of awk is made, for whoever has to tell what it starts and into what it writes: its texts, its patterns and
// all that stands between, as awk itself parts them. Without that a word or a sign in a text would count as code, like the |
// of /(GET|POST)/, which starts nothing, and the one of `print | "sort -n"`, which does.

/** A text without its quotes, a pattern without its slashes, or the code up to the next of these, without its comments. */
export interface PieceOfAwk {
  kind: 'text' | 'pattern' | 'code'
  text: string
}

/** Signs behind which a value begins, so that a / there begins a pattern, and those with which one ends. */
const BEFORE_VALUE = '\n{};,(!~?:=<>'
const ENDS_VALUE = ']"'
/** Words behind which nobody can tell it, because a value may follow or not. */
const WORDS = setOf(`print printf return in case default else do exit delete getline next nextfile break continue BEGIN
  END`)
/** What stands before parentheses behind which no value has ended. */
const HEADS = setOf('if while for switch')

const isOfWord = (letter: string): boolean =>
  (letter >= 'a' && letter <= 'z') ||
  (letter >= 'A' && letter <= 'Z') ||
  (letter >= '0' && letter <= '9') ||
  letter === '_'
const isBlank = (letter: string | undefined): boolean => letter === ' ' || letter === '\t'

/** The word with which a text ends, '' where it ends with a sign. */
function lastWord(text: string): string {
  let at = text.length
  while (at > 0 && isOfWord(text[at - 1] ?? '')) at--
  return text.slice(at)
}

const withoutBlanks = (text: string): string => {
  let end = text.length
  while (end > 0 && isBlank(text[end - 1])) end--
  return text.slice(0, end)
}

/**
 * Whether a / begins a pattern behind this code, in which "" and // stand for each text and pattern. `null` where nobody
 * can tell, like behind `if (x)`.
 */
function beginsPattern(code: string): boolean | null {
  const before = withoutBlanks(code)
  const last = before.at(-1)
  if (last === undefined || BEFORE_VALUE.includes(last) || before.endsWith('&&') || before.endsWith('||')) return true
  if (ENDS_VALUE.includes(last) || ['//', '++', '--'].some((end) => before.endsWith(end))) return false
  if (last === ')') {
    let depth = 0
    let at = before.length - 1
    for (; at >= 0; at--) {
      if (before[at] === ')') depth++
      else if (before[at] === '(' && --depth === 0) break
    }
    return at < 0 || HEADS.has(lastWord(withoutBlanks(before.slice(0, at)))) ? null : false
  }
  const word = lastWord(before)
  return word === '' || WORDS.has(word) ? null : false
}

/** Where a text or a pattern ends that begins at a place, `null` where it does not end, or not in the same way for each awk. */
function endOf(code: string, start: number, isPattern: boolean): number | null {
  /** Where a [ … ] of a pattern began, in which each awk takes a / otherwise. */
  let set = -1
  for (let at = start + 1; at < code.length && code[at] !== '\n'; at++) {
    const letter = code[at]
    if (letter === '\\') at++
    else if (letter === code[start]) return set < 0 ? at : null
    else if (isPattern && letter === '[' && set < 0) set = at
    // A ] right at its beginning, also behind a ^, is one of its letters.
    else if (letter === ']' && set >= 0 && at > set + (code[set + 1] === '^' ? 2 : 1)) set = -1
  }
  return null
}

/**
 * The pieces of code of awk in their order. `null` where Vecdo cannot tell them for every awk: code could hide behind a text
 * or a pattern that ends elsewhere than it looks.
 */
export function piecesOfAwk(code: string): readonly PieceOfAwk[] | null {
  const pieces: PieceOfAwk[] = []
  /** The code since the last text or pattern, and all of it with marks in their place. */
  let own = ''
  let bare = ''
  const add = (letters: string) => {
    own += letters
    bare += letters
  }
  for (let at = 0; at < code.length; at++) {
    const letter = code[at] ?? ''
    // A line that goes on in the next one.
    const goesOn = letter === '\\' ? ['\n', '\r\n'].find((end) => code.startsWith(end, at + 1)) : undefined
    if (goesOn !== undefined) {
      add(' ')
      at += goesOn.length
      continue
    }
    if (letter === '#') {
      while (at + 1 < code.length && code[at + 1] !== '\n') at++
      continue
    }
    const isPattern = letter === '/' && beginsPattern(bare)
    if (isPattern === null) return null
    if (letter !== '"' && !isPattern) {
      add(letter)
      continue
    }
    const end = endOf(code, at, isPattern)
    if (end === null) return null
    if (own !== '') pieces.push({ kind: 'code', text: own })
    pieces.push({ kind: isPattern ? 'pattern' : 'text', text: code.slice(at + 1, end) })
    own = ''
    bare += letter + letter
    at = end
  }
  if (own !== '') pieces.push({ kind: 'code', text: own })
  return pieces
}

/** Code of awk with "" and // in the place of its texts and its patterns, and without its comments. `null` as above. */
export function bareAwk(code: string): string | null {
  const marks = { text: '""', pattern: '//' }
  return (
    piecesOfAwk(code)
      ?.map(({ kind, text }) => (kind === 'code' ? text : marks[kind]))
      .join('') ?? null
  )
}

/** What a \ makes of the letter behind it in a text that is a command. */
const ESCAPED: ReadonlyMap<string, string> = new Map([
  ['"', '"'],
  ['\\', '\\'],
  ['n', '\n'],
  ['t', '\t'],
  ['/', '/'],
])

/** A text as awk has it, `null` with a letter behind a \ that is none of these. */
function asItIs(text: string): string | null {
  let all = ''
  for (let at = 0; at < text.length; at++) {
    if (text[at] !== '\\') {
      all += text[at]
      continue
    }
    const letter = ESCAPED.get(text[++at] ?? '')
    if (letter === undefined) return null
    all += letter
  }
  return all
}

/** The first and the last letter of a piece of code that is no blank, '' where there is none. */
const firstOf = (code: string): string => [...code].find((letter) => !isBlank(letter)) ?? ''
const lastOf = (code: string): string => withoutBlanks(code).at(-1) ?? ''

/**
 * The commands that code of awk gives a shell, each a text that stands there alone: behind a pipe, like `print | "sort -n"`,
 * or before one, like `"date" | getline`. `null` where it may start one that nobody sees there, like `system($0)`, or load
 * other code.
 */
export function startedByAwk(code: string): readonly string[] | null {
  const pieces = piecesOfAwk(code)
  if (!pieces) return null
  const lines: string[] = []
  const starts = (text: string | undefined): boolean => {
    const line = text === undefined ? null : asItIs(text)
    if (line !== null) lines.push(line)
    return line !== null
  }
  for (const [n, { kind, text }] of pieces.entries()) {
    if (kind !== 'code') continue
    const words = [...text]
      .map((letter) => (isOfWord(letter) ? letter : ' '))
      .join('')
      .split(' ')
    if (text.includes('@') || words.includes('system')) return null
    // || is no pipe, and |& of gawk is one in both ways.
    const own = text.split('||').join('  ').split('|&').join('| ')
    const [before, next, behind] = [pieces[n - 1], pieces[n + 1], pieces[n + 2]]
    for (let at = own.indexOf('|'); at >= 0; at = own.indexOf('|', at + 1)) {
      const isInto = withoutBlanks(own.slice(at + 1)) === '' && next?.kind === 'text'
      const isEnd = behind === undefined || (behind.kind === 'code' && '};\n'.includes(firstOf(behind.text) || ' '))
      const isOutOf = withoutBlanks(own.slice(0, at)) === '' && before?.kind === 'text'
      const from = pieces[n - 2]
      const isBegin = from === undefined || (from.kind === 'code' && '{(;\n!&|='.includes(lastOf(from.text) || ' '))
      const reads = own
        .slice(at + 1)
        .trimStart()
        .startsWith('getline')
      if (isInto && isEnd ? !starts(next.text) : !(isOutOf && isBegin && reads && starts(before.text))) return null
    }
  }
  return lines
}
