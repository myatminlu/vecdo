import { type ChatEvent, type ChatPart, onlyLines, PartStart, type Wanted, withTextsJoined } from '@vecdo/protocol'
import type { Store } from './store.ts'

/** How many events are read at once on the way back to where a part begins. */
const PAGE = 500

/**
 * The part of a chat that ends with the event `until` and begins where a client wants it (`PartStart`). It reads what is
 * in the part and no more of the chat, however long that is.
 */
export function chatPart(store: Store, chatId: string, until: number, wanted: Wanted): ChatPart {
  store.getChat(chatId)
  const from = new PartStart(wanted)
  /** The newest first. */
  const back: ChatEvent[] = []
  let first: number | null = null
  for (let end = until; first === null && end > 0; ) {
    const page = store.readEventsBack(chatId, end, PAGE)
    for (const event of page) {
      back.push(event)
      first = from.add(event)
      if (first !== null) break
    }
    end = page.length < PAGE ? 0 : (page.at(-1)?.seq ?? 1) - 1
  }
  const start = (first ?? 1) - 1
  // The event that ends the words before them was read too.
  const events = back.filter(({ seq }) => seq > start).reverse()
  const turnId = start > 0 ? events[0]?.turnId : undefined
  return {
    start,
    events: withTextsJoined(wanted.lines ? onlyLines(events) : events),
    before: turnId ? store.readNeededAfter(turnId, start) : [],
  }
}
