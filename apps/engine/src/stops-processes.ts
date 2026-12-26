import { constants } from 'node:os'
import { patternsLast, stopsVecdo } from './instructions.ts'
import { runs } from './policy.ts'
import { type Call, callsIn, type Dialect, dialectOf, programOf, UnreadableLine, withoutShell } from './shell.ts'

// Commands that stop processes by name, and would stop more than the agent means. On 2026-12-26 an agent ran
// pkill -f ".data/look/vite.config.mjs" -u $(id -u) to end its own dev server. On macOS the options of pkill end at the
// first pattern, so -u was one more pattern: it matched --user-data-dir of every app made with Electron, and the window
// of Vecdo went black. Like the rest of the policy it catches mistakes, not someone who hides a command.

/** A process of the app itself: its name, and its command line. */
export interface OwnProcess {
  what: string
  name: string
  line: string
  /** It started the engine or is the engine, so pkill, which spares those that it comes from, does not stop it. */
  above: boolean
}

/** The processes of the packaged app on a Mac, by the Node.js inside it that runs the engine. None elsewhere. */
export function ownProcesses(node = process.execPath, args: readonly string[] = process.argv.slice(1)): OwnProcess[] {
  const app = /^(.*\/([^/]+)\.app)\/Contents\/Resources\//.exec(node)
  if (!app) return []
  const [, folder = '', name = ''] = app
  const helper = (more: string, type: string, what: string): OwnProcess => ({
    ...{ what, name: `${name} Helper${more}`, above: false },
    line: `${folder}/Contents/Frameworks/${name} Helper${more}.app/Contents/MacOS/${name} Helper${more} --type=${type} --user-data-dir=/ --lang=en-US`,
  })
  return [
    helper(' (Renderer)', 'renderer', 'the window'),
    helper('', 'gpu-process', 'a helper process'),
    helper('', 'utility', 'a helper process'),
    { what: 'the main process', name, line: `${folder}/Contents/MacOS/${name}`, above: true },
    { what: 'the engine', name: 'node', line: [node, ...args].join(' '), above: true },
  ]
}

/** How deep sh -c in sh -c is followed. */
const MAX_DEPTH = 4

/** What the agent is told instead of running a line that would stop too much, or `null`. */
export function stopsTooMuch(
  command: string,
  dialect: Dialect = 'sh',
  platform: NodeJS.Platform = process.platform,
  own: readonly OwnProcess[] = ownProcesses(),
): string | null {
  // Fast for nearly every line. PowerShell and cmd have other programs for it.
  if (!/pkill|pgrep|killall/.test(command) || dialectOf(command, dialect) !== 'sh') return null
  return inLine(withoutShell(command), platform, own, 0)
}

function inLine(line: string, platform: NodeJS.Platform, own: readonly OwnProcess[], depth: number): string | null {
  if (depth > MAX_DEPTH) return null
  let calls: Call[]
  try {
    calls = callsIn(line)
  } catch (error) {
    if (error instanceof UnreadableLine) return null // the policy asks about it
    throw error
  }
  const ran = calls.map((call) => ({ ...runs(withoutFiles(call)), stdin: call.stdin }))
  const kills = ran.some(({ path }) => /^(kill|pkill|killall)$/.test(programOf(path)))
  for (const { path, args, inner } of ran) {
    const program = programOf(path)
    const code = inner ?? (/^(ba|z|da)?sh$/.test(program) ? codeOf(args) : null)
    const found =
      code !== null
        ? inLine(code, platform, own, depth + 1)
        : program === 'pkill' || (program === 'pgrep' && kills)
          ? byPattern(program, args, platform, own)
          : program === 'killall'
            ? byName(args, own)
            : null
    if (found) return found
  }
  return null
}

/** The words of a call without the files of its > and <, which are among them. */
function withoutFiles({ words, inputs = [], outputs = [] }: Call): string[] {
  const rest = [...words]
  for (const file of [...inputs, ...outputs]) {
    const at = rest.lastIndexOf(file)
    if (at > 0) rest.splice(at, 1)
  }
  return rest
}

/** The line that sh -c runs. */
function codeOf(args: readonly string[]): string | null {
  const at = args.findIndex((arg) => /^-[a-z]*c$/.test(arg))
  return at < 0 ? null : (args[at + 1] ?? null)
}

const isSignal = (word: string) => {
  const name = word.slice(1).toUpperCase()
  return (
    /^-\d+$/.test(word) || (word.startsWith('-') && (`SIG${name}` in constants.signals || name in constants.signals))
  )
}

/** Options of pkill and pgrep that take a value, and those of them that leave only what the agent names otherwise. */
const VALUED = /[FGPUdgtu]/
const NARROWS = /[FGPgt]/

function byPattern(
  program: string,
  args: readonly string[],
  platform: NodeJS.Platform,
  own: readonly OwnProcess[],
): string | null {
  let n = isSignal(args[0] ?? '') ? 1 : 0
  let flags = ''
  let ended = false
  for (; n < args.length && !ended; n++) {
    const arg = args[n] ?? ''
    if (arg === '--') ended = true
    else if (!arg.startsWith('-') || arg === '-') break
    else if (arg.startsWith('--')) continue
    else {
      const at = arg.slice(1).search(VALUED)
      flags += at < 0 ? arg.slice(1) : arg.slice(1, at + 2)
      if (at >= 0 && at + 2 === arg.length) n++ // its value is the next word
    }
  }
  const patterns = args.slice(n)
  // On Linux the options may stand anywhere.
  const late = platform === 'darwin' && !ended ? patterns.slice(1).find((word) => /^-./.test(word)) : undefined
  if (late !== undefined) return patternsLast(program, late)
  if (NARROWS.test(flags)) return null
  const whole = flags.includes('f')
  const hit = own.find(({ name, line, above }) => {
    if (above && !flags.includes('a')) return false
    const matches = patterns.some((pattern) => fits(pattern, whole ? line : name, flags))
    return patterns.length > 0 && matches !== flags.includes('v')
  })
  return hit ? stopsVecdo(program, hit.what) : null
}

/** Whether a pattern matches. Not one with a variable or a command in it, whose value Vecdo cannot tell. */
function fits(pattern: string, text: string, flags: string): boolean {
  if (/\$[\w({]|`/.test(pattern)) return false
  try {
    return new RegExp(flags.includes('x') ? `^(?:${pattern})$` : pattern, flags.includes('i') ? 'i' : '').test(text)
  } catch {
    return false // pkill says itself that it is no pattern
  }
}

/** killall stops each process with exactly that name, also those that it comes from. */
function byName(args: readonly string[], own: readonly OwnProcess[]): string | null {
  const names: string[] = []
  let regex = false
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (/^-(help|[dl]|s)$/.test(arg)) return null // only shows
    if (arg === '-u' || arg === '-t') n++
    else if (arg === '-c') names.push(args[++n] ?? '')
    else if (arg === '-m') regex = true
    else if (!arg.startsWith('-')) names.push(arg)
  }
  const hit = own.find(({ name }) => names.some((each) => (regex ? fits(each, name, '') : each === name)))
  return hit ? stopsVecdo('killall', hit.what) : null
}
