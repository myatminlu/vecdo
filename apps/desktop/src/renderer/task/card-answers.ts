import type { EngineClient } from '@vecdo/client'
import { type Chat, CONTINUE, type McpServer, mayContinue, type ReplyTo } from '@vecdo/protocol'
import type { Choice } from '../composer/choice.ts'
import { usageLeft } from '../new-conversation/plan.ts'
import type { HoldsAsks, SignsIn } from './LeftCard.tsx'
import { signInProblem } from './left.ts'

// What the cards of a chat send for the user, the same wherever a card stands: in its chat, or on the page of all that
// needs them (decisions/TaskAsks.tsx). An answer counts the same in both: nobody has to go to a chat only because the words
// have to be written there. No React here, so that tests can check it.

type Client = Pick<EngineClient, 'request' | 'write'>

/** What an answer goes with: the account, model and effort of the composer of its chat, and where these are chosen. */
export interface AnswersWith {
  next: Choice | null
  /** As the words name it, like "below" in the chat itself. */
  where: string
}

/** The answers of a card as the user gave them, under the id of the message that takes them, and what they reply to. */
export interface CardAnswer {
  id: string
  words: string
  to?: ReplyTo | undefined
}

/**
 * Sends the answers that the user gave in a card, of the Decider or of the agent, as one message of theirs. The card gives
 * the id, the same when it sends again, so that it goes once.
 *
 * At 0% they do not go, like a message of the composer, so that no turn starts only to stop at the limit. The card keeps
 * them for Try again, with the account chosen in the composer then. Not the Limits menu of the composer: what it sends
 * with another account is the composer's own words. While a turn runs, also when it waits for a question, they go to it,
 * and no turn starts.
 */
export async function sendAnswer(
  client: Client,
  chat: Pick<Chat, 'id' | 'lastTurn'>,
  answersWith: AnswersWith,
  { id, words, to }: CardAnswer,
): Promise<void> {
  await client.write({ id, ...withAccount(chat, answersWith), text: words, ...(to ? { replyTo: to } : {}) })
}

/** The account, model and effort with which something goes to a chat. Throws where it would only stop at the limit. */
function withAccount(chat: Pick<Chat, 'id' | 'lastTurn'>, { next, where }: AnswersWith) {
  if (!next) throw new Error('Sign in to an account first.')
  const { account, model, effort } = next
  const left = usageLeft(account, model)
  if (chat.lastTurn?.status !== 'running' && left !== null && left <= 0)
    throw new Error(`Nothing is left on ${account.label} now. Choose another account ${where}, then Try again.`)
  return { chatId: chat.id, accountId: account.id, model, effort }
}

/**
 * Whether "Continue" is for a chat: it was cut off, or stopped by an error that may pass, after Vecdo tried again as often
 * as it does. Also where it goes on by itself in a while, for whoever wants that now.
 */
export const isCutOff = ({ lined, status, lastTurn }: Pick<Chat, 'lined' | 'status' | 'lastTurn'>): boolean =>
  Boolean(lined) || status === 'interrupted' || (lastTurn?.failure ? mayContinue(lastTurn.failure.reason) : false)

/** "Continue" of such a chat. Its words are none that the user wrote, so they go without the proof of that. */
export async function continues(
  client: Client,
  chat: Pick<Chat, 'id' | 'lastTurn'>,
  answersWith: AnswersWith,
  id: string,
): Promise<void> {
  await client.request('turn.start', { id, ...withAccount(chat, answersWith), text: CONTINUE })
}

/** What the last answer of a chat asks waits for the user, or goes on now with what its agent recommends. */
export const holdsAsks =
  (client: Client, chatId: string): HoldsAsks =>
  async (what, turnId) => {
    await client.request(what === 'wait' ? 'asks.wait' : 'asks.goOn', { chatId, turnId })
  }

/**
 * Signs the account of a task in to an MCP server, by the name an agent gave it in its status, like Settings › MCP and
 * skills does: the sign-in page opens in the browser, and this answers when the user is done, or has cancelled it.
 */
export const signsIn =
  (client: Client, servers: readonly McpServer[], accountId: string | null): SignsIn =>
  async (name, signal) => {
    const server = servers.find((one) => one.name.toLowerCase() === name.toLowerCase())
    if (!server) throw new Error(`${name} is not among the MCP servers of Settings › MCP and skills.`)
    const stop = () => void client.request('mcp.stopLogin', { id: server.id, all: true }).catch(() => {})
    signal.addEventListener('abort', stop, { once: true })
    const after = await client
      .request('mcp.login', { id: server.id, ...(accountId ? { accountId } : {}) })
      .finally(() => signal.removeEventListener('abort', stop))
    // Done in the browser is not yet signed in: only what the engine says now counts, like when an account is added.
    const problem = signInProblem(after, accountId)
    if (problem) throw new Error(problem)
  }
