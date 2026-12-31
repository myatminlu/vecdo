import { Stack } from 'expo-router'
import { createContext, type ReactNode, use } from 'react'
import { SafeAreaProvider, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useStackLook } from './page'

const IOS = process.env.EXPO_OS === 'ios'
/** A bar with words of its own, and not only with buttons of glass, hides what goes on behind it. */
const HIDES = { scrollEdgeEffects: { top: 'hard' } } as const

const Above = createContext(0)
/** How far something stands out of the bar below a page, over its end: the big button in the middle of the tabs. */
export const useAbove = (): number => use(Above)

/** Hears where the pages of the tabs end. On Android their bar begins there, and it is higher for Burmese words. */
export const PagesEnd = createContext<(y: number) => void>(() => {})

/**
 * The pages of one tab, each with a bar of its own. What is free below them it measures anew, because the iPhone draws the
 * bar of the tabs over the end of a page. `large`: with the large title of the iPhone, and else with a head of its own.
 */
export function TabStack({ children, large = true }: { children?: ReactNode; large?: boolean }) {
  const insets = useSafeAreaInsets()
  const frame = useSafeAreaFrame()
  const ends = use(PagesEnd)
  const look = useStackLook(large)
  return (
    <SafeAreaProvider
      initialMetrics={{ insets, frame }}
      // One that was not open yet is as high as the screen, because it does not know the bar until it is.
      onLayout={({ nativeEvent: { layout } }) => layout.height < frame.height && ends(layout.height)}
    >
      <Above value={IOS ? 8 : 0}>
        <Stack screenOptions={IOS && !large ? { ...look, ...HIDES } : look}>{children}</Stack>
      </Above>
    </SafeAreaProvider>
  )
}
