import { lstatSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { readItself } from './own-files.ts'
import { gitProgram, realPath } from './platform.ts'

// The settings files of git, read as git reads them but without starting one: for what `policy.ts` says of a line before
// it runs, and for the hooks that they name, which the engine turns off for every git of its own (`unguardedGit`).

/** How much of one settings file is read, and how many files: more than anybody has. */
const MOST_BYTES = 16 * 1024 * 1024
const MOST_FILES = 500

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
    if (/\s/.test(char)) at++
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
 * The value that begins at a place of a settings file, and where the next line begins: without its quotes, with its
 * escapes, over lines that end with a backslash, up to a comment.
 */
function valueAt(text: string, start: number): { value: string; end: number } {
  let value = ''
  let quoted = false
  let isComment = false
  let at = start
  for (; at < text.length && text[at] !== '\n'; at++) {
    const char = text[at] ?? ''
    if (isComment) continue
    if (char === '\\') {
      const next = text[++at] ?? ''
      value += next === '\n' ? '' : next === 'n' ? '\n' : next === 't' ? '\t' : next === 'b' ? '\b' : next
    } else if (char === '"') quoted = !quoted
    else if (!quoted && (char === '#' || char === ';')) isComment = true
    else value += char
  }
  return { value: value.trim(), end: at + 1 }
}

/** The files that the settings of `file` include, also those of a condition, like [includeIf "gitdir:~/work/"]. */
export function includedBy(file: string, settings: readonly [string, string][]): string[] {
  return settings
    .filter(([key, value]) => /^include(if\..*)?\.path$/s.test(key) && value !== '')
    .map(([, value]) => resolve(dirname(file), value.replace(/^~(?=\/|$)/, homedir())))
}

/** The names of the hooks that settings define themselves, like "lint" of [hook "lint"], each once. */
function namesOfHooks(settings: readonly [string, string][]): string[] {
  return settings.flatMap(([key]) => /^hook\.(.*)\.[^.]+$/s.exec(key)?.[1] ?? [])
}

/**
 * The names of all hooks that the settings of git define for a git that works in `folder`, or that has no repository
 * yet: those of the system, of the user and of every repository from the folder up, with what they include. Rather one
 * too many, because to turn off one that is not there does nothing. No setting of git turns all of them off at once.
 */
export function hooksInSettings(folder: string | null): string[] {
  const home = homedir()
  const ofUser = [join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'git', 'config'), join(home, '.gitconfig')]
  const waiting = [...ofSystem(), ...ofUser, ...(folder === null ? [] : ofRepositories(folder))]
  const seen = new Set<string>()
  const names = new Set<string>()
  for (const file of waiting) {
    if (seen.has(file)) continue
    seen.add(file)
    if (seen.size > MOST_FILES) throw new Error(`The settings of git include more than ${MOST_FILES} files`)
    const text = textOf(file)
    if (text === null) continue
    const settings = gitSettings(text)
    for (const name of namesOfHooks(settings)) names.add(name)
    waiting.push(...includedBy(file, settings))
  }
  // Letters that are none cannot be given to git again.
  const unclear = [...names].find((name) => /[\uFFFD\0]/.test(name))
  if (unclear !== undefined) throw new Error(`Vecdo cannot read the name of a hook in the settings of git: ${unclear}`)
  return [...names]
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

function real(folder: string): string {
  try {
    return realPath(folder)
  } catch {
    return resolve(folder) // not there
  }
}

/** The path that a small file of git names, from the folder of the file. `null` when it is no such file. */
function pathIn(file: string, form: RegExp): string | null {
  const text = readItself(file, { limit: 64 * 1024, follow: true })?.toString('utf8')
  const path = text === undefined ? undefined : form.exec(text)?.[1]?.trim()
  return path ? resolve(dirname(file), path) : null
}

/**
 * The text of a settings file, `null` when there is none. One that git may read and Vecdo cannot, like a pipe or a file
 * without an end, is an error: no git of the engine starts beside settings that nobody knows.
 */
function textOf(file: string): string | null {
  const text = readItself(file, { limit: MOST_BYTES, follow: true })
  if (text) return text.toString('utf8')
  let kind: ReturnType<typeof statSync>
  try {
    kind = statSync(file, { throwIfNoEntry: false })
  } catch {
    return null // in a folder that nobody may look into, so git cannot either
  }
  if (kind?.isFIFO() || kind?.isSocket() || (kind?.isFile() && kind.size > MOST_BYTES))
    throw new Error(`Vecdo cannot read the settings of git in ${file}`)
  return null
}
