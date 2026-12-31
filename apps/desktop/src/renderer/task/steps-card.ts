import { type Decision, type DidStep, type LeftStep, type ReplyTo, sayYes } from '@vecdo/protocol'

// The card of what was left out, as Vecdo itself shows it once: the whole command, the real reason, and one way that gets
// it done. As the owner asked on 2026-12-29, one answer there is enough. No React here, so that tests can check it.

/** What the chat has of such a card: the message of Vecdo, and what came of its steps since. */
export interface StepsShown {
  /** The message itself, which an answer in the card replies to, so that nobody has to guess what it is about. */
  seq: number
  steps: LeftStep[]
  /** The steps that a yes gets done, by their ids. */
  asks: string[]
  /** What went on since, by the ids of the steps. */
  did: Record<string, DidStep>
  /** The steps that a later message shows once more. */
  again: string[]
  /** A later message shows steps that a yes gets done, so what the user writes is for those. */
  isOlder: boolean
}

/** How a step stands now. */
export type StepNow = 'open' | 'goes' | 'done' | 'failed' | 'ran' | 'again' | 'closed' | 'dropped'

type AsideNow = Pick<NonNullable<Decision['aside']>, 'state' | 'ended' | 'why'>

/** How one stands now, as the engine saw it: what the chat says of it first, then what the engine has of it. */
export function stepNow(
  { id }: Pick<LeftStep, 'id'>,
  { did, again }: Pick<StepsShown, 'did' | 'again'>,
  aside: AsideNow | null,
): StepNow {
  const done = did[id]
  if (done) return done.ended === 'well' ? 'done' : done.ended === 'failed' ? 'failed' : 'ran'
  if (aside?.state === 'used') return aside.ended === 'well' ? 'done' : (aside.ended ?? 'goes')
  if (aside?.state === 'allowed') return 'goes'
  if (again.includes(id)) return 'again'
  if (aside?.state === 'closed') return 'closed'
  return aside?.state === 'dropped' ? 'dropped' : 'open'
}

/**
 * The same for its mark, as the owner asked on 2026-12-30: an icon in a colour, which takes no room, and these words for
 * whoever rests on it and for a screen reader. Each mark has a shape of its own, for those who do not see the colours.
 */
export const NOW: Record<StepNow | 'back', { words: string; look: 'waits' | 'well' | 'bad' | 'goes' | 'quiet' }> = {
  open: { words: 'Not done', look: 'waits' },
  goes: { words: 'Goes on now', look: 'goes' },
  done: { words: 'Done', look: 'well' },
  failed: { words: 'It failed', look: 'bad' },
  ran: { words: 'It ran, and Vecdo cannot tell how it ended', look: 'quiet' },
  again: { words: 'Shown again below', look: 'quiet' },
  closed: { words: 'Not needed any more', look: 'quiet' },
  dropped: { words: 'You said no', look: 'quiet' },
  back: { words: 'Put back', look: 'quiet' },
}
/** What the mark says once they said yes here, until the engine has more to say. */
export const SAID_YES = 'You said yes. Its task hears it now.'

/** Whether two are the same step of the same task, as the engine tells them (left-steps.ts there). */
export const isSameStep = (one: LeftStep, other: LeftStep): boolean =>
  one.chatId === other.chatId && one.title === other.title && one.detail === other.detail && one.folder === other.folder

/** The title of a step without the question mark that it would have had as a question. */
export const stepTitle = (title: string): string => title.replace(/\?$/, '')

/** What a press on a button of the card sends as words of the user, and what they reply to. */
export interface SaysYes {
  words: string
  to: ReplyTo
}
/** Sends it as a message of theirs with this id, the same when it is sent again, so that it goes once. */
export type SendsYes = (yes: SaysYes, id: string) => Promise<void>

/** The yes to one of several: they reply to its command alone. */
export const yesToOne = ({ seq }: Pick<StepsShown, 'seq'>, { detail, title }: LeftStep): SaysYes => ({
  words: sayYes(1),
  to: { seq, words: detail ?? title },
})

/**
 * The yes to all of these: they reply to exactly this message, so it is about nothing else, whatever was asked before or
 * after it. The last one that is left of several is named by its command.
 */
export function yesToAll(shown: Pick<StepsShown, 'seq' | 'steps'>, these: readonly LeftStep[]): SaysYes {
  const [only] = these
  if (these.length === 1 && only && shown.steps.length > 1) return yesToOne(shown, only)
  return { words: sayYes(these.length), to: { seq: shown.seq } }
}

/** What the button for that says: which steps these are, by their numbers, where the card has others too. */
export function yesSays(steps: readonly LeftStep[], these: readonly LeftStep[]): string {
  if (steps.length === 1) return 'Yes, do it'
  if (steps.length === these.length) return `Yes to all ${steps.length}`
  const numbers = steps.flatMap((step, n) => (these.includes(step) ? [n + 1] : []))
  if (numbers.length === 1) return `Yes to step ${numbers[0]}`
  return `Yes to steps ${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`
}

/** How many of them are not done. */
export function notDone(open: number, steps: number): string {
  if (open === steps) return `${open} steps are not done`
  return `${open} of ${steps} steps ${open === 1 ? 'is' : 'are'} not done`
}

/** What stands beside the button, because it is what they allow: this alone, once. */
export const exactly = (open: number): string => (open === 1 ? 'Exactly this, once.' : 'Exactly these, each once.')

/**
 * What a press does, for whoever rests on the button: it writes in their name. On the newest card they can write it
 * themselves too, for all that it asks. On an older one these words would be for the newest, so only the button is told.
 */
export const yesWrites = (words: string, { asks, isOlder }: Pick<StepsShown, 'asks' | 'isOlder'>): string =>
  `Writes “${words}” here for you, as a reply to this.${isOlder ? '' : ` Or write “${sayYes(asks.length)}” yourself.`}`

/** The first line of a command, for a line that says what was done. “…” says that there is more of it. */
export function firstLine(detail: string | null): string {
  const [first = '', ...more] = (detail ?? '').trim().split('\n')
  return more.length === 0 ? first : `${first} …`
}
