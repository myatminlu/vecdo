import { type RefCallback, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

/**
 * A box shows its end while no more than this is below it: where a screen has parts of a pixel, its end is not told more
 * exactly than that. Whoever went up further reads there.
 */
const END_PX = 2
/** Further up than this, the way back to the end shows also when nothing came since. */
const FAR_PX = 160
/** A box that goes up with a wheel or a key has moved by then, and the next frame tells it. */
const GOES_MS = 200

const belowOf = ({ scrollHeight, scrollTop, clientHeight }: HTMLElement): number =>
  scrollHeight - scrollTop - clientHeight

/** The keys that move what the user reads, and whether they go up in it. */
const KEYS = new Map([
  ...['PageUp', 'Home', 'ArrowUp'].map((key) => [key, true] as const),
  ...['PageDown', 'End', 'ArrowDown'].map((key) => [key, false] as const),
])

/** Whether a key goes up in what the user reads, or down. `null`: neither, like in a field, where it moves the cursor. */
function goesUp({ key, shiftKey, target }: KeyboardEvent): boolean | null {
  if (target instanceof Element && target.closest('input, textarea, [contenteditable]')) return null
  return key === ' ' && shiftKey ? true : (KEYS.get(key) ?? null)
}

/** Whether the user has words in there selected. */
function hasSelected(box: HTMLElement): boolean {
  const selection = document.getSelection()
  return selection !== null && !selection.isCollapsed && box.contains(selection.anchorNode)
}

/** That the user reads further up, where nothing moves the chat but they. */
export interface Up {
  /** How far the end is: with `far` the way back shows also when nothing came since. Or it `shows`, as something got lower. */
  end: 'far' | 'near' | 'shows'
  /** The last block that was there when it last showed. */
  since: string | undefined
}

/**
 * Where a chat is shown, as the owner asked on 2027-01-01, because one that went down with each new line could not be
 * read while an agent writes. At its end it goes on with all that makes it higher, like new words, a picture that is there
 * later or a line that opens, and with what makes its box lower, like a message of many lines under it. Once the user
 * goes up, however little, nothing but they moves it any more. It follows again when they come down to the end
 * themselves, press the way back to it or send something.
 */
export class AtEnd {
  /** The box that scrolls. */
  readonly scroller: { current: HTMLElement | null } = { current: null }
  #follows = true
  /** How high the box was and where it stood when it was last looked at. */
  #height: number | null = null
  #top = 0
  /** The last block that was there when the end last showed. */
  #since: string | undefined
  #up: Up | null = null
  /** Whether the box is left alone, because the user has just begun to go up in it: to go to the end would end that. */
  #waits = false
  /** Ends that. */
  #goesOn = { timer: 0, frame: 0 }
  /** Where the end was when the user went down: it goes on while they are on their way to it. */
  #goal: number | null = null
  /** How often the user moved the chat. */
  #moves = 0
  /** How often they did something with it: began to move it, pressed or typed in it, or asked for a place of it. */
  #does = 0
  readonly #last: () => string | undefined
  readonly #onUp: (up: Up | null) => void

  /** `last`: the last block of the chat now. `onUp` hears when the user went up, how far, and when they are back. */
  constructor(last: () => string | undefined, onUp: (up: Up | null) => void) {
    this.#last = last
    this.#onUp = onUp
  }

  /** Whether it goes on to the end with what comes. */
  get follows(): boolean {
    return this.#follows
  }

  /** Given to the box. */
  readonly box: RefCallback<HTMLElement> = (box) => {
    if (!box) return
    this.scroller.current = box
    const watching = new ResizeObserver(() => {
      this.#height = box.clientHeight
      this.look()
    })
    // All that stands in it too: a picture that is there only now makes it higher, and nothing else tells of that.
    const watch = () => {
      for (const part of [box, ...box.children]) watching.observe(part)
    }
    const parts = new MutationObserver(watch)
    parts.observe(box, { childList: true })
    watch()
    const turned = ({ deltaY }: WheelEvent) => {
      if (deltaY !== 0) this.#goes(deltaY < 0)
    }
    const typed = (event: KeyboardEvent) => {
      if (event.target instanceof Node && box.contains(event.target)) this.#does++
      const up = goesUp(event)
      if (up !== null) this.#goes(up)
    }
    const pressed = ({ target }: PointerEvent) => {
      this.#does++
      this.#goal = null
      // Its scroll bar: what stands in the box is pressed for something else.
      if (target === box) this.#wait()
    }
    box.addEventListener('wheel', turned, { passive: true })
    box.addEventListener('pointerdown', pressed)
    // After a click into the chat the keys go to the page, which moves what was clicked.
    window.addEventListener('keydown', typed, true)
    return () => {
      watching.disconnect()
      parts.disconnect()
      this.#go()
      box.removeEventListener('wheel', turned)
      box.removeEventListener('pointerdown', pressed)
      window.removeEventListener('keydown', typed, true)
      this.scroller.current = null
      this.#height = null
    }
  }

  /** Hears each scroll of the box, and says whether it was one of the user or of what they pressed. */
  scrolled({ isTrusted }: { isTrusted: boolean }): boolean {
    const box = this.#shown()
    if (!box) return false
    const [before, top] = [this.#top, box.scrollTop]
    this.#top = top
    // One that comes with another height only shows the same place in another box.
    const moved = this.#height === null || this.#height === box.clientHeight
    const shows = belowOf(box) <= END_PX
    // Where something got lower the end shows as well, and nobody went to it.
    if (moved && top > before && (shows || (this.#goal !== null && Math.abs(top - this.#goal) <= END_PX))) {
      this.#follows = true
      if (!shows) this.look()
    } else if (moved && !shows && (top < before || !isTrusted)) {
      this.#moves++
      this.#follows = false
    }
    this.#tell()
    return moved
  }

  /**
   * Something came in, or something in the chat got another height: shows the end, or what the user reads further up. Where
   * they have words of it selected it stays too, as if they had gone up: these would else go from under the mouse. Says
   * whether the end shows.
   */
  look(): boolean {
    const box = this.#shown()
    if (!box) return this.#follows
    if (this.#waits) return false
    if (this.#follows && hasSelected(box)) this.#follows = belowOf(box) <= END_PX
    else if (this.#follows) {
      box.scrollTop = box.scrollHeight
      this.#top = box.scrollTop
    }
    this.#tell()
    return this.#follows
  }

  /** The user asked for the end, like with a message that they send: what comes next shows it, and it follows that. */
  follow(): void {
    this.#does++
    const box = this.scroller.current
    // They are done with these words, which would keep it where they are.
    if (box && hasSelected(box)) document.getSelection()?.removeAllRanges()
    this.#go()
    this.#set(true)
  }

  /** What the user asked for is further up: nothing moves it from there. */
  leave(): void {
    this.#does++
    this.#goal = null
    this.#set(false)
  }

  /** They do not go there after all. A chat that still shows its end goes on with what comes, as before they asked. */
  stay(): void {
    const box = this.#shown()
    if (box && belowOf(box) <= END_PX) this.#set(true)
  }

  /** Goes to the end, as the user asked. */
  toEnd(behavior: ScrollBehavior): void {
    this.follow()
    const box = this.scroller.current
    box?.scrollTo({ top: box.scrollHeight, behavior })
  }

  /** For what takes a while to be sent, to be called at the press: what it gives shows the end, unless they moved since. */
  sending(): () => void {
    const moves = this.#moves
    return () => {
      if (moves !== this.#moves) return
      this.follow()
      this.look()
    }
  }

  /**
   * For a place that the user asked for and that takes a while to be there, to be called at the press: what it gives says
   * whether they have left the chat alone since. Else nothing takes them from where they are.
   */
  leftAlone(): () => boolean {
    const does = this.#does
    return () => does === this.#does
  }

  /** The box, while it is on the screen: behind a file that is shown in its place it has no height, and so no end. */
  #shown(): HTMLElement | null {
    const box = this.scroller.current
    return box && box.scrollHeight > 0 ? box : null
  }

  /** The user moves the box, which has not moved yet. */
  #goes(up: boolean): void {
    const box = this.#shown()
    if (!box) return
    this.#does++
    this.#moves++
    this.#goal = up ? null : box.scrollHeight - box.clientHeight
    if (up) this.#wait()
    // What got lower can show the end by itself, and then nothing moves for who wants to go there.
    else if (belowOf(box) <= END_PX) this.#set(true)
  }

  /** Leaves the box alone for a moment, and looks then whether it is to go to the end. */
  #wait(): void {
    this.#go()
    this.#waits = true
    // A busy window hears late that it has moved, but always before its next frame.
    this.#goesOn.timer = window.setTimeout(() => {
      this.#goesOn.frame = requestAnimationFrame(() => {
        this.#waits = false
        this.look()
      })
    }, GOES_MS)
  }

  #go(): void {
    clearTimeout(this.#goesOn.timer)
    cancelAnimationFrame(this.#goesOn.frame)
    this.#waits = false
  }

  #set(follows: boolean): void {
    this.#follows = follows
    this.#tell()
  }

  #tell(): void {
    const box = this.#shown()
    if (!box) return
    const below = belowOf(box)
    const end = below > FAR_PX ? 'far' : below > END_PX ? 'near' : 'shows'
    if (end === 'shows') this.#since = this.#last()
    const up = this.#follows ? null : ({ end, since: this.#since } satisfies Up)
    if (up?.end === this.#up?.end && up?.since === this.#up?.since) return
    this.#up = up
    this.#onUp(up)
  }
}

/** Keeps a box where its user wants it, see `AtEnd`. `last`: the last block in it. `up`: that they read further up. */
export function useAtEnd(last?: string): { end: AtEnd; up: Up | null } {
  const [up, setUp] = useState<Up | null>(null)
  const now = useRef(last)
  // Before what the page does with a new block, which shows it.
  useLayoutEffect(() => {
    now.current = last
  }, [last])
  const [end] = useState(() => new AtEnd(() => now.current, setUp))
  return { end, up }
}

/**
 * Whether the way back to the end shows: that is far, something came since, or an agent works there, whose next words the
 * user would not see. `fresh`: how many blocks came.
 */
export const wayBackShows = (up: Up | null, fresh: number, works: boolean): boolean =>
  up !== null && (up.end === 'far' || fresh > 0 || (works && up.end === 'near'))

/** So far from the edges of a box, where it fades out, what was opened in it comes to rest. */
const EDGE_PX = 40

/**
 * Opens or folds what stands behind a line, and shows what was opened: at the end of its box it would be under the edge of
 * that, as if the press had done nothing. `whole`: the line with what it opens. All of that comes into sight where there is
 * room for it, and else its beginning, and what the user sees moves no further than that needs. A chat is told where it is
 * now also when nothing moved: it may have shown its end, and would go on to the end of what was opened.
 */
export function openInPlace(whole: HTMLElement | null, open: boolean, change: (open: boolean) => void): void {
  flushSync(() => change(open))
  let box = open ? (whole?.parentElement ?? null) : null
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (!box || !whole) return
  const view = box.getBoundingClientRect()
  const { top, bottom, height } = whole.getBoundingClientRect()
  const above = top - (view.top + EDGE_PX)
  const below = bottom - (view.bottom - EDGE_PX)
  if (height > view.height - 2 * EDGE_PX || above < 0) box.scrollTop += above
  else if (below > 0) box.scrollTop += below
  box.dispatchEvent(new Event('scroll'))
}
