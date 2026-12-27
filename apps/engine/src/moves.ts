import {
  type ChatEvent,
  type Params,
  type Project,
  RequestError,
  type Result,
  type TurnEvent,
  type Workspace,
} from '@vecdo/protocol'
import type { Context } from './context.ts'
import type { Adapters } from './runner.ts'
import type { Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

// A chat that was started in the wrong project, as the owner asked on 2026-12-23: the tasks that it starts are in the
// right one, but the chat itself, its notes and its pages stay where it was started. So it goes to where its tasks are:
// by itself when all of them are in one other project and its own folder has no work, or by hand, any task without work.
//
// By itself only once for a chat, and never again after any move there: an Undo is a word of the user. Never into a
// project with Full access from one without: that gives its agent the whole computer, so only the user does it. Nor into
// one where it would have full permission from one where it asks first: that takes away what the user is asked. Nor where
// that changes whether Vecdo Bot leads it, because it leads whole projects: an agent chooses where its tasks begin, and
// with that it would choose who answers what it asks.

/** After the end of a turn: what Vecdo or the user goes on with at once there comes first. */
const AFTER_MS = 1_500

export class Moves {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #context: Context
  readonly #adapters: Adapters
  readonly #runs: (workspaceId: string) => Promise<boolean>
  readonly #afterMs: number
  readonly #timers = new Map<string, NodeJS.Timeout>()
  #closed = false

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    context: Context
    adapters: Adapters
    /** Whether a program runs in a terminal of a task, which would end when its folder goes. */
    terminalRuns: (workspaceId: string) => Promise<boolean>
    afterMs?: number | undefined
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#context = parts.context
    this.#adapters = parts.adapters
    this.#runs = parts.terminalRuns
    this.#afterMs = parts.afterMs ?? AFTER_MS
  }

  close(): void {
    this.#closed = true
    for (const timer of this.#timers.values()) clearTimeout(timer)
    this.#timers.clear()
  }

  /** The user moves a task, with the tasks of its chats that they named. */
  async move({ id, projectId, tasks = [] }: Params<'workspace.move'>): Promise<Result<'workspace.move'>> {
    const led = new Set(this.#ledBy(id).map((member) => member.id))
    const strange = tasks.find((task) => !led.has(task))
    if (strange) throw new RequestError('invalid', `${strange} is no task of this chat`)
    const from = this.#store.getProject(this.#store.getWorkspace(id).projectId)
    const moved = await this.#go(id, projectId)
    const stayed: Result<'workspace.move'>['stayed'] = []
    const along: string[] = []
    for (const task of tasks) {
      try {
        const member = await this.#go(task, projectId)
        if (!member) continue
        along.push(task)
        this.#say(member, { did: 'moved', by: 'user', from, tasks: [] })
      } catch (error) {
        if (!(error instanceof RequestError)) throw error
        stayed.push({ name: this.#store.getWorkspace(task).name, why: error.message })
      }
    }
    if (moved) this.#say(moved, { did: 'moved', by: 'user', from, tasks: along })
    return { workspace: this.#store.getWorkspace(id), stayed }
  }

  /** Every event the engine has stored: when a chat rests, it may be in the wrong project. */
  heard({ chatId, event }: ChatEvent): void {
    if (this.#closed || event.type !== 'turn.finished') return
    clearTimeout(this.#timers.get(chatId))
    const timer = setTimeout(() => {
      this.#timers.delete(chatId)
      void this.look(chatId).catch((error: unknown) => {
        // It works again, has work of its own, or its folder cannot go now: it stays, and the next end looks again.
        if (!(error instanceof RequestError)) console.error(`The chat ${chatId} could not be moved`, error)
      })
    }, this.#afterMs)
    timer.unref()
    this.#timers.set(chatId, timer)
  }

  /** Moves the task of a chat to the project of its tasks when it was started in the wrong one, or offers it. */
  async look(chatId: string): Promise<void> {
    const chat = this.#store.findChat(chatId)
    if (!chat || this.#closed) return
    const workspace = this.#store.getWorkspace(chat.workspaceId)
    const to = this.#belongsTo(workspace)
    if (!to) return
    const from = this.#store.getProject(workspace.projectId)
    const why = this.#changesOf(workspace, from, to)
    if (why.length > 0) {
      this.#say(workspace, { did: 'offered', by: 'engine', from, to, tasks: [], why })
      return
    }
    if (await this.#runs(workspace.id)) return
    const moved = await this.#go(workspace.id, to.id)
    if (moved) this.#say(moved, { did: 'moved', by: 'engine', from, tasks: [] })
  }

  /** The one other project in which all tasks of a chat are, when Vecdo may move the chat there by itself. */
  #belongsTo(workspace: Workspace): Project | null {
    const { id, projectId, leadChatId, automationId, archivedAt } = workspace
    // A task of another chat is where that one put it, and a run of an automation where the user put the automation.
    if (leadChatId !== null || automationId !== null || archivedAt !== null) return null
    if (this.#store.getBot().workspaceId === id) return null
    const places = new Set(this.#ledBy(id).map((member) => member.projectId))
    const [only] = places
    if (places.size !== 1 || only === undefined || only === projectId) return null
    const [from, to] = [this.#store.getProject(projectId), this.#store.getProject(only)]
    // This computer is a place to lead tasks of every project from.
    if (from.computer || to.computer) return null
    return this.#store.listChats(id).some((chat) => this.#store.movesOf(chat.id).length > 0) ? null : to
  }

  /**
   * What a move of a task changes that only the user decides, and so is never done by itself. Empty for nothing. Who
   * leads the two projects counts also while everything is handed over (`leadsProject`). A task that is led otherwise than
   * its project, like one that the user took back alone, has a word of its own, which goes with it.
   */
  #changesOf({ id }: Workspace, from: Project, to: Project): Why[] {
    const led = this.#store.handedOver().has(id)
    const leads = led === this.#store.leadsProject(from) ? this.#store.leadsProject(to) : led
    // By the chat, because one that asked something when full permission came on by itself still asks (`asks`).
    const free = this.#store
      .listChats(id)
      .some((chat) => !this.#store.fullPermissionIn(chat.id) && this.#store.fullPermissionIn(chat.id, to))
    return [
      ...(to.access === 'full' && from.access !== 'full' ? (['full'] as const) : []),
      ...(free ? (['permission'] as const) : []),
      ...(leads !== led ? [leads ? ('led' as const) : ('unled' as const)] : []),
    ]
  }

  /** The tasks that the chats of a task have started, also archived ones. */
  #ledBy(workspaceId: string): Workspace[] {
    const chats = new Set(this.#store.listChats(workspaceId).map(({ id }) => id))
    return this.#store
      .listWorkspaces()
      .filter(({ id, leadChatId }) => id !== workspaceId && leadChatId !== null && chats.has(leadChatId))
  }

  /** Moves one task with all that Vecdo has of it. `null`: it is there already. */
  #go(id: string, projectId: string): Promise<Workspace | null> {
    // In the same step in which the task changes over, so that a turn which starts next finds everything there.
    return this.#workspaces.move(id, projectId, (from, to) => {
      for (const chat of this.#store.listChats(id)) {
        for (const { family, id: session } of this.#store.conversationsOf(chat.id)) {
          const adapter = this.#adapters[family]
          if (adapter.followTask && !adapter.followTask(session, from.path, to.path))
            this.#store.forgetSession(chat.id, family)
        }
      }
      try {
        this.#context.moveTask(from, to)
      } catch (error) {
        // The chat is what counts. Its notes are made again from the database, but for its plan and its pages.
        console.error(`The notes of "${to.name}" could not go along`, error)
      }
    })
  }

  /** Says in each chat of a task what happened, where its agents hear it too (`Runner`). */
  #say(
    workspace: Workspace,
    said: {
      did: 'moved' | 'offered'
      by: 'user' | 'engine'
      from: Project
      to?: Project
      tasks: string[]
      why?: Why[]
    },
  ): void {
    const { did, by, tasks, why } = said
    const place = ({ id, name }: Project) => ({ projectId: id, name })
    const from = place(said.from)
    const to = place(said.to ?? this.#store.getProject(workspace.projectId))
    for (const { lastTurn } of this.#store.listChats(workspace.id))
      if (lastTurn)
        this.#store.append(lastTurn, { type: 'task.moved', did, by, from, to, tasks, ...(why ? { why } : {}) })
  }
}

type Why = NonNullable<Extract<TurnEvent, { type: 'task.moved' }>['why']>[number]
