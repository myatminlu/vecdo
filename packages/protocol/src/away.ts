import { z } from 'zod'

// What the user comes back to after they handed over everything and were not asked, as the owner decided on 2026-12-24:
// the card "While you were away" in the chat of Vecdo Bot, and one summary a day. The engine counts all of it in its own
// database (apps/engine/src/while-away.ts), and nothing in it is what an agent claims of its work.

const Count = z.int().min(0)

/**
 * Something that went wrong, stands still or needs the user, and is still so. `failed`: it ended without what it was to
 * do. `stands`: nothing goes on there, or only later. `look`: it goes on or says that it is done, but the engine knows
 * something that speaks against that, like a review that still finds problems. `yours`: it finished, and its answer
 * leaves something that only the user can decide or do.
 */
export const AwayTrouble = z.object({
  tone: z.enum(['failed', 'stands', 'look', 'yours']),
  /** What it is about, like the name of a task, with its project. Names are the words of others, never of the engine. */
  name: z.string(),
  project: z.string().nullable(),
  /** How it stands, in the words of the engine. */
  what: z.string(),
  /** More about it in the words of others, like an error or a question: content, without secrets. */
  detail: z.string().nullable(),
  /** Since when it is so. */
  at: z.int(),
  /** When it goes on by itself, like at the reset of a limit. `null`: nobody knows, or it does not. */
  until: z.int().nullable(),
  /** The task that it is about. `null`: an automation or a key. */
  workspaceId: z.uuid().nullable(),
  /**
   * No list of tasks says this: an automation that Vecdo turned off, a key whose budget is nearly used, or something that
   * an agent wanted to look at again and could not. Older engines do not say it.
   */
  alone: z.boolean().optional(),
})
export type AwayTrouble = z.infer<typeof AwayTrouble>

/** What happened while everything was handed over, since the user last put this away, see `VecdoBot.away`. */
export const BotAway = z.object({
  /**
   * When they were away last, as far as everything was handed over then: what is counted here, like the tasks that
   * finished, is of that time. The same twice: they were not. Where no app says when they are there (`user.here`), it is
   * all of the time since they put this away.
   */
  from: z.int(),
  to: z.int(),
  /** Whether everything is still handed over. */
  open: z.boolean(),
  /**
   * Of which time what went wrong is told, which stays until they put it away: since then (`VecdoBot.away.from`), until
   * `at`, which "Got it" says back (`bot.awaySeen`). Older engines do not say it: then it is that from `from` to `to`.
   */
  since: z.int().optional(),
  at: z.int().optional(),
  /** Why Vecdo Bot itself does not lead or answer now, like after it stopped itself. `null`: it does. */
  bot: AwayTrouble.pick({ what: true, detail: true, at: true }).nullable(),
  /** The worst first, at most fifty and fifty of `yours`, and how many there are of each in all. */
  trouble: z.array(AwayTrouble),
  troubles: z.object({ failed: Count, stands: Count, look: Count, yours: Count }),
  /**
   * Tasks that had failed, were cut off, stood at a limit or were stopped by an agent before, or while the user was there
   * and asked, and that nobody went on with.
   */
  before: Count,
  /** When nothing ran although work was open, because the computer slept or Vecdo did not run. */
  off: z.array(z.object({ from: z.int(), to: z.int(), why: z.enum(['slept', 'off']) })),
  /**
   * Tasks that finished, and the same of the runs of automations: without those that are among the `trouble`, but with
   * those that only leave something to the user (`yours`).
   */
  finished: Count,
  runs: Count,
  /** Tasks whose agents work now. */
  working: Count,
  /**
   * Tasks that only wait for something that comes by itself, like a command in the background, the checks on GitHub or a
   * time. Older engines do not say it, and count those with such a command as `working`.
   */
  watched: Count.optional().catch(undefined),
  /**
   * The pull requests of its tasks that came to this in that time, as GitHub said last. `none`: without checks, which is
   * not green. `at`: when GitHub said so, of the one that was looked at longest ago. `silent`: since when GitHub gives no
   * answer, so that there may be more.
   */
  pulls: z.object({
    ...{ green: Count, red: Count, running: Count, none: Count, merged: Count, closed: Count },
    at: z.int().nullable(),
    silent: z.int().nullable(),
  }),
  /** What Vecdo Bot allowed, how much of it had a backup first, and how much of that Undo still puts back. */
  allowed: z.object({ all: Count, kept: Count, undo: Count }),
  /**
   * What its tasks did and nobody was asked about, not even Vecdo Bot, as the log of that has it (`Passed`), with the same
   * numbers. Not given by an engine from before that log.
   */
  done: z.object({ all: Count, kept: Count, undo: Count }).optional(),
  /**
   * The questions of tasks that were answered in the user's place: by Vecdo Bot; by Vecdo itself, because the bot did not;
   * with what the agent recommends after the time that the user set (`Settings.answerAfter`); and by the Decider, like
   * while the user had stopped the bot.
   */
  answered: z.object({ bot: Count, itself: Count, late: Count, decider: Count }),
  /** How much is set aside for the user now, all of `BotBoard.aside`. */
  aside: Count,
  /** How much was left out in that time with full permission: nobody is asked about it. Older engines do not say it. */
  leftOut: Count.optional(),
  /** What was spent with API keys, in US dollars. */
  spent: z.number().min(0),
})
export type BotAway = z.infer<typeof BotAway>

/**
 * The last summary of a day, as clients tell it once, like in a notification: only numbers and words of Vecdo, never a
 * name or a word of a task. `at` is what makes it another one.
 */
export const BotTold = z.object({ at: z.int(), title: z.string(), text: z.string() })
export type BotTold = z.infer<typeof BotTold>

/** A number with what it counts, empty for none, like "1 task". */
const many = (n: number, one: string, more = `${one}s`) => (n === 0 ? '' : `${n} ${n === 1 ? one : more}`)

/** How long something lasted, like "6 h 28 min", and from two days on like "3 days 4 h". */
export function lasted(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const hours = Math.floor(minutes / 60)
  if (hours >= 48) return `${Math.floor(hours / 24)} days${hours % 24 > 0 ? ` ${hours % 24} h` : ''}`
  return [hours > 0 ? `${hours} h` : '', minutes % 60 > 0 || hours === 0 ? `${minutes % 60} min` : '']
    .filter(Boolean)
    .join(' ')
}

/** How much there is of all of it. */
export const troubleCount = ({ failed, stands, look, yours }: BotAway['troubles']): number =>
  failed + stands + look + yours

/** What went wrong or stands still, in numbers, like "2 failed, 1 stands still". Empty: nothing that the engine knows. */
export const troubleWords = ({ failed, stands, look, yours }: BotAway['troubles']): string =>
  [
    many(failed, 'failed', 'failed'),
    many(stands, 'stands still', 'stand still'),
    many(look, 'needs a look', 'need a look'),
    many(yours, 'waits for your decision', 'wait for your decision'),
  ]
    .filter(Boolean)
    .join(', ')

/** The pull requests in numbers, those that are red first, like "1 pull request red, 6 green". */
export function pullWords({ green, red, running, none, merged, closed }: BotAway['pulls']): string {
  const [first, ...rest] = [
    { n: red, word: 'red' },
    { n: green, word: 'green' },
    { n: merged, word: 'merged' },
    { n: running, word: 'with checks that still run' },
    { n: none, word: 'without checks' },
    { n: closed, word: 'closed' },
  ].filter(({ n }) => n > 0)
  if (!first) return ''
  return [`${many(first.n, 'pull request')} ${first.word}`, ...rest.map(({ n, word }) => `${n} ${word}`)].join(', ')
}

/** For how long nothing ran in that time, all together. */
export const stillFor = (off: BotAway['off']): number => off.reduce((ms, { from, to }) => ms + to - from, 0)

/** All of it in numbers, what went wrong first, so that a line that is cut never hides that. */
export function awayWords({ bot, troubles, off, pulls, ...away }: BotAway): string[] {
  const { finished, runs, working, watched = 0, allowed, done, answered, aside, spent } = away
  const still = stillFor(off)
  const questions = answered.bot + answered.itself + answered.late + answered.decider
  return [
    bot?.what ?? '',
    troubleWords(troubles),
    still > 0 ? `nothing ran for ${lasted(still)}` : '',
    many(finished, 'task finished', 'tasks finished'),
    many(runs, 'run of automations finished', 'runs of automations finished'),
    pullWords(pulls),
    many(working, 'task still works', 'tasks still work'),
    many(watched, 'task waits for what comes by itself', 'tasks wait for what comes by itself'),
    many(allowed.all, 'thing allowed by Vecdo Bot', 'things allowed by Vecdo Bot'),
    many(done?.all ?? 0, 'thing done without asking', 'things done without asking'),
    many(questions, 'question answered for you', 'questions answered for you'),
    many(aside, 'set aside for you', 'set aside for you'),
    spent > 0 ? `$${spent.toFixed(2)} spent with API keys` : '',
  ].filter(Boolean)
}
