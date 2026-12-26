import { readFromOutside } from './authority.ts'
import { critical, type Fate, OF_VECDO } from './full-permission.ts'

// What becomes of what agents do with the tools of Vecdo itself while full permission is on, beside the table of
// full-permission.ts: nearly all of it runs, because the user sees it in Vecdo and takes it back there. The rest would
// reach further than what holds the agent that asks: money, a task that nothing holds, or a folder outside every guard,
// where Vecdo itself would do it.

/**
 * What Vecdo does itself for an agent, outside every guard, like cloning a project. For a task that read text from
 * outside, which may be what wants it, that is the user's. `outside`: what it read.
 */
export const byVecdo = (outside: string | null): Fate =>
  outside ? critical('outside', readFromOutside(outside)) : OF_VECDO

/**
 * A skill for every project. Every agent of every account follows it from then on, also where nobody would look for what
 * a page or a file talked this one into, so only the user adds one.
 */
export const SKILL_FATE = critical('asUser', 'Every agent in every project would follow it from then on.')

/**
 * Work for another task, a new one or one that is there. `key`: with an API key that the agent chose, which only the user
 * does. `freer`: nothing holds the agent that gets it, and the data guard holds this one, so no agent gets further by
 * asking another one.
 */
export function handsOnFate({ key, freer, outside }: { key: boolean; freer: boolean; outside: string | null }): Fate {
  if (key) return critical('spend', 'It would work with an API key, which costs money, and only you choose one.')
  if (!freer) return OF_VECDO
  // Not only for a task that is marked: a script can read a page unseen, so nothing rests on the mark alone.
  const why = 'The data guard holds this task and not the other one, which would let this one do more than it may.'
  return critical('outside', outside ? `${readFromOutside(outside)} ${why}` : why)
}

/**
 * A repository that Vecdo clones as a project: beside the one of the task (`beside`), and under a name that no program
 * looks for there. Elsewhere, like in the home folder, a new folder can be one from which something starts later, like
 * `~/bin` or `~/.vim`, which every guard keeps closed.
 */
export function cloneFate({ beside, name, outside }: { beside: boolean; name: string; outside: string | null }): Fate {
  return beside && /^[a-z\d][\w.-]*$/i.test(name) && name !== 'node_modules'
    ? byVecdo(outside)
    : critical('outside', 'It makes a folder outside the task, where no guard holds it.')
}

/** Another branch for a folder of a task, and for the user's own checkout of a project (`own`). */
export const switchFate = (own: boolean): Fate =>
  own ? critical('main', 'It changes your own checkout, where you may be working.') : OF_VECDO
