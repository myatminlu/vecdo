import { z } from 'zod'

// What a task does with its questions when nobody answers them in time, as the owner asked on 2026-12-31: "it said that it
// works by itself, and then it stops and only waits for a person". Of a question in the middle of its work that was so
// already (`Settings.answerAfter`), while one at the end of an answer waited for good, however clear its agent had said what
// it recommends. The engine decides which of them go on, and when (apps/engine/src/late-asks.ts): a client only shows it,
// and can hold it back (`asks.wait`) or end the wait (`asks.goOn`), never choose what goes on.
//
// It is no answer of the user and no permission: what the task does then is judged by itself, like anything that it does.
// What waits for them all the same says why.

/** That a task goes on with what its agent recommends, while nobody has answered, see `TaskState.goesOn`. */
export const GoesOn = z.object({
  /** When. It may be later than said here, like when the computer slept or has no room, and never earlier. */
  at: z.int(),
  /** The turn whose answer asks it. */
  turnId: z.uuid(),
  /** Which of its questions, by their numbers in that answer (`asksIn`), from 1. The others wait for the user. */
  asks: z.array(z.int().positive()).min(1),
})
export type GoesOn = z.infer<typeof GoesOn>

/** With how much of what it asks a task goes on, where the rest waits for the user, like "1 of 3 goes on". */
export const goesOnPart = (went: number, all: number): string => `${went} of ${all} ${went === 1 ? 'goes' : 'go'} on`

/**
 * Why a question waits for the user in a task that goes on without them, so that nobody has to guess why it stands still:
 * it is about what only they decide (`yours`), they want to choose it themselves (`choose`), they pressed "Wait for me" or
 * began to answer (`said`), only they can do it (`hands`), its agent does not say what it would take (`open`), the task
 * went on with it once already (`again`) or this way too often in a row (`often`), the Decider left it to them (`decider`)
 * or answered that nothing of it is to do now (`later`), or the account of the task cannot go on now (`account`). A client
 * takes one that it does not know as `yours`.
 */
export const WaitsWhy = z.enum([
  'yours',
  'choose',
  'said',
  'hands',
  'open',
  'again',
  'often',
  'decider',
  'later',
  'account',
])
export type WaitsWhy = z.infer<typeof WaitsWhy>

/** What stays the user's of what the last answer of such a task asks, see `TaskState.stays`. */
export const WaitsYours = z.object({
  turnId: z.uuid(),
  /** Each by its number in that answer (`asksIn`), from 1. */
  asks: z.array(z.object({ ask: z.int().positive(), why: WaitsWhy.catch('yours') })).min(1),
})
export type WaitsYours = z.infer<typeof WaitsYours>

const WHY_WORDS: Record<WaitsWhy, string> = {
  // Vecdo goes by the words of the question, so it says what these are like, and never that it is so.
  yours: 'Waits for you, like all about money, merging, releases, deleting and sending',
  choose: 'Waits for you, because you want to choose this yourself',
  said: 'Waits for you until you have answered',
  hands: 'Waits for you, because only you can do this',
  open: 'Waits for you, because the agent does not say which it would take',
  again: 'Waits for you, because the agent went on with this once and asks it again',
  often: 'Waits for you, because the task went on without you many times in a row',
  decider: 'Waits for you, because the Decider says that this is yours',
  later: 'Waits for you, because the Decider says that nothing of it is to do now',
  account: 'Waits for you, because its account cannot go on now',
}

/** Why a question waits, in one line, the same in every client. `null`: that it does is all that is known. */
export const waitsWhyWords = (why: WaitsWhy | null): string => (why === null ? 'Waits for you' : WHY_WORDS[why])

/** With what a task went on, because nobody had answered in time, see `turn.started`. All of it is the words of its agent. */
export const WentOn = z.object({
  /** Each question, and the choice of its agent with which it went on. */
  asks: z.array(z.object({ text: z.string(), answer: z.string() })).min(1),
  /** What it had asked besides, which stays the user's. */
  stays: z.array(z.string()),
  /** For how many minutes nobody had answered. */
  minutes: z.int().positive(),
  /** The user did not wait for the time and let it go on at once (`asks.goOn`). That answers nothing either. */
  pressed: z.literal(true).optional().catch(undefined),
})
export type WentOn = z.infer<typeof WentOn>

/** Who let it go on, in front of all that a client says of it. */
export const wentOnTitle = ({ pressed }: Pick<WentOn, 'pressed'>): string =>
  pressed ? 'You let it go on' : 'Went on without you'

/**
 * With what a task went on, in one line, the same in every client: the question with its answer where it is one, else how
 * many. What is still the user's is said too, because the task does not do it.
 */
export function wentOnWords({ asks, stays }: Pick<WentOn, 'asks' | 'stays'>): string {
  const [first] = asks
  const went =
    asks.length === 1 && first ? `${first.text} → ${first.answer}` : `${asks.length} questions, as recommended`
  // Never that they wait: the line stays in the chat, also once they are answered.
  return stays.length === 0 ? went : `${went} · ${stays.length} left to you`
}

/** The same as one line of text. */
export const wentOnLine = (went: WentOn): string => `${wentOnTitle(went)} · ${wentOnWords(went)}`

/** All of it, for a client that cannot open a line. */
export function wentOnText({ asks, stays, ...how }: WentOn): string {
  const left = stays.length === 0 ? [] : ['Left to you:', ...stays.map((text) => `  ${text}`)]
  return [`${wentOnTitle(how)}:`, ...asks.map(({ text, answer }) => `  ${text} → ${answer}`), ...left].join('\n')
}
