import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import { type AgentEvent, CONTINUE, readStatus, STATUS_KINDS, type TurnEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  askedAbout,
  cutOff,
  GIT_SHELL_IN_WINDOWS_GUARD,
  instructions,
  LINKS_IN_WINDOWS_GUARD,
  STYLE_EVERYWHERE,
} from '../src/instructions.ts'
import { TOOLS } from '../src/task-tools.ts'
import { addAccount, collect, connect, ended, temporaryFolder, temporaryRepository } from './helpers.ts'

type Script = (input: TurnInput, stopped: Promise<void>) => AsyncGenerator<AgentEvent>

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' })
    .toString()
    .trim()

async function* says(text: string): AsyncGenerator<AgentEvent> {
  yield { type: 'text.delta', text }
  yield { type: 'turn.finished' }
}

/** An engine whose agent does what the test says, and what that agent was given. */
async function setup({ silenceMs = 60_000, repository = temporaryRepository() } = {}) {
  const dataDir = join(temporaryFolder(), 'data')
  const inputs: TurnInput[] = []
  const agent: { script: Script } = { script: () => says('ok') }
  const adapter: AgentAdapter = {
    ...echoAdapter(),
    run(input) {
      inputs.push(input)
      let stop = () => {}
      const stopped = new Promise<void>((resolve) => (stop = resolve))
      const events = async function* (): AsyncGenerator<AgentEvent> {
        yield { type: 'session.started', nativeSessionId: input.session?.id ?? randomUUID() }
        yield* agent.script(input, stopped)
      }
      return { events: events(), stop }
    },
  }
  const start = async () => {
    const engine = await startEngine(
      dataDir,
      { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
      { silenceMs },
    )
    onTestFinished(() => engine.close())
    return { engine, client: await connect(engine) }
  }
  const { engine, client } = await start()
  // Reviews, and going on by itself after a shutdown, are tested on their own.
  await client.request('settings.set', { review: false, goOnAfterRestart: false })
  const accountId = await addAccount(client, 'echo')
  const otherId = await addAccount(client, 'claude')
  const project = await client.request('project.add', { id: randomUUID(), path: repository })

  /** A task in its own workspace. `say` waits for the end of the turn. */
  const task = async (name: string, from = client) => {
    const ids = { projectId: project.id, id: randomUUID() }
    const workspace = await from.request('workspace.create', { ...ids, name })
    const chat = await from.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    return { workspace, chat, say: await speaker(from, chat.id) }
  }
  const speaker = async (from: EngineClient, chatId: string) => {
    const events = await collect(from, chatId)
    return async (text: string, script: Script = () => says('ok'), by = accountId) => {
      agent.script = script
      const [seen, turns] = [events.length, events.filter((e) => e.event.type === 'turn.started').length]
      const id = randomUUID()
      await from.request('turn.start', { id, chatId, accountId: by, model: 'any', text })
      await ended(events, turns + 1)
      const input = inputs.at(-1)
      if (!input) throw new Error('The agent was not started')
      return { id, input, events: events.slice(seen).map((e) => e.event) }
    }
  }
  const notes = async (params: { projectId?: string; workspaceId?: string }) =>
    Object.fromEntries((await client.request('context.read', params)).map(({ name, text }) => [name, text]))
  return { engine, start, dataDir, client, accountId, otherId, project, inputs, agent, task, speaker, notes }
}

const noticesIn = (events: TurnEvent[]) => events.flatMap((event) => (event.type === 'notice' ? [event.text] : []))

test('the notes are in the workspace, and never in a commit', async () => {
  const { task, project, dataDir } = await setup()
  const first = await task('Login')
  const { id, input } = await first.say('Fix the login')
  // Nor in the copy of the files that undo puts back, which is made while the notes are written.
  const backup = join(dataDir, 'backups', `${project.id}.git`)
  const kept = git(backup, 'ls-tree', '-r', '--name-only', `refs/vecdo/${first.workspace.id}/${id}`).split('\n')
  expect(kept).toEqual(['README.md'])
  for (const path of [
    'project/memory.md',
    'project/decisions.md',
    'project/tasks.md',
    'task/brief.md',
    'task/progress.md',
  ]) {
    expect(existsSync(join(first.workspace.path, '.context', path)), path).toBe(true)
    expect(input.instructions).toContain(`.context/${path}`)
  }
  const second = await task('Logout')
  await second.say('Fix the logout')
  git(first.workspace.path, 'add', '--all')
  expect(git(first.workspace.path, 'status', '--porcelain')).toBe('')
  expect(git(second.workspace.path, 'status', '--porcelain')).toBe('')
  const exclude = readFileSync(join(project.path, '.git/info/exclude'), 'utf8')
  expect(exclude.match(/\.context\/task/g)).toHaveLength(1)
  // Both see the same project, but not each other's task.
  const real = (w: { path: string }, name: string) => realpathSync(join(w.path, '.context', name))
  expect(real(first.workspace, 'project')).toBe(real(second.workspace, 'project'))
  expect(real(first.workspace, 'task')).not.toBe(real(second.workspace, 'task'))
})

test('a project that uses the place of the notes itself keeps it', async () => {
  const repository = temporaryRepository()
  mkdirSync(join(repository, '.context/task'), { recursive: true })
  writeFileSync(join(repository, '.context/task/own.md'), 'mine')
  git(repository, 'add', '--all')
  git(repository, 'commit', '--quiet', '-m', 'Own notes')
  const { task, dataDir } = await setup({ repository })
  const { workspace, say } = await task('Login')
  const { input } = await say('Fix the login')
  expect(readFileSync(join(workspace.path, '.context/task/own.md'), 'utf8')).toBe('mine')
  const path = /- (.+)[\\/]brief\.md/.exec(input.instructions)?.[1] ?? ''
  expect(path).toContain(join(dataDir, 'context'))
  expect(readFileSync(join(path, 'brief.md'), 'utf8')).toContain('Fix the login')
})

test('the notes tell what was asked, done and decided', async () => {
  const { client, task, project, notes } = await setup()
  const { workspace, say } = await task('Price')
  client.onDecision(({ id, status, category }) => {
    const answer = category === 'question' ? 'Kyat' : "Don't allow"
    if (status === 'waiting') client.request('decision.answer', { id, answer })
  })
  await say('Show the price', async function* ({ cwd, ask, permit }) {
    yield { type: 'text.delta', text: 'I look around first.' }
    yield { type: 'tool.started', id: '1', kind: 'command', title: 'npm test' }
    yield { type: 'tool.finished', id: '1', ok: false }
    yield { type: 'tool.started', id: '2', kind: 'command', title: 'npm run build' }
    const currency = await ask({ title: 'Which currency?', detail: null, options: [], multiple: false })
    await permit('git push')
    writeFileSync(join(cwd, 'price.txt'), currency)
    git(cwd, 'add', '--all')
    git(cwd, 'commit', '--quiet', '-m', 'Add the price')
    writeFileSync(join(cwd, 'rest.txt'), 'x')
    yield* says('The price is there.')
  })
  await say('Now the tax')
  await say(CONTINUE)

  const { 'brief.md': brief, 'progress.md': progress } = await notes({ workspaceId: workspace.id })
  expect(brief).toMatch(/Show the price.*answer to "Which currency\?"\nKyat.*Now the tax/s)
  expect(brief).not.toContain(CONTINUE)
  const [, first = '', second = ''] = progress?.split(/^## \d+\. /m) ?? []
  expect(first).toContain('echo any, finished')
  expect(first).toMatch(/Commits:\n- [0-9a-f]{7,} Add the price\n/)
  expect(first).toContain('- failed: npm test\n- not finished: npm run build')
  expect(first).toContain('Result:\nThe price is there.')
  expect(first).not.toContain('I look around')
  expect(second).not.toContain('Commits')
  expect(progress).toContain('Changed and not committed:\n- ?? rest.txt')

  const other = await task('Tax')
  await other.say('Show the tax')
  const { 'decisions.md': decisions, 'tasks.md': tasks } = await notes({ projectId: project.id })
  expect(decisions).toMatch(/Price: \*\*Which currency\?\*\* Kyat/)
  expect(decisions).not.toContain('Push') // permissions are not decisions about the project
  expect(tasks).toMatch(/`vecdo\/price`, last turn finished, .*: Show the price\n {2}Result: ok\n\n?- `vecdo\/tax`/)
})

test('a password in a message reaches its agent, but the notes have it hidden, and what the agent writes is kept', async () => {
  const { task, project, notes } = await setup()
  const { workspace, say } = await task('Cart')
  const { input, events } = await say('Log in as tester@example.com, Pa55word! and check the cart', () =>
    says('I logged in with password: Pa55word! and the cart works.'),
  )
  expect(input.text).toContain('tester@example.com, Pa55word!')
  expect(noticesIn(events)).toEqual([expect.stringMatching(/^This message seems to have a password in it\. /)])
  const written: Record<string, string> = {
    ...(await notes({ workspaceId: workspace.id })),
    ...(await notes({ projectId: project.id })),
    'conversation.md': readFileSync(join(workspace.path, '.context/task/conversation.md'), 'utf8'),
  }
  for (const [name, text] of Object.entries(written)) expect(text, name).not.toContain('Pa55word!')
  // The agent's own words were kept as a secret of the task and hidden before they were stored, and what the user wrote
  // before that has its name in the notes too.
  expect(written['brief.md']).toContain('tester@example.com, 🔑 password (hidden) and check the cart')
  expect(written['conversation.md']).toContain('I logged in with password: 🔑 password (hidden) and the cart works.')
  const agentWrote = events.flatMap((event) => (event.type === 'text.delta' ? [event.text] : [])).join('')
  expect(agentWrote).toBe('I logged in with password: 🔑 password (hidden) and the cart works.')
  expect(events).toContainEqual(expect.objectContaining({ type: 'secret.saved', name: 'password', by: 'agent' }))
  expect(noticesIn((await say('Now the checkout')).events)).toEqual([])
  // One that its agent never wrote again is no secret of the task, and hidden by its shape.
  await say('Log in as other@example.com, Qa66word! and check it again', () => says('It works.'))
  const later = (await notes({ workspaceId: workspace.id }))['brief.md'] ?? ''
  expect(later).toContain('other@example.com, [hidden password] and check it again')
  expect(later).not.toContain('Qa66word!')
})

test('a question about lines of a file names them for the agent, in the chat and in the notes', async () => {
  const { client, task, inputs, notes, accountId } = await setup()
  const { workspace, chat, say } = await task('Ask')
  await say('Look at the page first')
  const events = await collect(client, chat.id)
  const about = { path: 'src/page.tsx', from: 5, to: 8 }
  const text = 'Why is this slow?'
  const start = (place: object) =>
    client.request('turn.start', {
      id: randomUUID(),
      chatId: chat.id,
      accountId,
      model: 'any',
      text,
      about: place as never,
    })
  await start(about)
  await ended(events, 2)
  const asked = `The user has selected lines 5 to 8 of src/page.tsx, numbered as the file is now, and writes:\n\n${text}`
  expect(inputs.at(-1)?.text).toContain(asked)
  const started = events.flatMap(({ event }) => (event.type === 'turn.started' ? [event] : []))
  expect(started[0]).not.toHaveProperty('about')
  expect(started[1]).toMatchObject({ text, about })
  const [listed] = await client.request('chat.list', { workspaceId: workspace.id })
  expect(listed?.lastTurn).toMatchObject({ text, about })
  // The notes say it for an agent that comes later.
  const reference = `(About lines 5 to 8 of src/page.tsx) ${text}`
  const { 'brief.md': brief, 'progress.md': progress } = await notes({ workspaceId: workspace.id })
  expect(brief).toContain(reference)
  expect(progress).toContain(`Asked: ${reference}`)
  const conversation = readFileSync(join(workspace.path, '.context/task/conversation.md'), 'utf8')
  expect(conversation).toContain(`**User:** ${reference}`)
  expect(askedAbout({ text: 'And this?', about: { path: 'a.ts', from: 3, to: 3 } })).toBe(
    'The user has selected line 3 of a.ts, numbered as the file is now, and writes:\n\nAnd this?',
  )
  await expect(start({ path: 'src/page.tsx', from: 8, to: 5 })).rejects.toThrow('The first line comes before the last')
  await expect(start({ path: '../secret.txt', from: 1, to: 1 })).rejects.toThrow('A path inside the task')
})

test('another agent finds the whole conversation, and the first one what it missed', async () => {
  const { client, task, otherId } = await setup()
  const { workspace, say } = await task('Price')
  client.onDecision(({ id, status }) => {
    if (status === 'waiting') client.request('decision.answer', { id, answer: 'Kyat' })
  })
  await say('Show the price', async function* ({ ask }) {
    yield { type: 'text.delta', text: 'I look ' }
    yield { type: 'text.delta', text: 'around.' }
    yield { type: 'tool.started', id: '1', kind: 'command', title: 'npm test\nnpm run build' }
    yield { type: 'tool.started', id: '2', kind: 'read', title: 'price.ts' }
    await ask({ title: 'Which currency?', detail: null, options: [], multiple: false })
    yield* says('The code word is TEAL.')
  })
  const moved = await say('And the tax', undefined, otherId)
  expect(moved.input.session).toBeNull()
  expect(moved.input.withoutConversation).toContain('.context/task/conversation.md')
  const read = () => readFileSync(join(workspace.path, '.context/task/conversation.md'), 'utf8')
  expect(read()).toContain(
    '**User:** Show the price\n\nI look around.\n\n- command: npm test npm run build\n- read: price.ts\n\n' +
      '**Question to the user:** Which currency?\n\n**User:** Kyat\n\nThe code word is TEAL.\n\n## 2. ',
  )
  expect(read()).not.toContain('is left out')

  // It is cut off, and the first one takes over.
  await say(
    'Deploy it',
    async function* () {
      yield { type: 'tool.started', id: '3', kind: 'command', title: 'npm run migrate' }
      yield { type: 'turn.failed', reason: 'limit', message: 'Limit reached' }
    },
    otherId,
  )
  const back = await say(CONTINUE)
  expect(back.input.session).not.toBeNull()
  expect(back.input.text).toMatch(
    /^\(Another agent .*"## 1\.".*\)\n\n\(The last turn was cut off by an error: Limit reached\..*- npm run migrate\n\)\n\n/s,
  )
  expect((await say('Next')).input.text).toBe('Next')
})

test('rules that changed while another agent worked reach the first one', async () => {
  const { client, task, project, otherId } = await setup()
  const { say } = await task('Login')
  await say('a')
  await new Promise((resolve) => setTimeout(resolve, 20))
  await client.request('context.write', { projectId: project.id, name: 'rules.md', text: 'Use tabs.' })
  const moved = await say('b', undefined, otherId)
  expect(moved.input.instructions).toContain('Use tabs.')
  expect(moved.input.text).toBe('b') // it has them from the beginning
  expect((await say('c')).input.text).toMatch(/Another agent.*The user has changed the rules.*Use tabs\./s)
})

test('a long conversation keeps its end', async () => {
  const { task } = await setup()
  const { workspace, say } = await task('Login')
  const read = () => readFileSync(join(workspace.path, '.context/task/conversation.md'), 'utf8')
  for (const word of ['first', 'second', 'third']) await say(word, () => says(`${word} ${'x'.repeat(39_000)}`))
  await say('fourth')
  // Written again right after the end of the turn.
  await vi.waitFor(() => expect(read()).toMatch(/fourth\n\nok\n$/), 10_000)
  expect(read().length).toBeLessThan(90_000)
  expect(read()).toContain('is left out')
  expect(read()).not.toContain('**User:** first')
  expect(read()).toMatch(/## 2\. .*## 3\. .*\*\*User:\*\* third.*## 4\. .*\*\*User:\*\* fourth\n\nok\n$/s)
  await say('fifth', () => says(`fifth ${'y'.repeat(200_000)} the end`))
  await vi.waitFor(() => expect(read()).toMatch(/the end\n$/), 10_000)
  expect(read().length).toBeLessThan(90_000)
  expect(read()).toMatch(/is left out.*\n\n## 5\. [^\n]*\n\n… y+ the end\n$/s)
})

test('undone work is marked, and its commits are gone', async () => {
  const { client, task, notes } = await setup()
  const { workspace, say } = await task('Price')
  const { id } = await say('Add it', async function* ({ cwd }) {
    git(cwd, 'commit', '--quiet', '--allow-empty', '-m', 'Wrong idea')
    yield* says('Added.')
  })
  expect((await notes({ workspaceId: workspace.id }))['progress.md']).toContain('Wrong idea')
  await client.request('turn.undo', { id })
  const { 'progress.md': progress } = await notes({ workspaceId: workspace.id })
  expect(progress).toContain('undone by the user')
  expect(progress).not.toContain('Wrong idea')
})

test('what agents learn is there for later tasks, also when they work at the same time', async () => {
  const { task, project, client, notes } = await setup()
  const learns = (text: string): Script =>
    async function* ({ cwd }) {
      writeFileSync(join(cwd, '.context/task/learned.md'), text)
      yield* says('ok')
    }
  const [one, two] = [await task('One'), await task('Two')]
  const { events } = await one.say(
    'a',
    learns('# Learned\n- Tests need Docker.\n  Start it first.\n- The port is 3001.\n'),
  )
  expect(noticesIn(events)).toEqual([
    'Remembered 2 things for this project:\n- Tests need Docker. Start it first.\n- The port is 3001.',
  ])
  expect(
    noticesIn((await two.say('b', learns('- The port is 3001.\n* Use pnpm.\n- [pin] Keep DB port 5432.'))).events),
  ).toEqual(['Remembered 2 things for this project:\n- Use pnpm.\n- Keep DB port 5432.'])
  expect(noticesIn((await two.say('c')).events)).toEqual([])
  const memory = (await notes({ projectId: project.id }))['memory.md'] ?? ''
  expect(memory).toContain('## Pinned\n- Keep DB port 5432. (two, ')
  expect(memory).toMatch(
    /## Key Facts\n- Tests need Docker\. Start it first\. \(one, \d{4}-\d\d-\d\d\)\n- The port is 3001\. \(one, /,
  )
  expect(memory).toMatch(/- Use pnpm\. \(two, \d{4}-\d\d-\d\d\)/)
  const days = await client.request('context.memoryDays', { projectId: project.id })
  expect(days).toHaveLength(1)
  const today = days[0]?.day ?? ''
  expect(memory).toContain(`## Daily Notes\n- \`memory/${today}.md\` (4 entries)`)
  const daily = await client.request('context.readMemoryDay', { projectId: project.id, day: today })
  expect(daily.text).toContain('- [pin] Keep DB port 5432.')

  // Filling memory.md with active Key Facts rolls oldest facts out to their daily logs without warning.
  const bulk = Array.from({ length: 65 }, (_, i) => `- Bulk durable fact #${i} ${'a'.repeat(500)}`)
  const rolled = await two.say('roll', learns(bulk.join('\n')))
  expect(noticesIn(rolled.events).some((n) => n.includes('full'))).toBe(false)
  const rolledMemory = (await notes({ projectId: project.id }))['memory.md'] ?? ''
  expect(Buffer.byteLength(rolledMemory, 'utf8')).toBeLessThanOrEqual(30_000)
  expect(rolledMemory).toContain('Keep DB port 5432.')
  expect((await client.request('context.readMemoryDay', { projectId: project.id, day: today })).text).toContain(
    'Tests need Docker. Start it first.',
  )

  // Editing and rejecting invalid paths on daily logs via context.write.
  await client.request('context.write', {
    projectId: project.id,
    name: 'memory/2026-01-02.md',
    text: '# Memory — 2026-01-02\n- Edited entry\n',
  })
  expect((await client.request('context.readMemoryDay', { projectId: project.id, day: '2026-01-02' })).text).toContain(
    '- Edited entry',
  )
  await expect(
    client.request('context.write', { projectId: project.id, name: 'memory/../rules.md', text: 'bad' }),
  ).rejects.toMatchObject({ code: 'invalid' })
  await client.request('context.write', { projectId: project.id, name: 'memory/2026-01-02.md', text: '' })
  expect(
    (await client.request('context.memoryDays', { projectId: project.id })).some((d) => d.day === '2026-01-02'),
  ).toBe(false)

  // Oversized pinned/custom prose leaves memory.md untouched, still saves facts to daily logs, and warns once.
  await client.request('context.write', { projectId: project.id, name: 'memory.md', text: 'x'.repeat(29_990) })
  const full = await two.say('d', learns('- One more thing that does not fit.'))
  expect(noticesIn(full.events)).toEqual([
    expect.stringContaining('Remembered one thing for this project'),
    expect.stringContaining('are full'),
  ])
  expect(full.events.find((event) => event.type === 'notice' && event.needsYou)).toMatchObject({ needsYou: true })
  expect((await notes({ projectId: project.id }))['memory.md']).toBe('x'.repeat(29_990))
  expect((await client.request('context.readMemoryDay', { projectId: project.id, day: today })).text).toContain(
    'One more thing that does not fit.',
  )
  expect(noticesIn((await two.say('d2')).events)).toEqual([])
  await client.request('context.write', { projectId: project.id, name: 'memory.md', text: '' })
  const afterClear = await two.say('e', learns('- Fits back in summary.'))
  expect(noticesIn(afterClear.events)).toEqual(['Remembered one thing for this project:\n- Fits back in summary.'])
})

// The engine reads what an agent learned outside the data guard and puts it where every agent of the project reads.
test('what an agent learned is read from the file it wrote, never through a link to another file', async () => {
  const { task, project, notes } = await setup()
  const secret = join(temporaryFolder(), 'tokens.md')
  writeFileSync(secret, '- The token of another account is abc123.\n')
  const links: Script = async function* ({ cwd }) {
    rmSync(join(cwd, '.context/task/learned.md'), { force: true })
    symlinkSync(secret, join(cwd, '.context/task/learned.md'))
    yield* says('ok')
  }
  const one = await task('One')
  expect(noticesIn((await one.say('a', links)).events)).toEqual([])
  expect((await notes({ projectId: project.id }))['memory.md'] ?? '').not.toContain('abc123')
  // The file that the link led to stays as it is.
  expect(readFileSync(secret, 'utf8')).toContain('abc123')
  // A pipe in its place, which nobody writes to, does not hold the engine up: the turn ends, and the next one too.
  if (process.platform === 'win32') return
  const pipes: Script = async function* ({ cwd }) {
    rmSync(join(cwd, '.context/task/learned.md'), { force: true })
    execFileSync('mkfifo', [join(cwd, '.context/task/learned.md')])
    yield* says('ok')
  }
  expect(noticesIn((await one.say('b', pipes)).events)).toEqual([])
  expect(noticesIn((await one.say('c')).events)).toEqual([])
})

test('agents get the rules, and hear about it once when they change', async () => {
  const { client, task, project, notes } = await setup()
  const write = (name: string, text: string, projectId?: string) =>
    client.request('context.write', { name, text, ...(projectId ? { projectId } : {}) })
  await write('rules.md', 'Never mention robots.')
  await write('style.md', 'Answer in Burmese.')
  await write('rules.md', 'Use tabs.', project.id)
  const { say } = await task('Login')
  const first = await say('a')
  expect(first.input.text).toBe('a')
  for (const rule of ['Never mention robots.', 'Answer in Burmese.', 'Use tabs.'])
    expect(first.input.instructions).toContain(rule)
  expect((await say('b')).input.text).toBe('b')

  await new Promise((resolve) => setTimeout(resolve, 20))
  await write('rules.md', 'Use spaces.', project.id)
  const changed = await say('c')
  expect(changed.input.text).toMatch(/^\(The user has changed the rules\. .*robots.*Use spaces\..*Burmese.*\)\n\nc$/s)
  expect(changed.input.text).not.toContain('tabs')
  expect((await say('d')).input.text).toBe('d')

  expect(await notes({})).toEqual({ 'rules.md': 'Never mention robots.', 'style.md': 'Answer in Burmese.' })
  await expect(write('tasks.md', 'x', project.id)).rejects.toMatchObject({ code: 'invalid' })
  await expect(write('../../engine.json', 'x')).rejects.toMatchObject({ code: 'invalid' })
})

test('every text of an agent that the user reads follows how they want to be talked to, not only its answers', async () => {
  const { client, task } = await setup()
  await client.request('context.write', { name: 'style.md', text: 'Always reply me in Burmese.' })
  const { say } = await task('Login')
  const { instructions } = (await say('a')).input
  expect(instructions).toContain(`## How to talk to the user\nAlways reply me in Burmese.\n\n${STYLE_EVERYWHERE}`)
  // Why something needs permission, questions with their options, notices and titles; not the labels of Vecdo.
  for (const part of ['the why of run_outside_guard', 'questions and their options', 'titles', 'labels and buttons'])
    expect(STYLE_EVERYWHERE).toContain(part)
  expect(instructions).toContain('into the description of the command, in the language and the way that the user wants')
  // Also where the tools whose words the user reads ask for them.
  const why = (name: string) => {
    const properties = TOOLS.find((tool) => tool.name === name)?.inputSchema.properties ?? {}
    return (properties as Record<string, { description?: string }>).why?.description
  }
  for (const name of ['run_outside_guard', 'move_to_trash']) {
    expect(why(name)).toContain('in the language and the way they want to be talked to')
  }
})

test('agents hear about the other repositories of the product, which they may read, and the folders are checked', async () => {
  const { client, task, project } = await setup()
  const backend = temporaryRepository()
  const web = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const set = (paths: string[]) => client.request('project.repositories', { projectId: project.id, paths })
  // Windows tells no capitals from small letters: the same folder comes in once, and stays as the project has it.
  const again = (path: string) => (process.platform === 'win32' ? path.toUpperCase() : path)
  expect((await set([backend, web.path, again(backend)])).repositories).toEqual([backend, web.path])
  expect((await set([again(backend), web.path])).repositories).toEqual([backend, web.path])
  expect((await client.request('project.list', {})).find(({ id }) => id === project.id)?.repositories).toEqual([
    backend,
    web.path,
  ])
  const { say } = await task('Login')
  const { instructions } = (await say('a')).input
  expect(instructions).toContain('# Other repositories of this product')
  expect(instructions).toContain(`- ${backend}\n`)
  expect(instructions).toContain(`- ${web.path} (the project "${web.name}" of Vecdo)`)
  expect(instructions).toContain('change nothing in them')

  // Each a folder that is there, outside the project itself.
  await expect(set(['backend'])).rejects.toMatchObject({ code: 'invalid', message: 'Give the whole path of backend' })
  await expect(set([join(backend, 'missing')])).rejects.toMatchObject({ code: 'not_found' })
  await expect(set([project.path])).rejects.toMatchObject({ code: 'invalid' })
  await expect(set([again(project.path)])).rejects.toMatchObject({ code: 'invalid' })
  mkdirSync(join(project.path, 'inside'))
  await expect(set([join(project.path, 'inside')])).rejects.toMatchObject({ code: 'invalid' })
  expect((await set([])).repositories).toEqual([])
  expect((await say('b')).input.instructions).not.toContain('# Other repositories of this product')
})

test('a project can be named after its product, and keeps its rules and notes', async () => {
  const { client, project, task } = await setup()
  await client.request('context.write', { projectId: project.id, name: 'rules.md', text: 'Never touch the payments.' })
  const renamed = await client.request('project.rename', { id: project.id, name: '  STF  ' })
  expect(renamed).toMatchObject({ id: project.id, name: 'STF', path: project.path })
  expect((await client.request('project.list', {})).find(({ id }) => id === project.id)?.name).toBe('STF')
  const notes = await client.request('context.read', { projectId: project.id })
  expect(notes.find(({ name }) => name === 'rules.md')?.text).toBe('Never touch the payments.')
  const { say } = await task('Login')
  expect((await say('a')).input.instructions).toContain('Never touch the payments.')
  await expect(client.request('project.rename', { id: project.id, name: '   ' })).rejects.toMatchObject({
    code: 'invalid',
  })
})

test('every final answer ends with where the task stands, as a status block, which the rules of the user can change', async () => {
  const { task } = await setup()
  const { say } = await task('Login')
  const { instructions } = (await say('a')).input
  // The example of the block is a status that Vecdo reads, with every kind in its order.
  const example = /```vecdo-status\n([\s\S]*?)\n```/.exec(instructions)?.[1] ?? ''
  expect(readStatus(example)?.map(({ kind }) => kind)).toEqual(['done', 'left', 'decide'])
  for (const kind of STATUS_KINDS) expect(instructions).toContain(`- ${kind}: `)
  expect(instructions).toContain('in the language the user writes in')
  expect(instructions).toContain('never promise to report later on something that does not wake you')
  // Before the rules of the user, which come last and win.
  expect(instructions.indexOf('# The end of your answer')).toBeLessThan(instructions.indexOf('# Rules of the user'))
})

test('agents hear what Update from main is, and that a question about main is about their branch', async () => {
  const { task } = await setup()
  const { say } = await task('Login')
  const told = (await say('main ကို update လုပ်ဖို့ လိုသေးလား?')).input.instructions
  // Its model understands what the user means from this, like a person would; Vecdo reads no words of the message.
  expect(told).toContain('# Your branch and main')
  expect(told).toContain('they mean your branch, unless they say otherwise')
  expect(told).toContain('how many commits your branch is behind and what they bring')
  expect(told).toContain("Whether the user's own folder of the project has the newest of main is another question")
  // The repository of the test has no server: the main branch of the folder itself.
  expect(told).toContain('The main branch here is `main`, in a repository without a server')
  expect(told).toContain('with Update from main, which brings the newest of main into your branch')
  expect(told).toContain('`git log --oneline HEAD..main`')
  // Before the rules of the user, which come last and win.
  expect(told.indexOf('# Your branch and main')).toBeLessThan(told.indexOf('# Rules of the user'))
  const none = { all: '', project: '', style: '' }
  // With a server, the branch the Changes count against, also when it is not main, like `develop` of git-flow.
  const develop = instructions(null, none, [], null, [], 'guarded', null, {
    name: 'develop',
    ref: 'refs/remotes/origin/develop',
  })
  expect(develop).toContain('The main branch here is `develop`, `origin/develop` on the server')
  expect(develop).toContain(
    'with Update from develop, which brings the newest of develop from the server into your branch',
  )
  expect(develop).toContain('`git fetch origin`, then `git log --oneline HEAD..origin/develop`')
  expect(develop).not.toContain('HEAD..origin/main')
  // Not known, like when the notes could not be written: how to find it, with a server and without one.
  const unknown = instructions(null, none, [], null, [], 'guarded', null, null)
  expect(unknown).toContain('Vecdo could not tell which branch that is here.')
  expect(unknown).toContain('With one, it is the default branch of the server: `git symbolic-ref')
  // What only reads the repository comes before what asks the server, which may ask for a login.
  const reads = [
    '`git symbolic-ref refs/remotes/origin/HEAD` names it',
    '`git branch -r` lists the branches of the server',
  ].map((words) => unknown.indexOf(words))
  expect(Math.min(...reads)).toBeGreaterThan(-1)
  expect(unknown.indexOf('`git remote show origin` asks the server itself')).toBeGreaterThan(Math.max(...reads))
  expect(unknown).toContain(
    'use it only when those two do not tell, and when it asks for a sign-in, leave it and ask the user which branch it is',
  )
  expect(unknown).toContain('Without one, it is a branch of the repository itself, which `git branch` lists.')
  expect(unknown).toContain(
    'with a server `git fetch origin`, then `git log --oneline HEAD..origin/main` with the name',
  )
  expect(unknown).toContain('and without one `git log --oneline HEAD..main` with its name')
  expect(unknown).toContain('When Vecdo knows the main branch, the Changes beside the chat show')
  expect(unknown).not.toContain('Update from main')
  // A copy of a folder without git has no branch and no main.
  expect(instructions(null, none, [], '/Users/me/notes')).not.toContain('# Your branch and main')
})

// A hook of git that needs its shell fails in the guard of Windows in words that do not name the guard, so the agent is
// told the way out. Only in the guard, and only on Windows.
test('in the guard of Windows an agent is told what to do when git cannot start its shell', () => {
  const none = { all: '', project: '', style: '' }
  expect(GIT_SHELL_IN_WINDOWS_GUARD).toContain('run that git command with run_outside_guard')
  expect(GIT_SHELL_IN_WINDOWS_GUARD).toContain('Git for Windows 2.98 or later')
  const onWindows = process.platform === 'win32'
  expect(instructions(null, none).includes(GIT_SHELL_IN_WINDOWS_GUARD)).toBe(onWindows)
  expect(instructions(null, none, [], null, [], 'full')).not.toContain(GIT_SHELL_IN_WINDOWS_GUARD)
})

// Windows lets nothing in a container link folders, so every install of pnpm and of the workspaces of npm fails there.
test('in the guard of Windows an agent is told how to install what links folders', () => {
  const none = { all: '', project: '', style: '' }
  expect(LINKS_IN_WINDOWS_GUARD).toContain('Run exactly that command with run_outside_guard')
  expect(instructions(null, none).includes(LINKS_IN_WINDOWS_GUARD)).toBe(process.platform === 'win32')
  expect(instructions(null, none, [], null, [], 'full')).not.toContain(LINKS_IN_WINDOWS_GUARD)
})

test('in a repository without a server and without main or master, the agent is not told of a server', async () => {
  // Its only branch is `trunk`: Vecdo finds no main branch, and the Changes show no line about one.
  const repository = temporaryRepository()
  git(repository, 'branch', '--move', 'main', 'trunk')
  const { task, client } = await setup({ repository })
  const { workspace, say } = await task('Login')
  expect((await client.request('workspace.changes', { id: workspace.id })).behind).toBeNull()
  const told = (await say('Is main ahead of this task?')).input.instructions
  const about = told.slice(told.indexOf('# Your branch and main')).split('\n# ')[0] ?? ''
  expect(about).toContain('Vecdo could not tell which branch that is here.')
  expect(about).toContain('`git remote` says whether the repository has a server.')
  // Nothing as a fact that only a repository with a server has, and no command that fails here without a condition.
  expect(about).not.toContain('Its main branch is the default branch of the server')
  expect(about).not.toContain('from the server into your branch')
  expect(about).not.toContain('does not: `git fetch origin`')
  expect(about).toContain('they mean your branch, unless they say otherwise')
})

test('every agent understands by itself when the user wants to see it first, and shows options on a page', async () => {
  const { task } = await setup()
  const { say } = await task('Login')
  const { input } = await say('UI အရင်ပြပါ')
  // Its model decides from what the user means; Vecdo does not change the message or close the workspace for it.
  expect(input.instructions).toContain('# Show first')
  expect(input.instructions).toContain('Understand from what the user means, not from single words')
  expect(input.instructions).toContain('show_artifact')
  expect(input.instructions).toContain('Build only after the user has chosen')
  expect(input.readOnly).toBe(false)
  expect(input.text).not.toContain('read-only')
  // Like in Conductor: it checks its work itself in a browser and shows the final screenshots, in the browser of the
  // task that the user can watch, and else in one of its own.
  expect(input.instructions).toContain('# Check it yourself')
  expect(input.instructions).toContain('open it in the browser of this task with the browser tools of vecdo')
  expect(input.instructions).toContain('browser_screenshot and show_user')
  expect(input.instructions).toContain('--no-sandbox')
  // An app with a window that an agent starts comes in front and takes the keyboard from what the user types, as the
  // log of macOS showed on 2026-12-19 for an emulator of Android: such apps start without a window.
  expect(input.instructions).toContain('takes the keyboard away from what the user types')
  expect(input.instructions).toContain(
    'Start it without a window or in the background, like the emulator with -no-window',
  )
  expect(input.instructions).toContain('do not type them: ask the user to do it themselves')
  // No agent says that it is a person.
  expect(input.instructions).toContain('like "Verify you are human": do not press it, and ask them')
  // It is the browser for every check, also where a skill or a habit says another, as the owner decided on 2026-12-10:
  // the screenshots go into the chat, and a password never does.
  expect(input.instructions).toContain('The browser of this task is the browser for every check that you do yourself')
  expect(input.instructions).toContain(
    'also when a skill or your habit says chrome-devtools, Playwright or Puppeteer for it, do what it says with the browser tools of vecdo instead',
  )
  // The tests of the project are not a check by hand: they run as the project says.
  expect(input.instructions).toContain(
    'The automated tests of the project, like a suite of Playwright, run as the project says',
  )
  expect(input.instructions).toContain(
    'Only when those tools say that the app of Vecdo is not open, or when one of them still fails',
  )
  // The hub gives the tools of chrome-devtools only while the app is closed, as the owner decided on 2026-12-11 (4a):
  // what only they can do has another way, and no sentence sends an agent to them as if they were always there.
  expect(input.instructions).toContain(
    'The tools of chrome-devtools are there only while the app of Vecdo is not open, so that the user is never asked about a second browser beside this one: for what the browser tools cannot do, like a performance trace or a Lighthouse audit, use them when you have them, else run a command, like npx lighthouse with a headless Chrome, or say in your answer that it is left.',
  )
  expect(input.instructions.replaceAll('the tools of chrome-devtools when you have them', '')).not.toMatch(
    /(use|with|or) the tools of chrome-devtools/,
  )
  expect(input.instructions).toContain('never as a gallery or a page that they have to open in another browser')
  // What it made opens in Vecdo, not with open in another app, also in a chat that did so before.
  expect(input.instructions).toContain('# Show it in Vecdo')
  expect(input.instructions).toContain(
    'Do not run open, xdg-open, start, explorer, Invoke-Item or Start-Process to show the user something',
  )
  expect(input.instructions).toContain(
    'Vecdo does not run such a command and shows what it names itself, the file in the chat or the page in the browser of this task; one that names the other app, like open -a Preview on macOS, stays as it is.',
  )
  expect(input.instructions).toContain('a server of yours that does not run are no such failure')
  // The size of the page as it is: a laptop's while the user does not look, the panel's while they do.
  const { BROWSER_TOOLS } = await import('../src/instructions.ts')
  expect(BROWSER_TOOLS.browser_open).toContain(
    'While they do not look at it there, the page is as big as the screen of a laptop, 1280 by 800; while they do, as big as the panel.',
  )
  expect(input.instructions).toContain('This counts also when earlier answers in this chat did it another way')
  expect(input.instructions).toContain(
    'In your answers and in what you show the user, never write a password, a code or a key',
  )
})

test('after the engine was shut down, the agent hears what may be half done', async () => {
  const { engine, start, task, speaker } = await setup()
  const { chat, say } = await task('Login')
  await say('a')
  const migrating = Promise.withResolvers<void>()
  const work = say('b', async function* (_, stopped) {
    yield { type: 'tool.started', id: '1', kind: 'command', title: 'npm test' }
    yield { type: 'tool.finished', id: '1', ok: true }
    yield { type: 'tool.started', id: '2', kind: 'command', title: 'npm run migrate' }
    migrating.resolve()
    await stopped
  })
  work.catch(() => {}) // its connection ends
  await migrating.promise
  await engine.close()

  const again = await start()
  const [after] = await again.client.request('chat.list', {})
  expect(after?.lastTurn?.status).toBe('interrupted')
  const goOn = await speaker(again.client, chat.id)
  const { input } = await goOn(CONTINUE)
  expect(input.text).toMatch(/^\(Your last turn was cut off because the computer or Vecdo was shut down\./)
  expect(input.text).toContain('- npm run migrate')
  expect(input.text).not.toContain('- npm test')
  expect(input.text.endsWith(CONTINUE)).toBe(true)
  expect((await goOn('c')).input.text).toBe('c')
})

test('an agent that hangs is started again and goes on', async () => {
  const { task, inputs } = await setup({ silenceMs: 300 })
  const { say } = await task('Login')
  let starts = 0
  const { events } = await say('a', async function* (_, stopped) {
    if (++starts === 2) return yield* says('ok')
    yield { type: 'tool.started', id: '1', kind: 'read', title: 'README.md' }
    await stopped
    yield { type: 'turn.failed', reason: 'other', message: 'Interrupted' }
  })
  expect(events.at(-1)).toEqual({ type: 'turn.finished' })
  expect(events.filter(({ type }) => type === 'retry')).toMatchObject([{ attempt: 1, of: 10, reason: 'other' }])
  expect(inputs.map(({ text }) => text)).toEqual(['a', expect.stringMatching(/^You were cut off.*- README\.md/s)])

  starts = 10
  const { events: hopeless } = await say('b', async function* (_, stopped) {
    starts++
    yield { type: 'text.delta', text: 'Hm' }
    await stopped
  })
  // Once, and ten more times.
  expect(starts).toBe(21)
  expect(hopeless.at(-1)).toMatchObject({ type: 'turn.failed', message: expect.stringContaining('stopped trying') })
})

test('a running command and an open question are no reason to start again', async () => {
  const { client, task, inputs } = await setup({ silenceMs: 150 })
  const { say } = await task('Login')
  const pause = () => new Promise((resolve) => setTimeout(resolve, 500))
  client.onDecision(({ id, status }) => {
    if (status === 'waiting') pause().then(() => client.request('decision.answer', { id, answer: 'Red' }))
  })
  const { events } = await say('a', async function* ({ ask, log }) {
    yield { type: 'tool.started', id: '1', kind: 'command', title: 'npm run build' }
    await pause()
    yield { type: 'tool.finished', id: '1', ok: true }
    yield* says(await ask({ title: 'Which colour?', detail: null, options: [], multiple: false }))
    log('never read')
  })
  expect(events.at(-1)).toEqual({ type: 'turn.finished' })
  expect(noticesIn(events)).toEqual([])
  // Output of the CLI that is no event counts as a sign of life.
  await say('b', async function* ({ log }) {
    for (let n = 0; n < 10; n++) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      log('thinking')
    }
    yield* says('ok')
  })
  expect(inputs).toHaveLength(2)
})

test('the work goes on when the notes cannot be written', async () => {
  const { dataDir, task } = await setup()
  rmSync(join(dataDir, 'context'), { recursive: true, force: true })
  writeFileSync(join(dataDir, 'context'), 'not a folder')
  const { say } = await task('Login')
  const { events, input } = await say('a')
  expect(events.at(-1)).toEqual({ type: 'turn.finished' })
  expect(noticesIn(events)[0]).toContain('could not be written')
  expect(input.instructions).not.toContain('brief.md')
})

test('an agent whose turn was stopped hears who stopped it, and never that the user did what another agent did', () => {
  const turn = { status: 'stopped' } as Parameters<typeof cutOff>[1]
  const command: TurnEvent = { type: 'tool.started', id: 'a', kind: 'command', title: 'npm run migrate' }
  const said = (more: object = {}) => cutOff('Your', turn, [command, { type: 'turn.stopped', by: 'user', ...more }])
  expect(said()).toContain('Your last turn was cut off by the user.')
  expect(said({ byTask: true })).toContain('Your last turn was cut off by the agent of another task.')
  expect(said({ byTask: true, byBot: true })).toContain('Your last turn was cut off by Vecdo Bot.')
})
