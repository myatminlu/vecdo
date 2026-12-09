import { isThemeChoice, type Theme, type ThemeChoice } from '../../shared/appearance.ts'

// How Vecdo looks on this computer, without React, so that tests can check it.

export interface AppearancePrefs {
  theme: ThemeChoice
}

/** As the owner decided: the theme of the Mac. */
export const DEFAULT_APPEARANCE: AppearancePrefs = { theme: 'system' }

/** What was kept, with the default for what is missing or not one of the choices, like the choices of an older Vecdo. */
export function appearanceOf(kept: unknown): AppearancePrefs {
  const record = typeof kept === 'object' && kept !== null ? (kept as Record<string, unknown>) : {}
  return { theme: isThemeChoice(record.theme) ? record.theme : DEFAULT_APPEARANCE.theme }
}

/** The theme that shows: the one chosen, or the one of the system. */
export const themeOf = (choice: ThemeChoice, systemDark: boolean): Theme =>
  choice === 'system' ? (systemDark ? 'dark' : 'light') : choice
