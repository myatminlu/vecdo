import {
  type About,
  type ArtifactKind,
  type Attachment,
  type ChatEvent,
  type DeciderMerge,
  goesOnAt,
  type Job,
  type News,
  problemsIn,
  type ReviewOutcome,
  type SharedFolder,
  type TextChip,
  type ToolKind,
  TurnReviews,
  WorkClock,
} from '@vecdo/protocol'
import type { Member } from '../shell/lead.ts'
import type { FamilyLine } from './family.ts'

// What the chat of a task shows, from its stored events. No React here, so that tests can check it.

export interface ToolStep {
  id: string
  kind: ToolKind
  title: string
  /** `null` while it runs. */
  ok: boolean | null
}

export interface CheckStep {
  name: string
  command: string
  ok: boolean | null
  /** The end of what it printed, when it failed. */
  output: string
}

export interface ReviewStep {
  accountId: string
  ok: boolean | null
  findings: string
  /** A review of only what the agent changed for the problems that the review before found. */
  fixes?: boolean
  /** It ended without an answer, like at a limit or when it was stopped, so `ok` stays `null`. */
  unfinished?: boolean
  /** Of a review of the fixes: what it was not shown of what the review before found, which is left to the user. */
  unseen?: string
}

/** A message that the user wrote while the agent worked. `unread`: the turn ended before the agent took it in. */
export interface Added {
  id: string
  state: 'waiting' | 'read' | 'unread'
}

/** One thing in the chat, in the order it happened. */
export type Block =
  /** Message / User: what the user said. `added`: while the agent worked, and whether it has taken it in. */
  | {
      type: 'user'
      key: string
      text: string
      about: About | null
      at: number
      added?: Added
      /** The files that came with it. */
      attachments?: Attachment[]
      /** The folders that came with it, which its agent reads where they are. */
      folders?: SharedFolder[]
      /** Where its words name its files and folders, drawn as chips there. */
      chips?: TextChip[]
      /** Written by the Decider in the place of the user. */
      byDecider?: boolean
      /** Written by Vecdo, to go on after a limit or a shutdown while the user was away. */
      byVecdo?: boolean
      /** The words of an automation of the user, which Vecdo sent at one of its times. */
      byAutomation?: boolean
      /** What happened that started this run of an automation, from outside. */
      news?: News[]
    }
  /** What the agent said. It grows while the agent writes. */
  | { type: 'text'; key: string; text: string }
  /** Message / Activity: what the agent did between two things it said, with the checks and the review. */
  | { type: 'activity'; key: string; tools: ToolStep[]; checks: CheckStep[]; review: ReviewStep | null }
  /**
   * A skill that the agent used, on a line of its own where it first used it in an answer, with each use in that answer
   * and whether it worked, `null` while it runs.
   */
  | { type: 'skill'; key: string; name: string; uses: { id: string; ok: boolean | null }[] }
  /** A question or a permission that is answered, with the answer of the user or of the Decider. */
  | { type: 'answer'; key: string; decisionId: string; question: string; answer: string; at: number }
  /**
   * How long a turn worked, without the time it waited for the user, after it finished, and what became of the problems
   * that its reviews found (`ReviewOutcome`): fixed, `open` with what is `left` to the user, only `found`, or `skipped`
   * when nobody reviewed the change.
   */
  | ({ type: 'worked'; key: string; ms: number } & Partial<ReviewOutcome>)
  /** A page that the agent showed, which opens beside the chat. */
  | { type: 'artifact'; key: string; name: string; title: string; kind: ArtifactKind }
  /**
   * A merge that the Decider decided, where it began, with how it is now: the engine verifies it, and merges only when
   * everything is green.
   */
  | { type: 'merge'; key: string; runId: string; merge: DeciderMerge }
  /**
   * A file that the agent showed, like a screenshot of the app it tested, a video or a PDF, with the whole path of its
   * original, `null` in chats from before Vecdo kept it.
   */
  | { type: 'file'; key: string; file: Attachment; title: string | null; from: string | null }
  /** In a main chat: a line of one of its tasks, in the order it happened. */
  | { type: 'member'; key: string; line: FamilyLine }
  /** In a main chat: the tasks it split off at one time, with how each one is now. */
  | { type: 'split'; key: string; members: Member[] }
  /** Message / Note: a quiet line from Vecdo. */
  | {
      type: 'note'
      key: string
      note:
        | { kind: 'switched'; from: string; to: string; at: number }
        | { kind: 'notice'; text: string }
        | { kind: 'failed'; reason: string; message: string; ms?: number }
        | { kind: 'stopped'; by: 'user' | 'engine'; ms?: number }
        | { kind: 'undone' }
    }

const filesOf = ({
  attachments,
  folders,
  chips,
}: {
  attachments?: Attachment[]
  folders?: SharedFolder[]
  chips?: TextChip[]
}) => ({
  ...(attachments && attachments.length > 0 ? { attachments } : {}),
  ...(folders && folders.length > 0 ? { folders } : {}),
  ...(chips && chips.length > 0 ? { chips } : {}),
})

/** The blocks of a chat, from its events in the order of `seq`. */
export function transcript(events: ChatEvent[]): Block[] {
  const blocks: Block[] = []
  const questions = new Map<string, string>()
  const last = () => blocks.at(-1)
  const activity = (key: string) => {
    const block = last()
    if (block?.type === 'activity') return block
    const fresh: Extract<Block, { type: 'activity' }> = { type: 'activity', key, tools: [], checks: [], review: null }
    blocks.push(fresh)
    return fresh
  }
  const note = (key: string, value: Extract<Block, { type: 'note' }>['note']) =>
    blocks.push({ type: 'note', key, note: value })
  /** How long the turn has really worked, without the time it waited for the user. */
  const work = new WorkClock()
  /** The reviews of the running turn, and what became of what they found. */
  const reviews = new TurnReviews()
  const worked = () => {
    const ms = work.worked?.ms
    return ms === undefined ? {} : { ms }
  }
  /** Messages of the running turn that its agent has not taken in yet. */
  let waiting: Added[] = []
  /** The skills that the answer of the turn has used, by their names. */
  let skills = new Map<string, Extract<Block, { type: 'skill' }>>()
  /**
   * The review of the turn that runs, and the one of a pull request before a merge of the Decider, which may run beside
   * it. Each answers where it started, also when a question came between, like about money.
   */
  const reviewing: Record<'turn' | 'merge', ReviewStep | null> = { turn: null, merge: null }
  /** A review that has not answered when it can no longer, like when its turn or its merge has ended, did not finish. */
  const unanswered = (which: 'turn' | 'merge') => {
    const step = reviewing[which]
    if (step) step.unfinished = true
    reviewing[which] = null
  }
  const ended = () => {
    for (const added of waiting) added.state = 'unread'
    waiting = []
    // A use of a skill that never said whether it worked, like when the turn was stopped, counts as done.
    for (const line of skills.values()) for (const use of line.uses) use.ok ??= true
    unanswered('turn')
  }

  for (const { seq, at, event } of events) {
    const key = String(seq)
    work.add({ at, event })
    reviews.add(event)
    switch (event.type) {
      case 'turn.started':
        skills = new Map()
        unanswered('turn')
        blocks.push({
          ...{ type: 'user', key, text: event.text, about: event.about ?? null, at },
          ...(event.byDecider ? { byDecider: true } : {}),
          ...(event.byVecdo ? { byVecdo: true } : {}),
          ...(event.automationId ? { byAutomation: true } : {}),
          ...(event.news?.length ? { news: event.news } : {}),
          ...filesOf(event),
        })
        break
      case 'message.added': {
        const added: Added = { id: event.id, state: 'waiting' }
        waiting.push(added)
        blocks.push({ type: 'user', key, text: event.text, about: event.about ?? null, at, added, ...filesOf(event) })
        break
      }
      case 'message.read': {
        const added = waiting.find(({ id }) => id === event.id)
        if (added) added.state = 'read'
        waiting = waiting.filter((each) => each !== added)
        break
      }
      case 'turn.finished': {
        ended()
        const ms = work.worked?.ms
        if (ms !== undefined) blocks.push({ type: 'worked', key, ms, ...reviews.outcome })
        break
      }
      case 'text.delta': {
        const block = last()
        if (block?.type === 'text') block.text += event.text
        else if (event.text.trim()) blocks.push({ type: 'text', key, text: event.text })
        break
      }
      case 'tool.started':
        activity(key).tools.push({ id: event.id, kind: event.kind, title: event.title, ok: null })
        break
      case 'tool.finished': {
        const step = findLast(
          blocks,
          (block) => block.type === 'activity' && block.tools.some((t) => t.id === event.id),
        )
        const tool = step?.type === 'activity' ? step.tools.find((t) => t.id === event.id) : undefined
        if (tool) tool.ok = event.ok
        // The same command can have read a skill.
        for (const line of skills.values()) for (const use of line.uses) if (use.id === event.id) use.ok = event.ok
        break
      }
      case 'skill.used': {
        const use = { id: event.id, ok: null }
        const used = skills.get(event.name)
        if (used) used.uses.push(use)
        else {
          const line: Extract<Block, { type: 'skill' }> = { type: 'skill', key, name: event.name, uses: [use] }
          skills.set(event.name, line)
          blocks.push(line)
        }
        break
      }
      case 'check.started':
        activity(key).checks.push({ name: event.name, command: event.command, ok: null, output: '' })
        break
      case 'check.finished': {
        const block = activity(key)
        const check = block.checks.findLast((c) => c.name === event.name && c.ok === null)
        if (check) Object.assign(check, { ok: event.ok, output: event.output })
        else block.checks.push({ name: event.name, command: '', ok: event.ok, output: event.output })
        break
      }
      case 'review.started': {
        const which = event.merge ? 'merge' : 'turn'
        // One that starts after it, like for what the user wrote meanwhile, means that it answers no more.
        unanswered(which)
        const step: ReviewStep = {
          ...{ accountId: event.accountId, ok: null, findings: '' },
          ...(event.fixes ? { fixes: true } : {}),
        }
        activity(key).review = step
        reviewing[which] = step
        break
      }
      case 'review.finished': {
        const which = event.merge ? 'merge' : 'turn'
        const step = reviewing[which]
        const answer = { ok: event.ok, findings: event.findings, ...(event.unseen ? { unseen: event.unseen } : {}) }
        if (step) Object.assign(step, answer)
        else activity(key).review = { accountId: '', ...answer }
        reviewing[which] = null
        break
      }
      case 'decision.asked':
        questions.set(event.decisionId, event.title)
        break
      case 'decision.answered':
        blocks.push({
          ...{ type: 'answer', key, decisionId: event.decisionId },
          ...{ question: questions.get(event.decisionId) ?? '', answer: event.answer, at },
        })
        break
      case 'account.switched':
        note(key, { kind: 'switched', from: event.from, to: event.to, at })
        break
      case 'notice':
        note(key, { kind: 'notice', text: event.text })
        break
      case 'artifact':
        blocks.push({ type: 'artifact', key, name: event.name, title: event.title, kind: event.kind })
        break
      case 'merge': {
        // The review of a merge that could not run, that gave no answer or that was stopped did not finish.
        const review = event.merge.steps.find((step) => step.kind === 'review')
        if (event.merge.state !== 'checking' || (review && !['waiting', 'running'].includes(review.state)))
          unanswered('merge')
        // One card for each merge, where it began, which shows how it is now.
        const card = blocks.find((block) => block.type === 'merge' && block.runId === event.runId)
        if (card?.type === 'merge') card.merge = event.merge
        else blocks.push({ type: 'merge', key, runId: event.runId, merge: event.merge })
        break
      }
      case 'file.shown':
        blocks.push({ type: 'file', key, file: event.file, title: event.title, from: event.from ?? null })
        break
      case 'turn.waits':
        note(key, { kind: 'notice', text: goesOnAt(event.until) })
        break
      case 'turn.failed':
        ended()
        note(key, { kind: 'failed', reason: event.reason, message: event.message, ...worked() })
        break
      case 'turn.stopped':
        ended()
        note(key, { kind: 'stopped', by: event.by, ...worked() })
        break
      case 'turn.undone':
        note(key, { kind: 'undone' })
        break
      default:
        // session.started, cost and context.updated show nowhere in the chat.
        break
    }
  }
  return blocks
}

/**
 * What the agent of the running turn runs in the background, and whether the turn waits for it because the agent has
 * ended its answer. `null` when the last turn has ended or runs nothing in the background.
 */
export function jobsOf(events: ChatEvent[]): { jobs: Job[]; waiting: boolean } | null {
  let jobs: { jobs: Job[]; waiting: boolean } | null = null
  for (const { event } of events) {
    if (event.type === 'jobs')
      jobs = event.jobs.length > 0 || event.waiting ? { jobs: event.jobs, waiting: event.waiting } : null
    else if (['turn.started', 'turn.finished', 'turn.failed', 'turn.stopped'].includes(event.type)) jobs = null
  }
  return jobs
}

function findLast<T>(items: T[], test: (item: T) => boolean): T | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item !== undefined && test(item)) return item
  }
  return undefined
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** What the tools of one kind did, like "read 14 files" or "ran 3 commands". */
const TOOL_WORDS: Record<ToolKind, (count: number) => string> = {
  read: (count) => `read ${plural(count, 'file')}`,
  edit: (count) => `edited ${plural(count, 'file')}`,
  command: (count) => `ran ${plural(count, 'command')}`,
  search: (count) => `searched ${count === 1 ? 'once' : `${count} times`}`,
  web: (count) => `opened ${plural(count, 'page')}`,
  other: (count) => `used ${plural(count, 'tool')}`,
}

const ORDER: ToolKind[] = ['read', 'search', 'edit', 'command', 'web', 'other']

/**
 * The line of a skill that the agent used, like "Activated the skill code-review ×2", and its description when the user has
 * it, by its name or, for a skill of a plugin like "figma:figma-use", by the name after the plugin.
 */
export function skillLine(
  { name, uses }: Extract<Block, { type: 'skill' }>,
  skills: { name: string; description: string }[],
): {
  text: string
  before: string
  times: string | null
  description: string | null
  known: boolean
  failed: boolean
} {
  const own = name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : name
  const skill = skills.find((each) => each.name === name) ?? skills.find((each) => each.name === own)
  const running = uses.some(({ ok }) => ok === null)
  const failed = !running && uses.every(({ ok }) => ok === false)
  const before = `${running ? 'Activating' : failed ? 'Could not activate' : 'Activated'} the skill`
  const times = uses.length > 1 ? `×${uses.length}` : null
  const known = skill !== undefined
  return { text: `${before} ${name}`, before, times, description: skill?.description ?? null, known, failed }
}

/** "a", "a and b", "a, b and c". */
export function list(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

/**
 * The one line of an activity, like "Read 14 files and ran 3 commands (1 failed), then test passes". `name` gives the name
 * of the account that reviews.
 */
export function activityLine(
  { tools, checks, review }: Extract<Block, { type: 'activity' }>,
  name: (accountId: string) => string,
): string {
  const parts = ORDER.flatMap((kind) => {
    const count = tools.filter((tool) => tool.kind === kind).length
    return count ? [TOOL_WORDS[kind](count)] : []
  })
  const failed = tools.filter((tool) => tool.ok === false).length
  const sentences = [list(parts) + (failed ? ` (${failed} failed)` : '')]
  if (checks.length) {
    const names = list(checks.map((check) => check.name))
    const done = checks.every((check) => check.ok !== null)
    const failing = checks.filter((check) => check.ok === false).map((check) => check.name)
    sentences.push(
      !done
        ? `checking ${names}`
        : failing.length
          ? `${list(failing)} ${failing.length === 1 ? 'fails' : 'fail'}`
          : `${names} ${checks.length === 1 ? 'passes' : 'pass'}`,
    )
  }
  if (review?.fixes) {
    const who = name(review.accountId)
    // What it was not shown nobody looked at again.
    const unseen = review.unseen ? `, and ${plural(problemsIn(review.unseen), 'problem')} could not be shown to it` : ''
    sentences.push(
      review.ok === null
        ? review.unfinished
          ? `${who} did not finish checking the fixes`
          : `${who} checks the fixes`
        : review.ok
          ? `${who} checked the fixes, all fixed${unseen}`
          : `${who} checked the fixes and found ${plural(problemsIn(review.findings), 'problem')} left${unseen}`,
    )
  } else if (review) {
    const who = name(review.accountId)
    sentences.push(
      review.ok === null
        ? review.unfinished
          ? `${who} did not finish the review`
          : `${who} reviews the changes`
        : `${who} reviewed the changes${review.ok ? '' : ` and found ${plural(problemsIn(review.findings), 'problem')}`}`,
    )
  }
  const line = sentences.filter(Boolean).join(', then ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

/**
 * The line of the activity that the agent works on now: the step that runs, like "Editing order-summary.tsx", else the
 * check or the review that runs, else what it did so far.
 */
export function doingLine(block: Extract<Block, { type: 'activity' }>, name: (accountId: string) => string): string {
  const tool = block.tools.findLast((step) => step.ok === null)
  if (tool) {
    const verb = {
      command: 'Running',
      read: 'Reading',
      edit: 'Editing',
      search: 'Searching',
      web: 'Opening',
      other: 'Using',
    }
    return `${verb[tool.kind]} ${tool.title.split('\n')[0]}`
  }
  const check = block.checks.findLast((step) => step.ok === null)
  if (check) return `Checking ${check.name}`
  if (block.review?.ok === null && !block.review.unfinished)
    return `${name(block.review.accountId)} ${block.review.fixes ? 'checks the fixes' : 'reviews the changes'}`
  return activityLine(block, name)
}

/** What a step of an activity was, for its list when it is opened. */
export function stepLine(tool: ToolStep): string {
  const verb = { command: 'Ran', read: 'Read', edit: 'Edited', search: 'Searched', web: 'Opened', other: 'Used' }[
    tool.kind
  ]
  return `${verb} ${tool.title.split('\n')[0]}`
}

/** How long a turn works so far, to a tenth of a second: "20.0s", "13m, 20.0s", "1h, 2m, 15.3s". */
export function elapsed(ms: number): string {
  const tenths = Math.floor(Math.max(0, ms) / 100)
  const hours = Math.floor(tenths / 36_000)
  const minutes = Math.floor(tenths / 600) % 60
  const seconds = `${Math.floor(tenths / 10) % 60}.${tenths % 10}s`
  if (hours > 0) return `${hours}h, ${minutes}m, ${seconds}`
  return minutes > 0 ? `${minutes}m, ${seconds}` : seconds
}

/** How long a turn worked, in words: "45s", "3m 12s", "1h 2m". */
export function workedFor(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/**
 * A command without the folder of the task, which agents put in front of almost every command: "cd <folder>; npm test"
 * is "npm test", and "<folder>/apps/web" is "apps/web".
 */
export function withoutFolder(command: string, folder: string | null): string {
  if (!folder) return command
  const quoted = `(?:"${escaped(folder)}"|'${escaped(folder)}'|${escaped(folder)})`
  return command
    .replace(new RegExp(`^cd ${quoted}\\s*(?:;|&&)\\s*`), '')
    .replace(new RegExp(`${quoted}/`, 'g'), '')
    .replace(new RegExp(`(^|[\\s"'=])${quoted}(?=[\\s"';]|$)`, 'g'), '$1.')
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** An answer of the user to a question or a permission. */
export type AnswerBlock = Extract<Block, { type: 'answer' }>

/** What the chat shows: its blocks, with answers that follow each other in one card. */
export type Shown = Block | { type: 'answers'; key: string; answers: AnswerBlock[] }

/**
 * Answers that follow each other, like those to the questions an agent asked at once, become one card, as the owner
 * chose on 2026-12-08. `alone`: an answer that keeps its own look, like one of the Decider.
 */
export function withAnswersTogether(blocks: Block[], alone: (block: AnswerBlock) => boolean): Shown[] {
  const shown: Shown[] = []
  for (const block of blocks) {
    const last = shown.at(-1)
    if (block.type === 'answer' && !alone(block)) {
      if (last?.type === 'answers') {
        last.answers.push(block)
        continue
      }
      if (last?.type === 'answer' && !alone(last)) {
        shown[shown.length - 1] = { type: 'answers', key: last.key, answers: [last, block] }
        continue
      }
    }
    shown.push(block)
  }
  return shown
}

/** An answer without the mark of the option the agent recommended, and whether it had it. */
export function answerWords(answer: string): { words: string; recommended: boolean } {
  const words = answer.replace(/\s*\(recommended\)\s*$/i, '')
  return { words, recommended: words !== answer }
}

/** Like "7:06 pm", or "7:06 – 7:09 pm" for a while. */
export function timesOf(first: number, last: number): string {
  const [from, to] = [timeOfDay(first), timeOfDay(last)]
  if (from === to) return from
  const [fromTime, fromHalf] = from.split(' ')
  const [toTime, toHalf] = to.split(' ')
  return fromHalf === toHalf ? `${fromTime} – ${toTime} ${toHalf}` : `${from} – ${to}`
}

// Made once: a new one for each time shown took a tenth of a millisecond, for every message of a long chat.
const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

/** Like "1:20 pm". */
export const timeOfDay = (at: number) => TIME.format(at).toLowerCase()

/** How long a message counts as sent "Just now". */
export const JUST_NOW_MS = 60_000

/** Like "Just now", "1:20 pm" today, or "Dec 5, 1:20 pm" on another day. */
export function sentAt(at: number, now = Date.now()): string {
  if (now - at < JUST_NOW_MS) return 'Just now'
  const date = new Date(at)
  if (date.toDateString() === new Date(now).toDateString()) return timeOfDay(at)
  return `${DAY.format(date)}, ${timeOfDay(at)}`
}

/** The checks of the last turn, for the tool panel: those after the last message of the user. */
export function lastChecks(blocks: Block[]): CheckStep[] {
  const start = blocks.findLastIndex((block) => block.type === 'user')
  return blocks.slice(start + 1).flatMap((block) => (block.type === 'activity' ? block.checks : []))
}

/** Events after which the files of a task may be different: a tool has done something, or a turn has ended or is undone. */
const MAY_CHANGE_FILES = new Set<ChatEvent['event']['type']>([
  'tool.finished',
  'check.finished',
  'turn.finished',
  'turn.failed',
  'turn.stopped',
  'turn.undone',
])

/**
 * The `seq` of the last event that may have changed the files of a task, so that the panel and the diffs read them again
 * then, and not for every word the agent writes.
 */
export function filesVersion(events: ChatEvent[]): number {
  return events.findLast(({ event }) => MAY_CHANGE_FILES.has(event.type))?.seq ?? 0
}
