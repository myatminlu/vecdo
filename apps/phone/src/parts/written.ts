import { createModifier } from '@expo/ui/swift-ui/modifiers'
import { isTall } from '@/look/letters'

/** As what a text stands on a page of the system, which has a size for each. */
type Style = 'body' | 'headline' | 'footnote'

/** What gives Burmese words that SwiftUI draws the letters of the app (`Letters.swift`). All others stay as they are. */
export const written = (words: string, style: Style = 'body') =>
  isTall(words) ? [createModifier('letters', { style })] : []
