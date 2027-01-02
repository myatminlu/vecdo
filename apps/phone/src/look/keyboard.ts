import { type ComponentRef, type RefObject, useEffect, useState } from 'react'
import { Dimensions, Keyboard, type KeyboardEvent, LayoutAnimation, type View } from 'react-native'

type ViewRef = RefObject<ComponentRef<typeof View> | null>

const IOS = process.env.EXPO_OS === 'ios'

// Back sends the keyboard of Android away and leaves the cursor, and the page would go on as if somebody wrote there.
if (!IOS) Keyboard.addListener('keyboardDidHide', Keyboard.dismiss)

/**
 * How much the keyboard covers, from below. On the iPhone every page and every sheet ends where the screen does, and what
 * a view in a sheet says of its place counts from the top of the sheet. On Android a page ends above the bar of the tabs,
 * which `KeyboardAvoidingView` does not know, so there it goes by where `view` stands, and is nothing without one.
 */
export function useKeyboard(view?: ViewRef): number {
  const [covered, setCovered] = useState(0)
  useEffect(() => {
    const covers = (event: KeyboardEvent, end: number) => {
      const { duration, easing, endCoordinates } = event
      if (IOS && duration >= 10) {
        LayoutAnimation.configureNext({
          duration,
          update: { duration, type: LayoutAnimation.Types[easing] ?? 'keyboard' },
        })
      }
      // On an iPhone with "Prefer Cross-Fade Transitions" a keyboard that goes says that it stands at the top.
      const from = endCoordinates.screenY
      setCovered(from > 0 ? Math.max(0, Math.round(end - from)) : 0)
    }
    const shown = (event: KeyboardEvent) => {
      if (IOS) covers(event, Dimensions.get('window').height)
      else view?.current?.measureInWindow((_x, top, _width, height) => covers(event, top + height))
    }
    const gone = (event: KeyboardEvent) => covers(event, 0)
    const heard = [
      Keyboard.addListener(IOS ? 'keyboardWillShow' : 'keyboardDidShow', shown),
      Keyboard.addListener(IOS ? 'keyboardWillHide' : 'keyboardDidHide', gone),
    ]
    return () => {
      for (const one of heard) one.remove()
    }
  }, [view])
  return covered
}
