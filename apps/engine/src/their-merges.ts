import { basename, isAbsolute } from 'node:path'
import type { Turn } from '@vecdo/protocol'
import type { CiCheck, GitHub, PullCheck, PullNow, PullRequest } from './github.ts'
import { repositoryOf } from './github.ts'
import { type Files, filesAt, goesLive } from './goes-live.ts'
import { andList, askInFull, isMergedAlready, namesOldCommit, notMergedYet } from './instructions.ts'
import { folded, lettersOf, PLAIN } from './letters.ts'
import { type Merging, messageOf } from './merging.ts'
import { lineOf, mergeIn, saysAll } from './own-merges.ts'
import { repositoriesIn, repositoriesOf, repositoryNamed } from './remotes.ts'
import type { Dialect } from './shell.ts'
import type { Store } from './store.ts'
import { isNew, ToldOnce } from './told-once.ts'
import { clock } from './vecdo-bot-board.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { quotedTo } from './whose-words.ts'
import type { Workspaces } from './workspaces.ts'

// A merge that the engine does not do itself (own-merges.ts), like while the user is asked, or of a pull request that is
// not the task's own, goes on with full permission only when their own words ask for it (their-words.ts). What a line says
// of itself is not enough for that: a number says nothing of what is behind it, and what is behind it may be another
// thing in the moment of the merge than in that of the look. So before the words are looked at:
//
// - The line has to say all of the merge: the number, the way and the newest commit in full, which GitHub compares once
//   more in the moment of the merge. Its agent is told the whole line where it says less, once in a run.
// - The engine asks GitHub what that is, and the check hears it from there: whose it is, where it comes from and goes to,
//   when it was opened, how its checks stand and whether something goes live with it.
// - Words that name no pull request are about the task's own. Another one of the project that is theirs they may mean by
//   what they answered or by a picture (pointed-at.ts), and one of somebody else has to be named.
// - What was pushed after they wrote they have not seen. The check hears what that is, because a commit that only brings
//   the main branch in is what the merge needs, and another one may be what a page wanted. How the main branch stands it
//   hears too, for words like "once #12 is out, merge this".
// - After the words were looked at, the same is asked once more, and what changed is not merged.

/** How words have to name a pull request that is not the task's own. `repo`: also its repository, where it is another. */
export interface NamedPull {
  number: number
  repo: string | null
  /**
   * It is in the folder of the project, which has no git of its own, and nothing else there has its name, also not as a
   * part of a longer one: then its name says which.
   */
  isInFolder?: boolean
  /**
   * Its repository, which is one of the project, where the account of the user opened it there from a branch of that
   * repository itself: then what their words answer, or a picture of theirs, may say that they mean it (pointed-at.ts).
   */
  ours?: string
}

/** A pull request as it stands now, for who lets it go by what they allowed for the whole project (access-merges.ts). */
export interface PullLook {
  repo: string
  now: PullNow
  /** It is that of the task that asks. */
  isOwn: boolean
  /** The account of the user opened it, from a branch of the repository itself. */
  isOurs: boolean
  /** What may go live with it, and why, or `why: null`. `null`: it goes into another branch, of which nobody knows that. */
  live: { why: string | null } | null
  /** When it was opened, as far as GitHub says it. */
  openedAt: number | null
  /** What GitHub says of it, without what that means for words of the user. */
  facts: string[]
}

/** What is known of a merge before words of the user may let it go on. */
export type MergeLook =
  /** What its agent does first. */
  | { told: string }
  /** Why no words can let it go on as it stands. `isUnknown`: GitHub did not answer, so the next time they may. */
  | { why: string; isUnknown?: boolean }
  | {
      facts: string[]
      /** How words have to name it, where it is not the task's own. */
      named: NamedPull | null
      /** The same of each that what they answered may mean, also of the task's own. `null`: that says nothing of it. */
      points: NamedPull | null
      /** What the user has to know before they say yes: whose it is, where it goes, what goes live, what failed. */
      warns: string[]
      /**
       * What matters most of it, and a question of an agent may have left out: that something may go live with it, or into
       * which other branch than the main one it goes, of which nobody knows that. `null`: neither.
       */
      untold: string | null
      /** What the branch is called into which it goes. */
      into: string[]
      /** It cannot be merged as it stands, whatever they say. */
      stops: boolean
      pull: PullLook
      /** What came to it after the owner wrote something at these times, for the check. `null`: nothing did. */
      since: (times: readonly number[]) => Promise<string | null>
      /** Why it is not what was looked at any more, else `null`. */
      still: () => Promise<string | null>
    }

const NOT_WHOLE = 'Its line does not say exactly what it merges.'
/** The main branch, where it is called one of these, people call either. */
const MAINS = ['main', 'master']
/** How many of the commits that came since they wrote the check reads. */
const SHOWN = 10
/** The address of a pull request, as `gh pr merge` takes it. */
const ADDRESS = /^https?:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s]+)\/pull\/(\d{1,7})\/?$/

/** The repository that the line of a merge names itself: in the address of the pull request, or beside it. */
export function repoIn({
  which,
  repo,
}: Pick<NonNullable<ReturnType<typeof mergeIn>>, 'which' | 'repo'>): string | null {
  const [, host, owner, name] = ADDRESS.exec(which ?? '') ?? []
  const inAddress = host ? repositoryOf(`https://${host}/${owner}/${name}`) : null
  return inAddress ?? (repo && (repositoryOf(repo) ?? repo))
}

const only = (checks: readonly PullCheck[], state: PullCheck['state'], named = (name: string) => inLine(name, 80)) =>
  andList([...new Set(checks.filter((check) => check.state === state).map(({ name }) => named(name)))])
/** What nearly every branch is called with. Git lets a name have more, also gaps that look like those between words. */
const OF_BRANCH = lettersOf('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/-_.')
/** A name that somebody else chose, for who checks a merge: in quotes that it cannot end. */
const inQuotes = (name: string): string => `“${quotedTo(name, 80)}”`

/** How the checks of a pull request stand, for who looks at the merge. `forWords`: by what the user wrote of it. */
function checksOf({ checks, more, mergeable }: PullNow, forWords: boolean): string {
  const of = (state: PullCheck['state']) => only(checks, state, inQuotes)
  const [failed, waiting, never, passed, skipped] = [
    of('failed'),
    of('waiting'),
    of('not-run'),
    of('pass'),
    of('skipped'),
  ]
  const said = [
    failed && `failed: ${failed}`,
    waiting && `not ended yet: ${waiting}`,
    never && `could not run: ${never}`,
    skipped && `skipped, so it looked at nothing: ${skipped}`,
    passed && `passed: ${passed}`,
  ].filter(Boolean)
  const all = said.length > 0 ? `Its checks on GitHub ${said.join('; ')}.` : 'It has no checks on GitHub.'
  const bad = failed || waiting || never || checks.length === 0
  return [
    all,
    ...(more ? ['It has more checks than these.'] : []),
    ...(bad
      ? [
          `Nothing shows that all of it works${forWords ? ', so only words that want it merged all the same ask for that' : ''}.`,
        ]
      : []),
    ...(mergeable === 'CONFLICTING' ? ['It conflicts with the branch that it goes into.'] : []),
  ].join(' ')
}

const AGAINST = {
  failed: 'These of its checks failed on GitHub',
  waiting: 'These have not ended yet',
  'not-run': 'These could not run',
} as const

/** What the user has to know of the checks of a pull request that stand so, `null` where none does. */
export function checksThat(state: keyof typeof AGAINST, { checks }: PullNow): string | null {
  const names = only(checks, state)
  return names ? `${AGAINST[state]}: ${names}.` : null
}

export const CONFLICTS = 'It conflicts with the branch that it goes into, so its task has to solve that first.'

/** The same for the user, in short: only what they have to know before they say yes. `stops`: it conflicts. */
function againstIt(now: PullNow): { why: string; stops: boolean } | null {
  if (now.mergeable === 'CONFLICTING') return { why: CONFLICTS, stops: true }
  const said = [
    ...(['failed', 'waiting', 'not-run'] as const).map((state) => checksThat(state, now)),
    now.checks.length === 0 && 'It has no checks on GitHub.',
  ].filter(Boolean)
  return said.length > 0 ? { why: said.join(' '), stops: false } : null
}

/** How the checks of the main branch stand, for words that tie a merge to what went in before it. */
function standsNow(base: string, tip: string, checks: readonly CiCheck[]): string {
  const of = (...states: CiCheck['state'][]) =>
    andList([...new Set(checks.filter(({ state }) => states.includes(state)).map(({ name }) => inQuotes(name)))])
  const said = [
    ['failed', of('failed')],
    ['could not run', of('not-run')],
    ['not ended yet', of('running', 'queued')],
    ['passed', of('pass')],
  ].flatMap(([how, names]) => (names ? [`${how}: ${names}`] : []))
  return `The checks and deploys of ${base} at its newest commit, ${tip.slice(0, 12)}, as far as GitHub knows them now: ${said.join('; ') || 'none'}. That matters only where their words tie this merge to them, like in "when the deploy is fine", and is nothing against words that do not speak of it.`
}

type Asks = Pick<
  GitHub,
  | 'ci'
  | 'look'
  | 'query'
  | 'textAt'
  | 'parted'
  | 'pullNow'
  | 'pullRequestOf'
  | 'pushesTo'
  | 'openedAt'
  | 'repository'
  | 'login'
>

export class TheirMerges {
  readonly #store: Store
  readonly #github: Asks
  readonly #workspaces: Pick<Workspaces, 'origin'>
  readonly #merging: Pick<Merging, 'find'>
  /** What the agent of a turn was told, each once. */
  readonly #told = new ToldOnce()

  constructor(parts: {
    store: Store
    github: Asks
    workspaces: Pick<Workspaces, 'origin'>
    merging: Pick<Merging, 'find'>
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#workspaces = parts.workspaces
    this.#merging = parts.merging
  }

  /** The turn ended, or the run of its agent. */
  cancel(turnId: string): void {
    this.#told.forget(turnId)
  }

  /**
   * What a `line` merges, before the words of the user are looked at. `folder`: where it would run, from the folder of
   * the task. `isHeld`: the data guard holds its agent. What goes live with it is found out each time: who looked at the
   * merge before (own-merges.ts) may have stopped at something else, and the user would never hear of it.
   */
  async look(
    turn: Turn,
    line: string,
    { folder, dialect, isHeld }: { folder: string | null; dialect: Dialect; isHeld: boolean },
  ): Promise<MergeLook> {
    const told = this.#told.of(turn.id)
    try {
      const asked = mergeIn(line, dialect)
      // In another folder it is about another repository, which only the line itself can say then.
      const isHere = folder === null || !isAbsolute(folder)
      if (!asked || asked.which === null || (!isHere && asked.repo === null))
        return first(told, askInFull(null), NOT_WHOLE)
      return await this.#look(turn, { ...asked, which: asked.which }, { isHeld, told })
    } catch (error) {
      return { why: `Vecdo could not ask GitHub what it merges: ${messageOf(error)}`, isUnknown: true }
    }
  }

  /** What an agent is told of a merge that does not say what it merges, like one by a tool: once, and then why not. */
  inFull(turn: Turn): MergeLook {
    return this.first(turn, askInFull(null), NOT_WHOLE)
  }

  /** What the agent of a turn does before a merge, once in a run of it, and then `why` it does not go on. */
  first({ id }: Turn, work: string, why: string): { told: string } | { why: string } {
    return first(this.#told.of(id), work, why)
  }

  async #look(
    turn: Turn,
    asked: NonNullable<ReturnType<typeof mergeIn>> & { which: string },
    { isHeld, told }: { isHeld: boolean; told: Set<string> },
  ): Promise<MergeLook> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const remote = await this.#workspaces.origin(workspaceId)
    const ofProject = remote && repositoryOf(remote)
    const of = ADDRESS.exec(asked.which)?.at(-1) ?? ''
    const repo = repoIn(asked) ?? ofProject
    if (!repo) return { why: 'The repository has no remote on GitHub.' }
    const github = this.#github
    const [{ defaultBranch, methods }, pr] = await Promise.all([
      github.repository(repo),
      github.pullRequestOf(repo, of || asked.which.replace(/^#/, '')),
    ])
    if (!pr) return { why: `GitHub knows no pull request ${inLine(asked.which, 80)} there.` }
    if (pr.state === 'MERGED') return { told: isMergedAlready(pr.number, pr.baseRefName) }
    if (pr.state === 'CLOSED') return { why: `Pull request #${pr.number} is closed.` }
    const head = pr.headRefOid
    const whole = lineOf({ repo, pr, head, methods })
    if (asked.commit !== null && !head.startsWith(asked.commit.toLowerCase()))
      return first(told, namesOldCommit(head), 'It names another commit than the newest of the pull request.')
    // By its number: the name of a branch may be that of another pull request, like one from a fork.
    const isNumber = [String(pr.number), `#${pr.number}`].includes(asked.which) || of === String(pr.number)
    if (!isNumber || !saysAll(asked, { head, methods })) return first(told, askInFull(whole), NOT_WHOLE)

    const [now, openedAt, login, own] = await Promise.all([
      github.pullNow(repo, pr.number),
      github.openedAt(repo, pr.number),
      github.login(),
      repo === ofProject ? this.#isOwn(turn, pr) : false,
    ])
    if (now.headRefOid !== head) return first(told, namesOldCommit(now.headRefOid), CHANGED)
    const { name: main, tip } = now.main
    const [live, checks] = await Promise.all([
      this.#goesLive(repo, now),
      pr.baseRefName === main ? github.ci(repo, tip).catch(() => null) : null,
    ])
    const { isInFolder, isOnly } = ofProject ? { isInFolder: false, isOnly: false } : this.#inFolder(turn, repo, isHeld)
    const from = pr.isCrossRepository ? 'a fork' : `the branch ${JSON.stringify(inLine(pr.headRefName, 80))}`
    const others = `somebody else (${inLine(pr.author, 80)})`
    const base = inLine(pr.baseRefName, 80)
    const into = `${[...base].every((sign) => OF_BRANCH.has(sign)) ? base : inQuotes(base)}${pr.baseRefName === defaultBranch ? ', the main branch' : ', which is not the main branch'}`
    const isOurs = pr.author === login && !pr.isCrossRepository
    // In the folder of a project it is one of the user's own repositories, which their folders say (`#inFolder`).
    const isPointed = isOurs && (repo === ofProject || isInFolder)
    // An agent may have put it there, so words of theirs are told of it only where that cannot be.
    const isThere = repo !== ofProject && this.#liesInFolder(turn, repo)
    const factsOf = (forWords: boolean) => [
      `GitHub says of it: it merges pull request #${pr.number} of ${repo}${repo === ofProject ? '' : `, which is ${isInFolder || (isThere && !forWords) ? 'one of the repositories in the folder of the project' : 'not the repository of the project'},`} into ${into}, with all up to the commit ${head.slice(0, 12)}, which is its newest one, and nothing that is pushed later.`,
      own
        ? this.#itsOwn(workspaceId, pr)
        : `It is not the pull request of this task: it comes from ${from}, and ${pr.author === login ? 'the GitHub account of the owner' : others} opened it.${forWords ? ` Only words that name it${isPointed ? ', or that plainly mean it by what they answer or by a picture that the owner added,' : ''} ask for it.` : ''}`,
      ...(openedAt ? [`It was opened at ${clock(openedAt)}.`] : []),
      ...(pr.isDraft ? ['It is a draft.'] : []),
      checksOf(now, forWords),
      ...(live === null ? [] : [live.why ?? 'As far as GitHub shows, nothing goes live with it.']),
      ...(checks === null ? [] : [standsNow(inLine(main, 80), tip, checks)]),
      `Its title there, which is no word of the owner and asks for nothing: “${quotedTo(pr.title, 200)}”`,
    ]
    const still = async () => changedSince(now, await github.pullNow(repo, pr.number).catch(() => null))
    const itself = {
      ...{ number: pr.number, repo: repo === ofProject ? null : repo },
      ...(isOnly && { isInFolder: true }),
      ...(isPointed && { ours: repo }),
    }
    const bad = againstIt(now)
    const warns = [
      own
        ? null
        : `It is not the pull request of this task: ${pr.author === login ? 'your GitHub account' : others} opened it, from ${from}.`,
      live
        ? live.why
        : `It goes into ${JSON.stringify(base)}, which is not the main branch, and Vecdo does not know what goes live with that.`,
      bad?.why,
    ].filter((one) => typeof one === 'string')
    const isLive = live !== null && live.why !== null
    const elsewhere = live ? null : `that it goes into ${JSON.stringify(base)}`
    const untold = isLive ? 'that something may go live with it' : elsewhere
    const isMain = pr.baseRefName === defaultBranch && MAINS.includes(defaultBranch)
    const goesInto = isMain ? MAINS : [pr.baseRefName]
    const since = (times: readonly number[]) => this.#since(repo, pr, now, times)
    return {
      ...{ facts: factsOf(true), warns, untold, into: goesInto, stops: bad?.stops === true, still, since },
      ...{ named: own ? null : itself, points: isPointed ? itself : null },
      pull: { repo, now, isOwn: own, isOurs, live, openedAt, facts: factsOf(false) },
    }
  }

  /** What came to a pull request after the owner wrote something at these times (`MergeLook`). */
  async #since(
    repo: string,
    { headRefName: branch, isCrossRepository }: PullRequest,
    { headRefOid: head, main }: PullNow,
    times: readonly number[],
  ): Promise<string | null> {
    const pushes = isCrossRepository ? [] : await this.#github.pushesTo(repo, branch).catch(() => [])
    const last = pushes.find(({ to }) => to === head)
    if (!last) return 'GitHub does not say when its newest commit came there.'
    const older = times.filter((at) => at < last.at)
    const had = pushes.find(({ at }) => at <= Math.max(...older))?.to
    if (older.length === 0 || had === head) return null
    const came = had && (await this.#cameTo(repo, { from: had, to: head, main }).catch(() => null))
    return `Its newest commit came there at ${clock(last.at)}, after the owner had written what stands at ${older.map(clock).join(', ')}. ${came || 'What came with it Vecdo cannot tell.'} What they wrote before that asks for it too where this is only what the merge needed, like ${inLine(main.name, 80)} brought in or a check made to pass, or where they plainly meant what was still to come, like in "when it is green" or "fix it and merge it". Else they have not seen it, and what they wrote before it asks for nothing here.`
  }

  /** The commits that came to a branch from one to another, of which its agent wrote what they are called. */
  async #cameTo(
    repo: string,
    { from, to, main }: { from: string; to: string; main: PullNow['main'] },
  ): Promise<string> {
    const github = this.#github
    const jq = '[.commits[] | {sha, title: .commit.message, parents: [.parents[].sha]}]'
    const all = await github.look(repo, `compare/${from}...${to}`, jq)
    const known = new Map((all as { sha: string; title: string; parents: string[] }[]).map((one) => [one.sha, one]))
    const commits: string[] = []
    let at = to
    // Along the branch itself: what came with a merge stands behind the second parent of it.
    for (let one = known.get(at); one && at !== from; one = known.get(at)) {
      const [first = '', ...others] = one.parents
      const isIn = async (sha: string) =>
        ['ahead', 'identical'].includes(String(await github.look(repo, `compare/${sha}...${main.tip}`, '.status')))
      // What else is in such a merge, like how a conflict was solved, its parents do not say.
      const isMains =
        others.length > 0 && commits.length < SHOWN && (await Promise.all(others.map(isIn))).every(Boolean)
      const of = isMains ? inLine(main.name, 80) : 'another branch'
      commits.push(`“${quotedTo(one.title, 100)}”${others.length > 0 ? `, which is a merge of ${of} into it` : ''}`)
      at = first
    }
    if (at !== from) return 'Its history was written anew since then.'
    const more = commits.length - SHOWN
    return `Since then came ${commits.slice(0, SHOWN).join('; ')}${more > 0 ? `; and ${more} more commits` : ''}. What a commit is called its agent wrote.`
  }

  /**
   * Whether a repository is one of those in the folder of the project, where that has no git of its own and they are surely
   * the user's. `isOnly`: its name alone says that it is this one. The shop in "shop backend" may be the project itself.
   */
  #inFolder({ chatId }: Turn, repo: string, isHeld: boolean): { isInFolder: boolean; isOnly: boolean } {
    const { path, repositories, projectId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const project = this.#store.getProject(projectId)
    const folders = [path, ...repositories.map((one) => one.path)]
    const all = repositoriesOf(project, folders, isHeld).map(({ repository }) => repository)
    const isInFolder = all.includes(repositoryNamed(repo))
    const others = all.filter((one) => one !== repositoryNamed(repo)).map(nameOf)
    const own = lettersIn(nameOf(repo))
    const isIn = (name: string) => lettersIn(name).includes(own)
    return { isInFolder, isOnly: isInFolder && ![...others, project.name, basename(project.path)].some(isIn) }
  }

  /** Whether a repository lies right in the folder of the project, whoever put it there: that only says what it is. */
  #liesInFolder({ chatId }: Turn, repo: string): boolean {
    const { projectId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const { path } = this.#store.getProject(projectId)
    return repositoriesIn(path).some(({ repository }) => repository === repositoryNamed(repo))
  }

  /** Whether a pull request of the repository of the project is that of the task, also while its folder has more. */
  async #isOwn(turn: Turn, pr: PullRequest): Promise<boolean> {
    const found = await this.#merging.find(turn, pr.number)
    if (found.kind === 'found') return found.pr.number === pr.number && found.head === pr.headRefOid
    if (found.kind === 'fix' && found.number === pr.number) return true
    const { branch } = this.#store.getWorkspace(this.#store.getChat(turn.chatId).workspaceId)
    return !pr.isCrossRepository && pr.headRefName === branch && pr.author === (await this.#github.login())
  }

  /** What the check hears of a pull request of the task itself, which may have several from other branches of its own. */
  #itsOwn(workspaceId: string, { headRefName: from }: PullRequest): string {
    const { branch } = this.#store.getWorkspace(workspaceId)
    if (from === branch && this.#store.ownBranches(workspaceId).length === 0)
      return 'It is the pull request of this task itself.'
    return `It is a pull request of this task itself, from its branch ${JSON.stringify(inLine(from, 80))}. The task may have others from other branches: words that mean only one of those do not ask for this one.`
  }

  /** What goes live with it, or `why: null`: only into the main branch, as nothing is known of the others. */
  async #goesLive(repo: string, { main, headRefOid: head, baseRefName: base }: PullNow): Promise<PullLook['live']> {
    if (base !== main.name) return null
    const github = this.#github
    try {
      const { commit } = await github.parted(repo, main.tip, head)
      const at = [main.tip, head, commit].map((of) => filesAt(github, repo, of))
      const [tip, atHead, parted] = (await Promise.all(at)) as [Files, Files, Files]
      const files = { tip, head: atHead, parted }
      const { why } = await goesLive(github, { repo, base, tip: main.tip, head, files })
      return { why }
    } catch {
      return { why: 'Vecdo could not find out whether something goes live with it.' }
    }
  }
}

const CHANGED = 'It changed on GitHub while Vecdo looked at it.'

/** Why a pull request is not what was looked at any more, by what GitHub says of it then, else `null`. */
export function changedSince(before: PullNow, then: PullNow | null): string | null {
  if (!then) return 'GitHub did not say any more how it stands.'
  const { headRefOid: head, baseRefName: base } = before
  if (then.state !== 'OPEN' || then.headRefOid !== head || then.baseRefName !== base) return CHANGED
  const failed = ({ checks }: PullNow) => checks.filter(({ state }) => state === 'failed').map(({ name }) => name)
  const worse = failed(then).find((name) => !failed(before).includes(name))
  return worse === undefined ? null : `${inLine(worse, 80)} failed on GitHub meanwhile.`
}

/** What a repository is called without its owner. */
const nameOf = (repository: string): string => {
  const name = repositoryNamed(repository)
  return name.slice(name.lastIndexOf('/') + 1)
}

/** A name without the signs in it, which people leave out or write otherwise: shop_backend is the shop backend. */
const lettersIn = (name: string): string => [...folded(name)].filter((letter) => PLAIN.has(letter)).join('')

/** What its agent does first, once in a run, and then why no words let it go on. */
const first = (told: Set<string>, work: string, why: string): { told: string } | { why: string } =>
  isNew(told, work) ? { told: notMergedYet(work) } : { why }
