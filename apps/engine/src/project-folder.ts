import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, parse } from 'node:path'
import { promisify } from 'node:util'
import { CardRefused } from './cards/kind.ts'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { realOrNull } from './locate.ts'
import { isWindows } from './platform.ts'
import { execFile } from './processes.ts'
import { areHarmless } from './repository-settings.ts'
import { holdsSecrets, isSecretPath } from './secret-paths.ts'
import type { Store } from './store.ts'
import { inLine, withoutUnseen } from './vecdo-bot-lines.ts'

// What a folder of this computer is that becomes a project with a card (`cards/add-project.ts`): whether it may be one,
// and what the card says of it. It refuses more than the app does when the user picks a folder themselves, because here
// a program named it: what it refuses, the user can still add by hand. Nothing here writes into the folder or starts a
// program that is named in it, and git only reads, without hooks.

const exec = promisify(execFile)
const GIT_WAITS_MS = 15_000

// ---- Which folder it is ----

/**
 * Which folder a path leads to, whatever its capitals or the links on the way: the disk and the number of the folder on
 * it. `null` when it is not there.
 */
export function folderAt(path: string): string | null {
  try {
    const { dev, ino } = statSync(path, { bigint: true })
    return `${dev}:${ino}`
  } catch {
    return null
  }
}

/** The path as the disk writes it, with its links resolved and its own capitals. `null` when it is not there. */
export function onDisk(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    return null
  }
}

/** A real path and all folders above it, from itself up. */
function wayUp(path: string): string[] {
  const above = dirname(path)
  return above === path ? [path] : [path, ...wayUp(above)]
}

/** The place of a real path among others, compared by which folders they are. */
function around(path: string) {
  const way = wayUp(path).map((folder) => ({ folder, id: folderAt(folder) }))
  const own = way[0]?.id ?? null
  const isIn = (place: string) => {
    const id = folderAt(place)
    return id !== null && way.some((step) => step.id === id)
  }
  return {
    isIn,
    isIt: (place: string) => own !== null && folderAt(place) === own,
    holds: (place: string) => {
      const real = realOrNull(place)
      return own !== null && real !== null && wayUp(real).some((folder) => folderAt(folder) === own)
    },
    /** The name of the folder right in `place` that leads here, `null` when this is not in it. */
    nameIn: (place: string) => {
      const id = folderAt(place)
      const at = id === null ? -1 : way.findIndex((step) => step.id === id)
      return at > 0 ? basename(way[at - 1]?.folder ?? '') : null
    },
  }
}

// ---- The places that are no project ----

/** A place that is no project, with all in it but what is in `but`. */
interface Closed {
  path: string
  but?: string[]
}

/** The places of this computer that no card adds. */
export interface Places {
  home: string
  /** The folder with the data of Vecdo. */
  data: string
  /** Closed with all in them. */
  inside: Closed[]
  /** Closed themselves, while the folders in them may be projects. */
  itself: string[]
}

/** In /var of Linux, where people keep their work: sites, and on Fedora also what is elsewhere in /srv, /mnt and /opt. */
const OPEN_VAR = ['/var/www', '/var/srv', '/var/mnt', '/var/opt']

/** Where programs of the system are, and what they write. Not /srv or /opt, where people keep their work. */
function systemPlaces(): Closed[] {
  const all = (...paths: (string | undefined)[]) => paths.flatMap((path) => (path ? [{ path }] : []))
  if (isWindows) {
    const { SystemRoot, ProgramFiles, ProgramData } = process.env
    return all(SystemRoot, ProgramFiles, process.env['ProgramFiles(x86)'], ProgramData)
  }
  const both = all('/bin', '/sbin', '/usr', '/etc', '/dev', '/tmp', '/var/tmp')
  if (process.platform === 'darwin') return [...both, ...all('/System', '/Library', '/private', '/cores')]
  return [
    ...both,
    ...all('/boot', '/lib', '/lib64', '/proc', '/sys'),
    // Where the disks are that the user plugs in.
    { path: '/run', but: ['/run/media'] },
    { path: '/var', but: OPEN_VAR },
  ]
}

export function placesOf(data: string, home = homedir()): Places {
  const inHome = (...names: string[]) => names.map((name) => join(home, name))
  const library = join(home, 'Library')
  const clouds = [join(library, 'Mobile Documents'), join(library, 'CloudStorage')]
  return {
    ...{ home, data },
    inside: [...systemPlaces(), { path: tmpdir() }, { path: library, but: clouds }, { path: join(home, 'AppData') }],
    itself: [
      ...inHome('Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public', 'Videos', 'Applications'),
      ...clouds,
      join(library, 'Mobile Documents', 'com~apple~CloudDocs'),
      ...(isWindows ? [] : ['/Applications', '/Volumes', '/Users', '/Users/Shared', '/home', '/opt', '/srv', '/mnt']),
      ...(isWindows ? [] : ['/media', '/run/media', ...OPEN_VAR]),
    ],
  }
}

/** Whether a folder is an app of macOS, and not only one that is called like a site, `shop.app`. */
const isApp = (folder: string) =>
  /\.app$/i.test(folder) &&
  (dirname(folder) === '/Applications' || ['Contents', 'Wrapper'].some((name) => existsSync(join(folder, name))))

/**
 * Whether a real path is a folder for many things and not that of one project: `all`, like the home folder or a whole
 * disk, or `many`, like Downloads.
 */
export function manyAt(path: string, places: Places): 'all' | 'many' | null {
  const here = around(path)
  if (here.isIt(parse(path).root) || here.holds(places.home)) return 'all'
  return places.itself.some(here.isIt) ? 'many' : null
}

/** Why a real path is no place for a project, `null` when it may be one. */
export function closedPlace(path: string, places: Places, store: Pick<Store, 'listAccounts'>): string | null {
  const here = around(path)
  const many = manyAt(path, places)
  if (many === 'all') return 'this is the home folder or holds it'
  if (here.isIn(places.data) || here.holds(places.data)) return 'this belongs to Vecdo itself or holds its data'
  const homes = store.listAccounts({ removed: true }).flatMap(({ home }) => (home ? [home] : []))
  if (homes.some((home) => here.isIn(home) || here.holds(home))) return 'this is the folder of an account or holds one'
  if (isSecretPath(path) || holdsSecrets(path, path)) return 'passwords or keys are kept there'
  if (here.nameIn(places.home)?.startsWith('.')) return 'programs keep their settings and keys there'
  const home = around(realOrNull(places.home) ?? places.home)
  const isClosed = ({ path: place, but = [] }: Closed) =>
    here.isIn(place) &&
    !but.some((open) => here.isIn(open)) &&
    // A home folder may be in a place of the system, like /var/home on Fedora: what is in it is the user's.
    !(home.isIn(place) && here.isIn(places.home))
  if (places.inside.some(isClosed)) return 'the system, its programs or temporary files are there'
  if (wayUp(path).some(isApp)) return 'this is part of an app'
  return many ? 'this is a folder for many things, not that of one project' : null
}

// ---- What is there ----

/** What the card stands for: what it says of the folder, and which folder that is. */
export interface ProjectFound {
  /** The whole path of what is added, as the disk writes it: the folder, or the repository that it is in. */
  path: string
  /** Which folder that is on its disk, whatever stands at its path later, see `folderAt`. */
  folder: string
  name: string
  /** `empty`: a repository without a commit, whose tasks work in copies until it has one. */
  git: 'repository' | 'empty' | 'none'
  /** Where the repository fetches from and pushes to, the first one its own server, without a password or a token. */
  servers: string[]
}

/** What git says in a folder, `null` when it says no. It only reads there, asks nobody and reaches no server. */
async function ask(folder: string, ...args: string[]): Promise<string | null> {
  const env = { ...gitEnv(), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  return exec(gitProgram(), [...unguardedGit(folder), ...args], { env, timeout: GIT_WAITS_MS }).then(
    // Only the end of the line: a name of a folder may begin or end with a space.
    ({ stdout }) => stdout.replace(/\r?\n$/, ''),
    () => null,
  )
}

const IS_WEB = /^https?:\/\//i
/** A folder of this computer, as git tells it from `server:path`. */
const IS_FOLDER = isWindows ? /^(?:file:\/\/|[a-z]:[\\/]|[^:]*\/|[^:]*$)/i : /^(?:file:\/\/|[^:]*\/|[^:]*$)/i
/** Who signs in, and the server, by its name or its number. */
const AT_SERVER = String.raw`(?:[^@/:%?#[]*@)?(?:\[[\da-f:.]+\]|[\w.-]+)`
/** Git takes what is in brackets behind an `@` as the server, wherever it stands: `git@github.com:a@[elsewhere]:b`. */
const NO_OTHER_SERVER = String.raw`(?:(?!(?:@|%40)(?:\[|%5b))[^?#])*`
/** `ssh://git@example.com:22/me/shop.git` and `git@example.com:me/shop.git`. */
const OF_SSH = new RegExp(
  String.raw`^(?:(?:ssh|git|git\+ssh|ssh\+git)://${AT_SERVER}(?::\d*)?/|${AT_SERVER}:(?!:|//))${NO_OTHER_SERVER}$`,
  'i',
)

/**
 * Whether an address goes to the server that it seems to name, and git needs no other program for it. A list of what an
 * address of ssh or of git itself may look like, because git and ssh find the server in more ways than a person who
 * reads it: `ssh://elsewhere.example%2Fx@github.com/me/shop.git` goes to elsewhere.example.
 */
const isPlain = (address: string) => IS_WEB.test(address) || IS_FOLDER.test(address) || OF_SSH.test(address)

/** The address of a repository without who signs in there, and without what may be a token in it. */
export function shownServer(address: string): string {
  const [plain = ''] = IS_FOLDER.test(address) ? [address] : address.split(/[?#]/)
  // `git@` names no person, and is how the address is known. An address can have another one in it, like `gcrypt::`.
  return inLine(plain.replace(/([a-z][\w+.-]*:\/\/)(?!git@)[^/]*@/gi, '$1'), 300)
}

/** The card names all of them, because what an agent pushes goes to one of them. */
const MOST_SERVERS = 40

/**
 * Whether the repository has servers in files of their own, `.git/remotes/origin` or `.git/branches/origin`, as git did
 * it long ago. Git still goes there, but lists them nowhere. An empty folder is one that older versions of git made.
 */
async function hasOldServers(repository: string): Promise<boolean> {
  for (const name of ['remotes', 'branches']) {
    const folder = await ask(repository, 'rev-parse', '--path-format=absolute', '--git-path', name)
    if (folder === null) return true
    try {
      if (readdirSync(folder).length > 0) return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return true
    }
  }
  return false
}

/**
 * Every address that git takes for this repository by itself, first the one that it fetches `origin` from. `null` when
 * git says something else than expected: then one of them would be missing.
 */
async function serversOf(repository: string): Promise<string[] | null> {
  const listed = await ask(repository, 'remote', '--verbose')
  if (listed === null) return null
  const lines: { name: string; address: string; isFirst: boolean }[] = []
  for (const line of listed.split('\n').filter(Boolean)) {
    // A name, a tab, the address as git uses it, and what for.
    const [, name, address, what] = /^([^\t]+)\t(.+) \((fetch|push)\)(?: \[.*\])?$/.exec(line) ?? []
    // Or only a name, like for a setting of the user for all that are called origin. Git takes it as the address then.
    const [, alone] = /^([^\t]+)\t?$/.exec(line) ?? []
    if (name && address) lines.push({ name, address, isFirst: name === 'origin' && what === 'fetch' })
    else if (alone?.includes(':')) lines.push({ name: alone, address: alone, isFirst: false })
    else if (!alone) return null
  }
  // A branch, or all of them, can fetch from or push to an address without the name of a server.
  const others = await ask(
    repository,
    'config',
    '--get-regexp',
    '-z',
    '^(branch\\..*\\.(remote|pushremote)|remote\\.pushdefault)$',
  )
  const named = new Set(['.', ...lines.map(({ name }) => name)])
  const more = (others ?? '').split('\0').flatMap((setting) => {
    const address = setting.slice(setting.indexOf('\n') + 1)
    return setting.includes('\n') && !named.has(address) ? [address] : []
  })
  const first = lines.filter(({ isFirst }) => isFirst)
  const rest = lines.filter(({ isFirst }) => !isFirst)
  return [...[...first, ...rest].map(({ address }) => address), ...more]
}

/**
 * Looks at a real folder that the user named, and says what its project would be, or throws a `CardRefused` why no card
 * adds it. Both the bot and the user read why.
 */
export async function lookAtFolder(
  real: string,
  { store, places }: { store: Pick<Store, 'listAccounts' | 'listProjects'>; places: Places },
): Promise<ProjectFound> {
  const refuse = (why: string) => new CardRefused(`No card adds this folder: ${why}.`)
  const byHand = 'It can still be added by hand in the app'
  // The place first, so that git never looks into one that is closed.
  const closed = closedPlace(real, places, store)
  if (closed) throw refuse(closed)
  if (!statSync(real, { throwIfNoEntry: false })?.isDirectory()) throw refuse('it is none')
  const top = await ask(real, 'rev-parse', '--show-toplevel')
  const path = top === null ? real : onDisk(top)
  // The settings of a repository can name any other folder as its files.
  if (path === null || !around(real).isIn(path)) throw refuse('its git settings lead to another folder')
  if (top === null) {
    const isGit = (await ask(real, 'rev-parse', '--git-dir')) !== null
    if (isGit || wayUp(real).some((folder) => existsSync(join(folder, '.git'))))
      throw refuse(`git does not take it as a repository with files. ${byHand}`)
  }
  const above = path === real ? null : closedPlace(path, places, store)
  if (above) throw refuse(`the repository that it is in is no project: ${above}`)
  if (/[\n\t]/.test(path) || withoutUnseen(path) !== path)
    throw refuse('its path has letters that cannot be shown as they are')
  const here = around(path)
  const projects = store.listProjects()
  const known = projects.find((project) => here.isIt(project.path))
  if (known) {
    const hidden = known.hiddenAt === null ? '' : ', hidden from the sidebar'
    throw new CardRefused(`This is the project “${inLine(known.name, 80)}” already${hidden}.`)
  }
  if (projects.some((project) => !project.computer && here.holds(project.path)))
    throw refuse(`other projects are in it. ${byHand}`)
  const unknown = `its own git settings have something that Vecdo does not know as harmless. ${byHand}`
  if (top !== null) {
    const settings = await ask(path, 'config', '--list', '--show-scope', '--includes', '-z')
    if (settings === null || !areHarmless(settings) || (await hasOldServers(path))) throw refuse(unknown)
  }
  const addresses = top === null ? [] : await serversOf(path)
  if (!addresses?.every(isPlain)) throw refuse(unknown)
  const servers = [...new Set(addresses.map(shownServer))]
  if (servers.length > MOST_SERVERS) throw refuse(`it has more servers than a card shows. ${byHand}`)
  const hasCommit = top !== null && (await ask(path, 'rev-parse', '--verify', '--quiet', 'HEAD')) !== null
  // Last, after all that was looked at.
  const folder = folderAt(path)
  if (folder === null) throw refuse('it is gone')
  const git = top === null ? 'none' : hasCommit ? 'repository' : 'empty'
  return { path, folder, name: basename(path), git, servers }
}
