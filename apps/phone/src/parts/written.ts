import { createModifier, padding } from '@expo/ui/swift-ui/modifiers'
import { PixelRatio } from 'react-native'
import { isTall } from '@/look/letters'

/** As what a text stands on a page of the system, which has a size for each. */
type Style = 'body' | 'headline' | 'footnote'

/** What gives Burmese words that SwiftUI draws the letters of the app (`Letters.swift`). All others stay as they are. */
export const written = (words: string, style: Style = 'body') =>
  isTall(words) ? [createModifier('letters', { style })] : []

/**
 * An iPhone draws the lines of Burmese as near to each other as those of English, where they touch. So much more room they
 * get, for letters of the usual size.
 */
export const APART = 7
/** What gives it to a text that stands in a row below another one, where the row itself has a little. */
export const below = (words: string, above: string) =>
  isTall(words) || isTall(above) ? [padding({ top: (APART - 2) * PixelRatio.getFontScale() })] : []
