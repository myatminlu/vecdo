import { ABC, BLANKS, DASHED, DIGITS, endOf, folded, isOf, lettersOf, NAME, nextOf, PLAIN } from './letters.ts'
import { programOf } from './shell.ts'

// What stands in one word of a command, read from its first letter to its last as a shell reads it: a variable that it
// sets, an option with its value, and what the shell puts in the place of a part of it. What these do not know they say.

/** A word that sets a variable, like X=1. `isPart`: that is not all of its value, like of X+=1 and list[0]=1. */
export interface Assignment {
  name: string
  value: string
  isPart: boolean
}

const BEGINS_NAME = lettersOf([...ABC, '_'].join(''))

export function assignmentOf(word: string): Assignment | null {
  if (!BEGINS_NAME.has(word[0] ?? '')) return null
  const end = endOf(word, NAME)
  let at = end
  if (word[at] === '[') {
    const close = word.indexOf(']', at)
    if (close < 0) return null
    at = close + 1
  }
  if (word[at] === '+') at++
  return word[at] === '=' ? { name: word.slice(0, end), value: word.slice(at + 1), isPart: at > end } : null
}

/** An option by its name, without the - before it, and what is joined to it with = or :, like in --name=value. */
export function optionOf(word: string): { name: string; value?: string } | null {
  if (word[0] !== '-' || word === '--') return null
  const from = word[1] === '-' ? 2 : 1
  const end = endOf(word, DASHED, from)
  if (end === from) return null
  const name = word.slice(from, end)
  if (end === word.length) return { name }
  return word[end] === '=' || word[end] === ':' ? { name, value: word.slice(end + 1) } : null
}

/** The letters of an option like -xzf, `null` for any other word. */
export const clusterOf = (word: string): string | null =>
  word[0] === '-' && isOf(word.slice(1), PLAIN) ? word.slice(1) : null

/** A variable of sh or PowerShell where it stands in a text, like $NAME and ${NAME:-main}: there `rest` is :-main. */
export interface Variable {
  from: number
  end: number
  name: string
  rest: string
}

const BRACES = lettersOf('{}')

/** The variable that begins with a $ at a place. `null`: there is none, or one that only the shell understands. */
export function variableAt(text: string, from: number): Variable | null {
  if (text[from] !== '$') return null
  const isInBraces = text[from + 1] === '{'
  const start = from + (isInBraces ? 2 : 1)
  const last = endOf(text, NAME, start)
  if (last === start) return null
  const name = text.slice(start, last)
  if (!isInBraces) return { from, end: last, name, rest: '' }
  const close = nextOf(text, BRACES, last)
  return text[close] === '}' ? { from, end: close + 1, name, rest: text.slice(last, close) } : null
}

/** All variables of a text, one after the other. */
export function variablesIn(text: string): Variable[] {
  const found: Variable[] = []
  for (let at = text.indexOf('$'); at >= 0; ) {
    const one = variableAt(text, at)
    if (one) found.push(one)
    at = text.indexOf('$', one?.end ?? at + 1)
  }
  return found
}

/** A text with something else in the place of some of its variables, and the rest as it stands. */
export function withInstead(text: string, instead: (one: Variable) => string | null): string {
  let made = ''
  let from = 0
  for (const one of variablesIn(text)) {
    const value = instead(one)
    if (value === null) continue
    made += text.slice(from, one.from) + value
    from = one.end
  }
  return made + text.slice(from)
}

/** A text with something else for the home folder, where it stands as $HOME or ${HOME}. */
export const withHome = (text: string, home: string): string =>
  withInstead(text, ({ name, rest }) => (name === 'HOME' && rest === '' ? home : null))

/** The names of all variables that a text uses, also of one like ${#NAME} or ${NAME%.*}. */
export function namesUsedIn(text: string): string[] {
  const names: string[] = []
  for (let at = text.indexOf('$'); at >= 0; at = text.indexOf('$', at + 1)) {
    const start = at + (text[at + 1] === '{' ? 2 : 1)
    const end = endOf(text, NAME, start)
    if (end > start) names.push(text.slice(start, end))
  }
  return names
}

/** Whether the shell puts something into a text of sh: a variable, or what a command prints. */
export const isOfShell = (text: string): boolean => text.includes('$') || text.includes('`')

const HEX = lettersOf([...DIGITS, 'abcdefABCDEF'].join(''))
const BEGINS_CMD = BEGINS_NAME

/**
 * Whether cmd puts something into a word, like %CD%, %NAME% or %~dp0, and it is no letter of an address: there %cd%99 is
 * one, and so is every other that has only two letters between its %.
 */
export function isOfCmd(text: string): boolean {
  for (let at = text.indexOf('%'); at >= 0; at = text.indexOf('%', at + 1)) {
    if (text[at + 1] === '~') return true
    const end = endOf(text, BEGINS_CMD, at + 1)
    if (text[end] !== '%') continue
    if (end - at > 4) return true
    const isLetter = HEX.has(text[end + 1] ?? '') && HEX.has(text[end + 2] ?? '')
    if (folded(text.slice(at + 1, end)) === 'cd' && !isLetter) return true
  }
  return false
}

/** Whether a word has braces of which the shell makes several words, like {a,b} and {1..3}: of quotes it knows nothing. */
export function isSpread(word: string): boolean {
  for (let at = word.indexOf('{'); at >= 0; at = word.indexOf('{', at + 1)) {
    const close = nextOf(word, BRACES, at + 1)
    if (word[close] !== '}') continue
    const inside = word.slice(at + 1, close)
    if (inside.includes(',') || inside.includes('..')) return true
  }
  return false
}

/** What `programOf` says, faster for the many words of a long line that have neither a folder nor an ending. */
export const plainProgramOf = (word: string): string =>
  word.includes('/') || word.includes('\\') || word.includes('.') ? programOf(word) : word

/** Whether a word is a line of its own, because the shell that got it kept a gap in it. */
export const hasGap = (word: string): boolean => nextOf(word, BLANKS) < word.length
