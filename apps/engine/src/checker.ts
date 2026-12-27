import { mkdirSync } from 'node:fs'
import { type BotCheck, type Decision, type Family, type Turn, writerOf } from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, TurnInput } from './adapter.ts'
import { filesText, type Script } from './bot-scripts.ts'
import { run } from './decider.ts'
import { cliMaintenance } from './install.ts'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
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
  type RuleTold,
  untrusted,
  WIDENS_INSTRUCTIONS,
  widensText,
} from './vecdo-bot-words.ts'
import { whoseWords } from './whose-words.ts'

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
  Partial<Pick<Decision, 'turnId'>>

type Works = Extract<ReturnType<typeof botWorker>, { model: string }>

/** Something that the user wrote, and when. */
interface Written {
  at: number
  text: string
}

/** What the check says of something that the user may have asked for, and which message of theirs asks for it. */
export type AskedCheck = BotCheck & { from: string | null }

/** How many answers of an agent before a message of the user are looked at for words that are in it. */
const AGENTS = 5

interface Job {
  family: Family
  run: AgentRun | null
}

export class Checker {
  readonly #store: Store
  readonly #adapters: Record<Family, AgentAdapter>
  readonly #folder: string
  readonly #dataDir: string | null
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
    checkMs?: number | undefined
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#adapters = parts.adapters
    this.#folder = parts.folder
    this.#dataDir = parts.dataDir ?? null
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
   * without a question. `script`: all that it runs, where Vecdo cannot read that first. Never fails: what goes wrong is
   * unsure.
   */
  async check(
    turn: Turn,
    decision: ToCheck,
    stop: AbortSignal,
    rule: RuleTold | null = null,
    script: Script | null = null,
  ): Promise<BotCheck> {
    const worker = this.#worker(stop)
    if ('says' in worker) return worker
    // Of a task that another chat split off, the user may have said there what they want.
    const main = script && this.#store.getWorkspace(this.#store.getChat(decision.chatId).workspaceId).leadChatId
    const words = this.#words([turn.chatId, ...(main ? [main] : []), decision.chatId])
    if (!words.written) return unsure('You wrote nothing that it could be compared with.')
    return this.#ask(turn, worker, CHECKER_INSTRUCTIONS, this.#text(decision, words, rule, script), stop)
  }

  /**
   * Whether the user asked, in their own words, for exactly what would be done in their place (in-their-place.ts). It
   * sees these words, what they answered with them, and what would be done as the engine says it, and nothing of what the
   * agent read or why it wants it. A yes has to name the words that ask for it, which the engine finds in what they wrote.
   * `own` of a message: only what they may have asked for, where the words of an agent are in it (whose-words.ts).
   * `own`: the login of the task that wants it, for when Vecdo Bot has none. Never fails: what goes wrong is unsure.
   */
  async asked(
    turn: Turn,
    told: Omit<AskedTold, 'words' | 'heard'> & { words: (Written & { id: string; own?: string })[]; heard: Written[] },
    own: { accountId: string; model: string } | null = null,
  ): Promise<AskedCheck> {
    const { signal } = new AbortController()
    const worker = this.#worker(signal, own)
    if ('says' in worker) return { ...worker, from: null }
    const text = (words: Written[]) => wordsIn(words.map((one) => this.#store.quoted(turn.chatId, one)))
    const words = text(told.words)
    if (!words) return { ...unsure('You wrote nothing that it could be compared with.'), from: null }
    const given = askedText({ ...told, words, heard: text(told.heard) })
    let said = ''
    const check = await this.#ask(turn, worker, ASKED_INSTRUCTIONS, given, signal, (answer) => (said = answer))
    if (check.says !== 'yes') return { ...check, from: null }
    const asks = plainly(wordsOf(said))
    const from = told.words.findLast((one) => asks !== '' && plainly(one.own ?? one.text).includes(asks))
    if (!from) return { ...unsure('It did not say which words of yours ask for it.'), from: null }
    return { ...check, from: from.id }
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
    if ('problem' in worker) return unsure('There was no login to check it with.')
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
  ): Promise<BotCheck> {
    const { account, model } = worker
    const { family } = account
    const job: Job = { family, run: null }
    const input = this.#input(worker, instructions, text)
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
   * apart from it what they said to Talk: a model wrote that down, so it is no proof of what they asked for.
   */
  #words(chatIds: string[]): { written: string; heard: string } {
    const said = [...new Set(chatIds)].flatMap((id) =>
      this.#store.ownerWords(id, WORDS).map((word) => {
        const { shown } = whoseWords(typedBy(word), this.#store.saidBefore({ id: word.turnId, chatId: id }, AGENTS))
        return { ...word, text: this.#store.quoted(id, shown) }
      }),
    )
    const parts: { byVoice: boolean; part: string }[] = []
    let letters = 0
    for (const { at, text, byVoice } of said.toSorted((a, b) => b.at - a.at)) {
      const part = `(${clock(at)}) ${withoutSecrets(text).trim()}`
      letters += part.length
      if (letters > LETTERS && parts.length > 0) break
      parts.push({ byVoice, part: part.slice(0, LETTERS) })
    }
    const those = (voice: boolean) => parts.flatMap(({ byVoice, part }) => (byVoice === voice ? [part] : []))
    return {
      written: those(false).toReversed().join('\n\n'),
      heard: those(true).toReversed().join('\n\n'),
    }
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
      access,
      // Where Vecdo keeps nothing, its words only say why.
      backup: decision.backup?.kept ? decision.backup.text : null,
      outside: this.#store.outsideOf(decision.chatId)?.what ?? null,
      rule,
      script: script && {
        work: this.#work(decision, words.written),
        files: filesText(script),
        before: this.#before(decision),
      },
    })
  }

  #input({ account, model }: Works, instructions: string, text: string): TurnInput {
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

/** What they wrote, the oldest first, as much of the newest as fits. */
function wordsIn(words: readonly Written[]): string {
  const parts: string[] = []
  let letters = 0
  for (const { at, text } of words.toSorted((a, b) => b.at - a.at)) {
    const part = `(${clock(at)}) ${withoutSecrets(text).trim()}`
    letters += part.length
    if (letters > LETTERS && parts.length > 0) break
    parts.push(part.slice(0, LETTERS))
  }
  return parts.toReversed().join('\n\n')
}

/** Letters and digits alone, so that a quote is found also with other spaces, quotation marks or capitals. */
const plainly = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, '')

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
