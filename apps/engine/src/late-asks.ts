import {
  type Ask,
  asksIn,
  type Chat,
  type ChatEvent,
  type GoesOn,
  isPaused,
  type Params,
  type TaskState,
  type Turn,
  type WaitsWhy,
  type WaitsYours,
  type WentOn,
} from '@vecdo/protocol'
import { isSameAsk } from './asked-again.ts'
import { isTheirs, lettersOf, needsHands, noteAsks, type OpenAsks, openAsks, type Standing } from './asks.ts'
import { goesOnLate } from './instructions.ts'
import type { Store } from './store.ts'
import { closedAtStart } from './vecdo-bot-rules.ts'

// What a task asks at the end of its answer does not hold it up for good, as the owner asked on 2026-12-31: with full
// permission it goes on with what its agent recommends when nobody answers in the time that the user set
// (`Settings.answerAfter`), as a question in the middle of its work does (`Decisions`). Of the hours for which tasks had
// stood still by then, most were such questions.
//
// - Only a question whose agent recommends one of its choices. Never what is the user's own: money, passwords, sign-ins,
//   production, a release (`isTheirs`), a merge, what is deleted, what reaches people, what they do themselves, what they
//   said that they want to see or choose (`theirs` of the point), and what the Decider left to them for that reason. These
//   stay theirs, and the task does all the rest meanwhile.
// - It is no answer of the user and no permission. The agent hears that nobody answered, and what it does then is judged by
//   itself as always. The words that are looked for here only ever make a question wait: one that they miss lets nothing go
//   that would not go anyway.
// - The same question goes on once. An agent that asks it again needs the user.
// - Only what was asked while this was on: each such answer is written down when its turn ends, so nothing from before ever
//   starts, like after an update or once somebody turns it on. With "Wait for me" (`wait`) all of it waits, and "Go on now"
//   (`goOn`) only ends the wait: it answers nothing.
// - It is seen before it happens. How a task stands says when it goes on and with which questions, and of each other one
//   why it waits (task-states.ts), and only what stands there begins, one after the other as this computer has room for
//   them (start-line.ts).
//
// What Vecdo Bot leads it looks at itself, and what it leaves to the user is theirs (asks.ts).

const MINUTE_MS = 60_000
const TICK_MS = 30_000
/** After so long without a look the computer slept. */
const SLEPT_MS = 90_000
/** So many minutes the user has at least once the engine began, the computer woke up, or they changed something of this. */
const CALM = 5
/** So often in a row a task goes on this way without a word of the user: about a night of work. Then it waits for them. */
const MOST_IN_A_ROW = 5
/** So far back it is looked for how often it did. */
const TURNS_BACK = 30

/**
 * Words of what needs a yes of the user, beside those of `isTheirs`: a merge, what is deleted or cannot be taken back, and
 * what reaches people. In English and in Burmese, which has no spaces between its words.
 */
const HOLDS = [
  /(?<![a-z])merg(?:e|es|ed|ing)(?![a-z])/iu,
  /(?<![a-z])(?:delet|eras(?:e|ing)|purg(?:e|ing)|wip(?:e|ing)(?![a-z])|destroy|overwrit)/iu,
  /(?:can ?not|can['’]t|never) be (?:undone|taken back|restored|recovered)|irreversibl|no way back/iu,
  /(?<![a-z])(?:send|sending|e-?mailing)(?![a-z]| (?:button|key|icon))/iu,
  /(?<![a-z])(?:e-?mail|text|message|notify|invite|tell) (?:it to |them|him|her|the |your |our |all |every)/iu,
  /(?<![a-z])(?:announc|tweet)|(?<![a-z])(?:post|share)(?: (?:it|this|them))? (?:to|on|with)(?![a-z])/iu,
  /ဖျက်|ပြန်(?:ယူ|ပြင်|ရ)[^?]{0,12}မရ|ကြေညာ|ဖိတ်(?:စာ|ခေါ်|ကြား)/u,
  /(?:mail|sms|message|မေးလ်|မက်ဆေ့|စာ)[^?]{0,20}ပို့/iu,
]

/** Why a question waits for the user, whatever went on before. `null`: its task goes on with what is recommended. */
export function whyItWaits(ask: Ask): WaitsWhy | null {
  const { text, options, recommended, theirs } = ask
  if (theirs) return 'choose'
  if (needsHands(ask)) return 'hands'
  // What else it could be counts for what is always theirs, but beside that only what it would go on with.
  const words = lettersOf(text, recommended ?? '')
  if (isTheirs(ask) || HOLDS.some((one) => one.test(words))) return 'yours'
  return recommended === null || !options.includes(recommended) ? 'open' : null
}

/** With which of its choices a question goes on when nobody answers it in time. `null`: it waits for the user. */
export const lateAnswer = (ask: Ask): string | null => (whyItWaits(ask) === null ? ask.recommended : null)

/** By the id of a chat: the turn at whose end it asked something while this was on. `waits`: the user wants all to wait. */
export type LateAsked = Record<string, { turnId: string; waits?: true }>

/** What becomes of what the last answer of a chat asks: when it goes on, and what waits for the user. */
export type Late = Pick<TaskState, 'goesOn' | 'stays'>

/** Each question by its number: with which answer the task goes on, or why it waits. What they dropped is in neither. */
interface Judged {
  goes: Map<number, string>
  stays: Map<number, WaitsWhy>
}

export interface LateParts {
  store: Store
  /** How a task stands, which says whether it goes on and when (`TaskState.goesOn`). */
  stateOf: (chat: Chat) => TaskState | undefined
  /** Lets a task go on after this turn. `false`: it could not begin, and its chat says why. */
  goOn: (ended: Turn, text: string, wentOn: WentOn) => boolean
  /** Something changed here by which tasks stand otherwise. */
  changed: () => void
  /** For tests: how often it looks at the clock, and how long a minute is. */
  tickMs?: number | undefined
  minuteMs?: number | undefined
  now?: (() => number) | undefined
}

const asked = (text: string) => ({ ask: text, point: text })

export class LateAsks {
  readonly #parts: LateParts
  readonly #store: Store
  readonly #now: () => number
  readonly #minuteMs: number
  #asked: LateAsked
  /** With what a chat went on this way since the user last wrote there, by its last turn, after which nothing is added. */
  readonly #went = new Map<string, WentOn[]>()
  #timer: NodeJS.Timeout | null = null
  #last = 0
  /** Since when the user can see what goes on, and answer first. */
  #calmSince = 0
  /** What of the settings and of a pause counts here, to know when it changes. */
  #knew = ''
  #closed = false

  constructor(parts: LateParts) {
    this.#parts = parts
    this.#store = parts.store
    this.#now = parts.now ?? Date.now
    this.#minuteMs = parts.minuteMs ?? MINUTE_MS
    this.#asked = this.#store.getLateAsked()
    this.#last = this.#calmSince = this.#now()
    this.#knew = this.#known()
  }

  begin(): void {
    this.#store.onChange(({ kind }) => {
      if (kind !== 'settings' && kind !== 'pause') return
      const known = this.#known()
      if (known === this.#knew) return
      this.#knew = known
      this.#calmSince = this.#now()
      this.#parts.changed()
    })
    this.#timer = setInterval(() => this.tick(), this.#parts.tickMs ?? TICK_MS)
    this.#timer.unref()
  }

  close(): void {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
  }

  #known(): string {
    const { answerAfter, fullPermission } = this.#store.getSettings()
    return JSON.stringify([answerAfter, fullPermission, this.#store.held()])
  }

  /** A turn that ended while this was on may go on, and one that the user undid does not. */
  heard({ chatId, event }: ChatEvent): void {
    if (event.type === 'turn.undone') return void this.#forget(chatId)
    if (event.type !== 'turn.finished') return
    const chat = this.#store.findChat(chatId)
    const turn = chat?.lastTurn
    if (!chat || turn?.status !== 'finished' || this.#minutesIn(chat) === null) return
    if (asksIn(turn.result).length > 0) this.#keep({ ...this.#asked, [chatId]: { turnId: turn.id } })
  }

  /** The user wants what this answer asks to wait for them. Later answers of the chat are not meant with it. */
  wait({ chatId, turnId }: Params<'asks.wait'>): Chat {
    const chat = this.#store.getChat(chatId)
    if (this.#asked[chatId]?.turnId === turnId) this.#keep({ ...this.#asked, [chatId]: { turnId, waits: true } })
    return chat
  }

  /** The user does not want to wait for its time: it goes on now, by the same rules and with nothing more. */
  goOn({ chatId, turnId }: Params<'asks.goOn'>): Chat {
    const chat = this.#store.getChat(chatId)
    if (this.#asked[chatId]?.turnId !== turnId) return chat
    // Where they had it wait on another device, this is what they want now.
    this.#keep({ ...this.#asked, [chatId]: { turnId } })
    this.#look(chatId, turnId, this.#now(), true)
    return this.#store.getChat(chatId)
  }

  /**
   * When a chat goes on with what its agent recommends of what its last answer asks, and why the rest waits for the user.
   * `null`: nothing here goes on without them at all, like where agents ask first. That somebody else looks at it before
   * them is not looked at here (task-states.ts). `log`: what the log of Vecdo Bot says of what they dropped (`standing`).
   */
  stands(chat: Chat, log?: ReadonlyMap<string, Standing>): Late | null {
    const { id, lastTurn: turn } = chat
    const row = this.#asked[id]
    if (!turn || row?.turnId !== turn.id || turn.endedAt === null || turn.status !== 'finished') return null
    const minutes = this.#minutesIn(chat)
    if (minutes === null || this.#store.held(id)) return null
    const open = openAsks(this.#store, chat, log)
    if (!open) return null
    const { goes, stays } = this.#judge(chat, turn, open, row.waits)
    const calm = this.#calmSince + Math.min(minutes, CALM) * this.#minuteMs
    const at = Math.max(turn.endedAt + minutes * this.#minuteMs, calm)
    const goesOn: GoesOn = { at, turnId: turn.id, asks: [...goes.keys()] }
    const waitsYours: WaitsYours = { turnId: turn.id, asks: [...stays].map(([ask, why]) => ({ ask, why })) }
    return { ...(goes.size > 0 ? { goesOn } : {}), ...(stays.size > 0 ? { stays: waitsYours } : {}) }
  }

  /** Lets go on what stands there as due. */
  tick(): void {
    const now = this.#now()
    if (now - this.#last > SLEPT_MS) {
      this.#calmSince = now
      this.#parts.changed()
    }
    this.#last = now
    for (const [chatId, { turnId }] of Object.entries(this.#asked)) {
      if (this.#closed) return
      try {
        this.#look(chatId, turnId, now)
      } catch (error) {
        console.error(`What the chat ${chatId} asks could not go on`, error)
      }
    }
  }

  /** `pressed`: the user lets it go on before its time. */
  #look(chatId: string, turnId: string, now: number, pressed = false): void {
    const chat = this.#store.findChat(chatId)
    const turn = chat?.lastTurn
    // Somebody wrote there since, its task was put away, or this is off there now: that ends it for good.
    if (!chat || turn?.id !== turnId || this.#minutesIn(chat) === null) return void this.#forget(chatId)
    // What clients show, and as it is in this moment.
    const shown = this.#parts.stateOf(chat)?.goesOn
    const isDue = (at: number) => pressed || at <= now
    if (!shown || !isDue(shown.at) || !isDue(this.stands(chat)?.goesOn?.at ?? Number.POSITIVE_INFINITY)) return
    const open = openAsks(this.#store, chat)
    if (!open) return
    const { goes, stays: theirs } = this.#judge(chat, turn, open)
    if (goes.size === 0) return
    const stays = open.asks.filter((_, n) => theirs.has(n + 1))
    const wentOn: WentOn = {
      asks: open.asks.flatMap(({ text }, n) => {
        const answer = goes.get(n + 1)
        return answer === undefined ? [] : [{ text, answer }]
      }),
      stays: stays.map(({ text }) => text),
      minutes: Math.max(1, Math.round((now - open.at) / this.#minuteMs)),
      ...(pressed ? { pressed } : {}),
    }
    // Once, whatever comes of it: what cannot begin waits for the user.
    this.#forget(chatId)
    if (!this.#parts.goOn(turn, goesOnLate(wentOn), wentOn) || stays.length === 0) return
    // What stays theirs must not get lost when the agent does not ask it again.
    noteAsks(this.#store, chatId, { asks: stays, answered: new Set() }, now)
  }

  /** What goes on of what a chat asks, and why the rest waits. `waits`: the user wants all of it to. */
  #judge(chat: Chat, turn: Turn, { asks, dropped }: OpenAsks, waits = false): Judged {
    const before = this.#wentOnBefore(chat, turn)
    // Where they let it go on themselves, they were there.
    const since = before.findIndex(({ pressed }) => pressed)
    const isOften = (since < 0 ? before.length : since) >= MOST_IN_A_ROW
    const kept = this.#keptByDecider(turn, asks)
    const isAgain = ({ text }: Ask) =>
      before.some((one) => one.asks.some((ask) => isSameAsk(asked(ask.text), asked(text))))
    const cannot = !this.#hasAccount(turn)
    // What the question is says more than how often it was asked.
    const whyOf = (ask: Ask): WaitsWhy | null => {
      const own = whyItWaits(ask)
      if (own) return own
      if (kept.has(ask)) return 'decider'
      if (isAgain(ask)) return 'again'
      if (isOften) return 'often'
      if (waits) return 'said'
      return cannot ? 'account' : null
    }
    const judged: Judged = { goes: new Map(), stays: new Map() }
    for (const [n, ask] of asks.entries()) {
      if (dropped.has(n + 1)) continue
      const why = whyOf(ask)
      if (why) judged.stays.set(n + 1, why)
      else if (ask.recommended !== null) judged.goes.set(n + 1, ask.recommended)
    }
    return judged
  }

  /** With what a chat went on this way since the user last wrote there, the newest first. */
  #wentOnBefore({ id: chatId }: Chat, { id }: Turn): WentOn[] {
    const known = this.#went.get(id)
    if (known) return known
    const wrote = this.#store.userWroteTo(chatId) ?? 0
    const since = this.#store.lastTurns(chatId, TURNS_BACK).filter(({ createdAt }) => createdAt >= wrote)
    const found = since.flatMap((turn) => this.#store.startOf(turn.id)?.wentOn ?? [])
    if (this.#went.size >= 200) this.#went.clear()
    this.#went.set(id, found)
    return found
  }

  /**
   * What the Decider looked at after this turn and left to the user because it is theirs, not only because it was not sure
   * enough. Where it cannot be told which question that is, all of them wait.
   */
  #keptByDecider(turn: Turn, asks: readonly Ask[]): ReadonlySet<Ask> {
    const [run] = this.#store.listDeciderRuns({ chatId: turn.chatId, limit: 1 })
    if (run?.turnId !== turn.id || run.kind !== 'next' || run.mode !== 'on') return new Set()
    const kept = (run.items ?? []).filter(({ leftToUser, unsure }) => leftToUser !== null && !unsure)
    const meant = kept.map(({ ask, point }) => asks.filter(({ text }) => isSameAsk({ ask, point }, asked(text))))
    return new Set(meant.some((found) => found.length === 0) ? asks : meant.flat())
  }

  /** Whether the account that would go on may, so that nothing is promised that could not begin. */
  #hasAccount(turn: Turn): boolean {
    const { accountId, chatId } = this.#store.goesOnAs(turn)
    const account = this.#store.getAccount(accountId)
    return account.removedAt === null && !isPaused(account) && closedAtStart(this.#store, chatId, account) === null
  }

  /**
   * After how many minutes a chat goes on this way. `null`: never, like in a task that asks first or that Vecdo Bot leads,
   * and in one whose agent may only report.
   */
  #minutesIn({ id, workspaceId, lastTurn }: Chat): number | null {
    const { answerAfter } = this.#store.getSettings()
    const task = answerAfter === null ? undefined : this.#store.findWorkspace(workspaceId)
    if (!task || task.archivedAt !== null || !this.#store.fullPermissionIn(id)) return null
    if (this.#store.ledByBot(id) || this.#store.handedChats(this.#now()).has(id)) return null
    if (task.automationId && this.#store.findAutomation(task.automationId)?.mode === 'report') return null
    return lastTurn && this.#store.followUpOf(lastTurn.id)?.onlyReads ? null : answerAfter
  }

  #forget(chatId: string): void {
    const { [chatId]: row, ...others } = this.#asked
    if (row) this.#keep(others)
  }

  #keep(asked: LateAsked): void {
    this.#asked = asked
    this.#store.setLateAsked(asked)
    this.#parts.changed()
  }
}
