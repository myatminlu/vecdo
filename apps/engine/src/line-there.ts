import { basename } from 'node:path'
import { IN_NAMES, isWritten } from './line-forms.ts'
import { leadIn } from './line-leads.ts'
import {
  around,
  callsOf,
  getsToRun,
  type Into,
  isOwnStarter,
  type Language,
  looksInto,
  textInto,
  unseenIn,
} from './line-runs.ts'
import { mayBecomeMore, startedBy } from './line-starts.ts'
import { isLater } from './parts.ts'
import { AS_TEXT, type Call, ownWords, programOf } from './shell.ts'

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
  /** What runs it went into another folder before (`looksInto`). */
  moves?: boolean
  /** What its reader is told of that, beside its name. */
  as: string
  /** What the text here has to be, so that it is the one there. */
  sum?: string
  /** The line itself writes it first, with a text that is looked into already: only what is there now counts besides. */
  isWritten?: true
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
    const input = comesInto(call, calls)
    const proven = provenIn(line, host, copyOf)
    if (proven) {
      const { path, copy, runs } = proven
      there.files.push({ name: copy.file, host, runs, as: `the same text as ${path} on ${host}`, sum: copy.sum })
      if (input) there.hidden.push(`What comes into ${path} on ${host}`)
      return [there]
    }
    const into = (comesIn: Into['comesIn']) =>
      line === ''
        ? { hidden: [], reads: 'sh' as const, moves: false }
        : looksInto(line, { language: 'sh', host, comesIn })
    // What a program gets may say that it only looks. Whoever runs it runs the file all the same, whatever is in that.
    const { reads, moves } = into(input !== null)
    there.hidden.push(...into(knownOf(input)).hidden)
    if (reads && !input) there.hidden.push(`What a program on ${host} gets to run`)
    if (input === 'unknown') there.hidden.push(`What comes in for ${host}`)
    else if (input) {
      const { file, text } = input
      if (text !== undefined && reads) there.hidden.push(...unseenIn(text, reads, host, true, moves))
      const as = reads ? `its text runs on ${host}` : `its text goes to ${host}`
      const how = { ...(moves && { moves }), ...(text !== undefined && { isWritten: true as const }) }
      if (file !== undefined) there.files.push({ name: file, host, runs: reads, as, ...how })
    }
    return [there]
  })
}

const NOWHERE = '/dev/null'

/** Commands that may stand beside ssh in a line, and cd: they start nothing, and what they do stands in their words. */
const BESIDE = new Set(['cat', 'cut', 'date', 'echo', 'grep', 'head', 'printf', 'tail', 'tr', 'true', 'uniq', 'wc'])

/** Whether a call is one of these, which also leaves every file as it is but one that its output goes to. */
const isBeside = ({ words: [program = '', folder = '', ...more] }: Call): boolean =>
  program === 'cd' ? isName(folder) && !folder.startsWith('-') && more.length === 0 : BESIDE.has(program)

/**
 * Whether a line runs something on other computers through ssh and does nothing beside that. Only then is all that it
 * does there what `thereIn` says: another program, or a script here, may reach such a computer in its own way, what is
 * written into a file may be what goes there next, and in a folder that nobody can tell a name is another file.
 */
export function isOnlyThere(calls: readonly Call[]): boolean {
  const others = calls.filter((call) => !askedThere(call))
  const writes = calls.some(({ outputs = [] }) => outputs.some((file) => file !== NOWHERE))
  return others.length < calls.length && others.every(isBeside) && !writes
}

/**
 * What comes into a call: a text that stands in the line, a file, what nobody can tell, or nothing. One that the line
 * itself writes first has both: where that fails, what is there already goes.
 */
export type Comes = { text: string; file?: string } | { text?: undefined; file: string } | 'unknown' | null

/** What of that is told to who looks into the line there: its text, that something comes in, or that nothing does. */
const knownOf = (input: Comes) =>
  input === null ? false : input === 'unknown' || input.text === undefined ? true : { text: input.text }

/** What comes into a call of a line. */
export function comesInto(call: Call, calls: readonly Call[]): Comes {
  const { stdin, inputs = [], piped, producer } = call
  const files = inputs.filter((file) => file !== NOWHERE)
  const ofFile = (file: string, by: Call): Comes => {
    const how = by.marked?.get(file)
    // In single quotes a $ leads nowhere.
    if (!isName(file) || how === null || how?.includes(AS_TEXT) || leadsAway(file, calls)) return 'unknown'
    const text = writtenBefore(file, by, calls)
    return text === null ? { file } : { text, file }
  }
  if (piped) {
    const [program, file = '', ...more] = producer?.words ?? []
    const isOneFile = program === 'cat' && !file.startsWith('-') && more.length === 0
    return producer && isOneFile && files.length === 0 && stdin === '' ? ofFile(file, producer) : 'unknown'
  }
  const [file] = files
  if (file !== undefined) return files.length === 1 && stdin === '' ? ofFile(file, call) : 'unknown'
  const text = textInto(call)
  return stdin === '' ? null : text === null ? 'unknown' : { text }
}

/**
 * The text that a line itself writes into a file before that goes to another computer, as in `cat > go.sh <<'EOF'`, where
 * this is surely all of it then. `null` for every other file: one that is there already, one that another command of the
 * line may write, and one whose name may mean another file by then.
 */
function writtenBefore(file: string, by: Call, calls: readonly Call[]): string | null {
  const own = basename(file)
  const [writer, ...more] = calls.filter(({ outputs = [] }) => outputs.some((each) => basename(each) === own))
  if (!writer || more.length > 0 || !isWritten(own) || writer.marked?.get(file) !== by.marked?.get(file)) return null
  const { stdin, piped, inputs, outputs = [], appends } = writer
  const isPlain = ownWords(writer).join(' ') === 'cat' && stdin !== '' && !piped && !inputs && !appends && !by.appends
  const [from, to] = [calls.indexOf(writer), calls.indexOf(by)]
  const isSure = from < to && around(writer.part).every(({ runs }) => runs === 'surely')
  // From another folder a name means another file.
  const isWhole = ['/', '$HOME/', '$TMPDIR/'].some((start) => file.startsWith(start))
  const goes = calls.slice(from, to).some(({ words }) => words[0] === 'cd')
  if (!isPlain || !isSure || outputs.join('\n') !== file || !(isWhole || (isPlainName(file) && !goes))) return null
  // Another name may be a link to the same file, and uniq writes into its second one.
  const leaves = (call: Call) =>
    !isLater(call.part) &&
    (askedThere(call) !== null || call.words[0] === 'mkdir' || (isBeside(call) && call.words[0] !== 'uniq')) &&
    (call.outputs ?? []).every((each) => each === NOWHERE)
  return calls.every((call) => call === writer || call === by || leaves(call)) ? textInto(writer) : null
}

/** Signs that the shell reads in the name of a file, but for the home folder or the temporary one in front of it. */
const SIGNS = '$`*?[]{}()<>|&;!"\'\\\n'
const isName = (file: string): boolean => {
  const rest = HOMES.find((home) => file.startsWith(home)) ?? ''
  return file !== '' && ![...file.slice(rest.length)].some((letter) => SIGNS.includes(letter))
}
const HOMES = ['~/', '$HOME/', '$TMPDIR/']
/** Not in the home folder, which in quotes is a folder of that name. */
const isPlainName = (file: string): boolean => !file.startsWith('~')

/** What may set any variable, by what stands elsewhere. */
const SETS_ANY = new Set(['.', 'source', 'eval'])

/** Whether the line may make another folder of the home folder or the temporary one with which a name begins. */
function leadsAway(file: string, calls: readonly Call[]): boolean {
  const folder = file.startsWith('$TMPDIR/') ? 'TMPDIR' : HOMES.some((home) => file.startsWith(home)) ? 'HOME' : null
  return (
    folder !== null &&
    calls.some((call) => {
      const all = ownWords(call)
      const { words } = startedBy(all)
      // What stands behind ssh counts for the computer there.
      const own = askedThere(call) ? all.slice(0, all.length - words.length) : call.words
      return SETS_ANY.has(words[0] ?? '') || own.some((word) => names(word, folder))
    })
  )
}

/** Whether a word has the name of a variable, and not only its value: `HOME=/tmp`, `-vHOME` or `HOME`, but not `$HOME`. */
function names(word: string, variable: string): boolean {
  const pieces = word.split(variable)
  return pieces.slice(1).some((after, n) => {
    const before = pieces[n]?.at(-1) ?? ''
    if (IN_NAMES.has(after[0] ?? '') || (IN_NAMES.has(before) && !word.startsWith('-'))) return false
    // ${HOME:=/tmp} gives it a value too.
    return before === '{' ? after.startsWith('=') || after.startsWith(':=') : before !== '$'
  })
}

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
