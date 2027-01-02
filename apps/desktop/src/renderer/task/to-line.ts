import { lessMotion } from '../appearance/prefs.ts'
import type { AtEnd } from './at-end.ts'
import type { Side } from './new-part.ts'

/**
 * So much at the top of a chat that was scrolled is too faint to read (fade.module.css), and at its end so much lies under
 * the button that leads to the line, which would cover its word (`WayButton`).
 */
const FAINT = { top: 24, end: 44 }
/** Further than any chat goes. */
const BEYOND = '10000000px'

/**
 * Says on which side of what the user sees of a chat a line of it is, now and whenever that changes. Gives what ends it. Each
 * of the two edges is watched by itself: whoever jumps from one end of the chat to the other goes over the line without
 * seeing it, which is nothing new for one that looks at what is between the edges. It shows once all of it can be read.
 */
export function watchSide(box: HTMLElement, line: HTMLElement, tell: (at: Side) => void): () => void {
  const look = () => {
    const view = box.getBoundingClientRect()
    // Behind a file that is shown in its place the chat has no height.
    if (view.height === 0) return
    const { top, bottom } = line.getBoundingClientRect()
    // At its beginning a chat is not faint.
    const faint = Math.min(FAINT.top, box.scrollTop)
    tell(top < view.top + faint ? 'above' : bottom > view.bottom - FAINT.end ? 'below' : 'shows')
  }
  const both = [`-${FAINT.top}px 0px ${BEYOND} 0px`, `${BEYOND} 0px -${FAINT.end}px 0px`].map((rootMargin) => {
    // When it begins to go over the edge, and when it is there.
    const watch = new IntersectionObserver(look, { root: box, rootMargin, threshold: [0, 1] })
    watch.observe(line)
    return watch
  })
  return () => {
    for (const watch of both) watch.disconnect()
  }
}

/** So far under the top of its box a line comes to rest: below where that fades out. */
const TOP_PX = 40
/** Where less than this would be left under the last words, the end of the chat shows instead, where the line can be read too. */
const LEFT_PX = TOP_PX - FAINT.top
/** From further away than so many heights of the box it is there at once. */
const FAR = 3
/** A line that stands this much beside its place is not there. */
const OFF_PX = 2
/** So long at most a smooth way takes. */
const GOES_MS = 1_200

/**
 * Brings a line of a chat under the top of its box, because the user asked for it. What is far up in a long chat has only a
 * guess for its height until it is near, so the place is looked at once more when it is reached, unless the user moved the
 * chat themselves on the way.
 */
export function bringTo(end: AtEnd, line: HTMLElement): void {
  const box = end.scroller.current
  if (!box) return
  const place = () => box.scrollTop + line.getBoundingClientRect().top - box.getBoundingClientRect().top - TOP_PX
  const far = Math.abs(place() - box.scrollTop) > FAR * box.clientHeight
  const behavior = far || lessMotion() ? 'auto' : 'smooth'
  if (box.scrollHeight - box.clientHeight - place() < LEFT_PX) {
    // Near the end the chat shows that, and goes on with it.
    end.toEnd(behavior)
    return
  }
  end.leave()
  const ended = new AbortController()
  const { signal } = ended
  const over = () => ended.abort()
  for (const moves of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const)
    window.addEventListener(moves, over, { signal, capture: true, passive: true })
  const looks = () => {
    if (!signal.aborted && line.isConnected && Math.abs(place() - box.scrollTop) > OFF_PX)
      box.scrollTo({ top: Math.max(0, place()), behavior: 'auto' })
  }
  box.scrollTo({ top: Math.max(0, place()), behavior })
  if (behavior === 'smooth') {
    box.addEventListener('scrollend', () => requestAnimationFrame(looks), { signal, once: true })
    setTimeout(over, GOES_MS)
    return
  }
  requestAnimationFrame(() => {
    looks()
    requestAnimationFrame(() => {
      looks()
      over()
    })
  })
}
