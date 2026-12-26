import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { readItself } from './own-files.ts'
import { gitProgram } from './platform.ts'
import { execFileSync } from './processes.ts'

// The settings files of git, read as git reads them but without starting one: for what `policy.ts` says of a line before
// it runs, and for the hooks that they define, which the engine turns off for every git of its own (`unguardedGit`).
// Where Vecdo cannot tell what git reads, it says so, and nothing goes on as if there was nothing.

/** How much of one settings file is read, and how many files: more than anybody has. */
const MOST_BYTES = 16 * 1024 * 1024
const MOST_FILES = 200

/** What git takes for a gap in a line: not each of the many that JavaScript knows. */
const GAP = /[ \t\r]/

/**
 * Every setting of the text of a settings file of git, by its whole name, like filter.lfs.clean, with its value: sections
 * and names in small letters, the name between them as it is written. Also with several of them in one line, as git takes
 * them. What git would not understand, with which it ends, is left out up to the end of its line.
 */
export function gitSettings(text: string): [string, string][] {
  const found: [string, string][] = []
  const all = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  let section = ''
  let at = 0
  const restOfLine = () => {
    const end = all.indexOf('\n', at)
    at = end < 0 ? all.length : end + 1
  }
  while (at < all.length) {
    const char = all[at] ?? ''
    if (char === '\n' || GAP.test(char)) at++
    else if (char === '[') {
      const header = /\[\s*([^\]\s"]+)(?:\s+"((?:[^"\\\n]|\\[^\n])*)")?\s*\]/y
      header.lastIndex = at
      const [whole, name = '', sub] = header.exec(all) ?? []
      if (whole === undefined) restOfLine()
      else {
        section = sub === undefined ? name.toLowerCase() : `${name.toLowerCase()}.${sub.replace(/\\(.)/g, '$1')}`
        at += whole.length
      }
    } else {
      const named = /([A-Za-z][A-Za-z0-9-]*)[ \t]*(=?)/y
      named.lastIndex = at
      const [whole, name = '', equals] = named.exec(all) ?? []
      if (whole === undefined) {
        restOfLine() // a comment, or nothing that git knows
        continue
      }
      at += whole.length
      let value = 'true'
      if (equals) {
        const read = valueAt(all, at)
        value = read.value
        at = read.end
      } else restOfLine()
      if (section) found.push([`${section}.${name.toLowerCase()}`, value])
    }
  }
  return found
}

/**
 * The value that begins at a place of a settings file, and where the next line begins: without its quotes and the gaps
 * around it that stand in none, with its escapes, over lines that end with a backslash, up to a comment.
 */
function valueAt(text: string, start: number): { value: string; end: number } {
  let value = ''
  // Where the gap at its end begins.
  let gap = 0
  let quoted = false
  let isComment = false
  let at = start
  for (; at < text.length && text[at] !== '\n'; at++) {
    const char = text[at] ?? ''
    if (isComment) continue
    if (!quoted && GAP.test(char)) {
      gap ||= value.length
      if (value) value += char
      continue
    }
    if (!quoted && (char === '#' || char === ';')) {
      isComment = true
      continue
    }
    gap = 0
    if (char === '\\') {
      const next = text[++at] ?? ''
      value += next === '\n' ? '' : next === 'n' ? '\n' : next === 't' ? '\t' : next === 'b' ? '\b' : next
    } else if (char === '"') quoted = !quoted
    else value += char
  }
  return { value: gap > 0 ? value.slice(0, gap) : value, end: at + 1 }
}

/** The settings of one file of git: by the path that names it, and by that in the folder where it really is. */
interface SettingsFile {
  file: string
  place: string
  settings: [string, string][]
}

/**
 * The settings of these files and of all that they include, also under a condition, like [includeIf "gitdir:~/work/"]:
 * each file once, in the order in which git comes to them. `read` gives the text of a file, `null` when there is none.
 * `isWhole`: not where git may read one that Vecdo cannot find. `home`: the home folder of whose settings they are.
 */
export function settingsFrom(
  files: readonly string[],
  read: (file: string) => string | null,
  home = homedir(),
): { found: SettingsFile[]; isWhole: boolean } {
  const found: SettingsFile[] = []
  const seen = new Set<string>()
  let isWhole = true
  const visit = (file: string) => {
    if (seen.has(file)) return
    if (seen.size >= MOST_FILES) {
      isWhole = false
      return
    }
    seen.add(file)
    const text = read(file)
    if (text === null) return
    // The same file from the same folder by another way, like one that includes itself.
    const place = join(real(dirname(file)), basename(file))
    if (place !== file && seen.has(place)) return
    seen.add(place)
    const settings = gitSettings(text)
    found.push({ file, place, settings })
    for (const [key, value] of settings) {
      if (!/^include(if\..*)?\.path$/s.test(key) || value === '') continue
      const path = pathInSettings(value, home)
      // As it is written: where a link and ".." stand in it, only the system says where that leads.
      const from = (path: string) => (isAbsolute(path) ? path : `${dirname(file)}/${path}`)
      if (path === null) isWhole = false
      else visit(from(path))
      // The git of today takes :(optional) of an include for the beginning of the name.
      if (value.startsWith(':(')) visit(from(value))
    }
  }
  for (const file of files) visit(file)
  return { found, isWhole }
}

/**
 * A path of the settings of git as git takes it: ~/ is the home folder, ~name/ that of a user, and %(prefix)/ where git
 * itself is, also after :(optional), with which it need not be there. `null` for one that Vecdo cannot tell.
 */
export function pathInSettings(value: string, home = homedir()): string | null {
  const path = value.replace(/^:\(optional\)/, '')
  // Letters that are none, and what git may read one day as more than a path.
  if (/[\uFFFD\0]|^:\(/.test(path)) return null
  const start = /^(~[^/]*|%\(prefix\)(?=\/))/.exec(path)?.[0]
  if (start === undefined) return path
  const folder = start === '~' ? home : startOf(start)
  return folder === null ? null : folder + path.slice(start.length)
}

/** What ~name and %(prefix) are, once git said it. */
const starts = new Map<string, string>()

/** Asks git itself, because only the system knows the folders of its users: it reads this one value and runs nothing. */
function startOf(start: string): string | null {
  const known = starts.get(start)
  if (known !== undefined) return known
  try {
    const asked = ['-c', `vecdo.path=${start}/`, 'config', '--type=path', '--get', 'vecdo.path']
    const said = execFileSync(gitProgram(), asked, {
      ...{ cwd: parse(homedir()).root, encoding: 'utf8', timeout: 10_000, windowsHide: true },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const folder = said.replace(/\/?\r?\n$/, '')
    if (!isAbsolute(folder)) return null
    starts.set(start, folder)
    return folder
  } catch {
    return null // a user that is not there, with which git ends as well
  }
}

/**
 * The hooks that the settings of git define for a git that works in `folder`, or that has no repository yet: those of
 * the system, of the user and of every repository from the folder up, with what they include. Each by what its settings
 * begin with: `hook.lint` of [hook "lint"], and `hook` of [hook], which git runs as well. Rather one too many, because to
 * turn off one that is not there does nothing. No setting of git turns all of them off at once.
 */
export function hooksInSettings(folder: string | null): string[] {
  const home = homedir()
  // The settings that the environment of the engine names in the place of others.
  const named = [process.env.GIT_CONFIG_SYSTEM, process.env.GIT_CONFIG_GLOBAL].filter((file) => file !== undefined)
  const ofUser = [join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'git', 'config'), join(home, '.gitconfig')]
  const files = [...ofSystem(), ...named, ...ofUser, ...(folder === null ? [] : ofRepositories(folder))]
  const { found, isWhole } = settingsFrom(files, textOf)
  if (!isWhole) throw new Error('Vecdo cannot tell which files the settings of git include')
  const hooks = found.flatMap(({ settings }) =>
    settings.flatMap(([key]) => /^(hook(?:\..*)?)\.[^.]+$/s.exec(key)?.[1] ?? []),
  )
  // Letters that are none cannot be given to git again.
  const unclear = hooks.find((hook) => /[\uFFFD\0]/.test(hook))
  if (unclear !== undefined) throw new Error(`Vecdo cannot read the name of a hook in the settings of git: ${unclear}`)
  return [...new Set(hooks)]
}

/** Where git may keep the settings of the system: beside itself, and in the places of Homebrew. */
function ofSystem(): string[] {
  const beside = ['..', '../..'].map((up) => resolve(dirname(gitProgram()), up, 'etc', 'gitconfig'))
  if (process.platform === 'win32')
    return [join(process.env.ProgramData || 'C:\\ProgramData', 'Git', 'config'), ...beside]
  const brew = process.platform === 'darwin' ? '/opt/homebrew' : '/home/linuxbrew/.linuxbrew'
  return ['/etc/gitconfig', `${brew}/etc/gitconfig`, '/usr/local/etc/gitconfig', ...beside]
}

/** The settings files of each repository that a folder is in, or is itself, like one without a working folder. */
function ofRepositories(folder: string): string[] {
  const files: string[] = []
  // From where the folder really is, as git goes up.
  for (let place = real(folder); ; place = dirname(place)) {
    const dotGit = join(place, '.git')
    const isOne = lstatSync(join(place, 'HEAD'), { throwIfNoEntry: false }) !== undefined
    for (const git of [pathIn(dotGit, /^gitdir: (.+)$/m) ?? dotGit, ...(isOne ? [place] : [])]) {
      const common = pathIn(join(git, 'commondir'), /^(.+)$/m) ?? git
      files.push(join(common, 'config'), join(git, 'config.worktree'))
    }
    if (dirname(place) === place) return files
  }
}

/** Where a folder really is, as the system goes there: also when ".." comes after a link. */
function real(folder: string): string {
  try {
    return realpathSync.native(folder)
  } catch {
    return resolve(folder) // not there
  }
}

/** The folder that a small file of git names, from the folder of the file. `null` when it is no such file. */
function pathIn(file: string, form: RegExp): string | null {
  const text = readItself(file, { limit: 64 * 1024, follow: true })?.toString('utf8')
  const path = text === undefined ? undefined : form.exec(text)?.[1]?.trim()
  return path ? real(isAbsolute(path) ? path : `${dirname(file)}/${path}`) : null
}

/**
 * The text of a settings file, `null` when there is none, or none that this user may read, with which git ends. One that
 * git may read and Vecdo did not, like a pipe, a file without an end or one that is changed in this moment, is an error:
 * no git of the engine starts beside settings that nobody knows.
 */
function textOf(file: string): string | null {
  const text = readItself(file, { limit: MOST_BYTES, follow: true })
  if (text) return text.toString('utf8')
  try {
    const kind = statSync(file, { throwIfNoEntry: false })
    if (!kind || kind.isDirectory() || real(file) === '/dev/null') return null
    accessSync(file, constants.R_OK)
  } catch {
    return null
  }
  throw new Error(`Vecdo cannot read the settings of git in ${file}`)
}
