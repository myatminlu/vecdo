import { useHeaderHeight } from 'expo-router/react-navigation'
import { type ComponentRef, type ReactNode, type Ref, useRef } from 'react'
import { type NativeScrollEvent, ScrollView, type ScrollViewProps } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SIDE, useLook } from '@/look/look'

const ANDROID = process.env.EXPO_OS === 'android'

/** For a bar without words, which would show the name of the file of its page otherwise. */
export const NO_TITLE = ' '

/**
 * How a stack of pages looks. The iPhone draws its bars over the page, as Liquid Glass; on Android they stand above it.
 * `large`: with the large title of the iPhone, which gets small as the page moves.
 */
export function useStackLook(large = true) {
  const look = useLook()
  return {
    headerTintColor: look.text,
    headerTitleStyle: { color: look.text },
    headerShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: look.ground },
    ...(ANDROID
      ? { headerStyle: { backgroundColor: look.ground } }
      : {
          ...{ headerTransparent: true, headerLargeTitleEnabled: large, headerLargeTitleShadowVisible: false },
          headerLargeStyle: { backgroundColor: 'transparent' },
        }),
  } as const
}

export interface PageProps extends ScrollViewProps {
  children: ReactNode
  /** What floats over the end of the page, so that its last words are never behind it. */
  under?: number
  /** In a sheet, whose own ground shows through: glass on the iPhone. */
  clear?: boolean
  page?: Ref<ComponentRef<typeof ScrollView>>
}

/**
 * Moves a page to its top and its end, and says how far it is from them. The bars of the iPhone reach over a page, and
 * what a scroll view says there and where it is sent counts without them, so they are counted here.
 */
export function useEnds(onGrown?: () => void) {
  const header = useHeaderHeight()
  const insets = useSafeAreaInsets()
  const page = useRef<ComponentRef<typeof ScrollView>>(null)
  const heights = useRef({ all: 0, seen: 0 })
  const [top, bottom] = ANDROID ? [0, 0] : [header, insets.bottom]
  const moves: Omit<PageProps, 'children'> = {
    page,
    scrollToOverflowEnabled: true,
    onLayout: ({ nativeEvent }) => {
      heights.current.seen = nativeEvent.layout.height
    },
    onContentSizeChange: (_, height) => {
      heights.current.all = height
      onGrown?.()
    },
  }
  return {
    moves,
    toTop: () => page.current?.scrollTo({ y: -top, animated: true }),
    toEnd(animated = true) {
      const { all, seen } = heights.current
      page.current?.scrollTo({ y: Math.max(-top, all - seen + bottom), animated })
    },
    fromTop: ({ contentOffset }: NativeScrollEvent) => contentOffset.y + top,
    fromEnd: ({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent) =>
      contentSize.height + bottom - contentOffset.y - layoutMeasurement.height,
  }
}

/** A page that moves up and down. It has to be the first thing in its screen, so that the bars know that it moves. */
export function Page({ children, under = 0, clear = false, page, contentContainerStyle, ...rest }: PageProps) {
  const look = useLook()
  const { bottom } = useSafeAreaInsets()
  return (
    <ScrollView
      ref={page}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      {...rest}
      style={{ flex: 1, backgroundColor: clear && !ANDROID ? 'transparent' : look.ground }}
      contentContainerStyle={[
        { paddingHorizontal: SIDE, paddingTop: 8, paddingBottom: under + 28 + (ANDROID ? bottom : 0), gap: 12 },
        contentContainerStyle,
      ]}
    >
      {children}
    </ScrollView>
  )
}
