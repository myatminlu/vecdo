import iconFile from '../assets/icon-file-14.svg'
import { Button, Icon } from '../parts/parts.tsx'
import styles from './PageRow.module.css'
import type { PageBeside, ShownPage } from './shown.ts'

/**
 * The page that a question is about, in its card, like mock-ups to choose from: nobody has to look for it further up in
 * the chat, as the owner asked on 2026-12-23. One that was only shown shortly before is a quiet line, since the question
 * may be about something else.
 */
export function PageRow({
  beside: { page, forThis },
  onPage,
}: {
  beside: PageBeside
  onPage: ((page: ShownPage) => void) | null
}) {
  if (!forThis)
    return onPage ? (
      <p className={styles.earlier} data-copy="skip">
        Page shown before:{' '}
        <button
          type="button"
          className={styles.link}
          title="Preview it beside the chat"
          data-shows
          onClick={() => onPage(page)}
        >
          {page.title}
        </button>
      </p>
    ) : null
  return (
    <div className={styles.page}>
      <span className={styles.icon}>
        <Icon src={iconFile} size={14} />
      </span>
      <span className={styles.text}>
        <span className={styles.title}>{page.title}</span>
        <span className={styles.kind} data-copy="skip">
          {page.kind === 'html' ? 'Page' : 'Document'} · shown for this question
        </span>
      </span>
      {onPage && (
        <span data-copy="skip">
          <Button look="secondary" data-shows onClick={() => onPage(page)}>
            Preview
          </Button>
        </span>
      )}
    </div>
  )
}
