import { type AwayTrouble, type BotAway, lasted, pullWords, stillFor } from '@vecdo/protocol'
import type { LogPart } from '../decisions/plan.ts'
import { BOT_NAME, untilWord } from './plan.ts'

// "While you were away", a part of what stands beside the chat of Vecdo Bot, as the owner asked on 2027-01-02: what it says.
// The engine counts all of it (`bot.away`), and nothing here makes it sound better than it is: an old word of GitHub says
// how old it is, and that nothing finished is said too.
//
// It says only what no other part beside that chat has. Which tasks work, wait or need the user stands above it, with the
// numbers of the Board, so a second number here would only be another one to understand. No React here, so that tests can
// check it.

/** So much of what went wrong shows at first. */
export const FIRST_TROUBLE = 5

/** Before it lasted so long, what happened is no news of a time in which the user was away. */
const LEAST_MS = 30 * 60_000

/** An answer of GitHub that is older than this is told with its time. */
const OLD_WORD_MS = 15 * 60_000

/** So many of the times in which nothing ran are told one by one. */
const TIMES = 3

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** What the part has to say. */
export interface AwaySays {
  /** How long they were away, and of when that is. `null`: what stands here is of no such time. */
  ms: number | null
  span: string | null
  /** What went wrong that no list has, the worst first. */
  trouble: AwayTrouble[]
  rows: AwayRow[]
}

/**
 * What there is to say, `null` for nothing. `isListed`: whether the lists above have a task, which then say how it stands.
 */
export function awaySays(away: BotAway, now: number, isListed: (workspaceId: string) => boolean): AwaySays | null {
  const trouble = away.trouble.filter(
    ({ alone, workspaceId }) => alone || workspaceId === null || !isListed(workspaceId),
  )
  // While everything is handed over, the chat of the bot says why it does nothing.
  if (!away.open && away.bot) trouble.unshift(ofBot(away.bot))
  const ms = away.to - away.from
  const was = ms >= LEAST_MS || (!away.open && ms > 0)
  const rows = was && hasNews(away) ? awayRows(away, now) : []
  if (rows.length === 0) return trouble.length === 0 ? null : { ms: null, span: null, trouble, rows }
  return { ms, span: awaySpan(away, now), trouble, rows }
}

/** Why Vecdo Bot itself did nothing, as one of what went wrong. Both are words of Vecdo, so nothing of it is a quote. */
const ofBot = ({ what, detail, at }: NonNullable<BotAway['bot']>): AwayTrouble => ({
  ...{ tone: 'stands', name: BOT_NAME, project: null, what: detail ? `${what}: ${detail}` : what, detail: null },
  ...{ at, until: null, workspaceId: null },
})

/** Whether anything happened in that time but what the lists have, like that tasks work or that the computer slept. */
const hasNews = ({ finished, runs, pulls, allowed, done, answered, off, spent, leftOut = 0 }: BotAway): boolean =>
  finished + runs + allowed.all + (done?.all ?? 0) + leftOut + spent + off.length > 0 ||
  answered.bot + answered.itself + answered.late + answered.decider > 0 ||
  pullWords(pulls) !== ''

/** From when to when, like "Dec 23, 10:50 pm – now". `to`: `null` for until now. */
export const spanWords = (from: number, to: number | null, now: number): string =>
  `${untilWord(from, now)} – ${to === null ? 'now' : untilWord(to, now)}`

/** Whether it still goes on: nobody came back since (`BotAway.at`). */
const goesOn = ({ to, at = to, open }: Pick<BotAway, 'to' | 'at' | 'open'>): boolean => open && to >= at

/** Of when it is, and how it is since when everything is the user's again. */
const awaySpan = (away: BotAway, now: number): string => {
  const words = spanWords(away.from, goesOn(away) ? null : away.to, now)
  return away.open ? words : `${words}. Since then you are asked again.`
}

/** The time of which the log is that shows it one by one. `to`: `null` for until now. */
export const logTime = (away: BotAway): { from: number; to: number | null } => ({
  from: away.from,
  to: goesOn(away) ? null : away.to,
})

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

/**
 * What happened in numbers, a row for each. What finished is always told, also that nothing did. Not which tasks work, wait
 * for something, need the user or have a step set aside: that is how it is now, and stands above with its own numbers.
 */
function awayRows(away: BotAway, now: number): AwayRow[] {
  const { finished, runs, pulls, allowed, done: passed, answered, off, spent, leftOut = 0, to } = away
  const tasks = [
    finished > 0 ? count(finished, 'task') : '',
    runs > 0 ? count(runs, 'run of automations', 'runs of automations') : '',
  ].filter(Boolean)
  const done = [tasks.join(', ') || 'No task', pullWords(pulls), saidWhen(pulls, to, now)].filter(Boolean)
  const row = (name: string, text: string, see: AwayRow['see'] = null) => (text ? [{ name, text, see }] : [])
  return [
    ...row('Finished', done.join(' · ')),
    ...row('Allowed', allowed.all > 0 ? `${allowed.all} by Vecdo Bot${keptWords(allowed)}` : '', 'allowed'),
    ...row('Not asked', passed?.all ? `${count(passed.all, 'thing')} done${keptWords(passed)}` : '', 'done'),
    // What Vecdo answers after the time that the user set, and what the Decider answers, is not in the log of the bot.
    ...row('Decided', questionWords(answered), answered.bot + answered.itself > 0 ? 'answered' : null),
    ...row('Nothing ran', offWords(off, now)),
    ...row('Spent', spent > 0 ? `$${spent.toFixed(2)} with API keys` : ''),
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
