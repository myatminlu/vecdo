import { randomUUID } from 'node:crypto'
import { basename, isAbsolute, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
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
  type DoneBy,
  dollars,
  FULL_ACCESS,
  nameWithHiddenShown,
  type PassedBy,
  PERMISSION,
  RequestError,
  type SaidSo,
  type Subject,
  scriptSubject,
  type TrashItem,
  type TriedInGuard,
  type Turn,
  type TurnEvent,
  trashChosen,
  type Way,
  type WordsPlace,
} from '@vecdo/protocol'
import type { AccessMerges } from './access-merges.ts'
import type { Permission, Question, TurnInput } from './adapter.ts'
import { allows, isUndecided, noOf, ownAnswer, recommendedIn, refusedByBot } from './aside.ts'
import { type Authority, type Judged, type Part, SITE_ACTS } from './authority.ts'
import type { Backups, Taking } from './backups.ts'
import { type Look, scriptOf, theirsNow } from './bot-scripts.ts'
import type { Place } from './command-places.ts'
import { copiesInWords, copiesOf, sameCopies } from './copies.ts'
import { keyOfDatabase, type Reached, type Taken } from './databases-taken.ts'
import type { Decider } from './decider.ts'
import { filesNamed } from './files-named.ts'
import {
  type Critical,
  closedInEveryGuard,
  critical,
  DONE_BY,
  doneBy,
  type Fate,
  fateOf,
  fateOfLine,
  type IsTheirs,
  OF_VECDO,
  outsideFate,
  pressFate,
  STARTS_MORE,
  spendFate,
  trashFate,
} from './full-permission.ts'
import { moreIn } from './full-permission-lines.ts'
import { hasMinimumGuard } from './guard.ts'
import {
  answeredFor,
  asideWords,
  DECIDE_NOW,
  DROPPED_WORDS,
  isLeftToAgent,
  isOwnQuestion,
  leftOutWords,
  onlyReports,
  wayWords,
} from './instructions.ts'
import { isKeptByUser, type Lesson } from './learned.ts'
import type { LetDo } from './let-do.ts'
import { isDoubt } from './line-fates.ts'
import { asRead, type LineLook, type LinesRead, type LineToLookAt } from './lines-read.ts'
import { listingIn } from './lists-here.ts'
import type { LocalSetup } from './local-setup.ts'
import { maskedIn, withoutSecrets } from './masking.ts'
import { outsideTold } from './outside-mark.ts'
import type { Answer as Merged, OwnMerges } from './own-merges.ts'
import {
  COPY_THERE,
  type Concern,
  concernsOf,
  forReadOnlyTurns,
  type Goes,
  MERGES,
  onlyTakes,
  PUSH_ELSEWHERE,
  PUSHES_OWN,
  sinceChat,
  takingDatabases,
  UNREADABLE,
} from './policy.ts'
import { arePublic, type Lookup, systemLookup } from './public-address.ts'
import type { Push } from './pushes.ts'
import type { OnPhone, PhoneWords, Teaches } from './schema.ts'
import { isOnlyUnread, scriptsIn } from './script-for-task.ts'
import { reachesVecdo, withOwnSecrets } from './secret-paths.ts'
import { MOST_SHOWN, TOO_LONG, unseenIn } from './seen-lines.ts'
import type { SetAside } from './set-aside.ts'
import { callsIn, type Dialect, dialectOf, withoutShell } from './shell.ts'
import type { StandingOrder } from './standing-order.ts'
import { keepsAny, ONLY_THEIR_WORDS, staysInLine, staysOfKinds, staysTheirs } from './stays-yours.ts'
import { isWrittenOut, ranIn } from './step-names.ts'
import { stopsTooMuch } from './stops-processes.ts'
import { type AnsweredBy, eachText, type Store } from './store.ts'
import type { TheirMerges } from './their-merges.ts'
import { hasRefused } from './their-no.ts'
import { mayGo, type TheirStep, type TheirWords, unsaidIn } from './their-words.ts'
import { bytesInWords, TRASH, totalOf, trashLines } from './trash.ts'
import { inLine } from './vecdo-bot-lines.ts'
import { accessOf } from './vecdo-bot-rules.ts'
import { CHANGES_RIGHTS, NAMED, type Widens, withoutNamed } from './widens.ts'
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

/** A button on a site that merges, as `allowPress` says it. */
const MERGES_BY_BUTTON = /^Press ".*\bmerge\b/i

interface Options {
  /** How long a minute of the settings lasts. Shorter in tests. */
  minuteMs?: number
  /** The folder with the secrets of a chat, which its own commands may read (`withOwnSecrets`). */
  secretsOf?: (chatId: string) => string | null
  /** Whether this computer can make the minimum guard. Told in tests. */
  minimum?: (() => boolean) | undefined
  /** To which addresses the name of a server leads (public-address.ts). Told in tests. */
  lookup?: Lookup | undefined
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

/** Ends the waiting of a permission that is judged again by what counts now, instead of an answer (`judgeAgain`). */
export class JudgedAgain extends Error {
  constructor() {
    super('It is judged again by what counts now')
  }
}

/** What somebody answered to a permission that waited, `null` where it is judged again instead. */
const orJudgedAgain = <T>(answered: Promise<T>): Promise<T | null> =>
  answered.catch((error) => {
    if (error instanceof JudgedAgain) return null
    throw error
  })

/** Questions of agents that wait for the user. */
export class Decisions {
  readonly #store: Store
  readonly #minuteMs: number
  readonly #secretsOf: (chatId: string) => string | null
  readonly #minimum: () => boolean
  readonly #lookup: Lookup
  readonly #waiting = new Map<
    string,
    { turnId: string; resolve: (answer: string) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
  >()
  #decider: Decider | null = null
  #gate: Gate | null = null
  #letDo: Pick<LetDo, 'take' | 'hasLet' | 'isOther'> | null = null
  #setAside: Pick<SetAside, 'takes' | 'put' | 'leaveOut' | 'runEnded'> | null = null
  #backups: Backups | null = null
  #local: Pick<LocalSetup, 'before'> | null = null
  #merges: Pick<OwnMerges, 'instead' | 'asLet' | 'runEnded' | 'cancel'> | null = null
  #access: Pick<AccessMerges, 'look'> | null = null
  #words: Pick<TheirWords, 'ask' | 'may' | 'isApart' | 'pushOf' | 'goesNot' | 'setBefore'> | null = null
  #order: Pick<StandingOrder, 'look' | 'forTask' | 'cancel'> | null = null
  #theirMerges: Pick<TheirMerges, 'look' | 'inFull' | 'cancel'> | null = null
  #widens: Pick<Widens, 'ofLine' | 'ofTool'> | null = null
  #lines: Pick<LinesRead, 'look' | 'ends' | 'changes'> | null = null
  #hide: Hiding = (_turn, text) => text
  /** What the command of a waiting question takes away, as the engine read it from the command, for `keepFor`. */
  readonly #taken = new Map<string, { goes: Goes; taking: Taking }>()
  /** What the line of a waiting question runs, where Vecdo cannot read that first, for Vecdo Bot (bot-scripts.ts). */
  readonly #scripts = new Map<string, Look>()
  /** The backups that are being made for waiting questions, so that none is made twice. */
  readonly #keeping = new Map<string, Promise<Backup | null>>()
  /** The run of its agent that goes now in a turn, once it asked for something, see `runEnded`. */
  readonly #runs = new Map<string, symbol>()

  constructor(store: Store, options: Options = {}) {
    const { minuteMs = 60_000, secretsOf = () => null, minimum = hasMinimumGuard, lookup = systemLookup } = options
    this.#store = store
    this.#minuteMs = minuteMs
    this.#secretsOf = secretsOf
    this.#minimum = minimum
    this.#lookup = lookup
  }

  /** What an agent asks with is stored without its passwords and keys, also those that the task did not have yet. */
  useHiding(hide: Hiding): void {
    this.#hide = hide
  }

  /** `value` as it may be stored: every password and key in its texts is kept as a secret of the task first, and hidden. */
  #hidden<T>(turn: Turn, value: T, place: WordsPlace): T {
    return eachText(value, (text) => this.#hide(turn, text, place))
  }

  /**
   * What a tool is given, as its question, the log and whoever checks it have it: each text by itself, because in JSON a
   * password in quotes looks like none any more, and before anything is cut.
   */
  hideIn<T>(turn: Turn, args: T): T {
    return maskedIn(this.#hidden(turn, args, IN_SHELL))
  }

  /** The local setup of projects hears of the databases that a command reaches, before it runs. */
  useLocalSetup(local: Pick<LocalSetup, 'before'>): void {
    this.#local = local
  }

  /** While the user handed over everything, the engine merges the pull request of a task itself, or nobody does. */
  useMerges(merges: Pick<OwnMerges, 'instead' | 'asLet' | 'runEnded' | 'cancel'>): void {
    this.#merges = merges
  }

  /** But in a project with Full access, where agents merge by themselves, this looks at what that leaves. */
  useAccess(access: Pick<AccessMerges, 'look'>): void {
    this.#access = access
  }

  /** Finds what the user asked for in their own words, for what only they decide with full permission. */
  useWords(
    words: Pick<TheirWords, 'ask' | 'may' | 'isApart' | 'pushOf' | 'goesNot' | 'setBefore'>,
    merges: Pick<TheirMerges, 'look' | 'inFull' | 'cancel'>,
  ): void {
    this.#words = words
    this.#theirMerges = merges
  }

  /** Finds whether their order to finish everything covers what goes out. */
  useOrder(order: Pick<StandingOrder, 'look' | 'forTask' | 'cancel'>): void {
    this.#order = order
  }

  /** Whether what goes into the main branch by their words changes what agents may do is looked at by this. */
  useWidens(widens: Pick<Widens, 'ofLine' | 'ofTool'>): void {
    this.#widens = widens
  }

  /** Before anybody is asked about a line, two models read all that it runs (lines-read.ts). */
  useLines(lines: Pick<LinesRead, 'look' | 'ends' | 'changes'>): void {
    this.#lines = lines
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
   * runs, so that the user can put them back: `taken`, but for the one that was kept already (`goes`). It lets nothing
   * pass that would be asked, and holds nothing up that would not: a database that cannot be kept goes as it did before,
   * and what is told of it says why (`tell`). `first`: the first backup that it made.
   */
  async #keepDatabases(
    turn: Turn,
    command: string,
    taken: readonly Taken[],
    goes: Goes | undefined,
  ): Promise<{ first: Backup | null; tell: (told: string[]) => string[] }> {
    const backups = this.#backups
    const asked = goes?.kind === 'database' ? keyOfDatabase(goes.at) : null
    let why: string | null = null
    let first: Backup | null = null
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
        first ??= made.backup
      } else if (deletes && !made.nothing) why ??= made.why
    }
    const tell = (told: string[]) => {
      const texts = told.map((text) =>
        backups && VOLUMES_TOLD.test(text) ? `${text} Vecdo kept nothing of them first.` : text,
      )
      const about = why === null ? -1 : texts.findIndex((text) => DATABASE_TOLD.test(text))
      return about < 0 ? texts : texts.with(about, `${texts[about]} Vecdo kept nothing of it first, because ${why}.`)
    }
    return { first, tell }
  }

  /**
   * Keeps what a command takes away and proves the copy, right before it runs, because nobody is asked about it, and says
   * so in the chat with Undo. Without a proof it says why, and nothing may run by it.
   */
  async #keepFirst(turn: Turn, backups: Backups, goes: Goes, taking: Taking, isThere: () => boolean) {
    const made = await this.#keepSilently(turn, backups, goes, taking)
    if ('backup' in made) {
      // The next run that wants the same uses the copy, and it is told then.
      this.#mustRun(turn, isThere)
      this.#kept(turn, made.backup, false)
    }
    return made
  }

  /** The same before anything is said of it: a backup for a turn that ended meanwhile goes again. */
  async #keepSilently(turn: Turn, backups: Backups, goes: Goes, taking: Taking) {
    const made = await backups.keep(goes, taking, true)
    if ('backup' in made && this.#store.findTurn(turn.id)?.status !== 'running') {
      if (!made.again) await backups.drop(made.backup.id)
      throw new TurnEnded()
    }
    return made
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
  useLetDo(letDo: Pick<LetDo, 'take' | 'hasLet' | 'isOther'>): void {
    this.#letDo = letDo
  }

  /** What only the user decides does not wait for them in a task that they lead with full permission (set-aside.ts). */
  useSetAside(setAside: Pick<SetAside, 'takes' | 'put' | 'leaveOut' | 'runEnded'>): void {
    this.#setAside = setAside
  }

  /** A permission that waits is set aside for the user now, with why, and its agent goes on with the rest. */
  setAsideNow(id: string, why: string): void {
    const answer = noOf(this.#store.getDecision(id))
    if (!this.#store.setAsideNow(id, answer, why)) return
    const waiting = this.#waiting.get(id)
    clearTimeout(waiting?.timer)
    waiting?.resolve(answer)
    this.#waiting.delete(id)
  }

  /**
   * What waits already when the user turns full permission on, or changes how long a question waits. No permission waits
   * for them there any more, so each is taken back and judged as if it came only now: it runs, or is kept first, or is left
   * out, as is what stands on their list already. What they let a task ask from their list waits on, because they are
   * there. The time of a question about the work begins anew.
   */
  judgeAgain(): void {
    this.#setAside?.leaveOut()
    for (const [id, waiting] of this.#waiting) {
      const { category, chatId, aside } = this.#store.getDecision(id)
      if (category === 'question') this.#goesOnAfter(id)
      else if (!aside && this.#store.fullPermissionIn(chatId) && this.#store.withdrawDecision(id)) {
        this.#waiting.delete(id)
        waiting.reject(new JudgedAgain())
      }
    }
  }

  /**
   * An app turned full permission on by itself after an update (`permission.begin`). What stands on their list is left
   * out, as always. But the user has read nothing of it yet, so what waits for them now is not judged by it: it waits on.
   */
  began(): void {
    this.#setAside?.leaveOut()
  }

  /** Vecdo Bot leaves a question to the user, so the Decider thinks about it as without the bot. */
  withoutBot(id: string): void {
    const waiting = this.#waiting.get(id)
    const turn = waiting && this.#store.findTurn(waiting.turnId)
    if (turn) this.#decider?.consider(turn, this.#store.getDecision(id))
  }

  /**
   * The run of an agent ended before its turn did, like at the end of a budget or with a lost connection, and another one
   * may go on there. Nobody has read what this one was told last, so the next is told it as well, and what is let go only
   * after that does not count as done, because nobody runs it.
   */
  runEnded(turnId: string): void {
    this.#runs.delete(turnId)
    this.#merges?.runEnded(turnId)
    this.#theirMerges?.cancel(turnId)
    this.#order?.cancel(turnId)
    this.#setAside?.runEnded(turnId)
    this.#gate?.runEnded(turnId)
  }

  /**
   * Whether the run that asks for something is still there, once Vecdo has looked at that. Taken in the very moment in
   * which it asks: after anything was waited for, the run that goes then may be the next one already.
   */
  whileThere({ id }: Turn): () => boolean {
    const run = this.#runs.get(id) ?? Symbol(id)
    this.#runs.set(id, run)
    return () => this.#runs.get(id) === run
  }

  /** Ends the waiting of a turn that is being stopped. */
  cancel(turnId: string): void {
    this.#runs.delete(turnId)
    this.#decider?.cancel(turnId)
    this.#merges?.cancel(turnId)
    this.#theirMerges?.cancel(turnId)
    this.#order?.cancel(turnId)
    this.#lines?.ends(turnId)
    for (const [id, waiting] of this.#waiting) {
      if (waiting.turnId !== turnId) continue
      clearTimeout(waiting.timer)
      this.#waiting.delete(id)
      waiting.reject(new Error('The turn was stopped'))
    }
  }

  /**
   * How the agent of a task reads the answer to its question when it is not the user's (`answeredFor`), else `null`. One
   * that asks often is asked back why (`Authority.asksBack`).
   */
  toldAnswer(id: string, answer: string): string | null {
    const decision = this.#store.getDecision(id)
    const told = answeredFor(decision, answer)
    return told === null ? null : told + (this.#gate?.asksBack(decision) ?? '')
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
      const bot = tried ?? (kept && judged ? this.#gate?.begins(kept, judged) : null) ?? null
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
   * does not look at it first, and it waits only as long as the user wants.
   */
  #think(turn: Turn, id: string): void {
    if (!this.#waiting.has(id)) return // the turn has ended: nothing waits, for the Decider or the time either
    const decision = this.#store.getDecision(id)
    if (decision.bot?.did !== 'looks') this.#decider?.consider(turn, decision)
    this.#goesOnAfter(id)
  }

  /** A question that waits longer than the user wants goes on without them. The time counts from now. */
  #goesOnAfter(id: string): void {
    const waiting = this.#waiting.get(id)
    clearTimeout(waiting?.timer)
    const minutes = this.#store.getSettings().answerAfter
    if (!waiting || !minutes || this.#lateAnswer(id) === null) return
    waiting.timer = setTimeout(() => {
      const answer = this.#lateAnswer(id)
      if (answer === null) return
      const turn = this.#store.findTurn(waiting.turnId)
      try {
        this.answer(id, answer, 'vecdo')
      } catch {
        return // answered or stopped in the meantime
      }
      // That its agent decides it itself, the answer says already.
      if (!turn || isLeftToAgent(answer)) return
      const time = minutes === 1 ? '1 minute' : `${minutes} minutes`
      const then = isOwnQuestion(this.#store.getDecision(id).title)
        ? 'Vecdo leaves it as it is'
        : `the agent goes on with what it recommended: ${answer}`
      this.#store.append(turn, { type: 'notice', text: `Nobody answered in ${time}, so ${then}` })
    }, minutes * this.#minuteMs)
    waiting.timer.unref()
  }

  /**
   * What a question goes on with when nobody answers it in time: what its agent recommends. With full permission nothing
   * holds a task up for good, so where the agent recommends nothing, it decides it itself. `null`: it waits.
   */
  #lateAnswer(id: string): string | null {
    const decision = this.#store.getDecision(id)
    return this.#store.fullPermissionIn(decision.chatId) ? ownAnswer(decision, DECIDE_NOW) : recommendedIn(decision)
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
      about: `${name} needs a sign-in for this account`,
      detail: `${name} is added in Vecdo, but the account ${login} of ${cli} has not signed in to it yet. Your browser opens ${name}: choose Allow access there. The agent goes on by itself when you are done.`,
      options: [yes, no].map((label) => ({ label, description: null })),
      multiple: false,
      onPhone: { title: `An account has to sign in to ${name}`, rest: 'Your computer says which account.' },
    }
    const id = randomUUID()
    const answer = await orJudgedAgain(
      this.#wait(turn, decision, [{ category: 'signIn' }], id, null, critical('signIn')),
    )
    if (answer === null) return this.signIn(turn, { server, login, cli })
    if (answer === yes) return { signIn: true }
    const said = answer === no ? '' : ` They said: ${answer}`
    const refused = `The user does not sign in to ${server} now.${said} Go on without it, and say in your final answer what needs it.`
    return { signIn: false, told: this.#insteadOf(id) ?? refused }
  }

  /**
   * Before a task spends money with an API key that has no budget for a month, and again when it has spent what was
   * allowed. One with a budget asks nobody, as the owner decided on 2026-12-28 (key-budget.ts). No estimate, as the owner
   * decided: a cap, which the user can change by answering with another amount. Gives the amount, `null` for nothing.
   */
  async spend(
    turn: Turn,
    { id, label, offer, allowed }: { id: string; label: string; offer: number; allowed: number },
  ): Promise<number | null> {
    const title =
      allowed > 0
        ? `This task has spent the ${dollars(allowed)} allowed with the API key "${label}". Spend up to ${dollars(offer)} more?`
        : `Use the API key "${label}" for this task, up to ${dollars(offer)}?`
    const detail =
      'Every message with an API key costs money, and this one has no budget for a month. Set one in Settings › Accounts, and no task asks any more. Answer with another amount to allow that instead.'
    const options = [`Spend up to ${dollars(offer)}`, DONT_SPEND].map((option) => ({
      label: option,
      description: null,
    }))
    const onPhone = {
      title:
        allowed > 0
          ? 'This task has spent what you allowed with an API key. May it spend more?'
          : 'Use an API key for this task, which costs money?',
      rest: 'Your computer says which key and how much.',
    }
    const decision = { category: 'spend' as const, title, detail, options, multiple: false, onPhone }
    return amountIn(await this.#wait(turn, decision, [{ category: 'spend' }], id, null, theirsOf(spendFate(label))))
  }

  /**
   * Lets a command pass, or asks when it cannot be undone or leaves this computer. What the user has turned off in
   * "When to ask" passes, but only when nothing else in the same line needs a question. `workspace`: the folders of the
   * task, its own first. `said`: where it runs, as the CLI says it, `null` when it does not. `run`: what the run of an
   * automation may do that this turn is, as the owner decided on 2026-12-09 (2A): a run that only reports is refused
   * without a question, and one that changes code pushes its own branch and keeps its pull request without one.
   * `guarded`: the turn runs in the data guard, as its agent was started: one that began with Full access has none until
   * its answer ends, also where its project is in the guard again by now. `isThere`: whether the run that asks still is.
   * `turnOf`: the place of a command that uses much of the computer, which waits for its turn once nothing else is in its
   * way, and never while somebody is asked. What somebody allowed then runs at once: it may be another thing after a
   * while.
   *
   * With full permission nothing here waits for the user (full-permission.ts): what Vecdo can keep first is kept and
   * goes on, what only the user decides is left out, and the rest runs.
   */
  async permit(
    turn: Turn,
    command: string,
    workspace: string | readonly string[],
    said?: string | null,
    about: string | null = null,
    run: 'report' | 'code' | null = null,
    shell: Dialect = 'sh',
    guarded = false,
    isThere = this.whileThere(turn),
    turnOf?: Place,
  ): Promise<Permission> {
    // Where nobody says it, it is judged as in the folder of the task.
    const folder = said ?? undefined
    // It would stop what is not the agent's, and the agent can write it right by itself: nothing to ask the user.
    const stops = stopsTooMuch(command, shell)
    if (stops) return { allowed: false, message: stops }
    const since = Date.now()
    const { concerns: found, taken, reached } = await this.#concernsOf(turn, command, workspace, said, shell, !guarded)
    const at = placeIn(workspace, folder)
    // Nobody hears any more what becomes of it, and none of that may count for the run that goes on.
    if (!isThere()) throw new TurnEnded()
    const merged = run === 'report' ? null : await this.#mergeOf(turn, command, found, at, shell, guarded)
    if (merged && 'told' in merged) return { allowed: false, message: merged.told, instead: 'way' }
    if (!isThere()) throw new TurnEnded()
    const { aside: unmerged = null, dropped } = merged ?? {}
    // Looked at for each command, and after a merge that may take an hour, so that turning it on or off counts at once.
    const full = this.#store.fullPermissionIn(turn.chatId)
    const unread = this.#unreadOf(turn, guarded)
    const concerns = unread === 'asked' && !full ? found.map(asBefore) : found
    const isPlain = run === null && guarded && !full && taken.length === 0 && reached.length === 0
    const asWritten = { command, workspace, said, dialect: dialectOf(command, shell) }
    const scripts = isPlain ? await this.#scriptsOf(turn, found, asWritten) : null
    const judging = {
      ...{ run, unreadRuns: unread === 'runs', held: full ? guarded : null, unmerged, folder: at },
      ...{ dialect: dialectOf(command, shell), isGiven: scripts?.isGiven },
    }
    let line = this.#judge(turn, command, concerns, judging)
    const again = () => this.permit(turn, command, workspace, said, about, run, shell, guarded, isThere, turnOf)
    /** Whether it had to wait for its turn for a while, in which what was found of it may have become otherwise. */
    const hasWaited = async () => {
      const waited = (await turnOf?.comes()) === true
      if (!isThere()) throw new TurnEnded()
      return waited
    }
    const isOpen = line.open.length > 0
    /**
     * What becomes of a line that is another one by now. What the policy asks about is asked as it is then. Where it finds
     * nothing itself, nobody would look at the new one, so its agent runs that anew, and it is read as this one was.
     */
    const anew = () => (isOpen ? again() : { allowed: false as const, message: BECAME_OTHER, instead: 'way' as const })
    // What the policy cannot read is read before anybody is asked, or its agent writes it more plainly (lines-read.ts).
    const toRead = { ...asWritten, line: line.detail, finds: found.length > 0, held: guarded, full }
    const set = this.#setAs(turn)
    // A run that only reports does nothing of which Vecdo knows that it changes something, and nobody is asked there. But
    // what Vecdo only cannot tell is read for it too, and both have to find that it does nothing of their list.
    const isReport = run === 'report'
    const mayRead = !isReport || (found.length > 0 && found.every((one) => one.told === undefined && isDoubt(one)))
    const ofRun = isReport ? { open: concerns, reports: true as const } : { open: line.open }
    const read = mayRead ? await this.#readBy(turn, { ...toRead, ...ofRun }) : null
    if (!isThere()) throw new TurnEnded()
    let late: LineLook | null = null
    // That takes a while, and what the user turned on or off meanwhile counts at once.
    if (this.#setAs(turn) !== set) return again()
    if (read?.told) return { allowed: false, message: read.told, instead: 'way' }
    if (read) {
      const now = asRead(concerns, { ...line, ...ofRun }, read)
      const each = read.each ? read.finds : []
      line = this.#judge(turn, command, bySeverity(now.concerns), { ...judging, read: now.read, each })
    }
    const { open, detail, fate } = line
    const stays = keptIn(line)
    const becameOther = () => [read, late].some((look) => look?.still() === false)
    /** `asked`: somebody allowed it now. `goes`: what was kept of it already, as `kept`, or was not there. */
    const letRun = async (asked: boolean, goes?: Goes, kept: Backup | null = null, words?: SaidSo) => {
      // Done now, however it was allowed, it waits for the user no more.
      const settle = () => this.#store.settleRun(turn.chatId, detail, at)
      const used = () => this.#store.usedSince({ chatId: turn.chatId, detail, folder: at }, since, 'guard', true)
      settle()
      try {
        await this.#local?.before(turn.chatId, reached, taken)
        const databases = await this.#keepDatabases(turn, detail, taken, goes)
        // A database may take minutes to keep, and whoever asked may be gone by then.
        if (!isThere()) throw new TurnEnded()
        // It was read, or allowed, as it stood then. What it runs may be another thing by now: then nothing of it is done.
        if (becameOther()) {
          for (const id of used()) this.#letDo?.isOther(id)
          if (words) this.#words?.goesNot(turn, detail, isThere)
          return anew()
        }
        // The run before this one may have wanted the same, and put it back only now.
        settle()
        const told = this.#passed(turn, line, { asked, folder: at, backup: kept ?? databases.first, words })
        return allowedWith(databases.tell(told), used())
      } catch (error) {
        // What nobody runs did not go on: it waits for the user as before, and uses up nothing that they wrote.
        for (const id of used()) this.#store.changeAside(id, { state: 'open' })
        if (words) this.#words?.goesNot(turn, detail, isThere)
        throw error
      }
    }
    if (isReport && line.changes) {
      return { allowed: false, message: onlyReports(line.changes.title.replace(/\?$/, '').toLowerCase()) }
    }
    // Nothing else is in its way, so it waits for its turn here, and is judged anew after that. What two models read
    // `letRun` looks at once more, whether it still is what they read.
    if (open.length === 0 && (await hasWaited()) && (read === null || this.#setAs(turn) !== set)) return again()
    const [first, ...rest] = open
    if (!first || isReport) return letRun(false)
    // A refusal holds up the whole line, also the harmless parts that the agent still needs.
    const others =
      partsOf(detail, dialectOf(command, shell)) > 1
        ? ' Nothing of this command has run. Run its other parts without it.'
        : ''
    const rules = distinct(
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
    // Git history that the engine kept and proved before the command runs goes on without a question, with Undo, as the
    // owner decided on 2026-12-19, until the user turns that off in "When to ask". Files stay a question, and so does a
    // database that is asked about, but with full permission, where all that can be kept goes on so.
    const goesOn = fate ? fate.does === 'kept' : ofGit && !this.#store.getSettings().askBefore.backedUp
    if (backups && goes && goesOn && PASSES_HERE) {
      if (await hasWaited()) return again()
      const made = await this.#keepFirst(turn, backups, goes, taking, isThere)
      if ('backup' in made) return letRun(false, goes, made.backup)
      // Nothing of it is there, so nothing goes. Without full permission it is asked as before.
      if (fate && 'nothing' in made) return letRun(false, goes)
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
    const words = { title: first.title, detail, about: aboutOf(about) }
    // Its words name a folder that the engine found, so a phone is told them without it.
    const place = first.onPhone ? { consequence: first.onPhone, rest: 'Your computer says where the folder is.' } : null
    const decision = {
      ...{ category: first.category, ...words, also: line.also },
      consequence: [stays, first.consequence].filter(Boolean).join(' ') || null,
      onPhone:
        place || stays ? keptOnPhone({ consequence: first.consequence ?? null, ...words, ...place }, stays) : null,
    }
    // What could be kept, but was not, is the user's too. Why it was not stands beside it, in `backup`.
    const itsFate = fate && (theirsOf(fate) ?? critical('unkept', PASSES_HERE ? undefined : NOT_KEPT_HERE))
    // What a push does that its line does not say stands before all else, by which a yes to it is known (`#shownTo`).
    const unsaid = unsaidIn(open.flatMap(({ pushes }) => pushes ?? []))
    let theirs = itsFate && saying(unsaid, withReason(itsFate, first, line.stays, unmerged))
    const itsWhy = theirs?.why ?? ''
    // What they said of such a copy lets nothing else go, so its agent does each in a line of its own.
    const isBeside = open.length > 1 && open.some(({ title, way }) => way !== undefined && title === COPY_THERE)
    if (theirs && isBeside) theirs = { ...theirs, way: 'alone' }
    const ran = theirs && ranOf(command, open)
    if (theirs && ran) theirs = withWarns(theirs, ran.told)
    // What only they decide is done when they asked for it in their own words, and nobody presses anything for it.
    const ofLine = { line: detail, folder: at, unmerged, backup, stays, ran }
    const step = theirs && stepOf(open, guarded, asItStands(theirs, open), ofLine)
    if (step && read?.says) {
      step.facts = [...(step.facts ?? []), `${read.says} ${MAY_BE_WRONG}`]
      step.warns = [...(step.warns ?? []), read.says]
    }
    // What stands in a variable neither the check nor the log can say: written out, their words may ask for it.
    const isWhole = isWrittenOut(detail) && !ran?.isMore
    if (step && theirs && !isWhole) theirs = { ...theirs, way: 'plain' }
    if (theirs) theirs = { ...theirs, by: doneByOf(isWhole ? asItStands(theirs, open) : theirs, step, open) }
    let asked: Awaited<ReturnType<TheirWords['ask']>> = null
    if (step && this.#words && isWhole) {
      // No agent gets more than it has by words that were written before anybody knew that this brings it in. A push that
      // only writes a branch of its own brings nothing in: that is looked at once it is to be merged.
      const isIn = step.kinds.includes('main') && !this.#words.isApart(turn, step)
      const looks = isIn && !unmerged?.startsWith(CHANGES_RIGHTS)
      const rights = looks ? await this.#widens?.ofLine(turn, detail, dialectOf(command, shell)) : null
      if (!isThere()) throw new TurnEnded()
      // What it merges GitHub says, and not the line: exactly that is what their words have to ask for. Whatever they
      // wrote, what they are shown of it has to say all that speaks against it, so that one yes to that is enough.
      const merges = open.some(({ title }) => MERGES.has(title))
      const how = { folder: at, dialect: dialectOf(command, shell), isHeld: guarded }
      const merge = merges ? await this.#theirMerges?.look(turn, detail, how) : null
      if (!isThere()) throw new TurnEnded()
      if (merge && 'told' in merge) return { allowed: false, message: merge.told, instead: 'way' }
      // What goes out from the main branch their order to finish everything may cover, without a word of what it is.
      const out = merge
        ? null
        : await this.#order?.look(turn, { line: detail, kinds: step.kinds, folder: at }, dialectOf(command, shell))
      if (out && 'told' in out) return { allowed: false, message: out.told, instead: 'way' }
      const covers = out && 'order' in out ? out : null
      // They have to have read it before a "yes" alone is one to this step, so what is left out says all of it.
      const warns = [
        ...(step.warns ?? []),
        ...(unmerged !== null && unmerged !== stays ? [unmerged] : []),
        ...(merge && 'warns' in merge ? merge.warns : []),
        ...(rights ? [withoutNamed(rights)] : []),
        ...[this.#words.setBefore(turn.chatId, step) ?? []].flat(),
      ]
      if (merge && 'why' in merge) {
        asked = merge
        // It merges nothing as it stands, whatever they say to it, but where only GitHub did not answer.
        if (theirs) theirs = merge.isUnknown ? withWarns(theirs, warns) : { ...theirs, by: 'agent' }
      } else {
        const more = [...(merge?.facts ?? []), ...(covers?.facts ?? []), ...(rights ? [rights] : [])]
        asked = await this.#words.ask(turn, {
          ...{
            ...step,
            order: covers?.order ?? null,
            facts: [...(step.facts ?? []), ...more],
            named: merge?.named ?? null,
            points: merge?.points ?? null,
            untold: merge?.untold ?? null,
            into: merge?.into ?? [],
            since: merge?.since ?? null,
            warns,
            isThere,
          },
        })
        const isAsked = asked !== null && 'words' in asked
        const isOther = async () => {
          if (!runsScript(found) && !step.sends?.length && !step.pushes) return null
          const { concerns } = await this.#concernsOf(turn, command, workspace, said, shell, !guarded)
          if (runsScript(found) && !isSameRun(found, concerns)) return CHANGED_SCRIPT
          const isSamePush = (push: Push) => concerns.some(({ pushes }) => isDeepStrictEqual(pushes, push))
          if (step.pushes?.all.every(isSamePush) === false) return CHANGED_PUSH
          return step.sends?.every((file) => concerns.some(({ sends }) => sends === file)) === false
            ? CHANGED_FILE
            : null
        }
        const changed = isAsked ? ((await merge?.still()) ?? (await covers?.goes()) ?? (await isOther())) : null
        if (changed) asked = { why: changed }
        // They may have stopped it, or taken it back, while it was looked at.
        const still = covers && this.#order?.forTask(turn.chatId)
        if (covers && (!still || 'why' in still))
          asked = { why: still?.why ?? 'Your word to finish everything does not count any more.' }
        if (out && 'why' in out && !(asked && 'words' in asked))
          asked = { why: [out.why, asked?.why ?? ''].join(' ').trim() }
        const goesOn = asked !== null && 'words' in asked
        if (isAsked && !goesOn) this.#words.goesNot(turn, detail, isThere)
        if (theirs && !goesOn) theirs = { ...withWarns(theirs, warns), ...(merge?.stops ? { by: 'agent' } : {}) }
      }
    }
    // What the policy finds itself may stand only in a text, and then its agent writes the line so that this is plain.
    const isLooked = read !== null || (asked !== null && 'words' in asked)
    if (!isLooked && this.#lines) {
      late = await this.#readBy(turn, { ...toRead, open, late: true })
      if (!isThere()) throw new TurnEnded()
      // Also where nobody could read it: that took as long.
      if (this.#setAs(turn) !== set) return again()
    }
    if (late?.told) return { allowed: false, message: late.told, instead: 'way' }
    // It became another one while it was read, so nobody is asked about what it was, and nothing is said to go on. What
    // their words let go is looked at right before it runs, which also takes these back.
    if (!(asked && 'words' in asked) && becameOther()) return anew()
    const says = read?.says ?? late?.says ?? null
    if (asked && 'words' in asked) {
      const made = backups && goes && backup?.kept ? await backups.keep(goes, taking) : null
      this.#mustRun(turn, isThere)
      if (made && 'backup' in made) this.#kept(turn, made.backup, false)
      // What was to be kept first and could not be is another thing than what they were understood to ask for.
      if (!made || 'backup' in made || 'nothing' in made)
        return letRun(false, goes, made && 'backup' in made ? made.backup : null, asked)
      this.#words?.goesNot(turn, detail, isThere)
    } else if (asked && theirs) theirs = withWarns(theirs, [asked.why])
    if (goes) this.#taken.set(id, { goes, taking })
    if (theirs && says) theirs = withWarns(theirs, [says])
    else if (says) decision.consequence = [stays, says, first.consequence].filter(Boolean).join(' ')
    // What Vecdo Bot may do about it. Only files, and a database that is a file of the project, which the engine would
    // keep, and prove, are kept without the user: git history that it keeps is not even asked, but where the user wants
    // that, or where what it is stays theirs. A database elsewhere, or where Vecdo cannot tell, has no `goes`.
    const kept = !ofGit && unasked && PASSES_HERE
    // Never of a line whose merge the engine left to the user: that is what they are asked about.
    const asks = { command, line: detail, workspace, folder, dialect: shell }
    const finds = open.filter((concern) => read?.finds.includes(concern))
    const look = guarded && !theirs && unmerged === null && !finds.length ? this.#lookAt(turn, found, asks) : null
    if (look) this.#scripts.set(id, look)
    const parts: Part[] = open.map((concern) => {
      const { category, title, own, apart } = concern
      const part = { category, own, apart, kept, script: look?.shown, stays: line.stays.get(concern) }
      const why = line.stays.get(concern) ?? (MERGES.has(title) ? unmerged : null)
      // What who read it found says itself why it is the user's, and its kind may be another one than it looks.
      const its = finds.includes(concern) && !own ? { stays: concern.consequence, why: concern.consequence } : {}
      if (!theirs) return { ...part, way: wayOf(concern, open.length), ...its, ...(why !== null && { why }) }
      const others = rest.length > 0 ? ('alone' as const) : undefined
      const itself = theirsOf(fateOf(concern, guarded)) ?? { ...theirs, why: itsWhy, way: others }
      // Whichever of them is told, with all that they have to know of the line before they say yes to it.
      const told = saying(unsaid, { ...itself, why: why ?? itself.why }).why + addedTo(itsWhy, theirs)
      const way = isBeside || (step && theirs.way === 'plain') ? theirs.way : itself.way
      return { ...part, way, why: told }
    })
    // A database of this computer that the line takes besides is not asked, but who answers for the user has to know
    // of it: it would go on without a proof.
    if (this.#others(taken, goes).length > 0) parts.push({ category: 'data', kept: true })
    try {
      // What is told in place of a question nobody would hear any more, and the next run would not be told it (`runEnded`).
      if (!isThere()) throw new TurnEnded()
      turnOf?.goes()
      const permission = await this.#ask(turn, { ...decision, backup }, rules, {
        ...{ afterRefusal: others, parts, folder: at, id, theirs, dropped, scripts: finds.length > 0 ? null : scripts },
        ...{ stays: stays !== null || (finds.length > 0 && read?.once), ...(ran?.isUnseen ? { cut: true } : {}) },
        exact: (read ?? late)?.exact ?? undefined,
      })
      // Whoever answered for the user may have had it kept already (`keepFor`).
      const proven = await this.#provenOf(id)
      if (!permission.allowed) {
        if (proven) await backups?.drop(proven.id)
        return permission
      }
      // They allowed the scripts of which they read there, and not what became of these while the question waited.
      if (scripts?.haveChanged()) return again()
      if (proven) this.#kept(turn, proven, true)
      else if (backups && goes && backup?.kept) {
        const made = await backups.keep(goes, taking)
        if ('backup' in made) this.#kept(turn, made.backup, true)
        else {
          // The question said that it is kept first, and it could not be: asked again, with why, before anything runs.
          const without = { ...decision, backup: { kept: false, text: `${sentence(made.why)}.` } }
          const unkept = open.map(({ category, own }) => ({ category, own }))
          const again = await this.#ask(turn, without, rules, {
            ...{ afterRefusal: others, parts: unkept, folder: at, stays: stays !== null },
            exact: (read ?? late)?.exact ?? undefined,
            theirs: critical('unkept'),
          })
          if (!again.allowed) return again
        }
      }
      return letRun(true, goes)
    } catch (error) {
      // The turn ended while the question waited: what was kept for a command that never runs goes again.
      const proven = await this.#provenOf(id)
      if (proven) await backups?.drop(proven.id).catch(() => {})
      if (error instanceof JudgedAgain) return again()
      throw error
    } finally {
      this.#taken.delete(id)
      this.#scripts.delete(id)
      this.#keeping.delete(id)
    }
  }

  /** All that the user has set by which a line is judged, to tell whether it is another now. */
  #setAs({ chatId }: Turn): string {
    const { access } = this.#store.getProject(this.#store.projectOf(chatId))
    // What was used last changes with each message of theirs anywhere, and nothing is judged by it.
    const settings = { ...this.#store.getSettings(), lastUsed: null }
    return JSON.stringify([this.#store.fullPermissionIn(chatId), access, settings])
  }

  /** What becomes of a line by who reads it (lines-read.ts). `null`: it is as the policy says. */
  async #readBy(turn: Turn, line: LineToLookAt): Promise<LineLook | null> {
    if (!this.#lines) return null
    const look = await this.#lines.look(turn, line)
    this.#mustRun(turn)
    // Stop and a pause end the reading before its agent has ended.
    if (look === 'over') throw new TurnEnded()
    return look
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
    const now = () => {
      if (!isBots()) return theirsNow('What Vecdo Bot may answer here changed since this was asked.')
      return scriptOf(line, {
        folders: typeof workspace === 'string' ? [workspace] : workspace,
        read: () => {
          const { judged, taken } = this.#read(chatId, command, workspace, folder, dialect).found
          return { concerns: judged, takes: taken.length > 0 }
        },
        asks: (concern) => this.#asks(concern),
        keeps: this.#keepsIn(chatId),
      })
    }
    return { shown: now(), now }
  }

  /**
   * The scripts of a line that the user may let run for the rest of the task (script-for-task.ts), and whether they did:
   * only in a chat of This computer that they lead, of a line of which Vecdo only cannot read first what it runs, and
   * while they do not want to be asked about that every time. `null` for every other line.
   */
  async #scriptsOf(
    turn: Turn,
    found: readonly Concern[],
    asked: { command: string; workspace: string | readonly string[]; said?: string | null; dialect: Dialect },
  ): Promise<ScriptsOf | null> {
    const { command, workspace, said, dialect } = asked
    const { chatId } = turn
    if (found.length === 0 || !found.every(isOnlyUnread) || dialect !== 'sh') return null
    const folders = typeof workspace === 'string' ? [workspace] : workspace
    const folder = said === undefined ? (folders[0] ?? null) : said
    const keeps = this.#keepsIn(chatId)
    const hides = (text: string) => keeps(text) || withoutSecrets(text) !== text
    // Each time anew, by what the files say then, and by what the user has said meanwhile.
    const look = () => {
      const { computer } = this.#store.getProject(this.#store.projectOf(chatId))
      const isTheirs = computer && !this.#store.ledByBot(chatId) && !this.#store.getSettings().askBefore.unread
      return isTheirs ? scriptsIn(withoutShell(command), { folders, folder, hides }) : null
    }
    const scripts = look()
    if (!scripts) return null
    const sources = scripts.runs.map(({ source }) => source)
    const grants = [...new Set(scripts.runs.map(({ mark }) => mark))].map((mark) => scriptSubject(chatId, mark))
    const haveChanged = () => String(look()?.runs.map(({ source }) => source)) !== String(sources)
    const its = { sources, grants, haveChanged }
    const given = grants.every((one) => this.#store.findGranted(one.what) && this.#store.isGranted(one))
    // No name of a server is looked up for a script that they have not allowed yet.
    if (!given && !this.#allowedOnce(chatId, sources)) return { ...its, isGiven: false, offer: null }
    const isPublic = await arePublic(scripts.hosts, this.#lookup)
    this.#mustRun(turn)
    const isSame = isPublic && JSON.stringify(look()) === JSON.stringify(scripts)
    return { ...its, isGiven: given && isSame, offer: isSame && !given ? scripts.offer : null }
  }

  /** Whether the user themselves let each of these scripts run already in this chat, in an app, with all that it loads. */
  #allowedOnce(chatId: string, sources: readonly string[]): boolean {
    const allowed = this.#store
      .listDecisions({ status: 'answered', chatId })
      .filter((earlier) => isPermission(earlier) && isOfUser(earlier))
      .filter(({ answer }) => answer === PERMISSION.once || answer === PERMISSION.forTask)
      .filter(({ id, answer }) => this.#store.isGranted(answerSubject(id, answer ?? '')))
      .flatMap(({ id }) => this.#store.teachesOf(id)?.scripts ?? [])
    return sources.every((source) => allowed.includes(source))
  }

  /** Whether a text has a password or a key of a task, or names where one is. */
  #keepsIn(chatId: string): (text: string) => boolean {
    const secrets = this.#secretsOf(chatId)
    return (text) => this.#store.hides(chatId, text) !== text || (secrets !== null && text.includes(basename(secrets)))
  }

  /**
   * What becomes of a line that merges a pull request while the user is not asked (own-merges.ts): the engine merges the
   * task's own itself once all of it is green, and no line does, but by the Full access of its project, which means that
   * too (access-merges.ts). `null` where the line merges nothing, they are asked, or it goes on as what they allowed.
   * `isHeld`: the data guard holds its agent, `null` for a line that would run outside every guard, where its agent has to
   * ask for it as an ordinary command first.
   */
  async #mergeOf(
    turn: Turn,
    command: string,
    concerns: readonly Concern[],
    folder: string | null,
    shell: Dialect,
    isHeld: boolean | null = null,
  ): Promise<Merged | null> {
    if (!this.#merges || !concerns.some(({ title }) => MERGES.has(title))) return null
    const line = withoutShell(command)
    // What they let the task do from their list is their own answer, once (let-do.ts), and of nothing else.
    const dialect = dialectOf(command, shell)
    if (this.#letDo?.hasLet(turn.chatId, line, folder)) return this.#merges.asLet(line, dialect)
    const merged = await this.#merges.instead(turn, line, { folder, dialect })
    if (!merged || 'told' in merged || merged.holds || isHeld === null) return merged
    const access = (await this.#access?.look(turn, line, { folder, dialect, isHeld, left: merged.aside })) ?? null
    if (access === null) return merged
    if ('goes' in access) return null
    return 'told' in access ? access : { aside: access.why }
  }

  /**
   * What a command line does, the most severe first, so that what was allowed before never lets another part pass: what
   * goes without a question is in `passes`, which `#passed` writes down once the line may run, and the rest is `open`,
   * for one question about the first, which names the others in `also`. Never two for one line. With full permission
   * `fate` is what becomes of what the user has not allowed before, and `open` is only what does not simply run.
   */
  #judge(
    turn: Turn,
    command: string,
    concerns: readonly Concern[],
    {
      run = null,
      unreadRuns = false,
      held = null,
      unmerged = null,
      folder = null,
      dialect = 'sh',
      isGiven = false,
      read = null,
      each = [],
    }: Judging = {},
  ): Line {
    const detail = withoutShell(command)
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    const passes = new Map<Concern, Pass>()
    const left: Concern[] = []
    // What they keep for themselves nothing that they allowed before lets go, like Full access (stays-yours.ts).
    const about = { line: detail, folder, held: held === true, dialect }
    const stays = staysInLine(this.#store, turn.chatId, concerns, about)
    for (const concern of concerns) {
      const byRead = read?.get(concern)
      // What Vecdo only could not tell is no deploy that they keep, once who read all of it found none.
      const isNone = concern.untold === true && byRead !== undefined
      const isKept = stays.has(concern) && !isNone
      if (isKept || each.includes(concern) || (unmerged !== null && MERGES.has(concern.title))) {
        left.push(concern)
        continue
      }
      const { category, title, own, unread, rule = detail } = concern
      if (byRead) passes.set(concern, { concern, by: byRead })
      else if (concern.told) passes.set(concern, { concern, by: 'here' })
      else if (isGiven) passes.set(concern, { concern, by: 'task', given: { by: 'task' }, unread: true })
      else if (!this.#asks(concern) || (run === 'code' && own)) passes.set(concern, { concern, by: 'settings' })
      else if (unreadRuns && unread) passes.set(concern, { concern, by: 'guard', unread })
      else {
        const given = this.#given(turn, { category, title, detail, own, unread }, rule, before)
        if (given) passes.set(concern, { concern, by: PASSED_BY[given.by], given, unread })
        else left.push(concern)
      }
    }
    const fate = held === null || left.length === 0 ? null : fateOfLine(left, held)
    const open = left.filter((concern) => {
      const itself = fate && fateOf(concern, held === true)
      if (itself?.does !== 'runs') return true
      passes.set(concern, { concern, by: 'fullPermission', unread: itself.unread })
      return false
    })
    const [first, ...rest] = open
    // The same question, not everything of its kind: allowing a push does not allow merging a pull request.
    const also = distinct(
      rest
        .filter(({ category, title }) => category !== first?.category || title !== first?.title)
        .map(({ category, title }) => ({ category, title })),
    )
    return {
      ...{
        changes: concerns.find((concern) => !FOUND_NONE.has(read?.get(concern) ?? '')) ?? null,
        open,
        also,
        detail,
        fate,
        stays,
        unreadRuns: unreadRuns || isGiven,
        full: held !== null,
      },
      own: run === 'code' && concerns.some((concern) => concern.own && this.#asks(concern)),
      passes: concerns.flatMap((concern) => passes.get(concern) ?? []),
    }
  }

  /**
   * Once a line may run: writes down what of it went without a question (`Store.pass`), and says so in the chat, with
   * full permission as `passed`, which clients list at the end of the turn, and else as before. A line of which nobody
   * was asked is one row, of the most severe thing that it does. Beside a question (`asked`) each part is one that needed
   * none, by its own words: the question has all of the line already. `backup`: what Vecdo kept of it first.
   *
   * Gives what the chat says once the line has run well: data on this computer that the project makes again, like a
   * database on localhost, goes without a question, as the owner decided on 2026-12-10, and the chat says what went and
   * how to make it again.
   */
  #passed(
    turn: Turn,
    line: Line,
    about: { asked: boolean; folder: string | null; backup: Backup | null; words?: SaidSo | undefined },
  ): string[] {
    const { passes, open, detail, full, own, unreadRuns } = line
    const { asked, folder, backup, words } = about
    const hidden = (what: string) => this.#hidden(turn, what, IN_SHELL)
    const texts = new Set<string>()
    /** What the chat says of an answer that let something pass, once for the same words. */
    const noticeFor = ({ concern, given }: Pass): TurnEvent[] => {
      const what = asked ? (concern.rule ?? concern.title.replace(/\?$/, '')) : detail
      const text = given ? noticeOf(given, hidden(what)) : null
      if (!text || texts.has(text)) return []
      texts.add(text)
      return [{ type: 'notice', text }]
    }
    const write = ({ concern, by, unread }: Pass, what: string, said: TurnEvent[]) => {
      const { category, title } = concern
      const row = { category, title, detail: hidden(what), by, folder, backupId: backup?.id ?? null, ...inLog(words) }
      const [first = null, ...more] = full ? ['passed' as const] : said
      this.#store.pass(turn, { ...row, ...(unread ? { unread } : {}) }, first)
      for (const event of more) if (event !== 'passed') this.#store.append(turn, event)
    }
    if (asked) {
      // Not what Vecdo could not read, nor what they do not want to be asked about: they saw all of the line.
      const parts = passes.filter(({ by }) => by !== 'guard' && by !== 'settings' && by !== 'read')
      const named = distinct(parts.map((pass) => ({ ...pass.concern, by: pass.by, pass })))
      for (const { pass, rule, title } of named) write(pass, rule ?? title.replace(/\?$/, ''), noticeFor(pass))
    } else {
      // What was kept of it, or is not there, passes by that, and is what the line does first of all.
      const by = words !== undefined ? 'words' : full ? 'fullPermission' : 'kept'
      const kept = open.map((concern): Pass => ({ concern, by }))
      // What was a doubt until it was read says nothing of the line beside what is let go here, or was before.
      const isLet = kept.length > 0 || passes.some(({ given }) => given)
      const others = isLet ? passes.filter((pass) => pass.by !== 'read') : passes
      const [worst] = bySeverity([...kept, ...others].map((pass) => ({ ...pass, category: pass.concern.category })))
      const unread = passes.some((pass) => pass.unread) || undefined
      const said: TurnEvent[] = own
        ? [
            {
              type: 'notice',
              text: `The automation changes code on its own branch, so nobody was asked: ${hidden(detail)}`,
            },
          ]
        : []
      said.push(...passes.flatMap(noticeFor))
      // For the list at the end of the turn. Not a line that the user was asked about: they saw all of it.
      if (kept.length === 0 && passes.some((pass) => pass.unread)) {
        const shown = detail.length > LONGEST_LISTED ? `${detail.slice(0, LONGEST_LISTED)}…` : detail
        said.push({ type: 'unread.ran', command: hidden(shown), guarded: unreadRuns })
      }
      if (worst) write({ ...worst, unread }, detail, said)
    }
    return toldOf(passes).filter((text) => !texts.has(text))
  }

  /**
   * What a command line does, the most severe first: as the policy reads it, and with what Vecdo looks at itself, like
   * what deleting a worktree would lose (`worktreeRemoval`).
   */
  async #concernsOf(
    turn: Turn,
    command: string,
    workspace: string | readonly string[],
    folder: string | null | undefined,
    shell: Dialect,
    unguarded = false,
  ): Promise<{ concerns: Concern[]; taken: Taken[]; reached: Reached[] }> {
    const { found: read, reached: inVecdo } = this.#read(turn.chatId, command, workspace, folder, shell, unguarded)
    const { computer } = this.#store.getProject(this.#store.projectOf(turn.chatId))
    const { judged: byPolicy, starts, ...databases } = read
    // Which repositories are of the project, and what is main there, its settings say and no policy for a line.
    const judged = byPolicy.map((concern) => {
      const { pushes, ...rest } = concern
      const is = pushes ? this.#words?.pushOf(turn.chatId, pushes, !unguarded) : null
      return is === 'own' ? { ...rest, ...PUSHES_OWN } : is === 'apart' ? { ...concern, apart: true as const } : concern
    })
    const more = this.#more(turn, command, workspace, folder ?? undefined, shell, { unguarded, judged, starts })
    const concerns = [...judged, ...more]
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

  /**
   * With full permission nobody sees what a line does, so what the policy does not know, like a tool of a service, is
   * looked for as well (full-permission-lines.ts). While agents ask, only what the user keeps for themselves is: that has
   * to hold in every way to do it.
   */
  #more(
    turn: Turn,
    command: string,
    folders: string | readonly string[],
    folder: string | undefined,
    shell: Dialect,
    { unguarded, judged, starts }: { unguarded: boolean; judged: readonly Concern[]; starts: readonly string[] },
  ): Concern[] {
    const isFull = this.#store.fullPermissionIn(turn.chatId)
    if (!isFull && !keepsAny(this.#store)) return []
    const { access } = this.#store.getProject(this.#store.projectOf(turn.chatId))
    const held = access !== 'full' && !unguarded
    const asked = judged.filter(({ told }) => !told)
    // The same command counts once: a rule of the user about `fly deploy` is about all that it does. Its words stand in
    // the one with their quotes and in the other without them.
    const theirs = asked.filter((concern) => theirsOf(fateOf(concern, held)))
    const words = (rule: string) => `${rule.replace(/['"\\]/g, '')} `
    const isAsked = ({ title, category, rule = '' }: Concern) =>
      asked.some((one) => one.title === title) ||
      theirs.some((one) => one.category === category && one.rule && words(rule).startsWith(words(one.rule)))
    const more = moreIn(command, { folders, folder, held, starts }, shell).filter((concern) => !isAsked(concern))
    if (isFull) return more
    const [line, dialect] = [withoutShell(command), dialectOf(command, shell)]
    const about = { line, folder: placeIn(folders, folder), held, dialect }
    const stays = staysInLine(this.#store, turn.chatId, [...judged, ...more], about)
    return more.filter((concern) => stays.has(concern))
  }

  /** What the policy reads in a command line of a chat, with the databases that it takes and whether it wants files of Vecdo. */
  #read(
    chatId: string,
    command: string,
    workspace: string | readonly string[],
    folder: string | null | undefined,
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
   * when the server is not trusted. Then `trust` offers to believe the server from now on. `onPhone`: what a phone of the
   * user is told of it, which has to be said each time, so that nobody forgets it. `fate`: what becomes of it with full
   * permission. `alsoFull`: asked also in a project with Full access, which answers everything else of this kind.
   * `reach`: what the engine knows of what it changes, by which Vecdo Bot may allow it for the user; without it, only the
   * user does. `exact` and `cut`: what its words do not say, see `Teaches`. `whole`: the tool and all that it was given,
   * for the log of what was done.
   */
  async allowTool(
    turn: Turn,
    title: string,
    detail: string,
    trust: { server: string; trust: () => void } | null,
    { onPhone, alsoFull = false, ...more }: { onPhone: OnPhone } & Pick<Asking, 'exact' | 'cut'> & Reaching,
  ): Promise<Permission> {
    const extra = trust && {
      label: trustLabel(trust.server),
      description:
        'Believe what it says about its tools: those it marks as only reading run without asking from now on.',
      chosen: trust.trust,
    }
    const asked = { category: 'tool' as const, title, detail, about: null, onPhone }
    const allowed = await this.#allow(turn, asked, { extra, alsoFull, ...more })
    if (allowed.allowed) this.#lines?.changes(turn.id)
    return allowed
  }

  /**
   * Asks before an agent uses a site in the browser of its task, which has the sign-ins of the user: once, for the task,
   * or for good in the project. `detail` says what it wants to do there first, and `reach` whether that only looks.
   * `byBot`: Vecdo Bot allowed it, which counts for looking alone. `watched`: nobody did, only full permission lets the
   * agent use it, so what it presses there is looked at by itself (`allowPress`).
   */
  async allowSite(
    turn: Turn,
    site: string,
    detail: string,
    reach: Judged,
  ): Promise<Permission & { byBot?: boolean; watched?: boolean }> {
    const title = `Use ${site} in the browser`
    const covers = `everything agents do on ${site} in the browser`
    const id = randomUUID()
    const consequence = 'Its agent may then use this site until its answer ends, with your sign-ins there.'
    // Where a page sent the browser nobody wrote, and an address may name the user, like "?login_hint=".
    const onPhone = { title, consequence, rest: 'Your computer says which page and for what.' }
    const decision = { category: 'tool' as const, title, detail, about: null, consequence, onPhone }
    const allowed = await this.#allow(turn, decision, { covering: covers, reach, id, fate: OF_VECDO })
    const watched = allowed.allowed && allowed.by === 'fullPermission'
    return { ...allowed, byBot: this.#store.findDecision(id)?.byBot === true, watched }
  }

  /**
   * Before an agent presses something on a site that only full permission lets it use, where the user is signed in: a
   * button that says itself what nobody takes back, like "Merge pull request", is theirs, as the same is as a command.
   * `says`: all that it says of itself, like its text and its name, which are one press together: each is judged, and the
   * most that one of them does counts. What is let through stands in the log as every step does, once. `allowed`: the
   * user lets it use the site, so that only what they keep for themselves is theirs (stays-yours.ts).
   */
  async allowPress(
    turn: Turn,
    site: string,
    url: string,
    says: readonly string[],
    allowed = false,
  ): Promise<Permission> {
    const theirs = says.flatMap((words) => theirsOf(pressFate(words)) ?? [])
    const words = says.map(nameWithHiddenShown).filter(Boolean).join(' · ')
    const title = words ? `Press "${words}" on ${site}` : `Press a button without words on ${site}`
    const kinds = theirs.map(({ kind }) => kind)
    const kept = staysOfKinds(kinds, title)
    if (allowed && staysTheirs(this.#store, turn.chatId, kept, { text: `${title}\n${url}` }) === null) {
      return { allowed: true }
    }
    // A page where they are signed in may write a name, an address or a price on its button.
    const onPhone = {
      title: `An agent wants to press something on ${site}`,
      rest: 'Your computer says what and where.',
    }
    const decision = { category: 'tool' as const, title, detail: url, about: null, onPhone }
    return this.#allow(turn, decision, { reach: SITE_ACTS, fate: theirs[0] ?? OF_VECDO, kinds })
  }

  /**
   * Asks before a command that the data guard blocked runs outside it: once, or with Full access for the whole project
   * from now on, where it does not have that yet, like a project in which Vecdo Bot leads the task. The user answers it,
   * like every permission, never the Decider or the time, or Vecdo Bot in their place, after the independent check: then
   * it runs in the minimum guard (`minimum`). With full permission it runs there without a question once Vecdo has kept
   * what it takes away, and all else is left out: it could change the user's own files, and no Undo would bring them
   * back. So is all of it where there is no such guard, where the task read text from outside, and for what that guard
   * keeps closed as well, like Docker, as its agent says (`noGuard`) or the line itself. What the user lets it do then
   * runs without a guard. `tries`: how it
   * ended in the guard, which the question tells, or what its agent does first instead, so that nobody is asked
   * (tried.ts). `asks`: more is asked of its line than the guard.
   */
  async outsideGuard(
    turn: Turn,
    command: string,
    why: string,
    workspace: readonly string[],
    noGuard = false,
    tries: (asks: boolean) => string | TriedInGuard | null = () => null,
    isThere = this.whileThere(turn),
  ): Promise<Outside | { refused: string }> {
    const stops = stopsTooMuch(command)
    if (stops) return { refused: stops }
    const since = Date.now()
    const project = this.#store.getProject(this.#store.projectOf(turn.chatId))
    const { unguarded } = accessOf(this.#store, project.id, turn.chatId)
    // What else the line does that is asked comes into the same question: one for the line, and nothing hides behind it.
    // Before its scripts are read, so that none is written over unseen between the two.
    const namedFiles = filesNamed(command, workspace[0] ?? '')
    const { concerns, taken, reached } = await this.#concernsOf(turn, command, workspace, undefined, 'sh', true)
    // The engine merges outside every guard itself, so nothing has to run there for it.
    const merged = await this.#mergeOf(turn, command, concerns, null, 'sh')
    if (merged && 'told' in merged) return { refused: merged.told }
    // What is told or let go from here on nobody would hear or run, and the next run would get none of it (`runEnded`).
    this.#mustRun(turn, isThere)
    const { aside: unmerged = null, dropped } = merged ?? {}
    const full = this.#store.fullPermissionIn(turn.chatId)
    const line = this.#judge(turn, command, full ? concerns : concerns.map(asBefore), {
      ...{ held: full ? false : null, unmerged },
    })
    // Before anything runs outside or anybody is asked: it was tried in the guard, or its agent does that now.
    const tried = tries(line.open.length > 0)
    if (typeof tried === 'string') return { refused: tried }
    // What only lists what Docker or the Simulator has, the engine looks up itself: nothing of its agent runs outside for
    // it. But not what the user decided about already.
    const listing = line.open.length === 0 && !this.#store.isOutsideDecided(turn.chatId, command) && listingIn(command)
    if (listing) {
      this.#mustRun(turn)
      const row = { category: 'guard' as const, title: listing.title, detail: this.#hidden(turn, command, IN_SHELL) }
      this.#store.pass(turn, { ...row, by: 'here' }, full ? 'passed' : null)
      return { ran: 'once', minimum: false, listing: listing.command, told: [], used: [] }
    }
    const outside = outsideTold(this.#store.outsideOf(turn.chatId))
    const closed = full && (noGuard || closedInEveryGuard(command))
    const ofLine = line.fate && theirsOf(line.fate)
    const kept = line.fate?.does === 'kept'
    const only = kept && onlyTakes(command, workspace) !== null
    const ofGuard = outsideFate({ unguarded, minimum: this.#minimum(), outside, kept, only, noGuard: closed })
    // What the line itself does says more than where it would run.
    const ofIt = ofLine ? withReason(ofLine, line.open[0], line.stays, unmerged) : theirsOf(ofGuard)
    let theirs = full ? ofIt : null
    if (full && !theirs) {
      const isDecided = this.#store.isOutsideDecided(turn.chatId, command)
      const ran = isDecided
        ? critical('outside')
        : await this.#runsOutside(turn, command, workspace, line, { taken, reached, isThere })
      if ('told' in ran) return { ran: 'once', minimum: true, noHooks: ran.folder, told: ran.told, used: ran.used }
      theirs = ran
    }
    const itsWhy = theirs?.why ?? ''
    const ran = theirs && ranOf(command, line.open)
    if (theirs && ran) theirs = withWarns(theirs, ran.told)
    // What the user asked for in their own words is done there too, unless no guard at all would hold it.
    if (theirs) {
      // What it runs from a script may be written over while their words are looked at, like by a program of its agent,
      // also one in which nothing was to be asked about: that gives no concern by which it could be told.
      const isOther = async () =>
        namedFiles !== filesNamed(command, workspace[0] ?? '') ||
        !isSameRun(concerns, (await this.#concernsOf(turn, command, workspace, undefined, 'sh', true)).concerns)
      const about = { theirs, unmerged, taken, reached, isOther, isThere }
      const asked = unguarded || closed ? null : await this.#outsideByWords(turn, command, workspace, line, about)
      if (asked && 'told' in asked) return asked
      const itself = doneBy(theirs)
      theirs = asked
        ? { ...theirs, why: asked.instead ? asked.why : `${theirs.why} ${asked.why}`.trim(), by: asked.by }
        : { ...theirs, by: itself === 'words' ? 'terminal' : itself }
    }
    const also = distinct(line.open.map(({ category, title }) => ({ category, title })))
    const fullAccess = {
      label: FULL_ACCESS,
      description: `Every agent of ${project.name} works without the data guard and without the usual questions, as in your own terminal. Deleting data, rewriting the history of git, spending money and showing passwords, keys or tokens are still asked. You can change it in the settings of the project.`,
    }
    const options: DecisionOption[] = [
      { label: PERMISSION.once, description: 'Only this command runs outside the guard, as you.' },
      ...(project.access === 'full' ? [] : [fullAccess]),
      { label: PERMISSION.no, description: null },
    ]
    const decision = {
      category: 'guard' as const,
      title: OUTSIDE,
      detail: this.#hidden(turn, command, IN_SHELL),
      about: this.#hidden(turn, why, IN_WORDS),
      also: this.#hidden(turn, also, IN_SHELL),
      // What Full access grants, which the app signs with that answer.
      lasting: { [FULL_ACCESS]: [accessSubject(project.id)] },
    }
    const id = randomUUID()
    const parts: Part[] = [
      { category: 'guard', unguarded: unguarded || closed, why: theirs?.why },
      ...line.open.map((concern) => {
        const itself = full ? theirsOf(fateOf(concern, false)) : null
        const way = full ? itself?.way : wayOf(concern, line.open.length)
        const kept = line.stays.get(concern)
        const why = kept ?? (MERGES.has(concern.title) ? unmerged : null) ?? itself?.why
        return {
          category: concern.category,
          own: concern.own,
          way,
          why: why && theirs ? `${why}${addedTo(itsWhy, theirs)}` : (why ?? theirs?.why),
          stays: kept,
        }
      }),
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
    const lesson = { asked, folder: null, tried, dropped }
    if (goes) this.#taken.set(id, { goes, taking })
    try {
      if (!isThere()) throw new TurnEnded()
      const answer = await this.#wait(turn, { ...decision, options, multiple: false }, parts, id, lesson, theirs)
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
        const databases = await this.#keepDatabases(turn, line.detail, taken, proven ? goes : undefined)
        const backup = proven ?? databases.first
        const told = databases.tell(this.#passed(turn, line, { asked: true, folder: null, backup }))
        const used = this.#store.usedSince({ chatId: turn.chatId, detail, folder: null }, since, category)
        return { ran, told, used, minimum: byBot }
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
      if (error instanceof JudgedAgain) return this.outsideGuard(turn, command, why, workspace, noGuard, tries, isThere)
      throw error
    } finally {
      this.#taken.delete(id)
      this.#keeping.delete(id)
    }
  }

  /**
   * With full permission: a command that the data guard blocked runs outside it, in the minimum guard, once what it takes
   * away is kept (`outsideFate`). Gives what the chat says after it with the folder in which its one program works, or
   * why it stays the user's.
   */
  async #runsOutside(
    turn: Turn,
    command: string,
    workspace: readonly string[],
    line: Line,
    { taken, reached, isThere, words }: { taken: Taken[]; reached: Reached[]; isThere: () => boolean; words?: SaidSo },
  ): Promise<{ told: string[]; folder: string; used: string[] } | IsTheirs> {
    const goes = line.open[0]?.goes
    const backups = this.#backups
    if (!goes || !backups || !PASSES_HERE) return critical('unkept', PASSES_HERE ? undefined : NOT_KEPT_HERE)
    const made = await this.#keepSilently(turn, backups, goes, this.#taking(turn, null, line.detail))
    if (!('backup' in made) && !('nothing' in made))
      return critical('unkept', 'asked' in made ? made.asked : `${sentence(made.why)}.`)
    const kept = 'backup' in made ? made.backup : null
    // Once more, because to keep it takes a while, in which a hook may have come into its repository.
    const folder = onlyTakes(command, workspace)
    if (folder === null) {
      if ('backup' in made && !made.again) await backups.drop(made.backup.id)
      return critical('outside', STARTS_MORE)
    }
    await this.#local?.before(turn.chatId, reached, taken)
    const databases = await this.#keepDatabases(turn, line.detail, taken, goes)
    this.#mustRun(turn, isThere)
    if (kept) this.#kept(turn, kept, false)
    // One row for the whole line, of the question that it would have been: where it runs.
    const by = words === undefined ? 'fullPermission' : 'words'
    const outside: Pass = { concern: { category: 'guard', title: OUTSIDE }, by, unread: undefined }
    const about = { asked: false, folder: null, backup: kept ?? databases.first, words }
    this.#passed(turn, { ...line, open: [], passes: [outside] }, about)
    return { told: databases.tell(toldOf(line.passes)), folder, used: this.#goesOutside(turn, command) }
  }

  /** What was left out of this line runs outside the guard now: their ids, for how that ends (`Store.endAside`). */
  #goesOutside({ chatId }: Turn, command: string): string[] {
    const now = Date.now()
    this.#store.settleRun(chatId, command, null, true)
    return this.#store.usedSince({ chatId, detail: command, folder: null }, now, 'guard')
  }

  /**
   * What the user asked for in their own words runs outside the data guard too, as they asked on 2026-12-28, also when
   * its agent read text from outside: exactly that, and never what no guard would hold. A line that only copies
   * (copies.ts) runs in the data guard with nothing more open than what it writes, once Vecdo has kept what it writes
   * over; one that only takes away what Vecdo keeps runs as it does without such a text; and of all else only words that
   * have the very command count, because nobody can tell what it changes there. `why`: it is not done, for them, and
   * `instead` when that says more than why it is asked at all, with what gets it done (`by`). `null`: their words have
   * no say here.
   */
  async #outsideByWords(
    turn: Turn,
    command: string,
    workspace: readonly string[],
    line: Line,
    {
      theirs,
      unmerged,
      taken,
      reached,
      isOther,
      isThere,
    }: {
      theirs: IsTheirs
      unmerged: string | null
      taken: Taken[]
      reached: Reached[]
      isOther: () => Promise<boolean>
      isThere: () => boolean
    },
  ): Promise<Outside | { why: string; instead?: true; by: DoneBy } | null> {
    const { detail, open, fate } = line
    const [words, backups] = [this.#words, this.#backups]
    if (!words || !backups || !this.#minimum() || !PASSES_HERE) return null
    if (!isWrittenOut(detail)) return { why: '', by: 'agent' }
    const look = () => copiesOf(detail, { folder: workspace[0] ?? '', own: workspace })
    const read = look()
    if (read && 'why' in read) return { why: read.why, instead: true, by: read.isTheirs ? 'terminal' : 'agent' }
    // What Vecdo cannot read nobody can ask for by the words of its line.
    if (!read && open.some(({ unread, still, later }) => unread || still || later)) return { why: '', by: 'agent' }
    const takes = fate?.does === 'kept' && onlyTakes(command, workspace) !== null
    const why = read ? COPIES_OUT : theirs.why
    const stays = keptIn(line)
    const ran = ranOf(command, open)
    if (ran.isMore) return { why: '', by: 'agent' }
    const about = { ...{ line: detail, folder: null, unmerged, backup: null }, stays, ran }
    const step = stepOf(open, false, { ...theirs, why }, about)
    if (!step) return { why: '', by: doneByOf(theirs, null, open) }
    // Only of an ordinary command Vecdo asks GitHub what exactly goes in, and what agents may do after it (`permit`).
    if (step.kinds.includes('main') || open.some(({ title }) => MERGES.has(title)))
      return { why: INTO_MAIN, by: 'agent' }
    const beyond = read ?? (takes ? { goes: [], takes: [], runs: null } : ('exactly' as const))
    const kinds: Critical[] = [...step.kinds.filter((kind) => !takes || kind !== 'unkept'), 'outside']
    const asked = await words.ask(turn, {
      ...step,
      kinds,
      titles: [...step.titles, read ? 'Copy files out of the folder of the task' : OUTSIDE],
      title: OUTSIDE,
      facts: [...(step.facts ?? []), read ? copiesInWords(read) : takes ? KEPT_FIRST : ONLY_MINIMUM],
      outside: beyond,
      isThere,
    })
    const by = mayGo({ kinds, outside: beyond }) ? 'words' : doneByOf(theirs, { ...step, kinds }, open)
    if (!asked) return { why: read ? why : '', by, ...(read ? { instead: true } : {}) }
    if ('why' in asked) return { why: read ? `${why} ${asked.why}` : asked.why, by, ...(read ? { instead: true } : {}) }
    if (takes) {
      const ran = await this.#runsOutside(turn, command, workspace, line, { taken, reached, isThere, words: asked })
      if ('told' in ran) return { ran: 'once', minimum: true, noHooks: ran.folder, told: ran.told, used: ran.used }
      words.goesNot(turn, detail, isThere)
      return { why: ran.why, by: 'terminal' }
    }
    const taking = this.#taking(turn, null, detail)
    const goes: Goes | undefined = read
      ? { kind: 'files', paths: [...read.over], made: [...read.made], anywhere: true }
      : open.length === 1
        ? open[0]?.goes
        : undefined
    const made = goes ? await backups.keep(goes, taking) : null
    if (made && !('backup' in made) && !('nothing' in made)) {
      words.goesNot(turn, detail, isThere)
      return {
        ...{ why: `Vecdo could not keep first what it writes over: ${sentence(made.why)}.`, instead: true },
        by: 'terminal',
      }
    }
    const kept = made && 'backup' in made ? made : null
    // Once more, because all of this takes a while, in which another file or a link may have come there.
    const now = read && look()
    if (read && !(now && 'files' in now && sameCopies(read, now))) {
      if (kept && !kept.again) await backups.drop(kept.backup.id)
      words.goesNot(turn, detail, isThere)
      return { why: 'What is there changed while Vecdo looked at it, so nothing was copied.', instead: true, by }
    }
    this.#mustRun(turn, isThere)
    await this.#local?.before(turn.chatId, reached, taken)
    const databases = await this.#keepDatabases(turn, detail, taken, goes)
    // As late as it can be, because a database takes long to keep.
    if (await isOther()) {
      if (kept && !kept.again) await backups.drop(kept.backup.id)
      words.goesNot(turn, detail, isThere)
      return { why: CHANGED_SCRIPT, by }
    }
    this.#mustRun(turn, isThere)
    if (kept) this.#kept(turn, kept.backup, false)
    const outside: Pass = { concern: { category: 'guard', title: OUTSIDE }, by: 'words', unread: undefined }
    const row = { asked: false, folder: null, backup: kept?.backup ?? databases.first, words: asked }
    this.#passed(turn, { ...line, open: [], passes: [outside] }, row)
    const opens = read ? [...read.over, ...read.made] : undefined
    const used = this.#goesOutside(turn, command)
    return { ran: 'once', minimum: true, told: databases.tell(toldOf(line.passes)), used, opens }
  }

  /**
   * A turn that ended while something was made ready, like after Stop, does nothing any more. `isThere`: nor is anything
   * done for a run of its agent that is gone, because nobody would hear of it, and the next one asks for it again.
   */
  #mustRun(turn: Turn, isThere = () => true): void {
    if (!isThere() || this.#store.findTurn(turn.id)?.status !== 'running') throw new TurnEnded()
  }

  /**
   * Asks before Vecdo moves files and folders to the Trash for an agent, each with its size as Vecdo measured it, as the
   * owner decided on 2026-12-10. Asked every time, like deleting data, and only the user answers it. With full permission
   * they go there without a question, because they can be put back, unless the task read text from outside.
   */
  async moveToTrash(
    turn: Turn,
    items: TrashItem[],
    why: string,
    home?: string,
    isThere = this.whileThere(turn),
  ): Promise<{ chosen: string[]; used?: string[] } | { refused: string }> {
    const total = totalOf(items)
    const count = items.length === 1 ? 'one item' : `${items.length} items`
    const options: DecisionOption[] = [
      {
        label: PERMISSION.once,
        description: `They go to the ${TRASH}, from where they can be put back until it is emptied.`,
      },
      { label: PERMISSION.no, description: null },
    ]
    const title = `Move ${count} to the ${TRASH}?${total === null ? '' : ` ${bytesInWords(total)}`}`
    const largestFirst = [...items].sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1))
    const detail = trashLines(largestFirst, home)
    const full = this.#store.fullPermissionIn(turn.chatId)
    let theirs = full ? theirsOf(trashFate(outsideTold(this.#store.outsideOf(turn.chatId)))) : null
    const paths = items.map(({ path }) => path)
    const asked =
      theirs &&
      (await this.#words?.ask(turn, {
        ...{ line: detail, titles: [title], title },
        facts: [`They go to the ${TRASH}, from where they can be put back.`],
        ...{ kinds: ['outside'], outside: { goes: [], takes: paths, runs: null }, isThere },
      }))
    const words = asked && 'words' in asked ? asked : undefined
    if (full && (!theirs || words !== undefined)) {
      // Measuring takes a while, and what the user stopped meanwhile moves nothing.
      this.#mustRun(turn, isThere)
      const by = words === undefined ? 'fullPermission' : 'words'
      this.#store.pass(turn, { category: 'data', title, detail, by, ...inLog(words) }, 'passed')
      const now = Date.now()
      this.#store.settleRun(turn.chatId, detail, null)
      return { chosen: paths, used: this.#store.usedSince({ chatId: turn.chatId, detail, folder: null }, now, 'data') }
    }
    if (theirs)
      theirs = { ...theirs, why: [theirs.why, asked && 'why' in asked && asked.why].filter(Boolean).join(' ') }
    if (theirs) theirs = { ...theirs, by: 'words' }
    const decision = { category: 'data' as const, title, detail, about: aboutOf(why), trash: largestFirst }
    // A phone is told all of it, as of a command: the paths are those that the agent named.
    const question = { ...decision, options, multiple: false, onPhone: 'same' as const }
    const id = randomUUID()
    const parts: Part[] = [{ category: 'data', why: theirs?.why }]
    if (!isThere()) throw new TurnEnded()
    const answer = await orJudgedAgain(this.#wait(turn, question, parts, id, null, theirs))
    if (answer === null) return this.moveToTrash(turn, items, why, home, isThere)
    const chosen = trashChosen(answer, items)
    if (chosen) return { chosen }
    const after = 'Do not delete them in another way.'
    return { refused: this.#refusal(id, answer, `let these go to the ${TRASH}`, after) }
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
   * The refusal of a command. What was set aside or left out, or shall be done in another way, shows as that and not as a
   * failure.
   */
  #refused(id: string, message: string): Permission {
    const { bot, aside, way } = this.#store.getDecision(id)
    if (bot?.way ?? way) return { allowed: false, message, instead: 'way' }
    const stands = !aside ? null : this.#store.isOnList(id) ? 'aside' : this.#store.isLeftOut(id) ? 'left' : null
    return { allowed: false, message, ...(stands ? { instead: stands } : {}) }
  }

  /**
   * What an agent does instead while the user is not asked: the same in another way, or all the rest, because this is set
   * aside for them. `null` where somebody decided it.
   */
  #insteadOf(id: string, others = ''): string | null {
    const { chatId, bot, aside, authority, way, title } = this.#store.getDecision(id)
    // Without the bot, only full permission sets something aside.
    const full = bot === null || this.#store.fullPermissionIn(chatId)
    // Its other parts are said there already, each in a line of its own.
    const other = bot?.way ?? way
    if (other) return wayWords(other, full, title)
    // Decided by the user, who was asked when its task came to it once more.
    if (!aside || (aside.state !== 'open' && aside.state !== 'left' && aside.state !== 'same')) return null
    const left = this.#store.isLeftOut(id)
    if (!left && !this.#store.isOnList(id)) return `${DROPPED_WORDS}${others}`
    // It could have been the bot's, and nobody has decided it: once more, never again and again.
    const again = aside.state !== 'same' && this.#store.ledByBot(chatId) && isUndecided({ bot, authority })
    return `${left ? leftOutWords(again, this.#store.fullPermissionIn(chatId)) : asideWords(again)}${others}`
  }

  /**
   * What happens to a command of a turn of which Vecdo only cannot read a script or a program first (`Concern.unread`),
   * as the owner decided on 2026-12-23. `runs`: in the data guard, which holds it, without a question, and the chat lists
   * it at the end of the turn. `forTask`: asked, and the answer may count for the whole task: with Full access, where
   * nothing holds it, and where the user wants to be asked. `asked`: every time, as before: in a chat of This computer,
   * where agents may ask to change what is the user's, and in a task that Vecdo Bot leads, which answers first. With full
   * permission `asked` runs too (`fateOf`), but what is allowed already counts first.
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
   * project, or by full permission, but for what stays theirs then (`fate`). The tool counts, not its arguments, which
   * differ every time.
   */
  async #allow(
    turn: Turn,
    decision: Pick<Decision, 'title' | 'detail' | 'about'> & {
      category: 'tool'
      consequence?: string
      onPhone: OnPhone
    },
    how: Pick<Asking, 'extra' | 'covering' | 'id' | 'exact' | 'cut'> & Reaching,
    isThere = this.whileThere(turn),
  ): Promise<Permission & { by?: PassedBy }> {
    const { alsoFull = false, spends = false, reach, fate, kinds = [], whole, ...asking } = how
    const { category, title, detail } = decision
    const since = Date.now()
    const before = this.#store.listDecisions({ status: 'answered', chatId: turn.chatId })
    // While they are not asked, only the engine merges (own-merges.ts), whatever they let this tool do before.
    const merges = this.#store.withoutAsking(turn.chatId) && mergesByTool(title)
    const line = `${title}\n${whole ?? detail ?? ''}`.trim()
    // What they keep for themselves nothing that they allowed before lets go, as with a command (stays-yours.ts).
    const own = theirsOf(fate)?.kind
    const does = [...(own ? [own] : []), ...(mergesByTool(title) ? ['main' as const] : []), ...kinds]
    const isOne = staysOfKinds(does, line)
    const stays = staysTheirs(this.#store, turn.chatId, isOne, { text: line })
    const given = merges || stays ? null : this.#given(turn, decision, null, before, { alsoFull, spends })
    const full = this.#store.fullPermissionIn(turn.chatId)
    let theirs = full ? (theirsOf(fate) ?? (merges || stays ? critical('main') : null)) : null
    if (theirs && stays) theirs = keptByThem(theirs, stays)
    // As with a command: what they asked for in their own words is done.
    const facts = stays ? [`${stays} ${ONLY_THEIR_WORDS}`] : []
    const step: TheirStep | null =
      theirs && !given
        ? { line, kinds: [...new Set([theirs.kind, ...kinds])], titles: [title], title, facts, isThere }
        : null
    // And no agent gets more than it has by words that were written before anybody knew that this brings it in.
    const about = whole?.slice(whole.indexOf('\n') + 1) ?? detail ?? ''
    // Neither a tool nor a button says which commit it merges, so no words let it: gh does, in one line.
    const isMerge = step && (mergesByTool(title) || (kinds.includes('main') && MERGES_BY_BUTTON.test(title)))
    const merge = isMerge && this.#words?.may(turn, step) ? this.#theirMerges?.inFull(turn) : null
    if (merge && 'told' in merge) return { allowed: false, message: merge.told, instead: 'way' }
    const rights = step?.kinds.includes('main') ? await this.#widens?.ofTool(turn, about) : null
    const warns = rights ? [withoutNamed(rights)] : []
    const asked =
      merge ?? (step && (await this.#words?.ask(turn, rights ? { ...step, facts: [...facts, rights], warns } : step)))
    const words = asked && 'words' in asked ? asked : undefined
    // Nothing is let go or asked for a run that is gone, as with a command.
    if (!isThere()) throw new TurnEnded()
    if (theirs && words === undefined) theirs = withWarns(theirs, warns)
    if (theirs && step) theirs = { ...theirs, by: merge || how.cut ? 'agent' : doneByOf(theirs, step, []) }
    if (words !== undefined) this.#mustRun(turn)
    else if (asked && 'why' in asked && theirs) theirs = { ...theirs, why: `${theirs.why} ${asked.why}` }
    if (given || (full && (!theirs || words !== undefined))) {
      const by = given ? PASSED_BY[given.by] : words !== undefined ? 'words' : 'fullPermission'
      const all = (whole ?? detail) && this.#hidden(turn, whole ?? detail, IN_JSON)
      // A tool says what it is by its name; its arguments, like {} or a long JSON, say nothing to the user.
      const text = given && noticeOf(given, this.#hidden(turn, title, IN_SHELL))
      const said = full ? 'passed' : text ? { type: 'notice' as const, text } : null
      this.#store.pass(turn, { category, title, detail: all, by, ...inLog(words) }, said)
      this.#store.settleTool(turn.chatId, title, detail)
      const used = this.#store.usedSince({ chatId: turn.chatId, detail, folder: null }, since, category)
      return { allowed: true, by, ...(used.length > 0 ? { used } : {}) }
    }
    const parts = [{ category, tool: reach, why: theirs?.why, stays: stays ?? undefined }]
    const rules = [{ category, title, rule: null }]
    const consequence = [stays, decision.consequence].filter(Boolean).join(' ')
    const { onPhone } = decision
    const card = {
      ...{ ...decision, also: [], ...(consequence ? { consequence } : {}) },
      onPhone: stays ? keptOnPhone(onPhone === 'same' ? { ...decision } : onPhone, stays) : onPhone,
    }
    const permission = await orJudgedAgain(
      this.#ask(turn, card, rules, { ...asking, parts, theirs, stays: stays !== null }),
    )
    // Its id is that of the question that was taken back.
    if (!permission) return this.#allow(turn, decision, { ...how, id: undefined }, isThere)
    if (!permission.allowed) return permission
    const used = this.#store.usedSince({ chatId: turn.chatId, detail, folder: null }, since, category)
    return used.length > 0 ? { ...permission, used } : permission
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
    { alsoFull = false, spends = false }: Pick<Reaching, 'alsoFull' | 'spends'> = {},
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
    // Not one for some scripts alone, which counts for these by what they say (`#scriptsOf`).
    const offered = (earlier: Decision) =>
      earlier.options.some(({ label }) => label === PERMISSION.forTask) && !earlier.lasting?.[PERMISSION.forTask]
    if (permissions.some((earlier) => (!unread || offered(earlier)) && forTask(earlier))) return { by: 'task' }
    if (unread) return null
    // Showing a password, a key or a token is never let through by Full access or a bypass of all permissions, as the
    // review of #167 asked: only by an answer about it, for this task or always in this project.
    const secret = category === 'secret'
    // A project with Full access works as in the user's own terminal: only what can lose data is still asked, and money
    // has its own question, as the owner decided on 2026-12-09.
    if (!secret && !alsoFull && !spends && this.#store.getProject(projectId).access === 'full') return { by: 'full' }
    // The user bypassed all permissions in this task: only what can lose data is still asked, and money has its own
    // question. Also the answer of older versions, which said "Allow everything in this task". Only where it was offered:
    // the same words to another question, or in the user's own words where it was not offered, bypass nothing.
    const bypassed = (earlier: Decision) =>
      earlier.answer !== null &&
      BYPASS_ANSWERS.has(earlier.answer) &&
      earlier.options.some(({ label }) => BYPASS_ANSWERS.has(label)) &&
      proven(earlier)
    if (!secret && !spends && permissions.some(bypassed)) return { by: 'bypass' }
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
      Partial<Pick<Decision, 'backup' | 'consequence'>> & { onPhone: OnPhone | null },
    asked: readonly { category: Decision['category']; title: string; rule: string | null; unread?: true }[],
    { parts, afterRefusal = '', extra = null, covering = null, folder = null, id = randomUUID(), ...more }: Asking,
  ): Promise<Permission> {
    const { exact, cut, dropped, theirs = null, stays = false, scripts = null } = more
    const projectId = this.#store.projectOf(turn.chatId)
    // As the store has them, without a password or a key, before anything is made of them: so a rule of the project
    // never has one, and what the app signs for "Always" is exactly the rule that is kept.
    const place = decision.category === 'tool' ? IN_JSON : IN_SHELL
    decision = this.#hidden(turn, decision, place)
    asked = this.#store.quoted(turn.chatId, this.#hidden(turn, asked, place))
    // What can lose data is asked every time: only once, never for the task or for good.
    const canAlways = !stays && asked.every((each) => !ALWAYS_ASKED.has(each.category))
    // But what Vecdo only cannot read first may go for the whole task, once the user allowed that. Only of itself: with a
    // push in the same line, the answer would also be one about pushing.
    const onlyUnread = !stays && asked.every((each) => each.unread)
    // What they keep for themselves is asked each time, also in a script that they let run.
    const offer = stays ? null : (scripts?.offer ?? null)
    const canForTask = canAlways || onlyUnread || offer !== null
    // It is what the card starts with, unless the user wants to be asked each time.
    const oncePerTask = canForTask && !canAlways && !this.#store.getSettings().askBefore.unread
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
            ? { label, description: offer ?? UNREAD_FOR_TASK, ...(oncePerTask ? { recommended: true } : {}) }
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
    const lasting: NonNullable<Decision['lasting']> = canAlways ? { [PERMISSION.always]: rules } : {}
    if (scripts && offer !== null) lasting[PERMISSION.forTask] = scripts.grants
    const lesson = { asked, folder, exact, cut, dropped, scripts: scripts?.sources }
    const answer = await this.#wait(turn, { ...decision, options, multiple: false, lasting }, parts, id, lesson, theirs)
    // Vecdo Bot says once or no (authority.ts). Whatever else came in its name would allow nothing.
    if (this.#store.getDecision(id).byBot && answer !== PERMISSION.once) {
      return this.#refused(id, this.#refusal(id, answer, 'allow this', NOT_ANOTHER_WAY, afterRefusal))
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
    return this.#refused(id, this.#refusal(id, answer, 'allow this', NOT_ANOTHER_WAY, afterRefusal))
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
    // Only their yes lets the chat go on with full permission, and only once nothing else waits for one there: a no, and
    // what they have not decided, ask as before.
    if (by === 'user' && decision.category !== 'question' && allows(decision, answer)) {
      const { chatId } = decision
      const others = this.#store.listDecisions({ status: 'waiting', chatId })
      if (!others.some(({ category }) => category !== 'question') && !hasRefused(this.#store, chatId))
        this.#store.asksNoMore(chatId)
    }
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
      Partial<Pick<Decision, 'about' | 'trash' | 'also' | 'backup' | 'consequence' | 'lasting'>> & {
        onPhone?: OnPhone | null
      },
    /** All that it is about, by which the gate of Vecdo Bot tells what the bot may do about it. */
    parts: readonly Part[],
    id: string = randomUUID(),
    /** What it asks to allow, by which an answer of the user teaches something. `null`: nothing. */
    lesson:
      | (Pick<Lesson, 'asked' | 'folder'> &
          Pick<Asking, 'exact' | 'cut' | 'dropped'> & { tried?: TriedInGuard | null; scripts?: string[] | undefined })
      | null = null,
    /**
     * Why it is the user's also with full permission. This is the one place where such a permission does not wait for
     * them: in a task that they lead it is set aside here, and in one of Vecdo Bot by its gate (`Authority.asked`).
     */
    theirs: IsTheirs | null = null,
  ): Promise<string> {
    // Only the running turn can wait, as the store keeps it: what a turn waits for is dropped when it ends. A turn that
    // ended while this question was made ready, which may take a while, asks nothing. Checked in the same tick as the
    // question is stored, so that no end comes between.
    if (this.#store.findTurn(turn.id)?.status !== 'running') return Promise.reject(new TurnEnded())
    return new Promise((resolve, reject) => {
      // Kept with the question in the same moment, so that no app tells the user of what Vecdo Bot looks at first.
      const { chatId } = turn
      const authority = this.#gate?.judge(chatId, parts) ?? null
      const line = decision.detail ?? null
      const { asked, folder, exact, cut, tried, dropped, scripts } = lesson ?? { asked: [], folder: null }
      const learned = lesson && this.#gate?.teaches(chatId, { asked, folder, parts, line }, authority)
      const by = theirs ? { doneBy: doneBy(theirs) } : null
      const teaches: Teaches | null = learned
        ? {
            ...{ ...learned, folder },
            ...{ ...(exact ? { exact } : {}), ...(cut ? { cut } : {}) },
            ...{ ...(tried ? { tried } : {}), ...(dropped ? { dropped } : {}), ...(scripts ? { scripts } : {}), ...by },
          }
        : by && { parts: [], learns: null, ...by }
      // As the store has them, so that a command with a secret of the task is the same command again.
      const step = this.#store.quoted(chatId, { ...decision, detail: line })
      const aside = this.#letDo?.take({ ...step, chatId, teaches }) ?? null
      if (theirs && !aside && this.#setAside?.takes(chatId)) {
        resolve(this.#setAside.put(turn, { id, ...decision, authority, teaches }, theirs))
        return
      }
      this.#waiting.set(id, { turnId: turn.id, resolve, reject })
      const { category } = decision
      const bot = (!aside && authority && this.#gate?.begins({ chatId, category }, authority)) || null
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

/** Why something that Vecdo would keep first stays the user's on such a system. */
const NOT_KEPT_HERE = 'Vecdo keeps nothing first on this system yet, so no Undo brings it back.'

/** What an env file was kept before, as the settings and the Undo say it: "as it was before …". */
const BEFORE_TURN = 'the agent worked on this message'

/** What this needs of the gate of Vecdo Bot (authority.ts). */
type Gate = Pick<Authority, 'judge' | 'begins' | 'touched' | 'teaches' | 'answered' | 'asked' | 'asksBack' | 'runEnded'>

/** The question about a command that the data guard blocked. */
const OUTSIDE = 'Run outside the data guard'

/** Why a copy that Vecdo reads whole is the user's, and what it knows of a line outside the guard, for the check. */
const COPIES_OUT = 'It writes outside the folders of its task, which only your word lets it.'
const KEPT_FIRST = 'It only takes away what Vecdo keeps first, and an Undo brings that back.'
const ONLY_MINIMUM =
  'Vecdo cannot tell which files outside the folders of the task it changes, and keeps nothing of them first. It runs where the files of Vecdo and what starts programs stay closed, and nothing else.'

/** Why something stays the user's with full permission, `null` for what does not. */
const theirsOf = (fate: Fate): IsTheirs | null => (fate.does === 'critical' ? fate : null)

/**
 * What is the user's, for their own words: that a copy could be done in a way that needs nobody holds these up no more,
 * because nothing is hidden in it as it stands (`Concern.sends`). Its agent hears of that way all the same.
 */
function asItStands(theirs: IsTheirs, open: readonly Concern[]): IsTheirs {
  const { way: _, ...rest } = theirs
  return open.every(({ sends }) => sends !== undefined) ? rest : theirs
}

/**
 * A line of which something is only theirs, for their own words (their-words.ts). `null` where words are not enough:
 * when it can be done in a way that needs nobody, which its agent is told, when a part of it is not written out, and when
 * it goes around what protects the main branch of the repository.
 */
function stepOf(
  open: readonly Concern[],
  held: boolean,
  { why, way }: IsTheirs,
  about: {
    line: string
    folder: string | null
    unmerged: string | null
    backup: Decision['backup']
    stays: string | null
    ran: ReturnType<typeof ranOf> | null
  },
): TheirStep | null {
  const { line, folder, unmerged, backup, stays, ran } = about
  if ((way && way !== 'own') || open.some(({ varies }) => varies)) return null
  if (open.some(({ title }) => MERGES.has(title)) && /\s--?(?:admin|auto)\b/.test(line)) return null
  // What Vecdo would keep first, and could not, is nothing that an Undo brings back.
  const kinds = open.map((concern) => theirsOf(fateOf(concern, held))?.kind ?? 'unkept')
  const facts = [
    why,
    stays === null ? '' : `${stays} ${ONLY_THEIR_WORDS}`,
    unmerged !== null && unmerged !== stays
      ? `Vecdo merges by itself only when all is green and nothing goes live with it: ${unmerged}`
      : '',
    unmerged?.startsWith(CHANGES_RIGHTS) ? NAMED : '',
    ...open.map(({ consequence }) => consequence ?? ''),
    backup ? `${backup.kept ? 'Vecdo keeps it first.' : 'Vecdo keeps nothing of it first.'} ${backup.text}` : '',
  ]
  const titles = open.map(({ title }) => title)
  const pushes = open.flatMap((concern) => concern.pushes ?? [])
  return {
    ...{ line, folder, kinds, titles, title: titles[0] ?? '', facts: [...new Set(facts.filter(Boolean))] },
    sends: open.flatMap(({ sends }) => sends ?? []),
    ...(pushes.length > 0 ? { pushes: { all: pushes, isAll: pushes.length === open.length, isHeld: held } } : {}),
    ...(ran && ran.all.length > 0 ? { runs: ran.all, warns: ran.told } : {}),
  }
}

/**
 * What a line runs that only they decide where that stands in a script, or behind another program, and does not stand in
 * the line itself (`ranIn`). `told`: that in a sentence, for them and for the check. `isUnseen`: they cannot see all of it
 * there either, so that no "yes" is one to it. `isMore`: nobody can, so that its agent has to run it in parts.
 */
function ranOf(
  command: string,
  open: readonly Concern[],
): { all: string[]; told: string[]; isUnseen: boolean; isMore: boolean } {
  const { all, hidden, isMore } = ranIn(command, open)
  const told = isMore && hidden.length === 0 ? all : hidden
  if (told.length === 0) return { all, told, isUnseen: false, isMore }
  const unseen = isMore ? TOO_LONG : unseenIn(told.join('\n'))
  const runs = inLine(inWords(told.map((one) => `“${one}”`)), isMore ? MOST_SHOWN : Number.POSITIVE_INFINITY)
  const text = `It runs ${runs}.${unseen === null ? '' : ` ${unseen}`}`
  return { all, told: [text], isUnseen: unseen !== null, isMore }
}

/** Whether something of a line stands in a script, or in another line that it runs, which may be written over meanwhile. */
const runsScript = (found: readonly Concern[]) => found.some(({ itself }) => (itself?.texts.length ?? 0) > 1)
/** Whether it still runs the same, to the last letter of what it runs from. */
const isSameRun = (before: readonly Concern[], now: readonly Concern[]): boolean =>
  before.length === now.length &&
  before.every(({ title, rule, itself }, n) => {
    const [texts, others] = [itself?.texts ?? [], now[n]?.itself?.texts ?? []]
    const isSame = texts.length === others.length && texts.every((text, at) => text === others[at])
    return isSame && title === now[n]?.title && rule === now[n]?.rule
  })
const CHANGED_SCRIPT = 'What it runs changed while Vecdo looked at it.'
/** To its agent, where nobody but who read it would look at what became of it. */
const BECAME_OTHER = `${CHANGED_SCRIPT} Nothing of this command has run. Run it once more, when nothing writes to the files that it runs any more.`
/** The same of the file that a copy sends, like with a link in its place. */
const CHANGED_FILE = 'The file that it sends became something else while Vecdo looked at it.'
/** And of a push, by the settings and the branches of its repository. */
const CHANGED_PUSH = 'What it pushes, or where, became something else while Vecdo looked at it.'
const INTO_MAIN =
  'What goes into the main branch goes there only by an ordinary command of its task, where Vecdo looks at exactly what goes in, and never outside the data guard.'

/**
 * What gets something done that only they decide, by all that it does: their words, unless a part of it needs a person, or
 * has to be written out first so that anybody can say yes to it. `step`: as their words may ask for it (`stepOf`).
 */
function doneByOf(theirs: IsTheirs, step: Pick<TheirStep, 'kinds'> | null, open: readonly Concern[]): DoneBy {
  const itself = doneBy(theirs)
  if (itself !== 'words') return itself
  if (step) return step.kinds.map((kind) => DONE_BY[kind]).find((by) => by !== 'words') ?? 'words'
  return open.some(({ varies }) => varies) ? 'agent' : 'terminal'
}

/** Of a merge that the engine looked into itself while nobody is asked (own-merges.ts), it says why it is the user's. */
function withReason(
  theirs: IsTheirs,
  first: Concern | undefined,
  stays: ReadonlyMap<Concern, string>,
  unmerged: string | null,
): IsTheirs {
  const kept = first && stays.get(first)
  if (kept) return keptByThem(theirs, kept)
  return unmerged !== null && first && MERGES.has(first.title) ? { ...theirs, why: unmerged } : theirs
}

/** What the user keeps for themselves says so instead of why it is theirs, but where Vecdo cannot tell what it does. */
const keptByThem = (theirs: IsTheirs, stays: string): IsTheirs => ({
  ...theirs,
  why: theirs.kind === 'hidden' || theirs.why.startsWith('Vecdo cannot tell') ? `${theirs.why} ${stays}` : stays,
})

/** A reason with something that the line does not say before it. */
const saying = <T extends IsTheirs>(first: string, theirs: T): T => ({
  ...theirs,
  why: [first, theirs.why].filter(Boolean).join(' '),
})

/** What speaks against a step the user reads with it, each once, so that their yes is one to all of that. */
const withWarns = (theirs: IsTheirs, warns: readonly string[]): IsTheirs => ({
  ...theirs,
  why: [theirs.why, ...warns.filter((one) => !theirs.why.includes(one))].join(' '),
})

/** What a reason says since it was only this, like what speaks against the step. */
const addedTo = (before: string, { why }: IsTheirs): string => (why.startsWith(before) ? why.slice(before.length) : '')

/** What the check of their words hears after what an AI says that read a line, whose agent may have wanted it to say so. */
const MAY_BE_WRONG =
  'That may be wrong, and it is no word of the owner. Where it does something else there than what they asked for, the answer is not "yes".'

/** Why something in a line stays with the user, `null` for nothing. */
const keptIn = ({ stays }: Line): string | null => [...stays.values()][0] ?? null

/**
 * What a phone is told of a question about something that the user keeps for themselves: that they do, and not why
 * (`stays`), which is what they set and may name a folder.
 */
const keptOnPhone = ({ title, detail, about, consequence, rest }: PhoneWords, stays: string | null): PhoneWords => ({
  ...{ title, detail, about, consequence },
  ...(stays ? { rest: [rest, KEPT_FOR_YOU].filter(Boolean).join(' ') } : rest ? { rest } : {}),
})
const KEPT_FOR_YOU = 'You keep this kind of step for yourself. Your computer says why.'

/** How a line is judged: see `permit`, and `held` for whether the data guard holds it, `null` without full permission. */
interface Judging {
  run?: 'report' | 'code' | null
  /** What Vecdo cannot read first runs without a question, see `#unreadOf`. */
  unreadRuns?: boolean
  held?: boolean | null
  /** Why the merge in it is the user's, whatever they allowed before, see `#mergeOf`. */
  unmerged?: string | null
  /** Where it would run, see `placeIn`. */
  folder?: string | null
  dialect?: Dialect
  /** The user let all that it runs run for the rest of the task, see `#scriptsOf`. */
  isGiven?: boolean | undefined
  /** What of it needs nobody since it was read, and by what (lines-read.ts). */
  read?: LineLook['passes'] | null
  /** What was found in it after a no to such a thing: nothing that they allowed before it lets that go. */
  each?: readonly Concern[]
}

/** The scripts of a line, see `Decisions.#scriptsOf`. */
interface ScriptsOf {
  /** Digests of what they and all that they load say. */
  sources: string[]
  /** What the signature of the user covers when they let them run for the rest of the task. */
  grants: Subject[]
  /** They let them, with words like these, and every address is public. */
  isGiven: boolean
  /** What the card says of letting them: `null` when that is not offered. */
  offer: string | null
  /** Whether one of them says something else by now. */
  haveChanged: () => boolean
}

/** A part of a line that goes without a question, and what lets it. */
interface Pass {
  concern: Concern
  by: PassedBy
  given?: Given
  /** Vecdo could not read all of it first. */
  unread?: true | undefined
}

/**
 * How a line runs outside the data guard: `once`, or without that guard from now on. `minimum`: in the minimum guard.
 * `noHooks`: without the hooks of a git that works in this folder, as nobody let one of them run. `opens`: in the data
 * guard all the same, which has only these paths open besides, for a copy that the user asked for.
 * `listing`: the engine starts this program with these words itself, and nothing of the line (lists-here.ts).
 */
interface Outside {
  ran: 'once' | 'full'
  told: string[]
  used: string[]
  minimum: boolean
  noHooks?: string
  opens?: string[] | undefined
  listing?: string[]
}

/** By what a part of a line goes that changes nothing at all: not that its own turn made what it takes away. */
const FOUND_NONE: ReadonlySet<string> = new Set(['read', 'looks'])

/** What a line does, as `#judge` says it. */
interface Line {
  /** The worst that may change something: nobody who read all of the line found that it does not (`FOUND_NONE`). */
  changes: Concern | null
  /** What the user has not allowed yet. */
  open: Concern[]
  /** What else a question about the first of them names. */
  also: Decision['also']
  passes: Pass[]
  /** What becomes of what is open, with full permission. */
  fate: Fate | null
  /** What of it the user keeps for themselves, with why, for them to read (stays-yours.ts). */
  stays: ReadonlyMap<Concern, string>
  full: boolean
  unreadRuns: boolean
  /** An automation that changes code does it on its own branch. */
  own: boolean
  detail: string
}

/** What the chat says of data on this computer that went without a question, each once. */
const toldOf = (passes: readonly Pass[]): string[] => [
  ...new Set(passes.flatMap(({ concern }) => (concern.told ? [concern.told] : []))),
]

/** How the agent can do something so that nobody has to be asked, as far as Vecdo can tell. `open`: how much is asked. */
function wayOf({ category, title, notAlone, goes, varies, way }: Concern, open: number): Way | undefined {
  if (way) return way
  // What it does in a database, too: it may only read there.
  if (title === UNREADABLE || (varies && category === 'data')) return 'plain'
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
  /** Why it is the user's also with full permission. */
  theirs?: IsTheirs | null
  /** What the user took off their list already that this is too, in other words, see `Teaches`. */
  dropped?: string | undefined
  /** The user keeps it for themselves, so that they are asked each time: no answer lasts longer than this once. */
  stays?: boolean
  /** What it runs, where that is only scripts that they may let run for the rest of the task, see `#scriptsOf`. */
  scripts?: ScriptsOf | null
}

/**
 * How far a tool reaches: whether it is asked also with Full access, by what Vecdo Bot may allow it, and what becomes of
 * it with full permission. `spends`: it chooses an API key, which only an answer about exactly that allows, neither Full
 * access nor a bypass. `whole`: what the log of what was done has of it, where its question says less, the name of the
 * tool in its first line. `kinds`: all that only the user decides in it, where that is more than `fate` says.
 */
interface Reaching {
  alsoFull?: boolean
  spends?: boolean
  reach?: Judged | undefined
  fate: Fate
  kinds?: readonly Critical[]
  whole?: string | undefined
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

/** The same as the log of what was done says it. */
const PASSED_BY: Record<Given['by'], PassedBy> = {
  ...{ task: 'task', full: 'fullAccess', bypass: 'bypass', always: 'always' },
}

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
const allowedWith = (told: string[], used: string[]): Permission => ({
  allowed: true,
  ...(told.length > 0 ? { told } : {}),
  ...(used.length > 0 ? { used } : {}),
})

/** The words of the user that asked for something, as the log keeps them. */
const inLog = (said: SaidSo | undefined) => ({ words: said?.words, wordsTo: said?.wordsTo })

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
