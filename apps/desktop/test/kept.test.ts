// @vitest-environment jsdom
import type { Backup, ChatEvent, TurnEvent } from '@vecdo/protocol'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { canUndo, KeptBackups, keptBytes, putBackOn, restOf, shortCommand } from '../src/renderer/settings/kept.ts'
import { storageLines } from '../src/renderer/settings/storage.ts'
import { applyChange, type EngineData, NO_DATA } from '../src/renderer/state/engine-state.ts'
import { BackupLine } from '../src/renderer/task/BackupLine.tsx'
import { transcript } from '../src/renderer/task/transcript.ts'

// What Vecdo kept before a command took it away, as the app shows it: a line in the chat where it happened, with Undo
// that only the user has, and the list that the changes of the engine keep up to date.

const DAY = 24 * 60 * 60_000
const NOW = Date.now()

const backup = (more: Partial<Backup> = {}): Backup => ({
  ...{ id: 'b1', projectId: 'shop', workspaceId: 'task', chatId: 'chat', kind: 'branches' },
  ...{ what: 'Branch feature/login', detail: '3 commits that are only on it', command: 'git branch -D feature/login' },
  ...{ where: '/Users/me/shop', bytes: 1_200_000, status: 'kept', undoOf: null },
  ...{ createdAt: NOW, expiresAt: NOW + 7 * DAY, undoneAt: null },
  ...more,
})

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

const roots: { unmount: () => void }[] = []
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount())
  document.body.innerHTML = ''
})

type Here = NonNullable<Parameters<typeof KeptBackups>[0]['value']>

function line(list: Backup[] | null, asked: boolean, more: Partial<Here> = {}, kind?: 'database' | 'env') {
  const here: Here = { list, inTheWay: async () => [], undo: async () => {}, open: () => {}, ...more }
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  roots.push(root)
  const kept = (kind && list?.[0]) || backup()
  const shown = createElement(BackupLine, {
    ...{ id: kept.id, what: kept.what, detail: kept.detail, bytes: kept.bytes, expiresAt: kept.expiresAt, asked },
    ...(kind ? { kind } : {}),
  })
  act(() => root.render(createElement(KeptBackups, { value: here }, shown)))
  const buttons = () => [...document.querySelectorAll('button')]
  return {
    text: () => container.textContent ?? '',
    buttons: () => [...container.querySelectorAll('button')].map((button) => button.textContent),
    click: async (label: string) => {
      const button = buttons().find((one) => one.textContent === label)
      if (!button) throw new Error(`No button ${label}`)
      // Also what the click starts, like asking the engine what is in the way.
      await act(async () => {
        button.click()
        await Promise.resolve()
      })
    },
  }
}

test('the line says what was kept, how big and until when, and whether anybody was asked', () => {
  const until = new Date(NOW + 7 * DAY).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const asked = line([backup()], true)
  expect(asked.text()).toContain(
    `Kept before it went: Branch feature/login · 3 commits that are only on it · 1.2 MB · until ${until}`,
  )
  expect(asked.buttons()).toEqual(['Undo', 'See all'])
  expect(line([backup()], false).text()).toContain('Not asked, because Vecdo kept it first: Branch feature/login')
  const env = line([backup({ kind: 'files', what: 'File .env', detail: '' })], false, {}, 'env')
  expect(env.text()).toContain('Changed, and kept as it was: File .env')
  expect(env.buttons()).toEqual(['Undo', 'See all'])
})

test('what was put back, removed or is too old has no Undo', () => {
  const back = line([backup({ status: 'undone', bytes: 0, undoneAt: NOW })], true)
  expect(back.text()).toContain('Put back: Branch feature/login · 3 commits that are only on it')
  expect(back.buttons()).toEqual(['See all'])

  // Removed in Storage, or gone after its days: the line does not promise what is not there.
  const gone = line([], true)
  expect(gone.text()).toContain('No longer kept: Branch feature/login')
  expect(gone.buttons()).toEqual([])

  const old = line([backup({ expiresAt: NOW - 1 })], true)
  expect(old.buttons()).toEqual(['See all'])

  // Until the engine said what it keeps, the line says what the chat knows, without a button.
  const unknown = line(null, true)
  expect(unknown.text()).toContain('Kept before it went: Branch feature/login')
  expect(unknown.buttons()).toEqual([])
})

test('Undo asks first, says what is in the way, and only then puts it back', async () => {
  const undo = vi.fn(async () => {})
  const inTheWay = vi.fn(async () => ['The branch feature/login is there again, on other commits (abc1234)'])
  const shown = line([backup()], false, { undo, inTheWay })
  await shown.click('Undo')
  expect(undo).not.toHaveBeenCalled()
  expect(inTheWay).toHaveBeenCalledWith('b1')
  const dialog = document.querySelector('[role="alertdialog"]')
  expect(dialog?.textContent).toContain('Put branch feature/login back?')
  expect(dialog?.textContent).toContain('The branch feature/login is there again, on other commits (abc1234)')
  expect(dialog?.textContent).toContain('Vecdo keeps that first, for 7 days, so that you can undo this Undo too.')

  await shown.click('Cancel')
  expect(undo).not.toHaveBeenCalled()
  expect(document.querySelector('[role="alertdialog"]')).toBeNull()

  await shown.click('Undo')
  await shown.click('Put back')
  expect(undo).toHaveBeenCalledExactlyOnceWith('b1')
})

test('a database: nobody would have been asked, and its Undo says what is not in it', async () => {
  const database = backup({
    ...{ kind: 'database', what: 'Database shop', where: 'PostgreSQL 18 in the container shop-db-1' },
    ...{ detail: 'PostgreSQL 18 in the container shop-db-1, 14 tables with 1,203 rows', command: 'pnpm db:reset' },
  })
  const shown = line([database], false, {}, 'database')
  expect(shown.text()).toContain('Kept first: Database shop · PostgreSQL 18 in the container shop-db-1, 14 tables')
  await shown.click('Undo')
  const dialog = document.querySelector('[role="alertdialog"]')?.textContent
  expect(dialog).toContain('Put database shop back?')
  expect(dialog).toContain('14 tables with 1,203 rows. All of it is again as it was before pnpm db:reset.')
  expect(dialog).toContain('What was written into it since then is not in it')
})

test('an Undo that the engine refuses says why and stays open', async () => {
  const undo = vi.fn(async () => {
    throw new Error('It could not be put back: something is at /Users/me/shop-login')
  })
  const shown = line([backup()], true, { undo })
  await shown.click('Undo')
  await shown.click('Put back')
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('something is at /Users/me/shop-login')
})

test('the event of the chat becomes its line', () => {
  const event: TurnEvent = {
    ...{ type: 'backup', id: 'b1', what: 'A stashed change', detail: 'WIP on main', bytes: 2_000 },
    ...{ expiresAt: NOW + DAY, asked: false },
  }
  const events = [{ chatId: 'chat', turnId: 'turn', seq: 1, at: NOW, event }] as ChatEvent[]
  expect(transcript(events)).toMatchObject([{ type: 'backup', id: 'b1', what: 'A stashed change', asked: false }])
})

test('the list follows the changes of the engine: the newest first, put back in place, removed for good', () => {
  // Until the list has come, a change is not a list of one.
  expect(applyChange(NO_DATA, { kind: 'backup', backup: backup() }).backups).toBeNull()
  let data: EngineData = { ...NO_DATA, backups: [backup({ id: 'old' })] }
  data = applyChange(data, { kind: 'backup', backup: backup({ id: 'new' }) })
  expect(data.backups?.map(({ id }) => id)).toEqual(['new', 'old'])
  data = applyChange(data, { kind: 'backup', backup: backup({ id: 'old', status: 'undone', bytes: 0 }) })
  expect(data.backups?.map(({ id, status }) => `${id} ${status}`)).toEqual(['new kept', 'old undone'])
  data = applyChange(data, { kind: 'removed', what: 'backup', id: 'new' })
  expect(data.backups?.map(({ id }) => id)).toEqual(['old'])
})

test('what is kept counts in the storage, and what was put back takes nothing', () => {
  expect(keptBytes([backup(), backup({ id: 'b2', status: 'undone', bytes: 0 })])).toBe(1_200_000)
  expect(canUndo(backup(), NOW)).toBe(true)
  expect(canUndo(backup({ status: 'undone' }), NOW)).toBe(false)
  expect(canUndo(backup({ expiresAt: NOW }), NOW)).toBe(false)
  expect(restOf({ detail: '', bytes: 0, expiresAt: new Date(2026, 11, 26).getTime() })).toBe(' · until Dec 26')
  expect(putBackOn(NOW, NOW)).toBe('today')
  expect(shortCommand('rm -rf /Users/me/shop/media /Users/me/shop/old', '/Users/me/')).toBe(
    'rm -rf ~/shop/media ~/shop/old',
  )
  expect(shortCommand('git stash drop', null)).toBe('git stash drop')
  expect(putBackOn(new Date(2026, 11, 20).getTime(), new Date(2026, 11, 22).getTime())).toBe('Dec 20')
  const lines = storageLines({
    ...{ folder: '/v', bytes: 9_000_000, free: 1, attachments: 0, database: 0, copies: 0, logs: 0, oldLogs: 0 },
    ...{ other: 0, measuredAt: 0, projects: [], kept: 9_000_000 },
  })
  expect(lines).toMatchObject([{ key: 'kept', name: 'Kept for Undo', bytes: 9_000_000 }])
})
