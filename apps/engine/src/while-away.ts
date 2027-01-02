import {
  AFTER_RESET_MS,
  type AwayTrouble,
  answeredItself,
  asksIn,
  type BotAction,
  type BotAway,
  type Chat,
  type Decision,
  isUsedUp,
  STATE_NAMES,
  stoppedBy,
  type TaskIs,
  type TaskState,
  type Turn,
  type TurnEvent,
  TurnReviews,
  unaskedTasks,
  type Workspace,
} from '@vecdo/protocol'
import { allows } from './aside.ts'
import { openAsks, stillOpen } from './asks.ts'
import { needsOf } from './check-services.ts'
import { isOpen, managesOf } from './managing.ts'
import { type AwayTime, type KnownPull, type KnownPulls, type StoppedByAgent, type Store, todoOfAsks } from './store.ts'
import { count, inLine, lowerFirst, upperFirst } from './vecdo-bot-lines.ts'
import { endOf, isOver, nameOf } from './vecdo-bot-pulls.ts'
import { isAllIn, type Left, leftWords } from './work-left.ts'

// What the user is told when they come back after they handed over everything and were not asked, as the owner decided on
// 2026-12-24: the card "While you were away", and one summary a day (vecdo-bot.ts). All of it is counted from the
// database at the moment that somebody looks, never from what an agent said of its work, so a restart changes nothing.
//
// What would let them believe that something is fine when it is not, and what stands against it here:
// - An agent that ended its turn says "finished", whatever became of the work. When the engine knows better, by its
//   checks, a review or GitHub, the task is told among the trouble and not counted as finished.
// - How a turn ended says nothing of what became of its work after that. So how a task stands now comes from where every
//   list has it (task-states.ts): what went in since is no trouble any more, what comes by itself does not stand still, and
//   a pull request that only somebody merges is told as theirs. Where nobody can tell that it went in, that is said too.
// - What went wrong is told as long as it is so, also after another day or another hand-over, until they put it away
//   themselves, and even then its number stays. What somebody went on with since is not told any more. What ended while
//   they were there and asked, between two hand-overs, they were told of then, and it is only that number.
// - What does nothing makes no news of its own: a task that waits, pauses or hangs, an automation that Vecdo turned off, a
//   time in which the computer slept, and Vecdo Bot itself when it stopped. Each is looked for.
// - A task that an agent stopped looks like one that the user stopped, and a run that failed hides behind a newer one that
//   only waits, or is put away by Vecdo itself: who stopped it and what Vecdo put away is written down, and the worst of
//   the runs is what is told.
// - A task that finished may leave something that only the user decides. The app does not list that while Vecdo Bot leads
//   the task, and the bot leaves it to them without a word, so it is told here, unless a main chat hears of it, which passes
//   it on. It is the one thing that is read from the answer of an agent, because it only adds to what needs the user.
// - What they are not told meanwhile, like money that was spent, is told here.
// - An old word of GitHub is told with its time, and a list that is cut says how much there is.

/** What only the engine that runs knows of it, besides the database. */
export interface KnownNow {
  pulls: KnownPulls
  /** Those of one task, the one that is shown for it first. */
  pullsOf: (workspaceId: string) => readonly KnownPull[]
  /** How a task stands now, as every list shows it. `undefined`: it was put away. */
  stateOf: (chat: Chat) => TaskState | undefined
  /** What of the work of a task did not go in, once its pull requests are over (work-left.ts). `null`: nobody knows. */
  left: (chat: Chat, pulls: readonly KnownPull[]) => Left | null
  /** Why Vecdo Bot itself has no login to work on, `null` while it has one. */
  problem: string | null
}

/** So much of the trouble is told one by one, and so much of what waits for a decision. The numbers beside it count all. */
const LISTED = 50
/** From here on a key that spent something is told, in percent of its budget for the month. */
const NEARLY_USED = 80
/** The worst first. */
const TONES: AwayTrouble['tone'][] = ['failed', 'stands', 'look', 'yours']

/** How a task or a part of Vecdo stands, before it is said whose it is. */
export type Stands = Pick<AwayTrouble, 'tone' | 'what' | 'at'> & { detail?: string | null; until?: number | null }

/** A task that was not asked about, with the last turn that began in that time. */
interface Task {
  workspace: Workspace
  chat: Chat
  turn: Turn
  /** Whether nobody went on with it since, so that it still is as this turn left it. */
  isLast: boolean
}

/**
 * What happened while everything was handed over, `null` when there was no such time or the user has put it away. `since`:
 * what is counted, like finished tasks, only since then, as for the summary of a day. `until`: and only as it was then,
 * like when they came back (here.ts). What went wrong and is still so is always told whole. `news`: whether anything
 * happened since then. That tasks work on is none by itself.
 */
export function whileAway(
  store: Store,
  known: KnownNow,
  now: number,
  since?: number,
  until?: number,
): { away: BotAway; news: boolean } | null {
  const { time, turnedOff, tidied } = store.getAway()
  const { chatId: botId, everything } = store.getBot()
  if (!time || !botId) return null
  const open = time.to === null && store.handedEverything(now) !== null
  const end = Math.max(time.from, Math.min(now, time.to ?? everything?.until ?? now))
  const from = Math.max(time.from, since ?? time.from)
  const to = Math.max(from, Math.min(end, until ?? end))
  const isIn = (at: number) => at >= from && at <= to

  const kept = time.to === null ? (everything?.kept ?? []) : time.kept
  const { tasksAt, covers, isCovered } = coveredBy(store, botId, kept)
  const tasks = tasksAt(end)
  const told = troubleOf(store, known, tasks, { botId, time, tidied, now })
  const besides = [
    ...automationsOff(store, turnedOff, { since: time.since, covers }),
    ...followUpsLost(store, tasks, time.since),
    // For the user it goes on until they put it away, and a summary tells it of its own day.
    ...keysNearlyUsed(store, until === undefined ? from : time.from, end),
  ].map((one) => ({ ...one, alone: true }))
  const trouble: AwayTrouble[] = [...told.trouble, ...besides].toSorted(
    (a, b) => TONES.indexOf(a.tone) - TONES.indexOf(b.tone) || b.at - a.at,
  )
  const of = (tone: AwayTrouble['tone']) => trouble.filter((one) => one.tone === tone).length
  // What went wrong never pushes what they have to decide out of the list, nor what no other list has.
  const wrong = trouble.filter(({ tone }) => tone !== 'yours')
  const cut = new Set([...wrong.filter(({ alone }) => alone), ...wrong.filter(({ alone }) => !alone)].slice(LISTED))
  const yours = trouble.filter(({ tone }) => tone === 'yours').slice(0, LISTED)

  // Each task once, whatever happened in it: what is wrong counts first, then what goes on. With which one somebody went on
  // after that time, it is told as it was then, so that the number does not get less while they look at them.
  const ended = (to === end ? tasks : tasksAt(to)).filter(({ workspace, turn, isLast }) => {
    if (isLast && told.open.has(workspace.id)) return false
    // One that began in that time may have ended after everything was the user's again, but not after they came back.
    return turn.status === 'finished' && (turn.endedAt ?? 0) >= from && (turn.endedAt ?? 0) <= (until ?? now)
  })
  const wentOn = store.endsOf(ended.filter(({ isLast }) => !isLast).map(({ turn }) => turn.id))
  const done = ended.filter(({ turn, isLast }) => isLast || against(wentOn.get(turn.id) ?? [], []).length === 0)
  const finished = placesOf(done.filter(({ workspace }) => !workspace.automationId))
  const runs = placesOf(done.filter(({ workspace }) => workspace.automationId))

  const pulls = known.pulls.list.filter((pull) => isCovered(pull.workspaceId) && isIn(pull.since))
  const numberOf = (state: KnownPull['state']) => pulls.filter((pull) => pull.state === state).length
  const looked = pulls.filter(({ state }) => state !== 'merged' && state !== 'closed').map(({ at }) => at)

  const decided = store.decidedBetween(from, to)
  const allowed = decided.filter((decision) => isAllowed(decision))
  const backedUp = allowed.flatMap(({ bot }) => bot?.backup ?? [])
  const backups = new Map(store.listBackups().map((backup) => [backup.id, backup]))
  const canUndo = (id: string) => {
    const backup = backups.get(id)
    return backup?.status === 'kept' && backup.expiresAt > now
  }
  const questions = decided.filter(({ category }) => category === 'question')
  const byBot = questions.filter((decision) => decision.byBot)
  const chatIds = new Set(tasks.map(({ chat }) => chat.id))
  const passed = store.passedBetween(from, to).filter(({ chatId }) => chatIds.has(chatId))
  const keptFirst = passed.flatMap(({ backupId }) => backupId ?? [])
  const others = questions.filter((decision) => !decision.byBot && chatIds.has(decision.chatId))

  const aside = store.listAside(Number.MAX_SAFE_INTEGER)
  const leftOut = store
    .listLeftOut(Number.MAX_SAFE_INTEGER, from)
    .filter(({ chatId, aside }) => chatIds.has(chatId) && isIn(aside?.at ?? from))
  const spent = store.spentBetween(from, to).reduce((sum, { usd }) => sum + usd, 0)
  const bot = botStands(store, known, time)
  const away: BotAway = {
    ...{ from, to, open, since: time.from, at: end, bot },
    ...{
      trouble: [...wrong.filter((one) => !cut.has(one)), ...yours],
      troubles: { failed: of('failed'), stands: of('stands'), look: of('look'), yours: of('yours') },
    },
    before: told.before,
    off: time.off.flatMap((one) => {
      const part = { from: Math.max(from, one.from), to: Math.min(to, one.to), why: one.why }
      return part.to > part.from ? [part] : []
    }),
    ...{ finished: finished.size, runs: runs.size, working: told.working.size, watched: told.watched.size },
    pulls: {
      ...{ green: numberOf('green'), red: numberOf('red'), running: numberOf('running'), none: numberOf('none') },
      ...{ merged: numberOf('merged'), closed: numberOf('closed') },
      at: looked.length > 0 ? Math.min(...looked) : null,
      silent: known.pulls.silent,
    },
    allowed: { all: allowed.length, kept: backedUp.length, undo: backedUp.filter(canUndo).length },
    done: { all: passed.length, kept: keptFirst.length, undo: keptFirst.filter(canUndo).length },
    answered: {
      bot: byBot.filter((decision) => !answeredItself(decision)).length,
      itself: byBot.filter(answeredItself).length,
      late: others.filter(({ byVecdo }) => byVecdo).length,
      decider: others.filter(({ byDecider }) => byDecider).length,
    },
    ...{ aside: aside.length, leftOut: leftOut.length, spent },
  }
  // A time in which nothing ran is no news by itself, nor a run that found nothing, nor what was done without asking on the
  // way there, so that a quiet day stays quiet.
  const quiet = store.quietRuns()
  const news =
    finished.size + pulls.length + allowed.length + byBot.length + others.length > 0 ||
    [...runs].some((id) => !quiet.has(id)) ||
    aside.some((decision) => (decision.aside?.at ?? 0) >= from) ||
    [...besides, ...(bot ? [bot] : [])].some(({ at }) => at >= from) ||
    told.known.some((at) => at >= from) ||
    spent > 0
  return { away, news }
}

/** The tasks that were not asked about in that time, as `Store.withoutAsking` tells it, each chat with its last turn then. */
function coveredBy(store: Store, botId: string, kept: string[]) {
  const workspaces = new Map(store.listWorkspaces().map((workspace) => [workspace.id, workspace]))
  const chats = store.listChats().filter(({ id }) => id !== botId)
  const places = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  const projects = store.listProjects()
  const covered = unaskedTasks([...workspaces.values()], {
    ...{ botId, projects, placeOf: (chatId) => places.get(chatId), everything: { kept } },
  })
  const names = new Map(projects.map(({ id, name }) => [id, name]))
  return {
    tasksAt: (to: number): Told[] =>
      chats.flatMap((chat) => {
        const workspace = workspaces.get(chat.workspaceId)
        if (!workspace || !covered.has(workspace.id)) return []
        const last = chat.lastTurn
        const turn = last && last.createdAt <= to ? last : last && turnBefore(store, chat, to)
        const project = names.get(workspace.projectId) ?? null
        return turn ? [{ workspace, chat, turn, isLast: turn.id === last?.id, project }] : []
      }),
    isCovered: (workspaceId: string) => covered.has(workspaceId),
    /** The name of a project that was handed over with everything, `null` for one that was not. */
    covers: (projectId: string): string | null => {
      const project = projects.find(({ id }) => id === projectId)
      return project && !project.computer && !kept.includes(projectId) ? project.name : null
    },
  }
}

/** The last turn of a chat that began before the end of that time, where the user went on with it since. */
const turnBefore = (store: Store, { id, workspaceId }: Chat, to: number): Turn | undefined =>
  store.listTurns(workspaceId).findLast(({ chatId, createdAt }) => chatId === id && createdAt <= to)

const placesOf = (tasks: Task[]) => new Set(tasks.map(({ workspace }) => workspace.id))

/** A permission that Vecdo Bot gave, all of it or a part. */
const isAllowed = (decision: Decision): boolean =>
  decision.byBot === true &&
  decision.category !== 'question' &&
  decision.answer !== null &&
  allows(decision, decision.answer)

type Told = Task & { project: string | null }
/** `known`: since when it could be told. */
interface Found {
  task: Told
  is: Stands
  known: number
}

/**
 * What is wrong in the tasks now, and since when each could be told (`known`), which of them work and which wait for what
 * comes by itself, all that did not finish (`open`), and how many went wrong before and are still so.
 */
function troubleOf(
  store: Store,
  known: KnownNow,
  tasks: Told[],
  { botId, time, tidied, now }: { botId: string; time: AwayTime; tidied: Record<string, number>; now: number },
) {
  const { since, between } = time
  /** Not what the user has seen, nor what ended while they were there and asked. */
  const isNew = (at: number) => at >= since && !between.some(({ from, to }) => at >= from && at < to)
  // What they put away is done with, and what somebody went on with is not as it was. What Vecdo put away by itself, like
  // the older runs of an automation, they have not seen.
  const isTidied = ({ id, archivedAt }: Workspace) => archivedAt !== null && tidied[id] === archivedAt
  const open = tasks.filter(
    ({ workspace, turn, isLast }) =>
      isLast && (workspace.archivedAt === null || (isTidied(workspace) && isNew(turn.endedAt ?? 0))),
  )
  const ended = open.filter(({ turn: { status, endedAt } }) => status === 'paused' || (endedAt ?? 0) >= since)
  const ends = store.endsOf(ended.filter(({ turn }) => turn.status !== 'running').map(({ turn }) => turn.id))
  const byAgent = store.stoppedByAgent(open.map(({ chat }) => chat))
  const stopped = store.listBotLog(500, { kinds: ['stop'], from: since }).toReversed()
  const stops = new Map(stopped.map((row) => [row.chatId, row]))
  // One line says it for all that the stop of Vecdo Bot or "Pause all" paused (`botStands`).
  const { all } = store.getPause()
  const together = new Set(store.getBot().stopped?.chatIds ?? [])
  const isTogether = ({ chat, turn }: Task) =>
    together.has(chat.id) || (all !== null && (turn.endedAt ?? turn.createdAt) >= all)

  const found: Found[] = []
  const [working, watched, notDone] = [new Set<string>(), new Set<string>(), new Set<string>()]
  /** What comes by itself, or waits behind something that needs the user and says so itself. */
  const waits = ({ id }: Workspace, state: TaskState) => (state.rests ? notDone : watched).add(id)
  let before = 0
  for (const task of open) {
    const { chat, turn, workspace } = task
    const { status } = chat
    // Nobody works out any more how one stands that Vecdo put away by itself.
    const state = workspace.archivedAt === null ? known.stateOf(chat) : undefined
    if (status === 'running' || status === 'waiting') {
      // A question of one of its tasks is told of that one, so a main chat is told here as it goes on itself.
      const isBelow = status === 'running' && state?.is === 'needs' && !state.asks
      const is = state && !isBelow ? heldUp(state) : null
      // One in which nothing moves was one that works until that lasted long enough.
      if (is) found.push({ task, is, known: state?.is === 'problem' ? is.at + STILL_MS : is.at })
      else if (state && (isBelow ? chat.rests : state.is === 'watches')) waits(workspace, state)
      else working.add(workspace.id)
      continue
    }
    // It goes on by itself at its turn, so it neither stands still nor needs anyone.
    if (chat.lined) {
      working.add(workspace.id)
      continue
    }
    // They ended the work in it themselves, or let it rest there (enough.ts), so what was left is nothing that went wrong.
    if (chat.enough && store.isStopped(chat.id)) continue
    const events = ends.get(turn.id) ?? []
    const at = turn.endedAt ?? chat.updatedAt
    if (status === 'paused' && isTogether(task)) continue
    let is: Stands | null
    if (status === 'finished') {
      const pulls = known.pullsOf(workspace.id)
      // Without what they dropped on their list: that is decided.
      const leaves = isNew(at) ? todoOfAsks(stillOpen(openAsks(store, chat))) : null
      const asks = leaves && !passedOn(store, botId, task) ? leaves : null
      const more = { asks, tested: hasPassed(pulls[0], turn.id), left: () => known.left(chat, pulls) }
      is = notFine(events, at, pulls, more) ?? (state ? leftOpen(state) : null)
      if (!is && state && state.is !== 'done') {
        // What it waits for, or what is wrong in one of its tasks, which is told of that one.
        if (state.is === 'watches') waits(workspace, state)
        else notDone.add(workspace.id)
      }
    } else if (state?.is === 'done') {
      // All of its work went in since, however its turn had ended.
      is = null
    } else {
      is =
        status === 'stopped'
          ? stopOf(byAgent.get(chat.id), stops.get(chat.id), at, state?.detail ?? null)
          : endedAs(turn, events, at, now, store.held(chat.id))
    }
    if (!is) continue
    // Also where it only got worse while they were there, like a pull request that is red since: they never put it away.
    if (isNew(is.at) || isNew(at)) found.push({ task, is, known: is.at })
    else if (status !== 'paused') before++
  }
  const troubled = placesOf(found.filter(({ is }) => is.tone !== 'yours').map(({ task }) => task))
  const trouble = togetherByRun(found).map(({ task: { chat, workspace, project }, is }) => ({
    ...{ tone: is.tone, name: said(store, chat.id, workspace.name, 80), project, what: is.what },
    ...{ detail: is.detail ? said(store, chat.id, is.detail, 200) : null, at: is.at, until: is.until ?? null },
    workspaceId: workspace.id,
  }))
  const without = (some: ReadonlySet<string>, others: ReadonlySet<string>) =>
    new Set([...some].filter((id) => !others.has(id)))
  const goesOn = without(working, troubled)
  return {
    ...{ trouble, before, known: found.map((one) => one.known), working: goesOn },
    watched: without(without(watched, troubled), goesOn),
    open: new Set([...troubled, ...working, ...watched, ...notDone]),
  }
}

/** Words of a task, as clients may show them: in one line, without what the task keeps as secrets. */
const said = (store: Store, chatId: string, text: string, most: number) => inLine(store.quoted(chatId, text), most)

/** So long nothing may move in a turn before its task counts as stopped by a problem. A test run of an hour is none. */
export const STILL_MS = 2 * 60 * 60_000

/** Why a task does not go on in the middle of its work, as every list says it. `null`: it works, or waits for what comes. */
const heldUp = ({ is, what, detail, at, until }: TaskState): Stands | null =>
  is === 'needs' || is === 'problem'
    ? { tone: 'stands', what: what ?? STATE_NAMES[is], detail, at, until: until ?? null }
    : null

/**
 * What is open in a task that finished and against which nothing else speaks, as every list says it: its pull request, which
 * somebody has to do something with, or what it was to look at again. `null`: nothing of its own is.
 */
function leftOpen({ is, what, detail, waitsFor, at }: TaskState): Stands | null {
  if (!what || !waitsFor) return null
  const isOfPull = waitsFor === 'pull' || waitsFor === 'checks' || waitsFor === 'github'
  if (is === 'problem' && waitsFor === 'time') return { tone: 'stands', what, detail, at }
  if (is === 'problem' && isOfPull) return { tone: 'look', what: `Finished, but ${lowerFirst(what)}`, at }
  if (is === 'needs' && isOfPull)
    return { tone: 'yours', what: `Finished, and leaves this to you: ${lowerFirst(what)}`, at }
  return null
}

/**
 * Why a task that works does not go on, `null` when it does, for the goals of Vecdo Bot. `asks`: what it asks while it only
 * waits, also where nobody asks them now, because they read this when they are back.
 */
export function standsNow(chat: Chat, asks: ReturnType<typeof openAsks>, still: number | null): Stands | null {
  const { status, waitingFor, updatedAt, rests } = chat
  if (status === 'waiting') {
    return { tone: 'stands', what: 'Waits for your answer', detail: waitingFor?.title ?? null, at: updatedAt }
  }
  if (asks) {
    const [first] = stillOpen(asks)
    return {
      tone: 'stands',
      what: 'Waits for something that only you can do',
      detail: first?.text ?? null,
      at: asks.at,
    }
  }
  if (still === null) return null
  const what = rests ? 'Waits for a command in the background, and nothing moves' : 'Works, but nothing moves in it'
  return { tone: 'stands', what, at: still }
}

/** What a turn is told as that stopped because the user paused its account, and not the task itself. */
export const WITH_ACCOUNT = 'Paused with its account'
/** What a turn is told as that goes on when its limit resets. */
export const WAITS_AT_LIMIT = 'Waits until its limit resets'
/** The same of one that goes on in a moment, because the user chose another account for it. */
export const GOES_ON_CHOSEN = 'Goes on with the account that was chosen for it'
/** So long after that moment it may still wait for others that go on before it. */
const CHOSEN_LATE_MS = 10 * 60_000

/**
 * How a turn ended that is not finished, from what the engine wrote then. `is`: what its task counts as (task-states.ts).
 * `isHeld`: the user paused it, or all, so it is not late that it does not go on.
 */
export function endedAs(
  { status, failure }: Turn,
  events: TurnEvent[],
  at: number,
  now: number,
  isHeld = false,
): (Stands & { is: TaskIs }) | null {
  const failed = { tone: 'failed', is: 'problem', at } as const
  const stands = { tone: 'stands', at } as const
  if (status === 'interrupted') return { ...failed, what: 'Cut off when Vecdo ended, and nobody went on with it' }
  if (status === 'paused') {
    const pause = events.findLast((event) => event.type === 'turn.paused')
    if (pause?.why)
      return { ...stands, is: 'needs', what: 'Paused by Vecdo, until you let it go on', detail: pause.why }
    const by = pause?.by === 'account' ? WITH_ACCOUNT : 'Paused by you, until you resume it'
    return { ...stands, is: 'paused', what: by }
  }
  if (status !== 'failed') return null
  const detail = failure?.message ?? null
  if (failure?.reason === 'checks') return { ...failed, what: 'Stopped, because its checks still fail', detail }
  if (failure?.reason !== 'limit') return { ...failed, what: 'Failed', detail }
  const waits = events.findLast((event) => event.type === 'turn.waits' || (event.type === 'notice' && event.stays))
  // The chat says why and what to press, also where it waited before.
  if (waits?.type !== 'turn.waits')
    return { ...stands, is: 'needs', what: 'Stopped at a limit, and does not go on by itself', detail }
  // Its limit has reset, and it goes on by itself when one of them has ended.
  if (waits.waitsFor === 'agents')
    return { ...stands, is: 'watches', what: 'Waits for a place among the agents of Vecdo Bot' }
  if (waits.waitsFor === 'signIn')
    return { ...stands, is: 'needs', what: 'Stopped at a limit, and its account is signed out now' }
  // It waits for no limit any more, only for a moment.
  if (waits.waitsFor === 'soon') {
    const until = waits.until === null ? null : waits.until + AFTER_RESET_MS
    if (!isHeld && until !== null && until + CHOSEN_LATE_MS < now)
      return { ...stands, is: 'needs', what: 'Should have gone on by now with the account that was chosen for it' }
    return { ...stands, is: 'watches', what: GOES_ON_CHOSEN, until }
  }
  const isOver = waits.until !== null && waits.until < now
  const until = isOver ? null : waits.until
  const is = isOver ? 'needs' : 'watches'
  if (waits.waitsFor === 'kept')
    return { ...stands, is, what: 'Waits, because its account has only left what you keep for yourself', until }
  const what = isOver ? 'Still waits at a limit that should have reset' : WAITS_AT_LIMIT
  return { ...stands, is, what, until }
}

/**
 * Whether the main chat of a task reads what the task leaves to the user, so that it passes it on: it manages the task, and
 * was told of its end (`passed`) or is when it ends its own turn (`looks`). One that never heard of it, like without a
 * login that has anything left, does not, nor one that failed, was stopped or was cut off in the turn in which it was
 * told, until it ends one well.
 */
export function passedOn(
  store: Store,
  botId: string | null,
  { turn, workspace: { leadChatId } }: Pick<Task, 'turn'> & { workspace: Pick<Workspace, 'leadChatId'> },
): Read {
  return !leadChatId || leadChatId === botId ? null : readBy(store, leadChatId)(turn.id)
}

type Read = 'looks' | 'passed' | null

/** The same for the turns of all tasks of one main chat, which is read once for them. */
export function readBy(store: Store, leadChatId: string): (turnId: string) => Read {
  const chat = store.findChat(leadChatId)
  const workspace = chat && store.findWorkspace(chat.workspaceId)
  if (!chat || !workspace) return () => null
  const isMain = managesOf(store, { chat, workspace }) === 'main'
  // Every end that a main chat is to hear of has its row. Without one it managed the task only later.
  const rows = store.listWakes({ chatId: chat.id }).filter(({ kind }) => kind === 'task.finished')
  return (turnId) => {
    const row = rows.find(({ about }) => about.turnId === turnId)
    if (!row || row.status === 'dropped') return null
    // Told in a turn that ended well it was passed on, whatever that chat does now and whoever manages its tasks since.
    const isTold = row.status === 'sent'
    if (isTold && row.turnId && store.findTurn(row.turnId)?.status === 'finished') return 'passed'
    if (!isMain) return null
    if (isOpen(chat)) return 'looks'
    return isTold && chat.status === 'finished' ? 'passed' : null
  }
}

/** Whether every check on GitHub passed for exactly what a turn left, see `KnownPull.covers`. */
export const hasPassed = (pull: KnownPull | undefined, turnId: string | undefined): boolean =>
  pull?.passed === true && pull.covers !== undefined && pull.covers === turnId

/**
 * The pull request with which the work of a turn was over after that turn: all of its task are, and this was the last. Who
 * merged or closed it saw what spoke against the work, so nothing of that is open any more.
 */
export function overWith(pulls: readonly KnownPull[], at: number): KnownPull | undefined {
  const [last] = pulls
  return last && pulls.every(isOver) && endOf(last) >= at ? last : undefined
}

/**
 * What the engine knows that speaks against a turn which ended well, each in a few words, whatever became of its work since
 * (`overWith`). `isOpen`: something is wrong. Else nobody only looked whether it is. `tested`: GitHub tested the same, so it
 * does not matter that a check here lacked a service.
 */
export function against(
  events: TurnEvent[],
  pulls: readonly KnownPull[],
  tested = false,
): { what: string; isOpen: boolean }[] {
  const checks = new Map(events.flatMap((event) => (event.type === 'check.finished' ? [[event.name, event]] : [])))
  const failed = [...checks.values()].filter(({ ok }) => !ok)
  // One that lacked a service says nothing of the code (check-services.ts), only that nobody tested it.
  const lacking = failed.flatMap(({ name, needs }) => (needs ? [{ name, needs }] : []))
  const reviews = new TurnReviews()
  for (const event of events) reviews.add(event)
  const review = reviews.outcome?.review ?? 'fixed'
  const red = pulls.find(({ state }) => state === 'red')
  const end = events.findLast((event) => event.type === 'turn.finished')
  const cut = end?.type === 'turn.finished' ? end.cut : undefined
  return [
    ...(red ? [{ what: `the checks of its pull request ${nameOf(red)} failed`, isOpen: true }] : []),
    ...(failed.length > lacking.length ? [{ what: 'its last checks did not pass', isOpen: true }] : []),
    ...(lacking.length > 0 && !tested ? [{ what: needsOf(lacking, 'its'), isOpen: false }] : []),
    // Nothing of it begins by itself, also once they took back that they had ended the work.
    ...(cut ? [{ what: CUT_OFF[cut], isOpen: true }] : []),
    ...(REVIEWED[review] && cut !== 'review' ? [{ what: REVIEWED[review], isOpen: review === 'open' }] : []),
  ]
}

/**
 * The same as what the user is told, with what its answer leaves to them (`asks`). `left`: what of its work did not go in,
 * where its pull request was closed after that: it may be in another one, or nowhere. `null` for nothing.
 */
export function notFine(
  events: TurnEvent[],
  at: number,
  pulls: readonly KnownPull[],
  {
    asks = null,
    tested = false,
    left = () => null,
  }: { asks?: ReturnType<typeof todoOfAsks>; tested?: boolean; left?: () => Left | null } = {},
): Stands | null {
  const over = overWith(pulls, at)
  const wrong = over?.state === 'merged' ? [] : against(events, pulls, tested)
  const work = over && wrong.length > 0 ? left() : null
  const isIn = work !== null && isAllIn(work)
  const why = isIn ? [] : wrong.map(({ what }) => what)
  const leaves = asks && `leaves ${asks.count === 1 ? 'something' : `${asks.count} things`} for you to decide`
  const detail = asks?.text ?? null
  if (why.length === 0) return leaves ? { tone: 'yours', what: `Finished, and ${leaves}`, detail, at } : null
  const became = over ? `. ${leftWords(over, work)}` : ''
  const what = `Finished, but ${[...why, ...(leaves ? [`it ${leaves}`] : [])].join(', and ')}${became}`
  const red = pulls.find(({ state }) => state === 'red')
  return { tone: red ? 'failed' : 'look', what, detail, at: red ? Math.max(at, red.since) : at }
}

const REVIEWED = {
  fixed: '',
  open: 'its review still finds problems',
  found: 'nobody looked again at what its review found',
  skipped: 'its review gave no answer',
}

/** What nobody finished where the user had ended the work and took that back. */
const CUT_OFF = {
  rests: 'the command for which it waited was stopped',
  checks: 'its checks were cut off',
  review: 'its review was cut off',
  fixes: 'what it still had to fix was cut off',
}

/**
 * A task that an agent stopped. What the user stopped themselves (no `by`) is as they want it. The row of the log of the
 * bot is `Stopped "name": why`, with its words after the name. `left`: what of its work did not go in.
 */
function stopOf(
  by: StoppedByAgent | undefined,
  row: BotAction | undefined,
  at: number,
  left: string | null,
): Stands | null {
  if (!by) return null
  const detail = by === 'bot' && row ? row.text.slice(row.text.indexOf('": ') + 3) : null
  const what = stoppedBy({ byTask: true, byBot: by === 'bot' })
  return { tone: 'stands', what: left ? `${what}. ${left}` : what, detail, at }
}

/**
 * The runs of an automation in one line, so that one of them never fills the list: the worst, and of these the newest, so
 * that a newer one which only waits never hides one that failed. What a run leaves to the user hides behind no other: only
 * runs that leave the same are one line.
 */
function togetherByRun(found: Found[]): Found[] {
  const runs = new Map<string, Found[]>()
  const keyOf = ({ task: { workspace, turn }, is }: Found) =>
    JSON.stringify([workspace.automationId, is.tone === 'yours', ...pointsOf(turn)])
  for (const one of found)
    if (one.task.workspace.automationId) runs.set(keyOf(one), [...(runs.get(keyOf(one)) ?? []), one])
  return found.flatMap((one) => {
    const all = runs.get(keyOf(one)) ?? [one]
    const [worst] = all.toSorted((a, b) => TONES.indexOf(a.is.tone) - TONES.indexOf(b.is.tone) || b.is.at - a.is.at)
    if (worst !== one) return []
    if (all.length === 1) return [one]
    const s = all.length === 2 ? 's' : ''
    const too = one.is.tone === 'yours' ? `leave${s} the same` : `went wrong or stand${s} still too`
    const what = `${one.is.what}. ${count(all.length - 1, 'other run')} of the same automation ${too}`
    return [{ ...one, is: { ...one.is, what } }]
  })
}

/** What a run that finished leaves to the user. */
const pointsOf = ({ status, result }: Turn) => (status === 'finished' ? asksIn(result).map(({ text }) => text) : [])

/** The automations that Vecdo turned off by itself in that time, and that are off now. */
function automationsOff(
  store: Store,
  turnedOff: Record<string, number>,
  { since, covers }: { since: number; covers: (projectId: string) => string | null },
): AwayTrouble[] {
  return store.listAutomations().flatMap(({ id, name, projectId, on, stopped }): AwayTrouble[] => {
    const at = turnedOff[id]
    const project = covers(projectId)
    if (on || !stopped || at === undefined || at < since || project === null) return []
    const what = 'Vecdo turned this automation off, so it does not run any more'
    return [
      {
        ...{ tone: 'failed', name: inLine(name, 80), project, what, detail: inLine(stopped, 200) },
        ...{ at, until: null, workspaceId: null },
      },
    ]
  })
}

/** What agents wanted to look at again and could not, which nobody hears of otherwise. */
function followUpsLost(store: Store, tasks: Told[], since: number): AwayTrouble[] {
  return store.listFollowUps().flatMap(({ chatId, title, status, reason, dueAt }): AwayTrouble[] => {
    const task = tasks.find(({ chat }) => chat.id === chatId)
    if (!task || status !== 'failed' || dueAt < since || task.workspace.archivedAt !== null) return []
    const detail = said(store, chatId, reason ? `${title}: ${reason}` : title, 200)
    return [
      {
        ...{ tone: 'failed', name: said(store, chatId, task.workspace.name, 80), project: task.project },
        ...{ what: 'Did not look at something again, as its agent had planned', detail, at: dueAt, until: null },
        workspaceId: task.workspace.id,
      },
    ]
  })
}

/** The keys that spent something in that time and have used nearly all of their budget of the month. */
function keysNearlyUsed(store: Store, from: number, to: number): AwayTrouble[] {
  const accounts = new Map(store.listAccounts().map((account) => [account.id, account]))
  return store.spentBetween(from, to).flatMap(({ accountId, at }): AwayTrouble[] => {
    const account = accounts.get(accountId)
    if (!account?.budget) return []
    const used = Math.floor((account.spent / account.budget) * 100)
    // Used up is also what leaves no room for one more step, see key-budget.ts.
    const isUsed = isUsedUp(account)
    if (!isUsed && used < NEARLY_USED) return []
    return [
      {
        ...{ tone: isUsed ? 'stands' : 'look', name: inLine(account.label, 80), project: null },
        what: isUsed ? 'Its budget for this month is used up' : `${used} % of its budget for this month is used`,
        ...{ detail: null, at, until: null, workspaceId: null },
      },
    ]
  })
}

/**
 * Why Vecdo Bot itself does not lead or answer now, the first that counts. What became of it after that time is over is
 * nothing of that time, and never hides what was so in it. `from`: when nobody knows since when.
 */
function botStands(store: Store, known: KnownNow, time: AwayTime): BotAway['bot'] {
  const { from, to } = time
  const { chatId, stopped, halted } = store.getBot()
  const isThen = (at: number) => to === null || at <= to
  if (!store.botIsOn()) return null
  const { all } = store.getPause()
  if (stopped && isThen(stopped.at))
    return { what: 'You stopped Vecdo Bot, with the tasks that it led', detail: null, at: stopped.at }
  if (all !== null && isThen(all)) return { what: 'You paused everything, until you resume it', detail: null, at: all }
  if (halted && isThen(halted.at)) {
    const what = 'Vecdo Bot answers nothing any more, because something may be wrong'
    return { what, detail: upperFirst(inLine(halted.why, 300)), at: halted.at }
  }
  const chat = chatId ? store.findChat(chatId) : undefined
  const last = chat?.lastTurn
  // By its last turn in that time, so that it is news once and not at every look.
  const then = chat && last && !isThen(last.createdAt) ? turnBefore(store, chat, to ?? 0) : last
  const at = then?.endedAt ?? from
  const problem = to === null ? known.problem : time.problem
  if (problem) {
    const what = `Vecdo Bot ${to === null ? 'has' : 'had'} no account to work on`
    return { what, detail: inLine(problem, 300), at }
  }
  // It works again.
  if (last?.status === 'finished') return null
  if (then?.status === 'failed') {
    return { what: 'The last turn of Vecdo Bot failed', detail: inLine(then.failure?.message ?? '', 200) || null, at }
  }
  return then?.status === 'interrupted' ? { what: 'The last turn of Vecdo Bot was cut off', detail: null, at } : null
}
