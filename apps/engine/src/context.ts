import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import {
  type ArtifactKind,
  ArtifactName,
  type Automation,
  type Check,
  type ContextFile,
  countDailyEntries,
  extractLearnedFacts,
  formatDailyLog,
  formatMemory,
  isMemoryDay,
  type LearnedFact,
  MEMORY_BYTES,
  MEMORY_TITLE,
  type MemoryDay,
  type MergeMemoryResult,
  memoryDayOfName,
  mergeMemory,
  type Params,
  type Project,
  parseMemory,
  RequestError,
  type Turn,
  type TurnEvent,
  takeFactsOf,
  utf8Bytes,
  type Workspace,
} from '@vecdo/protocol'
import { docsTold } from './docs-offer.ts'
import { gitEnv, gitProgram, unguardedGit } from './guard.ts'
import { inPieces, OnceAtATime } from './in-pieces.ts'
import { type BotRules, computerPlace, instructions, type Notes, type Rules } from './instructions.ts'
import { withoutSecrets } from './masking.ts'
import { notCommitted } from './not-committed.ts'
import { isOwnFolder, makeOwnFolder, readOwn, writeOwn } from './own-files.ts'
import { linkFolder, linkTargetOf, samePath } from './platform.ts'
import { execFile } from './processes.ts'
import {
  addedIn,
  begunIn,
  DETAILED_TURNS,
  type DoneTurn,
  decisionLog,
  LISTED_TASKS,
  type ListedTask,
  NOTED,
  type Now,
  writesBrief,
  writesConversation,
  writesDecisions,
  writesProgress,
  writesTasks,
} from './reports.ts'
import { staysTold } from './stays-yours.ts'
import type { Store } from './store.ts'
import { givesNotes } from './temporaries.ts'
import { toldAccess } from './vecdo-bot-rules.ts'

/** The file of each kind of artifact. */
const ARTIFACT_FILES: Record<ArtifactKind, string> = { html: 'html', markdown: 'md' }
/** What each artifact of a project is, next to them. */
const INDEX = 'index.json'

/** An artifact of a project as other agents find it. */
export interface ArtifactEntry {
  name: string
  title: string
  kind: ArtifactKind
  /** The chat that showed it. */
  chatId: string
  at: number
}

import { mainOf, slug } from './workspaces.ts'

const exec = promisify(execFile)

/** Where the notes of each automation are, which its runs read and write, by its id. */
const AUTOMATIONS = 'automations'
/** What the runs of an automation wrote for the next ones, which the user may change too. */
const AUTOMATION_NOTES = 'notes.md'
/** What the user answered in the runs of an automation, which Vecdo writes from its records. */
const DECIDED = 'decided.md'
/** Asking git about every turn would take too long in a task that goes on for weeks. */
const TURNS_WITH_COMMITS = 30
/** Between how many commits the engine keeps what git said, see `#commits`. */
const MOST_COMMITS_KEPT = 5_000

/** What the user can look at. `conversation.md` is only for agents, the user has the chat itself. */
const FILES = {
  all: { editable: ['rules.md', 'style.md'], others: [] },
  project: { editable: ['rules.md', 'memory.md'], others: ['decisions.md', 'tasks.md'] },
  task: { editable: [], others: ['brief.md', 'progress.md', 'plan.md', 'todo.md'] },
}

/**
 * What agents know besides the conversation: rules of the user, and notes about the project and the task. They are
 * files outside the repository, so that they survive every account, agent and workspace, and any agent can read them.
 */
export class Context {
  readonly #store: Store
  readonly #root: string
  /** Vecdo's data, which the agents of This computer leave alone. */
  readonly #dataDir: string
  /** The notes of a task or a project that are being written, by its id. */
  readonly #writes = new OnceAtATime()
  /** The commits between two others, which never change: without it, each start and end of a turn asks git 30 times. */
  readonly #commits = new Map<string, string[]>()

  constructor(store: Store, root: string, dataDir = dirname(root)) {
    this.#store = store
    this.#root = root
    this.#dataDir = dataDir
    mkdirSync(root, { recursive: true, mode: 0o700 })
  }

  /**
   * Makes a folder of the notes as a folder itself. Something in the guard may have put a link or a file in its place,
   * like an agent in the place of the notes of its own task, which it may change: that is removed, never followed.
   */
  #own(folder: string): void {
    if (!makeOwnFolder(folder, this.#root, { heal: true })) {
      throw new Error(`${folder} could not be made as a folder of the notes`)
    }
  }

  /**
   * The notes as the agent finds them in the folder of the task: links that git leaves out, or else where they are. Made
   * before a copy of the files is kept, so that no copy has the links.
   */
  link(workspaceId: string): Promise<Notes> {
    const { workspace } = this.#find(workspaceId)
    return link(workspace.path, this.#notesOf(workspaceId).all)
  }

  /**
   * The folders of the notes of a task: of its project and its own, and for a run of an automation also the notes that its
   * runs keep for each other, `kept`.
   */
  #notesOf(workspaceId: string): { all: Notes; kept: string | null } {
    const { workspace, folders } = this.#find(workspaceId)
    const automation = workspace.automationId ? this.#store.findAutomation(workspace.automationId) : undefined
    const kept = automation ? this.#refreshAutomation(automation) : null
    return { all: kept ? { ...folders, automation: kept } : folders, kept }
  }

  /**
   * Brings the notes of a task up to date. Agents may only change those in `writable`. `more`: the checks of the other
   * repositories that the task may change, by repository. `linked`: what `link` gave, when it has run already. `skills`:
   * the names of the skills of Vecdo that its agent has now, as Vecdo wrote them (`Skills.own`). `chatId`: the chat whose
   * agent it is for, which is told how it runs: in a guard also with Full access where Vecdo Bot leads the task, and
   * whether nothing waits for a permission. `readOnly`: it only reads and reports.
   */
  async prepare(
    workspaceId: string,
    checks: Check[] = [],
    more: Map<string, Check[]> = new Map(),
    linked: Notes | null = null,
    skills: ReadonlySet<string> = new Set(),
    chatId: string | null = null,
    readOnly = false,
  ): Promise<{ instructions: string; notes: Notes; writable: string[] }> {
    const { workspace, project, folders } = this.#find(workspaceId)
    await this.refresh(workspaceId)
    const { all, kept } = this.#notesOf(workspaceId)
    const notes = linked ?? (await link(workspace.path, all))
    const computer = project.computer ? computerPlace(workspace.path, this.#dataDir) : null
    // Also when the folder got git later: the task still works in a copy. This computer has no folder of the user.
    const folder = workspace.copy && !computer ? project.path : null
    const projects = this.#store.listProjects()
    const repositories = project.repositories.map((path) => {
      const task = workspace.repositories.find(({ repository }) => repository === path)
      const there = task && existsSync(task.path)
      return {
        path,
        project: projects.find((other) => other.path === path)?.name ?? null,
        task: there ? { path: task.path, branch: task.branch, checks: more.get(path) ?? [] } : null,
      }
    })
    // The branch that the Changes compare the task with, which its agent compares with too.
    const main = folder || computer ? null : await mainOf(workspace.path).catch(() => null)
    const rules = this.#rules(project)
    const { access, led, unasked, free } = toldAccess(this.#store, project.id, chatId, readOnly)
    const theirs = chatId === null || readOnly ? null : staysTold(this.#store, chatId)
    const place = [folder, repositories, access, computer, main] as const
    const docs = docsTold(this.#store, chatId, readOnly)
    return {
      instructions: instructions(notes, rules, checks, ...place, skills, led, unasked, free, theirs, docs),
      notes,
      writable: [folders.task, ...(kept ? [kept] : [])],
    }
  }

  /**
   * The notes of an automation, as the owner decided on 2026-12-09 (5A): `notes`, what its runs wrote for the next ones,
   * and `decided`, what the user answered in its runs, from the records.
   */
  automationNotes(id: string): { notes: string; decided: string } {
    const folder = this.#refreshAutomation(this.#store.getAutomation(id))
    return { notes: read(join(folder, AUTOMATION_NOTES), this.#root), decided: read(join(folder, DECIDED), this.#root) }
  }

  /** The user changes what the runs of an automation read. What they decided stays Vecdo's to write. */
  writeAutomationNotes(id: string, text: string): { notes: string; decided: string } {
    const folder = this.#refreshAutomation(this.#store.getAutomation(id))
    replace(join(folder, AUTOMATION_NOTES), text, this.#root)
    return this.automationNotes(id)
  }

  /**
   * Writes what the user answered in the runs of an automation, and its notes the first time. By its id, so that they stay
   * when it is renamed or moved to another project. Returns the folder.
   */
  #refreshAutomation(automation: Automation): string {
    const folder = join(this.#root, AUTOMATIONS, automation.id)
    this.#own(folder)
    const runs = new Set(
      this.#store
        .listWorkspaces()
        .filter(({ automationId }) => automationId === automation.id)
        .map(({ id }) => id),
    )
    const decided = this.#decisions(automation.projectId).filter(({ workspaceId }) => runs.has(workspaceId))
    replace(join(folder, DECIDED), decisionLog(decided), this.#root)
    if (!lstatSync(join(folder, AUTOMATION_NOTES), { throwIfNoEntry: false })?.isFile()) {
      replace(join(folder, AUTOMATION_NOTES), `# Notes of the automation "${automation.name}"\n`, this.#root)
    }
    return folder
  }

  /** The turns of a task as the notes have them, which other tasks read too: without the values that it keeps. */
  #turns(workspaceId: string): Turn[] {
    return this.#store.listTurns(workspaceId).map((turn) => this.#store.quoted(turn.chatId, turn))
  }

  /** What the user was asked in the tasks of a project, or in one of them, and answered: the same. */
  #decisions(projectId: string, workspaceId?: string): ReturnType<Store['listAnswers']> {
    return this.#store
      .listAnswers(projectId, workspaceId)
      .map((decision) => this.#store.quoted(decision.chatId, decision))
  }

  /**
   * Writes the notes that are made from the work log, those of the project and of the task. In pieces, because it comes
   * at each start and end of a turn: nobody who writes or answers in another chat waits for it.
   */
  async refresh(workspaceId: string): Promise<void> {
    await this.#refreshProject(this.#store.getWorkspace(workspaceId).projectId)
    await this.#writes.do(workspaceId, () => this.#refreshTask(workspaceId))
  }

  async #refreshTask(workspaceId: string): Promise<void> {
    const { workspace, project, folders } = this.#find(workspaceId)
    this.#own(folders.task)
    const turns = this.#turns(workspaceId)
    // Of a long task only the last turns are read in full, and of the others what the notes have of them.
    const noted = this.#store.readKinds(workspaceId, NOTED)
    const inFull = new Map<string, TurnEvent[]>()
    const eventsOf = ({ turn }: Pick<DoneTurn, 'turn'>) => {
      const events = inFull.get(turn.id) ?? this.#store.quoted(turn.chatId, this.#store.readTurn(turn.id))
      inFull.set(turn.id, events)
      return events
    }
    const reading = turns.map(async (turn, n): Promise<DoneTurn> => {
      const { family } = this.#store.getAccount(turn.accountId)
      const next = turns.slice(n + 1).find(({ head }) => head)?.head ?? null
      const recent = n >= turns.length - TURNS_WITH_COMMITS
      return {
        turn,
        who: `${family} ${turn.model}`,
        events: this.#store.quoted(turn.chatId, noted.get(turn.id) ?? []),
        commits: recent && turn.head !== next ? await this.#commitsBetween(workspace.path, turn.head, next) : [],
      }
    })
    const done = await Promise.all(reading)
    const added = new Map(done.map(({ turn, events }) => [turn.id, addedIn(events)]))
    const byVecdo = new Set(done.filter(({ events }) => begunIn(events)).map(({ turn }) => turn.id))
    const quotes = new Map(
      done.flatMap(({ turn, events: [started] }) =>
        started?.type === 'turn.started' && started.quote ? [[turn.id, started.quote] as const] : [],
      ),
    )
    const write = async (name: string, note: Generator<void, string>) =>
      replace(join(folders.task, name), await inPieces(note), this.#root)
    const decisions = this.#decisions(project.id, workspaceId)
    await write('brief.md', writesBrief(turns, decisions, added, byVecdo, quotes))
    await write('conversation.md', writesConversation(done, eventsOf))
    // One file is one line, whatever its name is.
    const named = (name: string) => (/\p{Cc}/u.test(name) ? JSON.stringify(name) : name)
    const changedIn = async (folder: string) =>
      (await notCommitted(folder).catch(() => []))
        .slice(0, 50)
        .map(({ state, path, from }) => `${state} ${from ? `${named(from)} -> ` : ''}${named(path)}`)
    const now: Now = { branch: workspace.branch, changed: await changedIn(workspace.path) }
    const there = workspace.repositories.filter(({ path }) => existsSync(path))
    const others = await Promise.all(
      there.map(async ({ repository, path, branch }) => ({
        ...{ name: basename(repository), path, branch },
        changed: await changedIn(path),
      })),
    )
    const detailed = done.map((one, n) => (n < done.length - DETAILED_TURNS ? one : { ...one, events: eventsOf(one) }))
    await write('progress.md', writesProgress(detailed, now, others))
  }

  /** The commits from one to another, or to where the task is now. Of two that are known it is asked once. */
  async #commitsBetween(cwd: string, from: Turn['head'], to: string | null): Promise<string[]> {
    if (!from) return []
    const key = `${from}..${to}`
    const known = to && this.#commits.get(key)
    if (known) return known
    const log = await git(
      cwd,
      'log',
      '--reverse',
      '--max-count=50',
      '--format=%h %s',
      `${from}..${to ?? 'HEAD'}`,
    ).catch(() => null)
    const commits = log?.split('\n').filter(Boolean) ?? []
    if (to && log !== null) {
      if (this.#commits.size >= MOST_COMMITS_KEPT) this.#commits.clear()
      this.#commits.set(key, commits)
    }
    return commits
  }

  /** The notes of a project, once for all of its tasks that start or end a turn at the same moment. */
  #refreshProject(projectId: string): Promise<void> {
    return this.#writes.do(projectId, async () => {
      const project = this.#store.getProject(projectId)
      const folder = this.#folderOf(project)
      this.#own(folder)
      const decisions = await inPieces(writesDecisions(this.#decisions(projectId)))
      replace(join(folder, 'decisions.md'), decisions, this.#root)
      replace(join(folder, 'tasks.md'), await inPieces(this.#writesTasks(projectId)), this.#root)
      if (!read(join(folder, 'memory.md'), this.#root))
        replace(join(folder, 'memory.md'), `${MEMORY_TITLE}\n\n## Pinned\n\n## Key Facts\n`, this.#root)
    })
  }

  *#writesTasks(projectId: string): Generator<void, string> {
    const soon = this.#store.linedTasks()
    const tasks: ListedTask[] = []
    for (const workspace of this.#store.listWorkspaces(projectId).toReversed()) {
      if (tasks.length === LISTED_TASKS) break
      const ends = this.#store.endsOfTurns(workspace.id)
      if (ends) {
        const [first, last] = ends.map((turn) => this.#store.quoted(turn.chatId, turn)) as typeof ends
        tasks.unshift({ workspace, first, last, soon: soon.has(workspace.id) })
      }
      yield
    }
    return yield* writesTasks(tasks)
  }

  #memoryFolder(project: Project): string {
    return join(this.#folderOf(project), 'memory')
  }

  #listDailySummaries(project: Project): MemoryDay[] {
    const folder = this.#memoryFolder(project)
    if (!isOwnFolder(folder, this.#root)) return []
    const days: MemoryDay[] = []
    for (const entry of readdirSync(folder)) {
      const match = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(entry)
      if (!match?.[1]) continue
      const file = join(folder, entry)
      if (!isFile(file)) continue
      const text = read(file, this.#root)
      days.push({ day: match[1], entries: countDailyEntries(text), bytes: utf8Bytes(text) })
    }
    return days.sort((a, b) => b.day.localeCompare(a.day))
  }

  /** Lists the unlimited daily memory logs (`YYYY-MM-DD.md`) of a project, newest first. */
  memoryDays(projectId: string): MemoryDay[] {
    return this.#listDailySummaries(this.#store.getProject(projectId))
  }

  /** Reads one daily memory log of a project (`YYYY-MM-DD`), never following links. */
  readMemoryDay(projectId: string, day: string): { day: string; text: string } {
    if (!isMemoryDay(day)) throw new RequestError('invalid', `Not a daily memory date: ${day}`)
    const folder = this.#memoryFolder(this.#store.getProject(projectId))
    if (!isOwnFolder(folder, this.#root)) return { day, text: '' }
    return { day, text: read(join(folder, `${day}.md`), this.#root) }
  }

  /** The rules, when they were changed after this time. */
  rulesChangedSince(workspaceId: string, at: number): Rules | null {
    const { project } = this.#find(workspaceId)
    const files = [
      join(this.#root, 'rules.md'),
      join(this.#root, 'style.md'),
      join(this.#folderOf(project), 'rules.md'),
    ]
    // Whole milliseconds, like the times of turns. A file written in the same one was there for the turn.
    const changed = files.some((file) => Math.floor(statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > at)
    // What an agent of this task noticed itself is nothing new to it.
    const likes = this.#store.listPreferences().some(({ status, byUser, seen, changedAt }) => {
      const own = status === 'active' && !byUser && seen.at(-1)?.workspaceId === workspaceId
      return changedAt > at && status !== 'noticed' && !own
    })
    return changed || likes ? this.#rules(project) : null
  }

  /**
   * What the notes have of a task goes along when it goes to another project (`Workspaces.move`): its own folder with its
   * plan, the pages that its chats showed and what it learned, which the project that it leaves needs no more. A page
   * whose name another task uses there is kept for its chats alone, so that no page of anyone is written over.
   */
  moveTask(from: Workspace, to: Workspace): void {
    const [left, here] = [from, to].map(({ projectId }) => this.#store.getProject(projectId)) as [Project, Project]
    const [old, now] = [this.#taskFolder(left, from), this.#taskFolder(here, to)]
    this.#own(dirname(now))
    if (isOwnFolder(old, this.#root) && !lstatSync(now, { throwIfNoEntry: false })) renameSync(old, now)
    const chats = new Set(this.#store.listChats(to.id).map(({ id }) => id))
    this.#movePages(left, here, chats)
    this.#moveFacts(left, here, basename(from.path), basename(to.path))
  }

  /** The pages that these chats showed, from one project to another. */
  #movePages(left: Project, here: Project, chats: ReadonlySet<string>): void {
    const [old, now] = [this.#artifacts(left.id), this.#artifacts(here.id)]
    for (const [source, own] of [
      [old, null] as const,
      ...[...chats].map((chatId) => [this.#pagesOf(old, chatId), chatId] as const),
    ]) {
      const index = this.#index(source)
      const going = Object.entries(index).filter(([, { chatId }]) => chats.has(chatId))
      for (const [name, entry] of going) {
        if (!ArtifactName.safeParse(name).success) continue
        const file = join(source, `${name}.${ARTIFACT_FILES[entry.kind]}`)
        if (!isFile(file)) continue
        const taken = this.#index(now)[name]
        const target = taken && !chats.has(taken.chatId) ? this.#pagesOf(now, own ?? entry.chatId) : now
        this.#keepPage(target, name, entry, read(file, this.#root))
        rmSync(file, { force: true })
        delete index[name]
      }
      if (going.length > 0) writeOwn(join(source, INDEX), JSON.stringify(index, null, 2), { root: this.#root })
    }
  }

  /** What a task learned, from the memory of one project to that of another. */
  #moveFacts(left: Project, here: Project, task: string, name: string): void {
    const facts = new Map<string, LearnedFact & { day: string }>()
    const take = (file: string) => {
      const taken = takeFactsOf(read(file, this.#root), task)
      if (taken.facts.length === 0) return
      for (const fact of taken.facts)
        facts.set(fact.text, { ...fact, pinned: fact.pinned || !!facts.get(fact.text)?.pinned })
      replace(file, taken.text, this.#root)
    }
    for (const { day } of this.#listDailySummaries(left)) take(join(this.#memoryFolder(left), `${day}.md`))
    take(join(this.#folderOf(left), 'memory.md'))
    for (const day of new Set([...facts.values()].map((fact) => fact.day))) {
      this.#remember(
        here,
        [...facts.values()].filter((fact) => fact.day === day),
        name,
        day,
      )
    }
  }

  /**
   * Moves what an agent has learned into the 3-layer project memory (`memory/YYYY-MM-DD.md` + compact `memory.md`).
   * Agents do not write there themselves, because several work at the same time.
   */
  learn(workspaceId: string): { facts: string[]; isFull: boolean; hadInput: boolean } {
    const { workspace, project, folders } = this.#find(workspaceId)
    const file = join(folders.task, 'learned.md')
    const rawLearned = read(file, this.#root)
    // Every task of the project reads it, so it has no value that this one keeps as a secret.
    const chats = this.#store.listChats(workspaceId)
    const quoted = (text: string) => chats.reduce((words, { id }) => this.#store.quoted(id, words), text)
    const extracted = extractLearnedFacts(rawLearned)
      .map(({ text, pinned }) => ({ text: withoutSecrets(quoted(text)).replace(/\s+/g, ' ').trim(), pinned }))
      .filter(({ text }) => Boolean(text))
    if (extracted.length === 0) {
      rmSync(file, { force: true })
      return { facts: [], isFull: false, hadInput: false }
    }
    const day = new Date().toISOString().slice(0, 10)
    const merged = this.#remember(project, extracted, basename(workspace.path), day)

    rmSync(file, { force: true })
    return { facts: merged.facts, isFull: merged.isFull, hadInput: true }
  }

  /** Puts facts into the memory of a project, each once: in the log of the day, and in the short one while it has room. */
  #remember(project: Project, learned: LearnedFact[], workspace: string, day: string): MergeMemoryResult {
    const memoryFile = join(this.#folderOf(project), 'memory.md')
    const memory = read(memoryFile, this.#root)
    const dailySummaries = this.#listDailySummaries(project)
    const merged = mergeMemory({
      raw: memory,
      learned,
      workspace,
      day,
      dailySummaries,
    })

    // Crash-safe write order: persist unlimited daily logs first so nothing is lost if active summary is full.
    if (merged.dailyAppends.size > 0) {
      const memoryDir = this.#memoryFolder(project)
      this.#own(memoryDir)
      for (const [targetDay, lines] of merged.dailyAppends) {
        const dayFile = join(memoryDir, `${targetDay}.md`)
        const formatted = formatDailyLog(targetDay, read(dayFile, this.#root), lines)
        if (formatted.added.length > 0) replace(dayFile, formatted.text, this.#root)
      }
    }

    if (merged.memoryChanged) {
      const exactSummaries = this.#listDailySummaries(project)
      const exactText = formatMemory(parseMemory(merged.memoryText), exactSummaries)
      const finalText = utf8Bytes(exactText) <= MEMORY_BYTES ? exactText : merged.memoryText
      replace(memoryFile, finalText, this.#root)
    }
    return merged
  }

  async read({ projectId, workspaceId }: Params<'context.read'>): Promise<ContextFile[]> {
    if (workspaceId) {
      await this.refresh(workspaceId)
      return filesIn(this.#find(workspaceId).folders.task, FILES.task, this.#root)
    }
    if (!projectId) return filesIn(this.#root, FILES.all, this.#root)
    const project = this.#store.getProject(projectId)
    await this.#refreshProject(projectId)
    return filesIn(this.#folderOf(project), FILES.project, this.#root)
  }

  write({ projectId, name, text }: Params<'context.write'>): ContextFile {
    const day = projectId ? memoryDayOfName(name) : null
    if (day) {
      if (text.length > 500_000) throw new RequestError('invalid', 'Daily memory note is too long')
      const project = this.#store.getProject(projectId as string)
      const memoryDir = this.#memoryFolder(project)
      const target = join(memoryDir, `${day}.md`)
      if (text.trim() === '') {
        if (isOwnFolder(memoryDir, this.#root) && isFile(target)) {
          rmSync(target, { force: true })
        }
      } else {
        this.#own(memoryDir)
        replace(target, text, this.#root)
      }
      const memoryFile = join(this.#folderOf(project), 'memory.md')
      const existingMemory = read(memoryFile, this.#root)
      if (/^##\s+Daily Notes\b/im.test(existingMemory)) {
        const updated = formatMemory(parseMemory(existingMemory), this.#listDailySummaries(project))
        if (utf8Bytes(updated) <= MEMORY_BYTES) replace(memoryFile, updated, this.#root)
      }
      return { name, text, editable: true }
    }
    if (text.length > 50_000) throw new RequestError('invalid', 'Note is too long')
    const { editable } = projectId ? FILES.project : FILES.all
    if (!editable.includes(name)) throw new RequestError('invalid', `Can be changed: ${editable.join(', ')}`)
    const folder = projectId ? this.#folderOf(this.#store.getProject(projectId)) : this.#root
    this.#own(folder)
    replace(join(folder, name), text, this.#root)
    return { name, text, editable: true }
  }

  #find(workspaceId: string) {
    const workspace = this.#store.getWorkspace(workspaceId)
    const project = this.#store.getProject(workspace.projectId)
    const folders = { project: this.#folderOf(project), task: this.#taskFolder(project, workspace) }
    return { workspace, project, folders }
  }

  /** The notes of a task. With its id, because the name is free again after a task was removed. */
  #taskFolder(project: Project, { id, path }: Workspace): string {
    return join(this.#folderOf(project), 'tasks', `${basename(path)}-${id.slice(0, 8)}`)
  }

  /**
   * An artifact that an agent shows the user, kept in the notes of its project, where every agent of the project can
   * read it, as `.context/project/artifacts/` of its task. The same name again replaces it. The index next to the pages
   * says what each is, which chat showed it and when, for other agents that look for context.
   */
  saveArtifact(
    projectId: string,
    page: { name: string; kind: ArtifactKind; text: string; title: string; chatId: string },
  ): string {
    const folder = this.#artifacts(projectId)
    const { name, kind, title, chatId } = page
    // The chat has it for the whole project now, not only for itself.
    const own = this.#pagesOf(folder, chatId)
    if (isOwnFolder(own, this.#root))
      for (const extension of Object.values(ARTIFACT_FILES)) rmSync(join(own, `${name}.${extension}`), { force: true })
    return this.#keepPage(folder, name, { title, kind, chatId, at: Date.now() }, page.text)
  }

  #keepPage(folder: string, name: string, entry: Omit<ArtifactEntry, 'name'>, text: string): string {
    this.#own(folder)
    const file = join(folder, `${name}.${ARTIFACT_FILES[entry.kind]}`)
    // One name is one artifact, also when it is shown as the other kind now.
    for (const other of Object.values(ARTIFACT_FILES)) rmSync(join(folder, `${name}.${other}`), { force: true })
    writeOwn(file, text, { root: this.#root })
    const index = this.#index(folder)
    index[name] = entry
    writeOwn(join(folder, INDEX), JSON.stringify(index, null, 2), { root: this.#root })
    return file
  }

  /** The pages of a chat that came from another project, whose names other tasks use here (`moveTask`). */
  #pagesOf(artifacts: string, chatId: string): string {
    return join(artifacts, 'moved', chatId)
  }

  /** `chatId`: the chat that shows it, or whose agent reads it. */
  readArtifact(projectId: string, name: string, chatId?: string): { kind: ArtifactKind; text: string } {
    const file = this.artifactFile(projectId, name, chatId)
    return { kind: file.endsWith('.md') ? 'markdown' : 'html', text: read(file, this.#root) }
  }

  /**
   * The whole path of the file of an artifact, which every agent can read. By its name and nothing else: the engine
   * reads it outside the data guard, where a path in the place of a name would lead to any file of the computer.
   */
  artifactFile(projectId: string, name: string, chatId?: string): string {
    if (!ArtifactName.safeParse(name).success) throw new RequestError('not_found', `There is no artifact ${name}`)
    const folder = this.#artifacts(projectId)
    const own = chatId && this.#store.findChat(chatId) ? this.#pagesOf(folder, chatId) : null
    for (const place of own && isOwnFolder(own, this.#root) ? [own, folder] : [folder]) {
      for (const extension of Object.values(ARTIFACT_FILES)) {
        const file = join(place, `${name}.${extension}`)
        // Only a file itself: the engine reads it outside the data guard, where a link in its place could lead to any file.
        if (isFile(file)) return file
      }
    }
    throw new RequestError('not_found', `There is no artifact ${name}`)
  }

  /** The artifacts of a project, the newest first. */
  listArtifacts(projectId: string): ArtifactEntry[] {
    const folder = this.#artifacts(projectId)
    return Object.entries(this.#index(folder))
      .filter(([name, entry]) => isFile(join(folder, `${name}.${ARTIFACT_FILES[entry.kind]}`)))
      .map(([name, entry]) => ({ name, ...entry }))
      .sort((a, b) => b.at - a.at)
  }

  #artifacts(projectId: string): string {
    return join(this.#folderOf(this.#store.getProject(projectId)), 'artifacts')
  }

  #index(folder: string): Record<string, Omit<ArtifactEntry, 'name'>> {
    try {
      const kept: unknown = JSON.parse(read(join(folder, INDEX), this.#root))
      return typeof kept === 'object' && kept !== null ? (kept as Record<string, Omit<ArtifactEntry, 'name'>>) : {}
    } catch {
      return {}
    }
  }

  /** By the folder of the project, not its name, which the user can change. Until then they were the same. */
  #folderOf({ id, path }: Project): string {
    return join(this.#root, `${slug(basename(path), 'project')}-${id.slice(0, 8)}`)
  }

  /** Removes the notes of a task that is deleted. Those of its project stay. */
  forgetTask(workspaceId: string): void {
    const { project, folders } = this.#find(workspaceId)
    rmSync(folders.task, { recursive: true, force: true })
    for (const { id } of this.#store.listChats(workspaceId))
      rmSync(this.#pagesOf(this.#artifacts(project.id), id), { recursive: true, force: true })
  }

  /** How the user wants to be talked to, like "Always reply in Burmese", for the Decider too. */
  style(): string {
    return read(join(this.#root, 'style.md'), this.#root).trim()
  }

  /**
   * All that the user wrote down for agents, for Vecdo Bot, which writes to the tasks of every project and answers them:
   * also the rules of each project, in full. From the disk each time, so that a change counts from its next turn.
   */
  rulesForBot(): BotRules {
    const { likes = [] } = this.#likes()
    const all = this.#store.listProjects().map((project) => ({ project, text: this.#rulesOf(project) }))
    return {
      ...{ all: this.#rulesOf(null), style: this.style(), likes },
      computer: all.find(({ project }) => project.computer)?.text ?? '',
      projects: all.flatMap(({ project: { id, name, computer }, text }) =>
        text && !computer ? [{ id, name, text }] : [],
      ),
    }
  }

  /** What the user wrote down for the agents of a project, or for those of every one. */
  #rulesOf(project: Project | null): string {
    return read(join(project ? this.#folderOf(project) : this.#root, 'rules.md'), this.#root).trim()
  }

  /** How the user likes to work, and what was noticed once, when agents look for more. */
  #likes(): Pick<Rules, 'likes' | 'noticed'> {
    const all = this.#store.listPreferences()
    const noticed = all.filter(({ status }) => status === 'noticed').slice(-20)
    return {
      likes: all.filter(({ status }) => status === 'active').map(({ text }) => text),
      ...(this.#store.getSettings().learnPreferences && { noticed: noticed.map(({ id, text }) => ({ id, text })) }),
    }
  }

  #rules(project: Project): Rules {
    return {
      all: this.#rulesOf(null),
      project: this.#rulesOf(project),
      style: this.style(),
      ...this.#likes(),
    }
  }
}

/**
 * Shows the folders inside the workspace, where agents and the user look for them. Returns the paths to use, which are
 * the real ones when the project has something else in that place.
 */
async function link(workspace: string, folders: Notes): Promise<Notes> {
  const inside: Notes = {
    ...{ project: '.context/project', task: '.context/task' },
    ...(folders.automation ? { automation: '.context/automation' } : {}),
  }
  givesNotes(workspace, [folders.task, ...(folders.automation ? [folders.automation] : [])])
  try {
    await exclude(workspace, Object.values(inside))
    const parent = join(workspace, '.context')
    mkdirSync(parent, { recursive: true })
    if (lstatSync(parent).isSymbolicLink()) return folders
    for (const name of ['project', 'task', 'automation'] as const) {
      const target = folders[name]
      const path = inside[name] && join(workspace, inside[name])
      if (!target || !path) continue
      if (!lstatSync(path, { throwIfNoEntry: false })) linkFolder(target, path)
      else if (!samePath(linkTargetOf(path), target)) return folders
    }
    return inside
  } catch {
    return folders
  }
}

/**
 * Keeps the links out of commits, without changing a file of the project. Only in the git folder itself: an agent may
 * change the git folder of a task, so a link there, like `info` to another folder, is never followed.
 */
async function exclude(workspace: string, paths: string[]): Promise<void> {
  const file = resolve(workspace, await git(workspace, 'rev-parse', '--git-path', 'info/exclude'))
  const gitFolder = dirname(dirname(file))
  const said = read(file, gitFolder)
  const lines = said.split('\n')
  const missing = paths.map((path) => `/${path}`).filter((line) => !lines.includes(line))
  if (missing.length === 0 || !makeOwnFolder(dirname(file), gitFolder)) return
  const newline = lines.at(-1) ? '\n' : ''
  writeOwn(file, `${said}${newline}${missing.join('\n')}\n`, { root: gitFolder, mode: 0o644 })
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  // Without the optional locks, so that it does not get in the way of the agent.
  const command = [...unguardedGit(cwd), '--no-optional-locks', ...args]
  const { stdout } = await exec(gitProgram(), command, { maxBuffer: 20_000_000, env: gitEnv() })
  return stdout.trimEnd()
}

function filesIn(
  folder: string,
  { editable, others }: { editable: string[]; others: string[] },
  root: string,
): ContextFile[] {
  return [...editable, ...others].flatMap((name) => {
    const text = read(join(folder, name), root)
    return text || editable.includes(name) ? [{ name, text, editable: editable.includes(name) }] : []
  })
}

/**
 * A file of the notes, `''` when it is not written yet. The engine reads it outside the data guard, where agents may
 * write or make files, so only a file itself in a folder of `root` with no link on the way, never what a link leads to,
 * nor a pipe that would keep it waiting (`readOwn`).
 */
function read(file: string, root: string): string {
  return readOwn(file, root)
}

/** In one step, so that an agent never reads half a file, and never through a link (`writeOwn`). */
function replace(file: string, text: string, root: string): void {
  if (read(file, root) === text) return
  writeOwn(file, text, { root })
}

/** Whether there is a file itself at `path`, not a link to one. */
const isFile = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false
