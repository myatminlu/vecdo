import type { Chat } from '@vecdo/protocol'
import type { ReactNode } from 'react'
import type { MenuRow } from '../parts/Menu.tsx'
import { accountColour } from '../parts/parts.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import type { Task } from '../shell/plan.ts'
import type { SidebarData } from '../state/same.ts'
import type { BoardCard } from './plan.ts'

/** What a press on a card of the Board does, wherever the card stands. */
export interface CardActions {
  /** What can be done with a task, like in the sidebar. */
  taskActions: (task: Task) => MenuRow[]
  onOpen: (workspaceId: string) => void
  /**
   * Opens a step that was set aside where it is let or dropped, by its decision. In the chat of its task it can stand far
   * above, because that goes on.
   */
  onOpenStep: (decisionId: string) => void
  /** Takes off what an answer of a chat asked at a time, on every device. */
  onPutAway: (chatId: string, at: number) => void
}

/** What a card shows of its task besides what the engine says of how it stands, and what a press on it does. */
export interface CardFacts {
  /** The name of its project. */
  project: string
  /** The colour of the agent that worked on it last, for Pixel V while it works and for its check. */
  colourOf: (chat: Chat) => string
  /** Vecdo Bot leads it. */
  led: boolean
  menuOpen: boolean
  onOpen: () => void
  /** Opens the menu of its task under `anchor`. */
  onMenu: (anchor: HTMLElement) => void
  /** Takes what its last answer asks off the Board. Without it nothing of it can be taken off, like a question that waits. */
  onPutAway: (() => void) | undefined
}

/**
 * The cards of the Board as its page and the list beside the chat of Vecdo Bot have them, so that one shows and does the
 * same in both. Gives what a card is drawn with, and the menu to draw.
 */
export function useCards(
  data: Pick<SidebarData, 'projects' | 'accounts' | 'bot'>,
  { taskActions, onOpen, onOpenStep, onPutAway }: CardActions,
): { factsOf: (card: BoardCard) => CardFacts; menu: ReactNode } {
  const menu = useRowMenu(264)
  const led = new Set(data.bot?.led)
  const projectOf = new Map(data.projects.map(({ id, name }) => [id, name]))
  const colourOf = (chat: Chat) => {
    const account = data.accounts.find(({ id }) => id === chat.lastTurn?.accountId)
    return account ? accountColour(account) : 'var(--status-running)'
  }
  const factsOf = ({ id, task, aside, asked }: BoardCard): CardFacts => ({
    project: projectOf.get(task.workspace.projectId) ?? 'A project that is gone',
    colourOf,
    led: led.has(task.workspace.id),
    menuOpen: menu.openKey === id,
    onOpen: () => (aside === 'step' ? onOpenStep(id) : onOpen(task.workspace.id)),
    onMenu: (anchor) => menu.open(id, taskActions(task), anchor),
    onPutAway: asked && (() => onPutAway(asked.chatId, asked.at)),
  })
  return { factsOf, menu: menu.menu }
}
