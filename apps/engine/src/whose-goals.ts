import { isTheirPhone } from './devices.ts'
import type { KnownGoal, KnownStep, Store } from './store.ts'
import type { Mark } from './todo-marks.ts'
import type { WrittenGoal } from './vecdo-bot-board.ts'

// Whose the goals and steps on the todo list of Vecdo Bot are (bot-goals.ts). In a turn in which the user wrote nothing it
// begins only what goes on with something of theirs, like an open step below a goal that came onto that list in a turn in
// which they wrote. What is there because of words from a phone is theirs only while that phone is, because whoever finds
// a lost one can write on it too (phones.ts). So each goal and each step has the phones with it because of which it is
// there.
//
// The bot writes the whole list anew each time, so a step is known again only by its words, its task or its place. How it
// could lose its phones that way, and what stands against it:
// - It is put below another goal. It keeps its phones there, and has those of the goal that it left too.
// - It has other words there, and nothing says which one it was. What has new words may be each open step that is gone with
//   that writing, so it has the phones of all of them. Only when they wrote on a phone, which what is new then has in any
//   case, does one that stands in the place of another count as that one, with what is gone from elsewhere.
// - It is left out at first, and comes back in other words when the list is written once more in the same turn. So what
//   stood there when that turn began counts as well.
// - It stays, and the bot adds parts of it below the same goal. Where they wrote nothing in that turn, what is new below a
//   goal has the phones of each step that is open there. Where they wrote in an app, it is there because of that.
// - Another goal, which is theirs, has the same title. Each goal with that title that has the step has to be theirs.
// A step that was done passes its phones on only to what has its words or its task, or in the end each would have them all.
// Where one has more than it needs, the bot only has to go on with other words of the user, or to ask them.
//
// What it cannot tell: that the bot has something from its own notes, or wrote the same once more below another goal while
// the one of the phone stays where it is. What was begun because of a phone is a task like any other: the user stops it.

/** Who wrote the list: the user themselves, or the bot. */
export type By =
  | { user: true }
  | {
      /** The user wrote in that turn. */
      asked: boolean
      /** The phones on which they wrote what the bot had before it then. */
      phones?: readonly string[]
      /** The goals as they were when that turn began. */
      before?: readonly KnownGoal[]
    }

interface Written {
  text: string
  ticked: boolean
  chatId: string | null
  mark: Mark | null
}

/** A goal as it is written now. */
export interface Rewritten {
  title: string
  steps: readonly Written[]
  /** The one that it was. */
  goal: KnownGoal | undefined
  /** Which step of that one each of its own was, by its place now. */
  were: ReadonlyMap<number, KnownStep>
  /** The steps of that one that are none of its own any more. */
  out: readonly KnownStep[]
}

/** The same, with the phones because of which it and each of its steps are there. */
export interface WithPhones extends Rewritten {
  phones: string[]
  steps: readonly (Written & { phones: string[] })[]
}

/** The same text whatever its spaces and capitals are. */
export const same = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase()
/** As much of a title as is kept of it. */
export const keptOf = (title: string): string => title.slice(0, 800)

/** Each of them once, in the order in which they came. */
const together = (all: readonly (readonly string[] | undefined)[]): string[] => [
  ...new Set(all.flatMap((phones) => phones ?? [])),
]

/** `list`: the goals as they were known until now, also those that were taken off it. */
export function withPhones(list: readonly KnownGoal[], now: readonly Rewritten[], by: By): WithPhones[] {
  const isTyped = 'user' in by
  const { asked, phones: turn = [], before = [] }: Exclude<By, { user: true }> = isTyped ? { asked: true } : by
  const isOnPhone = asked && turn.length > 0
  const goals = [...list, ...before]
  const known = goals.flatMap((goal) =>
    goal.steps.map((step) => ({ step, isListed: !goal.gone, phones: together([goal.phones, step.phones]) })),
  )
  const phonesOf = (some: typeof known) => together(some.map(({ phones }) => phones))
  const byWords = Map.groupBy(known, ({ step }) => same(step.text))
  const byTask = Map.groupBy(known, ({ step }) => step.chatId)

  // What was on the list until now, still to be done, and is nowhere on it any more.
  const listed = known.filter(({ isListed }) => isListed)
  const words = { before: new Set(listed.map(({ step }) => same(step.text))), now: wordsOf(now) }
  const isGone = ({ text, ticked }: KnownStep) => !ticked && !words.now.has(same(text))
  const gone = listed.filter(({ step }) => isGone(step))
  const stays = new Set(now.map(({ goal }) => goal?.id))
  const isOver = ({ steps }: KnownGoal) => steps.length > 0 && steps.every(({ ticked }) => ticked)
  const goalsGone = goals.filter((goal) => !goal.gone && !stays.has(goal.id) && !isOver(goal))
  const ofGoalsGone = together(goalsGone.map(({ phones }) => phones))

  /** The step in whose place one with new words stands now, when that is gone. */
  const placeOf = ({ steps, were }: Rewritten, index: number): KnownStep | undefined => {
    const was = were.get(index)
    return was && isGone(was) && !words.before.has(same(steps[index]?.text ?? '')) ? was : undefined
  }
  const placed = new Set(now.flatMap((goal) => goal.steps.map((_, index) => placeOf(goal, index))))
  const ofGone = together([ofGoalsGone, phonesOf(gone)])
  const ofOthers = together([ofGoalsGone, phonesOf(gone.filter(({ step }) => !placed.has(step)))])
  /** Of all that is open below a goal, with which the bot may go on there by itself. */
  const ofOpen = ({ goal }: Rewritten) =>
    asked ? [] : together((goal?.steps ?? []).map((step) => (step.ticked ? [] : step.phones)))

  const ofStep = (goal: Rewritten, { text, ticked, chatId }: Written, index: number): string[] => {
    const was = goal.were.get(index)
    if (was && same(was.text) === same(text)) return together([was.phones, was.ticked && !ticked ? turn : []])
    const isNew = !words.before.has(same(text))
    // What they type themselves is theirs alone.
    if (isNew && isTyped) return []
    const its = [...(byWords.get(same(text)) ?? []), ...((chatId && byTask.get(chatId)) || [])]
    const place = placeOf(goal, index)
    const others = isNew ? [place?.phones, place && isOnPhone ? ofOthers : ofGone, ofOpen(goal)] : []
    return together([...others, phonesOf(its), turn])
  }
  const ofGoal = ({ goal }: Rewritten): string[] => {
    if (goal) return together([goal.phones, goal.gone ? turn : []])
    return isTyped ? [] : together([ofGone, turn])
  }
  return now.map((goal) => ({
    ...goal,
    phones: ofGoal(goal),
    steps: goal.steps.map((step, index) => ({ ...step, phones: ofStep(goal, step, index) })),
  }))
}

const wordsOf = (goals: readonly Rewritten[]) =>
  new Set(goals.flatMap(({ steps }) => steps.map(({ text }) => same(text))))

/**
 * Whether the user wants a step of the list, as far as Vecdo can tell. One below a goal that the bot wrote while they said
 * nothing is an idea of its own, and one that is not known is nobody's. `goals`: as they were with that list.
 */
export function isTheirs(
  store: Pick<Store, 'listDevices' | 'isGranted'>,
  goals: readonly KnownGoal[],
  title: string,
  { text, plain }: Pick<WrittenGoal['steps'][number], 'text' | 'plain'>,
): boolean {
  const words = new Set([same(text), same(plain)])
  const found = goals
    .filter((goal) => !goal.gone && same(goal.title) === same(keptOf(title)))
    .flatMap((goal) => goal.steps.filter((step) => words.has(same(step.text))).map((step) => ({ goal, step })))
  const isIts = ({ goal, step }: (typeof found)[number]) =>
    goal.theirs !== false && together([goal.phones, step.phones]).every((id) => isTheirPhone(store, id))
  return found.length > 0 && found.every(isIts)
}
