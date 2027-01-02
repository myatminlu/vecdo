import { withoutTaskLinks } from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'

// Small words of what the engine tells Vecdo Bot (vecdo-bot-board.ts, managing.ts) and the user for it (cards.ts).

/**
 * A text of someone else in one line, short, without secrets, and with the tasks in it by their names alone, so that a
 * name can never look like a part of Vecdo.
 */
export function inLine(text: string, most: number): string {
  const line = withoutTaskLinks(withoutSecrets(text)).replace(/\s+/g, ' ').trim()
  return line.length > most ? `${begin(line, most - 1)}…` : line
}

/** The beginning of a text, which ends in no half of a letter, nor in a joiner to one that is left out. */
export const begin = (text: string, most: number): string =>
  text.slice(0, most).replace(/(?:[\ud800-\udbff\u200b-\u200d]|\ufe0f)+$/, '')

/**
 * What nobody sees on the screen, but an agent reads: letters without a shape, and those that turn the others around. Some
 * scripts and emoji need the joiners between their letters, one or two at a time: more of them only hide something.
 */
export const UNSEEN =
  /(?!\n|\t|[\u200b-\u200d]|\ufe0f)[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800\ufffc\u{1d159}]|(?:[\u200b-\u200d]|\ufe0f){3,}/gu
/**
 * Joiners after no letter of such a script and no emoji, like in an English word or alone in a line, but in a keycap, and
 * before such a letter, as in "PDF" with a Persian ending.
 */
const STRAY =
  /(?<!(?![\p{ASCII}\p{Z}\u200b-\u200d]|\ufe0f).(?:[\u200b-\u200d]|\ufe0f)?)(?:\ufe0f(?!(?<=[\d#*]\ufe0f)\u20e3)|[\u200b-\u200d](?![\u200b-\u200d]?(?![\p{Script=Latin}\p{Script=Common}])\p{L}))/gu

/** A text without the letters that nobody sees, so that the user sees all of it. */
export function withoutUnseen(text: string): string {
  // Again, because what is left can stand beside other letters than before, until there is nothing more to take out.
  for (let is = text; ; ) {
    const next = is.replace(UNSEEN, '').replace(STRAY, '')
    if (next === is) return is
    is = next
  }
}

/** What stands in a name in the place of a mark that is more than a letter where the name is told, see `asName`. */
const INSTEAD: Readonly<Record<string, string>> = {
  ...{ '"': "'", '[': '(', ']': ')', '<': '‹', '>': '›', '|': '/', '\\': '/', '*': '', '`': '' },
}
/** The names that were read, because the tasks are listed all the time. */
const names = new Map<string, string>()

/**
 * The name of a task in one line of plain words. Agents write most names, and other agents read them and write them again:
 * so none ends the quotes around it, becomes a link, code or a part of a table there, or hides something.
 */
export function asName(text: string): string {
  const known = names.get(text)
  if (known !== undefined) return known
  const plain = withoutTaskLinks(withoutUnseen(text))
    .replace(/["[\]<>|\\*`]/g, (mark) => INSTEAD[mark] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (names.size >= 5_000) names.clear()
  names.set(text, plain)
  return plain
}

/** The name of a new task, from what it is given or from the first line of what it is asked. */
export const newName = (text: string, most = 60): string => begin(asName(text.split('\n')[0] ?? ''), most).trim()

/** A name as the eye reads it, to compare it with another: also without the joiners that its script needs. */
export const asSeen = (name: string): string =>
  withoutUnseen(name)
    .replace(/[\u200b-\u200d]|\ufe0f/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** A number with what it counts, like "1 task". */
export const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

/** Words as the beginning of a sentence. */
export const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** What keeps its first letter inside a sentence too. */
const NAMES = ['Vecdo', 'GitHub', 'Docker', 'Claude', 'Codex', 'Antigravity']

/** Words as they go on in a sentence. A name with which they begin stays as it is. */
export const lowerFirst = (text: string): string =>
  NAMES.some((name) => text.startsWith(name)) ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`

/** How the bot names a task: the start of the id of its chat, which is enough to find it and costs few tokens. */
export const shortId = (id: string): string => id.slice(0, 8)

/**
 * A day with its time as people say it, like "2026-12-28 4:05 PM", as a program does: "2026-12-28T16:05". Anything else
 * stays as it is. The bot tells the owner times that way, so it also writes them so where Vecdo reads one.
 */
export function in24Hours(text: string): string {
  const said = /^(\d{4}-\d{2}-\d{2})(?:T|\s+)(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i.exec(text.trim())
  const [, day, hour, minute = '00', half = ''] = said ?? []
  const hours = Number(hour)
  if (!day || hours < 1 || hours > 12) return text
  return `${day}T${String((hours % 12) + (half.toLowerCase() === 'p' ? 12 : 0)).padStart(2, '0')}:${minute}`
}
