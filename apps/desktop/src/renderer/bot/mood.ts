import type { Chat, Decision } from '@vecdo/protocol'
import type { BotLook } from './plan.ts'

// How the character of Vecdo Bot looks (Character.tsx), from what the engine says and never from what the bot says of
// itself, so that its face is always true. No React here, so that tests can check it.

/**
 * `asking`: a question waits for the user. `serious`: a permission does, so the character keeps a straight face and does
 * not move, because nobody should say yes to deleting something for a friendly face. `down`: it was stopped or cannot
 * work. `done`: one of its tasks has just finished.
 */
export type Mood = 'quiet' | 'asleep' | 'working' | 'asking' | 'serious' | 'done' | 'down'

/** How long it is glad that a task finished. */
export const GLAD_MS = 6_000
/** After how long without anything to do it sleeps. */
export const SLEEPS_MS = 10 * 60_000

/** What asks for no permission. Every other kind is serious, also one that a newer engine brings. */
const FRIENDLY: ReadonlySet<Decision['category']> = new Set(['question', 'signIn'])

export interface Moment {
  look: BotLook
  /** The questions of its tasks that wait for the user (`botQuestions`). */
  asks: readonly Pick<Decision, 'category'>[]
  /** When one of its tasks last finished, and since when it has had nothing to do. `null`: not while the app is open. */
  finishedAt: number | null
  quietSince: number | null
  now: number
}

export function moodOf({ look, asks, finishedAt, quietSince, now }: Moment): Mood {
  if (look === 'off') return 'asleep'
  if (look === 'stopped' || look === 'problem') return 'down'
  if (look === 'asking') return asks.every(({ category }) => FRIENDLY.has(category)) ? 'asking' : 'serious'
  if (finishedAt !== null && now - finishedAt < GLAD_MS) return 'done'
  if (look === 'working') return 'working'
  return quietSince !== null && now - quietSince >= SLEEPS_MS ? 'asleep' : 'quiet'
}

/** When it next looks different by the clock alone, while the engine says nothing new. `null`: not at all. */
export function changesAt({ finishedAt, quietSince, now }: Pick<Moment, 'finishedAt' | 'quietSince' | 'now'>) {
  const ends = [finishedAt === null ? 0 : finishedAt + GLAD_MS, quietSince === null ? 0 : quietSince + SLEEPS_MS]
  return ends.filter((at) => at > now).toSorted((a, b) => a - b)[0] ?? null
}

type Seen = Pick<Chat, 'id' | 'workspaceId' | 'status'>

/**
 * Whether one of the tasks that it leads finished between two looks at the chats. One that failed or was stopped is
 * nothing to be glad of, and one that the app sees finished for the first time finished some other day.
 */
export function justFinished(before: readonly Seen[], after: readonly Seen[], led: ReadonlySet<string>): boolean {
  const ran = new Set(before.filter(({ status }) => status === 'running').map(({ id }) => id))
  return after.some(({ id, workspaceId, status }) => status === 'finished' && ran.has(id) && led.has(workspaceId))
}

/** What it does when it is clicked: it laughs, or it has had enough. */
export type Play = 'laughs' | 'sulks' | 'angry' | 'cries' | 'peeks'

/** With so many clicks in a row it turns its face away, then it is angry, and who still goes on makes it cry. */
const TOO_MANY: readonly (readonly [number, Play])[] = [
  [15, 'cries'],
  [9, 'angry'],
  [5, 'sulks'],
]

/** What so many clicks in a row do. Asleep it does not laugh but looks with one eye who that is. */
export const playOf = (clicks: number, mood: Mood): Play =>
  TOO_MANY.find(([many]) => clicks >= many)?.[1] ?? (mood === 'asleep' ? 'peeks' : 'laughs')

/** Left alone it calms down by itself: what comes next, and after how long. Then the clicks count anew. */
export const CALMS: Record<Play, { to: Play | null; ms: number }> = {
  laughs: { to: null, ms: 1_300 },
  cries: { to: 'sulks', ms: 5_000 },
  angry: { to: 'sulks', ms: 3_800 },
  sulks: { to: 'peeks', ms: 3_400 },
  peeks: { to: null, ms: 1_700 },
}
