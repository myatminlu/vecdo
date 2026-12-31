import { GitAuthor } from '@vecdo/protocol'
import styles from './Author.module.css'

/** Nothing is typed yet. */
export const NOBODY: GitAuthor = { name: '', email: '' }
export const NAMELESS = 'Git needs your name and an email address, like ayeaye@example.com.'
/** Who stands in the fields, `null` when it is no name and address. */
export const authorIn = (typed: GitAuthor): GitAuthor | null => GitAuthor.safeParse(typed).data ?? null

/** The same function each time, so that the cursor comes once. */
const toHere = (field: HTMLInputElement | null) => field?.focus()

/**
 * Whose name git writes beside each version, which it needs from the user where nobody said it to git or to GitHub.
 * `asked`: a press brought them, so the cursor goes there.
 */
export function AuthorFields({
  typed,
  asked = false,
  onType,
}: {
  typed: GitAuthor
  asked?: boolean
  onType: (typed: GitAuthor) => void
}) {
  const field = (key: keyof GitAuthor, label: string) => (
    <label className={styles.label}>
      {label}
      <input
        ref={asked && key === 'name' ? toHere : undefined}
        className={styles.field}
        value={typed[key]}
        maxLength={200}
        autoComplete={key}
        spellCheck={false}
        onChange={(event) => onType({ ...typed, [key]: event.target.value })}
      />
    </label>
  )
  return (
    <>
      <div className={styles.fields}>
        {field('name', 'Your name')}
        {field('email', 'Email')}
      </div>
      <p className={styles.note}>
        Git writes both beside each version. They stay on this computer until you send your work somewhere.
      </p>
    </>
  )
}
