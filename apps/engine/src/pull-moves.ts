import type { Chat, WaitsFor } from '@vecdo/protocol'
import type { KnownPull, KnownPulls, Store } from './store.ts'
import { endOf, isOver, nameOf } from './vecdo-bot-pulls.ts'

// Who brings an open pull request on, in one place for all that shows it: how its task stands (task-states.ts) and how the
// goals of Vecdo Bot do (goal-stands.ts). Each had its own rule before, and the Board said of every open one that it is
// watched, also of one that nothing in the world moves but somebody who merges it, as the owner saw on 2027-01-01.
//
// It goes by what GitHub said at the last look and by nothing that an agent says. That something goes on by itself it says
// only for as long as that usually takes: after that somebody has to look, so that nothing waits for ever without a word.

/** So long the checks of a commit may run. GitHub ends a job after six hours: what runs longer waits for a runner. */
const CHECKS_MS = 6 * 60 * 60_000
/** So long GitHub may take until it shows the checks of a new commit. It is asked about it every few minutes. */
const BEGIN_MS = 10 * 60_000
/** So long somebody else may take for a review, and GitHub for what it is to merge by itself. */
const OTHERS_MS = 3 * 24 * 60 * 60_000
/**
 * So long one may still go into the branch of one that is over. GitHub has it go elsewhere at once where it deletes that
 * branch, and else nobody does.
 */
const ELSEWHERE_MS = 20 * 60_000

export interface Moves {
  /**
   * `problem`: something is wrong with it, or what should have come did not. `waits`: it goes on without anybody.
   * `theirs`: nothing comes by itself any more, so it stays as it is until somebody does something.
   */
  is: 'problem' | 'waits' | 'theirs'
  /** In a few words, like "Checks run on #12", or what there is to do, like "Merge #12". */
  what: string
  /** What its checks said, where all that is left is that somebody merges it, or why it stays as it is. */
  detail: string | null
  /** Since when. */
  since: number
  waitsFor: Extract<WaitsFor, 'checks' | 'pull' | 'github' | 'main'>
  /** The open one that goes in before it. */
  after?: KnownPull
  /** With `after`: that one does not go on by itself either, so this one rests until somebody does something for it. */
  rests?: true
  /** All that is left is that somebody merges it. Else its task could bring it on too, like one that is a draft. */
  isMerge: boolean
}

/** What one look at the open pull requests needs, read once. `known`: all that the engine knows of them. */
export class PullMoves {
  readonly #store: Store
  readonly #known: Pick<KnownPulls, 'list' | 'others'>
  readonly #now: number
  /** Those that are looked at now for another one that waits for them, so that none waits for itself. */
  readonly #looking = new Set<string>()
  #all: readonly KnownPull[] | null = null

  constructor(store: Store, known: Pick<KnownPulls, 'list' | 'others'>, now: number) {
    this.#store = store
    this.#known = known
    this.#now = now
  }

  /** Those that ended, and those that GitHub is still asked about: of a task that was put away nobody asks any more. */
  all(): readonly KnownPull[] {
    const { list, others = [] } = this.#known
    const isAsked = ({ workspaceId }: KnownPull) => this.#store.findWorkspace(workspaceId)?.archivedAt === null
    this.#all ??= [...list, ...others].filter((pull) => isOver(pull) || isAsked(pull))
    return this.#all
  }

  /**
   * Who brings an open one on. `isFirst`: whether it goes in before another one that waits for it too, whichever of the two
   * goes into the branch of the other.
   */
  of(pull: KnownPull, isFirst: (other: KnownPull) => boolean = () => false): Moves {
    const moves = this.#alone(pull, isFirst)
    // What its main chat split off it may take in itself, or have its task go on with, for as long as it is at work.
    if (moves.is !== 'theirs' || !this.#isForMain(pull)) return moves
    const what = `${nameOf(pull)} is for its main chat, which is still at work`
    return { ...moves, is: 'waits', what, detail: null, waitsFor: 'main', isMerge: false }
  }

  #alone(pull: KnownPull, isFirst: (other: KnownPull) => boolean): Moves {
    const { state, conflicts, draft, review, mergesItself, notRun, since } = pull
    const name = nameOf(pull)
    const as = (is: Moves['is'], what: string, more: Partial<Moves> = {}): Moves => {
      return { ...{ is, what, detail: null, since, waitsFor: 'pull', isMerge: false }, ...more }
    }
    const isLong = (ms: number, from = since) => this.#now - from >= ms
    if (state === 'red') return as('problem', `Checks failed on ${name}`)
    if (conflicts) return as('problem', `${name} has conflicts`)
    // By the last word of GitHub and not by the clock: nobody has asked it while this computer slept.
    if (state === 'running' && pull.at - since >= CHECKS_MS)
      return as('problem', `The checks of ${name} do not end`, { waitsFor: 'checks' })
    if (state === 'running') return as('waits', `Checks run on ${name}`, { waitsFor: 'checks' })
    const into = this.#into(pull)
    if (into && !isFirst(into)) return as('waits', `${nameOf(into)} goes into ${name} first`, this.#after(into, pull))
    if (draft) return as('theirs', `${name} is a draft`, { detail: 'Nobody goes on with it' })
    const under = this.#under(pull)
    if (under && isOver(under)) {
      const from = Math.max(since, under.since)
      const what = `${name} still goes into the branch of ${nameOf(under)}, which was ${under.state}`
      return as(isLong(ELSEWHERE_MS, from) ? 'problem' : 'waits', what, { since: from, waitsFor: 'github' })
    }
    if (under && !this.#isBelow(pull, under) && !isFirst(under))
      return as('waits', `${name} goes in after ${nameOf(under)}`, this.#after(under, pull))
    if (review === 'changes') return as('theirs', `A review of ${name} wants changes`)
    if (state === 'none' && !notRun && !isLong(BEGIN_MS))
      return as('waits', `Checks may still begin on ${name}`, { waitsFor: 'github' })
    if (mergesItself)
      return isLong(OTHERS_MS)
        ? as('theirs', `${name} was to merge itself, and did not`)
        : as('waits', `GitHub merges ${name} by itself`, { waitsFor: 'github' })
    if (review === 'asked')
      return isLong(OTHERS_MS)
        ? as('theirs', `Nobody has reviewed ${name} yet`)
        : as('waits', `${name} waits for its review`)
    if (review === 'missing') return as('theirs', `${name} needs a review, and nobody was asked for one`)
    const checked =
      state === 'green' ? 'Its checks passed' : notRun ? 'GitHub could not run its checks' : 'Nothing checks it'
    return as('theirs', `Merge ${name}${under ? ` into ${nameOf(under)}` : ''}`, { detail: checked, isMerge: true })
  }

  /** That one waits for another one, and whether that goes on by itself. Two that wait for each other do not. */
  #after(other: KnownPull, pull: KnownPull): Pick<Moves, 'after' | 'rests'> {
    this.#looking.add(pull.url)
    const moves = this.#looking.has(other.url) ? null : this.of(other)
    this.#looking.delete(pull.url)
    return { after: other, ...(moves?.is === 'waits' && !moves.rests ? {} : { rests: true }) }
  }

  /**
   * Whether one goes into the branch of its main chat while that is at work: it has a turn, or will be told of its tasks,
   * like of another one that still works. By what is so now and not by how these tasks stand, which goes by this.
   */
  #isForMain({ workspaceId, base }: KnownPull): boolean {
    const task = this.#store.findWorkspace(workspaceId)
    const main = task?.leadChatId ? this.#store.findChat(task.leadChatId) : undefined
    const of = main && this.#store.findWorkspace(main.workspaceId)
    if (!main || !of || of.archivedAt !== null || base === undefined || this.#store.stopOf(main.id)) return false
    if (of.branch !== base && !this.#store.ownBranches(of.id).some(({ branch }) => branch === base)) return false
    if (isAtWork(main) || this.#store.listWakes({ chatId: main.id, status: ['waiting'] }).length > 0) return true
    const beside = this.#store.listWorkspaces().filter((one) => one.leadChatId === main.id && one.archivedAt === null)
    return beside.some(({ id }) => id !== workspaceId && this.#store.listChats(id).some(isAtWork))
  }

  /** The open one of a task below that goes into the branch of this one, so that it goes in first. */
  #into(pull: KnownPull): KnownPull | undefined {
    const { repo, branch } = pull
    if (branch === undefined || !this.#isMade(pull)) return undefined
    return this.all().find(
      (one) => !isOver(one) && one.repo === repo && one.base === branch && this.#isBelow(one, pull),
    )
  }

  /**
   * The pull request into whose branch another one goes: the open one, else the last that ended. Only where that branch was
   * made for its task: into one that stays, like `develop`, others go whatever becomes of its own pull request.
   */
  #under({ repo, base }: KnownPull): KnownPull | undefined {
    const isIt = (one: KnownPull) => one.repo === repo && one.branch !== undefined && one.branch === base
    const all = this.all().filter((one) => isIt(one) && this.#isMade(one))
    return all.find((one) => !isOver(one)) ?? all.toSorted((a, b) => endOf(b) - endOf(a))[0]
  }

  /** Whether the branch of one was made for its task, and does not stay after it. */
  #isMade({ workspaceId, branch = '' }: KnownPull): boolean {
    return branch.startsWith('vecdo/') || this.#store.ownBranches(workspaceId).some((one) => one.branch === branch)
  }

  /** Whether the task of a pull request was split off by that of another one, or by a task below that. */
  #isBelow({ workspaceId }: KnownPull, main: KnownPull): boolean {
    const seen = new Set<string>()
    let task = this.#store.findWorkspace(workspaceId)
    while (task?.leadChatId && !seen.has(task.id)) {
      seen.add(task.id)
      const above = this.#store.taskOf(task.leadChatId)
      if (above === main.workspaceId) return true
      task = above === undefined ? undefined : this.#store.findWorkspace(above)
    }
    return false
  }
}

/** Whether an agent works in a chat, or goes on there in a moment. One that waits for the user does not. */
const isAtWork = ({ status, lined }: Chat): boolean => status === 'running' || lined !== undefined

/** What counts first of several open ones of a task: what is wrong, then what somebody has to do, then what only waits. */
const FIRST: readonly Moves['is'][] = ['problem', 'theirs', 'waits']
export const firstOfMoves = <T extends { moves: Moves }>(all: readonly T[]): T | undefined =>
  FIRST.flatMap((is) => all.find(({ moves }) => moves.is === is) ?? [])[0]

/** How a pull request stands, in words that go on in a sentence, whoever has to do something for it. */
export function pullWords(pull: KnownPull): string {
  const { state, draft } = pull
  const name = nameOf(pull)
  if (state === 'merged') return `${name} was merged`
  if (state === 'closed') return `${name} was closed without being merged`
  if (state === 'running') return `Checks run on ${name}`
  if (draft) return `${name} is a draft`
  return state === 'green' ? `${name} is green, not merged yet` : `${name} is open, not merged yet`
}
