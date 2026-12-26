import type { ChatEvent, Passed } from '@vecdo/protocol'
import { setup, tool, type World } from './vecdo-bot-setup.ts'

// What the tests of full permission share: a world whose user gave it, and what became of what its tasks wanted.

/** What only the user decides, each for another reason. */
export const RELEASE = 'gh release create v1'
export const DEPLOY = 'vercel deploy --prod'
export const TO_MAIN = 'git push origin main'
export const MERGE = 'gh pr merge 3 --squash'
export const TOKEN = 'gh auth token'
/** What Vecdo cannot read before it runs, like most scripts, builds and tests. */
export const SCRIPT = 'bash "$F" --check'

/** A world without Vecdo Bot, unless a test turns it on, whose user gave full permission. */
export const free = (options: Parameters<typeof setup>[0] = {}) =>
  setup({ on: false, ...options, settings: { fullPermission: true, ...options.settings } })

/**
 * A command that its agent wants to run outside the guard, and did not try in it: Vecdo tells it that once in a turn, and
 * what it asks again is judged as it is (tried.ts).
 */
export const outside = (command: string, more: { no_guard?: boolean } = {}) =>
  tool('run_outside_guard', { command, why: 'The guard blocks it.', ...more })
export const outsideAgain = (command: string, more: { no_guard?: boolean } = {}) => [
  outside(command, more),
  outside(command, more),
]

/** The log of what a task did without a question, in its order. */
export const logOf = async ({ client }: Pick<World, 'client'>, chatId: string): Promise<Passed[]> =>
  (await client().request('passed.list', { chatId })).passed.toReversed()

/** What was asked, set aside or answered of a task, in its order. */
export const askedOf = async ({ client }: Pick<World, 'client'>, chatId: string) =>
  (await client().request('decision.list', { chatId })).toSorted((a, b) => a.createdAt - b.createdAt)

/** What a chat says of one kind. */
export const ofType = <T extends ChatEvent['event']['type']>(events: ChatEvent[], type: T) =>
  events.flatMap(({ event }) => (event.type === type ? [event as Extract<ChatEvent['event'], { type: T }>] : []))

/** The folder of a task. */
export const folderOf = async ({ client }: Pick<World, 'client'>, workspaceId: string): Promise<string> => {
  const found = (await client().request('workspace.list', {})).find(({ id }) => id === workspaceId)
  if (!found) throw new Error(`No task ${workspaceId}`)
  return found.path
}
