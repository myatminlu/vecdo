import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import {
  type Applied,
  type Behind,
  type BranchList,
  type BranchSwitch,
  type BranchSync,
  type BranchSyncResult,
  type FileChange,
  type FileEntry,
  type Located,
  type Params,
  type Project,
  type ProjectBranch,
  RequestError,
  type Result,
  type TaskRepository,
  type UpdateFromMain,
  type Workspace,
} from '@vecdo/protocol'
import { mediaTypeOf } from './attachments.ts'
import {
  addAll,
  type Backups,
  currentTree,
  forgetTree,
  gitWith,
  type Kept,
  type KeptRepository,
  keepPlain,
  treeAfresh,
  US,
} from './backups.ts'
import { gitEnv, gitProgram, isWhereItShouldBe, UNGUARDED_GIT, unguardedGit } from './guard.ts'
import { needGit } from './install.ts'
import { kindOf, ownFolders, realOrNull, wholePath, withRealPaths } from './locate.ts'
import {
  insteadOf,
  isOwnFolder,
  linkOwn,
  makeOwnFolder,
  readItself,
  readOwn,
  removeTree,
  renameOver,
  wayIsClear,
  writeOwn,
} from './own-files.ts'
import { isInside, isWindows, realPath, sameIn, samePath, serverEnv, whatGitSaid } from './platform.ts'
import { execFile, spawn } from './processes.ts'
import type { Store } from './store.ts'
import { vecdoChanges } from './turn-git.ts'
import { type Holder, holdersOf } from './windows-helper.ts'

const exec = promisify(execFile)

const SLUG_LENGTH = 24
const MAX_PATCH = 400_000
/** Bytes of a file that `read` gives at most. */
const MAX_READ = 400_000
/** How much git may print for the engine, like the list of all files of a large repository. */
const GIT_OUTPUT = 512 * 1024 * 1024
/** The largest picture of a task that is shown, like a render or a screenshot. */
const MAX_PICTURE = 20 * 1024 * 1024
/** Where git looks for a zero byte to tell that a file is not text. */
const TEXT_CHECK = 8_000
/** The branch in Vecdo's history of a folder without git that has the folder as it was each time. */
const FOLDER = 'vecdo/folder'
/** The folder of This computer in Vecdo's data. */
const COMPUTER = 'computer'
/** Where the one branch of each automation that changes code is, like `vecdo/auto/dependency-check`. */
export const AUTOMATION_BRANCHES = 'vecdo/auto/'
/** The folder in Vecdo's data where automations without code worked, before they went to This computer. */
const EVERYDAY = 'everyday'
/** Left out of the history of a folder without git, like the packages of a project, which a task installs itself. */
const LEFT_OUT = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.next/', '.turbo/', '.cache/', '.pnpm-store/']
/** Folders that builds and tools make, which a reviewer may write when git ignores them. */
export const BUILT = [
  'node_modules',
  '.turbo',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  '.expo',
  '.cache',
  'dist',
  'build',
]
/**
 * What git ignores in a folder besides `BUILT` and nobody misses: tools make it again, or it is Vecdo's own, like the
 * notes in .context, which it writes from its database.
 */
const MADE_AGAIN = new Set([
  ...BUILT,
  ...LEFT_OUT.map((folder) => folder.replace(/\/$/, '')),
  ...[
    '.context',
    '.DS_Store',
    'Thumbs.db',
    'next-env.d.ts',
    'expo-env.d.ts',
    '.react-router',
    '.vite',
    '.parcel-cache',
  ],
  ...['coverage', 'test-results', 'playwright-report', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.eslintcache'],
])
/** Whether a file or folder of this name is one that tools make again, see `MADE_AGAIN`. */
export const isMadeAgain = (name: string): boolean => MADE_AGAIN.has(name) || name.endsWith('.tsbuildinfo')
/** The folders of a task: its own, and those of the other repositories that it changes. */
const taskFoldersOf = ({ path, repositories }: Workspace): string[] => [
  path,
  ...repositories.map((other) => other.path),
]
/** A file that a task has like the folder of its project is compared up to this size. A larger one counts as its own. */
const COMPARED_BYTES = 1024 * 1024
/** The temporary files that pnpm makes and removes in the folder it runs in, a few folders deep. */
const PNPM_TEMPORARY = ['_tmp_*', '*/_tmp_*', '*/*/_tmp_*', '*/*/*/_tmp_*']
/** How often the branch that tasks merge into is fetched, at most, so that the changes of a task leave out what is merged. */
const FETCH_EVERY_MS = 2 * 60_000
/** How long a new task waits for the server for the newest commit of its branch, before it starts from what is here. */
const START_FETCH_MS = 10_000
/** A background prefetch of a branch stays fresh this long for the next `workspace.create` before it is consumed. */
const PREFETCH_FRESH_MS = 15_000
/** Minimum gap between repeated explicit prefetches of the same branch (e.g. mount + immediate window focus). */
const PREFETCH_COOLDOWN_MS = 1_500
/** How long a fetch of all branches may take, like the first one of a large repository over a slow connection. */
const SYNC_FETCH_MS = 60_000
/** Opening the menu of branches this soon after a fetch of all branches that worked asks the server nothing. */
const FETCHED_FRESH_MS = 30_000
/** How many git commands compare branches at once. */
const COMPARING = 8
/** What git says when it needs a sign-in, which it may not ask for here. */
const NEEDS_LOGIN =
  /could not read (username|password)|authentication failed|permission denied|terminal prompts disabled|host key verification failed|repository not found|access denied|returned error: 40[13]/i
/** What git says when it cannot reach the server. */
const UNREACHABLE =
  /could not resolve host|failed to connect|connection (timed out|refused|reset|closed)|network is unreachable|operation timed out|no route to host|unable to access/i
/** What git says when another git of the same repository holds a lock for a moment, like the fetch of a new task. */
const LOCKED = /cannot lock ref|unable to create .*\.lock|unable to update local ref/i
/** The addresses of repositories: https, ssh, git, file, and the short form of ssh like git@github.com:me/shop.git. */
const CLONE_URL = /^(?:(?:https?|ssh|git|file):\/\/\S+|[\w.-]+@[\w.-]+:[^\s-]\S*)$/
/** A large repository over a slow connection. */
const CLONE_TIMEOUT_MS = 30 * 60_000
/** What `git diff-tree` says for a file that is not there. */
const NONE = /^0+$/

const refused = (why: string): BranchSwitch => ({ canSwitch: false, consequences: [why] })
/** What the backups keep of a task when it is archived. */
const ARCHIVED = 'archived'

/** A folder of a task, for the checks and the review: its own, or its folder of another repository of the project. */
export interface TaskFolder {
  /** `null` for the task's own folder. */
  repository: string | null
  /** The name of the project, or of the other repository. */
  name: string
  path: string
  /** The task's branch there. */
  branch: string
}

/** The files of each folder of a task as git trees: its own under `null`, the others under their repositories. */
export type Trees = Map<string | null, string>

/** Where the folder of a task comes from: the project, or another repository of it. */
type Origin = Pick<Project, 'id' | 'name' | 'path' | 'git' | 'branch'>

/** A local branch as git lists it, before it is compared with origin. */
interface Local
  extends Pick<ProjectBranch, 'name' | 'current' | 'updatedAt' | 'checkedOutIn' | 'workspaceId' | 'merged'> {
  /** Its copy on origin, like "refs/remotes/origin/main": the branch it tracks there, else the one of the same name. */
  remote: string | null
}

/** What the last fetch of all branches of a repository found. */
type Fetched = Pick<BranchSync, 'at' | 'problem' | 'said'>

/** A folder of a task, with what the engine needs to work with it. */
interface Part extends TaskFolder {
  workspace: Workspace
  base: string | null
  /** What waits for the work before it, because git locks the repository. */
  queue: string
}

/** A folder of Vecdo's own that goes with a task or a project. */
interface Going {
  path: string
  /** What the user knows it as, for when a program holds it: like `the folder of its task "Login page"`. */
  label: string
  /** The queue of its repository, which waits while it moves. */
  queue: string
}

/** A folder that `setAside` moved out of the way, from where it was to where it is now, to be removed. */
interface Aside {
  from: string
  to: string
}

/** How the name of a folder that is set aside to be removed begins, next to where it was. */
const LEAVING = '.leaving-'
/** What Windows says of a folder that a program holds: one that works in it, or has a file of it open. */
const HELD = ['EPERM', 'EACCES', 'EBUSY']

/**
 * Moves a folder out of the way, next to where it is, under a new name, which takes no time and changes nothing in it:
 * a link in its place as a link. Windows moves no folder that a program holds, so then nothing of it has gone. There it
 * tries again for about five seconds first, as something can hold it for a moment, like a virus scanner a new file or a
 * program of the task that is ending. Elsewhere only the rights of a folder keep it, which do not change by waiting.
 * `null` for a folder that is not there.
 */
async function setAside(folder: string): Promise<Aside | null> {
  const to = join(dirname(folder), `${LEAVING}${randomUUID()}`)
  for (let tries = 1; ; tries++) {
    try {
      renameSync(folder, to)
      return { from: folder, to }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (code === 'ENOENT') return null
      if (!HELD.includes(code) || tries === 10 || !isWindows) throw error
      await sleep(100 * tries)
    }
  }
}

/**
 * Removes the folders that `setAside` moved away. One that cannot go now stays where it is, which no task names any
 * more, until `removeLeftovers` removes it.
 */
async function removeAside(aside: Aside[]): Promise<void> {
  for (const { to } of aside) {
    await removeTree(to).catch((error) =>
      console.error(`Could not remove ${to}, Vecdo tries again when it starts`, error),
    )
  }
}

/**
 * Why a folder cannot go, in the words of the user: which programs hold it, with their process ids, as the Task Manager
 * shows them, and where the folder is, so that they can close them. Vecdo ends none of them.
 */
function heldMessage(
  refused: { what: string; nothing: string },
  folder: Going,
  error: Error,
  holders: Holder[],
): string {
  const where = `${folder.label}, ${folder.path}`
  if (!isWindows) return `${refused.what}: Vecdo may not move ${where} (${error.message}). ${refused.nothing}`
  if (holders.length === 0) {
    return `${refused.what}: another program uses ${where}, like a terminal or an editor that is open in it, or a virus scanner that checks it. Close it and try again. ${refused.nothing}`
  }
  const names = holders.slice(0, 5).map(({ name, pid }) => `${name || 'a program'} (process ${pid})`)
  if (holders.length > 5) names.push(`${holders.length - 5} more`)
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const them = holders.length === 1 ? 'it' : 'them'
  return `${refused.what}: ${list} ${holders.length === 1 ? 'uses' : 'use'} ${where}. Close ${them}, or end ${them} in the Task Manager, then try again. ${refused.nothing}`
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  try {
    // A merge of another branch lists and changes many files: the 1 MB that Node allows at first is far too little.
    return (
      await exec(gitProgram(), [...unguardedGit(cwd), ...args], { maxBuffer: GIT_OUTPUT, env: gitEnv() })
    ).stdout.trim()
  } catch (error) {
    throw new RequestError('invalid', (error as { stderr?: string }).stderr?.trim() || String(error))
  }
}

/**
 * `git status --porcelain` of a folder, without the lock that git takes to write down what it found while it looked: the
 * agent's or the user's own git may need the index at that moment, and would stop with "index.lock: File exists", and an
 * engine that is killed while it looks would leave the lock there.
 */
function statusOf(folder: string, ...args: string[]): Promise<string> {
  return git(folder, '--no-optional-locks', 'status', '--porcelain', ...args)
}

/**
 * Projects and the worktrees made from them. A folder without git gets a git folder of its own in Vecdo's data, which
 * keeps the folder as it was each time a task started, so that its tasks work in worktrees like those of a repository.
 */
export class Workspaces {
  /** When the branch of each project was last fetched. */
  readonly #fetchedAt = new Map<string, number>()
  /** What the last fetch of all branches found, by the git folder of the repository, for the menu of branches. */
  readonly #fetched = new Map<string, Fetched>()
  /** The fetch of all branches that runs now, by the git folder of the repository, which another request joins. */
  readonly #fetching = new Map<string, Promise<void>>()
  /** In-flight single-branch fetches (`git fetch origin <branch>`), keyed by `<gitDir>\0<branch>`. */
  readonly #fetchingBranch = new Map<string, Promise<boolean>>()
  /** When `prefetchBranch` last fetched `<gitDir>\0<branch>` successfully; consumed by `workspace.create`. */
  readonly #prefetchedAt = new Map<string, number>()
  /** When `workspace.create` last consumed a prefetch for `<gitDir>\0<branch>`, preventing stale re-marking. */
  readonly #prefetchedConsumed = new Map<string, number>()
  /** Monotonic counter ordering `prefetchBranch` starts against `#fetchNewest` consumptions without wall-clock races. */
  #prefetchTick = 0
  readonly #store: Store
  readonly #root: string
  readonly #backups: Backups
  /** Where the histories of folders without git are, and Vecdo's own data, which is no project. */
  readonly #folders: string
  readonly #dataDir: string
  /** The folders of this computer whose files links may show besides those of the tasks, see `locate`. */
  readonly #ownFolders: string[]
  readonly #queue = new Map<string, Promise<unknown>>()
  /** What of Vecdo's own ends before the folders of a task go, like its shells. */
  #leaving: (workspace: Workspace) => Promise<void> = async () => {}
  /** What only the chats of a deleted task had, which goes once its folders have gone. */
  #deleted: (workspace: Workspace) => void = () => {}
  /** Waits until this computer has a git, which Vecdo may have to get first, and fails with why there is none. */
  #haveGit: () => Promise<void> = async () => needGit()

  /**
   * What ends before the folders of a task go, and what goes with a deleted task besides its folders, once those have
   * gone: a task whose folder cannot go stays as it was.
   */
  useLeaving(leaving: (workspace: Workspace) => Promise<void>, deleted: (workspace: Workspace) => void): void {
    this.#leaving = leaving
    this.#deleted = deleted
  }

  /** How this computer gets a git when it has none. */
  useGit(haveGit: () => Promise<void>): void {
    this.#haveGit = haveGit
  }

  constructor(
    store: Store,
    backups: Backups,
    root: string,
    folders: string,
    dataDir: string,
    { ownFolders: own }: { ownFolders?: string[] | undefined } = {},
  ) {
    this.#store = store
    this.#backups = backups
    this.#root = root
    this.#folders = folders
    this.#dataDir = dataDir
    this.#ownFolders = own ?? ownFolders()
  }

  async addProject({ id, path, create = false }: Params<'project.add'>): Promise<Project> {
    if (create) await mkdir(path, { recursive: true })
    if (!existsSync(path) || !lstatSync(realPath(path)).isDirectory())
      throw new RequestError('not_found', `No folder ${path}`)
    // On a computer without git, its tasks will need one, so it comes from now on. Only inside a repository the folder
    // waits for it: its top, which is the project then, is known to git alone.
    const coming = this.#haveGit()
    if (isInRepository(realPath(path))) await coming.catch(() => {})
    else coming.catch(() => {})
    const top = await git(path, 'rev-parse', '--show-toplevel').catch(() => null)
    if (top === null) {
      const project = this.#addFolder(id, realPath(path))
      // A repository that was added before git was there shows as one as soon as it is.
      void coming.then(() => this.#noticeGit(project)).catch(() => {})
      return project
    }
    const real = realPath(top)
    // A branch cannot start from a repository without commits: until its first commit, its tasks work in copies, like
    // those of a folder without git, and then it is a repository by itself (`#noticeGit`).
    if (!(await hasCommit(real))) return this.#addFolder(id, real)
    const branch = await currentBranch(real)
    const project = this.#store.addProject({ id, name: basename(real), path: real, git: true, branch })
    // It may have been added before, on another branch.
    return project.git ? this.#store.setProjectBranch(project.id, branch) : this.#noticeGit(project)
  }

  /**
   * Clones a repository into a new folder and adds it. Git asks nobody for a password here: a repository that needs a
   * login works when git has one already, like in the keychain or with an SSH key. Only when the user asked for it in the
   * app (`userAsked`), and git has a window of its own for that, like on Windows, they sign in there.
   */
  async cloneProject(
    { id, url, path, repositoryOf }: Params<'project.clone'>,
    { userAsked = false } = {},
  ): Promise<Project> {
    const owner = repositoryOf ? this.#store.getProject(repositoryOf) : null
    if (owner && sameIn(owner.repositories, path)) return owner // the same request again
    const known = this.#store.listProjects().find((project) => project.id === id)
    if (known) return known
    if (!CLONE_URL.test(url)) throw new RequestError('invalid', `This is not the address of a repository: ${url}`)
    if (!isAbsolute(path)) throw new RequestError('invalid', `Choose a whole path for the new folder: ${path}`)
    if (!existsSync(dirname(path))) throw new RequestError('not_found', `No folder ${dirname(path)}`)
    const taken = () => new RequestError('invalid', `${path} is there already. Choose another name.`)
    if (existsSync(path)) throw taken()
    await this.#haveGit()
    // Looked at again, as git may have come for minutes: what is there now is not what a broken clone left.
    if (existsSync(path)) throw taken()
    try {
      await exec(gitProgram(), [...UNGUARDED_GIT, 'clone', '--quiet', '--', url, path], {
        env: { ...process.env, ...serverEnv({ userAsked }) },
        timeout: CLONE_TIMEOUT_MS,
      })
    } catch (error) {
      rmSync(path, { recursive: true, force: true }) // what a broken clone left
      const said = whatGitSaid((error as { stderr?: string }).stderr ?? '') || String(error)
      throw new RequestError('invalid', `The repository could not be cloned: ${said}`)
    }
    if (owner) return this.setRepositories(owner.id, [...owner.repositories, path])
    return this.addProject({ id, path })
  }

  /**
   * The other repositories of the same product as a project, like the backend of an app, so that agents in its tasks can
   * read them. Each a folder that exists, and none the project's own folder or inside it.
   */
  setRepositories(projectId: string, paths: string[]): Project {
    const project = this.#store.getProject(projectId)
    const own = resolve(project.path)
    const chosen: string[] = []
    for (const [given, path] of paths.map((given) => [given, resolve(given)] as const)) {
      if (!isAbsolute(given)) throw new RequestError('invalid', `Give the whole path of ${given}`)
      if (!statSync(path, { throwIfNoEntry: false })?.isDirectory())
        throw new RequestError('not_found', `There is no folder ${given}`)
      if (isInside(own, path)) throw new RequestError('invalid', `${given} is part of ${project.name} already`)
      // As the project has it, because its tasks know their repositories by that path.
      if (!sameIn(chosen, path)) chosen.push(sameIn(project.repositories, path) ?? path)
    }
    return this.#store.setRepositories(projectId, chosen)
  }

  /** The projects, each with the branch its folder is on now. */
  async listProjects(): Promise<Project[]> {
    for (const project of this.#store.listProjects()) {
      if (project.git) this.#store.setProjectBranch(project.id, await currentBranch(project.path))
      else await this.#noticeGit(project)
    }
    return this.#store.listProjects()
  }

  /**
   * A folder without git that has a repository with a commit now, made by the user or an agent, is a repository from now
   * on, so that new tasks get branches. Nothing is written into it, and its tasks of before stay copies.
   */
  async #noticeGit(project: Project): Promise<Project> {
    if (project.git || project.computer || !existsSync(join(project.path, '.git'))) return project
    const top = await git(project.path, 'rev-parse', '--show-toplevel').catch(() => null)
    if (top === null || real(top) !== project.path || !(await hasCommit(project.path))) return project
    return this.#store.connectGit(project.id, await currentBranch(project.path))
  }

  /**
   * The local branches of a repository with the folders that have them, newest first, each compared with its copy on
   * origin as far as the last fetch knows.
   */
  async branches(projectId: string): Promise<ProjectBranch[]> {
    const project = this.#store.getProject(projectId)
    if (!project.git) return []
    const [local, remotes] = await Promise.all([this.#local(project), remotesOf(project.path)])
    // Without what origin has, nothing can be said about it, also not before the first fetch.
    if (remotes.size === 0) {
      return local.map(({ remote, ...shown }) => ({ ...shown, remote: null, behind: 0, ahead: 0, catchUp: null }))
    }
    return eachLimited(local, COMPARING, (branch) => this.#compared(project, branch))
  }

  /**
   * The local branches as git lists them, newest first, each with its copy on origin and whether it is merged. Asks no
   * server. `squashed`: also looks whether main has all that a branch deleted on origin changes, which takes a merge of
   * each, see `contentIn`.
   */
  async #local(project: Project, squashed = true): Promise<Local[]> {
    const format = [
      ...['%(refname:short)', '%(committerdate:unix)', '%(worktreepath)', '%(HEAD)'],
      ...['%(upstream)', '%(upstream:track,nobracket)'],
    ].join('%00')
    const [listed, into, remotes] = await Promise.all([
      git(project.path, 'for-each-ref', `--format=${format}`, 'refs/heads/'),
      mainOf(project.path),
      remotesOf(project.path),
    ])
    // Which are merged into the main branch, origin's when there is one, so that the menus can fold them away. Their
    // copies on origin too: one that has gone on there has work that main does not have yet.
    const mergedOf = async (refs: string) =>
      new Set(
        into
          ? (await git(project.path, 'for-each-ref', '--format=%(refname)', `--merged=${into.ref}`, refs))
              .split('\n')
              .filter(Boolean)
          : [],
      )
    const [merged, mergedThere] = await Promise.all([mergedOf('refs/heads/'), mergedOf('refs/remotes/origin/')])
    // Also the folders that tasks of other projects have of it, when it is another repository of those.
    const tasks = new Map(
      this.#store
        .listWorkspaces()
        .flatMap(({ id, path, repositories }) =>
          [path, ...repositories.map((other) => other.path)].map((p) => [p, id]),
        ),
    )
    const gone = new Set<string>()
    const branches = listed
      .split('\n')
      .filter(Boolean)
      .map((line): Local => {
        const [name = '', at = '0', folder = '', head = '', upstream = '', track = ''] = line.split('\0')
        const checkedOutIn = folder ? real(folder) : null
        const workspaceId = checkedOutIn ? (tasks.get(checkedOutIn) ?? null) : null
        const current = head === '*'
        if (track === 'gone') gone.add(name)
        // Its copy on origin: the branch it tracks there, else the one of the same name.
        const same = `refs/remotes/origin/${name}`
        const tracked = upstream.startsWith('refs/remotes/origin/') && remotes.has(upstream) ? upstream : null
        const remote = tracked ?? (remotes.has(same) ? same : null)
        const isMerged =
          name !== into?.name && merged.has(`refs/heads/${name}`) && (remote === null || mergedThere.has(remote))
        const updatedAt = Number(at) * 1000
        return { name, current, updatedAt, checkedOutIn, workspaceId, merged: isMerged, remote }
      })
    // A branch that was deleted on origin, like after its pull request was merged, is merged too when main has all that
    // it changes, also when the merge squashed its commits into one, which main then has instead of them.
    if (into && squashed) {
      const deleted = branches.filter(({ name, merged }) => gone.has(name) && !merged && name !== into.name)
      await eachLimited(deleted, COMPARING, async (branch) => {
        branch.merged = await contentIn(project.path, `refs/heads/${branch.name}`, into.ref)
      })
    }
    this.#store.setProjectBranch(project.id, branches.find((branch) => branch.current)?.name ?? null)
    return branches.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name))
  }

  /**
   * A branch compared with its copy on origin. What it has not pushed counts against all of origin, so that a branch
   * pushed under another name is not "not pushed".
   */
  async #compared(project: Project, branch: Local): Promise<ProjectBranch> {
    const { remote, ...shown } = branch
    // A merged branch that Clean up deletes has nothing to sync: all its work, also on origin, is in main.
    if (branch.merged && (!remote || cleanable(branch))) {
      return { ...shown, remote: null, behind: 0, ahead: 0, catchUp: null }
    }
    const ref = `refs/heads/${branch.name}`
    let own = 0
    let behind = 0
    if (remote) {
      const counts = await git(project.path, 'rev-list', '--left-right', '--count', `${ref}...${remote}`, '--')
      ;[own = 0, behind = 0] = counts.split(/\s+/).map(Number)
    }
    const ahead =
      remote && own === 0
        ? 0
        : Number(await git(project.path, 'rev-list', '--count', ref, '--not', '--remotes=origin', '--'))
    const catchUp = behind === 0 ? null : own > 0 ? 'apart' : await this.#hindrance(project, branch)
    return { ...shown, remote: remote?.slice('refs/remotes/'.length) ?? null, behind, ahead, catchUp }
  }

  /**
   * What keeps Sync from bringing forward a branch that is only behind, `ready` when nothing does: a folder that is not
   * Vecdo's, a task that works or waits, or changes that are not committed. Files that git does not know stay where
   * they are: git refuses a fast-forward that would overwrite one.
   */
  async #hindrance(
    project: Project,
    { checkedOutIn, workspaceId }: Pick<ProjectBranch, 'checkedOutIn' | 'workspaceId'>,
  ): Promise<NonNullable<ProjectBranch['catchUp']>> {
    if (!checkedOutIn) return 'ready'
    const ours = checkedOutIn === real(project.path) || workspaceId !== null
    if (!ours || !existsSync(checkedOutIn)) return 'elsewhere'
    if (workspaceId && this.#works(workspaceId)) return 'working'
    const changed = await statusOf(checkedOutIn, '--untracked-files=no').catch(() => '?')
    return changed ? 'changed' : 'ready'
  }

  /** Whether an agent works in a task now, or waits for an answer. */
  #works(workspaceId: string): boolean {
    return this.#store.listChats(workspaceId).some(({ status }) => status === 'running' || status === 'waiting')
  }

  /** The branches with what Vecdo knows about the server. Asks no server. */
  async listBranches(projectId: string): Promise<BranchList> {
    const project = this.#store.getProject(projectId)
    const [branches, sync, main] = await Promise.all([
      this.branches(projectId),
      this.#syncOf(project),
      project.git ? mainOf(project.path) : null,
    ])
    return { branches, main: main?.name ?? null, sync }
  }

  /**
   * Warms the newest commit of `from` (or the project's current branch) from `origin` in the background before the user
   * presses Send in New conversation. Returns immediately; concurrent fetches for the same branch coalesce.
   */
  prefetchBranch(projectId: string, from: string | null = null): Record<string, never> {
    const project = this.#store.listProjects().find(({ id }) => id === projectId)
    if (!project?.git) return {}
    void (async () => {
      const name = from ?? (await currentBranch(project.path))
      if (!name || name.startsWith('-')) return
      if (from) await localBranch(project, from)
      const repository = gitFolderOf(project.path)
      const key = `${repository}\0${name}`
      if (this.#fetchingBranch.has(key)) return
      if (Date.now() - (this.#prefetchedAt.get(key) ?? 0) < PREFETCH_COOLDOWN_MS) return
      const tick = ++this.#prefetchTick
      this.#prefetchedAt.delete(key)
      const ok = await this.#runBranchFetch(project, repository, name, key)
      if (ok && (this.#prefetchedConsumed.get(key) ?? 0) < tick) {
        this.#prefetchedAt.set(key, Date.now())
      }
    })().catch(() => {})
    return {}
  }

  /**
   * Fetches one branch from `origin`, joining an in-flight single-branch fetch or full `git fetch` on the same
   * repository so `workspace.create` never holds `#alone(project.id)` while talking to the remote.
   */
  #runBranchFetch(project: Project, repository: string, name: string, key: string): Promise<boolean> {
    const existing = this.#fetchingBranch.get(key)
    if (existing) return existing
    const run = async (): Promise<boolean> => {
      const all = this.#fetching.get(repository)
      if (all) {
        const waited = await waitUpTo(all, START_FETCH_MS)
        if (waited === 'timeout') return false
        if (this.#fetched.get(repository)?.problem === null) return true
      }
      const fetch = [...UNGUARDED_GIT, '-C', project.path, 'fetch', '--quiet', '--no-tags', 'origin', name]
      const env = { ...process.env, ...serverEnv(), LC_ALL: 'C' }
      const once = () => exec(gitProgram(), fetch, { env, timeout: START_FETCH_MS })
      try {
        await once().catch(async (error: { stderr?: string }) => {
          if (!LOCKED.test(error.stderr ?? '')) throw error
          await sleep(1_000)
          return once()
        })
        this.#fetchedAt.set(project.id, Date.now())
        return true
      } catch {
        return false
      }
    }
    const done = run().finally(() => this.#fetchingBranch.delete(key))
    this.#fetchingBranch.set(key, done)
    return done
  }

  /**
   * Gets what is new on origin, as the menu of branches does when it opens. Joins a fetch that runs, and asks nothing
   * just after one that worked. Changes no branch.
   */
  async fetchBranches(projectId: string): Promise<BranchList> {
    const project = this.#store.getProject(projectId)
    const sync = await this.#syncOf(project)
    if (sync.server !== null) {
      const fresh = sync.problem === null && sync.at !== null && Date.now() - sync.at < FETCHED_FRESH_MS
      if (sync.running || !fresh) await this.#fetchAll(project)
    }
    return this.listBranches(projectId)
  }

  /**
   * Gets what is new on origin like `fetchBranches`, for who only needs to know what was merged there, like cleaning up
   * finished tasks: without working out the list of branches, and waiting at most `ms`. A server that does not answer
   * holds nobody up, and its fetch goes on for whoever asks next. Whether it came in time.
   */
  async fetchOrigin(projectId: string, ms: number): Promise<boolean> {
    const project = this.#store.getProject(projectId)
    const sync = await this.#syncOf(project)
    if (sync.server === null) return true
    const fresh = sync.problem === null && sync.at !== null && Date.now() - sync.at < FETCHED_FRESH_MS
    if (!sync.running && fresh) return true
    return (await waitUpTo(this.#fetchAll(project), ms)) === 'done'
  }

  /**
   * Sync, when the user asks: what is new on origin, then each branch that is only behind its copy there brought
   * forward, fast-forward only, as the owner decided on 2026-12-09. One that is not in a folder moves only while it is
   * where it was found. One in the folder of the project or of a task that does not work moves with its files, when
   * nothing there is changed without a commit. Even when the server cannot be reached: what the last fetch brought.
   */
  async syncBranches(projectId: string): Promise<BranchSyncResult> {
    const project = this.#store.getProject(projectId)
    if (!project.git) return { ...(await this.listBranches(projectId)), updated: [], failed: [] }
    if ((await this.#syncOf(project)).server !== null) await this.#fetchAll(project)
    const { updated, failed } = await this.#alone(project.id, () => this.#forward(project))
    return { ...(await this.listBranches(projectId)), updated, failed }
  }

  async #forward(project: Project): Promise<Pick<BranchSyncResult, 'updated' | 'failed'>> {
    const updated: BranchSyncResult['updated'] = []
    const failed: BranchSyncResult['failed'] = []
    for (const branch of await this.branches(project.id)) {
      if (branch.catchUp !== 'ready' || !branch.remote) continue
      const ref = `refs/heads/${branch.name}`
      try {
        const old = await git(project.path, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)
        const target = await git(
          project.path,
          'rev-parse',
          '--verify',
          '--quiet',
          `refs/remotes/${branch.remote}^{commit}`,
        )
        if (old === target || !(await isAncestor(project.path, old, target))) continue
        const commits = Number(await git(project.path, 'rev-list', '--count', `${old}..${target}`))
        const folder = branch.checkedOutIn
        if (folder) {
          // Looked at again just before: the folder still has the branch, and still nothing that is not committed.
          if ((await currentBranch(folder)) !== branch.name) continue
          if ((await this.#hindrance(project, branch)) !== 'ready') continue
          await git(folder, 'merge', '--ff-only', '--quiet', target)
        } else {
          await vecdoChanges(project.path, ref)
          await git(project.path, 'update-ref', '-m', `sync: fast-forward to ${branch.remote}`, ref, target, old)
        }
        updated.push({ name: branch.name, commits })
      } catch (error) {
        failed.push({ name: branch.name, said: fetchProblem(error).said ?? '' })
      }
    }
    return { updated, failed }
  }

  /** The server of origin, and what the last fetch of all branches found there. */
  async #syncOf(project: Project): Promise<BranchSync> {
    const address = project.git ? await git(project.path, 'remote', 'get-url', 'origin').catch(() => '') : ''
    if (!address) return { server: null, at: null, running: false, problem: null, said: null }
    const repository = gitFolderOf(project.path)
    const fetched = this.#fetched.get(repository)
    return {
      server: serverOf(address),
      at: fetched?.at ?? null,
      running: this.#fetching.has(repository),
      problem: fetched?.problem ?? null,
      said: fetched?.said ?? null,
    }
  }

  /**
   * Fetches all branches of origin, `git fetch --prune`, one fetch of a repository at a time: another request joins the
   * one that runs. Never asks for a password or a host key, and keeps what went wrong for the menu, which says it.
   */
  #fetchAll(project: Project): Promise<void> {
    // Known at once, so that requests that come together find the fetch of the first.
    const repository = gitFolderOf(project.path)
    const running = this.#fetching.get(repository)
    if (running) return running
    const fetch = async () => {
      const args = [...UNGUARDED_GIT, '-C', project.path, 'fetch', '--quiet', '--prune', '--no-tags', 'origin']
      // In English, so that what went wrong can be told apart.
      const env = { ...process.env, ...serverEnv(), LC_ALL: 'C' }
      const once = () => exec(gitProgram(), args, { env, timeout: SYNC_FETCH_MS })
      const before = this.#fetched.get(repository)?.at ?? null
      try {
        await once().catch(async (error: { stderr?: string }) => {
          if (!LOCKED.test(error.stderr ?? '')) throw error
          await sleep(1_000)
          return once()
        })
        const at = Date.now()
        this.#fetched.set(repository, { at, problem: null, said: null })
        this.#fetchedAt.set(project.id, at)
      } catch (error) {
        this.#fetched.set(repository, { at: before, ...fetchProblem(error) })
      }
    }
    const done = fetch().finally(() => this.#fetching.delete(repository))
    this.#fetching.set(repository, done)
    return done
  }

  /**
   * What switching the folder of a project or of a task to another branch does, worked out before it is done: what is
   * not committed, a branch that another folder has, and what happens to the tasks.
   */
  async switchPreview({ projectId, workspaceId, branch }: Params<'branch.preview'>): Promise<BranchSwitch> {
    const workspace = workspaceId ? this.#store.getWorkspace(workspaceId) : null
    const project = this.#store.getProject(workspace?.projectId ?? projectId ?? '')
    if (!project.git) return refused(`${project.name} has no git, so it has no branches.`)
    if (workspace?.copy) return refused('This task works in a copy of a folder without git, which has no branches.')
    const folder = workspace?.path ?? project.path
    const current = await git(folder, 'branch', '--show-current').catch(() => '')
    if (current === branch) return refused(`It is on ${branch} already.`)
    if (workspace && this.#works(workspace.id)) return refused('The task works now. Stop it first.')
    const target = (await this.#local(project, false)).find(({ name }) => name === branch)
    if (target?.checkedOutIn && target.checkedOutIn !== real(folder)) {
      const task = target.workspaceId ? this.#store.findWorkspace(target.workspaceId) : undefined
      return refused(
        `${branch} is checked out in ${task ? `the task "${task.name}"` : target.checkedOutIn}. Git lets only one folder have a branch.`,
      )
    }
    const remote = await git(project.path, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`).catch(
      () => '',
    )
    if (!target && !remote) return refused(`There is no branch ${branch}.`)
    const lines: string[] = []
    if (!target) lines.push(`There is no ${branch} here yet. It is made from origin/${branch}.`)
    else if (remote) {
      const behind = Number(
        await git(project.path, 'rev-list', '--count', `${branch}..origin/${branch}`).catch(() => 0),
      )
      if (behind > 0) {
        lines.push(
          `${branch} is ${behind} ${behind === 1 ? 'commit' : 'commits'} behind origin/${branch}, as far as the last fetch knows.`,
        )
      }
    }
    const changed = (await statusOf(folder).catch(() => '')).split('\n').filter(Boolean).length
    lines.push(
      changed === 0
        ? 'Nothing is changed without a commit, so nothing is lost.'
        : `${changed} changed ${changed === 1 ? 'file is' : 'files are'} not committed. They come along to ${branch}; when ${branch} changes the same files, git refuses and nothing changes.`,
    )
    lines.push(
      workspace
        ? `Its branch ${current || workspace.branch} stays, with its commits. From the next message on, the agent works on ${branch}.`
        : `Tasks keep working in their own folders and are not touched. New tasks start from ${branch}, unless another branch is chosen.`,
    )
    return { canSwitch: true, consequences: lines }
  }

  /** Switches the folder of a project or of a task to another branch, when the preview allows it. */
  async switchBranch(params: Params<'branch.switch'>): Promise<BranchSwitch> {
    const workspace = params.workspaceId ? this.#store.getWorkspace(params.workspaceId) : null
    const project = this.#store.getProject(workspace?.projectId ?? params.projectId ?? '')
    return this.#alone(project.id, async () => {
      const preview = await this.switchPreview(params)
      if (!preview.canSwitch) throw new RequestError('invalid', preview.consequences.join(' '))
      await git(workspace?.path ?? project.path, 'switch', params.branch)
      if (workspace) this.#store.switchWorkspace(workspace.id, params.branch)
      else this.#store.setProjectBranch(project.id, params.branch)
      return preview
    })
  }

  /**
   * This computer, as the owner asked on 2026-12-10: the place for chats about no folder, about anything and about this
   * computer itself. Made the first time with this id, in a folder of Vecdo's own without git, so that its chats work in
   * copies of it like those of any folder without git, and nothing in Vecdo that expects a folder has to change.
   */
  async computer(id: string): Promise<Project> {
    return this.#alone(COMPUTER, async () => {
      const known = this.#store.listProjects().find((project) => project.computer)
      if (known) return known
      const everyday = this.#everyday()
      if (everyday) return this.#store.becomeComputer(everyday.id)
      const folder = join(real(this.#dataDir), COMPUTER)
      await mkdir(folder, { recursive: true, mode: 0o700 })
      return this.#store.addProject({
        id,
        name: 'This computer',
        path: folder,
        git: false,
        branch: null,
        computer: true,
      })
    })
  }

  /** A folder without git. Nothing is written into it, it never gets git by itself. */
  #addFolder(id: string, folder: string): Project {
    const known = this.#store.listProjects().find((project) => project.path === folder)
    if (known) return known
    if (folder === real(homedir()) || dirname(folder) === folder)
      throw new RequestError('invalid', `Choose the folder of the work, not ${folder} as a whole`)
    // Its history would hold Vecdo's own data, which changes all the time.
    const data = real(this.#dataDir)
    if (isInside(data, folder)) throw new RequestError('invalid', `${folder} belongs to Vecdo itself`)
    if (isInside(folder, data)) throw new RequestError('invalid', `${folder} holds the data of Vecdo`)
    return this.#store.addProject({ id, name: basename(folder), path: folder, git: false, branch: null })
  }

  /**
   * A new task, which may change other repositories of the project too. They are checked before anything is made, and a
   * repeated request adds what the first one could not.
   */
  async create(params: Params<'workspace.create'>): Promise<Workspace> {
    if (!this.#store.findWorkspace(params.id)) await this.#canStart(this.#store.getProject(params.projectId))
    const project = await this.#noticeGit(this.#store.getProject(params.projectId))
    const others = [...new Set((params.repositories ?? []).map((path) => this.#another(project, path)))]
    await Promise.all(others.map((repository) => changeable(repository)))
    // Fetch outside `#alone(params.projectId)` so existing tasks in the same project never block on remote network I/O.
    if (!this.#store.findWorkspace(params.id) && project.git && !params.branch) {
      if (params.from) await localBranch(project, params.from)
      await this.#fetchNewest(project, params.from ?? null, { reusePrefetch: true })
    }
    let workspace = await this.#alone(params.projectId, () => this.#create(params))
    if (others.length > 0) {
      // Group by worktree parent folder slug so two repos with the same basename never pick the same `path` concurrently.
      const groups = new Map<string, string[]>()
      for (const repository of others) {
        const groupKey = slug(basename(repository), 'repository')
        const list = groups.get(groupKey)
        if (list) list.push(repository)
        else groups.set(groupKey, [repository])
      }
      await Promise.all(
        [...groups.values()].map(async (group) => {
          for (const repository of group) await this.#addRepository(workspace.id, repository)
        }),
      )
      workspace = this.#store.getWorkspace(workspace.id)
    }
    return workspace
  }

  /** What a new task needs before anything is made for it. Without it git would fail in words that help nobody. */
  async #canStart({ name, path }: Project): Promise<void> {
    if (!existsSync(path)) {
      throw new RequestError(
        'not_found',
        `The folder of ${name} is not there any more. Put it back where it was, or connect its disk, then try again.`,
      )
    }
    await this.#haveGit()
  }

  /** Lets a task change another repository of its project too: it gets a folder there, on a new branch of its own. */
  async addRepository(id: string, path: string): Promise<Workspace> {
    const workspace = this.#store.getWorkspace(id)
    const repository = this.#another(this.#store.getProject(workspace.projectId), path)
    if (workspace.repositories.some((other) => samePath(other.repository, repository))) return workspace
    await changeable(repository)
    return this.#addRepository(id, repository)
  }

  /** One of the other repositories of a project, as the project has it. */
  #another(project: Project, path: string): string {
    const repository = sameIn(project.repositories, path)
    if (!repository) {
      throw new RequestError(
        'invalid',
        `${path} is not one of the other repositories of ${project.name}. Add it on the page of the project first.`,
      )
    }
    return repository
  }

  #addRepository(id: string, repository: string): Promise<Workspace> {
    return this.#alone(this.#queueOf(repository), async () => {
      const workspace = this.#store.getWorkspace(id)
      if (workspace.repositories.some((other) => samePath(other.repository, repository))) return workspace
      // The same branch name as the task's own, when it is free there.
      const own = workspace.branch.startsWith('vecdo/') ? workspace.branch.slice('vecdo/'.length) : null
      const short = own ?? slug(workspace.name, 'task')
      const folder = join(this.#root, slug(basename(repository), 'repository'))
      await mkdir(folder, { recursive: true })
      const taken = new Set((await git(repository, 'branch', '--format=%(refname:short)')).split('\n'))
      for (let n = 1; ; n++) {
        const unique = n === 1 ? short : `${short}-${n}`
        const branch = `vecdo/${unique}`
        const path = join(realPath(folder), unique)
        if (existsSync(path) || taken.has(branch)) continue
        await git(repository, 'worktree', 'add', '--quiet', '-b', branch, path, 'HEAD')
        const base = await git(path, 'rev-parse', 'HEAD')
        return this.#store.addTaskRepository(id, { repository, path, branch, base })
      }
    })
  }

  /**
   * Work that git locks, one at a time per repository: with the project of the repository, when it is one as well.
   */
  #queueOf(repository: string): string {
    const same = this.#store.listProjects().find((project) => real(project.path) === real(repository))
    return same?.id ?? keyOf(repository)
  }

  /** The folders of a task: its own first, then those of the other repositories it may change that are there. */
  folders(workspaceId: string): TaskFolder[] {
    return this.#parts(workspaceId).map(({ repository, name, path, branch }) => ({ repository, name, path, branch }))
  }

  /** A folder of a task: its own without `repository`, else its folder of that other repository. */
  #part(workspaceId: string, repository?: string | null): Part {
    const workspace = this.#store.getWorkspace(workspaceId)
    if (!repository) {
      const project = this.#store.getProject(workspace.projectId)
      const { path, branch, base } = workspace
      // Named after its repository, like the others, not after the project, which may be named after the product.
      const name = basename(project.path)
      return { repository: null, name, path, workspace, branch, base, queue: project.id }
    }
    const other = workspace.repositories.find((known) => samePath(known.repository, resolve(repository)))
    if (!other) throw new RequestError('not_found', `The task "${workspace.name}" does not change ${repository}`)
    return this.#partOf(workspace, other)
  }

  #partOf(workspace: Workspace, { repository, path, branch, base }: TaskRepository): Part {
    return { repository, name: basename(repository), path, workspace, branch, base, queue: this.#queueOf(repository) }
  }

  /** All folders of a task that are there, its own first. */
  #parts(workspaceId: string): Part[] {
    const workspace = this.#store.getWorkspace(workspaceId)
    const others = workspace.repositories.filter(({ path }) => existsSync(path))
    return [this.#part(workspaceId), ...others.map((other) => this.#partOf(workspace, other))]
  }

  /** Where a folder of the task comes from: the project, or the other repository with the branch it is on now. */
  async #originOf({ workspace, repository, name }: Part): Promise<Origin> {
    if (!repository) return this.#store.getProject(workspace.projectId)
    return { id: keyOf(repository), name, path: repository, git: true, branch: await currentBranch(repository) }
  }

  /** How the backups know a folder of a task. Those of its own folder are named as they were before. */
  #kept(part: Part): Kept {
    const { workspace, repository, path, branch } = part
    const backup = repository ? keyOf(repository) : workspace.projectId
    return {
      ...{ backup, source: gitCommonDir(path), path, branch },
      ...{ workspaceId: workspace.id, scratch: scratchOf(part), plain: isPlain(part) },
    }
  }

  /**
   * The repository of a task that `folder` is in, as the backups know it, for what a command takes away there
   * (`Backups.keep`). `null` when the folder is of none of them, or of a copy of a folder without git.
   */
  async keptOf(workspaceId: string, folder: string): Promise<KeptRepository | null> {
    const common = real(resolve(folder, await git(folder, 'rev-parse', '--git-common-dir')))
    for (const part of this.#parts(workspaceId)) {
      if (isPlain(part)) continue
      const { backup, source, plain, path, branch } = this.#kept(part)
      if (real(source) !== common) continue
      return { backup, source, plain, path, branch, main: (await mainOf(path))?.name ?? null }
    }
    return null
  }

  /**
   * The folders of a project on this computer whose files the backups keep when a command deletes them: its own, its
   * other repositories and those of its tasks. None for This computer, where files go to the Trash.
   */
  keptFolders(projectId: string): string[] {
    const project = this.#store.listProjects().find(({ id }) => id === projectId)
    if (!project || project.computer) return []
    const tasks = this.#store.listWorkspaces(projectId).flatMap(taskFoldersOf)
    return [project.path, ...project.repositories, ...tasks]
  }

  /** The folders of all tasks. */
  taskFolders(): string[] {
    return this.#store.listWorkspaces().flatMap(taskFoldersOf)
  }

  /** The commit a workspace is on. */
  head(workspaceId: string): Promise<string> {
    return git(this.#store.getWorkspace(workspaceId).path, 'rev-parse', 'HEAD')
  }

  /**
   * The commit of the task's own folder, and whether its files are exactly those of that commit: nothing changed, added or
   * deleted that is not committed, besides what git ignores. By the files themselves, whatever the index says of them.
   */
  async committed(workspaceId: string): Promise<{ head: string; clean: boolean }> {
    const part = this.#part(workspaceId)
    const head = await git(part.path, 'rev-parse', 'HEAD')
    const [files, committed] = await Promise.all([this.#afresh(part), git(part.path, 'rev-parse', 'HEAD^{tree}')])
    return { head, clean: files === committed }
  }

  /** `tree` of the task's own folder with every file read again, for where it has to be that of a commit. */
  async treeAfresh(workspaceId: string): Promise<string> {
    return this.#afresh(this.#part(workspaceId))
  }

  #afresh(part: Part): Promise<string> {
    return this.#alone(part.queue, () => treeAfresh(part.path, this.#indexOf(part)))
  }

  /** Where origin of the task's own folder is, like https://github.com/me/shop.git. `null` without one. */
  async origin(workspaceId: string): Promise<string | null> {
    const { path } = this.#part(workspaceId)
    return (await git(path, 'remote', 'get-url', 'origin').catch(() => '')) || null
  }

  /** Whether the history of the task's own folder has `commit`, like one that was pushed before newer ones. */
  async contains(workspaceId: string, commit: string): Promise<boolean> {
    return isAncestor(this.#part(workspaceId).path, commit, 'HEAD')
  }

  /**
   * Where the task's own folder parted from `base`, the main branch of its repository, as origin has it now: the commit,
   * and its files as a tree. A pull request of the task brings in what differs from it.
   */
  async mergeBase(workspaceId: string, base: string): Promise<{ commit: string; tree: string }> {
    const { path } = this.#part(workspaceId)
    const fetch = [...unguardedGit(path), 'fetch', '--quiet', '--no-tags', 'origin', base]
    await exec(gitProgram(), fetch, { env: { ...process.env, ...serverEnv() }, timeout: START_FETCH_MS }).catch(
      () => {},
    )
    const remote = `refs/remotes/origin/${base}`
    const known = await git(path, 'rev-parse', '--verify', '--quiet', `${remote}^{commit}`).catch(() => '')
    const commit = await git(path, 'merge-base', 'HEAD', known ? remote : `refs/heads/${base}`)
    return { commit, tree: await git(path, 'rev-parse', `${commit}^{tree}`) }
  }

  /** Keeps what the folders of a task look like before a turn. Returns the trees of their files. */
  async save(workspaceId: string, turnId: string): Promise<Trees> {
    const trees: Trees = new Map()
    for (const part of this.#parts(workspaceId)) {
      trees.set(part.repository, await this.#alone(part.queue, () => this.#backups.save(this.#kept(part), turnId)))
    }
    return trees
  }

  /**
   * The files of a folder of the task as a git tree, also those that are not committed. The same files give the same
   * tree. Without `repository` its own folder.
   */
  async tree(workspaceId: string, repository?: string | null): Promise<string> {
    return this.#treeOf(this.#part(workspaceId, repository))
  }

  /** Every file of the task's own folder as it is now, by its path in it, without what .gitignore leaves out. */
  async paths(workspaceId: string): Promise<string[]> {
    const part = this.#part(workspaceId)
    const tree = await this.#treeOf(part)
    const { stdout } = await exec(
      gitProgram(),
      [...unguardedGit(part.path), 'ls-tree', '-r', '-z', '--name-only', tree],
      {
        env: gitEnv(),
        maxBuffer: 256 * 1024 * 1024,
      },
    )
    return stdout.split('\0').filter(Boolean)
  }

  /**
   * The files of each folder of a task as they were kept before a turn (`save`), for what has changed since then.
   * `null` when those of its own folder are not there any more. A folder that the task got later is left out.
   */
  async saved(workspaceId: string, turnId: string): Promise<Trees | null> {
    const trees: Trees = new Map()
    for (const part of this.#parts(workspaceId)) {
      const tree = await this.#alone(part.queue, () => this.#backups.treeOf(this.#kept(part), turnId))
      if (tree) trees.set(part.repository, tree)
      else if (part.repository === null) return null
    }
    return trees
  }

  /** The trees of all folders of the task. */
  async trees(workspaceId: string): Promise<Trees> {
    const trees: Trees = new Map()
    for (const part of this.#parts(workspaceId)) trees.set(part.repository, await this.#treeOf(part))
    return trees
  }

  #treeOf(part: Part): Promise<string> {
    return this.#alone(part.queue, async () => {
      // A copy of a folder without git keeps new files, like a video the agent made, without compression.
      if (isPlain(part)) await keepPlain(gitCommonDir(part.path))
      return currentTree(part.path, this.#indexOf(part), isPlain(part))
    })
  }

  /** The index of `currentTree` for a folder of a task, which stays for a copy of a folder without git. */
  #indexOf(part: Pick<Part, 'workspace' | 'repository'>): string {
    return join(this.#root, `.${scratchOf(part)}.index`)
  }

  /**
   * Goes back to what the folders looked like before the turn. Their current state is kept as well. A repository that
   * the task got after the turn stays as it is.
   */
  async undo(workspaceId: string, turnId: string): Promise<void> {
    for (const part of this.#parts(workspaceId)) {
      await this.#alone(part.queue, async () => {
        const kept = this.#kept(part)
        if (part.repository && !(await this.#backups.has(kept, turnId))) return
        await this.#backups.save(kept, `undo-${turnId}`)
        await this.#backups.restore(kept, turnId)
      })
    }
  }

  /**
   * Puts what a task of a folder without git has changed into the folder, file by file. A file that the folder has
   * changed as well since the task started is only written when `keep` says so.
   */
  apply(id: string, keep: Record<string, 'folder' | 'task'> = {}): Promise<Applied> {
    const { workspace, project } = this.#copy(id)
    return this.#alone(project.id, async () => {
      const message = `Before ${workspace.name} was put into the folder`
      const { history, now, inFolder, marks, changes } = await this.#plan(project, workspace, message)
      const wanted = changes.map(({ path, before, sha, mode }) => ({ path, from: before, sha, mode }))
      const { take, conflicts, over } = await chosen(history, project.path, inFolder, wanted, keep)
      if (conflicts.length > 0) return { written: [], removed: [], conflicts }
      // What only the disk has of the folder is kept before it is written over, as the user said.
      const kept = await Promise.all(over.map((path) => unkeptAt(history, project.path, path, true)))
      const before = await commitWith(
        history,
        now,
        kept.filter((file) => file !== null),
      )
      const { done, ...told } = await this.#write(project, history, take, marks)
      await this.#keepApplied(project, history, workspace, before, done, told.failed !== undefined)
      return { ...told, conflicts: [] }
    })
  }

  /**
   * Keeps how the folder was before an apply and what that did, so that it can be taken out again: only what it wrote and
   * removed itself. What is new in the folder besides, like a file of the user that a changed .gitignore does not leave
   * out any more, or that they saved meanwhile, is theirs, and stays when the task is taken out.
   *
   * An apply that could not do all of it goes on with the next: that is kept beside it, and both are taken out as one.
   * When nothing was done, what was put in before can still be taken out.
   */
  async #keepApplied(
    project: Project,
    history: string,
    { id, name }: Workspace,
    before: string,
    done: Written[],
    failed: boolean,
  ): Promise<void> {
    const last = await this.#lastApply(history, id)
    const goesOn = last.unfinished && last.times.length > 0
    const refs = new Map<string, string | null>()
    if (done.length > 0) {
      await this.#snapshot(project, history, `${name} was put into the folder`)
      const [first, second] = appliedAt(id, goesOn ? last.times.length + 1 : 1)
      if (!goesOn) for (const ref of last.refs) refs.set(ref, null)
      refs.set(first, before)
      refs.set(second, await commitWith(history, before, done))
    }
    if (failed && done.length > 0) refs.set(unfinished(id), before)
    else if (!failed && goesOn) refs.set(unfinished(id), null)
    await setRefs(history, refs)
  }

  /**
   * What is kept of the last apply of a task: the folder before and after it, each time that it was tried until all of
   * it was in the folder, or none when there is nothing to take out.
   */
  async #lastApply(history: string, id: string) {
    const listed = await git(history, 'for-each-ref', '--format=%(refname) %(objectname)', applied(id))
    const kept = new Map(listed.split('\n').flatMap((line) => (line ? [line.split(' ') as [string, string]] : [])))
    const times: { before: string; after: string }[] = []
    for (;;) {
      const [before, after] = appliedAt(id, times.length + 1).map((ref) => kept.get(ref))
      if (!before || !after) break
      times.push({ before, after })
    }
    return { times, refs: [...kept.keys()], unfinished: kept.has(unfinished(id)) }
  }

  /**
   * Takes the last apply of a task out of the folder: the files it wrote or removed get back what they were before. A file
   * that was changed in the folder after it was put in is only written when `keep` says so.
   */
  unapply(id: string, keep: Record<string, 'folder' | 'before'> = {}): Promise<Applied> {
    const { workspace, project } = this.#copy(id)
    return this.#alone(project.id, async () => {
      const history = await this.#history(project)
      const last = await this.#lastApply(history, workspace.id)
      if (last.times.length === 0) {
        throw new RequestError('invalid', `Nothing of ${workspace.name} is in the folder to be taken out again`)
      }
      const changes = await changesOf(history, last.times)
      const marks = marksOf(project.path, changes)
      const now = await this.#snapshot(project, history, `Before ${workspace.name} was taken out of the folder`)
      const inFolder = filesOf(await git(history, 'ls-tree', '-r', '-z', '--full-tree', now))
      const wanted = changes.map(({ path, sha, before, beforeMode }) => ({
        path,
        from: sha,
        sha: before,
        mode: beforeMode,
      }))
      const { take, conflicts } = await chosen(history, project.path, inFolder, wanted, keep)
      if (conflicts.length > 0) return { written: [], removed: [], conflicts }
      const { done: _, ...told } = await this.#write(project, history, take, marks)
      if (take.length > 0) await this.#snapshot(project, history, `${workspace.name} was taken out of the folder`)
      // What could not be put back can still be, once what stood in its way is gone, also after another apply.
      await setRefs(
        history,
        told.failed ? new Map([[unfinished(workspace.id), now]]) : new Map(last.refs.map((ref) => [ref, null])),
      )
      return { ...told, conflicts: [] }
    })
  }

  /**
   * Gives a folder without git a git of its own, when the user says so. Its tasks so far stay copies. Nothing happens while
   * a task of it works, or while tasks have changes that are not in the folder yet, unless `anyway`.
   */
  connectGit(id: string, anyway = false): Promise<Result<'project.connectGit'>> {
    return this.#alone(id, async () => {
      const project = this.#store.getProject(id)
      if (project.git) return { project, left: [] }
      if (project.computer) throw new RequestError('invalid', 'This computer is no folder of yours, so it gets no git')
      await this.#haveGit()
      if (this.#store.busyChats(id).length > 0) {
        throw new RequestError('busy', `A task of ${project.name} works now. Connect git when it has ended.`)
      }
      const left: Result<'project.connectGit'>['left'] = []
      for (const workspace of this.#store.listWorkspaces(id).filter(({ copy }) => copy)) {
        // A task whose folder is gone has nothing left to put in.
        const plan = await this.#plan(project, workspace, 'Before git was connected').catch(() => null)
        const files = plan?.changes.filter(({ folder, sha }) => folder !== sha).map(({ path }) => path) ?? []
        if (files.length > 0) left.push({ workspaceId: workspace.id, files })
      }
      if (left.length > 0 && !anyway) return { project, left }
      await initGit(project)
      return { project: this.#store.connectGit(id, await currentBranch(project.path)), left }
    })
  }

  /**
   * Archives a task: its folders are removed, which frees the disk, and their branches stay. What was not committed is
   * kept in the backups first, so that `restore` brings it back. Not while a chat of the task works or waits, and not
   * while a program holds one of its folders (`#setAside`): then it stays as it was.
   */
  async archive(id: string): Promise<Workspace> {
    const workspace = this.#store.getWorkspace(id)
    if (workspace.archivedAt !== null) return workspace
    this.#notBot(workspace)
    this.#notBusy(workspace)
    await this.#leaving(workspace)
    const parts = this.#allParts(workspace).filter((part) => existsSync(part.path))
    for (const part of parts) {
      await this.#alone(part.queue, () => this.#backups.save(this.#keptAt(part), ARCHIVED))
    }
    const aside = await this.#setAside(this.#goingOf(workspace), {
      what: `"${workspace.name}" cannot be archived now`,
      nothing: 'Nothing was archived.',
    })
    for (const part of parts) await this.#alone(part.queue, () => this.#forgetFolder(part))
    const archived = this.#store.archiveWorkspace(id, Date.now())
    await removeAside(aside)
    return archived
  }

  /**
   * Brings an archived task back: each folder on its branch again, with what was not committed then. A branch that was
   * deleted meanwhile starts again where it was. One that has moved on stays as it is now, and what was not committed then
   * stays in the backups, so that nothing newer is lost.
   */
  async restore(id: string): Promise<Workspace> {
    const workspace = this.#store.getWorkspace(id)
    if (workspace.archivedAt === null) return workspace
    for (const part of this.#allParts(workspace)) {
      await this.#alone(part.queue, async () => {
        if (existsSync(part.path)) return
        const source = this.#sourceOf(part)
        const kept = this.#keptAt(part)
        const then = await this.#backups.headOf(kept, ARCHIVED)
        const now = await git(source, 'rev-parse', '--verify', '--quiet', `refs/heads/${part.branch}`).catch(() => null)
        if (now === null && then === null) {
          throw new RequestError('not_found', `The branch ${part.branch} of "${workspace.name}" is gone`)
        }
        if (now === null) await git(source, 'branch', part.branch, then as string)
        await mkdir(dirname(part.path), { recursive: true })
        await git(source, 'worktree', 'add', '--quiet', part.path, part.branch).catch((error: Error) => {
          throw new RequestError(
            'busy',
            /already (checked out|used by worktree)/.test(error.message)
              ? `${part.branch} is checked out in another folder. Git lets only one folder have a branch: switch that folder to another branch first.`
              : error.message,
          )
        })
        if (then !== null && (now === null || now === then)) await this.#backups.restore(kept, ARCHIVED)
      })
    }
    return this.#store.archiveWorkspace(id, null)
  }

  /**
   * Deletes a task: its folders, what the backups kept of it, and its chats. A branch that Vecdo made for it goes too when
   * it has nothing of its own that is merged nowhere, else it stays and is named. A branch of the user that the task went
   * on with is never deleted. A task one of whose folders a program holds stays as it was (`#setAside`).
   */
  async delete(id: string): Promise<{ kept: string[] }> {
    const workspace = this.#store.getWorkspace(id)
    this.#notBot(workspace)
    this.#notBusy(workspace)
    await this.#leaving(workspace)
    const aside = await this.#setAside(this.#goingOf(workspace), {
      what: `"${workspace.name}" cannot be deleted now`,
      nothing: 'Nothing was deleted.',
    })
    const kept = await this.#forgetTask(workspace)
    await removeAside(aside)
    return { kept }
  }

  /**
   * Vecdo forgets a project: its tasks are deleted, and Vecdo's own copies of its folder go. The folder itself, and the
   * notes of the project with its rules, are never touched. All of it goes or nothing: not while a program holds a
   * folder of one of its tasks, or Vecdo's history or backups of it.
   */
  async removeProject(id: string): Promise<{ kept: string[] }> {
    const project = this.#store.getProject(id)
    if (this.#store.busyChats(id).length > 0) {
      throw new RequestError('busy', `A task of ${project.name} works or waits for you now. Stop it first.`)
    }
    const workspaces = this.#store.listWorkspaces(id)
    for (const workspace of workspaces) this.#notBot(workspace)
    for (const workspace of workspaces) await this.#leaving(workspace)
    const going: Going[] = [
      ...workspaces.flatMap((workspace) => this.#goingOf(workspace, `the folder of its task "${workspace.name}"`)),
      { path: join(this.#folders, `${id}.git`), label: "Vecdo's history of its folder", queue: id },
      { path: this.#backups.folderOf(id), label: 'the backups of its tasks', queue: id },
    ]
    const aside = await this.#setAside(going, {
      what: `${project.name} cannot be removed now`,
      nothing: 'Nothing was removed.',
    })
    // With its history and backups gone, what git and the backups knew of its tasks there goes with them.
    const kept: string[] = []
    for (const workspace of workspaces) kept.push(...(await this.#forgetTask(workspace)))
    this.#store.removeProject(id)
    await removeAside(aside)
    return { kept }
  }

  /** The chat of Vecdo Bot stays while the user has the bot on, so that it never goes by accident or by itself. */
  #notBot({ id }: Workspace): void {
    if (this.#store.botIsOn() && this.#store.getBot().workspaceId === id)
      throw new RequestError(
        'invalid',
        'This is the chat of Vecdo Bot. Turn the bot off in Settings › Vecdo Bot first.',
      )
  }

  /**
   * Forgets a task whose folders have gone: what git and the backups knew of them, its branches when nothing is lost by
   * it (`#deleteBranch`), what only its chats had, and the task. Returns the branches that stay.
   */
  async #forgetTask(workspace: Workspace): Promise<string[]> {
    const kept: string[] = []
    for (const part of this.#allParts(workspace)) {
      await this.#alone(part.queue, async () => {
        await this.#forgetFolder(part)
        await this.#backups.forget(this.#keptAt(part))
        if (!(await this.#deleteBranch(part))) kept.push(part.branch)
      })
    }
    this.#deleted(workspace)
    this.#store.deleteWorkspace(workspace.id)
    return kept
  }

  /**
   * The folders of a task that go with it: those that are there, in Vecdo's own place for them. One elsewhere, like of
   * an older version, stays where it is, and git only forgets it.
   */
  #goingOf(workspace: Workspace, label = 'its folder'): Going[] {
    return this.#allParts(workspace)
      .filter((part) => existsSync(part.path) && this.#isOwnPlace(part.path))
      .map((part) => ({ path: part.path, label, queue: part.queue }))
  }

  #isOwnPlace(path: string): boolean {
    return [this.#root, realPath(this.#root)].some((root) => isInside(root, path) && root !== path)
  }

  /**
   * Moves folders of Vecdo's own out of the way, next to where they are, before anything of what they belong to is
   * forgotten: all of them, or none, so that a task or a project goes as a whole or not at all. Windows moves no folder
   * while a program holds it, like a server that the user started in it, or an editor with a file of it open: then the
   * folders moved already go back, and the user hears which programs hold it and where, to close them. Vecdo ends none
   * of them, as they may be the user's. Meanwhile the queues of the folders wait, so that no `git worktree prune` of
   * another task forgets one that goes back.
   */
  async #setAside(folders: Going[], refused: { what: string; nothing: string }): Promise<Aside[]> {
    return this.#aloneAll(
      folders.map(({ queue }) => queue),
      async () => {
        const moved: Aside[] = []
        for (const folder of folders) {
          try {
            const aside = await setAside(folder.path)
            if (aside) moved.push(aside)
          } catch (error) {
            for (const { from, to } of moved.reverse()) {
              try {
                renameSync(to, from)
              } catch (again) {
                console.error(`Could not move ${to} back to ${from}`, again)
              }
            }
            if (!HELD.includes((error as NodeJS.ErrnoException).code ?? '')) throw error
            throw new RequestError('busy', heldMessage(refused, folder, error as Error, await holdersOf(folder.path)))
          }
        }
        return moved
      },
    )
  }

  /** Work that waits for all these queues, each once, always in the same order, so that two such never wait for each other. */
  #aloneAll<T>(queues: string[], work: () => Promise<T>): Promise<T> {
    const [first, ...rest] = [...new Set(queues)].sort()
    if (first === undefined) return work()
    return this.#alone(first, () => this.#aloneAll(rest, work))
  }

  /**
   * Removes what an earlier remove could not, like when the engine stopped meanwhile: the folders set aside in Vecdo's
   * own places. Which they are it finds at once, as the engine starts and before it takes any request, and it removes
   * only those: a folder that a remove of this engine sets aside meanwhile may still have to come back, when another
   * folder of the same task or project cannot move (`#setAside`). They go in the background, as nothing waits for them.
   */
  async removeLeftovers(): Promise<void> {
    const names = (folder: string): string[] => {
      try {
        return readdirSync(folder)
      } catch {
        return []
      }
    }
    const places = [this.#folders, this.#backups.folder, ...names(this.#root).map((name) => join(this.#root, name))]
    const leftovers = places.flatMap((place) =>
      names(place)
        .filter((name) => name.startsWith(LEAVING))
        .map((name) => ({ from: '', to: join(place, name) })),
    )
    if (leftovers.length === 0) return
    // Not while the engine starts.
    await new Promise((resolve) => setImmediate(resolve))
    await removeAside(leftovers)
  }

  #notBusy(workspace: Workspace): void {
    if (this.#works(workspace.id)) {
      throw new RequestError('busy', `"${workspace.name}" works or waits for you now. Stop it first.`)
    }
  }

  /** A folder of a task to look at, which an archived task does not have. */
  #readable(id: string, repository?: string | null): Part {
    const part = this.#part(id, repository)
    if (part.workspace.archivedAt !== null) {
      throw new RequestError('invalid', `"${part.workspace.name}" is archived. Restore it to see its files.`)
    }
    return part
  }

  /** All folders of a task, also those that are not there, like those of an archived one. */
  #allParts(workspace: Workspace): Part[] {
    return [this.#part(workspace.id), ...workspace.repositories.map((other) => this.#partOf(workspace, other))]
  }

  /** The repository a folder of a task is a worktree of: for a copy, Vecdo's history of the folder. */
  #sourceOf({ workspace, repository }: Part): string {
    if (repository) return repository
    return workspace.copy
      ? join(this.#folders, `${workspace.projectId}.git`)
      : this.#store.getProject(workspace.projectId).path
  }

  /** How the backups know a folder of a task, also when the folder is not there. */
  #keptAt(part: Part): Kept {
    if (existsSync(part.path)) return this.#kept(part)
    const backup = part.repository ? keyOf(part.repository) : part.workspace.projectId
    const { path, branch, workspace } = part
    return {
      ...{ backup, source: this.#sourceOf(part), path, branch },
      ...{ workspaceId: workspace.id, scratch: scratchOf(part), plain: isPlain(part) },
    }
  }

  /**
   * What git knows of a folder of a task that has gone, which `#setAside` moved away and `removeAside` removes. Never
   * removed with git, which follows a link that something in the guard put in the place of the folder and empties the
   * folder that it leads to, which may be one of the user's (the reviews of 2026-12-10): the folder itself is moved and
   * removed, a link as a link, and git forgets the worktree that is gone. One that an agent locked is unlocked first, or
   * git would keep it, and its branch, for good.
   */
  async #forgetFolder(part: Part): Promise<void> {
    forgetTree(this.#indexOf(part))
    const source = this.#sourceOf(part)
    await git(source, 'worktree', 'unlock', part.path).catch(() => {})
    await git(source, 'worktree', 'prune').catch(() => {})
  }

  /**
   * Deletes the branch of a folder of a deleted task when nothing is lost by it. Returns whether it is gone. The branch of
   * a copy is Vecdo's own; a branch of the user's, or one that another task has, is left alone and not named.
   */
  async #deleteBranch(part: Part): Promise<boolean> {
    const source = this.#sourceOf(part)
    const head = await git(source, 'rev-parse', '--verify', '--quiet', `refs/heads/${part.branch}`).catch(() => null)
    if (head === null) return true
    await vecdoChanges(source, `refs/heads/${part.branch}`)
    if (part.workspace.copy && !part.repository) {
      await git(source, 'branch', '-D', part.branch)
      for (const ref of (await git(source, 'for-each-ref', '--format=%(refname)', applied(part.workspace.id))).split(
        '\n',
      )) {
        if (!ref) continue
        await vecdoChanges(source, ref)
        await git(source, 'update-ref', '-d', ref)
      }
      return true
    }
    if (!part.branch.startsWith('vecdo/') || this.#isShared(part, source)) return true
    // Nothing of its own: it is where it started.
    if (head === part.base)
      return git(source, 'branch', '-D', part.branch).then(
        () => true,
        () => false,
      )
    return git(source, 'branch', '-d', part.branch).then(
      () => true,
      () => false,
    )
  }

  /** Whether another task has the branch of this folder of a task too, archived or not. */
  #isShared(part: Part, source: string): boolean {
    return this.#store
      .listWorkspaces()
      .some(
        (other) =>
          other.id !== part.workspace.id &&
          [this.#part(other.id), ...other.repositories.map((more) => this.#partOf(other, more))].some(
            (folder) => folder.branch === part.branch && this.#sourceOf(folder) === source,
          ),
      )
  }

  /**
   * Deletes the branches of an archived task that have nothing of their own, like those of a run of an automation that
   * found nothing to do, so that not every day leaves a branch behind. Restoring the task makes them again where they
   * were. Branches of the user, those that another task has and the one branch of an automation that changes code stay:
   * the next run of that automation decides about it.
   */
  async forgetEmptyBranches(id: string): Promise<string[]> {
    const workspace = this.#store.getWorkspace(id)
    if (workspace.archivedAt === null) return []
    const deleted: string[] = []
    for (const part of this.#allParts(workspace)) {
      if (!part.branch.startsWith('vecdo/') || part.branch.startsWith(AUTOMATION_BRANCHES)) continue
      await this.#alone(part.queue, async () => {
        const source = this.#sourceOf(part)
        const head = await git(source, 'rev-parse', '--verify', '--quiet', `refs/heads/${part.branch}`).catch(
          () => null,
        )
        if (head === null || head !== part.base || this.#isShared(part, source)) return
        await vecdoChanges(source, `refs/heads/${part.branch}`)
        // Git refuses while a folder has it checked out.
        const gone = await git(source, 'branch', '-D', part.branch).then(
          () => true,
          () => false,
        )
        if (gone) deleted.push(part.branch)
      })
    }
    return deleted
  }

  /**
   * Gets the one branch of an automation that changes code ready for its next run, as the owner decided on 2026-12-09
   * (2A): made from the newest `from` when it is not there, and made again from there when all its work is in it, like
   * after its pull request was merged. `pullRequest` says what GitHub knows of it, which git alone cannot see after a
   * squash merge: merged or closed, it is made again only when nothing is lost by that, because GitHub has all of it.
   * Else it stays as it is, with the work of the runs before. No folder may have it then. `fresh`: it has no work of its
   * own, and is at the newest `from`.
   */
  async automationBranch(
    projectId: string,
    branch: string,
    from: string | null,
    pullRequest: (path: string) => Promise<{ state: 'open' | 'merged' | 'closed'; head: string } | null>,
  ): Promise<'fresh' | 'open'> {
    const initial = await this.#noticeGit(this.#store.getProject(projectId))
    if (!initial.git) throw new RequestError('invalid', `${initial.name} has no git, so it has no branches`)
    if (from) await localBranch(initial, from)
    await this.#fetchNewest(initial, from)
    return this.#alone(projectId, async () => {
      const project = await this.#noticeGit(this.#store.getProject(projectId))
      if (!project.git) throw new RequestError('invalid', `${project.name} has no git, so it has no branches`)
      if (from) await localBranch(project, from)
      const start = await git(project.path, 'rev-parse', `${await this.#newestRef(project, from)}^{commit}`)
      const ref = `refs/heads/${branch}`
      const head = await git(project.path, 'rev-parse', '--verify', '--quiet', ref).catch(() => null)
      if (head === null) {
        await git(project.path, 'branch', '--no-track', branch, start)
        return 'fresh'
      }
      if (head === start) return 'fresh'
      let done = await isAncestor(project.path, head, start)
      if (!done) {
        const request = await pullRequest(project.path).catch(() => null)
        done =
          request !== null &&
          request.state !== 'open' &&
          (request.head === head || (await isAncestor(project.path, head, request.head)))
      }
      if (!done) return 'open'
      await this.#free(project, branch)
      // Only while it is still where it was.
      await vecdoChanges(project.path, ref)
      await git(project.path, 'update-ref', ref, start, head)
      return 'fresh'
    })
  }

  /** Whether a task has done something in its folders: a commit since it started, or a change that is not committed. */
  async hasWork(id: string): Promise<boolean> {
    for (const part of this.#parts(id)) {
      if ((await git(part.path, 'rev-parse', 'HEAD').catch(() => null)) !== part.base) return true
      if ((await statusOf(part.path).catch(() => '?')) !== '') return true
    }
    return false
  }

  /**
   * What a task has that would be missed when its folders go, for cleaning up finished tasks, as the owner asked on
   * 2026-12-17: read from git and the folders themselves, never from what an agent or a chat says. What cannot be read
   * counts as not finished.
   */
  async leftIn(id: string): Promise<LeftInTask> {
    const workspace = this.#store.getWorkspace(id)
    const all: LeftInTask = { changed: false, commits: 0, files: 0, onlyHere: [], read: true }
    for (const part of this.#parts(id)) {
      const left = await (isPlain(part) ? this.#leftInCopy(part) : this.#leftInFolder(part)).catch(() => null)
      if (!left) {
        all.read = false
        continue
      }
      all.changed ||= left.changed
      all.commits += left.commits
      all.files += left.files
      const inFolder = (path: string) => (workspace.repositories.length > 0 ? `${part.name}/${path}` : path)
      all.onlyHere.push(...left.onlyHere.map(inFolder))
    }
    return all
  }

  async #leftInFolder(part: Part): Promise<Omit<LeftInTask, 'read'>> {
    const { path, branch, base } = part
    const source = this.#sourceOf(part)
    const head = await git(path, 'rev-parse', 'HEAD')
    // An agent may have gone to another branch in the folder: what its own branch has counts too.
    const own = await git(source, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`).catch(() => null)
    const main = await mainOf(source)
    const places = main ? [...new Set([main.ref, `refs/heads/${main.name}`])] : []
    let commits = 0
    for (const commit of new Set([head, own ?? head])) {
      if (commit === base) continue
      const inMain = await Promise.all(places.map((place) => workIn(source, commit, place)))
      if (inMain.includes(true)) continue
      const range = [commit, ...(main ? ['--not', main.ref] : base ? ['--not', base] : [])]
      // Never 0: what is in no main branch is work, however git counts it.
      commits += Math.max(1, Number(await git(source, 'rev-list', '--count', ...range)) || 0)
    }
    const status = await statusOf(path, '--untracked-files=all')
    const files = status.split('\n').filter(Boolean).length
    return { changed: head !== base || files > 0, commits, files, onlyHere: await onlyHereOf(path, source) }
  }

  /** For a copy of a folder without git: the files that the folder does not have like the task. */
  async #leftInCopy(part: Part): Promise<Omit<LeftInTask, 'read'>> {
    const { workspace, project } = this.#copy(part.workspace.id)
    const message = `Before ${workspace.name} was looked at`
    const { changes } = await this.#alone(project.id, () => this.#plan(project, workspace, message))
    const files = changes.filter(({ folder, sha }) => folder !== sha).length
    const onlyHere = await onlyHereOf(part.path, project.path)
    return { changed: changes.length > 0, commits: 0, files, onlyHere }
  }

  /** Whether the repository of a project has this branch, here or on origin as far as it knows. */
  async hasBranch(projectId: string, name: string): Promise<boolean> {
    const project = this.#store.getProject(projectId)
    if (!project.git) return false
    for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) {
      if (await git(project.path, 'rev-parse', '--verify', '--quiet', ref).catch(() => '')) return true
    }
    return false
  }

  /**
   * "Everyday" of before, the folder of the automations that work on no code (3A of 2026-12-09), which is This computer
   * since the owner decided on 2026-12-10 that both are one place. Its folder, tasks and notes stay as they are.
   */
  #everyday(): Project | undefined {
    const folder = join(real(this.#dataDir), EVERYDAY)
    return this.#store.listProjects().find((project) => project.path === folder && !project.git && !project.computer)
  }

  /** When Vecdo starts: an Everyday of before becomes This computer, unless there is one already. */
  adoptEveryday(): void {
    if (this.#store.listProjects().some(({ computer }) => computer)) return
    const everyday = this.#everyday()
    if (everyday) this.#store.becomeComputer(everyday.id)
  }

  /** A task that works in a copy of a folder without git, with its project. */
  #copy(id: string): { workspace: Workspace; project: Project } {
    const workspace = this.#store.getWorkspace(id)
    const project = this.#store.getProject(workspace.projectId)
    if (project.computer) {
      throw new RequestError(
        'invalid',
        'A chat of This computer keeps its files in its own folder: there is nothing to put in',
      )
    }
    if (!workspace.copy) {
      throw new RequestError('invalid', `${project.name} is a repository: merge the branch ${workspace.branch} instead`)
    }
    return { workspace, project }
  }

  /**
   * For each file a task has changed: its version before the task, in the task, and in the folder now. `marks`: how they
   * were on the disk before Vecdo looked at what is in them, so that what the user saves from then on is found.
   */
  async #plan(project: Project, workspace: Workspace, message: string) {
    const history = await this.#history(project)
    // An index of its own: the one of the trees of the task stays, and is used in another queue.
    const task = await currentTree(workspace.path, join(this.#root, `.${workspace.id}.apply.index`))
    const base = workspace.base ?? (await this.#snapshot(project, history, message))
    const changed = diffOf(await git(history, 'diff-tree', '-r', '-z', '--no-renames', base, task))
    const marks = marksOf(project.path, changed)
    const now = await this.#snapshot(project, history, message)
    const inFolder = filesOf(await git(history, 'ls-tree', '-r', '-z', '--full-tree', now))
    const changes = changed.map((change) => ({ ...change, folder: inFolder.get(change.path)?.sha ?? null }))
    return { history, now, inFolder, marks, changes }
  }

  /**
   * Writes files of Vecdo's history into the folder. `null` removes one. Only into folders of the folder itself: a link
   * on the way, also one that an agent made there, which the guard allows, would lead the files of the task elsewhere,
   * like into ~/Library/LaunchAgents. So when one is there, nothing is written, and the user is told.
   *
   * What is there goes only once the new one is whole and takes its place. One that cannot be written, like a link on a
   * Windows that lets nobody make one, or any file on a full disk, stays as it was and is told with why (`failed`), and
   * the others go on. Links after the files, as Windows asks what they lead to when it makes them.
   *
   * What is removed goes last, and only when all the others are there: a file with a new name is one that is written and
   * one that is removed, and Vecdo cannot tell what else of a removed one is in a file that could not be written. Where
   * the old one is in the way of the new one, like a folder where a file comes, it steps aside until that is there.
   *
   * Large files take their time, and the user works on: what is not on the disk any more as `marks` says stays, and is
   * told, so that nothing goes which they saved since Vecdo looked.
   *
   * `done` is the same as `written` and `removed`, with what is in each file, by the names that the disk has now.
   */
  async #write(
    project: Project,
    history: string,
    files: Written[],
    marks: Map<string, string | undefined>,
  ): Promise<Omit<Applied, 'conflicts'> & { done: Written[] }> {
    const inside = files.filter(({ path }) => resolve(project.path, path).startsWith(`${project.path}${sep}`))
    const blocked = inside.filter(({ path }) => !wayIsClear(dirname(resolve(project.path, path)), project.path))
    if (blocked.length > 0) {
      const named = blocked.map(({ path }) => path)
      throw new RequestError(
        'invalid',
        `${named.slice(0, 3).join(', ')}${named.length > 3 ? ` and ${named.length - 3} more` : ''} would go through a link in ${project.path} that leads elsewhere, so Vecdo put nothing into the folder. Remove the link, or put these files in yourself.`,
      )
    }
    const written: (Written & { sha: string })[] = []
    const removed: string[] = []
    const failed: NonNullable<Applied['failed']> = []
    const at = (path: string) => resolve(project.path, path)
    const going = inside.filter(({ sha }) => sha === null).map(({ path }) => path)
    const gone = new Set(going.map((path) => `${folded(path)} ${marks.get(path)}`))
    const isAs = (path: string, mark: string | undefined) => {
      if (markOf(at(path)) !== mark) throw new RequestError('invalid', 'it was changed meanwhile, so it stays as it is')
    }
    const coming = inside.flatMap(({ path, sha, mode }) =>
      sha === null ? [] : [{ path, sha, isLink: mode === LINK, mode }],
    )
    for (const { path, sha, isLink, mode } of coming.toSorted((a, b) => Number(a.isLink) - Number(b.isLink))) {
      const file = at(path)
      try {
        const content = await blob(history, sha)
        if (!makeOwnFolder(dirname(file), project.path, { mode: 0o755 })) {
          throw new RequestError('invalid', 'its folder could not be made, or is a link now')
        }
        const put = (ready: () => void) => {
          const how = { root: project.path, ready }
          if (isLink) linkOwn(file, content.toString(), how)
          else writeOwn(file, content, { ...how, mode: mode === '100755' ? 0o755 : 0o644 })
        }
        if (lstatSync(file, { throwIfNoEntry: false })?.isDirectory()) {
          // A folder makes room only when all in it is removed as well, looked at again once nobody finds it there.
          const makesRoom = (folder: string) => {
            const goes = (name: string) => gone.has(`${folded(`${path}/${name}`)} ${markOf(join(folder, name))}`)
            if (!everyFile(folder, goes)) throw new RequestError('invalid', OTHER_FILES)
          }
          makesRoom(file)
          const aside = insteadOf(file, (folder) =>
            put(() => {
              isAs(path, undefined)
              makesRoom(folder)
            }),
          )
          written.push({ path, sha, mode })
          try {
            rmSync(aside, { recursive: true, force: true })
          } catch (error) {
            const why = `the folder ${path} of before has this name now, and could not be removed: ${whyNotWritten(error)}`
            failed.push({ path: relative(project.path, aside), why })
          }
          continue
        }
        put(() => isAs(path, marks.get(path)))
        written.push({ path, sha, mode })
      } catch (error) {
        failed.push({ path, why: whyNotWritten(error) })
      }
    }
    const waits = written.length < coming.length
    const placed = new Map(going.length > 0 ? written.map((file) => [entryAt(project.path, file.path), file]) : [])
    const held = new Map<string, unknown>()
    for (const path of going) {
      const file = at(path)
      try {
        // The file itself, never what a link in its place leads to, and only in a folder of the folder.
        const entry = isOwnFolder(dirname(file), project.path) ? entryAt(project.path, path) : undefined
        const now = entry && placed.get(entry)
        if (now) {
          // On a disk that takes `A.md` for `a.md`, the new file is there under the old name, and only the letters go.
          const name = now.path
          try {
            inLettersOf(project.path, path, name, held)
          } catch (error) {
            now.path = lettersAt(project.path, name)
            const why = `what is in it is in ${now.path}, which could not get the new letters: ${whyNotWritten(error)}`
            failed.push({ path: name, why })
          }
          if (now.path === path) continue
        } else if (entry) {
          if (waits) throw new RequestError('invalid', 'it is to be removed, but stays until the others are written')
          isAs(path, marks.get(path))
          rmSync(file, { force: true })
        }
        removed.push(path)
      } catch (error) {
        failed.push({ path, why: whyNotWritten(error) })
      }
    }
    const done = [...removed.map((path) => ({ path, sha: null, mode: '0' })), ...written]
    return { written: written.map(({ path }) => path), removed, ...(failed.length > 0 ? { failed } : {}), done }
  }

  /**
   * Where the turn's own changes of a folder count from: its tree at the start, with what the turn merged in from other
   * branches, like a sync with main. So the work of others that came with a merge is neither reviewed nor taken for
   * tests the agent changed. Without merges, or when one cannot be made again without conflicts, the tree at the start.
   * `merged`: whether something was left out.
   */
  async ownBase(
    workspaceId: string,
    from: string,
    startHead: string | null,
    repository?: string | null,
  ): Promise<{ tree: string; merged: boolean }> {
    const unchanged = { tree: from, merged: false }
    if (!startHead) return unchanged
    const { path } = this.#part(workspaceId, repository)
    const listed = await git(path, 'rev-list', '--merges', '--parents', '--reverse', `${startHead}..HEAD`).catch(
      () => '',
    )
    const merged = listed
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' ').slice(2))
    // A sync that was a fast-forward has no merge commit: the newest commit of the turn that another branch has too.
    const forward = await newestElsewhere(path, startHead)
    const merges = forward ? [[forward], ...merged] : merged
    if (merges.length === 0) return unchanged
    const ours = (args: string[]) =>
      exec(gitProgram(), [...unguardedGit(path), ...args], { env: gitEnv({ ...process.env, ...US }) }).then(
        ({ stdout }) => stdout.trim(),
      )
    try {
      let base = await ours(['commit-tree', from, '-p', startHead, '-m', 'The start of the turn'])
      let tree = from
      for (const others of merges) {
        for (const other of others) {
          // Exits with 1 on a conflict, whose resolution then counts as the agent's own work.
          const merged = await ours(['merge-tree', '--write-tree', base, other]).catch(() => null)
          const next = merged?.split('\n')[0]?.trim()
          if (!next) return { tree, merged: tree !== from }
          tree = next
          base = await ours(['commit-tree', tree, '-p', base, '-p', other, '-m', 'A merge of the turn'])
        }
      }
      return { tree, merged: tree !== from }
    } catch {
      return unchanged
    }
  }

  /** The files that differ between two trees of a folder of the task, without `repository` its own. */
  async changedBetween(workspaceId: string, from: string, to: string, repository?: string | null): Promise<string[]> {
    const { path } = this.#part(workspaceId, repository)
    const names = await git(path, 'diff', '--name-only', '-z', '-M', from, to)
    return names.split('\0').filter(Boolean)
  }

  /** A file as it is in a tree of a folder of the task, or `null` when it is not there. */
  async fileAt(workspaceId: string, tree: string, file: string, repository?: string | null): Promise<string | null> {
    const { path } = this.#part(workspaceId, repository)
    return git(path, 'show', `${tree}:${file}`).catch(() => null)
  }

  /**
   * The patch between two trees of a folder of the task. A very long one is cut. What git shows as text is said by the
   * attributes of `from`, never by those in the folder, with which an agent could hide a file from its reviewer. An
   * older git does not know that yet, and then says of such a file only that it changed.
   */
  async patchBetween(workspaceId: string, from: string, to: string, length: number, repository?: string | null) {
    const { path } = this.#part(workspaceId, repository)
    // Only as much as is shown is read, also of the patch of a merge of a large branch.
    const { text, isCut } = await gitStart(path, ['diff', '-M', from, to], length, { GIT_ATTR_SOURCE: from })
    return { patch: text, isCut }
  }

  /** What tools write in the folders of a task while they only run tests or builds, see `scratchIn`. */
  async scratch(workspaceId: string): Promise<string[]> {
    const all = await Promise.all(this.folders(workspaceId).map(({ path }) => scratchIn(path)))
    return all.flat()
  }

  /** Files that git does not know in a folder of the task, with their paths in it. */
  async untracked(workspaceId: string, repository?: string | null): Promise<string[]> {
    const { path } = this.#part(workspaceId, repository)
    const files = await git(path, 'ls-files', '--others', '--exclude-standard', '-z')
    return files.split('\0').filter(Boolean)
  }

  /**
   * What the task has changed since it started, also what is not committed yet, and how far the main branch has gone on
   * without it.
   */
  changes(id: string, repository?: string): Promise<{ base: string; files: FileChange[]; behind: Behind | null }> {
    const copy = this.#store.getWorkspace(id).copy
    return this.#compare(id, repository, async (path, base, tree) => {
      const [statuses, counts, behind] = await Promise.all([
        git(path, 'diff', '--name-status', '-z', '-M', base, tree),
        git(path, 'diff', '--numstat', '-z', '-M', base, tree),
        copy ? null : behindOf(path),
      ])
      return { base, files: changesIn(statuses, counts), behind }
    })
  }

  /**
   * Brings the main branch into a folder of a task, when the user asks, as the owner decided on 2026-12-09: the newest of
   * main, from origin when it has one, merged into the task's branch. Only when git can do it alone: when main changes
   * the same lines, or files that are not committed in the task, nothing is touched and the agent should do it, which
   * the answer says with those files. Refused while the agent works in the task.
   */
  async update(id: string, repository?: string): Promise<UpdateFromMain> {
    const part = this.#readable(id, repository)
    if (part.workspace.copy) {
      throw new RequestError('invalid', 'This task works in a copy of a folder without git, which has no main branch.')
    }
    this.#notBusy(part.workspace)
    return this.#alone(part.queue, async () => {
      const into = await mainOf(part.path)
      if (!into) throw new RequestError('invalid', `${part.name} has no main branch to update from.`)
      if (into.ref.startsWith('refs/remotes/')) {
        const fetch = [...unguardedGit(part.path), 'fetch', '--quiet', '--no-tags', 'origin', into.name]
        await exec(gitProgram(), fetch, { env: { ...process.env, ...serverEnv() }, timeout: START_FETCH_MS }).catch(
          () => {},
        )
      }
      const commits = Number(await git(part.path, 'rev-list', '--count', `HEAD..${into.ref}`))
      const branch = into.name
      if (commits === 0) return { state: 'nothing', branch, commits, files: [] }
      // Git works the merge out first without touching the folder: lines that both changed are for the agent.
      const tried = await exec(
        gitProgram(),
        [
          ...[...unguardedGit(part.path), 'merge-tree', '--write-tree', '--name-only', '--no-messages'],
          ...['HEAD', into.ref],
        ],
        { env: gitEnv() },
      ).then(
        () => [],
        (error: { stdout?: string }) => (error.stdout ?? '').split('\n').slice(1).filter(Boolean),
      )
      if (tried.length > 0) return { state: 'agent', branch, commits, files: tried }
      // Files that main changes and that the task has not committed: git would refuse, and only the agent knows them.
      const incoming = new Set((await git(part.path, 'diff', '--name-only', '-z', `HEAD...${into.ref}`)).split('\0'))
      const open = notCommitted(await statusOf(part.path, '-z', '--untracked-files=all'))
      const touched = [...new Set(open.filter((file) => incoming.has(file)))]
      if (touched.length > 0) return { state: 'agent', branch, commits, files: touched }
      await git(part.path, 'merge', '--quiet', '--no-edit', into.ref)
      return { state: 'updated', branch, commits, files: [] }
    })
  }

  /** The changes as a patch, of one file or of all. */
  diff(id: string, file?: string, repository?: string): Promise<{ patch: string; isCut: boolean }> {
    return this.#compare(id, repository, async (path, base, tree) => {
      const { text, isCut } = await gitStart(path, ['diff', '-M', base, tree, '--', ...(file ? [file] : [])], MAX_PATCH)
      return { patch: text, isCut }
    })
  }

  /** What is in one folder of the task now, from the same tree as `changes`, so what .gitignore leaves out is not there. */
  files(id: string, folder?: string, repository?: string): Promise<FileEntry[]> {
    const inside = inTask(folder)
    return this.#compare(id, repository, async (path, base, tree) => {
      const [entries, changes] = await Promise.all([
        listing(path, tree, inside),
        git(path, 'diff', '--name-only', '-z', '--no-renames', base, tree),
      ])
      const changed = changes.split('\0').filter(Boolean)
      const files = new Set(changed)
      const listed: FileEntry[] = entries.map(({ name, type }) => {
        const full = inside ? `${inside}/${name}` : name
        // A submodule is a folder of its own repository.
        return type === 'blob'
          ? { name, kind: 'file', changed: files.has(full) }
          : { name, kind: 'folder', changed: changed.some((file) => file.startsWith(`${full}/`)) }
      })
      return listed.sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder'))
    })
  }

  /**
   * The text of one file of the task now, from the same tree as `files`. So nothing that .gitignore leaves out, like
   * `.env`, nothing in `.git` and nothing outside of the task can be read. `null` for a file that is not text.
   */
  async read(id: string, file: string, repository?: string, preview = false): Promise<Result<'workspace.read'>> {
    const inside = inTask(file)
    const part = this.#readable(id, repository)
    const folder = posix.dirname(inside)
    const entries = await listing(part.path, await this.#treeOf(part), folder === '.' ? '' : folder).catch((error) => {
      if (error instanceof RequestError && error.code === 'not_found') return [] // no such folder, so no such file
      throw error
    })
    const entry = entries.find(({ name }) => name === posix.basename(inside))
    if (!inside || !entry) throw new RequestError('not_found', `The task has no file ${file}`)
    if (entry.type !== 'blob') throw new RequestError('invalid', `${file} is a folder`)
    if (entry.mode === LINK) return { text: null, isCut: false, picture: null }
    // A picture, like a render an agent made, is shown as it is, up to a size.
    const mediaType = mediaTypeOf(inside)
    if (preview || (mediaType.startsWith('image/') && mediaType !== 'image/svg+xml')) {
      const size = Number(await git(part.path, 'cat-file', '-s', entry.sha).catch(() => Number.POSITIVE_INFINITY))
      if (preview && size > MAX_PICTURE) throw new RequestError('invalid', 'Preview is limited to 20 MB.')
      if (size > MAX_PICTURE) return { text: null, isCut: false, picture: null }
      const data = (await blob(part.path, entry.sha)).toString('base64')
      if (preview) return { text: null, isCut: false, picture: null, preview: { mediaType, data, size } }
      return { text: null, isCut: false, picture: { mediaType, data } }
    }
    const { bytes, isCut } = await blobStart(part.path, entry.sha, MAX_READ)
    if (bytes.subarray(0, TEXT_CHECK).includes(0)) return { text: null, isCut: false, picture: null }
    const text = new TextDecoder().decode(bytes)
    // A cut file ends with its last whole line, also when the cut was in the middle of a letter.
    const end = text.lastIndexOf('\n')
    return { text: isCut && end > 0 ? text.slice(0, end + 1) : text, isCut, picture: null }
  }

  /**
   * Where the files and folders are that a chat of the task names, for its links, as `workspace.locate` says. What lies
   * in a folder of the task is looked for in the same tree as `files`, so that what git leaves out, like `.env`, is only
   * shown in Finder, and never opened in Vecdo.
   */
  async locate(id: string, paths: string[]): Promise<(Located | null)[]> {
    const workspace = this.#store.getWorkspace(id)
    const project = this.#store.getProject(workspace.projectId)
    const parts = workspace.archivedAt === null ? this.#parts(id) : []
    const shown = withRealPaths([
      ...parts.map(({ path }) => path),
      project.path,
      ...project.repositories,
      ...this.#store.sharedFoldersOf(id),
      ...this.#ownFolders,
    ])
    const trees = new Map<Part, Promise<string>>()
    const listings = new Map<string, Promise<Awaited<ReturnType<typeof listing>>>>()
    /** Where a file or folder is among the files of the task that `files` lists, `null` when it is not there. */
    const inTask = async (disk: string, real: string, kind: Located['kind']): Promise<Located['task']> => {
      // The deepest first, in case one folder is inside another: by the path as written, else as the system sees it.
      const deepest = parts.toSorted((a, b) => b.path.length - a.path.length)
      const found =
        deepest.map((part) => ({ part, folder: part.path, at: disk })).find((it) => isInside(it.folder, it.at)) ??
        deepest
          .map((part) => ({ part, folder: realOrNull(part.path) ?? part.path, at: real }))
          .find((it) => isInside(it.folder, it.at))
      if (!found) return null
      const { part } = found
      const path = relative(found.folder, found.at).split(sep).join('/')
      if (path === '') return kind === 'folder' ? { repository: part.repository, path } : null
      const tree = trees.get(part) ?? this.#treeOf(part)
      trees.set(part, tree)
      const above = posix.dirname(path) === '.' ? '' : posix.dirname(path)
      const key = `${part.path}\n${above}`
      const entries = listings.get(key) ?? tree.then((made) => listing(part.path, made, above)).catch(() => [])
      listings.set(key, entries)
      const entry = (await entries).find(({ name }) => name === posix.basename(path))
      // A link that git keeps is a file in the tree, also when it goes to a folder: that one is only shown in Finder.
      const listed = entry ? (entry.type === 'blob' ? 'file' : 'folder') : null
      return listed === kind ? { repository: part.repository, path } : null
    }
    /** Whether a path lies in one of the folders that links may show, also once its links are followed. */
    const isShown = (path: string) => shown.some((folder) => isInside(folder, path))
    return Promise.all(
      paths.map(async (written) => {
        const disk = wholePath(written, workspace.path)
        if (!disk || !isShown(disk)) return null
        // A link that an agent made does not lead out of them.
        const real = realOrNull(disk)
        const kind = real && isShown(real) ? kindOf(real) : null
        return real && kind ? { kind, disk, task: await inTask(disk, real, kind) } : null
      }),
    )
  }

  async #compare<T>(
    id: string,
    repository: string | undefined,
    work: (path: string, base: string, tree: string) => Promise<T>,
  ): Promise<T> {
    const part = this.#readable(id, repository)
    const origin = await this.#originOf(part)
    this.#fetch(origin)
    return work(part.path, await this.#baseOf(part, origin), await this.#treeOf(part))
  }

  /**
   * Where the changes of a task count from: where it started, or later, once the branch it goes into has its work. Like
   * after its pull request was merged and it went on from that branch: then the merged work is not a change any more.
   */
  async #baseOf({ path, base: start }: Part, origin: Origin): Promise<string> {
    // Workspaces of older versions did not keep where they started.
    let base = start ?? (await git(path, 'merge-base', 'HEAD', await git(origin.path, 'rev-parse', 'HEAD')))
    if (!origin.git) return base
    const targets = [
      ...(origin.branch ? [`refs/remotes/origin/${origin.branch}`, `refs/heads/${origin.branch}`] : []),
      'refs/remotes/origin/HEAD',
    ]
    for (const target of targets) {
      const meet = await git(path, 'merge-base', 'HEAD', target).catch(() => '')
      // Only later than where it started, never before.
      if (meet && meet !== base && (await isAncestor(path, base, meet))) base = meet
    }
    return base
  }

  /**
   * Brings the branch that the project, or another repository of it, is on up to date from the server now and then, in
   * the background, so that what was merged there leaves the changes of its tasks. Never asks for a password, and a
   * failure, like offline, changes nothing.
   */
  #fetch(origin: Origin): void {
    if (!origin.git || !origin.branch) return
    const last = this.#fetchedAt.get(origin.id) ?? 0
    if (Date.now() - last < FETCH_EVERY_MS) return
    this.#fetchedAt.set(origin.id, Date.now())
    const args = [...UNGUARDED_GIT, '-C', origin.path, 'fetch', '--quiet', '--no-tags', 'origin', origin.branch]
    exec(gitProgram(), args, { env: { ...process.env, ...serverEnv() }, timeout: 60_000 }).catch(() => {})
  }

  /** One at a time per project or other repository, because git locks the repository. */
  #alone<T>(queue: string, work: () => Promise<T>): Promise<T> {
    const before = this.#queue.get(queue) ?? Promise.resolve()
    const result = before.catch(() => {}).then(work)
    this.#queue.set(queue, result)
    return result
  }

  /**
   * The main chat a new task belongs to: the chat it was split off from, or the main chat that chat belongs to itself,
   * so that all the tasks of one piece of work are managed from one chat. A task that Vecdo Bot started is a main chat
   * of its own for what it splits off: the bot leads many pieces of work, and each keeps its tasks together. So is one
   * whose main chat someone else leads, like the only one of a main chat that the user handed over, or the only one
   * that they kept (`Store.handedOver`): what it splits off is of who leads it, and never goes past them to the other.
   */
  #leadOf(chatId: string | null): string | null {
    if (!chatId) return null
    const { id, leadChatId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    if (!leadChatId || leadChatId === this.#store.getBot().chatId) return chatId
    const main = this.#store.findChat(leadChatId)
    const ofBot = this.#store.handedOver()
    return main && ofBot.has(id) !== ofBot.has(main.workspaceId) ? chatId : leadChatId
  }

  async #create(params: Params<'workspace.create'>): Promise<Workspace> {
    const { id, projectId, name, from = null, branch = null } = params
    const existing = this.#store.findWorkspace(id)
    if (existing) return existing
    const project = await this.#noticeGit(this.#store.getProject(projectId))
    const leadChatId = this.#leadOf(params.leadChatId ?? null)
    if ((from || branch) && !project.git) {
      throw new RequestError('invalid', `${project.name} has no git, so it has no branches`)
    }
    if (from && branch)
      throw new RequestError('invalid', 'Start a new branch from a branch, or go on with one, not both')
    if (from) await localBranch(project, from)
    if (branch) await this.#free(project, branch)
    const folder = await this.#newFolder(project, name, { from, branch })
    return this.#store.addWorkspace({ ...{ id, projectId, name, leadChatId }, ...folder })
  }

  /** A new folder for a task of a project, on a new branch of its own, or on `branch`. In the queue of the project. */
  async #newFolder(
    project: Project,
    name: string,
    { from = null, branch = null }: { from?: string | null; branch?: string | null } = {},
  ): Promise<Pick<Workspace, 'path' | 'branch' | 'base' | 'copy'>> {
    // A folder without git starts as it is now.
    const history = project.git ? null : await this.#history(project)
    const source = history ?? project.path
    const start = branch
      ? ''
      : history
        ? await this.#snapshot(project, history, `Before ${name}`)
        : await this.#newestRef(project, from)
    const folder = join(this.#root, slug(project.name, 'project'))
    await mkdir(folder, { recursive: true })
    const taken = new Set((await git(source, 'branch', '--format=%(refname:short)')).split('\n'))
    // An archived or deleted task keeps the name of its folder, also when the folder and its branch are gone.
    const known = this.#store.workspacePaths()
    const short = slug(name, 'task')
    for (let n = 1; ; n++) {
      const unique = n === 1 ? short : `${short}-${n}`
      const own = `vecdo/${unique}`
      const path = join(realPath(folder), unique)
      if (existsSync(path) || known.has(path) || (!branch && taken.has(own))) continue
      if (branch) await git(source, 'worktree', 'add', '--quiet', path, branch)
      // Without an upstream, also when it starts from origin: the task's branch is its own, and a push never goes to main.
      else await git(source, 'worktree', 'add', '--quiet', '--no-track', '-b', own, path, start)
      const base = await git(path, 'rev-parse', 'HEAD')
      return { path, branch: branch ?? own, base, copy: !project.git }
    }
  }

  /**
   * Moves a task to another project, like a chat that was started in the wrong one, as the owner asked on 2026-12-23. Only
   * without work of its own, which belongs to the project it leaves. The new folder is made first, beside the old one, and
   * then the task changes over in one step, `changed`, in which no turn can start: a task never is without its folder, and
   * a message that comes meanwhile wins. Only then the old folder goes, with its branch, which has nothing of its own.
   * `null`: it is there already.
   */
  async move(
    id: string,
    projectId: string,
    changed: (from: Workspace, to: Workspace) => void,
  ): Promise<Workspace | null> {
    const from = this.#store.getWorkspace(id)
    if (from.projectId === projectId) return null
    this.#notBot(from)
    if (from.archivedAt !== null)
      throw new RequestError('invalid', `"${from.name}" is archived. Restore it first, then move it.`)
    if (from.automationId !== null)
      throw new RequestError('invalid', `"${from.name}" is a run of an automation, which stays in its project.`)
    this.#notBusy(from)
    const project = await this.#noticeGit(this.#store.getProject(projectId))
    await this.#withoutWork(from)
    if (project.git) await this.#fetchNewest(project, null, { reusePrefetch: true })
    const made = await this.#alone(projectId, () => this.#newFolder(project, from.name))
    const old = this.#allParts(from)
    let to: Workspace
    try {
      // Before the task changes over: after it, they would be those of a turn that has started there.
      await this.#leaving(from)
      // Something may have happened while the folder was made, like a message or a file from the user's editor.
      await this.#withoutWork(from)
      const now = this.#store.getWorkspace(id)
      if (now.projectId !== from.projectId || now.path !== from.path || now.archivedAt !== null)
        throw new RequestError('busy', `"${from.name}" was changed meanwhile. Try again.`)
      this.#notBusy(now)
      to = this.#store.moveWorkspace(id, { projectId, ...made })
    } catch (error) {
      await this.#discard({ ...from, projectId, ...made, repositories: [] })
      throw error
    }
    changed(from, to)
    await this.#leaveBehind(from, old).catch((error: unknown) => {
      // The task is in its new folder. What is left of the old one has no work, and a program may still hold it.
      console.error(`The folder that "${from.name}" left could not be removed`, error)
    })
    return to
  }

  /** Throws when a task has work of its own, which would be lost or stay behind when it goes to another project. */
  async #withoutWork(workspace: Workspace): Promise<void> {
    const left = await this.leftIn(workspace.id)
    const { name } = this.#store.getProject(workspace.projectId)
    const has = [
      ...(left.commits > 0 ? [`${left.commits} ${left.commits === 1 ? 'commit' : 'commits'}`] : []),
      ...(left.files > 0 ? [`${left.files} changed ${left.files === 1 ? 'file' : 'files'}`] : []),
      ...(left.onlyHere.length > 0 ? [`${left.onlyHere.slice(0, 3).join(', ')}, which only its folder has`] : []),
    ]
    if (!left.read)
      throw new RequestError(
        'invalid',
        `Vecdo could not read the folder of "${workspace.name}", so it stays in ${name}.`,
      )
    if (has.length > 0)
      throw new RequestError(
        'invalid',
        `"${workspace.name}" has work in ${name}: ${has.join(' and ')}. That belongs there, so the task stays. Start a new conversation in the other project instead.`,
      )
  }

  /** Takes back the folder that was made for a task which did not move after all. */
  async #discard(workspace: Workspace): Promise<void> {
    const { path, branch, base } = workspace
    const queue = workspace.projectId
    const part: Part = { repository: null, name: '', path, workspace, branch, base, queue }
    await this.#leaveBehind(workspace, [part]).catch((error: unknown) => console.error(`${path} is left over`, error))
  }

  /** Removes folders that a task has left without work, as when it is deleted, but the task and its notes stay. */
  async #leaveBehind(workspace: Workspace, parts: Part[]): Promise<void> {
    const kept = parts.map((part) => this.#keptAt(part))
    const going = parts.filter(({ path }) => existsSync(path) && this.#isOwnPlace(path))
    const aside = await this.#setAside(
      going.map(({ path, queue }) => ({ path, label: 'its old folder', queue })),
      { what: `The old folder of "${workspace.name}" cannot be removed now`, nothing: 'It has no work of the task.' },
    )
    for (const [n, part] of parts.entries()) {
      await this.#alone(part.queue, async () => {
        await this.#forgetFolder(part)
        await this.#backups.forget(kept[n] as Kept)
        await this.#deleteBranch(part)
      })
    }
    await removeAside(aside)
  }

  /**
   * Ensures `origin/<name>` is up to date when starting a new branch, outside `#alone(project.id)`. When `reusePrefetch`
   * is true, joins an in-flight `project.prefetch` or consumes a fresh prefetch once without waiting on the network.
   */
  async #fetchNewest(project: Project, from: string | null, { reusePrefetch = false } = {}): Promise<void> {
    const name = from ?? (await currentBranch(project.path))
    if (!name || name.startsWith('-')) return
    const repository = gitFolderOf(project.path)
    const key = `${repository}\0${name}`
    if (reusePrefetch) {
      const running = this.#fetchingBranch.get(key)
      if (running) {
        await waitUpTo(running, START_FETCH_MS)
        this.#prefetchedConsumed.set(key, ++this.#prefetchTick)
        this.#prefetchedAt.delete(key)
        return
      }
      const at = this.#prefetchedAt.get(key)
      if (at !== undefined && Date.now() - at < PREFETCH_FRESH_MS) {
        this.#prefetchedConsumed.set(key, ++this.#prefetchTick)
        this.#prefetchedAt.delete(key)
        return
      }
    }
    await this.#runBranchFetch(project, repository, name, key)
  }

  /**
   * Where the new branch of a task starts: the newest commit of `from`, or of the branch the folder of the project is on,
   * here or on the server, as the owner decided on 2026-12-09. A branch that is behind its copy on origin starts from
   * origin, like main after pull requests were merged on GitHub. One with commits that are not pushed yet starts from
   * here, so that none of the user's work is left out. Offline, without origin or on no branch, it starts from here.
   */
  async #newestRef(project: Project, from: string | null): Promise<string> {
    const here = from ? `refs/heads/${from}` : 'HEAD'
    const name = from ?? (await currentBranch(project.path))
    if (!name) return here
    const remote = `refs/remotes/origin/${name}`
    const known = await git(project.path, 'rev-parse', '--verify', '--quiet', `${remote}^{commit}`).catch(() => '')
    if (!known) return here
    return (await isAncestor(project.path, here, remote)) ? remote : here
  }

  /**
   * Deletes the local branches whose work is all in the main branch, when the user asks: those the menu of branches
   * shows as merged. The main branch, the branch the project is on and a branch that a folder or a task has stay. Each
   * goes only while it is where it was when it was found, and branches deleted on the server leave origin's list first.
   */
  async cleanBranches(projectId: string): Promise<string[]> {
    return this.#alone(projectId, async () => {
      const project = this.#store.getProject(projectId)
      if (!project.git) return []
      const prune = [...UNGUARDED_GIT, '-C', project.path, 'remote', 'prune', 'origin']
      await exec(gitProgram(), prune, { env: { ...process.env, ...serverEnv() }, timeout: 30_000 }).catch(() => {})
      const merged = (await this.#local(project)).filter(cleanable)
      const deleted: string[] = []
      for (const { name } of merged) {
        const ref = `refs/heads/${name}`
        const sha = await git(project.path, 'rev-parse', '--verify', '--quiet', ref).catch(() => '')
        if (!sha) continue
        // Only if it still points where it did, and the main branch still has all its work.
        const into = await mainOf(project.path)
        if (!into || !(await workIn(project.path, sha, into.ref))) continue
        await vecdoChanges(project.path, ref)
        if (
          await git(project.path, 'update-ref', '-d', ref, sha).then(
            () => true,
            () => false,
          )
        )
          deleted.push(name)
      }
      return deleted
    })
  }

  /** A local branch that no folder has checked out, so that a task can go on with it. */
  async #free(project: Project, branch: string): Promise<void> {
    await localBranch(project, branch)
    const found = (await this.#local(project, false)).find(({ name }) => name === branch)
    const folder = found?.checkedOutIn
    if (!folder) return
    if (!existsSync(folder)) {
      throw new RequestError(
        'busy',
        `${branch} is checked out in ${folder}, which is gone. Run "git worktree prune" in ${project.path} to free it.`,
      )
    }
    const task = this.#store.listWorkspaces(project.id).find(({ id }) => id === found.workspaceId)
    const where = task
      ? `the folder of the task "${task.name}"`
      : folder === project.path
        ? `${project.name} itself`
        : folder
    throw new RequestError('busy', `${branch} is checked out in ${where}. Git lets only one folder have a branch.`)
  }

  /** Vecdo's git folder for a folder without git, made the first time. Nothing in it is ever forgotten. */
  async #history(project: Project): Promise<string> {
    const history = join(this.#folders, `${project.id}.git`)
    if (existsSync(history)) {
      await keepPlain(history)
      return history
    }
    await mkdir(this.#folders, { recursive: true, mode: 0o700 })
    const unfinished = `${history}.new`
    rmSync(unfinished, { recursive: true, force: true })
    await exec(gitProgram(), [...UNGUARDED_GIT, 'init', '--quiet', '--bare', unfinished], { env: gitEnv() })
    const settings: [string, string][] = [
      // The files as they are, also on Windows, where git would change their line ends.
      ['core.autocrlf', 'false'],
      ['core.logAllRefUpdates', 'always'],
      ['gc.reflogExpire', 'never'],
      ['gc.reflogExpireUnreachable', 'never'],
    ]
    for (const [key, value] of settings) await git(unfinished, 'config', key, value)
    // Made without git's template folder (`UNGUARDED_GIT`), which would have made `info`.
    await mkdir(join(unfinished, 'info'), { recursive: true })
    writeFileSync(join(unfinished, 'info', 'exclude'), `${LEFT_OUT.join('\n')}\n`)
    renameSync(unfinished, history)
    // What it keeps of the folder, often large media, is not compressed.
    await keepPlain(history)
    return history
  }

  /** Keeps the folder as it is now, when it has changed since the last time. Returns that commit. */
  async #snapshot(project: Project, history: string, message: string): Promise<string> {
    // An index of its own, so that only changed files are read again.
    const folder = { ...US, GIT_DIR: history, GIT_WORK_TREE: project.path }
    const withIndex = { ...folder, GIT_INDEX_FILE: join(history, 'folder.index') }
    const run = async (args: string[], own = false) =>
      (
        await exec(gitProgram(), [...UNGUARDED_GIT, ...args], {
          cwd: project.path,
          env: gitEnv({ ...process.env, ...(own ? withIndex : folder) }),
        })
      ).stdout.trim()
    await addAll(project.path, withIndex)
    const tree = await run(['write-tree'], true)
    const last = await run(['rev-parse', '--verify', '--quiet', `refs/heads/${FOLDER}`]).catch(() => null)
    if (last && (await run(['rev-parse', `${last}^{tree}`])) === tree) return last
    const commit = await run(['commit-tree', tree, ...(last ? ['-p', last] : []), '-m', message])
    await vecdoChanges(history, `refs/heads/${FOLDER}`)
    await run(['update-ref', `refs/heads/${FOLDER}`, commit, ...(last ? [last] : [])])
    return commit
  }
}

/** What `leftIn` found in the folders of a task. */
export interface LeftInTask {
  /** It did something at all: a commit, or a change of a file. */
  changed: boolean
  /** Its commits whose work is not in the main branch. */
  commits: number
  /** The files it changed without a commit, or that the folder without git that it works on does not have like it. */
  files: number
  /** What only its folders have and no backup keeps, like `.env` or `data/`. */
  onlyHere: string[]
  /** All of its folders could be read. */
  read: boolean
}

/** The mode of a symbolic link in git. */
const LINK = '120000'

/** A file to write into the folder, `sha: null` to remove it. */
type Written = { path: string; sha: string | null; mode: string }

/** Why a file is not put into the place of a folder. */
const OTHER_FILES = 'a folder with other files is in its place'

/** Why a file of a task is not in the folder, or is still there, in words for the user. */
function whyNotWritten(error: unknown): string {
  const { code = '', syscall, message, cause } = error as NodeJS.ErrnoException
  if (cause) return `${whyNotWritten(cause)}. ${message}`
  if (['ENOSPC', 'EDQUOT'].includes(code)) return 'the disk is full'
  if (syscall === 'symlink' && ['EISDIR', 'ENOTSUP'].includes(code)) return 'it is a link, and this drive takes none'
  if (['ENOTEMPTY', 'EEXIST', 'EISDIR', 'ERR_FS_EISDIR'].includes(code)) return OTHER_FILES
  // Only when the link itself was refused: a program that holds what is there gives the same code when it is moved.
  if (isWindows && code === 'EPERM' && syscall === 'symlink') {
    return 'it is a link, and Windows lets only an administrator make one, or everybody once its Developer Mode is on'
  }
  if (HELD.includes(code)) return 'this computer does not allow it, or a program holds it'
  // Of what the system says, like "EROFS: read-only file system, open '/…'", only why: which file it is, stands before it.
  return syscall ? (message.split(', ')[0] ?? message) : message
}

/**
 * Whether every file and link in a folder and in the folders in it is one that `is` takes, by its path in it as git
 * writes it. Never through a link to a folder, as the `recursive` of Node goes.
 */
function everyFile(folder: string, is: (path: string) => boolean, inside = ''): boolean {
  return readdirSync(join(folder, inside), { withFileTypes: true }).every((entry) => {
    const path = `${inside}${entry.name}`
    return entry.isDirectory() ? everyFile(folder, is, `${path}/`) : is(path)
  })
}

/** What is at `file` on the disk itself. `undefined`: nothing, also when a file is where its folder would be. */
function lookAt(file: string) {
  try {
    return lstatSync(file, { bigint: true, throwIfNoEntry: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined
    throw error
  }
}

/** How a file was saved last. Not which one it is: some drives number their files anew. `undefined`: nothing is there. */
function markOf(file: string): string | undefined {
  const at = lookAt(file)
  return at && `${at.isSymbolicLink() ? 'link' : 'file'}:${at.size}:${at.mtimeNs}`
}

/** The marks of files of a folder, by their paths in it. */
const marksOf = (root: string, files: { path: string }[]) =>
  new Map(files.map(({ path }) => [path, markOf(resolve(root, path))]))

/** A path the same for all letters that a disk may take for one another, like `A.md` and `a.md`. */
const folded = (path: string) => path.normalize('NFC').toLowerCase().toUpperCase()

/**
 * Which file is at `path`: the same for two names of one file that differ only in their letters. Its number alone does
 * not tell it: some drives give none, or the same one to all empty files. `undefined`: nothing is there.
 */
function entryAt(root: string, path: string): string | undefined {
  const at = lookAt(resolve(root, path))
  return at && `${at.dev}:${at.ino} ${folded(path)}`
}

/** `path` in the letters that the disk has for it. */
function lettersAt(root: string, path: string): string {
  let real = ''
  for (const name of path.split('/')) {
    const names = readdirSync(join(root, real))
    real += `${real && '/'}${names.includes(name) ? name : (names.find((each) => folded(each) === folded(name)) ?? name)}`
  }
  return real
}

/**
 * Gives the file at `from` in `root` the letters of `to`, its other name, and the folders on the way too. `held` has
 * what could not be moved for the files before it, so that a folder that a program holds is tried only once.
 */
function inLettersOf(root: string, from: string, to: string, held: Map<string, unknown>): void {
  const old = from.split('/')
  let folder = root
  for (const [n, name] of to.split('/').entries()) {
    const before = join(folder, old[n] ?? name)
    if (held.has(before)) throw held.get(before)
    try {
      if (basename(before) !== name && !readdirSync(folder).includes(name)) renameOver(before, join(folder, name))
    } catch (error) {
      held.set(before, error)
      throw error
    }
    folder = join(folder, name)
  }
}

/** Where Vecdo's history of a folder keeps the last apply of a task. */
const applied = (workspaceId: string) => `refs/vecdo/applied/${workspaceId}`

/** The folder before and after the last apply, for each `time` that it was tried until all of it was there. */
const appliedAt = (workspaceId: string, time: number): [before: string, after: string] => {
  const more = time === 1 ? '' : `-${time}`
  return [`${applied(workspaceId)}/before${more}`, `${applied(workspaceId)}/after${more}`]
}

/** There while not all of the last apply is in the folder, or out of it again: the next one goes on with it. */
const unfinished = (workspaceId: string) => `${applied(workspaceId)}/unfinished`

/** A name for another repository that tasks change, the same each time, for its backups and what git locks. */
const keyOf = (repository: string) => `repository-${createHash('sha256').update(repository).digest('hex').slice(0, 16)}`

/** The copy of a folder without git that a task works in, whose files are kept without compression. */
const isPlain = ({ workspace, repository }: Pick<Part, 'workspace' | 'repository'>) => workspace.copy && !repository

/** A name of its own for each folder of a task, for files that are only there while it is read. */
const scratchOf = ({ workspace, repository }: Pick<Part, 'workspace' | 'repository'>) =>
  repository ? `${workspace.id}-${keyOf(repository).slice(-8)}` : workspace.id

/** Whether a folder below the top of a repository, by the folders on the way up alone, as without git. */
function isInRepository(folder: string): boolean {
  for (let up = dirname(folder); up !== dirname(up); up = dirname(up)) if (existsSync(join(up, '.git'))) return true
  return false
}

/**
 * Fails unless a task can have a branch of the folder: the top of a git repository with a commit. Agents can still read
 * a folder that is not.
 */
async function changeable(folder: string): Promise<void> {
  const top = await git(folder, 'rev-parse', '--show-toplevel').catch(() => null)
  if (top === null) {
    throw new RequestError('invalid', `${folder} has no git, so a task cannot change it. Agents can still read it.`)
  }
  if (real(top) !== real(folder)) {
    throw new RequestError(
      'invalid',
      `${folder} is inside the repository ${real(top)}. Add that one as another repository.`,
    )
  }
  await git(folder, 'rev-parse', '--verify', 'HEAD').catch(() => {
    throw new RequestError('invalid', `${folder} has no commit yet, so a task cannot have a branch of it.`)
  })
}

/**
 * What tools write in a folder while they only run tests or builds, which a reviewer may write too: the folders that git
 * ignores, like node_modules or .next, also before they are made, and the temporary files of pnpm. Never a file of the
 * code, and never an ignored file like .env.
 */
async function scratchIn(path: string): Promise<string[]> {
  const listed = await git(path, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z')
  const folders = listed.split('\0').filter((entry) => entry.endsWith('/'))
  const missing = BUILT.filter((name) => !existsSync(join(path, name)))
  // As folders, which a pattern like "dist/" needs. Exits with 1 when git ignores none of them.
  const asFolders = missing.map((name) => `${name}/`)
  const ignored = missing.length > 0 ? await git(path, 'check-ignore', ...asFolders).catch(() => '') : ''
  const names = [...folders, ...ignored.split('\n')].filter(Boolean).map((folder) => folder.replace(/\/$/, ''))
  return [...new Set(names)].map((name) => join(path, name)).concat(PNPM_TEMPORARY.map((name) => join(path, name)))
}

/**
 * The newest commit since `since` on the first-parent line of HEAD that another branch has as well, like main after the
 * task went forward to it. `null` when all of them are the task's own.
 */
async function newestElsewhere(path: string, since: string): Promise<string | null> {
  const own = await git(path, 'symbolic-ref', '--quiet', '--short', 'HEAD').catch(() => '')
  const line = await git(path, 'rev-list', '--first-parent', '--max-count=200', `${since}..HEAD`).catch(() => '')
  for (const commit of line.split('\n').filter(Boolean)) {
    const refs = await git(
      path,
      'for-each-ref',
      '--format=%(refname:short)',
      '--contains',
      commit,
      'refs/heads',
      'refs/remotes',
    )
      .then((listed) => listed.split('\n').filter(Boolean))
      .catch(() => [])
    if (refs.some((ref) => ref !== own && !ref.endsWith(`/${own}`))) return commit
  }
  return null
}

/** Whether a repository has a commit, from which a branch can start. */
const hasCommit = (repository: string) =>
  git(repository, 'rev-parse', '--verify', '--quiet', 'HEAD').then(
    () => true,
    () => false,
  )

/** `git init` of a folder without git, and a first commit of it as it is, with the user's own git name. */
async function initGit(project: Project): Promise<void> {
  const top = await git(project.path, 'rev-parse', '--show-toplevel').catch(() => null)
  if (top !== null && real(top) !== project.path) {
    throw new RequestError(
      'invalid',
      `${project.path} is inside the repository ${real(top)}. Add that one as a project instead.`,
    )
  }
  if (top === null) await git(project.path, 'init', '--quiet')
  // Packages and caches stay out, like in Vecdo's history of the folder, without a file in the folder.
  // Only in the git folder itself, never through a link, like one that an agent made in the place of `info`.
  const exclude = resolve(project.path, await git(project.path, 'rev-parse', '--git-path', 'info/exclude'))
  const gitFolder = dirname(dirname(exclude))
  const said = readOwn(exclude, gitFolder)
  if (!said.includes(LEFT_OUT_NOTE) && makeOwnFolder(dirname(exclude), gitFolder, { mode: 0o755 })) {
    const text = `${said}${said && !said.endsWith('\n') ? '\n' : ''}${LEFT_OUT_NOTE}\n${LEFT_OUT.join('\n')}\n`
    writeOwn(exclude, text, { root: gitFolder, mode: 0o644 })
  }
  if (await git(project.path, 'rev-parse', '--verify', '--quiet', 'HEAD').catch(() => null)) return
  await git(project.path, 'add', '--all')
  await git(project.path, 'commit', '--quiet', '--allow-empty', '-m', 'First commit').catch((error: Error) => {
    if (/identity unknown|tell me who you are|empty ident/i.test(error.message)) {
      throw new RequestError(
        'invalid',
        'Git does not know your name yet. Set it with: git config --global user.name "Your Name" and git config --global user.email you@example.com',
      )
    }
    throw error
  })
}

const LEFT_OUT_NOTE = '# Left out by Vecdo when it connected git, like in its own history of this folder'

/** The branch a folder of a repository is on, `null` when it is on none or is gone. */
async function currentBranch(folder: string): Promise<string | null> {
  return (await git(folder, 'symbolic-ref', '--short', '--quiet', 'HEAD').catch(() => '')) || null
}

/** The paths in `git status --porcelain -z`, with both names of a file that was renamed or copied. */
function notCommitted(status: string): string[] {
  const entries = status.split('\0')
  const paths: string[] = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index] ?? ''
    if (entry.length < 4) continue
    paths.push(entry.slice(3))
    if (/[RC]/.test(entry.slice(0, 2))) paths.push(entries[++index] ?? '')
  }
  return paths.filter(Boolean)
}

/** How many of what came to main a folder of a task lists at most, see `Behind`. */
const BEHIND_TITLES = 10
/** GitHub's own message of a merge of a pull request, whose next line is the title of the pull request. */
const PULL_MERGE = /^Merge pull request (#\d+) from /
/** Bitbucket's: "Merged in fix-redirect (pull request #16)", with the title on its next line as well. */
const BITBUCKET_MERGE = /^Merged in .+ \(pull request (#\d+)\)$/
/** GitLab's: "Merge branch 'fix-redirect' into 'main'", then the title of the merge request. */
const GITLAB_MERGE = /^Merge branch '.+' into '.+'$/
/** The last line of GitLab's message, with the number of the merge request: "See merge request me/shop!16". */
const GITLAB_REQUEST = /^See merge request \S*(!\d+)$/
/**
 * A line at the end of a message that says who and not what, in the form of a trailer of git: "Signed-off-by: …" of a
 * sign-off on GitHub, "Co-authored-by: …", "Approved-by: …" of Bitbucket, "Reviewed-by: …" of a template of GitLab.
 * Only one whose name ends with "-by": a title can have the form of a trailer too, like "fix: close the redirect" or
 * "SHOP-12: prices in kyat", which git itself reads as one.
 */
const BY_TRAILER = /^[a-z0-9-]*-by\s*:/i
/** What a commit without a message is called among what came to main. */
const NO_MESSAGE = '(no message)'

/**
 * What `behindOf` found for a folder, with the commits its HEAD and its main branch were at. While both are the same
 * commits, main has the same that the folder does not: the Changes are read after every tool of an agent and every
 * minute, and nothing of main is read again for it.
 */
const behindSeen = new Map<string, { at: string; behind: Behind }>()
/** How many folders `behindSeen` keeps: the ones that were read last. */
const BEHIND_SEEN = 200

/**
 * How many commits the main branch has that a folder of a task does not, `null` without a main branch, with what came to
 * main meanwhile: along main, so that a merged pull request is one, by its own title, and not again with its commits.
 * A merge of what the folder already has, like the task's own pull request after it was merged, brings nothing into it:
 * it is not among the titles and not counted with the rest, though git counts it.
 */
async function behindOf(path: string): Promise<Behind | null> {
  const into = await mainOf(path)
  if (!into) return null
  // One process says whether anything has moved: the commits that HEAD and main are at. A shallow repository can get
  // more of its history while both stay, so it is read every time.
  const said = await git(path, 'rev-parse', '--is-shallow-repository', 'HEAD^{commit}', `${into.ref}^{commit}`).catch(
    () => '',
  )
  const [shallow, head, main] = said.split('\n').map((line) => line.trim())
  if (!head || !main) return { branch: into.name, commits: 0 }
  const at = shallow === 'false' ? `${into.ref} ${head} ${main}` : null
  const seen = behindSeen.get(path)
  behindSeen.delete(path)
  if (at && seen?.at === at) {
    behindSeen.set(path, seen)
    return seen.behind
  }
  // By the commits themselves and not by their names, so that it is the answer for exactly these two. When git could
  // not say it, like when it could not be started, nothing is kept, and the next read asks again.
  const found = await behindBetween(path, into.name, head, main).catch(() => null)
  if (!found) return { branch: into.name, commits: 0 }
  if (at && found.whole) behindSeen.set(path, { at, behind: found.behind })
  for (const oldest of behindSeen.keys()) {
    if (behindSeen.size <= BEHIND_SEEN) break
    behindSeen.delete(oldest)
  }
  return found.behind
}

/**
 * What the commit `main` of the branch `branch` has that the commit `head` does not, see `behindOf`. `whole` unless git
 * could not give the messages that the titles are in: the commits are counted then all the same, each by its subject,
 * and the next read asks for the titles again.
 */
async function behindBetween(
  path: string,
  branch: string,
  head: string,
  main: string,
): Promise<{ behind: Behind; whole: boolean }> {
  const missing = `${head}..${main}`
  // All of them, and those along main, each with the commits it merged and, after a tab, its subject. No signature is
  // checked, which `log.showSignature` of the user would do for every commit.
  const [all, along] = await Promise.all([
    git(path, 'rev-list', missing, '--'),
    git(path, 'log', '--first-parent', '--no-show-signature', '--format=%H %P%x09%s', missing, '--'),
  ])
  const missed = new Set(all.split('\n').filter(Boolean))
  if (missed.size === 0) return { behind: { branch, commits: 0 }, whole: true }
  // A merge brings something when the folder does not have all that it merged: what it has is not among the missing.
  const brought = along
    .split('\n')
    .map((line) => {
      const [commits = '', ...subject] = line.split('\t')
      const [hash = '', , ...merged] = commits.trim().split(' ')
      return { hash, merged, subject: subject.join('\t') }
    })
    .filter(({ hash, merged }) => hash && (merged.length === 0 || merged.some((commit) => missed.has(commit))))
  const listed = brought.slice(0, BEHIND_TITLES)
  const titles = await titlesOf(
    path,
    listed.map(({ hash }) => hash),
  ).catch(() => null)
  return {
    behind: {
      branch,
      commits: missed.size,
      titles: titles ?? listed.map(({ subject }) => subject.trim() || NO_MESSAGE),
      more: brought.length - listed.length,
    },
    whole: titles !== null,
  }
}

/**
 * What commits along main brought: each its subject. A merge of a pull request with GitHub's own message, "Merge pull
 * request #16 from me/fix-redirect", has the title of the pull request on its next line, which comes with its number
 * instead; the same goes for Bitbucket's own message and for GitLab's, whose merge request is "!16". Where such a
 * message has no title, like one that is only who signed it off, a pull request of GitHub is called by its branch, with
 * its number, and the others say their subject. Any other merge says what it brought in its subject, like the title of
 * the pull request where a repository chose that, and its next lines may be a description.
 */
async function titlesOf(path: string, commits: string[]): Promise<string[]> {
  if (commits.length === 0) return []
  // One commit a record, apart by NUL, which no message can hold: its hash, its subject and the rest of its message.
  const format = '--format=%H%n%s%n%b'
  const shown = await git(path, 'show', '-s', '--no-show-signature', '-z', format, ...commits, '--')
  const messages = new Map<string, { subject: string; body: string[] }>()
  for (const record of shown.split('\0')) {
    const [hash = '', subject = '', ...body] = record.replace(/^\n/, '').split('\n')
    if (hash.trim()) messages.set(hash.trim(), { subject, body })
  }
  return commits.map((hash) => {
    const { subject = '', body = [] } = messages.get(hash) ?? {}
    // Only GitLab's own message names its merge request: a merge by hand has the same subject.
    const request = GITLAB_MERGE.test(subject)
      ? body.flatMap((line) => GITLAB_REQUEST.exec(line.trim())?.[1] ?? []).at(-1)
      : undefined
    const github = PULL_MERGE.exec(subject)?.[1]
    const pull = github ?? BITBUCKET_MERGE.exec(subject)?.[1] ?? request
    if (!pull) return subject.trim() || NO_MESSAGE
    const title = titleIn(body.filter((line) => !request || !GITLAB_REQUEST.test(line.trim())))
    if (title) return `${title} (${pull})`
    const branch = github ? pullBranch(subject) : null
    return branch ? `${branch} (${pull})` : subject.trim() || NO_MESSAGE
  })
}

/**
 * The title in what follows the subject of a host's own message of a merge: its first line that says what came. Not a
 * line of its last paragraph that says who, see `BY_TRAILER`, nor the next lines of that one, which begin with a space
 * and go on with it. `undefined` when it has no such line: nothing, or only who signed it off, approved it or wrote it.
 */
function titleIn(body: string[]): string | undefined {
  let end = body.length
  while (end > 0 && !body[end - 1]?.trim()) end--
  let last = end
  while (last > 0 && body[last - 1]?.trim()) last--
  let who = false
  for (const [index, line] of body.slice(0, end).entries()) {
    if (!line.trim()) continue
    who = index >= last && (BY_TRAILER.test(line) || (who && /^\s/.test(line)))
    if (!who) return line.trim()
  }
  return undefined
}

/**
 * The branch of a pull request in GitHub's own message of its merge, "… from me/fix-redirect": what is after its last
 * slash, so without its owner. `null` when the message does not end with one.
 */
function pullBranch(subject: string): string | null {
  const from = subject.trim().replace(PULL_MERGE, '')
  return /\s/.test(from) ? null : from.split('/').at(-1) || null
}

/**
 * The main branch of a repository, which tasks go into: the default branch of origin when it has one, else main or
 * master, on origin first. `null` when there is none of these.
 */
export async function mainOf(path: string): Promise<{ name: string; ref: string } | null> {
  const head = await git(path, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD').catch(() => '')
  if (head.startsWith('refs/remotes/origin/')) return { name: head.slice('refs/remotes/origin/'.length), ref: head }
  for (const name of ['main', 'master']) {
    for (const ref of [`refs/remotes/origin/${name}`, `refs/heads/${name}`]) {
      if (await git(path, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`).catch(() => '')) return { name, ref }
    }
  }
  return null
}

/** Fails unless the project has this local branch. */
async function localBranch(project: Project, name: string): Promise<void> {
  const valid = await git(project.path, 'check-ref-format', '--branch', name).catch(() => null)
  const commit =
    valid &&
    (await git(project.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}^{commit}`).catch(() => null))
  if (!commit) throw new RequestError('not_found', `${project.name} has no branch ${name}`)
}

/** A path inside a task without "./" and a slash at the end, "" for its top. Never one outside of it. */
function inTask(path = ''): string {
  const normal = posix.normalize(`./${path}`).replace(/\/+$/, '')
  if (path.startsWith('/') || normal === '..' || normal.startsWith('../')) {
    throw new RequestError('invalid', `${path} is not in the task`)
  }
  return normal === '.' ? '' : normal
}

/** What is in one folder of a tree. The folder is named as an object, so no pattern of git applies to it. */
async function listing(cwd: string, tree: string, folder: string) {
  const raw = await git(cwd, 'ls-tree', '-z', `${tree}:${folder}`).catch(() => {
    throw new RequestError('not_found', `The task has no folder ${folder}`)
  })
  return raw.split('\0').flatMap((entry) => {
    const [, mode = '', type = '', sha = '', name = ''] = /^(\d+) (\w+) (\w+)\t(.*)$/s.exec(entry) ?? []
    return name ? [{ mode, type, sha, name }] : []
  })
}

/** The beginning of a file in git, at most `max` bytes, and whether there is more. A large file is not read to its end. */
/**
 * The start of what a git command prints, as text of at most `max` letters: git stops when that much is there, so a
 * patch of a whole merge is never read into memory. `isCut` when there was more.
 */
async function gitStart(
  cwd: string,
  args: string[],
  max: number,
  env: Record<string, string> = {},
): Promise<{ text: string; isCut: boolean }> {
  // A letter may take up to four bytes.
  const { bytes, isCut } = await outputStart(cwd, args, max * 4, undefined, env)
  const text = bytes.toString('utf8')
  if (!isCut && text.length <= max) return { text: text.trimEnd(), isCut: false }
  return { text: text.slice(0, max), isCut: true }
}

function blobStart(cwd: string, sha: string, max: number): Promise<{ bytes: Buffer; isCut: boolean }> {
  return outputStart(cwd, ['cat-file', 'blob', sha], max, `git could not read ${sha}`)
}

/** The first `max` bytes of what a git command prints. It is stopped once that much is there. */
function outputStart(
  cwd: string,
  args: string[],
  max: number,
  problem = `git ${args[0]} failed`,
  env: Record<string, string> = {},
): Promise<{ bytes: Buffer; isCut: boolean }> {
  return new Promise((done, failed) => {
    const child = spawn(gitProgram(), [...unguardedGit(cwd), ...args], {
      env: { ...gitEnv(), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const said: Buffer[] = []
    child.stderr.on('data', (chunk: Buffer) => {
      if (said.length < 20) said.push(chunk)
    })
    const chunks: Buffer[] = []
    let size = 0
    child.stdout.on('data', (chunk: Buffer) => {
      if (size > max) return
      chunks.push(chunk)
      size += chunk.length
      if (size > max) child.kill()
    })
    child.on('error', failed)
    child.on('close', (code) => {
      const error = Buffer.concat(said).toString('utf8').trim()
      if (code !== 0 && size <= max) failed(new RequestError('internal', error || problem))
      else done({ bytes: Buffer.concat(chunks).subarray(0, max), isCut: size > max })
    })
  })
}

/** The files of a tree, from `git ls-tree -r -z`. */
function filesOf(listing: string): Map<string, { mode: string; sha: string }> {
  const files = new Map<string, { mode: string; sha: string }>()
  for (const entry of listing.split('\0')) {
    const [, mode = '', sha = '', path = ''] = /^(\d+) \w+ (\w+)\t(.*)$/s.exec(entry) ?? []
    if (path) files.set(path, { mode, sha })
  }
  return files
}

/**
 * What an apply changed in the folder, in each time that it was tried. Where the next time found a file as the one
 * before had left it, it counts from before both. Where the user had changed it in between, only the later one counts,
 * so that they get back what they wrote.
 */
async function changesOf(history: string, times: { before: string; after: string }[]) {
  const changes = new Map<string, ReturnType<typeof diffOf>[number]>()
  for (const { before, after } of times) {
    for (const change of diffOf(await git(history, 'diff-tree', '-r', '-z', '--no-renames', before, after))) {
      const earlier = changes.get(change.path)
      const goesOn = earlier?.sha === change.before
      changes.set(
        change.path,
        earlier && goesOn ? { ...change, before: earlier.before, beforeMode: earlier.beforeMode } : change,
      )
    }
  }
  // What came back to what it was before is no change.
  return [...changes.values()].filter(({ before, sha, beforeMode, mode }) => before !== sha || beforeMode !== mode)
}

/**
 * What of `wanted` goes into the folder: a file that is there as it was (`from`), or of which the user said so (`keep`),
 * gets what is in `sha`. `conflicts`: what the user has to choose, because they changed it as well.
 *
 * What Vecdo's history of the folder does not have is looked up on the disk, or it would be lost without a word: a file
 * that .gitignore leaves out, or on a disk that takes `A.md` for `a.md`, one in other letters. git goes on there with the
 * letters that it knew first, so of two names of one file only the one that the disk has counts as there. `over`: what
 * only the disk has and is written over or removed.
 */
async function chosen(
  history: string,
  root: string,
  inFolder: Map<string, { sha: string }>,
  wanted: (Written & { from: string | null })[],
  keep: Record<string, 'folder' | 'task' | 'before'>,
): Promise<{ take: Written[]; conflicts: string[]; over: string[] }> {
  const take: Written[] = []
  const conflicts: string[] = []
  const over: string[] = []
  const goes = wanted.filter(({ sha }) => sha === null)
  const comes = wanted.filter(({ sha }) => sha !== null)
  // The new name of a file that gets other letters, by what is on the disk under both.
  const renamed = new Map(goes.length > 0 ? comes.map((file) => [entryAt(root, file.path), file]) : [])
  const going = new Set<string>()
  for (const { path, from, sha, mode } of [...goes, ...comes]) {
    const entry = entryAt(root, path)
    const other = sha === null && entry ? renamed.get(entry) : undefined
    let folder = inFolder.get(path)?.sha ?? null
    let unkept = false
    if (entry && going.has(entry)) folder = from
    else if (other && lettersAt(root, path) !== path) folder = null
    else if (entry && folder === null) {
      folder = (await unkeptAt(history, root, path))?.sha ?? null
      unkept = folder !== null
    }
    if (folder === sha || keep[path] === 'folder') continue // as it should be already, or as the user wants it
    // What Vecdo wrote itself under the old name, when that could not get the new letters, is no change of the user.
    if (folder !== from && folder !== other?.sha && !keep[path]) {
      conflicts.push(path)
      continue
    }
    take.push({ path, sha, mode })
    if (sha === null && entry) going.add(entry)
    if (unkept) over.push(path)
  }
  return { take, conflicts: conflicts.sort(), over }
}

/** The file or link itself that stands at `path` in the folder, as git keeps it. `write`: also into the history. */
async function unkeptAt(history: string, root: string, path: string, write = false) {
  const file = resolve(root, path)
  const kind = isOwnFolder(dirname(file), root) ? lstatSync(file, { throwIfNoEntry: false }) : undefined
  const args = ['hash-object', ...(write ? ['-w'] : [])]
  if (kind?.isSymbolicLink()) {
    const sha = await gitWith(history, [...args, '--stdin'], readlinkSync(file).replaceAll(sep, '/'))
    return { path, mode: LINK, sha: sha.trim() }
  }
  if (!kind?.isFile()) return null
  const mode = kind.mode & 0o100 ? '100755' : '100644'
  return { path, mode, sha: await git(history, ...args, '--no-filters', '--', file) }
}

/** `commit` of the history with `files` in it, and without the ones whose `sha` is `null`. */
async function commitWith(history: string, commit: string, files: Written[]): Promise<string> {
  if (files.length === 0) return commit
  const index = { GIT_INDEX_FILE: join(history, 'with.index') }
  await gitWith(history, ['read-tree', commit], '', index)
  // What goes first, so that a file can come where a folder was.
  const lines = files
    .toSorted((a, b) => Number(a.sha !== null) - Number(b.sha !== null))
    .map(({ path, sha, mode }) => `${sha ? `${mode} ${sha}` : `0 ${'0'.repeat(40)}`}\t${path}\0`)
  await gitWith(history, ['update-index', '-z', '--index-info'], lines.join(''), index)
  const tree = (await gitWith(history, ['write-tree'], '', index)).trim()
  return (await gitWith(history, ['commit-tree', tree, '-p', commit], 'The folder with what a task did', US)).trim()
}

/** Sets refs of Vecdo in its history of a folder, or removes them (`null`): all of them or none. */
async function setRefs(history: string, refs: Map<string, string | null>): Promise<void> {
  if (refs.size === 0) return
  await vecdoChanges(history, ...refs.keys())
  const lines = [...refs].map(([ref, commit]) => (commit ? `update ${ref} ${commit}\n` : `delete ${ref}\n`))
  await gitWith(history, ['update-ref', '--stdin'], lines.join(''))
}

/** The files that differ between two trees, from `git diff-tree -r -z --no-renames`. `null`: it is not there. */
function diffOf(raw: string) {
  const words = raw.split('\0')
  const changes: { path: string; beforeMode: string; mode: string; before: string | null; sha: string | null }[] = []
  for (let n = 0; n < words.length - 1; n += 2) {
    const [, beforeMode = '', mode = '', before = '', sha = ''] =
      /^:(\d+) (\d+) (\w+) (\w+) /.exec(words[n] ?? '') ?? []
    const path = words[n + 1] ?? ''
    if (!path) continue
    changes.push({
      path,
      beforeMode,
      mode,
      before: NONE.test(before) ? null : before,
      sha: NONE.test(sha) ? null : sha,
    })
  }
  return changes
}

/** The branches of origin, as far as the last fetch knows. */
async function remotesOf(path: string): Promise<Set<string>> {
  const listed = await git(path, 'for-each-ref', '--format=%(refname)', 'refs/remotes/origin/')
  return new Set(listed.split('\n').filter(Boolean))
}

/**
 * A merged branch that "branch.cleanup" deletes: neither the project, another folder nor a task has it, so it has
 * nothing to sync either.
 */
const cleanable = (branch: Pick<Local, 'merged' | 'current' | 'checkedOutIn' | 'workspaceId'>) =>
  branch.merged && !branch.current && branch.checkedOutIn === null && branch.workspaceId === null

/** Whether commit `older` is in the history of `newer`. */
async function isAncestor(cwd: string, older: string, newer: string): Promise<boolean> {
  return Promise.resolve()
    .then(() =>
      exec(gitProgram(), [...unguardedGit(cwd), 'merge-base', '--is-ancestor', older, newer], { env: gitEnv() }),
    )
    .then(
      () => true,
      () => false,
    )
}

/**
 * Whether `into` has everything that `commit` changes since they parted, like after a merge that squashed its commits
 * into one: merging it in would change nothing. Lines that both changed in another way are not "everything".
 */
async function contentIn(cwd: string, commit: string, into: string): Promise<boolean> {
  const args = ['merge-tree', '--write-tree', '--no-messages', into, commit]
  const merged = await Promise.resolve()
    .then(() => exec(gitProgram(), [...unguardedGit(cwd), ...args], { env: gitEnv() }))
    .then(
      ({ stdout }) => stdout.split('\n')[0]?.trim() ?? '',
      () => '', // lines that both changed, or histories without a common commit
    )
  return merged !== '' && merged === (await git(cwd, 'rev-parse', `${into}^{tree}`).catch(() => null))
}

/**
 * What only a folder of a task has and no backup keeps: files that git ignores, like .env or a folder of data, and no
 * install or build makes again. Not those that are the same in the folder the task came from, like a copied .env, nor
 * links. Archiving a task keeps everything else.
 */
async function onlyHereOf(path: string, source: string): Promise<string[]> {
  const args = ['--no-optional-locks', 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']
  const listed = (await git(path, ...args)).split('\0').filter(Boolean)
  return listed.filter((entry) => {
    const name = entry.replace(/\/$/, '')
    if (name.split('/').some((folder) => MADE_AGAIN.has(folder)) || name.endsWith('.tsbuildinfo')) return false
    const here = lstatSync(join(path, name), { throwIfNoEntry: false })
    if (!here || here.isSymbolicLink()) return false
    if (here.isDirectory()) return readdirSync(join(path, name)).length > 0
    if (!here.isFile()) return false // a socket or a pipe keeps nothing
    const there = lstatSync(join(source, name), { throwIfNoEntry: false })
    if (!there?.isFile() || there.size !== here.size || here.size > COMPARED_BYTES) return true
    return !readFileSync(join(path, name)).equals(readFileSync(join(source, name)))
  })
}

/** Whether `into` has all the work of a commit: in its history, or all that it changes, see `contentIn`. */
async function workIn(cwd: string, commit: string, into: string): Promise<boolean> {
  return (await isAncestor(cwd, commit, into)) || contentIn(cwd, commit, into)
}

/** `work` for each item, at most `width` at a time, with the results in the order of the items. */
async function eachLimited<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await work(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker))
  return results
}

/**
 * The name of the server of a repository from its address, like "GitHub" for https://github.com/me/shop.git or
 * git@github.com:me/shop.git, else its host, and "origin" for a folder.
 */
export function serverOf(address: string): string {
  const host = (/^[\w+.-]+:\/\/(?:[^@/]+@)?([^/:]+)/.exec(address) ??
    /^(?:[^@/\s]+@)?([^/:\s]+):(?!\/)/.exec(address))?.[1]
  // A folder of this computer, also one of Windows like C:\Users\me\shop.git, whose drive is no server.
  if (!host || address.startsWith('file:') || /^[a-z]:[\\/]/i.test(address)) return 'origin'
  const known: [string, string][] = [
    ['github.com', 'GitHub'],
    ['gitlab.com', 'GitLab'],
    ['bitbucket.org', 'Bitbucket'],
    ['codeberg.org', 'Codeberg'],
  ]
  const lower = host.toLowerCase()
  return known.find(([domain]) => lower === domain || lower.endsWith(`.${domain}`))?.[1] ?? lower
}

/**
 * Why a fetch failed, from what git said: the line that tells it, without a password that the address of the server
 * may hold.
 */
export function fetchProblem(error: unknown): Pick<BranchSync, 'problem' | 'said'> {
  const { stderr, killed, message } = error as { stderr?: string; killed?: boolean; message?: string }
  if (killed) return { problem: 'offline', said: `The server did not answer within ${SYNC_FETCH_MS / 1000} seconds.` }
  const text = stderr?.trim() || message || String(error)
  const problem = NEEDS_LOGIN.test(text) ? 'login' : UNREACHABLE.test(text) ? 'offline' : 'failed'
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const telling =
    problem === 'failed'
      ? undefined
      : lines.find((line) => (problem === 'login' ? NEEDS_LOGIN : UNREACHABLE).test(line))
  const line = telling ?? lines.findLast((l) => /^(fatal|error):/i.test(l)) ?? lines.at(-1) ?? ''
  const said = line
    .replace(/^(fatal|error):\s*/i, '')
    .replace(/\/\/[^/\s@]+@/g, '//')
    .slice(0, 300)
  return { problem, said }
}

/** The content of a file in a git folder, as it is, also when it is not text. */
async function blob(gitDir: string, sha: string): Promise<Buffer> {
  const { stdout } = await exec(gitProgram(), [...unguardedGit(gitDir), 'cat-file', 'blob', sha], {
    env: gitEnv(),
    encoding: 'buffer',
    maxBuffer: 1024 * 1024 * 1024,
  })
  return stdout
}

function real(path: string): string {
  try {
    return realPath(path)
  } catch {
    return path
  }
}

/** A short name of whole words that is safe in paths and branches. Names in other scripts become the fallback. */
export function slug(name: string, fallback: string): string {
  const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? []
  let short = words[0]?.slice(0, SLUG_LENGTH) ?? fallback
  for (const word of words.slice(1)) {
    if (short.length + 1 + word.length > SLUG_LENGTH) break
    short += `-${word}`
  }
  return short
}

/**
 * The git folder of the repository of a folder, the same for all its worktrees, so that two projects of one repository
 * share one fetch. Read from the disk at once, without git.
 */
function gitFolderOf(folder: string): string {
  try {
    const dotGit = join(folder, '.git')
    return statSync(dotGit).isDirectory() ? realPath(dotGit) : gitCommonDir(folder)
  } catch {
    return real(folder)
  }
}

/** The repository folder that holds the commits of a worktree. Agents need to write there to commit. */
export function gitCommonDir(worktree: string): string {
  try {
    // Only from files themselves, in a worktree and from an admin folder that are no links: something in the guard may
    // have put a link in their place in an earlier turn, which would lead to another folder, like the data folder of the
    // engine, that the guard would then open (the reviews of 2026-12-10 and 2026-12-11).
    if (!isWhereItShouldBe(worktree)) throw new Error('it is not where it should be')
    const read = (file: string) => {
      const text = readItself(file, { limit: 64 * 1024 })
      if (!text) throw new Error(`${file} is no file`)
      return text.toString('utf8').trim()
    }
    const gitDir = resolve(worktree, read(join(worktree, '.git')).replace(/^gitdir: /, ''))
    if (!lstatSync(gitDir).isDirectory()) throw new Error(`${gitDir} is no folder`)
    return realPath(resolve(gitDir, read(join(gitDir, 'commondir'))))
  } catch (error) {
    throw new RequestError('not_found', `The project of ${worktree} was moved or deleted (${(error as Error).message})`)
  }
}

/** Awaits `promise` for up to `ms` and cancels the fallback timer immediately when `promise` settles first. */
async function waitUpTo<T>(promise: Promise<T>, ms: number): Promise<'done' | 'timeout'> {
  const ac = new AbortController()
  try {
    return await Promise.race([
      promise.then(
        () => 'done' as const,
        () => 'done' as const,
      ),
      sleep(ms, 'timeout' as const, { signal: ac.signal }).catch(() => 'done' as const),
    ])
  } finally {
    ac.abort()
  }
}

const STATUSES: Record<string, FileChange['status']> = { A: 'added', D: 'deleted', R: 'renamed', C: 'added' }

/** Reads what `git diff --name-status -z` and `--numstat -z` print. */
export function changesIn(statuses: string, counts: string): FileChange[] {
  const lines = new Map<string, { added: number | null; removed: number | null }>()
  const words = counts.split('\0')
  for (let n = 0; n < words.length; n++) {
    const [, added = '', removed = '', path = ''] = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(words[n] ?? '') ?? []
    if (!added) continue
    // A renamed file comes with both paths after it.
    if (!path) n += 2
    const name = path || words[n] || ''
    const count = (value: string) => (value === '-' ? null : Number(value))
    lines.set(name, { added: count(added), removed: count(removed) })
  }
  const changes: FileChange[] = []
  const fields = statuses.split('\0')
  for (let n = 0; n < fields.length - 1; n++) {
    const letter = fields[n]?.[0] ?? ''
    const isRename = letter === 'R' || letter === 'C'
    const from = isRename ? (fields[++n] ?? null) : null
    const path = fields[++n] ?? ''
    const status = STATUSES[letter] ?? 'modified'
    changes.push({
      path,
      status,
      from: letter === 'R' ? from : null,
      ...(lines.get(path) ?? { added: null, removed: null }),
    })
  }
  return changes
}
