import { Host as Drawn } from '@expo/ui/swift-ui'
import { lineSpacing } from '@expo/ui/swift-ui/modifiers'
import type { ReactNode } from 'react'
import { type StyleProp, useWindowDimensions, type ViewStyle } from 'react-native'
import { useLook } from '@/look/look'
import { useLanguage } from '@/words'

export interface HostProps {
  children: ReactNode
  /** As large as what is in it. */
  matchContents?: boolean | { vertical?: boolean; horizontal?: boolean }
  style?: StyleProp<ViewStyle>
}

/** An iPhone draws the lines of Burmese as near to each other as those of English, where they touch. */
const APART = 7

/**
 * Where the system draws parts of its own, as light or dark as the app. Everything of `@expo/ui` stands in this one, so
 * that all of it has the same colours. The iPhone has its own for them, with green for what is on.
 */
export function Host(props: HostProps) {
  const look = useLook()
  const [language] = useLanguage()
  const { fontScale } = useWindowDimensions()
  return (
    <Drawn
      {...props}
      colorScheme={look.dark ? 'dark' : 'light'}
      modifiers={[lineSpacing(language === 'my' ? APART * fontScale : 0)]}
    />
  )
}
