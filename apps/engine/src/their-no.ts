import type { Decision } from '@vecdo/protocol'
import { allows } from './aside.ts'
import type { Store } from './store.ts'

// The last no of the user: Stop on an agent, "Don't allow", or "Drop" on their list. What they wrote before it asks for
// nothing any more (their-words.ts, in-their-place.ts), and a chat in which they refused something goes on asking until
// they write there (`Store.asksNoMore`). It counts whatever it was about: which of their words a no takes back nobody can
// tell for sure, and one more sentence of theirs costs less than a step that they had just refused.

type Knows = Pick<Store, 'listDecisions' | 'stoppedByUser' | 'ownerWords'>

/** What is no part of the work, so that a no to it says nothing against the rest: money, a sign-in, and a question. */
const BESIDE: ReadonlySet<Decision['category']> = new Set(['question', 'spend', 'signIn'])

/** When the user said no to a permission, `null` where they did not. */
function refusedAt(decision: Decision): number | null {
  const { aside, answer, answeredAt, byBot, byDecider, byVecdo, category } = decision
  if (BESIDE.has(category)) return null
  // Of what was set aside, only what they decided of it themselves.
  if (aside) return aside.state === 'dropped' ? (aside.at ?? answeredAt) : null
  if (byBot || byDecider || byVecdo || answer === null) return null
  return allows(decision, answer) ? null : answeredAt
}

/** When the user last refused a permission in one of these chats, or dropped one from their list. 0: never. */
function lastRefusal(
  store: Pick<Store, 'listDecisions'>,
  chatIds: readonly string[],
  isIt: (decision: Decision) => boolean = () => true,
): number {
  const decided = chatIds.flatMap((chatId) => store.listDecisions({ status: 'answered', chatId }))
  return Math.max(0, ...decided.filter(isIt).map((decision) => refusedAt(decision) ?? 0))
}

/** When the user last said no in one of these chats, also with Stop. 0: never. */
export const lastNo = (store: Knows, chatIds: readonly string[]): number =>
  Math.max(lastRefusal(store, chatIds), ...chatIds.map((chatId) => store.stoppedByUser(chatId)))

/** Whether the user refused something in a chat, or something like `isIt`, and has written nothing there since. */
export const hasRefused = (
  store: Pick<Store, 'listDecisions' | 'ownerWords'>,
  chatId: string,
  isIt?: (decision: Decision) => boolean,
): boolean => lastRefusal(store, [chatId], isIt) > (store.ownerWords(chatId, 1).at(-1)?.at ?? 0)
