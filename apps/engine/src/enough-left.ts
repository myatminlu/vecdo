import { type Chat, type Turn, type TurnEvent, TurnReviews } from '@vecdo/protocol'
import type { KnownPull, Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { isOver, nameOf } from './vecdo-bot-pulls.ts'
import type { Trees } from './workspaces.ts'

// What stays as it is when the user ends the work in a task (enough.ts), each in a few words for the one line of its chat:
// what was not checked, not reviewed and not merged. All of it is what the engine knows itself, never what an agent says.

/** So many turns back it is looked for the last checks and the last review: those after them may have changed nothing. */
const TURNS_BACK = 10

export interface LeftParts {
  store: Store
  /** The pull requests of a task as GitHub said last, the one that counts most first. */
  pullsOf(workspaceId: string): readonly KnownPull[]
  /** Its files before a turn and now, `null` when nobody knows. */
  before(workspaceId: string, turnId: string): Promise<Trees | null>
  now(workspaceId: string): Promise<Trees | null>
  /** Whether it has commits or changes of its own in its folders. */
  hasWork(workspaceId: string): Promise<boolean>
  /** Whether Vecdo has something to check in it by itself. */
  hasChecks(workspaceId: string): boolean
}

/** Whether two looks at the folders of a task found the same files, in those that it had already at the first. */
export const isSame = (before: Trees, now: Trees): boolean =>
  [...before].every(([repository, tree]) => now.get(repository) === tree)

/** Whether an agent was in the middle of something when its turn ended. */
const wasCutOff = ({ status }: Pick<Turn, 'status'>): boolean => status !== 'finished' && status !== 'running'

/** What stays as it is in a chat. The last turn may still run, when only its end is left to be written. */
export async function leftAsItIs(parts: LeftParts, chat: Chat): Promise<string[]> {
  const { workspaceId } = chat
  const { projectId } = parts.store.getWorkspace(workspaceId)
  const { git, computer } = parts.store.getProject(projectId)
  const turns = parts.store.lastTurns(chat.id, TURNS_BACK)
  const [last] = turns
  return [
    ...(last && wasCutOff(last) ? ['its agent had not finished'] : []),
    ...(computer ? [] : await unverified(parts, chat, turns)),
    ...(git && !computer ? await unmerged(parts, workspaceId) : []),
  ]
}

/** What nobody has checked or reviewed, or found wrong last. `turns`: the newest first. */
async function unverified(parts: LeftParts, { workspaceId }: Chat, turns: readonly Turn[]): Promise<string[]> {
  const { review } = parts.store.getSettings()
  const checks = parts.hasChecks(workspaceId)
  const now = await parts.now(workspaceId)
  for (const { id } of turns) {
    const found = looks(parts.store.readTurn(id))
    if (found.checks || found.review) {
      // One that is over before its review began was never looked at by another agent.
      const unseen = review && !found.review && found.checks !== 'failed'
      return [...found.said, ...(unseen ? ['nobody reviewed it'] : [])]
    }
    const before = await parts.before(workspaceId, id)
    // What nobody knows is not told as if it were known.
    if (!before || !now) return []
    if (isSame(before, now)) continue
    if (!checks && !review) return []
    const how = checks && review ? 'neither checked nor reviewed' : checks ? 'not checked' : 'not reviewed'
    return [`what changed last was ${how}`]
  }
  return []
}

interface Looks {
  checks: 'cut' | 'failed' | 'lacking' | 'passed' | null
  review: boolean
  said: string[]
}

/** How the checks and the reviews of a turn ended, by its events. */
function looks(events: readonly TurnEvent[]): Looks {
  const checks = new Map<string, 'cut' | 'failed' | 'lacking' | 'passed'>()
  const reviews = new TurnReviews()
  let waits = false
  let reviewed: 'cut' | 'over' | null = null
  for (const event of events) {
    reviews.add(event)
    if (event.type === 'check.waiting') waits = true
    if (event.type === 'check.started') {
      waits = false
      checks.set(event.name, 'cut')
    }
    if (event.type === 'check.finished')
      checks.set(event.name, event.ok ? 'passed' : event.needs ? 'lacking' : 'failed')
    if (event.type === 'review.started' && event.merge !== true) reviewed = 'cut'
    if (event.type === 'review.finished' && event.merge !== true) reviewed = 'over'
  }
  const those = (is: string) => [...checks].flatMap(([name, state]) => (state === is ? [name] : []))
  const [cut, failed, lacking] = [those('cut'), those('failed'), those('lacking')]
  const is = waits || cut.length > 0 ? 'cut' : failed.length > 0 ? 'failed' : lacking.length > 0 ? 'lacking' : null
  const names = (of: string[]) => of.map((name) => `“${inLine(name, 40)}”`).join(' and ')
  const said: string[] = []
  if (failed.length > 0) said.push(`${names(failed)} failed`)
  else if (is === 'cut') said.push('its checks were cut off')
  else if (is === 'lacking') said.push(`${names(lacking)} could not run`)
  const outcome = reviews.outcome?.review
  if (reviewed === 'cut') said.push('its review was cut off')
  else if (outcome === 'open') said.push('its review still finds problems')
  else if (outcome === 'found') said.push('nobody looked again at what its review found')
  return { checks: is ?? (checks.size > 0 ? 'passed' : null), review: reviewed !== null, said }
}

/** What is not in the branch that it is for. */
async function unmerged(parts: LeftParts, workspaceId: string): Promise<string[]> {
  const pulls = parts.pullsOf(workspaceId)
  const open = pulls.filter((pull) => !isOver(pull))
  if (open.length > 0)
    return open.map((pull) => {
      const { state, conflicts } = pull
      const has = [
        ...(state === 'red' ? ['its checks failed'] : state === 'running' ? ['its checks still run'] : []),
        ...(conflicts ? ['it has conflicts'] : []),
      ]
      return [`${nameOf(pull)} is not merged`, ...has].join(', and ')
    })
  // What came after one that was merged nobody can tell from here without asking GitHub.
  if (pulls.some(({ state }) => state === 'merged') || !(await parts.hasWork(workspaceId))) return []
  return ['its changes are only in its branch']
}
