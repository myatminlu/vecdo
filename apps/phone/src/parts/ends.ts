import { useIsFocused } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import { type ComponentRef, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { ticks } from '@/look/meant'
import type { PageProps } from './page'

const IOS = process.env.EXPO_OS === 'ios'

/** How much of a page the bars cover above and below. Those of the iPhone reach over it, and on Android it ends at them. */
export function useBars(): { top: number; bottom: number } {
  const top = useHeaderHeight()
  const { bottom } = useSafeAreaInsets()
  return IOS ? { top, bottom } : { top: 0, bottom: 0 }
}

/** What is free above the first thing in a page. */
export const FIRST = 8

/**
 * Moves a page to its top, its end and a place in it, and says how far it is from them. What a scroll view of the iPhone
 * says there and where it is sent counts without the bars, so they are counted here.
 */
export function useEnds(onGrown?: () => void) {
  const { top, bottom } = useBars()
  const page = useRef<ComponentRef<typeof ScrollView>>(null)
  const heights = useRef({ all: 0, seen: 0 })
  const moves = {
    page,
    scrollToOverflowEnabled: true,
    onLayout({ nativeEvent }: LayoutChangeEvent) {
      heights.current.seen = nativeEvent.layout.height
    },
    onContentSizeChange(_width: number, height: number) {
      heights.current.all = height
      onGrown?.()
    },
  } satisfies Omit<PageProps, 'children'>
  return {
    moves,
    toTop: () => page.current?.scrollTo({ y: -top, animated: true }),
    /** So that what begins there is the first that is seen. */
    toPlace: (y: number) => page.current?.scrollTo({ y: y - FIRST - top, animated: true }),
    toEnd(animated = true) {
      const { all, seen } = heights.current
      if (seen > 0) page.current?.scrollTo({ y: Math.max(-top, all - seen + bottom), animated })
    },
    fromTop: ({ contentOffset }: NativeScrollEvent) => contentOffset.y + top,
    fromEnd: ({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent) =>
      contentSize.height + bottom - contentOffset.y - layoutMeasurement.height,
  }
}

/** Nearer than this is the end. */
const NEAR = 60
/** So long after a page is shown an iPhone still puts it in its place. */
const SETTLES = 600

/**
 * For a chat, which stands at its end until the user moves it away from there. An iPhone moves a page as well, when it
 * is shown and when its bars come over it: that says nothing about where the user reads.
 */
export function useStaysAtEnd() {
  const focused = useIsFocused()
  const { top, bottom } = useBars()
  const stays = useRef(true)
  const moved = useRef({ byHand: false, settled: 0 })
  const [below, setBelow] = useState(false)
  const { moves, toEnd, fromEnd } = useEnds(() => stay())
  const stay = () => {
    if (stays.current) toEnd(false)
  }
  const settle = useEffectEvent(() => {
    moved.current = { byHand: false, settled: ticks() + SETTLES }
    stay()
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of these lets the system move the page
  useEffect(() => {
    if (!focused) return
    settle()
    // Not once the user has moved it, or it would jump away under their finger.
    const last = setTimeout(() => moved.current.byHand || settle(), SETTLES)
    return () => clearTimeout(last)
  }, [focused, top, bottom])
  return {
    moves: {
      ...moves,
      onLayout(event: LayoutChangeEvent) {
        moves.onLayout(event)
        stay()
      },
      onScrollBeginDrag() {
        moved.current.byHand = true
      },
      onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
        const { byHand, settled } = moved.current
        if (IOS && !byHand && (!focused || ticks() < settled)) return
        stays.current = fromEnd(nativeEvent) < NEAR
        setBelow(!stays.current)
      },
      scrollEventThrottle: 64,
    } satisfies Omit<PageProps, 'children'>,
    /** Whether something newer stands below what the user reads. */
    below,
    toEnd,
    /** From now on it stands at its end again. */
    stayAtEnd: useCallback(() => {
      stays.current = true
    }, []),
  }
}
