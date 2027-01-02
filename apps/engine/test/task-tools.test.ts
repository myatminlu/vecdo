import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { type ChatEvent, FULL_ACCESS, PERMISSION } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Attachments } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import { ENOUGH_INSTRUCTIONS } from '../src/enough-words.ts'
import { type Guard, macGuard } from '../src/guard.ts'
import { holdersOf, windowsHelper } from '../src/windows-helper.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
  textOf,
  timeLeft,
} from './helpers.ts'

// From the chat, an agent works with the tasks of Vecdo when the user asks it to: it reads them without asking, and
// starts, tells and stops them after the user has said yes.

/** As long as the test may still take, see `timeLeft`. */
const patiently = timeLeft()

/**
 * An engine with the echo agent, which uses a tool of the hub with "tool <name> <arguments>". `guard`: the data guard
 * of the engine, none unless a test is about it.
 */
async function setup(guard: Guard = (command: string[]) => command) {
  const echoes = echoAdapter({ delayMs: 0 })
  /** What Vecdo reads in the words of the user when a task is stopped after them, one after the other. Else nothing. */
  const reads: string[] = []
  const read = () => reads.shift() ?? JSON.stringify({ says: 'no', why: 'They say nothing of that.' })
  const echo = {
    ...echoes,
    run: (input: TurnInput) =>
      echoes.run(input.instructions === ENOUGH_INSTRUCTIONS ? { ...input, text: read() } : input),
  }
  const data = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    data,
    { echo, claude: { ...echo, keyPattern: /^sk-test-/ }, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard, startLine: { gapMs: 0 } },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId }) // its models, as the app knows them
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  /** A task of the project, and a way to talk in it. */
  const task = async (name: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    const start = (text: string) =>
      client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    /** Says something and waits for the answer. `answer`: what the user answers when this task asks. */
    const say = async (text: string, answer?: string) => {
      const from = events.length
      const turns = events.filter(({ event }) => event.type === 'turn.started').length
      await start(text)
      if (answer) await answerIn(chat.id, answer)
      await ended(events, turns + 1)
      return textOf(events.slice(from))
    }
    return { workspace, chat, events, start, say }
  }
  /** Answers what the task of this chat asks, and gives the question. */
  const answerIn = async (chatId: string, answer: string) => {
    const asked = await vi.waitFor(
      async () => {
        const decision = (await client.request('decision.list', { status: 'waiting' })).find((d) => d.chatId === chatId)
        if (!decision) throw new Error('Nothing asked yet')
        return decision
      },
      { timeout: 20_000, interval: 50 },
    )
    await client.request('decision.answer', { id: asked.id, answer })
    return asked
  }
  return { client, accountId, project, task, answerIn, data, reads }
}

const tool = (name: string, args: object = {}) => `tool ${name} ${JSON.stringify(args)}`

/** A tiny PNG, like a screenshot of a design. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)
const isType = (type: string) => (record: ChatEvent) => record.event.type === type

test('an agent reads the projects, tasks and accounts without asking', async () => {
  const { client, project, task } = await setup()
  const login = await task('Login page')
  await login.say('Build the login page with a magic link')
  const here = await task('Overview')
  // Once Vecdo knows that the project is not on GitHub, where a pull request of it could still be open.
  await vi.waitFor(
    async () => {
      const chats = await client.request('chat.list', {})
      expect(chats.find(({ id }) => id === login.chat.id)?.state?.is).toBe('done')
    },
    { timeout: patiently(), interval: 50 },
  )

  const projects = await here.say(tool('list_projects'))
  expect(projects).toContain(`${project.name} (id ${project.id})`)
  expect(projects).toContain('2 tasks')
  const tasks = await here.say(tool('list_tasks'))
  expect(tasks).toMatch(/- Overview \(this task\) \(id [^)]+\): working/)
  expect(tasks).toMatch(/- Login page \(id [^)]+\): finished, branch \S+, Echo Work echo/)
  expect(tasks).toContain('Asked: Build the login page with a magic link')
  expect(await here.say(tool('read_task', { task: 'login page' }))).toContain(
    '**User:** Build the login page with a magic link',
  )
  expect(await here.say(tool('list_accounts'))).toMatch(
    /- Echo Work \(id [^)]+\): Echo account, 100% left\. Models: echo \(default\)/,
  )
  expect(await here.say(tool('read_task', { task: 'Nothing like it' }))).toBe(
    'Failed: There is no task "Nothing like it". list_tasks shows them.',
  )
  expect(await client.request('decision.list', {})).toEqual([])
})

test('a task is found by the name that the user sees and by the one that it was made with, and none is taken for another', async () => {
  const { client, project, task } = await setup()
  const called = async (made: string, title: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: made })
    return (await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title })).id
  }
  const board = await called('Three designs', 'Board as columns')
  const here = await task('Overview')
  // The list has the name that stands in the sidebar.
  const tasks = await here.say(tool('list_tasks'))
  expect(tasks).toContain(`- Board as columns (id ${board})`)
  expect(tasks).not.toContain('Three designs')
  const reads = (which: string) => here.say(tool('read_task', { task: which }))
  for (const name of ['board as COLUMNS', 'Three designs', board])
    expect(await reads(name)).toContain(`Board as columns (id ${board})`)
  // Nobody can tell which of the two is meant once another one has the name that this one had.
  const other = await called('Later', 'Three designs')
  expect(await reads('Three designs')).toBe(
    `Failed: Several tasks are or were called "Three designs": ${board} "Board as columns", ${other} "Three designs". Use the id.`,
  )
  expect(await reads(other)).toContain(`Three designs (id ${other})`)
})

test('what an agent splits off takes the model of the settings, unless the agent names one', async () => {
  const { client, task } = await setup()
  await client.request('settings.set', { splitDefaults: { echo: { model: 'echo', effort: 'low' } } })
  const here = await task('Planning')
  await here.say(tool('new_task', { task: 'work 2', name: 'Preset' }), PERMISSION.once)
  await here.say(tool('new_task', { task: 'work 2', name: 'Named', model: 'echo' }), PERMISSION.once)
  // A model that the account does not offer any more is left out, instead of failing.
  await client.request('settings.set', { splitDefaults: { echo: { model: 'gone', effort: 'low' } } })
  await here.say(tool('new_task', { task: 'work 2', name: 'Gone' }), PERMISSION.once)
  const chats = await client.request('chat.list', {})
  const of = (title: string) => {
    const turn = chats.find((chat) => chat.title === title)?.lastTurn
    return [turn?.model, turn?.effort]
  }
  expect([of('Preset'), of('Named'), of('Gone')]).toEqual([
    ['echo', 'low'],
    ['echo', null],
    ['echo', null],
  ])
})

test('a message to a task whose account is paused goes on with the account at work here, and the question says so', async () => {
  const { client, task } = await setup()
  const spare = await addAccount(client, 'claude', 'Echo Spare')
  await client.request('account.check', { id: spare })
  const busy = await task('Busy')
  const start = { id: randomUUID(), chatId: busy.chat.id, accountId: spare, model: 'echo', text: 'Build it' }
  await client.request('turn.start', start)
  await ended(busy.events)
  await client.request('account.pause', { id: spare, pause: { from: Date.now(), until: null } })
  const here = await task('Boss')
  await here.say(tool('message_task', { task: 'Busy', message: 'Go on' }), PERMISSION.once)
  const [asked] = await client.request('decision.list', { status: 'answered' })
  expect(asked?.title).toBe(
    'Send a message to the task "Busy" with Echo Work, because Echo Spare has nothing left or is paused',
  )
  await ended(busy.events, 2)
  const chat = (await client.request('chat.list', {})).find(({ id }) => id === busy.chat.id)
  expect(chat?.lastTurn).toMatchObject({ text: 'Go on', status: 'finished' })
  expect(chat?.lastTurn?.accountId).not.toBe(spare)
})

test('an agent starts a new task after the user says yes, with the account and model it names in the question', async () => {
  const { client, accountId, task } = await setup()
  const here = await task('Planning')
  const started = await here.say(tool('new_task', { task: 'work 2', name: 'Payments' }), PERMISSION.once)
  expect(started).toMatch(/^Started the task "Payments" \(id [^)]+\) on the branch \S+, with Echo Work and Echo\./)
  const [asked] = await client.request('decision.list', { status: 'answered' })
  expect(asked).toMatchObject({ category: 'tool', title: 'Start a new task with Echo Work · Echo' })
  expect(asked?.detail).toContain('"Payments" in ')
  expect(asked?.detail).toContain('work 2')

  const chats = await client.request('chat.list', {})
  const payments = chats.find(({ title }) => title === 'Payments')
  expect(payments?.lastTurn).toMatchObject({ text: 'work 2', accountId, model: 'echo' })
  const events = await collect(client, payments?.id ?? '')
  await ended(events)
  expect(textOf(events)).toBe('Ran 2 steps.')
  const workspaces = await client.request('workspace.list', {})
  expect(workspaces.map(({ name }) => name).sort()).toEqual(['Payments', 'Planning'])
})

test('an agent spends no API key of the user that they did not choose for it, whatever else they allowed', async () => {
  const { client, project, task, answerIn } = await setup()
  const key = randomUUID()
  await client.request('account.add', {
    ...{ id: key, family: 'claude', label: 'Work key', home: null },
    key: { secret: 'sk-test-1234567890', budget: 20 },
  })
  await client.request('account.check', { id: key })
  const here = await task('Plan')
  const made = async () => (await client.request('workspace.list', {})).map(({ name }) => name).toSorted()
  const tasks = (...names: string[]) =>
    tool('new_tasks', { tasks: names.map((name) => ({ name, task: 'x', ...(name === 'Paid' && { account: key }) })) })
  const one = tool('new_task', { name: 'Paid', task: 'x', account: 'Work key' })
  /** What it wants is asked, with the name of the key in the question, and the user says no. */
  const refused = async (line: string, title: string) => {
    const said = here.say(line)
    expect((await answerIn(here.chat.id, PERMISSION.no)).title).toBe(title)
    expect(await said).toContain('The user did not allow this')
  }

  // A yes for the task to several tasks is one to those with a login.
  expect(await here.say(tasks('One', 'Two'), PERMISSION.forTask)).toContain('Started the task "Two"')
  expect(await here.say(tasks('Three', 'Four'))).toContain('Started the task "Four"')
  await refused(tasks('Five', 'Paid'), `Start 2 tasks in ${project.name} with Work key`)
  // Neither Full access nor a bypass of all permissions is a word about money.
  await client.request('project.access', { id: project.id, access: 'full' })
  expect(await here.say(tasks('Five', 'Six'))).toContain('Started the task "Six"')
  await refused(tasks('Seven', 'Paid'), `Start 2 tasks in ${project.name} with Work key`)
  await refused(one, 'Start a new task with Work key · Echo')
  await client.request('project.access', { id: project.id, access: 'guarded' })
  await here.say('run git push origin main — Pushes it', PERMISSION.everything)
  await refused(one, 'Start a new task with Work key · Echo')
  expect(await made()).toEqual(['Five', 'Four', 'One', 'Plan', 'Six', 'Three', 'Two'])

  // The key that the user chose for a task is no choice of its agent: what it splits off works with it too.
  await client.request('project.access', { id: project.id, access: 'full' })
  const paid = await task('Own')
  const start = { id: randomUUID(), chatId: paid.chat.id, accountId: key, model: 'echo' }
  await client.request('turn.start', { ...start, text: tool('new_task', { name: 'Part', task: 'x' }) })
  await ended(paid.events, 1)
  expect(textOf(paid.events)).toContain('Started the task "Part"')
  const part = (await client.request('chat.list', {})).find(({ title }) => title === 'Part')
  expect(part?.lastTurn?.accountId).toBe(key)
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
})

test('a new task that the user does not allow is not made', async () => {
  const { client, task } = await setup()
  const here = await task('Planning')
  expect(await here.say(tool('new_task', { task: 'Something big' }), PERMISSION.no)).toMatch(
    /^Failed: The user did not allow this\./,
  )
  expect((await client.request('workspace.list', {})).map(({ name }) => name)).toEqual(['Planning'])
  expect(await here.say(tool('new_task', { task: 'x', account: 'Nobody' }))).toBe(
    'Failed: There is no account "Nobody". list_accounts shows them.',
  )
})

test('an agent tells another task something, and stops it, after the user says yes, but never its own', async () => {
  const { task, answerIn } = await setup()
  const busy = await task('Busy')
  await busy.start('ask Which way? | Left | Right') // it waits, so it still runs
  // A slow computer needs more than a second to start a task.
  await vi.waitFor(() => expect(busy.events.some(isType('decision.asked'))).toBe(true), { timeout: 10_000 })
  const here = await task('Boss')

  expect(await here.say(tool('message_task', { task: 'Boss', message: 'hi' }))).toBe('Failed: This is your own task.')
  const sent = here.say(tool('message_task', { task: 'busy', message: 'Take the left one' }))
  const asked = await answerIn(here.chat.id, PERMISSION.once)
  expect(asked).toMatchObject({ title: 'Send a message to the task "Busy"', detail: 'Take the left one' })
  expect(await sent).toBe('Sent. "Busy" works now and takes it in at its next step.')
  expect(busy.events.find(isType('message.added'))?.event).toMatchObject({ text: 'Take the left one' })

  const stopped = here.say(tool('stop_task', { task: 'busy' }))
  await answerIn(here.chat.id, PERMISSION.once)
  expect(await stopped).toBe('Stopped "Busy".')
  await ended(busy.events)
  expect(busy.events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user', byTask: true })
  expect(await here.say(tool('stop_task', { task: 'busy' }))).toContain('"Busy" does not work now (stopped).')
})

test('a task that the user has an agent stop is stopped without a question, and only they let it go on', async () => {
  const { client, task, reads } = await setup()
  const busy = await task('Busy')
  await busy.start('ask Which way? | Left | Right')
  await vi.waitFor(() => expect(busy.events.some(isType('decision.asked'))).toBe(true), { timeout: 10_000 })
  const here = await task('Boss')
  reads.push(JSON.stringify({ says: 'yes', for: 'now', words: 'stop_task', why: 'They want it to wait.' }))
  expect(await here.say(tool('stop_task', { task: 'busy' }))).toContain(
    'Yes, the user wants the work in "Busy" to rest for now',
  )
  await ended(busy.events)
  // It is their Stop, and not one of the agent.
  expect(busy.events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  const go = tool('message_task', { task: 'busy', message: 'Take the left one' })
  expect(await here.say(go)).toContain('The user stopped the work in "Busy" at')
  expect(await client.request('decision.list', { status: 'waiting' })).toEqual([])
  expect(busy.events.filter(isType('turn.started'))).toHaveLength(1)
})

test('an agent switches the folder of the project to another branch, after the user has read what that does', async () => {
  const { project, task, answerIn } = await setup()
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', project.path, ...args])
      .toString()
      .trim()
  git('branch', 'release')
  const here = await task('Release')
  const switched = here.say(tool('switch_branch', { branch: 'release' }))
  const asked = await answerIn(here.chat.id, PERMISSION.once)
  expect(asked.title).toBe(`Switch the folder of ${project.name} to release`)
  expect(asked.detail).toContain('Nothing is changed without a commit, so nothing is lost.')
  expect(await switched).toBe(`Switched the folder of ${project.name} to release.`)
  expect(git('branch', '--show-current')).toBe('release')
  expect(await here.say(tool('switch_branch', { branch: 'nope' }))).toBe('Failed: There is no branch nope.')
})

test('an agent shows a page in the chat without asking, kept where every agent of the project can read it', async () => {
  const { client, project, task } = await setup()
  const here = await task('Plan')
  const html = '<!doctype html><title>Plan</title><h1>Checkout</h1>'
  expect(await here.say(tool('show_artifact', { title: 'Plan of the checkout', html }))).toContain(
    'The user sees the page "Plan of the checkout" in the chat now',
  )
  const shown = here.events.find(isType('artifact'))?.event
  expect(shown).toEqual({ type: 'artifact', name: 'plan-of-the-checkout', title: 'Plan of the checkout', kind: 'html' })
  expect(await client.request('artifact.read', { projectId: project.id, name: 'plan-of-the-checkout' })).toEqual({
    kind: 'html',
    text: html,
  })
  // The same name again replaces it, also as Markdown; a title in another script gets a name of its own.
  await here.say(tool('show_artifact', { title: 'Plan', name: 'plan-of-the-checkout', markdown: '# Better' }))
  expect(await client.request('artifact.read', { projectId: project.id, name: 'plan-of-the-checkout' })).toEqual({
    kind: 'markdown',
    text: '# Better',
  })
  await here.say(tool('show_artifact', { title: 'အစီအစဉ်', markdown: 'ok' }))
  const burmese = here.events.filter(isType('artifact')).at(-1)?.event
  expect(burmese).toMatchObject({ name: expect.stringMatching(/^page-[0-9a-f]{8}$/), title: 'အစီအစဉ်' })
  expect(await here.say(tool('show_artifact', { title: 'Empty' }))).toContain('Give the page as html, or as markdown')
})

test('an agent shows a file it made in the chat, like a screenshot of the app it tested, which the chat keeps', async () => {
  const { client, task, data } = await setup()
  const here = await task('Login page')
  const folder = temporaryFolder()
  // A tiny PNG, like a screenshot.
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64',
  )
  writeFileSync(join(folder, 'login.png'), png)
  expect(await here.say(tool('show_file', { path: join(folder, 'login.png'), title: 'The new login page' }))).toBe(
    'The user sees login.png in the chat now.',
  )
  const shown = here.events.find(isType('file.shown'))?.event
  // With where the original is, for Show in Finder.
  expect(shown).toMatchObject({
    type: 'file.shown',
    title: 'The new login page',
    file: { name: 'login.png', mediaType: 'image/png', size: png.length },
    from: join(folder, 'login.png'),
  })
  writeFileSync(join(here.workspace.path, 'shot.png'), png)
  await here.say(tool('show_file', { path: './shot.png' }))
  expect(here.events.filter(isType('file.shown')).at(-1)?.event).toMatchObject({
    file: { name: 'shot.png' },
    title: null,
    from: join(here.workspace.path, 'shot.png'),
  })
  if (process.platform === 'win32') {
    // As an agent writes it that runs its commands in Git Bash.
    const shot = join(here.workspace.path, 'shot.png')
    const inBash = shot.replaceAll('\\', '/').replace(/^([a-z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`)
    expect(await here.say(tool('show_file', { path: inBash }))).toBe('The user sees shot.png in the chat now.')
    expect(here.events.filter(isType('file.shown')).at(-1)?.event).toMatchObject({ from: shot })
  }
  // A copy: the chat still has it when the agent's file is gone.
  rmSync(join(folder, 'login.png'))
  const id = shown?.type === 'file.shown' ? shown.file.id : ''
  expect(await client.request('attachment.read', { id })).toEqual({
    name: 'login.png',
    mediaType: 'image/png',
    data: png.toString('base64'),
    path: join(data, 'attachments', id, 'login.png'),
  })
  expect(await here.say(tool('show_file', { path: 'gone.mp4' }))).toContain('No file')
})

test('ask_user refuses what it cannot show, keeps nothing then, and the user may answer in their own words', async () => {
  const { task, data } = await setup()
  const here = await task('Payment form')
  writeFileSync(join(here.workspace.path, 'sheet.png'), PNG)
  writeFileSync(join(here.workspace.path, 'notes.pdf'), 'a pdf')
  // Named like a picture, but none: what it is counts, not its name.
  writeFileSync(join(here.workspace.path, 'fake.png'), 'not a picture')
  const kept = () => (existsSync(join(data, 'attachments')) ? readdirSync(join(data, 'attachments')).length : 0)
  const ask = (options: object[]) => tool('ask_user', { question: 'Which form?', options })
  expect(await here.say(ask([{ label: 'Sheet', picture: 'sheet.png' }]))).toContain('at least two options')
  expect(await here.say(ask([{ label: 'Sheet' }, { label: 'Sheet' }]))).toContain('a label of its own')
  const before = kept()
  expect(
    await here.say(
      ask([
        { label: 'Sheet', picture: 'sheet.png' },
        { label: 'Notes', picture: 'notes.pdf' },
      ]),
    ),
  ).toContain('notes.pdf of "Notes" is no picture that Vecdo shows')
  expect(
    await here.say(
      ask([
        { label: 'Sheet', picture: 'sheet.png' },
        { label: 'Fake', picture: 'fake.png' },
      ]),
    ),
  ).toContain('fake.png of "Fake" is no picture that Vecdo shows')
  // The copy of the picture before it went with the refusal.
  expect(kept()).toBe(before)
  // At most 10 MB each, because a question card reads all of its pictures at once.
  const large = join(here.workspace.path, 'large.png')
  writeFileSync(large, PNG)
  truncateSync(large, 10 * 1024 * 1024 + 1)
  expect(
    await here.say(
      ask([
        { label: 'Sheet', picture: 'sheet.png' },
        { label: 'Large', picture: 'large.png' },
      ]),
    ),
  ).toContain('large.png is larger than 10 MB')
  expect(kept()).toBe(before)
  expect(await here.say(ask([{ label: 'Sheet', picture: 'gone.png' }, { label: 'Page' }]))).toContain('No file')
  expect(kept()).toBe(before)
  expect(await here.say(ask([{ label: 'Sheet', picture: 'sheet.png' }, { label: 'Page' }]), 'Neither, a dialog')).toBe(
    'The user answered: Neither, a dialog',
  )
})

test('a deleted task takes the pictures of its questions along, like the files it showed', async () => {
  const { client, task, data } = await setup()
  const here = await task('Payment form')
  writeFileSync(join(here.workspace.path, 'sheet.png'), PNG)
  writeFileSync(join(here.workspace.path, 'shot.png'), 'a shot')
  await here.say(tool('show_file', { path: 'shot.png' }))
  const options = [{ label: 'Sheet', picture: 'sheet.png' }, { label: 'Page' }]
  await here.say(tool('ask_user', { question: 'Which form?', options }), 'Sheet')
  const kept = () => readdirSync(join(data, 'attachments'))
  expect(kept()).toHaveLength(2)
  await client.request('workspace.delete', { id: here.workspace.id })
  expect(kept()).toEqual([])
})

// Copying the pictures of a question takes a moment, longer with a slow disk or many pictures. A turn that ends meanwhile
// must not leave its question behind: nothing would ever take it away, and its chat would look like it waits for good.
test('a turn stopped while ask_user copies its pictures asks nothing and keeps no copy', async () => {
  // Copies like no guard, but two seconds later.
  const later =
    'setTimeout(() => { const [program, ...args] = process.argv.slice(1); process.exitCode = require("node:child_process").spawnSync(program, args, { stdio: "inherit" }).status ?? 1 }, 2_000)'
  const { client, task, data } = await setup((command) => [process.execPath, '-e', later, '--', ...command])
  const here = await task('Stopped')
  writeFileSync(join(here.workspace.path, 'sheet.png'), PNG)
  const kept = () => (existsSync(join(data, 'attachments')) ? readdirSync(join(data, 'attachments')) : [])
  const options = [{ label: 'Sheet', picture: 'sheet.png' }, { label: 'Page' }]
  const turn = await here.start(tool('ask_user', { question: 'Which form?', options }))
  // The folder of the copy is there as soon as the copy starts.
  await vi.waitFor(() => expect(kept()).toHaveLength(1), { timeout: 20_000, interval: 20 })
  await client.request('turn.stop', { id: turn.id })
  await ended(here.events, 1)
  // When the copy is done, the engine finds the turn ended: it asks nothing, and the copy goes.
  await vi.waitFor(() => expect(kept()).toEqual([]), { timeout: 20_000, interval: 50 })
  expect((await client.request('decision.list', {})).filter(({ chatId }) => chatId === here.chat.id)).toEqual([])
  expect(here.events.filter(isType('decision.asked'))).toEqual([])
  const chats = await client.request('chat.list', { workspaceId: here.workspace.id })
  expect(chats.find(({ id }) => id === here.chat.id)?.status).not.toBe('waiting')
})

// The window reads the kept files through the engine, outside the data guard, from where agents read them too.
test('a kept file is read only itself, never through a link put in its place', async () => {
  const root = join(temporaryFolder(), 'attachments')
  const victim = join(temporaryFolder(), 'zshrc')
  writeFileSync(victim, 'export PATH=/usr/bin')
  const shot = join(temporaryFolder(), 'shot.png')
  writeFileSync(shot, PNG)
  const attachments = new Attachments(root)
  const { id } = await attachments.keepFile(shot)
  const data = PNG.toString('base64')
  // What the system adds, like the .DS_Store of Finder, is not what was kept.
  writeFileSync(join(root, id, '.DS_Store'), 'finder')
  expect(attachments.read(id)).toEqual({
    name: 'shot.png',
    mediaType: 'image/png',
    data,
    path: join(root, id, 'shot.png'),
  })
  // A link in the place of the media type: what it leads to is not read.
  rmSync(join(root, id, '.media-type'))
  symlinkSync(victim, join(root, id, '.media-type'))
  expect(attachments.read(id)).toEqual({
    name: 'shot.png',
    mediaType: 'application/octet-stream',
    data,
    path: join(root, id, 'shot.png'),
  })
  // A link in the place of the copy, or another file beside it, and the kept file is not read at all.
  writeFileSync(join(root, id, 'another.png'), 'another')
  expect(() => attachments.read(id)).toThrow(`No attachment ${id}`)
  rmSync(join(root, id, 'another.png'))
  rmSync(join(root, id, 'shot.png'))
  symlinkSync(victim, join(root, id, 'shot.png'))
  expect(() => attachments.read(id)).toThrow(`No attachment ${id}`)
  expect(readFileSync(victim, 'utf8')).toBe('export PATH=/usr/bin')
})

// While a file is copied in the guard, which takes a moment, an agent that watches the folder of the kept files could
// put links into the new folder: the engine must never write or read through one.
test('a kept file has its media type before the copy starts, and a link in the place of the copy is not kept', async () => {
  const root = join(temporaryFolder(), 'attachments')
  const victim = join(temporaryFolder(), 'zshrc')
  writeFileSync(victim, 'export PATH=/usr/bin')
  const shot = join(temporaryFolder(), 'shot.png')
  writeFileSync(shot, 'a picture')
  let planted = ''
  // Like the guard, it only makes the command. Here it also does what such an agent would do meanwhile.
  const racing: Guard = (command, writable) => {
    const [folder = ''] = writable
    try {
      symlinkSync(victim, join(folder, '.media-type'))
      planted = 'the media type was not there yet'
    } catch (error) {
      planted = (error as NodeJS.ErrnoException).code ?? ''
    }
    return command
  }
  const kept = await new Attachments(root, racing).keepFile(shot)
  expect(planted).toBe('EEXIST')
  expect(readFileSync(victim, 'utf8')).toBe('export PATH=/usr/bin')
  expect(readFileSync(join(root, kept.id, '.media-type'), 'utf8')).toBe('image/png')
  expect(kept).toMatchObject({ name: 'shot.png', mediaType: 'image/png', size: 9 })

  // The copy itself as a link to another file: nothing is kept, and the folder is gone.
  const linking: Guard = (_command, writable) => {
    const [folder = ''] = writable
    return [
      process.execPath,
      '-e',
      "require('node:fs').symlinkSync(process.argv[1], process.argv[2])",
      victim,
      join(folder, 'shot.png'),
    ]
  }
  await expect(new Attachments(root, linking).keepFile(shot)).rejects.toThrow(
    'shot.png could not be copied for the chat',
  )
  expect(readdirSync(root)).toEqual([kept.id])
  // A guard that cannot be made keeps nothing either, and never copies without it.
  const broken: Guard = () => {
    throw new Error('ENOTDIR')
  }
  await expect(new Attachments(root, broken).keepFile(shot)).rejects.toThrow('could not be copied')
  expect(readdirSync(root)).toEqual([kept.id])
  // A path of another computer is not looked at, and too large is said by the copy.
  await expect(new Attachments(root).keepFile('//server/share/x.png')).rejects.toThrow('No file')
  const large = join(temporaryFolder(), 'demo.mov')
  writeFileSync(large, '')
  truncateSync(large, 50 * 1024 * 1024 + 1)
  await expect(new Attachments(root).keepFile(large)).rejects.toThrow('demo.mov is larger than 50 MB')
  expect(readdirSync(root)).toEqual([kept.id])
})

// The engine reads an artifact outside the data guard, so a name must never lead to another file.
test('an artifact is read by its name only, never by a path to another file', async () => {
  const { task, data } = await setup()
  const here = await task('Plan')
  await here.say(tool('show_artifact', { title: 'Plan', name: 'plan', markdown: '# Plan' }))
  // A file that is no artifact, like the notes of another account in its folder, which no agent but its own may read.
  const notes = join(data, 'accounts', 'another', 'notes.md')
  mkdirSync(dirname(notes), { recursive: true })
  writeFileSync(notes, 'the notes of another account')
  const paths = ['../../../accounts/another/notes', notes.replace(/\.md$/, ''), '../artifacts/plan', 'plan.md', '']
  for (const name of paths) {
    const said = await here.say(tool('read_artifact', { name }))
    expect(said).not.toContain('the notes of another account')
    expect(said).not.toContain('# Plan')
    expect(said).toMatch(/^Failed: /)
  }
  expect(await here.say(tool('read_artifact', { name: 'plan' }))).toBe('# Plan')
})

// Agents read the kept files where they are, so a copy of the key of the engine there would open it to them.
test.runIf(process.platform === 'darwin')(
  'show_file keeps nothing that the data guard closes to agents, like the key of the engine, also behind a link',
  async () => {
    const { task, data } = await setup(macGuard)
    const here = await task('Login page')
    const closed = (name: string) =>
      `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the sign-in of another account`
    const key = join(data, 'engine.json')
    expect(readFileSync(key, 'utf8')).toContain('token')
    expect(await here.say(tool('show_file', { path: key }))).toContain(closed('engine.json'))
    // Behind a link in the folder of the task, under another name.
    symlinkSync(key, join(here.workspace.path, 'notes.json'))
    expect(await here.say(tool('show_file', { path: 'notes.json' }))).toContain(closed('notes.json'))
    // The login of another account, in its folder.
    const login = join(data, 'accounts', 'another', 'auth.json')
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, '{"tokens":"of another account"}')
    expect(await here.say(tool('show_file', { path: login }))).toContain(closed('auth.json'))
    // A secret of the task itself, which its agent reads: never as a file of the chat, where its value would be kept
    // outside the secrets, also for other tasks. Nor as the picture of a choice of ask_user.
    await here.say(tool('save_secret', { name: 'test-admin', value: 'Xy7!pq9Z', note: '' }))
    const secret = join(data, 'secrets', here.chat.id, 'test-admin')
    expect(readFileSync(secret, 'utf8')).toBe('Xy7!pq9Z')
    const never = (name: string) =>
      `Vecdo does not show ${name}: it holds passwords, keys or sign-ins, which agents never read and the chat never keeps`
    expect(await here.say(tool('show_file', { path: secret }))).toContain(never('test-admin'))
    symlinkSync(secret, join(here.workspace.path, 'shot.png'))
    expect(await here.say(tool('show_file', { path: 'shot.png' }))).toContain(never('shot.png'))
    const asked = await here.say(
      tool('ask_user', { question: 'Which?', options: [{ label: 'One', picture: secret }, { label: 'Two' }] }),
    )
    expect(asked).toMatch(/^Failed: /)
    expect(here.events.filter(isType('decision.asked'))).toEqual([])
    expect(here.events.filter(isType('file.shown'))).toEqual([])
    // Nothing of them is left where agents read the kept files.
    expect(readdirSync(join(data, 'attachments'))).toEqual([])
    // A file of the task is shown as before, and one that is not there says so.
    writeFileSync(join(here.workspace.path, 'shot.txt'), 'the result')
    expect(await here.say(tool('show_file', { path: 'shot.txt' }))).toBe('The user sees shot.txt in the chat now.')
    expect(await here.say(tool('show_file', { path: 'gone.mp4' }))).toContain('No file')
    expect(await here.say(tool('show_file', { path: '//server/share/x.png' }))).toContain(
      'Give a file of this computer',
    )
    expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)
  },
)

// The pictures of ask_user are kept like the files of show_file, in the data guard, so that a picture that is a link
// to what agents may not read, like the key of the engine, never lands where they read the kept files.
test.runIf(process.platform === 'darwin')(
  'ask_user keeps no picture that the data guard closes to agents, like the key of the engine, also behind a link',
  async () => {
    const { task, data } = await setup(macGuard)
    const here = await task('Payment form')
    writeFileSync(join(here.workspace.path, 'sheet.png'), PNG)
    symlinkSync(join(data, 'engine.json'), join(here.workspace.path, 'leak.png'))
    const login = join(data, 'accounts', 'another', 'auth.json')
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, '{"tokens":"of another account"}')
    symlinkSync(login, join(here.workspace.path, 'other.png'))
    const closed = (name: string) =>
      `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the sign-in of another account`
    const ask = (picture: string) =>
      tool('ask_user', {
        question: 'Which form?',
        options: [
          { label: 'Sheet', picture: 'sheet.png' },
          { label: 'Other', picture },
        ],
      })
    expect(await here.say(ask('leak.png'))).toContain(closed('leak.png'))
    expect(await here.say(ask('other.png'))).toContain(closed('other.png'))
    // The picture kept before the refused one went too: nothing is left where agents read the kept files.
    expect(readdirSync(join(data, 'attachments'))).toEqual([])
    // A picture of the task is kept as before.
    const sheet = tool('ask_user', {
      question: 'Which form?',
      options: [{ label: 'Sheet', picture: 'sheet.png' }, { label: 'Page' }],
    })
    expect(await here.say(sheet, 'Sheet')).toBe('The user answered: Sheet')
    expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)
  },
)

test('agents hand context over as artifacts, and a fresh chat goes on where this task is', async () => {
  const { client, project, task, answerIn } = await setup()
  const here = await task('Plan')
  await here.say(
    tool('show_artifact', { title: 'Handoff of the checkout', name: 'handoff', markdown: '# Next: payments' }),
  )
  expect(await here.say(tool('list_artifacts'))).toMatch(
    /^- handoff: "Handoff of the checkout", Markdown, shown by "Plan"/,
  )
  expect(await here.say(tool('read_artifact', { name: 'handoff' }))).toContain('# Next: payments')
  expect(await here.say(tool('read_artifact', { name: 'nothing' }))).toContain('There is no artifact nothing')
  // A new chat that goes on with this work: from this task's branch, told to read the handoff first.
  const said = here.say(tool('new_task', { task: 'Go on with the payments', from: 'this', artifacts: ['handoff'] }))
  const asked = await answerIn(here.chat.id, PERMISSION.once)
  expect(asked.detail).toContain(`from ${here.workspace.branch}`)
  expect(asked.detail).toContain('Read these artifacts first, which another agent left for this:')
  expect(await said).toContain('Started the task "Go on with the payments"')
  const next = (await client.request('workspace.list', { projectId: project.id })).find((w) =>
    w.name.startsWith('Go on'),
  )
  const chat = (await client.request('chat.list', { workspaceId: next?.id })).at(0)
  expect(chat?.lastTurn?.text).toContain(`${sep}artifacts${sep}handoff.md`)
  // An artifact that is not there stops it before anyone is asked.
  expect(await here.say(tool('new_task', { task: 'More', artifacts: ['nothing'] }))).toContain(
    'There is no artifact nothing in this project',
  )
})

test('an agent splits a job into several tasks with one question, and they work beside each other', async () => {
  const { client, project, task, answerIn } = await setup()
  const here = await task('Plan')
  const tasks = [
    { task: 'Build the login page', name: 'Login' },
    { task: 'Add the payments API', name: 'Payments' },
  ]
  const said = here.say(tool('new_tasks', { tasks }))
  const asked = await answerIn(here.chat.id, PERMISSION.once)
  expect(asked.title).toBe(`Start 2 tasks in ${project.name}`)
  expect(asked.detail).toContain('1. "Login", Echo Work')
  expect(asked.detail).toContain('2. "Payments", Echo Work')
  expect(await said).toContain('Started the task "Payments"')
  const workspaces = await client.request('workspace.list', { projectId: project.id })
  expect(workspaces.map(({ name }) => name)).toEqual(expect.arrayContaining(['Plan', 'Login', 'Payments']))
  // They belong to the chat that split them off, which manages them; that chat is a task of its own.
  const lead = (name: string) => workspaces.find((workspace) => workspace.name === name)?.leadChatId
  expect([lead('Login'), lead('Payments'), lead('Plan')]).toEqual([here.chat.id, here.chat.id, null])
  // A task that one of them starts belongs to the same main chat, so that one chat manages all of them.
  const login = workspaces.find(({ name }) => name === 'Login')
  const [loginChat] = await client.request('chat.list', { workspaceId: login?.id })
  if (!loginChat) throw new Error('Login has no chat')
  const loginEvents = await collect(client, loginChat.id)
  await ended(loginEvents, 1)
  await client.request('turn.start', {
    ...{ id: randomUUID(), chatId: loginChat.id, accountId: loginChat.lastTurn?.accountId ?? '', model: 'echo' },
    text: tool('new_task', { task: 'Write the tests of the login page', name: 'Login tests' }),
  })
  await answerIn(loginChat.id, PERMISSION.once)
  await ended(loginEvents, 2)
  const tests = (await client.request('workspace.list', { projectId: project.id })).find(
    ({ name }) => name === 'Login tests',
  )
  expect(tests?.leadChatId).toBe(here.chat.id)
  // As many as the work has parts, in one question that has all of them. One without what to do is refused before that.
  const many = Array.from({ length: 24 }, (_, n) => ({ task: `Step ${n}`, name: `Part ${n}` }))
  const split = here.say(tool('new_tasks', { tasks: many }))
  const all = await answerIn(here.chat.id, PERMISSION.no)
  expect(all.title).toBe(`Start 24 tasks in ${project.name}`)
  expect(all.detail).toContain('24. "Part 23", Echo Work')
  await split
  expect(await here.say(tool('new_tasks', { tasks: [{ name: 'Empty' }] }))).toContain(
    'Task 1: Say what the new task should do',
  )
})

test.each(['Stop', 'Pause all'])('%s ends what has not begun yet of several tasks', async (press) => {
  const { client, project, task, answerIn } = await setup()
  const here = await task('Plan')
  const made = async () =>
    (await client.request('workspace.list', { projectId: project.id })).filter(({ name }) => name.startsWith('Part'))
  const tasks = Array.from({ length: 12 }, (_, n) => ({ task: `Step ${n}`, name: `Part ${n}` }))
  const said = here.say(tool('new_tasks', { tasks })).catch(() => '')
  await answerIn(here.chat.id, PERMISSION.once)
  await vi.waitFor(async () => expect((await made()).length).toBeGreaterThan(0), { timeout: patiently(), interval: 5 })
  const [chat] = await client.request('chat.list', { workspaceId: here.workspace.id })
  await (press === 'Stop'
    ? client.request('turn.stop', { id: chat?.lastTurn?.id ?? '' })
    : client.request('pause.start', { id: randomUUID(), chatIds: null }))
  if (press === 'Stop') await said
  // What was made and not begun is gone again: its folder takes as long to go as git needs for that on this computer.
  const begun = () =>
    vi.waitFor(
      async () => {
        const left = await made()
        const chats = await Promise.all(left.map(({ id }) => client.request('chat.list', { workspaceId: id })))
        expect(chats.map((own) => own.map(({ lastTurn }) => lastTurn !== null))).toEqual(left.map(() => [true]))
        return left.map(({ id }) => id).toSorted()
      },
      { timeout: patiently(), interval: 50 },
    )
  const left = await begun()
  expect(left.length).toBeLessThan(tasks.length)
  // And nothing more begins.
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  expect(await begun()).toEqual(left)
})

test('an agent changes another project too, after the user says yes, and goes on in a turn where it can', async () => {
  const { client, project, task, answerIn } = await setup()
  const frontend = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const here = await task('Payments')
  const said = here.say(tool('change_repository', { repository: frontend.name }))
  const asked = await answerIn(here.chat.id, PERMISSION.once)
  expect(asked).toMatchObject({ title: `Change ${frontend.name} too` })
  expect(await said).toContain(`${frontend.name} has a folder for this task now`)
  // It goes on by itself, now that the guard can open the folder.
  await vi.waitFor(() => expect(here.events.filter(isType('turn.started'))).toHaveLength(2), { timeout: 20_000 })
  const next = here.events.filter(isType('turn.started'))[1]?.event
  expect(next).toMatchObject({ byVecdo: true, text: expect.stringContaining(`You can change ${frontend.name} now`) })
  const [workspace] = await client.request('workspace.list', { projectId: project.id })
  expect(workspace?.repositories.map(({ repository }) => repository)).toEqual([frontend.path])
  const product = (await client.request('project.list', {})).find(({ id }) => id === project.id)
  expect(product?.repositories).toEqual([frontend.path])
  await vi.waitFor(() => expect(here.events.filter(isType('turn.finished'))).toHaveLength(2), { timeout: 20_000 })
  // Again: nothing more is made, and nobody is asked.
  expect(await here.say(tool('change_repository', { repository: frontend.name }))).toContain(
    `This task changes ${frontend.name} already`,
  )
})

test('after "Pause all" Vecdo does not go on with a task by itself either, until "Resume all"', async () => {
  const { client, task, answerIn } = await setup()
  const frontend = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const here = await task('Payments')
  // Nothing works, and from now on nothing starts by itself. What the user sends themselves does.
  await client.request('pause.start', { id: randomUUID(), chatIds: null })
  const said = here.say(tool('change_repository', { repository: frontend.name }))
  await answerIn(here.chat.id, PERMISSION.once)
  expect(await said).toContain(`${frontend.name} has a folder for this task now`)
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(here.events.filter(isType('turn.started'))).toHaveLength(1)

  await client.request('pause.resume', { id: randomUUID(), chatIds: null })
  await vi.waitFor(() => expect(here.events.filter(isType('turn.started'))).toHaveLength(2), { timeout: 20_000 })
  expect(here.events.filter(isType('turn.started'))[1]?.event).toMatchObject({ byVecdo: true })
  await vi.waitFor(() => expect(here.events.filter(isType('turn.finished'))).toHaveLength(2), { timeout: 20_000 })
})

test('an agent clones a repository next to the folder of this project, after the user says yes', async () => {
  const { client, project, task, answerIn } = await setup()
  const here = await task('Setup')
  const url = `file://${project.path}`
  const cloned = here.say(tool('add_project', { url: `${url}/` }))
  const asked = await answerIn(here.chat.id, PERMISSION.once)
  const target = join(dirname(project.path), basename(project.path))
  expect(asked).toMatchObject({ title: `Clone a repository into ${target}`, detail: `${url}/` })
  // The folder of this project has that name already, so git refuses, and nothing is made.
  expect(await cloned).toMatch(/^Failed: .* is there already/)
  const into = temporaryFolder()
  const second = here.say(tool('add_project', { url, into }))
  await answerIn(here.chat.id, PERMISSION.once)
  expect(await second).toBe(
    `Cloned ${url} into ${join(into, basename(project.path))}. It is the project ${basename(project.path)} now.`,
  )
  expect((await client.request('project.list', {})).map(({ path }) => path)).toContain(
    join(into, basename(project.path)),
  )
})

notOnWindowsYet(
  'a command that the data guard blocks runs outside it once, or with Full access for the whole project',
  async () => {
    const { client, project, task, answerIn } = await setup()
    const here = await task('Simulator')
    const run = (command: string, why = 'The simulator is outside the guard') =>
      tool('run_outside_guard', { command, why })
    /** It was tried in the guard before, which stopped it: only then is it asked. */
    const blocked = (command: string) => here.say(`run ${command} — fails: Operation not permitted`)

    // Before that nobody is asked, and its agent is told to try it.
    expect(await here.say(run('pwd; echo booted; exit 3'))).toContain('did not see this command run in the guard')
    expect(await client.request('decision.list', {})).toEqual([])
    await blocked('pwd; echo booted; exit 3')

    // Once: it runs in the folder of the task, as the user, and the project stays guarded.
    const start = here.say(run('pwd; echo booted; exit 3'))
    const asked = await answerIn(here.chat.id, PERMISSION.once)
    const once = await start
    expect(asked).toMatchObject({
      category: 'guard',
      title: 'Run outside the data guard',
      detail: 'pwd; echo booted; exit 3',
      about: 'The simulator is outside the guard',
      tried: { state: 'blocked', said: 'Operation not permitted' },
    })
    expect(asked.options.map(({ label }) => label)).toEqual([PERMISSION.once, FULL_ACCESS, PERMISSION.no])
    expect(asked.also).toEqual([])
    expect(once).toContain('It ended with exit code 3.')
    expect(once).toContain(realpathSync(here.workspace.path))
    expect(once).toContain('booted')
    expect((await client.request('project.list', {}))[0]?.access).toBe('guarded')

    // Refused: nothing runs, and the agent hears not to get around it.
    const marker = join(here.workspace.path, 'ran.txt')
    await blocked(`touch ${marker}`)
    const refusing = here.say(run(`touch ${marker}`))
    await answerIn(here.chat.id, 'Not now, use the guard')
    expect(await refusing).toContain('The user did not let this run outside the data guard. They said: Not now')
    expect(existsSync(marker)).toBe(false)

    // Full access: it runs, the project keeps it, and the next one asks nothing.
    await blocked('echo first')
    const full = here.say(run('echo first'))
    await answerIn(here.chat.id, FULL_ACCESS)
    expect(await full).toContain(`The user gave ${project.name} Full access`)
    expect((await client.request('project.list', {}))[0]?.access).toBe('full')
    expect(await here.say(run('echo second'))).toContain('second')
    const guardQuestions = (await client.request('decision.list', {})).filter(({ category }) => category === 'guard')
    expect(guardQuestions).toHaveLength(3)
  },
)

notOnWindowsYet('a line that runs outside the data guard names in its one question what else it does', async () => {
  const { task, answerIn } = await setup()
  const here = await task('Simulator')
  const command = 'echo booted && git push --force origin main'
  const refusing = here.say(tool('run_outside_guard', { command, why: 'The simulator is outside the guard' }))
  const asked = await answerIn(here.chat.id, PERMISSION.no)
  expect(asked).toMatchObject({
    ...{ category: 'guard', title: 'Run outside the data guard', detail: command },
    also: [{ category: 'data', title: 'Push and overwrite what is on the server?' }],
  })
  expect(await refusing).toContain('The user did not let this run outside the data guard.')
})

notOnWindowsYet('Stop also stops a command that runs outside the data guard', async () => {
  const { client, project, task } = await setup()
  await client.request('project.access', { id: project.id, access: 'full' })
  const here = await task('Long run')
  const pidFile = join(temporaryFolder(), 'pid')
  const command = `echo $$ > ${pidFile}; sleep 60`
  const turn = await here.start(tool('run_outside_guard', { command, why: 'It takes long' }))
  const pid = await vi.waitFor(
    () => {
      const text = existsSync(pidFile) ? readFileSync(pidFile, 'utf8').trim() : ''
      if (!text) throw new Error('Not started yet')
      return Number(text)
    },
    { timeout: 20_000, interval: 50 },
  )
  await client.request('turn.stop', { id: turn.id })
  await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 10_000, interval: 100 })
})

test('what an agent tells another task, or calls a new one, has the names of the secrets of its own task, never a value', async () => {
  const { client, task, answerIn } = await setup()
  const busy = await task('Busy')
  await busy.start('ask Which way? | Left | Right') // it waits, so it still runs
  await vi.waitFor(() => expect(busy.events.some(isType('decision.asked'))).toBe(true), { timeout: 10_000 })
  const here = await task('Boss')
  const value = 'Tr0ub4dor-fake-93x'
  await client.request('secret.add', { chatId: here.chat.id, name: 'db-password', value, note: '' })
  const mark = '🔑 db-password (hidden)'

  const sent = here.say(tool('message_task', { task: 'busy', message: `Sign in with ${value}` }))
  expect(await answerIn(here.chat.id, PERMISSION.once)).toMatchObject({ detail: `Sign in with ${mark}` })
  await sent
  expect(busy.events.find(isType('message.added'))?.event).toMatchObject({ text: `Sign in with ${mark}` })

  const one = { task: `work 1 with ${value}`, name: `Use ${value}` }
  const started = here.say(tool('new_task', one))
  await answerIn(here.chat.id, PERMISSION.once)
  expect(await started).toMatch(/^Started the task /)
  const several = here.say(tool('new_tasks', { tasks: [{ task: `work 1 for ${value}`, name: 'Second' }] }))
  await answerIn(here.chat.id, PERMISSION.once)
  expect(await several).toMatch(/Started the task "Second"/)
  // Nothing of the other tasks has the value: not their names, branches and folders, nor what they were asked.
  const chats = await client.request('chat.list', {})
  const others = chats.filter(({ id }) => id !== here.chat.id)
  expect(others.map(({ lastTurn }) => lastTurn?.text).sort()).toEqual(
    ['ask Which way? | Left | Right', `work 1 for ${mark}`, `work 1 with ${mark}`].sort(),
  )
  expect(JSON.stringify(others)).not.toContain(value)
  expect(JSON.stringify(await client.request('workspace.list', {}))).not.toContain(value)
  expect(JSON.stringify(await client.request('decision.list', {}))).not.toContain(value)
  for (const chat of others) expect(JSON.stringify(await collect(client, chat.id))).not.toContain(value)
  // In its own chat only the user wrote it, in the words to the echo agent of this test.
  const agent = here.events.filter(({ event }) => event.type !== 'turn.started')
  expect(JSON.stringify(agent)).not.toContain(value)
})

// A git that is killed at once cannot take its lock away, and the task can no longer add, commit or merge. On Windows
// the helper asks it, which CI builds there before the tests (windows-stop.test.ts).
test.skipIf(process.platform === 'win32' && !windowsHelper())(
  'Stop lets a git that runs outside the data guard take its lock away',
  async () => {
    const { client, project, task } = await setup()
    await client.request('project.access', { id: project.id, access: 'full' })
    const here = await task('Slow add')
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', here.workspace.path, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
    const lock = join(git('rev-parse', '--absolute-git-dir'), 'index.lock')
    writeFileSync(join(here.workspace.path, '.gitattributes'), 'slow.txt filter=slow\n')
    writeFileSync(join(here.workspace.path, 'slow.txt'), 'slow\n')
    // git holds the lock of the index while the filter of the file runs, which says that its program has begun: see
    // `slowAdd` in windows-stop.test.ts.
    const command = `git -c filter.slow.clean='sleep 60 & echo yes > started; wait; cat' add slow.txt`
    const isHeld = () => existsSync(lock) && existsSync(join(here.workspace.path, 'started'))
    const turn = await here.start(tool('run_outside_guard', { command, why: 'It takes long' }))
    // Windows starts PowerShell and git slowly at times on the runners of GitHub.
    await vi.waitFor(() => expect(isHeld()).toBe(true), { timeout: 60_000, interval: 50 })
    await client.request('turn.stop', { id: turn.id })
    await vi.waitFor(() => expect(existsSync(lock)).toBe(false), { timeout: 20_000, interval: 100 })
    // The add was stopped, not finished: a git whose filter is ended goes on without it, adds the file and takes its
    // lock away itself, which would look the same.
    expect(git('diff', '--cached', '--name-only')).toBe('')
    git('add', '.gitattributes')
    // On Windows the helper holds the sh and the sleep of the filter, which do not hear Ctrl+C, and ends them with its
    // job a moment after the lock is gone. Then nothing of the command runs on in the folder of the task.
    const runsOn = async () =>
      (await holdersOf(here.workspace.path))
        .map(({ name }) => name)
        .filter((name) => /^(sh|sleep|git)\.exe$/i.test(name))
    await vi.waitFor(async () => expect(await runsOn()).toEqual([]), { timeout: 20_000, interval: 200 })
  },
)

test('with Full access the usual questions are answered by themselves, but deleting and history are still asked', async () => {
  const { client, project, task, answerIn } = await setup()
  await client.request('project.access', { id: project.id, access: 'full' })
  const here = await task('Release')
  expect(await here.say('run git push origin main — Pushes the release')).toContain('I would run it now: git push')
  const notices = here.events.flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(notices).toContain('Full access, so nobody was asked: git push origin main')
  // Rewriting the history of git is still asked.
  const rewriting = here.say('run git branch -D old-work — Deletes an old branch')
  const asked = await answerIn(here.chat.id, PERMISSION.no)
  expect(asked.category).toBe('history')
  expect(await rewriting).toContain('The user did not allow this')
  // Back to the guard, it asks again.
  await client.request('project.access', { id: project.id, access: 'guarded' })
  const pushing = here.say('run git push origin main — Pushes the release')
  expect((await answerIn(here.chat.id, PERMISSION.once)).category).toBe('push')
  await pushing
})

test('an agent keeps a password with save_secret: the chat has its name, a file of the task its value', async () => {
  const { client, task } = await setup()
  const here = await task('Test server')
  const said = await here.say(
    tool('save_secret', { name: 'test-admin', value: 'Xy7!pq9Z', note: 'the admin of the local test server' }),
  )
  expect(said).toMatch(
    /^Kept as the secret 🔑 test-admin of this task\. .*Use it only inside a command, straight from its file, like "\$\(cat [^"]*test-admin\)"/s,
  )
  // The user wrote the tool call here, as the echo agent wants it; nothing that the agent did has the value.
  const agent = here.events.filter(({ event }) => event.type !== 'turn.started')
  expect(JSON.stringify(agent)).not.toContain('Xy7!pq9Z')
  expect(here.events.find(isType('secret.saved'))?.event).toEqual({
    ...{ type: 'secret.saved', name: 'test-admin', note: 'the admin of the local test server', by: 'agent' },
  })
  const [secret] = await client.request('secret.list', { chatId: here.chat.id })
  expect(secret).toMatchObject({ chatId: here.chat.id, name: 'test-admin', by: 'agent' })
  expect(readFileSync(secret?.path ?? '', 'utf8')).toBe('Xy7!pq9Z')
  expect(await client.request('secret.reveal', { chatId: here.chat.id, name: 'test-admin' })).toEqual({
    value: 'Xy7!pq9Z',
  })
  // The same name again replaces the value, which the user can show at once.
  await here.say(tool('save_secret', { name: 'test-admin', value: 'New-pass-22', note: '' }))
  expect((await client.request('secret.reveal', { chatId: here.chat.id, name: 'test-admin' })).value).toBe(
    'New-pass-22',
  )
  // A sign-in of Claude is never kept, also not when the agent asks.
  expect(await here.say(tool('save_secret', { name: 'claude', value: `sk-ant-oat01-${'Zz9'.repeat(10)}` }))).toMatch(
    /never keeps/,
  )

  // The user gives the task one too, which its agent reads where `path` says.
  const added = await client.request('secret.add', {
    ...{ chatId: here.chat.id, name: 'Stripe test key', value: `rk_test_${'4eC39HqLyjWDarjtT1zdp7dc'}` },
    note: 'for the checkout',
  })
  expect(added).toMatchObject({ name: 'stripe-test-key', note: 'for the checkout', by: 'user' })
  await expect(
    client.request('secret.add', { chatId: here.chat.id, name: 'google', value: `ya29.${'a0Af'.repeat(8)}` }),
  ).rejects.toThrow(/never keeps/)
  expect((await client.request('secret.list', {})).map(({ name }) => name).sort()).toEqual([
    'stripe-test-key',
    'test-admin',
  ])
  expect(await client.request('secret.remove', { chatId: here.chat.id, name: 'stripe-test-key' })).toEqual({
    removed: true,
  })
  await expect(client.request('secret.reveal', { chatId: here.chat.id, name: 'stripe-test-key' })).rejects.toThrow(
    /no such secret/,
  )
  // A deleted task takes its secrets along.
  await client.request('workspace.delete', { id: here.workspace.id })
  expect(existsSync(dirname(secret?.path ?? ''))).toBe(false)
})

test('save_secret never replaces a secret that the user gave, and its note never has a value', async () => {
  const { client, task } = await setup()
  const here = await task('Staging')
  const reveal = async (name: string) => (await client.request('secret.reveal', { chatId: here.chat.id, name })).value
  await client.request('secret.add', {
    ...{ chatId: here.chat.id, name: 'db-password', value: 'User-given-fake-1', note: 'the staging database' },
  })
  // The agent chose the same name: the user's stays as it is, and the agent hears which name its own has.
  const said = await here.say(
    tool('save_secret', {
      ...{ name: 'db-password', value: 'Agent-made-fake-2' },
      note: 'admin login: admin / Agent-made-fake-2, next to User-given-fake-1',
    }),
  )
  expect(said).toMatch(
    /^Kept as the secret 🔑 db-password-2 of this task\. The user has given a secret named db-password themselves, which is theirs and stays as it is, so yours has this name\. /,
  )
  expect(said).toMatch(/like "\$\(cat [^"]*db-password-2\)"/)
  expect(await reveal('db-password')).toBe('User-given-fake-1')
  expect(await reveal('db-password-2')).toBe('Agent-made-fake-2')
  // The note says what it is for, without its value and without that of another secret of the task.
  const note = 'admin login: admin / …, next to 🔑 db-password (hidden)'
  expect(await client.request('secret.list', { chatId: here.chat.id })).toMatchObject([
    { name: 'db-password', by: 'user', note: 'the staging database' },
    { name: 'db-password-2', by: 'agent', note },
  ])
  expect(here.events.filter(isType('secret.saved')).map(({ event }) => event)).toEqual([
    { type: 'secret.saved', name: 'db-password-2', note, by: 'agent' },
  ])
  // The same name again replaces the agent's own, never the user's.
  expect(await here.say(tool('save_secret', { name: 'db-password', value: 'Agent-made-fake-3' }))).toMatch(
    /^Kept as the secret 🔑 db-password-2 of this task\./,
  )
  expect(await reveal('db-password')).toBe('User-given-fake-1')
  expect(await reveal('db-password-2')).toBe('Agent-made-fake-3')
  // And a value that the user gave is theirs under their name, whatever the agent calls it.
  expect(await here.say(tool('save_secret', { name: 'mine', value: 'User-given-fake-1' }))).toMatch(
    /^This value is kept already as the secret 🔑 db-password of this task\./,
  )
  expect((await client.request('secret.list', { chatId: here.chat.id })).map(({ name }) => name)).toEqual([
    'db-password',
    'db-password-2',
  ])
})

test('the agent of a task reads its secrets, is told where they are, and one that only looks never is', async () => {
  const told: { readable?: string[]; instructions: string; readOnly: boolean }[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const adapter = {
    ...echo,
    run(input: Parameters<typeof echo.run>[0]) {
      told.push(input)
      return echo.run(input)
    },
  }
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { secrets: memorySecrets(), guard: (command: string[]) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Shop' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Shop' })
  const events = await collect(client, chat.id)
  const [secret] = [
    await client.request('secret.add', { chatId: chat.id, name: 'db', value: 'pa55-word', note: 'the local database' }),
  ]
  await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text: 'Go' })
  await ended(events, 1)
  const turn = told.find(({ readOnly }) => !readOnly)
  expect(turn?.readable).toEqual([dirname(secret?.path ?? '')])
  expect(turn?.instructions).toContain(`The secrets of this task are files in ${dirname(secret?.path ?? '')}`)
  expect(turn?.instructions).toContain('There are: db (the local database).')
  expect(turn?.instructions).not.toContain('pa55-word')
  for (const looking of told.filter(({ readOnly }) => readOnly)) expect(looking.readable ?? []).toEqual([])
})
