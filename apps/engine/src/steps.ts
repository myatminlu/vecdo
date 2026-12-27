import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import type { Aside } from '@vecdo/protocol'
import { ASSIGNMENT, type Call, callsIn, type Dialect, withoutShell } from './shell.ts'

// Whether two command lines do the same, for what waits for the user (around-aside.ts) and for what was tried in the
// guard (tried.ts), as the engine tells it by their words, their folder and their files. In other words it cannot tell.

/** One program of a line. */
export interface Step {
  /** The folder that it runs in, as far as the line says it. `null`: neither the line nor the CLI says it. */
  at: string | null
  /** Its words as one text, without the variables before them and the files of < and >. */
  call: string
  /** The variables that are set for it, as one text. */
  variables: string
  /** What goes into it, from a file, a heredoc or the program before a pipe, as one text. */
  input: string
  /** The files that it writes with > or >>, or as tee, but for those that keep nothing. */
  outputs: string[]
}

/** What stands around a command to see less of it or how it ended, and is not what an agent wants to run. */
const AROUND = new Set('cd echo printf true false tail head grep tee sleep exit wait'.split(' '))
const nameOf = ({ call }: Step) => call.split('\0', 1)[0] ?? ''
const isAround = (step: Step) => AROUND.has(nameOf(step))
/** What does nothing but show words or files: what it writes them to is all that it does. */
const onlyPrints = (step: Step) => isAround(step) || nameOf(step) === 'cat' || step.call === ''
/** What changes something or may, and is not only there to see less of the others. */
const counts = (step: Step) => !isAround(step) || step.outputs.length > 0

/** What takes a shell to another folder, and back to the one before, in sh and in PowerShell. */
const GOES = new Set('cd chdir pushd set-location sl push-location'.split(' '))
const GOES_BACK = new Set(['popd', 'pop-location'])
/** What runs words or a file in the same shell, which may take it to another folder too. */
const RUNS_HERE = new Set(['eval', 'source', '.'])

/** Where a shell stands while the calls of a line run, as far as their words say it. `null`: they do not. */
class Standing {
  at: string | null
  readonly #before: (string | null)[] = []

  constructor(at: string | null) {
    this.at = at
  }

  /** Whether a call only takes the shell to another folder, where it stands from then on. */
  goes(words: string[]): boolean {
    const [name = '', ...rest] = /^(builtin|command)$/.test(words[0] ?? '') ? words.slice(1) : words
    const program = name.toLowerCase()
    if (GOES_BACK.has(program)) {
      this.at = this.#before.pop() ?? null
      return true
    }
    if (!GOES.has(program)) return false
    // Alone, cd goes to the home folder, and pushd to the one before, as cd - does.
    const to = rest.find((word) => word === '-' || !word.startsWith('-')) ?? (program === 'cd' ? '~' : '-')
    if (program.startsWith('push')) this.#before.push(this.at)
    this.at = to === '-' ? null : folderFrom(this.at, to)
    return true
  }
}

/** How many variables are set before the program of a call. */
const variablesIn = (words: string[]) => {
  const first = words.findIndex((word) => !ASSIGNMENT.test(word))
  return first === -1 ? 0 : first
}

/** Where nothing is kept, or read from. */
const isNothing = (file: string) => /^(\/dev\/null|nul|\$null)$/i.test(file)

/** The programs of a line. None: Vecdo cannot read it. */
export function readCalls(command: string, dialect: Dialect): Call[] {
  try {
    return callsIn(withoutShell(command), dialect)
  } catch {
    return []
  }
}

/**
 * The programs of a line, in the same words however an agent wrote the way to their folder, like `cd <folder> &&` before
 * them or `git -C <folder>`. `base`: where the line runs, `null` when nobody says it.
 */
export function stepsOf(command: string, base: string | null, dialect: Dialect = 'sh'): Step[] {
  const shell = new Standing(base === null ? null : realOf(base))
  const calls = readCalls(command, dialect)
  // A line that Vecdo cannot read is the same only word for word.
  if (calls.length === 0) return [{ at: shell.at, call: command.trim(), variables: '', input: '', outputs: [] }]
  const steps: Step[] = []
  for (const { words: all, inputs = [], outputs = [], stdin, piped, producer } of calls) {
    // The files stand after the other words, wherever the line has them (`asRun` in shell.ts).
    const own = all.slice(0, all.length - inputs.length - outputs.length)
    const variables = variablesIn(own)
    const words = own.slice(variables)
    const step = {
      variables: own.slice(0, variables).join('\0'),
      input: [...inputs.filter((file) => !isNothing(file)), stdin, piped ? (producer?.words.join('\0') ?? '|') : '']
        .filter(Boolean)
        .join('\0'),
      outputs: outputs.filter((file) => !isNothing(file)),
    }
    if (shell.goes(words)) continue
    const { at } = shell
    if (words[0] === 'git' && words[1] === '-C' && words[2])
      steps.push({ ...step, at: folderFrom(at, words[2]), call: ['git', ...words.slice(3)].join('\0') })
    else if (words[0] === 'tee') {
      const files = words.slice(1).filter((word) => !word.startsWith('-') && !isNothing(word))
      const call = words.filter((word, n) => n === 0 || word.startsWith('-')).join('\0')
      steps.push({ ...step, at, call, outputs: [...files, ...step.outputs] })
    } else steps.push({ ...step, at, call: words.join('\0') })
  }
  return steps
}

/**
 * Whether the shell may stand in another folder than this one after a line that began in it, also when only a part of the
 * line ran. One that Vecdo cannot read may do that too.
 */
export function mayLeave(command: string, folder: string, dialect: Dialect = 'sh'): boolean {
  const calls = readCalls(command, dialect)
  const root = realOf(folder)
  const shell = new Standing(root)
  const leaves = ({ words: all }: Call) => {
    const words = all.slice(variablesIn(all))
    return RUNS_HERE.has(words[0] ?? '') || (shell.goes(words) && shell.at !== root)
  }
  return calls.length === 0 ? command.trim() !== '' : calls.some(leaves)
}

/**
 * Whether a line does all that an earlier one did, whatever else it does, for what must not be done now. So a file that
 * keeps what a program prints makes no other step of it, nor do variables, and neither does an input that only one of
 * the two has, nor a folder that nobody says.
 */
export function doesAllOf(steps: Step[], earlier: Step[]): boolean {
  const deeds = [(step: Step) => !onlyPrints(step), counts].map((is) => earlier.filter(is))
  const wanted = deeds.find(({ length }) => length > 0) ?? earlier
  const isIn = (one: Step) =>
    steps.some(
      ({ at, call, input, outputs }) =>
        (at === null || one.at === null || at === one.at) &&
        call === one.call &&
        (input === '' || one.input === '' || input === one.input) &&
        (!onlyPrints(one) || one.outputs.every((file) => outputs.includes(file))),
    )
  return wanted.length > 0 && wanted.every(isIn)
}

/**
 * Whether a line that ran shows how another one ends, for what is told of it: in the same folder, with the same variables
 * and input, and with every file that the other one writes. It may have kept what was printed in one more. One whose
 * folder nobody says shows nothing.
 */
export function isTryOf(ran: Step[], asked: Step[]): boolean {
  if (asked.some(({ at }) => at === null)) return false
  const deeds = asked.filter(counts)
  if (deeds.length === 0) return asked.length > 0 && JSON.stringify(ran) === JSON.stringify(asked)
  return deeds.every((one) =>
    ran.some(
      ({ at, call, variables, input, outputs }) =>
        at === one.at &&
        call === one.call &&
        variables === one.variables &&
        input === one.input &&
        one.outputs.every((file) => outputs.includes(file)),
    ),
  )
}

/**
 * Whether a line ends well only when each of its programs did: they are joined by && alone. After a pipe, ; or || the
 * end of one of them is hidden.
 */
export function endsAsOne(command: string): boolean {
  const bare = withoutShell(command)
    .trim()
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"|\\./gs, '""')
  return !/[;|`(\n]|(?:^|&&)\s*!\s|(?:^|[^&>])&(?![&>])/.test(bare)
}

/**
 * What the engine can say of how a line ended that it saw end: nothing where its words hide that one of its programs
 * failed, or where it seems to have been stopped although it ended well.
 */
export const endOf = (command: string, ok: boolean, stopped = false): Aside['ended'] =>
  !ok ? 'failed' : stopped || !endsAsOne(command) ? undefined : 'well'

/**
 * Where a way leads from a folder. From one that nobody says, only a whole path leads somewhere that is known, and what
 * the shell puts in for a variable or another command, like cd "$WHERE", nobody says either.
 */
function folderFrom(from: string | null, way: string): string | null {
  const path = way.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, () => homedir())
  if (/[$`%]/.test(path)) return null
  if (isAbsolute(path)) return realOf(path)
  return from === null ? null : realOf(resolve(from, path))
}

/** A folder as the system has it, so that no link makes another one of it. */
export function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}
