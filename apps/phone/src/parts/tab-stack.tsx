import { Stack } from 'expo-router'
import { SafeAreaProvider, useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context'
import { HEAD, useChatLook, useStackLook } from './page'

interface TabStackProps {
  /** With the large title of the iPhone, and else with a head of its own. */
  large?: boolean
  /** With the chat of the bot, which the strip over the bar of the tabs opens. */
  talks?: boolean
}

/**
 * The pages of one tab, each with a bar of its own. What is free below them it measures anew, because the iPhone draws the
 * bar of the tabs over the end of a page.
 */
export function TabStack({ large = true, talks = true }: TabStackProps) {
  const insets = useSafeAreaInsets()
  const frame = useSafeAreaFrame()
  const look = useStackLook(large)
  const chat = useChatLook()
  return (
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <Stack screenOptions={large ? look : { ...look, ...HEAD }}>
        <Stack.Screen name="index" />
        {talks && <Stack.Screen name="bot" options={chat} />}
      </Stack>
    </SafeAreaProvider>
  )
}
