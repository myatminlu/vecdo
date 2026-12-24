import { type BotAside, type Decision, insteadLine } from '@vecdo/protocol'
import { createContext } from 'react'
import { CONSEQUENCES } from '../task/decisions.ts'

// What was set aside for the user while they handed over everything and are not asked, in words: for their list in the
// chat of Vecdo Bot and for the chats of its tasks. What comes on it and what "Do it" allows is the engine's
// (let-do.ts there). No React here but the context, so that tests can check it.

type AsideState = NonNullable<Decision['aside']>['state']

/** What is on the list, and how the user decides it. `null`: not where they can. */
export const SetAside = createContext<{
  /** The newest first. `null` while the engine did not say it, like an older one. */
  list: readonly BotAside[] | null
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

/** What it is, in a few words: the engine's title of the question that it would have been. */
export const asideTitle = (title: string): string => title.replace(/\?$/, '')

/** How often its task wanted it, and why nobody did it: under its title, after whose it is. */
export const asideWhy = ({ why, times }: Pick<BotAside, 'why' | 'times'>): string =>
  [times > 1 ? `wanted ${times} times` : '', why].filter(Boolean).join(' · ')

/**
 * What the user reads before they press "Do it", as on the card of every permission: where it runs when that is not the
 * folder of its task, what else its line does, what comes of it, whether Vecdo keeps first what goes, and what its agent
 * says of it, which nobody checked.
 */
export function asideFacts({ category, about, also = [], consequence, backup, folder, asks }: BotAside): string[] {
  const comes = consequence ?? (backup?.kept ? null : CONSEQUENCES[category])
  return [
    folder ? `It runs in ${folder}.` : '',
    also.length > 0 ? `Also in this command: ${also.map(({ title }) => title).join(' · ')}` : '',
    comes ?? '',
    backup ? `${backup.kept ? 'Vecdo keeps it first.' : 'No backup.'} ${backup.text}`.trim() : '',
    about ? `Its agent says: ${about}` : '',
    asks ? 'Nothing is done by this alone: you are asked when its task comes to it.' : '',
  ].filter(Boolean)
}

/** What the list says of one after it was decided, while its task goes on with it. `null`: it still waits for the user. */
export function decidedWords(state: AsideState | null, asks: boolean): string | null {
  if (state === 'allowed') return asks ? 'You are asked when its task comes to it.' : 'You let its task do it next.'
  if (state === 'used') return asks ? 'Its task came to it.' : 'Done, as you let it.'
  if (state === 'dropped') return 'Dropped. Its task does not do it.'
  if (state === 'same') return 'It is on your list again.'
  return null
}

/**
 * The quiet line of a chat where nobody answered: what became of the question, and how it stands now when it was set
 * aside. `null`: the user or Vecdo Bot answered it.
 */
export function insteadWords(
  answered: { instead?: string | undefined; answer: string },
  state: AsideState | null,
): string | null {
  if (answered.instead !== 'aside') return insteadLine(answered)
  if (state === 'allowed') return 'It was set aside for you, and you let the task do it once.'
  if (state === 'used') return 'It was set aside for you, and is done since.'
  if (state === 'dropped') return 'It was set aside for you, and you dropped it.'
  if (state === 'same') return 'It is on your list already. The task goes on with the rest.'
  return insteadLine(answered)
}

/** What was set aside, as its own decision tells it, for a task whose chat shows it: like the list has it. */
export function asideOf(decision: Decision): BotAside | null {
  const { id: decisionId, chatId, category, title, detail, about, also, consequence, backup, aside } = decision
  if (!aside) return null
  return {
    ...{
      decisionId,
      workspaceId: '',
      chatId,
      name: '',
      project: '',
      category,
      title,
      detail,
      about,
      also,
      consequence,
    },
    backup: backup ? { kept: backup.kept, text: backup.text } : null,
    ...{ why: aside.why ?? decision.bot?.left ?? null, times: aside.times, at: aside.at },
    ...(aside.folder ? { folder: aside.folder } : {}),
  }
}
