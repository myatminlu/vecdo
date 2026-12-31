import type { Chat, McpServer } from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import type { Choice } from '../src/renderer/composer/choice.ts'
import { holdsAsks, sendAnswer, signsIn } from '../src/renderer/task/card-answers.ts'
import { account } from './chat-window.ts'

// What a card sends for the user is the same in its chat and on the page of all that needs them.

const played = () => ({ write: vi.fn(async () => {}), request: vi.fn(async (): Promise<unknown> => ({})) })
type Client = Parameters<typeof sendAnswer>[0]
const asClient = (client: ReturnType<typeof played>) => client as unknown as Client

/** The account of the composer, with so much of its week used. */
const using = (usedPercent: number): Choice =>
  ({
    account: {
      ...account,
      info: {
        ...account.info,
        limits: [{ period: 'week', model: null, usedPercent, resetsAt: Date.now() + 86_400_000, minutes: 10_080 }],
      },
    },
    ...{ model: 'opus', effort: 'high' },
  }) as unknown as Choice
const chat = (status: string) => ({ id: 'chat', lastTurn: { status } }) as unknown as Chat
const answer = { id: 'message', words: '1. Blue' }

test('an answer goes as one message with the account of its composer, and at 0% it stays and says where to change that', async () => {
  const client = played()
  await sendAnswer(asClient(client), chat('finished'), { next: using(40), where: 'below' }, answer)
  expect(client.write).toHaveBeenCalledExactlyOnceWith({
    ...{ id: 'message', chatId: 'chat', accountId: account.id, model: 'opus', effort: 'high', text: '1. Blue' },
  })

  const sends = (status: string, next: Choice | null) =>
    sendAnswer(asClient(client), chat(status), { next, where: 'in its chat' }, answer)
  await expect(sends('finished', using(100))).rejects.toThrow(
    'Nothing is left on Work now. Choose another account in its chat, then Try again.',
  )
  await expect(sends('finished', null)).rejects.toThrow('Sign in to an account first.')
  expect(client.write).toHaveBeenCalledTimes(1)
  // A turn that waits for it takes it, and none is started.
  await sends('running', using(100))
  expect(client.write).toHaveBeenCalledTimes(2)
})

test('to hold a task or let it go on names the turn that asked, and answers nothing', async () => {
  const client = played()
  const holds = holdsAsks(asClient(client), 'chat')
  await holds('wait', 'turn')
  await holds('goOn', 'turn')
  expect(client.request.mock.calls).toEqual([
    ['asks.wait', { chatId: 'chat', turnId: 'turn' }],
    ['asks.goOn', { chatId: 'chat', turnId: 'turn' }],
  ])
  expect(client.write).not.toHaveBeenCalled()
})

test('a sign-in is for the account of the task, says what went wrong, and ends in the browser when they cancel it', async () => {
  const client = played()
  const server = { id: 'figma', name: 'Figma' } as unknown as McpServer
  const signs = signsIn(asClient(client), [server], account.id)
  await expect(signs('Notes', new AbortController().signal)).rejects.toThrow(
    'Notes is not among the MCP servers of Settings › MCP and skills.',
  )
  expect(client.request).not.toHaveBeenCalled()

  let done: (after: unknown) => void = () => {}
  client.request.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)))
  const leaves = new AbortController()
  // By the name that the agent gave it, however it wrote that.
  const signing = signs('FIGMA', leaves.signal)
  expect(client.request).toHaveBeenLastCalledWith('mcp.login', { id: 'figma', accountId: account.id })
  leaves.abort()
  expect(client.request).toHaveBeenLastCalledWith('mcp.stopLogin', { id: 'figma', all: true })
  done({ ...server, status: 'needs-login' })
  await signing.catch(() => {})
})
