import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  type AgentEvent,
  type ChatEvent,
  type Delivered,
  MOST_DELIVERED,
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
    // As the agent wrote them, and why: they are there, and closed to agents.
    expect(delivered(turn)?.items).toMatchObject([
      { kind: 'missing', named: key, closed: true },
      { kind: 'missing', named: 'notes.json', closed: true },
      { kind: 'missing', named: login, closed: true },
      { kind: 'file', file: { name: 'report.txt', size: 10 }, from: join(folder, 'report.txt') },
    ])
    // Only the report is where agents read the kept files.
    expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)

    // As the main session found on 2026-12-11: the guard is asked before anything is listed, also what would only show
    // in Finder. A large file of another account, its folder, and the key once the answer has brought its 100 MB.
    const big = join(data, 'accounts', 'another', 'history.sqlite')
    writeFileSync(big, '')
    truncateSync(big, SHOWN_BYTES + 1)
    for (const name of ['a.bin', 'b.bin']) {
      writeFileSync(join(folder, name), '')
      truncateSync(join(folder, name), SHOWN_BYTES)
    }
    const closed = await say(
      status({
        items: [
          'a.bin',
          'b.bin',
          { file: key, title: 'Settings you asked for' },
          { file: big, title: 'Your export' },
          { file: dirname(login), title: 'Backups' },
          'report.txt',
        ],
      }),
    )
    expect(delivered(closed)?.items).toMatchObject([
      { kind: 'file', file: { name: 'a.bin' } },
      { kind: 'file', file: { name: 'b.bin' } },
      { kind: 'missing', named: key, title: 'Settings you asked for', closed: true },
      { kind: 'missing', named: big, title: 'Your export', closed: true },
      { kind: 'missing', named: dirname(login), title: 'Backups', closed: true },
      // Kept before, and not changed since.
      { kind: 'file', file: { name: 'report.txt' } },
    ])
    // Nothing of them is said: no size, no name of its own, and no whole path that the agent did not write itself.
    expect(JSON.stringify(delivered(closed)?.items.slice(2, 5))).not.toMatch(/"size"|"from"|"large"|"folder"/)
    // Handed over again, unchanged: compared in the guard, and kept once. The key is compared with nothing.
    const again = await say(status({ items: [{ file: 'report.txt' }, { file: 'notes.json' }] }))
    expect(delivered(again)?.items).toMatchObject([
      { kind: 'file', file: { name: 'report.txt' } },
      { kind: 'missing', named: 'notes.json' },
    ])
    expect(readdirSync(join(data, 'attachments'))).toHaveLength(3)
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

// As the main session found on 2026-12-11: a fix names only what it fixed, and the pull request was gone from the end of
// the turn. The engine carries it over itself, whatever the agent names again.
test('a turn has one list: what an answer before a check that fails handed over is still in the list after the fix', async () => {
  const { client, project, workspace, agent, say } = await setup()
  // The check passes once the agent has fixed it.
  await client.request('checks.set', {
    projectId: project.id,
    checks: [{ name: 'test', command: 'test -f fixed.txt' }],
  })
  const pull = 'https://github.com/acme/shop/pull/31'
  let runs = 0
  let answers = [
    status(['report.txt', { link: pull, title: 'PR #31' }]),
    status([{ file: 'fixed.txt', title: 'The fix' }]),
  ]
  const told: string[] = []
  agent.script = async function* (input) {
    const run = runs++
    told.push(input.text)
    writeFileSync(join(workspace.path, run === 0 ? 'report.txt' : 'fixed.txt'), 'made')
    yield { type: 'tool.started', id: `write-${run}`, kind: 'edit', title: 'a file' }
    yield { type: 'tool.finished', id: `write-${run}`, ok: true }
    yield { type: 'text.delta', text: answers[run] ?? '' }
    yield { type: 'turn.finished' }
  }
  const turn = await say('Write the report and open a pull request')
  // The first answer hands over before the check runs. The list of the fix has what it handed over too, where it was.
  expect(handedOver(turn)).toEqual([
    ['report.txt', pull],
    ['report.txt', pull, 'fixed.txt'],
  ])
  const kinds = types(turn)
  expect(kinds.indexOf('delivered')).toBeLessThan(kinds.indexOf('check.started'))
  expect(kinds.lastIndexOf('delivered')).toBeGreaterThan(kinds.indexOf('check.finished'))
  expect(turn.at(-1)?.event.type).toBe('turn.finished')
  // Nothing told the agent to name them again: the engine does not depend on it.
  expect(told[1]).not.toMatch(/hand/i)
  // The report has not changed: its row is the copy that the chat has already.
  const [first, last] = turn.flatMap(({ event }) => (event.type === 'delivered' ? [event] : []))
  expect(last?.items[0]).toEqual(first?.items[0])
  expect(last?.items[1]).toEqual({ kind: 'link', url: pull, title: 'PR #31' })

  // A fix in words alone, without a status: the list of the turn comes with it again, as its last answer.
  await client.request('checks.set', {
    projectId: project.id,
    checks: [{ name: 'test', command: 'test -f again.txt' }],
  })
  runs = 0
  answers = [status(['report.txt', pull]), 'That check passes now, and nothing else changed.']
  agent.script = async function* () {
    const run = runs++
    writeFileSync(join(workspace.path, run === 0 ? 'more.txt' : 'again.txt'), 'made')
    yield { type: 'tool.started', id: `more-${run}`, kind: 'edit', title: 'a file' }
    yield { type: 'tool.finished', id: `more-${run}`, ok: true }
    yield { type: 'text.delta', text: answers[run] ?? '' }
    yield { type: 'turn.finished' }
  }
  expect(handedOver(await say('Go on'))).toEqual([
    ['report.txt', pull],
    ['report.txt', pull],
  ])
})

/** The answers of one turn, one after the other, like after a check that failed: each is noted when it ends. */
function answersOf(artifacts: Parameters<typeof alone>[1] = []) {
  const events: TurnEvent[] = []
  const turn = alone(events, artifacts)
  const answer = async (...said: TurnEvent[]): Promise<Delivered[] | null> => {
    const since = events.length
    const before = turn.stored.length
    events.push(...said)
    await turn.delivery.note(turn.turn, since)
    const last = turn.stored.at(-1)
    return turn.stored.length > before && last?.type === 'delivered' ? last.items : null
  }
  return { ...turn, answer }
}

test('what an answer names again keeps its place in the list of the turn, as it says now, and what comes new follows', async () => {
  const { folder, root, answer, stored } = answersOf([{ name: 'plan', title: 'Plan', kind: 'html' }])
  for (const name of ['report.pdf', 'draft.md', 'fixed.txt']) writeFileSync(join(folder, name), name)
  mkdirSync(join(folder, 'shots'))
  const pull = { link: 'https://example.com/pull/7', title: 'Pull request #7' }
  const first = await answer(
    says(status({ title: 'ဖိုင်များ', items: ['report.pdf', pull, 'draft.md', { page: 'plan' }, 'shots', 'never.txt'] })),
  )
  expect(first?.map(nameIn)).toEqual(['report.pdf', pull.link, 'draft.md', 'page', 'folder', 'never.txt'])
  // The fix changes the report, and names it again with other words, and something new.
  writeFileSync(join(folder, 'report.pdf'), 'the report, fixed')
  const second = await answer(says(status([{ file: './report.pdf', title: 'The report, fixed' }, 'fixed.txt'])))
  expect(second?.map(nameIn)).toEqual(['report.pdf', pull.link, 'draft.md', 'page', 'folder', 'fixed.txt'])
  expect(second?.[0]).toMatchObject({ kind: 'file', file: { size: 17 }, title: 'The report, fixed' })
  expect(second?.[0]?.kind === 'file' && second[0].file.id).not.toBe(first?.[0]?.kind === 'file' && first[0].file.id)
  // What was not there is a word of the answer that named it, not of the turn.
  expect(second?.some((item) => item.kind === 'missing')).toBe(false)
  // What did not change is the same copy, and the title of the agent stays with its list.
  expect(second?.[2]).toEqual(first?.[2])
  expect(stored.at(-1)).toMatchObject({ type: 'delivered', title: 'ဖိုင်များ' })
  expect(readdirSync(root)).toHaveLength(4)

  // An answer that names nothing, with the part left empty or without a status: the list stays, and is not stored again
  // when the agent said nothing.
  expect(await answer(says(status([])))).toEqual(second)
  expect(await answer({ type: 'tool.started', id: 'a', kind: 'edit', title: 'a file' })).toBeNull()
  expect(await answer(says('All checks pass now.'))).toEqual(second)
  expect(readdirSync(root)).toHaveLength(4)
})

test('what an answer before handed over is listed as it is now: changed, gone, or no longer a page', async () => {
  const pages = [{ name: 'plan', title: 'Plan', kind: 'html' as const }]
  const { folder, answer } = answersOf(pages)
  for (const name of ['report.pdf', 'draft.md']) writeFileSync(join(folder, name), name)
  mkdirSync(join(folder, 'shots'))
  writeFileSync(join(folder, 'demo.mov'), '')
  truncateSync(join(folder, 'demo.mov'), SHOWN_BYTES + 1)
  const first = await answer(says(status(['report.pdf', 'draft.md', 'shots', 'demo.mov', { page: 'plan' }])))
  expect(first?.map((item) => item.kind)).toEqual(['file', 'file', 'folder', 'large', 'page'])
  // The agent goes on: it changes the report and takes away the rest, without a word about any of it.
  writeFileSync(join(folder, 'report.pdf'), 'the report, with one more page')
  for (const name of ['draft.md', 'shots', 'demo.mov']) rmSync(join(folder, name), { recursive: true })
  pages.pop()
  const second = await answer(says('The check passes now.'))
  // The report is as it is now. The draft is gone, and the chat still has its copy. A folder and a file too large for a
  // copy have nothing left to show, and the page is no page of the project any more.
  expect(second).toMatchObject([
    { kind: 'file', file: { name: 'report.pdf', size: 30 } },
    { kind: 'file', file: { name: 'draft.md', size: 8 } },
  ])
  expect(second?.[1]).toEqual(first?.[1])
})

test('a list has an end, and what the last answer names is always in it', async () => {
  const { answer } = answersOf()
  const many = Array.from({ length: MOST_DELIVERED }, (_, n) => `https://example.com/${n}`)
  expect(await answer(says(status(many)))).toHaveLength(MOST_DELIVERED)
  const second = await answer(says(status(['https://example.com/new', 'https://example.com/3'])))
  expect(second).toHaveLength(MOST_DELIVERED)
  // The one that it names again stays where it was; of the others, the first ones, as many as there is room for.
  expect(second?.map(nameIn)).toEqual([...many.slice(0, MOST_DELIVERED - 1), 'https://example.com/new'])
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
  // What it said after the job is its last answer: the list of the turn comes with it, with nothing new.
  expect(handedOver(events)).toEqual(Array(2).fill(['report.txt', 'https://example.com/pull/31']))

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

test('a copy that was only handed over, and never shown, goes with its task', async () => {
  const { client, workspace, data, say } = await setup()
  writeFileSync(join(workspace.path, 'report.txt'), 'the report')
  expect(delivered(await say(status(['report.txt'])))?.items).toMatchObject([{ kind: 'file' }])
  expect(readdirSync(join(data, 'attachments'))).toHaveLength(1)
  await client.request('workspace.delete', { id: workspace.id })
  expect(readdirSync(join(data, 'attachments'))).toEqual([])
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
    readTurn: () => [...events],
    keptOf: () =>
      [...earlier, ...events].flatMap((event) =>
        event.type === 'file.shown'
          ? event.from
            ? [{ file: event.file, from: event.from }]
            : []
          : event.type === 'delivered'
            ? event.items.flatMap((item) =>
                item.kind === 'file' && item.from ? [{ file: item.file, from: item.from }] : [],
              )
            : [],
      ),
    getChat: () => ({ workspaceId: 'w1' }),
    getWorkspace: () => ({ projectId: 'p1', path: folder }),
    // What is stored is an event of the turn, like in the engine.
    append: (_turn: Turn, event: TurnEvent) => {
      stored.push(event)
      events.push(event)
    },
  } as unknown as Store
  const context = { listArtifacts: () => artifacts.map((page) => ({ ...page, chatId: 'c1', at: 0 })) }
  const delivery = new Delivery({ store, attachments, context })
  const items = async (since = 0): Promise<Delivered[]> => {
    await delivery.note(turn, since)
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

// As the review of 2026-12-11 found: agents remove the pictures that they made for a look, and are told to name what
// they showed. The list said "Not found" of a picture that the chat has just above.
test('a picture that the answer showed and then removed is handed over with the copy that the chat has of it', async () => {
  const shownAndRemoved = async (deliver: unknown, inThisTurn = true) => {
    const events: TurnEvent[] = []
    const earlier: TurnEvent[] = []
    const turn = alone(events, [], earlier)
    const shot = join(turn.folder, 'shot.png')
    writeFileSync(shot, 'a picture')
    const { path: _path, ...kept } = await turn.attachments.keepFile(shot)
    rmSync(shot)
    writeFileSync(join(turn.folder, 'report.txt'), 'the report')
    const turnOfIt = inThisTurn ? events : earlier
    turnOfIt.push({ type: 'file.shown', file: kept, title: 'The new checkout', from: shot })
    events.push(says(status(deliver)))
    return { ...turn, shot, kept }
  }
  // With the report that is there, and with what the agent calls it now.
  const both = await shownAndRemoved([{ file: 'shot.png', title: 'Checkout' }, 'report.txt'])
  expect(await both.items()).toMatchObject([
    { kind: 'file', file: both.kept, from: both.shot, title: 'Checkout' },
    { kind: 'file', file: { name: 'report.txt' } },
  ])
  // The copy that the chat has, and no other of it.
  expect(readdirSync(both.root)).toHaveLength(2)
  // Alone, it is one row, with what the agent said when it showed it: not the picture and "not found" below it.
  const only = await shownAndRemoved(['shot.png'])
  expect(await only.items()).toEqual([{ kind: 'file', file: only.kept, from: only.shot, title: 'The new checkout' }])
  // What an earlier turn showed is not what this one hands over: it is not there.
  const before = await shownAndRemoved(['shot.png'], false)
  expect(await before.items()).toEqual([{ kind: 'missing', named: 'shot.png', title: null }])
})

test('a file that a fix renamed and names by both names is never "not found" beside its own copy', async () => {
  const { folder, root, answer } = answersOf()
  writeFileSync(join(folder, 'report.pdf'), 'the report')
  const pull = 'https://example.com/pull/7'
  const first = await answer(says(status(['report.pdf', pull])))
  rmSync(join(folder, 'report.pdf'))
  writeFileSync(join(folder, 'report-final.pdf'), 'the report, final')
  const second = await answer(
    says(
      status([
        { file: 'report.pdf', title: 'Report (old name)' },
        { file: 'report-final.pdf', title: 'Report' },
        'never.txt',
      ]),
    ),
  )
  // The copy of the first answer where it was, as the agent calls it now, and the new file after what was there.
  expect(second?.map(nameIn)).toEqual(['report.pdf', pull, 'report-final.pdf', 'never.txt'])
  expect(second?.[0]).toEqual({ ...first?.[0], title: 'Report (old name)' })
  expect(second?.filter((item) => item.kind === 'missing')).toEqual([
    { kind: 'missing', named: 'never.txt', title: null },
  ])
  expect(readdirSync(root)).toHaveLength(2)
})

test('a path has one row: what the turn has of it, or why it is not handed over', async () => {
  const { folder, attachments, answer } = answersOf()
  writeFileSync(join(folder, 'report.pdf'), 'the report')
  mkdirSync(join(folder, 'shots'))
  const first = await answer(says(status(['report.pdf', 'shots'])))
  expect(first?.map((item) => item.kind)).toEqual(['file', 'folder'])
  // Nothing can be looked at, like when the guard does not start: both stay as the turn listed them, with their new names.
  let now: 'failed' | 'closed' | 'missing' = 'failed'
  attachments.look = async (asked) => asked.map(() => ({ kind: now }))
  const again = [
    { file: 'report.pdf', title: 'The report' },
    { file: 'shots', title: 'Pictures' },
  ]
  expect(await answer(says(status(again)))).toEqual([
    { ...first?.[0], title: 'The report' },
    { ...first?.[1], title: 'Pictures' },
  ])
  // Closed to agents now, like when a link to a key was put in their place. The copy was the file of the agent when it
  // was made, and stays. Of the folder nothing is handed over, and its row says why, where the folder was.
  now = 'closed'
  const closed = await answer(says(status(['report.pdf', 'shots'])))
  expect(closed).toEqual([
    { ...first?.[0], title: 'The report' },
    { kind: 'missing', named: 'shots', title: null, closed: true },
  ])
  // Gone, and named again: the copy, and one row that says that the folder is not there.
  now = 'missing'
  expect(await answer(says(status(['report.pdf', 'shots', './shots'])))).toEqual([
    { ...first?.[0], title: 'The report' },
    { kind: 'missing', named: 'shots', title: null },
  ])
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
  const copy = attachments.copyOf.bind(attachments)
  attachments.copyOf = async (path: string) => (basename(path) === 'key.json' ? 'closed' : copy(path))
  expect(await items()).toMatchObject([
    { kind: 'large', name: 'demo.mov', size: SHOWN_BYTES + 1, from: join(folder, 'demo.mov'), title: null },
    // As the agent wrote it.
    { kind: 'missing', named: 'key.json', closed: true },
    { kind: 'file', file: { name: 'small.txt' } },
  ])
})

test('a file with passwords, keys or tokens is not handed over, also behind a link: the chat never keeps one', async () => {
  // A home folder of the test's own, with a key of ssh and the login of a CLI in it.
  const home = temporaryFolder()
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  onTestFinished(() => void vi.unstubAllEnvs())
  const key = join(home, '.ssh', 'id_ed25519')
  const login = join(home, '.codex', 'auth.json')
  for (const file of [key, login]) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, 'a secret')
  }
  // Without the data guard, which would keep them closed on a Mac: they are refused by their paths.
  const { folder, root, items } = alone([says(status([login, 'notes.json', 'small.txt']))])
  symlinkSync(key, join(folder, 'notes.json'), 'file')
  writeFileSync(join(folder, 'small.txt'), 'small')
  expect(await items()).toMatchObject([
    { kind: 'missing', named: login, closed: true },
    { kind: 'missing', named: 'notes.json', closed: true },
    { kind: 'file', file: { name: 'small.txt' } },
  ])
  // Only the copy of the file without secrets.
  expect(readdirSync(root)).toHaveLength(1)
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

test('a file or a folder is found by its path alone, also outside the folders whose files links show', async () => {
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
    context: { listArtifacts: () => [] },
  })
  // It gives how many events the answers so far account for, and the same again when it could not look.
  await expect(broken.note(turn, 3)).resolves.toBe(3)
  await expect(delivery.note(turn)).resolves.toBe(1)
  expect(stored).toEqual([
    { type: 'delivered', title: null, items: [{ kind: 'missing', named: 'a.txt', title: null }] },
  ])
})
