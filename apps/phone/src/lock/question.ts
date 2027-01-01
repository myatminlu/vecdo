import { Alert, type AlertButton, AppState } from 'react-native'
import { kept } from '@/data/kept'
import { firstTaps, hears, SOON } from '@/look/meant'
import { shield } from '@/parts/shield'
import { since } from './ask'
import { isLocked } from './when'

const IOS = process.env.EXPO_OS === 'ios'

/**
 * Whether Vecdo is closed now. A question or a menu of the system stands over the whole app, also over the page that
 * closes it, so whatever they do asks here first. Out of sight it counts as closed: nobody knows yet for how long.
 */
export const isClosed = (): boolean =>
  kept().lock && (AppState.currentState === 'background' || isLocked(since, Date.now()))

interface Question {
  title: string
  why: string
  cancel: string
  yes: string
  /** Whether a yes takes something away. */
  severe?: boolean
  /** Whether it only stops something. Who is in a hurry with that is heard as soon as they can have read the question. */
  stops?: boolean
  act: () => void
}

const isFirst = firstTaps()

/** A question of the system, whose yes counts only while Vecdo is open. */
export function ask({ title, why, cancel, yes, severe = true, stops = false, act }: Question): void {
  // An iPhone would put a second one over the first.
  if (!isFirst()) return
  // It takes a moment until it is there. Who presses where its answer will be means nothing on the page that is there yet.
  shield()
  const first = hears()
  const show = () => {
    const since = hears()
    // The second tap of a double one was for the button that asks. Here it would be an answer, or on Android, beside the
    // question, a no to it, before anybody has read that.
    const read = (then?: () => void, from = since) => {
      return () => (hears() - from < SOON ? show() : then?.())
    }
    // A press that came too early brings the question anew. Whoever taps and taps to stop something has read it by then.
    const onYes = read(() => isClosed() || act(), stops ? first : since)
    const buttons: AlertButton[] = [
      { text: cancel, style: 'cancel', onPress: read() },
      { text: yes, style: severe ? 'destructive' : 'default', onPress: onYes },
    ]
    // On Android going back is a no to it, as everywhere.
    Alert.alert(title, why, buttons, { cancelable: true, onDismiss: read() })
  }
  show()
}

interface Notice {
  title: string
  why: string
  /** Whether it is on the screen. */
  stands: boolean
}
/** What the user did not press away yet. */
const unread = new Set<Notice>()

/** Tells the user what they have to know. While Vecdo is closed it waits, and it comes again until they pressed it away. */
export function tell(title: string, why: string): void {
  unread.add({ title, why, stands: false })
  tellUnread()
}
/** For each time that Vecdo is open again. */
export function tellUnread(): void {
  if (isClosed()) return
  for (const notice of unread) {
    if (notice.stands) continue
    notice.stands = true
    const since = hears()
    const onPress = () => {
      // A press that was meant for what stood there before it read nothing.
      if (hears() - since < SOON) notice.stands = false
      else unread.delete(notice)
      tellUnread()
    }
    const onDismiss = () => {
      // Android has only one at a time. When another one takes its place, it comes again after that.
      notice.stands = false
    }
    Alert.alert(notice.title, notice.why, [{ text: 'OK', onPress }], { onDismiss })
  }
}
/** An iPhone closes all that stands over the app before the app is closed itself (`closeQuestions`), also what only tells. */
export function wereClosed(): void {
  if (IOS) for (const notice of unread) notice.stands = false
}
