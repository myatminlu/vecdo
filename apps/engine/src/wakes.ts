import { randomUUID } from 'node:crypto'
import {
  type Chat,
  type ChatEvent,
  CONTINUE,
  isPaused,
  leftNow,
  type Turn,
  type TurnEvent,
  type Woke,
  type WokeTask,
  type Workspace,
  waitsWords,
} from '@vecdo/protocol'
import { ENDED_NOTE, ENDED_THERE, STOPPED_THERE } from './enough-words.ts'
import { WAKE_TELLS, type WakeNews, wakeText } from './instructions.ts'
import { familyNote, mainOf, managesOf } from './managing.ts'
import { withoutSecrets } from './masking.ts'
import type { StatesOf } from './stands-words.ts'
import type { Store, Wake } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { closedKeyIn, loginFirst } from './vecdo-bot-rules.ts'

// Telling the lead, as the owner decided on 2026-12-19 (phase P0 of Vecdo Bot): a chat that split off tasks is told
// when one of them finishes, asks or fails, so that neither its agent has to poll nor the user to carry the news.
//
// What happened is stored in the wake queue before anything is sent, so it survives the end of the engine. Nothing in
// it is taken from an agent: a row says only what happened where, and everything that is told is read from the database
// again at the moment the chat is woken. What is no longer so by then, like a question that was answered or a task
// that went on, is dropped. A wake-up is one turn in the lead chat for all that waits, with the account and model that
// worked there last, never another one, and with an API key only as far as its budget. It gives the lead no new right:
// questions and permissions of its tasks still go to the user.
//
// Never woken: a chat that does not rest after a finished turn, so not one that works, that the user stopped or paused,
// that failed or waits at a limit, which keep their own rules; a chat that is gone or put away; and a reviewer, the
// Decider or a title, which are no chats and start no tasks. A task of a task tells the chat at the top only, which no
// task leads, so two chats never wake each other in a circle.
//
// Nothing counts how often a chat is woken, as the owner decided on 2026-12-23: a lead of many tasks is woken often for
// good reasons. What keeps useless wake-ups away is that each thing is told once, that all that comes while the chat
// works is told together when it rests, and that a wake-up that failed is tried again only after a while.
//
// The queue is also what tells Vecdo Bot (P1): a new kind is a new `kind` of a row and a case in `#look`. Of the tasks of a
// main chat that the bot leads, only the one of the two who manages them is told (managing.ts): the main chat, and the bot
// only of what stays unsolved there, or the bot alone.

/** How long questions and failures are gathered before the lead is told: a task waits for an answer meanwhile. */
const SOON_MS = 5_000
/** How long finished tasks are gathered, so that several that end together are told in one turn. */
const FINISHED_MS = 60_000
/** How long the main chat of a task that failed or waits has to solve it, before Vecdo Bot is told of it. */
const UNSOLVED_MS = 5 * 60_000
/** When it looks again at what Vecdo itself still decides, like whether the Decider goes on with a task. */
const AGAIN_MS = 5_000
/** How long it waits for that at most, before it tells what is so now. */
const PATIENCE_MS = 30 * 60_000
/** When it tries again after the account of the lead could not work, like one that is paused or has nothing left. */
const LATER_MS = 5 * 60_000
/** A turn that a shutdown cut off within this time was cut off by the shutdown before this start. */
const JUST_NOW_MS = 5 * 60_000
const HOUR_MS = 60 * 60_000
/** How long what was sent or dropped is kept, for whoever asks why a chat was or was not woken. */
const KEPT_MS = 30 * 24 * HOUR_MS

export interface WakeDelays {
  soonMs: number
  finishedMs: number
  unsolvedMs: number
  againMs: number
  laterMs: number
}

/**
 * Whether Vecdo goes on with a chat by itself soon, like when its limit resets: it does, it still finds out, or it does not,
 * also where the user can end the wait before that (`GoingOn.waitsForUser`).
 */
export type GoesOn = 'yes' | 'finding' | 'no'

/** `inMs`: when to look again, a moment later unless it says so. */
export type Looked = { ready: WakeNews & { workspaceId: string } } | { later: true; inMs?: number } | { gone: string }

/** A row that is still so, with what it tells. */
export interface Ready {
  wake: Wake
  news: WakeNews & { workspaceId: string }
}

/**
 * What Vecdo Bot does in its own way (vecdo-bot.ts): its chat is told of the same things from the same queue, but it
 * has brakes of its own, works in a new session each time, and is told of more kinds.
 */
export interface BotWakes {
  /** Whether a chat is the one of Vecdo Bot. */
  is(chatId: string): boolean
  isAwake(): boolean
  /** Whether it answers the questions of this task, so that it is asked before anyone else. */
  isAnswering(chatId: string): boolean
  /** What is so now of a row of one of its own kinds, `null` for one that the queue knows. */
  look(wake: Wake, now: number): Looked | null
  /** Wakes it for all of this. `null`: it was woken, else in how many milliseconds to look again. */
  tell(chatId: string, ready: Ready[]): number | null
}

export class Wakes {
  readonly #store: Store
  readonly #start: (params: TurnParams, woke: Woke) => void
  readonly #goesOn: (chatId: string) => GoesOn
  readonly #stateOf: StatesOf
  readonly #held: (chatId: string) => boolean
  readonly #isQuiet: (turnId: string) => boolean
  readonly #delays: WakeDelays
  readonly #now: () => number
  readonly #bot: BotWakes | null
  /** When each lead is looked at next, by its chat. */
  readonly #timers = new Map<string, NodeJS.Timeout>()
  #closed = false

  constructor(parts: {
    store: Store
    /** Starts the turn of a wake-up, as Vecdo, or throws when it cannot start now. */
    start: (params: TurnParams, woke: Woke) => void
    goesOn: (chatId: string) => GoesOn
    /**
     * Whether nothing may start by itself in a chat now, like while the user has paused everything. What waits stays in
     * the queue meanwhile, and `begin` tells it when that is over.
     */
    held?: ((chatId: string) => boolean) | undefined
    /** Whether a turn ends because the user marked its task as done: then there is nothing that anybody has to be told. */
    isQuiet?: ((turnId: string) => boolean) | undefined
    delays?: Partial<WakeDelays> | undefined
    now?: (() => number) | undefined
    bot?: BotWakes | undefined
    /** How a task stands now (task-states.ts). */
    stateOf: StatesOf
  }) {
    this.#store = parts.store
    this.#stateOf = parts.stateOf
    this.#bot = parts.bot ?? null
    this.#start = parts.start
    this.#goesOn = parts.goesOn
    this.#held = parts.held ?? (() => false)
    this.#isQuiet = parts.isQuiet ?? (() => false)
    this.#delays = {
      ...{ soonMs: SOON_MS, finishedMs: FINISHED_MS, unsolvedMs: UNSOLVED_MS, againMs: AGAIN_MS, laterMs: LATER_MS },
      ...parts.delays,
    }
    this.#now = parts.now ?? Date.now
  }

  /** When the engine has started, and when nothing is held any more: what waited in the queue is looked at again. */
  begin(): void {
    if (this.#closed) return
    this.#store.forgetWakes(this.#now() - KEPT_MS)
    // What an engine before 2026-12-23 held back because a chat was woken often is told now.
    const held = this.#store.listWakes({ status: ['held'] })
    this.#store.changeWakes(ids(held), { status: 'waiting', reason: null })
    const waiting = this.#store.listWakes({ status: ['waiting'] })
    // The engine ended between the start of a turn and the note that it told them.
    const told = waiting.filter(({ turnId }) => turnId !== null && this.#store.findTurn(turnId))
    this.#store.changeWakes(ids(told), { status: 'sent', endedAt: this.#now() })
    // A wake-up that a shutdown cut off before its agent read it has told nobody, also when Vecdo went on there since.
    for (const turnId of new Set(this.#store.listWakes({ status: ['sent'] }).map((wake) => wake.turnId))) {
      if (turnId && this.#store.findTurn(turnId)?.status === 'interrupted') this.#unread(turnId)
    }
    // A shutdown cut a task off a moment ago, which no event said while anyone listened: its lead is told when Vecdo
    // does not go on with it by itself.
    for (const { id, lastTurn } of this.#store.listChats()) {
      if (lastTurn?.status !== 'interrupted' || this.#now() - (lastTurn.endedAt ?? 0) > JUST_NOW_MS) continue
      this.#put(id, lastTurn.id, { kind: 'task.waits', id: `waits:${lastTurn.id}`, inMs: this.#delays.soonMs })
    }
    for (const chatId of new Set(this.#store.listWakes({ status: ['waiting'] }).map((wake) => wake.chatId))) {
      this.plan(chatId)
    }
  }

  close(): void {
    this.#closed = true
    for (const timer of this.#timers.values()) clearTimeout(timer)
    this.#timers.clear()
  }

  /** Every event the engine has stored. What a lead is to be told is in the queue before this returns. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (this.#closed) return
    // A wake-up that failed or that the user paused before its agent read it has told nobody.
    if (event.type === 'turn.failed' || event.type === 'turn.paused') this.#unread(turnId)
    // A chat that is told may rest now.
    if (isEnd(event)) this.plan(chatId)
    const what = this.#isQuiet(turnId) ? null : this.#happened(turnId, event)
    if (what) this.#put(chatId, turnId, what)
    if (event.type === 'jobs' && event.waiting) this.leaves(chatId)
  }

  /**
   * The agent of a chat only waits for its commands now, and asked the user something at the end of its answer. While they
   * are not asked, Vecdo Bot is told of it, as it is of a task that finished: nobody else would hear of it before the
   * commands end. Not of a task that its main chat manages, whose questions stand on the list of the user until it ends.
   */
  leaves(chatId: string): void {
    const asked = this.#closed ? null : this.#store.asksAtRest(chatId)
    if (!asked || !this.#store.withoutAsking(chatId)) return
    const { turnId, at } = asked
    this.#put(chatId, turnId, { kind: 'task.left', id: `left:${turnId}:${at}`, inMs: this.#delays.soonMs, again: true })
  }

  /** Puts what happened in a task into the queue of everyone who is told of it. */
  #put(chatId: string, turnId: string, what: Happened): void {
    const about = { chatId, turnId, ...(what.decisionId ? { decisionId: what.decisionId } : {}) }
    for (const told of this.#toldOf(chatId, turnId, what)) {
      const { lead, kind, id, inMs } = { ...what, ...told }
      if (this.#store.addWake({ id, chatId: lead, kind, about, dueAt: this.#now() + inMs }, what.again)) this.plan(lead)
    }
  }

  /**
   * Who manages the tasks of a main chat has changed (managing.ts), or Vecdo Bot does not lead it any more: what still
   * waits for the one before is told to the one who does now. `since`: Vecdo Bot managed them until now, from then on, so
   * the main chat is told how each stands that ended meanwhile, and what each asks that still waits, of which it has heard
   * nothing. What it was told already has the same id, and is not told twice.
   */
  passOn(tasks: readonly string[], since: number | null): void {
    const own = new Set(tasks)
    for (const wake of this.#store.listWakes({ status: ['waiting'] })) {
      const { chatId, turnId, decisionId } = wake.about
      const kind = PASSED[wake.kind]
      if (!own.has(chatId) || !kind) continue
      this.#drop([wake], 'Someone else manages it now.')
      const id = `${kind}:${decisionId ?? turnId}`
      const inMs = Math.max(0, wake.dueAt - this.#now())
      this.#put(chatId, turnId, { kind: wake.kind, id, inMs, again: true, ...(decisionId ? { decisionId } : {}) })
    }
    if (since === null) return
    for (const { id: decisionId, chatId, turnId } of this.#store.listDecisions({ status: 'waiting' })) {
      if (own.has(chatId)) this.#put(chatId, turnId, this.#asks(decisionId))
    }
    for (const chatId of own) {
      const last = this.#store.findChat(chatId)?.lastTurn
      if (!last?.endedAt || last.endedAt < since) continue
      const waits = last.failure?.reason === 'limit' || last.status === 'interrupted'
      const is = waits ? 'waits' : last.status === 'finished' || last.status === 'failed' ? last.status : null
      if (is)
        this.#put(chatId, last.id, {
          kind: `task.${is}`,
          id: `${is}:${last.id}`,
          inMs: this.#delays.soonMs,
          again: true,
        })
    }
  }

  /** Whether a chat is told of its tasks: Vecdo Bot while it is on, every other one while the user wants it. */
  #isTold(leadId: string): boolean {
    // Vecdo Bot keeps what happens while it is stopped, for when it goes on.
    if (this.#bot?.is(leadId)) return this.#store.getSettings().vecdoBot?.on === true
    return this.#store.getSettings().wakeLeads === true
  }

  /** What the agent of a chat is told when it starts a task: whether it hears of it, which is only said when it is so. */
  tells(chatId: string, accountId: string): string {
    const chat = this.#store.getChat(chatId)
    const workspace = this.#store.getWorkspace(chat.workspaceId)
    const { leadChatId } = workspace
    // The task of a task belongs to the chat at the top, but the chat of Vecdo Bot is not that chat (`Workspaces`).
    const isTask = leadChatId !== null && !this.#bot?.is(leadChatId)
    const ofBot = this.#store.ledByBot(chatId)
    // Vecdo Bot hears of the tasks of its tasks, also while no other chat is told, when it manages them.
    if (ofBot && (isTask || managesOf(this.#store, { chat, workspace }) === 'bot')) return WAKE_TELLS.lead
    if (!this.#store.getSettings().wakeLeads) return WAKE_TELLS.off
    if (isTask) return WAKE_TELLS.lead
    return closedKeyIn(this.#store, chatId, this.#store.getAccount(accountId)) ? WAKE_TELLS.key : WAKE_TELLS.here
  }

  /** A task asks something. */
  #asks(decisionId: string): Happened {
    return { kind: 'task.asks', id: `asks:${decisionId}`, inMs: this.#delays.soonMs, decisionId, again: true }
  }

  /** What an event means for the lead of its chat, when it means something. */
  #happened(turnId: string, event: ChatEvent['event']): Happened | null {
    const { soonMs, finishedMs } = this.#delays
    if (event.type === 'turn.finished') return { kind: 'task.finished', id: `finished:${turnId}`, inMs: finishedMs }
    // After the tries of Vecdo itself, which all happen before a turn fails.
    if (event.type === 'turn.failed') {
      return event.reason === 'limit'
        ? { kind: 'task.waits', id: `waits:${turnId}`, inMs: soonMs }
        : { kind: 'task.failed', id: `failed:${turnId}`, inMs: soonMs }
    }
    // Asked again when its task goes on after a pause, with the same id: one that was told is not told twice, and one
    // that was dropped while it was kept, because nobody could answer it then, is told now.
    // What nobody is asked, like with full permission, waits for nobody: the end of the turn says what is left.
    if (event.type === 'decision.asked') return event.unasked ? null : this.#asks(event.decisionId)
    // Vecdo said that a task waits for the user, after it could not go on with it by itself: at a limit or after a
    // shutdown, also long after the turn has ended.
    if (event.type === 'notice' && event.needsYou) {
      const turn = this.#store.findTurn(turnId)
      const waits = turn?.status === 'interrupted' || (turn?.status === 'failed' && turn.failure?.reason === 'limit')
      return waits ? { kind: 'task.waits', id: `waits:${turnId}`, inMs: soonMs, again: true } : null
    }
    // Vecdo goes on with it by itself, but only after a sign-in, or maybe days later, when a limit resets that leaves
    // more than the user keeps for themselves. Another login or a word of the user lets it go on before that.
    if (isLongWait(event)) return { kind: 'task.waits', id: `waits:${turnId}`, inMs: soonMs, again: true }
    return null
  }

  /**
   * The chats that are told of what happened in a chat's task: the one that it was split off from, which is the one at
   * the top (`Workspaces`), and Vecdo Bot when it leads the task for the user. None for a chat that nobody leads. Only
   * chats lead: a reviewer, the Decider and a title run in clean sessions that are no chats. Each has rows with ids of
   * its own.
   *
   * When Vecdo Bot leads the main chat of a task that it leads too, only the one is told who manages its tasks. While that is the main chat, the
   * bot is still asked first what a task asks, while it answers, and hears of a task that failed or waits when nobody has
   * solved it after a while.
   */
  #toldOf(
    chatId: string,
    turnId: string,
    { kind, id }: Happened,
  ): (Pick<Happened, 'id'> & Partial<Happened> & { lead: string })[] {
    const chat = this.#store.findChat(chatId)
    if (!chat) return []
    const task = this.#store.getWorkspace(chat.workspaceId)
    const { leadChatId } = task
    const { chatId: botId } = this.#store.getBot()
    const lead = leadChatId ? [{ lead: leadChatId, id }] : []
    const isBots = leadChatId !== botId && this.#store.ledByBot(chatId)
    const isNews = kind !== 'task.finished' || !this.#isRun(task, turnId)
    const bot = botId && isBots && isNews ? [{ lead: botId, id: botRow(id) }] : []
    const main = mainOf(this.#store, task)
    let told = [...lead, ...bot]
    if (kind === 'task.left')
      told = main && managesOf(this.#store, main) === 'main' ? [] : told.filter(({ lead }) => lead === botId)
    else if (main && managesOf(this.#store, main) === 'bot') told = bot
    else if (main && kind === 'task.asks') told = [...lead, ...(this.#bot?.isAnswering(chatId) ? bot : [])]
    else if (main && botId && (kind === 'task.failed' || kind === 'task.waits')) {
      const unsolved = { kind: 'task.unsolved', id: botRow(`unsolved:${id.slice(id.indexOf(':') + 1)}`) }
      return [...lead, { lead: botId, ...unsolved, inMs: this.#delays.unsolvedMs }]
    } else if (main) told = lead
    return told.filter(({ lead }) => lead !== chatId && this.#isTold(lead))
  }

  /**
   * Whether an automation began a turn in a task that Vecdo Bot leads only with its project. That it finished wakes
   * nobody, as before: it stands on the board, and what it asks and that it failed is told.
   */
  #isRun({ handedAt }: Workspace, turnId: string): boolean {
    return !handedAt && this.#store.startOf(turnId)?.automationId !== undefined
  }

  /** Looks at a lead when the first of what waits for it is due, or `inMs` from now. */
  plan(leadId: string, inMs?: number): void {
    if (this.#closed) return
    clearTimeout(this.#timers.get(leadId))
    this.#timers.delete(leadId)
    const waiting = this.#store.listWakes({ chatId: leadId, status: ['waiting'] })
    if (waiting.length === 0) return
    const due = inMs === undefined ? Math.min(...waiting.map(({ dueAt }) => dueAt)) : this.#now() + inMs
    const timer = setTimeout(
      () => {
        this.#timers.delete(leadId)
        try {
          this.#flush(leadId)
        } catch (error) {
          console.error(`The chat ${leadId} could not be told about its tasks`, error)
        }
      },
      Math.max(0, due - this.#now()),
    )
    timer.unref()
    this.#timers.set(leadId, timer)
  }

  /** What waits again after a while, like for the Decider to end its thinking. */
  #later(wakes: Wake[], inMs: number): void {
    const at = this.#now() + inMs
    // Never sooner than it was due: tasks that finished are still gathered for their own time.
    for (const { id, dueAt } of wakes) if (dueAt < at) this.#store.changeWakes([id], { dueAt: at })
  }

  #drop(wakes: Wake[], reason: string): void {
    this.#store.changeWakes(ids(wakes), { status: 'dropped', reason, endedAt: this.#now() })
  }

  /**
   * The turn of a wake-up failed, was cut off, like at a limit, or was paused by the user before its agent said or did
   * anything: it may never have read it, and what goes on there later says only "Continue". So what it told waits
   * again, and is told after the next turn that finishes there. Vecdo Bot is woken however its last turn ended, so there
   * it waits a while first, or a login that fails at once would wake it again and again without a pause.
   * One whose agent worked has read it, and is not told twice.
   */
  #unread(turnId: string): void {
    const told = this.#store.listWakes({ turnId, status: ['sent'] })
    if (told.length === 0 || this.#store.readTurn(turnId).some(isOfAgent)) return
    const inMs = this.#bot?.is(this.#store.findTurn(turnId)?.chatId ?? '') ? this.#delays.laterMs : 0
    const dueAt = this.#now() + inMs
    this.#store.changeWakes(ids(told), { status: 'waiting', turnId: null, endedAt: null, dueAt })
  }

  /**
   * Wakes a lead once for everything that waits for it and is still so, when it rests. What it cannot tell now stays in
   * the queue: the next end of a turn there, or the next time, looks again.
   */
  #flush(leadId: string): void {
    // Nothing says when everything is no longer held, so it looks again by itself, and `begin` looks at once.
    const sleeps = this.#bot?.is(leadId) && !this.#bot.isAwake()
    if (this.#held(leadId) || sleeps) this.plan(leadId, this.#delays.laterMs)
    else if (this.#tell(leadId)) this.plan(leadId)
  }

  /**
   * What waits for a chat and is still so, with what it tells. What is no longer so is dropped, and what Vecdo itself
   * still decides about waits a little longer.
   */
  ready(leadId: string): Ready[] {
    const now = this.#now()
    const ready: Ready[] = []
    for (const wake of this.#store.listWakes({ chatId: leadId, status: ['waiting'] })) {
      const looked = (this.#bot?.is(leadId) ? this.#bot.look(wake, now) : null) ?? this.#look(wake, now)
      if ('ready' in looked) ready.push({ wake, news: looked.ready })
      else if ('gone' in looked) this.#drop([wake], looked.gone)
      else this.#later([wake], looked.inMs ?? this.#delays.againMs)
    }
    return ready
  }

  /** Vecdo Bot is told in its own way. Whether there is more to look at for it at a time to come. */
  #tellBot(bot: BotWakes, leadId: string, waiting: Wake[]): boolean {
    const lead = this.#store.findChat(leadId)
    if (!lead) {
      this.#drop(waiting, 'Its chat is gone.')
      return false
    }
    // It is told when it rests, however its last turn ended: the next one is a new session.
    if (lead.lastTurn?.status === 'running') return false
    const ready = this.ready(leadId)
    if (ready.every(({ wake }) => wake.dueAt > this.#now())) return true
    const again = bot.tell(leadId, ready)
    if (again !== null)
      this.#later(
        ready.map(({ wake }) => wake),
        again,
      )
    return true
  }

  /** Whether there is more to look at for this lead at a time to come. */
  #tell(leadId: string): boolean {
    const now = this.#now()
    const waiting = this.#store.listWakes({ chatId: leadId, status: ['waiting'] })
    if (waiting.length === 0) return false
    if (this.#bot?.is(leadId)) return this.#tellBot(this.#bot, leadId, waiting)
    if (!this.#store.getSettings().wakeLeads) {
      this.#drop(waiting, 'The user turned it off.')
      return false
    }
    const lead = this.#store.findChat(leadId)
    const place = lead && this.#store.getWorkspace(lead.workspaceId)
    if (!lead || !place || place.archivedAt !== null) {
      this.#drop(waiting, 'Its chat is gone or put away.')
      return false
    }
    if (this.#store.isAtRest(leadId)) {
      this.#drop(waiting, ENDED_THERE)
      return false
    }
    // Stopped only for now, it hears of its tasks once the user has let it go on.
    if (this.#store.stopOf(leadId)) return false
    const last = lead.lastTurn && this.#store.goesOnAs(lead.lastTurn)
    if (!last) {
      this.#drop(waiting, 'Its chat never worked, so no account is known for it.')
      return false
    }
    // Only a chat that rests after a turn that finished: one that works is told when it ends, and one that the user
    // stopped or paused, that failed or that waits at a limit is theirs, or the rules of going on, to go on with.
    if (lead.status !== 'finished') return false
    // The Decider may be about to go on in the lead itself.
    if (this.#deciderThinks(lead.id, last.id, last.endedAt ?? now)) {
      this.#later(waiting, this.#delays.againMs)
      return true
    }
    const ready = this.ready(leadId)
    const rows = ready.map(({ wake }) => wake)
    // Nothing of it is due yet, like after the question that was due was answered: the rest waits for its own time.
    if (rows.every(({ dueAt }) => dueAt > now)) return true

    // With who worked there last, and nobody else: never another account or model, and a key only within its budget, and
    // while it is ticked where it has to be. Else it waits until then, but where nobody chose that key and a login goes on
    // in its place (`Runner.start`).
    const account = this.#store.getAccount(last.accountId)
    const isUnlimited = account.kind === 'key' && account.budget === null
    if (isUnlimited || account.removedAt !== null) {
      const why = isUnlimited ? 'works with an API key that has no budget for a month' : 'has no account any more'
      this.#drop(rows, `Its chat ${why}.`)
      return true
    }
    const { left, sure } = leftNow(account, last.model)
    const isClosed = closedKeyIn(this.#store, leadId, account) && !loginFirst(this.#store, leadId, account, last.model)
    if (isPaused(account, now) || (sure && left === 0) || isClosed) {
      this.#later(rows, this.#delays.laterMs)
      return true
    }

    const turnId = randomUUID()
    const tasks: WokeTask[] = ready.map(({ news: { kind, workspaceId, chatId, name, detail } }) => {
      return { kind, workspaceId, chatId, name, detail }
    })
    const text = wakeText(ready.map(({ news }) => news))
    // Noted before the turn, so that an end of the engine right after its start does not tell it twice.
    this.#store.changeWakes(ids(rows), { turnId })
    try {
      const { accountId, model, effort } = last
      this.#start({ id: turnId, chatId: leadId, accountId, model, effort, text }, { tasks })
    } catch (error) {
      console.error(`Vecdo could not wake the chat ${leadId}`, error)
      this.#store.changeWakes(ids(rows), { turnId: null, dueAt: now + this.#delays.laterMs })
      return true
    }
    this.#store.changeWakes(ids(rows), { status: 'sent', endedAt: now })
    return true
  }

  /**
   * What is so now of what a row is about, read from the database: ready to be told, with all that is told; to be
   * looked at later, while Vecdo itself still decides about it; or gone, with why.
   */
  #look(wake: Wake, now: number): Looked {
    const { chatId, turnId, decisionId } = wake.about
    const chat = this.#store.findChat(chatId)
    const task = chat && this.#store.getWorkspace(chat.workspaceId)
    if (!chat || !task || task.archivedAt !== null) return { gone: 'Its task is gone or put away.' }
    const last = chat.lastTurn
    const ofBot = this.#bot?.is(wake.chatId) === true
    const patient = now - wake.createdAt < PATIENCE_MS
    // Where the user stopped the work, what is left is no news for anybody. That they ended it for good is, for who goes on
    // with others.
    const isEnded = this.#store.isAtRest(chatId)
    if (isEnded ? wake.kind !== 'task.finished' : this.#store.isStopped(chatId))
      return { gone: isEnded ? ENDED_THERE : STOPPED_THERE }
    const tell = (detail: string | null, more: Partial<WakeNews> = {}): Looked => ({
      // For another chat, so without what this one keeps as secrets, also where the user typed one, like in its name.
      ready: this.#store.quoted(chatId, {
        ...{
          kind: wake.kind,
          name: this.#store.quoted(chatId, task.name),
          chatId,
          workspaceId: task.id,
          branch: task.branch,
        },
        ...{ detail: detail === null ? null : withoutSecrets(detail), said: isEnded ? null : saidLast(chat) },
        ...{ userSaid: this.#userSaid(turnId), ...more },
        note:
          [
            isEnded && ENDED_NOTE,
            familyNote(
              this.#store,
              { chat, workspace: task },
              { ofBot, kind: wake.kind, turnId, stateOf: this.#stateOf },
            ),
          ]
            .filter(Boolean)
            .join(' ') || null,
      }),
    })
    const isLast = (...statuses: Turn['status'][]) => last?.id === turnId && statuses.includes(last.status)
    if (wake.kind === 'task.asks') {
      const asked = decisionId ? this.#store.findDecision(decisionId) : undefined
      if (asked?.status !== 'waiting') return { gone: 'It was answered, or its turn ended.' }
      // The Decider thinks about it: when it answers, there is nothing to tell.
      if (asked.deciding && patient) return { later: true }
      // Vecdo Bot looks at it first: when it answers, the main chat of the task has nothing to hear of either.
      if (asked.bot?.did === 'looks' && !ofBot && patient) return { later: true }
      const options = asked.options.map(({ label }) => label).join(' · ')
      const question = `${asked.title}${options ? ` — ${options}` : ''}`
      // What the agent said before the question is what it is about, not the end of an answer.
      return tell(question, {
        command: asked.category === 'question' || !asked.detail ? null : withoutSecrets(asked.detail),
        said: null,
      })
    }
    if (wake.kind === 'task.finished') {
      if (!isLast('finished')) return { gone: 'The task went on.' }
      if (patient && this.#deciderThinks(chatId, turnId, wake.createdAt)) return { later: true }
      const plans = this.#store.listFollowUps().filter((one) => one.chatId === chatId && one.status === 'waiting')
      const next = isEnded ? undefined : plans.toSorted((a, b) => a.dueAt - b.dueAt)[0]
      return tell(null, next ? { againAt: clock(next.dueAt) } : {})
    }
    if (wake.kind === 'task.failed') {
      if (!isLast('failed')) return { gone: 'The task went on.' }
      return tell(last?.failure?.message ?? null)
    }
    if (wake.kind === 'task.waits' || wake.kind === 'task.unsolved') {
      if (!isLast('failed', 'interrupted')) return { gone: 'The task went on.' }
      if (wake.kind === 'task.unsolved') {
        const looked = this.#unsolved(wake, task.leadChatId, patient)
        if (looked) return looked
        if (last?.failure && last.failure.reason !== 'limit') return tell(last.failure.message)
      }
      const goesOn = this.#goesOn(chatId)
      if (goesOn === 'yes') return { gone: 'Vecdo goes on with it by itself.' }
      if (goesOn === 'finding' && patient) return { later: true }
      // What Vecdo said itself when it gave up or waits for the user, else what stopped the turn.
      const said = this.#store
        .readTurn(turnId)
        .findLast((event) => (event.type === 'notice' && event.needsYou) || isLongWait(event))
      if (said?.type === 'notice') return tell(said.text)
      if (said?.type === 'turn.waits') return tell(waitsWords(said, this.#store.getAccount(said.accountId).label))
      const limit = last?.failure?.reason === 'limit' ? 'It stopped at a limit of its account.' : null
      return tell(limit ?? last?.failure?.message ?? 'It was cut off.')
    }
    return { gone: `This engine does not tell of "${wake.kind}".` }
  }

  /** What the user wrote in a turn themselves, like when they sent it to a task from the chat that leads it. */
  #userSaid(turnId: string): string | null {
    const words = this.#store
      .readTurn(turnId)
      .flatMap((event) => (isOfUser(event) && 'text' in event && event.text.trim() ? [event.text.trim()] : []))
    return words.length > 0 ? withoutSecrets(words.join('\n\n')) : null
  }

  /**
   * Whether Vecdo Bot hears that nobody solved what stopped a task. Not when it was told in another way: of the task
   * itself, since it manages it, or of the end of the main chat, with how its tasks stand. Later, while the main chat works in
   * the turn in which it was told. `null`: it hears of it.
   */
  #unsolved({ chatId, about, createdAt }: Wake, mainId: string | null, patient: boolean): Looked | null {
    const told = this.#store.listWakes({ chatId, status: ['waiting', 'sent'] })
    const knows = told.some((wake) =>
      wake.about.turnId === about.turnId
        ? wake.kind === 'task.failed' || wake.kind === 'task.waits'
        : wake.about.chatId === mainId && wake.kind === 'task.finished' && (wake.endedAt ?? 0) >= createdAt,
    )
    if (knows) return { gone: 'It was told of it already.' }
    const works = mainId ? this.#store.findChat(mainId)?.lastTurn : null
    const hears =
      works?.status === 'running' &&
      this.#store.listWakes({ turnId: works.id }).some((wake) => wake.about.turnId === about.turnId)
    return hears && patient ? { later: true } : null
  }

  /** Whether the Decider still thinks about the end of a turn, after which it may go on in the chat. */
  #deciderThinks(chatId: string, turnId: string, since: number): boolean {
    if (this.#now() - since >= PATIENCE_MS) return false
    const [run] = this.#store.listDeciderRuns({ chatId, limit: 1 })
    return run?.kind === 'next' && run.turnId === turnId && run.status === 'thinking'
  }
}

type TurnParams = Pick<Turn, 'id' | 'chatId' | 'accountId' | 'model' | 'effort' | 'text'>

/** A wait at a limit that the user can end, like with a new sign-in, and that may last for days without them. */
const isLongWait = (event: TurnEvent): event is Extract<TurnEvent, { type: 'turn.waits' }> =>
  event.type === 'turn.waits' && (event.waitsFor === 'kept' || event.waitsFor === 'signIn')

/**
 * Where the words of the user are, for whoever judges a turn, like the Decider, a reviewer or the title: in the turn
 * itself, or, for a turn that Vecdo began with words of its own (`begun`), like to wake the chat, or that only goes on
 * with what was cut off, in the last turn of that chat before it which began with more than that. The words of a wake-up are never the user's, and what tasks said in
 * them reaches nobody as what the user asked for.
 */
export function askedIn(
  store: Pick<Store, 'begunByVecdo' | 'getChat' | 'listTurns'>,
  turn: Turn,
): { turn: Turn | null; begun: ReturnType<Store['begunByVecdo']> } {
  const begun = store.begunByVecdo(turn.id)
  if (!begun && turn.text !== CONTINUE) return { turn, begun }
  const { workspaceId } = store.getChat(turn.chatId)
  const earlier = store
    .listTurns(workspaceId)
    .filter(({ chatId, createdAt, id }) => chatId === turn.chatId && createdAt <= turn.createdAt && id !== turn.id)
  return { turn: earlier.findLast(({ id, text }) => text !== CONTINUE && !store.begunByVecdo(id)) ?? null, begun }
}

interface Happened {
  kind: string
  /** The same each time the same thing is heard. */
  id: string
  inMs: number
  decisionId?: string
  /** It may be told although it was dropped before. */
  again?: boolean
}

const ids = (wakes: Wake[]) => wakes.map(({ id }) => id)

/** The id of a row of Vecdo Bot about a task that has another main chat, which has a row of its own. */
export const botRow = (id: string) => `bot:${id}`

/** What the ids of the rows begin with that go to whoever manages a task now (`passOn`). */
const PASSED: Record<string, string> = {
  ...{ 'task.finished': 'finished', 'task.failed': 'failed', 'task.waits': 'waits', 'task.asks': 'asks' },
}

/** Whether an agent said, thought or did this: then it has read what its turn began with. */
export const isOfAgent = ({ type }: ChatEvent['event']) =>
  type === 'text.delta' || type === 'thinking' || type === 'tool.started' || type === 'skill.used'

const isEnd = ({ type }: ChatEvent['event']) =>
  type === 'turn.finished' || type === 'turn.failed' || type === 'turn.stopped'

/**
 * Whether the user wrote this themselves: not Vecdo, the Decider, an automation, a follow-up or another task, and not
 * the words with which Vecdo goes on when the user resumes what they paused (`resumed`), like at "Resume all".
 */
function isOfUser(event: ChatEvent['event']): boolean {
  if (event.type === 'message.added') return !event.byTask
  if (event.type !== 'turn.started') return false
  const instead = event.byVecdo || event.byDecider || event.byTask || event.automationId || event.followUp
  return !(instead || event.resumed)
}

/** The end of what the agent of a chat said last, without the secrets it may have shown. */
function saidLast({ lastTurn }: Chat): string | null {
  const said = lastTurn?.result?.trim()
  return said ? withoutSecrets(said) : null
}
