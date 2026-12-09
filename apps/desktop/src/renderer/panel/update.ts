import type { Behind, UpdateFromMain } from '@vecdo/protocol'
import { namesLine } from '../new-conversation/plan.ts'

// Bringing the main branch into a task from the Changes of the panel, without React, so that tests can check it.

/** Like "main has 3 new commits". */
export const behindLabel = ({ branch, commits }: Behind) =>
  `${branch} has ${commits} new commit${commits === 1 ? '' : 's'}`

/** Why git could not bring it in alone, for the question whether the agent should. */
export const clashText = ({ branch, files }: UpdateFromMain) =>
  `${branch} changes ${namesLine(files)}, which this task has changed too, so git cannot merge it alone. The agent can merge it and fix what clashes, then the checks run.`

/** The message that asks the agent to bring it in. */
export const updateWords = ({ branch, files }: UpdateFromMain) =>
  `Bring the newest of ${branch} into this branch: merge origin/${branch}, or ${branch} when there is no origin, fix what clashes in ${namesLine(files)}, and run the checks.`
