import { z } from 'zod'
import type { LeftProgram } from './computer.ts'

// What the work of tasks left running, like a server that an agent started: whether Vecdo ends it by itself, and the words
// for it, which are the same in every client, as the owner chose on 2027-01-02.

/**
 * `ends`: once nobody uses it any more, Vecdo ends it by itself. On at first. Off it goes on until somebody ends it, and
 * that grants nothing. By hand the user can end it either way.
 */
export const LeftSettings = z.object({ ends: z.boolean() })
export type LeftSettings = z.infer<typeof LeftSettings>

export const LEFT_DEFAULTS: LeftSettings = { ends: true }

type Named = Pick<LeftProgram, 'name' | 'ports'>

const listed = (parts: readonly (string | number)[]): string =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
const word = ({ name, ports }: Named): string =>
  ports.length === 0 ? name : `${name} on port${ports.length === 1 ? '' : 's'} ${listed(ports)}`

/** Programs in words, like "node on port 5173 and postgres on port 5433". Alike ones once, with how many they are. */
export function leftWords(all: readonly Named[]): string {
  const alike = [...Map.groupBy(all.map(word), (one) => one)]
  return listed(alike.map(([one, { length }]) => (length > 1 ? `${length} × ${one}` : one)))
}

/** Two looks say when the same thing began to the second, or by the clock. One that differs more is another one. */
export const SAME_START_MS = 3_000

/** An id of a `LeftProgram` in two: what it is, like "program 812", and when it began. */
export const leftInTwo = (id: string): [key: string, began: number] => {
  const at = id.lastIndexOf(' ')
  return [id.slice(0, at), Number(id.slice(at + 1))]
}

/** Whether two ids of a `LeftProgram` name the same, by looks that may say a little differently when it began. */
export function isSameLeft(one: string, other: string): boolean {
  const [[key, began], [otherKey, otherBegan]] = [leftInTwo(one), leftInTwo(other)]
  return key === otherKey && Math.abs(began - otherBegan) <= SAME_START_MS
}

/** What is there still of these, without what has these ids. */
export const withoutLeft = (programs: readonly LeftProgram[], ids: readonly string[]): LeftProgram[] =>
  programs.filter(({ id = '' }) => !ids.some((one) => isSameLeft(one, id)))

/** A container or a simulator, which stands nowhere among the programs of its task. */
export const isMachine = ({ id = 'program' }: Pick<LeftProgram, 'id'>): boolean => !id.startsWith('program')

/**
 * What the user asks for with one press, as a reply to the line that names it. The words are always these: their app signs
 * them as written by the user, and what a program or a container is called an agent chooses.
 */
export const startAgain = (count: number): string => `Start ${count > 1 ? 'these programs' : 'this program'} again.`

/** What they can do about it, in a client that has no buttons for it. */
export const leftHint = (programs: readonly LeftProgram[]): string =>
  programs.some(({ ended }) => !ended)
    ? 'Write here when its agent should stop it.'
    : 'Write here when you need it again, and its agent starts it.'
