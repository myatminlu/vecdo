import { mkdirSync } from 'node:fs'
import type { BotCheck, Decision, Family, Turn } from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, TurnInput } from './adapter.ts'
import { run } from './decider.ts'
import { cliMaintenance } from './install.ts'
import { withoutSecrets } from './masking.ts'
import type { Store } from './store.ts'
import { clock } from './vecdo-bot-board.ts'
import { botWorker, toldAccess } from './vecdo-bot-rules.ts'
import { CHECKER_INSTRUCTIONS, checkText, type RuleTold } from './vecdo-bot-words.ts'

// The independent check, as the owner decided on 2026-12-19 (R8): before what Vecdo Bot lets go on in a few cases, an
// agent in a clean session looks whether it is what the user asked for. It sees the words of the user, the exact command
// and what the engine knows, never what the task said nor why the bot would allow it: whoever fools one of the two has
// to fool the other with something else. It has no tool at all, and anything but a clear yes is a question to the user.

/** How long it may take, then nobody is sure. */
const CHECK_MS = 2 * 60_000
/** How much of what the user wrote it reads, of the chat of the bot and of the task: the newest. */
const WORDS = 12
const LETTERS = 8_000

const OVER = Symbol('over')

const unsure = (why: string): BotCheck => ({ says: 'unsure', why })

/** What is checked: a permission that was asked for, or what the engine would do itself for the user. */
type ToCheck = Pick<Decision, 'chatId' | 'category' | 'title' | 'detail' | 'also' | 'backup'>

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
   * without a question. Never fails: what goes wrong is unsure.
   */
  async check(turn: Turn, decision: ToCheck, stop: AbortSignal, rule: RuleTold | null = null): Promise<BotCheck> {
    const worker = botWorker(this.#store, { now: this.#now() })
    if (this.#closed || stop.aborted) return unsure('It was stopped.')
    if ('problem' in worker) return unsure('There was no login to check it with.')
    const words = this.#words(turn.chatId, decision.chatId)
    if (!words.written) return unsure('You wrote nothing that it could be compared with.')
    const { account, model } = worker
    const { family } = account
    if (this.#dataDir && family !== 'echo' && cliMaintenance(this.#dataDir, family))
      return unsure('The program that checks was being updated.')
    const job: Job = { family, run: null }
    const running = run(this.#adapters[family], this.#input(worker, this.#text(decision, words, rule)), job, (used) =>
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
      return said === null ? unsure('The check did not finish.') : readCheck(said)
    } catch (error) {
      console.error('The independent check failed', error)
      return unsure('The check failed.')
    } finally {
      clearTimeout(timer)
      stop.removeEventListener('abort', stopped)
    }
  }

  /**
   * What the user wrote themselves to the bot and in the task, the oldest first, as much as fits, and apart from it what
   * they said to Talk: a model wrote that down, so it is no proof of what they asked for.
   */
  #words(botChatId: string, chatId: string): { written: string; heard: string } {
    const said = [botChatId, chatId].flatMap((id) =>
      this.#store.ownerWords(id, WORDS).map((word) => ({ ...word, text: this.#store.quoted(id, word.text) })),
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

  #text(decision: ToCheck, words: { written: string; heard: string }, rule: RuleTold | null): string {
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
      backup: decision.backup?.text ?? null,
      outside: this.#store.outsideOf(decision.chatId)?.what ?? null,
      rule,
    })
  }

  #input({ account, model }: Extract<ReturnType<typeof botWorker>, { model: string }>, text: string): TurnInput {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 })
    const no = { allowed: false as const, message: 'You have no tools. Answer from what you were given.' }
    return {
      ...{ account, model, effort: null, key: null, session: null, text },
      ...{ instructions: CHECKER_INSTRUCTIONS, withoutConversation: '', attachments: [] },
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
 * What the check says. Only one answer, in the form that was asked for and with nothing around it: whatever else comes,
 * like an answer that was in the command itself, or two of them, is not sure.
 */
export function readCheck(said: string): BotCheck {
  const none = unsure('The check gave no clear answer.')
  const text = said.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1')
  try {
    const read: unknown = JSON.parse(text)
    if (typeof read !== 'object' || read === null || Array.isArray(read)) return none
    const { says, why } = read as Record<string, unknown>
    if (says !== 'yes' && says !== 'no' && says !== 'unsure') return none
    return { says, why: typeof why === 'string' ? withoutSecrets(why).trim().slice(0, 600) : '' }
  } catch {
    return none
  }
}
