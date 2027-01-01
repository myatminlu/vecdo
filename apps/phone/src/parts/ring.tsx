import { useEffect, useRef } from 'react'
import { Animated, Easing } from 'react-native'
import Svg, { Circle } from 'react-native-svg'

const Round = Animated.createAnimatedComponent(Circle)
const WAY = 2 * Math.PI * 10

/** How much time is left, as a ring that goes away. */
export function Ring({ ms, colour, size = 26 }: { ms: number; colour: string; size?: number }) {
  const gone = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const going = Animated.timing(gone, { toValue: 1, duration: ms, easing: Easing.linear, useNativeDriver: false })
    going.start()
    return () => going.stop()
  }, [gone, ms])
  const line = { cx: 13, cy: 13, r: 10, fill: 'none', stroke: colour, strokeWidth: 3 }
  return (
    <Svg width={size} height={size} viewBox="0 0 26 26" accessibilityElementsHidden importantForAccessibility="no">
      <Circle {...line} strokeOpacity={0.28} />
      <Round
        {...line}
        strokeLinecap="round"
        strokeDasharray={[WAY, WAY]}
        strokeDashoffset={gone.interpolate({ inputRange: [0, 1], outputRange: [0, WAY] })}
        transform="rotate(-90 13 13)"
      />
    </Svg>
  )
}
