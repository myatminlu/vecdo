import type { BranchList, BranchSyncResult, ProjectBranch } from '@vecdo/protocol'
import { isCleanable } from '../new-conversation/plan.ts'

// What the menu of branches shows of each branch next to its name, and the line of Sync under its search: how far the
// branches are from their copies on the server, as far as the last fetch knows, and what Sync did. No React here, so
// that tests can check it.

/** A branch in the menu of branches. */
export interface BranchRow {
  branch: ProjectBranch
  /** Like "↓3", "↑2", "↓1 ↑1" or "merged", which is quiet. */
  badge: { text: string; quiet: boolean } | null
  /** Where it is checked out: "Project folder", "In a task", "In another folder". */
  where: string | undefined
  /** What the badge means, and why Sync leaves the branch, for the pointer. */
  title: string | undefined
}

/** A part of the line of Sync. A name of a branch is `strong`. */
export interface SyncPart {
  text: string
  strong?: boolean
}

/** The line of Sync. */
export interface SyncLine {
  parts: SyncPart[]
  /** Whether it has Update: Sync would bring a branch forward. */
  update: boolean
  /** What git said about a problem, for the pointer. */
  title?: string
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** Like "just now", "6 min ago", "2 hours ago" or "3 days ago". */
export function since(at: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${plural(hours, 'hour')} ago`
  return `${plural(Math.floor(hours / 24), 'day')} ago`
}

/**
 * The rows of the menu: the branch of the project first, then the newest, and the merged ones that Clean up deletes at
 * the end, before it.
 */
export function branchRows({ branches, main }: Pick<BranchList, 'branches' | 'main'>): BranchRow[] {
  const ordered = [
    ...branches.filter((b) => b.current),
    ...branches.filter((b) => !b.current && !isCleanable(b)),
    ...branches.filter(isCleanable),
  ]
  return ordered.map((branch) => ({
    branch,
    badge: badgeOf(branch),
    where: branch.current
      ? 'Project folder'
      : branch.workspaceId
        ? 'In a task'
        : branch.checkedOutIn
          ? 'In another folder'
          : undefined,
    title: titleOf(branch, main),
  }))
}

function badgeOf(branch: ProjectBranch): BranchRow['badge'] {
  if (isCleanable(branch)) return { text: 'merged', quiet: true }
  const counts = [branch.behind ? `↓${branch.behind}` : '', branch.ahead ? `↑${branch.ahead}` : '']
  const text = counts.filter(Boolean).join(' ')
  return text ? { text, quiet: false } : null
}

function titleOf(branch: ProjectBranch, main: string | null): string | undefined {
  if (isCleanable(branch)) return 'All its work is in the main branch, so Clean up deletes it without losing anything.'
  const lines: string[] = []
  const { behind, ahead, remote } = branch
  if (behind > 0 && remote) lines.push(`${plural(behind, 'new commit')} on ${remote}.`)
  if (branch.catchUp) lines.push(whyLeft(branch, main))
  if (ahead > 0) lines.push(`${plural(ahead, 'commit')} not pushed yet.`)
  return lines.length > 0 ? lines.join(' ') : undefined
}

/** What Sync does with a branch that is behind, or why it leaves it. */
function whyLeft(branch: ProjectBranch, main: string | null): string {
  switch (branch.catchUp) {
    case 'ready':
      return 'Sync brings them.'
    case 'apart':
      if (branch.remote === `origin/${main}` && branch.name !== main) {
        return branch.workspaceId
          ? `It has commits of its own too: Update from ${main} in the Changes of its task brings ${main} in.`
          : `It has commits of its own too: merging ${main} into it brings them together, which Sync never does.`
      }
      return 'It has commits of its own too, so only a merge brings them together, which Sync never does.'
    case 'changed':
      return 'Its folder has changes that are not committed, so Sync leaves it.'
    case 'working':
      return 'Its task works now, so Sync leaves it.'
    case 'elsewhere':
      return `Another folder has it, ${branch.checkedOutIn}, which Sync does not touch.`
    default:
      return ''
  }
}

/** Why a branch that is behind stays behind after Sync, a few words after its name. */
const STAYS: Record<Exclude<ProjectBranch['catchUp'], 'ready' | null>, string> = {
  apart: 'needs a merge',
  changed: 'has changes not committed',
  working: 'stays while its task works',
  elsewhere: 'is in another folder',
}

/**
 * The line under the search: when Vecdo last asked the server and what went wrong, then what is behind, or what Sync
 * just did. `looking`: the menu asks the server now, by itself. `null` without a server.
 */
export function syncLine(
  list: BranchList,
  {
    outcome = null,
    looking = false,
    now = Date.now(),
  }: { outcome?: BranchSyncResult | null; looking?: boolean; now?: number } = {},
): SyncLine | null {
  const { sync, branches, main } = list
  const server = sync.server
  if (server === null) return null
  const update = branches.some((b) => b.catchUp === 'ready')
  if (sync.at === null && !sync.problem) {
    if (looking || sync.running) return { parts: [{ text: `Looking at ${server}…` }], update: false }
    return { parts: [{ text: 'Not synced yet' }], update }
  }
  const parts: SyncPart[] = sync.at === null ? [] : [{ text: `Synced ${since(sync.at, now)}` }]
  const add = (...more: SyncPart[]) => parts.push(...(parts.length > 0 ? [{ text: ' · ' }] : []), ...more)
  if (sync.problem) {
    const said = sync.said ?? ''
    if (sync.problem === 'login') {
      add({ text: `Sign in to ${server} in a terminal` })
      const how = 'Vecdo never asks for a password: sign in with git or gh in a terminal, then Sync again.'
      return { parts, update, title: `${said} ${how}`.trim() }
    }
    add({ text: sync.problem === 'offline' ? `Could not reach ${server}` : 'Sync failed' })
    return { parts, update, ...(said ? { title: said } : {}) }
  }

  const stays = branches.filter((b) => b.catchUp && b.catchUp !== 'ready' && !isCleanable(b))
  if (outcome) {
    const { updated, failed } = outcome
    const [one] = updated
    if (updated.length === 1 && one) {
      add({ text: one.name, strong: true }, { text: ` brought up to date (${plural(one.commits, 'new commit')})` })
    } else if (updated.length > 1) add({ text: `${plural(updated.length, 'branch', 'branches')} brought up to date` })
    const [broken] = failed
    if (failed.length === 1 && broken)
      add({ text: broken.name, strong: true }, { text: ' could not be brought forward' })
    else if (failed.length > 1) add({ text: `${failed.length} could not be brought forward` })
    // The branch of the project by its name and why, which is the user's own checkout; the others by how many, which
    // their rows explain.
    const own = stays.find((b) => b.current)
    if (own?.catchUp && own.catchUp !== 'ready')
      add({ text: own.name, strong: true }, { text: ` ${STAYS[own.catchUp]}` })
    const others = stays.filter((b) => !b.current)
    if (others.length > 0) {
      const count = plural(others.length, 'branch', 'branches')
      const fromMain = others.every((b) => b.catchUp === 'apart' && main && b.remote === `origin/${main}`)
      if (others.every((b) => b.catchUp === 'apart'))
        add({ text: `${count} ${others.length === 1 ? 'needs' : 'need'} a merge${fromMain ? ` from ${main}` : ''}` })
      else add({ text: `${count} ${others.length === 1 ? 'stays' : 'stay'} behind` })
    }
    if (updated.length + failed.length + stays.length === 0) add({ text: 'Everything is up to date' })
    const said = failed.map((f) => `${f.name}: ${f.said}`).join(' ')
    return { parts, update, ...(said ? { title: said } : {}) }
  }

  // What is known: the branch of the project first, which is the user's own checkout, then how many more.
  const behind = branches.filter((b) => b.behind > 0 && !isCleanable(b))
  const current = behind.find((b) => b.current)
  const others = behind.filter((b) => !b.current)
  if (current) {
    add({ text: current.name, strong: true }, { text: ` is ${current.behind} behind ${server}` })
    if (current.catchUp && current.catchUp !== 'ready') parts.push({ text: ` and ${STAYS[current.catchUp]}` })
    if (others.length > 0) add({ text: `${others.length} more` })
  } else if (others.length === 1 && others[0]) {
    add({ text: others[0].name, strong: true }, { text: ` is ${others[0].behind} behind ${server}` })
  } else if (others.length > 1) add({ text: `${others.length} branches are behind ${server}` })
  return { parts, update }
}
