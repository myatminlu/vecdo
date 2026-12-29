import { type ChatEvent, type ChatPart, PartStart, type Wanted, withTextsJoined } from '@vecdo/protocol'
import type { Store } from './store.ts'

/** How many events are read at once on the way back to where a part begins. */
const PAGE = 500

/**
 * The part of a chat that ends with the event `until`, and begins where a client wants it (`PartStart`), but never
 * before the event after `after`, up to which the client has the chat. It reads what is in the part and no more of the
 * chat, however long that is.
 */
export function chatPart(store: Store, chatId: string, after: number, until: number, wanted: Wanted): ChatPart {
  const from = new PartStart(wanted)
  /** The newest first. */
  const back: ChatEvent[] = []
  let first: number | null = null
  for (let end = until; first === null && end > after; ) {
    const page = store.readEventsBack(chatId, end, PAGE)
    for (const event of page) {
      if (event.seq <= after) break
      back.push(event)
      first = from.add(event)
      if (first !== null) break
    }
    end = page.length < PAGE ? 0 : (page.at(-1)?.seq ?? 0) - 1
  }
  const start = first === null ? after : first - 1
  // The event that ends the words before them was read too.
  const events = back.filter(({ seq }) => seq > start).reverse()
  // Without a gap to what the client has, it knows what the turn had before.
  const turnId = start > after ? events[0]?.turnId : undefined
  return { start, events: withTextsJoined(events), before: turnId ? store.readNeededAfter(turnId, start) : [] }
}
