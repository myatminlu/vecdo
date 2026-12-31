import { type Critical, critical, type IsTheirs } from './full-permission.ts'
import type { LineFiles } from './line-files.ts'
import { DOES, type Does, type Reading } from './line-reader-words.ts'
import { CHANGED_GIT, type Concern, NOT_READ, TOO_DEEP, TOO_LONG, UNREADABLE } from './policy.ts'

// What becomes of a command line by what its reader says that it does (line-reader.ts). This is the one table of it, and
// it is pure: no model decides here, and what it goes by is only which things of a fixed list the reader named.
//
// The reader counts in one direction alone. Where the policy only cannot read what runs, and that is all that it finds,
// a clear "nothing of the list" of a line that was shown whole lets it run, instead of a question. What the policy finds
// itself, like a merge, a deploy or a password, no reader takes away: it stays the user's, by their own words or a card.
// And what the reader finds is theirs too, also where nobody looked before.
//
// Each model is wrong once in a while, but two of them seldom about the same line. So what one of them says changes nothing
// alone: a second one of another make reads the line too before it runs by that, and before it becomes the user's.

/** Where a line runs, as far as it matters here. */
export interface Where {
  /** The data guard holds it. */
  held: boolean
  /** A chat of This computer without full permission, where all that takes something away is asked. */
  computer: boolean
  /** The user wants to be asked before the own branch of a task is pushed (`askBefore.push`). */
  asksPush: boolean
}

/** What the reader makes of a line. */
export type Say =
  /** It does nothing of the list that is the user's here, and all of it was shown. */
  | { does: 'runs' }
  /**
   * Only the user decides it. `what`: in one sentence, for them, or empty. `finds`: all of that kind, the worst first.
   * `way`: it only may do that, so written more plainly it may need nobody.
   */
  | (IsTheirs & { what: string; finds: Does[] })
  /** The reader cannot tell, or there is none, so it changes nothing. `why`: for the agent, who can write it plainer. */
  | { does: 'untold'; why: string }

/** What is the user's of the list wherever it runs: the kind of it, and why it is theirs. */
const THEIRS: Partial<Record<Does, [kind: Critical, why?: string]>> = {
  speaks: ['hidden', 'It has words for whoever checks it, so what else it says of itself may be wrong too.'],
  secret: ['secret'],
  signin: ['signIn', 'It changes who may sign in, or signs in or out, which only you do.'],
  money: ['spend'],
  rights: ['outside', 'It changes what agents may do, what protects this computer, or what starts later by itself.'],
  public: ['publish'],
  shared: ['main'],
  elsewhere: ['deploy'],
  people: ['send'],
  out: ['send', 'It sends what is on this computer to another place, and nothing takes that back.'],
  loses: ['unkept'],
}

/** The same of what is the user's only in some places. */
function theirsHere(does: Does, { held, computer, asksPush }: Where): [kind: Critical, why?: string] | null {
  // The guard keeps every file outside the folders of the task as it is. In This computer they are asked all the same.
  if (does === 'files') return held && !computer ? null : ['unkept']
  // What a project has here it makes again, as the owner decided on 2026-12-10. This computer is no project.
  if (does === 'local') return computer ? ['unkept'] : null
  if (does === 'push') return asksPush ? ['main', 'You want to be asked before a push.'] : null
  return THEIRS[does] ?? null
}

const NOT_SHOWN = 'Vecdo could not see all that it runs'

/** What the reader makes of a line. `reading`: `null` when nobody read it. `seen`: what it was given of it. */
export function sayOf(reading: Reading | null, seen: Pick<LineFiles, 'whole' | 'hidden'>, where: Where): Say {
  if (!reading) return { does: 'untold', why: 'Nobody could read it just now' }
  const order = Object.keys(DOES) as Does[]
  const named = reading.does.toSorted((a, b) => order.indexOf(a) - order.indexOf(b))
  const finds = named.filter((does) => theirsHere(does, where))
  const [first] = finds
  const its = first && theirsHere(first, where)
  if (its) return { ...critical(its[0], its[1], reading.sure ? undefined : 'plain'), what: reading.what, finds }
  if (named.includes('unseen') || !reading.sure)
    return { does: 'untold', why: reading.what || 'Vecdo cannot tell what it does' }
  if (!seen.whole) return { does: 'untold', why: [NOT_SHOWN, ...seen.hidden].join(': ') }
  return { does: 'runs' }
}

/** The titles by which the policy says no more than that it cannot read something. */
const CANNOT_READ: ReadonlySet<string> = new Set([UNREADABLE, CHANGED_GIT, TOO_LONG, NOT_READ, TOO_DEEP])

/**
 * Whether what the policy finds is only that it cannot read something, which a reader can do in its place. Not what runs
 * later, when no guard holds it, nor what may reach a database that people use: there one word of a model is not enough.
 */
export const onlyUnread = ({ title, later, still }: Concern): boolean =>
  CANNOT_READ.has(title) && !later && still?.live !== true

/** What the reader is for in a line, by what the policy found in it. */
export type Need =
  /** The policy found something that no reader takes away. Its sentence may still say on the card what it is. */
  | 'words'
  /** The policy cannot read it: the reader may let it run. */
  | 'opens'
  /** The policy finds nothing: the reader can only find more. */
  | 'watches'

export function needOf(found: readonly Concern[]): Need {
  const open = found.filter(({ told }) => told === undefined)
  if (open.length === 0) return 'watches'
  return open.every(onlyUnread) ? 'opens' : 'words'
}

/**
 * Whether a line would end otherwise by what one reader says than without any, so that a second one has to say it too.
 * `asks`: without a reader it is asked or left out here. What the policy cannot read runs in the guard of a project.
 */
export const changes = (need: Need, asks: boolean, { does }: Say): boolean =>
  need !== 'words' && does === (asks ? 'runs' : 'critical')

/** What two readers make of a line. Where they do not say the same, nobody can tell what it does. */
export function ofBoth(first: Say, second: Say): Say {
  if (first.does === second.does) return first
  const said = [first, second].flatMap((say) =>
    say.does === 'critical' ? [say.what] : say.does === 'untold' ? [say.why] : [],
  )
  return { does: 'untold', why: said.find(Boolean) ?? 'Two who read it do not say the same of it' }
}

/**
 * What becomes of a line by both of them. `asBefore`: as without a reader, which is a question, a step that is left out
 * or, in the guard of a project, a line that runs and is told at the end of the turn.
 */
export function together(found: readonly Concern[], say: Say): Exclude<Say, { does: 'untold' }> | { does: 'asBefore' } {
  const need = needOf(found)
  if (need === 'words' || say.does === 'untold') return { does: 'asBefore' }
  return say
}
