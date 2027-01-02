import { useEffect, useState } from 'react'
import { AccessibilityInfo } from 'react-native'

/**
 * Whether nothing may move by itself: where the phone asks for less movement, and where it reads the screen out. Each
 * step of a movement tells the reader of Android that the page has changed, which keeps it busy for nothing.
 */
export function useStill(): boolean {
  const [less, setLess] = useState(false)
  const [reads, setReads] = useState(false)
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setLess, () => {})
    AccessibilityInfo.isScreenReaderEnabled().then(setReads, () => {})
    const heard = [
      AccessibilityInfo.addEventListener('reduceMotionChanged', setLess),
      AccessibilityInfo.addEventListener('screenReaderChanged', setReads),
    ]
    return () => {
      for (const one of heard) one.remove()
    }
  }, [])
  return less || reads
}
