import { homedir } from 'node:os'
import { isWindows } from './platform.ts'

// Whether the user named a folder themselves in a message to Vecdo Bot, for a card that is about a folder
// (`cards/add-project.ts`). The bot can take a path from a page or a task, and could try one after the other to find out
// what is on the disk. So a kind looks only at what the user wrote or added, and this reads nothing but words: whatever
// it cannot tell counts as not named, and the bot asks the user for the whole path.

/** What the user wrote themselves, and the paths of the folders that they added to it (`CardAt.owner`). */
export interface Named {
  words: string
  folders: string[]
}

/** The computer that the words are about. Another one only in tests. */
interface Computer {
  home: string
  windows: boolean
}

/** A letter that no text has, in the place of one that a terminal escapes: the path goes on there, and ends at no other. */
const escaped = (letter: string) => String.fromCodePoint(0xe000 + letter.charCodeAt(0))
const isSign = (letter: string) => /[ -/:-@[-`{-~]/.test(letter)

/**
 * A text as paths are looked for in it: letters that can be written in two ways in one of them, and on Windows without
 * capitals. Elsewhere a sign after a \ is escaped, as a terminal writes it, also for a folder that is dragged there.
 */
function asWritten(text: string, windows: boolean): string {
  const one = text.normalize('NFC')
  if (windows) return one.replaceAll('/', '\\').toLowerCase()
  return one.replaceAll("'\\''", escaped("'")).replace(/\\([ -/:-@[-`{-~])/g, (_, sign: string) => escaped(sign))
}

const QUOTES: Record<string, string> = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’', '«': '»' }

/** What stands before a path: nothing, a space or what opens a sentence part. Anything else may be a part of the path. */
const BEGINS_AFTER = /(?:^|[\s\u200b\u202a([{<“‘«|,;၊။])$/u
/** What stands before a quote and makes one path of both, like in a terminal: `/work/"my shop"`. */
const JOINS_BEFORE = /(?:[\\/~$._\-'"`\ue000-\ue07f]|(?!\p{Script=Myanmar})[\p{L}\p{N}])$/u
/** What stands after a closing quote and makes one path of both: `"/work/my shop"/src`. */
const JOINS_AFTER = /^(?:[\\/$~_\-\ue000-\ue07f]|\.?(?!\p{Script=Myanmar})[\p{L}\p{N}]|["'`]\S)/u

/**
 * What stands after a path without quotes: nothing, a space, the next path of a list, or what closes a sentence before
 * one of these. After what closes quotes or a sentence also Burmese, whose words have no spaces between them.
 */
const ENDS_AFTER =
  /^(?:$|[\s\u200b\u202c|]|[,;](?=[\\/~])|["'`”’»>)\]},;:!?.။၊…]+(?:$|[\s\u200b\u202c])|["'`”’»>)\]}။၊]+\p{Script=Myanmar})/u
/** Burmese stands right after a path that ends with another letter, like /work/shopကို. */
const BURMESE = /^\p{Script=Myanmar}/u
/**
 * After a space, a word that goes on a path: `Projects/shop` of `/Users/me/My Projects/shop`. Not the next path, nor an
 * address.
 */
const GOES_ON = /^ +(?![\\/~]|[a-z]:[\\/])(?!\S*:[\\/]{2})[^\s\\/]+[\\/]\S/iu

/** The path as it can stand in a text, with each sign but its first either as it is or escaped. */
function written(path: string): RegExp {
  const plain = (letter: string) => letter.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')
  const [first = '', ...rest] = [...path]
  const each = rest.map((letter) => (isSign(letter) ? `(?:${plain(letter)}|${escaped(letter)})` : plain(letter)))
  return new RegExp(`${plain(first)}${each.join('')}`, 'gu')
}

/**
 * Whether the text names this path itself, and not only a longer one that it is a part of. In quotes it ends where they
 * close. A path with spaces, neither in quotes nor escaped, is told from a shorter one only where its next word goes on
 * with a /: `/Users/me/My Projects` may mean both.
 */
function names(text: string, path: string, windows: boolean): boolean {
  return [...text.matchAll(written(path))].some(({ index, 0: found }) => {
    const before = text.slice(0, index)
    // Its own / at the end.
    const after = text.slice(index + found.length).replace(windows ? /^\\/ : /^\//, '')
    const slash = text.length - index - found.length > after.length
    const closes = QUOTES[before.slice(-1)]
    if (closes) {
      const rest = after.slice(closes.length)
      return after.startsWith(closes) && !JOINS_BEFORE.test(before.slice(0, -1)) && !JOINS_AFTER.test(rest)
    }
    if (!BEGINS_AFTER.test(before) || GOES_ON.test(after)) return false
    if (ENDS_AFTER.test(after)) return true
    return !slash && BURMESE.test(after) && !/\p{Script=Myanmar}$/u.test(path)
  })
}

/**
 * Whether the user named this folder themselves: by its whole path, with `~` for their home folder, or by adding it to a
 * message. `path` is whole. Nothing here looks at the disk.
 */
export function isNamed(
  path: string,
  { words, folders }: Named,
  { home, windows }: Computer = { home: homedir(), windows: isWindows },
): boolean {
  const same = (one: string) => {
    const text = one.normalize('NFC')
    return windows ? text.replaceAll('/', '\\').toLowerCase().replace(/\\+$/, '') : text.replace(/\/+$/, '')
  }
  if (folders.some((folder) => same(folder) === same(path))) return true
  const [whole, inHome] = [same(path), same(home)]
  // What is nothing but a root names no folder.
  if (/^(?:[a-z]:)?[\\/]*$/.test(whole)) return false
  const isBelow = whole.startsWith(`${inHome}${windows ? '\\' : '/'}`)
  const ways = [whole, ...(isBelow ? [`~${whole.slice(inHome.length)}`] : [])]
  const text = asWritten(words, windows)
  return ways.some((way) => names(text, way, windows))
}
