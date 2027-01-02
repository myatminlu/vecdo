import { type Chat, type Storage, type StorageLeft, stayedText, type Workspace } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import {
  cleanedNote,
  compactDetail,
  formatBytes,
  projectBytes,
  storageLines,
  unusedDetail,
  unusedTasks,
} from '../src/renderer/settings/storage.ts'
import { asking, stands } from './states.ts'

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

test('Compact says before what it frees and where it cannot now, and an older engine still says what it does', () => {
  expect(compactDetail(54_200_000_000, [])).toBe(
    '54 GB of them are second copies. Only these go, so Undo and Restore stay.',
  )
  expect(compactDetail(7_000_000_000, ['Feedback', 'Shop'])).toMatch(
    / Not now in Feedback and Shop, where a task is in the middle of its work\.$/,
  )
  expect(compactDetail(7_000_000_000, ['A', 'B', 'C', 'D'])).toContain('in A, B and 2 more, where')
  expect(compactDetail(0, ['Feedback'])).toBe('Nothing in them is kept twice.')
  expect(compactDetail(undefined, [])).toContain('What deleted tasks left')
})

test('Compact says after what it freed, and of each project that stays why and what helps', () => {
  const name = (id: string) => ({ shop: 'Shop', film: 'Cut the film', logo: 'Logo' })[id] ?? id
  const left = (why: StorageLeft['why'], workspaceIds: string[] = [], projectId: string | null = 'shop') => ({
    ...{ projectId, why, workspaceIds },
  })
  const note = (freed: number, ...stays: StorageLeft[]) => cleanedNote({ freed, left: stays }, name, name)
  expect(note(54_200_000_000)).toBe('54 GB cleaned up.')
  expect(note(0)).toBe('Nothing was left to free.')
  expect(cleanedNote({ freed: 1_200 }, name, name)).toBe('1.2 KB cleaned up.')
  expect(note(0, left('works', ['film']))).toBe(
    'Shop stays as it is: “Cut the film” is in the middle of its work. Press Compact again when it has ended.',
  )
  expect(note(1_200, left('works', ['film', 'logo']))).toBe(
    '1.2 KB cleaned up. Shop stays as it is: “Cut the film” and “Logo” are in the middle of their work. Press Compact again when they have ended.',
  )
  expect(note(0, left('held'))).toContain('another program has a file')
  expect(note(0, left('damaged'))).toContain('Vecdo removed nothing there')
  expect(note(0, left('failed', [], null))).toMatch(/^Another repository of your tasks stays as it is: /)
})

test('a task nobody wrote in for 30 days is unused, unless it works now', () => {
  const now = 100 * DAY
  const workspace = (id: string): Workspace => ({
    ...{ id, projectId: 'shop', name: id, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false },
    ...{ repositories: [], leadChatId: null, automationId: null, createdAt: 0, archivedAt: null },
  })
  const chat = (workspaceId: string, updatedAt: number, state = stands('done')) =>
    ({ workspaceId, updatedAt, status: 'finished', state }) as Chat
  const unused = (tasks: string[], ...chats: Chat[]) => {
    const { tasks: go, open } = unusedTasks(storage(), tasks.map(workspace), chats, now)
    return { go: go.map(({ workspaceId }) => workspaceId), open }
  }
  const old = now - 40 * DAY
  expect(unused(['old', 'busy'], chat('old', old), chat('busy', old))).toEqual({ go: ['old'], open: 0 })
  expect(unused(['old'], chat('old', now - DAY))).toEqual({ go: [], open: 0 })
  // Nobody wrote in it for so long, and it still asks something: with one press on many it would go out of sight.
  expect(unused(['old'], chat('old', old, asking('Which runner?')))).toEqual({ go: [], open: 1 })
  expect(unused(['old'], chat('old', old), chat('old', old, stands('problem')))).toEqual({ go: [], open: 1 })
})

test('archiving what nobody uses says how many go, and how many stay because they are not done or hidden', () => {
  const [task] = storage().projects[0]?.tasks ?? []
  if (!task) throw new Error('No task')
  // What the button does, and not that it is done already.
  const one = 'Archives 1 task: its folders go, its chats, branches and changes stay, and Restore brings it back.'
  const two =
    'Archives 2 tasks: their folders go, their chats, branches and changes stay, and Restore brings them back.'
  const says = (tasks: (typeof task)[], open: number, hidden: number) => unusedDetail({ tasks, open, hidden })
  expect(says([], 0, 0)).toBe('None. Archived tasks have no folders.')
  expect(says([task], 0, 0)).toBe(one)
  expect(says([task, task], 1, 0)).toBe(`${two} 1 more is not done, so it stays.`)
  expect(says([], 3, 0)).toContain('3 more are not done, so they stay.')
  expect(says([task], 0, 1)).toBe(`${one} 1 more is hidden, so it stays.`)
  expect(says([task], 1, 2)).toBe(`${one} 1 more is not done and 2 more are hidden, so they stay.`)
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
