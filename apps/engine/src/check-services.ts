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
/**
 * Whether what a check lacked is there now, by the ports that Vecdo brought up (`Brought.up`): each check by its own, so
 * that one whose service cannot be had holds up no other one. One that did not say what it needs runs again with whatever
 * is there, and then tells how the code is.
 */
export const isSupplied = ({ lack }: FailedCheck, up: readonly number[] | null): boolean => {
  if (!lack || lack.back) return lack !== null
  return lack.helps && up !== null && (lack.guessed || lack.ports.every((port) => up.includes(port)))
}
/** What a check lacks, each for itself, because Vecdo looks for it once in a turn: its ports, or else Docker alone. */
export const lacksOf = ({ name, lack }: Pick<FailedCheck, 'name' | 'lack'>): string[] =>
  lack === null ? [] : (lack.ports.length > 0 ? lack.ports : ['Docker']).map((one) => `${one} for ${name}`)
/** The checks that failed by the code, as far as Vecdo can tell: the ones that an agent fixes. */
export const ofTheCode = (failed: readonly FailedCheck[] | null): FailedCheck[] =>
  failed?.filter(({ lack }) => lack === null) ?? []

/** Which checks need what, like "the check test needs shop-postgres on port 5432, where nobody answers". */
export const needWords = (lacking: readonly FailedCheck[]): string =>
  needsOf(lacking.map(({ name, lack }) => ({ name, needs: lack?.text ?? '' })))

/** The same of what `check.finished` says of them (`needs`). `whose`: `its` for the checks of a task. */
export const needsOf = (checks: readonly { name: string; needs: string }[], whose: 'the' | 'its' = 'the'): string =>
  [...Map.groupBy(checks, ({ needs }) => needs)]
    .map(([needs, those]) => {
      const names = andList(those.map(({ name }) => name))
      return those.length === 1 ? `${whose} check ${names} needs ${needs}` : `${whose} checks ${names} need ${needs}`
    })
    .join('; ')

/** What the chat says of them. `why`: why Vecdo could not bring it up, in sentences. */
export const couldNotTell = (lacking: readonly FailedCheck[], why: string): string =>
  `${asSentence(needWords(lacking))} ${why ? `${why} ` : ''}That is no failure of the code, so no agent changes it for this, and the work counts as not tested.`

/** For the agent that fixes the other checks, so that it does not look for this one in its code. */
export const leaveThese = (lacking: readonly FailedCheck[]): string =>
  lacking.length === 0
    ? ''
    : `\n\nBesides these, ${needWords(lacking)}. That is no failure of your work: change no code for it.`

const asSentence = (words: string) => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}.`
