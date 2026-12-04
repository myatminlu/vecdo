import { fileURLToPath } from 'node:url'
import { type Chat, type ChatEvent, type Params, RequestError, type Turn, type TurnEvent } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { and, asc, eq, gt, max } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { chats, events, turns } from './schema.ts'

const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url))

const END_STATUS: Partial<Record<TurnEvent['type'], Turn['status']>> = {
  'turn.finished': 'finished',
  'turn.failed': 'failed',
  'turn.stopped': 'stopped',
}

/** All engine data. An event is on disk before anyone hears about it. */
export class Store {
  readonly #sqlite: Database.Database
  readonly #db: ReturnType<typeof drizzle>
  readonly #listeners = new Set<(event: ChatEvent) => void>()

  constructor(file: string) {
    this.#sqlite = new Database(file, { timeout: 500 })
    try {
      // The lock is held until the process ends, also after a crash, so only one engine can use the folder.
      this.#sqlite.pragma('locking_mode = EXCLUSIVE')
      this.#sqlite.pragma('journal_mode = WAL')
      this.#sqlite.exec('BEGIN IMMEDIATE; COMMIT')
    } catch (error) {
      this.#sqlite.close()
      if ((error as { code?: string }).code?.startsWith('SQLITE_BUSY')) {
        throw new Error(`Another engine is already using ${file}`, { cause: error })
      }
      throw error
    }
    this.#sqlite.pragma('synchronous = NORMAL')
    this.#sqlite.pragma('foreign_keys = ON')
    this.#db = drizzle({ client: this.#sqlite })
    migrate(this.#db, { migrationsFolder: MIGRATIONS })
    // No turn can be running yet, so these belong to an engine that died.
    for (const turn of this.#db.select().from(turns).where(eq(turns.status, 'running')).all()) {
      this.append(turn, { type: 'turn.stopped', by: 'engine' })
    }
  }

  close(): void {
    this.#sqlite.close()
  }

  onEvent(listener: (event: ChatEvent) => void): void {
    this.#listeners.add(listener)
  }

  createChat({ id, title }: Params<'chat.create'>): Chat {
    this.#db.insert(chats).values({ id, title, createdAt: Date.now() }).onConflictDoNothing().run()
    return this.getChat(id)
  }

  getChat(id: string): Chat {
    const chat = this.#db.select().from(chats).where(eq(chats.id, id)).get()
    if (!chat) throw new RequestError('not_found', `No chat ${id}`)
    return chat
  }

  listChats(): Chat[] {
    return this.#db.select().from(chats).orderBy(asc(chats.createdAt)).all()
  }

  findTurn(id: string): Turn | undefined {
    return this.#db.select().from(turns).where(eq(turns.id, id)).get()
  }

  startTurn({ id, chatId, accountId, model, text }: Params<'turn.start'>): Turn {
    this.getChat(chatId)
    const turn: Turn = { id, chatId, accountId, model, text, status: 'running', createdAt: Date.now(), endedAt: null }
    const record = this.#db.transaction((tx) => {
      const running = tx
        .select({ id: turns.id })
        .from(turns)
        .where(and(eq(turns.chatId, chatId), eq(turns.status, 'running')))
        .get()
      if (running) throw new RequestError('busy', 'This chat already has a running turn')
      tx.insert(turns).values(turn).run()
      return this.#insertEvent(tx, turn, { type: 'turn.started', accountId, model, text })
    })
    this.#publish(record)
    return turn
  }

  /** Adds an event to the log. An event that ends the turn also sets its status. */
  append(turn: Pick<Turn, 'id' | 'chatId'>, event: TurnEvent): void {
    const record = this.#db.transaction((tx) => {
      const status = END_STATUS[event.type]
      if (status) tx.update(turns).set({ status, endedAt: Date.now() }).where(eq(turns.id, turn.id)).run()
      return this.#insertEvent(tx, turn, event)
    })
    this.#publish(record)
  }

  readEvents(chatId: string, afterSeq: number, limit: number): ChatEvent[] {
    return this.#db
      .select()
      .from(events)
      .where(and(eq(events.chatId, chatId), gt(events.seq, afterSeq)))
      .orderBy(asc(events.seq))
      .limit(limit)
      .all()
  }

  #insertEvent(
    tx: Pick<ReturnType<typeof drizzle>, 'select' | 'insert'>,
    turn: Pick<Turn, 'id' | 'chatId'>,
    event: TurnEvent,
  ): ChatEvent {
    const last = tx
      .select({ seq: max(events.seq) })
      .from(events)
      .where(eq(events.chatId, turn.chatId))
      .get()
    const record = { chatId: turn.chatId, seq: (last?.seq ?? 0) + 1, turnId: turn.id, at: Date.now(), event }
    tx.insert(events).values(record).run()
    return record
  }

  #publish(event: ChatEvent): void {
    for (const listener of this.#listeners) listener(event)
  }
}
