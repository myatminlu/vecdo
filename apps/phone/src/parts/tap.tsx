import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native'
import { useLook } from '@/look/look'

const ANDROID = process.env.EXPO_OS === 'android'

export interface TapProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>
}

/** What a finger presses, with the answer of each system: a ripple on Android, less colour on the iPhone. */
export function Tap({ style, disabled, ...rest }: TapProps) {
  const look = useLook()
  return (
    <Pressable
      accessibilityRole="button"
      android_ripple={{ color: look.dark ? '#ffffff2e' : '#0000001f', foreground: true }}
      disabled={disabled}
      {...rest}
      style={({ pressed }) => [
        style,
        // The ripple goes as far as the shape of what is pressed.
        ANDROID && { overflow: 'hidden' },
        disabled ? { opacity: 0.4 } : pressed && !ANDROID && { opacity: 0.55 },
      ]}
    />
  )
}
