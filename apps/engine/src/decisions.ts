import { randomUUID } from 'node:crypto'
import { basename, isAbsolute, relative } from 'node:path'
import {
  accessSubject,
  allowedSubject,
  amountIn,
  answerSubject,
  type Backup,
  type BotAction,
  type BotAnswer,
  type Decision,
  type DecisionOption,
  DONT_SPEND,
  dollars,
  FULL_ACCESS,
  PERMISSION,
  RequestError,
  type Subject,
  type TrashItem,
  type TriedInGuard,
  type Turn,
  trashChosen,
  type Way,
  type WordsPlace,
} from '@vecdo/protocol'
import type { Permission, Question, TurnInput } from './adapter.ts'
import { allows, isUndecided, noOf, recommendedIn, refusedByBot } from './aside.ts'
import type { Authority, Judged, Part } from './authority.ts'
import type { Backups, Taking } from './backups.ts'
import { type Look, scriptOf, theirsNow } from './bot-scripts.ts'
import { keyOfDatabase, type Reached, type Taken } from './databases-taken.ts'
import type { Decider } from './decider.ts'
import { asideWords, DROPPED_WORDS, onlyReports, WAY_WORDS } from './instructions.ts'
import { isKeptByUser, type Lesson } from './learned.ts'
import type { LetDo } from './let-do.ts'
import type { LocalSetup } from './local-setup.ts'
import type { Answer as Merged, OwnMerges } from './own-merges.ts'
import {
  type Concern,
  concernsOf,
  forReadOnlyTurns,
  type Goes,
  MERGES,
  PUSH_ELSEWHERE,
  sinceChat,
  takingDatabases,
  UNREADABLE,
} from './policy.ts'
import type { Teaches } from './schema.ts'
import { reachesVecdo, withOwnSecrets } from './secret-paths.ts'
import { callsIn, type Dialect, dialectOf, withoutShell } from './shell.ts'
import { type AnsweredBy, eachText, type Store } from './store.ts'
import { bytesInWords, totalOf, trashLines } from './trash.ts'
import { accessOf } from './vecdo-bot-rules.ts'
import { worktreeRemoval } from './worktree-removal.ts'

/** The answers that bypass all permissions of a task, also the one of older versions. */
const BYPASS_ANSWERS = new Set<string>([PERMISSION.everything, 'Allow everything in this task'])

/**
 * Never allowed for good, because they can lose data. The skill git-safely tells agents what is asked, and a test holds
 * its table to this and to `wantsAsked`.
 */
export const ALWAYS_ASKED = new Set<Decision['category']>(['data', 'history'])

/**
 * Whether the user wants to be asked about this, by what Settings › When to ask says. The task's own branch and pull
 * request only when they turned that on; deleting and spending money always.
 */
export function wantsAsked(
  concern: Pick<Concern, 'category' | 'own'>,
  askBefore: { push: boolean; publish: boolean; branch: boolean },
): boolean {
  if (concern.own) return askBefore.branch
  if (concern.category === 'push' || concern.category === 'deploy') return askBefore.push
  if (concern.category === 'publish') return askBefore.publish
  return true
}
/**
 * The most severe first: what cannot be undone, money and keys, then what goes live or public. A command line that does
 * several things is asked once, about the most severe of them, and the question names the others.
 */
const SEVERITY: Record<Decision['category'], number> = {
  ...{ data: 0, history: 1, spend: 2, secret: 3, deploy: 4, publish: 5, push: 6 },
  ...{ guard: 7, tool: 8, signIn: 9, question: 10 },
}
/** The words of an agent as they may be stored: a password or a key in them is kept first, and hidden (`Runner.hidden`). */
type Hiding = (turn: Turn, text: string, place: WordsPlace) => string
/** A command of an agent, which is read like a line of a shell: `TOKEN=…` names its value. */
export const IN_SHELL: WordsPlace = { fence: { mark: '```', language: 'sh' }, command: true }
/** The other words of a question: a sentence, or what a tool is given. */
const IN_WORDS: WordsPlace = { fence: null }
const IN_JSON: WordsPlace = { fence: { mark: '```', language: 'json' } }

/** After this many answers that allowed the same once, "Always" is suggested. */
const SUGGEST_AFTER = 2
/** Of these only exactly the same rule is the same, but for the task's own branch and pull request. */
const EXACTLY: ReadonlySet<Decision['category']> = new Set(['push', 'deploy', 'publish', 'secret'])
/** The answer that trusts an MCP server, so that the tools it marks as only reading stop asking. */
export const trustLabel = (server: string) => `Trust ${server}`

/** How an agent marks the option it recommends, like Claude Code does. Agents are told to do the same. */
const RECOMMENDED = /\(recommended\)/i
const MERGING_TOOL =
  /^(merge|\S*(merge|enqueue)\S*(pull|request|branch|mr|pr)\S*|\S*(pull|request|branch|auto|mr|pr)\S*(merge|enqueue)\S*)$/i

/**
 * Whether a question is about a tool of an MCP server that merges a pull request or a branch, by its name. A "merge
 * request" of GitLab is only what others call a pull request: opening or reading one merges nothing, accepting it does.
 */
export function mergesByTool(title: string): boolean {
  const name = /^Use (\S+) of /.exec(title)?.[1] ?? ''
  const rest = name.replace(/merge[_-]?requests?/gi, '')
  return rest === name ? MERGING_TOOL.test(name) : /accept|merge|enqueue/i.test(rest)
}

interface Options {
  /** How long a minute of the settings lasts. Shorter in tests. */
  minuteMs?: number
  /** The folder with the secrets of a chat, which its own commands may read (`withOwnSecrets`). */
  secretsOf?: (chatId: string) => string | null
}

/**
 * A turn that ended before its question could wait, like while `ask_user` copied the pictures of its options or
 * `move_to_trash` measured what it would move: nothing is asked then, because nothing would ever drop the question.
 */
export class TurnEnded extends Error {
  constructor() {
    super('The turn has ended, so nothing was asked')
  }
}

/** Questions of agents that wait for the user. */
export class Decisions {
  readonly #store: Store
  readonly #minuteMs: number
  readonly #secretsOf: (chatId: string) => string | null
  readonly #waiting = new Map<
    string,
    { turnId: string; resolve: (answer: string) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
  >()
  #decider: Decider | null = null
  #gate: Gate | null = null
  #letDo: Pick<LetDo, 'take' | 'hasLet'> | null = null
  #backups: Backups | null = null
  #local: Pick<LocalSetup, 'before'> | null = null
  #merges: Pick<OwnMerges, 'instead' | 'cancel'> | null = null
  #hide: Hiding = (_turn, text) => text
  /** What the command of a waiting question takes away, as the engine read it from the command, for `keepFor`. */
  readonly #taken = new Map<string, { goes: Goes; taking: Taking }>()
  /** What the line of a waiting question runs, where Vecdo cannot read that first, for Vecdo Bot (bot-scripts.ts). */
  readonly #scripts = new Map<string, Look>()
  /** The backups that are being made for waiting questions, so that none is made twice. */
  readonly #keeping = new Map<string, Promise<Backup | null>>()

  constructor(store: Store, { minuteMs = 60_000, secretsOf = () => null }: Options = {}) {
    this.#store = store
    this.#minuteMs = minuteMs
    this.#secretsOf = secretsOf
  }

  /** What an agent asks with is stored without its passwords and keys, also those that the task did not have yet. */
  useHiding(hide: Hiding): void {
    this.#hide = hide
  }

  /** `value` as it may be stored: every password and key in its texts is kept as a secret of the task first, and hidden. */
  #hidden<T>(turn: Turn, value: T, place: WordsPlace): T {
    return eachText(value, (text) => this.#hide(turn, text, place))
  }

  /** The local setup of projects hears of the databases that a command reaches, before it runs. */
  useLocalSetup(local: Pick<LocalSetup, 'before'>): void {
    this.#local = local
  }

  /** While the user handed over everything, the engine merges the pull request of a task itself, or nobody does. */
  useMerges(merges: Pick<OwnMerges, 'instead' | 'cancel'>): void {
    this.#merges = merges
  }

  /** What commands take away is kept first by these, when the engine can tell exactly what it is. */
  useBackups(backups: Backups): void {
    this.#backups = backups
  }

  /**
   * For a question that waits about a command that deletes files or git history: keeps what the command takes away
   * and proves the copy, once, and gives the backup. `null` when there is none: the engine could not tell from the
   * command exactly what goes, it does not fit, it could not be proven, or it is the user's to answer whatever is kept,
   * like a worktree that no task made. Whoever may answer the question for the user
   * asks this first, like the gate of Vecdo Bot (rule R4, as the owner decided on 2026-12-19): it goes by what the
   * engine made and proved, never by what an agent says. Answering stays the caller's.
   */
  keepFor(decisionId: string): Promise<Backup | null> {
    const proven = this.#backups?.provenFor(decisionId)
    if (proven) return Promise.resolve(proven)
    const waiting = this.#taken.get(decisionId)
    const backups = this.#backups
    if (!waiting || !backups) return Promise.resolve(null)
    const making =
      this.#keeping.get(decisionId) ??
      // Never for what is the user's to answer whatever is kept (`unasked`).
      backups.keep(waiting.goes, waiting.taking, true).then((made) => ('backup' in made ? made.backup : null))
    this.#keeping.set(decisionId, making)
    return making
  }

  /** Whose command it is, as the engine knows it. `decisionId`: the question that a backup is made for. */
  #taking(turn: Turn, decisionId: string | null, command: string): Taking {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    return {
      projectId: this.#store.projectOf(turn.chatId),
      workspaceId,
      chatId: turn.chatId,
      decisionId,
      command: this.#hidden(turn, command, IN_SHELL),
    }
  }

  /** Says in the chat, where it happened, what Vecdo kept, with Undo. `asked`: the user allowed the command. */
  #kept(turn: Turn, { id, what, detail, bytes, expiresAt, kind }: Backup, asked: boolean): void {
    const event = { type: 'backup' as const, id, what, detail, bytes, expiresAt, asked }
    this.#store.append(turn, kind === 'database' ? { ...event, kind } : event)
  }

  /**
   * Keeps the env files, like `.env`, in these folders before the agent may write over them. It asks nothing and holds
   * nothing up: what cannot be kept is told after the turn, when it changed.
   */
  async keepEnv(turn: Turn, folders: readonly string[]): Promise<void> {
    if (!PASSES_HERE) return
    await this.#backups?.keepEnv(turn.id, folders, this.#taking(turn, null, BEFORE_TURN)).catch((error) => {
      console.error('The env files could not be kept', error)
    })
  }

  /** Says in the chat which env files changed since `keepEnv`, each with Undo, before the turn ends. */
  async settleEnv(turn: Turn): Promise<void> {
    const settled = await this.#backups?.settleEnv(turn.id).catch((error) => {
      console.error('What became of the env files could not be told', error)
    })
    for (const backup of settled?.changed ?? []) {
      const { id, what, detail, bytes, expiresAt } = backup
      this.#store.append(turn, { type: 'backup', id, what, detail, bytes, expiresAt, asked: false, kind: 'env' })
    }
    for (const { path, why } of settled?.unkept ?? []) {
      this.#store.append(turn, {
        type: 'notice',
        text: `${path} changed, and Vecdo kept nothing of it first, because ${why}.`,
      })
    }
  }

  /**
   * Keeps the databases of this computer whose schema a line changes, or which it empties or deletes, just before it
   * runs, so that the user can put them back: `taken`, but for the one that was kept with its question (`goes`). It
   * lets nothing pass that would be asked, and holds nothing up that would not: a database that cannot be kept goes as
   * it did before, and what is told of it says why. Gives `told` with that.
   */
  async #keepDatabases(
    turn: Turn,
    command: string,
    taken: readonly Taken[],
    goes: Goes | undefined,
    told: () => string[],
  ): Promise<string[]> {
    const backups = this.#backups
    const asked = goes?.kind === 'database' ? keyOfDatabase(goes.at) : null
    let why: string | null = null
    const seen = new Set(asked === null ? [] : [asked])
    for (const { at, deletes, other } of backups ? taken : []) {
      if (other === 'volume') continue
      if (at === null) {
        if (deletes && other) why ??= 'Vecdo does not keep databases of this kind'
        else if (deletes) why ??= 'Vecdo cannot tell from the command exactly which database it is'
        continue
      }
      if (seen.has(keyOfDatabase(at))) continue
      seen.add(keyOfDatabase(at))
      const made = await backups?.keep({ kind: 'database', at }, this.#taking(turn, null, command))
      if (!made) continue
      if ('backup' in made) {
        if (this.#store.findTurn(turn.id)?.status !== 'running') {
          if (!made.again) await backups?.drop(made.backup.id)
          throw new TurnEnded()
        }
        this.#kept(turn, made.backup, false)
      } else if (deletes && !made.nothing) why ??= made.why
    }
    const texts = told().map((text) =>
      backups && VOLUMES_TOLD.test(text) ? `${text} Vecdo kept nothing of them first.` : text,
    )
    const about = why === null ? -1 : texts.findIndex((text) => DATABASE_TOLD.test(text))
    return about < 0 ? texts : texts.with(about, `${texts[about]} Vecdo kept nothing of it first, because ${why}.`)
  }

  /** The backup that whoever answers for the user had made for a question (`keepFor`), once it is ready. */
  async #provenOf(id: string): Promise<Backup | null> {
    return (await this.#keeping.get(id)?.catch(() => null)) ?? this.#backups?.provenFor(id) ?? null
  }

  /** The databases that a line takes, each once, but for the one of its question (`goes`). */
  #others(taken: readonly Taken[], goes?: Goes): Taken[] {
    const seen = new Set(goes?.kind === 'database' ? [keyOfDatabase(goes.at)] : [])
    return taken.filter(({ at }) => {
      if (at === null) return true
      const key = keyOfDatabase(at)
      return !seen.has(key) && seen.add(key)
    })
  }

  /** The Decider thinks about the questions of agents, when the user has turned it on. */
  useDecider(decider: Decider): void {
    this.#decider = decider
  }

  /**
   * Vecdo Bot looks first at what the tasks that it leads ask, when the user lets it answer: what it may do about each
   * question is told by this gate when it is asked, and kept with it.
   */
  useGate(gate: Gate): void {
    this.#gate = gate
  }

  /** What the user let a task do from their list goes on when the task comes to it (let-do.ts). */
  useLetDo(letDo: Pick<LetDo, 'take' | 'hasLet'>): void {
    this.#letDo = letDo
  }

  /** Vecdo Bot leaves a question to the user, so the Decider thinks about it as without the bot. */
  withoutBot(id: string): void {
    const waiting = this.#waiting.get(id)
    const turn = waiting && this.#store.findTurn(waiting.turnId)
    if (turn) this.#decider?.consider(turn, this.#store.getDecision(id))
  }

  /** Ends the waiting of a turn that is being stopped. */
  cancel(turnId: string): void {
    this.#decider?.cancel(turnId)
    this.#merges?.cancel(turnId)
    for (const [id, waiting] of this.#waiting) {
      if (waiting.turnId !== turnId) continue
      clearTimeout(waiting.timer)
      this.#waiting.delete(id)
      waiting.reject(new Error('The turn was stopped'))
    }
  }

  /**
   * Waits until somebody answers. When the user wants it, a question that waits too long is answered with the option
   * the agent recommends, so that the work goes on.
   */
  ask(turn: Turn, question: Question, id: string = randomUUID()): Promise<string> {
    question = this.#hidden(turn, question, IN_WORDS)
    const options = question.options.map((option) =>
      RECOMMENDED.test(option.label) ? { ...option, recommended: true } : option,
    )
    const parts = [{ category: 'question' as const }]
    const answered = this.#wait(turn, { category: 'question', ...question, options }, parts, id)
    this.#think(turn, id)
    return answered
  }

  /**
   * A question that was kept while its task was paused waits again, with the same id, in the turn that goes on with the
   * task: nothing of it is lost. Fails when it is not kept any more, or when the turn is stopped.
   */
  again(turn: Turn, id: string): Promise<string> {
    if (this.#store.findTurn(turn.id)?.status !== 'running') return Promise.reject(new TurnEnded())
    const answered = new Promise<string>((resolve, reject) => {
      this.#waiting.set(id, { turnId: turn.id, resolve, reject })
      // Who leads the task, and whether Vecdo Bot answers, may have changed while it was kept.
      const kept = this.#store.findDecision(id)
      const judged = kept?.authority
      // What the bot answered before, and is the user's all the same, stays theirs.
      const tried = kept?.bot && kept.bot.answer !== null ? kept.bot : null
      const bot = tried ?? (judged ? this.#gate?.begins(turn.chatId, judged) : null) ?? null
      if (this.#store.reopenDecision(id, turn, bot)) {
        this.#gate?.asked(id)
        return
      }
      this.#waiting.delete(id)
      reject(new Error('The question is not kept any more'))
    })
    this.#think(turn, id)
    return answered
  }

  /**
   * What happens to a question while it waits: the Decider thinks about it, when the user has turned it on and Vecdo Bot
   * does not look at it first, and when the user wants it, one that waits too long is answered with the option the agent
   * recommends.
   */
  #think(turn: Turn, id: string): void {
    const waiting = this.#waiting.get(id)
    if (!waiting) return // the turn has ended: nothing waits, for the Decider or the time either
    const decision = this.#store.getDecision(id)
    if (decision.bot?.did !== 'looks') this.#decider?.consider(turn, decision)
    const answer = recommendedIn(decision)
    const minutes = this.#store.getSettings().answerAfter
    if (minutes && answer !== null) {
      waiting.timer = setTimeout(() => {
        try {
          this.answer(id, answer, 'vecdo')
        } catch {
          return // answered or stopped in the meantime
        }
        const time = minutes === 1 ? '1 minute' : `${minutes} minutes`
        const text = `Nobody answered in ${time}, so the agent goes on with what it recommended: ${answer}`
        this.#store.append(turn, { type: 'notice', text })
      }, minutes * this.#minuteMs)
      waiting.timer.unref()
    }
  }

  /**
   * Before a login signs in to a server that its CLI connects to itself, like Figma, which only the user can do in the
   * browser. The Decider never answers it, and nobody's silence does: a sign-in is the user's. Gives whether to sign in
   * now, or what the agent is told instead.
   */
  async signIn(
    turn: Turn,
    { server, login, cli }: { server: string; login: string; cli: string },
  ): Promise<{ signIn: true } | { signIn: false; told: string }> {
    const name = server.charAt(0).toUpperCase() + server.slice(1)
    const yes = `Sign in to ${name}`
    const no = `Go on without ${name}`
    const decision = {
      category: 'signIn' as const,
      title: yes,
      about: `${name} needs a sign-in for this login`,
      detail: `${name} is added in Vecdo, but the login ${login} of ${cli} has not signed in to it yet. Your browser opens ${name}: choose Allow access there. The agent goes on by itself when you are done.`,
      options: [yes, no].map((label) => ({ label, description: null })),
      multiple: false,
    }
    const id = randomUUID()
    const answer = await this.#wait(turn, decision, [{ category: 'signIn' }], id)
    if (answer === yes) return { signIn: true }
    const said = answer === no ? '' : ` They said: ${answer}`
    const theirs = `The user does not sign in to ${server} now.${said} Go on without it, and say in your final answer what needs it.`
    return { signIn: false, told: this.#insteadOf(id) ?? theirs }
  }

  /**
   * Before a task spends money with an API key, and again when it has spent what was allowed. No estimate, as the owner
   * decided: a cap, which the user can change by answering with another amount. Gives the amount, `null` for nothing.
   */
  async spend(
    turn: Turn,
    {
      id,
      label,
      offer,
      left,
      budget,
      allowed,
    }: { id: string; label: string; offer: number; left: number; budget: number; allowed: number },
  ): Promise<number | null> {
    const title =
      allowed > 0
        ? `This task has spent the ${dollars(allowed)} allowed with "${label}". Spend up to ${dollars(offer)} more?`
        : `Use the key "${label}" for this task, up to ${dollars(offer)}?`
    const detail = `Every message with a key costs money. ${dollars(left)} of ${dollars(budget)} is left this month. Answer with another amount to allow that instead.`
    const options = [`Spend up to ${dollars(offer)}`, DONT_SPEND].map((option) => ({
      label: option,
      description: null,
    }))
    const decision = { category: 'spend' as const, title, detail, options, multiple: false }
    return amountIn(await this.#wait(turn, decision, [{ category: 'spend' }], id))
  }

  /**
   * Lets a command pass, or asks when it cannot be undone or leaves this computer. What the user has turned off in
   * "When to ask" passes, but only when nothing else in the same line needs a question. `workspace`: the folders of the
   * task, its own first. `run`: what the run of an automation may do that this turn is, as the owner decided on
   * 2026-12-09 (2A): a run that only reports is refused without a question, and one that changes code pushes its own
   * branch and keeps its pull request without one. `guarded`: the turn runs in the data guard, as its agent was started.
   */
  async permit(
    turn: Turn,
    command: string,
    workspace: string | readonly string[],
    folder?: string,
    about: string | null = null,
    run: 'report' | 'code' | null = null,
    shell: Dialect = 'sh',
    guarded = false,
  ): Promise<Permission> {
    const { concerns: found, taken, reached } = await this.#concernsOf(turn, command, workspace, folder, shell)
    const unread = this.#unreadOf(turn, guarded)
    const concerns = unread === 'asked' ? found.map(asBefore) : found
    const at = placeIn(workspace, folder)
    const merged = run === 'report' ? null : await this.#mergeOf(turn, command, concerns, at, shell)
    if (merged && 'told' in merged) return { allowed: false, message: merged.told }
    const theirs = merged?.aside ?? null
    const line = this.#judge(turn, command, concerns, run, { unreadRuns: unread === 'runs', theirs })
    const { worst, open, detail } = line
    const letRun = async (goes?: Goes) => {
      // Done now, however it was allowed, it waits for the user no more.
      this.#store.settleRun(turn.chatId, detail, at)
      await this.#local?.before(turn.chatId, reached, taken)
      return allowedWith(await this.#keepDatabases(turn, detail, taken, goes, () => line.ran()))
    }
    if (run === 'report' && worst) {
      return { allowed: false, message: onlyReports(worst.title.replace(/\?$/, '').toLowerCase()) }
    }
    const [first, ...rest] = open
    if (!first) {
      if (line.own) {
        const said = this.#hidden(turn, detail, IN_SHELL)
        const text = `The automation changes code on its own branch, so nobody was asked: ${said}`
        this.#store.append(turn, { type: 'notice', text })
      }
      return letRun()
    }
    // A refusal holds up the whole line, also the harmless parts that the agent still needs.
    const others =
      partsOf(detail, dialectOf(command, shell)) > 1
        ? ' Nothing of this command has run. Run its other parts without it.'
        : ''
    const asked = distinct(
      [first, ...rest].map(({ category, title, unread, rule = detail }) => ({
        ...{ category, title, rule },
        ...(unread ? { unread } : {}),
      })),
    )
    const id = randomUUID()
    const taking = this.#taking(turn, id, detail)
    const backups = this.#backups
    // What the command takes away is kept first, when it is the one thing of its line that is asked and the engine can
    // tell from the command itself exactly what goes (`Concern.goes`): never from what the agent says about it.
    const goes = backups && rest.length === 0 ? first.goes : undefined
    let backup: Decision['backup'] = null
    let unasked = false
    const ofGit = goes && goes.kind !== 'files' && goes.kind !== 'database'
    if (backups && ofGit && PASSES_HERE && !this.#store.getSettings().askBefore.backedUp) {
      // Git history that the engine kept and proved before the command runs goes on without a question, with Undo, as
      // the owner decided on 2026-12-19, until the user turns that off in "When to ask". Files stay a question, and so
      // does a database that is asked about.
      const made = await backups.keep(goes, taking, true)
      if ('backup' in made) {
        if (this.#store.findTurn(turn.id)?.status !== 'running') {
          await backups.drop(made.backup.id)
          throw new TurnEnded()
        }
        this.#kept(turn, made.backup, false)
        return letRun(goes)
      }
      // What is the user's to answer whatever is kept, like a worktree that no task made: kept when they allow it.
      backup = 'asked' in made ? { kept: true, text: made.asked } : { kept: false, text: `${sentence(made.why)}.` }
    } else if (backups && goes) {
      const { kept, text, ...look } = await backups.look(goes, taking)
      backup = { kept, text }
      unasked = look.unasked
    } else if (ALWAYS_ASKED.has(first.category)) {
      const why = first.never ? `${sentence(first.never)}.` : first.notAlone || first.goes ? NOT_ALONE : NOT_EXACT
      backup = { kept: false, text: why }
    }
    const decision = {
      ...{ category: first.category, title: first.title, detail },
      about: aboutOf(about),
      also: line.also,
      consequence: first.consequence ?? null,
    }
    if (goes) this.#taken.set(id, { goes, taking })
    const ways = open.map((concern) => wayOf(concern, open.length))
    // What Vecdo Bot may do about it. Only files, and a database that is a file of the project, which the engine would
    // keep, and prove, are kept without the user: git history that it keeps is not even asked, but where the user wants
    // that, or where what it is stays theirs. A database elsewhere, or where Vecdo cannot tell, has no `goes`.
    const kept = !ofGit && unasked && PASSES_HERE
    // Never of a line whose merge the engine left to the user: that is what they are asked about.
    const asks = { command, line: detail, workspace, folder, dialect: shell }
    const look = guarded && theirs === null ? this.#lookAt(turn, found, asks) : null
    if (look) this.#scripts.set(id, look)
    const parts: Part[] = open.map(({ category, title, own, apart }, n) => ({
      ...{ category, own, apart, kept, script: look?.shown, way: ways[n] },
      ...(theirs !== null && MERGES.has(title) && { why: theirs }),
    }))
    // A database of this computer that the line takes besides is not asked, but who answers for the user has to know
    // of it: it would go on without a proof.
    if (this.#others(taken, goes).length > 0) parts.push({ category: 'data', kept: true })
    try {
      const permission = await this.#ask(turn, { ...decision, backup }, asked, {
        ...{ afterRefusal: others, parts, folder: at, id },
      })
      // Whoever answered for the user may have had it kept already (`keepFor`).
      const proven = await this.#provenOf(id)
      if (!permission.allowed) {
        if (proven) await backups?.drop(proven.id)
        return permission
      }
      if (proven) this.#kept(turn, proven, true)
      else if (backups && goes && backup?.kept) {
        const made = await backups.keep(goes, taking)
        if ('backup' in made) this.#kept(turn, made.backup, true)
        else {
          // The question said that it is kept first, and it could not be: asked again, with why, before anything runs.
          const without = { ...decision, backup: { kept: false, text: `${sentence(made.why)}.` } }
          const unkept = open.map(({ category, own }) => ({ category, own }))
          const again = await this.#ask(turn, without, asked, { afterRefusal: others, parts: unkept, folder: at })
          if (!again.allowed) return again
        }
      }
      return letRun(goes)
    } catch (error) {
      // The turn ended while the question waited: what was kept for a command that never runs goes again.
      const proven = await this.#provenOf(id)
      if (proven) await backups?.drop(proven.id).catch(() => {})
      throw error
    } finally {
      this.#taken.delete(id)
      this.#scripts.delete(id)
      this.#keeping.delete(id)
    }
  }

  /** What the line of a waiting question runs, where Vecdo cannot read that first. `null` for every other question. */
  scriptOf(id: string): Look | null {
    return this.#scripts.get(id) ?? null
  }

  /**
   * All that a line runs of which Vecdo only cannot read that first, for Vecdo Bot (bot-scripts.ts), and nothing else in
   * it is asked. `null` where the bot has no say: in a task that it does not lead, in a chat of This computer, in a
   * project with Full access, and where the user wants to be asked every time.
   */
  #lookAt(
    { chatId }: Turn,
    found: readonly Concern[],
    asked: { command: string; line: string; workspace: string | readonly string[]; folder?: string; dialect: Dialect },
  ): Look | null {
    const { command, line, workspace, folder, dialect } = asked
    const projectId = this.#store.projectOf(chatId)
    // Both when it is asked and in the moment of the answer: the user may have said otherwise while it was checked. With
    // Full access also on Linux, where such a task stays in the data guard (`accessOf`), so that one rule holds on each
    // computer.
    const isBots = () => {
      const { access, computer } = this.#store.getProject(projectId)
      const isTheirs = access === 'full' || computer || this.#store.getSettings().askBefore.unread
      return this.#store.ledByBot(chatId) && !isTheirs
    }
    if (!isBots() || dialect !== 'sh') return null
    if (!found.every((concern) => concern.unread || (!concern.told && !this.#asks(concern)))) return null
    const secrets = this.#secretsOf(chatId)
    const now = () => {
      if (!isBots()) return theirsNow('What Vecdo Bot may answer here changed since this was asked.')
      return scriptOf(line, {
        folders: typeof workspace === 'string' ? [workspace] : workspace,
        read: () => {
          const { judged, taken } = this.#read(chatId, command, workspace, folder, dialect).found
          return { concerns: judged, takes: taken.length > 0 }
        },
        asks: (concern) => this.#asks(concern),
        keeps: (text) =>
          this.#store.hides(chatId, text) !== text || (secrets !== null && text.includes(basename(secrets))),
      })
    }
    return { shown: now(), now }
  }

  /**
   * What becomes of a line that merges a pull request while the user is not asked (own-merges.ts): the engine merges the
   * task's own itself once all of it is green, and no line does. `null` where the line merges nothing, or they are asked.
   */
  async #mergeOf(
    turn: Turn,
    command: string,
    concerns: readonly Concern[],
    folder: string | null,
    shell: Dialect,
  ): Promise<Merged | null> {
    if (!this.#merges || !concerns.some(({ title }) => MERGES.has(title))) return null
    const line = withoutShell(command)
    // What they let the task do from their list is their own answer, once (let-do.ts), and of nothing else.
    if (this.#letDo?.hasLet(turn.chatId, line, folder)) return { aside: 'It is no merge that Vecdo does itself.' }
    return this.#merges.instead(turn, line, { folder, dialect: dialectOf(command, shell) })
  }

  /**
   * What a command line does, the most severe first, so that what was allowed before never lets another part pass: what
   * the user allowed already goes without a question (`ran` writes in the chat what went so, once the line may run), and
   * the rest is `open`, for one question about the first, which names the others in `also`. Never two for one line.
   */
  #judge(
    turn: Turn,
    command: string,
    concerns: readonly Concern[],
    run: 'report' | 'code' | null,
    {
      unreadRuns = false,
      theirs = null,
    }: {
      /** What Vecdo cannot read first runs without a question, see `#unreadOf`. */
      unreadRuns?: boolean
      /** Why the merge in it is the user's, whatever they allowed before, see `#mergeOf`. */
      theirs?: string | null
    } = {},
  ): {
    worst: Concern | undefined
    open: Concern[]
    also: Decision['also']
    own: boolean
    detail: string
    ran: () => string[]
  } {
    const detail = withoutShell(command)
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    const given: { concern: Concern; given: Given }[] = []
    const open: Concern[] = []
    let passed = false
    for (const concern of concerns) {
      if (theirs !== null && MERGES.has(concern.title)) {
        open.push(concern)
        continue
      }
      if (concern.told || !this.#asks(concern) || (run === 'code' && concern.own)) continue
      if (unreadRuns && concern.unread) {
        passed = true
        continue
      }
      const { category, title, own, unread, rule = detail } = concern
      const found = this.#given(turn, { category, title, detail, own, unread }, rule, before)
      if (found) given.push({ concern, given: found })
      else open.push(concern)
    }
    const [first, ...rest] = open
    // The same question, not everything of its kind: allowing a push does not allow merging a pull request.
    const also = distinct(
      rest
        .filter(({ category, title }) => category !== first?.category || title !== first?.title)
        .map(({ category, title }) => ({ category, title })),
    )
    // Data on this computer that the project makes again, like a database on localhost, goes without a question, as the
    // owner decided on 2026-12-10, and the chat says what went and how to make it again, once the command has run well.
    const told = concerns.flatMap(({ told }) => (told ? [told] : []))
    const ran = () => {
      // Beside a question about other parts, a part is named by itself, not by the whole line.
      const texts = new Set(
        given.map(({ concern, given }) => {
          const what = open.length > 0 ? (concern.rule ?? concern.title.replace(/\?$/, '')) : detail
          return noticeOf(given, this.#hidden(turn, what, IN_SHELL))
        }),
      )
      for (const text of texts) if (text) this.#store.append(turn, { type: 'notice', text })
      // For the list at the end of the turn. Not a line that the user was asked about: they saw all of it.
      const forTask = given.some(({ concern }) => concern.unread)
      if (open.length === 0 && (passed || forTask)) {
        const shown = detail.length > LONGEST_LISTED ? `${detail.slice(0, LONGEST_LISTED)}…` : detail
        const ran = this.#hidden(turn, shown, IN_SHELL)
        this.#store.append(turn, { type: 'unread.ran', command: ran, guarded: unreadRuns })
      }
      return [...new Set(told)].filter((text) => !texts.has(text))
    }
    const own = run === 'code' && concerns.some((concern) => concern.own && this.#asks(concern))
    return { worst: concerns[0], open, also, own, detail, ran }
  }

  /**
   * What a command line does, the most severe first: as the policy reads it, and with what Vecdo looks at itself, like
   * what deleting a worktree would lose (`worktreeRemoval`).
   */
  async #concernsOf(
    turn: Turn,
    command: string,
    workspace: string | readonly string[],
    folder: string | undefined,
    shell: Dialect,
    unguarded = false,
  ): Promise<{ concerns: Concern[]; taken: Taken[]; reached: Reached[] }> {
    const { found: read, reached: inVecdo } = this.#read(turn.chatId, command, workspace, folder, shell, unguarded)
    const { computer } = this.#store.getProject(this.#store.projectOf(turn.chatId))
    const { judged: concerns, ...databases } = read
    if (inVecdo) this.#gate?.touched(turn.chatId)
    if (!concerns.some((concern) => concern.worktree)) return { concerns: bySeverity(concerns), ...databases }
    // The folders of tasks and projects are always asked about, also when they would lose nothing, and so is every
    // worktree in a chat of This computer, where whatever deletes is asked every time.
    const own = typeof workspace === 'string' ? [workspace] : workspace
    const kept = [
      ...own,
      ...this.#store.workspacePaths(),
      ...this.#store.listWorkspaces().flatMap(({ repositories }) => repositories.map(({ path }) => path)),
      ...this.#store.listProjects().flatMap(({ path, repositories }) => [path, ...repositories]),
    ]
    const found = await Promise.all(
      concerns.map((concern) => worktreeRemoval(concern, { kept, own, computer: computer === true })),
    )
    return { concerns: bySeverity(found.filter((concern) => concern !== null)), ...databases }
  }

  /** What the policy reads in a command line of a chat, with the databases that it takes and whether it wants files of Vecdo. */
  #read(
    chatId: string,
    command: string,
    workspace: string | readonly string[],
    folder: string | undefined,
    shell: Dialect,
    unguarded = false,
  ) {
    // In a chat of This computer, deleting outside the agent's own folder is asked too, and so it is with Full access or
    // outside the data guard, where nothing guards the folders outside the task, as the re-review of cc88d93 asked.
    const { computer, access } = this.#store.getProject(this.#store.projectOf(chatId))
    const outside = computer ? true : access === 'full' || unguarded ? 'full' : false
    // The files that set up a shell count without reading them only as they were before the chat began (R5-1).
    const began = this.#store.getChat(chatId).createdAt
    // And the secrets of its own task are the agent's to use in a command, never those of another task.
    return reachesVecdo(() =>
      withOwnSecrets(this.#secretsOf(chatId), () =>
        sinceChat(began, () => takingDatabases(() => concernsOf(command, workspace, folder, 0, outside, shell))),
      ),
    )
  }

  /**
   * Asks before an agent uses a tool of an MCP server that may change or delete something, or that says it only reads
   * when the server is not trusted. Then `trust` offers to believe the server from now on. `alsoFull`: asked also in a
   * project with Full access, which answers everything else of this kind. `reach`: what the engine knows of what it
   * changes, by which Vecdo Bot may allow it for the user; without it, only the user does. `exact` and `cut`: what its
   * words do not say, see `Teaches`.
   */
  allowTool(
    turn: Turn,
    title: string,
    detail: string,
    trust: { server: string; trust: () => void } | null = null,
    { alsoFull = false, ...more }: Pick<Asking, 'exact' | 'cut'> & Reaching = {},
  ): Promise<Permission> {
    const extra = trust && {
      label: trustLabel(trust.server),
      description:
        'Believe what it says about its tools: those it marks as only reading run without asking from now on.',
      chosen: trust.trust,
    }
    return this.#allow(turn, { category: 'tool', title, detail, about: null }, { extra, alsoFull, ...more })
  }

  /**
   * Asks before an agent uses a site in the browser of its task, which has the sign-ins of the user: once, for the task,
   * or for good in the project. `detail` says what it wants to do there first, and `reach` whether that only looks.
   * `byBot`: Vecdo Bot allowed it, which counts for looking alone.
   */
  async allowSite(turn: Turn, site: string, detail: string, reach: Judged): Promise<Permission & { byBot?: boolean }> {
    const title = `Use ${site} in the browser`
    const covers = `everything agents do on ${site} in the browser`
    const id = randomUUID()
    const consequence = 'Its agent may then use this site until its answer ends, with your sign-ins there.'
    const decision = { category: 'tool' as const, title, detail, about: null, consequence }
    const allowed = await this.#allow(turn, decision, { covering: covers, reach, id })
    return { ...allowed, byBot: this.#store.findDecision(id)?.byBot === true }
  }

  /**
   * Asks before a command that the data guard blocked runs outside it: once, or with Full access for the whole project
   * from now on, where it does not have that yet, like a project in which Vecdo Bot leads the task. The user answers it,
   * like every permission, never the Decider or the time, or Vecdo Bot in their place (`byBot`), after the independent
   * check: then it runs in the minimum guard. `tries`: how it ended in the guard, which the question tells, or what its
   * agent does first instead, so that nobody is asked (tried.ts). `asks`: more is asked of its line than the guard.
   */
  async outsideGuard(
    turn: Turn,
    command: string,
    why: string,
    workspace: readonly string[],
    tries: (asks: boolean) => string | TriedInGuard | null = () => null,
  ): Promise<{ ran: 'once' | 'full'; told: string[]; byBot: boolean } | { refused: string }> {
    const project = this.#store.getProject(this.#store.projectOf(turn.chatId))
    // What else the line does that is asked comes into the same question: one for the line, and nothing hides behind it.
    const { concerns, taken, reached } = await this.#concernsOf(turn, command, workspace, undefined, 'sh', true)
    // The engine merges outside every guard itself, so nothing has to run there for it.
    const merged = await this.#mergeOf(turn, command, concerns, null, 'sh')
    if (merged && 'told' in merged) return { refused: merged.told }
    const theirs = merged?.aside ?? null
    const line = this.#judge(turn, command, concerns.map(asBefore), null, { theirs })
    const tried = tries(line.open.length > 0)
    if (typeof tried === 'string') return { refused: tried }
    const also = distinct(line.open.map(({ category, title }) => ({ category, title })))
    const full = {
      label: FULL_ACCESS,
      description: `Every agent of ${project.name} works without the data guard and without the usual questions, as in your own terminal. Deleting data, rewriting the history of git, spending money and showing passwords, keys or tokens are still asked. You can change it in the settings of the project.`,
    }
    const options: DecisionOption[] = [
      { label: PERMISSION.once, description: 'Only this command runs outside the guard, as you.' },
      ...(project.access === 'full' ? [] : [full]),
      { label: PERMISSION.no, description: null },
    ]
    const decision = {
      category: 'guard' as const,
      title: 'Run outside the data guard',
      detail: this.#hidden(turn, command, IN_SHELL),
      about: this.#hidden(turn, why, IN_WORDS),
      also: this.#hidden(turn, also, IN_SHELL),
      // What Full access grants, which the app signs with that answer.
      lasting: { [FULL_ACCESS]: [accessSubject(project.id)] },
    }
    const { unguarded } = accessOf(this.#store, project.id, turn.chatId)
    const id = randomUUID()
    const parts: Part[] = [
      { category: 'guard', unguarded },
      ...line.open.map((concern) => ({
        ...{ category: concern.category, own: concern.own, way: wayOf(concern, line.open.length) },
        ...(theirs !== null && MERGES.has(concern.title) && { why: theirs }),
      })),
    ]
    // A database of this computer whose data goes is not asked, and the user sees it in the line. Vecdo Bot lets the line
    // run only when the engine has kept the one that goes, and proved the copy (`keepFor`), as the owner decided on
    // 2026-12-19 (R4): of more than one, or of one that cannot be kept, only the user decides.
    const databases = this.#others(taken)
    const [one, another] = databases
    const goes: Goes | undefined = one?.at && !another ? { kind: 'database', at: one.at } : undefined
    const taking = this.#taking(turn, id, line.detail)
    const backups = this.#backups
    if (databases.length > 0) {
      const look = goes && PASSES_HERE ? await backups?.look(goes, taking) : undefined
      parts.push({ category: 'data', kept: look?.unasked === true })
    }
    const { category, title, detail } = decision
    const inside = line.open.map((one) => ({ category: one.category, title: one.title, rule: one.rule ?? detail }))
    const asked = [{ category, title, rule: detail }, ...this.#hidden(turn, inside, IN_SHELL)]
    const lesson = { asked, folder: null, tried }
    if (goes) this.#taken.set(id, { goes, taking })
    try {
      const answer = await this.#wait(turn, { ...decision, options, multiple: false }, parts, id, lesson)
      const byBot = this.#store.getDecision(id).byBot === true
      const proven = await this.#provenOf(id)
      const ran = answer === PERMISSION.once ? 'once' : answer === FULL_ACCESS && !byBot ? 'full' : null
      // The gate lets the bot say yes only after the proof. Without one its yes counts for nothing, whatever came before.
      const unproven = ran !== null && byBot && databases.length > 0 && !proven
      if (ran && !unproven) {
        if (proven) this.#kept(turn, proven, true)
        await this.#local?.before(turn.chatId, reached, taken)
        // What goes without a question in the line, like data of a database here, is told once it has run well, by the
        // caller, which runs it, as the re-review of the freedom fixes found.
        const told = await this.#keepDatabases(turn, line.detail, taken, proven ? goes : undefined, () => line.ran())
        return { ran, told, byBot }
      }
      if (proven) await backups?.drop(proven.id)
      const after = 'Do not reach the same in another way, like by skipping or weakening tests.'
      return {
        refused: unproven
          ? `Vecdo could not keep the database first that this would change, so nothing has run. ${after}`
          : this.#refusal(id, answer, 'let this run outside the data guard', after),
      }
    } catch (error) {
      // The turn ended while the question waited: what was kept for a command that never runs goes again.
      const proven = await this.#provenOf(id)
      if (proven) await backups?.drop(proven.id).catch(() => {})
      throw error
    } finally {
      this.#taken.delete(id)
      this.#keeping.delete(id)
    }
  }

  /**
   * Asks before Vecdo moves files and folders to the Trash for an agent, each with its size as Vecdo measured it, as the
   * owner decided on 2026-12-10. Asked every time, like deleting data, and only the user answers it.
   */
  async moveToTrash(
    turn: Turn,
    items: TrashItem[],
    why: string,
    home?: string,
  ): Promise<{ chosen: string[] } | { refused: string }> {
    const total = totalOf(items)
    const count = items.length === 1 ? 'one item' : `${items.length} items`
    const options: DecisionOption[] = [
      {
        label: PERMISSION.once,
        description: 'They go to the Trash, from where they can be put back until it is emptied.',
      },
      { label: PERMISSION.no, description: null },
    ]
    const title = `Move ${count} to the Trash?${total === null ? '' : ` ${bytesInWords(total)}`}`
    const largestFirst = [...items].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1))
    const detail = trashLines(largestFirst, home)
    const decision = { category: 'data' as const, title, detail, about: aboutOf(why), trash: largestFirst }
    const id = randomUUID()
    const answer = await this.#wait(turn, { ...decision, options, multiple: false }, [{ category: 'data' }], id)
    const chosen = trashChosen(answer, items)
    if (chosen) return { chosen }
    const after = 'Do not delete them in another way.'
    return { refused: this.#refusal(id, answer, 'let these go to the Trash', after) }
  }

  /**
   * Who did not allow something, and what they said, for the agent. `what`: like "allow this". `after`: what it does not
   * do then, and `others` what of its line it still can. What Vecdo Bot refuses in the user's place says so, so that no
   * agent takes it for a word of the user.
   */
  #refusal(id: string, answer: string, what: string, after: string, others = ''): string {
    const instead = this.#insteadOf(id, others)
    if (instead) return instead
    const { byBot, bot } = this.#store.getDecision(id)
    if (byBot) {
      const why = bot?.why ? ` It said: ${bot.why}` : ''
      return `Vecdo Bot, which leads this task for the user, did not ${what}.${why} ${after}${others}`
    }
    return `The user did not ${what}.${answer === PERMISSION.no ? '' : ` They said: ${answer}`} ${after}${others}`
  }

  /**
   * What an agent does instead while the user is not asked: the same in another way, or all the rest, because this is set
   * aside for them. `null` where somebody decided it.
   */
  #insteadOf(id: string, others = ''): string | null {
    const { bot, aside, authority } = this.#store.getDecision(id)
    // Its other parts are said there already, each in a line of its own.
    if (bot?.way) return WAY_WORDS[bot.way]
    // Decided by the user, who was asked when its task came to it once more.
    if (!aside || (aside.state !== 'open' && aside.state !== 'same')) return null
    if (!this.#store.isOnList(id)) return `${DROPPED_WORDS}${others}`
    // It could have been the bot's, and nobody has decided it: once more, never again and again.
    const again = aside.state === 'open' && isUndecided({ bot, authority })
    return `${asideWords(again)}${others}`
  }

  /**
   * What happens to a command of a turn of which Vecdo only cannot read a script or a program first (`Concern.unread`),
   * as the owner decided on 2026-12-23. `runs`: in the data guard, which holds it, without a question, and the chat lists
   * it at the end of the turn. `forTask`: asked, and the answer may count for the whole task: with Full access, where
   * nothing holds it, and where the user wants to be asked. `asked`: every time, as before: in a chat of This computer,
   * where agents may ask to change what is the user's, and in a task that Vecdo Bot leads, which answers first.
   */
  #unreadOf(turn: Turn, guarded: boolean): 'runs' | 'forTask' | 'asked' {
    const projectId = this.#store.projectOf(turn.chatId)
    const { unguarded, led } = accessOf(this.#store, projectId, turn.chatId)
    if (led || this.#store.getProject(projectId).computer) return 'asked'
    return guarded && !unguarded && !this.#store.getSettings().askBefore.unread ? 'runs' : 'forTask'
  }

  /** Whether the user wants to be asked about this. Deleting and spending money are always asked. */
  #asks(concern: Concern): boolean {
    return wantsAsked(concern, this.#store.getSettings().askBefore)
  }

  /**
   * Asks before a tool is used, unless the user has allowed the same before: for the whole task, or for good in this
   * project. The tool counts, not its arguments, which differ every time.
   */
  async #allow(
    turn: Turn,
    decision: Pick<Decision, 'title' | 'detail' | 'about'> & { category: 'tool'; consequence?: string },
    { alsoFull = false, reach, ...asking }: Pick<Asking, 'extra' | 'covering' | 'id' | 'exact' | 'cut'> & Reaching,
  ): Promise<Permission> {
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    // While they are not asked, only the engine merges (own-merges.ts), whatever they let this tool do before.
    const isTheirs = this.#store.withoutAsking(turn.chatId) && mergesByTool(decision.title)
    const given = isTheirs ? null : this.#given(turn, decision, null, before, alsoFull)
    if (given) {
      // A tool says what it is by its name; its arguments, like {} or a long JSON, say nothing to the user.
      const text = noticeOf(given, this.#hidden(turn, decision.title, IN_SHELL))
      if (text) this.#store.append(turn, { type: 'notice', text })
      return { allowed: true }
    }
    const { category, title } = decision
    const parts = [{ category, tool: reach }]
    return this.#ask(turn, { ...decision, also: [] }, [{ category, title, rule: null }], { ...asking, parts })
  }

  /**
   * Whether the user has allowed this already, so that it goes without a question: the same for this task, or, unless it
   * can lose data, Full access, a bypass of all permissions of the task, or "Always" in this project. `null` when it is
   * asked. What can lose data is asked every time, whatever else its line does or the project allows.
   */
  #given(
    turn: Turn,
    about: Pick<Decision, 'category' | 'title' | 'detail'> & Pick<Concern, 'own' | 'unread'>,
    rule: string | null,
    before: readonly Decision[],
    alsoFull = false,
  ): Given | null {
    const { category, own, unread } = about
    // What can lose data is asked every time, as the card of the app says: not even "for this task" lets it pass. But
    // what Vecdo only cannot read first goes with an answer for this task that was offered, and with nothing else.
    if (ALWAYS_ASKED.has(category) && !unread) return null
    let { title, detail } = about
    // As the store has the questions before and the rules of the project: without the values that the task keeps as
    // secrets, so that a command with one is the same command again, and no rule has a value.
    const hide = (text: string) => this.#store.hides(turn.chatId, text)
    title = hide(title)
    detail = detail === null ? null : hide(detail)
    rule = rule === null ? null : hide(rule)
    // An answer for the whole task counts only as a device of the user gave it (`devices.ts`).
    const proven = (earlier: Decision) =>
      earlier.answer !== null && this.#store.isGranted(answerSubject(earlier.id, earlier.answer))
    const permissions = before.filter(isPermission)
    const projectId = this.#store.projectOf(turn.chatId)
    const exact = allowedSubject(projectId, { category, title, detail: rule })
    const forTask = (earlier: Decision) =>
      earlier.answer === PERMISSION.forTask && allowsSame(earlier, { category, title, own }, exact) && proven(earlier)
    const offered = (earlier: Decision) => earlier.options.some(({ label }) => label === PERMISSION.forTask)
    if (permissions.some((earlier) => (!unread || offered(earlier)) && forTask(earlier))) return { by: 'task' }
    if (unread) return null
    // Showing a password, a key or a token is never let through by Full access or a bypass of all permissions, as the
    // review of #167 asked: only by an answer about it, for this task or always in this project.
    const secret = category === 'secret'
    // A project with Full access works as in the user's own terminal: only what can lose data is still asked, and money
    // has its own question, as the owner decided on 2026-12-09.
    if (!secret && !alsoFull && this.#store.getProject(projectId).access === 'full') return { by: 'full' }
    // The user bypassed all permissions in this task: only what can lose data is still asked, and money has its own
    // question. Also the answer of older versions, which said "Allow everything in this task". Only where it was offered:
    // the same words to another question, or in the user's own words where it was not offered, bypass nothing.
    const bypassed = (earlier: Decision) =>
      earlier.answer !== null &&
      BYPASS_ANSWERS.has(earlier.answer) &&
      earlier.options.some(({ label }) => BYPASS_ANSWERS.has(label)) &&
      proven(earlier)
    if (!secret && permissions.some(bypassed)) return { by: 'bypass' }
    // Before, "Always" allowed only exactly the same command. Those rules still count.
    const allowed =
      this.#store.findAllowed(projectId, { category, title, detail: rule }) ??
      (rule !== null && rule !== detail ? this.#store.findAllowed(projectId, { category, title, detail }) : undefined)
    if (!allowed) return null
    return { by: 'always', what: category === 'tool' ? title : (allowed.detail ?? title) }
  }

  /**
   * Asks about what the user has not allowed yet: the first of `asked`, the most severe, which the question is about,
   * with the others of the same line, which its answer allows too. "Always" is offered only when none of them can lose
   * data, and then allows each with its own rule.
   */
  async #ask(
    turn: Turn,
    decision: Pick<Decision, 'category' | 'title' | 'detail' | 'about' | 'also'> &
      Partial<Pick<Decision, 'backup' | 'consequence'>>,
    asked: readonly { category: Decision['category']; title: string; rule: string | null; unread?: true }[],
    { parts, afterRefusal = '', extra = null, covering = null, folder = null, id = randomUUID(), exact, cut }: Asking,
  ): Promise<Permission> {
    const projectId = this.#store.projectOf(turn.chatId)
    // As the store has them, without a password or a key, before anything is made of them: so a rule of the project
    // never has one, and what the app signs for "Always" is exactly the rule that is kept.
    const place = decision.category === 'tool' ? IN_JSON : IN_SHELL
    decision = this.#hidden(turn, decision, place)
    asked = this.#store.quoted(turn.chatId, this.#hidden(turn, asked, place))
    // What can lose data is asked every time: only once, never for the task or for good.
    const canAlways = asked.every((each) => !ALWAYS_ASKED.has(each.category))
    // But what Vecdo only cannot read first may go for the whole task, once the user allowed that. Only of itself: with a
    // push in the same line, the answer would also be one about pushing.
    const onlyUnread = asked.every((each) => each.unread)
    const canForTask = canAlways || onlyUnread
    // It is what the card starts with, unless the user wants to be asked each time.
    const oncePerTask = onlyUnread && !this.#store.getSettings().askBefore.unread
    // What "Always" grants, each rule of the line, which the app signs with that answer.
    const rules = asked.map((each) => allowedSubject(projectId, { ...each, detail: each.rule }))
    // Allowed again and again: the user probably wants it for good. Each part of the line, so that "Always" is never
    // suggested for a part that was not allowed before.
    const allowedBefore = this.#store
      .listDecisions({ status: 'answered' })
      .filter(isPermission)
      // Not what was answered from a terminal, which is never the user's for what Vecdo learns, nor what went on by itself
      // because they let the task do it from their list.
      .filter((d) => !d.fromTerminal && !d.aside && (d.answer === PERMISSION.once || d.answer === PERMISSION.forTask))
      .filter((d) => this.#store.projectOf(d.chatId) === projectId)
    const times = Math.min(
      ...asked.map(({ category, title }, n) => {
        const own = parts.every((part) => part.category !== category || part.own)
        return allowedBefore.filter((earlier) => allowsSame(earlier, { category, title, own }, rules[n])).length
      }),
    )
    // Nor what the user took back from Vecdo Bot, or said that they want to be asked about: that is their last word.
    const suggested = canAlways && times >= SUGGEST_AFTER && !isKeptByUser(this.#store.listLearned(), projectId, asked)
    const covers = covering ?? inWords([...new Set(asked.map(({ rule }) => rule ?? 'this tool'))])
    const options: DecisionOption[] = Object.values(PERMISSION)
      .filter((label) => label !== PERMISSION.everything)
      .filter((label) => (label === PERMISSION.forTask ? canForTask : canAlways || label !== PERMISSION.always))
      .map((label) =>
        label === PERMISSION.always
          ? {
              label,
              description: `${suggested ? `You allowed this ${times} times. ` : ''}Also later in this project: ${covers}`,
              ...(suggested ? { recommended: true } : {}),
            }
          : label === PERMISSION.forTask && !canAlways
            ? { label, description: UNREAD_FOR_TASK, ...(oncePerTask ? { recommended: true } : {}) }
            : { label, description: null },
      )
    // Before "Don't allow", the last one.
    if (extra) options.splice(options.length - 1, 0, { label: extra.label, description: extra.description })
    if (canAlways) {
      const everything = {
        label: PERMISSION.everything,
        description:
          'This and every later tool and command of this task, without asking. What can lose data, or rewrite history of git that Vecdo could not keep first, is still asked, and so are spending money and showing passwords, keys or tokens.',
      }
      options.splice(options.length - 1, 0, everything)
    }
    const lasting: Decision['lasting'] = canAlways ? { [PERMISSION.always]: rules } : {}
    const lesson = { asked, folder, exact, cut }
    const answer = await this.#wait(turn, { ...decision, options, multiple: false, lasting }, parts, id, lesson)
    // Vecdo Bot says once or no (authority.ts). Whatever else came in its name would allow nothing.
    if (this.#store.getDecision(id).byBot && answer !== PERMISSION.once) {
      return { allowed: false, message: this.#refusal(id, answer, 'allow this', NOT_ANOTHER_WAY, afterRefusal) }
    }
    if (extra && answer === extra.label) {
      extra.chosen()
      return { allowed: true }
    }
    if (answer === PERMISSION.always && canAlways) {
      for (const { category, title, rule } of asked) {
        this.#store.addAllowed({ id: randomUUID(), projectId, category, title, detail: rule, decisionId: id })
      }
      return { allowed: true }
    }
    if (answer === PERMISSION.once || (answer === PERMISSION.forTask && canForTask)) return { allowed: true }
    if (answer === PERMISSION.everything && canAlways) return { allowed: true }
    return { allowed: false, message: this.#refusal(id, answer, 'allow this', NOT_ANOTHER_WAY, afterRefusal) }
  }

  /**
   * `vecdo`: with what the agent recommended, because nobody answered in time. `decider`: by the Decider.
   * `fromTerminal`: with `vecdo` in a terminal while an app of the user is known, as the owner decided on 2026-12-19: it
   * counts once, whatever was picked, so for the whole task, always, Full access or trust become this once, and it is
   * marked, so that nobody learns from it as from the user. `bot`: by Vecdo Bot, only through its gate (authority.ts),
   * with why, and with the line of its log. `aside`: not allowed because it is set aside for the user.
   */
  answer(
    id: string,
    said: string,
    by: AnsweredBy = 'user',
    fromTerminal = false,
    bot: { said: BotAnswer; log: BotAction; aside?: boolean } | null = null,
  ): Decision {
    const asked = this.#store.getDecision(id)
    const answer = fromTerminal ? onceFrom(asked, said) : said
    if (by === 'bot' && asked.category !== 'question' && answer !== noOf(asked)) {
      if (answer !== PERMISSION.once || bot?.aside)
        throw new RequestError('invalid', 'Vecdo Bot allows once, or does not allow')
    }
    if (!this.#store.answerDecision(id, answer, by, fromTerminal, bot)) {
      const { status } = this.#store.getDecision(id)
      throw new RequestError(
        'invalid',
        status === 'answered' ? 'This was already answered' : 'This task no longer waits',
      )
    }
    const waiting = this.#waiting.get(id)
    clearTimeout(waiting?.timer)
    waiting?.resolve(answer)
    this.#waiting.delete(id)
    const decision = this.#store.getDecision(id)
    // Asked again and decided now, it is no longer on the list of the user. A no of Vecdo Bot is none of theirs: it stays
    // there, with why the bot said it.
    if (decision.aside?.state === 'allowed') {
      // They were asked because they let its task do it, which may have wanted the same once more while it waited.
      const state = allows(decision, answer) ? 'used' : 'dropped'
      this.#store.changeAside(id, { state, at: Date.now() })
      this.#store.settleAside(decision, state)
    } else if (decision.category !== 'question' && !decision.aside) {
      if (allows(decision, answer)) this.#store.settleAside(decision, 'used')
      else if (by === 'user') this.#store.settleAside(decision, 'dropped')
      else if (bot && !bot.said.way) this.#store.asideAgain(decision, refusedByBot(bot.said.why), bot.log.at)
    }
    this.#decider?.answered(decision)
    this.#gate?.answered(decision)
    return decision
  }

  #wait(
    turn: Turn,
    decision: Pick<Decision, 'category'> &
      Question &
      Partial<Pick<Decision, 'about' | 'trash' | 'also' | 'backup' | 'consequence' | 'lasting'>>,
    /** All that it is about, by which the gate of Vecdo Bot tells what the bot may do about it. */
    parts: readonly Part[],
    id: string = randomUUID(),
    /** What it asks to allow, by which an answer of the user teaches something. `null`: nothing. */
    lesson:
      | (Pick<Lesson, 'asked' | 'folder'> & Pick<Asking, 'exact' | 'cut'> & { tried?: TriedInGuard | null })
      | null = null,
  ): Promise<string> {
    // Only the running turn can wait, as the store keeps it: what a turn waits for is dropped when it ends. A turn that
    // ended while this question was made ready, which may take a while, asks nothing. Checked in the same tick as the
    // question is stored, so that no end comes between.
    if (this.#store.findTurn(turn.id)?.status !== 'running') return Promise.reject(new TurnEnded())
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { turnId: turn.id, resolve, reject })
      // Kept with the question in the same moment, so that no app tells the user of what Vecdo Bot looks at first.
      const authority = this.#gate?.judge(turn.chatId, parts) ?? null
      const line = decision.detail ?? null
      const { asked, folder, exact, cut, tried } = lesson ?? { asked: [], folder: null }
      const learned = lesson && this.#gate?.teaches(turn.chatId, { asked, folder, parts, line }, authority)
      const teaches: Teaches | null = learned
        ? { ...learned, folder, ...(exact ? { exact } : {}), ...(cut ? { cut } : {}), ...(tried ? { tried } : {}) }
        : null
      // As the store has them, so that a command with a secret of the task is the same command again.
      const step = this.#store.quoted(turn.chatId, { ...decision, detail: line })
      const aside = this.#letDo?.take({ ...step, chatId: turn.chatId, teaches }) ?? null
      const bot = (!aside && authority && this.#gate?.begins(turn.chatId, authority)) || null
      this.#store.addDecision(turn, { id, ...decision, authority, bot, teaches, aside })
      // What the user let the task do from their list is their answer to it, once.
      if (aside?.state === 'used') this.answer(id, PERMISSION.once)
      if (aside) return
      // What the user handed over by their own answers, the engine answers at once in the name of the bot, and while they
      // are not asked, what is not the bot's does not wait either.
      this.#gate?.asked(id, parts)
    })
  }
}

/**
 * Whether git history that was kept goes on without a question on this system. Not on Windows yet: the tests of the
 * backups do not run there (`notOnWindowsYet`), and nothing passes on a proof that nobody tried. There it is still
 * kept first, and asked.
 */
const PASSES_HERE = process.platform !== 'win32'

/** What an env file was kept before, as the settings and the Undo say it: "as it was before …". */
const BEFORE_TURN = 'the agent worked on this message'

/** What this needs of the gate of Vecdo Bot (authority.ts). */
type Gate = Pick<Authority, 'judge' | 'begins' | 'touched' | 'teaches' | 'answered' | 'asked'>

/** How the agent can do something so that nobody has to be asked, as far as Vecdo can tell. `open`: how much is asked. */
function wayOf({ category, title, notAlone, goes }: Concern, open: number): Way | undefined {
  if (title === UNREADABLE) return 'plain'
  if (notAlone || (goes && open > 1)) return 'alone'
  return category === 'push' && title === PUSH_ELSEWHERE ? 'own' : undefined
}

/** Where a command runs, from the folder of its task: `null` for the folder itself, and as it is outside it. */
function placeIn(workspace: string | readonly string[], folder: string | undefined): string | null {
  const own = typeof workspace === 'string' ? workspace : workspace[0]
  if (!folder || own === undefined) return null
  const inside = relative(own, folder)
  return inside === '' ? null : inside.startsWith('..') || isAbsolute(inside) ? folder : inside
}

/** As it was asked before `Concern.unread`: every time. */
const asBefore = ({ unread: _, ...concern }: Concern): Concern => concern
/** What "Allow for this task" allows of what Vecdo cannot read first. */
const UNREAD_FOR_TASK = 'Also whatever else in this task Vecdo cannot read first. The chat lists it.'
/** How much of a command the list of `unread.ran` keeps: all of it is with the step that ran it. */
const LONGEST_LISTED = 2000

/** How the notice of data of a database that goes without a question starts, see `toldDeleting` in policy.ts. */
const DATABASE_TOLD = /^Deletes data of a database on this computer/
/** The same of volumes of Docker, which Vecdo does not keep. */
const VOLUMES_TOLD = /^Deletes the Docker volumes of the databases of /

/** How something is asked, beside what it is. */
interface Asking {
  /** All that it is about, see `Part`. */
  parts: readonly Part[]
  /** What the agent is told after a refusal. */
  afterRefusal?: string
  /** One more answer, before "Don't allow". */
  extra?: { label: string; description: string; chosen: () => void } | null
  /** What "Always" allows, in words, when it is not the rule or one tool, like a site of the browser. */
  covering?: string | null
  /** Where the command runs, see `placeIn`. */
  folder?: string | null
  id?: string
  /** What its words do not say, and that they are too long to say all of it, see `Teaches`. */
  exact?: string | undefined
  cut?: boolean | undefined
}

/** How far a tool reaches: whether it is asked also with Full access, and by what Vecdo Bot may allow it. */
interface Reaching {
  alsoFull?: boolean
  reach?: Judged | undefined
}

/** What an agent does not do after a refusal. */
const NOT_ANOTHER_WAY = 'Do not try to reach the same in another way.'

/** Why Vecdo keeps nothing of what a command takes away, in the words of its question. */
const NOT_EXACT = 'Vecdo cannot tell from the command itself exactly what goes, so it keeps nothing first.'
const NOT_ALONE =
  'The line does more than this one command, so Vecdo cannot tell what is there when it runs. Alone in its line, Vecdo keeps what it takes away first.'

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Why something goes without a question: an answer for this task, Full access, a bypass or a rule of the project. */
type Given = { by: 'task' } | { by: 'full' } | { by: 'bypass' } | { by: 'always'; what: string }

/** What the chat says of something that went without a question, `null` for nothing. `what`: how it is named. */
function noticeOf(given: Given, what: string): string | null {
  if (given.by === 'full') return `Full access, so nobody was asked: ${what}`
  if (given.by === 'bypass') return `You bypassed all permissions in this task, so nobody was asked: ${what}`
  if (given.by === 'always') return `It is always allowed in this project, so nobody was asked: ${given.what}`
  return null // the user allowed the same for this task, and the chat shows that answer
}

/**
 * Whether the user answered it themselves, in an app: only from these anything is learned. Not the Decider, nor Vecdo
 * because nobody answered in time, nor Vecdo Bot, nor somebody in a terminal, whose key every program of the user can read.
 */
export const isOfUser = ({ byDecider, byVecdo, byBot, fromTerminal }: Decision) =>
  !byDecider && !byVecdo && !byBot && !fromTerminal

/**
 * Whether an earlier decision was a permission that the user answered: not a question of an agent, whose options it
 * writes itself, and not an answer of the Decider or of Vecdo, which never answer permissions, nor one of Vecdo Bot,
 * whose answers count this once and for nothing else.
 */
const isPermission = (earlier: Decision) =>
  earlier.category !== 'question' &&
  earlier.category !== 'signIn' &&
  !earlier.byDecider &&
  !earlier.byVecdo &&
  !earlier.byBot

/**
 * What an answer from the terminal counts as: a choice of a permission that would last longer than this once, for the
 * task, for good, Full access or trusting a server, allows this once. Everything else is what was said.
 */
function onceFrom(decision: Decision, said: string): string {
  if (decision.category === 'question' || decision.category === 'signIn' || decision.category === 'spend') return said
  const once = decision.options.some(({ label }) => label === PERMISSION.once)
  const lasts =
    said === PERMISSION.forTask ||
    said === PERMISSION.always ||
    said === FULL_ACCESS ||
    BYPASS_ANSWERS.has(said) ||
    said.startsWith('Trust ')
  return once && lasts && decision.options.some(({ label }) => label === said) ? PERMISSION.once : said
}

/** Whether an earlier answer was about this, also as one of the other things of a line that it allowed. */
const asksAbout = (earlier: Decision, category: Decision['category'], title: string) =>
  (earlier.category === category && earlier.title === title) ||
  (earlier.also ?? []).some((each) => each.category === category && each.title === title)

/**
 * Whether an earlier answer allowed the same, for "Allow for this task" and for how often it was allowed. What nothing
 * takes back is the same only by its `rule`, as "Always" would keep it: a deploy to staging is none to production, though
 * both have the same title. A decision of an older version without one allowed only itself. Of the rest the title says
 * enough, like of a tool or of a push of the task's `own` branch.
 */
const allowsSame = (
  earlier: Decision,
  { category, title, own = false }: Pick<Decision, 'category' | 'title'> & { own?: boolean | undefined },
  rule: Subject | undefined,
) =>
  EXACTLY.has(category) && !own
    ? (earlier.lasting?.[PERMISSION.always] ?? []).some(({ what }) => what === rule?.what)
    : asksAbout(earlier, category, title)

/** The most severe first, and in the order of the line where they are the same. */
const bySeverity = <T extends { category: Decision['category'] }>(items: readonly T[]): T[] =>
  items.toSorted((a, b) => SEVERITY[a.category] - SEVERITY[b.category])

/** Each once, the first one kept. */
function distinct<T extends { category: string; title: string; rule?: string | null }>(items: readonly T[]): T[] {
  const seen = new Set<string>()
  return items.filter(({ category, title, rule }) => {
    const key = JSON.stringify([category, title, rule ?? null])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Like "a", "a and b" or "a, b and c". */
const inWords = (items: readonly string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

/**
 * The permission of an agent that may only look, like a reviewer or the Decider, also where the task may do more: a line
 * in which nothing would need a question runs, and any other is refused as a whole, with nobody to ask.
 */
export function onlyLooking(cwd: string, message: string, began?: number): TurnInput['permit'] {
  return async (command, folder, _about, shell = 'sh') => {
    try {
      // `began`: when the chat began, before which the files that set up a shell count without reading them (R5-1).
      return sinceChat(began, () => forReadOnlyTurns(command, cwd, folder ?? undefined, shell))
        ? { allowed: true }
        : { allowed: false, message }
    } catch {
      // What cannot be checked is not run by a turn that may only look.
      return { allowed: false, message }
    }
  }
}

/** Allowed, with what the chat says once the command has run well (`Permission`). */
const allowedWith = (told: string[]): Permission => (told.length > 0 ? { allowed: true, told } : { allowed: true })

/** The words of an agent about its command, as one short line. `null` when it said nothing. */
export function aboutOf(words: string | null | undefined): string | null {
  const line = words?.replace(/\s+/g, ' ').trim()
  if (!line) return null
  return line.length > 300 ? `${line.slice(0, 299).trimEnd()}…` : line
}

/**
 * How many commands a line has. More than one when Vecdo cannot read it, like a line that nests too deep, as the
 * re-review of 65dbce5 found the question about it lost: this only words the question.
 */
function partsOf(line: string, dialect: Dialect): number {
  try {
    return callsIn(line, dialect).length
  } catch {
    return 2
  }
}
