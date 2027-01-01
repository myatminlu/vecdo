import { IN_NAMES, isNumber } from './line-forms.ts'

// The variables in a word of the shell, for line-brought.ts: where each stands in it, and which words it may be once these
// are known. What nothing says stays there as it is written, so that nobody takes a guess for what runs.

/** Stands for all the words that a script gets, like $@. */
export const ALL = '@'

/** A variable in a word. */
export interface Value {
  /** `ALL` for $@ and $*. */
  name: string
  /** How it is written there, like ${DIR:-apps}. */
  as: string
  /** It stands in the folders of a name, like DIR of "$DIR/go.sh". */
  isFolder: boolean
  /** Its value is the name of another one, as with ${!NAME}. */
  isName: boolean
  /** Only a part of it is meant, as with ${FILE%.ts}, or each word of a list, as with ${LIST[@]}. */
  isCut: boolean
  /** What stands for it where it is not set, as in ${NAME:-go.sh}. */
  instead: string
}

export function valuesIn(word: string): Value[] {
  const pieces = word.split('$')
  const lastFolder = word.lastIndexOf('/')
  /** Where a piece ends in the word. */
  let ends = -1
  return pieces.flatMap((piece, at) => {
    ends += piece.length + 1
    const isBraced = piece.startsWith('{')
    const close = isBraced ? piece.indexOf('}') : -1
    const inner = isBraced ? piece.slice(1, close < 0 ? undefined : close) : piece
    const isName = isBraced && inner.startsWith('!')
    const start = isName ? 1 : 0
    let end = start
    while (IN_NAMES.has(inner[end] ?? '')) end++
    // After $ a number has one digit alone.
    if (!isBraced && isNumber(inner[0] ?? '')) end = 1
    const isAll = end === start && ['@', '*'].includes(inner[start] ?? '')
    if (at === 0 || (end === start && !isAll)) return []
    if (isAll) end++
    const rest = isBraced ? (close < 0 ? '' : piece.slice(close + 1)) : piece.slice(end)
    const after = isBraced ? inner.slice(end) : ''
    const sign = [':-', ':=', '-', '='].find((each) => after.startsWith(each))
    return [
      {
        ...{
          name: isAll ? ALL : inner.slice(start, end),
          as: `$${piece.slice(0, piece.length - rest.length)}`,
          isName,
        },
        isFolder: lastFolder >= ends - rest.length,
        isCut: (isBraced && close < 0) || (after !== '' && sign === undefined),
        instead: sign === undefined ? '' : after.slice(sign.length),
      },
    ]
  })
}

/** Whether commands stand in a word whose output is a part of it. The reader of sh writes <( … ) as $() too. */
export const hasCommand = (word: string): boolean => word.includes('$(') || word.includes('`')

/** Whether a word is what one command prints and nothing else, as in "$(cat list)". */
export function isCommand(word: string): boolean {
  if (word.startsWith('`')) return word.length > 1 && word.indexOf('`', 1) === word.length - 1
  if (!word.startsWith('$(')) return false
  let deep = 0
  for (let at = 1; at < word.length; at++) {
    if (word[at] === '(') deep++
    else if (word[at] === ')' && --deep === 0) return at === word.length - 1
  }
  return false
}

/** Whether what commands print is only a folder in a name, as in "$(dirname "$0")/go.sh". */
export const isOfFolder = (word: string): boolean =>
  word.slice(Math.max(word.lastIndexOf(')'), word.lastIndexOf('`')) + 1).includes('/')

/** Whether a variable or what a command prints is a part of the last name in a word, as in "$i.sh" and scripts/$i. */
export function isInName(word: string): boolean {
  if (isCommand(word)) return false
  if (hasCommand(word) && !isOfFolder(word)) return true
  return valuesIn(word).some(({ as, isFolder }) => !isFolder && as !== word)
}

/** More words than this nobody looks through. */
const MOST = 20

/**
 * Every word that one may be, with each of its values as `meant` says it, which says `null` where nobody can tell: then
 * that one stays there as it is written, and so does all of the word where it may be too many.
 */
export function waysOf(word: string, meant: (value: Value) => readonly string[] | null): string[] {
  let ways = [{ told: '', rest: word }]
  for (const value of valuesIn(word)) {
    const those = [...new Set(meant(value) ?? [value.as])]
    ways = ways.flatMap(({ told, rest }) => {
      const at = rest.indexOf(value.as)
      const [before, after] = [rest.slice(0, at), rest.slice(at + value.as.length)]
      return those.map((each) => ({ told: `${told}${before}${each}`, rest: after }))
    })
    if (ways.length > MOST) return [word]
  }
  return ways.map(({ told, rest }) => `${told}${rest}`)
}
