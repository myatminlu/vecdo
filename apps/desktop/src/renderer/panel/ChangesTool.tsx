import { type Behind, type FileChange, lackWords } from '@vecdo/protocol'
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { lastName } from '../../shared/paths.ts'
import iconCheck from '../assets/icon-check-16.svg'
import iconCopy from '../assets/icon-copy.svg'
import iconFile from '../assets/icon-file.svg'
import iconFolderOpen from '../assets/icon-folder-open.svg'
import iconPlus from '../assets/icon-plus.svg'
import { Icon } from '../parts/parts.tsx'
import { usePlacement } from '../parts/placement.ts'
import { useRowMenu } from '../parts/useRowMenu.tsx'
import { REVEAL_LABEL, useOnDisk } from '../task/places.tsx'
import type { CheckStep } from '../task/transcript.ts'
import styles from './ChangesTool.module.css'
import { nameAndFolder, totals } from './diff.ts'
import { isSameFile, type TaskFile, type TaskFolder } from './files.ts'
import { behindCard, behindLabel, moreLine } from './update.ts'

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

/** How long the pointer rests on the line before its card shows, so that it does not flash when the pointer passes. */
const CARD_AFTER_MS = 300
/** How long the card stays after the pointer left the line, so that it can go over the gap onto the card. */
const CARD_LEAVE_MS = 150
/**
 * The same while the card is beside the panel: the way onto it is longer there, over the padding and the edge of the
 * panel, and a pointer that goes slowly, or stops on its way, still comes onto it. It covers no file there meanwhile.
 */
const CARD_ACROSS_MS = 300

/**
 * How far main has gone on without a folder of the task, in the words of git, with Update from main. Resting the pointer
 * on it, or coming to its button with the keys, shows a card with what came to main, which the pointer can go onto too.
 * The card is beside the panel, over the chat, so that the files under the line stay free: the pointer goes from the
 * line down to a file and opens it at once.
 */
function BehindBanner({
  behind,
  repository,
  update,
  updating,
  onUpdate,
}: {
  behind: Behind
  /** The name of the repository, in a task with several. */
  repository: string | null
  update: { busy: boolean; updating: string | null }
  /** This folder is being updated. */
  updating: boolean
  onUpdate: () => void
}) {
  const banner = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [shown, setShown] = useState(false)
  const id = useId()
  const card = behindCard(behind, update.busy)
  const show = (now: boolean) => {
    window.clearTimeout(timer.current)
    if (now) setShown(true)
    else timer.current = window.setTimeout(() => setShown(true), CARD_AFTER_MS)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    setShown(false)
  }
  const leave = () => {
    window.clearTimeout(timer.current)
    const across = box.current?.getAttribute('data-popup') === 'left'
    timer.current = window.setTimeout(() => setShown(false), across ? CARD_ACROSS_MS : CARD_LEAVE_MS)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (!shown) return
    // Only what moves the line itself leaves the card behind, like the Changes that scroll; not the chat that follows
    // what the agent writes.
    const scrolled = (event: Event) => {
      const line = banner.current
      if (line && event.target instanceof Node && event.target.contains(line)) setShown(false)
    }
    // Escape closes it also when the keys are elsewhere, like after the pointer opened it.
    const onEscape = (event: KeyboardEvent) => event.key === 'Escape' && setShown(false)
    window.addEventListener('scroll', scrolled, true)
    document.addEventListener('keydown', onEscape)
    return () => {
      window.removeEventListener('scroll', scrolled, true)
      document.removeEventListener('keydown', onEscape)
    }
  }, [shown])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the card shows with the keys on its button too, and only says what the button brings
    <div
      ref={banner}
      className={styles.behind}
      onMouseEnter={() => card && show(false)}
      onMouseLeave={leave}
      // Only with the keys: a click on Update from main focuses it too.
      onFocus={(event) => card && event.target.matches(':focus-visible') && show(true)}
      onBlur={hide}
    >
      <span className={styles.behindText}>{behindLabel(behind, repository)}</span>
      <button
        type="button"
        className={styles.update}
        disabled={update.busy || update.updating !== null}
        // The card says it, when there is one.
        title={
          card
            ? undefined
            : update.busy
              ? 'When the agent is done'
              : `Brings the newest of ${behind.branch} into this task`
        }
        aria-describedby={shown && card ? id : undefined}
        onClick={onUpdate}
      >
        {updating ? 'Updating…' : `Update from ${behind.branch}`}
      </button>
      {shown && card && (
        <BehindCard
          key={card.titles.join('\n')}
          id={id}
          anchor={banner}
          box={box}
          card={card}
          onEnter={() => window.clearTimeout(timer.current)}
          onLeave={leave}
        />
      )}
    </div>
  )
}

/**
 * The panel the line is in. The card stays clear of all of it, also of its edge, which the pointer drags to make the
 * panel wider, like to read the line on one line. And it stays in the part of the window that the panel is in, beside
 * the sidebar: over the chat, never over the sidebar, also when the chat is narrower than the card.
 */
const besideOf = (line: HTMLElement) => {
  const panel = line.closest('aside')
  return panel && { clear: panel, within: line.closest('main') }
}

/**
 * What came to main that the task does not have yet, left of the panel, over the chat, level with the line that says how
 * far behind the task is, as the owner chose on 2026-12-11: there it covers none of the files under the line. Only
 * without room there, like beside a panel as wide as the window or a chat narrower than the card, it opens under the
 * line. Each title takes two lines at most, and only as many titles as fit in the window are listed; the others are
 * counted with the rest. `box`: the card itself, for the line to know where it is.
 */
function BehindCard({
  id,
  anchor,
  box,
  card,
  onEnter,
  onLeave,
}: {
  id: string
  anchor: RefObject<HTMLDivElement | null>
  box: RefObject<HTMLDivElement | null>
  card: NonNullable<ReturnType<typeof behindCard>>
  onEnter: () => void
  onLeave: () => void
}) {
  const [fit, setFit] = useState(card.titles.length)
  const titles = card.titles.slice(0, fit)
  const more = moreLine(card.more + card.titles.length - titles.length)
  const placement = usePlacement(anchor, box, { beside: besideOf, content: [...titles, more, card.note].join('\n') })
  const placed = placement['data-popup'] !== undefined
  // One title less while it does not fit in the room it was placed in, before the window shows it.
  useLayoutEffect(() => {
    const element = box.current
    if (placed && element && fit > 1 && element.scrollHeight > element.clientHeight + 1) setFit(fit - 1)
  })
  return createPortal(
    <div
      ref={box}
      id={id}
      role="tooltip"
      className={styles.behindCard}
      {...placement}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <p className={styles.behindHeading}>{card.heading}</p>
      <ul className={styles.behindTitles}>
        {titles.map((title, index) => (
          // The same title can come twice, like two merges of one branch.
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is drawn anew each time and never reordered
          <li key={index}>
            <span className={styles.behindTitle} title={title}>
              {title}
            </span>
          </li>
        ))}
      </ul>
      {more && <p className={styles.behindMore}>{more}</p>}
      <p className={styles.behindNote}>{card.note}</p>
    </div>,
    document.body,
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
              <span
                className={check.needs ? styles.lacks : check.ok === false ? styles.failed : styles.checkName}
                title={check.needs && lackWords(check.needs)}
              >
                {check.ok === null
                  ? `${check.name} ${check.waits ? 'waits…' : 'runs…'}`
                  : check.ok
                    ? `${check.name} passes`
                    : check.needs
                      ? `${check.name} lacks a service`
                      : `${check.name} fails`}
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
        <BehindBanner
          behind={behind}
          repository={named ? group.name : null}
          update={update}
          updating={updating}
          onUpdate={() => update.onUpdate(repository)}
        />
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
                    { key: 'open', icon: iconFile, name: 'Preview', onPick: open },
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
