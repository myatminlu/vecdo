import { useNavigation } from 'expo-router'
import { CommonActions } from 'expo-router/react-navigation'
import { type ComponentRef, type ReactNode, type Ref, useState } from 'react'
import { ScrollView, type ScrollViewProps } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SIDE, useLook } from '@/look/look'
import { useLanguage } from '@/words'
import { FIRST, useBars } from './ends'
import { shield } from './shield'
import { useBarLetters } from './title'

const ANDROID = process.env.EXPO_OS === 'android'

/** For a bar without words. Android would write the name of the file of its page there, and an iPhone a space in quotes. */
export const NO_TITLE = ANDROID ? ' ' : ''

/**
 * How a stack of pages looks. The iPhone draws its bars over the page, as Liquid Glass; on Android they stand above it.
 * `large`: with the large title of the iPhone, which gets small as the page moves.
 */
export function useStackLook(large = true) {
  const look = useLook()
  const [language] = useLanguage()
  const letters = useBarLetters(language === 'my')
  return {
    headerTintColor: look.text,
    headerTitleStyle: { color: look.text, ...letters.style },
    headerLargeTitleStyle: letters.largeStyle,
    headerShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: look.ground },
    ...(ANDROID
      ? { headerStyle: { backgroundColor: look.ground } }
      : {
          ...{ headerTransparent: true, headerLargeTitleEnabled: large, headerLargeTitleShadowVisible: false },
          headerLargeStyle: { backgroundColor: 'transparent' },
          // The clock over a page goes by the page, and not by the phone, which may be light when Vecdo is dark.
          statusBarStyle: look.dark ? ('light' as const) : ('dark' as const),
        }),
  } as const
}

/** A bar with words of its own, and not only with buttons of glass, hides what goes on behind it. */
export const HEAD = ANDROID ? {} : ({ scrollEdgeEffects: { top: 'hard' } } as const)
/**
 * The chat of the bot has the bot itself in its bar, beside the button that leads back, and no other name. How it stands is
 * written small there, and nobody reads that over a message, so the bar of an iPhone lets nothing through here.
 */
export function useChatLook() {
  const { ground } = useLook()
  const solid = { backgroundColor: ground }
  return {
    title: '',
    ...(!ANDROID && {
      ...{ ...HEAD, headerLargeTitleEnabled: false, headerBackVisible: true },
      ...{ headerStyle: solid, headerLargeStyle: solid },
    }),
  }
}

/** For the buttons of a page that close it. However fast they are pressed, the one below it stays, as it is. */
export function useClose(): () => void {
  const navigation = useNavigation()
  return () => {
    shield()
    // The stack is named, so that it takes away this page alone. Else it takes the one that is on top by then.
    navigation.dispatch({ ...CommonActions.goBack(), target: navigation.getState()?.key })
  }
}

export interface PageProps extends ScrollViewProps {
  children: ReactNode
  /** What floats over the end of the page, so that its last words are never behind it. */
  under?: number
  /** In a sheet, whose own ground shows through: glass on the iPhone. */
  clear?: boolean
  /** At least as high as what is seen of it, for what stands in its middle or at its end. */
  fills?: boolean
  page?: Ref<ComponentRef<typeof ScrollView>>
}

/** A page that moves up and down. It has to be the first thing in its screen, so that the bars know that it moves. */
export function Page({
  children,
  under = 0,
  clear = false,
  fills = false,
  page,
  onLayout,
  contentContainerStyle,
  ...rest
}: PageProps) {
  const look = useLook()
  const { bottom } = useSafeAreaInsets()
  const bars = useBars()
  const [seen, setSeen] = useState(0)
  return (
    <ScrollView
      ref={page}
      contentInsetAdjustmentBehavior="automatic"
      // In a sheet the user writes and chooses in turn. A page takes a press on a control of the system for one beside all.
      keyboardShouldPersistTaps={clear ? 'always' : 'handled'}
      keyboardDismissMode="on-drag"
      {...rest}
      onLayout={(event) => {
        if (fills && !ANDROID) setSeen(event.nativeEvent.layout.height)
        onLayout?.(event)
      }}
      style={{ flex: 1, backgroundColor: clear && !ANDROID ? 'transparent' : look.ground }}
      contentContainerStyle={[
        { paddingHorizontal: SIDE, paddingTop: FIRST, paddingBottom: under + 28 + (ANDROID ? bottom : 0), gap: 12 },
        // The bars of the iPhone stand over the page. A sheet ends where they do below, and all others behind them.
        fills && (ANDROID ? { flexGrow: 1 } : { minHeight: Math.max(0, seen - bars.top - (clear ? 0 : bars.bottom)) }),
        contentContainerStyle,
      ]}
    >
      {children}
    </ScrollView>
  )
}
