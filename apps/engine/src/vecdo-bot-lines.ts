import { withoutSecrets } from './masking.ts'

// Small words of what the engine tells Vecdo Bot (vecdo-bot-board.ts, managing.ts) and the user for it (cards.ts).

/** A text of someone else in one line, short, without secrets, so that a name can never look like a part of Vecdo. */
export function inLine(text: string, most: number): string {
  const line = withoutSecrets(text).replace(/\s+/g, ' ').trim()
  return line.length > most ? `${line.slice(0, most - 1)}…` : line
}

/**
 * What nobody sees on the screen, but an agent reads: letters without a shape, and those that turn the others around. Some
 * scripts and emoji need the joiners between their letters, one or two at a time: more of them only hide something.
 */
const UNSEEN =
  /(?!\n|\t|[\u200b-\u200d]|\ufe0f)[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]|(?:[\u200b-\u200d]|\ufe0f){3,}/gu
/** Joiners after no letter of such a script and no emoji, like in an English word or alone in a line, but in a keycap. */
const STRAY =
  /(?<!(?![\p{ASCII}\p{Z}\u200b-\u200d]|\ufe0f).(?:[\u200b-\u200d]|\ufe0f)?)(?:[\u200b-\u200d]|\ufe0f)(?!(?<=[\d#*]\ufe0f)\u20e3)/gu

/** A text without the letters that nobody sees, so that the user sees all of it. */
export const withoutUnseen = (text: string): string => text.replace(UNSEEN, '').replace(STRAY, '')

/** A name as the eye reads it, to compare it with another: also without the joiners that its script needs. */
export const asSeen = (name: string): string =>
  withoutUnseen(name)
    .replace(/[\u200b-\u200d]|\ufe0f/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** A number with what it counts, like "1 task". */
export const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

/** How the bot names a task: the start of the id of its chat, which is enough to find it and costs few tokens. */
export const shortId = (id: string): string => id.slice(0, 8)
