import { createHash } from 'node:crypto'
import type { DoneToMany, LeftAsItIs, Params, Result, TaskLook, TaskLosses, Workspace } from '@vecdo/protocol'
import { endingIn } from './processes.ts'
import type { Store } from './store.ts'
import { eachLimited, type Workspaces, WouldLose } from './workspaces.ts'

// What the user does to many tasks at once, as they asked on 2026-12-31: archive, restore and delete them with one request.
// It is what is done to one (`Workspaces`), with the same rules, so nobody may do more with it. What could go wrong with
// many, and what stands against it:
//
// - The user chose them a while ago, and since then one began to work, was deleted or got a question for them. So each is
//   looked at anew when its turn comes, by the engine and not by what the window knew.
// - One cannot go. The others go all the same, and it is said which one stayed and why, once for all of them.
// - One is not done, or has files that would go for good. It stays until the user was told exactly that of it.
// - They are deleted, which nothing brings back. So a task goes only as it was when the user was told what goes with it
//   (`mark`): work that came up since then keeps it.
// - The connection breaks and the request comes again. What was done already counts as done.

/**
 * How many are archived, restored or deleted at once. Those of one repository wait for each other, because git changes it
 * for one at a time, so more would only keep the disk busy.
 */
const AT_ONCE = 3
/** How many are looked at at once, which only reads. */
const LOOKING = 4
/** How long git and the disk may take to say what goes with one task. */
const LOOK_MS = 60_000

const DELETED = 'It was deleted meanwhile.'
const CHANGED = 'Something changed in it since you were shown what goes with it.'

/** Why a task stays, where it is no error of git or of the disk. */
class Stays extends Error {
  readonly left: Pick<LeftAsItIs, 'for'>
  constructor(why: string, left: Pick<LeftAsItIs, 'for'> = {}) {
    super(why)
    this.left = left
  }
}

export class Many {
  readonly #store: Store
  readonly #workspaces: Pick<Workspaces, 'archive' | 'restore' | 'delete' | 'goesWith'>
  readonly #open: (workspaceId: string) => string | null
  readonly #lookMs: number

  /** `open`: what is open in a task, so that it is not done (task-states.ts). */
  constructor(parts: {
    store: Store
    workspaces: Pick<Workspaces, 'archive' | 'restore' | 'delete' | 'goesWith'>
    open: (workspaceId: string) => string | null
    lookMs?: number | undefined
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#open = parts.open
    this.#lookMs = parts.lookMs ?? LOOK_MS
  }

  /** See `workspace.archiveMany`. */
  archive({ tasks }: Params<'workspace.archiveMany'>): Promise<DoneToMany> {
    return this.#each(tasks, async ({ workspaceId: id, open = false, losing = [] }, { archivedAt }) => {
      if (archivedAt !== null) return
      const still = () => {
        const what = open ? null : this.#open(id)
        if (what) throw new Stays(`It is not done: ${what}.`, { for: 'open' })
      }
      await this.#workspaces.archive(id, { losing, still })
    })
  }

  /** See `workspace.restoreMany`. */
  restore({ workspaceIds }: Params<'workspace.restoreMany'>): Promise<DoneToMany> {
    return this.#each(
      workspaceIds.map((workspaceId) => ({ workspaceId })),
      async ({ workspaceId }) => void (await this.#workspaces.restore(workspaceId)),
    )
  }

  /** See `workspace.look`. */
  async look({ workspaceIds }: Params<'workspace.look'>): Promise<TaskLook[]> {
    const looked = await eachLimited([...new Set(workspaceIds)], LOOKING, (id) => this.#lookAt(id))
    return looked.filter((look) => look !== null)
  }

  /** `null`: it is gone. */
  async #lookAt(workspaceId: string): Promise<TaskLook | null> {
    const found = await endingIn(this.#lookMs, () => this.#workspaces.goesWith(workspaceId)).catch(() => null)
    // As it is after the look, so that what came meanwhile is not taken for what was looked at.
    const workspace = this.#store.findWorkspace(workspaceId)
    if (!workspace) return null
    const { files = 0, onlyHere = [], commits = 0, branches = [], read: known = false } = found ?? {}
    const turns = this.#store.listChats(workspaceId).map(({ id, lastTurn }) => [id, lastTurn?.id ?? null])
    const mark = hashOf([workspace.archivedAt, turns, found?.was ?? null])
    return { workspaceId, files, onlyHere, commits, branches, known, mark }
  }

  /** See `workspace.deleteMany`. */
  async delete({ tasks }: Params<'workspace.deleteMany'>): Promise<Result<'workspace.deleteMany'>> {
    const branches: string[] = []
    const { done, left } = await this.#each(
      tasks,
      async ({ workspaceId, mark }) => {
        const still = async () => {
          if ((await this.#lookAt(workspaceId))?.mark !== mark) throw new Stays(CHANGED, { for: 'changed' })
        }
        const { kept } = await this.#workspaces.delete(workspaceId, { still })
        branches.push(...kept)
      },
      // Nothing is left to do.
      'done',
    )
    return { done, left, kept: [...new Set(branches)] }
  }

  /** Does something to each task, once. `gone`: what one counts as that is not there any more. */
  async #each<T extends { workspaceId: string }>(
    tasks: readonly T[],
    work: (task: T, workspace: Workspace) => Promise<void>,
    gone: 'done' | 'left' = 'left',
  ): Promise<DoneToMany> {
    const done: string[] = []
    const left: LeftAsItIs[] = []
    const each = [...new Map(tasks.map((task) => [task.workspaceId, task])).values()]
    await eachLimited(each, AT_ONCE, async (task) => {
      const { workspaceId } = task
      const workspace = this.#store.findWorkspace(workspaceId)
      try {
        if (workspace) await work(task, workspace)
        else if (gone === 'left') throw new Stays(DELETED)
        done.push(workspaceId)
      } catch (error) {
        const now = this.#store.findWorkspace(workspaceId)
        // Somebody else deleted it while its turn came.
        if (!now && gone === 'done') return void done.push(workspaceId)
        left.push({ workspaceId, ...whyOf(now ? error : new Stays(DELETED), workspace?.name ?? '') })
      }
    })
    // In the order in which they were asked for, and not in that in which each was ready.
    const place = new Map(each.map(({ workspaceId }, at) => [workspaceId, at]))
    const inOrder = (a: string, b: string) => (place.get(a) ?? 0) - (place.get(b) ?? 0)
    return {
      done: done.toSorted(inOrder),
      left: left.toSorted((a, b) => inOrder(a.workspaceId, b.workspaceId)),
    }
  }
}

/** What an error says of a task, without its name in front, so that the same reason is the same for each of them. */
function whyOf(error: unknown, name: string): Omit<LeftAsItIs, 'workspaceId'> {
  if (error instanceof Stays) return { why: error.message, ...error.left }
  if (error instanceof WouldLose) return { why: lossWhy(error.losses), for: 'loses', losses: error.losses }
  const message = error instanceof Error ? error.message : String(error)
  const quoted = `"${name}"`
  return { why: message.startsWith(quoted) ? `It${message.slice(quoted.length)}` : message }
}

const lossWhy = ({ names, known }: TaskLosses): string => {
  if (!known) return 'Vecdo could not read its folder, so it cannot say what would go for good.'
  const files = names.length === 1 ? 'a file or folder' : `${names.length} files or folders`
  return `Only its folder has ${files} that git ignores, which would go for good.`
}

const hashOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
