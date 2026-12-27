import { type Chat, type Storage, stayedText, type Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { formatBytes, projectBytes, storageLines, unusedTasks } from '../src/renderer/settings/storage.ts'

// The page of the storage reads like the Finder, the largest first, and finds the tasks nobody uses.

const DAY = 24 * 60 * 60_000

const storage = (more: Partial<Storage> = {}): Storage => ({
  ...{ folder: '/Users/me/vecdo', bytes: 6_000_000_000, free: 120_000_000_000, attachments: 1_200_000 },
  ...{ database: 5_000_000, copies: 2_700_000, logs: 30_000_000, oldLogs: 0, other: 200_000_000, measuredAt: 0 },
  projects: [
    {
      projectId: 'shop',
      tasks: [
        { workspaceId: 'old', bytes: 2_000_000_000, built: 1_500_000_000, busy: false },
        { workspaceId: 'busy', bytes: 900_000_000, built: 800_000_000, busy: true },
      ],
      backups: 600_000_000,
      history: 0,
    },
  ],
  ...more,
})

test('sizes read like the Finder', () => {
  expect(formatBytes(512)).toBe('512 B')
  expect(formatBytes(1_200)).toBe('1.2 KB')
  expect(formatBytes(640_000_000)).toBe('640 MB')
  expect(formatBytes(5_300_000_000)).toBe('5.3 GB')
  expect(formatBytes(12_000_000_000_000)).toBe('12 TB')
})

test('what takes the space comes largest first, without what takes none, and a project counts all of its own', () => {
  const lines = storageLines(storage())
  expect(lines.map(({ key }) => key)).toEqual(['tasks', 'backups', 'other', 'logs', 'database', 'attachments'])
  expect(lines[0]).toMatchObject({ bytes: 2_900_000_000, detail: '2 tasks, with what was installed and built in them' })
  expect(lines.find(({ key }) => key === 'database')).toMatchObject({
    bytes: 7_700_000,
    detail: 'Chats, decisions and settings, with 2.7 MB of copies',
  })
  const [shop] = storage().projects
  expect(shop && projectBytes(shop)).toBe(3_500_000_000)
})

test('a task nobody wrote in for 30 days is unused, unless it works now', () => {
  const now = 100 * DAY
  const workspace = (id: string): Workspace => ({
    ...{ id, projectId: 'shop', name: id, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false },
    ...{ repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
  })
  const chat = (workspaceId: string, updatedAt: number) => ({ workspaceId, updatedAt }) as Chat
  const chats = [chat('old', now - 40 * DAY), chat('busy', now - 40 * DAY)]
  expect(
    unusedTasks(storage(), [workspace('old'), workspace('busy')], chats, now).map(({ workspaceId }) => workspaceId),
  ).toEqual(['old'])
  expect(unusedTasks(storage(), [workspace('old')], [chat('old', now - DAY)], now)).toEqual([])
})

test('what did not go by itself is named with why, and the rest of many is counted', () => {
  const held = (name: string) => ({ name, why: 'Node uses its folder' })
  expect(stayedText([])).toBeNull()
  expect(stayedText([held('Search'), { name: 'Prices', why: 'Its last answer left you 1 point' }])).toBe(
    '“Search” stays: Node uses its folder. “Prices” stays: Its last answer left you 1 point.',
  )
  const all = ['One', 'Two', 'Three', 'Four', 'Five'].map(held)
  expect(stayedText(all.slice(0, 4))).toContain('“Three” stays: Node uses its folder. 1 more stays too.')
  expect(stayedText(all)).toContain('2 more stay too.')
})
