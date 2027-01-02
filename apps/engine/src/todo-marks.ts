import { taskParts, withoutTaskLinks } from '@vecdo/protocol'
import { in24Hours, inLine } from './vecdo-bot-lines.ts'

// What Vecdo Bot writes behind a step of its todo list that cannot go on now, as the owner asked on 2026-12-31: that it
// waits for them, for a pull request, for an account or for a day, or that they put it off. Only the few forms below count.
// What stands there in other words stays a part of the step, because nobody could tell for sure what it means.
//
// A mark is a claim of the bot, and only says why nothing goes on. It wakes nobody (that is `wake_me_when`), it allows
// nothing, and what the engine sees itself counts more (goal-stands.ts).

export type Mark =
  | { is: 'owner' }
  /** `repo`: as the bot wrote it. `null`: only the number. */
  | { is: 'pull'; number: number; repo: string | null }
  /** `name`: as the bot wrote it. `null`: any account that its tasks may use. */
  | { is: 'account'; name: string | null }
  /** `over`: when that time is over, for a day at its end. */
  | { is: 'time'; at: number; over: number; day: boolean }
  | { is: 'off' }

/** The forms, for the tools of the bot. */
export const MARKS = '(waits: owner), (waits: #12), (waits: account Main), (waits: 2026-12-28) or (put off)'

export interface ReadStep {
  /** Its words without the id of its task and without its mark. */
  plain: string
  /** Its words without its mark. */
  text: string
  /** How the id of its task begins, `null` without one. */
  task: string | null
  mark: Mark | null
  /** What stands in brackets at its end like a mark, and nobody can tell what it means. */
  unknown: string | null
}

const ID = /^([0-9a-f]{8})[0-9a-f-]*$/i
const PULL = /^(?:(?:pr|pull request) )?(?:([\w.-]+\/[\w.-]+))?#([1-9]\d{0,8})(?: merged)?$/i
const PAGE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,8})\/?(?: merged)?$/i
/** Whatever begins like this is meant as a mark. */
const LIKE_ONE = /^(?:waits?|waiting|put off)\b/i

/**
 * A step as the bot wrote it, with the id of its task and its mark at the end, in this order or the other. Where it named
 * one task by a link, as in its answers, and wrote no id, that is the one.
 */
export function readStep(words: string): ReadStep {
  let rest = withoutTaskLinks(words).trim()
  let [ofTask, kept] = ['', '']
  let task: string | null = null
  let mark: Mark | null = null
  let unknown: string | null = null
  for (;;) {
    const last = lastBrackets(rest)
    if (!last) break
    const { before, inside } = last
    const id: string | undefined = task === null ? ID.exec(inside)?.[1] : undefined
    const isFirst: boolean = id === undefined && mark === null && unknown === null
    const found: Mark | null = isFirst ? markIn(inside) : null
    const isUnknown = isFirst && found === null && LIKE_ONE.test(inside)
    if (id === undefined && found === null && !isUnknown) break
    task ??= id?.toLowerCase() ?? null
    mark ??= found
    if (isUnknown) unknown = inLine(`(${inside})`, 80)
    // What is only brackets is the step itself.
    if (before === '') break
    if (id !== undefined) ofTask = ` (${inside})`
    // It stays among the words, and the id of its task is looked for before it.
    if (isUnknown) kept = ` (${inside})`
    rest = before
  }
  if (task === null) {
    const [linked, ...others] = new Set(taskParts(words).flatMap(({ task: named }) => named?.slice(0, 8) ?? []))
    if (linked && others.length === 0 && ID.test(linked)) [task, ofTask] = [linked, ` (${linked})`]
  }
  const plain = `${rest}${kept}`
  return { plain, text: `${plain}${ofTask}`, task, mark, unknown }
}

/** What stands in the brackets with which a text ends, and what stands before them. */
function lastBrackets(text: string): { before: string; inside: string } | null {
  const from = text.endsWith(')') ? text.lastIndexOf('(') : -1
  if (from < 0) return null
  const inside = text.slice(from + 1, -1)
  return inside.includes(')') ? null : { before: text.slice(0, from).trimEnd(), inside: inside.trim() }
}

function markIn(inside: string): Mark | null {
  const words = inside.replace(/\s+/g, ' ')
  if (/^put off(?: by (?:the )?(?:owner|user))?$/i.test(words)) return { is: 'off' }
  const what = /^(?:(?:waits?|waiting)\b(?: for| until)?|put off until) ?:? ?(\S.*)$/i.exec(words)?.[1]
  if (!what) return null
  // The bot says "owner" for the user.
  if (/^(?:the )?(?:owner|user)$/i.test(what)) return { is: 'owner' }
  const [, repo = null, number] = PULL.exec(what) ?? PAGE.exec(what) ?? []
  if (number) return { is: 'pull', number: Number(number), repo }
  // The bot knows accounts as logins too.
  const account = /^(?:an? |the )?(?:account|login)(?: (\S.*))?$/i.exec(what)
  if (account) return { is: 'account', name: account[1]?.replace(/^["“'](.*)["”']$/, '$1') ?? null }
  return timeIn(what)
}

/** A time like 2026-12-28, 2026-12-28 08:00 or 2026-12-28 8:00 AM, where the user is. A day alone is over at its end. */
export function timeIn(words: string): Extract<Mark, { is: 'time' }> | null {
  const [, year, month, date, hour, minute] =
    /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?$/.exec(in24Hours(words)) ?? []
  const day = new Date(Number(year), Number(month) - 1, Number(date))
  // The 31st of a month that has none is a mistake, and not the first of the next one.
  if (!year || day.getMonth() !== Number(month) - 1 || day.getDate() !== Number(date)) return null
  const at = day.getTime()
  if (hour === undefined) return { is: 'time', at, over: day.setDate(day.getDate() + 1), day: true }
  if (Number(hour) > 23 || Number(minute) > 59) return null
  const time = day.setHours(Number(hour), Number(minute))
  return { is: 'time', at: time, over: time, day: false }
}
