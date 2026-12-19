import {
  type ArtifactKind,
  type Attachment,
  type ChatEvent,
  type Decision,
  type DecisionOption,
  noteOn,
} from '@vecdo/protocol'
import { kindOfFile } from '../parts/viewer.ts'

// The pictures and files that agents showed, where the user decides, as the owner chose on 2026-12-10: in the main chat
// with the lines of its tasks, in the card of a question with what was shown for it, on the choices that
// have a picture, and with what was picked in the Decision Box. No React here, so that tests can check it.

/** A file that an agent showed, with what it shows, and the whole path of its original for Show in Finder. */
export interface Shown {
  file: Attachment
  title: string | null
  from: string | null
}

/** A picture shows in a row of pictures; any other file, like a PDF or a page, as a card with its name. */
export const isPicture = ({ file }: Pick<Shown, 'file'>) => kindOfFile(file.mediaType, file.name) === 'picture'

/** A page that an agent showed with its question, like mock-ups to choose from. */
export interface ShownPage {
  name: string
  title: string
  kind: ArtifactKind
}

/** What a question is about: the pictures and files shown for it, and the page. */
export interface ShownFor {
  files: Shown[]
  page: ShownPage | null
}

const NOTHING: ShownFor = { files: [], page: null }

/** After so many steps, the agent has worked on other things since it showed something, and asks about those. */
const WORKED_ON = 8

/**
 * What belongs to a question, in order, of what its turn showed before it asked: before the event that asked it, by its
 * place in the chat, else, before that event is there, by time. Not all that the turn showed, as the owner asked on
 * 2026-12-17, whose cards showed screenshots of work long done beside a question about something else:
 * - only since the user last said something in the turn, a message or an answer to the question before;
 * - the newest page, and the files shown after it: a page with mock-ups is what is asked about, not what came before;
 * - nothing when the agent went on working after it showed the last of it.
 */
export function shownFor(
  events: readonly ChatEvent[],
  decision: Pick<Decision, 'id' | 'turnId' | 'createdAt'>,
): ShownFor {
  const asked = events.find(({ event }) => event.type === 'decision.asked' && event.decisionId === decision.id)?.seq
  const before = (seq: number, at: number) => (asked === undefined ? at <= decision.createdAt : seq < asked)
  let files: Shown[] = []
  let page: ShownPage | null = null
  let steps = 0
  for (const { turnId, at, seq, event } of events) {
    if (turnId !== decision.turnId || !before(seq, at)) continue
    if (event.type === 'decision.answered' || event.type === 'message.added' || event.type === 'turn.started') {
      files = []
      page = null
    } else if (event.type === 'artifact') {
      page = { name: event.name, title: event.title, kind: event.kind }
      files = []
      steps = 0
    } else if (event.type === 'file.shown') {
      // The same picture shown again, like after a fix, is the new one.
      const next = { file: event.file, title: event.title, from: event.from ?? null }
      files = [...files.filter((one) => !one.from || one.from !== next.from), next]
      steps = 0
    } else if (event.type === 'tool.started') steps++
  }
  return steps > WORKED_ON ? NOTHING : { files, page }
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
  // Several picks are joined with ", ", which a label may also have: the whole answer first. A note comes after them.
  const noted = pictures.find(({ title }) => title && noteOn(answer, title))
  if (noted) return noted
  const named = [answer, ...answer.split(', ')].map((part) => part.trim())
  return named.map((part) => pictures.find(({ title }) => title === part)).find((picture) => picture) ?? null
}
