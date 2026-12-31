import type { KeyPress } from '../panel/tools.ts'

// The keys of the app: ⌘ on a Mac and Ctrl elsewhere. The tools of the panel have their own, in panel/tools.ts.

export type Shortcut =
  | 'new'
  /** The screen New conversation, from anywhere, also from a chat, where `new` opens a tab. */
  | 'newScreen'
  | 'search'
  | 'settings'
  /** The Board, which stands in the place of the Decision Box: what needs the user is there. */
  | 'board'
  /** Keeps an idea, from anywhere, with the words that are selected. */
  | 'idea'
  | 'sidebar'
  | 'focus'
  | 'stop'
  | 'previousTab'
  | 'nextTab'
  /** The end of the chat, after reading higher up. */
  | 'latest'
  /** Settings, Keyboard shortcuts: all of them. */
  | 'shortcuts'
  /** The panel over the whole window, and back beside the chat. */
  | 'whole'
  /** Files or pictures, and a folder, into the message, like + of the composer, which handles them. */
  | 'files'
  | 'folder'
  /** Writes down what the user says, and finishes. */
  | 'dictate'
  /** Talks about the tasks, and ends that. */
  | 'talk'
  | { tab: number }

/** What a key press does, or `null`. By the place of a key too, for a keyboard that writes another script, like Burmese. */
export function shortcutOf(event: KeyPress, mac: boolean): Shortcut | null {
  const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!command || event.altKey) return null
  const is = (letter: string) => event.key.toLowerCase() === letter || event.code === `Key${letter.toUpperCase()}`
  if (event.shiftKey) {
    if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.key === 'Enter') return 'whole'
    if (event.code === 'BracketLeft' || event.key === '{') return 'previousTab'
    if (event.code === 'BracketRight' || event.key === '}') return 'nextTab'
    if (is('i')) return 'idea'
    if (is('n')) return 'newScreen'
    if (is('u')) return 'folder'
    if (is('m')) return 'dictate'
    if (is('l')) return 'talk'
    return null
  }
  if (is('n')) return 'new'
  if (is('k')) return 'search'
  if (is('i')) return 'board'
  if (is('b')) return 'sidebar'
  if (is('l')) return 'focus'
  if (is('u')) return 'files'
  if (event.code === 'Comma' || event.key === ',') return 'settings'
  if (event.code === 'Slash' || event.key === '/') return 'shortcuts'
  if (event.code === 'Period' || event.key === '.') return 'stop'
  if (event.code === 'ArrowDown' || event.key === 'ArrowDown') return 'latest'
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1] ?? (/^[1-9]$/.test(event.key) ? event.key : null)
  return digit ? { tab: Number(digit) } : null
}

/** What a key does on the screen of a task: to the end of the chat, stop the agent, or write, after opening a folded card. */
export type TaskKey = 'latest' | 'stop' | 'write' | 'open and write'

/**
 * What a shortcut does on the screen of a task now, or `null` when it is not its own. ⌘L writes, into the field of a
 * question when one waits, which a folded card opens for first. ⌘. stops a running agent and never folds or opens a card.
 * ⌘↓ in a field with words goes to their end, as everywhere else.
 */
export function taskKeyOf(
  shortcut: Shortcut | null,
  now: { running: boolean; folded: boolean; inWords: boolean },
): TaskKey | null {
  if (shortcut === 'latest') return now.inWords ? null : 'latest'
  if (shortcut === 'stop') return now.running ? 'stop' : null
  if (shortcut === 'focus') return now.folded ? 'open and write' : 'write'
  return null
}

/** Every key of the app, for Settings, Keyboard shortcuts: `keys` as on a Mac, with ⌘ for Ctrl elsewhere. */
export const SHORTCUTS: { name: string; keys: string }[] = [
  { name: 'New conversation in a tab, in the project of this chat', keys: '⌘N' },
  { name: 'New conversation', keys: '⇧⌘N' },
  { name: 'Search tasks, projects and what was said', keys: '⌘K' },
  { name: 'Board, with what needs you', keys: '⌘I' },
  { name: 'Keep an idea, with the words that are selected', keys: '⇧⌘I' },
  { name: 'Settings', keys: '⌘,' },
  { name: 'Show or hide the sidebar', keys: '⌘B' },
  { name: 'Open the first to the ninth tab', keys: '⌘1 – ⌘9' },
  { name: 'Previous and next tab', keys: '⇧⌘[ and ⇧⌘]' },
  { name: 'Select one more task in a list', keys: '⌘Click or ⌘Return' },
  { name: 'Select all tasks up to another one', keys: '⇧Click, or ⇧↑ and ⇧↓' },
  { name: 'Select all tasks of the list', keys: '⌘A' },
  { name: 'Select none', keys: 'Esc' },
  { name: 'Write a message', keys: '⌘L' },
  { name: 'Send it', keys: 'Return' },
  { name: 'A new line in it', keys: '⇧Return' },
  { name: 'Add files or pictures to it', keys: '⌘U' },
  { name: 'Add a folder to it', keys: '⇧⌘U' },
  { name: 'Dictate, and finish', keys: '⇧⌘M' },
  { name: 'Talk about your tasks, and end it', keys: '⇧⌘L' },
  { name: 'Stop the agent', keys: '⌘.' },
  { name: 'Go to the latest message', keys: '⌘↓' },
  { name: 'Changes', keys: '⇧⌘D' },
  { name: 'Files', keys: '⇧⌘F' },
  { name: 'Terminal', keys: '⌘J' },
  { name: 'The panel over the whole window, and back', keys: '⇧⌘↩' },
  { name: 'Back to the chat from the whole window', keys: 'Esc' },
  { name: 'The keys of what is on the screen', keys: 'Hold ⌘' },
  { name: 'All keyboard shortcuts, this page', keys: '⌘/' },
]

/** The keys as this computer writes them: Ctrl+ instead of ⌘ and Alt instead of ⌥ outside a Mac. */
export const keysOf = (keys: string, mac: boolean) =>
  mac
    ? keys
    : keys
        .replace(/⌘(?=\s|$)/g, 'Ctrl')
        .replace(/⇧⌘/g, 'Ctrl+Shift+')
        .replace(/⌘/g, 'Ctrl+')
        .replace(/⇧/g, 'Shift+')
        .replace(/⌥(?=[\s-]|$)/g, 'Alt')
        .replace(/⌥/g, 'Alt+')
