/**
 * A list that was scrolled and then fits again kept the fade of its top, over its first row and with nothing hidden
 * above it: like the tasks of the sidebar after they were scrolled, when only the unread ones are shown and they are
 * few, as the owner saw on 2026-12-18. The fades of fade.module.css follow the scroll position, without code. A list
 * that is scrolled further than its fade has ended the animation of its top, and an animation that has ended keeps its
 * time. A list that fits has no scroll position to follow any more, so nothing moves that animation again, and its
 * fade stays.
 *
 * The browser does tell that such a list went back to its start. Its animations that follow its scroll position are
 * then played again. Played again in a list that does not scroll, an animation has no time at all, so it sets nothing:
 * no fade at any edge, also not that of the end, whose animation starts with the whole fade. As soon as the list
 * scrolls again, they follow its position as before.
 *
 * Tried in Chromium 156, the one of the app, with a list and with tabs sideways, each scrolled to its very end and
 * then made short enough to fit. Left alone, the fade of the top or the start stayed whole, 40px and 28px. Played
 * again, all four were 0px. With more rows again, both gave the same as a list that was never played again: 0px and
 * the whole fade of the end at the start, 20px after 20px, and the whole fade of the top and none of the end at the end.
 */

/** A timeline that follows the scroll position of `source` along `axis`, as `animation-timeline: scroll(self)` makes it. */
type ScrollTimeline = AnimationTimeline & { source: Element | null; axis: string }

const followsScroll = (timeline: AnimationTimeline | null): timeline is ScrollTimeline =>
  timeline !== null && 'source' in timeline && 'axis' in timeline

/** Whether a list has more in it than it shows, along an axis of a scroll timeline. */
const scrolls = (list: Element, axis: string) =>
  axis === 'inline' || axis === 'x' ? list.scrollWidth > list.clientWidth : list.scrollHeight > list.clientHeight

/**
 * Plays the animations of a list that follow its own scroll position again, along each axis in which it does not
 * scroll any more. Gives whether it played one.
 */
export function fadeAgain(list: Element): boolean {
  let played = false
  for (const animation of list.getAnimations()) {
    const { timeline } = animation
    if (!followsScroll(timeline) || timeline.source !== list || scrolls(list, timeline.axis)) continue
    animation.play()
    played = true
  }
  return played
}

/**
 * Keeps the fades of every list of the page right from now on. A scroll is told only to the list itself, so it is
 * heard on its way down to it. Gives what stops it.
 */
export function keepFadesRight(page: Document = document): () => void {
  const onScroll = (event: Event) => {
    if (event.target instanceof Element) fadeAgain(event.target)
  }
  page.addEventListener('scroll', onScroll, { capture: true, passive: true })
  return () => page.removeEventListener('scroll', onScroll, { capture: true })
}
