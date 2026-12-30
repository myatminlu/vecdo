// @vitest-environment jsdom
import type { Account, Family, Model, Settings } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { shortcutOf, shownModels } from '../src/renderer/composer/choice.ts'
import { type EngineData, type EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'

// Settings › Default models: which models the menu of a chat shows, and with which shortcuts, as that menu has them.

let page: typeof import('../src/renderer/settings/DefaultModelsPage.tsx')
beforeAll(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  page = await import('../src/renderer/settings/DefaultModelsPage.tsx')
}, 60_000)
const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
  localStorage.clear()
})

const model = (id: string, name: string): Model => ({
  ...{ id, name, isDefault: false, efforts: ['low', 'high'], defaultEffort: 'high' },
})
const account = (family: Family, models: Model[], signedIn = true): Account => ({
  ...{ id: family, family, label: family, home: null, kind: 'login', budget: null, spent: 0, keyHint: null },
  ...{ createdAt: 0, checkedAt: 0, removedAt: null, email: 'me@example.com' },
  info: { signedIn, email: 'me@example.com', plan: 'Max', models, limits: [] },
})
// Its CLI still lists the models of an account that is signed out.
const claude = account('claude', [model('opus', 'Opus 5.6'), model('sonnet', 'Sonnet 5.6')], false)
const codex = account('codex', [model('gpt', 'GPT-6 Sol'), model('mini', 'GPT-6 Mini')])

async function show(menuModels: string[], accounts: Account[]) {
  const settings = { modelOrder: [], menuModels, lastUsed: {}, defaults: {}, splitDefaults: {} } as unknown as Settings
  const request = vi.fn(async () => null)
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () =>
    root.render(
      createElement(page.DefaultModelsPage, {
        state: { client: { request } } as unknown as EngineState,
        data: { ...NO_DATA, loaded: true, settings, accounts, allAccounts: accounts } as EngineData,
      }),
    ),
  )
  const places = [...holder.querySelectorAll('ol[aria-label="In the model menu"] > li')].map((li) => li.textContent)
  return { holder, request, places, inMenu: shownModels(accounts, settings).map(({ model }) => model.name) }
}

test('the shortcuts are those of the menu, where a model that is signed out takes the place of none', async () => {
  const { places, inMenu } = await show(['claude:sonnet', 'codex:gpt', 'claude:opus', 'codex:mini'], [claude, codex])
  expect(places).toEqual([
    'Sonnet 5.6Account signed out',
    'GPT-6 SolHigh · ⌃⌘1',
    'Opus 5.6Account signed out',
    'GPT-6 MiniHigh · ⌃⌘2',
    'Empty⌃⌘3', // what a model gets that is put there
  ])
  expect(inMenu.map((name, index) => `${name} ${shortcutOf(index, true)}`)).toEqual(['GPT-6 Sol ⌃⌘1', 'GPT-6 Mini ⌃⌘2'])
  // Signed in again, each has its own place.
  const both = [{ ...claude, info: { ...claude.info, signedIn: true } } as Account, codex]
  const again = await show(['claude:sonnet', 'codex:gpt'], both)
  expect(again.places).toEqual(['Sonnet 5.6High · ⌃⌘1', 'GPT-6 SolHigh · ⌃⌘2', 'Empty⌃⌘3', 'Empty⌃⌘4', 'Empty⌃⌘5'])
  expect(again.inMenu).toEqual(['Sonnet 5.6', 'GPT-6 Sol'])
})

test('without a model that works it says whether to add an account or to sign in again', async () => {
  const none = await show([], [])
  expect(none.holder.textContent).toContain('Add an account first.')
  const out = await show(['claude:opus'], [claude])
  expect(out.holder.textContent).toContain('Sign in to one again first.')
  expect(out.places[0]).toBe('Opus 5.6Account signed out')
})

test('a model that is signed out keeps its place when another one is put in or taken out', async () => {
  const { holder, request } = await show(['claude:sonnet', 'codex:gpt'], [claude, codex])
  const press = (name: string) =>
    act(async () => {
      const all = [...holder.querySelectorAll('button')]
      const found = all.find((one) => (one.getAttribute('aria-label') ?? one.textContent)?.startsWith(name))
      if (!found) throw new Error(`no "${name}" in: ${all.map((one) => one.textContent)}`)
      found.click()
    })
  // Only what works can be put in.
  expect(holder.querySelector('section[aria-label="Claude"]')).toBeNull()
  await press('GPT-6 Mini')
  expect(request).toHaveBeenLastCalledWith('settings.set', {
    menuModels: ['claude:sonnet', 'codex:gpt', 'codex:mini'],
  })
  await press('Take GPT-6 Sol out of the menu')
  expect(request).toHaveBeenLastCalledWith('settings.set', { menuModels: ['claude:sonnet'] })
})
