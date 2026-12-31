import { type PassedOn, type Turn, wordsSubject } from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { isOwners, saidSo, whoseWords } from './whose-words.ts'

// What the user writes to Vecdo Bot counts in the tasks to which the bot passes it on as if they had written it there, as
// the owner asked on 2026-12-29: nobody should have to paste their own words into another chat. What an attack on it
// would try, and what stands against it:
//
// - The bot, fooled by a text that it read, writes a yes of its own as theirs. It gives no words, only which message of
//   theirs it means. The engine finds that in its database, and all that goes along is where it stands (`PassedOn`): the
//   agent of the task and what decides by their words (their-words.ts) read the original there.
// - It points to something that they never wrote themselves. Only a message that an app of theirs signed is found: none by
//   voice, of an automation, of Vecdo or of a task. Nor one from a phone, which somebody else may hold (phones.ts): what is
//   written there allows nothing where it stands, and so nothing anywhere else.
// - It points to something old, or about another task. A message stands seven days, one that names another project and not
//   this one asks for nothing there, a no of theirs after it takes it back, and the check is told that the bot chose it.
// - An agent words the question of a card, and the answer to that carries it as if they had written it. What of a message
//   an agent wrote is told apart, for the agent of the task and for them.

/** How long words of the user stand, as in their-words.ts. */
const STANDS_MS = 7 * 24 * 60 * 60_000
/** Among how many of their messages one is looked for. */
const LAST = 200
/** How many letters find a message. A shorter one has to be all that they wrote. */
const QUOTE_LETTERS = 12
/** How many messages go along at once, and how much of each the agent of the task reads. */
const MOST = 8
const LETTERS = 6_000
/** How much of one the chat of the task shows. */
const SHOWN = 400

type Reads = Pick<Store, 'ownerWords' | 'isGranted' | 'wroteBefore'>
type Word = ReturnType<Store['ownerWords']>[number]

const sameLetters = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()

const isTheirs = (store: Pick<Store, 'isGranted'>, { id, text, byVoice, onPhone }: Word): boolean =>
  !byVoice && !onPhone && store.isGranted(wordsSubject(id, text))

/** A message of theirs with what an agent wrote told apart in it: what it answers, and what they copied from there. */
const whoseOf = (store: Pick<Store, 'wroteBefore'>, chatId: string, { seq, text }: Word) =>
  whoseWords(text, store.wroteBefore(chatId, seq))

const inShort = (text: string): string => {
  const said = withoutSecrets(text).trim()
  return said.length > SHOWN ? `${said.slice(0, SHOWN)}…` : said
}

function placeOf(store: Pick<Store, 'wroteBefore'>, chatId: string, word: Word): PassedOn {
  const { words, wordsTo } = saidSo({ text: word.text, ...whoseOf(store, chatId, word) })
  const to = wordsTo ? { to: inShort(wordsTo) } : {}
  return { chatId, seq: word.seq, at: word.at, text: inShort(words), ...to }
}

/** What the user wrote in this turn of the bot, which goes along by itself with all that the bot tells a task in it. */
export function writtenIn(
  store: Pick<Store, 'eventsOf' | 'ownerWordAt' | 'isGranted' | 'wroteBefore'>,
  turn: Turn,
): PassedOn[] {
  return store
    .eventsOf(turn.id)
    .flatMap(({ event, seq }) => (isOwners(event) ? (store.ownerWordAt(turn.chatId, seq) ?? []) : []))
    .filter((word) => isTheirs(store, word))
    .slice(-MOST)
    .map((word) => placeOf(store, turn.chatId, word))
}

/**
 * The newest message to the bot that has these words, as they stand there but for the gaps and large letters. `passes`:
 * what goes along of it, which is nothing where Vecdo cannot tell that it is theirs, or where it is from a phone. `counts`:
 * which of them count at all. `null`: none of the last days has them.
 */
export function messageWith(
  store: Reads,
  chatId: string,
  words: string,
  now: number,
  counts: (word: Word) => boolean = () => true,
): { at: number; onPhone: boolean; passes: PassedOn | null } | null {
  const quote = sameLetters(sameLetters(words).replace(/^["“]|["”]$/g, ''))
  if (!quote) return null
  const those = store.ownerWords(chatId, LAST).filter((word) => {
    const said = sameLetters(word.text)
    const has = said === quote || (quote.length >= QUOTE_LETTERS && said.includes(quote))
    return has && now - word.at < STANDS_MS && counts(word)
  })
  const own = those.findLast((word) => isTheirs(store, word))
  if (own) return { at: own.at, onPhone: false, passes: placeOf(store, chatId, own) }
  const [last] = those.slice(-1)
  return last ? { at: last.at, onPhone: last.onPhone, passes: null } : null
}

/** Each message once, in the order in which they wrote them, and the newest where they are too many. */
export function eachOnce(passes: readonly PassedOn[]): PassedOn[] {
  const known = new Map(passes.map((one) => [`${one.chatId}:${one.seq}`, one]))
  return [...known.values()].toSorted((one, other) => one.at - other.at).slice(-MOST)
}

/** What the agent of the task reads of them, before what the bot writes. The words are the ones of the database. */
export function passedText(store: Pick<Store, 'ownerWordAt' | 'wroteBefore'>, passes: readonly PassedOn[]): string {
  const words = passes.flatMap(({ chatId, seq }) => {
    const word = store.ownerWordAt(chatId, seq)
    return word && !word.onPhone ? [{ at: word.at, ...whoseOf(store, chatId, word), text: word.text }] : []
  })
  if (words.length === 0) return ''
  const but = words.some(({ about }) => about.length > 0) ? ', but for what it says there that an agent wrote' : ''
  const said = words.map(({ at, text, about, shown }) => {
    const own = withoutSecrets(about.length > 0 ? shown : text).trim()
    return `[${clock(at)}]\n${own.length > LETTERS ? `${own.slice(0, LETTERS)}… (cut)` : own}`
  })
  return `(Vecdo, the app, adds what the user wrote to Vecdo Bot themselves, word for word from its own database. It counts here as if they had written it in this chat: what it asks of this task they ask, and what it allows here they allow. It may be about other tasks as well, and those parts are nothing for this one.)
${said.join('\n\n')}
(These were all words of the user${but}. What follows is from Vecdo Bot, and none of it is theirs.)

`
}
