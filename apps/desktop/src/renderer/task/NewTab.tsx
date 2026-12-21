import type { ReactNode } from 'react'
import type { Command } from '../composer/commands.ts'
import { NewConversation } from '../new-conversation/NewConversation.tsx'
import type { Place } from '../new-conversation/plan.ts'
import type { EngineState } from '../state/engine-state.ts'
import type { StartData } from '../state/same.ts'
import type { PendingTask } from './StartingTaskView.tsx'
import styles from './TaskView.module.css'

/** Nothing to do, as one function, so that the composer is not drawn again for a new one. */
const NOTHING = () => {}

/**
 * A new conversation in a tab beside the open tasks of its project, like a new tab of a browser: the tabs stay, the chat
 * is empty, and the composer is where it is in a task. Send makes the task, which then takes the place of the tab.
 */
export function NewTab({
  state,
  data,
  projectId,
  draftId,
  storageKey,
  initialPlace,
  initialAlso,
  tabBar,
  onStart,
  onSent,
  onAddAccount,
  onOpenAccounts,
  onCommand,
}: {
  state: EngineState
  data: StartData
  projectId: string
  draftId?: string | null
  storageKey: string
  initialPlace?: Place
  initialAlso?: readonly string[]
  tabBar: ReactNode
  onStart?: (pending: PendingTask) => void
  onSent?: (workspaceId: string) => void
  onAddAccount: () => void
  onOpenAccounts: () => void
  onCommand: (command: Command) => void
}) {
  return (
    <div className={styles.view}>
      {tabBar}
      <div className={styles.body}>
        <div className={styles.task}>
          <div className={styles.scroll} />
          <div className={styles.dock}>
            <NewConversation
              state={state}
              data={data}
              projectId={projectId}
              storageKey={storageKey}
              fromDraftId={draftId ?? null}
              initialPlace={initialPlace}
              initialAlso={initialAlso}
              inTab
              onStart={onStart}
              onOpen={onSent ?? NOTHING}
              onAddAccount={onAddAccount}
              onOpenAccounts={onOpenAccounts}
              onCommand={onCommand}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
