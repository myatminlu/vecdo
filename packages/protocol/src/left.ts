import { z } from 'zod'

// What only the user can decide or do now. The chat shows it open at once, never folded, in the colour of what waits for
// them, as the owner asked on 2026-12-10: everything they need to decide is in it, so that they read it once and decide.

/** A choice the user has, with what happens when they make it. `leaning`: it is what the Decider would answer. */
export const LeftOption = z.object({ label: z.string(), means: z.string(), leaning: z.boolean().optional() })
export type LeftOption = z.infer<typeof LeftOption>

/** One thing that the Decider leaves to the user. */
export const LeftItem = z.object({
  /** What is left to them, in a few words, like "Merge PR #12 into dev". */
  what: z.string(),
  /** Why the Decider did not decide it, like "production, deleting, money and access are always yours." */
  why: z.string(),
  /** What the Decider would answer. `null` when it has no answer of its own. */
  leaning: z.string().nullable(),
  /** Why it would answer that, in plain words. */
  reason: z.string(),
  /** How sure it is of its answer, from 0 to 100. */
  sure: z.int().min(0).max(100).nullable(),
  /** The choices, with what each means. Empty when only the user's own words answer it. */
  options: z.array(LeftOption),
  /** The point of the agent's status that it is, which Reply starts an answer to. `null` when it is none of them. */
  point: z.string().nullable(),
})
export type LeftItem = z.infer<typeof LeftItem>

/** What the Decider leaves to the user at once, like the things an agent asked at the end of its turn. */
export const LeftToYou = z.object({
  items: z.array(LeftItem).min(1),
  /** What happens next, like that the task waits for the user's reply. */
  next: z.string(),
  /** The question that waits for this, which is answered in its card. `null` at the end of a turn. */
  decisionId: z.uuid().nullable(),
  /** The question takes more than one of its options, which its own card lets the user pick. */
  multiple: z.boolean().optional(),
})
export type LeftToYou = z.infer<typeof LeftToYou>

/** The title of what is left to the user, in the app and in the terminal. */
export const LEFT_TITLE = 'Left to you'

/** Words without the stop at their end, also a Burmese one, to go into a sentence of their own. */
const withoutStop = (text: string) => text.trim().replace(/[\s.!。။]+$/u, '')

/** "yes, 90% sure", or the answer alone when it did not say how sure it is. */
export const leaningText = ({ leaning, sure }: Pick<LeftItem, 'leaning' | 'sure'>): string =>
  leaning === null ? '' : sure === null ? withoutStop(leaning) : `${withoutStop(leaning)}, ${sure}% sure`

/**
 * All of it in words, the way the app shows it, nothing folded: for a terminal, and for clients that do not know `left`.
 * One thing alone has no number.
 */
export function leftText({ items, next }: LeftToYou): string {
  const one = items.length === 1
  const lines = items.flatMap((item, n) => {
    const indent = one ? '' : '   '
    const rows = [
      `Why it is yours: ${item.why}`,
      item.leaning !== null && `The Decider would answer: ${leaningText(item)}.${item.reason ? ` ${item.reason}` : ''}`,
      item.options.length > 0 && 'Options:',
      ...item.options.map(
        (option) =>
          `- ${option.label}${option.leaning ? " (the Decider's answer)" : ''}${option.means ? `: ${option.means}` : ''}`,
      ),
    ].filter((row): row is string => typeof row === 'string')
    return [one ? `${LEFT_TITLE}: ${item.what}` : `${n + 1}. ${item.what}`, ...rows.map((row) => `${indent}${row}`)]
  })
  return [...(one ? [] : [`${LEFT_TITLE}:`]), ...lines, `Next: ${next}`].join('\n')
}

/** The first line of what the Decider left to the user at the end of a turn, as engines before 2026-12-10 wrote it. */
export const OLD_LEFT = 'The Decider leaves this to you:\n'

/**
 * Whether a notice is something only the user can decide or do, which clients show open, in the colour of what waits for
 * them: what the Decider leaves to them, a note that asks them to act, or what the Decider left to them at the end of a
 * turn by an engine before 2026-12-10, which said it only in words of one pattern.
 */
export const forUser = (notice: { text: string; left?: LeftToYou | undefined; needsYou?: true | undefined }) =>
  notice.left !== undefined || notice.needsYou === true || notice.text.startsWith(OLD_LEFT)
