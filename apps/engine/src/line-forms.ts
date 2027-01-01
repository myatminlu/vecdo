// Which words a program may get, compared word by word: each of its options has to stand in its form exactly as it is
// written, and one that does not is not known. There is no pattern in it on purpose, because one that fits a little too much
// lets through what nobody thought of. The lines that run at once are told by it (plain-lines.ts), what a command starts in
// the end (line-starts.ts), and whether a program on another computer starts more than its words say (line-shown.ts).

/** The words of a list, which may stand on several lines. */
export function split(words: string): ReadonlySet<string> {
  const found = new Set<string>()
  let word = ''
  for (const letter of `${words} `) {
    if (letter !== ' ' && letter !== '\n') word += letter
    else {
      if (word !== '') found.add(word)
      word = ''
    }
  }
  return found
}

/** What may stand after a program, or after a command of it. */
export interface Form {
  /** Whole options without a value, like --stat, or -noout of a program with such words. */
  alone?: ReadonlySet<string>
  /** Whole options with a value, after a = or as the next word, like --format, but for one that looks like an option. */
  valued?: ReadonlySet<string>
  /** Letters that may stand alone or together after one -, like l and a in -la. */
  letters?: string
  /** Letters whose value is the rest of the word, or the next one, like n in -n5 and -n 5. */
  takes?: string
  /** Letters whose value is only the rest of the word, and which may have none, like i of sed in -i and -i.bak. */
  ends?: string
  /** -5 for a number of lines. */
  numbers?: true
  /** How many other words there may be. */
  most?: number
  /** How many words of any kind there have to be: without any, \`set\` prints all variables. */
  least?: number
  /** What each other word has to be. Without it, it only may not begin with what the shell puts in. */
  word?: (word: string) => boolean
}

/** Any word after it: none of its options writes, runs or sends anything, also one that a variable brings. */
export const ANY = 'any'
export type Known = typeof ANY | Form

export const form = (parts: { [Key in keyof Form]: Key extends 'alone' | 'valued' ? string : Form[Key] }): Form => ({
  ...parts,
  alone: split(parts.alone ?? ''),
  valued: split(parts.valued ?? ''),
})
export const formsOf = <Kind extends Known>(entries: Record<string, Kind>): ReadonlyMap<string, Kind> =>
  new Map(Object.entries(entries))

/** Without $ or `, so that it is what stands there. */
export const isWritten = (word: string): boolean => !word.includes('$') && !word.includes('`')
/** Its beginning stands there, so that no value makes it an option. */
export const beginsWritten = (word: string): boolean => !word.startsWith('$') && !word.startsWith('`')
export const isNumber = (text: string): boolean =>
  text !== '' && [...text].every((letter) => letter >= '0' && letter <= '9')

/** What the name of a variable is made of. */
export const IN_NAMES: ReadonlySet<string> = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_')
/** Letters, digits and what stands between them in a plain name, like origin, main or fix/cart-2. */
export const IN_PLAIN: ReadonlySet<string> = new Set([...IN_NAMES, '-', '.', '/'])
export const isName = (word: string): boolean =>
  word !== '' && !word.startsWith('-') && [...word].every((letter) => IN_PLAIN.has(letter))

/** The variable that a word sets, like NAME of NAME=x, and of NAME+=x and NAME[0]=x of bash: `null` where it sets none. */
export function setBy(word: string): { name: string; value: string } | null {
  let end = 0
  while (IN_NAMES.has(word[end] ?? '')) end++
  let at = end
  if (word[at] === '[') at = word.indexOf(']', at) + 1 || word.length
  if (word[at] === '+') at++
  if (end === 0 || isNumber(word[0] ?? '') || word[at] !== '=') return null
  return { name: word.slice(0, end), value: word.slice(at + 1) }
}

/** A word that is an option: its name, or its letters, and the value of the last of them. */
interface Option {
  names: string[]
  value: string
  /** Its value is the next word. */
  isNext: boolean
}

function optionOf(word: string, known: Form): Option | null {
  const { alone, valued, letters = '', takes = '', ends = '', numbers } = known
  const at = word.indexOf('=')
  const name = at < 0 ? word : word.slice(0, at)
  if (at < 0 && alone?.has(name)) return { names: [name], value: '', isNext: false }
  if (valued?.has(name)) return { names: [name], value: at < 0 ? '' : word.slice(at + 1), isNext: at < 0 }
  if (word.startsWith('--')) return null
  const short = word.slice(1)
  if (numbers && isNumber(short)) return { names: [short], value: '', isNext: false }
  // -la, or -n5, or -qn 5.
  const names: string[] = []
  for (let n = 0; n < short.length; n++) {
    const letter = short.charAt(n)
    const value = short.slice(n + 1)
    names.push(letter)
    if (letters.includes(letter)) continue
    if (ends.includes(letter)) return { names, value, isNext: false }
    return takes.includes(letter) ? { names, value, isNext: value === '' } : null
  }
  return { names, value: '', isNext: false }
}

/** Whether each word after a program is one that its form knows. */
export function fits(args: readonly string[], known: Known): boolean {
  if (known === ANY) return true
  const { most = Number.POSITIVE_INFINITY, least = 0, word: is = beginsWritten } = known
  if (args.length < least) return false
  let others = 0
  let options = true
  /**
   * The value of an option, when it is the next word. One that looks like an option is judged as one: some take a value
   * only behind a =, so that in git diff -M --output=x the last word is an option of its own. So may be a variable.
   */
  const isValue = (word = '') => word === '-' || (!word.startsWith('-') && beginsWritten(word))
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (!options || word === '-' || !word.startsWith('-')) {
      others++
      if (others > most || (options && !is(word))) return false
      continue
    }
    if (word === '--') {
      options = false
      continue
    }
    const option = optionOf(word, known)
    if (!option) return false
    if (option.isNext && isValue(args[n + 1])) n++
  }
  return true
}

/** The words of a program as it takes them apart itself. */
export interface Taken {
  /** Its options in their order, each by its letter or its whole name, with its value: '' where it has none. */
  options: { name: string; value: string }[]
  /** Its other words. */
  others: readonly string[]
}

/**
 * What a program makes of its words, however they look: an option with a value takes the next word for it, whatever that
 * says. `null` where one of its options is not known, because nobody can tell then which word belongs to it. `isFirst`:
 * only the options in front of its first other word are its own, as with one that starts the command after them.
 */
export function takenApart(args: readonly string[], known: Form, isFirst = false): Taken | null {
  const options: Taken['options'] = []
  const others: string[] = []
  for (let n = 0; n < args.length; n++) {
    const word = args[n] ?? ''
    if (word === '--') return { options, others: [...others, ...args.slice(n + 1)] }
    if (word === '-' || !word.startsWith('-')) {
      if (isFirst) return { options, others: args.slice(n) }
      others.push(word)
      continue
    }
    const option = optionOf(word, known)
    if (!option) return null
    const value = option.isNext ? (args[++n] ?? '') : option.value
    const last = option.names.length - 1
    for (const [at, name] of option.names.entries()) options.push({ name, value: at === last ? value : '' })
  }
  return { options, others }
}
