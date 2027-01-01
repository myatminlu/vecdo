import { useCallback, useEffect, useState } from 'react'

/**
 * So long after something came, or after the press before, a press was not meant for what it is on. Some fingers are slow
 * with the second tap of a double one. To read what came, or to think better of what the first tap did, takes longer.
 */
export const SOON = 800

/** For how long something takes. Nobody puts this clock back, as they may that of the phone, after which no press counted. */
export const ticks = (): number => performance.now()

/** So often the clock of `hears` goes on, and by so much at most, however long the phone was busy. */
const STEP = 50
const MOST = 2 * STEP

const clock = { heard: 0, at: 0, until: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined }

function goOn(most: number): void {
  const now = ticks()
  clock.heard += Math.min(now - clock.at, most)
  clock.at = now
}
function step(): void {
  goOn(MOST)
  clock.timer = clock.heard < clock.until ? setTimeout(step, STEP) : undefined
}

/**
 * For how long the app could hear what is pressed. A busy phone hears that late and all at once, so by `ticks` the second
 * tap of a double one may come seconds after the first and look like a new press. This clock stands still for that time. It
 * goes on by steps only as long as somebody may ask how short ago something was, and after that it is as good as `ticks`.
 */
export function hears(): number {
  goOn(clock.timer === undefined ? Number.POSITIVE_INFINITY : MOST)
  clock.until = clock.heard + 2 * SOON
  clock.timer ??= setTimeout(step, STEP)
  return clock.heard
}

/**
 * Says of each press whether it is a new one, and not the second tap of the one before. That comes before the page knows
 * what the first has done, and would do it once more, or it lands on what took its place. It has to hear of every press:
 * whoever goes on tapping means no more than the first of them.
 */
export function firstTaps(): () => boolean {
  let last = Number.NEGATIVE_INFINITY
  return () => {
    const now = hears()
    const isFirst = now - last >= SOON
    last = now
    return isFirst
  }
}

/**
 * For a place where one button takes that of another, like "Go on" that of "Stop", or where something comes by itself. A
 * press there is meant when it is a new one and the user can have seen what it is on. One that came too early for that holds
 * up none after it: whoever taps and taps to stop something is heard. So is who pressed "Go on" by mistake and then taps
 * "Stop" as fast as they can: what only `stops` something counts in such a row of taps too, but later, so that a few taps
 * too many on "Go on" do not stop it again.
 */
export function place() {
  let last = Number.NEGATIVE_INFINITY
  let now: { what: string | undefined; at: number } | null = null
  return {
    came(what?: string): void {
      now = { what, at: hears() }
    },
    isMeant(what?: string, kind?: 'stops'): boolean {
      const at = hears()
      const again = at - last < SOON
      const stood = now !== null && now.what === what ? at - now.at : 0
      if (!again && stood < SOON) return false
      last = at
      return !again || (kind === 'stops' && stood >= 2 * SOON)
    },
  }
}

/** The same in a page. `what`: what stands there now, where that changes while the page is there. */
export function useMeant(what?: string): (kind?: 'stops') => boolean {
  const [here] = useState(place)
  useEffect(() => here.came(what), [here, what])
  return useCallback((kind) => here.isMeant(what, kind), [here, what])
}
