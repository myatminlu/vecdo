import type { Chat, ChatEvent } from '@vecdo/protocol'
import { isUnreadChat } from '../shell/plan.ts'
import { sameDeep } from '../state/same.ts'
import { type Block, isOwnWords, seqOf } from './transcript.ts'
import type { Folded } from './wakes.ts'

// What of a chat is new to the user, as they asked on 2027-01-01: a line says where it begins, and a button leads there. The
// line goes by how far the engine knows that they have read (`Chat.readSeq`), as the dot of an unread chat in the lists does,
// so the two never say something else. It stays where it is while they read, and goes with them: once they leave the chat or
// write in it. No React here, so that tests can check it.

/** What the user sees of a chat now: all that comes into it, only what they read further `up` in it, or `none` of it. */
export type Sees = 'all' | 'up' | 'none'

/** Where the line is for who looks at the chat. */
export type Side = 'above' | 'shows' | 'below'

/**
 * A stretch of a chat that is new: what came after the event `from`, up to `to`, or `null` while it goes on with what comes.
 * `whole`: what its agent was saying then is new as a whole, because nobody saw the end of that. Where the user reads further
 * up in it, a line above it would move what they read.
 */
export interface Part {
  from: number
  to: number | null
  whole: boolean
}

/** What the user has seen of a chat since they came to it. */
export interface Visit {
  chatId: string
  part: Part | null
  /** The chat stood in the lists as unread when they came, or they marked it so: there is a line in any case. */
  unread: boolean
  /** They marked it as unread while it was on the screen. */
  byHand: boolean
  /** They had the line in sight. Whoever jumped over it has not come to it yet. */
  passed: boolean
  /** The part began while nobody saw the chat in this window, so they may have read it in another one. */
  alone: boolean
  /** The newest event that they saw here. */
  saw: number
  /** How it was at the last look: what they saw, and how far the engine knew that they had read. */
  sees: Sees
  read: number
}

/** How it is now. */
export interface Now {
  chat: Pick<Chat, 'id' | 'status' | 'lastSeq' | 'readSeq' | 'rests' | 'lined' | 'answered'>
  /** The newest event that the chat shows. The engine does not tell `chat` anew for each word that an agent writes. */
  drawn: number
  /** The chat is on the screen, with the window in front and nothing over it. */
  seen: boolean
  /** They read further up in it, also while it is not seen. */
  up: boolean
  /** Where the line of the part that began after the event `of` is. `null`: nobody has looked yet. */
  line: { of: number; at: Side } | null
  /** Whether there is something to read in this part. */
  hasNews: (part: Part) => boolean
  /** They are sending something. */
  sends: boolean
}

export const seesOf = ({ seen, up }: Pick<Now, 'seen' | 'up'>): Sees => (!seen ? 'none' : up ? 'up' : 'all')

/** The newest event that they have seen: at the end of the chat all that it shows, and else what it showed there last. */
export const sawOf = ({ sees, saw }: Pick<Visit, 'sees' | 'saw'>, drawn: number): number =>
  sees === 'all' ? Math.max(saw, drawn) : saw

/** The user comes to a chat. What they have not read yet by then is new. */
function arrives({ chat, drawn, ...now }: Now): Visit {
  const read = chat.readSeq ?? chat.lastSeq
  return {
    ...{ chatId: chat.id, unread: isUnreadChat(chat), byHand: false, passed: false, alone: false },
    ...{ part: Math.max(chat.lastSeq, drawn) > read ? { from: read, to: null, whole: true } : null },
    ...{ saw: read, sees: seesOf(now), read },
  }
}

/**
 * What the user has seen of the chat by now, the same object while nothing of it changed. Asked again with the same it says
 * the same. What comes while they look at the end of the chat is none of the part: they read it as it comes. What comes
 * while they read further up, while another window is in front or while something lies over the chat is. One line is there
 * at most: it goes to what is newer only after they had it in sight, and never from where they read.
 */
export function visitOf(before: Visit | null, now: Now): Visit {
  const { chat, drawn, line, hasNews } = now
  const last = Math.max(chat.lastSeq, drawn)
  const read = chat.readSeq ?? chat.lastSeq
  const sees = seesOf(now)
  const next = before?.chatId === chat.id ? { ...before } : arrives(now)
  // They look away, and have seen all that was there by then.
  if (sees !== 'all') next.saw = sawOf(next, drawn)
  const begins = (part: Part, alone: boolean) =>
    Object.assign(next, { part, unread: false, byHand: false, passed: false, alone })
  /** One that they have not come to yet has what comes now too, and one that they know gives its place to that. */
  const goesOn = (from: number, alone: boolean) => {
    // Without anything to read there is no line, and so nothing to come to.
    const part = next.part && (next.unread || hasNews(next.part)) ? next.part : null
    if (part && !next.passed) {
      if (part.to !== null) next.part = { ...part, to: null }
      return
    }
    const isRead = part !== null && now.up && line?.of === part.from && line.at === 'shows'
    const newer: Part = { from, to: null, whole: !now.up }
    if (!isRead && from > (part?.from ?? -1) && hasNews(newer)) begins(newer, alone)
  }

  if (read < next.read) {
    // They marked it as unread, which says that they have not read its last answer.
    const part: Part = { from: read, to: last, whole: true }
    Object.assign(next, { part, unread: true, byHand: true, passed: false })
  } else if (next.byHand && read >= chat.lastSeq) Object.assign(next, { part: null, byHand: false })
  if (next.sees === 'none' || sees === 'none') {
    // Nobody saw here what came since the last look. What they read meanwhile in another window is not new.
    if (next.alone && next.part && read > next.part.from) next.part = last > read ? { ...next.part, from: read } : null
    const from = Math.max(next.saw, read)
    if (last > from) goesOn(from, true)
  }
  if (sees === 'up' && last > next.saw) goesOn(next.saw, false)
  if (sees === 'all') {
    if (next.part?.to === null) next.part = { ...next.part, to: last }
    next.saw = Math.max(next.saw, chat.lastSeq)
  }
  if (sees !== 'none') {
    next.alone = false
    if (next.part && line?.of === next.part.from && line.at === 'shows') next.passed = true
  }
  // An engine from before it kept how far they have read says of nothing that it is new.
  if (now.sends || chat.readSeq === undefined) next.part = null
  Object.assign(next, { sees, read })
  return before && sameDeep(before, next) ? before : next
}

/** What the user reads in a chat: what its agent said and showed, cards, and that the work ended where it should not have. */
const READS: ReadonlySet<Block['type']> = new Set([
  ...(['text', 'artifact', 'file', 'delivered', 'followup', 'left', 'steps', 'merge', 'goal', 'handed'] as const),
  ...(['lead.asked', 'lend.asked', 'card.asked'] as const),
])
/** Cards that come by themselves, and not with an answer. */
const ALONE: ReadonlySet<Block['type']> = new Set(['goal', 'handed', 'merge'])
/** Lines at the end of a turn, which are about its answer. */
const ENDS: ReadonlySet<Block['type']> = new Set(['worked', 'done', 'unread', 'did'])

/** What the user wrote here themselves, also in another app. */
const isTheirs = (block: Block): boolean =>
  isOwnWords(block) && !block.woke && !block.letDo && (block.by ?? 'user') === 'user'

/** What Vecdo Bot, the Decider or another task wrote to the agent of this chat. */
const isOfOthers = (block: Block): boolean =>
  block.type === 'user' && (block.byBot === true || block.byDecider === true || block.by === 'task')

const isNews = (block: Block): boolean =>
  READS.has(block.type) ||
  isOfOthers(block) ||
  (block.type === 'note' && (block.note.kind === 'failed' || block.note.kind === 'waits'))

/** How many answers and cards these are. All that came after one message is one, and so is what is being written now. */
function countOf(blocks: readonly Block[]): number {
  let count = 0
  let isOpen = false
  for (const block of blocks) {
    if (block.type === 'user') isOpen = false
    else if (ALONE.has(block.type)) count += 1
    else if (isNews(block) && !isOpen) {
      count += 1
      isOpen = true
    }
  }
  return count
}

/** How much of that came after this block. None where it is not there any more, like after Undo. */
export function newsSince(blocks: readonly Block[], since: string | undefined, stands: Shown['stands'] = () => true) {
  const at = blocks.findLastIndex(({ key }) => key === since)
  return at < 0 ? 0 : countOf(blocks.slice(at + 1).filter(({ type, key }) => type === 'user' || stands(key)))
}

/** Where the line stands, and how much is new. */
export interface NewLine {
  /** The block above which it stands. `null`: what is new began before the part of the chat that is read. */
  key: string | null
  count: number
}

/** What is read of a chat. */
export interface Shown {
  blocks: readonly Block[]
  events: readonly ChatEvent[]
  /** How many events are before these. */
  start: number
  /** Its agent works, so that what it said last may go on. */
  running: boolean
  /** Whether a block stands in the chat by itself, and not behind a line that folds several. */
  stands?: (key: string) => boolean
}

/** What its agent was saying when the part began and has said to its end since. */
function grownIn({ blocks, events, start, running }: Shown, { from, to, whole }: Part): Block | undefined {
  if (!whole) return undefined
  // The number of an event says where it is among these.
  let at = Math.max(0, from - start)
  for (; at < events.length; at++) {
    const event = events[at]?.event
    if (event?.type === 'text.delta' && event.text.trim() !== '') break
  }
  const seq = events[at]?.seq
  if (seq === undefined || (to !== null && seq > to) || blocks.some((block) => seqOf(block) === seq)) return undefined
  const grown = blocks.findLast((block) => block.type === 'text' && seqOf(block) <= from)
  return running && grown === blocks.at(-1) ? undefined : grown
}

/**
 * The line of what is new in a chat. `null`: nothing is. What the user wrote themselves they wrote after all that they had
 * read, so the line never stands before it. It stands above the first thing to read, never above a step or "Done", and where
 * only such came into a chat that the lists call unread, above its last answer.
 */
export function lineOf(shown: Shown, { part, unread }: Pick<Visit, 'part' | 'unread'>): NewLine | null {
  if (!part) return null
  const { blocks, start, stands = () => true } = shown
  const after = blocks.slice(blocks.findLastIndex(isTheirs) + 1)
  const came = after.filter((block) => {
    const seq = seqOf(block)
    return seq > part.from && (part.to === null || seq <= part.to) && (block.type === 'user' || stands(block.key))
  })
  const isWhole = part.from >= start || after.length < blocks.length
  if (!isWhole) return { key: null, count: Math.max(1, countOf(came)) }
  const grown = grownIn(shown, part)
  const news = grown && after.includes(grown) ? [grown, ...came] : came
  const first = news.find(isNews)
  if (first) {
    // The card of what an answer asks is a part of that.
    const before = after.slice(0, after.indexOf(first))
    const of = first.type === 'left' ? before.findLast(({ type }) => type === 'text' || type === 'user') : undefined
    return { key: of?.type === 'text' ? of.key : first.key, count: Math.max(1, countOf(news)) }
  }
  if (!unread) return null
  const answer = after.findLast(({ type }) => type === 'text') ?? came.find(({ type }) => !ENDS.has(type))
  const folded = came.find((block) => block.type === 'user')
  const above = folded ?? answer
  return above ? { key: above.key, count: 1 } : null
}

/** The line among the blocks of a chat. */
export interface LineBlock {
  type: 'new'
  key: 'new'
}

/** Whether this stands in the chat for the block with a key, like a line behind which several are folded. */
function holds(shown: Folded, key: string): boolean {
  if (shown.key === key) return true
  if (shown.type === 'answers') return shown.answers.some((answer) => answer.key === key)
  if (shown.type === 'stuck') return shown.goals.some((goal) => goal.key === key)
  return shown.type === 'quiet' && shown.wakes.some((wake) => wake.key === key)
}

/** What a chat shows, with the line above this block of it. */
export function withLine(shown: readonly Folded[], above: string | null): readonly (Folded | LineBlock)[] {
  const at = above === null ? -1 : shown.findIndex((one) => holds(one, above))
  return at < 0 ? shown : [...shown.slice(0, at), { type: 'new', key: 'new' }, ...shown.slice(at)]
}
