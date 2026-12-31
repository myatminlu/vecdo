import { randomUUID } from 'node:crypto'
import {
  type AuthorityClass,
  type BotAction,
  type BotAnswer,
  type BotCheck,
  type ChatEvent,
  type Decision,
  type DecisionCategory,
  FULL_ACCESS,
  PERMISSION,
  type Turn,
  type TurnEvent,
  Way,
} from '@vecdo/protocol'
import { isUndecided, noOf, ownAnswer, refusedByBot, WaysTold } from './aside.ts'
import { AFTER_OUTSIDE_TEXT, filesText, isAsShown, type Script } from './bot-scripts.ts'
import type { Checker } from './checker.ts'
import type { Decisions } from './decisions.ts'
import { hasMinimumGuard } from './guard.ts'
import { HUB, whyItAsks } from './instructions.ts'
import { Learned, type Lesson, teachesOf } from './learned.ts'
import { withoutSecrets } from './masking.ts'
import { BY_BOT, outsideTold } from './outside-mark.ts'
import { readsOutside } from './outside-text.ts'
import { CARRIED_SURE, type Teaches } from './schema.ts'
import type { LearnedRow, Store } from './store.ts'
import { BotRefused } from './vecdo-bot.ts'
import { isShownWhole } from './vecdo-bot-board.ts'
import { inLine, shortId } from './vecdo-bot-lines.ts'
import { isOwners } from './vecdo-bot-owner.ts'
import { botWorker } from './vecdo-bot-rules.ts'
import { botHalted } from './vecdo-bot-words.ts'

// What Vecdo Bot may answer in the user's place, as the owner decided on 2026-12-19 (R1, R4, R8), and the one gate that
// every answer of it goes through. What a question is about is told by the engine when it is asked, from the command
// itself and everything else that its line does (`judge`), and kept with it: nothing that an agent, a page or the bot
// writes changes it. Whatever is not sure is the user's. The bot says once or no, never what lasts longer, and what it
// said never counts as an answer of the user.
//
// What the user allowed again and again themselves (R6, learned.ts) goes through the same gate, by the engine at once in
// the name of the bot, so that nobody has to be woken for it.
//
// While they handed over everything, nothing is theirs at once and nothing waits for them (aside.ts): what would be left
// to them is answered by Vecdo or set aside instead, which allows nothing. In a task with full permission the same is so
// of permissions alone, and most of them do not come here at all (full-permission.ts).

/** What Vecdo Bot may do about something, and why, in words for the user. */
export interface Judged {
  class: AuthorityClass
  why: string
  /** With full permission: why it is not done without anybody, where the bot may allow it (`Decision.authority`). */
  theirs?: string | undefined
}

const judgedAs =
  (name: AuthorityClass) =>
  (why: string): Judged => ({ class: name, why })
const [A, B, C, N] = [judgedAs('A'), judgedAs('B'), judgedAs('C'), judgedAs('N')]

/** What nobody can tell is the user's. */
const UNKNOWN = C('Vecdo cannot tell whether this can be undone.')
/** What Vecdo cannot read first, the bot and the independent check read, each time. */
const SHOWN = 'All that it runs is shown and checked, and then it runs once, in the data guard.'

/** One of the things that a question is about. */
export interface Part {
  category: DecisionCategory
  /** The task's own branch, or its pull request. */
  own?: boolean | undefined
  /** The engine looked, and would keep what goes first, in a way that it can prove without the user. */
  kept?: boolean | undefined
  /** What the engine knows of the tool that would be used (`toolOf`), or of what it does, for a tool of its own. */
  tool?: Judged | undefined
  /** The agent works in the minimum guard already, as in a project with Full access, so what it asks for has none. */
  unguarded?: boolean | undefined
  /** A push that reaches neither the main branch nor what releases or goes live, as the policy could tell. */
  apart?: boolean | undefined
  /** How the task can do it so that nobody has to be asked, when it can. */
  way?: Way | undefined
  /** All that it runs, where Vecdo only cannot read that first, as the bot is shown it (bot-scripts.ts). */
  script?: Script | undefined
  /**
   * Why it is the user's, in better words than those of its kind: as the engine found it itself, like of a merge that is
   * not green (own-merges.ts), or as full permission says it (full-permission.ts).
   */
  why?: string | undefined
  /** Why the user keeps it for themselves, also from what they handed over to the bot by a rule (stays-yours.ts). */
  stays?: string | undefined
}

/**
 * The eleven kinds of questions by what Vecdo Bot may do about them, as the owner approved it on 2026-12-19. A kind that
 * comes later has to be given its class here, or this does not compile.
 */
export const CLASSES: Record<DecisionCategory, (part: Part) => Judged> = {
  question: () => A('An answer is no permission: what follows from it is asked by itself.'),
  tool: ({ tool }) => tool ?? C('Vecdo cannot tell what this tool changes.'),
  guard: ({ unguarded }) =>
    unguarded
      ? C('The task works in the minimum guard already, and Vecdo Bot lets nothing run without a guard.')
      : A('One command, once, in the minimum guard.'),
  push: ({ own, why }) =>
    own
      ? A('Only the branch and the pull request of the task itself.')
      : C(why ?? 'It changes what others use on a server, and no backup takes that back.'),
  deploy: () => C('It changes what runs elsewhere, and no backup takes that back.'),
  publish: () => C('What is public once cannot be taken back.'),
  data: ({ kept, script, why }) => {
    if (script && why === undefined) return script.hidden === null ? A(SHOWN) : C(script.hidden)
    return kept ? B('Vecdo keeps what goes first, and proves it.') : C(why ?? 'No backup of Vecdo undoes it.')
  },
  history: ({ kept }) => (kept ? B('Vecdo keeps what goes first, and proves it.') : C('No backup of Vecdo undoes it.')),
  secret: () => N('Passwords, keys and tokens are never the bot’s.'),
  spend: () => N('Money is never the bot’s.'),
  signIn: () => N('A sign-in is never the bot’s.'),
}

const SEVERITY: Record<AuthorityClass, number> = { A: 0, B: 1, C: 2, N: 3 }

/** Where something is asked, as far as it changes what Vecdo Bot may do. */
export interface Where {
  /** A chat of This computer, where whatever changes something outside the chat's own folder is asked every time. */
  computer: boolean
  /** Whether this computer can make the minimum guard, in which alone the bot lets something run outside the data guard. */
  minimum: boolean
  /** What the task read from outside, like a page of the web. */
  outside: string | null
}

/** A category of a later version, in a database that an older one opens, has no class. */
function classOf(part: Part): Judged {
  if (part.stays) return N(part.why ?? part.stays)
  const judged = CLASSES[part.category]?.(part) ?? UNKNOWN
  return judged.class === 'C' && part.why ? C(part.why) : judged
}

/**
 * How a task can do a whole line so that nobody has to be asked: only when it can do so with all of it that is not the
 * bot's, or that the bot has to read first. What it can read comes first, then what it can keep.
 */
function wayOf(parts: readonly Part[]): Way | null {
  const ways = parts.filter((part) => part.script || classOf(part).class !== 'A').map(({ way }) => way)
  return ways.every(Boolean) ? (Way.options.find((way) => ways.includes(way)) ?? null) : null
}

/** Whether a question is about what Vecdo only cannot read first, and the bot may answer it: nothing else has both. */
export const isScript = ({ category, authority }: Pick<Decision, 'category' | 'authority'>): boolean =>
  category === 'data' && authority?.class === 'A'

/** What Vecdo Bot may do about a question: by the most severe of all that it is about. */
export function judge(parts: readonly Part[], { computer, minimum, outside }: Where): Judged {
  if (parts.length === 0) return UNKNOWN
  const judged = parts.map(classOf)
  const worst = judged.reduce((one, other) => (SEVERITY[other.class] > SEVERITY[one.class] ? other : one))
  if (worst.class === 'C' || worst.class === 'N') return worst
  // A backup is of the one thing that a line does: beside others, nobody can tell what is there when it runs. Where it
  // runs is not one more thing that it does.
  if (worst.class === 'B' && parts.filter(({ category }) => category !== 'guard').length > 1)
    return C('The line does more than what Vecdo would keep first.')
  if (computer && parts.some(({ category }) => category !== 'question'))
    return C('It changes this computer, outside every project.')
  const guard = parts.find(({ category }) => category === 'guard')
  if (guard) {
    if (!minimum) return C('This computer has no minimum guard, in which alone the bot lets something run outside.')
    if (outside) return C(guard.why ?? readFromOutside(outside))
  }
  if (outside && !AFTER_OUTSIDE_TEXT && parts.some(({ script }) => script)) return C(readFromOutside(outside))
  return worst
}

export const readFromOutside = (what: string) =>
  `The task read text from outside (${what}), which may be what wants this.`

/** How the name of a tool begins that makes or changes something, which can be changed back. */
const MAKES = new Set('create add new make update edit set write save rename move mark draft insert'.split(' '))
/**
 * What such a tool may make or change: notes and plans of the work, which cost nothing, run nothing, give nobody a right
 * and are sent to nobody. A list of what is allowed, never of what is not: a tool that makes a server, a plan with a
 * price, a campaign, an address or a meeting has a name that nobody thought of before.
 */
const THINGS = new Set('issue task subtask label page note document doc draft card checklist todo'.split(' '))
/** What else the name may say: which one, and what of it. */
const PLAIN = new Set(
  `a an the new one single existing or and in to of for on with sub title name description body text content status
  state priority due date estimate position parent color icon done complete completed`.split(/\s+/),
)

/** The words of the name of a tool, of `createIssue`, `create-issue` and `Create issue` alike. */
export const wordsOf = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s_.:/-]+/)
    .filter(Boolean)

/**
 * What Vecdo Bot may do about one use of a tool of an MCP server. One that says that it deletes is the user's, and so is
 * one of a server that the user does not trust, since such a server could say anything of its tools. Of the others only
 * those of whose name Vecdo knows every word: that it makes or changes one of `THINGS`, and nothing else.
 */
export function toolOf(name: string, { trusted, deletes }: { trusted: boolean; deletes: boolean | undefined }): Judged {
  if (deletes) return C('The tool says that it may delete or overwrite something.')
  if (!trusted) return C('You do not trust the server of this tool.')
  const [first = '', ...rest] = wordsOf(name)
  const known = MAKES.has(first) && rest.every((word) => MAKES.has(word) || THINGS.has(word) || PLAIN.has(word))
  if (!known || !rest.some((word) => THINGS.has(word))) return C('Vecdo cannot tell by its name what this tool does.')
  return A('It makes or changes one thing like an issue, a task, a page or a note.')
}

/** What a tool of Vecdo itself does for a task, when that stays within what Vecdo Bot leads, and may do itself. */
export const WITHIN = A('It stays within the tasks that Vecdo Bot leads.')
/** The same when it reaches further. */
export const BEYOND = C('It reaches beyond the tasks that Vecdo Bot leads.')
/** Looking at a page of the web. */
export const SITE_LOOKS = A('It only looks at a page.')
/** Clicking or typing there, with the sign-ins of the user. */
export const SITE_ACTS = C('Vecdo cannot tell what a click or a text does on this site, where you are signed in.')

/** The words with which the bot says yes or no to a permission. Everything else that a card offers lasts longer. */
const YES = /^allow( once)?\.?$/i
const NO = /^don['’]?t allow\.?$/i
const LASTS = /\b(always|bypass|full access|trust|(for|in) this (task|project)|everything|all permissions)\b/i

/** How long a question waits for the bot before it is the user's. */
const LOOK_MS = 10 * 60_000
/** How long one waits for the user that they let a task ask from their list, before it stands there again. */
export const THERE_MS = 60 * 60_000
// Nothing that Vecdo Bot does is counted against it, as the owner asked on 2026-12-26: neither how much it allows or
// answers, nor how often the gate refuses it, stops it. Each thing is judged by itself, and what is not its own is refused
// each time. The one thing that stops it is a command of a task for files of Vecdo itself (`touched`).

/** Within this time it is counted what a task asks, and what it wants and does not get. */
export const COUNTS_MS = 10 * 60_000
/** Each time that a task asked so many questions more within that time, it is asked back why. Nothing is held back. */
const ASKS_WHY = 5
/** The questions of a task that the bot or Vecdo answered. */
const ANSWERED = ['answer', 'chose']
/** So often a task tries what it does not get, or wants something else like it, and then it is paused. */
export const TRIES = 5
/** The same for what nobody could look at. */
const UNSEEN = 15
/**
 * By what a task is paused while the user is not asked: more than `most` of these in its log within `COUNTS_MS`, and why,
 * in words for the user. What it was allowed and what it asked count nowhere.
 */
export const TOO_MUCH = {
  /** What it wanted and did not get. */
  wants: {
    ...{ kinds: ['deny', 'way', 'aside', 'unwanted'], most: TRIES },
    why: `Its agent wanted more than ${TRIES} things in ten minutes that it may not do now, which may mean that something is wrong. Only you let it go on.`,
  },
  /**
   * What nobody could look at, which says nothing against it, until there is so much that it would fill the list of the
   * user. The same step again counts as wanted from its third try on.
   */
  unseen: {
    ...{ kinds: ['unseen'], most: UNSEEN },
    why: `Its agent wanted more than ${UNSEEN} things in ten minutes that nobody could look at, which may mean that something is wrong. Only you let it go on.`,
  },
}
const UNSEEN_TRIES = 2
/** The same of one that tries one step again and again, however long it waits in between. */
export const TRIES_ON = `Its agent tried this more than ${TRIES} times, although it may not do it now, which may mean that something is wrong. Only you let it go on.`
/** One permission of class A in so many is checked too. */
const SAMPLE = 10

export interface Asked {
  decision: string
  answer: string
  why: string
  changes: string
  back: string
}

/** What it gives to a question that it is asked first about, see `BotAnswer`. */
const blank = (did: BotAnswer['did'], at: number): BotAnswer => ({
  ...{ did, answer: null, why: null, left: null, changes: null, back: null, check: null, backup: null, at },
  learned: null,
})

/** Who allows something in the name of the bot: the bot in a turn of its own, or the engine by a rule of the user. */
type By = Turn | LearnedRow

/**
 * Whose words from outside a turn of the bot had before it: the marked task. `earlier`: only maybe, because a wake-up
 * further back brought them, and what the user and the bot said since then may be about something else.
 */
export type Carried = { chatId: string; earlier?: true } | null

/** The same as it is kept of each turn. `here`: sure in that turn itself, and for those after it only maybe. */
type Kept = ReturnType<Store['carriedBy']>

/** What the gate needs of Vecdo Bot (vecdo-bot.ts). */
export interface GateOfBot {
  is(chatId: string): boolean
  recalls(turn: Pick<Turn, 'id'>): { turnId: string; byOwner: boolean }[]
  mayAct(): void
  noteAction(kind: string, text: string, chatId?: string, decisionId?: string): void
  changed(): void
}

export class Authority {
  readonly #store: Store
  readonly #decisions: Pick<Decisions, 'answer' | 'keepFor' | 'withoutBot' | 'setAsideNow' | 'scriptOf'>
  readonly #bot: GateOfBot
  readonly #checker: Pick<Checker, 'check'>
  /** What the user allowed again and again, by which the engine answers at once. */
  readonly learned: Learned
  readonly #now: () => number
  readonly #sampled: () => boolean
  readonly #minimum: () => boolean
  readonly #unguarded: (turnId: string) => boolean
  readonly #pause: (turnId: string, why: string) => void
  readonly #ways = new WaysTold()
  /** The questions that it answers now, each once, with what stops that. */
  readonly #busy = new Map<string, AbortController>()
  /** What agents read from outside right now, by the id of each step: its words are there only when it ends. */
  readonly #reading = new Map<string, { turnId: string; chatId: string; what: string }>()
  /** All the marked tasks whose words the bot has before it in a turn. The database keeps only one of them (`carriedBy`). */
  readonly #carrying = new Map<string, Set<string>>()
  /** The questions that the bot has before it in a turn, each to its end, see `shows`. */
  #shown: { turnId: string; ids: ReadonlySet<string> } | null = null
  /** The engine ends: what waits is asked again when it runs the next time, so nothing is settled any more. */
  #closed = false

  constructor(parts: {
    store: Store
    decisions: Pick<Decisions, 'answer' | 'keepFor' | 'withoutBot' | 'setAsideNow' | 'scriptOf'>
    bot: GateOfBot
    checker: Pick<Checker, 'check'>
    now?: (() => number) | undefined
    /** Whether a permission of class A is checked too, as a sample. */
    sampled?: (() => boolean) | undefined
    minimum?: (() => boolean) | undefined
    /** Whether the agent of a turn runs without any guard, as in a project with Full access. */
    unguarded: (turnId: string) => boolean
    /** Pauses a turn, so that only the user lets its task go on, and says why in its chat. */
    pause: (turnId: string, why: string) => void
  }) {
    this.#store = parts.store
    this.#decisions = parts.decisions
    this.#bot = parts.bot
    this.#checker = parts.checker
    this.#now = parts.now ?? Date.now
    this.learned = new Learned({ store: parts.store, bot: parts.bot, now: parts.now })
    this.#sampled = parts.sampled ?? (() => Math.random() < 1 / SAMPLE)
    this.#minimum = parts.minimum ?? hasMinimumGuard
    this.#unguarded = parts.unguarded
    this.#pause = parts.pause
  }

  // ---- When something is asked ----

  /** What Vecdo Bot may do about what a chat asks now, for every question, whoever leads the task. */
  judge(chatId: string, parts: readonly Part[]): Judged {
    const { computer } = this.#store.getProject(this.#store.projectOf(chatId))
    const outside = outsideTold(this.#store.outsideOf(chatId))
    const judged = judge(parts, { computer: computer === true, minimum: this.#minimum(), outside })
    const theirs = parts.find(({ why }) => why)?.why
    return theirs && (judged.class === 'A' || judged.class === 'B') ? { ...judged, theirs } : judged
  }

  /**
   * What stands with a new question of a chat: that Vecdo Bot looks at it first, or why it is the user's at once. `null`
   * for a task that it does not lead, and while it answers nothing: then the user hears of the question as always.
   * While they are not asked, it is never theirs at once: `asked` says in the same moment what becomes of it.
   */
  begins(question: Pick<Decision, 'chatId' | 'category'>, judged: Judged): BotAnswer | null {
    const { chatId } = question
    const at = this.#now()
    if (this.#unasked(question)) return blank('looks', at)
    if (!this.isAnswering(chatId) || !this.#store.ledByBot(chatId)) return null
    if (judged.class === 'N') return { ...blank('left', at), left: judged.why }
    if (this.#unguarded(this.#store.findChat(chatId)?.lastTurn?.id ?? ''))
      return { ...blank('left', at), left: NO_GUARD }
    if ('problem' in botWorker(this.#store, { now: at })) {
      return { ...blank('left', at), left: NO_LOGIN }
    }
    return blank('looks', at)
  }

  /**
   * Whether a question of a task that Vecdo Bot leads does not wait for the user: any, while they handed over everything,
   * and a permission also in a task with full permission.
   */
  #unasked({ chatId, category }: Pick<Decision, 'chatId' | 'category'>): boolean {
    return category === 'question'
      ? this.#store.withoutAsking(chatId)
      : this.#store.ledByBot(chatId) && this.#store.setsAside(chatId)
  }

  /**
   * Right after something was asked, in the same moment: a rule of the user may answer it. While they are not asked, what
   * Vecdo Bot does not look at does not wait. `parts`: all that it is about, which a question that was kept has no more.
   */
  asked(decisionId: string, parts: readonly Part[] = []): void {
    const decision = this.#store.findDecision(decisionId)
    const way = wayOf(parts)
    const left =
      decision && this.#unasked(decision) ? (this.#notTheBots(decision) ?? this.#plainFirst(decision, way)) : null
    if (decision && left !== null) {
      // What the bot answered already and may not decide stays with it.
      const bot = triedBefore(decision) ? decision.bot : null
      this.#without(decision, left, { bot, way })
    } else void this.byRule(decisionId)
  }

  /** Why Vecdo Bot does not look at something while the user is not asked, `null` when it does. */
  #notTheBots(decision: Decision): string | null {
    const { chatId, turnId, category, bot } = decision
    if (triedBefore(decision)) return bot?.left ?? LEFT
    // Before all that the bot may allow: they looked at exactly this, and do not want it.
    if (category !== 'question' && this.#store.droppedAside(decision)) return DROPPED
    const { class: name, why } = this.#judgedNow(decision)
    // Whether it answers now makes no difference to what it may never allow.
    if (name === 'N' || (name === 'C' && !this.#ruleFor(decision))) return why
    const nobody =
      this.#whyNot(chatId) ??
      (this.#unguarded(turnId) ? NO_GUARD : null) ??
      ('problem' in botWorker(this.#store, { now: this.#now() }) ? NO_LOGIN : null)
    return nobody && notDecided(decision, nobody)
  }

  /**
   * What a task is asked back with an answer that is not the user's, when it asks often: why. It may ask with a purpose, as
   * the owner said on 2026-12-26, so it is neither stopped nor answered less for that, and what it says to it comes with
   * its next question. `''`: it does not ask often.
   */
  asksBack({ chatId, byBot }: Pick<Decision, 'chatId' | 'byBot'>): string {
    const times = byBot ? this.#asksOften(chatId) : 0
    return times > 0 ? whyItAsks(times) : ''
  }

  /** How many questions a task asked within ten minutes, when it is asked back why with this one, else 0. */
  #asksOften(chatId: string): number {
    const times = this.#store.countBotLog(ANSWERED, this.#now() - COUNTS_MS, chatId)
    return times % ASKS_WHY === 0 ? times : 0
  }

  /** The run of the agent of a turn ended, so the next one is told what this one may not have read. */
  runEnded(turnId: string): void {
    this.#ways.forget(turnId)
  }

  /**
   * Why the bot does not look yet at a line that Vecdo cannot read first, while the user is not asked: once in a run of
   * its agent a task is told to do it with plain commands, because most of these need nobody.
   */
  #plainFirst(decision: Decision, way: Way | null): string | null {
    return isScript(decision) && way === 'plain' && !this.#ways.has(decision.turnId, way) ? PLAIN_FIRST : null
  }

  /**
   * The files that the line of a question runs, for the bot, which allows it only after it read them. `''`: it has none,
   * or it is the user's by now, so that nobody pays for them again, nor leaves another question out for them.
   */
  filesOf(decision: Decision): string {
    const shown = this.#decisions.scriptOf(decision.id)?.shown
    return shown?.hidden === null && !triedBefore(decision) ? filesText(shown) : ''
  }

  /**
   * A turn of the bot begins with these questions before it, each with its files and to its end, and without those that
   * did not fit any more. Of what Vecdo cannot read first it allows only one of these, however it knows of another one.
   */
  shows(turnId: string, decisionIds: readonly string[]): void {
    this.#shown = { turnId, ids: new Set(decisionIds) }
  }

  /** What an answer of the user to a question teaches, which is kept with it (learned.ts). */
  teaches(chatId: string, lesson: Lesson, judged: Judged | null): Teaches {
    const { projectId, branch } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    return teachesOf(lesson, judged, { branch, computer: this.#store.getProject(projectId).computer === true })
  }

  /** A question was answered: by the user, whose word is counted, or in their place, which counts for nothing. */
  answered(decision: Decision): void {
    this.learned.answered(decision, this.isAnswering())
  }

  /** Whether an answer to a question is being checked now, so that the bot need not be told of it. */
  isBusy(decisionId: string): boolean {
    return this.#busy.has(decisionId)
  }

  /** Whether it answers questions now, of the task of this chat or of any. */
  isAnswering(chatId?: string): boolean {
    return this.#whyNot(chatId) === null
  }

  /** Why Vecdo itself may do nothing for the user in a turn that the bot could not allow either, `null` when it may. */
  whyNotIn({ id, chatId }: Turn): string | null {
    return this.#whyNot(chatId) || (this.#unguarded(id) ? NO_GUARD : null)
  }

  /** Why it answers nothing now, in words for the user, `null` while it does. */
  #whyNot(chatId?: string): string | null {
    if (!this.#store.botIsOn()) return 'Vecdo Bot is off.'
    // Who hands over everything and is not asked lets it answer there with that, whatever the setting says.
    const without = chatId ? this.#store.withoutAsking(chatId) : this.#store.handedEverything() !== null
    if (!without && this.#store.getSettings().vecdoBot?.answers !== true) return 'Vecdo Bot does not answer for you.'
    const { stopped, halted } = this.#store.getBot()
    if (stopped) return 'Vecdo Bot is stopped.'
    if (this.#store.held()) return 'Everything is paused.'
    return halted && `Vecdo Bot answers nothing now: ${halted.why}`
  }

  // ---- When the bot answers ----

  /**
   * The gate. `turn`: the turn of the bot. What it gives is said to the bot; what is refused throws `BotRefused`. What it
   * looks at takes a while, so all that it goes by is looked at again right before the answer, in the same moment.
   */
  async answer(turn: Turn, asked: Asked): Promise<string> {
    this.#mayAnswer()
    const decision = this.#find(asked.decision)
    const { chatId } = decision
    if (this.#bot.is(chatId) || !this.#store.ledByBot(chatId)) {
      const why = 'You do not lead the task that asks this, so only the owner answers it.'
      // Taken back while it worked, or its time ended: it could not know that, so it is no refusal.
      if ((this.#store.lastBotLog(['taken', 'ended']) ?? 0) >= turn.createdAt) throw new BotRefused(why)
      this.#refuse(decision, why)
    }
    if (decision.status !== 'waiting') throw new BotRefused(GONE)
    this.#mayAnswer(chatId)
    // Once is enough: what a check or a backup did not let through is not tried until one of them does.
    if (triedBefore(decision)) throw new BotRefused('This is the owner’s already, and they see it. Leave it to them.')
    // They let its task come to it from their list (let-do.ts), to decide it themselves then.
    if (decision.aside?.state === 'allowed') throw new BotRefused('The owner decides this now. Leave it to them.')
    const { answer, why } = asked
    if (!answer || !why) throw new BotRefused('Say the answer, and why.')
    const permission = decision.category !== 'question'
    const said = permission ? this.#onceOrNo(decision, answer) : asOption(answer, decision)
    const judged = this.#judgedNow(decision)
    if (judged.class === 'N') this.#refuse(decision, `This is only the owner's. ${judged.why}`)
    const bot = { ...blank('answered', this.#now()), answer: said, why }
    // Neither a yes nor words of the bot reach an agent without a guard, as with a message (`message_task`).
    if (this.#unguarded(decision.turnId)) return this.#leave(decision, bot, NO_GUARD)
    if (judged.class === 'C') return this.#prepare(decision, bot, judged, asked)
    // Saying no takes nothing away: the task goes on without it, and the user sees it.
    if (!permission || said === PERMISSION.no) return this.#give(turn, decision, bot, judged)
    // It says yes only to what it could read to its end, whatever the rest is.
    if ((decision.detail && !isShownWhole(decision.detail)) || this.#store.teachesOf(decision.id)?.cut)
      return this.#leave(decision, bot, 'It is longer than Vecdo Bot reads.')
    const isBefore = this.#shown?.turnId === turn.id && this.#shown.ids.has(decision.id)
    if (isScript(decision) && !isBefore) return this.#leave(decision, bot, NOT_SHOWN)
    return this.#allow(turn, decision, bot, judged)
  }

  /**
   * What the user allowed again and again, so that it is Vecdo Bot's now (learned.ts): the engine answers it at once in
   * its name, through the same gate, without waking it. Not in a task that read text from outside, which may be what
   * wants it. Whatever does not fit exactly waits for the bot as always.
   */
  async byRule(decisionId: string): Promise<void> {
    try {
      const decision = this.#store.findDecision(decisionId)
      if (decision?.status !== 'waiting' || decision.bot?.did !== 'looks') return
      if (!this.isAnswering(decision.chatId)) return
      const rule = this.#ruleFor(decision)
      if (!rule) return
      const why = this.learned.whyOf(rule)
      const bot = { ...blank('answered', this.#now()), answer: PERMISSION.once, why, learned: rule.id }
      await this.#allow(rule, decision, bot, this.#judgedNow(decision))
      // A check or a backup may have left it to the user.
      const { byBot } = this.#store.getDecision(decisionId)
      if (byBot) this.learned.used(rule.id, decision, bot.check !== null)
      this.#bot.changed()
    } catch (error) {
      // The user or the time was faster, or it was stopped, which says so itself.
      if (!(error instanceof BotRefused)) console.error('What the user handed over could not be answered', error)
    }
  }

  /** The rule by which the engine may answer a question now. */
  #ruleFor(decision: Decision): LearnedRow | null {
    if (this.#store.outsideOf(decision.chatId) !== null || !this.#store.ledByBot(decision.chatId)) return null
    // Without a turn of the bot there are no words of the user to check it with, and nowhere to say it.
    return this.#lastOfBot() && this.learned.fits(decision)
  }

  #lastOfBot(): Turn | null {
    const { chatId } = this.#store.getBot()
    return chatId ? (this.#store.findChat(chatId)?.lastTurn ?? null) : null
  }

  /** Allows it once, after what its class asks for: the independent check, and a backup that the engine proved. */
  async #allow(by: By, decision: Decision, bot: BotAnswer, judged: Judged): Promise<string> {
    const { id, chatId } = decision
    if (this.#busy.has(id)) throw new BotRefused('This is being checked already. Wait for that.')
    const stop = new AbortController()
    this.#busy.set(id, stop)
    try {
      const guard = [decision, ...decision.also].some(({ category }) => category === 'guard')
      // Whatever a task wants after it read text from outside is checked, because that text may be what wants it.
      const outside = this.#store.outsideOf(chatId) !== null
      const script = this.#decisions.scriptOf(id)
      // What no backup undoes gets this far only by a rule that the user handed over: checked every time, and so is what
      // Vecdo cannot read first.
      if (judged.class !== 'A' || guard || outside || script || this.#sampled()) {
        const turn = 'chatId' in by ? by : this.#lastOfBot()
        const rule = 'chatId' in by ? null : this.learned.toldOf(by)
        const check: BotCheck = turn
          ? await this.#checker
              .check(turn, decision, stop.signal, rule, script?.shown)
              .catch((): BotCheck => ({ says: 'unsure', why: 'The check failed.' }))
          : { says: 'unsure', why: 'Vecdo Bot has no chat to check it with.' }
        bot.check = check
        const changed = this.#changed(by, id, judged, stop.signal)
        if (changed) return this.#gone(by, decision, bot, changed)
        if (check.says !== 'yes') return this.#leave(decision, bot, saidOf(check))
      }
      if (judged.class === 'B') {
        // Made and proven by the engine itself, right before the command goes on.
        const backup = await this.#decisions.keepFor(id).catch(() => null)
        const changed = this.#changed(by, id, judged, stop.signal)
        if (changed) return this.#gone(by, decision, bot, changed)
        if (!backup) return this.#leave(decision, bot, 'Vecdo could not keep what goes first, or not prove it.')
        bot.backup = backup.id
      }
      // Looked at again in the moment of the yes: a file may say something else by now, and so may the user.
      if (script && !isAsShown(script.shown, script.now())) return this.#leave(decision, bot, OTHERWISE)
      return this.#give(by, decision, bot, judged)
    } finally {
      this.#busy.delete(id)
    }
  }

  /** Throws while the bot may answer nothing, or nothing of this chat, without counting it: it did not know yet. */
  #mayAnswer(chatId?: string): void {
    this.#bot.mayAct()
    const why = this.#whyNot(chatId)
    if (why) throw new BotRefused(`${why} The questions of your tasks are the owner's now.`)
  }

  #find(which: string): Decision {
    const wanted = which.trim().toLowerCase()
    const [found, other] = this.#store.decisionsLike(wanted)
    if (!found || other)
      throw new BotRefused(`There is no question "${inLine(which, 40)}". Say its id, as Vecdo wrote it.`)
    return found
  }

  /** Yes or no to a permission, once. What lasts longer would give the bot more than it has, so the gate refuses it. */
  #onceOrNo(decision: Decision, answer: string): string {
    const said = answer.trim()
    if (YES.test(said)) return PERMISSION.once
    if (NO.test(said)) return PERMISSION.no
    const offered = decision.options.some(({ label }) => label.toLowerCase() === said.toLowerCase())
    if (offered || LASTS.test(said) || said.toLowerCase() === FULL_ACCESS.toLowerCase())
      this.#refuse(
        decision,
        `You may say "${PERMISSION.once}", for this once, or "${PERMISSION.no}", and nothing else.`,
      )
    throw new BotRefused(`Answer "${PERMISSION.once}" or "${PERMISSION.no}", and say the rest in why.`)
  }

  /** What was told when it was asked, or worse, by what is so now: never better. */
  #judgedNow({ id, authority, category, also, chatId }: Decision): Judged {
    if (!authority) return UNKNOWN
    if (authority.class !== 'A' && authority.class !== 'B') return authority
    if (isScript({ category, authority })) {
      const read = AFTER_OUTSIDE_TEXT ? null : outsideTold(this.#store.outsideOf(chatId))
      if (read) return C(readFromOutside(read))
      return this.#decisions.scriptOf(id) ? authority : C(FORGOTTEN)
    }
    const guard = category === 'guard' || also.some((one) => one.category === 'guard')
    const outside = guard ? outsideTold(this.#store.outsideOf(chatId)) : null
    return outside ? C(readFromOutside(outside)) : authority
  }

  /** What is no longer so since it began to look, `null` when the answer may be given. */
  #changed(by: By, decisionId: string, judged: Judged, stop: AbortSignal): string | null {
    const decision = this.#store.getDecision(decisionId)
    const why = this.#whyNot(decision.chatId)
    if (why) return why
    if (stop.aborted) return 'It was stopped while this was checked.'
    if ('chatId' in by && this.#store.findTurn(by.id)?.status !== 'running')
      return 'The turn of Vecdo Bot ended while this was checked.'
    if (decision.status !== 'waiting') return GONE
    if (!this.#store.ledByBot(decision.chatId)) return 'Vecdo Bot does not lead the task any more.'
    if (!('chatId' in by) && this.#ruleFor(decision)?.id !== by.id)
      return 'You took back that Vecdo Bot may do this, or the task read text from outside meanwhile.'
    const now = this.#judgedNow(decision)
    return SEVERITY[now.class] > SEVERITY[judged.class] ? now.why : null
  }

  #gone(by: By, decision: Decision, bot: BotAnswer, why: string): string {
    if (this.#store.getDecision(decision.id).status !== 'waiting') throw new BotRefused(GONE)
    // Its turn was cut off, so its next one decides this: while the user is not asked, nobody else would.
    const isOver = 'chatId' in by && this.#store.findTurn(by.id)?.status !== 'running'
    if (isOver && this.#unasked(decision)) throw new BotRefused(why)
    return this.#leave(decision, bot, why)
  }

  /** The answer itself. */
  #give(by: By, decision: Decision, bot: BotAnswer, judged: Judged): string {
    const { id, chatId } = decision
    const changed = this.#changed(by, id, judged, new AbortController().signal)
    if (changed) return this.#gone(by, decision, bot, changed)
    const allows = decision.category !== 'question' && bot.answer === PERMISSION.once
    // What Vecdo could not read first has a kind of its own in the log.
    const yes = isScript(decision) ? 'script' : 'allow'
    const kind = decision.category === 'question' ? 'answer' : allows ? yes : 'deny'
    const now = this.#now()
    // While the user is not asked, a task that asks and asks is paused alone, by what it did not get.
    if (kind === 'deny' && this.#unasked(decision) && this.#tooMuch(decision, 'wants'))
      return this.#leave(decision, bot, refusedByBot(bot.why))
    const answer = withoutSecrets(bot.answer ?? '')
    try {
      this.#decisions.answer(id, answer, 'bot', false, {
        said: { ...bot, answer, at: now },
        log: this.#row(kind, decision, answer),
      })
    } catch {
      // The user, or the time, was faster.
      throw new BotRefused(GONE)
    }
    // Words of its own, which the agent of the task reads: not one of the choices that the task gave itself.
    const own = kind === 'deny' || (kind === 'answer' && !decision.options.some(({ label }) => label === bot.answer))
    if (own && 'chatId' in by) this.spreads(by.chatId, chatId)
    this.#bot.changed()
    if (kind === 'answer') {
      const often = this.#asksOften(chatId)
      const asked = often > 0 ? ` It asked ${often} questions in ten minutes, so Vecdo asked it back why.` : ''
      return `Answered. It is no permission: what "${this.#nameOf(chatId)}" does next is asked by itself.${asked}`
    }
    return allows
      ? `Allowed, for this once.${bot.backup ? ' Vecdo kept what goes first.' : ''}`
      : 'Not allowed, and the task was told why.'
  }

  /** What only the user decides, with all that they need for one click. */
  #prepare(decision: Decision, bot: BotAnswer, judged: Judged, { changes, back }: Asked): string {
    if (this.#unasked(decision)) return this.#leave(decision, bot, judged.why)
    if (!changes || !back) {
      throw new BotRefused(
        `This is the owner's: ${judged.why} Prepare it for them: call answer_task again with your answer and why, and with changes, what will be different, and back, how to go back, or that there is no way back.`,
      )
    }
    const said = { ...bot, did: 'prepared' as const, left: judged.why, changes, back }
    this.#note(decision, said, 'prepared')
    return `This is the owner's: ${judged.why} They see it now, prepared by you, and decide it with one click. Go on with your other tasks.`
  }

  /** What the bot would have answered, and why the user does all the same. While they are not asked, nobody waits for that. */
  #leave(decision: Decision, bot: BotAnswer, left: string): string {
    if (this.#unasked(decision)) {
      if (!this.#without(decision, left, { bot })) throw new BotRefused(GONE)
      const then = this.#store.leavesOut(decision.chatId) ? 'left out' : 'set aside for them'
      return `This is not yours to allow: ${left} The owner is not asked now, so it is ${then}, and the task was told to go on with the rest. Do not try to reach the same in another way.`
    }
    this.#note(decision, { ...bot, did: 'left', left }, 'left')
    return `This is the owner's now: ${left} They see it. Go on with your other tasks, and do not try to reach the same in another way.`
  }

  #note(decision: Decision, said: BotAnswer, kind: string): void {
    if (!this.#store.setBotAnswer(decision.id, clean(said), this.#row(kind, decision, null))) throw new BotRefused(GONE)
    this.#bot.changed()
  }

  /** The line of its log about a question: what was asked, and what it answered. */
  #row(kind: string, decision: Decision, answer: string | null): BotAction {
    const what = inLine(decision.category === 'question' ? decision.title : (decision.detail ?? decision.title), 200)
    const name = this.#nameOf(decision.chatId)
    const files = this.#decisions.scriptOf(decision.id)?.shown.files.map((file) => file.name) ?? []
    // With full permission nothing stands on a list of theirs (`Store.leaveOut`).
    const aside = this.#store.leavesOut(decision.chatId) ? 'Left out' : 'Set aside for you'
    const texts: Record<string, string> = {
      answer: `Answered "${name}": ${what} → ${inLine(answer ?? '', 120)}`,
      allow: `Allowed once for "${name}": ${what}`,
      script: `Allowed once for "${name}": ${what}${files.length > 0 ? ` · it runs ${inLine(files.join(', '), 200)}` : ''}`,
      deny: `Did not allow "${name}": ${what}`,
      prepared: `Prepared for you, from "${name}": ${what}`,
      left: `Left to you, from "${name}": ${what}`,
      chose: `Vecdo answered "${name}" for you: ${what} → ${inLine(answer ?? '', 120)}`,
      way: `Told "${name}" to do it in another way first: ${what}`,
      aside: `${aside}, from "${name}": ${what}`,
      unwanted: `Not done, because you dropped it, although "${name}" wanted it again: ${what}`,
      unseen: `${aside}, from "${name}", because Vecdo Bot could not look at it: ${what}`,
    }
    const text = withoutSecrets(texts[kind] ?? what)
    return { id: randomUUID(), kind, text, chatId: decision.chatId, decisionId: decision.id, at: this.#now() }
  }

  #nameOf(chatId: string): string {
    const chat = this.#store.findChat(chatId)
    return chat ? inLine(this.#store.getWorkspace(chat.workspaceId).name, 80) : ''
  }

  // ---- While the user is not asked ----

  /**
   * What becomes of something that Vecdo Bot does not answer while the user is not asked: it never waits. Vecdo answers a
   * question of an agent itself. A task that wants a permission is told how to do it so that nobody has to be asked, once
   * in a run of its agent for each way, and else it is set aside for the user, or left out with full permission. All of
   * this allows nothing. `bot`: what the bot would have answered, which the user reads with a permission. Whether it
   * still waited.
   */
  #without(
    decision: Decision,
    left: string,
    { bot, way = null }: { bot?: BotAnswer | null | undefined; way?: Way | null } = {},
  ): boolean {
    const { id, turnId, category } = decision
    if (this.#closed || this.#store.getDecision(id).status !== 'waiting') return false
    const at = this.#now()
    const question = category === 'question'
    const dropped = !question && this.#store.droppedAside(decision) !== undefined
    const tries = question ? { all: 0, here: 0 } : this.#store.triesAside(decision)
    const undecided = !question && !dropped && isUndecided({ bot: bot ?? null, authority: this.#judgedNow(decision) })
    const unseen = undecided && tries.all < UNSEEN_TRIES
    // How much it asks pauses no task: it is asked back why (`asksBack`).
    const tooMuch = question
      ? null
      : tries.here >= TRIES
        ? TRIES_ON
        : this.#tooMuch(decision, unseen ? 'unseen' : 'wants')
    const other = question || dropped || tooMuch || !this.#ways.isNew(turnId, way) ? null : way
    const kind = question ? 'chose' : dropped ? 'unwanted' : other ? 'way' : unseen ? 'unseen' : 'aside'
    const answer = question ? ownAnswer(decision) : noOf(decision)
    const said = {
      // Why the bot would answer something else to a question is no reason of what Vecdo answers (`answeredItself`).
      ...((!question && bot) || blank('answered', at)),
      ...{ did: 'answered' as const, answer, left: tooMuch ? `${left} ${tooMuch}` : left, at },
      ...(other ? { way: other } : {}),
    }
    const log = this.#row(kind, decision, answer)
    this.#decisions.answer(id, answer, 'bot', false, { said: clean(said), log, aside: !question && !other })
    // Once for a turn, which ends its step first and may want more until then.
    if (tooMuch && this.#store.countBotLog(['flood'], this.#beganAt(turnId), decision.chatId) === 0) {
      const name = this.#nameOf(decision.chatId)
      this.#bot.noteAction('flood', `Paused "${name}": it wanted too much that is yours.`, decision.chatId, id)
      this.#pause(turnId, tooMuch)
    }
    this.#bot.changed()
    return true
  }

  /** Whether there was so much of this in the turn of a task that one more pauses it: why, else `null`. */
  #tooMuch({ chatId, turnId }: Decision, of: keyof typeof TOO_MUCH): string | null {
    const { kinds, most, why } = TOO_MUCH[of]
    const ms = Math.min(COUNTS_MS, this.#now() - this.#beganAt(turnId))
    return this.#count(kinds, ms, chatId) >= most ? why : null
  }

  #beganAt(turnId: string): number {
    return this.#store.findTurn(turnId)?.createdAt ?? 0
  }

  /** What waits for the user in a task in which they are not asked any more, like from before they handed it over. */
  #takeOver(): void {
    for (const decision of this.#store.listDecisions({ status: 'waiting' })) {
      const { id, chatId, bot, aside, createdAt } = decision
      if (bot?.did === 'looks' || this.#busy.has(id) || !this.#unasked(decision)) continue
      // They let its task ask this (let-do.ts), so they are there, for a while. It is theirs, whatever it is.
      if (aside?.state === 'allowed') {
        if (Math.abs(this.#now() - createdAt) >= THERE_MS) this.#without(decision, NOT_THERE)
        continue
      }
      // What waited when they only turned full permission on stays until somebody answers it.
      if (!this.#store.withoutAsking(chatId)) continue
      if (triedBefore(decision) || this.#store.setBotAnswer(id, blank('looks', this.#now()))) this.asked(id)
    }
  }

  // ---- What stops it ----

  /** Since when they count: since the user last let it answer, so that one touch does not follow it for good. */
  #since(): number {
    return this.#store.lastBotLog(['answers', 'on', 'resumed']) ?? 0
  }

  /** How often something was done within the time, in the task of a chat or in all. */
  #count(kinds: string[], ms: number, chatId?: string): number {
    return this.#store.countBotLog(kinds, Math.max(this.#now() - ms, this.#since()), chatId)
  }

  /** The bot tried what is never its own. It is refused each time, and the log has it. */
  #refuse(decision: Decision, why: string): never {
    this.#bot.noteAction('refused', `Refused: ${why}`, decision.chatId, decision.id)
    throw new BotRefused(why)
  }

  /** A command of one of its tasks would touch what Vecdo keeps to itself, like its key or its database. */
  touched(chatId: string): void {
    if (!this.isAnswering(chatId) || !this.#store.ledByBot(chatId)) return
    this.#halt(`the task "${this.#nameOf(chatId)}" wanted to reach files of Vecdo itself.`)
  }

  /** It answers nothing any more, until the user lets it again. The user hears why. */
  #halt(why: string): void {
    const { halted, chatId } = this.#store.getBot()
    if (halted) return
    this.#store.changeBot({ halted: { at: this.#now(), why } })
    this.#bot.noteAction('halted', `It answers nothing any more: ${why}`)
    const last = chatId ? this.#store.findChat(chatId)?.lastTurn : null
    const unasked = this.#store.handedEverything(this.#now()) !== null
    if (last) this.#store.append(last, { type: 'notice', text: botHalted(why, unasked), needsYou: true })
    this.release()
  }

  /** The user lets it answer, or takes that away: at once, also what is being checked now. */
  switched(answers: boolean): void {
    if (this.#store.getBot().halted) this.#store.changeBot({ halted: null })
    this.#bot.noteAction('answers', answers ? 'You let it answer for you.' : 'You took the answering away.')
    this.release()
  }

  /** What it looked at is the user's, when it answers nothing any more: with why, and the app tells them now. */
  release(): void {
    const why = this.#whyNot()
    if (why === null) return
    for (const stop of this.#busy.values()) stop.abort()
    this.#leaveAll(why)
  }

  // ---- The clock, and what tasks read ----

  /** What waited too long for the bot is the user's, and so is all of it while the bot has no login to work on. */
  tick(): void {
    this.release()
    this.#takeOver()
    this.learned.tick(this.isAnswering())
    if (!this.isAnswering()) return
    const now = this.#now()
    const led = this.#store.ledChats()
    this.#leaveAll('Vecdo Bot does not lead this task any more.', (_, { chatId }) => !led.has(chatId))
    if ('problem' in botWorker(this.#store, { now })) this.#leaveAll(NO_LOGIN)
    else this.#leaveAll('Vecdo Bot did not get to it in ten minutes.', (at) => Math.abs(now - at) >= LOOK_MS)
  }

  /** The bot leaves a question to the user, like when it only suggests an answer: they hear of it now. */
  leave(decisionId: string): void {
    const { bot, status } = this.#store.getDecision(decisionId)
    if (status !== 'waiting' || bot?.did !== 'looks' || this.#busy.has(decisionId)) return
    const left = 'Vecdo Bot leaves it to you, with what it would answer.'
    if (this.#store.setBotAnswer(decisionId, { ...bot, did: 'left', left })) this.#decisions.withoutBot(decisionId)
  }

  #leaveAll(left: string, when: (at: number, decision: Decision) => boolean = () => true): void {
    if (this.#closed) return
    for (const decision of this.#store.listDecisions({ status: 'waiting' })) {
      const { id, bot } = decision
      if (bot?.did !== 'looks' || this.#busy.has(id) || !when(bot.at, decision)) continue
      if (this.#unasked(decision)) {
        this.#without(decision, notDecided(decision, left))
        continue
      }
      // The user leads its task again, and with full permission nothing about a permission waits for them there either.
      if (decision.category !== 'question' && this.#store.setsAside(decision.chatId)) {
        const { class: name, why } = this.#judgedNow(decision)
        this.#decisions.setAsideNow(id, name === 'A' || name === 'B' ? notDecided(decision, left) : why)
        continue
      }
      if (!this.#store.setBotAnswer(id, { ...bot, did: 'left', left }, this.#row('left', decision, null))) continue
      // As without the bot: the Decider may think about it, when the user has turned that on.
      this.#decisions.withoutBot(id)
    }
  }

  /** Every event that the engine has stored. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (this.#bot.is(chatId)) {
      const { type } = event
      if (type !== 'turn.finished' && type !== 'turn.failed' && type !== 'turn.stopped' && type !== 'turn.paused')
        return
      // What it looked at when its turn began, and said nothing about, is the user's now. While they are not asked, a
      // turn that was cut off leaves it to the next one, for as long as it may wait (`tick`): it had no chance to.
      const began = this.#beganAt(turnId)
      const isCut = type !== 'turn.finished'
      this.#leaveAll(LEFT, (at, decision) => at <= began && !(isCut && this.#unasked(decision)))
      return
    }
    if (event.type === 'tool.started') {
      const what = readsOutside(event.kind, event.title, HUB)
      if (!what) return
      this.#reading.set(`${turnId} ${event.id}`, { turnId, chatId, what })
      this.readOutside(chatId, what)
    } else if (event.type === 'tool.finished') this.#hasRead(`${turnId} ${event.id}`)
    else if (ENDS.has(event.type))
      for (const [key, reading] of this.#reading) if (reading.turnId === turnId) this.#hasRead(key)
  }

  /** What was read is before the agent only now, so what the user wrote while it was read counts as written before it. */
  #hasRead(key: string): void {
    const reading = this.#reading.get(key)
    if (reading) this.readOutside(reading.chatId, reading.what)
    this.#reading.delete(key)
  }

  /**
   * The agent of a chat reads text from outside, which may want something of it. `from`: the chats whose words brought it,
   * where it did not read it itself, and `byBot`: with words of Vecdo Bot, so that it holds only for a while.
   */
  readOutside(chatId: string, what: string, from?: readonly string[], byBot?: boolean): void {
    this.#store.markOutside(chatId, what, from, byBot)
  }

  /**
   * Words of one chat reach another, by a message, a task that it starts or an answer, or because the other reads them:
   * they carry what the first one read outside. Vecdo Bot reads of every task that it leads, so a mark on its chat would
   * soon be on all of them and say nothing. It carries the words only in the turn that has them before it, to what it
   * writes to, starts or answers after that, because each of its turns is a session of its own. What it takes along
   * itself, in its notes and its own last words, carries no mark, but for a card that brings its words to agents
   * (`stands`). `turnId`: in which turn it was said, when these are words of an older one, like those that a search finds
   * or that the user replies to (`answered`). They may be from outside only maybe, which its turn says then; a task has no
   * maybe, so it is marked. What comes with words of the bot marks a task only while that works on them (`outsideOf` of the
   * store), so that a message which only names another task is no mark for ever.
   */
  spreads(from: string, to: string, turnId: string | null = null, answered = false): void {
    const byBot = this.#bot.is(from)
    if (from === to && !(byBot && turnId)) return
    const outside = this.#store.outsideOf(from, 'ever') ? { chatId: from, sure: 'always' as const } : null
    const isAsked = () => answered && turnId !== null && this.#store.readTurn(turnId).some(isOwners)
    const carried = !byBot ? outside : turnId ? this.said(turnId, isAsked()) : this.#carriedIn(from)
    if (!carried) return
    if (this.#bot.is(to)) {
      const turn = this.#store.findChat(to)?.lastTurn
      if (turn) this.#carry(turn.id, carried)
      return
    }
    // A task hears nothing new when only its own words come back to it.
    const turn = byBot && !turnId ? this.#store.findChat(from)?.lastTurn : null
    const all = [...((turn && this.#carrying.get(turn.id)) ?? [carried.chatId])].filter((id) => id !== to)
    const [first] = all
    const what = `${byBot ? `${BY_BOT}, from` : 'through'} the task ${first ? shortId(first) : ''}`
    if (first) this.readOutside(to, what, all, byBot)
  }

  #carry(turnId: string, carried: { chatId: string; sure: (typeof CARRIED_SURE)[number] }): void {
    if (carried.sure !== 'maybe') {
      // Only of the last turn, which is the one that works.
      const all = this.#carrying.get(turnId) ?? new Set()
      this.#carrying.clear()
      this.#carrying.set(turnId, all.add(carried.chatId))
    }
    this.#store.addCarried(turnId, carried)
  }

  /** A turn of the bot begins with words of these chats before it, like what a task that finished said last. */
  reads(turnId: string, chatIds: readonly string[]): void {
    for (const chatId of chatIds)
      if (this.#store.outsideOf(chatId, 'said') !== null) this.#carry(turnId, { chatId, sure: 'always' })
  }

  /** The bot read a text from outside itself in this turn, like a skill before it is added. */
  brought({ id, chatId }: Pick<Turn, 'id' | 'chatId'>): void {
    this.#carry(id, { chatId, sure: 'always' })
  }

  /** The marked task whose words the bot surely has before it in the turn that it works on. */
  #carriedIn(botId: string): Kept {
    const turn = this.#store.findChat(botId)?.lastTurn
    const carried = turn ? this.#store.carriedBy(turn.id) : null
    return carried?.sure === 'maybe' ? null : carried
  }

  /** The same in one turn of the bot, also after a restart, for what it does there because of words of the user (`OwnerGate`). */
  carries(turnId: string): string | null {
    const carried = this.#store.carriedBy(turnId)
    return carried && carried.sure !== 'maybe' ? carried.chatId : null
  }

  /**
   * The same for what brings its words on to agents again and again, like the card of an automation: also of the turns
   * whose words stand before it again in this one, because "yes, do that" is about those. What it answers now, or changes
   * after a word of the user, is what it said there. After a wake-up further back it only may be.
   */
  stands(turnId: string): Carried {
    const recalled = this.#bot.recalls({ id: turnId })
    const last = recalled.findIndex(({ byOwner }) => byOwner)
    const carried = surest([
      this.#store.carriedBy(turnId),
      ...recalled.map(({ turnId: before, byOwner }, back) => {
        const said = this.said(before, back === last)
        return back === 0 || byOwner ? said : atMost('maybe', said)
      }),
    ])
    return carried && { chatId: carried.chatId, ...(carried.sure === 'maybe' ? { earlier: true } : {}) }
  }

  /**
   * The same for what it said in a turn, which may be what it said before in other words: surely what the user asked it
   * for before. What woke it right before the user wrote in that turn is what they may have asked it to write out, or they
   * asked for something else, which nobody can tell apart. So that counts as sure only for the turn in which they answer
   * just this (`answered`), and else as a maybe, like all that woke it before. This looks back once from there and no
   * further, so that a mark ends by itself, about two times as far back as the bot reads its last words, however many
   * cards say so meanwhile.
   */
  said(turnId: string, answered = false): Kept {
    const after = (carried: Kept): Kept => (carried?.sure === 'here' ? { ...carried, sure: 'maybe' } : carried)
    return surest([
      after(this.#store.carriedBy(turnId)),
      ...this.#bot.recalls({ id: turnId }).map(({ turnId: before, byOwner }, back) => {
        const carried = after(this.#store.carriedBy(before))
        return byOwner ? carried : atMost(answered && back === 0 ? 'here' : 'maybe', carried)
      }),
    ])
  }

  close(): void {
    this.#closed = true
    for (const stop of this.#busy.values()) stop.abort()
  }
}

/** With these an agent works no more in a turn. */
const ENDS: ReadonlySet<TurnEvent['type']> = new Set(['turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused'])

/** The newest of the surest. */
const surest = (all: Kept[]): Kept =>
  CARRIED_SURE.flatMap((sure) => all.find((one) => one?.sure === sure) ?? []).at(0) ?? null

/** The same mark, no surer than this. */
const atMost = (most: (typeof CARRIED_SURE)[number], carried: Kept): Kept =>
  carried && CARRIED_SURE.indexOf(carried.sure) < CARRIED_SURE.indexOf(most) ? { ...carried, sure: most } : carried

/** Whether the bot answered this already, and it is the user's all the same. */
export const triedBefore = ({ bot }: Pick<Decision, 'bot'>) =>
  bot?.did === 'prepared' || (bot?.did === 'left' && bot.answer !== null)

/**
 * Why something is not done that the bot may allow and did not decide: with what the engine found itself, like what the
 * user's own words do not say, because that is what they can change.
 */
const notDecided = ({ authority }: Pick<Decision, 'authority'>, left: string): string => {
  const theirs = authority?.theirs
  if (!theirs) return left
  return left === LEFT ? theirs : `${left} ${theirs}`
}

const GONE = 'It was answered or dropped meanwhile, so there is nothing to answer any more.'
const LEFT = 'Vecdo Bot left it to you.'
export const DROPPED = 'You took it off your list, so it is not done.'
export const NOT_THERE = 'Its task came to it, as you let it, and nobody answered within an hour.'
const NO_LOGIN = 'Vecdo Bot has no account to work on now.'
const PLAIN_FIRST = 'Vecdo cannot read first what it runs, so its task does it with plain commands when it can.'
const NOT_SHOWN = 'Vecdo Bot was not shown all of it in this turn.'
const FORGOTTEN = 'Vecdo does not know any more what it runs.'
const OTHERWISE =
  'What it runs, or what Vecdo Bot may answer here, is not the same any more as when it was shown and checked.'

/** Why a question is the user's in a turn that began with Full access as their own. */
const NO_GUARD =
  'Its agent still works without a guard, with your Full access, because it began before Vecdo Bot led it.'

export const saidOf = ({ says, why }: BotCheck) =>
  `The independent check ${says === 'no' ? 'said no' : 'was not sure'}${why ? `: ${why}` : '.'}`

/** Its words without passwords and keys, and not longer than a card shows. */
const clean = (said: BotAnswer): BotAnswer => {
  const short = (text: string | null) => text && withoutSecrets(text).slice(0, 1_000)
  return {
    ...said,
    answer: short(said.answer),
    why: short(said.why),
    changes: short(said.changes),
    back: short(said.back),
  }
}

/** An option of a question exactly as the agent wrote it, or the bot's own words. */
function asOption(answer: string, { options, multiple }: Decision): string {
  const plain = (text: string) =>
    text
      .replace(/\(recommended\)/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  const whole = options.find(({ label }) => plain(label) === plain(answer))
  if (whole) return whole.label
  if (!multiple) return answer
  const parts = answer.split(',').map((part) => options.find(({ label }) => plain(label) === plain(part))?.label)
  return parts.every((label) => label !== undefined) ? parts.join(', ') : answer
}
