import { type Project, searchWords } from '@vecdo/protocol'
import { dayLabel } from '../decisions/plan.ts'
import { lets } from '../parts/filtering.ts'
import { isHidden } from '../shell/hiding.ts'
import type { Task } from '../shell/plan.ts'

// "Hidden and archived": the one place for all that the user put out of their lists, of every project, so that nothing
// seems lost. A hidden task is as it was and only not listed; an archived one has its chat and its branch, without its
// folder. No React here, so that tests can check it.

export type PutAwayIs = 'hidden' | 'archived'

/** A task that is out of the lists, with since when. */
export interface PutAway {
  task: Task
  is: PutAwayIs
  at: number
}

/** All that is hidden or archived, what was put away last first. One that was hidden before it was archived is archived. */
export function putAwayOf(tasks: readonly Task[]): PutAway[] {
  return tasks
    .flatMap((task): PutAway[] => {
      const { archivedAt, hiddenAt } = task.workspace
      if (archivedAt !== null) return [{ task, is: 'archived', at: archivedAt }]
      return isHidden(task) && hiddenAt ? [{ task, is: 'hidden', at: hiddenAt }] : []
    })
    .toSorted((a, b) => b.at - a.at)
}

/** How much there is of both, like "3 hidden · 128 archived". Empty when nothing is put away. */
export function putAwayWords(all: readonly Pick<PutAway, 'is'>[]): string {
  const hidden = all.filter(({ is }) => is === 'hidden').length
  const archived = all.length - hidden
  return [hidden > 0 ? `${hidden} hidden` : '', archived > 0 ? `${archived} archived` : ''].filter(Boolean).join(' · ')
}

/** What the page can be narrowed to: of each nothing chosen means all, and different ones go together ("and"). */
export interface PutAwayView {
  kinds: string[]
  projects: string[]
}

export const ALL_PUT_AWAY: PutAwayView = { kinds: [], projects: [] }

/**
 * Those that fit: of the kinds and the projects that are chosen, and with every word that was typed in their title, their
 * branch or the name of their project, in any order.
 */
export function foundPutAway(
  all: readonly PutAway[],
  { kinds, projects }: PutAwayView,
  words: string,
  nameOf: (projectId: string) => string,
): PutAway[] {
  const typed = searchWords(words.toLowerCase())
  return all.filter(({ task: { workspace, chat }, is }) => {
    if (!lets(kinds, is) || !lets(projects, workspace.projectId)) return false
    const said = `${chat.title} ${workspace.copy ? '' : workspace.branch} ${nameOf(workspace.projectId)}`.toLowerCase()
    return typed.every((word) => said.includes(word))
  })
}

/** The projects that hid something or have something archived, those with the newest first, for the filter. */
export function projectsOfPutAway<One extends Pick<Project, 'id'>>(
  all: readonly PutAway[],
  projects: readonly One[],
): { project: One; count: number }[] {
  const byProject = Map.groupBy(all, ({ task }) => task.workspace.projectId)
  return [...byProject].flatMap(([id, own]) => {
    const project = projects.find((one) => one.id === id)
    return project ? [{ project, count: own.length }] : []
  })
}

/**
 * The first `most` of them by the day on which they were put away, like the page of a project. `count`: how many there are
 * of that day at all.
 */
export function putAwayByDay(
  all: readonly PutAway[],
  most: number,
  now = Date.now(),
): { day: string; count: number; put: PutAway[] }[] {
  let left = most
  const days: { day: string; count: number; put: PutAway[] }[] = []
  for (const [day, put] of Map.groupBy(all, ({ at }) => dayLabel(at, now))) {
    if (left <= 0) break
    days.push({ day, count: put.length, put: put.slice(0, left) })
    left -= put.length
  }
  return days
}

/** The projects that the user hid from the sidebar, as far as what is typed and chosen leaves them. An archive is of tasks. */
export function hiddenProjectsOf(
  projects: readonly Project[],
  { kinds, projects: chosen }: PutAwayView,
  words: string,
): Project[] {
  const typed = searchWords(words.toLowerCase())
  return projects
    .filter(({ id, hiddenAt }) => hiddenAt !== null && lets(kinds, 'hidden') && lets(chosen, id))
    .filter(({ name, path }) => typed.every((word) => `${name} ${path}`.toLowerCase().includes(word)))
    .toSorted((a, b) => (b.hiddenAt ?? 0) - (a.hiddenAt ?? 0))
}
