import { basename, dirname } from 'node:path'
import { isNumber, isWritten, split } from './line-forms.ts'
import { CODE, isRunner } from './line-names.ts'
import { around, callsOf, functionsIn, getsToRun } from './line-runs.ts'
import { startedBy, startedIn } from './line-starts.ts'
import { type Call, programOf } from './shell.ts'

// What a command of this computer gets to run by its words, for line-brought.ts: files, code, or what comes in. And the
// functions of a line, which give what they get to their own commands.

/** Programs of which the policy follows what they start, and whose other files are only looked at. */
export const FOLLOWED = split('git gh pnpm npm yarn corepack turbo vitest jest playwright biome eslint prettier tsc')
/** Those of the programs that run a file by its name which never run what comes in. */
const NEVER_INPUT = split('. source eval uv npx bunx pnpx poetry pipx')
/** Those with a word of their own in front of that name, like run in `deno run a.ts`. */
const WITH_COMMAND = split('deno bun uv npx bunx pnpx poetry pipx')
/** Behind these words of find stands a command for each file that it finds. */
const STARTS = split('-exec -execdir -ok -okdir')
/** What a command runs by its words. */
export interface Runs {
  /** The files, or values in the place of one. */
  files: readonly string[]
  /** Code that stands there. */
  code: readonly string[]
  /** It runs what comes in. */
  input: boolean
  /** The words that this code or this input gets, as $1, $2 and so on. */
  given: readonly string[]
}

export const NOTHING: Runs = { files: [], code: [], input: false, given: [] }

export function runsOf(words: readonly string[]): Runs {
  const [program = '', ...args] = words
  // What it starts is followed by its own name, like jest in `npx jest src/auth`.
  if (WITH_COMMAND.has(programOf(program)) && FOLLOWED.has(args.find((word) => !word.startsWith('-')) ?? ''))
    return NOTHING
  if (program === 'trap') return trappedBy(args)
  if (!isRunner(program)) {
    if (!isByPlace(program)) return NOTHING
    if (!hasValue(basename(program))) return { ...NOTHING, files: [program] }
    // One that a value names may be a shell: then its words say what runs, too.
    const { files, ...more } = ofRunner('', args)
    return { ...more, files: [program, ...files] }
  }
  return ofRunner(programOf(program), args)
}

/** The code that a shell runs at a signal or at its end. Without a signal, or with a - in its place, it runs none. */
function trappedBy(args: readonly string[]): Runs {
  const [code = '', ...signals] = args[0] === '--' ? args.slice(1) : args
  return signals.length === 0 || code.startsWith('-') ? NOTHING : { ...NOTHING, code: [code] }
}

/** What a program that runs a file by its name gets to run. */
function ofRunner(name: string, args: readonly string[]): Runs {
  const gets = getsToRun(name, args)
  if (gets === 'nothing') return NOTHING
  if (gets && 'input' in gets) return { ...NOTHING, input: true, given: args.filter((word) => !word.startsWith('-')) }
  if (gets && 'file' in gets) return { ...NOTHING, files: [gets.file] }
  // What stands behind the code are its own words, the first of them as $0.
  if (gets) return { ...NOTHING, code: [gets.code], given: args.slice(args.indexOf(gets.code) + 2) }
  if (name === 'eval') return { ...NOTHING, code: [args.join(' ')] }
  const at = args.findIndex((word) => takesCode(name, word))
  const code = args.flatMap((word, n) => (takesCode(name, word) ? [args[n + 1] ?? ''] : []))
  if (at >= 0) return { ...NOTHING, code, given: args.slice(at + 3) }
  const others = args.flatMap((word, at) => (word.startsWith('-') ? [] : [at]))
  const [first = -1] = others
  if (first < 0 || args[0] === '-') return { ...NOTHING, input: !NEVER_INPUT.has(name) }
  // An option may name a file too, like --import ./a.mjs, and the word after one may be its value.
  const isValue = first > 0 && args[first - 1]?.includes('=') === false
  const last = others[(WITH_COMMAND.has(name) ? 1 : 0) + (isValue ? 1 : 0)] ?? args.length
  return { ...NOTHING, files: args.slice(0, last + 1) }
}

/** Those that read letters together as one option each, and the letters that may stand in front of e, as in -0pe. */
const OF_LETTERS = split('perl ruby')
const BEFORE_CODE = '0123456789lnpaws'

/** Whether the code of a program stands behind one of its words. */
const takesCode = (name: string, word: string): boolean =>
  CODE.has(word) ||
  (OF_LETTERS.has(name) &&
    word.startsWith('-') &&
    ['e', 'E'].includes(word.at(-1) ?? '') &&
    [...word.slice(1, -1)].every((letter) => BEFORE_CODE.includes(letter)))

/** Whether a program is named by where it lies, by a value or by a pattern. */
const isByPlace = (program: string): boolean =>
  ['/', '*', '?'].some((sign) => program.includes(sign)) || hasValue(program)
const hasValue = (word: string): boolean => word.includes('$') || word.includes('`')

/** What find starts for each file that it finds. */
export function foundBy(words: readonly string[]): (readonly string[])[] {
  if (programOf(words[0] ?? '') !== 'find') return []
  return words.flatMap((word, at) => {
    if (!STARTS.has(word)) return []
    const end = words.findIndex((each, n) => n > at && (each === ';' || each === '+'))
    return [startedBy(words.slice(at + 1, end < 0 ? undefined : end)).words]
  })
}

/** What Perl starts by its own words, as in perl -e 'alarm 60; exec @ARGV' sh a.sh, which gives a command some time. */
export function startedByPerl(words: readonly string[]): readonly string[] {
  const at = programOf(words[0] ?? '') === 'perl' ? words.findIndex((word) => word.includes('exec')) : -1
  const rest = at < 0 ? [] : words.slice(at + 1)
  return startedBy(
    rest.slice(
      Math.max(
        0,
        rest.findIndex((word) => !isNumber(word)),
      ),
    ),
  ).words
}

/** Programs that start a script of the project or another program by its name, and the words of theirs before that. */
const BY_NAME = split('npm pnpm yarn corepack')
const OWN_WORDS = split('npm pnpm yarn exec x dlx run run-script workspace workspaces foreach')
/** Others that do, of which it is not told here behind which words the name stands. */
const BY_ANY_WORD =
  split(`turbo nx lerna make gmake just task rake bundle composer mise asdf nvm fnm conda mamba micromamba
  uvx dotenv dotenvx concurrently npm-run-all run-s run-p nodemon watchexec entr hyperfine parallel foreman overmind go
  cargo dotnet`)

/** The words of a program that name what it starts, where that is a value, like X in `pnpm exec "$X"`. */
export function namedByValue(name: string, args: readonly string[]): readonly string[] {
  const isValue = (word: string) => word.startsWith('$')
  if (BY_ANY_WORD.has(name)) return args.filter(isValue)
  if (!BY_NAME.has(name)) return []
  const at = args.findIndex((word) => !isValue(word) && !word.startsWith('-') && !OWN_WORDS.has(word))
  return args.slice(0, at < 0 ? undefined : at).filter(isValue)
}

/** Programs that run what stands in the folder in which they work, like a script of its package.json or its Makefile. */
const BY_FOLDER = split('npm pnpm yarn bun npx pnpx bunx make gmake just rake task vitest jest playwright')
export const isByFolder = (name: string): boolean => BY_FOLDER.has(name)
/** The same of the words of a command: node does so with one of its options. */
export const runsByFolder = (words: readonly string[]): boolean =>
  isByFolder(programOf(words[0] ?? '')) || toldBy(words) !== null
/** Options of these behind which another folder stands. */
const INTO = split('-C --dir --prefix --cwd --directory')
/** How pnpm is told to do something in each package, but by -r. */
const IN_EACH = split('recursive multi m')
/** Words of package managers behind which something else stands than the name of a script. */
const WITH_VALUE = split('--filter -F --filter-prod --workspace -w workspace --config --loglevel --reporter')

/** Whether a word may name one of them, wherever that stands in it. */
export const speaksOfFolder = (word: string): boolean => [...BY_FOLDER].some((name) => word.includes(name))

/** The folders of programs, so that no other path is one which ends with the name of such a one. */
const OF_PROGRAMS = split('bin .bin')

/**
 * The commands among the words of another program that run what stands in a folder, as in `doppler run -- npm run go`, or
 * in one of them, as in `concurrently "npm run a" "npm run b"`, which is a line of a shell then.
 */
export function byFolderIn(args: readonly string[]): (readonly string[])[] {
  const isOne = (word: string) =>
    isByFolder(programOf(word)) && (!word.includes('/') || OF_PROGRAMS.has(basename(dirname(word))))
  const at = args.findIndex(isOne)
  const hasOne = (line: string) => callsOf(line)?.some((call) => runsByFolder(startedIn(call).words)) === true
  const lines = args.filter((word) => word.includes(' ') && speaksOfFolder(word))
  return [...(at < 0 ? [] : [args.slice(at)]), ...lines.filter(hasOne).map((line) => ['sh', '-c', line])]
}

/** The folders into which such a program goes by its own options. */
export const foldersBy = (args: readonly string[]): readonly string[] =>
  args.flatMap((word, at) => {
    const [option = '', ...value] = word.split('=')
    if (INTO.has(args[at - 1] ?? '')) return [word]
    return value.length > 0 && INTO.has(option) ? [value.join('=')] : []
  })

/**
 * The words by which a package manager is told what to run and where, without those that only a script gets, like the
 * last one of `pnpm run go "$FILE"`. `null` for every other, and where it starts another program: that comes by itself.
 */
export function toldBy(words: readonly string[]): readonly string[] | null {
  const [program = '', first = '', ...rest] = words
  const name = programOf(program)
  // Node runs a script of the package.json by itself, too.
  if (name === 'node' && first === '--run') return ['npm', 'run', ...rest.slice(0, 1)]
  const args = name === 'pnpm' && IN_EACH.has(first) ? ['-r', ...rest] : words.slice(1)
  if (!MANAGERS.has(name) || executedBy(words).length > 0) return null
  const takesNext = (word = '') => (WITH_VALUE.has(word) || INTO.has(word)) && !(name === 'pnpm' && word === '-w')
  const isOther = (word: string, at: number) => !word.startsWith('-') && !takesNext(args[at - 1])
  const at = args.findIndex((word, n) => isOther(word, n) && !OWN_WORDS.has(word))
  return [program, ...args.filter((word, n) => at < 0 || n <= at || isWritten(word) || !isOther(word, n))]
}

/** Package managers, the words behind which they start another program, and those of which they do so by themselves. */
const MANAGERS = split('npm pnpm yarn bun')
const EXECUTES = split('exec x dlx')
const EXECUTE = split('npx pnpx bunx')
/** Options of these behind which a line of a shell stands. */
const AS_LINE = split('-c --call --shell-mode')
const CALL = '--call='

/** What a package manager starts so, as a command of its own, as in `pnpm exec sh go.txt`. Nothing for every other. */
export function executedBy([program = '', ...args]: readonly string[]): readonly string[] {
  const name = programOf(program)
  if (name === 'corepack') return isByFolder(programOf(args[0] ?? '')) ? args : []
  const at = MANAGERS.has(name) ? args.findIndex((word) => EXECUTES.has(word)) : -1
  if (at < 0 && !EXECUTE.has(name)) return []
  const rest = args.slice(at + 1)
  const line = rest.findIndex((word) => AS_LINE.has(word))
  const code =
    line < 0 ? rest.find((word) => word.startsWith(CALL))?.slice(CALL.length) : rest.slice(line + 1).join(' ')
  if (code !== undefined) return ['sh', '-c', code]
  const first = rest.includes('--') ? rest.indexOf('--') + 1 : rest.findIndex((word) => !word.startsWith('-'))
  const own = first < 0 ? [] : rest.slice(first)
  return own[0]?.includes(' ') ? ['sh', '-c', own.join(' ')] : own
}

/**
 * Programs that start several scripts of a package.json by what they alone read: by patterns, like "build:*", or by the
 * settings of a workspace, which say what runs before each.
 */
const BY_LIST = split('npm-run-all npm-run-all2 run-s run-p run-z wireit lage rush turbo nx lerna')
/** What stands before the name of such a script in the words of others. */
const OF_LIST = ['npm:', 'pnpm:', 'yarn:', 'bun:']

/** Whether a command starts scripts of a package.json in such a way, also like `yarn turbo run go`. */
export const namedByList = (words: readonly string[]): boolean =>
  words.slice(0, 4).some((word) => BY_LIST.has(programOf(word))) ||
  words.some((word) => OF_LIST.some((sign) => word.startsWith(sign)))

/**
 * A function that a text defines itself. `names`: its name, or where they begin like `function go {`, of which the reader
 * of sh says no name, those of all such, whose commands stand together then. None where nobody can tell it.
 */
export interface Body {
  names: ReadonlySet<string>
  body: readonly Call[]
}

export class Functions {
  readonly #all: readonly Body[]
  readonly #others: Body
  readonly #heads: ReadonlySet<Call>

  constructor(calls: readonly Call[], text: string) {
    const own = functionsIn(calls)
    this.#heads = new Set(own.keys())
    // The innermost first.
    this.#all = [...own.values()]
      .toSorted((a, b) => a.body.length - b.body.length)
      .map(({ name, body }) => ({ names: new Set([name]), body }))
    const known = new Set(this.#all.flatMap(({ body }) => body))
    const isLater = (call: Call) => around(call.part).some(({ runs }) => runs === 'later')
    const body = calls.filter((call) => !known.has(call) && isLater(call))
    this.#others = { names: body.length > 0 ? namesOfFunctions(text) : new Set(), body }
  }

  bodyOf = (name: string): readonly Call[] | undefined => this.#all.find(({ names }) => names.has(name))?.body

  /** Whether one of them is called so. */
  has = (name: string): boolean => this.bodyOf(name) !== undefined || this.#others.names.has(name)

  /** Whether what looks like a command is the name before a function, like go in `go() { … }`, which calls nothing. */
  isHead = (call: Call): boolean => this.#heads.has(call)

  /** The function in which a command stands. */
  around = (call: Call): Body | null => [...this.#all, this.#others].find(({ body }) => body.includes(call)) ?? null
}

/** What stands behind the word function in a text, up to the signs with which such a function begins. */
export function namesOfFunctions(text: string): Set<string> {
  const words = [...' \t\r;']
    .reduce((all, sign) => all.split(sign).join('\n'), text)
    .split('\n')
    .filter(Boolean)
  const names = words.filter((_, at) => words[at - 1]?.endsWith('function'))
  return new Set(names.map((name) => [...'({'].reduce((left, sign) => left.split(sign)[0] ?? '', name)).filter(Boolean))
}
