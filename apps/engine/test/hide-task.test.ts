import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type Change, isOutOfSight } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { Store, type TurnBy } from '../src/store.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  temporaryFolder,
  temporaryRepository,
  timeLeft,
  writeDatabase,
} from './helpers.ts'
import { asks, FINISHED, failed, HOUR, MINUTE, says, setup as statesWith } from './states-setup.ts'

// The user takes a task out of their lists for a while (`workspace.hide`). It is no pause and no archive: nothing of it
// stops, moves or goes, and it comes back as it was. What goes for good with an archive is in archive-losses.test.ts.

const left = timeLeft()

/** Tasks straight in a database, by a clock that only moves when the test says so. */
function setup() {
  const path = join(temporaryFolder(), 'data.db')
  let store = new Store(path)
  onTestFinished(() => store.close())
  let now = new Date(2026, 11, 31, 9).getTime()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => void vi.restoreAllMocks())
  const folder = { name: 'shop', path: '/tmp/shop', git: true, branch: 'main' }
  const projectId = store.addProject({ id: randomUUID(), ...folder } as never).id
  const accountId = store.addAccount({ id: randomUUID(), family: 'echo', label: 'echo', home: null }).id
  const task = (name: string, leadChatId: string | null = null) => {
    const id = randomUUID()
    const place = { id, projectId, name, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ ...place, leadChatId })
    return { id, chatId: store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id }
  }
  return {
    ...{ path, task },
    store: () => store,
    /** A minute later than anything before. */
    later: () => {
      now += 60_000
      return now
    },
    hide: (...ids: string[]) => store.hideWorkspaces(ids, true).map(({ name }) => name),
    show: (...ids: string[]) => store.hideWorkspaces(ids, false).map(({ name }) => name),
    /** The names of the tasks that are hidden now. */
    hidden: () => store.listWorkspaces().flatMap(({ name, hiddenAt }) => (hiddenAt ? [name] : [])),
    say: (chatId: string, by: TurnBy) =>
      store.startTurn({ id: randomUUID(), chatId, accountId, model: 'any', text: 'Go on' }, [], by),
    again: (between = () => {}) => {
      store.close()
      between()
      store = new Store(path)
    },
  }
}

test('a hidden task goes on and waits as before, every window hears of it, and one request brings it back', async () => {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo })
  onTestFinished(() => engine.close())
  const [client, other] = [await connect(engine), await connect(engine)]
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo')
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const made = { id: randomUUID(), projectId: project.id, name: 'Shop' }
  const workspace = await client.request('workspace.create', made)
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Shop' })
  const events = await collect(client, chat.id)
  const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'any', text: 'ask Go on? | Yes | No' }
  await client.request('turn.start', turn)
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: left() })

  // While it waits for them: hiding stops nothing and takes nothing back.
  const heard: Change[] = []
  await other.watchEngine((change) => heard.push(change))
  const hidden = await client.request('workspace.hide', { workspaceIds: [workspace.id], hidden: true })
  // That it waits for them they know, and wanted it out of sight all the same.
  expect(hidden).toEqual([{ ...workspace, hiddenAt: expect.any(Number), hiddenNeeds: true }])
  await vi.waitFor(() => expect(heard).toContainEqual({ kind: 'workspace', workspace: hidden[0] }))
  expect((await client.request('chat.list', { workspaceId: workspace.id }))[0]?.status).toBe('waiting')
  expect(existsSync(workspace.path)).toBe(true)
  const [question] = await waiting()
  await other.request('decision.answer', { id: question?.id ?? '', answer: 'Yes' })
  await ended(events, 1, left())
  // Answering is no wish to have it back.
  const listed = async () => (await other.request('workspace.list', {})).find(({ id }) => id === workspace.id)
  expect((await listed())?.hiddenAt).toBe(hidden[0]?.hiddenAt)

  // From the other window, as Undo does it: exactly what it was before. Only of those that the request names.
  const was = [{ workspaceId: workspace.id, hiddenAt: null }]
  expect(await other.request('workspace.hide', { workspaceIds: [randomUUID()], hidden: false, was })).toEqual([])
  expect((await listed())?.hiddenAt).toBe(hidden[0]?.hiddenAt)
  await other.request('workspace.hide', { workspaceIds: [workspace.id], hidden: false, was })
  expect(await listed()).toEqual({ ...workspace, hiddenAt: null })

  // The app is what may do it, and no key that only reads.
  const reads = await connect(engine, null)
  await expect(reads.request('workspace.hide', { workspaceIds: [workspace.id], hidden: true })).rejects.toThrow()
  // Of those that they chose one was deleted meanwhile, which keeps none of the others.
  const both = { workspaceIds: [randomUUID(), workspace.id], hidden: true }
  expect((await client.request('workspace.hide', both)).map(({ id }) => id)).toEqual([workspace.id])
  expect((await listed())?.hiddenAt).toEqual(expect.any(Number))
})

test('a main chat goes with its tasks and brings them back, but not one that was hidden by itself', () => {
  const { task, later, hide, show, hidden } = setup()
  const main = task('Main')
  const [one, two] = [task('One', main.chatId), task('Two', main.chatId)]
  const deeper = task('Deeper', one.chatId)
  task('Beside')

  // One of its tasks alone leaves the others where they are, and takes along what it split off itself.
  later()
  expect(hide(one.id).toSorted()).toEqual(['Deeper', 'One'])
  later()
  expect(hide(main.id).toSorted()).toEqual(['Main', 'Two'])
  expect(hidden().toSorted()).toEqual(['Deeper', 'Main', 'One', 'Two'])
  // What the user put away for itself stays so, as each of two decisions counts.
  later()
  expect(show(main.id).toSorted()).toEqual(['Main', 'Two'])
  expect(hidden().toSorted()).toEqual(['Deeper', 'One'])
  expect(show(one.id).toSorted()).toEqual(['Deeper', 'One'])
  expect(hidden()).toEqual([])

  // One of those that went with it can come back alone, and its main chat brings the rest.
  later()
  expect(hide(main.id)).toHaveLength(4)
  expect(show(two.id)).toEqual(['Two'])
  expect(show(main.id).toSorted()).toEqual(['Deeper', 'Main', 'One'])
  // Several at once, also when one of them is below another.
  later()
  expect(hide(main.id, deeper.id, main.id)).toHaveLength(4)
  expect(show(main.id, one.id)).toHaveLength(4)
})

test('an Undo gives back exactly how each task was hidden, and nothing goes along with it', () => {
  const { store, task, later, hide, show, hidden } = setup()
  const main = task('Main')
  const [own, part, seen] = [task('Own', main.chatId), task('Part', main.chatId), task('Seen', main.chatId)]
  const how = () =>
    store()
      .listWorkspaces()
      .map(({ id, hiddenAt = null, hiddenNeeds = false }) => ({ workspaceId: id, hiddenAt, hiddenNeeds }))
  later()
  hide(own.id)
  later()
  store().hideWorkspaces([main.id], true, () => [main.id])
  // The user looked at this one again, so it is in the lists while its main chat is not.
  later()
  show(seen.id)
  const before = how()
  expect(hidden().toSorted()).toEqual(['Main', 'Own', 'Part'])

  // Shown, and taken back.
  later()
  expect(show(main.id, own.id)).toHaveLength(3)
  later()
  expect(store().hideAsBefore(before)).toHaveLength(3)
  expect(how()).toEqual(before)
  // Hidden once more, with one that was not, and taken back.
  later()
  expect(hide(main.id, own.id)).toHaveLength(4)
  expect(store().hideAsBefore(before)).toHaveLength(4)
  expect(how()).toEqual(before)
  // So each comes back as it would have before.
  expect(show(main.id).toSorted()).toEqual(['Main', 'Part'])
  expect(hidden()).toEqual(['Own'])

  // One that was in the archive meanwhile, from where it comes back into the lists, goes with its main chat again too.
  store().hideAsBefore(before)
  show(part.id)
  store().hideAsBefore(before.filter(({ workspaceId }) => workspaceId === part.id))
  expect(show(main.id).toSorted()).toEqual(['Main', 'Part'])
})

test('an Undo of hiding leaves alone what is gone, archived or no task, and tells only what it changed', () => {
  const { store, task, later, hide, hidden } = setup()
  const [bot, one, two, away] = [task('Vecdo Bot'), task('One'), task('Two'), task('Away')]
  store().changeBot({ chatId: bot.chatId, workspaceId: bot.id })
  const at = later()
  hide(two.id)
  store().archiveWorkspace(away.id, at)
  const told: string[] = []
  store().onChange((change) => {
    if (change.kind === 'workspace') told.push(change.workspace.name)
  })
  const was = [bot.id, one.id, two.id, away.id, randomUUID()].map((workspaceId) => ({ workspaceId, hiddenAt: at }))
  const changed = store().hideAsBefore(was)
  expect(changed.map(({ name }) => name)).toEqual(['One'])
  expect(told).toEqual(['One'])
  expect(hidden().toSorted()).toEqual(['One', 'Two'])
  // The clock was put right since: hidden from a time to come, it would never say that it needs the user.
  const now = later()
  store().hideAsBefore([{ workspaceId: one.id, hiddenAt: now + HOUR, hiddenNeeds: true }])
  expect(store().getWorkspace(one.id)).toMatchObject({ hiddenAt: now, hiddenNeeds: true })
  store().hideAsBefore([{ workspaceId: one.id, hiddenAt: null, hiddenNeeds: true }])
  expect(store().getWorkspace(one.id)).toMatchObject({ hiddenAt: null, hiddenNeeds: false })
})

test('what is hidden by itself right before its main chat, in the same moment, does not come back with it either', () => {
  const { task, hide, show, hidden } = setup()
  const main = task('Main')
  const own = task('Own', main.chatId)
  // The clock stands still between the two, as in an Undo that hides both as they were.
  expect([hide(own.id), hide(main.id)]).toEqual([['Own'], ['Main']])
  expect([show(main.id), hidden()]).toEqual([['Main'], ['Own']])
})

test('what a hidden main chat splits off begins hidden, and comes back with it', () => {
  const { store, task, later, hide, show, hidden } = setup()
  const main = task('Main')
  later()
  hide(main.id)
  later()
  const part = task('Part', main.chatId)
  expect(store().getWorkspace(part.id).hiddenAt).toBe(store().getWorkspace(main.id).hiddenAt)
  // A task of its own is in the lists, whatever else is hidden.
  task('Own')
  expect(hidden().toSorted()).toEqual(['Main', 'Part'])
  show(main.id)
  expect(hidden()).toEqual([])
  expect(store().getWorkspace(task('Next', main.chatId).id).hiddenAt).toBeNull()
})

test('a message of the user brings it back, and none of an agent, the bot, an automation, a follow-up or Vecdo', () => {
  const { store, task, later, hide, hidden, say } = setup()
  const main = task('Main')
  task('Part', main.chatId)
  const { chatId } = main
  const others: TurnBy[] = [
    ...(['task', 'bot', 'decider', 'vecdo', 'letDo', 'resume', 'moved', 'automation'] as const),
    { id: randomUUID(), title: 'Look again' } as TurnBy,
  ]
  later()
  hide(main.id)
  for (const by of others) {
    const turn = say(chatId, by)
    // Also into a turn that runs.
    store().addMessage(turn.id, { id: randomUUID(), text: 'And this', about: null, attachments: [], by })
    expect(hidden(), JSON.stringify(by)).toHaveLength(2)
    store().append(turn, { type: 'turn.finished' })
  }
  for (const by of ['user', 'voice', 'correction'] as const) {
    later()
    hide(main.id)
    const turn = say(chatId, by)
    expect(hidden(), by).toEqual([])
    later()
    hide(main.id)
    store().addMessage(turn.id, { id: randomUUID(), text: 'And this', about: null, attachments: [], by })
    expect(hidden(), by).toEqual([])
    store().append(turn, { type: 'turn.finished' })
  }
  // A message to a task that was hidden with its main chat brings back that task alone.
  later()
  hide(main.id)
  const part = store()
    .listWorkspaces()
    .find(({ name }) => name === 'Part')
  say(store().listChats(part?.id)[0]?.id ?? '', 'user')
  expect(hidden()).toEqual(['Main'])
})

test('hidden once more it has the time of now, and what nothing changes is not told', () => {
  const { store, task, later, hide, show } = setup()
  const [one, two] = [task('One'), task('Two')]
  const told: string[] = []
  store().onChange((change) => {
    if (change.kind === 'workspace') told.push(change.workspace.name)
  })
  expect(show(one.id)).toEqual([])
  const first = later()
  hide(one.id)
  expect(store().getWorkspace(one.id).hiddenAt).toBe(first)
  const second = later()
  hide(one.id, two.id)
  expect(store().getWorkspace(one.id).hiddenAt).toBe(second)
  show(one.id, two.id)
  expect(show(one.id, two.id)).toEqual([])
  expect(told).toEqual(['One', 'One', 'Two', 'One', 'Two'])
  // An archived one is in no list, so there is nothing to hide, and it stays as it is.
  store().archiveWorkspace(two.id, Date.now())
  expect(hide(two.id)).toEqual([])
  expect(store().getWorkspace(two.id).hiddenAt).toBeNull()
})

test('what came to need the user after they hid it is in the lists, and what they knew when they hid it is not', () => {
  const world = statesWith()
  const { store, clock, task, did, turn, chat, states, stands } = world
  const hide = (...ids: string[]) => {
    clock.now += 1_000
    const look = states()
    store.hideWorkspaces(ids, true, (all) => look.heldUp(all))
    clock.now += 1_000
  }
  /** The tasks that no list shows now. */
  const away = (state = (chatId: string) => stands(chatId)) =>
    store.listWorkspaces().flatMap((workspace) => {
      const [own] = store.listChats(workspace.id)
      if (!own || own.id === world.bot.chatId) return []
      return isOutOfSight(workspace, { ...chat(own.id), state: state(own.id) }) ? [own.title] : []
    })
  const RUNNER = asks('Which runner?', 'Vitest', 'Jest')

  // Each of them stands otherwise when it is hidden.
  const asked = did('Asked', says([RUNNER]), FINISHED)
  const broke = did('Broke', failed('checks'))
  const done = did('Done', says([]), FINISHED)
  const works = task('Works')
  const running = turn(works.chatId)
  const all = [asked, broke, done, works]
  expect(away()).toEqual([])
  hide(...all.map(({ workspaceId }) => workspaceId))
  expect(store.listWorkspaces().flatMap(({ name, hiddenNeeds }) => (hiddenNeeds ? [name] : []))).toEqual([
    'Asked',
    'Broke',
  ])
  expect(away()).toEqual(['Asked', 'Broke', 'Done', 'Works'])

  // The one that worked asks now, and what was done fails when something starts it again.
  store.append(running, says([RUNNER]))
  store.append(running, FINISHED)
  expect(away()).toEqual(['Asked', 'Broke', 'Done'])
  turn(done.chatId, failed('invalid'))
  // By the user it is in the lists anyway. Else, like by a follow-up, it is still hidden and comes up all the same.
  hide(done.workspaceId)
  expect(away()).toEqual(['Asked', 'Broke', 'Done'])
  const again = (chatId: string, ...events: Parameters<typeof store.append>[1][]) => {
    const params = { id: randomUUID(), chatId, accountId: world.accountId, model: 'opus', text: 'Look again' }
    const started = store.startTurn(params, [], 'vecdo')
    clock.now += 1_000
    for (const event of events) store.append(started, event)
    return started
  }
  again(done.chatId, failed('invalid'))
  // What the user knew was answered for them, and asked anew: that they do not know.
  again(asked.chatId, says([RUNNER]), FINISHED)
  expect(away()).toEqual(['Broke'])

  // A turn in which nothing moves any more says when something moved last. That may be before it was hidden.
  const silent = task('Silent')
  const hung = turn(silent.chatId)
  const last = clock.now
  hide(silent.workspaceId)
  expect(away()).toEqual(['Broke', 'Silent'])
  const made = states({ stands: (id) => (id === hung.id ? last : null) })
  made.begin()
  for (const end = clock.now + 2 * HOUR; clock.now <= end; clock.now += MINUTE) made.tick()
  const state = (chatId: string) => made.of(chat(chatId)) ?? stands(chatId)
  expect(state(silent.chatId)).toMatchObject({ is: 'problem', at: last })
  expect(away(state)).toEqual(['Broke'])
})

test('the chat of Vecdo Bot is no task, so it is never hidden', () => {
  const { store, task, hide, show, hidden } = setup()
  const [bot, one] = [task('Vecdo Bot'), task('One')]
  store().changeBot({ chatId: bot.chatId, workspaceId: bot.id })
  expect(() => hide(one.id, bot.id)).toThrow('This is the chat of Vecdo Bot, which is no task.')
  expect(hidden()).toEqual([])
  expect(show(bot.id)).toEqual([])
})

test('it is hidden after a restart too, and in a database from before nothing is', () => {
  const { path, store, task, later, hide, hidden, again } = setup()
  const [one] = [task('One'), task('Two')]
  later()
  hide(one.id)
  again()
  expect(hidden()).toEqual(['One'])

  // As Vecdo left it before a task could be hidden: all of them are there, in the lists.
  again(() =>
    writeDatabase(join(path, '..'), (db) => {
      for (const column of ['hidden_at', 'hidden_needs'])
        db.prepare(`ALTER TABLE workspace DROP COLUMN ${column}`).run()
      const { changes } = db.prepare("DELETE FROM __drizzle_migrations WHERE name LIKE '%_task-hidden'").run()
      expect(changes).toBe(1)
    }),
  )
  expect(
    store()
      .listWorkspaces()
      .map(({ name, hiddenAt }) => [name, hiddenAt])
      .toSorted(),
  ).toEqual([
    ['One', null],
    ['Two', null],
  ])
  hide(one.id)
  expect(hidden()).toEqual(['One'])
})
