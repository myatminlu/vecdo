import { randomUUID } from 'node:crypto'
import { type AccountInfo, type GoalStands, goalStandsLine, stepStandsLine, type TurnEvent } from '@vecdo/protocol'
import { BotGoals, type GoalsKnown } from '../src/bot-goals.ts'
import type { Wait } from '../src/bot-waits.ts'
import { lacksReason } from '../src/vecdo-bot-board.ts'
import { botOpensAgainAt, botWorker } from '../src/vecdo-bot-rules.ts'
import { check, FINISHED, MINUTE, setup } from './states-setup.ts'

// Goals of Vecdo Bot straight in a database, for what the line of each says and what of it calls the user
// (goal-stands.test.ts), also by what it waits for elsewhere (goal-waits.test.ts).

export const PASSED = [check('test', true), FINISHED]
export const FAILED = [check('test', false), FINISHED]
/** What an account has used of its week, and when that starts again. What it said of that before stays without this. */
export const week = (resetsAt: number | null, usedPercent = 100) => ({
  limits: [{ period: 'week', model: null, usedPercent, resetsAt, minutes: 10_080 }] as AccountInfo['limits'],
})
const NONE = { used: 0, of: null }
/** The user allows as many agents and tasks as there are. */
export const NO_BRAKES = { agents: NONE, tasks: NONE, wakes: NONE }
/** Its agent waits for a command in the background. */
export const RESTS: TurnEvent = { type: 'jobs', jobs: [{ id: 'ci', title: 'CI', since: 1 }], waiting: true }

/** The same, and the bot itself works on another account than its tasks. */
export function worldWithTwo() {
  const all = world()
  const { store, accountId, account } = all
  const { id } = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Main', home: '/tmp/m' } as never)
  account(id)
  store.changeSettings({ vecdoBot: { logins: [accountId, id] } } as never)
  return all
}

export function world(parts: Partial<GoalsKnown> = {}) {
  const base = setup()
  const { store, clock, states, accountId } = base
  /** What the CLI of an account says. It is one that the bot may use, with much left, but for what a test wants. */
  const account = (id: string, more: Partial<AccountInfo> = {}) =>
    store.saveAccountInfo(id, {
      ...{
        signedIn: true,
        email: null,
        plan: 'max',
        models: [{ id: 'opus', name: 'Opus' }],
        limits: [],
        limitsAt: clock.now,
      },
      ...more,
    } as AccountInfo)
  account(accountId)
  store.changeSettings({ vecdoBot: { logins: [accountId], keep: 0 } } as never)
  const all = states({ stands: (id) => known.stands(id) })
  const known: GoalsKnown = {
    get pulls() {
      return base.knownPulls()
    },
    askedAt: () => clock.now,
    stands: () => null,
    stateOf: (chat) => all.of(chat),
    stateBy: (chat, pull) => all.by(chat, pull),
    waitsToCheck: () => false,
    brakes: NO_BRAKES,
    // As the engine knows it (vecdo-bot.ts).
    get problem() {
      const lacks = !known.held && 'problem' in botWorker(store, { now: clock.now })
      return lacks ? { what: 'Vecdo Bot has no account', until: botOpensAgainAt(store, clock.now) } : null
    },
    ...{ held: null, busy: false, awakeSince: 0, stuckMs: 20 * MINUTE, tellStuckMs: 50 * MINUTE },
    ...parts,
  }
  let goals = new BotGoals(store)
  let todo = ''
  goals.begin('', known, clock.now)
  const look = () => {
    all.look()
    return goals.board(todo, [], known, clock.now)
  }
  const says = ({ line, rest }: ReturnType<typeof goalStandsLine>) => (rest === null ? [line] : [line, rest])
  const say = (stands: GoalStands | null | undefined) => (stands ? says(goalStandsLine(stands, clock.now)) : null)
  return {
    ...{ ...base, known, account },
    write: (...lines: string[]) => {
      todo = lines.join('\n')
      goals.wrote(todo, clock.now)
    },
    /** The line of each goal, as every client says it. */
    lines: () => look().map(({ now }) => say(now?.stands)),
    line: () => say(look()[0]?.now?.stands),
    goal: () => look()[0]?.now,
    /** What stands behind each step of the first goal. */
    steps: () =>
      look()[0]?.steps.map(({ now }) => (now?.stands ? stepStandsLine(now.stands, clock.now) : (now?.what ?? ''))),
    /** The same for who does not know that. */
    stepsAre: () => look()[0]?.steps.map(({ now }) => now?.is),
    whats: () => look()[0]?.steps.map(({ now }) => now?.what),
    opens: () => look()[0]?.now?.stands?.opens ?? null,
    /** Whether the bot is asked why nothing goes on there, before the user is called. */
    asksTheBot: () => look().map(lacksReason)[0],
    /** What the chat says of it now, and the last notification. */
    told: () => {
      all.look()
      const { say: said } = goals.follow(todo, known, clock.now, () => null)
      return said.flatMap((event) =>
        event.type === 'goal' ? [`${event.needs ? 'needs' : event.did}: ${event.text}`] : [],
      )
    },
    news: () => store.getGoals()?.news ?? null,
    waits: (wait: Omit<Wait, 'id' | 'since' | 'why'>, step: string) => {
      const found = goals.stepOf(step)
      if (!found || found === 'several') throw new Error(`There is no such step: ${step}`)
      const { id } = found
      store.setWaits([{ id: 'a1b2c3d4', since: clock.now, why: 'Look at it', ...wait, steps: [id] }])
      return id
    },
    came: (id: string, what: string) => {
      store.setWaits([])
      goals.came([id], what, clock.now)
    },
    /** What a task did in this turn waits to be told to its main chat. */
    tells: (mainId: string, { id: turnId, chatId }: { id: string; chatId: string }) =>
      store.addWake({
        ...{ id: randomUUID(), chatId: mainId, kind: 'task.finished', about: { chatId, turnId }, dueAt: clock.now },
      }),
    restart: () => {
      goals = new BotGoals(store)
      goals.begin(todo, known, clock.now)
    },
    pass: (ms: number) => {
      clock.now += ms
    },
    id: ({ chatId }: { chatId: string }) => chatId.slice(0, 8),
  }
}
