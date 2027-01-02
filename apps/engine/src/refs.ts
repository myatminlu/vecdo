import { type Dirent, lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { isOf, lettersOf, wordsIn } from './letters.ts'
import { readItself } from './own-files.ts'

// The names that a repository has for its commits, read from the files of git as git reads them and without starting one:
// for what a push writes (`pushOf` in policy.ts), and for the branches that words may mean (their-pushes.ts).

/** Where a repository keeps its names: what each worktree has for itself, and what all of them share. */
export interface GitFolders {
  gitDir: string
  common: string
}

/** So many files are looked through for the branches of a repository, and so much of its list of packed ones is read. */
const MOST_FILES = 5_000
const MOST_BYTES = 16 * 1024 * 1024
const HEX = lettersOf('0123456789abcdef')
const FOLLOWS = 'ref:'

function textOf(path: string, limit: number): string | null {
  try {
    return readItself(path, { limit, follow: true })?.toString('utf8') ?? null
  } catch {
    return null
  }
}

/** The lines of the names that lie packed in one file, each with its commit. None of them stands for another one. */
function packedLines(common: string): string[] {
  const lines = (textOf(join(common, 'packed-refs'), MOST_BYTES) ?? '').split('\n')
  return lines.filter((line) => HEX.has(line[0] ?? ''))
}

/** Those names, whole, like refs/heads/main. */
const packedIn = (common: string): string[] =>
  packedLines(common).map((line) => line.slice(line.indexOf(' ') + 1).trim())

/**
 * What a file of git by a name is: a commit, `other` where it stands for another name, also as a link, or where nobody can
 * read it, or `null` for none.
 */
function fileOf(folder: string, name: string): 'commit' | 'other' | null {
  const path = join(folder, name)
  try {
    const kind = lstatSync(path, { throwIfNoEntry: false })
    if (!kind || kind.isDirectory()) return null
    if (!kind.isFile()) return 'other'
  } catch {
    return 'other'
  }
  const text = textOf(path, 4_096)
  if (text !== null && isOf(text.trim(), HEX)) return 'commit'
  // Beside its names git has other files there too, like its settings.
  return name.startsWith('refs/') || text === null || text.trimStart().startsWith(FOLLOWS) ? 'other' : null
}

/**
 * What a push of this name writes, where nothing says the other side: a `branch` or a `tag` that is called the same, or
 * `nothing` where no such name is there yet. `null`: maybe another one, because git follows a name that stands for another
 * and takes names from more places than these two.
 */
export function writtenBy(name: string, { gitDir, common }: GitFolders): 'branch' | 'tag' | 'nothing' | null {
  const packed = new Set(packedIn(common))
  const at = (ref: string) => fileOf(common, ref) ?? (packed.has(ref) ? 'commit' : null)
  const branch = at(`refs/heads/${name}`)
  if (branch !== null) return branch === 'commit' ? 'branch' : null
  const tag = at(`refs/tags/${name}`)
  if (tag !== null) return tag === 'commit' ? 'tag' : null
  const elsewhere = [`refs/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`]
  if (elsewhere.some((ref) => at(ref) !== null || fileOf(gitDir, ref) !== null)) return null
  return fileOf(gitDir, name) === null && fileOf(common, name) === null ? 'nothing' : null
}

/** The commit that a whole name has, like refs/remotes/origin/main. `null`: there is none, or it stands for another. */
export function commitOf(common: string, ref: string): string | null {
  const own = fileOf(common, ref)
  if (own !== null) return own === 'commit' ? (textOf(join(common, ref), 4_096)?.trim() ?? null) : null
  const line = packedLines(common).find((one) => one.endsWith(` ${ref}`))
  return line === undefined ? null : line.slice(0, line.indexOf(' '))
}

/** Every file below a folder, by its way from there, as far as anybody has so many. */
export function filesBelow(folder: string): string[] {
  const found: string[] = []
  const open = ['']
  let looked = 0
  for (let at = open.pop(); at !== undefined && looked < MOST_FILES; at = open.pop()) {
    let entries: Dirent[]
    try {
      entries = readdirSync(join(folder, at), { withFileTypes: true })
    } catch {
      continue
    }
    looked += entries.length
    for (const entry of entries) {
      const name = at === '' ? entry.name : `${at}/${entry.name}`
      if (entry.isDirectory()) open.push(name)
      else found.push(name)
    }
  }
  return found
}

const HEADS = 'refs/heads/'
const REMOTES = 'refs/remotes/'

/**
 * The branches that a repository knows, its own and those of its servers, each by its name alone, and those that a server
 * of it takes for its main one.
 */
export function branchesIn(common: string): { names: ReadonlySet<string>; mains: ReadonlySet<string> } {
  const names = new Set<string>()
  const mains = new Set<string>()
  const own = filesBelow(join(common, 'refs', 'heads')).map((name) => `${HEADS}${name}`)
  const ofServers = filesBelow(join(common, 'refs', 'remotes')).map((name) => `${REMOTES}${name}`)
  for (const ref of [...own, ...ofServers, ...packedIn(common)]) {
    if (ref.startsWith(HEADS)) names.add(ref.slice(HEADS.length))
    if (!ref.startsWith(REMOTES)) continue
    const end = ref.indexOf('/', REMOTES.length)
    const name = end < 0 ? '' : ref.slice(end + 1)
    if (name !== 'HEAD') {
      if (name !== '') names.add(name)
      continue
    }
    const [sign, to = ''] = wordsIn(textOf(join(common, ref), 4_096) ?? '')
    const server = ref.slice(0, end + 1)
    if (sign === FOLLOWS && to.startsWith(server)) mains.add(to.slice(server.length))
  }
  return { names, mains }
}
