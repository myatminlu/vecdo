import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { isSecretFile } from './attachments.ts'
import { isInside } from './platform.ts'
import { type Concern, concernsOf, concernsOfCode, printsByWords, realOf, UNREADABLE } from './policy.ts'
import { isOwnServer, publicHost } from './public-address.ts'
import { heldBy, type Loaded, loadsOf, mayBeIn } from './script-loads.ts'
import { namesSecret } from './secret-paths.ts'
import { type Call, callsIn, ownWords, SPREADS } from './shell.ts'

// A script that the user lets run for the rest of a task, in a chat of This computer: there Vecdo asks before each line
// of which it cannot read first all that it runs, and full permission is not for it. As the owner asked on 2026-12-29,
// because they had to allow the same script eleven times in a quarter of an hour, with other public addresses.
//
// It is offered only for a script that they allowed once already in that chat, and only while neither it nor anything
// that it loads has changed: by what the files say, never by their names (script-loads.ts). And what they allow is that
// script with words of the same kinds in the same order. In the place of a public address another one may stand, and in
// the place of a file of the task another one of it, but every other word is the same. All else in the line is on a list
// of programs that only print, and one letter that a shell may take for something else makes it a line like any other,
// about which the user is asked as before.
//
// Nothing here allows anything: decisions.ts has an app of the user sign exactly these scripts and words, and this only
// says which they are. The guard of the task holds what runs then as it holds everything else.

/** A line that runs such scripts, and does nothing else that counts. */
export interface Scripts {
  /**
   * Each that it runs. `source`: a digest of what it and all that it loads say, and of where these files are. `mark`: one
   * of that and of how it runs, the program with its options, the folder and the kinds of its words.
   */
  runs: readonly { source: string; mark: string }[]
  /** The servers in its addresses, by their names. */
  hosts: readonly string[]
  /** What the user lets run for the rest of the task, as the card says it. */
  offer: string
}

interface Where {
  /** The folders of the task, its own first. */
  folders: readonly string[]
  /** Where the line starts, `null` where nobody says it. */
  folder: string | null
  /** Whether a text has a password or a key of the task, or what looks like one. */
  hides: (text: string) => boolean
}

/** How much of a line Vecdo reads for this, and how many files the card names. */
const LONGEST = 20_000
const MOST_CALLS = 60
const MOST_NAMED = 5
/** Quoted text that is just that text for each shell, and the end of a line that goes on in the next one. */
const QUOTED = /'[^']*'|"[^"\\$`!]*"|\\\n/g
/** Letters of other alphabets, at which a shell may part words outside quotes, and those that nobody sees. */
const ODD = /[^\n\t -~]/
/**
 * What a shell makes something else of outside quotes: variables, commands in words, groups, braces and a \, and at the
 * start of a word a comment, a program of zsh and the folder of a user. And an input that stands in the line.
 */
const CHANGES = /[$`(){}[\]!\\^'"]|<[<>&]|(?<![^\s;&|<>])[#=~]|[=:]~/
/** Programs that only print, whatever their words are, and set nothing that counts for what comes after them. */
const PRINTS = new Set(
  `cat head tail wc grep egrep fgrep ls stat echo printf cut tr nl column du date sleep wait true basename dirname diff
  cmp shasum md5`.split(/\s+/),
)
const SHELL = /^(\/(usr\/)?bin\/)?(ba|da)?sh$/
const PYTHON = /^(\/usr\/bin\/)?python3?(\.\d+)?$/
/** The programs that get something from elsewhere, of all that a script may run here (script-loads.ts). */
const FETCHES = /\b(curl|gh)\b/
/** An option that names nothing itself, like -l and --all. */
const OPTION = /^(-\w|--\w[\w-]*)$/
/** The name of a file that no shell takes for code or for more than one word, wherever a script puts it. */
const PLAIN_NAME = /^[\p{L}\p{M}\p{N}_./@%+=:,-]+$/u

/** The scripts of a line that the user may let run for the rest of the task, `null` where Vecdo asks as before. */
export function scriptsIn(line: string, where: Where): Scripts | null {
  // Not on Windows, whose shells and scripts are others.
  if (process.platform === 'win32' || line.length > LONGEST || where.hides(line)) return null
  const bare = line.replace(QUOTED, (found) => (found === '\\\n' ? '' : 'q'.repeat(found.length)))
  if (/(?![\n\t])\p{Cc}/u.test(line) || ODD.test(bare) || CHANGES.test(bare)) return null
  try {
    return look(callsIn(line), bare, where)
  } catch {
    // Like a file that goes while it looks.
    return null
  }
}

/** A script that a call runs: the words with which that starts, up to its file, and those that it gets. */
interface Started {
  call: Call
  how: readonly string[]
  words: readonly string[]
  loaded: Loaded
}

function look(calls: readonly Call[], bare: string, { folders, folder }: Where): Scripts | null {
  const [first, ...others] = calls
  const moves = first?.words[0] === 'cd'
  const from = moves ? movedTo(first, bare, folders, folder) : folder
  const rest = moves ? others : calls
  const [own] = folders
  if (from === null || own === undefined || rest.length > MOST_CALLS) return null
  const found = rest.map((call) => startedBy(call, from) ?? call)
  if (!found.every((one) => 'loaded' in one || onlyPrints(one) || makesFolders(one))) return null
  const scripts = found.filter((one) => 'loaded' in one)
  if (scripts.length === 0 || !arePlainAlone(scripts, folders, from)) return null
  const all = scripts.map(({ loaded }) => ({ ...loaded, source: digestOf([...loaded.files].sort(byPath)) }))
  // None of them may write what another one runs or reads.
  if (all.some((one) => all.some((other) => one.source !== other.source && writesTo(one, other)))) return null
  const place: Place = { folders, from, held: heldBy(all.flatMap(({ files }) => [...files.keys()])) }
  if (!rest.every((call) => writesPlainly(call, place))) return null
  const runs: { source: string; mark: string }[] = []
  const kinds = new Set<Kind>()
  for (const [n, { how, words, loaded }] of scripts.entries()) {
    const isFetching = [...loaded.code.values()].some(({ text }) => FETCHES.test(text ?? ''))
    const its = words.map((word) => kindOf(word, place, isFetching))
    if (its.includes(null)) return null
    // One address more or less is no other use of a script.
    const kept = its.filter((kind, at) => typeof kind !== 'string' || kind !== its[at - 1])
    const { source = '' } = all[n] ?? {}
    runs.push({ source, mark: digestOf([source, how, relative(realOf(own), realOf(from)), kept]) })
    for (const kind of its) if (typeof kind === 'string') kinds.add(kind)
  }
  const hosts = scripts.flatMap(({ words }) => words.flatMap((word) => publicHost(word) ?? []))
  return { runs, hosts: [...new Set(hosts)], offer: offerOf(all, kinds, folders) }
}

/** Where a cd at the start of a line leads: `null` where Vecdo cannot tell that all the rest runs there, in the task. */
function movedTo(call: Call, bare: string, folders: readonly string[], folder: string | null): string | null {
  const [, to = '', ...more] = call.words
  // Not aside with & or behind a |, nor where the rest runs only when it could not go there, with ||.
  const isFirst = /^\s*cd\s+[^\s;&|<>]+[ \t]*(&&|;|\n)/.test(bare) && more.length === 0
  if (!isFirst || to.startsWith('-') || spreads(call, to) || (!isAbsolute(to) && folder === null)) return null
  const place = realOf(isAbsolute(to) ? to : join(folder ?? '', to))
  const name = nameIn(`${to}/`, folders)
  const isThere = statSync(place, { throwIfNoEntry: false })?.isDirectory() === true
  return isThere && name !== null && !isLedAway(name) && isOfTask(place, folders) ? place : null
}

/** The script that a call runs, by its file: `null` for a call that runs none, or of which Vecdo cannot tell all of it. */
function startedBy(call: Call, folder: string): Started | null {
  const words = withoutWraps(ownWords(call))
  const [program = ''] = words
  const language = SHELL.test(program) ? 'sh' : PYTHON.test(program) ? 'python' : null
  // Not a variable that is set, like BASH_ENV=scripts/x.sh, also where there is a file of that name.
  if (language === null && (!program.includes('/') || program.includes('='))) return null
  // Nor one that gets something to read besides its words.
  if (call.piped || call.stdin !== '' || (call.inputs ?? []).some((file) => file !== '/dev/null')) return null
  if (words.some((word) => spreads(call, word))) return null
  const isOption = (word = '') => (language === 'sh' ? /^-[eux]+$/ : /^-[IuBsESq]+$/).test(word)
  let at = language === null ? 0 : 1
  while (language !== null && isOption(words[at])) at++
  const [file = '', ...rest] = words.slice(at)
  if (file === '' || /^[-+]/.test(file)) return null
  const how = words.slice(0, at)
  const isolated = how.slice(1).some((word) => word.includes('I'))
  const loaded = loadsOf({ program: language, isolated, file, folder })
  // The script itself has to be there.
  const [script] = loaded?.code.values() ?? []
  return loaded && script && script.text !== null ? { call, how, words: rest, loaded } : null
}

/** The words of a call after what only runs the program behind it, like time, nohup and timeout 60. */
function withoutWraps(words: readonly string[]): readonly string[] {
  const [first = '', second = '', third = ''] = words
  if (first === 'time' || first === 'nohup') return withoutWraps(words.slice(1))
  if (first === 'nice' && second === '-n' && /^\d+$/.test(third)) return withoutWraps(words.slice(3))
  return /^g?timeout$/.test(first) && /^\d+[smhd]?$/.test(second) ? withoutWraps(words.slice(2)) : words
}

/** Whether a call only prints, and leaves everything as it is for what comes after it. */
function onlyPrints(call: Call): boolean {
  const [program = '', ...args] = ownWords(call)
  if (!PRINTS.has(program)) {
    return !args.some((word) => spreads(call, word)) && printsByWords(program, args, () => true) === true
  }
  // These two set a variable with -v and -p, which may be PATH.
  if ((program === 'printf' && args[0]?.startsWith('-v')) || (program === 'wait' && args.length > 0)) return false
  // What a * finds in a folder that stands before it begins with no -, so it is no option.
  return args.every((word) => !spreads(call, word) || /^[^*?-][^*?]*\//.test(word))
}

/** Whether a call makes folders, with no option but the one that makes those above them too. */
const makesFolders = ({ words: [program, ...args] }: Call): boolean =>
  program === 'mkdir' && args.every((word) => word === '-p' || !word.startsWith('-'))

/** Whether all that a call writes by its words, and the folders that it makes, are plain places of the task. */
function writesPlainly(call: Call, place: Place): boolean {
  const made = makesFolders(call) ? ownWords(call).filter((word, n) => n > 0 && word !== '-p') : []
  const files = (call.outputs ?? []).filter((file) => file !== '/dev/null')
  return [...files, ...made].every((name) => !spreads(call, name) && isPlainPlace(name, place))
}

/**
 * Whether the shell may make other words of this one, by what is in a folder. Not where a ? stands in the path of an
 * address: what that finds there has the same server.
 */
function spreads(call: Call, word: string): boolean {
  const marks = call.marked?.get(word)
  if (marks === undefined) return false
  return marks === null || (marks.includes(SPREADS) && !/^https?:\/\/[\w.-]+\/[^*]*$/.test(word))
}

/** Whether a script may write what another one runs or reads. */
function writesTo(one: Loaded, other: Loaded): boolean {
  const held = heldBy(other.files.keys())
  return one.writes.some((place) => mayBeIn(held, place))
}

/**
 * Whether Vecdo asks about these scripts only because it cannot read all that they run: as they stand there, but each
 * alone in its line, and each file that they run by itself, now that Vecdo knows which these are.
 */
function arePlainAlone(scripts: readonly Started[], folders: readonly string[], from: string): boolean {
  const files = scripts.flatMap(({ loaded }) => [...loaded.code.values()])
  const textsOf = (kind: 'sh' | 'python') =>
    files.flatMap(({ text, language }) => (language === kind ? (text ?? []) : []))
  // Each text once, also where a line runs the same script again.
  const lines = new Set([...scripts.map(({ call }) => ownWords(call).map(quoted).join(' ')), ...textsOf('sh')])
  const code = new Set(textsOf('python'))
  return (
    [...lines].every((text) => concernsOf(text, [...folders], from, 0, true).every(isOnlyUnread)) &&
    [...code].every((text) => concernsOfCode(text, [...folders], from).every(isOnlyUnread))
  )
}

const quoted = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`

/** Whether a concern says only that Vecdo cannot read what runs, and nothing that the line shows would be asked. */
export const isOnlyUnread = ({ title, told, later, still }: Concern): boolean =>
  title === UNREADABLE && !told && !later && (!still || (!still.live && still.says?.length === 0))

/** Where a line names files: the folders of its task, the one in which it runs, and all that its scripts load. */
interface Place {
  folders: readonly string[]
  from: string
  held: ReadonlySet<string>
}

/** What may stand in the place of a word: another public address, another file of the task, or only the same word. */
type Kind = 'address' | 'file' | { word: string }

/** `null` for a word with which the user is asked each time. */
function kindOf(word: string, place: Place, isFetching: boolean): Kind | null {
  if (publicHost(word) !== null) return 'address'
  // Also what an option has behind its =, and each part of a list.
  const parts = [word, ...word.split(/[=,:]/)].filter((part) => part !== '')
  if (word.includes('://') || parts.some((part) => isOwnServer(part) || !isPlainPlace(part, place))) return null
  const isOption = word.startsWith('-')
  const there = (path: string) => statSync(isAbsolute(path) ? path : join(place.from, path), { throwIfNoEntry: false })
  // A script that gets pages may take a file as a list of addresses, at which nobody has looked, and an option or a
  // word like @x.txt may tell the program that gets them to read one or to write there.
  if (isFetching && (isOption || word.startsWith('@') || there(word)?.isFile())) return null
  if (isOption) return OPTION.test(word) ? { word } : null
  // By a folder that is there: acme/shop may be a repository, and router/admin a server.
  const [top = ''] = word.replace(/^(\.\/+)+/, '').split('/')
  const isFile = word.includes('/') && PLAIN_NAME.test(word) && (isAbsolute(word) || there(top)?.isDirectory())
  return isFile ? 'file' : { word }
}

/** Whether a name leads into the folders of the task, and to nothing that is hidden or secret or that a script loads. */
function isPlainPlace(name: string, { folders, from, held }: Place): boolean {
  const inside = nameIn(name, folders)
  if (inside === null || isLedAway(inside)) return false
  const place = realOf(isAbsolute(name) ? name : join(from, name))
  // Also a file that is only called like one with a key, whatever is in it.
  return isOfTask(place, folders) && !mayBeIn(held, place) && !namesSecret(place) && !isSecretFile(place)
}

/** A name without the folder of the task where it is a whole path in it, `null` for a whole path that is not. */
function nameIn(name: string, folders: readonly string[]): string | null {
  if (!isAbsolute(name)) return name
  const folder = [...folders, ...folders.map(realOf)].find((one) => name.startsWith(`${one}/`))
  return folder === undefined ? null : name.slice(folder.length + 1)
}

/** Whether a name leads up, to the folder of a user, or to something hidden, like .git and .env. */
const isLedAway = (name: string): boolean => /^~|(^|\/)\.(?!\/|$)/.test(name)

const isOfTask = (place: string, folders: readonly string[]): boolean =>
  folders.some((folder) => isInside(realOf(folder), place))

const digestOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

const byPath = ([one]: [string, unknown], [other]: [string, unknown]): number => (one < other ? -1 : 1)

/** What the user lets run for the rest of the task, with the files by their names where these can say nothing else. */
function offerOf(scripts: readonly Loaded[], kinds: ReadonlySet<Kind>, folders: readonly string[]): string {
  const there = scripts.flatMap(({ files }) => [...files].flatMap(([path, digest]) => (digest === null ? [] : [path])))
  const names = [...new Set(there)].map((path) => nameIn(path, folders) ?? path)
  const shown = names.filter((name) => /^[\w./@+~-]{1,120}$/.test(name)).slice(0, MOST_NAMED)
  const more = names.length - shown.length
  const others = `${more} ${shown.length > 0 ? 'more ' : ''}${more === 1 ? 'file' : 'files'}`
  const isOne = names.length === 1
  const free = [kinds.has('address') ? 'public addresses' : '', kinds.has('file') ? 'files of this task' : '']
  const words = inWords(free.filter(Boolean))
  return [
    `Also later in this task: ${inWords(more > 0 ? [...shown, others] : shown)}, as ${isOne ? 'it is' : 'they are'} now,`,
    `${words ? `also with other ${words}` : 'with the same words'}.`,
    `Vecdo asks again when ${isOne ? 'it' : 'one of them'} changes.`,
  ].join(' ')
}

/** Like "a", "a and b" or "a, b and c". */
const inWords = (items: readonly string[]): string =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
