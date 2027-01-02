import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  type BotBoard,
  type BotGoal,
  type BotTask,
  type Chat,
  ENDED_HERE,
  type GoalCounts,
  type GoalNow,
  goalCounts,
  goalStandsWords,
  isStepOver,
  lasted,
  MARKED_DONE,
  RESTS_HERE,
  type StepNow,
  stoppedBy,
  type TaskState,
  type TurnEvent,
  type VecdoBot,
  type Workspace,
} from '@vecdo/protocol'
import { openAsks, stillOpen } from './asks.ts'
import { plain, reportOf, wordsOf } from './goal-report.ts'
import { firstOf, isByAccount, isMoving, StandsLook } from './goal-stands.ts'
import { same } from './letters.ts'
import { isUnderWay, type Member, membersOf } from './managing.ts'
import type { KnownGoal, KnownGoals, KnownPull, KnownPulls, KnownStep, Store } from './store.ts'
import { readStep } from './todo-marks.ts'
import { readTodo, type WrittenGoal } from './vecdo-bot-board.ts'
import { count, lowerFirst, upperFirst } from './vecdo-bot-lines.ts'
import { isOver, nameOf } from './vecdo-bot-pulls.ts'
import { endedAs, hasPassed, notFine, overWith, type Stands, standsNow } from './while-away.ts'
import { type By, keptOf, type Rewritten, type WithPhones, withPhones } from './whose-goals.ts'
import { isAllIn, type Left, leftWords } from './work-left.ts'

// How the goals of the user go on that Vecdo Bot works at, as the owner asked on 2026-12-26: they say once what they want,
// go away, see at a glance where it is, and get what came out of it. The bot writes the steps (its todo list), and the
// engine says how each stands, from its database and from what GitHub told it. No model is asked for any of it.
//
// What could let the user believe that something is done when it is not, and what stands against it here:
// - The bot ticks a step, or its task says that it is done. Neither counts by itself: the task has to have ended, nothing
//   that the engine knows may speak against it, and without a check that passed it is "not tested" and never "done".
// - A check of before counts for what came after. It does not once a later turn was cut off or stopped, whose work nobody
//   checked. What GitHub said counts only for the last turn, also of a pull request that was merged, and only where the
//   folder of the task then had exactly that commit and nothing besides (`KnownPull.covers`).
// - A main chat says that it is done while a task that it split off failed, was stopped or was never tested. Each of them
//   counts like a step of its own, whatever the main chat checked itself.
// - One of these tasks failed, so all of it seems to stand still while another one works or waits for the user, or seems to
//   have done so since that one failed. What goes on, and when something last did, is looked for in each of them.
// - The bot takes a goal or a step off its list. Then what the engine cannot prove was not done, and the report says so.
// - The bot writes the list anew. A goal stays the same one by its name, its tasks and its steps, so that nothing is told
//   twice, and what was told is written down before it is said, so that a restart tells it no second time.
//
// What could be too much: a line for each step, a notification for each goal. The lines of a goal gather, and so do the
// notifications, of which there are two: all of it is done, and nothing goes on there any more, because it waits for the
// user or needs a look. Which of these it is, and what goes on in the others, goal-stands.ts says.

/** What only the engine that runs knows of it, besides the database. */
export interface GoalsKnown {
  pulls: KnownPulls
  /** When GitHub was last asked for the pull request of a task. */
  askedAt: (workspaceId: string) => number | null
  /** Since when nothing moves in a turn that works, `null` while something does. */
  stands: (turnId: string) => number | null
  /** How the task of a chat stands for all that shows it (task-states.ts). `undefined`: it was put away. */
  stateOf?: ((chat: Chat) => TaskState | undefined) | undefined
  /** The same by this one of its pull requests, where what shows it goes by another one. */
  stateBy?: ((chat: Chat, pull: KnownPull) => TaskState | undefined) | undefined
  /** What of the work of a task did not go in, once its pull requests are over (work-left.ts). `null`: nobody knows. */
  left?: ((chat: Chat, pulls: readonly KnownPull[]) => Left | null) | undefined
  waitsToCheck: (turnId: string) => boolean
  brakes: BotBoard['brakes']
  /** Why Vecdo Bot has no login to work on, and when one resets. `null`: it has one. */
  problem: { what: string; until: number | null } | null
  /** Why nothing goes on because the user wants it so, like after "Stop". */
  held: { what: string; at: number | null } | null
  /** The bot works now, or is about to. */
  busy: boolean
  /** Since when the computer is awake and the user lets the bot go on: nothing stands still because of these. */
  awakeSince: number
  /** After how long without a move a goal stands still, and after how long more that is told. */
  stuckMs: number
  tellStuckMs: number
}

const MINUTE = 60_000
/** Checks on GitHub that run for longer than this are why it takes long. */
const SLOW_MS = 5 * MINUTE
/** So long GitHub has to be asked about a task that ended, before its goal goes on without that. */
const ASKS_MS = 15 * MINUTE
/** Not two lines of one goal, nor two notifications of any, closer together than this. */
export const GATHERS_MS = 10 * MINUTE
/** GitHub is not asked about the same task again sooner, like when it gave no answer. */
const ASKS_AGAIN_MS = MINUTE
/** A goal that was taken off the list while something still ran in it is waited for this long. */
const LEAVES_MS = 24 * 60 * MINUTE
/** A goal that is over is known for this long, so that it is no new one when the bot writes it again. */
const KNOWN_MS = 14 * 24 * 60 * MINUTE
/** More goals and steps than anyone reads are not looked at. */
const MOST_GOALS = 40
const MOST_STEPS = 100
const MOST_LEFT = 20
const MOST_KNOWN = 200
/** How far back a check is looked for that passed. */
const TURNS_BACK = 30
const TITLE = 200
/** What was written down as farther ahead than this was so while the clock was wrong. */
const AHEAD_MS = 10 * 60_000
/** So many letters of a step name it, when it goes on after them. */
export const STEP_LETTERS = 12

const NOTHING = { done: 0, untested: 0, out: 0, stuck: 0, dropped: 0 }
const OPEN: StepNow = { is: 'open', what: 'Not started', at: null, until: null, pull: null }
/**
 * What a step shows of its task and of those below it: what goes on first, then what holds it up. Those that are over hold
 * nothing up. What is not shown there is still why the goal takes long.
 */
const SHOWS: readonly StepNow['is'][] = ['works', 'checks', 'waits', 'stuck', 'look', 'open']

/** By which a step is still known when the bot writes it in other words. */
const begins = (text: string) => same(text).slice(0, STEP_LETTERS)

/** How a task stands with all those below it. */
interface Stood {
  now: StepNow
  /** Each of them for itself, because one that failed says nothing of another that still works. */
  all: StepNow[]
  /** When something last went on in any of them. */
  movedAt: number
}

/** A goal with how it stands. */
interface Looked {
  goal: KnownGoal
  now: GoalNow
  /** Since when nothing goes on there, while nothing says that it goes on by itself or that the user knows of it. */
  still: number | null
  /** For each step how its tasks stand, one by one (`Stood.all`). */
  all: StepNow[][]
}

/** What `follow` found to say, and whose pull requests GitHub has to be asked about. */
export interface GoalNews {
  say: TurnEvent[]
  ask: string[]
}

/** What proves that the work of a task was tested, by its own checks or by GitHub. */
interface Tested {
  here: 'passed' | 'failed' | 'none'
  github: boolean
}

export class BotGoals {
  readonly #store: Store
  /** The list as it was last taken in, so that this is done once for each time that it changes. */
  #read: string | null = null
  /** What the checks of a chat came to, by its last turn, which does not change any more. */
  readonly #tested = new Map<string, { of: string; is: Tested['here'] }>()
  /** Which chats split off tasks, and those tasks, read once for each look, because every step asks for its own. */
  #leads: ReadonlySet<string | null> = new Set()
  readonly #members = new Map<string, Member[]>()
  /** Who has to do something next, for each look. */
  #how: StandsLook | null = null
  /** When GitHub was last to be asked for the task of a chat. */
  readonly #askedFor = new Map<string, number>()
  /** When something last went on in a goal, or held it up for a time or for the user. After a start `awakeSince` counts. */
  readonly #heldAt = new Map<string, number>()

  constructor(store: Store) {
    this.#store = store
  }

  /**
   * The engine starts. What was on the list before it knew goals was told in other ways: that is taken as it is, once and
   * without a word.
   */
  begin(todo: string, known: GoalsKnown, now: number): void {
    if (this.#store.getGoals() !== null) return
    this.#store.setGoals({ list: [], news: null, untold: NOTHING })
    this.wrote(todo, now)
    const list = this.#look(known, now).map(({ goal }) => ({ ...taken(goal, now), theirs: true }))
    this.#store.setGoals({ list, news: null, untold: NOTHING })
  }

  /**
   * The list was written, or is looked at for the first time. `by`: the user themselves edited it, so what they took out
   * is as they want it, or the bot did (`asked`: in a turn in which the user wrote).
   */
  wrote(todo: string, now: number, by: By = { asked: false }): void {
    if (this.#read === todo) return
    const known = this.#store.getGoals()
    if (!known) return
    this.#read = todo
    this.#store.setGoals({ ...known, list: this.#taken(known.list, readTodo(todo).slice(0, MOST_GOALS), now, by) })
  }

  /** The goals for clients: those of the list in its order, then those that were taken off it and are not told yet. */
  board(todo: string, tasks: BotTask[], known: GoalsKnown, now: number): BotGoal[] {
    this.wrote(todo, now)
    return this.#look(known, now)
      .filter(({ goal }) => goal.gone === null || goal.reportedAt === null)
      .toSorted((a, b) => Number(a.goal.gone !== null) - Number(b.goal.gone !== null))
      .map(({ goal, now: stands }) => ({
        title: plain(goal.title, TITLE),
        steps: goal.steps.map(({ text, ticked, chatId, now: step }) => ({
          text: this.#quoted(chatId, text),
          done: ticked,
          task: tasks.find((task) => task.chatId === chatId) ?? null,
          now: step,
        })),
        now: stands,
      }))
  }

  /** Whether a goal of the list is not over, also where the bot ticked all of it. */
  isOpen(known: GoalsKnown, now: number): boolean {
    return this.#look(known, now).some(
      ({ goal }) => goal.gone === null && goal.steps.some(({ now: step }) => !isStepOver(step.is)),
    )
  }

  /** The chats of the steps that are not over, whose pull requests GitHub is asked about like those of the bot's tasks. */
  chats(): string[] {
    this.#readTasks()
    const list = this.#store.getGoals()?.list ?? []
    const open = list.filter(({ gone, reportedAt }) => !gone || reportedAt === null)
    const steps = open.flatMap((goal) => goal.steps.filter(({ now: { is } }) => !isStepOver(is)))
    return [...new Set(steps.flatMap(({ chatId }) => (chatId ? this.#withTasks(chatId) : [])))]
  }

  /**
   * What is new in the goals: the lines for the chat of the bot, each written down as told before it is given. Not while
   * the bot works, because it is about to change its list then. `wroteAt`: when the user last wrote to the bot.
   */
  follow(todo: string, known: GoalsKnown, now: number, wroteAt: () => number | null): GoalNews {
    this.wrote(todo, now)
    const state = this.#store.getGoals()
    if (!state) return { say: [], ask: [] }
    const say: TurnEvent[] = []
    const untold = { ...state.untold }
    const list: KnownGoal[] = []
    const looked = this.#look(known, now)
    for (const one of looked) {
      const { goal } = one
      const told = goal.gone ? this.#leaves(one, looked, now) : this.#goesOn(one, known, now, wroteAt)
      if (told !== 'forget') list.push(goal)
      if (told === 'forget' || told === null) continue
      say.push(told)
      // Nobody has to be called for what they ended themselves a moment ago.
      if (told.did === 'done' && !isEndedByThem(goal.steps)) {
        untold.done++
        untold.untested += goalCounts(goal.steps).untested
        untold.out += goal.left.length
      }
      if (told.did === 'stuck' && told.needs) untold.needs = (untold.needs ?? 0) + 1
      else if (told.did === 'stuck') untold.stuck++
      if (told.did === 'dropped' && !goal.gone?.asked) untold.dropped++
    }
    const next: KnownGoals = { list: list.slice(-MOST_KNOWN), ...newsOf(state.news, untold, now) }
    if (JSON.stringify(next) !== JSON.stringify(state)) this.#store.setGoals(next)
    return { say, ask: this.#toAsk(looked, known, now) }
  }

  // ---- What the bot wrote ----

  /** The goals as the list has them now, each with what is known of it. */
  #taken(list: readonly KnownGoal[], written: readonly WrittenGoal[], now: number, by: By): KnownGoal[] {
    const chats = this.#store.listChats()
    const left = new Set(list)
    const chatOf = (id: string | null) =>
      id === null
        ? null
        : (chats.find((chat) => chat.id.startsWith(id))?.id ??
          // One that was deleted since is still the task of this step.
          list.flatMap(({ steps }) => steps).find(({ chatId }) => chatId?.startsWith(id))?.chatId ??
          null)
    const goals = written.map(({ title, steps }) => ({
      title: keptOf(title),
      steps: steps.slice(0, MOST_STEPS).map(({ unmarked, plain: words, ticked, task, mark }) => {
        const chatId = chatOf(task)
        return { text: chatId ? words : unmarked, ticked, chatId, mark }
      }),
    }))
    const found = new Map<number, KnownGoal>()
    const find = (is: (goal: KnownGoal, wanted: (typeof goals)[number]) => boolean) => {
      for (const [index, wanted] of goals.entries()) {
        if (found.has(index)) continue
        // One that is on the list goes before one that was taken off it.
        const [one] = [...left].filter((goal) => is(goal, wanted)).toSorted((a, b) => goneAt(b) - goneAt(a))
        if (!one) continue
        found.set(index, one)
        left.delete(one)
      }
    }
    find((goal, wanted) => same(goal.title) === same(wanted.title))
    // A task goes on to other goals once one is over, so only one that is on the list is known by its tasks.
    find(
      ({ gone, steps }, wanted) =>
        !gone && steps.some(({ chatId }) => chatId && wanted.steps.some((step) => step.chatId === chatId)),
    )
    find((goal, wanted) => {
      const words = new Set(goal.steps.map(({ text }) => same(text)))
      const both = wanted.steps.filter(({ text }) => words.has(same(text))).length
      return both > 0 && both * 2 >= Math.max(goal.steps.length, wanted.steps.length)
    })
    const gone = [...left].flatMap((goal): KnownGoal[] => {
      if (goal.gone) return now - goal.gone.at < KNOWN_MS ? [goal] : []
      // A goal without a step was never begun.
      if (goal.steps.length === 0) return []
      // What the user took out themselves is as they want it. Where its end was told that stays known, so that one which they
      // bring back is not told once more.
      if ('user' in by) return goal.reportedAt === null ? [] : [{ ...goal, gone: { at: now, asked: true } }]
      return [{ ...goal, gone: { at: now, asked: by.asked } }]
    })
    const rewritten = goals.map(({ title, steps }, index) => rewrittenAs(found.get(index), title, steps))
    return [...gone, ...withPhones(list, rewritten, by).map((goal) => withSteps(goal, now, by))]
  }

  /**
   * The open step of the list that some words name, with the id of its task or without, by an id that it keeps. `null`:
   * there is none. `several`: nobody can tell which one is meant.
   */
  stepOf(words: string): { id: string; text: string } | 'several' | null {
    const state = this.#store.getGoals()
    const { plain: name, task } = readStep(words)
    const wanted = same(name)
    const open = state?.list.flatMap(({ gone, steps }) => (gone ? [] : steps.filter(({ ticked }) => !ticked))) ?? []
    const exact = open.filter(({ text }) => same(text) === wanted)
    const isLong = exact.length === 0 && wanted.length >= STEP_LETTERS
    const found = isLong ? open.filter(({ text }) => same(text).startsWith(wanted)) : exact
    const ofTask = task === null ? [] : found.filter(({ chatId }) => chatId?.startsWith(task))
    const [step, ...others] = ofTask.length > 0 ? ofTask : found
    if (!state || !step) return null
    if (others.length > 0) return 'several'
    step.id ??= randomUUID().slice(0, 8)
    this.#store.setGoals(state)
    return { id: step.id, text: step.text }
  }

  /** What some steps waited for has come (bot-waits.ts), or did not come in a long time. */
  came(ids: readonly string[], what: string, now: number): void {
    const state = this.#store.getGoals()
    const steps =
      state?.list.flatMap((goal) => goal.steps).filter(({ id }) => id !== undefined && ids.includes(id)) ?? []
    if (!state || steps.length === 0) return
    for (const step of steps) step.came = { at: now, what: plain(what, TITLE) }
    this.#store.setGoals(state)
  }

  // ---- How it stands ----

  #look(known: GoalsKnown, now: number): Looked[] {
    this.#readTasks()
    const how = new StandsLook(this.#store, known, now, (chat, pull) => {
      const workspace = this.#store.findWorkspace(chat.workspaceId)
      return workspace && this.#stands(chat, workspace, false, pull, known, now).now.stands
    })
    this.#how = how
    const list = (this.#store.getGoals()?.list ?? []).map((goal) => byClock(goal, now))
    const pulls = new Map(known.pulls.list.map((pull) => [pull.workspaceId, pull]))
    /** The tasks of the steps that are still to be done. */
    const next = new Set(
      list.filter(({ gone }) => !gone).flatMap(({ steps }) => steps.flatMap((s) => (s.ticked ? [] : (s.chatId ?? [])))),
    )
    for (const id of this.#heldAt.keys()) if (!list.some((goal) => goal.id === id)) this.#heldAt.delete(id)
    return list.map((one) => {
      const looked = one.steps.map((step) => {
        // What is over and was told does not change any more, once it is off the list.
        const isTold = one.gone !== null && one.reportedAt !== null
        // A task that works on another step now has not begun this one again.
        const isBefore = step.ticked && isStepOver(step.now.is) && step.chatId && next.has(step.chatId)
        return isTold || isBefore ? asBefore(step) : this.#step(step, one.gone !== null, pulls, known, now)
      })
      const steps = looked.map(({ step }, index) =>
        how.withStands(step, looked[index]?.all ?? [], one.steps[index]?.now.stands, one.gone !== null),
      )
      const times = [...looked.map(({ movedAt: at }) => at), ...steps.map((step) => how.cameAt(step))]
      // Each counts once, when it is seen first, so that a clock that was wrong calls nobody twice for the same.
      const fresh = times.filter((at) => !one.seen?.includes(at)).map((at) => Math.min(at, now))
      const goal = { ...one, steps, seen: times, wentOn: Math.max(one.wentOn ?? 0, ...fresh) }
      const all = looked.map((step) => step.all)
      return { all, ...this.#standsNow(goal, all, known, now) }
    })
  }

  /** The line of a goal, and whether nothing goes on in it any more. */
  #standsNow(goal: KnownGoal, tasks: StepNow[][], known: GoalsKnown, now: number): Omit<Looked, 'all'> {
    const states = tasks.flat()
    const stillSince = this.#stillSince(goal, states, known, now)
    const { why, stuck, ...all } = goalNow(goal, states, known, now, stillSince)
    const isOver = goal.steps.every((step) => isStepOver(step.now.is))
    const how = this.#how
    if (isOver || !how) return { goal, now: { ...all, why, stands: null, stuck: null }, still: null }
    const isStill = stuck !== null && how.isStill(goal.steps)
    const steps = isStill ? how.whenStill(goal.steps) : goal.steps
    const { full } = movesOf(goal, states, known)
    const stands = how.ofGoal(steps, tasks, ({ chatId, text }) => this.#quoted(chatId, text), isStill, full)
    const isLook = isStill && stands.is === 'look'
    return {
      goal: { ...goal, steps },
      now: { ...all, why, stands, stuck: isLook ? { at: stillSince, what: stands.what } : null },
      still: isStill ? stillSince : null,
    }
  }

  /** Since when a goal could stand still: nothing went on in it since, and nothing that is known held it up. */
  #stillSince(goal: KnownGoal, states: readonly StepNow[], known: GoalsKnown, now: number): number {
    if (movesOf(goal, states, known).isHeld || this.#how?.isHeld(goal.steps)) this.#heldAt.set(goal.id, now)
    const heldAt = this.#heldAt.get(goal.id) ?? 0
    return Math.max(movedAt(goal), asOf(heldAt, now), asOf(known.awakeSince, now))
  }

  #step(
    step: KnownStep,
    isGone: boolean,
    pulls: ReadonlyMap<string, KnownPull>,
    known: GoalsKnown,
    now: number,
  ): Omit<Stood, 'now'> & { step: KnownStep } {
    const { chatId, ticked } = step
    const words = { at: step.moved, until: null, pull: null }
    if (!chatId) {
      const is: StepNow = ticked ? { is: 'untested', what: 'Not tested', ...words } : { ...OPEN, at: step.moved }
      return asBefore({ ...step, now: is, turnId: null })
    }
    const chat = this.#store.findChat(chatId)
    const workspace = chat && this.#store.findWorkspace(chat.workspaceId)
    if (!chat || !workspace) {
      if (ticked && isStepOver(step.now.is)) return asBefore(step)
      const is: StepNow = ticked
        ? { is: 'untested', what: 'Not tested, and its task was deleted', ...words }
        : { is: 'stuck', what: 'Its task was deleted', ...words }
      return asBefore({ ...step, now: is })
    }
    const turnId = this.#turnsOf(chat)
    const isSameWork = step.turnId !== null && isWithin(turnId, step.turnId)
    const pull = pulls.get(workspace.id)
    // A goal that is off the list has no ticks of its own any more: what is proven counts, and the last tick.
    const proven = isGone && !ticked ? this.#stands(chat, workspace, true, pull, known, now) : null
    const stood = proven?.now.is === 'done' ? proven : this.#stands(chat, workspace, ticked, pull, known, now)
    const { now: is, all, movedAt: at } = stood
    if (!isStepOver(is.is)) {
      // Work that began again after its report is told again when it is done.
      const told = step.told && (ticked || step.turnId === null || isSameWork)
      return { step: { ...step, now: is, told }, all, movedAt: at }
    }
    // What proved it is not there any more, like the word of GitHub, which is kept for two weeks, and nothing went on since.
    const wasDone = step.now.is === 'done' && isSameWork && is.is === 'untested'
    const ended = is.ended ? { ended: is.ended, what: is.what, at: is.at } : {}
    const over = wasDone ? { ...step.now, pull: is.pull ?? step.now.pull, ...ended } : is
    return { step: { ...step, now: over, turnId }, all, movedAt: at }
  }

  /**
   * How a task stands with those that it split off. `ticked`: the bot says that it is done, which is needed and never
   * enough. `above`: the main chats that it is looked at for.
   */
  #stands(
    chat: Chat,
    workspace: Workspace,
    ticked: boolean,
    pull: KnownPull | undefined,
    known: GoalsKnown,
    now: number,
    above: readonly string[] = [],
  ): Stood {
    const parts = this.#partsOf(chat, known, now, [...above, chat.id])
    const its = this.#own(chat, workspace, ticked, pull, parts, known, now)
    // What is not done where they let it rest waits for them. The tasks below it go on, unless they meant these too.
    const rests = chat.enough?.now && its.is !== 'works' && !isStepOver(its.is) ? chat.enough : null
    const became: StepNow = rests ? { ...its, is: 'waits', what: RESTS_HERE, at: rests.at, until: null } : its
    const below = parts.map((part) => ofTask(part.now))
    const all = parts.flatMap((part) => part.all)
    const own = this.#how?.ofTask(chat, became, pull, all, above.length > 0) ?? became
    const each = [own, ...below]
    const [shown = own] = SHOWS.flatMap((is) => each.find((one) => one.is === is) ?? [])
    const { lastTurn: turn } = chat
    const times = [turn?.endedAt ?? turn?.createdAt, own.at, pull?.since, ...parts.map((part) => part.movedAt)]
    return {
      now: { ...shown, pull: shown.pull ?? own.pull, stands: firstOf(each) },
      all: [own, ...all.map(ofTask)],
      movedAt: Math.max(...times.map((time) => time ?? 0)),
    }
  }

  /** How a task itself stands. `parts`: those that it split off, without which it is not over. */
  #own(
    chat: Chat,
    workspace: Workspace,
    ticked: boolean,
    pull: KnownPull | undefined,
    parts: readonly Stood[],
    known: GoalsKnown,
    now: number,
  ): StepNow {
    const { status, lastTurn: turn } = chat
    const at = turn?.endedAt ?? chat.updatedAt
    const step = (is: StepNow['is'], what: string, since = at, until: number | null = null): StepNow => ({
      ...{ is, what, at: since, until },
      pull: pull ? { number: pull.number, url: pull.url, state: pull.state } : null,
    })
    const as = (is: StepNow['is'], { what, at: since, until }: Stands) => step(is, what, since, until ?? null)
    if (!turn || status === 'new') return { ...step('open', OPEN.what), at: null }
    // It goes on by itself, one after the other with those that a restart or a limit held too (start-line.ts).
    if (chat.lined) return step('works', 'Waits for its turn to go on', chat.updatedAt)
    if (status === 'running' || status === 'waiting') {
      if (status === 'waiting' && this.#store.askingBot().has(chat.id))
        return step('works', 'Vecdo Bot looks at its question', chat.updatedAt)
      if (known.waitsToCheck(turn.id)) {
        const events = this.#store.endsOf([turn.id]).get(turn.id) ?? []
        const waits = events.findLast((event) => event.type === 'check.waiting')
        const what =
          waits?.waitsFor === 'computer'
            ? 'Its checks wait, because this computer is very busy'
            : 'Its checks wait for those of other tasks'
        return step('checks', what, turn.createdAt)
      }
      const asks = openAsks(this.#store, chat)
      const still = standsNow(chat, asks, known.stands(turn.id))
      if (still) return as(status === 'waiting' || stillOpen(asks).length > 0 ? 'waits' : 'stuck', still)
      const what = chat.rests ? 'Waits for a command in the background' : 'Works on it'
      return step('works', what, turn.createdAt)
    }
    const events = this.#store.endsOf([turn.id]).get(turn.id) ?? []
    const pulls = pull ? [pull] : []
    const left = () => known.left?.(chat, pulls) ?? null
    // The user ended the work there: it is over as it is, whatever the bot ticked, how its turn ended or what came of it.
    const enough = this.#store.isAtRest(chat.id) ? this.#store.enoughOf(chat.id) : null
    if (enough) {
      const tested = this.#testedOf(chat, pull)
      const isFine = status === 'finished' && !notFine(events, at, pulls, { tested: tested.github, left })
      const isTested = isFine && tested.here !== 'failed' && (tested.here === 'passed' || tested.github)
      const what = enough.pressed ? MARKED_DONE : ENDED_HERE
      return { ...step(isTested ? 'done' : 'untested', what, enough.at), ended: true }
    }
    if (status === 'stopped') {
      const by = this.#store.stoppedByAgent([chat]).get(chat.id)
      return by
        ? step('stuck', stoppedBy({ byTask: true, byBot: by === 'bot' }))
        : step('waits', 'You stopped it, until you go on with it')
    }
    if (status !== 'finished') {
      // What the user holds is never late.
      const isHeld = this.#store.held(chat.id)
      const ended = endedAs(turn, events, at, isHeld ? 0 : now, isHeld)
      if (!ended) return step('stuck', 'It ended before it was done')
      // Paused by the user or with its login, and not by Vecdo, which says why.
      const theirs = status === 'paused' && !ended.detail
      return as(theirs || ended.until ? 'waits' : 'stuck', ended)
    }
    if (this.#store.wasUndone(chat.id)) return step('look', 'What it changed was undone')
    if (this.#leads.has(chat.id) && isUnderWay(this.#store, { chat, workspace })) {
      // One that only waits for the user, or in which nothing moves, is no work, and shows so itself. Nor does news that it
      // may not hear for long hide that its own pull request was closed.
      const isWoken = () => this.#store.listWakes({ chatId: chat.id, status: ['waiting'] }).length > 0
      if (parts.some(({ all }) => all.some(isMoving)) || (pull?.state !== 'closed' && isWoken())) {
        return step('works', 'Its tasks go on', turn.createdAt)
      }
    }
    const work = pull?.state === 'closed' ? left() : null
    // It may have gone in with another one, which only git proves.
    if (pull?.state === 'closed' && !(work && isAllIn(work))) {
      return step('look', `Its pull request #${pull.number} was closed and not merged`, pull.since)
    }
    const tested = this.#testedOf(chat, pull)
    const against = notFine(events, at, pulls, { tested: tested.github, left })
    if (against) return as('look', against)
    // Who let it in after that saw that they did not pass.
    const isLetIn = overWith(pulls, at) !== undefined
    if (tested.here === 'failed' && !isLetIn) return step('look', 'Its last checks did not pass')
    if (pull?.conflicts && !isOver(pull)) return step('look', `${nameOf(pull)} has conflicts`, pull.since)
    // One that was put away is not asked about any more, so what GitHub said last does not hold it up for long.
    const isAsked = workspace.archivedAt === null || (pull && now - pull.at < ASKS_MS)
    if (pull?.state === 'running' && isAsked)
      return step('checks', `GitHub still checks its pull request #${pull.number}`, pull.since)
    if (!ticked) return step('open', 'Its task ended, and Vecdo Bot looks at it')
    if (this.#isAsking(chat, workspace, pull, known, now)) return step('checks', 'Vecdo asks GitHub about it')
    // It is over since the last of all of them is.
    const since = Math.max(at, ...parts.map((part) => part.now.at ?? 0))
    const untested = parts.filter((part) => part.now.is === 'untested').length
    if (untested > 0) return step('untested', `What ${untested} of its tasks did is not tested`, since)
    if (tested.here === 'passed' || tested.github) {
      const where = tested.github ? (tested.here === 'passed' ? 'here and on GitHub' : 'on GitHub') : ''
      return step('done', `Checks passed${where && ` ${where}`}`, since)
    }
    // A main chat that has a pull request of its own did something itself, which nothing tested.
    if (parts.length > 0 && !pull) return step('done', 'The checks of its tasks passed', since)
    if (pull && work) return step('untested', `Not tested: ${leftWords(pull, { ...work, asked: false })}`, since)
    return step(
      'untested',
      tested.here === 'failed' ? 'It went in, although its checks did not pass' : 'Not tested',
      since,
    )
  }

  #readTasks(): void {
    const own = this.#store.listWorkspaces().filter(({ archivedAt }) => archivedAt === null)
    this.#leads = new Set(own.map(({ leadChatId }) => leadChatId))
    this.#members.clear()
  }

  /** The tasks that a chat split off, as they were when this look began. */
  #tasksOf(chatId: string): Member[] {
    if (!this.#leads.has(chatId)) return []
    const known = this.#members.get(chatId) ?? membersOf(this.#store, chatId)
    this.#members.set(chatId, known)
    return known
  }

  /** How the tasks stand that a main chat split off, each by the same rule as a step that the bot ticked. */
  #partsOf(main: Chat, known: GoalsKnown, now: number, above: readonly string[]): Stood[] {
    return this.#tasksOf(main.id).flatMap(({ chat, workspace }) => {
      if (above.includes(chat.id)) return []
      const pull = known.pulls.list.find(({ workspaceId }) => workspaceId === workspace.id)
      return [this.#stands(chat, workspace, true, pull, known, now, above)]
    })
  }

  /** A chat with all the tasks below it, however deep they go. */
  #withTasks(chatId: string, above: readonly string[] = []): string[] {
    if (above.includes(chatId)) return []
    const below = this.#tasksOf(chatId).flatMap(({ chat }) => this.#withTasks(chat.id, [...above, chatId]))
    return [chatId, ...below]
  }

  /** The last turns of a chat and of the tasks below it, by which it is known whether something went on there since. */
  #turnsOf({ id, lastTurn }: Chat): string | null {
    const [, ...below] = this.#withTasks(id)
    const turns = below.flatMap((chatId) => this.#store.findChat(chatId)?.lastTurn?.id ?? [])
    return lastTurn ? [lastTurn.id, ...turns].join(' ') : null
  }

  /** Whether the work of a task that ended was tested: by the checks that Vecdo ran, or by those on GitHub. */
  #testedOf(chat: Chat, pull: KnownPull | undefined): Tested {
    // Also those of one that was merged say nothing of what the task did after that, nor of what it did not push.
    return { here: this.#checksOf(chat), github: hasPassed(pull, chat.lastTurn?.id) }
  }

  #checksOf(chat: Chat): Tested['here'] {
    const last = chat.lastTurn?.id ?? ''
    const known = this.#tested.get(chat.id)
    if (known?.of === last) return known.is
    const is = this.#findChecks(chat)
    this.#tested.set(chat.id, { of: last, is })
    return is
  }

  /** The last checks that ran in a chat: those of the turn that changed something last. */
  #findChecks({ id, workspaceId }: Chat): Tested['here'] {
    const turns = this.#store
      .listTurns(workspaceId)
      .filter(({ chatId }) => chatId === id)
      .slice(-TURNS_BACK)
    const ends = this.#store.endsOf(turns.map((turn) => turn.id))
    for (const turn of turns.toReversed()) {
      // One that was cut off or stopped may have changed what no check has seen.
      if (turn.status !== 'finished') return 'none'
      const checks = new Map(
        (ends.get(turn.id) ?? []).flatMap((event) => (event.type === 'check.finished' ? [[event.name, event]] : [])),
      )
      const failed = [...checks.values()].filter(({ ok }) => !ok)
      if (failed.some(({ needs }) => !needs)) return 'failed'
      // One that lacked a service of the project says nothing of the code, and what it was for nobody tested.
      if (checks.size > 0) return failed.length > 0 ? 'none' : 'passed'
    }
    return 'none'
  }

  /** Whether GitHub has not been asked yet how the pull request of a task is that has just ended. */
  #isAsking(
    { lastTurn, updatedAt }: Chat,
    { id, archivedAt, copy }: Workspace,
    pull: KnownPull | undefined,
    { askedAt }: GoalsKnown,
    now: number,
  ): boolean {
    const at = lastTurn?.endedAt ?? updatedAt
    if (archivedAt !== null || copy || now - at >= ASKS_MS) return false
    return Math.max(askedAt(id) ?? 0, pull?.at ?? 0) < at
  }

  /** The chats whose steps wait for a word of GitHub, those of the tasks of a main chat too. */
  #toAsk(looked: readonly Looked[], known: GoalsKnown, now: number): string[] {
    const chats = looked
      .filter(({ goal }) => !goal.gone || goal.reportedAt === null)
      .flatMap(({ goal, all }) => goal.steps.filter((_, index) => all[index]?.some(({ is }) => is === 'checks')))
      .flatMap(({ chatId }) => (chatId ? this.#withTasks(chatId) : []))
    const ask = [...new Set(chats)].filter((id) => {
      const chat = this.#store.findChat(id)
      const workspace = chat?.status === 'finished' ? this.#store.findWorkspace(chat.workspaceId) : undefined
      const pull = known.pulls.list.find(({ workspaceId }) => workspaceId === workspace?.id)
      if (!chat || !workspace || !this.#isAsking(chat, workspace, pull, known, now)) return false
      // What it says is followed again at once, so without this a GitHub that gives no answer would be asked all the time.
      return now - (this.#askedFor.get(id) ?? 0) >= ASKS_AGAIN_MS
    })
    for (const id of ask) this.#askedFor.set(id, now)
    return ask
  }

  // ---- What is told ----

  /** What there is to say of a goal of the list. It changes the goal to one of which that was said. */
  #goesOn(
    { goal, now: { stands }, still }: Looked,
    known: GoalsKnown,
    now: number,
    wroteAt: () => number | null,
  ): GoalEvent | null {
    const { steps } = goal
    const fresh = steps.filter(({ told, now: { is } }) => !told && isStepOver(is))
    if (steps.length > 0 && steps.every(({ now: { is } }) => isStepOver(is))) {
      if (goal.reportedAt !== null && fresh.length === 0) return null
      return this.#ends(goal, 'done', now)
    }
    if (fresh.length > 0 && (goal.saidAt === null || now - goal.saidAt >= GATHERS_MS)) {
      for (const step of fresh) step.told = true
      goal.saidAt = now
      const words = fresh.map(({ chatId, text, now: { is, ended } }) => {
        return { text: this.#quoted(chatId, text), is: ended && is === 'untested' ? ('ended' as const) : is }
      })
      return this.#event(goal, 'step', stepWords(words, goalCounts(steps)))
    }
    if (still === null || !stands || now - still < known.tellStuckMs) return null
    if (!isUntold(goal, known.tellStuckMs, now, wroteAt)) return null
    Object.assign(goal, { stuckAt: now, stuckOn: movedAt(goal), wrote: wroteAt() })
    const { line } = goalStandsWords(stands, () => null)
    const event = this.#event(goal, 'stuck', `Nothing has gone on here for ${lasted(now - still)}. ${line}.`)
    return stands.is === 'needs' ? { ...event, needs: true } : event
  }

  /** What there is to say of a goal that the bot took off its list. `forget`: nothing, and it is not one any more. */
  #leaves({ goal, all }: Looked, looked: readonly Looked[], now: number): GoalEvent | 'forget' | null {
    const { gone, steps } = goal
    if (goal.reportedAt !== null) return null
    if (steps.every(({ now: { is } }) => isStepOver(is))) return this.#ends(goal, 'done', now)
    // Its open steps stand below another goal now.
    const others = looked.filter((one) => !one.goal.gone).flatMap((one) => one.goal.steps)
    const isElsewhere = ({ text, chatId }: KnownStep) =>
      others.some((other) => (chatId ? other.chatId === chatId : same(other.text) === same(text)))
    if (steps.every((step) => isStepOver(step.now.is) || isElsewhere(step))) return 'forget'
    const isWaitedFor = all.flat().some((one) => isMoving(one) || one.until !== null)
    if (isWaitedFor && now - (gone?.at ?? now) < LEAVES_MS) return null
    // Written and taken off again at once, like when the bot orders its list: nobody saw it.
    if (gone && gone.at - goal.since < MINUTE) return 'forget'
    return this.#ends(goal, 'dropped', now)
  }

  #ends(goal: KnownGoal, did: 'done' | 'dropped', now: number): GoalEvent {
    for (const step of goal.steps) step.told = true
    Object.assign(goal, { saidAt: now, reportedAt: now })
    const counts = goalCounts(goal.steps)
    const report = reportOf(this.#store, goal, now)
    return {
      ...this.#event(goal, did, did === 'done' ? doneWords(counts, goal.left.length) : droppedWords(counts)),
      report,
    }
  }

  #event({ id, title }: KnownGoal, did: GoalEvent['did'], text: string): GoalEvent {
    return { type: 'goal', did, goalId: id, title: plain(title, TITLE), text }
  }

  /** The text of a step, without what its task keeps as secrets. */
  #quoted(chatId: string | null, text: string): string {
    return wordsOf(this.#store, chatId, text)
  }
}

type GoalEvent = Extract<TurnEvent, { type: 'goal' }>

/** Whether all of these turns are among those of before: nothing went on since, also when a task was put away. */
const isWithin = (turns: string | null, before: string) =>
  (turns ?? '').split(' ').every((id) => before.split(' ').includes(id))

/** When something was, by the clock of now. 0: it was written down while that was ahead, so nobody knows. */
const asOf = (at: number, now: number) => (at > now + AHEAD_MS ? 0 : Math.min(at, now))

/**
 * A goal by the clock of now. What was written down in it while that was ahead counts as from the first look after it was
 * put right, so that an hour begins then in which something may go on, and what was told by then is not told again.
 */
function byClock(goal: KnownGoal, now: number): KnownGoal {
  const times = ['moved', 'wentOn', 'saidAt', 'stuckAt', 'stuckOn'] as const
  const ahead = times.filter((time) => (goal[time] ?? 0) > now)
  return { ...goal, ...Object.fromEntries(ahead.map((time) => [time, now])) }
}

/** When something last went on in a goal. That the computer slept, or that the bot looked at it, is nothing of it. */
const movedAt = ({ moved, saidAt, wentOn }: KnownGoal) => Math.max(moved, saidAt ?? 0, wentOn ?? 0)

/** Whether what was over last in a goal is over because the user ended it themselves. */
const isEndedByThem = (steps: readonly KnownStep[]): boolean =>
  steps.toSorted((one, other) => (one.now.at ?? 0) - (other.now.at ?? 0)).at(-1)?.now.ended === true

const BELOW = 'One of its tasks: '
/** How a task that another one split off stands, in the words for that one. Its line says so once, however deep it is. */
const ofTask = (now: StepNow): StepNow => {
  const { stands, what } = now
  const isUnsaid = stands?.is === 'look' && !stands.what.startsWith(BELOW)
  const said = isUnsaid ? { stands: { ...stands, what: `${BELOW}${lowerFirst(stands.what)}` } } : {}
  return { ...now, what: `${BELOW}${what}`, ...said }
}

/** A step of which nothing more is known than what is written down of it. */
const asBefore = (step: KnownStep) => ({ step: { ...step }, all: [step.now], movedAt: step.now.at ?? 0 })

/**
 * Whether the user was not told yet that nothing goes on in a goal. Told once for each time that it stands still: again
 * only when something went on that was not known then, like a merge that GitHub told a moment later, or when the user wrote
 * to the bot and then nothing did for as long once more.
 */
function isUntold(goal: KnownGoal, tellMs: number, now: number, wroteAt: () => number | null): boolean {
  const { stuckAt, stuckOn, wrote: before } = goal
  if (stuckAt === null || movedAt(goal) > (stuckOn ?? stuckAt)) return true
  const wrote = wroteAt()
  if (wrote === null || now - wrote < tellMs) return false
  return before === undefined ? wrote > stuckAt : wrote !== before
}

/** Those that are on the list are the last ones that were taken off it. */
const goneAt = ({ gone }: KnownGoal) => gone?.at ?? Number.MAX_SAFE_INTEGER

/** A goal that the engine found when it first looked at goals: all that is so already is told. */
function taken(goal: KnownGoal, now: number): KnownGoal {
  const steps = goal.steps.map((step) => ({ ...step, told: isStepOver(step.now.is) }))
  const isOver = steps.length > 0 && steps.every(({ told }) => told)
  return { ...goal, steps, stuckAt: now, reportedAt: isOver ? now : null }
}

/** Which of its steps those of a goal were that are written now, as each stays the one that it was. */
function rewrittenAs(goal: KnownGoal | undefined, title: string, steps: Rewritten['steps']): Rewritten {
  const old = new Set(goal?.steps)
  const were = new Map<number, KnownStep>()
  const find = (is: (step: KnownStep, wanted: Rewritten['steps'][number]) => boolean) => {
    for (const [index, wanted] of steps.entries()) {
      const one = were.has(index) ? undefined : [...old].find((step) => is(step, wanted))
      if (!one) continue
      were.set(index, one)
      old.delete(one)
    }
  }
  find((step, wanted) => step.chatId === wanted.chatId && same(step.text) === same(wanted.text))
  find((step, wanted) => same(step.text) === same(wanted.text))
  find((step, wanted) => step.chatId !== null && step.chatId === wanted.chatId)
  // What is left was written in other words, in the same order.
  find((step, wanted) => step.chatId === null || wanted.chatId === null)
  return { title, steps, goal, were, out: [...old] }
}

/** A goal with its steps as they are written now. */
function withSteps({ title, goal, were, out, phones, steps: written }: WithPhones, now: number, by: By): KnownGoal {
  const steps = written.map(({ text, ticked, chatId, mark: words, phones }, index): KnownStep => {
    const before = were.get(index)
    const mark = words ? { ...words, since: now } : undefined
    if (!before) {
      const isOpen = { now: { ...OPEN, at: now }, turnId: null, told: false }
      return { text, chatId, ticked, moved: now, ...isOpen, mark, phones }
    }
    const moved = before.ticked === ticked && before.chatId === chatId ? before.moved : now
    // Other words for something that is still to be done are something else, which is told when it is done.
    const isNew = !ticked && same(before.text) !== same(text)
    // That it waits for something else now is nothing that went on.
    const isAsBefore = mark && isDeepStrictEqual({ ...mark, since: before.mark?.since }, before.mark)
    const isWritten = { text, ticked, chatId, moved, phones, mark: isAsBefore ? before.mark : mark }
    const { id, came, ...was } = before
    // One that only stands in its place now does not wait for what that one waited for.
    const isSame = (chatId !== null && before.chatId === chatId) || begins(before.text) === begins(text)
    return { ...was, ...(isSame ? { id, came } : {}), ...isWritten, ...(isNew ? { told: false, turnId: null } : {}) }
  })
  const words = new Set(steps.map(({ text }) => same(text)))
  const dropped = 'user' in by ? [] : out.filter(({ now: { is } }) => !isStepOver(is)).map(({ text }) => text)
  const left = [...(goal?.left ?? []), ...dropped].filter((text) => !words.has(same(text))).slice(-MOST_LEFT)
  const isSame = goal && !goal.gone && out.length === 0 && steps.every(({ moved }) => moved !== now)
  const known = goal ?? { id: randomUUID(), since: now, saidAt: null, stuckAt: null, reportedAt: null }
  const theirs = 'user' in by || (goal ? goal.theirs !== false : by.asked)
  return { ...known, title, steps, left, moved: isSame ? goal.moved : now, gone: null, theirs, phones }
}

/** What goes on in a goal by all of its tasks, and what holds it up that ends by itself or that the user knows of. */
function movesOf({ steps }: KnownGoal, states: readonly StepNow[], { held, problem, brakes }: GoalsKnown) {
  const goesOn = states.some(isMoving)
  // Those that wait for the user first, who can do something about it.
  const waits = states.filter(({ is }) => is === 'waits').toSorted((a, b) => (a.until ?? 0) - (b.until ?? 0))
  const isReached = ({ used, of }: GoalsKnown['brakes']['agents']) => !goesOn && of !== null && used >= of
  const isFull = isReached(brakes.agents)
  const isUsedUp = isReached(brakes.tasks)
  const full = isFull
    ? `Vecdo Bot has as many agents now as you allow, which is ${brakes.agents.of}`
    : isUsedUp
      ? `Vecdo Bot has started as many tasks today as you allow, which is ${brakes.tasks.of}`
      : null
  // The bot sees to what failed once it can. What needs the user does not wait for that.
  const needsThem = steps.some(({ now: { stands } }) => stands?.is === 'needs')
  const isLater = !needsThem && (full !== null || (problem !== null && problem.until !== null))
  // They stopped or paused it, or it asked them itself. What waits for a time or for something else, also for an account
  // that they paused, hides nothing that failed or needs them beside it, so that counts only where nothing does
  // (`StandsLook.isHeld`).
  const isTheirs = waits.some(
    ({ stands }) => !stands || stands.is === 'needs' || (stands.is === 'paused' && !isByAccount(stands)),
  )
  return { goesOn, waits, full, isHeld: goesOn || held !== null || isTheirs || isLater }
}

/**
 * Why a goal takes long, and whether nothing goes on in it by itself any more. `states`: how each of its tasks stands.
 * `stillSince`: since when it could stand still.
 */
function goalNow(
  goal: KnownGoal,
  states: readonly StepNow[],
  known: GoalsKnown,
  now: number,
  stillSince: number,
): GoalNow {
  const { id, since, steps, reportedAt } = goal
  const isOver = steps.length > 0 && steps.every((step) => isStepOver(step.now.is))
  const all = { id, since, why: null, stuck: null, reported: isOver && reportedAt !== null }
  if (isOver || steps.length === 0) return all
  const { held, problem } = known
  const { goesOn, waits, full, isHeld } = movesOf(goal, states, known)
  const wrong = states.find(({ is }) => is === 'stuck' || is === 'look')
  const slow = states.find(
    ({ is, at, pull }) => is === 'checks' && (pull?.state !== 'running' || (at !== null && now - at >= SLOW_MS)),
  )
  const [first] = waits
  const why =
    (!goesOn && held && { what: held.what, at: held.at, until: null }) ||
    (first && { what: first.what, at: first.at, until: first.until }) ||
    (slow && { what: slow.what, at: slow.at, until: null }) ||
    (!goesOn && problem && { what: problem.what, at: null, until: problem.until }) ||
    (full && { what: full, at: null, until: null }) ||
    (wrong && { what: wrong.what, at: wrong.at, until: null }) ||
    null
  const isStuck = !isHeld && !known.busy && now - stillSince >= known.stuckMs
  const what = wrong?.what ?? problem?.what ?? 'Vecdo Bot has not begun the next step'
  return { ...all, why, stuck: isStuck ? { at: stillSince, what } : null }
}

// ---- Words, all of Vecdo but the names of steps ----

const names = (steps: { text: string }[]) => {
  const shown = steps.slice(0, 3).map(({ text }) => `“${text}”`)
  const more = steps.length > shown.length ? [`${steps.length - shown.length} more`] : []
  const all = [...shown, ...more]
  return all.length === 1 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}

/** How many steps need nothing any more. */
const over = ({ done, untested, ended }: GoalCounts): number => done + untested + ended

function stepWords(steps: { text: string; is: StepNow['is'] | 'ended' }[], counts: GoalCounts): string {
  const [tested, others, ended] = (['done', 'untested', 'ended'] as const).map((which) =>
    steps.filter(({ is }) => is === which),
  ) as [typeof steps, typeof steps, typeof steps]
  const words = [
    tested.length > 0 ? `${names(tested)} ${tested.length === 1 ? 'is' : 'are'} done and tested` : '',
    others.length > 0 ? `${names(others)} ended, but nothing tested ${others.length === 1 ? 'it' : 'them'}` : '',
    ended.length > 0 ? `You ended ${names(ended)} yourself` : '',
  ].filter(Boolean)
  return `${upperFirst(words.join('. '))}. ${over(counts)} of ${counts.of} steps are over.`
}

/** `out`: how many steps the bot took off the list before they were done, which nobody may miss. */
function doneWords({ of, untested, ended }: GoalCounts, out: number): string {
  const all = of === 1 ? 'Its only step is over' : `All ${of} steps are over`
  const each = of === 1 ? 'it' : 'them'
  const some = untested > 0 ? ` ${untested} of them ${untested === 1 ? 'was' : 'were'} not tested.` : ''
  const tested =
    ended > 0
      ? `${all}. You ended ${ended === of ? each : `${ended} of them`} yourself.${some}`
      : untested === 0
        ? `${all}, and the checks passed.`
        : untested === of
          ? `${all}, but nothing tested ${each}.`
          : `${all}.${some}`
  return out > 0 ? `${tested} Vecdo Bot left ${count(out, 'step')} out.` : tested
}

const droppedWords = (counts: GoalCounts): string =>
  `Vecdo Bot took it off its list, with ${over(counts)} of ${count(counts.of, 'step')} over.`

/** The next notification, and what waits for the one after it, so that several goals at once are told together. */
function newsOf(
  last: VecdoBot['goalNews'],
  untold: KnownGoals['untold'],
  now: number,
): Pick<KnownGoals, 'news' | 'untold'> {
  const { done, untested, out, stuck, needs = 0, dropped } = untold
  if (done + stuck + needs + dropped === 0 || (last && now >= last.at && now - last.at < GATHERS_MS))
    return { news: last, untold }
  const goals = (some: number, does: string) => `${count(some, 'goal')} ${some === 1 ? 'needs' : 'need'} ${does}`
  const words = [
    needs > 0 ? goals(needs, 'you') : '',
    stuck > 0 ? goals(stuck, 'a look') : '',
    done > 0 ? `${count(done, 'goal')} done` : '',
    dropped > 0 ? `${count(dropped, 'goal')} given up` : '',
  ].filter(Boolean)
  const text = [
    needs > 0 ? 'The chat says what to do.' : '',
    stuck > 0 ? 'Nothing goes on there by itself any more. The chat says why.' : '',
    done > 0 ? `${done === 1 ? 'Its report is' : 'Their reports are'} in the chat.` : '',
    untested > 0 ? `${count(untested, 'step')} not tested.` : '',
    out > 0 ? `${count(out, 'step')} left out.` : '',
    dropped > 0 ? 'The chat says what was not done.' : '',
  ].filter(Boolean)
  const news = {
    at: now,
    title: `Vecdo Bot: ${words.join(', ')}`,
    text: text.join(' '),
    stuck: needs + stuck + dropped > 0,
  }
  return { news, untold: NOTHING }
}
