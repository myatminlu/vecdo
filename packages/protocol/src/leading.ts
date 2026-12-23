// Which tasks Vecdo Bot leads, as the owner decided on 2026-12-23: those that it started, and those that the user handed
// over, one by one or with their whole project. The engine goes by it and the apps show it, so both work it out here.

/** The longest time for which the user can hand something over. For longer they choose "Until I take it back". */
export const MOST_HANDED_MS = 7 * 24 * 60 * 60_000

/** What says who leads a task, as far as it counts now: nothing of what is not proven or whose time is over. */
export interface Leading {
  id: string
  projectId: string
  /** The main chat that split it off (`Workspace.leadChatId`). */
  leadChatId: string | null
  /** Since when the user has handed it over by itself (`Workspace.handedAt`). */
  handedAt?: number | null | undefined
  /** Since when they keep it for themselves, unless it is handed over now (`Workspace.keptAt`). */
  keptAt?: number | null | undefined
}

/**
 * The ids of the tasks that Vecdo Bot leads. The nearest word of the user counts, on the way from a task up through its
 * main chats: one that they handed over or that the bot started is the bot's, and else one that they keep is theirs,
 * each with what it split off. Where they said nothing on that way, it is the bot's when they handed over a project on it.
 * `botId`: the chat of Vecdo Bot. `projects`: those that are handed over. `placeOf`: the task of a chat.
 */
export function ledTasks(tasks: readonly Leading[], { botId, projects, placeOf }: LeadingBy): Set<string> {
  const known = new Map(tasks.map((task) => [task.id, task]))
  const isLed = (task: Leading): boolean => {
    const seen = new Set<string>()
    let withProject = false
    for (let at: Leading | undefined = task; at && !seen.has(at.id); ) {
      if (at.handedAt || at.leadChatId === botId) return true
      if (at.keptAt) return false
      withProject ||= projects.has(at.projectId)
      seen.add(at.id)
      const lead: string | undefined = at.leadChatId ? placeOf(at.leadChatId) : undefined
      at = lead === undefined ? undefined : known.get(lead)
    }
    return withProject
  }
  return new Set(tasks.filter(isLed).map(({ id }) => id))
}

interface LeadingBy {
  botId: string
  projects: ReadonlySet<string>
  placeOf: (chatId: string) => string | undefined
}
