import type { MaterialColors } from '@expo/ui/jetpack-compose'
import type { Look } from './colours'

/**
 * The colours of Material 3 by what it calls them. Left alone it makes all of them of the wallpaper, or of one colour
 * that it is given: of the ember it made brown rows, brown switches and pink letters. So whatever a part of this app
 * takes has its colour here, and a grey one gives it the rest.
 */
export const material = (look: Look): Partial<MaterialColors> => ({
  // What is on. A button has its colours from `press.android.tsx`.
  primary: look.good,
  onPrimary: '#ffffff',
  primaryContainer: look.chosen,
  onPrimaryContainer: look.text,
  // What is chosen.
  secondary: look.main,
  onSecondary: look.onMain,
  secondaryContainer: look.main,
  onSecondaryContainer: look.onMain,
  // The page, what lies on it, and what lies on that.
  background: look.ground,
  onBackground: look.text,
  surface: look.ground,
  surfaceDim: look.ground,
  surfaceContainerLowest: look.ground,
  surfaceContainerLow: look.card,
  surfaceContainer: look.card,
  surfaceContainerHigh: look.control,
  surfaceContainerHighest: look.control,
  surfaceBright: look.control,
  surfaceVariant: look.control,
  surfaceTint: look.text,
  onSurface: look.text,
  onSurfaceVariant: look.soft,
  outline: look.soft,
  outlineVariant: look.line,
  error: look.bad,
  onError: look.ground,
})
