import { useEffect, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { SOON, ticks } from '@/look/meant'

let begin: (() => void) | null = null

/**
 * For a button that brings another page, with something else at its place. The second tap of a double one is still for
 * the button, so for that moment it presses nothing: neither on the page that comes nor in the bar of the system.
 */
export const shield = (): void => begin?.()

/** What takes that tap, and each that follows it. It stands over all pages. */
export function Shield() {
  const [since, setSince] = useState(0)
  useEffect(() => {
    const own = () => setSince(ticks())
    begin = own
    // Android may have made the app anew by then, and that one has its own.
    return () => {
      if (begin === own) begin = null
    }
  }, [])
  useEffect(() => {
    if (since === 0) return
    const timer = setTimeout(() => setSince(0), SOON)
    return () => clearTimeout(timer)
  }, [since])
  return (
    since !== 0 && (
      <View
        collapsable={false}
        testID="shield"
        onTouchStart={() => setSince(ticks())}
        style={StyleSheet.absoluteFill}
      />
    )
  )
}
