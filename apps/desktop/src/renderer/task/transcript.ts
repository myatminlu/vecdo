import {
  type About,
  type ArtifactKind,
  type Attachment,
  askingPart,
  type ChatEvent,
  checksWaitFor,
  cutOffMerge,
  type DeciderMerge,
  type DidStep,
  type Effort,
  type FailureReason,
  findStatus,
  forUser,
  isSettled,
  isUnderWay,
  type Job,
  type LeftProgram,
  type LetDo,
  lackWords,
  lastStatusJson,
  type News,
  OLD_LEFT,
  type PassedOn,
  type PullOver,
  pausedDetail,
  problemsIn,
  type Quote,
  type ReviewOutcome,
  readStatus,
  retryLine,
  type ServiceNote,
  type ServiceState,
  type SharedFolder,
  type TextChip,
  type ToolKind,
  type TurnEvent,
  TurnReviews,
  type WentOn,
  type Woke,
  WorkClock,
  writerOf,
} from '@vecdo/protocol'
import { isOfWindows, writtenAs } from '../../shared/paths.ts'
import type { GoalSaid } from '../bot/goals.ts'
import type { DoneStep } from '../decisions/done.ts'
import type { Member } from '../shell/lead.ts'
import type { Read } from '../state/feed.ts'
import { type HandedOver, handedOverOf } from './delivered.ts'
import type { FamilyLine } from './family.ts'
import { agentLeft, asksAll, type CardLeft, type CardSource, type Carried } from './left.ts'
import { type PageBeside, PagesShown } from './shown.ts'
import { isSameStep, type StepsShown } from './steps-card.ts'

// What the chat of a task shows, from its stored events. No React here, so that tests can check it.

export interface ToolStep {
  id: string
  kind: ToolKind
  title: string
  /** `null` while it runs. */
  ok: boolean | null
  /** It did not run, because nobody was asked about it, which is no failure. */
  instead?: 'aside' | 'left' | 'way'
}

/** What the agent thought at one time, as its CLI sums it up. */
export interface Thought {
  key: string
  text: string
  /** How long it thought, `null` while it still does. */
  ms: number | null
  /** How many tools of the activity came before it. */
  after: number
}

export interface CheckStep {
  name: string
  command: string
  ok: boolean | null
  /** The end of what it printed, when it failed. */
  output: string
  /** It failed because this service was not there, as the engine found: what it needs. That says nothing of the code. */
  needs?: string
  /** It has not started: it waits for its turn, see `ChecksWait`. */
  waits?: boolean
  /** It was cut off before it had ended, like when the user stopped the turn or ended the work, so `ok` stays `null`. */
  unfinished?: boolean
}

/** The checks of the turn wait until they may run, and for what. */
export type ChecksWait = Omit<Extract<TurnEvent, { type: 'check.waiting' }>, 'type'> & { turnId: string }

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

/**
 * A message that the user wrote while the agent worked. `unread`: the turn ended before the agent took it in. `sending`:
 * any message, before the engine has it.
 */
export interface Added {
  id: string
  state: 'waiting' | 'read' | 'unread' | 'sending'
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
      /** Written by Vecdo Bot, which leads this task. */
      byBot?: boolean
      /** The user said it to Talk, and Google wrote it down. */
      byVoice?: boolean
      /** Written by Vecdo, to go on after a limit or a shutdown while the user was away. */
      byVecdo?: boolean
      /** The user wrote it on a phone of theirs: its name. */
      fromPhone?: string
      /** Who wrote it, when it was not the user, for a reply to it. */
      by?: Quote['who']
      /** The message that it replies to. */
      quote?: Quote
      /** What the user wrote in the chat of Vecdo Bot, which that passed on with this message of its own. */
      passes?: PassedOn[]
      /** Vecdo woke the chat with it, about the tasks it split off: those it tells of. The user wrote none of it. */
      woke?: Woke
      /** Vecdo told the task what the user lets it do from their list, for its agent. The user wrote none of it. */
      letDo?: LetDo
      /** Nobody had answered what the task asked, so Vecdo let it go on with this. The user wrote none of it. */
      wentOn?: WentOn
      /** Something that this left to the user is asked nowhere after it, so that its line is where they find it. */
      onlyHere?: true
      /** Vecdo sent it, as an agent planned in this chat: the title of the follow-up. */
      followUp?: string
      /** The words of an automation of the user, which Vecdo sent at one of its times. */
      byAutomation?: boolean
      /** The id of the message: of its turn, or of the message added to a turn, like the answers of a card. */
      id?: string
      /** What happened that started this run of an automation, from outside. */
      news?: News[]
    }
  /**
   * What the agent said. It grows while the agent writes. `card`: the card under the answer that shows what its status
   * leaves to the user, with whether that card is `open` or the Decider took them on, when the points go there.
   * `handedOver`: what it handed over with this answer, which the card of its status ends with.
   */
  | {
      type: 'text'
      key: string
      text: string
      /** When it began. */
      at?: number
      /** It begins an answer to these messages of the user alone, one of several of its turn. None: there was only one thing. */
      to?: Quote[]
      card?: { id: string; apart: boolean; replyId?: string }
      handedOver?: HandedOver
      /** What its agent waited for in the background ended when the user ended the work, and nothing starts it again. */
      cutOff?: true
    }
  /** Message / Activity: what the agent did between two things it said, with the checks and the review. */
  | {
      type: 'activity'
      key: string
      tools: ToolStep[]
      checks: CheckStep[]
      /** Its checks wait for their turn now. */
      waits?: ChecksWait
      review: ReviewStep | null
      /** What it thought between its steps. */
      thoughts?: Thought[]
    }
  /**
   * A skill that the agent used, on a line of its own where it first used it in an answer, with each use in that answer
   * and whether it worked, `null` while it runs.
   */
  | { type: 'skill'; key: string; name: string; uses: { id: string; ok: boolean | null }[] }
  /** A question or a permission that is answered, with the answer of the user or of the Decider. */
  | {
      type: 'answer'
      key: string
      decisionId: string
      question: string
      answer: string
      at: number
      /** Vecdo Bot answered it in the user's place. */
      byBot?: boolean
      /** Nobody answered it, and what became of it instead, see `insteadLine`. */
      instead?: string
    }
  /**
   * How long a turn worked, without the time it waited for the user, after it finished, and what became of the problems
   * that its reviews found (`ReviewOutcome`): fixed, `open` with what is `left` to the user, only `found`, or `skipped`
   * when nobody reviewed the change.
   */
  | ({ type: 'worked'; key: string; ms: number } & Partial<ReviewOutcome>)
  /** A page that the agent showed, which opens beside the chat. */
  | { type: 'followup'; key: string; id: string; title: string; dueAt: number; onlyReads: boolean }
  /** How the user likes to work, as the agent noticed it here. How it stands now is in `preferences`. */
  | { type: 'preference'; key: string; id: string; text: string }
  /** What Vecdo kept before a command took it away, where it happened. How it stands now is in `backups`. */
  | {
      type: 'backup'
      key: string
      id: string
      what: string
      detail: string
      bytes: number
      expiresAt: number
      asked: boolean
      kind?: 'database' | 'env' | undefined
    }
  /** In the chat of Vecdo Bot: what it learned from the user's own answers. How a rule stands now is in `LearnedRules`. */
  | ({ type: 'learned'; key: string } & Omit<Extract<ChatEvent['event'], { type: 'learned' }>, 'type'>)
  /** The task went to another project, or Vecdo offers it. `back`: to the one that it came from. `last`: none after it. */
  | ({ type: 'moved'; key: string; back: boolean; last: boolean } & Omit<
      Extract<ChatEvent['event'], { type: 'task.moved' }>,
      'type'
    >)
  /** At the end of a turn: the commands of it that Vecdo could not read first and that ran without a question. */
  | { type: 'unread'; key: string; ran: { command: string; guarded: boolean }[] }
  /** At the end of a turn with full permission: all that it did without asking the user, each as the log has it. */
  | { type: 'done'; key: string; steps: DoneStep[] }
  /** What was left out, as Vecdo shows it once, with what became of each step since. `text`: all of it in words. */
  | ({ type: 'steps'; key: string; at: number; text: string } & StepsShown)
  /** What went on because the user had asked for it, in a task that they lead from this chat. */
  | { type: 'did'; key: string; steps: DidStep[] }
  /**
   * The user ended the work here, or lets it rest (`now`), with what stays as it is, or took that back (`on`: false).
   * `text`: all of it in words of the engine.
   */
  | { type: 'enough'; key: string; text: string; on: boolean; now: boolean }
  /** In the chat of Vecdo Bot, about what the user handed over. How a project stands now is in `HandOvers`. */
  | ({ type: 'handed'; key: string } & Omit<Extract<ChatEvent['event'], { type: 'handed' }>, 'type'>)
  /**
   * In the chat of Vecdo Bot: that nothing goes on in a goal any more, and what came out of one. How each stands now, with
   * its steps, is beside the chat (GoalCards.tsx).
   */
  | ({ type: 'goal'; key: string } & Omit<GoalSaid, 'type'>)
  /** In the chat of Vecdo Bot: what it asks of the app itself, because the user wrote so. */
  | ({ type: 'app.asked'; key: string; at: number } & Omit<Extract<ChatEvent['event'], { type: 'app.asked' }>, 'type'>)
  /** In the chat of Vecdo Bot: the card for the tasks and projects that the user asked it to lead. */
  | ({ type: 'lead.asked'; key: string } & Omit<Extract<ChatEvent['event'], { type: 'lead.asked' }>, 'type'>)
  /** In the chat of Vecdo Bot: the card for a login that the user told it to use up. */
  | { type: 'lend.asked'; key: string; accountId: string; text: string }
  /** In the chat of Vecdo Bot: a card that it prepared for something that only the user does. */
  | ({ type: 'card.asked'; key: string } & Omit<Extract<ChatEvent['event'], { type: 'card.asked' }>, 'type'>)
  /** In the chat of Vecdo Bot: the tasks that it gave another name. */
  | ({ type: 'tasks.renamed'; key: string } & Omit<Extract<ChatEvent['event'], { type: 'tasks.renamed' }>, 'type'>)
  /** In the chat of Vecdo Bot: the tasks that it switched to another login, model or effort. `undone`: taken back since. */
  | ({ type: 'tasks.switched'; key: string; undone: boolean } & Omit<
      Extract<ChatEvent['event'], { type: 'tasks.switched' }>,
      'type'
    >)
  | { type: 'artifact'; key: string; name: string; title: string; kind: ArtifactKind }
  /** A password, a key or a token that the agent kept for the task: its name and note, never its value. */
  | { type: 'secret'; key: string; name: string; note: string; by: 'agent' | 'user' }
  /**
   * A merge that the Decider decided, or that its task asked for while the user is not asked, where it began, with how
   * it is now: the engine verifies it, and merges only when everything is green.
   */
  | { type: 'merge'; key: string; runId: string; merge: DeciderMerge }
  /**
   * A file that the agent showed, like a screenshot of the app it tested, a video or a PDF, with the whole path of its
   * original, `null` in chats from before Vecdo kept it.
   */
  | { type: 'file'; key: string; file: Attachment; title: string | null; from: string | null }
  /**
   * What the agent handed over with an answer that has no status to show it in: the files it made, the addresses to
   * open and the pages it showed, as the engine found them.
   */
  | { type: 'delivered'; key: string; handedOver: HandedOver }
  /** In a main chat: a line of one of its tasks, in the order it happened. */
  | { type: 'member'; key: string; line: FamilyLine }
  /** In a main chat: the tasks it split off at one time, with how each one is now. */
  | { type: 'split'; key: string; members: Member[] }
  /**
   * What only the user can decide or do, shown open with everything they need, never folded: `left`, what the Decider
   * leaves to them or what the agent left to them in its status (`source`), or `null` for a note that asks them to act,
   * whose `text` says it. `open` while nothing came from the user after it, and its question waits. `id`: the same in
   * every app, for the answers given in it. `answered`: what the user answered to its question, `null` before or without
   * one. `superseded`: the agent's points, which the Decider took on after them. `again`: what the Decider left at the end
   * of a turn and left again at the end of a later one, before the user wrote. `carry`: the cards whose things this one
   * took on, the oldest first, so that answers given in them are not lost. `dropped`: its question is no longer asked,
   * since its turn ended without an answer. `turnId`: the turn it came in. `replyId`: the id of the message after it that
   * closed it, which is the card's own when its answers went. `page`: the page it is about, like mock-ups. `atLimit`: it
   * says why the chat does not go on by itself after a limit. `ended`: the user ended the work after it, so nobody waits
   * for an answer.
   */
  | {
      type: 'left'
      key: string
      id: string
      turnId: string
      left: CardLeft | null
      text: string
      open: boolean
      answered: string | null
      source: CardSource
      superseded?: boolean
      again?: boolean
      carry?: Carried[]
      dropped?: boolean
      ended?: boolean
      replyId?: string
      page?: PageBeside
      atLimit?: boolean
      /** When it was asked. */
      at?: number
      /** What of it is over, by the places of its things, and how (`overOf`). */
      over?: (Over | null)[]
      /** They answered it in the chat of Vecdo Bot, which passed these words of theirs on. */
      elsewhere?: { at: number; text: string }
    }
  /** Message / Note: a quiet line from Vecdo. */
  | {
      type: 'note'
      key: string
      note:
        | {
            kind: 'switched'
            from: string
            to: string
            at: number
            byUser?: { model: string; effort: Effort | null; byBot: boolean }
          }
        /** The user paused the account that worked on it, and Vecdo goes on with another one. */
        | { kind: 'moved'; from: string; to: string; at: number }
        /** `retry`: Vecdo tries the turn again by itself at that time, or waits for the internet (`null`). */
        | { kind: 'notice'; text: string; retry?: { at: number | null } }
        | DockerNote
        | LeftRunningNote
        | { kind: 'failed'; reason: FailureReason; message: string; ms?: number }
        /**
         * A limit stopped it `at` this time, and Vecdo goes on with it by itself, as `turn.waits` says last. In the place
         * of the line that it failed, whose words `said` keeps. `over`: something else has happened there since. `reached`:
         * the account that was at its limit, where it waits for another one.
         */
        | ({ kind: 'waits'; at: number; said: string; over: boolean; reached?: string; ms?: number } & Pick<
            Extract<ChatEvent['event'], { type: 'turn.waits' }>,
            'accountId' | 'until' | 'waitsFor'
          >)
        | { kind: 'stopped'; by: 'user' | 'engine'; byTask?: boolean; byBot?: boolean; ms?: number }
        /** The user, Vecdo or an account that was paused has paused the task: it goes on when they resume. */
        | { kind: 'paused'; by: 'user' | 'account'; why?: string | undefined; at: number; detail: string; ms?: number }
        | { kind: 'undone' }
    }

/**
 * How it is with the Docker that a turn waits for, in one line that changes in its place: `line` in a few words, beside
 * the icon of its `state`, and `text` all that Vecdo said of it. `over`: the turn, or its merge, ended before the end of
 * that was said.
 */
export type DockerNote = ServiceNote & { kind: 'docker'; text: string; turnId: string; over: boolean }

/**
 * What became of what the task had left running. `seq`: the place of that in the chat, for a reply to it. `stopped`: what
 * of it has ended since, by its ids. `over`: the chat went on since.
 */
export interface LeftRunningNote {
  kind: 'leftRunning'
  text: string
  programs: LeftProgram[]
  seq: number
  at: number
  stopped: string[]
  over: boolean
}

type Note = Extract<Block, { type: 'note' }>
type Failed = Extract<Note['note'], { kind: 'failed' }>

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

/** What a message replies to, and who wrote it in the place of the user. */
const repliesOf = (event: Extract<ChatEvent['event'], { type: 'turn.started' | 'message.added' }>) => {
  const by = writerOf(event)
  return {
    ...(by === 'user' ? {} : { by }),
    ...(event.quote ? { quote: event.quote } : {}),
    ...(event.passes?.length ? { passes: event.passes } : {}),
  }
}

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
  const note = (key: string, value: Note['note']) => blocks.push({ type: 'note', key, note: value })
  /** The last run of a check, where it began, whatever was said since. */
  const lastRun = (name: string): CheckStep | undefined => {
    const isIt = (check: CheckStep) => check.name === name
    const block = blocks.findLast((block) => block.type === 'activity' && block.checks.some(isIt))
    return block?.type === 'activity' ? block.checks.findLast(isIt) : undefined
  }
  /** How long the turn has really worked, without the time it waited for the user. */
  const work = new WorkClock()
  /** The reviews of the running turn, and what became of what they found. */
  const reviews = new TurnReviews()
  const worked = () => {
    const ms = work.worked?.ms
    return ms === undefined ? {} : { ms }
  }
  /** What was said since the last message about what the task had left running. */
  let lefts: LeftRunningNote[] = []
  /** The line at the end of a turn that a limit stopped, and how it was before it said that the chat waits. */
  let atLimit: { line: Note; failed: Failed; at: number; accountId: string | null } | null = null
  /** The account that works on the turn. */
  let worksWith: string | null = null
  /** The chat goes on, or somebody ended the wait: what it waited for is over. */
  const noLongerAtLimit = () => {
    if (atLimit?.line.note.kind === 'waits') atLimit.line.note.over = true
    atLimit = null
  }
  /** Messages of the running turn that its agent has not taken in yet. */
  let waiting: Added[] = []
  /** The merges that the agent of the running turn asked for while the user is not asked. */
  let merging: Extract<Block, { type: 'merge' }>[] = []
  /** What the agent of the running turn said last, whose status ends its answer. */
  let said: Extract<Block, { type: 'text' }> | null = null
  /** What the engine says to wait for nobody any more, by the keys of these lines. */
  const settled = new Map<string, { settles: string[]; over: Over }>()
  /** For which messages of the user its next words are, until they come. */
  let to: Quote[] | null = null
  /** Where the list of what this turn handed over shows now: with an answer, or as a card of its own. */
  let handed: Extract<Block, { type: 'text' | 'delivered' }> | null = null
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
  /** What ran unread in the turn that goes on, for one line at its end. */
  let unread: { command: string; guarded: boolean }[] = []
  /** What went on without a question in it with full permission, for one line at its end. */
  let done: DoneStep[] = []
  /** The checks of each turn that run now, or were cut off with it. */
  const checking = new Map<string, CheckStep[]>()
  /** Where the checks of a turn wait for their turn now, by its id: those of a merge may wait beside the next turn. */
  const checksWait = new Map<string, Extract<Block, { type: 'activity' }>>()
  /** They no longer wait: they go on in `next`, or the turn has ended. Where nothing else happened, nothing is left. */
  const noLongerWait = (turnId: string, next: Block | null) => {
    const block = checksWait.get(turnId)
    checksWait.delete(turnId)
    if (block?.waits?.turnId !== turnId) return
    delete block.waits
    const empty = !block.tools.length && !block.checks.length && !block.review && !block.thoughts?.length
    if (empty && block !== next) blocks.splice(blocks.indexOf(block), 1)
  }
  /** The line of a turn that waits for Docker, by its id: a merge may wait for it beside the next turn. */
  const forDocker = new Map<string, { type: 'note'; key: string; note: DockerNote }>()
  const noLongerForDocker = (turnId: string) => {
    const line = forDocker.get(turnId)
    if (line) line.note.over = true
    forDocker.delete(turnId)
  }
  const ended = (turnId: string, key: string) => {
    noLongerWait(turnId, null)
    noLongerForDocker(turnId)
    if (unread.length > 0) blocks.push({ type: 'unread', key: `${key}:unread`, ran: unread })
    unread = []
    if (done.length > 0) blocks.push({ type: 'done', key: `${key}:done`, steps: done })
    done = []
    for (const added of waiting) added.state = 'unread'
    waiting = []
    // A use of a skill that never said whether it worked, like when the turn was stopped, counts as done.
    for (const line of skills.values()) for (const use of line.uses) use.ok ??= true
    unanswered('turn')
    for (const check of checking.get(turnId) ?? []) if (check.ok === null) check.unfinished = true
    checking.delete(turnId)
    // A merge that the agent asked for ends with its turn, also when the engine ended before it could say so.
    for (const card of merging) if (card.merge.state === 'checking') card.merge = cutOff(card.merge)
    merging = []
  }

  /** The thought that goes on now, and since when: what came before it. */
  let thinking: { thought: Thought; since: number } | null = null
  let before = 0

  /** The page that what is left to the user is about, which shows in its card too. */
  const pages = new PagesShown()
  const beside = () => {
    const page = pages.now
    return page ? { page } : {}
  }

  /** Where each turn ended, by its id: a question of it that was not answered by then is no longer asked. */
  const endedAt = new Map<string, number>()
  for (const { chatId, seq, at, turnId, event } of events) {
    if (
      event.type === 'turn.finished' ||
      event.type === 'turn.failed' ||
      event.type === 'turn.stopped' ||
      event.type === 'turn.paused'
    )
      endedAt.set(turnId, seq)
    const key = String(seq)
    work.add({ at, turnId, event })
    reviews.add(event)
    pages.add({ turnId, event })
    if (event.type !== 'thinking') {
      if (thinking) thinking.thought.ms = Math.max(0, at - thinking.since)
      thinking = null
    }
    const since = before
    before = at
    switch (event.type) {
      case 'turn.started':
        said = null
        to = null
        handed = null
        unread = []
        done = []
        skills = new Map()
        unanswered('turn')
        noLongerAtLimit()
        for (const left of lefts) left.over = true
        lefts = []
        worksWith = event.accountId
        if (event.movedFrom) note(`${key}:moved`, { kind: 'moved', from: event.movedFrom, to: event.accountId, at })
        blocks.push({
          ...{ type: 'user', key, id: turnId, text: event.text, about: event.about ?? null, at },
          ...(event.byDecider ? { byDecider: true } : {}),
          ...(event.byBot ? { byBot: true } : {}),
          ...(event.byVoice ? { byVoice: true } : {}),
          ...(event.byVecdo ? { byVecdo: true } : {}),
          ...(event.fromPhone ? { fromPhone: event.fromPhone } : {}),
          ...repliesOf(event),
          ...(event.woke ? { woke: event.woke } : {}),
          ...(event.letDo ? { letDo: event.letDo } : {}),
          ...(event.wentOn ? { wentOn: event.wentOn } : {}),
          ...(event.automationId ? { byAutomation: true } : {}),
          ...(event.followUp ? { followUp: event.followUp.title } : {}),
          ...(event.news?.length ? { news: event.news } : {}),
          ...filesOf(event),
        })
        break
      case 'message.added': {
        const added: Added = { id: event.id, state: 'waiting' }
        waiting.push(added)
        blocks.push({
          ...{ type: 'user', key, id: event.id, text: event.text, about: event.about ?? null, at, added },
          ...(event.byBot ? { byBot: true } : {}),
          ...(event.byVoice ? { byVoice: true } : {}),
          ...(event.fromPhone ? { fromPhone: event.fromPhone } : {}),
          ...(event.byVecdo ? { byVecdo: true } : {}),
          ...(event.letDo ? { letDo: event.letDo } : {}),
          ...repliesOf(event),
          ...filesOf(event),
        })
        break
      }
      case 'message.read': {
        const added = waiting.find(({ id }) => id === event.id)
        if (added) added.state = 'read'
        waiting = waiting.filter((each) => each !== added)
        break
      }
      case 'turn.finished': {
        ended(turnId, key)
        const ms = work.worked?.ms
        if (ms !== undefined) blocks.push({ type: 'worked', key, ms, ...reviews.outcome })
        if (said && event.cut === 'rests') said.cutOff = true
        // What the agent left to the user in its status: a card of its own under the answer, mostly optional.
        const id = `${chatId}:${seq}:agent`
        const left = said ? agentCardOf(id, said.text) : null
        if (said && left) {
          said.card = { id, apart: true }
          blocks.push({
            ...{ type: 'left', key: `${key}:agent`, id, turnId, left, text: '', at },
            ...{ open: true, answered: null, source: 'agent', ...beside() },
          })
        }
        break
      }
      case 'answer.begins':
        to = event.alone ? [] : event.to
        break
      case 'text.delta': {
        const block = last()
        if (block?.type === 'text' && !to) {
          block.text += event.text
          said = block
        } else if (event.text.trim()) {
          said = { type: 'text', key, text: event.text, at, ...(to ? { to } : {}) }
          to = null
          blocks.push(said)
        }
        break
      }
      case 'thinking': {
        if (thinking) {
          thinking.thought.text += `\n\n${event.text}`
          break
        }
        const block = activity(key)
        const thought: Thought = { key, text: event.text, ms: null, after: block.tools.length }
        block.thoughts = [...(block.thoughts ?? []), thought]
        thinking = { thought, since }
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
        if (tool && event.instead) tool.instead = event.instead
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
      case 'check.waiting': {
        const block = checksWait.get(turnId) ?? activity(key)
        checksWait.set(turnId, block)
        block.waits = { turnId, checks: event.checks, waitsFor: event.waitsFor, running: event.running }
        break
      }
      case 'check.started': {
        const block = activity(key)
        noLongerWait(turnId, block)
        const check: CheckStep = { name: event.name, command: event.command, ok: null, output: '' }
        block.checks.push(check)
        checking.set(turnId, [...(checking.get(turnId) ?? []), check])
        break
      }
      case 'check.finished': {
        const run = lastRun(event.name)
        const ended = { ok: event.ok, output: event.output, ...(event.needs ? { needs: event.needs } : {}) }
        if (run?.ok === null) Object.assign(run, ended)
        // Told of the run that has ended already: what it lacked, which Vecdo knew only when others lacked it too.
        else if (run?.ok === false && event.needs) run.needs = event.needs
        else activity(key).checks.push({ name: event.name, command: '', ...ended })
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
          ...(event.byBot ? { byBot: true } : {}),
          ...(event.instead ? { instead: event.instead } : {}),
        })
        break
      case 'account.switched':
        worksWith = event.to
        note(key, {
          ...{ kind: 'switched', from: event.from, to: event.to, at },
          ...(event.by
            ? { byUser: { model: event.model ?? '', effort: event.effort ?? null, byBot: event.by === 'bot' } }
            : {}),
        })
        break
      case 'notice': {
        // It does not go on by itself any more, and the note says why: the line says again how it stopped.
        if (event.stays && atLimit) {
          atLimit.line.note = atLimit.failed
          atLimit = null
        }
        const { service, text, enough } = event
        if (enough) {
          const now = enough.now === true
          // Only the newest of these lines says how it stands: one before it goes, where nobody wrote or did anything since.
          const n = blocks.findLastIndex(({ type }) => ['enough', 'user', 'text', 'activity'].includes(type))
          const before = blocks[n]
          if (before?.type === 'enough' && before.now === now) blocks.splice(n, 1)
          blocks.push({ type: 'enough', key, text, on: enough.on, now })
          break
        }
        const begun = service && forDocker.get(turnId)
        if (service) forDocker.delete(turnId)
        if (event.steps?.length) {
          const { steps, asks = [] } = event
          for (const block of blocks) {
            if (block.type !== 'steps') continue
            // The same step once more: how it stands is on the newest card.
            const again = block.steps.filter((step) => steps.some((one) => isSameStep(one, step)))
            block.again.push(...again.map(({ id }) => id))
            if (asks.length > 0) block.isOlder = true
          }
          const shown = { seq, steps, asks, did: {}, again: [], isOlder: false }
          blocks.push({ type: 'steps', key, at, text, ...shown })
          break
        }
        if (event.did?.length) {
          const steps = event.did
          for (const block of blocks) {
            if (block.type === 'steps') for (const step of steps) block.did[step.id] = step
          }
          blocks.push({ type: 'did', key, steps })
          break
        }
        if (forUser(event)) {
          // The card says all of it, so the line that Vecdo is at it goes.
          if (begun) blocks.splice(blocks.indexOf(begun), 1)
          const id = `${chatId}:${seq}`
          blocks.push({
            ...{ type: 'left', key, id, turnId, left: event.left ?? null, text: event.text, at },
            ...{ open: true, answered: null, source: 'decider', ...beside() },
            ...(event.stays ? { atLimit: true } : {}),
          })
          break
        }
        if (event.programs) {
          const { programs } = event
          const ended = programs.flatMap((one) => (one.ended && one.id) || [])
          for (const left of lefts) left.stopped.push(...ended)
          const left: LeftRunningNote = { kind: 'leftRunning', text, programs, seq, at, stopped: [], over: false }
          lefts.push(left)
          note(key, left)
          break
        }
        if (!service) {
          note(key, { kind: 'notice', text })
          if (event.settles) settled.set(key, { settles: event.settles, over: overOf(event) })
          break
        }
        const all = begun ? `${begun.note.text}\n${text}` : text
        const now: DockerNote = { kind: 'docker', ...service, text: all, turnId, over: false }
        const line = begun ?? { type: 'note', key, note: now }
        line.note = now
        if (!begun) blocks.push(line)
        if (isUnderWay(service)) forDocker.set(turnId, line)
        break
      }
      case 'preference':
      case 'followup':
      case 'backup':
      case 'learned':
      case 'handed':
      case 'lead.asked':
      case 'lend.asked':
      case 'card.asked':
        blocks.push({ ...event, key })
        break
      case 'goal': {
        // A step that is done stands at its goal. Here it only hid what the user and the bot say to each other.
        const { did } = event
        if (did !== 'step') blocks.push({ ...event, did, key })
        break
      }
      case 'tasks.renamed':
        blocks.push({ ...event, key })
        break
      case 'app.asked':
        blocks.push({ ...event, key, at })
        break
      case 'tasks.switched': {
        // One of which nothing could be given back is not taken back.
        const before = blocks.find((block) => block.type === 'tasks.switched' && block.id === event.back)
        if (before?.type === 'tasks.switched' && event.moved.length > 0) before.undone = true
        blocks.push({ ...event, key, undone: false })
        break
      }
      case 'unread.ran':
        unread.push({ command: event.command, guarded: event.guarded })
        break
      case 'passed': {
        const { type: _, ...step } = event
        done.push(step)
        break
      }
      case 'task.moved': {
        const { type: _, ...moved } = event
        const before = blocks.findLast((block) => block.type === 'moved')
        const back = before?.did === 'moved' && before.from.projectId === moved.to.projectId
        if (before) before.last = false
        blocks.push({ type: 'moved', key, ...moved, back, last: true })
        break
      }
      case 'artifact':
        blocks.push({ type: 'artifact', key, name: event.name, title: event.title, kind: event.kind })
        break
      case 'secret.saved':
        blocks.push({ type: 'secret', key, name: event.name, note: event.note, by: event.by })
        break
      case 'merge': {
        // The review of a merge that could not run, that gave no answer or that was stopped did not finish.
        const review = event.merge.steps.find((step) => step.kind === 'review')
        if (event.merge.state !== 'checking' || (review && !['waiting', 'running'].includes(review.state)))
          unanswered('merge')
        // Nor do its checks wait any more, when it was stopped before their turn came or before Docker was there.
        if (event.merge.state !== 'checking') {
          noLongerWait(turnId, null)
          noLongerForDocker(turnId)
        }
        // One card for each merge, where it began, which shows how it is now.
        const card = blocks.find((block) => block.type === 'merge' && block.runId === event.runId)
        if (card?.type === 'merge') card.merge = event.merge
        else {
          const begun: Extract<Block, { type: 'merge' }> = {
            type: 'merge',
            key,
            runId: event.runId,
            merge: event.merge,
          }
          blocks.push(begun)
          if (event.merge.unasked) merging.push(begun)
        }
        break
      }
      case 'file.shown':
        blocks.push({ type: 'file', key, file: event.file, title: event.title, from: event.from ?? null })
        break
      case 'delivered': {
        // A turn has one list, which the engine carries from answer to answer: the one of an answer before it, like
        // before a check that failed, is in this one, so only this one shows, at the end.
        if (handed?.type === 'text') delete handed.handedOver
        else if (handed && blocks.includes(handed)) blocks.splice(blocks.indexOf(handed), 1)
        // With the answer it came with, also when a note of Vecdo came between: as the last group of the card of its
        // status, or a card of its own after an answer without one.
        const handedOver = handedOverOf(event.title, event.items)
        const answer = blocks.findLast((block) => block.type !== 'note')
        const json = answer?.type === 'text' ? lastStatusJson(answer.text) : null
        if (answer?.type === 'text' && json !== null && readStatus(json) !== null) {
          answer.handedOver = handedOver
          handed = answer
        } else {
          handed = { type: 'delivered', key, handedOver }
          blocks.push(handed)
        }
        break
      }
      case 'turn.waits': {
        const { accountId, until, waitsFor } = event
        const waits = { kind: 'waits' as const, accountId, until, waitsFor, over: false }
        if (!atLimit) {
          note(key, { ...waits, at, said: '' })
          break
        }
        // One line says how it stands, where the last of it was said.
        const { line, failed } = atLimit
        blocks.splice(blocks.indexOf(line), 1)
        blocks.push(line)
        const { message, ms } = failed
        const reached = atLimit.accountId && atLimit.accountId !== accountId ? { reached: atLimit.accountId } : {}
        line.note = { ...waits, ...reached, at: atLimit.at, said: message, ...(ms === undefined ? {} : { ms }) }
        break
      }
      case 'turn.failed': {
        ended(turnId, key)
        const failed: Failed = { kind: 'failed', reason: event.reason, message: event.message, ...worked() }
        const line: Note = { type: 'note', key, note: failed }
        blocks.push(line)
        atLimit = event.reason === 'limit' ? { line, failed, at, accountId: worksWith } : null
        break
      }
      case 'turn.stopped': {
        const { by, byTask, byBot } = event
        ended(turnId, key)
        noLongerAtLimit()
        note(key, { kind: 'stopped', by, ...(byTask && { byTask }), ...(byBot && { byBot }), ...worked() })
        break
      }
      case 'turn.paused':
        ended(turnId, key)
        noLongerAtLimit()
        note(key, { kind: 'paused', by: event.by, why: event.why, at, detail: pausedDetail(event), ...worked() })
        break
      case 'retry':
        // Vecdo tries the turn again by itself: which try it is, and why.
        note(key, { kind: 'notice', text: retryLine(event, at), retry: { at: event.at } })
        break
      case 'turn.undone':
        note(key, { kind: 'undone' })
        break
      default:
        // session.started, cost and context.updated show nowhere in the chat.
        break
    }
  }
  // What was left to the user is theirs no more once they wrote after it, or answered its question, or its question is
  // no longer asked. Only the user's own words count: the Decider, Vecdo Bot, Vecdo or an automation going on in their
  // place leave what is left to them open, like the things the Decider left while it went on with the rest. A question
  // waits until it is answered or no longer asked, also when the user wrote something else meanwhile. The agent's
  // points are optional: any turn after them, also one of the Decider, closes them. What the Decider leaves at the end
  // of a turn takes the place of the agent's points before it, and of what it left at the end of an earlier turn that
  // the user has not answered yet, with the answers given in them, so that one card asks, and never an old one.
  const endOfTurn = (other: Block): other is Extract<Block, { type: 'left' }> =>
    other.type === 'left' &&
    other.source === 'decider' &&
    !other.left?.decisionId &&
    (other.left !== null || other.text.startsWith(OLD_LEFT))
  for (const [n, block] of blocks.entries()) {
    if (block.type !== 'left') continue
    const after = blocks.slice(n + 1)
    const own = after.find((other) => isOwnWords(other) || passedOn(other) !== null)
    const reply = block.source === 'agent' ? after.find((other) => other.type === 'user') : own
    if (reply?.type === 'user' && reply.id) block.replyId = reply.id
    const decisionId = block.left?.decisionId
    if (decisionId) {
      const answer = blocks.find((other) => other.type === 'answer' && other.decisionId === decisionId)
      block.answered = answer?.type === 'answer' ? answer.answer : null
      const ended = endedAt.get(block.turnId)
      block.dropped = block.answered === null && ended !== undefined && ended > Number.parseInt(block.key, 10)
      block.open = block.answered === null && !block.dropped
      continue
    }
    // Where they ended the work after it, nobody waits for an answer, unless they took that back. The card of the agent
    // comes only with the end of its turn, so where the turn ended by that, the line of it may stand before the card.
    const said = blocks.findIndex((other) => other.type === 'text' && other.card?.id === block.id)
    const end = blocks.slice((said < 0 ? n : said) + 1).findLast((other) => other.type === 'enough' && !other.now)
    if (reply === undefined && end?.type === 'enough' && end.on) block.ended = true
    block.open = reply === undefined && !block.ended
    const until = reply === undefined ? after : after.slice(0, after.indexOf(reply))
    const passed = reply && block.source === 'decider' ? passedOn(reply) : null
    if (passed) block.elsewhere = passed
    const ends = until.flatMap(({ key }) => settled.get(key) ?? [])
    const over = (block.left?.items ?? []).map((item) => ends.find((one) => isSettled(one.settles, item))?.over ?? null)
    if (over.some((one) => one !== null)) block.over = over
    // The agent's points go to the Decider's card after them. A card of the Decider gives way only to a later one that
    // asks every thing of it again, also when others came between; a note that asks the user to act never does.
    const mine = block.left
    const later =
      block.source === 'agent'
        ? until.find(endOfTurn)
        : endOfTurn(block) && mine !== null
          ? until.filter(endOfTurn).find((other) => other.left !== null && asksAll(mine, other.left))
          : undefined
    if (later) {
      later.carry = [
        ...(later.carry ?? []),
        ...(block.carry ?? []),
        // With the cards it took on itself, which are all there by now: every card that gives way to it comes before it.
        ...(block.left
          ? [
              {
                ...{ id: block.id, left: block.left, source: block.source },
                ...(block.carry?.length ? { took: block.carry.map(({ id }) => id) } : {}),
              },
            ]
          : []),
      ]
      if (block.source === 'agent') block.superseded = true
      else {
        block.again = true
        block.open = false
      }
    }
    if (block.source !== 'agent') continue
    // Its points stay out of the report while its card shows them, or the Decider's card took them on, and once the task
    // went on without the user: that line has each of them, with what it went on with.
    const went = reply?.type === 'user' && reply.wentOn !== undefined
    const report = blocks.slice(0, n).findLast((other) => other.type === 'text' && other.card?.id === block.id)
    if (report?.type === 'text' && report.card) {
      report.card = {
        ...{ id: block.id, apart: block.open || later !== undefined || went },
        ...(block.replyId ? { replyId: block.replyId } : {}),
      }
    }
  }
  // What a card of the user says itself to be over stands nowhere else.
  const told = blocks.flatMap((block) =>
    block.type === 'left' && block.open ? (block.left?.items ?? []).filter((_, n) => block.over?.[n]) : [],
  )
  for (const [key, { settles }] of settled) {
    if (!settles.every((one) => told.some((item) => isSettled([one], item)))) continue
    const at = blocks.findIndex((block) => block.key === key)
    if (at >= 0) blocks.splice(at, 1)
  }
  // What a task left to the user when it went on without them, its agent asks again in its next answer, which has a card for
  // it. Where none does, the line that says so is the one place in the chat that has it.
  if (endedAt.has(events.at(-1)?.turnId ?? '')) {
    const since = blocks.slice(blocks.findLastIndex(isOwnWords) + 1)
    for (const [n, line] of since.entries()) {
      if (line.type !== 'user' || !line.wentOn) continue
      const after = since.slice(n + 1)
      const isAsked = (text: string) => after.some((other) => asksStill(other, text))
      if (!line.wentOn.stays.every(isAsked)) line.onlyHere = true
    }
  }
  // The cards that each card took on, the oldest first, as they came in the chat, and not as they gave way, which a card
  // of the Decider does past others; and the same list each time, so that the memo of a card holds while the chat is
  // drawn again and again.
  const places = new Map<string, number>()
  for (const [n, block] of blocks.entries()) if (block.type === 'left') places.set(block.id, n)
  const placeOf = ({ id }: Carried) => places.get(id) ?? 0
  for (const block of blocks) {
    if (block.type !== 'left' || !block.carry) continue
    block.carry = steadyCarry(
      block.id,
      block.carry.toSorted((one, other) => placeOf(one) - placeOf(other)),
    )
  }
  return blocks
}

/** Whether this asks the user something, by its words: an open card of theirs, or a line of what was left to them. */
function asksStill(block: Block, text: string): boolean {
  if (block.type === 'left') return block.open && (block.left?.items.some(({ point }) => point === text) ?? false)
  return block.type === 'user' && (block.wentOn?.stays.includes(text) ?? false)
}

/** The event that a block starts with: every key begins with it. */
export const seqOf = ({ key }: Pick<Block, 'key'>): number => Number.parseInt(key, 10)

/**
 * What is read of a chat, after what came before that in the turn in which it begins, for `transcript` and all else that
 * says how that turn stands. Its blocks are not shown (`blocksAfter`).
 */
export const knownOf = ({ before, events }: Pick<Read, 'before' | 'events'>): ChatEvent[] =>
  before.length > 0 ? [...before, ...events] : events

/** The blocks that begin after an event. A part of a chat begins with a message, so none of them began before it. */
export const blocksAfter = (blocks: Block[], start: number): Block[] =>
  start === 0 ? blocks : blocks.filter((block) => seqOf(block) > start)

/** How many blocks of a chat came after this one. None where it is not there any more, like after Undo. */
export function countSince(blocks: readonly Pick<Block, 'key'>[], since: string | undefined): number {
  const at = blocks.findLastIndex(({ key }) => key === since)
  return at < 0 ? 0 : blocks.length - 1 - at
}

/** The cards that each card took on, by its id, as they were drawn last. */
const carried = new Map<string, Carried[]>()

/** The list of cards that a card took on, the one from before while it is the same. */
function steadyCarry(id: string, list: Carried[]): Carried[] {
  const before = carried.get(id)
  if (
    before?.length === list.length &&
    before.every((card, n) => {
      const other = list[n]
      return (
        card.id === other?.id &&
        card.left === other.left &&
        card.source === other.source &&
        (card.took ?? []).join() === (other.took ?? []).join()
      )
    })
  )
    return before
  // The newest few hundred are enough for the chats that are open.
  if (!before && carried.size >= 500) carried.delete(carried.keys().next().value ?? '')
  carried.set(id, list)
  return list
}

/** The agent's points of each finished answer, once: the same object while the chat is drawn again and again. */
const agentCards = new Map<string, { text: string; card: CardLeft | null }>()

/**
 * What the status at the end of a finished answer asks the user, as the things of its card, `null` for none. A
 * finished answer does not change, so its card is made once, and the memo of the card holds while an agent writes; with
 * other words under the same id, it is made again.
 */
function agentCardOf(id: string, text: string): CardLeft | null {
  const known = agentCards.get(id)
  if (known?.text === text) return known.card
  const decide = findStatus(text)?.status?.find(({ kind }) => kind === 'decide')
  const asks = decide ? askingPart(decide, true) : null
  const card = asks ? agentLeft(asks) : null
  // The newest few hundred are enough for the chats that are open.
  if (!known && agentCards.size >= 500) agentCards.delete(agentCards.keys().next().value ?? '')
  agentCards.set(id, { text, card })
  return card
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
    else if (['turn.started', 'turn.finished', 'turn.failed', 'turn.stopped', 'turn.paused'].includes(event.type))
      jobs = null
  }
  return jobs
}

/** That what was asked is over, and how: the pull requests that it was about, or only the words of the engine for it. */
export interface Over {
  is: 'merged' | 'closed' | 'away'
  pulls: readonly PullOver[]
  words: string
}

/** The same from what the engine wrote down: an older one said it only in words. */
function overOf({ text, over = [] }: Pick<Extract<TurnEvent, { type: 'notice' }>, 'text' | 'over'>): Over {
  const [words = text] = text.split(/, so | “|\n/)
  if (text.startsWith('You put away')) return { is: 'away', pulls: [], words: 'You put it away' }
  const isClosed = over.length > 0 ? over.every(({ state }) => state === 'closed') : words.includes(' was closed ')
  return { is: isClosed ? 'closed' : 'merged', pulls: over, words }
}

/** What the user wrote to Vecdo Bot and it passed on with this message, which is their answer here. `null`: nothing. */
const passedOn = (block: Block): { at: number; text: string } | null => {
  const passed = block.type === 'user' && block.byBot ? block.passes?.at(-1) : undefined
  return passed ? { at: passed.at, text: passed.text } : null
}

/** Words of the user themselves, not of the Decider, Vecdo Bot, Vecdo, an automation or a follow-up in their place. */
export const isOwnWords = (block: Block): block is Extract<Block, { type: 'user' }> =>
  block.type === 'user' && !block.byDecider && !block.byBot && !block.byVecdo && !block.byAutomation && !block.followUp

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

/** Whether a step went wrong. What was set aside or left out, or shall be done in another way, only did not run. */
export const hasFailed = ({ ok, instead }: ToolStep): boolean => ok === false && !instead

/** Why a step did not run, for its mark. `null` for the others. */
export const notRunNote = ({ instead }: ToolStep): string | null =>
  instead === 'aside'
    ? 'Not run: it is set aside for you'
    : instead === 'left'
      ? 'Not run: it is left out, and nobody is asked'
      : instead
        ? 'Not run: Vecdo told the agent what to do instead, so that nobody has to be asked'
        : null

/** Those of one activity by their last run: one that ran again there did so without any work, like with its service. */
const lastOfEach = (checks: CheckStep[]): CheckStep[] =>
  checks.filter(({ name }, at) => !checks.slice(at + 1).some((later) => later.name === name))

/** How a check is, in words: for the mouse and for a screen reader, where an icon shows it beside its name. */
export function checkWords({ ok, waits, needs, unfinished }: CheckStep): string {
  if (ok === null) return unfinished ? 'Did not finish' : waits ? 'Waits for its turn' : 'Runs now'
  if (ok) return 'Passes'
  return needs ? `Not tested. ${lackWords(needs)}` : 'Fails'
}

/** For the mark of an activity: whether a check of it failed, or only lacked a service, which is no failure. */
export function checksLook({ checks }: { checks: CheckStep[] }): 'fails' | 'lacks' | null {
  const last = lastOfEach(checks)
  if (last.some(({ ok, needs }) => ok === false && !needs)) return 'fails'
  return last.some(({ needs }) => needs) ? 'lacks' : null
}

/**
 * The one line of an activity, like "Read 14 files and ran 3 commands (1 failed), then test passes". `name` gives the name
 * of the account that reviews.
 */
export function activityLine(
  { tools, checks, waits, review, thoughts = [] }: Extract<Block, { type: 'activity' }>,
  name: (accountId: string) => string,
): string {
  const parts = ORDER.flatMap((kind) => {
    const count = tools.filter((tool) => tool.kind === kind && !tool.instead).length
    return count ? [TOOL_WORDS[kind](count)] : []
  })
  const thought = thoughts.reduce((sum, { ms }) => sum + (ms ?? 0), 0)
  const thinks = thoughts.length > 0 ? `thought ${workedFor(thought)}` : ''
  const count = (what: (tool: ToolStep) => boolean) => tools.filter(what).length
  const failed = count(hasFailed)
  const did = list(parts) + (failed ? ` (${failed} failed)` : '')
  // What did not run is none of what it did.
  const left = [
    [count(({ instead }) => instead === 'aside'), 'set aside'] as const,
    [count(({ instead }) => instead === 'left'), 'left out'] as const,
    [count(({ instead }) => instead === 'way'), 'not run'] as const,
  ].flatMap(([times, how]) => (times > 0 ? [`${did ? times : plural(times, 'command')} ${how}`] : []))
  const sentences = [[thinks, did, ...left].filter(Boolean).join(', ')]
  if (checks.length) {
    const last = lastOfEach(checks)
    const named = (some: CheckStep[]) => list(some.map((check) => check.name))
    const failing = last.filter((check) => check.ok === false && !check.needs)
    const lacking = last.filter((check) => check.needs)
    const cut = last.filter((check) => check.unfinished)
    const wrong = [
      failing.length > 0 && `${named(failing)} ${failing.length === 1 ? 'fails' : 'fail'}`,
      lacking.length > 0 && `${named(lacking)} ${lacking.length === 1 ? 'lacks' : 'lack'} a service`,
      cut.length > 0 && `${named(cut)} did not finish`,
    ].filter(Boolean)
    sentences.push(
      last.some((check) => check.ok === null && !check.unfinished)
        ? `checking ${named(last)}`
        : wrong.join(', and ') || `${named(last)} ${last.length === 1 ? 'passes' : 'pass'}`,
    )
  }
  if (waits) sentences.push(`waits to check ${list(waits.checks.map((check) => check.name))}`)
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
  // Between two steps it thinks, and the thought itself shows under the line.
  if (block.thoughts?.length && !block.checks.length && !block.review) return 'Thinking'
  return activityLine(block, name)
}

/** A thought as plain words: the CLIs write its title in bold. */
export const thoughtText = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1')

/**
 * All that the agent thought in the steps it is at now, a paragraph each, the last one now: what its two lines open to.
 * Empty when it says none.
 */
export function thoughtsNow(blocks: Block[]): string[] {
  const last = blocks.at(-1)
  const thoughts = last?.type === 'activity' ? (last.thoughts ?? []) : []
  return thoughts.flatMap(({ text }) =>
    thoughtText(text)
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter(Boolean),
  )
}

/** What the agent thinks now, or thought last before the step that runs: the last paragraph. `null` when it says none. */
export function currentThought(blocks: Block[]): string | null {
  const last = blocks.at(-1)
  const thought = last?.type === 'activity' ? last.thoughts?.at(-1) : undefined
  return thought ? (thoughtText(thought.text).split('\n\n').at(-1)?.trim() ?? null) : null
}

/** The steps of an activity in the order they happened, with what it thought between them. */
export function stepsOf({
  tools,
  thoughts = [],
}: Extract<Block, { type: 'activity' }>): ({ thought: Thought } | { tool: ToolStep })[] {
  return [
    ...tools.flatMap((tool, n) => [
      ...thoughts.filter(({ after }) => after === n).map((thought) => ({ thought })),
      { tool },
    ]),
    ...thoughts.filter(({ after }) => after >= tools.length).map((thought) => ({ thought })),
  ]
}

const VERBS: Record<ToolKind, string> = {
  command: 'Ran',
  read: 'Read',
  edit: 'Edited',
  search: 'Searched',
  web: 'Opened',
  other: 'Used',
}

/** What became of a step, like "Ran", or "Left out" for one that did not run because nobody was asked about it. */
export const stepVerb = ({ kind, instead }: ToolStep): string =>
  instead === 'aside' ? 'Set aside' : instead === 'left' ? 'Left out' : instead ? 'Not run' : VERBS[kind]

/** What a step of an activity was, for its list when it is opened. */
export const stepLine = (tool: ToolStep): string => `${stepVerb(tool)} ${tool.title.split('\n')[0]}`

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
 * is "npm test", and "<folder>/apps/web" is "apps/web". What a command does with the folder itself always names it, as
 * ".", also with a slash at its end or in quotes in quotes, because the user reads here what they allow.
 */
export function withoutFolder(command: string, folder: string | null): string {
  if (!folder) return command
  const { path, slash, flags } = writtenAs(folder)
  const goes = isOfWindows(folder) ? '(?:cd(?: /d)?|Set-Location)' : 'cd'
  const itself = `(^|[\\s=]|(?<!\\\\)["'])${inQuotes(path, `${slash}*`)}(?=[\\s"';]|$)`
  return fromFolder(
    command.replace(new RegExp(`^${goes} ${inQuotes(path, `${slash}*`)}\\s*(?:;|&&)\\s*`, flags), ''),
    folder,
  )
    .replace(new RegExp(itself, `g${flags}`), '$1.')
    .replace(new RegExp(`(\\\\["'])${path}${slash}*?(?=\\\\["'])`, `g${flags}`), '$1.')
}

/**
 * A command with the paths in a folder as they are named from there: "<folder>/apps/web" is "apps/web". Only where a
 * name follows, so that the folder itself is never left out.
 */
export function fromFolder(command: string, folder: string): string {
  const { path, slash, flags } = writtenAs(folder)
  return command.replace(new RegExp(`${inQuotes(path)}${slash}+(?=[^\\s"'\`\\\\/;&|<>),}\\]^~#-])`, `g${flags}`), '')
}

/** A pattern of a path, also in quotes, with what may stand at its end. A quote after `\` is one of a text in quotes. */
const inQuotes = (path: string, end = '') => `(?:(?<!\\\\)"${path}${end}"|(?<!\\\\)'${path}${end}'|${path}${end})`

/** A merge that its task asked for, and whose turn ended before it did. */
const cutOff = (merge: DeciderMerge): DeciderMerge => cutOffMerge(merge, 'Its turn ended before Vecdo had merged it.')

/** An answer of the user to a question or a permission. */
export type AnswerBlock = Extract<Block, { type: 'answer' }>

/** That nothing goes on in a goal of Vecdo Bot any more: it waits for the user (`needs`), or it needs a look. */
export type StuckBlock = Extract<Block, { type: 'goal' }> & { did: 'stuck' }

/** What the chat shows: its blocks, with answers that follow each other in one card, and many such goals in one line. */
export type Shown =
  | Block
  | { type: 'answers'; key: string; answers: AnswerBlock[] }
  | { type: 'stuck'; key: string; goals: StuckBlock[] }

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

/** Like "1:20 pm" today, or "Dec 5, 1:20 pm" on another day, so that nothing from yesterday looks as if it were of now. */
export function timeWithDay(at: number, now = Date.now()): string {
  const date = new Date(at)
  if (date.toDateString() === new Date(now).toDateString()) return timeOfDay(at)
  return `${DAY.format(date)}, ${timeOfDay(at)}`
}

/** The same where there is no room for both: the day alone, like "Dec 5", where that was not today. */
export const timeOrDay = (at: number, now = Date.now()): string =>
  new Date(at).toDateString() === new Date(now).toDateString() ? timeOfDay(at) : DAY.format(at)

/** The same of a message, which was sent "Just now" for a minute. */
export const sentAt = (at: number, now = Date.now()): string =>
  now - at < JUST_NOW_MS ? 'Just now' : timeWithDay(at, now)

/**
 * The checks of the last turn, for the tool panel: those after the last message of the user, and those that wait for
 * their turn, also when the user has written since they began to wait. One that lacked a service says nothing any more
 * once it ran again, and neither does one that ran again without any work between, like beside that.
 */
export function lastChecks(blocks: Block[]): CheckStep[] {
  const start = blocks.findLastIndex((block) => block.type === 'user')
  let shown: CheckStep[] = []
  for (const [n, block] of blocks.entries()) {
    if (block.type !== 'activity') continue
    const next = lastOfEach(checksIn(n > start ? block : { ...block, checks: [] }))
    const isAgain = ({ name }: CheckStep) => next.some((later) => later.name === name)
    shown = shown.filter((one) => !((one.needs || block.tools.length === 0) && isAgain(one)))
    shown.push(...next)
  }
  return shown
}

/**
 * What the working line says while the checks of a turn wait for their turn, else `null`. It is looked for in all of the
 * chat: a message of the user or a note that came after they began to wait does not mean that anything works.
 */
export function checksWaitLine(blocks: Block[], turnId: string | undefined): string | null {
  const block = blocks.findLast((block) => block.type === 'activity' && block.waits?.turnId === turnId)
  return block?.type === 'activity' && block.waits ? `Waiting to check · ${checksWaitFor(block.waits)}` : null
}

/**
 * How it is with the Docker that a turn waits for, `null` when it waits for none: `waits` while nothing goes on there.
 * It is looked for in all of the chat too.
 */
export function dockerWait(blocks: Block[], turnId: string | undefined): ServiceState | null {
  const line = blocks.findLast(
    (block) => block.type === 'note' && block.note.kind === 'docker' && block.note.turnId === turnId,
  )
  const note = line?.type === 'note' && line.note.kind === 'docker' ? line.note : null
  return note && isUnderWay(note) && !note.over ? note.state : null
}

/** The checks of an activity: those that ran or run, and those that wait for their turn. */
export const checksIn = ({ checks, waits }: Extract<Block, { type: 'activity' }>): CheckStep[] => [
  ...checks,
  ...(waits?.checks ?? []).map((check) => ({ ...check, ok: null, output: '', waits: true })),
]

/** Events after which the files of a task may be different: a tool has done something, or a turn has ended or is undone. */
const MAY_CHANGE_FILES = new Set<ChatEvent['event']['type']>([
  'tool.finished',
  'check.finished',
  'turn.finished',
  'turn.failed',
  'turn.stopped',
  'turn.paused',
  'turn.undone',
])

/**
 * The `seq` of the last event that may have changed the files of a task, so that the panel and the diffs read them again
 * then, and not for every word the agent writes.
 */
export function filesVersion(events: ChatEvent[]): number {
  return events.findLast(({ event }) => MAY_CHANGE_FILES.has(event.type))?.seq ?? 0
}
