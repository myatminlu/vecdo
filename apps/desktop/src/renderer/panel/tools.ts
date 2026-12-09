// The tabs of the tool panel and their shortcuts, without React, so that tests can check them.

/**
 * A tool of the panel. New tab is the list of tools that the plus opens. Tasks is there only in a main chat: its tasks
 * with how each one is now, and its plans and designs. Browser shows a page of the web or of the app of the task.
 */
export type Tool = 'changes' | 'files' | 'terminal' | 'browser' | 'tasks' | 'new'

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

/** How wide the panel is while it shows the browser: wide enough for a page, and the chat keeps its room. */
export const browserWidth = (window: number) => Math.round(Math.min(760, Math.max(440, window * 0.42)))

/** The tools of New tab, each with its shortcut. */
export type Listed = Exclude<Tool, 'new' | 'tasks'>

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
