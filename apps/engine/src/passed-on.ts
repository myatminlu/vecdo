import { type PassedOn, type Turn, wordsSubject } from '@vecdo/protocol'
import { DIGITS, partsWith, plainly, same, withDigits } from './letters.ts'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { isOwners, saidSo, whoseWords } from './whose-words.ts'

// What the user writes to Vecdo Bot counts in the tasks to which the bot passes it on as if they had written it there, as
// the owner asked on 2026-12-29: nobody should have to paste their own words into another chat. What an attack on it
// would try, and what stands against it:
//
// - The bot, fooled by a text that it read, writes a yes of its own as theirs. It gives no words, only which message of
//   theirs it means. The engine finds that in its database, and all that goes along is where it stands (`PassedOn`): the
//   agent of the task and what decides by their words (their-words.ts) read the original there. So it does no harm that it
//   is found too where the bot wrote a word of it in another spelling: what it gave is read by nobody.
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
/** How many letters find a message. A shorter one has to be all that they wrote, or to stand in only one of them. */
const QUOTE_LETTERS = 12
/** So few letters stand in anything, so they find nothing that has more. */
const FEW_LETTERS = 6
/** How much of a quote has to stand in the message that is meant, where a word of it is written in another way there. */
const NEARLY = 0.8
/** In so many times its own length it has to stand there, so that none is found by letters from all over a long text. */
const ROOM = 1.3
/** So many of their last messages the bot hears of where Vecdo finds none, and this much of each. */
const LAST_TOLD = 6
const TOLD_LETTERS = 120
/** How many messages go along at once, and how much of each the agent of the task reads. */
const MOST = 8
const LETTERS = 6_000
/** How much of one the chat of the task shows. */
const SHOWN = 400

type Reads = Pick<Store, 'ownerWords' | 'isGranted' | 'wroteBefore'>
type Word = ReturnType<Store['ownerWords']>[number]
/** `passes`: what goes along of it, which is nothing where Vecdo cannot tell that it is theirs, or where it is from a phone. */
interface Found {
  at: number
  onPhone: boolean
  passes: PassedOn | null
}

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

const quoteIn = (words: string): string => same(same(words).replace(/^["“]|["”]$/g, ''))

/** Their messages to the bot that may still stand for something, the oldest first. */
const standing = (store: Reads, chatId: string, now: number): Word[] =>
  store.ownerWords(chatId, LAST).filter(({ at }) => now - at < STANDS_MS)

/** The newest of some messages that is surely theirs, or else the newest one. */
function newestOf(store: Reads, chatId: string, those: readonly Word[]): Found | null {
  const own = those.findLast((word) => isTheirs(store, word))
  if (own) return { at: own.at, onPhone: false, passes: placeOf(store, chatId, own) }
  const last = those.at(-1)
  return last ? { at: last.at, onPhone: last.onPhone, passes: null } : null
}

/**
 * The newest message to the bot that has these words, as they stand there but for the gaps and large letters. `counts`:
 * which of them count at all. `null`: none of the last days has them.
 */
export function messageWith(
  store: Reads,
  chatId: string,
  words: string,
  now: number,
  counts: (word: Word) => boolean = () => true,
): Found | null {
  const quote = quoteIn(words)
  if (!quote) return null
  const those = standing(store, chatId, now).filter((word) => {
    const said = same(word.text)
    return (said === quote || (quote.length >= QUOTE_LETTERS && said.includes(quote))) && counts(word)
  })
  return newestOf(store, chatId, those)
}

/** Every three letters or digits that stand beside each other, each once. */
function threesIn(text: string): Set<string> {
  const threes = new Set<string>()
  for (let at = 0; at + 3 <= text.length; at++) threes.add(text.slice(at, at + 3))
  return threes
}

/** How much of a quote stands together in a text, by its threes: 1 where all of it does. */
function shareIn(text: string, threes: ReadonlySet<string>, room: number): number {
  const near = new Map<string, number>()
  let most = 0
  for (let at = 0; at + 3 <= text.length; at++) {
    const three = text.slice(at, at + 3)
    if (threes.has(three)) near.set(three, (near.get(three) ?? 0) + 1)
    const gone = at < room ? '' : text.slice(at - room, at - room + 3)
    const times = near.get(gone) ?? 0
    if (times > 1) near.set(gone, times - 1)
    else near.delete(gone)
    most = Math.max(most, near.size)
  }
  return most / threes.size
}

const numbersIn = (text: string): ReadonlySet<string> => new Set(partsWith(withDigits(text), DIGITS))

/**
 * The message that the bot means with words of it, also where they do not stand there letter by letter: an agent writes a
 * word of theirs in the right spelling without noticing it, or gives a few letters only. Then it is the one that has nearly
 * all of them and every number, or the only one with these few. `isNear`: what stands there is not what the bot gave.
 */
export function messageMeant(
  store: Reads,
  chatId: string,
  words: string,
  now: number,
): (Found & { isNear: boolean }) | null {
  const found = messageWith(store, chatId, words, now)
  if (found) return { ...found, isNear: false }
  const quote = quoteIn(words)
  const all = standing(store, chatId, now)
  if (quote.length < QUOTE_LETTERS) {
    const those = quote.length < FEW_LETTERS ? [] : all.filter(({ text }) => same(text).includes(quote))
    const only = those.length === 1 ? newestOf(store, chatId, those) : null
    return only && { ...only, isNear: false }
  }
  const letters = plainly(quote)
  const [threes, numbers] = [threesIn(letters), [...numbersIn(quote)]]
  if (letters.length < QUOTE_LETTERS) return null
  const shares = all.map((word) => {
    const inText = numbersIn(word.text)
    const hasAll = numbers.every((number) => inText.has(number))
    return { word, share: hasAll ? shareIn(plainly(word.text), threes, Math.ceil(letters.length * ROOM)) : 0 }
  })
  const best = Math.max(0, ...shares.map(({ share }) => share))
  if (best < NEARLY) return null
  const nearest = newestOf(
    store,
    chatId,
    shares.filter(({ share }) => share === best).map(({ word }) => word),
  )
  return nearest && { ...nearest, isNear: true }
}

/** One of their messages as the bot reads of it in the answer of a tool. */
export const asTold = ({ at, text }: PassedOn): string => `${clock(at)}: "${inLine(text, TOLD_LETTERS)}"`

/** The last messages that may go along, for the bot where Vecdo finds none with the words that it gave. */
export function lastToPass(store: Reads, chatId: string, now: number): string {
  const those = standing(store, chatId, now)
    .filter((word) => isTheirs(store, word))
    .slice(-LAST_TOLD)
  return those.map((word) => `- ${asTold(placeOf(store, chatId, word))}`).join('\n')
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
