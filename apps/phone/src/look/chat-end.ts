/** How a page stands, as the phone says it: how high all of it is, how much of that is seen, and how far it was moved. */
export interface Stands {
  all: number
  seen: number
  at: number
}

/** Sends a page to its end as the app knows it, and says where that is. `from`: it is only sent on from there, and not back. */
type ToEnd = (glides: boolean, from?: number) => number

/**
 * So near its end the user still sees what was said last, and needs no way back there until something comes. And where no
 * finger was on it, the phone itself moved a page back by so little, like for its bars.
 */
const NEAR = 60
/** Every keyboard is higher than this, and nothing else that goes at once. */
const KEYBOARD = 120
/** The app and the phone round a place in their own way, and differ by less than this. */
const SAME = 1
/** Less than one point of any screen. */
const NOTHING = 0.1
/** So soon it is looked whether the page has arrived, then after twice as long each time, and after this for the last time. */
const [SOON, LAST] = [20, 2560]
/** By then a page that glides is mostly there: Android takes a quarter of a second for it, and an iPhone not much longer. */
const GLIDES = 400
/** So often a page that glides is sent there again. */
const TRIES = 5

/**
 * Keeps a chat at its end until the user moves it back, however little: then nobody moves it but they, as the owner asked on
 * 2027-01-01. It goes on with its end again once they go there, press what leads there or write something. With each
 * message the end is farther away, and the page has yet to go there: that it is not there says nothing of where they read.
 *
 * `late`: for Android, where React Native does what a page is told before it draws what has grown. So the page stops where
 * the end was before, and nobody hears of it. It is sent there again until the phone itself says that it has arrived.
 *
 * `begun`: not on a page that is more than a chat. It is left alone until the user does something there.
 */
export function chatEnd(late: boolean, begun = true) {
  let stays = begun
  /** Whether the user had their finger on it since they last asked for its end. */
  let byHand = false
  /** Whether something was said since they went up. */
  let hasNew = false
  // A page of the iPhone begins above its bars, and until it has moved nobody says where that is.
  let said: Stands = { all: 0, seen: 0, at: late ? 0 : Number.NEGATIVE_INFINITY }
  let again: ReturnType<typeof setTimeout> | undefined
  /** While it glides. */
  let way: ReturnType<typeof setTimeout> | undefined
  /** Where the page was sent, as long as it may still be on its way. */
  let sent: number[] = []
  const rest = (): void => {
    clearTimeout(again)
    clearTimeout(way)
    way = undefined
    sent = []
  }
  const look = (toEnd: () => number, end: number, wait: number): void => {
    again = setTimeout(() => {
      if (late && Math.abs(said.at - end) > SAME) toEnd()
      if (wait < LAST) look(toEnd, end, 2 * wait)
      else sent = []
    }, wait)
  }
  /** Something came or went, or the page is shown. `toEnd` sends it to its end as the app knows it, and says where that is. */
  const changed = (toEnd: () => number): void => {
    if (!stays || way) return
    clearTimeout(again)
    const end = toEnd()
    sent = [...sent.slice(-9), end]
    look(toEnd, end, SOON)
  }
  const glide = (toEnd: ToEnd, tries: number): void => {
    // A phone goes back by itself when the end comes nearer. Sent there as well, it would still go back once more has come.
    const end = toEnd(true, said.at)
    way = setTimeout(() => {
      // A busy Android may have yet to begin.
      if (late && tries > 0 && Math.abs(said.at - end) > SAME) return glide(toEnd, tries - 1)
      way = undefined
      changed(() => toEnd(false))
    }, GLIDES)
  }
  /** From now on it stays at its end again. */
  const wanted = (): void => {
    begun = stays = true
    byHand = hasNew = false
  }
  return {
    changed,
    wanted,
    /** Something was said. Who went up before that is told of it, however near its end they are. */
    came(): void {
      hasNew = !stays
    },
    /**
     * It goes to its end so that the user sees it go, for what they do themselves, and stays there from now on. Until it has
     * arrived it is told nothing else: Android goes on with a way that it has begun whatever it hears meanwhile, and would
     * pull the page back to where the end was then.
     */
    glides(toEnd: ToEnd): void {
      clearTimeout(again)
      clearTimeout(way)
      wanted()
      glide(toEnd, TRIES)
    },
    /** The page was moved. Says whether it still stays at its end. `bySystem`: this one means nothing. */
    moved(now: Stands, bySystem = false): boolean {
      const left = now.all - now.seen - now.at
      // When something goes, like the keyboard, the end comes nearer, and the page goes back to it: by itself, or because it
      // was sent there, and then maybe before the phone has drawn that.
      const isSent = left <= SAME || sent.some((end) => Math.abs(end - now.at) <= SAME)
      const isBack = !isSent && said.seen > 0 && said.at - now.at > NOTHING && (byHand || left >= NEAR)
      // The end also comes to who went up a little, when something small goes, and they did not go there. But who moves a page
      // with the keyboard there lets that go, and sees its end then.
      const isTheirs = now.at > said.at || said.all - now.all > KEYBOARD
      said = now
      if (bySystem) return stays
      if (isBack) rest()
      if (left <= SAME) {
        hasNew = false
        if (isTheirs) stays = begun
      } else if (isBack) stays = false
      return stays
    },
    /** Whether the user reads further up and needs a way back to its end, which is there now. */
    needsWay: (end: number): boolean => !stays && (hasNew || end - said.at >= NEAR),
    /** The user has their finger on it and moves it. Where it glides, they stop it there. */
    begins(): void {
      begun = byHand = true
      if (!way) return
      rest()
      stays = false
    },
    gone: rest,
  }
}
