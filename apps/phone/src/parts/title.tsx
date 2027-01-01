import { Stack } from 'expo-router'
import { useMemo } from 'react'
import { useWindowDimensions } from 'react-native'
import { BURMESE, isTall } from '@/look/letters'

const ANDROID = process.env.EXPO_OS === 'android'

/**
 * How the bar of a page writes its name when that is Burmese. In English it stays as the system writes it. An iPhone gives
 * the font of the system the letters of the app (`Letters.swift`), and the bar takes it from there only when it is named.
 */
export function useBarLetters(isBurmese: boolean) {
  const { fontScale } = useWindowDimensions()
  return useMemo(() => {
    if (!isBurmese) return {}
    if (ANDROID) return { style: { fontFamily: BURMESE, fontWeight: '600' } } as const
    // The large name grows by half as much as a text, and then no more.
    const fontSize = 34 * Math.min((1 + fontScale) / 2, 1.4)
    return {
      style: { fontFamily: 'System', fontWeight: '600' },
      largeStyle: { fontFamily: 'System', fontWeight: '700', fontSize },
    } as const
  }, [isBurmese, fontScale])
}

/** The name of a page in its bar. */
export function Title({ children }: { children: string }) {
  return <Stack.Title {...useBarLetters(isTall(children))}>{children}</Stack.Title>
}
