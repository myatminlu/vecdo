import type { ChatEvent, Quote, TurnEvent } from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import { quoteFor } from './replies.ts'
import type { Store } from './store.ts'
import { shortId } from './vecdo-bot-lines.ts'
import { isOwners } from './whose-words.ts'

// Vecdo Bot answers each of several messages of the user by itself, as the owner asked on 2027-01-01: of one long answer to
// three questions nobody saw what was for which. The bot writes in a line of its own which message its next words are for,
// by the number that Vecdo gave that. The line never reaches the chat: the engine takes it out and looks the message up in
// its database. So nobody is quoted with what they did not write, whatever a task, a page or the bot says, and a number that
// is none of theirs quotes nothing.

const OPENS = '[[answers'
const CLOSES = ']]'
/** What a model may put around such a line, which it is not about. */
const AROUND = ' \t*_`#>-'
/** A longer line is none of these. */
const LONGEST = 1_000
/** So many of their last messages it may answer, also those of turns before, like one that was cut off. */
const LAST = 60

/** The line that the bot writes before an answer. `words`: of one of several things that the message asks. */
export const answersLine = (numbers: string, words?: string): string =>
  `${OPENS} ${numbers}${words ? `: ${words}` : ''}${CLOSES}`

/** What Vecdo says above a message of the user, so that the bot can name it. */
export const numberOf = (id: string): string => `# ENGINE: this is message ${shortId(id)}\n\n`

/** Whom the next words are for, as the bot wrote it. */
export interface Meant {
  numbers: string[]
  words: string | null
}

const outOf = (text: string): string => {
  let at = 0
  while (at < text.length && AROUND.includes(text[at] as string)) at++
  return text.slice(at)
}

/** `maybe`: more of the line has to come before anybody can tell. `null`: it is a line like any other. */
function readLine(line: string): 'maybe' | { meant: Meant; rest: string } | null {
  const own = outOf(line)
  if (own.length < OPENS.length) return OPENS.startsWith(own) ? 'maybe' : null
  if (!own.startsWith(OPENS)) return null
  const end = own.indexOf(CLOSES)
  if (end < 0) return own.length < LONGEST && !own.includes('\n') ? 'maybe' : null
  const inside = own.slice(OPENS.length, end)
  const colon = inside.indexOf(':')
  const numbers = (colon < 0 ? inside : inside.slice(0, colon)).split(',').map((one) => one.trim())
  const words = colon < 0 ? '' : inside.slice(colon + 1).trim()
  // What closes around it what was opened before it, like the signs of bold words.
  const around = line.slice(0, line.length - own.length).trim()
  const after = own.slice(end + CLOSES.length)
  const rest = around && after.startsWith(around) ? after.slice(around.length) : after
  return { meant: { numbers: numbers.filter(Boolean), words: words || null }, rest }
}

/** What the bot writes, piece by piece as it comes, with the lines that say whom the words after them answer apart. */
export class AnswersApart {
  /** The beginning of a line that may be one of these, which waits for the rest of it. */
  #line = ''
  #begins = true
  /** One of these has just ended, so the empty lines after it are none of the answer. */
  #skips = false

  push(text: string): (string | Meant)[] {
    const said: (string | Meant)[] = []
    for (let from = 0; from < text.length; ) {
      const next = text.indexOf('\n', from)
      const to = next < 0 ? text.length : next + 1
      this.#take(text.slice(from, to), said)
      from = to
    }
    return said
  }

  /** What still waits when something else comes. Of a line that was cut off nobody has anything. */
  flush(): string {
    const line = this.#line
    this.#line = ''
    this.#begins = true
    return outOf(line).startsWith(OPENS) ? '' : line
  }

  #take(piece: string, said: (string | Meant)[]): void {
    const isLine = this.#begins || this.#line !== ''
    const line = this.#line + piece
    const isOver = piece.endsWith('\n')
    this.#line = ''
    this.#begins = isOver
    const read = isLine ? readLine(line) : null
    if (read === 'maybe' && !isOver) this.#line = line
    else if (read === null || read === 'maybe') this.#say(line, said)
    else {
      said.push(read.meant)
      this.#skips = true
      this.#say(read.rest, said)
    }
  }

  #say(words: string, said: (string | Meant)[]): void {
    const text = this.#skips ? words.trimStart() : words
    if (!text) return
    this.#skips = false
    const last = said.at(-1)
    if (typeof last === 'string') said[said.length - 1] = last + text
    else said.push(text)
  }
}

type Begins = Extract<TurnEvent, { type: 'answer.begins' }>

/**
 * What the chat keeps of such a line: the messages of the user that it names, with their own words. `null`: it names none
 * that they wrote there, or goes on with the answer that stands right before it.
 */
export function answerBegins(
  store: Store,
  turn: { id: string; chatId: string },
  { numbers, words }: Meant,
): Begins | null {
  const own = store.ownerWords(turn.chatId, LAST)
  const meant = own.filter(({ id }) => numbers.some((number) => number.length >= 8 && id.startsWith(number)))
  if (meant.length === 0) return null
  // The words of one of several questions count for the message that has them, and for no other.
  const only = meant.length === 1 ? words : null
  const to = meant.map(({ seq, at }) => quoted(store, turn.chatId, { seq, at }, only))
  const events = store.eventsOf(turn.id)
  const before = events.findLast(({ event }) => event.type === 'answer.begins')?.event as Begins | undefined
  if (before && isSame(before.to, to)) return null
  const there = events.filter(({ event }: ChatEvent) => isOwners(event)).map(({ seq }) => seq)
  const isAll =
    there.length > 0 && there.length === to.length && there.every((seq) => to.some((one) => one.seq === seq))
  const alone = !before && isAll && !to.some(({ part }) => part)
  return { type: 'answer.begins', to, ...(alone ? { alone } : {}) }
}

/** A message of the user in its own words, or by the names of its files where it has none. */
function quoted(store: Store, chatId: string, { seq, at }: { seq: number; at: number }, words: string | null): Quote {
  const event = store.eventAt(chatId, seq)?.event
  const { text = '', attachments = [], folders = [] } = event && isOwners(event) ? event : {}
  if (text.trim()) return quoteFor(store, chatId, { seq, ...(words ? { words } : {}) })
  const names = [...attachments.map(({ name }) => name), ...folders.map(({ path }) => path.split('/').at(-1))]
  return { ...{ chatId, seq, at, who: 'user' }, text: withoutSecrets(names.join(', ')) }
}

const isSame = (one: readonly Quote[], other: readonly Quote[]): boolean =>
  one.length === other.length && one.every((quote, n) => quote.seq === other[n]?.seq && quote.text === other[n]?.text)
