import { act } from 'react'
import { afterEach, beforeAll, beforeEach } from 'vitest'

// A layout that only pretends, for the chats in the window of chat-window.ts: 40 letters are a line of 20 px, and what
// stands in a chat stands one below the other. The window hears of it as from a browser, once for each frame (`drawn`).

type Tells = () => void

/** Who hears that one of these parts is higher or lower now. */
const heights = new Map<Element, Set<Tells>>()
/** Who hears that one of these parts came into sight, or went out of it. */
const sights = new Map<Element, Set<Tells>>()
const HIGH = 600
/** How high the box of a chat is. */
let high = HIGH
const tops = new WeakMap<Element, number>()
/** Where a box stood when its last frame was drawn. */
const drew = new WeakMap<Element, number>()

/** Whether a chat scrolls in there. */
export const isBox = (one: Element): boolean => [...one.children].some((child) => child.hasAttribute('data-copy-area'))
const partsOf = (box: Element): Element[] => [...(box.querySelector('[data-copy-area]')?.children ?? [])]
const heightOf = (parts: readonly Element[]): number =>
  parts.reduce((all, { textContent }) => all + 20 * (1 + Math.ceil((textContent ?? '').length / 40)), 0)
const rect = (top: number, height: number): DOMRect =>
  ({ top, height, bottom: top + height, y: top, left: 0, x: 0, right: 600, width: 600 }) as DOMRect

const layout: PropertyDescriptorMap & ThisType<HTMLElement> = {
  clientHeight: {
    get: function () {
      return isBox(this) ? high : 0
    },
  },
  scrollHeight: {
    get: function () {
      return isBox(this) ? heightOf(partsOf(this)) : 0
    },
  },
  scrollTop: {
    get: function () {
      return Math.max(0, Math.min(tops.get(this) ?? 0, this.scrollHeight - this.clientHeight))
    },
    set: function (top: number) {
      tops.set(this, Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight)))
    },
  },
  scrollTo: {
    value: function (to: ScrollToOptions) {
      this.scrollTop = to.top ?? 0
    },
  },
  getBoundingClientRect: {
    value: function () {
      if (isBox(this)) return rect(0, high)
      const box = this.parentElement?.hasAttribute('data-copy-area') ? this.parentElement.parentElement : null
      if (!box) return rect(0, 0)
      const all = partsOf(box)
      return rect(heightOf(all.slice(0, all.indexOf(this))) - box.scrollTop, heightOf([this]))
    },
  },
}

/** What watches parts, and tells of each of them when the next frame is drawn. */
abstract class Watch {
  readonly #of: Map<Element, Set<Tells>>
  readonly #own = new Map<Element, Tells>()
  constructor(of: Map<Element, Set<Tells>>) {
    this.#of = of
  }
  protected abstract tellsOf(part: Element): Tells
  observe(part: Element): void {
    this.unobserve(part)
    const tells = this.tellsOf(part)
    this.#own.set(part, tells)
    this.#of.set(part, (this.#of.get(part) ?? new Set()).add(tells))
  }
  unobserve(part: Element): void {
    const tells = this.#own.get(part)
    if (tells) this.#of.get(part)?.delete(tells)
    this.#own.delete(part)
  }
  disconnect(): void {
    for (const part of [...this.#own.keys()]) this.unobserve(part)
  }
}

class Heights extends Watch {
  readonly #changed: Tells
  constructor(changed: Tells) {
    super(heights)
    this.#changed = changed
  }
  protected override tellsOf(): Tells {
    return this.#changed
  }
}

/**
 * As in a browser it tells only that a part came between its edges or went from there, and never that it jumped over them.
 * With the threshold 1 it tells of its last pixel as well.
 */
class Sights extends Watch {
  readonly #changed: Tells
  readonly #box: Element | null
  readonly #edges: { top: number; bottom: number }
  readonly #ofLast: boolean
  constructor(changed: Tells, { root, rootMargin = '0px 0px 0px 0px', threshold = 0 }: IntersectionObserverInit = {}) {
    super(sights)
    this.#changed = changed
    this.#box = root instanceof Element ? root : null
    this.#ofLast = [threshold].flat().includes(1)
    const [top = 0, , bottom = 0] = rootMargin.split(' ').map(Number.parseFloat)
    this.#edges = { top, bottom }
  }
  protected override tellsOf(part: Element): Tells {
    let was: 'out' | 'partly' | 'in' | null = null
    return () => {
      if (!this.#box || !isBox(this.#box)) return
      const { top, bottom } = part.getBoundingClientRect()
      const [first, last] = [-this.#edges.top, high + this.#edges.bottom]
      const isPartly = bottom >= first && top <= last
      const is = !isPartly ? 'out' : this.#ofLast && (top < first || bottom > last) ? 'partly' : 'in'
      if (is !== was) this.#changed()
      was = is
    }
  }
}

/** Lays out the chats in each test of a file. To be called once at its top, before the window is there. */
export function laysOut(): void {
  beforeAll(() => {
    globalThis.ResizeObserver = Heights as unknown as typeof ResizeObserver
    globalThis.IntersectionObserver = Sights as unknown as typeof IntersectionObserver
  })
  beforeEach(() => {
    high = HIGH
    for (const [name, of] of Object.entries(layout))
      Object.defineProperty(HTMLElement.prototype, name, { ...of, configurable: true })
  })
  afterEach(() => {
    for (const name of Object.keys(layout)) Reflect.deleteProperty(HTMLElement.prototype, name)
  })
}

/** The browser draws a chat: it tells where that was scrolled to, which heights are others, and what came into sight. */
export function drawn(box: HTMLElement): void {
  const tell = (all: Map<Element, Set<Tells>>, of: (part: Element) => boolean) =>
    act(() => {
      for (const [part, told] of [...all]) if (of(part)) for (const tells of [...told]) tells()
    })
  if (drew.get(box) !== box.scrollTop) act(() => void box.dispatchEvent(new Event('scroll')))
  tell(heights, (part) => part === box || part.parentElement === box)
  tell(sights, (part) => box.contains(part))
  drew.set(box, box.scrollTop)
}

/** The box of each chat gets so much lower, as when its composer grows. */
export const lowers = (by: number): void => {
  high -= by
}
