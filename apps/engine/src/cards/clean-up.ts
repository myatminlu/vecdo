import {
  type CardWords,
  CLEAN_UP_AT_ONCE,
  type CleanUpCard,
  CleanUpChoice,
  type CleanUpResult,
  type CleanUpTask,
  isDoubted,
  tasksText,
} from '@vecdo/protocol'
import { z } from 'zod'
import { CLEAN_UP, type CleanUpItem, type CleanUpStays, wentElsewhere } from '../clean-up.ts'
import { withoutSecrets } from '../masking.ts'
import type { Store } from '../store.ts'
import { bytesInWords } from '../trash.ts'
import { inLine, shortId } from '../vecdo-bot-lines.ts'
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
  name: CLEAN_UP,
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
  stops: true,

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

  // What the card has ticked at first. One that something speaks against goes only when the user looked at it.
  asks({ card: { tasks } }) {
    const ids = tasks.filter((task) => !isDoubted(task)).map(({ workspaceId }) => workspaceId)
    return { does: 'workspace.archive', params: { ids }, choice: { workspaceIds: ids } }
  },

  async apply(
    { items, card }: Change,
    { parts: { cleanUp }, choice, wrote, signal, stopped }: CardDoing<CleanUpChoice, CleanUpResult>,
  ) {
    // On the card they tick at least one. Done at once, none goes that something speaks against.
    if (choice?.workspaceIds.length === 0)
      throw new CardRefused(
        'Something speaks against each of them, like a question that it left to the owner or work that is not over, so none was archived.',
      )
    const result = await cleanUp.clean(items, choice?.workspaceIds ?? [], {
      ...{ told: wrote, ended: () => signal.aborted, stopped: () => stopped.aborted },
    })
    if (goneOf(result) === 0 && !stopped.aborted) {
      wrote(result)
      throw new CardRefused('Nothing was removed. Why is below, for each task.')
    }
    return { said: saidOf(result, card), result }
  },

  async settle({ card }, { parts: { cleanUp, workspaces }, choice, result }) {
    // A task whose folder had only just moved can come back as the engine starts.
    await workspaces.cameBack()
    const waits = { state: 'waits' as const, why: null }
    const chosen = (choice?.workspaceIds ?? []).map((workspaceId) => ({ workspaceId, ...waits }))
    const settled = cleanUp.settled(result ?? { tasks: chosen, free: null })
    const gone = goneOf(settled) > 0
    return {
      state: gone ? 'done' : 'failed',
      said: `Vecdo was cut off in the middle of it. ${gone ? saidOf(settled, card) : 'Nothing was removed.'}`,
      result: settled,
    }
  },
})

/** The task that the bot means by the id of a chat of it. */
function taskOf(store: Pick<Store, 'tasksWithChat'>, id: string): string {
  const [workspaceId, ...more] = store.tasksWithChat(id)
  if (workspaceId === undefined) throw new CardRefused(`There is no task ${id}. The board and list_tasks show them.`)
  if (more.length > 0) throw new CardRefused(`Several tasks begin with ${id}. Name it with more of its id.`)
  return workspaceId
}

/**
 * Why there is no card, for the bot, so without the names of files and programs. Nor of the tasks, which an agent can
 * choose too: the bot knows them by the ids of the board, where it reads their names as words of others.
 */
function nothingGoes(stays: CleanUpStays[], unfinished: number): string {
  const each = stays.slice(0, 2 * NAMED).map(({ chatId, brief }) => `${chatId ? shortId(chatId) : 'One'}: ${brief}.`)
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
    rows: tasks.map((task) => ({ label: task.name, now: withoutSecrets(aboutText(task)) })),
    notes: [
      winText(tasks),
      'Vecdo looks at each once more right before it goes. One in which something happened since then stays.',
      ...(more > 0
        ? [
            `${tasksText(more)} more could go. A card has room for ${CLEAN_UP_AT_ONCE}, so ask for another one after it.`,
          ]
        : []),
      // What each says alone can look like a password together, like “Reset password: iOS”, and no card says one.
      ...(named.length > 0
        ? [withoutSecrets(`These stay: ${[...named, ...(others > 0 ? [`${others} more`] : [])].join(' · ')}.`)]
        : []),
    ],
    back: 'Restore, on the page of the project under Archived, brings a task back with its chat, its branch with all commits, and its files. What git ignores does not come back: what was installed or built in its folder, like packages, builds, caches and test reports, which are made again when they are needed, and copies of files that the project has too, like .env.',
    button: `Clean up ${tasksText(tasks.length)}`,
    view: card,
  }
}

/** What a client without a list of its own shows of a task. What speaks against it comes first, as a line is cut. */
const aboutText = ({ project, because, takes, frees, unread, asks, doubt }: CleanUpTask): string =>
  [
    ...(asks > 0 ? [`its last answer left you ${asks === 1 ? '1 point' : `${asks} points`}`] : []),
    ...(doubt === null ? [] : [doubt]),
    ...(unread ? ['not read yet'] : []),
    project,
    because,
    takes === null ? 'its size is not known' : `takes ${bytesInWords(takes)}`,
    ...(frees === null ? [] : [`frees at least ${bytesInWords(frees)}`]),
  ].join(' · ')

/** What is won with all of them, also those without a tick, and why their folders take more. Never more than is known. */
function winText(tasks: CleanUpTask[]): string {
  const sum = (sizes: (number | null)[]) => {
    const known = sizes.flatMap((size) => size ?? [])
    return known.length === 0 ? null : { all: known.length === sizes.length, bytes: known.reduce((a, b) => a + b, 0) }
  }
  const takes = sum(tasks.map((task) => task.takes))
  const frees = sum(tasks.map((task) => task.frees))
  const one = tasks.length === 1
  const all = tasks.some(isDoubted)
    ? 'All of them, also those that are not ticked by themselves, free'
    : 'All of them together free'
  const free = frees
    ? `${one ? 'It frees' : all} at least ${bytesInWords(frees.bytes)}.`
    : 'How much gets free is not known.'
  if (!takes) return free
  const size = `${takes.all ? '' : 'at least '}${bytesInWords(takes.bytes)}`
  return `${free} ${one ? 'Its folder takes' : 'Their folders take'} ${size}: what ${one ? 'it shares' : 'they share'} with others, like installed packages, stays with those.`
}

const goneOf = ({ tasks }: CleanUpResult): number => tasks.filter(({ state }) => state === 'gone').length

/** How it went, in a line, with the first of those that stay and the way back. */
function saidOf(result: CleanUpResult, { tasks }: CleanUpCard): string {
  const elsewhere = result.tasks.filter(wentElsewhere).length
  const [gone, of] = [goneOf(result) - elsewhere, result.tasks.length]
  const stay = result.tasks.filter(({ state }) => state !== 'gone')
  const named = stay.slice(0, 2).map(({ workspaceId, why }) => {
    const name = tasks.find((task) => task.workspaceId === workspaceId)?.name ?? 'A task'
    return `“${inLine(name, NAME_LETTERS)}” stays: ${inLine(why ?? '', WHY_LETTERS)}.`
  })
  const more = stay.length - named.length
  return [
    gone > 0
      ? `Cleaned up ${gone === of ? tasksText(gone) : `${gone} of ${tasksText(of)}`}.`
      : elsewhere === 0
        ? 'You stopped it before anything was removed.'
        : `Nothing was ${stay.length > 0 ? '' : 'left to be '}removed.`,
    ...(elsewhere > 0 ? [`${tasksText(elsewhere)} went another way since the card was made.`] : []),
    ...named,
    ...(more > 0 ? [`${more} more ${more === 1 ? 'stays' : 'stay'}, and why is below.`] : []),
    ...(result.free && gone > 0 ? [freeText(result.free)] : []),
    ...(gone > 0
      ? [`Restore, under Archived on the page of the project, brings ${gone === 1 ? 'it' : 'them'} back.`]
      : []),
  ].join(' ')
}

/** What the disk has free now, as the system says it. Other programs use it too, so it may even be less than before. */
function freeText({ before, now }: { before: number; now: number }): string {
  const free = `The disk has ${bytesInWords(now)} free now`
  return now > before
    ? `${free}, ${bytesInWords(now - before)} more than before.`
    : `${free}, which is no more than before: other programs use it too.`
}
