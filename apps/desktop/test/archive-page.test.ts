// @vitest-environment jsdom
import type { EngineClient } from '@vecdo/client'
import type { Project } from '@vecdo/protocol'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import type { Task } from '../src/renderer/shell/plan.ts'
import { DAY, HOUR, NOW, over, waits, works } from './board-tasks.ts'

// "Hidden and archived", the one place for all that the user put out of their lists, of every project, and the same at the
// end of the page of a project: what they show, how a task is found, read and brought back, and that one which cannot come
// back says why and stays. What stands in which order is in hiding.test.ts.

const load = async () => ({
  ...(await import('../src/renderer/archive/ArchivePage.tsx')),
  ...(await import('../src/renderer/project/ProjectHome.tsx')),
})
let app: Awaited<ReturnType<typeof load>>

beforeAll(async () => {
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

const unmounts: (() => void)[] = []
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount()
  document.body.replaceChildren()
})

const hide = (one: Task, at = NOW, needs = false): Task => ({
  ...one,
  workspace: { ...one.workspace, hiddenAt: at, hiddenNeeds: needs },
})
const archive = (one: Task, at = NOW): Task => ({ ...one, workspace: { ...one.workspace, archivedAt: at } })
const project = (id: string, name: string, hiddenAt: number | null = null): Project => ({
  ...{ id, name, path: `/Users/me/${id}`, git: true, branch: 'main', createdAt: 0, usedAt: 1, hiddenAt },
  ...{ repositories: [], access: 'guarded', computer: false },
})
/** Each test has projects of its own: the page keeps what was typed for as long as the window is open. */
const projectsOf = (...more: Project[]) => [project('shop', 'ဆိုင်'), project('app', 'mobile-app'), ...more]

/** What a test sees of the page, and does on it. */
async function draw(what: ReactNode) {
  const holder = document.body.appendChild(document.createElement('div'))
  const root = createRoot(holder)
  unmounts.push(() => act(() => root.unmount()))
  await act(async () => root.render(what))
  const all = (selector: string) => [...holder.querySelectorAll<HTMLElement>(selector)]
  const button = (words: string) => {
    const found = [...document.querySelectorAll<HTMLElement>('button, [role^="menuitem"]')].find(
      (one) => one.textContent === words || one.getAttribute('aria-label') === words,
    )
    if (!found) throw new Error(`no "${words}" in: ${document.body.textContent}`)
    return found
  }
  const key = (name: string) =>
    act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
      )
    })
  return {
    ...{ holder, all, button, key },
    press: (words: string) => act(async () => button(words).click()),
    type: async (words: string) => {
      const field = holder.querySelector('input') as HTMLInputElement
      field.focus()
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      await act(async () => {
        set?.call(field, words)
        field.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    /** What stands on the page: the heading of each part with what is in it. */
    shows: () =>
      all('section').map((part) => [
        part.getAttribute('aria-label'),
        ...[...part.querySelectorAll('[data-card] [class*="what"]')].map(({ textContent }) => textContent),
      ]),
    titles: () => all('[data-card] [class*="what"]').map(({ textContent }) => textContent),
    focused: () => document.activeElement?.querySelector('[class*="what"]')?.textContent,
  }
}

interface Acts {
  restore?: (task: Task) => Promise<void>
}

/** The page for one window: `of` is the project that it was opened for. */
async function page(tasks: Task[], projects: Project[], of?: string, { restore }: Acts = {}) {
  const [open, show, back, showProject] = [vi.fn(), vi.fn(), vi.fn(restore ?? (async () => {})), vi.fn()]
  const drawn = await draw(
    createElement(app.ArchivePage, {
      ...{ projects, tasks, accounts: [], project: of, onOpen: open, onShow: show, onRestore: back },
      onShowProject: showProject,
      taskActions: ({ chat }) => [{ key: 'delete', name: `Delete ${chat.title}…` }],
    }),
  )
  return { ...drawn, open, show, back, showProject }
}

describe('the page', () => {
  test('has the hidden and the archived tasks of all projects by day, and no other', async () => {
    const { holder, titles, all, open, press } = await page(
      [
        works('Seen'),
        hide(works('ငွေချေ စာမျက်နှာ'), NOW),
        archive(over('Old login'), NOW),
        archive(over('Font size', NOW, { in: 'app' }), new Date(2025, 11, 8, 9).getTime()),
      ],
      projectsOf(),
    )
    expect(holder.querySelector('h1')?.textContent).toBe('Hidden and archived')
    expect(titles()).toEqual(['ငွေချေ စာမျက်နှာ', 'Old login', 'Font size'])
    expect(all('section').at(-1)?.getAttribute('aria-label')).toBe('Dec 8, 2025')
    // Which of the two it is is an icon with its name, and whose it is stands under the title.
    expect(all('[data-card] [role="img"]').map((one) => one.getAttribute('aria-label'))).toContain('Hidden')
    const [hidden, old, font] = all('[data-card]')
    expect(font?.textContent).toContain('mobile-app · b')
    expect(old?.getAttribute('aria-label')).toMatch(/^Old login\. ဆိုင်\. b\. Archived /)
    expect(hidden?.getAttribute('aria-label')).toMatch(/Hidden at .*\. Working/)
    // A press opens the chat, which can be read either way, and brings nothing back.
    await act(async () => old?.click())
    expect(open).toHaveBeenCalledExactlyOnceWith('w-Old login')
    await press('What to do with Old login')
    expect(document.body.textContent).toContain('Delete Old login…')
  })

  test('brings a hidden one into the lists and restores an archived one, each with the press beside it', async () => {
    const [away, old] = [hide(works('Away')), archive(over('Old'), NOW - 1)]
    const { press, show, back, focused, all } = await page([away, old], projectsOf())
    const words = all('button').flatMap(({ textContent }) =>
      ['Show again', 'Restore'].includes(textContent ?? '') ? [textContent] : [],
    )
    expect(words).toEqual(['Show again', 'Restore'])
    await press('Show Away again')
    expect(show).toHaveBeenCalledExactlyOnceWith(away)
    // Its row goes, so the keyboard is on the one after it.
    expect(focused()).toBe('Old')
    await press('Restore Old')
    expect(back).toHaveBeenCalledExactlyOnceWith(old)
  })

  test('says in its row why one cannot be restored, and the row stays', async () => {
    const why = 'Its branch vecdo/old is open in another folder'
    let fails = true
    const { press, all, titles } = await page([archive(over('Old'))], projectsOf(), undefined, {
      restore: async () => {
        if (fails) throw new Error(why)
      },
    })
    await press('Restore Old')
    expect(all('[role="alert"]').map(({ textContent }) => textContent)).toEqual([`It is still archived: ${why}`])
    expect(titles()).toEqual(['Old'])
    // Another try takes the words away again.
    fails = false
    await press('Restore Old')
    expect(all('[role="alert"]')).toEqual([])
  })

  test('is searched by title, branch and project, with the keys from the field into the list', async () => {
    const tasks = [
      hide(works('Coupon codes'), NOW),
      archive(over('Coupon page', NOW, { in: 'app' }), NOW - 1),
      archive(over('ဈေးခြင်း'), NOW - 2),
    ]
    const { type, titles, key, focused, holder, press } = await page(tasks, projectsOf())
    await type('coupon')
    expect(titles()).toEqual(['Coupon codes', 'Coupon page'])
    await key('ArrowDown')
    expect(focused()).toBe('Coupon codes')
    await key('ArrowDown')
    expect(focused()).toBe('Coupon page')
    await type('ဈေး')
    expect(titles()).toEqual(['ဈေးခြင်း'])
    await type('mobile coupon')
    expect(titles()).toEqual(['Coupon page'])
    await type('nothing like it')
    expect(holder.textContent).toContain('Nothing here fits “nothing like it”.')
    await press('Show all')
    expect(titles()).toHaveLength(3)
    await type('coupon')
    await key('Escape')
    expect([titles().length, holder.querySelector('input')?.value]).toEqual([3, ''])
  })

  test('is filtered by several projects and kinds, and says how many are left out', async () => {
    const tasks = [
      hide(works('Away'), NOW),
      hide(works('Away too', { in: 'app' }), NOW - 1),
      archive(over('Old'), NOW - 2),
      archive(over('Older', NOW, { in: 'web' }), NOW - 3),
    ]
    const { press, titles, key, holder, all } = await page(tasks, projectsOf(project('web', 'website')))
    await press('Filter by project: all')
    const rows = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].map(
      ({ textContent }) => textContent,
    )
    // With how many each of them has.
    expect(rows).toEqual(['All projects', 'ဆိုင်2', 'mobile-app1', 'website1'])
    await press('ဆိုင်2')
    await press('website1')
    await key('Escape')
    expect(titles()).toEqual(['Away', 'Old', 'Older'])
    expect(holder.textContent).toContain('1 filtered out')
    await press('Filter by kind: Hidden and archived')
    await press('Archived2')
    await key('Escape')
    expect(titles()).toEqual(['Old', 'Older'])
    expect(all('[aria-label^="Filter by"]').map((one) => one.getAttribute('aria-label'))).toEqual([
      'Filter by kind: Archived',
      'Filter by project: ဆိုင် and website',
    ])
    await press('Clear filters')
    expect(titles()).toHaveLength(4)
  })

  test('opened from the page of a project shows only that one at first, and all with one press', async () => {
    const own = [project('own-1', 'One'), project('own-2', 'Two')]
    const tasks = [
      archive(over('Of one', NOW, { in: 'own-1' }), NOW),
      archive(over('Of two', NOW, { in: 'own-2' }), NOW - 1),
    ]
    const { titles, press, all } = await page(tasks, own, 'own-1')
    expect(titles()).toEqual(['Of one'])
    // Only archived ones: there is nothing to choose of the two kinds.
    expect(all('[aria-label^="Filter by"]').map((one) => one.getAttribute('aria-label'))).toEqual([
      'Filter by project: One',
    ])
    await press('Clear filter')
    expect(titles()).toEqual(['Of one', 'Of two'])
  })

  test('has what was typed again after a look into a chat', async () => {
    const own = [project('own-3', 'Three')]
    const tasks = ['Pay', 'Ship'].map((title) => archive(over(title, NOW, { in: 'own-3' })))
    const first = await page(tasks, own, 'own-3')
    await first.type('pay')
    for (const unmount of unmounts.splice(0)) unmount()
    document.body.replaceChildren()
    const again = await page(tasks, own, 'own-3')
    expect([again.holder.querySelector('input')?.value, again.titles()]).toEqual(['pay', ['Pay']])
  })

  test('shows fifty of a very long list, and so many more with each press', async () => {
    const own = [project('own-4', 'Four')]
    const tasks = Array.from({ length: 128 }, (_, n) => archive(over(`Task ${n}`, NOW, { in: 'own-4' }), NOW - n))
    const { titles, press, type } = await page(tasks, own, 'own-4')
    expect(titles()).toHaveLength(50)
    await press('Show 50 more of 128')
    expect(titles()).toHaveLength(100)
    await press('Show 28 more of 128')
    expect(titles()).toHaveLength(128)
    // The search is about all of them, also those that do not show yet.
    await type('task 127')
    expect(titles()).toEqual(['Task 127'])
  })

  test('has the hidden projects too, with the way back', async () => {
    const own = [project('own-5', 'Five'), project('own-6', 'Six', 7)]
    const { press, showProject, all } = await page([archive(over('Pay', NOW, { in: 'own-5' }))], own, 'none')
    const part = all('section').at(-1)
    expect(part?.getAttribute('aria-label')).toBe('Hidden projects')
    expect(part?.textContent).toContain('Six')
    await press('Show the project Six again')
    expect(showProject).toHaveBeenCalledExactlyOnceWith('own-6')
  })

  test('without anything says what the two are and where they are found', async () => {
    const { holder } = await page([works('Seen')], [project('own-7', 'Seven')], 'own-7')
    expect(holder.querySelector('h1')?.textContent).toBe('Nothing is hidden or archived')
    expect(holder.querySelector('input')).toBeNull()
  })
})

describe('the page of a project', () => {
  const PROJECT = project('shop', 'ဆိုင်')

  async function home(tasks: Task[], { restore }: Acts = {}) {
    const [open, show, back, all] = [vi.fn(), vi.fn(), vi.fn(restore ?? (async () => {})), vi.fn()]
    const drawn = await draw(
      createElement(app.ProjectHome, {
        ...{ client: {} as EngineClient, project: PROJECT, tasks, accounts: [], onNew: () => {}, onSettings: () => {} },
        ...{ taskActions: () => [], projectActions: () => [], onOpen: open, onShow: show, onRestore: back },
        ...{ led: undefined, onArchive: all },
      }),
    )
    return { ...drawn, open, show, back, search: all }
  }

  test('keeps its archived tasks at the end, and the hidden ones before them, folded', async () => {
    const [away, old] = [hide(works('Away')), archive(over('Old'), NOW - DAY)]
    const { shows, press, show, back, holder } = await home([over('Seen', NOW), away, old])
    // By its day only what the user did not put away.
    expect(holder.querySelector('section[aria-label="Today"]')?.textContent).toContain('Seen')
    expect(holder.querySelector('section[aria-label="Today"]')?.textContent).not.toContain('Away')
    expect(shows().filter(([name]) => name === 'Hidden' || name === 'Archived')).toEqual([['Hidden'], ['Archived']])
    await press('Hidden1')
    await press('Archived1')
    expect(shows().filter(([name]) => name === 'Hidden' || name === 'Archived')).toEqual([
      ['Hidden', 'Away'],
      ['Archived', 'Old'],
    ])
    await press('Show Away again')
    await press('Restore Old')
    expect([show.mock.calls, back.mock.calls]).toEqual([[[away]], [[old]]])
  })

  test('has one that newly needs the user by its day and not in the fold, with the mark', async () => {
    const back = hide(waits('Back', 'Which?'), NOW - 2 * HOUR)
    const { holder, all } = await home([back])
    expect(all('section').map((part) => part.getAttribute('aria-label'))).not.toContain('Hidden')
    expect(holder.querySelector('[aria-label="Hidden, and here again because it needs you"]')).toBeTruthy()
  })

  test('says why one cannot be restored, and leads to the search in all of them', async () => {
    const { press, all, search } = await home([archive(over('Old'))], {
      restore: async () => {
        throw new Error('Its branch is open in another folder')
      },
    })
    expect(document.body.textContent).toContain('No tasks besides the archived ones.')
    await press('Archived1')
    await press('Restore Old')
    expect(all('[role="alert"]').map(({ textContent }) => textContent)).toEqual([
      'It is still archived: Its branch is open in another folder',
    ])
    await press('Search hidden and archived tasks')
    expect(search).toHaveBeenCalledOnce()
  })

  test('cuts a very long fold and says that the search has the rest', async () => {
    const { press, titles, holder } = await home(
      Array.from({ length: 45 }, (_, n) => archive(over(`Task ${n}`), NOW - n)),
    )
    await press('Archived45')
    expect(titles()).toHaveLength(30)
    expect(holder.textContent).toContain('And 15 more, which the search finds.')
  })
})
