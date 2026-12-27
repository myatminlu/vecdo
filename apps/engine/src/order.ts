import { wordsSubject } from '@vecdo/protocol'
import type { Store } from './store.ts'
import { lastNo } from './their-no.ts'

/**
 * The order of the user to finish everything (standing-order.ts), as the engine keeps it: the message that gave it, and
 * when they had handed everything over, because it is part of exactly that time.
 */
export interface Order {
  messageId: string
  words: string
  at: number
  everythingAt: number
}

/** The order that stands now, `null` for none. Whatever ends it, it does not come back by itself (`Store.changeBot`). */
export function orderNow(store: Store, now: number): Order | null {
  const { order, chatId, stopped, halted } = store.getBot()
  if (!order || !chatId || stopped || halted || !store.getSettings().fullPermission) return null
  if (store.handedEverything(now)?.at !== order.everythingAt) return null
  if (!store.isGranted(wordsSubject(order.messageId, order.words))) return null
  return lastNo(store, [chatId]) > order.at ? null : order
}
