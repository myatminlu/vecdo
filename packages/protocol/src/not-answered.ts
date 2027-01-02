import type { ChatEvent, TurnEvent } from './index.ts'
import { writerOf } from './replies.ts'

// Which messages of the user still wait for an answer where a turn of Vecdo Bot ended before its own end, so that they and
// the bot see what is left. It goes by what the engine stored and by nothing that the bot says of it.

type Message = Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>

/** Whether the user wrote it themselves, and not Vecdo to go on or to wake the chat. */
const isTheirs = (event: TurnEvent): event is Message =>
  event.type === 'turn.started'
    ? writerOf(event) === 'user' && !event.woke && !event.letDo && !event.wentOn
    : event.type === 'message.added' && writerOf(event) === 'user'

/** After these an agent does something else, so that what it said before is no answer, or one that came to its end. */
const WORKS: ReadonlySet<TurnEvent['type']> = new Set(['tool.started', 'skill.used', 'thinking'])

/**
 * The messages of a turn that nobody has answered, the oldest first, from all of its events. None where the turn ended by
 * itself, and none where it had only one message: that one stands there alone, and everybody sees how it ended.
 *
 * With several messages each answer says which of them it is for (`answer.begins`), but the first one where there was only
 * one message yet. What the agent said last when its turn was cut off was not said to its end, so what that was for waits.
 */
export function notAnswered(events: readonly ChatEvent[]): { id: string; seq: number }[] {
  const all: { id: string; seq: number }[] = []
  const waits = new Set<number>()
  /** Those for which it says something now, and whether it said so itself. */
  let begun: number[] = []
  let isSaid = false
  const ends = (isAnswer: boolean) => {
    if (isAnswer) for (const seq of begun) waits.delete(seq)
    begun = []
  }
  for (const { seq, turnId, event } of events) {
    if (event.type === 'turn.finished') return []
    if (isTheirs(event)) {
      all.push({ id: event.type === 'message.added' ? event.id : turnId, seq })
      waits.add(seq)
    } else if (event.type === 'answer.begins') {
      ends(isSaid || begun.length === 1)
      begun = event.to.map((quote) => quote.seq)
      isSaid = true
    } else if (WORKS.has(event.type)) ends(isSaid)
    else if (event.type === 'text.delta' && event.text.trim() && begun.length === 0) {
      begun = [...waits]
      isSaid = false
    }
  }
  return all.length > 1 ? all.filter((one) => waits.has(one.seq)) : []
}
