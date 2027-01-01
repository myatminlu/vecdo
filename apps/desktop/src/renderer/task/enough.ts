import {
  type Chat,
  type ChatEvent,
  type GoesOnBy,
  type GoOn,
  goesOnBy,
  lastStatusJson,
  MARKED_LINE,
  readStatus,
  type StatusKind,
} from '@vecdo/protocol'
import { canMarkChat, isMarked, type Markable } from '../done/plan.ts'
import type { Block } from './transcript.ts'

// Nobody goes on with a task that the user stopped but the user, as the owner asked on 2026-12-31. The engine keeps that
// (apps/engine/src/enough.ts). What the chat has for it: "Mark as done" (done/) at the end of the card that says what is
// left, and as a small button in the composer, one quiet line with what stays as it is, and the one question whether it
// goes on, when something happens for which it would have to. No React here, so that tests can check it.

/**
 * Whether Vecdo has the work of the turn that runs checked, reviewed or fixed now: its agent has ended its first answer.
 * What the user wrote since then counts as read only when the agent has it, which it gets after all of that.
 */
export function inRounds(blocks: readonly Block[]): boolean {
  for (const block of blocks.toReversed()) {
    if (block.type === 'user' && block.added?.state !== 'waiting' && block.added?.state !== 'sending') return false
    if (block.type === 'activity' && (block.checks.length > 0 || block.review !== null || block.waits)) return true
  }
  return false
}

/**
 * Whether the chat has the button: where a task can be marked as done, but not while its agent works, where Stop is, nor
 * while they are asked whether it goes on, where "Leave it as it is" is. `rounds`: Vecdo checks its work or has it
 * reviewed (`inRounds`). `led`: Vecdo Bot leads the task, so that one that is done may go on too.
 */
export function canEnd(chat: Markable, { rounds, led }: { rounds: boolean; led: boolean }): boolean {
  if (!chat.lastTurn || chat.goOn) return false
  // Its agent has ended its answer, and only what it runs in the background goes on.
  if (chat.status === 'running' && !rounds && !chat.rests) return false
  return canMarkChat(chat) || (led && !isMarked(chat))
}

/**
 * The line that the user marked the task as done, until the chat has the one of the engine: that one comes once all that
 * stays as it is was looked at, which takes a while, and this one has what counts at once, Undo. It stands after the last
 * event, so that the other one comes into its place. `null`: nothing of that is to come, or it is there.
 */
export function markedNow(events: readonly ChatEvent[], { enough }: Pick<Chat, 'enough'>): ChatEvent | null {
  const last = events.at(-1)
  if (!last || !enough?.untold) return null
  const isThere = events.some(({ at, event }) => at >= enough.at && event.type === 'notice' && event.enough?.on)
  if (isThere) return null
  const event = { type: 'notice' as const, text: MARKED_LINE, enough: { on: true, left: [], pressed: true as const } }
  return { ...last, seq: last.seq + 1, at: Math.max(last.at, enough.at), event }
}

/** What nobody waits for and what does not go on once a task is over, of the kinds of a status. */
export const ENDS_WITH_IT: readonly StatusKind[] = ['left', 'decide', 'running']
/** What of it is over also after they took that back: what ran there had ended by it, and nothing starts it again. */
export const STAYS_ENDED: readonly StatusKind[] = ['running']

/** Where the last answer of a chat says what is left. */
export interface WhatIsLeft {
  /** Its card, which ends with "Mark as done": that of the questions by its id, else that of the status by its message. */
  card: string | null
  /** The message whose status says only what was left, because the user ended the work after it. */
  ended: string | null
}
const NOTHING_LEFT: WhatIsLeft = { card: null, ended: null }

/**
 * Where the last answer says what is left, as long as nobody has written after it: in the card with the questions that
 * the user can answer there, or in that of its status. `isDrawn`: whether the chat shows such a card.
 */
export function whatIsLeft(
  blocks: readonly Block[],
  isDrawn: (card: Extract<Block, { type: 'left' }>) => boolean,
): WhatIsLeft {
  const since = blocks.slice(blocks.findLastIndex(({ type }) => type === 'user') + 1)
  const asks = since.findLast((block) => block.type === 'left' && block.open && block.left !== null && isDrawn(block))
  if (asks?.type === 'left') return { card: asks.id, ended: null }
  for (const block of since.toReversed()) {
    const json = block.type === 'text' ? lastStatusJson(block.text) : null
    const status = json === null ? null : readStatus(json)
    if (!status) continue
    const has = (...kinds: StatusKind[]) => status.some(({ kind }) => kinds.includes(kind))
    const end = since.findLast((one) => one.type === 'enough' && !one.now)
    if (end?.type === 'enough' && end.on) return { card: null, ended: has(...ENDS_WITH_IT) ? block.key : null }
    return { card: has('left', 'decide') ? block.key : null, ended: null }
  }
  return NOTHING_LEFT
}

/** What each way to go on does, for the pointer that rests on "Go on". */
const GOES_ON: Record<GoesOnBy, string> = {
  followUp: 'Starts what was planned for now, in this chat',
  resume: 'Resumes it where it stopped',
  opens: 'It rests no longer. Nothing has to start for that',
  continue: 'Its agent goes on where it stopped',
}

/** How the task goes on when they say so to the one question about it, and what the button for that does. */
export function goesOnHow(goOn: GoOn, chat: Pick<Chat, 'status'>): { by: GoesOnBy; means: string } {
  const by = goesOnBy(goOn, chat.status === 'paused')
  return { by, means: GOES_ON[by] }
}

/** The key of the line that says how the work stands: Undo is only there, and only while the engine says it holds. */
export function lastEnough(blocks: readonly Block[]): string | null {
  const last = blocks.findLast((block) => block.type === 'enough')
  return last?.type === 'enough' && last.on ? last.key : null
}
