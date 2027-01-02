// The panes of the window: the page, and the chat of a task that came in beside it. Both can have a message box and an
// agent that works, so a key of the window, like ⌘. that stops, is only for one of them: the pane in front.

/** `page`: the page with its title bar. `beside`: the chat that came in from the right. `bot`: Vecdo Bot on the Board. */
export type Pane = 'page' | 'beside' | 'bot'

const PANES: readonly string[] = ['page', 'beside', 'bot'] satisfies Pane[]
const isPane = (name: string | undefined): name is Pane => name !== undefined && PANES.includes(name)

/**
 * Who hears the keys of the window. The Board has no chat of its own, so it and the bot at its end are one here: what is
 * for a chat is for that one, also after a press on the tasks beside it.
 */
type Front = Exclude<Pane, 'bot'>
const frontOf = (pane: Pane): Front => (pane === 'bot' ? 'page' : pane)

/** The one that the user touched last, or that came last. */
let last: Front = 'page'

/** What the user did last came from the keyboard. */
let keys = false

/** Whether it is there and can be used: what lies under another one is `inert`. */
const isThere = (front: Front): boolean =>
  [...document.querySelectorAll('[data-pane]')].some((one) => {
    const pane = paneOf(one)
    return pane !== null && frontOf(pane) === front && one.closest('[inert]') === null
  })

/** The pane that an element is in, `null` for what is in none, like the sidebar. */
export function paneOf(element: Element | null | undefined): Pane | null {
  const pane = element?.closest<HTMLElement>('[data-pane]')?.dataset.pane
  return isPane(pane) ? pane : null
}

/** The one that the keys of the window are for. */
export function paneInFront(): Front {
  const other: Front = last === 'page' ? 'beside' : 'page'
  return !isThere(last) && isThere(other) ? other : last
}

/**
 * Whether a key of the window is for the part that has this element. What is in no pane shares the window with nothing, and
 * what lies under a chat or another page waits there and hears none.
 */
export const isInFront = (element: Element | null | undefined): boolean => {
  if (element?.closest('[inert]')) return false
  const pane = paneOf(element)
  return pane === null || frontOf(pane) === paneInFront()
}

/** This pane is what the user looks at now, like a chat that has just come in. */
export function toFront(pane: Pane): void {
  last = frontOf(pane)
}

/**
 * Whether the user works with the keyboard now, so that what they open gets the keys: with the mouse these stay where they
 * are, like on the card that was pressed.
 */
export const byKeys = (): boolean => keys

/**
 * Gives the keys to a whole view, so that Tab, the arrows and Page Down go on in it. It takes them only from here: a press
 * on the words in it gives them to nobody, as everywhere in the window, also while it has them. So whatever looks for
 * "nobody has the keys", like a message box that comes back, finds that as before.
 */
export function keysToView(view: HTMLElement): void {
  const ends = new AbortController()
  const { signal } = ends
  const takesNoMore = () => {
    view.removeAttribute('tabindex')
    ends.abort()
  }
  view.tabIndex = -1
  view.focus({ preventScroll: true })
  view.addEventListener('blur', takesNoMore, { signal })
  view.addEventListener('pointerdown', () => view.blur(), { signal, capture: true })
}

/** Listens to which pane the user touches, with the pointer or with the keys. Gives what ends it. */
export function watchPanes(): () => void {
  const touched = (event: Event) => {
    if (event.type !== 'focusin') keys = event.type === 'keydown'
    const pane = event.target instanceof Element ? paneOf(event.target) : null
    if (pane) toFront(pane)
  }
  const all = ['pointerdown', 'focusin', 'keydown']
  for (const what of all) window.addEventListener(what, touched, true)
  return () => {
    for (const what of all) window.removeEventListener(what, touched, true)
    last = 'page'
    keys = false
  }
}
