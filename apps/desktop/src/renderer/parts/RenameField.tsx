import { useState } from 'react'
import styles from './RenameField.module.css'

/**
 * A new name, written where the old one was. Enter or leaving the field keeps it, Escape keeps the old one; nothing, or
 * only spaces, is no new name.
 */
export function RenameField({
  value: old,
  label,
  big = false,
  onDone,
}: {
  value: string
  /** What the field is, for those who cannot see it, like "Name of the account". */
  label: string
  /** As large as the title of a page. */
  big?: boolean
  onDone: (name: string | null) => void
}) {
  const [value, setValue] = useState(old)
  return (
    <input
      className={big ? styles.title : styles.field}
      value={value}
      aria-label={label}
      // biome-ignore lint/a11y/noAutofocus: renaming starts in the field
      autoFocus
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onDone(value.trim() || null)
        if (event.key === 'Escape') onDone(null)
      }}
    />
  )
}
