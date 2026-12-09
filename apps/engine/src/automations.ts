import { randomUUID } from 'node:crypto'
import {
  type Automation,
  type AutomationRun,
  latestDue,
  type Params,
  RequestError,
  scheduleWords,
} from '@vecdo/protocol'
import type { Runner } from './runner.ts'
import type { Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

// Automations: tasks that Vecdo starts by itself at the times the user set, as the owner decided on 2026-12-09. Each run
// is a new task with the words, account, model and place of its automation, and asks before it pushes, merges or deploys,
// like any task (1A, 2A, 3A). The times are those of this computer. Times that passed while the computer slept or the
// engine did not run are one run when it is back (1A). A run that is due while the one before still works or waits is
// skipped, and says why (2A). Only logins run them, never an API key (6A).

/** How often the engine looks whether a time has come. Its timers stop while a Mac sleeps, so it compares the clock. */
const TICK_MS = 30_000
/** At most this many runs of one automation are looked at to find one that still works. */
const RECENT_RUNS = 20

export class Automations {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #runner: Runner
  readonly #tickMs: number
  readonly #now: () => number
  #timer: NodeJS.Timeout | null = null
  /** The automations whose run is being made now, so that a look of the clock does not start it twice. */
  readonly #starting = new Set<string>()
  /** The looks of the clock that run now, one at a time. */
  #ticking: Promise<void> = Promise.resolve()
  #closed = false

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    runner: Runner
    tickMs?: number | undefined
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#runner = parts.runner
    this.#tickMs = parts.tickMs ?? TICK_MS
    this.#now = parts.now ?? Date.now
  }

  /** When the engine has started: runs that an end of the engine cut off are made, then the clock is watched. */
  begin(): void {
    for (const run of this.#store.startingRuns()) {
      const automation = this.#store.findAutomation(run.automationId)
      if (!automation) {
        this.#store.changeAutomationRun(run.id, { status: 'failed', reason: 'The automation was removed.' })
        continue
      }
      void this.#make(automation, run, run.turnId ?? randomUUID())
    }
    this.#timer = setInterval(() => void this.tick(), this.#tickMs)
    this.#timer.unref()
    void this.tick()
  }

  close(): void {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
  }

  /** Starts what is due: of each automation that is on, the newest of its times since its last run, once. */
  tick(): Promise<void> {
    this.#ticking = this.#ticking.then(() => this.#tick()).catch((error) => console.error('Automations', error))
    return this.#ticking
  }

  async #tick(): Promise<void> {
    if (this.#closed) return
    const now = this.#now()
    for (const automation of this.#store.listAutomations()) {
      if (!automation.on || this.#starting.has(automation.id)) continue
      const after = Math.max(automation.since, this.#store.lastDue(automation.id) ?? 0)
      const due = latestDue(automation.schedule, after, now)
      if (due !== null) await this.#run(automation, due, randomUUID())
    }
  }

  /** "Run now": a run outside its times, also while it is off. Its next time stays. */
  async runNow({ id, runId }: Params<'automation.run'>): Promise<AutomationRun> {
    const same = this.#store.findAutomationRun(runId)
    if (same) return same
    return this.#run(this.#store.getAutomation(id), null, runId)
  }

  /** Makes an automation or changes it. Only a login of a project that is there, never an API key. */
  save(params: Params<'automation.save'>): Automation {
    const project = this.#store.getProject(params.projectId)
    const account = this.#store.usableAccount(params.accountId)
    if (account.kind === 'key') {
      throw new RequestError(
        'invalid',
        `"${account.label}" is an API key, which costs money with every run. Automations run with logins.`,
      )
    }
    const known = account.info?.models.find((model) => model.id === params.model)
    if (params.effort && known && !known.efforts.includes(params.effort)) {
      throw new RequestError('invalid', `${known.name} has no effort "${params.effort}"`)
    }
    if ((params.from || params.branch) && !project.git) {
      throw new RequestError('invalid', `${project.name} has no git, so it has no branches`)
    }
    if (params.from && params.branch) {
      throw new RequestError('invalid', 'Start a new branch from a branch, or go on with one, not both')
    }
    return this.#store.saveAutomation(params, this.#now())
  }

  /** On, with its times counting from now, or off. */
  switch(id: string, on: boolean): Automation {
    return this.#store.switchAutomation(id, on, this.#now())
  }

  /** An account that was removed cannot run anything: its automations are turned off, and say why. */
  accountRemoved(accountId: string): void {
    for (const automation of this.#store.listAutomations()) {
      if (automation.accountId !== accountId || !automation.on) continue
      const { label } = this.#store.getAccount(accountId)
      this.#store.stopAutomation(automation.id, `${label} was removed. Choose another account and turn it on again.`)
    }
  }

  /** A run at `dueAt`, or now with `null`. Skipped while one before still works or waits, unless the user asked now. */
  async #run(automation: Automation, dueAt: number | null, runId: string): Promise<AutomationRun> {
    const busy = dueAt === null ? null : this.#busy(automation)
    const ids = { workspaceId: randomUUID(), chatId: randomUUID() }
    const run = this.#store.addAutomationRun({
      ...{ id: runId, automationId: automation.id, dueAt },
      ...(busy
        ? { status: 'skipped', reason: busy, workspaceId: null, chatId: null, turnId: null }
        : { status: 'starting', reason: null, ...ids, turnId: randomUUID() }),
    })
    // Another look of the clock or a repeated request has it already.
    if (run.id !== runId || run.status !== 'starting') return run
    const [starting] = this.#store.startingRuns().filter(({ id }) => id === run.id)
    return this.#make(automation, run, starting?.turnId ?? randomUUID())
  }

  /** Makes the task of a run, with the ids the run has, so that doing it again makes nothing twice. */
  async #make(automation: Automation, run: AutomationRun, turnId: string): Promise<AutomationRun> {
    const { workspaceId, chatId } = run
    if (!workspaceId || !chatId) return run
    this.#starting.add(automation.id)
    try {
      const name = `${automation.name} ${dayName(run.dueAt ?? this.#now())}`
      const workspace = await this.#workspaces.create({
        ...{ id: workspaceId, projectId: automation.projectId, name },
        ...{ from: automation.from, branch: automation.branch },
        ...(automation.repositories.length > 0 ? { repositories: automation.repositories } : {}),
      })
      this.#store.markRun(workspace.id, automation.id)
      this.#store.createChat({ id: chatId, workspaceId: workspace.id, title: automation.name }, null, true)
      this.#runner.start(
        {
          ...{ id: turnId, chatId, accountId: automation.accountId, model: automation.model },
          ...{ effort: automation.effort, text: automation.prompt },
        },
        'automation',
      )
      return this.#store.changeAutomationRun(run.id, { status: 'started', reason: null })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      console.error(`A run of the automation "${automation.name}" could not start`, error)
      // A task that was made halfway is not left behind as a task without a chat.
      if (!this.#store.findChat(chatId) && this.#store.findWorkspace(workspaceId)) {
        await this.#workspaces.delete(workspaceId).catch(() => {})
      }
      const failed = this.#store.changeAutomationRun(run.id, { status: 'failed', reason })
      // What blocks it for a while, like a branch that another folder has or the engine ending, may work next time. The
      // rest would fail at every time, so it is turned off until the user has fixed it.
      const passing = error instanceof RequestError && error.code === 'busy'
      if (!passing && !this.#closed && this.#store.findAutomation(automation.id)?.on) {
        this.#store.stopAutomation(automation.id, `The run could not start: ${reason}`)
      }
      return failed
    } finally {
      this.#starting.delete(automation.id)
    }
  }

  /** Why a run should wait for the one before: it still works, waits for the user, or waits for its limit. */
  #busy(automation: Automation): string | null {
    const { goOnAtReset } = this.#store.getSettings()
    for (const run of this.#store.listAutomationRuns(automation.id, RECENT_RUNS)) {
      const chat = run.chatId ? this.#store.findChat(run.chatId) : undefined
      if (!chat) continue
      if (chat.status === 'running') return 'The run before still worked.'
      if (chat.status === 'waiting') return 'The run before still waited for you.'
      if (chat.status === 'failed' && chat.lastTurn?.failure?.reason === 'limit' && goOnAtReset)
        return 'The run before still waited for its limit to reset.'
    }
    return null
  }
}

/** Like "dec 10", for the name of the task of a run, and so its branch. */
const dayName = (at: number) =>
  new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toLowerCase()

/** What the agent of a run is told first, before the words of the automation. */
export function runNote(automation: Automation): string {
  return `${automation.name}, ${scheduleWords(automation.schedule).toLowerCase()}`
}
