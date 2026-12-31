import { namesText, type TaskLook } from '@vecdo/protocol'
import type { Task } from '../shell/plan.ts'

// What the user reads of each task before it is deleted, from what git and the disk say (`workspace.look`), never from
// what an agent claims: what nothing brings back, and what becomes of its branches. No React here, so that tests can
// check it.

/** What is said of a task. */
export interface Loss {
  /** What goes for good and is nowhere else, like "3 files that are not committed". Empty: nothing but chat and folder. */
  gone: string[]
  /** What becomes of what it committed. */
  branches: string[]
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function lossOf({ files, onlyHere, commits, branches, known }: TaskLook, { copy }: Task['workspace']): Loss {
  const [are, belong] = files === 1 ? ['is', 'is'] : ['are', 'are']
  const gone = [
    files === 0
      ? ''
      : copy
        ? `${count(files, 'file')} that ${belong} not in the project like this`
        : `${count(files, 'file')} that ${are} not committed`,
    commits === 0 ? '' : `${count(commits, 'commit')} that ${commits === 1 ? 'is' : 'are'} on no branch`,
    onlyHere.length > 0 ? `${namesText(onlyHere)}, which only its folder has` : '',
    known ? '' : 'whatever else is there, because Vecdo could not look at all of it',
  ].filter(Boolean)
  const said = branches.map(({ name, becomes, commits: own }) => {
    const unmerged = own === 0 ? '' : `${count(own, 'commit')} ${own === 1 ? 'is' : 'are'} not merged`
    if (becomes === 'stays') return `Branch ${name} stays${unmerged && `, because ${unmerged}`}.`
    if (becomes === 'pushed') return `Branch ${name} goes here and stays on its server${unmerged && `: ${unmerged}`}.`
    return `Branch ${name} goes, and nothing is lost with it.`
  })
  return { gone, branches: said }
}

/** A task that would be deleted, and what would be lost with it. `null`: Vecdo has not looked yet. */
export interface Going {
  task: Task
  loss: Loss | null
}

/** What Vecdo found of each task, by its workspace. `null`: it is gone, so that there is nothing to lose. */
export type Looks = ReadonlyMap<string, TaskLook | null>

/**
 * The tasks in the order in which they stand in the dialog, without those that are gone. While Vecdo looks they stand as
 * they were chosen, so that nothing moves away from under somebody who reads. After that those with work that nothing else
 * has are first.
 */
export function goingOf(tasks: readonly Task[], looks: Looks): { ready: boolean; losing: Going[]; others: Going[] } {
  const all = tasks.flatMap((task): Going[] => {
    const look = looks.get(task.workspace.id)
    return look === null ? [] : [{ task, loss: look ? lossOf(look, task.workspace) : null }]
  })
  if (all.some(({ loss }) => loss === null)) return { ready: false, losing: [], others: all }
  const loses = ({ loss }: Going) => loss !== null && loss.gone.length > 0
  return { ready: true, losing: all.filter(loses), others: all.filter((going) => !loses(going)) }
}
