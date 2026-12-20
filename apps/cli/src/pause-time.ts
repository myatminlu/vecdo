import { type Account, type Pause, pauseBeforeReset, weekResetsAt } from '@vecdo/protocol'
import { when } from './print.ts'

const HOW = 'Say when: now, week (15 minutes before its week starts again), 2026-12-23, 2026-12-23 08:45 or 08:45'
const DAY = /^\d{4}-\d\d-\d\d$/
const TIME = /^\d{1,2}:\d\d$/

/**
 * The pause that the words after "vecdo accounts pause <account>" ask for, in the time of this computer: nothing or
 * "now", "week", a day, a day and a time, or a time of today. Throws what is wrong with them, also a time that has
 * passed. `stop`: the agents that work on it are stopped now too, which they are anyway at a time to come.
 */
export function pauseFrom(account: Account, words: string[], stop: boolean, now = Date.now()): Pause {
  // Also as one word, like "2026-12-23 08:45" or "2026-12-23T08:45".
  const parts = words.flatMap((word) => word.split(/[\sT]+/)).filter(Boolean)
  const [first = 'now', second] = parts
  if (parts.length > 2 || (second !== undefined && !(DAY.test(first) && TIME.test(second)))) throw new Error(HOW)
  if (first === 'now') return { from: now, until: null, stop }
  if (first === 'week') {
    const resets = weekResetsAt(account, now)
    if (resets === null)
      throw new Error(`${account.label} has not said when its week starts again. Say a day and a time instead.`)
    const pause = pauseBeforeReset(account, now)
    if (!pause)
      throw new Error(
        `The week of ${account.label} starts again ${when(resets)}, too soon for that. Say now or a time.`,
      )
    return pause
  }
  const time = TIME.test(first) ? first : (second ?? '00:00')
  if (!DAY.test(first) && !TIME.test(first)) throw new Error(HOW)
  const [hours = 0, minutes = 0] = time.split(':').map(Number)
  const today = new Date(now)
  const [year = 0, month = 0, day = 0] = DAY.test(first)
    ? first.split('-').map(Number)
    : [today.getFullYear(), today.getMonth() + 1, today.getDate()]
  const at = new Date(year, month - 1, day, hours, minutes)
  // A day or a time that there is not, like 2026-02-30 or 25:00, would silently become another one.
  if (at.getMonth() !== month - 1 || at.getDate() !== day || hours > 23 || minutes > 59) throw new Error(HOW)
  if (at.getTime() <= now)
    throw new Error(
      `${first === time ? `${time} today` : `${first} ${time}`} has passed already. Say a time to come, or now.`,
    )
  return { from: at.getTime(), until: null, stop: true }
}

/** What happens now that an account is paused, or will be: to it, and to what works on it. */
export function describePausing(label: string, pause: Pause, autoSwitch: boolean, now = Date.now()): string {
  const goesOn = autoSwitch
    ? 'goes on with another account that has something left'
    : 'waits for "vecdo resume", because auto-switch is off'
  if (pause.from <= now) {
    const working = pause.stop ? `What works on it stops, and ${goesOn}.` : 'What works on it finishes.'
    return `${label} is paused. Vecdo does not choose it by itself any more, and you still can. ${working}`
  }
  const moves = pause.beforeReset ? ', 15 minutes before its week starts again. It moves with that' : ''
  return `${label} pauses ${when(pause.from, true)}${moves}. What works on it then stops, and ${goesOn}.`
}
