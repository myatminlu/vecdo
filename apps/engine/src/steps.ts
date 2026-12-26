import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { ASSIGNMENT, type Call, callsIn, type Dialect, withoutShell } from './shell.ts'

// Whether two command lines do the same, for what waits for the user (around-aside.ts) and for what was tried in the
// guard (tried.ts), as the engine tells it by their words, their folder and their files. In other words it cannot tell.

/** One program of a line. */
export interface Step {
  /** The folder that it runs in, as far as the line says it. */
  at: string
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

/** Where nothing is kept, or read from. */
const isNothing = (file: string) => /^(\/dev\/null|nul|\$null)$/i.test(file)

/**
 * The programs of a line, in the same words however an agent wrote the way to their folder, like `cd <folder> &&` before
 * them or `git -C <folder>`. `base`: where the line runs.
 */
export function stepsOf(command: string, base: string, dialect: Dialect = 'sh'): Step[] {
  let at = realOf(base)
  let calls: Call[]
  try {
    calls = callsIn(withoutShell(command), dialect)
  } catch {
    calls = []
  }
  // A line that Vecdo cannot read is the same only word for word.
  if (calls.length === 0) return [{ at, call: command.trim(), variables: '', input: '', outputs: [] }]
  const steps: Step[] = []
  for (const { words: all, inputs = [], outputs = [], stdin, piped, producer } of calls) {
    // The files stand after the other words, wherever the line has them (`asRun` in shell.ts).
    const own = all.slice(0, all.length - inputs.length - outputs.length)
    const first = own.findIndex((word) => !ASSIGNMENT.test(word))
    const words = first === -1 ? own : own.slice(first)
    const step = {
      variables: own.slice(0, Math.max(first, 0)).join('\0'),
      input: [...inputs.filter((file) => !isNothing(file)), stdin, piped ? (producer?.words.join('\0') ?? '|') : '']
        .filter(Boolean)
        .join('\0'),
      outputs: outputs.filter((file) => !isNothing(file)),
    }
    if (words[0] === 'cd') at = words[1] ? realOf(resolve(at, words[1])) : at
    else if (words[0] === 'git' && words[1] === '-C' && words[2])
      steps.push({ ...step, at: realOf(resolve(at, words[2])), call: ['git', ...words.slice(3)].join('\0') })
    else if (words[0] === 'tee') {
      const files = words.slice(1).filter((word) => !word.startsWith('-') && !isNothing(word))
      const call = words.filter((word, n) => n === 0 || word.startsWith('-')).join('\0')
      steps.push({ ...step, at, call, outputs: [...files, ...step.outputs] })
    } else steps.push({ ...step, at, call: words.join('\0') })
  }
  return steps
}

/**
 * Whether a line does all that an earlier one did, whatever else it does, for what must not be done now. So a file that
 * keeps what a program prints makes no other step of it, nor do variables, and neither does an input that only one of
 * the two has.
 */
export function doesAllOf(steps: Step[], earlier: Step[]): boolean {
  const deeds = [(step: Step) => !onlyPrints(step), counts].map((is) => earlier.filter(is))
  const wanted = deeds.find(({ length }) => length > 0) ?? earlier
  const isIn = (one: Step) =>
    steps.some(
      ({ at, call, input, outputs }) =>
        at === one.at &&
        call === one.call &&
        (input === '' || one.input === '' || input === one.input) &&
        (!onlyPrints(one) || one.outputs.every((file) => outputs.includes(file))),
    )
  return wanted.length > 0 && wanted.every(isIn)
}

/**
 * Whether a line that ran shows how another one ends, for what is told of it: in the same folder, with the same variables
 * and input, and with every file that the other one writes. It may have kept what was printed in one more.
 */
export function isTryOf(ran: Step[], asked: Step[]): boolean {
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

/** A folder as the system has it, so that no link makes another one of it. */
export function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}
