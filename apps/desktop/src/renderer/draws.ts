/**
 * An animation that never ends, like the V of a task in which an agent works, made Chromium draw the whole window at
 * every picture of the screen for as long as it was seen, 120 times a second on a newer Mac, also where it changes only
 * eight times in that second, and `steps()` does not help. With eight agents at work that was a quarter of a core of the
 * computer for a few small marks, and one small icon that turns took as much alone (measured on 2027-01-02, in the
 * Chromium 156 of the app).
 *
 * So such an animation says in its CSS how often it has to be drawn (`--draws`, tokens.css), and this clock moves it: it
 * stands still, and at each of its steps it gets the time that it would have. Between two steps nothing is drawn. All of
 * them step together, so that several cost as much as one. How it looks stays in its CSS alone, and without this clock it
 * plays there as it always did.
 */
interface Drawn {
  /** How long a step takes. */
  every: number
  /** Which of its steps it was at when the clock of the page began, so that each keeps its own beat. */
  first: number
  step: number
}

/** Draws the animations of the page that say how often, from now on. Gives what stops that, and lets them play again. */
export function drawSeldom(page: Document = document): () => void {
  const drawn = new Map<Animation, Drawn>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const draw = () => {
    clearTimeout(timer)
    // Nobody sees the window: the clock goes on when it is seen again.
    if (page.hidden) return
    const now = performance.now()
    let next = Number.POSITIVE_INFINITY
    for (const [animation, one] of drawn) {
      // It is over, like with its element, or because somebody asked for less motion.
      if (animation.playState !== 'paused') {
        drawn.delete(animation)
        continue
      }
      const step = Math.floor(now / one.every)
      // In the middle of the step, where no rounding makes it the one before.
      if (step !== one.step) animation.currentTime = (one.first + step + 0.5) * one.every
      one.step = step
      next = Math.min(next, (step + 1) * one.every - now)
    }
    if (drawn.size > 0) timer = setTimeout(draw, Math.ceil(next))
  }

  const onStart = ({ target, animationName, pseudoElement }: AnimationEvent) => {
    if (!(target instanceof Element) || pseudoElement) return
    const every = Number.parseFloat(getComputedStyle(target).getPropertyValue('--draws')) * 1000
    if (!(every > 0)) return
    const begun = drawn.size
    for (const animation of target.getAnimations()) {
      if ((animation as CSSAnimation).animationName !== animationName || drawn.has(animation)) continue
      if (animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY) continue
      const now = Math.floor(performance.now() / every)
      const first = Math.floor(Number(animation.currentTime ?? 0) / every) - now
      animation.pause()
      drawn.set(animation, { every, first, step: now - 1 })
    }
    if (drawn.size > begun) draw()
  }

  page.addEventListener('animationstart', onStart)
  page.addEventListener('visibilitychange', draw)
  return () => {
    page.removeEventListener('animationstart', onStart)
    page.removeEventListener('visibilitychange', draw)
    clearTimeout(timer)
    for (const animation of drawn.keys()) animation.play()
    drawn.clear()
  }
}
