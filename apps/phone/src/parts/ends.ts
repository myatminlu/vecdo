import { useIsFocused } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import { type ComponentRef, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { chatEnd, type Stands } from '@/look/chat-end'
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
 * With this as its `scrollEventThrottle` a page that moves says each place where it is. With a longer one both phones leave
 * out for good what comes sooner, and that may be where it stops.
 */
export const EACH_PLACE = 16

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
  /** Where the end is, as far as the app knows how high the page is. */
  const endIs = (): number => Math.max(-top, heights.current.all - heights.current.seen + bottom)
  return {
    moves,
    endIs,
    toTop: () => page.current?.scrollTo({ y: -top, animated: true }),
    /** So that what begins there is the first that is seen. */
    toPlace: (y: number) => page.current?.scrollTo({ y: y - FIRST - top, animated: true }),
    /** Says where that is. `from`: it is only sent on from there, and not back. */
    toEnd(glides: boolean, from = Number.NEGATIVE_INFINITY): number {
      const y = endIs()
      if (heights.current.seen > 0 && y > from) page.current?.scrollTo({ y, animated: glides })
      return y
    },
    fromTop: ({ contentOffset }: NativeScrollEvent) => contentOffset.y + top,
    stands: ({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent): Stands => ({
      all: contentSize.height + bottom,
      seen: layoutMeasurement.height,
      at: contentOffset.y,
    }),
  }
}

/** For a page that has a chat at its end. `begun`: see `chatEnd`. */
export function useChatEnd(begun = true) {
  const [end] = useState(() => chatEnd(!IOS, begun))
  useEffect(() => end.gone, [end])
  return end
}

/** So long after a page is shown an iPhone still puts it in its place. */
const SETTLES = 600

/**
 * For a chat, which stands at its end until the user moves it away from there. An iPhone moves a page as well, when it
 * is shown and when its bars come over it: that says nothing about where the user reads. `last`: what was said last, another
 * one with each word that comes.
 */
export function useStaysAtEnd(last: string | undefined) {
  const focused = useIsFocused()
  const { top, bottom } = useBars()
  const end = useChatEnd()
  const moved = useRef({ byHand: false, settled: 0 })
  const [below, setBelow] = useState(false)
  const { moves, endIs, toEnd, stands } = useEnds(() => stay())
  const look = () => setBelow(end.needsWay(endIs()))
  const stay = () => {
    end.changed(() => toEnd(false))
    look()
  }
  const came = useEffectEvent(() => {
    end.came()
    look()
  })
  useEffect(() => {
    if (last) came()
  }, [last])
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
        end.begins()
      },
      onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
        const { byHand, settled } = moved.current
        end.moved(stands(nativeEvent), IOS && !byHand && (!focused || ticks() < settled))
        look()
      },
      scrollEventThrottle: EACH_PLACE,
    } satisfies Omit<PageProps, 'children'>,
    /** Whether the user reads further up, and what was said last, or something new, stands below that. */
    below,
    toEnd: () => end.glides(toEnd),
    /** From now on it stands at its end again. */
    stayAtEnd: end.wanted,
  }
}
