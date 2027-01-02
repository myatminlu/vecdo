import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type FolderInside, type LookedFolder, RequestError } from '@vecdo/protocol'
import { closedPlace, folderAt, manyAt, onDisk, type Places, placesOf } from './project-folder.ts'
import type { Store } from './store.ts'

// What a folder is that the user chose for their work, before it becomes a project, as the first launch shows it: one
// that may be a project, or one for many things, like Downloads, with the folders in it, of which one is meant most of the
// time. It only looks at names and times, never into a file, and starts nothing. What it finds is a help to choose:
// `project.add` decides what a project may be.

/** So many entries of a folder are looked at, and so many folders in it are shown. */
const MOST_ENTRIES = 5_000
const MOST_FOLDERS = 300
const SHOWN = 40
/** How long looking into the folders of a folder may take, like on a disk in the network. The rest is shown as it is. */
const LOOKS_MS = 3_000
const AT_ONCE = 16
/** With so many folders of code in it, and none of its own, a folder is one for many things. */
const MANY = 3

/** What says that the folder it is in is that of some code, or a page. */
const MARKS = new Set([
  ...['package.json', 'deno.json', 'index.html', 'pyproject.toml', 'requirements.txt', 'setup.py', 'manage.py'],
  ...['cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'gemfile', 'composer.json', 'mix.exs'],
  ...['pubspec.yaml', 'package.swift', 'podfile', 'cmakelists.txt', 'makefile', 'dockerfile', 'compose.yaml'],
  ...['docker-compose.yml', 'project.godot', 'wp-config.php'],
])
const CODE =
  /\.(?:[cm]?[jt]sx?|html?|css|scss|vue|svelte|astro|py|ipynb|rb|php|go|rs|java|kts?|swift|m|mm|c|h|cc|cpp|hpp|cs|dart|lua|ex|exs|r|sql|sh|ps1|sln|csproj|xcodeproj|xcworkspace)$/i
/** Names of folders in which people keep their projects. */
const KEEPS_PROJECTS =
  /^(?:projects?|code|coding|dev|develop(?:er|ment)?|repos(?:itories)?|git(?:hub)?|sites|work(?:spaces?)?|src)$/i

/** What is no folder for the user, but a document or a program that is made of files. */
const BUNDLE =
  /\.(?:app|bundle|framework|plugin|kext|photoslibrary|musiclibrary|tvlibrary|imovielibrary|theater|fcpbundle|band|logicx|rtfd|pages|numbers|key|xcodeproj|xcworkspace|playground|sketch|download|lproj)$/i
/** What programs keep beside the work of the user, or what no one works in. */
const OF_PROGRAMS = new Set(['node_modules', 'library', 'appdata', '$recycle.bin', 'system volume information'])
/** What makes no folder full. */
const NOTHING = new Set(['.ds_store', '.localized', 'desktop.ini', 'thumbs.db', 'icon\r'])

interface Entry {
  name: string
  isFolder: boolean
}

/** The names in a folder. Fails where the system does not let Vecdo read it. */
async function entriesOf(folder: string): Promise<Entry[]> {
  const entries = await readdir(folder, { withFileTypes: true })
  return entries.slice(0, MOST_ENTRIES).map((entry) => ({ name: entry.name, isFolder: entry.isDirectory() }))
}

const showsCode = (entries: Entry[]) =>
  entries.some(({ name, isFolder }) => (!isFolder && MARKS.has(name.toLowerCase())) || CODE.test(name))

const isFull = (entries: Entry[]) => entries.some(({ name }) => !NOTHING.has(name.toLowerCase()))

/** Whether this folder is the top of a repository, by what is there: git may not be on this computer yet. */
const isRepository = (folder: string) => {
  const git = join(folder, '.git')
  return existsSync(join(git, 'HEAD')) || (existsSync(git) && !existsSync(join(git, '.')))
}

/** The repository that a folder is in, itself or one above it, `null` for none. Not one that is the whole home folder. */
function repositoryOf(folder: string, places: Places): string | null {
  for (let up = folder; ; up = dirname(up)) {
    if (up !== folder && manyAt(up, places) === 'all') return null
    if (isRepository(up)) return up
    if (dirname(up) === up) return null
  }
}

const changedAt = async (path: string): Promise<number> =>
  stat(path).then(
    ({ mtimeMs }) => Math.round(mtimeMs),
    () => 0,
  )

async function inside(folder: string, name: string, looksIn: boolean): Promise<FolderInside> {
  const path = join(folder, name)
  if (!looksIn) return { name, path, git: false, hasCode: false, changedAt: await changedAt(path) }
  const git = isRepository(path)
  const [entries, ...times] = await Promise.all([
    entriesOf(path).catch(() => []),
    changedAt(path),
    ...(git ? [changedAt(join(path, '.git', 'index')), changedAt(join(path, '.git', 'HEAD'))] : []),
  ])
  return { name, path, git, hasCode: showsCode(entries), changedAt: Math.max(...times) }
}

/** The names in a folder of what Vecdo keeps for itself, like `vecdo` in the home folder. Nobody works in these. */
function ownIn(folder: string, own: string[]): Set<string> {
  const here = folderAt(folder)
  const places = own.map(onDisk).filter((place) => place !== null)
  return new Set(places.filter((place) => folderAt(dirname(place)) === here).map((place) => basename(place)))
}

/** The folders in a folder that may be a project, those with git or code first, then the last changed. */
async function foldersIn(folder: string, entries: Entry[], places: Places, own: string[]): Promise<FolderInside[]> {
  const isOwn = ownIn(folder, own)
  const names = entries
    .filter(({ name, isFolder }) => isFolder && !name.startsWith('.') && !name.startsWith('$'))
    .map(({ name }) => name)
    .filter((name) => !BUNDLE.test(name) && !OF_PROGRAMS.has(name.toLowerCase()) && !isOwn.has(name))
  const until = Date.now() + LOOKS_MS
  const found = new Map<string, FolderInside>()
  // macOS asks the user before a program looks into one like Desktop. They chose none of these yet, so nothing does.
  const looksIn = (name: string) => found.size < MOST_FOLDERS && manyAt(join(folder, name), places) === null
  const waiting = [...names]
  const work = async () => {
    for (let name = waiting.shift(); name !== undefined && Date.now() < until; name = waiting.shift())
      found.set(name, await inside(folder, name, looksIn(name)))
  }
  await Promise.race([Promise.all(Array.from({ length: AT_ONCE }, work)), sleep(LOOKS_MS, null, { ref: false })])
  const isWork = ({ git, hasCode }: FolderInside) => Number(git || hasCode)
  return names
    .map((name) => found.get(name) ?? { name, path: join(folder, name), git: false, hasCode: false, changedAt: 0 })
    .sort((a, b) => isWork(b) - isWork(a) || b.changedAt - a.changedAt || a.name.localeCompare(b.name))
}

/** What the folder at `path` is, `null` when it is not there. `home`: another home folder in tests. */
export async function lookAt(
  path: string,
  { store, dataDir, home = homedir() }: { store: Pick<Store, 'listAccounts'>; dataDir: string; home?: string },
): Promise<LookedFolder | null> {
  const given = path.startsWith('~/') ? join(home, path.slice(2)) : path
  if (!isAbsolute(given)) throw new RequestError('invalid', `Choose a folder with its whole path, not ${path}`)
  const chosen = onDisk(given)
  if (chosen === null) return null
  if (!(await stat(chosen)).isDirectory()) throw new RequestError('invalid', `${basename(chosen)} is no folder`)
  const places = placesOf(dataDir, home)
  const repository = repositoryOf(chosen, places)
  const real = repository ?? chosen
  const place = manyAt(real, places)
  const nothing = { git: repository !== null, hasCode: false, empty: false, folders: [], more: 0 }
  const looked = { path: real, name: basename(real) || real, closed: null, holds: place, ...nothing }
  const closed = place ? null : closedPlace(real, places, store)
  if (closed) return { ...looked, closed }
  let entries: Entry[]
  try {
    entries = await entriesOf(real)
  } catch {
    return { ...looked, closed: NOT_READ }
  }
  const hasCode = showsCode(entries)
  const accounts = store.listAccounts({ removed: true }).flatMap(({ home: own }) => (own ? [own] : []))
  const folders = await foldersIn(real, entries, places, [dataDir, ...accounts])
  const works = folders.filter((folder) => folder.git || folder.hasCode).length
  const keeps = !repository && !hasCode && works >= (KEEPS_PROJECTS.test(looked.name) ? 1 : MANY)
  return {
    ...looked,
    ...{ holds: place ?? (keeps ? 'many' : null), hasCode, empty: !isFull(entries) },
    ...{ folders: folders.slice(0, SHOWN), more: Math.max(0, folders.length - SHOWN) },
  }
}

const NOT_READ =
  process.platform === 'darwin'
    ? 'macOS does not let Vecdo read it, which you can change in System Settings, under Privacy & Security'
    : 'this computer does not let Vecdo read it'
