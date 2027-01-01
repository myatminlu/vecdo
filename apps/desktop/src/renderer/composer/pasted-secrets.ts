import { secretsIn } from '@vecdo/protocol'
import { type Chip, oneLineBreak, type Part, partsOf, textOf } from './chips.ts'

// Pasted words that clearly look like passwords or keys, which the composer offers to keep as secrets of the task, as
// the owner decided on 2026-12-10 (4a), and the chips that take their places, so that the message never has a value.
// Without React and the DOM, so that tests can check it.

/** A secret in pasted words: a name for it, and its value as the box of the composer has it. */
export interface PastedSecret {
  name: string
  value: string
}

/**
 * Only a paste of up to so many letters is looked through for secrets, 64 KB of them: a longer one, like a log, would
 * hold the window up, and is no password that someone pastes for an agent.
 */
export const LOOKED_THROUGH = 64 * 1024

/**
 * The secrets of pasted words that were not offered before, each value once. Their line breaks are those of the box,
 * which has "\n" alone, also for words that came with "\r\n", like a key copied on Windows or from a mail: a value is
 * found in the message again only as the box has it.
 */
export function secretsOfPaste(pasted: string, offered: ReadonlySet<string> = new Set()): PastedSecret[] {
  if (pasted.length > LOOKED_THROUGH) return []
  const seen = new Set(offered)
  return secretsIn(oneLineBreak(pasted)).filter(({ value }) => {
    if (seen.has(value)) return false
    seen.add(value)
    return true
  })
}

/** Whether the words of the text of a composer have a value. Its chips are no words. */
export const inWords = (text: string, value: string): boolean =>
  value !== '' && partsOf(text).some((part) => typeof part === 'string' && part.includes(value))

/**
 * The text of a composer with a chip in every place of its words where a value is, and how many places those were: the
 * value twice, like typed and then pasted, leaves none of the two.
 */
export function chipInPlaceOf(text: string, value: string, chip: Chip): { text: string; places: number } {
  if (value === '') return { text, places: 0 }
  let places = 0
  const parts = partsOf(text).flatMap((part): Part[] => {
    if (typeof part !== 'string') return [part]
    const pieces = part.split(value)
    places += pieces.length - 1
    return pieces.flatMap((piece, index): Part[] => (index === 0 ? [piece] : [chip, piece]))
  })
  return { text: places === 0 ? text : textOf(parts), places }
}

/**
 * What the composer says after it kept secrets whose values the words of the message did not have any more, by their
 * names: a chip is never put in alone, as if the value were gone, when it may still be in the message in another shape.
 */
export const notFound = (names: string[]): string =>
  names.length === 1
    ? `Kept as ${names[0]}. Its value was not found in the message any more: check that it is not in it before you send.`
    : `Kept. The values of ${names.join(', ')} were not found in the message any more: check that they are not in it before you send.`

/** Why one was not kept as a secret. */
export const notKept = (name: string, error: unknown): string =>
  `${name} was not kept: ${error instanceof Error ? error.message : String(error)}`

/** A secret that was kept, with the value that the words of the message have for it. */
export interface KeptSecret {
  value: string
  chip: Chip
}

/**
 * The text of a composer with the chip of each kept secret in every place of its value, and the secrets whose value the
 * words no longer have. The longest value first, so that one that is part of another does not break it.
 */
export function chipsInPlace(text: string, kept: KeptSecret[]): { text: string; missing: KeptSecret[] } {
  const missing: KeptSecret[] = []
  let next = text
  for (const secret of [...kept].sort((a, b) => b.value.length - a.value.length)) {
    const placed = chipInPlaceOf(next, secret.value, secret.chip)
    if (placed.places === 0) missing.push(secret)
    next = placed.text
  }
  return { text: next, missing }
}
