import { closeSync, constants, lstatSync, openSync, readdirSync, readSync, realpathSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { closedAnyway } from './guard.ts'
import { isInside } from './platform.ts'
import { RUN_FILE } from './policy.ts'

// A line that only copies files to where the user wants them, outside the folders of its task, like a finished font into
// their own folders. The data guard refuses to write over a file there, and their own words said nothing to it, as they
// asked on 2026-12-28: "It must not be refused when I say it myself." So here Vecdo reads such a line whole: which files
// it takes, which it writes and which of them are there already. Then their words can be held against exactly that, the
// guard opens only these paths for this one line, and an Undo takes all of it back. What was tried against it:
//
// - A line that seems to copy and does more. Only the words of three programs are read, cd, mkdir and cp, one after the
//   other, by a reader that knows words and quotes and nothing else. A variable, a pipe, a > or any other program makes it
//   a line like all others.
// - It goes elsewhere than it seems, through a link or a `..`. Where it goes is looked up on the disk, a link at its end
//   is refused, one on the way is shown with where it leads, and the guard opens the real paths alone, so that a link
//   that is put there later leads to a place that is closed.
// - It brings something that runs later: a hook, the instructions of an agent, a startup file, a program in a folder of
//   PATH. These places and names stay closed whatever the user wrote (`closedAnyway`): there it is their own terminal.
//   A program or a script may go to other places, but then it matters who chose what is in it (`runs`).

/** What a line copies, read whole. */
export interface Copies {
  /** Each file that it writes: from where, and to where as the system finds it. */
  files: readonly { from: string; to: string }[]
  /** Those that are there already and get another content. */
  over: readonly string[]
  /** What it makes: files that are not there yet, and of a new folder only that. */
  made: readonly string[]
  /**
   * Where each of what the line names goes, and from where that comes unless it is a folder of the task: as the line says
   * it, and as the system finds it where that is another place.
   */
  goes: readonly string[]
  takes: readonly string[]
  /** The name of a file among them that may be run, or that says what is run. `null`: there is none. */
  runs: string | null
}

/** Why Vecdo does not take a line for a copy. `isTheirs`: only the user can do it, whatever they write. */
export interface NotCopied {
  why: string
  isTheirs?: true
}

class Unfit extends Error {
  readonly isTheirs: boolean
  constructor(why: string, isTheirs = false) {
    super(why)
    this.isTheirs = isTheirs
  }
}

/** How many files and folders one line copies at most, and how many it names: more takes too long to look at. */
const MOST = 5_000
const MOST_WORDS = 300

/** The words of sh of which every reader knows what they are: letters of all languages, and signs that mean nothing. */
const PLAIN = /[\p{L}\p{M}\p{N}_@%+=:,./-]+/uy
const QUOTED = [/'([^'\p{C}]*)'/uy, /"([^"$`\\!\p{C}]*)"/uy, /\\([^\p{C}])/uy]
const NEXT = /[ \t]*(?:&&|;|\n)[ \t\n]*/y
const GAP = /[ \t]+/y
const HOME = /~(?=[/\s;&]|$)/y

/** The commands of a line, each with its words as sh gives them to a program. `null`: it has more than words. */
function commandsIn(line: string, home: string): string[][] | null {
  const text = line.trim()
  const commands: string[][] = []
  let words: string[] = []
  let word: string | null = null
  let at = 0
  const take = (pattern: RegExp): string | null => {
    pattern.lastIndex = at
    const found = pattern.exec(text)
    if (!found || found[0] === '') return null
    at += found[0].length
    return found[1] ?? found[0]
  }
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  while (at < text.length) {
    if (take(NEXT) !== null) {
      endWord()
      commands.push(words)
      words = []
    } else if (take(GAP) !== null) endWord()
    else if (word === null && take(HOME) !== null) word = home
    else {
      let more = take(PLAIN)
      for (const pattern of QUOTED) {
        if (more !== null) break
        more = take(pattern)
        // Between quotes it is no home folder, but a folder that is called so.
        if (word === null && more?.startsWith('~')) return null
      }
      if (more === null) return null
      word = (word ?? '') + more
    }
  }
  endWord()
  commands.push(words)
  return commands.every((each) => each.length > 0 && each.every((one) => one !== '')) ? commands : null
}

const nameOf = (program: string): string => program.replace(/^\/(?:usr\/)?bin\//, '')
const OPTIONS: Record<string, RegExp> = { cp: /^-[RrapfvnXc]+$/, mkdir: /^-[pv]+$/ }

/** What says what is run, or is loaded by a program, by its name: besides scripts and programs (`RUN_FILE`). */
const RUNS =
  /^(?:(?:gnu)?makefile|(?:docker|container|gem|pod|rake|vagrant|jenkins|brew|caddy|proc|fast)file|package\.json|crontab)$|\.(?:app|plist|dylib|so|workflow|pkg|dmg|bundle|kext|framework|prefpane|saver|qlgenerator|html?|xpi|crx|vsix|terminal|webloc|fileloc|inetloc|desktop|service|env|rc)$/i

type Kind = 'file' | 'folder'

/** The path without the /private of macOS, by which nobody calls its temporary folders. */
const called = (path: string): string => path.replace(/^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/, '')

/**
 * What a line copies, as Vecdo reads it on the disk now. `null` where it is no copy, or only one in the folders of the
 * task (`own`), which needs nobody; and why Vecdo does not take one for a copy.
 */
export function copiesOf(
  line: string,
  { folder, own = [], home = homedir() }: { folder: string; own?: readonly string[]; home?: string },
): Copies | NotCopied | null {
  const commands = commandsIn(line, home)
  const programs = commands?.map(([program = '']) => nameOf(program)) ?? []
  if (!commands || !programs.includes('cp')) return null
  // Only at its start: after it the rest of the line is somewhere else.
  if (!programs.every((program, n) => Object.hasOwn(OPTIONS, program) || (program === 'cd' && n === 0))) return null
  try {
    if (commands.flat().length > MOST_WORDS)
      throw new Unfit('It names too many files at once. Copy a folder as a whole, or in several lines.')
    const read = readCopies(commands, { folder, own, home })
    return read && (read.over.length > 0 || read.made.length > 0) ? read : null
  } catch (error) {
    if (error instanceof Unfit) return { why: error.message, ...(error.isTheirs ? { isTheirs: true } : {}) }
    const { code, path } = error as NodeJS.ErrnoException
    if (code === undefined) throw error
    return { why: `Vecdo cannot look at ${path ?? 'what it copies'} (${code}).` }
  }
}

function readCopies(
  commands: string[][],
  { folder, own, home }: { folder: string; own: readonly string[]; home: string },
): Copies | null {
  let at = folder
  /** What the line itself has made by then, by its real path. */
  const kinds = new Map<string, Kind>()
  const files: { from: string; to: string }[] = []
  const over = new Set<string>()
  const made: string[] = []
  const folders = new Set<string>()
  const goes = new Set<string>()
  const takes = new Set<string>()
  let runs: string | null = null
  let count = 0
  const closed = closedAnyway(home)
  const ownFolders = own.map((path) => realpathSync.native(path))
  const isOwn = (path: string) => ownFolders.some((one) => isInside(one, path))

  /** A word as a whole path. */
  const whole = (word: string): string => {
    if (word.split('/').includes('..')) throw new Unfit(`“${word}” has .. in it, so nobody sees where that is.`)
    return resolve(at, word)
  }
  const lookAt = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false })
  const kindAt = (path: string): Kind | null => {
    const known = kinds.get(path)
    if (known) return known
    const there = lookAt(path)
    if (!there) return null
    if (there.isSymbolicLink()) throw new Unfit(`${called(path)} is a link, which leads elsewhere.`)
    if (!there.isFile() && !there.isDirectory()) throw new Unfit(`${called(path)} is neither a file nor a folder.`)
    // Written over, it would change under its other name too, which may be any file of the user.
    if (there.isFile() && there.nlink > 1) throw new Unfit(`${called(path)} has another name elsewhere as well.`)
    return there.isFile() ? 'file' : 'folder'
  }
  /** A path as the system finds it: through the links on the way to it, and never through one at its end. */
  const found = (path: string): string => {
    const there = lookAt(path)
    if (there && !there.isSymbolicLink()) return realpathSync.native(path)
    let up = dirname(path)
    while (!lookAt(up)) up = dirname(up)
    return join(realpathSync.native(up), relative(up, path))
  }
  /** Before anything is written at a path. */
  const mayWrite = (path: string): void => {
    if (isOwn(path)) return
    const why = closed(path)
    if (why === 'vecdo') throw new Unfit(`${called(path)} is of Vecdo itself, which no task changes.`, true)
    if (why === 'starts')
      throw new Unfit(`At ${called(path)} something would run, or be followed, later by itself.`, true)
  }
  const make = (path: string, kind: Kind): void => {
    mayWrite(path)
    if (kindAt(dirname(path)) !== 'folder')
      throw new Unfit(
        `The folder ${called(dirname(path))} is not there. Make it first in the same line, with mkdir -p.`,
      )
    kinds.set(path, kind)
    if (!isOwn(path) && !made.some((top) => isInside(top, path))) made.push(path)
  }
  const makeFolders = (path: string): void => {
    const missing: string[] = []
    for (let up = path; kindAt(up) !== 'folder'; up = dirname(up)) {
      if (kindAt(up) === 'file') throw new Unfit(`${called(up)} is a file, and no folder.`)
      missing.unshift(up)
    }
    for (const one of missing) make(one, 'folder')
  }
  const copy = (from: string, to: string, isAll: boolean): void => {
    if (++count > MOST) throw new Unfit(`It copies more than ${MOST.toLocaleString('en')} files and folders.`)
    const source = lookAt(from)
    if (!source) throw new Unfit(`${called(from)} is not there. Vecdo reads what a line copies before it runs.`)
    if (source.isSymbolicLink()) throw new Unfit(`${called(from)} is a link, which leads elsewhere.`)
    mayWrite(to)
    const there = kindAt(to)
    if (!isOwn(to) && mayRun({ from, source, to, over: there === null ? undefined : lookAt(to) }))
      runs ??= basename(from)
    if (source.isDirectory()) {
      if (!isAll) throw new Unfit(`${called(from)} is a folder, which cp copies only with -R.`)
      if (there === 'file') throw new Unfit(`${called(to)} is a file, and no folder.`)
      if (there === null) make(to, 'folder')
      for (const name of readdirSync(from).toSorted()) copy(join(from, name), join(to, name), isAll)
      return
    }
    if (!source.isFile()) throw new Unfit(`${called(from)} is neither a file nor a folder.`)
    if (there === 'folder') throw new Unfit(`${called(to)} is a folder, and no file.`)
    if (there === null) make(to, 'file')
    // One that the line itself made is not there yet, so nothing of it goes.
    else if (!isOwn(to) && !kinds.has(to)) over.add(to)
    if (!isOwn(to)) files.push({ from, to })
  }

  for (const [program = '', ...given] of commands) {
    const name = nameOf(program)
    if (name === 'cd') {
      const [to, another] = given
      if (to === undefined || another !== undefined || to.startsWith('-')) return null
      at = realpathSync.native(whole(to))
      if (kindAt(at) !== 'folder') throw new Unfit(`${called(at)} is no folder.`)
      continue
    }
    const words = given[0] === '--' ? given.slice(1) : given
    const options = words.slice(
      0,
      Math.max(
        words.findIndex((word) => !word.startsWith('-')),
        0,
      ),
    )
    const paths = words.slice(options.length)
    if (!options.every((option) => OPTIONS[name]?.test(option)) || paths.some((path) => path.startsWith('-')))
      return null
    if (name === 'mkdir') {
      for (const path of paths) {
        const real = found(whole(path))
        makeFolders(real)
        if (isOwn(real)) continue
        folders.add(whole(path))
        if (called(real) !== called(whole(path))) folders.add(called(real))
      }
      continue
    }
    const to = paths.pop()
    if (to === undefined || paths.length === 0) return null
    const named = whole(to)
    let target = found(named)
    const stands = kinds.has(target) ? undefined : lookAt(target)
    // That it is a program, or is followed, says more than what else is to say of a file.
    if (stands && !stands.isDirectory()) mayWrite(target)
    // Into a folder that is a link cp goes, and into a file that is one too.
    if (stands?.isSymbolicLink()) {
      target = realpathSync.native(target)
      if (kindAt(target) !== 'folder') throw new Unfit(`${called(named)} is a link to the file ${called(target)}.`)
    }
    const isInto = kindAt(target) === 'folder'
    if (!isInto && (paths.length > 1 || to.endsWith('/')))
      throw new Unfit(`The folder ${called(named)} is not there. Make it first in the same line, with mkdir -p.`)
    for (const path of paths) {
      // With a / at its end cp of macOS takes what is in a folder, and not the folder.
      if (/(?:^|\/)\.?$/.test(path)) throw new Unfit(`Name “${path}” without what stands at its end.`)
      const from = whole(path)
      const [there, shown] = [target, named].map((folder) => (isInto ? join(folder, basename(from)) : folder)) as [
        string,
        string,
      ]
      copy(
        from,
        there,
        options.some((option) => /[Rra]/.test(option)),
      )
      if (isOwn(target)) continue
      goes.add(shown)
      if (called(there) !== called(shown)) goes.add(called(there))
      const real = found(from)
      if (isOwn(real)) continue
      takes.add(from)
      if (called(real) !== called(from)) takes.add(called(real))
    }
  }
  // Who names what goes into a new folder names that folder too.
  for (const one of folders) if (![...goes].some((path) => isInside(one, path))) goes.add(one)
  return { files, over: [...over], made, goes: [...goes], takes: [...takes], runs }
}

/**
 * Whether what is copied may be run where it goes: by its name, there or here, by the rights that it has, or that a file
 * has which it is written over, or because it begins like a script or a program, whatever it is called.
 */
function mayRun({ from, source, to, over }: { from: string; source: Stats; to: string; over: Stats | undefined }) {
  if ([from, to].some((path) => RUNS.test(basename(path)))) return true
  if (!source.isFile()) return false
  const hasRights = [source, over].some((one) => one?.isFile() && (one.mode & 0o111) !== 0)
  return hasRights || [from, to].some((path) => RUN_FILE.test(path)) || PROGRAM.test(beginOf(from))
}

/** How scripts and programs begin, of Linux, Windows and macOS, there for one kind of processor or for several. */
const PROGRAM =
  /^(?:#!|\x7fELF|MZ|\xfe\xed\xfa[\xce\xcf]|[\xce\xcf]\xfa\xed\xfe|\xca\xfe\xba[\xbe\xbf]|[\xbe\xbf]\xba\xfe\xca)/

/** The first letters of a file. One that Vecdo may not read cp cannot either. */
function beginOf(path: string): string {
  const file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const begin = Buffer.alloc(4)
    return begin.toString('latin1', 0, readSync(file, begin, 0, begin.length, 0))
  } finally {
    closeSync(file)
  }
}

/** How many files are named one by one. */
const NAMED = 12

/** What a line copies, in words for the independent check and for the user. */
export function copiesInWords({ files, over, made }: Copies): string {
  const named = files
    .slice(0, NAMED)
    .map(({ from, to }) => `${called(from)} to ${called(to)}${over.includes(to) ? ', which is there already' : ''}`)
  const more = files.length > NAMED ? `, and ${files.length - NAMED} more` : ''
  const isOver = over.length > 0 ? ' Vecdo keeps first what is written over.' : ''
  const folders = made.length > 0 && files.length === 0 ? ` It makes ${made.map(called).join(', ')}.` : ''
  return `It copies ${files.length === 1 ? 'one file' : `${files.length} files`} and does nothing else: ${named.join('; ')}${more}.${folders}${isOver} An Undo takes it back.`
}

/** Whether two looks at a line found the same: the same files to the same places, of which the same are there. */
export const sameCopies = (one: Copies, other: Copies): boolean => JSON.stringify(one) === JSON.stringify(other)

/** The folder above all of these, for where a copy goes in few words. */
export const goesInto = ({ files }: Copies): string => {
  const folders = [...new Set(files.map(({ to }) => called(dirname(to))))]
  return folders.reduce((above, one) => {
    let up = above
    while (!`${one}${sep}`.startsWith(`${up}${up === sep ? '' : sep}`)) up = dirname(up)
    return up
  }, folders[0] ?? '')
}
