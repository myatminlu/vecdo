import { AS_TEXT, ASSIGNMENT, type Call, endOfParentheses, ownWords, programOf, SPLITS, SPREADS } from './shell.ts'

// What a shell of sh computes itself, like $((n + 1)): one word of a line, in which only what stands in $( … ) runs, like
// in $(( $(date +%s) - start )). And what it runs because it computes: a[$(…)] as the value of a name.

/**
 * The name of a variable and the pattern of what is cut off its value, whose spaces and * are of no word and no file, and
 * whose | and ; end no command, like those of ${line%%|*}. Not where two words come after such a sign: these are read as
 * a command too, as somebody may take them for one.
 */
export const CUT = String.raw`[A-Za-z_]\w*(?:%%?|##?)(?:[\w !#%*+,./:=?@[\]^~-]|[|;&<>](?![^}\n]{0,200}[\w./-] +[\w./-]))*`
/** What stands in a text at a $ that begins ${name%% *}: the value of a variable without a part of it. */
export const cutAt = (text: string, at: number): string | undefined => CUTS.exec(text.slice(at, at + LONGEST))?.[0]
const CUTS = new RegExp(`^\\$\\{${CUT}\\}`)
/** Numbers and names with what computes them between, and nothing else: no shell takes it for the commands of $( (…) ). */
const SUM = /^\$\(\(\s*(\w+(?:\s*[-+*/%]\s*\w+)*)\s*\)\)/
/** How far such a word may go, and a command in it. */
export const LONGEST = 200

/** What stands in a text at a $ that begins $((n + 1)), with the names in it, whose values some shells compute too. */
export function sumAt(text: string, at: number): { text: string; names: string[] } | null {
  const [all, sum = ''] = SUM.exec(text.slice(at, at + LONGEST)) ?? []
  return all === undefined ? null : { text: all, names: sum.match(/\b[A-Za-z_]\w*/g) ?? [] }
}

/** A number, a name or the value of a variable, also with a number where it has none or without a part of it. */
const VALUE = new RegExp(
  String.raw`(?:\w+|\$(?:\w+|[#?$!])|\$\{(?:#?[A-Za-z_]\w*|(?:\w+):?-\d+|${CUT})\})(?:\+\+|--)?`,
  'y',
)
/** What stands before a value, like the - of -1 and the 10# of 10#08; and what stands between two. */
const BEFORE_VALUE = /\s*(?:[-+!~]\s*)*(?:\d+#)?/y
const BETWEEN = /\s*(?:\*\*|<<|>>|[<>=!]=|&&|\|\||[-+*/%&|^]=?|[<>=?:,])\s*/y
/** The longest $(( … )) that is looked at. */
const LONGEST_COUNT = 600

/**
 * What stands in a text at a $ that begins $(( … )), where every shell computes: values and signs in turn, in brackets
 * too, up to a )) of its own. `runs`: the commands in it, whose output is a number for sure, because a shell computes
 * with it, and runs what stands in the brackets of a name then. `null` for all else that begins so, like the commands
 * of $( (…) ). `read` finds the calls of a command.
 */
export function countAt(
  text: string,
  at: number,
  read: (command: string) => Call[],
  limit = at + LONGEST_COUNT,
): { length: number; runs: string[] } | null {
  if (!text.startsWith('$((', at)) return null
  const sum = sumAt(text, at)
  if (sum) return { length: sum.text.length, runs: [] }
  const runs: string[] = []
  let depth = 0
  let i = at + 3
  const past = (what: RegExp): boolean => {
    what.lastIndex = i
    const [found] = what.exec(text) ?? []
    if (found === undefined) return false
    i += found.length
    return true
  }
  while (i < limit) {
    past(BEFORE_VALUE)
    if (text[i] === '(') {
      depth++
      i++
      continue
    }
    if (text.startsWith('$((', i)) {
      const inner = countAt(text, i, read, limit)
      if (!inner) return null
      runs.push(...inner.runs)
      i += inner.length
    } else if (text.startsWith('$(', i)) {
      const end = endOfParentheses(text, i + 1)
      const command = text.slice(i + 2, end)
      // Not one that computes again, which would be read twice for each time that it stands in another one.
      if (command.length > LONGEST || command.includes('$((') || !printsNumber(read(command))) return null
      runs.push(command)
      i = end + 1
    } else if (!past(VALUE)) return null
    past(/\s*/y)
    for (; text[i] === ')' && depth > 0; past(/\)\s*/y)) depth--
    if (text[i] === ')') return text[i + 1] === ')' ? { length: i + 2 - at, runs } : null
    if (!past(BETWEEN)) return null
  }
  return null
}

const DATE_FORMAT = /^\+(?:%[-_0]?[CHIMNSVWYdegjklmsuwyGU])+$/
/** A word that stays one word, whatever is in the folder and in the variables. */
function isOneWord(word: string, call: Call): boolean {
  if (!/[$`*?[{]/.test(word)) return true
  const marks = call.marked?.get(word)
  return typeof marks === 'string' && !marks.includes(SPREADS) && !marks.includes(SPLITS)
}
/** Lines of one file, or of what comes in, with their numbers: not with the names of files, or with lines beside them. */
function numbersLines(call: Call, options: RegExp): boolean {
  const args = ownWords(call).slice(1)
  const others = args.filter((arg) => !arg.startsWith('-'))
  return (
    args.some((arg) => options.test(arg)) &&
    args.every((arg) => !arg.startsWith('-') || /^-[EFcinmosvwx]+\d*$|^--count$/.test(arg)) &&
    others.length === (call.piped ? 1 : 2) &&
    others.every((arg) => isOneWord(arg, call))
  )
}

/** Whether what a command prints is a number and nothing else: one call, or some with a pipe from each to the next. */
export function printsNumber(calls: readonly Call[]): boolean {
  if (!calls.every((call, n) => (n === 0 ? !call.piped : call.producer === calls[n - 1]))) return false
  const last = calls.at(-1)
  const [first = '', ...args] = last ? ownWords(last) : []
  if (!last) return false
  switch (programOf(first)) {
    case 'wc':
      return args.every((arg) => /^-[Lclmw]+$/.test(arg))
    case 'date':
      return args.filter((arg) => arg.startsWith('+')).length === 1 && args.some((arg) => DATE_FORMAT.test(arg))
    case 'grep':
    case 'egrep':
    case 'fgrep':
      return numbersLines(last, /^-[A-Za-z]*c|^--count$/)
    case 'cut': {
      // The numbers of lines that grep -n found.
      const [found, ...between] = calls.slice(0, -1)
      return (
        /^-d ?:? ?-f ?1$|^-f ?1 -d ?:$/.test(args.join(' ')) &&
        found !== undefined &&
        /^[ef]?grep$/.test(programOf(found.words[0] ?? '')) &&
        numbersLines(found, /^-[A-Za-z]*n/) &&
        between.every(({ words: [name = '', ...own] }) => /^(?:head|tail)$/.test(name) && isLines(own))
      )
    }
    case 'stat':
      return /^(?:-f ?%[amzcB]|-c ?%[sXYZWa]) /.test(`${args.filter((arg) => arg !== '-L').join(' ')} `)
    case 'sysctl':
      return args[0] === '-n' && args.slice(1).every((arg) => /^hw\.(?:memsize|pagesize|\w*cpu\w*)$/.test(arg))
    case 'nproc':
      return true
  }
  return false
}
/** Programs that only print the numbers of other programs, one or more, and what they have to be asked for that. */
const PRINTS_ONE: ReadonlyMap<string, readonly (readonly string[])[]> = new Map([
  ['pidof', [[]]],
  [
    'docker',
    [
      ['inspect', '--format', '{{.State.Pid}}'],
      ['inspect', '-f', '{{.State.Pid}}'],
      ['inspect', '--format={{.State.Pid}}'],
    ],
  ],
])
/** Whether what a command prints are numbers and nothing else, or nothing at all: also several, of several programs. */
export function printsNumbers(calls: readonly Call[]): boolean {
  if (printsNumber(calls)) return true
  const [only, ...more] = calls
  const [first = '', ...args] = only && more.length === 0 && !only.piped ? ownWords(only) : []
  const name = programOf(first)
  // With -l and -a it also prints how they are called.
  if (name === 'pgrep')
    return !args.some((arg) => arg.startsWith('-') && ['-', 'a', 'l', 'd'].some((each) => arg.slice(1).includes(each)))
  return (
    PRINTS_ONE.get(name)?.some(
      (words) =>
        words.every((word, n) => args[n] === word) && !args.slice(words.length).some((arg) => arg.startsWith('-')),
    ) === true
  )
}
/** How many lines head and tail give. */
const isLines = (args: readonly string[]) => /^(?:-n ?)?-?\d*$/.test(args.join(' '))

/** A ${ … } that gives the value of a name, or a part of it, and makes no code of it: with what is computed in it. */
const GIVES = /\$\{#?(?:\w+|[@*#?$!-])(?:\[([^\][{}]*)\])?(?:\}|:?[-=+?]|[#%/^,]|:([^{}]*)\})/y

/**
 * What a shell of sh computes in a text, wherever it stands in it: in $(( … )), in the brackets of a name and behind the :
 * of ${name:2:3}. The value of a name is code there, like a[$(…)]. `null` where it makes code of a value in another way,
 * like ${!name}, ${name@P} and $[ … ], and where Vecdo does not know a sign.
 */
export function sumsIn(text: string): string[] | null {
  const sums: string[] = []
  for (const { 0: sign, index } of text.matchAll(/\$(?:\[|\{|\(\()/g)) {
    if (sign === '$((') {
      const near = text.slice(index + 1, index + LONGEST_COUNT)
      const end = endOfParentheses(near, 0)
      const sum = near.slice(2, end - 1)
      // Else it is a command that begins with a group, like $((cat a; cat b) | sort), or too long.
      let rest = sum
      for (let was = ''; was !== rest; rest = rest.replace(/\([^()]*\)/g, '')) was = rest
      if (!near.startsWith('))', end - 1) || /[()]/.test(rest)) return null
      sums.push(sum)
      continue
    }
    GIVES.lastIndex = index
    const [found, at = '', parts = ''] = GIVES.exec(text) ?? []
    if (found === undefined) return null
    sums.push(...[/^[@*]$/.test(at) ? '' : at, ...parts.split(':')].filter((part) => part.trim() !== ''))
  }
  return sums
}

/** Words of the shell that compute with the words after them, or take them for names, whose brackets they compute. */
const COMPUTES = new Set(
  'let test [ [[ unset read set for select case export declare typeset local readonly integer exit return shift'.split(
    ' ',
  ),
)

/**
 * The commands that a call hides in the brackets of a name, as text, like 'a[$(…)]': a shell that computes with a value
 * runs what stands there, like in x='a[$(…)]'; echo $((x)).
 */
export function inBrackets(call: Call): string[] {
  const words = ownWords(call)
  const at = words.findIndex((word) => !ASSIGNMENT.test(word))
  const program = words[at] ?? ''
  const computes =
    COMPUTES.has(program) || (program === 'printf' && words.some((word) => /^-v$|%[-+ #\d.]*[diouxX]/.test(word)))
  const own = computes ? words : words.slice(0, at < 0 ? words.length : at + 1)
  const texts = own.map((word) => call.marked?.get(word) ?? word)
  // The herestring of read, whose text has no marks.
  if (program === 'read') texts.push(call.stdin.replace(/\$\(|`/g, `${AS_TEXT}$&`))
  const found: string[] = []
  const withBrackets = texts.filter((each) => each.includes('['))
  if (withBrackets.length === 0) return found
  const opens = new RegExp(String.raw`\w\[[^\]\n]*?${AS_TEXT}(?=\$\(|${'`'})`, 'g')
  for (const text of withBrackets) {
    // One after the other: what stands in one is read with it.
    for (let at = opens.exec(text); at; at = opens.exec(text)) {
      const from = opens.lastIndex
      const isParentheses = text[from] === '$'
      const end = isParentheses ? endOfParentheses(text, from + 1) : text.indexOf(`${AS_TEXT}\``, from + 1)
      opens.lastIndex = end < 0 ? text.length : end
      found.push(text.slice(from + (isParentheses ? 2 : 1), opens.lastIndex).replaceAll(AS_TEXT, ''))
    }
    opens.lastIndex = 0
  }
  return found
}
