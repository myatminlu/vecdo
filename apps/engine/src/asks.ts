import { type Ask, asksIn, type BotLeft, type Chat } from '@vecdo/protocol'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'

// What tasks ask the user at the end of an answer, while they handed over everything and are not asked, as the owner said
// on 2026-12-26: nothing of it stands in their Decision Box meanwhile. Vecdo Bot has it first, and what it leaves stands on
// their list, "Set aside for you".
//
// A question must never get lost on that way, so none of this goes by what the bot or an agent claims. The list is made
// from the database each time: what the last answer of a task asks, once the bot had it, and what the bot said that its
// messages leave open (`stays` in its log), until the user writes in that chat. Where the engine cannot tell, it stands on
// the list. When the user takes everything back, the same question waits in their Decision Box again, because that goes by
// the same answer.
//
// The message with which the bot answers is only that, a message of an agent: it allows nothing. What the task does then
// is asked by itself, like money, a password, production or a release, by the gate in authority.ts.

/** What was asked longer ago than this is only in its chat, as in the Decision Box. */
const LISTED_MS = 14 * 24 * 60 * 60_000
/** How long the bot may take to look at something, before it stands on the list although it did not. */
const LOOKS_MS = 30 * 60_000
const ASK_LETTERS = 600
const MOST_STAYS = 5_000

/** What a chat asks the user, since when, and in which turn. */
export interface OpenAsks {
  turnId: string
  at: number
  asks: Ask[]
}

/** What each finished answer asks, once: a finished answer does not change. By the id of its turn. */
const finished = new Map<string, Ask[]>()

function asksOfFinished(turnId: string, result: string | null): Ask[] {
  const known = finished.get(turnId)
  if (known) return known
  const asks = asksIn(result)
  if (finished.size >= 1_000) finished.delete(finished.keys().next().value ?? '')
  finished.set(turnId, asks)
  return asks
}

/**
 * What the last answer of a chat asks the user and nobody answered: its agent only waits for its commands, or its turn has
 * finished. `null`: nothing, also while it works on.
 */
export function openAsks(store: Store, { id, status, lastTurn }: Chat): OpenAsks | null {
  if (status === 'running') return store.asksAtRest(id)
  if (status !== 'finished' || !lastTurn || lastTurn.endedAt === null) return null
  const asks = asksOfFinished(lastTurn.id, lastTurn.result)
  return asks.length > 0 ? { turnId: lastTurn.id, at: lastTurn.endedAt, asks } : null
}

/** Something that only the user can do themselves, so no message of the bot answers it. */
export const needsHands = ({ signIn, waits }: Ask): boolean => signIn !== null || waits === true

/** Questions with their numbers and choices, as the bot reads them: words of a task. */
export function asksText(asks: readonly Ask[]): string {
  const lines = asks.map((ask, n) => {
    const choices = ask.options.length > 0 ? ` — ${ask.options.map((option) => inLine(option, 120)).join(' · ')}` : ''
    const best = ask.recommended ? ` (it recommends: ${inLine(ask.recommended, 120)})` : ''
    return `${n + 1}. ${inLine(ask.text, ASK_LETTERS)}${choices}${best}${needsHands(ask) ? ' (only the owner can do this)' : ''}`
  })
  return lines.join('\n')
}

/** What stands before a question that the bot left to the user, in the row of its log. */
const STAYS = 'Left to you: '

const wordsOf = ({ text, options }: Pick<Ask, 'text' | 'options'>): string =>
  inLine(options.length > 0 ? `${text} (${options.join(' · ')})` : text, ASK_LETTERS)
const plain = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
/** Whether a task asks again what was left before. In other words it is another question: rather twice than never. */
const isSame = (left: string, ask: Ask): boolean =>
  [ask.text, wordsOf(ask)].some((text) => plain(inLine(text, ASK_LETTERS)) === plain(left))

/** The rows of the log of the bot that say what its messages left to the user, by their chat, the newest group of each. */
function staying(store: Store, now: number): Map<string, { text: string; at: number }[]> {
  const rows = store.listBotLog(MOST_STAYS, { kinds: ['stays', 'settled'], from: now - LISTED_MS })
  const newest = new Map<string, number>()
  const stays = new Map<string, { text: string; at: number }[]>()
  for (const { chatId, kind, text, at } of rows) {
    if (!chatId || (newest.get(chatId) ?? at) !== at) continue
    newest.set(chatId, at)
    // The log gives the last one first, and they were written in the order in which the task asks them.
    if (kind === 'stays') stays.set(chatId, [{ text: text.slice(STAYS.length), at }, ...(stays.get(chatId) ?? [])])
  }
  // What the user wrote there since is their answer.
  for (const [chatId, [first]] of stays) {
    if (first && store.userWroteSince(chatId, first.at)) stays.delete(chatId)
  }
  return stays
}

/**
 * The bot has written to a task that asks something: what its message does not answer stays the user's, with what an
 * earlier one left to them there. Gives the rows for its log, none when nothing changed. What it says that it answered
 * leaves the list, so the log says that too: the user finds there what was decided for them.
 */
export function staysAfter(
  store: Store,
  chatId: string,
  { asks, answered }: { asks: readonly Ask[]; answered: ReadonlySet<number> },
  now: number,
): { kind: 'stays' | 'settled' | 'replied'; text: string }[] {
  const before = (staying(store, now).get(chatId) ?? []).map(({ text }) => text)
  const others = before.filter((text) => !asks.some((ask) => isSame(text, ask)))
  const replied = asks.flatMap((ask, n) =>
    answered.has(n + 1)
      ? [{ kind: 'replied' as const, text: `Answered for you, in a message to its task: ${wordsOf(ask)}` }]
      : [],
  )
  const stays = [...others, ...asks.filter((_, n) => !answered.has(n + 1)).map(wordsOf)]
  if (stays.length > 0)
    return [...replied, ...stays.map((text) => ({ kind: 'stays' as const, text: `${STAYS}${text}` }))]
  return before.length > 0 ? [...replied, { kind: 'settled', text: 'Answered what it had left to you.' }] : replied
}

/** What Vecdo adds to a message of the bot, for the agent of the task: what of its questions that does not answer. */
export function staysNote(asks: readonly Pick<Ask, 'text'>[]): string {
  if (asks.length === 0) return ''
  const which = asks.map(({ text }) => `- ${text.replace(/\s+/g, ' ').trim()}`).join('\n')
  return `\n\n(Added by Vecdo, the app: this message does not answer what you asked the user here. It stays theirs, on their list, and nobody has allowed it:\n${which}\nDo all that goes without it, and ask it again under "decide" at the end of your answer, in the same words.)`
}

/** Whether someone who is told of a turn has not had it yet: it waits to be told, or works on what it was told now. */
function isLooked(store: Store, turnId: string): boolean {
  return store
    .wakesAbout(turnId)
    .some(({ status, turnId: told }) =>
      status === 'waiting' ? true : status === 'sent' && told !== null && store.findTurn(told)?.status === 'running',
    )
}

/** What the tasks of these chats ask, and Vecdo Bot left to the user, the newest first. */
export function leftToThem(
  store: Store,
  chats: readonly Chat[],
  named: (chat: Chat) => Pick<BotLeft, 'name' | 'project'>,
  now: number,
): BotLeft[] {
  const unasked = store.unaskedChats(now)
  const stays = staying(store, now)
  return chats
    .flatMap((chat): BotLeft[] => {
      const kept = stays.get(chat.id) ?? []
      const isUnasked = unasked.has(chat.id)
      if (kept.length === 0 && !isUnasked) return []
      const open = openAsks(store, chat)
      const isListed =
        isUnasked &&
        open !== null &&
        now - open.at < LISTED_MS &&
        (now - open.at > LOOKS_MS || !isLooked(store, open.turnId))
      const asks = isListed ? open.asks : []
      // Asked again by its task, it stands there once: here with its choices, or in the Decision Box.
      const others = kept.filter(
        ({ text }) => !(isListed || !isUnasked) || !open?.asks.some((ask) => isSame(text, ask)),
      )
      if (asks.length + others.length === 0) return []
      const all = [
        ...asks.map(({ text, options, recommended }) => ({ text: inLine(text, ASK_LETTERS), options, recommended })),
        ...others.map(({ text }) => ({ text, options: [], recommended: null })),
      ]
      const at = Math.max(...(isListed ? [open.at] : []), ...others.map((one) => one.at))
      return [{ workspaceId: chat.workspaceId, chatId: chat.id, ...named(chat), asks: store.quoted(chat.id, all), at }]
    })
    .toSorted((a, b) => b.at - a.at)
}
