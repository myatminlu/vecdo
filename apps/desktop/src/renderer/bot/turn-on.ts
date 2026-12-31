import type { EngineClient } from '@vecdo/client'
import type { BotSettings, Params, VecdoBot } from '@vecdo/protocol'
import { changesOf, type Draft } from './setup.ts'

// What "Turn on" of the dialog asks of the engine. The choices go into the settings first and the bot is turned on after
// that, because it must never be on with other accounts than the user saw. No request does both, so when the bot does not
// get on the settings get back what they had: nothing of a dialog that did not work stays behind.

type Client = Pick<EngineClient, 'request'>
type Choices = ReturnType<typeof changesOf>

/**
 * What the settings had before a press whose end nobody knows yet, as far as that press writes them. Only in the memory of
 * this window: the app signs what is given back, so it must never come from a file that somebody else can write.
 */
let owed: Choices | null = null

/** Whether nobody knows yet how the last press ended, so that it has to be looked at first (`settle`). */
export const isUnsettled = (): boolean => owed !== null

const before = (own: BotSettings | null | undefined, changes: Choices): Choices => ({
  ...(changes.logins ? { logins: own?.logins ?? [] } : {}),
  ...(changes.keys ? { keys: own?.keys ?? [] } : {}),
  ...(changes.worksOn !== undefined ? { worksOn: own?.worksOn ?? null } : {}),
})

const set = async (client: Client, choices: Choices): Promise<void> => {
  if (Object.keys(choices).length > 0) await client.request('settings.set', { vecdoBot: choices })
}

/**
 * Keeps the choices and turns the bot on, and gives how the bot is then. `ids`: of its chat, which the engine makes the
 * first time. The same ones for each try, so that a second one makes no second chat. After an error `settle` says how it
 * ended.
 */
export async function turnOn(
  client: Client,
  { draft, ids }: { draft: Draft; ids: Pick<Params<'bot.switch'>, 'projectId' | 'workspaceId' | 'chatId'> },
): Promise<VecdoBot> {
  // From the engine itself, because the window can be a moment behind, like after its connection came back: what is taken
  // for there already is not written, and then the bot would be on without it.
  const { vecdoBot: own } = await client.request('settings.get', {})
  const changes = changesOf(own, draft)
  owed = before(own, changes)
  await set(client, changes).catch((error: unknown) => {
    // What the engine refused changed nothing, so nothing has to be given back.
    if (!isLost(error)) owed = null
    throw error
  })
  const bot = await client.request('bot.switch', { on: true, ...ids, answers: draft.answers })
  owed = null
  return bot
}

/**
 * After a press that failed: whether the bot is on all the same, because only the answer was lost. Where it is not, the
 * settings get back what they had. Fails while the engine cannot be reached, and then nobody knows it yet.
 */
export async function settle(client: Client): Promise<boolean> {
  if (!owed) return false
  const { on } = await client.request('bot.get', {})
  if (!on)
    await set(client, owed).catch((error: unknown) => {
      // What the engine refuses it refuses the next time too, like an account that was removed meanwhile.
      if (isLost(error)) throw error
    })
  owed = null
  return on
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Whether a request failed because the connection ended, so that nobody knows what became of it. */
const isLost = (error: unknown): boolean => messageOf(error).startsWith('The connection to the engine')

export const WAS_LOST = 'It is not turned on: the connection to the engine was lost. Your choices are kept.'

/** Why the bot is not on, for the user, whose choices are still in the dialog. */
export function whyNot(error: unknown): string {
  if (isLost(error)) return WAS_LOST
  const why = messageOf(error).trim()
  return `It is not turned on. ${/[.!?]$/.test(why) ? why : `${why}.`} Your choices are kept.`
}
