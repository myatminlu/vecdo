import type { Account, Project } from '@vecdo/protocol'
import type { ReactNode } from 'react'
import { keptFile, keptFolder, type Outgoing } from '../composer/chips.ts'
import type { Choice } from '../composer/choice.ts'
import type { Place } from '../new-conversation/plan.ts'
import { accountColour, Button } from '../parts/parts.tsx'
import { Conversation } from './Conversation.tsx'
import styles from './TaskView.module.css'
import type { Block } from './transcript.ts'

/** Client-side state for a new task whose workspace/chat/first turn are starting immediately after Send. */
export interface PendingTask {
  workspaceId: string
  chatId: string
  turnId: string
  projectId: string
  title: string
  fromDraftId: string | null
  storageKey: string
  rawText: string
  outgoing: Outgoing
  place: Place
  repositories: readonly string[]
  choice: Choice
  createdAt: number
  stage: 'creating' | 'ready' | 'failed'
  error: string | null
  /** Set once `workspace` and `chat` exist in the engine (for example if `turn.start` failed afterwards). */
  createdChatId: string | null
}

/**
 * Optimistic chat view shown immediately when the user presses Send in New conversation or a new draft tab.
 * Renders the user's message and working progress in the exact `TaskView` layout until the real task takes over.
 */
export function StartingTaskView({
  pending,
  project,
  allAccounts,
  tabBar,
  onRetry,
  onEdit,
  onOpenCreated,
  onDismiss,
}: {
  pending: PendingTask
  project: Project
  allAccounts: Account[]
  tabBar: ReactNode
  onRetry: () => void
  onEdit: () => void
  onOpenCreated: () => void
  onDismiss: () => void
}) {
  const { outgoing } = pending
  const userBlock: Block = {
    type: 'user',
    key: `pending:${pending.turnId}`,
    text: outgoing.words,
    about: null,
    at: pending.createdAt,
    ...(outgoing.files.length > 0
      ? {
          attachments: outgoing.files.map(({ id, name, mediaType, size }) => ({
            id,
            name,
            mediaType,
            size,
          })),
        }
      : {}),
    ...(outgoing.folders.length > 0
      ? {
          folders: outgoing.folders.flatMap((path) => {
            const folder = keptFolder(path)
            return folder ? [folder] : []
          }),
        }
      : {}),
    ...(outgoing.chips.length > 0 ? { chips: outgoing.chips } : {}),
  }

  const readAttachment = async (id: string) => {
    const file = outgoing.files.find((other) => other.id === id) ?? keptFile(id)
    if (!file) throw new Error('File is no longer in memory.')
    return { mediaType: file.mediaType, data: file.data }
  }

  const nameOf = (id: string) => {
    const account = allAccounts.find((other) => other.id === id) ?? null
    return { account, name: account?.label ?? 'An account that was removed' }
  }

  const turn =
    pending.stage === 'failed'
      ? null
      : {
          worked: { ms: 0, since: pending.createdAt },
          waiting: false,
          colour: accountColour(pending.choice.account),
          label:
            project.git && pending.place.kind === 'from' ? 'Preparing workspace & branch…' : 'Preparing workspace…',
        }

  return (
    <div className={styles.beside}>
      <div className={styles.view}>
        {tabBar}
        <div className={styles.body}>
          <div className={styles.task}>
            <div className={styles.scroll}>
              <Conversation
                blocks={[userBlock]}
                nameOf={nameOf}
                turn={turn}
                folder={null}
                computer={project.computer}
                onContinue={null}
                readAttachment={readAttachment}
              />
            </div>
            <div className={styles.dockUnderChat}>
              {pending.stage === 'failed' ? (
                <div className={styles.startingError} role="alert">
                  <p className={styles.startingErrorText}>
                    {pending.error || 'The task could not be started. Please try again.'}
                  </p>
                  <div className={styles.startingActions}>
                    <Button look="ember" onClick={onRetry}>
                      Try again
                    </Button>
                    {pending.createdChatId ? (
                      <Button look="secondary" onClick={onOpenCreated}>
                        Open task
                      </Button>
                    ) : (
                      <Button look="secondary" onClick={onEdit}>
                        Back to edit
                      </Button>
                    )}
                    <Button look="ghost" onClick={onDismiss}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              ) : (
                <div className={styles.waits}>
                  <span>Preparing workspace… The composer will be ready in a moment.</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
