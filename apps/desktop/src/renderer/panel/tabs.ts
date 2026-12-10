import { shownAfter } from '../parts/closing.ts'
import type { TaskPages } from './pages.ts'
import type { PanelState, Tool } from './tools.ts'

// The tabs of the panel as one row, its tools and then the pages of the chat, for closing many of them at once, without
// React, so that tests can check it.

/** The key of the tab of a tool. */
export const toolKey = (tool: Tool) => `tool:${tool}`

/** The key of the tab of a page, by its name. */
export const pageKey = (name: string) => `page:${name}`

/** The tabs of the panel in their order, as keys. `tools`: those it shows, like without Tasks outside a main chat. */
export const panelKeys = (tools: readonly Tool[], pages: TaskPages): string[] => [
  ...tools.map(toolKey),
  ...pages.list.map(({ name }) => pageKey(name)),
]

/** The key of the tab shown: a page, or else the tool. */
export const shownKey = (tool: Tool, pages: TaskPages): string =>
  pages.shown !== null && pages.list.some(({ name }) => name === pages.shown) ? pageKey(pages.shown) : toolKey(tool)

/**
 * The panel and its pages after the tabs `gone` closed together. The tab shown stays, else the one whose menu it was,
 * else the nearest. The panel stays open, since the user closed tabs and not it: without a tool it shows New tab, like
 * when its last tab is closed. `tools` are those it shows, `shown` the tool it shows.
 */
export function closePanelTabs(
  panel: PanelState,
  pages: TaskPages,
  tools: readonly Tool[],
  shown: Tool,
  gone: readonly string[],
  at: string | null,
): { panel: PanelState; pages: TaskPages } {
  const closed = new Set(gone)
  const next = shownAfter(panelKeys(tools, pages), closed, shownKey(shown, pages), at)
  let rest = panel.tools.filter((tool) => !closed.has(toolKey(tool)))
  if (!tools.some((tool) => !closed.has(toolKey(tool))) && !rest.includes('new')) rest = [...rest, 'new']
  const list = pages.list.filter(({ name }) => !closed.has(pageKey(name)))
  const page = next?.startsWith('page:') ? next.slice('page:'.length) : null
  const visible = rest.filter((tool) => tool === 'new' || tools.includes(tool))
  const tool = next?.startsWith('tool:')
    ? (next.slice('tool:'.length) as Tool)
    : visible.includes(shown)
      ? shown
      : (visible[0] ?? 'new')
  const arriving = list.some(({ name }) => name === pages.arriving) ? pages.arriving : null
  // A tab that was there only for its dot, like Browser after an agent used it, becomes a tab of its own when it shows,
  // like after a click on it; otherwise the panel would show it without a tab once the dot goes.
  if (tool !== 'new' && !rest.includes(tool)) rest = [...rest, tool]
  return { panel: { ...panel, tools: rest, shown: tool }, pages: { list, shown: page, arriving } }
}

/**
 * What closing tabs together does to the browser of the task: its page goes, unless the agent of the task works and may
 * be using it, and its dot goes either way, or the tab would come back at once with it.
 */
export function browserOnClose(keys: string[], working: boolean): { page: boolean; dot: boolean } {
  const closes = keys.includes(toolKey('browser'))
  return { page: closes && !working, dot: closes }
}
