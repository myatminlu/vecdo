import type { EngineClient } from '@vecdo/client'
import { mergedLabel, namesLine } from '../new-conversation/plan.ts'
import { Confirm } from '../parts/Confirm.tsx'

/** Asks before the merged branches go, which it names, and deletes them with "branch.cleanup". */
export function CleanUp({
  client,
  projectId,
  names,
  onClose,
}: {
  client: EngineClient
  projectId: string
  /** The merged branches that go, which the menu showed. */
  names: string[]
  onClose: () => void
}) {
  return (
    <Confirm
      title={`Delete ${mergedLabel(names.length)}?`}
      action="Delete"
      onConfirm={() => client.request('branch.cleanup', { projectId })}
      onClose={onClose}
    >
      {namesLine(names)}. All their work is in the main branch, so nothing is lost. Branches that a folder or a task has
      stay, and so do their copies on GitHub.
    </Confirm>
  )
}
