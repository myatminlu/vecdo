import { useColorScheme, useWindowDimensions } from 'react-native'
import { DARK, LIGHT, type Look } from './colours'
import { grown, lineOf } from './letters'

export type { Look } from './colours'

const ANDROID = process.env.EXPO_OS === 'android'

/** The system says whether it is light or dark, also where the user chose one of them in the app (`LookGiver`). */
export const useLook = (): Look => (useColorScheme() === 'light' ? LIGHT : DARK)

/**
 * How large letters and their lines are on this phone. Android makes each of the two larger by a rule of its own, which cuts
 * off Burmese, so the app works both out itself, and nothing may grow a second time. `most`: where there is no room for more.
 */
export function useLetters() {
  const { fontScale } = useWindowDimensions()
  return (size: number, words: string, most = 2) => {
    const fontSize = grown(size, Math.min(fontScale, most))
    return { fontSize, lineHeight: lineOf(fontSize, words) }
  }
}

/** The colours of the projects, by the place of each. The same as in the app on the computer. */
const PROJECT_COLOURS = ['#3fb27f', '#6d8cff', '#e08a3c', '#d65c8b', '#9b7bff', '#38b2c4'] as const
export const projectColour = (place: number): string =>
  PROJECT_COLOURS[place % PROJECT_COLOURS.length] ?? PROJECT_COLOURS[0]

/** The cursor of a field and what is selected in it. Android paints the second as it is given, also over the words. */
export const inkOf = ({ text }: Look) =>
  ANDROID
    ? { cursorColor: text, selectionHandleColor: text, selectionColor: `${text}40` }
    : { cursorColor: text, selectionColor: text }

/** What a button in a bar gets that can do nothing now: Android does not make its icon fainter by itself. */
export const inBar = ({ text }: Look, off: boolean) => ({
  disabled: off,
  ...(ANDROID && off && { tintColor: `${text}61` }),
})

/** The free space at the sides of a screen, and the smallest side of what a finger presses. */
export const SIDE = 16
export const TOUCH = ANDROID ? 48 : 44
