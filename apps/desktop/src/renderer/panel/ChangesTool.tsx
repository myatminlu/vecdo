import type { Behind, FileChange } from '@vecdo/protocol'
import iconCheck from '../assets/icon-check-16.svg'
import iconCopy from '../assets/icon-copy.svg'
import iconFile from '../assets/icon-file.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Icon } from '../parts/parts.tsx'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { REVEAL_LABEL, useOnDisk } from '../task/places.tsx'
import type { CheckStep } from '../task/transcript.ts'
import styles from './ChangesTool.module.css'
import { nameAndFolder, totals } from './diff.ts'
import { isSameFile, lastName, type TaskFile, type TaskFolder } from './files.ts'
import { behindLabel } from './update.ts'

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
  /** How far the main branch has gone on without the folder, `null` when it is not known. */
  behind: Behind | null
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
  update,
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
  /** Brings the newest of main into a folder; `busy` while the task works or waits, or while it updates. */
  update?: { busy: boolean; updating: string | null; onUpdate: (repository: string | null) => void }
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
          update={update}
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
  update,
}: {
  group: ChangeGroup
  named: boolean
  first: boolean
  opened: TaskFile | null
  onOpen: (file: TaskFile) => void
  update?: { busy: boolean; updating: string | null; onUpdate: (repository: string | null) => void }
}) {
  const { files, problem, repository, behind } = group
  const updating = update?.updating === (repository ?? '')
  const sum = totals(files ?? [])
  const onDisk = useOnDisk()
  const rowMenu = useRowMenu()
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
      {update && behind && behind.commits > 0 && (
        <div className={styles.behind}>
          <span className={styles.behindText}>{behindLabel(behind)}</span>
          <button
            type="button"
            className={styles.update}
            disabled={update.busy || update.updating !== null}
            title={update.busy ? 'When the agent is done' : `Brings the newest of ${behind.branch} into this task`}
            onClick={() => update.onUpdate(repository)}
          >
            {updating ? 'Updating…' : `Update from ${behind.branch}`}
          </button>
        </div>
      )}
      {files?.map((file) => {
        const { name, folder } = nameAndFolder(file.path)
        const selected = isSameFile({ repository, path: file.path }, opened)
        const open = () => onOpen({ repository, path: file.path })
        return (
          <div key={file.path} className={styles.fileLine}>
            <button
              type="button"
              className={`${styles.file} ${selected ? styles.selected : ''}`}
              title={file.from ? `${file.from} → ${file.path}` : file.path}
              onClick={open}
              onContextMenu={(event) => {
                event.preventDefault()
                rowMenu.open(
                  file.path,
                  [
                    { key: 'open', icon: iconFile, name: 'Open', onPick: open },
                    ...(onDisk
                      ? [
                          {
                            key: 'reveal',
                            icon: iconFolderOpen,
                            name: REVEAL_LABEL,
                            onPick: () => onDisk.reveal(repository, file.path),
                          },
                          {
                            key: 'copy',
                            icon: iconCopy,
                            name: 'Copy path',
                            onPick: () => onDisk.copyPath(repository, file.path),
                          },
                        ]
                      : []),
                  ],
                  event.currentTarget,
                )
              }}
            >
              <Icon src={iconFile} />
              <span className={styles.text}>
                <span className={selected ? styles.nameSelected : styles.name}>{name}</span>
                <span className={styles.folder}>{file.status === 'deleted' ? `${folder} · deleted` : folder}</span>
              </span>
              <ChangedLines added={file.added} removed={file.removed} />
            </button>
            {onDisk && (
              <button
                type="button"
                className={styles.reveal}
                title={REVEAL_LABEL}
                aria-label={`${REVEAL_LABEL}: ${file.path}`}
                onClick={() => onDisk.reveal(repository, file.path)}
              >
                <Icon src={iconFolderOpen} size={14} />
              </button>
            )}
          </div>
        )
      })}
      {rowMenu.menu}
    </>
  )
}
