import { useRef, useState } from 'react'
import iconBranch from '../assets/icon-branch-14.svg'
import iconMore from '../assets/icon-more.svg'
import iconPanelLeft from '../assets/icon-panel-left.svg'
import iconPanelRight from '../assets/icon-panel-right.svg'
import iconRename from '../assets/icon-square-pen.svg'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { Dot, Icon } from '../parts/parts.tsx'
import { RenameField } from '../parts/RenameField.tsx'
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
        /** Opens the page of the project, with its tasks by day. */
        onProject?: () => void
        /** A new title for the task, from Rename in its menu. */
        onRename?: (title: string) => void
      }
    /** A page of its own, like New conversation, or one in a part of the app, like "Settings / Agents". */
    | { kind: 'page'; icon: string; title: string; parent?: string }
  ) & {
    /**
     * The tool panel of a task: the panel button opens and closes it, and is lit while it is open. `dot`: a quiet dot
     * on the button for something new in the closed panel, like what an agent did in the browser, as the owner chose on
     * 2026-12-11 (5a). Its words are for screen readers and the tooltip.
     */
    panel?: { open: boolean; onToggle: () => void; dot?: string | undefined }
    /** While the sidebar is hidden: a button that shows it, after the buttons of macOS. */
    sidebar?: { macOS: boolean; onShow: () => void }
    /** What the ··· menu does, after Rename. Without it and without Rename there is no ··· button. */
    more?: MenuRow[]
  }

/** What the panel button says it opens. */
const PANEL_TITLE = 'Changes, files, terminal and browser'

/**
 * Title bar of the design: the bar above the panel. The window moves by it, like by the bar of the sidebar. A task has
 * a ··· menu with Rename and what else it can do.
 */
export function TitleBar(props: TitleBarProps) {
  const moreButton = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const onRename = props.kind === 'task' ? props.onRename : undefined
  const actions: MenuRow[] = [
    ...(onRename ? [{ key: 'rename', icon: iconRename, name: 'Rename', onPick: () => setRenaming(true) }] : []),
    ...(props.more ?? []),
  ]
  return (
    <header className={props.sidebar?.macOS ? styles.barAlone : styles.bar}>
      {props.sidebar && (
        <button
          type="button"
          className={styles.action}
          aria-label="Show the sidebar"
          data-shortcut="⌘B"
          onClick={props.sidebar.onShow}
        >
          <Icon src={iconPanelLeft} />
        </button>
      )}
      {props.kind === 'task' ? (
        <>
          {props.onProject ? (
            <button
              type="button"
              className={styles.projectButton}
              title={`The tasks of ${props.project} by day`}
              onClick={props.onProject}
            >
              <Icon src={props.projectIcon} />
              <span className={styles.parent}>{props.project}</span>
            </button>
          ) : (
            <>
              <Icon src={props.projectIcon} />
              <span className={styles.parent}>{props.project}</span>
            </>
          )}
          <span className={styles.parent}>/</span>
          {renaming && onRename ? (
            <span className={styles.rename}>
              <RenameField
                value={props.title}
                label="Name of the task"
                onDone={(name) => {
                  setRenaming(false)
                  if (name && name !== props.title) onRename(name)
                }}
              />
            </span>
          ) : (
            <span className={styles.title}>{props.title}</span>
          )}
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
        {actions.length > 0 && (
          <button
            ref={moreButton}
            type="button"
            className={styles.action}
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="Rename, copy the branch, and more"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon src={iconMore} />
          </button>
        )}
        {props.panel && (
          <button
            type="button"
            className={styles.panelButton}
            aria-label="Tool panel"
            aria-pressed={props.panel.open}
            title={props.panel.dot ? `${PANEL_TITLE}. ${props.panel.dot}` : PANEL_TITLE}
            onClick={props.panel.onToggle}
          >
            {props.panel.open ? <span className={styles.lit} /> : <Icon src={iconPanelRight} />}
            {props.panel.dot && (
              <span className={styles.panelDot}>
                <Dot colour="var(--status-running)" label={props.panel.dot} />
              </span>
            )}
          </button>
        )}
      </span>
      {menuOpen && (
        <Menu
          anchor={moreButton}
          align="right"
          sections={[{ key: 'more', searched: false, rows: actions }]}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </header>
  )
}
