import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { systemNoteId, WINDOWS_ID_LENGTH } from '../src/main/note-ids.ts'
import { consequences } from '../src/renderer/task/decisions.ts'

// The ids of the notifications as notify/plan.ts makes them, with whole UUIDs: on Windows Electron threw for those of
// more than 64 characters, which ended the app with a dialog at every question, end or stop of a task.
const chat = randomUUID()
const turn = randomUUID()
const ids = [
  `decision:${chat}:${randomUUID()}`,
  `done:${chat}:${turn}`,
  `failed:${chat}:${turn}`,
  `switched:${chat}:${turn}:${randomUUID()}`,
  `automation:${randomUUID()}`,
  'waiting',
  chat,
]

test('on Windows every id and group of a notification fits, and stays the same for the same one', () => {
  expect(ids.filter((id) => id.length > WINDOWS_ID_LENGTH).length).toBeGreaterThan(2)
  for (const id of ids) {
    const shown = systemNoteId(id, 'win32')
    expect(shown.length, id).toBeLessThanOrEqual(WINDOWS_ID_LENGTH)
    expect(systemNoteId(id, 'win32')).toBe(shown)
    // A short one stays as it is.
    if (id.length <= WINDOWS_ID_LENGTH) expect(shown).toBe(id)
  }
  // Two notifications are never one.
  expect(new Set(ids.map((id) => systemNoteId(id, 'win32'))).size).toBe(ids.length)
})

test('elsewhere the ids of notifications stay as they are', () => {
  for (const id of ids) expect(systemNoteId(id, 'darwin')).toBe(id)
})

test('what a permission brings about names the computer: this Mac only on a Mac', () => {
  expect(consequences(true).guard).toContain('anywhere on this Mac.')
  expect(consequences(false).guard).toContain('anywhere on this computer.')
  expect(consequences(false).guard).not.toContain('Mac')
})
