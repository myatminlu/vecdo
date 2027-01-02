import {
  type BotBoard,
  type BotTask,
  type ChatEvent,
  type Decision,
  isLookedFirst,
  type PhoneBot,
  type PhoneCard,
  type PhoneEvent,
  type PhoneNews,
  type PhoneTask,
  type TaskIs,
  type TurnEvent,
  taskIs,
  type VecdoBot,
  withoutTaskLinks,
  wokeLine,
} from '@vecdo/protocol'
import { HUB_NAME, toolTitle } from './hub.ts'
import { withoutSecrets } from './masking.ts'
import type { OnPhone, PhoneWords } from './schema.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { BOT_TOOLS, CARD_TOOL } from './vecdo-bot-words.ts'
import { isOwners } from './whose-words.ts'

// What of the engine a phone is told (`phone.ts` of the protocol), made here and nowhere else, each field by its name:
// nothing goes along because it happens to be in the same object. So a phone never hears of a login, what is left of it,
// an e-mail address, a setting, a price or where something is on the computer. What agents wrote, like a command that
// waits for the user, it is told in their words, with secrets hidden once more, because it lies in a pocket and not on
// a desk. A question that the engine wrote names such things too, so who asks it says what a phone is told (`OnPhone`).

/** How much a phone gets at once: more is only counted. */
const CARDS = 30
const TASKS = 60
/** The longest command of a card, in letters. Whoever answers a longer one reads it on the computer. */
const COMMAND = 8_000
const WORDS = 2_000
const NAME = 200

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text)
/** Words of an agent or the user for a phone. */
const words = (text: string, most = WORDS) => cut(withoutTaskLinks(withoutSecrets(text)).trim(), most)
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

/**
 * Whether the user hid the task of a chat, so that every list leaves it out, also those of a phone (`isOutOfSight` of the
 * protocol). What newly needs them, or was stopped by a problem since, is there all the same.
 */
export type IsAway = (chatId: string) => boolean

/**
 * What a phone is told of each kind of question when nobody said it (`OnPhone`): the `same` as the computer, where the
 * words are those of an agent and its command, and only what it is about, where the engine asks. A new kind does not
 * compile until somebody says here which it is.
 */
const UNSAID: Record<Decision['category'], OnPhone> = {
  ...{ question: 'same', push: 'same', publish: 'same', deploy: 'same', data: 'same', history: 'same' },
  ...{ secret: 'same', guard: 'same' },
  tool: { title: 'An agent wants to use a tool', rest: 'Your computer says which and for what.' },
  signIn: { title: 'An account has to sign in', rest: 'Your computer says which account and where.' },
  spend: { title: 'A task wants to spend money with an API key', rest: 'Your computer says which key and how much.' },
}

const NOT_KEPT = 'Vecdo keeps nothing of it first. Your computer says why.'

function phoneCard(store: Store, waiting: Decision): PhoneCard {
  const decision = store.quoted(waiting.chatId, waiting)
  const { name, projectId } = store.getWorkspace(store.getChat(waiting.chatId).workspaceId)
  const { id, category, also, backup, options, createdAt } = decision
  const said = store.quoted(waiting.chatId, store.onPhoneOf(id) ?? UNSAID[category])
  const { title, detail, about, consequence, rest }: PhoneWords = typeof said === 'string' ? decision : said
  const command = detail ? withoutSecrets(detail) : null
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
    // Why nothing is kept may be what the system said, with a path.
    backup: backup ? (backup.kept ? words(backup.text) : NOT_KEPT) : null,
    rest: rest ?? null,
    // Those of a permission are what the computer offers, like "Always", which a phone never has.
    options:
      category === 'question'
        ? options.map(({ label, description }) => ({ label: words(label), description: wordsOr(description) }))
        : [],
    at: createdAt,
  }
}

/** What waits for the user in all tasks, the oldest first, and how much more there is. */
export function phoneCards(store: Store, isAway: IsAway): { cards: PhoneCard[]; more: number } {
  const waiting = store.listDecisions({ status: 'waiting' }).filter((one) => !isLookedFirst(one) && !isAway(one.chatId))
  const cards = waiting.slice(0, CARDS).map((decision) => phoneCard(store, decision))
  return { cards, more: waiting.length - cards.length }
}

/** How a task stands (task-states.ts) in the words that a phone has for it, which are those of a chat but for one. */
const STANDS: Record<TaskIs, string> = {
  ...{ new: 'new', works: 'running', needs: 'waiting', watches: 'watching', problem: 'problem' },
  ...{ paused: 'paused', stopped: 'stopped', done: 'finished' },
}

/** Whether it waits for something that does not come by itself, so that nobody takes it for one that is watched. */
const holds = ({ state }: BotTask): boolean => state?.is === 'watches' && state.rests === true

/** Like "finished", but not of one that ended and still needs the user: what the board says of it counts. */
function standsAs(task: BotTask): string {
  // One that goes on by itself was cut off before, and one that asks the bot waits for nobody else.
  if (task.lined) return 'lined'
  if (task.asksBot) return 'asks'
  if (task.state?.waitsFor === 'decider') return 'looks'
  if (holds(task)) return 'holds'
  const is = taskIs(task)
  return is === taskIs({ status: task.status }) ? task.status : STANDS[is]
}

/** The tasks of the board of Vecdo Bot, what waits for the user first, and how many more there are. */
export function phoneTasks(board: BotBoard, isAway: IsAway): { tasks: PhoneTask[]; more: number } {
  const { waiting, working, lined = [], watching = [], paused, failed, finished } = board
  const watched = watching.toSorted((a, b) => Number(holds(a)) - Number(holds(b)))
  const listed = [...waiting, ...working, ...lined, ...watched, ...paused, ...failed, ...finished]
  const all = listed.filter(({ chatId }) => !isAway(chatId))
  const tasks = all.slice(0, TASKS).map((task) => {
    const { chatId: id, name, project, led, at } = task
    return { id, name: inLine(name, NAME), project: inLine(project, NAME), status: standsAs(task), led, at }
  })
  return { tasks, more: all.length - tasks.length }
}

const TOOLS = new Map(
  [...BOT_TOOLS.map(({ name }) => name), CARD_TOOL].map((name) => [toolTitle(HUB_NAME, name), name]),
)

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
const note = (line: string): PhoneNews => ({ type: 'note', line: words(line) })
const elsewhere = (what: string): PhoneNews => ({ type: 'elsewhere', what })

type Tell<E> = (event: E, turnId: string) => PhoneNews | null

/**
 * Every kind of event, with what a phone hears of it, `null` for nothing. A new kind cannot be forgotten here, because
 * one that is missing does not compile, and it is not told unless somebody says how.
 */
const NEWS: { [T in TurnEvent['type']]: Tell<Extract<TurnEvent, { type: T }>> | null } = {
  // The words of a turn that Vecdo began are what the engine wrote for the bot, with logins and what is left of them.
  'turn.started': (event, turnId) => {
    const { woke } = event
    if (isOwners(event)) return said(turnId, event)
    return { type: 'woke', line: woke ? wokeLine(woke) : 'Vecdo went on with this chat' }
  },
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
  'card.asked': () => elsewhere('card'),
  // With which login tasks go on, and what the app opened or set.
  'tasks.switched': () => elsewhere('switched'),
  'app.asked': () => elsewhere('app'),
  'tasks.renamed': ({ text }) => note(text),
  // What is theirs again nobody leads any more, and what the bot finishes by a word of theirs, they want to know also away
  // from their computer. The summary of a day says what was spent and names keys, and `left` is about a setting.
  handed: ({ did, text }) => (did === 'day' || did === 'left' ? elsewhere(did) : note(text)),
  // Why nothing goes on in a goal may be a login. The rest is numbers, and words of the bot.
  goal: ({ did, title, text }) =>
    note(`${title}: ${did === 'stuck' ? 'Nothing goes on there by itself any more. Your computer says why.' : text}`),
  learned: ({ did }) => (did === 'offered' ? elsewhere('learned') : null),
  // What waits for them there, like a step that was left out and that only a yes in the app lets go on.
  notice: ({ left, needsYou, asks = [] }) => (left || needsYou || asks.length > 0 ? elsewhere('notice') : null),
  'session.started': null,
  // A phone has one answer for all that was written in a turn, as the app did before it.
  'answer.begins': null,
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
  // Of the tasks, which run commands and belong to a project: the bot does neither.
  'task.moved': null,
  'unread.ran': null,
  passed: null,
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
