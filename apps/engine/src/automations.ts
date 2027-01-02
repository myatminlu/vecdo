import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import {
  type Automation,
  type AutomationRun,
  type Chat,
  isPaused,
  latestDue,
  type News,
  namesText,
  type Params,
  type Project,
  RequestError,
  triggerWords,
} from '@vecdo/protocol'
import type { Authority } from './authority.ts'
import { fieldsOf } from './automation-words.ts'
import type { GitHub } from './github.ts'
import { type AutomationNote, startedByAutomation } from './instructions.ts'
import type { McpServers } from './mcp-servers.ts'
import type { Runner } from './runner.ts'
import type { WatchState } from './schema.ts'
import type { Store } from './store.ts'
import { shortId } from './vecdo-bot-lines.ts'
import {
  EMPTY,
  FolderWatcher,
  GithubWatcher,
  githubRepository,
  type Look,
  RUNS_A_DAY,
  ServiceWatcher,
  WATCH_MS,
} from './watchers.ts'
import { AUTOMATION_BRANCHES, slug, type Workspaces } from './workspaces.ts'

// Automations: tasks that Vecdo starts by itself at the times the user set, as the owner decided on 2026-12-09. Each run
// is a new task with the words, account, model and place of its automation (1A, 2A, 3A). The times are those of this
// computer. Times that passed while the computer slept or the engine did not run are one run when it is back (1A). A run
// that is due while the one before still works or waits is skipped, and says why (2A). Only logins run them, never an
// API key (6A). What a run may do is its mode: only report, ask before changes like any task, or change code on the one
// branch of the automation with one draft pull request (2A of the second round). A run whose agent found nothing new is
// put away at once, and of each automation only the newest five tasks stay (5A, 3B).

/** How often the engine looks whether a time has come. Its timers stop while a Mac sleeps, so it compares the clock. */
const TICK_MS = 30_000
/** At most this many runs of one automation are looked at to find one that still works. */
const RECENT_RUNS = 20
/** How many tasks of the runs of each automation stay. Older ones that nobody wrote in are archived (3B). */
const KEPT_RUNS = 5
/** From where the news of a run are, as its task is marked: anyone may have written them, like the title of an issue. */
const NEWS_FROM = {
  github: 'GitHub',
  folder: 'a folder that it watches',
  service: 'a service that it watches',
} as const

export class Automations {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #runner: Runner
  readonly #gate: Pick<Authority, 'readOutside'>
  readonly #github: Pick<GitHub, 'pullRequestOf'> | null
  readonly #watchers: { github: Pick<GithubWatcher, 'look'>; folders: FolderWatcher; services: ServiceWatcher | null }
  readonly #tickMs: number
  readonly #now: () => number
  #timer: NodeJS.Timeout | null = null
  /** The automations whose run is being made now, so that a look of the clock does not start it twice. */
  readonly #starting = new Set<string>()
  /** When the first look of an automation failed, for what it waited then, so that the next one is not at once. */
  readonly #failed = new Map<string, { at: number; waits: string }>()
  /** The looks of the clock that run now, one at a time. */
  #ticking: Promise<void> = Promise.resolve()
  #closed = false

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    runner: Runner
    /** Marks the task of a run that gets text from outside. */
    gate: Pick<Authority, 'readOutside'>
    github?: Pick<GitHub, 'pullRequestOf'> | null | undefined
    /** The GitHub CLI for the watchers, `gh` by default. */
    githubCommand?: string[] | undefined
    /** The MCP servers, which the watchers of services ask. */
    servers?: Pick<McpServers, 'call' | 'tools'> | undefined
    tickMs?: number | undefined
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#runner = parts.runner
    this.#gate = parts.gate
    this.#github = parts.github ?? null
    const nameOf = (id: string) => parts.store.listMcpServers().find((server) => server.id === id)?.name ?? null
    this.#watchers = {
      ...{ github: new GithubWatcher(parts.githubCommand), folders: new FolderWatcher() },
      services: parts.servers ? new ServiceWatcher(parts.servers, nameOf) : null,
    }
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
    this.#watchers.folders.close()
  }

  /**
   * Starts what is due: of each automation that is on, the newest of its times since its last run, once. Then puts away
   * the tasks of runs that are done with.
   */
  tick(): Promise<void> {
    this.#ticking = this.#ticking.then(() => this.#tick()).catch((error) => console.error('Automations', error))
    return this.#ticking
  }

  async #tick(): Promise<void> {
    if (this.#closed) return
    const now = this.#now()
    this.#watchFolders()
    // After "Pause all" no run starts by itself. The times that pass meanwhile make one run when the user resumes, and
    // what the watchers would find is found then.
    for (const { id } of this.#store.listAutomations()) {
      // Each as it is at its turn: a run before it may take a while to begin, and the user may have changed it meanwhile.
      const automation = this.#store.findAutomation(id)
      if (this.#closed || this.#store.held() || !automation?.on || this.#starting.has(id)) continue
      if (automation.trigger.kind !== 'schedule') {
        const state = this.#store.getWatch(automation.id)
        const failed = this.#failed.get(id)
        const last = state?.checkedAt ?? (failed?.waits === waitsFor(automation) ? failed.at : 0)
        if (now - last >= WATCH_MS) await this.#watch(automation, state, now)
        continue
      }
      const after = Math.max(automation.since, this.#store.lastDue(automation.id) ?? 0)
      const due = latestDue(automation.schedule, after, now)
      if (due !== null) await this.#run(automation, due, randomUUID())
    }
    for (const automation of this.#store.listAutomations()) {
      if (this.#closed) return
      if (!this.#starting.has(automation.id)) await this.#tidy(automation)
    }
  }

  /**
   * "Run now": a run outside its times, also while it is off. Its next time stays. One that waits for something to
   * happen gets what its watcher found and did not give a run yet.
   */
  async runNow({ id, runId }: Params<'automation.run'>): Promise<AutomationRun> {
    const same = this.#store.findAutomationRun(runId)
    if (same) return same
    const automation = this.#store.getAutomation(id)
    return this.#run(automation, null, runId, this.#store.getWatch(id)?.waiting ?? [])
  }

  /** Watches the folders of the automations that wait for their files to change, while they are on. */
  #watchFolders(): void {
    const wanted = new Map<string, string>()
    const projects = this.#store.listProjects()
    for (const automation of this.#store.listAutomations()) {
      if (!automation.on || automation.trigger.kind !== 'folder') continue
      const path = automation.trigger.path ?? projects.find(({ id }) => id === automation.projectId)?.path
      if (path) wanted.set(automation.id, path)
    }
    this.#watchers.folders.sync(wanted)
  }

  /**
   * Looks what is new for an automation that waits for something to happen, and starts a run with all of it, unless the
   * run before still works or waits, or it ran ten times today: then it waits for the next look. What cannot be looked
   * at for good, like a project without a repository on GitHub, turns it off; the rest is tried again at the next look.
   */
  async #watch(automation: Automation, state: WatchState | null, now: number): Promise<void> {
    const { trigger } = automation
    const project = this.#store.getProject(automation.projectId)
    // What was seen counts only for one that still waits for the same, since the same moment, and of which "Run now" took
    // nothing meanwhile. Else the next look of the clock finds it again.
    const known = (is: Automation) => JSON.stringify([waitsFor(is), this.#store.getWatch(is.id)])
    const before = known(automation)
    const asBefore = () => {
      const is = this.#store.findAutomation(automation.id)
      return is && known(is) === before ? is : null
    }
    let look: Look
    try {
      if (trigger.kind === 'github') look = await this.#watchers.github.look(trigger, project.path, state, now)
      else if (trigger.kind === 'folder') {
        // The user may have turned it on, or chosen this folder, since the clock began to look.
        this.#watchFolders()
        look = this.#watchers.folders.look(automation.id, trigger.path ?? project.path, state, now)
      } else if (trigger.kind === 'service' && this.#watchers.services) {
        look = await this.#watchers.services.look(trigger, state, now)
      } else return
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      if (!asBefore()) return
      if (error instanceof RequestError) {
        this.#store.stopAutomation(automation.id, `Vecdo could not look for what is new: ${reason}`)
      } else {
        console.error(`The watcher of "${automation.name}" could not look`, error)
        this.#store.setBlind(automation.id, now)
      }
      // Without a look that worked, the next one is still the first, which only notes what is there.
      if (state) this.#store.setWatch(automation.id, { ...state, checkedAt: now })
      else this.#failed.set(automation.id, { at: now, waits: waitsFor(automation) })
      return
    }
    const still = asBefore()
    if (!still) return
    this.#store.setWatch(still.id, look.state)
    this.#store.setBlind(still.id, null)
    // It waits there, also while everything is paused, or while a run that the user started is being made.
    if (this.#closed || this.#store.held() || this.#starting.has(still.id)) return
    if (look.news.length === 0 || this.#busy(still) || this.#runsToday(still, now) >= RUNS_A_DAY) return
    await this.#run(still, now, randomUUID(), look.news)
  }

  /** The runs that Vecdo started itself today, not those the user started with "Run now". */
  #runsToday(automation: Automation, now: number): number {
    const today = new Date(now).setHours(0, 0, 0, 0)
    return this.#store
      .listAutomationRuns(automation.id, RUNS_A_DAY * 3)
      .filter(({ dueAt, createdAt, status }) => dueAt !== null && createdAt >= today && status !== 'skipped').length
  }

  /**
   * Makes an automation or changes it, when it may be so (`check`). One that may change code gets its one branch the
   * first time. `still`: throws when what the user agreed to is not so any more, asked in the same moment as the database
   * is written. `outside`: the task from which text of outside may be in its words, when Vecdo Bot wrote them. `on`: turns
   * it on or off in the same moment. Without it a new one is on, and the others stay as they are.
   */
  async save(
    params: Params<'automation.save'>,
    { still = () => {}, ...given }: { still?: () => void; outside?: string | null | undefined; on?: boolean } = {},
  ): Promise<Automation> {
    await this.check(params)
    const branch = await this.#branchOf(params, this.#store.getProject(params.projectId))
    still()
    return this.#store.saveAutomation({ ...params, branch, ...given }, this.#now())
  }

  /**
   * Throws what is in the way of an automation like this: only a login of a project that is there, never an API key, and
   * git where it has to change code on a branch. It changes nothing.
   */
  async check(params: Params<'automation.save'>): Promise<void> {
    const project = this.#store.getProject(params.projectId)
    const account = this.#store.usableAccount(params.accountId)
    if (account.kind === 'key') {
      throw new RequestError(
        'invalid',
        `"${account.label}" is an API key, which costs money with every run. Automations run with accounts that you sign in to.`,
      )
    }
    const known = account.info?.models.find((model) => model.id === params.model)
    if (params.effort && known && !known.efforts.includes(params.effort)) {
      throw new RequestError('invalid', `${known.name} has no effort "${params.effort}"`)
    }
    if (params.from && !project.git)
      throw new RequestError('invalid', `${project.name} has no git, so it has no branches`)
    if (params.mode === 'code' && !project.git) {
      throw new RequestError(
        'invalid',
        `${project.name} has no git, so its runs cannot change code on a branch. Let them report or ask first.`,
      )
    }
    const { trigger } = params
    if (trigger?.kind === 'github') {
      if (!project.git)
        throw new RequestError('invalid', `${project.name} has no git, so it has no repository on GitHub`)
      await githubRepository(project.path)
      if (trigger.event === 'issueLabeled' && !trigger.label) throw new RequestError('invalid', 'Say which label')
    }
    if (trigger?.kind === 'service') {
      if (!this.#store.listMcpServers().some(({ id }) => id === trigger.serverId)) {
        throw new RequestError('not_found', 'Add the MCP server of the service in Settings › MCP and skills first')
      }
      if (trigger.event === 'linearLabeled' && !trigger.where) throw new RequestError('invalid', 'Say which label')
    }
    if (trigger?.kind === 'folder' && trigger.path !== null) {
      const { path } = trigger
      if (!isAbsolute(path) || !existsSync(path) || !statSync(path).isDirectory()) {
        throw new RequestError('invalid', `${path} is no folder of this computer`)
      }
    }
  }

  /**
   * The one branch of an automation for changing code: the one it has in this project, else a name of its own the first
   * time it may change code, which no other automation and no branch has.
   */
  async #branchOf(params: Params<'automation.save'>, project: Project): Promise<string | null> {
    const before = this.#store.findAutomation(params.id)
    if (before?.branch && before.projectId === project.id) return before.branch
    if (params.mode !== 'code' || !project.git) return null
    const taken = new Set(this.#store.listAutomations().map(({ branch }) => branch))
    const short = slug(params.name, 'automation')
    for (let n = 1; ; n++) {
      const name = `${AUTOMATION_BRANCHES}${n === 1 ? short : `${short}-${n}`}`
      if (!taken.has(name) && !(await this.#workspaces.hasBranch(project.id, name))) return name
    }
  }

  /** On, with its times counting from now, or off. */
  switch(id: string, on: boolean): Automation {
    return this.#store.switchAutomation(id, on, this.#now())
  }

  /**
   * An MCP server that was removed cannot be asked any more: the automations that waited for its service are turned off,
   * and forget what they kept of it, as Google's terms want it of mail.
   */
  serverRemoved(serverId: string): void {
    for (const automation of this.#store.listAutomations()) {
      const { trigger } = automation
      if (trigger.kind !== 'service' || trigger.serverId !== serverId) continue
      this.#store.forgetWatch(automation.id)
      if (automation.on) {
        this.#store.stopAutomation(automation.id, 'Its MCP server was removed. Add it again and turn it on.')
      }
    }
  }

  /** An account that was removed cannot run anything: its automations are turned off, and say why. */
  accountRemoved(accountId: string): void {
    for (const automation of this.#store.listAutomations()) {
      if (automation.accountId !== accountId || !automation.on) continue
      const { label } = this.#store.getAccount(accountId)
      this.#store.stopAutomation(automation.id, `${label} was removed. Choose another account and turn it on again.`)
    }
  }

  /**
   * A run at `dueAt`, or now with `null`, with what happened that started it. Skipped while one before still works or
   * waits, unless the user asked now. The news it gets wait no longer.
   */
  async #run(automation: Automation, dueAt: number | null, runId: string, news: News[] = []): Promise<AutomationRun> {
    const busy = dueAt === null ? null : this.#busy(automation)
    const ids = { workspaceId: randomUUID(), chatId: randomUUID() }
    const run = this.#store.addAutomationRun({
      ...{ id: runId, automationId: automation.id, dueAt, news },
      ...(busy
        ? { status: 'skipped', reason: busy, workspaceId: null, chatId: null, turnId: null }
        : { status: 'starting', reason: null, ...ids, turnId: randomUUID() }),
    })
    // Another look of the clock or a repeated request has it already.
    if (run.id !== runId || run.status !== 'starting') return run
    if (news.length > 0) {
      const state = this.#store.getWatch(automation.id) ?? EMPTY
      const given = new Set(news.map(({ key }) => key))
      this.#store.setWatch(automation.id, { ...state, waiting: state.waiting.filter(({ key }) => !given.has(key)) })
    }
    const [starting] = this.#store.startingRuns().filter(({ id }) => id === run.id)
    return this.#make(automation, run, starting?.turnId ?? randomUUID())
  }

  /** Makes the task of a run, with the ids the run has, so that doing it again makes nothing twice. */
  async #make(automation: Automation, run: AutomationRun, turnId: string): Promise<AutomationRun> {
    const { workspaceId, chatId } = run
    if (!workspaceId || !chatId) return run
    this.#starting.add(automation.id)
    try {
      const project = this.#store.getProject(automation.projectId)
      const branch = automation.mode === 'code' && project.git ? automation.branch : null
      // Made already when the engine ended while the run was being made: its branch is as it was then.
      const made = this.#store.findWorkspace(workspaceId) !== undefined
      const state = branch && !made ? await this.#branchFor(automation, project, branch) : 'open'
      const name = `${automation.name} ${dayName(run.dueAt ?? this.#now())}`
      const workspace = await this.#workspaces.create({
        ...{ id: workspaceId, projectId: automation.projectId, name },
        ...(branch ? { branch } : { from: automation.from }),
        ...(automation.repositories.length > 0 ? { repositories: automation.repositories } : {}),
      })
      this.#store.markRun(workspace.id, automation.id)
      this.#store.createChat({ id: chatId, workspaceId: workspace.id, title: automation.name }, null, true)
      const { kind } = automation.trigger
      const task = this.#store.outsideIn(automation.id)
      if (run.news.length > 0 && kind !== 'schedule') this.#gate.readOutside(chatId, NEWS_FROM[kind])
      else if (task) this.#gate.readOutside(chatId, `through Vecdo Bot, from the task ${shortId(task)}`)
      const when = triggerWords(automation.trigger, automation.schedule)
      const note: AutomationNote = {
        name: automation.name,
        when: run.dueAt === null ? 'the user started it now' : when.charAt(0).toLowerCase() + when.slice(1),
        mode: automation.mode,
        branch: branch ? { name: branch, from: automation.from ?? project.branch ?? 'main', state } : null,
        news: run.news,
        full: this.#store.fullPermissionIn(chatId),
      }
      this.#runner.start(
        {
          ...{ id: turnId, chatId, accountId: automation.accountId, model: automation.model },
          ...{ effort: automation.effort, text: automation.prompt },
        },
        'automation',
        startedByAutomation(note),
        run.news,
        null,
        run.dueAt === null, // "Run now", which only the user presses, also with an account that they paused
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
      // What happened waits for the next run then, unless it waits for something else by now, or counts from now.
      const state = this.#store.getWatch(automation.id)
      if (run.news.length > 0 && state)
        this.#store.setWatch(automation.id, { ...state, waiting: [...run.news, ...state.waiting] })
      const is = this.#store.findAutomation(automation.id)
      // One that the user has changed meanwhile may work.
      const same = is && JSON.stringify(fieldsOf(is)) === JSON.stringify(fieldsOf(automation))
      if (!passing && !this.#closed && same && is.on) {
        this.#store.stopAutomation(automation.id, `The run could not start: ${reason}`)
      }
      return failed
    } finally {
      this.#starting.delete(automation.id)
    }
  }

  /**
   * Gets the one branch of an automation that changes code ready: the tasks of its runs before give it up, since git
   * lets only one folder have a branch. They are archived, with all they had, and can be restored.
   */
  async #branchFor(automation: Automation, project: Project, branch: string): Promise<'fresh' | 'open'> {
    for (const task of this.#store.listWorkspaces(project.id)) {
      if (task.automationId === automation.id && task.archivedAt === null && task.branch === branch) {
        await this.#putAway(task.id)
      }
    }
    const github = this.#github
    // What GitHub knows of its pull request, when the project is on GitHub: the newest one of the branch.
    const pullRequest = async (path: string) => {
      if (!github) return null
      const found = await github.pullRequestOf(await githubRepository(path), branch)
      return (
        found &&
        ({
          state: found.state === 'OPEN' ? 'open' : found.state === 'MERGED' ? 'merged' : 'closed',
          head: found.headRefOid,
        } as const)
      )
    }
    return this.#workspaces.automationBranch(project.id, branch, automation.from, pullRequest)
  }

  /**
   * Puts away the tasks of the runs of an automation that are done with, as the owner decided on 2026-12-09: at once
   * those whose agent found nothing new and changed nothing (5A), and all but the newest five (3B). Never one that works
   * or waits, or one that the user wrote in or hid, which is theirs now. Branches that have nothing of their own go with
   * them.
   */
  async #tidy(automation: Automation): Promise<void> {
    const nothing = new Set(
      this.#store
        .listAutomationRuns(automation.id, RECENT_RUNS)
        .flatMap(({ nothing, workspaceId }) => (nothing && workspaceId ? [workspaceId] : [])),
    )
    const tasks = this.#store
      .listWorkspaces()
      .filter(({ automationId, archivedAt }) => automationId === automation.id && archivedAt === null)
      .toSorted((a, b) => b.createdAt - a.createdAt)
    for (const [n, task] of tasks.entries()) {
      const old = n >= KEPT_RUNS
      if (!old && !nothing.has(task.id)) continue
      if (!this.#store.listChats(task.id).every((chat) => this.#going(chat) === null)) continue
      if (task.hiddenAt || this.#store.userWrote(task.id)) continue
      try {
        if (!old && (await this.#workspaces.hasWork(task.id))) continue
        await this.#putAway(task.id)
        await this.#workspaces.forgetEmptyBranches(task.id)
      } catch (error) {
        console.error(`The task "${task.name}" of the automation "${automation.name}" could not be put away`, error)
      }
    }
  }

  /**
   * Archives the task of a run, also with files that only its folder has: nobody is there to ask, and a run that kept its
   * branch or its folder would hold up those after it. Its chat says which files went.
   */
  async #putAway(id: string): Promise<void> {
    const [loses] = await this.#workspaces.losses([id])
    this.#store.markTidied(await this.#workspaces.archive(id, { losing: null }))
    const last = this.#store.listChats(id).at(-1)?.lastTurn
    if (!last || !loses) return
    const went = [
      ...(loses.names.length > 0
        ? [`These were only in its folder, so they went with it: ${namesText(loses.names)}.`]
        : []),
      ...(loses.known ? [] : ['Vecdo could not look whether files went with it that were only in its folder.']),
    ]
    if (went.length > 0) this.#runner.notice(last.id, ['Vecdo archived this run by itself.', ...went].join(' '))
  }

  /**
   * Why a run should not start now: its account is paused, or the run before still works, waits for the user, or waits
   * for its limit.
   */
  #busy(automation: Automation): string | null {
    // A pause ends, so the automation stays on and says why this run did not happen.
    const account = this.#store.getAccount(automation.accountId)
    if (isPaused(account, this.#now())) return `You have paused ${account.label}.`
    for (const run of this.#store.listAutomationRuns(automation.id, RECENT_RUNS)) {
      const chat = run.chatId ? this.#store.findChat(run.chatId) : undefined
      const going = chat && this.#going(chat)
      if (going) return going
    }
    return null
  }

  /** Whether a chat still goes on: it works, waits for the user, or waits for its limit to reset to go on by itself. */
  #going(chat: Pick<Chat, 'status' | 'lastTurn' | 'lined'>): string | null {
    if (chat.lined) return 'The run before still waited for its turn to go on.'
    if (chat.status === 'running') return 'The run before still worked.'
    if (chat.status === 'waiting') return 'The run before still waited for you.'
    if (chat.status === 'failed' && chat.lastTurn?.failure?.reason === 'limit' && this.#store.getSettings().goOnAtReset)
      return 'The run before still waited for its limit to reset.'
    return null
  }
}

/** What an automation waits for, and since when. */
const waitsFor = ({ on, since, projectId, trigger }: Automation) => JSON.stringify([on, since, projectId, trigger])

/** Like "dec 10", for the name of the task of a run, and so its branch. */
const dayName = (at: number) =>
  new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toLowerCase()
