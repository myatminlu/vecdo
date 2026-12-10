import type { ArtifactKind, ChatEvent } from '@vecdo/protocol'
import type { Member } from '../shell/lead.ts'
import { type HandedOver, handedOverOf } from './delivered.ts'
import type { Block } from './transcript.ts'

// What the tasks of a main chat did, said and were asked, as lines of the main chat in the order they happened, so that
// the user follows and manages all of them from there. No React here, so that tests can check it.

/** What happened in a task of a main chat, for one line of the main chat. */
export type FamilyEvent =
  /** What it said at the end of a turn. */
  | { kind: 'said'; text: string }
  /** A message to it, from the user or from the agent of the main chat. */
  | { kind: 'to'; text: string }
  /** A question that waits for the user, with its place among all that wait in the main chat. */
  | { kind: 'asked'; question: string; order: number }
  /** A question that was answered, here or in the task. */
  | { kind: 'answered'; question: string; answer: string }
  /** A page it showed, like a plan or a design. */
  | { kind: 'artifact'; name: string; artifact: string; artifactKind: ArtifactKind }
  /**
   * What it handed over with the answer of a turn that ended, like the files it made and its pull request, as the owner
   * chose on 2026-12-10, with its workspace, where the originals of the files are.
   */
  | { kind: 'delivered'; handedOver: HandedOver; workspaceId: string }
  /** A turn that did not end well. */
  | { kind: 'ended'; how: 'failed' | 'stopped'; text: string }

/** What an agent said at the end of its work, with what it handed over with it. */
interface Answer {
  text: string
  handedOver: HandedOver | null
}

/** A line of a task in its main chat: when, which task by its number and title, and what. */
export type FamilyLine = { at: number; member: number; title: string } & FamilyEvent

/**
 * The lines of one task from its events. Its first message is the job the main chat gave it, which the card of the split
 * shows, so it is left out. `order`: the place of each waiting question in the main chat, by its id.
 */
export function familyLines(member: Member, events: ChatEvent[], order: ReadonlyMap<string, number>): FamilyLine[] {
  const base = { member: member.number, title: member.task.chat.title }
  const lines: FamilyLine[] = []
  const questions = new Map<string, string>()
  let started = 0
  /** What the agent wrote since it last did something else. */
  let words = ''
  /** What it handed over with what it wrote. */
  let handedOver: HandedOver | null = null
  /**
   * The last answer of the turn: what the agent said before Vecdo checked or reviewed its work, or before the turn
   * ended, with what it handed over with it. A later answer of the same turn, like after a check that failed, takes its
   * place, with its own.
   */
  let answer: Answer | null = null
  /** The answer ends here: what follows is not part of it. Gives the last answer of the turn so far. */
  const answered = (): Answer | null => {
    if (words.trim() || handedOver) answer = { text: words.trim(), handedOver }
    words = ''
    handedOver = null
    return answer
  }
  for (const { at, event } of events) {
    switch (event.type) {
      case 'turn.started':
        if (started++ > 0) lines.push({ ...base, at, kind: 'to', text: event.text })
        words = ''
        handedOver = null
        answer = null
        break
      case 'message.added':
        lines.push({ ...base, at, kind: 'to', text: event.text })
        break
      case 'text.delta':
        words += event.text
        break
      case 'delivered':
        handedOver = handedOverOf(event.title, event.items)
        break
      // What the agent wrote before it did something is no answer, unless it handed something over with it, like an
      // answer that ended while its jobs still ran.
      case 'tool.started':
      case 'skill.used':
        if (handedOver) answered()
        words = ''
        break
      // The checks and the review of Vecdo come after an answer.
      case 'check.started':
      case 'review.started':
        answered()
        break
      case 'turn.finished': {
        const said = answered()
        if (said?.text) lines.push({ ...base, at, kind: 'said', text: said.text })
        if (said?.handedOver)
          lines.push({
            ...{ ...base, at, kind: 'delivered' },
            ...{ handedOver: said.handedOver, workspaceId: member.task.workspace.id },
          })
        answer = null
        break
      }
      case 'turn.failed':
        lines.push({ ...base, at, kind: 'ended', how: 'failed', text: event.message })
        break
      case 'turn.stopped':
        lines.push({ ...base, at, kind: 'ended', how: 'stopped', text: '' })
        break
      case 'decision.asked': {
        questions.set(event.decisionId, event.title)
        const place = order.get(event.decisionId)
        if (place !== undefined) lines.push({ ...base, at, kind: 'asked', question: event.title, order: place })
        break
      }
      case 'decision.answered':
        lines.push({
          ...{ ...base, at, kind: 'answered' },
          ...{ question: questions.get(event.decisionId) ?? '', answer: event.answer },
        })
        break
      case 'artifact':
        lines.push({ ...base, at, kind: 'artifact', name: event.name, artifact: event.title, artifactKind: event.kind })
        break
    }
  }
  return lines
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
 * The blocks of a main chat with the lines of its tasks and the cards of its splits among them, by time. The time of a
 * block of the main chat is that of the event it starts with; something of a task that happened at the same time comes
 * after it.
 */
export function withFamily(
  blocks: Block[],
  events: ChatEvent[],
  lines: FamilyLine[],
  splits: { at: number; members: Member[] }[],
): Block[] {
  const atOf = new Map(events.map(({ seq, at }) => [String(seq), at]))
  const added: { at: number; block: Block }[] = [
    ...splits.map((split, n) => ({
      at: split.at,
      block: { type: 'split', key: `split:${n}`, members: split.members },
    })),
    ...lines.map((line, n) => ({ at: line.at, block: { type: 'member', key: `member:${line.member}:${n}`, line } })),
  ]
    .map((each) => each as { at: number; block: Block })
    .toSorted((a, b) => a.at - b.at)
  const merged: Block[] = []
  let next = 0
  let time = 0
  for (const block of blocks) {
    time = Math.max(time, atOf.get(block.key) ?? time)
    while (next < added.length && (added[next]?.at ?? 0) < time) merged.push((added[next++] as { block: Block }).block)
    merged.push(block)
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
  /** How many times it was shown: the same name again replaces it. */
  version: number
  at: number
}

/** The pages of a main chat and of its tasks, the newest first. */
export function plansOf(own: Block[], ownEvents: ChatEvent[], lines: FamilyLine[]): Plan[] {
  const atOf = new Map(ownEvents.map(({ seq, at }) => [String(seq), at]))
  const shown = [
    ...own.flatMap((block) =>
      block.type === 'artifact'
        ? [{ name: block.name, title: block.title, kind: block.kind, member: null, at: atOf.get(block.key) ?? 0 }]
        : [],
    ),
    ...lines.flatMap((line) =>
      line.kind === 'artifact'
        ? [{ name: line.name, title: line.artifact, kind: line.artifactKind, member: line.member, at: line.at }]
        : [],
    ),
  ].toSorted((a, b) => a.at - b.at)
  const plans = new Map<string, Plan>()
  for (const page of shown) {
    const version = (plans.get(page.name)?.version ?? 0) + 1
    plans.set(page.name, { ...page, version })
  }
  return [...plans.values()].toSorted((a, b) => b.at - a.at)
}
