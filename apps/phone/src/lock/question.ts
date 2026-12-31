import { Alert } from 'react-native'
import { kept } from '@/data/kept'
import { since } from './ask'
import { isLocked } from './when'

/**
 * Whether Vecdo is closed now. A question or a menu of the system stands over the whole app, also over the page that
 * closes it, so whatever they do asks here first.
 */
export const isClosed = (): boolean => kept().lock && isLocked(since, Date.now())

interface Question {
  title: string
  why: string
  cancel: string
  yes: string
  /** Whether a yes takes something away. */
  severe?: boolean
  act: () => void
}

/** A question of the system, whose yes counts only while Vecdo is open. */
export function ask({ title, why, cancel, yes, severe = true, act }: Question): void {
  const onPress = () => {
    if (!isClosed()) act()
  }
  Alert.alert(title, why, [
    { text: cancel, style: 'cancel' },
    { text: yes, style: severe ? 'destructive' : 'default', onPress },
  ])
}
