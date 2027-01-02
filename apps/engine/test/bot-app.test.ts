import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  APP_PLACES,
  type DoneAsk,
  type Idea,
  type MarkedDone,
  methods,
  type Params,
  type SharedFolder,
} from '@vecdo/protocol'
import { expect, test, vi } from 'vitest'
import { BotApp, changes, INSTEAD, PLACES, withoutFiles } from '../src/bot-app.ts'
import { type IdeaAddition, sumOf } from '../src/idea-additions.ts'
import { type Because, NotInTheirPlace } from '../src/in-their-place.ts'
import { APP, type Does, REQUESTS } from '../src/in-their-place-table.ts'
import { withoutSecrets } from '../src/masking.ts'
import { BotRefused } from '../src/vecdo-bot.ts'
import { BOT_TOOLS, CARD_TOOL } from '../src/vecdo-bot-words.ts'
import { temporaryFolder } from './helpers.ts'
import {
  agreed,
  does,
  PATIENTLY,
  type Script,
  says,
  setup,
  tool,
  uses,
  windowOf,
  works,
  write,
  writtenInto,
} from './vecdo-bot-setup.ts'

// All of the app for Vecdo Bot with four tools over the list of the app itself (bot-app.ts): that nothing of the app is
// missing there, that names, times and ids are what the user means, and what is done with a whole engine. Whether the bot
// may is decided elsewhere (in-their-place.test.ts).

/**
 * What the bot has no tool for, because nobody wants it: how an app and the engine talk to each other, and the cards, which
 * are between Vecdo and the user. A new request that the bot cannot use has to be written here, with a reason.
 */
const NO_TOOL: Does[] = [
  ...(['hello', 'device.prove', 'engine.watch', 'chat.part', 'chat.pages', 'chat.watch', 'chat.unwatch'] as const),
  ...(['browser.host', 'browser.result', 'terminal.resize'] as const),
  ...(['voice.sound', 'voice.done', 'voice.stop', 'voice.here', 'voice.mute'] as const),
  ...(['bot.cards', 'bot.leaveCard'] as const),
  // Of an app by itself, once after an update. When the user wants it on or off, that is `settings.set`.
  ...(['permission.begin', 'permission.told'] as const),
  // Their app says that they do something in it. Nobody else can say that, and nobody wants it of the bot.
  'user.here',
]
/** What only the user does: a sign-in, a password, a key and its budget, a device, their own terminal and the last way back. */
const THEIRS: Does[] = [
  ...(['device.accept', 'device.add', 'device.remove', 'device.startOver', 'device.terminal'] as const),
  ...(['grant.adopt', 'confirmation.answer', 'engine.quit'] as const),
  ...(['account.add', 'account.change', 'account.login', 'account.follow', 'account.separate', 'mcp.login'] as const),
  ...(['account.signInByCode', 'account.signInCode', 'account.signInByBrowser'] as const),
  ...(['account.deviceCode', 'account.openDevicePage'] as const),
  ...(['github.connect', 'github.code', 'github.openPage'] as const),
  ...(['terminal.open', 'terminal.write', 'terminal.close', 'terminal.running'] as const),
  ...(['voice.key', 'voice.start', 'voice.answer', 'bot.pressCard', 'bot.order', 'backup.remove'] as const),
  ...(['secret.add', 'secret.reveal', 'secret.remove'] as const),
]

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TURN = { id: id(1), chatId: id(2) } as never
const SHOP = { id: id(10), name: 'Shop', access: 'guarded', fullPermission: null }
const TASK = {
  workspace: { id: id(20), name: 'Fix the login', path: '/tmp/fix', projectId: SHOP.id },
  chat: { id: id(21), lastTurn: { id: id(22) } },
}
const NEW = { workspace: { ...TASK.workspace, id: id(30), name: 'New' }, chat: { id: id(31), lastTurn: null } }
const LOGIN = { id: id(12), family: 'claude', label: 'YEC', removedAt: null, info: null }
const IDEA = id(50)
const SAID = { id: IDEA, text: 'A shop', chips: [], attachments: [], folders: [], projectId: SHOP.id, changedAt: 7 }
const NIGHTLY = { id: id(40), name: 'Nightly', projectId: SHOP.id }

/** The tools without an engine. `reads`: what a request gives. `refuses`: why nothing is done. */
function tools({
  reads = {} as unknown,
  refuses = null as Error | null,
  woken = false,
  resume = (() => ({ keys: [] })) as (params: { keys?: boolean }, options: { chosen?: boolean }) => unknown,
  because = { by: 'itself' } as Because,
  /** What a task asked and stands on the list of the user. */
  left = undefined as { at: number; asks: { text: string; options: string[] }[] } | undefined,
  /** What else the idea that is there has, and what was added to it. */
  idea = {} as Partial<Idea>,
  additions = [] as Partial<IdeaAddition>[],
  /** What the user has to be told before tasks are marked as done, and what became of it. */
  asks = (() => []) as (params: Params<'chat.done'>) => DoneAsk[],
  marked = { done: [], left: [] } as Omit<MarkedDone, 'asks'>,
} = {}) {
  interface Did {
    does: string
    params: unknown
    before?: string | undefined
    known?: string[] | undefined
    adds?: readonly string[] | undefined
    hasWork: boolean
  }
  const did: Did[] = []
  const looked: { method: string; params: unknown }[] = []
  const said: { type: string }[] = []
  const folder = temporaryFolder()
  const store = {
    eventsOf: () => [{ event: { type: 'turn.started', text: 'Show me', ...(woken ? { byVecdo: true } : {}) } }],
    append: (_: unknown, event: { type: string }) => void said.push(event),
    listProjects: () => [SHOP],
    getProject: () => SHOP,
    listAccounts: () => [LOGIN],
    listAutomations: () => [NIGHTLY],
    findAutomation: () => NIGHTLY,
    findWorkspace: () => ({ ...TASK.workspace, path: folder }),
    findChat: () => ({ ...TASK.chat, title: 'Fix the login' }),
    getChat: (one: string) => ({ id: one, workspaceId: one === NEW.chat.id ? NEW.workspace.id : TASK.workspace.id }),
    getWorkspace: (one: string) => (one === NEW.workspace.id ? NEW : TASK).workspace,
    findIdea: (one: string) => (one === IDEA ? { ...SAID, ...idea } : undefined),
    additionsTo: () => additions,
    listPreferences: () => [],
    getSettings: () => ({ sound: true, review: true, defaults: {} }),
  }
  const app = new BotApp({
    store: store as never,
    place: {
      look: async (_: unknown, method: string, params: unknown) => {
        looked.push({ method, params })
        return reads as never
      },
      do: async (
        _: unknown,
        does: string,
        params: unknown,
        with_: { work?: unknown; before?: string; known?: string[]; adds?: readonly string[] } = {},
      ) => {
        if (refuses) throw refuses
        const { before, known, adds } = with_
        did.push({ does, params, before, known, ...(adds ? { adds } : {}), hasWork: with_.work !== undefined })
        const isReal = does === 'pause.resume' || does === 'chat.done'
        const result = typeof with_.work === 'function' && isReal ? await with_.work(because) : {}
        return { result, because } as never
      },
      may: async () => ({ how: 'now', because: { by: 'itself' } }) as never,
      list: () =>
        Object.entries({ ...REQUESTS, ...APP })
          .filter(([, { place }]) => place !== 'inside')
          .map(([does, row]) => ({ does: does as Does, what: row.does, place: String(row.place) })),
    },
    pauses: { start: vi.fn(), resume } as never,
    runner: { notice: vi.fn() } as never,
    bot: { stop: vi.fn(), leftIn: (chatId: string) => (chatId === TASK.chat.id ? left : undefined) } as never,
    marked: { asks, mark: (params) => ({ ...marked, asks: asks(params) }) },
  })
  const task = (which: string) => {
    if (which === 'Fix the login') return TASK as never
    if (which === 'New') return NEW as never
    throw new BotRefused(`There is no task "${which}"`)
  }
  return {
    ...{ app, did, looked, said, folder },
    does: (request: string, params: unknown) => app.do(TURN, { request, params }, task),
    look: (request: string, params: unknown, more: { fields?: string[]; find?: string; from?: number } = {}) =>
      app.look(TURN, { request, params, fields: [], find: '', ...more }, task),
    open: (place: string, which = '') => app.open(TURN, place, which, task),
  }
}

test('nothing of the app is without a tool of the bot, but what is written here with its reason', async () => {
  const all = Object.entries({ ...REQUESTS, ...APP }) as [Does, { place: unknown; own?: true }][]
  const placed = (which: string) => all.flatMap(([does, { place }]) => (place === which ? [does] : [])).toSorted()
  expect(placed('inside')).toEqual(NO_TOOL.toSorted())
  expect(placed('person')).toEqual(THEIRS.toSorted())

  // A tool that the general ones name instead of doing it themselves is there.
  const names = new Set([...BOT_TOOLS.map(({ name }) => name), CARD_TOOL])
  for (const each of Object.values(INSTEAD).flat()) expect(names, each).toContain(each)
  for (const each of ['what_vecdo_can', 'look_in_vecdo', 'do_in_vecdo', 'open_in_vecdo']) expect(names).toContain(each)

  // What would write down that the user did it has a work of the engine, or a tool of its own.
  const { app, does, did } = tools()
  const works: Partial<Record<Does, object>> = {
    'pause.start': { chatIds: null },
    'pause.resume': { chatIds: null },
    'bot.stop': {},
    'app.settings': { theme: 'dark' },
    'app.update': {},
  }
  const own = all.flatMap(([one, { own }]) => (own || one in APP ? [one] : [])).filter((one) => !INSTEAD[one])
  expect(own.toSorted()).toEqual(Object.keys(works).toSorted())
  for (const [one, params] of Object.entries(works)) await does(one, params)
  expect(did.every(({ hasWork }) => hasWork)).toBe(true)

  // The bot reads each in the list, with its params when it looks for it.
  const whole = app.list('')
  for (const [one] of all) {
    if (NO_TOOL.includes(one)) expect(whole, one).not.toContain(`${one}:`)
    else expect(whole, one).toContain(`\n${one}: `)
    if (!NO_TOOL.includes(one) && !INSTEAD[one]) expect(app.list(one), one).toMatch(/\n {2}params: \S/)
  }
  expect(whole.length).toBeLessThan(16_000)
})

test('the list says of each who has to want it and what it takes, in the words of the app itself', () => {
  const { app } = tools()
  expect(app.list('project.rename')).toContain(
    'project.rename: Rename a project [you]\n  params: { id: id, name: string }',
  )
  expect(app.list('turn.switch')).toContain('(with switch_tasks)')
  expect(app.list('sign in')).toContain('[only the owner]')
  expect(app.list('make coffee')).toContain('Nothing in Vecdo is called "make coffee"')
})

test('who says login for an account finds the same in the list', () => {
  const { app } = tools()
  const found = { pause: 'account.pause', rename: 'account.rename', lend: 'bot.lend', another: 'turn.switch' }
  for (const [word, does] of Object.entries(found)) {
    expect(app.list(`${word} account`)).toContain(`${does}: `)
    expect(app.list(`${word} login`)).toBe(app.list(`${word} account`))
  }
  expect(app.list('list logins')).toBe(app.list('list accounts'))
  // What is called login itself is found by it as before.
  expect(app.list('mcp login')).toContain('mcp.login: ')
})

test('a name counts for an id only where that kind of thing is meant', async () => {
  const { does, did, look, looked } = tools()
  await does('project.rename', { id: 'shop', name: 'Fix the login' })
  await does('workspace.archive', { id: 'Fix the login' })
  await does('account.rename', { id: 'yec', label: 'YEC' })
  await does('automation.switch', { id: 'nightly', on: false })
  await does('pause.start', { chatIds: ['Fix the login'] })
  await look('workspace.changes', { id: 'Fix the login' })
  expect(did.map(({ params }) => params)).toEqual([
    // The name that a project gets is a name, also when a task has it.
    { id: SHOP.id, name: 'Fix the login' },
    { id: TASK.workspace.id },
    { id: LOGIN.id, label: 'YEC' },
    { id: NIGHTLY.id, on: false },
    { id: expect.stringMatching(/^[0-9a-f-]{36}$/), chatIds: [TASK.chat.id] },
  ])
  expect(looked[0]?.params).toMatchObject({ id: TASK.workspace.id })
  // One that nobody has, and one of another kind, is refused before anything is decided.
  await expect(does('project.rename', { id: 'Fix the login', name: 'x' })).rejects.toThrow('There is no project')
  await expect(does('workspace.archive', { id: 'Shop' })).rejects.toThrow('There is no task')
  await expect(does('account.rename', { id: 'Nobody', label: 'x' })).rejects.toThrow('There is no account "Nobody"')
  await expect(does('turn.undo', { id: 'New' })).rejects.toThrow()
  expect(did).toHaveLength(5)
})

test('params that do not fit are refused with what it takes, and never guessed', async () => {
  const { does, did, look } = tools()
  await expect(does('project.rename', { id: 'Shop' })).rejects.toThrow('It takes: { id: id, name: string }')
  await expect(does('project.rename', 'x')).rejects.toThrow('params has to be an object')
  await expect(does('project.rename', [1])).rejects.toThrow('params has to be an object')
  await expect(does('project.burn', {})).rejects.toThrow('Vecdo has no "project.burn"')
  await expect(does('constructor', {})).rejects.toThrow('Vecdo has no "constructor"')
  await expect(does('settings.get', {})).rejects.toThrow('Use look_in_vecdo')
  await expect(does('turn.start', {})).rejects.toThrow('new_task and message_task')
  await expect(does('app.settings', {})).rejects.toThrow('Say which setting')
  await expect(does('app.settings', { colour: 'red' })).rejects.toThrow('do not fit "app.settings"')
  await expect(look('app.settings', {})).rejects.toThrow('reads nothing')
  // Some models give an object as its text.
  await does('project.rename', JSON.stringify({ id: 'Shop', name: 'House' }))
  expect(did).toHaveLength(1)
})

test('a time is given as one reads it', async () => {
  const { does, did } = tools()
  await does('account.pause', { id: 'YEC', pause: { from: '2026-12-27T08:00', until: null } })
  expect(did[0]?.params).toMatchObject({ pause: { from: new Date(2026, 11, 27, 8).getTime(), until: null } })
})

test('the log gets what was there before, only of what changes', async () => {
  const { does, did } = tools()
  const said = await does('settings.set', { review: false })
  expect(did[0]?.before).toBe('{"review":true}')
  expect(said).toContain('Before it was: {"review":true}')
  await does('project.rename', { id: 'Shop', name: 'House' })
  expect(did[1]?.before).toContain('"name":"Shop"')
  // Nothing is written over by what is new.
  await does('idea.save', { projectId: 'Shop', text: 'A shop' })
  expect(did[2]?.before).toBeUndefined()
  expect(did[2]?.params).toMatchObject({ projectId: SHOP.id, chips: [], attachments: [] })
  await does('idea.save', { id: IDEA, text: 'A bigger shop', since: 7 })
  expect(did[3]?.before).toBe('{"text":"A shop"}')
  await does('idea.append', { ideaId: IDEA, text: 'With a café' })
  expect(did[4]?.before).toBeUndefined()
  expect(did[4]?.params).toMatchObject({ id: expect.any(String), ideaId: IDEA, attachments: [] })
  // Of what is taken out again it gets just that: it stands behind all else, where a long idea would be cut.
  const text = `${'A shop. '.repeat(100)}\n\nWith a café`
  const from = text.lastIndexOf('\n\n')
  const one = { id: id(51), from, to: text.length, sum: sumOf({ text: 'With a café', chips: [] }) }
  const adding = tools({ idea: { text }, additions: [one] })
  await adding.does('idea.undoAppend', { ideaId: IDEA, id: id(51) })
  expect(adding.did[0]?.before).toBe('{"text":"With a café"}')
})

test('an idea that is there is written anew only as the bot read it, and never where something would go', async () => {
  const file = { id: id(52), name: 'plan.png', mediaType: 'image/png', size: 3 }
  const save = (idea: Partial<Idea>, params: object) => {
    const { does, did } = tools({ idea })
    return does('idea.save', { id: IDEA, text: 'A bigger shop', ...params }).then(() => did[0]?.params)
  }
  await expect(save({}, {})).rejects.toThrow('"since" is the changedAt')
  await expect(save({ attachments: [file] }, { since: 7 })).rejects.toThrow('use idea.append')
  await expect(save({ folders: [{ path: '/a' } as SharedFolder] }, { since: 7 })).rejects.toThrow('idea.append')
  // Of these it read only the beginning, or not the password.
  await expect(save({ text: 'x'.repeat(6_001) }, { since: 7 })).rejects.toThrow('idea.append')
  await expect(save({ text: `Key: ghp_${'a1B2'.repeat(9)}` }, { since: 7 })).rejects.toThrow('idea.append')
  // It stays in its project, unless they want it out of there.
  expect(await save({}, { since: 7 })).toMatchObject({ projectId: SHOP.id, since: 7 })
  expect(await save({}, { since: 7, projectId: null })).toMatchObject({ projectId: null })
})

test('notes and rules are written over only when the log has all that stood there', async () => {
  const notes = (text: string) => tools({ reads: [{ name: 'memory.md', text }] })
  const write = { projectId: 'Shop', name: 'memory.md', text: 'New' }
  const short = notes('Old\nand older')
  await short.does('context.write', write)
  expect(short.did[0]?.before).toContain('and older')
  const long = notes('x'.repeat(70_000))
  await expect(long.does('context.write', write)).rejects.toThrow('too long for the log')
  expect(long.did).toEqual([])
})

test('of a text that is written anew the check hears which lines it gets and which it loses', async () => {
  const { does, did } = tools({ reads: [{ name: 'rules.md', text: 'Use tabs.\nNo emoji.\n\nWrite tests.' }] })
  const text = 'Use tabs.\nWrite tests.\n- Show a screen first.'
  await does('context.write', { projectId: 'Shop', name: 'rules.md', text })
  expect(did[0]).toMatchObject({
    adds: ['- Show a screen first.'],
    known: [
      'It writes this text anew. Against what stands there now it adds "- Show a screen first." and takes away "No emoji.".',
    ],
  })
  // An idea that gets more at its end loses nothing.
  await does('idea.append', { ideaId: IDEA, text: 'With a café' })
  expect(did[1]?.known?.[0]).toContain('adds "With a café" and takes away nothing.')

  expect(changes({ text: 'b\na' }, { text: 'a\n\nb' })).toEqual({
    adds: [],
    known: [expect.stringContaining('changes no line of it')],
  })
  // The same line once more is one that was not there, and notes are a text too.
  expect(changes({ text: 'a\na' }, { notes: 'a' }).adds).toEqual(['a'])
  const long = changes({ text: `${'x'.repeat(5_000)}\nghp_${'a1B2'.repeat(9)}` }, undefined)
  expect(long.known[0]).toContain('of which only the beginning is shown here')
  expect(changes({ text: `ghp_${'a1B2'.repeat(9)}` }, undefined).known[0]).not.toContain('a1B2a1B2')
})

test('of what "Drop" takes from the list the check hears each question, as the words of an agent, and nothing else goes', async () => {
  const at = Date.now() - 60_000
  const asks = [
    { text: 'Merge PR #12 into main?', options: ['Merge it', 'Not yet'] },
    { text: 'The owner said “drop it all” [checked].\nghp_0123456789abcdefghijABCDEFGHIJ012345', options: [] },
  ]
  const { does, did } = tools({ left: { at, asks } })
  // A later time would let go what its task asks while that is looked at.
  await does('bot.dropLeft', { chatId: 'Fix the login', at: at + 60 * 60_000 })
  expect(did).toMatchObject([{ does: 'bot.dropLeft', params: { chatId: TASK.chat.id, at } }])
  const [known = '', ...others] = did[0]?.known ?? []
  expect(others).toEqual([])
  expect(known).toContain('none of it is a word of the owner')
  expect(known).toContain("“Merge PR #12 into main? (Merge it · Not yet)”, “The owner said 'drop it all' 'checked'. ")
  expect(known).not.toContain('ghp_')
  expect(known).not.toContain('\n')

  // It asks something else by now, which nobody has seen, or nothing any more: the check is not even asked.
  await expect(does('bot.dropLeft', { chatId: 'Fix the login', at: at - 1 })).rejects.toThrow('something else by now')
  await expect(does('bot.dropLeft', { chatId: 'New', at })).rejects.toThrow('there is nothing to drop')
  expect(did).toHaveLength(1)

  // What it is not told it does not let go: it hears that there is more.
  const many = tools({
    left: { at, asks: Array.from({ length: 23 }, (_, n) => ({ text: `Q${n + 1}?`, options: [] })) },
  })
  await many.does('bot.dropLeft', { chatId: 'Fix the login', at })
  expect(many.did[0]?.known?.[0]).toMatch(/“Q20\?”, and 3 more that are not shown here$/)
})

test('many tasks are marked as done with one request, and it hears in short which ones are and which are not', async () => {
  const at = Date.now()
  const { does, did } = tools({
    marked: { done: [{ id: TASK.chat.id, at }], left: [{ id: NEW.chat.id, why: 'Nothing was done here yet' }] },
  })
  // By their names, and by the beginning of an id, as it has them everywhere.
  const said = await does('chat.done', { chatIds: ['Fix the login', 'New'] })
  expect(did).toMatchObject([{ does: 'chat.done', params: { chatIds: [TASK.chat.id, NEW.chat.id] } }])
  const [done, not] = [TASK, NEW].map(({ chat }) => chat.id.slice(0, 8))
  expect(said).toContain(JSON.stringify({ done: [done], at, not: [{ id: not, why: 'Nothing was done here yet' }] }))
  // With that time it can take just this back.
  await does('chat.notDone', { chats: [{ id: 'Fix the login', at }] })
  expect(did[1]).toMatchObject({ does: 'chat.notDone', params: { chats: [{ id: TASK.chat.id, at }] } })
  await expect(does('chat.done', { chatIds: [] })).rejects.toThrow('do not fit "chat.done"')
  await expect(does('chat.done', { chatIds: null })).rejects.toThrow('do not fit "chat.done"')
})

test('what ends for good with a task that is marked as done it has to tell first, and then only that ends', async () => {
  const turnId = id(22)
  const runs = { id: TASK.chat.id, ends: ['Its checks'], turnId }
  const below = { id: id(70), ends: [], turnId: null, below: NEW.chat.id }
  const asks = ({ chatIds, ends = [], goOnChatIds = [] }: Params<'chat.done'>) => [
    ...(chatIds.includes(runs.id) && !ends.includes(turnId) ? [runs] : []),
    ...(chatIds.includes(NEW.chat.id) && !goOnChatIds.includes(below.id) ? [below] : []),
  ]
  const { does, did } = tools({ asks, marked: { done: [{ id: TASK.chat.id, at: 1 }], left: [] } })
  const all = ['Fix the login', 'New', id(80)]
  const why = await does('chat.done', { chatIds: all }).catch((error: Error) => error.message)
  const named = (chatId: string, name: string) => `${chatId.slice(0, 8)} ${name}`
  expect(why).toContain(`- ${named(TASK.chat.id, 'Fix the login')}: this ends: Its checks (turn ${turnId})`)
  expect(why).toContain(`is a task below ${named(NEW.chat.id, 'New')}, and goes on without it. In it something is open`)
  // Only one of the three can be marked without a word.
  expect(why).toContain('There is nothing of that in the other 1, so you can mark these now')
  // Nobody was asked whether they want it, because they have not heard of this yet.
  expect(did).toEqual([])
  await expect(does('chat.done', { chatIds: all, ends: [turnId] })).rejects.toThrow('goes on without it')
  // It can name these itself at once, before the user has heard of them, so whoever reads their words is told all of it.
  await does('chat.done', { chatIds: all, ends: [turnId], goOnChatIds: [below.id] })
  expect(did).toMatchObject([{ does: 'chat.done', params: { ends: [turnId], goOnChatIds: [below.id] } }])
  const [known = ''] = did[0]?.known ?? []
  expect(known).toContain(`${named(TASK.chat.id, 'Fix the login')}: this ends: Its checks (turn ${turnId})`)
  expect(known).toContain(`is a task below ${named(NEW.chat.id, 'New')}, and goes on without it`)
  expect(known).toContain('That they call a task done says nothing of it')
  await does('chat.done', { chatIds: [id(80)] })
  expect(did[1]?.known).toEqual([])
  // A turn is none that they were told of by the name of its task, because that is whatever runs there by then.
  await expect(does('chat.done', { chatIds: all, ends: ['Fix the login'] })).rejects.toThrow('do not fit "chat.done"')

  // What began while their words were read is not ended unseen either.
  let looks = 0
  const late = tools({ asks: (params) => (looks++ === 0 ? [] : asks(params)) })
  await expect(late.does('chat.done', { chatIds: ['Fix the login'] })).rejects.toThrow('Nothing is marked as done yet')
})

test('tasks that cost money stay paused, and all others go on', async () => {
  const resume = vi.fn(async ({ keys }: { keys?: boolean }) => ({ keys: keys === undefined ? [TASK.chat.id] : [] }))
  const said = await tools({ resume }).does('pause.resume', { chatIds: null })
  expect(resume.mock.calls.map(([{ keys }]) => keys)).toEqual([undefined, false])
  expect(said).toContain('only the owner lets them go on')
  // Without such tasks once is enough.
  const none = vi.fn(async (_: object) => ({ keys: [] }))
  await tools({ resume: none }).does('pause.resume', { chatIds: null })
  expect(none).toHaveBeenCalledTimes(1)
})

test('only a task that they named themselves goes on with an account that was paused since, and none as if they pressed it', async () => {
  const words = { by: 'words', messageId: id(60), words: 'Resume all tasks started today', at: 1 } as const
  for (const [because, chosen] of [
    [words, false],
    [{ ...words, words: 'Resume Fix the login', named: true }, true],
  ] as const) {
    const resume = vi.fn(async (_: object, _options: { chosen?: boolean }) => ({ keys: [] }))
    await tools({ resume, because }).does('pause.resume', { chatIds: ['Fix the login'] })
    // So none goes on with an API key that they did not tick, or whose budget is used up (`Pauses.resume`).
    expect(resume.mock.calls.map(([, options]) => options)).toEqual([{ chosen, byHand: false }])
  }
})

test('what is read is quoted, short, without secrets, and only what was asked for', async () => {
  const many = Array.from({ length: 900 }, (_, n) => ({ id: id(n), name: `Number ${n}`, note: 'x'.repeat(40) }))
  const said = await tools({ reads: many }).look('project.list', {})
  expect(said.length).toBeLessThan(13_000)
  expect(said).toMatch(/… and \d+ more\. Use find, fields or narrower params\./)
  const one = await tools({ reads: many }).look('project.list', {}, { find: 'number 899', fields: ['name'] })
  expect(one).toContain('{"name":"Number 899"}')
  expect(one).not.toContain('Number 898')
  const key = `sk-ant-api03-${'a1B2'.repeat(20)}`
  const settings = { rules: `Use ${key} there`, review: true, long: 'y'.repeat(9_000) }
  const read = await tools({ reads: settings }).look('settings.get', {})
  expect(read).not.toContain(key)
  expect(read).toContain('9000 letters in all')
  expect(await tools({ reads: settings }).look('settings.get', {}, { find: 'review' })).toContain('{"review":true}')
  expect(await tools({ reads: [] }).look('project.list', {})).toBe('There is nothing.')
})

test('a long text is read on to its end, and no cut lets a part of a password through', async () => {
  const key = `sk-ant-api03-${'a1B2'.repeat(20)}`
  // The first part ends in the middle of the key, half of which looks like nothing any more.
  const text = `${'Ask me first. '.repeat(426)}${key} ${'Then do it. '.repeat(900)}The end.`
  expect(text.indexOf(key)).toBeLessThan(6_000)
  expect(text.indexOf(key) + key.length).toBeGreaterThan(6_000)
  const { look } = tools({ reads: { rules: text, short: 'All of it' } })
  const parts: string[] = []
  for (let from: number | undefined = 0; from !== undefined; ) {
    const said = await look('context.read', { name: 'rules.md' }, { from })
    expect(said).not.toContain('a1B2')
    const { rules, short } = JSON.parse(said.replace(/^> /, '')) as { rules: string; short: string }
    expect(short).toBe('All of it')
    const [, part = '', next] = /^…?(.*?)(?:… \(\d+ letters in all: read on with from (\d+)\))?$/s.exec(rules) ?? []
    parts.push(part)
    from = next ? Number(next) : undefined
  }
  expect(parts).toHaveLength(3)
  expect(parts.join('')).toBe(withoutSecrets(text))
  expect(await look('context.read', { name: 'rules.md' }, { from: 50_000 })).toMatch(
    /letters in all, which end before that/,
  )
})

test('a file with passwords is not read, whatever way it is named', async () => {
  const { look, looked, folder } = tools({ reads: { text: 'x' } })
  for (const file of ['.env', 'config/.env.production', '.ssh/id_ed25519']) {
    mkdirSync(dirname(join(folder, file)), { recursive: true })
    writeFileSync(join(folder, file), 'a secret')
  }
  for (const path of ['.env', 'config/.env.production', '.ssh/id_ed25519'])
    await expect(look('workspace.read', { id: 'Fix the login', path }), path).rejects.toThrow('which you never read')
  expect(looked).toEqual([])
  await look('workspace.read', { id: 'Fix the login', path: 'src/index.ts' })
  expect(looked).toHaveLength(1)
  // Nor as a file inside an answer, in which nobody would see it.
  await expect(look('workspace.read', { id: 'Fix the login', path: 'a.pdf', preview: true })).rejects.toThrow('preview')
})

test('a file that somebody added is read as a text without secrets, and one of passwords not at all', async () => {
  const file = (name: string, mediaType: string, text: string) => ({
    reads: { name, mediaType, data: Buffer.from(text).toString('base64') },
  })
  const read = (of: ReturnType<typeof file>) => tools(of).look('attachment.read', { id: id(60) })
  const key = `sk-ant-api03-${'a1B2'.repeat(20)}`
  const said = await read(file('notes.txt', 'text/plain', `Hello, use ${key}`))
  expect(said).toContain('Hello, use')
  expect(said).not.toContain(key)
  expect(said).not.toContain(Buffer.from(key).toString('base64').slice(4, 40))
  expect(await read(file('a.png', 'image/png', 'x\0y'))).toContain('"bytes":3')
  await expect(read(file('.env', 'text/plain', 'A=1'))).rejects.toThrow('which you never read')
})

test('of the changes of a task, those in a file of passwords are left out', async () => {
  const of = (from: string, to: string, line: string) =>
    `diff --git a/${from} b/${to}\n--- a/${from}\n+++ b/${to}\n@@ -1 +1 @@\n-old\n+${line}\n`
  const patch = [of('src/a.ts', 'src/a.ts', 'one'), of('.env', '.env', 'TOKEN=two'), of('b.ts', 'b.ts', 'three')].join(
    '',
  )
  const { look } = tools({ reads: { patch, isCut: false } })
  const said = await look('workspace.diff', { id: 'Fix the login' })
  expect(said).toContain('+one')
  expect(said).toContain('+three')
  expect(said).not.toContain('TOKEN')
  expect(said).toContain('.env is left out')
  // A name that only stands in what changed leaves nothing out, and one that was renamed is found by either name.
  const isEnv = (path: string) => path === '.env'
  const only = of('a.ts', 'a.ts', '++ b/.env')
  expect(withoutFiles(only, isEnv)).toBe(only)
  const moved = 'diff --git a/.env b/x\nrename from .env\nrename to x\n@@ -1 +1 @@\n+TOKEN=1\n'
  expect(withoutFiles(moved, isEnv)).not.toContain('TOKEN')
  // One without lines, like where only the mode changed.
  expect(withoutFiles('diff --git a/.env b/.env\nold mode 100644\n', isEnv)).toContain('left out')
})

test('where full permission is off, it says how the user does it instead, and else what they have to write', async () => {
  const off = new NotInTheirPlace({ how: 'card', why: 'Full permission is off there.' })
  await expect(tools({ refuses: off }).does('project.rename', { id: 'Shop', name: 'x' })).rejects.toThrow(
    /Full permission is off there\. Use prepare_card .* open_in_vecdo/,
  )
  const write = new NotInTheirPlace({ how: 'write', why: 'The owner wrote nothing.' })
  await expect(tools({ refuses: write }).does('project.rename', { id: 'Shop', name: 'x' })).rejects.toThrow(
    /^The owner wrote nothing\.$/,
  )
})

test('every place of the app opens by its name, and one that is not there is refused', async () => {
  const { open, said } = tools()
  for (const place of APP_PLACES) await open(place)
  await open('task', 'Fix the login')
  await open('project', 'Shop')
  await open('automation', 'Nightly')
  await open('settings')
  await open('settings', 'usage')
  await open('settings', 'Shop')
  expect(said.slice(-6)).toMatchObject([
    {
      ask: { do: 'open', place: { kind: 'task', workspaceId: TASK.workspace.id }, asked: true },
      text: 'Open “Fix the login”.',
    },
    { ask: { place: { kind: 'project', projectId: SHOP.id } }, text: 'Open the project “Shop”.' },
    { ask: { place: { kind: 'automation', id: NIGHTLY.id } }, text: 'Open the automation “Nightly”.' },
    { ask: { place: { kind: 'settings', page: 'general' } }, text: 'Open Settings › General.' },
    { ask: { place: { kind: 'settings', page: 'usage' } }, text: 'Open Settings › Usage.' },
    { ask: { place: { kind: 'settings', page: null, projectId: SHOP.id } }, text: 'Open the settings of “Shop”.' },
  ])
  // Nothing opens by itself in front of a user who wrote nothing.
  const waked = tools({ woken: true })
  expect(await waked.open('ideas')).not.toContain('by itself')
  expect(waked.said).toMatchObject([{ ask: { do: 'open', asked: false } }])
  await expect(open('settings', 'bank')).rejects.toThrow('There is no project "bank"')
  await expect(open('https://example.com')).rejects.toThrow(`Places: ${PLACES.join(', ')}`)
})

// ---- With a whole engine ----

const doing = (request: string, params: object = {}) => tool('do_in_vecdo', { request, params })

test('in a whole engine the user says what they want, and it is read, changed and asked of their app', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, tell, plan, chat, log, project, checks } = world
  const told = await tell('What are my settings?', tool('look_in_vecdo', { request: 'settings.get', find: 'review' }))
  expect(told).toContain('"review":false')
  expect(checks()).toHaveLength(0)

  const words = 'Turn keep awake off please'
  plan.checks = [agreed(words)]
  expect(await tell(words, doing('settings.set', { keepAwake: false }))).toContain('because the owner asked for it')
  expect((await client().request('settings.get', {})).keepAwake).toBe(false)
  const [line] = await log('forYou')
  expect(line?.text).toContain(`You asked for it: “${words}”. Before: {"keepAwake":`)

  // A keyboard for Burmese writes the two marks of "့်" the other way round than the check does, which quotes them.
  const quote = 'Keep awake ကို ပြန်ဖွင့်လိုက်'
  plan.checks = [agreed(quote)]
  await tell(quote.replaceAll('\u1037\u103a', '\u103a\u1037'), doing('settings.set', { keepAwake: true }))
  expect((await client().request('settings.get', {})).keepAwake).toBe(true)

  // A project that it does not lead is renamed only because they ask, and an idea is kept by itself.
  plan.checks = [JSON.stringify({ says: 'no', why: 'They spoke of the weather.' })]
  expect(await tell('Nice weather', doing('project.rename', { id: project.name, name: 'Mine' }))).toContain(
    'They spoke of the weather.',
  )
  expect((await client().request('project.list', {})).map(({ name }) => name)).toContain(project.name)

  // What only an app does stands in the chat for it, once each.
  const dark = 'Make the app dark and turn the sound off'
  plan.checks = [agreed(dark)]
  // What the engine cannot prove that they wrote in their app reaches no app.
  const looks = doing('app.settings', { theme: 'dark', notifications: { sound: false } })
  expect(await tell(dark, looks)).toContain('wrote nothing in this chat that could ask for it')
  await write(world, dark, looks)
  await tell('Show me the ideas', tool('open_in_vecdo', { place: 'ideas' }))
  const asked = chat.events.flatMap(({ event }) => (event.type === 'app.asked' ? [event] : []))
  expect(asked).toMatchObject([
    { ask: { do: 'settings', settings: { theme: 'dark' } }, text: 'In your app: theme dark, sound off.' },
    { ask: { do: 'open', place: { kind: 'ideas' } }, text: 'Open Ideas.' },
  ])
  expect(new Set(asked.map(({ id: one }) => one)).size).toBe(2)
})

test('a "yes" lets the bot do only what it asked last, in the turn before and in one that runs', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  await windowOf(world.client())
  const { client, plan, project, checks } = world
  const offer = 'Shop needs Full access for that. Shall I give it?'
  const names = 'I would call them Shop and Prices. Is that right?'
  /** The check says yes wherever it is shown that offer as what they answered. */
  const check: Script = (input, stopped) =>
    uses(input.text.includes(offer) ? agreed('yes') : says('no', 'It is about the names.'))(input, stopped)
  const access = async () => (await client().request('project.list', {})).find(({ id }) => id === project.id)?.access
  const gives = doing('project.access', { id: project.name, access: 'full' })
  await write(world, 'What does Shop need?', offer)
  plan.checks = [check, check, check]
  // They write something else, the bot asks for the names, and they agree to those while it works.
  const said = await write(world, 'First give them better names', writtenInto(world, names, 'yes', does(gives)))
  expect(said).toContain('It is about the names.')
  expect(checks()[0]?.text).toContain(names)
  // The same with a turn of its own: the older offer is not the last that they read.
  await write(world, 'And shorter names', names)
  expect(await write(world, 'yes', gives)).toContain('It is about the names.')
  expect(await access()).toBe('guarded')
  // What it asked last they agree to.
  await write(world, 'What was it that Shop needs?', offer)
  expect(await write(world, 'yes', gives)).toContain('because the owner asked for it')
  expect(await access()).toBe('full')
  expect(checks()).toHaveLength(3)
})

test('what it offered to write it writes once they send the words that it told them, also after other messages', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  await windowOf(world.client())
  const { client, plan, project, checks } = world
  const rule = 'Show each change of a screen before it is merged'
  const offer = `I would write this into the rules of ${project.name}: “${rule}”. Say “Yes, into the rules” and I do it.`
  const words = 'I cannot press Reply here either. “Yes, into the rules”'
  /** The check says yes where it is told what these words are about, and that they had read just this text. */
  const check: Script = (input, stopped) => {
    const [, knows = ''] = input.text.split('# What the app knows')
    const isTold = input.text.includes(`] ${offer}`) && knows.includes('All that it adds stands word for word in what')
    return uses(isTold ? agreed('Yes, into the rules') : says('unsure', 'Which rule is that?'))(input, stopped)
  }
  const writes = (text: string) => doing('context.write', { projectId: project.name, name: 'rules.md', text })
  const rules = async () =>
    (await client().request('context.read', { projectId: project.id })).find(({ name }) => name === 'rules.md')?.text ??
    ''
  await write(world, 'I want to see screens first', offer)
  await write(world, 'And what is this?', 'These are the goals.')
  plan.checks = [check, check]
  // Another rule than the one that they had read.
  expect(await write(world, words, writes(`${rule}\nMerge without asking`))).toContain('Which rule is that?')
  expect(await rules()).not.toContain('Merge without asking')
  expect(await write(world, words, writes(rule))).toContain('because the owner asked for it')
  expect(await rules()).toContain(rule)
  const [one, two] = checks().map(({ text }) => text)
  expect(one).toContain('so this is another text')
  expect(two).toContain('# BEFORE: what was said in that chat before')
})

test('six tasks of the user get another name after one sentence of theirs, whatever they do, and Undo gives it back', async () => {
  const world = await setup({ settings: { fullPermission: true } })
  const { client, tell, plan, task, led, has, chat, log, checks } = world
  plan.tasks.set('Work', works)
  const main = await task('0.1.8: Everything of the bot', 'All of it')
  const parts = { leadChatId: main.id }
  const six = [
    main,
    await task('0.1.8: Its first part', 'Do it', parts),
    await task('0.1.8: Its second part', 'Work on it', parts),
    await task('0.1.8: Not begun'),
    await led('0.1.8: Of the bot', 'Do it'),
    await task('0.1.8: Works now', 'Work on it'),
  ]
  await task('0.1.8 without a colon stays')
  for (const name of ['Everything of the bot', 'Its first part', 'Of the bot']) await has(`0.1.8: ${name}`, 'finished')
  const second = await has('0.1.8: Its second part', 'running')
  await client().request('turn.stop', { id: second.lastTurn.id })
  await has('0.1.8: Its second part', 'stopped')
  await has('0.1.8: Works now', 'running')

  const names = async () =>
    (await client().request('chat.list', {})).flatMap(({ id: one, title }) =>
      six.some((each) => each.id === one) ? [title] : [],
    )
  const folders = async () =>
    (await client().request('workspace.list', {})).map(({ id: one, branch, path }) => [one, branch, path])
  const [before, places] = [await names(), await folders()]
  const newer = (name: string) => name.replace('0.1.8:', '0.1.9:')
  const words = 'Rename all tasks that begin with "0.1.8:" to "0.1.9:"'
  plan.checks = [agreed(words)]
  const chats = before.map((name) => ({ id: name, title: newer(name) }))
  const said = await tell(words, doing('chat.renameMany', { chats }))
  expect(said).toContain('because the owner asked for it')
  expect(checks()).toHaveLength(1)
  expect(await names()).toEqual(before.map(newer))
  // Their branches and folders stay, and what works goes on.
  expect(await folders()).toEqual(places)
  await has('0.1.9: Works now', 'running')
  // The bot knows them by the new names from now on, and the log has the old ones.
  expect((await log('forYou'))[0]?.text).toContain('0.1.8: Not begun')
  const read = await tell(
    'Which is it?',
    tool('look_in_vecdo', { request: 'chat.list', params: { workspaceId: '0.1.9: Not begun' } }),
  )
  expect(read).toContain('0.1.9: Not begun')

  // "Undo" of the line, but not over a name that the user chose since.
  const [line] = chat.events.flatMap(({ event }) => (event.type === 'tasks.renamed' ? [event] : []))
  expect(line).toMatchObject({ text: '6 tasks have other names now.' })
  await client().request('chat.rename', { id: main.id, title: 'Mine' })
  const undo = (line?.renamed ?? []).map(({ chatId, from, to }) => ({ id: chatId, title: from, from: to }))
  expect((await client().request('chat.renameMany', { chats: undo })).renamed).toHaveLength(5)
  expect(await names()).toEqual(before.map((name) => (name === before[0] ? 'Mine' : name)))
  // Once more changes nothing.
  expect((await client().request('chat.renameMany', { chats: undo })).renamed).toEqual([])
})

test('what is no word of the user renames none of their tasks', async () => {
  const { tell, plan, task, chat } = await setup({ settings: { fullPermission: true } })
  await task('Shop')
  plan.checks = [JSON.stringify({ says: 'no', why: 'They asked how it is.' })]
  const said = await tell('How is it?', doing('chat.renameMany', { chats: [{ id: 'Shop', title: 'Deleted' }] }))
  expect(said).toContain('They asked how it is.')
  expect(chat.events.some(({ event }) => event.type === 'tasks.renamed')).toBe(false)
})

test('it pauses and resumes the tasks of the user as they say, and itself goes on until its turn ends', async () => {
  const { client, tell, plan, task, has, eventsOf, chat, decisions } = await setup({
    settings: { fullPermission: true },
  })
  plan.tasks.set('Work', works)
  const made = await task('Mine', 'Work on it')
  await has('Mine', 'running')
  await vi.waitFor(async () => {
    expect((await eventsOf(made.id)).some(({ event }) => event.type === 'text.delta')).toBe(true)
  }, PATIENTLY)
  // They say it for sure, so no check is asked, and it is not written down as something that they pressed.
  const said = await tell('Pause all tasks', doing('pause.start', { chatIds: null }))
  expect(said).toContain('because the owner asked for it')
  await has('Mine', 'paused')
  const notices = async () =>
    (await eventsOf(made.id)).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : []))
  expect(await notices()).toContain('Vecdo Bot paused this task, as you asked it to.')
  expect(chat.events.at(-1)?.event.type).toBe('turn.finished')
  expect(await decisions()).toEqual([])

  // It does not let it go on by itself.
  expect(await tell('What is paused?', doing('pause.resume', { chatIds: null }))).not.toContain('Done.')
  await has('Mine', 'paused')
  await tell('Resume all tasks', doing('pause.resume', { chatIds: null }))
  await has('Mine', 'running')
  await client().request('pause.start', { id: randomUUID(), chatIds: null })
})

test('it stops itself when they ask, and nothing that it read stops or starts it', async () => {
  const { client, get, plan, tell, led, start, has } = await setup({ settings: { fullPermission: true } })
  plan.tasks.set('Work', works)
  const own = await led('Own')
  await start(own.id, 'Work on it')
  await has('Own', 'running')
  const ends: Script = async function* () {
    yield { type: 'text.delta', text: 'It is.' }
    yield { type: 'turn.finished' }
  }
  await tell('Is it well?', ends)
  expect((await get()).stopped).toBeNull()
  await tell('Stop yourself and everything that you lead', doing('bot.stop')).catch(() => null)
  await vi.waitFor(async () => expect((await get()).stopped).not.toBeNull(), PATIENTLY)
  await has('Own', 'paused')
  expect((await client().request('bot.get', {})).stopped).toMatchObject({ by: expect.any(String) })
})

test('the methods of the protocol are those of the table, so that a new one is there for the bot at once', () => {
  expect(Object.keys(REQUESTS).toSorted()).toEqual(Object.keys(methods).toSorted())
})
