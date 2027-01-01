import type { Account, Chat, Manages, TaskIs, Turn, Workspace } from '@vecdo/protocol'
import { type StatesOf, stoodOf } from './stands-words.ts'
import type { StoppedByAgent, Store } from './store.ts'
import { count, inLine, shortId } from './vecdo-bot-lines.ts'
import { closedKeyIn, loginFirst } from './vecdo-bot-rules.ts'
import { mayAsk } from './whose-words.ts'

// Who manages the tasks of a main chat that Vecdo Bot leads, as the owner chose on 2026-12-23: both ways, one at a time.
//
// At first the main chat does. It split the work and knows why, hears when each of its tasks ends, and tells them what
// to do next. Vecdo Bot sees all of it on its board, and is told of a task only when it stays failed or waits for some
// minutes and nobody solved it, and once when all of the work is done. Or Vecdo Bot manages them directly: then it is
// told of each at once, and the main chat is not woken. The user chooses with a switch, and what they chose stands. Where
// they did not, Vecdo Bot takes the tasks over and gives them back with a tool, which the main chat is told.
//
// Never both at the same time, so that a task does not get two orders against each other: the engine refuses the one
// who does not manage. The words of the user go before that: what they asked for in the chat of one of the two in this
// turn, that one may tell the task. None of this gives the bot anything new: it leads all of these tasks already, its
// brakes count each of them, and what they ask goes the same way as before.

/** A main chat with tasks of its own, which Vecdo Bot leads. */
export interface Main {
  chat: Chat
  workspace: Workspace
}

/**
 * The main chat of a task when Vecdo Bot leads both. `null`: the task has none, or the user leads one of the two, like a
 * task that they keep for themselves (`Workspace.keptAt`), which its main chat manages as without the bot. `handed`: what
 * `Store.handedOver` says, for who asks of many tasks.
 */
export function mainOf(
  store: Store,
  { id, leadChatId }: Pick<Workspace, 'id' | 'leadChatId'>,
  handed?: ReadonlySet<string>,
): Main | null {
  if (!leadChatId || leadChatId === store.getBot().chatId || !store.botIsOn()) return null
  const chat = store.findChat(leadChatId)
  const workspace = chat && store.findWorkspace(chat.workspaceId)
  if (!chat || !workspace) return null
  const led = handed ?? store.handedOver()
  return led.has(id) && led.has(workspace.id) ? { chat, workspace } : null
}

/**
 * Why Vecdo never wakes a chat for its tasks, so that nobody would hear of them there. `null`: it does. It is woken with
 * what it worked with last: `account`, when a turn begins there that the database does not have yet.
 */
export function notWoken(store: Store, { chat, workspace }: Main, account?: Account): string | null {
  if (store.getSettings().wakeLeads !== true) return 'the user turned off that Vecdo tells a chat about its tasks'
  if (workspace.archivedAt !== null) return 'it is archived'
  // Its tasks go on where they were not meant with it (enough.ts). A turn that begins there is one that they want.
  if (!account && store.isAtRest(chat.id)) return 'the user ended the work there'
  const turn = chat.lastTurn && store.goesOnAs(chat.lastTurn)
  const last = account ?? (turn ? store.getAccount(turn.accountId) : null)
  if (!last) return 'it never worked, so no account is known for it'
  if (last.removedAt !== null) return 'it has no account any more'
  const closed = closedKeyIn(store, chat.id, last)
  return closed && !(turn && loginFirst(store, chat.id, last, turn.model)) ? closed.why : null
}

/** Who manages the tasks of a main chat now. Where that chat cannot be woken, Vecdo Bot does, or nobody would. */
export const managesOf = (store: Store, main: Main, account?: Account): Manages =>
  main.workspace.manager?.who === 'bot' || notWoken(store, main, account) !== null ? 'bot' : 'main'

/** A task of a main chat, numbered from 1 in the order they were made, as the sidebar has it. */
export interface Member {
  number: number
  chat: Chat
  workspace: Workspace
}

/** The tasks of a main chat that are not archived. */
export function membersOf(store: Store, mainChatId: string): Member[] {
  const own = store
    .listWorkspaces()
    .filter(({ leadChatId, archivedAt }) => leadChatId === mainChatId && archivedAt === null)
  const there = own.flatMap((workspace) => {
    const chat = store.listChats(workspace.id).at(-1)
    return chat ? [{ chat, workspace }] : []
  })
  return there.map((member, index) => ({ ...member, number: index + 1 }))
}

/** Whether something still goes on in a task: its agent works or waits for an answer, or it is about to go on by itself. */
export const isOpen = ({ status, lined }: Pick<Chat, 'status' | 'lined'>): boolean =>
  status === 'running' || status === 'waiting' || lined !== undefined

/** What an agent reads of a task that Vecdo starts at its turn (`start-line.ts`), so that nobody goes on with it twice. */
export const GOES_ON_ITSELF = 'goes on by itself at its turn'

/** How a task of a main chat stands, in as few words as its number beside it takes, in the order in which they are told. */
const STANDS: Record<TaskIs, string> = {
  done: 'finished',
  problem: 'stopped by a problem',
  needs: 'waiting for the owner',
  works: 'working',
  watches: 'waiting for something that comes by itself',
  stopped: 'stopped by the owner',
  paused: 'paused',
  new: 'never worked',
}
/** What nobody but Vecdo Bot goes on with, and what waits for none of these. */
const ASKS_BOT = 'waiting for your answer'
const HOLDS = 'on hold'
/** That a turn failed or was cut off says more than that a problem stopped its task. */
const CUT_SHORT: Partial<Record<Chat['status'], string>> = { failed: 'failed', interrupted: 'cut off' }

/** Who stopped a task, where it was not the user, as Vecdo Bot reads it. */
export const STOPPED_BY: Record<StoppedByAgent, string> = {
  bot: 'stopped by you',
  task: 'stopped by the agent of another task',
}

/** One in which the user ended the work themselves, or stopped it for now (enough.ts), as the bot reads it. */
export const ENDED_BY_OWNER = 'ended by the owner'
export const RESTS_FOR_OWNER = 'stopped by the owner until they go on with it'

/** Each of these words in its place, so that the same tasks are always told the same. */
const IN_ORDER = [
  ...[STANDS.done, ...Object.values(CUT_SHORT), STANDS.problem, ASKS_BOT, STANDS.needs, STANDS.works, GOES_ON_ITSELF],
  ...[STANDS.watches, HOLDS, ENDED_BY_OWNER, STANDS.stopped, ...Object.values(STOPPED_BY), STANDS.paused, STANDS.new],
]

/**
 * How the tasks of a main chat stand, in words, like "2 finished, 1 failed", by their states, as the bot reads each of them
 * on its board. `stops`: which an agent stopped.
 */
function standing(members: readonly Member[], stops: ReadonlyMap<string, StoppedByAgent>, stateOf: StatesOf): string {
  const wordOf = (chat: Chat): string => {
    const { id, status, lined, enough } = chat
    if (lined) return GOES_ON_ITSELF
    if (enough) return enough.now ? STANDS.paused : ENDED_BY_OWNER
    const { is, rests, waitsFor } = stoodOf(chat, stateOf)
    const by = stops.get(id)
    // One that was stopped and all of whose work went in is done.
    if (by && is !== 'done') return STOPPED_BY[by]
    if (waitsFor === 'bot') return ASKS_BOT
    if (is === 'watches' && rests) return HOLDS
    return (is === 'problem' ? CUT_SHORT[status] : undefined) ?? STANDS[is]
  }
  const words = members.map(({ chat }) => wordOf(chat))
  return IN_ORDER.map((word) => ({ word, n: words.filter((one) => one === word).length }))
    .flatMap(({ word, n }) => (n > 0 ? [`${n} ${word}`] : []))
    .join(', ')
}

/**
 * What Vecdo adds to the news of a task from its database, for whoever is told of it: to which main chat it belongs, how
 * the tasks of a main chat stand, and what Vecdo Bot did there while the main chat was not asked.
 */
export function familyNote(
  store: Store,
  { chat, workspace }: Main,
  { ofBot, kind, turnId, stateOf }: { ofBot: boolean; kind: string; turnId: string; stateOf: StatesOf },
): string | null {
  const main = mainOf(store, workspace)
  if (main) {
    const number = membersOf(store, main.chat.id).find((member) => member.chat.id === chat.id)?.number
    if (ofBot) {
      const whose = `It is ${number ? `task ${number}` : 'a task'} of the main chat ${shortId(main.chat.id)} "${inLine(main.workspace.name, 70)}"`
      return `${whose}, ${managesOf(store, main) === 'bot' ? 'whose tasks you manage' : 'which manages it'}.`
    }
    const events = store.readTurn(turnId)
    if (!events.some((event) => (event.type === 'turn.started' || event.type === 'message.added') && event.byBot))
      return null
    const [first] = store.listTurns(workspace.id).filter((turn) => turn.chatId === chat.id)
    return first?.id === turnId
      ? 'Vecdo Bot, which leads this chat and its tasks for the user, started it here. It is one of the tasks of this chat now.'
      : 'Vecdo Bot, which leads this chat and its tasks for the user, wrote to it in this turn: read_task shows what.'
  }
  if (!ofBot || kind !== 'task.finished') return null
  const members = membersOf(store, chat.id)
  if (members.length === 0) return null
  const stops = store.stoppedByAgent(members.map((member) => member.chat))
  return `With its ${count(members.length, 'task')}: ${standing(members, stops, stateOf)}.`
}

/**
 * Whether the end of a main chat is no news for Vecdo Bot yet: some of its tasks still go on, or it is about to be woken
 * for them, and then it ends again. So the bot is told once, when all of the work is done.
 */
export function isUnderWay(store: Store, main: Main): boolean {
  const members = membersOf(store, main.chat.id)
  if (members.length === 0 || managesOf(store, main) === 'bot') return false
  return (
    members.some(({ chat }) => isOpen(chat)) ||
    store.listWakes({ chatId: main.chat.id, status: ['waiting'] }).length > 0
  )
}

/**
 * Why Vecdo Bot tells a task nothing itself: its main chat manages it. `null`: it may, because it manages the tasks
 * there, because the owner writes to it in this turn, or because it was told that nobody solved what stopped the task,
 * that nothing moves in it, or in this turn that it writes to others on and on. Then the main chat is told that it did.
 * What they write on a phone only `stops` one (`mayAsk`): for all else the bot goes to the main chat, as by itself.
 */
export function notByBot(store: Store, turn: Pick<Turn, 'id'>, task: Main, stops = false): string | null {
  const main = mainOf(store, task.workspace)
  if (!main || managesOf(store, main) === 'bot') return null
  if (stops ? store.userWroteIn(turn.id) !== null : store.readTurn(turn.id).some(mayAsk)) return null
  const last = task.chat.lastTurn?.id
  if (last && ['task.unsolved', 'task.stuck'].some((kind) => store.countWakes(kind, last) > 0)) return null
  const told = store.listWakes({ turnId: turn.id })
  if (told.some(({ about }) => about.round?.chatIds.includes(task.chat.id))) return null
  const name = `"${inLine(main.workspace.name, 70)}" (${shortId(main.chat.id)})`
  return `"${inLine(task.workspace.name, 70)}" is a task of the main chat ${name}, which manages its tasks itself. Write to the main chat, or take its tasks over with manage_tasks when it does not get on with them.`
}

/**
 * Why the agent of a main chat gives its own tasks no orders now: Vecdo Bot manages them, because someone chose it or
 * because Vecdo cannot wake this chat. `null`: it may, also when the user wrote in this turn, after the bot took them
 * over: what they ask for here they want here.
 */
export function notByMain(store: Store, turn: Pick<Turn, 'id' | 'chatId'>, task: Workspace): string | null {
  const main = task.leadChatId === turn.chatId ? mainOf(store, task) : null
  if (!main || managesOf(store, main) !== 'bot') return null
  const { manager } = main.workspace
  const wrote = store.userWroteIn(turn.id)
  if (wrote !== null && (manager?.who !== 'bot' || wrote >= manager.at)) return null
  return `Vecdo Bot, which leads this chat and its tasks for the user, manages the tasks of this chat now, so only it tells "${task.name}" what to do. read_task shows how it goes. When something about it has to change, say so in your answer: Vecdo Bot reads it when your turn ends.`
}

/**
 * What the agent of a main chat is told before each message while Vecdo Bot manages its tasks. `account`: with what the
 * turn that begins works.
 */
export function managedNote(store: Store, chat: Chat, account: Account): string {
  const main = { chat, workspace: store.getWorkspace(chat.workspaceId) }
  if (!store.ledByBot(chat.id) || managesOf(store, main, account) !== 'bot') return ''
  const led = store.handedOver()
  if (!membersOf(store, chat.id).some(({ workspace }) => led.has(workspace.id))) return ''
  return '(Written by Vecdo: Vecdo Bot, which leads this chat and its tasks for the user, manages the tasks of this chat now. It is told when one ends and writes to them, and this chat is not woken for them. read_task shows how they go. Tell one of them something only when the user asks you for it here.)\n\n'
}
