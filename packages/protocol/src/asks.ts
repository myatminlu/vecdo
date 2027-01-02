import { lastStatusJson } from './delivered.ts'
import { readStatus, type StatusPoint, type StatusSection } from './status.ts'

// What the status of an answer asks the user, and what in it is only a note for them. Agents also wrote under `decide`
// what nobody has to decide, like "restart the Mac when you have time", and each of these stood in the Decision Box with
// "Waiting for you", as the owner said on 2026-12-26. One rule for the engine and all clients, which goes by what the point
// offers. Its words count only in one direction: they make a point ask that offers nothing, never the other way round, so
// no words of an agent hide a question. What is only a note stays in the answer, and its chat is unread.

/** Something that an answer asks the user. */
export interface Ask extends StatusPoint {
  text: string
}

/**
 * Whether words end a sentence as a question: with a question mark, or in Burmese, which writes none, with one of its two
 * endings. Not one in an address or in code.
 */
function readsAsQuestion(text: string): boolean {
  const words = text.replace(/`[^`]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ')
  return (
    /[?？؟](?=[\s"'”’»)\]）】」』*_]|$)/.test(words) || /(?:လား|လဲ)(?=[\s\u200b]*(?:[။()（）"'”’*_:—–]|$))/.test(words)
  )
}

/**
 * Whether a point of `decide` asks the user something: it has choices, a sign-in that Vecdo can start, or something that
 * only they can do and that the task waits for (`waits`), or it reads as a question.
 */
export const asksUser = (text: string, point: StatusPoint | null | undefined): boolean =>
  Boolean(point) || readsAsQuestion(text)

/** What of a section asks the user, or with `false` what in it are only notes, as a section. `null`: nothing. */
export function askingPart({ points, items, ...section }: StatusSection, asks: boolean): StatusSection | null {
  const kept = items.flatMap((text, n) => {
    const point = points?.[n] ?? null
    return asksUser(text, point) === asks ? [{ text, point }] : []
  })
  if (kept.length === 0) return null
  const offers = kept.some(({ point }) => point !== null)
  return {
    ...{ ...section, items: kept.map(({ text }) => text) },
    ...(offers ? { points: kept.map(({ point }) => point) } : {}),
  }
}

/**
 * What an answer asks the user. The last status counts: an agent that goes on without a tool, like after a message of the
 * user, writes its next answer behind the one before.
 */
export function asksIn(answer: string | null): Ask[] {
  const decide = sectionsOf(answer).find(({ kind }) => kind === 'decide')
  const asking = decide && askingPart(decide, true)
  return (asking?.items ?? []).map((text, n) => {
    return { ...(asking?.points?.[n] ?? { options: [], recommended: null, signIn: null }), text }
  })
}

/**
 * How many things an answer only mentions, which nobody has to decide: what it left, and the notes of what it asks. They
 * keep no task from being done.
 */
export function notesIn(answer: string | null): number {
  const count = (part: StatusSection | null) => part?.items.length ?? 0
  return sectionsOf(answer)
    .map((part) => (part.kind === 'left' ? count(part) : part.kind === 'decide' ? count(askingPart(part, false)) : 0))
    .reduce((sum, n) => sum + n, 0)
}

function sectionsOf(answer: string | null): StatusSection[] {
  const json = lastStatusJson(answer ?? '')
  return (json === null ? null : readStatus(json)) ?? []
}

/** So many letters of a question are enough to know it by: a long one is written down cut (`wordsOf` of the engine). */
const KNOWN_BY = 400
/** A question by its letters and digits alone, whatever signs, spaces and capitals it has where it was written again. */
const lettersOf = (text: string): string =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '')
    .slice(0, KNOWN_BY)

/**
 * Whether what the engine says to be settled (`settles` of a notice) is this question of a card: by its words, with its
 * choices or without them, as the agent asked it or as the Decider named it.
 */
export function isSettled(
  settles: readonly string[],
  { what, point, options }: { what: string; point?: string | null | undefined; options: readonly { label: string }[] },
): boolean {
  const choices = options.map(({ label }) => label).join(' · ')
  const texts = [what, point ?? what].flatMap((text) => [text, `${text} (${choices})`]).map(lettersOf)
  return settles.map(lettersOf).some((one) => one !== '' && texts.includes(one))
}
