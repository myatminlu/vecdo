import type { Check } from '@vecdo/protocol'
import type { CheckResult } from './checks.ts'
import { andList } from './instructions.ts'
import type { Lack } from './project-services.ts'

// What becomes of a check that fails because a service of its project is not there, like the database in a Docker that is
// closed, as the owner asked on 2026-12-29: Vecdo brings it up and runs the check once more (`Runner`), and where it
// cannot, the chat says what is missing. Nobody is asked to change the code for it, and the check never counts as passed.

/** A check that failed, with the service that it lacks where that is why. */
export type FailedCheck = Check & CheckResult & { lack: Lack | null }

export const isLacking = (failed: FailedCheck): boolean => failed.lack !== null
/** The checks that failed by the code, as far as Vecdo can tell: the ones that an agent fixes. */
export const ofTheCode = (failed: readonly FailedCheck[] | null): FailedCheck[] =>
  failed?.filter(({ lack }) => lack === null) ?? []

/** Which checks need what, like "the check test needs shop-postgres on port 5432, where nobody answers". */
export function needWords(lacking: readonly FailedCheck[]): string {
  const [checks, need] = lacking.length === 1 ? ['the check', 'needs'] : ['the checks', 'need']
  const what = [...new Set(lacking.flatMap(({ lack }) => lack?.text ?? []))]
  return `${checks} ${andList(lacking.map(({ name }) => name))} ${need} ${andList(what)}`
}

/** What the chat says of them. `why`: why Vecdo could not bring it up, in sentences. */
export const couldNotTell = (lacking: readonly FailedCheck[], why: string): string =>
  `${asSentence(needWords(lacking))} ${why ? `${why} ` : ''}That is no failure of the code, so no agent changes it for this, and the work counts as not tested.`

/** For the agent that fixes the other checks, so that it does not look for this one in its code. */
export const leaveThese = (lacking: readonly FailedCheck[]): string =>
  lacking.length === 0
    ? ''
    : `\n\nBesides these, ${needWords(lacking)}. That is no failure of your work: change no code for it.`

const asSentence = (words: string) => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}.`
