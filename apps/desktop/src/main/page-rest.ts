import { type InputEvent, type MouseInputEvent, net, type WebContents, type WebFrameMain } from 'electron'
import { isLocal, opensInBrowser, type PressedKey } from '../shared/browser.ts'

// A page of the browser that nobody uses rests: Vecdo ends its program and keeps its tab, its address, its history and
// what it stored, and it loads again, where it was scrolled to, when somebody looks at it or its agent uses it. Every
// page is a program of its own, and each stayed until its task was archived: on the Mac of the owner 25 of them took 3.7
// of the 6.1 GB of Vecdo after half a day (2027-01-02). To slow a page down gives nothing back, only its end does.
//
// What somebody wrote, drew, chose or sent in a page is never lost by it, and neither is the work of a task: such a page
// stays as it is, as every page did before. Only what was pressed in it, like a menu that is open, or what a script of an
// agent changed besides its fields, is gone when it comes back.

/**
 * How long nobody has used a page that rests, while the computer was awake: half a day of work, because a page whose dev
 * server ended meanwhile does not come back.
 */
export const REST_MS = 4 * 60 * 60_000
/** How often Vecdo looks which pages may rest. */
export const REST_LOOK_MS = 5 * 60_000
/**
 * How long a page has to say whether something in it would be lost. Nobody waits for it, and one that nobody used for
 * hours comes back from the disk first, on a computer that may be very busy: at a load of 130 it took 1.5 seconds.
 */
export const ANSWER_MS = 30_000
/** How far the mouse goes, held down, until it drew or moved something. A click moves a little too. */
const DREW_PX = 8

/** A page that rests, or is about to, and where it comes back to. */
export interface Rest {
  url: string
  x: number
  y: number
  /** Whether its program has ended, which takes a moment. */
  ended: boolean
  /** What is loaded into it once that has happened, because somebody used it in that moment. */
  next: (() => void) | null
}

/** What a page says of itself before it rests (`restScript`). */
export interface RestSays {
  /** Somebody pressed something in it, or in a frame of it, the user or its agent. */
  pressed: boolean
  /** Something was typed, chosen or dropped in it since it came. */
  holds: boolean
  x: number
  y: number
}

/** Keys that write something where they are not a letter, like those of an input method. */
const WRITES = new Set(['Backspace', 'Delete', 'Dead', 'Process', 'Compose', 'Unidentified'])

/**
 * Whether a key that the user pressed in a page may have written something there. Who only reads presses keys too, like
 * the arrows, Space, Enter and ⌘C. With ⌘ or Ctrl only those write that paste, cut and undo; with Alt as well, as AltGr
 * on Windows, a letter does.
 */
export function mayWrite({ key, meta, control, alt }: PressedKey): boolean {
  if ((meta || control) && !alt) return ['v', 'x', 'z', 'y'].includes(key.toLowerCase())
  return WRITES.has(key) || (key !== ' ' && [...key].length === 1)
}

/**
 * Tells of each event of a page, also in a frame of it, whether somebody has drawn or moved something there by now: with
 * the mouse held down, or with a finger, which Chromium gives to the page unless it scrolls with it. What these events
 * have is not what the types of Electron say: those of the mouse come without `modifiers`, and one that moves with no
 * button down says `none` (Electron 45, looked at in scripts/browser-test.mjs).
 */
export function drawing(): (input: InputEvent) => boolean {
  let held: { x: number; y: number } | null = null
  let finger: 'rests' | 'moves' | 'scrolls' = 'rests'
  return (input) => {
    const { x, y, button } = input as Omit<MouseInputEvent, 'button'> & { button?: string }
    switch (input.type) {
      case 'mouseDown':
        held = button === 'left' ? { x, y } : null
        return false
      case 'mouseMove':
        if (button === 'none') held = null
        return held !== null && Math.hypot(x - held.x, y - held.y) > DREW_PX
      case 'mouseUp':
        held = null
        return false
      case 'touchStart':
        finger = 'rests'
        return false
      case 'touchMove':
        if (finger === 'rests') finger = 'moves'
        return false
      case 'touchScrollStarted':
        finger = 'scrolls'
        return false
      case 'touchEnd':
        return finger === 'moves'
      default:
        return false
    }
  }
}

/**
 * Whether a page is one that could rest now: nothing goes on in it that anybody would miss, and its address loads again,
 * for which a site needs the network of this computer.
 */
export function couldRest(contents: WebContents): boolean {
  const url = contents.getURL()
  if (!opensInBrowser(url) || url === 'about:blank' || (!isLocal(url) && !net.isOnline())) return false
  return (
    !contents.isCrashed() && !contents.isLoading() && !contents.isCurrentlyAudible() && !contents.isDevToolsOpened()
  )
}

const isOneOf = (frames: WebFrameMain[], frame: WebFrameMain | null) =>
  frame !== null && frames.some(({ frameTreeNodeId }) => frameTreeNodeId === frame.frameTreeNodeId)

/**
 * Whether something else needs the program of a page: another page, or a frame of one, that Chromium put into the same
 * one, what pages of its site share to work for all of them, or a page that it opened, or that opened it, as long as both
 * are there, like the window of a sign-in, which tells its site once the user is done. Or a service worker of another
 * page runs there, like one that stands in for an API in tests: Chromium starts it in any program of the same site, and
 * all ports of this computer are one site.
 */
export function othersNeed(contents: WebContents, others: WebContents[]): boolean {
  const program = contents.getOSProcessId()
  const site = new URL(contents.getURL()).origin
  const own = contents.mainFrame.framesInSubtree
  const answers = Object.values(contents.session.serviceWorkers.getAllRunning())
    .filter(({ renderProcessId }) => renderProcessId === contents.getProcessId())
    .map(({ scope }) => new URL(scope).origin)
  return (
    contents.getAllSharedWorkers().some(({ url }) => URL.canParse(url) && new URL(url).origin === site) ||
    others.some((other) => {
      if (isOneOf(own, other.opener)) return true
      if (other.isCrashed()) return false
      const frames = other.mainFrame.framesInSubtree
      const needs = ({ osProcessId, origin }: WebFrameMain) => osProcessId === program || answers.includes(origin)
      return isOneOf(frames, contents.opener) || frames.some(needs)
    })
  )
}
