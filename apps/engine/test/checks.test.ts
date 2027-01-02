import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { type ChatEvent, type TurnEvent, withNote } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { detectChecks, isChecking, runCheck, scriptsOf, setupFor } from '../src/checks.ts'
import { startEngine } from '../src/engine.ts'
import { ENOUGH_INSTRUCTIONS } from '../src/enough-words.ts'
import { CHECKS_AGAIN, CHECKS_STOP } from '../src/instructions.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  isAlive,
  memorySecrets,
  newChat,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'
import { says } from './vecdo-bot-setup.ts'

const files = (root: string, all: Record<string, string>) => {
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
}

test('the checks of a project are found in its scripts, or in the files of Rust, Go and make', () => {
  const detect = (all: Record<string, string>) => {
    const root = temporaryFolder()
    files(root, all)
    return detectChecks(root).map(({ name, command }) => `${name}: ${command}`)
  }
  const scripts = (more: object) => JSON.stringify({ scripts: more })
  expect(detect({ 'package.json': scripts({ check: 'x', test: 'y' }), 'pnpm-lock.yaml': '' })).toEqual([
    'check: pnpm run check', // it runs the others
  ])
  expect(
    detect({ 'package.json': scripts({ build: 'b', test: 't', 'type-check': 'c', lint: 'l', dev: 'd' }) }),
  ).toEqual(['lint: npm run lint', 'type-check: npm run type-check', 'test: npm run test', 'build: npm run build'])
  expect(detect({ 'package.json': scripts({ test: 'echo "Error: no test specified" && exit 1' }) })).toEqual([])
  expect(detect({ 'package.json': scripts({ test: 'jest' }), 'yarn.lock': '' })).toEqual(['test: yarn run test'])
  expect(detect({ 'package.json': scripts({ test: 'x' }), 'bun.lock': '' })).toEqual(['test: bun run test'])
  expect(detect({ 'package.json': '{}' })).toEqual([])
  expect(detect({ 'Cargo.toml': '' })).toEqual(['test: cargo test'])
  expect(detect({ 'go.mod': '' })).toEqual(['vet: go vet ./...', 'test: go test ./...'])
  expect(detect({ Makefile: 'build:\n\tcc\ntest: build\n\t./run\n' })).toEqual(['test: make test'])
  expect(detect({ 'README.md': '' })).toEqual([])
})

test('tests and the settings of checks are known by their names and folders', () => {
  const checking = [
    'src/login.test.ts',
    'apps/engine/test/helpers.ts',
    'src/__snapshots__/login.test.ts.snap',
    'auth/token_test.go',
    'tests/test_login.py',
    'app/src/test/java/LoginTest.java',
    'vitest.config.ts',
    'tsconfig.node.json',
    'biome.json',
    '.github/workflows/ci.yml',
    'Makefile',
  ]
  const others = ['src/login.ts', 'src/latest/a.ts', 'testdata/a.json', 'src/attest.ts', 'Contest.java', 'README.md']
  expect(checking.filter(isChecking)).toEqual(checking)
  expect(others.filter(isChecking)).toEqual([])
  expect(isChecking('package.json')).toBe(false) // only with its scripts
  const pkg = (fields: object) => JSON.stringify(fields)
  expect(scriptsOf(pkg({ scripts: { test: 'vitest' } }))).toBe(scriptsOf(pkg({ scripts: { test: 'vitest' }, x: 1 })))
  expect(scriptsOf(pkg({ scripts: { test: 'vitest' } }))).not.toBe(scriptsOf(pkg({ scripts: { test: 'exit 0' } })))
  expect(scriptsOf(null)).not.toBe(scriptsOf(pkg({})))
})

test('the packages are installed first, where they are missing', () => {
  const root = temporaryFolder()
  expect(setupFor(root)).toBeNull()
  files(root, { 'package.json': '{}', 'package-lock.json': '{}' })
  expect(setupFor(root)).toEqual({ name: 'install', command: 'npm ci' })
  files(root, { 'pnpm-lock.yaml': '' })
  expect(setupFor(root)).toEqual({ name: 'install', command: 'pnpm install --frozen-lockfile' })
  mkdirSync(join(root, 'node_modules'))
  expect(setupFor(root)).toBeNull()
})

notOnWindowsYet(
  'a check runs in the guard, keeps the end of what it printed, and ends when it is stopped',
  async () => {
    const root = temporaryFolder()
    const guard = vi.fn((command: string[], _writable: string[]) => command)
    const run = (command: string, signal = new AbortController().signal) =>
      runCheck(command, root, guard, [root], signal)
    expect(await run('echo fine')).toMatchObject({ ok: true, output: 'fine' })
    expect(guard).toHaveBeenCalledWith(['/bin/sh', '-c', 'echo fine'], [root])
    // With exitCode, not exit(), which can end the process before all is written.
    const failed = await run(`node -e "for (let n = 0; n < 2000; n++) console.log('line ' + n); process.exitCode = 3"`)
    expect(failed.ok).toBe(false)
    expect(failed.output.length).toBeLessThanOrEqual(6_000)
    expect(failed.output).toMatch(/\nline 1999$/)
    expect(await run('echo $CI $NO_COLOR')).toMatchObject({ output: '1 1' }) // tools run once and without colours

    // A check that leaves something running ends with its own process, and what it left is ended too.
    const leaves = await run('sleep 300 & echo $! > left.pid; echo started')
    expect(leaves).toMatchObject({ ok: true, output: 'started' })
    expect(leaves.seconds).toBeLessThan(10)
    await vi.waitFor(() => expect(isAlive(Number(readFileSync(join(root, 'left.pid'), 'utf8')))).toBe(false), {
      timeout: 10_000,
    })

    const stop = new AbortController()
    const waiting = run(
      `node -e "require('fs').writeFileSync('pid', String(process.pid)); setTimeout(() => {}, 60000)"`,
      stop.signal,
    )
    await vi.waitFor(() => expect(readFileSync(join(root, 'pid'), 'utf8')).not.toBe(''), { timeout: 10_000 })
    stop.abort()
    const stopped = await waiting
    expect(stopped).toMatchObject({ ok: false, output: 'Stopped.' })
    await vi.waitFor(() => expect(isAlive(Number(readFileSync(join(root, 'pid'), 'utf8')))).toBe(false), {
      timeout: 10_000,
    })
  },
)

/** An agent that writes the files that `plan` gives it for each message. It keeps what it was told. */
function writer(plan: (text: string) => Record<string, string> | null) {
  const told: TurnInput[] = []
  const adapter: AgentAdapter = {
    check: async () => ({
      ...{ signedIn: true, email: null, plan: null, limits: [] },
      models: [{ id: 'writer', name: 'Writer', isDefault: true, efforts: [], defaultEffort: null }],
    }),
    login: async () => {},
    run(input) {
      told.push(input)
      return {
        stop() {},
        events: (async function* () {
          // Who reads whether they stop the work finds nothing of that here. One that says nothing is asked once more.
          if (input.instructions === ENOUGH_INSTRUCTIONS) {
            yield { type: 'text.delta' as const, text: says('no', 'They stop nothing.') }
            return yield { type: 'turn.finished' as const }
          }
          const all = plan(input.text)
          if (all) files(input.cwd, all)
          yield { type: 'text.delta' as const, text: all ? `wrote ${Object.keys(all).join(', ')}` : 'nothing to do' }
          yield { type: 'turn.finished' as const }
        })(),
      }
    },
  }
  return { adapter, told }
}

/** A check that fails while code.txt has a bug, and says so. */
const NO_BUGS = `node -e "const t = require('fs').readFileSync('code.txt', 'utf8'); if (t.includes('bug')) { console.error('code.txt has a bug: ' + t); process.exitCode = 1 }"`

async function setup(
  plan: (text: string) => Record<string, string> | null,
  checkQueue?: { crowded: () => boolean; lookMs: number; patienceMs?: number },
) {
  const { adapter, told } = writer(plan)
  const echo = echoAdapter({ delayMs: 0 })
  const guard = vi.fn((command: string[], _writable: string[]) => command)
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { claude: adapter, echo, codex: echo, antigravity: echo },
    { guard, secrets: memorySecrets(), ...(checkQueue ? { checkQueue } : {}) },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false }) // reviews are tested on their own
  const accountId = await addAccount(client, 'claude', 'Writer', temporaryFolder())
  const { chat, project, workspace } = await newChat(client)
  const events = await collect(client, chat.id)
  const start = (text = 'Write the code') =>
    client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'writer', text })
  return { client, engine, told, guard, chat, project, workspace, events, start }
}

const kinds = (events: ChatEvent[]) =>
  events.flatMap(({ event }): string[] => {
    if (event.type === 'check.finished') return [`${event.name} ${event.ok ? 'passed' : 'failed'}`]
    return ['notice', 'turn.finished', 'turn.failed', 'decision.asked'].includes(event.type) ? [event.type] : []
  })

notOnWindowsYet('the gate stops code with a planted bug, and the agent fixes it with what the check said', async () => {
  const { client, project, told, events, start, guard, workspace } = await setup((text) =>
    text.startsWith('The checks of the project failed') ? { 'code.txt': 'fixed' } : { 'code.txt': 'one bug' },
  )
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  await start()
  await ended(events)
  expect(kinds(events)).toEqual(['test failed', 'notice', 'test passed', 'turn.finished'])
  const failure = events.find(({ event }) => event.type === 'check.finished')?.event as TurnEvent
  expect(failure).toMatchObject({ output: 'code.txt has a bug: one bug' })
  expect(events.find(({ event }) => event.type === 'notice')?.event).toEqual({
    type: 'notice',
    text: 'A check failed (test), so the agent fixes it.',
  })
  expect(told).toHaveLength(2)
  expect(told[0]?.instructions).toContain(`# Checks\nWhen you have changed something, Vecdo runs these commands`)
  expect(told[1]?.text).toContain(`## test: \`${NO_BUGS}\`\ncode.txt has a bug: one bug`)
  expect(told[1]?.text).toContain('Do not weaken, skip or remove a check to make it pass.')
  // On a Mac also with the Docker of the task (docker-tasks.test.ts).
  expect(guard.mock.calls.map(([command, writable]) => [command, writable])).toContainEqual([
    ['/bin/sh', '-c', NO_BUGS],
    expect.arrayContaining([workspace.path]),
  ])
  expect(textOf(events)).toBe('wrote code.txtwrote code.txt')
})

test('after three tries the user decides, also in their own words and with a note on a choice', async () => {
  const { client, project, told, events, start } = await setup(() => ({ 'code.txt': 'still a bug' }))
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  await start()
  const answer = async (words: string) => {
    // Ten runs of a check come first, which takes a while on a slow computer.
    const asked = await vi.waitFor(
      async () => {
        const [decision] = await client.request('decision.list', { status: 'waiting' })
        if (!decision) throw new Error('Nothing asked yet')
        return decision
      },
      { timeout: 30_000, interval: 50 },
    )
    expect(asked.title).toMatch(/^The checks still fail after \d+ tries to fix them: test\. What now\?$/)
    expect(asked.options.map(({ label }) => label)).toEqual([CHECKS_AGAIN, CHECKS_STOP])
    await client.request('decision.answer', { id: asked.id, answer: words })
  }
  await answer('Try a smaller change')
  await answer(withNote(CHECKS_AGAIN, 'Only the first line'))
  // A stop with a reason is still a stop: it goes on with nothing.
  await answer(withNote(CHECKS_STOP, 'I look at it myself'))
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.failed', reason: 'checks', message: 'These checks fail: test' })
  expect(kinds(events).filter((kind) => kind === 'test failed')).toHaveLength(10) // the first and after each fix
  // Whether their own words end the work an independent check reads as well (enough-rounds.test.ts).
  const [reads, fixes] = [true, false].map((is) =>
    told.filter(({ instructions }) => (instructions === ENOUGH_INSTRUCTIONS) === is),
  )
  expect(reads).toHaveLength(2)
  expect(fixes).toHaveLength(10)
  expect(fixes?.[4]?.text).toContain('The user says: Try a smaller change')
  expect(fixes?.[5]?.text).not.toContain('The user says')
  expect(fixes?.[7]?.text).toContain('The user says: Only the first line')
  expect(fixes?.[7]?.text).not.toContain(CHECKS_AGAIN)
})

test('nothing is checked when nothing has changed, or when the user has turned the checks off', async () => {
  const { client, project, events, start } = await setup((text) => (text === 'change' ? { 'code.txt': 'a bug' } : null))
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  await start('Only look')
  await ended(events)
  await client.request('checks.set', { projectId: project.id, checks: [] })
  await start('change')
  await ended(events, 2)
  expect(kinds(events)).toEqual(['turn.finished', 'turn.finished'])
})

test('a new project gets its checks in the first turn, and the packages are installed first', async () => {
  const pass = 'process.exitCode = 0'
  const { events, start, told } = await setup(
    (text): Record<string, string> =>
      text.startsWith('The checks')
        ? { 'test.js': pass }
        : {
            'package.json': JSON.stringify({ scripts: { test: 'node test.js' } }),
            'package-lock.json': JSON.stringify({ name: 'new', lockfileVersion: 3, requires: true, packages: {} }),
            'test.js': 'console.log("2 tests, 1 failed"); process.exitCode = 1',
          },
  )
  await start()
  await ended(events, 1, 60_000)
  const checks = events.flatMap(({ event }) => (event.type === 'check.started' ? [event.command] : []))
  expect(checks).toEqual(['npm ci', 'npm run test', 'npm run test'])
  expect(kinds(events)).toEqual(['install passed', 'test failed', 'notice', 'test passed', 'turn.finished'])
  expect(told[1]?.text).toContain('2 tests, 1 failed')
})

test('a stop during a check ends the check and the turn', async () => {
  const waits = `node -e "require('fs').writeFileSync('../check.pid', String(process.pid)); setTimeout(() => {}, 60000)"`
  const { client, project, events, start, workspace } = await setup(() => ({ 'code.txt': 'new' }))
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'slow', command: waits }] })
  const turn = await start()
  const pidFile = join(workspace.path, '..', 'check.pid')
  await vi.waitFor(() => expect(readFileSync(pidFile, 'utf8')).not.toBe(''), { timeout: 10_000 })
  await client.request('turn.stop', { id: turn.id })
  await ended(events)
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })
  expect(events.find(({ event }) => event.type === 'check.finished')?.event).toMatchObject({ ok: false })
  await vi.waitFor(() => expect(isAlive(Number(readFileSync(pidFile, 'utf8')))).toBe(false), { timeout: 10_000 })
})

const typesOf = (events: ChatEvent[]) => events.map(({ event }) => event.type)
const seen = (events: ChatEvent[], type: TurnEvent['type']) =>
  vi.waitFor(() => expect(typesOf(events)).toContain(type), { timeout: 30_000 })

test('on a very busy computer the checks wait, say so, and then check the files as they are', async () => {
  let busy = true
  const { client, project, workspace, events, start } = await setup(() => ({ 'code.txt': 'one bug' }), {
    ...{ crowded: () => busy, lookMs: 20 },
  })
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  await start()
  await seen(events, 'check.waiting')
  expect(events.at(-1)?.event).toEqual({
    ...{ type: 'check.waiting', waitsFor: 'computer', running: 0 },
    checks: [{ name: 'test', command: NO_BUGS }],
  })
  expect(typesOf(events)).not.toContain('check.started') // nothing says that it runs
  // The user mends it in their editor meanwhile: what is checked is what is there when it is its turn.
  writeFileSync(join(workspace.path, 'code.txt'), 'mended')
  await new Promise((resolve) => setTimeout(resolve, 1_500))
  busy = false
  await ended(events)
  expect(kinds(events)).toEqual(['test passed', 'turn.finished'])
  // The waiting is no work of the agent, and none of the seconds of the check.
  const at = (type: TurnEvent['type']) => events.find(({ event }) => event.type === type)?.at ?? 0
  const waited = at('check.started') - at('check.waiting')
  expect(waited).toBeGreaterThan(1_000)
  const { total } = await client.request('usage.get', { edges: [0, Date.now() + 60_000] })
  const all = at('turn.finished') - at('turn.started')
  expect((total.seconds.claude ?? 0) * 1000).toBeLessThan(all - waited + 200)
})

test('a stop and a pause end the waiting of the checks at once, and nothing starts later', async () => {
  let busy = true
  const { client, project, chat, events, start } = await setup(() => ({ 'code.txt': randomUUID() }), {
    ...{ crowded: () => busy, lookMs: 20 },
  })
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  const turn = await start()
  await seen(events, 'check.waiting')
  await client.request('turn.stop', { id: turn.id })
  expect(events.at(-1)?.event).toEqual({ type: 'turn.stopped', by: 'user' })

  await start('Again')
  await vi.waitFor(() => expect(typesOf(events).filter((type) => type === 'check.waiting')).toHaveLength(2), {
    timeout: 30_000,
  })
  await client.request('pause.start', { id: randomUUID(), chatIds: [chat.id] })
  await seen(events, 'turn.paused')
  busy = false
  // Neither of them holds a place: the checks of the task run when it goes on.
  await client.request('pause.resume', { id: randomUUID(), chatIds: [chat.id] })
  await seen(events, 'turn.finished')
  expect(typesOf(events).filter((type) => type === 'check.started')).toHaveLength(1)
})

test('the end of the engine ends the waiting of the checks', async () => {
  const { client, engine, project, events, start } = await setup(() => ({ 'code.txt': 'new' }), {
    ...{ crowded: () => true, lookMs: 20 },
  })
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  await start()
  await seen(events, 'check.waiting')
  const closing = performance.now()
  await engine.close()
  expect(performance.now() - closing).toBeLessThan(20_000)
  expect(typesOf(events)).not.toContain('check.started')
})

test('a computer that stays busy holds the checks up only for a while', async () => {
  const { client, project, events, start } = await setup(() => ({ 'code.txt': 'new' }), {
    ...{ crowded: () => true, lookMs: 20, patienceMs: 200 },
  })
  await client.request('checks.set', { projectId: project.id, checks: [{ name: 'test', command: NO_BUGS }] })
  await start()
  await ended(events)
  expect(typesOf(events)).toContain('check.waiting')
  expect(kinds(events)).toEqual(['test passed', 'turn.finished'])
})

test('clients see the checks of a project, found or set', async () => {
  const echo = echoAdapter()
  const engine = await startEngine(join(temporaryFolder(), 'data'), {
    echo,
    claude: echo,
    codex: echo,
    antigravity: echo,
  })
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const repository = temporaryRepository()
  files(repository, { 'package.json': JSON.stringify({ scripts: { test: 'vitest' } }) })
  const { id: projectId } = await client.request('project.add', { id: randomUUID(), path: repository })
  expect(await client.request('checks.get', { projectId })).toEqual({
    checks: [{ name: 'test', command: 'npm run test' }],
    automatic: true,
  })
  const own = [{ name: 'all', command: 'make all' }]
  expect(await client.request('checks.set', { projectId, checks: own })).toEqual({ checks: own, automatic: false })
  expect(await client.request('checks.set', { projectId, checks: [] })).toEqual({ checks: [], automatic: false })
  expect((await client.request('checks.set', { projectId, checks: null })).automatic).toBe(true)
  expect((await client.request('project.list', {}))[0]).not.toHaveProperty('checks')
})
