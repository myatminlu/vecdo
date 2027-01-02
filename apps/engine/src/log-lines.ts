import type { Passed } from '@vecdo/protocol'
import { withoutSecrets } from './masking.ts'
import { endOf } from './steps.ts'
import type { Store } from './store.ts'

// How the log of what went on without a question has a line, and how a step of it ended.

/** Whether this is what the log has as `kept`, like the words of the user or a command: of a long one only the beginning. */
export function isKeptOf(kept: string, text: string): boolean {
  const begins = kept.replace(/… \([\d,]+ more letters\)$/, '')
  return begins === kept ? text === kept : text.startsWith(begins)
}

/** Whether a command is the one that the log has, which has it without passwords and keys. */
export const isKept = (kept: string | null, line: string): boolean =>
  kept !== null && isKeptOf(kept, withoutSecrets(line))

/**
 * How a step ended, as the CLI said it and never as an agent says it: the log has a step before it runs, so one that
 * failed stands there too. Of the same line more than once in a turn one that went well counts for all of them, and
 * where not each of them has ended, its words hide how (`endOf`), or Vecdo does not find it again, like a tool, it is
 * not known. What ran outside the guard says it itself. `done`: all that went on, of which this is one.
 */
export function endOfPassed(
  store: Pick<Store, 'readTurn'>,
  { turnId, detail, ended: known }: Pick<Passed, 'turnId' | 'detail' | 'ended'>,
  done: readonly Pick<Passed, 'turnId' | 'detail'>[],
): 'well' | 'failed' | 'unknown' {
  if (known) return known
  if (detail === null) return 'unknown'
  const events = store.readTurn(turnId)
  const ends = new Map(events.flatMap((event) => (event.type === 'tool.finished' ? [[event.id, event]] : [])))
  const ended = events.flatMap((event) => {
    if (event.type !== 'tool.started' || event.kind !== 'command' || !isKept(detail, event.title)) return []
    const end = ends.get(event.id)
    return end && !end.instead ? [endOf(event.title, end.ok)] : []
  })
  if (ended.includes('well')) return 'well'
  const times = done.filter((one) => one.turnId === turnId && one.detail === detail).length
  const allFailed = ended.length > 0 && ended.length >= times && ended.every((end) => end === 'failed')
  return allFailed ? 'failed' : 'unknown'
}
