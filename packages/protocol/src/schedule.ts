import type { AutomationTrigger, GithubEvent, ServiceEvent } from './index.ts'

// The times of an automation: days of the week and times of the day, in the time of the computer that runs the engine,
// as the owner decided on 2026-12-09, and since their second answer (1B) also what happens that starts one instead. Plain
// functions, so that the engine runs it and every client shows the same next time and the same words.

/** Days of the week, 0 = Sunday to 6 = Saturday, like `Date.getDay`, and times of the day, "HH:MM" in 24 hours. */
export interface ScheduleTimes {
  days: readonly number[]
  times: readonly string[]
}

/** A time of the day as written in a schedule, like "09:00" or "18:30". */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/

const WEEKDAYS = [1, 2, 3, 4, 5]
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The minutes after midnight of a time of the day. */
function minuteOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  return hours * 60 + minutes
}

/** The minutes after midnight of each time, the earliest first. */
const minutesOf = (times: readonly string[]) => times.map(minuteOf).toSorted((a, b) => a - b)

/** That day at a time of the day, in the time of this computer. A time that a change to summer time skips comes later. */
function at(day: Date, minute: number): number {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minute / 60), minute % 60).getTime()
}

const dayAfter = (day: Date, days: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)

/** The first time of the schedule after `after`. `null` for a schedule without days or times. */
export function nextDue({ days, times }: ScheduleTimes, after: number): number | null {
  const minutes = minutesOf(times)
  const start = new Date(after)
  // A week and a day: every day of the week comes once, and the first one may have no time after `after` left.
  for (let ahead = 0; ahead <= 8; ahead++) {
    const day = dayAfter(start, ahead)
    if (!days.includes(day.getDay())) continue
    for (const minute of minutes) {
      const due = at(day, minute)
      if (due > after) return due
    }
  }
  return null
}

/**
 * The newest time of the schedule after `after` and not after `now`: the one to run now. Several times that passed while
 * the computer slept or the engine did not run are one, like macOS does with its own schedules. `null`: none is due.
 */
export function latestDue({ days, times }: ScheduleTimes, after: number, now: number): number | null {
  const minutes = minutesOf(times).toReversed()
  const today = new Date(now)
  for (let back = 0; back <= 7; back++) {
    const day = dayAfter(today, -back)
    if (!days.includes(day.getDay())) continue
    for (const minute of minutes) {
      const due = at(day, minute)
      if (due > now) continue
      return due > after ? due : null
    }
  }
  return null
}

/** A time of the day as the app shows times, like "9:00 am" or "6:30 pm". */
export function timeWords(time: string): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  const half = hours < 12 ? 'am' : 'pm'
  return `${hours % 12 === 0 ? 12 : hours % 12}:${String(minutes).padStart(2, '0')} ${half}`
}

const list = (words: string[]) =>
  words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`

/** Which days, like "Every day", "Every weekday", "Every Monday" or "Mondays and Thursdays". */
export function daysWords(days: readonly number[]): string {
  const set = [...new Set(days)].toSorted((a, b) => a - b)
  if (set.length === 7) return 'Every day'
  if (set.length === 5 && WEEKDAYS.every((day) => set.includes(day))) return 'Every weekday'
  if (set.length === 2 && set.includes(0) && set.includes(6)) return 'Every Saturday and Sunday'
  if (set.length === 1) return `Every ${DAY_NAMES[set[0] ?? 0]}`
  // Monday first, like the week of the editor.
  const mondayFirst = [...set.filter((day) => day !== 0), ...set.filter((day) => day === 0)]
  return list(mondayFirst.map((day) => `${DAY_NAMES[day]}s`))
}

/** The whole schedule in words, like "Every weekday at 9:00 am" or "Every Monday at 8:00 am and 5:00 pm". */
export function scheduleWords({ days, times }: ScheduleTimes): string {
  const sorted = [...new Set(times)].toSorted((a, b) => minuteOf(a) - minuteOf(b))
  return `${daysWords(days)} at ${list(sorted.map(timeWords))}`
}

/** What happens in GitHub, in the words of the editor and the lists: "When …". */
export const GITHUB_EVENT_WORDS: Record<GithubEvent, string> = {
  checkFailed: 'a check fails',
  reviewRequested: 'someone asks me to review a pull request',
  myPullRequests: 'a review, a comment or a check lands on my pull request',
  issueLabeled: 'an issue gets a label',
  issueOpened: 'an issue is opened',
}

/**
 * What starts an automation, like "Every weekday at 9:00 am", "When a check fails on main in GitHub" or "When files
 * change in Invoices".
 */
export function triggerWords(trigger: AutomationTrigger, schedule: ScheduleTimes): string {
  if (trigger.kind === 'schedule') return scheduleWords(schedule)
  if (trigger.kind === 'service') {
    const { event, where } = trigger
    if (event === 'linearLabeled') return `When an issue of Linear gets the label "${where ?? ''}"`
    const places: Partial<Record<ServiceEvent, string>> = {
      sentryNewIssue: ' in',
      linearAssigned: ' in the team',
      gmailNewMail: ' that matches',
    }
    const place = where ? places[event] : undefined
    return `When ${SERVICE_EVENT_WORDS[event]}${place ? `${place} ${where}` : ''}`
  }
  if (trigger.kind === 'folder') {
    const name = trigger.path?.split(/[/\\]/).filter(Boolean).at(-1)
    return `When files change in ${name ?? 'its folder'}`
  }
  if (trigger.event === 'checkFailed') return `When a check fails on ${trigger.branch ?? 'the main branch'} in GitHub`
  if (trigger.event === 'issueLabeled') return `When an issue gets the label "${trigger.label ?? ''}" in GitHub`
  return `When ${GITHUB_EVENT_WORDS[trigger.event]} in GitHub`
}

/** What happens in a service, in the words of the editor and the lists: "When …". */
export const SERVICE_EVENT_WORDS: Record<ServiceEvent, string> = {
  sentryNewIssue: 'Sentry has a new error',
  linearAssigned: 'an issue of Linear is assigned to me',
  linearLabeled: 'an issue of Linear gets a label',
  gmailNewMail: 'new mail comes in Gmail',
  calendarSoon: 'an event of my calendar starts in 30 minutes',
}

/** The service of an event, and the words a user knows its MCP server by. */
export const SERVICE_OF: Record<ServiceEvent, 'Sentry' | 'Linear' | 'Gmail' | 'Google Calendar'> = {
  sentryNewIssue: 'Sentry',
  linearAssigned: 'Linear',
  linearLabeled: 'Linear',
  gmailNewMail: 'Gmail',
  calendarSoon: 'Google Calendar',
}
