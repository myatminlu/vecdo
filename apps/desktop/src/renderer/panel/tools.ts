// The tabs of the tool panel and their shortcuts, without React, so that tests can check them.

/**
 * A tool of the panel. New tab is the list of tools that the plus opens. Tasks is there only in a main chat: its tasks
 * with how each one is now, and its plans and designs. Browser shows a page of the web or of the app of the task.
 * Network, only on Windows, the hosts that the programs of the task reached through Vecdo.
 */
export type Tool = 'changes' | 'files' | 'terminal' | 'browser' | 'tasks' | 'network' | 'new'

/** The tool panel: whether it is open, its tabs, and the one shown. The same tools for every task. */
export interface PanelState {
  open: boolean
  tools: Tool[]
  shown: Tool
}

export const PANEL_START: PanelState = { open: false, tools: ['changes'], shown: 'changes' }

/** Opens the panel with `tool`. A tool chosen in New tab takes its place, and an open one is shown where it is. */
export function showTool(panel: PanelState, tool: Tool): PanelState {
  const fromNewTab = panel.shown === 'new' && tool !== 'new'
  if (panel.tools.includes(tool)) {
    return { open: true, tools: fromNewTab ? panel.tools.filter((other) => other !== 'new') : panel.tools, shown: tool }
  }
  const tools = fromNewTab ? panel.tools.map((other) => (other === 'new' ? tool : other)) : [...panel.tools, tool]
  return { open: true, tools, shown: tool }
}

/**
 * Closes the tab of `tool`, and shows the one before it. Without tabs the panel shows New tab, and closing that one
 * closes the panel.
 */
export function closeTool(panel: PanelState, tool: Tool): PanelState {
  const at = panel.tools.indexOf(tool)
  if (at === -1) return panel
  const tools = panel.tools.filter((other) => other !== tool)
  if (tools.length === 0) return { open: tool !== 'new', tools: ['new'], shown: 'new' }
  const shown = panel.shown === tool ? (tools[at - 1] ?? tools[0] ?? 'new') : panel.shown
  return { ...panel, tools, shown }
}

/** A shortcut shows its tool, and closes the panel when that tool is shown already. */
export function toggleTool(panel: PanelState, tool: Tool): PanelState {
  return panel.open && panel.shown === tool ? { ...panel, open: false } : showTool(panel, tool)
}

/** The tool that the panel shows: Tasks only in a main chat, elsewhere the first other tool in its place. */
export function shownToolOf(panel: PanelState, hasTasks: boolean): Tool {
  if (panel.shown !== 'tasks' || hasTasks) return panel.shown
  return panel.tools.find((tool) => tool !== 'tasks') ?? 'new'
}

/**
 * The tools that have a tab: Tasks only in a main chat. New tab has none beside a page of the chat that is shown, while it
 * is there only because no tool is left: closing it closes the panel, which would take away the page that the user reads.
 */
export const toolTabsOf = (
  panel: PanelState,
  { pageShown, hasTasks }: { pageShown: boolean; hasTasks: boolean },
): Tool[] => {
  const standsForNone = pageShown && panel.tools.length === 1
  return panel.tools.filter((tool) => (tool === 'tasks' ? hasTasks : tool !== 'new' || !standsForNone))
}

/**
 * The task whose browser the user sees in the panel now, `null` for none: the panel is open on Browser, and no page of
 * the chat is in its place. What an agent does in another browser, or in this one while it is hidden, leaves a dot.
 */
export function watchedBrowserOf(
  task: string | null,
  panel: PanelState,
  { pageShown, hasTasks }: { pageShown: boolean; hasTasks: boolean },
): string | null {
  return task !== null && panel.open && !pageShown && shownToolOf(panel, hasTasks) === 'browser' ? task : null
}

/**
 * The tabs of the panel of a task. When an agent used the browser of the task while the user did not see it, the tab
 * Browser is there with its dot, also when it was not open; it never becomes the tab shown by itself.
 */
export const withBrowsed = (tools: Tool[], browsed: boolean): Tool[] =>
  browsed && !tools.includes('browser') ? [...tools, 'browser'] : tools

/** What the dot of the browser says, on its tab and on the panel button of the title bar. */
export const BROWSED = 'The agent used the browser'

/**
 * What the dot on the panel button of the title bar says, `undefined` for no dot, as the owner chose on 2026-12-11
 * (5a): an agent used the browser of the task and the panel is closed, where the dot of the tab Browser cannot be seen.
 * The panel still opens as the user left it; there the tab Browser has the dot, and looking at the browser takes both.
 */
export const panelDotOf = (panel: PanelState, browsed: boolean): string | undefined =>
  browsed && !panel.open ? BROWSED : undefined

/** Where the keys are when Esc is pressed while the panel is over the whole window. */
export interface EscapeAt {
  /** The terminal has the keys, whose programs use Esc, like vim. */
  terminal: boolean
  /** A field has them, like the address of the browser, where Esc puts back what was there. */
  field: boolean
  /** A menu or a dialog is open, which Esc closes first. */
  over: boolean
  /** Something took the key already. */
  taken: boolean
}

/**
 * Whether Esc takes the panel from the whole window back beside the chat, as the owner chose on 2026-12-10 (1A). Not
 * while Esc means something where the keys are; ⇧⌘↩ and Back to the chat always do it.
 */
export const escapeLeavesWhole = ({ terminal, field, over, taken }: EscapeAt): boolean =>
  !terminal && !field && !over && !taken

/** How wide the panel is while it shows the browser: wide enough for a page, and the chat keeps its room. */
export const browserWidth = (window: number) => Math.round(Math.min(760, Math.max(440, window * 0.42)))

/** How wide the panel is at first for its tools. */
export const PANEL_WIDTH = 340
/** The panel is never narrower than this, also when its edge is dragged. */
export const PANEL_LEAST = 280
/** The chat beside the panel always keeps this much, for its words and the composer. */
export const CHAT_LEAST = 420
/** How far ← and → move the edge of the panel, four times as far with Shift. */
export const PANEL_STEP = 16

/** How wide the panel can be beside a chat in a row of `room`. */
export const panelMost = (room: number) => Math.max(PANEL_LEAST, room - CHAT_LEAST)

/**
 * How wide the panel is in a row of `room` with the chat: as wide as the user made it by dragging its edge, else 340,
 * and wider for the browser and a page (`wide`). Never narrower than 280, and never so wide that the chat keeps less than
 * 420, also when the window gets smaller.
 */
export function panelWidth(chosen: number | null, wide: boolean, room: number, window: number): number {
  const wanted = chosen ?? (wide ? browserWidth(window) : PANEL_WIDTH)
  return Math.round(Math.max(PANEL_LEAST, Math.min(wanted, panelMost(room))))
}

const WIDTH_KEY = 'vecdo.panelWidth'
/** Where that of the tasks and the computer beside the chat of Vecdo Bot is kept, which need less room than a page. */
export const LIST_WIDTH_KEY = 'vecdo.listWidth'

/** The width the user gave the panel on this computer, the same for every task. `null` while they have not. */
export function keptPanelWidth(key = WIDTH_KEY): number | null {
  const kept = Number(localStorage.getItem(key))
  return Number.isFinite(kept) && kept >= PANEL_LEAST ? Math.round(kept) : null
}

/** Keeps the width the user gave the panel, or forgets it with `null`, which gives back the widths it has at first. */
export function keepPanelWidth(width: number | null, key = WIDTH_KEY): void {
  if (width === null) localStorage.removeItem(key)
  else localStorage.setItem(key, String(Math.round(width)))
}

/** The tools of New tab, each with its shortcut. */
export type Listed = Exclude<Tool, 'new' | 'tasks' | 'network'>

const KEYS: Record<Listed, { key: string; shift: boolean }> = {
  changes: { key: 'd', shift: true },
  files: { key: 'f', shift: true },
  terminal: { key: 'j', shift: false },
  browser: { key: 'b', shift: true },
}

/** Like "⇧⌘D" on a Mac, and "Ctrl+Shift+D" elsewhere. */
export function shortcutLabel(tool: Listed, mac: boolean): string {
  const { key, shift } = KEYS[tool]
  if (mac) return `${shift ? '⇧' : ''}⌘${key.toUpperCase()}`
  return `Ctrl+${shift ? 'Shift+' : ''}${key.toUpperCase()}`
}

/** What a shortcut needs of a key press, like a `KeyboardEvent` has it. */
export interface KeyPress {
  key: string
  code: string
  metaKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/** What a key opens: ⌘ on a Mac and Ctrl elsewhere, with Shift for some. */
export function shortcutTool(event: KeyPress, mac: boolean): Listed | null {
  if (event.altKey || (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return null
  for (const tool of ['changes', 'files', 'terminal', 'browser'] as const) {
    const { key, shift } = KEYS[tool]
    // The key of the letter, or the place of it, for a keyboard that writes another script, like Burmese.
    const pressed = event.key.toLowerCase() === key || event.code === `Key${key.toUpperCase()}`
    if (pressed && event.shiftKey === shift) return tool
  }
  return null
}
