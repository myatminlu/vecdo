import { randomUUID } from 'node:crypto'
import type { ChatEvent, ServiceState, TurnEvent } from '@vecdo/protocol'
import Database from 'better-sqlite3'
import { writeDatabase } from './helpers.ts'

// Made-up long chats, and what counts how much work something is, for the tests that a long chat costs no more than a
// short one. They count statements, rows and events, never milliseconds, so that they say the same on every computer.

/** Numbers that look random and are the same each time. */
export function numbers(seed: number): (most: number) => number {
  let state = seed
  return (most) => {
    state = (state * 1_103_515_245 + 12_345) & 0x7fff_ffff
    return Math.floor((state / 0x7fff_ffff) * most)
  }
}

const WORDS = [
  'စာရင်းကို ',
  'စစ်ပြီးပါပြီ။ ',
  'The list ',
  'reads every row ',
  '**before** ',
  'it shows `one`. ',
  '\n\n- a point ',
]

/**
 * The events of a chat with so many turns, with all that a chat shows: words in pieces with other events between them,
 * steps, thoughts, questions, messages while the agent works, checks, reviews, notes, pages, files and skills, the Docker
 * that it waits for while it writes, and turns that were tried again, stopped, paused, broke, reached a limit or were
 * undone. Every tenth turn is a long one, like of an agent that works for hours.
 */
export function longChat(chatId: string, turns: number, seed = 7): ChatEvent[] {
  const random = numbers(seed)
  const events: ChatEvent[] = []
  const accountId = randomUUID()
  const otherId = randomUUID()
  const picture = { id: randomUUID(), name: 'picture.png', mediaType: 'image/png', size: 10 }
  let at = 1_760_000_000_000
  for (let turn = 1; turn <= turns; turn++) {
    const turnId = randomUUID()
    const add = (event: TurnEvent) => {
      at += 1 + random(4_000)
      events.push({ chatId, seq: events.length + 1, turnId, at, event })
    }
    const says = () => {
      for (let piece = 0; piece < 1 + random(9); piece++) {
        add({ type: 'text.delta', text: WORDS[random(WORDS.length)] ?? '' })
        if (random(9) === 0) add({ type: 'context.updated', usedTokens: 10, windowTokens: 100 })
      }
    }
    add({ type: 'turn.started', accountId, model: 'any', effort: null, text: `Question ${turn}` })
    add({ type: 'session.started', nativeSessionId: 'session' })
    const unread: string[] = []
    for (let step = 0; step < (turn % 10 === 0 ? 60 : 2 + random(6)); step++) {
      const id = `${turn}-${step}`
      if (random(3) === 0) add({ type: 'thinking', text: `**Looking**\n\nat step ${step}` })
      if (random(12) === 0) add({ type: 'skill.used', id, name: `skill-${random(2)}` })
      add({ type: 'tool.started', id, kind: random(2) ? 'command' : 'read', title: `step ${step}` })
      // One that runs on beside the words that follow.
      const ends = random(6) !== 0
      if (ends) add({ type: 'tool.finished', id, ok: random(9) !== 0 })
      const what = random(22)
      const decisionId = randomUUID()
      if (what === 0) add({ type: 'decision.asked', decisionId, title: `Which ${id}?` })
      if (what === 1) add({ type: 'notice', text: `Note ${id}` })
      if (what === 2) {
        unread.push(randomUUID())
        add({ type: 'message.added', id: unread.at(-1) ?? '', text: `Also ${id}` })
      }
      if (what === 3)
        add({
          ...{ type: 'passed', id: randomUUID(), category: 'guard', title: `ran ${id}`, detail: null },
          by: 'fullPermission',
        })
      if (what === 4) add({ type: 'unread.ran', command: `node ${id}.js`, guarded: true })
      if (what === 5) add({ type: 'artifact', name: `page-${random(3)}`, title: 'A page', kind: 'html' })
      const docker = (state: ServiceState) =>
        add({ type: 'notice', text: `Docker ${state} for ${id}`, service: { state, line: `Docker ${state}` } })
      if (what === 6) docker('waits')
      if (random(2)) says()
      if (what === 6) {
        docker('runs')
        says()
        // One that does not end before its turn does.
        if (random(4) !== 0) docker(random(2) ? 'ready' : 'lacks')
        says()
      }
      if (what === 0) add({ type: 'decision.answered', decisionId, answer: `Answer ${id}` })
      if (unread.length > 0 && random(3) === 0) add({ type: 'message.read', id: unread.shift() ?? '' })
      if (!ends) add({ type: 'tool.finished', id, ok: true })
    }
    says()
    if (turn % 8 === 0) add({ type: 'retry', attempt: 1, of: 3, reason: 'network', message: 'No connection', at })
    if (turn % 15 === 0) add({ type: 'account.switched', from: accountId, to: otherId })
    if (turn % 5 === 0) add({ type: 'file.shown', file: picture, title: `Picture ${turn}` })
    if (turn % 4 === 0) {
      const checks = [{ name: 'test', command: 'pnpm test' }]
      if (turn % 3 === 0) add({ type: 'check.waiting', checks, waitsFor: 'turn', running: 2 })
      add({ type: 'check.started', name: 'test', command: 'pnpm test' })
      // One that lacked its database fails, and Vecdo says so of it once it knows, when more was said already.
      const lacks = turn % 8 === 0
      add({ type: 'check.finished', name: 'test', ok: !lacks, seconds: 1, output: lacks ? 'refused' : '' })
      says()
      const needs = 'the database'
      if (lacks) add({ type: 'check.finished', name: 'test', ok: false, seconds: 0, output: '', needs })
    }
    if (turn % 6 === 0) {
      add({ type: 'review.started', accountId, model: 'any' })
      add({ type: 'review.finished', ok: turn % 12 === 0, findings: turn % 12 === 0 ? '' : `A problem in ${turn}` })
    }
    if (turn % 5 === 0)
      add({ type: 'delivered', title: null, items: [{ kind: 'file', file: picture, from: null, title: null }] })
    if (turn % 9 === 0) add({ type: 'turn.stopped', by: 'user' })
    else if (turn % 13 === 0) add({ type: 'turn.failed', reason: 'crashed', message: `It broke in ${turn}` })
    else if (turn % 17 === 0) add({ type: 'turn.paused', by: 'user', kept: 0 })
    else if (turn % 11 === 0) {
      add({ type: 'turn.failed', reason: 'limit', message: `The limit was reached in ${turn}` })
      add({ type: 'turn.waits', accountId, until: at + 3_600_000 })
      add({ type: 'notice', text: `Note while ${turn} waits` })
      if (turn % 2 === 0) add({ type: 'turn.waits', accountId: otherId, until: null, waitsFor: 'signIn' })
      if (turn % 3 === 0) add({ type: 'notice', text: `${turn} does not go on`, needsYou: true, stays: true })
    } else add({ type: 'turn.finished' })
    if (turn % 7 === 0) add({ type: 'turn.undone' })
  }
  return events
}

/** Writes such a chat into the database of an engine that does not run, in the place of what the chat had. */
export function writeChat(dataDir: string, chatId: string, accountId: string, events: readonly ChatEvent[]): void {
  writeDatabase(dataDir, (db) => {
    const turn = db.prepare(
      "insert into turn (id, chat_id, account_id, model, text, status, created_at, ended_at, by_decider) values (?, ?, ?, 'any', ?, 'finished', ?, ?, 0)",
    )
    const event = db.prepare('insert into event (chat_id, seq, turn_id, at, event) values (?, ?, ?, ?, ?)')
    db.transaction(() => {
      for (const one of events) {
        if (one.event.type === 'turn.started') turn.run(one.turnId, chatId, accountId, one.event.text, one.at, one.at)
        event.run(chatId, one.seq, one.turnId, one.at, JSON.stringify(one.event))
      }
    })()
  })
}

export interface Work {
  statements: number
  rows: number
}

/** Counts what every database of this process does while `work` runs. */
export async function counted<T>(work: () => T | Promise<T>): Promise<{ result: T; work: Work }> {
  const did: Work = { statements: 0, rows: 0 }
  const probe = new Database(':memory:')
  const statement = Object.getPrototypeOf(probe.prepare('select 1'))
  probe.close()
  const before = { run: statement.run, get: statement.get, all: statement.all }
  for (const name of ['run', 'get', 'all'] as const) {
    statement[name] = function (...values: unknown[]) {
      const result = before[name].apply(this, values)
      did.statements++
      did.rows += name === 'all' ? result.length : result === undefined ? 0 : 1
      return result
    }
  }
  try {
    return { result: await work(), work: did }
  } finally {
    Object.assign(statement, before)
  }
}
