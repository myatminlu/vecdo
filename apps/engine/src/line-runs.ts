import { posix } from 'node:path'
import { form, IN_NAMES, IN_PLAIN, isNumber, setBy, split, takenApart } from './line-forms.ts'
import { isPrinted, leadIn, namesSetBy, speaksOfLead } from './line-leads.ts'
import { inPython } from './line-python.ts'
import { isShown, isSpread, mayRunLater, startsInAwk } from './line-shown.ts'
import { mayBecomeMore, startedBy, startedIn } from './line-starts.ts'
import { readsThere } from './over-there.ts'
import type { Part } from './parts.ts'
import { FIND_ALONE, FIND_VALUED } from './plain-lines.ts'
import { type Call, callsIn, type Dialect, ownWords, programOf, SPREADS } from './shell.ts'
import { printsNumbers } from './shell-sums.ts'

// What a text runs on another computer that is not shown, for line-there.ts: the line that ssh starts there, a script that
// goes there with it, and the code in these. Every program in it has to stand there by its name, and on the list of those
// whose words show all that they start (line-shown.ts). Code in a word, like after `sh -c` and in a trap, is looked into
// in the same way. All else is named, also what Vecdo only cannot take apart: one too many costs a question as before,
// and one too few would hide a file that nobody read.
//
// What a value among the words turns out to be, like $1, is left to who reads the text, who sees that it is one, but not
// where it may be the program or becomes code, as in `sh -c "ls $X"`. Left to them is also what a program reads that stands
// before the end of a script which itself comes in, but for those that read a line of it.
//
// What the policy itself lets run there without a question hides nothing either, because it knows each word of it as one
// that only reads (`readsThere` of over-there.ts). Else such a command would be in the way only beside another one. But
// where a command goes to, and a module that Python takes from there, is looked at here alone.

/**
 * In what a text is written that runs there. `sh`: for a shell that may be any, like the one that ssh starts, so that it
 * is read as all of them read it. `python -I`: it loads no module from a folder in which somebody else may have put one,
 * with this option or because it runs in the home folder of who signs in there. `own`: as its first line says it, like
 * #!/bin/sh.
 */
export type Language = 'sh' | 'bash' | 'python' | 'python -I' | 'own'

/** What a shell or Python gets to run by its words: code in them, a file, or what comes in. */
type Gets = { language: Language } & ({ code: string } | { file: string } | { input: true })

const SHELLS: ReadonlyMap<string, Language> = new Map([
  ['sh', 'sh'],
  ['dash', 'sh'],
  ['ash', 'sh'],
  ['bash', 'bash'],
])
/** Not -i and --rcfile, by which it reads another file first. */
const OF_SHELL = form({
  alone: '--norc --noprofile --posix --login --verbose --noediting --version',
  letters: 'abefhklmnprtuvxBCEHPcs',
  takes: 'oO',
})
/** Not -m, -W and -X, which load modules, nor -i. */
const OF_PYTHON = form({ alone: '--version', letters: 'bBEIOPqsSuvV', takes: 'c' })

/** What a program gets to run there: `null` where nobody can tell, 'nothing', or `undefined` for one that runs no code. */
export function getsToRun(program: string, args: readonly string[]): Gets | 'nothing' | null | undefined {
  const name = nameOf(program) ?? ''
  const shell = SHELLS.get(name)
  if (!shell && name !== 'python' && name !== 'python3') return undefined
  const taken = takenApart(args, shell ? OF_SHELL : OF_PYTHON, true)
  if (!taken || taken.others[0]?.startsWith('+')) return null
  const options = taken.options.map((option) => option.name)
  if (options.includes('--version')) return 'nothing'
  const [first, second] = taken.others
  if (!shell) {
    if (options.includes('V')) return 'nothing'
    const at = options.indexOf('c')
    // What stands after the code belongs to the code.
    const language = options.slice(0, at < 0 ? undefined : at).includes('I') ? 'python -I' : 'python'
    if (at >= 0) return { language, code: taken.options[at]?.value ?? '' }
    return first === undefined || first === '-' ? { language, input: true } : { language, file: first }
  }
  // With -n a shell only reads whether a script is well written.
  if (options.includes('n')) return 'nothing'
  // A - alone ends the options.
  const word = first === '-' ? second : first
  if (options.includes('c')) return { language: shell, code: word ?? '' }
  return options.includes('s') || word === undefined
    ? { language: shell, input: true }
    : { language: shell, file: word }
}

/** Folders of the programs of a system. */
const SYSTEM = split('/bin /usr/bin /sbin /usr/sbin')

/** The name of a program that is the same on every computer by it, `null` for one at a place of its own. */
function nameOf(program: string): string | null {
  if (!program.includes('/')) return program
  return SYSTEM.has(posix.dirname(program)) ? posix.basename(program) : null
}

/** Whether what starts another program is one that is known by its name. */
export const isOwnStarter = (program: string): boolean => nameOf(program) === programOf(program)

/**
 * What runs in a text on another computer and is not shown. `isInput`: a shell reads the text while it runs. `moves`: what
 * runs the text went into another folder before.
 */
export function unseenIn(text: string, language: Language, host: string, isInput = false, moves = false): string[] {
  if (language === 'python' || language === 'python -I') {
    const { hidden, starts } = inPython(text, language === 'python -I', host)
    const inside = starts.flatMap((line) => looksInto(line, { language: 'sh', host, moves }).hidden)
    return [...new Set([...(hidden === null ? [] : [hidden]), ...inside])]
  }
  if (language !== 'own') return looksInto(text, { language, host, isInput, moves }).hidden
  const [first = '', ...code] = text.split('\n')
  const words = first.startsWith('#!') ? first.slice('#!'.length).trim().split(' ') : []
  // The system puts the file itself behind these words, so that one with another file in them runs that one.
  const file = '\n'
  const { words: own, by } = startedBy([...words, file])
  const isSure = words[0]?.startsWith('/') && by.every(isOwnStarter)
  const gets = isSure ? getsToRun(own[0] ?? '', own.slice(1)) : null
  if (gets === 'nothing') return []
  return gets && 'file' in gets && gets.file === file
    ? unseenIn(code.join('\n'), gets.language, host, false, moves)
    : [`What runs it on ${host}: its first line names no shell and no Python`]
}

export interface Into {
  language: Language
  host: string
  /** A shell reads the text itself while it runs, so that a command in it may read some of it too. */
  isInput?: boolean
  /** Something else comes into it, which one of its programs may run: its text, where that is known. */
  comesIn?: boolean | { text: string }
  /** Whether a name is a function that the script around it has by then. */
  isOwn?: (name: string) => boolean
  /** What runs the text went into another folder before. */
  moves?: boolean
}

/** Commands that leave alone what comes in. */
const LEAVES = split('cd echo printf export set umask true : mkdir date test [ [[ sleep')
/** Commands that read some lines of what comes in, and leave the rest to who reads after them. */
const READS_SOME = split('read mapfile readarray select')
/** What starts a program for each file that find finds. */
const STARTS = split('-exec -execdir -ok -okdir')
/** What goes into another folder, and words of find by which it starts something in one. */
const GOES = split('cd pushd popd')
const IN_FOLDERS = split('-execdir -okdir')
const goesElsewhere = (call: Call): boolean => {
  const { words, folders } = startedIn(call)
  const [program = '', ...args] = words
  const name = programOf(program)
  return GOES.has(name) || folders.length > 0 || (name === 'find' && args.some((arg) => IN_FOLDERS.has(arg)))
}
/** Further words of find that start nothing and write no file. */
const OF_FIND = split('-delete -mount -nouser -nogroup -readable -writable -executable -daystart')
const OF_FIND_VALUED = split('-printf -group -uid -gid -samefile -links -regextype')

/** What starts another program only once the word behind its option is a number, and else nothing. */
const COUNTS_FIRST = split('nsenter timeout nice ionice')

/** The names to which a text gives nothing but numbers, like P of `P=$(docker inspect -f '{{.State.Pid}}' web)`. */
function numbersIn(calls: readonly Call[]): ReadonlySet<string> {
  const names = new Map<string, boolean>()
  const gives = (name: string, isNumber: boolean) => names.set(name, isNumber && names.get(name) !== false)
  for (const [at, { words }] of calls.entries()) {
    const [first = '', ...more] = words
    let from = at
    while (calls[from - 1]?.inside) from--
    const isPrintedAlone = more.length === 0 && setBy(first)?.value === '$()'
    for (const word of words) {
      const name = setBy(word)?.name
      if (name !== undefined) gives(name, isPrintedAlone && printsNumbers(calls.slice(from, at)))
    }
    const others = namesSetBy(first, more)
    if (others === null) return new Set()
    for (const name of others) gives(name, false)
  }
  return new Set([...names].flatMap(([name, isNumber]) => (isNumber ? [name] : [])))
}

/**
 * The commands of a text that runs there. `reads`: in which language what comes in runs, once one of them runs it, and
 * `moves`: whether one of them went into another folder.
 */
export function looksInto(
  text: string,
  { language, host, isInput = false, comesIn = false, isOwn: isOwnAround = () => false, moves: isMoved = false }: Into,
): { hidden: string[]; reads: Language | null; moves: boolean } {
  const isBash = language === 'bash'
  const calls = hasPlainEnds(text) ? callsOf(readable(text, isBash)) : null
  if (!calls) return { hidden: [`A command for ${host} that Vecdo cannot take apart`], reads: null, moves: isMoved }
  const moves = isMoved || calls.some(goesElsewhere)
  const onlyReads = readsThere(text, calls)
  const hidden = new Set<string>()
  const hides = (words: readonly string[]) => {
    hidden.add(`What ${beginningOf(words)} runs on ${host}`)
  }
  const numbers = numbersIn(calls)
  let reads: Language | null = null
  /** Nothing has read yet what comes in. */
  let isThere = comesIn !== false
  const comes = isInput || comesIn === true ? 'unknown' : comesIn === false ? 'nothing' : comesIn

  const functions = functionsIn(calls)
  const named = new Set([...functions.values()].map(({ name }) => name))
  const inBodies = new Set([...functions.values()].flatMap(({ body }) => body))
  /** The functions that are there by now, each with those that it calls. */
  const own = new Map<string, readonly string[]>()
  const calledIn = (body: readonly Call[]) =>
    body.map((call) => startedIn(call).words[0] ?? '').filter((name) => named.has(name))
  /** Whether a name is one of them, and each function that it calls too. */
  const isOwn = (name: string): boolean => {
    const all = new Set([name])
    // Those that one of them calls are looked at behind it, each once.
    for (const each of all) {
      const calls = own.get(each)
      if (!calls && !isOwnAround(each)) return false
      for (const other of calls ?? []) all.add(other)
    }
    return true
  }

  const runsCode = (words: readonly string[], gets: Gets, call: Call, isFed: boolean) => {
    if ('file' in gets) return hides(words)
    const written = gets.language === 'python' && !moves ? 'python -I' : gets.language
    if ('code' in gets) {
      for (const each of unseenIn(gets.code, written, host, false, moves)) hidden.add(each)
      return
    }
    const text = call.piped || call.inputs ? null : textInto(call)
    if (text) {
      for (const each of unseenIn(text, written, host, true, moves)) hidden.add(each)
      return
    }
    if (hasInput(call) || isFed || !isThere) return hides(words)
    reads = written
  }

  /** `fills`: what find puts the name of a file in the place of. */
  const look = (all: readonly string[], call: Call, fills: readonly string[] = []): void => {
    const started = startedBy(all)
    const { words, by, values } = started
    const [program, ...args] = words
    const isFed = by.some((each) => programOf(each) === 'xargs')
    // A value that is a number, or nothing, makes no other word the program there.
    const isNumber = (word: string) => word.startsWith('$') && numbers.has(word.slice(1))
    const isCounted = by.every((each) => COUNTS_FIRST.has(programOf(each)))
    const before = isCounted ? started.before.filter((word) => !isNumber(word)) : started.before
    // A program that starts in another folder writes there, and time writes a file itself.
    if (!by.every(isOwnStarter) || mayBecomeMore(before, call) || values.some(mayRunLater)) {
      hides(all)
      return
    }
    if (program === undefined) {
      const last = programOf(by.at(-1) ?? '')
      // After exec the shell itself reads from there, and what xargs gives to env is a program.
      if (last === 'exec' ? hasInput(call) : isFed && last !== 'xargs') hides(all)
      return
    }
    if (by.length === 0 && (isOwn(program) || (inBodies.has(call) && named.has(program)))) return
    const name = nameOf(program)
    const gets = getsToRun(program, args)
    if (gets === 'nothing') return
    const code = gets && 'code' in gets ? gets.code : ''
    const marks = [...fills, ...started.fills].filter((mark) => mark !== '')
    const isFilled = hasValueIn(code, call) || marks.some((mark) => program.includes(mark) || code.includes(mark))
    // Nobody knows what comes into the place of such a word, like the ps of `xargs -I ps docker ps`.
    const open = args.map((word) => marks.reduce((all, mark) => all.split(mark).join('{}'), word))
    const readsSome = isInput && !hasInput(call)
    // In zsh a } ends a group wherever it stands, and what comes behind it runs, as in { ls } always { … }.
    const isGroup = !isBash && args.some((word) => word === '{' || word === '}')
    const takesSome = readsSome && (READS_SOME.has(name ?? '') || (name === 'head' && args.every(isOption)))
    // Where it goes, and from where Python takes its modules then, the policy does not ask.
    const isLed = GOES.has(name ?? '') || (moves && gets !== null && gets?.language === 'python')
    if (isGroup || takesSome) hides(words)
    else if (fills.length === 0 && !isLed && onlyReads(call, comes)) return
    else if (name === null || gets === null || isFilled) hides(words)
    else if (gets) runsCode(words, gets, call, isFed)
    else if (name === 'find' && !isFed) looksIntoFind(words, call)
    else if (name === 'trap') looksIntoTrap(words, call)
    else if (!isShown(name, open, call, isFed)) hides(words)
    else if (name === 'awk')
      for (const line of startsInAwk(args))
        for (const each of looksInto(line, { language: 'sh', host, moves }).hidden) hidden.add(each)
  }

  const looksIntoFind = (words: readonly string[], call: Call) => {
    for (let at = 1; at < words.length; at++) {
      const word = words[at] ?? ''
      if (STARTS.has(word)) {
        // Up to its ;, or to a + right behind {}.
        const end = words.findIndex((each, n) => n > at && (each === ';' || (each === '+' && words[n - 1] === '{}')))
        if (end < 0) return hides(words)
        look(words.slice(at + 1, end), call, ['{}'])
        at = end
      } else if (FIND_VALUED.has(word) || OF_FIND_VALUED.has(word)) at++
      else if (
        word.startsWith('-') ? !FIND_ALONE.has(word) && !OF_FIND.has(word) : isPrinted(word) || isSpread(word, call)
      )
        return hides(words)
    }
  }

  const looksIntoTrap = (words: readonly string[], call: Call) => {
    const taken = takenApart(words.slice(1), form({ letters: 'lp' }))
    const [code = '', ...signals] = taken?.others ?? []
    if (!taken || hasValueIn(code, call)) return hides(words)
    if (signals.length === 0 || code === '-') return
    for (const each of looksInto(code, { language, host, isOwn, moves }).hidden) hidden.add(each)
  }

  const noCommands = new Set([...[...elementsIn(calls).values()].flat(), ...(isBash ? testsIn(calls) : [])])
  for (const call of calls) {
    const made = functions.get(call)
    if (made) {
      if (made.isSure) own.set(made.name, calledIn(made.body))
      continue
    }
    const lead = leadIn(call, isBash)
    if (lead !== undefined) hides([lead])
    for (const file of call.outputs ?? []) if (mayRunLater(file)) hides(['>', file])
    if (noCommands.has(call)) continue
    const words = ownWords(call)
    look(words, call)
    const [program, ...names] = startedIn(call).words
    if (program === 'unset') for (const name of names) own.delete(name)
    if (reads || (program !== undefined && !LEAVES.has(program) && !hasInput(call))) isThere = false
  }
  return { hidden: [...hidden], reads, moves }
}

/** Whether a call has an input of its own, so that it leaves alone what comes into the text. */
export const hasInput = ({ stdin, piped, inputs }: Call): boolean =>
  stdin !== '' || piped === true || inputs !== undefined

const isOption = (word: string): boolean => word.startsWith('-') || isNumber(word)

/** How long the words of a command may be where it is named. */
const MOST_NAMED = 120
/** Its first words, each whole: cut in two, a password would not be told as one by who hides them. */
function beginningOf(words: readonly string[]): string {
  let length = 0
  const end = words.findIndex((word, at) => {
    length += word.length + 1
    return at > 0 && length > MOST_NAMED
  })
  return end < 0 ? words.join(' ') : `${words.slice(0, end).join(' ')} …`
}

/** Whether the shell puts a value into code that stands among the words of a command: what it is then, nobody sees. */
const hasValueIn = (code: string, call: Call): boolean =>
  code !== '' && call.words.some((word) => word.endsWith(code) && call.literal?.get(word) === false)

/**
 * The text of the line that comes into a command, as after << and <<<: `null` where the shell puts a value into it, which
 * may be code there, and where it is one of several.
 */
export function textInto({ stdin, expands, several, literal }: Call): string | null {
  // After <<< it stands among the words, of which the quotes say whether the shell does that.
  const isFilled = expands ? hasValue(stdin) : literal?.get(stdin.slice(0, -1)) === false
  if (isFilled || several) return null
  return expands ? unescaped(stdin) : stdin
}

/** Whether a text has a value or a command in it that the shell puts in. */
function hasValue(text: string): boolean {
  // A \\ is a \ of its own, and leaves what comes after it as it is.
  const letters = text.split('\\\\').join('').split('')
  return letters.some((letter, at) => (letter === '$' || letter === '`') && letters[at - 1] !== '\\')
}

/** The text after a << whose end stands without quotes, as the shell gives it on: with less of its \. */
function unescaped(text: string): string {
  let all = ''
  for (let at = 0; at < text.length; at++) {
    const next = text[at + 1]
    const isSign = text[at] === '\\' && next !== undefined && '$`\\\n'.includes(next)
    if (!isSign) all += text[at]
    else if (next !== '\n') all += next
    if (isSign) at++
  }
  return all
}

/** Nobody writes commands that stand in each other as deep as this, and to follow them would take the engine long. */
const DEEPEST = 50

/** The commands of a text, `null` where it cannot be taken apart. */
export function callsOf(text: string, shell: Dialect = 'sh'): Call[] | null {
  try {
    const calls = callsIn(text, shell)
    return calls.some(isDeep) ? null : calls
  } catch {
    return null
  }
}

function isDeep({ part }: Call): boolean {
  let left = DEEPEST
  for (let at = part; at; at = at.within ?? undefined) if (left-- === 0) return true
  return false
}

/** A function of a script. */
export interface Own {
  name: string
  body: readonly Call[]
  /** It is there from this place on, however the script comes to it. */
  isSure: boolean
}

/** The functions that a script defines, each by the call that is its name, like go in go() { … }. */
export function functionsIn(calls: readonly Call[]): ReadonlyMap<Call, Own> {
  const found = new Map<Call, Own>()
  for (const [at, call] of calls.entries()) {
    const [name = '', ...more] = call.words
    const group = more.length === 0 ? groupIn(call.part, calls[at + 1]?.part) : undefined
    // By another name, like $X or ./go, bash runs a program all the same.
    if (group?.runs !== 'later' || !isOf(name, '-.:')) continue
    const isSure = around(call.part).every(({ runs }) => runs === 'surely')
    found.set(call, { name, body: callsOfGroup(group, calls, at + 1), isSure })
  }
  return found
}

/**
 * The words between the ( and ) of a list, like a and b in x=(a b), which the reader of sh takes for commands, each by the
 * call that sets the list.
 */
export function elementsIn(calls: readonly Call[]): ReadonlyMap<Call, readonly Call[]> {
  const found = new Map<Call, readonly Call[]>()
  for (const [at, call] of calls.entries()) {
    // Not a = alone, behind which zsh runs what stands there.
    const isList = setBy(call.words.at(-1) ?? '')?.value === ''
    const list = isList ? groupIn(call.part, calls[at + 1]?.part) : undefined
    const those = list ? callsOfGroup(list, calls, at + 1) : []
    // What stands in >( … ) runs, and there a pipe comes in.
    if (list && !those.some(({ piped }) => piped))
      found.set(
        call,
        those.filter(({ part, inside }) => !inside && part?.within?.within === list),
      )
  }
  return found
}

/** The parts of a test [[ … ]] of bash, which the reader of sh takes for commands of their own after && and ||. */
export function testsIn(calls: readonly Call[]): Call[] {
  return calls.flatMap((call, at) => {
    // Between quotes it is a name like any other.
    if (call.words[0] !== '[[' || call.marked?.get('[[') !== `${SPREADS}[${SPREADS}[`) return []
    const end = calls.findIndex((each, n) => n >= at && each.inside === call.inside && each.words.at(-1) === ']]')
    const those = calls.slice(at, end + 1)
    // What stands in $( … ) and >( … ) in it runs.
    const mayRun = ({ words, inputs, outputs, piped, producer }: Call) =>
      inputs ||
      outputs ||
      (piped && !producer) ||
      words.slice(0, -1).includes(']]') ||
      (call.inside && words.some((word) => word.includes('$(')))
    return those.some(mayRun) ? [] : those.filter(({ inside }) => inside === call.inside)
  })
}

/** The parts of a line around a call, from the next one on. */
export function around(part: Part | null | undefined): Part[] {
  const parts: Part[] = []
  for (let at = part; at; at = at.within) parts.push(at)
  return parts
}

/** The group that begins right behind one part and in which another one is. */
const groupIn = (part: Part | undefined, inner: Part | undefined): Part | undefined =>
  part && around(inner).find(({ within }) => within === part)

/** The calls of a group, which begins with the call at `from`. */
function callsOfGroup(group: Part, calls: readonly Call[], from: number): Call[] {
  const end = calls.findIndex(({ part }, at) => at > from && !around(part).includes(group))
  return calls.slice(from, end < 0 ? undefined : end)
}

/**
 * Whether each text after a << ends with a line of a plain word, like EOF. With another one, like {, a line that `readable`
 * writes in another way would be that end no more, and what comes after it would pass for a part of the text.
 */
function hasPlainEnds(text: string): boolean {
  return text.split('<<').every((after, n) => {
    if (n === 0 || after.startsWith('<')) return true
    const word = after.slice(after.startsWith('-') ? 1 : 0).trimStart()
    const [quote = ''] = word
    if (quote === '"' || quote === "'") return isOfPlain(word.slice(1).split(quote)[0] ?? '')
    const from = quote === '\\' ? 1 : 0
    const end = word.split('').findIndex((letter, at) => at >= from && ' \t\n;&|<>()'.includes(letter))
    return isOfPlain(word.slice(from, end < 0 ? undefined : end))
  })
}
const isOfPlain = (word: string): boolean => [...word].every((letter) => IN_PLAIN.has(letter) || '=!'.includes(letter))

/**
 * A text as the reader of sh takes it for what it is: each { of a function in the line of its name, a value with gaps as
 * one word, like ${NAME:-a b}, and what bash only counts, like (( n > 3 )), as a command that does nothing. Only where
 * nothing but names, numbers and signs stand in it, so that nothing of it runs.
 */
function readable(text: string, isBash: boolean): string {
  const lines: string[] = []
  for (const written of text.split('\n')) {
    const line = isBash ? withoutKeyword(written) : written
    const before = lines.at(-1)?.trimEnd()
    if (before?.endsWith('()') && line.trimStart().startsWith('{'))
      lines[lines.length - 1] = `${before} ${line.trimStart()}`
    else lines.push(line)
  }
  const gaps = within(lines.join('\n'), ['${', '}'], (value) =>
    isOf(value, ' :-?=+./,') ? `\${${value.split(' ').join('_')}}` : null,
  )
  if (!isBash) return gaps
  const counts = (text: string, signs: string) => isOf(text, signs) && !speaksOfLead(text)
  const loops = within(gaps, ['for ((', '))'], (sums) => (counts(sums, `${IN_SUMS};`) ? 'for i in 0' : null))
  return within(loops, ['((', '))'], (sum) => (counts(sum, IN_SUMS) ? ':' : null))
}

const IN_SUMS = ' +-*/%<>=!&|?:,$#{}[]@'

/** A line that begins like `function go {`, as `go() {`. */
function withoutKeyword(line: string): string {
  const [keyword, name = '', ...more] = line.trim().split(' ').filter(Boolean)
  if (keyword !== 'function') return line
  const [own = '', after] = name.split('()')
  const rest = [...(after ? [after] : []), ...more].join(' ')
  return isOf(own, '-') ? `${own}() ${rest.startsWith('()') ? rest.slice(2).trimStart() : rest}` : line
}

/** Whether a text only has letters of names, digits and some signs. */
const isOf = (text: string, signs: string): boolean =>
  text !== '' && [...text].every((letter) => IN_NAMES.has(letter) || signs.includes(letter))

/** A text with each piece that stands between two signs as `make` says it, or as it was where that is `null`. */
function within(text: string, [opens, closes]: [string, string], make: (piece: string) => string | null): string {
  const [first = '', ...more] = text.split(opens)
  return more.reduce((all, piece) => {
    const end = piece.indexOf(closes)
    const made = end < 0 ? null : make(piece.slice(0, end))
    return made === null ? all + opens + piece : all + made + piece.slice(end + closes.length)
  }, first)
}
