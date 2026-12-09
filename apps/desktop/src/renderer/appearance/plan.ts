import { isThemeChoice, type Theme, type ThemeChoice } from '../../shared/appearance.ts'

// How Vecdo looks on this computer, without React, so that tests can check it.

/** How large what is read in the chat is: what agents say, the messages, the composer and the questions of agents. */
export type TextSize = 'small' | 'default' | 'large' | 'larger'

export const TEXT_SIZES: readonly TextSize[] = ['small', 'default', 'large', 'larger']

/** The size of the letters, in pixels. The rest of each size is in tokens.css. */
export const TEXT_PX: Record<TextSize, number> = { small: 13, default: 14, large: 16, larger: 18 }

export interface AppearancePrefs {
  theme: ThemeChoice
  text: TextSize
  /** Menus, dialogs and panels appear without moving, and the working V stands still. Also when the Mac asks for it. */
  lessMotion: boolean
}

/** As the owner decided: the theme of the Mac, the size of the design, and motion unless the Mac asks for less. */
export const DEFAULT_APPEARANCE: AppearancePrefs = { theme: 'system', text: 'default', lessMotion: false }

const isTextSize = (value: unknown): value is TextSize =>
  typeof value === 'string' && (TEXT_SIZES as readonly string[]).includes(value)

/** What was kept, with the default for what is missing or not one of the choices, like the choices of an older Vecdo. */
export function appearanceOf(kept: unknown): AppearancePrefs {
  const record = typeof kept === 'object' && kept !== null ? (kept as Record<string, unknown>) : {}
  return {
    theme: isThemeChoice(record.theme) ? record.theme : DEFAULT_APPEARANCE.theme,
    text: isTextSize(record.text) ? record.text : DEFAULT_APPEARANCE.text,
    lessMotion: typeof record.lessMotion === 'boolean' ? record.lessMotion : DEFAULT_APPEARANCE.lessMotion,
  }
}

/** The theme that shows: the one chosen, or the one of the system. */
export const themeOf = (choice: ThemeChoice, systemDark: boolean): Theme =>
  choice === 'system' ? (systemDark ? 'dark' : 'light') : choice

/** Whether things move less: when the user chose it, or when their Mac asks every app for it. */
export const movesLess = (prefs: AppearancePrefs, systemLess: boolean) => prefs.lessMotion || systemLess
