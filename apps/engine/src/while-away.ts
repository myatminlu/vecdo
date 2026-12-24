import {
  type AwayTrouble,
  answeredItself,
  type BotAway,
  type Chat,
  type Decision,
  type Turn,
  type TurnEvent,
  TurnReviews,
  todoOf,
  unaskedTasks,
  type Workspace,
} from '@vecdo/protocol'
import { allows } from './aside.ts'
import type { KnownPull, KnownPulls, Store } from './store.ts'
import { count, inLine, upperFirst } from './vecdo-bot-lines.ts'

// What the user is told when they come back after they handed over everything and were not asked, as the owner decided on
// 2026-12-24: the card "While you were away", and one summary a day (vecdo-bot.ts). All of it is counted from the
// database at the moment that somebody looks, never from what an agent said of its work, so a restart changes nothing.
//
// What would let them believe that something is fine when it is not, and what stands against it here:
// - An agent that ended its turn says "finished", whatever became of the work. When the engine knows better, by its
//   checks, a review or GitHub, the task is told among the trouble and not counted as finished.
// - What went wrong is told as long as it is so, also after another day or another hand-over, until they put it away
//   themselves, and even then its number stays. What somebody went on with since is not told any more.
// - What does nothing makes no news of its own: a task that waits, pauses or hangs, an automation that Vecdo turned off, a
//   time in which the computer slept, and Vecdo Bot itself when it stopped. Each is looked for.
// - What they are not told meanwhile, like money that was spent, is told here.
// - An old word of GitHub is told with its time, and a list that is cut says how much there is.

/** What only the engine that runs knows of it, besides the database. */
export interface KnownNow {
  pulls: KnownPulls
  /** Since when nothing moves in a turn that works, `null` while something does or not for `stuckMs` yet. */
  stands: (turnId: string) => number | null
  stuckMs: number
  /** Why Vecdo Bot itself has no login to work on, `null` while it has one. */
  problem: string | null
}

/** So much of the trouble is told one by one. The numbers beside it count all. */
const LISTED = 50
/** From here on a key that spent something is told, in percent of its budget for the month. */
const NEARLY_USED = 80
/** The worst first. */
const TONES: AwayTrouble['tone'][] = ['failed', 'stands', 'look']

/** How a task or a part of Vecdo stands, before it is said whose it is. */
type Stands = Pick<AwayTrouble, 'tone' | 'what' | 'at'> & { detail?: string | null; until?: number | null }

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
 * what is counted, like finished tasks, only since then, as for the summary of a day. What went wrong and is still so is
 * always told whole. `news`: whether there is anything to tell since then.
 */
export function whileAway(
  store: Store,
  known: KnownNow,
  now: number,
  since?: number,
): { away: BotAway; news: boolean } | null {
  const { time, turnedOff } = store.getAway()
  const { chatId: botId, everything } = store.getBot()
  if (!time || !botId) return null
  const open = time.to === null && store.handedEverything(now) !== null
  const from = Math.max(time.from, since ?? time.from)
  const to = Math.max(from, Math.min(now, time.to ?? everything?.until ?? now))
  const isIn = (at: number) => at >= from && at <= to

  const kept = time.to === null ? (everything?.kept ?? []) : time.kept
  const { tasks, covers, isCovered } = coveredBy(store, botId, kept, to)
  const pullOf = new Map(known.pulls.list.map((pull) => [pull.workspaceId, pull]))
  const told = troubleOf(store, known, tasks, { since: time.since, pullOf, now })
  const others = [
    ...automationsOff(store, turnedOff, { since: time.since, covers }),
    ...followUpsLost(store, tasks, time.since),
    ...keysNearlyUsed(store, from, to),
  ]
  const trouble = [...told.trouble, ...others].toSorted(
    (a, b) => TONES.indexOf(a.tone) - TONES.indexOf(b.tone) || b.at - a.at,
  )
  const of = (tone: AwayTrouble['tone']) => trouble.filter((one) => one.tone === tone).length

  // Each task once, whatever happened in it: what is wrong counts first, then what goes on.
  const done = tasks.filter(({ workspace, turn }) => {
    if (told.troubled.has(workspace.id) || told.working.has(workspace.id)) return false
    return turn.status === 'finished' && turn.endedAt !== null && turn.endedAt >= from
  })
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
  const late = questions.filter(({ byBot, chatId }) => !byBot && tasks.some(({ chat }) => chat.id === chatId))

  const aside = store.listAside(Number.MAX_SAFE_INTEGER)
  const spent = store.spentBetween(from, to).reduce((sum, { usd }) => sum + usd, 0)
  const bot = botStands(store, known, time.from)
  const away: BotAway = {
    ...{ from, to, open, bot },
    ...{
      trouble: trouble.slice(0, LISTED),
      troubles: { failed: of('failed'), stands: of('stands'), look: of('look') },
    },
    before: told.before,
    off: time.off.flatMap((one) => {
      const part = { from: Math.max(from, one.from), to: Math.min(to, one.to), why: one.why }
      return part.to > part.from ? [part] : []
    }),
    ...{ finished: finished.size, runs: runs.size, working: told.working.size },
    pulls: {
      ...{ green: numberOf('green'), red: numberOf('red'), running: numberOf('running'), none: numberOf('none') },
      ...{ merged: numberOf('merged'), closed: numberOf('closed') },
      at: looked.length > 0 ? Math.min(...looked) : null,
      silent: known.pulls.silent,
    },
    allowed: { all: allowed.length, kept: backedUp.length, undo: backedUp.filter(canUndo).length },
    answered: {
      bot: byBot.filter((decision) => !answeredItself(decision)).length,
      itself: byBot.filter(answeredItself).length,
      late: late.length,
    },
    ...{ aside: aside.length, spent },
  }
  // A time in which nothing ran is no news by itself, nor a run that found nothing, so that a quiet day stays quiet.
  const quiet = store.quietRuns()
  const news =
    finished.size + pulls.length + allowed.length + questions.length + told.working.size > 0 ||
    [...runs].some((id) => !quiet.has(id)) ||
    aside.some((decision) => (decision.aside?.at ?? 0) >= from) ||
    [...others, ...(bot ? [bot] : [])].some(({ at }) => at >= from) ||
    told.known.some((at) => at >= from) ||
    spent > 0
  return { away, news }
}

/** The tasks that were not asked about in that time, as `Store.withoutAsking` tells it, each chat with its last turn then. */
function coveredBy(store: Store, botId: string, kept: string[], to: number) {
  const workspaces = new Map(store.listWorkspaces().map((workspace) => [workspace.id, workspace]))
  const chats = store.listChats().filter(({ id }) => id !== botId)
  const places = new Map(chats.map(({ id, workspaceId }) => [id, workspaceId]))
  const projects = store.listProjects()
  const covered = unaskedTasks([...workspaces.values()], {
    ...{ botId, projects, placeOf: (chatId) => places.get(chatId), everything: { kept } },
  })
  const tasks = chats.flatMap((chat): Task[] => {
    const workspace = workspaces.get(chat.workspaceId)
    if (!workspace || !covered.has(workspace.id)) return []
    const last = chat.lastTurn
    const turn = last && last.createdAt <= to ? last : last && turnBefore(store, chat, to)
    return turn ? [{ workspace, chat, turn, isLast: turn.id === last?.id }] : []
  })
  const names = new Map(projects.map(({ id, name }) => [id, name]))
  return {
    tasks: tasks.map((task) => ({ ...task, project: names.get(task.workspace.projectId) ?? null })),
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
 * What is wrong in the tasks now, and since when each could be told (`known`), which of them work, and how many went wrong
 * before and are still so.
 */
function troubleOf(
  store: Store,
  known: KnownNow,
  tasks: Told[],
  { since, pullOf, now }: { since: number; pullOf: ReadonlyMap<string, KnownPull>; now: number },
) {
  // What was put away is done with, and what somebody went on with is not as it was.
  const open = tasks.filter(({ workspace, isLast }) => isLast && workspace.archivedAt === null)
  const ended = open.filter(({ turn: { status, endedAt } }) => status === 'paused' || (endedAt ?? 0) >= since)
  const ends = store.endsOf(ended.filter(({ turn }) => turn.status !== 'running').map(({ turn }) => turn.id))
  const asking = store.askingBot()
  const stopped = store.listBotLog(500, { kinds: ['stop'], from: since }).toReversed()
  const stops = new Map(stopped.map((row) => [row.chatId, row]))
  // One line says it for all that the stop of Vecdo Bot or "Pause all" paused (`botStands`).
  const { all } = store.getPause()
  const together = new Set(store.getBot().stopped?.chatIds ?? [])
  const isTogether = ({ chat, turn }: Task) =>
    together.has(chat.id) || (all !== null && (turn.endedAt ?? turn.createdAt) >= all)

  const found: Found[] = []
  const working = new Set<string>()
  let before = 0
  for (const task of open) {
    const { chat, turn, workspace } = task
    const { status } = chat
    if (status === 'running' || status === 'waiting') {
      const still = known.stands(turn.id)
      const is = asking.has(chat.id) ? null : standsNow(chat, still)
      if (!is) working.add(workspace.id)
      // One in which nothing moves was one that works until that lasted long enough.
      else found.push({ task, is, known: is.at === still ? still + known.stuckMs : is.at })
      continue
    }
    const events = ends.get(turn.id) ?? []
    const at = turn.endedAt ?? chat.updatedAt
    if (status === 'stopped') {
      // The user stopped it themselves, unless the log of the bot says that it did.
      const stop = stops.get(chat.id)
      if (stop && stop.at >= turn.createdAt) found.push({ task, is: { ...stoppedByBot(stop.text), at }, known: at })
      continue
    }
    if (status === 'paused' && isTogether(task)) continue
    const pull = pullOf.get(workspace.id)
    const is = status === 'finished' ? notFine(events, at, pull) : endedAs(turn, events, at, now)
    if (!is) continue
    if (is.at >= since) found.push({ task, is, known: is.at })
    else if (status !== 'paused') before++
  }
  const troubled = placesOf(found.map(({ task }) => task))
  const trouble = togetherByRun(found).map(({ task: { chat, workspace, project }, is }) => ({
    ...{ tone: is.tone, name: said(store, chat.id, workspace.name, 80), project, what: is.what },
    ...{ detail: is.detail ? said(store, chat.id, is.detail, 200) : null, at: is.at, until: is.until ?? null },
    workspaceId: workspace.id,
  }))
  return {
    ...{ trouble, troubled, before, known: found.map((one) => one.known) },
    working: new Set([...working].filter((id) => !troubled.has(id))),
  }
}

/** Words of a task, as clients may show them: in one line, without what the task keeps as secrets. */
const said = (store: Store, chatId: string, text: string, most: number) => inLine(store.quoted(chatId, text), most)

/** Why a task that works does not go on, `null` when it does. */
function standsNow(chat: Chat, still: number | null): Stands | null {
  const { status, waitingFor, updatedAt, rests } = chat
  const asks = todoOf(chat)
  if (status === 'waiting') {
    return { tone: 'stands', what: 'Waits for your answer', detail: waitingFor?.title ?? null, at: updatedAt }
  }
  if (asks) return { tone: 'stands', what: 'Waits for something that only you can do', detail: asks.text, at: asks.at }
  if (still === null) return null
  const what = rests ? 'Waits for a command in the background, and nothing moves' : 'Works, but nothing moves in it'
  return { tone: 'stands', what, at: still }
}

/** How a turn ended that is not finished, from what the engine wrote then. */
function endedAs({ status, failure }: Turn, events: TurnEvent[], at: number, now: number): Stands | null {
  if (status === 'interrupted') {
    return { tone: 'failed', what: 'Cut off when Vecdo ended, and nobody went on with it', at }
  }
  if (status === 'paused') {
    const pause = events.findLast((event) => event.type === 'turn.paused')
    if (pause?.why) return { tone: 'stands', what: 'Paused by Vecdo, until you let it go on', detail: pause.why, at }
    const by = pause?.by === 'account' ? 'Paused with its login' : 'Paused by you, until you resume it'
    return { tone: 'stands', what: by, at }
  }
  if (status !== 'failed') return null
  const detail = failure?.message ?? null
  if (failure?.reason === 'checks') {
    return { tone: 'failed', what: 'Stopped, because its checks still fail', detail, at }
  }
  if (failure?.reason !== 'limit') return { tone: 'failed', what: 'Failed', detail, at }
  const waits = events.findLast((event) => event.type === 'turn.waits')
  if (!waits) return { tone: 'stands', what: 'Stopped at a limit, and does not go on by itself', detail, at }
  const isOver = waits.until !== null && waits.until < now
  const what = isOver ? 'Still waits at a limit that should have reset' : 'Waits until its limit resets'
  return { tone: 'stands', what, at, until: isOver ? null : waits.until }
}

/** What the engine knows that speaks against a turn which ended well, `null` for nothing. */
function notFine(events: TurnEvent[], at: number, pull: KnownPull | undefined): Stands | null {
  const checks = new Map(events.flatMap((event) => (event.type === 'check.finished' ? [[event.name, event.ok]] : [])))
  const reviews = new TurnReviews()
  for (const event of events) reviews.add(event)
  const isRed = pull?.state === 'red'
  const why = [
    isRed ? `the checks of its pull request #${pull.number} failed` : '',
    [...checks.values()].includes(false) ? 'its last checks did not pass' : '',
    REVIEWED[reviews.outcome?.review ?? 'fixed'],
  ].filter(Boolean)
  if (why.length === 0) return null
  const what = `Finished, but ${why.join(', and ')}`
  return { tone: isRed ? 'failed' : 'look', what, at: isRed ? Math.max(at, pull.since) : at }
}

const REVIEWED = {
  fixed: '',
  open: 'its review still finds problems',
  found: 'nobody looked again at what its review found',
  skipped: 'its review gave no answer',
}

/** The row of the log is `Stopped "name": why`, with the words of the bot after the name. */
function stoppedByBot(row: string): Omit<Stands, 'at'> {
  const why = row.slice(row.indexOf('": ') + 3)
  return { tone: 'stands', what: 'Stopped by Vecdo Bot', detail: why }
}

/** The runs of an automation that went wrong in one line, the newest, so that one of them never fills the list. */
function togetherByRun(found: Found[]): Found[] {
  const runs = new Map<string, Found[]>()
  for (const one of found) {
    const { automationId } = one.task.workspace
    if (automationId) runs.set(automationId, [...(runs.get(automationId) ?? []), one])
  }
  return found.flatMap((one) => {
    const all = runs.get(one.task.workspace.automationId ?? '') ?? [one]
    const newest = all.reduce((a, b) => (b.is.at > a.is.at ? b : a))
    if (newest !== one) return []
    if (all.length === 1) return [one]
    const what = `${one.is.what}. ${count(all.length - 1, 'other run')} of the same automation went wrong or stand still too`
    return [{ ...one, is: { ...one.is, what } }]
  })
}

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
    if (used < NEARLY_USED) return []
    const isUsed = used >= 100
    return [
      {
        ...{ tone: isUsed ? 'stands' : 'look', name: inLine(account.label, 80), project: null },
        what: isUsed ? 'Its budget for this month is used up' : `${used} % of its budget for this month is used`,
        ...{ detail: null, at, until: null, workspaceId: null },
      },
    ]
  })
}

/** Why Vecdo Bot itself does not lead or answer now, the first that counts. `from`: when nobody knows since when. */
function botStands(store: Store, { problem }: KnownNow, from: number): BotAway['bot'] {
  const { chatId, stopped, halted } = store.getBot()
  if (!store.botIsOn()) return null
  const { all } = store.getPause()
  if (stopped) return { what: 'You stopped Vecdo Bot, with the tasks that it led', detail: null, at: stopped.at }
  if (all !== null) return { what: 'You paused everything, until you resume it', detail: null, at: all }
  if (halted) {
    const what = 'Vecdo Bot answers nothing any more, because something may be wrong'
    return { what, detail: upperFirst(inLine(halted.why, 300)), at: halted.at }
  }
  const last = chatId ? store.findChat(chatId)?.lastTurn : null
  // By its last turn, so that it is news once and not at every look.
  const at = last?.endedAt ?? from
  if (problem) return { what: 'Vecdo Bot has no login to work on', detail: inLine(problem, 300), at }
  if (last?.status === 'failed') {
    return { what: 'The last turn of Vecdo Bot failed', detail: inLine(last.failure?.message ?? '', 200) || null, at }
  }
  return last?.status === 'interrupted' ? { what: 'The last turn of Vecdo Bot was cut off', detail: null, at } : null
}
