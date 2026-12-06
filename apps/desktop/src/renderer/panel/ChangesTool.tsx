import type { FileChange } from '@vecdo/protocol'
import iconCheck from '../assets/icon-check-16.svg'
import iconFile from '../assets/icon-file.svg'
import { Icon } from '../parts/parts.tsx'
import type { CheckStep } from '../task/transcript.ts'
import styles from './ChangesTool.module.css'
import { nameAndFolder, totals } from './diff.ts'

/** Changed lines: added in green, removed in red. */
export function ChangedLines({ added, removed }: { added: number | null; removed: number | null }) {
  if (added === null && removed === null) return <span className={styles.binary}>Not text</span>
  return (
    <span className={styles.lines}>
      <span className={styles.added}>+{added ?? 0}</span>
      <span className={styles.removed}>−{removed ?? 0}</span>
    </span>
  )
}

/**
 * Tool=Changes of Panel: what the task has changed, compared with where it started, and the checks of its last turn. A
 * click on a file opens its diff as a tab next to Chat.
 */
export function ChangesTool({
  files,
  checks,
  opened,
  problem,
  onOpen,
}: {
  /** `null` while they load. */
  files: FileChange[] | null
  checks: CheckStep[]
  /** The file whose diff is shown. */
  opened: string | null
  problem: string | null
  onOpen: (path: string) => void
}) {
  const sum = totals(files ?? [])
  return (
    <div className={styles.tool}>
      {problem && <p className={styles.problem}>{problem}</p>}
      {files === null && !problem && <p className={styles.quiet}>Looking at the changes…</p>}
      {files && (
        <div className={styles.summary}>
          <span className={styles.count}>
            {files.length === 0
              ? 'Nothing changed yet'
              : `${files.length} ${files.length === 1 ? 'file' : 'files'} changed`}
          </span>
          <span className={styles.space} />
          {files.length > 0 && <ChangedLines added={sum.added} removed={sum.removed} />}
        </div>
      )}
      {files?.map((file) => {
        const { name, folder } = nameAndFolder(file.path)
        const selected = file.path === opened
        return (
          <button
            key={file.path}
            type="button"
            className={`${styles.file} ${selected ? styles.selected : ''}`}
            title={file.from ? `${file.from} → ${file.path}` : file.path}
            onClick={() => onOpen(file.path)}
          >
            <Icon src={iconFile} />
            <span className={styles.text}>
              <span className={selected ? styles.nameSelected : styles.name}>{name}</span>
              <span className={styles.folder}>{file.status === 'deleted' ? `${folder} · deleted` : folder}</span>
            </span>
            <ChangedLines added={file.added} removed={file.removed} />
          </button>
        )
      })}
      {checks.length > 0 && (
        <>
          <span className={styles.gap} />
          <p className={styles.heading}>Checks</p>
          {checks.map((check, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a check can run more than once
            <div key={`${check.name}-${index}`} className={styles.check}>
              {check.ok ? <Icon src={iconCheck} /> : <span className={styles.noIcon} />}
              <span className={check.ok === false ? styles.failed : styles.checkName}>
                {check.ok === null ? `${check.name} runs…` : check.ok ? `${check.name} passes` : `${check.name} fails`}
              </span>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
