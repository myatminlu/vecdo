import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, parse } from 'node:path'
import { promisify } from 'node:util'
import type { Project, SharedFolder } from '@vecdo/protocol'
import { z } from 'zod'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { realOrNull, wholePath } from './locate.ts'
import { isWindows, realPath } from './platform.ts'
import { settingCommands } from './policy.ts'
import { holdsSecrets, isSecretPath } from './secret-paths.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import type { FoundFolder, Workspaces } from './workspaces.ts'

// The card with which Vecdo Bot prepares that a folder becomes a project, as the owner chose on 2026-12-24: the bot only
// names the folder, the engine looks at it, writes the card and adds it when the user presses the button.
//
// What could go wrong, and what holds it:
// - The path comes from a page or a task, not from the user: the bot may only name a folder that the user wrote or added
//   in its chat themselves (`isNamed`). For any other it hears no before anything looks at the disk, so that it cannot
//   use the card to find out what is there either. What the engine then finds is on the card, never in the answer of
//   the tool.
// - A link is swapped after the card was shown: the card keeps the real path and which folder that was, by the number
//   that the disk gave it. Both are compared on the press, and once more right before the project is stored, with
//   nothing in between.
// - The settings of a repository start a program of someone else once Vecdo uses git there, like a filter: such a
//   repository gets no card. Looking at it starts none: git only reads here, with the hooks off.

const exec = promisify(execFile)
const GIT_WAITS_MS = 15_000

/** What the bot may say of a new project: where its folder is. The rest is for the engine to find out. */
export const ProjectAsked = z.object({ path: z.string().trim().min(1).max(4_000) }).strict()

/** What the card says and stands on, kept with it and compared on the press. */
export const ProjectFacts = z.object({
  /** The real whole path of what is added: the folder, or the repository that it is in. */
  path: z.string(),
  /** Which folder that is on its disk, whatever stands at its path later. */
  folder: z.string(),
  name: z.string(),
  /** `empty`: a repository without a commit, whose tasks work in copies until it has one. */
  git: z.enum(['repository', 'empty', 'none']),
  /** Where the repository is on a server, without a password or a token. `null` without one. */
  remote: z.string().nullable(),
})
export type ProjectFacts = z.infer<typeof ProjectFacts>

/** Why there is no card, or why the press does nothing, in words for the bot and the user. */
export class NoProjectCard extends Error {}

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

/** Where programs of the system are, and what they write. Not /srv, /opt or /var/www, where people keep their work. */
function systemPlaces(): Closed[] {
  const all = (...paths: (string | undefined)[]) => paths.flatMap((path) => (path ? [{ path }] : []))
  if (isWindows) {
    const { SystemRoot, ProgramFiles, ProgramData } = process.env
    return all(SystemRoot, ProgramFiles, process.env['ProgramFiles(x86)'], ProgramData)
  }
  const both = all('/bin', '/sbin', '/usr', '/etc', '/dev', '/tmp', '/var/tmp')
  if (process.platform === 'darwin') return [...both, ...all('/System', '/Library', '/private', '/cores')]
  return [...both, ...all('/boot', '/lib', '/lib64', '/proc', '/run', '/sys'), { path: '/var', but: ['/var/www'] }]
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
      ...(isWindows ? [] : ['/media', '/var/www']),
    ],
  }
}

/**
 * Which folder a path leads to, whatever its capitals or the links on the way: the disk and the number of the folder on
 * it. `null` when it is not there.
 */
function folderAt(path: string): string | null {
  try {
    const { dev, ino } = statSync(path, { bigint: true })
    return `${dev}:${ino}`
  } catch {
    return null
  }
}

/** A real path and all folders above it, from itself up. */
function wayUp(path: string): string[] {
  const above = dirname(path)
  return above === path ? [path] : [path, ...wayUp(above)]
}

/** The same place relative to others, compared by which folders they are. */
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

/** Why a real path is no place for a project, `null` when it may be one. */
export function closedPlace(path: string, places: Places, store: Pick<Store, 'listAccounts'>): string | null {
  const here = around(path)
  if (here.isIt(parse(path).root) || here.holds(places.home)) return 'this is your home folder or holds it'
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
  if (path.split(/[\\/]/).some((name) => /\.app$/i.test(name))) return 'this is part of an app'
  if (places.itself.some(here.isIt)) return 'this is a folder for many things, not that of one project'
  return null
}

// ---- What the user named ----

/** What the user wrote and added in the chat of the bot themselves. */
export interface OwnersWords {
  texts: string[]
  folders: Pick<SharedFolder, 'path'>[]
}

/** What a terminal writes with a \ before it in a path, also in one that is dragged there. */
const ESCAPED = ' ()[]&\'"'
/** A letter that no text has, in the place of an escaped one: the path goes on there, where a plain one could end it. */
const escaped = (letter: string) => String.fromCodePoint(0xe000 + letter.charCodeAt(0))

/** A text as paths are looked for in it: the same letters written in one way, and on Windows without capitals. */
function asWritten(text: string): string {
  const one = text.normalize('NFC')
  if (isWindows) return one.replaceAll('/', '\\').toLowerCase()
  return one.replace(/\\([ ()[\]&'"])/g, (_, letter: string) => escaped(letter))
}

/** Letters before which a path does not begin: it would be the end of a longer one, or of an address. */
const GOES_ON_BEFORE = /[\p{L}\p{M}\p{N}_~./\\%:@-]$/u
/** What may follow a path: nothing, a space, what closes a sentence or a quote, or its own / at the end. */
const ENDS_AFTER = /^[\\/]?(?:$|[\s"'`“”‘’«»<>()[\]{}|,;:!?။၊…]|\.(?:$|\s))/u
/** Words of Burmese stand right after a path that ends with another letter, like /work/shopကို. */
const BURMESE_AFTER = /^[\\/]?\p{Script=Myanmar}/u

const QUOTES: Record<string, string> = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’', '«': '»' }
/** After a space, a word that goes on a path: `Projects/shop` of `/Users/me/My Projects/shop`. Not an address. */
const GOES_ON_AFTER = /^ +(?![\\/~])(?!\S*:\/\/)[^\s\\/]+[\\/]\S/u

/** The path in a text, with each letter that a terminal escapes written either way. */
const written = (path: string) => {
  const plain = (letter: string) => letter.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')
  const either = (letter: string) => (ESCAPED.includes(letter) ? `[${plain(letter)}${escaped(letter)}]` : plain(letter))
  return new RegExp([...path].map(either).join(''), 'gu')
}

/**
 * Whether the text names this path itself, and not only a longer one that it is a part of. A path in quotes ends where
 * they close. One with spaces, without quotes and not escaped, is told apart only when its next word goes on with a /.
 */
function names(text: string, path: string): boolean {
  return [...text.matchAll(written(path))].some(({ index, 0: found }) => {
    const after = text.slice(index + found.length)
    const before = text.slice(0, index)
    const closes = QUOTES[before.slice(-1)]
    if (closes) return after.replace(/^[\\/]/, '').startsWith(closes)
    if (GOES_ON_BEFORE.test(before) || GOES_ON_AFTER.test(after)) return false
    return ENDS_AFTER.test(after) || (BURMESE_AFTER.test(after) && !/\p{Script=Myanmar}$/u.test(path))
  })
}

/**
 * Whether the user named this folder themselves, by its whole path or with `~`, or added it to a message. It reads only
 * words: nothing here looks at the disk.
 */
export function isNamed(path: string, words: OwnersWords, home = homedir()): boolean {
  const same = (one: string) =>
    (isWindows ? one.replaceAll('/', '\\').toLowerCase() : one).normalize('NFC').replace(/[\\/]+$/, '')
  if (words.folders.some((folder) => same(folder.path) === same(path))) return true
  const [whole, inHome] = [same(path), same(home)]
  // What is nothing but a root names no folder.
  if (!/[^\\/:]/.test(whole.replace(/^[a-z]:/, ''))) return false
  const ways = [
    whole,
    ...(/^[\\/]/.test(whole.slice(inHome.length)) && whole.startsWith(inHome)
      ? [`~${whole.slice(inHome.length)}`]
      : []),
  ]
  return words.texts.some((text) => ways.some((way) => names(asWritten(text), way)))
}

// ---- What is there ----

/** What git says in a folder, `null` when it says no. It only reads there, asks nobody and reaches no server. */
async function ask(folder: string, ...args: string[]): Promise<string | null> {
  const env = { ...gitEnv(), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' }
  return exec(gitProgram(), [...unguardedGit(folder), ...args], { env, timeout: GIT_WAITS_MS }).then(
    // Only the end of the line: a name of a folder may begin or end with a space.
    ({ stdout }) => stdout.replace(/\r?\n$/, ''),
    () => null,
  )
}

/** What git-lfs sets in a repository itself, the one filter that comes with a program that the user installed. */
const LFS = /^git-lfs (clean|smudge)( --skip)? -- %f$|^git-lfs filter-process( --skip)?$/

/**
 * Whether the own settings of a repository make git start a program, as git reads them, with the files that they
 * include. Not those of the user, which they set up for all their work. What Vecdo cannot tell counts as yes.
 */
async function startsPrograms(repository: string): Promise<boolean> {
  const listed = await ask(repository, 'config', '--list', '--show-scope', '--includes', '-z')
  if (listed === null) return true
  // Each setting is its scope, then its name, and its value on the next line.
  const words = listed.split('\0')
  for (let at = 0; at + 1 < words.length; at += 2) {
    if (words[at] !== 'local' && words[at] !== 'worktree') continue
    const setting = words[at + 1] ?? ''
    const end = setting.indexOf('\n')
    const [key, value] = end < 0 ? [setting, 'true'] : [setting.slice(0, end), setting.slice(end + 1)]
    // One that counts only at times, like on another branch, is not among what git lists now.
    if (/^includeif\./i.test(key) || /^lfs\.(customtransfer|extension)\./i.test(key)) return true
    // Vecdo's git has the hooks off, and what is included was listed. An editor or a pager it never opens.
    if (/^(include\.path|core\.(hookspath|editor|pager)|sequence\.editor|pager\..*)$/i.test(key)) continue
    if (/^filter\.lfs\.(clean|smudge|process)$/i.test(key) && LFS.test(value)) continue
    if (/^remote\..*\.vcs$/i.test(key) || settingCommands(key, value).length > 0) return true
  }
  return false
}

/** The address of a repository without who signs in there, and without what may be a token in it. */
export function shownRemote(address: string): string {
  const [plain = ''] = address.split(/[?#]/)
  // `git@` names no person, and is how the address is known.
  return inLine(plain.replace(/^([a-z][\w+.-]*:\/\/)(?!git@)[^/]*@/i, '$1'), 300)
}

async function remoteOf(repository: string): Promise<string | null> {
  const known = (await ask(repository, 'remote'))?.split('\n').filter(Boolean) ?? []
  const name = known.includes('origin') ? 'origin' : known[0]
  if (!name) return null
  const address = await ask(repository, 'remote', 'get-url', '--', name)
  return address ? shownRemote(address) : null
}

/** What the card needs of the engine. */
export interface ProjectWorld {
  store: Pick<Store, 'listAccounts' | 'listProjects'>
  places: Places
}

/** Names whose letters change how the words around them are read, like one that turns the direction of the text. */
const CONFUSING = /[\p{Cc}\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069]/u

/** Looks at a real folder and says what the card says of it, or throws why no card adds it. */
async function look(real: string, { store, places }: ProjectWorld): Promise<ProjectFacts> {
  const refuse = (why: string) => new NoProjectCard(`Vecdo does not add this folder with a card: ${why}.`)
  // The place first, so that git never looks into one that is closed.
  const closed = closedPlace(real, places, store)
  if (closed) throw refuse(closed)
  const top = await ask(real, 'rev-parse', '--show-toplevel')
  const path = top === null ? real : realOrNull(top)
  // The settings of a repository can name any other folder as its files.
  if (path === null || !around(real).isIn(path)) throw refuse('its git settings lead to another folder')
  if (top === null) {
    const isGit = (await ask(real, 'rev-parse', '--git-dir')) !== null
    if (isGit || wayUp(real).some((folder) => existsSync(join(folder, '.git'))))
      throw refuse('git does not take it as a repository with files. You can add it yourself in the app')
  }
  const above = path === real ? null : closedPlace(path, places, store)
  if (above) throw refuse(above)
  if (CONFUSING.test(path)) throw refuse('its path has letters that cannot be shown as they are')
  const here = around(path)
  const projects = store.listProjects()
  const known = projects.find((project) => here.isIt(project.path))
  if (known) {
    const hidden = known.hiddenAt === null ? '' : ', hidden from the sidebar'
    throw new NoProjectCard(`This is the project "${inLine(known.name, 80)}" already${hidden}.`)
  }
  if (projects.some((project) => !project.computer && here.holds(project.path)))
    throw refuse('other projects are in it. You can add it yourself in the app')
  if (top !== null && (await startsPrograms(path)))
    throw refuse('its own git settings start programs. Look at them, and add it yourself in the app')
  const folder = folderAt(path)
  if (folder === null) throw refuse('it is gone')
  const hasCommit = top !== null && (await ask(path, 'rev-parse', '--verify', '--quiet', 'HEAD')) !== null
  return {
    ...{ path, folder, name: basename(path) },
    git: top === null ? 'none' : hasCommit ? 'repository' : 'empty',
    remote: top === null ? null : await remoteOf(path),
  }
}

/**
 * What the card for this folder says, or throws why there is none. For a folder that the user did not name it throws
 * the same whether it is there or not, without looking.
 */
export async function projectCard(
  { path: written }: z.infer<typeof ProjectAsked>,
  words: OwnersWords,
  world: ProjectWorld,
): Promise<ProjectFacts> {
  // Never from the folder that the engine runs in: a path that is not whole becomes one that nobody wrote.
  const isWhole = /^(~[\\/]|\/|[a-z]:[\\/])/i.test(written)
  const path = isWhole ? wholePath(written, world.places.home, world.places.home) : null
  if (path === null || !isNamed(path, words, world.places.home)) {
    throw new NoProjectCard(
      'The owner did not name this folder in your chat, so nothing looked for it. Ask them to write its whole path or to add the folder to their message.',
    )
  }
  const real = realOrNull(path)
  if (real === null || !statSync(real).isDirectory()) throw new NoProjectCard('There is no folder with this path.')
  return look(real, world)
}

/** What the engine writes on the card: what it adds, what Vecdo may do there, and how to go back. */
export function projectCardText({ path, name, git, remote }: ProjectFacts) {
  const kind = {
    repository: remote ? `A git repository, with its server ${remote}` : 'A git repository without a server',
    empty: 'A git repository without a commit yet, so its tasks work in copies until it has one',
    none: 'A folder without git, so its tasks work in copies of it',
  }[git]
  return {
    title: `Add ${name} as a project?`,
    lines: [
      { label: 'Folder', text: path },
      { label: 'What it is', text: kind },
      { label: 'Name', text: name },
      { label: 'Permissions', text: 'The default ones: agents work in the data guard and ask first. Not Full access' },
      { label: 'Going back', text: 'Remove from Vecdo, in the menu of the project. The folder stays as it is' },
    ],
    button: 'Add project',
  }
}

/** What the bot hears of a card that is there: not what the engine found out for it. */
export const PROJECT_CARD_SHOWN =
  'The owner sees a card for this folder, with what Vecdo found. Nothing is added until they press its button. Say in a sentence that the card is there.'

/** What is not any more as the card says, `null` when all is. */
export function changedSince(card: ProjectFacts, now: ProjectFacts): string | null {
  if (now.path !== card.path || now.folder !== card.folder) return 'another folder is there now'
  if (now.git !== card.git) return 'its git is not as it was'
  if (now.remote !== card.remote) return 'its repository has another server now'
  return null
}

const changed = (why: string) =>
  new NoProjectCard(`Nothing was added, because ${why} since this card was shown. Ask Vecdo Bot for a new one.`)

/**
 * Adds the folder of a card once the user pressed its button: exactly the one that the card showed, looked at again
 * from the start, with what a new project may do.
 */
export async function addFromCard(
  card: ProjectFacts,
  world: ProjectWorld & { workspaces: Pick<Workspaces, 'addProject'> },
): Promise<Project> {
  const real = realOrNull(card.path)
  if (real === null || real !== card.path) throw changed('its folder is gone or somewhere else')
  const why = changedSince(card, await look(real, world))
  if (why) throw changed(why)
  return world.workspaces.addProject({ id: randomUUID(), path: card.path }, (found: FoundFolder) => {
    // Right before it is stored, with nothing in between.
    const isIt = found.path === card.path && realPath(card.path) === card.path && folderAt(card.path) === card.folder
    if (!isIt || found.git !== (card.git === 'repository')) throw changed('another folder is there now')
  })
}
