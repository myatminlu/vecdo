import type { AttachmentTab, Pages, PageTab } from '../panel/pages.ts'
import { PANEL_LEAST } from '../panel/tools.ts'
import { shownAfter } from '../parts/closing.ts'
import type { ShownPage } from '../task/shown.ts'

// What stands beside the chat of Vecdo Bot: all tasks, and what is opened there as tabs after them, like those of the panel of
// a task, as the owner chose on 2026-12-23, without React, so that tests can check them.

/** How this computer is now, opened from the line over all tasks. */
export interface ComputerTab {
  name: 'computer'
  title: string
  kind: 'computer'
}

/** What Vecdo Bot remembers, opened from its line below the goals. */
export interface MemoryTab {
  name: 'memory'
  title: string
  kind: 'memory'
}

/** A page that a task showed for its question. */
export interface ShownPageTab extends PageTab {
  /** Its name among the notes of its project. The tab has another one: two projects can have a page of the same name. */
  page: string
  projectId: string
}

export type BotTab = ComputerTab | MemoryTab | ShownPageTab | AttachmentTab
export type BotPages = Pages<BotTab>

export const COMPUTER: ComputerTab = { name: 'computer', title: 'Computer', kind: 'computer' }
export const MEMORY: MemoryTab = { name: 'memory', title: 'Memory', kind: 'memory' }

/** The tab of the page that a task of a project showed for its question in the chat `chatId`. */
export const tabOfPage = ({ name, title, kind }: ShownPage, projectId: string, chatId?: string): ShownPageTab => ({
  ...{ name: `page:${projectId}:${name}`, title, kind },
  ...{ page: name, projectId, ...(chatId ? { chatId } : {}) },
})

/** The key of all tasks, the first tab. It never closes. */
export const TASKS = 'tasks'

/**
 * The tabs after those of `gone` closed together, from a menu. The one shown stays, else the one whose menu it was is
 * shown, else the nearest, at last all tasks.
 */
export function closeTabs(pages: BotPages, gone: readonly string[], at: string | null): BotPages {
  const closed = new Set(gone)
  const keys = [TASKS, ...pages.list.map(({ name }) => name)]
  const next = shownAfter(keys, closed, pages.shown ?? TASKS, at)
  const arriving = pages.arriving !== null && closed.has(pages.arriving) ? null : pages.arriving
  return { list: pages.list.filter(({ name }) => !closed.has(name)), shown: next === TASKS ? null : next, arriving }
}

/**
 * As wide as all tasks beside the chat are at first, by the width of the page: enough for a title, and never more than the
 * chat. The computer is as wide.
 */
export const listWidth = (page: number): number => Math.round(Math.min(380, Math.max(PANEL_LEAST, page * 0.34)))
