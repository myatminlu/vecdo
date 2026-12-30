import type { Check } from '@vecdo/protocol'
import type { CheckResult } from './checks.ts'
import { andList } from './instructions.ts'
import type { Brought, Lack, Need, Told } from './project-services.ts'

// What becomes of a check that fails because a service of its project is not there, like the database in a Docker that is
// closed, as the owner asked on 2026-12-29: Vecdo brings it up and runs the check once more (`Runner`), and where it
// cannot, the chat says what is missing. Nobody is asked to change the code for it, and the check never counts as passed.

/** A check that failed, with the service that it lacks where that is why. */
export type FailedCheck = Check & CheckResult & { lack: Lack | null }

export const isLacking = (failed: FailedCheck): boolean => failed.lack !== null
/**
 * Whether one that failed by the code, by what it says itself, may have failed by what another one lacks: it did not
 * reach something here, like its own server, which does not start without the database.
 */
export const isUnsure = ({ lack, unreached }: FailedCheck): boolean => lack === null && unreached?.any === true
/**
 * What such a one lacks beside these, as far as Vecdo can tell: it says nothing of the code until it ran again with that.
 * `null` where only their guard keeps Docker closed for them, because then nothing is missing for it.
 */
export function lackBeside(lacking: readonly FailedCheck[]): Lack | null {
  const away = lacking.filter(({ lack }) => lack && (lack.helps || lack.ports.length > 0))
  if (away.length === 0) return null
  const names = andList(away.map(({ name }) => name))
  const what = away.length === 1 ? `what the check ${names} lacks` : `what the checks ${names} lack`
  return { text: `${what}, as far as Vecdo can tell`, ports: [], helps: false, back: false, guessed: true }
}

/** What Vecdo brings up for checks, all at once. */
export type CheckNeed = Pick<Need, 'ports' | 'guessed' | 'why' | 'tellsMissing'> & { onlyDocker: boolean }
export function needOf(lacking: readonly FailedCheck[]): CheckNeed {
  const portsOf = (some: readonly FailedCheck[]) => [...new Set(some.flatMap(({ lack }) => lack?.ports ?? []))]
  const ports = portsOf(lacking)
  const named = portsOf(lacking.filter(({ lack }) => !lack?.guessed))
  const guessed = ports.filter((port) => !named.includes(port))
  const onlyDocker = ports.length === 0
  return { ports: onlyDocker ? null : ports, guessed, onlyDocker, why: needWords(lacking) }
}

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

/** Why Vecdo could not bring up what checks need (`Brought`). */
export type Missing = Pick<Brought, 'text' | 'short'>
/**
 * What the chat says of them. In few words this is what stands in the way, or what they need where Vecdo did not try, and
 * then the checks, because a line that is too long loses its end. That they are not tested is in the icon.
 */
export function couldNotTell(lacking: readonly FailedCheck[], missing: readonly Missing[]): Told {
  const each = (of: keyof Missing) => [...new Set(missing.map((one) => one[of]))].filter(Boolean)
  const first = lacking.find(({ lack }) => !lack?.guessed) ?? lacking[0]
  const shorts = missing.length > 0 ? each('short') : [`Needs ${first?.lack?.text.split(',', 1)[0]}`]
  const why = each('text').join(' ')
  return {
    text: `${asSentence(needWords(lacking))} ${why ? `${why} ` : ''}That ${isOrMayBe(lacking)} no failure of the code, so no agent changes it for this, and the work counts as not tested.`,
    service: { state: 'lacks', line: [...shorts, andList(lacking.map(({ name }) => name))].join(' · ') },
  }
}

/** For the agent that fixes the other checks, so that it does not look for this one in its code. */
export const leaveThese = (lacking: readonly FailedCheck[]): string =>
  lacking.length === 0
    ? ''
    : `\n\nBesides these, ${needWords(lacking)}. That ${isOrMayBe(lacking)} no failure of your work: change no code for it.`

const isOrMayBe = (lacking: readonly FailedCheck[]) => (lacking.some(({ lack }) => lack?.guessed) ? 'may be' : 'is')
const asSentence = (words: string) => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}.`
