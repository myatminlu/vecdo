import type { ReactNode } from 'react'
import type { Command } from '../composer/commands.ts'
import { NewConversation } from '../new-conversation/NewConversation.tsx'
import type { EngineData, EngineState } from '../state/engine-state.ts'
import styles from './TaskView.module.css'

/**
 * A new conversation in a tab beside the open tasks of its project, like a new tab of a browser: the tabs stay, the chat
 * is empty, and the composer is where it is in a task. Send makes the task, which then takes the place of the tab.
 */
export function NewTab({
  state,
  data,
  projectId,
  storageKey,
  tabBar,
  onSent,
  onAddAccount,
  onOpenAccounts,
  onCommand,
}: {
  state: EngineState
  data: EngineData
  projectId: string
  storageKey: string
  tabBar: ReactNode
  onSent: (workspaceId: string) => void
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
              inTab
              onOpen={onSent}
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
