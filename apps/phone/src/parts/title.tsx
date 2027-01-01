import { Stack } from 'expo-router'
import { useMemo } from 'react'
import { useWindowDimensions } from 'react-native'
import { BURMESE, isTall } from '@/look/letters'

const ANDROID = process.env.EXPO_OS === 'android'

/**
 * How a bar writes the name of its page when that is Burmese. Any other stays as the system writes it, also in an app that
 * speaks Burmese, where it would stand too high. An iPhone gives the font of the system the letters of the app
 * (`Letters.swift`), and the bar takes it from there only when it is named.
 */
function barLetters(isBurmese: boolean, scale: number) {
  if (!isBurmese) return {}
  if (ANDROID) return { style: { fontFamily: BURMESE, fontWeight: '600' } } as const
  // The large name grows by half as much as a text, and then no more.
  const fontSize = 34 * Math.min((1 + scale) / 2, 1.4)
  return {
    style: { fontFamily: 'System', fontWeight: '600' },
    largeStyle: { fontFamily: 'System', fontWeight: '700', fontSize },
  } as const
}

/** The name of a page in its bar. */
export function Title({ children }: { children: string }) {
  const { fontScale } = useWindowDimensions()
  const isBurmese = isTall(children)
  const letters = useMemo(() => barLetters(isBurmese, fontScale), [isBurmese, fontScale])
  return <Stack.Title {...letters}>{children}</Stack.Title>
}

/** The same for the options of a page, which are there before the page itself. */
export function useNamed() {
  const { fontScale } = useWindowDimensions()
  return (title: string) => {
    const { style, largeStyle } = barLetters(isTall(title), fontScale)
    return { title, headerTitleStyle: style, headerLargeTitleStyle: largeStyle }
  }
}
