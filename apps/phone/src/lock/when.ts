// When Vecdo asks anew who holds the phone. It goes by the clock and by nothing that a page does.

/** So long may the app be out of sight. */
const AWAY = 60_000
/** So long it stays open however much it is used, so that a phone that somebody takes out of a hand closes too. */
export const LONGEST = 10 * 60_000

export interface Since {
  /** When the user last showed that it is them. `null`: not since the app began. */
  opened: number | null
  /** When the app went out of sight. `null`: it is before the user. */
  left: number | null
}

export function isLocked({ opened, left }: Since, now: number): boolean {
  if (opened === null) return true
  // A clock that was put back would keep it open for as long as somebody likes.
  if (now < opened || (left !== null && now < left)) return true
  return now - opened >= LONGEST || (left !== null && now - left >= AWAY)
}
