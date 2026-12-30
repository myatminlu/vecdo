import { randomUUID } from 'node:crypto'
import {
  type Account,
  type ChatEvent,
  CONTINUE,
  chosenWhilePaused,
  isPaused,
  type Params,
  percentLeft,
  type Turn,
  tightestLimit,
  type WorksWith,
} from '@vecdo/protocol'
import type { Crowded } from './check-queue.ts'
import { notPaidFor } from './key-budget.ts'
import { systemProgram, windowsPowerShell } from './platform.ts'
import { type ChildProcess, spawn } from './processes.ts'
import { type LineTimes, StartLine } from './start-line.ts'
import type { Store } from './store.ts'
import { isFull, keptFrom } from './vecdo-bot-rules.ts'
import { windowsHelper } from './windows-helper.ts'

// While the user is away, work goes on: a task that a limit stopped goes on with the same login when the limit resets,
// one that a shutdown cut off goes on when the engine runs again, and the computer stays awake meanwhile. Each only while
// the user has it on in Settings, and never after the user has written in the chat. With an API key only after a shutdown
// and as far as its budget (`isPaidFor`): what its budget stopped waits for the user, also in the next month. Nothing goes
// on by itself in a task that the user paused, nor anywhere after "Pause all", until they resume (`Store.held`).
//
// Many tasks that go on at the same time do so one after the other (`start-line.ts`), so that they do not slow the
// computer down together.

/** Without a time from the CLI, when it checks again whether a limit has reset. */
const RETRY_MS = 30 * 60_000
/** After the time of a reset, so that the provider has reset it too. */
const AFTER_RESET_MS = 60_000
/** How far apart tasks go on that got another login together, because each start keeps the computer busy for a while. */
export const APART_MS = 5_000
/** Whether two of these work with the same login, model and effort. */
export const isSameWork = (one: WorksWith, other: WorksWith): boolean =>
  one.accountId === other.accountId && one.model === other.model && (one.effort ?? null) === (other.effort ?? null)
/** A turn that a shutdown cut off longer ago than this is the user's to go on with. */
const RECENT_MS = 12 * 60 * 60_000
/** How often in a row a task goes on after a shutdown before it waits for the user, in case it brings the engine down. */
const RESTARTS = 2
/** The longest a timer waits. A later reset is planned again then. */
const LONGEST_MS = 2 ** 31 - 1

/** Keeps the computer from going to sleep by itself while anything holds it. */
export interface Awake {
  hold(key: string): void
  release(key: string): void
  /** The setting may have changed. */
  refresh(): void
  close(): void
}

export class GoingOn {
  readonly #store: Store
  readonly #check: (accountId: string) => Promise<Account>
  readonly #start: (params: Params<'turn.start'>, byHand: boolean) => void
  readonly #instead: (turn: Turn) => Promise<string | null>
  readonly #awake: Awake
  readonly #retryMs: number
  /** The plans to go on, by chat. */
  readonly #timers = new Map<string, NodeJS.Timeout>()
  /** Those whose time has come, one after the other. */
  readonly #line: StartLine
  /** The chats that a limit stopped a moment ago, while it finds out whether and when it goes on with them. */
  readonly #finding = new Set<string>()
  #closed = false

  constructor(parts: {
    store: Store
    /** Asks the CLI what is left of an account, which uses nothing of its plan. */
    check: (accountId: string) => Promise<Account>
    /** Starts a turn in the place of the user. `byHand`: with an account that the user chose although it is paused. */
    start: (params: Params<'turn.start'>, byHand: boolean) => void
    /** Goes on with another login in the place of a paused account, or gives why not (`AccountPauses.instead`). */
    instead: (turn: Turn) => Promise<string | null>
    awake: Awake
    retryMs?: number | undefined
    /** Whether the computer is very busy, as the checks ask it, and how long tasks wait for each other. */
    line?: (LineTimes & { crowded?: Crowded | undefined }) | undefined
  }) {
    this.#store = parts.store
    this.#check = parts.check
    this.#start = parts.start
    this.#instead = parts.instead
    this.#awake = parts.awake
    this.#retryMs = parts.retryMs ?? RETRY_MS
    this.#line = new StartLine({
      ...parts.line,
      changed: (chatId, lined) => {
        this.#store.setLined(chatId, lined)
        // The computer stays awake for those that wait, like for a limit.
        if (lined) this.#awake.hold(waitOf(chatId))
        else if (!this.#timers.has(chatId)) this.#awake.release(waitOf(chatId))
      },
    })
  }

  /**
   * When the engine has started, and again when the user resumes after "Pause all": what waited for a limit waits again,
   * and what a shutdown cut off goes on, one after the other: first where the user wrote last, however often it was cut
   * off since, and then what began last.
   */
  begin(): void {
    if (this.#closed || this.#store.held()) return
    const { goOnAtReset, goOnAfterRestart } = this.#store.getSettings()
    const cutOff: Turn[] = []
    for (const { id, lastTurn } of this.#store.listChats()) {
      // Vecdo Bot is woken anew, and its tasks go on with it after the user has stopped it.
      if (this.#isBot(id) || this.#store.heldWithBot(id)) continue
      if (lastTurn?.status === 'failed' && goOnAtReset) {
        // A notice may have come after it.
        const waits = this.#store.readTurn(lastTurn.id).findLast((event) => event.type === 'turn.waits')
        // One whose limit has reset only waits for a place among the agents of Vecdo Bot, so it looks for one soon.
        if (waits?.type === 'turn.waits') this.#plan(lastTurn, waits.waitsFor === 'agents' ? Date.now() : waits.until)
      }
      if (lastTurn?.status === 'interrupted' && goOnAfterRestart && this.#maySoon(id, lastTurn)) cutOff.push(lastTurn)
    }
    const wrote = new Map(cutOff.map(({ chatId }) => [chatId, this.#store.userWroteTo(chatId) ?? 0]))
    const inOrder = cutOff.toSorted(
      (a, b) => (wrote.get(b.chatId) ?? 0) - (wrote.get(a.chatId) ?? 0) || b.createdAt - a.createdAt,
    )
    for (const turn of inOrder) this.#lineUp(turn, 'goOnAfterRestart')
  }

  /**
   * The turn of a task has come to go on by itself, as `setting` allows: it waits in the line for those before it. Until
   * then the user may do something else with it, and then it leaves the line: write there, pause or archive it, pause
   * everything, or turn that setting off.
   */
  #lineUp(stopped: Turn, setting: 'goOnAtReset' | 'goOnAfterRestart'): void {
    const { id, chatId } = stopped
    this.#line.enter(chatId, {
      wanted: () => !this.#closed && this.#store.getSettings()[setting] && this.#stillLast(stopped),
      start: () => {
        // With what the user chose for it, also while it waited here.
        const turn = this.#store.goesOnAs(stopped)
        // What a limit stopped looks again whether it may: others that waited for the same went on before it.
        if (setting === 'goOnAtReset') {
          const account = this.#store.getAccount(turn.accountId)
          const limits = account.info?.limits ?? []
          if (limits.length > 0 && percentLeft(limits, turn.model) === 0) {
            this.#planAgain(turn, resetOf(account, turn.model))
            return false
          }
          // As many agents of Vecdo Bot work as the user allows: its tasks wait for each other.
          if (isFull(this.#store, chatId)) {
            this.#planAgain(turn, null, 'agents')
            return false
          }
        }
        this.#goOn(turn, setting === 'goOnAfterRestart')
        // Also while it still looks for another login, in the place of a paused one, with which it starts then.
        return this.#finding.has(chatId) || this.#store.findChat(chatId)?.lastTurn?.id !== id
      },
    })
  }

  /**
   * Starts something in a chat at its turn, after those that go on by themselves: for `Pauses`, which goes on with many
   * tasks at once after "Pause all", and for what Vecdo Bot and other agents start (`Runner.useLine`), see
   * `StartLine.enter`.
   */
  inTurn(chatId: string, parts: Parameters<StartLine['enter']>[1]): void {
    this.#line.enter(chatId, parts)
  }

  /** What waited for its turn does not any more, like because its turn was stopped. */
  outOfTurn(chatId: string): void {
    this.#line.leave(chatId)
  }

  /**
   * The folders of tasks are about to go, like when one is archived: meanwhile nothing goes on in them, or an agent would
   * start in a folder that is half gone. Gives what ends that: a task whose folders had to stay waits on in its place.
   */
  leaving(chatIds: string[]): () => void {
    for (const chatId of chatIds) this.#line.hold(chatId)
    return () => {
      for (const chatId of chatIds) this.#line.release(chatId)
    }
  }

  /** Whether nothing else happened in the chat of a turn since, and nothing holds or ended its task. */
  #stillLast({ id, chatId, status }: Turn): boolean {
    const chat = this.#store.findChat(chatId)
    const same = chat?.lastTurn?.id === id && chat.lastTurn.status === status
    if (!same || this.#store.held(chatId)) return false
    return this.#store.findWorkspace(chat.workspaceId)?.archivedAt === null
  }

  /** Every event the engine has stored. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (event.type === 'turn.started') {
      // Something new happens in the chat, so nothing waits there any more.
      this.#cancel(chatId)
      this.#awake.hold(turnId)
    }
    const ended =
      event.type === 'turn.finished' ||
      event.type === 'turn.failed' ||
      event.type === 'turn.stopped' ||
      event.type === 'turn.paused'
    if (ended) this.#awake.release(turnId)
    // The user stopped or paused a task that waited for its turn: it does not go on.
    if (event.type === 'turn.stopped' || event.type === 'turn.paused') this.#cancel(chatId)
    if (event.type === 'turn.failed' && event.reason === 'limit' && !this.#isBot(chatId)) {
      this.#finding.add(chatId)
      void this.#limited(turnId, event.kept === true)
        .catch((error) => console.error(`Turn ${turnId} cannot wait for its limit`, error))
        .finally(() => this.#finding.delete(chatId))
    }
  }

  /**
   * Whether it goes on with a chat by itself, for whoever would tell someone that the chat waits (`wakes.ts`): it has
   * planned to, also while the chat waits for its turn, it still finds out, or it does not.
   */
  goesOn(chatId: string): 'yes' | 'finding' | 'no' {
    if (this.#finding.has(chatId)) return 'finding'
    return this.#timers.has(chatId) || this.#line.has(chatId) ? 'yes' : 'no'
  }

  /** The chat of Vecdo Bot never goes on with an old turn: it is woken anew (vecdo-bot.ts). */
  #isBot(chatId: string): boolean {
    return this.#store.getBot().chatId === chatId
  }

  /** The settings have changed: a plan whose switch is off now ends when it is due, and the computer may sleep again. */
  refresh(): void {
    this.#line.look()
    this.#awake.refresh()
  }

  /** The engine is about to end: nothing that waits for its turn starts any more. It is in the line again after that. */
  rest(): void {
    this.#line.close()
  }

  close(): void {
    this.#closed = true
    this.#line.close()
    for (const chatId of [...this.#timers.keys()]) this.#cancel(chatId)
    this.#awake.close()
  }

  /**
   * A limit stopped a turn: it waits for the limit of the login that worked last, and says until when. `kept`: it did not
   * begin, because that login had less than the user keeps, so it waits for the reset of the limit that leaves so little.
   */
  async #limited(turnId: string, kept = false): Promise<void> {
    const failed = this.#store.findTurn(turnId)
    if (!failed || !this.#store.getSettings().goOnAtReset) return
    const turn = this.#store.goesOnAs(failed)
    const account = this.#store.getAccount(turn.accountId)
    // A key costs money, and what it may spend next month is the user's to decide.
    if (account.kind === 'key' || account.removedAt) return
    const checked = await this.#check(account.id).catch(() => account)
    if (this.#closed || this.#store.getChat(turn.chatId).lastTurn?.id !== turn.id) return
    // Another login was chosen for it meanwhile.
    if (this.#store.goesOnAs(failed).accountId !== account.id) return this.#limited(turnId, kept)
    // One that was chosen for it since has something left: it need not wait for that.
    const free = turn.accountId !== failed.accountId && percentLeft(checked.info?.limits ?? [], turn.model) > 0
    const keptUntil = kept ? (tightestLimit(checked.info?.limits ?? [], turn.model)?.resetsAt ?? null) : null
    const until = resetOf(checked, turn.model) ?? (free ? Date.now() : keptUntil)
    // A task never goes on with an account that the user has paused by then, so it does not wait for it either.
    if (isPaused(checked, until ?? Date.now())) {
      const text = `${checked.label} is paused when its limit resets, so the task waits for you. Choose another account to go on.`
      this.#waitsForYou(turn, text)
      return
    }
    this.#store.append(turn, { type: 'turn.waits', accountId: account.id, until })
    this.#plan(turn, until)
  }

  /**
   * The time of a plan has come and it cannot go on yet: its limit has not reset, or it has and as many agents of Vecdo
   * Bot work as the user allows (`agents`). The chat says what it waits for now, once.
   */
  #planAgain(turn: Turn, until: number | null, waitsFor?: 'agents'): void {
    const told = this.#store.readTurn(turn.id).findLast((event) => event.type === 'turn.waits')
    if (told?.type === 'turn.waits' && (told.until !== until || told.waitsFor !== waitsFor)) {
      const { accountId } = turn
      this.#store.append(turn, { type: 'turn.waits', accountId, until, ...(waitsFor ? { waitsFor } : {}) })
    }
    this.#plan(turn, until)
  }

  /**
   * The user chose with what tasks go on that may wait for a limit (vecdo-bot-switch.ts). Those that do wait go on with
   * it soon, not when the login before it resets, each at its turn. Those in the line already take it when theirs comes.
   */
  chosen(chatIds: string[]): void {
    const waiting = chatIds.filter((chatId) => this.#timers.has(chatId))
    for (const chatId of waiting) {
      const { lastTurn } = this.#store.getChat(chatId)
      if (!lastTurn) continue
      const { accountId, model } = this.#store.goesOnAs(lastTurn)
      // Taken back to one that is still at its limit, it waits for that again.
      const until = resetOf(this.#store.getAccount(accountId), model) ?? Date.now()
      this.#store.append(lastTurn, { type: 'turn.waits', accountId, until })
      this.#plan(lastTurn, until)
    }
  }

  #plan(turn: Turn, until: number | null): void {
    this.#cancel(turn.chatId)
    const at = until === null ? Date.now() + this.#retryMs : until + Math.min(AFTER_RESET_MS, this.#retryMs)
    const timer = setTimeout(
      () => void this.#due(turn.id).catch((error) => console.error(`Turn ${turn.id} could not go on`, error)),
      Math.min(LONGEST_MS, Math.max(0, at - Date.now())),
    )
    this.#timers.set(turn.chatId, timer)
    this.#awake.hold(waitOf(turn.chatId))
  }

  #cancel(chatId: string): void {
    clearTimeout(this.#timers.get(chatId))
    this.#timers.delete(chatId)
    this.#line.leave(chatId)
    this.#awake.release(waitOf(chatId))
  }

  /** The time of a plan has come: it goes on when the limit has reset and nobody has written in the chat since. */
  async #due(turnId: string): Promise<void> {
    const stopped = this.#store.findTurn(turnId)
    if (!stopped) return
    const turn = this.#store.goesOnAs(stopped)
    const stillWaits = () =>
      !this.#closed &&
      this.#store.getSettings().goOnAtReset &&
      this.#store.getChat(turn.chatId).lastTurn?.id === turn.id
    // Held by the user: it waits again when they resume (`begin`), and the computer may sleep meanwhile.
    if (!stillWaits() || this.#store.held(turn.chatId)) return this.#cancel(turn.chatId)
    const account = this.#store.listAccounts().find(({ id }) => id === turn.accountId)
    if (!account) return this.#cancel(turn.chatId)
    const checked = await this.#check(account.id).catch(() => null)
    if (!stillWaits() || this.#store.held(turn.chatId)) return this.#cancel(turn.chatId)
    // Another login, model or effort was chosen for it meanwhile.
    if (!isSameWork(this.#store.goesOnAs(stopped), turn)) return this.#due(turnId)
    const limits = checked?.info?.limits ?? []
    if (!checked || (limits.length > 0 && percentLeft(limits, turn.model) === 0))
      return this.#planAgain(turn, checked ? resetOf(checked, turn.model) : null)
    // As many agents of Vecdo Bot work as the user allows: its tasks wait for each other.
    if (isFull(this.#store, turn.chatId)) return this.#planAgain(turn, null, 'agents')
    this.#cancel(turn.chatId)
    // The limit of a login resets for all that wait for it at once.
    this.#lineUp(turn, 'goOnAtReset')
  }

  /**
   * Whether a turn that a shutdown cut off goes on: it was a moment ago, and that does not keep happening. Only turns
   * count, so a task that was still waiting for its turn when the engine ended again has not gone on, and loses no try.
   */
  #maySoon(chatId: string, stopped: Turn): boolean {
    const turn = this.#store.goesOnAs(stopped)
    if (Date.now() - (turn.endedAt ?? turn.createdAt) > RECENT_MS) return false
    const account = this.#store.listAccounts().find(({ id }) => id === turn.accountId)
    if (!account) return false
    const unpaid = notPaidFor(account)
    if (unpaid) {
      const set = account.budget === null ? 'Set one' : 'Set a higher one'
      const text = `The task was cut off, and it does not go on by itself, because ${unpaid}. ${set} in Settings › Accounts or choose another account, then press Continue.`
      this.#waitsForYou(turn, text)
      return false
    }
    const { workspaceId } = this.#store.getChat(chatId)
    const turns = this.#store.listTurns(workspaceId).filter((other) => other.chatId === chatId)
    const cutOff =
      turns.length - 1 - turns.findLastIndex((other) => other.status !== 'interrupted' || !this.#byVecdo(other))
    if (cutOff >= RESTARTS) {
      const text = `The task was cut off ${cutOff} times in a row after it went on by itself, so it waits for you now.`
      this.#waitsForYou(turn, text)
      return false
    }
    return true
  }

  #byVecdo(turn: Turn): boolean {
    const [started] = this.#store.readTurn(turn.id)
    return started?.type === 'turn.started' && started.byVecdo === true
  }

  /**
   * With the login, model and effort of the turn, like the user's "Continue", or with another login when the user paused
   * that one meanwhile. When that cannot start, like with a login that is someone else now, the chat says why, so that
   * the user is not left waiting. `same`: it only goes on with what was cut off, so also with an account that the user
   * chose by hand although it is paused.
   */
  #goOn(turn: Turn, same = false): void {
    const { chatId, accountId, model, effort } = turn
    const account = this.#store.getAccount(accountId)
    const byHand = same && chosenWhilePaused(account, turn)
    if (isPaused(account) && !byHand) {
      this.#finding.add(chatId)
      void this.#instead(turn)
        .then((why) => why && !this.#closed && this.#waitsForYou(turn, why))
        .catch((error) => console.error(`Vecdo could not go on in ${chatId}`, error))
        .finally(() => this.#finding.delete(chatId))
      return
    }
    // A task of Vecdo Bot takes nothing at a reset of what the user keeps of each login, like of their week.
    const kept = same ? null : keptFrom(this.#store, chatId, account, model)
    if (kept) {
      this.#waitsForYou(turn, `${kept} So the task waits for you.`)
      return
    }
    try {
      this.#start({ id: randomUUID(), chatId, accountId, model, effort, text: CONTINUE }, byHand)
    } catch (error) {
      console.error(`Vecdo could not go on in ${chatId}`, error)
      const text = `Vecdo could not go on by itself: ${error instanceof Error ? error.message : String(error)}`
      this.#waitsForYou(turn, text)
    }
  }

  /** Says once that the task waits for the user, who has to go on with it: the chat shows it open, never folded. */
  #waitsForYou(turn: Turn, text: string): void {
    const last = this.#store.readTurn(turn.id).at(-1)
    // Not a note that asks nothing of the user, like of what Vecdo put back in git after the turn (turn-git.ts).
    if (last?.type === 'notice' && last.needsYou) return
    this.#store.append(turn, { type: 'notice', text, needsYou: true })
  }
}

const waitOf = (chatId: string) => `wait:${chatId}`

/**
 * Whether a turn is only Vecdo going on with the turn `before`, like after a restart: the same work, right after it in the
 * chat. Not when it brings anything new, like news of other tasks or a step that the user let it do, nor when somebody
 * wrote in between.
 */
export function goesOnFrom(store: Store, turn: Turn, before: string): boolean {
  const [started] = store.readTurn(turn.id)
  if (started?.type !== 'turn.started' || !started.byVecdo || started.text !== CONTINUE) return false
  if (started.letDo || started.woke || started.news) return false
  const { workspaceId } = store.getChat(turn.chatId)
  const turns = store.listTurns(workspaceId).filter(({ chatId }) => chatId === turn.chatId)
  return turns[turns.findIndex(({ id }) => id === turn.id) - 1]?.id === before
}

/** When the limits of an account that are used up for a model reset, the last of them. `null` when the CLI did not say. */
export function resetOf(account: Account, model: string, now = Date.now()): number | null {
  const times = (account.info?.limits ?? [])
    .filter((w) => w.model === null || model.toLowerCase().includes(w.model.toLowerCase()))
    .filter((w) => w.usedPercent >= 100 && w.resetsAt !== null && w.resetsAt > now)
    .map(({ resetsAt }) => resetsAt as number)
  return times.length > 0 ? Math.max(...times) : null
}

/**
 * Keeps the computer awake with the program of its system while anything holds it and the user wants it: caffeinate on
 * macOS, which ends with the engine, systemd-inhibit on Linux, and PowerShell on Windows, which tells Windows that the
 * system is needed until the engine ends. Without such a program it does nothing.
 */
export function systemAwake(wanted: () => boolean): Awake {
  const holders = new Set<string>()
  let child: ChildProcess | null = null
  const command =
    process.platform === 'darwin'
      ? ['/usr/bin/caffeinate', '-i', '-s', '-w', String(process.pid)]
      : process.platform === 'linux'
        ? [
            systemProgram('systemd-inhibit'),
            '--what=idle:sleep',
            '--who=Vecdo',
            '--why=Agents work',
            systemProgram('tail'),
            `--pid=${process.pid}`,
            '-f',
            '/dev/null',
          ]
        : process.platform === 'win32'
          ? awakeOnWindows()
          : null
  const update = () => {
    const awake = holders.size > 0 && wanted()
    if (awake && !child && command) {
      const [program = '', ...args] = command
      const started = spawn(program, args, { stdio: 'ignore', windowsHide: true })
      started.on('error', () => {}) // not on this computer
      started.on('exit', () => {
        if (child === started) child = null
      })
      child = started
    }
    if (!awake && child) {
      child.kill()
      child = null
    }
  }
  return {
    hold(key) {
      holders.add(key)
      update()
    },
    release(key) {
      holders.delete(key)
      update()
    },
    refresh: update,
    close() {
      holders.clear()
      update()
    },
  }
}

/**
 * What keeps Windows awake until the engine ends it or ends itself: the helper, or else PowerShell, which says
 * ES_SYSTEM_REQUIRED with ES_CONTINUOUS again every half minute while the engine runs.
 */
function awakeOnWindows(): string[] {
  const helper = windowsHelper()
  if (helper) return [helper, 'awake']
  return [windowsPowerShell(), '-NoProfile', '-NonInteractive', '-EncodedCommand', awakePowerShell(process.pid)]
}

/** The PowerShell for `awakeOnWindows`, encoded, so that no quotes are in the way. */
function awakePowerShell(pid: number): string {
  const script = [
    '$power = Add-Type -Name Power -Namespace Vecdo -PassThru -MemberDefinition \'[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);\'',
    `$engine = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    'while ($engine -and -not $engine.HasExited) { [void]$power::SetThreadExecutionState([uint32]2147483649); Start-Sleep -Seconds 30 }',
  ].join('\n')
  return Buffer.from(script, 'utf16le').toString('base64')
}
