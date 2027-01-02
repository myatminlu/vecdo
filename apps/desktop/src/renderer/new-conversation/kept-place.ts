import type { Project } from '@vecdo/protocol'
import { FROM_CURRENT, type Place } from './plan.ts'

// Where the user last wanted a task to work: the folder, the branch and the other repositories of New conversation. Kept
// on this computer as soon as it is chosen, also when nothing is sent, as the owner asked on 2026-12-23, like the model.

const KEY = 'vecdo.place'

export interface KeptPlace {
  projectId: string
  place: Place
  also: readonly string[]
  /** When it was chosen: a project hidden from the sidebar later is not offered again. */
  at: number
}

function placeOf(kept: unknown): Place {
  if (typeof kept !== 'object' || kept === null) return FROM_CURRENT
  const { kind, branch } = kept as { kind?: unknown; branch?: unknown }
  if (kind === 'on' && typeof branch === 'string') return { kind, branch }
  if (kind === 'from' && typeof branch === 'string') return { kind, branch }
  return FROM_CURRENT
}

/**
 * What was chosen last, while its project is there and was not hidden since, else `null`. `coming`: repositories that are
 * still on their way, which become the projects with these ids.
 */
export function readPlace(
  projects: readonly Pick<Project, 'id' | 'hiddenAt'>[],
  coming: readonly Pick<Project, 'id'>[] = [],
): KeptPlace | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (typeof kept !== 'object' || kept === null) return null
    const { projectId, place, also, at } = kept as Record<string, unknown>
    const project =
      projects.find(({ id }) => id === projectId) ??
      coming.map(({ id }) => ({ id, hiddenAt: null })).find(({ id }) => id === projectId)
    const chosenAt = typeof at === 'number' ? at : 0
    if (!project || (project.hiddenAt !== null && project.hiddenAt > chosenAt)) return null
    return {
      projectId: project.id,
      place: placeOf(place),
      also: Array.isArray(also) ? also.filter((path): path is string => typeof path === 'string') : [],
      at: chosenAt,
    }
  } catch {
    return null
  }
}

export function keepPlace(kept: Omit<KeptPlace, 'at'>, now = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...kept, at: now }))
  } catch {
    // A full storage: the next time starts with the project used last, as before.
  }
}
