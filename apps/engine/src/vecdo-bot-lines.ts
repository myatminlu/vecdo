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
export const UNSEEN =
  /(?!\n|\t|[\u200b-\u200d]|\ufe0f)[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]|(?:[\u200b-\u200d]|\ufe0f){3,}/gu

/** A text without the letters that nobody sees, so that the user sees all of it. */
export const withoutUnseen = (text: string): string => text.replace(UNSEEN, '')

/** A number with what it counts, like "1 task". */
export const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

/** Words as the beginning of a sentence. */
export const upperFirst = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** How the bot names a task: the start of the id of its chat, which is enough to find it and costs few tokens. */
export const shortId = (id: string): string => id.slice(0, 8)
