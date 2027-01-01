import type { EngineClient } from '@vecdo/client'
import type { PauseLook, PauseState, Resumed } from '@vecdo/protocol'
import { createContext, type ReactNode, useCallback, useContext, useState } from 'react'
import iconPause from '../assets/icon-pause.svg'
import iconResume from '../assets/icon-resume.svg'
import { Confirm } from '../parts/Confirm.tsx'
import type { MenuRow } from '../parts/Menu.tsx'
import { Button } from '../parts/parts.tsx'
import styles from './Pause.module.css'
import {
  bannerWords,
  canPause,
  isPaused,
  jobsWords,
  type PauseView,
  pausedWords,
  pauseView,
  resumeButton,
  workingWords,
} from './pause-plan.ts'
import type { Task } from './plan.ts'

// Pause all, Pause selected and Resume all, as the owner decided on 2026-12-18 (design B1): a row at the bottom of the
// sidebar, and a banner at the top of the window while tasks are paused. The engine pauses and resumes; a request carries
// an id, so that asking twice does nothing twice. Which tasks are selected is for all that can be done with many of them
// (selection/), which pauses and resumes them through here.

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The row of the sidebar as it is now, for `PauseRow`. */
export const PauseRowContext = createContext<ReactNode>(null)

/** The tasks that the list above the row does not show, like those that its filters leave out, by their workspaces. */
export const NotListedContext = createContext<ReadonlySet<string>>(new Set())

/**
 * The row of the sidebar, where the sidebar puts it. It reads what it shows itself, so that the sidebar, which is drawn
 * again only for what it shows (state/same.ts), gets one element that stays the same and is left alone while the row
 * changes, like when a task begins to work.
 */
export function PauseRow() {
  return useContext(PauseRowContext)
}

/**
 * "Pause all" and "Resume all" of the row: every task, also those that the list above it does not show, because it is
 * filtered or the user hid them. Then the button says how many they are, so that nobody takes them for only the ones in
 * the list, and so it does when they are more than the words beside it say (`said`), or when it is `counted`.
 */
function AllButton({
  words,
  counted = false,
  tasks,
  said = tasks.length,
  look,
  title = '',
  disabled,
  onClick,
}: {
  words: string
  counted?: boolean
  tasks: readonly Task[]
  said?: number
  look: string | undefined
  title?: string
  disabled: boolean
  onClick: () => void
}) {
  const notListed = useContext(NotListedContext)
  const more = tasks.filter(({ workspace }) => notListed.has(workspace.id)).length
  const waits = tasks.length - said
  const also = [
    waits > 0 ? `Also ${waits} whose ${waits === 1 ? 'agent waits' : 'agents wait'} for you or for a command.` : '',
    more > 0 ? `Also ${more} that the list does not show.` : '',
  ]
  return (
    <button
      type="button"
      className={`${styles.action} ${look}`}
      title={[title, ...also].filter(Boolean).join('\n') || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {more > 0 || waits > 0 || counted ? `${words} ${tasks.length}` : words}
    </button>
  )
}

/** Hears what the engine did. Never called where the user thought better of it, or where it failed as a whole. */
type Resuming = (answer: Resumed) => void
/** The same of a pause. `except`: the chats that the user left out, because a command of theirs would end. */
type PausingDone = (answer: PauseState, except: readonly string[]) => void

/** What the user is asked before something happens. */
type Asking =
  /** Tasks whose agents run a command in the background, which a pause ends. */
  | { kind: 'jobs'; chatIds: string[] | null; tasks: PauseLook[]; done?: PausingDone | undefined }
  /** The internet is not there. */
  | { kind: 'offline'; id: string; chatIds: string[] | null; keys?: boolean; done?: Resuming | undefined }
  /** Tasks that work with an API key that has no budget for a month. */
  | { kind: 'keys'; id: string; chatIds: string[] | null; tasks: Resumed['keys']; done?: Resuming | undefined }

export interface Pausing {
  view: PauseView
  /** The row of the sidebar, `null` when nothing works and nothing is paused. */
  row: ReactNode
  /** The banner at the top of the window, `null` while nothing is paused. */
  banner: ReactNode
  /** What it asks before it pauses or resumes. */
  dialog: ReactNode
  /** Pause and Resume in the menu of a task. */
  taskRows: (task: Task) => MenuRow[]
  /** Pauses these chats, asking first what that would end. */
  pauseTasks: (chatIds: string[], done: PausingDone) => void
  /** Goes on with these, asking first what costs money. `done` then says what became of each. */
  resumeTasks: (chatIds: string[], done: Resuming) => void
  /** Goes on with one paused task, like Continue in its chat: the user chose it, also with an API key. */
  resumeTask: (chatId: string) => void
}

/** Everything of pausing and resuming for the window. */
export function usePause({
  client,
  tasks,
  pause,
  withBot,
  onSelect,
  onProblem,
}: {
  client: EngineClient
  tasks: readonly Task[]
  pause: PauseState
  /** The tasks that the stop of Vecdo Bot holds, by their workspaces, which go on with it. */
  withBot?: ReadonlySet<string>
  /** Shows the boxes of the tasks, to pause some of them. Nothing while they are there. */
  onSelect?: (() => void) | undefined
  onProblem: (problem: string | null) => void
}): Pausing {
  const view = pauseView(tasks, pause, withBot)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState(false)
  /** Only what still works, or is about to, can be paused. */
  const pausable = [...view.working, ...view.soon]

  const start = useCallback(
    async (chatIds: string[] | null, except: string[] = [], done?: PausingDone) => {
      onProblem(null)
      const answer = await client.request('pause.start', { id: crypto.randomUUID(), chatIds, except })
      done?.(answer, except)
    },
    [client, onProblem],
  )

  /** Pauses these chats, or all that work. Asks first when a command in the background would end. */
  const pauseNow = async (chatIds: string[] | null, done?: PausingDone) => {
    if (busy) return
    setBusy(true)
    try {
      const { tasks: looked } = await client.request('pause.look', { chatIds })
      const withJobs = looked.filter(({ jobs }) => jobs.length > 0)
      if (withJobs.length > 0) setAsking({ kind: 'jobs', chatIds, tasks: withJobs, done })
      else await start(chatIds, [], done)
    } catch (error) {
      onProblem(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  /** One request to resume, which is asked again with the same id after the user has answered what it asks. */
  const resume = async (
    id: string,
    chatIds: string[] | null,
    said: { keys?: boolean; offline?: boolean } = {},
    done?: Resuming,
  ) => {
    onProblem(null)
    const answer = await client.request('pause.resume', { id, chatIds, ...said })
    if (answer.offline)
      return setAsking({ kind: 'offline', id, chatIds, done, ...(said.keys === undefined ? {} : { keys: said.keys }) })
    if (answer.keys.length > 0) return setAsking({ kind: 'keys', id, chatIds, tasks: answer.keys, done })
    if (done) return done(answer)
    // What they paused by itself stays so by "Resume all", which the banner says: that is no problem.
    const failed = answer.failed
      .filter(({ reason }) => chatIds !== null || reason !== 'own')
      .map(({ title, why }) => `${title} could not go on: ${why}`)
    if (failed.length > 0) onProblem(failed.join(' '))
  }
  const resumeNow = (chatIds: string[] | null, said: { keys?: boolean } = {}, done?: Resuming) => {
    if (busy) return
    setBusy(true)
    resume(crypto.randomUUID(), chatIds, said, done)
      .catch((error: unknown) => onProblem(messageOf(error)))
      .finally(() => setBusy(false))
  }

  const working = workingWords(view)
  const resumes = resumeButton(view)
  /** Which ones go on, where the button names them and does not say so itself. */
  const resumed = resumes.chatIds ? resumes.tasks.map(({ chat }) => chat.title).join('\n') : ''
  const row = (
    <>
      {isPaused(view) && (
        <div className={styles.row} data-pause="paused">
          <span className={`${styles.words} ${styles.paused}`}>{pausedWords(view)}</span>
          <AllButton
            words={resumes.words}
            counted={resumes.counted}
            tasks={resumes.tasks}
            look={styles.primary}
            title={resumed}
            disabled={busy}
            onClick={() => resumeNow(resumes.chatIds)}
          />
        </div>
      )}
      {view.pausing.length > 0 && (
        <div
          className={styles.row}
          data-pause="pausing"
          title="Each agent ends the step that runs first, at most two minutes"
        >
          <span className={styles.words}>Pausing {view.pausing.length}…</span>
        </div>
      )}
      {working.count > 0 && (
        <div className={styles.row} data-pause="working">
          <span className={styles.words}>{working.words}</span>
          {onSelect && (
            <button type="button" className={styles.action} title="Choose which tasks to pause" onClick={onSelect}>
              Select
            </button>
          )}
          <AllButton
            words="Pause all"
            tasks={pausable}
            said={working.count}
            look={styles.secondary}
            title="Each agent ends the step that runs first. Questions are kept, and follow-ups and automations are held until you resume."
            disabled={busy}
            onClick={() => void pauseNow(null)}
          />
        </div>
      )}
    </>
  )

  const words = bannerWords(view)
  const banner = isPaused(view) ? (
    <div className={styles.banner} role="status" data-pause="banner">
      <span className={styles.bannerStrong}>{words.strong}</span>
      <span className={styles.bannerRest}>{words.rest}</span>
      <Button
        look="primary"
        disabled={busy}
        {...(resumed ? { title: resumed } : {})}
        onClick={() => resumeNow(resumes.chatIds)}
      >
        {resumes.counted ? `${resumes.words} ${resumes.tasks.length}` : resumes.words}
      </Button>
    </div>
  ) : null

  // Not what it asks next, like about API keys after the internet: only the question that was answered.
  const close = () => setAsking((now) => (now === asking ? null : now))
  let dialog: ReactNode = null
  if (asking?.kind === 'jobs') {
    const { chatIds, tasks: withJobs, done } = asking
    const { title, lines } = jobsWords(withJobs)
    const except = withJobs.map(({ chatId }) => chatId)
    // Without them nothing is left to pause, when only such tasks were chosen.
    const others = chatIds === null ? pausable.length > except.length : chatIds.some((id) => !except.includes(id))
    dialog = (
      <Confirm
        key="jobs"
        title={title}
        action="Pause anyway"
        look="primary"
        onConfirm={() => start(chatIds, [], done)}
        onClose={close}
        {...(others
          ? {
              other: {
                label: withJobs.length === 1 ? 'Leave it out' : 'Leave them out',
                onClick: () => void start(chatIds, except, done).catch((error: unknown) => onProblem(messageOf(error))),
              },
            }
          : {})}
      >
        A command that an agent runs in the background ends when its task is paused, like a server or a watcher. The
        agent hears of it when the task goes on, and can start it again.
        <ul className={styles.jobs}>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Confirm>
    )
  } else if (asking?.kind === 'offline') {
    const { id, chatIds, keys, done } = asking
    dialog = (
      // Each question is a dialog of its own, so that the one after it does not begin as busy as this one ended.
      <Confirm
        key="offline"
        title="The internet is not there"
        action="Resume anyway"
        look="primary"
        onConfirm={() => resume(id, chatIds, { offline: true, ...(keys === undefined ? {} : { keys }) }, done)}
        onClose={close}
      >
        Vecdo cannot reach the provider of the agents now, so they could not work. Nothing was resumed. When they go on
        without the internet, they wait for the network and try then.
      </Confirm>
    )
  } else if (asking?.kind === 'keys') {
    const { id, chatIds, tasks: withKeys, done } = asking
    const only = (chatIds ?? resumes.tasks).length <= withKeys.length
    dialog = (
      <Confirm
        key="keys"
        title={withKeys.length === 1 ? 'A task works with an API key' : `${withKeys.length} tasks work with an API key`}
        action={only ? 'Resume' : 'Resume them too'}
        look="primary"
        onConfirm={() => resume(id, chatIds, { keys: true, offline: true }, done)}
        onClose={close}
        {...(only
          ? {}
          : {
              other: {
                label: 'Without them',
                onClick: () =>
                  void resume(id, chatIds, { keys: false, offline: true }, done).catch((error: unknown) =>
                    onProblem(messageOf(error)),
                  ),
              },
            })}
      >
        An API key costs money for what the agent uses. With a monthly budget, in Settings › Accounts, Vecdo does not
        ask this.
        <ul className={styles.jobs}>
          {withKeys.map(({ chatId, title, account }) => (
            <li key={chatId}>
              {title}: {account}
            </li>
          ))}
        </ul>
      </Confirm>
    )
  }

  const taskRows = ({ chat }: Task): MenuRow[] => {
    if (chat.status === 'paused')
      return [{ key: 'resume', icon: iconResume, name: 'Resume', onPick: () => resumeNow([chat.id], { keys: true }) }]
    if (!canPause(chat) || pause.pausing.includes(chat.id)) return []
    return [
      {
        key: 'pause',
        icon: iconPause,
        name: 'Pause',
        title: chat.lined
          ? 'It does not go on by itself until you resume it.'
          : 'Its agent ends the step that runs first. What it waits for is kept.',
        onPick: () => void pauseNow([chat.id]),
      },
    ]
  }

  return {
    view,
    row: isPaused(view) || view.pausing.length > 0 || working.count > 0 ? row : null,
    banner,
    dialog,
    taskRows,
    pauseTasks: (chatIds, done) => void pauseNow(chatIds, done),
    resumeTasks: (chatIds, done) => resumeNow(chatIds, {}, done),
    resumeTask: (chatId) => resumeNow([chatId], { keys: true }),
  }
}
