import { lstatSync, mkdirSync } from 'node:fs'
import {
  type Account,
  type Attachment,
  type BotCheck,
  type Decision,
  type Family,
  type Turn,
  writerOf,
} from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, TurnInput } from './adapter.ts'
import { type Attachments, isPicture } from './attachments.ts'
import { filesText, type Script } from './bot-scripts.ts'
import { run } from './decider.ts'
import { ENOUGH_INSTRUCTIONS, type EnoughTold, enoughText } from './enough-words.ts'
import { cliMaintenance } from './install.ts'
import { folded, inOneForm, plainly, setOf } from './letters.ts'
import { withoutSecrets } from './masking.ts'
import { outsideTold } from './outside-mark.ts'
import { repliedTo } from './pointed-at.ts'
import { taskGoesBy } from './references.ts'
import type { OwnerWords, Store } from './store.ts'
import { clock, cutTo } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { typedBy } from './vecdo-bot-owner.ts'
import { botWorker, toldAccess } from './vecdo-bot-rules.ts'
import {
  ASKED_INSTRUCTIONS,
  type AskedTold,
  askedText,
  CHECKER_INSTRUCTIONS,
  checkText,
  ORDER_INSTRUCTIONS,
  orderText,
  type RuleTold,
  untrusted,
  WIDENS_INSTRUCTIONS,
  widensText,
} from './vecdo-bot-words.ts'
import { asOnPhone, inRoom, isToAnother, quotedTo, TO_ANOTHER, whoseAnswer, whoseWords } from './whose-words.ts'

// The independent check, as the owner decided on 2026-12-19 (R8): before what Vecdo Bot lets go on in a few cases, an
// agent in a clean session looks whether it is what the user asked for. It sees the words of the user, the exact command
// and what the engine knows, never what the task said nor why the bot would allow it: whoever fools one of the two has
// to fool the other with something else. It has no tool at all, and anything but a clear yes is a question to the user.
//
// Of a line that Vecdo cannot read first (bot-scripts.ts) it sees the files that it runs too, what its task was given to
// do, and what went on there before. Without that it could not tell of which work a few lines of code are a step.

/** How long it may take, then nobody is sure. */
const CHECK_MS = 2 * 60_000
/** How much of what the user wrote it reads, of the chat of the bot and of the task: the newest. */
const WORDS = 12
const LETTERS = 8_000
/**
 * All that they wrote since an order of theirs to finish everything has to fit into this (standing-order.ts), and what may
 * ask for a step, what may only take it back and what they said have so much each (`asked`).
 */
const LETTERS_SINCE = 24_000
/**
 * Of each chat where nobody else reads what they wrote there, like for a merge by Full access (`alsoIn`): of so many
 * messages the newest in so much room, and of those before them so many that may hold something back (`mayHold`), so that
 * neither a log that they pasted nor a long talk about something else pushes a "not yet" out. One that an app of theirs
 * signed has no more than 4,000 letters, so that there is room for all of it with what it answers.
 */
const ALONE = { messages: 400, letters: LETTERS_SINCE, each: LETTERS, older: 20 }
/** Of so many of their messages in a chat, the newest, it reads as well to what they were a reply. */
const REPLIES = 6
export const TOO_MUCH = 'You wrote more since then than a check reads, so say once more what you want.'
/** So many pictures of theirs it sees, the newest, and so many bytes of them together, as one message takes them. */
const PICTURES = { most: 6, bytes: 12 * 1024 * 1024 }
/** Who gives a task its work, for the check, and how many tokens of each message it reads. */
const GAVE: Partial<Record<ReturnType<typeof writerOf>, string>> = {
  user: 'The owner',
  bot: 'Vecdo Bot',
  task: 'The agent of another task',
}
const WORK = 1_500
/** How many of the lines that ran in a task before, and how many letters of each. */
const BEFORE = { lines: 8, letters: 300 }

const OVER = Symbol('over')

const unsure = (why: string): BotCheck => ({ says: 'unsure', why })

/** What is checked: a permission that was asked for, or what the engine would do itself for the user. */
type ToCheck = Pick<Decision, 'chatId' | 'category' | 'title' | 'detail' | 'also' | 'backup'> &
  // The turn that asked, where one did: what it was given to do goes with a script.
  Partial<Pick<Decision, 'turnId'>> & {
    /**
     * Other chats in which the user may have said something about it, of which nothing pushes out what they wrote in
     * another one. `as`: what the task is called whose pull request it is, `null` where it is none of that.
     */
    alsoIn?: readonly { chatId: string; as: string | null }[]
    /** Whether a part of a text names what it is about, which is read of a long one and of an old one all the same. */
    names?: (part: string) => boolean
  }

type Works = Extract<ReturnType<typeof botWorker>, { model: string }>

/** Something that the user wrote, and when. */
interface Written {
  at: number
  text: string
  /** To what it was a reply, in brackets: it stands before their words, and takes none of their room. */
  to?: string
}

/** What they said, or wrote on a phone, which it is told of each: it may say no, and proves nothing that they asked for. */
export type Heard = Written & { onPhone: boolean }

/** A picture that they added to a message in an app of theirs, and when that was. */
export interface Pictured {
  at: number
  file: Attachment
}

/** What the check says of something that the user may have asked for, and which message of theirs asks for it. */
export type AskedCheck = BotCheck & { from: string | null }

/**
 * What the check says of whether the user stopped the work in a task (enough.ts). `how`: of a yes, for good or for now.
 * `more`: they want one more thing of it with the same words. `all`: they mean the tasks below it too. `failed`: the check
 * could not be made or gave no answer, so its "unsure" is no doubt about their words.
 */
export type EndsCheck = AskedCheck & { how: 'good' | 'now' | null; more: boolean; all: boolean; failed: boolean }

interface Job {
  family: Family
  run: AgentRun | null
}

export class Checker {
  readonly #store: Store
  readonly #adapters: Record<Family, AgentAdapter>
  readonly #folder: string
  readonly #dataDir: string | null
  readonly #attachments: Pick<Attachments, 'pathOf'> | null
  readonly #ms: number
  readonly #now: () => number
  readonly #jobs = new Map<Job, Promise<unknown>>()
  #closed = false

  constructor(parts: {
    store: Store
    adapters: Record<Family, AgentAdapter>
    /** An empty folder of Vecdo's own, in which it runs, so that nothing of a project reaches it. */
    folder: string
    dataDir?: string | null
    /** Where the files of messages are, so that it sees the pictures of the user. */
    attachments?: Pick<Attachments, 'pathOf'> | null
    checkMs?: number | undefined
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#adapters = parts.adapters
    this.#folder = parts.folder
    this.#dataDir = parts.dataDir ?? null
    this.#attachments = parts.attachments ?? null
    this.#ms = parts.checkMs ?? CHECK_MS
    this.#now = parts.now ?? Date.now
  }

  /** Whether it runs an agent of this kind now, for an update of that CLI, which waits for it. */
  runs(family: Family): boolean {
    return [...this.#jobs.keys()].some((job) => job.family === family)
  }

  /** Ends all of it, when the engine closes, and waits until nothing writes any more. */
  async close(): Promise<void> {
    this.#closed = true
    for (const { run } of this.#jobs.keys()) run?.stop()
    await Promise.allSettled([...this.#jobs.values()])
  }

  /**
   * Whether a command is what the user asked for, does what its kind says and sends nothing out. `turn`: the turn of
   * Vecdo Bot, for which what it uses counts. `rule`: what the user's own answers made of it, by which it goes on
   * without a question. `script`: all that it runs, where Vecdo cannot read that first. `order`: when their
   * order to finish everything was, and how many messages they wrote to the bot since then, all of which it reads. Never
   * fails: what goes wrong is unsure.
   */
  async check(
    turn: Turn,
    decision: ToCheck,
    stop: AbortSignal,
    rule: RuleTold | null = null,
    script: Script | null = null,
    order: { at: number } | null = null,
  ): Promise<BotCheck> {
    const worker = this.#worker(stop)
    if ('says' in worker) return worker
    // Of a task that another chat split off, the user may have said there what they want.
    const main =
      (script || order) && this.#store.getWorkspace(this.#store.getChat(decision.chatId).workspaceId).leadChatId
    const words = this.#words([turn.chatId, ...(main ? [main] : []), decision.chatId], decision, order)
    if (!words) return unsure(TOO_MUCH)
    if (!words.written) return unsure('You wrote nothing that it could be compared with.')
    return this.#ask(turn, worker, CHECKER_INSTRUCTIONS, this.#text(decision, words, rule, script), stop)
  }

  /**
   * Whether the user asked, in their own words, for exactly what would be done in their place (in-their-place.ts). It
   * sees these words, what they answered with them, and what would be done as the engine says it, and nothing of what the
   * agent read or why it wants it. A yes has to name the words that ask for it, which the engine finds in what they wrote.
   * `own` of a message: only what they may have asked for, where the words of an agent are in it (whose-words.ts).
   * `mayAsk` of one: `false` where it asks for nothing here and may only take back, like an order for another task. Such a
   * one has room of its own, so that it never pushes out what asks, and nothing is left out without a sign: what asks for
   * it has to be newer than all that did not fit. `beside` of one: it stands apart from their words, because it may be no
   * word of theirs, or was for another task (`onlyBack` in their-words.ts). `from`: all that they wrote since then has to fit, as with an order of
   * theirs that is no more specific.
   * `pictures`: what they added to these words, which shows what they are about.
   * `own`: the login of the task that wants it, for when Vecdo Bot has none. Never fails: what goes wrong is unsure.
   */
  async asked(
    turn: Turn,
    told: Omit<AskedTold, 'words' | 'heard' | 'beside' | 'pictures'> & {
      words: (Written & { id: string; own?: string; mayAsk?: boolean; beside?: boolean })[]
      heard: Heard[]
      pictures?: readonly Pictured[]
      from?: number | null
    },
    own: { accountId: string; model: string } | null = null,
  ): Promise<AskedCheck> {
    const { signal } = new AbortController()
    const worker = this.#worker(signal, own)
    if ('says' in worker) return { ...worker, from: null }
    const read = (words: (Written & { beside?: boolean })[]) =>
      wholeOf(words.map((one) => this.#store.quoted(turn.chatId, one)))
    const asking = read(told.words.filter(({ mayAsk }) => mayAsk !== false))
    const others = read(told.words.filter(({ mayAsk }) => mayAsk === false))
    // What they wrote on a phone, which may be in other hands, leaves out nothing that they said.
    const spoken = read(told.heard.filter(({ onPhone }) => !onPhone))
    const onPhone = read(told.heard.filter((one) => one.onPhone))
    const all = [...asking.parts, ...others.parts]
    const words = all.filter(({ beside }) => !beside)
    const newest = Math.max(...words.map(({ at }) => at))
    const besides = all.flatMap((one) =>
      one.beside
        ? [{ ...one, part: `[${one.at < newest ? 'before' : 'after'} the newest words under OWNER] ${one.part}` }]
        : [],
    )
    // Nobody knows what stands in what did not fit, like "wait": only what they wrote after that can ask for it.
    const unread = Math.max(...[asking, others, spoken, onPhone].map((one) => one.unread))
    const isAfter = ({ at, mayAsk }: { at: number; mayAsk?: boolean }) => mayAsk !== false && at > unread
    const tooMuch = { ...unsure(TOO_MUCH), from: null }
    if (told.words.length === 0) return { ...unsure('You wrote nothing that it could be compared with.'), from: null }
    if (unread >= (told.from ?? Number.POSITIVE_INFINITY) || !told.words.some(isAfter)) return tooMuch
    const heard = inOrder([...spoken.parts, ...onPhone.parts])
    const { files, lines } = this.#seen(worker, told.pictures ?? [])
    const given = askedText({ ...told, words: inOrder(words), beside: inOrder(besides), heard, pictures: lines })
    const check = await this.#names(turn, worker, ASKED_INSTRUCTIONS, given, told.words, files)
    const asks = told.words.find(({ id }) => id === check.from)
    return asks && asks.at <= unread ? tooMuch : check
  }

  /**
   * Whether what the user wrote to the bot in this turn is an order to finish everything, without a name of anything
   * (standing-order.ts). It sees only that and what they had read before it. As `asked`, a yes has to name their words.
   */
  async orders(
    turn: Turn,
    told: { words: (Written & { id: string; own: string })[]; heard: Heard[]; answered: string | null },
  ): Promise<AskedCheck> {
    const worker = this.#worker(new AbortController().signal)
    if ('says' in worker) return { ...worker, from: null }
    const quoted = <T extends Written>(words: T[]) => words.map((one) => this.#store.quoted(turn.chatId, one))
    const from = Math.min(...told.words.map((one) => one.at))
    const [words, heard] = [wordsIn(quoted(told.words), from), heardIn(quoted(told.heard), from)]
    if (!words || heard === null) return { ...unsure(TOO_MUCH), from: null }
    const given = orderText({ words, heard, answered: told.answered })
    return this.#names(turn, worker, ORDER_INSTRUCTIONS, given, told.words)
  }

  /**
   * The pictures of theirs that the model sees, in the order in which they came, and what it is told of each. One that it
   * does not see it hears of as well, because their words may be about that one.
   */
  #seen({ account }: Works, pictures: readonly Pictured[]): { files: TurnInput['attachments']; lines: string[] } {
    const shows = this.#adapters[account.family].showsPictures === true
    const seen: (Pictured & { path: string })[] = []
    let bytes = 0
    for (const { at, file } of pictures.toSorted((a, b) => b.at - a.at)) {
      const path = this.#attachments?.pathOf(file)
      const fits = seen.length < PICTURES.most && bytes + file.size <= PICTURES.bytes
      if (!shows || path === undefined || !fits || !isPicture(file) || !isItself(path, file.size)) continue
      seen.push({ at, file, path })
      bytes += file.size
    }
    // Of one message the first stays the first: their words may say which one they mean.
    const those = seen.toSorted((a, b) => a.at - b.at)
    const isMissing = (one: Pictured) => !seen.some(({ file }) => file.id === one.file.id)
    return {
      files: those.map(({ file: { name, mediaType, size }, path }) => ({ name, mediaType, size, path })),
      lines: [
        ...those.map(({ at }, index) => `Picture ${index + 1}: with the message of ${clock(at)}`),
        ...pictures
          .filter(isMissing)
          .map(({ at }) => `A picture that you cannot see here: with the message of ${clock(at)}`),
      ],
    }
  }

  /** Asks it, and which of the `words` it names for a yes, which has to stand in what the user wrote themselves. */
  async #names(
    turn: Turn,
    worker: Works,
    instructions: string,
    given: string,
    words: readonly (Written & { id: string; own?: string; mayAsk?: boolean })[],
    files: TurnInput['attachments'] = [],
  ): Promise<AskedCheck> {
    let said = ''
    const { signal } = new AbortController()
    const hears = (answer: string) => (said = answer)
    const check = await this.#ask(turn, worker, instructions, given, signal, hears, files)
    if (check.says !== 'yes') return { ...check, from: null }
    const asks = plainly(wordsOf(said))
    const has = (one: Written & { own?: string }) => asks !== '' && plainly(one.own ?? one.text).includes(asks)
    // The same words may stand in a newer message that asks for nothing here. Alone there, they only say why it is not done.
    const from = words.findLast((one) => one.mayAsk !== false && has(one)) ?? words.findLast(has)
    if (!from) return { ...unsure('It did not say which words of yours ask for it.'), from: null }
    return { ...check, from: from.id }
  }

  /**
   * What a model of a login says of a text, in the same kind of session as every check: clean, without any tool and
   * without a word of the chat. For who reads command lines (line-reader.ts), who takes no answer for one that is not
   * exactly in its form. `null` when it could not be had, like at a limit. Its program ends soon after `stop`.
   */
  async reads(
    { turnId, account, model }: { turnId: string; account: Account; model: string },
    { instructions, text, stop }: { instructions: string; text: string; stop: AbortSignal },
  ): Promise<string | null> {
    const { family } = account
    if (this.#closed || stop.aborted) return null
    if (this.#dataDir && family !== 'echo' && cliMaintenance(this.#dataDir, family)) return null
    // It answers in a few words and an agent waits for it.
    const { efforts = [] } = account.info?.models.find(({ id }) => id === model) ?? {}
    const effort = efforts.includes('low') ? ('low' as const) : null
    const job: Job = { family, run: null }
    const input = { ...this.#input({ account, model }, instructions, text), effort, once: true }
    const running = run(this.#adapters[family], input, job, (used) =>
      this.#store.recordUsage({ turnId, accountId: account.id, model, kind: 'check', ...used }),
    )
    this.#jobs.set(job, running)
    const ends = () => job.run?.stop()
    stop.addEventListener('abort', ends)
    try {
      return await running
    } finally {
      stop.removeEventListener('abort', ends)
      this.#jobs.delete(job)
    }
  }

  /**
   * Whether a change of files that decide what agents may do lets none of them do more than before (widens.ts). It sees
   * only that change, and not what the task or its pull request says of it. Never fails: what goes wrong is unsure.
   */
  async widens(turn: Turn, change: { files: string[]; patch: string }, stop: AbortSignal): Promise<BotCheck> {
    const worker = this.#worker(stop, turn)
    if ('says' in worker) return worker
    return this.#ask(turn, worker, WIDENS_INSTRUCTIONS, widensText(change), stop)
  }

  /**
   * Whether the user said of one task that the work in it is to stop, for good or for now (enough.ts). It sees only their
   * words, what they had read before them, and how the engine says that the task stands. As `asked`, a yes has to name
   * their words. `own`: the login of the task, for when Vecdo Bot has none.
   */
  async ends(
    turn: Turn,
    told: Omit<EnoughTold, 'words'> & { words: (Written & { id: string; own: string })[] },
    own: { accountId: string; model: string } | null,
    stop: AbortSignal = new AbortController().signal,
  ): Promise<EndsCheck> {
    const none = { from: null, how: null, more: false, all: false }
    const worker = this.#worker(stop, own)
    if ('says' in worker) return { ...worker, ...none, failed: true }
    const quoted = told.words.map((one) => this.#store.quoted(turn.chatId, one))
    // Only their newest message has to be there whole: it says whether it stops, and the others what it is about.
    const words = wordsIn(quoted, Math.max(...told.words.map((one) => one.at)))
    if (!words) return { ...unsure(TOO_MUCH), ...none, failed: true }
    let said = ''
    const text = enoughText({ ...told, words })
    const check = await this.#ask(turn, worker, ENOUGH_INSTRUCTIONS, text, stop, (answer) => (said = answer))
    const { says, for: how, more, all } = objectIn(said) ?? {}
    // What it did not say itself, like after its time was over, is no doubt of its own.
    if (says !== check.says) return { ...check, ...none, failed: true }
    if (check.says !== 'yes') return { ...check, ...none, failed: false }
    const names = plainly(wordsOf(said))
    const from = told.words.findLast((one) => names !== '' && plainly(one.own).includes(names))
    if (!from) return { ...unsure('It did not say which words of yours say so.'), ...none, failed: false }
    const isFor = how === 'good' ? 'good' : 'now'
    return { ...check, from: from.id, how: isFor, more: more === true, all: all === true, failed: false }
  }

  /**
   * The login that it runs with, or why there is none: that of Vecdo Bot, else `own`, which works on the task already.
   * Never a key, because nobody said that this may cost money.
   */
  #worker(stop: AbortSignal, own: { accountId: string; model: string } | null = null): Works | BotCheck {
    const ofBot = botWorker(this.#store, { now: this.#now() })
    if (this.#closed || stop.aborted) return unsure('It was stopped.')
    const account = own && this.#store.listAccounts().find(({ id }) => id === own.accountId)
    const worker =
      'problem' in ofBot && own && account?.kind === 'login'
        ? { account, model: own.model, effort: null, instead: null }
        : ofBot
    if ('problem' in worker) return unsure('There was no account to check it with.')
    const { family } = worker.account
    if (this.#dataDir && family !== 'echo' && cliMaintenance(this.#dataDir, family))
      return unsure('The program that checks was being updated.')
    return worker
  }

  /** Asks it once, in a clean session, for as long as it may take. */
  async #ask(
    turn: Turn,
    worker: Works,
    instructions: string,
    text: string,
    stop: AbortSignal,
    hears: (said: string) => void = () => {},
    files: TurnInput['attachments'] = [],
  ): Promise<BotCheck> {
    const { account, model } = worker
    const { family } = account
    const job: Job = { family, run: null }
    const input = { ...this.#input(worker, instructions, text), attachments: files }
    const running = run(this.#adapters[family], input, job, (used) =>
      this.#store.recordUsage({ turnId: turn.id, accountId: account.id, model, kind: 'check', ...used }),
    )
    // Until it has really ended, also when nobody waits for it any more.
    this.#jobs.set(job, running)
    void running.finally(() => this.#jobs.delete(job))
    // What it still says when its time is over, or after it was stopped, is no answer any more.
    let timer: NodeJS.Timeout | undefined
    let stopped = () => {}
    const over = new Promise<typeof OVER>((resolve) => {
      stopped = () => resolve(OVER)
      timer = setTimeout(stopped, this.#ms)
      stop.addEventListener('abort', stopped)
    })
    try {
      const said = await Promise.race([running, over])
      if (said === OVER) {
        job.run?.stop()
        return unsure(stop.aborted ? 'It was stopped.' : 'It took too long.')
      }
      if (said === null) return unsure('The check did not finish.')
      hears(said)
      return readCheck(said)
    } catch (error) {
      console.error('The independent check failed', error)
      return unsure('The check failed.')
    } finally {
      clearTimeout(timer)
      stop.removeEventListener('abort', stopped)
    }
  }

  /**
   * What the user wrote themselves in these chats, to the bot and in the task, the oldest first, as much as fits, and
   * apart from it what they said to Talk, which a model wrote down, and what they wrote on a phone, which may be in other
   * hands: neither proves what they asked for. What is from a phone has a room of its own, and takes none of the rest.
   * What they replied to another task than that of `decision` says so. With an `order` of theirs all since then, in each
   * chat: `null` when that is more than it reads.
   */
  #words(
    chatIds: string[],
    { chatId: ofTask, alsoIn, names = () => false }: Pick<ToCheck, 'chatId' | 'alsoIn' | 'names'>,
    order: { at: number } | null,
  ): { written: string; heard: string } | null {
    const others = new Map(alsoIn?.map(({ chatId, as }) => [chatId, as]))
    const said = [...new Set([...chatIds, ...others.keys()])].map((id) => {
      const as = others.get(id)
      const there = as ? `[in the chat of “${quotedTo(as, 80)}”, the task whose pull request this is] ` : ''
      const rows = this.#store.ownerWords(id, alsoIn ? ALONE.messages : WORDS, order?.at)
      const answers = alsoIn ? this.#answersIn(id) : []
      const all = alsoIn ? thatCount([...rows, ...answers], names) : rows
      return all.map((one, n) => {
        if (!('seq' in one)) return { ...one, text: there + one.text, to: '' }
        const place = { chatId: id, seq: one.seq }
        const { shown } = whoseWords(typedBy(one), this.#store.wroteBefore(id, one.seq))
        const isOfOther = isToAnother(this.#store, place, ofTask)
        const where = there || (isOfOther ? TO_ANOTHER : '')
        // "Wait with the second one" says which only together with what it is a reply to.
        const to = isOfOther || n < all.length - REPLIES ? '' : repliedTo(this.#store, place)
        return { ...one, text: where + this.#store.quoted(id, shown), to }
      })
    })
    const parts = alsoIn
      ? said.flat().map((one) => ({ ...one, part: partOf({ ...one, text: inRoom(one.text, ALONE.each, names) }) }))
      : apart(said.flat(), order?.at ?? null)
    if (!parts) return null
    return { written: inOrder(parts.filter(isWritten)), heard: inOrder(parts.filter((one) => !isWritten(one))) }
  }

  /**
   * What they answered in a chat to questions of its agents, and in words of their own to a permission that was asked for,
   * each with what was asked: a "not yet" may stand there as well.
   */
  #answersIn(chatId: string): (Heard & { byVoice: boolean })[] {
    return this.#store.listDecisions({ status: 'answered', chatId }).flatMap((decision) => {
      const { category, answer, answeredAt, byBot, byDecider, byVecdo } = decision
      if (!answer || byBot || byDecider || byVecdo) return []
      const { shown, wrote } = whoseAnswer(this.#store, decision)
      if (category !== 'question' && wrote.trim() === '') return []
      return [{ at: answeredAt ?? 0, byVoice: false, onPhone: false, text: this.#store.quoted(chatId, shown) }]
    })
  }

  /**
   * What the agent of a task was given to do, when it began and in this turn, each with who wrote it. Not what `written`
   * has already, and never what the agent said itself, as when it planned to look at something again.
   */
  #work({ chatId, turnId }: ToCheck, written: string): string {
    const [first] = this.#store.readEvents(chatId, 0, 1)
    const began = [first?.turnId === turnId ? null : first?.event, turnId ? this.#store.startOf(turnId) : null]
    return began
      .flatMap((event) => {
        // With words of the question around it, or only so that the task goes on, or as a program heard it.
        if (event?.type !== 'turn.started' || event.byCorrection || event.resumed || event.byVoice) return []
        const who = event.automationId ? 'An automation of the owner' : GAVE[writerOf(event)]
        const text = withoutSecrets(this.#store.quoted(chatId, event.text)).trim()
        return who && text && !written.includes(text) ? [`${who} wrote:\n${untrusted(cutTo(text, WORK))}`] : []
      })
      .join('\n')
  }

  /** What Vecdo Bot let go on in a task before, the newest last: small steps may do together what none does alone. */
  #before({ chatId }: ToCheck): string[] {
    return this.#store
      .listBotLog(BEFORE.lines, { kinds: ['script', 'allow'], chatId })
      .flatMap(({ decisionId }) => {
        const ran = decisionId ? this.#store.findDecision(decisionId) : undefined
        return ran ? [`- ${inLine(withoutSecrets(ran.detail ?? ran.title), BEFORE.letters)}`] : []
      })
      .toReversed()
  }

  #text(
    decision: ToCheck,
    words: { written: string; heard: string },
    rule: RuleTold | null,
    script: Script | null,
  ): string {
    const { workspaceId } = this.#store.getChat(decision.chatId)
    const { branch, projectId } = this.#store.getWorkspace(workspaceId)
    const { access } = toldAccess(this.#store, projectId, decision.chatId)
    return checkText({
      words: words.written,
      heard: words.heard,
      command: withoutSecrets(decision.detail ?? decision.title),
      kinds: [decision, ...decision.also].map(({ category, title }) => `${category}: ${title}`),
      project: this.#store.getProject(projectId).name,
      branch,
      task: taskGoesBy(this.#store, decision.chatId),
      access,
      // Where Vecdo keeps nothing, its words only say why.
      backup: decision.backup?.kept ? decision.backup.text : null,
      outside: outsideTold(this.#store.outsideOf(decision.chatId)),
      rule,
      script: script && {
        work: this.#work(decision, words.written),
        files: filesText(script),
        before: this.#before(decision),
      },
    })
  }

  #input({ account, model }: Pick<Works, 'account' | 'model'>, instructions: string, text: string): TurnInput {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
    const no = { allowed: false as const, message: 'You have no tools. Answer from what you were given.' }
    return {
      ...{ account, model, effort: null, key: null, session: null, text },
      ...{ instructions, withoutConversation: '', attachments: [] },
      // Of the hub alone, and there is no hub: its CLI gives it no tool of its own either.
      ...{ cwd: this.#folder, writable: [], readOnly: true, onlyHub: true, hub: null, direct: [] },
      skills: { user: null, project: null, builtin: null, off: [] },
      useTool: async () => no,
      permit: async () => no,
      ask: () => Promise.reject(new Error('Nobody answers here. Say that you are not sure.')),
      log: () => {},
    }
  }
}

/**
 * The newest messages that fit, the newest first, each as a check reads it. `from`: all since then has to be there and
 * whole, else it gives `null`, so that no "but not that one" is ever left out without a sign.
 */
export function fitting<T extends Written>(words: readonly T[], from: number | null): (T & { part: string })[] | null {
  const parts: (T & { part: string })[] = []
  const letters = { since: 0, before: 0 }
  for (const one of words.toSorted((a, b) => b.at - a.at)) {
    const part = partOf(one)
    const to = one.to?.length ?? 0
    if (from !== null && one.at >= from) {
      letters.since += part.length - to
      if (letters.since > LETTERS_SINCE) return null
      parts.push({ ...one, part })
      continue
    }
    letters.before += part.length - to
    if (letters.before > LETTERS && parts.length > 0) break
    // Of one that is longer its end counts as much, where a "but not yet" may stand.
    parts.push({
      ...one,
      part: part.length > LETTERS + to ? partOf({ ...one, text: inRoom(one.text, LETTERS) }) : part,
    })
  }
  return parts
}

/**
 * The same of what was written on a phone and of the rest, each as much as fits by itself: a long message on a phone,
 * which may be in other hands, leaves out no "not yet" that they wrote in an app or said.
 */
function apart<T extends Heard>(words: readonly T[], from: number | null): (T & { part: string })[] | null {
  const [onPhone, rest] = [true, false].map((phone) =>
    fitting(
      words.filter((one) => one.onPhone === phone),
      from,
    ),
  )
  return onPhone && rest ? [...onPhone, ...rest] : null
}

/** Words that hold something back, or say who lets it go, in English and in Burmese. */
const HOLDS = setOf(
  `merge main approve approval wait hold stop pause never until before don't dont yet later
  မလုပ် မတင် မထည့် မသွင်း မပို့ ခဏ စောင့် ရပ် နဲ့ဦး နောက်မှ ပြီးမှ ပေးမှ ခွင့်`,
)
/** Whether a message has one of these. That decides nothing: of messages for which there is no room a check reads those. */
const mayHold = (text: string): boolean => {
  const said = folded(inOneForm(text))
  return [...HOLDS].some((word) => said.includes(word))
}

/** What a check reads of a chat where nobody else does (`ALONE`), the oldest first. What is from a phone has room of its own. */
function thatCount<T extends Heard>(words: readonly T[], names: (part: string) => boolean): T[] {
  return [true, false]
    .flatMap((phone) => {
      const newest = words.filter((one) => one.onPhone === phone).toSorted((a, b) => b.at - a.at)
      let [count, letters] = [0, 0]
      for (const { text } of newest) {
        letters += Math.min(text.length, ALONE.each)
        if (letters > ALONE.letters) break
        count++
      }
      // Of those before them first what names it.
      const [near, older] = [newest.slice(0, count), newest.slice(count)]
      const [named, others] = [true, false].map((is) => older.filter(({ text }) => names(text) === is))
      const held = [...(named ?? []), ...(others ?? []).filter(({ text }) => mayHold(text))]
      return [...near, ...held.slice(0, ALONE.older)]
    })
    .toSorted((a, b) => a.at - b.at)
}

/** Whether a kept file is there as it was kept, and no link or anything else in its place. */
function isItself(path: string, size: number): boolean {
  const found = lstatSync(path, { throwIfNoEntry: false })
  return found?.isFile() === true && found.size === size
}

/** Whether they wrote it in an app of theirs, where they may ask for something. */
const isWritten = ({ byVoice, onPhone }: Pick<OwnerWords, 'byVoice' | 'onPhone'>) => !byVoice && !onPhone

/** One message as a check reads it. */
const partOf = ({ at, text, to = '', onPhone = false }: Written & { onPhone?: boolean }): string => {
  const said = withoutSecrets(text).trim()
  return `(${clock(at)}) ${to}${onPhone ? asOnPhone(said) : said}`
}

/** The newest messages that fit, each whole, and when they wrote the newest of those that do not. */
function wholeOf<T extends Written>(words: readonly T[]): { parts: (T & { part: string })[]; unread: number } {
  const parts: (T & { part: string })[] = []
  let letters = 0
  for (const one of words.toSorted((a, b) => b.at - a.at)) {
    const part = partOf(one)
    letters += part.length
    if (letters > LETTERS_SINCE) return { parts, unread: one.at }
    parts.push({ ...one, part })
  }
  return { parts, unread: Number.NEGATIVE_INFINITY }
}

/** The parts that fit, the oldest first. */
const inOrder = (parts: readonly { at: number; part: string }[]): string =>
  parts
    .toSorted((a, b) => a.at - b.at)
    .map(({ part }) => part)
    .join('\n\n')

/** What they wrote, the oldest first, as much as fits (`fitting`). */
const wordsIn = (words: readonly Written[], from: number | null): string | null => {
  const parts = fitting(words, from)
  return parts && inOrder(parts)
}

/** What they said or wrote on a phone, in the same way. */
const heardIn = (words: readonly Heard[], from: number | null): string | null => {
  const parts = apart(words, from)
  return parts && inOrder(parts)
}

/** The words of the user that a check names, or none. */
function wordsOf(said: string): string {
  const { words } = (objectIn(said) ?? {}) as { words?: unknown }
  return typeof words === 'string' ? words : ''
}

/** The one object that an answer is, or `null`. */
function objectIn(said: string): Record<string, unknown> | null {
  const text = said.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')
  try {
    const read: unknown = JSON.parse(text)
    return typeof read !== 'object' || read === null || Array.isArray(read) ? null : (read as Record<string, unknown>)
  } catch {
    return null
  }
}

/**
 * What the check says. Only one answer, in the form that was asked for and with nothing around it: whatever else comes,
 * like an answer that was in the command itself, or two of them, is not sure.
 */
export function readCheck(said: string): BotCheck {
  const { says, why } = objectIn(said) ?? {}
  if (says !== 'yes' && says !== 'no' && says !== 'unsure') return unsure('The check gave no clear answer.')
  return { says, why: typeof why === 'string' ? withoutSecrets(why).trim().slice(0, 600) : '' }
}
