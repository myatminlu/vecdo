import { withoutSecrets } from './masking.ts'

// Small words of what the engine tells Vecdo Bot (vecdo-bot-board.ts, managing.ts) and the user for it (cards.ts).

/** A text of someone else in one line, short, without secrets, so that a name can never look like a part of Vecdo. */
export function inLine(text: string, most: number): string {
  const line = withoutSecrets(text).replace(/\s+/g, ' ').trim()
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
