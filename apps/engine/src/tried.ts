import type { TriedInGuard } from '@vecdo/protocol'
import { ASSIGNMENT, type Call, callsIn, type Dialect, programOf, withoutShell } from './shell.ts'

// What the agent of a task ran in the guard, and how it ended, as the engine saw it itself: before somebody is asked to
// let a command run outside the guard, it was tried in it, as the owner asked on 2026-12-26. An agent often takes the
// guard for the reason before it tried, like from an old note, and then its task waits for a yes that nothing needs.
// What an agent says of it counts nowhere. Nothing here allows anything: a command that failed is only asked about, by
// whoever is asked anyway, and Vecdo itself never runs one a second time.

/** As many commands of a chat are remembered, the newest, and so many chats. */
const MOST_STEPS = 200
const MOST_CHATS = 200
/** How often agents are told in one turn to try something in the guard first. Then it is asked as it is. */
export const MOST_TOLD = 5
/** Of what a command printed, only its end is looked at, and so much of a line is shown. */
const MOST_PRINTED = 64_000
const MOST_SAID = 300

interface Step {
  /** Its programs with their arguments, each as one text. */
  calls: string[]
  /** `refused`: it did not run, because somebody or a rule said no when it was about to. */
  state: 'runs' | 'refused' | 'blocked' | 'failed' | 'ran'
  said: string | null
}

/** What the engine knows of a command in the guard, before it is asked to run outside of it. */
export type Trial = TriedInGuard | { state: 'refused' }

export class Tried {
  /** The steps of each chat by the id of their tool, the newest last. */
  readonly #chats = new Map<string, Map<string, Step>>()
  /** The commands that agents were told to try first, by turn. */
  readonly #told = new Map<string, Set<string>>()

  /** A command is about to run in the guard, or `refused`. `tool`: the id of its step, by which its end is found. */
  begins(chatId: string, tool: string, command: string, dialect: Dialect = 'sh', refused = false): void {
    const steps = newest(this.#chats, chatId, () => new Map<string, Step>(), MOST_CHATS)
    steps.delete(tool)
    steps.set(tool, { calls: callsOf(command, dialect), state: refused ? 'refused' : 'runs', said: null })
    for (const old of steps.keys()) {
      if (steps.size <= MOST_STEPS) break
      steps.delete(old)
    }
  }

  /**
   * How a command ended, with what it printed. One that did not begin here did not run in the guard. `hide`: takes
   * passwords and keys out of a line, before it is cut, so that no half of one is left.
   */
  ended(chatId: string, tool: string, ok: boolean, printed: string, hide = (line: string) => line): void {
    const step = this.#chats.get(chatId)?.get(tool)
    if (step?.state !== 'runs') return
    // Not the line that the cut goes through.
    const end = printed.length > MOST_PRINTED ? printed.slice(-MOST_PRINTED).replace(/^[^\n]*/, '') : printed
    const lines = plain(end)
      .split('\n')
      .map((line) => line.trim())
    const byGuard = lines.findLast((line) => STOPPED.test(line) || (!ok && MAY_BE_STOPPED.test(line)))
    step.state = byGuard ? 'blocked' : ok ? 'ran' : 'failed'
    step.said = short(hide(byGuard ?? lines.findLast(Boolean) ?? ''))
  }

  /** What is known of a command, by the last time that all of its programs ran in one line there. */
  of(chatId: string, command: string, dialect: Dialect = 'sh'): Trial {
    const asked = callsOf(command, dialect)
    const own = asked.filter((call) => !isAround(call))
    const isIn = (calls: string[]) =>
      own.length > 0 ? own.every((call) => calls.includes(call)) : calls.join('\n') === asked.join('\n')
    const step = [...(this.#chats.get(chatId)?.values() ?? [])].findLast(({ calls }) => isIn(calls))
    if (!step) return { state: 'untried', said: null }
    return step.state === 'refused' ? { state: 'refused' } : { state: step.state, said: step.said }
  }

  /**
   * Whether an agent is told now to try a command in the guard, or to look at how it ended there: once for each command
   * of a turn, and a few times in all, so that it never goes around in circles. After that it is asked as it is.
   */
  isNew(turnId: string, command: string, dialect: Dialect = 'sh'): boolean {
    const told = newest(this.#told, turnId, () => new Set<string>(), MOST_CHATS)
    const line = callsOf(command, dialect).join('\n')
    if (told.has(line) || told.size >= MOST_TOLD) return false
    told.add(line)
    return true
  }
}

/** The value of a key, made when it is missing, which is the newest from now on. The oldest go beyond `most`. */
function newest<T>(all: Map<string, T>, key: string, make: () => T, most: number): T {
  const value = all.get(key) ?? make()
  all.delete(key)
  all.set(key, value)
  for (const old of all.keys()) {
    if (all.size <= most) break
    all.delete(old)
  }
  return value
}

/** What stands around a command to see less of it or how it ended, and is not what an agent wants to run. */
const AROUND = new Set([
  'cd',
  'echo',
  'printf',
  'true',
  'false',
  'tail',
  'head',
  'grep',
  'tee',
  'sleep',
  'exit',
  'wait',
])
export const isAround = (call: string) => AROUND.has(call.split('\0', 1)[0] ?? '')

function callsOf(command: string, dialect: Dialect): string[] {
  const calls = readCalls(command, dialect)
  // A line that Vecdo cannot read is the same only word for word.
  return calls ? calls.map(({ words }) => words.join('\0')) : [command.trim()]
}

function readCalls(command: string, dialect: Dialect): Call[] | null {
  try {
    const calls = callsIn(withoutShell(command), dialect)
    return calls.length > 0 ? calls : null
  } catch {
    return null
  }
}

/** What a command prints when a guard stopped it, as the systems, the tools and the filter of Docker say it. */
const STOPPED = new RegExp(
  [
    'operation not permitted|read-only file system|\\b(EPERM|EROFS)\\b|0xc0000022',
    // What macOS says of the services that are closed in it: the Simulator, Shortcuts, and opening another app.
    'connection became invalid|communicate with a helper application|failed with error -54',
    "cannot connect to the docker daemon|connect to the docker api|vecdo's (data |minimum )?guard",
  ].join('|'),
  'i',
)
/** The same of one that failed, where the words may also come from something else. */
const MAY_BE_STOPPED =
  /permission denied|not permitted|\bEACCES\b|sandbox|access is denied|requires elevation|could not resolve host|no such host is known|\b(ENOTFOUND|EAI_AGAIN)\b/i

/** Words of a terminal without its colours and other signs that nobody sees. */
const plain = (text: string) =>
  text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: these are what is taken out
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\p{Cc}\p{Cf}]/gu, (sign) => (sign === '\n' || sign === '\t' ? sign : ''))

const short = (line: string): string | null =>
  line.length > MOST_SAID ? `${line.slice(0, MOST_SAID - 1)}…` : line || null

const split = (words: string) => new Set(words.split(/\s+/))
/**
 * What no guard lets run, so that trying it says nothing: what asks the system to run something, the Simulator and
 * Shortcuts. And Homebrew, which stops halfway in a guard.
 */
const NOT_TRIED = split('simctl shortcuts osascript launchctl open brew')
/** The same where the task has no Docker through Vecdo's filter. */
const ENGINES = split('docker docker-compose podman podman-compose nerdctl colima limactl orb')
/** What only starts another program after it. */
const BEFORE_PROGRAM = split('sudo env command exec time nice nohup')

/** Whether a command is asked about without a try in the guard, as far as its line says it. `docker`: it works there. */
export function skipsTrial(
  command: string,
  { docker, dialect = 'sh' }: { docker: boolean; dialect?: Dialect },
): boolean {
  return (readCalls(command, dialect) ?? []).some(({ words }) => {
    const [name = '', ...args] = words.slice(
      words.findIndex((word) => !ASSIGNMENT.test(word) && !word.startsWith('-') && !BEFORE_PROGRAM.has(word)),
    )
    const program = programOf(name)
    return (
      NOT_TRIED.has(program) || (program === 'xcrun' && args.includes('simctl')) || (!docker && ENGINES.has(program))
    )
  })
}
