// A notification of the system, as the window asks the app for one, and what the user did with it.

export interface Note {
  /** One with the same id replaces it, like a newer count of what waits. */
  id: string
  title: string
  body: string
  /** With the sound of the system: for what needs the user, and for money. */
  sound: boolean
  /** Buttons, like "Allow" or the options of a question. */
  actions: string[]
  /** Whether the user can write an answer in it. */
  reply: boolean
  /** Notifications of one task are shown together. */
  group: string
  /** Shown also while the window is in front, once nobody has used the computer for a while. */
  whenIdle?: boolean
}

export type NoteResponse =
  | { id: string; kind: 'click' }
  | { id: string; kind: 'action'; index: number }
  | { id: string; kind: 'reply'; text: string }
