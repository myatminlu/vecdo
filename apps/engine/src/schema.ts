import type { TurnEvent } from '@vecdo/protocol'
import { sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const chats = sqliteTable('chat', {
  id: text().primaryKey(),
  title: text().notNull(),
  createdAt: integer('created_at').notNull(),
})

export const turns = sqliteTable(
  'turn',
  {
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    accountId: text('account_id').notNull(),
    model: text().notNull(),
    text: text().notNull(),
    status: text({ enum: ['running', 'finished', 'failed', 'stopped'] }).notNull(),
    createdAt: integer('created_at').notNull(),
    endedAt: integer('ended_at'),
  },
  (t) => [
    index('turn_chat').on(t.chatId),
    // Two turns at once would write to the same agent session.
    uniqueIndex('turn_one_running_per_chat').on(t.chatId).where(sql`${t.status} = 'running'`),
  ],
)

/** The work log. Rows are only ever added. */
export const events = sqliteTable(
  'event',
  {
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    seq: integer().notNull(),
    turnId: text('turn_id')
      .notNull()
      .references(() => turns.id),
    at: integer().notNull(),
    event: text({ mode: 'json' }).$type<TurnEvent>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.seq] })],
)
