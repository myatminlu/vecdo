import type { Agent } from '@vecdo/protocol'
import { bridge } from '../engine.ts'
import { INSTALL_PAGES } from '../first-launch/plan.ts'
import { Button } from '../parts/parts.tsx'
import styles from './CliProgramAction.module.css'
import type { CliAction, updateNote } from './cli-programs.ts'

export function CliProgramAction({
  agent,
  maintenance,
  onMaintain,
  onCancel,
}: {
  agent: Agent | null
  maintenance: CliAction | undefined
  onMaintain: (action: CliAction) => void
  /** Takes back an update that waits for the agents of the CLI. */
  onCancel: () => void
}) {
  const busy = maintenance ?? agent?.maintenance
  const action = busy ?? (agent?.installable ? 'install' : agent?.updateable ? 'update' : null)
  if (action === 'install') {
    return (
      <Button look="secondary" disabled={!!busy} onClick={() => onMaintain(action)}>
        {busy ? 'Installing…' : 'Install'}
      </Button>
    )
  }
  // It waits until its agents have finished their turn, which its row says: the only thing to do is to take it back.
  if (!busy && agent?.update?.state === 'waiting') {
    return (
      <Button look="ghost" title="Do not update now" onClick={onCancel}>
        Cancel
      </Button>
    )
  }
  if (action === 'update') {
    return (
      <Button look="secondary" disabled={!!busy} onClick={() => onMaintain(action)}>
        {busy ? 'Updating…' : 'Update'}
      </Button>
    )
  }
  const docs = agent?.path ? INSTALL_PAGES[agent.family] : null
  return (
    docs && (
      <Button look="ghost" onClick={() => void bridge?.open(docs)}>
        Update instructions
      </Button>
    )
  )
}

/**
 * What the row of a CLI says about its update (`updateNote`), the same in Accounts and in Settings. A failure is told to
 * who cannot see it, and looks like one; an update that only waits or runs is a quiet line.
 */
export function CliUpdateNote({ note }: { note: NonNullable<ReturnType<typeof updateNote>> }) {
  return note.failed ? (
    <span className={styles.failed} role="alert">
      {note.text}
    </span>
  ) : (
    <span role="status">{note.text}</span>
  )
}
