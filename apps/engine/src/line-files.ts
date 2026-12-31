import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { isSecretFile } from './attachments.ts'
import { isEnvFile } from './env-files.ts'
import { namedByCalls, namedIn, placesOf, showsWhatRuns, statOf } from './line-names.ts'
import type { LineToRead } from './line-reader-words.ts'
import { withoutSecrets } from './masking.ts'
import { readItself, refusingLinks } from './own-files.ts'
import { isInside, realPath } from './platform.ts'
import {
  type Concern,
  concernsOf,
  forgetProjects,
  isInstalled,
  isTemporary,
  NOT_READ,
  TOO_LONG,
  UNREADABLE,
  withFilesNow,
} from './policy.ts'
import { type Call, callsIn, type Dialect, programOf } from './shell.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What the reader of a line is given to read (line-reader.ts): the line, and the text of the files that it runs as they
// are on the disk in that moment, with the modules of the project that these load. Which files these are the policy tells,
// which follows a line anyway (`withFilesNow`), and what their own words name that is there.
//
// Whether all of it is there the engine tells here and never the reader: a file that is too long, that is no text or that
// keeps secrets is only named, and then nothing that the reader says lets the line do more than it may without a reader
// (line-fates.ts). So is what the policy cannot read for a reason that stands neither in the line nor in a file of it,
// like a program that the settings of a repository start at each git status. Of an env file, which many lines load, it
// gets the names and never a value. The mark tells one text from every other: an answer counts only while it is the same.

/** How much of it the reader gets: that many files, and that many letters of all of them, and of the line itself. */
export const MOST = { files: 14, letters: 60_000, line: 48_000 } as const
/** A file that is longer is only named, and so is one that would take too long to look through. */
const LONGEST_FILE = 400_000
/** How far it follows what a file names: the file that the line runs, its modules, and what those load. */
const DEPTH = 2

/** What a line runs, for its reader. */
export interface LineFiles extends Pick<LineToRead, 'command' | 'files' | 'hidden'> {
  /** Whether nothing is missing or cut, and nothing that was taken out as a secret can be more than a value. */
  whole: boolean
  /** Tells the line, where it runs, and the whole text of all of its files, also of those that are only named. */
  mark: string
}

export interface LinePlace {
  /** The folder where it starts. */
  folder: string
  /** The own folders of the task, its first one first. */
  folders: readonly string[]
  shell?: Dialect
  /** The temporary folder that the guard gives the commands of the task (`ownTemporary`), as $TMPDIR says it there. */
  temporary?: string
  /** What else has to be hidden, like the secrets that the task keeps (`Store.hides`). */
  hides?: (text: string) => string
  /** What the policy says of the line, for whoever has judged it already. */
  judged?: Judged
  /**
   * When the task began, by the database of the engine. A program that was on the computer before, outside the folders
   * where agents work, is only named: no agent of this task can have put it there. Without a time none counts as that.
   */
  since?: number
}

/** What the policy says of a line: the files that it runs (`withFilesNow`), and what it finds in it. */
export interface Judged {
  files: readonly string[]
  found: readonly Concern[]
}

/** The line and what it runs, as it is now. It reads files, and it runs and changes nothing. */
export function lineFiles(line: string, place: LinePlace): LineFiles {
  const { folder, folders, shell = 'sh', temporary, hides = (text) => text, since } = place
  const judged = place.judged ?? judgedNow(line, place)
  const mark = createHash('sha256').update(JSON.stringify([line, folder, folders, shell, temporary ?? null]))
  const shown = (text: string) => hides(withoutSecrets(text))
  const command = shown(line)
  const files: LineFiles['files'][number][] = []
  const hidden: string[] = []
  let whole = command.length <= MOST.line && !hidesMore(line, command)
  /** Something that its reader is told, but does not see. */
  const lacks = (what: string) => {
    if (!hidden.includes(what)) hidden.push(what)
    whole = false
  }
  let letters = 0
  const seen = new Set<string>()
  const calls = callsOf(line, shell) ?? []
  if (calls.length === 0 && line.trim() !== '') lacks('The line itself: Vecdo cannot take it apart')
  const places = [...new Set([folder, ...folders, ...(temporary === undefined ? [] : [temporary])])]
  const named = placesOf(calls, places)
  const called = namedByCalls(calls, line, named)
  if (!called.all) lacks('The line names too many files to look for all of them')
  for (const name of called.missing) {
    const path = name.includes('$') ? null : resolve(folder, name)
    lacks(`${path ? nameOf(path, folders, temporary) : inLine(name, 200)}: it is not there now`)
  }
  /** Files that the policy looked for and that are not there. */
  const missing: string[] = []
  let next = [...judged.files, ...calls.flatMap(({ words }) => usualFiles(words, folder)), ...called.files]
  for (let depth = 0; depth <= DEPTH && next.length > 0; depth++) {
    const further: string[] = []
    for (const path of next) {
      if (seen.has(path)) continue
      seen.add(path)
      const name = nameOf(path, folders, temporary)
      const stat = statOf(path)
      if (!stat) {
        // Not there yet: the line itself may write it, which its reader sees, or it does nothing at all.
        mark.update(JSON.stringify([path, null]))
        const what = `${name}: it is not there now`
        if (depth === 0) missing.push(what)
        if (depth === 0 && !hidden.includes(what)) hidden.push(what)
        continue
      }
      if (!stat.isFile()) continue
      if (isInstalled(path)) continue
      const only = (why: string, isProgram = false) => {
        // Its size and its time tell another one, where it is too long to be read each time.
        mark.update(JSON.stringify([path, stat.size, stat.mtimeMs, stat.ctimeMs]))
        if (isProgram && wasBefore(path, folders, since))
          hidden.push(`${name}: a program that was there before the task`)
        else lacks(`${name}: ${why}`)
      }
      if (isSecretFile(path)) {
        only('it may keep passwords or keys')
        continue
      }
      if (stat.size > LONGEST_FILE) {
        only('it is too long', true)
        continue
      }
      const bytes = bytesOf(path)
      if (!bytes) {
        only('it cannot be read')
        continue
      }
      const text = bytes.toString('utf8')
      if (text.includes('\0')) {
        only('it is no text', true)
        continue
      }
      const own = isEnvFile(path) ? withoutValues(text) : withoutPackages(path, text)
      if (!own) {
        only('it may keep passwords, and it does more than to name values')
        continue
      }
      const seenText = shown(own.text)
      if (files.length >= MOST.files || letters + seenText.length > MOST.letters) {
        only('there was no room for it')
        continue
      }
      mark.update(JSON.stringify([path, createHash('sha256').update(bytes).digest('hex')]))
      letters += seenText.length
      if (hidesMore(own.text, seenText)) whole = false
      files.push({ ...own, name, text: seenText })
      const names = namedIn(text, path, places)
      further.push(...names.files)
      if (!names.all) lacks(`${name}: it names too many files to look for all of them`)
    }
    next = further
  }
  const rest = next.filter((path) => !seen.has(path) && !isInstalled(path))
  if (rest.length > 0) {
    const all = rest.map((path) => nameOf(path, folders, temporary)).join(', ')
    lacks(`${inLine(all, 300)}: loaded further down`)
  }
  for (const what of unseenIn(judged.found, { files, missing, line, places: named })) lacks(what)
  // What it shows is as it is now, and not as it may be when the line comes to it.
  const brings = calls.find(({ words }) => bringsOthers(words))
  if (brings && (files.length > 0 || hidden.length > 0))
    lacks(`${inLine(brings.words.slice(0, 3).join(' '), 60)}: it may put other files in the place of these first`)
  return { command: command.slice(0, MOST.line), files, hidden, whole, mark: mark.digest('hex') }
}

/**
 * Whether a program was on the computer before a task began, like that of an app, or the Python of an environment, which
 * leads to an installed one. By the place where its links end, never in a folder where a task works or a temporary one,
 * and by the time of its last change of any kind, which no program can set back.
 */
function wasBefore(path: string, folders: readonly string[], since?: number): boolean {
  try {
    const real = realPath(path)
    if (isInstalled(real)) return true
    // The folders of the tasks stand beside each other, by project.
    const tasks = folders.flatMap((folder) => [folder, dirname(dirname(folder))]).map(realPath)
    if (since === undefined || isTemporary(real) || tasks.some((each) => isInside(each, real))) return false
    return statSync(real).ctimeMs < since
  } catch {
    return false
  }
}

/** What the policy says of the line, by the files as they are now. */
function judgedNow(line: string, { folder, folders, shell = 'sh' }: LinePlace): Judged {
  const judge = () => concernsOf(line, folders, folder, 0, false, shell)
  // By the packages of a workspace as they are now, and none of this look is for the next line.
  forgetProjects()
  try {
    return { files: withFilesNow(judge).files, found: judge() }
  } finally {
    forgetProjects()
  }
}

/**
 * What the policy cannot read, and nothing that is shown says why: it stopped before the end of the line, a script of it
 * is nowhere, or a command cannot be read also where it stands alone, like git in a repository whose settings start
 * something, an alias of it, or a package manager with a shell of its own.
 */
function unseenIn(
  found: readonly Concern[],
  given: { files: LineFiles['files']; missing: readonly string[]; line: string; places: readonly string[] },
): string[] {
  const { files, missing, line, places } = given
  const unseen = found.some(({ title }) => title === NOT_READ || title === TOO_LONG)
    ? ['The line itself: Vecdo stopped before its end']
    : []
  const unread = (all: readonly Concern[]) =>
    all.flatMap(({ title, rule = '' }) => (title === UNREADABLE ? [rule] : []))
  const nowhere = missing.map((what) => ({ what, name: basename(what.slice(0, what.lastIndexOf(':'))) }))
  const known = new Set([...files, ...nowhere].map(({ name }) => basename(name)))
  for (const rule of new Set(unread(found))) {
    if (!showsWhatRuns(callsOf(rule, 'sh')?.[0]?.words ?? [], known)) {
      const isAlone = places.some((folder) => unread(concernsOf(rule, places, folder)).length > 0)
      if (isAlone) unseen.push(`${inLine(rule, 100)}: what its settings start`)
      continue
    }
    // What writes the script stands there too, or nobody knows what is in it.
    for (const { what, name } of nowhere) {
      const times = [line, ...files.map(({ text }) => text)].reduce((sum, text) => sum + timesIn(text, name), 0)
      if (rule.includes(name) && times <= 1) unseen.push(what)
    }
  }
  return unseen
}

/**
 * What is in a file where its links end, or `null` when it is no file or too long. A link that comes to stand on the way
 * after the look at it leads nowhere else: then it is not read.
 */
function bytesOf(path: string): Buffer | null {
  try {
    const real = realPath(path)
    return isSecretFile(real) ? null : readItself(real, { limit: LONGEST_FILE, flags: refusingLinks(0) })
  } catch {
    return null // it is gone
  }
}

/** The commands of a line, or `null` where it cannot be taken apart. */
function callsOf(line: string, shell: Dialect): Call[] | null {
  try {
    return callsIn(line, shell)
  } catch {
    return null
  }
}

/** Files that a program runs without being told their names. */
const USUAL: ReadonlyMap<string, readonly string[]> = new Map([
  ['make', ['Makefile', 'makefile', 'GNUmakefile']],
  ['just', ['justfile', 'Justfile', '.justfile']],
  ['rake', ['Rakefile', 'rakefile']],
  ['task', ['Taskfile.yml', 'Taskfile.yaml']],
  ['docker', ['Dockerfile', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml']],
])

/** Those of them that are there, each once where the disk does not tell capitals from small letters. */
function usualFiles([program = '', ...words]: readonly string[], folder: string): string[] {
  const name = programOf(program)
  if (name === 'docker' && !words.some((word) => word === 'build' || word === 'compose')) return []
  const found = new Map<number, string>()
  for (const each of USUAL.get(name) ?? []) {
    const path = join(folder, each)
    const stat = statOf(path)
    if (stat && !found.has(stat.ino)) found.set(stat.ino, path)
  }
  return [...found.values()]
}

/** Commands of git that put other files into its folder, by which a script that is shown may be another one. */
const GIT_BRINGS = new Set([
  ...['checkout', 'switch', 'restore', 'reset', 'pull', 'merge', 'rebase', 'cherry-pick', 'revert', 'stash', 'apply'],
  ...['am', 'clone', 'submodule', 'worktree'],
])
/** Programs that unpack or fetch files whose text does not stand in the line. */
const BRINGS = new Set(['patch', 'tar', 'unzip', 'rsync', 'scp', 'wget'])

function bringsOthers([program = '', ...words]: readonly string[]): boolean {
  const name = programOf(program)
  if (name === 'git') return words.some((word) => GIT_BRINGS.has(word)) && !words.includes('list')
  if (name === 'gh') return words.includes('checkout') || words.includes('clone') || words.includes('download')
  return BRINGS.has(name)
}

/** Its name from the folder of the task or in $TMPDIR, or its whole path, with ~ for the home folder. */
function nameOf(path: string, folders: readonly string[], temporary?: string): string {
  const folder = folders.find((each) => isInside(each, path))
  const home = homedir()
  const within = (place: string) => path.slice(place.length + (place.endsWith('/') ? 0 : 1))
  if (folder) return inLine(within(folder), 200)
  if (temporary !== undefined && isInside(temporary, path)) return inLine(`$TMPDIR/${within(temporary)}`, 200)
  return inLine(isInside(home, path) ? `~/${within(home)}` : path, 200)
}

/** Signs by which a text can be more than a value: what the shell puts in, a call, or where a command ends. */
const SIGNS = '()`$;|&<>{}'

/**
 * Whether what was taken out of a text as a secret had a sign of code in it. An agent chooses what stands after
 * "password=", so a command there would go unseen: then the text does not count as whole.
 */
function hidesMore(text: string, shown: string): boolean {
  if (text === shown) return false
  return [...SIGNS].some((sign) => timesIn(text, sign) !== timesIn(shown, sign))
}

function timesIn(text: string, letter: string): number {
  let times = 0
  for (let at = text.indexOf(letter); at >= 0; at = text.indexOf(letter, at + 1)) times++
  return times
}

/**
 * An env file without a single value: its names, and of an address only whether it is one of this computer. `null` when
 * it says anything that is no plain value, because a shell that loads it would run that.
 */
function withoutValues(text: string): { text: string; less: string } | null {
  const lines: string[] = []
  for (const each of text.split('\n')) {
    const line = each.trim()
    if (line === '' || line.startsWith('#')) continue
    const at = line.indexOf('=')
    const name = (line.startsWith('export ') ? line.slice('export '.length, at) : line.slice(0, at)).trim()
    if (at < 1 || ![...name].every((letter) => NAMES.has(letter))) return null
    const value = line.slice(at + 1).trim()
    if (['$(', '`', '<(', '>('].some((sign) => value.includes(sign)) || endsEarly(value)) return null
    lines.push(`${name}=[${kindOf(value)}]`)
  }
  return { text: lines.join('\n'), less: 'every value, and its comments' }
}

const NAMES = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_')

/** Whether a command could follow a value in its line, like after a ; that no quote holds. */
function endsEarly(value: string): boolean {
  let quote = ''
  for (const letter of value) {
    if (quote !== '') quote = letter === quote ? '' : quote
    else if (letter === '"' || letter === "'") quote = letter
    else if (letter === ' ' || letter === '\t' || ';|&<>()'.includes(letter)) return true
  }
  return quote !== ''
}

/** What a value is, without saying it: an address tells where a program that gets it goes. */
function kindOf(value: string): string {
  const bare = value.split('"').join('').split("'").join('')
  if (bare === '') return 'empty'
  if (!bare.includes('://')) return 'a value'
  const host = URL.canParse(bare) ? new URL(bare).hostname : ''
  return isHere(host) ? 'an address of this computer' : 'an address elsewhere'
}

const isHere = (host: string) =>
  ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(host) || host.endsWith('.localhost')

/** What a package.json says of other packages, which runs nothing by itself and is most of a long one. */
const PACKAGES = new Set([
  ...['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies'],
  ...['bundledDependencies', 'dependenciesMeta', 'peerDependenciesMeta', 'resolutions', 'overrides'],
])

function withoutPackages(path: string, text: string): { text: string; less?: string } {
  if (basename(path) !== 'package.json') return { text }
  try {
    const all = Object.entries(JSON.parse(text) as Record<string, unknown>)
    const rest = all.filter(([key]) => !PACKAGES.has(key))
    if (rest.length === all.length) return { text }
    return { text: JSON.stringify(Object.fromEntries(rest), null, 2), less: 'its lists of other packages' }
  } catch {
    return { text }
  }
}
