// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  doneAnyway,
  FULL_ACCESS_DEFAULTS,
  FULL_ACCESS_MEANS,
  type FullAccess,
  type Project,
  type Settings,
  staysWords,
  unguardedWords,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import { Everything, type EverythingNow } from '../src/renderer/bot/everything.ts'
import { mayDo } from '../src/renderer/bot/plan.ts'
import { detailOf, fullAccessIs, withFullPermission } from '../src/renderer/permission/plan.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// Full access for every project, as the owner asked on 2026-12-29: one switch in Settings › When to ask, which says how it
// is and how it will be before it counts, the projects that they left out, and what stays their own, which every place
// that tells the risk says too.

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
const load = async () => ({
  ...(await import('../src/renderer/permission/FullAccess.tsx')),
  ...(await import('../src/renderer/bot/HandRows.tsx')),
})
let app: Awaited<ReturnType<typeof load>>
beforeAll(async () => {
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + later)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = (query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  HTMLElement.prototype.scrollIntoView ??= () => {}
  app = await load()
}, 60_000)
afterAll(() => void vi.restoreAllMocks())

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const project = (name: string, more: Partial<Project> = {}): Project => ({
  ...{ id: name.toLowerCase(), name, path: `/Users/me/${name}`, git: true, branch: 'main', usedAt: 0 },
  ...{ createdAt: 0, repositories: [], hiddenAt: null, access: 'guarded', computer: false, fullPermission: null },
  ...more,
})
const settingsOf = (fullAccess?: Partial<FullAccess>, more: Partial<Settings> = {}): Settings =>
  ({
    ...{ fullPermission: true, answerAfter: 15 },
    askBefore: { push: true, publish: true, branch: false, backedUp: false, unread: false },
    ...(fullAccess ? { fullAccess: { ...FULL_ACCESS_DEFAULTS, ...fullAccess } } : {}),
    ...more,
  }) as unknown as Settings

/** An engine that writes down what it is asked, and finds a web frontend in these projects. */
function engine(web: readonly string[] = [], refuses: readonly string[] = []) {
  const asked: [string, unknown][] = []
  const client = {
    request: async (method: string, params: unknown) => {
      if (method === 'project.frontends') {
        if (refuses.includes(method)) throw new Error('An engine from before it')
        return web.map((projectId) => ({ projectId, by: 'next.config.mjs' }))
      }
      asked.push([method, params])
      if (refuses.includes(method)) throw new Error(`No ${method}`)
      return null
    },
  } as unknown as EngineClient
  return { client, asked }
}

async function draw(what: ReactNode) {
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  return holder
}
const said = () => document.body.textContent ?? ''
const button = (words: string) => {
  const found = [...document.querySelectorAll('button')].find(
    (one) => one.textContent?.includes(words) || one.getAttribute('aria-label') === words,
  )
  if (!found) throw new Error(`There is no button "${words}": ${said()}`)
  return found
}
const press = (words: string) => act(async () => button(words).click())
/** The row of a setting, by its name. */
const rowOf = (name: string): HTMLElement => {
  const label = [...document.querySelectorAll('span')].find((one) => one.textContent === name)
  const row = label?.parentElement?.parentElement
  if (!row) throw new Error(`There is no row "${name}"`)
  return row
}
/** A row of the menu that is open. */
const rowsOfMenu = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')]
const pick = (name: string) =>
  act(async () => {
    const row = rowsOfMenu().find(({ textContent }) => textContent?.includes(name))
    if (!row) throw new Error(`The menu has no row "${name}": ${rowsOfMenu().map(({ textContent }) => textContent)}`)
    row.click()
  })
const pressIn = (name: string) => act(async () => rowOf(name).querySelector('button')?.click())
/** The dialog takes no press at first, so that none is meant for the switch. */
const read = async () => {
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, MEANT_MS + 30))))
  later += MEANT_MS + 1
}
const page = (client: EngineClient, settings: Settings, projects: readonly Project[]) =>
  draw(createElement(app.FullAccessEverywhere, { client, settings, projects }))

const SHOP = project('Shop', { access: 'full' })
const BANK = project('Bank')
const COMPUTER = project('This computer', { computer: true })

/** What they can keep for themselves, as its rows are called: like the switches of full permission. */
const [MERGE, DEPLOY, PUBLISH] = [
  'Merge only when I ask for it',
  'Deploy only when I ask for it',
  'Publish and release only when I ask for it',
]

test('one switch gives it to every project, after it said how it is, how it will be and what that means', async () => {
  const { client, asked } = engine(['shop'])
  await page(client, settingsOf({ merge: 'web' }), [SHOP, BANK, COMPUTER])
  expect(rowOf('Full access in every project').textContent).toContain('1 of 2 projects has it: Shop.')
  await press('Full access in every project')
  expect(asked).toEqual([])
  const dialog = () => document.querySelector('[role="alertdialog"]')?.textContent ?? ''
  expect(dialog()).toContain('Now1 of 2 projects has it: Shop.')
  expect(dialog()).toContain('ThenBank gets it too, and so does each project that you add later.')
  expect(dialog()).toContain(FULL_ACCESS_MEANS)
  expect(dialog()).toContain('This computer has it only when you turn it on there.')
  expect(dialog()).toContain('merging into the main branch in web frontends (Shop)')
  // The second press of a double click was meant for the switch, and Esc or "Not now" leaves it as it is.
  await press('Give all of them Full access')
  expect(asked).toEqual([])
  await press('Not now')
  expect(dialog()).toBe('')
  await press('Full access in every project')
  await read()
  await press('Give all of them Full access')
  expect(asked).toEqual([['settings.set', { fullAccess: { all: true } }]])
  expect(dialog()).toBe('')
})

test('with the keys and a screen reader it goes as well: where they are, and which row a button is of', async () => {
  const { client, asked } = engine()
  await page(client, settingsOf({ all: false, merge: 'web' }), [SHOP, BANK])
  const every = button('Full access in every project')
  await press('Full access in every project')
  // An Enter that was meant for the switch gives nothing, and the keys are back there after it.
  expect(document.activeElement?.textContent).toBe('Not now')
  await press('Not now')
  expect(document.activeElement).toBe(every)
  await press('Full access in every project')
  await read()
  await press('Give all of them Full access')
  expect(document.activeElement).toBe(every)
  expect(asked.splice(0)).toHaveLength(1)
  // Three buttons say "Nowhere" or the like, so each has the name of its row.
  const names = [...document.querySelectorAll('button[aria-haspopup="menu"]')].map((one) =>
    one.getAttribute('aria-label'),
  )
  expect(names).toEqual([`${MERGE}: In web frontends`, `${DEPLOY}: Nowhere`, `${PUBLISH}: Nowhere`])
  await pressIn(DEPLOY)
  await pick('In every project')
  expect(document.activeElement).toBe(rowOf(DEPLOY).querySelector('button'))
  expect(asked).toEqual([['settings.set', { fullAccess: { deploy: 'all' } }]])
})

test('while it is on it says who has it, a project can be left out of it, and turning it off asks nothing', async () => {
  const { client, asked } = engine()
  const open = project('Atlas', { access: 'full' })
  await page(client, settingsOf({ all: true }), [SHOP, open, { ...BANK, keptGuarded: true }, COMPUTER])
  // Which are left out stands right below, once.
  const says = rowOf('Full access in every project').textContent
  expect(says).toContain('Every project has it, also each that you add later, but those that you leave out below.')
  expect(says).not.toContain('Bank')
  // What it means names what they may keep for themselves in the same breath, because that stands below it.
  expect(says).toContain('They merge, deploy and publish by themselves, but where you keep that for yourself.')
  expect(rowOf('But not in').textContent).toContain('Bank. Agents work in the data guard there.')
  await pressIn('But not in')
  const names = rowsOfMenu().map(({ textContent }) => textContent ?? '')
  expect(rowsOfMenu().map((row) => row.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
  // This computer has it only by its own switch, so nobody leaves it out here.
  expect(names).toEqual(['Atlas', 'Bank', 'Shop'])
  await pick('Atlas')
  expect(asked.splice(0)).toEqual([['project.access', { id: 'atlas', access: 'guarded' }]])
  // The menu stays, so that several go at once. One that was left out comes back the same way.
  await pick('Bank')
  expect(asked.splice(0)).toEqual([['project.access', { id: 'bank', access: 'full' }]])
  await press('Full access in every project')
  expect(asked).toEqual([['settings.set', { fullAccess: { all: false } }]])
})

test('what stays theirs is chosen for each by itself, with the names of the web frontends that Vecdo found', async () => {
  const { client, asked } = engine(['shop'])
  await page(client, settingsOf({ deploy: 'web' }), [SHOP, BANK])
  expect(rowOf(MERGE).textContent).toContain('Agents do it by themselves where they have Full access.')
  // The button beside it says that it is in web frontends.
  expect(rowOf(DEPLOY).textContent).toContain(
    'Shop: agents do it there only when you ask for exactly that in your own words, each time.',
  )
  expect(rowOf(DEPLOY).querySelector('button')?.textContent).toBe('In web frontends')
  // A merge that goes live by itself would go around it.
  expect(rowOf(DEPLOY).textContent).toContain('keep merging for yourself too')
  await pressIn(MERGE)
  await pick('In web frontends')
  expect(asked.splice(0)).toEqual([['settings.set', { fullAccess: { merge: 'web' } }]])
  // Choosing what it is already asks for nothing.
  await pressIn(PUBLISH)
  await pick('Nowhere')
  expect(asked).toEqual([])
})

test('where the engine cannot do it, it says why, and an engine from before it shows none of it', async () => {
  const refuses = engine([], ['settings.set', 'project.frontends'])
  await page(refuses.client, settingsOf({ merge: 'web' }), [SHOP])
  expect(rowOf(MERGE).textContent).toContain('Vecdo finds them in the files of each project')
  await pressIn(MERGE)
  await pick('In every project')
  expect(said()).toContain('No settings.set')
  document.body.replaceChildren()
  await page(refuses.client, settingsOf(), [SHOP])
  expect(said()).toBe('')
})

test('every place that tells what Full access does says what stays theirs, and nothing where nothing does', async () => {
  const [kept, none] = [settingsOf({ all: true, merge: 'web' }), settingsOf({ all: true })]
  const STAYS = 'merging into the main branch in web frontends'
  expect(staysWords(kept.fullAccess, null)).toContain(STAYS)
  expect(unguardedWords([SHOP], kept.fullAccess)).toContain(STAYS)
  expect(unguardedWords([BANK], kept.fullAccess)).toBe('')
  expect(unguardedWords([SHOP], none.fullAccess)).not.toContain('Still yours')
  const push = { push: false, publish: true }
  expect(doneAnyway(push, kept.fullAccess)).toContain('but for what stays yours in Settings › When to ask')
  expect(doneAnyway(push, none.fullAccess)).not.toContain('stays yours')
  const items = (settings: Settings) =>
    withFullPermission(settings.askBefore, settings.fullAccess).flatMap((group) => group.items)
  expect(items(kept)).toContain(`What you keep for yourself, also with Full access: ${STAYS}.`)
  expect(items(none).join()).not.toContain('keep for yourself')
  const { askBefore } = kept
  for (const full of [true, false]) {
    const may = mayDo({ full, askBefore, projects: [SHOP], fullAccess: kept.fullAccess })
    expect(may.map(({ detail }) => detail).join()).toContain(STAYS)
  }

  // On the page of a project: that it is as in every other, that it was left out, and what stays theirs.
  expect(fullAccessIs(kept, SHOP)).toMatch(/^Every project has it, .* Off: only this one is left out\./)
  expect(fullAccessIs(kept, SHOP)).toContain('but for what stays yours')
  expect(fullAccessIs({ ...kept, fullPermission: false }, SHOP)).toMatch(/what stays yours .* are still asked\.$/)
  expect(fullAccessIs({ ...none, fullPermission: false }, SHOP)).toMatch(/passwords, keys or tokens are still asked\.$/)
  expect(fullAccessIs(kept, BANK)).toMatch(/^You left this project out/)
  expect(fullAccessIs(kept, COMPUTER)).toMatch(/^Off: /)
  expect(detailOf(kept, SHOP)).toContain('but for what stays yours')
  expect(detailOf(none, SHOP)).not.toContain('stays yours')
})

test('what is handed over to Vecdo Bot says it too, before the press', async () => {
  const value = {
    merges: true,
    deciderMerges: false,
    handed: null,
    stays: staysWords({ ...FULL_ACCESS_DEFAULTS, merge: 'all' }, null),
  }
  const rows = createElement(app.HandRows, { picked: null, answering: true, full: true } as never)
  await draw(createElement(Everything, { value: value as unknown as EverythingNow }, rows))
  expect(said()).toContain(
    'Still yours, unless you ask for it in your own words each time: merging into the main branch in every project.',
  )
})
