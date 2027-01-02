import type { EngineClient } from '@vecdo/client'
import type { Account, Project } from '@vecdo/protocol'
import { type ReactNode, useCallback, useEffect, useEffectEvent, useState } from 'react'
import { keptFile, type Outgoing } from '../composer/chips.ts'
import type { Choice } from '../composer/choice.ts'
import { bridge } from '../engine.ts'
import { useGit } from '../git/useGit.ts'
import type { Place } from '../new-conversation/plan.ts'
import { accountColour, Button } from '../parts/parts.tsx'
import { thisComputer } from '../where.ts'
import { Conversation } from './Conversation.tsx'
import { shownWith } from './on-its-way.ts'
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

/** How often the view asks how far the engine is with getting git. */
const LOOK_MS = 1_000

/**
 * How far Vecdo is with getting git, which every task needs, for the first task on a Windows without it, from 0 to 1.
 * `null` when none comes, as nearly always.
 */
function useGettingGit(client: EngineClient, creating: boolean): number | null {
  const [part, setPart] = useState<number | null>(null)
  useEffect(() => {
    if (!creating) return
    let gone = false
    const look = () =>
      client.request('git.find', {}).then(
        ({ getting }) => !gone && setPart(getting ?? null),
        () => {}, // the task itself says what is wrong
      )
    const timer = setInterval(() => void look(), LOOK_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [client, creating])
  return creating ? part : null
}

/**
 * Optimistic chat view shown immediately when the user presses Send in New conversation or a new draft tab.
 * Renders the user's message and working progress in the exact `TaskView` layout until the real task takes over.
 */
export function StartingTaskView({
  client,
  pending,
  project,
  allAccounts,
  tabBar,
  onRetry,
  onEdit,
  onOpenCreated,
  onDismiss,
}: {
  client: EngineClient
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
  const git = useGettingGit(client, pending.stage === 'creating')
  const userBlock: Block = {
    ...{ type: 'user', key: `pending:${pending.turnId}`, text: outgoing.words, about: null, at: pending.createdAt },
    ...shownWith(outgoing),
  }

  // The same from one drawing to the next, or its pictures would be made anew each time.
  const readAttachment = useCallback(
    async (id: string) => {
      const file = outgoing.files.find((other) => other.id === id) ?? keptFile(id)
      if (!file) throw new Error('File is no longer in memory.')
      return { mediaType: file.mediaType, data: file.data }
    },
    [outgoing],
  )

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
            git !== null
              ? git < 1
                ? `Downloading Git · ${Math.floor(git * 100)}%`
                : 'Setting up Git…'
              : project.git && pending.place.kind === 'from'
                ? 'Preparing workspace & branch…'
                : 'Preparing workspace…',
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
                <NotStarted {...{ client, pending, onRetry, onEdit, onOpenCreated, onDismiss }} />
              ) : (
                <div className={styles.waits}>
                  <span>
                    {git === null
                      ? 'Preparing workspace… The composer will be ready in a moment.'
                      : 'Every task needs Git, and this computer has none, so Vecdo gets it now, only this once. Your task then starts by itself.'}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Why the task did not start, and what one can do about it. On a Mac without git that is a press that gets it, after which
 * the task starts by itself, so nobody has to know a command of the terminal. On Windows each try gets it.
 */
function NotStarted({
  client,
  pending,
  onRetry,
  onEdit,
  onOpenCreated,
  onDismiss,
}: Omit<Parameters<typeof StartingTaskView>[0], 'project' | 'allAccounts' | 'tabBar'>) {
  const git = useGit(bridge?.platform === 'win32' ? null : client)
  /** The user pressed "Install git" here, for this task. */
  const [waits, setWaits] = useState(false)
  const lacksGit = git.there === false && (git.offer ?? git.comes) !== null
  const start = useEffectEvent(onRetry)
  useEffect(() => {
    if (!waits || !git.there) return
    setWaits(false)
    start()
  }, [waits, git.there])
  const { comes } = git
  return (
    <div className={styles.startingError} data-look={lacksGit ? 'asks' : undefined} role={comes ? 'status' : 'alert'}>
      <p className={styles.startingErrorText}>
        {!lacksGit
          ? pending.error || 'The task could not be started. Please try again.'
          : comes
            ? `Installing git${comes.part === null ? '…' : `, ${Math.floor(comes.part * 100)}%.`} ${waits ? 'Your task then starts by itself.' : ''}`
            : git.problem
              ? `Git could not be installed. ${git.problem}`
              : `Every task needs git, and it is not on ${thisComputer()} yet. Your task starts by itself once it is here.`}
      </p>
      <div className={styles.startingActions}>
        {lacksGit ? (
          !comes && (
            <Button
              look="ember"
              onClick={() => {
                setWaits(true)
                git.get()
              }}
            >
              {git.problem ? 'Try again' : 'Install git'}
            </Button>
          )
        ) : (
          <Button look="ember" onClick={onRetry}>
            Try again
          </Button>
        )}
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
  )
}
