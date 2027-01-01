import {
  type Account,
  EFFORT_NAMES,
  type Effort,
  leftNow,
  limitsProblemWords,
  type Project,
  type ProjectBranch,
} from '@vecdo/protocol'
import { below, folderOf, isSamePath, lastName } from '../../shared/paths.ts'
import { recentProjects, repositoryName } from '../shell/plan.ts'

// What the screen "New conversation" shows and starts, without React, so that tests can check it.

/**
 * Where a task in a repository works. Every task gets a folder of its own: with a new branch from `branch`, which is the
 * branch the project is on while it is `null`, or on a branch that is there already.
 */
export type Place = { kind: 'from'; branch: string | null } | { kind: 'on'; branch: string }

export const FROM_CURRENT: Place = { kind: 'from', branch: null }

/** The project asked for, while it is there, else the one used last that is not hidden from the sidebar. */
export function defaultProject(projects: Project[], wanted: string | null): Project | null {
  const recent = recentProjects(projects)
  return projects.find((p) => p.id === wanted) ?? recent.find(({ hiddenAt }) => hiddenAt === null) ?? recent[0] ?? null
}

/** The label of the branch button under the composer, like "New branch from main". */
export function placeLabel(place: Place, project: Project): string {
  if (place.kind === 'on') return `Work on ${place.branch}`
  const from = place.branch ?? project.branch
  return from ? `New branch from ${from}` : 'New branch'
}

/** What `workspace.create` gets for a place. */
export function placeParams(place: Place): { from: string | null; branch: string | null } {
  return place.kind === 'on' ? { from: null, branch: place.branch } : { from: place.branch, branch: null }
}

/**
 * The parts of the menu of branches, the branch the project is on first and then the newest. A new branch can start
 * from a branch of the user, and a task can only go on with one that no folder has checked out, because git lets only
 * one folder have a branch. The branches that Vecdo made for tasks are left out: each one is in the title bar of its task.
 * Branches whose work is all in the main branch are folded away under `merged`, where they can still be picked, and the
 * user can delete those at once.
 */
export function branchSections(branches: ProjectBranch[]): {
  from: ProjectBranch[]
  on: ProjectBranch[]
  merged: ProjectBranch[]
} {
  const own = branches.filter((b) => b.workspaceId === null).toSorted((a, b) => Number(b.current) - Number(a.current))
  const open = own.filter((b) => !isCleanable(b))
  return { from: open, on: open.filter((b) => b.checkedOutIn === null), merged: own.filter(isCleanable) }
}

/**
 * A branch that "branch.cleanup" deletes: all its work is in the main branch, and neither the project, another folder
 * nor a task has it.
 */
export const isCleanable = (b: ProjectBranch) =>
  b.merged && !b.current && b.checkedOutIn === null && b.workspaceId === null

/** Like "1 merged branch" or "89 merged branches". */
export const mergedLabel = (count: number) => `${count} merged branch${count === 1 ? '' : 'es'}`

/** Names in a sentence, the first few and how many more, like "develop, feat/login and 3 more". */
export function namesLine(names: readonly string[], shown = 5): string {
  if (names.length <= shown)
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
  return `${names.slice(0, shown).join(', ')} and ${names.length - shown} more`
}

/** Whether a row of the menu of branches has the tick. `current` is the branch the project is on. */
export function isPicked(place: Place, section: 'from' | 'on', branch: ProjectBranch, current: string | null): boolean {
  if (place.kind !== section) return false
  return branch.name === (place.kind === 'on' ? place.branch : (place.branch ?? current))
}

/** The place of a picked branch. Starting from the branch the project is on stays that, also when it changes. */
export const pick = (section: 'from' | 'on', branch: ProjectBranch): Place =>
  section === 'on' ? { kind: 'on', branch: branch.name } : { kind: 'from', branch: branch.current ? null : branch.name }

/** Where a repository of GitHub is cloned for a project: next to its folder. */
export const cloneFolder = (project: Pick<Project, 'path'>, url: string): string =>
  below(folderOf(project.path), repositoryName(url))

/** Whether a folder is that of a project. */
export const isProject = (folder: string, projects: readonly Pick<Project, 'path'>[]): boolean =>
  projects.some(({ path }) => isSamePath(path, folder))

/**
 * The label of the button of the repositories a new task changes: the main one, the folder of the project, and those of
 * the others that are chosen, like "Only app" or "app + backend". Those no longer of the project are left out.
 */
export function repositoriesLabel(chosen: readonly string[], project: Project): string {
  const main = lastName(project.path)
  const names = chosen.filter((path) => project.repositories.includes(path)).map(lastName)
  if (names.length === 0) return `Only ${main}`
  if (names.length === 1) return `${main} + ${names[0]}`
  return `${main} + ${names.length} more`
}

/** The other repositories of the project that a new task may change too, without those no longer of the project. */
export const alsoChosen = (chosen: readonly string[], project: Project) =>
  chosen.filter((path) => project.repositories.includes(path))

/** Turns one of the other repositories on or off for a new task. */
export const toggleAlso = (chosen: readonly string[], path: string) =>
  chosen.includes(path) ? chosen.filter((other) => other !== path) : [...chosen, path]

const DAY = 24 * 60 * 60 * 1000

/** Like "Today", "Yesterday", "5 days ago" or "1 week ago", by days of the calendar. */
export function relativeDay(at: number, now = Date.now()): string {
  const day = (time: number) => {
    const date = new Date(time)
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY
  }
  const days = Math.max(0, day(now) - day(at))
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return `${days} days ago`
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'} ago`
  if (days < 30) return plural(Math.floor(days / 7), 'week')
  if (days < 365) return plural(Math.floor(days / 30), 'month')
  return plural(Math.floor(days / 365), 'year')
}

/** Like "Opus 5.5, high": the name of the model as the CLI says it, and the effort. */
/** The name of a model as its account lists it, for the composer. */
export const modelName = (account: Account, model: string) =>
  account.info?.models.find((m) => m.id === model)?.name ?? model

export function modelLabel(account: Account, model: string, effort: Effort | null): string {
  const name = account.info?.models.find((m) => m.id === model)?.name ?? model
  return effort ? `${name}, ${EFFORT_NAMES[effort].toLowerCase()}` : name
}

/**
 * What is left, in percent: of the plan of a login for the model, or of the monthly budget of an API key. `null` when it
 * was never said, like for a login that is not signed in. Of a login that could not be asked for a while it is what it had
 * then, which `usageAge` says: a place that shows it says both.
 */
export function usageLeft(account: Account, model: string | null, now = Date.now()): number | null {
  if (account.kind === 'key') {
    if (!account.budget) return null
    return Math.max(0, Math.min(100, ((account.budget - account.spent) / account.budget) * 100))
  }
  if (!account.info?.signedIn || account.info.limits.length === 0) return null
  return leftNow(account, model, now).left
}

/** That what is left of a login is an old figure, or none at all yet, and why. `at`: when it was said. */
export interface UsageAge {
  at: number | null
  why: string | null
}

/** `null` while `usageLeft` is what is left now, and for what has no limits. */
export function usageAge(account: Account, model: string | null, now = Date.now()): UsageAge | null {
  const { info, kind } = account
  if (kind === 'key' || !info?.signedIn) return null
  if (info.limits.length === 0)
    return info.limitsAt === null ? { at: null, why: limitsProblemWords(account, now) } : null
  const { sure, at } = leftNow(account, model, now)
  return sure ? null : { at, why: limitsProblemWords(account, now) }
}

/** Whether nothing is left now, so that a message would only stop at the limit. An old 0% is no reason to hold one up. */
export const isEmpty = (account: Account, model: string | null, now = Date.now()): boolean =>
  (usageLeft(account, model, now) ?? 1) <= 0 && usageAge(account, model, now) === null
