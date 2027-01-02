import type { Chat, ChatEvent } from '@vecdo/protocol'
import { isUnreadChat } from '../shell/plan.ts'
import { sameDeep } from '../state/same.ts'
import type { FamilyEvent } from './family.ts'
import { type Block, isOwnWords, seqOf } from './transcript.ts'
import type { Folded } from './wakes.ts'

// What of a chat is new to the user, as they asked on 2027-01-01: a line says where it begins, and a button leads there. The
// line goes by how far the engine knows that they have read (`Chat.readSeq`), as the dot of an unread chat in the lists does,
// so that none has the dot without the line. It stays where it is while they read, and goes with them: once they leave the chat
// or write in it. No React here, so that tests can check it.

/**
 * How far in a chat: up to its event `seq`, and in a main chat with the lines of its tasks up to the time `at`. These have no
 * number there, and are never before the event: 0 says nothing more of them than that.
 */
export interface Place {
  seq: number
  at: number
}

const furthest = (one: Place, other: Place): Place => ({
  seq: Math.max(one.seq, other.seq),
  at: Math.max(one.at, other.at),
})
/** Whether there is something at a place that is not there at the other one. */
const isBeyond = (one: Place, other: Place): boolean => one.seq > other.seq || one.at > other.at

/** What the user sees of a chat now: all that comes into it, only what they read further `up` in it, or `none` of it. */
export type Sees = 'all' | 'up' | 'none'

/** Where the line is for who looks at the chat. */
export type Side = 'above' | 'shows' | 'below'

/**
 * A stretch of a chat that is new: what came after `from`, up to `to`, or `null` while it goes on with what comes. `from` is
 * the same object as long as it is the same stretch. `whole`: what its agent was saying then is new as a whole, because
 * nobody saw the end of that. Where the user reads further up in it, a line above it would move what they read.
 */
export interface Part {
  from: Place
  to: Place | null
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
  /** How far they have seen it here. */
  saw: Place
  /** It has been drawn since they came. */
  isThere: boolean
  /** How it was at the last look: what they saw, and how far the engine knew that they had read. */
  sees: Sees
  read: number
}

/** How it is now. */
export interface Now {
  chat: Pick<Chat, 'id' | 'status' | 'lastSeq' | 'readSeq' | 'rests' | 'lined' | 'answered'>
  /**
   * How far the chat shows (`drawnTo`), nowhere before it has been read. The engine does not tell `chat` anew for each word
   * that an agent writes.
   */
  drawn: Place
  /** The chat is on the screen, with the window in front and nothing over it. */
  seen: boolean
  /** They read further up in it, also while it is not seen. */
  up: boolean
  /** Where the line of the part is that was new at the last look. `null`: nobody has looked yet. */
  line: Side | null
  /** Whether there is something to read in this part. */
  hasNews: (part: Part) => boolean
  /**
   * In a main chat: up to when they had seen what its tasks did there, the last time that it was on the screen. `null`:
   * nobody knows that, like after the app was closed.
   */
  knew: number | null
  /** They are sending something. */
  sends: boolean
  /** The last message in the chat that they wrote themselves (`wroteIn`), also in another app or on a card. */
  wrote: number
}

export const seesOf = ({ seen, up }: Pick<Now, 'seen' | 'up'>): Sees => (!seen ? 'none' : up ? 'up' : 'all')

/** How far they have seen it: at the end of the chat all that it shows, and else as far as it showed there last. */
export const sawOf = ({ sees, saw }: Pick<Visit, 'sees' | 'saw'>, drawn: Place): Place =>
  sees === 'all' ? furthest(saw, drawn) : saw

/** The user comes to a chat. What they have not read yet by then is new. */
function arrives({ chat, drawn, knew, ...now }: Now): Visit {
  const read = chat.readSeq ?? chat.lastSeq
  const saw: Place = { seq: read, at: knew ?? 0 }
  return {
    ...{ chatId: chat.id, unread: isUnreadChat(chat), byHand: false, passed: false, alone: false, isThere: false },
    ...{ part: Math.max(chat.lastSeq, drawn.seq) > read ? { from: saw, to: null, whole: true } : null },
    ...{ saw, sees: seesOf(now), read },
  }
}

/**
 * What the user has seen of the chat by now, the same object while nothing of it changed. Asked again with the same it says
 * the same. What comes while they look at the end of the chat is none of the part: they read it as it comes. What comes
 * while they read further up, while another window is in front or while something lies over the chat is. One line is there
 * at most: it goes to what is newer only after they had it in sight, and never from where they read.
 */
export function visitOf(before: Visit | null, now: Now): Visit {
  const { chat, drawn, line, hasNews, knew } = now
  const last = furthest({ seq: chat.lastSeq, at: 0 }, drawn)
  const read = chat.readSeq ?? chat.lastSeq
  const sees = seesOf(now)
  const next = before?.chatId === chat.id ? { ...before } : arrives(now)
  // They look away, and have seen all that was there by then.
  if (sees !== 'all') next.saw = sawOf(next, drawn)
  // They have written something after it: they are done with it, as where they send that here.
  if (next.part?.to && now.wrote > next.part.to.seq) Object.assign(next, { part: null, unread: false, byHand: false })
  const begins = (part: Part, alone: boolean) =>
    Object.assign(next, { part, unread: false, byHand: false, passed: false, alone })
  const showsLine = () => line === 'shows' && next.part !== null && next.part.from === before?.part?.from
  /** One that they have not come to yet has what comes now too, and one that they know gives its place to that. */
  const goesOn = (from: Place, alone: boolean) => {
    // Without anything to read there is no line, and so nothing to come to.
    const part = next.part && (next.unread || hasNews(next.part)) ? next.part : null
    if (part && !next.passed) {
      if (part.to !== null) next.part = { ...part, to: null }
      return
    }
    const isRead = part !== null && now.up && showsLine()
    const newer: Part = { from, to: null, whole: !now.up }
    if (!isRead && (!part || isBeyond(from, part.from)) && hasNews(newer)) begins(newer, alone)
  }

  if (!next.isThere && drawn.seq > 0) {
    next.isThere = true
    // What its tasks did since they were here last is new. Where nobody knows when that was, it is so only together with
    // what is new of the chat itself, as it stands in the lists.
    if (knew === null && !next.part) next.saw = furthest(next.saw, { seq: 0, at: drawn.at })
    else if (isBeyond(drawn, next.saw)) goesOn(next.saw, false)
  }
  if (read < next.read) {
    // They marked it as unread, which says that they have not read its last answer.
    const part: Part = { from: { seq: read, at: last.at }, to: last, whole: true }
    Object.assign(next, { part, unread: true, byHand: true, passed: false })
  } else if (next.byHand && read >= chat.lastSeq) Object.assign(next, { part: null, byHand: false })
  if (next.sees === 'none' || sees === 'none') {
    // Nobody saw here what came since the last look. What they read meanwhile in another window is not new.
    if (next.alone && next.part && read > next.part.from.seq) {
      const from: Place = { ...next.part.from, seq: read }
      next.part = isBeyond(last, from) ? { ...next.part, from } : null
    }
    const from = furthest(next.saw, { seq: read, at: 0 })
    if (isBeyond(last, from)) goesOn(from, true)
  }
  if (sees === 'up' && isBeyond(last, next.saw)) goesOn(next.saw, false)
  if (sees === 'all') {
    if (next.part?.to === null && next.isThere) next.part = { ...next.part, to: last }
    next.saw = furthest(next.saw, { seq: chat.lastSeq, at: 0 })
  }
  if (sees !== 'none') {
    next.alone = false
    if (showsLine()) next.passed = true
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
/** The same of a task in its main chat, beside that it failed. */
const READS_OF_TASK: ReadonlySet<FamilyEvent['kind']> = new Set(['said', 'asked', 'artifact', 'files', 'delivered'])
/** Cards that come by themselves, and not with an answer. */
const ALONE: ReadonlySet<Block['type']> = new Set(['goal', 'handed', 'merge'])
/** Lines at the end of a turn, which are about its answer. */
const ENDS: ReadonlySet<Block['type']> = new Set(['worked', 'done', 'unread', 'did'])

/** What the user wrote here themselves, also in another app. */
const isTheirs = (block: Block): boolean =>
  isOwnWords(block) && !block.woke && !block.letDo && (block.by ?? 'user') === 'user'

/** The event of the last message that they wrote themselves, 0 where there is none. */
export const wroteIn = (blocks: readonly Block[]): number =>
  seqOf(blocks.findLast((block) => isTheirs(block) && seqOf(block) > 0) ?? { key: '0' })

/** What Vecdo Bot, the Decider or another task wrote to the agent of this chat. */
const isOfOthers = (block: Block): boolean =>
  block.type === 'user' && (block.byBot === true || block.byDecider === true || block.by === 'task')

const isNews = (block: Block): boolean => {
  if (block.type === 'member') {
    const { line } = block
    return READS_OF_TASK.has(line.kind) || (line.kind === 'ended' && line.how === 'failed')
  }
  return (
    READS.has(block.type) ||
    isOfOthers(block) ||
    (block.type === 'note' && (block.note.kind === 'failed' || block.note.kind === 'waits'))
  )
}

/** Whether something else follows after this in what its agent, or that task of it, says: a message to that. */
const endsAnswer = (block: Block): boolean =>
  block.type === 'member' ? block.line.kind === 'to' || block.line.kind === 'letDo' : block.type === 'user'

/** Whether an answer of its own begins with this, like each of several that Vecdo Bot gives in one turn. */
const beginsAnswer = (block: Block): boolean => block.type === 'text' && block.to !== undefined

/** Whether it counts by itself, and not with the answer that it came with: such a card, and a question of a task. */
const standsAlone = (block: Block): boolean =>
  block.type === 'member' ? block.line.kind === 'asked' : ALONE.has(block.type)

/**
 * How many answers, questions and cards these are. All that came after one message is one answer, and so is what is being
 * written now. In a main chat each of its tasks answers for itself.
 */
function countOf(blocks: readonly Block[]): number {
  let count = 0
  /** Whose answer goes on: the number of a task, 0 for the chat itself. */
  const open = new Set<number>()
  for (const block of blocks) {
    const who = block.type === 'member' ? block.line.member : 0
    if (beginsAnswer(block)) open.delete(who)
    if (endsAnswer(block)) open.delete(who)
    else if (standsAlone(block)) count += 1
    else if (isNews(block) && !open.has(who)) {
      count += 1
      open.add(who)
    }
  }
  return count
}

/** What is read of a chat. */
export interface Shown {
  blocks: readonly Block[]
  events: readonly ChatEvent[]
  /** How many events are before these. */
  start: number
  /** Its agent works, so that what it said last may go on. */
  running: boolean
  /** In a main chat: since when all of it and of its tasks is there, `null` from its beginning (`readSince`). */
  since?: number | null
  /** Whether a block stands in the chat by itself, and not behind a line that folds several. */
  stands?: (key: string) => boolean
}

/** How far the chat goes as it is drawn. */
export const drawnTo = ({ blocks, events }: Pick<Shown, 'blocks' | 'events'>): Place => {
  const line = blocks.findLast((block) => block.type === 'member')
  return { seq: events.at(-1)?.seq ?? 0, at: line?.type === 'member' ? line.line.at : 0 }
}

/**
 * Since when something of a task in a main chat comes after this place there, which is never before the event of it. 0
 * where the chat is not read back to that event, so that nobody can tell.
 */
export function timeOf({ events, start }: Pick<Shown, 'events' | 'start'>, { seq, at }: Place): number {
  // Before its first event nothing was split off.
  const event = start === 0 && seq === 0 ? events[0] : events.findLast((one) => one.seq <= seq)
  return Math.max(at, event?.at ?? 0)
}

/** What of these came after this place. */
function cameAfter(shown: Shown, place: Place): (block: Block) => boolean {
  const since = timeOf(shown, place)
  const { stands = () => true } = shown
  return (block) =>
    block.type === 'member'
      ? block.line.at > since
      : seqOf(block) > place.seq && (block.type === 'user' || stands(block.key))
}

/** How many answers, questions and cards came after this place. */
export const newsSince = (shown: Shown, place: Place): number => countOf(shown.blocks.filter(cameAfter(shown, place)))

/** Where the line stands, and how much is new. */
export interface NewLine {
  /** The block above which it stands. `null`: what is new began before the part of the chat that is read. */
  key: string | null
  count: number
}

/** What its agent was saying when the part began and has said to its end since. */
function grownIn({ blocks, events, running }: Shown, { from, to, whole }: Part): Block | undefined {
  if (!whole) return undefined
  const words = events.find(
    ({ seq, event }) => seq > from.seq && event.type === 'text.delta' && event.text.trim() !== '',
  )
  if (!words || (to !== null && words.seq > to.seq) || blocks.some((block) => seqOf(block) === words.seq))
    return undefined
  const grown = blocks.findLast((block) => block.type === 'text' && seqOf(block) <= from.seq)
  // Lines of its tasks may stand below words that are still being written.
  return running && grown === blocks.findLast(({ type }) => type !== 'member') ? undefined : grown
}

/**
 * The line of what is new in a chat. `null`: nothing is. What the user wrote themselves they wrote after all that they had
 * read, so the line never stands before it. It stands above the first thing to read, never above a step or "Done", and where
 * only such came into a chat that the lists call unread, above its last answer.
 */
export function lineOf(shown: Shown, { part, unread }: Pick<Visit, 'part' | 'unread'>): NewLine | null {
  if (!part) return null
  const { blocks, start, since = null } = shown
  const after = blocks.slice(blocks.findLastIndex(isTheirs) + 1)
  const isLater = cameAfter(shown, part.from)
  const isTooLate = part.to ? cameAfter(shown, part.to) : () => false
  const came = after.filter((block) => isLater(block) && !isTooLate(block))
  const isReadBack = part.from.seq >= start && (since === null || timeOf(shown, part.from) >= since)
  if (!isReadBack && after.length === blocks.length) return { key: null, count: Math.max(1, countOf(came)) }

  const grew = grownIn(shown, part)
  const grown = after.find((block) => block === grew)
  const own = came.filter(({ type }) => type !== 'member')
  /** Only such came of its own agent. */
  const isOnlyEnd = unread && !grown && !own.some(isNews)
  /** One line of the chat stands for the times that it was woken and had nothing to say. */
  const woken = isOnlyEnd ? own.find(({ type }) => type === 'user') : undefined
  const answer = grown ?? (isOnlyEnd && !woken ? after.findLast(({ type }) => type === 'text') : undefined)
  const news = answer ? [answer, ...came] : came
  const first =
    news.find((block) => isNews(block) || block === woken) ??
    (isOnlyEnd ? own.find(({ type }) => !ENDS.has(type)) : undefined)
  if (!first) return null
  // The card of what an answer asks is a part of that.
  const before = after.slice(0, after.indexOf(first))
  const of = first.type === 'left' ? before.findLast(({ type }) => type === 'text' || type === 'user') : undefined
  return { key: of?.type === 'text' ? of.key : first.key, count: Math.max(1, countOf(news)) }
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
