import { z } from 'zod'

// How a goal of Vecdo Bot stands, in one line, as the owner asked on 2026-12-31. "Stuck" stood at goals in which nothing
// had failed: they waited for a merge of the user, for the limit of an account, for a day, or the user had put them off.
// So the line says what is waited for, who has to do something, and what goes on meanwhile. The engine works it out in one
// place (apps/engine/src/goal-stands.ts), for each step and for the goal, and every client says it with the words below.
//
// - What the engine sees counts more than what the bot wrote into its list. What only the bot wrote has `by`, and the line
//   says that it is so.
// - The names of steps and the questions of agents are content: they stand in quotes, and are only ever text.
// - What a button opens (`opens`) is an id of the engine or an address that GitHub gave it, never something out of such
//   words. It opens what is there, and allows nothing.

/**
 * `needs`: the user has to do something, which `what` says. `look`: something failed, or nothing goes on and nobody can say
 * why. `works`: an agent works on it. `next`: the bot goes on with it. `later`: it goes on at a time. `waits`: it waits for
 * something else that Vecdo can name, like checks or a pull request. `paused`: the user stopped or paused it. `off`: they
 * put it off. In the order in which the user looks at them: what needs them, then what works, then what goes on by itself.
 */
export const StandsIs = z.enum(['needs', 'look', 'works', 'next', 'later', 'waits', 'paused', 'off'])
export type StandsIs = z.infer<typeof StandsIs>

/** What each is called, for the pointer that rests on its mark and for who hears the screen. */
export const STANDS_NAMES: Record<StandsIs, string> = {
  needs: 'Needs you',
  look: 'Needs a look',
  works: 'Working',
  next: 'Comes next',
  later: 'Goes on by itself',
  waits: 'Waits',
  paused: 'Paused by you',
  off: 'Put off',
}

/** What the one button of a line opens. A client that does not know one of them shows no button. */
export const StandsOpens = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task'), workspaceId: z.uuid() }),
  /** `url`: as GitHub gave it. */
  z.object({ kind: z.literal('pull'), number: z.int(), url: z.string() }),
  z.object({ kind: z.literal('accounts') }),
  /** The settings of the bot, where the user ticks the accounts for it. */
  z.object({ kind: z.literal('settings') }),
  /** The chat of the bot, to write to it. */
  z.object({ kind: z.literal('chat') }),
])
export type StandsOpens = z.infer<typeof StandsOpens>

export const StepStands = z.object({
  is: StandsIs,
  /** What the user has to do, what is waited for, or what happened, in a few words of Vecdo. */
  what: z.string(),
  /** What others say of it, like the question of an agent: content. */
  detail: z.string().nullable(),
  /** Since when. `null`: nobody knows. */
  at: z.int().nullable(),
  /** When it goes on. `day`: only which day is known. */
  until: z.int().nullable(),
  day: z.boolean().optional(),
  /** Only the bot said so in its list, and Vecdo cannot tell. */
  by: z.literal('bot').optional().catch(undefined),
  /**
   * Nothing has moved there for a while. Of what works: its agent may be at a long command, or it hangs. Of what needs a
   * look: nothing failed that the engine knows of, and nobody has said why it does not go on.
   */
  still: z.literal(true).optional().catch(undefined),
  opens: StandsOpens.nullable().catch(null),
})
export type StepStands = z.infer<typeof StepStands>

/** Some steps in a line: the first of them by its name, and how many there are. `still`: nothing moves in any of them. */
const SomeSteps = z.object({
  step: z.string(),
  of: z.int().positive(),
  still: z.literal(true).optional().catch(undefined),
})
type SomeSteps = z.infer<typeof SomeSteps>

export const GoalStands = StepStands.extend({
  /** The step that this is about, in the words of the bot. `null`: it is about all of the goal. */
  step: z.string().nullable(),
  /** The steps that an agent works on now: those in which something moves, and only without such a one the others. */
  works: SomeSteps.nullable(),
  /**
   * Those that need somebody too: the user, where this one needs a look, and else a look, also where only one of the tasks
   * of a step needs it while more counts first there.
   */
  also: SomeSteps.nullable().catch(null),
  /** The first step that comes after that. */
  next: z.string().nullable(),
})
export type GoalStands = z.infer<typeof GoalStands>

/** A time as a client writes it, like "at 3:01 pm" or "on Jan 5". `day`: only the day. `null`: it is over. */
export type SaysWhen = (at: number, day: boolean) => string | null

/** What stands at a step that nobody has begun. */
export const NOT_BEGUN = 'Not started'

/** Words as they go on in a sentence, but for a name. */
const lower = (text: string) =>
  /^(?:Vecdo|GitHub)\b/.test(text) ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`
const quoted = (text: string) => `“${text}”`
const joined = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(' · ')
const AS_IT_WROTE = 'as Vecdo Bot wrote'

/** How a step stands, in the list where its name stands beside it. */
export function stepStandsWords({ is, what, detail, until, day = false, by }: StepStands, says: SaysWhen): string {
  const when = until === null ? null : says(until, day)
  const claimed = by === 'bot' && AS_IT_WROTE
  if (is === 'later' && by === 'bot') return joined(`Waits until ${when?.replace(/^(?:at|on) /, '') ?? 'now'}`, claimed)
  if (is === 'later') return joined(`Goes on by itself ${when ?? 'in a moment'}`, lower(what))
  const said = detail && (is === 'needs' ? ` ${quoted(detail)}` : is === 'look' && `: ${quoted(detail)}`)
  return joined(`${what}${said || ''}`, claimed)
}

/**
 * The line of a goal, the same in every client: `line`, what is waited for or what goes on, and `rest`, what else needs
 * somebody, and what goes on meanwhile or comes after that. What the user has to do stands before every name.
 */
export function goalStandsWords(stands: GoalStands, says: SaysWhen): { line: string; rest: string | null } {
  const { is, works, also, next } = stands
  const isFirst = is === 'next' || is === 'off'
  const rest = [
    also && alsoWords(is, also),
    works && is !== 'works' && `meanwhile ${goesOn(works)}`,
    next !== null && !isFirst && (is === 'works' || !works) && `then ${quoted(next)}`,
  ].filter((words) => typeof words === 'string')
  const text = rest.join(' · ')
  return { line: lineOf(stands, says), rest: text === '' ? null : `${text.charAt(0).toUpperCase()}${text.slice(1)}` }
}

const named = ({ step, of }: SomeSteps) => `${quoted(step)}${of > 1 ? ` and ${of - 1} more` : ''}`
const alsoWords = (is: StandsIs, also: SomeSteps) =>
  is === 'works'
    ? `something in ${named(also)} needs a look`
    : `${named(also)} ${also.of > 1 ? 'need' : 'needs'} ${is === 'needs' ? 'a look' : 'you'} too`
/** That nothing moves in what works is never said as if it went on. */
const notMoving = ({ of }: SomeSteps) => `nothing moved in ${of > 1 ? 'them' : 'it'} for a while`
const goesOn = (works: SomeSteps) => {
  const many = works.of > 1
  if (works.still) return `${named(works)} ${many ? 'work' : 'works'}, but ${notMoving(works)}`
  return `${named(works)} ${many ? 'go' : 'goes'} on`
}

function lineOf(stands: GoalStands, says: SaysWhen): string {
  const { is, what, detail, step, by, works, opens } = stands
  const words = stepStandsWords(stands, says)
  const name = step !== null && quoted(step)
  if (is === 'needs') {
    // Where only the bot says that something waits for the user, that is the step itself.
    if (by === 'bot' && name) return `Needs you: ${joined(name, AS_IT_WROTE)}`
    // Without a question its words say how the task stands, like that it stopped at a limit, and not what to do.
    return `Needs you: ${joined(opens?.kind === 'task' && detail === null && name, lower(words))}`
  }
  if (is === 'look') return `Needs a look: ${name ? joined(name, lower(words)) : lower(words)}`
  if (!name || is === 'off') return words
  if (is === 'works')
    return joined(`Works on ${works ? named(works) : name}`, works?.still === true && notMoving(works))
  if (is === 'next') return joined(`Next: ${name}`, what !== NOT_BEGUN && lower(words))
  if (is === 'paused') return joined(`Paused: ${name}`, lower(words).replace(/^paused /, ''))
  return /^(?:Waits|Goes on)\b/.test(words) ? `${name} ${lower(words)}` : joined(`${name} waits`, lower(words))
}

/** What the button of a line is called. */
export function opensWords(opens: StandsOpens): string {
  if (opens.kind === 'task') return 'Open its task'
  if (opens.kind === 'pull') return `Open #${opens.number}`
  if (opens.kind === 'settings') return 'Settings › Vecdo Bot'
  return opens.kind === 'accounts' ? 'Open accounts' : 'Write to Vecdo Bot'
}

/** Goals or steps in the order in which the user looks at them. Those that stand the same stay as they are. */
export function standsInOrder<T>(all: readonly T[], isOf: (one: T) => StandsIs): T[] {
  const place = (one: T) => StandsIs.options.indexOf(isOf(one))
  return all.toSorted((a, b) => place(a) - place(b))
}

/** In how many ways some of them stand, and how many in each, in the same order. */
export const standsCounts = (all: readonly { is: StandsIs }[]): { is: StandsIs; of: number }[] =>
  StandsIs.options.flatMap((is) => {
    const of = all.filter((one) => one.is === is).length
    return of > 0 ? [{ is, of }] : []
  })
