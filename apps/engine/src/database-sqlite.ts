import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { copyTree, NotKept, readTree, sameTree, type TreeEntry } from './kept-files.ts'

// SQLite: a database is its file, with what is not yet in it beside it, in its -wal and -journal files. The engine
// copies them, reads them once more, so that nothing wrote meanwhile, and opens another copy of the copy, never the
// file itself: opening one can change it.

/** The files of a database, the first the database itself. */
export const PARTS = ['', '-wal', '-journal'] as const
/** What SQLite makes again itself, and what would be of another moment after an Undo. */
export const BESIDE = ['-wal', '-journal', '-shm'] as const

const ENTRIES = 1

/** The file of a database and those beside it that are there, with how big they are. */
export async function partsOf(file: string): Promise<{ parts: string[]; bytes: number }> {
  // The file itself, in a folder that is itself, so that nothing in the way leads elsewhere.
  if ((await realpath(file).catch(() => null)) !== file) throw new NotKept('the file of the database is not there')
  const parts: string[] = []
  let bytes = 0
  for (const part of PARTS) {
    const seen = await lstat(`${file}${part}`).catch(() => null)
    if (!seen) continue
    if (!seen.isFile()) throw new NotKept('one of its files is no file')
    parts.push(part)
    bytes += seen.size
  }
  if (parts[0] !== '') throw new NotKept('the file of the database is not there')
  return { parts, bytes }
}

export interface SqliteCopy {
  parts: string[]
  list: TreeEntry[]
  tables: number
  rows: number
  bytes: number
}

/** Copies a database into `folder`, proves the copy, and says what it holds. */
export async function copySqlite(file: string, folder: string, room: number): Promise<SqliteCopy> {
  const { parts } = await partsOf(file)
  const copy = join(folder, 'database')
  const list: TreeEntry[] = []
  let bytes = 0
  for (const part of parts) {
    const [entry] = await copyTree(`${file}${part}`, `${copy}${part}`, { bytes: room - bytes, entries: ENTRIES })
    if (!entry) throw new NotKept('it changed while Vecdo read it')
    list.push(entry)
    bytes += entry.size
  }
  // The files now are what was copied, all of them together: so the copy is of one moment, and nobody wrote into it.
  const now = await partsOf(file)
  if (now.parts.join() !== parts.join()) throw new NotKept('something wrote into it while it was copied')
  for (const [n, part] of parts.entries()) {
    const source = await readTree(`${file}${part}`, { bytes: room, entries: ENTRIES }).catch(() => [])
    const copied = await readTree(`${copy}${part}`, { bytes: room, entries: ENTRIES })
    const kept = [list[n] as TreeEntry]
    if (!sameTree(kept, source)) throw new NotKept('something wrote into it while it was copied')
    if (!sameTree(kept, copied)) throw new NotKept('the copy is not what was there')
  }
  // Another copy is opened, which SQLite may change while it reads it.
  const trial = join(folder, 'trial')
  for (const part of parts) await copyTree(`${copy}${part}`, `${trial}${part}`, { bytes: room, entries: ENTRIES })
  const { tables, rows } = await openIn(trial)
  return { parts, list, tables, rows, bytes }
}

/** The files of a copy again, for whether it still is what was proven. */
export async function readSqlite(folder: string, parts: readonly string[], room: number): Promise<TreeEntry[]> {
  const list: TreeEntry[] = []
  for (const part of parts)
    list.push(...(await readTree(join(folder, `database${part}`), { bytes: room, entries: ENTRIES })))
  return list
}

/**
 * Opens a database in a thread of its own, so that a big one does not hold up the engine, and reads all of it: SQLite
 * says that it is whole, and every row of every table is counted. Nothing that is written in it runs.
 */
const OPEN = `
const { parentPort, workerData } = require('node:worker_threads')
const { DatabaseSync } = require('node:sqlite')
let said = { failed: true }
try {
  const database = new DatabaseSync(workerData, { allowExtension: false, enableForeignKeyConstraints: false })
  database.exec('PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON; PRAGMA hard_heap_limit = 268435456')
  const whole = database.prepare('PRAGMA integrity_check(1)').all()
  if (whole.length === 1 && Object.values(whole[0])[0] === 'ok') {
    const tables = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()
    let rows = 0
    for (const { name } of tables) {
      rows += database.prepare('SELECT count(*) AS n FROM "' + name.replaceAll('"', '""') + '"').get().n
    }
    said = { tables: tables.length, rows }
  }
  database.close()
} catch {}
parentPort.postMessage(said)`

function openIn(file: string): Promise<{ tables: number; rows: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(OPEN, { eval: true, workerData: file, resourceLimits: { maxOldGenerationSizeMb: 256 } })
    const late = setTimeout(() => {
      reject(new NotKept('it took too long'))
      void worker.terminate()
    }, 120_000)
    const failed = () => reject(new NotKept('SQLite cannot open its copy, or finds that it is not whole'))
    worker.once('message', (said: { failed?: true; tables: number; rows: number }) =>
      said.failed ? failed() : resolve(said),
    )
    worker.once('error', failed)
    worker.once('exit', () => {
      clearTimeout(late)
      failed()
    })
  })
}

/** How the user finds the file of a database, like "dev.db in prisma". */
export const shownFile = (file: string): string => `${basename(file)} in ${basename(dirname(file))}`
