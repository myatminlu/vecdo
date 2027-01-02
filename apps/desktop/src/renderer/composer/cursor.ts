import { type MouseEvent, type PointerEvent, type RefObject, useEffect, useLayoutEffect, useRef } from 'react'
import { type Pane, paneOf } from '../parts/pane.ts'
import { beganAt, MEANT_MS } from '../voice/presses.ts'
import { placeAtPoint, select, selectEnd, selectionOf } from './editor.ts'

// The cursor of the message box: it stays there until the user puts it elsewhere. A press on a button of the box leaves
// it, what opens over the box for a moment gives it back, and a box that goes for a while, like for a question or for a
// new conversation that becomes a task, comes back with it. Never from somebody who went elsewhere meanwhile.

/** A place in the flat text of a box, where a chip is one letter, or what is selected there. */
interface Place {
  from: number
  to: number
}

/** Where the cursor was last in each box, while its words are those that the user knows. */
const last = new WeakMap<HTMLElement, Place>()

/** What the words of each box are kept under, like `chat:<id>`: one box shows the message of one task after the other. */
const wordsIn = new WeakMap<HTMLElement, string>()

/** The user put the cursor here, by writing, with the arrows or the mouse. */
export function cursorMoved(box: HTMLElement, at: Place): void {
  last.set(box, at)
}

/** The box has other words now, in which its last place means nothing. */
export function forgetCursor(box: HTMLElement): void {
  last.delete(box)
}

/**
 * Gives a box the keys, with the cursor where it was last, else at the end of its words, and always there with `end`.
 * Chrome alone puts it at their beginning, where nobody writes on. A box that has the keys already is left as it is, also
 * with a word that is being composed in it.
 */
export function giveKeys(box: HTMLElement, end = false): void {
  const now = selectionOf(box)
  if (!end && now && document.activeElement === box) return
  const at = end ? null : (now ?? last.get(box) ?? null)
  box.focus()
  if (at) select(box, at.from, at.to)
  else selectEnd(box)
}

/**
 * Nothing has the keys, because what had them is gone, nor are words selected elsewhere, like in the chat for a copy, that
 * the cursor would take away.
 */
function isFree(box: HTMLElement): boolean {
  const has = document.activeElement
  if (has !== null && has !== document.body) return false
  const chosen = getSelection()
  return !chosen || chosen.isCollapsed || box.contains(chosen.anchorNode)
}

/** What a box leaves when it goes from the screen. */
interface Gone {
  /** What its words are kept under. */
  words: string
  at: Place | null
  /** The user wrote in it, and did nothing elsewhere since. */
  writes: boolean
}

/** The box that went last in each pane: what goes in one chat comes back there, never in the one beside it. */
const gone = new Map<Pane, Gone>()

const elsewhere = () => {
  for (const one of gone.values()) one.writes = false
}

function boxGoes(pane: Pane, next: Gone | null): void {
  if (next) gone.set(pane, next)
  else gone.delete(pane)
  for (const what of ['pointerdown', 'focusin']) {
    if (gone.size > 0) document.addEventListener(what, elsewhere, true)
    else document.removeEventListener(what, elsewhere, true)
  }
}

/** What the words are kept under whose box comes back because the user answered, and when one did so last. */
let answers: string | null = null
let answeredAt = Number.NEGATIVE_INFINITY

/** The user answers the question that stands in the place of the box of these words: they write on there once it is back. */
export function writesOn(words: string): void {
  answers = words
  for (const one of gone.values()) if (one.words === words) one.writes = true
}

/** A press right after the box came back is the second one of the answer that stood there, and sends no words of the box. */
export const isOfAnswer = (): boolean => performance.now() - answeredAt < MEANT_MS

/**
 * A box that goes while the user writes in it gives its cursor to the next one that shows, unless they went elsewhere.
 * `words`: what its words are kept under, none for a box that is over the window for a moment, like that of an idea.
 */
export function useCursorComesBack(box: RefObject<HTMLElement | null>, words: string | undefined): void {
  useLayoutEffect(() => {
    if (box.current && words !== undefined) wordsIn.set(box.current, words)
  }, [box, words])
  useLayoutEffect(() => {
    const element = box.current
    if (!element || !wordsIn.has(element)) return
    const pane = paneOf(element) ?? 'page'
    const before = gone.get(pane)
    boxGoes(pane, null)
    if (answers === wordsIn.get(element)) answeredAt = performance.now()
    answers = null
    // Other words have places of their own, like those of the task that a new conversation became.
    if (before?.at && before.words === wordsIn.get(element)) cursorMoved(element, before.at)
    if (before?.writes && isFree(element)) giveKeys(element)
    return () => {
      const at = selectionOf(element) ?? last.get(element) ?? null
      boxGoes(pane, { words: wordsIn.get(element) ?? '', at, writes: document.activeElement === element })
    }
  }, [box])
}

/** Somebody who writes: the field that has the keys, like a message box or a shell, and what a box keeps its words under. */
interface Writer {
  field: HTMLElement
  words: string | undefined
}

function writer(): Writer | null {
  const has = document.activeElement
  if (!(has instanceof HTMLElement) || !(has.isContentEditable || has.matches('textarea, input'))) return null
  return { field: has, words: wordsIn.get(has) }
}

/** Where they write on: in the same field, or in the box that has their words now. Never in the one of another task. */
function fieldOf({ field, words }: Writer): HTMLElement | null {
  if (field.isConnected && wordsIn.get(field) === words) return field
  if (words === undefined) return null
  const boxes = [...document.querySelectorAll<HTMLElement>('[data-composer]')]
  return boxes.find((box) => wordsIn.get(box) === words) ?? null
}

/** For each thing that is open over the window now: who wrote when it came, and before the one that it came from. */
const open: Writer[][] = []

/** Whether the user writes in this box: it has the keys, or gets them back from what is open over the window. */
export const writesIn = (box: HTMLElement): boolean =>
  document.activeElement === box || open.at(-1)?.some(({ field }) => field === box) === true

/**
 * Whether Return only keeps here what is written, from where Undo brings it back, as in the box for an idea: there one
 * chooses the older idea and the next one adds to it. Without words it would close the box before they are written.
 */
const onlyKeeps = (field: HTMLElement) => field.closest('[data-keeps]') !== null && field.textContent?.trim() !== ''

/**
 * Return closed what was open over a field, which has the keys again. Its second press, and the key held down a little
 * longer, were meant for what was there: nobody sends an unfinished message by that, or runs half a command.
 */
export function endsReturn(field: HTMLElement): void {
  const until = performance.now() + MEANT_MS
  const key = (event: KeyboardEvent) => {
    const isSame = event.key === 'Enter' && !event.shiftKey && (event.repeat || beganAt(event) < until)
    if (isSame && !onlyKeeps(field)) {
      event.preventDefault()
      event.stopPropagation()
    } else document.removeEventListener('keydown', key, true)
  }
  document.addEventListener('keydown', key, true)
}

/**
 * For what takes the keys for a while, like a menu or Search: once it is gone, whoever wrote before it writes on, unless
 * something else has the keys by then.
 *
 * `on`: it is there, for what is hidden and shown again. `beside`: it is no part of what the user does in the window, like
 * the Terminal, so that a menu which opens meanwhile does not come from it. `over`: it lies over the box and has no field,
 * like a picture, so nothing gets the keys meanwhile: Enter would send the message under it.
 */
export function useKeysBack({ on = true, beside = false, over = false } = {}): void {
  const wrote = useRef<Writer[] | null>(null)
  // Read while it is drawn for the first time, because a field in it takes them as soon as it is on the page.
  if (!on) wrote.current = null
  else wrote.current ??= [...(open.at(-1) ?? []), writer()].filter((one) => one !== null)
  useEffect(() => {
    const before = wrote.current
    if (!on || !before) return
    if (!beside) open.push(before)
    if (over) writer()?.field.blur()
    let byReturn = false
    const press = (event: Event) => {
      byReturn = event instanceof KeyboardEvent && event.key === 'Enter'
    }
    for (const what of ['keydown', 'pointerdown']) document.addEventListener(what, press, true)
    return () => {
      for (const what of ['keydown', 'pointerdown']) document.removeEventListener(what, press, true)
      if (!beside) open.splice(open.indexOf(before), 1)
      // The newest that is still there: a menu that opened this one is gone too by now, with the field of its search.
      const back = before.map(fieldOf).findLast((field) => field !== null)
      if (!back) return
      if (isFree(back)) {
        if (back.isContentEditable) giveKeys(back)
        else back.focus()
      }
      // The composer gives them back itself after some of what it opens.
      if (byReturn && document.activeElement === back) endsReturn(back)
    }
  }, [on, beside, over])
}

/** What takes the cursor or a selection of its own where it is pressed. */
const OWN = '[data-composer], [contenteditable="true"], input, textarea, select, a[href]'

/**
 * A press in the frame of the message box: the box has the keys after it, and never loses them by it. On a button and
 * between the buttons the cursor stays where it is, and beside the words it goes to the nearest place in them.
 */
function pressInFrame(event: MouseEvent<HTMLElement>): void {
  const { currentTarget: frame, target } = event
  if (event.button !== 0 || event.defaultPrevented || !(target instanceof Element)) return
  // A menu or a dialog of the box is elsewhere on the page.
  if (!frame.contains(target) || target.closest(OWN)) return
  const pressed = target.closest('button') !== null
  // What a line of the box says can be selected, like the code of a sign-in.
  if (!pressed && target.closest('[role="status"]')) return
  const box = frame.querySelector<HTMLElement>('[data-composer]')
  if (!box) return
  event.preventDefault()
  giveKeys(box)
  const { left, right, top, bottom } = box.getBoundingClientRect()
  // Under the words are the buttons: only the room right under the last line belongs to it.
  if (pressed || (event.clientY > bottom && !target.contains(box))) return
  const [x, y] = [
    Math.min(Math.max(event.clientX, left + 1), right - 1),
    Math.min(Math.max(event.clientY, top), bottom),
  ]
  const at = placeAtPoint(box, x, y)
  if (at !== null) select(box, at)
}

const pressed = (event: MouseEvent<HTMLElement>, button: string) =>
  event.target instanceof Element && event.target.closest(button) !== null

/**
 * A press on a button that is off, like Keep of an empty box: Chrome takes the keys for it as for any other, and all that
 * it tells the page of it is this.
 */
const onPointerDown = (event: PointerEvent<HTMLElement>) => {
  if (pressed(event, 'button:disabled')) event.preventDefault()
}

/** What the frame of a message box listens to. */
export const keepsKeys = { onMouseDown: pressInFrame, onPointerDown }

/** For what stands beside the box, like the button to the latest message: a press on it leaves the keys where they are. */
export const leavesKeys = {
  onMouseDown: (event: MouseEvent<HTMLElement>) => {
    if (pressed(event, 'button')) event.preventDefault()
  },
  onPointerDown,
}
