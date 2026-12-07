import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import {
  type DeciderMode,
  type DeciderRun,
  DeciderTopic,
  type DeciderTrace,
  type Decision,
  type Family,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, TurnInput } from './adapter.ts'
import {
  askedAbout,
  DECIDER_INSTRUCTIONS,
  type DeciderAnswer,
  deciderAdvises,
  deciderAnswered,
  deciderCompared,
  deciderLimit,
  deciderRequest,
  readDecider,
} from './instructions.ts'
import { withoutSecrets } from './masking.ts'
import { concernsOf } from './policy.ts'
import { addedIn } from './reports.ts'
import type { Store } from './store.ts'

// The Decider answers the questions of agents the way the user would, so that work goes on without them. It runs in a
// clean session that may only look, like a reviewer. While it learns, it answers only for itself and compares with the
// user. Turned on, it answers the kinds of questions it has learned from the user, and advises the user on the others.

/** Never the Decider's, as the owner decided: production, deleting, money and access. */
const NEVER = new Set<DeciderTopic>(['release', 'data', 'money', 'access'])
/** How the product behaves and looks belongs to the user. */
const THEIRS = new Set<DeciderTopic>(['scope', 'taste'])
/** Before it answers a kind of question itself, the user has answered that many, and that share like the Decider. */
const EARNED = { total: 20, share: 0.9 }
/** Less sure than this, it leaves the question to the user. */
const SURE = 80
/** A question about one of these is left to the user, whatever topic the Decider sees in it. */
const RISKY =
  /\b(deploy\w*|production|prod|publish\w*|release|delete\w*|drop|wipe|truncate|force[- ]push|reset --hard|rm -rf|pay|payments?|price|pricing|billing|charge\w*|credits?|subscriptions?|api[ _-]?keys?|tokens?|passwords?|secrets?|licen[cs]e)\b/i
/** How long it may think. */
const THINK_MS = 5 * 60_000
/** Of what the agent did before it asked. */
const COMMANDS = 10
const WORDS = 1_500

interface Thinking {
  run: AgentRun | null
  turnId: string
}

/** The whole answer of the agent, in the words it sent. `null` when it failed or took too long. */
type RunAgent = (input: TurnInput, job: Thinking) => Promise<string | null>

export class Decider {
  readonly #store: Store
  readonly #runAgent: RunAgent
  readonly #learns: number
  #answer: (decisionId: string, answer: string) => void = () => {}
  readonly #thinking = new Map<string, Thinking>()
  /** The day it last told the user about its limit, once a day is enough. */
  #toldLimit = ''

  constructor(store: Store, adapters: Record<Family, AgentAdapter>, { learns = EARNED.total } = {}) {
    this.#store = store
    this.#runAgent = (input, job) => run(adapters[input.account.family], input, job)
    this.#learns = learns
  }

  /** How it answers a question. The decisions own the waiting agents, and they call `answered` back. */
  useAnswer(answer: (decisionId: string, answer: string) => void): void {
    this.#answer = answer
  }

  /** After an agent has asked a question that waits for the user. */
  consider(turn: Turn, decision: Decision): void {
    const { mode, dailyMax } = this.#store.getSettings().decider
    if (mode === 'off' || decision.category !== 'question') return
    const account = this.#store.getAccount(decision.accountId)
    const model = this.#store.findTurn(turn.id)?.model ?? turn.model
    const id = randomUUID()
    const record = (status: DeciderRun['status'], leftToUser: string | null) =>
      this.#store.addDeciderRun({
        ...{ id, chatId: turn.chatId, turnId: turn.id, decisionId: decision.id, mode, status },
        ...{ topic: null, answer: null, confidence: null, reason: null, leftToUser, trace: null },
        ...{ userAnswer: null, agreed: null, accountId: account.id, model, decidedAt: null },
      })
    // A key costs money for every message, and the user did not ask to pay for the Decider.
    if (account.kind === 'key') return void record('skipped', 'The agent works with an API key, which costs money.')
    const today = startOfDay()
    if (dailyMax !== null && this.#store.countDeciderRuns(today) >= dailyMax) {
      record('skipped', `It made its ${dailyMax} decisions for today.`)
      const day = new Date(today).toDateString()
      if (this.#toldLimit !== day) this.#store.append(turn, { type: 'notice', text: deciderLimit(dailyMax) })
      this.#toldLimit = day
      return
    }
    record('thinking', null)
    // Turned on, the user hears of the question only if the Decider leaves it to them.
    if (mode === 'on') this.#store.setDeciding(decision.id, true)
    const job: Thinking = { run: null, turnId: turn.id }
    this.#thinking.set(id, job)
    this.#think(id, mode, turn, decision, job)
      .catch((error) => {
        console.error(`The Decider could not think about ${decision.id}`, error)
        this.#store.changeDeciderRun(id, {
          status: 'failed',
          leftToUser: 'Something went wrong.',
          decidedAt: Date.now(),
        })
      })
      .finally(() => {
        this.#thinking.delete(id)
        if (mode === 'on') this.#store.setDeciding(decision.id, false)
      })
  }

  /** After a question was answered. When it was the user, the Decider learns how far it would have agreed. */
  answered(decision: Decision): void {
    // Its own answer, or the one Vecdo gave because nobody answered in time, are not the user's.
    if (decision.byDecider || decision.byVecdo || decision.answer === null) return
    for (const run of this.#store.listDeciderRuns({ decisionId: decision.id })) {
      if (run.status === 'skipped' || run.userAnswer !== null) continue
      const agreed = run.answer === null ? null : sameAnswer(run.answer, decision.answer, decision)
      this.#store.changeDeciderRun(run.id, { userAnswer: decision.answer, agreed })
      // Still thinking: it tells the user when it is done.
      if (run.mode === 'learn' && run.answer !== null) this.#tell(run.turnId, deciderCompared(run.answer, agreed))
    }
  }

  /** The turn was stopped, so nobody waits for an answer any more. */
  cancel(turnId: string): void {
    for (const job of this.#thinking.values()) if (job.turnId === turnId) job.run?.stop()
  }

  /** Ends all thinking, when the engine closes. */
  close(): void {
    for (const job of this.#thinking.values()) job.run?.stop()
  }

  async #think(id: string, mode: DeciderMode, turn: Turn, decision: Decision, job: Thinking): Promise<void> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const cwd = this.#store.getWorkspace(workspaceId).path
    const started = this.#store.findTurn(turn.id) ?? turn
    const events = this.#store.readTurn(turn.id)
    const asked = [askedAbout(started), ...addedIn(events)].join('\n\nThen the user wrote:\n')
    const account = this.#store.getAccount(decision.accountId)
    const words = await this.#runAgent(
      {
        ...{ account, model: started.model, effort: null, key: null, session: null },
        ...{ instructions: DECIDER_INSTRUCTIONS, withoutConversation: '', attachments: [] },
        text: deciderRequest(decision, decision.multiple, withoutSecrets(asked), withoutSecrets(workSoFar(events))),
        ...{ cwd, writable: [], readOnly: true, skills: { user: null, project: null }, hub: null },
        ask: async () => 'Do not ask. Decide yourself and say in your answer what you assumed.',
        permit: async (command: string) =>
          concernsOf(command, cwd).length === 0
            ? { allowed: true }
            : { allowed: false, message: 'The Decider may only look.' },
        log: () => {},
      },
      job,
    )
    const read = words === null ? null : readDecider(words)
    const now = this.#store.getDecision(decision.id)
    if (!read) {
      const left = words === null ? 'It did not finish.' : 'It found no answer.'
      this.#store.changeDeciderRun(id, { status: 'failed', leftToUser: left, decidedAt: Date.now() })
      return
    }
    const answer = asOption(read.answer, decision)
    const topic = DeciderTopic.safeParse(read.topic).data ?? 'other'
    const trace = traceOf(read, cwd)
    const left = mode === 'on' ? this.#leftToUser(decision, topic, read.confidence, trace) : null
    const decides = mode === 'on' && left === null && now.status === 'waiting'
    const user = now.status === 'answered' && !now.byDecider && !now.byVecdo ? now.answer : null
    const agreed = user === null ? null : sameAnswer(answer, user, decision)
    this.#store.changeDeciderRun(id, {
      ...{ status: decides ? 'decided' : 'advised', topic, answer, confidence: read.confidence },
      ...{ reason: read.reason || null, leftToUser: left, trace, decidedAt: Date.now() },
      ...(user === null ? {} : { userAnswer: user, agreed }),
    })
    if (user !== null) {
      if (mode === 'learn') this.#tell(turn.id, deciderCompared(answer, agreed))
      return
    }
    if (now.status !== 'waiting') return // dropped, or answered by Vecdo after waiting too long
    if (decides) {
      this.#tell(turn.id, deciderAnswered(answer, read.reason))
      this.#answer(decision.id, answer)
    } else if (mode === 'on') {
      this.#tell(turn.id, deciderAdvises(answer, read.reason, left ?? ''))
    }
    // While it learns, the user answers first, so that its answer does not sway theirs.
  }

  /** Why the user answers, `null` when the Decider may. */
  #leftToUser(decision: Decision, topic: DeciderTopic, confidence: number, trace: DeciderTrace): string | null {
    if (NEVER.has(topic)) return 'production, deleting, money and access are always yours.'
    if (THEIRS.has(topic)) return 'how the product behaves and looks is yours.'
    const words = [decision.title, decision.detail ?? '', ...decision.options.map(({ label }) => label)].join(' ')
    if (RISKY.test(words)) return 'it is about something that may be hard to undo or may cost money.'
    if (confidence < SURE) return 'it is not sure enough.'
    if (trace.evidence.length === 0) return 'it gave no reasons that can be checked.'
    if (trace.evidence.some(({ checked }) => checked === false)) return 'not all of its reasons could be found.'
    const { agreed = 0, total = 0 } = this.#store.agreementByTopic().get(topic) ?? {}
    if (total < this.#learns || agreed < total * EARNED.share)
      return `it has not learned this kind of question from you yet (the same answer ${agreed} of ${total} times).`
    return null
  }

  #tell(turnId: string, text: string): void {
    const turn = this.#store.findTurn(turnId)
    if (turn) this.#store.append(turn, { type: 'notice', text })
  }
}

/** Runs an agent that only answers, and gives its words. */
async function run(adapter: AgentAdapter, input: TurnInput, job: Thinking): Promise<string | null> {
  let text = ''
  const timer = setTimeout(() => job.run?.stop(), THINK_MS)
  try {
    job.run = adapter.run(input)
    for await (const event of job.run.events) {
      if (event.type === 'text.delta') text += event.text
      if (event.type === 'turn.finished') return text
      if (event.type === 'turn.failed') return null
    }
    return null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    job.run = null
  }
}

/** What the agent did in this turn before it asked: its last commands and words. */
export function workSoFar(events: TurnEvent[]): string {
  const commands = events
    .flatMap((event) => (event.type === 'tool.started' ? [`- ${event.title.replace(/\s+/g, ' ').slice(0, 200)}`] : []))
    .slice(-COMMANDS)
  const words = events.flatMap((event) => (event.type === 'text.delta' ? [event.text] : [])).join('')
  const said = words.length > WORDS ? `… ${words.slice(-WORDS)}` : words
  return [commands.length > 0 ? `It ran:\n${commands.join('\n')}` : '', said.trim() && `It said:\n${said.trim()}`]
    .filter(Boolean)
    .join('\n\n')
}

/** The label without the mark of the recommended option, to compare. */
const plain = (label: string) =>
  label
    .replace(/\(recommended\)/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** The options an answer names, exactly as the agent wrote them. `null` when it names none: words of its own. */
function optionsIn(answer: string, decision: Decision): string[] | null {
  if (decision.options.length === 0) return null
  const parts = decision.multiple ? answer.split(',') : [answer]
  const labels = parts.map((part) => decision.options.find(({ label }) => plain(label) === plain(part))?.label)
  return labels.every((label) => label !== undefined) ? (labels as string[]) : null
}

/** The answer with options named exactly as the agent wrote them, so that the agent knows them. */
export function asOption(answer: string, decision: Decision): string {
  return optionsIn(answer, decision)?.join(', ') ?? answer
}

/** Whether two answers are the same. `null` when one is in words of its own and they differ, which cannot be told. */
export function sameAnswer(one: string, other: string, decision: Decision): boolean | null {
  const [a, b] = [optionsIn(one, decision), optionsIn(other, decision)]
  if (a && b) return a.length === b.length && a.every((label) => b.includes(label))
  if (plain(one) === plain(other)) return true
  return null
}

/** The deliberation, with what Vecdo found of the files and lines it names. */
function traceOf(read: DeciderAnswer, cwd: string): DeciderTrace {
  return {
    problem: read.problem,
    options: read.options,
    evidence: read.evidence.map(({ claim, source }) => ({ claim, source, checked: found(cwd, source) })),
    ...{ assumptions: read.assumptions, questions: read.questions, tripwire: read.tripwire },
  }
}

const NOTES = /\b(brief|progress|conversation|decisions|tasks|memory|rules)\.md\b/

/**
 * Whether the file and line that a source names exist in the workspace, like "src/app.ts:12". A note counts when it is
 * there. `null` for anything else, like what the user said, which Vecdo cannot look up.
 */
export function found(cwd: string, source: string): boolean | null {
  const note = NOTES.exec(source)?.[0]
  if (note && !/[/\\]/.test(source.split(/\s/)[0] ?? '')) {
    const folder = ['decisions.md', 'tasks.md', 'memory.md', 'rules.md'].includes(note) ? 'project' : 'task'
    return existsSync(join(cwd, '.context', folder, note))
  }
  // Also the folders of routes in Next.js, like app/(home)/page.tsx and app/[id]/page.tsx.
  const place = /^`?([\w./@()[\]-]+\.\w+)`?(?:[:#]L?(\d+)(?:-\d+)?)?/.exec(source.trim())
  if (!place?.[1]) return null
  const path = resolve(cwd, place[1])
  const inside = relative(cwd, path)
  if (inside.startsWith('..') || isAbsolute(inside)) return false
  try {
    if (!statSync(path).isFile()) return false
  } catch {
    return false
  }
  const line = Number(place[2] ?? 0)
  return line === 0 || readFileSync(path, 'utf8').split('\n').length >= line
}

/** Midnight of today, in the time of this computer. */
function startOfDay(): number {
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}
