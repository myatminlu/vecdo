// How Vecdo looks, for the app and its window alike.

/** The theme the user chose. System follows macOS, also when it turns dark by itself in the evening. */
export type ThemeChoice = 'system' | 'light' | 'dark'

/** What the window shows now. */
export type Theme = 'light' | 'dark'

export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark']

export const isThemeChoice = (value: unknown): value is ThemeChoice =>
  typeof value === 'string' && (THEME_CHOICES as readonly string[]).includes(value)

/**
 * The colour of the window in each theme, `--bg-window` of tokens.css: what shows behind the page before it paints and
 * while the window is made larger.
 */
export const WINDOW_COLOURS: Record<Theme, string> = { dark: '#0c0c0e', light: '#f6f5f2' }

/** The minimize, maximize and close buttons that Windows draws over the title bar: in --text-soft of the theme. */
export const BUTTON_COLOURS: Record<Theme, string> = { dark: '#b4b4bd', light: '#4b4b53' }
