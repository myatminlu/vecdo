import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { outsideTold } from '../src/outside-mark.ts'
import type { Outside } from '../src/schema.ts'
import { Store } from '../src/store.ts'
import { temporaryFolder, writeDatabase } from './helpers.ts'

// How long a chat counts as one whose agent read text from outside, as the owner asked on 2026-12-29: a message of
// Vecdo Bot that only names another task marks nothing for ever. What an agent read itself stays with it.

const FINISHED: TurnEvent = { type: 'turn.finished' }
const NOW = new Date(2026, 11, 29, 12).getTime()

function setup() {
  const folder = temporaryFolder()
  let store = new Store(join(folder, 'data.db'))
  onTestFinished(() => store.close())
  let now = NOW
  // Each thing happens a little after the one before it.
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 10))
  onTestFinished(() => void vi.restoreAllMocks())
  const project = { id: randomUUID(), name: 'shop', path: '/tmp/shop', git: true, branch: 'main' }
  store.addProject(project as never)
  const accountId = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/s' } as never).id
  const chat = (name: string) => {
    const id = randomUUID()
    const place = { id, projectId: project.id, name, branch: `vecdo/${name}`, path: `/tmp/${name}`, base: null }
    store.addWorkspace({ ...place, copy: false, leadChatId: null } as never)
    return store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id
  }
  const starts = (chatId: string, by: 'user' | 'bot' | 'task' | 'vecdo') =>
    store.startTurn(
      { id: randomUUID(), chatId, accountId, model: 'opus', text: 'Go on' } as never,
      [],
      by === 'user' ? undefined : (by as never),
    )
  /** A whole turn. */
  const turn = (chatId: string, by: 'user' | 'bot' | 'task' | 'vecdo', end: TurnEvent = FINISHED) =>
    store.append(starts(chatId, by), end)
  /** A message of the bot with words of these tasks before it, and the turn that it starts. */
  const told = (chatId: string, ...of: string[]) => {
    store.markOutside(chatId, `through Vecdo Bot, from the task ${of[0]?.slice(0, 8)}`, of, true)
    return starts(chatId, 'bot')
  }
  const what = (chatId: string, of?: 'wants' | 'said' | 'ever' | 'own') => store.outsideOf(chatId, of)?.what ?? null
  /** As an older version left it, which knew only marks that stay. */
  const kept = (chatId: string, mark: Outside) => {
    store.close()
    writeDatabase(folder, (db) =>
      db.prepare('UPDATE chat SET outside = ? WHERE id = ?').run(JSON.stringify(mark), chatId),
    )
    store = new Store(join(folder, 'data.db'))
  }
  return { store, chat, starts, turn, told, what, kept }
}

test('what came only with words of the bot holds while the task works on them, and no longer', () => {
  const { store, chat, starts, turn, told, what } = setup()
  const [web, font] = [chat('web'), chat('font')]
  store.markOutside(web, 'the web')
  const from = `through Vecdo Bot, from the task ${web.slice(0, 8)}`
  const work = told(font, web)
  expect(what(font)).toBe(from)
  expect(outsideTold(store.outsideOf(font))).toBe(`${from}, for as long as it works on that message`)
  store.append(work, FINISHED)
  // What Vecdo starts there goes on with the same, like after a restart or a limit.
  expect(what(font)).toBe(from)
  turn(font, 'vecdo')
  expect(what(font)).toBe(from)
  // The next message is another piece of work.
  const next = starts(font, 'user')
  expect(what(font)).toBeNull()
  // Its last answer is still from before, and what was written before it read that stays older.
  expect(what(font, 'said')).toBe(from)
  store.append(next, FINISHED)
  expect(what(font, 'said')).toBeNull()
  expect(what(font, 'ever')).toBe(from)
  expect(what(font, 'own')).toBeNull()
  // What it read itself is no such thing.
  turn(web, 'user')
  turn(web, 'user')
  expect(what(web)).toBe('the web')
  expect(outsideTold(store.outsideOf(web))).toBe('the web')
})

test('a turn that was cut off did not finish that work, so the next message does not end it', () => {
  const { store, chat, turn, told, what } = setup()
  const [web, font] = [chat('web'), chat('font')]
  store.markOutside(web, 'the web')
  store.append(told(font, web), { type: 'turn.stopped' } as TurnEvent)
  turn(font, 'user', { type: 'turn.failed', reason: 'limit', message: 'No more' } as TurnEvent)
  expect(what(font)).not.toBeNull()
  // The agent has taken up what waited there, and finished.
  turn(font, 'user')
  expect(what(font)).not.toBeNull()
  turn(font, 'bot')
  expect(what(font)).toBeNull()
})

test('it goes on for as long as the bot writes with such words, and the same words do not begin it again', () => {
  const { store, chat, turn, told, what } = setup()
  const [web, font] = [chat('web'), chat('font')]
  store.markOutside(web, 'the web')
  store.append(told(font, web), FINISHED)
  const first = store.outsideOf(font)
  store.append(told(font, web), FINISHED)
  expect(store.outsideOf(font)).toEqual(first)
  // A message that brings none ends it.
  turn(font, 'bot')
  expect(what(font)).toBeNull()
  store.append(told(font, web), FINISHED)
  expect(what(font)).toBeNull()
  // What was read since does begin it again.
  store.markOutside(web, 'the web')
  store.append(told(font, web), FINISHED)
  expect(store.outsideOf(font)?.at).toBeGreaterThan(first?.at ?? Number.POSITIVE_INFINITY)
  expect(what(font)).not.toBeNull()
})

test('tasks that hear of each other through the bot do not keep the mark alive among them', () => {
  const { store, chat, turn, told, what } = setup()
  const [web, one, two, three] = [chat('web'), chat('one'), chat('two'), chat('three')]
  store.markOutside(web, 'the web')
  store.append(told(one, web), FINISHED)
  store.append(told(two, one), FINISHED)
  store.append(told(three, two), FINISHED)
  expect([one, two, three].map((id) => what(id))).not.toContain(null)
  for (const id of [one, two, three]) turn(id, 'user')
  // Round and round it is the same page that one task read once.
  for (const [to, from] of [
    [one, three],
    [two, one],
    [three, two],
  ] as const)
    store.append(told(to, from), FINISHED)
  expect([one, two, three].map((id) => what(id))).toEqual([null, null, null])
})

test('what another task says itself stays, but not where that one had it only through the bot', () => {
  const { store, chat, turn, told, what } = setup()
  const [web, font, lead, other] = [chat('web'), chat('font'), chat('lead'), chat('other')]
  store.markOutside(web, 'the web')
  store.markOutside(other, `through the task ${web.slice(0, 8)}`, [web])
  turn(other, 'bot')
  turn(other, 'user')
  expect(what(other)).toBe(`through the task ${web.slice(0, 8)}`)
  store.append(told(font, web), FINISHED)
  // The main chat of the font hears what that one said.
  store.markOutside(lead, `through the task ${font.slice(0, 8)}`, [font])
  turn(lead, 'vecdo')
  expect(what(lead)).toBe(`through the task ${font.slice(0, 8)}`)
  expect(what(lead, 'own')).toBeNull()
  turn(lead, 'user')
  expect(what(lead)).toBeNull()
  // The words of the one that read it, said there directly, stay also when they came through the bot before.
  store.markOutside(font, `through the task ${web.slice(0, 8)}`, [web])
  turn(font, 'bot')
  turn(font, 'user')
  expect(what(font)).toBe(`through the task ${web.slice(0, 8)}`)
})

test('a mark that an older version kept for ever because of a message of the bot is over in the same way', () => {
  const { chat, starts, turn, what, kept } = setup()
  const [font, run] = [chat('font'), chat('run')]
  turn(font, 'bot')
  const mark = { at: Date.now(), what: 'through Vecdo Bot, from the task a1b2c3d4', from: { a1b2c3d4: NOW } }
  kept(font, mark)
  expect(what(font)).not.toBeNull()
  turn(font, 'bot')
  expect(what(font)).not.toBeNull()
  starts(font, 'user')
  expect(what(font)).toBeNull()
  expect(what(font, 'ever')).toBe(mark.what)
  // The instruction of an automation has such words for good.
  kept(run, { ...mark, from: { '': NOW } })
  turn(run, 'bot')
  turn(run, 'user')
  expect(what(run)).toBe(mark.what)
})
