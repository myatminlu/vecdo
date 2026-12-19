import { createHash } from 'node:crypto'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { execFileSync } from './processes.ts'

// What git keeps of the files of a repository, for the judging of commands, which starts no program itself
// (programs.test.ts): whether a git command of an agent, like git pull or git checkout main, brings another text into a
// script that the line runs after it, as the re-review of 65dbce5 asked. Read with git cat-file, git rev-parse and
// git ls-files, which read objects, refs and the index only, and run no filter, hook or other program of the repository.

/** How long the engine waits for git at most, before the line is asked instead. */
const WAIT_MS = 2_000

/** A file as git keeps it: its mode, like 100755, or 120000 for a link, and its object. */
export interface GitEntry {
  mode: string
  oid: string
}

/** An object of git: its name, its type, like blob, tree or commit, and its content. */
export interface GitObject {
  oid: string
  type: string
  content: Buffer
}

/** The environment of git here: no other computer, like the promisor of a partial clone, and no question. */
const env = () => ({ ...gitEnv(), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' })

/** Whether a text has a letter below the space, like a line break, which git would take as the end of a name. */
const hasControl = (text: string) => [...text].some((letter) => (letter.codePointAt(0) ?? 0) < 0x20)

/** What git keeps, which the tests replace. */
export const gitObjects = {
  /**
   * The objects that `names` stand for in the repository at `top`, like HEAD:scripts, by git cat-file --batch: their
   * type and content, `null` for one that is not there. `undefined` when git cannot tell, like a repository that it
   * cannot read, a name that it cannot take in a batch, or after `wait`. A name with @{, which ends a batch, is first
   * found with `commitOf`.
   */
  read(top: string, names: readonly string[], wait = WAIT_MS): (GitObject | null)[] | undefined {
    if (names.some((name) => hasControl(name) || name.includes('@{'))) return undefined
    let out: Buffer
    try {
      out = execFileSync(gitProgram(), [...unguardedGit(top), 'cat-file', '--batch'], {
        input: names.map((name) => `${name}\n`).join(''),
        env: env(),
        timeout: Math.min(wait, WAIT_MS),
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'ignore'],
      })
    } catch {
      return undefined
    }
    const found: (GitObject | null)[] = []
    let at = 0
    for (const name of names) {
      const end = out.indexOf(0x0a, at)
      if (end < 0) return undefined
      const header = out.subarray(at, end).toString('utf8')
      at = end + 1
      if (header === `${name} missing`) {
        found.push(null)
        continue
      }
      const [, oid, type, size] = /^([0-9a-f]{40}|[0-9a-f]{64}) (\w+) (\d+)$/.exec(header) ?? []
      if (oid === undefined || type === undefined || size === undefined) return undefined // ambiguous, or unknown here
      found.push({ oid, type, content: out.subarray(at, at + Number(size)) })
      at += Number(size) + 1
    }
    return found
  },
  /**
   * The commit that a name with @{ stands for, like @{upstream}, @{-1} or stash@{0}, by git rev-parse --verify: its
   * object, `null` when there is none, and `undefined` when git cannot tell, like a branch without an upstream.
   */
  commitOf(top: string, name: string, wait = WAIT_MS): string | null | undefined {
    if (hasControl(name) || name.startsWith('-')) return undefined
    try {
      const out = execFileSync(
        gitProgram(),
        [...unguardedGit(top), 'rev-parse', '--verify', '--quiet', `${name}^{commit}`],
        { encoding: 'utf8', env: env(), timeout: Math.min(wait, WAIT_MS), stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim()
      return /^[0-9a-f]{40,64}$/.test(out) ? out : undefined
    } catch (error) {
      // --verify --quiet ends with 1, saying nothing, for a name that is not there.
      return (error as { status?: number }).status === 1 ? null : undefined
    }
  },
  /**
   * The entries of the index of the repository at `top` for the files of a folder, by its path from there with /, `''`
   * for the top, by git ls-files: their paths from the top, `[]` when the index has none. Once for all the files of a
   * folder that a line runs or reads, like package.json and .npmrc. On a file system that does not tell capitals from
   * small letters, each way of writing the folder. `undefined` when git cannot tell.
   */
  staged(
    top: string,
    folder: string,
    anyCase: boolean,
    wait = WAIT_MS,
  ): (GitEntry & { stage: string; path: string })[] | undefined {
    if (hasControl(folder)) return undefined
    // The files right in the folder: * of a glob does not go into folders, and \ keeps the letters of the glob as letters.
    const files = `${folder.replace(/[\\*?[\]]/g, '\\$&')}${folder ? '/' : ''}*`
    try {
      const out = execFileSync(
        gitProgram(),
        [
          ...unguardedGit(top),
          'ls-files',
          '--stage',
          '-z',
          '--full-name',
          '--',
          `:(top,glob${anyCase ? ',icase' : ''})${files}`,
        ],
        { encoding: 'utf8', env: env(), timeout: Math.min(wait, WAIT_MS), stdio: ['ignore', 'pipe', 'ignore'] },
      )
      return out
        .split('\0')
        .filter(Boolean)
        .map((line) => {
          const tab = line.indexOf('\t')
          const [mode = '', oid = '', stage = ''] = line.slice(0, tab).split(' ')
          return { mode, oid, stage, path: line.slice(tab + 1) }
        })
    } catch {
      return undefined
    }
  },
}

/** The object that git makes of `bytes`, with the hash of a repository whose objects are as long as `like`. */
export function blobId(bytes: Buffer, like: string): string {
  return createHash(like.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex')
}

/** The entries of a tree of git, by their names. */
export function treeEntries(content: Buffer, like: string): Map<string, GitEntry> {
  const length = like.length / 2
  const entries = new Map<string, GitEntry>()
  let at = 0
  while (at < content.length) {
    const space = content.indexOf(0x20, at)
    const zero = content.indexOf(0, space + 1)
    if (space < 0 || zero < 0 || zero + 1 + length > content.length) break
    const mode = content.subarray(at, space).toString('utf8')
    const name = content.subarray(space + 1, zero).toString('utf8')
    entries.set(name, { mode, oid: content.subarray(zero + 1, zero + 1 + length).toString('hex') })
    at = zero + 1 + length
  }
  return entries
}
