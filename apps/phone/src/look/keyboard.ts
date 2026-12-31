import { type ComponentRef, type RefObject, useEffect, useState } from 'react'
import { Keyboard, type KeyboardEvent, LayoutAnimation, type View } from 'react-native'

type ViewRef = RefObject<ComponentRef<typeof View> | null>

const IOS = process.env.EXPO_OS === 'ios'

// Back sends the keyboard of Android away and leaves the cursor, and the page would go on as if somebody wrote there.
if (!IOS) Keyboard.addListener('keyboardDidHide', Keyboard.dismiss)

/**
 * How much of a view the keyboard covers, from below. It goes by where the view stands in the window, so it is right
 * under every bar and over every row of tabs, which `KeyboardAvoidingView` does not know.
 */
export function useKeyboard(view: ViewRef): number {
  const [covered, setCovered] = useState(0)
  useEffect(() => {
    const moves = ({ duration, easing }: KeyboardEvent) => {
      if (!IOS || duration < 10) return
      LayoutAnimation.configureNext({
        duration,
        update: { duration, type: LayoutAnimation.Types[easing] ?? 'keyboard' },
      })
    }
    const shown = (event: KeyboardEvent) => {
      view.current?.measureInWindow((_x, top, _width, height) => {
        // On an iPhone with "Prefer Cross-Fade Transitions" a keyboard that goes says that it stands at the top.
        const keyboard = event.endCoordinates.screenY
        moves(event)
        setCovered(keyboard > 0 ? Math.max(0, Math.round(top + height - keyboard)) : 0)
      })
    }
    const gone = (event: KeyboardEvent) => {
      moves(event)
      setCovered(0)
    }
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
