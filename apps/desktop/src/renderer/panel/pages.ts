import type { ArtifactKind } from '@vecdo/protocol'
import { kindOfFile } from '../parts/viewer.ts'
import type { ChatPreview } from '../task/file-preview.ts'
import type { TaskFile } from './files.ts'

export type FileTab = { name: string; title: string } & (
  | { kind: 'attachment'; preview: ChatPreview }
  | { kind: 'workspace'; file: TaskFile }
)

/** Pictures and files of a chat, like those that were shown for a question. */
export type AttachmentTab = Extract<FileTab, { kind: 'attachment' }>

// The pages opened beside the chat, as tabs of the tool panel, without React, so that tests can check them.

/** A page that an agent showed, opened beside the chat as a tab of the tool panel of its task. */
export interface PageTab {
  name: string
  title: string
  kind: ArtifactKind
  /**
   * The project whose page it is, when that is not the project of the task: a task of a main chat may be of another
   * project, and has its own pages, also one of the same name.
   */
  projectId?: string
  /** The chat that showed it, with `projectId`: one that came from another project has pages of its own (`moveTask`). */
  chatId?: string
}

/**
 * What is opened as tabs in a panel, after what the panel always has, and the one shown, `null` while none of them is.
 * `arriving` was just opened, and slides in.
 */
export interface Pages<Tab extends { name: string }> {
  list: Tab[]
  shown: string | null
  arriving: string | null
}

/** The pages of one task in its panel, after the tools. */
export type TaskPages = Pages<PageTab | FileTab>

export const NO_PAGES: Pages<never> = { list: [], shown: null, arriving: null }

/**
 * The tab of files previewed beside the chat. Files that were shown together, like the pictures of one answer, are one
 * tab, by their first one, whose name stays the same while the user goes through them, as the owner asked on
 * 2026-12-17: the tabs above never change or move on the way. The name of each file is over its picture.
 */
export function attachmentTab(preview: ChatPreview): AttachmentTab | null {
  const [first] = preview.files
  const file = preview.files[preview.start]?.file
  if (!first || !file) return null
  const count = preview.files.length
  if (count === 1) return { name: `attachment:${file.id}`, title: file.name, kind: 'attachment', preview }
  const pictures = preview.files.every(({ file: { mediaType, name } }) => kindOfFile(mediaType, name) === 'picture')
  const title = `${count} ${pictures ? 'pictures' : 'files'}`
  return { name: `attachments:${first.file.id}`, title, kind: 'attachment', preview }
}

/** Opens a page beside the chat as the tab shown, or shows it where it is, with what it is called now. */
export function openPage<Tab extends { name: string }>(pages: Pages<Tab>, page: Tab): Pages<Tab> {
  const at = pages.list.findIndex(({ name }) => name === page.name)
  const list = at === -1 ? [...pages.list, page] : pages.list.with(at, page)
  // One that is shown already stays where it is.
  return { list, shown: page.name, arriving: pages.shown === page.name ? pages.arriving : page.name }
}

/** Shows a page, or the tool of the panel with `null`. */
export const showPage = <Tab extends { name: string }>(pages: Pages<Tab>, name: string | null): Pages<Tab> => ({
  ...pages,
  shown: name,
  arriving: null,
})

/** Closes the tab of a page. When it was shown, the tab before it is: another page, or else the tool of the panel. */
export function closePage<Tab extends { name: string }>(pages: Pages<Tab>, name: string): Pages<Tab> {
  const at = pages.list.findIndex((page) => page.name === name)
  if (at === -1) return pages
  const list = pages.list.filter((page) => page.name !== name)
  const shown = pages.shown === name ? (list[at - 1]?.name ?? null) : pages.shown
  return { list, shown, arriving: pages.arriving === name ? null : pages.arriving }
}

/** The pages of every task, by its workspace, after those of one have changed. */
export function changePages(
  all: ReadonlyMap<string, TaskPages>,
  workspaceId: string,
  change: (pages: TaskPages) => TaskPages,
): ReadonlyMap<string, TaskPages> {
  return new Map(all).set(workspaceId, change(all.get(workspaceId) ?? NO_PAGES))
}
