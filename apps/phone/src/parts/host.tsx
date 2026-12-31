import { Host as Drawn } from '@expo/ui'
import type { ReactNode } from 'react'
import type { StyleProp, ViewStyle } from 'react-native'
import { useLook } from '@/look/look'

export interface HostProps {
  children: ReactNode
  /** As large as what is in it. */
  matchContents?: boolean | { vertical?: boolean; horizontal?: boolean }
  style?: StyleProp<ViewStyle>
}

/**
 * Where the system draws parts of its own, as light or dark as the app. Everything of `@expo/ui` stands in this one, so
 * that all of it has the same colours. The iPhone has its own for them, with green for what is on.
 */
export function Host(props: HostProps) {
  const look = useLook()
  return <Drawn {...props} colorScheme={look.dark ? 'dark' : 'light'} />
}
