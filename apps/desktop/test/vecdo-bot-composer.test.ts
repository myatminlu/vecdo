// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  BOT_DEFAULTS,
  type BotSettings,
  type Model,
  type Project,
  type Settings,
  type VecdoBot,
} from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { botAccounts, botPicker, choiceNotes, choiceWords } from '../src/renderer/bot/choice.ts'
import { botRows, chipOfRef, firstProject, goneIn } from '../src/renderer/bot/mentions.ts'
import { type Chip, forChat, outgoing, partsOf, textOf } from '../src/renderer/composer/chips.ts'
import { chipParts, rowKey, typedAt } from '../src/renderer/composer/mentions.ts'
import { type EngineData, EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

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
    { id: 'w1', projectId: stf.id, name: 'Offline ဖတ်ရန် ပြင်', archivedAt: null },
    { id: 'w2', projectId: shop.id, name: 'Gone', archivedAt: 5 },
    { id: 'bot', projectId: 'c', name: 'Vecdo Bot', archivedAt: null },
  ]
  const chats = [
    { id: 'c1', workspaceId: 'w1', title: 'x', createdAt: 0, updatedAt: 3, status: 'running', lastSeq: 0 },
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
  expect(of(used)?.detail).toMatch(/^Claude · API key · Its budget is used up until 1 \w+$/)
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

test('the bot itself is offered only ticked logins of Claude with an Opus, and the choice goes to its settings', () => {
  const all = world()
  const offered = botAccounts(all.data.accounts, all.rules.logins)
  expect(offered.map(({ label }) => label)).toEqual(['Saya', 'YEC Employee'])
  expect(offered[0]?.info?.models.map(({ id, efforts }) => [id, efforts])).toEqual([['opus', ['low', 'high']]])
  const kept: unknown[] = []
  const picker = botPicker({ bot: all.bot, accounts: all.data.accounts, settings: all.settings }, (one) =>
    kept.push(one),
  )
  expect(picker.choice).toMatchObject({ account: { label: 'Saya' }, model: 'opus', effort: 'high' })
  expect(picker.own?.automatic.chosen).toBe(true)
  if (picker.choice) picker.onChoose({ ...picker.choice, effort: 'low' })
  picker.own?.automatic.onPick()
  expect(kept).toEqual([{ accountId: all.saya.id, model: 'opus', effort: 'low' }, null])
})

test('the default stands in words also while it cannot be used, and a turn that runs says that it ends as it began', () => {
  const all = world()
  const pick = (vecdoBot: Partial<BotSettings>, bot = all.bot) =>
    botPicker(
      { bot, accounts: all.data.accounts, settings: { ...all.settings, vecdoBot: { ...all.rules, ...vecdoBot } } },
      () => {},
    )
  expect(choiceWords({}, pick({}).choice)).toEqual({ who: 'Vecdo chooses', how: 'Saya now · Opus 5.6 · High' })
  // Its next message goes to Saya, but the default stays what the user chose, so that a new effort does not move it.
  const worksOn = { accountId: all.low.id, model: 'opus', effort: null }
  const held = pick({ worksOn }, { ...all.bot, instead: 'YEC Employee is paused.' })
  expect(choiceWords({ worksOn }, held.choice)).toEqual({ who: 'YEC Employee', how: 'Opus 5.6 · Automatic effort' })
  expect(held.own?.note).toContain('YEC Employee is paused.')
  const unticked = pick({ worksOn, logins: [all.saya.id] })
  expect(choiceWords({ worksOn }, unticked.choice).who).toBe('Your choice cannot be used')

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
])('its board shows the default and changes the one setting while the bot is %s', async (_, more) => {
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
  const board = holder.querySelector('aside')
  expect(board?.textContent).toContain('Saya now · Opus 5.6 · High')
  expect(board?.textContent).toContain('YEC Employee is paused.')
  const click = (find: (text: string) => boolean) =>
    act(async () => {
      const all = [...document.querySelectorAll<HTMLButtonElement>('button')]
      all.find((one) => find(one.getAttribute('aria-label') ?? one.textContent ?? ''))?.click()
    })
  await click((text) => text.startsWith('Works on'))
  await click((text) => text.startsWith('Effort'))
  await click((text) => text.startsWith('Low'))
  expect(asked).toEqual([{ vecdoBot: { worksOn: { accountId: all.saya.id, model: 'opus', effort: 'low' } } }])
})

let BotPage: typeof import('../src/renderer/bot/BotPage.tsx').BotPage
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
}, 60_000)
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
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
  expect(button?.title).toContain('Name an account for its tasks with @')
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
  await read(580)
  expect(hides()).toBe(true)
  // The box grows with the message: the end of the chat stays over it, but not while the user reads higher up.
  sizes.get(scroller)?.()
  expect(scroller.scrollTop).toBe(900)
  await read(200)
  sizes.get(scroller)?.()
  expect(scroller.scrollTop).toBe(200)
  // It comes out again once the end shows, also when nobody scrolled there: a shorter message leaves the chat more room.
  await read(580)
  expect(hides()).toBe(true)
  high = 340
  await read(560)
  expect(hides()).toBe(false)
})
