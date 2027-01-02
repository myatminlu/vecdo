// Which tasks Vecdo Bot leads, as the owner decided on 2026-12-23: those that it started, and those that the user handed
// over, one by one, with their whole project or, since 2026-12-24, all at once. The engine goes by it and the apps show
// it, so both work it out here.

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

/** A project, as far as it says who leads its tasks. */
export interface LeadingProject {
  id: string
  /** This computer, whose chats are handed over one by one and never as a whole. */
  computer?: boolean | undefined
  /** Since when the user has handed it over (`Project.handedAt`). */
  handedAt?: number | null | undefined
}

/**
 * Whether Vecdo Bot leads a whole project: the user handed it over by itself, or with everything and did not take it back
 * since. Never This computer.
 */
export function leadsProject({ id, computer, handedAt }: LeadingProject, everything: LeadingBy['everything']): boolean {
  if (computer) return false
  return !!handedAt || (!!everything && !everything.kept.includes(id))
}

/**
 * The ids of the tasks that Vecdo Bot leads. The nearest word of the user counts, on the way from a task up through its
 * main chats: one that they handed over or that the bot started is the bot's, and else one that they keep is theirs,
 * each with what it split off. Where they said nothing on that way, it is the bot's when they handed over a project on it.
 * While everything is handed over, that is every project but This computer, and only what they took back since is theirs:
 * what they kept before counts again when it is over.
 */
export function ledTasks(tasks: readonly Leading[], { botId, projects, placeOf, everything }: LeadingBy): Set<string> {
  const known = new Map(tasks.map((task) => [task.id, task]))
  const kept = everything ? new Set(everything.kept) : null
  const handed = new Set(projects.filter((project) => leadsProject(project, everything)).map(({ id }) => id))
  const isLed = (task: Leading): boolean => {
    let withProject = false
    for (const at of upwards(task, known, placeOf)) {
      if (at.handedAt || at.leadChatId === botId) return true
      if (kept ? kept.has(at.id) : at.keptAt) return false
      withProject ||= handed.has(at.projectId)
    }
    return withProject
  }
  return new Set(tasks.filter(isLed).map(({ id }) => id))
}

/**
 * The ids of those that Vecdo Bot leads and in which the user is not asked, because everything is handed over. Not in a
 * chat of This computer, nor in a project or a task that they took back since, with what that one split off: these ask
 * them, also when they were handed over by themselves again.
 */
export function unaskedTasks(tasks: readonly Leading[], by: LeadingBy): Set<string> {
  const { projects, placeOf, everything } = by
  if (!everything) return new Set()
  const known = new Map(tasks.map((task) => [task.id, task]))
  const kept = new Set(everything.kept)
  const open = new Set(projects.filter(({ id, computer }) => !computer && !kept.has(id)).map(({ id }) => id))
  const led = ledTasks(tasks, by)
  const isUnasked = (task: Leading) =>
    led.has(task.id) && open.has(task.projectId) && ![...upwards(task, known, placeOf)].some(({ id }) => kept.has(id))
  return new Set(tasks.filter(isUnasked).map(({ id }) => id))
}

/** A task and the tasks of the main chats above it, the nearest first, each once. */
function* upwards(
  task: Leading,
  known: ReadonlyMap<string, Leading>,
  placeOf: LeadingBy['placeOf'],
): Generator<Leading> {
  const seen = new Set<string>()
  for (let at: Leading | undefined = task; at && !seen.has(at.id); ) {
    yield at
    seen.add(at.id)
    const lead: string | undefined = at.leadChatId ? placeOf(at.leadChatId) : undefined
    at = lead === undefined ? undefined : known.get(lead)
  }
}

export interface LeadingBy {
  /** The chat of Vecdo Bot. */
  botId: string
  projects: readonly LeadingProject[]
  /** The task of a chat. */
  placeOf: (chatId: string) => string | undefined
  /** Everything that is handed over at once, as far as it counts now (`VecdoBot.everything`). */
  everything?: { kept: readonly string[] } | null | undefined
}
