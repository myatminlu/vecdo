import type { Behind, UpdateFromMain } from '@vecdo/protocol'
import { namesLine } from '../new-conversation/plan.ts'

// Bringing the main branch into a task from the Changes of the panel, without React, so that tests can check it.

/**
 * Like "This task is 3 commits behind main", in the words of git, about the task and not about the user's own main. In a
 * task with several repositories, with the name of the one, like "This task's api is 3 commits behind main".
 */
export const behindLabel = ({ branch, commits }: Behind, repository: string | null = null) =>
  `${repository ? `This task's ${repository}` : 'This task'} is ${commits} commit${commits === 1 ? '' : 's'} behind ${branch}`

/** How many more came than the card lists, like "+4 more", `null` for none. */
export const moreLine = (more: number) => (more > 0 ? `+${more} more` : null)

/**
 * What the card under it says: what came to main that the task does not have yet, the newest first, and how many more
 * there are. `null` when there is nothing to list: from an engine of before, which does not say what came, or when main
 * has only merged the task's own work, which brings nothing new into it.
 */
export function behindCard({ branch, titles, more = 0 }: Behind, busy: boolean) {
  if (!titles || titles.length === 0) return null
  return {
    heading: `New on ${branch}, not in this task yet`,
    titles,
    more,
    note: busy
      ? `Update from ${branch} can start when the agent is done.`
      : `Update from ${branch} merges them into this task.`,
  }
}

/** Why git could not bring it in alone, for the question whether the agent should. */
export const clashText = ({ branch, files }: UpdateFromMain) =>
  `${branch} changes ${namesLine(files)}, which this task has changed too, so git cannot merge it alone. The agent can merge it and fix what clashes, then the checks run.`

/** The message that asks the agent to bring it in. */
export const updateWords = ({ branch, files }: UpdateFromMain) =>
  `Bring the newest of ${branch} into this branch: merge origin/${branch}, or ${branch} when there is no origin, fix what clashes in ${namesLine(files)}, and run the checks.`
