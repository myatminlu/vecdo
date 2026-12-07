import type { FileChange } from '@vecdo/protocol'
import iconCheck from '../assets/icon-check-16.svg'
import iconFile from '../assets/icon-file.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Icon } from '../parts/parts.tsx'
import type { CheckStep } from '../task/transcript.ts'
import styles from './ChangesTool.module.css'
import { nameAndFolder, totals } from './diff.ts'
import { isSameFile, lastName, type TaskFile, type TaskFolder } from './files.ts'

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

/** What the task has changed in one of its folders. */
export interface ChangeGroup extends TaskFolder {
  /** `null` while they load. */
  files: FileChange[] | null
  problem: string | null
}

/**
 * Tool=Changes of Panel: what the task has changed, compared with where it started, and the checks of its last turn. A
 * task that changes other repositories too has a part for each, with the name of its repository. A click on a file opens
 * its diff as a tab next to Chat. Below, the other repositories of the project that the task may change as well.
 */
export function ChangesTool({
  groups,
  checks,
  opened,
  others,
  onOpen,
  onAlso,
}: {
  groups: ChangeGroup[]
  checks: CheckStep[]
  /** The file whose diff is shown. */
  opened: TaskFile | null
  /** The other repositories of the project that the task does not change yet. */
  others: string[]
  onOpen: (file: TaskFile) => void
  /** Lets the task change one of `others` too. */
  onAlso: (repository: string) => void
}) {
  const named = groups.length > 1
  return (
    <div className={styles.tool}>
      {groups.map((group, index) => (
        <ChangedFiles
          key={group.repository ?? ''}
          group={group}
          named={named}
          first={index === 0}
          opened={opened}
          onOpen={onOpen}
        />
      ))}
      {others.length > 0 && (
        <>
          <span className={styles.gap} />
          <p className={styles.heading}>Other repositories</p>
          {others.map((repository) => (
            <button
              key={repository}
              type="button"
              className={styles.file}
              title={`${repository}\nThe task may change it too from its next message on, on a branch of its own`}
              onClick={() => onAlso(repository)}
            >
              <Icon src={iconPlus} />
              <span className={styles.name}>Also change {lastName(repository)}</span>
            </button>
          ))}
        </>
      )}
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

/** The changed files of one folder of the task. `named`: with the name of its repository, when there are several. */
function ChangedFiles({
  group,
  named,
  first,
  opened,
  onOpen,
}: {
  group: ChangeGroup
  named: boolean
  first: boolean
  opened: TaskFile | null
  onOpen: (file: TaskFile) => void
}) {
  const { files, problem, repository } = group
  const sum = totals(files ?? [])
  const prefix = named ? `${group.name} · ` : ''
  return (
    <>
      {named && !first && <span className={styles.gap} />}
      {problem && <p className={styles.problem}>{`${prefix}${problem}`}</p>}
      {files === null && !problem && <p className={styles.quiet}>{`${prefix}Looking at the changes…`}</p>}
      {files && (
        <div className={styles.summary}>
          <span className={styles.count}>
            {prefix}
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
        const selected = isSameFile({ repository, path: file.path }, opened)
        return (
          <button
            key={file.path}
            type="button"
            className={`${styles.file} ${selected ? styles.selected : ''}`}
            title={file.from ? `${file.from} → ${file.path}` : file.path}
            onClick={() => onOpen({ repository, path: file.path })}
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
    </>
  )
}
