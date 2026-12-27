import { randomBytes } from 'node:crypto'
import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { findMysql } from './database-mysql.ts'
import { findPostgres } from './database-postgres.ts'
import {
  type DatabaseServer,
  digestOfState,
  type FindServer,
  rowsOf,
  type ServerDatabase,
  sameState,
  shownName,
} from './database-servers.ts'
import { BESIDE, copySqlite, partsOf, readSqlite, shownFile } from './database-sqlite.ts'
import type { DatabaseAt } from './databases-taken.ts'
import { copyTree, digestOf, NotKept, readTree, sameTree, type TreeEntry } from './kept-files.ts'
import { readOwn, removeTree, writeOwn } from './own-files.ts'
import { isInside } from './platform.ts'
import type { KeptRow } from './store.ts'

// A database that a command changes the schema of, empties or deletes, kept first, as the owner decided on 2026-12-19
// (R4): the engine copies it itself, loads the copy once into a throwaway database on the same server of this
// computer, and counts it only when every table has the same rows there. Undo puts it back from the copy.

/** The most that a database may have in it to be kept, as the owner decided. */
export const DATABASE_BYTES = 1_000_000_000
/** The part of the room for all backups that databases may take, so that files and git history always have some. */
export const DATABASES_SHARE = 0.5
/** How long one may take while the command waits for it, and while the user does, who asked for it. */
const KEEP_MS = 180_000
const UNDO_MS = 900_000
const LOOK_MS = 30_000

/** What a backup of a database holds, besides its copy in the folder of the backup. */
export interface DatabaseItems {
  kind: 'database'
  at: DatabaseAt
  /** The server it was on, which has to be the same when it is put back, `null` for a file. */
  server: string | null
  /** One number for what it held. */
  digest: string
  /** The sha256 of the copy and of what belongs to it, so that one that changed is never put back. */
  copy: string
  /** The files of a database that is one, as `PARTS` names them. */
  parts: string[]
  /** What Vecdo made on the server for a moment and has not removed yet. */
  scratch: string | null
  /** While an Undo changes the names of databases, or one is removed: what the one that was there is called. */
  old: string | null
}

/** What a command takes is not there, like a database, a file or a branch, so nothing of it goes. */
export class NothingThere extends NotKept {}

/** What `Backups` knows, for the database of one project. */
export interface DatabaseContext {
  /** The folders of the project, as the system finds them, and the folder of Vecdo's own data. */
  roots: readonly string[]
  data: string
  /** The proven backups of the project, of which one may still hold the same. */
  rows: readonly KeptRow[]
  find: FindServer
  most: number
  /** For an Undo, which writes over it: then also without the views that a command broke, or it could never go back. */
  undoing?: boolean
}

export interface PreparedDatabase {
  kind: 'database'
  bytes: number
  besides: number
  what: string
  detail: string
  where: string
  begun: DatabaseItems
  make: (
    id: string,
    folder: string,
  ) => Promise<{ items: DatabaseItems; bytes: number; detail: string } | { same: string }>
}

export const findServer: FindServer = (at, signal) =>
  at.engine === 'postgres' ? findPostgres(at, signal) : findMysql(at, signal)

const scratchName = (kind: 'proof' | 'undo' | 'old') => `vecdo_${kind}_${randomBytes(8).toString('hex')}`

const count = (n: number, one: string) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`
const without = (broken: readonly string[] = []) =>
  broken.length > 0 ? `, without ${count(broken.length, 'view')} that no longer worked` : ''
const held = (where: string, tables: number, rows: number) =>
  `${where}, ${count(tables, 'table')} with ${count(rows, 'row')}`

/** Finds out what of a database would be kept. Only reads. */
export async function prepareDatabase(at: DatabaseAt, context: DatabaseContext): Promise<PreparedDatabase> {
  if (process.platform === 'win32') throw new NotKept('Vecdo keeps no databases on Windows yet')
  return at.engine === 'sqlite' ? prepareFile(at, context) : prepareServer(at, context)
}

const heldBy = (rows: readonly KeptRow[], kept: (items: DatabaseItems) => boolean): string | null =>
  rows.find((row) => {
    const items = row.items as Partial<DatabaseItems>
    return row.kind === 'database' && row.status === 'kept' && items.kind === 'database' && kept(items as DatabaseItems)
  })?.id ?? null

async function prepareServer(
  at: ServerDatabase,
  { rows, find, most, undoing = false }: DatabaseContext,
): Promise<PreparedDatabase> {
  const server = await find(at, AbortSignal.timeout(LOOK_MS))
  const bytes = await server.size()
  if (bytes === null) throw new NothingThere('it is not there')
  tooBig(bytes, most)
  // The throwaway database takes as much as the database, and PostgreSQL writes it down once more on the way.
  const free = await server.free()
  if (free === null) throw new NotKept('Vecdo cannot tell how much room its server has')
  if (free < bytes * 3 + 200_000_000) throw new NotKept('the disk of its server is too full to prove a copy there')
  const scratch = scratchName('proof')
  const begun: DatabaseItems = {
    ...{ kind: 'database', at, server: server.id, digest: '', copy: '', parts: [], scratch, old: null },
  }
  return {
    ...{ kind: 'database', bytes, besides: bytes * 2, begun, where: server.where },
    ...{ what: `Database ${shownName(server.name)}`, detail: server.where },
    make: async (_id, folder) => {
      const signal = AbortSignal.timeout(KEEP_MS)
      const again = await find(at, signal)
      if (again.id !== server.id || again.name !== server.name) throw new NotKept('its server changed meanwhile')
      const file = join(folder, 'database.dump')
      let same: string | null = null
      const { state, about } = await again.dump(file, most, (now) => {
        if (now.broken?.length && !undoing)
          throw new NotKept('it has a view that no longer works, so no copy can have it')
        const digest = digestOfState(now)
        same = heldBy(rows, (items) => items.server === again.id && items.digest === digest && sameName(items.at, at))
        return same !== null
      })
      if (same !== null) return { same }
      const back = await again.load(file, scratch, about)
      if (!sameState(state, back)) {
        throw new NotKept('the tables and rows that came out of its copy are not those that are in it')
      }
      writeOwn(join(folder, 'database.json'), about)
      await dropScratch(at, scratch, find)
      const [copied] = await readTree(file, { bytes: most, entries: 1 })
      if (!copied) throw new NotKept('its copy is not there')
      return {
        items: { ...begun, scratch: null, digest: digestOfState(back), copy: await seal(folder) },
        bytes: copied.size,
        detail: `${held(again.where, Object.keys(back.tables).length, rowsOf(back))}${without(state.broken)}`,
      }
    },
  }
}

function tooBig(bytes: number, most: number): void {
  if (bytes > most) {
    throw new NotKept(`it is bigger than the ${Math.round(most / 1e8) / 10} GB that Vecdo keeps of a database`)
  }
}

/** Whether two commands name the same database of a server, also when they reach it in different ways. */
const sameName = (a: DatabaseAt, b: DatabaseAt): boolean =>
  a.engine === b.engine && (a.engine === 'sqlite' || b.engine === 'sqlite' || a.name === b.name)

/** One number for the copy of a database of a server and what belongs to it, as they are in the folder now. */
async function seal(folder: string): Promise<string> {
  const limits = { bytes: DATABASE_BYTES * 2, entries: 1 }
  const files = ['database.dump', 'database.json']
  const list = await Promise.all(files.map((name) => readTree(join(folder, name), limits)))
  return digestOf(list.flatMap((entries, n) => entries.map((entry) => ({ ...entry, path: files[n] ?? '' }))))
}

/** Removes what Vecdo made on a server for a moment, with time of its own. */
async function dropScratch(at: DatabaseAt, scratch: string, find: FindServer): Promise<void> {
  if (at.engine !== 'sqlite') await (await find(at, AbortSignal.timeout(LOOK_MS))).drop(scratch)
}

/**
 * Removes what a backup left on the server of its database, like after the engine stopped in the middle: the throwaway
 * database, or the names of an Undo that did not end. Fails when the server cannot be reached, so that it is tried again.
 */
export async function tidyDatabase({ at, server, scratch, old }: DatabaseItems, find: FindServer): Promise<void> {
  if (at.engine === 'sqlite' || (scratch === null && old === null)) return
  const now = await find(at, AbortSignal.timeout(LOOK_MS))
  if (server !== null && now.id !== server) throw new NotKept('another server is there now')
  if (old !== null && scratch !== null) await now.repair(scratch, old)
  else if (scratch !== null) await now.drop(scratch)
  // One that was about to be removed, which is there under another name.
  else if (old !== null) await now.putBack(old)
}

/** What is in the way of an Undo of a database now, in words. */
export async function databaseInTheWay(items: DatabaseItems, find: FindServer): Promise<string[]> {
  const { at } = items
  if (at.engine === 'sqlite') return existsSync(at.file) ? [`${shownFile(at.file)} is there, as it is now`] : []
  const server = await find(at, AbortSignal.timeout(LOOK_MS)).catch(() => null)
  const bytes = await server?.size().catch(() => null)
  return server && typeof bytes === 'number' ? [`The database ${shownName(server.name)} is there, as it is now`] : []
}

/** What `Backups` does for an Undo of a database. */
export interface DatabaseUndo {
  roots: readonly string[]
  folder: string
  find: FindServer
  most: number
  /** Keeps what is there now first, and gives what that backup holds. Fails when it cannot. */
  first: (at: DatabaseAt) => Promise<DatabaseItems>
  /** Keeps files that are there now first, which are no database that can be opened. */
  firstFiles: (paths: string[]) => Promise<void>
  /** Writes down how far it is, for an engine that stops in the middle. */
  save: (items: DatabaseItems) => void
}

/** Puts a database back as it was kept. What is there now is kept first. */
export async function databaseBack(items: DatabaseItems, undo: DatabaseUndo): Promise<void> {
  if (items.at.engine === 'sqlite') return fileBack(items, items.at.file, undo)
  const { at } = items
  const { folder, find, first, save } = undo
  if ((await seal(folder)) !== items.copy) throw new NotKept('what was kept has changed')
  const about = readOwn(join(folder, 'database.json'), folder, 16 * 1024 * 1024)
  const reach = async (): Promise<DatabaseServer> => {
    const server = await find(at, AbortSignal.timeout(UNDO_MS))
    if (server.id !== items.server) throw new NotKept('another server is there now than the one it was on')
    return server
  }
  if (items.scratch !== null || items.old !== null) {
    await tidyDatabase(items, find)
    save({ ...items, scratch: null, old: null })
  }
  const was = (await (await reach()).size()) === null ? null : (await first(at)).digest
  // It is as it was kept already.
  if (was === items.digest) return
  const [scratch, old] = [scratchName('undo'), scratchName('old')]
  save({ ...items, scratch, old })
  const server = await reach()
  try {
    const state = await server.replace(join(folder, 'database.dump'), scratch, old, about, was)
    if (digestOfState(state) !== items.digest) throw new NotKept('what was put back is not what was kept')
  } catch (error) {
    // As it was before, or it is written down that this is still to be done.
    await tidyDatabase({ ...items, scratch, old }, find).then(
      () => save({ ...items, scratch: null, old: null }),
      () => {},
    )
    throw error
  }
}

/**
 * Removes a database that was kept: only the very same server and exactly what was kept, and only while nobody is
 * connected to it. Else it is there as it was, and this fails with why. `save`: as for `DatabaseUndo`.
 */
export async function databaseAway(
  items: DatabaseItems,
  { find, save }: Pick<DatabaseUndo, 'find' | 'save'>,
): Promise<void> {
  const server = await sameServer(items, find)
  const old = scratchName('old')
  save({ ...items, old })
  try {
    await server.remove(old, items.digest)
  } catch (error) {
    await tidyDatabase({ ...items, old }, find).then(
      () => save(items),
      () => {},
    )
    throw error
  }
  save(items)
}

/** Makes another database, `name`, of what was kept of one, on the same server, and proves that it has the same. */
export async function databaseCopied(
  items: DatabaseItems,
  name: string,
  { folder, find, save }: Pick<DatabaseUndo, 'folder' | 'find' | 'save'>,
): Promise<{ where: string; tables: number; rows: number }> {
  if ((await seal(folder)) !== items.copy) throw new NotKept('what was kept has changed')
  const about = readOwn(join(folder, 'database.json'), folder, 16 * 1024 * 1024)
  const server = await sameServer(items, find)
  const scratch = scratchName('undo')
  save({ ...items, scratch })
  try {
    const state = await server.copyAs(join(folder, 'database.dump'), scratch, name, about)
    if (digestOfState(state) !== items.digest) throw new NotKept('what came out of its copy is not what is in it')
    return { where: server.where, tables: Object.keys(state.tables).length, rows: rowsOf(state) }
  } finally {
    // What is left of one that failed. One that was made has its own name by now.
    await tidyDatabase({ ...items, scratch }, find).then(
      () => save(items),
      () => {},
    )
  }
}

async function sameServer(items: DatabaseItems, find: FindServer): Promise<DatabaseServer> {
  if (items.at.engine === 'sqlite') throw new NotKept('it is a file, which goes with its folder')
  const server = await find(items.at, AbortSignal.timeout(UNDO_MS))
  if (server.id !== items.server) throw new NotKept('another server is there now than the one it was on')
  return server
}

async function prepareFile(
  at: Extract<DatabaseAt, { engine: 'sqlite' }>,
  { roots, data, rows, most }: DatabaseContext,
): Promise<PreparedDatabase> {
  const { file } = at
  if (!existsSync(file)) throw new NothingThere('it is not there')
  const around = roots.filter((folder) => isInside(folder, file))
  if (around.length === 0) throw new NotKept('its file is in no folder of this project')
  // The folder of a task may be in the folder of Vecdo's data, but a project that has this folder in it is not the owner.
  const root = around.find((folder) => !isInside(data, file) || !isInside(folder, data))
  if (!root) throw new NotKept("it is one of Vecdo's own files")
  if (lstatSync(root).dev !== lstatSync(file).dev) throw new NotKept('its file is not on the disk of the project')
  const { bytes } = await partsOf(file)
  tooBig(bytes, most)
  const begun: DatabaseItems = {
    ...{ kind: 'database', at, server: null, digest: '', copy: '', parts: [], scratch: null, old: null },
  }
  return {
    ...{ kind: 'database', bytes, besides: bytes, begun, where: dirname(file) },
    ...{ what: `Database ${shownName(basename(file))}`, detail: 'SQLite' },
    make: async (_id, folder) => {
      const { parts, list, tables, rows: held_, bytes: took } = await copySqlite(file, folder, most)
      for (const part of ['', ...BESIDE]) await removeTree(join(folder, `trial${part}`))
      const digest = digestOf(named(list, parts))
      const same = heldBy(rows, (items) => items.digest === digest && keyOf(items.at) === keyOf(at))
      if (same !== null) return { same }
      writeOwn(join(folder, 'database.json'), JSON.stringify(list))
      return {
        items: { ...begun, digest, copy: digest, parts },
        bytes: took,
        detail: held('SQLite', tables, held_),
      }
    },
  }
}

const keyOf = (at: DatabaseAt): string => JSON.stringify(at)
/** The list of the files of a copy, each with the name it has in it, since every one of them is a top of its own. */
const named = (list: readonly TreeEntry[], parts: readonly string[]): TreeEntry[] =>
  list.map((entry, n) => ({ ...entry, path: `database${parts[n] ?? ''}` }))

async function fileBack(items: DatabaseItems, file: string, undo: DatabaseUndo): Promise<void> {
  const { roots, folder, most, first, firstFiles } = undo
  const list = await readSqlite(folder, items.parts, most)
  if (digestOf(named(list, items.parts)) !== items.digest) throw new NotKept('what was kept has changed')
  const rights = JSON.parse(readOwn(join(folder, 'database.json'), folder, 1024 * 1024) || '[]') as TreeEntry[]
  // Only where it was, in a folder of the project that is still itself: a link put on the way leads nowhere else.
  const parent = dirname(file)
  const real = existsSync(parent) ? realpathSync(parent) : null
  if (real !== parent || !roots.some((root) => isInside(root, file))) {
    throw new NotKept(`the folder ${basename(parent)} is not there as it was`)
  }
  const there = ['', ...BESIDE]
    .map((part) => `${file}${part}`)
    .filter((path) => lstatSync(path, { throwIfNoEntry: false }))
  if (there.length > 0) {
    try {
      if ((await first({ engine: 'sqlite', file })).digest === items.digest) return
    } catch {
      // What is there is no whole database, like an empty file: then its files are kept as files.
      await firstFiles(there)
    }
    for (const path of there) await removeTree(path)
  }
  for (const [n, part] of items.parts.entries()) {
    const entry = rights[n]
    const limits = { bytes: most, entries: 1 }
    await copyTree(join(folder, `database${part}`), `${file}${part}`, limits, entry ? [entry] : undefined)
    if (!sameTree([list[n] as TreeEntry], await readTree(`${file}${part}`, limits))) {
      throw new NotKept('what was put back is not what was kept')
    }
  }
}
