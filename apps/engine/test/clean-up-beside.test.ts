import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { CleanUpCard, CleanUpResult } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Backups } from '../src/backups.ts'
import { cleanUp as cleanUpKind } from '../src/cards/clean-up.ts'
import type { CardParts } from '../src/cards/kind.ts'
import { Cards } from '../src/cards.ts'
import { CleanUp } from '../src/clean-up.ts'
import { git, setup, write } from './clean-up-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { pretendEyes, program } from './pretend-computer.ts'

// Cleaning up beside all else that goes on in Vecdo: the names that the app shows, what the user said on a card before,
// the chats that lead or wait, Stop, and what goes by itself. What goes and what stays is in clean-up.test.ts.

test('the card names a task as the app does, by the title of its chat, and tells apart two of the same name', async () => {
  const { store, cleanUp, addProject, finished } = setup()
  const [shop, blog] = [await addProject('shop'), await addProject('blog')]
  // All of them began with the same word, and the chat of one has a title since.
  const spike = await finished('Continue', shop.id)
  const demo = await finished('Continue', shop.id)
  const other = await finished('Continue', blog.id)
  const named = async () => {
    const { card } = await cleanUp.find(null)
    return Object.fromEntries(card?.tasks.map(({ workspaceId, name }) => [workspaceId, name]) ?? [])
  }
  expect(await named()).toEqual({
    [spike.workspace.id]: `Continue (${spike.workspace.branch})`,
    [demo.workspace.id]: `Continue (${demo.workspace.branch})`,
    [other.workspace.id]: 'Continue',
  })
  store.renameChat(demo.chat.id, 'Checkout rewrite, keep for the demo')
  expect(await named()).toMatchObject({
    [spike.workspace.id]: 'Continue',
    [demo.workspace.id]: 'Checkout rewrite, keep for the demo',
  })
  // A name and a branch that look like a password and its value together would keep every card away.
  store.renameChat(spike.chat.id, 'Reset password')
  store.renameChat(demo.chat.id, 'Reset password')
  expect(await named()).toMatchObject({
    [spike.workspace.id]: `(${spike.workspace.branch}) Reset password`,
    [demo.workspace.id]: `(${demo.workspace.branch}) Reset password`,
  })
  store.renameChat(demo.chat.id, 'Checkout rewrite, keep for the demo')
  // Also where it stays, which the bot hears by the id of that chat.
  write(join(demo.workspace.path, 'more.txt'), 'more\n')
  expect((await cleanUp.find([demo.workspace.id])).stays).toMatchObject([
    { name: 'Checkout rewrite, keep for the demo', chatId: demo.chat.id },
  ])
})

test('what the user kept on the last card, and what its main chat may go on with, says so and comes last', async () => {
  const { store, cleanUp, here, addProject, make, turn, finished, merged } = setup()
  const { id: projectId } = await addProject()
  const tasks = [await finished('One', projectId), await finished('Two', projectId), await finished('Three', projectId)]
  const [one, two, three] = tasks.map(({ workspace }) => workspace)
  if (!one || !two || !three) throw new Error('No tasks')
  here.frees = (folder) => (folder === two.path ? 9_000 : 1_000)
  const doubts = async () => {
    const { card } = await cleanUp.find(null)
    return card?.tasks.map(({ workspaceId, doubt }) => [
      tasks.findIndex((of) => of.workspace.id === workspaceId),
      doubt,
    ])
  }
  /** A card with all of them, on which the user pressed with these ticked. */
  const pressed = async (at: number, ...chosen: string[]) => {
    const { items, card } = await cleanUp.find(null)
    store.addCard({
      ...{ id: randomUUID(), kind: 'clean-up', chatId: tasks[0]?.chat.id ?? '', turnId: randomUUID(), about: '' },
      ...{ change: { items, card }, words: {} as never, outside: null, state: 'done', at, until: at, begunAt: at },
      ...{ endedAt: at, choice: chosen.length > 0 ? { workspaceIds: chosen } : null },
      ...{ said: null, result: null, tells: null },
    })
  }
  // One that nobody pressed says nothing of what they want to keep.
  await pressed(1)
  expect((await doubts())?.map(([, doubt]) => doubt)).toEqual([null, null, null])
  await pressed(2, one.id, three.id)
  const kept = 'You kept it when you last cleaned up'
  // Although the most gets free with it.
  expect((await doubts())?.at(-1)).toEqual([1, kept])
  // The last card counts, on which they ticked it.
  await pressed(3, two.id)
  expect(Object.fromEntries((await doubts()) ?? [])).toEqual({ 0: kept, 1: null, 2: kept })
  // Something happened in one since: it is another matter.
  turn(tasks[0]?.chat.id ?? '')
  expect(Object.fromEntries((await doubts()) ?? [])).toEqual({ 0: null, 1: null, 2: kept })

  const main = await make(projectId, 'Main')
  merged(main.workspace, 'main.txt')
  const works = turn(main.chat.id, null)
  store.setLead(two.id, main.chat.id)
  expect(Object.fromEntries((await doubts()) ?? [])).toMatchObject({
    1: 'Its main chat works and may still go on with it',
  })
  // One that had no tick by itself, and that they did not touch, is not one that they kept.
  await pressed(4, three.id)
  store.append(works, { type: 'turn.finished' })
  expect(Object.fromEntries((await doubts()) ?? [])).toMatchObject({ 1: null, 2: null })
  // What they do not tick again stays kept.
  await pressed(5, two.id)
  await pressed(6, two.id)
  expect(Object.fromEntries((await doubts()) ?? [])).toEqual({ 0: kept, 1: null, 2: kept })
  // Nor does it go by itself then, although nobody asks.
  expect(await cleanUp.goes(three.id)).toEqual({ went: false, why: kept })
  expect(await cleanUp.goes(two.id)).toEqual({ went: true, why: null })
})

test('a task stays until the chat that waits for it has heard that it finished', async () => {
  const { store, addProject, make, turn, finished, why } = setup()
  const { id: projectId } = await addProject()
  const { workspace, chat } = await finished('Part', projectId)
  const main = await make(projectId, 'Main')
  turn(main.chat.id)
  const about = { chatId: chat.id, turnId: randomUUID() }
  store.addWake({ id: 'wake', chatId: main.chat.id, kind: 'task.finished', about, dueAt: Date.now() + 60_000 })
  expect(await why(workspace)).toBe('The chat that waits for it has not heard yet that it finished')
  // One that is paused may never hear it.
  turn(main.chat.id, 'turn.paused')
  expect(await why(workspace)).toBeNull()
  turn(main.chat.id)
  expect(await why(workspace)).not.toBeNull()
  store.changeWakes(['wake'], { status: 'dropped' })
  expect(await why(workspace)).toBeNull()
})

test('Stop, and a card that cannot be written any more, leave all that have not begun', async () => {
  const { workspaces, cleanUp, addProject, finished, gone, there } = setup()
  const { id: projectId } = await addProject()
  const names = ['One', 'Two', 'Three', 'Four', 'Five', 'Six']
  const all: Awaited<ReturnType<typeof finished>>['workspace'][] = []
  for (const name of names) all.push((await finished(name, projectId)).workspace)
  const { items } = await cleanUp.find(null)
  const ids = items.map(({ workspaceId }) => workspaceId)
  const of = (n: number) => all.find(({ id }) => id === ids[n]) ?? expect.fail()

  // The user presses Stop while the first goes, and somebody cleans up the second in the list of the app.
  let isStopped = false
  const stopped = await cleanUp.clean(items.slice(0, 3), ids, {
    told: ({ tasks }) => {
      isStopped ||= tasks[1]?.state === 'goes'
      if (isStopped) return
      if (tasks[0]?.state === 'goes') void workspaces.archive(of(1).id)
    },
    stopped: () => isStopped,
  })
  expect(stopped.tasks.map(({ state, why }) => [state, why])).toEqual([
    ['gone', null],
    ['gone', 'It was cleaned up already'],
    ['stays', 'You stopped it before its turn'],
  ])
  expect([gone(of(0)), gone(of(1)), there(of(2))]).toEqual([true, true, true])

  // Like on a disk that is full: nothing goes of which nobody would know.
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  const full = await cleanUp.clean(items.slice(3), ids, {
    told: ({ tasks }) => {
      if (tasks[0]?.state === 'gone') throw new Error('database or disk is full')
    },
  })
  const why = 'Vecdo could not write down how it goes, so it stopped'
  expect(full.tasks.map((one) => [one.state, one.why])).toEqual([
    ['gone', null],
    ['stays', why],
    ['stays', why],
  ])
  expect([gone(of(3)), there(of(4)), there(of(5))]).toEqual([true, true, true])
})

test('Windows says nothing of what runs in an open terminal, so there it keeps its task', async () => {
  const { store, workspaces, storage, here, addProject, finished, there } = setup()
  const { id: projectId } = await addProject()
  const { workspace } = await finished('Login page', projectId)
  const windows = new CleanUp({
    ...{ store, workspaces, storage, folder: temporaryFolder(), docker: async () => [] },
    eyes: pretendEyes({ system: 'windows' }),
    ...{ shells: () => here.shells, mounts: async () => [], frees: async () => null },
  })
  const { items } = await windows.find([workspace.id])
  expect(items).toHaveLength(1)
  here.shells = [70]
  const why = 'A terminal of it is open, and Windows does not say what runs in there: close it first'
  expect((await windows.find([workspace.id])).stays).toMatchObject([{ why }])
  expect((await windows.clean(items, [workspace.id])).tasks).toMatchObject([{ state: 'stays', why }])
  // One that was opened in the last moment keeps it too.
  here.shells = []
  workspaces.useLeaving(
    async () => {
      here.shells = [70]
    },
    () => {},
    () => () => {},
  )
  expect((await windows.clean(items, [workspace.id])).tasks).toMatchObject([{ state: 'stays', why }])
  expect(there(workspace)).toBe(true)
})

test('what goes by itself is looked at as closely as for a card, because nobody ticks it', async () => {
  const { store, storage, here, addProject, make, turn, finished, there } = setup({ finishedMs: 0 })
  const { id: projectId } = await addProject()
  const quiet = (await finished('Quiet', projectId)).workspace
  const served = (await finished('Served', projectId)).workspace
  const lost = (await finished('Lost', projectId)).workspace
  const asks = await finished('Asks', projectId)
  turn(asks.chat.id, 'turn.finished', 'Done.\n```vecdo-status\n{"decide":{"items":["Name?"]}}\n```')
  const split = (await finished('Split off', projectId)).workspace
  const main = await make(projectId, 'Main')
  const works = turn(main.chat.id, null)
  store.setLead(split.id, main.chat.id)
  here.programs.push(program(50, 1, '/usr/local/bin/node', { folder: served.path }))
  git(lost.path, 'checkout', '--quiet', '--detach')
  write(join(lost.path, 'try.txt'), 'A try\n')
  git(lost.path, 'add', '-A')
  git(lost.path, 'commit', '--quiet', '-m', 'Try')
  git(lost.path, 'checkout', '--quiet', lost.branch)

  expect(await storage.cleanFinished()).toEqual([])
  store.changeSettings({ cleanUpFinished: true })
  expect(await storage.cleanFinished()).toEqual([quiet.id])
  expect([quiet, served, lost, asks.workspace, split].map(there)).toEqual([false, true, true, true, true])
  // Nobody is there to see it, so the page with the switch says what stays, and why.
  const stayed = async () => (await storage.measure()).stayed
  expect(await stayed()).toHaveLength(4)
  // What only keeps the tick away on a card, where the user looks at it, keeps it here.
  expect(await stayed()).toContainEqual({ workspaceId: asks.workspace.id, why: 'Its last answer left you 1 point' })
  expect(await stayed()).toContainEqual({
    ...{ workspaceId: split.id, why: 'Its main chat works and may still go on with it' },
  })
  expect(await stayed()).toContainEqual({ workspaceId: served.id, why: 'Node uses its folder' })
  expect(await stayed()).toContainEqual({ workspaceId: lost.id, why: '1 commit made in it is on no branch' })
  store.archiveWorkspace(lost.id, Date.now())
  expect(await stayed()).toHaveLength(3)
  // Once nothing speaks against them any more, they go too.
  turn(asks.chat.id)
  store.append(works, { type: 'turn.finished' })
  expect((await storage.cleanFinished()).toSorted()).toEqual([asks.workspace.id, split.id].toSorted())
  expect(await stayed()).toHaveLength(1)
  store.changeSettings({ cleanUpFinished: false })
  expect(await stayed()).toEqual([])
})

test('what went another way does not count as cleaned up by a card, also when two take the same tasks at once', async () => {
  const { workspaces, cleanUp, addProject, finished, gone } = setup()
  const { id: projectId } = await addProject()
  const all: Awaited<ReturnType<typeof finished>>[] = []
  for (const name of ['One', 'Two', 'Three']) all.push(await finished(name, projectId))
  const ids = all.map(({ workspace }) => workspace.id)
  const { items } = await cleanUp.find(ids)
  const both = await Promise.all([cleanUp.clean(items, ids), cleanUp.clean(items, ids)])
  expect(all.map(({ workspace }) => gone(workspace))).toEqual([true, true, true])
  const outcomes = both.flatMap(({ tasks }) => tasks)
  expect(outcomes.filter(({ why }) => why === null)).toHaveLength(3)
  expect(outcomes.filter(({ why }) => why === 'It was cleaned up already')).toHaveLength(3)

  // Stopped before the turn of one that the user had cleaned up in the app meanwhile.
  const { workspace: four } = await finished('Four', projectId)
  await workspaces.archive(four.id)
  const waits = { workspaceId: four.id, state: 'waits' as const, why: null }
  expect(cleanUp.settled({ tasks: [waits], free: null }).tasks).toEqual([
    { ...waits, state: 'gone', why: 'It was cleaned up already' },
  ])
  expect(cleanUp.settled({ tasks: [{ ...waits, state: 'goes' }], free: null }).tasks).toEqual([
    { ...waits, state: 'gone', why: null },
  ])
})

test('a task that comes back without all of its files does not count as back, and one cannot begin under one that went', async () => {
  const { workspaces, cleanUp, addProject, finished, gone } = setup()
  const { id: projectId, path: repository } = await addProject()
  const { workspace, chat } = await finished('Login page', projectId)
  const { items } = await cleanUp.find([workspace.id])
  await cleanUp.clean(items, [workspace.id])
  const restore = vi.spyOn(Backups.prototype, 'restore').mockRejectedValueOnce(new Error('No room on the disk'))
  onTestFinished(() => restore.mockRestore())
  await expect(workspaces.restore(workspace.id)).rejects.toThrow('No room on the disk')
  // Else the next Restore would find its folder and take it for whole.
  expect(gone(workspace)).toBe(true)
  expect(git(repository, 'worktree', 'list')).not.toContain(workspace.branch)
  expect(readdirSync(join(workspace.path, '..')).filter((name) => name.startsWith('.leaving-'))).toEqual([])

  const part = await workspaces.create({ id: randomUUID(), projectId, name: 'Part', leadChatId: chat.id })
  expect(part.leadChatId).toBeNull()
})

/** A card that is open, with two tasks on it. */
async function open() {
  const own = setup()
  const { store, workspaces, storage, cleanUp, addProject, finished } = own
  const { id: projectId } = await addProject()
  const all = [await finished('One', projectId), await finished('Two', projectId)]
  const [first] = all
  if (!first) throw new Error('No task')
  const parts = { store, workspaces, storage, cleanUp } as unknown as CardParts
  const turnId = store.getChat(first.chat.id).lastTurn?.id ?? expect.fail()
  const at = { parts, now: Date.now(), outside: null, choice: null, owner: { turnId, words: '', files: [] } } as never
  const change = await cleanUpKind.resolve({}, at)
  const words = await cleanUpKind.describe(change, at)
  const id = randomUUID()
  store.addCard({
    ...{ id, kind: 'clean-up', chatId: first.chat.id, turnId, about: '', change, words, outside: null },
    ...{ state: 'open', choice: null, said: null, result: null, tells: null, at: Date.now(), until: Date.now() + 1e7 },
    ...{ begunAt: null, endedAt: null },
  })
  const bot = { mayAct() {}, noteAction() {}, cardTells() {} } as never
  const cards = new Cards({
    store,
    kinds: [cleanUpKind],
    bot,
    gate: { carries: () => null, stands: () => null },
    place: {} as never,
  })
  cards.use(parts)
  const granted = vi.spyOn(store, 'isGranted').mockReturnValue(true)
  onTestFinished(() => granted.mockRestore())
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => errors.mockRestore())
  const choice = { workspaceIds: all.map(({ workspace }) => workspace.id) }
  const press = async () => {
    await cards.press({ id, words, choice }, (_, work) => Promise.resolve(work()))
    const said = [expect.stringContaining('ended could not'), expect.anything()]
    await vi.waitFor(() => expect(errors).toHaveBeenCalledWith(...said), { timeout: 30_000 })
  }
  return { ...own, all, cards, press, id, words }
}

test('a card whose end could not be written down says what went as soon as it can', async () => {
  const { store, all, cards, press, id, words, gone, there } = await open()
  // From the moment in which the first has gone nothing can be written on the card, like on a full disk.
  const changeCard = store.changeCard.bind(store)
  let isFull = false
  store.changeCard = (one, changes) => {
    isFull ||= (changes.result as CleanUpResult | undefined)?.tasks[0]?.state === 'gone'
    if (isFull) throw new Error('database or disk is full')
    return changeCard(one, changes)
  }
  await press()
  expect(store.findCard(id)?.state).toBe('doing')
  cards.tick()
  expect(store.findCard(id)?.state).toBe('doing')

  // The first has gone, and with it there is room again.
  store.changeCard = changeCard
  cards.tick()
  const row = store.findCard(id)
  const { tasks } = words.view as CleanUpCard
  expect(row?.state).toBe('done')
  expect(row?.said).toContain(
    `Cleaned up 1 of 2 tasks. “${tasks[1]?.name}” stays: Vecdo could not write down how it goes, so it stopped.`,
  )
  expect((row?.result as CleanUpResult | undefined)?.tasks.map(({ state }) => state)).toEqual(['gone', 'stays'])
  const went = (n: number) => all.find(({ workspace }) => workspace.id === tasks[n]?.workspaceId)?.workspace
  expect([gone(went(0) ?? expect.fail()), there(went(1) ?? expect.fail())]).toEqual([true, true])
})

test('a card that could not begin on a full disk does not say for ever that Vecdo does it now', async () => {
  const { store, all, cards, press, id, there } = await open()
  const changeCard = store.changeCard.bind(store)
  store.changeCard = (one, changes) => {
    if (changes.state !== 'doing') throw new Error('database or disk is full')
    return changeCard(one, changes)
  }
  await press()
  expect(store.findCard(id)).toMatchObject({ state: 'doing', begunAt: null })
  store.changeCard = changeCard
  cards.tick()
  expect(store.findCard(id)).toMatchObject({
    ...{ state: 'changed', said: 'Nothing was changed: something went wrong in Vecdo.' },
  })
  expect(all.map(({ workspace }) => there(workspace))).toEqual([true, true])
})
