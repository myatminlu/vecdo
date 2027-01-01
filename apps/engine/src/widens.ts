import type { MergeStep, Turn } from '@vecdo/protocol'
import type { Checker } from './checker.ts'
import { type GitHub, repositoryOf } from './github.ts'
import type { Green } from './merging.ts'
import { plainWords } from './open-here.ts'
import { branchOf } from './own-branches.ts'
import { mergeIn } from './own-merges.ts'
import type { Dialect } from './shell.ts'
import type { Store } from './store.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { mainOf, type Workspaces } from './workspaces.ts'

// A pull request that changes what agents may do, like their settings and instructions, or the guard of Vecdo itself,
// is looked at once more before the engine merges it without a press, as the owner asked on 2026-12-26: no agent may
// give itself more than it has. An agent in a clean session without tools sees only what changes in these files, never
// what the task says of it, and has one question: can an agent do more after it than before? Whoever fools the review
// of the whole pull request has to fool this one too, which knows what to look for.
//
// Anything but a clear no to that leaves the merge out. Then the user has it merged with a sentence that names it
// (their-words.ts), because "merge it when you are done" was written before anybody knew that it changes this.

/** What in a project gives agents instructions or rights, or starts programs of its own, beside `projectSettings`. */
const GIVES = [
  ...['.husky/', '.githooks/', 'lefthook.yml', '.lefthook.yml', '.pre-commit-config.yaml', '.vscode/', '.cursor/'],
  ...['.cursorrules', '.cursorignore', '.windsurfrules', '.windsurf/', '.clinerules', '.devcontainer/', '.envrc'],
  ...['copilot-instructions.md', '.github/instructions/', '.agent/', 'SKILL.md'],
]

/**
 * The modules of the engine of Vecdo itself that decide nothing about what agents may do, because Vecdo is built with
 * Vecdo. Every other one counts, so that a new one that nobody thought of is looked at too: a list of what is harmless,
 * never of what is not. What stands here only shows, counts, waits or measures, and judges, hides or marks nothing.
 */
export const HARMLESS: readonly string[] = [
  ...['bot-goals', 'closing', 'computer', 'computer-look', 'goal-report', 'limit-watch', 'online', 'problems'],
  ...['start-line', 'usage', 'vecdo-bot-pulls', 'while-away'],
].map((name) => `apps/engine/src/${name}.ts`)
const PARTS_OF_VECDO =
  /^(apps\/engine\/(src|native)\/|apps\/desktop\/src\/main\/|packages\/protocol\/src\/(devices|full-access|permission|secrets)\.ts$)/

/** How much of the change it reads. What is longer nobody can judge at once, so it is the user's. */
const PATCH = 100_000
/** How many answers are kept, each for exactly the same files. */
const KEPT = 100

/** What each reason of this module begins with. */
export const CHANGES_RIGHTS = 'It changes what agents may do'

/**
 * Whether a file of a project decides what agents may do there. `settings`: the names of the settings of their CLIs, a
 * folder with a slash at its end. Large and small letters are the same, as they are on the disk of most computers.
 */
export function isRight(path: string, settings: readonly string[]): boolean {
  if (PARTS_OF_VECDO.test(path) && !HARMLESS.includes(path)) return true
  const within = `/${path.toLowerCase()}`
  return [...GIVES, ...settings].some((name) => {
    const one = `/${name.toLowerCase()}`
    return one.endsWith('/') ? within.includes(one) : within.endsWith(one)
  })
}

export class Widens {
  readonly #store: Store
  readonly #workspaces: Pick<Workspaces, 'changesOf' | 'mergeBase' | 'origin'>
  readonly #github: Pick<GitHub, 'pullRequestOf' | 'parted'>
  readonly #checker: Pick<Checker, 'widens'>
  readonly #settings: readonly string[]
  /** What was found of a change, by its files before and after. Only what was said clearly, not what could not be looked at. */
  readonly #known = new Map<string, string | null>()

  constructor(parts: {
    store: Store
    workspaces: Pick<Workspaces, 'changesOf' | 'mergeBase' | 'origin'>
    github: Pick<GitHub, 'pullRequestOf' | 'parted'>
    checker: Pick<Checker, 'widens'>
    /** The settings and instructions of a project that the CLIs follow (`AgentAdapter.projectSettings`). */
    settings: readonly string[]
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#github = parts.github
    this.#checker = parts.checker
    this.#settings = parts.settings
  }

  /** The same checks before a merge as `green`, and this look after them. */
  after(green: Green): Green {
    return async (turn, how) => {
      const all = await green(turn, how)
      if (!all.ok) return all
      const { workspaceId } = this.#store.getChat(turn.chatId)
      const from = how.from ?? (await this.#workspaces.mergeBase(workspaceId, how.base)).tree
      const why = await this.#look(turn, { from, to: all.tree }, how.signal, how.step)
      return why === null || how.signal.aborted ? all : { ok: false, fix: false, why }
    }
  }

  /**
   * What the check of the user's own words has to know of a line that merges or pushes into the main branch by itself
   * (their-words.ts): that it changes what agents may do, or that Vecdo cannot tell. `null`: it does not, as far as this
   * look can see.
   */
  async ofLine(turn: Turn, line: string, dialect: Dialect): Promise<string | null> {
    const { signal } = new AbortController()
    try {
      return await this.#told(turn, await this.#treesOf(turn, line, dialect), signal)
    } catch {
      return NOT_SEEN
    }
  }

  /**
   * The same of a tool of an MCP server or a button on a site that brings something into the main branch: `given` is what
   * the tool was given, as JSON, or the address of the page.
   */
  async ofTool(turn: Turn, given: string): Promise<string | null> {
    const { signal } = new AbortController()
    try {
      const pull = pullIn(given)
      return await this.#told(turn, pull && (await this.#treesOfPull(pull.repo, pull.which)), signal)
    } catch {
      return NOT_SEEN
    }
  }

  async #told(turn: Turn, trees: { from: string; to: string } | null, signal: AbortSignal): Promise<string | null> {
    if (!trees) return `Vecdo cannot tell what this merges, so maybe it changes what agents may do. ${NAMED}`
    const why = await this.#look(turn, trees, signal, () => {})
    return why === null ? null : `${why} ${NAMED}`
  }

  /** The files before and after a line that merges a pull request, or that pushes the branch of the task elsewhere. */
  async #treesOf(turn: Turn, line: string, dialect: Dialect): Promise<{ from: string; to: string } | null> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { branch, path } = this.#store.getWorkspace(workspaceId)
    const asked = mergeIn(line, dialect)
    if (!asked) {
      const [from, main] = [pushedBy(line, dialect), await mainOf(path)]
      if (from === null || !main) return null
      return { from: (await this.#workspaces.mergeBase(workspaceId, main.name)).tree, to: from }
    }
    const remote = await this.#workspaces.origin(workspaceId)
    const repo = asked.repo ?? (remote ? repositoryOf(remote) : null)
    // Without a name, gh takes the pull request of the branch that the folder is on now.
    return repo ? this.#treesOfPull(repo, asked.which ?? (await branchOf(path)) ?? branch) : null
  }

  async #treesOfPull(repo: string, which: string): Promise<{ from: string; to: string } | null> {
    const pr = await this.#github.pullRequestOf(repo, which)
    if (!pr) return null
    const { tree } = await this.#github.parted(repo, pr.baseRefName, pr.headRefOid)
    return { from: tree, to: pr.headRefOid }
  }

  /** Why what changes between two trees is not merged without the user, for them, else `null`. */
  async #look(
    turn: Turn,
    { from, to }: { from: string; to: string },
    signal: AbortSignal,
    step: (step: MergeStep) => void,
  ): Promise<string | null> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const isOne = (path: string) => isRight(path, this.#settings)
    const { files, patch, isCut } = await this.#workspaces.changesOf(workspaceId, from, to, isOne, PATCH)
    if (files.length === 0) return null
    const key = JSON.stringify([from, patch])
    const before = isCut ? undefined : this.#known.get(key)
    if (before !== undefined) return before
    const some = files.slice(0, 3).map((file) => inLine(file, 120))
    const names = `${some.join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`
    const failed = (says: string) => {
      step({ kind: 'review', state: 'failed', text: 'changes what agents may do' })
      return `${CHANGES_RIGHTS} (${names}), and ${says}`
    }
    if (isCut) return failed('that is too long for a second look at it alone.')
    step({ kind: 'review', state: 'running', text: 'a second one looks at what agents may do then' })
    const { says, why } = await this.#checker.widens(turn, { files, patch }, signal)
    const about = why ? `: ${inLine(why, 400)}` : '.'
    if (says === 'yes') step({ kind: 'review', state: 'ok', text: 'found nothing, also for what agents may do' })
    const answer =
      says === 'yes'
        ? null
        : failed(
            says === 'no'
              ? `a second look found that they may do more after it${about}`
              : `a second look was not sure that they may do no more after it${about}`,
          )
    if (this.#known.size >= KEPT) this.#known.clear()
    if (says !== 'unsure') this.#known.set(key, answer)
    return answer
  }
}

/** What a line that is one plain `git push` sends, as git names it: "HEAD", or a branch. `null` for every other line. */
function pushedBy(line: string, dialect: Dialect): string | null {
  const words = plainWords(line, dialect)?.map(({ text }) => text) ?? []
  if (words.splice(0, 2).join(' ') !== 'git push') return null
  // With an option that takes a value, what follows is not where it goes.
  if (words.some((word) => word.startsWith('-') && !/^(-u|-f|--set-upstream|--force(-with-lease)?)$/.test(word)))
    return null
  const [, ...refs] = words.filter((word) => !word.startsWith('-'))
  if (refs.length > 1) return null
  const [sent = ''] = (refs[0] ?? 'HEAD').replace(/^\+/, '').split(':')
  return sent === '' ? null : sent
}

/** The pull request of GitHub that a tool was given or that a page shows, `null` where that does not say one for sure. */
function pullIn(given: string): { repo: string; which: string } | null {
  const [, owner, name, number] =
    /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/.exec(given) ?? []
  if (owner && name && number) return { repo: `${owner}/${name}`, which: number }
  const args: unknown = given.startsWith('{') ? JSON.parse(given) : null
  if (args === null || typeof args !== 'object') return null
  const said = (...names: string[]) => names.map((one) => (args as Record<string, unknown>)[one]).filter(isSaid)
  const [numbers, owners, repos] = [
    said('pull_number', 'pullNumber', 'pr_number', 'prNumber', 'number'),
    said('owner', 'org'),
    said('repo', 'repository'),
  ]
  // Two that say another number may be read either way by the tool.
  if (numbers.length !== 1 || repos.length !== 1 || owners.length > 1) return null
  const repo = owners.length === 1 ? `${owners[0]}/${repos[0]}` : String(repos[0])
  const isWhole = /^[\w.-]+\/[\w.-]+$/.test(repo) && /^\d+$/.test(String(numbers[0]))
  return isWhole ? { repo, which: String(numbers[0]) } : null
}
const isSaid = (value: unknown): value is string | number => typeof value === 'string' || typeof value === 'number'

/** What the check of the user's words is told with it. */
export const NAMED =
  'Only words that name this pull request, or this change of what agents may do, ask for it, not words like “merge it when you are done”.'
/** The same for who does not go by their words, and for the user themselves. */
export const withoutNamed = (rights: string): string => rights.replace(NAMED, '').trim()
const NOT_SEEN = `Vecdo could not see what this brings in, so maybe it changes what agents may do. ${NAMED}`
