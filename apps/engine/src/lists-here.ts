import { engineWhere } from './databases.ts'
import { program, systemProgram } from './platform.ts'

// What only lists what Docker or the Simulator of this computer has. Every guard keeps both closed, because through them
// a program runs outside of it, and so a task whose guard has no Docker could not even see which containers there are.
// But a list of names starts nothing and changes nothing, and reading is never asked. So the engine looks for the agent,
// as it does for itself (`computer-look.ts`): it starts the program that it found when it started, with exactly the words
// that are known here, and no shell reads them. Nothing that an agent wrote runs outside a guard by that.

/** What the engine looks up itself for an agent. */
export interface Listing {
  /** What it does, for the log. */
  title: string
  /** The program by its whole path, and its words. */
  command: string[]
}

/** A word that means the same to every shell as it stands there: plain, in quotes, or both of them together. */
const WORD = /^((?:[\w./:=,@+-]|'[^'\r\n]*'|"(?:[^"\\$`!\r\n]|\\[a-z])*")+)(?: +|$)/
const QUOTED = /'([^']*)'|"([^"]*)"/g

/** The words of a line that is one program and nothing else. `null`: it has more in it, or something that a shell reads. */
function wordsOf(line: string): string[] | null {
  const words: string[] = []
  let rest = line.trim()
  while (rest !== '') {
    const [all, word = ''] = WORD.exec(rest) ?? []
    if (all === undefined) return null
    words.push(word.replace(QUOTED, (_, single?: string, double?: string) => single ?? double ?? ''))
    rest = rest.slice(all.length)
  }
  return words
}

/**
 * What docker lists by names: never `inspect`, `logs`, `info` or a container's whole command, in which passwords stand,
 * and nothing that names another engine or other settings, whose plugins it would run.
 */
const DOCKER_LISTS = /^(ps|images|version|container (ls|ps|list)|image (ls|list)|(network|volume) (ls|list))(?= |$)/
const ALONE = /^(-[aqls]{1,4}|--(all|quiet|latest|size|digests))$/
const FILTER =
  /^(name|id|status|state|health|exited|ancestor|label|publish|expose|network|volume|reference|dangling|driver|type|scope|before|since|until)=[\w./:@=^$+ -]*$/
/** A format with fields that say nothing secret: not the labels, the mounts, the command or all of it as JSON. */
const FIELD = new RegExp(
  `\\{\\{ *\\.(${[
    'ID|Names?|Image|Status|State|Ports|Networks|CreatedAt|CreatedSince|RunningFor|Size|Repository|Tag|Digest|Driver',
    'Scope|IPv4|IPv6|Internal|(Client|Server)\\.(Version|APIVersion|Os|Arch)',
  ].join('|')}) *\\}\\}`,
  'g',
)
/** One of words alone, like json or raw, shows the labels too. */
const isFormat = (format: string) => {
  const rest = format.replace(FIELD, '')
  return format === 'table' || (rest !== format && !/[{}]/.test(rest))
}

/** Its options, each known, with their values behind them or after a =, and of images also the name of some. */
function listsOnly(options: string[], ofImages: boolean): boolean {
  for (let n = 0; n < options.length; n++) {
    const option = options[n] ?? ''
    if (ALONE.test(option) || (ofImages && /^\w[\w./:@-]*$/.test(option))) continue
    const [, name = '', given] = /^(-n|--last|-f|--filter|--format)(?:=([\s\S]*))?$/.exec(option) ?? []
    const value = given ?? options[++n]
    if (name === '' || value === undefined) return false
    if (
      /^(-n|--last)$/.test(name)
        ? !/^\d{1,4}$/.test(value)
        : !(name === '--format' ? isFormat(value) : FILTER.test(value))
    )
      return false
  }
  return true
}

/** What the Simulator has: its devices, their kinds and its systems. Never another set of devices, which it would make. */
const isOfSimulator = (words: string[]) =>
  words.every((word) => /^(-j|--json|-v|--verbose)$/.test(word) || /^[\w.()][\w.() -]*$/.test(word))

/**
 * The list that a whole command line only asks for, `null` for every other line: one with anything beside it, like a
 * second command, a pipe, a variable, a file that it writes to or a program by a path of its own.
 */
export function listingIn(line: string): Listing | null {
  const words = wordsOf(line)
  if (!words) return null
  const [name, ...args] = words
  if (name === 'docker') {
    const [kind] = DOCKER_LISTS.exec(args.join(' ')) ?? []
    if (kind === undefined || !listsOnly(args.slice(kind.split(' ').length), /^image/.test(kind))) return null
    // Of this computer: that of another would be asked with the sign-in of the user there.
    if (engineWhere('docker', [], {}) !== 'here') return null
    return { title: 'List what Docker has on this computer', command: [program('docker'), ...args] }
  }
  const isSimulator = name === 'xcrun' && args[0] === 'simctl' && args[1] === 'list' && process.platform === 'darwin'
  if (!isSimulator || !isOfSimulator(args.slice(2))) return null
  // Without its cache, which says where simctl is: whatever could write that one would choose the program.
  return { title: 'List the simulators of this computer', command: [systemProgram('xcrun'), '--no-cache', ...args] }
}
