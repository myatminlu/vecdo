import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { isSecretFile } from './attachments.ts'
import { isEnvFile } from './env-files.ts'
import { type Asks, type Brought, Trail } from './line-brought.ts'
import { runsByFolder, speaksOfFolder } from './line-gets.ts'
import {
  callsOfScript,
  commandsIn,
  namedByCalls,
  namedIn,
  placesOf,
  type RunBy,
  statOf,
  usualFiles,
  wholeNames,
} from './line-names.ts'
import type { LineToRead } from './line-reader-words.ts'
import { callsOf, unseenIn as unseenThere } from './line-runs.ts'
import { startedIn } from './line-starts.ts'
import { type CopyOf, type Goes, isOnlyThere, type There } from './line-there.ts'
import { unseenIn } from './line-unseen.ts'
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
  type Packaged,
  withFilesNow,
  worked,
} from './policy.ts'
import { type Call, type Dialect, programOf } from './shell.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What the reader of a line is given to read (line-reader.ts): the line, and the text of the files that it runs as they
// are on the disk in that moment, with the modules of the project that these load. Which files these are the policy tells,
// which follows a line anyway (`withFilesNow`), and what their own words name that is there.
//
// Whether all of it is there the engine tells here and never the reader: a file that is too long, that is no text or that
// keeps secrets is only named, and then nothing that the reader says lets the line do more than it may without a reader
// (line-fates.ts). So is what the policy cannot read for a reason that stands neither in the line nor in a file of it,
// like a program that the settings of a repository start at each git status, and what lies on another computer, but for a
// text that goes there from here (line-there.ts). Nor does anything here follow what PowerShell and cmd start by words of
// their own, so of these no line counts as shown whole: its agent writes the commands themselves, which the policy reads.
// Of an env file, which many lines load, the reader gets the names and never a value. The mark tells one text from every
// other: an answer counts only while it is the same.

/**
 * How much of it the reader gets: that many files, that many letters of all of them, and of the line itself. Once it
 * lacks that many things, or the look has taken the engine that many ms of work, nothing more is looked for: it is not
 * shown whole then, and the engine has other work, like Stop. So many commands of package managers it follows in one
 * text, because the policy looks for what each of them may write for the next, which takes it long for many.
 */
export const MOST = { files: 14, letters: 60_000, line: 48_000, lacks: 40, packages: 16, ms: 2_500 } as const
/** A file that is longer is only named, and so is one that would take too long to look through. */
const LONGEST_FILE = 400_000
/** How far it follows what a file names: the file that the line runs, its modules, and what those load. */
const DEPTH = 2

/** What a line runs, for its reader. */
export interface LineFiles extends Pick<LineToRead, 'command' | 'files' | 'hidden' | 'there'> {
  /** Whether nothing is missing or cut, and nothing that was taken out as a secret can be more than a value. */
  whole: boolean
  /** Whether it runs something on another computer and does nothing beside that. */
  onlyThere: boolean
  /** Tells the line, where it runs, and the whole text of all of its files, also of those that are only named. */
  mark: string
  /** The same without where it runs, and with its files by their names as they are shown: also from another folder. */
  same: string
}

export interface LinePlace {
  /** The folder where it starts. */
  folder: string
  /** The own folders of the task, its first one first. */
  folders: readonly string[]
  dialect?: Dialect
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
  /** What this turn copied to other computers (`OwnThere.copyOf`). Without it no file there is known. */
  copyOf?: CopyOf
}

/** What the policy says of a line: the files that it runs (`withFilesNow`), and what it finds in it. */
export interface Judged {
  files: readonly string[]
  found: readonly Concern[]
  /** What package managers run of it. */
  scripts?: readonly Packaged[]
  /** What of that nobody followed to its end. */
  isCut?: typeof TOO_MANY_PACKAGES | typeof TOO_SLOW | undefined
}

/** The line and what it runs, as it is now. It reads files, and it runs and changes nothing. */
export function lineFiles(line: string, place: LinePlace): LineFiles {
  // Nobody is shown all of a longer one, and to take it apart would hold up the engine.
  if (line.length > MOST.line) return cutOff(line, place, TOO_LONG)
  const until = worked() + MOST.ms
  /** How much work of the engine it may still take. */
  const left = () => Math.max(0, until - worked())
  // By the packages of a workspace as they are now, and none of this look is for the next line.
  forgetProjects()
  try {
    return look(line, place, place.judged ?? judgedNow(line, place, left), left)
  } catch {
    // Something stands in something else so often that the engine cannot go to its end.
    return cutOff(line, place, NOT_APART)
  } finally {
    forgetProjects()
  }
}

/** A line as it stands there, or its beginning, of which nothing else is told but why. */
function cutOff(line: string, place: LinePlace, why: string): LineFiles {
  const { hides = (text) => text } = place
  const command = hides(withoutSecrets(line.slice(0, MOST.line)))
  const mark = markOf(line, place).digest('hex')
  return { command, files: [], hidden: [why], there: [], whole: false, onlyThere: false, mark, same: mark }
}

const markOf = (line: string, { folder, folders, dialect = 'sh', temporary }: LinePlace) =>
  createHash('sha256').update(JSON.stringify([line, folder, folders, dialect, temporary ?? null]))

function look(line: string, place: LinePlace, judged: Judged, left: () => number): LineFiles {
  const { folder, folders, dialect = 'sh', temporary, hides = (text) => text, since, copyOf } = place
  // A script may stand in the line itself, so its own text tells what runs as much as that of a file.
  const [mark, same] = [markOf(line, place), createHash('sha256').update(JSON.stringify([line]))]
  /** What a file is, by its own path and by the name under which it is shown. */
  const marks = (path: string, name: string, ...is: (string | number | null)[]) => {
    mark.update(JSON.stringify([path, ...is]))
    same.update(JSON.stringify([name, ...is]))
  }
  const shown = (text: string) => hides(withoutSecrets(text))
  const command = shown(line)
  const files: LineFiles['files'][number][] = []
  const hidden: string[] = []
  let whole = command.length <= MOST.line && !hidesMore(line, command)
  /** Something that its reader is told, but does not see. */
  const lacks = (what: string) => {
    const told = hides(what)
    if (!hidden.includes(told)) hidden.push(told)
    whole = false
  }
  let letters = 0
  const seen = new Set<string>()
  const calls = callsOf(line, dialect) ?? []
  if (calls.length === 0 && line.trim() !== '') lacks(NOT_APART)
  if (dialect !== 'sh' || calls.some(({ words: [program = ''] }) => OF_WINDOWS.has(programOf(program).toLowerCase())))
    lacks(`The line itself: ${NOT_FOLLOWED}`)
  const places = [...new Set([folder, ...folders, ...(temporary === undefined ? [] : [temporary])])]
  const named = placesOf(calls, places)
  const called = namedByCalls(calls, line, named)
  if (!called.all) lacks(TOO_MANY)
  if (judged.isCut) lacks(judged.isCut)
  const isLate = () => {
    const isSo = left() === 0
    if (isSo) lacks(TOO_SLOW)
    return isSo
  }
  /** How the files run that a shell reads, or that run by themselves. */
  const runBy = new Map<string, RunBy>()
  const asks: Asks = { copyOf, packagesOf: packagesIn(line, place, judged, { lacks, isLate, left }), isLate }
  const ofLine = new Trail({ text: line, calls, places: named }, { asks })
  /** The line, and then each script of it. */
  const trails = [ofLine]
  const asNamed = (name: string) =>
    name.includes('$') ? inLine(name, 200) : nameOf(resolve(folder, name), folders, temporary)
  const ofItself = ofLine.brought()
  for (const name of called.missing) if (!ofItself.parts.has(name)) lacks(`${asNamed(name)}: it is not there now`)
  /** What the line does on other computers, also in a script of it. */
  const there = new Set<There>()
  /** Files whose text goes to another computer, and as what. */
  const goes = new Map<string, Goes[]>()
  /** The files that go to another computer from here, each that such a name means in one of some folders. */
  const sentBy = (each: There, from: readonly string[]): string[] => {
    if (there.has(each)) return []
    there.add(each)
    for (const what of each.hidden) lacks(inLine(what, 200))
    return each.files.flatMap(({ name, ...how }) => {
      const ofTemporary = name.startsWith(IN_TEMPORARY)
        ? [join(temporary ?? tmpdir(), name.slice(IN_TEMPORARY.length))]
        : wholeNames(name)
      const meant = new Set([...from.map((place) => resolve(place, name)), ...ofTemporary])
      const paths = [...meant].filter((path) => statOf(path)?.isFile())
      if (paths.length === 0 && !how.isWritten) lacks(`${inLine(name, 200)}: it is not there now`)
      for (const path of paths) {
        goes.set(path, [...(goes.get(path) ?? []), how])
        // It was shown before anybody knew that it runs there as well.
        if (seen.has(path)) lacks(`${nameOf(path, folders, temporary)}: what it does on ${inLine(how.host, 100)}`)
      }
      return paths
    })
  }
  /** Those of the files that run here, also where they go to another computer besides. */
  const here = new Set<string>()
  const runsHere = (files: readonly string[]): readonly string[] => {
    for (const path of files) here.add(path)
    return files
  }
  /** What was found in the line, or in a script by its name: the files, once all else is told. */
  const found = (brought: Brought, from: readonly string[], name?: string): string[] => {
    const of = name === undefined ? '' : `${name}: `
    if (!brought.all) lacks(name === undefined ? TOO_MANY : `${of}it names too many files to look for all of them`)
    for (const missing of brought.missing) lacks(inLine(`${of}${asNamed(missing)}: it is not there now`, 200))
    for (const what of brought.unseen) lacks(inLine(`${of}${what}`, 200))
    for (const [path, by] of brought.runBy) runBy.set(path, by)
    return [...runsHere(brought.files), ...brought.there.flatMap((each) => sentBy(each, from))]
  }
  /** Files that the policy looked for and that are not there. */
  const missing: string[] = []
  let next = [...runsHere([...judged.files, ...called.files]), ...found(ofItself, named)]
  /** The folders of the files that are shown. */
  const beside = new Set<string>()
  for (let depth = 0; depth <= DEPTH && next.length > 0; depth++) {
    const further: string[] = []
    for (const path of next) {
      if (seen.has(path) || hidden.length >= MOST.lacks || isLate()) continue
      seen.add(path)
      const name = nameOf(path, folders, temporary)
      const stat = statOf(path)
      if (!stat) {
        // Not there yet: the line itself may write it, which its reader sees, or it does nothing at all.
        marks(path, name, null)
        const what = `${name}: it is not there now`
        if (depth === 0) missing.push(what)
        if (depth === 0 && !hidden.includes(what)) hidden.push(what)
        continue
      }
      if (!stat.isFile()) continue
      if (isInstalled(path)) continue
      const only = (why: string, isProgram = false) => {
        // Its size and its time tell another one, where it is too long to be read each time.
        marks(path, name, stat.size, stat.mtimeMs, stat.ctimeMs)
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
      const sum = createHash('sha256').update(bytes).digest('hex')
      marks(path, name, sum)
      letters += seenText.length
      if (hidesMore(own.text, seenText)) whole = false
      if (SCRIPTS_OF_WINDOWS.has(extname(path).toLowerCase())) lacks(`${name}: ${NOT_FOLLOWED}`)
      const sent = goes.get(path) ?? []
      files.push({ ...own, name: [name, ...sent.map(({ as }) => as)].join(', '), text: seenText })
      for (const { host, runs, moves, sum: copied } of sent) {
        if (copied !== undefined && copied !== sum) lacks(`${name}: it has changed since it was copied to ${host}`)
        // What was not copied before goes there with the line, into the shell that runs it.
        const unseen = runs ? unseenThere(text, runs, host, copied === undefined, moves) : []
        for (const what of unseen) lacks(inLine(what, 200))
      }
      // What it names lies on the other computer, and a file of that name here is another one.
      if (sent.length > 0 && !here.has(path)) continue
      beside.add(dirname(path))
      const names = namedIn(text, path, places)
      if (!names.all) lacks(`${name}: it names too many files to look for all of them`)
      const commands = callsOfScript(text, path, runBy.get(path))
      if (!commands) lacks(`${name}: Vecdo cannot take it apart`)
      const around = placesOf(commands ?? [], [dirname(path), ...named])
      further.push(...runsHere([...names.files, ...usualFiles(commandsIn(text, commands ?? []), text, around)]))
      const script = Trail.ofScript({ text, calls: commands ?? [], places: around }, basename(path), trails, asks)
      trails.push(script)
      // What it gets may come from the line, or from a script that starts it, which hear of that only now.
      for (const trail of trails.toReversed())
        further.push(...found(trail.brought(), around, trail === script ? name : undefined))
    }
    next = further
  }
  for (const what of Trail.across(trails)) lacks(inLine(what, 200))
  const rest = next.filter((path) => !seen.has(path) && !isInstalled(path))
  if (rest.length > 0) {
    const all = rest.map((path) => nameOf(path, folders, temporary)).join(', ')
    lacks(`${inLine(all, 300)}: loaded further down`)
  }
  const unseen = unseenIn(judged.found, {
    ...{ line, files, missing, places: [...new Set([...named, ...beside])] },
    nameOf: (path) => nameOf(path, folders, temporary),
    isLate,
  })
  for (const what of unseen) lacks(what)
  // What it shows is as it is now, and not as it may be when the line comes to it.
  const brings = calls.find(({ words }) => bringsOthers(words))
  if (brings && (files.length > 0 || hidden.length > 0))
    lacks(`${inLine(brings.words.slice(0, 3).join(' '), 60)}: it may put other files in the place of these first`)
  const more = hidden.length - MOST.lacks
  if (more > 0) hidden.splice(MOST.lacks, more, `${more} more`)
  return {
    ...{ command: command.slice(0, MOST.line), files, hidden, whole },
    ...{ mark: mark.digest('hex'), same: same.digest('hex') },
    ...{ there: [...new Set([...there].map(({ host }) => inLine(host, 100)))], onlyThere: isOnlyThere(calls) },
  }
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

/**
 * What package managers run in the texts of one look, each script once. The policy tells it, which finds the packages of
 * a workspace, the scripts before and after one, and those of a value. Each text is asked for once in a folder.
 */
function packagesIn(
  line: string,
  { folder, folders }: LinePlace,
  judged: Judged,
  { lacks, isLate, left }: { lacks: (what: string) => void; isLate: () => boolean; left: () => number },
): Asks['packagesOf'] {
  const told = new Set<string>()
  const asked = new Map<string, Pick<Judged, 'files' | 'scripts'>>([[`${resolve(folder)}\n${line}`, judged]])
  const runsIn = (text: string, place: string) => {
    const key = `${place}\n${text}`
    const before = asked.get(key)
    if (before?.scripts) return { files: before.files, scripts: before.scripts }
    // Of a script each stands on a line of its own.
    const isMuch = text.split('\n').length > MOST.packages
    if (isMuch) lacks(TOO_MANY_PACKAGES)
    if (isMuch || isLate()) return { files: [], scripts: [] }
    const { files, scripts, isCut } = followed(() => concernsOf(text, folders, place), left)
    if (isCut) lacks(isCut)
    asked.set(key, { files, scripts })
    return { files, scripts }
  }
  return (text, places) => {
    const all = [...new Set(places.map((place) => resolve(place)))].map((place) => runsIn(text, place))
    const isNew = ({ line: script, folder }: Packaged) => {
      const key = `${folder}\n${script}`
      return !told.has(key) && told.add(key)
    }
    return {
      scripts: all.flatMap(({ scripts }) => scripts).filter(isNew),
      files: all.flatMap(({ files }) => files).filter((path) => statOf(path)?.isFile()),
      folders: all.flatMap(({ scripts }) => scripts.map(({ folder }) => folder)),
    }
  }
}

/** What the policy says of the line, by the files as they are now. */
function judgedNow(line: string, { folder, folders, dialect = 'sh' }: LinePlace, left: () => number): Judged {
  const judge = () => concernsOf(line, folders, folder, 0, false, dialect)
  if (byFolderOf(callsOf(line, dialect) ?? []) > MOST.packages)
    return { files: [], scripts: [], found: judge(), isCut: TOO_MANY_PACKAGES }
  const its = followed(judge, left)
  // Once that took too long, nothing that it finds makes the line whole.
  return { ...its, found: its.isCut ? [] : judge() }
}

/** What the policy follows of a text, by the files as they are now, and whether it came to the end of it. */
function followed(
  judge: () => Concern[],
  left: () => number,
): Required<Pick<Judged, 'files' | 'scripts'>> & Pick<Judged, 'isCut'> {
  const { judged, files, scripts } = withFilesNow(judge, left())
  return { files, scripts, isCut: judged.some(({ title }) => title === NOT_READ) ? TOO_SLOW : undefined }
}

/** How many commands run what stands in a folder, like npm, also those of code in a word or behind a sign like <<. */
const byFolderOf = (calls: readonly Call[], left = DEPTH): number =>
  calls
    .map((call) => {
      const { words } = startedIn(call)
      const code = [...words.filter((word) => word.includes(' ')), call.stdin].filter(speaksOfFolder)
      const inside = left > 0 ? code.map((text) => byFolderOf(callsOf(text, 'sh') ?? [], left - 1)) : []
      return inside.reduce((all, some) => all + some, runsByFolder(words) ? 1 : 0)
    })
    .reduce((all, some) => all + some, 0)

/**
 * What is in a file where its links end, or `null` when it is no file or too long. A link that comes to stand on the way
 * after the look at it leads nowhere else: then it is not read.
 */
export function bytesOf(path: string): Buffer | null {
  try {
    const real = realPath(path)
    return isSecretFile(real) ? null : readItself(real, { limit: LONGEST_FILE, flags: refusingLinks(0) })
  } catch {
    return null // it is gone
  }
}

/** How the name of a file in the temporary folder begins. */
const IN_TEMPORARY = '$TMPDIR/'

const NOT_APART = 'The line itself: Vecdo cannot take it apart'
const TOO_LONG = 'The line itself: it is longer than Vecdo reads'
const TOO_MANY = 'The line names too many files to look for all of them'
const TOO_MANY_PACKAGES = 'It runs more scripts of packages than Vecdo looks for'
const TOO_SLOW = 'It takes Vecdo too long to look for all that it runs'

/** The shells of Windows, which also run on other systems, and the endings of their scripts. */
const OF_WINDOWS = new Set(['pwsh', 'powershell', 'cmd'])
const SCRIPTS_OF_WINDOWS = new Set(['.ps1', '.psm1', '.cmd', '.bat'])
const NOT_FOLLOWED = 'Vecdo does not follow all that PowerShell or cmd starts there'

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
