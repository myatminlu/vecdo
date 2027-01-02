import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { STATUS_FENCE, type TaskState, type TurnEvent } from '@vecdo/protocol'
import { onTestFinished, vi } from 'vitest'
import { type KnownPull, type KnownPulls, Store } from '../src/store.ts'
import { type StatesParts, TaskStates } from '../src/task-states.ts'
import { inOrder } from '../src/vecdo-bot-pulls.ts'
import { temporaryFolder } from './helpers.ts'

// Tasks straight in a database, with a clock and a GitHub of the test, for how they stand (task-states.ts) and for what is
// settled of what they ask (settled-asks.ts). No engine runs and nothing waits. That the engine uses both is in
// task-states.test.ts too.

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
/** Eight in the morning. */
export const NOW = new Date(2026, 11, 30, 8).getTime()
export const REPO = 'me/shop'

export const FINISHED: TurnEvent = { type: 'turn.finished' }
export const failed = (reason: 'limit' | 'checks' | 'invalid', message = 'It broke'): TurnEvent =>
  ({ type: 'turn.failed', reason, message }) as TurnEvent
export const check = (name: string, ok: boolean): TurnEvent => ({
  ...{ type: 'check.finished', name, ok, seconds: 1, output: '' },
})

/** An answer with these points under "Your decision", and these under "Left". */
export const says = (decide: (string | object)[], left: string[] = []): TurnEvent => {
  const status = JSON.stringify({ done: { items: ['It is built'] }, left: { items: left }, decide: { items: decide } })
  return { type: 'text.delta', text: `Built.\n\n\`\`\`${STATUS_FENCE}\n${status}\n\`\`\`\n` }
}
/** A question with its choices. */
export const asks = (text: string, ...options: string[]) => ({ text, options })

export function setup() {
  const file = join(temporaryFolder(), 'vecdo.db')
  const store = new Store(file)
  onTestFinished(() => store.close())
  const clock = { now: NOW }
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now)
  onTestFinished(() => void vi.restoreAllMocks())
  const project = (name: string, computer = false) =>
    store.addProject({ id: randomUUID(), name, path: `/tmp/${name}`, git: true, branch: 'main', computer } as never).id
  const accountId = store.addAccount({ id: randomUUID(), family: 'claude', label: 'Saya', home: '/tmp/s' } as never).id
  const shop = project('shop')
  const task = (name: string, { leadChatId = null as string | null, projectId = shop } = {}) => {
    const id = randomUUID()
    const place = { id, projectId, name, branch: `vecdo/${id}`, path: `/tmp/${id}`, base: null, copy: false }
    store.addWorkspace({ ...place, leadChatId })
    return { workspaceId: id, chatId: store.createChat({ id: randomUUID(), workspaceId: id, title: name }).id }
  }
  /** The user has a task do this, one minute long, and the clock stands there then. */
  const turn = (chatId: string, ...events: TurnEvent[]) => {
    const params = { id: randomUUID(), chatId, accountId, model: 'opus', text: 'Do it' }
    const started = store.startTurn(params as never)
    clock.now += MINUTE
    for (const event of events) store.append(started, event)
    return started
  }
  /** A new task that did this. */
  const did = (name: string, ...events: TurnEvent[]) => {
    const made = task(name)
    return { ...made, turn: turn(made.chatId, ...events) }
  }
  const bot = task('Vecdo Bot', { projectId: project('This computer', true) })
  store.changeBot({ chatId: bot.chatId, workspaceId: bot.workspaceId })
  /** The bot is on and leads everything, and nobody asks the user, as they chose in their app. */
  const handOver = () => {
    store.switchBot(true, true)
    store.setEverything({ at: clock.now, until: null, kept: [] })
  }

  /** What the engine knows of pull requests, by GitHub. */
  const github = {
    list: [] as KnownPull[],
    silent: null as number | null,
    onGitHub: false,
    pushed: false,
    asked: new Map<string, number>(),
  }
  /** As the engine has them: one is shown for each task, the one that holds it up most, and the others beside. */
  const knownPulls = (): KnownPulls => {
    const ids = [...new Set(github.list.map(({ workspaceId }) => workspaceId))]
    const all = ids.map((id) => inOrder(github.list.filter(({ workspaceId }) => workspaceId === id)))
    const others = all.flatMap(([, ...more]) => more)
    return { list: all.flatMap(([shown]) => shown ?? []), others, silent: github.silent }
  }
  /** The pull request of a task is so since now. */
  const pull = (workspaceId: string, number: number, state: KnownPull['state'], more: Partial<KnownPull> = {}) => {
    const isOver = state === 'merged' || state === 'closed'
    const url = `https://github.com/${REPO}/pull/${number}`
    const it = { number, title: 'It', url, sha: 'a', repo: REPO, base: 'main' }
    const times = { at: clock.now, since: clock.now, ...(isOver ? { endedAt: clock.now } : {}) }
    const known: KnownPull = { workspaceId, project: 'shop', ...it, state, ...times, ...more }
    github.list = [...github.list.filter((one) => one.number !== number), known]
    return known
  }
  const states = (parts: Partial<StatesParts> = {}) => {
    const made = new TaskStates({
      store,
      pulls: {
        known: knownPulls,
        of: (id) => inOrder(github.list.filter(({ workspaceId }) => workspaceId === id)),
        askedAt: (id) => github.asked.get(id) ?? null,
        isOnGitHub: () => github.onGitHub,
        hasPushed: () => github.pushed,
        ...{ finds: async () => {}, lookAt: async () => {} },
      },
      ...{ stands: () => null, goesOn: () => 'no' as const },
      ...parts,
    })
    onTestFinished(() => made.close())
    return made
  }
  const chat = (chatId: string) => store.getChat(chatId)
  /** How a task stands, worked out anew. */
  const stands = (chatId: string, parts: Partial<StatesParts> = {}): TaskState => {
    const made = states(parts)
    // As at the start of the engine, a while ago: nothing just woke up.
    clock.now -= HOUR
    made.begin()
    clock.now += HOUR
    for (let at = clock.now - HOUR; at <= clock.now; at += MINUTE) tickAt(made, at)
    const [found] = made.withStates([chat(chatId)])
    if (!found?.state) throw new Error('It has no state')
    return found.state
  }
  const tickAt = (made: TaskStates, at: number) => {
    const { now } = clock
    clock.now = at
    made.tick()
    clock.now = now
  }
  return {
    ...{
      store,
      file,
      clock,
      accountId,
      project,
      task,
      turn,
      did,
      bot,
      handOver,
      github,
      knownPulls,
      pull,
      states,
      chat,
      stands,
    },
    /** What the history of a chat says besides what its agent did. */
    notices: (chatId: string) =>
      store.readEvents(chatId, 0, 1_000).flatMap(({ event }) => (event.type === 'notice' ? [event.text] : [])),
  }
}
export type World = ReturnType<typeof setup>
