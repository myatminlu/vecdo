import {
  type BotBoard,
  type ChatEvent,
  type Decision,
  type PhoneBot,
  type PhoneCard,
  type PhoneEvent,
  type PhoneNews,
  type PhoneTask,
  type TurnEvent,
  type VecdoBot,
  wokeLine,
} from '@vecdo/protocol'
import { HUB_NAME, toolTitle } from './hub.ts'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-board.ts'
import { isOwners } from './vecdo-bot-tools.ts'
import { BOT_TOOLS } from './vecdo-bot-words.ts'

// What of the engine a phone is told (`phone.ts` of the protocol), made here and nowhere else, each field by its name:
// nothing goes along because it happens to be in the same object. So a phone never hears of a login, what is left of it,
// an e-mail address, a setting, a price or a folder of Vecdo. What agents wrote, like a command that waits for the
// user, it is told in their words, with secrets hidden once more, because it lies in a pocket and not on a desk.

/** How much a phone gets at once: more is only counted. */
const CARDS = 30
const TASKS = 60
/** The longest command of a card, in letters. Whoever answers a longer one reads it on the computer. */
const COMMAND = 8_000
const WORDS = 2_000
const NAME = 200

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text)
/** Words of an agent or the user for a phone. */
const words = (text: string, most = WORDS) => cut(withoutSecrets(text).trim(), most)
const wordsOr = (text: string | null | undefined) => (text ? words(text) : null)

export function phoneBot(bot: Omit<VecdoBot, 'board'>, chat: { status: string; readSeq?: number | undefined } | null) {
  const { on, stopped, next } = bot
  return {
    on,
    working: chat?.status === 'running' || chat?.status === 'waiting',
    stopped: stopped && { at: stopped.at, tasks: stopped.tasks },
    // Its reason names logins, which are looked at on the computer.
    stuck: on && !next,
    readSeq: chat?.readSeq ?? 0,
  } satisfies PhoneBot
}

/** Whether a question waits for the user now: not one that the Decider thinks about or that Vecdo Bot looks at first. */
const isUsers = ({ deciding, bot }: Decision) => !deciding && bot?.did !== 'looks'

function phoneCard(store: Store, waiting: Decision): PhoneCard {
  const decision = store.quoted(waiting.chatId, waiting)
  const { name, projectId } = store.getWorkspace(store.getChat(waiting.chatId).workspaceId)
  const { id, category, title, detail, also, about, consequence, backup, options, createdAt } = decision
  const command = detail === null ? null : withoutSecrets(detail)
  return {
    id,
    task: inLine(store.quoted(waiting.chatId, name), NAME),
    project: inLine(store.getProject(projectId).name, NAME),
    kind: category,
    title: words(title),
    detail: command === null ? null : cut(command, COMMAND),
    cut: command !== null && command.length > COMMAND,
    also: also.map((other) => words(other.title)),
    about: wordsOr(about),
    consequence: wordsOr(consequence),
    backup: wordsOr(backup?.text),
    // Those of a permission are what the computer offers, like "Always", which a phone never has.
    options:
      category === 'question'
        ? options.map(({ label, description }) => ({ label: words(label), description: wordsOr(description) }))
        : [],
    at: createdAt,
  }
}

/** What waits for the user in all tasks, the oldest first, and how much more there is. */
export function phoneCards(store: Store): { cards: PhoneCard[]; more: number } {
  const waiting = store.listDecisions({ status: 'waiting' }).filter(isUsers)
  const cards = waiting.slice(0, CARDS).map((decision) => phoneCard(store, decision))
  return { cards, more: waiting.length - cards.length }
}

/** The tasks of the board of Vecdo Bot, what waits for the user first, and how many more there are. */
export function phoneTasks({ waiting, working, paused, failed, finished }: BotBoard): {
  tasks: PhoneTask[]
  more: number
} {
  const all = [...waiting, ...working, ...paused, ...failed, ...finished]
  const tasks = all.slice(0, TASKS).map(({ chatId, name, project, status, led, at }) => ({
    ...{ id: chatId, name: inLine(name, NAME), project: inLine(project, NAME) },
    ...{ status, led, at },
  }))
  return { tasks, more: all.length - tasks.length }
}

const TOOLS = new Map(BOT_TOOLS.map(({ name }) => [toolTitle(HUB_NAME, name), name]))

type Said = Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>
const said = (id: string, { text, attachments = [], folders = [], fromPhone }: Said): PhoneNews => ({
  type: 'said',
  id,
  // What the user wrote stays as it is on the computer. A password in it does not travel to a phone.
  text: withoutSecrets(text),
  files: attachments.length + folders.length,
  phone: fromPhone ?? null,
})
const ended = (how: string, why: string | null = null): PhoneNews => ({ type: 'ended', how, why })
const elsewhere = (what: string): PhoneNews => ({ type: 'elsewhere', what })

type Tell<E> = (event: E, turnId: string) => PhoneNews | null

/**
 * Every kind of event, with what a phone hears of it, `null` for nothing. A new kind cannot be forgotten here, because
 * one that is missing does not compile, and it is not told unless somebody says how.
 */
const NEWS: { [T in TurnEvent['type']]: Tell<Extract<TurnEvent, { type: T }>> | null } = {
  // The words of a turn that Vecdo began are what the engine wrote for the bot, with logins and what is left of them.
  'turn.started': (event, turnId) =>
    isOwners(event)
      ? said(turnId, event)
      : { type: 'woke', line: event.woke ? wokeLine(event.woke) : 'Vecdo went on with this chat' },
  'message.added': (event) => (isOwners(event) ? said(event.id, event) : null),
  'message.read': ({ id }) => ({ type: 'read', id }),
  'text.delta': ({ text }) => ({ type: 'text', text }),
  'tool.started': ({ id, title }) => ({ type: 'step', id, tool: TOOLS.get(title) ?? 'other' }),
  'tool.finished': ({ id, ok }) => ({ type: 'stepped', id, ok }),
  'turn.finished': () => ended('finished'),
  // What the CLI said of an error can have anything in it, like the address of a login.
  'turn.failed': ({ reason }) => ended('failed', reason),
  'turn.stopped': ({ by }) => ended(by === 'user' ? 'stopped' : 'interrupted'),
  'turn.paused': () => ended('paused'),
  // Cards of the chat with a button that only the app presses, because it signs what it grants.
  'lead.asked': () => elsewhere('lead'),
  'lend.asked': () => elsewhere('lend'),
  // What is theirs again nobody leads any more, which they want to know also away from their computer.
  handed: ({ text }) => ({ type: 'note', line: words(text) }),
  learned: ({ did }) => (did === 'offered' ? elsewhere('learned') : null),
  notice: ({ left, needsYou }) => (left || needsYou ? elsewhere('notice') : null),
  'session.started': null,
  thinking: null,
  'skill.used': null,
  cost: null,
  usage: null,
  artifact: null,
  'context.updated': null,
  jobs: null,
  followup: null,
  preference: null,
  backup: null,
  'file.shown': null,
  delivered: null,
  retry: null,
  'account.switched': null,
  'turn.waits': null,
  'turn.undone': null,
  'decision.asked': null,
  'decision.answered': null,
  'review.started': null,
  'review.finished': null,
  'secret.saved': null,
  merge: null,
  'check.waiting': null,
  'check.started': null,
  'check.finished': null,
}

/** What a phone hears of an event of the chat of Vecdo Bot, `null` for nothing. */
export function phoneEvent({ seq, turnId, at, event }: ChatEvent): PhoneEvent | null {
  const tell = NEWS[event.type] as Tell<TurnEvent> | null
  const news = tell?.(event, turnId)
  return news ? { seq, turnId, at, event: news } : null
}

/** What a phone hears of events that follow each other, with the words of one answer together. */
export function phoneEvents(events: readonly ChatEvent[]): PhoneEvent[] {
  const told: PhoneEvent[] = []
  for (const event of events) {
    const next = phoneEvent(event)
    if (!next) continue
    const last = told.at(-1)
    if (last?.event.type === 'text' && next.event.type === 'text' && last.turnId === next.turnId) {
      told[told.length - 1] = { ...next, event: { type: 'text', text: last.event.text + next.event.text } }
    } else told.push(next)
  }
  return told
}
