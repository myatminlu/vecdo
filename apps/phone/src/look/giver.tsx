import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { setBackgroundColorAsync } from 'expo-system-ui'
import { type PropsWithChildren, useEffect, useMemo } from 'react'
import { Appearance } from 'react-native'
import { kept, type LookChoice, useKept } from '@/data/kept'
import { useLook } from './look'

const ANDROID = process.env.EXPO_OS === 'android'

const showAs = (chosen: LookChoice) => Appearance.setColorScheme(chosen === 'system' ? 'unspecified' : chosen)
// Before anything is drawn, or it would be seen in the other one for a moment.
showAs(kept().look)

/**
 * Gives the whole app its colours, also what belongs to the system: whoever chose "Dark" in Vecdo has dark menus, sheets
 * and keyboards in it on a light phone.
 */
export function LookGiver({ children }: PropsWithChildren) {
  const { look: chosen } = useKept()
  const look = useLook()
  useEffect(() => showAs(chosen), [chosen])
  useEffect(() => {
    // What is behind the pages, which shows for a moment while the phone is turned or the keyboard comes.
    setBackgroundColorAsync(look.ground).catch(() => {})
  }, [look])
  const theme = useMemo(() => {
    const { ground, text, line, ember } = look
    const colors = { primary: ember, background: ground, card: ground, text, border: line, notification: ember }
    return { ...(look.dark ? DarkTheme : DefaultTheme), colors }
  }, [look])
  return (
    <ThemeProvider value={theme}>
      {/* On the iPhone each page says it (`useStackLook`). */}
      {ANDROID && <StatusBar style={look.dark ? 'light' : 'dark'} />}
      {children}
    </ThemeProvider>
  )
}
