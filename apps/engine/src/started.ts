import { wordsShown } from './databases.ts'
import { commandsInCode, SAME } from './full-permission-lines.ts'
import { folded, isOf, lettersOf, nextOf, setOf, wordsIn } from './letters.ts'
import { MAX_LINE, runnerCommand, runs } from './policy.ts'
import { type Call, callsIn, cmdLine, type Dialect, ownWords, powerShellRuns, SHELLS, shellRuns } from './shell.ts'
import { assignmentOf, hasGap, optionOf, plainProgramOf } from './shell-words.ts'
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
  /** Code of another language, whose commands are read besides, so that it says no place by itself. */
  isCode?: true
}

export type Found = Started | Unread
export const isUnread = (one: Found): one is Unread => 'unread' in one

/**
 * So many lines in one another somebody still oversees. All that stand in one command may have as many letters together as
 * the longest line that Vecdo reads: so one of them is always read, and what comes after that is told as not read.
 */
const MOST_LINES = 3
const MOST_READ = MAX_LINE
/** A line or a command that is no longer than this is kept while the text around it is read, where many are the same. */
const SHORT = 500
const MOST_KEPT = 5_000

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

/** Runners of packages, with words of theirs that say nothing of what they run, and their options with a line for a shell. */
const PACKAGE_RUNNERS = setOf('npx bunx pnpx npm pnpm yarn bun corepack')
const QUIET = setOf('exec x dlx -- -y --yes --no --no-install -q --quiet -s --silent -v --version -h --help')
const WITH_LINE = setOf('c call shell-mode')

/** Names of packages and images under which people start a program that is called otherwise, besides those of `SAME`. */
const CALLED = new Map([
  ['eas-cli', 'eas'],
  ['now', 'vercel'],
  ['awscli', 'aws'],
  ['aws-cli', 'aws'],
])
const BEHIND_NAME = lettersOf('@:')
const ENDS_OF_CODE = ['.js', '.cjs', '.mjs']

/** The one name of a program, however it is called: by its path, its package or its image, with a version or without. */
export function itsName(word: string): string {
  const given = folded(plainProgramOf(word))
  // As deno has the packages of npm.
  const name = given.startsWith('npm:') ? given.slice(4) : given
  const plain = name.includes('@') || name.includes(':') ? name.slice(0, nextOf(name, BEHIND_NAME, 1)) : name
  const end = plain.includes('.') ? ENDS_OF_CODE.find((one) => plain.endsWith(one)) : undefined
  const own = end === undefined ? plain : plain.slice(0, -end.length)
  return SAME.get(own) ?? CALLED.get(own) ?? own
}

/** So many commands behind one another, each with what the one before it prints, somebody still oversees. */
const MOST_PIPES = 10
/** And so many commands of a group somebody reads. */
const MOST_SHOWN = 20
const OF_ECHO = lettersOf('neE')
const SCRIPTS = setOf('sh bash zsh ksh cmd bat ps1')

const givers = ({ piped, producer, fromGroup }: Call): Call[] =>
  piped ? (fromGroup ?? (producer ? [producer] : [])) : []

/** What came into a command, because in a group many of them may read the same. */
const known = new WeakMap<Call, string | null>()

/** What comes into a command, as far as the line itself says it: a text after <<, or what echo or cat hands on to it. */
function printedTo(call: Call, most = MOST_PIPES): string | null {
  if (call.stdin !== '') return call.stdin
  const before = known.get(call)
  if (before !== undefined) return before
  const from = most > 0 ? givers(call) : []
  const texts = from.map((one) => printedBy(one, most - 1))
  const text = texts.length > 0 && texts.every((text) => text !== null) ? texts.join('\n') : null
  known.set(call, text)
  return text
}

/** The one command that a text is, `null` where it is none or more than that. */
function onlyCallOf(text: string): Call | null {
  try {
    const [call, ...others] = callsIn(text)
    return call && others.length === 0 ? call : null
  } catch {
    return null
  }
}

function printedBy(call: Call, most = MOST_PIPES): string | null {
  const { path, args, inner } = runs(ownWords(call))
  const program = plainProgramOf(path)
  // The same behind another program, like in npx echo … or dotenv -- echo ….
  const [behind] = inner === null ? (runnerCommand(program, [...args])?.commands ?? []) : [onlyCallOf(inner)?.words]
  if (behind && most > 0) return printedBy({ ...call, words: behind, inputs: [], outputs: [] }, most - 1)
  if (program === 'tee' || (program === 'cat' && args.every((word) => word.startsWith('-'))))
    return printedTo(call, most)
  // Some shells make lines of \n here, and others do not.
  const withLines = (text: string) => text.replaceAll('\\n', '\n').replaceAll('\\t', '\t')
  if (program === 'printf') {
    const [form = '', ...rest] = args[0] === '--' ? args.slice(1) : args
    if (rest.length > 0) return form === '%s' || form === '%s\\n' ? rest.join('\n') : null
    return withLines(form)
  }
  if (program !== 'echo' && program !== 'print') return null
  const start = args.findIndex((word) => word[0] !== '-' || !isOf(word.slice(1), OF_ECHO))
  return start < 0 ? null : withLines(args.slice(start).join(' '))
}

/** A command as somebody reads it, with all that comes into it in the line. */
export function shownWith(call: Call, words: readonly string[] = ownWords(call), most = MOST_PIPES): string {
  const own = wordsShown(words)
  const { stdin } = call
  if (stdin !== '')
    return `${own} <<< ${stdin.includes('\n') ? `'${stdin.replaceAll("'", `'\\''`)}'` : wordsShown([stdin])}`
  const all = most > 0 ? givers(call) : []
  const from = all.slice(0, MOST_SHOWN).map((one) => shownWith(one, undefined, most - 1))
  if (all.length > MOST_SHOWN) from.push('…')
  if (from.length === 0) return own
  return `${from.length > 1 ? `{ ${from.join('; ')}; }` : from[0]} | ${own}`
}

/** Programs that run the lines or the code which they get. */
const TAKES_LINES = setOf('at batch parallel ssh docker podman nerdctl kubectl')
const TAKES_CODE = setOf('node deno bun python python3 ruby perl php osascript')

/** The words that xargs makes of what comes in: quotes hold some of them together there too. */
const wordsFrom = (text: string): string[] => onlyCallOf(`: ${text}`)?.words.slice(1) ?? wordsIn(text)

type How = Pick<Started, 'isApart' | 'isElsewhere' | 'isMaybe'>

/** Programs of whose options who asks knows each value, so that such a word is read there. */
const KNOWS_OPTIONS = setOf('ssh scp sftp rsync mosh ssh-copy-id')
/** The words of a program without the values that stand behind its options. */
const withoutValues = (args: readonly string[]): string[] =>
  args.filter((_, n) => !args[n - 1]?.startsWith('-') || args[n - 1] === '--')

/** Whether a command says all that it does by its words: nothing comes into it, and what it prints is of nobody else. */
export const isAlone = ({ stdin, piped, inside, inputs, outputs }: Call): boolean =>
  stdin === '' && !piped && !inside && !inputs && !outputs

/** Reads what one line starts. `isKnown`: a program about which who asks wants to know, also where another one may start it. */
export class Reader {
  readonly #isKnown: (program: string) => boolean
  #left = MOST_READ
  /** What short lines and commands start, by their words. Who gets it makes a list of its own to add something. */
  readonly #kept = new Map<string, readonly Found[]>()

  constructor(isKnown: (program: string) => boolean) {
    this.#isKnown = (name) => isKnown(name) || SHELLS.has(name) || RUNNERS.has(name) || TAKES_CODE.has(name)
  }

  /** The next command of a text begins, and what stands in it has room of its own. */
  begin(): void {
    this.#left = MOST_READ
  }

  /** `what`: a line, or the words of a command, which may be one word that looks like a line. */
  #once(
    what: string | readonly string[],
    dialect: Dialect,
    depth: number,
    how: How,
    read: () => readonly Found[],
  ): readonly Found[] {
    if (what.length > SHORT) return read()
    const key = JSON.stringify([what, dialect, depth, how.isApart, how.isElsewhere, how.isMaybe])
    const known = this.#kept.get(key)
    if (known) return known
    const found = read()
    // Without room for all of it, it is not all that it starts.
    if (this.#left >= 0 && this.#kept.size < MOST_KEPT) this.#kept.set(key, found)
    return found
  }

  /** `input`: what comes into the line from around it, which its commands read. `calls`: these, where they are read already. */
  line(
    text: string,
    dialect: Dialect,
    depth: number,
    how: How,
    input: Call | null = null,
    calls?: readonly Call[],
  ): readonly Found[] {
    if (text.trim() === '') return []
    const read = (): readonly Found[] => {
      if (depth > 0) this.#left -= text.length
      if (depth > MOST_LINES || this.#left < 0) return [{ unread: text, ...how }]
      try {
        const all = calls ?? callsIn(slashed(text), dialect)
        return all.flatMap((call) => this.call(call, dialect, depth, how, input))
      } catch {
        return [{ unread: text, ...how }]
      }
    }
    return input === null && depth > 0 ? this.#once(text, dialect, depth, how, read) : read()
  }

  call(call: Call, dialect: Dialect, depth: number, how: How, input: Call | null = null): readonly Found[] {
    const read = () => this.#call(call, dialect, depth, how, input)
    return input === null && isAlone(call) ? this.#once(call.words, dialect, depth, how, read) : read()
  }

  #call(call: Call, dialect: Dialect, depth: number, how: How, input: Call | null): Found[] {
    const all = dialect === 'sh' ? call.words : call.words.map((word) => word.replaceAll('\\', '/'))
    const own = ownWords(call).length
    const files = all.slice(own)
    const from = call.stdin !== '' || call.piped ? call : (input ?? call)
    return [
      ...this.words(all.slice(0, own), from, dialect, depth, how),
      // The files of its < and > are no words of the program, but places like those of cat.
      ...(files.length > 0 ? [{ program: 'cat', path: '', args: files, env: {}, before: [], ...how }] : []),
      ...this.printed(call, depth, how),
    ]
  }

  /** What a command prints into a script, or in the place of $( … ), which may run it. */
  printed(call: Call, depth: number, how: How): readonly Found[] {
    const { inside, outputs = [], words } = call
    const files = plainProgramOf(words[0] ?? '') === 'tee' ? words.slice(1) : outputs
    const isScript = (file: string) => {
      const name = file.slice(file.lastIndexOf('/') + 1)
      return !name.includes('.') || SCRIPTS.has(folded(name.slice(name.lastIndexOf('.') + 1)))
    }
    const isWritten = files.some(isScript)
    // What stands after << goes there, whatever program writes it.
    const text = inside || isWritten ? (printedBy(call) ?? (isWritten && call.stdin !== '' ? call.stdin : null)) : null
    return text === null ? [] : this.#asLine(text, depth + 1, { ...how, isApart: true, isMaybe: true })
  }

  /** `ran`: what `runs` says of these words, where somebody asked it already. */
  words(
    words: readonly string[],
    input: Call | null,
    dialect: Dialect,
    depth: number,
    how: How,
    ran?: ReturnType<typeof runs>,
  ): Found[] {
    if (depth > MOST_LINES + 1) return [{ unread: words.join(' '), ...how }]
    const { path, args, env, inner } = ran ?? runs(words)
    // What somebody asks about is told by its one name, and all else as it is written.
    const name = itsName(path)
    const itself: Started = {
      ...{ program: this.#isKnown(name) ? name : plainProgramOf(path), path, args, env, ...how },
      before: path === '' ? words : words.slice(0, Math.max(0, words.length - args.length - 1)),
    }
    const found = [itself, ...this.#behind(itself, inner, input, dialect, depth + 1)]
    // What xargs adds to its words, where the line says that too.
    const fed = input && itself.before.some((word) => plainProgramOf(word) === 'xargs') ? printedTo(input) : null
    if (fed === null) return found
    const at = itself.before.findIndex((word) => word.startsWith('-I'))
    const mark = itself.before[at]?.slice(2) || (at < 0 ? undefined : itself.before[at + 1]) || '{}'
    const puts = args.reduce((count, word) => count + word.split(mark).length - 1, 0)
    const apart: How = { ...how, isApart: true }
    // Put there again and again, a short text makes a line that has no end.
    if (puts * fed.length > this.#left) return [...found, { unread: wordsShown(words), ...apart }]
    const given = puts > 0 ? args.map((word) => word.replaceAll(mark, fed)) : [...args, ...wordsFrom(fed)]
    return [...found, ...this.#handedOn(path === '' ? given : [path, ...given], null, depth + 1, apart)]
  }

  /** The same of words that another program hands on, which count as the line that they would be. */
  #handedOn(words: readonly string[], input: Call | null, depth: number, how: How): Found[] {
    this.#left -= words.reduce((count, word) => count + word.length + 1, 0)
    return this.#left < 0 ? [{ unread: words.join(' '), ...how }] : this.words(words, input, 'sh', depth, how)
  }

  /** What a call runs that names no program of its own, by the line that the policy found in it and by its own words. */
  #inside({ before, env }: Started, inner: string | null, input: Call | null, depth: number, how: How): Found[] {
    const found: Found[] = inner === null ? [] : [...this.line(inner, 'sh', depth, how, input)]
    // A value may be a command that a later one runs by its name.
    for (const value of Object.values(env))
      if (hasGap(value)) found.push(...this.#asLine(value, depth, { ...how, isMaybe: true }))
    const at = before.findIndex((word) => PACKAGE_RUNNERS.has(itsName(word)))
    const rest = at < 0 ? [] : before.slice(at + 1)
    // Behind -c npm takes one word, and pnpm all of them, and another program may have an option that is called so.
    const isWithLine = rest.some((word) => word.includes('\n') || WITH_LINE.has(optionOf(word)?.name ?? ''))
    if (rest.length === 0 || (inner !== null && !isWithLine)) return found
    found.push(...this.#among(rest, input, depth, how))
    const isRead = found.length > 0 || rest.some((word) => hasGap(optionOf(word)?.value ?? ''))
    return isRead || rest.every((word) => QUIET.has(word)) ? found : [{ unread: wordsShown(before), ...how }]
  }

  /** What a program starts in its turn. */
  #behind(
    itself: Started,
    inner: string | null,
    input: Call | null,
    dialect: Dialect,
    depth: number,
  ): readonly Found[] {
    const { program, args, before: _, path: __, env: ___, ...how } = itself
    const apart: How = { ...how, isApart: true }
    if (program === '') return this.#inside(itself, inner, input, depth, apart)
    // Both run it in the shell itself, so what it sets stays.
    if (program === 'eval') return this.line(args.join(' '), dialect, depth, how, input)
    const name = folded(program)
    if (EVAL_OF_POWERSHELL.has(name)) return this.line(args.join(' '), 'powershell', depth, how)
    const incoming = (as: Dialect): readonly Found[] => {
      const text = input && printedTo(input)
      if (text) return this.line(text, as, depth, apart)
      return input?.piped ? [{ unread: `what comes in here: ${shownWith(input)}`, ...apart, isMaybe: true }] : []
    }
    if (SHELLS.has(name)) {
      const takes = shellRuns(args)
      if (takes === 'input') return incoming('sh')
      // What stands in a file of its own is read where that is (`ranIn`).
      return typeof takes === 'object' && 'line' in takes ? this.line(takes.line, 'sh', depth, apart, input) : []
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
    if (commands) return commands.flatMap((words) => this.#handedOn(words, input, depth, apart))
    if (TEXTS.has(name)) return []
    if (name === 'git' && !args.some((word) => RUNS_OF_GIT.has(word))) {
      // An alias of git that begins with ! is a line for the shell.
      const lines = args
        .filter((word) => word[0] === '!' || word.includes('=!'))
        .map((word) => word.slice(word.indexOf('!') + 1))
      return lines.flatMap((line) => this.#asLine(line, depth, { ...apart, isMaybe: true }))
    }
    if (PACKAGES.has(name) && args.some((word) => RUNS_PACKAGE.has(word))) return this.#among(args, input, depth, apart)
    const maybe: How = { ...apart, isMaybe: true, ...(ELSEWHERE.has(name) && { isElsewhere: true }) }
    const said = input && TAKES_LINES.has(name) ? printedTo(input) : null
    const isOfCode = TAKES_CODE.has(name)
    const code = isOfCode ? [...args.filter(hasGap), input?.stdin ?? ''] : []
    const lines = [
      ...(said === null ? [] : [said]),
      ...code.flatMap((one) => commandsInCode(one, name.startsWith('py'))),
    ]
    // Behind the options of such a program stands its code, and behind the first other word what that gets.
    const first = args.findIndex((word) => !word.startsWith('-') && !hasGap(word))
    const words = KNOWS_OPTIONS.has(name)
      ? withoutValues(args)
      : args.filter((word, n) => !isOfCode || !hasGap(word) || (first >= 0 && n > first))
    const all = code.join('\n').trim()
    return [
      ...lines.flatMap((line) => this.#asLine(line, depth, maybe)),
      ...(all === '' ? [] : [{ unread: all, ...maybe, isCode: true as const }]),
      ...this.#among(words, input, depth, maybe),
    ]
  }

  /** The programs that stand among the words of another one, which may start them, each with the words after it. */
  #among(args: readonly string[], input: Call | null, depth: number, how: How): Found[] {
    const found: Found[] = []
    for (const [n, word] of args.entries()) {
      if (hasGap(word)) {
        // As it stands, and what an option or a name in front of it is given.
        const lines = [word, optionOf(word)?.value ?? assignmentOf(word)?.value ?? '']
        found.push(...lines.flatMap((line) => this.#asLine(line, depth, how)))
      } else if (
        (n + 1 < args.length || (input !== null && SHELLS.has(itsName(word)))) &&
        (assignmentOf(word) || this.#isKnown(itsName(word)))
      ) {
        if (depth > MOST_LINES) return [...found, { unread: args.slice(n).join(' '), ...how }]
        return [...found, ...this.#handedOn(args.slice(n), input, depth, how)]
      }
    }
    return found
  }

  /** What a word starts that is a line of its own, where one of its commands is a known program. Any other text is only that. */
  #asLine(text: string, depth: number, how: How): readonly Found[] {
    const found = this.line(text, 'sh', depth, how)
    return found.some((one) => isUnread(one) || this.#isKnown(itsName(one.program))) ? found : []
  }
}

/** All that a line starts, in the order in which it stands there. */
export const startedIn = (text: string, dialect: Dialect, isKnown: (program: string) => boolean): readonly Found[] =>
  new Reader(isKnown).line(text, dialect, 0, {})

/** The same of one command of it, by its own words: first the program itself, and then what that starts. */
export const startedBy = (
  words: readonly string[],
  call: Call,
  reader: Reader,
  ran: ReturnType<typeof runs>,
): Found[] => {
  reader.begin()
  return [...reader.words(words, call, 'sh', 0, {}, ran), ...reader.printed(call, 0, {})]
}

/** What stands behind a text to see whether that is over where it ends. */
const MARK = 'vecdo-reads-to-here'

/** The calls of a text with something behind it, `null` where that is not one of its own, and so belongs to the text. */
function callsBefore(text: string): Call[] | null {
  try {
    const calls = callsIn(`${text}\n: ${MARK}`)
    const last = calls.pop()
    return last && ownWords(last).join(' ') === `: ${MARK}` ? calls : null
  } catch {
    return null
  }
}

/**
 * All that a line starts, and whether something in it is still open where it ends, like a quote, so that nobody can tell
 * what belongs to it.
 */
export function readWhole(
  text: string,
  isKnown: (program: string) => boolean,
): { found: readonly Found[]; isOpen: boolean } {
  const calls = callsBefore(text)
  // A text after << that has no end takes in what stands behind it, and of a path of Windows the shell takes the \ away:
  // then what it starts is read by itself.
  const isSame = calls !== null && !text.includes('<<') && slashed(text) === text
  const found = new Reader(isKnown).line(text, 'sh', 0, {}, null, isSame ? calls : undefined)
  return { found, isOpen: calls === null }
}
