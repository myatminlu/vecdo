import { atTime } from '@vecdo/protocol'
import { useState } from 'react'
import iconArchive from '../assets/icon-archive.svg'
import iconHide from '../assets/icon-hide.svg'
import iconMore from '../assets/icon-more.svg'
import { cardBeside } from '../board/keys.ts'
import { Dot, Icon } from '../parts/parts.tsx'
import { TaskMark } from '../parts/TaskMark.tsx'
import { markOf, standsWords } from '../parts/task-marks.ts'
import page from '../project/ProjectHome.module.css'
import { Lead, SELECT_LINE, SelectBox } from '../selection/Selection.tsx'
import { hiddenWords } from '../shell/hiding.ts'
import { useIsOpen } from '../shell/open-task.ts'
import { isUnreadChat } from '../shell/plan.ts'
import styles from './PutAwayRow.module.css'
import type { PutAway } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * A task that is hidden or archived, on the page of all of them and on the page of its project: which of the two it is by
 * its icon, and beside it the one press that brings it back. A press on the row opens its chat, which can be read either
 * way. Where Vecdo cannot restore one, the row says why, and stays.
 */
export function PutAwayRow({
  put: { task, is, at },
  project = null,
  when,
  colour,
  menuOpen,
  onOpen,
  onMenu,
  onBack,
}: {
  put: PutAway
  /** The name of its project, where the page is not about that one. */
  project?: string | null
  /** When it was put away, as the list says it: the time under a day, else the day. */
  when: string
  /** Of the agent that worked on it last, for its mark while it works. */
  colour: string
  menuOpen: boolean
  onOpen: () => void
  /** Opens what can be done with it under `anchor`. */
  onMenu: (anchor: HTMLElement) => void
  /** Shows it in the lists again, or restores it. Rejects with why it could not. */
  onBack: () => Promise<void> | void
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { workspace, chat } = task
  const hidden = is === 'hidden'
  const kind = hiddenWords(task) ?? 'Archived'
  const unread = hidden && isUnreadChat(chat)
  const isOpen = useIsOpen(workspace.id)
  /** A copy of a folder has its branch only in Vecdo's own history, which the user never uses. */
  const branch = workspace.copy ? '' : workspace.branch
  const since = `${hidden ? 'Hidden' : 'Archived'} ${atTime(at)}`
  const back = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await onBack()
    } catch (error) {
      setProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <li>
      <div className={`${page.archivedRow} ${SELECT_LINE}`}>
        <SelectBox id={workspace.id} title={chat.title} />
        <button
          type="button"
          data-card
          data-select={workspace.id}
          className={`${page.row} ${unread ? page.unreadRow : ''}`}
          aria-current={isOpen || undefined}
          title={`${chat.title}\n${since}`}
          aria-label={[chat.title, project, branch, since, hidden && standsWords(chat), unread && 'Unread']
            .filter(Boolean)
            .join('. ')}
          onClick={onOpen}
          onContextMenu={(event) => {
            event.preventDefault()
            onMenu(event.currentTarget)
          }}
        >
          <Lead>
            <span className={styles.kind} role="img" aria-label={kind} title={kind}>
              <Icon src={hidden ? iconHide : iconArchive} />
            </span>
          </Lead>
          <span className={page.words}>
            <span className={page.what}>{chat.title}</span>
            {(project || branch) && (
              <span className={page.leftText}>{[project, branch].filter(Boolean).join(' · ')}</span>
            )}
          </span>
          {/* To hide one stops nothing, so it can work. */}
          {hidden && <TaskMark is={markOf(chat)} colour={colour} says={standsWords(chat)} />}
          {unread && <Dot colour="var(--status-running)" size={7} label="Unread" />}
          <span className={styles.when}>{when}</span>
        </button>
        <button
          type="button"
          className={styles.back}
          aria-label={`${hidden ? 'Show' : 'Restore'} ${chat.title}${hidden ? ' again' : ''}`}
          title={
            hidden
              ? 'The sidebar and the Board have it again'
              : 'Its folder comes back, with its branch and its changes, and the lists have it again'
          }
          disabled={busy}
          onClick={(event) => {
            // This row goes, and with it what has the keyboard.
            cardBeside(event.currentTarget)?.focus()
            void back()
          }}
        >
          {hidden ? 'Show again' : busy ? 'Restoring…' : 'Restore'}
        </button>
        <button
          type="button"
          className={page.more}
          aria-label={`What to do with ${chat.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => onMenu(event.currentTarget)}
        >
          <Icon src={iconMore} />
        </button>
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {hidden ? 'It is still hidden' : 'It is still archived'}: {problem}
        </p>
      )}
    </li>
  )
}
