import { findStatus, GOES_ON_SOON, type GoesOn, goesOnWithAll, nameOfState, type Stood, stateOf } from '@vecdo/protocol'
import { leftLine } from '../parts/task-marks.ts'
import { isAway } from '../shell/hiding.ts'
import type { BoxEntry } from '../shell/lead.ts'
import type { Task } from '../shell/plan.ts'
import { unanswered } from '../task/goes-on.ts'
import type { Block } from '../task/transcript.ts'

// "Needs you" of the Decision Box, where all that waits for the user is answered at once: who gave work to ten tasks and
// went away comes back to one page, and not to ten chats. Which tasks need them, and which of these go on by themselves,
// only the engine says. No React here, so that tests can check it.

/** Where a task stands there: among those that wait for the user, or among those that go on without them. */
export type Group = 'waits' | 'goes'

export interface Placed {
  entry: BoxEntry
  group: Group
  /** It needs them now. It did when it came there, and has one quiet line once they answered, here or elsewhere. */
  open: boolean
}

const groupOf = ({ task: { chat }, left }: BoxEntry): Group =>
  left !== undefined && goesOnWithAll(stateOf(chat)) ? 'goes' : 'waits'

/** Whether a task asks what it asked before, by when that was. */
const asksTheSame = (one: BoxEntry, other: BoxEntry): boolean =>
  (one.left === undefined) === (other.left === undefined) &&
  stateOf(one.task.chat).asks?.at === stateOf(other.task.chat).asks?.at

/** Whether they hid a task while it stood on the page. One that was hidden before, and came because it needed them, stays. */
const hidSince = (was: Task, now: Task): boolean => isAway(now) && now.workspace.hiddenAt !== was.workspace.hiddenAt

/**
 * The tasks of the page, each where it was since the page opened (`before`), and what came since after them, so that
 * nothing moves away under the pointer of who is answering: not when one of them is answered, nor when one that goes on by
 * itself is held because they began to answer it. With other questions its group is worked out anew. What is archived or
 * hidden meanwhile leaves, and so does what they put away here (`putAway`: when it asked that, by the workspace of the task).
 */
export function placed(
  before: readonly Placed[],
  box: readonly BoxEntry[],
  tasks: readonly Task[],
  putAway: ReadonlyMap<string, number> = new Map(),
): Placed[] {
  const now = new Map(box.map((entry) => [entry.task.workspace.id, entry]))
  const kept = before.flatMap(({ entry: was, group }): Placed[] => {
    const { id } = was.task.workspace
    const entry = now.get(id)
    now.delete(id)
    if (entry) return [{ entry, group: asksTheSame(was, entry) ? group : groupOf(entry), open: true }]
    const asked = stateOf(was.task.chat).asks?.at
    if (asked !== undefined && putAway.get(id) === asked) return []
    const task = tasks.find(({ workspace }) => workspace.id === id)
    if (!task || task.workspace.archivedAt !== null || hidSince(was.task, task)) return []
    return [{ entry: { ...was, task }, group, open: false }]
  })
  return [...kept, ...[...now.values()].map((entry) => ({ entry, group: groupOf(entry), open: true }))]
}

/** The first tasks of a group, up to so many that need the user, with the lines of those that did among them. */
export function firstOf(all: readonly Placed[], most: number): readonly Placed[] {
  let count = 0
  const end = all.findIndex(({ open }) => open && ++count > most)
  return end === -1 ? all : all.slice(0, end)
}

/** What the line of a task says once it does not need them any more, by how it stands now. */
export function sinceWords(chat: Stood): string {
  const state = stateOf(chat)
  if (state.is === 'works') return chat.lined ? GOES_ON_SOON : 'Goes on now'
  return leftLine(chat)?.text ?? nameOfState(state)
}

export type LeftBlock = Extract<Block, { type: 'left' }>

/**
 * The cards of a chat that ask them something now, the same that the chat shows, but for a question that its agent waits
 * for, which has a card of its own. With those that were open on the page before (`seen`), which say what became of them.
 */
export const cardsOf = (blocks: readonly Block[], seen: ReadonlySet<string> = new Set()): LeftBlock[] =>
  blocks.filter(
    (block): block is LeftBlock =>
      block.type === 'left' && !block.superseded && !block.left?.decisionId && (block.open || seen.has(block.id)),
  )

/** With what a task goes on when nobody answers, each question with its answer. Nothing before its card is there. */
export function goesWith(cards: readonly LeftBlock[], goesOn: GoesOn): { what: string; answer: string }[] {
  const card = cards.findLast(({ open, turnId }) => open && turnId === goesOn.turnId)
  const items = card?.left?.items ?? []
  if (!card) return []
  const { goes } = unanswered({ goesOn, stays: null }, items, card.source, card.carry ?? [])
  return items.flatMap(({ what }, n) => {
    const answer = goes.get(n)
    return answer === undefined ? [] : [{ what, answer }]
  })
}

/**
 * What the agent said before it asked, so that nobody has to open the chat to know what the question is about: before this
 * card, or last of all for a question that waits now. `null` where it said nothing since somebody wrote there.
 */
export function saidBefore(blocks: readonly Block[], card: LeftBlock | undefined): string | null {
  const until = blocks.slice(0, card ? blocks.indexOf(card) : blocks.length)
  const since = until.slice(until.findLastIndex(({ type }) => type === 'user') + 1)
  const said = since.findLast((block) => block.type === 'text')
  return said?.type === 'text' && said.text.trim() ? said.text : null
}

/** So much of an answer is looked at for its first lines. */
const FIRST_PART = 1_500

/**
 * The first words of an answer as they read, for two lines: without its status, which the cards show, without code and
 * tables, and without the marks of Markdown. Of one that is nothing else than its status, the first thing that it says there.
 */
export function firstWords(answer: string): string {
  const status = findStatus(answer)
  const own = plain(status ? answer.slice(0, status.start) : answer)
  if (own || !status) return own
  return plain(status.status?.find(({ kind, items }) => kind !== 'decide' && items.length > 0)?.items[0] ?? '')
}

const plain = (text: string): string =>
  text
    .slice(0, FIRST_PART)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/^[ \t]*(?:>[ \t]*)*(?:(?:#{1,6}|[-*+]|\d+[.)])[ \t]+)?/gm, '')
    .replace(/^[ \t]*\|.*$|^[ \t:|-]+$/gm, ' ')
    .replace(/(?<=\S)[*`]+|[*`]+(?=\S)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
