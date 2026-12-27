import { type BotAside, type BotLeft, type Decision, insteadLine } from '@vecdo/protocol'
import { createContext } from 'react'
import { asksThen, isWell, type OfAside } from '../decisions/plan.ts'
import { CONSEQUENCES } from '../task/decisions.ts'

// What was set aside for the user while they handed over everything and are not asked, in words: for their list in the
// chat of Vecdo Bot and for the chats of its tasks. What comes on it and what "Do it" allows is the engine's
// (let-do.ts there). No React here but the context, so that tests can check it.

type AsideNow = NonNullable<Decision['aside']>
type AsideState = AsideNow['state']
/** What the engine did not see end, or cannot tell, is never told as done. */
const NOT_SEEN = 'Vecdo has not seen how it ended.'

/** What is on the list, and how the user decides it. `null`: not where they can. */
export const SetAside = createContext<{
  /** The newest first. `null` while the engine did not say it, like an older one. */
  list: readonly BotAside[] | null
  /**
   * What tasks ask at the end of an answer and Vecdo Bot left to them, the newest first: no step that anyone could let
   * them do, so they answer it in the chat of the task, or take it off the list.
   */
  left?: readonly BotLeft[]
  dropLeft?: (left: Pick<BotLeft, 'chatId' | 'at'>) => Promise<unknown>
  /** All of one, with its whole command and how it stands now, once the window has it. */
  decisionOf: (decisionId: string) => Decision | null
  /** The folder of a task, without which its commands show. */
  folderOf: (workspaceId: string) => string | null
  /** Its task does exactly this, once, or asks about it then. */
  letDo: (decisionId: string) => Promise<unknown>
  /** They do not want it: the same step of that task is not done, and not listed again. */
  drop: (decisionId: string) => Promise<unknown>
  openTask: (workspaceId: string) => void
} | null>(null)

/** How many of them show at first, so that a long list does not push the chat away. */
export const FIRST_ASIDE = 5

/** One of the list, with how it stands now. */
export interface AsideItem {
  aside: BotAside
  state: AsideState
}

/** Which of them matter first, by what comes of them: what others use, then data, and scripts last. */
const WEIGHT: Record<Decision['category'], number> = {
  ...{ push: 0, deploy: 0, publish: 0, data: 1, history: 1, secret: 2, signIn: 2, spend: 2, tool: 3, guard: 4 },
  question: 5,
}
const UNREAD = 'Run a script that Vecdo cannot read first'
const weightOf = ({ category, title }: Pick<BotAside, 'category' | 'title'>): number =>
  asideTitle(title) === UNREAD ? 5 : (WEIGHT[category] ?? 5)

/** Those that matter most first, and of the same the newest. */
export const byWeight = (list: readonly BotAside[]): BotAside[] =>
  list.toSorted((a, b) => weightOf(a) - weightOf(b) || b.at - a.at)

/**
 * One of them in a line, so that no two look the same, as the owner asked on 2026-12-26: what it is, and what tells it
 * from the others: a short command as it stands, else what its agent says that it is for, in quotes, as nobody checked it.
 */
export function asideName({ title, detail, about }: Pick<BotAside, 'title' | 'detail' | 'about'>): {
  name: string
  which: string
} {
  const name = asideTitle(title) === UNREAD ? 'Run a script' : asideTitle(title)
  const lines = (detail ?? '').trim().split('\n')
  const [first = ''] = lines
  if (lines.length === 1 && first.length > 0 && first.length <= SHORT) return { name, which: first }
  return { name, which: about ? `“${about}”` : first }
}
const SHORT = 90

/**
 * The list as the chat of the bot shows it. One that the user decided here stays in its place, so that nothing else
 * comes under the pointer and they see what became of it, until they leave the chat.
 */
export function asideItems(
  list: readonly BotAside[],
  decided: ReadonlyMap<string, BotAside>,
  decisionOf: (decisionId: string) => Decision | null,
): AsideItem[] {
  const listed = new Set(list.map(({ decisionId }) => decisionId))
  const gone = [...decided.values()].filter(({ decisionId }) => !listed.has(decisionId))
  return [...list, ...gone]
    .toSorted((a, b) => weightOf(a) - weightOf(b) || b.at - a.at)
    .flatMap((aside) => {
      const state = decisionOf(aside.decisionId)?.aside?.state ?? (listed.has(aside.decisionId) ? 'open' : null)
      return state ? [{ aside, state }] : []
    })
}

/** Those that show at first: a few that wait, and among them all that were decided here. */
export function firstAside(items: readonly AsideItem[]): AsideItem[] {
  let waiting = 0
  return items.filter(({ state }) => state !== 'open' || ++waiting <= FIRST_ASIDE)
}

/** What it is, in a few words: the engine's title of the question that it would have been. */
export const asideTitle = (title: string): string => title.replace(/\?$/, '')

/** How often its task wanted it, and why nobody did it: under its title, after whose it is. */
export const asideWhy = ({ why, times }: Pick<BotAside, 'why' | 'times'>): string =>
  [times > 1 ? `wanted ${times} times` : '', why].filter(Boolean).join(' · ')

/** Those of which the engine says why they are the user's by what comes of them, like that no backup takes it back. */
const SAYS_WHAT_COMES: ReadonlySet<Decision['category']> = new Set([
  ...(['push', 'deploy', 'publish', 'data', 'history', 'tool'] as const),
])

/**
 * What the user reads before they press "Do it", as on the card of every permission: where it runs when that is not the
 * folder of its task, what else its line does, what comes of it, whether Vecdo keeps first what goes, and what its agent
 * says of it, which nobody checked. `authority`: of its decision, so that nothing is said twice.
 */
export function asideFacts(
  { category, about, also = [], consequence, backup, folder, asks, why }: BotAside,
  authority: Decision['authority'] = null,
): string[] {
  const isSaid = why !== null && why === authority?.why && SAYS_WHAT_COMES.has(category)
  const comes = consequence ?? (backup?.kept || isSaid ? null : CONSEQUENCES[category])
  return [
    folder ? `It runs in ${folder}.` : '',
    also.length > 0 ? `Also in this command: ${also.map(({ title }) => title).join(' · ')}` : '',
    comes ?? '',
    backup ? `${backup.kept ? 'Vecdo keeps it first.' : 'No backup.'} ${backup.text}`.trim() : '',
    about ? `Its agent says: ${about}` : '',
    asks ? 'Nothing is done by this alone: you are asked when its task comes to it.' : '',
  ].filter(Boolean)
}

/**
 * What the list says of one after it was decided, while its task goes on with it. `why`: of one that is closed. `ended`:
 * how it went, as the engine saw it. `null`: it still waits for the user.
 */
export function decidedWords(
  state: AsideState | null,
  asks: boolean,
  { why, ended }: { why?: string | null | undefined; ended?: AsideNow['ended'] } = {},
): string | null {
  if (state === 'allowed') return asks ? 'You are asked when its task comes to it.' : 'You let its task do it next.'
  if (state === 'used') {
    if (ended === 'failed') return 'It failed. Its task tried it once, as you let it, and Vecdo does not try it again.'
    if (asks) return 'Its task came to it.'
    return isWell({ ended }) ? 'Done, as you let it.' : `Its task came to it, as you let it. ${NOT_SEEN}`
  }
  if (state === 'dropped') return 'Dropped. Its task does not do it.'
  if (state === 'same') return 'It is on your list again.'
  if (state === 'left') return 'Left out. Nobody is asked about it.'
  if (state === 'closed') return `Not done, and closed.${why ? ` ${why}` : ''}`
  return null
}

/**
 * The quiet line of a chat where nobody answered: what became of the question, and how it stands now when it was set
 * aside. `first`: the one of the same that was there before. `null`: the user or Vecdo Bot answered it.
 */
export function insteadWords(
  answered: { instead?: string | undefined; answer: string },
  decision: OfAside | null,
  first: Pick<Decision, 'aside'> | null = null,
): string | null {
  const state = decision?.aside?.state
  if (state === 'closed' && (answered.instead === 'aside' || answered.instead === 'left'))
    return `Not done, and closed.${decision?.aside?.why ? ` ${decision.aside.why}` : ''}`
  const failed = state === 'used' && decision?.aside?.ended === 'failed'
  if (failed && answered.instead === 'let') return 'It ran, as you let it do this from your list, and failed.'
  if (answered.instead !== 'aside' || !decision || !state || state === 'open') return insteadLine(answered)
  if (state === 'left') return insteadLine({ ...answered, instead: 'left' })
  if (state === 'dropped') return 'It was set aside for you, and you dropped it.'
  if (state === 'same') {
    if (first?.aside?.state === 'dropped') return 'You dropped this before. The task goes on without it.'
    // The list ended since, like when full permission was turned on.
    if (first?.aside?.state === 'left') return insteadLine({ ...answered, instead: 'left' })
    if (first?.aside?.state === 'closed') return 'Not done, and closed.'
    return 'It is on your list already. The task goes on with the rest.'
  }
  const asks = asksThen(decision)
  if (state === 'allowed')
    return asks
      ? 'It was set aside for you, and you are asked when the task comes to it.'
      : 'It was set aside for you, and you let the task do it once.'
  if (failed) return 'It was set aside for you. It ran since, and failed.'
  if (asks) return 'It was set aside for you, and you were asked about it since.'
  return decision.aside && isWell(decision.aside)
    ? 'It was set aside for you, and is done since.'
    : `It was set aside for you, and its task came to it since. ${NOT_SEEN}`
}

/** What was set aside, as its own decision tells it, for a task whose chat shows it: like the list has it. */
export function asideOf(decision: Decision): BotAside | null {
  const { id: decisionId, chatId, category, title, detail, about, also, consequence, backup, aside, tried } = decision
  if (!aside) return null
  return {
    ...{ decisionId, workspaceId: '', chatId, name: '', project: '', category, title, detail, about, also },
    consequence,
    backup: backup ? { kept: backup.kept, text: backup.text } : null,
    ...(tried ? { tried } : {}),
    ...{ why: aside.why ?? decision.bot?.left ?? null, times: aside.times, at: aside.at },
    ...(aside.folder ? { folder: aside.folder } : {}),
    ...(asksThen(decision) ? { asks: true } : {}),
  }
}
