import type { DecisionCategory } from '@vecdo/protocol'
import { onEmulator, staysOnPhone } from './on-emulator.ts'
import { onlyEdits, textsOfPython } from './only-edits.ts'
import {
  type Concern,
  concernsOf,
  givenIn,
  HAS_COMMANDS,
  MAX_LINE,
  NOT_READ,
  runs,
  SHARED,
  TOO_LONG,
  takingDatabases,
  UNREADABLE,
} from './policy.ts'
import {
  ASSIGNMENT,
  type Call,
  callsIn,
  cmdLine,
  type Dialect,
  HOME_WORD,
  powerShellRuns,
  programOf,
  SHELLS,
  type ShellText,
  shellRuns,
  withoutShell,
} from './shell.ts'
import { showsWith } from './shows-only.ts'
import { DESTROYS_DATA } from './sql.ts'
import { type Beside, hostOf, WEB, type WebRequest, webRequests } from './web-requests.ts'

// What a line does elsewhere that policy.ts does not ask about, read only while full permission is on. Without it, a
// command of a tool that Vecdo does not know is a script of the project like any other, and the user sees what agents do
// by the questions that come. With it nobody is asked, so what publishes, deploys, pays, signs in or shows a password is
// looked for in more places: in the tools of services, by a short list of what only reads there and never of what
// changes something, behind programs that run another one, and in code that a line itself has.
//
// It adds to what policy.ts finds and takes nothing away, and what becomes of it stands in the one table
// (full-permission.ts). It reads what a line itself shows, not what a file that it runs hides: that a script runs in the
// guard of its task without a question is what the owner decided.

/** What stays the user's, of the kinds of full-permission.ts, which this must not import. */
export type MoreKind = 'deploy' | 'publish' | 'main' | 'secret' | 'signIn' | 'unkept' | 'spend' | 'send'

/** One question for each kind, so that the user reads the same words for the same thing. */
export const MORE: Record<MoreKind, { title: string; category: Exclude<DecisionCategory, 'question'> }> = {
  deploy: { title: 'Change what runs or is stored elsewhere?', category: 'deploy' },
  publish: { title: 'Publish or release this?', category: 'publish' },
  main: { title: 'Change what others work on, on a server?', category: 'push' },
  secret: { title: 'Show a password, a key or a token?', category: 'secret' },
  signIn: { title: 'Sign in or out of a service?', category: 'signIn' },
  unkept: { title: 'Delete data of a service or a database?', category: 'data' },
  spend: { title: 'Pay, or move money?', category: 'spend' },
  send: { title: 'Send something to people?', category: 'tool' },
}
/** What policy.ts asks of a task by its name, asked here of more of them. */
const BY_NAME = 'Run this? By its name it deploys or publishes.'
/** Code in the line deletes files, where no guard holds it, and Vecdo cannot read which. */
export const DELETES_IN_CODE = 'Delete files with code?'
/** The guard holds the command, but not what it lets start later, like a job of cron or a program at the sign-in. */
export const STARTS_LATER = 'Let this start later by itself?'

const split = (words: string) => new Set(words.split(/\s+/))
/** What is looked up by a word of a line, which may be "constructor" too, that every plain object has. */
const byName = <T>(entries: Record<string, T>): ReadonlyMap<string, T> => new Map(Object.entries(entries))

/** Where a line runs. `held`: the data guard holds it. */
interface Where {
  folders: string | readonly string[]
  folder?: string | undefined
  held: boolean
  /** The commands of the line that keep something which starts later by itself, as policy.ts found them. */
  starts?: readonly string[]
}

/** How long it looks at one line before it says that it could not read it. */
const BUDGET_MS = 1_500
/** Commands run commands. Deeper than this is not followed. */
const DEEP = 5

/** What `line` does elsewhere besides what policy.ts asks. What is too long, or takes too long, counts as not read. */
export function moreIn(line: string, where: Where, dialect: Dialect = 'sh'): Concern[] {
  if (line.length > MAX_LINE) return [{ category: 'data', title: TOO_LONG, rule: line }]
  const reader = new Reader(where, line)
  reader.starts(where.starts ?? [])
  try {
    reader.line(withoutShell(line), dialect, 0)
  } catch (error) {
    // A line that it cannot take apart, policy.ts could not either, and says so.
    if (error instanceof TooMuch) return [{ category: 'data', title: NOT_READ, rule: line }]
  }
  return reader.found
}

class TooMuch extends Error {}

/** What stays the user's also in a project with Full access, in whatever way a line comes to it. */
const ALWAYS_THEIRS = split('data history secret spend')

class Reader {
  readonly found: Concern[] = []
  readonly #where: Where
  readonly #ends: number
  /** What the line itself calls by another name, like m after alias m='gh pr merge'. */
  readonly #aliases = new Map<string, string>()
  /** The line itself, in which what a command only names may stand, like the text of a variable. */
  readonly #whole: string
  /** The commands beside the one that it reads, in the same line or in the text that a shell gets there. */
  #beside: { calls: readonly Call[]; dialect: Dialect } = { calls: [], dialect: 'sh' }

  constructor(where: Where, whole: string, ends = performance.now() + BUDGET_MS) {
    this.#where = where
    this.#whole = whole
    this.#ends = ends
  }

  /** Where nothing holds the line either, what starts later does no more than what it runs now. */
  starts(rules: readonly string[]): void {
    if (this.#where.held)
      for (const rule of rules) this.#add({ category: 'data', title: STARTS_LATER, rule, later: true })
  }

  line(text: string, dialect: Dialect, depth: number): void {
    if (depth > DEEP) return
    const around = this.#beside
    const calls = callsIn(text, dialect)
    this.#beside = { calls, dialect }
    for (const call of calls) {
      if (performance.now() > this.#ends) throw new TooMuch()
      this.#call(call, depth)
    }
    this.#beside = around
  }

  #call(call: Call, depth: number): void {
    const { path, args, inner } = runs(call.words)
    if (inner !== null) this.line(inner, 'sh', depth + 1)
    if (path === '') return
    // In PowerShell, $note = "npm publish later" only keeps a text, and $out = npm publish runs it.
    if (/^\$[\w:]+$/.test(path) && args[0] === '=') {
      if (args.length > 2) this.#judge(shown(args.slice(1)), depth)
      return
    }
    const program = programOf(path).toLowerCase()
    if (program === 'alias')
      for (const word of args) {
        const [, name = '', text = ''] = /^([\w.-]+)=(.+)$/s.exec(word) ?? []
        if (name) this.#aliases.set(name, text)
      }
    const alias = this.#aliases.get(path)
    if (alias !== undefined) this.#judge(`${alias} ${shown(args)}`, depth)
    this.#words([path, ...args], depth, call)
  }

  /**
   * What a shell gets to run may stand in the line as well: in a heredoc, in what echo prints into it, or in a script that
   * the line itself writes. policy.ts has judged that text by its rules. What only this module knows, and what stays the
   * user's everywhere, is looked for there too.
   */
  #gets(program: string, args: readonly string[], call: Call, depth: number): void {
    const runs = SHELLS.has(program) ? shellRuns(args) : { file: program }
    if (this.#beside.dialect !== 'sh' || runs === 'nothing' || (typeof runs === 'object' && 'line' in runs)) return
    const lastOf = (path: string) => path.split('/').at(-1)
    const file = typeof runs === 'object' ? lastOf(runs.file) : null
    const { producer } = call
    const prints = producer !== undefined && ['echo', 'printf'].includes(producer.words[0] ?? '')
    const texts =
      file === null
        ? [call.stdin, ...(prints ? producer.words.slice(1) : [])]
        : this.#beside.calls.flatMap(({ outputs = [], stdin }) =>
            outputs.some((one) => lastOf(one) === file) ? [stdin] : [],
          )
    for (const text of texts) {
      if (text.trim() === '') continue
      const inner = new Reader(this.#where, text, this.#ends)
      try {
        inner.line(text, 'sh', depth + 1)
      } catch (error) {
        // One that it cannot take apart, policy.ts could not either, and says so.
        if (error instanceof TooMuch) throw error
      }
      // What nobody can read first there, policy.ts has found as well.
      for (const one of inner.found) if (ALWAYS_THEIRS.has(one.category) && one.title !== UNREADABLE) this.#add(one)
    }
  }

  /** A command that something else runs: policy.ts did not see it, so it reads it too. */
  #judge(line: string, depth: number): void {
    if (depth >= DEEP) return
    const { folders, folder } = this.#where
    const { judged, starts } = takingDatabases(() => concernsOf(line, folders, folder))
    for (const concern of judged) if (!concern.told && !concern.unread) this.#add(concern)
    this.starts(starts)
    this.line(line, 'sh', depth + 1)
  }

  /** A line that runs on an emulator: the files and databases that it changes are those of that virtual phone. */
  #onPhone(line: string, depth: number): void {
    const inner = new Reader(this.#where, line, this.#ends)
    inner.#judge(line, depth)
    const isOnlyThere = staysOnPhone(line)
    for (const one of inner.found) if (one.category !== 'data' || !isOnlyThere) this.#add(one)
  }

  #add(concern: Concern): void {
    const { goes: _, ...rest } = concern
    if (!this.found.some(({ title, rule }) => title === rest.title && rule === rest.rule)) this.found.push(rest)
  }

  #say(kind: MoreKind, words: readonly string[]): void {
    // Which program and which of its commands, not the values, so that "always" is about the same kind of thing.
    const varies = words.some((word) => /[$`]/.test(word))
    this.#add({ ...MORE[kind], rule: shown(words), ...(varies ? { varies } : {}) })
  }

  #words(words: readonly string[], depth: number, call: Call | null): void {
    const [path = '', ...args] = words
    const program = programOf(path).toLowerCase()
    if (args.length === 1 && /^(--help|--version|-V|help|version)$/.test(args[0] ?? '')) return
    if (call !== null && (SHELLS.has(program) || path.includes('/'))) this.#gets(program, args, call, depth)

    const code = codeIn(program, args, call)
    if (code !== null) {
      // What only writes a text does not run it, but where the line goes on with what the code prints or writes.
      // PowerShell gives a program other letters than those that stand there.
      const { calls, dialect } = this.#beside
      const goesOn =
        call !== null && calls.some((other) => other !== call && runsWhatComes(other, { call, code, dialect }))
      const isEdit = call !== null && this.#beside.dialect === 'sh' && editsWith(program, args, call)
      if (goesOn || !isEdit) this.#code(code, words, depth, goesOn)
      return
    }
    // Another name of a program that policy.ts reads, like k for kubectl.
    const name = SAME.get(program)
    if (name && HAS_COMMANDS.has(name)) this.#judge(shown([name, ...args]), depth)
    const carried = runBy(program, args)
    if (carried) {
      if (carried.shows) this.#say('secret', words)
      if (carried.words.length > 0) this.#judge(shown(carried.words), depth)
      return
    }
    const hasInput = call !== null && (call.piped === true || call.stdin !== '' || call.inputs !== undefined)
    const kind = kindOf(program, args, { hasInput, line: this.#whole })
    if (kind) {
      this.#say(kind, words)
      return
    }
    if (
      !isTry(args) &&
      namesIn(path, program, args).some((each) => NAMED_FOR_IT.test(each) && !ONLY_TRIES.test(each))
    ) {
      this.#add({ category: 'deploy', title: BY_NAME, rule: shown(words) })
      return
    }
    // A tool of a package by the path of its file, like node node_modules/vercel/dist/index.js or php vendor/bin/dep.
    const tool = toolIn(program, args)
    if (tool) {
      if (HAS_COMMANDS.has(tool[0] ?? '')) this.#judge(shown(tool), depth)
      else this.#words(tool, depth, null)
      return
    }

    const onPhone = this.#beside.dialect === 'sh' ? onEmulator(words, this.#beside.calls) : null
    if (onPhone !== null) {
      this.#onPhone(onPhone, depth)
      return
    }

    // The words of these are texts too, like -w 'mail %{http_code}' of curl.
    if (READS_TEXT.has(program) || KNOWN.has(program) || WEB.has(program) || isService(program)) return
    const said = firstOf(args, saysItself) ?? (FOR_PRODUCTION.test(args.join(' ')) ? 'deploy' : null)
    if (said && !isTry(args)) {
      this.#say(said, words)
      return
    }
    // A program that Vecdo does not know may run what it is given, like setsid-wrapper git push or concurrently "git push".
    const isLoop = LOOPS.test(program)
    for (const [n, word] of args.entries()) {
      const name = programOf(word).toLowerCase()
      const isText = /\s/.test(word.trim())
      const [first = ''] = word.trim().split(/\s+/)
      const mayRun = isText
        ? isKnown(programOf(first).toLowerCase()) || /[;&|\n]/.test(word)
        : isKnown(name) && !/^--./.test(args[n - 1] ?? '') && !(isOtherWord(name, args.slice(n + 1)) && !isLoop)
      if (!mayRun) continue
      // What a loop goes over are names, and what stands in it says whether one of them runs.
      if (isLoop && this.#onlyNames(args[0] ?? '')) return
      this.#judge(isText ? word : shown(args.slice(n)), depth)
      if (!isText) return
    }
  }

  /**
   * What a loop goes over is only looked for, shown or put into an address: no program gets its variable, nor another one
   * that has something of it, but those that run nothing of what they are given. False where Vecdo cannot tell.
   */
  #onlyNames(variable: string): boolean {
    const { calls, dialect } = this.#beside
    if (dialect !== 'sh' || !/^[A-Za-z_]\w*$/.test(variable)) return false
    const names = new Set([variable])
    const has = (text: string) =>
      text.includes('$') && [...names].some((name) => new RegExp(`(?<!\\w)${name}(?!\\w)`).test(text))
    // Like r of r="$(dig +short "$host.shop.example")", and x of for x in "$host" www.
    for (let before = 0; before < names.size; ) {
      before = names.size
      for (const { words } of calls) {
        if (LOOPS.test(words[0] ?? '') && words.slice(2).some(has)) names.add(words[1] ?? '')
        for (const word of words) {
          const [, name = '', value = ''] = ASSIGNMENT.exec(word) ?? []
          if (name && has(value)) names.add(name)
        }
      }
    }
    const gets = (call: Call): boolean =>
      [...call.words, call.stdin].some(has) ||
      // The done of a loop, which stands for all that the loop prints.
      (call.producer !== undefined &&
        (/^(?:done|fi|esac)$/.test(call.producer.words[0] ?? '') || gets(call.producer))) ||
      call.fromGroup?.some(gets) === true
    const given = calls.filter(gets)
    // One whose pipe comes from Vecdo does not know where may get them as well.
    const unsure = calls.filter((call) => call.piped && !call.producer && !call.fromGroup)
    if (![...given, ...unsure].every(runsNothing)) return false
    // From a file any program of the line may take them.
    const isWritten = given.some(({ outputs = [] }) =>
      outputs.some((file) => !/^\/dev\/(?:null|stderr|tty)$/.test(file)),
    )
    return !isWritten || calls.every(runsNothing)
  }

  /** Code in the line itself: the commands that it gives to the shell or another program, and what it deletes. */
  #code(code: string, words: readonly string[], depth: number, goesOn = false): void {
    // In these a text in ` runs wherever it stands.
    const program = programOf(words[0] ?? '').toLowerCase()
    const runsText = /^(?:perl|ruby|php)$/.test(program) && code.includes('`')
    if (goesOn || runsText || STARTS.test(code))
      for (const line of commandsInCode(code, /^py/.test(program))) this.#judge(line, depth)
    if (DESTROYS_DATA.test(code) && REACHES_DATA.test(code) && !HERE_IN_CODE.test(code)) this.#say('unkept', words)
    if (!this.#where.held && DELETES.test(code))
      // That stands in the line, as far as it can be told at all, for who reads that.
      this.#add({ category: 'data', title: DELETES_IN_CODE, rule: shown(words), untold: true })
  }
}

const LOOPS = /^(?:for|select)$/
/** A call that shows, compares or fetches what it is given, or only sets a variable, and runs none of it. */
function runsNothing({ words }: Call): boolean {
  const { path, args, inner } = runs(words)
  if (inner !== null || /[$`]/.test(path)) return false
  if (path === '') return words.every((word) => ASSIGNMENT.test(word))
  const program = programOf(path).toLowerCase()
  if (LOOPS.test(program) || /^(?:case|esac|done|fi|\[\[|mkdir|touch|tee|cp|mv)$/.test(program)) return true
  // read takes what comes in for a variable of its own.
  return program !== 'read' && (WEB.has(program) || showsWith(program, args))
}

/** Words as a line that says the same. What the shell puts in stays open. */
const shown = (words: readonly string[]): string =>
  words
    .map((word) =>
      /^[\w./:=@%+,~^-]+$/.test(word)
        ? word
        : /[$`]/.test(word)
          ? `"${word.replace(/["\\]/g, '\\$&')}"`
          : `'${word.replace(/'/g, `'\\''`)}'`,
    )
    .join(' ')

// ---- Programs that run something else ----

const INTERPRETER =
  /^(?:python[\d.]*|pypy3?|node|nodejs|deno|bun|tsx|ts-node|perl|ruby|php|lua|luajit|tclsh|expect|rscript|elixir|swift|osascript|groovy|scala|julia)$/
/** The options after which a program gets its code. */
const CODE_AFTER = byName<RegExp>({
  python: /^-[A-Za-z]*c$/,
  node: /^(?:-e|-p|-pe|--eval|--print|--eval=.*|--print=.*)$/,
  perl: /^-[a-zA-Z0-9]*[eE]$/,
  php: /^-r$/,
  expect: /^-c$/,
  other: /^(?:-e|-E|eval)$/,
})
const runsNode = split('node nodejs bun tsx ts-node deno')

/** Code that the line itself gives an interpreter, `null` where it gives none. */
function codeIn(program: string, args: readonly string[], call: Call | null): string | null {
  if (!INTERPRETER.test(program)) return null
  const family = program.startsWith('py') ? 'python' : runsNode.has(program) ? 'node' : program
  const after = CODE_AFTER.get(family) ?? CODE_AFTER.get('other')
  const n = args.findIndex((arg) => after?.test(arg) || (program === 'deno' && arg === 'eval'))
  if (n >= 0) return [args[n]?.replace(/^--\w+=?/, ''), args[n + 1], call?.stdin].filter(Boolean).join('\n')
  // From a heredoc, or from what a pipe or <<< gives it.
  const reads = args.length === 0 || args.includes('-')
  return reads && call?.stdin ? call.stdin : null
}

/**
 * Python that only edits texts and files (`only-edits.ts`), where it gets exactly the code that stands in the line: not
 * one into which the shell puts something, one of which another program reads the first lines, or one that comes from
 * more than one place.
 */
function editsWith(program: string, args: readonly string[], call: Call): boolean {
  if (!/^(?:python[\d.]*|pypy3?)$/.test(program)) return false
  // With another option it may read its code otherwise, like without its first line after -x.
  const at = args.findIndex((arg) => !/^-[BEIOPSqsu]+$/.test(arg))
  const first = at < 0 ? '-' : (args[at] ?? '')
  if (/^-[BEIOPSqsu]*c$/.test(first)) {
    const code = args[at + 1] ?? ''
    return isAsWritten(code, call) && onlyEdits(code)
  }
  if (first !== '-' || call.piped || call.several || call.shares || (call.inputs?.length ?? 0) > 0) return false
  // The text of <<<, which is a word of the line, or a heredoc.
  const word = call.stdin.replace(/\n$/, '')
  if (call.literal?.has(word) ? !isAsWritten(word, call) : call.expands && /[$`\\]/.test(call.stdin)) return false
  return onlyEdits(call.stdin)
}
/** The shell puts nothing into this word, also not the home folder, whose name the line may have changed. */
const isAsWritten = (word: string, call: Call): boolean =>
  !/[$`]/.test(word) || (call.literal?.get(word) === true && word.search(HOME_WORD) < 0)

const SHELLS_OF_WINDOWS = /^(?:cmd|pwsh|powershell)$/
/** What starts a file in cmd and in PowerShell, whatever stands before its name. */
const STARTS_FILE = /^(?:call|start|start-process|saps)$/
/** The endings with which Windows runs a file. A command may leave them out. */
const RUNS_AS = '\\.(?:cmd|bat|ps1|com|exe|vb[se]|jse?|ws[fh])(?!\\w)'

/** A command of a line, with the code that it has, and the shell that reads the others beside it. */
interface Written {
  call: Call
  code: string
  dialect: Dialect
}
/**
 * Whether another command of the line runs what code prints or writes: a shell that reads it, like sh after a pipe or
 * eval "$(python3 -c …)", what xargs runs with it, and a script by its path that the code names.
 */
function runsWhatComes(other: Call, written: Written, depth = 0): boolean {
  if (depth > DEEP) return true
  const { call, code, dialect } = written
  const { path, args, inner } = runs(other.words)
  // An @ in front of a command of cmd only hides it.
  const program = programOf(path).toLowerCase().replace(/^@+/, '')
  const isOfWindows = SHELLS_OF_WINDOWS.test(program)
  const isShell = SHELLS.has(program) || isOfWindows || /^(?:eval|source|ssh|\.)$/.test(program)
  const comesFrom = ({ producer, fromGroup }: Call): boolean =>
    producer === call || fromGroup?.includes(call) === true || (producer !== undefined && comesFrom(producer))
  if (comesFrom(other)) return isShell || other.words.some((word) => /^(?:xargs|parallel)$/.test(programOf(word)))
  // bash -n only reads the script that the code wrote.
  const takes = SHELLS.has(program) ? shellRuns(args) : null
  if (takes === 'nothing') return false
  // Without the option in front of it, see `codeIn`.
  const text = code.replace(/^-\w+\n/, '').trim()
  if ((isShell || inner !== null || path.includes(text)) && other.words.some((word) => word.includes(text))) return true
  const { line = inner, file: script }: { line?: string | null; file?: string } =
    typeof takes === 'object' ? { ...takes } : isOfWindows && program !== 'cmd' ? powerShellRuns(args) : {}
  const own: Dialect = !isOfWindows ? 'sh' : program === 'cmd' ? 'cmd' : 'powershell'
  const inside = own === 'cmd' ? cmdLine(args) : line
  const goesOn = (each: Call) => runsWhatComes(each, { call, code, dialect: own }, depth + 1)
  if (inside !== null && callsOf({ text: inside, dialect: own }).some(goesOn)) return true
  // After words of a program that Vecdo does not know, like setsid-wrapper bash go.sh. One of Windows takes all behind it.
  const first = args.findIndex((arg) => SHELLS_OF_WINDOWS.test(programOf(arg).toLowerCase()))
  const isAfter = (arg: string, n: number) =>
    (SHELLS.has(programOf(arg)) || n === first) && runsWhatComes({ ...other, words: args.slice(n) }, written, depth + 1)
  if (!isShell && !runsNothing(other) && args.some(isAfter)) return true
  if (takes !== null || (isShell && !isOfWindows))
    return names(code, takes !== null ? script : args.find((arg) => !arg.startsWith('-')))
  // Of a script of PowerShell or cmd its name is enough, and cmd needs not even its ending.
  const given = isOfWindows || STARTS_FILE.test(program) ? args.filter((arg) => !/^(?:-|\/\w+$)/.test(arg)) : [path]
  const mayLeaveOut = STARTS_FILE.test(program) || (dialect !== 'sh' && !isOfWindows)
  return given.some(
    (file) =>
      (/[\\/]|\.(?:ps1|cmd|bat)$/i.test(file) && names(code, file)) || (mayLeaveOut && names(code, file, RUNS_AS)),
  )
}
/** Whether code names a file, by its last name, as Windows does it in large letters or in small ones. */
function names(code: string, file: string | undefined, ending = ''): boolean {
  const name = file?.replace(/^@+/, '').split(/[\\/]/).at(-1) ?? ''
  if (ending === '') return nameOf(name).length > 1 && code.toLowerCase().includes(name.toLowerCase())
  return name !== '' && new RegExp(`(?<![\\w.-])${name.replace(/[^\w]/g, '\\$&')}${ending}`, 'i').test(code)
}
/** The commands of a line that another one runs. One that cannot be read is asked as that, by policy.ts. */
function callsOf({ text, dialect }: ShellText): readonly Call[] {
  try {
    return callsIn(text, dialect)
  } catch {
    return []
  }
}

/** What code starts another program with. Without one of these its texts are only texts. */
const STARTS =
  /\bos\.(?:system|exec\w*|spawn\w*|popen)|\b(?:subprocess|pexpect|pty\.spawn|check_(?:call|output)|child_process|execa|zx|shell_exec|passthru|proc_open|Open3|do shell script)\b|\b(?:exec\w*|spawn\w*|system|popen)\b\s*[("'`[]|\bDeno\.Command\b|\bBun\.(?:\$|spawn)|\$`|%x\W|\bqx\b|=\s*`/i
/**
 * The commands among the texts of code: one that begins with a program, or a program and the texts after it. Also those
 * in a text that is code itself, like of exec("os.system('git push')").
 */
export function commandsInCode(given: string, isPython: boolean, depth = 0): string[] {
  // Python takes the option in front of it for no code, see `codeIn`.
  const code = isPython ? given.replace(/^-\w+\n/, '') : given
  const texts = ((isPython ? textsOfPython(code) : null) ?? textsInCode(code)).map((each) => ({
    ...each,
    text: each.text.trim(),
  }))
  return texts.flatMap(({ text }, n) => {
    const isCode = depth < 2 && text.length < code.length && STARTS.test(text)
    const inside = isCode ? commandsInCode(text, isPython, depth + 1) : []
    const [first = ''] = text.split(/\s/, 1)
    if (!isKnown(programOf(first).toLowerCase())) {
      const later = text.length < 2_000 ? text.split(/&&|\|\||[;|\n]/).slice(1) : []
      const isLater = later.some((step) => isKnown(programOf(step.trim().split(/\s/, 1)[0] ?? '').toLowerCase()))
      return isLater ? [...inside, text] : inside
    }
    if (first !== text) return [...inside, text]
    // One that is a word of English as well counts only where a program stands, first of what starts it.
    if (ALSO_WORDS.has(first) && !/[([{=`]\s*$/.test(code.slice(0, texts[n]?.from))) return inside
    // Like git, push, origin and main of ['git', 'push', 'origin', 'main'].
    const words = [text]
    for (let next = n + 1; next < texts.length && words.length < 20; next++) {
      const between = code.slice(texts[next - 1]?.to, texts[next]?.from)
      if (/[\];]/.test(between)) break
      words.push(texts[next]?.text ?? '')
    }
    return [shown(words)]
  })
}
const ALSO_WORDS = split('pass')
/** What stands in quotes there, and in %x(…) of Ruby and qx(…) of Perl. */
const textsInCode = (code: string) =>
  [...code.matchAll(/('''|"""|["'`])((?:\\.|(?!\1)[^\\])*)\1|(?:%x|\bqx)\s*[({[|]([^)}\]|]*)/gs)].map((match) => ({
    text: match[2] ?? match[3] ?? '',
    from: match.index,
    to: match.index + match[0].length,
  }))
const DELETES =
  /\b(?:rmtree|removedirs|rmdir|unlink(?:Sync)?|rmSync|rm_rf?|remove_entry\w*|remove_dir_all|FileUtils|delete_folder\w*|emptyDir|rimraf|send2trash)\b|\bos\.remove\b|\bfs(?:\.promises)?\.rm\b|\bFile\.(?:delete|unlink)\b|\bDeno\.remove\b|\.(?:unlink|rmdir)\(/

/** Code that talks to a database, and one that says that it is here. */
const REACHES_DATA =
  /\b(?:connect\w*|createConnection|Pool|Client|create_engine|cursor|query|execute\w*|DATABASE_URL)\b/
const HERE_IN_CODE = /localhost|127\.0\.0\.1|\[::1\]|sqlite|:memory:/i

/** Programs that run what stands after `--`, or after some words of their own, with variables or a place of its own. */
const CARRIES = byName<{ after: RegExp; skip?: number; secret?: true }>({
  volta: { after: /^run$/ },
  nvm: { after: /^exec$/, skip: 1 },
  fnm: { after: /^exec$/ },
  mise: { after: /^(?:exec|x)$/ },
  asdf: { after: /^exec$/ },
  rbenv: { after: /^exec$/ },
  pyenv: { after: /^exec$/ },
  direnv: { after: /^exec$/, skip: 1 },
  uvx: { after: /^$/ },
  uv: { after: /^(?:run|x)$/ },
  pipx: { after: /^run$/ },
  'uv tool': { after: /^run$/ },
  doppler: { after: /^run$/, secret: true },
  op: { after: /^run$/, secret: true },
  infisical: { after: /^run$/, secret: true },
  'aws-vault': { after: /^exec$/, skip: 1, secret: true },
  chamber: { after: /^exec$/, skip: 1, secret: true },
  teller: { after: /^run$/, secret: true },
  envchain: { after: /^$/, skip: 1, secret: true },
  dotenvx: { after: /^run$/, secret: true },
  railway: { after: /^run$/, secret: true },
  netlify: { after: /^dev:exec$/, secret: true },
})
/** What prints all variables of the program that starts it. */
const PRINTS_ALL = /^(?:env|printenv|export|set|declare)$/

/** The command that a program carries. `shows`: that prints the passwords which the program gives it. */
function runBy(program: string, args: readonly string[]): { words: string[]; shows: boolean } | null {
  if (program.startsWith('python') && args[0] === '-m') return { words: args.slice(1), shows: false }
  if (program === 'find') {
    const at = args.findIndex((arg) => /^-(?:exec|ok)(?:dir)?$/.test(arg))
    return at < 0 ? null : { words: args.slice(at + 1).filter((arg) => arg !== '{}' && arg !== ';'), shows: false }
  }
  // Another tool of the package manager, like yarn np. Its scripts policy.ts reads.
  if (/^(?:yarn|pnpm|bun)$/.test(program) && isService(args[0] ?? '')) return { words: [...args], shows: false }
  const isTool = program === 'uv' && args[0] === 'tool'
  const known = CARRIES.get(isTool ? 'uv tool' : program)
  if (!known) return null
  const own = isTool ? args.slice(1) : args
  const start = known.after.source === '^$' ? 0 : own.findIndex((arg) => known.after.test(arg)) + 1
  if (start === 0 && known.after.source !== '^$') return null
  const dashes = own.indexOf('--', start)
  let rest = dashes >= 0 ? own.slice(dashes + 1) : own.slice(start)
  if (dashes < 0) {
    while (rest[0]?.startsWith('-')) rest = rest.slice(/=|^-[yq]$|^--(?:yes|quiet|silent)$/.test(rest[0]) ? 1 : 2)
    rest = rest.slice(known.skip ?? 0)
  }
  const [first = ''] = rest
  return { words: rest, shows: known.secret === true && (rest.length === 0 || PRINTS_ALL.test(programOf(first))) }
}

/** Runners of tasks that a project names itself, whose first words are such names. */
const RUNS_TASKS = split('make gmake just task mask invoke inv rake grunt gulp mage nx turbo moon earthly act bake')
/** The names by which a line says what it runs: of a script by its path, or of a task of the project. */
function namesIn(path: string, program: string, args: readonly string[]): string[] {
  const isShell = /^(?:sh|bash|zsh|dash|fish|ksh|source|\.)$/.test(program)
  const [first = '', second = ''] = args.filter((arg) => !arg.startsWith('-'))
  const task = (name: string) => (isPushed(name) ? 'release' : name)
  if (isShell || INTERPRETER.test(program)) {
    const named = first === 'run' ? second : first
    return isScript(named) ? [nameOf(named)] : first === 'run' ? [task(second)] : []
  }
  if (program === 'go') return first === 'run' ? [nameOf(second)] : []
  if (RUNS_TASKS.has(program)) return [task(first), task(second)]
  if (/^(?:npm|pnpm|yarn)$/.test(program)) return /^run(?:-script)?$/.test(first) ? [task(second)] : []
  return isScript(path) ? [nameOf(path)] : []
}
/** Something of the project by its path, and not a program of the system or a tool that a package brought. */
const isScript = (path: string): boolean =>
  (/[\\/]/.test(path) || /\.(?:sh|bash|zsh|[cm]?[jt]s|py|rb|pl|php|ps1)$/i.test(path)) &&
  !/^\/(?:usr|bin|sbin|opt|System|nix)\/|(?:^|\/)(?:node_modules|vendor|\.venv|venv)\//.test(path)
const nameOf = (path: string) => (path.split(/[\\/]/).at(-1) ?? '').replace(/\.\w+$/, '')
/** push, docker-push or push:images, but not db:push, which is for the database that one develops with. */
const isPushed = (task: string) =>
  /^(?:(?:docker|images?|containers?|git)[-_:])?push(?:[-_:](?:images?|docker|all|prod\w*))?$/i.test(task)
const NAMED_FOR_IT = /(?:^|[-_.:])(?:re)?(?:deploy|publish|release|ship|deliver|prod|production)(?:[-_.:]|$)/i
const ONLY_TRIES =
  /(?:^|[-_.:])(?:preview|pre|tests?|spec|specs|local|dry|check|checks|notes|version|plan|build|compile|bundle|start|serve|run|dev|e2e|mock|fake|lint|types|docs|verify|validate|prepare|status|logs?|changelog|install|config|env)(?:[-_.:]|$)/i

/** The tool of a package that a line runs by its file, as it would be called by its name, with what it is given. */
function toolIn(program: string, args: readonly string[]): string[] | null {
  if (!INTERPRETER.test(program)) return null
  const at = args.findIndex((arg) => !arg.startsWith('-') && arg !== 'run')
  const path = args[at] ?? ''
  const [, tool] = /(?:^|\/)(?:node_modules\/(?:\.bin\/)?|vendor\/bin\/)((?:@[^/]+\/)?[^/]+)/.exec(path) ?? []
  const [, given] = /^(?:npm|jsr):((?:@[^/@]+\/)?[^/@]+)/.exec(path) ?? []
  if (path === '') return null
  // Another script: what it is told may still say it, like deploy of node scripts/tool.mjs deploy. One of the project
  // that has the name of a service, like render.mjs for a video, has none of its commands.
  const name = tool ?? given ?? nameOf(path)
  const rest = args.slice(at + 1)
  const isOwn = !tool && !given && isScript(path) && !/(?:^|\/)(?:site|dist)-packages\//.test(path)
  return [isOwn && saysNothing(name.toLowerCase(), rest) ? path : name, ...rest]
}
/** A command of a service that counts as one that deploys only because Vecdo does not know it. */
function saysNothing(name: string, args: readonly string[]): boolean {
  const service = SAME.get(name) ?? name
  const words = commandOf(args).slice(0, 3)
  const parts = words.flatMap((word) => [word, ...word.split(/[:-]/)].map((part) => part.toLowerCase()))
  return (
    SERVICES.has(service) &&
    kindOf(service, args) === 'deploy' &&
    !parts.some((part) => CHANGES.has(part) || TAKES.test(part) || OF_SECRETS.test(part) || SIGNS_IN.test(part))
  )
}

/** A run that only says what it would do. */
const isTry = (args: readonly string[]): boolean =>
  args.some((arg) => /^--(?:dry-?run|dry|noop|help)(?:=(?:true|client|server))?$/.test(arg))

// ---- Tools of services ----

/** The first word of these in a command of a service says that it only looks. */
const LOOKS = split(
  `list ls get show status info describe view tail inspect version help whoami diff plan preview search validate lint
  check doctor open top explain cat du size stat find retrieve read compare monitor test build synth codegen typegen
  typescript format fmt compile dev serve init new generate gen completion completions autocomplete doc diagnose analyze
  ping`,
)
/** With one of these and no such word it shows what there is, like fly releases. */
const NOUNS = split(
  `logs log versions checks docs history events ps stats usage regions releases graph providers about members health
  types package bundle images machines volumes deployments builds services apps projects domains`,
)
/** And of these that it changes something, wherever it stands before one of those. */
const CHANGES = split(
  `deploy redeploy create add put set unset delete del rm remove destroy update edit apply push publish unpublish upload
  import export sync run exec execute start stop restart reboot resume suspend pause cancel rollback promote release
  scale attach detach rename move mv cp copy transfer invoke trigger dispatch enable disable rotate revoke reset purge
  flush kill drain terminate install uninstall upgrade bootstrap repair migrate link connect launch clone restore patch
  post approve confirm capture refund`,
)
/** What takes data of a service away. */
const TAKES = /^(?:delete|del|destroy|purge|drop|erase|wipe|rmdirs?|truncate|flush|clean|cleanup|terminate)$/
const SIGNS_IN = /^(?:login|logout|signin|sign-in|signup|sign-up|adduser|setup-token)$/
const OF_SECRETS =
  /^(?:secrets?|passwords?|credentials?|tokens?|apikeys?|api-keys?|private-keys?|keys|connection-string)$/

interface Service {
  /** Commands of it that work on this computer alone, or that people use all day without changing anything elsewhere. */
  here?: RegExp
  /** Commands that print a password, a key or a token, or variables that have them. */
  secret?: RegExp
  /** What it does when it is called without a command. */
  bare?: MoreKind
  /** What its changes are, when not `deploy`. */
  kind?: MoreKind
  /** policy.ts reads these of its commands, and knows better which of them only make a preview. */
  known?: RegExp
}
const service = (here?: RegExp, more: Service = {}): Service => ({ ...(here ? { here } : {}), ...more })
const plain = service()

/** The tools of services, by the names of their programs. What of them is not known to only look is the user's. */
const SERVICES = byName<Service>({
  vercel: service(/^(?:git ls|link|bisect|target|project ls|teams? (?:ls|switch)|switch)/, {
    secret: /^(?:env (?:pull|run)|pull)\b/,
    known: /^(?:$|deploy\b|[./~]|build\b|dev\b|redeploy\b|promote\b|rollback\b|alias\b|remove\b|rm\b)/,
  }),
  netlify: service(/^(?:link|unlink|watch|switch|functions:(?:create|serve))/, {
    secret: /^env:(?:get|list)/,
    known: /^(?:$|deploy\b)/,
  }),
  wrangler: service(/^(?:deployments|telemetry)|\s--local\b/, { secret: /^auth token/ }),
  fly: service(/^(?:apps|doctor|config (?:show|validate|save|env)|proxy|wireguard list|ips|platform)$/),
  railway: service(/^(?:link|unlink)$/, { secret: /^variables?(?!.*--set)/ }),
  render: plain,
  heroku: service(/^(?:local|apps|addons|releases|ps|domains|regions|git:remote)\b(?!:)/, {
    secret: /^(?:config(?::get|:edit)?(?:\s|$)|pg:credentials|authorizations)/,
  }),
  supabase: service(
    /^(?:start|stop|db\b|migration (?:up|squash|down)(?!.*(?:--linked|--db-url))|migration (?:repair.*--local|fetch)|functions (?:download|serve)|link|unlink|services|seed(?!.*(?:--linked|--db-url)))/,
    { secret: /^(?:projects api-keys|secrets list)/ },
  ),
  firebase: service(
    /^(?:emulators:(?:start|exec|export)|use|target(?!:(?:apply|clear))|setup:|projects:list|apps:(?:list|sdkconfig)|experiments|functions:shell)/,
    { secret: /^(?:login:ci|functions:secrets:access|functions:config:get|auth:export)/ },
  ),
  azd: service(/^(?:env (?:select|set|refresh)|restore|show|template)/, { secret: /^(?:auth token|env get-values?)/ }),
  func: service(/^(?:start|host start|extensions)/),
  helmfile: service(/^(?:template|build|deps|repos|fetch)/),
  skaffold: service(/^(?:render|schema|config)/),
  argocd: plain,
  flux: plain,
  istioctl: service(/^(?:proxy-status|ps|pc|proxy-config|dashboard|manifest generate)/),
  eksctl: plain,
  kops: plain,
  cdktf: service(/^(?:synth|convert|output)/),
  terraform: service(
    /^(?:init|console|metadata|modules|workspace (?:list|show|select|new)|output(?!.*(?:-raw|-json))|force-unlock -h)/,
    {
      secret: /^(?:output\b.*-raw|output\b.*-json|state pull)/,
    },
  ),
  pulumi: service(
    /^(?:stack(?: (?:ls|select|init|output|graph|history|tag ls))?$|stack output|config(?: (?:get|set|rm|cp|refresh))?\b|logs|schema|convert|plugin|org)/,
    {
      secret: /--show-secrets|^env (?:open|get)\b/,
    },
  ),
  'ansible-pull': plain,
  'ansible-console': service(undefined, { bare: 'deploy' }),
  ansible: service(/^localhost\b/),
  'ansible-vault': service(/^(?:encrypt|create)/, { secret: /^(?:view|decrypt|edit)/ }),
  salt: plain,
  'chef-client': service(undefined, { bare: 'deploy' }),
  knife: plain,
  puppet: service(/^(?:parser|module|lookup|facts|resource)/),
  kamal: service(/^(?:config|details|app (?:logs|details|containers|images|version)|audit|secrets)/),
  serverless: service(/^(?:offline|print|invoke local|plugin)/),
  sst: service(/^(?:diagnostic|version|types|refresh)/, { secret: /^secrets? list|^shell/ }),
  cdk: service(/^(?:context|acknowledge|metadata|notices)/),
  sam: service(/^(?:local|traces|list)/),
  eb: service(/^(?:local|platform)/),
  amplify: service(/^(?:mock|env (?:list|get|checkout))/),
  nomad: service(
    /^(?:job (?:plan|validate|inspect|history)|node status|alloc (?:logs|status)|agent-info|fmt|agent -dev)/,
  ),
  consul: service(/^(?:kv get|catalog|agent|intention list)/),
  doctl: plain,
  hcloud: plain,
  'linode-cli': plain,
  vultr: plain,
  scw: plain,
  ibmcloud: plain,
  oci: plain,
  aliyun: plain,
  tccli: plain,
  cf: service(/^(?:target|apps|app|services|service|env|routes|domains|spaces|orgs|marketplace)\b/),
  dokku: plain,
  zappa: plain,
  replicate: plain,
  bq: service(/^(?:query|extract|head|wait|mkdef)/),
  caprover: service(undefined, { bare: 'deploy' }),
  coolify: plain,
  surge: service(/^(?:list|whoami)/, { bare: 'deploy' }),
  'gh-pages': service(undefined, { bare: 'publish' }),
  gam: plain,
  convex: service(/^(?:codegen|data|function-spec|run(?!.*--prod)|dev)/, { secret: /^env (?:get|list)/ }),
  modal: service(/^(?:config|profile|environment list)/),
  databricks: plain,
  terminus: plain,
  shopify: service(
    /^(?:theme (?:pull|share|language-server|metafields)|app (?:function|webhook|config (?:link|use)|env (?:show|pull)))/,
  ),
  clasp: service(/^(?:pull|clone|apis|settings)/),
  deployctl: plain,
  fastly: plain,
  akamai: plain,
  cloudflared: service(/^(?:tunnel (?:list|info)|update)/, { bare: 'publish', kind: 'publish' }),
  ngrok: service(/^(?:config|diagnose|update)/, { kind: 'publish' }),
  localtunnel: service(undefined, { bare: 'publish', kind: 'publish' }),
  // Databases that people run elsewhere.
  turso: service(/^(?:dev|db (?:list|show|inspect|shell)|auth whoami)/, {
    secret: /^(?:db|group) tokens? create|^auth token/,
  }),
  neonctl: service(/^(?:me|set-context|projects list)/, { secret: /^(?:connection-string|cs)\b/ }),
  neon: service(/^(?:me|set-context|projects list)/, { secret: /^(?:connection-string|cs)\b/ }),
  pscale: service(/^(?:connect|shell|database list|branch (?:diff|schema)|org)/, {
    secret: /^(?:password|service-token) create/,
  }),
  influx: service(/^(?:query|config|v1 shell)/, { secret: /^auth (?:create|list)/ }),
  // Money.
  stripe: service(/^(?:listen|trigger|samples|config|status|resources)/, { kind: 'spend', secret: /^config --list/ }),
  paypal: service(undefined, { kind: 'spend' }),
  coinbase: service(undefined, { kind: 'spend' }),
  'bitcoin-cli': service(/^(?:get\w*|list\w*|decode\w*|validate\w*|-regtest|estimate\w*)/, { kind: 'spend' }),
  lncli: service(/^(?:\w*info|list\w*|\w*balance|decode\w*|describe\w*|query\w*)/, { kind: 'spend' }),
  solana: service(
    /^(?:balance|address|config|account|block\w*|cluster-\w+|epoch\w*|supply|ping|transaction-\w+|airdrop)/,
    { kind: 'spend' },
  ),
  near: service(/^(?:state|view|keys)/, { kind: 'spend' }),
  sui: service(/^(?:move|client (?:gas|objects?|addresses|envs|active-\w+|switch)|start)/, { kind: 'spend' }),
  stellar: service(/^(?:contract (?:build|info|inspect|optimize)|keys (?:address|ls))/, { kind: 'spend' }),
  // People.
  twilio: service(undefined, { kind: 'send' }),
  sendgrid: service(undefined, { kind: 'send' }),
  mailgun: service(undefined, { kind: 'send' }),
  resend: service(undefined, { kind: 'send' }),
  postmark: service(undefined, { kind: 'send' }),
})
/** Other names of the same programs. */
export const SAME = byName<string>({
  k: 'kubectl',
  oc: 'kubectl',
  kubecolor: 'kubectl',
  vc: 'vercel',
  ntl: 'netlify',
  flyctl: 'fly',
  tofu: 'terraform',
  terragrunt: 'terraform',
  sls: 'serverless',
  'aws-cdk': 'cdk',
  lt: 'localtunnel',
  vultr_cli: 'vultr',
  'vultr-cli': 'vultr',
  'netlify-cli': 'netlify',
  'firebase-tools': 'firebase',
})

/** The words of a command that are none of its options, nor what follows one that has a value. */
function commandOf(args: readonly string[]): string[] {
  const words: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    // Before the command itself an option may have a value, like fly -a shop deploy, which is no command.
    if (!arg.startsWith('-')) words.push(arg)
    else if (
      words.length === 0 &&
      /^-[a-zA-Z]$|^--(?:app|project|org|team|scope|cwd|config|profile|token|env|environment|context|namespace|stack|region|dir|chdir)$/.test(
        arg,
      )
    )
      n++
  }
  return words
}

/**
 * How the words of a command may be read, as nobody knows of every tool which of its options have a value: deploy is the
 * command of mvn -B deploy and of fly -a shop deploy.
 */
function readingsOf(args: readonly string[]): string[][] {
  const [words, all] = [commandOf(args), args.filter((arg) => !arg.startsWith('-'))]
  return words.length === all.length ? [words] : [words, all]
}
/** The first thing that one of the readings says. */
const firstOf = (args: readonly string[], says: (words: string[]) => MoreKind | null): MoreKind | null => {
  for (const words of readingsOf(args)) {
    const kind = says(words)
    if (kind) return kind
  }
  return null
}

/** What a tool of a service does that is the user's, `null` for what only looks or works here. */
function ofService(name: string, words: readonly string[], args: readonly string[]): MoreKind | null {
  const known = SERVICES.get(name)
  if (!known) return null
  // With its options after it, because some of them say that it works here or elsewhere.
  const text = [...words, ...args.filter((arg) => arg.startsWith('-'))].join(' ')
  if (known.secret?.test(text)) return 'secret'
  if (signsIn(words)) return 'signIn'
  if (words.length === 0) return name === 'vercel' ? null : isTry(args) ? null : (known.bare ?? null)
  if (known.known?.test(text) || known.here?.test(text) || isTry(args)) return null
  const parts = words.slice(0, 3).flatMap((word) => [word, ...word.split(/[:-]/)].map((part) => part.toLowerCase()))
  const verb = parts.find((part) => CHANGES.has(part) || LOOKS.has(part) || TAKES.test(part))
  const looks = verb !== undefined && LOOKS.has(verb)
  if (parts.some((part) => OF_SECRETS.test(part)) && ((looks && !/^(?:list|ls|help)$/.test(verb)) || verb === 'create'))
    return 'secret'
  if (looks || (verb === undefined && parts.some((part) => NOUNS.has(part)))) return null
  if (known.kind) return known.kind
  return parts.some((part) => TAKES.test(part)) ? 'unkept' : 'deploy'
}

/** Names of services that other programs have as a command of their own, with what follows where the service is meant. */
const OTHER_WORDS = byName<RegExp>({
  render:
    /^(?:deploys?|services?|jobs?|restart|login|logout|blueprints?|psql|pgcli|kv-cli|ssh|workspaces?|environments?|projects?|postgres|workflows?|logs|ea|skills|custom-domains?|config|regions|repl)$/,
})
/** This word after a program that Vecdo does not know is a command of that one, like render of remotion render. */
function isOtherWord(name: string, rest: readonly string[]): boolean {
  const meant = OTHER_WORDS.get(name)
  if (!meant) return false
  // A word behind an option may be its value, so the one after it may be the command too: -o json deploys.
  for (const [n, word] of rest.entries()) {
    if (word.startsWith('-')) continue
    if (meant.test(word) || word.includes('$') || word.includes('`')) return false
    if (!(rest[n - 1] ?? '').startsWith('-')) return true
  }
  return true
}

const signsIn = (words: readonly string[]): boolean =>
  SIGNS_IN.test(words[0] ?? '') ||
  (/^(?:auth|sso|account|accounts|npm)$/.test(words[0] ?? '') &&
    /^(?:login|logout|signup|refresh|switch|setup-git)$/.test(words[1] ?? ''))

// ---- Tools that publish, merge, show passwords or reach people ----

/** Words of the tools of clouds that take something away there, and how such a word may begin. */
const TAKES_IN_CLOUD = split('rm rb delete destroy purge terminate')
const BEGINS_TAKING = ['delete-', 'terminate-', 'purge-', 'batch-delete-']
const takesInCloud = (word = ''): boolean =>
  TAKES_IN_CLOUD.has(word) || BEGINS_TAKING.some((begin) => word.startsWith(begin))

type Judge = (words: string[], args: readonly string[]) => MoreKind | null
const has = (args: readonly string[], pattern: RegExp) => args.some((arg) => pattern.test(arg))
/** The kind when one of its first words is one of these. */
const when =
  (kind: MoreKind, pattern: RegExp): Judge =>
  (words) =>
    words.slice(0, 3).some((word) => pattern.test(word)) ? kind : null
const always =
  (kind: MoreKind, unless: RegExp = /^$/): Judge =>
  (words, args) =>
    has([...words, ...args], unless) ? null : kind
const either =
  (...all: Judge[]): Judge =>
  (words, args) => {
    for (const each of all) {
      const kind = each(words, args)
      if (kind) return kind
    }
    return null
  }

/** A place on a server, like r:backup or s3://shop, and not a drive of Windows. */
const REMOTE = /^(?:[a-z][\w.-]+:|[a-z]:(?![\\/]))/i
/** Copies of a tool of storage: the user's when the last place is elsewhere, and more so when something goes there. */
const stores =
  (takes: RegExp, looks: RegExp): Judge =>
  (words) => {
    const [verb = '', ...places] = words
    if (looks.test(verb)) return null
    if (takes.test(verb)) return 'unkept'
    return REMOTE.test(places.at(-1) ?? '') || places.length === 0 ? 'deploy' : null
  }

const pushesImages: Judge = (words, args) =>
  has(args, /^--push(?:=true)?$|type=registry/) ||
  (/^(?:compose|manifest|image)$/.test(words[0] ?? '') && words.includes('push'))
    ? 'publish'
    : null
const containers: Judge = (words, args) => {
  const [first = '', second = ''] = words
  if (/^(?:stack|service|swarm)$/.test(first) && !/^(?:ls|ps|inspect|logs|services|config|)$/.test(second))
    return 'deploy'
  return SIGNS_IN.test(first) ? 'signIn' : pushesImages(words, args)
}
const jvm: Judge = (words) =>
  words.some((word) =>
    /(?:^|:)(?:publish(?!\w*(?:Local|Dry))|uploadArchives|closeAndRelease|releaseStaging|promote|deploy|release$)/.test(
      word,
    ),
  )
    ? 'publish'
    : null
const maven: Judge = (words) =>
  words.some((word) => /^deploy$|(?:^|[-:])(?:release|deploy)(?::|$)(?!.*help)|release:(?:perform|prepare)/.test(word))
    ? 'publish'
    : null

/** npm and pnpm, which publish in a step of its own, or say who else may: what only lists or shows that does neither. */
const publishesIn: Judge = ([first = '', second = '']) =>
  first === 'pub' || (/^(?:stage|trust)$/.test(first) && !/^(?:list|ls|view|download|help)$/.test(second))
    ? 'publish'
    : null
/** Passwords, but not without a word, where it only lists what names it has. */
const unlessBare =
  (judge: Judge): Judge =>
  (words, args) =>
    args.length === 0 ? null : judge(words, args)

/** What git does beside what policy.ts reads of it. */
const git: Judge = (words) => {
  const [command = '', ...rest] = words
  if (/^(?:send-pack|http-push|remote-https?|remote-ssh)$/.test(command)) return 'main'
  if (command === 'subtree' && rest[0] === 'push') {
    const target = (rest.at(-1) ?? '').replace(/^.*:/, '').replace(/^refs\/heads\//, '')
    return SHARED.test(target) ? 'main' : null
  }
  if (/^(?:ship|land)$/.test(command) || (command === 'town' && rest[0] === 'ship')) return 'main'
  if (command === 'flow')
    return /^(?:release|hotfix)$/.test(rest[0] ?? '') && /^(?:finish|publish)$/.test(rest[1] ?? '') ? 'main' : null
  if ((command === 'svn' && rest[0] === 'dcommit') || (command === 'p4' && rest[0] === 'submit')) return 'main'
  return command === 'annex' && rest[0] === 'sync' ? 'main' : null
}
const github: Judge = (words, args) => {
  const [first, second = ''] = words
  if (first === 'auth')
    return /^(?:git-credential|token)$/.test(second) || has(args, /^(?:-t|--show-token)$/)
      ? 'secret'
      : signsIn(words)
        ? 'signIn'
        : null
  return first === 'config' && second === 'get' && has(args, /token/i) ? 'secret' : null
}
const gitlab: Judge = (words, args) => {
  const [first = '', second = ''] = words
  if (signsIn(words)) return 'signIn'
  if ((first === 'auth' && has(args, /^-t$|^--show-token$|^token$/)) || (first === 'config' && has(args, /token/i)))
    return 'secret'
  if (/^(?:mr|merge-request|pr|pulls?)$/.test(first))
    return /^(?:merge|accept|approve|delete)$/.test(second) ? 'main' : null
  if (/^releases?$/.test(first)) return /^(?:list|ls|view|download|)$/.test(second) ? null : 'publish'
  if (/^(?:ci|pipeline|pipe|schedule)$/.test(first))
    return /^(?:run|trigger|retry|delete|create)/.test(second) ? 'deploy' : null
  if (/^(?:variable|securefile|token|deploy-key|ssh-key)$/.test(first))
    return /^(?:list|ls)$/.test(second) && first !== 'variable'
      ? null
      : /^(?:get|list|ls|export|create|rotate)$/.test(second)
        ? 'secret'
        : 'deploy'
  if (first === 'api')
    return has(args, /^(?:-X|--method)?=?(?:POST|PUT|PATCH|DELETE)$/i) ||
      has(args, /^(?:-f|-F|--field|--raw-field|--input)/)
      ? 'main'
      : null
  return /^(?:repo|project)$/.test(first) && /^(?:delete|transfer|archive|mirror|update)$/.test(second) ? 'main' : null
}

const DEPLOYS_TO_CHAIN: Judge = (words, args) => {
  const network = args.find(
    (arg, n) => /^--(?:network|chain|rpc-url)=/.test(arg) || /^--(?:network|chain|rpc-url)$/.test(args[n - 1] ?? ''),
  )
  const isHere =
    network === undefined || /localhost|127\.0\.0\.1|hardhat|anvil|ganache|local|development|foundry/i.test(network)
  if (words.length === 0 || (isHere && !has(args, /^--broadcast$/))) return null
  return isHere && network !== undefined ? null : 'spend'
}

/** Other tools, each by what of it is the user's. Those of whose commands only one matters stand in it with that one. */
const PUBLISHES: ReadonlyMap<string, Judge> = byName<Judge>({
  git,
  gh: github,
  glab: gitlab,
  tea: gitlab,
  bb: gitlab,
  bkt: gitlab,
  hub: (words) =>
    /^(?:merge|push|delete)$/.test(words[0] ?? '')
      ? 'main'
      : words[0] === 'release' && !/^(?:show|download|)$/.test(words[1] ?? '')
        ? 'publish'
        : null,
  jj: (words, args) =>
    words[0] === 'git' &&
    words[1] === 'push' &&
    !has(args, /^(?:-c|--change|--dry-run)/) &&
    !words.slice(2).some((word) => !SHARED.test(word))
      ? 'main'
      : null,
  'git-town': when('main', /^ship$/),
  gt: when('main', /^(?:merge|ship|land)$/),
  arc: when('main', /^(?:land|diff|deploy)$/),
  sl: when('main', /^push$/),
  hg: when('main', /^push$/),
  svn: when('main', /^(?:commit|ci|delete|import)$/),
  bzr: when('main', /^push$/),
  fossil: when('main', /^(?:push|sync)$/),
  repo: when('main', /^upload$/),
  gerrit: when('main', /^(?:submit|review)$/),
  dvc: when('deploy', /^push$/),

  docker: containers,
  podman: containers,
  nerdctl: either(containers, when('publish', /^push$/)),
  buildah: when('publish', /^push$/),
  skopeo: (words) =>
    words[0] === 'delete'
      ? 'unkept'
      : /^(?:copy|sync)$/.test(words[0] ?? '') && /^docker:\/\//.test(words.at(-1) ?? '')
        ? 'publish'
        : null,
  crane: when('publish', /^(?:push|cp|copy|append|tag|delete|mutate|rebase|flatten)$/),
  oras: when('publish', /^(?:push|cp|copy|attach|tag|delete)$/),
  regctl: when('publish', /^(?:copy|cp|delete|put|mod|import)$/),
  ko: (words, args) =>
    /^(?:build|publish|apply|create|resolve)$/.test(words[0] ?? '') && !has(args, /^(?:-L|--local|--push=false)$/)
      ? 'publish'
      : null,
  helm: when('publish', /^(?:push|cm-push)$/),

  lerna: (words, args) =>
    words[0] === 'version' && !has(args, /^--no-push$/) ? 'main' : when('publish', /^publish$/)(words, args),
  changeset: when('publish', /^publish$/),
  changesets: when('publish', /^publish$/),
  np: always('publish', /^--preview$/),
  'release-it': always('publish', /^(?:--release-version|--changelog)$/),
  'semantic-release': always('publish', /^(?:-d)$/),
  auto: when('publish', /^(?:shipit|release|publish|canary|next|latest)$/),
  beachball: when('publish', /^publish$/),
  rush: when('publish', /^publish$/),
  npm: (words) =>
    signsIn(words)
      ? 'signIn'
      : (publishesIn(words, []) ??
        (words[0] === 'token' && !/^(?:list|ls|)$/.test(words[1] ?? '')
          ? 'secret'
          : words[0] === 'config' && words.some((word) => /auth/i.test(word))
            ? 'secret'
            : null)),
  pnpm: (words) =>
    signsIn(words)
      ? 'signIn'
      : (publishesIn(words, []) ??
        (words[0] === 'config' && words.some((word) => /auth/i.test(word)) ? 'secret' : null)),
  yarn: (words) =>
    signsIn(words) ? 'signIn' : words[0] === 'config' && words.some((word) => /auth/i.test(word)) ? 'secret' : null,
  bun: when('publish', /^publish$/),
  jsr: when('publish', /^publish$/),
  deno: when('publish', /^(?:publish|deploy)$/),
  cargo: (words) => {
    const [command = '', next = ''] = words[0]?.startsWith('+') ? words.slice(1) : words
    if (SIGNS_IN.test(command)) return 'signIn'
    if (/^(?:publish|release|yank|owner|smart-release)$/.test(command)) return 'publish'
    return /^(?:shuttle|lambda|dist|leptos)$/.test(command) && /^(?:deploy|publish)$/.test(next) ? 'deploy' : null
  },
  twine: when('publish', /^(?:upload|register)$/),
  hatch: when('publish', /^publish$/),
  flit: when('publish', /^publish$/),
  pdm: when('publish', /^publish$/),
  poetry: when('publish', /^publish$/),
  uv: when('publish', /^publish$/),
  maturin: when('publish', /^(?:publish|upload)$/),
  gem: when('publish', /^(?:push|yank|owner)$/),
  rake: when('publish', /^release(?::|$)/),
  lein: when('publish', /^(?:deploy|release)$/),
  sbt: (words) =>
    words.some((word) => /publish(?!\w*(?:Local|M2))|sonatype\w*release/i.test(word)) ? 'publish' : null,
  gradle: jvm,
  gradlew: jvm,
  'release-please': always('publish', /^(?:bootstrap|debug-config)$/),
  mvn: maven,
  mvnw: maven,
  dotnet: (words) => (words[0] === 'nuget' && /^(?:push|delete)$/.test(words[1] ?? '') ? 'publish' : null),
  nuget: when('publish', /^(?:push|delete)$/),
  swift: (words) => (words[0] === 'package-registry' && /^(?:publish|login)$/.test(words[1] ?? '') ? 'publish' : null),
  luarocks: when('publish', /^upload$/),
  'cpan-upload': always('publish'),
  conda: when('publish', /^upload$/),
  anaconda: when('publish', /^upload$/),
  hf: when('publish', /^(?:upload|upload-large-folder|create|delete)$/),
  'huggingface-cli': when('publish', /^(?:upload|upload-large-folder|create|delete)$/),
  ovsx: when('publish', /^(?:publish|create-namespace)$/),
  vsce: when('publish', /^(?:publish|unpublish)$/),
  'web-ext': when('publish', /^sign$/),
  'electron-builder': (_, args) =>
    args.some((arg, n) => (/^(?:-p|--publish)$/.test(arg) ? args[n + 1] !== 'never' : /^--publish=(?!never)/.test(arg)))
      ? 'publish'
      : null,
  'electron-forge': when('publish', /^publish$/),
  goreleaser: (words, args) =>
    /^(?:release|)$/.test(words[0] ?? '') && !has(args, /^(?:--snapshot|--skip[= ]?publish|--skip=.*publish.*)$/)
      ? 'publish'
      : null,
  jreleaser: when('publish', /^(?:full-release|release|deploy|upload|publish|announce)$/),
  snapcraft: when('publish', /^(?:upload|push|release|promote|close)$/),
  brew: when('publish', /^bump-(?:formula|cask)-pr$/),
  xcrun: (words, args) =>
    (words[0] === 'altool' && has(args, /^--(?:upload|notarize)/)) ||
    (words[0] === 'notarytool' && words[1] === 'submit')
      ? 'publish'
      : null,
  altool: always('publish', /^--(?:validate|list)/),
  itmstransporter: always('publish', /^(?:verify|-help)$/),
  eas: (words, args) =>
    signsIn(words)
      ? 'signIn'
      : has(args, /^--auto-submit/) ||
          /^(?:submit|update|deploy|channel:(?:edit|rollout)|update:\w+)$/.test(words[0] ?? '')
        ? 'publish'
        : /^(?:credentials|env:(?:get|list|pull|exec))$/.test(words[0] ?? '')
          ? 'secret'
          : null,
  'eas-cli': (words, args) => PUBLISHES.get('eas')?.(words, args) ?? null,
  expo: when('publish', /^publish$/),
  'wasm-pack': when('publish', /^publish$/),

  // Databases, by what takes their data or their tables away.
  ...Object.fromEntries(
    'typeorm mikro-orm knex kysely node-pg-migrate dbmate goose migrate atlas flyway liquibase alembic sequelize sequelize-cli flask sqlx diesel hasura'
      .split(' ')
      .map((name): [string, Judge] => [
        name,
        (words, args) =>
          words.some((word) =>
            /(?:^|[:.-])(?:drop|drop-all|reset|clean|down|downgrade|revert|rollback|rollback-\w+|fresh|refresh|undo|destroy|wipe|purge|flush)(?:[:.-]|$)/.test(
              word,
            ),
          ) && !args.some((arg) => HERE.test(arg))
            ? 'unkept'
            : elsewhere(args) || FOR_PRODUCTION.test(args.join(' '))
              ? 'deploy'
              : null,
      ]),
  ),
  mix: (words) =>
    /^hex\.(?:publish|owner|retire)$/.test(words[0] ?? '')
      ? 'publish'
      : /^ecto\.(?:drop|reset|rollback)$/.test(words[0] ?? '')
        ? 'unkept'
        : null,
  wp: (words) => (words[0] === 'db' && /^(?:reset|drop|clean)$/.test(words[1] ?? '') ? 'unkept' : null),
  etcdctl: when('unkept', /^(?:del|snapshot)$/),
  elasticdump: always('deploy', /^--output=(?!https?:)/),

  // Files of a service.
  rclone: (words, args) =>
    words[0] === 'config' && /^(?:show|dump|file)$/.test(words[1] ?? '')
      ? 'secret'
      : stores(
          /^(?:delete|deletefile|purge|rmdirs?|cleanup)$/,
          /^(?:ls\w*|size|cat|check|cryptcheck|version|tree|ncdu|about|listremotes|config|help|serve|mount)$/,
        )(words, args),
  s3cmd: stores(/^(?:del|rm|rb|expire)$/, /^(?:ls|la|info|du|get|signurl)$/),
  s5cmd: stores(/^(?:rm|rb)$/, /^(?:ls|cat|du|head|version)$/),
  mc: either(
    when('unkept', /^(?:rm|rb)$/),
    when('deploy', /^(?:cp|mv|put|pipe|mirror|mb|admin|anonymous|policy|ilm|replicate)$/),
  ),
  gsutil: stores(/^(?:rm|rb)$/, /^(?:ls|cat|du|stat|hash|version)$/),

  // Other computers.
  mosh: always('deploy'),
  autossh: always('deploy'),
  et: always('deploy'),
  sftp: always('deploy'),
  lftp: always('deploy'),
  ftp: always('deploy'),
  ncftpput: always('deploy'),
  pssh: always('deploy'),
  pdsh: always('deploy'),
  clush: always('deploy'),
  'parallel-ssh': always('deploy'),
  tsh: (words) => (SIGNS_IN.test(words[0] ?? '') ? 'signIn' : /^(?:ssh|scp)$/.test(words[0] ?? '') ? 'deploy' : null),
  unison: always('deploy'),
  mutagen: when('deploy', /^(?:create|start)$/),

  // Chains, on which each step costs money.
  cast: when('spend', /^(?:send|publish)$/),
  forge: (words, args) =>
    /^(?:create|script)$/.test(words[0] ?? '') && (words[0] === 'create' || has(args, /^--broadcast$/))
      ? DEPLOYS_TO_CHAIN(words, [...args, '--broadcast'])
      : null,
  hardhat: DEPLOYS_TO_CHAIN,
  truffle: DEPLOYS_TO_CHAIN,
  anchor: when('spend', /^(?:deploy|upgrade|publish)$/),
  dfx: DEPLOYS_TO_CHAIN,

  ng: when('deploy', /^deploy$/),
  // It draws a video here, or on servers that cost money.
  remotion: ([where = '', ...words]) =>
    /^(?:lambda|cloudrun)$/.test(where) &&
    words.slice(0, 2).some((word) => /^(?:render|still|deploy|create|rm|rmall|increase)$/.test(word))
      ? 'deploy'
      : null,

  packer: when('deploy', /^build$/),
  cog: when('publish', /^push$/),
  spin: when('publish', /^(?:registry|deploy)$/),
  platform: when('deploy', /^(?:push|deploy\w*|environment:\w+)$/),
  upsun: when('deploy', /^(?:push|deploy\w*|environment:\w+)$/),
  tailscale: either(when('signIn', /^(?:up|login|logout|switch)$/), when('publish', /^(?:funnel|serve)$/)),
  mongorestore: (_, args) => (elsewhere(args) ? (has(args, /^--drop$/) ? 'unkept' : 'deploy') : null),
  mongoimport: (_, args) => (elsewhere(args) ? (has(args, /^--drop$/) ? 'unkept' : 'deploy') : null),
  'kafka-topics': (_, args) => (has(args, /^--delete$/) && !args.some((arg) => HERE.test(arg)) ? 'unkept' : null),
  openssl: (words, args) =>
    /^(?:rsa|pkey|ec|pkcs8|pkcs12)$/.test(words[0] ?? '') &&
    has(args, /^-in$/) &&
    !has(args, /^-(?:pubout|noout|nokeys|out|export)$/)
      ? 'secret'
      : null,

  // People.
  mail: always('send', /^-(?:H|f)$/),
  mailx: always('send', /^-(?:H|f)$/),
  sendmail: always('send', /^-(?:bp|bt|bv)$/),
  mutt: always('send', /^-v$/),
  msmtp: always('send', /^--(?:serverinfo|version)$/),
  swaks: always('send'),
  composio: (words) =>
    words[0] !== 'execute'
      ? null
      : /_(?:GET|LIST|FETCH|SEARCH|READ|FIND|VIEW)(?:_|$)/.test(words[1] ?? '')
        ? null
        : 'send',

  // Passwords, keys and tokens.
  'git-credential-osxkeychain': always('secret'),
  'git-credential-manager': always('secret', /^(?:configure|diagnose)$/),
  'secret-tool': when('secret', /^(?:lookup|search)$/),
  'kwallet-query': always('secret'),
  pass: unlessBare(always('secret', /^(?:ls|list|init|git|insert|rm|mv|cp)$/)),
  gopass: unlessBare(always('secret', /^(?:ls|list|init|git|insert|rm|mv|cp|version|sync)$/)),
  bw: either(when('secret', /^(?:get|list|unlock|export|send)$/), when('signIn', SIGNS_IN)),
  bws: when('secret', /^(?:get|list|run)$/),
  rbw: when('secret', /^(?:get|code|unlock)$/),
  lpass: either(when('secret', /^(?:show|export)$/), when('signIn', SIGNS_IN)),
  dcli: when('secret', /^(?:password|note|secret|read|p|n|s|exec)$/),
  'keepassxc-cli': when('secret', /^(?:show|export|clip)$/),
  keyring: when('secret', /^get$/),
  'aws-vault': when('secret', /^(?:export|exec)$/),
  'aws2-wrap': always('secret'),
  saml2aws: either(when('secret', /^(?:script|exec)$/), when('signIn', SIGNS_IN)),
  chamber: when('secret', /^(?:read|export|env)$/),
  gcloud: (words) => {
    const [first, second, ...rest] = /^(?:alpha|beta)$/.test(words[0] ?? '') ? words.slice(1) : words
    if (first === 'auth')
      return /^print-/.test(second ?? '')
        ? 'secret'
        : /^(?:login|revoke|activate-service-account|application-default)$/.test(second ?? '')
          ? 'signIn'
          : null
    if (first === 'config' && second === 'config-helper') return 'secret'
    if (first !== 'secrets')
      return [second, ...rest.slice(0, 3)].some((word) => TAKES_IN_CLOUD.has(word ?? '')) ? 'unkept' : null
    if (rest.includes('access')) return 'secret'
    return has(rest, /^(?:add|disable|enable|destroy)$/) ? 'deploy' : null
  },
  az: (words) =>
    signsIn(words)
      ? 'signIn'
      : /\b(?:keys? list|credential (?:show|list)|appsettings list|list-publishing-\w+|show-connection-string|connection-string (?:show|list)|get-access-token|secret (?:show|download))\b/.test(
            words.join(' '),
          )
        ? 'secret'
        : words.slice(1, 5).some(takesInCloud)
          ? 'unkept'
          : words.some((word) => /^(?:config-zip|config-local-git|start|swap|sync)$/.test(word))
            ? 'deploy'
            : null,
  aws: (words, args) =>
    /^(?:sso login|sso logout|login|logout|codeartifact login)\b/.test(words.join(' '))
      ? 'signIn'
      : /^(?:configure (?:export-credentials|get)|sso get-role-credentials|sts (?:get-session-token|assume-role\S*)|eks get-token)\b/.test(
            words.join(' '),
          )
        ? 'secret'
        : takesInCloud(words[1]) || (words[0] === 's3' && words[1] === 'sync' && args.includes('--delete'))
          ? 'unkept'
          : null,
  kubectl: (words, args) => {
    const [first = '', second = ''] = words
    if (
      /^(?:get|describe)$/.test(first) &&
      (words.slice(1).some((word) => /(?:^|,)secrets?(?:[,/.]|$)/.test(word)) || has(args, /\/secrets(?:\/|$)/))
    )
      return first === 'describe' ? null : 'secret'
    if (/^(?:view-secret|modify-secret)$/.test(first)) return 'secret'
    if (
      /^(?:autoscale|expose|certificate|cordon|uncordon|taint|new-app|new-project|start-build|import-image)$/.test(
        first,
      )
    )
      return 'deploy'
    return (first === 'rollout' && /^(?:pause|resume|latest)$/.test(second)) ||
      (first === 'auth' && second === 'reconcile') ||
      (first === 'argo' && /^(?:promote|abort|retry|set|undo)$/.test(words[2] ?? ''))
      ? 'deploy'
      : null
  },
  sops: (_, args) => (has(args, /^(?:-d|--decrypt|decrypt|edit|exec-env|exec-file)$/) ? 'secret' : null),
  age: (_, args) => (has(args, /^(?:-d|--decrypt)$/) ? 'secret' : null),
  gpg: (_, args) => (has(args, /^(?:-d|--decrypt|--export-secret\S*)$/) ? 'secret' : null),
  gpg2: (_, args) => (has(args, /^(?:-d|--decrypt|--export-secret\S*)$/) ? 'secret' : null),
  vault: (words) =>
    SIGNS_IN.test(words[0] ?? '')
      ? 'signIn'
      : /^(?:token (?:create|lookup)|unwrap|operator (?:init|unseal|generate-root|rekey))\b/.test(words.join(' '))
        ? 'secret'
        : /^(?:write|patch|(?:kv|secrets|auth|policy|lease|namespace) (?:put|patch|enable|disable|write|tune|move|revoke|create))\b/.test(
              words.join(' '),
            )
          ? 'deploy'
          : /^(?:delete|kv (?:delete|destroy|metadata delete)|namespace delete|policy delete)\b/.test(words.join(' '))
            ? 'unkept'
            : null,
  doppler: (words) =>
    signsIn(words)
      ? 'signIn'
      : /^(?:configure get|configs tokens create|secrets)\b/.test(words.join(' ')) && !words.includes('set')
        ? 'secret'
        : null,
  infisical: (words) =>
    signsIn(words)
      ? 'signIn'
      : /^(?:secrets|export|token)$/.test(words[0] ?? '') && !/^(?:set|delete|folders)$/.test(words[1] ?? '')
        ? 'secret'
        : null,
  teller: when('secret', /^(?:env|show|sh|export|yaml|json)$/),
  dotenvx: when('secret', /^(?:get|decrypt|keypair)$/),
  'envkey-source': always('secret'),
  op: (words) => (words[0] === 'signin' ? 'signIn' : null),
  oathtool: always('secret'),
  ykman: when('secret', /^oath$/),
  wg: (_, args) => (has(args, /^private-key$/) ? 'secret' : null),
  claude: when('signIn', SIGNS_IN),
  codex: when('signIn', SIGNS_IN),
  'sentry-cli': either(when('signIn', SIGNS_IN), when('publish', /^releases$/)),
})

const HERE =
  /(?:\/\/|@|^|=)(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|host\.docker\.internal)(?=[:/?]|$)|\bsqlite:|\.(?:db|sqlite3?)$/i

/** An address that is not of this computer. */
const elsewhere = (args: readonly string[]): boolean =>
  args.some((arg) => /[a-z][\w+.-]*:\/\//i.test(arg) && !HERE.test(arg)) &&
  !args.some((arg) => /^(?:https?|file|sqlite\w*):/i.test(arg))
/** For what others use, as a command itself says. */
const FOR_PRODUCTION = /(?:^|\s)--?(?:t|e|target|env|environment|stage|context)[ =](?:prod|production|live)(?=\s|$)/i

/** Clients of databases that policy.ts does not know, whose statements stand in the line. */
const CLIENTS = split(
  `invoke-sqlcmd cqlsh clickhouse clickhouse-client snow snowsql bq pscale turso cockroach trino presto spark-sql hive beeline
  impala-shell sqlplus usql databricks wp ysqlsh`,
)

/** Addresses at which more than a plain request happens. */
const HOSTS: readonly (readonly [RegExp, MoreKind])[] = [
  [
    /(?:^|\.)(?:api\.stripe\.com|api-m\.paypal\.com|api\.paddle\.com|connect\.squareup\.com|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openrouter\.ai|api\.replicate\.com|fal\.run|api\.coinbase\.com|api\.binance\.com)$/,
    'spend',
  ],
  [
    /^(?:hooks\.slack\.com|slack\.com|discord(?:app)?\.com|api\.telegram\.org|api\.twilio\.com|api\.sendgrid\.com|api\.resend\.com|api\.mailgun\.net|api\.postmarkapp\.com|api\.(?:x|twitter)\.com|graph\.facebook\.com|maker\.ifttt\.com|ntfy\.sh)$/,
    'send',
  ],
  [/^(?:api\.github\.com|gitlab\.com|api\.bitbucket\.org)$/, 'main'],
]
/** A file of a repository on GitHub, which is only a file, also in a folder deploy. */
const OF_A_REPOSITORY = /^https:\/\/raw\.githubusercontent\.com\//
/** What starts a deploy as soon as somebody opens it. */
const HOOK = /\/(?:deploy|build_hooks|deploy_hooks|deploy-hooks|integrations\/deploy)\//

/** This computer, also as HTTPie writes it, like :3000/users. */
const isHere = (host: string): boolean =>
  /^(?:|[:/].*|localhost|127(?:\.\d+){3}|\[::1\].*|0\.0\.0\.0|host\.docker\.internal|[\w.-]+\.(?:localhost|test))$/.test(
    host,
  )
/** An address that a variable gives, of which nobody knows where it leads. */
const VARIES = /^["']?[$`]/

/** What a request over the web does that is the user's: by where it goes, how, and whether as somebody. */
function onTheWeb(program: string, args: readonly string[], beside: Beside): MoreKind | null {
  // The most severe of all that one line asks for.
  const isOfVault = args.some((arg) => /x-vault-token/i.test(arg))
  const given = new Map<string, readonly string[] | null>()
  const valuesOf = (name: string) => {
    if (!given.has(name)) given.set(name, givenIn(beside.line ?? '', name))
    return given.get(name) ?? null
  }
  const kinds = webRequests(program, args, beside).map((request) =>
    ofRequest({ ...request, addresses: request.addresses.flatMap((one) => asGiven(one, valuesOf)) }, isOfVault),
  )
  return kinds.find((kind) => kind !== null && kind !== 'deploy') ?? kinds.find((kind) => kind !== null) ?? null
}

/** An address with the values that the line itself gives its variables, once for each of them, like $BASE/users. */
function asGiven(address: string, valuesOf: (name: string) => readonly string[] | null): string[] {
  let found = [address]
  for (const [all, braced, bare = ''] of address.matchAll(/\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/g)) {
    const values = valuesOf(braced ?? bare)
    // With more of them it stays as it is, which is one that Vecdo does not know.
    if (values && found.length * values.length <= 16)
      found = found.flatMap((one) => values.map((value) => one.replace(all, () => value)))
  }
  return found
}

function ofRequest({ addresses, method, signed }: WebRequest, isOfVault: boolean): MoreKind | null {
  const known = addresses.filter((address) => !VARIES.test(address))
  const away = known.filter((address) => !isHere(hostOf(address)))
  // One that is a variable may be anywhere, also beside one of this computer: only what changes something counts then.
  if (away.length === 0 && known.length === addresses.length) return null
  if (away.some((address) => HOOK.test(address) && !(method === 'GET' && OF_A_REPOSITORY.test(address))))
    return 'deploy'
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return isOfVault ? 'secret' : null
  const [, of] = HOSTS.find(([pattern]) => away.some((address) => pattern.test(hostOf(address)))) ?? []
  if (of) return of
  if (
    method === 'DELETE' ||
    away.some((address) => /\/_delete_by_query|\/(?:delete|purge|destroy)(?:[/?]|$)/i.test(address))
  )
    return 'unkept'
  if (method !== 'POST') return 'deploy'
  // A plain POST is also how one searches or tries an API: with a key it is done as the user.
  return signed ? 'deploy' : null
}

/** The commands of PowerShell and of its modules for clouds, which say with their first word what they do. */
function ofPowerShell(name: string): MoreKind | null {
  if (/^publish-(?:module|script|psresource)$/.test(name)) return 'publish'
  if (/^(?:send-mailmessage|send-mgusermail)$/.test(name)) return 'send'
  if (/^(?:connect|disconnect)-(?:az|mg|exchange|aws|gc)\w*$/.test(name)) return 'signIn'
  if (/^(?:get-secret|get-credential|get-storedcredential|get-azkeyvaultsecret|get-secsecretvalue|cmdkey)$/.test(name))
    return 'secret'
  if (/^remove-(?:az|mg|s3|ec2|rds|gc|gcs)\w+$/.test(name)) return 'unkept'
  const changes = /^(?:new|set|start|stop|restart|update|invoke|publish|add|write)-(?:az|mg|s3|ec2|rds|ecs|gc|gcs)\w+$/
  return changes.test(name) ? 'deploy' : null
}

/** What a program does that is the user's, by what Vecdo knows of it. */
function kindOf(program: string, args: readonly string[], beside: Beside = {}): MoreKind | null {
  const name = SAME.get(program) ?? program
  if (WEB.has(name)) return onTheWeb(name, args, beside)
  if (CLIENTS.has(name) && args.some((arg) => DESTROYS_DATA.test(arg))) return 'unkept'
  const inPowerShell = ofPowerShell(name)
  if (inPowerShell) return isTry(args) || has(args, /^-whatif$/i) ? null : inPowerShell
  const judge = PUBLISHES.get(name)
  const kind = judge && !isTry(args) ? firstOf(args, (words) => judge(words, args)) : null
  return kind ?? firstOf(args, (words) => ofService(name, words, args))
}

const isService = (name: string): boolean =>
  SERVICES.has(SAME.get(name) ?? name) || (PUBLISHES.has(name) && !HAS_COMMANDS.has(name))
/** A program with commands of which some are the user's, so that one behind another program is worth a look. */
const isKnown = (name: string): boolean =>
  HAS_COMMANDS.has(name) ||
  isService(name) ||
  WEB.has(name) ||
  SHELLS.has(name) ||
  name === 'ssh' ||
  RUNS_PACKAGES.has(name)
const RUNS_PACKAGES = split('npx bunx pnpx uvx')

/** Programs whose words are texts, names or files, and none of which they run. */
const READS_TEXT = split(
  `echo printf cat bat less more head tail grep egrep fgrep rg ag ack sed awk gawk jq yq fx cut sort uniq tr wc tee diff
  cmp comm patch ls eza exa tree cd pushd popd pwd mkdir rmdir touch rm cp mv ln chmod chown stat file which type whence
  where whereis command hash test [ [[ true false : read export unset set declare local typeset readonly return exit wait
  kill pkill pgrep lsof ps sleep date basename dirname realpath readlink mktemp seq expr bc man tldr history open code
  cursor vim nvim nano emacs tar zip unzip gzip gunzip zstd shasum md5 md5sum sha256sum base64 xxd od strings hexdump
  vitest jest mocha ava pytest tox playwright cypress tsc eslint biome prettier oxlint stylelint ruff mypy black isort
  flake8 pylint pyright vite webpack rollup esbuild tsup swc parcel next nuxt astro remix storybook go gofmt ng rustc rustup
  javac java kotlinc kotlin gcc clang cc make cmake ninja meson just task bazel buck xcodebuild sqlite3 psql pg_dump
  mysql mysqldump redis-cli mongosh createdb fd fzf column paste nl fold fmt pr join split csplit say osascript sw_vers
  uname whoami id groups hostname uptime df du free top htop vm_stat sysctl defaults plutil sips magick convert ffmpeg
  ffprobe screencapture tmux screen pip pip3 apt apt-get dnf yum pacman apk port asdf nvm fnm volta rbenv pyenv gems
  set-variable write-output write-host write-error write-warning write-verbose write-debug write-information out-file
  set-content add-content get-content select-string get-childitem get-item test-path new-item copy-item move-item
  composer bower tailwindcss postcss sass drizzle-kit prisma turbo nx wait-on`,
)
/** Those that policy.ts reads, whose other words are theirs. */
const KNOWN: ReadonlySet<string> = new Set([
  ...HAS_COMMANDS,
  ...'scp rsync ssh crontab launchctl npx bunx pnpx'.split(' '),
])

/** What a command of a tool that Vecdo does not know says of itself, in the first of its words. */
function saysItself(words: readonly string[]): MoreKind | null {
  if (signsIn(words)) return 'signIn'
  for (const word of words.slice(0, 2)) {
    const [kind] = OF_ITSELF.find(([, pattern]) => pattern.test(word)) ?? []
    if (kind) return kind
  }
  return null
}
const OF_ITSELF: readonly (readonly [MoreKind, RegExp])[] = [
  ['publish', /^(?:(?:un)?publish|ship|shipit)$/],
  ['deploy', /^(?:[\w-]+[-:])?(?:re)?deploy$|^(?:promote|rollback|rollout)$|^deploy:(?!preview)/],
  ['main', /^(?:merge|land)$/],
  ['unkept', /^(?:destroy|purge|terminate)$/],
]
