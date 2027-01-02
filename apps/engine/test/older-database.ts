import { cpSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { onTestFinished } from 'vitest'
import { Store } from '../src/store.ts'
import { temporaryFolder } from './helpers.ts'

// The database of somebody who had an older Vecdo, as that left it, and what the engine of now makes of it.

const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url))
/** The migrations of now, in the order in which they run. */
export const migrations = (): string[] => readdirSync(MIGRATIONS).toSorted()

/** A database as the Vecdo left it whose last migration was `last`, with these rows. */
export function databaseOf(last: string, rows = ''): string {
  const folder = temporaryFolder()
  const then = join(folder, 'migrations')
  if (!migrations().includes(last)) throw new Error(`There is no migration ${last}`)
  for (const name of migrations().filter((name) => name <= last))
    cpSync(join(MIGRATIONS, name), join(then, name), { recursive: true })
  const file = join(folder, 'data.db')
  const sqlite = new Database(file)
  migrate(drizzle({ client: sqlite }), { migrationsFolder: then })
  sqlite.exec(rows)
  sqlite.close()
  return file
}

/** What the engine of now makes of such a database. */
export function updatedFrom(last: string, rows: string): Store {
  const store = new Store(databaseOf(last, rows))
  onTestFinished(() => store.close())
  return store
}

/** What a database says once the engine of now had it. It is closed again after that, so that an engine can have it once more. */
function readAfter<T>(file: string, read: (sqlite: Database.Database) => T): T {
  new Store(file).close()
  const sqlite = new Database(file, { readonly: true })
  try {
    return read(sqlite)
  } finally {
    sqlite.close()
  }
}

/** The columns of every table once the engine of now had it, in their order by name. */
export const columnsOf = (file: string): Record<string, string[]> =>
  readAfter(file, (sqlite) => {
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]
    return Object.fromEntries(
      tables.map((table) => {
        const columns = sqlite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; dflt_value: unknown }[]
        return [table, columns.map(({ name, dflt_value }) => `${name} ${dflt_value}`).toSorted()]
      }),
    )
  })

/** Which migrations ran in it, in the order in which they did. */
export const ranIn = (file: string): string[] =>
  readAfter(
    file,
    (sqlite) => sqlite.prepare('SELECT name FROM __drizzle_migrations ORDER BY id').pluck().all() as string[],
  )
