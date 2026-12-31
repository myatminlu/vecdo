import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { TrashItem } from '@vecdo/protocol'
import { ofGitBash } from './locate.ts'
import { isInside, isWindows, systemProgram } from './platform.ts'
import { execFile } from './processes.ts'
import { windowsHelper } from './windows-helper.ts'

const exec = promisify(execFile)

/** What the Trash is called on this computer. */
export const TRASH = isWindows ? 'Recycle Bin' : 'Trash'

/** How Vecdo moves things to the Trash: the home folder they have to be in, and the move itself. Another in tests. */
export interface Trash {
  home: string
  move: (paths: string[]) => Promise<{ path: string; why: string }[]>
  /** Why it moves nothing on this computer, which is said before the user is asked. */
  missing?: string
}

/** On Windows the helper moves them, and a Vecdo that is run from its source may have none. */
const NO_HELPER =
  'This Vecdo has no helper for Windows, which moves things to the Recycle Bin. Tell the user the whole paths, how big they are and why they can go, so that they delete them in Explorer themselves.'

export const hostTrash = (): Trash => ({
  ...{ home: homedir(), move: moveToTrash },
  ...(isWindows && !windowsHelper() ? { missing: NO_HELPER } : {}),
})

/** At most this many in one question, so that the user can read them all. */
export const MOST_IN_TRASH = 50
/** How long Vecdo measures one of them before it says that it does not know how big it is. */
const MEASURE_MS = 60_000
/** How many it measures at once. */
const AT_ONCE = 4

/** Folders of the home folder that hold the user's own things, which never go to the Trash as a whole. */
const WHOLE_IN_HOME = [
  ...['', 'Desktop', 'Documents', 'Downloads', 'Pictures', 'Music'],
  ...(isWindows
    ? [
        ...['Videos', 'Contacts', 'Favorites', 'Links', 'Searches', 'Saved Games', '3D Objects'],
        ...['AppData', 'AppData/Local', 'AppData/LocalLow', 'AppData/Roaming'],
        ...['Microsoft', 'Packages', 'Programs', 'Temp'].map((name) => `AppData/Local/${name}`),
        'AppData/Roaming/Microsoft',
        // Links that Windows itself put there for old programs.
        ...['Application Data', 'Cookies', 'Local Settings', 'My Documents', 'NetHood', 'PrintHood', 'Recent'],
        ...['SendTo', 'Start Menu', 'Templates'],
      ]
    : [
        ...['Library', 'Library/Application Support', 'Library/Containers', 'Library/Group Containers'],
        ...['Library/Mobile Documents', 'Movies', 'Applications', 'Public'],
      ]),
]
/** OneDrive on Windows, also that of a company, and the folders of the user that it keeps in it. */
const ONE_DRIVE = /^OneDrive( - [^\\]+)?(\\(Desktop|Documents|Music|Pictures|Videos))?$/i
/** Places of the home folder where nothing goes to the Trash: logins, keys, and the Trash itself. */
const NEVER_IN_HOME = [
  ...['.ssh', '.gnupg'],
  ...(isWindows
    ? [
        ...['Credentials', 'Crypto', 'Protect', 'SystemCertificates', 'Vault'].map(
          (name) => `AppData/Roaming/Microsoft/${name}`,
        ),
        ...['AppData/Local/Microsoft/Credentials', 'AppData/Local/Microsoft/Vault', 'AppData/Roaming/gnupg'],
      ]
    : ['Library/Keychains', '.Trash']),
]

/**
 * The whole path of what an agent names for the Trash, with ~ for the home folder and on Windows also as Git Bash writes
 * it, or `null` when it is none. What is judged, measured, shown and moved is always this one.
 */
export function trashPath(given: string, home = homedir()): string | null {
  const path = ofGitBash(given).replace(isWindows ? /^~(?=[\\/]|$)/ : /^~(?=\/|$)/, () => home)
  return isAbsolute(path) ? resolve(path) : null
}

/**
 * Where something really is, with the capitals and the long names that it has there, so that ~/documents is Documents. A
 * link counts by itself, and not what it points to.
 */
function realPlace(path: string): string {
  const { native } = realpathSync
  return lstatSync(path).isSymbolicLink() ? join(native(dirname(path)), basename(path)) : native(path)
}

/** For comparing: only Linux tells capitals from small letters. */
const folded = (path: string) => (process.platform === 'linux' ? path : path.toLowerCase())

/**
 * Why a path cannot go to the Trash, or `null` when it can: something that is there, in the home folder of the user, or an
 * app in /Applications. Never the system, a folder that holds the user's own things as a whole, logins and keys, what is
 * in the Trash already, the data of Vecdo, or the folder of one of its projects as a whole.
 */
export function trashRefusal(
  given: string,
  { dataDir, projects, home = homedir() }: { dataDir: string; projects: string[]; home?: string },
): string | null {
  const path = trashPath(given, home)
  if (path === null) return `${given} is not a whole path`
  // Also a link whose target is gone is there.
  if (!lstatSync(path, { throwIfNoEntry: false })) return `${given} is not there`
  const real = realPlace(path)
  const realHome = realpathSync.native(home)
  const inside = (parent: string) => isInside(folded(parent), folded(real))
  const holds = (child: string) => isInside(folded(real), folded(child))
  const app = !isWindows && /^\/Applications\/[^/]+\.app$/.test(real)
  if (!app && !inside(realHome)) return `${given} is outside your home folder`
  if (
    WHOLE_IN_HOME.some((folder) => folded(real) === folded(join(realHome, folder))) ||
    (isWindows && ONE_DRIVE.test(relative(realHome, real)))
  ) {
    return `${given} holds your own things as a whole`
  }
  if (NEVER_IN_HOME.some((folder) => inside(join(realHome, folder))))
    return `${given} is kept: sign-ins, keys or the ${TRASH}`
  const where = (folder: string) => (existsSync(folder) ? realpathSync.native(folder) : folder)
  if (inside(where(dataDir)) || holds(where(dataDir))) return `${given} holds the data of Vecdo`
  if (projects.some((project) => holds(where(project)))) return `${given} is a project of Vecdo`
  return null
}

/** The size of each, as `du` or the helper for Windows measures it, a few at a time. */
export async function measure(paths: string[]): Promise<TrashItem[]> {
  const items: TrashItem[] = paths.map((path) => ({ path, bytes: null }))
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as TrashItem
      item.bytes = await sizeOf(item.path)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker))
  return items
}

async function sizeOf(path: string): Promise<number | null> {
  if (lstatSync(path).isSymbolicLink()) return lstatSync(path).size
  if (isWindows) {
    const helper = windowsHelper()
    if (!helper) return null
    const { stdout } = await exec(helper, ['size', path], { timeout: MEASURE_MS, windowsHide: true }).catch(() => ({
      stdout: '',
    }))
    const bytes = Number.parseInt(stdout, 10)
    return Number.isFinite(bytes) ? bytes : null
  }
  // du says what it could read when it cannot read everything, like a folder that macOS keeps private, and exits with 1.
  const { stdout } = await exec(systemProgram('du'), ['-sk', '--', path], {
    timeout: MEASURE_MS,
    maxBuffer: 1024 * 1024,
  }).catch((error: { stdout?: string; killed?: boolean }) => ({ stdout: error.killed ? '' : (error.stdout ?? '') }))
  const kilobytes = Number.parseInt(stdout, 10)
  return Number.isFinite(kilobytes) ? kilobytes * 1024 : null
}

/** Like the Finder: 1.2 GB, 640 MB, 12 KB, in powers of 1000. */
export function bytesInWords(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/** The size of all of them, when Vecdo knows it of each. */
export function totalOf(items: TrashItem[]): number | null {
  return items.every(({ bytes }) => bytes !== null) ? items.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0) : null
}

/** The list of a question, one line each, in their order. */
export function trashLines(items: TrashItem[], home = homedir()): string {
  const shown = (path: string) =>
    path === home || path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path
  return items
    .map(({ path, bytes }) => `${(bytes === null ? '?' : bytesInWords(bytes)).padStart(8)}  ${shown(path)}`)
    .join('\n')
}

/**
 * Moves them to the Trash of the user, from where the Finder can put them back until it is emptied: with the `trash` of
 * macOS 15 and later, else with the Finder's own way through Foundation, on Linux with `gio trash`, and on Windows with
 * the helper, which leaves what the Recycle Bin does not take where it is. Gives what could not be moved, with why.
 */
export async function moveToTrash(paths: string[]): Promise<{ path: string; why: string }[]> {
  const failed: { path: string; why: string }[] = []
  for (const path of paths) {
    const why = await trashOne(path).then(
      () => null,
      (error: { stderr?: string; message?: string }) => {
        const said = (error.stderr || error.message || String(error)).trim()
        // The trash of macOS says it with the error of Foundation, whose sentence is in quotes.
        return /"([^"]+\.)"/.exec(said)?.[1] ?? said.split('\n')[0] ?? said
      },
    )
    if (why !== null) failed.push({ path, why })
  }
  return failed
}

async function trashOne(path: string): Promise<unknown> {
  if (isWindows) {
    const helper = windowsHelper()
    if (!helper) throw new Error('the helper of Vecdo for Windows is not there')
    return exec(helper, ['trash', path], { windowsHide: true })
  }
  if (process.platform === 'darwin') {
    // It takes no "--", but every path here is a whole one.
    if (existsSync('/usr/bin/trash')) return exec('/usr/bin/trash', ['-s', path])
    // Before macOS 15: NSFileManager, which the Finder uses too.
    const script =
      'function run(argv) { ObjC.import("Foundation"); const ok = $.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(argv[0]), null, null); if (!ok) throw new Error("It could not be moved to the Trash"); }'
    return exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, path])
  }
  return exec(systemProgram('gio'), ['trash', '--', path])
}
