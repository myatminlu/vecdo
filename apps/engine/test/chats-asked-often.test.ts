import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { expect, test, vi } from 'vitest'
import { Store, type TurnBy } from '../src/store.ts'
import { workingForBot } from '../src/vecdo-bot-rules.ts'
import { temporaryFolder } from './helpers.ts'
import { FINISHED, MINUTE, setup } from './states-setup.ts'

// What timers ask of every chat, twice a minute and a second after each change: its last turn, when the user last wrote
// there, and which chats work. Each once read all that stands in these chats, up to 1.2 seconds at a time in which the
// engine did nothing else. Now only what is new is read, and the answers are the same.

const CUT_OFF = { type: 'turn.stopped', by: 'engine' } as const

test('when the user last wrote in a chat is known in any order of questions, also while the clock is put back', () => {
  const { store, clock, accountId, task } = setup()
  const chats = ['Shop', 'Site', 'Notes'].map((name) => ({
    ...{ chatId: task(name).chatId, running: null as string | null, wrote: [] as number[] },
  }))
  /** By whom, and whether these are words of the user. */
  const by: [TurnBy, boolean][] = [
    ...([
      ['user', true],
      ['voice', true],
      ['task', false],
      ['bot', false],
    ] as [TurnBy, boolean][]),
    ...([
      ['vecdo', false],
      ['decider', false],
      ['resume', false],
    ] as [TurnBy, boolean][]),
  ]
  let seed = 11
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff
    return (seed >> 8) % below
  }
  const start = clock.now
  for (let n = 0; n < 600; n++) {
    clock.now += random(8) === 0 ? -30 * MINUTE : random(4) * MINUTE
    const chat = chats[random(chats.length)] as (typeof chats)[number]
    const { chatId, running } = chat
    const [who, isTheirs] = by[random(running ? 4 : by.length)] as [TurnBy, boolean]
    const id = randomUUID()
    if (!running) {
      store.startTurn({ id, chatId, accountId, model: 'opus', text: 'Go on' } as never, [], who)
      chat.running = id
    } else if (random(3) === 0) {
      store.append({ id: running, chatId, accountId }, FINISHED)
      chat.running = null
    } else store.addMessage(running, { id, text: 'And this', about: null, attachments: [], by: who } as never)
    if (isTheirs && !(running && chat.running === null)) chat.wrote.push(clock.now)
    // Not each time, so that more than one thing is new when somebody asks.
    if (random(3) > 0) continue
    for (const { chatId, wrote } of chats) {
      const since = start + (random(400) - 100) * MINUTE
      expect(store.userWroteSince(chatId, since)).toBe(wrote.some((at) => at > since))
      if (random(4) === 0) expect(store.userWroteTo(chatId)).toBe(wrote.length > 0 ? Math.max(...wrote) : null)
    }
  }
  expect(chats.map(({ wrote }) => wrote.length > 20)).toEqual([true, true, true])
  for (const { chatId, wrote } of chats) expect(store.userWroteTo(chatId)).toBe(Math.max(...wrote))
})

test('what they wrote is gone with its task, and what was written in a step that failed was never there', () => {
  const { store, clock, accountId, task } = setup()
  const gone = task('Shop')
  store.startTurn({ id: randomUUID(), chatId: gone.chatId, accountId, model: 'opus', text: 'Do it' } as never)
  expect(store.userWroteTo(gone.chatId)).toBe(clock.now)
  store.deleteWorkspace(gone.workspaceId)
  expect(store.userWroteTo(gone.chatId)).toBeNull()

  const { chatId } = task('Site')
  const turn = { id: randomUUID(), chatId, accountId, model: 'opus', text: 'Go on' }
  store.startTurn(turn as never, [], 'vecdo')
  const says = (by: TurnBy) =>
    store.addMessage(turn.id, { id: randomUUID(), text: 'And this', about: null, attachments: [], by } as never)
  const asked: (number | null)[] = []
  let isOff = false
  // Whoever hears of a change may ask while nothing of it is on the disk yet.
  store.onChange(({ kind }) => {
    if (isOff || kind !== 'settings') return
    isOff = true
    says('user')
    asked.push(store.userWroteTo(chatId))
    throw new Error('The disk is full')
  })
  expect(() => store.beginPermission()).toThrow('The disk is full')
  expect(asked).toEqual([clock.now])
  // What comes now has the same place in the chat as what was taken back.
  says('task')
  expect([store.userWroteTo(chatId), store.getChat(chatId).lastSeq]).toEqual([null, 2])
})

test('the last turn of a chat is found by an index, without reading and sorting all that were before it', () => {
  const file = join(temporaryFolder(), 'data.db')
  const prepare = vi.spyOn(Database.prototype, 'prepare')
  const store = new Store(file)
  store.listChats()
  const asked = prepare.mock.calls.map(([sql]) => sql)
  prepare.mockRestore()
  store.close()
  const ofTurns = asked.filter((sql) => /^select .* from "turn" where "turn"."chat_id" = \? order by /.test(sql))
  expect(ofTurns.length).toBeGreaterThan(0)
  const sqlite = new Database(file, { readonly: true })
  const plans = ofTurns.flatMap((sql) => {
    const none = Array.from(sql.matchAll(/\?/g), () => 1)
    return (sqlite.prepare(`explain query plan ${sql}`).all(...none) as { detail: string }[]).map(
      ({ detail }) => detail,
    )
  })
  sqlite.close()
  expect(plans.filter((plan) => plan.includes('TEMP B-TREE'))).toEqual([])
  expect(plans.every((plan) => plan.includes('USING INDEX turn_chat'))).toBe(true)
})

test('the tasks of Vecdo Bot that work are found without reading how all the others are', () => {
  const { store, clock, task, turn, did, handOver } = setup()
  handOver()
  did('Done', FINISHED)
  const soon = did('Goes on soon', CUT_OFF)
  did('Cut off', CUT_OFF)
  const late = task('Made first, begun last')
  clock.now += MINUTE
  const works = did('Works')
  const waits = did('Waits for an answer')
  const question = {
    id: randomUUID(),
    category: 'question',
    title: 'Blue?',
    detail: null,
    options: [],
    multiple: false,
  }
  store.addDecision(waits.turn, question as never)
  const gone = did('Gone while it worked')
  store.setLined(soon.chatId, { since: clock.now, before: 0, waitsFor: 'computer' })
  turn(late.chatId)
  store.deleteWorkspace(gone.workspaceId)
  const all = vi.spyOn(store, 'listChats')
  expect(workingForBot(store)).toEqual([soon.chatId, late.chatId, works.chatId, waits.chatId])
  expect(all).not.toHaveBeenCalled()
  // One in the line that the user has begun and that has ended since does not work any more.
  store.append(turn(soon.chatId), FINISHED)
  expect(workingForBot(store)).toEqual([late.chatId, works.chatId, waits.chatId])
})
