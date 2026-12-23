import type { EngineClient } from '@vecdo/client'
import type { Manages, Resumed, VecdoBot } from '@vecdo/protocol'
import { type ReactNode, useRef, useState } from 'react'
import iconBot from '../assets/icon-bot.svg'
import { Confirm } from '../parts/Confirm.tsx'
import type { MenuRow } from '../parts/Menu.tsx'
import type { Task } from '../shell/plan.ts'
import { MANAGERS } from './plan.ts'

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** What is asked before the bot and its tasks go on. */
type Asking = { kind: 'offline'; id: string; keys?: boolean } | { kind: 'keys'; id: string; tasks: Resumed['keys'] }

export interface BotActions {
  /** The one button: the bot is not woken, and all that it started pauses at a safe point. */
  stop: () => void
  resume: () => void
  /** "Hand to Vecdo Bot" or "Take back from Vecdo Bot", in the menu of a task. None while the bot is off. */
  taskRows: (task: Task) => MenuRow[]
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
  onProblem,
}: {
  client: EngineClient
  bot: VecdoBot | null
  /** The workspaces of the tasks that it leads. */
  led: ReadonlySet<string>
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

  const hand = (workspaceId: string, to: boolean) => {
    onProblem(null)
    client.request('bot.hand', { workspaceId, to }).catch((error: unknown) => onProblem(messageOf(error)))
  }

  const manage = (workspaceId: string, who: Manages) => {
    onProblem(null)
    client.request('bot.manage', { workspaceId, who }).catch((error: unknown) => onProblem(messageOf(error)))
  }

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
  }

  const taskRows = ({ workspace }: Task): MenuRow[] => {
    if (!bot?.on || !bot.chatId || workspace.archivedAt !== null || workspace.id === bot.workspaceId) return []
    // A task that one of its tasks split off belongs to that one, and comes back with it.
    if (led.has(workspace.id)) {
      if (workspace.leadChatId !== bot.chatId && !workspace.handedAt) return []
      const family = bot.board.families?.find(({ main }) => main.workspaceId === workspace.id)
      const other = family && MANAGERS.find(({ who }) => who !== family.manages)
      return [
        {
          key: 'bot',
          icon: iconBot,
          name: 'Take back from Vecdo Bot',
          title: 'Vecdo Bot does not lead it any more. It works on as your own task.',
          onPick: () => hand(workspace.id, false),
        },
        ...(other
          ? [
              {
                key: 'manage',
                icon: iconBot,
                name: other.who === 'bot' ? 'Let Vecdo Bot manage its tasks' : 'Let it manage its own tasks',
                title: other.title,
                onPick: () => manage(workspace.id, other.who),
              },
            ]
          : []),
      ]
    }
    return [
      {
        key: 'bot',
        icon: iconBot,
        name: 'Hand to Vecdo Bot',
        title: `Vecdo Bot watches it, goes on with it and writes to it, within its brakes. ${
          bot.answering
            ? 'It answers what can be undone and what you handed over. The rest comes to you.'
            : 'Its questions stay yours.'
        }`,
        onPick: () => hand(workspace.id, true),
      },
    ]
  }

  return {
    stop: () => once((id) => client.request('bot.stop', { id })),
    resume: () => once((id) => resume(id)),
    taskRows,
    manage,
    busy,
    dialog,
  }
}
