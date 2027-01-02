// When the user was there and when they were not, so that "While you were away" is of the time in which they really were
// away, as the owner asked on 2027-01-02. Before, that began when they handed everything over and ended only with "Got it",
// so after a week in which they had worked with Vecdo every day it said "6 days 21 h".
//
// Their app says now and then that they do something in it (`user.here`), with no word of what, and the engine keeps three
// times of it by its own clock, as long as there is something to tell them of a hand-over. Nothing that decides a
// permission reads them: all that they do is to choose of which time something is counted. What went wrong does not go by
// them either, so it stays on the list until the user puts it away, whoever said that they were there.

export interface Here {
  /** Their last sign before they went away, and the first one after that. The same: they have not been away yet. */
  left: number
  back: number
  /** Their newest sign. */
  at: number
}

/** Nobody did anything in an app for so long: whoever does then comes back. */
export const GONE_MS = 30 * 60_000

/** They handed everything over at this moment, so they were there. */
export const wereHere = (at: number): Here => ({ left: at, back: at, at })

/**
 * They do something now. `before`: when they surely were there last, where nobody kept it, like by an engine from before
 * this.
 */
export function isHere(here: Here | undefined, now: number, before: number): Here {
  const last = here ?? wereHere(before)
  // The clock of the computer was ahead, and was put right.
  const [left, back, at] = [last.left, last.back, last.at].map((time) => Math.min(time, now)) as [
    number,
    number,
    number,
  ]
  return now - at < GONE_MS ? { left, back, at: now } : { left: at, back: now, at: now }
}

/** When they were away last, or are since. */
export const lastAway = ({ left, back, at }: Here, now: number): { from: number; to: number } =>
  now - at < GONE_MS ? { from: left, to: back } : { from: at, to: now }
