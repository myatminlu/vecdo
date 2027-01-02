import { MARK_DONE, type TaskPull } from '@vecdo/protocol'
import { tasksWords } from '../selection/plan.ts'
import type { Task } from '../shell/plan.ts'
import type { Told } from './plan.ts'

// What the user reads of "Done" in the menu, in the dialog where something runs, and in the line afterwards.

export const MARK_NOT_DONE = 'Mark as not done'
export const NOT_DONE_MEANS = 'It is as it was before, with what it asked. Nothing starts by that.'

const named = ({ chat }: Task): string => `“${chat.title}”`

export function dialogTitle({ chosen }: Told): string {
  const [one] = chosen
  return one && chosen.length === 1 ? `Mark ${named(one)} as done?` : `Mark ${tasksWords(chosen.length)} as done?`
}

/** Above what ends. */
export const endsWords = ({ chosen, runs }: Told): string => {
  const where =
    chosen.length === 1
      ? 'This ends now'
      : `Something runs in ${runs.length === chosen.length ? 'all' : runs.length} of them. It ends now`
  return `${where}, and Undo does not start it again:`
}

/** Above the tasks that were split off and not chosen. */
export function belowWords({ chosen, below }: Told): string {
  const one = below.length === 1
  return `${tasksWords(below.length)} that ${chosen.length === 1 ? 'it' : 'they'} split off ${one ? 'is' : 'are'} not done yet:`
}

/** What the two answers say. `less`: what it is called where there is another one (`doneWithLess`). */
export function answersOf({ chosen, runs, below }: Told): { all: string; less: string } {
  const all = chosen.length + below.length
  const others = chosen.length - runs.length
  const only = chosen.length === 1 ? 'Only this one' : `Only the ${chosen.length} that I chose`
  const quiet = others === 1 ? 'Only the other one' : `Only the other ${others}`
  return { all: all === 1 ? MARK_DONE : `Mark all ${all} as done`, less: below.length > 0 ? only : quiet }
}

/** What the two answers do with the tasks that stand last: what ends there too, and that the other one leaves them alone. */
export function answersMean(told: Told): string {
  const { below, runs } = told
  const { all, less } = answersOf(told)
  const one = (below.length > 0 ? below : runs).length === 1
  const leaves = `“${less}” leaves ${one ? 'that one as it is' : 'those as they are'}.`
  const ends = below.some((task) => task.ends.length > 0)
  return ends ? `“${all}” ends what runs there, and Undo does not start it again. ${leaves}` : leaves
}

const isOpen = ({ is }: TaskPull): boolean => is !== 'merged' && is !== 'closed'

/**
 * What is said once they are marked. Of one by its name, with what stays as it is; of more how many there are, and in how
 * many of them a pull request is open or files are in no commit: none of that holds it up, and nobody has to find it out
 * afterwards.
 */
export function doneWords(tasks: readonly Task[]): string {
  const [one] = tasks
  if (one && tasks.length === 1) {
    const left = one.chat.enough?.left ?? []
    return [`${named(one)} is marked as done.`, left.length > 0 ? `Left as it is: ${left.join('; ')}.` : '']
      .filter(Boolean)
      .join(' ')
  }
  const pulls = tasks.filter(({ chat }) => chat.pulls?.some(isOpen)).length
  const files = tasks.filter(({ chat }) => chat.enough?.files !== undefined).length
  const has = (count: number, what: string) =>
    count > 0 ? [`${count} of them ${count === 1 ? 'has' : 'have'} ${what}`] : []
  const also = [...has(pulls, 'a pull request that is not merged'), ...has(files, 'files that are not committed')]
  return [`${tasksWords(tasks.length)} are marked as done.`, also.length > 0 ? `${also.join(', and ')}.` : '']
    .filter(Boolean)
    .join(' ')
}

/**
 * What is said after an Undo. `ended`: something had ended with it, which that does not start. `some`: others stayed as they
 * are, which is said with why.
 */
export function undoneWords(tasks: readonly Task[], { ended, some }: { ended: boolean; some: boolean }): string {
  const [one] = tasks
  const all = some ? 'The others are as they were before.' : 'All of it is as it was before.'
  const back = one && tasks.length === 1 ? `${named(one)} is as it was before.` : all
  return ended ? `${back} What ended with it starts when you write there.` : back
}
