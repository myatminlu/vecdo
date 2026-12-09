import logoOnDark from '../../../../../docs/brand/logo/svg/vecdo-logo-horizontal-on-dark.svg'
import logoOnLight from '../../../../../docs/brand/logo/svg/vecdo-logo-horizontal-on-light.svg'
import markOnDark from '../../../../../docs/brand/logo/svg/vecdo-mark-on-dark.svg'
import markOnLight from '../../../../../docs/brand/logo/svg/vecdo-mark-on-light.svg'
import { useTheme } from './prefs.ts'

// The logo of Vecdo in the version of the brand book for the theme that shows: on dark, or on light with deeper Ember.

/** The mark and the word, like at the top of the sidebar. */
export function Logo({ className }: { className?: string }) {
  return <img className={className} src={useTheme() === 'light' ? logoOnLight : logoOnDark} alt="Vecdo" />
}

/** The mark alone, like over the first question of a new task. */
export function Mark({ className }: { className?: string }) {
  return <img className={className} src={useTheme() === 'light' ? markOnLight : markOnDark} alt="" />
}
