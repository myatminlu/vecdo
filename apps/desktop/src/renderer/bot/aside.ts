import { type BotAside, type Decision, insteadLine } from '@vecdo/protocol'
import { createContext } from 'react'
import { CONSEQUENCES } from '../task/decisions.ts'

// What was set aside for the user while they handed over everything and are not asked, in words: for their list in the
// chat of Vecdo Bot and for the chats of its tasks. What comes on it and what "Do it" allows is the engine's
// (let-do.ts there). No React here but the context, so that tests can check it.

/** What is on the list, and how the user decides it. `null`: not where they can. */
export const SetAside = createContext<{
  /** The newest first. `null` while the engine did not say it, like an older one. */
  list: readonly BotAside[] | null
  /** How something that was set aside stands now, once the window has it. */
  stateOf: (decisionId: string) => NonNullable<Decision['aside']>['state'] | null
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
export const asideTitle = ({ title }: Pick<BotAside, 'title'>): string => title.replace(/\?$/, '')

/** Whose it is, how often its task wanted it, and why nobody did it: under its title. `named`: in a list of many tasks. */
export function asideFrom({ name, project, why, times }: BotAside, named: boolean): string {
  return [named ? `${name} · ${project}` : '', times > 1 ? `wanted ${times} times` : '', why]
    .filter(Boolean)
    .join(' · ')
}

/**
 * What the user reads before they press "Do it", as on the card of every permission: what else its line does, what comes
 * of it, whether Vecdo keeps first what goes, and what its agent says of it, which nobody checked.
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

/** What the list says of one after it was decided there, while its task goes on with it. */
export function decidedWords(state: NonNullable<Decision['aside']>['state'] | null, asks: boolean): string | null {
  if (state === 'allowed') return asks ? 'You are asked when its task comes to it.' : 'You let its task do it next.'
  if (state === 'used') return asks ? 'Its task came to it.' : 'Done, as you let it.'
  if (state === 'dropped') return 'Dropped. Its task does not do it.'
  return null
}

/**
 * The quiet line of a chat where nobody answered: what became of the question, and how it stands now when it was set
 * aside. `null`: the user or Vecdo Bot answered it.
 */
export function insteadWords(
  answered: { instead?: string | undefined; answer: string },
  state: NonNullable<Decision['aside']>['state'] | null,
): string | null {
  if (answered.instead !== 'aside') return insteadLine(answered)
  if (state === 'allowed') return 'It was set aside for you, and you let the task do it once.'
  if (state === 'used') return 'It was set aside for you, and is done since.'
  if (state === 'dropped') return 'It was set aside for you, and you dropped it.'
  if (state === 'same') return 'It is on your list already. The task goes on with the rest.'
  return insteadLine(answered)
}
