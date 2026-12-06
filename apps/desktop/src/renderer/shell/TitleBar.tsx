import iconBranch from '../assets/icon-branch-14.svg'
import iconMore from '../assets/icon-more.svg'
import iconPanelLeft from '../assets/icon-panel-left.svg'
import iconPanelRight from '../assets/icon-panel-right.svg'
import { Icon } from '../parts/parts.tsx'
import styles from './TitleBar.module.css'

export type TitleBarProps =
  /** A task: its project, its title and its branch. */
  (
    | {
        kind: 'task'
        projectIcon: string
        project: string
        title: string
        branch: string | null
        /** Opens the branches under the branch, to switch to another one. */
        onBranch?: (anchor: HTMLElement) => void
      }
    /** A page of its own, like New conversation, or one in a part of the app, like "Settings / Agents". */
    | { kind: 'page'; icon: string; title: string; parent?: string }
  ) & {
    /** The tool panel of a task: the panel button opens and closes it, and is lit while it is open. */
    panel?: { open: boolean; onToggle: () => void }
    /** While the sidebar is hidden: a button that shows it, after the buttons of macOS. */
    sidebar?: { macOS: boolean; onShow: () => void }
  }

/** Title bar of the design: the bar above the panel. The window moves by it, like by the bar of the sidebar. */
export function TitleBar(props: TitleBarProps) {
  return (
    <header className={props.sidebar?.macOS ? styles.barAlone : styles.bar}>
      {props.sidebar && (
        <button type="button" className={styles.action} aria-label="Show the sidebar" onClick={props.sidebar.onShow}>
          <Icon src={iconPanelLeft} />
        </button>
      )}
      {props.kind === 'task' ? (
        <>
          <Icon src={props.projectIcon} />
          <span className={styles.parent}>{props.project}</span>
          <span className={styles.parent}>/</span>
          <span className={styles.title}>{props.title}</span>
          {props.branch &&
            (props.onBranch ? (
              <button
                type="button"
                className={styles.branchButton}
                title="Switch to another branch"
                onClick={(event) => props.onBranch?.(event.currentTarget)}
              >
                <Icon src={iconBranch} size={14} />
                <span className={styles.branchName}>{props.branch}</span>
              </button>
            ) : (
              <span className={styles.branch}>
                <Icon src={iconBranch} size={14} />
                <span className={styles.branchName}>{props.branch}</span>
              </span>
            ))}
          <span className={styles.space} />
        </>
      ) : (
        <>
          <Icon src={props.icon} />
          {props.parent && (
            <>
              <span className={styles.parent}>{props.parent}</span>
              <span className={styles.parent}>/</span>
            </>
          )}
          <span className={`${styles.title} ${styles.fill}`}>{props.title}</span>
        </>
      )}
      <span className={styles.actions}>
        <button type="button" className={styles.action} aria-label="More" title="Comes later">
          <Icon src={iconMore} />
        </button>
        {props.panel ? (
          <button
            type="button"
            className={styles.action}
            aria-label="Tool panel"
            aria-pressed={props.panel.open}
            onClick={props.panel.onToggle}
          >
            {props.panel.open ? <span className={styles.lit} /> : <Icon src={iconPanelRight} />}
          </button>
        ) : (
          <button type="button" className={styles.action} aria-label="Tool panel" title="Comes later">
            <Icon src={iconPanelRight} />
          </button>
        )}
      </span>
    </header>
  )
}
