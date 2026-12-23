import { type ChatEvent, offeredWhy } from '@vecdo/protocol'
import { createContext, useContext, useState } from 'react'
import iconFolder from '../assets/icon-folder-14.svg'
import { Button, Icon } from '../parts/parts.tsx'
import styles from './PreferenceLine.module.css'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Where the task of this chat is now, and how it goes to another project. `null` where nobody can move it. */
export const Moving = createContext<{
  projectId: string
  /** `tasks`: those of the chat that go along. */
  move: (projectId: string, tasks: readonly string[]) => Promise<unknown>
} | null>(null)

type Said = Omit<Extract<ChatEvent['event'], { type: 'task.moved' }>, 'type'> & {
  /** It went to where it came from. */
  back: boolean
  /** No later line says something else. */
  last: boolean
}

/** What the line says before and after the name of the project. */
export function movedWords({ did, by, from, back, tasks, why }: Said): [before: string, after: string] {
  if (did === 'offered')
    return ['All tasks of this chat are in ', `${offeredWhy(why)}. So only you move the chat there.`]
  if (back) return ['Moved back to ', '']
  if (by === 'engine') return ['Moved to ', `, where its tasks are. It was started in ${from.name}.`]
  const along = tasks.length === 0 ? '' : tasks.length === 1 ? ', with its task' : `, with ${tasks.length} of its tasks`
  return ['Moved to ', ` from ${from.name}${along}`]
}

/**
 * The task of this chat went to another project, by the user or by Vecdo, because all of its tasks are there: a chat
 * that was started in the wrong project, with Undo. Or Vecdo offers it, when agents may do more there.
 */
export function MovedLine(said: Said) {
  const { did, from, to, tasks, last } = said
  const here = useContext(Moving)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [before, after] = movedWords(said)
  const move = (projectId: string, along: readonly string[]) => {
    if (busy || !here) return
    setBusy(true)
    setProblem(null)
    here
      .move(projectId, along)
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false))
  }
  const undoes = did === 'moved' && here?.projectId === to.projectId
  const moves = did === 'offered' && here?.projectId === from.projectId
  return (
    <div className={styles.line}>
      <span className={styles.icon}>
        <Icon src={iconFolder} size={14} />
      </span>
      <span className={styles.words}>
        {before}
        <b className={styles.what}>{to.name}</b>
        {after}
        {problem && <span role="alert"> · {problem}</span>}
      </span>
      {last && (undoes || moves) && (
        <span className={styles.buttons} data-copy="skip">
          <Button
            look="ghost"
            disabled={busy}
            title={undoes ? `Back to ${from.name}. Vecdo does not move this chat by itself again.` : undefined}
            onClick={() => (undoes ? move(from.projectId, tasks) : move(to.projectId, []))}
          >
            {undoes ? 'Undo' : `Move to ${to.name}`}
          </Button>
        </span>
      )}
    </div>
  )
}
