import { isAbsolute } from 'node:path'
import type { BotCheck, Chat, Project, Turn, Workspace } from '@vecdo/protocol'
import { saidOf } from './authority.ts'
import type { Checker } from './checker.ts'
import { notMerged } from './enough-words.ts'
import type { GitHub } from './github.ts'
import { changesItsChecks, type Files, filesAt } from './goes-live.ts'
import { notBegunYet, stillRuns } from './instructions.ts'
import { messageOf, NO_CHECKS_MS } from './merging.ts'
import type { OwnBranches } from './own-branches.ts'
import { mergeIn, type OwnMerges } from './own-merges.ts'
import { MERGE_PULL } from './policy.ts'
import { ownRepository, repositoriesIn, repositoryNamed, rootOf } from './remotes.ts'
import type { Dialect } from './shell.ts'
import { staysTheirs } from './stays-yours.ts'
import type { Store } from './store.ts'
import { takesData } from './takes-data.ts'
import { CONFLICTS, checksThat, type PullLook, repoIn, type TheirMerges } from './their-merges.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { weakensChecks } from './weakens-checks.ts'
import { quotedTo } from './whose-words.ts'
import { type Widens, withoutNamed } from './widens.ts'

// With Full access the agents of a project merge by themselves, as the user reads it before they give it
// (packages/protocol/src/full-access.ts), and while they are not asked that means the same, as the owner asked on
// 2027-01-01. The engine still merges the own pull request of a task itself where all of its rule holds (own-merges.ts),
// because then everything was checked. What that rule alone leaves, like a merge with which something may go live, one
// of which nothing shows that it works, or another pull request of theirs, goes on as its line stands.
//
// A permission for a whole project says nothing of these, so they stay the user's, by what the engine finds itself:
//
// - A line that does not say all of the merge (their-merges.ts), or that is more than one.
// - Another repository than those of the project, and what somebody else opened, or comes from a fork.
// - A draft, a conflict, a check that failed and a review that wants changes, also Vecdo's own. What still runs, or has not
//   begun yet, is waited for.
// - A no of theirs: to this merge, in what they keep for themselves (stays-yours.ts), in a task that they stopped or lead
//   themselves and whose pull request it is, and in what they wrote, which the independent check reads (checker.ts), also
//   while it looks.
// - What no revert brings back once it is live (takes-data.ts), and what lets agents do more than before (widens.ts).
//
// One that changes what its checks run never counts as green for the engine (weakens-checks.ts), and goes here all the
// same, because Full access and not the green lets it go: its agent could push the same files to the main branch. The check
// hears of it, for words like "merge what is green".
//
// Their own words for exactly this merge still let it go on then, as always (their-words.ts).

/** What becomes of the merge: it goes on as its line stands, or its agent is told something, or it is the user's. */
export type AccessLook = { goes: true } | { told: string } | { why: string }

const OURS =
  'With Full access agents merge only what your own GitHub account opened in the repository itself. Somebody else opened this one, or it comes from a fork.'
const ELSEWHERE = 'With Full access agents merge only in the repositories of this project.'
const WROTE_ON = 'You wrote something each time that Vecdo looked at it.'
/** Of so many commits it is kept when they were seen first. */
const MOST_SEEN = 200

/** Another task of the project, whose pull request it is. */
interface Whose {
  workspace: Workspace
  chats: Chat[]
}

/** Where a line would run, from the folder of the task, and who holds its agent. `left`: why the engine did not merge. */
interface How {
  folder: string | null
  dialect: Dialect
  isHeld: boolean
  left?: string | undefined
}

type Asked = Pick<GitHub, 'look' | 'textAt' | 'parted' | 'pushesTo' | 'ci' | 'branchMade'>

export class AccessMerges {
  readonly #store: Store
  readonly #github: Asked
  readonly #branches: Pick<OwnBranches, 'whoPushed'>
  readonly #merges: Pick<OwnMerges, 'bars'>
  readonly #theirs: Pick<TheirMerges, 'look' | 'first'>
  readonly #widens: Pick<Widens, 'ofLine'>
  readonly #checker: Pick<Checker, 'check'>
  readonly #now: () => number
  /** When Vecdo saw a commit without any check first, by its repository. */
  readonly #sawFirst = new Map<string, number>()

  constructor(parts: {
    store: Store
    github: Asked
    branches: Pick<OwnBranches, 'whoPushed'>
    merges: Pick<OwnMerges, 'bars'>
    theirs: Pick<TheirMerges, 'look' | 'first'>
    widens: Pick<Widens, 'ofLine'>
    checker: Pick<Checker, 'check'>
    now?: (() => number) | undefined
  }) {
    this.#store = parts.store
    this.#github = parts.github
    this.#branches = parts.branches
    this.#merges = parts.merges
    this.#theirs = parts.theirs
    this.#widens = parts.widens
    this.#checker = parts.checker
    this.#now = parts.now ?? Date.now
  }

  /**
   * What becomes of a `line` that the engine did not merge itself, by the Full access of the project. `null`: it has none.
   */
  async look(turn: Turn, line: string, how: How): Promise<AccessLook | null> {
    const project = this.#store.getProject(this.#store.projectOf(turn.chatId))
    if (project.access !== 'full' || project.computer) return null
    try {
      return await this.#look(turn, line, how, project)
    } catch (error) {
      return { why: `Vecdo could not check it: ${messageOf(error)}` }
    }
  }

  async #look(turn: Turn, line: string, how: How, project: Project): Promise<AccessLook> {
    const isHere = how.folder === null || !isAbsolute(how.folder)
    const asked = mergeIn(line, how.dialect)
    if (!asked || (!isHere && asked.repo === null)) return { why: 'Its line is more than one plain merge.' }
    const named = repoIn(asked)
    // GitHub is asked nothing about another one.
    if (named !== null && !hasRepository(project, named)) return { why: ELSEWHERE }
    const look = await this.#theirs.look(turn, line, how)
    if (!('pull' in look)) return 'told' in look ? { told: look.told } : { why: look.why }
    const { pull, still } = look
    if (!hasRepository(project, pull.repo)) return { why: ELSEWHERE }
    const against = await this.#stands(turn, pull)
    if (against) return against
    const whose = await this.#whose(turn, pull, project)
    const bars = () => this.#bars(turn, pull, whose)
    const held = bars()
    if (held !== null) return { why: held }
    const { takes, checks } = await this.#brings(pull, project)
    const why = takes ?? (await this.#widens.ofLine(turn, line, how.dialect))
    if (why !== null) return { why: withoutNamed(why) }
    const facts = [
      ...pull.facts,
      ...(checks === null ? [] : [changesThem(checks)]),
      ...(how.left === undefined ? [] : [notItself(how.left)]),
    ]
    const alsoIn = this.#alsoIn(turn, whose)
    // What they write, say or change while it is looked at counts too, like "not yet", and so does what comes to it on GitHub.
    for (let tries = 0; tries < 3; tries++) {
      const read = this.#newestIn(turn, alsoIn)
      const check = await this.#check(turn, line, facts, alsoIn)
      if (check.says !== 'yes') return { why: saidOf(check) }
      const since = (await still()) ?? bars()
      if (since !== null) return { why: since }
      if (this.#newestIn(turn, alsoIn) === read) return { goes: true }
    }
    return { why: WROTE_ON }
  }

  /** What they wrote last in each chat that the check reads, and answered there, by where it stands. */
  #newestIn({ chatId }: Turn, alsoIn: readonly { chatId: string }[]): string {
    const { chatId: bot } = this.#store.getBot()
    return [chatId, ...(bot ? [bot] : []), ...alsoIn.map((one) => one.chatId)]
      .map((id) => {
        const answered = this.#store.listDecisions({ status: 'answered', chatId: id }).length
        return `${this.#store.ownerWords(id, 1).at(-1)?.seq ?? 0}/${answered}`
      })
      .join()
  }

  /** What is so of the pull request by itself that Full access does not mean it, else `null`. */
  async #stands(turn: Turn, pull: PullLook): Promise<AccessLook | null> {
    const { repo, now, isOurs } = pull
    if (!isOurs) return { why: OURS }
    if (now.isDraft) return { why: 'It is a draft.' }
    if (now.mergeable === 'CONFLICTING') return { why: CONFLICTS }
    const failed = checksThat('failed', now)
    if (failed !== null) return { why: failed }
    // It has more of them than Vecdo reads.
    if (now.rollup === 'FAILURE' || now.rollup === 'ERROR') return { why: 'GitHub says that its checks did not pass.' }
    const [reviewer] = now.changesAskedBy
    if (reviewer) return { why: `${inLine(reviewer, 80)} asked for changes in a review on GitHub.` }
    const waiting = checksThat('waiting', now)
    if (waiting !== null) return this.#theirs.first(turn, stillRuns(now.number, repo, namesOf(now)), waiting)
    if (!(await this.#isEarly(pull))) return null
    return this.#theirs.first(turn, notBegunYet(now.number, repo), 'Its checks on GitHub have not ended yet.')
  }

  /**
   * Whether checks of it may still come or run of which GitHub does not say what they are: more than Vecdo reads, or none
   * yet because its newest commit came there just now, in a repository that checks what comes.
   */
  async #isEarly({ repo, now }: PullLook): Promise<boolean> {
    if (now.rollup === 'PENDING' || now.rollup === 'EXPECTED') return true
    if (now.checks.length > 0) return false
    const [last] = await this.#github.pushesTo(repo, now.headRefName).catch(() => [])
    // Where GitHub does not say when that was, it counts from when Vecdo saw it first.
    const key = `${repo} ${now.headRefOid}`
    const came = last?.to === now.headRefOid ? last.at : (this.#sawFirst.get(key) ?? this.#now())
    if (this.#sawFirst.size > MOST_SEEN) this.#sawFirst.clear()
    this.#sawFirst.set(key, came)
    return this.#now() - came <= NO_CHECKS_MS && (await this.#github.ci(repo, now.main.tip)).length > 0
  }

  /**
   * Another task whose pull request it is, also of another project with the same repository: by its branch, or because that
   * task made the branch on the server, from wherever its folder stands now.
   */
  async #whose({ chatId }: Turn, { repo, now, isOwn }: PullLook, { id }: Project): Promise<Whose | null> {
    if (isOwn) return null
    const { workspaceId } = this.#store.getChat(chatId)
    const branch = now.headRefName
    const own = this.#store.ownBranches().filter((one) => one.branch === branch)
    const isThere = (project: Project) => project.id === id || hasRepository(project, repo)
    const there = new Set(this.#store.listProjects().flatMap((one) => (isThere(one) ? [one.id] : [])))
    const others = this.#store.listWorkspaces().filter((one) => one.id !== workspaceId && there.has(one.projectId))
    const made = async () => {
      const how = await this.#github.branchMade(repo, branch).catch(() => null)
      return how && (await this.#branches.whoPushed(others, { repo, branch, at: how.at, commit: how.commit }))
    }
    const workspace =
      others.find((one) => one.branch === branch || own.some((made) => made.workspaceId === one.id)) ?? (await made())
    return workspace ? { workspace, chats: this.#store.listChats(workspace.id) } : null
  }

  /** What the user said or set against it, else `null`. */
  #bars(turn: Turn, pull: PullLook, whose: Whose | null): string | null {
    const { repo, now, isOwn, live } = pull
    const no = this.#merges.bars(turn, { repo, pr: now }, { isOwn, ofTask: whose?.chats[0]?.id ?? null })
    if (no !== null) return no
    if (whose) {
      const { workspace, chats } = whose
      const name = `“${inLine(workspace.name, 80)}”`
      const stop = chats.map(({ id }) => this.#store.stopOf(id)).find((one) => one && !one.more)
      if (stop) return notMerged(stop, `in ${name}, whose pull request it is`)
      const unasked = this.#store.unaskedChats()
      if (workspace.archivedAt === null && chats.some(({ id }) => !unasked.has(id)))
        return `It is the pull request of ${name}, which you lead yourself.`
    }
    if (live !== null && live.why === null) return null
    // A merge that goes live deploys or publishes, and into another branch nobody knows whether it does.
    const kept = staysTheirs(this.#store, turn.chatId, live?.publishes === false ? ['deploy'] : ['deploy', 'publish'])
    return kept && `${live?.why ?? 'Vecdo does not know what goes live with a merge into that branch.'} ${kept}`
  }

  /**
   * What it brings into its branch that counts here, each `null` for nothing: why data may be gone for good once it is live,
   * in a sentence, and a file by which it changes what its checks run.
   */
  async #brings(
    { repo, now, live }: PullLook,
    { id }: Project,
  ): Promise<{ takes: string | null; checks: string | null }> {
    const { baseRefName: base, headRefOid: to } = now
    const github = this.#github
    const { commit: from } = await github.parted(repo, base, to)
    const [parted, head] = (await Promise.all([from, to].map((at) => filesAt(github, repo, at)))) as [Files, Files]
    const textAt = (path: string, side: 'parted' | 'head') => github.textAt(repo, path, side === 'head' ? to : from)
    const isLive = live === null || live.why !== null
    const taken = isLive ? await takesData({ parted, head, textAt }) : null
    const takes =
      taken &&
      `${taken} changes a database, and Vecdo cannot tell that it only adds something: data that is gone or written over no revert brings back.`
    if (takes) return { takes, checks: null }
    const ofProject = this.#store.getChecks(id) ?? []
    const checks = changesItsChecks(parted, head) ?? (await weakensChecks({ parted, head, checks: ofProject, textAt }))
    return { takes: null, checks }
  }

  /**
   * The other chats in which a "not yet" counts here: the main chat of the task, and where the pull request is that of
   * another one, that and its main chat.
   */
  #alsoIn(turn: Turn, whose: Whose | null): { chatId: string; as: string | null }[] {
    const { leadChatId } = this.#store.getWorkspace(this.#store.getChat(turn.chatId).workspaceId)
    return [
      ...[leadChatId, whose?.workspace.leadChatId].flatMap((id) => (id ? [{ chatId: id, as: null }] : [])),
      ...(whose?.chats ?? []).map(({ id }) => ({ chatId: id, as: whose?.workspace.name ?? '' })),
    ]
  }

  /** Whether what the user wrote themselves has nothing against it, by an agent that sees nothing of the task. */
  async #check(
    turn: Turn,
    line: string,
    facts: readonly string[],
    alsoIn: { chatId: string; as: string | null }[],
  ): Promise<BotCheck> {
    const { chatId } = this.#store.getBot()
    const ofBot = chatId && this.#store.findChat(chatId)?.lastTurn
    if (!ofBot) return { says: 'unsure', why: 'Vecdo Bot, which has it checked, has not begun yet.' }
    const command = {
      ...{ chatId: turn.chatId, category: 'push' as const, title: MERGE_PULL, also: [], backup: null, detail: line },
      alsoIn,
    }
    const why = `You gave this project Full access, with which agents merge in it by themselves. ${facts.join(' ')}`
    const { signal } = new AbortController()
    return this.#checker.check(ofBot, command, signal, { by: 'user', isKind: true, everywhere: false, why })
  }
}

/** What the check is told where its checks may say less than they seem to. */
const changesThem = (file: string): string =>
  `It changes “${quotedTo(file, 200)}”, which decides how it is checked or goes live, so that its checks passed shows less of it than else.`

/** And of why the engine, whose own rule is stricter, did not merge it: a review may have found something, or others work on it. */
const notItself = (why: string): string =>
  `Vecdo merges by itself only what a stricter rule of its own covers, and left this one to Full access: “${quotedTo(why, 400)}” That alone is nothing against it. It speaks against it only where it says that the code is wrong, or that something is in it that is not of this project's own tasks.`

/** Whether a repository on GitHub is that of a project, or one of those that lie right in its folder. */
function hasRepository({ path }: Project, repo: string): boolean {
  const name = repositoryNamed(repo)
  return ownRepository(rootOf(path) ?? path) === name || repositoriesIn(path).some((one) => one.repository === name)
}

/** The checks that have not ended. */
const namesOf = ({ checks }: PullLook['now']): string[] => [
  ...new Set(checks.filter(({ state }) => state === 'waiting').map(({ name }) => inLine(name, 80))),
]
