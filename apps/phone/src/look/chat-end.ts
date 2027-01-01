/** How a page stands, as the phone says it: how high all of it is, how much of that is seen, and how far it was moved. */
export interface Stands {
  all: number
  seen: number
  at: number
}

/** Nearer than this is the end. */
const NEAR = 60
/** The app and the phone round a place in their own way, and differ by less than this. */
const SAME = 1
/** Less than one point of any screen. */
const NOTHING = 0.1
/** So soon it is looked whether the page has arrived, then after twice as long each time, and after this for the last time. */
const [SOON, LAST] = [20, 2560]

/**
 * Keeps a chat at its end until the user moves it back. With each message the end is farther away, and the page has yet to
 * go there: that it is not there says nothing of where the user reads.
 *
 * `late`: for Android, where React Native does what a page is told before it draws what has grown. The page then stops where
 * the end was before, and nobody hears of it. So it is sent there again until the phone itself says that it has arrived.
 */
export function chatEnd(late: boolean) {
  let stays = true
  let said: Stands = { all: 0, seen: 0, at: 0 }
  let again: ReturnType<typeof setTimeout> | undefined
  /** Where the page was sent, as long as it may still be on its way. */
  let sent: number[] = []
  const rest = (): void => {
    clearTimeout(again)
    sent = []
  }
  const look = (toEnd: () => number, end: number, wait: number): void => {
    again = setTimeout(() => {
      if (Math.abs(said.at - end) > SAME) toEnd()
      if (wait < LAST) look(toEnd, end, 2 * wait)
      else sent = []
    }, wait)
  }
  return {
    /** Something came or went, or the page is shown. `toEnd` sends it to its end as the app knows it, and says where that is. */
    changed(toEnd: () => number): void {
      clearTimeout(again)
      if (!stays) return
      const end = toEnd()
      if (!late) return
      sent = [...sent.slice(-9), end]
      look(toEnd, end, SOON)
    },
    /** The page was moved. Says whether it still stays at its end. `bySystem`: this one means nothing. */
    moved(now: Stands, bySystem = false): boolean {
      const left = now.all - now.seen - now.at
      // When something goes, like the keyboard, the end comes nearer, and the page goes back to it: by itself, or because it
      // was sent there, and then maybe before the phone has drawn that.
      const isSent = left <= SAME || sent.some((end) => Math.abs(end - now.at) <= SAME)
      const isBack = !isSent && said.seen > 0 && said.at - now.at > NOTHING
      said = now
      if (bySystem) return stays
      if (isBack) rest()
      if (left < NEAR) stays = true
      else if (isBack) stays = false
      return stays
    },
    /** From now on it stays at its end again. */
    wanted(): void {
      stays = true
    },
    gone: rest,
  }
}
