import { type AwayTrouble, awayWords, type BotAway, lasted, pullWords, stillFor, troubleWords } from '@vecdo/protocol'
import type { LogPart } from '../decisions/plan.ts'
import { untilWord } from './plan.ts'

// "While you were away", as the owner chose it on 2026-12-24 (page "vecdo-bot-do-not-ask", scene 3): what its card says.
// The engine counts all of it (`bot.away`), and nothing here makes it sound better than it is: what went wrong or stands
// still comes first, a list that is cut says how much there is, and an old word of GitHub says how old it is. No React
// here, so that tests can check it.

/** So much of what went wrong shows at first. The numbers over it count all. */
export const FIRST_TROUBLE = 5

/** Before it lasted so long, what only went well is no news of a time in which the user was away. */
const LEAST_MS = 30 * 60_000

/** An answer of GitHub that is older than this is told with its time. */
const OLD_WORD_MS = 15 * 60_000

/** So many of the times in which nothing ran are told one by one. */
const TIMES = 3

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/**
 * Whether there is a card for it: something happened, and it is over or lasted a while. What went wrong shows at once,
 * because nobody else tells the user of it.
 */
export function showsAway(away: BotAway | null): away is BotAway {
  if (!away || awayWords(away).length === 0) return false
  const wrong = away.bot !== null || troubleWords(away.troubles) !== ''
  return wrong || !away.open || away.to - away.from >= LEAST_MS
}

/**
 * Without what waited for the user and that they answered or skipped in this app since (`isAnswered`, by the task and when
 * it was left to them): a skip stays in the app, so the engine still counts it.
 */
export function withoutAnswered(away: BotAway, isAnswered: (workspaceId: string, at: number) => boolean): BotAway {
  const trouble = away.trouble.filter(
    ({ tone, workspaceId, at }) => tone !== 'yours' || workspaceId === null || !isAnswered(workspaceId, at),
  )
  const less = away.trouble.length - trouble.length
  if (less === 0) return away
  return { ...away, trouble, troubles: { ...away.troubles, yours: Math.max(0, away.troubles.yours - less) } }
}

export const awayTitle = ({ from, to }: Pick<BotAway, 'from' | 'to'>): string =>
  `While you were away · ${lasted(to - from)}`

/** From when to when, like "Dec 23, 10:50 pm – now". `to`: `null` for until now. */
export const spanWords = (from: number, to: number | null, now: number): string =>
  `${untilWord(from, now)} – ${to === null ? 'now' : untilWord(to, now)}`

/** Of when it is, and how it is since when that is over. */
export const awaySpan = ({ from, to, open }: Pick<BotAway, 'from' | 'to' | 'open'>, now: number): string =>
  open ? spanWords(from, null, now) : `${spanWords(from, to, now)}. Since then you are asked again.`

export interface TroubleRow {
  key: string
  /** The colour of its mark: red for what failed, amber for the rest. */
  tone: 'failed' | 'waiting'
  name: string
  project: string | null
  /** How it stands, in the words of the engine. */
  what: string
  /** More in the words of others, always in quotes, so that nobody takes them for those of Vecdo. */
  detail: string | null
  since: string
  workspaceId: string | null
}

/** What went wrong or stands still, the worst first, each with since when, and with when it goes on by itself. */
export const troubleRows = (trouble: readonly AwayTrouble[], now: number): TroubleRow[] =>
  trouble.map(({ tone, name, project, what, detail, at, until, workspaceId }, index) => ({
    ...{ key: `${workspaceId ?? name} ${index}`, tone: tone === 'failed' ? 'failed' : 'waiting', name, project },
    what: until === null ? what : `${what}, ${untilWord(until, now)}`,
    ...{ detail: detail && `“${detail}”`, since: untilWord(at, now), workspaceId },
  }))

export interface AwayRow {
  name: string
  text: string
  /** What shows it one by one: a part of the log of Vecdo Bot, or the log of what was done without asking. */
  see: LogPart['what'] | 'done' | null
}

/** The rest in numbers, a row for each. What finished is always told, also that nothing did. */
export function awayRows(away: BotAway, now: number): AwayRow[] {
  const { finished, runs, pulls, working, allowed, done: passed, answered, off, spent, aside, to } = away
  const { watched = 0, leftOut = 0 } = away
  const tasks = [
    finished > 0 ? count(finished, 'task') : '',
    runs > 0 ? count(runs, 'run of automations', 'runs of automations') : '',
  ].filter(Boolean)
  const done = [tasks.join(', ') || 'No task', pullWords(pulls), saidWhen(pulls, to, now)].filter(Boolean)
  const row = (name: string, text: string, see: AwayRow['see'] = null) => (text ? [{ name, text, see }] : [])
  return [
    ...row('Finished', done.join(' · ')),
    ...row('Still works', working > 0 ? count(working, 'task') : ''),
    ...row('Watching', watched > 0 ? `${count(watched, 'task')}, for what comes by itself` : ''),
    ...row('Allowed', allowed.all > 0 ? `${allowed.all} by Vecdo Bot${keptWords(allowed)}` : '', 'allowed'),
    ...row('Not asked', passed?.all ? `${count(passed.all, 'thing')} done${keptWords(passed)}` : '', 'done'),
    // What Vecdo answers after the time that the user set, and what the Decider answers, is not in the log of the bot.
    ...row('Decided', questionWords(answered), answered.bot + answered.itself > 0 ? 'answered' : null),
    ...row('Nothing ran', offWords(off, now)),
    ...row('Spent', spent > 0 ? `$${spent.toFixed(2)} with API keys` : ''),
    ...row('Set aside', aside > 0 ? `${count(aside, 'step')} not done` : ''),
    ...row('Left out', leftOut > 0 ? `${count(leftOut, 'step')} that you did not ask for` : ''),
  ]
}

/** When GitHub said how the pull requests are, where that is not from now. */
function saidWhen({ at, silent }: BotAway['pulls'], to: number, now: number): string {
  if (silent !== null) return `GitHub gives no answer since ${untilWord(silent, now)}, so there may be more`
  return at !== null && to - at > OLD_WORD_MS ? `as GitHub said at ${untilWord(at, now)}` : ''
}

/** How much of it had a backup first. Only what can still be put back says Undo. */
function keptWords({ kept, undo }: BotAway['allowed']): string {
  if (kept === 0) return ''
  if (undo === kept) return ` · ${kept} with a backup, ${kept === 1 ? 'which has Undo' : 'Undo in each'}`
  return ` · ${kept} had a backup, ${undo === 0 ? 'none' : `only ${undo}`} can still be undone`
}

/** Who answered, because an answer of Vecdo itself is what the agent recommended, and nobody thought about it. */
function questionWords({ bot, itself, late, decider }: BotAway['answered']): string {
  const all = bot + itself + late + decider
  if (all === 0) return ''
  const who = [
    bot > 0 ? `${bot} by Vecdo Bot` : '',
    itself > 0 ? `${itself} by Vecdo itself, because the bot did not` : '',
    late > 0 ? `${late} by Vecdo, after the time that you set` : '',
    decider > 0 ? `${decider} by the Decider` : '',
  ].filter(Boolean)
  return `${count(all, 'question')} answered for you${bot === all ? '' : `: ${who.join(', ')}`}`
}

/** For how long nothing ran although there was work, why, and when. */
function offWords(off: BotAway['off'], now: number): string {
  if (off.length === 0) return ''
  const times = off.slice(0, TIMES).map(({ from, to, why }) => {
    const who = why === 'slept' ? 'the computer slept' : 'Vecdo did not run'
    return `${who} ${spanWords(from, to, now)}`
  })
  const more = off.length > TIMES ? [`and ${count(off.length - TIMES, 'more time')}`] : []
  return `${lasted(stillFor(off))} · ${[...times, ...more].join(', ')}`
}

/** What had gone wrong before that time already, or waited at a limit. `null`: nothing that the engine knows. */
export const beforeWords = (before: number): string | null =>
  before === 0
    ? null
    : `${count(before, 'other task')} had failed or stood still before that, and nobody went on with ${before === 1 ? 'it' : 'them'}.`

/** All of it in one line while the card is folded, with what went wrong apart, and red only where something failed. */
export function foldedAway(away: BotAway): { wrong: string; rest: string; tone: TroubleRow['tone'] } {
  const [bot, wrong] = [away.bot?.what ?? '', troubleWords(away.troubles)]
  const rest = awayWords(away).filter((words) => words !== bot && words !== wrong)
  const tone = away.bot || away.troubles.failed > 0 ? 'failed' : 'waiting'
  return { wrong: [bot, wrong].filter(Boolean).join(', '), rest: rest.join(', '), tone }
}
