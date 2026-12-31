// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import {
  type Change,
  type Chat,
  doneAnyway,
  FULL_ACCESS_DEFAULTS,
  FULL_ACCESS_MEANS,
  type FullAccess,
  type Project,
  FULL_PERMISSION_RISK as RISK,
  type Settings,
  STILL_GUARDED,
  WAITS_FOR_YOU,
} from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'
import {
  detailOf,
  givesMore,
  LEVELS,
  type Level,
  levelOf,
  stillYours,
  toLevel,
  withFullAccess,
  withFullPermission,
} from '../src/renderer/permission/plan.ts'
import { EngineState, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { MEANT_MS } from '../src/renderer/voice/presses.ts'

// How much agents do by themselves is one choice of three, as the owner asked on 2026-12-31, because users mixed up "full
// permission" and "Full access" and did not know why work stood still. More freedom is told before it counts and is one
// request that their app signs, less counts at once, and what stays theirs stands right under the choice.

/** So much later it is than the clock says, so that the tests need not wait for the user to read. */
let later = 0
const load = async () => ({
  ...(await import('../src/renderer/permission/FullPermission.tsx')),
  ...(await import('../src/renderer/settings/GeneralPages.tsx')),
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
const SHOP = project('Shop', { access: 'full' })
const BANK = project('Bank')
const COMPUTER = project('This computer', { computer: true })

const ASK = { push: true, publish: true, branch: false, backedUp: false, unread: false }
const settingsOf = (level: Level, more: Partial<Settings> = {}, fullAccess: Partial<FullAccess> = {}): Settings =>
  ({
    ...{ fullPermission: level !== 'ask', answerAfter: 15, decider: { mode: 'off', merge: false }, askBefore: ASK },
    fullAccess: { ...FULL_ACCESS_DEFAULTS, all: level === 'access', ...fullAccess },
    ...more,
  }) as unknown as Settings

/** A task at work in a project. `unguarded`: its agent began without the data guard, as the engine says it. */
const at = (title: string, of: Project, unguarded = false): Chat =>
  ({
    ...{ id: title, workspaceId: of.id, title, status: 'running', lastTurn: { id: title, status: 'running' } },
    ...(unguarded ? { unguarded } : {}),
  }) as unknown as Chat

/**
 * The page as the shell draws it, with what it asked of the engine. `refuses`: what the engine says no to. `chats`: the
 * tasks that the window follows.
 */
async function open(
  settings: Settings,
  projects: readonly Project[] = [SHOP, BANK, COMPUTER],
  { refuses = '', chats = [] }: { refuses?: string; chats?: readonly Chat[] } = {},
) {
  const asked: [string, unknown][] = []
  const lists: Record<string, unknown> = {
    'project.frontends': [{ projectId: 'shop', by: 'next.config.mjs' }],
    ...{ 'settings.get': settings, 'project.list': projects, 'chat.list': chats },
    ...{ 'bot.get': null, 'pause.get': NO_DATA.pause },
    'workspace.list': projects.map(({ id }) => ({ id, projectId: id, automationId: null })),
  }
  let hear = (_change: Change) => {}
  const client = {
    ...{ level: 'read', onTerminal: () => {}, onDecision: () => {} },
    watchEngine: async (listener: typeof hear) => {
      hear = listener
    },
    request: async (method: string, params: unknown) => {
      if (method in lists) return lists[method]
      if (/\.(list|cards)$/.test(method)) return []
      asked.push([method, params])
      if (method === refuses) throw new Error(`No ${method}`)
      return null
    },
  } as unknown as EngineClient
  const openDecider = vi.fn()
  const nothing = async () => {}
  const value = {
    ...{ settings, isOn: () => false, change: nothing, askFirst: nothing },
    ...{ openSettings() {}, openLog() {}, openDecider },
  }
  const state = new EngineState(client)
  await state.start()
  const node = (now: Settings, those: readonly Project[]): ReactNode =>
    createElement(
      app.PermissionHere,
      { value: { ...value, settings: now } },
      createElement(app.WhenToAskPage, { state, settings: now, projects: those }),
    )
  const holder = document.createElement('div')
  document.body.append(holder)
  const root = createRoot(holder)
  unmounts.push(() => {
    act(() => root.unmount())
    state.stop()
  })
  await act(async () => root.render(node(settings, projects)))
  /** What the engine has then, as every app of the user hears it. */
  const becomes = (now: Settings, those = projects) =>
    act(async () => {
      for (const project of those) hear({ kind: 'project', project })
      root.render(node(now, those))
    })
  const goesOn = (chat: Chat) => act(async () => hear({ kind: 'chat', chat }))
  return { holder, asked, openDecider, becomes, goesOn }
}

const radio = (holder: ParentNode, level: Level) => {
  const found = holder.querySelectorAll<HTMLInputElement>('input[type="radio"]')[LEVELS.indexOf(level)]
  if (!found) throw new Error(`There is no level "${level}"`)
  return found
}
const choose = (holder: ParentNode, level: Level) => act(async () => radio(holder, level).click())
const button = (words: string) => {
  const found = [...document.querySelectorAll('button')].find(
    (one) => one.textContent?.includes(words) || one.getAttribute('aria-label') === words,
  )
  if (!found) throw new Error(`There is no button "${words}": ${document.body.textContent}`)
  return found
}
const press = (words: string) => act(async () => button(words).click())
/** A key where the keys are now. */
const type = (key: string) =>
  act(
    async () =>
      void document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      ),
  )
const dialog = () => document.querySelector('[role="alertdialog"]')?.textContent ?? ''
/** The dialog takes no press at first, so that none is meant for the choice behind it. */
const read = async () => {
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, MEANT_MS + 30))))
  later += MEANT_MS + 1
}
/** The names of the rows of a list, from the top. */
const namesIn = (holder: ParentNode, list: string) =>
  [...holder.querySelectorAll(`[aria-label="${list}"] [class*="_name_"]`)].map(({ textContent }) => textContent)
/** The headings of what stands open on the page, from the top. */
const titles = (holder: ParentNode) =>
  [...holder.querySelectorAll('[class*="headingTitle"]')]
    .filter((heading) => !heading.closest('button'))
    .map(({ textContent }) => textContent)

test('two settings of the engine are three levels, and what a level asks makes it exactly that one', () => {
  for (const level of LEVELS) expect(levelOf(settingsOf(level))).toBe(level)
  // Without full permission agents ask, also where no guard holds them, and that nobody said anything is as before it.
  expect(levelOf(settingsOf('access', { fullPermission: false }))).toBe('ask')
  expect(levelOf(settingsOf('ask', { fullPermission: null }))).toBe('ask')
  // An engine from before Full access for every project has two.
  expect(levelOf({ fullPermission: true })).toBe('full')

  const states = [...LEVELS.map((level) => settingsOf(level)), settingsOf('access', { fullPermission: false })]
  /** What the engine has after a request, whatever it had before. */
  const after = (now: Settings, { fullAccess, ...rest }: ReturnType<typeof toLevel>) => ({
    ...{ ...now, ...rest },
    fullAccess: { ...FULL_ACCESS_DEFAULTS, ...now.fullAccess, ...fullAccess },
  })
  for (const now of states)
    for (const to of LEVELS) {
      const then = after(now, toLevel(to, now))
      expect(levelOf(then), `${levelOf(now)} → ${to}`).toBe(to)
      // Nobody keeps projects without a guard behind a level that does not say so.
      expect(then.fullAccess.all).toBe(to === 'access')
      // Nor where this app does not know yet what another one of theirs just did: it is never more than they chose.
      for (const shown of states) {
        const other = after(now, toLevel(to, shown))
        const how = `${levelOf(now)} → ${to}, while the page shows ${levelOf(shown)}`
        expect(LEVELS.indexOf(levelOf(other)), how).toBeLessThanOrEqual(LEVELS.indexOf(to))
        if (to !== 'access') expect(other.fullAccess.all, how).toBe(false)
      }
    }
  // So that Full access goes is said also where it is off here: another app may have given it just before.
  expect(toLevel('full', settingsOf('full'))).toEqual({ fullAccess: { all: false } })
  expect(levelOf(after(settingsOf('access'), toLevel('ask', settingsOf('full'))))).toBe('ask')
  // What is on already is not asked again, and no engine hears of what it does not know.
  expect(toLevel('access', settingsOf('access'))).toEqual({})
  expect(toLevel('ask', { fullPermission: true, answerAfter: 15 })).toEqual({ fullPermission: false })
  expect(LEVELS.map((to) => LEVELS.map((now) => givesMore(to, now)))).toEqual([
    [false, false, false],
    [true, false, false],
    [true, true, false],
  ])
})

test('more freedom is told first and is one request, whose risk names both where both are new', async () => {
  const { holder, asked } = await open(settingsOf('ask', { answerAfter: null }))
  expect(LEVELS.map((level) => radio(holder, level).checked)).toEqual([true, false, false])
  expect(holder.querySelector('[role="radiogroup"]')?.textContent).toMatch(
    /^Ask me first.*Full permission.*Full access/,
  )
  await choose(holder, 'access')
  expect(asked).toEqual([])
  // The choice stays where it is until the engine has it.
  expect(radio(holder, 'ask').checked).toBe(true)
  for (const words of ['Bank gets it too', RISK.lead, RISK.text, FULL_ACCESS_MEANS, 'within 15 minutes'])
    expect(dialog()).toContain(words)
  // The second press of a double click was meant for the choice.
  await press('Give all of them Full access')
  expect(asked).toEqual([])
  await press('Not now')
  expect(dialog()).toBe('')
  expect(document.activeElement).toBe(radio(holder, 'ask'))
  await choose(holder, 'access')
  await read()
  await press('Give all of them Full access')
  expect(asked).toEqual([['settings.set', { fullPermission: true, answerAfter: 15, fullAccess: { all: true } }]])
})

test('from full permission it tells only what is new, and changes only that', async () => {
  const { holder, asked } = await open(settingsOf('full'))
  await choose(holder, 'access')
  expect(dialog()).toContain(FULL_ACCESS_MEANS)
  expect(dialog()).not.toContain('Agents never stop for a permission any more')
  await read()
  await press('Give all of them Full access')
  expect(asked).toEqual([['settings.set', { fullAccess: { all: true } }]])
})

test('what another app of theirs does meanwhile counts: nothing is asked twice, and no press lets go more than it read', async () => {
  const { holder, asked, becomes } = await open(settingsOf('full'))
  await choose(holder, 'access')
  await read()
  // Full permission went off elsewhere, so the same press would give that too now, which stands there only since then.
  await becomes(settingsOf('ask'))
  expect(dialog()).toContain('Agents never stop for a permission any more')
  await press('Give all of them Full access')
  expect(asked).toEqual([])
  // Somebody gave it there: this question is gone, with no other one in its place, and does not come back.
  await becomes(settingsOf('access'))
  expect(dialog()).toBe('')
  await becomes(settingsOf('ask'))
  expect(dialog()).toBe('')
})

test('less freedom counts at once, and takes back all that the level above it gave', async () => {
  const from = async (now: Level, to: Level) => {
    const { holder, asked } = await open(settingsOf(now))
    await choose(holder, to)
    expect(dialog()).toBe('')
    return asked
  }
  expect(await from('access', 'full')).toEqual([['settings.set', { fullAccess: { all: false } }]])
  expect(await from('access', 'ask')).toEqual([['settings.set', { fullPermission: false, fullAccess: { all: false } }]])
  expect(await from('full', 'ask')).toEqual([['settings.set', { fullPermission: false, fullAccess: { all: false } }]])
})

test('who has Full access everywhere and is asked hears that full permission alone brings the guard back', async () => {
  const { holder, asked } = await open(settingsOf('access', { fullPermission: false }))
  // The page says that every project has it, although the level is the one that asks.
  expect(radio(holder, 'ask').checked).toBe(true)
  expect(holder.textContent).toContain('Every project has it, also each that you add later')
  await choose(holder, 'full')
  expect(dialog()).toContain('Full access in every project goes off by this:')
  expect(dialog()).toContain(STILL_GUARDED)
  expect(dialog()).toContain('One that works now goes on without it until its answer ends.')
  expect(dialog()).toContain('Production, releases, the main branch and what nothing brings back happen only when')
  await press('Cancel')
  await choose(holder, 'access')
  expect(dialog()).toContain('Every project has Full access, but Bank.')
  expect(dialog()).not.toContain('goes off by this')
  // Nothing of a merge or a release is theirs there, so nobody reads that it is, but what an agent asks about one waits.
  expect(dialog()).toContain('Agents merge, deploy and release by themselves.')
  expect(dialog()).not.toContain('Production, releases, the main branch')
  expect(dialog()).toContain(`At the end of an answer a question about ${WAITS_FOR_YOU} waits for you.`)
  await read()
  await press('Use Full access')
  expect(asked).toEqual([['settings.set', { fullPermission: true }]])
})

test('a level that the engine does not take stays as it is, and the page says why', async () => {
  const { holder } = await open(settingsOf('full'), undefined, { refuses: 'settings.set' })
  await choose(holder, 'access')
  await read()
  await press('Give all of them Full access')
  expect(dialog()).toContain('No settings.set')
  await press('Not now')
  await choose(holder, 'ask')
  expect(radio(holder, 'full').checked).toBe(true)
  // Right under the choice, and said to who hears the page, not at its end where nobody looks then.
  const why = holder.querySelector('[role="alert"]')
  expect(why?.textContent).toBe('No settings.set')
  expect(why?.parentElement).toBe(holder.querySelector('[role="radiogroup"]')?.parentElement)
})

test('what stays theirs stands right under the choice, with what can merge without them where work waits longest', async () => {
  const { holder, asked, openDecider, becomes } = await open(settingsOf('full'))
  expect(titles(holder).slice(0, 2)).toEqual(['Still yours', 'Questions about the work'])
  const list = () => holder.querySelector('[aria-label="Still yours"]')?.textContent ?? ''
  for (const words of [
    'Push to main, merge and deploy',
    'Publish only when',
    'Always yours',
    'It is off, so a finished',
  ])
    expect(list()).toContain(words)
  await press('Open Decider')
  expect(openDecider).toHaveBeenCalledTimes(1)
  const decides = { decider: { mode: 'on', merge: true } } as unknown as Partial<Settings>
  await becomes(settingsOf('full', decides))
  expect(list()).toContain('It is on: the Decider may merge a pull request when the agent of its task asks and every')
  expect(list()).not.toContain('keep merging for yourself')
  // What they keep for themselves the Decider leaves to them too, and nobody reads that it merges there.
  await becomes(settingsOf('full', decides, { merge: 'web' }))
  expect(list()).toContain('but not in web frontends, where you keep merging for yourself')
  await becomes(settingsOf('full', decides, { merge: 'all' }))
  expect(list()).toContain('It is on, but merges nothing: under Full access you keep merging for yourself everywhere.')
  expect(list()).not.toContain('may merge')
  // While it is off too, so that nobody turns it on for a merge that never comes.
  await becomes(settingsOf('full', {}, { merge: 'all' }))
  expect(list()).toContain('It is off, and would merge nothing: under Full access you keep merging for yourself')
  expect(list()).not.toContain('may merge')
  await becomes(settingsOf('full', {}, { merge: 'web' }))
  expect(list()).toMatch(/^.*It is off, so .* may merge one .*, but not in web frontends, where you keep merging/)
  // Where they let agents merge anyway, nothing waits for that, and nothing says so.
  const askBefore = { push: false, publish: true, branch: false, backedUp: false, unread: false }
  await becomes(settingsOf('full', { askBefore }))
  expect(list()).not.toContain('Decider')
  await press('Push to main, merge and deploy only when I ask for it')
  expect(asked).toEqual([['settings.set', { askBefore: { ...askBefore, push: true } }]])
})

test('with Full access everywhere it says what they keep, and which projects are left out, several at once', async () => {
  const { holder, asked } = await open(settingsOf('access', {}, { merge: 'web' }))
  expect(titles(holder)).toEqual(['Still yours', 'Questions about the work', 'What was done', 'Different in'])
  // What is always theirs stands first, so that nobody reads "Nowhere" first under "Still yours".
  expect(namesIn(holder, 'Still yours')).toEqual([
    'Deleting with a command what Vecdo cannot keep first',
    'Showing a password, a key or a token with a command',
    'Merge only when I ask for it',
    'Deploy only when I ask for it',
    'Publish and release only when I ask for it',
  ])
  expect(button('Merge only when I ask for it: In web frontends').textContent).toBe('In web frontends')
  // The choice above is the switch of it, so that there are not two.
  expect(holder.querySelector('[role="switch"][aria-label="Full access in every project"]')).toBe(null)
  expect(holder.textContent).toContain('Every project has Full access, but Bank.')
  expect(holder.textContent).toContain('Bank. Agents work in the data guard there.')
  await press('Without Full access: 1 left out')
  const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')]
  // This computer has it only by its own word, so nobody leaves it out here.
  expect(rows().map((row) => [row.textContent, row.getAttribute('aria-checked')])).toEqual([
    ['Bank', 'true'],
    ['Shop', 'false'],
  ])
  for (const n of [1, 0]) await act(async () => rows()[n]?.click())
  expect(asked).toEqual([
    ['project.access', { id: 'shop', access: 'guarded' }],
    ['project.access', { id: 'bank', access: 'full' }],
  ])
})

test('what only some want to read is behind one heading, which the keys and a screen reader open too', async () => {
  const { holder } = await open(settingsOf('ask'), [BANK])
  expect(titles(holder)).toEqual(['Ask before', 'Questions about the work'])
  expect(holder.textContent).not.toContain('Full access in every project')
  const fold = button('All of it in detail')
  expect(fold.getAttribute('aria-expanded')).toBe('false')
  await press('All of it in detail')
  expect(fold.getAttribute('aria-expanded')).toBe('true')
  const inside = document.getElementById(fold.getAttribute('aria-controls') ?? '')
  for (const words of ['Done, then told', 'Asked first', 'Never', 'Full access in every project'])
    expect(inside?.textContent).toContain(words)
  await press('All of it in detail')
  expect(holder.textContent).not.toContain('Asked first')
  // Where a project has it, nobody has to look for that.
  const some = await open(settingsOf('ask'))
  expect(some.holder.textContent).toContain('1 of 2 projects has it: Shop.')
})

test('who begins reads what is theirs, and nothing of what they let agents do anyway', () => {
  const says = (more: Partial<Settings['askBefore']> = {}, answerAfter: number | null = null) =>
    stillYours({ answerAfter, askBefore: { ...settingsOf('full').askBefore, ...more } }).map(({ text }) => text)
  const [never, asked, question] = says()
  expect(never).toContain('Paying, signing in, passwords and keys')
  expect(asked).toMatch(/^Merging into main, deploying, releasing and deleting for good: only when you ask for it/)
  // What becomes of the rest of the work, so that nobody takes one such step for all of it standing still.
  expect(asked).toContain('goes on with the rest')
  expect(question).toContain('do not answer in 15 minutes')
  expect(says({}, 60)[2]).toContain('60 minutes')
  expect(says({ push: false })[1]).toMatch(/^Releasing and deleting for good:/)
  expect(says({ push: false, publish: false })[1]).toMatch(/^Deleting for good:/)
  // What they turned off before is done, and stands there too, because nobody would think of it at the first launch.
  expect(says()).toHaveLength(3)
  expect(says({ push: false })[3]).toBe(doneAnyway({ push: false, publish: true }))
  expect(says({ push: false })[3]).toContain('so agents do that too')
})

test('with Full access everywhere nothing on the page says that a merge or a release is theirs, unless they keep it', async () => {
  const { holder, becomes } = await open(settingsOf('access'), [SHOP, project('Atlas', { access: 'full' })])
  await press('All of it in detail')
  const all = () => holder.textContent ?? ''
  for (const { title, items } of withFullAccess(FULL_ACCESS_DEFAULTS))
    for (const words of [title, ...items]) expect(all()).toContain(words)
  for (const words of ['stay yours', 'What reaches the main branch', 'In the data guard nothing else can go'])
    expect(all()).not.toContain(words)
  expect(all()).toContain('merging, deploying, publishing and releasing. Pull requests')
  // An update turned on full permission, and never this.
  await becomes(settingsOf('access', { fullPermissionBegan: { at: 0, told: true, asks: [] } } as Partial<Settings>))
  expect(all()).not.toContain('Vecdo turned it on with an update')
  await becomes(settingsOf('access', {}, { merge: 'all' }))
  expect(all()).toContain('releasing, but for what you keep for yourself. Pull requests')
  expect(all()).toContain('What you keep for yourself: merging into the main branch in every project.')
})

test('what pays, signs in or shows a password is told as each level has it, and never as theirs where nothing holds it', async () => {
  const { holder, becomes } = await open(settingsOf('full'))
  const yours = () => holder.querySelector('[aria-label="Still yours"]')?.textContent ?? ''
  const paying = 'Paying, signing in, passwords and keys'
  expect(yours()).toContain(`${paying}Agents name once`)
  expect(holder.textContent).not.toContain('Not held back')
  // With Full access a command, a tool and a button that pay go without a question, and so does a tool that deletes.
  await becomes(settingsOf('access'))
  expect(yours()).not.toMatch(/paying|signing in/i)
  expect(holder.textContent).toContain(
    'Nothing holds back what pays, nor a command or a button that signs in, nor a tool',
  )
  expect(holder.textContent).toContain('Not held back with Full access: paying and signing in.')
  expect(holder.textContent).toContain('Only the sign-in to an MCP server in Vecdo is always yours.')
  await press('All of it in detail')
  const [done, words, left] = withFullAccess(FULL_ACCESS_DEFAULTS)
  expect(done?.items).toContain('Paying and signing in, with a command, a tool or a button: nothing holds that back.')
  // The one thing that only the guard lets go: what comes straight from the web to run.
  expect(done?.items[0]).toContain('but not one straight from the web, like curl … | sh')
  expect(words?.items.join()).not.toMatch(/paying|signing in/i)
  // The one sign-in that Vecdo itself opens is theirs at every level.
  expect(left?.items).toEqual([
    'Showing a password, a key or a token with a command.',
    'Signing in to an MCP server that is added in Vecdo.',
  ])
  // Nor does either level say that only deleting is theirs: these are left out too, with a guard and without one.
  for (const groups of [withFullAccess(FULL_ACCESS_DEFAULTS), withFullPermission(ASK, FULL_ACCESS_DEFAULTS)])
    expect(groups[1]?.items).toContain(
      'Working on the main branch itself, changing your own checkout of the project, and changing a database elsewhere.',
    )
})

test('what somebody chooses under Full access stays where it is, also when it is the first or the last of it', async () => {
  // Nothing of it is used, so it stands behind the heading, and goes on standing there while they choose in it.
  const { holder, becomes } = await open(settingsOf('full'), [BANK])
  await press('All of it in detail')
  const row = () => holder.querySelector<HTMLElement>('[aria-label^="Merge only when I ask for it: "]')
  const here = row()
  expect(
    document.getElementById(button('All of it in detail').getAttribute('aria-controls') ?? '')?.contains(here),
  ).toBe(true)
  here?.focus()
  await becomes(settingsOf('full', {}, { merge: 'all' }), [BANK])
  expect(here?.textContent).toBe('In every project')
  expect(row()).toBe(here)
  expect(document.activeElement).toBe(here)
  // Closed, nothing that counts by then stays hidden behind the heading.
  await press('All of it in detail')
  expect(titles(holder)).toContain('Full access')
  expect(row()?.textContent).toBe('In every project')
  // Who opens the page then has it on the page itself, and it stays there when they take the last of it back.
  const later = await open(settingsOf('full', {}, { merge: 'all' }), [BANK])
  expect(titles(later.holder)).toContain('Full access')
  later.holder.querySelector<HTMLElement>('[aria-label^="Merge only when I ask for it: "]')?.focus()
  await later.becomes(settingsOf('full'), [BANK])
  expect(titles(later.holder)).toContain('Full access')
  // Where nobody is in it, it follows what is so: the engine says that a level is over before it says so of each project.
  await later.becomes(settingsOf('access'), [SHOP])
  await later.becomes(settingsOf('ask'), [SHOP])
  expect(titles(later.holder)).toContain('Full access')
  await later.becomes(settingsOf('ask'), [BANK])
  expect(titles(later.holder)).not.toContain('Full access')
})

test('what they keep for themselves stays on the page of every level, because it counts there too', async () => {
  const kept = (level: Level) => settingsOf(level, {}, { merge: 'all' })
  const { holder, becomes } = await open(settingsOf('full'), [BANK])
  // Nothing of Full access is used, so it is only where somebody looks for it.
  expect(titles(holder)).not.toContain('Full access')
  for (const level of ['ask', 'full'] as const) {
    await becomes(kept(level))
    expect(namesIn(holder, 'Full access')).toContain('Merge only when I ask for it')
  }
  await becomes(kept('full'))
  expect(holder.querySelector('[aria-label="Still yours"]')?.textContent).toContain(
    'What you keep for yourself under Full access stays yours even then.',
  )
})

test('who is asked first reads right there in which projects that is hardly so', async () => {
  const { holder, becomes } = await open(settingsOf('ask'))
  const all = () => holder.textContent ?? ''
  expect(all()).toContain(
    'Shop has Full access. No data guard holds agents there. They merge, deploy, publish and use tools and sites',
  )
  // What they are still asked there, never as if it was all, and no word of money but for a key.
  for (const words of [
    ...['They still ask you before a command that deletes data, changes a database elsewhere or rewrites git history'],
    ...['works on the main branch itself or in your own checkout', 'curl … | sh', 'also ones that pay'],
    'an API key that has no monthly budget or that you did not choose for the task',
  ])
    expect(all()).toContain(words)
  expect(all()).not.toMatch(/ask you only/i)
  expect(all()).not.toContain('Turn it off below')
  await becomes(settingsOf('access', { fullPermission: false }, { deploy: 'all' }))
  expect(all()).toContain('Every project has Full access, but Bank. No data guard holds agents there.')
  expect(all()).toContain('each time: deploying in every project. Turn it off below, under Full access.')
  // Nothing where no project has it.
  await becomes(settingsOf('ask'), [BANK])
  expect(all()).not.toContain('No data guard holds agents there')
  // One with full permission of its own asks about nothing, so it is none of those that still ask before a few things.
  const never = project('Atlas', { access: 'full', fullPermission: true })
  await becomes(settingsOf('ask'), [never, BANK])
  expect(all()).not.toContain('They still ask you before')
  expect(namesIn(holder, 'Different in')).toEqual(['Atlas'])
  await becomes(settingsOf('ask'), [never, SHOP])
  expect(all()).toContain('Shop has Full access. No data guard')
  await becomes(settingsOf('access', { fullPermission: false }), [never, SHOP])
  expect(all()).toContain('Every project has Full access. No data guard')
  expect(all()).toContain('In Atlas they never ask, as you set it there. Turn it off below')
  // The row of such a project says the same, and not that its agents ask before all that nobody can undo.
  const own = project('Shop', { access: 'full', fullPermission: false })
  expect(detailOf(settingsOf('full'), own)).toMatch(/^It has Full access\. No data guard holds agents there\./)
  expect(detailOf(settingsOf('full'), { ...own, access: 'guarded' })).toBe(
    'Its agents stop and ask you before what cannot be undone.',
  )
})

test('an agent goes on as it began, so the page names those that have no guard until they end', async () => {
  const atlas = project('Atlas', { access: 'full' })
  const guarded = [{ ...SHOP, access: 'guarded' as const }, atlas]
  const chats = [at('Old', SHOP), at('Pay page', SHOP, true), at('Ship it', SHOP, true), at('Map', atlas, true)]
  const { holder, becomes, goesOn } = await open(settingsOf('access'), [SHOP, atlas], { chats })
  const still = (page: ParentNode = holder) => page.querySelector('[role="status"]')?.textContent
  // While every project has Full access, all of them work as the page says.
  expect(still()).toBe(undefined)
  await choose(holder, 'full')
  await becomes(settingsOf('full'), guarded)
  // Not the one that began in the guard before that, nor the one in Atlas, which has Full access by itself.
  const both =
    '“Pay page” and “Ship it” go on without the data guard until their answers end. Stop them to end that sooner.'
  expect(still()).toBe(both)
  await becomes(settingsOf('ask'), guarded)
  expect(still()).toBe(both)
  // Who opens the page only then reads it too.
  expect(still((await open(settingsOf('ask'), guarded, { chats })).holder)).toBe(both)
  // The next turn of the same task has the guard.
  await goesOn(at('Pay page', SHOP))
  expect(still()).toBe('“Ship it” goes on without the data guard until its answer ends. Stop it to end that sooner.')
  // Stopped or paused, but its agent did not end when it was told to: it may still change every file, and nobody can stop
  // it again.
  const ended = (title: string, unguarded: boolean, status: 'stopped' | 'paused' = 'stopped') => {
    const chat = at(title, SHOP, unguarded)
    return { ...chat, status, lastTurn: { ...chat.lastTurn, status } } as Chat
  }
  await goesOn(ended('Ship it', true, 'paused'))
  const there = 'was told to stop, but its agent has not ended yet, and no data guard holds it.'
  expect(still()).toBe(`“Ship it” ${there}`)
  await goesOn(at('Pay page', SHOP, true))
  expect(still()).toBe(
    `“Pay page” goes on without the data guard until its answer ends. Stop it to end that sooner. “Ship it” ${there}`,
  )
  for (const title of ['Pay page', 'Ship it']) await goesOn(ended(title, false))
  expect(still()).toBe(undefined)
})

test('the arrows only go to a level, because a choice counts or asks at once, and the question has the keys then', async () => {
  const { holder, asked, becomes } = await open(settingsOf('full'))
  expect(
    document.getElementById(holder.querySelector('[role="radiogroup"]')?.getAttribute('aria-describedby') ?? ''),
  ).toHaveProperty('textContent', 'The arrows go through them, and Space chooses.')
  radio(holder, 'full').focus()
  for (const [key, level] of [
    ['ArrowUp', 'ask'],
    ['ArrowLeft', 'access'],
    ['ArrowRight', 'ask'],
    ['ArrowDown', 'full'],
    ['ArrowDown', 'access'],
  ] as const) {
    await type(key)
    expect(document.activeElement, key).toBe(radio(holder, level))
  }
  expect([asked, dialog()]).toEqual([[], ''])
  expect(radio(holder, 'full').checked).toBe(true)
  // From a level that asks without a button that has the keys, the question has them itself, so none gets behind it.
  await becomes(settingsOf('ask'))
  await choose(holder, 'full')
  expect(document.activeElement).toBe(document.querySelector('[role="alertdialog"]'))
  // However it goes away, also by itself once another app of theirs has it on, the keys are on the level that counts.
  await becomes(settingsOf('full'))
  expect(dialog()).toBe('')
  expect(document.activeElement).toBe(radio(holder, 'full'))
})

test('a project that is another way says for whom each button is, and what it does there', async () => {
  const office = project('Office', { fullPermission: false })
  const { holder } = await open(settingsOf('full'), [SHOP, office])
  expect(namesIn(holder, 'Different in')).toEqual(['Office'])
  expect(button('Office: Ask me first').getAttribute('aria-haspopup')).toBe('menu')
  // Those with Full access are other than "as above" too, and stand in a list of their own.
  expect(holder.textContent).toContain('Every other project is as above, but those with Full access below')
  // What full permission does in one project with Full access: its merges and releases need no words of theirs.
  const own = project('Atlas', { access: 'full', fullPermission: false })
  const { holder: other } = await open(settingsOf('full'), [own])
  await act(async () => other.querySelector<HTMLElement>('[aria-label="Atlas: Ask me first"]')?.click())
  await act(async () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')]
      .find(({ textContent }) => textContent?.startsWith('As in Settings'))
      ?.click(),
  )
  expect(dialog()).toContain('Let agents of Atlas work without asking you?')
  expect(dialog()).toContain('Agents merge, deploy and release by themselves.')
  // After the menu and the question the keys are where they began.
  await press('Cancel')
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Atlas: Ask me first')
})
