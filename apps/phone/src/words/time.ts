// Times are of the phone, always with AM and PM and with the digits 0 to 9, also in Burmese. They are put together here
// and not by `Intl`, which writes them in another way on each system.

/** Like "2:05 PM". */
export function clock(at: number): string {
  const day = new Date(at)
  const hours = day.getHours()
  return `${hours % 12 || 12}:${String(day.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The first moment of the day of `at`. */
export function dayOf(at: number): number {
  const day = new Date(at)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}

/** How many days ago that was: 0 is today. By the calendar, so that a day of 23 or 25 hours counts as one. */
export function daysAgo(at: number, now: number): number {
  return Math.round((dayOf(now) - dayOf(at)) / 86_400_000)
}

/** So many days later "Dec 23" is still the last one. */
const CLEAR = 300

/** Like "Dec 23", and "Dec 23, 2025" once that was long ago. */
function date(at: number, now: number): string {
  const day = new Date(at)
  const year = daysAgo(at, now) < CLEAR ? '' : `, ${day.getFullYear()}`
  return `${MONTHS[day.getMonth()]} ${day.getDate()}${year}`
}

/** Like "2:05 PM" today, and else its date. */
export const brief = (at: number, now: number): string => (daysAgo(at, now) === 0 ? clock(at) : date(at, now))

/** Like "2:05 PM" today, and "Dec 23, 2:05 PM" on another day. */
export const moment = (at: number, now: number): string =>
  daysAgo(at, now) === 0 ? clock(at) : `${date(at, now)}, ${clock(at)}`
