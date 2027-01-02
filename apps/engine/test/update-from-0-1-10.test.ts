import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { isOutOfSight } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { DEPLOY } from './full-permission-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { columnsOf, databaseOf, migrations, ranIn, updatedFrom } from './older-database.ts'

// What somebody finds who had Vecdo 0.1.10 and gets 0.1.11, which hides tasks, adds to ideas, keeps some steps for the user
// and knows what was written on a phone: all that they had is there as it was, and nothing of that begins by itself.

/** The last migration of 0.1.10. */
const LAST = '20261226212102_own_branch'
const updated = (rows: string) => updatedFrom(LAST, rows)

test('a database of 0.1.10 becomes the same as a new one, by each migration since then, once and in its order', () => {
  const file = databaseOf(LAST)
  expect(columnsOf(file)).toEqual(columnsOf(join(temporaryFolder(), 'new.db')))
  // Also once the engine began again: none runs twice.
  expect(ranIn(file)).toEqual(migrations())
  expect(migrations().at(-1)).not.toBe(LAST)
})

test('every setting that the user turned the other way stays so, and what is new is as for somebody who begins now', () => {
  const fresh = updated('').getSettings()
  const turned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fresh)) if (typeof value === 'boolean') turned[key] = !value
  // What an app of theirs signed is in full-permission-update.test.ts: a row alone grants nothing.
  turned.askBefore = Object.fromEntries(Object.entries(fresh.askBefore).map(([each, on]) => [each, !on]))
  expect(Object.keys(turned).length).toBeGreaterThan(5)
  const rows = Object.entries(turned).map(([key, value]) => `('${key}', '${JSON.stringify(value)}')`)
  const store = updated(`INSERT INTO setting (key, value) VALUES ${rows.join(', ')};`)
  expect(store.getSettings()).toEqual({ ...fresh, ...turned })
  // No project gets out of its guard with an update.
  expect(store.getSettings().fullAccess).toMatchObject({ all: false })
})

test('the tasks, ideas and words of the user are there as they were, and none of them is hidden', () => {
  const ids = Array.from({ length: 9 }, () => randomUUID())
  const [login, key, guarded, full, workspace, chat, turn, waits, idea] = ids as [string, ...string[]] & string[]
  const said = (seq: number, event: object) =>
    `('${chat}', ${seq}, '${turn}', ${seq}, '${JSON.stringify(event).replaceAll("'", "''")}')`
  const store = updated(`
    INSERT INTO account (id, family, label, kind, budget, created_at)
      VALUES ('${login}', 'claude', 'Old', 'login', NULL, 1), ('${key}', 'claude', 'Firm', 'key', 20, 1);
    INSERT INTO project (id, name, path, access, created_at)
      VALUES ('${guarded}', 'shop', '/shop', 'guarded', 1), ('${full}', 'site', '/site', 'full', 1);
    INSERT INTO workspace (id, project_id, name, branch, path, created_at)
      VALUES ('${workspace}', '${guarded}', 'old', 'vecdo/old', '/old', 1);
    INSERT INTO chat (id, workspace_id, title, created_at) VALUES ('${chat}', '${workspace}', 'Old', 1);
    INSERT INTO turn (id, chat_id, account_id, model, text, status, created_at, ended_at)
      VALUES ('${turn}', '${chat}', '${login}', 'm', 'Publish it', 'finished', 1, 3);
    INSERT INTO event (chat_id, seq, turn_id, at, event)
      VALUES ${said(1, { type: 'turn.started', text: 'Publish it', accountId: login, model: 'm', chips: [] })},
        ${said(2, { type: 'message.added', id: idea, text: 'And tell me when it’s done', chips: [] })},
        ${said(3, { type: 'turn.finished' })};
    INSERT INTO decision (id, chat_id, turn_id, category, title, detail, options, multiple, status, created_at)
      VALUES ('${waits}', '${chat}', '${turn}', 'publish', 'Publish?', '${DEPLOY}', '[]', 0, 'waiting', 1);
    INSERT INTO passed (id, at, project_id, workspace_id, chat_id, turn_id, account_id, category, title, detail, "by", words)
      VALUES ('${turn}', 2, '${guarded}', '${workspace}', '${chat}', '${turn}', '${login}', 'push', 'Push', 'git push', 'words', 'Publish it');
    INSERT INTO idea (id, text, chips, attachments, folders, created_at, changed_at)
      VALUES ('${idea}', 'A shop', '[]', '[]', '[]', 1, 1);
  `)
  const task = store.getWorkspace(workspace ?? '')
  // It is called as the user saw it all along, by its chat, and found by the name with which it was made too.
  expect(task).toMatchObject({ name: 'Old', formerName: 'old', hiddenAt: null })
  expect(isOutOfSight(task, store.getChat(chat ?? ''))).toBe(false)
  expect(store.listIdeas()).toMatchObject([{ id: idea, text: 'A shop' }])
  expect(store.additionsTo(idea ?? '')).toEqual([])
  // They wrote it in an app, where their words count as before.
  expect(store.ownerWords(chat ?? '', 5)).toMatchObject([
    { text: 'Publish it', byVoice: false, onPhone: false },
    { text: 'And tell me when it’s done', byVoice: false, onPhone: false },
  ])
  // What waited waits. Nobody had said what a phone is told of it, so that is only what it is about (phone-view.ts).
  expect(store.getDecision(waits ?? '')).toMatchObject({ status: 'waiting', answer: null })
  expect(store.onPhoneOf(waits ?? '')).toBeNull()
  expect(store.listPassed({}).passed).toMatchObject([{ title: 'Push', by: 'words', words: 'Publish it' }])
  const access = store.listProjects().map(({ name, access }) => [name, access])
  expect(access.toSorted()).toEqual([
    ['shop', 'guarded'],
    ['site', 'full'],
  ])
  expect(store.listAccounts().map(({ label, budget, budgetTold }) => [label, budget, budgetTold ?? null])).toEqual(
    expect.arrayContaining([
      ['Old', null, null],
      ['Firm', 20, null],
    ]),
  )
})
