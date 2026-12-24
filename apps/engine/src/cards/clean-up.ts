import {
  type CardWords,
  CLEAN_UP_AT_ONCE,
  type CleanUpCard,
  CleanUpChoice,
  type CleanUpResult,
  type CleanUpTask,
  tasksText,
} from '@vecdo/protocol'
import { z } from 'zod'
import type { CleanUpItem, CleanUpStays } from '../clean-up.ts'
import type { Store } from '../store.ts'
import { bytesInWords } from '../trash.ts'
import { inLine } from '../vecdo-bot-lines.ts'
import { projectNamed } from '../vecdo-bot-named.ts'
import { type CardDoing, CardRefused, cardKind } from './kind.ts'

// The card that cleans up finished tasks, as the owner chose on 2026-12-23 (D1). The bot names tasks by their ids, or
// none, and never a folder: which of them may go, what they are and what stays the engine finds itself (clean-up.ts).
// The user takes out what they want to keep, and each that they leave ticked is looked at again before it goes.

/** What the card stands for: the tasks with what each was like, and all that the card says of them. */
interface Change {
  items: CleanUpItem[]
  card: CleanUpCard
  /** Those that look finished, or were named, and stay. */
  stays: { name: string; why: string }[]
}

/** So many of those that stay are named, in so many letters, so that the card stays about what goes. */
const NAMED = 5
const NAME_LETTERS = 60
const WHY_LETTERS = 110

/** The id of a task as the board and list_tasks show it, or more of it. Never a name, and never a path. */
const TaskId = z.string().regex(/^[0-9a-f]{8}[0-9a-f-]{0,28}$/)

export const cleanUp = cardKind({
  name: 'clean-up',
  about:
    'the owner wants finished tasks cleaned up, or room on the disk that finished tasks take. Vecdo itself finds which tasks are finished, how much gets free and what has to stay, so leave both values out for all of them',
  values: z.object({
    tasks: z
      .array(TaskId)
      .min(1)
      .max(100)
      .optional()
      .describe('Only when the owner means certain tasks: the id of each as on the board, like a1b2c3d4'),
    project: z
      .string()
      .max(200)
      .optional()
      .describe('Only when the owner means one project, for all of its finished tasks: its name or id'),
  }),
  choice: CleanUpChoice,

  async resolve({ tasks, project }, { parts: { cleanUp, store } }): Promise<Change> {
    if (tasks && project) throw new CardRefused('Name tasks or a project, not both.')
    const named = tasks ? tasks.map((id) => taskOf(store, id)) : null
    const of = project === undefined ? undefined : projectNamed(store, project).id
    const { items, card, stays, unfinished } = await cleanUp.find(named, of)
    if (!card) throw new CardRefused(nothingGoes(stays, unfinished))
    return { items, card, stays: stays.map(({ name, why }) => ({ name, why })) }
  },

  check({ items }, { choice }) {
    const known = new Set(items.map(({ workspaceId }) => workspaceId))
    if (choice && !choice.workspaceIds.every((id) => known.has(id)))
      throw new CardRefused('A task was chosen that is not on this card.')
  },

  // Only from what was found when the card was prepared. What changed since then keeps the task that it is about, and not
  // the others: `apply` looks at each once more.
  describe: ({ card, stays }) => wordsOf(card, stays),

  async apply(
    { items }: Change,
    { parts: { cleanUp }, choice, wrote, signal }: CardDoing<CleanUpChoice, CleanUpResult>,
  ) {
    const chosen = choice?.workspaceIds ?? []
    const result = await cleanUp.clean(items, chosen, { told: wrote, ended: () => signal.aborted })
    wrote(result)
    if (goneOf(result) === 0) throw new CardRefused('Nothing was removed. Why is below, for each task.')
    return { said: saidOf(result), result }
  },

  settle(_, { parts: { cleanUp }, choice, result }) {
    const waits = { state: 'waits' as const, why: null }
    const chosen = (choice?.workspaceIds ?? []).map((workspaceId) => ({ workspaceId, ...waits }))
    const settled = cleanUp.settled(result ?? { tasks: chosen, free: null })
    const gone = goneOf(settled) > 0
    return {
      state: gone ? 'done' : 'failed',
      said: `Vecdo ended in the middle of it. ${gone ? saidOf(settled) : 'Nothing was removed.'}`,
      result: settled,
    }
  },
})

/** The task that the bot means by the id of a chat of it. */
function taskOf(store: Pick<Store, 'listChats'>, id: string): string {
  const [workspaceId, ...more] = new Set(
    store.listChats().flatMap((chat) => (chat.id.startsWith(id) ? [chat.workspaceId] : [])),
  )
  if (workspaceId === undefined) throw new CardRefused(`There is no task ${id}. The board and list_tasks show them.`)
  if (more.length > 0) throw new CardRefused(`Several tasks begin with ${id}. Name it with more of its id.`)
  return workspaceId
}

/** Why there is no card, for the bot, so without the names of files and programs. */
function nothingGoes(stays: CleanUpStays[], unfinished: number): string {
  const each = stays.slice(0, 2 * NAMED).map(({ name, brief }) => `“${inLine(name, NAME_LETTERS)}”: ${brief}.`)
  const more = stays.length - each.length
  return [
    stays.length > 0 ? 'None of these can be cleaned up now.' : 'No task is finished, so there is nothing to clean up.',
    ...each,
    ...(more > 0 ? [`And ${more} more.`] : []),
    ...(unfinished > 0 ? [`${tasksText(unfinished)} ${unfinished === 1 ? 'is' : 'are'} not finished.`] : []),
  ].join(' ')
}

function wordsOf(card: CleanUpCard, stays: Change['stays']): CardWords {
  const { tasks, more } = card
  const named = stays
    .slice(0, NAMED)
    .map(({ name, why }) => `“${inLine(name, NAME_LETTERS)}”: ${inLine(why, WHY_LETTERS)}`)
  const others = stays.length - named.length
  return {
    title: tasks.length === 1 ? 'Clean up 1 finished task?' : `Clean up ${tasks.length} finished tasks?`,
    rows: tasks.map((task) => ({ label: task.name, now: aboutText(task) })),
    notes: [
      winText(tasks),
      'Vecdo looks at each once more right before it goes. One in which something happened since then stays.',
      ...(more > 0
        ? [
            `${tasksText(more)} more could go. A card has room for ${CLEAN_UP_AT_ONCE}, so ask for another one after it.`,
          ]
        : []),
      ...(named.length > 0
        ? [`These stay: ${[...named, ...(others > 0 ? [`${others} more`] : [])].join(' · ')}.`]
        : []),
    ],
    back: 'Restore, on the page of the project under Archived, brings a task back with its chat, its branch with all commits, and its files. What was installed or built in its folder does not come back: packages, builds, caches and test reports are made again when they are needed.',
    button: `Clean up ${tasksText(tasks.length)}`,
    view: card,
  }
}

/** What a client without a list of its own shows of a task. */
const aboutText = ({ project, because, takes, frees }: CleanUpTask): string =>
  [
    project,
    because,
    takes === null ? 'its size is not known' : `takes ${bytesInWords(takes)}`,
    ...(frees === null ? [] : [`frees at least ${bytesInWords(frees)}`]),
  ].join(' · ')

/** What is won with all of them, and why that is less than their folders take. Never more than is known. */
function winText(tasks: CleanUpTask[]): string {
  const sum = (sizes: (number | null)[]) => {
    const known = sizes.flatMap((size) => size ?? [])
    return known.length === 0 ? null : { all: known.length === sizes.length, bytes: known.reduce((a, b) => a + b, 0) }
  }
  const takes = sum(tasks.map((task) => task.takes))
  const frees = sum(tasks.map((task) => task.frees))
  const one = tasks.length === 1
  const free = frees
    ? `${one ? 'It frees' : 'All of them together free'} at least ${bytesInWords(frees.bytes)}.`
    : 'How much gets free is not known.'
  if (!takes) return free
  const size = `${takes.all ? '' : 'at least '}${bytesInWords(takes.bytes)}`
  return `${free} ${one ? 'Its folder takes' : 'Their folders take'} ${size}: what ${one ? 'it shares' : 'they share'} with others, like installed packages, stays with those.`
}

const goneOf = ({ tasks }: CleanUpResult): number => tasks.filter(({ state }) => state === 'gone').length

/** How it went, in a line, with the way back. */
function saidOf(result: CleanUpResult): string {
  const [gone, of] = [goneOf(result), result.tasks.length]
  const stay = of - gone
  return [
    `Cleaned up ${stay === 0 ? tasksText(gone) : `${gone} of ${tasksText(of)}`}.`,
    ...(stay > 0 ? [`${stay} ${stay === 1 ? 'stays' : 'stay'}, and why is below.`] : []),
    ...(result.free ? [freeText(result.free)] : []),
    `Restore, under Archived on the page of the project, brings ${gone === 1 ? 'it' : 'them'} back.`,
  ].join(' ')
}

/** What the disk has free now, as the system says it. Other programs use it too, so it may even be less than before. */
function freeText({ before, now }: { before: number; now: number }): string {
  const free = `The disk has ${bytesInWords(now)} free now`
  return now > before
    ? `${free}, ${bytesInWords(now - before)} more than before.`
    : `${free}, which is no more than before: other programs use it too.`
}
