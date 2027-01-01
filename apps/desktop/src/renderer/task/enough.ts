import { type Chat, type GoesOnBy, type GoOn, goesOnBy, type Stood, stateOf } from '@vecdo/protocol'
import type { Block } from './transcript.ts'

// Nobody goes on with a task that the user stopped but the user, as the owner asked on 2026-12-31. The engine keeps that
// (apps/engine/src/enough.ts). What the app has for it: a small button that ends the work here for good, for those who do
// not know that words do it too, one quiet line in the chat with what stays as it is, and the one question whether it
// goes on, when something happens for which it would have to. No React here, so that tests can check it.

/** What the button does, for the pointer that rests on it: it has no words of its own. */
export const END_HERE = 'Good as it is: end the work here'
export const END_HERE_MEANS = `${END_HERE}. Checks, review and fixes stop, and nothing goes on by itself until you write here what you want.`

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
 * Whether the button is there: only where the work would go on without the user, so that it always does something. Not
 * while its agent works, where Stop is, nor while they are asked whether it goes on, where "Leave it as it is" is.
 * `rounds`: Vecdo checks its work or has it reviewed (`inRounds`). `led`: Vecdo Bot leads the task, so that one that is
 * done goes on too.
 */
export function canEnd(
  chat: Stood & Pick<Chat, 'enough' | 'goOn'>,
  { rounds, led }: { rounds: boolean; led: boolean },
): boolean {
  if (!chat.lastTurn || chat.goOn || (chat.enough && !chat.enough.now)) return false
  // Its agent has ended its answer, and only what it runs in the background goes on.
  if (chat.status === 'running') return rounds || Boolean(chat.rests)
  const { is } = stateOf(chat)
  return led || (is !== 'done' && is !== 'new')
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
