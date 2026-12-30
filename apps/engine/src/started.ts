import { folded, setOf } from './letters.ts'
import { runnerCommand, runs } from './policy.ts'
import {
  type Call,
  callsIn,
  cmdLine,
  type Dialect,
  ownWords,
  powerShellRuns,
  programOf,
  SHELLS,
  shellRuns,
} from './shell.ts'
import { assignmentOf, hasGap } from './shell-words.ts'
import { slashed } from './windows-paths.ts'

// All programs that a line starts, each with its own words, however they stand in it: behind sudo or env -S, as what npx,
// sh -c, eval or dotenv -- runs, and one of these in the other. Who asks what a line does compares the program and its words
// with what is known, one by one, and never looks for them in the letters of the line. What this does not follow is in what
// it finds as well, as that: who asks has to tell it, because a program that nobody saw is the one that matters.

/** A program with its words. */
export interface Started {
  /** By its name, without its folder. Empty for a call that only sets variables, or whose program another line names. */
  program: string
  path: string
  args: readonly string[]
  /** The variables that the line sets for it. */
  env: Readonly<Record<string, string>>
  /** What stands before it, like sudo -u deploy, or all of its call where another line names the program. */
  before: readonly string[]
  /** It runs in another program than the line itself, so a folder and a variable of its own end with it. */
  isApart?: true
  /** It runs on another computer or in a container, where the paths are others. */
  isElsewhere?: true
  /** Its words stand among those of a program of which nobody here knows whether it starts them. */
  isMaybe?: true
}

/** What nobody here can read, or no more of. */
export interface Unread extends Pick<Started, 'isApart' | 'isElsewhere' | 'isMaybe'> {
  unread: string
}

export type Found = Started | Unread
export const isUnread = (one: Found): one is Unread => 'unread' in one

/** So many lines in one another somebody still oversees. */
const MOST_LINES = 3

/** Programs that take their words as a text, of which nothing runs. */
const TEXTS = setOf('echo printf print test [ [[ grep egrep fgrep rg ag write-host write-output say gh glab')
/** Commands of git that run what they get. */
const RUNS_OF_GIT = setOf('bisect foreach rebase filter-branch')
/** Programs that run what they get somewhere else, and those that run a package, behind these words of theirs. */
const ELSEWHERE = setOf('ssh mosh docker podman nerdctl kubectl oc')
const PACKAGES = setOf('npm pnpm yarn bun corepack')
const RUNS_PACKAGE = setOf('exec x dlx')
const POWERSHELL = setOf('powershell pwsh')
const EVAL_OF_POWERSHELL = setOf('invoke-expression iex')
const RUNNERS = setOf('env sudo xargs eval npx bunx pnpx npm pnpm yarn bun corepack cmd powershell pwsh')

type How = Pick<Started, 'isApart' | 'isElsewhere' | 'isMaybe'>

/** Programs of whose options who asks knows each value, so that such a word is read there. */
const KNOWS_OPTIONS = setOf('ssh scp sftp rsync mosh ssh-copy-id')
/** The words of a program without the values that stand behind its options. */
const withoutValues = (args: readonly string[]): string[] =>
  args.filter((_, n) => !args[n - 1]?.startsWith('-') || args[n - 1] === '--')

/** Reads what one line starts. `isKnown`: a program about which who asks wants to know, also where another one may start it. */
class Reader {
  readonly #isKnown: (program: string) => boolean

  constructor(isKnown: (program: string) => boolean) {
    this.#isKnown = (program) => isKnown(program) || SHELLS.has(program) || RUNNERS.has(program)
  }

  line(text: string, dialect: Dialect, depth: number, how: How): Found[] {
    if (text.trim() === '') return []
    if (depth > MOST_LINES) return [{ unread: text, ...how }]
    try {
      return callsIn(slashed(text), dialect).flatMap((call) => this.call(call, dialect, depth, how))
    } catch {
      return [{ unread: text, ...how }]
    }
  }

  call(call: Call, dialect: Dialect, depth: number, how: How): Found[] {
    const words = dialect === 'sh' ? call.words : call.words.map((word) => word.replaceAll('\\', '/'))
    return this.words(words, call, dialect, depth, how)
  }

  words(words: readonly string[], input: Call | null, dialect: Dialect, depth: number, how: How): Found[] {
    const { path, args, env, inner } = runs(words)
    const program = programOf(path)
    const itself: Started = {
      ...{ program, path, args, env, ...how },
      before: inner !== null ? words : words.slice(0, Math.max(0, words.length - args.length - 1)),
    }
    return [itself, ...this.#behind(itself, inner, input, dialect, depth + 1)]
  }

  /** What a program starts in its turn. */
  #behind(
    { program, args, before: _, path: __, env: ___, ...how }: Started,
    inner: string | null,
    input: Call | null,
    dialect: Dialect,
    depth: number,
  ): Found[] {
    const apart: How = { ...how, isApart: true }
    if (inner !== null) return this.line(inner, 'sh', depth, apart)
    if (program === '') return []
    // Both run it in the shell itself, so what it sets stays.
    if (program === 'eval') return this.line(args.join(' '), dialect, depth, how)
    const name = folded(program)
    if (EVAL_OF_POWERSHELL.has(name)) return this.line(args.join(' '), 'powershell', depth, how)
    const incoming = (as: Dialect): Found[] => {
      if (input?.stdin) return this.line(input.stdin, as, depth, apart)
      return input?.piped ? [{ unread: 'what another command gives it to run', ...apart, isMaybe: true }] : []
    }
    if (SHELLS.has(name)) {
      const takes = shellRuns(args)
      if (takes === 'input') return incoming('sh')
      // What stands in a file of its own is read where that is (`ranIn`).
      return typeof takes === 'object' && 'line' in takes ? this.line(takes.line, 'sh', depth, apart) : []
    }
    if (POWERSHELL.has(name)) {
      const { line, file } = powerShellRuns(args)
      if (file !== undefined) return []
      return line === undefined || line.trim() === '-'
        ? incoming('powershell')
        : this.line(line, 'powershell', depth, apart)
    }
    if (name === 'cmd') {
      const line = cmdLine(args)
      return line === null ? incoming('cmd') : this.line(line, 'cmd', depth, apart)
    }
    const commands = runnerCommand(program, [...args])?.commands
    if (commands) return commands.flatMap((words) => this.words(words, input, 'sh', depth, apart))
    if (TEXTS.has(name) || (name === 'git' && !args.some((word) => RUNS_OF_GIT.has(word)))) return []
    if (PACKAGES.has(name) && args.some((word) => RUNS_PACKAGE.has(word))) return this.#among(args, depth, apart)
    const words = KNOWS_OPTIONS.has(name) ? withoutValues(args) : args
    return this.#among(words, depth, { ...apart, isMaybe: true, ...(ELSEWHERE.has(name) && { isElsewhere: true }) })
  }

  /** The programs that stand among the words of another one, which may start them, each with the words after it. */
  #among(args: readonly string[], depth: number, how: How): Found[] {
    const found: Found[] = []
    for (const [n, word] of args.entries()) {
      if (hasGap(word)) found.push(...this.#asLine(word, depth, how))
      else if (n + 1 < args.length && (assignmentOf(word) || this.#isKnown(folded(programOf(word))))) {
        if (depth > MOST_LINES) return [...found, { unread: args.slice(n).join(' '), ...how }]
        return [...found, ...this.words(args.slice(n), null, 'sh', depth, how)]
      }
    }
    return found
  }

  /** What a word starts that is a line of its own, where one of its commands is a known program. Any other text is only that. */
  #asLine(text: string, depth: number, how: How): Found[] {
    const found = this.line(text, 'sh', depth, how)
    return found.some((one) => isUnread(one) || this.#isKnown(folded(one.program))) ? found : []
  }
}

/** All that a line starts, in the order in which it stands there. */
export const startedIn = (text: string, dialect: Dialect, isKnown: (program: string) => boolean): Found[] =>
  new Reader(isKnown).line(text, dialect, 0, {})

/** The same of one command of it, by its own words: first the program itself, and then what that starts. */
export const startedBy = (
  words: readonly string[],
  call: Call | null,
  isKnown: (program: string) => boolean,
  depth = 0,
): Found[] => new Reader(isKnown).words(words, call, 'sh', depth, {})

/** Whether something in a line is still open where it ends, like a quote, so that nobody can tell what belongs to it. */
export function isLeftOpen(text: string): boolean {
  const mark = 'vecdo-reads-to-here'
  try {
    const last = callsIn(`${text}\n: ${mark}`).at(-1)
    return !last || ownWords(last).join(' ') !== `: ${mark}`
  } catch {
    return true
  }
}
