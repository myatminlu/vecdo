import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Store, type TurnBy } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// How a chat came to its API key, straight from the database: only what the user does there themselves makes a key
// their own choice. What follows from it, like that a login comes first again, is in vecdo-bot-keys.test.ts.

function setup() {
  // A quick computer begins two turns in the same millisecond, so here all of them do: the last one is the last all the same.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 30, 12) })
  onTestFinished(() => void vi.useRealTimers())
  const path = join(temporaryFolder(), 'vecdo.db')
  let store = new Store(path)
  onTestFinished(() => store.close())
  const projectId = randomUUID()
  store.addProject({ id: projectId, name: 'shop', path: '/tmp/shop', git: true, branch: 'main' } as never)
  const account = (label: string, budget?: number) =>
    store.addAccount({ id: randomUUID(), family: 'claude', label, home: `/tmp/${label}`, budget }).id
  const [login, key] = [account('Saya'), account('Work key', 20)]
  store.changeSettings({ vecdoBot: { logins: [login], keys: [key] } })
  const chat = () => {
    const id = randomUUID()
    const place = { id, projectId, name: 'Task', branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ ...place, leadChatId: null })
    return { workspaceId: id, chatId: store.createChat({ id: randomUUID(), workspaceId: id, title: 'Task' }).id }
  }
  const starts = (chatId: string, accountId: string, by: TurnBy = 'user') =>
    store.startTurn({ id: randomUUID(), chatId, accountId, model: 'opus', text: 'Go on' }, [], by)
  return {
    ...{ login, key, chat, starts },
    turn: (chatId: string, accountId: string, by?: TurnBy) =>
      store.append(starts(chatId, accountId, by), { type: 'turn.finished' }),
    chooses: (chatId: string, accountId: string, by: 'user' | 'bot' = 'user') =>
      store.choose(chatId, { accountId, model: 'opus', effort: null, by }),
    came: (chatId: string) => store.keyCame(chatId, key),
    of: () => store,
    restart: () => {
      store.close()
      store = new Store(path)
    },
  }
}

test('a key that the user put into a chat is their own choice, whoever goes on there', () => {
  const { login, key, chat, turn, chooses, came } = setup()
  const { chatId } = chat()
  turn(chatId, key)
  for (const by of ['bot', 'task', 'vecdo', 'resume', 'letDo'] as const) turn(chatId, key, by)
  expect(came(chatId)).toBeNull()
  // Also where they chose it for what comes next, and it begins without them.
  turn(chatId, login)
  chooses(chatId, key)
  turn(chatId, key, 'vecdo')
  expect(came(chatId)).toBeNull()
})

test('one that their words to the bot brought is theirs once they write there with it, also after a restart', () => {
  const { login, key, chat, turn, chooses, came, of, restart } = setup()
  const { chatId } = chat()
  turn(chatId, login)
  of().setKeyCame(chatId, key, 'words')
  chooses(chatId, key, 'bot')
  for (const by of ['bot', 'vecdo', 'resume'] as const) turn(chatId, key, by)
  expect(came(chatId)).toBe('words')
  restart()
  expect(came(chatId)).toBe('words')
  turn(chatId, login)
  expect(came(chatId)).toBe('words')
  turn(chatId, key)
  expect(came(chatId)).toBeNull()
  restart()
  expect(came(chatId)).toBeNull()
})

test('one that Vecdo took by itself is not theirs because they write there, only when they choose it', () => {
  const { login, key, chat, turn, starts, chooses, came, of } = setup()
  const { chatId } = chat()
  turn(chatId, login)
  // Whoever starts something there with another account than the chat goes on with, nobody chose that.
  turn(chatId, key, 'vecdo')
  expect(came(chatId)).toBe('itself')
  turn(chatId, key)
  chooses(chatId, key)
  expect(came(chatId)).toBe('itself')
  chooses(chatId, login)
  chooses(chatId, key)
  expect(came(chatId)).toBeNull()

  // In the middle of a turn, at a limit, and when they switch there.
  turn(chatId, login)
  const running = starts(chatId, login)
  of().append(running, { type: 'account.switched', from: login, to: key })
  expect(came(chatId)).toBe('itself')
  of().append(running, { type: 'account.switched', from: key, to: login, by: 'user' })
  expect(came(chatId)).toBe('itself')
  of().append(running, { type: 'account.switched', from: login, to: key, by: 'user' })
  expect(came(chatId)).toBeNull()
})

test('nothing is kept of a chat that was deleted, and all of the others', () => {
  const { login, key, chat, turn, came, of, restart } = setup()
  const [gone, stays] = [chat(), chat()]
  for (const { chatId } of [gone, stays]) {
    turn(chatId, login)
    turn(chatId, key, 'vecdo')
  }
  of().deleteWorkspace(gone.workspaceId)
  expect([came(gone.chatId), came(stays.chatId)]).toEqual([null, 'itself'])
  restart()
  expect([came(gone.chatId), came(stays.chatId)]).toEqual([null, 'itself'])
})
