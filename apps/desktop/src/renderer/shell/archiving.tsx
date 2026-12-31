import type { EngineClient } from '@vecdo/client'
import { type Params, RequestError, type TaskLosses } from '@vecdo/protocol'
import { type ReactNode, useState } from 'react'
import { Confirm } from '../parts/Confirm.tsx'
import styles from './archiving.module.css'

// Archiving a task, the same wherever the app offers it. Its folder goes, and with it what git ignores there and nothing
// makes again, like `.env` or a folder of data, and a repository that an agent cloned there, of which nobody has a copy.
// The engine archives no task with such files until somebody names them (`workspace.losses`), so nothing is asked where
// nothing is lost, and else the user reads the names, never what is in the files, and can hide the task instead, which
// keeps all of it.

/** A task that can be archived, as its dialog speaks of it. */
export interface Archivable {
  id: string
  title: string
  /** The user hid it before: then keeping it hidden is the other way, and not hiding it. */
  hidden: boolean
}

/** What to ask for. `losing`: the names of the files that may go for good, `null` for whatever is there. */
export const archiveParams = (id: string, losing: string[] | null): Params<'workspace.archive'> =>
  losing?.length === 0 ? { id } : { id, losing }

/** Archives a task, or gives back what would go for good, in which case nothing happened. Rejects with any other reason. */
export async function archiveOrLosses(
  client: EngineClient,
  id: string,
  losing: string[] | null = [],
): Promise<TaskLosses | null> {
  try {
    await client.request('workspace.archive', archiveParams(id, losing))
    return null
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== 'invalid') throw error
    // It was refused for another reason when nothing would be lost, or by an engine from before this.
    const [losses] = await client.request('workspace.losses', { workspaceIds: [id] }).catch(() => [])
    if (!losses || (losses.known && losses.names.length === 0)) throw error
    return losses
  }
}

/** Archives tasks, and asks first where files would go for good. */
export function useArchive({
  client,
  onArchived,
  onHide,
  onProblem,
}: {
  client: EngineClient
  /** It is archived. `without`: the files that went for good with it, `null` where nobody knows which. */
  onArchived: (task: Archivable, without: string[] | null) => void
  /** The user hides it instead. */
  onHide: (task: Archivable) => void
  onProblem: (error: unknown) => void
}): {
  /** Done once it is archived, was refused, or the user is asked. */
  archive: (task: Archivable) => Promise<void>
  dialog: ReactNode
} {
  const [asking, setAsking] = useState<{ task: Archivable; losses: TaskLosses } | null>(null)
  const archive = async (task: Archivable, losing: string[] | null = []) => {
    try {
      const losses = await archiveOrLosses(client, task.id, losing)
      if (losses) setAsking({ task, losses })
      else onArchived(task, losing)
    } catch (error) {
      onProblem(error)
    }
  }
  const dialog = asking && (
    <LosingFiles
      {...asking}
      onHide={() => onHide(asking.task)}
      // Asked anew when there are other files by then: only what stood here may go.
      onArchive={() => void archive(asking.task, asking.losses.known ? asking.losses.names : null)}
      onClose={() => setAsking(null)}
    />
  )
  return { archive: (task) => archive(task), dialog }
}

/** So many names stand in the dialog, which scrolls. The others are a number. */
const NAMED = 40

/** The names of files that would go for good, each on a line of its own. */
export function FileNames({ names, most = NAMED }: { names: readonly string[]; most?: number }) {
  if (names.length === 0) return null
  const more = names.length - most
  return (
    <ul className={styles.names}>
      {names.slice(0, most).map((name) => (
        <li key={name}>
          <bdi className={styles.name}>{name}</bdi>
        </li>
      ))}
      {more > 0 && <li>and {more} more</li>}
    </ul>
  )
}

/** Before files go for good with a task: which they are, and the way that keeps them, on which the keys start. */
export function LosingFiles({
  task: { title, hidden },
  losses: { names, known },
  onHide,
  onArchive,
  onClose,
}: {
  task: Archivable
  losses: TaskLosses
  onHide: () => void
  onArchive: () => void
  onClose: () => void
}) {
  return (
    <Confirm
      title={
        known
          ? `Archive “${title}” without ${names.length === 1 ? 'this file' : 'these files'}?`
          : `Archive “${title}”, whose folder Vecdo cannot read?`
      }
      action={hidden ? 'Keep it hidden' : 'Hide instead'}
      look="primary"
      onConfirm={async () => {
        if (!hidden) onHide()
      }}
      other={{ label: 'Archive anyway', onClick: onArchive }}
      onClose={onClose}
    >
      <p>
        {known
          ? `Vecdo keeps no copy of ${names.length === 1 ? 'it' : 'them'}. The folder of the task goes, and ${names.length === 1 ? 'this goes' : 'these go'} for good with it:`
          : 'So it cannot say what would go for good with it. Files that git ignores, like .env, and other repositories in it have no copy anywhere else.'}
      </p>
      <FileNames names={names} />
      <p>A hidden task is out of the lists too, and keeps its folder with everything in it.</p>
    </Confirm>
  )
}
