import { useEffect, useRef } from 'react'
import { Animated, Easing, View, type ViewStyle } from 'react-native'
import type { StageIs } from '@/data/world'
import { useLook } from '@/look/look'
import { useStill } from '@/look/still'
import { BLOCKS, GAPS } from './blocks'

/** The ember of a V that is done, by the row in which a block stands. */
const EMBER: Record<number, string> = {
  0: 'linear-gradient(#ffb25e, #ff8f46)',
  30: 'linear-gradient(#ff8340, #fb6229)',
  60: 'linear-gradient(#f2502a, #e2391a)',
}
const DONE: readonly StageIs[] = ['done', 'done', 'done', 'done', 'done']

/** The small block in the one that is worked on, which beats. */
function Beats({ size, colour }: { size: number; colour: string }) {
  const still = useStill()
  const beat = useRef(new Animated.Value(1)).current
  useEffect(() => {
    if (still) return beat.setValue(1)
    const half = { duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false }
    const beating = Animated.loop(
      Animated.sequence([
        Animated.timing(beat, { toValue: 0.25, ...half }),
        Animated.timing(beat, { toValue: 1, ...half }),
      ]),
    )
    beating.start()
    return () => beating.stop()
  }, [beat, still])
  return (
    <Animated.View
      style={{ width: size, height: size, borderRadius: size * 0.2, backgroundColor: colour, opacity: beat }}
    />
  )
}

/**
 * The V of Vecdo as the way of a task: each block is one stage, from the upper left over the point to the upper right.
 * Whoever hears the screen gets the same in words from what stands around it.
 */
export function V({
  stages = DONE,
  size,
  gaps = false,
}: {
  stages?: readonly StageIs[]
  size: number
  gaps?: boolean
}) {
  const look = useLook()
  const one = size / 83
  const side = one * 23
  const finished = stages.every((is) => is === 'done' || is === 'skipped')
  const place = ([x, y]: readonly [number, number]): ViewStyle => ({
    position: 'absolute',
    ...{ left: x * one, top: y * one, width: side, height: side, borderRadius: side * 0.2 },
  })
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {gaps &&
        GAPS.map((gap) => (
          <View key={gap.join()} style={[place(gap), { backgroundColor: look.text, opacity: 0.04 }]} />
        ))}
      {BLOCKS.map((block, n) => {
        const is = stages[n] ?? 'open'
        // A new block for each state: on Android a view that gets its colour later has no round corners.
        const key = [...block, is, finished].join()
        if (is === 'skipped') {
          return (
            <View key={key} style={[place(block), { borderWidth: Math.max(1, one * 2), borderColor: look.line }]} />
          )
        }
        if (finished) return <View key={key} style={[place(block), { backgroundImage: EMBER[block[1]] }]} />
        if (is === 'now') {
          return (
            <View key={key} style={[place(block), { alignItems: 'center', justifyContent: 'center' }]}>
              <View style={[place([0, 0]), { backgroundColor: look.text, opacity: 0.3 }]} />
              <Beats size={one * 13} colour={look.text} />
            </View>
          )
        }
        const colour = is === 'asks' ? look.ember : is === 'bad' ? look.bad : look.text
        const opacity = is === 'open' ? 0.21 : is === 'paused' ? 0.45 : 1
        return <View key={key} style={[place(block), { backgroundColor: colour, opacity }]} />
      })}
    </View>
  )
}
