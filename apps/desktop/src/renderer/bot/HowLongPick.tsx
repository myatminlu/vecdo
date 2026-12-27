import { type ReactNode, useState } from 'react'
import { Segmented } from '../parts/parts.tsx'
import styles from './HandOver.module.css'
import { firstChoice, type HowLong, howLongs, untilOf } from './hand-overs.ts'
import { untilWord } from './plan.ts'

/** What the user chose: a time by the clock, like the next morning, or how long from now. */
type Picked = { until: number } | { how: HowLong }

/** What they chose on the cards of the chat, by the card, because a card is drawn anew when they come back to it. */
const chosen = new Map<string, Picked>()

/**
 * How long the user hands something over, for as long as they are asked: `until` is what is signed when they press now,
 * `undefined` when nothing is chosen, and `picker` the choices. `first`: what is chosen before they choose. A time by
 * the clock stays the one that they chose while the clock goes on: once the next morning is another one, it is not made
 * that one for them, and when it is over, nothing is chosen. `named`: the time that they named to the bot, which is a
 * choice of its own as long as it can be. `card`: which card asks, whose choice stays while they look at something else.
 */
export function useHowLong(
  first: HowLong | null,
  now: number,
  { named = null, card }: { named?: number | null; card?: string | undefined } = {},
): { until: number | null | undefined; picker: ReactNode } {
  const [picked, setPicked] = useState(() => (card === undefined ? null : (chosen.get(card) ?? null)))
  const time = picked && 'until' in picked ? picked.until : null
  const over = time !== null && time <= now
  const how = picked === null ? first : 'until' in picked ? firstChoice(picked.until, now).how : picked.how
  const asked = time !== null && !over && how !== 'morning' ? time : named
  const until = how === null ? undefined : untilOf(how, now, asked)
  const pick = (value: HowLong) => {
    const at = value === 'morning' || value === 'asked' ? untilOf(value, now, asked) : null
    const next = at === null ? { how: value } : { until: at }
    if (card !== undefined) chosen.set(card, next)
    setPicked(next)
  }
  const means =
    until === undefined
      ? over
        ? `The time that you chose, ${untilWord(time, now)}, is over. Choose another one.`
        : firstChoice(named, now).why
      : until === null
        ? 'It has no end. Every seven days the chat of the bot says that it is still handed over.'
        : `Until ${untilWord(until, now)}. Then it is yours again by itself.`
  const picker = (
    <div className={styles.howLong}>
      <Segmented wraps choices={howLongs(now, asked)} value={how} label="How long" onChange={pick} />
      <p className={styles.means} aria-live="polite">
        {means}
      </p>
    </div>
  )
  return { until, picker }
}
