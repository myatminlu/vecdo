import { randomUUID } from 'node:crypto'
import { cpSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { expect, onTestFinished, test, vi } from 'vitest'
import { Store } from '../src/store.ts'
import { askedOf, DEPLOY, ofType, RELEASE } from './full-permission-setup.ts'
import { temporaryFolder } from './helpers.ts'
import { PATIENTLY, RAN, settled, setup, works } from './vecdo-bot-setup.ts'

// What somebody finds who had Vecdo 0.1.8 or 0.1.9, whose database is the same, and gets 0.1.10, whose agents need no
// permission any more: all that they chose stays, also what is stricter than Vecdo starts with now, and nothing that waited
// for them goes on by itself. What stood on the list of what was set aside is in full-permission-tasks.test.ts, and how full
// permission begins after an update in full-permission-update.test.ts.

const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url))
/** The last migration of 0.1.8, and of 0.1.9, which brought none. */
const LAST = '20261224042732_set-aside'

/** A database as they left it. */
function older(rows: string): string {
  const folder = temporaryFolder()
  const then = join(folder, 'migrations')
  for (const name of readdirSync(MIGRATIONS).filter((name) => name <= LAST))
    cpSync(join(MIGRATIONS, name), join(then, name), { recursive: true })
  const file = join(folder, 'data.db')
  const sqlite = new Database(file)
  migrate(drizzle({ client: sqlite }), { migrationsFolder: then })
  sqlite.exec(rows)
  sqlite.close()
  return file
}

/** What the engine of now makes of such a database. */
function updated(rows: string): Store {
  const store = new Store(older(rows))
  onTestFinished(() => store.close())
  return store
}

/** The columns of every table once the engine of now had it, in their order by name. */
function columnsOf(file: string): Record<string, string[]> {
  new Store(file).close()
  const sqlite = new Database(file, { readonly: true })
  onTestFinished(() => void sqlite.close())
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]
  return Object.fromEntries(
    tables.map((table) => {
      const columns = sqlite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; dflt_value: unknown }[]
      return [table, columns.map(({ name, dflt_value }) => `${name} ${dflt_value}`).toSorted()]
    }),
  )
}

test('a database of 0.1.9 becomes the same as a new one', () => {
  expect(columnsOf(older(''))).toEqual(columnsOf(join(temporaryFolder(), 'new.db')))
})

test('every setting that the user turned the other way stays so, and what is new asks as before', () => {
  const fresh = updated('').getSettings()
  const turned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fresh)) if (typeof value === 'boolean') turned[key] = !value
  turned.askBefore = Object.fromEntries(Object.entries(fresh.askBefore).map(([each, on]) => [each, !on]))
  expect(Object.keys(turned).length).toBeGreaterThan(5)
  const rows = Object.entries(turned).map(([key, value]) => `('${key}', '${JSON.stringify(value)}')`)
  const store = updated(`INSERT INTO setting (key, value) VALUES ${rows.join(', ')};`)
  expect(store.getSettings()).toEqual({ ...fresh, ...turned })
  expect(store.getSettings()).toMatchObject({ fullPermission: null, answerAfter: null })
})

test('what waited, was allowed, stood on the list or runs by itself is there as it was', () => {
  const [account, project, workspace, chat, turn, waits, listed, automation, idea] = Array.from({ length: 9 }, () =>
    randomUUID(),
  )
  const decision = (id: string | undefined, line: string, more: string) =>
    `('${id}', '${chat}', '${turn}', 'publish', 'Publish?', '${line}', '[]', 0, 'waiting', 1, ${more})`
  const store = updated(`
    INSERT INTO account (id, family, label, created_at) VALUES ('${account}', 'claude', 'Old', 1);
    INSERT INTO project (id, name, path, access, created_at) VALUES ('${project}', 'shop', '/shop', 'full', 1);
    INSERT INTO workspace (id, project_id, name, branch, path, created_at)
      VALUES ('${workspace}', '${project}', 'old', 'vecdo/old', '/old', 1);
    INSERT INTO chat (id, workspace_id, title, created_at) VALUES ('${chat}', '${workspace}', 'Old', 1);
    INSERT INTO turn (id, chat_id, account_id, model, text, status, created_at)
      VALUES ('${turn}', '${chat}', '${account}', 'm', 'Publish it', 'finished', 1);
    INSERT INTO decision (id, chat_id, turn_id, category, title, detail, options, multiple, status, created_at, aside)
      VALUES ${decision(waits, DEPLOY, 'NULL')},
        ${decision(listed, RELEASE, `'${JSON.stringify({ state: 'open', at: 1, times: 1 })}'`)};
    INSERT INTO automation (id, project_id, name, prompt, schedule, mode, account_id, model, since, created_at)
      VALUES ('${automation}', '${project}', 'Nightly', 'Test it', '{"every":"day","at":"22:00"}', 'ask', '${account}', 'm', 1, 1);
    INSERT INTO idea (id, text, chips, attachments, folders, created_at, changed_at)
      VALUES ('${idea}', 'A shop', '[]', '[]', '[]', 1, 1);
  `)
  expect(store.listDecisions({}).map(({ id, status, answer }) => [id, status, answer])).toEqual(
    expect.arrayContaining([waits, listed].map((id) => [id, 'waiting', null])),
  )
  expect(store.listPassed({}).passed).toEqual([])
  // Full access that they gave stays, and says nothing of full permission, which is another word of theirs.
  expect(store.getProject(project ?? '')).toMatchObject({ access: 'full', fullPermission: null })
  expect(store.findAutomation(automation ?? '')).toMatchObject({ mode: 'ask', stopped: null })
  expect(store.findIdea(idea ?? '')).toMatchObject({ text: 'A shop' })
  expect(store.additionsTo(idea ?? '')).toEqual([])
  expect(store.outsideOf(chat ?? '')).toBeNull()

  // Then an app turns full permission on: what stood on the list is left out, and what waited there still waits.
  expect(store.beginPermission(15)).toMatchObject({ fullPermission: true, fullPermissionBegan: { asks: [chat] } })
  expect(store.fullPermissionIn(chat ?? '')).toBe(false)
  expect(store.leaveOut().map(({ id }) => id)).toEqual([listed])
  expect(store.getDecision(waits ?? '')).toMatchObject({ status: 'waiting', answer: null })
  expect(store.listPassed({}).passed).toEqual([])
  expect(store.findAutomation(automation ?? '')).toMatchObject({ mode: 'ask' })
  store.asksNoMore(chat ?? '')
  expect(store.fullPermissionIn(chat ?? '')).toBe(true)
})

test('a task that waits for a yes at the update is asked again, and one that works goes on', async () => {
  const world = await setup({ on: false })
  const { client, plan, task, has, asked, restart, eventsOf } = world
  plan.tasks.set('Work', works)
  const shop = await task('Shop', `run ${DEPLOY}`)
  expect(await asked()).toMatchObject([{ detail: DEPLOY }])
  await task('Works', 'Work on it')
  await has('Works', 'running')

  await restart()
  await has('Works', 'running')
  await vi.waitFor(async () => expect(await askedOf(world, shop.id)).not.toHaveLength(0), PATIENTLY)
  await settled()
  const said = () => eventsOf(shop.id).then((all) => JSON.stringify(ofType(all, 'text.delta')))
  expect(await said()).not.toContain(RAN)
  expect((await askedOf(world, shop.id)).filter(({ status }) => status === 'answered')).toEqual([])
  expect((await client().request('passed.list', {})).passed).toEqual([])
})
