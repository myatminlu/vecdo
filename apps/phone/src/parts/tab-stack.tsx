import { Stack } from 'expo-router'
import { createContext, type ReactNode, use } from 'react'
import { SafeAreaProvider, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useStackLook } from './page'

const Above = createContext(0)
/** How far something stands out of the bar below a page, over its end: the big button in the middle of the tabs. */
export const useAbove = (): number => use(Above)

/** Hears where the pages of the tabs end. On Android their bar begins there, and it is higher for Burmese words. */
export const PagesEnd = createContext<(y: number) => void>(() => {})

/**
 * The pages of one tab, each with a bar of its own. What is free below them it measures anew, because the iPhone draws the
 * bar of the tabs over the end of a page.
 */
export function TabStack({ children, large }: { children?: ReactNode; large?: boolean }) {
  const insets = useSafeAreaInsets()
  const frame = useSafeAreaFrame()
  const ends = use(PagesEnd)
  return (
    <SafeAreaProvider
      initialMetrics={{ insets, frame }}
      // One that was not open yet is as high as the screen, because it does not know the bar until it is.
      onLayout={({ nativeEvent: { layout } }) => layout.height < frame.height && ends(layout.height)}
    >
      <Above value={process.env.EXPO_OS === 'ios' ? 8 : 0}>
        <Stack screenOptions={useStackLook(large)}>{children}</Stack>
      </Above>
    </SafeAreaProvider>
  )
}
