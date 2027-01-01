import type { EngineClient } from '@vecdo/client'
import { type Project, RequestError } from '@vecdo/protocol'
import { useEffect } from 'react'
import { below } from '../../shared/paths.ts'
import { freeName } from '../first-launch/steps.ts'
import { useWindowList, WindowList } from '../state/window-list.ts'

// The repositories that the setup gets, like from GitHub. A large one takes minutes, so nobody waits for it there: the
// message box says how it goes, and what is written stays until its folder is here. It outlives the connection to the
// engine and the window: the same request again joins a clone that still runs, or begins the one that was cut off.

export interface Clone {
  /** The id of the project that it becomes. */
  readonly id: string
  readonly url: string
  /** The folder that it goes into, and the name of its own. */
  readonly parent: string
  readonly name: string
  readonly since: number
  /** Why it did not come, `null` while it comes. */
  readonly problem: string | null
}

interface Running extends Clone {
  /** The connection that waits for its end. */
  readonly by: EngineClient | null
  /** It is a project now, which the window may not have heard of yet. */
  readonly done: boolean
}

const WINDOW = {}
const KEY = 'vecdo.clones'
const clones = new WindowList<Running>()
for (const one of kept()) clones.add(WINDOW, { ...one, by: null, done: false })

function kept(): Clone[] {
  try {
    const found = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Partial<Clone>[]
    return found.flatMap(({ id, url, parent, name, since, problem }) =>
      id && url && parent && name ? [{ id, url, parent, name, since: since ?? 0, problem: problem ?? null }] : [],
    )
  } catch {
    return []
  }
}

/** For the next start of the app. One that is a project already is no more to get. */
function keep(): void {
  const running = clones.of(WINDOW).filter(({ done }) => !done)
  try {
    if (running.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(running.map(({ by: _by, done: _done, ...one }) => one)))
  } catch {
    // It only does not go on after the app was closed.
  }
}

function set(id: string, change: Partial<Running>): void {
  clones.change(
    WINDOW,
    (one) => one.id === id,
    (one) => ({ ...one, ...change }),
  )
  keep()
}

async function run(client: EngineClient, id: string): Promise<void> {
  const one = clones.of(WINDOW).find((clone) => clone.id === id)
  if (!one) return
  set(id, { by: client, problem: null })
  const isOurs = () => clones.of(WINDOW).some((clone) => clone.id === id && clone.by === client)
  try {
    const path = below(one.parent, one.name)
    await client.request('project.clone', { id, url: one.url, path, create: true })
    if (isOurs()) set(id, { done: true })
  } catch (error) {
    // What is no answer of the engine is a connection that was lost: with the next one it is asked for again.
    if (isOurs() && error instanceof RequestError) set(id, { problem: error.message })
  }
}

/** Gets a repository, which becomes the project with this id. Asked again for the same one, it goes on with that. */
export function startClone(client: EngineClient, one: Pick<Clone, 'id' | 'url' | 'parent' | 'name'>): void {
  const known = clones.of(WINDOW).find(({ id }) => id === one.id)
  if (known?.by === client && known.problem === null) return
  if (!known) clones.add(WINDOW, { ...one, since: Date.now(), problem: null, by: null, done: false })
  void run(client, one.id)
}

/** Once more, into a folder that is free: what stopped the last try may be there. */
export async function cloneAgain(client: EngineClient, { id, parent, name }: Clone): Promise<void> {
  set(id, { problem: null, since: Date.now(), by: client })
  set(id, { name: await freeName(client, parent, name, false) })
  await run(client, id)
}

/** The user takes something else in its place. One that still comes is a project once it is here. */
export function dropClone(id: string): void {
  clones.remove(WINDOW, (one) => one.id === id)
  keep()
}

/** What still comes, or did not. With another connection it is asked for again. `projects`: what the window has. */
export function useClones(client: EngineClient, projects: readonly Pick<Project, 'id'>[]): readonly Clone[] {
  const running = useWindowList(clones, WINDOW)
  useEffect(() => {
    for (const { id, by, problem } of clones.of(WINDOW)) if (by !== client && problem === null) void run(client, id)
  }, [client])
  const here = (one: Clone) => projects.some(({ id }) => id === one.id)
  useEffect(() => {
    for (const one of running) if (here(one)) dropClone(one.id)
  })
  return running.filter((one) => !here(one))
}
