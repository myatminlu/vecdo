import { basename } from 'node:path'
import { isNumber, split } from './line-forms.ts'
import { CODE, isRunner } from './line-names.ts'
import { around, functionsIn, getsToRun } from './line-runs.ts'
import { startedBy } from './line-starts.ts'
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
  if (!isRunner(program)) {
    if (!isByPlace(program)) return NOTHING
    if (!hasValue(basename(program))) return { ...NOTHING, files: [program] }
    // One that a value names may be a shell: then its words say what runs, too.
    const { files, ...more } = ofRunner('', args)
    return { ...more, files: [program, ...files] }
  }
  return ofRunner(programOf(program), args)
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

/** A function that the line defines itself. `name`: `null` where it begins like `function go {`, which nobody tells. */
export interface Body {
  name: string | null
  body: readonly Call[]
}

export class Functions {
  readonly #all: readonly Body[]
  readonly #nameless: Body

  constructor(calls: readonly Call[]) {
    // The innermost first.
    this.#all = [...functionsIn(calls).values()].toSorted((a, b) => a.body.length - b.body.length)
    const known = new Set(this.#all.flatMap(({ body }) => body))
    const isLater = (call: Call) => around(call.part).some(({ runs }) => runs === 'later')
    this.#nameless = { name: null, body: calls.filter((call) => !known.has(call) && isLater(call)) }
  }

  bodyOf = (name: string): readonly Call[] | undefined => this.#all.find((each) => each.name === name)?.body

  /** The function in which a command stands. */
  around = (call: Call): Body | null => [...this.#all, this.#nameless].find(({ body }) => body.includes(call)) ?? null
}
