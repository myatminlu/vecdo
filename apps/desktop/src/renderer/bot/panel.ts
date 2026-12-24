import type { AttachmentTab, Pages, PageTab } from '../panel/pages.ts'
import { shownAfter } from '../parts/closing.ts'
import type { ShownPage } from '../task/shown.ts'

// What is opened beside the chat of Vecdo Bot: tabs after its board, like those of the panel of a task, as the owner
// chose on 2026-12-23, without React, so that tests can check them.

/** How this computer is now, opened from the board. */
export interface ComputerTab {
  name: 'computer'
  title: string
  kind: 'computer'
}

/** A page that a task showed for its question. */
export interface ShownPageTab extends PageTab {
  /** Its name among the notes of its project. The tab has another one: two projects can have a page of the same name. */
  page: string
  projectId: string
}

export type BotTab = ComputerTab | ShownPageTab | AttachmentTab
export type BotPages = Pages<BotTab>

export const COMPUTER: ComputerTab = { name: 'computer', title: 'Computer', kind: 'computer' }

/** The tab of the page that a task of a project showed for its question in the chat `chatId`. */
export const tabOfPage = ({ name, title, kind }: ShownPage, projectId: string, chatId?: string): ShownPageTab => ({
  ...{ name: `page:${projectId}:${name}`, title, kind },
  ...{ page: name, projectId, ...(chatId ? { chatId } : {}) },
})

/** The key of the board, the first tab. It never closes. */
export const BOARD = 'board'

/**
 * The tabs after those of `gone` closed together, from a menu. The one shown stays, else the one whose menu it was is
 * shown, else the nearest, at last the board.
 */
export function closeTabs(pages: BotPages, gone: readonly string[], at: string | null): BotPages {
  const closed = new Set(gone)
  const keys = [BOARD, ...pages.list.map(({ name }) => name)]
  const next = shownAfter(keys, closed, pages.shown ?? BOARD, at)
  const arriving = pages.arriving !== null && closed.has(pages.arriving) ? null : pages.arriving
  return { list: pages.list.filter(({ name }) => !closed.has(name)), shown: next === BOARD ? null : next, arriving }
}
