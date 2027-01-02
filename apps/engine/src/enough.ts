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
import { AFew } from './a-few.ts'
import { allows } from './aside.ts'
import { openAsks, stillOpen } from './asks.ts'
import type { BotWaits } from './bot-waits.ts'
import type { AskedCheck, Checker, EndsCheck } from './checker.ts'
import type { Decider } from './decider.ts'
import { didSomething, type Since } from './enough-did.ts'
import { type LeftParts, leftAsItIs } from './enough-left.ts'
import {
  ASKED_THEM,
  agentSays,
  BOT_GOES_ON,
  DONE_AGAIN,
  ENDED_THERE,
  ENDS_AFTER,
  ENDS_NOW,
  type EnoughTold,
  endedLine,
  goesOnAsk,
  isStoppedThere,
  NOTHING_YET,
  notAnswered,
  notEnded,
  notSure,
  ONLY_THEY,
  ONLY_TYPED,
  PASSED_MEANWHILE,
  pullFailed,
  RESTS_AFTER,
  RESTS_NOW,
  RESTS_UNSURE,
  saidIn,
  seriousLeft,
  seriousThere,
  wasStopped,
} from './enough-words.ts'
import type { FollowUps } from './follow-ups.ts'
import type { GoingOn } from './going-on.ts'
import { CHECKS_STOP, isOwnQuestion, unreadIn } from './instructions.ts'
import type { LateAsks } from './late-asks.ts'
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
//   stay as they are, and one line of its chat says what was not checked, reviewed or merged. With a press, which marks it
//   as done (marked-done.ts), no agent begins and no AI reads anything, also not for its Undo, and nothing of it comes
//   back to them.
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
// - A page, a file, a task or the bot says it. Only what the user wrote themselves counts (`isOwners`). An independent
//   check in a clean session reads it, sees nothing of what an agent wants, and has to name their words.
// - A program hears them wrong, or somebody else has their phone. What came in that way (`Word.heard`) may stop something
//   for now, and lets no agent go on in it: not for "go on", not for one more thing that is to be done first, and not as
//   words that take back a stop which they typed. A no in it counts, and the check for "go on" hears it as that.
// - "The server stopped", "stop the dev server", "nice", "I like it, now add X" stop nothing: a task that rests for no
//   reason keeps them waiting. The same check tells them apart, never a list of words, and it hears from the engine what
//   goes on in the task, also what they asked for that nobody has read yet, which "good, stop here" does not take back. A
//   check that could not be made changes nothing, but where its own agent read them so too, and it is made once more.
// - It stops more than they meant. It is about one chat. Of words to the bot or in a main chat the check has to find that
//   they mean this task, and the tasks below one go on unless they plainly mean these too, which its line says.
// - "Go on with everything" lets go on what they had stopped by itself. Only its name does, or a press for it: "Resume
//   all" leaves it, and the check for words to the bot is told how they stopped it.
// - It is said when nobody can read it, like at the limit of the only account that they have, or right before one. What they
//   said in a turn that a limit, a failure or a restart cut off counts in the one that goes on after it as if they had just
//   said it there (`#cutOff`), but not where they let it go on themselves. Who would begin there while it is read waits.
// - "Merge it when it is green" from before runs after it. An end and a Stop are a no (`Store.stoppedByUser`), so what they
//   wrote before asks for nothing any more, and nothing of the task merges itself while it rests.
// - It hides what breaks later. What was left is said, a pull request that fails after it shows that, and they are asked
//   about it. Only nobody works on it.
// - A "thanks" or a question opens it again, and all goes on. Only words of theirs that ask for work there do, as the check
//   reads them, also where its agent did more than answer: that is not checked and reviewed as if they had wanted it. Where
//   the check cannot tell, what the engine saw it do decides (`didSomething`).

/** The check has read this much of what they answer, its end. */
const ANSWERED = 1_500

/** So often the same words are read beside what runs when nobody can: each time that may wait for minutes. */
const TRIES = 2
/** So many tasks are looked through at once for what stays as it is there. */
const LOOKS_AT_ONCE = 4

/** So many turns that were cut off one after the other are looked through for what the user said in them. */
const CUT_OFF = 20

/** How the user stopped the work by their words: for good, for now, or so that nobody can tell whether they did. */
type How = 'good' | 'now' | 'unsure'

/**
 * What the user said in a turn: a message, or what they `answers` to a question of its agent. `added`: into a turn that ran,
 * so its agent may not have read it, or not as they meant it; of an answer only one in words of their own. `heard`: they
 * said it and a program wrote it down, or they wrote it on a phone, so it lets nothing go on. `null`: they typed it in an app.
 */
type Word = Whose & {
  id: string
  at: number
  seq: number
  added: boolean
  answers: boolean
  heard: 'voice' | 'phone' | null
}

/**
 * What they wrote last in a turn, by which it is known what was read of it. `isRead`: they wrote it in one before that was
 * cut off, whose agent had read it.
 */
type Newest = Pick<Word, 'id' | 'seq' | 'added' | 'answers'> & { isRead?: boolean }

/** What the newest words of the user say of a chat, and which of them say it: they may have thanked after that. */
interface Read {
  newest: Word
  said: Word
  check: EndsCheck
}

/** What became of the words of the user, for the agent that asked. */
export interface Found {
  /** `null`: they did not stop it. */
  how: How | null
  /** They want one more thing with the same words. */
  more: boolean
  /** It is said by voice or on a phone, so nobody goes on there for that one more thing. */
  heard: boolean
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
  /** They marked it as done with a press. */
  pressed?: boolean
}

/** What another agent may do in a chat that the user stopped, because they ask for it in the turn of that one. */
interface Lets {
  turnId: string
  /** Go on there, only the one more thing of the words that stopped it, or only a step that they said yes to. */
  what: 'work' | 'more' | 'step'
  /** The last of their words that was read for it. What they say in that turn after it may take it back. */
  upTo: number
}

export interface EnoughParts {
  store: Store
  checker: Pick<Checker, 'ends' | 'asked'>
  runner: Pick<Runner, 'enough' | 'took' | 'inRounds' | 'hasChecks' | 'pause' | 'stop'>
  workspaces: Pick<Workspaces, 'trees' | 'saved' | 'head' | 'hasWork' | 'openFiles'>
  pulls: Pick<BotPulls, 'of'>
  followUps: Pick<FollowUps, 'waiting' | 'change'>
  letDo: Pick<LetDo, 'closeAll' | 'openAgain'>
  lateAsks: Pick<LateAsks, 'again'>
  waits: Pick<BotWaits, 'list' | 'drop' | 'back'>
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

/** The end that they gave it for good, also while its agent answers what they wrote there since. */
const endIn = (kept: EnoughKept | null): EnoughKept | null => (holdsStill(kept) && !kept.how ? kept : null)

export class SaidEnough {
  readonly #parts: EnoughParts
  readonly #store: Store
  readonly #left: LeftParts
  readonly #clock: () => number
  /** What the check said, by the turn in which the user wrote and the chat that may stop, so that nothing is read twice. */
  readonly #known = new Map<string, { seq: number; read: Promise<{ said: Word | undefined; check: EndsCheck }> }>()
  /** Up to which of their words something was done already, by the same. */
  readonly #done = new Map<string, number>()
  /** How often words of theirs could not be read, by the same and their place. */
  readonly #failed = new Map<string, number>()
  /** Up to which of their words in a turn ask for work in a chat that they had stopped, so that they stop nothing there. */
  readonly #work = new Map<string, number>()
  /** What is read now of a turn that runs, which waits for it before it ends. */
  readonly #reading = new Map<string, Promise<void>>()
  readonly #base = new Map<string, Since>()
  /** Up to where they were read in a chat that waits for a limit, which says so again when that is otherwise. */
  readonly #waited = new Map<string, number>()
  /** What another agent may do in a chat although the user stopped the work there, until it has written there. */
  readonly #let = new Map<string, Lets>()
  /** The turns that end because the user marked their tasks as done, until they have, or somebody writes into them. */
  readonly #quiet = new Set<string>()
  /** Finds out what stays as it is, in the folders of a few tasks at once, because many may be marked as done together. */
  readonly #looks = new AFew(LOOKS_AT_ONCE)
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
      openFiles: (workspaceId) => workspaces.openFiles(workspaceId).catch(() => 0),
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
   * The user marks the work in a chat as done, or takes back what holds there. The same twice changes nothing. `asked`:
   * they leave it as it is, as the question of that time offered it (`wants`).
   */
  press(chatId: string, on: boolean, asked?: number): Chat {
    const chat = this.#store.getChat(chatId)
    if (asked !== undefined) {
      if (this.#store.stopOf(chatId)?.asks?.at === asked) this.leaves(chatId)
      return this.#store.getChat(chatId)
    }
    const kept = this.#store.enoughKept(chatId)
    // It holds also while its agent just answers what they wrote there since.
    const holds = holdsStill(kept) ? kept : null
    if (on ? this.isMarked(chatId) : !holds) return chat
    if (!on && holds) this.#undo(chat, holds)
    else {
      const why = this.cannotEnd(chat)
      if (why) throw new RequestError('invalid', why)
      this.mark(chatId)
    }
    return this.#store.getChat(chatId)
  }

  /** Marks a chat as done for the user, where nothing is against it (`cannotEnd`). `at`: the time of all that they mark with it. */
  mark(chatId: string, at = this.#clock()): void {
    this.#ends(chatId, { at, how: 'good', pressed: true })
  }

  /**
   * Whether the user marked it as done, and nothing came after that, so that doing it once more changes nothing. One that
   * they had ended with words, and of which they are asked whether it goes on, is not: with this they say that it does not.
   */
  isMarked(chatId: string): boolean {
    const kept = this.#store.isAtRest(chatId) ? this.#store.enoughOf(chatId) : null
    return kept?.pressed === true && (kept.asks === undefined || kept.asks.settled === true)
  }

  /** Why the user cannot mark a chat as done. `null`: they can. */
  cannotEnd({ id, workspaceId, lastTurn }: Chat): string | null {
    const { name, archivedAt } = this.#store.getWorkspace(workspaceId)
    if (this.#parts.bot.is(id)) return BOT_GOES_ON
    if (archivedAt !== null) return `"${name}" is archived already`
    return lastTurn ? null : NOTHING_YET
  }

  /** The user takes back the end of that time, and none that they gave it after that. Gives why it stays as it is. */
  takesBack(chat: Chat, at: number): string | null {
    const ended = endIn(this.#store.enoughKept(chat.id))
    // Said twice, like in two windows, it is taken back already, and what they had ended before it stays ended.
    if (!ended || ended.at < at) return null
    if (ended.at > at) return DONE_AGAIN
    this.#undo(chat, ended)
    return null
  }

  /**
   * Whether a turn ends because the user marked its task as done, so that nobody is woken by it, also after an Undo. Not one
   * into which they wrote something new since.
   */
  isQuiet(turnId: string): boolean {
    return this.#quiet.has(turnId)
  }

  /**
   * The user pressed Stop for a turn: whatever comes first now, nobody goes on there before they say so. Gives the turn
   * that ends by it: another one, when that had just ended and one began there by itself, which they did not see yet.
   */
  stopped(turnId: string): string {
    const chat = this.#store.findChat(this.#store.findTurn(turnId)?.chatId ?? '')
    if (this.#closed || !chat?.lastTurn) return turnId
    const last = chat.lastTurn
    if (last.id !== turnId && !this.#isUnseen(last, turnId)) return turnId
    // Vecdo Bot itself goes on until they stop it or turn it off: this ends only what it does now.
    if (this.#parts.bot.is(chat.id)) return last.id
    this.#let.delete(chat.id)
    const kept = this.#store.enoughKept(chat.id)
    if (kept?.is === 'stands' && kept.how !== 'pause') this.#endsMore(chat.id, kept)
    else if (chat.status !== 'stopped' && chat.status !== 'paused')
      this.#store.setEnough(chat.id, this.#resting('stop', this.#clock(), kept))
    return last.id
  }

  /** Whether a turn that works began by itself right after another one, with no word or press of the user since that. */
  #isUnseen({ id, chatId, status }: Turn, afterId: string): boolean {
    const [, before] = this.#store.lastTurns(chatId, 2)
    if (status !== 'running' || before?.id !== afterId) return false
    const isTheirs = this.#store.eventsOf(id).some(({ event }) => {
      if (event.type === 'turn.started' && (event.resumed === true || event.letDo)) return true
      return isSaid(event) || this.#answerIn(event) !== null
    })
    return !isTheirs
  }

  /** The user pressed Pause for these chats by themselves, not for everything: each rests until they name it again. */
  paused(chatIds: readonly string[]): void {
    for (const chatId of chatIds) {
      const kept = this.#store.enoughKept(chatId)
      if (this.#parts.bot.is(chatId) || !this.#store.findChat(chatId)?.lastTurn) continue
      this.#let.delete(chatId)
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
   * before all of it is over, so the engine does, beside it. An `answer` an agent reads at once as well. What is read of
   * the turn already comes first, because that may be about what they wrote before this.
   */
  hears(turn: Turn, who: 'beside' | 'answer' = 'beside'): void {
    const newest = this.#newest(turn)
    if (this.#closed || !newest?.added || this.#isDone(turn, turn.chatId, newest)) return
    if ((this.#failed.get(`${keyOf(turn.id, turn.chatId)} ${newest.seq}`) ?? 0) >= TRIES) return
    // What was done before they wrote is no answer to it.
    if (this.#store.stopOf(turn.chatId)) this.#begins(turn)
    this.#reads(turn, () => this.#takes(turn, who))
  }

  /**
   * The agent of a turn has done what it does. Whether that goes on as in any chat, with checks and a review, where the
   * user had stopped the work and wrote there again, is known before any of it begins: a question of theirs asks for none.
   * Also where only what is read right now will show that they wrote there again.
   */
  weighs(turn: Turn): void {
    if (this.#closed || !holdsStill(this.#store.enoughKept(turn.chatId))) return
    this.#reads(turn, () => this.#weighs(turn, true))
  }

  /** Something is read of a turn, which waits for it, one after the other. */
  #reads(turn: Turn, read: () => Promise<unknown>): void {
    const reading = (this.#reading.get(turn.id) ?? Promise.resolve())
      .then(read)
      .then(() => {})
      .catch((error) => console.error(`What the user wrote in turn ${turn.id} could not be read`, error))
      .finally(() => {
        if (this.#reading.get(turn.id) === reading) this.#reading.delete(turn.id)
      })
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
    const { newest, said, check } = read
    const { more, all, why } = check
    const heard = said.heard !== null
    if (this.#wentOn(chatId, newest.at)) return { how: null, more: false, heard, why: NEWER_THERE, below: 0 }
    const how = meant(check, said, true)
    const last = how && this.#store.getChat(chatId).lastTurn
    if (last) await this.#outdates(last)
    if (how && !this.#closed && !this.#isDone(turn, chatId, newest)) {
      this.#done.set(keyOf(turn.id, chatId), newest.seq)
      const toBot = this.#parts.bot.is(turn.chatId)
      this.#ends(chatId, { at: newest.at, how, words: said.typed, more, all, toBot, cuts })
      // It tells the task that itself, in this turn, but only where they typed it.
      if (more && !heard) this.#let.set(chatId, { turnId: turn.id, what: 'more', upTo: newest.seq })
    }
    return { how, more, heard, why, below: this.#working(chatId).length }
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

  /**
   * What the user wrote last in a turn, or in those before it that were cut off. What they only picked of what an agent
   * offered is nothing that has to be read.
   */
  #newest(turn: Turn): Newest | null {
    const { id, chatId } = turn
    for (const { seq, event } of this.#store.eventsOf(id).toReversed()) {
      const answer = this.#answerIn(event)
      if (answer?.added) return { id: answer.id, seq, added: true, answers: true }
      if (!isSaid(event)) continue
      const added = event.type === 'message.added'
      return { id: added ? event.id : id, seq, added, answers: false }
    }
    return this.#cutOff(chatId, turn).findLast(({ added, answers }) => added || !answers) ?? null
  }

  /** Up to where the user wrote in a turn. */
  #newestAt(turn: Turn): number {
    return this.#newest(turn)?.seq ?? -1
  }

  /** Words could not be read, so nothing was done for them: whoever comes to them next has them read anew. */
  #fails({ id, chatId }: Turn, { seq }: Pick<Newest, 'seq'>): void {
    const key = keyOf(id, chatId)
    const one = `${key} ${seq}`
    this.#known.delete(key)
    this.#failed.set(one, (this.#failed.get(one) ?? 0) + 1)
  }

  /** Whether something was done already for these words of the user, as far as they are about a chat. */
  #isDone(turn: Turn, chatId: string, { seq }: Pick<Newest, 'seq'>): boolean {
    return (this.#done.get(keyOf(turn.id, chatId)) ?? -1) >= seq
  }

  /** What the user said in a turn, and in those before it that were cut off. `ofTask`: the chat that may stop. */
  #written(turn: Turn, ofTask: string): Word[] {
    return [...this.#cutOff(turn.chatId, turn, ofTask), ...this.#saidIn(turn, ofTask)]
  }

  /**
   * What the user said in the last turns of a chat, before one of them (`until`) or till now, that did not come to their
   * end, like at a limit, after a failure or a restart: whether they stop the work with it nobody has found out there, and
   * maybe no agent has even read it. The next turn goes on with all of it, or reads it first. Not what they settled since:
   * they stopped or paused it, or let it go on.
   */
  #cutOff(chatId: string, until: Turn | null, ofTask = chatId): (Word & { isRead: boolean })[] {
    const kept = this.#store.enoughKept(chatId)
    const since = Math.max(noOf(kept) ?? 0, holdsStill(kept) ? kept.at : 0)
    const found: (Word & { isRead: boolean })[][] = []
    let next = until
    for (const turn of this.#store.lastTurns(chatId, CUT_OFF, until?.id ?? null)) {
      if (turn.status === 'finished' || turn.status === 'running' || (next && this.#isPressed(next))) break
      const events = this.#store.eventsOf(turn.id)
      const settled = events.findLast(({ event }) => isSettled(event))?.seq ?? 0
      const words = this.#saidIn(turn, ofTask).filter(({ at, seq }) => at > since && seq > settled)
      found.unshift(words.map((word) => ({ ...word, isRead: isTakenIn(events, word) })))
      // What they said before that, an agent had begun with.
      if (settled > 0 || (words.length > 0 && events.some(({ event }) => isOfAgent(event)))) break
      next = turn
    }
    return found.flat()
  }

  /** Whether the user let a chat go on with a press that began this turn. */
  #isPressed({ id }: Turn): boolean {
    return this.#store
      .eventsOf(id)
      .some(({ event }) => event.type === 'turn.started' && (event.resumed || (isSaid(event) && this.#isGoOn(event))))
  }

  /** What the user said in a turn, with the words of agents in it told apart. `ofTask`: the chat that may stop. */
  #saidIn({ id, chatId }: Turn, ofTask: string): Word[] {
    return this.#store.eventsOf(id).flatMap(({ at, seq, event }): Word[] => {
      const answer = this.#answerIn(event)
      if (answer) return [{ ...answer, at, seq }]
      if (!isSaid(event)) return []
      const whose = whoseWords(typedBy(event), this.#store.wroteBefore(chatId, seq), ownWords)
      const shown = `${isToAnother(this.#store, { chatId, seq }, ofTask) ? TO_ANOTHER : ''}${whose.shown}`
      const added = event.type === 'message.added'
      const heard = event.byVoice ? 'voice' : event.fromPhone === undefined ? null : 'phone'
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
    return added || isQuestion ? { ...whose, id: decision.id, added, answers: true, heard: null } : null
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
        known = { seq: newest.seq, read: this.#check(turn, chatId, words, waits) }
        this.#known.set(key, known)
      }
      const { said, check } = await known.read
      // They may have written more while it was read.
      if (this.#closed || (this.#newest(turn)?.seq ?? 0) <= newest.seq) return { newest, said: said ?? newest, check }
    }
  }

  /**
   * What these words of the user say of a chat, and which of them say it. What they said by voice or wrote on a phone may
   * stop it, and takes back no stop that they typed, nor asks for one more thing with that. So beside such words what they
   * typed is read by itself as well: a stop in that counts as it stands there, and one that is only in all of them together
   * is none that they typed, whichever of them it names.
   */
  async #check(turn: Turn, chatId: string, words: Word[], waits: boolean) {
    const { lastTurn } = this.#store.getChat(chatId)
    const { accountId, model } = this.#store.goesOnAs(lastTurn ?? turn)
    const reads = async (some: Word[]) => {
      const told = { ...this.#told(turn, chatId, some), words: some.map(wordOf) }
      const check = await this.#parts.checker.ends(turn, told, waits ? null : { accountId, model })
      return { said: some.find(({ id }) => id === check.from) ?? some.at(-1), check }
    }
    const heard = words.filter((one) => one.heard)
    if (heard.length === 0 || heard.length === words.length) return reads(words)
    const [typed, all] = await Promise.all([reads(words.filter((one) => !one.heard)), reads(words)])
    if (typed.check.says === 'yes')
      return { ...typed, check: { ...typed.check, more: typed.check.more && all.check.more } }
    // Nobody can tell what they typed, and nothing else says it plainly, so they are asked about that.
    if (typed.check.says === 'unsure' && all.check.says !== 'yes') return typed
    const said = heard.find(({ id }) => id === all.check.from) ?? heard.at(-1)
    return { said, check: { ...all.check, from: said?.id ?? null } }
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
    const isFirst = newest !== undefined && newest.id === lastTurn?.id
    const isCut = lastTurn?.status === 'failed' || lastTurn?.status === 'interrupted'
    const works = !lastTurn
      ? 'Nothing was done there yet.'
      : lastTurn.status !== 'running'
        ? isCut
          ? `Its agent was cut off ${at(lastTurn.endedAt)}, before its work was done, and may go on by itself later.`
          : `Nothing works there. Its agent ended its work ${at(lastTurn.endedAt)}.`
        : this.#parts.runner.inRounds(lastTurn.id)
          ? 'Its agent has done its work, and Vecdo has it checked, reviewed or fixed now.'
          : before && isFirst
            ? `Its agent had ended its work ${at(before.endedAt)}. The owner wrote this after it, and the agent reads it now.`
            : 'Its agent still works on what the owner asked for.'
    const pulls = this.#parts.pulls.of(chat.workspaceId).filter((pull) => !isOver(pull))
    const planned = this.#parts.followUps.waiting(chat.id)
    const kept = this.#store.enoughKept(chat.id)
    const unread = lastTurn ? this.#notRead(lastTurn, newest) : []
    return [
      ...(holdsStill(kept)
        ? [`The owner had stopped the work there at ${clock(kept.at)}, and nothing was done there after it.`]
        : []),
      works,
      ...(unread.length > 0
        ? [`No agent has read these words of theirs there yet, so nothing of it is done: ${unread.join(', ')}.`]
        : []),
      ...pulls.map((pull) => `Its pull request ${nameOf(pull)} is not merged yet.`),
      ...(planned.length > 0 ? [`It looks at ${count(planned.length, 'thing')} again later.`] : []),
    ].join(' ')
  }

  /** What the user wrote before their `newest` words into a turn that runs, or that was cut off, and no agent has read. */
  #notRead(turn: Turn, newest: Word | undefined): string[] {
    const { id, chatId, status } = turn
    const added = () => {
      const events = this.#store.eventsOf(id)
      return this.#saidIn(turn, chatId).filter((word) => word.added && !word.answers && !isTakenIn(events, word))
    }
    const unread = status === 'running' ? added() : this.#cutOff(chatId, null).filter(({ isRead }) => !isRead)
    return unread.flatMap((word) =>
      word.id !== newest?.id && word.typed.trim() ? [`“${inLine(withoutSecrets(word.typed), 300)}”`] : [],
    )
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
   * `answer` somebody begins now, so where they want one more thing first, it ends once that is done. `upTo`: the last
   * words that its agent had when it said so or had ended. What they wrote after that nobody has answered yet. `null`:
   * they said nothing in that turn.
   */
  async #takes(
    turn: Turn,
    who: 'agent' | 'end' | 'beside' | 'answer',
    upTo = this.#newestAt(turn),
  ): Promise<Found | null> {
    const { chatId } = turn
    const read = await this.#read(turn, chatId)
    if (!read) return null
    const { newest, said, check } = read
    const { more, all, why } = check
    const how = meant(check, said, who === 'agent')
    if (how) await this.#outdates(turn)
    // Not of a chat in which something else began meanwhile.
    const isLast = this.#store.findChat(chatId)?.lastTurn?.id === turn.id
    const isLater = who === 'answer' && how !== null && more
    if (!this.#closed && isLast && !isLater && !this.#isDone(turn, chatId, newest)) {
      const itself = who === 'agent' || who === 'end'
      const isNewer = newest.seq > upTo
      if (how || !check.failed) this.#done.set(keyOf(turn.id, chatId), newest.seq)
      else this.#fails(turn, newest)
      if (how) {
        this.#ends(chatId, {
          at: newest.at,
          how,
          words: said.typed,
          message: check.from,
          here: true,
          more,
          all,
          itself,
        })
      } else if ((!itself || isNewer) && newest.at >= (this.#store.stopOf(chatId)?.at ?? 0)) this.#opens(turn)
    }
    return { how, more, heard: said.heard !== null, why, below: this.#working(chatId).length }
  }

  // ---- What stops ----

  #ends(chatId: string, ends: Ends): void {
    // Vecdo Bot itself goes on until they stop it or turn it off, whatever is taken for a stop of its chat.
    if (this.#parts.bot.is(chatId)) return
    // What they had let another agent do there before this, and it has not begun, is not done any more.
    this.#let.delete(chatId)
    const { at, how, words, all, toBot, cuts } = ends
    if (how === 'good') this.#finishes(chatId, ends)
    else this.#rests(chatId, ends)
    if (!all) return
    for (const { chat } of membersOf(this.#store, chatId)) {
      const isDone = how === 'good' ? this.#store.enoughOf(chat.id) : this.#store.stopOf(chat.id)
      // What they wrote or answered in one of these after that counts there.
      if (!chat.lastTurn || isDone || this.#wentOn(chat.id, at)) continue
      this.#ends(chat.id, { at, how, words: words ?? null, all, toBot: toBot === true, cuts: cuts === true })
    }
  }

  /** The work of a chat is over for good, with what is left as it is. */
  #finishes(chatId: string, ends: Ends): void {
    const { at, words = null, more = false, here = false, itself = false, toBot = false, pressed = false } = ends
    const { runner, bot } = this.#parts
    const chat = this.#store.getChat(chatId)
    const runs = chat.lastTurn?.status === 'running' ? chat.lastTurn : null
    const kept = this.#store.enoughKept(chatId)
    // They had ended it before that, and it stands, or they wrote there again and now say so once more.
    const last = endIn(kept)
    const before = last?.is === 'stands' ? last : null
    const no = last ? last.no : noOf(kept)
    // What they see of it as a question now, they do not any more.
    const asks = pressed ? stillOpen(openAsks(this.#store, chat)).length : 0
    const dropped = this.#dropsAll(chat)
    const left = [...(asks > 0 ? [notAnswered(asks)] : []), ...dropped.left]
    // Words that end it once more are the same end. A press is one of its own: its Undo gives back what it took away itself,
    // and how they had stopped or ended it before holds again, also where its agent just answered them.
    const first = pressed ? null : last
    const earlier = first ? beforeOf(first) : holdsStill(kept) ? cutOff(kept, chat.lastTurn) : undefined
    // What they marked as done stays so, also where words of theirs that end it are read after that.
    const isMarked = pressed || last?.pressed === true
    const isUnread = pressed ? (chat.readSeq ?? chat.lastSeq) < chat.lastSeq : last?.unread === true
    if (pressed && runs) this.#ignores(runs)
    // Its agent reads that itself, or does what they want first already.
    const isWithIt = here || (runs !== null && !runner.inRounds(runs.id))
    this.#store.setEnough(chatId, {
      is: 'stands',
      // The words that ask for one more thing, like a push, still count for that.
      at: Math.max(before?.at ?? 0, more ? at - 1 : at),
      ...(no ? { no } : {}),
      ...(words ? { words: saidIn(words) } : {}),
      ...(isMarked ? { pressed: true } : {}),
      ...(earlier ? { before: earlier } : {}),
      ...(isUnread ? { unread: true } : {}),
      left: [...(before?.left ?? []), ...left],
      took: [...(last ? tookOf(last) : []), ...left],
      ...(before?.files ? { files: before.files } : {}),
      followUps: [...(first?.followUps ?? []), ...dropped.followUps],
      ...withSome('steps', [...(first?.steps ?? []), ...dropped.steps]),
      ...withSome('held', [...(first?.held ?? []), ...dropped.held]),
      ...withSome('waits', [...(first?.waits ?? []), ...dropped.waits]),
      // Said twice it is one line, but that they marked it as done is another one than that they ended it with words.
      ...(!before || before.untold || more || left.length > 0 || (pressed && !before.pressed) ? { untold: true } : {}),
      ...(last?.is === 'asked' && !last.untold && !pressed ? { said: last.left } : {}),
      ...(more && isWithIt ? { more: true } : {}),
      ...askedOf(kept),
    })
    this.#passesOn(chatId)
    const name = `"${inLine(this.#store.getWorkspace(chat.workspaceId).name, 80)}"`
    const said = words ? `, as you wrote: “${saidIn(words)}”` : ''
    if (toBot || bot.leads(chatId))
      bot.noteAction(
        'enough',
        pressed ? `You marked ${name} as done.` : `You ended the work in ${name}${said}.`,
        chatId,
      )
    if (runs) {
      const unread = runner.enough(runs.id, { itself, more, here, pressed })
      if (!here) this.#unread(chatId, unread)
    } else this.#writesDown(chatId)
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
    const rests = before ? { ...before, is: 'stands' as const, from: undefined } : this.#resting(as, at, kept, said)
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
      if (!before && now.enough && now.lastTurn) this.#says(now.lastTurn, { on: true, left: [], now: true }, now.enough)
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

  /** The user marked a task as done whose turn runs: no AI reads what they wrote in it, and nobody is woken by its end. */
  #ignores(turn: Turn): void {
    const newest = this.#newest(turn)
    if (newest) this.#done.set(keyOf(turn.id, turn.chatId), newest.seq)
    this.#quiet.add(turn.id)
  }

  /**
   * What would go on in a chat by itself, or ask the user, does not any more. Gives what of it the line says, and what
   * comes back when they take that back.
   */
  #dropsAll({ id, workspaceId }: Chat): Dropped {
    const { followUps, letDo, waits, goingOn, pulls, decider } = this.#parts
    const cancelled = followUps.waiting(id).filter((one) => {
      try {
        return followUps.change({ id: one.id, cancelled: true }).status === 'cancelled'
      } catch {
        return false // it starts right now, so it is a turn of its own
      }
    })
    const open = new Map(this.#store.listOpenSteps(id).map((step) => [step.id, step.aside]))
    const steps = letDo.closeAll(id, 'You ended the work there.')
    const own = pulls.of(workspaceId)
    const waited = waits.list().filter(({ for: what }) => {
      return 'pull' in what && own.some(({ number, repo }) => number === what.pull && repo === what.repo)
    })
    for (const wait of waited) waits.drop(wait.id)
    goingOn.ended(id, true)
    decider.ended(id)
    const held = this.#store.dropHeld(id)
    const [first] = cancelled
    const left = [
      ...(first && cancelled.length === 1 ? [`its follow-up “${shortly(first.title)}” is cancelled`] : []),
      ...(cancelled.length > 1 ? [`its ${cancelled.length} follow-ups are cancelled`] : []),
      ...notDone(steps.map(({ detail, title }) => detail ?? title)),
    ]
    const closed = steps.flatMap((step) => {
      const aside = open.get(step.id)
      return aside ? [{ id: step.id, aside }] : []
    })
    return { followUps: cancelled.map((one) => one.id), left, steps: closed, held, waits: waited }
  }

  /**
   * What waits for a main chat about its tasks, which hears nothing more, is told to who manages them now, if anybody. Of
   * those that the user ended too nobody has to hear.
   */
  #passesOn(chatId: string): void {
    if (!this.#store.isAtRest(chatId)) return
    const below = membersOf(this.#store, chatId).flatMap(({ chat }) => (this.#store.isAtRest(chat.id) ? [] : [chat.id]))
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
    if (texts.length === 0) return
    const left = [...kept.left, ...texts]
    this.#store.setEnough(chatId, { ...kept, left, took: [...tookOf(kept), ...texts], untold: true })
  }

  /** The tasks below a chat in which something goes on, for its line: not one that only ends its step, as they stopped it. */
  #working(chatId: string): string[] {
    return membersOf(this.#store, chatId).flatMap(({ chat, workspace }) =>
      isOpen(chat) && !this.#store.stopOf(chat.id) ? [workspace.name] : [],
    )
  }

  /** The same beside whatever it is for. */
  #writesDown(chatId: string): void {
    this.#tells(chatId).catch((error) =>
      console.error(`What stays as it is in ${chatId} could not be written down`, error),
    )
  }

  /** The line of the chat with what stays as it is, once for each end, also when two come to it. */
  async #tells(chatId: string): Promise<void> {
    const kept = this.#store.enoughOf(chatId)
    const chat = this.#store.findChat(chatId)
    if (!kept?.untold || !chat?.lastTurn) return
    const found = await this.#looks.run(async () => {
      const nothing = { left: [], serious: null, files: 0 }
      // The next engine writes it then.
      if (this.#closed) return nothing
      return leftAsItIs(this.#left, chat).catch((error) => {
        if (!this.#closed) console.error(`What stays as it is in ${chatId} could not be found out`, error)
        return nothing
      })
    })
    // Said once more, while nothing was done since, it is the line that stands there already.
    const isSaid = kept.said !== undefined && !(await this.#did(chat.lastTurn))
    // They may have taken it back meanwhile, or ended it anew.
    const now = this.#store.enoughOf(chatId)
    if (this.#closed || !now?.untold || now.at !== kept.at) return
    const [below, ...others] = this.#working(chatId)
    const goOn =
      others.length > 0 ? `its ${others.length + 1} tasks go on` : `its task “${shortly(below ?? '')}” goes on`
    const { untold, more, said, files, ...rest } = now
    // Who marked it as done is asked for nothing more, so what its review found stands there too.
    const serious = found.serious && now.pressed ? [seriousThere(found.serious)] : []
    // What it said before may be over by now, but for what the end itself took away.
    const all = new Set([...found.left, ...serious, ...tookOf(now), ...(below ? [goOn] : [])])
    const left = isSaid && said ? said : [...all]
    // The line first, so that there is always one in the window, which has its own until this one comes (`untold`).
    if (!isSaid) this.#says(chat.lastTurn, { on: true, left, ...pressedOf(now) }, now)
    this.#store.setEnough(chatId, { ...rest, left, ...(found.files > 0 ? { files: found.files } : {}) })
    if (more) this.#passesOn(chatId)
    if (!isSaid && found.serious && !now.pressed) this.wants(chatId, seriousLeft(found.serious))
  }

  /**
   * Who marks a task as done is through with it, so there is nothing to read in it any more, also not that line. When they
   * take it back, it is read or not as it was before (`unread`). But what answered them there since is theirs to read, as in
   * any chat, and only the line itself is nothing new.
   */
  #says(
    turn: Turn,
    note: EnoughNote,
    { at, unread, pressed }: Pick<EnoughKept, 'at' | 'unread' | 'pressed'>,
    isBack = !note.on,
    before?: EnoughKept,
  ): void {
    const { lastSeq, readSeq = 0 } = this.#store.getChat(turn.chatId)
    this.#store.append(turn, { type: 'notice', text: endedLine(note, before), enough: note })
    if (!pressed) return
    const isSince = turn.createdAt > at
    if (unread && isBack && !isSince) this.#store.unreadChat(turn.chatId)
    else if (!isSince || readSeq >= lastSeq) this.#store.readChat(turn.chatId, Number.MAX_SAFE_INTEGER)
  }

  // ---- What the user is asked ----

  /**
   * Work that the user stopped would have to go on. They are asked once for each time that they stop it, and it stays as
   * it is until they say so, so that nobody asks the same again and again. `followUp`: the one whose time has come. Gives
   * how it stands: asked now, or already and not answered or left so. `null`: they stopped nothing there.
   */
  wants(chatId: string, why: string, how: Pick<GoOn, 'followUp' | 'opens'> = {}): 'asked' | 'waits' | 'left' | null {
    let kept = this.#store.enoughKept(chatId)
    if (!holdsStill(kept)) return null
    // What they wrote there since came to nothing, and nobody could tell what they want: it is as they had stopped it, so
    // that they see the question.
    if (how.followUp && kept.is === 'asked') {
      kept = { ...kept, is: 'stands', from: undefined }
      this.#store.setEnough(chatId, kept)
    }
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

  /**
   * GitHub says something new of a pull request. That one fails whose task they stopped is a reason to ask them, but not
   * where they marked it as done: its mark shows that.
   */
  pullEnded({ state, number, since }: Pick<KnownPull, 'state' | 'number' | 'since'>, chatId: string): void {
    const kept = this.#store.stopOf(chatId)
    if (state === 'red' && kept && !kept.pressed && since > kept.at) this.wants(chatId, pullFailed(number))
  }

  #nameOf(chatId: string): string {
    return this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId).name
  }

  // ---- What lets it go on ----

  /**
   * All stands as it did before, and nothing begins by that: what could go on by now waits for them. Nor does an AI read
   * anything for it, also not what they had written to work that they had stopped, where the press cut that off.
   */
  #undo({ id, lastTurn }: Chat, kept: EnoughKept): void {
    const { how, no, followUps, steps = [], held = [], waits = [], untold, said } = kept
    // They had stopped or ended it before that, and so it is again, also of what they asked there since.
    const before = beforeOf(kept)
    const from = [...new Set([...(before?.from ?? []), ...(kept.from ?? [])])]
    const isAsked = before?.is === 'asked' || kept.is === 'asked'
    const earlier = before && { ...before, is: isAsked ? ('asked' as const) : before.is, ...withSome('from', from) }
    // An end after which they wrote nothing there says so itself: its line stands there once more with this, or comes now
    // that it is known what it left. That of another one comes once it is known what they asked.
    const isOwn = before !== undefined && !before.how && !isAsked && from.length === 0
    const isAgain = isOwn && !before.untold
    const unheard = isOwn ? [] : this.#unheard(id, kept.at)
    // One that the chat had not said yet is taken back without a word. But of one after which they wrote there, a line may
    // say that it holds, which an Undo before this one left (`asBefore`).
    const isSaid = !untold || said !== undefined || (kept.from ?? []).length > 0 || unheard.length > 0
    if (earlier) {
      // An agent that answers them right now goes on with that, and at its end it is read as in any chat.
      const answers = kept.is === 'asked' && lastTurn?.status === 'running'
      this.#store.setEnough(id, {
        ...(answers ? { ...earlier, more: undefined } : cutOff(earlier, lastTurn)),
        ...(isSaid && !earlier.how && !isAgain ? { untold: true, said: undefined } : {}),
      })
    } else if (how === 'stop') this.#lets(id, kept)
    else {
      // The turn that it ended says that they stopped it, or does so in a moment, which the next start would take for a Stop
      // (`stoppedBefore`).
      const isCut = lastTurn?.status === 'stopped' || lastTurn?.status === 'running'
      this.#store.setEnough(id, no || isCut ? { is: 'over', at: no ?? 0, left: [], followUps: [] } : null)
    }
    for (const one of followUps) {
      const known = this.#store.findFollowUp(one)
      if (known?.status !== 'cancelled') continue
      const isLate = known.dueAt <= this.#clock()
      const now = isLate ? { status: 'failed' as const, reason: PASSED_MEANWHILE } : { status: 'waiting' as const }
      this.#store.changeFollowUp(one, { reason: null, ...now })
    }
    this.#parts.letDo.openAgain(steps)
    this.#store.holdAgain(id, held)
    this.#parts.waits.back(waits)
    this.#parts.lateAsks.again(id)
    if (isSaid && lastTurn && (isAgain || !isOwn)) {
      const note: EnoughNote = isAgain
        ? { on: true, left: before.left, ...pressedOf(before) }
        : { on: false, left: unheard, ...(how ? { now: true } : {}), ...pressedOf(kept) }
      this.#says(lastTurn, note, kept, true, earlier)
    }
    // What the chat says of why it does not go on by itself stands below that.
    if (this.#store.enoughKept(id)?.is !== 'stands') this.#parts.goingOn.ended(id, false)
    // The line of an end that the press had come before is there now, or at the end of a turn that runs.
    if (lastTurn?.status !== 'running') this.#writesDown(id)
  }

  /**
   * What became of the tasks of a main chat while it was at rest, which its agent was not told. An Undo starts nothing, so
   * nobody tells it now either, and the user hears that.
   */
  #unheard(chatId: string, since: number): string[] {
    const missed = this.#store
      .listWakes({ chatId, status: ['dropped'] })
      .filter(({ reason, endedAt }) => reason === ENDED_THERE && (endedAt ?? 0) >= since)
    const names = new Map(
      missed.flatMap(({ about }) => {
        const chat = this.#store.findChat(about.chatId)
        // What went on since is told with what comes of that.
        if (!chat || chat.lastTurn?.id !== about.turnId || this.#store.isAtRest(chat.id)) return []
        return [[chat.id, this.#nameOf(chat.id)] as const]
      }),
    )
    return [...names.values()]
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

  /**
   * The user wrote there again, or had an agent write there: whether that opens the work shows when its agent is done with
   * it (`#weighs`). `from`: the turn with their words.
   */
  #opens({ id, chatId }: Turn, from: string | null = id): void {
    const kept = this.#store.stopOf(chatId)
    if (kept) this.#asked(chatId, kept, from)
  }

  /** How the task is now that somebody writes into a turn that runs, to see what its agent does for that (`#did`). */
  #begins({ id, chatId }: Turn): void {
    const { workspaces } = this.#parts
    const { workspaceId } = this.#store.getChat(chatId)
    this.#base.set(id, {
      at: this.#clock(),
      trees: workspaces.trees(workspaceId).catch(() => null),
      head: workspaces.head(workspaceId).catch(() => null),
    })
  }

  #asked(chatId: string, { more, from = [], ...kept }: EnoughKept, turnId: string | null): void {
    const isNew = turnId !== null && !from.includes(turnId)
    this.#store.setEnough(chatId, { ...kept, is: 'asked', from: isNew ? [...from, turnId] : from })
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
    // What they wrote there themselves may have opened it already, or stop it, which is read now.
    const last = this.#store.getChat(chatId).lastTurn
    if (last) {
      await this.read(last.id)
      await this.#weighs(last, false)
    }
    if (await this.#letsYet(turn, chatId)) return null
    const kept = this.#store.enoughKept(chatId)
    if (!holdsStill(kept)) return null
    const asked = kept.asks ? (kept.asks.settled ? 'left' : 'waits') : 'can'
    const no = (why?: string) => isStoppedThere(this.#nameOf(chatId), kept, { why: why ?? null, asked })
    const words = this.#written(turn, chatId).filter(({ at }) => at > kept.at)
    if (words.every(({ heard }) => heard)) return no(words.length > 0 ? ONLY_TYPED : undefined)
    const upTo = Math.max(...words.map(({ seq }) => seq))
    const check = await this.#asksFor(turn, chatId, kept, { words, text })
    if (check.says !== 'yes') return no(check.why)
    // Stopped anew while it was looked at, it stays stopped.
    const now = this.#store.enoughKept(chatId)
    if (holdsStill(now) && now.at !== kept.at) return no()
    this.#let.set(chatId, { turnId: turn.id, what: 'work', upTo })
    // They may have written more while it was read.
    return this.#newestAt(turn) > upTo ? this.mayGoOn(turn, chatId, text) : null
  }

  /**
   * Whether what they let this agent do there in this turn still stands: what they said in it since then is read first, also
   * by voice or on a phone. A yes to one step lets only that one go on, which Vecdo tells the task in its own words.
   */
  async #letsYet(turn: Turn, chatId: string): Promise<boolean> {
    const by = this.#let.get(chatId)
    if (by?.turnId !== turn.id || by.what === 'step') return false
    if (this.#newestAt(turn) <= by.upTo) return true
    this.#let.delete(chatId)
    // The one more thing stands in the words that stopped it, so these are read anew. Whether they want work there is next.
    if (by.what === 'more') await this.ofOther(turn, chatId)
    return this.isLet(turn, chatId)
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
    if (!holdsStill(this.#store.enoughKept(chatId))) return
    this.#let.set(chatId, { turnId: turn.id, what: 'step', upTo: this.#newestAt(turn) })
  }

  /**
   * Whether words of theirs let the work in a chat go on. What they said by voice or wrote on a phone the check hears apart,
   * and only as what may forbid it. `text`: what another agent would tell it for them.
   */
  #asksFor(
    turn: Turn,
    chatId: string,
    kept: EnoughKept,
    { words, text }: { words: Word[]; text: string | null },
  ): Promise<AskedCheck> {
    const chat = this.#store.getChat(chatId)
    const { accountId, model } = this.#store.goesOnAs(chat.lastTurn ?? turn)
    const others = turn.chatId === chatId ? [] : this.#elsewhere(turn, chat).others
    const typed = words.filter(({ heard }) => !heard)
    const told = {
      ...goesOnAsk(this.#nameOf(chatId), kept, { text, others }),
      ...{ words: typed.map(wordOf), answered: this.#answered(turn, typed.at(-1), chatId) },
      heard: words.flatMap(({ at, shown, heard }) => (heard ? [{ at, text: shown, onPhone: heard === 'phone' }] : [])),
    }
    return this.#parts.checker.asked(turn, told, { accountId, model })
  }

  // ---- What the engine sees ----

  /**
   * Right before a turn that finished is written down as ended, so that nobody is woken by its end before it is known
   * whether the user stopped the work in it. Never fails. Where the turn does not wait for that, because they stop it or
   * write more, it is read all the same, and who would begin there waits for it (`read`).
   */
  closes(turn: Turn): Promise<void> {
    const upTo = this.#newestAt(turn)
    this.#reads(turn, async () => {
      await this.#weighs(turn, true)
      const found = (await this.#isMissed(turn)) ? await this.#takes(turn, 'end', upTo) : null
      // The line of a press comes after the end of the turn (`#settles`), where an app has its own until then (`untold`).
      if (this.#store.enoughOf(turn.chatId)?.pressed) return
      // They wrote meanwhile that they want something first, which its agent begins only now: the line comes after that.
      if (!found?.more || this.#newestAt(turn) <= upTo) await this.#tells(turn.chatId)
    })
    return this.read(turn.id) ?? Promise.resolve()
  }

  /**
   * How a turn ends that finished where the user stopped the work for now: as paused, because it stays so, also where it
   * only answered them. `null`: as it did. So does one in which they pressed Stop or Pause when nothing was left to do or
   * to read: it is done, and Resume has nothing to begin again. Nobody else goes on there either, because the press stands.
   */
  endsAs(turn: Turn): 'pause' | null {
    const kept = this.#store.stopOf(turn.chatId)
    if (!kept?.how) return null
    const isBefore = kept.at < turn.createdAt
    if (!isBefore && !kept.words) return null
    this.#store.setEnough(turn.chatId, { ...kept, more: undefined, answered: isBefore ? turn.id : undefined })
    return 'pause'
  }

  /** The first words in a chat are what they want there, so they stop nothing, also where a limit cut them off. */
  #isFirst(chatId: string, { id, added }: Pick<Newest, 'id' | 'added'>): boolean {
    return !added && this.#store.lastTurns(chatId, 1, id).length === 0
  }

  /**
   * Whether the user said something in this turn that nobody has read as a stop, its agent only answered, and somebody
   * would go on there after it. Else it needs no reading, nor does what was found to ask for work there. In a main chat
   * that they stopped already they may mean its tasks now.
   */
  async #isMissed(turn: Turn): Promise<boolean> {
    const { id, chatId } = turn
    const newest = this.#newest(turn)
    if (!newest || this.#parts.bot.is(chatId) || this.#isFirst(chatId, newest)) return false
    if (this.#isDone(turn, chatId, newest) || this.#asksForWork(id, newest)) return false
    const goesOn = this.#store.stopOf(chatId) ? this.#hasOthers(chatId) : this.#isFollowed(chatId)
    return goesOn && (newest.added || !(await this.#did(turn)))
  }

  /** Whether it was found already that these words ask for work where they had stopped it, so that they stop nothing. */
  #asksForWork(turnId: string, { seq }: Pick<Newest, 'seq'>): boolean {
    return (this.#work.get(turnId) ?? -1) >= seq
  }

  /** Whether a main chat has tasks that the user did not stop. */
  #hasOthers(chatId: string): boolean {
    return membersOf(this.#store, chatId).some(({ chat }) => !this.#store.stopOf(chat.id))
  }

  /**
   * Whether somebody may go on in a chat by themselves once its turn is over: Vecdo Bot, the Decider, its main chat, its
   * own tasks, which wake it, or what is planned.
   */
  #isFollowed(chatId: string): boolean {
    const { bot, followUps } = this.#parts
    const { leadChatId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const { wakeLeads, decider } = this.#store.getSettings()
    const isWoken = wakeLeads === true && (leadChatId !== null || this.#hasOthers(chatId))
    return bot.leads(chatId) || isWoken || decider.mode === 'on' || followUps.waiting(chatId).length > 0
  }

  /** Every event that the engine has stored, before who is woken by it hears it. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (this.#closed) return
    // What is written into a turn that ends by their press is work as any other, and so its end is told.
    if (event.type === 'message.added') this.#quiet.delete(turnId)
    if (event.type === 'turn.started' || event.type === 'message.added') this.#wrote(chatId, turnId, event)
    if (event.type === 'decision.answered') this.#heardAnswer(turnId, event)
    if (event.type !== 'turn.waits' && !ENDS.has(event.type)) return
    const turn = this.#store.findTurn(turnId)
    if (!turn) return
    // Whoever is woken because a turn failed would begin there again. One at a limit says that it waits.
    const isLeft = event.type === 'turn.failed' && event.reason !== 'limit' && this.#isFollowed(chatId)
    this.#reads(turn, async () => {
      await (event.type === 'turn.waits' ? this.#waits(turn, true) : this.#settles(turn, isLeft))
      if (isLeft) await this.#waits(turn, false)
      this.#forgets(turnId)
    })
  }

  /**
   * A chat waits until a limit resets, or its turn failed, and no agent has read what the user wrote there last, like "hold
   * on". Where they say with it that the work is to stop, it does not go on then. So it is read now, at a limit with the
   * account of Vecdo Bot where that may be used, because its own cannot. Else its agent reads it before anything else once
   * it goes on, and so it does where they want one more thing first.
   */
  async #waits(turn: Turn, atLimit: boolean): Promise<void> {
    const { id, chatId } = turn
    const newest = this.#newest(turn)
    if (!newest || this.#waited.get(chatId) === newest.seq || this.#isFirst(chatId, newest)) return
    if (this.#parts.bot.is(chatId) || this.#asksForWork(id, newest)) return
    if (newest.isRead || isTakenIn(this.#store.eventsOf(id), newest)) return
    this.#waited.set(chatId, newest.seq)
    try {
      const read = await this.#read(turn, chatId, atLimit)
      // There may be a login that can read it when the chat says anew until when it waits.
      if (read?.check.failed) {
        this.#waited.delete(chatId)
        this.#fails(turn, read.newest)
      }
      if (read && !read.check.more && meant(read.check, read.said, false)) await this.#takes(turn, 'beside')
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
    const by = this.#let.get(chatId)
    this.#let.delete(chatId)
    if (kept.is === 'over') {
      // Its agent has heard why it goes on.
      if (kept.asks) this.#store.setEnough(chatId, kept.at > 0 ? { ...kept, asks: undefined } : null)
      return
    }
    const isOther = event.byTask === true && event.byVoice !== true
    const from = isSaid(event) ? turnId : isOther && by?.what === 'work' ? by.turnId : null
    // A turn that runs for their words already stays theirs.
    if (kept.is === 'asked') {
      if (from) this.#asked(chatId, kept, from)
      return
    }
    // Only one more thing, or one step of the list: it stays as it is, and the chat says anew what is left.
    if (event.letDo || (isOther && (by?.what === 'more' || by?.what === 'step'))) {
      this.#store.setEnough(chatId, { ...kept, from: undefined, more: true, untold: kept.how ? undefined : true })
      return
    }
    if (event.type === 'turn.started') {
      // It goes on with that thing, like after a limit, a restart or a pause.
      const isSame = event.byVecdo || event.resumed || event.movedFrom !== undefined
      if (kept.more && isSame) return
      if (event.followUp || (isOwners(event) && this.#isGoOn(event))) this.#lets(chatId, kept)
      else this.#asked(chatId, kept, from)
      return
    }
    const turn = this.#store.findTurn(turnId)
    // What the user says into a turn that ends is read first (`hears`).
    if (!turn || isSaid(event)) return
    this.#begins(turn)
    this.#opens(turn, from)
  }

  /** A turn is over, or the engine began anew after one. `isLeft`: it failed, and somebody may begin there after it. */
  async #settles(turn: Turn, isLeft = false): Promise<void> {
    const isOver = isTurnOver(turn)
    try {
      await this.#weighs(turn, isOver, isLeft)
      if (isOver || !this.#store.enoughOf(turn.chatId)?.more) await this.#tells(turn.chatId)
    } catch (error) {
      console.error(`How the work in ${turn.chatId} stopped could not be written down`, error)
    }
  }

  /**
   * The user wrote in a chat after they had stopped the work, and its agent `isOver` with that, or did something already.
   * Where their words ask for work there, or nobody can tell and it did something, the work goes on as in any chat, and of
   * the stop only their no to what they had wanted before is left. Else it is still stopped, and where its agent did more
   * than answer, the line of the chat says anew what is left. `isLeft`: it failed before that, and who may go on there by
   * themselves does so only where these words let them.
   */
  async #weighs(turn: Turn, isOver: boolean, isLeft = false): Promise<void> {
    const kept = this.#store.enoughKept(turn.chatId)
    if (kept?.is !== 'asked') return
    const did = await this.#did(turn)
    if (!did && !isOver && !isLeft) return
    const wants = await this.#wantsWork(turn, kept)
    const now = this.#store.enoughKept(turn.chatId)
    if (this.#closed || now?.is !== 'asked' || now.at !== kept.at) return
    if (wants ?? did) this.#lets(turn.chatId, now)
    else if (isOver) {
      const untold = did && !now.how ? { untold: true as const } : {}
      this.#store.setEnough(turn.chatId, { ...now, ...untold, is: 'stands', from: undefined })
    }
  }

  /**
   * Whether what the user wrote since they stopped the work asks for work there, and not only for an answer. `null`: nobody
   * can tell, and so it is of what only a program heard.
   */
  async #wantsWork(turn: Turn, kept: EnoughKept): Promise<boolean | null> {
    for (let words = this.#wroteAgain(turn, kept); ; ) {
      const newest = words.at(-1)
      const typed = words.findLast(({ heard }) => !heard)
      if (!newest || !typed) return null
      const { says } = await this.#asksFor(typed.turn, turn.chatId, kept, { words, text: null })
      words = this.#wroteAgain(turn, this.#store.enoughKept(turn.chatId) ?? kept)
      // They may have written more while it was read.
      if (!this.#closed && words.length > 0 && words.at(-1)?.id !== newest.id) continue
      if (says === 'yes' && typed.turn.id === turn.id) this.#work.set(turn.id, typed.seq)
      return says === 'unsure' ? null : says === 'yes'
    }
  }

  /** What the user said since they stopped the work in a chat, for which its agent hears something again. */
  #wroteAgain(turn: Turn, { at: since, from = [] }: EnoughKept): (Word & { turn: Turn })[] {
    const turns = [...new Set([...from, turn.id])].flatMap((id) => this.#store.findTurn(id) ?? [])
    const words = turns.flatMap((one) => this.#written(one, turn.chatId).map((word) => ({ ...word, turn: one })))
    // What was cut off stands in its own turn, and in the one that read it after that.
    return [...new Map(words.map((word) => [word.id, word])).values()]
      .filter(({ at }) => at >= since)
      .toSorted((one, other) => one.at - other.at)
  }

  /**
   * They stop the work once more where they had stopped it and wrote again since. What was done there after that, whatever
   * they had asked for, is not as they had stopped it, so this is a stop of its own.
   */
  async #outdates(turn: Turn): Promise<void> {
    const kept = this.#store.enoughKept(turn.chatId)
    if (kept?.is !== 'asked' || !(await this.#did(turn))) return
    const now = this.#store.enoughKept(turn.chatId)
    if (!this.#closed && now?.is === 'asked' && now.at === kept.at) this.#lets(turn.chatId, now)
  }

  /** Whether a turn did something since the user wrote, by what the engine sees. */
  #did(turn: Turn): Promise<boolean> {
    return didSomething(this.#parts, turn, this.#base.get(turn.id))
  }

  /** Nothing is asked about a turn any more that has ended. */
  #forgets(turnId: string): void {
    this.#base.delete(turnId)
    this.#work.delete(turnId)
    this.#quiet.delete(turnId)
    for (const map of [this.#known, this.#done, this.#failed])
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

/** Whether the user let the work of a chat rest, ended it or let it go on: what they wrote before that is dealt with. */
const isSettled = (event: ChatEvent['event']): boolean =>
  (event.type === 'notice' && event.enough !== undefined) || (event.type === 'turn.paused' && event.by === 'user')

/** Whether an agent has read what the user said, as the events of a turn say: that turn, or the one that gets it after it. */
function isTakenIn(events: readonly ChatEvent[], { id, seq, added, answers }: Newest): boolean {
  const isAdded = added && !answers && events.some(({ event }) => event.type === 'message.added' && event.id === id)
  if (isAdded) return unreadIn(events.map(({ event }) => event)).every((one) => one.id !== id)
  return events.some((one) => one.seq > seq && isOfAgent(one.event))
}

/** A message as the check reads it. */
const wordOf = ({ id, at, shown, own }: Word) => ({ id, at, text: shown, own })

/** Whether the user begins this turn themselves, or presses that exactly it begins. */
const isTheirPress = (by: TurnBy | 'wake', byHand: boolean): boolean =>
  typeof by === 'object' ? byHand : by === 'user' || by === 'voice' || by === 'correction' || by === 'letDo'

/**
 * How they stopped the work, as the check read it. `saysSo`: an agent that works for them read it so too, which counts where
 * the check could not be made. What a program heard, which may have heard it wrong, or what stands on a phone ends nothing
 * for good.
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

/** What a stop took away, of which the first is said in the chat and the others come back with an Undo. */
type Dropped = Pick<EnoughKept, 'followUps' | 'left'> & Required<Pick<EnoughKept, 'steps' | 'held' | 'waits'>>

/** How they had stopped or ended it before that end. Of a stop for now an older engine kept no more than which one it was. */
const beforeOf = ({ before, was, at, no }: EnoughKept): EnoughKept | undefined =>
  before ?? (was && { is: 'stands', how: was, at, left: [], followUps: [], no })

/** What an end took away itself or left unanswered. One that an older engine kept has only all that was left then. */
const tookOf = ({ took, left }: Pick<EnoughKept, 'took' | 'left'>): string[] => took ?? left

/** Whether a turn is over. One that failed, paused or broke off may go on: nobody knows yet what it would have done. */
const isTurnOver = ({ status }: Pick<Turn, 'status'>): boolean => status === 'finished' || status === 'stopped'

/**
 * How they had stopped or ended it, once a press has come over what its agent did there for them: what they had written
 * there since (`from`), or one more thing that they had wanted first. That is cut off, so it stands again. But what waits,
 * like for a limit, goes on with it after that.
 */
const cutOff = (kept: EnoughKept, turn: Turn | null): EnoughKept =>
  turn && turn.status !== 'running' && !isTurnOver(turn) ? kept : { ...kept, is: 'stands', more: undefined }

/** Only what there is stands in what is kept. */
const withSome = <K extends string, T>(name: K, some: T[]): Partial<Record<K, T[]>> =>
  some.length > 0 ? ({ [name]: some } as Record<K, T[]>) : {}

const pressedOf = ({ pressed }: EnoughKept): Pick<EnoughNote, 'pressed'> => (pressed ? { pressed: true } : {})

/** What was to be done and is not, in a few words. */
const notDone = (texts: readonly string[]): string[] =>
  texts.length > 2
    ? [`${texts.length} steps that waited for you were not done`]
    : texts.map((text) => `“${shortly(text)}” was not done`)
