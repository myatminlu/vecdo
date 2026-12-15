import type { Agent } from '@vecdo/protocol'
import { bridge } from '../engine.ts'
import { INSTALL_PAGES } from '../first-launch/plan.ts'
import { Button } from '../parts/parts.tsx'
import type { CliAction } from './cli-programs.ts'

export function CliProgramAction({
  agent,
  maintenance,
  onMaintain,
}: {
  agent: Agent | null
  maintenance: CliAction | undefined
  onMaintain: (action: CliAction) => void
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
