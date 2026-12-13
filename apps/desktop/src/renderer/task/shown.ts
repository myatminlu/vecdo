import type { Attachment, ChatEvent, Decision, DecisionOption } from '@vecdo/protocol'
import { kindOfFile } from '../parts/viewer.ts'

// The pictures and files that agents showed, where the user decides, as the owner chose on 2026-12-10: in the main chat
// with the lines of its tasks, in the card of a question with what its turn showed before it asked, on the choices that
// have a picture, and with what was picked in the Decision Box. No React here, so that tests can check it.

/** A file that an agent showed, with what it shows, and the whole path of its original for Show in Finder. */
export interface Shown {
  file: Attachment
  title: string | null
  from: string | null
}

/** A picture shows in a row of pictures; any other file, like a PDF or a page, as a card with its name. */
export const isPicture = ({ file }: Pick<Shown, 'file'>) => kindOfFile(file.mediaType, file.name) === 'picture'

/**
 * What the turn of a question showed before it was asked, in order: before the event that asked it, by its place in the
 * chat, else, before that event is there, by time.
 */
export function shownBefore(
  events: readonly ChatEvent[],
  decision: Pick<Decision, 'id' | 'turnId' | 'createdAt'>,
): Shown[] {
  const asked = events.find(({ event }) => event.type === 'decision.asked' && event.decisionId === decision.id)?.seq
  const before = (seq: number, at: number) => (asked === undefined ? at <= decision.createdAt : seq < asked)
  return events.flatMap(({ turnId, at, seq, event }) =>
    event.type === 'file.shown' && turnId === decision.turnId && before(seq, at)
      ? [{ file: event.file, title: event.title, from: event.from ?? null }]
      : [],
  )
}

/** The pictures of the choices of a question, each with its choice as what it shows. */
export function choicePictures(options: readonly DecisionOption[]): Shown[] {
  return options.flatMap(({ label, picture }) => {
    if (!picture) return []
    const { from, ...file } = picture
    return [{ file, title: label, from: from ?? null }]
  })
}

/** Whether two files are the same picture of the agent: the same original, else the same name and size. */
const same = (one: Shown, other: Shown) =>
  one.from && other.from
    ? one.from === other.from
    : one.file.name === other.file.name && one.file.size === other.file.size

/** What else the turn showed, beside the pictures on the choices, which are not shown twice. */
export function alsoShown(shown: readonly Shown[], options: readonly DecisionOption[]): Shown[] {
  const onChoices = choicePictures(options)
  return shown.filter((one) => !onChoices.some((picture) => same(one, picture)))
}

/** The picture of what was picked, for the Decision Box: of the first choice of the answer that has one, else `null`. */
export function pickedPicture(decision: Pick<Decision, 'options' | 'answer'>): Shown | null {
  const answer = decision.answer
  if (!answer) return null
  const pictures = choicePictures(decision.options)
  // Several picks are joined with ", ", which a label may also have: the whole answer first.
  const named = [answer, ...answer.split(', ')].map((part) => part.trim())
  return named.map((part) => pictures.find(({ title }) => title === part)).find((picture) => picture) ?? null
}
