import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  type AgentEvent,
  type ChatEvent,
  type Delivered,
  type Located,
  MOST_DELIVERED,
  RequestError,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Attachments, SHOWN_BYTES } from '../src/attachments.ts'
import { Delivery, HANDED_BYTES } from '../src/delivered.ts'
import { startEngine } from '../src/engine.ts'
import { type Guard, macGuard } from '../src/guard.ts'
import type { Store } from '../src/store.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

// What an agent hands over at the end of an answer, as the owner asked on 2026-12-10: the agent names it in its status,
// and the engine looks at each thing and stores what it found, so that every client shows it in the last message.

const status = (deliver: unknown) =>
  `It is ready.\n\n\`\`\`vecdo-status\n${JSON.stringify({ done: { title: 'Done', items: ['The guide'] }, deliver })}\n\`\`\``
const tool = (name: string, args: object) => `tool ${name} ${JSON.stringify(args)}`
const delivered = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'delivered' ? [event] : [])).at(-1) ?? null

/** What an agent does in a run, when a test says it itself. `stopped` ends when the run is stopped. */
type Script = (input: TurnInput, stopped: Promise<void>) => AsyncGenerator<AgentEvent>

/**
 * An engine with the echo agent, which repeats what it is told, and uses a tool of the hub with "tool <name>
 * <arguments>". With `agent.script`, the agent does what the test says instead, once for each of its runs.
 */
async function setup(guard: Guard = (command) => command) {
  const data = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const agent: { script: Script | null } = { script: null }
  const adapter: AgentAdapter = {
    ...echo,
    run(input) {
      if (!agent.script) return echo.run(input)
      let stop = () => {}
      const stopped = new Promise<void>((done) => (stop = done))
      return { events: agent.script(input, stopped), stop }
    },
  }
  const engine = await startEngine(
    data,
    { echo: adapter, claude: adapter, codex: adapter, antigravity: adapter },
    { secrets: memorySecrets(), guard },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Guide' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Guide' })
  const events = await collect(client, chat.id)
  let turns = 0
  /** Starts a turn, and gives its id. */
  const start = async (text: string) => {
    const id = randomUUID()
    await client.request('turn.start', { id, chatId: chat.id, accountId, model: 'echo', text })
    return id
  }
  /** Says something and waits for the end of the turn. Gives what came in it. */
  const say = async (text: string) => {
    const from = events.length
    await start(text)
    await ended(events, ++turns)
    return events.slice(from)
  }
  return { client, project, workspace, events, agent, data, start, say }
}

test('what the agent names in its status is looked at and stored with its answer: a file, an address, a page, a folder', async () => {
  const { client, workspace, say } = await setup()
  const folder = workspace.path
  mkdirSync(join(folder, 'docs', 'shots'), { recursive: true })
  writeFileSync(join(folder, 'docs', 'guide.pdf'), '%PDF-1.7 the guide')
  await say(tool('show_artifact', { title: 'Guide outline', name: 'guide-outline', markdown: '# Outline' }))

  const turn = await say(
    status({
      title: 'ဖိုင်နဲ့ link များ',
      items: [
        { file: 'docs/guide.pdf', title: 'လမ်းညွှန်၊ ၁၈ မျက်နှာ' },
        { link: 'https://github.com/acme/shop-app/pull/31', title: 'Pull request #31' },
        { page: 'guide-outline', title: 'An outline' },
        { file: 'docs/shots' },
        { file: 'docs/gone.pdf', title: 'Never made' },
      ],
    }),
  )
  const event = delivered(turn)
  expect(event).toMatchObject({
    title: 'ဖိုင်နဲ့ link များ',
    items: [
      {
        kind: 'file',
        file: { name: 'guide.pdf', mediaType: 'application/pdf', size: 18 },
        from: join(folder, 'docs', 'guide.pdf'),
        title: 'လမ်းညွှန်၊ ၁၈ မျက်နှာ',
      },
      { kind: 'link', url: 'https://github.com/acme/shop-app/pull/31', title: 'Pull request #31' },
      // A page has the title it was shown with.
      { kind: 'page', name: 'guide-outline', title: 'Guide outline', artifactKind: 'markdown' },
      { kind: 'folder', from: join(folder, 'docs', 'shots'), title: null },
      // What is not there stays in the list as the agent wrote it, so that the user sees it.
      { kind: 'missing', named: 'docs/gone.pdf', title: 'Never made' },
    ],
  })
  // With the answer, before the end of the turn, whose checks and review may take long.
  const types = turn.map(({ event: each }) => each.type)
  expect(types.indexOf('delivered')).toBeGreaterThan(types.lastIndexOf('text.delta'))
  expect(types.indexOf('delivered')).toBeLessThan(types.indexOf('turn.finished'))
  // The chat keeps a copy, which every client reads like a file that was shown.
  const [file] = event?.items ?? []
  if (file?.kind !== 'file') throw new Error('No file')
  expect(await client.request('attachment.read', { id: file.file.id })).toMatchObject({
    name: 'guide.pdf',
    data: Buffer.from('%PDF-1.7 the guide').toString('base64'),
  })
})

// Agents read the kept files where they are, so a copy of the key of the engine there would open it to them.
test.runIf(process.platform === 'darwin')(
  'nothing that the data guard closes to agents is handed over, like the key of the engine, also behind a link',
  async () => {
    const { workspace, data, say } = await setup(macGuard)
    const folder = workspace.path
    const key = join(data, 'engine.json')
    const login = join(data, 'accounts', 'another', 'auth.json')
    mkdirSync(dirname(login), { recursive: true })
    writeFileSync(login, '{"tokens":"of another account"}')
    // The engine itself reads its key: only the guard keeps it from what agents get.
    expect(statSync(key).isFile()).toBe(true)
    symlinkSync(key, join(folder, 'notes.json'))
    writeFileSync(join(folder, 'report.txt'), 'the result')
    const turn = await say(
      status({ items: [{ file: key }, { file: 'notes.json' }, { file: login }, { file: 'report.txt' }] }),
    )
    expect(delivered(turn)?.items).toMatchObject([
      { kind: 'missing', named: key },
      { kind: 'missing', named: 'notes.json' },
      { kind: 'missing', named: login },
      { kind: 'file', file: { name: 'report.txt', size: 10 }, from: join(folder, 'report.txt') },
    ])
    // Only the report is where agents read the kept files.
    expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)
    // Handed over again, unchanged: compared in the guard, and kept once. The key is compared with nothing.
    const again = await say(status({ items: [{ file: 'report.txt' }, { file: 'notes.json' }] }))
    expect(delivered(again)?.items).toMatchObject([
      { kind: 'file', file: { name: 'report.txt' } },
      { kind: 'missing', named: 'notes.json' },
    ])
    expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)
  },
)

test('when the agent names nothing, the list is what the turn showed, and without either there is none', async () => {
  const { workspace, say } = await setup()
  writeFileSync(join(workspace.path, 'result.png'), 'a picture')
  const turn = await say(tool('show_file', { path: 'result.png', title: 'The result' }))
  const shown = turn.flatMap(({ event }) => (event.type === 'file.shown' ? [event] : []))[0]
  expect(delivered(turn)).toEqual({
    type: 'delivered',
    title: null,
    items: [{ kind: 'file', file: shown?.file, from: join(workspace.path, 'result.png'), title: 'The result' }],
  })
  expect(delivered(await say('Only words, and nothing shown.'))).toBeNull()
  // What an earlier turn showed is not handed over again.
  expect(delivered(await say('Still only words.'))).toBeNull()
})

const types = (events: ChatEvent[]) => events.map(({ event }) => event.type)
const handedOver = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'delivered' ? [event.items.map((item) => nameIn(item))] : []))
const nameIn = (item: Delivered) =>
  item.kind === 'file'
    ? item.file.name
    : item.kind === 'link'
      ? item.url
      : item.kind === 'missing'
        ? item.named
        : item.kind

test('each answer of a turn hands over its own: the one before a check that fails, and the one after the fix', async () => {
  const { client, project, workspace, agent, say } = await setup()
  // The check passes once the agent has fixed it.
  await client.request('checks.set', {
    projectId: project.id,
    checks: [{ name: 'test', command: 'test -f fixed.txt' }],
  })
  let runs = 0
  const answers = [status(['report.txt']), 'That check passes now, and nothing else changed.', status(['fixed.txt'])]
  agent.script = async function* () {
    const run = runs++
    writeFileSync(join(workspace.path, run === 0 ? 'report.txt' : 'fixed.txt'), 'made')
    yield { type: 'tool.started', id: `write-${run}`, kind: 'edit', title: 'a file' }
    yield { type: 'tool.finished', id: `write-${run}`, ok: true }
    yield { type: 'text.delta', text: answers[run] ?? '' }
    yield { type: 'turn.finished' }
  }
  const turn = await say('Write the report')
  // The first answer hands over its file before the check runs. The second, in words alone, hands over nothing: not the
  // list of the first again, and not nothing because the two answers ran together.
  expect(handedOver(turn)).toEqual([['report.txt']])
  const kinds = types(turn)
  expect(kinds.indexOf('delivered')).toBeLessThan(kinds.indexOf('check.started'))
  expect(turn.at(-1)?.event.type).toBe('turn.finished')

  // A turn whose second answer has a status of its own: each list is its own.
  runs = 2
  answers.splice(0, 3, ...[status(['report.txt']), status(['fixed.txt', 'https://example.com/pull/7'])])
  await client.request('checks.set', {
    projectId: project.id,
    checks: [{ name: 'test', command: 'test -f again.txt' }],
  })
  agent.script = async function* () {
    const run = runs++ - 2
    writeFileSync(join(workspace.path, run === 0 ? 'more.txt' : 'again.txt'), 'made')
    yield { type: 'tool.started', id: `more-${run}`, kind: 'edit', title: 'a file' }
    yield { type: 'tool.finished', id: `more-${run}`, ok: true }
    yield { type: 'text.delta', text: answers[run] ?? '' }
    yield { type: 'turn.finished' }
  }
  expect(handedOver(await say('Go on'))).toEqual([['report.txt'], ['fixed.txt', 'https://example.com/pull/7']])
})

test('an answer that ends while its jobs still run hands over at once, also when the turn is stopped while it waits', async () => {
  const { client, workspace, events, agent, start } = await setup()
  writeFileSync(join(workspace.path, 'report.txt'), 'made')
  const jobs = [{ id: 'ci', title: 'Watching the checks of the pull request', since: Date.now() }]
  let ended = false
  agent.script = async function* (_input, stopped) {
    yield { type: 'text.delta', text: status(['report.txt', { link: 'https://example.com/pull/31' }]) }
    yield { type: 'jobs', jobs, waiting: true }
    // The job runs until the test ends it, or the turn is stopped, which ends the agent like a CLI that is ended.
    const over = vi.waitFor(() => expect(ended).toBe(true), { timeout: 20_000, interval: 20 })
    if ((await Promise.race([stopped.then(() => 'stopped'), over.then(() => 'over')])) === 'stopped') return
    yield { type: 'jobs', jobs: [], waiting: false }
    yield { type: 'text.delta', text: '\n\nThe checks are green.' }
    yield { type: 'turn.finished' }
  }
  await start('Open the pull request and watch it')
  // While the job runs, the list is there already.
  await vi.waitFor(() => expect(handedOver(events)).toEqual([['report.txt', 'https://example.com/pull/31']]), {
    timeout: 20_000,
  })
  expect(types(events)).not.toContain('turn.finished')
  ended = true
  await vi.waitFor(() => expect(types(events)).toContain('turn.finished'), { timeout: 20_000 })
  // What it said after the job hands over nothing new, and not the same list again.
  expect(handedOver(events)).toHaveLength(1)

  // Stopped while it waits: what the answer handed over stays.
  ended = false
  const from = events.length
  const id = await start('Watch it again')
  await vi.waitFor(() => expect(handedOver(events.slice(from))).toHaveLength(1), { timeout: 20_000 })
  await client.request('turn.stop', { id })
  await vi.waitFor(() => expect(types(events.slice(from))).toContain('turn.stopped'), { timeout: 20_000 })
  expect(handedOver(events.slice(from))).toEqual([['report.txt', 'https://example.com/pull/31']])
})

test('a file that is handed over again in a later turn is kept once, until it changes', async () => {
  const { workspace, say } = await setup()
  const report = join(workspace.path, 'report.pdf')
  writeFileSync(report, 'the report')
  const first = delivered(await say(status(['report.pdf'])))?.items[0]
  const second = delivered(await say(status([{ file: 'report.pdf', title: 'Again' }])))?.items[0]
  if (first?.kind !== 'file' || second?.kind !== 'file') throw new Error('No file')
  expect(second).toEqual({ ...first, title: 'Again' })
  writeFileSync(report, 'the report, with one more page')
  const third = delivered(await say(status(['report.pdf'])))?.items[0]
  expect(third).toMatchObject({ kind: 'file', file: { size: 30 } })
  expect(third?.kind === 'file' && third.file.id).not.toBe(first.file.id)
})

test('the agent decides what it hands over: a list that it left empty stays empty, whatever the turn showed', async () => {
  const shown = (deliver?: unknown): TurnEvent[] => [
    { type: 'artifact', name: 'plan', title: 'Plan', kind: 'html' },
    says(deliver === undefined ? 'Checked, with a status that names nothing.' : status(deliver)),
  ]
  expect(await alone(shown([])).items()).toEqual([])
  expect(await alone(shown({ title: 'Files', items: [] })).items()).toEqual([])
  // A status without the part, like one of a chat from before it, and an answer without a status: what the turn showed.
  const page = { kind: 'page', name: 'plan', title: 'Plan', artifactKind: 'html' }
  expect(await alone(shown()).items()).toEqual([page])
  const old = `Done.\n\n\`\`\`vecdo-status\n${JSON.stringify({ done: ['It works'] })}\n\`\`\``
  expect(await alone([shown()[0] as TurnEvent, says(old)]).items()).toEqual([page])
})

/** A turn of its own, with the events given, for a look at one answer without an engine. */
function alone(
  events: TurnEvent[],
  artifacts: { name: string; title: string; kind: 'html' | 'markdown' }[] = [],
  earlier: TurnEvent[] = [],
) {
  const folder = temporaryFolder()
  const root = join(temporaryFolder(), 'attachments')
  const attachments = new Attachments(root)
  const stored: TurnEvent[] = []
  const turn = { id: 't1', chatId: 'c1' } as Turn
  const store = {
    readTurn: () => events,
    keptOf: () =>
      [...earlier, ...events].flatMap((event) =>
        event.type === 'file.shown' && event.from ? [{ file: event.file, from: event.from }] : [],
      ),
    getChat: () => ({ workspaceId: 'w1' }),
    getWorkspace: () => ({ projectId: 'p1', path: folder }),
    append: (_turn: Turn, event: TurnEvent) => void stored.push(event),
  } as unknown as Store
  /** Like the engine: a path of the task, or a whole one, that is there. */
  const locate = async (_id: string, paths: string[]): Promise<(Located | null)[]> =>
    paths.map((path) => {
      const disk = isAbsolute(path) ? path : resolve(folder, path)
      const found = statSync(disk, { throwIfNoEntry: false })
      return found ? { kind: found.isDirectory() ? 'folder' : 'file', disk, task: null } : null
    })
  const context = { listArtifacts: () => artifacts.map((page) => ({ ...page, chatId: 'c1', at: 0 })) }
  const delivery = new Delivery({ store, attachments, workspaces: { locate }, context })
  const items = async (): Promise<Delivered[]> => {
    await delivery.note(turn)
    const last = stored.at(-1)
    return last?.type === 'delivered' ? last.items : []
  }
  return { folder, root, attachments, delivery, turn, stored, items }
}
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })

test('a file that the turn showed and that has not changed since is not kept twice; a changed one is', async () => {
  const events: TurnEvent[] = []
  const { folder, attachments, items } = alone(events)
  const report = join(folder, 'report.pdf')
  writeFileSync(report, 'the report')
  const { path: _path, ...kept } = await attachments.keepFile(report)
  events.push(
    { type: 'tool.started', id: 'a', kind: 'other', title: 'show_file' },
    { type: 'file.shown', file: kept, title: 'A report', from: report },
    { type: 'tool.finished', id: 'a', ok: true },
    says(status([{ file: 'report.pdf' }])),
  )
  // The same copy, with what the agent said of it when it showed it.
  expect(await items()).toEqual([{ kind: 'file', file: kept, from: report, title: 'A report' }])
  writeFileSync(report, 'the report, now longer')
  const [again] = await items()
  expect(again).toMatchObject({ kind: 'file', file: { name: 'report.pdf', size: 22 }, from: report })
  expect(again?.kind === 'file' && again.file.id).not.toBe(kept.id)
})

test('a file that an earlier turn of the chat kept and that has not changed since is not kept again', async () => {
  const earlier: TurnEvent[] = []
  const { folder, attachments, items } = alone(
    [says(status([{ file: 'report.pdf', title: 'The report' }]))],
    [],
    earlier,
  )
  const report = join(folder, 'report.pdf')
  writeFileSync(report, 'the report')
  const { path: _path, ...kept } = await attachments.keepFile(report)
  earlier.push({ type: 'file.shown', file: kept, title: 'Shown in a turn before', from: report })
  // The words of now, not those of the turn before.
  expect(await items()).toEqual([{ kind: 'file', file: kept, from: report, title: 'The report' }])
})

test('a file larger than a chat keeps only shows in Finder, and one that may not be kept is not handed over', async () => {
  const { folder, attachments, items } = alone([says(status(['demo.mov', 'key.json', 'small.txt']))])
  for (const name of ['key.json', 'small.txt']) writeFileSync(join(folder, name), name)
  // A file of 50 MB and one byte, with nothing in it.
  writeFileSync(join(folder, 'demo.mov'), '')
  truncateSync(join(folder, 'demo.mov'), SHOWN_BYTES + 1)
  const keep = attachments.keepFile.bind(attachments)
  attachments.keepFile = async (path: string) => {
    if (basename(path) === 'key.json') throw new RequestError('invalid', 'Vecdo does not show key.json')
    return keep(path)
  }
  expect(await items()).toMatchObject([
    { kind: 'large', name: 'demo.mov', size: SHOWN_BYTES + 1, from: join(folder, 'demo.mov'), title: null },
    // As the agent wrote it.
    { kind: 'missing', named: 'key.json' },
    { kind: 'file', file: { name: 'small.txt' } },
  ])
})

test('one answer brings at most 100 MB of copies into the chat: what comes after only shows in Finder', async () => {
  const names = ['one.bin', 'two.bin', 'three.bin', 'small.txt']
  const { folder, items } = alone([says(status(names))])
  const each = 40 * 1024 * 1024
  for (const name of names.slice(0, 3)) {
    writeFileSync(join(folder, name), '')
    truncateSync(join(folder, name), each)
  }
  writeFileSync(join(folder, 'small.txt'), 'small')
  expect(each * 3).toBeGreaterThan(HANDED_BYTES)
  expect((await items()).map((item) => item.kind)).toEqual(['file', 'file', 'large', 'file'])
})

test('one file named by several paths is one thing, and kept once', async () => {
  const { folder, root, items } = alone([
    says(status(['report.pdf', './report.pdf', 'sub/../report.pdf', { file: 'report.pdf', title: 'Again' }])),
  ])
  mkdirSync(join(folder, 'sub'))
  writeFileSync(join(folder, 'report.pdf'), 'the report')
  expect(await items()).toMatchObject([
    { kind: 'file', file: { name: 'report.pdf' }, from: join(folder, 'report.pdf') },
  ])
  // No copy is left that no event names, which nothing would ever remove.
  expect(readdirSync(root)).toHaveLength(1)
})

test('an address is kept as a browser opens it, also one without http in front, and nothing else is a link', async () => {
  const named = [
    { link: 'localhost:3000/orders', title: 'The app' },
    { link: 'HTTPS://Example.com/My Report.pdf' },
    { link: 'example.com/docs' },
    { link: 'mailto:someone@example.com' },
    { link: 'file:///etc/hosts' },
  ]
  expect(await alone([says(status(named))]).items()).toEqual([
    { kind: 'link', url: 'http://localhost:3000/orders', title: 'The app' },
    { kind: 'link', url: 'https://example.com/My%20Report.pdf', title: null },
    { kind: 'link', url: 'https://example.com/docs', title: null },
    { kind: 'missing', named: 'mailto:someone@example.com', title: null },
    { kind: 'missing', named: 'file:///etc/hosts', title: null },
  ])
})

test('the same thing is listed once, what is no address is not a link, and a list has an end', async () => {
  const many = Array.from({ length: MOST_DELIVERED + 4 }, (_, n) => `https://example.com/${n}`)
  const named = ['https://example.com/0', { link: 'https://example.com/0', title: 'Again' }, 'https://', ...many]
  const { items } = alone([says(status(named))])
  const found = await items()
  // The first twenty that the agent named, each once: three of them were the same address, and one was none.
  expect(found).toHaveLength(MOST_DELIVERED - 2)
  expect(found.filter((item) => item.kind === 'link' && item.url === 'https://example.com/0')).toHaveLength(1)
  expect(found[1]).toEqual({ kind: 'missing', named: 'https://', title: null })
  expect(found.at(-1)).toEqual({ kind: 'link', url: 'https://example.com/16', title: null })
})

test('a file outside the folders whose files links show, like on another disk, is still handed over', async () => {
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'here.txt'), 'made')
  mkdirSync(join(folder, 'elsewhere'))
  const stored: TurnEvent[] = []
  const delivery = new Delivery({
    store: {
      readTurn: () => [says(status(['here.txt', 'elsewhere', 'gone.txt']))],
      keptOf: () => [],
      getChat: () => ({ workspaceId: 'w1' }),
      getWorkspace: () => ({ projectId: 'p1', path: folder }),
      append: (_turn: Turn, event: TurnEvent) => void stored.push(event),
    } as unknown as Store,
    attachments: new Attachments(join(temporaryFolder(), 'attachments')),
    // The engine finds nothing for links there, but both are on this computer.
    workspaces: { locate: async (_id, paths) => paths.map(() => null) },
    context: { listArtifacts: () => [] },
  })
  await delivery.note({ id: 't1', chatId: 'c1' } as Turn)
  expect(stored.at(-1)).toMatchObject({
    items: [
      { kind: 'file', file: { name: 'here.txt', size: 4 }, from: join(folder, 'here.txt') },
      { kind: 'folder', from: join(folder, 'elsewhere') },
      { kind: 'missing', named: 'gone.txt' },
    ],
  })
})

test('a page that was never shown is not there, and the pages of the turn come as they were shown last', async () => {
  const shown: TurnEvent[] = [
    { type: 'artifact', name: 'plan', title: 'Plan', kind: 'html' },
    { type: 'artifact', name: 'plan', title: 'Plan, better', kind: 'markdown' },
    says('Here is the plan.'),
  ]
  expect(await alone(shown).items()).toEqual([
    { kind: 'page', name: 'plan', title: 'Plan, better', artifactKind: 'markdown' },
  ])
  const named = alone(
    [says(status([{ page: 'plan' }, { page: 'never-shown' }]))],
    [{ name: 'plan', title: 'Plan', kind: 'html' }],
  )
  expect(await named.items()).toEqual([
    { kind: 'page', name: 'plan', title: 'Plan', artifactKind: 'html' },
    { kind: 'missing', named: 'never-shown', title: null },
  ])
})

test('when nothing that the agent named is there, what the turn showed is listed, and then what was not found', async () => {
  const { folder, attachments, items, stored } = alone([])
  const shot = join(folder, 'shot.png')
  writeFileSync(shot, 'a picture')
  const { path: _path, ...kept } = await attachments.keepFile(shot)
  const events: TurnEvent[] = [
    { type: 'file.shown', file: kept, title: null, from: shot },
    says(status({ title: 'ဖိုင်များ', items: ['gone.pdf'] })),
  ]
  const turn = alone(events)
  expect(await turn.items()).toEqual([
    { kind: 'file', file: kept, from: shot, title: null },
    { kind: 'missing', named: 'gone.pdf', title: null },
  ])
  // The title of the agent belongs to its own list, not to what Vecdo listed.
  expect(turn.stored.at(-1)).toMatchObject({ type: 'delivered', title: null })
  expect(await items()).toEqual([])
  expect(stored).toEqual([])
})

test('a turn never fails because what it hands over cannot be looked at', async () => {
  const { delivery, turn, stored } = alone([says(status(['a.txt']))])
  const broken = new Delivery({
    store: {
      readTurn: () => {
        throw new Error('The database is closed')
      },
    } as unknown as Store,
    attachments: new Attachments(temporaryFolder()),
    workspaces: { locate: async () => [] },
    context: { listArtifacts: () => [] },
  })
  // It gives how many events the answers so far account for, and the same again when it could not look.
  await expect(broken.note(turn, 3)).resolves.toBe(3)
  await expect(delivery.note(turn)).resolves.toBe(1)
  expect(stored).toEqual([
    { type: 'delivered', title: null, items: [{ kind: 'missing', named: 'a.txt', title: null }] },
  ])
})
