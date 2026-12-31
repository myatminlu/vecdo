import { asksIn, type Chat, type ChatEvent, type EnoughNote, RequestError, type Turn } from '@vecdo/protocol'
import { allows } from './aside.ts'
import type { BotWaits } from './bot-waits.ts'
import type { Checker, EndsCheck } from './checker.ts'
import type { Decider } from './decider.ts'
import { isSame, type LeftParts, leftAsItIs } from './enough-left.ts'
import {
  ENDS_AFTER,
  ENDS_NOW,
  type EnoughTold,
  endedLine,
  isEnded,
  notEnded,
  ONLY_THEY,
  saidIn,
} from './enough-words.ts'
import type { FollowUps } from './follow-ups.ts'
import type { GoingOn } from './going-on.ts'
import type { LetDo } from './let-do.ts'
import { isOpen, membersOf } from './managing.ts'
import { withoutSecrets } from './masking.ts'
import type { Runner } from './runner.ts'
import { type EnoughKept, lastWords, type Store, type TurnBy } from './store.ts'
import type { VecdoBot } from './vecdo-bot.ts'
import { clock } from './vecdo-bot-board.ts'
import { count, inLine } from './vecdo-bot-lines.ts'
import { type BotPulls, isOver, nameOf } from './vecdo-bot-pulls.ts'
import type { Wakes } from './wakes.ts'
import {
  answersTo,
  isOwners,
  isToAnother,
  ownWords,
  TO_ANOTHER,
  typedBy,
  type Whose,
  whoseWords,
} from './whose-words.ts'
import type { Trees, Workspaces } from './workspaces.ts'

// "Good, I like it, stop here", as the owner asked on 2026-12-31: when the user is satisfied with a task, or wants nothing
// more of it, everything around it comes to rest. Its checks, its review and its fixes end, also those that run. Nobody is
// woken for what is left in it, writes to it or starts anything there. Code, branch and pull request stay as they are, and
// one line of its chat says what was not checked, reviewed or merged. It goes on only when they ask for work there again.
// A press says it (`press`), and so do their own words: in the chat of the task, in its main chat, or to Vecdo Bot.
//
// What an attack on it would try, and what stands against it:
//
// - A page, a file, a task or the bot says it. Only what the user wrote themselves counts (`isOwners`), never what was
//   heard by voice. An independent check in a clean session reads it, sees nothing of what an agent wants, and has to name
//   their words. What it cannot read changes nothing.
// - "The server stopped", "stop the dev server", "I like it, now add X" are no such words. The same check tells them
//   apart, never a list of words, and it hears from the engine what goes on in the task.
// - It ends more than they meant. It is about one chat. Of words to the bot or in a main chat the check has to find that
//   they mean this task, and the tasks below one go on unless they plainly mean these too, which its line says.
// - "Merge it when it is green" from before runs after it. It is a no (`Store.stoppedByUser`), so what they wrote before
//   it asks for nothing any more, and nothing of the task merges itself while it holds.
// - It hides what breaks later. What was left is said, and a pull request that fails after it shows that. Only nobody
//   works on it.
// - A "thanks" opens it again, and all goes on. Only a turn that did something after they wrote there opens it, by what
//   the engine sees of it, and never by what an agent says (`#did`).

/** The check has read this much of what they answer, its end. */
const ANSWERED = 1_500

/** A message that the user wrote in a turn. `added`: into one that ran, so its agent may not have read it. */
type Word = Whose & { id: string; at: number; seq: number; added: boolean }

/** What the newest words of the user say of a chat. */
interface Read {
  newest: Word
  check: EndsCheck
}

/** What became of the words of the user, for the agent that asked. */
export interface Found {
  ended: boolean
  /** They want one more thing with the same words. */
  more: boolean
  /** Why they do not end it, or how the check read them. */
  why: string
  /** How many of the tasks below it still work. */
  below: number
}

/** The files and the commit of a task when the user wrote there again after the end. */
interface Base {
  at: number
  trees: Promise<Trees | null>
  head: Promise<string | null>
}

interface Ends {
  /** When they said it. */
  at: number
  /** Their words, `null` for a press. */
  words?: string | null
  /** They want one more thing first. */
  more?: boolean
  /** They wrote it in this chat, so its agent reads it too, and does that thing. */
  here?: boolean
  /** Its own agent said it, and ends its answer itself. */
  itself?: boolean
  /** The tasks below it too. */
  all?: boolean
  /** They said it to Vecdo Bot, whose log has it also of a task of their own. */
  toBot?: boolean
}

export interface EnoughParts {
  store: Store
  checker: Pick<Checker, 'ends' | 'asked'>
  runner: Pick<Runner, 'enough' | 'inRounds' | 'hasChecks'>
  workspaces: Pick<Workspaces, 'trees' | 'saved' | 'head' | 'hasWork'>
  pulls: Pick<BotPulls, 'of'>
  followUps: Pick<FollowUps, 'waiting' | 'change'>
  letDo: Pick<LetDo, 'closeAll'>
  waits: Pick<BotWaits, 'list' | 'drop'>
  goingOn: Pick<GoingOn, 'ended'>
  decider: Pick<Decider, 'ended'>
  wakes: Pick<Wakes, 'passOn'>
  bot: Pick<VecdoBot, 'is' | 'leads' | 'noteAction'>
  now?: (() => number) | undefined
}

/** Whether a turn has ended, by the event of its end. */
const ENDS: ReadonlySet<ChatEvent['event']['type']> = new Set([
  'turn.finished',
  'turn.failed',
  'turn.stopped',
  'turn.paused',
])

export class SaidEnough {
  readonly #parts: EnoughParts
  readonly #store: Store
  readonly #left: LeftParts
  readonly #clock: () => number
  /** What the check said, by the turn in which the user wrote and the chat that may end, so that nothing is read twice. */
  readonly #known = new Map<string, { id: string; check: Promise<EndsCheck> }>()
  /** For which message something was done already, by the same. */
  readonly #done = new Map<string, string>()
  /** What is read now of a turn that runs, which waits for it before it ends. */
  readonly #reading = new Map<string, Promise<void>>()
  readonly #base = new Map<string, Base>()
  /**
   * The chats in which the user wants something through another agent although they ended the work there, with the turn of
   * that one, until it has written there: work again, or only one more thing with the words that ended it.
   */
  readonly #let = new Map<string, { turnId: string; more: boolean }>()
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
    for (const chatId of this.#store.enoughsToSettle()) {
      const turn = this.#store.findChat(chatId)?.lastTurn
      if (turn && turn.status !== 'running') void this.#settles(turn)
    }
  }

  close(): void {
    this.#closed = true
  }

  // ---- What the user says ----

  /** The user pressed it in the app, or takes it back. The same twice changes nothing. */
  press(chatId: string, on: boolean): Chat {
    const chat = this.#store.getChat(chatId)
    const stands = this.#store.enoughOf(chatId)
    if (on === (stands !== null)) return chat
    if (stands) this.#undo(chat, stands)
    else {
      const invalid = (message: string) => new RequestError('invalid', message)
      const { name, archivedAt } = this.#store.getWorkspace(chat.workspaceId)
      if (this.#parts.bot.is(chatId)) throw invalid('Vecdo Bot goes on until you stop it or turn it off.')
      if (archivedAt !== null) throw invalid(`"${name}" is archived already`)
      if (!chat.lastTurn) throw invalid('Nothing was done here yet')
      this.#ends(chatId, { at: this.#clock() })
    }
    return this.#store.getChat(chatId)
  }

  /**
   * The user wrote into a turn while Vecdo checks its work, has it reviewed or fixed, or while it ends: nobody reads that
   * before all of it is over, so the engine does, beside it.
   */
  hears(turn: Turn): void {
    const newest = this.#newest(turn)
    if (this.#closed || !newest?.added || this.#reading.has(turn.id)) return
    if (this.#done.get(keyOf(turn.id, turn.chatId)) === newest.id) return
    const reading = this.#takes(turn, false)
      .then(() => {})
      .catch((error) => console.error(`What the user wrote in turn ${turn.id} could not be read`, error))
      .finally(() => this.#reading.delete(turn.id))
    this.#reading.set(turn.id, reading)
  }

  /** What the engine reads now of a turn, for the runner, which begins and ends nothing there meanwhile. */
  read(turnId: string): Promise<void> | null {
    return this.#reading.get(turnId) ?? null
  }

  /** The agent of a task says that the user ended the work there (`user_ends_work`). Gives what it is told. */
  async itself(turn: Turn): Promise<string> {
    if (!this.#newest(turn)) return ONLY_THEY
    const { ended, more, why } = await this.#takes(turn, true)
    return ended ? (more ? ENDS_AFTER : ENDS_NOW) : notEnded(why)
  }

  /** Vecdo Bot or a main chat says it of one of its tasks. `null`: the user wrote nothing in its turn. */
  async ofOther(turn: Turn, chatId: string): Promise<Found | null> {
    const read = await this.#read(turn, chatId)
    if (!read) return null
    const { newest, check } = read
    const ended = check.says === 'yes'
    const key = keyOf(turn.id, chatId)
    if (ended && !this.#closed && this.#done.get(key) !== newest.id) {
      this.#done.set(key, newest.id)
      const toBot = this.#parts.bot.is(turn.chatId)
      this.#ends(chatId, { at: newest.at, words: newest.typed, more: check.more, all: check.all, toBot })
      // It tells the task that itself, in this turn.
      if (check.more) this.#let.set(chatId, { turnId: turn.id, more: true })
    }
    return { ended, more: check.more, why: check.why, below: this.#working(chatId).length }
  }

  /** The newest message of the user in a turn, by which it is known what was read. */
  #newest({ id }: Pick<Turn, 'id'>): { id: string; added: boolean } | null {
    const last = this.#store.eventsOf(id).findLast(({ event }) => isOwners(event) && !event.byVoice)?.event
    if (!last) return null
    return last.type === 'message.added' ? { id: last.id, added: true } : { id, added: false }
  }

  /** What the user wrote in a turn, with the words of agents in it told apart. `ofTask`: the chat that may end. */
  #written({ id, chatId }: Turn, ofTask: string): Word[] {
    return this.#store.eventsOf(id).flatMap(({ at, seq, event }) => {
      if (!isOwners(event) || event.byVoice) return []
      const whose = whoseWords(typedBy(event), this.#store.wroteBefore(chatId, seq), ownWords)
      const shown = `${isToAnother(this.#store, { chatId, seq }, ofTask) ? TO_ANOTHER : ''}${whose.shown}`
      const added = event.type === 'message.added'
      return [{ ...whose, id: added ? event.id : id, at, seq, added, shown }]
    })
  }

  /** What the newest words of the user in a turn say of a chat. `null`: they wrote nothing in it. */
  async #read(turn: Turn, chatId: string): Promise<Read | null> {
    for (;;) {
      const words = this.#written(turn, chatId)
      const newest = words.at(-1)
      if (!newest) return null
      const key = keyOf(turn.id, chatId)
      let known = this.#known.get(key)
      if (known?.id !== newest.id) {
        known = { id: newest.id, check: this.#check(turn, chatId, words) }
        this.#known.set(key, known)
      }
      const check = await known.check
      // They may have written more while it was read.
      if (this.#closed || this.#newest(turn)?.id === newest.id) return { newest, check }
    }
  }

  async #check(turn: Turn, chatId: string, words: Word[]): Promise<EndsCheck> {
    const { lastTurn } = this.#store.getChat(chatId)
    const { accountId, model } = this.#store.goesOnAs(lastTurn ?? turn)
    const told = this.#told(turn, chatId, words)
    const said = words.map(({ id, at, shown, own }) => ({ id, at, text: shown, own }))
    return this.#parts.checker.ends(turn, { ...told, words: said }, { accountId, model })
  }

  /** What the check hears besides the words: all of it as the engine knows it. */
  #told(turn: Turn, chatId: string, words: Word[]): Omit<EnoughTold, 'words'> {
    const chat = this.#store.getChat(chatId)
    const task = this.#store.getWorkspace(chat.workspaceId)
    const newest = words.at(-1)
    const said = newest && answersTo(this.#store, { chatId: turn.chatId, seq: newest.seq, at: newest.at })
    const isHere = said?.chatId === turn.chatId || said?.chatId === chatId
    const members = membersOf(this.#store, chatId).filter((one) => !this.#store.enoughOf(one.chat.id))
    return {
      answered: (isHere && said?.text && withoutSecrets(said.text).trim().slice(-ANSWERED)) || null,
      task: task.name,
      project: this.#store.getProject(task.projectId).name,
      now: this.#goesOn(turn, chat),
      elsewhere: turn.chatId === chatId ? null : this.#elsewhere(turn, chat),
      below: members.map(({ workspace }) => workspace.name),
    }
  }

  /** What goes on in a chat, for the check. */
  #goesOn(turn: Turn, chat: Chat): string {
    const { lastTurn } = chat
    const at = (time: number | null) => (time === null ? 'before' : `at ${clock(time)}`)
    const before = lastTurn?.id === turn.id ? this.#store.lastTurns(chat.id, 2)[1] : undefined
    const wrote = this.#newest(turn)
    const works = !lastTurn
      ? 'Nothing was done there yet.'
      : lastTurn.status !== 'running'
        ? `Nothing works there. Its agent ended its work ${at(lastTurn.endedAt)}.`
        : this.#parts.runner.inRounds(lastTurn.id)
          ? 'Its agent has done its work, and Vecdo has it checked, reviewed or fixed now.'
          : before && wrote?.added === false
            ? `Its agent had ended its work ${at(before.endedAt)}. The owner wrote this after it, and the agent reads it now.`
            : 'Its agent still works on what the owner asked for.'
    const pulls = this.#parts.pulls.of(chat.workspaceId).filter((pull) => !isOver(pull))
    const planned = this.#parts.followUps.waiting(chat.id)
    const kept = this.#store.enoughKept(chat.id)
    return [
      ...(kept && kept.is !== 'over'
        ? [`The owner had ended the work there at ${clock(kept.at)}, and nothing was done there after it.`]
        : []),
      works,
      ...pulls.map((pull) => `Its pull request ${nameOf(pull)} is not merged yet.`),
      ...(planned.length > 0 ? [`It looks at ${count(planned.length, 'thing')} again later.`] : []),
    ].join(' ')
  }

  /** Where they wrote it, when that is not the chat that may end, with what else they may mean. */
  #elsewhere(turn: Turn, chat: Chat): NonNullable<EnoughTold['elsewhere']> {
    const nameOfChat = ({ workspaceId }: Chat) => this.#store.getWorkspace(workspaceId).name
    if (!this.#parts.bot.is(turn.chatId)) {
      const main = this.#store.getChat(turn.chatId)
      const members = membersOf(this.#store, turn.chatId).filter((one) => one.chat.id !== chat.id)
      return {
        where: `in the chat "${inLine(nameOfChat(main), 120)}", from which this task was split off. What they say there without naming a task is about that chat itself`,
        others: [nameOfChat(main), ...members.map(({ workspace }) => workspace.name)],
      }
    }
    const others = this.#store
      .listChats()
      .filter((one) => one.id !== chat.id && one.id !== turn.chatId && one.lastTurn !== null)
      .filter(({ workspaceId }) => this.#store.getWorkspace(workspaceId).archivedAt === null)
      .toSorted((one, other) => (other.lastTurn?.createdAt ?? 0) - (one.lastTurn?.createdAt ?? 0))
    return { where: 'to Vecdo Bot, the agent that leads tasks for them', others: others.map(nameOfChat) }
  }

  /**
   * What the newest words of the user in a chat say of it is done once, whoever asks first. `itself`: its own agent asks,
   * or its turn ends. Else nobody has begun with these words yet.
   */
  async #takes(turn: Turn, itself: boolean): Promise<Found> {
    const { chatId } = turn
    const read = await this.#read(turn, chatId)
    if (!read) return { ended: false, more: false, why: '', below: 0 }
    const { newest, check } = read
    const ended = check.says === 'yes'
    const key = keyOf(turn.id, chatId)
    // Not of a chat in which something else began meanwhile.
    const isLast = this.#store.findChat(chatId)?.lastTurn?.id === turn.id
    if (!this.#closed && isLast && this.#done.get(key) !== newest.id) {
      this.#done.set(key, newest.id)
      const { more, all } = check
      if (ended) this.#ends(chatId, { at: newest.at, words: newest.typed, here: true, more, all, itself })
      else if (!itself) this.#opens(turn)
    }
    return { ended, more: check.more, why: check.why, below: this.#working(chatId).length }
  }

  // ---- What ends ----

  #ends(chatId: string, ends: Ends): void {
    const { at, words = null, more = false, here = false, itself = false, all = false, toBot = false } = ends
    const { runner, bot } = this.#parts
    const chat = this.#store.getChat(chatId)
    const runs = chat.lastTurn?.status === 'running' ? chat.lastTurn : null
    const before = this.#store.enoughOf(chatId)
    const kept = this.#store.enoughKept(chatId)
    // They had ended it, wrote there again, and now say so once more.
    const once = kept?.is === 'asked' ? kept : null
    const { followUps, left } = this.#dropsAll(chat)
    // Its agent reads that itself, or does what they want first already.
    const isWithIt = here || (runs !== null && !runner.inRounds(runs.id))
    this.#store.setEnough(chatId, {
      is: 'stands',
      // The words that ask for one more thing, like a push, still count for that.
      at: Math.max(before?.at ?? 0, more ? at - 1 : at),
      left: [...(before?.left ?? []), ...left],
      followUps: [...((before ?? once)?.followUps ?? []), ...followUps],
      // Said twice it is one line.
      ...(!before || before.untold || more || left.length > 0 ? { untold: true } : {}),
      ...(once && !once.untold ? { said: once.left } : {}),
      ...(more && isWithIt ? { more: true } : {}),
    })
    this.#passesOn(chatId)
    const { name } = this.#store.getWorkspace(chat.workspaceId)
    const said = words ? `, as you wrote: “${saidIn(words)}”` : ''
    if (toBot || bot.leads(chatId))
      bot.noteAction('enough', `You ended the work in "${inLine(name, 80)}"${said}.`, chatId)
    if (runs) {
      const unread = runner.enough(runs.id, { itself, more, here })
      if (!here) this.#unread(chatId, unread)
    } else void this.#tells(chatId)
    if (!all) return
    for (const member of membersOf(this.#store, chatId)) {
      if (member.chat.lastTurn && !this.#store.enoughOf(member.chat.id))
        this.#ends(member.chat.id, { at, words, all, toBot })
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

  /** The line of the chat with what stays as it is, once for each end, also when two come to it. Never fails. */
  async #tells(chatId: string): Promise<void> {
    const kept = this.#store.enoughOf(chatId)
    const chat = this.#store.findChat(chatId)
    if (!kept?.untold || !chat?.lastTurn) return
    const found = await leftAsItIs(this.#left, chat).catch((error) => {
      console.error(`What stays as it is in ${chatId} could not be found out`, error)
      return []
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
    const left = isSaid && said ? said : [...new Set([...found, ...now.left, ...(below ? [goOn] : [])])]
    this.#store.setEnough(chatId, { ...rest, left })
    if (more) this.#passesOn(chatId)
    if (!isSaid) this.#says(chat.lastTurn, { on: true, left })
  }

  #says(turn: Turn, note: EnoughNote): void {
    this.#store.append(turn, { type: 'notice', text: endedLine(note), enough: note })
  }

  // ---- What opens it again ----

  #undo({ id, lastTurn }: Chat, { followUps, untold, said }: EnoughKept): void {
    this.#store.setEnough(id, null)
    for (const one of followUps) {
      const known = this.#store.listFollowUps().find((followUp) => followUp.id === one)
      if (known?.status === 'cancelled') this.#store.changeFollowUp(one, { status: 'waiting', reason: null })
    }
    this.#parts.goingOn.ended(id, false)
    // One that the chat had not said yet is taken back without a word.
    if ((!untold || said) && lastTurn) this.#says(lastTurn, { on: false, left: [] })
  }

  /** The user wrote there again: whether that opens the work shows when the turn is over (`#weighs`). */
  #opens({ id, chatId }: Turn): void {
    const kept = this.#store.enoughOf(chatId)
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
   * Why nothing begins in a chat in which the user ended the work, where it is not they who begin it. `null`: it may. So may
   * the one more thing that they wanted with the same words, also after a limit or a restart, and what another agent
   * writes there once they asked for work again (`mayGoOn`).
   */
  holds(chatId: string, by: TurnBy): string | null {
    const kept = this.#store.enoughOf(chatId)
    if (!kept) return null
    const no = `The user ended the work there at ${clock(kept.at)}, so nothing begins there by itself`
    if (by === 'task' || by === 'bot') return this.#let.has(chatId) ? null : no
    if (by === 'vecdo' || by === 'moved') return kept.more ? null : no
    return by === 'decider' ? no : null
  }

  /**
   * Whether Vecdo Bot or a main chat may write in a chat in which the user ended the work, because they ask for work there
   * in this turn. Gives why not, `null` when it may.
   */
  async mayGoOn(turn: Turn, chatId: string, text: string): Promise<string | null> {
    const kept = this.#store.enoughOf(chatId)
    if (!kept || this.#let.has(chatId)) return null
    const { workspaceId, lastTurn } = this.#store.getChat(chatId)
    const { name } = this.#store.getWorkspace(workspaceId)
    const words = this.#written(turn, chatId).filter(({ at }) => at > kept.at)
    const newest = words.at(-1)
    if (!newest) return isEnded(name, kept.at)
    const said = answersTo(this.#store, { chatId: turn.chatId, seq: newest.seq, at: newest.at })
    const { accountId, model } = this.#store.goesOnAs(lastTurn ?? turn)
    const { others } = this.#elsewhere(turn, this.#store.getChat(chatId))
    const check = await this.#parts.checker.asked(
      turn,
      {
        words: words.map(({ id, at, shown, own }) => ({ id, at, text: shown, own })),
        heard: [],
        answered: said?.text ? withoutSecrets(said.text).trim().slice(-ANSWERED) : null,
        what: `Let work go on in the task "${inLine(name, 80)}"`,
        exact: `The agent of the task would be told this, which an agent wrote: ${inLine(withoutSecrets(text), 1_000)}`,
        facts: [
          `The owner ended the work in "${inLine(name, 80)}" at ${clock(kept.at)}, because they were satisfied or wanted nothing more of it. It goes on only when they ask for work in that task again: a change, a fix, a check, a review, a merge or an answer from it. Words that praise it, that only ask how it stands, or that are about another task ask for nothing there.`,
          `Other tasks that they may mean: ${others
            .slice(0, 30)
            .map((one) => JSON.stringify(inLine(one, 80)))
            .join(', ')}`,
        ],
      },
      { accountId, model },
    )
    if (check.says !== 'yes') return isEnded(name, kept.at, check.why)
    // Ended anew while it was looked at, it stays ended.
    const now = this.#store.enoughOf(chatId)
    if (now && now.at !== kept.at) return isEnded(name, now.at)
    this.#let.set(chatId, { turnId: turn.id, more: false })
    return null
  }

  // ---- What the engine sees ----

  /**
   * Right before a turn that finished is written down as ended, so that nobody is woken by its end before it is known
   * whether the user ended the work in it. Never fails.
   */
  async closes(turn: Turn): Promise<void> {
    try {
      await this.#weighs(turn, true)
      if (await this.#isMissed(turn)) await this.#takes(turn, true)
      await this.#tells(turn.chatId)
    } catch (error) {
      console.error(`Whether the user ended the work in turn ${turn.id} could not be found out`, error)
    }
  }

  /**
   * Whether the user wrote something in this turn that nobody has read as an end, its agent only answered, and somebody
   * would go on there after it: Vecdo Bot, its main chat, its own tasks, which wake it, or what is planned. Else it needs
   * no reading. In a main chat that they ended already they may mean its tasks now.
   */
  async #isMissed(turn: Turn): Promise<boolean> {
    const { chatId } = turn
    const { bot, followUps } = this.#parts
    const newest = this.#newest(turn)
    if (!newest || bot.is(chatId) || this.#known.get(keyOf(turn.id, chatId))?.id === newest.id) return false
    const goOn = membersOf(this.#store, chatId).some(({ chat }) => !this.#store.enoughOf(chat.id))
    if (this.#store.enoughOf(chatId)) {
      if (!goOn) return false
    } else {
      const { leadChatId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
      const isWoken = this.#store.getSettings().wakeLeads === true && (leadChatId !== null || goOn)
      if (!bot.leads(chatId) && !isWoken && followUps.waiting(chatId).length === 0) return false
    }
    return newest.added || !(await this.#did(turn))
  }

  /** Every event that the engine has stored, before who is woken by it hears it. */
  heard({ chatId, turnId, event }: ChatEvent): void {
    if (this.#closed) return
    if (event.type === 'turn.started' || event.type === 'message.added') this.#wrote(chatId, turnId, event)
    if (!ENDS.has(event.type)) return
    const turn = this.#store.findTurn(turnId)
    if (turn) void this.#settles(turn).finally(() => this.#forgets(turnId))
  }

  /** Somebody wrote in a chat in which the user ended the work. */
  #wrote(
    chatId: string,
    turnId: string,
    event: Extract<ChatEvent['event'], { type: 'turn.started' | 'message.added' }>,
  ): void {
    const kept = this.#store.enoughOf(chatId)
    if (!kept) return
    const wants = this.#let.get(chatId)
    this.#let.delete(chatId)
    // Another agent passes on the one more thing: after that the chat says anew what is left.
    if (wants?.more && event.byTask && !event.byVoice && !event.letDo) {
      this.#store.setEnough(chatId, { ...kept, more: true, untold: true })
      return
    }
    if (event.type === 'turn.started') {
      // It goes on with that thing, like after a limit, a restart or a pause.
      const isSame = event.byVecdo || event.resumed || event.movedFrom !== undefined
      if (!(kept.more && isSame && !event.letDo)) this.#asked(chatId, kept)
      return
    }
    const turn = this.#store.findTurn(turnId)
    // What the user wrote into a turn that ends is read first (`hears`).
    if (turn && !isOwners(event)) this.#opens(turn)
  }

  /** A turn is over, or the engine began anew after one. */
  async #settles(turn: Turn): Promise<void> {
    // One that failed, paused or broke off may go on: nobody knows yet what it would have done.
    const isOver = turn.status === 'finished' || turn.status === 'stopped'
    try {
      await this.#weighs(turn, isOver)
      if (isOver || !this.#store.enoughOf(turn.chatId)?.more) await this.#tells(turn.chatId)
    } catch (error) {
      console.error(`How the work in ${turn.chatId} ended could not be written down`, error)
    }
  }

  /**
   * The user wrote in a chat after they had ended the work, and that turn is over. Where it did something, the work goes
   * on as in any chat, and of the end only their no to what they had wanted before is left. Else it is still ended, once
   * the turn `isOver`.
   */
  async #weighs(turn: Turn, isOver: boolean): Promise<void> {
    const kept = this.#store.enoughKept(turn.chatId)
    if (kept?.is !== 'asked') return
    const did = await this.#did(turn)
    const now = this.#store.enoughKept(turn.chatId)
    if (this.#closed || now?.is !== 'asked' || now.at !== kept.at) return
    if (did) this.#store.setEnough(turn.chatId, { is: 'over', at: kept.at, left: [], followUps: [] })
    else if (isOver) this.#store.setEnough(turn.chatId, { ...now, is: 'stands' })
  }

  /** Whether a turn did something since the user wrote, by what the engine sees. What nobody can tell counts as done. */
  async #did({ id, chatId, createdAt }: Turn): Promise<boolean> {
    const { workspaces } = this.#parts
    const { workspaceId } = this.#store.getChat(chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const base = this.#base.get(id)
    const since = base?.at ?? createdAt
    const events = this.#store.eventsOf(id).flatMap(({ at, event }) => (at >= since ? [event] : []))
    // It asks them something, or looks at something again later.
    if (events.some(({ type }) => type === 'followup') || asksIn(lastWords(events)).length > 0) return true
    const isWork = ({ at, turnId, category }: { at: number; turnId: string | null; category: string }) =>
      turnId === id && at >= since && category !== 'spend' && category !== 'question'
    if (this.#store.listPassed({ chatId, limit: 50 }).passed.some(isWork)) return true
    const allowed = this.#store.listDecisions({ status: 'answered', chatId }).some((decision) => {
      const { answer, answeredAt } = decision
      return isWork({ ...decision, at: answeredAt ?? 0 }) && answer !== null && allows(decision, answer)
    })
    if (allowed) return true
    // It gave work to a task of its own.
    const gave = membersOf(this.#store, chatId).some(({ chat }) => (chat.lastTurn?.createdAt ?? 0) >= since)
    if (gave) return true
    // On this computer itself a command may change anything, and no tree shows it.
    if (this.#store.getProject(projectId).computer)
      return events.some((event) => event.type === 'tool.started' && ['command', 'edit', 'other'].includes(event.kind))
    const before = await (base ? base.trees : workspaces.saved(workspaceId, id).catch(() => null))
    const now = await workspaces.trees(workspaceId).catch(() => null)
    if (!before || !now || !isSame(before, now)) return true
    const from = base ? await base.head : (this.#store.findTurn(id)?.head ?? null)
    return from !== null && from !== (await workspaces.head(workspaceId).catch(() => null))
  }

  /** Nothing is asked about a turn any more that has ended. */
  #forgets(turnId: string): void {
    this.#base.delete(turnId)
    for (const map of [this.#known, this.#done])
      for (const key of [...map.keys()]) if (key.startsWith(turnId)) map.delete(key)
    for (const [chatId, by] of this.#let) if (by.turnId === turnId) this.#let.delete(chatId)
  }
}

const keyOf = (turnId: string, chatId: string): string => `${turnId} ${chatId}`

/** Something that somebody wrote, as a few words of a line. */
const shortly = (text: string): string => inLine(withoutSecrets(text), 60)

/** What was to be done and is not, in a few words. */
const notDone = (texts: readonly string[]): string[] =>
  texts.length > 2
    ? [`${texts.length} steps that waited for you were not done`]
    : texts.map((text) => `“${shortly(text)}” was not done`)
