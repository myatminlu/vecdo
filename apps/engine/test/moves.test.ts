import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { ChatEvent, Project } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, temporaryFolder, temporaryRepository } from './helpers.ts'

// A chat that was started in the wrong project goes to where its tasks are, as the owner asked on 2026-12-23: by itself
// when nothing of it stays behind, or by hand, with its notes, its pages and its conversation, and with Undo.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

async function setup(more: Partial<AgentAdapter> = {}) {
  const dataDir = join(temporaryFolder(), 'data')
  const inputs: TurnInput[] = []
  const plain = echoAdapter({ delayMs: 0 })
  const echo: AgentAdapter = {
    ...plain,
    ...more,
    // With a conversation that it keeps, like the real CLIs.
    run: (input) => {
      inputs.push(input)
      const run = plain.run(input)
      const events = async function* () {
        yield { type: 'session.started' as const, nativeSessionId: input.session?.id ?? randomUUID() }
        yield* run.events
      }
      return { ...run, events: events() }
    },
  }
  const engine = await startEngine(dataDir, { echo, claude: echo, codex: echo, antigravity: echo }, { moveAfterMs: 20 })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false, wakeLeads: false })
  const accountId = await addAccount(client, 'echo')
  const project = async (name: string) => {
    const path = join(temporaryFolder(), name)
    mkdirSync(path)
    return client.request('project.add', { id: randomUUID(), path: temporaryRepository(path) })
  }
  const [wrong, right] = [await project('shop'), await project('vecdo')]
  const task = async (name: string, projectId: string, leadChatId: string | null = null) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId, name, leadChatId })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    return { workspace, chat, events }
  }
  const say = (chatId: string, text: string) =>
    client.request('turn.start', { id: randomUUID(), chatId, accountId, model: 'any', text })
  const now = async (id: string) => {
    const found = (await client.request('workspace.list', {})).find((one) => one.id === id)
    if (!found) throw new Error(`No task ${id}`)
    return found
  }
  return { dataDir, client, inputs, wrong, right, task, say, now }
}

const movesIn = (events: ChatEvent[]) =>
  events
    .flatMap(({ event }) => (event.type === 'task.moved' ? [event] : []))
    .map(({ did, by, to }) => [did, by, to.name])
const moved = (events: ChatEvent[], count = 1) =>
  vi.waitFor(() => expect(movesIn(events)).toHaveLength(count), { timeout: 20_000 })
/** Longer than a move takes to begin. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 400))

test('a chat goes by itself to the one project where all of its tasks are, and Undo keeps it where the user wants it', async () => {
  const { client, inputs, wrong, right, task, say, now } = await setup()
  const lead = await task('Fix the app', wrong.id)
  await task('Part one', right.id, lead.chat.id)
  await task('Part two', right.id, lead.chat.id)
  await say(lead.chat.id, 'Hello')
  await ended(lead.events)
  await moved(lead.events)
  expect(movesIn(lead.events)).toEqual([['moved', 'engine', right.name]])

  const there = await now(lead.workspace.id)
  expect(there).toMatchObject({ projectId: right.id, branch: 'vecdo/fix-the-app', leadChatId: null })
  expect(git(there.path, 'rev-parse', '--git-common-dir')).toBe(git(right.path, 'rev-parse', '--absolute-git-dir'))
  await vi.waitFor(() => expect(existsSync(lead.workspace.path)).toBe(false))
  await vi.waitFor(() => expect(git(wrong.path, 'branch', '--list', 'vecdo/*')).toBe(''))
  // The agent hears of it, and works in the new folder.
  await say(lead.chat.id, 'Go on')
  await ended(lead.events, 2)
  expect(inputs.at(-1)?.cwd).toBe(there.path)
  expect(inputs.at(-1)?.text).toContain(`This task has moved from the project ${wrong.name} to ${right.name}`)
  await say(lead.chat.id, 'And on')
  await ended(lead.events, 3)
  expect(inputs.at(-1)?.text).toBe('And on')

  // Undo: back, and never again by itself, also after the next turns.
  await client.request('workspace.move', { id: lead.workspace.id, projectId: wrong.id })
  expect((await now(lead.workspace.id)).projectId).toBe(wrong.id)
  await say(lead.chat.id, 'Stay')
  await ended(lead.events, 4)
  expect(inputs.at(-1)?.text).toContain(`from the project ${right.name} to ${wrong.name}`)
  await aWhile()
  expect((await now(lead.workspace.id)).projectId).toBe(wrong.id)
  expect(movesIn(lead.events)).toHaveLength(2)
})

test('it stays while it has work of its own, a task in its own project, or tasks in two others', async () => {
  const { wrong, right, task, say, now, client } = await setup()
  const third = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const worked = await task('Has work', wrong.id)
  await task('There', right.id, worked.chat.id)
  writeFileSync(join(worked.workspace.path, 'new.ts'), 'export {}\n')
  const here = await task('Has a task here', wrong.id)
  await task('There too', right.id, here.chat.id)
  await task('Here', wrong.id, here.chat.id)
  const two = await task('In two', wrong.id)
  await task('One', right.id, two.chat.id)
  await task('Other', third.id, two.chat.id)
  const none = await task('Alone', wrong.id)
  for (const { chat, events } of [worked, here, two, none]) {
    await say(chat.id, 'Hello')
    await ended(events)
  }
  await aWhile()
  for (const { workspace, events } of [worked, here, two, none]) {
    expect((await now(workspace.id)).projectId).toBe(wrong.id)
    expect(movesIn(events)).toEqual([])
  }
  // By hand it is refused with why, and nothing is lost or left over.
  await expect(client.request('workspace.move', { id: worked.workspace.id, projectId: right.id })).rejects.toThrow(
    `"Has work" has work in ${wrong.name}: 1 changed file.`,
  )
  expect(existsSync(join(worked.workspace.path, 'new.ts'))).toBe(true)
  expect(git(right.path, 'branch', '--list', 'vecdo/has-work*')).toBe('')
})

test('into a project with Full access only the user moves it', async () => {
  const { client, wrong, right, task, say, now } = await setup()
  await client.request('project.access', { id: right.id, access: 'full' })
  const lead = await task('Fix the app', wrong.id)
  await task('Part one', right.id, lead.chat.id)
  await say(lead.chat.id, 'Hello')
  await ended(lead.events)
  await moved(lead.events)
  expect(movesIn(lead.events)).toEqual([['offered', 'engine', right.name]])
  expect((await now(lead.workspace.id)).projectId).toBe(wrong.id)
  // Said once.
  await say(lead.chat.id, 'Again')
  await ended(lead.events, 2)
  await aWhile()
  expect(movesIn(lead.events)).toHaveLength(1)
  await client.request('workspace.move', { id: lead.workspace.id, projectId: right.id })
  expect((await now(lead.workspace.id)).projectId).toBe(right.id)
})

test('from a project that asks first into one with full permission only the user moves it, and back it goes by itself', async () => {
  const { client, wrong, right, task, say, now } = await setup()
  await client.request('settings.set', { fullPermission: true })
  await client.request('project.fullPermission', { project: wrong.id, on: false })
  const comes = await task('Comes', wrong.id)
  await task('Part one', right.id, comes.chat.id)
  const leaves = await task('Leaves', right.id)
  await task('Part two', wrong.id, leaves.chat.id)
  for (const { chat, events } of [comes, leaves]) {
    await say(chat.id, 'Hello')
    await ended(events)
    await moved(events)
  }
  const said = comes.events.flatMap(({ event }) => (event.type === 'task.moved' ? [[event.did, event.why]] : []))
  expect(said).toEqual([['offered', ['permission']]])
  expect((await now(comes.workspace.id)).projectId).toBe(wrong.id)
  // There it may do less.
  expect(movesIn(leaves.events)).toEqual([['moved', 'engine', wrong.name]])
})

test('a chat never comes to Vecdo Bot, or leaves it, by moving by itself: only the user moves it then', async () => {
  const { client, wrong, right, task, say, now } = await setup()
  const [projectId, workspaceId, chatId] = [randomUUID(), randomUUID(), randomUUID()]
  await client.request('bot.switch', { on: true, projectId, workspaceId, chatId, answers: false })
  const whys = (events: ChatEvent[]) =>
    events.flatMap(({ event }) => (event.type === 'task.moved' ? [[event.did, event.why]] : []))
  /** A chat in one project whose only task is in the other, after its first answer. */
  const strayed = async (name: string, from: string, to: string) => {
    const lead = await task(name, from)
    await task(`Part of ${name}`, to, lead.chat.id)
    return lead
  }
  await client.request('bot.handProject', { projectId: right.id, to: true })
  const comes = await strayed('Comes', wrong.id, right.id)
  const leaves = await strayed('Leaves', right.id, wrong.id)
  for (const { chat, events } of [comes, leaves]) {
    await say(chat.id, 'Hello')
    await ended(events)
    await moved(events)
  }
  expect(whys(comes.events)).toEqual([['offered', ['led']]])
  expect(whys(leaves.events)).toEqual([['offered', ['unled']]])
  expect((await now(comes.workspace.id)).projectId).toBe(wrong.id)
  expect((await now(leaves.workspace.id)).projectId).toBe(right.id)
  // The user does it by hand, as with every other project.
  await client.request('workspace.move', { id: comes.workspace.id, projectId: right.id })
  expect((await now(comes.workspace.id)).projectId).toBe(right.id)
  // What they keep for themselves is theirs in every project, so nothing changes with that move.
  const kept = await strayed('Kept', right.id, wrong.id)
  await client.request('bot.hand', { workspaceId: kept.workspace.id, to: false })
  await say(kept.chat.id, 'Hello')
  await ended(kept.events)
  await moved(kept.events)
  expect(whys(kept.events)).toEqual([['moved', undefined]])
  // With Full access there too, both are said.
  await client.request('project.access', { id: right.id, access: 'full' })
  const both = await strayed('Both', wrong.id, right.id)
  await say(both.chat.id, 'Hello')
  await ended(both.events)
  await moved(both.events)
  expect(whys(both.events)).toEqual([['offered', ['full', 'led']]])
})

test('nor while everything is handed over, and the user took a project or a task back', async () => {
  const { client, wrong, right, task, say, now } = await setup()
  const [projectId, workspaceId, chatId] = [randomUUID(), randomUUID(), randomUUID()]
  await client.request('bot.switch', { on: true, projectId, workspaceId, chatId, answers: false })
  /** What becomes of a chat in one project whose only task is in the other. `first`: what the user does with it before. */
  const ends = async (name: string, from: Project, to: Project, first?: (id: string) => Promise<unknown>) => {
    const { chat, workspace, events } = await task(name, from.id)
    await first?.(workspace.id)
    await task(`Part of ${name}`, to.id, chat.id)
    await say(chat.id, 'Hello')
    await ended(events)
    await moved(events)
    const said = events.flatMap(({ event }) => (event.type === 'task.moved' ? [[event.did, event.why ?? []]] : []))
    const there = (await now(workspace.id)).projectId
    expect(there).toBe(said[0]?.[0] === 'moved' ? to.id : from.id)
    return said
  }
  const takeBack = (id: string) => client.request('bot.hand', { workspaceId: id, to: false })
  const everything = (to: boolean) => client.request('bot.handEverything', { to })
  const project = ({ id }: Project, to: boolean) => client.request('bot.handProject', { projectId: id, to })
  const goes = [['moved', []]]

  // The bot leads both: nothing changes. A task that the user took back alone is theirs in the other one too.
  await everything(true)
  expect(await ends('Both the bot', wrong, right)).toEqual(goes)
  expect(await ends('Taken back alone', wrong, right, takeBack)).toEqual(goes)
  // They took one of the two back.
  await project(wrong, false)
  expect(await ends('Comes', wrong, right)).toEqual([['offered', ['led']]])
  expect(await ends('Leaves', right, wrong)).toEqual([['offered', ['unled']]])
  expect(await ends('Taken back there', right, wrong, takeBack)).toEqual(goes)
  // Both are theirs.
  await project(right, false)
  expect(await ends('Both theirs', wrong, right)).toEqual(goes)

  // What they kept before they handed over everything does not count meanwhile, so a move would give it to the bot.
  await everything(false)
  await project(wrong, true)
  const early = async (id: string) => {
    await takeBack(id)
    await everything(true)
    await project(wrong, false)
  }
  expect(await ends('Kept before', wrong, right, early)).toEqual([['offered', ['led']]])
})

test('its plan, its pages and what it learned go along, and no page of another task is written over', async () => {
  const { dataDir, client, wrong, right, task, say } = await setup()
  const page = (name: string, html: string) =>
    `tool show_artifact ${JSON.stringify({ name, title: name, html: `<p>${html}</p>` })}`
  const other = await task('Other', right.id)
  await say(other.chat.id, page('plan', 'of the other'))
  await ended(other.events)
  const chat = await task('Fix the app', wrong.id)
  await say(chat.chat.id, page('plan', 'mine'))
  await ended(chat.events)
  await say(chat.chat.id, page('design', 'drawn'))
  await ended(chat.events, 2)
  const notes = join(dataDir, 'context')
  const of = (path: string) => join(notes, readdirSync(notes).find((name) => name.startsWith(basename(path))) ?? '')
  const taskNotes = join(of(wrong.path), 'tasks', readdirSync(join(of(wrong.path), 'tasks'))[0] ?? '')
  writeFileSync(join(taskNotes, 'plan.md'), '# The plan\n')
  writeFileSync(join(taskNotes, 'learned.md'), '- The tests need port 4000.\n')
  await say(chat.chat.id, 'Hello')
  await ended(chat.events, 3)
  expect(readFileSync(join(of(wrong.path), 'memory.md'), 'utf8')).toContain('The tests need port 4000.')

  await client.request('workspace.move', { id: chat.workspace.id, projectId: right.id })
  const read = (projectId: string, name: string, chatId?: string) =>
    client.request('artifact.read', { projectId, name, ...(chatId ? { chatId } : {}) }).then(({ text }) => text)
  expect(await read(right.id, 'design', chat.chat.id)).toContain('drawn')
  expect(await read(right.id, 'plan', chat.chat.id)).toContain('mine')
  expect(await read(right.id, 'plan', other.chat.id)).toContain('of the other')
  expect(await read(right.id, 'plan')).toContain('of the other')
  await expect(read(wrong.id, 'design')).rejects.toThrow('There is no artifact design')
  const files = await client.request('context.read', { workspaceId: chat.workspace.id })
  expect(files.find(({ name }) => name === 'plan.md')?.text).toBe('# The plan\n')
  expect(readFileSync(join(of(right.path), 'memory.md'), 'utf8')).toContain('The tests need port 4000.')
  expect(readFileSync(join(of(wrong.path), 'memory.md'), 'utf8')).not.toContain('port 4000')
  // And back, with everything.
  await client.request('workspace.move', { id: chat.workspace.id, projectId: wrong.id })
  expect(await read(wrong.id, 'plan')).toContain('mine')
  expect(await read(wrong.id, 'design')).toContain('drawn')
  expect(readFileSync(join(of(wrong.path), 'memory.md'), 'utf8')).toContain('The tests need port 4000.')
  expect(await read(right.id, 'plan')).toContain('of the other')
})

test('the tasks that the user named go along, and one with work stays and says why', async () => {
  const { client, wrong, right, task, say, now } = await setup()
  const lead = await task('Fix the app', wrong.id)
  await say(lead.chat.id, 'Hello')
  await ended(lead.events)
  const free = await task('Nothing done', wrong.id, lead.chat.id)
  const busy = await task('Has work', wrong.id, lead.chat.id)
  writeFileSync(join(busy.workspace.path, 'new.ts'), 'export {}\n')
  const strange = await task('Of nobody', wrong.id)
  const move = (tasks: string[]) =>
    client.request('workspace.move', { id: lead.workspace.id, projectId: right.id, tasks })
  await expect(move([strange.workspace.id])).rejects.toThrow('is no task of this chat')
  const { workspace, stayed } = await move([free.workspace.id, busy.workspace.id])
  expect(workspace.projectId).toBe(right.id)
  expect(stayed).toEqual([{ name: 'Has work', why: expect.stringContaining('1 changed file') }])
  expect((await now(free.workspace.id)).projectId).toBe(right.id)
  expect((await now(busy.workspace.id)).projectId).toBe(wrong.id)
  const [event] = lead.events.flatMap(({ event: one }) => (one.type === 'task.moved' ? [one] : []))
  expect(event?.tasks).toEqual([free.workspace.id])
})

test('a task that works, that is archived or that waits for the user is not moved', async () => {
  const { client, wrong, right, task, say } = await setup()
  const works = await task('Works', wrong.id)
  await say(works.chat.id, 'ask Which one? | Red | Blue')
  await vi.waitFor(
    async () => {
      const [chat] = await client.request('chat.list', { workspaceId: works.workspace.id })
      expect(chat?.status).toBe('waiting')
    },
    { timeout: 10_000 },
  )
  const move = (id: string) => client.request('workspace.move', { id, projectId: right.id })
  await expect(move(works.workspace.id)).rejects.toThrow('works or waits for you now')
  const archived = await task('Archived', wrong.id)
  await client.request('workspace.archive', { id: archived.workspace.id })
  await expect(move(archived.workspace.id)).rejects.toThrow('is archived. Restore it first')
  await expect(move(randomUUID())).rejects.toThrow()
})

test('a CLI that keeps its conversation with the folder begins a new one from the notes', async () => {
  const followed: string[][] = []
  const followTask = vi.fn((_id: string, from: string, to: string) => {
    followed.push([from, to])
    return false
  })
  const { client, inputs, wrong, right, task, say, now } = await setup({ followTask })
  const chat = await task('Fix the app', wrong.id)
  await say(chat.chat.id, 'Hello')
  await ended(chat.events)
  await say(chat.chat.id, 'Again')
  await ended(chat.events, 2)
  await client.request('workspace.move', { id: chat.workspace.id, projectId: right.id })
  await say(chat.chat.id, 'Go on')
  await ended(chat.events, 3)
  expect(followed).toEqual([[chat.workspace.path, (await now(chat.workspace.id)).path]])
  expect(inputs.at(-1)?.session).toBeNull()
  expect(inputs.at(-1)?.withoutConversation).toContain('You do not have the earlier conversation of this task')
})
