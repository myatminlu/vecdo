import {
  ABC,
  BLANKS,
  DASHED,
  DIGITS,
  endOf,
  folded,
  hasOne,
  isOf,
  lettersOf,
  NAME,
  nextOf,
  PLAIN,
  partsBetween,
  setOf,
} from './letters.ts'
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

/** What the shell passes over before the program of a command, which runs in the shell itself all the same. */
export const PASSED = setOf('command builtin exec noglob nocorrect ! time')

const ENDS_STATEMENT = lettersOf(';')
const PARTS_WORDS = lettersOf([...BLANKS, ...'(){}'].join(''))

/**
 * Where the command begins that perl only gives some time, like pnpm in perl -e 'alarm 60; exec @ARGV' pnpm test, as on a
 * Mac, which has no timeout. 0 where its code does anything else, or where nothing stands behind it. `from`: where perl
 * itself stands.
 */
export function behindPerl(words: readonly string[], from = 0): number {
  const option = words[from + 1]
  const code = words[from + 2] ?? ''
  if ((option !== '-e' && option !== '-E') || programOf(words[from] ?? '') !== 'perl') return 0
  const [first = [], second = [], ...more] = partsBetween(code, ENDS_STATEMENT)
    .map((each) => partsBetween(each, PARTS_WORDS))
    .filter((each) => each.length > 0)
  const [alarm, time = '', of = '@ARGV'] = first
  const takesTime = time === 'shift' && of === '@ARGV' && first.length <= 3
  const isTimed = alarm === 'alarm' && (takesTime || (isOf(time, DIGITS) && first.length === 2))
  if (!isTimed || more.length > 0 || !STARTS_REST.has(second.join(' '))) return 0
  const isMarked = words[from + 3] === '--'
  // Another option of perl itself.
  if (!isMarked && words[from + 3]?.startsWith('-')) return 0
  const at = from + 3 + (isMarked ? 1 : 0) + (takesTime ? 1 : 0)
  return at < words.length ? at : 0
}
const STARTS_REST = new Set(['exec @ARGV', 'exec $ARGV[0] @ARGV'])

/** After which letters of its options a command of the shell itself names what it gives a value, like v of printf -v D. */
const NAMES_AFTER: ReadonlyMap<string, string> = new Map(
  Object.entries({
    printf: 'v',
    print: 'v',
    read: 'aA',
    wait: 'p',
    set: 'A',
    zparseopts: 'aA',
    zformat: 'fag',
    sysread: 'c',
    strftime: 's',
    zstat: 'AH',
  }),
)

/**
 * The names that a command of the shell itself gives a value by its options: `next` are those behind one, like D of
 * printf -v D, and `joined` those that stand nowhere as a word, like D of printf -vD and of print -rvD.
 */
export function namedByOptions(program: string, words: readonly string[]): { next: string[]; joined: string[] } {
  const letters = NAMES_AFTER.get(program)
  const next: string[] = []
  const joined: string[] = []
  if (!letters) return { next, joined }
  for (const [n, word] of words.entries()) {
    const isOption = (word[0] === '-' || word[0] === '+') && ABC.has(word[1] ?? '')
    // Behind its format printf has no options any more, and nothing has any behind --.
    if (word === '--' || (program === 'printf' && !isOption && words[n - 1] !== '-v')) break
    if (!isOption) continue
    const at = nextOf(word, lettersOf(letters), 1)
    if (at >= endOf(word, ABC, 1)) continue
    const name = word.slice(at + 1)
    if (name === '') next.push(words[n + 1] ?? '')
    else if (!hasOne(name, BLANKS)) joined.push(name)
  }
  return { next, joined }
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

const OF_PATTERN = lettersOf('*?[]{}$`"\'\\')

/**
 * A value without what the shell takes off its end, like dist/a of ${X%.ts} and the folder of ${X%/*}, or off its
 * beginning. `rest`: what stands in the braces behind the name. `null`: that is more, or nobody can tell it of a value that
 * is a pattern itself.
 */
export function cutBy(value: string, rest: string): string | null {
  const [sign = ''] = rest
  if (sign !== '%' && sign !== '#') return null
  const isLong = rest[1] === sign
  const pattern = rest.slice(isLong ? 2 : 1)
  const isAtEnd = sign === '%'
  const hasMore = isAtEnd ? pattern.endsWith('*') : pattern.startsWith('*')
  const plain = hasMore ? (isAtEnd ? pattern.slice(0, -1) : pattern.slice(1)) : pattern
  if (plain === '' || hasOne(plain, OF_PATTERN) || (hasMore && hasOne(value, OF_PATTERN))) return null
  if (!hasMore) {
    if (isAtEnd) return value.endsWith(plain) ? value.slice(0, -plain.length) : value
    return value.startsWith(plain) ? value.slice(plain.length) : value
  }
  // The longest at the end begins where that stands first, and the longest at the beginning ends where it stands last.
  const at = isAtEnd === isLong ? value.indexOf(plain) : value.lastIndexOf(plain)
  if (at < 0) return value
  return isAtEnd ? value.slice(0, at) : value.slice(at + plain.length)
}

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
