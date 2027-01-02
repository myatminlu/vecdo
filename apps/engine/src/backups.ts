import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
} from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { BACKUP_DAYS, type Backup, RequestError } from '@vecdo/protocol'
import {
  DATABASE_BYTES,
  DATABASES_SHARE,
  type DatabaseContext,
  type DatabaseItems,
  type DatabaseUndo,
  databaseAway,
  databaseBack,
  databaseCopied,
  databaseInTheWay,
  findServer,
  NothingThere,
  prepareDatabase,
  tidyDatabase,
} from './database-backups.ts'
import { type FindServer, TookTooLong } from './database-servers.ts'
import { shown } from './databases.ts'
import { type DatabaseAt, keyOfDatabase } from './databases-taken.ts'
import { envFilesIn, stampOf } from './env-files.ts'
import { forgetWorktree } from './forget-worktree.ts'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { copyTree, digestOf, lookAtTree, NotKept, readTree, sameTree, type TreeEntry, tooBig } from './kept-files.ts'
import { notCommitted } from './not-committed.ts'
import { copyOwn, readOwn, removeTree, writeOwn } from './own-files.ts'
import { freeOn, isInside, serverEnv } from './platform.ts'
import { type Goes, isTemporary, SHARED, sharedWhy } from './policy.ts'
import { execFile } from './processes.ts'
import { areHarmless } from './repository-settings.ts'
import { backupOf, type KeptRow, type Store } from './store.ts'
import { bytesInWords } from './trash.ts'
import { refsWayIsOwn, stashEntry, vecdoChanges, writeRefs } from './turn-git.ts'
import { Gates, linesOf, rename, unname } from './unnamed.ts'

const exec = promisify(execFile)

/** Commits that Vecdo makes for itself, never in a repository of the user. */
export const US = {
  GIT_AUTHOR_NAME: 'Vecdo',
  GIT_AUTHOR_EMAIL: 'vecdo@localhost',
  GIT_COMMITTER_NAME: 'Vecdo',
  GIT_COMMITTER_EMAIL: 'vecdo@localhost',
}

async function git(cwd: string, args: string[], env: Record<string, string> = {}, timeout = 0): Promise<string> {
  const { stdout } = await exec(gitProgram(), [...unguardedGit(cwd), ...args], {
    env: gitEnv({ ...process.env, ...env }),
    timeout,
  })
  return stdout.trim()
}

/**
 * The environment of git where it talks to a server: with the settings of the system, as every fetch of the engine has
 * them (`gitEnv`). Often only those name the program that knows the sign-in of the user, like the git of Xcode with
 * osxkeychain, and without it nothing of a private repository could be kept.
 */
const toServer = (): NodeJS.ProcessEnv => ({ ...process.env, ...serverEnv(), GIT_NO_REPLACE_OBJECTS: '1' })

/** Git that talks to a server, not longer than Vecdo waits for one. */
async function gitOnServer(cwd: string, args: string[]): Promise<string> {
  const options = { env: toServer(), timeout: SERVER_MS }
  const { stdout } = await exec(gitProgram(), [...unguardedGit(cwd), ...args], options)
  return stdout.trim()
}

/**
 * Git that only reads, in a repository whose settings an agent may write (`KeptRepository.inside`): for commands that
 * start no program, whatever the settings say, once git does not fetch what is missing there either.
 */
const reads: typeof git = (cwd, args, env = {}, timeout = SERVER_MS) =>
  git(cwd, args, { ...env, GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0' }, timeout)

/** The git that looks into a repository of a task. */
const readerOf = ({ inside }: Pick<KeptRepository, 'inside'>) => (inside ? reads : git)

/**
 * Git as the git of an agent reads its settings: with those of the system too, which the engine's own git leaves out on
 * macOS (`gitEnv`), because a filter that they name would run outside the guard. Only for commands that read what the
 * settings say and run nothing that they name, like `config --get`, `for-each-ref` and `remote get-url`: what a push
 * of an agent writes is what its git reads there, like `push.default` in the gitconfig of Homebrew, and the engine has
 * to see the same.
 */
async function gitAsAgents(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec(gitProgram(), [...unguardedGit(cwd), ...args], { env: process.env })
  return stdout.trim()
}

/**
 * Git of the engine that writes `refs` of a repository of the user, only where git keeps them, never through a link that
 * something in the guard put on the way: in the box of `writeRefs`. A command that writes more, like the index, the files
 * or the settings, which that box would close (`more`), only when the way to them is clean before and after it.
 */
async function gitOnRefs(cwd: string, refs: string[], args: string[], more = false): Promise<void> {
  const named = refs.map((ref) => {
    if (ref === 'refs/stash') return 'the stash'
    const branch = branchIn(ref)
    return branch === null ? ref : `the branch ${branch}`
  })
  const notOwn = () => new NotKept(`a link is on the way to ${named.join(' and ')} in the git folder`)
  if (!(await refsWayIsOwn(cwd, refs))) throw notOwn()
  if (more) await git(cwd, args)
  else if (!(await writeRefs(cwd, refs, args))) {
    throw (await refsWayIsOwn(cwd, refs)) ? new NotKept(`git could not change ${named.join(' and ')}`) : notOwn()
  }
  if (!(await refsWayIsOwn(cwd, refs))) throw notOwn()
}

/** Lists of a folder with many files are longer than the 1 MB that `git` takes. */
const LISTS = 256 * 1024 * 1024

type Unlooked = 'skip-worktree' | 'assume-unchanged'
const UNLOOKED: Unlooked[] = ['skip-worktree', 'assume-unchanged']

/** A file or a submodule that an index names. */
interface Listed {
  path: string
  mode: string
  /** The object that the index has of it. */
  sha: string
  /** The folder of another repository, of which the index has only the commit. */
  submodule: boolean
  /** Git was told not to look at it, by the names of `update-index`: `skip-worktree` and `assume-unchanged`. */
  unlooked: Unlooked[]
}

/** What the index of a folder names. `env`: with another index than its own. */
export async function listedIn(cwd: string, env: Record<string, string> = {}): Promise<Listed[]> {
  // "H 100644 <object> 0\t<path>": S and small letters are what git does not look at.
  return (await gitWith(cwd, ['--no-optional-locks', 'ls-files', '--stage', '-v', '-z'], '', env))
    .split('\0')
    .flatMap((entry) => {
      const [, tag = '', mode = '', sha = '', path = ''] = /^(\S) (\d+) (\w+) \d\t(.*)$/s.exec(entry) ?? []
      const unlooked = UNLOOKED.filter((one) => (one === 'skip-worktree' ? /S/i : /[a-z]/).test(tag))
      return path ? [{ path, mode, sha, submodule: mode === '160000', unlooked }] : []
    })
}

/** How a system says that a file is where a folder of a path was. Windows only says that nothing is there. */
const isNoFolder = (error: unknown) => ['ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')

/** What is at a path that an index names: `null` when nothing is, and `blocked` when a file is where its folder was. */
function lookAt(cwd: string, path: string): Stats | 'blocked' | null {
  try {
    return lstatSync(join(cwd, path), { throwIfNoEntry: false }) ?? null
  } catch (error) {
    if (isNoFolder(error)) return 'blocked'
    throw error
  }
}
function foundAt(cwd: string, path: string): Stats | null {
  const found = lookAt(cwd, path)
  return found === 'blocked' ? null : found
}

/**
 * Whether something stands in the way of what git writes at a path that an index names: what is there, or a file where
 * its folder was. Of such a file Windows says only that nothing is there, so the folders above are looked at too, each
 * of them once (`above`).
 */
function isInTheWay(cwd: string, path: string, above: Map<string, boolean>): boolean {
  return lookAt(cwd, path) !== null || isBehindFile(cwd, path, above)
}

/** Whether the nearest thing that is there above a path is no folder. */
function isBehindFile(cwd: string, path: string, known: Map<string, boolean>): boolean {
  const above = dirname(path)
  if (above === '.' || above === path) return false
  const before = known.get(above)
  if (before !== undefined) return before
  let behind: boolean
  try {
    const found = statSync(join(cwd, above), { throwIfNoEntry: false })
    behind = found ? !found.isDirectory() : isBehindFile(cwd, above, known)
  } catch (error) {
    if (!isNoFolder(error)) throw error
    behind = true
  }
  known.set(above, behind)
  return behind
}

const isThere = (cwd: string, { path }: Listed): boolean => foundAt(cwd, path) !== null

/**
 * The files of a folder that differ from its index although git says that nothing changed, because it was told not to
 * look at them, like a setting that somebody changed for themselves. One that is not there is none: a sparse checkout
 * leaves many out in the same way.
 */
export async function changedUnlooked(cwd: string): Promise<string[]> {
  const files = (await listedIn(cwd)).filter(({ unlooked, submodule }) => unlooked.length > 0 && !submodule)
  const there = files.flatMap((file) => {
    const found = foundAt(cwd, file.path)
    return found ? [{ ...file, plain: found.isFile() && isOneLine(file.path) }] : []
  })
  const plain = there.filter((file) => file.plain)
  if (plain.length === 0) return there.map(({ path }) => path)
  const names = plain.map(({ path }) => `${path}\n`).join('')
  const now = (await gitWith(cwd, ['hash-object', '--stdin-paths'], names)).split('\n')
  const same = new Set(plain.filter(({ sha }, n) => now[n] === sha))
  return there.filter((file) => !same.has(file)).map(({ path }) => path)
}

/**
 * Whether git reads a path in a list of lines as it is: it takes one that begins with a quote for one that is quoted, and
 * the last sign of `Icon\r`, as macOS names the icon of a folder, for the end of a line of Windows.
 */
const isOneLine = (path: string) => !/\n|\r$/.test(path) && !path.startsWith('"')

/** The hash of each of these files as it is on the disk, without what the filters of git make of it. */
async function hashesOf(cwd: string, paths: string[]): Promise<string[]> {
  const names = paths.map((path) => `${path}\n`).join('')
  return (await gitWith(cwd, ['hash-object', '--no-filters', '--stdin-paths'], names)).split('\n')
}

/**
 * `git add --all` of the engine, outside the guard, without the submodules of the index: git looks into each one that it
 * adds, with the settings of the git folder that its `.git` file names, which an agent can make in its workspace, like
 * a filter, whose program would run here (the review of 2026-12-11). No setting keeps `add` out of them, unlike the
 * other commands (`UNGUARDED_GIT`). A submodule whose commit a task changed is added by the agent itself.
 *
 * With the files that git was told not to look at, when they are there: what changed in one is in no commit, and nobody
 * is told of it. `env` names an index of the engine's own, so that the one of the folder still leaves them alone. And with
 * those that a sparse checkout leaves out and that are there all the same, which `add` passes over without a word.
 *
 * Another repository in the folder is only the commit that it is at. One that has none yet git does not add, and then
 * nothing else either: so such ones are left out, and all else is added. `exact`: it fails there and says so, for where
 * nothing may be in the folder that the index does not say, like before a merge, and in the folder of the user itself.
 */
export async function addAll(
  cwd: string,
  env: { GIT_INDEX_FILE: string } & Record<string, string>,
  { exact = false }: { exact?: boolean } = {},
): Promise<void> {
  const listed = await listedIn(cwd, env)
  const unlooked = listed.filter((file) => file.unlooked.length > 0 && isThere(cwd, file))
  await tellToLook(cwd, unlooked, true, env)
  const add = (without: string[]) => {
    const paths = ['.', ...without.map((path) => `:(exclude,literal)${path}`)].map((path) => `${path}\0`).join('')
    return gitWith(cwd, ['add', '--all', '--sparse', '--pathspec-from-file=-', '--pathspec-file-nul'], paths, env)
  }
  const submodules = listed.filter(({ submodule }) => submodule).map(({ path }) => path)
  try {
    await add(submodules)
  } catch (error) {
    const others = exact ? [] : await unnamedIn(cwd, env)
    if (others.length === 0) throw error
    await add([...submodules, ...others.map((path) => path.replace(/\/$/, ''))])
  }
}

/** The repositories in a folder that its index does not name, like one that was cloned there, as in `repositoriesIn`. */
async function unnamedIn(cwd: string, env: Record<string, string> = {}): Promise<string[]> {
  const args = ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z']
  // Git goes into every other folder, and names what is in it.
  return (await gitWith(cwd, args, '', env)).split('\0').filter((path) => path.endsWith('/'))
}

/**
 * The repositories in a folder that are not its own, like `vendor/lib/`: those that somebody cloned or began there, another
 * worktree, and the submodules that are set up. No copy of the folder has what is in one, only at which commit it is,
 * because the git that makes it goes into none (`UNGUARDED_GIT`), and nobody can say what of it is elsewhere too, because an
 * agent can write what one says of its servers. Not those in what git ignores, and not one that was begun in a folder of
 * which the project has files: these are kept like all others.
 */
export async function repositoriesIn(cwd: string): Promise<string[]> {
  const isSetUp = ({ path }: Listed) => {
    const found = foundAt(cwd, path)
    return found !== null && !(found.isDirectory() && readdirSync(join(cwd, path)).length === 0)
  }
  const submodules = (await listedIn(cwd)).filter((file) => file.submodule && isSetUp(file))
  return [...(await unnamedIn(cwd)), ...submodules.map(({ path }) => `${path}/`)]
}

/** Has an index look at these files again, or leave them alone as it did before. */
async function tellToLook(
  cwd: string,
  files: Listed[],
  look: boolean,
  env: Record<string, string> = {},
): Promise<void> {
  // Git does only one of the two at a time.
  for (const one of UNLOOKED) {
    const names = files.filter(({ unlooked }) => unlooked.includes(one)).map(({ path }) => `${path}\0`)
    if (names.length > 0)
      await gitWith(cwd, ['update-index', `--${look ? 'no-' : ''}${one}`, '-z', '--stdin'], names.join(''), env)
  }
}

/** Git with `input` on its standard input and room for long lists, which it answers as it is. */
export function gitWith(cwd: string, args: string[], input: string, env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const command = [...unguardedGit(cwd), ...args]
    const options = { env: gitEnv({ ...process.env, ...env }), maxBuffer: LISTS }
    const child = execFile(gitProgram(), command, options, (error, stdout) => (error ? reject(error) : resolve(stdout)))
    // Git may end before it reads, like when it needs nothing: what it answers says how it went.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}

/**
 * What Vecdo's own repositories of a folder without git are set to: to keep their files without compressing them. Such
 * folders often hold large media, like videos and 3D models, that do not get smaller, and compressing a video of 200 MB
 * that an agent had made kept the next message waiting 18 s instead of 4.5 s. As the owner chose on 2026-12-10. The
 * repositories of the user keep the compression of git.
 */
const PLAIN: [string, string][] = [
  ['core.compression', '0'],
  ['pack.compression', '0'],
  // A file above this, like a video, is kept whole: git does not look for what it shares with the others, which took
  // longer with each new video. Its changes are not shown line by line, which it has none of anyway.
  ['core.bigFileThreshold', '10m'],
]

/** The repositories that this engine has set to `PLAIN` already. */
const plainOnes = new Set<string>()

/**
 * Sets a repository of Vecdo's own to `PLAIN`, also one made before, once per engine. A copy that cannot be set now still
 * works, and is set the next time.
 */
export async function keepPlain(repository: string): Promise<void> {
  if (plainOnes.has(repository)) return
  try {
    for (const [key, value] of PLAIN) await git(repository, ['config', key, value])
    plainOnes.add(repository)
  } catch (error) {
    console.error(`${repository} still compresses what it keeps: ${(error as Error).message}`)
  }
}

/**
 * The files of a worktree as they are now, also those that were never committed, as a git tree. `index` is a place for
 * a file of its own, so that the index of the worktree stays as it is.
 *
 * `keep`: a copy of a folder without git, whose own index stays for the next time. Its large files that git does not
 * track, like the videos an agent made, are then not read again before every message, only those that changed: git read
 * about 1.6 s per GB of them each time. It starts again from the index of the worktree when what that tracks has
 * changed, and leaves out again what git leaves out now, so that the tree is the same as one made afresh.
 *
 * `whole`: every file is read, for the last copy of a folder that goes. Git takes a file whose size and time are those in
 * its index for the one that the index names, and an index can say so of a file that is another one. One that is as git
 * checked it out stays as it was committed, see `asCheckedOut`.
 *
 * `exact`: it fails where `addAll` would leave out a part of the folder, for whoever takes the tree for all that is there.
 */
export async function currentTree(
  path: string,
  index: string,
  { keep = false, whole = false, exact = false }: { keep?: boolean; whole?: boolean; exact?: boolean } = {},
): Promise<string> {
  const how = { keep, whole, exact }
  try {
    if (whole) forgetTree(index)
    return await treeOf(path, index, how)
  } catch (error) {
    if (!keep) throw error
    forgetTree(index) // made afresh, as the next copy would be
    return treeOf(path, index, how)
  }
}

/**
 * The files of a folder as a tree, each read again. `currentTree` begins with the index of the folder, which an agent can
 * tell to leave a file as it was (`git update-index --assume-unchanged`): it would then count as that of the commit,
 * whatever is in it. For where the files have to be those of a commit, like before a merge.
 */
export async function treeAfresh(path: string, index: string): Promise<string> {
  const own = { ...US, GIT_INDEX_FILE: index }
  rmSync(index, { force: true })
  try {
    await git(path, ['read-tree', 'HEAD'], own)
    await addAll(path, own, { exact: true })
    return await git(path, ['write-tree'], own)
  } finally {
    rmSync(index, { force: true })
  }
}

/**
 * The biggest index of a worktree that is copied, a part at a time: one of a huge repository has some ten megabytes. A
 * bigger one is made again by git from the files, rather than copied at every turn, like a sparse file of an agent.
 */
const INDEX_LIMIT = 256 * 1024 * 1024

async function treeOf(
  path: string,
  index: string,
  { keep, whole, exact }: { keep: boolean; whole: boolean; exact: boolean },
): Promise<string> {
  const current = resolve(path, await git(path, ['rev-parse', '--git-path', 'index']))
  const tracked = keep ? await gitWith(path, ['ls-files', '--stage', '-z'], '') : ''
  const seed = `${index}.tracked`
  const same =
    keep &&
    existsSync(index) &&
    existsSync(seed) &&
    readOwn(seed) === digest(tracked) &&
    (await stillThere(path, index, tracked))
  if (!same) {
    rmSync(index, { force: true })
    // Only the changed files have to be read again. Only from the file itself and as a new file, never through a link
    // put in the place of either, and never waiting for a pipe: the agent may write the folder of its worktree.
    if (whole) await namedAnew(path, index)
    else copyOwn(current, index, { limit: INDEX_LIMIT })
  }
  const own = { ...US, GIT_INDEX_FILE: index }
  const named = whole ? await listedIn(path, own) : []
  try {
    await addAll(path, own, { exact })
    if (whole) await asCheckedOut(path, index, named)
    if (keep) await leaveOutIgnored(path, index, tracked)
    const tree = await git(path, ['write-tree'], own)
    // Git builds the tree of a kept index from what it remembers of the last one, which may be cleaned up meanwhile.
    if (same) await gitWith(path, ['ls-tree', '-r', '-t', '--name-only', tree], '')
    if (keep) writeOwn(seed, digest(tracked))
    return tree
  } finally {
    if (!keep) rmSync(index, { force: true })
  }
}

/**
 * Makes an index that names what that of a folder names, and knows nothing of the files themselves, so that git reads each
 * of them. What a sparse checkout left out stays named, as if it were there.
 */
async function namedAnew(path: string, index: string): Promise<void> {
  const own = { GIT_INDEX_FILE: index }
  const named = await gitWith(path, ['--no-optional-locks', 'ls-files', '--stage', '-z'], '')
  await gitWith(path, ['update-index', '-z', '--index-info'], named, own)
  const out = (await listedIn(path)).filter((file) => file.unlooked.length > 0 && !isThere(path, file))
  const names = out.map((file) => `${file.path}\0`).join('')
  if (names) await gitWith(path, ['update-index', '--skip-worktree', '-z', '--stdin'], names, own)
}

/**
 * A file that is not as the commit has it is compared with what git makes of that in a checkout up to this size: line
 * ends and the like are of texts.
 */
const CHECKED_OUT_BYTES = 10 * 1024 * 1024

/**
 * Has an index name the files that are as git checked them out as it did before, `named`. Git would commit some of them
 * otherwise although nobody changed them, and `git status` says so too: a `gradlew.bat` that was committed with the line
 * ends of Windows before `.gitattributes` had `eol=crlf`, or a notebook from before the filter that empties it. They are
 * the same when a checkout of the commit makes the very bytes that are there now. That the commit has these bytes is not
 * enough: where the task has new attributes since, a checkout makes others of them, or fails.
 */
async function asCheckedOut(path: string, index: string, named: Listed[]): Promise<void> {
  const own = { ...US, GIT_INDEX_FILE: index }
  const now = new Map((await listedIn(path, own)).map((file) => [file.path, file]))
  const others = named.flatMap((file) => {
    const other = now.get(file.path)
    if (!other || other.sha === file.sha || file.submodule || !isOneLine(file.path)) return []
    const found = foundAt(path, file.path)
    return found?.isFile() ? [{ ...file, mode: other.mode, size: found.size }] : []
  })
  if (others.length === 0) return
  const hashes = await hashesOf(
    path,
    others.map((file) => file.path),
  )
  const files = others
    .map((file, n) => ({ ...file, here: hashes[n] ?? '' }))
    .filter(({ here, sha, size }) => here === sha || size <= CHECKED_OUT_BYTES)
  const same = await sameInCheckout(path, index, files)
  if (same.length === 0) return
  await gitWith(path, ['update-index', '-z', '--index-info'], entriesOf(same), own)
}

const entriesOf = (files: Pick<Listed, 'mode' | 'sha' | 'path'>[]) =>
  files.map(({ mode, sha, path }) => `${mode} ${sha} 0\t${path}\0`).join('')

/** A file of a folder, with the hash of its bytes as they are there now. */
type Here = Listed & { here: string }

/**
 * Those of the files that are byte for byte what git makes of the commit, once it has checked them out elsewhere. None
 * when git cannot, like with a filter that fails: they stay as `add` read them.
 */
async function sameInCheckout(path: string, index: string, files: Here[]): Promise<Here[]> {
  if (files.length === 0) return []
  const [names, folder] = [`${index}.named`, `${index}.out`]
  // The filter of git-lfs asks no server for a file that is not here.
  const own = { ...US, GIT_INDEX_FILE: names, GIT_LFS_SKIP_SMUDGE: '1' }
  try {
    rmSync(names, { force: true })
    await gitWith(path, ['update-index', '-z', '--index-info'], entriesOf(files), own)
    await gitWith(path, ['checkout-index', '--all', '--quiet', `--prefix=${folder}/`], '', own)
    const made = await hashesOf(
      path,
      files.map((file) => join(folder, file.path)),
    )
    return files.filter(({ here }, n) => made[n] === here)
  } catch (error) {
    console.error(`Vecdo could not see what git makes of the files of ${path}`, error)
    return []
  } finally {
    rmSync(names, { force: true })
    rmSync(folder, { recursive: true, force: true })
  }
}

/** Forgets the index that `currentTree` kept, like for a folder that is removed. */
export function forgetTree(index: string): void {
  for (const file of [index, `${index}.tracked`]) rmSync(file, { force: true })
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * Takes out of a kept index what git leaves out now, like files of a folder that .gitignore names since, unless the
 * worktree tracks them. `tracked`: what the index of the worktree has, from `git ls-files --stage -z`.
 */
async function leaveOutIgnored(path: string, index: string, tracked: string): Promise<void> {
  const own = { ...US, GIT_INDEX_FILE: index }
  const ignored = await gitWith(path, ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], '', own)
  const worktree = new Set(pathsOf(tracked))
  const out = ignored.split('\0').filter((file) => file && !worktree.has(file))
  if (out.length === 0) return
  const remove = ['rm', '--cached', '--force', '--quiet', '--ignore-unmatch', '--pathspec-from-file=-']
  await gitWith(path, [...remove, '--pathspec-file-nul'], out.join('\0'), { ...own, GIT_LITERAL_PATHSPECS: '1' })
}

/** The paths of a list of `git ls-files --stage -z`. */
const pathsOf = (staged: string) =>
  staged
    .split('\0')
    .filter(Boolean)
    .map((line) => line.slice(line.indexOf('\t') + 1))

/**
 * Whether git still has the files that a kept index names and the worktree does not track. Git cleans up what no commit
 * names by itself after a while, and the tree of such an index would name files that are gone: git
 * builds it from what the index remembers of the last one, without looking.
 */
async function stillThere(path: string, index: string, tracked: string): Promise<boolean> {
  const own = { ...US, GIT_INDEX_FILE: index }
  const worktree = new Set(tracked.split('\0').filter(Boolean))
  const others = (await gitWith(path, ['ls-files', '--stage', '-z'], '', own))
    .split('\0')
    .filter((line) => line && !worktree.has(line))
    .map((line) => line.split(' ')[1] ?? '')
  if (others.length === 0) return true
  const answers = await gitWith(path, ['cat-file', '--batch-check=%(objectname)'], `${others.join('\n')}\n`)
  return !/ missing$/m.test(answers)
}

/** Puts a branch and the files of its folder to what a commit of `save` has. */
async function putBack(path: string, branch: string, commit: string): Promise<void> {
  // The branch itself on that commit first: a task could have made it name another branch, like main, which checkout
  // and reset would then move instead.
  const ref = `refs/heads/${branch}`
  const before = await git(path, ['rev-parse', '--verify', '--quiet', ref]).catch(() => null)
  await vecdoChanges(path, ref)
  try {
    await gitOnRefs(path, [ref], ['update-ref', '--no-deref', ref, commit])
    await gitOnRefs(path, [ref], ['checkout', '--quiet', '--force', branch], true)
    await gitOnRefs(path, [ref], ['reset', '--quiet', '--hard', commit], true)
    await git(path, ['clean', '--quiet', '-d', '--force'])
    await writeLeftOut(path, commit)
    // What was not committed then is not committed now.
    await gitOnRefs(path, [ref], ['reset', '--quiet', '--mixed', `${commit}^`], true)
  } catch (error) {
    // The branch is not left on a commit of Vecdo's own, which has what was never committed: the next Restore would take
    // it for work of the task, and a push would send it. Only while it is still there.
    if (before)
      await gitOnRefs(path, [ref], ['update-ref', '--no-deref', ref, before, commit]).catch((again) => {
        if (!(again instanceof NotKept)) console.error(`${branch} may be on a commit of Vecdo's own`, again)
      })
    if (error instanceof NotKept) throw new RequestError('invalid', `It could not be put back: ${error.message}`)
    throw error
  }
}

/** The files of a commit of `save` for a folder that is on the one before it. No branch is changed or moved. */
async function layOut(path: string, commit: string): Promise<void> {
  await git(path, ['read-tree', '--reset', '-u', commit])
  await writeLeftOut(path, commit)
  // What was not committed then is not committed now.
  await git(path, ['reset', '--quiet', '--', '.'])
}

/**
 * Writes what a commit of `save` has beyond the one before it where a sparse checkout leaves it out: git passes over it
 * without a word, and nothing would say that work of the task is not back.
 */
async function writeLeftOut(path: string, commit: string): Promise<void> {
  const listed = await listedIn(path)
  if (!listed.some(({ unlooked }) => unlooked.includes('skip-worktree'))) return
  const changed = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--diff-filter=d', `${commit}^`, commit]
  const names = await gitWith(path, changed, '')
  if (!names) return
  const write = ['checkout', '--quiet', '--force', '--ignore-skip-worktree-bits', '--pathspec-from-file=-']
  await gitWith(path, [...write, '--pathspec-file-nul', commit], names, { GIT_LITERAL_PATHSPECS: '1' })
}

/** Has the index of a folder leave these files alone again, as far as it still names them. Never throws. */
async function leaveAlone(path: string, files: Listed[]): Promise<void> {
  if (files.length === 0) return
  try {
    const named = new Set((await listedIn(path)).map((file) => file.path))
    await tellToLook(
      path,
      files.filter((file) => named.has(file.path)),
      false,
    )
  } catch (error) {
    console.error(`Git may look again at files of ${path} that it was told to leave alone`, error)
  }
}

/**
 * A folder of a task whose copies are kept: its own, or its folder of another repository of its project.
 */
export interface Kept {
  /** The name of the copy of the repository: one for each project, and one for each other repository that tasks change. */
  backup: string
  /** The repository with the commits, for a folder without git the one Vecdo keeps. */
  source: string
  path: string
  branch: string
  /** The task. Its copies are kept under its id. */
  workspaceId: string
  /** A name for a file that is only there while the folder is read, a different one for each folder of the task. */
  scratch: string
  /** A copy of a folder without git, whose repository and backups keep their files without compression. */
  plain: boolean
}

/**
 * Copies of the git history and of the files before every turn. They are kept outside the project, in a folder that the
 * data guard closes for agents, so an agent that breaks the repository cannot break them as well.
 */
export class Backups {
  readonly #root: string
  #keeping: Keeping | null = null
  /** The databases whose copy was not ready in time, by `keyOfDatabase`, each until when none is tried again. */
  readonly #slow = new Map<string, number>()
  /**
   * What is kept of what commands take away, one after another, so that the room on the disk is measured for each. A
   * database, which may take minutes, has a line of its own, so that nothing else waits for it.
   */
  readonly #last: Record<Lane, Promise<unknown>> = {
    databases: Promise.resolve(),
    others: Promise.resolve(),
    env: Promise.resolve(),
  }
  /** Who uses a repository here now, by its name (`alone`). */
  readonly #gates = new Gates()
  #unnamed: (name: string) => void = () => {}
  /** The env files that could not be kept at the start of a turn, by its id, each as it was then and why. */
  readonly #unkept = new Map<string, { path: string; was: string; why: string }[]>()

  constructor(root: string) {
    this.#root = root
  }

  /**
   * Keeps all branches, where the folder stands (`stoodOn`), and its files as they are now, also the ones that were never
   * committed. Returns the tree of the files. `whole`: see `currentTree`.
   */
  save(kept: Kept, name: string, how: { whole?: boolean } = {}): Promise<string> {
    return this.#gates.using(kept.backup, () => this.#save(kept, name, how))
  }

  async #save(kept: Kept, name: string, { whole = false }: { whole?: boolean }): Promise<string> {
    const backup = await this.#repository(kept)
    const { path } = kept
    const tree = await currentTree(path, this.#indexOf(kept), { keep: kept.plain, whole })
    const [before, on] = await Promise.all([
      // The copy before, as a second parent: git then sends the backup only what is new. Else it sent every file that the
      // worktree does not track again each time, like all the videos an agent had made. Undo goes by the first parent.
      this.#latest(kept, backup, path),
      git(path, ['symbolic-ref', '--quiet', 'HEAD']).catch(() => NO_BRANCH),
    ])
    // The commit of its own branch goes along where the folder is not on that, because it may be deleted since.
    const itsOwn = `${BRANCHES}${kept.branch}`
    const own = on === itsOwn ? '' : await git(path, ['rev-parse', '--verify', '--quiet', itsOwn]).catch(() => '')
    const parents = ['HEAD', before, own].flatMap((parent) => (parent ? ['-p', parent] : []))
    const stood = [`${STOOD_ON}${on}`, ...(own ? [`${OWN_AT}${own}`] : [])].join('\n')
    const commit = await git(path, ['commit-tree', tree, ...parents, '-m', `Before ${name}`, '-m', stood], US)
    // The hooks of the project are for real pushes.
    const branches = '+refs/heads/*:refs/heads/*'
    await git(path, ['push', '--quiet', '--no-verify', backup, `+${commit}:${refOf(kept, name)}`, branches])
    return tree
  }

  /** The newest copy of this folder in the backup, when the repository of the folder still has it. */
  async #latest(kept: Kept, backup: string, path: string): Promise<string | null> {
    const newest = await git(backup, [
      ...['for-each-ref', '--count=1', '--sort=-committerdate', '--format=%(objectname)'],
      `refs/vecdo/${kept.workspaceId}/`,
    ]).catch(() => '')
    if (!newest) return null
    return git(path, ['cat-file', '-e', `${newest}^{commit}`]).then(
      () => newest,
      () => null, // git has cleaned it up there
    )
  }

  /** Whether `save` has kept something under this name. */
  async has(kept: Kept, name: string): Promise<boolean> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return false
    return git(backup, ['rev-parse', '--verify', '--quiet', refOf(kept, name)]).then(
      () => true,
      () => false,
    )
  }

  /**
   * Puts the branch and the files of the folder back to what `save` has kept under this name. `there`: the folder is on
   * the commit already that it was on then, wherever that is, and gets only the files.
   */
  restore(kept: Kept, name: string, there = false): Promise<void> {
    return this.#gates.using(kept.backup, () => this.#restore(kept, name, there))
  }

  async #restore(kept: Kept, name: string, there: boolean): Promise<void> {
    const { path } = kept
    const backup = await this.#repository(kept)
    try {
      await git(path, ['fetch', '--quiet', '--no-tags', backup, refOf(kept, name)])
    } catch {
      throw new RequestError('not_found', 'Nothing was kept for this turn')
    }
    const commit = await git(path, ['rev-parse', 'FETCH_HEAD'])
    // What git was told not to look at was kept too, and stands in the way of what comes in its place, as does a file
    // where its folder was.
    const above = new Map<string, boolean>()
    const unlooked = (await listedIn(path)).filter(
      (file) => file.unlooked.length > 0 && isInTheWay(path, file.path, above),
    )
    try {
      await tellToLook(path, unlooked, true)
      await (there ? layOut(path, commit) : putBack(path, kept.branch, commit))
    } finally {
      await leaveAlone(path, unlooked)
    }
  }

  /** The commit the folder was on when `save` kept this name, `null` when nothing was kept under it. */
  async headOf(kept: Kept, name: string): Promise<string | null> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return null
    return git(backup, ['rev-parse', '--verify', '--quiet', `${refOf(kept, name)}^`]).catch(() => null)
  }

  /**
   * Where the folder stood when `save` kept this name. `on`: its branch, `null` when it was on a commit without one, like
   * after `git checkout --detach`, or on one with a name that a program would read as an option. `own`: the commit of the
   * branch of the task itself, where the folder was on another one. `null`: nobody knows it, like of what an older Vecdo
   * kept.
   */
  async stoodOn(kept: Kept, name: string): Promise<{ on: string | null; own: string | null } | null> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return null
    const said = await git(backup, ['log', '-1', '--format=%b', refOf(kept, name), '--']).catch(() => '')
    const [where = '', own = ''] = said.split('\n')
    if (!where.startsWith(STOOD_ON)) return null
    const ref = where.slice(STOOD_ON.length)
    const branch = ref.startsWith(BRANCHES) ? ref.slice(BRANCHES.length) : ''
    return {
      on: branch && !branch.startsWith('-') ? branch : null,
      own: own.startsWith(OWN_AT) ? own.slice(OWN_AT.length) : null,
    }
  }

  /**
   * Brings the commits of what `save` kept under this name into `repository` when git has cleaned them up there, like
   * those of a branch that was deleted since, so that the branch can start there again.
   */
  bring(kept: Kept, name: string, repository: string): Promise<void> {
    return this.#gates.using(kept.backup, () => this.#bringBack(kept, name, repository))
  }

  async #bringBack(kept: Kept, name: string, repository: string): Promise<void> {
    const head = await this.headOf(kept, name)
    if (!head) return
    const { own } = (await this.stoodOn(kept, name)) ?? { own: null }
    const isThere = (commit: string) =>
      git(repository, ['cat-file', '-e', `${commit}^{commit}`]).then(
        () => true,
        () => false,
      )
    if ((await isThere(head)) && (own === null || (await isThere(own)))) return
    await git(repository, ['fetch', '--quiet', '--no-tags', this.folderOf(kept.backup), refOf(kept, name)])
  }

  /**
   * The files of the folder as `save` kept them under this name, as a tree that the folder itself can compare with,
   * `null` when nothing was kept or git has cleaned it up there.
   */
  treeOf(kept: Kept, name: string): Promise<string | null> {
    return this.#gates.using(kept.backup, () => this.#treeOf(kept, name))
  }

  async #treeOf(kept: Kept, name: string): Promise<string | null> {
    const backup = join(this.#root, `${kept.backup}.git`)
    if (!existsSync(backup)) return null
    const tree = await git(backup, ['rev-parse', '--verify', '--quiet', `${refOf(kept, name)}^{tree}`]).catch(
      () => null,
    )
    if (!tree) return null
    const { path } = kept
    const there = () =>
      git(path, ['cat-file', '-e', `${tree}^{tree}`]).then(
        () => true,
        () => false,
      )
    if (await there()) return tree
    // The folder has cleaned it up: it comes back from the backup, without changing a branch or a file.
    await git(path, ['fetch', '--quiet', '--no-tags', backup, refOf(kept, name)]).catch(() => null)
    return (await there()) ? tree : null
  }

  /**
   * The files that `save` kept under this name and that are not like this in the commit `since`, as git lists the
   * differences of two trees. Without it in the one that the folder was on, so those that no commit had then. Read in the
   * copy itself, so also when the folder is gone.
   */
  changedIn(kept: Kept, name: string, since?: string): Promise<string> {
    const ref = refOf(kept, name)
    const args = ['diff-tree', '-r', '-z', '--no-renames', since ?? `${ref}^`, ref]
    return this.#gates.using(kept.backup, () => gitWith(this.folderOf(kept.backup), args, ''))
  }

  /**
   * Forgets what was kept of a folder of a task that is deleted: from now on nothing of it can be put back. What is in
   * these copies goes from the disk right after that, in the background, so that nobody waits for it (`Eraser`).
   * `branch`: the one that Vecdo made for the task, when it is gone from the repository of the user too.
   */
  async forget(kept: Kept, branch: string | null = null): Promise<void> {
    forgetTree(this.#indexOf(kept))
    const names = [...copiesOf(kept.workspaceId), ...(branch === null ? [] : [`${BRANCHES}${branch}`])]
    await this.#unname(kept.backup, names)
  }

  /**
   * What was kept of a folder that a task has left, like when it went to another project. Nothing of it is put back any
   * more, but the task is still there and nobody deleted it, so it stays on the disk until somebody does: a task can go
   * elsewhere without the user, and an agent must not make copies go that way.
   */
  async leave({ backup, workspaceId, ...kept }: Kept): Promise<void> {
    forgetTree(this.#indexOf(kept))
    const repository = this.folderOf(backup)
    if (!existsSync(repository)) return
    const [from, left] = copiesOf(workspaceId)
    await this.#gates.using(backup, () => rename(repository, from, `${left}${randomUUID()}/`))
  }

  /**
   * Forgets what a repository still has of tasks that the user deleted, by `wasDeleted`: of those that had left it
   * before, and of one whose end the engine did not come to. What of no task is known stays.
   */
  async forgetDeleted(name: string, wasDeleted: (workspaceId: string) => boolean): Promise<void> {
    const listed = linesOf(
      await gitWith(this.folderOf(name), ['for-each-ref', '--format=%(refname)', 'refs/vecdo/'], ''),
    )
    const tasks = new Set(
      listed
        .filter((ref) => !ref.startsWith(KEPT_REFS))
        .map((ref) => ref.slice((ref.startsWith(LEFT_REFS) ? LEFT_REFS : COPIES).length).split('/', 1)[0] ?? ''),
    )
    const gone = [...tasks].filter((id) => id !== '' && wasDeleted(id))
    if (gone.length > 0)
      await this.#unname(
        name,
        gone.flatMap((id) => copiesOf(id)),
      )
  }

  /** Takes names away in a repository here. What only they led to goes from the disk later. */
  async #unname(name: string, refs: readonly string[], soon = true): Promise<void> {
    const repository = this.folderOf(name)
    if (!existsSync(repository)) return
    if ((await this.#gates.using(name, () => unname(repository, refs))) && soon) this.#unnamed(name)
  }

  /** What hears that something lost its name in a repository here. */
  useEraser(unnamed: (name: string) => void): void {
    this.#unnamed = unnamed
  }

  /** The repositories here, by the names that `folderOf` takes. */
  repositories(): string[] {
    return (existsSync(this.#root) ? readdirSync(this.#root) : [])
      .filter((name) => name.endsWith('.git') && lstatSync(join(this.#root, name)).isDirectory())
      .map((name) => basename(name, '.git'))
  }

  /**
   * Runs `work` while nobody else uses this repository here: no copy, no Undo and nothing that is kept. For what takes
   * objects from it. What it does there is short, because a message of the user may wait for it.
   */
  alone<T>(name: string, work: () => Promise<T>): Promise<T> {
    return this.#alone(() => this.#gates.alone(name, work))
  }

  /** Where all that was kept of a project is, which goes as a whole when Vecdo forgets the project. */
  folderOf(backup: string): string {
    return join(this.#root, `${backup}.git`)
  }

  /** The folder of all backups. */
  get folder(): string {
    return this.#root
  }

  // What a command takes away, kept first and proven, as the owner decided on 2026-12-19. The engine makes each copy
  // itself, from what it reads itself, and counts it only once it has proven it: never from what an agent says.

  /** What the engine needs to keep what commands take away. Without it nothing is kept. */
  attach(keeping: Keeping): void {
    this.#keeping = keeping
  }

  /** Where the files and bundles of what commands took away are: closed to every agent, for reading too. */
  get keptFolder(): string {
    return join(this.#root, 'kept')
  }

  /**
   * Whether what a command takes away would be kept, with what, or why not, in words for its question. It only reads,
   * also from a server. `unasked`: whether `keep` would make it without the user, for whoever answers in their place.
   */
  async look(goes: Goes, taking: Taking): Promise<{ kept: boolean; text: string; unasked: boolean }> {
    try {
      const prepared = await this.#prepare(goes, taking)
      await this.#fits(prepared)
      return { kept: true, text: wordsOf(prepared), unasked: prepared.asked === undefined }
    } catch (error) {
      return { kept: false, text: `${sentence(whyOf(error))}.`, unasked: false }
    }
  }

  /**
   * Keeps what a command takes away and proves the copy, before the command runs. Gives the backup only when it is
   * proven; else why there is none, and nothing of it stays. `unasked`: for whoever lets the command go on without the
   * user, like what is kept instead of a question. What is the user's to answer whatever is kept, like a worktree
   * that no task made, is not made then: `asked` says in the words of its question what would be kept, and why it is
   * asked all the same.
   */
  keep(goes: Goes, taking: Taking): Promise<Made>
  keep(goes: Goes, taking: Taking, unasked: true): Promise<Made | { asked: string }>
  keep(goes: Goes, taking: Taking, unasked = false): Promise<Made | { asked: string }> {
    return this.#alone(() => this.#keep(goes, taking, false, unasked), laneOf(goes.kind))
  }

  async #keep(goes: Goes, taking: Taking, ours = false, unasked = false): Promise<Made | { asked: string }> {
    const keeping = this.#keeping
    if (!keeping) return { why: 'Vecdo keeps nothing here' }
    let prepared: Prepared
    try {
      prepared = await this.#prepare(goes, taking, ours)
      await this.#fits(prepared)
    } catch (error) {
      return { why: whyOf(error), ...(error instanceof NothingThere ? { nothing: true } : {}) }
    }
    if (unasked && prepared.asked) return { asked: `${wordsOf(prepared)} ${sentence(prepared.asked)}.` }
    const id = randomUUID()
    const now = this.#now()
    const row: KeptRow = {
      ...{ id, projectId: taking.projectId, workspaceId: taking.workspaceId, chatId: taking.chatId },
      ...{ decisionId: taking.decisionId, kind: prepared.kind, what: prepared.what, detail: prepared.detail },
      ...{
        command: commandOf(prepared.kind, taking.command),
        where: prepared.where,
        bytes: 0,
        status: 'making',
        items: prepared.begun ?? {},
      },
      ...{ undoOf: taking.undoOf ?? null, createdAt: now, expiresAt: now + this.#limits.ms, undoneAt: null },
    }
    // Written down before anything is made: an engine that stops in the middle finds it and removes what is half made.
    keeping.store.saveKept(row)
    try {
      const folder = this.#folderOf(id)
      await mkdir(folder, { recursive: true, mode: 0o700 })
      const made = await prepared.make(id, realpathSync(folder))
      if ('same' in made) {
        // What is there was kept already and nothing changed since: that one is kept as long as a new one would be.
        await this.#discard({ ...row, items: {} })
        keeping.store.dropKept(id)
        return { backup: keeping.store.saveKept({ ...this.#kept(made.same), expiresAt: row.expiresAt }), again: true }
      }
      // Measured again as it is now: what came from a server could not be measured before it was fetched.
      await this.#fits({ kind: prepared.kind, bytes: made.bytes }, true)
      const { items, bytes, detail = prepared.detail } = made
      return { backup: keeping.store.saveKept({ ...row, items, bytes, detail, status: 'kept' }) }
    } catch (error) {
      // What was half made goes, also the commits that the copy of the repository got.
      const part = prepared.repository
        ? { kind: 'branches', repository: refOfRepository(prepared.repository) }
        : (prepared.begun ?? {})
      const gone = await this.#discard({ ...row, items: part }).then(
        () => true,
        () => prepared.kind !== 'database',
      )
      // A throwaway database that could not be removed now stays written down, so that `sweep` removes it.
      if (gone) keeping.store.dropKept(id)
      // A command waits for this once, and not each one that comes after it.
      const slow = error instanceof TookTooLong && this.#now() - now >= SLOW_MS
      if (slow && goes.kind === 'database') this.#slow.set(keyOfDatabase(goes.at), this.#now() + SLOW_FOR_MS)
      return { why: whyOf(error) }
    }
  }

  /**
   * Removes a database for the user or Vecdo Bot, for whom no command runs: kept and proven first, and only as it was
   * kept. Without a proof, or when somebody uses it, it stays, and `why` says so. `stays`: asked once more when it is
   * kept and about to go, because making the copy takes a while: why it stays after all, `null` when it goes.
   */
  removeDatabase(
    at: DatabaseAt,
    taking: Taking,
    stays: () => string | null = () => null,
  ): Promise<{ backup: Backup } | { why: string; nothing?: true }> {
    return this.#alone(async () => {
      const made = await this.#keep({ kind: 'database', at }, taking)
      if (!('backup' in made)) return 'why' in made ? made : { why: made.asked }
      try {
        const why = stays()
        if (why !== null) throw new NotKept(why)
        await databaseAway(this.#kept(made.backup.id).items as DatabaseItems, this.#handling(made.backup.id))
        return { backup: made.backup }
      } catch (error) {
        await this.#unneeded(made)
        return { why: whyOf(error) }
      }
    }, 'databases')
  }

  /** Makes a copy of a database under another name on its server, for a task that changes the schema, and proves it. */
  copyDatabase(
    at: DatabaseAt,
    name: string,
    taking: Taking,
  ): Promise<{ where: string; tables: number; rows: number } | { why: string }> {
    return this.#alone(async () => {
      const made = await this.#keep({ kind: 'database', at }, taking)
      if (!('backup' in made)) return { why: 'why' in made ? made.why : made.asked }
      const { id } = made.backup
      try {
        const folder = realpathSync(this.#folderOf(id))
        return await databaseCopied(this.#kept(id).items as DatabaseItems, name, { ...this.#handling(id), folder })
      } catch (error) {
        return { why: whyOf(error) }
      } finally {
        // Nothing went, so there is nothing to undo.
        await this.#unneeded(made)
      }
    }, 'databases')
  }

  #handling(id: string): Pick<DatabaseUndo, 'find' | 'save'> {
    return {
      find: this.#find,
      save: (items) => void this.#store.saveKept({ ...this.#kept(id), items }),
    }
  }

  /** Removes a backup that nothing needs, unless it was there before or still says what is to be put right. */
  async #unneeded({ backup, again }: { backup: Backup; again?: true }): Promise<void> {
    const row = this.#kept(backup.id)
    const { scratch, old } = row.items as DatabaseItems
    if (again || scratch !== null || old !== null) return
    await this.#discard(row)
    this.#store.dropKept(row.id)
  }

  /** The proven backup that was made for a decision and still is there, `null` when there is none. */
  provenFor(decisionId: string): Backup | null {
    const now = this.#now()
    const row = this.#keeping?.store
      .keptRows()
      .find((kept) => kept.decisionId === decisionId && kept.status === 'kept' && kept.expiresAt > now)
    return row ? backupOf(row) : null
  }

  /**
   * Keeps the env files, like `.env`, that are in these folders before a turn may change them: git leaves them out, so
   * neither the history nor the copy of the files has what they were. By what is on the disk and never by what a
   * command says, so that also a script, a tool of the agent and `vercel env pull` are covered. Nobody hears of it
   * until `settleEnv` finds that one changed. Again for the same turn keeps only what is new, like in more folders.
   */
  keepEnv(turnId: string, folders: readonly string[], taking: Taking): Promise<void> {
    return this.#alone(async () => {
      const keeping = this.#keeping
      if (!keeping || keeping.foldersOf(taking.projectId).length === 0) return
      const there = new Set(this.#envRows(turnId).flatMap(({ items }) => (items as FilesItems).tops[0]?.path ?? []))
      const unkept = this.#unkept.get(turnId) ?? []
      for (const { path } of unkept) there.add(path)
      for (const { path, below } of await envFilesIn(folders)) {
        if (there.has(path)) continue
        there.add(path)
        const id = randomUUID()
        const now = this.#now()
        const row: KeptRow = {
          ...{ id, projectId: taking.projectId, workspaceId: taking.workspaceId, chatId: taking.chatId },
          ...{
            decisionId: null,
            kind: 'files',
            what: `File ${basename(path)}`,
            detail: below,
            command: taking.command,
          },
          ...{ where: dirname(path), bytes: 0, status: 'making', items: {}, undoOf: null },
          ...{ createdAt: now, expiresAt: now + this.#limits.ms, undoneAt: null },
        }
        keeping.store.saveKept(row)
        try {
          const prepared = await this.#files({ kind: 'files', paths: [path] }, taking)
          if (prepared.bytes > ENV_BYTES) throw new NotKept(`it is bigger than ${bytesInWords(ENV_BYTES)}`)
          await this.#fits(prepared)
          const folder = this.#folderOf(id)
          await mkdir(folder, { recursive: true, mode: 0o700 })
          const made = await prepared.make(id, realpathSync(folder))
          if ('same' in made) continue
          keeping.store.saveKept({ ...row, bytes: made.bytes, items: { ...made.items, turnId } })
        } catch (error) {
          await this.#discard(row)
          keeping.store.dropKept(id)
          unkept.push({ path, was: stampOf(path), why: whyOf(error) })
        }
      }
      if (unkept.length > 0) this.#unkept.set(turnId, unkept)
    }, 'env')
  }

  /**
   * After a turn: what it changed or removed of the env files stays kept for Undo, and the copies of the others go.
   * `unkept`: those that changed and of which there is no copy, with why.
   */
  settleEnv(turnId: string): Promise<{ changed: Backup[]; unkept: { path: string; why: string }[] }> {
    return this.#alone(async () => {
      const changed: Backup[] = []
      for (const row of this.#keeping ? this.#envRows(turnId) : []) {
        const backup = await this.#settled(row)
        if (backup) changed.push(backup)
      }
      const unkept = (this.#unkept.get(turnId) ?? []).filter(({ path, was }) => stampOf(path) !== was)
      this.#unkept.delete(turnId)
      return { changed, unkept }
    }, 'env')
  }

  #envRows(turnId: string): KeptRow[] {
    return this.#store
      .keptRows()
      .filter(({ status, items }) => status === 'making' && (items as Partial<FilesItems>).turnId === turnId)
  }

  /** The backup of an env file that is not as it was when it was kept, `null` when it is, and then its copy goes. */
  async #settled(row: KeptRow): Promise<Backup | null> {
    const { turnId: _, ...items } = row.items as FilesItems
    const path = items.tops[0]?.path ?? ''
    // Compared by what is in it: one that was written again with the same is no change.
    const now = await readTree(path, { bytes: this.#limits.each, entries: 1 }).catch(() => [])
    const same = digestOf(now.map((entry) => ({ ...entry, path: `0/${entry.path}` }))) === items.digest
    if (!same && !this.#keptBesides(row, path)) return this.#store.saveKept({ ...row, items, status: 'kept' })
    await this.#discard(row)
    this.#store.dropKept(row.id)
    return null
  }

  /** Whether another backup has the same file, like that of a command that deleted it or its folder in this turn. */
  #keptBesides(row: KeptRow, path: string): boolean {
    const hash = this.#listOf(row, 0)[0]?.hash
    return this.#store
      .keptRows()
      .filter(({ kind, status, createdAt }) => kind === 'files' && status === 'kept' && createdAt >= row.createdAt)
      .some((other) =>
        (other.items as FilesItems).tops.some(
          (top, n) =>
            isInside(top.path, path) &&
            this.#listOf(other, n).some((entry) => join(top.path, entry.path) === path && entry.hash === hash),
        ),
      )
  }

  /** What a backup of files holds of one of its `tops`, as it was written down when it was proven. */
  #listOf(row: KeptRow, n: number): TreeEntry[] {
    const folder = realpathSync(this.#folderOf(row.id))
    return JSON.parse(readOwn(join(folder, `files-${n}.json`), folder, 512 * 1024 * 1024) || '[]') as TreeEntry[]
  }

  /** Removes a backup that was made for a command that then did not run, like when its question was refused. */
  async drop(id: string): Promise<void> {
    await this.#alone(async () => {
      const row = this.#keeping?.store.findKept(id)
      if (!row) return
      await this.#discard(row)
      this.#keeping?.store.dropKept(id)
    }, this.#laneOf(id))
  }

  /** What is in the way of an Undo now, each in words. Undo keeps it first. */
  async inTheWay(id: string): Promise<string[]> {
    const row = this.#kept(id)
    const items = row.items as Items
    if (row.status !== 'kept') return []
    if (items.kind === 'files') {
      // What the command made goes, and nobody has to hear of the files that it wrote over: that is what the Undo is for.
      const isThere = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined
      if (items.made) return items.made.filter(isThere).map((path) => `${path} goes again`)
      return items.tops.filter(({ path }) => isThere(path)).map(({ path }) => `${path} is there again`)
    }
    if (items.kind === 'database') return databaseInTheWay(items, this.#find)
    const cwd = cwdOf(items)
    if (items.kind === 'branches') {
      const lines: string[] = []
      for (const branch of branchesOf(items)) {
        const { name, sha, full } = branch
        const now = await shaOf(cwd, refNameOf(branch), readerOf(items.repository))
        if (now && now !== sha && !movedOver(items, name, now)) {
          lines.push(`${full ? name : `The branch ${name}`} is there again, on other commits (${now.slice(0, 7)})`)
        }
      }
      return lines
    }
    if (items.kind === 'worktree') return existsSync(items.path) ? [`${items.path} is there again`] : []
    if (items.kind === 'push') {
      const lines: string[] = []
      const there = await onServer(
        cwd,
        await this.#addressOf(items, cwd),
        items.branches.map(({ name }) => name),
      )
      for (const { name, sha } of items.branches) {
        const now = there.get(name)
        if (now && now !== sha) lines.push(`${name} is on ${items.remote} with other commits now (${now.slice(0, 7)})`)
      }
      return lines
    }
    return []
  }

  /**
   * Puts back what a backup kept. What is in the way now is kept first, as a backup of its own, so that this can be
   * undone too; what cannot be kept is not written over. Again for one that was put back changes nothing.
   */
  undo(id: string): Promise<Backup> {
    return this.#alone(async () => {
      const row = this.#kept(id)
      if (row.status === 'undone') return backupOf(row)
      if (row.expiresAt <= this.#now()) throw new RequestError('invalid', 'This is no longer kept')
      const items = row.items as Items
      const taking: Taking = {
        ...{ projectId: row.projectId, workspaceId: row.workspaceId, chatId: row.chatId, decisionId: null },
        ...{ command: 'Undo', undoOf: row.id },
      }
      /** Keeps what is in the way first, or nothing is put back. */
      const first = async (goes: Goes): Promise<Backup> => {
        const made = await this.#keep(goes, taking, true)
        if ('backup' in made) return made.backup
        const why = 'why' in made ? made.why : made.asked
        throw new RequestError(
          'invalid',
          `What is there now could not be kept first, because ${why}. Nothing was put back.`,
        )
      }
      try {
        if ('repository' in items) await this.#mayWriteIn(row, items.repository)
        if (items.kind === 'files') await this.#filesBack(row, items, async (goes) => void (await first(goes)))
        else if (items.kind === 'database') await this.#databaseBack(row, items, first)
        else if (items.kind === 'branches')
          await this.#branchesBack(row, items, async (goes) => void (await first(goes)))
        else if (items.kind === 'stash') await this.#stashBack(row, items)
        else if (items.kind === 'worktree') await this.#worktreeBack(row, items)
        else await this.#pushBack(row, items, async (goes) => void (await first(goes)))
      } catch (error) {
        if (error instanceof RequestError) throw error
        const why = error instanceof NotKept ? error.message : firstLine(error)
        throw new RequestError('invalid', `It could not be put back: ${why}`)
      }
      // It is back where it was, so what Vecdo held of it goes, and its room is free again.
      await this.#discard(this.#kept(id))
      return this.#store.saveKept({ ...this.#kept(id), status: 'undone', bytes: 0, undoneAt: this.#now() })
    }, this.#laneOf(id))
  }

  /** Removes a backup for good, or all of them without an `id`. Returns how many bytes it freed. */
  remove(id?: string): Promise<number> {
    return this.#alone(
      async () => {
        const rows = this.#store.keptRows().filter((row) => (id ? row.id === id : row.status !== 'making'))
        let freed = 0
        for (const row of rows) {
          await this.#discard(row)
          this.#store.dropKept(row.id)
          freed += row.bytes
        }
        return freed
      },
      id ? this.#laneOf(id) : 'all',
    )
  }

  /**
   * Removes what is over: backups older than they are kept, those that were never proven, like of an engine that
   * stopped in the middle, those of projects that are gone, and what is in the folder without being written down.
   */
  sweep(): Promise<void> {
    return this.#alone(async () => {
      if (!this.#keeping) return
      const now = this.#now()
      const projects = new Set(this.#keeping.projects())
      const known = new Set<string>()
      for (const row of this.#store.keptRows()) {
        // The env files of a turn: it still works, or the engine stopped before it could look what became of them.
        const { turnId } = row.items as Partial<FilesItems>
        if (row.status === 'making' && turnId !== undefined && projects.has(row.projectId)) {
          if (this.#store.findTurn(turnId)?.status === 'running' || (await this.#settled(row))) known.add(row.id)
          continue
        }
        const over = row.expiresAt <= now || !projects.has(row.projectId)
        if (row.status !== 'making' && !over) {
          known.add(row.id)
          await this.#tidied(row)
          continue
        }
        const gone = await this.#discard(row).then(
          () => true,
          // Never with what a program of a server said, which may be its rows.
          (error) => void console.error(`A backup could not be removed: ${firstLine(error)}`),
        )
        // The throwaway database of one that was half made is tried again, as long as a backup is kept.
        if (gone || over || row.kind !== 'database') this.#store.dropKept(row.id)
      }
      const folder = this.keptFolder
      for (const name of existsSync(folder) ? readdirSync(folder) : []) {
        if (!known.has(name)) await removeTree(join(folder, name))
      }
      for (const name of this.repositories()) {
        const refs = await git(this.folderOf(name), ['for-each-ref', '--format=%(refname)', KEPT_REFS]).catch(() => '')
        const unknown = linesOf(refs).filter((ref) => !known.has(ref.slice(KEPT_REFS.length).split('/')[0] ?? ''))
        if (unknown.length > 0) await this.#unname(name, unknown, false).catch(() => {})
      }
    }, 'all')
  }

  /** Puts right what an Undo of a database that never ended left on its server, when that can be reached. */
  async #tidied(row: KeptRow): Promise<void> {
    const items = row.items as Items
    if (items.kind !== 'database' || (items.scratch === null && items.old === null)) return
    await tidyDatabase(items, this.#find).then(
      () => this.#store.saveKept({ ...row, items: { ...items, scratch: null, old: null } }),
      () => {},
    )
  }

  /** How the servers of databases are found. */
  get #find(): FindServer {
    return this.#keeping?.servers ?? findServer
  }

  /** The most that is kept of one database. */
  get #most(): number {
    return Math.min(this.#limits.each, DATABASE_BYTES)
  }

  get #store(): Store {
    if (!this.#keeping) throw new RequestError('invalid', 'Vecdo keeps nothing here')
    return this.#keeping.store
  }

  get #limits(): KeepLimits {
    return { ...KEEP_LIMITS, ...this.#keeping?.limits }
  }

  #now(): number {
    return this.#keeping?.now?.() ?? Date.now()
  }

  #kept(id: string): KeptRow {
    const row = this.#store.findKept(id)
    if (!row || row.status === 'making') throw new RequestError('not_found', 'This is not kept')
    return row
  }

  #folderOf(id: string): string {
    return join(this.keptFolder, id)
  }

  #alone<T>(work: () => Promise<T>, lane: Lane | 'all' = 'others'): Promise<T> {
    const lanes: Lane[] = lane === 'all' ? ['others', 'databases', 'env'] : [lane]
    const next = Promise.all(lanes.map((one) => this.#last[one])).then(work)
    for (const one of lanes) this.#last[one] = next.catch(() => {})
    return next
  }

  #laneOf(id: string): Lane {
    const row = this.#keeping?.store.findKept(id)
    return row ? laneOf(row.kind) : 'others'
  }

  /**
   * Fails with why, unless a backup fits: in what one may take, in what all take, and on the disk, counted as what it
   * really takes there (`onDisk`), with what making it writes besides (`besides`). What is not measured yet, like what
   * a server has, counts on the disk as the most that one backup may take. `made`: it is on the disk already.
   */
  async #fits({ kind, bytes, besides = 0, unmeasured = false }: Sized, made = false): Promise<void> {
    const { each, all, spare } = this.#limits
    const takes = onDisk(kind, bytes)
    if (takes > each) throw new NotKept(tooBig(each))
    const rows = this.#store.keptRows().filter((row) => row.status !== 'making')
    const kept = rows.reduce((sum, row) => sum + onDisk(row.kind, row.bytes), 0)
    if (kind === 'database') {
      const databases = rows.filter((row) => row.kind === kind).reduce((sum, row) => sum + row.bytes, 0)
      const most = all * DATABASES_SHARE
      if (databases + takes > most) {
        const why = `Vecdo already keeps ${bytesInWords(databases)} of databases, and keeps ${bytesInWords(most)} at most`
        throw new NotKept(`${why}. You can remove some in Settings › Storage`)
      }
    }
    if (kept + takes > all) {
      const why = `Vecdo already keeps ${bytesInWords(kept)} for Undo, and keeps ${bytesInWords(all)} at most`
      throw new NotKept(`${why}. You can remove some in Settings › Storage`)
    }
    await mkdir(this.#root, { recursive: true, mode: 0o700 })
    const free = await this.#free()
    if (free === null) throw new NotKept('Vecdo cannot tell how much room the disk has')
    const writes = made ? 0 : unmeasured ? each : takes + besides
    if (free - writes < spare) {
      const open = unmeasured && !made ? ', and what the server has cannot be measured before it is fetched' : ''
      throw new NotKept(`the disk has only ${bytesInWords(free)} free${open}`)
    }
  }

  #free(): Promise<number | null> {
    return (this.#keeping?.free ?? freeOn)(this.#root)
  }

  /**
   * Fetches from a server into the copy of a repository, and stops when the disk has less room left than must stay
   * free: nobody can tell how much a server sends before it has sent it. What was half fetched goes.
   */
  async #fetch(backup: string, args: string[]): Promise<void> {
    const stop = new AbortController()
    let full = false
    const watch = setInterval(() => {
      void this.#free().then((free) => {
        if (free === null || free >= this.#limits.spare) return
        full = true
        stop.abort()
      })
    }, FETCH_WATCH_MS)
    const began = Date.now()
    try {
      await exec(gitProgram(), [...unguardedGit(backup), 'fetch', ...args], {
        env: toServer(),
        timeout: SERVER_MS,
        signal: stop.signal,
      })
    } catch (error) {
      removeHalfPacks(backup, began)
      if (full) throw new NotKept('the disk ran out of room while Vecdo fetched it from the server')
      throw new NotKept(`the server did not give it (${firstLine(error)})`)
    } finally {
      clearInterval(watch)
    }
  }

  /**
   * Removes what a backup holds: its folder, and the names of its commits in the copy of the repository. What only they
   * led to goes from the disk when Vecdo looks there the next time, and not at once, as this may be often.
   */
  async #discard(row: KeptRow): Promise<void> {
    await removeTree(this.#folderOf(row.id))
    if (row.kind === 'database') {
      const items = row.items as Partial<DatabaseItems>
      if (items.kind === 'database') await tidyDatabase(items as DatabaseItems, this.#find)
      return
    }
    const items = row.items as Partial<BranchItems>
    const name = items.repository?.backup ?? null
    if (name) await this.#unname(name, [`${KEPT_REFS}${row.id}/`], false)
  }

  /**
   * What exactly a command takes away, as the engine finds it now, with how it is kept. Only reads. Throws `NotKept`
   * with why nothing is kept. `ours`: for what an Undo of the user writes over, which is kept whatever it is.
   */
  #prepare(goes: Goes, taking: Taking, ours = false): Promise<Prepared> {
    if (!this.#keeping) throw new NotKept('Vecdo keeps nothing here')
    if (goes.kind === 'files') return this.#files(goes, taking)
    if (goes.kind === 'branches') return this.#branches(goes, taking, ours)
    if (goes.kind === 'stash') return this.#stash(goes, taking)
    if (goes.kind === 'worktree') return this.#worktree(goes, taking)
    if (goes.kind === 'database') return this.#database(goes.at, taking, ours)
    return this.#push(goes, taking, ours)
  }

  /** The repository of the task that a folder is of, as the backups know it. */
  async #repositoryOf(folder: string, taking: Taking): Promise<KeptRepository> {
    const found = taking.workspaceId
      ? await this.#keeping?.repositoryOf(taking.workspaceId, folder).catch(() => null)
      : null
    if (!found) throw new NotKept(OF_NONE)
    return found
  }

  /**
   * Before git writes into a repository that a task has in its own folder: it is still there, and Vecdo knows each of
   * its settings as harmless (`repository-settings.ts`). An agent can write them, and git would start what they name
   * outside the guard, like the filter of a file that it puts back.
   */
  async #mayWriteIn(row: KeptRow, { source, inside }: RepositoryRef): Promise<void> {
    if (!inside) return
    const top = dirname(source)
    const still = row.workspaceId ? await this.#keeping?.repositoryOf(row.workspaceId, source).catch(() => null) : null
    if (!still?.inside) throw new NotKept(`the repository ${top} is not there any more as it was`)
    if (!areHarmless(await reads(source, ['config', '--list', '--show-scope', '--includes', '-z']))) {
      throw new NotKept(`the git settings of ${top} have something that Vecdo does not know as harmless`)
    }
  }

  /**
   * The commits that the copy of a repository surely has, which a backup need not hold again: its main branch, as the
   * copy has it since the last turn began. None of one that a task has in its own folder: what a server has only its
   * branches of servers say there, which an agent can write, and no server is asked with its settings.
   */
  async #known(repository: KeptRepository, cwd: string): Promise<string[]> {
    if (repository.inside) return []
    const backup = join(this.#root, `${repository.backup}.git`)
    if (!repository.main || !existsSync(backup)) return []
    const sha = await shaOf(backup, `refs/heads/${repository.main}`)
    return sha && (await shaOf(cwd, sha)) ? [sha] : []
  }

  /**
   * Keeps commits in the copy of the repository, as refs of Vecdo's own, and what only they have as a bundle in the
   * folder of the backup, and proves both with git itself: each ref is its commit, every object that only they have is
   * there and whole, and the bundle verifies. `from`: the repository that has them, `null` when the copy has them
   * already, like what was fetched from a server.
   */
  async #commits(
    id: string,
    folder: string,
    repository: KeptRepository,
    from: string | null,
    shas: readonly string[],
  ): Promise<{ bundle: boolean; bytes: number }> {
    const inside = repository.inside ? await this.#lookInto(folder, repository) : null
    const backup = inside ?? (await this.#repository(repository))
    const refs = shas.map((_, n) => `${KEPT_REFS}${id}/${n}`)
    if (inside) for (const [n, sha] of shas.entries()) await git(inside, ['update-ref', refs[n] ?? '', sha])
    // The hooks of the project are for real pushes.
    else if (from)
      await git(from, ['push', '--quiet', '--no-verify', backup, ...shas.map((sha, n) => `${sha}:${refs[n]}`)])
    for (const [n, sha] of shas.entries()) {
      const there = await git(backup, ['rev-parse', '--verify', '--quiet', `${refs[n]}^{commit}`]).catch(() => '')
      if (there !== sha) throw new NotKept('the copy does not have the commit that was there')
    }
    const main = repository.main && !inside ? await shaOf(backup, `refs/heads/${repository.main}`) : ''
    const known = main ? [`^${main}`] : []
    await git(backup, ['rev-list', '--objects', '--verify-objects', '--quiet', ...shas, ...known])
    const only = Number(await git(backup, ['rev-list', '--count', ...shas, ...known]))
    const bundle = join(folder, 'git.bundle')
    if (only > 0) {
      await git(backup, ['bundle', 'create', '--quiet', bundle, ...refs, ...known])
      await git(backup, ['bundle', 'verify', '--quiet', bundle])
    }
    if (inside) await removeTree(inside)
    // None when every commit is on the main branch of the copy too, or on a server.
    return only > 0 ? { bundle: true, bytes: statSync(bundle).size } : { bundle: false, bytes: 0 }
  }

  /**
   * A repository of Vecdo's own in the folder of a backup, which reads the objects of one that a task has in its own
   * folder and nothing else of it: neither its settings nor its hooks, which an agent can write.
   */
  async #lookInto(folder: string, { source }: KeptRepository): Promise<string> {
    const look = join(folder, 'look.git')
    const format = await reads(source, ['rev-parse', '--show-object-format'])
    await git(folder, ['init', '--quiet', '--bare', `--object-format=${format}`, look])
    writeOwn(join(look, 'objects', 'info', 'alternates'), `${join(source, 'objects')}\n`)
    return look
  }

  /** Brings a kept commit into the repository it was in, from the copy, or from the bundle when the copy lost it. */
  async #bring(row: KeptRow, repository: RepositoryRef, cwd: string, n: number, sha: string): Promise<void> {
    if (await shaOf(cwd, sha)) return
    const ref = `${KEPT_REFS}${row.id}/${n}`
    const fetch = ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head']
    try {
      await git(cwd, [...fetch, join(this.#root, `${repository.backup}.git`), ref])
    } catch {
      await git(cwd, [...fetch, join(this.#folderOf(row.id), 'git.bundle'), ref])
    }
    if (!(await shaOf(cwd, sha))) throw new NotKept('the commit that was kept is gone')
  }

  async #files(goes: Extract<Goes, { kind: 'files' }>, taking: Taking): Promise<Prepared> {
    const keeping = this.#keeping as Keeping
    const roots = keeping.foldersOf(taking.projectId).flatMap((folder) => realOf(folder) ?? [])
    if (roots.length === 0) throw new NotKept('it is in no folder of a project on this computer')
    const data = realOf(dirname(this.#root)) ?? dirname(this.#root)
    const made = this.#madeBy(goes, data)
    const named: { path: string; type: TreeEntry['type'] }[] = []
    for (const word of goes.paths) {
      const parent = realOf(dirname(resolve(word)))
      const path = parent && join(parent, basename(resolve(word)))
      const seen = path ? lstatSync(path, { throwIfNoEntry: false }) : undefined
      if (!path || !seen) continue // not there, so it does not go
      const root = roots.find((folder) => isInside(folder, path)) ?? (goes.anywhere ? parent : undefined)
      if (!root) throw new NotKept(`it is in no folder of this project (${word})`)
      // The folder of a task may be in the folder of Vecdo's data: what is in it is the task's, not Vecdo's own.
      const inTask = roots.some((folder) => isInside(folder, path) && isInside(data, folder) && folder !== data)
      if ((isInside(data, path) && !inTask) || isInside(path, data)) throw new NotKept("it holds Vecdo's own files")
      if (/^[\\/]{2}/.test(path) || statSync(root).dev !== seen.dev) {
        throw new NotKept('it is not on the disk of the project')
      }
      const type = seen.isSymbolicLink() ? 'link' : seen.isDirectory() ? 'folder' : 'file'
      if (type === 'link' && /[\\/]$/.test(word))
        throw new NotKept(`${basename(path)} is a link, and with the / after it what it leads to would go`)
      named.push({ path, type })
    }
    // What is in a folder that goes too is kept with it.
    const tops = named.filter(
      ({ path }, n) =>
        !named.some((other, m) => m !== n && isInside(other.path, path) && (other.path !== path || m < n)),
    )
    if (tops.length === 0 && !made) throw new NothingThere('nothing of it is there')
    let bytes = 0
    let entries = 0
    let folders = 0
    for (const { path } of tops) {
      const room = { bytes: this.#limits.each - bytes, entries: this.#limits.entries - entries }
      const looked = await lookAtTree(path, room)
      bytes += looked.bytes
      entries += looked.entries
      folders += looked.folders
    }
    const [only] = tops
    const files = folders === 0 ? plural(entries, 'file') : `${entries.toLocaleString('en')} files and folders`
    const words = made && { ...madeInWords(made, tops), makes: true }
    return {
      kind: 'files',
      what: tops.length === 1 && only ? `${only.type === 'folder' ? 'Folder' : 'File'} ${basename(only.path)}` : files,
      // Without its size, which every backup has beside this (`bytes`): what is in a folder, or the names of several.
      detail: tops.length > 1 ? namesOf(tops.map(({ path }) => basename(path))) : only?.type === 'folder' ? files : '',
      where: tops.length === 1 && only ? dirname(only.path) : commonFolder(tops.map(({ path }) => path)),
      ...words,
      bytes,
      make: async (_id, folder) => {
        const all: TreeEntry[] = []
        let took = 0
        for (const [n, { path }] of tops.entries()) {
          const room = { bytes: this.#limits.each - took, entries: this.#limits.entries }
          const copy = join(folder, `files-${n}`)
          const read = await copyTree(path, copy, room)
          // The proof: the copy, read once more, has the same files with the same sizes and hashes as what was read.
          if (!sameTree(read, await readTree(copy, room))) throw new NotKept('the copy is not what was there')
          writeOwn(join(folder, `files-${n}.json`), JSON.stringify(read))
          took += read.reduce((sum, { size }) => sum + size, 0)
          all.push(...read.map((entry) => ({ ...entry, path: `${n}/${entry.path}` })))
        }
        const items: FilesItems = { kind: 'files', tops, entries: all.length, digest: digestOf(all) }
        const more = { ...(made ? { made } : {}), ...(goes.anywhere ? { anywhere: true as const } : {}) }
        return { items: { ...items, ...more }, bytes: took }
      },
    }
  }

  /** What a command makes that is not there yet, by its real paths, which an Undo takes away again. `null`: nothing. */
  #madeBy({ made = [] }: Extract<Goes, { kind: 'files' }>, data: string): string[] | null {
    if (made.length === 0) return null
    for (const path of made) {
      if (isInside(data, path) || isInside(path, data)) throw new NotKept("it holds Vecdo's own files")
      if (lstatSync(path, { throwIfNoEntry: false })) throw new NotKept(`something is at ${path} already`)
    }
    return made
  }

  async #filesBack(row: KeptRow, items: FilesItems, first: (goes: Goes) => Promise<void>): Promise<void> {
    const keeping = this.#keeping as Keeping
    const roots = keeping.foldersOf(row.projectId).flatMap((folder) => realOf(folder) ?? [])
    const limits = { bytes: this.#limits.each, entries: this.#limits.entries }
    const folder = realpathSync(this.#folderOf(row.id))
    const kept = items.tops.map((top, n) => {
      return { ...top, copy: join(folder, `files-${n}`), list: this.#listOf(row, n) }
    })
    // What was kept is still what was proven, before anything is written over.
    const all = kept.flatMap(({ list }, n) => list.map((entry) => ({ ...entry, path: `${n}/${entry.path}` })))
    if (all.length !== items.entries || digestOf(all) !== items.digest) throw new NotKept('what was kept has changed')
    const isThere = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined
    // What the command made goes again. Its folder may be gone by now, and then there is nothing of it.
    const made = (items.made ?? []).filter(isThere)
    for (const path of [...kept.map(({ path }) => path), ...made]) {
      // Only where it was, in a folder of the project that is still itself: a link put on the way leads nowhere else.
      const isPlace = items.anywhere || roots.some((root) => isInside(root, path))
      if (realOf(dirname(path)) !== dirname(path) || !isPlace)
        throw new NotKept(`the folder ${dirname(path)} is not there as it was`)
    }
    const inTheWay = [...kept.map(({ path }) => path).filter(isThere), ...made]
    if (inTheWay.length > 0) {
      await first({ kind: 'files', paths: inTheWay, ...(items.anywhere ? { anywhere: true } : {}) })
      for (const path of inTheWay) await removeTree(path)
    }
    for (const { path, copy, list } of kept) {
      await copyTree(copy, path, limits, list)
      if (!sameTree(list, await readTree(path, limits))) throw new NotKept('what was put back is not what was kept')
    }
  }

  /** A database of this computer. `ours`: for an Undo, which keeps it again unless it did not change. */
  async #database(at: DatabaseAt, taking: Taking, ours: boolean): Promise<Prepared> {
    const { projectId, decisionId } = taking
    const now = this.#now()
    // One that a question waits for is its own, as it goes when the user says no.
    const again = ours || decisionId === null
    if (decisionId === null && !ours && (this.#slow.get(keyOfDatabase(at)) ?? 0) > now) {
      throw new NotKept('copying it took too long within the last hour')
    }
    const rows = again ? this.#store.keptRows().filter((row) => row.projectId === projectId && row.expiresAt > now) : []
    const places = this.#places(projectId)
    const found = await prepareDatabase(at, { ...places, rows, find: this.#find, most: this.#most, undoing: ours })
    // A chat of This computer has no folders of a project, and there whatever deletes is asked every time.
    return places.roots.length > 0 ? found : { ...found, asked: 'in a chat of This computer it is asked every time' }
  }

  /** The folders of a project as the system finds them, and the folder of Vecdo's own data. */
  #places(projectId: string): Pick<DatabaseContext, 'roots' | 'data'> {
    const roots = (this.#keeping?.foldersOf(projectId) ?? []).flatMap((folder) => realOf(folder) ?? [])
    return { roots, data: realOf(dirname(this.#root)) ?? dirname(this.#root) }
  }

  async #databaseBack(row: KeptRow, items: DatabaseItems, first: (goes: Goes) => Promise<Backup>): Promise<void> {
    await databaseBack(items, {
      ...{ roots: this.#places(row.projectId).roots, folder: realpathSync(this.#folderOf(row.id)) },
      ...{ find: this.#find, most: this.#most },
      first: async (at) => this.#kept((await first({ kind: 'database', at })).id).items as DatabaseItems,
      firstFiles: async (paths) => void (await first({ kind: 'files', paths })),
      save: (now) => void this.#store.saveKept({ ...row, items: now }),
    })
  }

  async #branches(goes: Extract<Goes, { kind: 'branches' }>, taking: Taking, ours: boolean): Promise<Prepared> {
    const { folder, refs = [] } = goes
    const repository = await this.#repositoryOf(folder, taking)
    const run = readerOf(repository)
    // Of a full name git looks at nothing first: neither where it leads, nor whether a folder is on that branch.
    for (const ref of refs) await this.#isPlainRef(folder, ref, run)
    const names = [...new Set([...goes.names, ...refs.flatMap((ref) => branchIn(ref) ?? [])])]
    for (const name of [...names, ...(goes.renamed ? [goes.renamed] : [])]) {
      if (!ours && isShared(name, repository)) throw new NotKept(sharedWhy(name))
    }
    const branches: KeptBranch[] = []
    for (const name of names) {
      const sha = await shaOf(folder, `refs/heads/${name}`, run)
      if (sha) branches.push({ name, sha, ...(await upstreamOf(folder, name, run)) })
    }
    for (const name of refs.filter((ref) => branchIn(ref) === null)) {
      const sha = await run(folder, ['show-ref', '--verify', '--hash', name]).catch(() => '')
      if (!sha) continue
      // A name of something else, like of a file or a signed tag, would come back as the name of a commit.
      if ((await shaOf(folder, name, run)) !== sha) throw new NotKept(`${name} is no name of a commit`)
      branches.push({ name, sha, remote: null, merge: null, full: true })
    }
    let renamed: (KeptBranch & { to: string }) | null = null
    if (goes.renamed) {
      const sha = await shaOf(folder, `refs/heads/${goes.renamed}`, run)
      if (!sha) throw new NotKept(`there is no branch ${goes.renamed}`)
      renamed = { name: goes.renamed, sha, to: names[0] ?? '', ...(await upstreamOf(folder, goes.renamed, run)) }
    }
    if (branches.length === 0 && !renamed) throw new NothingThere('there is no such branch')
    const shas = [...branches, ...(renamed ? [renamed] : [])].map(({ sha }) => sha)
    const bytes = await onlyBytes(folder, shas, await this.#known(repository, folder), run)
    // What is on no other branch here and on no server: only that would be lost.
    const others = [...names, ...(renamed ? [renamed.name] : [])].map((name) => `--exclude=${name}`)
    const only = Number(
      await run(folder, ['rev-list', '--count', ...shas, '--not', ...others, '--branches', '--remotes']),
    )
    const [one] = branches
    return {
      kind: 'branches',
      repository,
      what:
        branches.length === 1 && one
          ? `${one.full ? 'Git ref' : 'Branch'} ${one.name}`
          : branches.length === 0 && renamed
            ? `Branch ${renamed.name}`
            : `${branches.length} branches`,
      detail:
        only === 0
          ? 'every commit of it is on another branch too'
          : `${only === 1 ? '1 commit that is' : `${only.toLocaleString('en')} commits that are`} on no other branch`,
      where: folder,
      bytes,
      make: async (id, kept) => {
        const { bundle, bytes } = await this.#commits(id, kept, repository, folder, shas)
        // Kept, so the command goes on: no turn puts these branches back after it (turn-git.ts).
        for (const name of [...names, ...(renamed ? [renamed.name] : [])]) {
          await vecdoChanges(folder, `refs/heads/${name}`)
        }
        await vecdoChanges(folder, ...refs)
        const items: BranchItems = {
          kind: 'branches',
          repository: refOfRepository(repository),
          folder,
          branches,
          renamed,
          bundle,
        }
        return { items, bytes }
      },
    }
  }

  /** Fails with why, where a name of git only stands for another one, or is that of a branch on which a folder is. */
  async #isPlainRef(folder: string, ref: string, run: typeof git): Promise<void> {
    const other = await run(folder, ['symbolic-ref', '--quiet', ref]).catch(() => '')
    if (other !== '') throw new NotKept(`${ref} only stands for ${other}`)
    const branch = branchIn(ref)
    const there = branch === null ? null : await checkedOutIn(folder, branch, run)
    if (there !== null) throw new NotKept(`the branch ${branch} is checked out in ${there}`)
  }

  async #branchesBack(row: KeptRow, items: BranchItems, first: (goes: Goes) => Promise<void>): Promise<void> {
    const cwd = cwdOf(items)
    const kept = branchesOf(items)
    for (const [n, { sha }] of kept.entries()) await this.#bring(row, items.repository, cwd, n, sha)
    const { renamed } = items
    if (renamed) {
      // Moved over another branch: when it still is as the move left it, it is moved back, with the folder that is on it.
      const there = await shaOf(cwd, `refs/heads/${renamed.to}`)
      const back = await shaOf(cwd, `refs/heads/${renamed.name}`)
      if (there === renamed.sha && !back) {
        const refs = [renamed.to, renamed.name].map((name) => `refs/heads/${name}`)
        await vecdoChanges(cwd, ...refs)
        await gitOnRefs(cwd, refs, ['branch', '-m', renamed.to, renamed.name], true) // and its settings
      }
    }
    const inTheWay: KeptBranch[] = []
    for (const branch of kept) {
      const { name, sha, full } = branch
      const now = await shaOf(cwd, refNameOf(branch))
      if (!now || now === sha) continue
      const folder = full ? null : await checkedOutIn(cwd, name)
      if (folder) {
        const why = `The branch ${name} is checked out in ${folder} now. Switch that folder to another branch first.`
        throw new RequestError('invalid', why)
      }
      inTheWay.push(branch)
    }
    if (inTheWay.length > 0) {
      const named = (isFull: boolean) => inTheWay.filter(({ full = false }) => full === isFull).map(({ name }) => name)
      await first({ kind: 'branches', folder: cwd, names: named(false), refs: named(true) })
    }
    for (const branch of kept) {
      const { sha, name, remote, merge, full } = branch
      const ref = refNameOf(branch)
      const now = await shaOf(cwd, ref)
      if (now === sha) continue
      await vecdoChanges(cwd, ref)
      // A full name is put back itself, also where it stands for another one by now.
      const itself = full ? ['--no-deref'] : []
      const was = now || '0'.repeat(sha.length)
      await gitOnRefs(cwd, [ref], ['update-ref', ...itself, '-m', 'vecdo: undo', ref, sha, was])
      if (now) continue
      // A branch that is deleted loses what it follows on the server.
      if (remote) await git(cwd, ['config', `branch.${name}.remote`, remote])
      if (merge) await git(cwd, ['config', `branch.${name}.merge`, merge])
    }
    for (const branch of kept) {
      const { name, sha, full } = branch
      if ((await shaOf(cwd, refNameOf(branch))) !== sha)
        throw new NotKept(`${full ? name : `the branch ${name}`} is not back`)
    }
  }

  async #stash(goes: Extract<Goes, { kind: 'stash' }>, taking: Taking): Promise<Prepared> {
    const { folder } = goes
    const repository = await this.#repositoryOf(folder, taking)
    if (repository.inside) throw new NotKept(OF_NONE)
    const list = await stashOf(folder)
    if (list.length === 0) throw new NothingThere('nothing is stashed')
    const taken = goes.entries === 'all' ? list.map((_, n) => n) : goes.entries
    const missing = taken.find((n) => !list[n])
    if (missing !== undefined) throw new NothingThere(`there is no stash entry ${missing}`)
    // All of them are kept, not only the one that is named: its number is another's when one was added or dropped
    // between this look and the command.
    const shas = list.map(({ sha }) => sha)
    const bytes = await onlyBytes(folder, shas, await this.#known(repository, folder))
    const firstTaken = list[taken[0] ?? 0]?.message ?? ''
    return {
      kind: 'stash',
      repository,
      what: taken.length === 1 ? 'A stashed change' : `${taken.length} stashed changes`,
      detail: taken.length === 1 ? shortened(firstTaken) : `${shortened(firstTaken)}, and ${taken.length - 1} more`,
      where: folder,
      bytes,
      make: async (id, kept) => {
        const { bundle, bytes } = await this.#commits(id, kept, repository, folder, shas)
        // Kept, so the command goes on: no turn puts these entries back after it (turn-git.ts).
        await vecdoChanges(folder, ...taken.flatMap((n) => (list[n] ? [stashEntry(list[n].sha)] : [])))
        const entries = list.map((entry, n) => ({ ...entry, taken: taken.includes(n) }))
        const items: StashItems = { kind: 'stash', repository: refOfRepository(repository), folder, entries, bundle }
        return { items, bytes }
      },
    }
  }

  async #stashBack(row: KeptRow, items: StashItems): Promise<void> {
    const cwd = cwdOf(items)
    const there = new Set((await stashOf(cwd)).map(({ sha }) => sha))
    const gone = items.entries.map((entry, n) => ({ ...entry, n })).filter(({ sha }) => !there.has(sha))
    // What the command named, or, when another went in its place, whatever of the kept entries is gone.
    const back = gone.some(({ taken }) => taken) ? gone.filter(({ taken }) => taken) : gone
    // The oldest first, so that they are in the order they were in.
    for (const { sha, message, n } of back.toReversed()) {
      await this.#bring(row, items.repository, cwd, n, sha)
      await gitOnRefs(cwd, ['refs/stash'], ['update-ref', '--create-reflog', '-m', message, 'refs/stash', sha])
    }
  }

  async #worktree(goes: Extract<Goes, { kind: 'worktree' }>, taking: Taking): Promise<Prepared> {
    const keeping = this.#keeping as Keeping
    const repository = await this.#repositoryOf(goes.folder, taking)
    const path = realOf(goes.path)
    if (!path) throw new NotKept('its folder is not there')
    const run = readerOf(repository)
    const listed = await worktreesOf(goes.folder, run)
    const found = listed.find((worktree) => realOf(worktree.path) === path)
    if (!found) throw new NotKept('it is no worktree of this repository')
    if (found === listed[0]) throw new NotKept('it is your own checkout of the project, and that is always asked')
    if (keeping.taskFolders().some((folder) => realOf(folder) === path)) {
      throw new NotKept('it is the folder of a task, and that is always asked')
    }
    // What is not committed inside a submodule is in no commit of this repository, and the copy of the files leaves the
    // submodules out (`addAll`): with them, nothing counts as kept.
    if (lstatSync(join(path, '.gitmodules'), { throwIfNoEntry: false })) {
      throw new NotKept('it has submodules, and what is not committed in them cannot be kept')
    }
    // Nor can what any other repository in it has, like one that was cloned there: the copy says only at which commit that
    // is. Where an agent may write the settings, a worktree with such a one counts as open below (`isOpen`).
    if (!repository.inside && (await repositoriesIn(path)).length > 0) {
      throw new NotKept('it has another repository in it, and what is in that cannot be kept')
    }
    // Only a worktree that the task surely made itself goes without a question: one in its own folder, or in a
    // temporary one. Any other may be one that the user made, with work of theirs in it.
    const own = isInside(realOf(repository.path) ?? repository.path, path) || isTemporary(path)
    const { head, branch } = found
    const changed = repository.inside ? [] : (await notCommitted(path, 'all')).map((file) => file.path)
    if (repository.inside && (await isOpen(path))) {
      throw new NotKept(
        'it has files that are not committed, which git would read as the settings of its repository say',
      )
    }
    const leaves = ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']
    const ignored = (repository.inside ? await reads(path, leaves) : await gitWith(path, leaves, ''))
      .split('\0')
      .filter(Boolean)
      .map((name) => name.replace(/\/$/, ''))
      .filter((name) => !name.split('/').some((part) => keeping.madeAgain(part)))
    // The commits that it is on, as far as the copy does not have them, and the files that are not committed: those
    // become objects of git in the repository first, which is what making it writes besides.
    let bytes = await onlyBytes(path, [head], await this.#known(repository, path), run)
    let besides = 0
    let entries = 0
    for (const [n, name] of [...changed, ...ignored].entries()) {
      const file = join(path, name)
      if (!lstatSync(file, { throwIfNoEntry: false })) continue // deleted, which the commit before it has
      const looked = await lookAtTree(file, {
        bytes: this.#limits.each - bytes,
        entries: this.#limits.entries - entries,
      })
      bytes += looked.bytes
      if (n < changed.length) besides += looked.bytes
      entries += looked.entries
    }
    const open =
      changed.length === 0 ? 'nothing that is not committed' : `${plural(changed.length, 'file')} not committed`
    const left =
      ignored.length === 0
        ? ''
        : `, and ${plural(ignored.length, 'file or folder', 'files or folders')} that git ignores`
    return {
      kind: 'worktree',
      repository,
      what: `Worktree ${basename(path)}`,
      detail: `on ${branch ?? head.slice(0, 7)}, with ${open}${left}`,
      where: path,
      bytes,
      besides,
      ...(own ? {} : { asked: 'it is a worktree outside the folder of this task, which may be yours, so it is asked' }),
      make: async (id, kept) => {
        // The files as they are now, also those that were never committed, as a commit after the one it is on.
        const { inside } = repository
        const tree = inside
          ? await run(path, ['rev-parse', `${head}^{tree}`])
          : await currentTree(path, join(kept, 'index'), { exact: true })
        const made = ['commit-tree', tree, '-p', head, '-m', 'Before the worktree was removed']
        const snapshot = inside ? head : await git(path, made, US)
        const { bundle, bytes: commits } = await this.#commits(id, kept, repository, path, [snapshot])
        let took = commits
        const lists: TreeEntry[] = []
        for (const [n, name] of ignored.entries()) {
          const room = { bytes: this.#limits.each - took, entries: this.#limits.entries }
          const copy = join(kept, `files-${n}`)
          const read = await copyTree(join(path, name), copy, room)
          if (!sameTree(read, await readTree(copy, room))) throw new NotKept('the copy is not what was there')
          writeOwn(join(kept, `files-${n}.json`), JSON.stringify(read))
          took += read.reduce((sum, { size }) => sum + size, 0)
          lists.push(...read.map((entry) => ({ ...entry, path: `${n}/${entry.path}` })))
        }
        const items: WorktreeItems = {
          ...{ kind: 'worktree', repository: refOfRepository(repository), path, branch, head, snapshot, tree },
          ...{ ignored, digest: digestOf(lists), bundle },
        }
        return { items, bytes: took }
      },
    }
  }

  async #worktreeBack(row: KeptRow, items: WorktreeItems): Promise<void> {
    const { path, head, snapshot, branch } = items
    if (lstatSync(path, { throwIfNoEntry: false })) {
      throw new RequestError('invalid', `Something is at ${path} now. Move it away first, then undo again.`)
    }
    const cwd = cwdOf(items)
    if (realOf(dirname(path)) !== dirname(path)) throw new NotKept(`the folder ${dirname(path)} is not there as it was`)
    const limits = { bytes: this.#limits.each, entries: this.#limits.entries }
    const folder = realpathSync(this.#folderOf(row.id))
    const lists = items.ignored.map((name, n) => ({
      name,
      copy: join(folder, `files-${n}`),
      list: JSON.parse(readOwn(join(folder, `files-${n}.json`), folder, 512 * 1024 * 1024) || '[]') as TreeEntry[],
    }))
    const all = lists.flatMap(({ list }, n) => list.map((entry) => ({ ...entry, path: `${n}/${entry.path}` })))
    if (digestOf(all) !== items.digest) throw new NotKept('what was kept has changed')
    await this.#bring(row, items.repository, cwd, 0, snapshot)
    await forgetWorktree(resolve(cwd, await git(cwd, ['rev-parse', '--git-common-dir'])), path)
    await git(cwd, ['worktree', 'add', '--quiet', '--detach', path, head])
    // On its branch again, when that is where it was and no other folder is on it.
    const at = branch ? await shaOf(cwd, `refs/heads/${branch}`) : ''
    if (branch && !at) await gitOnRefs(path, [`refs/heads/${branch}`], ['checkout', '--quiet', '-b', branch], true)
    else if (branch && at === head && !(await checkedOutIn(cwd, branch)))
      await git(path, ['checkout', '--quiet', branch])
    // The files as they were, and what was not committed then is not committed now.
    await git(path, ['restore', '--quiet', `--source=${snapshot}`, '--worktree', '--', ':/'])
    for (const { name, copy, list } of lists) {
      const target = join(path, name)
      if (lstatSync(target, { throwIfNoEntry: false })) continue // the commit has it, as it is now
      await mkdir(dirname(target), { recursive: true })
      await copyTree(copy, target, limits, list)
      if (!sameTree(list, await readTree(target, limits))) throw new NotKept('what was put back is not what was kept')
    }
    const now = await currentTree(path, join(folder, 'index'))
    if (now !== items.tree) throw new NotKept('the files that were put back are not those that were kept')
  }

  async #push(goes: Extract<Goes, { kind: 'push' }>, taking: Taking, ours: boolean): Promise<Prepared> {
    const keeping = this.#keeping as Keeping
    const { folder, deletes } = goes
    const repository = await this.#repositoryOf(folder, taking)
    // No server has the history that Vecdo has of a folder without git: where that goes only the command says.
    if (repository.inside || repository.plain) throw new NotKept(OF_NONE)
    let { remote, branches } = goes
    if (remote === null || branches === null) {
      // Without a remote or a branch in its words, git takes those that the branch of the folder pushes to.
      const current = await git(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')
      // As git itself says it: the remote, and the branch there by the name under which the folder follows it.
      const format = '--format=%(push:remotename)%09%(push)'
      const [to = '', ref = ''] = current
        ? (await gitAsAgents(folder, ['for-each-ref', format, `refs/heads/${current}`])).split('\t')
        : []
      const followed = `refs/remotes/${to}/`
      if (!to || !ref.startsWith(followed) || (remote !== null && remote !== to)) {
        throw new NotKept('Vecdo cannot tell from the command where git pushes')
      }
      remote = to
      branches = [ref.slice(followed.length)]
    }
    let asked: string | undefined
    if (!ours) {
      for (const name of branches) if (isShared(name, repository)) throw new NotKept(sharedWhy(name))
      if (!deletes) {
        const [name] = branches
        if (branches.length !== 1 || !isInside(realOf(repository.path) ?? '', realOf(folder) ?? folder)) {
          throw new NotKept("it is not the task's own branch")
        }
        // Without a question only the task's own branch: the one that Vecdo made for the task, as its database has
        // it, never whatever branch the folder is on now, which an agent can switch to one of someone else.
        if (name !== repository.branch) {
          asked = `the branch ${name} is not the one that Vecdo made for this task, and may be of someone else, so it is asked`
        }
        // What git pushes besides what the command names, as the settings of the repository say.
        await onlyWhatItNames(folder, remote, goes.branches === null)
      }
    }
    // As the git of the agent rewrites it, like with `pushInsteadOf` in the settings of the system.
    const addresses = (await gitAsAgents(folder, ['remote', 'get-url', '--push', '--all', remote]).catch(() => ''))
      .split('\n')
      .filter(Boolean)
    const [address] = addresses
    if (!address) throw new NotKept(`there is no remote ${remote}`)
    if (addresses.length > 1) throw new NotKept(`the remote ${remote} pushes to more than one server`)
    const there = await onServer(folder, address, branches).catch((error) => {
      throw new NotKept(`the server did not answer (${firstLine(error)})`)
    })
    const kept = branches.flatMap((name) => (there.has(name) ? [{ name, sha: there.get(name) ?? '' }] : []))
    if (kept.length === 0) throw new NotKept(`the server ${remote} has no such branch`)
    if (deletes && !ours) {
      for (const { name } of kept) {
        const requests = await keeping.pullRequests(address, name).catch(() => null)
        if (requests === null) throw new NotKept(`Vecdo could not find out whether ${name} has an open pull request`)
        if (requests.includes('open')) {
          throw new NotKept(`the branch ${name} has an open pull request, which this would close`)
        }
        if (requests.length === 0) throw new NotKept(`the branch ${name} has no pull request that is merged or closed`)
        // A pull request into the branch is closed with it too, and no Undo opens it again.
        const into = await keeping.pullRequestsInto(address, name).catch(() => null)
        if (into === null) {
          throw new NotKept(`Vecdo could not find out whether a pull request is open into the branch ${name}`)
        }
        if (into > 0) {
          throw new NotKept(
            `${plural(into, 'open pull request')} would merge into the branch ${name}, which this closes`,
          )
        }
      }
    }
    // What of it is here already says how much it is. What is not is fetched when it is kept, and measured then.
    const here: string[] = []
    for (const { sha } of kept) if (await shaOf(folder, sha)) here.push(sha)
    const bytes = here.length > 0 ? await onlyBytes(folder, here, await this.#known(repository, folder)) : 0
    const [one] = kept
    // What an Undo writes over is not what the folder would push, so it is named by where the server is.
    const taken =
      !deletes && !ours && one && here.length === kept.length
        ? Number(await git(folder, ['rev-list', '--count', one.sha, '--not', 'HEAD']).catch(() => '0'))
        : null
    const shown = shownAddress(address)
    return {
      kind: 'push',
      repository,
      what: kept.length === 1 && one ? `Branch ${one.name} on ${remote}` : `${kept.length} branches on ${remote}`,
      detail:
        taken === null
          ? `at ${kept.map(({ sha }) => sha.slice(0, 7)).join(', ')} on the server`
          : taken === 0
            ? 'the push takes no commit away'
            : `${plural(taken, 'commit')} that the push takes away`,
      where: shown,
      bytes,
      unmeasured: here.length < kept.length,
      ...(asked ? { asked } : {}),
      make: async (id, folderOfBackup) => {
        const backup = await this.#repository(repository)
        // Fetched now, from the server itself: also what someone else pushed there since the folder last looked.
        const fetched: { name: string; sha: string }[] = []
        for (const [n, { name }] of kept.entries()) {
          const ref = `${KEPT_REFS}${id}/${n}`
          const what = ['--quiet', '--no-tags', '--no-write-fetch-head', address, `+refs/heads/${name}:${ref}`]
          await this.#fetch(backup, what)
          fetched.push({ name, sha: await git(backup, ['rev-parse', '--verify', ref]) })
        }
        const items: PushItems = {
          ...{ kind: 'push', repository: refOfRepository(repository), folder, remote: remote as string },
          ...{ address: shown, branches: fetched, deleted: deletes, bundle: false },
        }
        const proven = await this.#commits(
          id,
          folderOfBackup,
          repository,
          null,
          fetched.map(({ sha }) => sha),
        )
        return { items: { ...items, bundle: proven.bundle }, bytes: proven.bytes }
      },
    }
  }

  /** Where a kept push went, as the folder says now: only when it is still where it was. */
  async #addressOf(items: PushItems, cwd: string): Promise<string> {
    const address = await gitAsAgents(cwd, ['remote', 'get-url', '--push', items.remote]).catch(() => '')
    if (!address || shownAddress(address) !== items.address) {
      throw new RequestError('invalid', `The remote ${items.remote} is not ${items.address} any more.`)
    }
    return address
  }

  async #pushBack(row: KeptRow, items: PushItems, first: (goes: Goes) => Promise<void>): Promise<void> {
    const cwd = cwdOf(items)
    const address = await this.#addressOf(items, cwd)
    const backup = join(this.#root, `${items.repository.backup}.git`)
    const names = items.branches.map(({ name }) => name)
    let there = await onServer(cwd, address, names)
    const inTheWay = items.branches.filter(({ name, sha }) => there.has(name) && there.get(name) !== sha)
    if (inTheWay.length > 0) {
      const branches = inTheWay.map(({ name }) => name)
      await first({ kind: 'push', folder: cwd, remote: items.remote, branches, deletes: false })
      there = await onServer(cwd, address, names)
    }
    for (const [n, { name, sha }] of items.branches.entries()) {
      const now = there.get(name) ?? ''
      if (now === sha) continue
      if (!(await shaOf(backup, sha)))
        await git(backup, [
          'fetch',
          '--quiet',
          join(this.#folderOf(row.id), 'git.bundle'),
          `${KEPT_REFS}${row.id}/${n}`,
        ])
      // Only over what was just looked at and kept: what someone pushes in this moment is not written over.
      const push = ['push', '--quiet', '--no-verify', `--force-with-lease=refs/heads/${name}:${now}`]
      await gitOnServer(backup, [...push, address, `${sha}:refs/heads/${name}`])
    }
    const after = await onServer(cwd, address, names)
    for (const { name, sha } of items.branches) {
      if (after.get(name) !== sha) throw new NotKept(`${name} is not back on ${items.remote}`)
    }
  }

  /** The index of `currentTree` for a folder of a task, which stays for a copy of a folder without git. */
  #indexOf(kept: Pick<Kept, 'scratch'>): string {
    return join(this.#root, `${kept.scratch}.index`)
  }

  async #repository({ backup: name, source, plain }: Pick<Kept, 'backup' | 'source' | 'plain'>): Promise<string> {
    const backup = join(this.#root, `${name}.git`)
    if (plain) await keepPlain(source)
    if (existsSync(backup)) {
      if (plain) await keepPlain(backup)
      return backup
    }
    await mkdir(this.#root, { recursive: true, mode: 0o700 })
    const unfinished = `${backup}.new`
    rmSync(unfinished, { recursive: true, force: true })
    // On the same disk this makes links to the existing files, which takes no space and little time.
    await git(source, ['clone', '--quiet', '--bare', '--local', source, unfinished])
    // A branch that is moved or rewritten keeps its old commits.
    await git(unfinished, ['config', 'core.logAllRefUpdates', 'always'])
    await git(unfinished, ['config', 'gc.reflogExpire', 'never'])
    await git(unfinished, ['config', 'gc.reflogExpireUnreachable', 'never'])
    if (plain) for (const [key, value] of PLAIN) await git(unfinished, ['config', key, value])
    renameSync(unfinished, backup)
    return backup
  }
}

/** The names of the copies of tasks: `refs/vecdo/<task>/<turn>`. */
const COPIES = 'refs/vecdo/'
const refOf = (kept: Kept, name: string) => `${COPIES}${kept.workspaceId}/${name}`
/** The names of those that a task left behind (`Backups.leave`). */
const LEFT_REFS = `${COPIES}left/`
/** What the names of all copies of a task begin with: of those that can be put back, and of those that it left behind. */
const copiesOf = (workspaceId: string): [string, string] => [`${COPIES}${workspaceId}/`, `${LEFT_REFS}${workspaceId}/`]

/**
 * How a commit of `save` says where the folder stood: on a branch, by its full name, or on none. And where the branch of the
 * task itself was when that was another one.
 */
const STOOD_ON = 'The folder was on '
const NO_BRANCH = 'no branch'
const OWN_AT = 'The branch of the task was at '
const BRANCHES = 'refs/heads/'

/** The refs of what commands took away, in the copy of a repository: `refs/vecdo/kept/<backup>/<n>`. */
const KEPT_REFS = 'refs/vecdo/kept/'

/** How long git may talk to a server for a backup. */
const SERVER_MS = 60_000

/** How much Vecdo keeps of what commands take away, as the owner decided on 2026-12-19. */
export interface KeepLimits {
  /** The most that one backup takes. */
  each: number
  /** The most that all of them take together. */
  all: number
  /** What stays free on the disk when one is made. */
  spare: number
  /** How long one is kept. */
  ms: number
  /** The most files and folders of one. */
  entries: number
}

export const KEEP_LIMITS: KeepLimits = {
  ...{ each: 2_000_000_000, all: 10_000_000_000, spare: 5_000_000_000 },
  ...{ ms: BACKUP_DAYS * 24 * 60 * 60_000, entries: 100_000 },
}

/** A repository of a task, as the backups know it (`Kept`), with its main branch and the task's folder of it. */
export interface KeptRepository extends Pick<Kept, 'backup' | 'source' | 'plain' | 'path' | 'branch'> {
  /** The name of its main branch, `null` when it has none. */
  main: string | null
  /**
   * One that the task has in its own folder `path`, like a clone of a repository of a folder without git. The guard
   * leaves its settings and hooks open there, so an agent can write them, and the engine reads it only with `reads`.
   * Nothing of it is in a copy (`backup` is empty): each backup has all of its history in its bundle.
   */
  inside?: true
}

/** What the engine tells the backups, from its own database and from git, never from what an agent says. */
export interface Keeping {
  store: Store
  /** The projects that are there. What was kept of another goes. */
  projects: () => string[]
  /**
   * The folders of a project on this computer whose files are kept: its own, its other repositories and those of its
   * tasks. None for This computer.
   */
  foldersOf: (projectId: string) => string[]
  /** The repository of a task that `folder` is in, `null` when it is of none of them. */
  repositoryOf: (workspaceId: string, folder: string) => Promise<KeptRepository | null>
  /** The folders of all tasks, which no command takes away as a worktree without a question. */
  taskFolders: () => string[]
  /** Whether git ignores a file or folder of this name because tools make it again, like node_modules. */
  madeAgain: (name: string) => boolean
  /**
   * The pull requests from a branch of the repository at an address, as its server says: `null` when nobody can tell,
   * like for a server that is not GitHub.
   */
  pullRequests: (address: string, branch: string) => Promise<('open' | 'merged' | 'closed')[] | null>
  /**
   * How many open pull requests would merge into a branch of the repository at an address, which close when the branch
   * is deleted: `null` when nobody can tell.
   */
  pullRequestsInto: (address: string, branch: string) => Promise<number | null>
  now?: () => number
  /** The free bytes of the disk of a folder, `null` when nobody can tell. */
  free?: (folder: string) => Promise<number | null>
  limits?: Partial<KeepLimits>
  /** How the servers of databases are found, which the tests replace. */
  servers?: FindServer
}

/** What waits for what: a database only for databases, and the env files of a turn, which are small, for no big copy. */
type Lane = 'databases' | 'others' | 'env'
const laneOf = (kind: Backup['kind']): Lane => (kind === 'database' ? 'databases' : 'others')

/** The biggest env file that is kept at the start of a turn. */
const ENV_BYTES = 1024 * 1024

/** A copy of a database that took this long and was not ready is not tried again for a while, whatever takes it. */
const SLOW_MS = 60_000
const SLOW_FOR_MS = 60 * 60_000

/** The command as the list of the backups has it: one that names a database may have its password in it. */
const commandOf = (kind: Backup['kind'], command: string) => (kind === 'database' ? shown(command, 2_000) : command)

/** Whose command takes something away, as the engine knows it. */
export interface Taking {
  projectId: string
  workspaceId: string | null
  chatId: string | null
  /** The decision that the backup is made for, so that `provenFor` finds it. */
  decisionId: string | null
  command: string
  /** The backup whose Undo writes over what is kept now. */
  undoOf?: string
}

/**
 * What was kept, `again` when a backup from before holds the same, or why nothing was: `nothing`, because nothing of it
 * is there.
 */
type Made = { backup: Backup; again?: true } | { why: string; nothing?: true }

/** How big a backup is, for whether it fits. */
interface Sized {
  kind: Backup['kind']
  /** What its folder holds, as far as that can be told before it is made. */
  bytes: number
  /** What making it writes besides, like the objects of git that files become which were never committed. */
  besides?: number
  /** Not all of it is here to be measured: it is fetched from a server when it is kept. */
  unmeasured?: boolean
}

/** What is kept, as the engine found it, with how it is made. */
interface Prepared extends Sized {
  what: string
  detail: string
  where: string
  /** The command makes something new there, which an Undo takes away. */
  makes?: boolean
  /** Why it is the user's to answer although it is kept, like for a worktree that no task made. */
  asked?: string
  /** The repository whose copy gets its commits, which go again when it cannot be proven. */
  repository?: KeptRepository
  /** What is written down before it is made, for what an engine that stops in the middle leaves elsewhere. */
  begun?: Items
  /** Makes it in `folder` and proves it. `same`: a backup that holds the same already. Throws when it cannot. */
  make: (id: string, folder: string) => Promise<{ items: Items; bytes: number; detail?: string } | { same: string }>
}

type RepositoryRef = Pick<KeptRepository, 'backup' | 'source' | 'inside'>
type KeptBranch = {
  name: string
  sha: string
  remote: string | null
  merge: string | null
  /** No branch: `name` is the full name of something else of git, like refs/tmp/x. */
  full?: true
}

/** What a backup holds, which only the engine reads (`KeptRow.items`). */
type Items = FilesItems | BranchItems | StashItems | WorktreeItems | PushItems | DatabaseItems
interface FilesItems {
  kind: 'files'
  /** Each as `files-<n>` in the folder of the backup, with its list in `files-<n>.json`. */
  tops: { path: string; type: TreeEntry['type'] }[]
  entries: number
  /** One number for all the lists, so that a list that changed is found. */
  digest: string
  /** The turn that began when an env file was kept (`keepEnv`), until `settleEnv` knows whether it changed. */
  turnId?: string
  /** What the command made, which the Undo takes away again: kept first like all that is in its way. */
  made?: string[]
  /** It may be outside the folders of the project, where the user asked for it in their own words. */
  anywhere?: true
}
interface BranchItems {
  kind: 'branches'
  repository: RepositoryRef
  folder: string
  branches: KeptBranch[]
  /** The branch that was moved over another, `to`, and so lost its name. */
  renamed: (KeptBranch & { to: string }) | null
  bundle: boolean
}
interface StashItems {
  kind: 'stash'
  repository: RepositoryRef
  folder: string
  /** All entries as they were, the newest first. `taken`: what the command named. */
  entries: { sha: string; message: string; taken: boolean }[]
  bundle: boolean
}
interface WorktreeItems {
  kind: 'worktree'
  repository: RepositoryRef
  path: string
  branch: string | null
  head: string
  /** The commit after `head` with the files as they were, and its tree. */
  snapshot: string
  tree: string
  /** What git ignores there and nobody makes again, each as `files-<n>` like `FilesItems.tops`. */
  ignored: string[]
  digest: string
  bundle: boolean
}
interface PushItems {
  kind: 'push'
  repository: RepositoryRef
  folder: string
  remote: string
  /** Where the remote was, without a name or a password in it. */
  address: string
  branches: { name: string; sha: string }[]
  deleted: boolean
  bundle: boolean
}

const refOfRepository = ({ backup, source, inside }: KeptRepository): RepositoryRef => ({
  ...{ backup, source },
  ...(inside ? { inside } : {}),
})

/** Why nothing is kept of a repository that the engine does not know as one of the task. */
const OF_NONE = 'this folder is of no repository of the task'

/**
 * Whether a worktree of a repository whose settings an agent may write has files that are not as its commit has them:
 * by the bytes that are on the disk, without git, which would start the filters that its settings name to compare them.
 * So a file that a filter changes, like one of git-lfs, counts as one that is not committed.
 */
async function isOpen(path: string): Promise<boolean> {
  const besides = await Promise.all([
    reads(path, ['ls-files', '--others', '--exclude-standard', '-z']),
    reads(path, ['diff-index', '--cached', '--raw', '--ignore-submodules=all', '-z', 'HEAD']),
  ])
  if (besides.some((listed) => listed !== '')) return true
  const files: Listed[] = []
  for (const file of await listedIn(path, { GIT_NO_LAZY_FETCH: '1' })) {
    const found = foundAt(path, file.path)
    if (!found || file.submodule || file.unlooked.length > 0) return true
    if (file.mode === '120000') {
      if (!found.isSymbolicLink() || hashOf(readlinkSync(join(path, file.path)), file.sha) !== file.sha) return true
    } else if (!found.isFile() || !isOneLine(file.path)) return true
    else files.push(file)
  }
  if (files.length === 0) return false
  const names = files.map((file) => file.path)
  const hashes = await hashesOf(path, names)
  return files.some(({ sha }, n) => hashes[n] !== sha)
}

/** What git calls the bytes of a file, by the length of another of its names. */
const hashOf = (text: string, like: string): string =>
  createHash(like.length === 64 ? 'sha256' : 'sha1')
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest('hex')

/** Where git runs for what a backup holds: the folder the command ran in, or the repository when that is gone. */
const cwdOf = (items: Exclude<Items, FilesItems | DatabaseItems>): string =>
  'folder' in items && existsSync(items.folder) ? items.folder : items.repository.source

/** How git calls a branch, or another name that was kept. */
const refNameOf = ({ name, full }: Pick<KeptBranch, 'name' | 'full'>): string => (full ? name : `${BRANCHES}${name}`)

/** The branch of a full name of git, `null` for the name of something else. */
const branchIn = (ref: string): string | null => (ref.startsWith(BRANCHES) ? ref.slice(BRANCHES.length) : null)

/** The branches of a backup in the order of its refs. */
const branchesOf = (items: BranchItems): KeptBranch[] => [...items.branches, ...(items.renamed ? [items.renamed] : [])]

/** Whether a branch that is in the way is only the one that was moved over it, which an Undo moves back. */
const movedOver = (items: BranchItems, name: string, now: string): boolean =>
  items.renamed !== null && items.renamed.to === name && items.renamed.sha === now

/** The commit that a name stands for in a repository, `''` when it has none. */
const shaOf = (cwd: string, name: string, run = git): Promise<string> =>
  run(cwd, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]).catch(() => '')

/** Main, release and other branches that others work on too: what goes of them is always asked, never kept instead. */
const isShared = (name: string, { main }: KeptRepository): boolean => SHARED.test(name) || name === main

/** What a branch follows on a server, which goes with it when it is deleted. */
async function upstreamOf(
  cwd: string,
  name: string,
  run = git,
): Promise<{ remote: string | null; merge: string | null }> {
  const setting = (key: string) => run(cwd, ['config', '--get', `branch.${name}.${key}`]).catch(() => '')
  return { remote: (await setting('remote')) || null, merge: (await setting('merge')) || null }
}

/** The bytes that git takes for what only these commits have, besides `known`. */
async function onlyBytes(cwd: string, shas: readonly string[], known: readonly string[], run = git): Promise<number> {
  const not = known.map((sha) => `^${sha}`)
  return Number(await run(cwd, ['rev-list', '--objects', '--disk-usage', ...shas, ...not]))
}

/** The entries of the stash of a repository, the newest first. */
async function stashOf(cwd: string): Promise<{ sha: string; message: string }[]> {
  const log = await git(cwd, ['log', '-g', '--format=%H%x09%gs', 'refs/stash']).catch(() => '')
  return log
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ sha: line.slice(0, line.indexOf('\t')), message: line.slice(line.indexOf('\t') + 1) }))
}

/** The worktrees of a repository, its own folder first. */
async function worktreesOf(cwd: string, run = git): Promise<{ path: string; head: string; branch: string | null }[]> {
  const listed = await run(cwd, ['worktree', 'list', '--porcelain'])
  return listed.split(/\n\n+/).flatMap((block) => {
    const value = (key: string) => new RegExp(`^${key} (.+)$`, 'm').exec(block)?.[1] ?? ''
    const path = value('worktree')
    const branch = value('branch').replace(/^refs\/heads\//, '') || null
    return path ? [{ path, head: value('HEAD'), branch }] : []
  })
}

/** The folder that a branch is checked out in, `null` when none is on it. */
const checkedOutIn = async (cwd: string, branch: string, run = git): Promise<string | null> =>
  (await worktreesOf(cwd, run)).find((worktree) => worktree.branch === branch)?.path ?? null

/** What branches are on a server now, as the server itself says. */
async function onServer(cwd: string, address: string, names: readonly string[]): Promise<Map<string, string>> {
  const refs = names.map((name) => `refs/heads/${name}`)
  const listed = await gitOnServer(cwd, ['ls-remote', address, ...refs])
  const there = new Map<string, string>()
  for (const line of listed.split('\n')) {
    const [sha = '', ref = ''] = line.split('\t')
    if (refs.includes(ref)) there.set(ref.slice('refs/heads/'.length), sha)
  }
  return there
}

/**
 * Fails with why, unless a push with force writes only the branch that the command names: the settings of the
 * repository, of the user and of the system, read as the git of an agent reads them, can make git push more, like every branch of the same name, the main
 * branch too. `bare`: the command names no branch, so git takes what the settings say.
 */
async function onlyWhatItNames(folder: string, remote: string, bare: boolean): Promise<void> {
  const setting = (...args: string[]) => gitAsAgents(folder, ['config', ...args]).catch(() => '')
  const more = (what: string) => new NotKept(`the settings of git make it push ${what}, so Vecdo cannot tell what goes`)
  if ((await setting('--type=bool', '--get', `remote.${remote}.mirror`)) === 'true') throw more('every branch and tag')
  if ((await setting('--type=bool', '--get', 'push.followTags')) === 'true') throw more('tags too')
  if (!bare) return
  if ((await setting('--get', 'push.default')) === 'matching') throw more('every branch that the server has too')
  if (await setting('--get-all', `remote.${remote}.push`)) throw more('other branches too')
}

/** What a backup takes on the disk: what is of git is in the copy of the repository and in its bundle, so twice. */
const onDisk = (kind: Backup['kind'], bytes: number): number =>
  kind === 'files' || kind === 'database' ? bytes : bytes * 2

/** What is kept and for how long, in the words of a question. */
function wordsOf({ kind, what, detail, bytes, makes }: Prepared): string {
  // The size of files is what the user weighs; of git history it is small and says little.
  const size = (kind === 'files' && !(makes && bytes === 0)) || kind === 'database' ? bytesInWords(bytes) : ''
  const about = [detail, size].filter(Boolean).join(', ')
  return `${what}: ${about}. Undo ${makes ? 'takes' : 'puts'} it back, for ${BACKUP_DAYS} days.`
}

/** How often the room of the disk is looked at while a server sends. */
const FETCH_WATCH_MS = 500

/** Removes the packs that a fetch which was stopped left half written in a repository of Vecdo's own. */
function removeHalfPacks(repository: string, since: number): void {
  const packs = join(repository, 'objects', 'pack')
  for (const name of existsSync(packs) ? readdirSync(packs) : []) {
    if (!name.startsWith('tmp_')) continue
    const file = join(packs, name)
    const seen = lstatSync(file, { throwIfNoEntry: false })
    if (seen && seen.mtimeMs >= since - 1000) rmSync(file, { force: true })
  }
}

/** An address of a server without the name and the password that it may have in it. */
const shownAddress = (address: string) => address.replace(/^(\w+:\/\/)[^/@]*@/, '$1')

/** A path as the system finds it, `null` when it is not there. */
function realOf(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/** What an Undo takes back of a command that makes files, and may write over some that are there (`over`). */
function madeInWords(
  made: readonly string[],
  over: readonly { path: string }[],
): Pick<Prepared, 'what' | 'detail' | 'where'> {
  const paths = [...made, ...over.map(({ path }) => path)]
  const [only] = paths
  const some = (count: number, how: string) =>
    count === 0 ? [] : [paths.length === 1 ? how : `${count.toLocaleString('en')} ${how}`]
  return {
    what: paths.length === 1 && only ? basename(only) : `${paths.length.toLocaleString('en')} files and folders`,
    detail: [...some(over.length, 'written over'), ...some(made.length, 'new there')].join(', '),
    where: paths.length === 1 && only ? dirname(only) : commonFolder(paths),
  }
}

/** The folder that all of `paths` are in. */
function commonFolder(paths: readonly string[]): string {
  let folder = dirname(paths[0] ?? '')
  while (!paths.every((path) => isInside(folder, path)) && dirname(folder) !== folder) folder = dirname(folder)
  return folder
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`

const shortened = (text: string) => (text.length > 80 ? `${text.slice(0, 79).trimEnd()}…` : text)

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** The first names of a list, and how many more there are. */
const namesOf = (names: string[]) =>
  `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`

/** The first line of what went wrong, without a name or a password that an address in it may have. */
function firstLine(error: unknown): string {
  const { stderr, message } = error as { stderr?: string; message?: string }
  const said = (stderr?.trim() || message || String(error)).split('\n')[0] ?? ''
  return said.replace(/(\w+:\/\/)[^/@\s]*@/g, '$1').trim()
}

/** Why there is no backup, in words for the user. */
const whyOf = (error: unknown): string =>
  error instanceof NotKept || error instanceof RequestError
    ? error.message
    : `Vecdo could not keep it (${firstLine(error)})`
