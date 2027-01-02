import { type ReactNode, useRef, useState } from 'react'
import iconBranch from '../assets/icon-branch-14.svg'
import iconBack from '../assets/icon-chevron-right-12.svg'
import iconHide from '../assets/icon-hide.svg'
import iconMore from '../assets/icon-more.svg'
import iconPanelLeft from '../assets/icon-panel-left.svg'
import iconPanelRight from '../assets/icon-panel-right.svg'
import iconRename from '../assets/icon-square-pen.svg'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import type { Pane } from '../parts/pane.ts'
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
        /** The user hid it: why it is in no list, or is there all the same, and one press shows it again. */
        hidden?: { words: string; onShow: () => void }
      }
    /** A page of its own, like New conversation, or one in a part of the app, like "Settings / Agents". */
    | {
        kind: 'page'
        /** The file of an icon, or a mark that draws itself, like that of Vecdo Bot. */
        icon: string | { mark: ReactNode }
        title: string
        parent?: string
        /** Quiet words after the title, like on which login Vecdo Bot works. */
        detail?: string
        /** What the page does, at the right, like Stop of Vecdo Bot. */
        action?: ReactNode
      }
  ) & {
    /**
     * The tool panel of a task: the panel button opens and closes it, and is lit while it is open. `dot`: a quiet dot
     * on the button for something new in the closed panel, like what an agent did in the browser, as the owner chose on
     * 2026-12-11 (5a). Its words are for screen readers and the tooltip. `name` and `title` when it is something else,
     * like the tasks beside the chat of Vecdo Bot.
     */
    panel?: { open: boolean; onToggle: () => void; dot?: string | undefined; name?: string; title?: string }
    /** While the sidebar is hidden: a button that shows it, after the buttons of macOS. */
    sidebar?: { macOS: boolean; onShow: () => void }
    /** What was there before a chat of the panel got the whole page: one press goes back to it. */
    back?: { title: string; onBack: () => void } | null
    /** It belongs to the page, whose keys its buttons share. Not while a chat lies over all of that. */
    pane?: Pane | undefined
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
    <header className={props.sidebar?.macOS ? styles.barAlone : styles.bar} data-pane={props.pane}>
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
      {props.back && (
        <button
          type="button"
          className={styles.back}
          aria-label={`Back to “${props.back.title}”`}
          title={`Back to “${props.back.title}”`}
          onClick={props.back.onBack}
        >
          <Icon src={iconBack} size={12} colour="currentColor" />
          <span className={styles.backTitle}>{props.back.title}</span>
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
          {props.hidden && (
            <button
              type="button"
              className={styles.hidden}
              title={`${props.hidden.words}. Press to show it again.`}
              aria-label={`${props.hidden.words}. Show it again`}
              onClick={props.hidden.onShow}
            >
              <Icon src={iconHide} />
            </button>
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
          {typeof props.icon === 'string' ? <Icon src={props.icon} /> : props.icon.mark}
          {props.parent && (
            <>
              <span className={styles.parent}>{props.parent}</span>
              <span className={styles.parent}>/</span>
            </>
          )}
          {props.detail === undefined ? (
            <span className={`${styles.title} ${styles.fill}`}>{props.title}</span>
          ) : (
            <>
              <span className={`${styles.title} ${styles.whole}`}>{props.title}</span>
              <span className={`${styles.parent} ${styles.fill}`} title={props.detail}>
                {props.detail}
              </span>
            </>
          )}
        </>
      )}
      <span className={styles.actions}>
        {props.kind === 'page' && props.action && <span className={styles.own}>{props.action}</span>}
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
            aria-label={props.panel.name ?? 'Tool panel'}
            aria-pressed={props.panel.open}
            title={[props.panel.title ?? PANEL_TITLE, props.panel.dot].filter(Boolean).join('. ')}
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
