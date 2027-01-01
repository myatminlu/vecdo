import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Decision, PERMISSION, secretMark, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { inShell } from '../src/instructions.ts'
import { concernsOf } from '../src/policy.ts'
import { beforePath, withOwnSecrets } from '../src/secret-paths.ts'
import { Store } from '../src/store.ts'
import { TaskSecrets } from '../src/task-secrets.ts'
import { addAccount, collect, connect, ended, memorySecrets, newChat, temporaryFolder, textOf } from './helpers.ts'
import { setup as botSetup, tool } from './vecdo-bot-setup.ts'

// Who reaches the value of a secret of a task, and who does not: the agent of the task inside a command, and nobody else,
// also with Full access, where no guard is; and what others read of the chat of the task, which has names. Only made-up
// values here.

/** A password that no shape of a key and no word like "password" in front gives away. */
const PASSWORD = 'Tr0ub4dor-fake-93x'
/** Not in a temporary folder, whose files are the task's own. */
const base = fileURLToPath(new URL('../node_modules', import.meta.url))

/** A folder of data outside the temporary folders. */
function dataFolder(): string {
  const folder = realpathSync(mkdtempSync(join(base, '.secrets-reach-')))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  return join(folder, 'vecdo')
}

/** Every file of a folder with all in it, as one text, to look for a value in it. */
const allOf = (folder: string): string =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name)).toString('latin1'))
    .join('\n')

/** An engine with the echo agent and the stand-in for Claude Code, and tasks of one project. */
async function setup(data = join(temporaryFolder(), 'data')) {
  const echo = echoAdapter({ delayMs: 0 })
  const claude = new ClaudeAdapter({
    guard: (command) => command,
    ...{ historyDir: join(data, 'history'), linkDir: join(data, 'links'), checkDir: join(data, 'cli') },
    ...{ tmpDir: join(data, 'claude-tmp') },
    command: [process.execPath, fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))],
  })
  const engine = await startEngine(
    data,
    { echo, claude, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false, learnPreferences: true })
  const accountId = await addAccount(client, 'echo', 'Echo')
  const { project } = await newChat(client)
  const task = async (name: string, account = accountId) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
    const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, chat.id)
    let turns = 0
    /** Says something, answers what the task asks with `answer`, and gives what it said and what it asked. */
    const say = async (text: string, answer?: string) => {
      const from = events.length
      const all = { id: randomUUID(), chatId: chat.id, accountId: account, model: 'any', text }
      await client.request('turn.start', all)
      let asked: Decision | null = null
      if (answer) {
        asked = await vi.waitFor(
          async () => {
            const [waiting] = await client.request('decision.list', { status: 'waiting' })
            if (!waiting) throw new Error('Nothing asked yet')
            return waiting
          },
          { timeout: 20_000, interval: 20 },
        )
        await client.request('decision.answer', { id: asked.id, answer })
      }
      await ended(events, ++turns)
      return { said: textOf(events.slice(from)), asked, stored: events.slice(from).map(({ event }) => event) }
    }
    return { workspace, chat, events, say }
  }
  return { client, project, task, data }
}

test('using a secret of its own task inside a command is no question, and one of another task always is', () => {
  const secrets = new TaskSecrets(join(dataFolder(), 'secrets'))
  const [mine, theirs] = [randomUUID(), randomUUID()]
  for (const chat of [mine, theirs]) secrets.keep(chat, { name: 'db', value: PASSWORD, note: '', by: 'user' })
  const other = secrets.pathOf(theirs, 'db')
  // As an agent writes them in a shell, also on Windows.
  const own = inShell(secrets.pathOf(mine, 'db'))
  const folder = secrets.folderOf(mine)
  const workspace = temporaryFolder()
  const asks = (command: string, of: string | null = folder) =>
    withOwnSecrets(of, () => concernsOf(command, workspace)).some(({ category }) => category === 'secret')
  const linkFile = join(workspace, 'link')
  symlinkSync(other, linkFile)

  for (const command of [
    `mysql -uroot -p"$(cat ${own})" shop`,
    `cat ${own}`,
    `curl -H "Authorization: Bearer $(cat '${own}')" http://localhost:3000`,
    `cd ${inShell(folder)} && psql "$(cat db)"`,
  ])
    expect([command, asks(command)]).toEqual([command, false])
  const [stolen, link] = [inShell(other), inShell(linkFile)]
  for (const command of [
    `cat ${stolen}`,
    `mysql -uroot -p"$(cat ${stolen})" shop`,
    // Out of its own folder again, through a link, and all of them at once, also in one word.
    `cat ${inShell(folder)}/../${theirs}/db`,
    `cd ${inShell(folder)} && cat ../${theirs}/db`,
    `cat ${link}`,
    `cat ${own} ${stolen}`,
    `curl -H "X-Keys: $(cat ${own}) $(cat ${stolen})" http://localhost:3000`,
    `cp ${stolen} .`,
  ])
    expect([command, asks(command)]).toEqual([command, true])
  // A task without secrets, like a run that only reports, whose folder is not there.
  expect(asks(`cat ${own}`, null)).toBe(true)
  expect(asks(`cat ${stolen}`, secrets.folderOf(randomUUID()))).toBe(true)
  expect(asks('ls', secrets.folderOf(randomUUID()))).toBe(false)
  // A link in the place of its folder, which only something outside the guard could put there, opens nothing.
  const linked = randomUUID()
  symlinkSync(secrets.folderOf(theirs), secrets.folderOf(linked))
  expect(asks(`cat ${inShell(secrets.pathOf(linked, 'db'))}`, secrets.folderOf(linked))).toBe(true)
  // What was judged for one task counts for no other.
  expect(asks(`cat ${own}`)).toBe(false)
  expect(asks(`cat ${own}`, secrets.folderOf(theirs))).toBe(true)
  expect(asks(`cat ${own}`)).toBe(false)
})

test('a path of a secret is told as a shell reads it, and found again in a word with its drive', () => {
  const windows = 'C:\\Users\\me\\vecdo\\secrets\\x\\db'
  expect(inShell(windows, true)).toBe('C:/Users/me/vecdo/secrets/x/db')
  expect(inShell('C:\\Users\\Jane Doe\\vecdo\\<name>', true)).toBe("'C:/Users/Jane Doe/vecdo/<name>'")
  expect(inShell('/home/me/vecdo/secrets/x/<name>', false)).toBe('/home/me/vecdo/secrets/x/<name>')
  expect(inShell("/home/it's me/x", false)).toBe("'/home/it'\\''s me/x'")
  for (const [word, before] of [
    ["Bearer $(cat 'C:\\Users\\me\\x')", "Bearer $(cat '"],
    ['Bearer $(cat C:/Users/me/x)', 'Bearer $(cat '],
    // The end of a variable or of a word is no drive.
    ['$X:/etc/shadow', '$X:'],
    [`\${X}:/etc/shadow`, `\${X}:`],
    ['db:/etc/shadow', 'db:'],
    ['$HOME/.ssh/id_ed25519', '$HOME'],
  ] as const)
    expect([word, beforePath(word, true)]).toEqual([word, before])
  expect(beforePath('$(cat C:/Users/me/x)', false)).toBe('$(cat C:')
})

test('with Full access, where no guard is, a secret of another task is asked too, and no tool that reads files gives one', async () => {
  const { client, project, task, data } = await setup(dataFolder())
  const claude = await addAccount(client, 'claude', 'Saya', temporaryFolder())
  const [mine, theirs] = [await task('Mine', claude), await task('Theirs')]
  await client.request('project.access', { id: project.id, access: 'full' })
  const give = async (chatId: string, name: string) =>
    (await client.request('secret.add', { chatId, name, value: `${PASSWORD}-${name}` })).path
  const [own, other] = [await give(mine.chat.id, 'own'), await give(theirs.chat.id, 'other')]
  expect(own.startsWith(join(data, 'secrets', mine.chat.id))).toBe(true)

  // Inside a command its own goes without a question, and one of the other task is asked, as what it is.
  const used = await mine.say(`run node sign.mjs "$(cat ${inShell(own)})"`)
  expect(used.said).toBe('it ran')
  expect(used.stored.some(({ type }) => type === 'decision.asked')).toBe(false)
  const stolen = await mine.say(`run node sign.mjs "$(cat ${inShell(other)})"`, PERMISSION.no)
  expect(stolen.asked).toMatchObject({ category: 'secret', title: 'Read a password or key?' })
  expect(stolen.said).toContain('The user did not allow this.')

  // A tool that reads files would put the value into the conversation, also its own.
  const read = (path: string) => `mcptool Read ${path}`
  expect((await mine.say(read(own))).said).toBe(
    'A secret of this task stays out of the conversation. Use it only inside a command, straight from its file, and never print its value.',
  )
  expect((await mine.say(read(other))).said).toMatch(/^Vecdo keeps files with passwords, keys and tokens from agents\./)
  // Nor is one shown in the chat, where the app would keep a copy.
  const echoes = await task('Shows')
  for (const path of [own, other]) {
    const { said, stored } = await echoes.say(tool('show_file', { path }))
    expect(said).toContain('it holds passwords, keys or sign-ins, which agents never read and the chat never keeps')
    expect(stored.some(({ type }) => type === 'file.shown')).toBe(false)
  }
})

test('what others read of a task has the name of a secret, also where the user typed the value before it was kept', async () => {
  const { client, project, task, data } = await setup()
  const mine = await task('Shop login')
  const other = await task('Another')
  // The most common way: the user types it as it is, and the task keeps it afterwards.
  await mine.say(`Sign in to the shop with ${PASSWORD} and look at the cart`)
  await client.request('secret.add', { chatId: mine.chat.id, name: 'shop-login', value: PASSWORD })
  const mark = secretMark('shop-login')

  // The words of the user stay as they are in their own chat, and only there.
  expect(JSON.stringify(mine.events)).toContain(PASSWORD)
  for (const files of [
    await client.request('context.read', { workspaceId: mine.workspace.id }),
    await client.request('context.read', { projectId: project.id }),
  ]) {
    expect(files.length).toBeGreaterThan(0)
    expect(JSON.stringify(files)).not.toContain(PASSWORD)
  }
  const brief = (await client.request('context.read', { workspaceId: mine.workspace.id })).find(
    ({ name }) => name === 'brief.md',
  )
  expect(brief?.text).toContain(`Sign in to the shop with ${mark} and look at the cart`)

  // The agent of another task, which reads and searches it.
  const read = (await other.say(tool('read_task', { task: 'Shop login' }))).said
  expect(read).toContain(mark)
  const found = (await other.say(tool('search_history', { query: 'look at the cart' }))).said
  expect(found).toContain(mark)
  const list = (await other.say(tool('list_tasks'))).said
  for (const text of [read, found, list]) expect(text).not.toContain(PASSWORD)

  // What its agent makes with the value: a page, a look at something later, and something to remember.
  const shown = await mine.say(
    tool('show_artifact', { title: `Login ${PASSWORD}`, name: 'login', markdown: `# Login\n\nIt is ${PASSWORD}.` }),
  )
  const when = new Date(Date.now() + 6 * 24 * 60 * 60_000).toISOString().slice(0, 10)
  const later = await mine.say(
    tool('follow_up', { when, title: `Try ${PASSWORD}`, task: `Sign in with ${PASSWORD} again` }),
  )
  await mine.say(tool('remember_preference', { text: `Always use ${PASSWORD}`, quote: `with ${PASSWORD}` }))
  for (const { stored } of [shown, later]) {
    const made = stored.filter(({ type }) => type === 'artifact' || type === 'followup' || type === 'delivered')
    expect(made.length).toBeGreaterThan(0)
    expect(JSON.stringify(made)).not.toContain(PASSWORD)
    expect(JSON.stringify(made)).toContain(mark)
  }
  expect(JSON.stringify(await client.request('followup.list', {}))).not.toContain(PASSWORD)
  expect(JSON.stringify(await client.request('preference.list', {}))).not.toContain(PASSWORD)
  const page = (await other.say(tool('read_artifact', { task: 'Shop login', name: 'login' }))).said
  expect(page).toContain(`It is ${mark}.`)
  expect(page).not.toContain(PASSWORD)
  const pages = join(data, 'context')
  mkdirSync(pages, { recursive: true })
  expect(allOf(pages)).not.toContain(PASSWORD)
})

test('Vecdo Bot gets no secret, keeps none, reads names of its tasks and writes no key to one', async () => {
  const { tell, plan, project, has, woken, botInputs, client, chat, log, data, inputs } = await botSetup()
  const token = ['ghp', 'Fake1'.padEnd(36, 'xY7')].join('_')
  plan.tasks.set('Sign', async function* () {
    yield { type: 'text.delta', text: `I signed in with ${PASSWORD} and it works.` }
    yield { type: 'turn.finished' }
  })
  await tell('Go', tool('new_task', { project: project.name, name: 'Login', task: 'Sign in to the shop' }))
  const task = await has('Login', 'finished')
  await woken(1)
  // Its agent wrote it before the task had it as a secret, so the chat has it, and only the chat.
  await client().request('secret.add', { chatId: task.id, name: 'shop-login', value: PASSWORD })
  await client().request('turn.start', {
    ...{
      id: randomUUID(),
      chatId: task.id,
      accountId: task.lastTurn.accountId,
      model: 'sonnet',
      text: 'Sign in again',
    },
  })
  await woken(2)
  const read = await tell('Read', tool('read_task', { task: 'Login' }))
  expect(read).toContain(secretMark('shop-login'))
  const listed = await tell('List', tool('list_tasks'))
  const found = await tell('Find', tool('search_history', { query: 'signed in with' }))
  for (const text of [read, listed, found]) expect(text).not.toContain(PASSWORD)
  const later = botInputs().slice(2)
  expect(later.length).toBeGreaterThan(0)
  for (const input of later) expect(JSON.stringify([input.text, input.instructions])).not.toContain(PASSWORD)
  // It is given no folder of secrets, and its task is given its own alone.
  for (const { readable } of botInputs()) expect(readable ?? []).toEqual([])
  expect(inputs.findLast(({ onlyHub }) => !onlyHub)?.readable).toEqual([join(data, 'secrets', task.id)])
  expect(await tell('Keep', tool('save_secret', { name: 'x', value: PASSWORD, note: '' }))).not.toContain('Saved')

  // Nor does the user give it one, and a key that it writes is only hidden.
  await expect(client().request('secret.add', { chatId: chat.id, name: 'x', value: PASSWORD })).rejects.toThrow(
    'Vecdo Bot gets no secrets',
  )
  await tell('Say', async function* () {
    yield { type: 'text.delta', text: `The key is ${token} here.` }
    yield { type: 'turn.finished' }
  })
  expect(textOf(chat.events)).toContain('The key is [hidden] here.')
  expect(await client().request('secret.list', { chatId: chat.id })).toEqual([])
  expect(statSync(join(data, 'secrets', chat.id), { throwIfNoEntry: false })).toBeUndefined()

  // It writes none to a task: neither to a new one nor to one that it leads.
  const wrote = await tell(
    'Send',
    tool('new_task', { project: project.name, name: 'Two', task: `Use ${token}` }),
    tool('message_task', { task: 'Login', message: `password: ${PASSWORD}` }),
  )
  expect(wrote).toContain('This has what looks like a password, a key or a token')
  expect(await tell('Send', tool('message_task', { task: 'Login', message: `password: ${PASSWORD}` }))).toContain(
    'This has what looks like a password, a key or a token',
  )
  expect((await client().request('chat.list', {})).map(({ title }) => title)).not.toContain('Two')
  const said = JSON.stringify([await log(), await client().request('bot.get', {})])
  for (const value of [PASSWORD, token]) expect(said).not.toContain(value)
})

test('what Vecdo Bot writes to a task goes with its words about passwords, and with what only may be one once it has looked', async () => {
  const { tell, project, has, woken } = await botSetup()
  await tell(
    'Go',
    tool('new_task', { project: project.name, name: 'Login', task: 'Build the page for the password/key' }),
  )
  await has('Login', 'finished')
  await woken(1)
  const sends = (message: string) => tell('Send', tool('message_task', { task: 'Login', message }))
  // Two names beside each other, and what a password is made of: nobody has to look at that.
  const plain =
    'Money, sign-in, password/key and deleting without a backup stay as they are. The token: string stays too.'
  expect(await sends(plain)).not.toContain('a password, a key or a token')
  await woken(2)
  const words = 'The demo account has the password: sunshine'
  const first = await sends(words)
  expect(first).toContain('This may have a password, a key or a token, which you never write to a task')
  expect(first).toContain('The demo account has the password: [hidden]')
  expect(first).toContain('Where it is only a word of the text, send the same again.')
  expect(first).not.toContain('sunshine')
  await new Promise((resolve) => setTimeout(resolve, 1_100))
  expect(await sends(words)).not.toContain('a password, a key or a token')
  // What has the shape of one never goes, however often it is sent.
  for (const _ of [1, 2]) {
    const said = await sends(`The demo account has the password: ${PASSWORD}`)
    expect(said).toContain('This has what looks like a password, a key or a token, which you never write to a task')
    expect(said).not.toContain(PASSWORD)
    await new Promise((resolve) => setTimeout(resolve, 1_100))
  }
})

test('every row of the database about a chat has the name of a secret where an agent, the Decider or a bot wrote its value', () => {
  const file = join(temporaryFolder(), 'data.db')
  const store = new Store(file)
  const mark = secretMark('shop-login')
  const own = randomUUID()
  store.hides = (chatId, text) => (chatId === own ? text.replaceAll(PASSWORD, mark) : text)
  const ids = { project: randomUUID(), workspace: randomUUID(), account: randomUUID(), turn: randomUUID() }
  store.addProject({ id: ids.project, name: 'Shop', path: '/shop', git: false, branch: null })
  store.addWorkspace({
    id: ids.workspace,
    projectId: ids.project,
    name: 'Task',
    path: '/shop',
    branch: 'vecdo/task',
    base: null,
    copy: false,
  })
  store.addAccount({ id: ids.account, family: 'echo', label: 'Echo', home: null })
  store.createChat({ id: own, workspaceId: ids.workspace, title: 'Task' })
  store.startTurn({ id: ids.turn, chatId: own, accountId: ids.account, model: 'echo', text: 'Go' })
  const turn = { id: ids.turn, chatId: own, accountId: ids.account }
  const said = `It takes ${PASSWORD} now`
  const [asked, run, now] = [randomUUID(), randomUUID(), Date.now()]

  store.addDecision(turn, {
    ...{ id: asked, category: 'question', title: said, detail: said, multiple: false, about: said, consequence: said },
    options: [{ label: said, description: said }],
    also: [{ category: 'data', title: said }],
    backup: { kept: false, text: said },
    lasting: { Always: [{ what: 'allowed', value: said }] },
  })
  expect(store.suggestAnswer(asked, { answer: said, why: said, at: now })).toBe(true)
  store.logBot({ id: randomUUID(), kind: 'tell', text: said, chatId: own, at: now })
  store.addDeciderRun({
    ...{
      id: run,
      chatId: own,
      turnId: ids.turn,
      kind: 'question',
      decisionId: asked,
      mode: 'on',
      status: 'thinking',
    },
    ...{ topic: null, answer: said, confidence: 90, reason: said, leftToUser: said, trace: null, items: null },
    ...{ council: null, merge: null, userAnswer: null, agreed: null, accountId: ids.account, model: 'echo' },
    decidedAt: null,
  })
  store.changeDeciderRun(run, { status: 'decided', answer: `${said}!`, reason: `${said}!` })
  store.addLesson({ id: randomUUID(), projectId: ids.project, text: said, runId: run })
  store.addFollowUp({
    ...{ id: randomUUID(), chatId: own, title: said, prompt: said, dueAt: now, onlyReads: true, status: 'waiting' },
    ...{ reason: null, turnId: randomUUID(), createdAt: now },
  })
  store.saveKept({
    ...{ id: randomUUID(), projectId: ids.project, workspaceId: ids.workspace, chatId: own, decisionId: asked },
    ...{ kind: 'files', what: said, detail: said, command: said, where: '/shop', bytes: 1, status: 'kept', items: {} },
    ...{ undoOf: null, createdAt: now, expiresAt: now + 1, undoneAt: null },
  })
  const events: TurnEvent[] = [
    { type: 'text.delta', text: said },
    { type: 'thinking', text: said },
    { type: 'notice', text: said },
    { type: 'tool.started', id: 't', kind: 'command', title: said },
    { type: 'preference', id: randomUUID(), text: said },
    { type: 'followup', id: randomUUID(), title: said, dueAt: now, onlyReads: true },
    { type: 'backup', id: randomUUID(), what: said, detail: said, bytes: 1, expiresAt: now, asked: false },
    { type: 'artifact', name: 'page', title: said, kind: 'markdown' },
    { type: 'jobs', jobs: [{ id: 'j', title: said, since: 1 }], waiting: false },
    { type: 'check.started', name: 'tests', command: said },
    { type: 'check.finished', name: 'tests', ok: false, seconds: 1, output: said },
    { type: 'review.finished', ok: false, findings: said },
    { type: 'retry', attempt: 1, of: 2, reason: 'other', message: said, total: 1, at: null },
    { type: 'secret.saved', name: 'shop-login', note: said, by: 'agent' },
    { type: 'turn.failed', reason: 'other', message: said },
  ]
  for (const event of events) store.append(turn, event)

  const rows = [store.getDecision(asked), store.listBotLog(9), store.getDeciderRun(run), store.listLessons(ids.project)]
  for (const row of [...rows, store.keptRows()]) expect(JSON.stringify(row)).toContain(mark)
  expect(store.readTurn(ids.turn).filter((event) => JSON.stringify(event).includes(mark))).toHaveLength(
    // And the question.
    events.length + 1,
  )
  store.close()
  expect(allOf(dirname(file))).not.toContain(PASSWORD)
})
