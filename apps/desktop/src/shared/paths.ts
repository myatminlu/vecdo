// Paths of this computer in the window, which has no Node.js. Windows divides folders with `\`, and takes `/` as well:
// whether a path is one of Windows it says itself, so that each is read as the computer that it is on reads it.

/** Whether a path is one of Windows: on a drive, like `C:\Code`, or of another computer, like `\\server\share`. */
export const isOfWindows = (path: string) => /^(?:[a-z]:(?:[\\/]|$)|\\\\)/i.test(path)

const dividerOf = (path: string) => (isOfWindows(path) ? /[\\/]/ : /\//)

/** The names in a path, from the top, like `["C:", "Code", "shop"]`. */
export const namesIn = (path: string): string[] => path.split(dividerOf(path)).filter(Boolean)

/** The last part of a path, like the name of a project's folder. */
export const lastName = (path: string): string => namesIn(path).at(-1) ?? path

/** The folder that a file or a folder is in: `C:\Code` of `C:\Code\shop`, and `C:\` of `C:\Code`. */
export function folderOf(path: string): string {
  const above = namesIn(path).slice(0, -1)
  if (!isOfWindows(path)) return `/${above.join('/')}`
  if (path.startsWith('\\\\')) return `\\\\${above.join('\\')}`
  return above.length > 1 ? above.join('\\') : `${path.slice(0, 2)}\\`
}

/** What lies below a folder, named with the sign that the folder's own path has: `C:\Code\shop` for `shop`. */
export function below(folder: string, path: string): string {
  if (!isOfWindows(folder)) return `${folder.replace(/\/+$/, '')}/${path}`
  return `${folder.replace(/[\\/]+$/, '')}\\${path.replaceAll('/', '\\')}`
}

/**
 * The way from a folder to what lies in it, with `/` as git writes it, empty for the folder itself. `null` for what is
 * outside. Windows does not tell capitals from small letters.
 */
export function wayFrom(folder: string, path: string): string | null {
  const [from, to] = [namesIn(folder), namesIn(path)]
  const windows = isOfWindows(folder)
  const same = (a: string, b: string | undefined) => (windows ? a.toLowerCase() === b?.toLowerCase() : a === b)
  if (windows !== isOfWindows(path) || !from.every((part, n) => same(part, to[n]))) return null
  return to.slice(from.length).join('/')
}

/** Whether two paths are of the same place, also in other letters where Windows tells no capitals from small ones. */
export const isSamePath = (one: string, other: string): boolean => wayFrom(one, other) === ''

/** The home folder of the user, as the system names it. A `HOME` on Windows is one of Git Bash, which others do not know. */
export const homeOf = (platform: string, env: Record<string, string | undefined>): string | null =>
  (platform === 'win32' ? env.USERPROFILE : env.HOME) ?? null

/** A path in the home folder with "~", as a terminal shows it: `~/Code/shop`, and `~\Code\shop` on Windows. */
export function shortPath(path: string, home: string | null): string {
  if (!home || !(isOfWindows(path) || path.startsWith('/'))) return path
  const way = wayFrom(home, path)
  if (way === null) return path
  if (way === '') return '~'
  return isOfWindows(path) ? `~\\${way.replaceAll('/', '\\')}` : `~/${way}`
}

/** Text as the source of a pattern that means exactly it. */
export const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * How a folder is written in a command, as the source of a pattern: `path` without a slash at its end, and `slash` for
 * what divides names there. On Windows agents write it with `\` or `/`, in capitals or not, and like /c/Code in Git
 * Bash. What only has it in the middle, like `D:/c/Code` or `"$OUT"/c/Code`, is another place.
 */
export function writtenAs(folder: string): { path: string; slash: string; flags: '' | 'i' } {
  if (!isOfWindows(folder)) return { path: escaped(folder.replace(/\/+$/, '')), slash: '/', flags: '' }
  const slash = '[\\\\/]'
  const [first = '', ...names] = namesIn(folder)
  const drive = /^([a-z]):$/i.exec(first)?.[1]
  const inBash = `(?<=(?:^|[\\s=(<>,;|&])\\\\?["'\`]?)/${drive}`
  const top = `(?:(?<![\\w:.\\\\/])${drive ? `${drive}:|${inBash}` : `${slash}{2,}${escaped(first)}`})`
  return { path: [top, ...names.map(escaped)].join(`${slash}+`), slash, flags: 'i' }
}
