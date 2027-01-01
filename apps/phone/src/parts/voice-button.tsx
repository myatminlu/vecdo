import { useEffect, useRef } from 'react'
import { Animated, View } from 'react-native'
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboard } from '@/look/keyboard'
import { useLook } from '@/look/look'
import { Sign } from './sign'
import { Tap } from './tap'

const IOS = process.env.EXPO_OS === 'ios'
const RING = 5
/** On the iPhone a circle that stands out of the glass of its bar, on Android a shape of Material 3 that fits into it. */
const SHAPE = IOS ? { width: 70, height: 70, borderRadius: 35 } : { width: 64, height: 56, borderRadius: 28 }

/**
 * The big button in the middle of the bar of the tabs, from everywhere to the bot. No system has room for one in its bar, so
 * this is drawn over a tab that opens nothing. Whoever hears the screen finds that one, which says and does the same.
 */
export function VoiceButton({ end, under, onPress }: { end: number | null; under: boolean; onPress: () => void }) {
  const look = useLook()
  const { height } = useSafeAreaFrame()
  const { bottom } = useSafeAreaInsets()
  const writes = useKeyboard() > 0
  // The sheets and the keyboard of the iPhone are of glass, and the colour of the button would shine through both. It only
  // gets dark there and stays in its place: one that came anew when the keyboard goes would be bright below a sheet.
  const dark = IOS && (under || writes)
  const light = useRef(new Animated.Value(1)).current
  useEffect(() => {
    Animated.timing(light, { toValue: dark ? 0 : 1, duration: 150, useNativeDriver: true }).start()
  }, [light, dark])
  // The bar of Android begins where the pages end. For a moment at first it leaves no room for the buttons of the phone.
  const isThere = end !== null && height - end - bottom >= SHAPE.height + 8
  // The one of the iPhone floats at one height over the end of the screen.
  const place = IOS
    ? { bottom: Math.max(bottom - 13, 4) - RING }
    : isThere && { top: end, bottom, justifyContent: 'center' as const }
  if (!place || (writes && !IOS)) return null
  return (
    <Animated.View
      pointerEvents={dark ? 'none' : 'box-none'}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', left: 0, right: 0, alignItems: 'center', opacity: light, ...place }}
    >
      <View style={IOS && { padding: RING, borderRadius: SHAPE.borderRadius + RING, backgroundColor: look.ground }}>
        <Tap
          onPress={onPress}
          style={{ ...SHAPE, alignItems: 'center', justifyContent: 'center', backgroundColor: look.ember }}
        >
          <Sign name="mic" size={IOS ? 29 : 26} colour={look.onEmber} />
        </Tap>
      </View>
    </Animated.View>
  )
}
