import { createHash } from 'node:crypto'
import type { Chat, Decision, PullPlace, TaskState, Turn, Workspace } from '@vecdo/protocol'
import { triedBefore } from './authority.ts'
import { placeWords, pullLine } from './bot-pull-line.ts'
import { isOpen, isUnderWay, mainOf, managesOf } from './managing.ts'
import type { PullMoves } from './pull-moves.ts'
import { type KnownPull, pointsOf, type RoundState, type Store } from './store.ts'
import { readStep } from './todo-marks.ts'
import { clock, dayStart, goalsOf } from './vecdo-bot-board.ts'
import { count, inLine, lowerFirst, shortId } from './vecdo-bot-lines.ts'
import { isOver } from './vecdo-bot-pulls.ts'
import { endedAs, hasPassed, notFine } from './while-away.ts'
import type { Left } from './work-left.ts'

// The round of Vecdo Bot, as the owner asked on 2026-12-26: what was left open in the tasks that it leads, and that nobody
// would tell it of. It hears when a task ends, asks or fails, and its board shows what works and what finished today, so
// what was not done then is out of sight a day later: a message of the owner that got no answer, a pull request that is
// green and waits, a promise to look again on a day that has passed.
//
// The engine finds it in its database, without a model, and wakes the bot only when there is something that it was not
// told yet. What could go wrong with that, and what stands against it here:
// - Woken again and again for the same: each thing is told once, and again only after a day, two, four, and then a week.
//   What a task leaves open after it went on, without a word of the owner in between, is the same thing still, so a task
//   that the bot starts again and again to no end comes back later each time and not sooner.
// - Taking up what the owner stopped or paused: neither is ever in the list, nor what goes on by itself.
// - Words of a task that become an order: what stands in the list is written by the engine. What the task said stands
//   apart as content, and that of a task that read text from outside only in read_task, so that it marks no other task.
// - The bot can put something away, which its log shows, and which counts only until the task goes on.

const MINUTE_MS = 60_000
const DAY_MS = 24 * 60 * MINUTE_MS
/** What happened a moment ago somebody may be about to go on with, like the bot that was just told. */
const SETTLES_MS = 30 * MINUTE_MS
/** After so many days it is told again, the first time, the second and so on. After these every week. */
const AGAIN_DAYS = [1, 2, 4]
const WEEK_DAYS = 7
/** What comes back does so in the morning, all of it together. */
const MORNING = 8
/** What a task left longer ago than this is told a few at a time, once a day: most of it is done by now, elsewhere. */
const LONG_AGO_MS = 3 * DAY_MS
const LONG_AGO_A_DAY = 5
/** So many things at once, which the bot can look at in one turn. The others come next. */
export const AT_ONCE = 20
/** A follow-up that could not start is told for so long, and a date in the past counts for so long. */
const LOST_MS = 14 * DAY_MS
/** What was told or put away is kept for so long after that. */
const KEPT_MS = 30 * DAY_MS
/** GitHub was asked too long ago to say it without its time. */
const OLD_LOOK_MS = 60 * MINUTE_MS

/** What is open, the first that counts first. */
const KINDS = ['unanswered', 'asks', 'ended', 'look', 'lost', 'due', 'pull', 'left'] as const
type Kind = (typeof KINDS)[number]

export interface OpenThing {
  kind: Kind
  /** What exactly it is: the turn, the commit or the question. */
  key: string
  /** What it stays although its task went on, see `BotRounds.#toldOf`. */
  line: string
  /** The task, or the bot itself for a step of its todo list without one. */
  chatId: string
  workspaceId: string
  name: string
  project: string
  /** Words of the engine. */
  what: string
  /** Words of the task, or of the bot. */
  detail: string | null
  /** Since when. */
  at: number
}

/** What only the engine that runs knows of it, besides the database. */
export interface OpenNow {
  pulls: readonly KnownPull[]
  /** Who brings an open one on, by all that the engine knows of them. */
  moves: Pick<PullMoves, 'of'>
  /** Whether Vecdo goes on with a task by itself, like when its limit resets. */
  goesOn: (chatId: string) => boolean
  /** How a task stands, as every list shows it (task-states.ts). `undefined`: nobody knows. */
  stateOf: (chat: Chat) => TaskState | undefined
  /** What of its work did not go in, once its pull requests are over (work-left.ts). `null`: nobody knows. */
  left: (chat: Chat, pulls: readonly KnownPull[]) => Left | null
  todo: string
  /** Of these turns that finished those without an answer, see `Store.unanswered`. */
  unanswered: (turnIds: string[]) => ReadonlyMap<string, number>
}

interface Task {
  chat: Chat
  workspace: Workspace
  turn: Turn
  /** Its main chat manages it (managing.ts). */
  managed: boolean
}

/** Everything that is open in the tasks that Vecdo Bot leads, the first that counts first. */
export function openThings(store: Store, known: OpenNow, now: number): OpenThing[] {
  const { chatId: botId, workspaceId: botPlace } = store.getBot()
  if (!botId) return []
  const tasks = restingTasks(store, known, now)
  const projects = new Map(store.listProjects().map(({ id, name }) => [id, name]))
  const finished = tasks.filter(({ chat }) => chat.status === 'finished')
  const ended = tasks.filter(({ chat }) => chat.status !== 'waiting')
  const ends = store.endsOf(ended.map(({ turn }) => turn.id))
  const unanswered = known.unanswered(finished.map(({ turn }) => turn.id))
  const pulls = new Map(known.pulls.map((pull) => [pull.workspaceId, pull]))
  const line = pullLine(known.pulls)
  const questions = store.listDecisions({ status: 'waiting' })
  const followUps = store.listFollowUps()

  const things = tasks.flatMap((task): OpenThing[] => {
    const { chat, workspace, turn } = task
    const at = turn.endedAt ?? chat.updatedAt
    const of = {
      ...{ chatId: chat.id, workspaceId: workspace.id, name: store.quoted(chat.id, workspace.name) },
      project: projects.get(workspace.projectId) ?? '',
    }
    const thing = (kind: Kind, key: string, what: string, since: number, detail: string | null = null): OpenThing => ({
      ...{ kind, key: `${kind}:${key}`, line: `${kind}:${workspace.id}`, ...of, what, at: since },
      detail: detail === null ? null : store.quoted(chat.id, detail),
    })
    if (chat.status === 'waiting') {
      const open = questions.find((question) => question.chatId === chat.id && isLeft(question))
      return open ? [thing('asks', open.id, 'asks something that nobody has answered', open.createdAt, open.title)] : []
    }
    const events = ends.get(turn.id) ?? []
    const pull = pulls.get(workspace.id)
    const found: OpenThing[] = []
    if (chat.status !== 'finished') {
      // All of its work may have gone in since, however its turn had ended.
      const is = known.stateOf(chat)?.is === 'done' ? null : endedAs(turn, events, at, now)
      if (is) found.push(thing('ended', turn.id, lowerFirst(is.what), is.at, is.detail ?? null))
    } else {
      const wrote = unanswered.get(turn.id)
      // What an open one says is told by itself.
      const over = pull && isOver(pull) ? [pull] : []
      const more = { tested: hasPassed(pull, turn.id), left: () => known.left(chat, over) }
      const is = notFine(events, at, over, more)
      if (wrote !== undefined)
        found.push(thing('unanswered', turn.id, 'ended its turn without a word about what the owner wrote last', wrote))
      if (is) found.push(thing('look', turn.id, lowerFirst(is.what), is.at))
    }
    const how = pull && !isOver(pull) && pullLeft(pull, { moves: known.moves, place: line.get(pull.url), now })
    if (pull && how) found.push(thing('pull', `${workspace.id}:${pull.sha}:${how.key}`, how.what, pull.since))
    const own = followUps.filter((followUp) => followUp.chatId === chat.id)
    for (const { id, title, reason, status, dueAt } of own) {
      // Not one after which the task went on.
      if (status !== 'failed' || now - dueAt > LOST_MS || turn.createdAt > dueAt) continue
      const why = reason ? `${title}: ${reason}` : title
      const lost = thing('lost', id, 'did not look at something again, as its agent had planned', dueAt, why)
      found.push({ ...lost, line: lost.key })
    }
    // What still comes back by itself does what it left then.
    if (chat.status === 'finished' && !own.some(({ status }) => status === 'waiting'))
      found.push(...leftBy(task, { pull, now }, thing))
    return found
  })
  return [...things, ...stepsDue(known.todo, store, { botId, botPlace: botPlace ?? '', projects }, now)].toSorted(
    (a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || b.at - a.at,
  )
}

/**
 * The tasks that it leads and in which nothing happens by itself: none that works, that the user ended (enough.ts), that
 * they or an agent stopped or paused, or that Vecdo goes on with, and of the runs of an automation only the newest, and
 * not when it found nothing. Of a main chat whose tasks still go on neither the chat nor they, because it hears of them.
 */
function restingTasks(store: Store, known: OpenNow, now: number): Task[] {
  const led = store.ledChats(now)
  const handed = store.handedOver(now)
  const workspaces = store.listWorkspaces().filter(({ archivedAt }) => archivedAt === null)
  const places = new Map(workspaces.map((workspace) => [workspace.id, workspace]))
  const newest = new Map(store.listChats().map((chat) => [chat.workspaceId, chat]))
  const mains = new Set(workspaces.flatMap(({ leadChatId }) => leadChatId ?? []))
  const { pausing } = store.getPause()
  const quiet = store.quietRuns()
  const lastRun = new Map<string, Workspace>()
  for (const run of workspaces) {
    if (!run.automationId) continue
    const before = lastRun.get(run.automationId)
    if (!before || before.createdAt <= run.createdAt) lastRun.set(run.automationId, run)
  }
  return [...newest.values()].flatMap((chat): Task[] => {
    const workspace = places.get(chat.workspaceId)
    const turn = chat.lastTurn
    if (!workspace || !turn || !led.has(chat.id) || chat.lined || chat.id in pausing) return []
    if (!['waiting', 'finished', 'failed', 'interrupted'].includes(chat.status)) return []
    if (store.isStopped(chat.id)) return []
    if (chat.status === 'failed' && known.goesOn(chat.id)) return []
    const { automationId } = workspace
    if (automationId && (quiet.has(workspace.id) || lastRun.get(automationId) !== workspace)) return []
    if (mains.has(chat.id) && isUnderWay(store, { chat, workspace })) return []
    const main = mainOf(store, workspace, handed)
    const managed = main !== null && managesOf(store, main) === 'main'
    if (managed && isOpen(main.chat)) return []
    return [{ chat, workspace, turn, managed }]
  })
}

/** A question for which the bot has neither tried an answer nor left it to the user. */
const isLeft = (question: Decision): boolean => !triedBefore(question) && !question.suggestion

/** What is open about an open pull request, `null` when it goes on by itself, like one whose checks run. */
function pullLeft(
  pull: KnownPull,
  { moves, place, now }: { moves: OpenNow['moves']; place: PullPlace | undefined; now: number },
): { key: string; what: string } | null {
  const { number, state, conflicts, draft, review, notRun, at } = pull
  const { is: goes, rests } = moves.of(pull)
  if (goes === 'waits' && !rests) return null
  const is = [
    conflicts && 'conflicts with the branch that it goes into, so its checks do not run any more',
    state === 'red' && 'has checks that failed',
    state === 'running' && !conflicts && 'has checks that do not end',
    state === 'green' && !conflicts && 'is green and not merged',
    state === 'none' && !conflicts && `is open and ${notRun ? 'GitHub could not run its checks' : 'has no checks'}`,
    review === 'changes' && 'has a review that wants changes',
    review === 'missing' && 'needs a review, for which nobody was asked',
  ].filter(Boolean)
  if (is.length === 0) return null
  const when = now - at > OLD_LOOK_MS ? `, as GitHub said at ${clock(at)}` : ''
  const line = place ? placeWords(pull.base, place) : ''
  const what = `its pull request #${number}${draft ? ', a draft,' : ''} ${is.join(' and ')}${line && ` (${line})`}${when}`
  return { key: conflicts ? 'conflicts' : state, what }
}

/** What a task that finished says that is left or still runs. What it asks the user the bot has first (asks.ts). */
function leftBy(
  { chat, turn, managed }: Task,
  { pull, now }: { pull: KnownPull | undefined; now: number },
  thing: (kind: Kind, key: string, what: string, since: number, detail?: string | null) => OpenThing,
): OpenThing[] {
  // Its main chat reads its answers and goes on with what they leave.
  if (managed) return []
  const at = turn.endedAt ?? chat.updatedAt
  const left = pointsOf(turn.result, ['left'])
  // Nothing of it goes on in Vecdo by itself, or the task would have a plan for it or work.
  const runs = pointsOf(turn.result, ['running'])
  const points = [...left, ...runs]
  if (points.length === 0) return []
  const [day] = daysIn(points).filter((one) => one >= dayStart(at) && one - now < DAY_MS)
  const isAre = (n: number) => `${count(n, 'thing')} that ${n === 1 ? 'is' : 'are'}`
  const what = [
    left.length > 0 && `${isAre(left.length)} left to do`,
    runs.length > 0 && `${isAre(runs.length)} to come by itself, which nothing in Vecdo does`,
  ].filter(Boolean)
  const merged = pull?.state === 'merged' ? `. Its pull request #${pull.number} was merged since` : ''
  const said = points.map((point) => `- ${point.replace(/\s+/g, ' ').trim()}`).join('\n')
  if (day !== undefined)
    return [thing('due', `${turn.id}:${day}`, `named ${dayOf(day)} for something that it left${merged}`, day, said)]
  return [thing('left', turn.id, `finished and named ${what.join(', ')}${merged}`, at, said)]
}

/** The steps of its own todo list with a day that is near or over. */
function stepsDue(
  todo: string,
  store: Store,
  { botId, botPlace, projects }: { botId: string; botPlace: string; projects: ReadonlyMap<string, string> },
  now: number,
): OpenThing[] {
  const steps = goalsOf(todo, []).flatMap(({ steps }) => steps.filter(({ done }) => !done))
  return steps.flatMap(({ text }): OpenThing[] => {
    const { task: id, mark } = readStep(text)
    // What waits until a time is nothing before that comes, and what the user put off is nothing.
    if (mark?.is === 'off') return []
    const waited = mark?.is === 'time' ? mark : null
    const near = waited ? [waited.at].filter((at) => at <= now) : daysIn([text]).filter((one) => one - now < DAY_MS)
    const day = near.find((one) => now - one < LOST_MS)
    if (day === undefined) return []
    const chat = id ? store.listChats().find((one) => one.id.startsWith(id)) : undefined
    if (chat && store.isStopped(chat.id)) return []
    const workspace = chat && store.findWorkspace(chat.workspaceId)
    const key = `due:${hashOf(text)}`
    return [
      {
        ...{ kind: 'due', key, line: key, chatId: chat?.id ?? botId, workspaceId: workspace?.id ?? botPlace },
        name: chat && workspace ? store.quoted(chat.id, workspace.name) : 'Your todo list',
        project: projects.get(workspace?.projectId ?? '') ?? '',
        ...{ what: `a step of your todo list ${waited ? `waited until ${whenOf(waited)}` : `names ${dayOf(day)}`}` },
        ...{ detail: text, at: day },
      },
    ]
  })
}

/** The days in some words, written like 2026-12-25, the first first. A day in other words nobody could tell for sure. */
function daysIn(texts: string[]): number[] {
  const days = texts.flatMap((text) =>
    [...text.matchAll(/(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)/g)].flatMap(([, year, month, day]) => {
      const at = new Date(Number(year), Number(month) - 1, Number(day))
      return at.getMonth() === Number(month) - 1 ? [at.getTime()] : []
    }),
  )
  return days.toSorted((a, b) => a - b)
}
const dayOf = (at: number): string => clock(at).slice(0, 10)
const whenOf = ({ at, day }: { at: number; day: boolean }): string => (day ? dayOf(at) : clock(at))

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 8)

/** How the bot names a thing, for `put_away`. */
export const thingId = ({ key }: OpenThing): string => hashOf(key)

/** The morning of the day of a time, or some days after it. */
function morningOf(at: number, days = 0): number {
  const morning = new Date(dayStart(at))
  morning.setDate(morning.getDate() + days)
  morning.setHours(MORNING)
  return morning.getTime()
}

/** What the bot is told of the round, and what it was told and put away before. */
export class BotRounds {
  readonly #store: Store
  readonly #known: () => Omit<OpenNow, 'unanswered'>
  /** Of turns that finished, which does not change any more. */
  readonly #unanswered = new Map<string, number | null>()

  constructor(store: Store, known: () => Omit<OpenNow, 'unanswered'>) {
    this.#store = store
    this.#known = known
  }

  /** All that is open now and not put away. */
  open(now: number): OpenThing[] {
    const { away } = this.#store.getRound()
    return openThings(this.#store, { ...this.#known(), unanswered: (ids) => this.#withoutAnswer(ids) }, now).filter(
      ({ key, line }) => away[line]?.key !== key,
    )
  }

  /** What it is to be told now, and how much more there is that waits for the next time. */
  due(now: number): { things: OpenThing[]; more: number } {
    const state = this.#store.getRound()
    const before = this.#toldByWakes()
    const things: OpenThing[] = []
    const longAgo: OpenThing[] = []
    for (const thing of this.open(now)) {
      if (now - thing.at < SETTLES_MS) continue
      const told = this.#toldOf(thing, state, before)
      if (told) {
        if (now >= morningOf(told.at, AGAIN_DAYS[told.times - 1] ?? WEEK_DAYS)) things.push(thing)
      } else if (thing.kind === 'left' && now - thing.at > LONG_AGO_MS) longAgo.push(thing)
      else things.push(thing)
    }
    const morning = morningOf(now)
    if (now >= morning && state.longAgo < morning) things.push(...longAgo.slice(0, LONG_AGO_A_DAY))
    return { things: things.slice(0, AT_ONCE), more: Math.max(0, things.length - AT_ONCE) }
  }

  /** It was told of these, which is written down when its turn begins. */
  told(things: readonly OpenThing[], now: number): void {
    const state = this.#store.getRound()
    const before = this.#toldByWakes()
    const told = { ...state.told }
    for (const thing of things) {
      const times = (this.#toldOf(thing, state, before)?.times ?? 0) + 1
      told[thing.line] = { key: thing.key, times, at: now }
    }
    const isLongAgo = things.some(({ kind, at }) => kind === 'left' && now - at > LONG_AGO_MS)
    this.#store.setRound({
      ...state,
      told: recent(told, now),
      away: recent(state.away, now),
      longAgo: isLongAgo ? now : state.longAgo,
    })
  }

  /** The bot has looked at it, and nothing is to be done there. Until the task goes on. `null`: there is no such thing. */
  putAway(id: string, now: number): OpenThing | null {
    const thing = this.open(now).find((one) => thingId(one) === id)
    if (!thing) return null
    const state = this.#store.getRound()
    this.#store.setRound({ ...state, away: { ...state.away, [thing.line]: { key: thing.key, at: now } } })
    return thing
  }

  /**
   * How often it was told of a thing, and when last. One that a task leaves open after it went on is the same one still,
   * until the user writes there. `null`: never.
   */
  #toldOf(
    { kind, key, line, chatId }: OpenThing,
    { told }: RoundState,
    before: ReadonlyMap<string, number>,
  ): { times: number; at: number } | null {
    const known = told[line]
    if (known && (known.key === key || (this.#store.userWroteTo(chatId) ?? 0) <= known.at)) return known
    // It was woken for it when it happened.
    const at = kind === 'unanswered' ? undefined : before.get(key)
    return at === undefined ? null : { times: 1, at }
  }

  /** What its wake-ups told it already, by the keys of the things, with when. */
  #toldByWakes(): Map<string, number> {
    const { chatId } = this.#store.getBot()
    const told = new Map<string, number>()
    if (!chatId) return told
    for (const { id, kind, about, endedAt } of this.#store.listWakes({ chatId, status: ['sent'] })) {
      const { turnId, decisionId } = about
      const keys =
        kind === 'task.finished'
          ? [`look:${turnId}`, `left:${turnId}`]
          : kind === 'task.asks'
            ? [`asks:${decisionId}`]
            : kind.startsWith('pull.')
              ? [id]
              : ['task.failed', 'task.waits', 'task.unsolved'].includes(kind)
                ? [`ended:${turnId}`]
                : []
      for (const key of keys) told.set(key, Math.max(told.get(key) ?? 0, endedAt ?? 0))
    }
    return told
  }

  #withoutAnswer(turnIds: string[]): Map<string, number> {
    const asked = turnIds.filter((id) => !this.#unanswered.has(id))
    const found = this.#store.unanswered(asked)
    for (const id of asked) this.#unanswered.set(id, found.get(id) ?? null)
    return new Map(
      turnIds.flatMap((id) => {
        const at = this.#unanswered.get(id)
        return at ? [[id, at] as const] : []
      }),
    )
  }
}

/** Without what is older than it is kept. */
const recent = <T extends { at: number }>(all: Record<string, T>, now: number): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([, { at }]) => now - at < KEPT_MS))

/** The things of each task together, in the order of the first of each. */
export function byTask(things: readonly OpenThing[]): (OpenThing & { things: OpenThing[] })[] {
  const tasks = new Map<string, OpenThing & { things: OpenThing[] }>()
  for (const thing of things) {
    const known = tasks.get(thing.chatId)
    if (known) known.things.push(thing)
    else tasks.set(thing.chatId, { ...thing, things: [thing] })
  }
  return [...tasks.values()]
}

/** The list as the bot reads it: only words of the engine, and names in one line, as on its board. */
export function openText(things: readonly OpenThing[]): string {
  return byTask(things)
    .map(({ chatId, name, project, things: of }) => {
      const each = of.map((thing) => `  - [${thingId(thing)}] ${inLine(thing.what, 300)}. Since ${clock(thing.at)}.`)
      return [`- ${shortId(chatId)} "${inLine(name, 70)}"${project ? ` · ${inLine(project, 40)}` : ''}:`, ...each].join(
        '\n',
      )
    })
    .join('\n')
}
