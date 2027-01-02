import { type Chat, ENDED_HERE, needsForPull, stateOf, type TaskState } from '@vecdo/protocol'
import { lowerFirst } from './vecdo-bot-lines.ts'

// How a task stands, in words for an agent that looks at it, Vecdo Bot among them. They go by its state (task-states.ts),
// as all does that the user sees of it: so nobody reads of a task as finished whose pull request failed, nor that it waits
// for the user while somebody else looks first. Every word here is of Vecdo. What an agent wrote, like a question or the
// name of a command, is never in them, and nobody is called "you" but Vecdo Bot, where it reads this itself.

/** What a state says beside an open pull request or a question while somebody looks at it before the user does. */
export const LOOKS_FIRST = {
  bot: 'Vecdo Bot looks at it first',
  decider: 'The Decider looks at it first',
  main: 'Its main chat looks at it first',
}

/** Whether Vecdo Bot is who has to do something next: to answer what a task asks, or to bring its pull request on. */
export const isForBot = ({ is, waitsFor, detail }: TaskState): boolean =>
  waitsFor === 'bot' || (is === 'watches' && waitsFor === 'pull' && detail === LOOKS_FIRST.bot)

/** What is said of one that waits for something, where what it waits for is no more than that. */
const WAITS_FOR: Partial<Record<NonNullable<TaskState['waitsFor']>, string>> = {
  ...{ command: 'waits for a command in the background', time: 'looks at something again later' },
  ...{ limit: 'waits for its account, like until a limit resets' },
}

/** How the texts call them that Vecdo Bot reads. */
export const FOR_BOT = { user: 'the owner', isBot: true }

/** How a task stands now, for who has only its chat: of one that was put away nothing says more than its last turn. */
export type StatesOf = (chat: Chat) => TaskState | undefined
export const stoodOf = (chat: Chat, states: StatesOf): TaskState => stateOf({ ...chat, state: states(chat) })

/** `user`: what the user is called there. `isBot`: Vecdo Bot reads it. */
export function standsFor(state: TaskState, { user = 'the user', isBot = false } = {}): string {
  const { is, waitsFor, what, detail, rests, byUser } = state
  const own = what && lowerFirst(what)
  if (waitsFor === 'decider') return 'the Decider looks at what it asks first'
  if (waitsFor === 'bot') return isBot ? 'waits for your answer' : 'Vecdo Bot looks at what it asks first'
  // What has to be done there is no order to who reads this.
  if (needsForPull(state) && own) return `somebody has to bring its pull request on: ${own}${beside(detail)}`
  if (is === 'needs') return waitsFor === 'you' ? `waits for something that only ${user} can do` : `waits for ${user}`
  if (is === 'works') return own ? `working, but ${own}` : 'working'
  if (is === 'problem') return own ? `stopped by a problem: ${own}` : 'stopped by a problem'
  if (is === 'done' && byUser) return `${what === ENDED_HERE ? 'ended' : 'marked as done'} by ${user}${beside(detail)}`
  if (is === 'done') return own ? `finished: ${own}` : 'finished'
  if (is === 'paused') return 'paused'
  // What of its work is nowhere but in its folder is not over with it.
  if (is === 'stopped') return `stopped${detail ? `: ${lowerFirst(detail)}` : ''}`
  if (is === 'new') return 'never worked'
  if (isForBot(state) && isBot) return `you look at its pull request first: ${own}`
  if (waitsFor === 'tasks')
    return rests
      ? 'waits for its tasks, in which nothing goes on until somebody does something there'
      : 'waits for its tasks'
  return (waitsFor && WAITS_FOR[waitsFor]) ?? own ?? 'waits for something'
}

const beside = (detail: string | null): string => (detail ? ` (${lowerFirst(detail)})` : '')
