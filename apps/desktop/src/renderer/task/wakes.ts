import type { Woke } from '@vecdo/protocol'
import { type Block, checksLook, countSince, hasFailed, type Shown, timeOfDay, timesOf } from './transcript.ts'

// What the chat of Vecdo Bot shows of the times that Vecdo woke it, as the owner chose on 2026-12-30: about a hundred a day,
// after most of which there is nothing to tell them. Those stand behind one line for a stretch of time, and what led to an
// answer stands behind the names of its tasks. Nothing that the user has to know is folded away: only a wake-up of a kind
// that is known here, whose turn ended by itself, with steps of which none failed and none was refused. How the tasks of a
// fold stand now is on its line (WakeFold.tsx). No React here, so that tests can check it.

type Step = Extract<Block, { type: 'activity' | 'skill' }>

/** One time that Vecdo woke the chat, and what its agent did then. */
export interface Wake {
  key: string
  woke: Woke
  at: number
  steps: Step[]
}

/** Wake-ups one after the other after which there was nothing to tell the user. */
export interface QuietBlock {
  type: 'quiet'
  key: string
  wakes: Wake[]
  /** The tasks of which nothing later in the chat tells, so that each is shown once: where it was last. */
  tasks: string[]
}

/** What a chat shows that folds them. */
export type Folded = Shown | QuietBlock

/** What an answer is about: the tasks for which Vecdo woke the chat. `folded`: its line and its steps stand behind them. */
export interface Lead {
  wake: Wake
  folded: boolean
}

/**
 * The news of a task that may be folded, because how the task stands says it as long as it is so. Of any other, like a
 * branch that is red after a merge, two tasks that write to each other on and on, or one of an engine to come, nothing
 * else in the window would tell.
 */
const FOLDS: ReadonlySet<string> = new Set([
  ...['task.finished', 'task.asks', 'task.left', 'task.failed', 'task.waits', 'task.stuck', 'task.unsolved'],
  ...['task.handed', 'task.managed', 'task.open', 'pull.red', 'pull.green'],
])

type WakeBlock = Extract<Block, { type: 'user' }> & { woke: Woke }

const isWake = (block: Shown | undefined): block is WakeBlock => block?.type === 'user' && block.woke !== undefined

/**
 * That the user handed something over, that nothing ran for a while, and what the bot waited for, like a pull request that
 * was closed, is told by itself: no task has it on its mark.
 */
const mayFold = ({ tasks, away, everything, projects = [], waited = [] }: Woke): boolean =>
  !away && !everything && projects.length + waited.length === 0 && tasks.every(({ kind }) => FOLDS.has(kind))

/** Steps with nothing in them that the user has to see: none failed, was refused or is still under way. */
function isQuiet(block: Shown | undefined): block is Step {
  if (block?.type === 'skill') return block.uses.every(({ ok }) => ok !== false)
  if (block?.type !== 'activity') return false
  const { tools, checks, waits, review } = block
  return (
    !waits &&
    !review &&
    checks.length === 0 &&
    !checksLook(block) &&
    !tools.some((one) => one.instead || hasFailed(one))
  )
}

/** Its turn ended by itself, without a review that found something. */
const isOver = (block: Shown | undefined): boolean => block?.type === 'worked' && block.review === undefined

export function withWakesFolded(blocks: readonly Shown[]): { shown: Folded[]; leads: ReadonlyMap<string, Lead> } {
  const shown: Folded[] = []
  const leads = new Map<string, Lead>()
  /** Where each task woke the chat last. */
  const last = new Map<string, string>()
  for (const block of blocks)
    if (isWake(block)) for (const task of block.woke.tasks) last.set(task.workspaceId, block.key)
  let quiet: Wake[] = []
  /** `next`: what stands after them, whose key they have, so that they stay the same when earlier ones are read. */
  const tell = (next: string) => {
    if (quiet.length === 0) return
    const tasks = quiet.flatMap(({ key, woke }) =>
      woke.tasks.filter(({ workspaceId }) => last.get(workspaceId) === key),
    )
    const ids = [...new Set(tasks.map(({ workspaceId }) => workspaceId))]
    shown.push({ type: 'quiet', key: `quiet:${next}`, wakes: quiet, tasks: ids })
    quiet = []
  }
  for (let at = 0; at < blocks.length; ) {
    const block = blocks[at] as Shown
    if (!isWake(block)) {
      tell(block.key)
      shown.push(block)
      at++
      continue
    }
    const steps: Step[] = []
    let end = at + 1
    for (let step = blocks[end]; isQuiet(step); step = blocks[++end]) steps.push(step)
    const next = blocks[end]
    const { key, woke } = block
    const wake: Wake = { key, woke, at: block.at, steps }
    if (mayFold(woke) && isOver(next)) {
      quiet.push(wake)
      at = end + 1
      continue
    }
    tell(key)
    if (next?.type === 'text' && woke.tasks.length > 0) {
      const folded = mayFold(woke)
      leads.set(next.key, { wake, folded })
      if (folded) {
        at = end
        continue
      }
    }
    shown.push(block)
    at++
  }
  tell('end')
  return { shown, leads }
}

/** How many of the last blocks of a chat are news: what stands behind the line of its quiet wake-ups is none. */
export function freshSince(blocks: readonly Block[], seen: string | undefined): number {
  // All of it is folded first: the last one that they saw can stand in the middle of a wake-up that is folded by now.
  const later = new Set(blocks.slice(blocks.length - countSince(blocks, seen)).map(({ key }) => key))
  return withWakesFolded(blocks).shown.filter(({ type, key }) => type !== 'quiet' && later.has(key)).length
}

/** What the line of quiet wake-ups says. */
export const quietWords = (count: number): string =>
  `Woke ${count === 1 ? 'once' : `${count} times`}, nothing to tell you`

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const isSameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

/** When they were, by the clock of the user: like "7:00 – 11:02 am", and with the day where that is another one. */
export function stretchOf(from: number, to: number, now = Date.now()): string {
  if (isSameDay(from, to)) return isSameDay(to, now) ? timesOf(from, to) : `${DAY.format(from)}, ${timesOf(from, to)}`
  return `${DAY.format(from)}, ${timeOfDay(from)} – ${DAY.format(to)}, ${timeOfDay(to)}`
}
