import { basename } from 'node:path'
import { leadIn } from './line-leads.ts'
import { callsOf, getsToRun, isOwnStarter, type Language, looksInto, textInto, unseenIn } from './line-runs.ts'
import { mayBecomeMore, startedBy } from './line-starts.ts'
import { type Call, ownWords, programOf } from './shell.ts'

// What a command line runs on another computer through ssh, for its reader (line-files.ts).
//
// Nobody here sees a file that lies there. It may be another one than the agent copied: the copy may have failed, the file
// here may have changed since, somebody else may have written it, or it only has the same name. So a script counts as seen
// only in two ways, in which none of that matters. Its text goes from here with the line itself, into the input of a shell
// there. Or the computer there compares the file with what was copied, in the same line and right before it runs, so that
// another file runs nothing (`proofOf`). All else that runs there is named as not shown (line-runs.ts), and its agent hears
// how to write it so that it is seen.

/** A copy that a task made on another computer, by what the engine saw itself (own-there.ts). */
export interface Copy {
  /** The file here that it was made of, by its whole path. */
  file: string
  /** The SHA-256 of what was copied. */
  sum: string
}

/** A file here whose text goes to another computer. */
export interface Goes {
  host: string
  /** In which language it runs there, or `null` for data. */
  runs: Language | null
  /** What its reader is told of that, beside its name. */
  as: string
  /** What the text here has to be, so that it is the one there. */
  sum?: string
}

/** What a line does on one other computer. */
export interface There {
  host: string
  /** `name`: as the line says it, from the folder where it is then. */
  files: (Goes & { name: string })[]
  /** What runs there and cannot be shown. */
  hidden: string[]
}

/** A call of ssh by its words. */
interface Asked {
  host: string
  /** The line that runs there, '' for a shell. */
  line: string
  /** Its words up to the host. */
  start: readonly string[]
  /** Vecdo knows each option as one that only says how to connect. */
  known: boolean
  /** This computer puts a value or other words into it before it goes, where that may be a command for the shell there. */
  filled: boolean
}

/** Letters of options of ssh after which a value stands, and those that only say how to connect. */
const VALUED = new Set('BbcDEeFIiJLlmOoPpQRSWw')
const CONNECTS = new Set('46aCiklnopqTtvx')
/** The settings of -o of that kind. */
const SETTINGS = new Set([
  ...['BatchMode', 'ConnectTimeout', 'ConnectionAttempts', 'LogLevel', 'RequestTTY'],
  ...['ServerAliveInterval', 'ServerAliveCountMax', 'StrictHostKeyChecking'],
])

/** Who works as another user has other settings of ssh, by which the same name may be another computer. */
const AS_OTHER = new Set(['sudo', 'doas'])

/** What a call of ssh asks for, `null` for every other call and one that names no computer. */
export function askedThere(call: Call): Asked | null {
  const all = ownWords(call)
  const started = startedBy(all)
  const [program = '', ...words] = started.words
  if (programOf(program) !== 'ssh') return null
  const by = started.by.map(programOf)
  const before = { words: all.slice(0, all.length - started.words.length), stdin: '' }
  const isAsHere = !by.some((each) => AS_OTHER.has(each)) && leadIn(before, false) === undefined
  let known = program === 'ssh' && isAsHere
  let at = 0
  for (; words[at]?.startsWith('-') && words[at] !== '--'; at++) {
    const letters = [...(words[at] ?? '').slice(1)]
    const valued = letters.findIndex((letter) => VALUED.has(letter))
    // What follows such a letter is its value, in the same word or in the next one.
    const value = valued < 0 ? '' : letters.slice(valued + 1).join('') || (words[++at] ?? '')
    const options = valued < 0 ? letters : letters.slice(0, valued + 1)
    if (!options.every((letter) => CONNECTS.has(letter))) known = false
    if (options.at(-1) === 'o' && !SETTINGS.has(value.split('=')[0] ?? '')) known = false
  }
  if (words[at] === '--') at++
  const host = words[at]
  if (host === undefined) return null
  const start = [program, ...words.slice(0, at + 1)]
  const rest = words.slice(at + 1)
  const filled = by.includes('xargs') || rest.some((word) => call.literal?.get(word) === false)
  return {
    ...{ host, line: rest.join(' '), start, filled },
    known: known && isPlain(host) && !mayBecomeMore([...started.before, ...start], call),
  }
}

/** Whether a word is only itself to every shell: letters, digits and a few signs. */
export const isPlain = (word: string): boolean =>
  word !== '' && [...word].every((letter) => isLetter(letter) || '._-:/=@,+%'.includes(letter))

const isLetter = (letter: string): boolean =>
  (letter >= 'a' && letter <= 'z') || (letter >= 'A' && letter <= 'Z') || (letter >= '0' && letter <= '9')

/**
 * What has to stand in front of a command there, so that it runs only while the file is what was copied. Vecdo tells its
 * agents to write exactly this, and knows it again letter by letter.
 */
export const proofOf = (path: string, { sum }: Pick<Copy, 'sum'>, quote: '"' | "'" = '"'): string =>
  `echo ${quote}${sum}  ${path}${quote} | sha256sum -c --status && `

/** What follows such a proof in a line there, `null` where it does not begin with one. */
export function afterProof(line: string, path: string, copy: Pick<Copy, 'sum'>): string | null {
  const proof = (['"', "'"] as const).map((quote) => proofOf(path, copy, quote)).find((each) => line.startsWith(each))
  return proof === undefined ? null : line.slice(proof.length)
}

/** The copy of a file at a place on another computer, `null` for a file that Vecdo did not see being copied. */
export type CopyOf = (host: string, path: string) => Copy | null

/** What a line does on other computers, each call of ssh by itself. */
export function thereIn(calls: readonly Call[], copyOf: CopyOf = () => null): There[] {
  return calls.flatMap((call) => {
    const asked = askedThere(call)
    if (!asked) return []
    const { host, line, known, filled } = asked
    const there: There = { host, files: [], hidden: [] }
    if (!known) there.hidden.push(`Where ${host} is, by the options of ssh in this line`)
    if (filled) there.hidden.push(`What a value of this line is when it goes to ${host}`)
    const input = inputOf(call)
    const proven = provenIn(line, host, copyOf)
    if (proven) {
      const { path, copy, runs } = proven
      there.files.push({ name: copy.file, host, runs, as: `the same text as ${path} on ${host}`, sum: copy.sum })
      if (input) there.hidden.push(`What comes into ${path} on ${host}`)
      return [there]
    }
    const { hidden, reads } =
      line === ''
        ? { hidden: [], reads: 'sh' as const }
        : looksInto(line, { language: 'sh', host, comesIn: input !== null })
    there.hidden.push(...hidden)
    if (reads && !input) there.hidden.push(`What a program on ${host} gets to run`)
    if (input === 'unknown') there.hidden.push(`What comes in for ${host}`)
    else if (input && 'text' in input && reads) there.hidden.push(...unseenIn(input.text, reads, host, true))
    else if (input && 'file' in input)
      there.files.push({
        name: input.file,
        ...{ host, runs: reads, as: reads ? `its text runs on ${host}` : `its text goes to ${host}` },
      })
    return [there]
  })
}

/** Commands that may stand beside ssh in a line, and cd: they start nothing, and what they do stands in their words. */
const BESIDE = new Set(['cat', 'cut', 'date', 'echo', 'grep', 'head', 'printf', 'tail', 'tr', 'true', 'uniq', 'wc'])

/**
 * Whether a line runs something on other computers through ssh and does nothing beside that. Only then is all that it
 * does there what `thereIn` says: another program, or a script here, may reach such a computer in its own way, what is
 * written into a file may be what goes there next, and in a folder that nobody can tell a name is another file.
 */
export function isOnlyThere(calls: readonly Call[]): boolean {
  const others = calls.filter((call) => !askedThere(call))
  const isBeside = ({ words: [program = '', folder = '', ...more] }: Call) =>
    program === 'cd' ? isName(folder) && !folder.startsWith('-') && more.length === 0 : BESIDE.has(program)
  const writes = calls.some(({ outputs = [] }) => outputs.some((file) => file !== '/dev/null'))
  return others.length < calls.length && others.every(isBeside) && !writes
}

/** What comes into a call: a text of the line, a file, what nobody can tell, or nothing. */
function inputOf(call: Call): { text: string } | { file: string } | 'unknown' | null {
  const { stdin, inputs = [], piped, producer } = call
  const files = inputs.filter((file) => file !== '/dev/null')
  if (piped) {
    const [program, file = '', ...more] = producer?.words ?? []
    const isOneFile = program === 'cat' && isName(file) && !file.startsWith('-') && more.length === 0
    return isOneFile && files.length === 0 && stdin === '' ? { file } : 'unknown'
  }
  const [file] = files
  if (file !== undefined) return files.length === 1 && stdin === '' && isName(file) ? { file } : 'unknown'
  const text = textInto(call)
  return stdin === '' ? null : text === null ? 'unknown' : { text }
}

/** Signs that the shell reads in the name of a file, but for the home folder in front of it. */
const SIGNS = '$`*?[]{}()<>|&;!"\'\\\n'
const isName = (file: string): boolean => {
  const rest = HOMES.find((home) => file.startsWith(home)) ?? ''
  return file !== '' && ![...file.slice(rest.length)].some((letter) => SIGNS.includes(letter))
}
const HOMES = ['~/', '$HOME/']

/** The copy that a line there compares first and then runs, alone and once. */
function provenIn(line: string, host: string, copyOf: CopyOf): { path: string; copy: Copy; runs: Language } | null {
  const path = line.split('  ')[1]?.split('"')[0]?.split("'")[0] ?? ''
  const copy = isPlain(path) && path.startsWith('/') ? copyOf(host, path) : null
  const rest = copy ? afterProof(line, path, copy) : null
  if (!copy || rest === null) return null
  const [call, ...others] = callsOf(rest) ?? []
  // Alone, and the file named once, so that nothing in the line changes it after it was compared.
  if (!call || others.length > 0 || call.part || call.stdin !== '' || call.inputs || call.outputs) return null
  if (rest.split(basename(path)).length !== 2 || leadIn(call, false) !== undefined) return null
  const started = startedBy(call.words)
  const [program = '', ...args] = started.words
  const isSure = started.by.every(isOwnStarter) && !mayBecomeMore(started.before, call)
  if (!isSure || started.by.map(programOf).includes('xargs')) return null
  if (program === path) return { path, copy, runs: 'own' }
  const gets = getsToRun(program, args)
  return gets && gets !== 'nothing' && 'file' in gets && gets.file === path ? { path, copy, runs: gets.language } : null
}
