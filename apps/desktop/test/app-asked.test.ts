// @vitest-environment jsdom
import { APP_PLACES, type AppAsk, AppSettings, NOTE_KINDS, SETTINGS_PLACES } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, test, vi } from 'vitest'
import { DEFAULT_APPEARANCE } from '../src/renderer/appearance/plan.ts'
import { setAppearance } from '../src/renderer/appearance/prefs.ts'
import { AppAskedLine } from '../src/renderer/bot/AppAskedLine.tsx'
import {
  AppAsked,
  type AppNow,
  didOf,
  FRESH_MS,
  keepDid,
  OPENS_MS,
  routeOf,
  settingsAfter,
  settingsBefore,
  type Updates,
  updateApp,
  updateState,
} from '../src/renderer/bot/app-asked.ts'
import { DEFAULT_PREFS } from '../src/renderer/notify/plan.ts'
import { transcript } from '../src/renderer/task/transcript.ts'
import type { UpdateState, UpdateStatus } from '../src/shared/updates.ts'

// What Vecdo Bot asks of the app itself, because the user wrote so: it is done once in each app, without a press, never in
// front of a user who does something else, and what was there before comes back with Undo.

// Before the look of the app is read, which asks the system for it.
vi.hoisted(() => {
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {} })) as never
})
let n = 0
beforeEach(() => void n++)
const NOW: AppNow = {
  ...{ appearance: DEFAULT_APPEARANCE, notes: DEFAULT_PREFS },
  ...{ spelling: true, keepKeyboard: true, autoUpdate: true },
}

function line(ask: AppAsk, { ago = 0, may = true, there = true, works = false, id = `line-${n}` } = {}) {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const holder = document.createElement('div')
  const root = createRoot(holder)
  const went: unknown[] = []
  const at = Date.now() - ago
  const show = (now: { may: boolean }) => {
    const value = { go: (to: unknown) => void went.push(to), isThere: () => there, mayOpen: () => now.may, works }
    act(() =>
      root.render(
        createElement(AppAsked, { value }, createElement(AppAskedLine, { id, at, ask, text: 'In your app: x.' })),
      ),
    )
  }
  show({ may })
  const named = (name: string) => [...holder.querySelectorAll('button')].find((one) => one.textContent === name)
  const press = (name: string) => act(() => named(name)?.click())
  return { holder, went, named, press, show, unmount: () => act(() => root.unmount()) }
}
const look = () => JSON.parse(localStorage.getItem('vecdo.appearance') ?? '{}') as Record<string, unknown>
const OPEN: AppAsk = { do: 'open', place: { kind: 'ideas' }, asked: true }

test('every place that the bot can name is a page of the app', () => {
  for (const kind of APP_PLACES) expect(routeOf({ kind }), kind).toHaveProperty('kind')
  expect(routeOf({ kind: 'aside' })).toEqual({ kind: 'decisions', tab: 'aside' })
  expect(routeOf({ kind: 'task', workspaceId: 't' })).toEqual({ kind: 'task', workspaceId: 't' })
  for (const page of SETTINGS_PLACES) expect(routeOf({ kind: 'settings', page })).toEqual({ kind: 'settings', page })
  expect(routeOf({ kind: 'settings', page: null, projectId: 'p' })).toEqual({ kind: 'settings', page: 'project:p' })
})

test('a place opens by itself once, right after they asked, and only when they do nothing else', () => {
  const asked = line(OPEN)
  expect(asked.went).toEqual([{ kind: 'ideas' }])
  asked.unmount()
  // Shown again, like when they come back to the chat, it is a button.
  const again = line(OPEN)
  expect(again.went).toEqual([])
  again.press('Open')
  expect(again.went).toEqual([{ kind: 'ideas' }])

  // They write something, or look elsewhere: it waits, and opens once that is over.
  const busy = line(OPEN, { id: 'busy', may: false })
  expect(busy.went).toEqual([])
  busy.show({ may: true })
  expect(busy.went).toHaveLength(1)
  // An old one, one that nobody asked for, and one whose place is gone, never does.
  expect(line(OPEN, { id: 'old', ago: OPENS_MS + 1 }).went).toEqual([])
  expect(line({ ...OPEN, asked: false }, { id: 'woken' }).went).toEqual([])
  const gone = line(OPEN, { id: 'gone', there: false })
  expect(gone.went).toEqual([])
  expect(gone.named('Open')).toBeUndefined()
  expect(gone.holder.textContent).toContain('It is not there any more.')
})

test('a setting of the app changes at once and once, and Undo gives back exactly what was there', () => {
  const ask: AppAsk = { do: 'settings', settings: { theme: 'dark', notifications: { kinds: { done: false } } } }
  const first = line(ask)
  expect(look().theme).toBe('dark')
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(first.holder.textContent).toContain('Done')
  expect(JSON.parse(localStorage.getItem('vecdo.notifications') ?? '{}')).toMatchObject({
    ...{ kinds: { done: false, needs: true }, sound: true },
  })
  // They change it themselves later: seeing the line again does not do it once more.
  act(() => setAppearance({ ...DEFAULT_APPEARANCE, theme: 'light' }))
  first.unmount()
  const later = line(ask)
  expect(look().theme).toBe('light')
  later.press('Undo')
  expect(look().theme).toBe('system')
  expect(later.holder.textContent).toContain('Undone')
  expect(later.named('Undo')).toBeUndefined()
})

test('an app that sees an old line for the first time does nothing by itself', () => {
  const old = line({ do: 'settings', settings: { text: 'larger' } }, { ago: FRESH_MS + 1 })
  expect(look().text).not.toBe('larger')
  expect(old.holder.textContent).toContain('Not done in this app.')
  old.press('Do it here')
  expect(look().text).toBe('larger')
  old.press('Undo')
  expect(look().text).not.toBe('larger')
})

test('only what was named changes, and what was there before is only that', () => {
  const change = AppSettings.parse({ lessMotion: true, notifications: { sound: false, kinds: { bot: false } } })
  expect(settingsBefore(NOW, change)).toEqual({
    lessMotion: false,
    notifications: { sound: true, kinds: { bot: true } },
  })
  const after = settingsAfter(NOW, change)
  expect(after).toEqual({
    ...NOW,
    appearance: { ...DEFAULT_APPEARANCE, lessMotion: true },
    notes: { ...DEFAULT_PREFS, sound: false, kinds: { ...DEFAULT_PREFS.kinds, bot: false } },
  })
  expect(settingsAfter(after, settingsBefore(NOW, change))).toEqual(NOW)
  expect(Object.keys(DEFAULT_PREFS.kinds).toSorted()).toEqual([...NOTE_KINDS].toSorted())
  // Each setting of the protocol can be changed and given back.
  for (const key of Object.keys(AppSettings.shape)) {
    const given = { theme: 'dark', text: 'small', notifications: { badge: false } }[key] ?? false
    const one = { [key]: given } as AppSettings
    const back = settingsBefore(NOW, one)
    expect(Object.keys(back), key).toEqual([key])
    expect(settingsAfter(settingsAfter(NOW, one), back), key).toEqual(NOW)
  }
})

test('what it did is remembered for the newest lines alone', () => {
  for (let one = 0; one < 260; one++) keepDid(`many-${one}`, { at: Date.now() + one })
  expect(didOf('many-0')).toBeNull()
  expect(didOf('many-259')).not.toBeNull()
  expect(didOf('constructor')).toBeNull()
})

const status = (state: UpdateState, more: Partial<UpdateStatus> = {}): UpdateStatus => ({
  ...{ version: '0.1.8', auto: true, checkedAt: null, state, updatedFrom: null, notInstalled: null, waitingFor: null },
  ...more,
})
/** An app whose updates go through these states once it looks. */
function updates(now: UpdateState, ...then: UpdateState[]) {
  const did: string[] = []
  let listener: ((status: UpdateStatus) => void) | null = null
  const app: Updates = {
    status: async () => status(now),
    onStatus: (heard) => {
      listener = heard
      return () => (listener = null)
    },
    check: () => {
      did.push('check')
      for (const state of then) listener?.(status(state))
    },
    restart: async (when) => did.push(`restart ${when}`),
  }
  return { app, did, hears: () => listener !== null }
}

test('it looks for the newest version and restarts with it, and stops where there is none', async () => {
  const ready = { kind: 'ready', version: '0.1.9' } as const
  const newer = updates({ kind: 'idle' }, { kind: 'checking' }, { kind: 'downloading' }, ready)
  await updateApp('idle', newer.app)
  expect(newer.did).toEqual(['check', 'restart idle'])
  expect(newer.hears()).toBe(false)
  const there = updates(ready)
  await updateApp('now', there.app)
  expect(there.did).toEqual(['restart now'])
  for (const end of [{ kind: 'idle' }, { kind: 'failed', message: 'No network' }] as const) {
    const none = updates({ kind: 'idle' }, { kind: 'checking' }, end)
    await updateApp('now', none.app)
    expect(none.did).toEqual(['check'])
    expect(none.hears()).toBe(false)
  }
  const cannot = updates({ kind: 'unsupported', why: 'built-here' })
  await updateApp('now', cannot.app)
  expect(cannot.did).toEqual([])
})

test('the line says how the update stands, also after the restart', () => {
  expect(updateState(status({ kind: 'idle' }), '0.1.8')).toBe('Vecdo 0.1.8 is the newest.')
  expect(updateState(status({ kind: 'idle' }, { version: '0.1.9' }), '0.1.8')).toBe('Vecdo 0.1.9 runs now.')
  expect(updateState(status({ kind: 'ready', version: '0.1.9' }, { waitingFor: 2 }), '0.1.8')).toContain(
    'when the 2 tasks that work are done',
  )
  const updating = { waitingFor: 0, installing: [{ what: 'codex', update: true }] } satisfies Partial<UpdateStatus>
  expect(updateState(status({ kind: 'ready', version: '0.1.9' }, updating), '0.1.8')).toBe(
    'Vecdo 0.1.9 is ready, and it starts again after the update of Codex.',
  )
  expect(updateState(status({ kind: 'failed', message: 'No network' }), '0.1.8')).toBe('It did not work: No network')
  // Without an app, like in a browser, nothing is said and nothing is done.
  const web = line({ do: 'update', when: 'now' })
  expect(web.holder.textContent).toContain('Asked')
  expect(didOf(`line-${n}`)).toBeNull()
})

test('the chat of the bot shows it as one line, with when it was asked', () => {
  const event = { type: 'app.asked' as const, id: 'a', ask: OPEN, text: 'Open Ideas.' }
  const blocks = transcript([{ chatId: 'c', seq: 1, at: 5, turnId: 't', event }] as never)
  expect(blocks).toContainEqual(expect.objectContaining({ type: 'app.asked', at: 5, text: 'Open Ideas.' }))
})
