import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  type Aside,
  answerSubject,
  type ChatEvent,
  type Decision,
  type DecisionCategory,
  PERMISSION,
  RequestError,
} from '@vecdo/protocol'
import type { GateOfBot } from './authority.ts'
import { letDoWords, unreadIn } from './instructions.ts'
import type { Pauses } from './pauses.ts'
import { withoutSaid } from './reader-says.ts'
import type { Runner } from './runner.ts'
import type { Teaches } from './schema.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'

// How the user decides what was set aside for them while they were not asked (aside.ts), as the owner chose on
// 2026-12-24. "Do it" lets its task do exactly that step, once, for as long as that takes. The engine runs nothing
// itself: it tells the task, whose agent looks first how things stand and does the step then, and only this step goes on
// without a new question: the same line in the same folder, of which the engine finds the same as before. What lets it
// pass is the signature of their app under this one answer, which goes when it was used. "Drop" is their no to the step.
//
// Nobody else decides here. Vecdo Bot, the Decider, Talk and agents answer only what waits (`Decisions.answer`), and
// this waits no more, and a terminal may only drop.
//
// It ends in one of three ways, so that the same step never comes back again and again, as the owner asked on 2026-12-26:
// it was done, they dropped it, or it is closed. Its task closes a step that is not needed any more itself, with why
// (`notNeeded`), and one that it was told of and ended its answer without is closed too, as they asked on 2026-12-27: the
// task looked and did not do it, so to list it again asks for the same press without an end. Their yes goes with it, so
// what the task still needs is a new step, judged as any. Neither a time nor a number ends what they let it do: a yes
// counts until its task ends its answer. Back on the list comes only what its task did not decide: they stopped it, undid
// it or moved it, or it never heard of their yes.

const MISSED = 'Its task ended its answer without doing this, although you let it. Its chat says why.'
const NOT_HEARD = 'Its task ended its answer before it heard that you let it do this.'
const NO_FOLDER = 'The folder in which it would run is gone.'
/**
 * What the user is asked about when its task comes to it, because each time is a decision of its own: how much, which
 * account, and what is shown.
 */
const ASKS: ReadonlySet<DecisionCategory> = new Set(['spend', 'secret', 'signIn'])

/** What a task wants now, with all that the engine found about it. */
export type Step = Pick<Decision, 'chatId' | 'category' | 'title' | 'detail'> &
  Partial<Pick<Decision, 'also' | 'consequence' | 'backup'>> & { teaches: Teaches | null }

/** Whether the user is asked about something when its task comes to it, instead of letting it pass. */
export const asksThen = ({ category, also }: Pick<Decision, 'category' | 'also'>, teaches: Teaches | null): boolean =>
  // What teaches nothing has no reading of the engine to compare with, like files that go to the Trash, and of what is
  // cut nobody read all.
  !teaches?.parts.length ||
  teaches.cut === true ||
  [category, ...also.map((one) => one.category)].some((one) => ASKS.has(one))

/** Whether a yes is over that an older version let count for a day. A newer one has no such time. */
const isOver = (aside: Aside | null | undefined, now: number): boolean =>
  aside?.until !== undefined && aside.until <= now

const same = (one: unknown, other: unknown) => JSON.stringify(one ?? null) === JSON.stringify(other ?? null)

/** Whether this is what the user is asked about now because they let its task come to it: `first`, on their list. */
function comesTo(first: Decision, { category, title, also = [], teaches }: Step): boolean {
  if (first.category !== category) return false
  // The same tool, whose arguments may be shorter this time, so that the question has all of them.
  if (category === 'tool') return first.title === title
  // The amount of money or the number of files may be another one, and what is asked is all that this decides.
  return asksThen({ category, also }, teaches) && (category !== 'signIn' || first.title === title)
}

export class LetDo {
  readonly #store: Store
  readonly #runner: Pick<Runner, 'start'>
  readonly #pauses: Pick<Pauses, 'resume'>
  readonly #bot: Pick<GateOfBot, 'noteAction'>
  readonly #dropped: (decision: Decision) => void
  readonly #now: () => number

  constructor(parts: {
    store: Store
    runner: Pick<Runner, 'start'>
    pauses: Pick<Pauses, 'resume'>
    bot: Pick<GateOfBot, 'noteAction'>
    /** They do not want what was set aside, which ends what Vecdo Bot learned of it (learned.ts). */
    dropped: (decision: Decision) => void
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#runner = parts.runner
    this.#pauses = parts.pauses
    this.#bot = parts.bot
    this.#dropped = parts.dropped
    this.#now = parts.now ?? Date.now
  }

  /** Whether this stands on the list of the user, so that `decide` takes their answer to it. */
  isOpen(id: string): boolean {
    return this.#store.getDecision(id).aside?.state === 'open'
  }

  /**
   * "Do it" and "Drop". The signature is kept already when this runs (`Devices.keeping`), and is gone again when it
   * throws. `fromTerminal`: from `vecdo` in a terminal, while an app of the user is known.
   */
  async decide(id: string, answer: string, fromTerminal: boolean): Promise<Decision> {
    const decision = this.#store.getDecision(id)
    if (decision.aside?.state !== 'open') throw new RequestError('invalid', 'This was decided already')
    if (answer === PERMISSION.no) {
      const dropped = this.#store.changeAside(id, { state: 'dropped', at: this.#now() })
      this.#dropped(dropped)
      this.#note('dropped', (name) => `You dropped, from ${name}`, decision)
      return dropped
    }
    if (answer !== PERMISSION.once)
      throw new RequestError('invalid', `Answer "${PERMISSION.once}" or "${PERMISSION.no}": its task waits no more`)
    if (fromTerminal || !this.#isLet(id))
      throw new RequestError(
        'unauthorized',
        'Only an app of yours lets a task do this. Open the list of what is set aside for you there.',
      )
    const { letAt, until } = decision.aside
    // One that an older version let within a day has no such end any more.
    this.#store.changeAside(id, { state: 'allowed', letAt: this.#now(), until: undefined })
    try {
      await this.#tell(this.#store.getDecision(id))
    } catch (error) {
      this.#store.changeAside(id, { state: 'open', letAt, until })
      throw error
    }
    this.#note('letDo', (name) => `You let ${name} do this, once`, decision)
    return this.#store.getDecision(id)
  }

  /** Tells the task, in the turn that runs or in a new one with the login that worked on it last. */
  async #tell(decision: Decision): Promise<void> {
    const { id, chatId, category, title, detail } = decision
    const { lastTurn } = this.#store.getChat(chatId)
    if (!lastTurn) throw new RequestError('invalid', 'Its task has not begun')
    if (lastTurn.status === 'paused') {
      // It was paused because it may spend nothing more: it asks how much when it goes on.
      if (category !== 'spend')
        throw new RequestError('invalid', 'Its task is paused. Let it go on first, in its chat.')
      const request = { id: randomUUID(), chatIds: [chatId], keys: true, offline: true }
      const { resumed, failed } = await this.#pauses.resume(request)
      if (!resumed.includes(chatId))
        throw new RequestError('invalid', failed[0]?.why ?? 'Its task is paused, and could not go on')
      return
    }
    const asks = asksThen(decision, this.#store.teachesOf(id))
    const { accountId, model, effort } = this.#store.goesOnAs(lastTurn)
    const text = letDoWords(decision, asks)
    const letDo = { decisionId: id, what: inLine(detail ?? title, 400), asks }
    this.#runner.start(
      { id: randomUUID(), chatId, accountId, model, effort, text },
      'letDo',
      '',
      [],
      null,
      false,
      letDo,
    )
  }

  /** Whether the user let a task do this, with the signature of an app for exactly that. */
  #isLet(id: string): boolean {
    return this.#store.isGranted(answerSubject(id, PERMISSION.once))
  }

  /** Whether the user let a task do exactly this line in this folder, so that nothing but `take` decides it now. */
  hasLet(chatId: string, line: string, folder: string | null): boolean {
    const detail = this.#store.hides(chatId, line)
    return this.#store
      .listLetDo(chatId)
      .some(
        ({ id, aside, detail: first }) =>
          first === detail &&
          (this.#store.teachesOf(id)?.folder ?? null) === folder &&
          !isOver(aside, this.#now()) &&
          this.#isLet(id),
      )
  }

  /**
   * A task comes to a step now. What the user let it do goes with this one: `used` when it passes without a question,
   * and `allowed` when they are asked now. `null`: it is no such step, so it is decided as always.
   */
  take(step: Step): Aside | null {
    const { chatId, category, title, detail, also = [], teaches } = step
    const now = this.#now()
    for (const first of this.#store.listLetDo(chatId)) {
      const { id, status, aside } = first
      if (!aside || isOver(aside, now)) continue
      const known = this.#store.teachesOf(id)
      const asks = asksThen(first, known)
      // Asked already, and a pause or a restart took the question away before anybody answered: they are asked once more,
      // which allows nothing. Everything else is let by their signature.
      if (aside.of ? !asks || status !== 'dropped' : !this.#isLet(id)) continue
      const row = { at: now, times: 1, of: id, ...(aside.folder ? { folder: aside.folder } : {}) }
      if (asks) {
        if (!comesTo(first, step)) continue
        this.#store.changeAside(id, { state: 'used', at: now })
        return { state: 'allowed', ...row }
      }
      const isIt =
        first.category === category && first.title === title && first.detail === detail && same(first.also, also)
      if (!isIt || (known?.folder ?? null) !== (teaches?.folder ?? null)) continue
      if (!this.#isAsBefore(first, known, step)) {
        // The new one takes its place there: what they read is not what would happen now.
        this.isOther(id)
        continue
      }
      this.#store.changeAside(id, { state: 'used', at: now })
      this.#note('done', (name) => `Runs now, as you let it, in ${name}`, first)
      return { state: 'used', ...row }
    }
    return null
  }

  /**
   * What the user let a task do is not the same any more, so it stands on their list again. Also of one that was to run,
   * and of which this was seen only right before that: the log has both, and nothing of it ran.
   */
  isOther(id: string): void {
    const back = this.#store.changeAside(id, { state: 'open' })
    // What its task came to is the same step as the one on their list, which the log tells once.
    if (back.aside?.state === 'same') return
    // With full permission there is no list.
    const then = back.aside?.state === 'left' ? 'left out again' : 'on your list again'
    this.#note('notDone', (name) => `Not the same any more, and ${then}, from ${name}`, back)
  }

  /** Whether the engine finds of the step what it found when the user read it, and Vecdo keeps no less of what goes. */
  #isAsBefore(first: Decision, known: Teaches | null, { consequence, backup, teaches }: Step): boolean {
    const keepsLess = first.backup?.kept === true && backup?.kept !== true
    const finds = (of: Teaches | null) => [of?.parts, of?.exact]
    // What an AI made of the line it may say in other words this time: what counts is what the engine found.
    const isSaid = withoutSaid(first.consequence) === withoutSaid(consequence)
    return isSaid && same(finds(known), finds(teaches)) && !keepsLess
  }

  /**
   * The agent of a task says that a step of its own is not needed any more, or is done already in another way that was
   * allowed: it is closed, with why, and is asked no more. `step`: the command as it stands in what the agent was told, or
   * the only one there is. Gives what was closed, or what it could have meant. It takes away what the user let it do and
   * allows nothing.
   */
  notNeeded(chatId: string, step: string | null, why: string): { closed: Decision } | { open: Decision[] } {
    const open = this.#store.listOpenSteps(chatId)
    const plainly = (text: string) => this.#store.hides(chatId, text).replaceAll(/\s+/g, ' ').trim()
    const named = step === null ? open : open.filter(({ detail, title }) => plainly(detail ?? title) === plainly(step))
    const [one, another] = named
    if (!one || another) return { open }
    return { closed: this.#close(one, `Its task says that it is not needed any more: ${inLine(why, 300)}`) }
  }

  /** The user ended the work in a task (enough.ts): none of its steps waits for them any more. Gives what was closed. */
  closeAll(chatId: string, why: string): Decision[] {
    return this.#store.listOpenSteps(chatId).map((decision) => this.#close(decision, why))
  }

  /**
   * They took that back, so what it closed waits for them again as it did (`before`: how it stood). A yes of theirs to one
   * does not come back: the end was a no to all that they had allowed before it. One that changed since stays as it is, and
   * one that was only left out, which never waited for them, does not do so now either, whatever they set since.
   */
  openAgain(closed: readonly { id: string; aside: Aside }[]): void {
    for (const { id, aside: before } of closed) {
      const decision = this.#store.findDecision(id)
      if (decision?.aside?.state !== 'closed') continue
      const state = before.state === 'left' ? 'left' : 'open'
      const now = this.#store.changeAside(id, { ...before, state, why: before.why, until: undefined })
      const is = now.aside?.state === 'left' ? 'Left out again' : 'On your list again'
      this.#note('openAgain', (name) => `${is}, as you took back the end of the work, from ${name}`, decision)
    }
  }

  /** Whether a task has such a step, so that its agent gets the tool for that. */
  hasOpen(chatId: string): boolean {
    return this.#store.listOpenSteps(chatId).length > 0
  }

  #close(decision: Decision, why: string): Decision {
    const closed = this.#store.changeAside(decision.id, { state: 'closed', at: this.#now(), why })
    this.#note('closed', (name) => `Closed, from ${name}. ${why} It was`, decision)
    return closed
  }

  /** Every event that the engine has stored: a task that ended its answer without the step does not do it any more. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (event.type === 'turn.finished') this.#ended(chatId, turnId)
    if (event.type === 'turn.stopped' && event.by === 'user')
      this.#again('Its task was stopped before it did this, although you let it.', chatId)
    // Where, and on whose files, the same line would do something else.
    if (event.type === 'task.moved' && event.did === 'moved')
      this.#again('Its task moved to another project before it did this.', chatId)
    if (event.type === 'turn.undone') this.#again('You undid what its task changed before it did this.', chatId)
  }

  /** What has no folder any more is closed, and what an older version let for a day stands on the list again after it. */
  tick(): void {
    const now = this.#now()
    for (const decision of this.#store.listOpenSteps()) if (this.#isGone(decision)) this.#close(decision, NO_FOLDER)
    this.#again('A day went by without its task doing this, although you let it.', undefined, ({ aside }) =>
      isOver(aside, now),
    )
  }

  /** Whether the folder in which a step would run is gone, while that of its task is there. */
  #isGone({ chatId, aside }: Decision): boolean {
    if (!aside?.folder) return false
    const { path } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    return existsSync(path) && !existsSync(resolve(path, aside.folder))
  }

  /** What the user let a task do and what nobody is asked about now: not while a question of it waits. */
  #letNow(chatId?: string): Decision[] {
    // They are asked about it now, or when its task goes on after a pause.
    return this.#store.listLetDo(chatId).filter(({ status }) => status !== 'waiting' && status !== 'held')
  }

  /** A task ended its answer: what it was let do and did not is closed, but what it was not told of yet. */
  #ended(chatId: string, turnId: string): void {
    const those = this.#letNow(chatId)
    if (those.length === 0) return
    const unread = unreadIn(this.#store.readTurn(turnId)).flatMap(({ letDo }) => (letDo ? [letDo.decisionId] : []))
    this.#again(NOT_HEARD, chatId, ({ id }) => unread.includes(id))
    for (const decision of those) if (!unread.includes(decision.id)) this.#close(decision, MISSED)
  }

  #again(why: string, chatId?: string, when: (decision: Decision) => boolean = () => true): void {
    for (const decision of this.#letNow(chatId)) {
      if (!when(decision)) continue
      this.#store.changeAside(decision.id, { state: 'open', why })
      this.#note('notDone', (name) => `Not done, and on your list again, from ${name}`, decision)
    }
  }

  /**
   * A line in what Vecdo Bot and the user did, with the name of the task in quotes. Not of a task that is the user's own
   * from the start, of which the bot has nothing to say: its chat tells what became of it.
   */
  #note(kind: string, words: (name: string) => string, { id, chatId, title, detail, bot }: Decision): void {
    if (!bot && !this.#store.ledByBot(chatId)) return
    const { name } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    this.#bot.noteAction(kind, `${words(`"${inLine(name, 80)}"`)}: ${inLine(detail ?? title, 200)}`, chatId, id)
  }
}
