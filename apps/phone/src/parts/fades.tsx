import { type ReactNode, useEffect, useRef } from 'react'
import { Animated, type StyleProp, type ViewStyle } from 'react-native'

interface FadesProps {
  /** How much light it gets, from 0 to 1. */
  to: number
  style?: StyleProp<ViewStyle>
  children: ReactNode
}

/** What gets less light and more again, and does not jump there. */
export function Fades({ to, style, children }: FadesProps) {
  const light = useRef(new Animated.Value(to)).current
  useEffect(() => {
    Animated.timing(light, { toValue: to, duration: 200, useNativeDriver: true }).start()
  }, [to, light])
  return (
    <Animated.View pointerEvents={to === 0 ? 'none' : 'auto'} style={[style, { opacity: light }]}>
      {children}
    </Animated.View>
  )
}
