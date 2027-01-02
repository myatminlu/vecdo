import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  type Account,
  type Ask,
  asksIn,
  type DeciderAgent,
  type DeciderCouncil,
  type DeciderItem,
  type DeciderMode,
  type DeciderRun,
  DeciderTopic,
  type DeciderTrace,
  type Decision,
  type Family,
  isPaused,
  type LeftToYou,
  leftText,
  loginsByLeft,
  newTaskModel,
  percentLeft,
  RequestError,
  TOPIC_NAMES,
  type Tokens,
  type Turn,
  type TurnEvent,
} from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, TurnInput } from './adapter.ts'
import { isSameAsk } from './asked-again.ts'
import { noteDecided } from './asks.ts'
import { isOfUser, onlyLooking } from './decisions.ts'
import { nothingToDecide, notMerged } from './enough-words.ts'
import { cliMaintenance } from './install.ts'
import {
  ANSWERED_BEFORE,
  askedAbout,
  BEGUN_ASKED,
  DECIDER_CHALLENGE_INSTRUCTIONS,
  DECIDER_COMPARE_INSTRUCTIONS,
  DECIDER_INSTRUCTIONS,
  DECIDER_NEXT_INSTRUCTIONS,
  DECIDER_SAME_AGAIN,
  DECIDER_SKEPTIC_INSTRUCTIONS,
  type DeciderAnswer,
  type DeciderNextAnswer,
  deciderAdvises,
  deciderAnswered,
  deciderChallengeRequest,
  deciderCompared,
  deciderComparedNext,
  deciderCompareRequest,
  deciderCorrected,
  deciderGoesOn,
  deciderLearned,
  deciderLeaves,
  deciderLimit,
  deciderMerged,
  deciderMergedAnswer,
  deciderNextRequest,
  deciderNotNow,
  deciderNotYet,
  deciderNotYetAnswer,
  deciderRequest,
  deciderSkepticRequest,
  deciderWaits,
  inReplyTo,
  lessonOf,
  readDecider,
  readDeciderChallenge,
  readDeciderCompare,
  readDeciderNext,
  readDeciderSkeptic,
} from './instructions.ts'
import { withoutSecrets } from './masking.ts'
import type { Merged, Merging } from './merging.ts'
import { readItself } from './own-files.ts'
import { addedIn } from './reports.ts'
import { staysTheirs } from './stays-yours.ts'
import type { Store } from './store.ts'
import { askedIn } from './wakes.ts'

// The Decider answers the questions of agents the way the user would, so that work goes on without them: a question
// that waits, and what an agent asks or offers at the end of its turn. It runs in a clean session that may only look,
// like a reviewer. While it learns, it answers only for itself and compares with the user. Turned on, it answers by its
// own judgment when it is as sure as the user asked, in the words the user wants, and advises the user on the rest.

/** Never the Decider's, as the owner decided: production, deleting, money and access. */
const NEVER = new Set<DeciderTopic>(['release', 'data', 'money', 'access'])
/**
 * The rest the Decider decides by its own judgment, as sure as the user asked, as the owner decided on 2026-12-08: no
 * list of topics or words keeps it from how the product behaves or looks. With the answer the agent recommended, a
 * lower certainty is enough. What the user said is theirs, the Decider leaves to them by itself (`leave`).
 */
const AGREED_SURE = 60
/** How long it may think. */
const THINK_MS = 5 * 60_000
/** Of what the agent did before it asked. */
const COMMANDS = 10
const WORDS = 1_500
/** How many lessons of the user it reads each time. */
const LESSONS = 30
/** How often it goes on by itself in a chat before it waits for the user, and so does what goes on late (late-asks.ts). */
export const GOING_ON = 10
/** Whether the end of a turn asks the user something or offers what to do next. Only then the Decider reads it. */
const ASKS =
  /[?？]|\b(let me know|should i|shall i|do you want|would you like|next steps?|which one|your call)\b|လား|မလဲ|ရမလဲ/i
/** The end of what the agent said, where it asks. */
const END = 2_000
/** Below this, a council questions an answer before the Decider gives it itself. */
const VERY_SURE = 90
/** Why the user answers when the council could not question an answer. */
const UNQUESTIONED = 'the council could not question it.'
/** Why the user answers what they said that they want to choose themselves, and how the Decider reads that. */
const CHOOSES = 'you want to choose this yourself.'
const CHOOSES_NOTE = ' (the user said that they want to choose this one themselves)'

interface Thinking {
  run: AgentRun | null
  /** The turn that waits for it, which stops it when it is stopped. `null` when no turn waits, like after a turn. */
  turnId: string | null
  /** The turn it thinks about, for which what it uses counts. */
  about: string
  /** Its turn was stopped while it waited to run, so that it never starts. */
  stopped?: boolean
}

/** How often it looks whether Vecdo has updated the CLI it waits for. */
const CLI_READY_MS = 250

/** The whole answer of the agent, in the words it sent. `null` when it failed or took too long. */
type RunAgent = (input: TurnInput, job: Thinking) => Promise<string | null>

export class Decider {
  readonly #store: Store
  readonly #runAgent: RunAgent
  readonly #style: () => string
  #answer: (decisionId: string, answer: string) => void = () => {}
  #goOn: (after: Turn, text: string) => boolean = () => false
  #tellAgent: (after: Turn, text: string) => void = () => {}
  readonly #thinking = new Map<string, Thinking>()
  /** Running adapter calls, including council and comparison runs, each with the kind of agent that it runs. */
  readonly #activeRuns = new Map<Thinking, Family>()
  /** All it does now, which the engine waits for before it closes the database. */
  readonly #jobs = new Set<Promise<void>>()
  /**
   * The merges it decided that the engine verifies now, by its run: in which chat, for a question the turn that waits,
   * and what stops it.
   */
  readonly #merges = new Map<string, { chatId: string; turnId: string | null; stop: AbortController }>()
  #merging: Merging | null = null
  #closed = false
  /** The day it last told the user about its limit, once a day is enough. */
  #toldLimit = ''
  readonly #pictureAt: ((picture: { id: string; name: string }) => string) | null

  /**
   * `style`: how the user wants to be talked to, which its words follow, like in Burmese. `pictureAt`: where the kept
   * copy of a picture of a choice is, which the Decider looks at.
   */
  constructor(
    store: Store,
    adapters: Record<Family, AgentAdapter>,
    {
      style = () => '',
      pictureAt = null,
      dataDir = null,
    }: {
      style?: () => string
      pictureAt?: ((picture: { id: string; name: string }) => string) | null
      dataDir?: string | null
    } = {},
  ) {
    this.#store = store
    this.#pictureAt = pictureAt
    this.#runAgent = async (input, job) => {
      const { family } = input.account
      if (family !== 'echo' && dataDir) {
        // An update of its CLI that began meanwhile is waited for, like a turn does, instead of leaving the question
        // to the user because of it.
        const gone = () => this.#closed || job.stopped === true
        while (cliMaintenance(dataDir, family) && !gone()) await sleep(CLI_READY_MS)
        if (gone() || cliMaintenance(dataDir, family)) return null
      }
      this.#activeRuns.set(job, family)
      return run(adapters[input.account.family], input, job, (used) =>
        store.recordUsage({
          turnId: job.about,
          accountId: input.account.id,
          model: input.model,
          kind: 'decider',
          ...used,
        }),
      ).finally(() => this.#activeRuns.delete(job))
    }
    this.#style = style
  }

  /**
   * Whether it runs an agent of this kind now, for an update of that CLI, which waits for it. What it only waits for,
   * like the CI of GitHub before a merge, runs no CLI and holds no update up.
   */
  runs(family: Family): boolean {
    return [...this.#activeRuns.values()].includes(family)
  }

  /** How it answers a question. The decisions own the waiting agents, and they call `answered` back. */
  useAnswer(answer: (decisionId: string, answer: string) => void): void {
    this.#answer = answer
  }

  /** How it goes on after a turn, in the place of the user, and whether that began. The runner owns the turns. */
  useGoOn(goOn: (after: Turn, text: string) => boolean): void {
    this.#goOn = goOn
  }

  /** How it tells an agent what the user wanted instead, as a message of the user. */
  useTell(tell: (after: Turn, text: string) => void): void {
    this.#tellAgent = tell
  }

  /** How a merge that it decided is verified and done, when the user allowed it to merge. */
  useMerging(merging: Merging): void {
    this.#merging = merging
  }

  /**
   * What the user says of an answer: `up`, they would have chosen it; `down`, they would not. It counts like an answer of
   * the user, so the Decider answers that kind less by itself after a `down`. When the agent already went on with the
   * answer, it hears what the user wanted instead.
   */
  rate(id: string, rating: 'up' | 'down', wanted: string | null, why: string | null): DeciderRun {
    const run = this.#store.getDeciderRun(id)
    if (run.answer === null) throw new RequestError('invalid', 'The Decider gave no answer here')
    const decided = run.status === 'decided'
    const learned =
      decided && run.userAnswer === null
        ? {
            agreed: rating === 'up',
            userAnswer: rating === 'up' ? run.answer : wanted,
            items:
              run.items?.map((item) =>
                item.leftToUser === null && item.agreed === null ? { ...item, agreed: rating === 'up' } : item,
              ) ?? null,
          }
        : {}
    const rated = this.#store.changeDeciderRun(id, {
      ...{ rating, wanted: rating === 'down' ? wanted : null, why, ratedAt: Date.now() },
      ...learned,
    })
    const asked = run.decisionId
      ? this.#store.getDecision(run.decisionId).title
      : (run.items?.map(({ ask }) => ask).join('; ') ?? 'what the agent asked at the end')
    // What the user wanted, and why, is what it learns most from, in this project.
    if (rating === 'down' && (wanted || why)) {
      const text = lessonOf(asked, run.kind === 'next' ? 'its answers' : run.answer, wanted, why)
      this.#store.addLesson({ id: randomUUID(), projectId: this.#store.projectOf(run.chatId), text, runId: id })
    }
    // The agent went on with the Decider's answer, so it hears what the user wanted instead.
    const turn = this.#store.findTurn(run.turnId)
    if (decided && rating === 'down' && wanted && turn) this.#tellAgent(turn, deciderCorrected(asked, wanted, why))
    return rated
  }

  /** After an agent has asked a question that waits for the user. */
  consider(turn: Turn, decision: Decision): void {
    if (decision.category !== 'question') return
    const started = this.#start('question', turn, decision.accountId, decision.id)
    if (!started) return
    const { id, mode, job, by } = started
    // Turned on, the user hears of the question only if the Decider leaves it to them.
    if (mode === 'on') this.#store.setDeciding(decision.id, true)
    this.#finish(id, decision.id, this.#think(id, mode, turn, decision, job, by), () => {
      if (mode === 'on') this.#store.setDeciding(decision.id, false)
    })
  }

  /** After a turn has ended. When the agent asks or offers what to do next, the Decider answers it. */
  next(ended: Turn): void {
    const { mode } = this.#store.getSettings().decider
    if (mode === 'off' || ended.status !== 'finished' || !ended.result) return
    if (!ASKS.test(ended.result.slice(-END))) return
    if (this.#store.listDecisions({ status: 'waiting', chatId: ended.chatId }).length > 0) return
    if (mode === 'on') {
      const turns = this.#turnsOf(ended.chatId)
      const alone = turns.slice(turns.findLastIndex((turn) => !this.#isAlone(turn)) + 1)
      const streak = alone.filter(({ byDecider }) => byDecider).length
      if (streak >= GOING_ON) {
        this.#tell(ended.id, deciderWaits(streak), true)
        return
      }
      const before = turns.at(-2)
      if (ended.byDecider && before?.result === ended.result) {
        this.#tell(ended.id, DECIDER_SAME_AGAIN, true)
        return
      }
    }
    const started = this.#start('next', ended, ended.accountId, null)
    if (!started) return
    this.#finish(started.id, ended.id, this.#thinkNext(started.id, started.mode, ended, started.job, started.by))
  }

  /** After the user has written in a chat. When the Decider had answered the end of the turn before, it learns. */
  heard(turn: Turn): void {
    // What it was about to merge is the user's now.
    for (const merge of this.#merges.values())
      if (merge.chatId === turn.chatId) merge.stop.abort('You wrote in the chat meanwhile, so the merge is yours.')
    const before = this.#turnsOf(turn.chatId)
      .filter(({ id }) => id !== turn.id)
      .at(-1)
    const [last] = this.#store.listDeciderRuns({ chatId: turn.chatId, limit: 1 })
    if (!before || last?.kind !== 'next' || last.turnId !== before.id || last.userAnswer !== null) return
    // When it went on itself, the user did not answer what it answered.
    if (last.status !== 'advised' && last.status !== 'thinking') return
    this.#store.changeDeciderRun(last.id, { userAnswer: turn.text })
    if (last.status === 'advised') this.#compare(last.id, turn)
  }

  /**
   * The user stopped the work in a chat (enough.ts), for good or as `how` says: it merges nothing there, and what it still
   * thinks about is no use.
   */
  ended(chatId: string, how?: 'pause'): void {
    for (const merge of this.#merges.values()) if (merge.chatId === chatId) merge.stop.abort(notMerged({ how }))
    for (const job of this.#thinking.values()) {
      if (job.turnId !== null || this.#store.findTurn(job.about)?.chatId !== chatId) continue
      job.stopped = true
      job.run?.stop()
    }
  }

  /** Whether it is about to merge the pull request of a chat, once the engine has proven that all of it is green. */
  isMerging(chatId: string): boolean {
    return [...this.#merges.values()].some((merge) => merge.chatId === chatId)
  }

  /** After a question was answered. When it was the user, the Decider learns how far it would have agreed. */
  answered(decision: Decision): void {
    // Its own answer, or the one Vecdo gave because nobody answered in time, or Vecdo Bot, are not the user's.
    // Nor one from a terminal, whose key every program of the user outside a guard can read (`devices.ts`).
    if (!isOfUser(decision) || decision.answer === null) return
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
    for (const job of this.#thinking.values()) {
      if (job.turnId !== turnId) continue
      job.stopped = true
      job.run?.stop()
    }
    for (const merge of this.#merges.values())
      if (merge.turnId === turnId) merge.stop.abort('The task was stopped before it was merged.')
  }

  /** Ends all thinking, when the engine closes, and waits until nothing writes any more. */
  async close(): Promise<void> {
    this.#closed = true
    for (const job of this.#thinking.values()) job.run?.stop()
    for (const job of this.#activeRuns.keys()) job.run?.stop()
    for (const merge of this.#merges.values()) merge.stop.abort('Vecdo stopped before it merged.')
    await Promise.allSettled([...this.#jobs])
  }

  /**
   * Merges the pull request of the task, as it decided and the user allowed: the engine verifies everything first, and
   * merges only when all of it is green. `still` says why it may no longer merge, else `null`. A question holds up its
   * turn, which a stop then stops too.
   */
  async #merge(turn: Turn, runId: string, kind: DeciderRun['kind'], still: () => string | null): Promise<Merged> {
    if (!this.#merging || this.#closed) return { kind: 'other' }
    const stop = new AbortController()
    this.#merges.set(runId, { chatId: turn.chatId, turnId: kind === 'question' ? turn.id : null, stop })
    try {
      return await this.#merging.merge(turn, runId, { still, signal: stop.signal })
    } finally {
      this.#merges.delete(runId)
    }
  }

  /** Keeps track of a job, so that closing waits for it. */
  #track(job: Promise<void>): void {
    this.#jobs.add(job)
    void job.finally(() => this.#jobs.delete(job))
  }

  /** Records that it thinks, or why it does not. `null` when it does not think. */
  #start(kind: DeciderRun['kind'], turn: Turn, accountId: string, decisionId: string | null) {
    const { mode, dailyMax } = this.#store.getSettings().decider
    if (mode === 'off' || this.#closed) return null
    const by = this.#thinker(turn, accountId)
    const account = this.#store.getAccount(by.accountId)
    const { model } = by
    const id = randomUUID()
    const record = (status: DeciderRun['status'], leftToUser: string | null) =>
      this.#store.addDeciderRun({
        ...{ id, chatId: turn.chatId, turnId: turn.id, kind, decisionId, mode, status },
        ...{ topic: null, answer: null, confidence: null, reason: null, leftToUser, trace: null, items: null },
        ...{ council: null, merge: null },
        ...{ userAnswer: null, agreed: null, accountId: account.id, model, decidedAt: null },
      })
    // A key costs money for every message, and the user did not ask to pay for the Decider.
    if (account.kind === 'key') {
      record('skipped', 'The agent works with an API key, which costs money.')
      return null
    }
    const today = startOfDay()
    if (dailyMax !== null && this.#store.countDeciderRuns(today) >= dailyMax) {
      record('skipped', `It made its ${dailyMax} decisions for today.`)
      const day = new Date(today).toDateString()
      if (this.#toldLimit !== day) this.#store.append(turn, { type: 'notice', text: deciderLimit(dailyMax) })
      this.#toldLimit = day
      return null
    }
    record('thinking', null)
    // A question holds its turn up. The end of a turn holds up nothing, so the end of that turn does not stop it.
    const job: Thinking = { run: null, turnId: kind === 'question' ? turn.id : null, about: turn.id }
    this.#thinking.set(id, job)
    return { id, mode, job, by }
  }

  /**
   * Who thinks: the agent the user chose for the Decider, else the one that asked. When the chosen one has nothing left
   * of its plan for the model, or is paused, the one that asked, which the user chose for the task.
   */
  #thinker(turn: Turn, accountId: string): DeciderAgent {
    const asked = { accountId, model: this.#store.findTurn(turn.id)?.model ?? turn.model }
    const { thinker } = this.#store.getSettings().decider
    const chosen = thinker && this.#store.listAccounts().find(({ id }) => id === thinker.accountId)
    if (!thinker || !chosen || chosen.kind === 'key' || isPaused(chosen)) return asked
    const limits = chosen.info?.limits ?? []
    return limits.length > 0 && percentLeft(limits, thinker.model) === 0 ? asked : thinker
  }

  /** Keeps a failure, and lets go of the run. */
  #finish(id: string, about: string, thinking: Promise<void>, after = () => {}): void {
    const done = thinking
      .catch((error) => {
        console.error(`The Decider could not think about ${about}`, error)
        this.#store.changeDeciderRun(id, {
          status: 'failed',
          leftToUser: 'Something went wrong.',
          decidedAt: Date.now(),
        })
      })
      .finally(() => {
        this.#thinking.delete(id)
        after()
      })
      .catch((error) => console.error(`What the Decider thought about ${about} could not be kept`, error))
    this.#track(done)
  }

  /** The input of a run in a clean session that may only look. */
  #input(
    turn: Turn,
    by: DeciderAgent,
    instructions: string,
    text: string,
    attachments: TurnInput['attachments'] = [],
  ): TurnInput {
    const { workspaceId, createdAt } = this.#store.getChat(turn.chatId)
    const cwd = this.#store.getWorkspace(workspaceId).path
    return {
      ...{ account: this.#store.getAccount(by.accountId), model: by.model, effort: null, key: null, session: null },
      ...{ instructions, withoutConversation: '', attachments, text },
      ...{
        cwd,
        writable: [],
        readOnly: true,
        skills: { user: null, project: null, builtin: null, off: [] },
        hub: null,
      },
      // A clean session, like a reviewer's: no servers, not even those the CLIs connect to themselves.
      direct: [],
      useTool: async () => ({ allowed: false, message: 'The Decider may only look.' }),
      ask: async () => 'Do not ask. Decide yourself and say in your answer what you assumed.',
      permit: onlyLooking(cwd, 'The Decider may only look.', createdAt),
      log: () => {},
    }
  }

  /** What the user asked for in a turn, with what they wrote while it ran, without their passwords and keys. */
  #asked(turn: Turn): string {
    const started = this.#store.findTurn(turn.id) ?? turn
    // The words of a wake-up are Vecdo's, with tasks quoted in them: what the user wrote before it is what counts.
    const { turn: own, begun } = askedIn(this.#store, started)
    const added = addedIn(this.#store.readTurn(turn.id))
    const asked = [...(own ? [inReplyTo(this.#store.quoteOf(own.id), 1_000) + askedAbout(own)] : []), ...added].join(
      '\n\nThen the user wrote:\n',
    )
    const all = begun ? [asked, BEGUN_ASKED[begun]].filter(Boolean).join('\n\n') : asked
    return withoutSecrets(this.#store.quoted(turn.chatId, all))
  }

  async #think(
    id: string,
    mode: DeciderMode,
    turn: Turn,
    decision: Decision,
    job: Thinking,
    by: DeciderAgent,
  ): Promise<void> {
    const { depth, sure } = this.#store.getSettings().decider
    const before = withoutSecrets(this.#store.quoted(turn.chatId, workSoFar(this.#store.readTurn(turn.id))))
    const pictureAt = this.#pictureAt
    const text = deciderRequest(
      decision,
      decision.multiple,
      this.#asked(turn),
      before,
      this.#lessons(turn.chatId),
      this.#style(),
      this.#mayMerge(turn.chatId),
      pictureAt ?? undefined,
    )
    // The pictures of the choices, as the user sees them, so that the model sees them too.
    const pictures = pictureAt
      ? decision.options.flatMap(({ picture }) =>
          picture
            ? [{ name: picture.name, mediaType: picture.mediaType, size: picture.size, path: pictureAt(picture) }]
            : [],
        )
      : []
    const input = this.#input(turn, by, DECIDER_INSTRUCTIONS, text, pictures)
    const words = await this.#runAgent(input, job)
    const read = words === null ? null : readDecider(words)
    let now = this.#store.getDecision(decision.id)
    if (!read) {
      const left = words === null ? 'It did not finish.' : 'It found no answer.'
      this.#store.changeDeciderRun(id, { status: 'failed', leftToUser: left, decidedAt: Date.now() })
      return
    }
    const answer = asOption(read.answer, decision)
    const topic = DeciderTopic.safeParse(read.topic).data ?? 'other'
    const trace = traceOf(read, input.cwd)
    // The agent marked the option it recommends; the Decider found its answer on its own.
    const recommended = decision.options.find(({ label }) => /\(recommended\)/i.test(label))?.label
    const agrees = recommended !== undefined && sameAnswer(answer, recommended, decision) === true
    const leave = read.leave ?? this.#keptMerge(turn, topic, read.merges)
    let left = mode === 'on' ? this.#leftToUser(topic, read.confidence, trace.evidence, sure, leave) : null
    const byAgreement =
      left !== null && !leave && agrees && this.#agreesEnough(topic, read.confidence, trace.evidence, sure)
    if (byAgreement) left = null
    // Something big is questioned first, or everything when it thinks deeply, and what the council leaves open goes
    // to the user.
    let council: DeciderCouncil | null = null
    const questioned = depth === 'deep' || (depth === 'adaptive' && isBig(answer, read.confidence, trace, decision))
    if (mode === 'on' && left === null && questioned) {
      council = await this.#council(
        turn,
        by,
        this.#asked(turn),
        [{ ask: decision.title, answer, reason: read.reason }],
        trace.evidence.map(({ claim }) => claim),
        { decision, answer, text, job },
      )
      left = council.verdict
    }
    let decides = mode === 'on' && left === null && this.#store.getDecision(decision.id).status === 'waiting'
    // A merge it decided, as the user allowed: the engine verifies everything first, and merges only when all is green.
    let merged: Merged = { kind: 'other' }
    if (decides && topic === 'merge' && read.merges && this.#mayMerge(turn.chatId)) {
      const still = () =>
        this.#store.getDecision(decision.id).status === 'waiting' ? null : 'The question was answered meanwhile.'
      merged = await this.#merge(turn, id, 'question', still)
      if (merged.kind === 'left') {
        left = merged.why
        decides = false
      }
    }
    // Answered only because the agent recommended it too, it does not answer the kind by itself yet.
    if (decides && !byAgreement) this.#learned(topic, turn.id)
    // The user may have answered while it thought, or while a merge was verified.
    now = this.#store.getDecision(decision.id)
    const user = now.status === 'answered' && isOfUser(now) ? now.answer : null
    const agreed = user === null ? null : sameAnswer(answer, user, decision)
    this.#store.changeDeciderRun(id, {
      ...{ status: decides ? 'decided' : 'advised', topic, answer, confidence: read.confidence },
      ...{ reason: read.reason || null, leftToUser: left, trace, council, decidedAt: Date.now() },
      ...(user === null ? {} : { userAnswer: user, agreed }),
    })
    if (user !== null) {
      if (mode === 'learn') this.#tell(turn.id, deciderCompared(answer, agreed))
      return
    }
    if (now.status !== 'waiting') return // dropped, or answered by Vecdo after waiting too long
    if (decides) {
      // What was merged, or what to fix first, is on the card of the merge too.
      if (merged.kind !== 'fix') this.#tell(turn.id, deciderAnswered(answer, read.reason, byAgreement))
      const said =
        merged.kind === 'merged'
          ? deciderMergedAnswer(merged.merge)
          : merged.kind === 'fix'
            ? deciderNotYetAnswer(merged.why, merged.work)
            : answer
      this.#answer(decision.id, said)
    } else if (mode === 'on') {
      const named = { text: answer, options: optionsIn(answer, decision) ?? [] }
      this.#tellLeft(turn.id, deciderAdvises(decision, named, read.reason, read.confidence, left ?? ''))
    }
    // While it learns, the user answers first, so that its answer does not sway theirs.
  }

  async #thinkNext(id: string, mode: DeciderMode, ended: Turn, job: Thinking, by: DeciderAgent): Promise<void> {
    const { depth, sure } = this.#store.getSettings().decider
    // What the agent left to the user in its status, which the Decider names, so that the user can reply to it there.
    // Only what asks them: a note under it is nothing to decide, here as in the Decision Box.
    const asks = asksIn(ended.result)
    const points = asks.map(({ text }) => text)
    // What it answered already, so that the agent is not started again and again for the same.
    const earlier = mode === 'on' ? this.#answeredBefore(ended) : []
    const worked = this.#store.readTurn(ended.id).some(({ type }) => type === 'tool.started')
    const text = deciderNextRequest(
      this.#asked(ended),
      withoutSecrets(ended.result ?? ''),
      this.#lessons(ended.chatId),
      this.#style(),
      this.#mayMerge(ended.chatId),
      asks.map((one) => withoutSecrets(one.text) + (one.theirs ? CHOOSES_NOTE : '')),
      earlier,
    )
    const input = this.#input(ended, by, DECIDER_NEXT_INSTRUCTIONS, text)
    const words = await this.#runAgent(input, job)
    // Stopped by the user meanwhile, also only for now (enough.ts).
    const stop = () => this.#store.stopOf(ended.chatId)
    const before = stop()
    if (before) {
      this.#store.changeDeciderRun(id, { status: 'skipped', leftToUser: nothingToDecide(before), items: [] })
      return
    }
    const read = words === null ? null : readDeciderNext(words)
    if (!read) {
      const left = words === null ? 'It did not finish.' : 'It found no answer.'
      this.#store.changeDeciderRun(id, { status: 'failed', leftToUser: left, decidedAt: Date.now() })
      return
    }
    if (read.length === 0) {
      this.#store.changeDeciderRun(id, { status: 'skipped', leftToUser: 'The agent asked nothing.', items: [] })
      return
    }
    const verifies = this.#mayMerge(ended.chatId)
    const chooses = chosenByThem(asks, read)
    /** The places of those that were left to the user before, and are shown to them already. */
    const shown = new Set<number>()
    let items: DeciderItem[] = read.map(({ merges, point, again, ...item }, n) => {
      const topic = DeciderTopic.safeParse(item.topic).data ?? 'other'
      const evidence = item.evidence.map(({ claim, source }) => ({ claim, source, checked: found(input.cwd, source) }))
      const named = point === null ? null : (points[point - 1] ?? null)
      const pull = point === null ? undefined : asks[point - 1]?.pull
      const leave = item.leave ?? this.#keptMerge(ended, topic, merges) ?? (chooses.has(n) ? CHOOSES : null)
      let left = mode === 'on' ? this.#leftToUser(topic, item.confidence, evidence, sure, leave) : null
      let unsure = left !== null && !this.#isTheirs(topic, leave)
      // What was left to the user stays theirs however often and in whatever words it is asked. What it answered is not
      // answered again where nothing was done since, but for a merge, which the engine verifies anew each time.
      const before =
        (again === null ? undefined : earlier[again - 1]) ??
        earlier.find((one) => (one.leftToUser !== null || !worked) && isSameAsk(one, { ask: item.ask, point: named }))
      if (before && before.leftToUser !== null) shown.add(n)
      // Also where it would only doubt now: what is theirs does not go on without them for that (late-asks.ts).
      const wasTheirs = before !== undefined && before.leftToUser !== null && !before.unsure
      if (before && (left === null || (unsure && wasTheirs))) {
        const merging = topic === 'merge' && merges && verifies
        left = before.leftToUser ?? (item.now && !merging ? ANSWERED_BEFORE : null)
        unsure = before.unsure === true
      }
      const why = unsure ? { unsure } : {}
      const about = pull ? { pull } : {}
      return { ...item, topic, evidence, leftToUser: left, ...why, user: null, agreed: null, point: named, ...about }
    })
    // What it would do itself and is big is questioned first, all together. Thinking deeply, all of it.
    let council: DeciderCouncil | null = null
    const big = items.filter(
      (item) =>
        item.leftToUser === null &&
        (depth === 'deep' || (depth === 'adaptive' && (item.topic === 'merge' || item.confidence < VERY_SURE))),
    )
    if (mode === 'on' && big.length > 0) {
      const claims = big.flatMap((item) => item.evidence.map(({ claim }) => ({ claim, item: items.indexOf(item) + 1 })))
      council = await this.#council(
        ended,
        by,
        this.#asked(ended),
        big.map((item) => ({ ...item, item: items.indexOf(item) + 1 })),
        claims,
        null,
      )
      const said = council
      const left = (n: number): Pick<DeciderItem, 'leftToUser' | 'unsure'> => {
        const why = said.verdict === UNQUESTIONED ? UNQUESTIONED : openFor(said, n)
        // What only the user can answer is theirs. All else that it finds is a doubt of its own.
        return { leftToUser: why, ...(why !== null && !onlyTheyKnow(said, n) ? { unsure: true } : {}) }
      }
      items = items.map((item, n) => (big.includes(item) ? { ...item, ...left(n + 1) } : item))
    }
    // A merge it decided, as the user allowed: the engine verifies everything first, and merges only when all is green.
    // What is to be fixed first goes to the agent, and it decides again at the end of that turn.
    let work = ''
    const merging = items.findIndex(
      (item, n) => mode === 'on' && item.leftToUser === null && item.topic === 'merge' && read[n]?.merges === true,
    )
    if (merging >= 0 && verifies) {
      const still = () => {
        const stopped = stop()
        if (stopped) return notMerged(stopped)
        const latest = this.#store.getChat(ended.chatId).lastTurn
        return latest?.id === ended.id && latest.status !== 'running'
          ? null
          : 'You wrote in the chat meanwhile, so the merge is yours.'
      }
      const merged = await this.#merge(ended, id, 'next', still)
      if (merged.kind === 'fix') work = merged.work
      items = items.map((item, n) => {
        if (n !== merging) return item
        if (merged.kind === 'merged') return { ...item, answer: deciderMerged(merged.merge), reason: '', now: true }
        if (merged.kind === 'fix') return { ...item, answer: deciderNotYet(merged.why), reason: '', now: true }
        return merged.kind === 'left' ? { ...item, leftToUser: merged.why } : item
      })
    }
    const decided = items.filter(({ leftToUser }) => leftToUser === null)
    if (mode === 'on') for (const topic of new Set(decided.map((item) => item.topic))) this.#learned(topic, ended.id)
    const message = deciderGoesOn(items, work)
    // Only when nobody has written in the chat meanwhile, and nothing runs in it.
    const latest = this.#store.getChat(ended.chatId).lastTurn
    const isThere = !this.#closed && latest?.id === ended.id && latest.status !== 'running' && !stop()
    // An agent that has nothing to do now would only ask the rest once more.
    const goesOn = mode === 'on' && isThere && decided.some(({ now }) => now !== false)
    this.#store.changeDeciderRun(id, {
      ...{ status: goesOn ? 'decided' : 'advised', items, answer: message, council, decidedAt: Date.now() },
      leftToUser: decided.length === items.length ? null : 'Some of it is for the user.',
    })
    const run = this.#store.getDeciderRun(id)
    if (mode === 'learn') {
      // The user replied while it thought.
      if (run.userAnswer !== null) {
        const reply = this.#turnsOf(ended.chatId).find(({ text: said }) => said === run.userAnswer)
        if (reply) this.#compare(id, reply)
      }
      return
    }
    const left = items.filter(({ leftToUser }) => leftToUser !== null)
    const isNew = items.some(({ leftToUser }, n) => leftToUser !== null && !shown.has(n))
    // Not when the user wrote while it thought: they answered it themselves, and a card under their reply would ask again.
    // While the work goes on, the card that asks the same already stays the one that asks.
    if (run.userAnswer === null && !stop()) {
      if (isThere && !goesOn && decided.length > 0) this.#tell(ended.id, deciderNotNow(decided))
      if (left.length > 0 && (!goesOn || isNew)) this.#tellLeft(ended.id, deciderLeaves(left, goesOn))
    }
    if (!goesOn || !this.#goOn(ended, message)) return
    // What stood on their list since the task went on without them (late-asks.ts) is answered by that.
    const isIn = ({ text }: Ask) => decided.some((item) => isSameAsk(item, { ask: text, point: text }))
    noteDecided(this.#store, ended.chatId, asks.filter(isIn))
  }

  /** Whether nobody wrote what a turn began with: the Decider went on, or Vecdo, because nobody answered (late-asks.ts). */
  #isAlone({ id, byDecider }: Turn): boolean {
    return byDecider || this.#store.begunByVecdo(id) === 'wentOn'
  }

  /**
   * What it answered or left to the user at the end of the turns before this one, since anybody but itself last wrote in
   * the chat, the oldest first and each once, as it said it last. With what they wrote everything is new.
   */
  #answeredBefore(ended: Turn): DeciderItem[] {
    const turns = this.#turnsOf(ended.chatId)
    const before = turns.slice(
      0,
      turns.findIndex(({ id }) => id === ended.id),
    )
    const since = this.#isAlone(ended) ? before.findLastIndex((turn) => !this.#isAlone(turn)) : before.length
    const those = new Set(before.slice(Math.max(0, since)).map(({ id }) => id))
    const answered: DeciderItem[] = []
    for (const { kind, turnId, items } of this.#store.listDeciderRuns({ chatId: ended.chatId }).toReversed()) {
      if (kind !== 'next' || !those.has(turnId)) continue
      for (const item of items ?? []) {
        const at = answered.findIndex((one) => isSameAsk(one, item))
        if (at < 0) answered.push(item)
        else answered[at] = item
      }
    }
    return answered
  }

  /**
   * Questions an answer before the Decider gives it itself: questioners from the side of the answer, against it and of
   * the user, a doubter that checks the claims without seeing the answer, and for a question that waits, a second opinion
   * that does not see it either. Another agent only when the user allows it, never with a key.
   */
  async #council(
    turn: Turn,
    by: DeciderAgent,
    asked: string,
    answers: { ask: string; answer: string; reason: string; item?: number }[],
    claims: (string | { claim: string; item: number })[],
    second: { decision: Decision; answer: string; text: string; job: Thinking } | null,
  ): Promise<DeciderCouncil> {
    const other = this.#second(by)
    // A stop of the turn that waits stops them too.
    const run = async (instructions: string, text: string, who: DeciderAgent = by) => {
      const input = this.#input(turn, who, instructions, text)
      const key = randomUUID()
      const job: Thinking = { run: null, turnId: second?.job.turnId ?? null, about: turn.id }
      this.#thinking.set(key, job)
      try {
        return await this.#runAgent(input, job)
      } finally {
        this.#thinking.delete(key)
      }
    }
    const listed = claims.map((claim) => (typeof claim === 'string' ? { claim, item: null } : claim))
    const [challenged, checked, opinion] = await Promise.all([
      run(DECIDER_CHALLENGE_INSTRUCTIONS, deciderChallengeRequest(asked, answers)),
      listed.length === 0
        ? Promise.resolve(null)
        : run(
            DECIDER_SKEPTIC_INSTRUCTIONS,
            deciderSkepticRequest(listed.map(({ claim }) => claim)),
            other ?? undefined,
          ),
      second ? run(DECIDER_INSTRUCTIONS, second.text, other ?? undefined) : Promise.resolve(null),
    ])
    const questions = (challenged === null ? null : readDeciderChallenge(challenged)) ?? []
    const found = (checked === null ? null : readDeciderSkeptic(checked, listed.length)) ?? []
    const checks = listed.map(({ claim, item }, n) => ({
      claim,
      item,
      holds: found[n]?.holds ?? null,
      how: found[n]?.how ?? '',
    }))
    const theirs = opinion === null ? null : readDecider(opinion)
    const secondAnswer = theirs && second ? asOption(theirs.answer, second.decision) : null
    const council: DeciderCouncil = {
      second: second
        ? {
            ...{ accountId: (other ?? by).accountId, model: (other ?? by).model, answer: secondAnswer },
            agreed: secondAnswer === null ? null : sameAnswer(second.answer, secondAnswer, second.decision),
          }
        : null,
      questions: questions.map((q) => ({ ...q, item: answers.length > 1 || answers[0]?.item ? q.item : null })),
      checks,
      verdict: null,
    }
    // A council that could not question it does not let the Decider answer itself.
    const failed =
      challenged === null || readDeciderChallenge(challenged) === null || (listed.length > 0 && found.length === 0)
    const silent = second !== null && secondAnswer === null
    if (failed || silent) return { ...council, verdict: UNQUESTIONED }
    return { ...council, verdict: openFor(council, null) }
  }

  /**
   * Who gives the second opinion and checks the claims: the agent the user chose for it, else, when the user allows
   * other agents, the login of another family with the most left. `null`: the one who thinks. Never a key.
   */
  #second(by: DeciderAgent): DeciderAgent | null {
    const { decider, defaults } = this.#store.getSettings()
    const chosen = decider.second
    const usable = (account: Account) =>
      account.id === chosen?.accountId && account.kind === 'login' && !isPaused(account)
    if (chosen && this.#store.listAccounts().some(usable)) return chosen
    if (!decider.otherAgents) return null
    const own = this.#store.getAccount(by.accountId)
    const accounts = this.#store.listAccounts()
    for (const family of ['claude', 'codex', 'antigravity'] as const) {
      if (family === own.family) continue
      const [best] = loginsByLeft(accounts, family, null)
      const model = best && newTaskModel(best, defaults)
      if (best && model) return { accountId: best.id, model: model.model }
    }
    return null
  }

  /** Compares what the Decider answered at the end of a turn with the reply of the user, to learn. */
  #compare(id: string, reply: Turn): void {
    const run = this.#store.getDeciderRun(id)
    const items = run.items ?? []
    if (items.length === 0) return
    const text = deciderCompareRequest(items, withoutSecrets(this.#store.quoted(reply.chatId, reply.text)))
    const ended = this.#store.findTurn(run.turnId)
    if (!ended) return
    const input = this.#input(ended, { accountId: run.accountId, model: run.model }, DECIDER_COMPARE_INSTRUCTIONS, text)
    const job: Thinking = { run: null, turnId: null, about: ended.id }
    const comparing = this.#runAgent(input, job)
      .then((words) => {
        const compared = words === null ? null : readDeciderCompare(words, items.length)
        if (!compared) return
        const learned = items.map((item, n) => ({
          ...item,
          user: compared[n]?.user ?? null,
          agreed: compared[n]?.same ?? null,
        }))
        const known = learned.filter(({ agreed }) => agreed !== null)
        const agreed = known.length === 0 ? null : known.every(({ agreed: same }) => same)
        this.#store.changeDeciderRun(id, { items: learned, agreed })
        if (run.mode === 'learn') this.#tell(reply.id, deciderComparedNext(learned))
      })
      .catch((error) => console.error(`The Decider could not compare ${id}`, error))
    this.#track(comparing)
  }

  /** Why the user answers, `null` when the Decider may. */
  #leftToUser(
    topic: DeciderTopic,
    confidence: number,
    evidence: DeciderTrace['evidence'],
    sure: number,
    leave: string | null = null,
  ): string | null {
    const theirs = this.#isTheirs(topic, leave)
    if (theirs) return theirs
    if (confidence < sure) return `it is ${confidence}% sure, and you asked for ${sure}%.`
    if (evidence.length === 0) return 'it gave no reasons that can be checked.'
    if (evidence.some(({ checked }) => checked === false)) return 'not all of its reasons could be found.'
    return null
  }

  /** Why only the user answers, however sure it is. `null`: it may, once it is. */
  #isTheirs(topic: DeciderTopic, leave: string | null): string | null {
    if (NEVER.has(topic)) return 'production, deleting, money and access are always yours.'
    if (this.#store.topicStates().find((state) => state.topic === topic)?.paused)
      return 'you asked it to leave this kind of question to you.'
    // The user said or decided that this one is theirs, which the Decider judged itself.
    return leave
  }

  /**
   * Whether it answers because the agent recommended the same answer that it found on its own, with reasons that could
   * be checked: two that agree go on, also before it has learned the kind of question, and also about how the product
   * behaves. Never about production, deleting, money and access, merging, a kind the user paused, or something risky.
   */
  #agreesEnough(topic: DeciderTopic, confidence: number, evidence: DeciderTrace['evidence'], sure: number): boolean {
    // A merge needs as much certainty as the user asked for, as the owner decided on 2026-12-10.
    if (NEVER.has(topic) || topic === 'merge') return false
    if (this.#store.topicStates().find((state) => state.topic === topic)?.paused) return false
    if (evidence.length === 0 || evidence.some(({ checked }) => checked === false)) return false
    return confidence >= Math.min(sure, AGREED_SURE)
  }

  /** Whether the user allowed it to merge the pull request of this task into the main branch. */
  #mayMerge(chatId: string): boolean {
    if (this.#merging === null || !this.#store.getSettings().decider.merge) return false
    return staysTheirs(this.#store, chatId, ['merge']) === null
  }

  /** Why a merge is not its own to decide, whatever it is sure of: the user keeps it for themselves there. */
  #keptMerge({ chatId }: Pick<Turn, 'chatId'>, topic: DeciderTopic, merges: boolean): string | null {
    return topic === 'merge' || merges ? staysTheirs(this.#store, chatId, ['merge']) : null
  }

  /** What the user taught the Decider for the project of a chat, the newest first, without passwords and keys. */
  #lessons(chatId: string): string[] {
    return this.#store.listLessons(this.#store.projectOf(chatId), LESSONS).map(({ text }) => withoutSecrets(text))
  }

  /** Tells the user once when it answers a kind of question by itself from now on. */
  #learned(topic: DeciderTopic, turnId: string): void {
    if (!this.#store.markEarned(topic)) return
    this.#tell(turnId, deciderLearned(TOPIC_NAMES[topic]))
  }

  /** The turns of a chat, the oldest first. */
  #turnsOf(chatId: string): Turn[] {
    const { workspaceId } = this.#store.getChat(chatId)
    return this.#store.listTurns(workspaceId).filter((turn) => turn.chatId === chatId)
  }

  /** A note for the user in the chat. `needsYou`: it asks them to act, like when the Decider waits for them. */
  #tell(turnId: string, text: string, needsYou = false): void {
    const turn = this.#store.findTurn(turnId)
    if (turn) this.#store.append(turn, { type: 'notice', text, ...(needsYou ? { needsYou } : {}) })
  }

  /** What the Decider leaves to the user, which the chat shows open with everything they need to decide. */
  #tellLeft(turnId: string, left: LeftToYou): void {
    const turn = this.#store.findTurn(turnId)
    if (turn) this.#store.append(turn, { type: 'notice', text: leftText(left), left })
  }
}

/** Runs an agent that only answers, and gives its words. What it used goes to `used`. */
export async function run(
  adapter: AgentAdapter,
  input: TurnInput,
  job: { run: AgentRun | null },
  used: (usage: { tokens: Tokens; usd: number | null }) => void,
): Promise<string | null> {
  let text = ''
  const timer = setTimeout(() => job.run?.stop(), THINK_MS)
  try {
    job.run = adapter.run(input)
    for await (const event of job.run.events) {
      if (event.type === 'usage') used(event)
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
    .flatMap((event) =>
      event.type === 'tool.started'
        ? [`- ${event.title.replace(/\s+/g, ' ').slice(0, 200)}`]
        : event.type === 'skill.used'
          ? [`- the skill ${event.name}`]
          : [],
    )
    .slice(-COMMANDS)
  const words = events.flatMap((event) => (event.type === 'text.delta' ? [event.text] : [])).join('')
  const said = words.length > WORDS ? `… ${words.slice(-WORDS)}` : words
  return [commands.length > 0 ? `It ran:\n${commands.join('\n')}` : '', said.trim() && `It said:\n${said.trim()}`]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Whether an answer is big enough for a council: it cannot be undone, the Decider is not very sure, or it differs from
 * what the agent recommended.
 */
function isBig(answer: string, confidence: number, trace: DeciderTrace, decision: Decision): boolean {
  const chosen = trace.options.find(({ label }) => plain(label) === plain(answer))
  const recommended = decision.options.filter((option) => option.recommended).map(({ label }) => label)
  const differs = recommended.length > 0 && !recommended.some((label) => plain(label) === plain(answer))
  return chosen?.reversible === false || confidence < VERY_SURE || differs
}

/**
 * Why the council leaves something to the user: a second opinion that differs, a claim that does not hold, or a question
 * that only the user can answer. For one thing of the end of a turn with `item`, `null` for all. `null` when nothing.
 */
function openFor(council: DeciderCouncil, item: number | null): string | null {
  if (item === null && council.second?.agreed === false)
    return `a second opinion answered differently: ${council.second.answer}.`
  const wrong = aboutItem(council.checks, item).find(({ holds }) => holds === false)
  if (wrong) return `a claim did not hold when it was checked: ${wrong.claim}`
  const open = onlyTheyKnow(council, item)
  return open ? `only you can answer this: ${open.question}` : null
}

const aboutItem = <T extends { item: number | null }>(list: readonly T[], item: number | null): T[] =>
  list.filter((entry) => item === null || entry.item === null || entry.item === item)

/** A question of the council about it that nobody but the user can answer. */
const onlyTheyKnow = (council: DeciderCouncil, item: number | null) =>
  aboutItem(council.questions, item).find(({ open }) => open)

/**
 * The places of what the user said that they want to choose themselves, as the agent marked it (`theirs`). Where the
 * Decider names none of what it answers as that one, each that it names as no point may be it.
 */
function chosenByThem(asks: readonly Ask[], read: readonly DeciderNextAnswer[]): ReadonlySet<number> {
  const theirs = asks.filter((ask) => ask.theirs)
  const isIt = ({ ask, point }: DeciderNextAnswer, { text }: Ask) => {
    const named = point === null ? null : (asks[point - 1]?.text ?? null)
    return isSameAsk({ ask, point: named }, { ask: text, point: text })
  }
  const isMissing = theirs.some((ask) => !read.some((item) => isIt(item, ask)))
  return new Set(
    read.flatMap((item, n) =>
      theirs.some((ask) => isIt(item, ask)) || (isMissing && !asks[(item.point ?? 0) - 1]) ? [n] : [],
    ),
  )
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
const DAILY_MEMORY = /\bmemory\/(\d{4}-\d{2}-\d{2}\.md)\b/

/**
 * Whether the file and line that a source names exist in the workspace, like "src/app.ts:12". A note counts when it is
 * there. `null` for anything else, like what the user said, which Vecdo cannot look up.
 */
export function found(cwd: string, source: string): boolean | null {
  const daily = DAILY_MEMORY.exec(source)
  if (daily?.[1]) return existsSync(join(cwd, '.context', 'project', 'memory', daily[1]))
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
  // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
  const text = readItself(path, { limit: 64 * 1024 * 1024, follow: true })
  if (!text) return false
  const line = Number(place[2] ?? 0)
  return line === 0 || text.toString('utf8').split('\n').length >= line
}

/** Midnight of today, in the time of this computer. */
function startOfDay(): number {
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}
