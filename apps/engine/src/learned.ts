import { randomUUID } from 'node:crypto'
import {
  type AuthorityClass,
  answerSubject,
  type ChatEvent,
  type Decision,
  type DecisionCategory,
  daysOf,
  LEARNED_DAYS,
  LEARNS_AFTER,
  type LearnedKey,
  type LearnedRule,
  learnedAction,
  learnedSubject,
  type Params,
  PERMISSION,
  RequestError,
  type VecdoBot as VecdoBotState,
} from '@vecdo/protocol'
import type { GateOfBot, Judged, Part } from './authority.ts'
import type { Teaches } from './schema.ts'
import type { LearnedRow, Store } from './store.ts'
import { dayStart } from './vecdo-bot-board.ts'
import { count, inLine } from './vecdo-bot-lines.ts'
import type { RuleTold } from './vecdo-bot-words.ts'

// What Vecdo Bot learns to do by itself, as the owner decided on 2026-12-19 (R6): only from permissions that the user
// answered themselves in an app, which the engine counts here. The same rule in the same project, allowed three times
// on two days and not refused in thirty. Nothing else is read: no preference, note, page, file or tool, no answer of the
// Decider, of the bot, of the time or from a terminal, and no model writes or judges a rule. What can be undone widens
// by itself, and the chat of the bot says so with Undo. What cannot is offered once, and counts only with the signature
// of the user's app. One refusal ends a rule, and what is not sure is asked.
//
// What can be undone is a kind of action, like pushing the own branch of a task. All else is exactly one command line,
// in the same folder, that does one thing: whoever makes the user allow something harmless three times gets just that.

const DAY_MS = 24 * 60 * 60_000
const WITHIN_MS = LEARNS_AFTER.withinDays * DAY_MS
/** What the bot learned in so many projects is offered once for all of them. */
const PROJECTS = 3
/** How often the chat of the bot tells of something that it did by itself and no backup undoes. */
const TOLD = 3
/** A longer line is not learned: a card would not show all of it. */
const LONGEST = 400

/** One of the things that a question asks to allow, as the policy reads it. */
export interface Asked {
  category: DecisionCategory
  title: string
  /** `null` for a tool, which its title names. */
  rule: string | null
}

/** What a question is about, by which `teachesOf` tells what an answer to it teaches. */
export interface Lesson {
  asked: readonly Asked[]
  parts: readonly Part[]
  /** The whole command line, exactly as the card shows it. */
  line: string | null
  /** Where it runs, from the folder of its task. `null`: there. */
  folder: string | null
}

/** What no answer ever teaches, whatever its class: money, passwords, sign-ins, and what is no permission at all. */
const NEVER: ReadonlySet<DecisionCategory> = new Set(['question', 'spend', 'secret', 'signIn', 'history'])

/**
 * What the user may hand over although no backup undoes it: only what names what it does. A push, which has to be
 * `apart` from the main branch besides, a deploy, and a package or an image that is published. Merging, a release, the
 * app stores, servers, clusters and what only sounds like a deploy stay the user's, and so do the tools of servers,
 * whose question names no target.
 */
const HANDED_OVER: ReadonlySet<string> = new Set([
  'push Push to the server?',
  'deploy Deploy?',
  'publish Publish a package?',
  'publish Publish an image?',
  'publish Publish a chart?',
  'publish Publish the extension?',
])

/** A line that names what users see, like `--prod`, or `-p` of Netlify, which is the same. */
const LIVE = /(^|[^a-z0-9])(prod|prd|production|live|main|master)([^a-z0-9]|$)|\bnetlify\b.*\s-p(\s|$)/i
/** What may stand before a command in its line and changes nothing of what the user reads there, and what cuts its output. */
const BEFORE = /^(cd [^\s;&|<>()]+ && )?(\w+=[^\s;&|<>()]* )*((npx|bunx|pnpm exec|pnpm dlx|yarn dlx) ((-y|--yes) )?)?/
const CUT = /( 2>&1)?( \| (tail|head)( -n)?( ?-?\d+)?)?$/
/** What stands for something else in a line, so that the same words may do something else the next time. */
const OPEN = /[$`%\n]|🔑/

/** What an answer to a question teaches: which rules a refusal ends, and for which one a yes counts, if for any. */
export function teachesOf(
  { asked, parts, line, folder }: Lesson,
  judged: Judged | null,
  { branch, computer }: { branch: string; computer: boolean },
): Teaches {
  const read = asked.map(({ category, title, rule }) => ({ category, title, covers: rule ?? '' }))
  const nothing: Teaches = { parts: read, learns: null }
  const [one, ...others] = asked
  const [part] = parts
  // A line that does two things is asked as one question, which names only the first of them in full. And what Vecdo cannot
  // read first may do something else the next time: Vecdo Bot is shown it each time (bot-scripts.ts).
  if (!one || !part || others.length > 0 || parts.length > 1 || part.script || computer || !judged) return nothing
  const { category, title, rule } = one
  if (judged.class === 'N' || NEVER.has(category) || OPEN.test(`${title}${rule ?? ''}`)) return nothing
  if (judged.class === 'A' && category !== 'guard') {
    if (category !== 'tool' && rule === null) return nothing
    return { parts: read, learns: { rule: rule ?? '', class: 'A' } }
  }
  const mayLearn =
    category === 'guard'
      ? judged.class === 'A'
      : judged.class === 'B'
        ? category === 'data'
        : HANDED_OVER.has(`${category} ${title}`) &&
          (category === 'push' ? part.apart === true : !LIVE.test(line ?? ''))
  if (!mayLearn || line === null || OPEN.test(line)) return nothing
  const all = judged.class === 'C' ? line.trim().replace(CUT, '') : line.trim()
  // A script that the line only calls may do something else the next time, for which Vecdo reads the same.
  const own = all.replace(BEFORE, '')
  if (judged.class === 'C' && own !== rule && !(category === 'push' && /^git push [^;&|<>()#]+$/.test(own)))
    return nothing
  const exact = `${withoutBranch(all, branch)}${folder ? ` (in ${folder})` : ''}`
  // A pattern stands for whatever is there then. A backup keeps what that is, a server does not.
  if (exact.length > LONGEST || (judged.class === 'C' && /[*?[\]{}]/.test(exact))) return nothing
  return { parts: read, learns: { rule: exact, class: judged.class } }
}

/** The branch of its task differs each time, and says nothing else: `git push origin <its branch>:develop`. */
function withoutBranch(line: string, branch: string): string {
  if (branch.length < 2) return line
  const name = branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return line.replace(new RegExp(`(?<=^|[\\s:'"+/])${name}(?=$|[\\s:'"])`, 'g'), '<its branch>')
}

const keyOf = ({ projectId, category, title, rule, covers }: LearnedRow): LearnedKey => ({
  ...{ projectId: projectId || null, category, title, rule, covers },
})

/** Whether the user allowed it often enough, on enough days and not too long ago. */
function isEnough(allowed: readonly { at: number }[], now: number): boolean {
  const near = allowed.filter(({ at }) => Math.abs(now - at) <= WITHIN_MS)
  return near.length >= LEARNS_AFTER.times && new Set(near.map(({ at }) => dayStart(at))).size >= LEARNS_AFTER.days
}

type Did = Extract<ChatEvent['event'], { type: 'learned' }>['did']

export class Learned {
  readonly #store: Store
  readonly #bot: Pick<GateOfBot, 'noteAction' | 'changed'>
  readonly #now: () => number

  constructor(parts: {
    store: Store
    bot: Pick<GateOfBot, 'noteAction' | 'changed'>
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#bot = parts.bot
    this.#now = parts.now ?? Date.now
  }

  // ---- Counting ----

  /**
   * The user answered a permission, or somebody in their place. `answering`: whether the bot answers for the user now,
   * without which nothing widens, but it still counts.
   */
  answered(decision: Decision, answering: boolean): void {
    const { id, chatId, category, answer, byBot, byDecider, byVecdo, fromTerminal, aside } = decision
    // What they let a task do from their list says something of one step alone, a while ago.
    if (category === 'question' || answer === null || byBot || byDecider || byVecdo || aside) return
    const teaches = this.#store.teachesOf(id)
    if (!teaches) return
    const projectId = this.#store.projectOf(chatId)
    const once = answer === PERMISSION.once || answer === PERMISSION.forTask
    if (!once) {
      // What lasts longer, like "Always" or Full access, is no refusal, and has its own place.
      const lasts = decision.options.some(({ label }) => label === answer) && answer !== PERMISSION.no
      if (!lasts) this.#refused(projectId, teaches)
      return
    }
    // A terminal has a key that every program of the user can read, and a row without the signature of an app is no
    // answer of the user.
    if (!teaches.learns || fromTerminal || !this.#store.isGranted(answerSubject(id, answer))) return
    const { rule, class: as } = teaches.learns
    const [part] = teaches.parts
    if (!part) return
    const now = this.#now()
    const key = { projectId, category: part.category, title: part.title, covers: part.covers, rule, class: as }
    const known = this.#store.findLearned(key)
    // What the bot does already, and what the user wants to be asked, needs no count.
    if (known?.status === 'active' || known?.status === 'kept') return
    if (known?.allowed.some(({ decisionId }) => decisionId === id)) return
    const near = (known?.allowed ?? []).filter(({ at }) => Math.abs(now - at) <= WITHIN_MS)
    this.#store.putLearned({
      ...{ id: known?.id ?? randomUUID(), ...key, status: known?.status ?? 'counting', by: known?.by ?? null },
      ...{ again: known?.again ?? false, since: known?.since ?? null, used: known?.used ?? 0 },
      ...{ lastUsedAt: known?.lastUsedAt ?? null, changedAt: now },
      allowed: [...near, { decisionId: id, answer, at: now }],
    })
    if (answering) this.#settle()
    this.#bot.changed()
  }

  /** The user does not want what was set aside for them, which is a refusal like any other. */
  dropped({ id, chatId }: Decision): void {
    const teaches = this.#store.teachesOf(id)
    if (teaches) this.#refused(this.#store.projectOf(chatId), teaches)
  }

  /** One refusal ends whatever was learned of it in this project, and in every project. The count begins at zero. */
  #refused(projectId: string, { parts }: Teaches): void {
    for (const row of this.#store.listLearned()) {
      if (row.projectId !== projectId && row.projectId !== '') continue
      if (!parts.some((part) => isAbout(row, part))) continue
      this.#end(row, 'you did not allow it.')
    }
    this.#bot.changed()
  }

  /** `why`: what the chat of the bot says when something ends that it did by itself. */
  #end(row: LearnedRow, why: string): void {
    const active = row.status === 'active'
    // Offered once: what the user wants to be asked stays so, and so does what counted in every project.
    const kept = row.status === 'kept' || row.projectId === ''
    this.#store.putLearned({
      ...{ ...row, status: kept ? 'kept' : 'counting', by: null, allowed: [], since: null, used: 0, lastUsedAt: null },
      ...{ again: row.again || active, changedAt: this.#now() },
    })
    this.#store.removeGranted(learnedSubject(keyOf(row)).what)
    if (!active) return
    const text = `Vecdo Bot asks you again before it may ${learnedAction(row)}${this.#where(row)}: ${why}`
    this.#say('ended', text, [row.id])
    this.#bot.noteAction('takenBack', text)
  }

  /** What was allowed often enough: it widens by itself when it can be undone, and else is offered once. */
  #settle(): void {
    const now = this.#now()
    for (const row of this.#store.listLearned()) {
      if (row.status !== 'counting' || !isEnough(this.#proven(row), now)) continue
      // Without a chat to say it in, it waits: nothing widens without a word.
      if (!this.#chat()) return
      if (row.class === 'C' || row.again) this.#offer(row)
      else this.#widen(row, 'itself')
    }
  }

  #widen(row: LearnedRow, by: 'itself' | 'user'): void {
    const now = this.#now()
    const active = { ...row, status: 'active' as const, by, since: now, used: 0, lastUsedAt: null, changedAt: now }
    this.#store.putLearned(active)
    const back = row.class === 'C' ? ' Taking it back does not undo what it did until then.' : ''
    const text = `Vecdo Bot may now ${learnedAction(row)} by itself${this.#where(row)}. ${this.#allowedWords(row)}${back}`
    this.#say(by === 'user' ? 'handed' : 'widened', text, [row.id])
    this.#bot.noteAction(by === 'user' ? 'handedOver' : 'learned', text)
    if (row.projectId !== '') this.#everywhere(active)
  }

  #offer(row: LearnedRow): void {
    this.#store.putLearned({ ...row, status: 'offered', by: null, changedAt: this.#now() })
    const why = row.projectId === '' ? '' : ' and did not refuse it'
    const careful =
      row.class === 'C'
        ? ' No backup undoes it, so an independent check looks at it first, every time.'
        : row.again
          ? ' You took it back before, so Vecdo asks you.'
          : ''
    const text = `Let Vecdo Bot ${learnedAction(row)} by itself${this.#where(row)}? ${this.#allowedWords(row, why)}${careful}`
    this.#say('offered', text, [row.id])
    this.#bot.noteAction('offered', text)
  }

  /** What it does by itself in three projects is offered once for all of them, and never widened by itself. */
  #everywhere(row: LearnedRow): void {
    const same = this.#store.listLearned().filter((other) => isSame(other, row))
    if (same.some(({ projectId }) => projectId === '')) return
    const active = same.filter((other) => other.status === 'active' && this.#counts(other))
    if (active.length < PROJECTS) return
    const allowed = active.flatMap((each) => each.allowed).toSorted((a, b) => a.at - b.at)
    const all: LearnedRow = { ...row, id: randomUUID(), projectId: '', status: 'counting', by: null, allowed }
    this.#offer({ ...all, since: null, used: 0, lastUsedAt: null, again: false })
  }

  // ---- What it may do ----

  /** The answers to exactly this rule that a device of the user signed, so that a row alone grants nothing. */
  #proven = (row: LearnedRow) =>
    row.allowed.filter(({ decisionId, answer }) => {
      const learns = this.#store.teachesOf(decisionId)?.learns
      if (learns?.rule !== row.rule || learns.class !== row.class) return false
      return this.#store.isGranted(answerSubject(decisionId, answer))
    })

  /** Whether a rule that says it is active stands on words of the user. */
  #counts(row: LearnedRow): boolean {
    if (row.status !== 'active' || row.since === null) return false
    if (row.by === 'user') return this.#store.isGranted(learnedSubject(keyOf(row)))
    // It widened by itself only when it can be undone, in one project, on answers that still count.
    if (row.projectId === '' || row.again || (row.class !== 'A' && row.class !== 'B')) return false
    return isEnough(this.#proven(row), row.since)
  }

  /** The rule by which the bot may do what a question asks, exactly as it is now. `null`: it is asked as always. */
  fits({ id, chatId, authority }: Decision): LearnedRow | null {
    const teaches = this.#store.teachesOf(id)
    const [part, ...others] = teaches?.parts ?? []
    if (!teaches?.learns || !part || others.length > 0 || teaches.learns.class !== authority?.class) return null
    const key = { category: part.category, title: part.title, covers: part.covers, ...teaches.learns }
    const own = this.#store.findLearned({ ...key, projectId: this.#store.projectOf(chatId) })
    const all = this.#store.findLearned({ ...key, projectId: '' })
    return [own, all].find((row) => row !== undefined && this.#counts(row) && !this.#isOld(row)) ?? null
  }

  /** The bot did something by a rule. Of what no backup undoes, its chat tells the first times. */
  used(id: string, { chatId }: Decision, checked: boolean): void {
    const row = this.#store.listLearned().find((each) => each.id === id)
    if (!row) return
    const now = this.#now()
    this.#store.putLearned({ ...row, used: row.used + 1, lastUsedAt: now, changedAt: now })
    if (row.class !== 'C' || row.used >= TOLD) return
    const chat = this.#store.findChat(chatId)
    const name = chat ? inLine(this.#store.getWorkspace(chat.workspaceId).name, 80) : 'a task'
    const since = row.since === null ? '' : ` You handed this over on ${daysOf([row.since])}.`
    const agreed = checked ? ' The independent check agreed.' : ''
    const text = `By itself, it let “${name}” run “${inLine(row.rule, 200)}”.${agreed}${since}`
    this.#say('used', text, [row.id])
  }

  /** What the bot says for why it did something by itself. */
  whyOf(row: LearnedRow): string {
    const handed = row.by === 'user' && row.since !== null ? ` You handed it over on ${daysOf([row.since])}.` : ''
    return `${this.#allowedWords(row)}${handed}`
  }

  /** The same for the independent check, which has to know whether the user handed it over or only allowed it before. */
  toldOf(row: LearnedRow): RuleTold {
    // What can be undone is learned by its kind, but a command outside the data guard as it is, see `teachesOf`.
    const isKind = row.class === 'A' && row.category !== 'guard'
    const by = row.by === 'user' ? 'user' : 'itself'
    return { by, isKind, everywhere: row.projectId === '', why: this.whyOf(row) }
  }

  // ---- What the user says ----

  /** "Hand over", whose signature covers all of the rule: another one than the engine has now is not that. */
  handOver({ id, ...said }: Params<'bot.handOver'>): void {
    const row = this.#find(id)
    const now = keyOf(row)
    const same = (['projectId', 'category', 'title', 'rule', 'covers'] as const).every((key) => said[key] === now[key])
    if (!same) throw new RequestError('invalid', 'The rule is another one by now. Look at it again.')
    if (this.#counts(row)) return
    if (row.status === 'counting') throw new RequestError('invalid', 'You allowed this not often enough yet.')
    if (row.class === 'N') throw new RequestError('invalid', 'This is only yours.')
    this.#widen(row, 'user')
    this.#bot.changed()
  }

  /** "Take back" and "Keep asking me". The same again changes nothing. */
  takeBack({ id }: Params<'bot.takeBack'>): void {
    const row = this.#find(id)
    const now = this.#now()
    const nothing = { by: null, since: null, used: 0, lastUsedAt: null, changedAt: now }
    if (row.status === 'offered') {
      this.#store.putLearned({ ...row, ...nothing, status: 'kept' })
      this.#bot.noteAction(
        'kept',
        `You want to be asked before Vecdo Bot may ${learnedAction(row)}${this.#where(row)}.`,
      )
    } else if (row.status === 'active') {
      const status = row.projectId === '' ? 'kept' : 'counting'
      this.#store.putLearned({ ...row, ...nothing, status, allowed: [], again: true })
      this.#bot.noteAction('takenBack', `You took back that Vecdo Bot may ${learnedAction(row)}${this.#where(row)}.`)
    }
    this.#store.removeGranted(learnedSubject(keyOf(row)).what)
    this.#bot.changed()
  }

  #find(id: string): LearnedRow {
    const row = this.#store.listLearned().find((each) => each.id === id)
    if (!row) throw new RequestError('not_found', 'Vecdo does not know this rule any more')
    return row
  }

  // ---- The clock ----

  /** Ends what nothing used for long and offers that nobody answered, and once a week says what could be handed over. */
  tick(answering: boolean): void {
    const now = this.#now()
    for (const row of this.#store.listLearned()) {
      if (row.status === 'active' && this.#isOld(row)) this.#end(row, `nothing used it in ${LEARNED_DAYS} days.`)
      // Nobody said a word to it, and what it stands on is too long ago. It counts anew, and may be offered again.
      else if (row.status === 'offered' && !isEnough(row.allowed, now) && row.projectId !== '')
        this.#store.putLearned({ ...row, status: 'counting', changedAt: now })
    }
    if (!answering) return
    this.#settle()
    const offers = this.#store.listLearned().filter(({ status }) => status === 'offered')
    if (offers.length === 0 || now - (this.#store.lastBotLog(['week', 'on']) ?? 0) < 7 * DAY_MS) return
    const asked = this.#store.askedSince(now - 7 * DAY_MS, now)
    // In a week without a question there is nothing to save the user.
    if (asked.length === 0) return
    const kinds = new Map<string, number>()
    const kindOf = ({ parts }: Teaches) => JSON.stringify(parts)
    for (const each of asked) if (each) kinds.set(kindOf(each), (kinds.get(kindOf(each)) ?? 0) + 1)
    const alike = [...kinds.values()].filter((times) => times > 1).reduce((sum, times) => sum + times, 0)
    const same = alike > 0 ? `, ${alike} of them more than once for the same` : ''
    const what = offers.length === 1 ? 'Hand this over?' : `Hand over these ${offers.length}?`
    const text = `In the last seven days you were asked ${count(asked.length, 'time')}${same}. ${what}`
    if (!this.#chat()) return
    this.#bot.noteAction('week', text)
    this.#say(
      'week',
      text,
      offers.map(({ id }) => id),
    )
  }

  #isOld({ since, lastUsedAt }: LearnedRow): boolean {
    return this.#now() - Math.max(since ?? 0, lastUsedAt ?? 0) >= LEARNED_DAYS * DAY_MS
  }

  // ---- What clients see ----

  /** What the user can say something about, the newest first, and how often they were asked. */
  get(): NonNullable<VecdoBotState['learned']> {
    const now = this.#now()
    const rules = this.#store
      .listLearned()
      .filter((row) => (row.status === 'active' ? this.#counts(row) : row.status !== 'counting'))
      .toSorted((a, b) => b.changedAt - a.changedAt)
      .map((row): LearnedRule => {
        const { id, status, by, since, used, lastUsedAt } = row
        const shown = { ...keyOf(row), category: row.category, class: row.class as AuthorityClass }
        return {
          ...{ id, ...shown, status: status as LearnedRule['status'], by },
          ...{ allowed: row.allowed.map(({ at }) => at), since, used, lastUsedAt },
        }
      })
    const asked = (from: number, until: number) => this.#store.askedSince(now - from * DAY_MS, now - until * DAY_MS)
    return { rules, asked: { week: asked(7, 0).length, before: asked(14, 7).length } }
  }

  /** The turn of the bot's chat that a line goes into. */
  #chat() {
    const { chatId } = this.#store.getBot()
    return chatId ? (this.#store.findChat(chatId)?.lastTurn ?? null) : null
  }

  #say(did: Did, text: string, rules: string[]): void {
    const turn = this.#chat()
    if (turn) this.#store.append(turn, { type: 'learned', did, text, rules })
  }

  #where({ projectId }: LearnedRow): string {
    if (projectId === '') return ', in every project'
    const project = this.#store.listProjects().find(({ id }) => id === projectId)
    return project ? `, in ${inLine(project.name, 80)}` : ''
  }

  #allowedWords({ allowed }: LearnedRow, more = ''): string {
    return `You allowed it ${count(allowed.length, 'time')} (${daysOf(allowed.map(({ at }) => at))})${more}.`
  }
}

/** Whether a refusal of this is one of what a rule lets the bot do. */
const isAbout = (row: LearnedRow, part: Teaches['parts'][number]) =>
  row.category === part.category && row.title === part.title && row.covers === part.covers

/**
 * Whether the user keeps one of these for themselves: they took it back from Vecdo Bot or want to be asked about it, in
 * this project or in every one, and did not hand it over since. Then nothing suggests to them to allow it for good.
 */
export const isKeptByUser = (rows: readonly LearnedRow[], projectId: string, asked: readonly Asked[]): boolean =>
  rows
    .filter((row) => row.projectId === projectId || row.projectId === '')
    .filter(({ status, again }) => status === 'kept' || (again && status !== 'active'))
    .some((row) => asked.some(({ category, title, rule }) => isAbout(row, { category, title, covers: rule ?? '' })))

const isSame = (one: LearnedRow, other: LearnedRow) =>
  isAbout(one, other) && one.rule === other.rule && one.class === other.class
