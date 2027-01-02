// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  type Chat,
  type Model,
  type Project,
  type Settings,
  type VecdoBot,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { DEFAULT_SIDE, setSideView } from '../src/renderer/board/side-view.ts'
import { botAccounts, botPicker, choiceNotes, choiceWords } from '../src/renderer/bot/choice.ts'
import { botRows, chipOfRef, firstProject, goneIn } from '../src/renderer/bot/mentions.ts'
import { type Chip, forChat, outgoing, partsOf, textOf } from '../src/renderer/composer/chips.ts'
import { rememberEffort, rememberedEffort } from '../src/renderer/composer/efforts.ts'
import { chipParts, rowKey, typedAt } from '../src/renderer/composer/mentions.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { asking, stands } from './states.ts'

// The composer of Vecdo Bot, as the owner asked on 2026-12-23: that of a conversation, with the login, model and effort
// of the bot itself, and "@" and "/" that pick projects, accounts, tasks and skills by their ids.

const model = (id: string, name: string, more: Partial<Model> = {}): Model =>
  ({ id, name, isDefault: false, efforts: ['low', 'high'], defaultEffort: null, ...more }) as Model
const account = (label: string, more: Partial<Account> = {}): Account => ({
  ...{ id: crypto.randomUUID(), family: 'claude', label, home: null, kind: 'login', budget: null, spent: 0 },
  ...{ keyHint: null, createdAt: 0, checkedAt: 0, removedAt: null },
  info: {
    ...{ signedIn: true, email: null, plan: null, limitsAt: Date.now() },
    models: [model('opus', 'Opus 5.6', { efforts: ['low', 'high', 'ultracode'] }), model('sonnet', 'Sonnet 5.6')],
    limits: [{ period: 'week', model: null, usedPercent: 36, resetsAt: Date.now() + 1e9, minutes: 10_080 }],
  } as Account['info'],
  ...more,
})
const project = (name: string, more: Partial<Project> = {}): Project => ({
  ...{ id: crypto.randomUUID(), name, path: `/Users/me/${name}`, git: true, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false },
  ...more,
})

function world() {
  const [shop, stf, hidden] = [
    project('ဆိုင်', { usedAt: 5 }),
    project('STF Mobile', { usedAt: 9 }),
    project('Old', { hiddenAt: 1 }),
  ]
  const saya = account('Saya')
  const codex = account('Myat Min', { family: 'codex' })
  const claude = account('Myat Min')
  const low = account('YEC Employee')
  const key = account('Key', { kind: 'key' })
  const bot = {
    ...{ on: true, projectId: 'c', workspaceId: 'bot', chatId: 'bot-chat', stopped: null, problem: null },
    worksOn: { accountId: saya.id, model: 'opus' },
    next: { accountId: saya.id, model: 'opus', effort: 'high' },
    board: {
      ...{ at: 0, tasks: 0, projects: 0, working: [], paused: [], waiting: [], finished: [], failed: [], pulls: [] },
      logins: [
        { accountId: saya.id, label: 'Saya', family: 'claude', left: 64, closed: null },
        { accountId: codex.id, label: 'Myat Min', family: 'codex', left: 64, closed: null },
        { accountId: low.id, label: 'YEC Employee', family: 'claude', left: 9, closed: 'has 9% left' },
      ],
      goals: [],
      brakes: { agents: { used: 0, of: 6 }, tasks: { used: 0, of: 40 }, wakes: { used: 0, of: null } },
    },
  } as unknown as VecdoBot
  const rules = { ...BOT_DEFAULTS, on: true, logins: [saya.id, codex.id, low.id], keep: 20 }
  const workspaces = [
    { id: 'w1', projectId: stf.id, name: 'Offline ဖတ်ရန် ပြင်', formerName: 'Reading on a plane', archivedAt: null },
    { id: 'w2', projectId: shop.id, name: 'Gone', archivedAt: 5 },
    { id: 'bot', projectId: 'c', name: 'Vecdo Bot', archivedAt: null },
  ]
  const chats = [
    {
      id: 'c1',
      workspaceId: 'w1',
      title: 'Offline ဖတ်ရန် ပြင်',
      createdAt: 0,
      updatedAt: 3,
      status: 'running',
      lastSeq: 0,
    },
    { id: 'c2', workspaceId: 'w2', title: 'y', createdAt: 0, updatedAt: 9, status: 'finished', lastSeq: 0 },
    { id: 'bot-chat', workspaceId: 'bot', title: 'b', createdAt: 0, updatedAt: 9, status: 'finished', lastSeq: 0 },
  ]
  const accounts = [saya, low, codex, claude, key]
  const settings = { vecdoBot: rules, skillsOff: ['off'], modelOrder: [], menuModels: [], lastUsed: {} }
  const skill = (name: string) => ({ name, description: `For ${name}`, scope: 'user', path: `/s/${name}` })
  const data = {
    ...NO_DATA,
    ...{ loaded: true, projects: [shop, stf, hidden], workspaces, chats, accounts, allAccounts: accounts, bot },
    ...{ settings, skills: [skill('decision-making'), skill('off')] },
  } as unknown as EngineData
  return {
    shop,
    stf,
    hidden,
    saya,
    codex,
    claude,
    low,
    key,
    bot,
    rules,
    data,
    settings: settings as unknown as Settings,
  }
}

const rowsOf = ({ data, rules }: ReturnType<typeof world>, sign: '@' | '/', words: string) =>
  botRows(data, rules, { all: data.skills ?? [], off: ['off'], project: null }, { sign, words, start: 0, end: 0 })

test('"@" lists projects, accounts and tasks by group, with the provider and why an account is closed', () => {
  const all = world()
  const rows = rowsOf(all, '@', '')
  expect(rows.map(({ group, name }) => [group, name])).toEqual([
    ['Projects', 'STF Mobile'],
    ['Projects', 'ဆိုင်'],
    ['Accounts for its tasks', 'Saya'],
    ['Accounts for its tasks', 'Myat Min'],
    ['Accounts for its tasks', 'YEC Employee'],
    ['Accounts for its tasks', 'Myat Min'],
    ['Accounts for its tasks', 'Key'],
    ['Tasks', 'Offline ဖတ်ရန် ပြင်'],
  ])
  const named = (id: string) => rows.find(({ ref }) => ref?.id === id)
  expect(named(all.codex.id)).toMatchObject({ detail: 'Codex · 64% left', closed: false, chip: 'Myat Min (Codex)' })
  expect(named(all.claude.id)).toMatchObject({ closed: true, chip: 'Myat Min (Claude)' })
  expect(named(all.claude.id)?.detail).toContain('Not ticked in Settings › Vecdo Bot')
  expect(named(all.low.id)).toMatchObject({ closed: true })
  expect(named(all.low.id)?.detail).toContain('kept for you')
  expect(named(all.key.id)?.detail).toContain('never uses')
  // Two of one name are two rows.
  expect(new Set(rows.map(rowKey)).size).toBe(rows.length)
})

test('"@" has a task that the user hid only once they type something, and says then that it is hidden', () => {
  const all = world()
  const hidden = { id: 'w3', projectId: all.stf.id, name: 'Offline map', archivedAt: null, hiddenAt: 5 }
  const times = { createdAt: 0, updatedAt: 4, lastSeq: 0 }
  const chat = { id: 'c3', workspaceId: 'w3', title: 'Offline map', status: 'finished', ...times }
  Object.assign(all.data, { workspaces: [...all.data.workspaces, hidden], chats: [...all.data.chats, chat] })
  const found = (words: string) =>
    rowsOf(all, '@', words).flatMap(({ group, name, detail }) => (group === 'Tasks' ? [[name, detail]] : []))
  expect(found('')).toEqual([['Offline ဖတ်ရန် ပြင်', 'STF Mobile · Working']])
  expect(found('offline')).toEqual([
    ['Offline map', 'STF Mobile · hidden'],
    ['Offline ဖတ်ရန် ပြင်', 'STF Mobile · Working'],
  ])
  // By the name that it was made with too, and it has the one of now in the list.
  expect(found('reading on')).toEqual([['Offline ဖတ်ရန် ပြင်', 'STF Mobile · Working']])
})

test('"@" says of a task how it stands, as its mark does, and not how its last turn ended', () => {
  const all = world()
  const [chat] = all.data.chats
  const says = (more: Partial<Chat>) => {
    Object.assign(all.data, { chats: [{ ...chat, ...more }] })
    return rowsOf(all, '@', 'offline').find(({ group }) => group === 'Tasks')?.detail
  }
  // Its turn runs, and only a command of it is left.
  expect(says({ status: 'running', state: stands('watches', { waitsFor: 'command' }) })).toBe('STF Mobile · Watching')
  expect(says({ status: 'finished', state: asking('Which map?') })).toBe('STF Mobile · Needs you')
  expect(says({ status: 'finished', state: stands('watches', { waitsFor: 'tasks', rests: true }) })).toBe(
    'STF Mobile · On hold',
  )
  expect(says({ status: 'finished', state: stands('done') })).toBe('STF Mobile')
})

test('"@" has an API key as one of its tasks can start on it: ticked, with room in its budget, and not paused', () => {
  const all = world()
  const [ticked, none, used, paused, other] = [
    account('Work key', { kind: 'key', budget: 20, spent: 7.6, info: null }),
    account('Old key', { kind: 'key', budget: null, spent: 3, info: null }),
    account('Shop key', { kind: 'key', budget: 5, spent: 5, info: null }),
    account('Night key', { kind: 'key', budget: 5, spent: 0, info: null, pause: { from: 1, until: null } }),
    account('Other key', { kind: 'key', budget: 50, spent: 0, info: null }),
  ]
  const accounts = [ticked, none, used, paused, other]
  const rules = { ...all.rules, keys: [ticked.id, none.id, used.id, paused.id] }
  const rows = rowsOf({ ...all, rules, data: { ...all.data, accounts } }, '@', 'key')
  const of = ({ id }: Account) => rows.find(({ ref }) => ref?.id === id)
  expect(of(ticked)).toMatchObject({ detail: 'Claude · API key · $12.40 of $20 left this month', closed: false })
  expect(of(none)).toMatchObject({ detail: 'Claude · API key · No monthly budget', closed: true })
  expect(of(used)?.detail).toMatch(/^Claude · API key · \$0 of \$5 left this month · Used up until 1 \w+$/)
  expect(of(used)?.closed).toBe(true)
  expect(of(paused)).toMatchObject({ detail: 'Claude · API key · $5 of $5 left this month · Paused', closed: true })
  expect(of(other)).toMatchObject({ closed: true })
  expect(of(other)?.detail).toContain('not ticked in Settings › Vecdo Bot')
})

test('names with spaces, Burmese and a provider are found, and a sentence after a name finds nothing', () => {
  const all = world()
  const found = (words: string) => rowsOf(all, '@', words).map(({ chip, name }) => chip ?? name)
  // A task is found by its project too.
  expect(found('stf mob')).toEqual(['STF Mobile', 'Offline ဖတ်ရန် ပြင်'])
  expect(found('ဆို')).toEqual(['ဆိုင်'])
  expect(found('ဖတ်ရန်')).toEqual(['Offline ဖတ်ရန် ပြင်'])
  expect(found('myat min codex')).toEqual(['Myat Min (Codex)'])
  expect(found('STF Mobile မှာ ကျန်တဲ့')).toEqual([])
  expect(rowsOf(all, '/', '').map(({ name }) => name)).toEqual(['model', 'decision-making'])
})

test('what is typed after "@" can have spaces, up to the next chip and on one line, and an address is none', () => {
  const at = (text: string) => typedAt(text, text.length, true)
  expect(at('Use @STF Mo')).toEqual({ sign: '@', start: 4, end: 11, words: 'STF Mo' })
  expect(at('me@example.com now')).toBeNull()
  expect(at('@STF\nMobile')).toBeNull()
  expect(at('@\uFFFC now')).toBeNull()
  expect(at('@STF Mobile /dec')).toMatchObject({ sign: '/', words: 'dec' })
  expect(at(`@${'a '.repeat(60)}`)).toBeNull()
  // Without it, like in the chat of a task, a space ends the word as before.
  expect(typedAt('Use @STF Mo', 11)).toBeNull()
})

test('what is picked goes along by its id and in its place, and only there', () => {
  const all = world()
  const [row] = rowsOf(all, '@', 'myat min codex')
  if (!row) throw new Error('no row')
  const parts = chipParts('@myat', { sign: '@', start: 0, end: 5, words: 'myat' }, row) ?? []
  const text = textOf(['Use ', ...parts, 'for it, not @Myat Min (Claude)'])
  const { words, chips } = outgoing(text)
  expect(words).toBe('Use @Myat Min (Codex) for it, not @Myat Min (Claude)')
  expect(chips).toEqual([{ at: 4, length: 17, ref: { kind: 'login', id: all.codex.id } }])
  // A message of nothing else is still one.
  expect(outgoing(textOf(parts))).toMatchObject({ words: '@Myat Min (Codex)', chips: [{ at: 0 }] })
  // Taken out, only the words are left.
  const without = partsOf(text).filter((part) => typeof part === 'string')
  expect(outgoing(textOf(without)).chips).toEqual([])
})

test('pasted into another chat it is only words, and into this one it is looked up again', () => {
  const all = world()
  const find = (ref: Parameters<typeof chipOfRef>[0]) => chipOfRef(ref, all.data, all.data.skills ?? [])
  const old: Chip = { k: 'ref', ref: { kind: 'project', id: all.stf.id }, name: 'An old name' }
  const gone: Chip = { k: 'ref', ref: { kind: 'project', id: 'nobody' }, name: 'Gone shop' }
  expect(forChat([old, ' x'], null)).toEqual(['@An old name x'])
  expect(forChat([old, ' ', gone], null, find)).toEqual([{ ...old, name: 'STF Mobile' }, ' @Gone shop'])
  expect(goneIn(textOf([old, gone]), find)).toEqual(['Gone shop'])
  expect(firstProject(textOf(['x ', old]))).toBe(all.stf.id)
  // The chat of the bot itself is nothing to name.
  expect(find({ kind: 'task', id: 'bot-chat' })).toBeNull()
})

test('the bot itself is offered only ticked accounts of Claude with an Opus, and the choice goes to its settings', () => {
  const all = world()
  const offered = botAccounts(all.data.accounts, all.rules.logins)
  expect(offered.map(({ label }) => label)).toEqual(['Saya', 'YEC Employee'])
  expect(offered[0]?.info?.models.map(({ id, efforts }) => [id, efforts])).toEqual([['opus', ['low', 'high']]])
  const kept: unknown[] = []
  const picker = botPicker({ ...all.data, bot: all.bot, settings: all.settings }, (one) => kept.push(one))
  expect(picker.choice).toMatchObject({ account: { label: 'Saya' }, model: 'opus', effort: 'high' })
  expect(picker.own.chosen).toBeNull()
  if (picker.choice) picker.onChoose({ ...picker.choice, effort: 'low' })
  picker.own.automatic.onPick()
  expect(kept).toEqual([{ accountId: all.saya.id, model: 'opus', effort: 'low' }, null])
})

test('the default stands in words also while it cannot be used, and a turn that runs says that it ends as it began', () => {
  const all = world()
  const pick = (vecdoBot: Partial<BotSettings>, bot = all.bot) =>
    botPicker({ ...all.data, bot, settings: { ...all.settings, vecdoBot: { ...all.rules, ...vecdoBot } } }, () => {})
  expect(choiceWords({}, pick({}).choice)).toEqual({ who: 'Vecdo chooses', how: 'Saya now · Opus 5.6 · High' })
  // Its next message goes to Saya, but the default stays what the user chose, so that a new effort does not move it.
  const worksOn = { accountId: all.low.id, model: 'opus', effort: null }
  const held = pick({ worksOn }, { ...all.bot, instead: 'YEC Employee is paused.' })
  expect(choiceWords({ worksOn }, held.choice)).toEqual({ who: 'YEC Employee', how: 'Opus 5.6 · Automatic effort' })
  expect(held.own).toMatchObject({ chosen: all.low.id, instead: 'YEC Employee is paused.' })
  const unticked = pick({ worksOn, logins: [all.saya.id] })
  expect(choiceWords({ worksOn }, unticked.choice).who).toBe('Your choice cannot be used')
  // It stays what the user chose, and its row says why it cannot be used.
  expect(unticked.own.chosen).toBe(all.low.id)

  const chat = (status: string, effort: string) =>
    [{ id: 'bot-chat', lastTurn: { status, accountId: all.saya.id, model: 'opus', effort } }] as never
  const notes = (status: string, effort: string) => choiceNotes(all.bot, chat(status, effort), all.data.accounts)
  expect(notes('running', 'low')).toEqual([expect.stringContaining('counts from its next turn')])
  expect([notes('running', 'high'), notes('finished', 'low')]).toEqual([[], []])
})

test.each([
  ['on', {}],
  ['off', { on: false }],
  ['stopped', { stopped: { at: 0, by: 'user', tasks: 0, kept: 0, events: 0 } }],
])(
  'beside its chat stands the default, where the user changes the one setting, while the bot is %s',
  async (_, more) => {
    setSideView({ open: ['bot'], groups: {} })
    const all = world()
    const asked: unknown[] = []
    const client = {
      ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {} },
      request: async (method: string, params: unknown) => {
        if (method === 'settings.set') asked.push(params)
        return null
      },
    } as unknown as EngineClient
    const holder = document.createElement('div')
    document.body.append(holder)
    const root = createRoot(holder)
    unmounts.push(() => act(() => root.unmount()))
    const nothing = () => {}
    const bot = { ...all.bot, ...more, instead: 'YEC Employee is paused.' } as VecdoBot
    await act(async () =>
      root.render(
        createElement(BotPage, {
          ...{ state: new EngineState(client), data: { ...all.data, bot }, bot, board: true, room: true, busy: false },
          ...{
            onRoom: nothing,
            onResume: nothing,
            onOpenTask: nothing,
            onManage: nothing,
            onOpenSkill: nothing,
            onOpenProject: nothing,
          },
          onSettings: nothing,
        }),
      ),
    )
    const beside = holder.querySelector('aside')
    expect(beside?.textContent).toContain('Saya now · Opus 5.6 · High')
    expect(beside?.textContent).toContain('YEC Employee is paused.')
    const click = (find: (text: string) => boolean) =>
      act(async () => {
        const all = [...document.querySelectorAll<HTMLButtonElement>('button')]
        all.find((one) => find(one.getAttribute('aria-label') ?? one.textContent ?? ''))?.click()
      })
    await click((text) => text.startsWith('Works on'))
    await click((text) => text.startsWith('Effort'))
    await click((text) => text.startsWith('Low'))
    expect(asked).toEqual([{ vecdoBot: { worksOn: { accountId: all.saya.id, model: 'opus', effort: 'low' } } }])
  },
)

test('each account and model that the bot itself cannot use says why, in a few words and in a sentence', () => {
  const all = world()
  const { own } = botPicker({ ...all.data, bot: all.bot, settings: all.settings }, () => {})
  const why = (one: Account) => own.notAccount(one)
  expect(why(all.key)).toEqual({
    short: 'Never an API key',
    long: 'Vecdo Bot itself never works on an API key. Its tasks can use one that you tick in Settings › Vecdo Bot.',
  })
  expect(why(all.codex)).toMatchObject({ short: 'Claude only', long: expect.stringContaining('tasks can use Codex.') })
  expect(why(all.claude)).toMatchObject({
    short: 'Not ticked for the bot',
    long: expect.stringContaining('Tick it in'),
  })
  const without = { ...all.saya.info, models: [model('sonnet', 'Sonnet 5.6')] } as Account['info']
  expect(why({ ...all.saya, info: without })).toMatchObject({ short: 'Has no Opus' })
  // Its row says itself that nobody is signed in.
  expect(why({ ...all.claude, info: null })).toBeNull()
  const no = (family: Account['family'], id: string, name: string) =>
    own.notModel({ key: `${family}:${id}`, family, model: model(id, name) })
  expect(no('codex', 'gpt', 'GPT-6 Sol')).toMatchObject({ short: 'Claude only' })
  expect(no('claude', 'sonnet', 'Sonnet 5.6')).toMatchObject({ short: 'Opus only' })
  expect(no('claude', 'claude-opus-4', 'Opus 4')).toMatchObject({ short: 'On no ticked account' })
})

let BotPage: typeof import('../src/renderer/bot/BotPage.tsx').BotPage
let menus: typeof import('../src/renderer/composer/ModelMenu.tsx') &
  typeof import('../src/renderer/composer/ConnectAccount.tsx')
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  Element.prototype.scrollIntoView = () => {}
  ;({ BotPage } = await import('../src/renderer/bot/BotPage.tsx'))
  menus = {
    ...(await import('../src/renderer/composer/ModelMenu.tsx')),
    ...(await import('../src/renderer/composer/ConnectAccount.tsx')),
  }
}, 60_000)
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  setSideView(DEFAULT_SIDE)
  localStorage.clear()
})

test('on its page a row that is picked is sent as a reference, and the account button is that of the bot itself', async () => {
  const all = world()
  const asked: { method: string; params: Record<string, unknown> }[] = []
  const client = {
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    write: (params: Record<string, unknown>): unknown => client.request('turn.start', params as never),
    request: async (method: string, params: Record<string, unknown>) => {
      asked.push({ method, params })
      return null
    },
  } as unknown as EngineClient
  localStorage.setItem('vecdo.drafts', JSON.stringify({ 'chat:bot-chat': { text: '@stf mob', at: 1 } }))
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const nothing = () => {}
  const page = createElement(BotPage, {
    ...{ state: new EngineState(client), data: all.data, bot: all.bot, board: false, room: true, busy: false },
    ...{
      onRoom: nothing,
      onResume: nothing,
      onOpenTask: nothing,
      onManage: nothing,
      onOpenSkill: nothing,
      onOpenProject: nothing,
    },
    onSettings: nothing,
  })
  await act(async () => root.render(page))
  const button = [...holder.querySelectorAll('button')].find((one) => one.textContent?.includes('Bot itself'))
  expect(button?.textContent).toContain('Saya')
  expect(button?.textContent).toContain('Opus 5.6')
  expect(button?.title).toBe('Account of Vecdo Bot itself. Your tasks keep their own accounts.')
  const box = holder.querySelector<HTMLElement>('[contenteditable]')
  expect(box?.textContent).toBe('@stf mob')

  // The cursor at the end of what is typed shows the list with its headings.
  const node = box?.firstChild
  if (!box || !node) throw new Error('no box')
  await act(async () => {
    box.focus()
    getSelection()?.collapse(node, node.textContent?.length ?? 0)
    document.dispatchEvent(new Event('selectionchange'))
    box.dispatchEvent(new KeyboardEvent('keyup', { key: 'b', bubbles: true }))
  })
  const list = holder.querySelector('[role="listbox"]')
  expect(list?.getAttribute('aria-label')).toBe('Projects, accounts and tasks')
  expect(list?.textContent).toContain('Projects')
  expect(list?.querySelectorAll('[role="option"]')).toHaveLength(2)

  // Escape closes the list of this word alone: a new "@" at the same place opens it again.
  const key = (name: string) =>
    act(
      async () => void box.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })),
    )
  const write = (words: string) =>
    act(async () => {
      box.replaceChildren(document.createTextNode(words))
      getSelection()?.collapse(box.firstChild, words.length)
      box.dispatchEvent(new Event('input', { bubbles: true }))
      document.dispatchEvent(new Event('selectionchange'))
    })
  await key('Escape')
  expect(holder.querySelector('[role="listbox"]')).toBeNull()
  await write('')
  await write('@stf')
  expect(holder.querySelector('[role="listbox"]')).not.toBeNull()
})

test('a sent message carries the reference, the files stay possible, and what is gone is not sent', async () => {
  const all = world()
  const sent: Record<string, unknown>[] = []
  const client = {
    onTerminal: () => {},
    watch: async () => {},
    unwatch: async () => {},
    write: (params: Record<string, unknown>): unknown => client.request('turn.start', params as never),
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'turn.start') sent.push(params)
      return null
    },
  } as unknown as EngineClient
  const show = async (name: string, id: string) => {
    const text = textOf(['In ', { k: 'ref', ref: { kind: 'project', id }, name }, ' please'])
    localStorage.setItem('vecdo.drafts', JSON.stringify({ [`chat:${name}`]: { text, at: 1 } }))
    const holder = document.createElement('div')
    document.body.append(holder)
    const root = createRoot(holder)
    unmounts.push(() => act(() => root.unmount()))
    const nothing = () => {}
    const bot = { ...all.bot, chatId: name }
    await act(async () =>
      root.render(
        createElement(BotPage, {
          ...{ state: new EngineState(client), data: { ...all.data, bot }, bot, board: false, room: true, busy: false },
          ...{
            onRoom: nothing,
            onResume: nothing,
            onOpenTask: nothing,
            onManage: nothing,
            onOpenSkill: nothing,
            onOpenProject: nothing,
          },
          onSettings: nothing,
        }),
      ),
    )
    await act(async () => holder.querySelector<HTMLButtonElement>('button[aria-label="Send"]')?.click())
    return holder
  }
  const holder = await show('STF Mobile', all.stf.id)
  expect(holder.querySelector('button[aria-label="Add files or a folder"]')).not.toBeNull()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    text: 'In @STF Mobile please',
    chips: [{ at: 3, length: 11, ref: { kind: 'project', id: all.stf.id } }],
  })
  const gone = await show('Nobody', 'nobody')
  expect(sent).toHaveLength(1)
  expect(gone.textContent).toContain('“Nobody” is not in Vecdo any more')
})

test('in the empty chat its character looks at the box while the user writes, and only then', async () => {
  const all = world()
  const client = {
    ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {}, request: async () => null },
  } as unknown as EngineClient
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const nothing = () => {}
  await act(async () =>
    root.render(
      createElement(BotPage, {
        ...{ state: new EngineState(client), data: all.data, bot: all.bot, board: false, room: true, busy: false },
        ...{ onRoom: nothing, onResume: nothing, onOpenTask: nothing, onOpenSkill: nothing, onOpenProject: nothing },
        ...{ onManage: nothing, onSettings: nothing },
      }),
    ),
  )
  const listens = () => holder.querySelector('svg[data-mood]')?.hasAttribute('data-listening')
  expect(holder.textContent).toContain('What should get done?')
  expect(listens()).toBe(false)
  const box = holder.querySelector<HTMLElement>('[contenteditable]')
  await act(async () => {
    box?.replaceChildren(document.createTextNode('ဆိုင်'))
    box?.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(listens()).toBe(true)
  // Its timer began before this one.
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 1_600))))
  expect(listens()).toBe(false)
})

test('once its chat has messages its character sits on the box, and hides from what is read higher up', async () => {
  const all = world()
  const client = {
    ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {}, request: async () => null },
  } as unknown as EngineClient
  const sizes = new Map<Element, () => void>()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      changed: () => void
      constructor(changed: () => void) {
        this.changed = changed
      }
      observe(box: Element) {
        sizes.set(box, this.changed)
      }
      unobserve() {}
      disconnect() {}
    },
  )
  unmounts.push(() => vi.unstubAllGlobals())
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const nothing = () => {}
  const chats = all.data.chats.map((chat) => (chat.id === 'bot-chat' ? { ...chat, lastSeq: 9 } : chat))
  await act(async () =>
    root.render(
      createElement(BotPage, {
        ...{ state: new EngineState(client), data: { ...all.data, chats }, bot: all.bot, board: false, room: true },
        ...{ busy: false, onRoom: nothing, onResume: nothing, onOpenTask: nothing, onOpenSkill: nothing },
        ...{ onOpenProject: nothing, onManage: nothing, onSettings: nothing },
      }),
    ),
  )
  const drawn = holder.querySelectorAll('svg[data-mood]')
  expect([...drawn].map((one) => one.getAttribute('width'))).toEqual(['52'])
  const hides = () => drawn[0]?.closest('[data-hides]') !== null
  // The box over the composer, of 300 pixels in which 900 scroll.
  const scroller = [...sizes.keys()].find((box) => box.previousElementSibling === null && box.nextElementSibling)
  if (!scroller) throw new Error('nothing scrolls')
  let high = 300
  Object.defineProperties(scroller, { scrollHeight: { value: 900 }, clientHeight: { get: () => high } })
  const read = (scrollTop: number) =>
    act(async () => {
      scroller.scrollTop = scrollTop
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
    })
  await read(600)
  expect(hides()).toBe(false)
  // The box grows with the message: the end of the chat stays over it, but not once the user went up, however little.
  sizes.get(scroller)?.()
  expect(scroller.scrollTop).toBe(900)
  for (const top of [580, 200]) {
    await read(top)
    expect(hides()).toBe(true)
    sizes.get(scroller)?.()
    expect(scroller.scrollTop).toBe(top)
  }
  // It comes out again once the end shows, also when nobody scrolled there: a shorter message leaves the chat more room.
  await read(580)
  expect(hides()).toBe(true)
  high = 340
  await read(560)
  expect(hides()).toBe(false)
})

const gpt = model('gpt', 'GPT-6 Sol')
/** Its page, with the menus and the ways of the shell around it. `accounts` and `settings` in the place of the usual ones. */
async function pageOf(
  all: ReturnType<typeof world>,
  more: { accounts?: Account[]; settings?: Partial<Settings>; bot?: Partial<VecdoBot>; chats?: unknown[] } = {},
) {
  const asked: { method: string; params: unknown }[] = []
  const client = {
    ...{ onTerminal: () => {}, watch: async () => {}, unwatch: async () => {} },
    request: async (method: string, params: unknown) => {
      asked.push({ method, params })
      return method === 'agent.list' ? [] : null
    },
  } as unknown as EngineClient
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  const nothing = () => {}
  const [onSettings, openAccounts, editModels] = [vi.fn(), vi.fn(), vi.fn()]
  const accounts = more.accounts ?? all.data.accounts
  const bot = { ...all.bot, ...more.bot }
  const settings = { ...all.settings, ...more.settings } as Settings
  const chats = (more.chats ?? all.data.chats) as EngineData['chats']
  const data = { ...all.data, accounts, allAccounts: accounts, bot, settings, chats }
  const page = createElement(BotPage, {
    ...{ state: new EngineState(client), data, bot, board: false, room: true, busy: false, onSettings },
    ...{ onRoom: nothing, onResume: nothing, onOpenTask: nothing, onOpenSkill: nothing, onOpenProject: nothing },
    onManage: nothing,
  })
  await act(async () =>
    root.render(
      createElement(
        menus.Connecting,
        { value: { client, accounts, openAccounts } },
        createElement(menus.EditModels, { value: editModels }, page),
      ),
    ),
  )
  const settingsSet = () => asked.filter(({ method }) => method === 'settings.set').map(({ params }) => params)
  return { holder, asked, settingsSet, onSettings, openAccounts, editModels, data }
}
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('button')]
const press = (start: string) =>
  act(async () => {
    const found = buttons().find((one) => (one.getAttribute('aria-label') ?? one.textContent ?? '').startsWith(start))
    if (!found) throw new Error(`no "${start}" in: ${buttons().map((one) => one.textContent)}`)
    found.click()
  })
/** The rows of the menus that are open, by all that they say. */
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]')]
const menuRows = () => menuItems().map((row) => row.textContent ?? '')
const rowNamed = (start: string) => menuItems().find((row) => row.textContent?.startsWith(start))
const menuSays = () => [...document.querySelectorAll('[role="menu"]')].map((menu) => menu.textContent).join(' | ')
const key = (name: string) =>
  act(async () => {
    const more = { key: name, bubbles: true, cancelable: true }
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', more))
  })

test('the menu of the bot says first whose account it is, then what it can work on, and the rest with why not', async () => {
  const all = world()
  const { settingsSet } = await pageOf(all)
  await press('Bot itself')
  const [menu] = document.querySelectorAll('[role="menu"]')
  const head = document.getElementById(menu?.getAttribute('aria-labelledby') ?? '')
  expect(head?.textContent).toBe('Account of Vecdo Bot itselfYour tasks keep their own accounts.')
  expect(menu?.textContent?.startsWith(head?.textContent ?? '-')).toBe(true)
  expect(menuRows()).toEqual([
    'Let Vecdo chooseMost left',
    'SSayaOpus 5.664%',
    'YYEC EmployeeOpus 5.664%',
    'MMyat MinNot ticked for the bot',
    'MMyat MinClaude only',
    'KKeyNever an API key',
    'ModelOpus 5.6',
    'EffortHigh',
    'Tick accounts for the bot',
    'Add account',
  ])
  // What is chosen has the check and the keys, and no word about it: Vecdo chooses.
  const chosen = menuItems().filter((row) => row.getAttribute('aria-checked') === 'true')
  expect(chosen.map((row) => row.textContent)).toEqual(['Let Vecdo chooseMost left'])
  expect(document.activeElement).toBe(chosen[0])
  // A press on one that it cannot use changes nothing, and the menu stays, with what it says.
  const greyed = menuItems().find((row) => row.textContent?.includes('Claude only'))
  expect(greyed?.getAttribute('aria-disabled')).toBe('true')
  expect(greyed?.title).toBe('Vecdo Bot itself works only with Claude for now. Its tasks can use Codex.')
  await act(async () => greyed?.click())
  expect([settingsSet(), menuRows().length]).toEqual([[], 10])
  // One that it can use is chosen with the same model and effort.
  await press('YYEC Employee')
  const worksOn = { accountId: all.low.id, model: 'opus', effort: 'high' }
  expect(settingsSet()).toEqual([{ vecdoBot: { worksOn } }])
  expect(menuRows()).toEqual([])
})

test('the arrows go from row to row of that menu and into the menus beside it, and Escape goes back step by step', async () => {
  const all = world()
  await pageOf(all, {
    settings: { vecdoBot: { ...all.rules, worksOn: { accountId: all.saya.id, model: 'opus' } } } as never,
  })
  const has = () => document.activeElement?.textContent
  await press('Bot itself')
  expect(has()).toBe('SSayaOpus 5.664%')
  for (const row of ['Let Vecdo chooseMost left', 'Add account', 'Tick accounts for the bot', 'EffortAutomatic']) {
    await key('ArrowUp')
    expect(has()).toBe(row)
  }
  await key('ArrowRight')
  // The levels have the keys: none is chosen yet, so the first.
  expect(has()).toBe('Low')
  await key('End')
  expect(has()).toBe('High')
  await key('Escape')
  expect([has(), menuRows().includes('Low')]).toEqual(['EffortAutomatic', false])
  await key('Home')
  expect(has()).toBe('Let Vecdo chooseMost left')
  await key('Escape')
  expect(menuRows()).toEqual([])
})

test('what the menu of the bot says only sometimes stands there only then: a turn that runs, and another account', async () => {
  const all = world()
  const turn = (status: string) => [
    {
      ...all.data.chats.find(({ id }) => id === 'bot-chat'),
      lastTurn: { status, accountId: all.saya.id, model: 'opus' },
    },
  ]
  const says = async (more: Parameters<typeof pageOf>[1]) => {
    await pageOf(all, more)
    await press('Bot itself')
    const words = menuSays()
    for (const unmount of unmounts.splice(0)) unmount()
    document.body.replaceChildren()
    return words
  }
  const next = 'It works now, so your choice counts from its next turn.'
  const tip = 'For one task, write @ and the account in your message to the bot.'
  expect(await says({ chats: turn('running') })).toContain(next + tip)
  const resting = await says({ chats: turn('finished') })
  expect([resting.includes(next), resting.includes(tip)]).toEqual([false, true])
  const instead = 'YEC Employee is paused. Until that changes, it works on Saya.'
  expect(resting).not.toContain('Until that changes')
  expect(await says({ bot: { instead } })).toContain(`Your tasks keep their own accounts.${instead}`)
})

test('what is chosen for the bot is for the bot alone, and what the chats remember does not count for it', async () => {
  const all = world()
  rememberEffort('claude:opus', 'low')
  const { settingsSet } = await pageOf(all, {
    settings: { lastUsed: { claude: { model: 'sonnet', effort: 'low' } } } as never,
  })
  await press('Bot itself')
  // Not the effort that the chats used last with this model.
  expect(rowNamed('Effort')?.textContent).toBe('EffortHigh')
  await press('Effort')
  // Vecdo chooses the account now, and a level is chosen for one account.
  expect(menuSays()).toContain('Choosing one also keeps the bot on Saya.')
  await press('High')
  await press('Bot itself')
  await press('Let Vecdo choose')
  const worksOn = { accountId: all.saya.id, model: 'opus', effort: 'high' }
  expect(settingsSet()).toEqual([{ vecdoBot: { worksOn } }, { vecdoBot: { worksOn: null } }])
  expect(rememberedEffort('claude:opus')).toBe('low')
})

test('its models are those of every menu with their shortcuts, and one that it cannot use says why, also by a shortcut', async () => {
  const all = world()
  const accounts = all.data.accounts.map((one) =>
    one.id === all.codex.id ? { ...one, info: { ...one.info, models: [gpt] } as Account['info'] } : one,
  )
  const modelOrder = ['codex:gpt', 'claude:sonnet', 'claude:opus']
  const { settingsSet } = await pageOf(all, { accounts, settings: { modelOrder } })
  const shortcut = (key: string) =>
    act(
      async () =>
        void window.dispatchEvent(
          new KeyboardEvent('keydown', { key, ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }),
        ),
    )
  await shortcut('3')
  const worksOn = { accountId: all.saya.id, model: 'opus', effort: null }
  expect(settingsSet()).toEqual([{ vecdoBot: { worksOn } }])
  expect(menuRows()).toEqual([])
  // Its menu comes with the models beside it, where the keys are.
  await shortcut('1')
  expect(menuRows().slice(-3)).toEqual(['Opus 5.6', 'GPT-6 SolClaude only', 'Sonnet 5.6Opus only'])
  expect(document.activeElement?.getAttribute('placeholder')).toBe('Search models')
  expect(menuSays()).toContain('Not for the bot itselfGPT-6 Sol')
  const greyed = rowNamed('Sonnet 5.6')
  expect(greyed?.getAttribute('aria-disabled')).toBe('true')
  expect(greyed?.title).toBe('Vecdo Bot itself works only with an Opus for now. Its tasks can use this model.')
  await press('GPT-6 Sol')
  await press('Sonnet 5.6')
  expect(settingsSet()).toHaveLength(1)
  await press('Opus 5.6')
  expect([settingsSet().length, menuRows()]).toEqual([2, []])
})

test('from the menu of the bot are ways to one more account and to the ticks', async () => {
  const all = world()
  const { onSettings, openAccounts, settingsSet } = await pageOf(all)
  await press('Bot itself')
  await press('Add account')
  expect(openAccounts).toHaveBeenCalledWith(true)
  await press('Bot itself')
  await press('Tick accounts for the bot')
  expect(onSettings).toHaveBeenCalledTimes(1)
  expect(settingsSet()).toEqual([])
})

test('with accounts that are not ticked the menu says so, and with none of Claude its box connects one', async () => {
  const all = world()
  const none = { vecdoBot: { ...all.rules, logins: [], worksOn: null } }
  const bot = { worksOn: null, next: null, problem: 'No Claude account is ticked in Settings › Vecdo Bot.' }
  await pageOf(all, { settings: none, bot })
  await press('Bot itself')
  expect(rowNamed('SSaya')?.textContent).toBe('SSayaNot ticked for the bot')
  await press('Model')
  expect(rowNamed('Opus 5.6')?.textContent).toBe('Opus 5.6On no ticked account')
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()

  // Codex is signed in, which the chats use. The bot itself needs one of Claude, and says so in its own box.
  const { openAccounts } = await pageOf(all, { accounts: [all.codex], settings: none, bot })
  await press('Connect an account')
  expect(menuRows()).toEqual([
    expect.stringMatching(/^ClaudeNeeds a paid Claude plan/),
    'CodexVecdo Bot itself works only with Claude for now',
    'AntigravityVecdo Bot itself works only with Claude for now',
  ])
  expect(rowNamed('Codex')?.disabled).toBe(true)
  expect(document.body.textContent).toContain('Then tick it in Settings › Vecdo Bot.')
  expect(openAccounts).not.toHaveBeenCalled()
})
