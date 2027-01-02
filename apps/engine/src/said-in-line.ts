import { BLANKS, DIGITS, DOTTED, endOf, hasOne, isOf, lettersOf, NAME, partsWith, setOf, wordsIn } from './letters.ts'
import { around, callsOf, elementsIn, functionsIn } from './line-runs.ts'
import type { Part } from './parts.ts'
import { AS_TEXT, type Call, ownWords, SPLITS } from './shell.ts'
import { numberedIn, takesOut } from './shell-values.ts'
import { assignmentOf, cutBy, namedByOptions, PASSED, variableAt } from './shell-words.ts'

// Whether whoever reads a line of sh sees in it all that one of its words may be: each value that the variables of that
// word get, and nothing that only the computer knows, like a variable that the line does not set, what stands in a file or
// what a program finds. In `ROOT=$PWD/web; rm -rf "$ROOT/dist"` all of it stands there. Of `rm -rf "$(cat where)"`, and of
// `rm -rf "$ROOT/dist"` alone, nobody can tell anything by reading.
//
// That says nothing of what the word is. What Vecdo works out itself it does in policy.ts, more strictly, and goes by that.
// This is for what it cannot work out: only where all of it stands in the line, those who read it may say what it takes
// away (line-fates.ts). So whatever this does not know counts as not said.

/** What everybody knows who reads a line: the home folder, where it runs, and where temporary files go. */
const BY_ITSELF = setOf('HOME PWD TMPDIR')
/** What the shell gives a value itself, by other commands than those that name it. */
const BY_SHELL = setOf(
  `_ OLDPWD REPLY reply MAPFILE OPTARG OPTIND BASH_REMATCH match MATCH COPROC PIPESTATUS pipestatus status DIRSTACK
  dirstack argv ARGC`,
)
/** What is a number whatever it is, where the line gives it nothing else. */
const NUMBERS = setOf('RANDOM SECONDS LINENO EPOCHSECONDS UID EUID PPID')
/** Programs that print what their own words say, or something of the moment in which they run. */
const SAYS = setOf('pwd cd dirname basename echo printf mktemp date true id uname whoami seq')
/** What git says of the folder where it stands, and of nothing that another one of the project has. */
const OF_GIT = setOf('--show-toplevel --short --abbrev-ref --verify --quiet -q HEAD')
/** What runs a text, or a file, in the shell itself: after that a variable may be anything. */
const IN_SHELL = setOf('eval source . alias autoload zmodload enable')
/** What gives variables a value by its words, and the letters of its options that change nothing of that. */
const SETS = setOf('export local readonly declare typeset integer float')
const PLAIN_SETS = lettersOf('agirxluAF')
/** Those after which a name without a value has the one of before. */
const KEEPS = setOf('export readonly')
/** What gives them one that stands nowhere in the line, and what may do that with one of its options. */
const READS = setOf(
  `read mapfile readarray getopts select vared zparseopts unset getln zformat zstyle strftime sysread coproc`,
)
const MAY_READ = setOf('printf print wait')
/** The options of these with a value that is no name, like the text of read -p, and one that runs a text, as of mapfile -C. */
const WITH_VALUE: ReadonlyMap<string, string> = new Map(
  Object.entries({ read: 'pdtnNuik', mapfile: 'dnOsuc', readarray: 'dnOsuc', vared: 'pr' }),
)
const RUNS_TEXT = setOf('mapfile readarray')
const GOES = setOf('cd pushd chdir')
/** What gives a function other words than those with which it was called. */
const GIVES_WORDS = setOf('set shift')
/** What the shell does itself, so that a variable which stands for a program may be one of these. */
const OF_SHELL = [IN_SHELL, SETS, READS, MAY_READ, PASSED, GOES, GIVES_WORDS, setOf('trap hash unalias popd let')]
const isOfShellItself = (word: string): boolean => OF_SHELL.some((those) => those.has(word))
/** What names the words that a function, or the line itself, got, and what is a number whatever it is. */
const GIVEN = lettersOf('123456789@*')
const IS_NUMBER = lettersOf('#?$!')
const EXPANDS = lettersOf('$`')
/** What a text has that may be commands, and what the name of a function may have. */
const OF_CODE = lettersOf([...BLANKS, ';|&()<>'].join(''))
const OF_FUNCTION = lettersOf([...DOTTED, ':'].join(''))
/** So many values of a name are looked at for one that comes before a word, and so deep one value is followed. */
const MOST_FIRST = 50
const DEEP = 20
/** So many beginnings of one word are told. */
const MOST_BEGINNINGS = 200

/** A word with the call in which it stands: each `$( … )` in it is a number. */
interface Use {
  word: string
  call: Call
  /** Which call of the line that is. */
  at: number
}

/** What a path may begin with. `isBare`: a variable at its very beginning has no value there. */
export interface Beginning {
  path: string
  isBare: boolean
}

function note<T>(all: Map<string, T[]>, key: string, one: T): void {
  const its = all.get(key)
  if (its) its.push(one)
  else all.set(key, [one])
}

/** Whether each $ and ` of a word is text, like in '$x' and \$x. `Call.literal` says that of "$HOME" as well. */
const isText = (word: string, { marked }: Call): boolean =>
  marked
    ?.get(word)
    ?.split(AS_TEXT)
    .every((part, n) => !hasOne(n > 0 ? part.slice(1) : part, EXPANDS)) === true

const programAt = (words: readonly string[]): number =>
  words.findIndex((word) => assignmentOf(word) === null && !PASSED.has(word))

/** Whether a command may give a variable a value that does not stand in its words as one. */
function givesUnseen(words: readonly string[]): boolean {
  const first = programAt(words)
  const program = words[first] ?? ''
  const { next, joined } = namedByOptions(program, words.slice(first + 1))
  return next.length + joined.length > 0 || [IN_SHELL, READS, SETS].some((those) => those.has(program))
}

export class SaidIn {
  /** Every word as the policy has it, wherever it stands. */
  readonly #uses = new Map<string, Use[]>()
  /** The values that the line gives each name, in their order. */
  readonly #given = new Map<string, Use[]>()
  /** The names that get something which nobody sees in the line. */
  readonly #hidden = new Set<string>()
  /** The function in which a call stands, the innermost one, and the names of all of them. */
  readonly #standsIn = new Map<Call, string>()
  readonly #functions = new Set<string>()
  /** The words of each call by its program, which is '' where a variable names it. */
  readonly #byProgram = new Map<string, Use[][]>()
  /** What a text in the line names, like f of trap 'f x' EXIT: that may be a function, and nobody knows what it gets. */
  readonly #inTexts = new Set<string>()
  readonly #inside: (number: number) => readonly Call[] = () => []
  readonly #places = new Map<Call, number>()
  // Each once, because a long line may use one many times.
  readonly #knownWords = new Map<string, boolean>()
  readonly #knownNames = new Map<string, boolean>()
  readonly #knownGiven = new Map<string, boolean>()
  readonly #knownBeginnings = new Map<string, Beginning[] | null>()
  readonly #outer: SaidIn | null
  readonly #text: string
  #isOpen = false

  /** `outer`: the line in whose shell this text runs, like one of `trap`, whose variables are its own too. */
  constructor(text: string, outer: SaidIn | null = null) {
    this.#text = text
    this.#outer = outer
    const own = callsOf(text)
    const read = own && numberedIn(text)
    if (!own || !read || own.length !== read.calls.length) {
      this.#isOpen = true
      return
    }
    const { calls, inside } = read
    this.#inside = inside
    const functions = functionsIn(calls)
    for (const { name, body } of [...functions.values()].toSorted((a, b) => a.body.length - b.body.length)) {
      this.#functions.add(name)
      for (const call of body) if (!this.#standsIn.has(call)) this.#standsIn.set(call, name)
    }
    const elements = elementsIn(calls)
    for (const [at, call] of calls.entries()) {
      this.#places.set(call, at)
      // Its name before the ( ) is no call of it.
      if (functions.has(call)) continue
      const words = ownWords(own[at] ?? call)
      const uses = call.words.map((word) => ({ word, call, at }))
      // The files of < and > stand behind them.
      for (const [n, word] of words.entries()) {
        const use = uses[n]
        if (use) note(this.#uses, word, use)
      }
      this.#notes(uses, elements.get(call) ?? [], at)
    }
    // A function that is not found as one, like that of `function f {`, may be called with anything.
    if (calls.some((call) => !this.#standsIn.has(call) && around(call.part).some(({ runs }) => runs === 'later')))
      this.#isOpen = true
    for (const uses of this.#byProgram.get('') ?? []) if (this.#mayBeOfShell(uses)) this.#isOpen = true
  }

  /** That a name gets what nobody sees in the line. Where the line does not say which one, like read "$1", it may be any. */
  #hides(word: string): void {
    if (hasOne(word, EXPANDS)) this.#isOpen = true
    else this.#hidden.add(word.slice(0, endOf(word, NAME)))
  }

  /** What a call gives to variables and to functions. */
  #notes(uses: readonly Use[], elements: readonly Call[], at: number): void {
    const words = uses.map(({ word }) => word)
    const first = programAt(words)
    const program = first < 0 ? '' : (words[first] ?? '')
    const rest = uses.slice(first < 0 ? uses.length : first + 1)
    if (IN_SHELL.has(program)) this.#isOpen = true
    for (const { word } of uses) {
      // Like X of ${X:=y}, which gets that only where it has no value.
      for (let sign = word.indexOf('${'); sign >= 0; sign = word.indexOf('${', sign + 2)) {
        const end = endOf(word, NAME, sign + 2)
        if (word[end] === '=' || word.startsWith(':=', end) || word.startsWith('::=', end))
          this.#hidden.add(word.slice(sign + 2, end))
        // The name that another one has, like that of ${(P)N::=x} in zsh.
        if (word[end] === '(' && word.includes('=', end)) this.#isOpen = true
      }
      if (hasOne(word, OF_CODE)) for (const name of partsWith(word, OF_FUNCTION)) this.#inTexts.add(name)
    }
    // Each with the word that names it, which is the first one.
    if (first >= 0) note(this.#byProgram, program.includes('$') ? '' : program, uses.slice(first))
    for (const { word } of rest) this.#inTexts.add(word)

    const isOdd = rest.some(({ word }) => word[0] === '-' && !isOf(word.slice(1), PLAIN_SETS))
    const { next, joined } = namedByOptions(program, words.slice(first + 1))
    for (const name of [...next, ...joined]) this.#hides(name)
    if (program === 'for') {
      const name = words[first + 1] ?? ''
      const list = rest.slice(2)
      // zsh gives the words of its list to several names in their turn, like for a b in … there.
      if (words[first + 2] !== 'in' && rest.length > 1) for (const { word } of rest) this.#hides(word)
      // Without its in it goes over the words that the function got.
      else
        for (const use of list.length > 0 ? list : rest.slice(0, 1).map((use) => ({ ...use, word: '$@' })))
          note(this.#given, name, use)
    } else if (program === 'select') this.#hides(words[first + 1] ?? '')
    else if (program === 'unset' && rest.every(({ word }, n) => isOf(word, NAME) || (n === 0 && word === '-v')))
      // After that it has no value.
      for (const use of rest) note(this.#given, use.word, { ...use, word: '' })
    else if (READS.has(program)) this.#notesRead(program, rest)
    else if (program === 'trap') this.#notesTrap(rest)
    else if (first < 0 || SETS.has(program))
      // Those in front of a command count for that alone, and its own words have the value of before.
      for (const use of first < 0 ? uses : rest) {
        const set = assignmentOf(use.word)
        if (isOdd) {
          // Also the one that it is another name of, like D of declare -n E=D.
          this.#hides(set?.name ?? use.word)
          if (set) this.#hides(set.value)
        } else if (set) note(this.#given, set.name, { ...use, word: set.value })
        else if (isOf(use.word, NAME)) {
          if (!KEEPS.has(program)) note(this.#given, use.word, { ...use, word: '' })
        } else if (use.word[0] !== '-') this.#hides(use.word)
      }
    const list = assignmentOf(words.at(-1) ?? '')
    if (list)
      for (const call of elements) for (const word of call.words) note(this.#given, list.name, { word, call, at })
  }

  /** What reads gives the names among its words what comes in, whichever of them that is. */
  #notesRead(program: string, rest: readonly Use[]): void {
    const withValue = WITH_VALUE.get(program) ?? ''
    let isValue = false
    for (const { word } of rest) {
      const isOption = word[0] === '-' && word.length > 1
      if (isOption && RUNS_TEXT.has(program) && word.includes('C')) this.#isOpen = true
      if (!isOption && !(isValue && hasOne(word, EXPANDS))) this.#hides(word)
      isValue = isOption && withValue.includes(word.at(-1) ?? '')
    }
  }

  /** A text of trap runs whenever it is its time, in the shell of the line, so what it sets may be so anywhere there. */
  #notesTrap(rest: readonly Use[]): void {
    for (const { word } of rest) {
      const calls = callsOf(word)
      if (!calls || calls.some(({ words }) => givesUnseen(words))) this.#isOpen = true
      for (const { words } of calls ?? [])
        for (const one of words) {
          const set = assignmentOf(one)
          if (set) this.#hidden.add(set.name)
        }
    }
  }

  /**
   * Whether a program that a variable names may be something of the shell itself, like read or eval, which gives other
   * variables a value: not by a path, nor where the line itself says the name of a program.
   */
  #mayBeOfShell([program]: readonly Use[]): boolean {
    const word = program?.word ?? ''
    if (word.includes('/')) return false
    const one = variableAt(word, 0)
    if (!one || one.end !== word.length || (one.rest !== '' && !one.rest.startsWith('['))) return true
    const isPlain = ({ word: value }: Use) =>
      value.includes('/') || (!value.includes('$') && !value.includes('`') && !wordsIn(value).some(isOfShellItself))
    return this.#hidden.has(one.name) || GIVEN.has(one.name[0] ?? '') || !this.#given.get(one.name)?.every(isPlain)
  }

  /** Whether all that a word may be stands in the line, by the word as the shell has it after its quotes. */
  says(word: string): boolean {
    if (this.isOpen()) return false
    let isSaid = this.#knownWords.get(word)
    if (isSaid === undefined) {
      isSaid = this.#uses.get(word)?.every((use) => this.#isSaid(use, 0)) === true
      this.#knownWords.set(word, isSaid)
    }
    return isSaid
  }

  /** The words by which it goes to other folders, where all that they may be stands there. `null`: that does not. */
  goesTo(): string[] | null {
    if (this.isOpen()) return null
    const moves = new Set(
      [...GOES].flatMap((program) => this.#byProgram.get(program) ?? []).flatMap((uses) => uses.slice(1)),
    )
    if (![...moves].every((use) => this.#isSaid(use, 0))) return null
    return [...this.#uses].flatMap(([word, uses]) => (uses.some((use) => moves.has(use)) ? [word] : []))
  }

  /** Whether a word that has no value is none at all, as it stands outside quotes, like $X of cd $X, which goes home then. */
  mayBeNone(word: string): boolean {
    const marks = this.#uses.get(word)?.map(({ call }) => call.marked?.get(word))
    return marks?.every((its) => typeof its === 'string' && !its.includes(SPLITS)) !== true
  }

  /** Nobody can tell anything of it, like after `eval`. */
  isOpen = (): boolean => this.#isOpen || this.#outer?.isOpen() === true

  #isSaid(use: Use, deep: number): boolean {
    const { word, call } = use
    if (isText(word, call)) return true
    if (deep > DEEP || word.includes('`')) return false
    for (let at = word.indexOf('$'); at >= 0; at = word.indexOf('$', at + 1))
      if (!this.#isSaidAt(at, use, deep)) return false
    return true
  }

  /** What begins with the $ at a place of a word. What stands in its braces besides is looked at by its own $. */
  #isSaidAt(at: number, use: Use, deep: number): boolean {
    const { word } = use
    if (word[at + 1] === '(') {
      // What comes out of a sum is a number.
      if (word[at + 2] === '(') return true
      const end = endOf(word, DIGITS, at + 2)
      return end > at + 2 && word[end] === ')' && this.#tells(Number(word.slice(at + 2, end)), deep)
    }
    const isInBraces = word[at + 1] === '{'
    let from = at + (isInBraces ? 2 : 1)
    // How long it is, like ${#X}, and not how many words there are, which $# is.
    if (isInBraces && word[from] === '#' && word[from + 1] !== '}') from++
    const first = word[from] ?? ''
    if (GIVEN.has(first)) return this.#isGivenSaid(use, deep)
    const end = endOf(word, NAME, from)
    // bash runs what stands in the value of ${X@P}.
    if (end > from && first !== '0')
      return !(isInBraces && word[end] === '@') && this.#isNameSaid(word.slice(from, end), use, deep)
    // A name that another variable has, like ${!X}, nobody sees, nor what else the shells know in braces.
    return first !== '0' && (!isInBraces || word[from + 1] === '}') && (!isInBraces || IS_NUMBER.has(first))
  }

  /** Whether a name has its value from the line wherever a word uses it. */
  #isSet(name: string, use: Use): boolean {
    const given = this.#given.get(name)?.slice(0, MOST_FIRST) ?? []
    return given.some((one) => one.at < use.at && isSureFor(one.call, use.call))
  }

  #isNameSaid(name: string, use: Use, deep: number): boolean {
    if (this.#hidden.has(name) || BY_SHELL.has(name)) return false
    const given = this.#given.get(name) ?? []
    if (given.length === 0 && NUMBERS.has(name)) return true
    // What it was before the line set it nobody sees there, but of these.
    if (!BY_ITSELF.has(name) && !this.#isSet(name, use))
      return given.length === 0 && this.#outer?.saysName(name, this.#text, deep + 1) === true
    const known = this.#knownNames.get(name)
    if (known !== undefined) return known
    // One that needs itself, like A=$A/x, had a value before, and the line does not say which.
    this.#knownNames.set(name, false)
    const isSaid = given.every((one) => this.#isSaid(one, deep + 1))
    this.#knownNames.set(name, isSaid)
    return isSaid
  }

  /** The same of a variable that a text of this line uses, like one of trap: wherever that text stands. */
  saysName(name: string, text: string, deep: number): boolean {
    const uses = this.#uses.get(text)
    return !this.#isOpen && uses !== undefined && uses.every((use) => this.#isNameSaid(name, use, deep))
  }

  /** The words that the function got in which a call stands. Those that the line itself got nobody sees in it. */
  #isGivenSaid({ call }: Use, deep: number): boolean {
    const name = this.#standsIn.get(call)
    if (name === undefined) return false
    const known = this.#knownGiven.get(name)
    if (known !== undefined) return known
    this.#knownGiven.set(name, false)
    const callers = [name, ...GIVES_WORDS, ''].flatMap((program) => this.#byProgram.get(program) ?? [])
    const isSaid =
      !this.#inTexts.has(name) && callers.every((uses) => uses.slice(1).every((use) => this.#isSaid(use, deep + 1)))
    this.#knownGiven.set(name, isSaid)
    return isSaid
  }

  /** Whether all that the commands of a `$( … )` print stands in the line. */
  #tells(number: number, deep: number): boolean {
    const calls = this.#inside(number)
    // Where it says itself in which folders programs are, one of these may be another one.
    const isOther = ['PATH', 'path'].some((name) => this.#given.has(name) || this.#hidden.has(name))
    return (
      calls.length > 0 &&
      !isOther &&
      calls.every((call, n) => {
        const { words, inputs, stdin } = call
        const [program = '', ...args] = words
        const isPlain =
          SAYS.has(program) || (program === 'git' && isOfOwn(args)) || (n > 0 && call.piped && takesOut(words))
        const at = this.#places.get(call) ?? 0
        return (
          isPlain &&
          !this.#functions.has(program) &&
          !inputs &&
          stdin === '' &&
          words.every((word) => this.#isSaid({ word, call, at }, deep + 1))
        )
      })
    )
  }

  /**
   * What a path that the line says may begin with: its first variable with each value that the line gives it, and with
   * nothing where it may have none. What else stands in it is x, or nothing too. By that Vecdo itself sees of some that
   * they are in a place of the user, whoever reads the line. `known`: what a name is that everybody knows (`BY_ITSELF`).
   * `null`: these are too many.
   */
  beginnings(word: string, known: (name: string) => string): Beginning[] | null {
    const key = [...[...BY_ITSELF].map(known), word].join('\0')
    let its = this.#knownBeginnings.get(key)
    if (its === undefined) {
      its = this.#findBeginnings(word, known)
      this.#knownBeginnings.set(key, its)
    }
    return its
  }

  #findBeginnings(word: string, known: (name: string) => string): Beginning[] | null {
    const found = new Map<string, Beginning>()
    for (const use of this.#uses.get(word) ?? []) {
      const those = this.#beginnings(use, known, 0)
      if (!those) return null
      for (const one of those) found.set(`${one.isBare} ${one.path}`, one)
      if (found.size > MOST_BEGINNINGS) return null
    }
    return [...found.values()]
  }

  #beginnings(use: Use, known: (name: string) => string, deep: number): Beginning[] | null {
    const { word, call } = use
    if (!word.includes('$') || isText(word, call)) return [{ path: word, isBare: false }]
    if (deep > DEEP) return null
    let all: Beginning[] = [{ path: '', isBare: false }]
    let from = 0
    for (let sign = word.indexOf('$'); sign >= 0; sign = word.indexOf('$', from)) {
      const before = word.slice(from, sign)
      const end = closeOf(word, sign)
      const values = this.#valuesAt(word.slice(sign, end), use, known, deep)
      if (sign === 0 && !values) return null
      const isSome = values?.every(({ path }) => path !== '') === true
      all =
        sign === 0
          ? (values ?? []).map(({ path, isBare }) => ({ path, isBare: isBare || path === '' }))
          : all.map(({ path, isBare }) => ({ path: `${path}${before}${isSome ? 'x' : ''}`, isBare }))
      from = end
    }
    return all.map(({ path, isBare }) => ({ path: path + word.slice(from), isBare }))
  }

  /** The values of what begins with a $: `null` where nobody can tell how its braces change them. */
  #valuesAt(part: string, use: Use, known: (name: string) => string, deep: number): Beginning[] | null {
    if (isSum(part)) return [{ path: '1', isBare: false }]
    const one = variableAt(part, 0)
    if (!one && part.startsWith('${')) return null
    if (part.startsWith('$(')) return this.#printed(Number(part.slice(2, -1)), known, deep)
    const { name, rest } = one ?? { name: part.slice(1), rest: '' }
    const given = this.#givenTo(name, use)
    if (!given) return [NOTHING]
    const outer = this.#outer
    if (given.length === 0 && outer?.hasGiven(name)) return rest === '' ? outer.#valuesAt(part, use, known, deep) : null
    if (given.length === 0 && NUMBERS.has(name)) return [{ path: '1', isBare: false }]
    const values: Beginning[] = BY_ITSELF.has(name) ? [{ path: known(name), isBare: false }] : []
    const other = otherwiseIn(rest)
    for (const each of other === null ? given : [...given, { ...use, word: other }]) {
      const its = this.#beginnings(each, known, deep + 1)
      if (!its || values.length + its.length > MOST_BEGINNINGS) return null
      values.push(...its)
    }
    // Of a list it is any of its words.
    if (rest === '' || rest.startsWith('[') || other !== null) return values.length > 0 ? values : [NOTHING]
    const cut = values.map(({ path, isBare }) => ({ path: cutBy(path, rest), isBare }))
    return cut.every((each): each is Beginning => each.path !== null) ? [...cut, NOTHING] : null
  }

  /** What a command prints as a folder, where its words say it: that it runs in, or the one around another. Else nothing. */
  #printed(number: number, known: (name: string) => string, deep: number): Beginning[] | null {
    const calls = this.#inside(number)
    const [call] = calls
    if (!call) return [NOTHING]
    const [program = '', ...args] = call.words
    const [word = '', ...more] = args.filter((each) => each[0] !== '-')
    const its = () => this.#beginnings({ word, call, at: this.#places.get(call) ?? 0 }, known, deep + 1)
    if (calls.length === 1 && program === 'dirname' && more.length === 0)
      return its()?.map(({ path, isBare }) => ({ path: cutBy(path, '%/*') ?? '', isBare })) ?? null
    // Like $(cd "$X/.." && pwd), which goes there first.
    if (calls.length === 2 && program === 'cd' && more.length === 0 && calls[1]?.words[0] === 'pwd') return its()
    const isHere = program === 'pwd' || (program === 'git' && args.at(-1) === '--show-toplevel')
    return calls.length === 1 && isHere ? [{ path: known('PWD'), isBare: false }, NOTHING] : [NOTHING]
  }

  hasGiven = (name: string): boolean => this.#given.has(name)

  /** The values that the line gives a name, or its function the words with which it was called. `null`: none is known. */
  #givenTo(name: string, { call }: Use): readonly Use[] | null {
    if (!GIVEN.has(name[0] ?? '')) return this.#given.get(name) ?? []
    const its = this.#standsIn.get(call)
    if (its === undefined) return null
    const callers = this.#byProgram.get(its) ?? []
    const others = [...GIVES_WORDS].flatMap((program) => this.#byProgram.get(program) ?? [])
    const n = isOf(name, DIGITS) && others.length === 0 ? Number(name) : null
    const nothing: Use = { word: '', call, at: 0 }
    if (n !== null) return callers.map((uses) => uses[n] ?? nothing)
    return [nothing, ...[...callers, ...others].flatMap((uses) => uses.slice(1))]
  }
}

const NOTHING: Beginning = { path: '', isBare: true }

/** Where what begins with the $ at a place ends. */
function closeOf(word: string, sign: number): number {
  const open = word[sign + 1] ?? ''
  const close = open === '{' ? '}' : open === '(' ? ')' : ''
  if (close === '') return Math.max(sign + 2, endOf(word, NAME, sign + 1))
  let deep = 0
  for (let at = sign + 1; at < word.length; at++) {
    if (word[at] === open) deep++
    else if (word[at] === close && --deep === 0) return at + 1
  }
  return word.length
}

/** $((1+2)), and what is a number too, like $$, $# and ${#X}. */
const isSum = (part: string): boolean =>
  part.startsWith('$((') || part.startsWith('${#') || (part.length === 2 && '#?$'.includes(part[1] ?? ''))

/** What a variable is where it has no value, like /tmp of ${X:-/tmp}: `null` where its braces say nothing of that. */
function otherwiseIn(rest: string): string | null {
  const from = rest[0] === ':' ? 1 : 0
  return rest[from] === '-' || rest[from] === '+' ? rest.slice(from + 1) : null
}

/** Whether git is asked only for something of the folder where it stands. */
function isOfOwn(args: readonly string[]): boolean {
  const [what = '', ...rest] = args[0] === '-C' ? args.slice(2) : args
  if (what === 'branch') return rest.join(' ') === '--show-current'
  return what === 'rev-parse' && rest.every((word) => OF_GIT.has(word))
}

/** Whether what gives a value ran for sure wherever what uses it does: both stand in one part of the line, or it always runs. */
function isSureFor(gives: Call, uses: Call): boolean {
  const its = new Set<Part>(around(uses.part))
  return around(gives.part).every((part) => part.runs === 'surely' || its.has(part))
}
