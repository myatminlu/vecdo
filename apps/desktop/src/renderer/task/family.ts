import {
  type ArtifactKind,
  type ChatEvent,
  letDoLine,
  type Quote,
  type StatusKind,
  wentOnLine,
  writerOf,
} from '@vecdo/protocol'
import { shownOf } from '../composer/chips.ts'
import { isMarked } from '../done/plan.ts'
import type { Member } from '../shell/lead.ts'
import type { Read } from '../state/feed.ts'
import { type HandedOver, handedOverOf } from './delivered.ts'
import { ENDS_WITH_IT, STAYS_ENDED } from './enough.ts'
import type { Shown } from './shown.ts'
import { type Block, seqOf } from './transcript.ts'

// What the tasks of a main chat did, said and were asked, as lines of the main chat in the order they happened, so that
// the user follows and manages all of them from there. No React here, so that tests can check it.

/** What happened in a task of a main chat, for one line of the main chat. */
export type FamilyEvent =
  /** What it said at the end of a turn. `over`: what of its status is over, because the user ended the work after it. */
  | { kind: 'said'; text: string; over?: readonly StatusKind[] }
  /**
   * A message to it, from the user or from the agent of the main chat, with the one that it replies to. `sending`: the
   * engine does not have it yet.
   */
  | { kind: 'to'; text: string; by: Quote['who']; quote?: Quote; sending?: boolean }
  /**
   * What Vecdo told it: that the user lets it do something from their list of what was set aside (`letDoLine`), or that it
   * goes on because nobody answered what it asked (`wentOnLine`).
   */
  | { kind: 'letDo'; text: string }
  /** A question that waits for the user, with its place among all that wait in the main chat. */
  | { kind: 'asked'; question: string; order: number }
  /** A question that was answered, here or in the task, or what became of it instead, see `insteadLine`. */
  | { kind: 'answered'; decisionId: string; question: string; answer: string; byBot?: boolean; instead?: string }
  /** A page it showed, like a plan or a design, with the project of its task, whose page it is. */
  | { kind: 'artifact'; name: string; artifact: string; artifactKind: ArtifactKind; projectId: string }
  /**
   * Pictures and files it showed one after the other in a turn, like screenshots of designs, as the owner chose on
   * 2026-12-10, with its workspace, where their originals are.
   */
  | { kind: 'files'; files: Shown[]; workspaceId: string }
  /**
   * What a turn handed over, like the files it made and its pull request, as the owner chose on 2026-12-10, with its
   * workspace, where the originals of the files are, and its project, whose pages it shows: when the turn ends, however
   * it ends, and before that as soon as an answer of it handed over, like one whose jobs still run.
   */
  | { kind: 'delivered'; handedOver: HandedOver; workspaceId: string; projectId: string }
  /** A turn that did not end well. */
  | { kind: 'ended'; how: 'failed' | 'stopped' | 'paused'; text: string }

/**
 * A line of a task in its main chat: when, which task by its number, its title and its chat, and what. `seq`: the event
 * of the task's chat that it starts with, which keeps the line the same while other tasks add theirs.
 */
export type FamilyLine = { at: number; seq: number; member: number; title: string; chatId: string } & FamilyEvent

/**
 * The lines of one task from its events. Its first message is the job the main chat gave it, which the card of the split
 * shows, so it is left out. `order`: the place of each waiting question in the main chat, by its id. `start`: only what
 * comes after that event has lines, where the beginning of the chat is not read.
 */
export function familyLines(
  member: Member,
  events: ChatEvent[],
  order: ReadonlyMap<string, number>,
  start = 0,
): FamilyLine[] {
  const base = { member: member.number, title: member.task.chat.title, chatId: member.task.chat.id }
  const { id: workspaceId, projectId } = member.task.workspace
  const lines: FamilyLine[] = []
  const questions = new Map<string, string>()
  let started = start > 0 ? 1 : 0
  /** What the agent wrote since it last did something else. */
  let words = ''
  /** The turn of the last line, when that line has files that the next file of the same turn joins. */
  let filesOf: string | null = null
  /** When the last of those files was shown. */
  let filesAt = 0
  /**
   * The last answer of the turn: what the agent said before Vecdo checked or reviewed its work, or before the turn
   * ended. A later answer of the same turn, like after a check that failed, takes its place.
   */
  let said = ''
  /**
   * What the turn handed over, with when and the event that said so: its last list, which has what its answers before
   * handed over too. A main chat has one line for it, at the end of the turn, or where it stands while the turn still
   * runs.
   */
  let handedOver: { list: HandedOver; at: number; seq: number } | null = null
  /** The line of what the turn handed over, once. It starts with the event of the list, which no other line does. */
  const handOver = (at: number) => {
    if (handedOver) {
      const { list, seq } = handedOver
      lines.push({ ...base, at, seq, kind: 'delivered', handedOver: list, workspaceId, projectId })
    }
    handedOver = null
  }
  /** An answer ends here: what follows is not part of it. */
  const answered = () => {
    if (words.trim()) said = words.trim()
    words = ''
  }
  /** What came before the start only says how the first turn after it stands. */
  let begun = start === 0
  for (const { at, seq, event, turnId } of events) {
    if (!begun && seq > start) {
      begun = true
      lines.length = 0
    }
    const before = lines.length
    const here = { ...base, at, seq }
    switch (event.type) {
      case 'turn.started':
        if (started++ > 0) lines.push({ ...here, ...messageOf(event) })
        words = ''
        said = ''
        handedOver = null
        break
      case 'message.added':
        lines.push({ ...here, ...messageOf(event) })
        break
      case 'text.delta':
        words += event.text
        break
      // What the agent hands over comes with an answer.
      case 'delivered':
        answered()
        handedOver = { list: handedOverOf(event.title, event.items), at, seq }
        break
      // The checks and the review of Vecdo come after an answer: until 2026-12-10 they wiped it, so that a task of a
      // project with checks never showed in its main chat what it had said.
      case 'check.waiting':
      case 'check.started':
      case 'review.started':
        answered()
        break
      // What the agent wrote before it did something is no answer.
      case 'tool.started':
      case 'skill.used':
        words = ''
        break
      case 'turn.finished':
      case 'turn.paused':
        // One that only answered, while the user lets its work rest, says what it said as after any turn.
        if (event.type === 'turn.finished' || event.still) {
          answered()
          const isCut = event.type === 'turn.finished' && event.cut === 'rests'
          if (said) lines.push({ ...here, kind: 'said', text: said, ...(isCut ? { over: STAYS_ENDED } : {}) })
          handOver(at)
          break
        }
        handOver(at)
        lines.push({ ...here, kind: 'ended', how: 'paused', text: '' })
        break
      // What an answer handed over before the turn ended badly is still handed over, like in the chat of the task.
      case 'turn.failed':
        handOver(at)
        lines.push({ ...here, kind: 'ended', how: 'failed', text: event.message })
        break
      case 'turn.stopped':
        handOver(at)
        lines.push({ ...here, kind: 'ended', how: 'stopped', text: '' })
        break
      case 'decision.asked': {
        questions.set(event.decisionId, event.title)
        const place = order.get(event.decisionId)
        if (place !== undefined) lines.push({ ...here, kind: 'asked', question: event.title, order: place })
        break
      }
      case 'decision.answered':
        lines.push({
          ...{ ...here, kind: 'answered', decisionId: event.decisionId },
          ...{ question: questions.get(event.decisionId) ?? '', answer: event.answer },
          ...(event.byBot ? { byBot: true } : {}),
          ...(event.instead ? { instead: event.instead } : {}),
        })
        break
      case 'artifact':
        lines.push({
          ...{ ...here, kind: 'artifact', name: event.name, artifact: event.title },
          ...{ artifactKind: event.kind, projectId },
        })
        break
      case 'file.shown': {
        const shown = { file: event.file, title: event.title, from: event.from ?? null }
        const last = lines.at(-1)
        // Shown together: in the same turn, each within a minute of the one before. A later one, like the screenshot
        // after a fix, is a new line at the end, where the user sees it.
        if (last?.kind === 'files' && filesOf === turnId && at - filesAt <= ONE_SPLIT_MS) last.files.push(shown)
        else lines.push({ ...here, kind: 'files', files: [shown], workspaceId })
        filesOf = turnId
        filesAt = at
        continue
      }
    }
    // Another line, or another turn, starts a new line of files.
    if (lines.length > before || event.type === 'turn.started') filesOf = null
  }
  // A turn that still runs, like one that waits for its jobs, which may take hours: what it handed over so far.
  const running: { at: number; seq: number } | null = handedOver
  if (running && running.seq > start) handOver(running.at)
  // What its last answer leaves waits for nobody once the user ended the work, here as in its own chat.
  const last = lines.findLast(({ kind }) => kind === 'said' || kind === 'to')
  if (last?.kind === 'said' && isMarked(member.task.chat)) last.over = ENDS_WITH_IT
  return begun ? lines : []
}

/** A message to a task, as its main chat shows it. */
const messageOf = (
  event: Extract<ChatEvent['event'], { type: 'turn.started' | 'message.added' }>,
): Extract<FamilyEvent, { kind: 'to' | 'letDo' }> =>
  event.letDo
    ? { kind: 'letDo', text: letDoLine(event.letDo) }
    : event.type === 'turn.started' && event.wentOn
      ? { kind: 'letDo', text: wentOnLine(event.wentOn) }
      : {
          ...{ kind: 'to', text: shownOf(event.text, event.chips ?? []), by: writerOf(event) },
          ...(event.quote ? { quote: event.quote } : {}),
        }

/** The tasks a main chat split off at about one time, which one card shows. */
const ONE_SPLIT_MS = 60_000

/** The members in groups of those made at about one time, each with when it was made. */
export function splitsOf(members: Member[]): { at: number; members: Member[] }[] {
  const splits: { at: number; members: Member[] }[] = []
  for (const member of members) {
    const at = member.task.workspace.createdAt
    const last = splits.at(-1)
    const newest = last?.members.at(-1)?.task.workspace.createdAt ?? 0
    if (last && at - newest <= ONE_SPLIT_MS) last.members.push(member)
    else splits.push({ at, members: [member] })
  }
  return splits
}

/**
 * Since when all of a main chat and of its tasks is read, each of which is read back to a message of its own. What came
 * before that would have gaps, so it shows only once the others are read as far back. `null`: from the beginning.
 */
export function readSince(reads: Iterable<Pick<Read, 'start' | 'events'>>): number | null {
  const since = [...reads].flatMap(({ start, events: [first] }) => (start > 0 && first ? [first.at] : []))
  return since.length > 0 ? Math.max(...since) : null
}

/**
 * The blocks of a main chat with the lines of its tasks and the cards of its splits among them, by time. The time of a
 * block of the main chat is that of the event it starts with; something of a task that happened at the same time comes
 * after it. `since`: only what happened then or later (`readSince`).
 */
export function withFamily(
  blocks: Block[],
  events: ChatEvent[],
  lines: FamilyLine[],
  splits: { at: number; members: Member[] }[],
  since: number | null = null,
): Block[] {
  const isRead = (at: number) => since === null || at >= since
  const atOf = new Map(events.map(({ seq, at }) => [String(seq), at]))
  const added: { at: number; block: Block }[] = [
    ...splits.map((split, n) => ({
      at: split.at,
      block: { type: 'split', key: `split:${n}`, members: split.members },
    })),
    ...lines.map((line) => ({
      at: line.at,
      block: { type: 'member', key: `member:${line.member}:${line.seq}`, line },
    })),
  ]
    .map((each) => each as { at: number; block: Block })
    .filter(({ at }) => isRead(at))
    .toSorted((a, b) => a.at - b.at)
  const merged: Block[] = []
  let next = 0
  let time = 0
  for (const block of blocks) {
    time = Math.max(time, atOf.get(String(seqOf(block))) ?? time)
    while (next < added.length && (added[next]?.at ?? 0) < time) merged.push((added[next++] as { block: Block }).block)
    if (isRead(time)) merged.push(block)
  }
  while (next < added.length) merged.push((added[next++] as { block: Block }).block)
  return merged
}

/** A plan, a design or another page of a main chat or of its tasks, as the Tasks panel lists it. */
export interface Plan {
  name: string
  title: string
  kind: ArtifactKind
  /** The task that showed it last, `null` for the main chat. */
  member: number | null
  /** The project of that task, whose page it is. Not said for a page of the main chat itself. */
  projectId?: string
  /** The chat of that task, which may have brought it from another project. */
  chatId?: string
  /** How many times it was shown: the same name again replaces it. */
  version: number
  at: number
}

/** The pages of a main chat and of its tasks, the newest first, from the events of each. `member`: none for its own. */
export function plansOf(chats: { member: Member | null; events: readonly ChatEvent[] }[]): Plan[] {
  const shown = chats
    .flatMap(({ member, events }) =>
      events.flatMap(({ at, event }) => {
        if (event.type !== 'artifact') return []
        const page = { name: event.name, title: event.title, kind: event.kind, member: member?.number ?? null, at }
        const of = member && { projectId: member.task.workspace.projectId, chatId: member.task.chat.id }
        return [{ ...page, ...of }]
      }),
    )
    .toSorted((a, b) => a.at - b.at)
  const plans = new Map<string, Plan>()
  for (const page of shown) {
    const version = (plans.get(page.name)?.version ?? 0) + 1
    plans.set(page.name, { ...page, version })
  }
  return [...plans.values()].toSorted((a, b) => b.at - a.at)
}
