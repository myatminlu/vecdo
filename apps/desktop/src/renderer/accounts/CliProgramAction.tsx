import type { Agent } from '@vecdo/protocol'
import { bridge } from '../engine.ts'
import { INSTALL_PAGES } from '../first-launch/plan.ts'
import { BeginOrCancel } from '../parts/BeginOrCancel.tsx'
import { Button, StateMark } from '../parts/parts.tsx'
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
  /** Ends what runs, or takes back an update that waits for the agents of the CLI. */
  onCancel: () => Promise<void>
}) {
  const busy = maintenance ?? agent?.maintenance
  // What it waits for its row says, as it does what runs (`updateNote`).
  const waits = !busy && agent?.update?.state === 'waiting'
  const action = busy ?? (agent?.installable ? 'install' : waits || agent?.updateable ? 'update' : null)
  if (action) {
    return (
      <BeginOrCancel
        key={agent?.family} // the settings show one agent after the other in this place
        runs={!!busy || waits}
        begin={action === 'install' ? 'Install' : 'Update'}
        title={waits ? 'Do not update now' : undefined}
        onBegin={() => onMaintain(action)}
        onCancel={onCancel}
      />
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
export function CliUpdateNote({ note: { is, text, more } }: { note: NonNullable<ReturnType<typeof updateNote>> }) {
  const failed = is === 'failed'
  return (
    <span className={failed ? styles.failed : undefined} role={failed ? 'alert' : 'status'}>
      <StateMark is={is} label={more && `${text} ${more}`} />
      <span aria-hidden={more ? true : undefined}>{text}</span>
    </span>
  )
}
