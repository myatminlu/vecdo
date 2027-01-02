// When something was, in the line of a list: short, with AM and PM, and by the clock and the calendar of this computer.

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** From here on a day is said with its year, because the next one of the same name is near. */
const NEEDS_YEAR = 300 * DAY

const said = (at: number, as: Intl.DateTimeFormatOptions): string =>
  // Between the time and its AM stands a narrow space that not every font has.
  new Date(at).toLocaleString('en-US', as).replaceAll('\u202f', ' ')

/** How many midnights were between, also over a change to summer time. */
function daysBetween(at: number, now: number): number {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0)
  return Math.round((midnight(now) - midnight(at)) / DAY)
}

/** In two parts: what begins with a small letter within a sentence, and the rest, which never changes. */
function parts(at: number, now: number, isDay: boolean): { near: string; rest: string } {
  const time = isDay ? '' : said(at, { hour: 'numeric', minute: '2-digit' })
  const days = daysBetween(at, now)
  if (!isDay && Math.abs(now - at) < MINUTE) return { near: 'Just now', rest: '' }
  const near = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : ''
  if (near) return { near, rest: time && `, ${time}` }
  const year = Math.abs(now - at) > NEEDS_YEAR ? { year: 'numeric' as const } : {}
  return { near: '', rest: [said(at, { month: 'short', day: 'numeric', ...year }), time].filter(Boolean).join(', ') }
}

/** "Just now", "Today, 4:02 PM", "Yesterday, 6:20 PM" or "Dec 28, 4:05 PM". `isDay`: only the day is known. */
export function rowTime(at: number, now: number, isDay = false): string {
  const { near, rest } = parts(at, now, isDay)
  return near + rest
}

/** The same within a sentence, like "Noted today, 4:02 PM". */
export function timeInWords(at: number, now: number, isDay = false): string {
  const { near, rest } = parts(at, now, isDay)
  return near.toLowerCase() + rest
}
