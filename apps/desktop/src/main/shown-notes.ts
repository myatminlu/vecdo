import type { NotificationConstructorOptions } from 'electron'
import type { Note, NoteResponse } from '../shared/notes.ts'
import { systemNoteId } from './note-ids.ts'

/** What this needs of a notification of Electron, so that tests can check it without Electron. */
export interface Shown {
  on(event: 'click' | 'close', listener: () => void): unknown
  on(event: 'action', listener: (details: { actionIndex: number }) => void): unknown
  on(event: 'reply', listener: (details: { reply: string }) => void): unknown
  show(): void
  close(): void
}

/** How many are kept on Windows, whose Action Center holds 20 of an app and never says that one has gone from there. */
const MOST_KEPT = 50

/** The notifications that are there, so that one can be replaced or taken away. One that is forgotten closes. */
export class ShownNotes {
  readonly #shown = new Map<string, Shown>()
  readonly #make: (options: NotificationConstructorOptions) => Shown
  readonly #platform: NodeJS.Platform

  constructor(make: (options: NotificationConstructorOptions) => Shown, platform = process.platform) {
    this.#make = make
    this.#platform = platform
  }

  /** Shows one, by the ids that this system takes. `answered`: what the user did with it, once. */
  show(note: Note, answered: (response: NoteResponse) => void): void {
    this.#shown.get(note.id)?.close()
    const id = systemNoteId(note.id, this.#platform)
    const groupId = systemNoteId(note.group, this.#platform)
    const shown = this.#make({
      ...{ id, groupId, title: note.title, body: note.body, silent: !note.sound },
      actions: note.actions.map((text) => ({ type: 'button' as const, text })),
      hasReply: note.reply,
      replyPlaceholder: 'Your answer',
    })
    const forget = () => {
      // Not a newer one with the same id, which took its place.
      if (this.#shown.get(note.id) === shown) this.#shown.delete(note.id)
    }
    const answer = (response: NoteResponse) => {
      forget()
      answered(response)
    }
    shown.on('click', () => answer({ id: note.id, kind: 'click' }))
    shown.on('action', ({ actionIndex }) => answer({ id: note.id, kind: 'action', index: actionIndex }))
    shown.on('reply', ({ reply }) => answer({ id: note.id, kind: 'reply', text: reply }))
    shown.on('close', () => {
      // Windows says it after a few seconds, when it only moves to the Action Center: there it is still pressed, and has
      // to be taken away once its question was answered elsewhere.
      if (this.#platform !== 'win32') forget()
    })
    // The newest last, also one that took the place of an older one.
    this.#shown.delete(note.id)
    this.#shown.set(note.id, shown)
    const [oldest] = this.#shown.keys()
    if (oldest !== undefined && this.#shown.size > MOST_KEPT) this.#shown.delete(oldest)
    shown.show()
  }

  /** Takes one away, like when what it asked was answered in the window. */
  takeAway(id: string): void {
    this.#shown.get(id)?.close()
    this.#shown.delete(id)
  }
}
