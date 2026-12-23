import type { EngineClient } from '@vecdo/client'
import type { Manages, Project, Resumed, VecdoBot, Workspace } from '@vecdo/protocol'
import { type ReactNode, useRef, useState } from 'react'
import iconBot from '../assets/icon-bot.svg'
import iconClock from '../assets/icon-clock.svg'
import { Confirm } from '../parts/Confirm.tsx'
import type { MenuRow } from '../parts/Menu.tsx'
import { projectIcon } from '../parts/parts.tsx'
import type { Task } from '../shell/plan.ts'
import { timeOfDay } from '../task/transcript.ts'
import { HandProject } from './HandProject.tsx'
import { backNote, morningWord, nextMorning, withLater } from './hand-overs.ts'
import { familyOf, MANAGERS, untilWord } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What is asked first: before the bot and its tasks go on, and before a whole project comes under it. */
type Asking =
  | { kind: 'offline'; id: string; keys?: boolean }
  | { kind: 'keys'; id: string; tasks: Resumed['keys'] }
  | { kind: 'project'; projectId: string }

export interface BotActions {
  /** The one button: the bot is not woken, and all that it started pauses at a safe point. */
  stop: () => void
  resume: () => void
  /**
   * In the menu of a task: "Hand to Vecdo Bot", always first, the same until the next morning, and all tasks of its
   * project, or "Take back from Vecdo Bot". None while the bot is off.
   */
  taskRows: (task: Task) => MenuRow[]
  /** The same for a whole project, in its menu. None for This computer, whose chats are handed over one by one. */
  projectRows: (project: Project) => MenuRow[]
  /** Who manages the tasks of a main chat that the bot leads: that chat first, or the bot directly. */
  manage: (workspaceId: string, who: Manages) => void
  /** While a request is on its way. */
  busy: boolean
  dialog: ReactNode
}

/** What the user can do with Vecdo Bot from anywhere in the window. The engine does it, once for each id. */
export function useBotActions({
  client,
  bot,
  led,
  projects,
  workspaces,
  onProblem,
}: {
  client: EngineClient
  bot: VecdoBot | null
  /** The workspaces of the tasks that it leads. */
  led: ReadonlySet<string>
  projects: readonly Project[]
  workspaces: readonly Workspace[]
  onProblem: (problem: string | null) => void
}): BotActions {
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  /** The id of the stop or the resume that is on its way, so that a second click asks for the same. */
  const going = useRef<string | null>(null)

  const once = (does: (id: string) => Promise<unknown>) => {
    if (going.current) return
    const id = crypto.randomUUID()
    going.current = id
    setBusy(true)
    onProblem(null)
    does(id)
      .catch((error: unknown) => onProblem(messageOf(error)))
      .finally(() => {
        going.current = null
        setBusy(false)
      })
  }

  const resume = async (id: string, said: { keys?: boolean; offline?: boolean } = {}) => {
    const { resumed } = await client.request('bot.resume', { id, ...said })
    if (resumed.offline)
      return setAsking({ kind: 'offline', id, ...(said.keys === undefined ? {} : { keys: said.keys }) })
    if (resumed.keys.length > 0) return setAsking({ kind: 'keys', id, tasks: resumed.keys })
    const failed = resumed.failed.map(({ title, why }) => `${title} could not go on: ${why}`)
    if (failed.length > 0) onProblem(failed.join(' '))
  }

  const run = (request: () => Promise<unknown>) => {
    onProblem(null)
    request().catch((error: unknown) => onProblem(messageOf(error)))
  }
  /** The tasks of a project that come with it. */
  const tasksOf = (projectId: string) =>
    workspaces.filter((workspace) => workspace.projectId === projectId && workspace.archivedAt === null)

  const manage = (workspaceId: string, who: Manages) => run(() => client.request('bot.manage', { workspaceId, who }))

  const close = () => setAsking((now) => (now === asking ? null : now))
  let dialog: ReactNode = null
  if (asking?.kind === 'offline') {
    const { id, keys } = asking
    dialog = (
      <Confirm
        key="offline"
        title="The internet is not there"
        action="Resume anyway"
        look="primary"
        onConfirm={() => resume(id, { offline: true, ...(keys === undefined ? {} : { keys }) })}
        onClose={close}
      >
        Vecdo cannot reach the provider of the agents now, so they could not work. Nothing was resumed, and Vecdo Bot
        stays stopped.
      </Confirm>
    )
  } else if (asking?.kind === 'keys') {
    const { id, tasks } = asking
    dialog = (
      <Confirm
        key="keys"
        title={tasks.length === 1 ? 'A task works with an API key' : `${tasks.length} tasks work with an API key`}
        action="Resume them too"
        look="primary"
        onConfirm={() => resume(id, { keys: true, offline: true })}
        onClose={close}
        other={{
          label: 'Without them',
          onClick: () =>
            void resume(id, { keys: false, offline: true }).catch((error: unknown) => onProblem(messageOf(error))),
        }}
      >
        An API key costs money for what the agent uses. Vecdo Bot itself never works with one.{' '}
        {tasks.map(({ title, account }) => `${title}: ${account}`).join(', ')}
      </Confirm>
    )
  } else if (asking?.kind === 'project') {
    const { projectId } = asking
    const project = projects.find(({ id }) => id === projectId)
    const tasks = tasksOf(projectId)
    if (project) {
      dialog = (
        <HandProject
          key={projectId}
          project={project}
          tasks={tasks.length}
          kept={tasks.filter(({ keptAt, handedAt }) => keptAt && !handedAt).length}
          answering={bot?.answering === true}
          onHand={(until) => client.request('bot.handProject', { projectId, to: true, until })}
          onClose={close}
        />
      )
    }
  }

  const does = bot?.answering
    ? 'It answers what can be undone and what you handed over. The rest comes to you.'
    : 'Its questions stay yours.'

  const taskRows = ({ workspace }: Task): MenuRow[] => {
    const { id: workspaceId, projectId } = workspace
    if (!bot?.on || !bot.chatId || workspace.archivedAt !== null || workspaceId === bot.workspaceId) return []
    const project = projects.find(({ id }) => id === projectId) ?? null
    const hand = (more: { to: boolean; until?: number }) =>
      run(() => client.request('bot.hand', { workspaceId, ...more }))
    if (led.has(workspaceId)) {
      const family = familyOf(bot, workspaceId)
      const other = family && MANAGERS.find(({ who }) => who !== family.manages)
      return [
        {
          key: 'bot',
          icon: iconBot,
          name: 'Take back from Vecdo Bot',
          note: backNote(workspace, project, bot.chatId),
          title: 'Vecdo Bot does not lead it any more. It works on as your own task.',
          onPick: () => hand({ to: false }),
        },
        ...(other
          ? [
              {
                key: 'manage',
                icon: iconBot,
                name: other.who === 'bot' ? 'Let Vecdo Bot manage its tasks' : 'Let it manage its own tasks',
                note: other.who === 'bot' ? 'The main chat is not woken' : 'Vecdo Bot only steps in',
                title: other.title,
                onPick: () => manage(workspaceId, other.who),
              },
            ]
          : []),
      ]
    }
    const now = Date.now()
    const title = `Vecdo Bot watches it, goes on with it and writes to it, within its brakes. ${does}`
    return [
      {
        ...{ key: 'bot', icon: iconBot, name: 'Hand to Vecdo Bot', note: 'This task, until I take it back', title },
        onPick: () => hand({ to: true }),
      },
      {
        ...{ key: 'bot-morning', icon: iconClock, name: `Hand over until ${timeOfDay(nextMorning(now))}`, title },
        note: `Until ${morningWord(now)}`,
        onPick: () => hand({ to: true, until: nextMorning(now) }),
      },
      ...(project && !project.computer && !project.handedAt
        ? [
            {
              ...{ key: 'bot-project', icon: projectIcon(project), name: `All tasks of ${project.name}…` },
              note: `${tasksOf(projectId).length} now, and those that begin later`,
              onPick: () => setAsking({ kind: 'project', projectId }),
            },
          ]
        : []),
    ]
  }

  const projectRows = (project: Project): MenuRow[] => {
    if (!bot?.on || !bot.chatId || project.computer) return []
    const { id: projectId, name, handedAt, handedUntil } = project
    const ask = () => setAsking({ kind: 'project', projectId })
    if (!handedAt)
      return [
        {
          ...{ key: 'bot', icon: iconBot, name: 'Hand to Vecdo Bot…', note: withLater(tasksOf(projectId).length) },
          title: `Vecdo Bot watches them, goes on with them and writes to them, within its brakes. ${does}`,
          onPick: ask,
        },
      ]
    return [
      {
        ...{ key: 'bot', icon: iconBot, name: 'Take back from Vecdo Bot' },
        note: `All tasks of ${name} are yours again`,
        title: 'Vecdo Bot leads none of them any more, also not those that it started. They work on as your own.',
        onPick: () => run(() => client.request('bot.handProject', { projectId, to: false })),
      },
      {
        ...{ key: 'bot-until', icon: iconClock, name: 'Change how long…' },
        note: handedUntil ? `Until ${untilWord(handedUntil)}` : 'It has no end',
        onPick: ask,
      },
    ]
  }

  return {
    stop: () => once((id) => client.request('bot.stop', { id })),
    resume: () => once((id) => resume(id)),
    taskRows,
    projectRows,
    manage,
    busy,
    dialog,
  }
}
