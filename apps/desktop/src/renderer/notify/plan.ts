import {
  type Account,
  type Automation,
  atTime,
  type Chat,
  type Decision,
  dollars,
  type FollowUp,
  goesOnPart,
  goesOnWithAll,
  PERMISSION,
  stateOf,
  todoOf,
  type VecdoBot,
  type WaitsFor,
  wholeCents,
  withoutTaskLinks,
} from '@vecdo/protocol'
import type { Note, NoteResponse } from '../../shared/notes.ts'
import { asideTitle } from '../bot/aside.ts'
import { BOT_NAME, botLooks, type Unasked } from '../bot/plan.ts'
import { leftLine } from '../parts/task-marks.ts'

// Which notifications the app shows, without React or Electron, so that tests can check them.

/** The kinds of notification. The user can turn each off in Settings. */
export type NoteKind = 'needs' | 'done' | 'failed' | 'decided' | 'budget' | 'switched' | 'bot'

export interface NotePrefs {
  kinds: Record<NoteKind, boolean>
  /** Answering a question or a permission in the notification itself. */
  answers: boolean
  sound: boolean
  /** The number of what waits on the icon in the Dock. */
  badge: boolean
}

/** As the owner decided: all on, except another account, which only says that the work goes on. */
export const DEFAULT_PREFS: NotePrefs = {
  kinds: { needs: true, done: true, failed: true, decided: true, budget: true, switched: false, bot: true },
  answers: true,
  sound: true,
  badge: true,
}

/** What the notifications compare, before and after a change of the engine. */
export interface Seen {
  waiting: Decision[]
  chats: Chat[]
  accounts: Account[]
  automations: Automation[]
  followUps: FollowUp[]
  /**
   * The chats that Vecdo Bot looks after (`lookedAfter`), so that they are done is no news: it comes back to the user
   * with what needs them. What they ask and why they failed is.
   */
  looked?: ReadonlySet<string>
  /**
   * Those of them that work for a goal (`inGoals`), whose card says how it goes on: the user is told when the goal is
   * done, waits for them or needs a look, and not of each task that failed on the way. What waits for them still calls
   * them.
   */
  goals?: ReadonlySet<string>
  /**
   * What the user handed over with everything and is not asked about: nothing of it calls them, nor do the keys that it
   * spends (`budgetNotes`). They hear of it once a day (`botNotes`), and only a decision that waits for them still counts.
   */
  unasked?: Unasked | null
}

/** Permissions that can be answered in a notification. Deleting, passwords and money are only answered in the window. */
const QUICK = new Set<Decision['category']>(['push', 'publish', 'deploy', 'tool'])
/** How many options of a question become buttons. More would not fit. */
const BUTTONS = 5
const BODY = 180

const short = (text: string, most = BODY) => {
  const line = withoutTaskLinks(text).replace(/\s+/g, ' ').trim()
  return line.length <= most ? line : `${line.slice(0, most - 1)}…`
}

const taskOf = (chats: Chat[], chatId: string) => chats.find(({ id }) => id === chatId)?.title ?? 'A task'

/** The buttons of a notification about a decision. */
export function actionsOf(decision: Decision, prefs: NotePrefs): string[] {
  if (!prefs.answers) return []
  if (decision.category === 'question')
    return decision.multiple ? [] : decision.options.slice(0, BUTTONS).map(({ label }) => label)
  return QUICK.has(decision.category) ? ['Allow', "Don't allow"] : []
}

/** Whether it can be answered in own words in the notification. */
const repliesTo = (decision: Decision, prefs: NotePrefs) =>
  prefs.answers && (decision.category === 'question' || QUICK.has(decision.category))

/** The notification for one decision that waits. */
export function decisionNote(decision: Decision, chats: Chat[], prefs: NotePrefs): Note {
  const task = taskOf(chats, decision.chatId)
  const question = decision.category === 'question'
  // A sign-in happens in the browser, from the card in the chat.
  if (decision.category === 'signIn')
    return {
      id: `decision:${decision.chatId}:${decision.id}`,
      title: `${task} needs a sign-in`,
      body: short(decision.about ?? decision.title),
      sound: prefs.sound,
      actions: [],
      reply: false,
      group: decision.chatId,
    }
  return {
    id: `decision:${decision.chatId}:${decision.id}`,
    title: question ? `${task} asks you` : `${task} needs a decision`,
    body: short([decision.title, question ? null : decision.detail].filter(Boolean).join(' ')),
    sound: prefs.sound,
    actions: actionsOf(decision, prefs),
    reply: repliesTo(decision, prefs),
    group: decision.chatId,
  }
}

/** The notification for a task whose agent has ended its answer and waits for what the user has to do. */
export function todoNote(
  chat: Chat,
  { text, count, at }: { text: string; count: number; at: number },
  prefs: NotePrefs,
) {
  return {
    ...{ id: todoId(chat.id, at), title: `${chat.title} needs you` },
    body: short(count > 1 ? `${text} (and ${count - 1} more)` : text),
    ...{ sound: prefs.sound, actions: [], reply: false, group: chat.id },
  } satisfies Note
}

const todoId = (chatId: string, at: number) => `todo:${chatId}:${at}`

/** What the ended answer of a task leaves to the user: its questions, or a step that waits for their yes. */
function leftBy(chat: Chat): { id: string; text: string; more: number } | null {
  const { is, waitsFor, asks, at } = stateOf(chat)
  if (chat.status !== 'finished' || is !== 'needs' || !(asks || waitsFor === 'step')) return null
  const { text, more } = leftLine(chat) ?? { text: '', more: 0 }
  return { id: `asks:${chat.id}:${asks?.at ?? at}`, text, more }
}

/**
 * The notification for it. Whether something stands still until they answer is what they want to know when they are away:
 * only where all of it goes on by itself it does not say that they are needed.
 */
function leftNote(chat: Chat, { id, text, more }: NonNullable<ReturnType<typeof leftBy>>, now: number) {
  const state = stateOf(chat)
  const { goesOn, asks } = state
  const said = more > 0 ? `${text} (and ${more} more)` : text
  const needs = { id, title: `${chat.title} needs you` }
  if (!goesOn || goesOn.at <= now) return { ...needs, body: short(said) }
  const when = atTime(goesOn.at, now)
  const withIt = (alone: string) => `${short(said, BODY - alone.length - 1)} ${alone}`
  if (goesOnWithAll(state)) return { id, title: `${chat.title} asks you`, body: withIt(`Goes on by itself ${when}.`) }
  const part = goesOnPart(goesOn.asks.length, asks?.count ?? 0)
  return { ...needs, body: withIt(`${part} ${when}, the rest waits for you.`) }
}

/**
 * Whether it is not known yet how a task stands whose turn has ended: GitHub is asked what became of its pull request, or
 * somebody looks at what it asks before the user does. It is told once that is known.
 */
function isLooked(chat: Chat): boolean {
  const { is, waitsFor } = stateOf(chat)
  return chat.status === 'finished' && is === 'watches' && LOOKED.has(waitsFor)
}
const LOOKED = new Set<WaitsFor | undefined>(['github', 'bot', 'decider', 'main'])

/** One notification for several decisions that came together, instead of one each. */
export function waitingNote(decisions: Decision[], chats: Chat[], prefs: NotePrefs): Note {
  const tasks = [...new Set(decisions.map(({ chatId }) => taskOf(chats, chatId)))]
  const named = tasks.length <= 2 ? tasks.join(' and ') : `${tasks.slice(0, 2).join(', ')} and ${tasks.length - 2} more`
  return {
    id: 'waiting',
    title: `${decisions.length} decisions wait for you`,
    body: short(named),
    ...{ sound: prefs.sound, actions: [], reply: false, group: 'waiting' },
  }
}

/**
 * The tasks of goals, which the user hears of as the goal: that it is done, waits for them or needs a look. Who turned
 * these notifications off would hear nothing then, so they get those of the tasks as without a goal.
 */
const toldAsGoals = (goals: ReadonlySet<string> | undefined, { kinds }: NotePrefs): ReadonlySet<string> =>
  (kinds.bot && goals) || new Set()

/**
 * What changed that the user wants to hear of, and the notifications of decisions that no longer wait. Of a turn that ended
 * they hear once, by how its task stands then (`stateOf`): that it needs them, is done, or has only answered while
 * something in it is still open. That a task stands otherwise later calls nobody, nor how those from before an update do.
 */
export function changesOf(
  before: Seen,
  after: Seen,
  prefs: NotePrefs,
  now = Date.now(),
): { show: Note[]; close: string[] } {
  const show: Note[] = []
  const still = new Set(after.waiting.map(({ id }) => id))
  const close = before.waiting.filter(({ id }) => !still.has(id)).map((d) => `decision:${d.chatId}:${d.id}`)
  if (after.waiting.length === 0 && before.waiting.length > 0) close.push('waiting')

  if (prefs.kinds.needs) {
    const known = new Set(before.waiting.map(({ id }) => id))
    for (const decision of after.waiting)
      if (!known.has(decision.id)) show.push(decisionNote(decision, after.chats, prefs))
  }

  const quiet = after.unasked ?? null
  const goals = toldAsGoals(after.goals, prefs)
  const earlier = new Map(before.chats.map((chat) => [chat.id, chat]))
  for (const chat of after.chats) {
    const was = earlier.get(chat.id)
    const [todo, asked] = [todoOf(chat), was ? todoOf(was) : null]
    if (asked && asked.at !== todo?.at) close.push(todoId(chat.id, asked.at))
    const [left, leftThen] = [leftBy(chat), was ? leftBy(was) : null]
    if (leftThen && leftThen.id !== left?.id) close.push(leftThen.id)
    if (quiet?.chats.has(chat.id)) continue
    // Only when it asks this for the first time: an agent that went on in between and still waits for the same is no news.
    if (was && todo && todo.at !== asked?.at && todo.at === chat.rests?.since && prefs.kinds.needs)
      show.push(todoNote(chat, todo, prefs))
    const turn = chat.lastTurn
    if (!was || !turn || was.lastTurn?.id !== turn.id) continue
    const worked = was.status === 'running' || was.status === 'waiting'
    const silent = { sound: false, actions: [], reply: false, group: chat.id }
    const ended = chat.status === 'finished' && (worked || isLooked(was)) && !isLooked(chat)
    if (ended && left && prefs.kinds.needs) show.push({ ...leftNote(chat, left, now), ...silent, sound: prefs.sound })
    if (goals.has(chat.id)) continue
    // One that only answered them while its work rests (`Chat.answered`) says so. Nobody hears of what they ended, but of
    // what they asked there after that.
    const answered = worked && chat.status === 'paused' && chat.answered === true
    const isOver = chat.enough !== undefined && turn.createdAt <= chat.enough.at
    if (((ended && !isOver) || answered) && !left && prefs.kinds.done && !after.looked?.has(chat.id)) {
      const said = turn.result?.split('\n').find((line) => line.trim())
      show.push({
        id: `done:${chat.id}:${turn.id}`,
        title: `${chat.title} ${stateOf(chat).is === 'done' && !chat.enough ? 'is done' : 'has answered'}`,
        body: short(said ?? 'It finished.'),
        ...silent,
      })
    }
    if (worked && chat.status === 'failed' && !isOver && prefs.kinds.failed) {
      const why = turn.failure?.message ?? 'It stopped with a problem.'
      const { is } = stateOf(chat)
      const how = is === 'needs' ? 'needs you' : is === 'watches' ? 'waits for its limit to reset' : 'stopped'
      show.push({ id: `failed:${chat.id}:${turn.id}`, title: `${chat.title} ${how}`, body: short(why), ...silent })
    }
    const from = was.lastTurn?.accountId
    if (worked && prefs.kinds.switched && from && from !== turn.accountId) {
      const name = (id: string) => after.accounts.find((account) => account.id === id)?.label ?? 'another account'
      show.push({
        id: `switched:${chat.id}:${turn.id}:${turn.accountId}`,
        title: `${chat.title} goes on with ${name(turn.accountId)}`,
        body: `${name(from)} worked on it before.`,
        ...silent,
      })
    }
  }

  // An automation that Vecdo turned off, because a run could not start: it would start nothing until the user acts.
  if (prefs.kinds.failed) {
    const stoppedBefore = new Map(before.automations.map(({ id, stopped }) => [id, stopped]))
    for (const { id, projectId, name, stopped } of after.automations) {
      if (!stopped || !stoppedBefore.has(id) || stoppedBefore.get(id) !== null) continue
      if (quiet?.projects.has(projectId)) continue
      show.push({
        id: `automation:${id}`,
        title: `${name} is turned off`,
        body: short(stopped),
        ...{ sound: prefs.sound, actions: [], reply: false, group: 'automation' },
      })
    }
  }

  // A follow-up that could not start would be forgotten until the user acts.
  if (prefs.kinds.failed) {
    const statusBefore = new Map(before.followUps.map(({ id, status }) => [id, status]))
    for (const { id, chatId, title, status, reason } of after.followUps) {
      if (status !== 'failed' || statusBefore.get(id) !== 'waiting') continue
      if (quiet?.chats.has(chatId) || goals.has(chatId)) continue
      show.push({
        id: `followup:${chatId}:${id}`,
        title: `${title} could not start`,
        body: short(reason ?? ''),
        ...{ sound: prefs.sound, actions: [], reply: false, group: chatId },
      })
    }
  }
  return { show, close }
}

/** What was told of the budgets of keys on this computer: when, by the ids of the accounts. */
export type BudgetsTold = Readonly<Record<string, number>>

/**
 * That a key has used 80% of its budget for the month, and that all of it is used and its tasks have stopped: each once,
 * as the engine says it (`Account.budgetTold`), also when no app was open then, or this one started again since. While
 * the user handed over everything it calls them no more than the rest: what was spent is in the summary of the day.
 */
export function budgetNotes(
  accounts: readonly Account[],
  last: BudgetsTold,
  prefs: NotePrefs,
  unasked: boolean,
  now = Date.now(),
): { show: Note[]; last: BudgetsTold } {
  const show: Note[] = []
  const told: Record<string, number> = {}
  for (const { id, label, spent, budgetTold } of accounts) {
    const before = last[id]
    // Kept also while nothing is told now: with the budget of before comes back what was told of it.
    const at = budgetTold?.at ?? before
    if (at === undefined) continue
    told[id] = at
    if (!budgetTold || at === before || now - at >= OLD_MS || unasked || !prefs.kinds.budget) continue
    const { part, budget } = budgetTold
    const used = `${dollars(wholeCents(spent))} of ${dollars(budget)} spent this month.`
    show.push({
      id: `budget:${id}:${part}`,
      title: part === 100 ? `${label} has used its budget` : `${label} has used 80% of its budget`,
      body: part === 100 ? `${used} Its tasks stopped, and nothing is lost.` : used,
      ...{ sound: prefs.sound, actions: [], reply: false, group: 'budget' },
    })
  }
  return { show, last: told }
}

/** What Vecdo Bot told last on this computer, each by its time, so that it is told once, also after a restart. */
export interface BotToldLast {
  day: number | null
  halted: number | null
  goals: number | null
}

/** What is older than this is no news any more, like in an app that was closed for days. */
const OLD_MS = 24 * 60 * 60_000

/**
 * What Vecdo Bot itself tells: once a day what happened while everything was handed over and the user was not asked, in
 * the numbers of the engine (`VecdoBot.told`), when goals of theirs are done, wait for them or need a look (`goalNews`),
 * and at once when it stopped itself. Never with a word of a task or a goal: why it stopped can name one, so that stands in
 * its chat. Who left the window in front and went away gets it too.
 */
export function botNotes(
  bot: VecdoBot | null,
  last: BotToldLast,
  prefs: NotePrefs,
  now = Date.now(),
): { show: Note[]; last: BotToldLast } {
  const [told, halted, goals] = [bot?.told ?? null, bot?.halted ?? null, bot?.goalNews ?? null]
  const show: Note[] = []
  const isNews = (at: number, before: number | null) => at !== before && now - at < OLD_MS
  const more = { actions: [], reply: false, group: 'bot', whenIdle: true }
  if (halted && prefs.kinds.bot && isNews(halted.at, last.halted)) {
    const asks = bot?.everything
      ? 'Its tasks go on, and you are still not asked: Vecdo itself answers what they ask, or leaves it undone.'
      : 'It leads its tasks on, and what they ask comes to you.'
    show.push({
      ...{ id: `bot:halted:${halted.at}`, title: `${BOT_NAME} answers nothing for you any more` },
      ...{ body: `Vecdo stopped it, because something may be wrong. ${asks}`, sound: prefs.sound, ...more },
    })
  }
  if (told && prefs.kinds.bot && isNews(told.at, last.day))
    show.push({ id: `bot:day:${told.at}`, title: told.title, body: short(told.text), sound: false, ...more })
  if (goals && prefs.kinds.bot && isNews(goals.at, last.goals))
    show.push({ id: `bot:goals:${goals.at}`, title: goals.title, body: short(goals.text), sound: prefs.sound, ...more })
  const at = { day: told?.at ?? last.day, halted: halted?.at ?? last.halted, goals: goals?.at ?? last.goals }
  return { show, last: at }
}

/** What waits for the user: not what the Decider still thinks about, or Vecdo Bot looks at first, and may answer. */
export const waitingFor = (decisions: Decision[]) =>
  decisions.filter((decision) => !decision.deciding && !botLooks(decision))

/**
 * The notification when a question was answered for the user: by the Decider, or by Vecdo with the option the agent
 * recommended, because nobody answered in time. What Vecdo set aside for them says so once and without a sound, because
 * its task goes on meanwhile: what Vecdo Bot leads tells its chat instead. None for a task that is `unasked`, nor an
 * answer in one of a goal: its report has all that was decided there.
 */
export function decidedNote(
  decision: Decision,
  chats: Chat[],
  prefs: NotePrefs,
  unasked: Unasked | null = null,
  goals: ReadonlySet<string> = new Set(),
): Note | null {
  if (unasked?.chats.has(decision.chatId)) return null
  const { aside } = decision
  if (aside) {
    if (decision.byBot || !prefs.kinds.needs || aside.state !== 'open' || aside.times > 1) return null
    return {
      id: `aside:${decision.chatId}:${decision.id}`,
      title: `${taskOf(chats, decision.chatId)} set something aside for you`,
      body: short(`${asideTitle(decision.title)}. It goes on with the rest.`),
      ...{ sound: false, actions: [], reply: false, group: decision.chatId },
    }
  }
  // Vecdo told the task another way to do it, for which nobody has to be asked.
  if (decision.way) return null
  const forUser = decision.byVecdo || decision.byDecider
  if (!prefs.kinds.decided || !forUser || decision.status !== 'answered') return null
  if (toldAsGoals(goals, prefs).has(decision.chatId)) return null
  return {
    id: `decided:${decision.chatId}:${decision.id}`,
    title: decision.byDecider ? 'The Decider answered for you' : 'Vecdo answered for you',
    body: short(`${taskOf(chats, decision.chatId)}: ${decision.title} ${decision.answer ?? ''}`),
    ...{ sound: false, actions: [], reply: false, group: decision.chatId },
  }
}

/**
 * Notifications that come close together, like decisions of several tasks after a limit is over: those that need the
 * user become one, the others stay as they are.
 */
export function together(notes: Note[], waiting: Decision[], chats: Chat[], prefs: NotePrefs): Note[] {
  const needs = notes.filter(({ id }) => id.startsWith('decision:'))
  if (needs.length < 2) return notes
  const ids = new Set(needs.map(({ id }) => id.split(':')[2]))
  const decisions = waiting.filter(({ id }) => ids.has(id))
  return [...notes.filter((note) => !needs.includes(note)), waitingNote(decisions, chats, prefs)]
}

/** The number on the icon of the app. */
export const badgeOf = (seen: Seen, prefs: NotePrefs) =>
  prefs.badge ? seen.waiting.length + seen.chats.filter((chat) => todoOf(chat) !== null).length : 0

/** The answer that a button or a written reply of a notification gives to its decision. `null`: only open it. */
export function answerOf(
  response: NoteResponse,
  waiting: Decision[],
  prefs: NotePrefs,
): { decisionId: string; answer: string } | null {
  const [kind, , decisionId] = response.id.split(':')
  const decision = kind === 'decision' ? waiting.find(({ id }) => id === decisionId) : undefined
  if (!decision || response.kind === 'click') return null
  if (response.kind === 'reply') {
    const text = response.text.trim()
    return text && repliesTo(decision, prefs) ? { decisionId: decision.id, answer: text } : null
  }
  const label = actionsOf(decision, prefs)[response.index]
  if (!label) return null
  const answer = decision.category === 'question' ? label : label === 'Allow' ? PERMISSION.once : PERMISSION.no
  return { decisionId: decision.id, answer }
}

/** Where a click on a notification goes: the task, what waits, the accounts, an automation, or Vecdo Bot. */
export function placeOf(
  id: string,
  chats: Chat[],
):
  | { kind: 'task'; workspaceId: string }
  | { kind: 'decisions'; tab?: 'aside' }
  | { kind: 'accounts' }
  | { kind: 'automation'; id: string }
  | { kind: 'bot' }
  | null {
  const [kind, chatId] = id.split(':')
  if (kind === 'waiting') return { kind: 'decisions' }
  if (kind === 'aside') return { kind: 'decisions', tab: 'aside' }
  if (kind === 'budget') return { kind: 'accounts' }
  if (kind === 'bot') return { kind: 'bot' }
  if (kind === 'automation' && chatId) return { kind: 'automation', id: chatId }
  const chat = chats.find(({ id: each }) => each === chatId)
  return chat ? { kind: 'task', workspaceId: chat.workspaceId } : null
}
