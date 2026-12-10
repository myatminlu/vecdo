import { randomUUID } from 'node:crypto'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import {
  type ChatEvent,
  type Delivered,
  type Located,
  MOST_DELIVERED,
  RequestError,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Attachments } from '../src/attachments.ts'
import { Delivery } from '../src/delivered.ts'
import { startEngine } from '../src/engine.ts'
import type { Store } from '../src/store.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder, temporaryRepository } from './helpers.ts'

// What an agent hands over at the end of an answer, as the owner asked on 2026-12-10: the agent names it in its status,
// and the engine looks at each thing and stores what it found, so that every client shows it in the last message.

const status = (deliver: unknown) =>
  `It is ready.\n\n\`\`\`vecdo-status\n${JSON.stringify({ done: { title: 'Done', items: ['The guide'] }, deliver })}\n\`\`\``
const tool = (name: string, args: object) => `tool ${name} ${JSON.stringify(args)}`
const delivered = (events: ChatEvent[]) =>
  events.flatMap(({ event }) => (event.type === 'delivered' ? [event] : [])).at(-1) ?? null

/** An engine with the echo agent, which repeats what it is told, and uses a tool of the hub with "tool <name> <arguments>". */
async function setup() {
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command: string[]) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })
  const project = await client.request('project.add', { id: randomUUID(), path: temporaryRepository() })
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name: 'Guide' })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Guide' })
  const events = await collect(client, chat.id)
  let turns = 0
  /** Says something and waits for the end of the turn. Gives what came in it. */
  const say = async (text: string) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    await ended(events, ++turns)
    return events.slice(from)
  }
  return { client, workspace, say }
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
  const attachments = new Attachments(join(temporaryFolder(), 'attachments'))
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
  return { folder, attachments, delivery, turn, stored, items }
}
const says = (text: string): TurnEvent => ({ type: 'text.delta', text })

test('a file that the turn showed and that has not changed since is not kept twice; a changed one is', async () => {
  const events: TurnEvent[] = []
  const { folder, attachments, items } = alone(events)
  const report = join(folder, 'report.pdf')
  writeFileSync(report, 'the report')
  const { path: _path, ...kept } = attachments.keepFile(report)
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
  const { path: _path, ...kept } = attachments.keepFile(report)
  earlier.push({ type: 'file.shown', file: kept, title: 'Shown in a turn before', from: report })
  // The words of now, not those of the turn before.
  expect(await items()).toEqual([{ kind: 'file', file: kept, from: report, title: 'The report' }])
})

test('a file larger than a chat keeps only shows in Finder, and one that may not be kept is not handed over', async () => {
  const { folder, attachments, items } = alone([says(status(['demo.mov', 'key.json', 'small.txt']))])
  for (const name of ['demo.mov', 'key.json', 'small.txt']) writeFileSync(join(folder, name), name)
  const keepFile = attachments.keepFile.bind(attachments)
  attachments.keepFile = (path: string) => {
    if (basename(path) === 'demo.mov') throw new RequestError('invalid', 'demo.mov is larger than 50 MB')
    if (basename(path) === 'key.json') throw new RequestError('invalid', 'Vecdo does not show key.json')
    return keepFile(path)
  }
  expect(await items()).toMatchObject([
    { kind: 'large', name: 'demo.mov', size: 8, from: join(folder, 'demo.mov'), title: null },
    { kind: 'missing', named: 'key.json' },
    { kind: 'file', file: { name: 'small.txt' } },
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
  const { path: _path, ...kept } = attachments.keepFile(shot)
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
  await expect(broken.note(turn)).resolves.toBeUndefined()
  await expect(delivery.note(turn)).resolves.toBeUndefined()
  expect(stored).toEqual([
    { type: 'delivered', title: null, items: [{ kind: 'missing', named: 'a.txt', title: null }] },
  ])
})
