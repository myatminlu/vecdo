import {
  atTime,
  type BotAside,
  type BotGoal,
  type BotLeft,
  type Chat,
  GOES_ON_SOON,
  goesOnWithAll,
  latestOf,
  PULL_NAMES,
  STATE_NAMES,
  stateLine,
  stateOf,
  type WaitsFor,
} from '@vecdo/protocol'
import { asideName } from '../bot/aside.ts'
import { keptChoice, lets, stillThere } from '../parts/filtering.ts'
import { type MarkIs, markOf, NAME_OF_MARK, standsWords } from '../parts/task-marks.ts'
import { hiddenWords, inView } from '../shell/hiding.ts'
import { type BoxEntry, leadOf } from '../shell/lead.ts'
import { latestWords, type Task } from '../shell/plan.ts'
import { pullWords } from '../state/pulls.ts'

// What the Board shows, as the owner chose on 2026-12-30: every task once, by whose turn it is. How a task stands is what the
// engine says of it (`stateOf`), never what an agent claims, and what is the same for several tasks is said once above them.
// Nothing here says how it is laid out (Columns.tsx), so that another layout shows the same. No React here, so that tests
// can check it.

/** Whose turn it is: the user's, an agent's, nobody's for now, or nobody's any more. */
export type ColumnIs = 'needs' | 'works' | 'watches' | 'done'

export const COLUMNS: readonly ColumnIs[] = ['needs', 'works', 'watches', 'done']

/** The mark of each column, the one that its tasks have in every other list. */
export const MARK_OF: Record<ColumnIs, MarkIs> = { needs: 'needs', works: 'works', watches: 'watches', done: 'done' }

/** Said where a column has nothing, so that an empty one does not look broken. */
export const NOTHING_IN: Record<ColumnIs, string> = {
  needs: 'Nothing needs you now.',
  works: 'No agent works now.',
  watches: 'Nothing waits by itself.',
  done: 'Nothing is done yet.',
}

interface Kind {
  column: ColumnIs
  /** What all of its cards have in common. `null`: the name of the column says it. */
  name: string | null
  /** What the user can do about its cards, for the pointer that rests on the name, where a press does not show it. */
  tip?: string
  /** The mark that each of them has in front of it in every other list. */
  mark: MarkIs
  /** Nothing goes on in these by itself, so that an old one is folded away. What goes on never is, however old. */
  rests?: true
}

/** The groups of the columns. Where their newest cards are equally new they stand in this order (`byNewestCard`). */
export const KINDS = {
  now: { column: 'needs', name: 'An agent waits', mark: 'needs' },
  you: { column: 'needs', name: 'Only you can do it', mark: 'asks', rests: true },
  answer: { column: 'needs', name: 'Questions', mark: 'asks', rests: true },
  step: { column: 'needs', name: 'Steps for your yes', mark: 'asks', rests: true },
  goes: {
    ...{ column: 'needs', name: 'Goes on by itself', mark: 'later' },
    tip: 'Each goes on with what its agent recommends when nobody answers. Open one to answer it, or to let it wait for you.',
  },
  asked: {
    ...{ column: 'needs', name: 'Questions, their tasks go on', mark: 'asks', rests: true },
    tip: 'Their tasks went on with the rest. Answer in the chat of the task, or tell Vecdo Bot.',
  },
  aside: {
    ...{ column: 'needs', name: 'Set aside, their tasks go on', mark: 'asks', rests: true },
    tip: 'Their tasks went on without these. Open one to let its task do exactly that, once, or to drop it.',
  },
  problem: { column: 'needs', name: STATE_NAMES.problem, mark: 'problem', rests: true },

  works: { column: 'works', name: null, mark: 'works' },
  looks: { column: 'works', name: 'Vecdo Bot looks at what they ask', mark: 'looks' },
  next: { column: 'works', name: GOES_ON_SOON, mark: 'next' },

  green: { column: 'watches', name: PULL_NAMES.green, mark: 'watches' },
  checks: { column: 'watches', name: PULL_NAMES.running, mark: 'watches' },
  limit: { column: 'watches', name: 'At a limit', mark: 'watches' },
  command: { column: 'watches', name: 'A command still runs', mark: 'watches' },
  tasks: { column: 'watches', name: 'Their own tasks go on', mark: 'watches' },
  first: { column: 'watches', name: 'Looked at before you are asked', mark: 'watches' },
  github: { column: 'watches', name: 'Vecdo asks GitHub', mark: 'watches' },
  time: { column: 'watches', name: 'Later', mark: 'watches' },
  unchecked: { column: 'watches', name: PULL_NAMES.none, mark: 'watches' },
  draft: { column: 'watches', name: 'Drafts', mark: 'watches' },
  other: { column: 'watches', name: 'Something else', mark: 'watches' },
  paused: { column: 'watches', name: STATE_NAMES.paused, mark: 'paused', rests: true },
  stopped: { column: 'watches', name: STATE_NAMES.stopped, mark: 'stopped', rests: true },
  new: { column: 'watches', name: STATE_NAMES.new, mark: 'new', rests: true },

  merged: { column: 'done', name: PULL_NAMES.merged, mark: 'done', rests: true },
  closed: { column: 'done', name: PULL_NAMES.closed, mark: 'done', rests: true },
  finished: { column: 'done', name: 'Without a pull request', mark: 'done', rests: true },
  marked: { column: 'done', name: 'You said it is done', mark: 'marked', rests: true },
} as const satisfies Record<string, Kind>

export type KindIs = keyof typeof KINDS

/** One task on the Board, or what is left for the user of one that goes on without them. */
export interface BoardCard {
  /** The workspace of its task, or the decision of the step, or the chat that asks. */
  id: string
  task: Task
  /** What it needs, waits for or was stopped by, where neither its group nor the mark of its pull request says that. */
  line: string | null
  /** How many more things it asks. */
  more: number
  /** All that it asked before it went on, instead of `line`: in its chat that stands far above by now. */
  asks?: BotLeft['asks']
  /**
   * The time that stands on it and by which it has its place: when something last happened in its task (`latestOf`), and
   * where it is a step or a question of a task that goes on, since when that waits.
   */
  at: number
  /** Which chat asks something at the end of an answer, and since when, by which the user takes it off (`bot.dropLeft`). */
  asked?: { chatId: string; at: number }
  /** Its task goes on: it is a step of it that was set aside, or a question of an answer before. */
  aside?: 'step' | 'question'
}

export interface BoardGroup extends Pick<Kind, 'name' | 'mark' | 'tip'> {
  is: KindIs
  /** What the cards would all say, like when each of them goes on. */
  says: string | null
  cards: BoardCard[]
}

export interface BoardColumn {
  is: ColumnIs
  name: string
  /** How many tasks stand there. Under "Needs you" only those that need the user, as many as in the Decision Box. */
  count: number
  groups: BoardGroup[]
  /** Those that nothing happened in for a week, the newest first. They are counted, and the user opens them. */
  older: BoardCard[]
}

export interface Board {
  columns: BoardColumn[]
  /** How many tasks need the user, whatever the filters leave out: the number of the Decision Box. */
  needs: number
  /** What needs the user in tasks that the filters leave out: a filter never hides that. */
  beyond: BoardCard[]
  /** How many other tasks the filters leave out. */
  out: number
  /** How many tasks there are at all. */
  all: number
}

/** So long a task of which nothing goes on by itself stands open. After that it is one of the older ones. */
const OPEN_MS = 7 * 24 * 60 * 60_000
/** With no more cards than these in a column there is nothing to fold. */
const FITS = 3

const WAITS: Partial<Record<WaitsFor, KindIs>> = {
  ...{ checks: 'checks', limit: 'limit', command: 'command', tasks: 'tasks', github: 'github', time: 'time' },
  ...{ bot: 'first', decider: 'first', main: 'first' },
}

/** In which group a task stands that is not one of those that need the user. `null`: its main chat asks for it. */
function kindOf(chat: Chat): KindIs | null {
  const { is, waitsFor, byUser } = stateOf(chat)
  const [pull] = chat.pulls ?? []
  if (is === 'needs') return null
  if (is === 'works') return chat.lined ? 'next' : waitsFor === 'bot' ? 'looks' : 'works'
  if (is === 'watches') {
    if (waitsFor !== 'pull' || !pull) return (waitsFor && WAITS[waitsFor]) || 'other'
    return pull.is === 'draft' ? 'draft' : pull.is === 'none' ? 'unchecked' : 'green'
  }
  if (is !== 'done') return is
  // Whatever became of its pull request: that may be open still.
  if (byUser) return 'marked'
  return !pull ? 'finished' : pull.is === 'closed' ? 'closed' : 'merged'
}

/** The same for one that needs the user. */
function kindOfNeed({ task, left }: BoxEntry): KindIs {
  const state = stateOf(task.chat)
  if (state.waitsFor === 'you' || state.waitsFor === 'step') return state.waitsFor
  if (left === undefined) return 'now'
  return goesOnWithAll(state) ? 'goes' : 'answer'
}

/** Whether these words are about its pull request, whose mark on the card says the same by its shape and its colour. */
const isOnMark = (words: string, [pull]: NonNullable<Chat['pulls']>): boolean =>
  pull !== undefined && new RegExp(`#${pull.number}(?!\\d)`).test(words)

/** What a card says besides its title: never what the name of its group or the mark of its pull request says already. */
function lineOf(is: KindIs, chat: Chat, now: number): string | null {
  const { what, detail, until, waitsFor } = stateOf(chat)
  const says = what && what !== KINDS[is].name && !isOnMark(what, chat.pulls ?? []) ? what : null
  const own = detail === what ? null : detail
  const when = until !== undefined && until > now ? stateLine({ what: null, until, waitsFor }, now) : null
  if (is === 'problem') return [says, own].filter(Boolean).join(' · ') || null
  // What was left as it is. That the user said so stands above it.
  if (is === 'marked') return own
  // What is asked, and what it looks at again, say more than that it waits.
  if (is === 'looks' || is === 'first') return own ?? says
  if (is === 'time') return [when, own].filter(Boolean).join(' · ') || says
  return when ?? says
}

/** The order of the cards in every group, by the time that stands on them. Those of the same moment stay as they were. */
const newestFirst = (a: BoardCard, b: BoardCard) => b.at - a.at

/**
 * The tasks as the Board shows them. `box`: what needs the user (`boxOf`), the entries of the Decision Box, so that the two
 * have the same tasks and one number. `aside` and `left`: the steps that wait for their yes, and what Vecdo Bot left to them
 * of what tasks asked, of which those stand here by themselves whose tasks go on. `isShown`: whether the filters leave a
 * task.
 */
export function boardOf(
  {
    tasks,
    box,
    aside = [],
    left = [],
    isShown = () => true,
  }: {
    tasks: readonly Task[]
    box: readonly BoxEntry[]
    aside?: readonly BotAside[] | undefined
    left?: readonly BotLeft[] | undefined
    isShown?: (task: Task) => boolean
  },
  now = Date.now(),
): Board {
  const there = new Map(tasks.map((task) => [task.workspace.id, task]))
  const open = tasks.filter(({ workspace }) => workspace.archivedAt === null)
  const needs = new Set(box.map(({ task }) => task.workspace.id))
  const kinds = new Map<KindIs, BoardCard[]>()
  const beyond: BoardCard[] = []
  const put = (is: KindIs, card: BoardCard) => kinds.set(is, [...(kinds.get(is) ?? []), card])
  /** Or beside the columns, where the filters leave its task out. */
  const putNeed = (is: KindIs, card: BoardCard) => {
    if (isShown(card.task)) put(is, card)
    else beyond.push(card)
  }
  for (const entry of box) {
    const { task, need, named = need, updatedAt, left: asked } = entry
    const { asks } = stateOf(task.chat)
    const is = kindOfNeed(entry)
    putNeed(is, {
      ...{ id: task.workspace.id, task, line: named || null, more: (asked ?? 1) - 1, at: updatedAt },
      ...(asked !== undefined && asks ? { asked: { chatId: task.chat.id, at: asks.at } } : {}),
    })
  }
  // Of a task that has ended both are what it needs, and stand with those.
  for (const { workspaceId, chatId, asks, at } of left) {
    const task = there.get(workspaceId)
    if (!task || asks.length === 0 || needs.has(workspaceId)) continue
    putNeed('asked', {
      ...{ id: chatId, task, line: null, more: 0, asks, at, asked: { chatId, at } },
      aside: 'question',
    })
  }
  for (const step of aside) {
    const task = there.get(step.workspaceId)
    if (!task || needs.has(step.workspaceId)) continue
    const { name, which } = asideName(step)
    const line = which ? `${name}: ${which}` : name
    putNeed('aside', { ...{ id: step.decisionId, task, line, more: 0, at: step.at }, aside: 'step' })
  }
  let out = 0
  for (const task of open) {
    if (needs.has(task.workspace.id)) continue
    const is = kindOf(task.chat)
    if (is === null) continue
    if (!isShown(task)) {
      out += 1
      continue
    }
    const line = lineOf(is, task.chat, now)
    put(is, { id: task.workspace.id, task, line, more: 0, at: latestOf(task.chat) })
  }
  return {
    columns: COLUMNS.map((is) => columnOf(is, kinds, now)),
    ...{ needs: box.length, beyond: beyond.toSorted(newestFirst), out, all: open.length },
  }
}

/** Under "Needs you", and not in its number: what can wait while its task goes on, and what a problem stopped. */
export const BESIDES: readonly KindIs[] = ['asked', 'aside', 'problem']
/** First in their column, whatever is newer there: an agent stands still, or the name of the column means just these. */
const FIRST: readonly KindIs[] = ['now', 'works']

/** What no time changes: what waits for the user never comes after what goes on without them. */
const placeOf = (is: KindIs): number => (FIRST.includes(is) ? 0 : is === 'goes' ? 2 : BESIDES.includes(is) ? 3 : 1)

/** The order of the groups of a column, as the owner asked on 2027-01-02: the one with the newest card is first. */
const byNewestCard =
  (kinds: ReadonlyMap<KindIs, BoardCard[]>) =>
  (a: KindIs, b: KindIs): number => {
    const newest = (is: KindIs) => Math.max(...(kinds.get(is) ?? []).map(({ at }) => at))
    return placeOf(a) - placeOf(b) || newest(b) - newest(a)
  }

function columnOf(column: ColumnIs, kinds: ReadonlyMap<KindIs, BoardCard[]>, now: number): BoardColumn {
  const own = (Object.keys(KINDS) as KindIs[])
    .filter((is) => KINDS[is].column === column && kinds.has(is))
    .toSorted(byNewestCard(kinds))
  const all = own.reduce((sum, is) => sum + (kinds.get(is)?.length ?? 0), 0)
  const older: BoardCard[] = []
  const groups = own.flatMap((is): BoardGroup[] => {
    const kind: Kind = KINDS[is]
    const cards = (kinds.get(is) ?? []).filter((card) => {
      const isOld = kind.rests === true && all > FITS && now - card.at > OPEN_MS
      if (isOld) older.push(card)
      return !isOld
    })
    if (cards.length === 0) return []
    const says = column === 'needs' ? null : sharedLine(cards)
    const shown = says === null ? cards : cards.map((card) => ({ ...card, line: null }))
    const tip = kind.tip ? { tip: kind.tip } : {}
    return [{ ...{ is, name: kind.name, mark: kind.mark, says }, ...tip, cards: shown.toSorted(newestFirst) }]
  })
  const besides = BESIDES.reduce((sum, is) => sum + (KINDS[is].column === column ? (kinds.get(is)?.length ?? 0) : 0), 0)
  return {
    ...{ is: column, name: STATE_NAMES[column], count: all - besides, groups },
    older: older.toSorted(newestFirst),
  }
}

/** Whether an agent works in one of the tasks of a column now: not one that waits for its turn or for what somebody says. */
export const hasWork = ({ groups }: Pick<BoardColumn, 'groups'>): boolean => groups.some(({ is }) => is === 'works')

/** What all of several cards say, so that it is said once. */
function sharedLine(cards: readonly BoardCard[]): string | null {
  const [first] = cards
  return cards.length > 1 && first?.line && cards.every(({ line }) => line === first.line) ? first.line : null
}

/** The first of the tasks that need the user, as it stands on the Board, to name it where there is room for one. */
export function firstNeed(box: readonly BoxEntry[], now = Date.now()): Task | null {
  const { columns } = boardOf({ tasks: box.map(({ task }) => task), box }, now)
  const [first] = columns.flatMap(({ groups, older }) => [...groups.flatMap(({ cards }) => cards), ...older])
  return first?.task ?? null
}

/** The choices of a question, as they stand under it. */
export const choicesOf = ({ options, recommended }: BotLeft['asks'][number]): string =>
  options.map((one) => (one === recommended ? `${one} (recommended)` : one)).join(' · ')

/** What the time of a card is (`latestWords`), or since when a step or a question of a task that goes on has waited. */
export const timeWords = ({ at, aside }: Pick<BoardCard, 'at' | 'aside'>, now = Date.now()): string =>
  aside ? `Since ${atTime(at, now).replace(/^(?:at|on) /, '')}` : latestWords(at, now)

/**
 * All that a card shows, for who hears the screen: its title first, and in words what its marks and its place on the Board
 * say to the eye. `project`: the name of that.
 */
export function cardWords(
  card: BoardCard,
  { project, led, unread }: { project: string; led: boolean; unread: boolean },
  now = Date.now(),
): string {
  const { task, line, more, asks = [] } = card
  const { chat } = task
  const pulls = chat.pulls ?? []
  const { what } = stateOf(chat)
  // Its pull request says itself how it stands, after this.
  const says = what && isOnMark(what, pulls) ? NAME_OF_MARK[markOf(chat)] : standsWords(chat, now)
  // What is not in that yet: a step that was set aside is not what its task says of itself.
  const besides = (line ?? '')
    .split(' · ')
    .filter((part) => !says.includes(part) && !(isOnMark(part, pulls) && part === what))
    .join(' · ')
  const parts = [
    ...[chat.title, project, says],
    besides && more > 0 ? `${besides} +${more}` : besides,
    ...asks.map((ask) => [ask.text, choicesOf(ask)].filter(Boolean).join(' ')),
    ...pulls.map((pull) => pullWords({ number: pull.number, now: pull }, now)),
    ...[timeWords(card, now), led ? 'Led by Vecdo Bot' : '', unread ? 'Unread' : '', hiddenWords(task) ?? ''],
  ]
  // A question ends with its own sign.
  return parts.filter(Boolean).reduce((all, part) => `${all}${/[.?!…။]$/.test(all) ? ' ' : '. '}${part}`)
}

/** A goal of Vecdo Bot with its tasks on the Board, by which the user looks at only those. */
export interface BoardGoal {
  /** Its title, because the engine gives it no other name. */
  id: string
  /** The workspaces of the tasks of its steps, and of those that these split off. */
  tasks: ReadonlySet<string>
}

/** The goals that have tasks there. One of which all tasks were put away filters nothing. */
export function goalsOf(goals: readonly BotGoal[], tasks: readonly Task[], chats: Chat[]): BoardGoal[] {
  const open = tasks.filter(({ workspace }) => workspace.archivedAt === null)
  const mainOf = new Map(open.map((task) => [task.workspace.id, leadOf(task, chats)]))
  const byTitle = new Map<string, Set<string>>()
  for (const { title, steps } of goals) {
    const own = byTitle.get(title) ?? new Set()
    for (const { task } of steps) if (task) own.add(task.workspaceId)
    byTitle.set(title, own)
  }
  return [...byTitle].flatMap(([id, steps]) => {
    const belongs = (task: string): boolean => {
      // A task that was split off can split off others, but none belongs to itself.
      const seen = new Set<string>()
      let at: string | null = task
      while (at !== null && !seen.has(at)) {
        if (steps.has(at)) return true
        seen.add(at)
        at = mainOf.get(at) ?? null
      }
      return false
    }
    const own = new Set([...mainOf.keys()].filter(belongs))
    return own.size > 0 ? [{ id, tasks: own }] : []
  })
}

/** What the user chose to see on the Board, and how: kept in the window, like the view of the sidebar. */
export interface BoardView {
  projects: string[]
  /** The titles of goals. */
  goals: string[]
  /** The hidden tasks, the others, or both (shell/hiding.ts). With nothing chosen all but the hidden ones, as always. */
  visibility: string[]
  /** The columns that are folded to their names. */
  folded: ColumnIs[]
  /** In a narrow window there is room for "Needs you" and one other column: which one. */
  beside: Exclude<ColumnIs, 'needs'>
}

export const DEFAULT_BOARD: BoardView = { projects: [], goals: [], visibility: [], folded: [], beside: 'works' }

/** The view as it was kept. What this version does not know is as at the start. */
export function keptBoard(kept: unknown): BoardView {
  if (!kept || typeof kept !== 'object') return DEFAULT_BOARD
  const { projects, goals, visibility, folded, beside } = kept as Partial<Record<keyof BoardView, unknown>>
  const known = COLUMNS.filter((is) => Array.isArray(folded) && folded.includes(is))
  return {
    ...{ projects: keptChoice(projects), goals: keptChoice(goals), visibility: keptChoice(visibility) },
    // One column always stays open.
    folded: known.length < COLUMNS.length ? known : [],
    beside: beside === 'watches' || beside === 'done' ? beside : 'works',
  }
}

/**
 * The view as it can be shown: a project without a task and a goal that is over filter nothing, so that what the user
 * cannot choose in the list never empties the Board.
 */
export function viewOf(view: BoardView, projects: readonly { id: string }[], goals: readonly BoardGoal[]): BoardView {
  const there = { projects: stillThere(view.projects, projects), goals: stillThere(view.goals, goals) }
  return there.projects === view.projects && there.goals === view.goals ? view : { ...view, ...there }
}

/** Whether the filters leave a task: one of these projects, of one of these goals, and hidden or not. */
export function shownBy(
  { projects, goals, visibility }: Pick<BoardView, 'projects' | 'goals' | 'visibility'>,
  known: readonly BoardGoal[],
): (task: Task) => boolean {
  const chosen = known.filter(({ id }) => goals.includes(id))
  return (task) => {
    const { id, projectId } = task.workspace
    if (!lets(projects, projectId) || !inView(visibility, task)) return false
    return goals.length === 0 || chosen.some(({ tasks }) => tasks.has(id))
  }
}
