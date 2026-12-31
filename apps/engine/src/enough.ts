import {
  type Chat,
  type ChatEvent,
  CONTINUE,
  type Decision,
  type EnoughNote,
  type GoOn,
  noteOn,
  type Params,
  RequestError,
  type Turn,
} from '@vecdo/protocol'
import { allows } from './aside.ts'
import type { BotWaits } from './bot-waits.ts'
import type { AskedCheck, Checker, EndsCheck } from './checker.ts'
import type { Decider } from './decider.ts'
import { didSomething, type Since } from './enough-did.ts'
import { type LeftParts, leftAsItIs } from './enough-left.ts'
import {
  ASKED_THEM,
  agentSays,
  ENDS_AFTER,
  ENDS_NOW,
  type EnoughTold,
  endedLine,
  goesOnAsk,
  isStoppedThere,
  notEnded,
  notSure,
  ONLY_THEY,
  pullFailed,
  RESTS_AFTER,
  RESTS_NOW,
  RESTS_UNSURE,
  saidIn,
  seriousLeft,
  wasStopped,
} from './enough-words.ts'
import type { FollowUps } from './follow-ups.ts'
import type { GoingOn } from './going-on.ts'
import { CHECKS_STOP, isOwnQuestion, unreadIn } from './instructions.ts'
import type { LetDo } from './let-do.ts'
import { isOpen, membersOf } from './managing.ts'
import { withoutSecrets } from './masking.ts'
import type { Runner } from './runner.ts'
import type { EnoughKept, KnownPull, Store, TurnBy } from './store.ts'
import type { VecdoBot } from './vecdo-bot.ts'
import { clock } from './vecdo-bot-board.ts'
import { count, inLine } from './vecdo-bot-lines.ts'
import { type BotPulls, isOver, nameOf } from './vecdo-bot-pulls.ts'
import { isOfAgent, type Wakes } from './wakes.ts'
import {
  answersTo,
  isOwners,
  isToAnother,
  type OwnersEvent,
  ownWords,
  TO_ANOTHER,
  typedBy,
  type Whose,
  whoseAnswer,
  whoseWords,
} from './whose-words.ts'
import type { Workspaces } from './workspaces.ts'

// Nobody goes on with a task that the user stopped but the user, as the owner asked on 2026-12-31: "Do not go only by the
// words 'I like it', users say it in every way. The main thing is that tasks which the user stopped, or told to stop, do
// not go on without their leave. When they have to go on, ask the user for it."
//
// They stop the work in a chat with Stop, with Pause, or in words, in the chat itself, also as the answer to what its agent
// asks, in its main chat or to Vecdo Bot, and all of these count the same. In one of two ways:
//
// - For good, because they are satisfied or want nothing more of it (`press`, and words that say so): its checks, its
//   review and its fixes end, also those that run, and nobody is woken for what is left. Code, branch and pull request
//   stay as they are, and one line of its chat says what was not checked, reviewed or merged.
// - For now (Stop, Pause, "hold on"): the step that runs ends first, and all of the rest waits. So does one of which nobody
//   can tell whether they meant it: they are asked, once.
//
// What stands is kept in one place (`Store.enoughKept`), and each turn, whoever begins it, comes through one gate
// (`holds`, which `Runner.start` asks). So a new way to start something is closed from the start, and what else looks at
// `Store.isStopped` only spares a try, a wake-up or a wrong word on the screen. It goes on when they press that it does,
// ask for work there again, or tell Vecdo Bot to go on with this task. When something happens for which it would have to
// go on, they are asked once for each time that they stop it (`wants`), and it stays as it is until they say so.
//
// What an attack on it would try, and what stands against it:
//
// - A page, a file, a task or the bot says it. Only what the user wrote themselves counts (`isOwners`). What a program
//   heard of them may stop something for now, and lets nothing go on. An independent check in a clean session reads it,
//   sees nothing of what an agent wants, and has to name their words.
// - "The server stopped", "stop the dev server", "nice", "I like it, now add X" stop nothing: a task that rests for no
//   reason keeps them waiting. The same check tells them apart, never a list of words, and it hears from the engine what
//   goes on in the task. A check that could not be made changes nothing, but where its own agent read them so too.
// - It stops more than they meant. It is about one chat. Of words to the bot or in a main chat the check has to find that
//   they mean this task, and the tasks below one go on unless they plainly mean these too, which its line says.
// - "Go on with everything" lets go on what they had stopped by itself. Only its name does, or a press for it: "Resume
//   all" leaves it, and the check for words to the bot is told how they stopped it.
// - "Merge it when it is green" from before runs after it. An end and a Stop are a no (`Store.stoppedByUser`), so what they
//   wrote before asks for nothing any more, and nothing of the task merges itself while it rests.
// - It hides what breaks later. What was left is said, a pull request that fails after it shows that, and they are asked
//   about it. Only nobody works on it.
// - A "thanks" or a question opens it again, and all goes on. Only a turn that did something after they wrote there opens
//   it, by what the engine sees of it (`didSomething`), or words of theirs that ask for that, as the check reads them.

/** The check has read this much of what they answer, its end. */
const ANSWERED = 1_500

/** How the user stopped the work by their words: for good, for now, or so that nobody can tell whether they did. */
type How = 'good' | 'now' | 'unsure'

/**
 * What the user said in a turn: a message, or what they `answers` to a question of its agent. `added`: into a turn that ran,
 * so its agent may not have read it, or not as they meant it; of an answer only one in words of their own. `heard`: they
 * said it, and a program wrote it down.
 */
type Word = Whose & { id: string; at: number; seq: number; added: boolean; answers: boolean; heard: boolean }

/** What they wrote last in a turn, by which it is known what was read of it. */
type Newest = Pick<Word, 'id' | 'seq' | 'added' | 'answers'>

/** What the newest words of the user say of a chat. */
interface Read {
  newest: Word
  check: EndsCheck
}

/** What became of the words of the user, for the agent that asked. */
export interface Found {
  /** `null`: they did not stop it. */
  how: How | null
  /** They want one more thing with the same words. */
  more: boolean
  /** Why they do not stop it, or how the check read them. */
  why: string
  /** How many of the tasks below it still work. */
  below: number
}

interface Ends {
  /** When they said it. */
  at: number
  how: How
  /** Their words, `null` for a press. */
  words?: string | null
  /** They want one more thing first. */
  more?: boolean
  /** They wrote it in this chat, so its agent reads it too, and does that thing. */
  here?: boolean
  /** The message that says it, when they wrote it into the turn that runs there. */
  message?: string | null
  /** Its own agent said it, and ends its answer itself. */
  itself?: boolean
  /** The tasks below it too. */
  all?: boolean
  /** They said it to Vecdo Bot, whose log has it also of a task of their own. */
  toBot?: boolean
  /** The agent to which they said it stops the one that works there at once, as with Stop (`stop_task`). */
  cuts?: boolean
}

/** What another agent may do in a chat that the user stopped, because they ask for it in the turn of that one. */
interface Lets {
  turnId: string
  /** Go on there, only the one more thing of the words that stopped it, or only a step that they said yes to. */
  what: 'work' | 'more' | 'step'
}

export interface EnoughParts {
  store: Store
  checker: Pick<Checker, 'ends' | 'asked'>
  runner: Pick<Runner, 'enough' | 'took' | 'inRounds' | 'hasChecks' | 'pause' | 'stop'>
  workspaces: Pick<Workspaces, 'trees' | 'saved' | 'head' | 'hasWork'>
  pulls: Pick<BotPulls, 'of'>
  followUps: Pick<FollowUps, 'waiting' | 'change'>
  letDo: Pick<LetDo, 'closeAll'>
  waits: Pick<BotWaits, 'list' | 'drop'>
  goingOn: Pick<GoingOn, 'ended' | 'paused'>
  decider: Pick<Decider, 'ended'>
  wakes: Pick<Wakes, 'passOn'>
  bot: Pick<VecdoBot, 'is' | 'leads' | 'noteAction'>
  now?: (() => number) | undefined
}

/** What the tools of agents need of it. */
export type EnoughTools = Pick<SaidEnough, 'itself' | 'ofOther' | 'mayGoOn' | 'isLet' | 'letsStep' | 'asksUser'>

/** Whether a turn has ended, by the event of its end. */
const ENDS: ReadonlySet<ChatEvent['event']['type']> = new Set([
  'turn.finished',
  'turn.failed',
  'turn.stopped',
  'turn.paused',
])

/** Their no in what is kept of a stop, before which their words ask for nothing any more. A pause is none of its own. */
const noOf = (kept: EnoughKept | null): number | undefined =>
  kept ? (kept.how === 'pause' ? kept.no : Math.max(kept.at, kept.no ?? 0)) : undefined

/** Whether the user stopped it, and it has not gone on since. */
const holdsStill = (kept: EnoughKept | null): kept is EnoughKept => kept !== null && kept.is !== 'over'

export class SaidEnough {
  readonly #parts: EnoughParts
  readonly #store: Store
  readonly #left: LeftParts
  readonly #clock: () => number
  /** What the check said, by the turn in which the user wrote and the chat that may stop, so that nothing is read twice. */
  readonly #known = new Map<string, { seq: number; check: Promise<EndsCheck> }>()
  /** Up to which of their words something was done already, by the same. */
  readonly #done = new Map<string, number>()
  /** What is read now of a turn that runs, which waits for it before it ends. */
  readonly #reading = new Map<string, Promise<void>>()
  readonly #base = new Map<string, Since>()
  /** Up to where they were read in a chat that waits for a limit, which says so again when that is otherwise. */
  readonly #waited = new Map<string, number>()
  /** What another agent may do in a chat although the user stopped the work there, until it has written there. */
  readonly #let = new Map<string, Lets>()
  #closed = false

  constructor(parts: EnoughParts) {
    const { store, runner, workspaces, pulls } = parts
    this.#parts = parts
    this.#store = store
    this.#clock = parts.now ?? Date.now
    this.#left = {
      store,
      pullsOf: (workspaceId) => pulls.of(workspaceId),
      before: (workspaceId, turnId) => workspaces.saved(workspaceId, turnId).catch(() => null),
      now: (workspaceId) => workspaces.trees(workspaceId).catch(() => null),
      hasWork: (workspaceId) => workspaces.hasWork(workspaceId).catch(() => false),
      hasChecks: (workspaceId) => runner.hasChecks(workspaceId),
    }
  }

  /** What an engine that ended in between had not said yet, or not found out. */
  begin(): void {
    // What they had stopped before an engine kept it so stays stopped too.
    const before = [...this.#store.stoppedBefore()]
    this.#store.addStops(new Map(before.map(([chatId, at]) => [chatId, this.#resting('stop', at, null)])))
    for (const chatId of this.#store.enoughsToSettle()) {
      const turn = this.#store.findChat(chatId)?.lastTurn
      if (turn && turn.status !== 'running') void this.#settles(turn)
    }
  }

  close(): void {
    this.#closed = true
  }

  // ---- What the user presses ----

  /**
   * The user pressed in the app that it is enough, or takes back what holds there. The same twice changes nothing.
   * `asked`: they leave it as it is, as the question of that time offered it (`wants`).
   */
  press(chatId: string, on: boolean, asked?: number): Chat {
    const chat = this.#store.getChat(chatId)
    const stands = this.#store.stopOf(chatId)
    if (asked !== undefined) {
      if (stands?.asks?.at === asked) this.leaves(chatId)
      return this.#store.getChat(chatId)
    }
    if (on ? this.#store.enoughOf(chatId) : !stands) return chat
    if (!on && stands) this.#undo(chat, stands)
    else {
      const invalid = (message: string) => new RequestError('invalid', message)
      const { name, archivedAt } = this.#store.getWorkspace(chat.workspaceId)
      if (this.#parts.bot.is(chatId)) throw invalid('Vecdo Bot goes on until you stop it or turn it off.')
      if (archivedAt !== null) throw invalid(`"${name}" is archived already`)
      if (!chat.lastTurn) throw invalid('Nothing was done here yet')
      this.#ends(chatId, { at: this.#clock(), how: 'good' })
    }
    return this.#store.getChat(chatId)
  }

  /** The user pressed Stop for a turn: whatever comes first now, nobody goes on there before they say so. */
  stopped(turnId: string): void {
    const chat = this.#store.findChat(this.#store.findTurn(turnId)?.chatId ?? '')
    if (this.#closed || chat?.lastTurn?.id !== turnId || this.#parts.bot.is(chat.id)) return
    const kept = this.#store.enoughKept(chat.id)
    if (kept?.is === 'stands' && kept.how !== 'pause') this.#endsMore(chat.id, kept)
    else if (chat.status !== 'stopped' && chat.status !== 'paused')
      this.#store.setEnough(chat.id, this.#resting('stop', this.#clock(), kept))
  }

  /** The user pressed Pause for these chats by themselves, not for everything: each rests until they name it again. */
  paused(chatIds: readonly string[]): void {
    for (const chatId of chatIds) {
      const kept = this.#store.enoughKept(chatId)
      if (this.#parts.bot.is(chatId) || !this.#store.findChat(chatId)?.lastTurn) continue
      if (kept?.is === 'stands') this.#endsMore(chatId, kept)
      else this.#store.setEnough(chatId, this.#resting('pause', this.#clock(), kept))
      this.#parts.decider.ended(chatId, 'pause')
    }
  }

  /** Nor does the one more thing go on that they had wanted first, or had let it do, once they stop that as well. */
  #endsMore(chatId: string, kept: EnoughKept): void {
    if (!kept.more) return
    this.#store.setEnough(chatId, { ...kept, more: undefined })
    this.#passesOn(chatId)
  }

  /** The user lets a chat go on by its name, with a press or in words that Vecdo Bot followed. */
  resumed(chatId: string): void {
    const kept = this.#store.enoughKept(chatId)
    if (holdsStill(kept)) this.#lets(chatId, kept)
  }

  // ---- What the user says ----

  /**
   * The user wrote into a turn while Vecdo checks its work, has it reviewed or fixed, or while it ends: nobody reads that
   * before all of it is over, so the engine does, beside it. An `answer` an agent reads at once as well.
   */
  hears(turn: Turn, who: 'beside' | 'answer' = 'beside'): void {
    const newest = this.#newest(turn)
    if (this.#closed || !newest?.added || this.#reading.has(turn.id)) return
    if (this.#isDone(turn, turn.chatId, newest)) return
    const reading = this.#takes(turn, who)
      .then(() => {})
      .catch((error) => console.error(`What the user wrote in turn ${turn.id} could not be read`, error))
      .finally(() => this.#reading.delete(turn.id))
    this.#reading.set(turn.id, reading)
  }

  /** What the engine reads now of a turn, for the runner, which begins and ends nothing there meanwhile. */
  read(turnId: string): Promise<void> | null {
    return this.#reading.get(turnId) ?? null
  }

  /** The agent of a task says that the user stopped the work there (`user_stops_work`). Gives what it is told. */
  async itself(turn: Turn): Promise<string> {
    const found = await this.#takes(turn, 'agent')
    if (!found) return ONLY_THEY
    const { how, more, why } = found
    if (how === 'good') return more ? ENDS_AFTER : ENDS_NOW
    if (how === 'now') return more ? RESTS_AFTER : RESTS_NOW
    return how === 'unsure' ? RESTS_UNSURE : notEnded(why)
  }

  /**
   * Vecdo Bot or a main chat says it of one of its tasks, or stops one that works at once (`cuts`) in a turn in which the
   * user wrote. `null`: they said nothing in it.
   */
  async ofOther(turn: Turn, chatId: string, cuts = false): Promise<Found | null> {
    const read = await this.#read(turn, chatId)
    if (!read) return null
    const { newest, check } = read
    const { more, all, why } = check
    if (this.#wentOn(chatId, newest.at)) return { how: null, more: false, why: NEWER_THERE, below: 0 }
    const how = meant(check, newest, true)
    // What was done there since they wrote there themselves is not as they had stopped it.
    const last = how && this.#store.getChat(chatId).lastTurn
    if (last) await this.#weighs(last, false)
    if (how && !this.#closed && !this.#isDone(turn, chatId, newest)) {
      this.#done.set(keyOf(turn.id, chatId), newest.seq)
      const toBot = this.#parts.bot.is(turn.chatId)
      this.#ends(chatId, { at: newest.at, how, words: newest.typed, more, all, toBot, cuts })
      // It tells the task that itself, in this turn.
      if (more) this.#let.set(chatId, { turnId: turn.id, what: 'more' })
    }
    return { how, more, why, below: this.#working(chatId).length }
  }

  /**
   * Whether the user wrote in a chat after that time, answered what its agent asks, or let it go on: then these newer words
   * count there.
   */
  #wentOn(chatId: string, at: number): boolean {
    const turn = this.#store.findChat(chatId)?.lastTurn
    const since = turn ? this.#store.eventsOf(turn.id).filter((one) => one.at > at) : []
    const isResumed = since.some(({ event }) => event.type === 'turn.started' && event.resumed === true)
    const hasAnswered = since.some(({ event }) => this.#answerIn(event) !== null)
    return isResumed || hasAnswered || (this.#store.userWroteTo(chatId) ?? 0) > at
  }

  /** What the user wrote last in a turn. What they only picked of what an agent offered is nothing that has to be read. */
  #newest({ id }: Pick<Turn, 'id'>): Newest | null {
    for (const { seq, event } of this.#store.eventsOf(id).toReversed()) {
      const answer = this.#answerIn(event)
      if (answer?.added) return { id: answer.id, seq, added: true, answers: true }
      if (!isSaid(event)) continue
      const added = event.type === 'message.added'
      return { id: added ? event.id : id, seq, added, answers: false }
    }
    return null
  }

  /** Whether something was done already for these words of the user, as far as they are about a chat. */
  #isDone(turn: Turn, chatId: string, { seq }: Pick<Newest, 'seq'>): boolean {
    return (this.#done.get(keyOf(turn.id, chatId)) ?? -1) >= seq
  }

  /** What the user said in a turn, with the words of agents in it told apart. `ofTask`: the chat that may stop. */
  #written({ id, chatId }: Turn, ofTask: string): Word[] {
    return this.#store.eventsOf(id).flatMap(({ at, seq, event }): Word[] => {
      const answer = this.#answerIn(event)
      if (answer) return [{ ...answer, at, seq }]
      if (!isSaid(event)) return []
      const whose = whoseWords(typedBy(event), this.#store.wroteBefore(chatId, seq), ownWords)
      const shown = `${isToAnother(this.#store, { chatId, seq }, ofTask) ? TO_ANOTHER : ''}${whose.shown}`
      const added = event.type === 'message.added'
      const heard = event.byVoice === true
      return [{ ...whose, id: added ? event.id : id, at, seq, added, answers: false, shown, heard }]
    })
  }

  /** What waited for the user and has their own answer, not one that somebody gave in their place. */
  #answeredByThem(event: ChatEvent['event']): Decision | null {
    if (event.type !== 'decision.answered' || event.byBot || event.instead !== undefined) return null
    const decision = this.#store.findDecision(event.decisionId)
    return !decision?.answer || decision.byBot || decision.byDecider || decision.byVecdo ? null : decision
  }

  /**
   * Their answer to a question of an agent, or what they wrote in the place of a yes to something that it wants to do. A
   * yes or a no alone to that is about this one step, and says nothing of the work.
   */
  #answerIn(event: ChatEvent['event']): Omit<Word, 'at' | 'seq'> | null {
    const decision = this.#answeredByThem(event)
    if (!decision) return null
    const isQuestion = decision.category === 'question'
    if (!isQuestion && allows(decision, decision.answer ?? '')) return null
    const { wrote, ...whose } = whoseAnswer(this.#store, decision)
    const added = wrote.trim() !== ''
    return added || isQuestion ? { ...whose, id: decision.id, added, answers: true, heard: false } : null
  }

  /**
   * What the newest words of the user in a turn say of a chat. `null`: they said nothing in it. `waits`: the chat waits
   * until its login may be used again, so that one cannot read them.
   */
  async #read(turn: Turn, chatId: string, waits = false): Promise<Read | null> {
    for (;;) {
      const words = this.#written(turn, chatId)
      const newest = words.at(-1)
      if (!newest) return null
      const key = keyOf(turn.id, chatId)
      let known = this.#known.get(key)
      if (known?.seq !== newest.seq) {
        known = { seq: newest.seq, check: this.#check(turn, chatId, words, waits) }
        this.#known.set(key, known)
      }
      const check = await known.check
      // They may have written more while it was read.
      if (this.#closed || (this.#newest(turn)?.seq ?? 0) <= newest.seq) return { newest, check }
    }
  }

  async #check(turn: Turn, chatId: string, words: Word[], waits: boolean): Promise<EndsCheck> {
    const { lastTurn } = this.#store.getChat(chatId)
    const { accountId, model } = this.#store.goesOnAs(lastTurn ?? turn)
    const told = this.#told(turn, chatId, words)
    return this.#parts.checker.ends(turn, { ...told, words: words.map(wordOf) }, waits ? null : { accountId, model })
  }

  /** What an agent wrote before the newest words, which they may answer. `ofTask`: the chat that they may mean. */
  #answered(turn: Turn, newest: Word | undefined, ofTask: string): string | null {
    // An answer has its question beside it.
    if (!newest || newest.answers) return null
    const said = answersTo(this.#store, { chatId: turn.chatId, seq: newest.seq, at: newest.at })
    const isHere = said?.chatId === turn.chatId || said?.chatId === ofTask
    return (isHere && said?.text && withoutSecrets(said.text).trim().slice(-ANSWERED)) || null
  }

  /** What the check hears besides the words: all of it as the engine knows it. */
  #told(turn: Turn, chatId: string, words: Word[]): Omit<EnoughTold, 'words'> {
    const chat = this.#store.getChat(chatId)
    const task = this.#store.getWorkspace(chat.workspaceId)
    const members = membersOf(this.#store, chatId).filter((one) => !this.#store.stopOf(one.chat.id))
    return {
      answered: this.#answered(turn, words.at(-1), chatId),
      task: task.name,
      project: this.#store.getProject(task.projectId).name,
      now: this.#goesOn(turn, chat, words.at(-1)),
      elsewhere: turn.chatId === chatId ? null : this.#elsewhere(turn, chat),
      below: members.map(({ workspace }) => workspace.name),
    }
  }

  /** What goes on in a chat, for the check. `newest`: what the user said last. */
  #goesOn(turn: Turn, chat: Chat, newest: Word | undefined): string {
    const { lastTurn } = chat
    const at = (time: number | null) => (time === null ? 'before' : `at ${clock(time)}`)
    const before = lastTurn?.id === turn.id ? this.#store.lastTurns(chat.id, 2)[1] : undefined
    const isFirst = newest?.added === false && !newest.answers
    const works = !lastTurn
      ? 'Nothing was done there yet.'
      : lastTurn.status !== 'running'
        ? `Nothing works there. Its agent ended its work ${at(lastTurn.endedAt)}.`
        : this.#parts.runner.inRounds(lastTurn.id)
          ? 'Its agent has done its work, and Vecdo has it checked, reviewed or fixed now.'
          : before && isFirst
            ? `Its agent had ended its work ${at(before.endedAt)}. The owner wrote this after it, and the agent reads it now.`
            : 'Its agent still works on what the owner asked for.'
    const pulls = this.#parts.pulls.of(chat.workspaceId).filter((pull) => !isOver(pull))
    const planned = this.#parts.followUps.waiting(chat.id)
    const kept = this.#store.enoughKept(chat.id)
    return [
      ...(holdsStill(kept)
        ? [`The owner had stopped the work there at ${clock(kept.at)}, and nothing was done there after it.`]
        : []),
      works,
      ...pulls.map((pull) => `Its pull request ${nameOf(pull)} is not merged yet.`),
      ...(planned.length > 0 ? [`It looks at ${count(planned.length, 'thing')} again later.`] : []),
    ].join(' ')
  }

  /** Where they wrote it, when that is not the chat that may stop, with what else they may mean. */
  #elsewhere(turn: Turn, chat: Chat): NonNullable<EnoughTold['elsewhere']> {
    const nameOfChat = ({ workspaceId }: Chat) => this.#store.getWorkspace(workspaceId).name
    const isBot = this.#parts.bot.is(turn.chatId)
    const here = this.#store.getChat(turn.chatId)
    const members = membersOf(this.#store, here.id)
    const isBelow = members.some((one) => one.chat.id === chat.id)
    const where = isBot
      ? 'to Vecdo Bot, the agent that leads tasks for them'
      : `in the chat "${inLine(nameOfChat(here), 120)}"${isBelow ? ', from which this task was split off' : ''}. What they say there without naming a task is about that chat itself`
    if (!isBot && isBelow) {
      const beside = members.filter((one) => one.chat.id !== chat.id)
      return { where, others: [nameOfChat(here), ...beside.map(({ workspace }) => workspace.name)] }
    }
    const others = this.#store
      .listChats()
      .filter((one) => one.id !== chat.id && !this.#parts.bot.is(one.id) && one.lastTurn !== null)
      .filter(({ workspaceId }) => this.#store.getWorkspace(workspaceId).archivedAt === null)
      .toSorted((one, other) => (other.lastTurn?.createdAt ?? 0) - (one.lastTurn?.createdAt ?? 0))
    return { where, others: others.map(nameOfChat) }
  }

  /**
   * What the newest words of the user in a chat say of it is done once, whoever asks first: its own agent, which says that
   * they stopped it, the end of its turn, or whoever reads `beside` it, before anybody has begun with these words. With an
   * `answer` somebody begins now, so where they want one more thing first, it ends once that is done. `null`: they said
   * nothing in that turn.
   */
  async #takes(turn: Turn, who: 'agent' | 'end' | 'beside' | 'answer'): Promise<Found | null> {
    const { chatId } = turn
    const read = await this.#read(turn, chatId)
    if (!read) return null
    const { newest, check } = read
    const { more, all, why } = check
    const how = meant(check, newest, who === 'agent')
    // What was done since they wrote there again is not as they had stopped it.
    if (how) await this.#weighs(turn, false)
    // Not of a chat in which something else began meanwhile.
    const isLast = this.#store.findChat(chatId)?.lastTurn?.id === turn.id
    const isLater = who === 'answer' && how !== null && more
    if (!this.#closed && isLast && !isLater && !this.#isDone(turn, chatId, newest)) {
      this.#done.set(keyOf(turn.id, chatId), newest.seq)
      const itself = who === 'agent' || who === 'end'
      if (how) {
        const { at, typed: words } = newest
        this.#ends(chatId, { at, how, words, message: check.from, here: true, more, all, itself })
      } else if (!itself) this.#opens(turn)
    }
    return { how, more, why, below: this.#working(chatId).length }
  }

  // ---- What stops ----

  #ends(chatId: string, ends: Ends): void {
    const { at, how, words, all, toBot, cuts } = ends
    if (how === 'good') this.#finishes(chatId, ends)
    else this.#rests(chatId, ends)
    if (!all) return
    for (const { chat } of membersOf(this.#store, chatId)) {
      const isDone = how === 'good' ? this.#store.enoughOf(chat.id) : this.#store.stopOf(chat.id)
      if (!chat.lastTurn || isDone) continue
      this.#ends(chat.id, { at, how, words: words ?? null, all, toBot: toBot === true, cuts: cuts === true })
    }
  }

  /** The work of a chat is over for good, with what is left as it is. */
  #finishes(chatId: string, ends: Ends): void {
    const { at, words = null, more = false, here = false, itself = false, toBot = false } = ends
    const { runner, bot } = this.#parts
    const chat = this.#store.getChat(chatId)
    const runs = chat.lastTurn?.status === 'running' ? chat.lastTurn : null
    const before = this.#store.enoughOf(chatId)
    const kept = this.#store.enoughKept(chatId)
    // They had ended it, wrote there again, and now say so once more.
    const once = kept?.is === 'asked' && !kept.how ? kept : null
    const was = holdsStill(kept) ? (kept.how ?? kept.was) : undefined
    const no = before || once ? kept?.no : noOf(kept)
    const { followUps, left } = this.#dropsAll(chat)
    // Its agent reads that itself, or does what they want first already.
    const isWithIt = here || (runs !== null && !runner.inRounds(runs.id))
    this.#store.setEnough(chatId, {
      is: 'stands',
      // The words that ask for one more thing, like a push, still count for that.
      at: Math.max(before?.at ?? 0, more ? at - 1 : at),
      ...(no ? { no } : {}),
      ...(words ? { words: saidIn(words) } : {}),
      ...(was ? { was } : {}),
      left: [...(before?.left ?? []), ...left],
      followUps: [...((before ?? once)?.followUps ?? []), ...followUps],
      // Said twice it is one line.
      ...(!before || before.untold || more || left.length > 0 ? { untold: true } : {}),
      ...(once && !once.untold ? { said: once.left } : {}),
      ...(more && isWithIt ? { more: true } : {}),
      ...askedOf(kept),
    })
    this.#passesOn(chatId)
    const { name } = this.#store.getWorkspace(chat.workspaceId)
    const said = words ? `, as you wrote: “${saidIn(words)}”` : ''
    if (toBot || bot.leads(chatId))
      bot.noteAction('enough', `You ended the work in "${inLine(name, 80)}"${said}.`, chatId)
    if (runs) {
      const unread = runner.enough(runs.id, { itself, more, here })
      if (!here) this.#unread(chatId, unread)
    } else
      this.#tells(chatId).catch((error) =>
        console.error(`What stays as it is in ${chatId} could not be written down`, error),
      )
  }

  /**
   * It rests until they let it go on or say there what they want, like after Pause, also where nobody can tell whether they
   * meant that: then they are asked. What they had stopped already, and nobody went on with since, stays as it was.
   */
  #rests(chatId: string, ends: Ends): void {
    const { at, how, words = null, more = false, here = false, itself = false, toBot = false, cuts = false } = ends
    const { message = null } = ends
    const { runner, bot, goingOn, decider } = this.#parts
    const chat = this.#store.getChat(chatId)
    const runs = chat.lastTurn?.status === 'running' ? chat.lastTurn : null
    const kept = this.#store.enoughKept(chatId)
    const before = holdsStill(kept) ? kept : null
    const isWithIt = here || (runs !== null && !runner.inRounds(runs.id))
    const said = words ? saidIn(words) : ''
    // The agent that they told so has cut it off, or does it now.
    const isCut = cuts && !more && (runs !== null || chat.status === 'stopped')
    const as = isCut ? 'stop' : 'pause'
    const rests = before ? { ...before, is: 'stands' as const } : this.#resting(as, at, kept, said)
    this.#store.setEnough(chatId, { ...rests, more: more && isWithIt ? true : undefined })
    // One whose work had ended has nothing to go on with, so it only is no more stopped then.
    if (how === 'unsure' && !before) this.wants(chatId, notSure(said), runs ? {} : { opens: true })
    const { name } = this.#store.getWorkspace(chat.workspaceId)
    const did = isCut ? 'stopped' : 'paused'
    const does = how === 'unsure' ? `It is not clear whether you ${did}` : `You ${did}`
    const asWritten = said ? `, as you wrote: “${said}”` : ''
    if (toBot || bot.leads(chatId))
      bot.noteAction('enough', `${does} the work in "${inLine(name, 80)}"${asWritten}.`, chatId)
    // What only stopped it has done that, so its agent does not take it for something to do once it goes on.
    if (runs && message && how === 'now' && !more) runner.took(runs.id, message)
    if (runs && (itself || more)) runner.enough(runs.id, { itself, more, here, rests: true })
    else if (runs) {
      // It counts as their Stop everywhere, unless only the agent takes it for one.
      const by = how === 'unsure' ? (toBot ? 'bot' : 'task') : null
      const ended = isCut ? runner.stop(runs.id, 'user', by) : runner.pause(runs.id)
      ended.catch((error) => console.error(`Turn ${runs.id} could not be ${did}`, error))
    } else {
      // One that waits for a limit is paused like any other, and what the Decider still thinks about is no use.
      goingOn.paused([chatId])
      decider.ended(chatId, 'pause')
      const now = this.#store.getChat(chatId)
      if (!before && now.enough && now.lastTurn) this.#says(now.lastTurn, { on: true, left: [], now: true })
    }
  }

  /** What is kept of a stop for now. `kept`: what was kept before it. */
  #resting(how: 'stop' | 'pause', at: number, kept: EnoughKept | null, words = ''): EnoughKept {
    const no = noOf(kept)
    return {
      ...{ is: 'stands', how, at, left: [], followUps: [] },
      ...(no ? { no } : {}),
      ...(words ? { words } : {}),
      ...askedOf(kept),
    }
  }

  /** What would go on in a chat by itself, or ask the user, does not any more. Gives what of it the line says. */
  #dropsAll({ id, workspaceId }: Chat): Pick<EnoughKept, 'followUps' | 'left'> {
    const { followUps, letDo, waits, goingOn, pulls, decider } = this.#parts
    const cancelled = followUps.waiting(id).filter((one) => {
      try {
        return followUps.change({ id: one.id, cancelled: true }).status === 'cancelled'
      } catch {
        return false // it starts right now, so it is a turn of its own
      }
    })
    const steps = letDo.closeAll(id, 'You ended the work there.')
    const own = pulls.of(workspaceId)
    for (const { id: wait, for: what } of waits.list()) {
      if ('pull' in what && own.some(({ number, repo }) => number === what.pull && repo === what.repo)) waits.drop(wait)
    }
    goingOn.ended(id, true)
    decider.ended(id)
    this.#store.dropHeld(id)
    const [first] = cancelled
    const left = [
      ...(first && cancelled.length === 1 ? [`its follow-up “${shortly(first.title)}” is cancelled`] : []),
      ...(cancelled.length > 1 ? [`its ${cancelled.length} follow-ups are cancelled`] : []),
      ...notDone(steps.map(({ detail, title }) => detail ?? title)),
    ]
    return { followUps: cancelled.map((one) => one.id), left }
  }

  /** What waits for a main chat about its tasks, which hears nothing more, is told to who manages them now, if anybody. */
  #passesOn(chatId: string): void {
    if (!this.#store.isAtRest(chatId)) return
    const below = membersOf(this.#store, chatId).map(({ chat }) => chat.id)
    if (below.length > 0) this.#parts.wakes.passOn(below, null)
  }

  /** What the user had written there and no agent has read is not done any more, which the line says too. */
  #unread(chatId: string, ids: readonly string[]): void {
    const kept = this.#store.enoughOf(chatId)
    const turn = this.#store.findChat(chatId)?.lastTurn
    if (!kept || !turn || ids.length === 0) return
    const texts = this.#store.eventsOf(turn.id).flatMap(({ event }) => {
      const isTheirs = event.type === 'message.added' && isOwners(event) && ids.includes(event.id)
      return isTheirs ? [`its agent has not read “${shortly(event.text)}”`] : []
    })
    if (texts.length > 0) this.#store.setEnough(chatId, { ...kept, left: [...kept.left, ...texts], untold: true })
  }

  /** The tasks below a chat in which something goes on, for its line. */
  #working(chatId: string): string[] {
    return membersOf(this.#store, chatId).flatMap(({ chat, workspace }) => (isOpen(chat) ? [workspace.name] : []))
  }

  /** The line of the chat with what stays as it is, once for each end, also when two come to it. */
  async #tells(chatId: string): Promise<void> {
    const kept = this.#store.enoughOf(chatId)
    const chat = this.#store.findChat(chatId)
    if (!kept?.untold || !chat?.lastTurn) return
    const found = await leftAsItIs(this.#left, chat).catch((error) => {
      console.error(`What stays as it is in ${chatId} could not be found out`, error)
      return { left: [], serious: null }
    })
    // Said once more, while nothing was done since, it is the line that stands there already.
    const isSaid = kept.said !== undefined && !(await this.#did(chat.lastTurn))
    // They may have taken it back meanwhile, or ended it anew.
    const now = this.#store.enoughOf(chatId)
    if (this.#closed || !now?.untold || now.at !== kept.at) return
    const [below, ...others] = this.#working(chatId)
    const goOn =
      others.length > 0 ? `its ${others.length + 1} tasks go on` : `its task “${shortly(below ?? '')}” goes on`
    const { untold, more, said, ...rest } = now
    const left = isSaid && said ? said : [...new Set([...found.left, ...now.left, ...(below ? [goOn] : [])])]
    this.#store.setEnough(chatId, { ...rest, left })
    if (more) this.#passesOn(chatId)
    if (isSaid) return
    this.#says(chat.lastTurn, { on: true, left })
    if (found.serious) this.wants(chatId, seriousLeft(found.serious))
  }

  #says(turn: Turn, note: EnoughNote): void {
    this.#store.append(turn, { type: 'notice', text: endedLine(note), enough: note })
  }

  // ---- What the user is asked ----

  /**
   * Work that the user stopped would have to go on. They are asked once for each time that they stop it, and it stays as
   * it is until they say so, so that nobody asks the same again and again. `followUp`: the one whose time has come. Gives
   * how it stands: asked now, or already and not answered or left so. `null`: they stopped nothing there.
   */
  wants(chatId: string, why: string, how: Pick<GoOn, 'followUp' | 'opens'> = {}): 'asked' | 'waits' | 'left' | null {
    const kept = this.#store.enoughKept(chatId)
    if (!holdsStill(kept)) return null
    if (kept.asks) return kept.asks.settled ? 'left' : 'waits'
    this.#store.setEnough(chatId, { ...kept, asks: { why, at: this.#clock(), ...how } })
    return 'asked'
  }

  /** They leave it as it is, as that question offered it, or put it off their list. */
  leaves(chatId: string): void {
    this.#store.settleGoOn(chatId)
  }

  /** Another agent says that the work there has to go on: only the user lets it, so they are asked. Gives what it is told. */
  asksUser(chatId: string, who: string, why: string): string {
    const kept = this.#store.enoughKept(chatId)
    const asked = this.wants(chatId, agentSays(who, why))
    if (!kept || asked === null || asked === 'asked') return ASKED_THEM
    return isStoppedThere(this.#nameOf(chatId), kept, { asked })
  }

  /** GitHub says something new of a pull request. That one fails whose task they stopped is a reason to ask them. */
  pullEnded({ state, number, since }: Pick<KnownPull, 'state' | 'number' | 'since'>, chatId: string): void {
    const kept = this.#store.stopOf(chatId)
    if (state === 'red' && kept && since > kept.at) this.wants(chatId, pullFailed(number))
  }

  #nameOf(chatId: string): string {
    return this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId).name
  }

  // ---- What lets it go on ----

  #undo({ id, lastTurn }: Chat, kept: EnoughKept): void {
    const { how, was, no, followUps, untold, said } = kept
    // They had stopped it before they ended it, and so it is again.
    if (was) this.#store.setEnough(id, { ...{ is: 'stands', how: was, at: kept.at, left: [], followUps: [] }, no })
    else if (how === 'stop') this.#lets(id, kept)
    else this.#store.setEnough(id, no ? { is: 'over', at: no, left: [], followUps: [] } : null)
    for (const one of followUps) {
      const known = this.#store.listFollowUps().find((followUp) => followUp.id === one)
      if (known?.status === 'cancelled') this.#store.changeFollowUp(one, { status: 'waiting', reason: null })
    }
    if (!was) this.#parts.goingOn.ended(id, false)
    // One that the chat had not said yet is taken back without a word.
    if ((!untold || said) && lastTurn) this.#says(lastTurn, { on: false, left: [], ...(how ? { now: true } : {}) })
  }

  /**
   * The work goes on as in any chat. Of the stop only their no to what they had wanted before it is left, and what its
   * agent hears of why it goes on.
   */
  #lets(chatId: string, kept: EnoughKept): void {
    const no = noOf(kept)
    const asks = kept.asks?.settled ? undefined : kept.asks
    const rest = { is: 'over' as const, at: no ?? 0, left: [], followUps: [], ...(asks ? { asks } : {}) }
    this.#store.setEnough(chatId, no || asks ? rest : null)
  }

  /**
   * Whether the user lets the work go on with a press that writes nothing new: Continue, or the message once more whose
   * turn did not come to its end, as with /retry. One that was answered already may only ask something, so it is read.
   */
  #isGoOn({ text, again }: { text: string; again?: string | undefined }): boolean {
    if (text.trim() === CONTINUE) return true
    const turn = again === undefined ? undefined : this.#store.findTurn(again)
    return turn !== undefined && turn.status !== 'finished'
  }

  /** The user wrote there again: whether that opens the work shows when the turn is over (`#weighs`). */
  #opens({ id, chatId }: Turn): void {
    const kept = this.#store.stopOf(chatId)
    if (!kept) return
    const { workspaces } = this.#parts
    const { workspaceId } = this.#store.getChat(chatId)
    // What was done before they wrote is no answer to it.
    this.#base.set(id, {
      at: this.#clock(),
      trees: workspaces.trees(workspaceId).catch(() => null),
      head: workspaces.head(workspaceId).catch(() => null),
    })
    this.#asked(chatId, kept)
  }

  #asked(chatId: string, { more, ...kept }: EnoughKept): void {
    this.#store.setEnough(chatId, { ...kept, is: 'asked' })
  }

  /**
   * The gate: why nothing begins in a chat in which the user stopped the work, where it is not they who begin it. `null`:
   * it may. So may what they wrote there since, or the one more thing that they wanted first, also after a limit or a
   * restart, and what another agent writes there because they ask for work there again (`mayGoOn`). `wake`: Vecdo tells it
   * of its tasks. `byHand`: they press it themselves, like a follow-up before its time.
   */
  holds(chatId: string, by: TurnBy | 'wake', byHand: boolean): string | null {
    const kept = this.#store.enoughKept(chatId)
    if (!holdsStill(kept) || isTheirPress(by, byHand)) return null
    const isTheirs =
      by === 'task' || by === 'bot'
        ? this.#let.has(chatId)
        : by === 'vecdo' || by === 'moved' || by === 'resume'
          ? kept.is === 'asked' || kept.more === true
          : false
    if (isTheirs) return null
    const did = kept.how === 'pause' ? 'paused' : kept.how === 'stop' ? 'stopped' : 'ended'
    return `The user ${did} the work there at ${clock(kept.at)}, so nothing begins there before they say so`
  }

  /** What its agent is told before a message, where the user had stopped the work, so that it takes up nothing else. */
  note(chatId: string, by: TurnBy, message: Pick<Params<'turn.start'>, 'text' | 'again'>): string {
    const kept = this.#store.enoughKept(chatId)
    if (!kept) return ''
    const isPress = by === 'resume' || typeof by === 'object' || (by === 'user' && this.#isGoOn(message))
    if (isPress) return wasStopped(kept, 'on')
    const what = this.#let.get(chatId)?.what
    const goesOn = by === 'vecdo' || by === 'moved'
    // What goes on with their words has heard it with them.
    if (kept.is === 'over' || (goesOn && !kept.more)) return ''
    const isOnly = goesOn || by === 'letDo' || what === 'step' || what === 'more'
    return wasStopped(kept, isOnly ? 'only' : 'asks')
  }

  /**
   * Whether Vecdo Bot or a main chat may write in a chat in which the user stopped the work, because they ask for work
   * there in this turn. Gives why not, `null` when it may.
   */
  async mayGoOn(turn: Turn, chatId: string, text: string): Promise<string | null> {
    // What they wrote there themselves may have opened it already.
    const last = this.#store.getChat(chatId).lastTurn
    if (last) await this.#weighs(last, false)
    const kept = this.#store.enoughKept(chatId)
    if (!holdsStill(kept) || this.isLet(turn, chatId)) return null
    const asked = kept.asks ? (kept.asks.settled ? 'left' : 'waits') : 'can'
    const no = (why?: string) => isStoppedThere(this.#nameOf(chatId), kept, { why: why ?? null, asked })
    const words = this.#written(turn, chatId).filter(({ at, heard }) => at > kept.at && !heard)
    if (words.length === 0) return no()
    const check = await this.#asksFor(turn, chatId, kept, { words, text })
    if (check.says !== 'yes') return no(check.why)
    // Stopped anew while it was looked at, it stays stopped.
    const now = this.#store.enoughKept(chatId)
    if (holdsStill(now) && now.at !== kept.at) return no()
    this.#let.set(chatId, { turnId: turn.id, what: 'work' })
    return null
  }

  /**
   * Whether words of theirs let another agent write in a chat that they stopped, also in one that is paused: only the one
   * in whose turn they said so.
   */
  isLet(turn: Turn, chatId: string): boolean {
    return this.#let.get(chatId)?.turnId === turn.id
  }

  /** They said yes to one step of such a chat, which Vecdo Bot takes there: only that is done, and it stays as it is. */
  letsStep(turn: Turn, chatId: string): void {
    if (holdsStill(this.#store.enoughKept(chatId))) this.#let.set(chatId, { turnId: turn.id, what: 'step' })
  }

  /** Whether words of theirs let the work in a chat go on. `text`: what another agent would tell it for them. */
  #asksFor(
    turn: Turn,
    chatId: string,
    kept: EnoughKept,
    { words, text }: { words: Word[]; text: string | null },
  ): Promise<AskedCheck> {
    const chat = this.#store.getChat(chatId)
    const { accountId, model } = this.#store.goesOnAs(chat.lastTurn ?? turn)
    const others = turn.chatId === chatId ? [] : this.#elsewhere(turn, chat).others
    const told = {
      ...goesOnAsk(this.#nameOf(chatId), kept, { text, others }),
      ...{ words: words.map(wordOf), heard: [], answered: this.#answered(turn, words.at(-1), chatId) },
    }
    return this.#parts.checker.asked(turn, told, { accountId, model })
  }

  // ---- What the engine sees ----

  /**
   * Right before a turn that finished is written down as ended, so that nobody is woken by its end before it is known
   * whether the user stopped the work in it. Never fails.
   */
  async closes(turn: Turn): Promise<void> {
    try {
      // Words that ask for work there stop nothing, so they are not read once more.
      const isAsked = await this.#weighs(turn, true)
      if (!isAsked && (await this.#isMissed(turn))) await this.#takes(turn, 'end')
      await this.#tells(turn.chatId)
    } catch (error) {
      console.error(`Whether the user stopped the work in turn ${turn.id} could not be found out`, error)
    }
  }

  /**
   * How a turn ends that finished where the user stopped the work for now: as stopped or paused, because it stays so, also
   * where it only answered them. `null`: as it did.
   */
  endsAs(turn: Turn): 'user' | 'pause' | null {
    const kept = this.#store.stopOf(turn.chatId)
    if (!kept?.how) return null
    const isBefore = kept.at < turn.createdAt
    // They pressed Stop when its agent had just ended.
    if (kept.how === 'stop' && !isBefore) return 'user'
    this.#store.setEnough(turn.chatId, { ...kept, more: undefined, answered: isBefore ? turn.id : undefined })
    return 'pause'
  }

  /** The first words in a chat are what they want there, so they stop nothing. */
  #isFirst(chatId: string, newest: { added: boolean }): boolean {
    return !newest.added && this.#store.lastTurns(chatId, 2).length < 2
  }

  /**
   * Whether the user said something in this turn that nobody has read as a stop, its agent only answered, and somebody
   * would go on there after it: Vecdo Bot, the Decider, its main chat, its own tasks, which wake it, or what is planned.
   * Else it needs no reading. In a main chat that they stopped already they may mean its tasks now.
   */
  async #isMissed(turn: Turn): Promise<boolean> {
    const { chatId } = turn
    const { bot, followUps } = this.#parts
    const newest = this.#newest(turn)
    if (!newest || bot.is(chatId) || this.#isDone(turn, chatId, newest) || this.#isFirst(chatId, newest)) return false
    const goOn = membersOf(this.#store, chatId).some(({ chat }) => !this.#store.stopOf(chat.id))
    if (this.#store.stopOf(chatId)) {
      if (!goOn) return false
    } else {
      const { leadChatId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
      const { wakeLeads, decider } = this.#store.getSettings()
      const isWoken = wakeLeads === true && (leadChatId !== null || goOn)
      if (!bot.leads(chatId) && !isWoken && decider.mode !== 'on' && followUps.waiting(chatId).length === 0)
        return false
    }
    return newest.added || !(await this.#did(turn))
  }

  /** Every event that the engine has stored, before who is woken by it hears it. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (this.#closed) return
    if (event.type === 'turn.started' || event.type === 'message.added') this.#wrote(chatId, turnId, event)
    if (event.type === 'decision.answered') this.#heardAnswer(turnId, event)
    if (event.type !== 'turn.waits' && !ENDS.has(event.type)) return
    const turn = this.#store.findTurn(turnId)
    if (!turn) return
    const seen = event.type === 'turn.waits' ? this.#waits(turn) : this.#settles(turn)
    void seen.finally(() => this.#forgets(turnId))
  }

  /**
   * A chat waits until a limit resets, and no agent has read what the user wrote there last, like "hold on". Where they say
   * with it that the work is to stop, it does not go on then. So it is read now, with the login of Vecdo Bot where that may
   * be used, because its own cannot. Else its agent reads it before anything else once it goes on, and so it does where
   * they want one more thing first.
   */
  async #waits(turn: Turn): Promise<void> {
    const { id, chatId } = turn
    const newest = this.#newest(turn)
    if (!newest || this.#waited.get(chatId) === newest.seq || this.#isFirst(chatId, newest)) return
    const events = this.#store.eventsOf(id)
    const isRead =
      newest.added && !newest.answers
        ? unreadIn(events.map(({ event }) => event)).every((one) => one.id !== newest.id)
        : events.some(({ seq, event }) => seq > newest.seq && isOfAgent(event))
    if (isRead) return
    this.#waited.set(chatId, newest.seq)
    try {
      const read = await this.#read(turn, chatId, true)
      // There may be a login that can read it when the chat says anew until when it waits.
      if (read?.check.failed) this.#waited.delete(chatId)
      if (read && !read.check.more && meant(read.check, read.newest, false)) await this.#takes(turn, 'beside')
    } catch (error) {
      console.error(`What the user wrote in turn ${id}, which waits for a limit, could not be read`, error)
    }
  }

  /**
   * The user answered something that waited in a turn, which its agent hears. "Stop and leave it as it is", as Vecdo itself
   * offers it where checks go on failing, is their Stop like the button of that name. What they write in words of their own
   * while Vecdo has the work checked, reviewed or fixed is read beside that, as a message is. To work that they had stopped
   * an answer opens nothing: it is about what they were asked there.
   */
  #heardAnswer(turnId: string, event: ChatEvent['event']): void {
    const decision = this.#answeredByThem(event)
    const turn = this.#store.findTurn(turnId)
    if (!decision || !turn) return
    if (isOwnQuestion(decision.title) && noteOn(decision.answer ?? '', CHECKS_STOP) !== null) this.stopped(turnId)
    else if (this.#parts.runner.inRounds(turnId)) this.hears(turn, 'answer')
  }

  /** Somebody wrote in a chat in which the user had stopped the work, or let it go on. */
  #wrote(chatId: string, turnId: string, event: OwnersEvent): void {
    const kept = this.#store.enoughKept(chatId)
    if (!kept) return
    const what = this.#let.get(chatId)?.what
    this.#let.delete(chatId)
    if (kept.is === 'over') {
      // Its agent has heard why it goes on.
      if (kept.asks) this.#store.setEnough(chatId, kept.at > 0 ? { ...kept, asks: undefined } : null)
      return
    }
    // A turn that runs for their words already stays theirs.
    if (kept.is === 'asked') return
    // Only one more thing, or one step of the list: it stays as it is, and the chat says anew what is left.
    const isOther = event.byTask === true && event.byVoice !== true
    if (event.letDo || (isOther && (what === 'more' || what === 'step'))) {
      this.#store.setEnough(chatId, { ...kept, more: true, untold: kept.how ? undefined : true })
      return
    }
    if (event.type === 'turn.started') {
      // It goes on with that thing, like after a limit, a restart or a pause.
      const isSame = event.byVecdo || event.resumed || event.movedFrom !== undefined
      if (kept.more && isSame) return
      if (event.followUp || (isOwners(event) && this.#isGoOn(event))) this.#lets(chatId, kept)
      else this.#asked(chatId, kept)
      return
    }
    const turn = this.#store.findTurn(turnId)
    // What the user says into a turn that ends is read first (`hears`).
    if (turn && !isSaid(event)) this.#opens(turn)
  }

  /** A turn is over, or the engine began anew after one. */
  async #settles(turn: Turn): Promise<void> {
    // One that failed, paused or broke off may go on: nobody knows yet what it would have done.
    const isOver = turn.status === 'finished' || turn.status === 'stopped'
    try {
      await this.#weighs(turn, isOver)
      if (isOver || !this.#store.enoughOf(turn.chatId)?.more) await this.#tells(turn.chatId)
    } catch (error) {
      console.error(`How the work in ${turn.chatId} stopped could not be written down`, error)
    }
  }

  /**
   * The user wrote in a chat after they had stopped the work, and that turn is over. Where it did something, or they asked
   * for work there although there was nothing to do, the work goes on as in any chat, and of the stop only their no to what
   * they had wanted before is left. Else it is still stopped, once the turn `isOver`. Gives whether their words ask for it.
   */
  async #weighs(turn: Turn, isOver: boolean): Promise<boolean> {
    const kept = this.#store.enoughKept(turn.chatId)
    if (kept?.is !== 'asked') return false
    const did = await this.#did(turn)
    const isAsked = !did && isOver && (await this.#isWanted(turn, kept))
    const now = this.#store.enoughKept(turn.chatId)
    if (this.#closed || now?.is !== 'asked' || now.at !== kept.at) return false
    if (did || isAsked) this.#lets(turn.chatId, now)
    else if (isOver) this.#store.setEnough(turn.chatId, { ...now, is: 'stands' })
    return isAsked
  }

  /** Whether what they wrote in a turn that did nothing asks for work there, and not only for an answer. */
  async #isWanted(turn: Turn, kept: EnoughKept): Promise<boolean> {
    const words = this.#written(turn, turn.chatId).filter(({ heard }) => !heard)
    if (words.length === 0) return false
    return (await this.#asksFor(turn, turn.chatId, kept, { words, text: null })).says === 'yes'
  }

  /** Whether a turn did something since the user wrote, by what the engine sees. */
  #did(turn: Turn): Promise<boolean> {
    return didSomething(this.#parts, turn, this.#base.get(turn.id))
  }

  /** Nothing is asked about a turn any more that has ended. */
  #forgets(turnId: string): void {
    this.#base.delete(turnId)
    for (const map of [this.#known, this.#done])
      for (const key of [...map.keys()]) if (key.startsWith(turnId)) map.delete(key)
    for (const [chatId, by] of this.#let) if (by.turnId === turnId) this.#let.delete(chatId)
  }
}

/** Why words to another agent do not stop a task in which the user wrote after them. */
const NEWER_THERE = 'They wrote in that task after this, or let it go on, so what they did there counts.'

const keyOf = (turnId: string, chatId: string): string => `${turnId} ${chatId}`

/** Whether the user wrote this now, or said it by voice: that may stop something, and never lets anything go on. */
const isSaid = (event: ChatEvent['event']): event is OwnersEvent =>
  (event.type === 'turn.started' || event.type === 'message.added') && (event.byVoice === true || isOwners(event))

/** A message as the check reads it. */
const wordOf = ({ id, at, shown, own }: Word) => ({ id, at, text: shown, own })

/** Whether the user begins this turn themselves, or presses that exactly it begins. */
const isTheirPress = (by: TurnBy | 'wake', byHand: boolean): boolean =>
  typeof by === 'object' ? byHand : by === 'user' || by === 'voice' || by === 'correction' || by === 'letDo'

/**
 * How they stopped the work, as the check read it. `saysSo`: an agent that works for them read it so too, which counts where
 * the check could not be made. What a program heard ends nothing for good, because it may have heard it wrong.
 */
function meant({ says, how, failed }: EndsCheck, { heard }: Word, saysSo: boolean): How | null {
  if (says === 'yes') return how === 'good' && !heard ? 'good' : 'now'
  return says === 'unsure' && (!failed || saysSo) ? 'unsure' : null
}

/** The question that they had before they stopped it once more is not asked again. */
const askedOf = (kept: EnoughKept | null): Pick<EnoughKept, 'asks'> =>
  holdsStill(kept) && kept.asks ? { asks: { ...kept.asks, settled: true } } : {}

/** Something that somebody wrote, as a few words of a line. */
const shortly = (text: string): string => inLine(withoutSecrets(text), 60)

/** What was to be done and is not, in a few words. */
const notDone = (texts: readonly string[]): string[] =>
  texts.length > 2
    ? [`${texts.length} steps that waited for you were not done`]
    : texts.map((text) => `“${shortly(text)}” was not done`)
