import { type ComputerLook, type ComputerMoment, type ComputerNow, memoryText } from '@vecdo/protocol'

// The charts of the tab Computer, as the owner chose on 2027-01-02: how busy the processors, the memory and the graphics
// processor were in the last ten minutes. What stands where in them, and in which words, without React, so that tests can
// check it.

const MINUTE = 60_000
/** They go back this far, or as far as something was measured. */
const FAR_MS = 10 * MINUTE
/** At first they show this much at least, so that two moments do not fill all of them. */
const NEAR_MS = 30_000
/** No line joins two moments that are further apart, because nobody measured between them. */
const APART_MS = 45_000

/** A part of a chart, like what programs did of all that the processors did. It stands on the part before it. */
export interface Part {
  name: string
  /** What it is drawn in, of tokens.css. */
  colour: string
  /** How much it was, `null` where nobody knows. */
  of: (one: ComputerMoment) => number | null
  says: (value: number) => string
}

/** A moment: where it stands, from 0 at the left to 1 at the right, and how much each part was. */
export interface Mark {
  x: number
  /** How long before the newest moment. */
  ago: number
  values: number[]
}

/** All that a chart draws, in a box of 1000 by 100. */
export interface Drawn {
  marks: Mark[]
  /** For each part its line, all that is below it, and where it ends at the right, in percent from the top. */
  shapes: { line: string; area: string; end: number }[]
}

/** How far back the charts go. All of them show the same time, also one of which less is known. */
export function spanOf(history: readonly ComputerMoment[]): number {
  const [first, last] = [history[0], history.at(-1)]
  return first && last ? Math.min(FAR_MS, Math.max(NEAR_MS, last.at - first.at)) : NEAR_MS
}

/** `most`: how much fills all of it. `null`: nothing of these parts was measured. */
export function drawn(history: readonly ComputerMoment[], parts: readonly Part[], most: number): Drawn | null {
  const [span, newest] = [spanOf(history), history.at(-1)?.at ?? 0]
  const marks = history.flatMap((one): Mark[] => {
    const values = parts.flatMap(({ of }) => of(one) ?? [])
    const ago = newest - one.at
    return values.length === parts.length && ago <= span ? [{ x: 1 - ago / span, ago, values }] : []
  })
  if (marks.length === 0) return null
  const runs: Mark[][] = []
  for (const [n, mark] of marks.entries()) {
    const before = marks[n - 1]
    if (before && before.ago - mark.ago <= APART_MS) runs.at(-1)?.push(mark)
    else runs.push([mark])
  }
  const shapes = parts.map((_, part) => {
    const topOf = ({ values }: Mark) => {
      const sum = values.slice(0, part + 1).reduce((all, value) => all + value, 0)
      return 100 - Math.min(100, Math.max(0, (sum / most) * 100))
    }
    const point = (mark: Mark) => `${(mark.x * 1000).toFixed(1)} ${topOf(mark).toFixed(2)}`
    const lines = runs.map((run) => ({ run, line: `M${run.map(point).join('L')}` }))
    return {
      // One alone is a dot, which its round ends draw.
      line: lines.map(({ run, line }) => (run.length === 1 ? `${line}l0 0` : line)).join(''),
      area: lines
        .filter(({ run }) => run.length > 1)
        .map(({ run, line }) => `${line}V100H${((run[0]?.x ?? 0) * 1000).toFixed(1)}Z`)
        .join(''),
      end: topOf(marks.at(-1) as Mark),
    }
  })
  return { marks, shapes }
}

/** The moment nearest to a place in the chart, by its number. */
export const nearest = (marks: readonly Mark[], x: number): number =>
  marks.reduce((best, mark, n) => (Math.abs(mark.x - x) < Math.abs((marks[best] as Mark).x - x) ? n : best), 0)

/** Where the keys lead from a moment, `null` for a key that leads nowhere. */
export function stepBy(key: string, at: number, count: number): number | null {
  const to = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: count - 1 }[key]
  return to === undefined ? null : Math.min(count - 1, Math.max(0, to))
}

/** "Now", "40 s ago" or "2 min 10 s ago". */
export function agoText(ms: number): string {
  const all = Math.round(ms / 1000)
  if (all === 0) return 'Now'
  const [minutes, seconds] = [Math.floor(all / 60), all % 60]
  return `${[minutes && `${minutes} min`, seconds && `${seconds} s`].filter(Boolean).join(' ')} ago`
}

/** What stands under a chart, from its left to its right. The middle is named only in the whole ten minutes. */
export function axisOf(span: number): string[] {
  const minutes = Math.round(span / MINUTE)
  if (minutes >= 10) return ['10 min ago', '5 min', 'now']
  return [minutes >= 2 ? `${minutes} min ago` : agoText(span), 'now']
}

const percentText = (value: number) => `${value.toFixed(1)}%`

export const PROCESSORS: readonly Part[] = [
  { name: 'System', colour: 'var(--chart-system)', of: ({ system }) => system, says: percentText },
  { name: 'User', colour: 'var(--chart-user)', of: ({ user }) => user, says: percentText },
]

export const MEMORY: readonly Part[] = [
  { name: 'Memory', colour: 'var(--chart-memory)', of: ({ memory }) => memory, says: memoryText },
]

export const GRAPHICS: readonly Part[] = [
  {
    ...{ name: 'Graphics', colour: 'var(--chart-graphics)', of: ({ graphics }) => graphics },
    says: (value) => `${Math.round(value)}%`,
  },
]

/** What is left of the processors, and who has the rest, beside their chart. They add up to all of it as they stand there. */
export function processorWords({ busy, user }: ComputerNow['cpu']): { name: string; colour: string; value: string }[] {
  const taken =
    user === undefined
      ? [{ name: 'Busy', colour: 'var(--chart-user)', value: percentText(busy) }]
      : [
          { name: 'User', colour: 'var(--chart-user)', value: percentText(user) },
          { name: 'System', colour: 'var(--chart-system)', value: percentText(Math.max(0, busy - user)) },
        ]
  const left = taken.reduce((all, { value }) => all - Number.parseFloat(value), 100)
  return [{ name: 'Available', colour: 'var(--chart-track)', value: percentText(Math.max(0, left)) }, ...taken]
}

/** What holds the memory that is used. */
export interface Share {
  name: string
  colour: string
  bytes: number
}

/**
 * The memory that is used, by who holds it. Programs share some of it, so all of them together may hold more than what is
 * used: then these are their shares of that. What no program holds is the system's. Nothing stands there for who holds
 * next to nothing.
 */
export function sharesOf({ memory, holds, docker }: ComputerLook): Share[] | null {
  const { used, total } = memory
  if (!holds || used === null) return null
  const inDocker = Math.min(holds.others, docker.memory ?? 0)
  const held: Share[] = [
    { name: 'Tasks', colour: 'var(--chart-system)', bytes: holds.tasks ?? 0 },
    // Where the system does not say in which folder a program works, nobody knows which are of tasks.
    {
      ...{ name: holds.tasks === null ? 'Programs' : 'Other apps', colour: 'var(--chart-user)' },
      bytes: holds.others - inDocker,
    },
    { name: 'Docker', colour: 'var(--chart-memory)', bytes: inDocker },
  ]
  const all = held.reduce((sum, { bytes }) => sum + bytes, 0)
  const scale = all > used ? used / all : 1
  const shares = [
    ...held.map((one) => ({ ...one, bytes: one.bytes * scale })),
    { name: 'System', colour: 'var(--text-quiet)', bytes: used - all * scale },
  ]
  return shares.filter(({ bytes }) => bytes >= total / 200)
}

/** How warm it is, in four steps. */
export const HEAT_STEPS = ['normal', 'warm', 'high', 'critical'] as const
