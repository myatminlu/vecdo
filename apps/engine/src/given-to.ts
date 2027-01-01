import { endOf, lettersOf, NAME, setOf } from './letters.ts'
import { namesOfFunctions } from './line-gets.ts'
import { isRunner } from './line-names.ts'
import { around, elementsIn, functionsIn } from './line-runs.ts'
import { onlyShows } from './only-shown.ts'
import { ASSIGNMENT, type Call, ownWords } from './shell.ts'

// Which words of a line of sh something in it gets that Vecdo cannot read. Such a program may run a text that names a
// command, like run.sh "git push origin main", so these texts count as what it may do. A text that goes to another program
// of the line does not reach it: a button that a test presses may be called "Delete from phone", and nothing runs that.
// What that other program does with it is judged by itself.
//
// Each way is followed by which a word gets there: as a word of the call, through a function, a variable, a list, a pipe or
// $( … ), in a file that the line writes, or by what changes the shell for all that comes after. Where nobody can tell
// which, all of that kind counts, and where that is not known either, the whole line. So do the words of a program that
// may keep them somewhere, like npm pkg set scripts.go="git push origin main": all but those that Vecdo knows to keep none.

/** What changes the shell for all that comes after, or what every program of it gets. */
const FOR_ALL = setOf('export set setopt trap eval source .')
/** What gives another name to a program, or another place to all that is printed: then the whole line counts. */
const TURNS = setOf('alias unalias enable hash autoload zmodload coproc script fc history functions')
/** What runs in the shell itself, so that what nobody can read in it may make anything of all that comes after. */
const IN_SHELL = setOf('eval source .')
/** What gives a variable its value, which another program sees only where the line, or who started it, exports that. */
const SETS = setOf('declare typeset readonly local integer float')
/** Programs that keep none of their words where another one finds them, besides those that only show something. */
const KEEPS_NONE = setOf(`: for select case esac fi done { } [ [[ test true false cd pushd popd pwd shift read mapfile
  readarray getopts wait jobs bg fg kill pkill killall sleep exit return break continue ulimit umask mkdir touch chmod cp
  mv rm rmdir ln adb vitest jest playwright pytest biome eslint prettier tsc`)
/** The same by the word that says what they do: nothing runs the text of a commit or of a pull request. */
const KEEPS_NONE_OF: Readonly<Record<string, ReadonlySet<string>>> = {
  git: setOf(`add branch checkout cherry-pick commit fetch merge mv pull push rebase reset restore revert rm stash switch
    tag worktree`),
  gh: setOf('issue label pr release repo run workflow'),
  npm: setOf('ci exec i install ls run run-script start test view'),
  pnpm: setOf('add dlx exec i install ls run start test'),
  yarn: setOf('add dlx exec install run start test'),
}
/** Their options before that word which change nothing of it, and those behind which a folder stands. */
const PLAIN_OPTIONS = setOf('--no-pager -P --silent -s -r --recursive')
const WITH_FOLDER = setOf('-C --dir --prefix')
/** Of those that run a script by its name, which is judged by itself, the ones that change files by code of the line. */
const WITH_CODE = setOf('perl ruby awk gawk mawk')
/** The files that keep nothing. */
const NOWHERE = setOf('/dev/null /dev/stdout /dev/stderr /dev/tty')
/** What may stand before the name of a variable, like # of ${#X} and = of zsh. */
const BEFORE_NAME = lettersOf('#!=^~')
/** What names the words that a function, or the line itself, got. */
const GIVEN = lettersOf('123456789@*')
/** What stands before the command that runs, and changes nothing of it. */
const AS_IT_IS = setOf('command builtin')
/** The variables that the shell sets itself to words of the line: its last one, all of it, or what its functions say. */
const OF_LINE = setOf(`_ BASH_COMMAND BASH_EXECUTION_STRING ZSH_EXECUTION_STRING functions dis_functions history
  historywords jobtexts`)

interface Named {
  /** The variables that a text names, like X of $X and ${X:-y}. */
  names: string[]
  /** Those to which it gives a value there, like X of ${X:=y}. */
  set: string[]
  /** It names words that a function got, like $1 and "$@". */
  given: boolean
}

function namedIn(text: string): Named {
  const found: Named = { names: [], set: [], given: false }
  for (let at = text.indexOf('$'); at >= 0; at = text.indexOf('$', at + 1)) {
    const isInBraces = text[at + 1] === '{'
    let from = at + (isInBraces ? 2 : 1)
    // The flags of zsh, like ${(z)X}.
    if (isInBraces && text[from] === '(') from = text.indexOf(')', from) + 1 || text.length
    // The last of them, which ${!#} is.
    if (isInBraces && text.startsWith('!#', from)) found.given = true
    from = endOf(text, BEFORE_NAME, from)
    if (GIVEN.has(text[from] ?? '')) found.given = true
    const end = endOf(text, NAME, from)
    if (end === from) continue
    const name = text.slice(from, end)
    found.names.push(name)
    if (name === 'argv') found.given = true
    if (isInBraces && ['=', ':=', '::='].some((sign) => text.startsWith(sign, end))) found.set.push(name)
  }
  return found
}

const printsInside = (text: string): boolean => ['$(', '`', '<(', '=('].some((sign) => text.includes(sign))
const isPrinted = (word: string): boolean => word.includes('$') || word.includes('`')
/** Nothing of a value says what it is, but with a / it is a path, and so no function. */
const isPrintedAlone = (value: string): boolean => isPrinted(value) && !value.includes('/')
/** The first word of a command that runs. */
const firstOf = (call: Call): string =>
  ownWords(call).find((word) => !ASSIGNMENT.test(word) && !AS_IT_IS.has(word)) ?? ''
const isForAll = (file: string): boolean => !NOWHERE.has(file)

/** What a program does by its words, like commit of git -C shop commit: '' behind an option that may change that. */
function verbOf(words: readonly string[]): string {
  for (let n = 1; n < words.length; n++) {
    const word = words[n] ?? ''
    if (!word.startsWith('-')) return word
    if (WITH_FOLDER.has(word)) n++
    else if (!PLAIN_OPTIONS.has(word)) return ''
  }
  return ''
}

/** Whether a program surely leaves none of its words where another one of the line may find them. */
function keepsNone(call: Call, program: string): boolean {
  if (KEEPS_NONE.has(program) || onlyShows(call)) return true
  if (isRunner(program)) return !WITH_CODE.has(program)
  const words = ownWords(call)
  const at = words.indexOf(program)
  return at >= 0 && KEEPS_NONE_OF[program]?.has(verbOf(words.slice(at))) === true
}

function note<T>(all: Map<string, T[]>, name: string, one: T): void {
  const its = all.get(name)
  if (its) its.push(one)
  else all.set(name, [one])
}

/** What gives a call something: `names` are those of variables, and `functions` those in which it stands. */
interface Before {
  calls: Call[]
  names: string[]
  functions: string[]
  /** It names the words that these got. */
  takesGiven: boolean
  /** The functions that it runs, which print or set something. */
  runs: string[]
}

/** A line with what is asked of its calls again and again. */
class Line {
  readonly #calls: readonly Call[]
  readonly #programs: ReadonlyMap<Call, string>
  readonly #elements: ReadonlyMap<Call, readonly Call[]>
  /** The names of the function in which a call stands, the innermost one: none where nobody knows them. */
  readonly #standsIn = new Map<Call, ReadonlySet<string>>()
  readonly #bodies = new Map<string, Call[]>()
  readonly #callers = new Map<string, Call[]>()
  readonly #setters = new Map<string, Call[]>()
  /** Calls whose program is a variable that may have the name of any function. */
  readonly #anyCallers: readonly Call[]
  /** The calls that stand in $( … ) right behind each other, by the place of each. */
  readonly #inside: (Call[] | undefined)[] = []
  readonly #place = new Map<Call, number>()

  constructor(calls: readonly Call[], text: string, program: (call: Call) => string) {
    this.#calls = calls
    this.#programs = new Map(calls.map((call) => [call, program(call)]))
    this.#elements = elementsIn(calls)
    const own = functionsIn(calls)
    for (const { name, body } of [...own.values()].toSorted((a, b) => a.body.length - b.body.length))
      for (const call of body) if (!this.#standsIn.has(call)) this.#stands(call, new Set([name]))
    // Of one that begins like `function go {` the reader of sh says no name: those of all such stand for it.
    const isOfOther = (call: Call) =>
      !this.#standsIn.has(call) && around(call.part).some(({ runs }) => runs === 'later')
    const others = calls.filter(isOfOther)
    const names = others.length > 0 ? namesOfFunctions(text) : new Set<string>()
    for (const call of others) this.#stands(call, names)
    for (const [at, call] of calls.entries()) {
      this.#place.set(call, at)
      const before = this.#inside[at - 1]
      if (call.inside) this.#inside[at] = before ?? []
      this.#inside[at]?.push(call)
      if (!own.has(call)) this.#notes(call)
    }
    this.#anyCallers = this.#bodies.size === 0 ? [] : calls.filter((call) => this.#mayBeFunction(firstOf(call)))
  }

  #stands(call: Call, names: ReadonlySet<string>): void {
    this.#standsIn.set(call, names)
    for (const name of names) note(this.#bodies, name, call)
  }

  #notes(call: Call): void {
    for (const word of new Set(call.words)) {
      if (this.#bodies.has(word)) note(this.#callers, word, call)
      const { set } = namedIn(word)
      const name = ASSIGNMENT.exec(word)?.[1]
      if (name !== undefined) set.push(name)
      // Like X of read X, for X in … and printf -v X.
      else if (word !== '' && endOf(word, NAME) === word.length) set.push(word)
      for (const each of set) note(this.#setters, each, call)
    }
  }

  /** Whether a program that a variable names may be a function of the line, by each value that the line gives that. */
  #mayBeFunction(program: string): boolean {
    if (!isPrinted(program) || program.includes('/')) return false
    return namedIn(program).names.some((name) =>
      (this.#setters.get(name) ?? []).some((call) => {
        const values = call.words.flatMap((word) => {
          const [, set, value = ''] = ASSIGNMENT.exec(word) ?? []
          return set === name ? [value] : []
        })
        return values.length === 0 || values.some((value) => this.#bodies.has(value) || isPrintedAlone(value))
      }),
    )
  }

  #is = (call: Call, programs: ReadonlySet<string>): boolean => programs.has(this.#programs.get(call) ?? '')

  /** Nobody can tell where a text of the line goes. */
  isOpen = (unread: readonly Call[]): boolean =>
    unread.some((call) => this.#is(call, IN_SHELL)) ||
    this.#calls.some(
      (call) => this.#is(call, TURNS) || (firstOf(call) === 'exec' && call.outputs?.some(isForAll) === true),
    )

  /** What may give something to all that the line runs. */
  forAll(call: Call): boolean {
    const program = this.#programs.get(call) ?? ''
    if (FOR_ALL.has(program) || call.outputs?.some(isForAll)) return true
    // Like declare -x, which exports it.
    if (SETS.has(program)) return call.words.some((word) => word.startsWith('-') && word.includes('x'))
    return program !== '' && !this.#bodies.has(program) && !keepsNone(call, program)
  }

  /** What only gives variables a value: a program may see those that were exported before. */
  onlySets = (call: Call): boolean => this.#programs.get(call) === '' || this.#is(call, SETS)

  /** Whether each variable is exported from then on, as after set -a. */
  exportsAll = (call: Call): boolean => {
    const program = this.#programs.get(call)
    if (program !== 'set' && program !== 'setopt') return false
    return call.words.some(
      (word) =>
        word.toLowerCase().replaceAll('_', '') === 'allexport' ||
        (program === 'set' && word.startsWith('-') && word.includes('a')),
    )
  }

  /** What gives a call something itself, and the names by which more does. `null` where nobody can tell. */
  before(call: Call): Before | null {
    const program = this.#programs.get(call) ?? ''
    const texts = [...call.words, call.stdin]
    const named = texts.map(namedIn)
    const functions = this.#standsIn.get(call)
    const hasProducer = call.producer !== undefined || call.fromGroup !== undefined
    if ((call.piped && !hasProducer) || functions?.size === 0) return null
    // A $1 in '…' is none of the shell, like that of awk, but where the shell reads the text once more.
    const isOfShell = (text: string) => call.literal?.get(text) !== true || FOR_ALL.has(program)
    if (named.some(({ names }, n) => names.some((name) => OF_LINE.has(name)) && isOfShell(texts[n] ?? ''))) return null
    // for X without its in goes over the words that the function got, and getopts reads them.
    const takesGiven =
      named.some(({ given }, n) => given && isOfShell(texts[n] ?? '')) ||
      (['for', 'select'].includes(call.words[0] ?? '') && call.words[2] !== 'in') ||
      program === 'getopts'
    return {
      names: [
        ...named.flatMap(({ names }) => names),
        ...(program === 'export' || SETS.has(program) ? ownWords(call).slice(1) : []),
      ],
      functions: [...(functions ?? [])],
      takesGiven,
      runs: call.words.filter((word) => this.#bodies.has(word)),
      calls: [
        ...(call.producer ? [call.producer] : []),
        ...(call.fromGroup ?? []),
        ...(call.group ?? []),
        ...(this.#elements.get(call) ?? []),
        ...(call.since ? this.#calls.slice(this.#place.get(call.since), this.#place.get(call)) : []),
        ...this.printsFor(call),
      ],
    }
  }

  settersOf = (name: string): readonly Call[] => this.#setters.get(name) ?? []
  bodyOf = (name: string): readonly Call[] => this.#bodies.get(name) ?? []
  callersOf = (name: string): readonly Call[] => [...(this.#callers.get(name) ?? []), ...this.#anyCallers]

  /** The calls of a function, and of those in which these stand, that give it an input or a variable of their own. */
  aboveOf(name: string): readonly Call[] {
    const found: Call[] = []
    const names = new Set([name])
    for (const one of names)
      for (const call of this.callersOf(one)) {
        const gives = call.piped || call.stdin !== '' || call.inputs || ASSIGNMENT.test(call.words[0] ?? '')
        if (gives) found.push(call)
        for (const each of this.#standsIn.get(call) ?? []) names.add(each)
      }
    return found
  }

  /** What stands in the $( … ) of a call: the reader of sh gives it right before the call, or after it for a << text. */
  printsFor(call: Call): Call[] {
    if (![...call.words, call.stdin].some(printsInside)) return []
    const at = this.#place.get(call) ?? 0
    return [...(this.#inside[at - 1] ?? []), ...(this.#inside[at] ?? []), ...(this.#inside[at + 1] ?? [])]
  }

  elementsOf = (call: Call): readonly Call[] => this.#elements.get(call) ?? []

  /** These calls with the functions that they run, and not what comes to them, like the $1 of a function. */
  withBodies(calls: Iterable<Call>): ReadonlySet<Call> {
    const found = new Set(calls)
    const known = new Set<string>()
    for (const call of found)
      for (const word of call.words) {
        const body = known.has(word) ? undefined : this.#bodies.get(word)
        known.add(word)
        for (const one of body ?? []) found.add(one)
      }
    return found
  }
}

export interface Given {
  /** The calls whose words it may get, its own among them. */
  calls: ReadonlySet<Call>
  /** The variables whose values it may get. */
  names: ReadonlySet<string>
}

/**
 * `unread`: the calls that Vecdo cannot read. `calls`: all of the line, in their order. `program`: the name of what a call
 * runs, '' where it only gives variables a value. `null` where it may get anything of the line.
 */
export function givenTo(
  unread: readonly Call[],
  calls: readonly Call[],
  text: string,
  program: (call: Call) => string,
): Given | null {
  const line = new Line(calls, text, program)
  if (line.isOpen(unread)) return null
  const given = new Set<Call>()
  const names = new Set<string>()
  const open: Call[] = []
  const add = (more: Iterable<Call>) => {
    for (const call of more)
      if (!given.has(call)) {
        given.add(call)
        open.push(call)
      }
  }
  add(unread)
  add(calls.filter((call) => line.forAll(call)))
  const sets = calls.filter(line.onlySets).flatMap((call) => [call, ...line.elementsOf(call)])
  if (calls.some(line.exportsAll)) add(sets)
  /** What was looked up by a name, once. */
  const known = new Set<string>()
  const addBy = (
    kind: 'words' | 'above' | 'body' | 'sets',
    its: readonly string[],
    of: (name: string) => Iterable<Call>,
  ) => {
    for (const name of its) {
      const key = `${kind} ${name}`
      if (known.has(key)) continue
      known.add(key)
      add(of(name))
    }
  }
  for (let call = open.pop(); call; call = open.pop()) {
    const before = line.before(call)
    if (before === null) return null
    for (const name of before.names) names.add(name)
    add(before.calls)
    addBy('sets', before.names, line.settersOf)
    addBy('body', before.runs, line.bodyOf)
    if (before.takesGiven) addBy('words', before.functions, line.callersOf)
    addBy('above', before.functions, (name) => line.aboveOf(name))
  }
  // A variable may be one that was exported before: so its value counts, and what says that in $( … ).
  for (const call of line.withBodies(sets.flatMap((one) => [one, ...line.printsFor(one)]))) given.add(call)
  return { calls: given, names }
}
