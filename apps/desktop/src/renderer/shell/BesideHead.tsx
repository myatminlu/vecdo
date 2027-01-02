import { useRef, useState } from 'react'
import iconBack from '../assets/icon-chevron-right.svg'
import iconClose from '../assets/icon-close.svg'
import iconExpand from '../assets/icon-expand.svg'
import iconHide from '../assets/icon-hide.svg'
import iconMore from '../assets/icon-more.svg'
import iconTools from '../assets/icon-panel-right.svg'
import iconRename from '../assets/icon-square-pen.svg'
import { Menu, type MenuRow } from '../parts/Menu.tsx'
import { Dot, Icon } from '../parts/parts.tsx'
import { RenameField } from '../parts/RenameField.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf, standsWords } from '../parts/task-marks.ts'
import styles from './BesideHead.module.css'
import type { Task } from './plan.ts'

/** What is beside the chat in the panel, like its changes: the words of the button, as in the title bar. */
const TOOLS = 'Changes, files, terminal and browser'

/**
 * The head of the chat that came in from the right: which task it is, and what is done with the panel. "Open task" always
 * stands there with its words, as the owner asked on 2027-01-01, so that who wants all of it finds the way without looking.
 */
export function BesideHead({
  task,
  colour,
  project,
  narrow,
  name,
  onWhole,
  onClose,
  back,
  hidden,
  more,
  onRename,
  tools,
}: {
  task: Task
  /** Of the account that worked on it last, for its mark. */
  colour: string
  project: string
  /** Its tools are in the menu then, so that the name of the task has room. */
  narrow: boolean
  /** What it is, for the button that gives it the whole page. */
  name: 'task' | 'chat'
  onWhole: () => void
  onClose: () => void
  /** The chat from which this one was opened here. */
  back: { title: string; onBack: () => void } | null
  /** The user hid it: why it is in no list, or is there all the same. */
  hidden: { words: string; onShow: () => void } | null
  more: MenuRow[]
  onRename: (title: string) => void
  /** None for an archived task, which has no folder to look into. */
  tools: { open: boolean; onToggle: () => void; dot: string | undefined } | null
}) {
  const { chat } = task
  const moreButton = useRef<HTMLButtonElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const rows: MenuRow[] = [
    ...(narrow && tools
      ? [{ key: 'tools', icon: iconTools, name: 'Tool panel', note: TOOLS, onPick: tools.onToggle }]
      : []),
    { key: 'rename', icon: iconRename, name: 'Rename', onPick: () => setRenaming(true) },
    ...more,
  ]
  const dot = tools?.dot && (
    <span className={styles.dot}>
      <Dot colour="var(--status-running)" label={tools.dot} />
    </span>
  )
  return (
    <header className={styles.head}>
      {back && (
        <button
          type="button"
          className={styles.back}
          aria-label={`Back to “${back.title}”`}
          title={`Back to “${back.title}”`}
          onClick={back.onBack}
        >
          <Icon src={iconBack} />
        </button>
      )}
      <TaskMark is={markOf(chat)} colour={colour} says={standsWords(chat)} />
      {renaming ? (
        <span className={styles.rename}>
          <RenameField
            value={chat.title}
            label="Name of the task"
            onDone={(next) => {
              setRenaming(false)
              if (next && next !== chat.title) onRename(next)
            }}
          />
        </span>
      ) : (
        <h2 className={styles.title} title={`${chat.title}\n${project}`}>
          {chat.title}
        </h2>
      )}
      {hidden && (
        <button
          type="button"
          className={styles.button}
          title={`${hidden.words}. Press to show it again.`}
          aria-label={`${hidden.words}. Show it again`}
          onClick={hidden.onShow}
        >
          <Icon src={iconHide} />
        </button>
      )}
      {!narrow && !renaming && <span className={styles.project}>{project}</span>}
      <span className={styles.space} />
      <button
        ref={moreButton}
        type="button"
        className={styles.button}
        aria-label="More"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Rename, copy the branch, and more"
        onClick={() => setMenuOpen(!menuOpen)}
      >
        <Icon src={iconMore} />
        {narrow && dot}
      </button>
      {tools && !narrow && (
        <button
          type="button"
          className={styles.button}
          aria-label="Tool panel"
          aria-pressed={tools.open}
          title={[TOOLS, tools.dot].filter(Boolean).join('. ')}
          onClick={tools.onToggle}
        >
          <Icon src={iconTools} colour={tools.open ? 'var(--text-main)' : undefined} />
          {dot}
        </button>
      )}
      <button
        type="button"
        className={styles.whole}
        data-shortcut="⇧⌘↩"
        title={`The whole page for this ${name}`}
        onClick={onWhole}
      >
        <Icon src={iconExpand} size={14} colour="currentColor" />
        Open {name}
      </button>
      <button type="button" className={styles.button} aria-label="Close" title="Close (Esc)" onClick={onClose}>
        <Icon src={iconClose} />
      </button>
      {menuOpen && (
        <Menu
          anchor={moreButton}
          align="right"
          sections={[{ key: 'more', searched: false, rows }]}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </header>
  )
}
