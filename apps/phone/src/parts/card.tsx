import type { StyleProp, ViewStyle } from 'react-native'
import { View } from 'react-native'
import { useLook } from '@/look/look'
import { Tap, type TapProps } from './tap'

const ROUND = 22

interface CardProps extends Omit<TapProps, 'children'> {
  /** It waits for the user. */
  tint?: boolean
  style?: StyleProp<ViewStyle>
  children: React.ReactNode
}

/** What belongs together on a page. Where it opens something, all of it is pressed. */
export function Card({ tint = false, style, children, onPress, ...rest }: CardProps) {
  const look = useLook()
  const shape: ViewStyle = {
    backgroundColor: tint ? look.tint : look.card,
    borderRadius: ROUND,
    borderCurve: 'continuous',
  }
  if (!onPress) return <View style={[shape, style]}>{children}</View>
  return (
    <Tap {...rest} onPress={onPress} style={[shape, style]}>
      {children}
    </Tap>
  )
}

/** A thin line between two rows, from where their words begin. */
export function Line({ from = 0 }: { from?: number }) {
  return <View style={{ height: 0.5, marginLeft: from, backgroundColor: useLook().line }} />
}
