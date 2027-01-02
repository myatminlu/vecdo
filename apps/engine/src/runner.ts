import { randomUUID } from 'node:crypto'
import { createWriteStream, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { setImmediate as nextRound, setTimeout as sleep } from 'node:timers/promises'
import {
  type About,
  type Account,
  type AccountInfo,
  type Attachment,
  ChatMasker,
  type Check,
  type CiCommand,
  CONTINUE,
  chosenWhilePaused,
  type DeviceCode,
  docsNames,
  dollars,
  type Effort,
  FAMILY_NAMES,
  type Family,
  hideInChat,
  isLookedFirst,
  isPaused,
  type Job,
  type Keep,
  type LetDo,
  type LocalCi,
  leftNow,
  leftOfBudget,
  loginChanged,
  type MergeStep,
  type News,
  noteOn,
  type Params,
  type PassedOn,
  type ProjectChecks,
  problemsIn,
  type Quote,
  RETRIES,
  RETRIES_TURN,
  RETRIES_UNKNOWN,
  RequestError,
  retriesOf,
  type SharedFolder,
  type SignInState,
  type TextChip,
  type ToolKind,
  type TriedInGuard,
  type Turn,
  type TurnEvent,
  triggerWords,
  type WentOn,
  type Woke,
  type WordsPlace,
} from '@vecdo/protocol'
import type { AgentAdapter, AgentRun, Permission, Question, SaidLimit, TurnInput } from './adapter.ts'
import { limitsProblemOf } from './adapters/failures.ts'
import { AnswersApart, answerBegins, numberOf } from './answers-apart.ts'
import { asidesOfTask, isAsideOutside, settleRan, waitsElsewhere, waitsOutside } from './around-aside.ts'
import { asksBefore } from './asks.ts'
import { type Attachments, type Kept, textChips } from './attachments.ts'
import type { Authority } from './authority.ts'
import type { BotPlaces } from './bot-places.ts'
import { CheckQueue } from './check-queue.ts'
import {
  type CheckNeed,
  couldNotTell,
  type FailedCheck,
  isLacking,
  isSupplied,
  isUnsure,
  lackBeside,
  lacksOf,
  leaveThese,
  type Missing,
  needOf,
  needWords,
  ofTheCode,
} from './check-services.ts'
import {
  type CheckResult,
  DETECTED_BY,
  detectChecks,
  detectChecksIn,
  dockerRuns,
  isChecking,
  runCheck,
  runInContainer,
  scriptsOf,
  setupFor,
} from './checks.ts'
import { CommandPlaces } from './command-places.ts'
import type { Context } from './context.ts'
import type { Decider } from './decider.ts'
import { type Decisions, IN_SHELL, JudgedAgain, onlyLooking, TurnEnded } from './decisions.ts'
import { Delivery } from './delivered.ts'
import type { DockerFilter } from './docker-filter.ts'
import { type ChangedIn, type DocsOffers, type Due, docsTold, type Found } from './docs-offer.ts'
import type { SaidEnough } from './enough.ts'
import { FINISH_HERE } from './enough-words.ts'
import { toolFate } from './full-permission.ts'
import type { GoingOn } from './going-on.ts'
import { type Guard, NoGuard, ownBranch, throughProxy, withDocker } from './guard.ts'
import type { HeavyPlace } from './heavy-commands.ts'
import { type Hub, toolDetail } from './hub.ts'
import { cliMaintenance, ensureCliReady } from './install.ts'
import {
  aboutLocalSetup,
  aboutSecrets,
  andList,
  answeredFor,
  asidesNote,
  asideWords,
  askedAbout,
  attachedFiles,
  BEGUN_ASKED,
  CHECKS_AGAIN,
  CHECKS_CHANGED,
  CHECKS_STOP,
  COMES_NOW,
  checksFailed,
  checksPassWith,
  checksStillFail,
  computerPlace,
  continuedHere,
  cutFindings,
  cutOff,
  cutOffBy,
  DOCS_ONLY,
  DROPPED_WORDS,
  didNotEnd,
  docsAreWork,
  docsBeforePush,
  docsGoOn,
  docsHadSecret,
  docsHaveSecret,
  docsKeepSecret,
  dueFollowUp,
  fixesReviewRequest,
  gaveUp,
  gaveUpInAll,
  goOn,
  goOnAfterSilence,
  HAS_ENDED,
  inReplyTo,
  instructions,
  isOwnQuestion,
  isTakenUp,
  isWork,
  keptThen,
  leftOutWords,
  manySecrets,
  mentionsIn,
  mergeReviewRequest,
  movedHere,
  neverBegan,
  notRead,
  onlyReports,
  ownerRepliesTo,
  REVIEW_GO_ON,
  REVIEW_INSTRUCTIONS,
  type ReviewedChange,
  readReview,
  readTitle,
  repliesTo,
  reviewFound,
  reviewLeft,
  reviewRequest,
  rulesChanged,
  SAME_WORDS,
  SILENT_AGAIN,
  SILENT_END,
  STILL_THERE,
  sameAgain,
  secretsNotice,
  sharedPlaces,
  spendAside,
  startedByAutomation,
  startedByNews,
  staysSilent,
  TITLE_INSTRUCTIONS,
  TRIED_FIRST,
  TRY_FIRST,
  takenOver,
  titleRequest,
  UNDONE,
  unreadIn,
  wentOnWithoutYou,
  withoutConversation,
  writtenMeanwhile,
} from './instructions.ts'
import { KeyBudget, leavesKey, type Over, type Spender, type Wants } from './key-budget.ts'
import { leftSince } from './left-rules.ts'
import { type LeftSteps, stepsForAgent, stepsRepliedTo } from './left-steps.ts'
import type { LinesRead } from './lines-read.ts'
import type { LocalSetup } from './local-setup.ts'
import { managedNote } from './managing.ts'
import { hideSecrets, withoutSecrets } from './masking.ts'
import type { Network } from './network.ts'
import { NotStarted } from './not-started.ts'
import { networkProbe, type Online } from './online.ts'
import type { OpenHere } from './open-here.ts'
import type { OwnBranches } from './own-branches.ts'
import { passedText } from './passed-on.ts'
import { isInside } from './platform.ts'
import { concernsOf, isPush } from './policy.ts'
import type { Brought, Lack, ProjectServices } from './project-services.ts'
import { quoteFor } from './replies.ts'
import { soFar } from './reports.ts'
import type { Secrets } from './secrets.ts'
import { filesOf, type InDocs } from './secrets-in-text.ts'
import { sharedWith } from './shared-folders.ts'
import { type Dialect, withoutShell } from './shell.ts'
import { type Asker, SignIns } from './sign-ins.ts'
import type { Skills } from './skills.ts'
import type { Room } from './start-line.ts'
import { staysTold } from './stays-yours.ts'
import { endOf } from './steps.ts'
import type { OfPhone, Store, TurnBy } from './store.ts'
import type { TaskSecrets } from './task-secrets.ts'
import { Thoughts } from './thoughts.ts'
import { skipsTrial, Tried } from './tried.ts'
import { afterTurn, type GitAtStart, gitAtStart, toldAfterTurn } from './turn-git.ts'
import { filesText } from './vecdo-bot-files.ts'
import { inLine } from './vecdo-bot-lines.ts'
import {
  accessOf,
  chosenBy,
  closedFor,
  fullGuardOf,
  goesOnWith,
  keptFrom,
  loginFirst,
  maySwitch,
  ofBot,
  toldAccess,
  untickedKey,
} from './vecdo-bot-rules.ts'
import { BOT_WRITES, OWNER_WRITES, OWNER_WRITES_ON_PHONE } from './vecdo-bot-words.ts'
import { VOICE_WRITES } from './voice-words.ts'
import { askedIn } from './wakes.ts'
import { asOnPhone } from './whose-words.ts'
import { isGuardFailure } from './windows-helper.ts'
import { fileIn, gitCommonDir, type TaskFolder, type Trees, type Workspaces } from './workspaces.ts'

export type Adapters = Record<Family, AgentAdapter>

/** How often a turn was tried again, see `Running.tries`. */
type Tries = { row: number; unknown: number; silent: number; all: number }
type TryKind = Exclude<keyof Tries, 'all'>
const noTries = (): Tries => ({ row: 0, unknown: 0, silent: 0, all: 0 })
/**
 * What a try was for, as its event says it: an error of no known kind, or an agent that did nothing, of which there are
 * two each. One that said nothing for too long has the same reason, but is tried like an error that passes.
 */
function triedFor({ reason, of, message }: Extract<TurnEvent, { type: 'retry' }>): TryKind {
  if (reason !== 'other' || of !== RETRIES_UNKNOWN) return 'row'
  return message === SILENT_END ? 'silent' : 'unknown'
}

/** An agent that stopped the turn of another task: Vecdo Bot, or one of a task, like the main chat of that task. */
type StoppedFor = 'task' | 'bot' | null
const stopMarks = (agent: StoppedFor) => (agent ? { byTask: true, ...(agent === 'bot' ? { byBot: true } : {}) } : {})

type Running = {
  /** Whether Docker works in its guard, through the filter of Vecdo. */
  docker: boolean
  /** What an agent with this conversation missed before the turn, for the one that the user switches to. */
  before: (session: Session | null) => string
  /** The message that started the turn as its agent gets it, with where its files and folders are. */
  words: string
  attachments: TurnInput['attachments']
  run: AgentRun | null
  /** The run of the agent that works on the turn, which gets what the user writes meanwhile. Not a reviewer. */
  worker: AgentRun | null
  /** What its agent runs that uses much of the computer. Not of a reviewer, which has its own time. */
  places?: CommandPlaces | null
  /** Whether the agent that works now only waits, while these questions and permissions of it wait for the user. */
  waits?: ((asked: readonly string[]) => boolean) | null
  /** What its agent asked itself, by the ids of these questions: no CLI says that it began a step for one. */
  questions?: Set<string>
  /** So much of it waits for something that nobody works on here, like the network or the checks of its merge on GitHub. */
  asleep?: number
  /** So many of its commands wait for its place, and so many tools of the hub, before they run a command for its agent. */
  commandsWait?: number
  toolsWait?: number
  /** So many commands of it run outside its guard, which a tool of the hub runs for its agent. */
  outside?: number
  /** What the user has written while the turn runs, oldest first. */
  messages: Message[]
  stoppedBy: Stopped | null
  /** Whose agent stopped it, `null` when the user did, whose Stop counts more. */
  stoppedFor: StoppedFor
  /**
   * The task is being paused: its agent ends the step that runs, and then the turn stops (`stoppedBy` is "pause" from
   * then on). `cut`: the step did not end in time.
   */
  pausing: { by: 'user' | 'account'; cut: boolean; timer: NodeJS.Timeout | null; why?: string | undefined } | null
  /** Whether the agent that works now is at a safe point: no step of it runs, or it waits for the user. */
  safe: (() => boolean) | null
  /** Something has changed for the agent that works now, like a question that waits: a pause looks again. */
  settle: (() => void) | null
  /** Ends the waiting for the next try, or for the network. */
  wake: (() => void) | null
  /** Ends the waiting before the turn ends until their words are read, so that what they write now need not wait for it. */
  closing?: (() => void) | null
  /** When its agent could begin, after it had waited until this computer has room for it (`#untilRoom`). */
  begunAt?: number
  /** It waited for that by itself, maybe for long, so before its agent begins its login is looked at once more. */
  asksLogin?: boolean
  /** The questions of Vecdo itself that wait, like what to do about checks that still fail: never kept by a pause. */
  own: Set<string>
  /**
   * How often the turn was tried again: `row`, after errors that pass, without a step that worked in between; `unknown`,
   * after errors of no known kind, and `silent`, after an agent that did nothing, which no step sets back; and `all` of
   * them. Also by the turn that a restart cut off.
   */
  tries: Tries
  /** The turn goes on with a task that the user had paused, in the turn `from`. */
  resumes: { from: Turn } | null
  /** Who goes on with the turn, as the user chose while it worked, until it has switched. */
  next: (Pick<TurnInput, 'account' | 'model' | 'effort'> & { by: 'user' | 'bot' }) | null
  /**
   * The account with which the user lets it work themselves: they began the turn with it, let their task go on with it by
   * name, or switched to it there. `null`: whoever began the turn, they did not.
   */
  chosen: string | null
  /** Ends the run for `next` as soon as no step of it runs. */
  makeWay: (() => void) | null
  done: Promise<void>
  /** `done`, or that the turn ended without what works on it (`leave`), whichever comes first: all who wait for its end. */
  over: Promise<void>
  /** Since it was told to stop: the time in which it has to end, see `STOP_WITHIN_MS`. */
  clock: NodeJS.Timeout | null
  /** Ends the turn without waiting any longer for what works on it, which writes nothing into the chat from then on. */
  leave: () => void
  /** It ended that way. `there`: its agent was still there then, and may have changed files after it. */
  left: { there: boolean } | null
  /** Ends the check that runs now, or the waiting for its turn. */
  check: AbortController | null
  /** What checks lacked and Vecdo looked for (`lacksOf`), once in a turn, and whether they ran again with it. */
  served?: Map<string, boolean>
  /** What of it the chat heard that they lack, once in a turn, however often an agent fixes another check meanwhile. */
  lacked?: Set<string>
  /** The changed tests and settings of checks that the user was told about, so that they are told once. */
  toldChecking: string
  /**
   * The user allowed no more spending with a key in this turn. What they wrote meanwhile then goes with their next
   * message, instead of a question about money again at once.
   */
  declined: boolean
  /** The messages in what the run that begins now is told, by their ids, until its CLI has taken that up. */
  goesAlong: string[]
  /** Its agent has done its work, and Vecdo has it checked, reviewed or fixed: nobody reads what the user writes now. */
  rounds?: boolean
  /** What its agent fixes now is the last that the user wants of it, with the one more thing that they told it. */
  isLast?: boolean
  /** Its agent has answered and only waits for its commands. */
  resting?: boolean
  /** The user marked its task as done while it ran (enough.ts), and nobody wrote into it since: nothing follows it. */
  pressed?: boolean
  /** What that cut off does not begin anew, also where they take it back before the turn is over. */
  staysCut?: boolean
  /** What went on after its agent had answered when they ended the work, and nobody finished. */
  cut?: Extract<TurnEvent, { type: 'turn.finished' }>['cut']
}

/** So many turns that were cut off one after the other are looked through for what their agents wrote. */
const MOST_CUT_OFF = 20

/** As many passwords and keys of what an agent writes in one go are kept as secrets of the task; see `#attempt`. */
export const MOST_KEPT_AT_ONCE = 20

/**
 * Who stopped a turn: the user, the end of the engine, or a pause, which ends it as `paused`. `enough`: the user ended the
 * work (enough.ts), so what Vecdo does after its agent ends at once, and the turn ends as finished.
 */
type Stopped = 'user' | 'engine' | 'pause' | 'enough'

/** What says where the user stopped the work, which each turn asks before it begins and before it ends (enough.ts). */
type Gate = Pick<SaidEnough, 'hears' | 'weighs' | 'read' | 'closes' | 'holds' | 'note' | 'stopped' | 'endsAs'>

/** What becomes of the documents of a project that the work of a turn leaves behind (docs-offer.ts). */
type Docs = Pick<
  DocsOffers,
  'due' | 'isDoing' | 'isWriting' | 'began' | 'isText' | 'secretsIn' | 'unheard' | 'tells' | 'finds' | 'ends' | 'stops'
>

/** The agent that writes the title of a chat. */
type Titling = { chatId: string; family: Family; run: AgentRun | null; done: Promise<void> }

/** A message of the user while a turn runs. `given`: to the agent that works now, which has not taken it in yet. */
type Message = {
  id: string
  text: string
  attachments: TurnInput['attachments']
  given: boolean
  read: boolean
}

type Session = NonNullable<TurnInput['session']> & { turnId: string }

/**
 * What Vecdo's checks and a review say of what the task's own folder has now, before the engine merges what the Decider
 * decided to merge. Not green: `fix` when the agent can fix it, with `work`, what it is told; else it is the user's.
 */
export type GreenForMerge =
  /** `tree`: the files that both of them saw. */
  | { ok: true; tree: string }
  /** `holds`: a check of the project failed, so nothing that was allowed for all of it merges this either. */
  | { ok: false; fix: true; why: string; work: string; holds?: true }
  | { ok: false; fix: false; why: string }

/** What the CI of a project on this computer said, before a merge of the Decider. Not green: why, for the user. */
export type LocalCiResult = { ok: true } | { ok: false; why: string }

/**
 * What is known to be green of the task's own folder, by the trees of its files: where its checks passed last, and the
 * last review that found nothing, from which files to which. `checked` says which checks these were too (`checkedAs`), so
 * that one which was added or changed since is never taken for one that passed.
 */
type Green = { checked?: string; reviewed?: { from: string; to: string } }

const checkedAs = (tree: string, checks: readonly Check[]) =>
  JSON.stringify([tree, ...checks.map(({ name, command }) => [name, command])])

/** What the chat keeps of a file: not where it is. */
const meta = ({ id, name, mediaType, size }: Kept) => ({ id, name, mediaType, size })

/** A folder of the task with the checks that count for it. */
type Checked = TaskFolder & { checks: Check[] }

/** A check as the chat names it: those of the other repositories say where they run, like "test in backend". */
const namedIn = (folder: TaskFolder, check: Check): Check =>
  folder.repository ? { ...check, name: `${check.name} in ${folder.name}` } : check
const checksOf = (folder: Checked) => folder.checks.map((check) => namedIn(folder, check))

/** Where a turn works, the checks it has to pass, and the files when it started. */
type Place = {
  workspaceId: string
  /** The folders of the task, its own first. */
  folders: (Checked & {
    /** The checks were found only after the turn, like in a new project. */
    fresh: boolean
  })[]
  /** The files of each folder when the turn started, or after the fixes so far. `null` when they could not be kept. */
  trees: Trees | null
}

/** Whether an agent or a check of a turn may still change files: not when its program is known to be gone. */
const mayChange = ({ run, check }: Running) => (run !== null && !run.gone?.()) || check !== null

type Failure = Extract<TurnEvent, { type: 'turn.failed' }>

/** The end of a turn whose API key has no room for one more step. */
const noBudget = (message: string): Failure => ({ type: 'turn.failed', reason: 'limit', message })
/** How a part of a turn ended: with an event of its end, or stopped. */
type End = TurnEvent | Stopped

/**
 * A folder of the task in another repository, with the repository that holds its commits and the task's branch there,
 * when it is not broken.
 */
function openFolder({ path, branch }: TaskFolder, made: string[] = []): string[] {
  try {
    const git = gitCommonDir(path)
    return [path, git, ...[branch, ...made].map((name) => ownBranch(git, name))]
  } catch {
    return []
  }
}

/** Failures that another account may not have. */
const UNUSABLE = new Set<Failure['reason']>(['limit', 'auth', 'model_unavailable'])

/** An agent that says nothing for this long hangs. Running commands and open questions do not count. */
const SILENCE_MS = 10 * 60_000
/** What the silence counts while the agent waits for its jobs in the background. */
const JOBS = 'jobs in the background'
/**
 * How long a pause waits for the step that runs, like a command, a file that is written or a git operation, so that no
 * lock and no half-written file is left. After it, the agent is stopped all the same.
 */
const PAUSE_GRACE_MS = 2 * 60_000
/**
 * How long a turn that was told to stop may take to end: its CLI has five seconds to end by itself and is ended then,
 * and Vecdo looks at the files and git. After it the turn ends without that, so that no pause, no stop and nobody who
 * resumes the task waits for ever, like for a CLI that even the system cannot end.
 */
const STOP_WITHIN_MS = 20_000
/** The first wait before a turn is tried again, which doubles each time, and the longest. */
const RETRY_FIRST_MS = 5_000
const RETRY_LONGEST_MS = 5 * 60_000
/** How often it looks whether the network is back, while a turn waits for it. */
const NETWORK_POLL_MS = 15_000

/**
 * How long a turn waits before its try `attempt`: 5 s, 10 s, 20 s … at most 5 minutes, a little more or less each time.
 * `VECDO_RETRY_MS` is another first wait in milliseconds, for tests and for trying it out: the longest is 60 times it.
 */
function retryWait(attempt: number): number {
  const first = Number(process.env.VECDO_RETRY_MS) || RETRY_FIRST_MS
  const ms = Math.min(first * 2 ** (attempt - 1), first * (RETRY_LONGEST_MS / RETRY_FIRST_MS))
  // So that many tasks that failed together do not all try again in the same moment.
  return Math.round(ms * (0.9 + Math.random() * 0.2))
}
/** Tries of the agent to make the checks pass, before the user is asked. */
const FIXES = 3
/** A change of only these files needs no review. Not ".txt", which is also requirements.txt and CMakeLists.txt. */
const DOCUMENTATION = /(^|\/)(docs?\/.*|[^/]+\.(md|mdx|markdown|rst|adoc)|(LICENSE|CHANGELOG|AUTHORS)[^/]*)$/i
/** How much of the diff a reviewer is shown. It can run git diff for the rest. */
const REVIEW_PATCH = 60_000
const REVIEW_MS = 20 * 60_000
/** A review of fixes looks at little, so it gets less time, and uses little of the limit. */
const FIXES_REVIEW_MS = 10 * 60_000
/** How often the agent fixes what a review found before what is left goes to the user, as the owner decided (A). */
const REVIEW_FIXES = 2
/** How long a command of the CI of a project on this computer may run, like one in a slow container. */
const LOCAL_CI_MS = 60 * 60_000
/** The folders of a task as the last review saw them: their trees, and the commit of its own folder. */
type Seen = { trees: Map<string | null, string>; head: string | null }

/** What the agent said in a turn after its first `from` events, for the reviewer of its fixes: its end, at most 4,000 letters. */
function answerSince(events: readonly TurnEvent[], from: number): string {
  // Without the passwords and keys that the user pasted, also those that it repeats, before a cut could split one.
  const text = withoutSecrets(
    events
      .slice(from)
      .flatMap((event) => (event.type === 'text.delta' ? [event.text] : []))
      .join(''),
  )
  return text.length > 4000 ? `…${text.slice(-4000)}` : text
}

/**
 * Who writes in a chat and is not the user, nor sends their words on, like a run of an automation that they wrote. What
 * the user only said is among them, because Google wrote it down.
 */
const BY_OTHERS: ReadonlySet<TurnBy> = new Set<TurnBy>(['task', 'bot', 'voice', 'decider', 'vecdo', 'letDo'])
/**
 * How the user themselves lets a task work with the account that it has, also with an API key that they did not tick for
 * Vecdo Bot (`Running.chosen`): with a message, with what they said to Talk, which asks for a press where it costs money,
 * with a word on what the Decider answered, or with Resume of a task that they named (`pressed` of `Runner.start`).
 */
const BY_HAND: ReadonlySet<TurnBy> = new Set<TurnBy>(['user', 'voice', 'correction', 'resume'])

/** What the agent is told about who writes to it, when it is not the user with their own hands. */
const whoWrites = (by: TurnBy) => (by === 'bot' ? BOT_WRITES : by === 'voice' ? VOICE_WRITES : '')

/** A message with all that goes to the agent of a task with it. */
interface Said {
  text: string
  about?: About | null | undefined
  quote: Quote | null
  files: { name: string; path: string }[]
  folders: SharedFolder[]
  by: TurnBy
  /** What the user wrote to Vecdo Bot, which it passes on with it. */
  passes: readonly PassedOn[]
}

/** A message that is stored already and that its agent may not have got. */
type Stored = Extract<TurnEvent, { type: 'turn.started' | 'message.added' }>

/** A message that comes now: its words, all that its agent reads of it, and which earlier one it is, when it is one. */
type Now = { text: string; told: string; again: string | undefined }

/** Who wrote such a message, as far as its agent is told. */
function byOf(event: Stored): TurnBy {
  const { byBot, byVoice, letDo, byTask } = event
  if (event.type === 'turn.started' && event.wentOn) return 'vecdo'
  return byBot ? 'bot' : byVoice ? 'voice' : letDo ? 'letDo' : byTask ? 'task' : 'user'
}

/** Who spends with a key, for its budget. */
/** What a reviewer hears when it would change something: it may only look. */
const REVIEWER_LOOKS = { allowed: false, message: 'A reviewer may only look.' } as const
/** What the agent hears when it would change something while it says what a review left to the user. */
const REPORT_ONLY = { allowed: false, message: 'Only your report now: nothing may change any more.' } as const
/** How much of the diff of a fix a reviewer of the fixes is shown: little, so that it uses little of the limit. */
const FIXES_PATCH = 30_000
const NO_QUESTIONS = 'Do not ask. Decide yourself and say in your answer what you assumed.'
/** How long the agent of a chat may take for its title. */
const TITLE_MS = 2 * 60_000
/** What a task may spend with a key that has no budget before it asks again, unless the user answers with another amount. */
const TASK_CAP_USD = 5
/** How often a turn that waits for others that work with its key looks whether it still does (`#untilFree`). */
const KEY_LOOK_MS = 30_000
/** How often what is left of an account that works is checked. */
const CHECK_EVERY_MS = 5 * 60_000
/** A check that is younger is fresh enough after a turn. */
const CHECKED_LATELY_MS = 60_000
/** The longest that a provider is left alone which was asked too often for the limits, with some room. */
const MOST_ALONE_MS = 61 * 60_000
/** How often a turn that waits for an update of its CLI looks whether it is done, and whether it was stopped. */
const CLI_READY_MS = 250
/** How often a turn that waits for room looks whether it still does. The line, a stop and the user end that at once. */
const ROOM_LOOK_MS = 5_000

/** Runs turns and writes what the agents report to the store. */
export class Runner {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #ownBranches: Pick<OwnBranches, 'begins' | 'ended'>
  readonly #context: Context
  readonly #decisions: Decisions
  readonly #adapters: Adapters
  readonly #secrets: Secrets
  readonly #taskSecrets: TaskSecrets
  readonly #skills: Skills
  readonly #hub: Hub
  readonly #guard: Guard
  /** The proxy of the engine on Windows, through which the guard of each task reaches the network (network.ts). */
  readonly #network: Network | null
  readonly #docker: DockerFilter | null
  readonly #attachments: Attachments
  /** What agents hand over at the end of their answers. */
  readonly #delivery: Delivery
  readonly #logDir: string
  readonly #dataDir: string
  readonly #silenceMs: number
  readonly #pauseGraceMs: number
  readonly #stopWithinMs: number
  readonly #retryWait: (attempt: number) => number
  readonly #networkPollMs: number
  readonly #online: Online
  readonly #running = new Map<string, Running>()
  /** The turns that ended without what worked on them (`Running.leave`), until that has ended too. */
  readonly #left = new Map<string, Running>()
  /**
   * The logs of turns until they are written whole, by the id of the turn. A turn ends its log after its last event, and
   * its last lines can still be on their way to the disk when the user sees that it failed.
   */
  readonly #writingLogs = new Map<string, Promise<void>>()
  /** Checks that run now, so that an account is asked only once at a time. */
  readonly #checking = new Map<string, Promise<Account>>()
  /** The sign-ins that run now, which end with the engine. */
  readonly signIns: SignIns
  /** What the programs of a chat get in their environment, by which Vecdo knows what it left running (left-behind.ts). */
  readonly marksFor: (chatId: string) => Record<string, string>
  readonly #titles: boolean
  #bot: { instructions(): string } | null = null
  #steps: Pick<LeftSteps, 'open' | 'meant'> | null = null
  #authority: Pick<Authority, 'spreads'> | null = null
  #local: Pick<LocalSetup, 'after' | 'tell'> | null = null
  /** The turns that run now without any guard. */
  readonly #unguarded = new Set<string>()
  /** What agents ran in the guard, and how it ended, as the engine saw it (tried.ts). */
  readonly #tried = new Tried()
  #decider: Decider | null = null
  #openHere: OpenHere | null = null
  /** Opens Docker and starts the containers of a project when its checks need them. */
  #services: Pick<ProjectServices, 'lacking' | 'bringUp'> | null = null
  /** Reads whether the user ended the work in a chat, where no agent reads what they write. */
  #enough: Gate | null = null
  #docs: Docs | null = null
  #lines: Pick<LinesRead, 'starts' | 'begins' | 'changes' | 'ended'> | null = null
  /** What a turn goes on with by itself when it ends, see `goOnAfter`. */
  readonly #goOnAfter = new Map<string, string>()
  /**
   * What would have gone on by itself after a turn while its task was held, by chat: the words that Vecdo or the Decider
   * go on with, or `null` when the Decider has yet to look at how the turn ended. It happens when the hold ends.
   */
  readonly #heldAfter = new Map<string, { ended: Turn; text: string | null; by: 'vecdo' | 'decider' }>()
  /** Agents that write the title of a chat now. */
  readonly #titling = new Set<Titling>()
  /** Merge/turn reviews that currently execute an adapter process, each with the kind of agent that reviews. */
  readonly #reviewing = new Set<{ family: Family }>()
  /** Told when a turn has ended and left, like to an update of its CLI that waited for it (`whenTurnEnds`). */
  #turnEnded: () => void = () => {}
  /** The turns that wait until Vecdo has installed or updated their CLI (`#cliReady`): they run none of it meanwhile. */
  readonly #awaitingCli = new Set<string>()
  /** The turns whose agent waits until this computer has room for it (`#untilRoom`), each with what lets it go at once. */
  readonly #awaitingRoom = new Map<string, () => void>()
  #line: Pick<GoingOn, 'inTurn' | 'outOfTurn'> | null = null
  #room: Room | undefined
  /**
   * What is known to be green of the own folder of each task, so that a merge that the Decider decides right after a turn
   * runs nothing again. Lost when the engine stops, which only makes it check once more.
   */
  readonly #green = new Map<string, Green>()
  /** Lets the checks of a few tasks run at once, and the heavy commands of agents, and the others wait for their turn. */
  readonly #checkQueue: CheckQueue
  /** Who of the tasks of Vecdo Bot works now, where the user allows only so many at once. */
  readonly botPlaces: BotPlaces
  /** How far each API key is spent, by all that work with it. */
  readonly #budget: KeyBudget
  /** The turns whose checks wait for their turn now, also those of a merge. */
  readonly #waitToCheck = new Set<string>()
  #closing = false

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    /** Which branches tasks make themselves, which it sees before and after each turn. */
    ownBranches: Pick<OwnBranches, 'begins' | 'ended'>
    context: Context
    decisions: Decisions
    adapters: Adapters
    secrets: Secrets
    /** The passwords and keys of the tasks, which the agent of a task gives it or writes in the chat. */
    taskSecrets: TaskSecrets
    skills: Skills
    hub: Hub
    /** For the checks, because an agent may have changed what they run. */
    guard: Guard
    network?: Network
    /** Docker for the agents and checks in the guard, through a socket of Vecdo for each task. */
    docker?: DockerFilter | null | undefined
    marksFor?: ((chatId: string) => Record<string, string>) | undefined
    attachments: Attachments
    logDir: string
    /** The data of Vecdo, which a folder added to a message must not hold. */
    dataDir: string
    silenceMs?: number | undefined
    /** Whether the agent of a chat writes its first title. Off in tests, whose agents are pretended. */
    titles?: boolean | undefined
    /** How long a pause waits for the step that runs. Shorter in tests. */
    pauseGraceMs?: number | undefined
    /** How long a turn that was told to stop may take to end. Shorter in tests. */
    stopWithinMs?: number | undefined
    /** How long a turn waits before its try `attempt`. Shorter in tests. */
    retryWait?: ((attempt: number) => number) | undefined
    /** How often a turn that waits for the network looks whether it is back. Shorter in tests. */
    networkPollMs?: number | undefined
    /** Whether the host that a CLI needs can be reached. Pretended in tests. */
    online?: Online | undefined
    /** When the checks of a task wait for their turn, see `CheckQueue`. */
    checkQueue?: ConstructorParameters<typeof CheckQueue>[0]
    places: BotPlaces
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#ownBranches = parts.ownBranches
    this.#context = parts.context
    this.#decisions = parts.decisions
    this.#adapters = parts.adapters
    this.signIns = new SignIns(parts.adapters)
    this.#secrets = parts.secrets
    this.#taskSecrets = parts.taskSecrets
    this.#skills = parts.skills
    this.#hub = parts.hub
    this.#guard = parts.guard
    this.#network = parts.network ?? null
    this.#docker = parts.docker ?? null
    this.marksFor = parts.marksFor ?? (() => ({}))
    this.#attachments = parts.attachments
    this.#delivery = new Delivery(parts)
    this.#logDir = parts.logDir
    this.#dataDir = parts.dataDir
    this.#silenceMs = parts.silenceMs ?? SILENCE_MS
    this.#pauseGraceMs = parts.pauseGraceMs ?? PAUSE_GRACE_MS
    this.#stopWithinMs = parts.stopWithinMs ?? STOP_WITHIN_MS
    this.#retryWait = parts.retryWait ?? retryWait
    this.#networkPollMs = parts.networkPollMs ?? NETWORK_POLL_MS
    this.#online = parts.online ?? networkProbe()
    this.#checkQueue = new CheckQueue(parts.checkQueue)
    this.botPlaces = parts.places
    this.#budget = new KeyBudget(parts.store)
    // A question that waits now, also one that a tool of the hub asks: the turn does nothing until it is answered, so a
    // pause that waited for its step need not wait any longer.
    this.#store.onDecision(({ chatId, turnId, status }) => {
      if (status === 'waiting') this.#running.get(turnId)?.settle?.()
      this.#looksIdle({ id: turnId, chatId })
    })
    // What the user answers themselves goes on without waiting for a place. Each answer is such an event, once.
    this.#store.onEvent(({ turnId, event }) => {
      if (event.type !== 'decision.answered' || event.byBot || event.instead !== undefined) return
      const { byDecider, byVecdo } = this.#store.findDecision(event.decisionId) ?? {}
      if (!byDecider && !byVecdo) this.botPlaces.theirs(turnId)
    })
    this.#titles = parts.titles ?? false
  }

  /**
   * Whether the agent of a turn works now or only waits, for the user, for commands in the background that do little, or
   * for what nobody works on here: an agent that only waits gives its place to others (bot-places.ts).
   */
  #looksIdle({ id, chatId }: Pick<Turn, 'id' | 'chatId'>): void {
    const running = this.#running.get(id)
    if (!running) return
    const waiting = this.#store.listDecisions({ status: 'waiting', chatId })
    const asked = waiting.filter((decision) => decision.turnId === id && !isLookedFirst(decision)).map((one) => one.id)
    // While no agent works on it, such a question waits, like what to do about checks that fail, or it is asleep.
    this.botPlaces.waits(id, running.waits?.(asked) ?? ((running.asleep ?? 0) > 0 || asked.length > 0))
  }

  /**
   * Waits for what nobody works on here meanwhile, like the network, what others hold of the budget of a key, or GitHub,
   * which still checks what is to be merged. Its agent does nothing until then, so its place is for others: whom it waits
   * for may need exactly that one.
   */
  async asleep<T>(turn: Pick<Turn, 'id' | 'chatId'>, wait: () => Promise<T>): Promise<T> {
    const running = this.#running.get(turn.id)
    if (!running) return wait()
    running.asleep = (running.asleep ?? 0) + 1
    this.#looksIdle(turn)
    try {
      return await wait()
    } finally {
      running.asleep--
      this.#looksIdle(turn)
    }
  }

  /** Whether a command of its agent waits for its turn or for a place, so that nothing moves for a while. */
  waitsToRun(turnId: string): boolean {
    return this.#running.get(turnId)?.places?.isWaiting === true || this.botPlaces.lacks(turnId)
  }

  /**
   * The socket of the filter of Docker for the agent and the checks of a turn in the data guard, whose chat hears what
   * it refuses. `null` where nobody gets one: for This computer, whose agents have no folder of a project, and with Full
   * access (`accessOf`), where Docker is open as in the user's own terminal, or closed by the minimum guard. Also when
   * it cannot open: then Docker is closed in the guard.
   */
  #dockerOf(turn: Turn): string | null {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    if (!this.#docker || accessOf(this.#store, projectId, turn.chatId).unguarded) return null
    if (this.#store.getProject(projectId).computer) return null
    const task = {
      ...{ workspaceId, projectId, folders: this.#workspaces.folders(workspaceId).map(({ path }) => path) },
      isGone: (id: string) => this.#store.findWorkspace(id)?.archivedAt !== null,
    }
    try {
      // What it refused can have words of the agent.
      return this.#docker.open(task, (text) => this.#notice(turn, withoutSecrets(text)), turn.id)
    } catch (error) {
      console.error('The filter of Docker did not open', error)
      return null
    }
  }

  /**
   * Asks the CLI about the account and keeps the answer. The answer is from a check that starts after this call, because
   * the account may have just changed, like by a sign-in. So a check that runs already is waited for first.
   */
  async check(id: string, { duringMaintenance = false }: { duringMaintenance?: boolean } = {}): Promise<Account> {
    if (!duringMaintenance) this.#ensureCliReady(this.#store.usableAccount(id).family)
    const running = this.#checking.get(id)
    // The one that runs is gone from the list when it has ended, so a check in the list then started after this call.
    if (running) await running.catch(() => {})
    return this.#join(id, duringMaintenance)
  }

  /** A check that runs already, else a new one. Enough to show what is left. Calls at the same time share one check. */
  #join(id: string, duringMaintenance = false): Promise<Account> {
    const running = this.#checking.get(id)
    if (running) return running
    if (this.#closing) return Promise.reject(new RequestError('busy', 'The engine is shutting down'))
    const work = this.#checkNow(id, duringMaintenance).finally(() => this.#checking.delete(id))
    this.#checking.set(id, work)
    return work
  }

  async #checkNow(id: string, duringMaintenance = false): Promise<Account> {
    const account = this.#store.usableAccount(id)
    if (!duringMaintenance) this.#ensureCliReady(account.family)
    // The provider said from when on it answers again how much is left: until then it is not asked, whoever wants to know,
    // because each question too many makes it wait longer. Never longer than that can be, also after the clock changed.
    const { why, retryAt } = account.info?.limitsProblem ?? {}
    const now = Date.now()
    const isLeftAlone = why === 'busy' && !!retryAt && retryAt > now && retryAt - now <= MOST_ALONE_MS
    try {
      return this.#store.saveAccountInfo(id, await this.#ask(account, !isLeftAlone))
    } catch (error) {
      if (this.#store.getAccount(id).removedAt === null)
        this.#store.limitsUnsaid(id, limitsProblemOf({ text: error instanceof Error ? error.message : String(error) }))
      throw error
    }
  }

  /** What the provider said about the limits of a login beside an answer to its agent. */
  #heardLimits(id: string, said: SaidLimit[]): void {
    if (this.#store.sayLimits(id, said)) return
    const { checkedAt } = this.#store.getAccount(id)
    if (this.#closing || Date.now() - (checkedAt ?? 0) < CHECKED_LATELY_MS) return
    this.#join(id).catch(() => {}) // somebody else may be signed in: the check says who
  }

  /** What the CLI says about the account now, which is not kept yet. */
  async #ask(account: Account, limits = true): Promise<AccountInfo> {
    try {
      const keyCommand = account.kind === 'key' ? this.#secrets.command(account.id) : null
      return await this.#adapters[account.family].check(account, keyCommand, { limits })
    } catch (error) {
      if (error instanceof RequestError) throw error
      throw new RequestError('internal', `${account.label} could not be checked: ${(error as Error).message}`)
    }
  }

  /**
   * What runs the CLI of a kind of agent now, for an update of it, which waits only for its own agents, as the owner
   * chose on 2026-12-19 (E1): the turns that work with it, and whether something short runs it: a sign-in or a check
   * of an account of it, or a title, a review or the Decider with an agent of it. What runs another CLI counts for
   * nothing, and neither does a turn that waits for the update itself, or a merge that waits for the CI of GitHub.
   */
  cliWork(family: Family): { turns: string[]; other: boolean } {
    const ofFamily = (accountId: string) => this.#store.getAccount(accountId).family === family
    const own = (one: { family: Family }) => one.family === family
    const turns = [...this.#running.keys()].filter((id) => {
      const turn = this.#awaitingCli.has(id) || this.#awaitingRoom.has(id) ? null : this.#store.findTurn(id)
      return !!turn && ofFamily(turn.accountId)
    })
    const other =
      this.signIns.runs(family) ||
      [...this.#checking.keys()].some(ofFamily) ||
      [...this.#titling].some(own) ||
      [...this.#reviewing].some(own) ||
      (this.#decider?.runs(family) ?? false)
    return { turns, other }
  }

  /** Tells `listener` each time a turn has ended and left, so that what waited for it looks again at once. */
  whenTurnEnds(listener: () => void): void {
    this.#turnEnded = listener
  }

  #ensureCliReady(family: Family): void {
    ensureCliReady(this.#dataDir, family)
  }

  /**
   * Until Vecdo has installed or updated the CLI of this kind of agent, as the owner chose on 2026-12-19 (E1): the turn
   * waits for it and starts on the new version, instead of failing. The chat says so. A stop ends the wait.
   */
  async #cliReady(turn: Turn, running: Running, family: Family): Promise<void> {
    if (family === 'echo') return
    const maintenance = cliMaintenance(this.#dataDir, family)
    if (!maintenance) return
    this.#awaitingCli.add(turn.id)
    try {
      const doing = maintenance === 'update' ? 'updating' : 'installing'
      this.#notice(
        turn,
        `Vecdo is ${doing} ${FAMILY_NAMES[family]}. The agent starts when that is done, on the new version, without a restart.`,
      )
      await this.asleep(turn, () => this.#untilCliReady(family, () => running.stoppedBy !== null))
    } finally {
      this.#awaitingCli.delete(turn.id)
    }
  }

  /**
   * What Vecdo Bot and other agents start waits in the line of what goes on by itself, as the owner asked on 2026-12-26:
   * no number says how many agents work at once, only how much `room` the computer has.
   */
  useLine(line: Pick<GoingOn, 'inTurn' | 'outOfTurn'>, room: Room): void {
    this.#line = line
    this.#room = room
  }

  /**
   * How many agents work on this computer now, and how many of these began within so long a time. Not one that only
   * waits, nor Vecdo Bot, which runs no command.
   */
  agents(withinMs: number): { working: number; begun: number } {
    const since = Date.now() - withinMs
    const began = [...this.#running].flatMap(([id, { begunAt }]) => {
      if (this.#awaitingRoom.has(id) || this.#awaitingCli.has(id) || this.#store.isIdle(id)) return []
      const turn = this.#store.findTurn(id)
      return turn?.status === 'running' && !this.#isBot(turn.chatId) ? [begunAt ?? turn.createdAt] : []
    })
    return { working: began.length, begun: began.filter((at) => at > since).length }
  }

  /** Whether the agent of a turn has not begun, because this computer has no room for it yet. */
  waitsForRoom(turnId: string): boolean {
    return this.#awaitingRoom.has(turnId)
  }

  /** When the agent of a turn could begin that had waited for room, which is no event of its turn. `null`: it never did. */
  begunAt(turnId: string): number | null {
    return this.#running.get(turnId)?.begunAt ?? null
  }

  /**
   * Before the agent of a turn begins that Vecdo Bot, another agent or the time of a follow-up started: until it is its
   * turn and this computer has room for it. The turn runs already, so that the end of the engine cuts it off like any
   * other, and it goes on after that. A stop or a pause ends the wait, and so does the user when they write there.
   */
  async #untilRoom(turn: Turn, running: Running): Promise<void> {
    const line = this.#line
    if (!line) return
    let mayGo = false
    let isItsTurn = false
    const isOver = () => mayGo || running.stoppedBy !== null || this.#closing
    const go = () => {
      mayGo = true
      running.wake?.()
    }
    const start = () => {
      isItsTurn = true
      go()
      return true
    }
    // First of all, so that the line does not take this one for an agent that works already.
    this.#awaitingRoom.set(turn.id, go)
    line.inTurn(turn.chatId, { wanted: () => !isOver(), start, room: this.#room })
    if (isOver()) return void this.#awaitingRoom.delete(turn.id)
    try {
      while (!isOver()) await this.#sleep(running, ROOM_LOOK_MS)
    } finally {
      running.begunAt = Date.now()
      // Where the user wrote there meanwhile, they want it to go on with the login that it has.
      running.asksLogin = isItsTurn
      this.#awaitingRoom.delete(turn.id)
      line.outOfTurn(turn.chatId)
    }
  }

  /**
   * Waits while Vecdo installs or updates the CLI of this kind of agent, for what starts an agent by itself, like a
   * review: it runs after it, instead of failing because of an update that nothing waited with for it. Gives what is
   * still done to the CLI when the wait was given up, by `stopped` or because the engine ends.
   */
  async #untilCliReady(
    family: Family,
    stopped: () => boolean = () => false,
  ): Promise<'install' | 'update' | undefined> {
    if (family === 'echo') return undefined
    while (cliMaintenance(this.#dataDir, family) && !stopped() && !this.#closing) await sleep(CLI_READY_MS)
    return cliMaintenance(this.#dataDir, family)
  }

  /** Signs an account in, in its CLI. `by`: who asked for it, with whom it ends, like the app that was closed. */
  async login(id: string, by: Asker = this): Promise<Account> {
    const account = this.#store.usableAccount(id)
    this.#ensureCliReady(account.family)
    if (account.kind === 'key')
      throw new RequestError('invalid', `"${account.label}" uses an API key, it has no sign-in`)
    const made = account.home !== null && isInside(join(this.#dataDir, 'accounts'), account.home)
    return this.signIns.start(account, by, {
      fresh: made && !account.info?.signedIn,
      finish: async (signal) => {
        // One from before the sign-in would keep its older answer after this one.
        await this.#checking.get(id)?.catch(() => {})
        const info = await this.#ask(account)
        signal.throwIfAborted() // cancelled meanwhile: nobody signed in, so nothing of it is kept
        // Signed in through Vecdo on purpose: this is who the account is now.
        const signed = this.#store.saveAccountInfo(id, info, info.signedIn)
        if (!info.signedIn) throw new RequestError('unauthorized', `${account.label} is still not signed in`)
        return signed
      },
      // A check of its own, like that of the page of accounts, may have seen the login before it was taken away.
      signedOut: () => this.check(id),
    })
  }

  /** How the sign-in of an account that waits gets its answer, where a code can be one. */
  signInState(id: string): SignInState | null {
    const account = this.#store.usableAccount(id)
    return this.#adapters[account.family].signInState?.(account) ?? null
  }

  async signInByCode(id: string): Promise<Record<string, never>> {
    const account = this.#store.usableAccount(id)
    await this.#adapters[account.family].signInByCode?.(account)
    return {}
  }

  /** The code of the user, which goes to the CLI alone. */
  async signInCode(id: string, code: string): Promise<Record<string, never>> {
    const account = this.#store.usableAccount(id)
    const adapter = this.#adapters[account.family]
    if (!adapter.giveSignInCode) throw new RequestError('invalid', 'This agent takes no code')
    await adapter.giveSignInCode(account, code)
    return {}
  }

  /** The code that the user enters in their browser, which goes to their app alone. */
  deviceCode(id: string): DeviceCode | null {
    const account = this.#store.usableAccount(id)
    return this.#adapters[account.family].deviceCode?.(account) ?? null
  }

  async openDevicePage(id: string): Promise<Record<string, never>> {
    const account = this.#store.usableAccount(id)
    await this.#adapters[account.family].openDevicePage?.(account)
    return {}
  }

  signInByBrowser(id: string): Record<string, never> {
    const account = this.#store.usableAccount(id)
    this.#adapters[account.family].signInByBrowser?.(account)
    return {}
  }

  /** "Use it here": the account is the login its CLI has now, after the terminal signed in with another one. */
  async follow(id: string): Promise<Account> {
    const checked = await this.check(id)
    if (!checked.info?.signedIn) throw new RequestError('unauthorized', `${checked.label} is not signed in`)
    return this.#store.saveAccountInfo(id, checked.info, true)
  }

  /** What shows in Vecdo what a command of an agent would open in another app. */
  useOpenHere(openHere: OpenHere): void {
    this.#openHere = openHere
  }

  /** Who reads the lines of agents before anybody is asked about them has to know with which login one works, and what ran. */
  useLines(lines: Pick<LinesRead, 'starts' | 'begins' | 'changes' | 'ended'>): void {
    this.#lines = lines
  }

  /**
   * Before a command of the agent of a turn: one that only waited has given its place to others, and runs nothing more
   * before it has one again (bot-places.ts). Not a reviewer, which has a time of its own. `isTool`: a tool of the hub is
   * about to run it.
   */
  async untilPlace({ id }: Turn, isTool = false): Promise<void> {
    const running = this.#running.get(id)
    if (!running?.places || this.botPlaces.mayRun(id)) return
    const comes = this.botPlaces.comes(id, running.places.over)
    const waiting = isTool ? 'toolsWait' : 'commandsWait'
    running[waiting] = (running[waiting] ?? 0) + 1
    // It has not run, so neither a pause nor another account that the user chose need wait for the end of this step.
    running.makeWay?.()
    running.settle?.()
    try {
      await comes
    } finally {
      running[waiting] = (running[waiting] ?? 1) - 1
    }
  }

  /**
   * A command of a turn is about to run outside the guard of its task, where it may change another computer: also one in
   * which the policy found nothing, as it was to run in the guard. One that uses much of this computer has its place at
   * once (command-places.ts), because somebody has just let it go on. Gives what says that it has ended.
   */
  beginsOutside({ id }: Turn, command: string, where: HeavyPlace): () => void {
    this.#lines?.changes(id)
    const running = this.#running.get(id)
    if (!running) return () => {}
    const { places } = running
    const step = randomUUID()
    places?.of(step, command, where)
    places?.begins(step)
    running.outside = (running.outside ?? 0) + 1
    return () => {
      running.outside = (running.outside ?? 1) - 1
      places?.ended(step)
    }
  }

  /** What a project has on this computer already is told to its tasks, and sees what their commands reach. */
  useLocalSetup(local: Pick<LocalSetup, 'after' | 'tell'>): void {
    this.#local = local
  }

  /** What knows where the user stopped the work, so that nothing goes on there before they say so. */
  useEnough(enough: Gate): void {
    this.#enough = enough
  }

  /** What looks after the documents that work leaves behind, where that work ends. */
  useDocs(docs: Docs): void {
    this.#docs = docs
  }

  /** What checks need of the project on this computer, like its database, it brings up. */
  useServices(services: Pick<ProjectServices, 'lacking' | 'bringUp'>): void {
    this.#services = services
  }

  /** Beside the turn, which never waits for it. */
  #lookAfter(chatId: string, when: 'working' | 'still' | 'over'): void {
    this.#local
      ?.after(chatId, when)
      .catch((error) => console.error('What a command reached could not be looked at', error))
  }

  /** The Decider answers the end of a turn the way the user would, when the user has turned it on. */
  useDecider(decider: Decider): void {
    this.#decider = decider
  }

  /**
   * `decider`: the Decider writes in the place of the user, to go on with what the agent asked. `vecdo`: Vecdo goes on
   * after a limit or a shutdown. `automation`: Vecdo sends the words of an automation at one of its times, after `note`,
   * which tells the agent about the run. A follow-up: Vecdo sends what an agent planned for this time, after `note`.
   * `task`: the agent of another task writes, as the user allowed, so it counts like the user but is not their words.
   * `bot`: Vecdo Bot writes to a task that it leads, like `task`, and the agent there is told that it is the bot.
   * `voice`: what the user said to Talk, after it was on their screen (`voice-talk.ts`). It counts like the user, and the
   * agent is told that it was heard, not written.
   * `correction`: what the user wants instead of an answer of the Decider, in a message that Vecdo puts together.
   * `resume`: the user resumed the task that they had paused, and Vecdo sends the words to go on: the turn may do what
   * the paused one could, no more, and gets what that one waited for.
   * `moved`: Vecdo goes on with another login, because the user paused the account that worked on the task
   * (`account-pauses.ts`): after a pause like `resume`, else like `vecdo`.
   * `byHand`: the user chose the account themselves, so it may be one that they paused. Nobody else starts on such an
   * account: not Vecdo, the Decider, an automation at its time, a follow-up or the agent of a task. It follows from who
   * starts the turn, which the engine knows, never from what the request says.
   * `woke`: Vecdo wakes the chat with what it wrote about the tasks that the chat started (`wakes.ts`), as `vecdo`.
   * `letDo`: Vecdo tells the task that the user lets it do a step of their list (`let-do.ts`), with which one. They wrote
   * nothing, so nothing takes it for their words, and it may do no more than what was before it there.
   * `passes`: which messages of the user Vecdo Bot passes on with it (`passed-on.ts`), whose words count in this chat too.
   * `phone`: the phone that the user wrote it on, whose name the chat says beside it (`phones.ts`).
   * `wentOn`: nobody answered what the task asked, so Vecdo lets it go on with what its agent recommended (`late-asks.ts`).
   */
  start(
    params: Params<'turn.start'>,
    by: TurnBy = 'user',
    note = '',
    news: News[] = [],
    woke: Woke | null = null,
    byHand = by === 'user' || by === 'correction' || by === 'resume',
    letDo: LetDo | null = null,
    passes: readonly PassedOn[] = [],
    /** The user themselves lets it work with the account, so also with an API key that they did not tick. */
    pressed = BY_HAND.has(by),
    phone: OfPhone | null = null,
    wentOn: WentOn | null = null,
  ): Turn {
    const existing = this.#store.findTurn(params.id) ?? this.#store.findMessage(params.chatId, params.id)
    if (existing) return existing
    if (this.#closing) throw new RequestError('busy', 'The engine is shutting down')
    // After "Pause all", or the stop of Vecdo Bot for what it leads, no agent makes another one begin.
    if ((by === 'task' || by === 'bot') && (this.#store.held() || this.#store.heldWithBot(params.chatId)))
      throw new RequestError('invalid', 'The user paused it, so it does not begin')
    // Nobody goes on with what the user stopped but the user, whatever would begin it, here or one day (enough.ts).
    const isTheirs = this.#enough?.holds(params.chatId, woke ? 'wake' : by, byHand)
    if (isTheirs) throw new RequestError('invalid', isTheirs)
    // What another task, Vecdo Bot, the Decider or Vecdo itself writes in a chat never has a value that the chat keeps as
    // a secret. The words of the user stay as they are.
    if (typeof by === 'object' || BY_OTHERS.has(by)) {
      params = { ...params, text: this.#store.quoted(params.chatId, params.text) }
    }
    // Vecdo Bot works for its user and for what happened, and for nobody else who could write in its chat.
    const bot = this.#isBot(params.chatId)
    if (bot && by !== 'user' && !(by === 'vecdo' && woke))
      throw new RequestError('invalid', 'Only its user writes to Vecdo Bot, and only the app wakes it')
    // While the agent works, the message goes to it, and it takes it in at its next step.
    const { lastTurn, workspaceId: taskId } = this.#store.getChat(params.chatId)
    // A wake-up is a turn of its own, which says that Vecdo wrote it: never a message in a turn that someone else began.
    if (woke && lastTurn?.status === 'running') throw new RequestError('busy', 'The chat works, so it is told later')
    const task = this.#store.getWorkspace(taskId)
    if (task.archivedAt !== null) {
      throw new RequestError('invalid', `"${task.name}" is archived. Restore it to go on, and its folder comes back.`)
    }
    // Two agents would write the same files and the same conversation. That of Vecdo Bot has neither.
    if (!bot && this.hangs(params.chatId)) throw new RequestError('busy', STILL_THERE)
    const working = lastTurn?.status === 'running' ? this.#running.get(lastTurn.id) : undefined
    // A turn that runs in the store but nowhere in the engine was left behind by an error of Vecdo: it ends, so that the
    // chat goes on with this message instead of refusing it.
    if (lastTurn?.status === 'running' && !working) this.#endLeftBehind(lastTurn)
    // Which message the user replies to, found before anything is kept.
    const quote = by === 'user' && params.replyTo ? quoteFor(this.#store, params.chatId, params.replyTo) : null
    // What the chat asks the user closes with this message, and what that does not answer stays theirs (asks.ts).
    const leaves = asksBefore(this.#store, this.#store.getChat(params.chatId), by)
    // Words of another task that they quote carry what that one read from outside, once the message is taken and before
    // an agent does anything with it: one that is refused brings nothing here.
    const carries = () => {
      // What Vecdo showed as left out the bot reads without a word of the agent that wanted it (`stepsRepliedTo`).
      if (quote && !(bot && quote.steps)) {
        const said = quote.who === 'user' ? null : this.#store.eventAt(quote.chatId, quote.seq)?.turnId
        this.#authority?.spreads(quote.chatId, params.chatId, said, true)
      }
      leaves()
      // They are there, and say how it goes on. What they write on a phone lets nothing go on.
      if (by === 'user' && phone === null) this.#store.asksNoMore(params.chatId)
    }
    // The places are looked at and the files kept before the message is stored.
    const lookAt = sharedWith(this.#dataDir)
    const shared = (params.folders ?? []).map((path) => lookAt(path))
    const files = this.#attachments.keep(params.attachments ?? [])
    const chips = textChips(
      params.text,
      params.chips ?? [],
      files.map(({ id }) => id),
      (params.folders ?? []).flatMap((given, index) => {
        const folder = shared[index]
        return folder ? [{ given, path: folder.path }] : []
      }),
      (params.chips ?? []).some(({ secret }) => secret !== undefined)
        ? this.#taskSecrets
            .list(params.chatId)
            .map(({ name }) => ({ name, path: this.#taskSecrets.pathOf(params.chatId, name) }))
        : [],
      // What was chosen from a list counts only in what the user themselves writes to Vecdo Bot (references.ts).
      bot && by === 'user',
    )
    const message = { files, folders: shared, chips, by, note, quote, letDo, passes, phone }
    const added = lastTurn && working ? this.#add(lastTurn.id, params, message) : null
    if (added) {
      carries()
      // What the user wants never waits for room, nor for a place.
      if (by === 'user' || by === 'voice') this.#awaitingRoom.get(lastTurn?.id ?? '')?.()
      if (BY_HAND.has(by) || by === 'letDo') this.botPlaces.theirs(added.id)
      return added
    }
    // An API key that nobody chose for the chat is left for the first login that has something again.
    const key = this.#store.getAccount(params.accountId)
    const login = pressed ? undefined : loginFirst(this.#store, params.chatId, key, params.model)
    if (login) params = { ...params, accountId: login.id }
    const account = this.#mayWork(params, byHand)
    const { workspaceId } = this.#store.getChat(params.chatId)
    const { path: cwd, branch, copy } = this.#store.getWorkspace(workspaceId)
    const folders = this.#workspaces.folders(workspaceId)
    // A task that goes on after a pause may do what its paused turn could: what the user wrote keeps the rights of the
    // user, and what Vecdo sent, like the run of an automation that only reports, keeps its limits.
    const goesOnPaused = by === 'resume' || by === 'moved'
    const resumes = goesOnPaused && lastTurn?.status === 'paused' ? { from: lastTurn } : null
    const byUser =
      by === 'user' ||
      by === 'voice' ||
      by === 'task' ||
      by === 'bot' ||
      by === 'correction' ||
      (resumes !== null && this.#userBegan(resumes.from))
    // What a run of an automation may do counts for what Vecdo sends in its task, not for what the user writes there.
    const automation = !byUser && task.automationId ? this.#store.findAutomation(task.automationId) : undefined
    const run = automation && this.#store.runOfChat(params.chatId)
    // What Vecdo goes on with after a follow-up, like after a limit, may do no more than the follow-up.
    // A wake-up is no such going on: it tells of tasks that the user allowed, and takes neither the limits nor the
    // place of a follow-up that happened to be the last turn there.
    const goesOn =
      !woke && (by === 'vecdo' || by === 'decider' || by === 'letDo' || goesOnPaused)
        ? lastTurn && this.#store.followUpOf(lastTurn.id)
        : undefined
    const followUp = typeof by === 'object' ? by : goesOn
    const mode = bot || followUp?.onlyReads ? 'report' : run && automation.mode !== 'ask' ? automation.mode : null
    // A run that only reports works in the data guard with its folders closed, also in a project with Full access, and so
    // does Vecdo Bot, always.
    const readOnly = mode === 'report'
    // With the repositories that hold their commits, of whose history only the task's branch may change. A broken
    // folder of another repository stays closed.
    // And the branches that the task made itself in earlier turns (turn-git.ts).
    const made = (path: string) => this.#store.madeBranches(workspaceId, path)
    const git = readOnly ? '' : gitCommonDir(cwd)
    const repositories = folders.filter(({ repository }) => repository)
    const writable = readOnly
      ? []
      : [
          git,
          ...[branch, ...made(cwd)].map((name) => ownBranch(git, name)),
          ...repositories.flatMap((folder) => openFolder(folder, made(folder.path))),
        ]
    const paths = folders.map(({ path }) => path)
    // A chat that continues one of a CLI takes over that conversation, until it has one of its own.
    // Vecdo Bot begins anew each time, with what the engine wrote for this turn (vecdo-bot.ts).
    const session = bot
      ? null
      : (this.#store.findSession(params.chatId, account.family) ??
        this.#store.continued(params.chatId, account.family) ??
        null)
    const told = bot ? '' : this.#toAgent(params.chatId, { ...params, quote, files, folders: shared, by, passes })
    const { before, late } = this.#before(params.chatId, { text: params.text, told, again: params.again })
    const words = bot
      ? note + this.#toBot(params, files, shared, by, quote, phone)
      : (by === 'automation' || typeof by === 'object' ? note : '') +
        managedNote(this.#store, this.#store.getChat(params.chatId), account) +
        (this.#enough?.note(params.chatId, by, params) ?? '') +
        told
    const text = before(session) + words

    const also = [woke, quote, letDo, passes, phone, wentOn] as const
    const turn = this.#store.startTurn(params, files.map(meta), by, shared, news, chips, ...also)
    carries()
    if (login) this.#notice(turn, leavesKey(key, login))
    if (goesOn) this.#store.changeFollowUp(goesOn.id, { turnId: turn.id })
    this.#warnOfSecrets(turn, params.text)
    // The words to go on after a pause are Vecdo's, not an answer of the user to what the Decider said.
    if (byUser && !goesOnPaused && !bot) this.#decider?.heard(turn)
    // Only what the user sends is what a new conversation starts with, not what the Decider or Vecdo goes on with.
    if (by === 'user' && !bot) this.#store.noteUse(account, params.model, params.effort ?? null)
    const log = createWriteStream(join(this.#logDir, `${turn.id}.jsonl`), { mode: 0o600 })
    log.on('error', (error) => console.error(`The log of turn ${turn.id} is incomplete`, error))
    // Also after an error, which closes it.
    const written = new Promise<void>((resolve) => log.once('close', resolve)).then(() => {
      this.#writingLogs.delete(turn.id)
    })
    this.#writingLogs.set(turn.id, written)
    const token = this.#hub.open(turn, { id: run?.id ?? null, onlyReads: readOnly })
    // Full access, which the user gave the project: its agent works without the data guard, as in their own terminal.
    // A task that Vecdo Bot leads works in the minimum guard then, or in the data guard where there is no such one.
    const { unguarded, led } = accessOf(this.#store, task.projectId, params.chatId)
    if (unguarded && !readOnly) this.#store.setUnguarded(turn, true)
    // What git has before a turn in the guard, to keep after it what the guard leaves open to git (turn-git.ts). The
    // agent waits for it, and nobody else: it begins once whoever wrote has their answer.
    const kept = readOnly || unguarded ? [] : [{ path: cwd, branch }, ...repositories]
    const gitIsRead = nextRound().then(() =>
      Promise.all([
        Promise.all(kept.map(({ path, branch }) => gitAtStart(path, [branch, ...made(path)]))),
        readOnly || copy ? null : this.#ownBranches.begins(turn),
      ]),
    )
    const input = {
      ...{ model: params.model, effort: params.effort ?? null, cwd, writable, readOnly, unguarded, key: null },
      ...{ led, onlyHub: bot, docker: readOnly ? null : this.#dockerOf(turn), marks: this.marksFor(params.chatId) },
      ...{ instructions: '', withoutConversation: '', skills: this.#skills.folders(cwd) },
      hub: { url: `${this.#hub.url}/mcp`, token },
      // Like Figma, which lets only certain apps sign in: the CLIs on its list connect themselves.
      direct: bot ? [] : this.#hub.direct(),
      useTool: async (server: string, tool: string, args: Record<string, unknown>): Promise<Permission> => {
        if (readOnly) return { allowed: false, message: onlyReports(`use ${tool} of ${server}`) }
        const shown = this.#decisions.hideIn(turn, args)
        const { detail, cut } = toolDetail(shown, args)
        const whole = `${server}: ${tool}\n${JSON.stringify(shown, null, 2)}`
        const asking = { onPhone: 'same' as const, fate: toolFate(tool, { args }), whole, cut }
        return this.#decisions.allowTool(turn, `Use ${tool} of ${server}`, detail, null, asking)
      },
      signedIn: (server: string, signedIn: boolean) => this.#hub.heard(account.id, server, signedIn),
      limitsSaid: (said: SaidLimit[]) => this.#heardLimits(account.id, said),
      log: (line: string) => void log.write(`${line}\n`),
      // A question would keep Vecdo Bot waiting, and everything that happens with it: it asks in its answer.
      ask: async (question: Question, inWords = false) => {
        if (bot) throw new Error('Ask the owner at the end of your answer.')
        const id = randomUUID()
        running.questions = (running.questions ?? new Set()).add(id)
        const answer = await this.#decisions.ask(turn, question, id)
        return (inWords && this.#decisions.toldAnswer(id, answer)) || answer
      },
      permit: async (
        command: string,
        said?: string | null,
        about?: string | null,
        shell?: Dialect,
        tool?: string,
      ): Promise<Permission> => {
        const asked = Date.now()
        const isThere = this.#decisions.whileThere(turn)
        await this.untilPlace(turn)
        if (!isThere()) throw new TurnEnded()
        // Where nobody says it, it is judged as in the folder of the task, but counts as nothing that ran there.
        const folder = said ?? undefined
        // What the command would open in another app, Vecdo shows itself. Not for a run that only reports.
        const instead = readOnly ? null : await this.#openHere?.instead(turn, command, cwd, folder, shell)
        if (instead) return { allowed: false, message: instead.message }
        const waits = this.waitsForUser(turn, command, said)
        if (waits) return { allowed: false, message: waits }
        const leaks = readOnly ? null : await this.leaksInPush(turn, command, paths, folder, shell, asked)
        if (leaks) return { allowed: false, message: leaks }
        const where = { folders: paths, folder: said === null ? null : resolve(cwd, said ?? ''), dialect: shell }
        // Only by the id of its step it is known when it ends.
        const place = tool === undefined ? undefined : running.places?.of(tool, command, where)
        return this.#decisions.permit(turn, command, paths, said, about, mode, shell, !unguarded, isThere, place)
      },
    }
    const attachments = [...late, ...files].map(({ name, mediaType, path, size }) => ({ name, mediaType, path, size }))
    const running: Running = {
      ...{ before, words, attachments },
      ...{ run: null, worker: null, messages: [], stoppedBy: null, stoppedFor: null, next: null, makeWay: null },
      goesAlong: [],
      ...{ done: Promise.resolve(), over: Promise.resolve(), clock: null, leave: () => {}, left: null },
      ...{ check: null, toldChecking: '', declined: false },
      ...{ pausing: null, safe: null, settle: null, wake: null, own: new Set<string>(), resumes },
      chosen: pressed ? account.id : null,
      docker: input.docker !== null,
      // A turn that Vecdo goes on with after a restart keeps the tries of the one that was cut off.
      tries:
        (by === 'vecdo' || by === 'moved') && lastTurn?.status === 'interrupted' ? this.#triesOf(lastTurn) : noTries(),
    }
    this.#running.set(turn.id, running)
    // What the user begins themselves has its place, also a follow-up that they start by hand or what they let it do.
    const isBegunByThem = pressed || by === 'letDo' || (typeof by === 'object' && byHand) || wentOn?.pressed === true
    const goesOnLate = wentOn !== null && !wentOn.pressed
    const isLined = !byHand && (by === 'bot' || by === 'task' || typeof by === 'object' || goesOnLate)
    this.botPlaces.begins(turn, { isTheirs: isBegunByThem, isLined })
    if (unguarded && !led && !readOnly) this.#unguarded.add(turn.id)
    const turnInput: TurnInput = { ...input, account, session, text, attachments }
    if (byUser) this.#title(turn, turnInput, 'started')
    let looked: Promise<void> | null = null
    /** What became of the env files and of git: looked at once, when nothing of the turn changes them any more. */
    const look = () => {
      looked ??= this.#decisions
        .settleEnv(turn)
        .catch((error) => console.error(`What became of the env files after turn ${turn.id} could not be told`, error))
        .then(async () => this.#gitAfter(turn, workspaceId, (await gitIsRead)[0]))
        .then(() => this.#ownBranches.ended(turn.id))
        .catch((error) => console.error(`Which branch turn ${turn.id} made could not be told`, error))
      return looked
    }
    const { promise: left, resolve: goOnWithout } = Promise.withResolvers<void>()
    running.leave = () => {
      if (running.left || !this.#running.delete(turn.id)) return
      running.left = { there: mayChange(running) }
      this.#left.set(turn.id, running)
      this.#hub.close(token)
      running.places?.close()
      this.botPlaces.ends(turn.id)
      this.#endWithout(turn, running)
      // While its agent is still there, this waits for its end like after any turn.
      if (!running.left.there) void look()
      goOnWithout()
      this.#tellEnded()
    }
    const work = () => {
      this.botPlaces.starts(turn.id)
      return gitIsRead.then(() => this.#work(turn, running, turnInput))
    }
    running.done = (isLined ? this.#untilRoom(turn, running).then(work) : work())
      .catch((error) => {
        console.error(`Turn ${turn.id} could not be finished`, error)
        // Every turn ends, also when Vecdo itself fails, or its chat could never go on.
        try {
          this.#endLeftBehind(turn, error)
        } catch (failed) {
          console.error(`Turn ${turn.id} could not be ended`, failed)
        }
      })
      .then(look)
      .finally(() => {
        if (running.clock) clearTimeout(running.clock)
        this.#running.delete(turn.id)
        this.botPlaces.ends(turn.id)
        this.#left.delete(turn.id)
        this.#unguarded.delete(turn.id)
        // Only now where its turn had ended without it (`leave`). While the engine ends, nobody hears it any more.
        if (!this.#closing) this.#store.setUnguarded(turn, false)
        this.#decisions.cancel(turn.id) // the agent ended without waiting for the answer
        this.#hub.close(token)
        log.end()
        if (running.left?.there) this.#sayGone(turn)
        this.#tellEnded()
      })
    running.over = Promise.race([running.done, left])
    // What works on the turn has its own object of it, by which the store knows it when the turn ends without it.
    return { ...turn }
  }

  /** What waited for the end of a turn looks again. That it cannot, like while the engine ends, is nothing of the turn. */
  #tellEnded(): void {
    try {
      this.#turnEnded()
    } catch (error) {
      console.error('What waited for the end of a turn could not look again', error)
    }
  }

  /**
   * Ends a turn whose time to stop is over (`STOP_WITHIN_MS`), as paused or as stopped, and says so in its chat. From here
   * on the store takes nothing more from what still works on it.
   */
  #endWithout(turn: Turn, running: Running): void {
    this.#decisions.cancel(turn.id)
    this.#store.leave(turn)
    const now = this.#store.findTurn(turn.id)
    // Its end is in the chat already, and only what Vecdo does after it takes so long.
    if (now?.status !== 'running') return
    const there = running.left?.there ?? true
    this.#notice(now, didNotEnd(this.#stopWithinMs, running.stoppedBy === 'pause', there), there)
    this.#end(now, running, running.stoppedBy ?? 'user')
    const { workspaceId } = this.#store.getChat(turn.chatId)
    this.#context.refresh(workspaceId).catch((error) => {
      console.error(`The notes of ${workspaceId} could not be brought up to date`, error)
    })
  }

  /** The agent that was still there when its turn ended without it has ended too: nothing holds up its task any more. */
  #sayGone(turn: Turn): void {
    try {
      if (this.#closing || this.#store.findChat(turn.chatId)?.lastTurn?.id !== turn.id) return
      this.#notice(turn, HAS_ENDED)
    } catch (error) {
      console.error(`That the agent of turn ${turn.id} has ended could not be said`, error)
    }
  }

  /**
   * Whether the last agent of a chat did not end when it was told to and is still there, so that nothing new starts in
   * it: it may still change files.
   */
  hangs(chatId: string): boolean {
    return [...this.#left].some(([id, running]) => this.#store.findTurn(id)?.chatId === chatId && mayChange(running))
  }

  /**
   * After a turn in the guard: what `afterTurn` keeps, told in the chat, and the branches that the task made, for the
   * next guard.
   */
  async #gitAfter(turn: Turn, workspaceId: string, before: (GitAtStart | null)[]): Promise<void> {
    for (const start of before) {
      if (!start) continue
      try {
        const done = await afterTurn(start)
        this.#store.keepMadeBranches(workspaceId, start.folder, done.made)
        const told = toldAfterTurn(done)
        if (told) this.#notice(turn, told.text, told.needsYou)
      } catch (error) {
        console.error(`What git had before the turn could not be kept in ${start.folder}`, error)
      }
    }
  }

  /**
   * A message as Vecdo Bot reads it: what came with it as facts of Vecdo, and the words of its user last, so that no line
   * that they pasted can stand where Vecdo says what they chose. The signs in the words name nothing by themselves.
   */
  #toBot(
    { id, text, about = null }: Params<'turn.start'>,
    files: Kept[],
    folders: SharedFolder[],
    by: TurnBy,
    quote: Quote | null,
    phone: OfPhone | null,
  ): string {
    const words = askedAbout({ text, about })
    if (by !== 'user') return words
    const added = filesText(files, folders, (id) => this.#attachments.read(id))
    const writes = phone === null ? OWNER_WRITES : OWNER_WRITES_ON_PHONE
    return added + (quote ? this.#repliedInBot(quote) : '') + numberOf(id) + writes + words
  }

  #repliedInBot(quote: Quote): string {
    return quote.steps ? stepsRepliedTo(this.#steps?.meant(quote.chatId, quote.steps) ?? []) : ownerRepliesTo(quote)
  }

  /** A message as the agent of a task reads it: who writes, what it replies to, and what it names and brings. */
  #toAgent(chatId: string, { text, about = null, quote, files, folders, by, passes }: Said): string {
    const { path: cwd } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const meant = quote?.steps ? stepsForAgent(this.#steps?.meant(chatId, quote.steps) ?? [], true) : ''
    return (
      this.#asidesNote(chatId, by) +
      (meant || (by === 'user' ? this.#stepsNote(chatId) : '')) +
      whoWrites(by) +
      passedText(this.#store, by === 'bot' ? passes : []) +
      (quote && !meant ? repliesTo(quote) : '') +
      askedAbout({ text, about }) +
      this.#mentions(text, cwd, by) +
      attachedFiles(files) +
      sharedPlaces(folders)
    )
  }

  /**
   * The same of a message that is stored already and that its agent did not get. `null`: there is nothing to say again,
   * like of the words with which a task goes on, when nothing came with them, or of news of other tasks, which wake the
   * chat anew (wakes.ts). What the user lets the task do is said again only while they still let it.
   */
  #toAgentAgain(chatId: string, event: Stored): string | null {
    const { text, about, quote = null, folders = [], letDo, passes = [], fromPhone } = event
    const files = this.#filesOf(event)
    if (text === CONTINUE && !about && !quote && files.length === 0 && folders.length === 0) return null
    if (event.type === 'turn.started' && event.woke) return null
    if (letDo && !this.#isStillLet(chatId, letDo)) return null
    const said =
      this.#noteAgain(chatId, event) +
      this.#toAgent(chatId, { text, about, quote, folders, files, by: byOf(event), passes })
    return fromPhone === undefined ? said : asOnPhone(said)
  }

  /** Whether the user still lets a task do this: a step of their list, or the documents that it left behind. */
  #isStillLet(chatId: string, { decisionId, docs }: LetDo): boolean {
    if (docs) return this.#docs?.isDoing(chatId) === true
    return decisionId !== undefined && this.#store.findDecision(decisionId)?.aside?.state === 'allowed'
  }

  /** What stood before the words of a follow-up or of a run of an automation, as it is now, with what started that run. */
  #noteAgain(chatId: string, event: Stored): string {
    if (event.type !== 'turn.started') return ''
    const { followUp, automationId, news = [] } = event
    const full = this.#store.fullPermissionIn(chatId)
    if (followUp) return dueFollowUp(this.#store.getFollowUp(followUp.id), Date.now(), full)
    const automation = automationId ? this.#store.findAutomation(automationId) : undefined
    if (!automation) return startedByNews(news)
    const { name, mode, trigger, schedule } = automation
    const { branch, projectId } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const project = this.#store.getProject(projectId)
    const from = automation.from ?? project.branch ?? 'main'
    const hasOwn = mode === 'code' && project.git && automation.branch
    const own = hasOwn ? { name: branch, from, state: 'unknown' as const } : null
    const when = triggerWords(trigger, schedule)
    const byHand = this.#store.runOfChat(chatId)?.dueAt === null
    return startedByAutomation({
      ...{ name, mode, branch: own, news, full },
      when: byHand ? 'the user started it' : when.charAt(0).toLowerCase() + when.slice(1),
    })
  }

  #filesOf({ attachments = [] }: { attachments?: Attachment[] | undefined }): Kept[] {
    return attachments.map((file) => ({ ...file, path: this.#attachments.pathOf(file) }))
  }

  /**
   * What the agent is told about the skills and MCP servers that a message names with "/" and "@", and who names them:
   * the user, or Vecdo Bot in what it writes to a task.
   */
  #mentions(text: string, cwd: string, by: TurnBy): string {
    // What stands in words of Vecdo chooses nothing: a command that it names, or what an agent had asked, which it quotes.
    if (by === 'letDo' || by === 'vecdo' || !/(^|\s)[/@]\w/.test(text)) return ''
    const servers = this.#store.listMcpServers().map(({ name }) => name)
    return mentionsIn(text, this.#skills.list(cwd), servers, by === 'bot' ? 'Vecdo Bot' : 'The user')
  }

  /** Adds a message to a turn that runs. The event is stored first, then the agent gets it. */
  #add(
    turnId: string,
    params: Params<'turn.start'>,
    {
      files,
      folders,
      chips,
      by,
      note,
      quote,
      letDo,
      passes,
      phone,
    }: {
      files: Kept[]
      folders: SharedFolder[]
      chips: TextChip[]
      by: TurnBy
      note: string
      quote: Quote | null
      letDo: LetDo | null
      passes: readonly PassedOn[]
      phone: OfPhone | null
    },
  ): Turn | null {
    const { id, text, about = null } = params
    const running = this.#running.get(turnId)
    const message = { id, text, about, quote, attachments: files.map(meta), folders, chips, by, letDo, passes, phone }
    const turn = running && this.#store.addMessage(turnId, message)
    if (!running || !turn) return null
    this.#warnOfSecrets(turn, text)
    const bot = this.#isBot(turn.chatId)
    const said = bot
      ? note + this.#toBot(params, files, folders, by, quote, phone)
      : this.#toAgent(turn.chatId, { text, about, quote, files, folders, by, passes })
    // An agent that opens no files sees the pictures only when they come with the message.
    const attachments = bot ? files.map(({ name, mediaType, path, size }) => ({ name, mediaType, path, size })) : []
    running.messages.push({ id, text: said, attachments, given: false, read: false })
    // Where they had just marked its task as done, this is work as any other, and so is the turn from here on.
    running.pressed = false
    this.#give(running)
    // Nobody else reads it before the checks, the review and the fixes are over, or before the turn has ended.
    const isTheirs = by === 'user' || by === 'voice'
    if (isTheirs && (running.rounds || this.#store.stopOf(turn.chatId))) this.#enough?.hears(turn)
    if (isTheirs) running.closing?.()
    return turn
  }

  /** Whether a chat is the one of Vecdo Bot. */
  #isBot(chatId: string): boolean {
    return this.#store.getBot().chatId === chatId
  }

  /** Whether a turn works, and nobody has stopped it or pauses it, also while its agent still ends its step. */
  works(turnId: string): boolean {
    const running = this.#running.get(turnId)
    return running !== undefined && running.stoppedBy === null && !running.pausing
  }

  /** Whether the agent of a turn runs without any guard, as the user chose with Full access for a task of theirs. */
  isUnguarded(turnId: string): boolean {
    return this.#unguarded.has(turnId)
  }

  /** Whether the agent of a turn has done its work, and Vecdo has it checked, reviewed or fixed now. */
  inRounds(turnId: string): boolean {
    return this.#running.get(turnId)?.rounds === true
  }

  /**
   * What goes on in a turn now, for who would end it: its agent works, or only waits for its commands, or Vecdo has the
   * work checked, reviewed or fixed. `null`: nothing that is not ending already.
   */
  does(turnId: string): 'works' | 'rests' | 'checks' | 'review' | 'fixes' | null {
    const running = this.#running.get(turnId)
    if (!running || running.stoppedBy) return null
    if (!running.rounds) return running.resting ? 'rests' : 'works'
    return running.worker ? 'fixes' : running.run ? 'review' : 'checks'
  }

  /**
   * The user ended the work in the chat of a turn (enough.ts). Its checks, its review and its fixes end at once, and the
   * turn ends as finished, without a new round. An agent that still does its first work is stopped, as with Stop, unless it
   * says so `itself` and ends its answer, or they want this done first (`more`). `here`: they wrote it in this chat, so
   * its agent reads it too. What they wrote and no agent has read is not done any more, but with `more`: gives its ids.
   * `rests`: they stopped it only for now, so that waits until it goes on. `pressed`: they marked it as done, so no agent
   * is told of it, and nothing that ended by it begins anew, also where they take that back before the turn is over.
   */
  enough(
    turnId: string,
    { itself = false, more = false, here = false, rests = false, pressed = false } = {},
  ): string[] {
    const running = this.#running.get(turnId)
    const turn = this.#store.findTurn(turnId)
    if (!running || !turn) return []
    if (pressed) Object.assign(running, { pressed: true, staysCut: true })
    if (running.stoppedBy) return []
    const unread = more || rests ? [] : running.messages.filter(({ read }) => !read)
    for (const { id } of unread) this.took(turnId, id)
    if (running.rounds) this.#endRounds(turnId, running, itself, more && here)
    else if (more) return []
    else if (running.resting) this.#cut(turnId, running)
    // It ends when it has ended: who asks for this may be a tool of the turn itself.
    else if (!itself) void this.stop(turnId, 'user')
    return unread.map(({ id }) => id)
  }

  /** What the user wrote into a turn has done what it should, like stopping the work (enough.ts), so no agent reads it. */
  took(turnId: string, id: string): void {
    const message = this.#running.get(turnId)?.messages.find((one) => one.id === id)
    const turn = this.#store.findTurn(turnId)
    if (!turn || !message || message.read) return
    message.read = true
    this.#store.append(turn, { type: 'message.read', id })
  }

  /** Ends what runs for a turn whose agent has done its work, as the user wants no more of it. */
  #cut(turnId: string, running: Running): void {
    this.#endsHere(turnId, running)
    // A pause that waited for a step has nothing to wait for any more.
    if (running.pausing?.timer) clearTimeout(running.pausing.timer)
    running.pausing = null
    this.#decisions.cancel(turnId)
    running.places?.stops()
    this.#endsSoon(running)
    running.run?.stop()
    running.check?.abort()
    running.wake?.()
  }

  /** From here on nothing follows in a turn. Its end says what of it nobody finished. */
  #endsHere(turnId: string, running: Running): void {
    const does = this.does(turnId)
    if (does && does !== 'works') running.cut = does
    running.stoppedBy = 'enough'
  }

  /**
   * The same while Vecdo has the work of a turn checked, reviewed or fixed. An agent that fixes something ends what is half
   * done first, or takes it back, so that nothing is left broken, for as long as a pause waits for a step. `goesOn`: they
   * want something first that it has read itself, so it does that as any work, also after a limit or an error, and only
   * then nothing follows.
   */
  #endRounds(turnId: string, running: Running, itself: boolean, goesOn: boolean): void {
    const { worker } = running
    if (!worker || running.run !== worker) return void this.#cut(turnId, running)
    if (goesOn) {
      running.isLast = true
      return
    }
    this.#endsHere(turnId, running)
    this.#decisions.cancel(turnId)
    const isTold = () => worker.say?.({ id: randomUUID(), text: FINISH_HERE, attachments: [] }) ?? false
    const hears = itself || (!running.pressed && isTold())
    const until = Date.now() + (hears ? this.#pauseGraceMs : 0)
    // No command runs any more that waits for its turn, which would keep its agent from hearing this. What it still needs
    // to end or to take back what is half done runs at once.
    running.places?.hurries()
    this.botPlaces.theirs(turnId)
    const look = () => {
      if (running.worker !== worker || running.stoppedBy !== 'enough') return clearInterval(looks)
      const late = Date.now() - until
      if (late < 0 || (late < this.#pauseGraceMs && !this.#atSafePoint(running))) return
      clearInterval(looks)
      this.#cut(turnId, running)
    }
    const looks = setInterval(look, Math.min(1_000, this.#pauseGraceMs))
    looks.unref()
    look()
  }

  /** From here on nobody reads what the user writes into a turn, so the engine does, beside the checks and the review. */
  #inRound(turn: Turn, running: Running): void {
    // A merge has a run of its own.
    if (this.#running.get(turn.id) !== running) return
    running.rounds = true
    this.#enough?.hears(turn)
  }

  /**
   * Until the engine has read what the user wrote meanwhile: nothing begins, or ends, that this may change. `orWrites`: or
   * until they write more, where the agent gets that next.
   */
  async #untilRead(turnId: string, running: Running, orWrites = false): Promise<void> {
    const isUnread = () => orWrites && running.messages.some(({ read }) => !read)
    for (;;) {
      const reads = this.#enough?.read(turnId)
      if (!reads || running.stoppedBy || isUnread()) return
      // Others may wake it too, like a switch to another model, and then it waits on.
      const { promise: woken, resolve } = Promise.withResolvers<void>()
      running.wake = resolve
      running.closing = orWrites ? resolve : null
      await Promise.race([reads, woken])
      running.closing = null
      if (running.wake === resolve) running.wake = null
    }
  }

  /**
   * Before anybody hears that a turn is over, it is known whether the user ended the work in it. To read that may take
   * minutes, so neither a stop or a pause of theirs waits for it, nor what they write meanwhile.
   */
  async #untilClosed(turn: Turn, running: Running): Promise<void> {
    void this.#enough?.closes(turn)
    await this.#untilRead(turn.id, running, true)
  }

  /**
   * What an agent hears in place of its command, which waits for the user, or which they do not want: in another task
   * that wanted it, or in this one to run outside the guard (around-aside.ts). `null`: it is asked about as any other.
   * `folder`: as `permit` has it. `outside`: it is asked to run outside the guard now, which says itself how it stands.
   */
  waitsForUser(turn: Turn, command: string, folder?: string | null, outside = false): string | null {
    const { id, chatId } = turn
    const waits = outside || this.isUnguarded(id) ? null : waitsOutside(this.#store, chatId, command, folder)
    if (waits === 'dropped') return DROPPED_WORDS
    if (waits) return this.#store.leavesOut(chatId) ? leftOutWords(false, false) : asideWords(false)
    return waitsElsewhere(this.#store, turn, command, folder)
  }

  /**
   * What Vecdo showed the user under the last answer of a task, which their message may say yes to: once, with the first
   * one that they write after that. It is stored by now, or in a moment.
   */
  #stepsNote(chatId: string): string {
    const written = this.#store.ownerWords(chatId, 2).map(({ at }) => at)
    const isNew = (shownAt: number) => written.filter((at) => at > shownAt).length <= 1
    return stepsForAgent((this.#steps?.open(chatId) ?? []).filter(({ at }) => isNew(at)))
  }

  /** What another agent that writes to a task cannot change: its steps that wait for the user. */
  #asidesNote(chatId: string, by: TurnBy): string {
    return by === 'task' || by === 'bot' ? asidesNote(asidesOfTask(this.#store, chatId)) : ''
  }

  /**
   * How a command ended in the guard of a turn before somebody is asked to let it run outside of it, or what its agent
   * does first instead, once, so that nobody is asked for what the guard allows (tried.ts), as the owner asked on
   * 2026-12-26. `null`: that says nothing here. `asks`: the line is asked for more than the guard, so to try it first
   * would ask twice, where somebody is asked.
   */
  tries({ id, chatId }: Turn, command: string, shell: Dialect, asks: boolean): string | TriedInGuard | null {
    const running = this.#running.get(id)
    if (!running || this.isUnguarded(id) || skipsTrial(command, { docker: running.docker, dialect: shell })) return null
    // Where it would run outside of it too (`run_outside_guard`).
    const { path } = this.#store.getWorkspace(this.#store.getChat(chatId).workspaceId)
    const tried = this.#tried.of(chatId, command, path, shell)
    if (tried.state === 'refused') return null
    if (tried.state === 'blocked' || (asks && !this.#store.withoutAsking(chatId))) return tried
    if (isAsideOutside(this.#store, chatId, command) || !this.#tried.isNew(id, command, path, shell)) return tried
    const turn = this.#store.findTurn(id)
    if (turn) this.#notice(turn, `${TRIED_FIRST[tried.state]}: ${inLine(this.#store.hides(chatId, command), 300)}`)
    return TRY_FIRST[tried.state]
  }

  /** What a task reads of another one carries what that one read from outside (authority.ts). */
  useAuthority(authority: Pick<Authority, 'spreads'>): void {
    this.#authority = authority
  }

  /** Whether the checks of a turn wait for their turn now, whatever else is stored of it meanwhile, like a message. */
  waitsToCheck(turnId: string): boolean {
    return this.#waitToCheck.has(turnId)
  }

  /** What was left out and shown to the user in the chat of a task, to which they may say yes there (left-steps.ts). */
  useSteps(steps: Pick<LeftSteps, 'open' | 'meant'>): void {
    this.#steps = steps
  }

  /** What tells the agent of Vecdo Bot who it is (vecdo-bot.ts). */
  useBot(bot: { instructions(): string }): void {
    this.#bot = bot
  }

  /** The conversation of a CLI that a turn goes on with. For Vecdo Bot only one that this turn began itself. */
  #sessionOf(turn: Turn, family: Account['family']): Session | null {
    const session = this.#store.findSession(turn.chatId, family) ?? null
    return session && this.#isBot(turn.chatId) && session.turnId !== turn.id ? null : session
  }

  /**
   * Gives the agent at work what the user has written meanwhile. What it cannot take now waits for the end of its run, and
   * so does what comes once it is told to stop: it would end in the middle of that, and nobody would do it.
   */
  #give(running: Running): void {
    const { worker, stoppedBy } = running
    if (!worker?.say || stoppedBy) return
    for (const message of running.messages) {
      if (!message.given && !message.read)
        message.given = worker.say({ id: message.id, text: message.text, attachments: message.attachments })
    }
  }

  /**
   * What the user wrote that no agent has taken in. It goes into the text of the next run, so that run is not given it
   * once more, and it counts as read once its CLI has taken that up (`#takenUp`): one that does not start, like at a
   * limit, loses nothing, because the next message brings it then.
   */
  #unread(running: Running): string[] {
    const unread = running.messages.filter(({ read }) => !read)
    for (const message of unread) {
      message.read = true
      running.goesAlong.push(message.id)
    }
    return unread.map(({ text }) => text)
  }

  /** The CLI of a run has taken up what it began with, and so the messages in it. */
  #takenUp(turn: Turn, running: Running): void {
    for (const id of running.goesAlong.splice(0)) this.#store.append(turn, { type: 'message.read', id })
  }

  /** The checks the user has set for a project, or those found in it. */
  checks(projectId: string): ProjectChecks {
    const set = this.#store.getChecks(projectId)
    return { checks: set ?? detectChecks(this.#store.getProject(projectId).path), automatic: set === null }
  }

  setChecks(projectId: string, checks: Check[] | null): ProjectChecks {
    this.#store.setChecks(projectId, checks)
    return this.checks(projectId)
  }

  /**
   * The checks for each folder of a task: those the user has set for its project, or for the project that another
   * repository is. Else those found in the folder, which the task may have changed.
   */
  #checksIn(workspaceId: string): Checked[] {
    const { projectId } = this.#store.getWorkspace(workspaceId)
    // This computer has no code of its own to check, also when an agent leaves a package.json in its folder.
    if (this.#store.getProject(projectId).computer) {
      return this.#workspaces.folders(workspaceId).map((folder) => ({ ...folder, checks: [] }))
    }
    const projects = this.#store.listProjects()
    return this.#workspaces.folders(workspaceId).map((folder) => {
      const owner = folder.repository ? projects.find(({ path }) => path === folder.repository)?.id : projectId
      return { ...folder, checks: (owner && this.#store.getChecks(owner)) || detectChecks(folder.path) }
    })
  }

  /** Whether Vecdo has something to check in a task by itself. */
  hasChecks(workspaceId: string): boolean {
    return this.#checksIn(workspaceId).some(({ checks }) => checks.length > 0)
  }

  /** The checks of the task's own folder before a merge. `parted`: see `greenForMerge`. */
  async #checksForMerge(workspaceId: string, parted: string | undefined): Promise<Checked | undefined> {
    const own = this.#checksIn(workspaceId).find(({ repository }) => repository === null)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    if (!own || parted === undefined || this.#store.getChecks(projectId)) return own
    if (this.#store.getProject(projectId).computer) return own
    const there = new Map<string, string>()
    for (const name of DETECTED_BY) {
      const text = await this.#workspaces.fileAt(workspaceId, parted, name)
      if (text !== null) there.set(name, text)
    }
    const place = { has: (name: string) => there.has(name), text: (name: string) => there.get(name) ?? '' }
    return { ...own, checks: detectChecksIn(place) }
  }

  /**
   * What happened since the agent with a conversation was last here, to be said in front of the next message. It knows
   * how things are before that message, so that a switch to another agent meanwhile can ask for that one too. With what
   * was written for turns that ended before any agent had begun with them, and `late`, the files of that. `now`: that
   * message, which may be one of them, sent once more.
   */
  #before(chatId: string, now: Now): { before: (session: Session | null) => string; late: Kept[] } {
    const { lastTurn: newest, workspaceId, continues } = this.#store.getChat(chatId)
    // The agent of a chat of a CLI still thinks it works in the folder of that chat.
    const here = (session: Session | null) =>
      continues && session ? continuedHere(continues.path, this.#store.getWorkspace(workspaceId)) : ''
    if (!newest) return { before: here, late: [] }
    const turns = this.#store.listTurns(workspaceId)
    const own = turns.filter((turn) => turn.chatId === chatId)
    const missed = this.#missed(own, now)
    const neverRan = new Set(missed.map(({ turn }) => turn.id))
    // The last one that an agent had begun with: that is as far as it knows.
    const lastTurn = own.findLast(({ id }) => !neverRan.has(id))
    const events = lastTurn ? this.#store.readTurn(lastTurn.id) : []
    const undone =
      this.#store.wasUndone(chatId) || events.findLast(({ type }) => type !== 'notice')?.type === 'turn.undone'
    const unread = unreadIn(events).flatMap((event) => this.#toAgentAgain(chatId, event) ?? [])
    const late = missed.flatMap(({ turn, events, said }) => {
      const texts = said.map(({ told }) => told)
      return texts.length > 0 ? [neverBegan(turn, events, texts)] : []
    })
    const words = [...missed.flatMap(({ said }) => said.map(({ event }) => event.text)), now.text]
    const sameWords = new Set(words).size < words.length
    const moves = this.#store.movesOf(chatId).filter(({ did }) => did === 'moved')
    const before = (session: Session | null) => {
      const known = turns.findIndex(({ id }) => id === session?.turnId)
      // From where it was before the first move that this agent has not heard of. One without its conversation reads of
      // the earlier ones in the notes.
      const heard = session ? known : turns.findIndex(({ id }) => id === lastTurn?.id)
      const moved = moves.filter(({ turnId }) => turns.findIndex(({ id }) => id === turnId) >= heard)
      const [first, last] = [moved[0]?.from, moved.at(-1)?.to]
      const place = first && last && movedHere(first.name, last.name, this.#store.getWorkspace(workspaceId))
      const isBehind = turns
        .slice(known + 1)
        .some((turn) => turn.chatId === chatId && !neverRan.has(turn.id) && !this.#isOf(session, turn))
      const rules = session && this.#context.rulesChangedSince(workspaceId, turns[known]?.createdAt ?? 0)
      const full = this.#store.fullPermissionIn(chatId)
      return (
        (lastTurn ? '' : here(session)) +
        (place ?? '') +
        (session && isBehind ? wentOnWithoutYou(known + 1) : '') +
        (undone ? UNDONE : lastTurn ? cutOff(isBehind ? 'The' : 'Your', lastTurn, events, full) : '') +
        (unread.length > 0 ? notRead(unread) : '') +
        leftSince(events) +
        (rules ? rulesChanged(rules) : '') +
        (late.length > 0 ? late.join('') + (sameWords ? SAME_WORDS : '') + COMES_NOW : '')
      )
    }
    return { before, late: missed.flatMap(({ said }) => said.flatMap(({ event }) => this.#filesOf(event))) }
  }

  /**
   * The last turns of a chat, `own`, that ended before any agent had begun with them, like while they waited until the
   * computer has room (`#untilRoom`), oldest first, with what was written for each: its agent has no word of that.
   *
   * No word of the user may be lost here without a sign, and to read one twice does less harm. So one is left out only
   * when a later message, also `now`, says itself that it is this one sent once more (`again`), and when the agent reads
   * exactly the same of both, which is compared as a whole, so that nothing that can come with a message is forgotten:
   * who wrote it, the lines, the reply, the files, what started it. Messages that only look alike all come.
   *
   * Vecdo Bot begins anew each time, and is told of what it did not get in its own way (vecdo-bot.ts).
   */
  #missed(own: Turn[], now: Now) {
    /** What the agent reads of a message that was sent once more, by the id of the one that it says it is. */
    const sentAgain = new Map<string, string>()
    if (now.again) sentAgain.set(now.again, now.told)
    const missed: { turn: Turn; events: TurnEvent[]; said: { event: Stored; told: string }[] }[] = []
    for (const turn of own.toReversed()) {
      if (turn.status === 'finished' || turn.status === 'running' || this.#isBot(turn.chatId)) break
      const events = this.#store.readTurn(turn.id)
      // An agent that asked something has begun, too. How much a key may spend Vecdo asks itself, also before that.
      const asks = (event: TurnEvent) =>
        event.type === 'decision.asked' && this.#store.findDecision(event.decisionId)?.category !== 'spend'
      if (isTakenUp(events) || events.some(asks)) break
      const started = events.filter((event) => event.type === 'turn.started')
      const said = [...started, ...unreadIn(events)].toReversed().flatMap((event) => {
        const told = this.#toAgentAgain(turn.chatId, event)
        if (told === null) return []
        const comesLater = sentAgain.get(event.type === 'turn.started' ? turn.id : event.id) === told
        if (event.type === 'turn.started' && event.again) sentAgain.set(event.again, told)
        return comesLater ? [] : [{ event, told }]
      })
      missed.unshift({ turn, events, said: said.toReversed() })
    }
    return missed
  }

  /** Whether the turn was done by the kind of agent that has this conversation. */
  #isOf(session: Session | null, { accountId }: Turn): boolean {
    return session?.account.family === this.#store.getAccount(accountId).family
  }

  /**
   * The account that is to work, when it can: with its CLI and its own login, and the effort. One that the user paused
   * only `byHand`, see `start`.
   */
  #mayWork(params: { accountId: string; model: string; effort?: Effort | null }, byHand: boolean): Account {
    const account = this.#store.startableAccount(params.accountId, byHand)
    const changed = loginChanged(account)
    if (changed) {
      throw new RequestError(
        'invalid',
        `${account.label} is ${account.email}, but its CLI is signed in as ${changed} now, like after a sign-in in the terminal. Choose in Accounts: use ${changed} here, or keep ${account.email} in a folder of its own.`,
      )
    }
    const known = account.info?.models.find((m) => m.id === params.model)
    if (params.effort && known && !known.efforts.includes(params.effort)) {
      throw new RequestError('invalid', `${known.name} has no effort "${params.effort}"`)
    }
    return account
  }

  /**
   * Goes on with another account, model or effort while the turn runs, see `turn.switch`. A client asks for it, so it is
   * the user's own choice, also of an account that they paused, or Vecdo Bot because they wrote it (vecdo-bot-switch.ts):
   * then what they used last stays, as it does where they chose many tasks at once (`isLastUsed`, switching.ts). `after` so
   * many ms the agent makes way, so that many do not begin at once. One whose step ends before that makes way then. It is
   * kept for the chat, so the end of this turn does not lose it.
   */
  switch(
    { id, accountId, model, effort }: Params<'turn.switch'>,
    {
      by = 'user',
      after = 0,
      isLastUsed = by === 'user',
    }: { by?: 'user' | 'bot'; after?: number; isLastUsed?: boolean } = {},
  ): Turn {
    const turn = this.#store.findTurn(id)
    if (!turn) throw new RequestError('not_found', `No turn ${id}`)
    const running = this.#running.get(id)
    if (this.#isBot(turn.chatId))
      throw new RequestError(
        'invalid',
        'The app chooses the account of Vecdo Bot, among those ticked in Settings › Vecdo Bot',
      )
    if (!running || running.stoppedBy)
      throw new RequestError('invalid', 'The agent has ended its answer. The next message goes to what you chose.')
    const same = turn.accountId === accountId && turn.model === model && (turn.effort ?? null) === effort
    // Who works there already goes on, also when nothing may begin on that account now: a switch is only taken back.
    const stays = same || (by === 'bot' && turn.accountId === accountId)
    const account = stays
      ? this.#store.getAccount(accountId)
      : this.#mayWork({ accountId, model, effort }, by === 'user')
    if (isLastUsed) this.#store.noteUse(account, model, effort)
    running.next = same ? null : { account, model, effort, by }
    this.#store.choose(turn.chatId, { accountId, model, effort, by })
    // What works there already needs no choice to be kept, but they chose it all the same (`Store.keyCame`).
    if (same) {
      this.#store.choose(turn.chatId, null)
      if (by === 'user') running.chosen = accountId
    }
    const makeWay = () => {
      running.makeWay?.()
      // A turn that waits for its next try goes on with who the user chose at once.
      if (running.next) running.wake?.()
    }
    if (after > 0) setTimeout(makeWay, after).unref()
    else makeWay()
    return turn
  }

  /**
   * Ends a turn. It has ended when this gives it, after `STOP_WITHIN_MS` at the latest. `agent`: the agent of another task
   * stops it, not the user themselves, which the chat and the user are told.
   */
  async stop(turnId: string, by: 'user' | 'engine', agent: StoppedFor = null): Promise<Turn> {
    // Before anything ends, so that nobody goes on there, also when the engine ends before its agent has.
    const last = (by === 'user' && !agent && this.#enough?.stopped(turnId)) || turnId
    // It had just ended, and another one began there by itself, which they did not see yet when they pressed.
    if (last !== turnId) return this.stop(last, by)
    const running = this.#running.get(turnId)
    if (running) {
      if (by === 'user') running.stoppedFor = running.stoppedBy === 'user' && agent ? running.stoppedFor : agent
      // A task that is being paused when the engine ends is paused: that is what the user asked for.
      if (by === 'engine' && running.pausing && !running.stoppedBy) this.#pauseNow(turnId, running, true)
      // Stop of the user counts more than their pause: the turn ends as stopped, and drops what it waited for.
      if (by === 'user' && (running.stoppedBy === 'pause' || running.stoppedBy === 'enough')) running.stoppedBy = 'user'
      running.stoppedBy ??= by
      if (running.pausing?.timer) clearTimeout(running.pausing.timer)
      this.#decisions.cancel(turnId)
      running.places?.stops()
      // Not when the engine ends, which has a time of its own for all of them (closing.ts).
      if (by === 'user') this.#endsSoon(running)
      running.run?.stop()
      running.check?.abort()
      running.wake?.()
      await running.over
    }
    const turn = this.#store.findTurn(turnId)
    if (!turn) throw new RequestError('not_found', `No turn ${turnId}`)
    // Nothing of it runs any more, like after an error of Vecdo: Stop ends it all the same. Nor does one that waits for
    // its turn to go on by itself, which it then does not.
    if (!running && (turn.status === 'running' || this.#store.goesOnSoon(turn))) {
      this.#decisions.cancel(turnId)
      this.#store.append(turn, { type: 'turn.stopped', by, ...stopMarks(agent) })
      return this.#store.findTurn(turnId) ?? turn
    }
    return turn
  }

  /**
   * Pauses a turn at a safe point, as the owner decided on 2026-12-18: the agent ends the step that runs, like a command,
   * a file it writes or a git operation, so that no lock and no half-written file is left, and is stopped then, after
   * two minutes at the latest. From then on it has `STOP_WITHIN_MS` to end. Checks and reviews that run stop at once:
   * they change nothing, and run again when the task goes on. What the turn waits for is kept, not dropped, and the turn
   * ends as `paused`, which nothing wakes. Gives the turn when it has ended. A turn that has ended already stays as it
   * is. `why`: Vecdo itself pauses it, and only the user lets it go on, as after a pause of theirs.
   */
  async pause(turnId: string, by: 'user' | 'account' = 'user', why?: string): Promise<Turn> {
    const turn = this.#store.findTurn(turnId)
    if (!turn) throw new RequestError('not_found', `No turn ${turnId}`)
    const running = this.#running.get(turnId)
    if (!running) {
      // Nothing of it runs any more, like after an error of Vecdo, or not yet: it is paused all the same.
      if (turn.status === 'running' || this.#store.goesOnSoon(turn)) return this.pauseAtRest(turn, by, why)
      return turn
    }
    // The user's own pause counts more than one of Vecdo, and both more than that of an account, after which the task
    // would go on with another one.
    const { pausing } = running
    if (by === 'user' && pausing && (pausing.by === 'account' || !why)) Object.assign(pausing, { by, why })
    if (!running.stoppedBy && !running.pausing) {
      running.pausing = { by, cut: false, timer: null, why }
      if (this.#atSafePoint(running)) this.#pauseNow(turnId, running, false)
      else {
        running.pausing.timer = setTimeout(() => this.#pauseNow(turnId, running, true), this.#pauseGraceMs)
        running.pausing.timer.unref()
      }
    }
    await running.over
    return this.#store.findTurn(turnId) ?? turn
  }

  /** Pauses a turn of which nothing runs now, like one that waited for its turn to go on by itself. */
  pauseAtRest(turn: Turn, by: 'user' | 'account', why?: string): Turn {
    this.#decisions.cancel(turn.id)
    this.#store.pauseTurn(turn, by, false, why)
    return this.#store.findTurn(turn.id) ?? turn
  }

  /**
   * A chat whose agent still ends its step before a pause is not paused after all, like when the user resumes it: `true`,
   * at once. When its agent is stopped already, it waits until the turn has ended as paused, and gives `false`.
   */
  async keepOn(chatId: string): Promise<boolean> {
    for (const [turnId, running] of this.#running) {
      if (!running.pausing || this.#store.findTurn(turnId)?.chatId !== chatId) continue
      if (running.stoppedBy) {
        await running.over
        return false
      }
      if (running.pausing.timer) clearTimeout(running.pausing.timer)
      running.pausing = null
      return true
    }
    return false
  }

  /** The turn was told to stop: from the first time on, it has only so long to end. */
  #endsSoon(running: Running): void {
    if (running.clock || running.left) return
    running.clock = setTimeout(() => running.leave(), this.#stopWithinMs)
    running.clock.unref()
  }

  /**
   * The account that works on a turn, or that takes it over at its next step, when the user has just switched it. Not one
   * that may not take it over any more, like when they paused it meanwhile: the task stays with its own then.
   */
  worksOn(turn: Turn): string {
    const { accountId } = this.#store.findTurn(turn.id) ?? turn
    const next = this.#running.get(turn.id)?.next
    return next && this.#closedSince(turn, accountId, next) === null ? next.account.id : accountId
  }

  /** Whether nothing of the turn would be cut off now: no agent works on it, or its agent is between two steps. */
  #atSafePoint(running: Running): boolean {
    // Checks and reviewers change nothing that could be left half done, and run again when the task goes on.
    return !running.worker || running.run !== running.worker || (running.safe?.() ?? true)
  }

  /** The agent has ended its step, or its time is up: the turn stops now, and keeps what it waits for. */
  #pauseNow(turnId: string, running: Running, cut: boolean): void {
    const { pausing } = running
    if (!pausing || running.stoppedBy) return
    if (pausing.timer) clearTimeout(pausing.timer)
    pausing.timer = null
    // Only a step that was cut off counts: the time may also end while the agent only thinks.
    pausing.cut = cut && !this.#atSafePoint(running)
    running.stoppedBy = 'pause'
    // Kept before anything hears of the stop, so that nobody answers a question whose agent is gone.
    this.#store.holdDecisions(turnId, [...running.own])
    this.#endsSoon(running)
    running.run?.stop()
    running.check?.abort()
    this.#decisions.cancel(turnId)
    running.places?.stops()
    running.wake?.()
  }

  /** Whether the chain of turns that led to this one began with the user, not with an automation or a follow-up. */
  #userBegan(turn: Turn): boolean {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const turns = this.#store.listTurns(workspaceId).filter(({ chatId }) => chatId === turn.chatId)
    for (let at = turns.findIndex(({ id }) => id === turn.id); at >= 0; at--) {
      const [started] = this.#store.readTurn(turns[at]?.id ?? '')
      if (started?.type !== 'turn.started') return false
      // What Vecdo or the Decider went on with has the rights of the turn before it.
      if (started.byVecdo || started.byDecider || started.resumed) continue
      return !started.automationId && !started.followUp
    }
    return false
  }

  /**
   * The first turn of the task that was paused and resumed, perhaps several times, until `turn`, also when the user asked
   * something between that and it was only answered.
   */
  #pausedSince(turn: Turn): Turn {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const turns = this.#store.listTurns(workspaceId).filter(({ chatId }) => chatId === turn.chatId)
    let first = turn
    for (let at = turns.findIndex(({ id }) => id === turn.id); at > 0; at--) {
      const events = this.#store.readTurn(turns[at]?.id ?? '')
      const [started] = events
      const before = turns[at - 1]
      const isResumed = started?.type === 'turn.started' && started.resumed === true && before?.status === 'paused'
      const answered = events.some((event) => event.type === 'turn.paused' && event.still !== undefined)
      if (!before || !(isResumed || answered)) break
      first = before
    }
    return first
  }

  /** How often a turn was tried again, as its events say: what the turn that goes on with it starts at. */
  #triesOf(turn: Turn): Tries {
    const events = this.#store.readTurn(turn.id)
    const tried = events.flatMap((event, at) => (event.type === 'retry' ? [{ ...event, eventAt: at }] : []))
    if (tried.length === 0) return noTries()
    const lastFor = (kind: TryKind) => tried.findLast((event) => triedFor(event) === kind)
    const used = (event = { attempt: 0, of: 0 }) => Math.min(event.attempt, event.of)
    const passing = lastFor('row')
    // A step that worked after the last try: an error that passes is counted anew after it.
    const worked = (from: number) => events.slice(from).some((event) => event.type === 'tool.finished' && event.ok)
    return {
      row: passing && worked(passing.eventAt) ? 0 : used(passing),
      unknown: used(lastFor('unknown')),
      silent: used(lastFor('silent')),
      all: Math.max(...tried.map((event) => event.total ?? 0)),
    }
  }

  /** Ends a turn that an error of Vecdo left running, with what went wrong, so that its chat can go on. */
  #endLeftBehind(turn: Turn, error?: unknown): void {
    if (this.#store.findTurn(turn.id)?.status !== 'running') return
    this.#decisions.cancel(turn.id)
    const why = error === undefined ? '' : ` (${error instanceof Error ? error.message : String(error)})`
    this.#store.append(turn, {
      type: 'turn.failed',
      reason: 'other',
      message: `Vecdo could not finish this turn because of an error of its own${why}. What the agent did is kept; send a message to go on.`,
    })
  }

  /**
   * Until the log of a turn that has ended is written whole, like for the diagnostics that the user saves right after it
   * failed, and at most `ms`. Of a turn that still runs, what it has written so far is all there is.
   */
  async logWritten(turnId: string, ms = 5_000): Promise<void> {
    const writing = this.#writingLogs.get(turnId)
    if (!writing || this.#store.findTurn(turnId)?.status === 'running') return
    let timer: NodeJS.Timeout | undefined
    await Promise.race([writing, new Promise((resolve) => (timer = setTimeout(resolve, ms)))])
    clearTimeout(timer)
  }

  async close(): Promise<void> {
    this.#closing = true
    const signedIn = this.signIns.close()
    for (const title of this.#titling) title.run?.stop()
    await Promise.all([...this.#running.keys()].map((id) => this.stop(id, 'engine')))
    await Promise.allSettled([...this.#checking.values(), ...[...this.#titling].map(({ done }) => done), signedIn])
  }

  /**
   * What is left of the account that works on a turn now, when it was not checked a moment ago. After a failure always,
   * because it may be a limit. Asking uses nothing of the plan.
   */
  #checkWorker(turn: Turn): void {
    if (this.#closing) return
    const now = this.#store.findTurn(turn.id)
    const account = this.#store.getAccount(now?.accountId ?? turn.accountId)
    const { id, checkedAt } = account
    const failed = now?.status === 'failed'
    // Its agent may have heard it with its last answer, which is as good and asks nobody.
    const { sure, at } = leftNow(account, now?.model ?? turn.model)
    const known = Math.max(checkedAt ?? 0, sure ? (at ?? 0) : 0)
    if (!failed && Date.now() - known < CHECKED_LATELY_MS) return
    // A check that started before the failure may not know about the limit yet.
    const checked = failed ? this.check(id) : this.#join(id)
    checked.catch(() => {}) // an account that cannot be checked now is checked again later
  }

  /** Puts the files back to what they were before the turn. */
  async undo(turnId: string): Promise<Turn> {
    const turn = this.#store.findTurn(turnId)
    if (!turn) throw new RequestError('not_found', `No turn ${turnId}`)
    const chat = this.#store.getChat(turn.chatId)
    // One that goes on by itself in a while would do the same again.
    if (chat.lastTurn?.status === 'running' || chat.lined) throw new RequestError('busy', 'Stop the task first')
    if (this.hangs(chat.id)) throw new RequestError('busy', STILL_THERE)
    await this.#workspaces.undo(chat.workspaceId, turnId)
    this.#store.append(turn, { type: 'turn.undone' })
    return turn
  }

  /** A folder or a file that the user adds to a message by its place, which its agent reads where it is. */
  describeFolder(path: string): SharedFolder {
    return sharedWith(this.#dataDir)(path)
  }

  /**
   * When `turnId` ends well, its task goes on by itself in a new turn with `text`, with the same account, model and
   * effort, like after a repository was opened for it, whose folder the guard opens only when a turn starts.
   */
  goOnAfter(turnId: string, text: string): void {
    this.#goOnAfter.set(turnId, text)
  }

  /** A line in the chat of a turn, from Vecdo itself, like what a CLI said when a sign-in failed. */
  notice(turnId: string, text: string): void {
    const turn = this.#store.findTurn(turnId)
    if (turn) this.#notice(turn, text)
  }

  /**
   * The CLI of a turn that works now connects again to a server it connects to itself, like after its login signed in to
   * Figma from the chat. Whether its tools are there now.
   */
  async reconnect(turnId: string, server: string): Promise<boolean> {
    return (await this.#running.get(turnId)?.run?.reconnect?.(server)) ?? false
  }

  /**
   * The proxy through which the programs of a task reach the network in the guard of Windows, which keeps its hosts.
   * `null` where there is none or it could not be opened: then that of the engine, which keeps none.
   */
  async #proxyOf(workspaceId: string): Promise<string | null> {
    if (!this.#network) return null
    try {
      return await this.#network.open(workspaceId)
    } catch (error) {
      console.error('Vecdo could not open the proxy of a task', error)
      return null
    }
  }

  /** Every turn gets exactly one end event, whatever the agents do. */
  async #work(turn: Turn, running: Running, input: TurnInput): Promise<void> {
    // Clients show what is left without asking all the time.
    const fresh = setInterval(() => this.#checkWorker(turn), CHECK_EVERY_MS)
    fresh.unref()
    try {
      // Its programs reach the network through a proxy of their own, which keeps the hosts of this task. Without one,
      // through that of the engine, which keeps none.
      if (this.#network && !(input.unguarded && !input.readOnly)) {
        input.network = await this.#proxyOf(this.#store.getChat(turn.chatId).workspaceId)
      }
      await this.#workOn(turn, running, input)
    } finally {
      clearInterval(fresh)
    }
    this.#checkWorker(turn)
    // It ended without this, and perhaps the user has gone on since: nothing follows from it any more.
    if (running.left) return
    const goOn = this.#goOnAfter.get(turn.id)
    this.#goOnAfter.delete(turn.id)
    // No AI is asked for anything of a task that they marked as done.
    if (running.pressed) return
    this.#title(turn, input, 'ended')
    const ended = this.#store.findTurn(turn.id) ?? turn
    // Neither Vecdo nor the Decider goes on with what the user stopped.
    if (this.#store.stopOf(ended.chatId)) return
    if (goOn && !this.#closing && ended.status === 'finished') return void this.goOnBy(ended, goOn, 'vecdo')
    if (this.#closing) return
    // While the task is held the Decider does not look at it either: it would start the task again.
    // The Decider answers for the user in their tasks, never in the chat of Vecdo Bot, which is told by them alone.
    if (this.#isBot(ended.chatId)) return
    if (!this.#store.held(ended.chatId)) this.#decider?.next(ended)
    else if (ended.status === 'finished') this.#heldAfter.set(ended.chatId, { ended, text: null, by: 'decider' })
  }

  /**
   * Goes on by itself after a turn that has ended, with its account, model and effort: Vecdo, like after a repository was
   * opened for the task, or the Decider. Not while the task is held, after "Pause all" or because it is paused: nothing
   * starts by itself then, so it waits until the hold ends (`released`). When it cannot, like with an account that the
   * user paused meanwhile, the chat says why. `wentOn`: with what nobody answered, see `start`. Gives whether it began.
   */
  goOnBy(ended: Turn, text: string, by: 'vecdo' | 'decider', wentOn: WentOn | null = null): boolean {
    if (this.#closing || this.#store.stopOf(ended.chatId)) return false
    const { chatId, accountId, model, effort } = this.#store.goesOnAs(ended)
    if (this.#store.held(chatId)) {
      // What nobody answered is looked at again once nothing holds it (late-asks.ts).
      if (!wentOn) this.#heldAfter.set(chatId, { ended, text, by })
      return false
    }
    try {
      // The same work, which the user began with that account although it was paused.
      const byHand = by === 'vecdo' && chosenWhilePaused(this.#store.getAccount(accountId), ended)
      const message = { id: randomUUID(), chatId, accountId, model, effort, text }
      this.start(message, by, '', [], null, byHand, null, [], undefined, null, wentOn)
      return true
    } catch (error) {
      console.error(`Turn ${ended.id} could not go on`, error)
      const who = by === 'decider' ? 'The Decider' : 'Vecdo'
      this.#notice(ended, `${who} could not go on by itself: ${(error as Error).message}`, true)
      return false
    }
  }

  /** A hold has ended: what waited for it goes on now, unless something else happened in its chat meanwhile. */
  released(): void {
    for (const [chatId, { ended, text, by }] of this.#heldAfter) {
      if (this.#store.held(chatId)) continue
      this.#heldAfter.delete(chatId)
      // Like a message of the user, or the task that went on when they resumed it: that counts, not what was before.
      if (this.#closing || this.#store.findChat(chatId)?.lastTurn?.id !== ended.id) continue
      if (this.#store.stopOf(chatId)) continue
      if (text === null) this.#decider?.next(ended)
      else this.goOnBy(ended, text, by)
    }
  }

  /**
   * The first short title of a chat, which its agent writes as soon as the user has sent the first message, as the owner
   * decided on 2026-12-08, and again after an answer when that did not work: with the same account and model, in a clean
   * session that may only answer, while the turn runs. Never with a key, which costs money, and never after the user or
   * the agent has given the chat a title.
   */
  #title(turn: Turn, input: TurnInput, when: 'started' | 'ended'): void {
    if (!this.#titles || this.#closing || !this.#store.untitled(turn.chatId)) return
    if ([...this.#titling].some(({ chatId }) => chatId === turn.chatId)) return
    const now = this.#store.findTurn(turn.id)
    if (!now || (when === 'ended' && now.status !== 'finished')) return
    const account = this.#store.getAccount(now.accountId)
    if (account.kind === 'key' || account.removedAt) return
    if (account.family !== 'echo' && cliMaintenance(this.#dataDir, account.family)) return
    const low = account.info?.models.find((m) => m.id === now.model)?.efforts.includes('low')
    const title: Titling = { chatId: turn.chatId, family: account.family, run: null, done: Promise.resolve() }
    const answer = when === 'ended' && now.result ? withoutSecrets(now.result) : null
    const ask = async () => {
      const used = { turnId: turn.id, accountId: account.id, model: now.model, kind: 'title' as const }
      const text = await this.#answer(title, used, {
        ...input,
        ...{ account, model: now.model, effort: low ? 'low' : null, key: null, session: null },
        // Like a reviewer: none of the task's servers, tools or permissions. It reads what the agent answered.
        ...{ writable: [], readOnly: true, hub: null, direct: [], docker: null, log: () => {} },
        ...{ instructions: TITLE_INSTRUCTIONS, withoutConversation: '' },
        text: titleRequest(this.#asked(now), answer, this.#context.style()),
        attachments: [],
        ask: async () => NO_QUESTIONS,
        useTool: async () => ({ allowed: false, message: 'Only answer with the title.' }),
        permit: async () => ({ allowed: false, message: 'Only answer with the title.' }),
      })
      const words = text === null ? null : readTitle(text)
      // The user may have given it a title meanwhile.
      if (words && this.#store.untitled(turn.chatId)) this.#store.renameChat(turn.chatId, words, { byAgent: true })
    }
    title.done = ask()
      .catch((error) => console.error(`The title of chat ${turn.chatId} could not be written`, error))
      .finally(() => this.#titling.delete(title))
    this.#titling.add(title)
  }

  /**
   * Runs an agent that only answers, and gives its words. `null` when it did not finish in time. What it used counts for
   * the turn it answers about.
   */
  async #answer(
    job: { run: AgentRun | null },
    used: { turnId: string; accountId: string; model: string; kind: 'title' },
    input: TurnInput,
  ): Promise<string | null> {
    if (input.account.family !== 'echo' && cliMaintenance(this.#dataDir, input.account.family)) return null
    let text = ''
    const timer = setTimeout(() => job.run?.stop(), TITLE_MS)
    try {
      job.run = this.#adapters[input.account.family].run(input)
      for await (const event of job.run.events) {
        if (event.type === 'usage') this.#store.recordUsage({ ...used, ...event })
        if (event.type === 'text.delta') text += event.text
        if (event.type === 'turn.finished') return text
        if (event.type === 'turn.failed') return null
      }
      return null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
      job.run = null
    }
  }

  async #workOn(turn: Turn, running: Running, input: TurnInput): Promise<void> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const start = this.#checksIn(workspaceId)
    const { input: prepared, trees: own } = await this.#prepare(turn, workspaceId, input, start)
    // A task that goes on after a pause is checked and reviewed for all it changed since the turn that was paused
    // first: the checks and reviews that the pause stopped run again, and what the agent did before it is not left out.
    const trees = (await this.#sinceBegan(turn, running, workspaceId)) ?? own
    const changed = () => this.#changedIn(turn, workspaceId, trees)
    const ready = await this.#withKept(turn, running, prepared)
    const keepEnv = async () => {
      if (input.readOnly || this.#isBot(turn.chatId)) return
      await this.#decisions.keepEnv(turn, this.#envFolders(turn, input))
    }
    await keepEnv()
    let end: End = running.stoppedBy ?? (await this.#agents(turn, running, ready))
    // A new project often gets its tests in this turn. Otherwise those of the start count, which the agent cannot weaken.
    const folders = this.#checksIn(workspaceId).map((now) => {
      const before = start.find(({ repository }) => repository === now.repository)
      return before && before.checks.length > 0 ? { ...before, fresh: false } : { ...now, fresh: true }
    })
    let place: Place = { workspaceId, folders, trees }
    const gated = folders.some(({ checks }) => checks.length > 0)
    const finished = () => typeof end !== 'string' && end.type === 'turn.finished'
    const goesOn = () => finished() && !running.stoppedBy && !running.declined
    const isUnread = () => running.messages.some(({ read }) => !read)
    /** The user stopped the work in this chat, for good or for now (enough.ts), so nothing follows what its agent did. */
    const isEnough = () => running.stoppedBy === 'enough' || this.#store.stopOf(turn.chatId) !== null
    /** Or they wrote there again since, and nobody knows yet whether that asks for work. */
    const isHeld = () => isEnough() || this.#store.enoughKept(turn.chatId)?.is === 'asked'
    /** What they ended there ends as finished, also where something of it was cut off. */
    const settles = () => {
      if (running.stoppedBy !== 'enough') return
      if (running.clock) clearTimeout(running.clock)
      end = { type: 'turn.finished', ...(running.cut ? { cut: running.cut } : {}) }
      Object.assign(running, { stoppedBy: null, clock: null, isLast: false, cut: undefined, staysCut: false })
    }
    /** What becomes of the documents that the work leaves behind, once the turn has ended (docs-offer.ts). */
    let offer: Found = null
    let hasDue = false
    /** Nobody has looked for keys in what its agent wrote last into them. */
    let isUnseen = !input.readOnly
    for (;;) {
      // What they wrote then opens it again, or not: only then the checks and the review begin, after that is done. Nor do
      // they for what its agent did besides an answer, when what they wrote to work that they had stopped only asks something.
      const wasHeld = isHeld()
      if (goesOn()) this.#enough?.weighs(turn)
      await this.#untilRead(turn.id, running, wasHeld)
      let isChecked = finished() && !isEnough() && !(wasHeld && isUnread())
      if (isChecked) {
        const due = hasDue ? null : await this.#docs?.due(turn, changed, ready.readOnly)
        if (due && !running.stoppedBy) {
          hasDue = true
          end = await this.#bringsDocs(turn, running, ready, due)
        }
        if (finished() && (await this.#docs?.isText(turn.chatId, changed))) this.#notice(turn, DOCS_ONLY)
        else {
          if (finished() && gated) end = await this.#gate(turn, running, ready, place)
          if (finished()) end = await this.#reviewed(turn, running, ready, place)
        }
      }
      // Also where the user had ended the work, and let its agent do only this.
      if (finished() && !input.readOnly && (isChecked || this.#docs?.isDoing(turn.chatId))) {
        end = await this.#withoutSecretsInDocs(turn, running, ready)
        isUnseen = false
      }
      if (isChecked) {
        await this.#untilRead(turn.id, running)
        isChecked = !isEnough()
      }
      running.rounds = false
      // They took it back before it had ended, so what was cut off begins anew, but not for an Undo of theirs alone.
      const wasCut = running.stoppedBy === 'enough' && !running.staysCut
      settles()
      if (wasCut && (this.#store.enoughKept(turn.chatId)?.is ?? 'over') === 'over') continue
      // What the user wrote while the checks or the review ran, or what the agent could not take in while it worked.
      if (!goesOn() || !isUnread()) {
        // Nothing of an ended turn may still use a tool.
        if (input.hub && !goesOn()) this.#hub.close(input.hub.token)
        if (running.left) break
        // This may wait for the env files of other tasks, and what the user writes meanwhile is still in this turn: it is
        // looked for once more after that, and from there on nothing waits until the turn has ended.
        await this.#decisions.settleEnv(turn)
        // Who marked it as done is asked for nothing more.
        if (goesOn() && !isUnread() && !running.pressed)
          offer = (await this.#docs?.finds(turn, changed, ready.readOnly)) ?? null
        if (goesOn() && !isUnread() && isUnseen) {
          this.#saySecretsInDocs(turn, await this.#secretsInDocs(turn))
          isUnseen = false
        }
        if (goesOn() && !isUnread()) await this.#untilClosed(turn, running)
        if (!goesOn() || !isUnread()) break
        await keepEnv()
      }
      // Only what the agent changes from now on is checked and reviewed again.
      const now = await this.#workspaces.trees(workspaceId).catch(() => null)
      if (running.stoppedBy) {
        end = running.stoppedBy // what it did not read goes with the next message
        continue
      }
      // What was cut off with it has to be checked once more, when they opened it again.
      if (isChecked) place = { ...place, trees: now }
      const texts = this.#unread(running)
      const account = this.#store.getAccount(this.#store.findTurn(turn.id)?.accountId ?? ready.account.id)
      const session = this.#sessionOf(turn, account.family)
      const meanwhile = { account, session, text: writtenMeanwhile(texts), attachments: [] }
      isUnseen = !input.readOnly
      end = await this.#agents(turn, running, { ...this.#now(turn, ready), ...meanwhile })
    }
    // What was cut off, or that the user ended, nobody may look at any more, also when it goes on one day.
    if (isUnseen && end !== 'engine' && !running.left) this.#saySecretsInDocs(turn, await this.#secretsInDocs(turn))
    // Stopped or paused with something that its agent has not read is not done, also when the agent was: it goes on with
    // that after Resume or a restart, or gets it with the next message.
    if (finished() && running.stoppedBy && isUnread()) end = running.stoppedBy
    const isOver = finished() || end === 'user'
    // What they stopped stays so, also where this turn only answered them.
    if (finished()) end = this.#enough?.endsAs(turn) ?? end
    // Nothing of an ended turn may still use a tool.
    if (input.hub) this.#hub.close(input.hub.token)
    this.#baseHeads.delete(turn.id)
    // What the agent wrote down for later tasks is still there for the end of the next turn.
    if (running.left) return
    this.#learn(turn, workspaceId)
    if (finished()) this.#docs?.ends(turn, offer)
    else if (isOver) this.#docs?.stops(turn.chatId)
    if (running.pausing?.timer) clearTimeout(running.pausing.timer)
    this.#end(turn, running, end)
    await this.#context.refresh(workspaceId).catch((error) => {
      console.error(`The notes of ${workspaceId} could not be brought up to date`, error)
    })
  }

  /** Writes the one end event of a turn. */
  #end(turn: Turn, running: Running, end: End): void {
    // Its agent is gone by then, but one that did not end when it was told to.
    if (!running.left?.there) this.#store.setUnguarded(turn, false)
    if (end === 'pause') {
      const { by = 'user', cut = false, why } = running.pausing ?? {}
      this.#store.pauseTurn(turn, by, cut, why)
    } else if (typeof end !== 'string') this.#store.append(turn, end)
    else if (end === 'enough') this.#store.append(turn, { type: 'turn.finished' })
    else {
      const marks = stopMarks(end === 'user' ? running.stoppedFor : null)
      this.#store.append(turn, { type: 'turn.stopped', by: end, ...marks })
    }
  }

  /** Where an agent may write over an env file: the folders of the task, and without a guard also the project's own. */
  #envFolders(turn: Turn, input: TurnInput): string[] {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const own = this.#workspaces.folders(workspaceId).map(({ path }) => path)
    if (!input.unguarded) return own
    const { path, repositories } = this.#store.getProject(this.#store.projectOf(turn.chatId))
    return [...own, path, ...repositories]
  }

  /** The commit that the changes of a turn count from, when it is not its own: of a task that goes on after a pause. */
  readonly #baseHeads = new Map<string, string | null>()

  /**
   * The files of a task that goes on after a pause as they were before the turn that was paused first, so that the
   * checks and the review see all that it changed since then. So are those of one that goes on with the documents that the
   * user let it bring up to date. `null` for any other turn, and when they were not kept.
   */
  async #sinceBegan(turn: Turn, running: Running, workspaceId: string): Promise<Trees | null> {
    const docs = this.#store.findTurn(this.#docs?.began(turn.chatId) ?? '')
    const first = docs ?? (running.resumes && this.#pausedSince(running.resumes.from))
    if (!first || first.id === turn.id) return null
    const trees = await this.#workspaces.saved(workspaceId, first.id).catch(() => null)
    if (trees) this.#baseHeads.set(turn.id, first.head)
    return trees
  }

  /**
   * What a paused task waited for, when it goes on, as the owner decided on 2026-12-18: nothing is lost. A question
   * waits again, with the same id, and the agent goes on with its answer. A permission is not given from an answer of
   * now for a command of then: the agent is told to do that step again, so that the user is asked about exactly what
   * runs. When the user wrote something new instead of resuming, all of it is asked again by the agent, if it still
   * matters. A stop or another pause ends the waiting.
   */
  async #withKept(turn: Turn, running: Running, input: TurnInput): Promise<TurnInput> {
    const kept = this.#store.heldDecisions(turn.chatId)
    // Stopped or paused before it began: what is kept stays kept, and nothing waits that nobody would end.
    if (kept.length === 0 || running.stoppedBy) return input
    // Questions of Vecdo itself, like about checks that still fail, come again by themselves.
    const asked = kept.filter(({ title }) => !isOwnQuestion(title))
    const questions = running.resumes ? asked.filter(({ category }) => category === 'question') : []
    const again = asked.filter((one) => !questions.includes(one)).map(({ title, detail }) => detail ?? title)
    this.#store.dropHeld(
      turn.chatId,
      kept.filter((one) => !questions.includes(one)).map(({ id }) => id),
    )
    const answers = await Promise.all(
      questions.map(async ({ id, title }) => {
        const answer = await this.#decisions.again(turn, id).catch(() => null)
        if (answer === null) return null
        return { title, answer: answeredFor(this.#store.getDecision(id), answer) ?? `The user answered: ${answer}` }
      }),
    )
    if (running.stoppedBy) return input
    const answered = answers.filter((answer) => answer !== null)
    // A question that could not wait again is asked again by the agent.
    const lost = questions.filter((_, index) => answers[index] === null).map(({ title }) => title)
    const full = this.#store.fullPermissionIn(turn.chatId)
    return { ...input, text: keptThen(answered, [...again, ...lost], full) + input.text }
  }

  /** Moves what the agent wrote down for later tasks to the memory of the project. */
  #learn(turn: Turn, workspaceId: string): void {
    // What agents of This computer learn is about the computer.
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const { computer } = this.#store.getProject(projectId)
    const place = computer ? 'This computer' : 'this project'
    try {
      const { facts, isFull, hadInput } = this.#context.learn(workspaceId)
      const things = facts.length === 1 ? 'one thing' : `${facts.length} things`
      if (facts.length) this.#notice(turn, `Remembered ${things} for ${place}:\n- ${facts.join('\n- ')}`)
      // Said once, when it becomes full, not after every turn while it stays full.
      if (hadInput) {
        if (!isFull) this.#full.delete(projectId)
        else if (!this.#full.has(projectId)) {
          this.#full.add(projectId)
          this.#notice(
            turn,
            `The pinned or custom notes in memory.md of ${place} are full, so new facts were saved to daily memory logs only. Shorten memory.md in project settings if you want new facts in the main summary.`,
            true,
          )
        }
      }
    } catch (error) {
      this.#notice(turn, `Nothing could be added to the memory of ${place}: ${(error as Error).message}`)
    }
  }

  /** The projects whose memory was full when the user was told, so that they are told once. */
  readonly #full = new Set<string>()

  /** A note for the user in the chat. `needsYou`: it asks them to act, so that the chat shows it open. */
  #notice(turn: Turn, text: string, needsYou = false): void {
    this.#store.append(turn, { type: 'notice', text, ...(needsYou ? { needsYou } : {}) })
  }

  /** Tells the user that what they pasted, like a login for testing, is kept from other agents and reviewers. */
  #warnOfSecrets(turn: Turn, text: string): void {
    const { kinds } = hideSecrets(text)
    if (kinds.length === 0) return
    const what = kinds.length > 1 ? 'a password and a key' : `a ${kinds[0]}`
    this.#notice(turn, secretsNotice(what))
  }

  /**
   * Keeps a copy of the files and gets the notes ready, at the same time: the agent starts only after both. The work goes
   * on when one of them fails.
   */
  async #prepare(
    turn: Turn,
    workspaceId: string,
    input: TurnInput,
    folders: Checked[],
  ): Promise<{ input: TurnInput; trees: Trees | null }> {
    // Vecdo Bot changes no file, so there is nothing to keep, and its notes come with each message.
    if (this.#isBot(turn.chatId))
      return {
        input: { ...input, instructions: this.#bot?.instructions() ?? '', withoutConversation: '' },
        trees: null,
      }
    const checks = folders.find(({ repository }) => repository === null)?.checks ?? []
    const more = new Map(folders.flatMap(({ repository, checks }) => (repository ? [[repository, checks]] : [])))
    // The links to the notes come first, so that the copy of the files leaves them out, as git does. When they cannot be
    // made, writing the notes says why.
    const linked = await this.#context.link(workspaceId).catch(() => null)
    const failed = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))
    // The skills of Vecdo that this agent has, so that it is told when to read them: not one that is turned off, and not
    // one of the same name that the repository or the user brought, whose text Vecdo does not vouch for.
    const skills = this.#skills.own(input.cwd)
    const [, prepared, saved] = await Promise.all([
      this.#workspaces.head(workspaceId).then(
        (head) => this.#store.setHead(turn.id, head),
        () => {}, // the copy of the files has the same problem and reports it
      ),
      this.#context.prepare(workspaceId, checks, more, linked, skills, turn.chatId, input.readOnly).catch(failed),
      this.#workspaces.save(workspaceId, turn.id).catch(failed),
    ])
    // In the same order as when one came after the other.
    if (prepared instanceof Error)
      this.#notice(turn, `The notes for the agent could not be written: ${prepared.message}`)
    if (saved instanceof Error) this.#notice(turn, `This turn cannot be undone: ${saved.message}`)
    const context =
      prepared instanceof Error
        ? this.#withoutNotes(workspaceId, checks, skills, turn.chatId, input.readOnly)
        : prepared
    const trees = saved instanceof Error ? null : saved
    const earlier = this.#store
      .listTurns(workspaceId)
      .filter(({ chatId, id }) => chatId === turn.chatId && id !== turn.id)
    const { continues } = this.#store.getChat(turn.chatId)
    if (continues && earlier.length === 0) {
      const day = new Date(continues.updatedAt).toISOString().slice(0, 10)
      const name = FAMILY_NAMES[continues.family]
      this.#notice(turn, `Continues the ${name} chat "${continues.title}" of ${day}, from ${continues.path}.`)
    }
    const { family } = input.account
    if (!input.session && earlier.some(({ accountId }) => this.#store.getAccount(accountId).family !== family)) {
      const name = FAMILY_NAMES[family]
      this.#notice(
        turn,
        `${name} does not have the conversation itself. It goes on from the notes, the files and the branch.`,
      )
    }
    const secrets = input.readOnly ? null : this.#taskSecrets.ensure(turn.chatId)
    const setup = (await this.#local?.tell(turn.chatId).catch(() => null)) ?? []
    const ready = {
      ...input,
      instructions:
        context.instructions +
        (await this.#hub.aboutSignIns(input.account)) +
        aboutLocalSetup(setup) +
        (secrets ? aboutSecrets(secrets, this.#taskSecrets.list(turn.chatId)) : ''),
      withoutConversation: context.notes && earlier.length > 0 ? withoutConversation(context.notes) : '',
      writable: [...input.writable, ...context.writable],
      // The secrets of the task, which only its own agent reads, never one that only looks.
      readable: secrets ? [secrets] : [],
    }
    return { input: ready, trees }
  }

  /** What the agent is told when its notes could not be written. */
  #withoutNotes(
    workspaceId: string,
    checks: Check[],
    skills: ReadonlySet<string>,
    chatId: string,
    readOnly: boolean,
  ): { instructions: string; notes: null; writable: string[] } {
    const none = { all: '', project: '', style: '' }
    const workspace = this.#store.getWorkspace(workspaceId)
    const project = this.#store.getProject(workspace.projectId)
    const computer = project.computer ? computerPlace(workspace.path, this.#dataDir) : null
    const folder = workspace.copy && !computer ? project.path : null
    const { access, led, unasked, free } = toldAccess(this.#store, project.id, chatId, readOnly)
    const theirs = readOnly ? null : staysTold(this.#store, chatId)
    const place = [access, computer, null] as const
    const docs = docsTold(this.#store, chatId, readOnly)
    return {
      instructions: instructions(null, none, checks, folder, [], ...place, skills, led, unasked, free, theirs, docs),
      notes: null,
      writable: [],
    }
  }

  /** Has the agent that works on a turn now go on with words of Vecdo. */
  #goesOnWith(turn: Turn, running: Running, input: TurnInput, text: string): Promise<End> {
    const account = this.#worker(turn, input)
    const session = this.#sessionOf(turn, account.family)
    return this.#agents(turn, running, { ...this.#now(turn, input), ...{ account, session, text, attachments: [] } })
  }

  /** The agent only named documents that are part of its work here, so it brings them up to date before anything is checked. */
  #bringsDocs(turn: Turn, running: Running, input: TurnInput, { files, what, why }: Due): Promise<End> {
    this.#inRound(turn, running)
    this.#notice(turn, docsGoOn(docsNames(files), why))
    return this.#goesOnWith(turn, running, input, docsAreWork(files, what, why))
  }

  /**
   * No document gets a password or a key: what an agent wrote into them for the user without asking what, nobody else may
   * have looked at. It takes out what the engine finds, and what is there after that is told.
   */
  async #withoutSecretsInDocs(turn: Turn, running: Running, input: TurnInput): Promise<End> {
    const all = await this.#secretsInDocs(turn)
    const found = this.#docs?.unheard(turn.chatId, all) ?? []
    let end: End = { type: 'turn.finished' }
    if (found.length > 0 && !running.stoppedBy) {
      this.#inRound(turn, running)
      this.#notice(turn, docsHadSecret(docsNames(filesOf(found))))
      this.#docs?.tells(turn.chatId, found)
      end = await this.#goesOnWith(turn, running, input, docsHaveSecret(found))
      this.#saySecretsInDocs(turn, await this.#secretsInDocs(turn))
    } else this.#saySecretsInDocs(turn, all)
    return running.stoppedBy ?? end
  }

  /**
   * The documents in which the agent of a turn wrote something like a password or a key for the user, as it is now. Also
   * where it did that before a limit, a failure or a restart cut it off: it goes on with that here.
   */
  async #secretsInDocs(turn: Turn): Promise<InDocs[]> {
    if (!this.#docs?.isWriting(turn.chatId)) return []
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const first = this.#cutOffBefore(turn) ?? turn
    const trees = await this.#workspaces.saved(workspaceId, first.id).catch(() => null)
    return this.#docs.secretsIn(first, () => this.#changedIn(first, workspaceId, trees), this.#headBefore(first))
  }

  /** The first of the turns right before one that did not come to their end, one after the other. */
  #cutOffBefore({ id, chatId }: Turn): Turn | null {
    let first: Turn | null = null
    for (const turn of this.#store.lastTurns(chatId, MOST_CUT_OFF, id)) {
      if (turn.status === 'finished' || turn.status === 'stopped') break
      first = turn
    }
    return first
  }

  #saySecretsInDocs(turn: Turn, found: readonly InDocs[]): void {
    if (found.length > 0) this.#notice(turn, docsKeepSecret(docsNames(filesOf(found))), true)
  }

  /**
   * What an agent hears in place of a push with which a password or a key in such a document would reach a server, also of
   * one that it wants to run outside the guard. `null`: there is none, or none that its agent has not looked at already.
   * `asked`: when it wanted that.
   */
  async leaksInPush(
    turn: Turn,
    command: string,
    folders: string[],
    folder?: string,
    shell?: Dialect,
    asked = Date.now(),
  ): Promise<string | null> {
    if (!this.#docs?.isWriting(turn.chatId)) return null
    if (!concernsOf(command, folders, folder, 0, false, shell).some(isPush)) return null
    const found = this.#docs.unheard(turn.chatId, await this.#secretsInDocs(turn), asked)
    if (found.length === 0) return null
    this.#docs.tells(turn.chatId, found)
    return docsBeforePush(found)
  }

  /**
   * What a turn has changed itself in each folder, without what came with a merge of another branch, like main, which is
   * not the agent's work. `null` when it cannot be told, like when the files could not be kept.
   */
  async #changedIn(turn: Turn, workspaceId: string, trees: Trees | null): Promise<ChangedIn[] | null> {
    if (!trees) return null
    try {
      const all: ChangedIn[] = []
      for (const { repository, name, path, branch } of this.#workspaces.folders(workspaceId)) {
        const start = trees.get(repository)
        const to = await this.#workspaces.tree(workspaceId, repository)
        if (!start || to === start) continue
        const { tree: from } = await this.#ownBase(turn, workspaceId, start, repository)
        if (to === from) continue
        const files = await this.#workspaces.changedBetween(workspaceId, from, to, repository)
        if (files.length > 0) all.push({ folder: { repository, name, path, branch }, from, to, files })
      }
      return all
    } catch {
      return null
    }
  }

  /**
   * The quality gate: after an agent has changed something, the engine runs the checks itself, and gives the agent what
   * fails. After a few tries the user decides whether it goes on.
   */
  async #gate(turn: Turn, running: Running, input: TurnInput, { workspaceId, folders, trees }: Place): Promise<End> {
    const finished: TurnEvent = { type: 'turn.finished' }
    const setUp = new Set<string>()
    let words = ''
    for (let fixes = 0; ; fixes++) {
      // Each folder that the turn has changed, with its own checks.
      const changed = await this.#changed(workspaceId, folders, trees)
      if (!changed.some(({ checks }) => checks.length > 0)) return finished
      const leave = await this.#turnToCheck(turn, running, changed.flatMap(checksOf))
      if (!leave) return running.stoppedBy ?? 'user'
      const first = await this.#check(turn, running, changed, setUp).finally(leave)
      const { failed } = await this.#withServices(turn, running, changed, setUp, first)
      if (running.stoppedBy) return running.stoppedBy
      await this.#noteChecks(workspaceId, changed, failed)
      // Checks that the turn has just brought, in a new project, have nothing to compare with.
      const compared = changed.filter(({ fresh }) => !fresh)
      if (failed?.length === 0) await this.#tellChecking(turn, running, workspaceId, compared, trees)
      const wrong = ofTheCode(failed)
      if (wrong.length === 0) return finished
      const names = wrong.map(({ name }) => name).join(', ')
      if (fixes > 0 && fixes % FIXES === 0) {
        const options = [CHECKS_AGAIN, CHECKS_STOP].map((label) => ({ label, description: null }))
        const question = { title: checksStillFail(fixes, names), detail: null, options, multiple: false }
        // A question of Vecdo itself: a pause does not keep it, because the checks ask it again when they still fail.
        const asking = randomUUID()
        running.own.add(asking)
        const answer = await this.#decisions.ask(turn, question, asking).catch(() => null)
        running.own.delete(asking)
        if (answer === null || running.stoppedBy) return running.stoppedBy ?? 'user'
        // Either may come with a note of the user: a stop with a reason is still a stop.
        if (noteOn(answer, CHECKS_STOP) !== null)
          return { type: 'turn.failed', reason: 'checks', message: `These checks fail: ${names}` }
        // What they wrote in its place may end the work as well.
        await this.#untilRead(turn.id, running)
        if (running.stoppedBy) return running.stoppedBy
        words = noteOn(answer, CHECKS_AGAIN) ?? answer
      }
      const [some, them] = wrong.length === 1 ? ['A check', 'it'] : ['Checks', 'them']
      this.#notice(turn, `${some} failed (${names}), so the agent fixes ${them}.`)
      // At a limit, another account may have taken over.
      const account = this.#store.getAccount(this.#store.findTurn(turn.id)?.accountId ?? input.account.id)
      const session = this.#sessionOf(turn, account.family)
      const text = checksFailed(wrong, words) + leaveThese(failed?.filter(isLacking) ?? [])
      const fix = { account, session, text, attachments: [] }
      const end = await this.#agents(turn, running, { ...this.#now(turn, input), ...fix })
      if (typeof end === 'string' || end.type !== 'turn.finished') return end
      words = ''
    }
  }

  /** The folders whose files differ from `trees`. All of them when the trees could not be kept: better once too often. */
  async #changed<T extends TaskFolder>(workspaceId: string, folders: T[], trees: Trees | null): Promise<T[]> {
    const changed: T[] = []
    for (const folder of folders) {
      const before = trees?.get(folder.repository)
      // The task got it only during the turn, so the agent could not change it yet.
      if (trees && before === undefined) continue
      const now = await this.#workspaces.tree(workspaceId, folder.repository).catch(() => null)
      if (now === null || now !== before) changed.push(folder)
    }
    return changed
  }

  /**
   * An agent in a clean session reviews what the turn has changed, when it is more than documentation. What it finds goes
   * to the agent that did the work, and its fixes have to pass the checks again.
   */
  async #reviewed(turn: Turn, running: Running, input: TurnInput, place: Place): Promise<End> {
    const finished: TurnEvent = { type: 'turn.finished' }
    const { review } = this.#store.getSettings()
    const reviewer = this.#reviewer()
    const { workspaceId, trees } = place
    if (!review || !trees) return finished
    // What an agent of This computer writes in its folder is no code of a product: scripts and reports, nothing to review.
    if (this.#store.getProject(this.#store.getWorkspace(workspaceId).projectId).computer) return finished
    const changes: { folder: TaskFolder; from: string; to: string; files: string[]; merged: boolean }[] = []
    // The folders as the last review saw them, so that a review of the fixes looks at all that changed after it.
    let seen: Seen = { trees: new Map(), head: await this.#workspaces.head(workspaceId).catch(() => null) }
    for (const folder of place.folders) {
      const start = trees.get(folder.repository)
      // Also a folder that the turn added, so that a fix that changes nothing there is not checked again.
      const to = await this.#workspaces.tree(workspaceId, folder.repository).catch(() => null)
      if (to) seen.trees.set(folder.repository, to)
      if (!start || !to || to === start) continue
      // What came with a merge of another branch, like main, is not the agent's work.
      const { tree: from, merged } = await this.#ownBase(turn, workspaceId, start, folder.repository)
      if (to === from) continue
      const files = await this.#workspaces.changedBetween(workspaceId, from, to, folder.repository)
      if (files.length > 0) changes.push({ folder, from, to, files, merged })
    }
    if (changes.length === 0) return finished
    if (changes.every(({ files }) => files.every((file) => DOCUMENTATION.test(file)))) {
      this.#notice(turn, 'No review, because only documentation was changed.')
      return finished
    }
    // Without a reviewer the agent that works now reviews: at a limit, another account of it may have taken over.
    const reviewerNow = () => (reviewer ? this.#store.getAccount(reviewer.accountId) : this.#worker(turn, input))
    const model = reviewer?.model ?? this.#now(turn, input).model
    const request = async () => {
      const shown: ReviewedChange[] = []
      const checking: string[] = []
      for (const { folder, from, to, files, merged } of changes) {
        const length = Math.floor(REVIEW_PATCH / changes.length)
        const change = await this.#workspaces.patchBetween(workspaceId, from, to, length, folder.repository)
        shown.push({ ...folder, ...change, from, to, merged })
        const found = await this.#checkingFiles(workspaceId, from, to, files, folder.repository)
        checking.push(...found.map((file) => fileIn(folder, file)))
      }
      return reviewRequest(this.#asked(turn), shown, checking)
    }
    const first = await this.#reviewOnce(turn, running, input, place, {
      ...{ account: reviewerNow(), model, fixes: false, request },
    })
    if (running.stoppedBy) return running.stoppedBy
    if (first === null) return finished
    // What the reviews covered of the task's own folder, for a merge of the Decider.
    const own = changes.find(({ folder }) => folder.repository === null)
    const green = own ? this.#greenOf(workspaceId) : null
    if (first.ok) {
      if (green && own) green.reviewed = { from: own.from, to: own.to }
      return finished
    }
    if (green) delete green.reviewed
    // As the owner decided on 2026-12-10 (A): the agent fixes what the review found, at most twice, and each time a
    // reviewer looks at only what the fix changed, with what it was to fix. What is still there is left to the user.
    let left = first.findings
    // What there was too much of to pass on to the fix and its review: nobody looks at it again, so it is left to the user.
    let unseen: string[] = []
    const gated = place.folders.some(({ checks }) => checks.length > 0)
    // Whether a fix merged another branch into the task's own folder, which no review of the fixes looks at.
    let merged = false
    for (let round = 1; round <= REVIEW_FIXES; round++) {
      this.#notice(
        turn,
        round === 1
          ? 'The agent works on what the review found.'
          : 'The agent works once more on what the review of its fixes found.',
      )
      const said = this.#store.readTurn(turn.id).length
      unseen = [...unseen, ...cutFindings(left).unseen]
      const fixer = this.#worker(turn, input)
      const session = this.#sessionOf(turn, fixer.family)
      const fix = { account: fixer, session, text: reviewFound(left, round > 1), attachments: [] }
      let end = await this.#agents(turn, running, { ...this.#now(turn, input), ...fix })
      // Stopped while it fixed, also when the agent still ended its answer: nothing more is checked or reviewed.
      if (running.stoppedBy) return running.stoppedBy
      if (typeof end === 'string' || end.type !== 'turn.finished') return end
      // The checks run again when the fix changed something.
      if (gated && (await this.#changedSince(workspaceId, place.folders, seen, true))) {
        end = await this.#gate(turn, running, input, place)
        if (running.stoppedBy) return running.stoppedBy
        if (typeof end === 'string' || end.type !== 'turn.finished') return end
      }
      const answer = answerSince(this.#store.readTurn(turn.id), said)
      const findings = left
      const request = async () => {
        const fixed = await this.#fixedChanges(workspaceId, place.folders, seen)
        seen = fixed.seen
        merged ||= fixed.merged
        return fixesReviewRequest(this.#asked(turn), findings, fixed.shown, answer, fixed.checking)
      }
      const review = await this.#reviewOnce(turn, running, input, place, {
        ...{ account: reviewerNow(), model, fixes: true, request },
        ...{ ms: FIXES_REVIEW_MS, unseen: unseen.join('\n') },
      })
      if (running.stoppedBy) return running.stoppedBy
      if (review === null) return finished
      // Fixed is only what a review of the fixes has seen.
      if (review.ok && unseen.length > 0) return this.#leftToUser(turn, running, input, place, unseen.join('\n'), seen)
      if (review.ok) {
        // The first review, and all that changed after it, which the reviews of the fixes have looked at and found fixed,
        // as long as nothing has changed since. What a fix merged in, like the commit of someone else, nobody looked at:
        // then the merge reviews the whole pull request again.
        const to = seen.trees.get(null)
        const now =
          green && own && to && !merged ? await this.#workspaces.tree(workspaceId, null).catch(() => null) : null
        if (green && own && to && now === to) green.reviewed = { from: own.from, to }
        return finished
      }
      left = review.findings
    }
    return this.#leftToUser(turn, running, input, place, [left, ...unseen].join('\n'), seen)
  }

  /**
   * What a review of the second fix still found is left to the user, as the owner decided on 2026-12-10 (A): the agent
   * that works now puts it in the status at the end of its answer. Like a reviewer, it may only look, with none of the
   * task's tools and nobody to ask. What the user writes meanwhile waits for the turn, which takes it in after it.
   */
  async #leftToUser(
    turn: Turn,
    running: Running,
    input: TurnInput,
    place: Place,
    left: string,
    seen: Seen,
  ): Promise<End> {
    const teller = this.#worker(turn, input)
    const session = this.#sessionOf(turn, teller.family)
    const tell: TurnInput = {
      ...this.#now(turn, input),
      ...{ account: teller, session, text: reviewLeft(left), attachments: [] },
      ...{ readOnly: true, writable: [], unguarded: false, hub: null, direct: [], docker: null },
      ask: async () => NO_QUESTIONS,
      useTool: async () => REPORT_ONLY,
      permit: onlyLooking(input.cwd, REPORT_ONLY.message, this.#store.getChat(turn.chatId).createdAt),
    }
    const end = await this.#agents(turn, running, tell, { takesMessages: false })
    if (running.stoppedBy) return running.stoppedBy
    // The work is done and checked, and what is left is in the chat: a report that could not be written fails nothing,
    // also not when the user allowed no more spending for it, which the chat says already.
    if (typeof end !== 'string' && end.type === 'turn.failed') {
      this.#notice(turn, `The agent could not say what is left: ${end.message}`)
    }
    if (await this.#changedSince(place.workspaceId, place.folders, seen, false)) {
      this.#notice(
        turn,
        'Files changed while the agent said what is left. Neither the checks nor a review have seen them.',
      )
    }
    return { type: 'turn.finished' }
  }

  /** Whether a folder of the task has changed since the last review saw it. `unknown`: what counts when that is not known. */
  async #changedSince(workspaceId: string, folders: TaskFolder[], seen: Seen, unknown: boolean): Promise<boolean> {
    for (const { repository } of folders) {
      const before = seen.trees.get(repository)
      const now = await this.#workspaces.tree(workspaceId, repository).catch(() => null)
      if (!before || !now) {
        if (unknown) return true
      } else if (now !== before) return true
    }
    return false
  }

  /** The input of a turn with who works on it now: the user may have switched it, also to another model. */
  #now(turn: Turn, input: TurnInput): TurnInput {
    const { model, effort } = this.#store.findTurn(turn.id) ?? input
    return { ...input, account: this.#worker(turn, input), model, effort: effort ?? null }
  }

  /** The account that works on the turn now: at a limit, another one of the same agent may have taken over. */
  #worker(turn: Turn, input: TurnInput): Account {
    return this.#store.getAccount(this.#store.findTurn(turn.id)?.accountId ?? input.account.id)
  }

  /**
   * One review in a clean session that may only look, with `request`: of the change of the turn, or of only what the
   * agent changed for what a review found (`fixes`). The chat shows that it started before its request is made. `null`
   * when it was stopped or could not run.
   */
  async #reviewOnce(
    turn: Turn,
    running: Running,
    input: TurnInput,
    place: Place,
    {
      account,
      model,
      fixes,
      request,
      ms = REVIEW_MS,
      unseen = '',
    }: {
      account: Account
      model: string
      fixes: boolean
      request: () => Promise<string>
      ms?: number
      /** Of a review of the fixes: what it is not shown of what the review before found, see `review.finished`. */
      unseen?: string
    },
  ): Promise<{ ok: boolean; findings: string } | null> {
    const { workspaceId } = place
    this.#inRound(turn, running)
    // What the user said before it may have ended the work: then no review begins, and none is told as cut off.
    await this.#untilRead(turn.id, running)
    if (running.stoppedBy) return null
    this.#store.append(turn, { type: 'review.started', accountId: account.id, model, ...(fixes ? { fixes } : {}) })
    const text = await request()
    const before = new Map<string | null, Set<string>>()
    for (const { repository } of place.folders) {
      before.set(repository, new Set(await this.#workspaces.untracked(workspaceId, repository).catch(() => [])))
    }
    // It may run the tests and builds, which write what git ignores. The code stays closed.
    const writable = await this.#workspaces.scratch(workspaceId).catch(() => [])
    const result = await this.#review(
      turn,
      running,
      {
        ...input,
        // A reviewer only looks, also in a project with Full access: the guard keeps the code closed, and Docker.
        ...{ account, model, effort: null, session: null, writable, readOnly: true, unguarded: false, docker: null },
        ...{ instructions: REVIEW_INSTRUCTIONS, withoutConversation: '' },
        text,
        attachments: [],
        // A clean session: none of the task's tools, servers or permissions, so that nothing it runs is allowed by what
        // the user allowed the task, and nobody is asked for it.
        ...{ hub: null, direct: [] },
        ask: async () => NO_QUESTIONS,
        useTool: async () => REVIEWER_LOOKS,
        permit: onlyLooking(input.cwd, REVIEWER_LOOKS.message, this.#store.getChat(turn.chatId).createdAt),
      },
      ms,
    )
    // Of a turn that ended without its reviewer, new files may be of the agent that goes on since.
    if (!running.left) await this.#removeNew(turn, workspaceId, place.folders, before)
    if (running.stoppedBy) return null
    // An answer that says neither that it is fine nor what is wrong counts as no review.
    const read = result.failed === null ? readReview(result.text) : null
    if (!read) {
      const why = result.failed ?? 'the reviewer said neither "VERDICT: OK" nor what is wrong'
      this.#notice(turn, `The review${fixes ? ' of the fixes' : ''} was skipped: ${why}`)
      return null
    }
    this.#store.append(turn, { type: 'review.finished', ...read, ...(unseen ? { unseen } : {}) })
    return read
  }

  /**
   * What changed in each folder since the last review saw it, for a review of the fixes, and the folders as this review
   * sees them. Also what something else changed meanwhile is part of it, so that nothing counts as seen that was not.
   * What a merge of another branch brought, like main, is left out, as in the first review.
   */
  async #fixedChanges(
    workspaceId: string,
    folders: TaskFolder[],
    before: Seen,
  ): Promise<{ shown: ReviewedChange[]; checking: string[]; seen: Seen; merged: boolean }> {
    const changed: { folder: TaskFolder; from: string; to: string; merged: boolean }[] = []
    const head = await this.#workspaces.head(workspaceId).catch(() => null)
    const seen: Seen = { trees: new Map(before.trees), head }
    let ownMerged = false
    for (const folder of folders) {
      const start = before.trees.get(folder.repository)
      const to = start && (await this.#workspaces.tree(workspaceId, folder.repository).catch(() => null))
      if (!start || !to) continue
      seen.trees.set(folder.repository, to)
      if (to === start) continue
      const unmerged = { tree: start, merged: false }
      const { tree: from, merged } =
        folder.repository === null && before.head
          ? await this.#workspaces.ownBase(workspaceId, start, before.head, null).catch(() => unmerged)
          : unmerged
      ownMerged ||= merged
      if (to !== from) changed.push({ folder, from, to, merged })
    }
    const shown: ReviewedChange[] = []
    const checking: string[] = []
    for (const { folder, from, to, merged } of changed) {
      const length = Math.floor(FIXES_PATCH / changed.length)
      const change = await this.#workspaces.patchBetween(workspaceId, from, to, length, folder.repository)
      shown.push({ ...folder, ...change, from, to, merged })
      const files = await this.#workspaces.changedBetween(workspaceId, from, to, folder.repository).catch(() => [])
      const found = await this.#checkingFiles(workspaceId, from, to, files, folder.repository)
      checking.push(...found.map((file) => fileIn(folder, file)))
    }
    return { shown, checking, seen, merged: ownMerged }
  }

  /**
   * The changed files that say what is tested or how it is checked: tests, the settings of checks, and a package.json
   * whose scripts have changed.
   */
  async #checkingFiles(
    workspaceId: string,
    from: string,
    to: string,
    files: string[],
    repository: string | null,
  ): Promise<string[]> {
    const found: string[] = []
    for (const file of files) {
      if (basename(file) !== 'package.json') {
        if (isChecking(file)) found.push(file)
        continue
      }
      const [before, after] = await Promise.all(
        [from, to].map((tree) => this.#workspaces.fileAt(workspaceId, tree, file, repository)),
      )
      if (scriptsOf(before ?? null) !== scriptsOf(after ?? null)) found.push(file)
    }
    return found
  }

  /**
   * Tells the user when checks pass although the turn has changed what they test or run, in one of these folders. Once
   * for the same files.
   */
  async #tellChecking(
    turn: Turn,
    running: Running,
    workspaceId: string,
    folders: TaskFolder[],
    trees: Trees | null,
  ): Promise<void> {
    if (!trees) return
    const checking: string[] = []
    for (const folder of folders) {
      const { repository } = folder
      const start = trees.get(repository)
      const now = start && (await this.#workspaces.tree(workspaceId, repository).catch(() => null))
      if (!start || !now || now === start) continue
      // Tests that came with a merge of another branch, like main, were not changed by the agent.
      const { tree: from } = await this.#ownBase(turn, workspaceId, start, repository)
      if (now === from) continue
      const files = await this.#workspaces.changedBetween(workspaceId, from, now, repository).catch(() => [])
      const found = await this.#checkingFiles(workspaceId, from, now, files, repository).catch(() => [])
      checking.push(...found.map((file) => fileIn(folder, file)))
    }
    const told = checking.join('\n')
    if (checking.length === 0 || told === running.toldChecking) return
    running.toldChecking = told
    this.#notice(turn, checksPassWith(checking))
  }

  /** Where the turn's own changes of a folder count from, see `Workspaces.ownBase`. Its own folder only. */
  #ownBase(
    turn: Turn,
    workspaceId: string,
    start: string,
    repository: string | null,
  ): Promise<{ tree: string; merged: boolean }> {
    const head = repository === null ? this.#headBefore(turn) : null
    return this.#workspaces.ownBase(workspaceId, start, head, repository).catch(() => ({ tree: start, merged: false }))
  }

  /** The commit on which the own folder of a task was when what this turn does began. */
  #headBefore(turn: Turn): string | null {
    const known = this.#baseHeads.get(turn.id)
    return (known === undefined ? this.#store.findTurn(turn.id)?.head : known) ?? null
  }

  /** `afresh`: only what was found green on files that were all read again, for a merge that nobody is asked about. */
  #greenOf(workspaceId: string, afresh = false): Green {
    const key = afresh ? `${workspaceId} afresh` : workspaceId
    const known = this.#green.get(key) ?? {}
    this.#green.set(key, known)
    return known
  }

  /** Whether an agent runs in a turn of a task now, in any of its chats, besides the review of a merge. */
  #isWorkedOn(workspaceId: string): boolean {
    return [...this.#running, ...this.#left].some(([turnId, { run }]) => {
      const chatId = run && this.#store.findTurn(turnId)?.chatId
      return chatId ? this.#store.findChat(chatId)?.workspaceId === workspaceId : false
    })
  }

  /** Keeps whether the checks of the task's own folder passed on the files it has now, for a merge of the Decider. */
  async #noteChecks(workspaceId: string, checked: Checked[], failed: FailedCheck[] | null): Promise<void> {
    const own = checked.find(({ repository }) => repository === null)
    if (!own || own.checks.length === 0) return
    const green = this.#greenOf(workspaceId)
    delete green.checked
    if (failed?.length !== 0) return
    const tree = await this.#workspaces.tree(workspaceId).catch(() => null)
    if (tree) green.checked = checkedAs(tree, own.checks)
  }

  /**
   * Whether Vecdo's checks and a review are green on exactly what the task's own folder has now, before the engine merges
   * what the Decider decided to merge into `base`, the main branch, as the owner decided on 2026-12-10. What is not known
   * yet runs now, in the chat of `turn`: the checks of the task, in the data guard unless the project has Full access,
   * and a review of all that the pull request brings into `base`, in a clean session that may only look. `from`: the
   * files where the branch parted from `base`, as GitHub knows them, else as the git of the task does. With it nobody is
   * asked about the merge: then every file is read again, nothing counts that was green before, and checks that the user
   * did not set are those that the project had there, never what the task made of them. `step` hears how
   * each goes. `signal` stops them.
   */
  async greenForMerge(
    turn: Turn,
    {
      base,
      from: parted,
      signal,
      step,
    }: { base: string; from?: string; signal: AbortSignal; step: (step: MergeStep) => void },
  ): Promise<GreenForMerge> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const stopped = { ok: false, fix: false, why: 'Vecdo stopped before it had checked everything.' } as const
    const own = await this.#checksForMerge(workspaceId, parted)
    if (!own || own.checks.length === 0) {
      step({ kind: 'checks', state: 'failed', text: 'none for this project' })
      return {
        ok: false,
        fix: false,
        why: 'Vecdo runs no checks in this project, so nothing shows that the code works.',
      }
    }
    const running = this.#runningFor(signal)
    const green = this.#greenOf(workspaceId, parted !== undefined)
    const names = andList(own.checks.map(({ name }) => name))
    const pass = `${names} ${own.checks.length === 1 ? 'passes' : 'pass'}`
    const treeNow = () =>
      parted === undefined ? this.#workspaces.tree(workspaceId) : this.#workspaces.treeAfresh(workspaceId)
    const tree = await treeNow()
    if (green.checked === checkedAs(tree, own.checks)) step({ kind: 'checks', state: 'ok', text: pass })
    else {
      step({ kind: 'checks', state: 'waiting', text: '' })
      const leave = await this.#turnToCheck(turn, running, checksOf(own))
      if (!leave) return stopped
      let failed: FailedCheck[] | null
      const setUp = new Set<string>()
      try {
        // What is proven has to be what is merged: files that changed while the checks waited are not those of `tree`.
        if ((await treeNow()) !== tree) {
          step({ kind: 'checks', state: 'failed', text: 'the files changed' })
          return { ok: false, fix: false, why: 'The files of the task changed while its checks waited for their turn.' }
        }
        step({ kind: 'checks', state: 'running', text: `${names} ${own.checks.length === 1 ? 'runs' : 'run'}` })
        failed = await this.#check(turn, running, [own], setUp)
      } finally {
        leave()
      }
      const waited = await this.#withServices(turn, running, [own], setUp, failed, { onlyThese: true })
      if (signal.aborted) return stopped
      if (waited.changed) {
        step({ kind: 'checks', state: 'failed', text: 'the files changed' })
        return { ok: false, fix: false, why: 'The files of the task changed while its checks waited for a service.' }
      }
      failed = waited.failed
      if (failed === null) {
        step({ kind: 'checks', state: 'failed', text: 'cannot run here' })
        return { ok: false, fix: false, why: 'The checks cannot run on this computer.' }
      }
      const wrong = ofTheCode(failed)
      if (wrong.length > 0) {
        const fail = `${andList(wrong.map(({ name }) => name))} ${wrong.length === 1 ? 'fails' : 'fail'}`
        step({ kind: 'checks', state: 'failed', text: fail })
        return { ok: false, fix: true, why: `${fail}.`, work: checksFailed(wrong, ''), holds: true }
      }
      if (failed.length > 0) {
        step({ kind: 'checks', state: 'failed', text: 'a service that they need is not there' })
        return { ok: false, fix: false, why: `Nothing shows that the code works: ${needWords(failed)}.` }
      }
      // A check that writes, like a formatter, has changed what is merged.
      if ((await treeNow()) !== tree) {
        step({ kind: 'checks', state: 'failed', text: 'changed files' })
        return { ok: false, fix: true, why: 'The checks changed files.', work: CHECKS_CHANGED }
      }
      green.checked = checkedAs(tree, own.checks)
      step({ kind: 'checks', state: 'ok', text: pass })
    }
    const { review } = this.#store.getSettings()
    const reviewer = this.#reviewer()
    if (!review) {
      step({ kind: 'review', state: 'failed', text: 'reviews are off' })
      return { ok: false, fix: false, why: 'Reviews are off in Settings, so nobody looked at the change.' }
    }
    const from = parted ?? (await this.#workspaces.mergeBase(workspaceId, base)).tree
    if (green.reviewed?.from === from && green.reviewed.to === tree) {
      step({ kind: 'review', state: 'ok', text: 'found nothing' })
      return { ok: true, tree }
    }
    // Who reviews every change, never with a key, like the Decider itself.
    const now = this.#store.findTurn(turn.id) ?? turn
    const account = this.#store.getAccount(reviewer?.accountId ?? now.accountId)
    const model = reviewer?.model ?? now.model
    if (account.kind === 'key') {
      step({ kind: 'review', state: 'failed', text: 'would cost money' })
      return { ok: false, fix: false, why: 'The review would run with an API key, which costs money.' }
    }
    const maintenance = await this.#untilCliReady(account.family)
    if (maintenance) {
      const doing = maintenance === 'update' ? 'updating' : 'installing'
      step({ kind: 'review', state: 'failed', text: 'could not run' })
      return {
        ok: false,
        fix: false,
        why: `The review could not run: Vecdo is ${doing} ${FAMILY_NAMES[account.family]}. Try again in a moment.`,
      }
    }
    const who = `${FAMILY_NAMES[account.family]} ${account.label}`
    step({ kind: 'review', state: 'running', text: `${who} reviews all that it brings into ${base}` })
    // Of the pull request, not of the turn: what the turn's reviews found is not changed by it.
    this.#store.append(turn, { type: 'review.started', accountId: account.id, model, merge: true })
    const folder = this.#workspaces.folders(workspaceId).find(({ repository }) => repository === null)
    const { path: cwd } = this.#store.getWorkspace(workspaceId)
    const change = await this.#workspaces.patchBetween(workspaceId, from, tree, REVIEW_PATCH)
    const files = await this.#workspaces.changedBetween(workspaceId, from, tree)
    const checking = await this.#checkingFiles(workspaceId, from, tree, files, null)
    const before = new Map([[null, new Set(await this.#workspaces.untracked(workspaceId).catch(() => []))]])
    const shown = { repository: null, name: folder?.name ?? '', path: cwd, ...change, from, to: tree }
    const result = await this.#review(turn, running, {
      ...{ account, model, effort: null, key: null, session: null, attachments: [] },
      ...{ instructions: REVIEW_INSTRUCTIONS, withoutConversation: '' },
      text: mergeReviewRequest(this.#asked(now), shown, base, checking),
      // It may run the tests and builds, which write what git ignores. The code stays closed, also with Full access.
      ...{ cwd, writable: await this.#workspaces.scratch(workspaceId).catch(() => []), readOnly: true },
      ...{ unguarded: false, skills: this.#skills.folders(cwd), hub: null, direct: [] },
      marks: this.marksFor(turn.chatId),
      useTool: async () => REVIEWER_LOOKS,
      ask: async () => NO_QUESTIONS,
      permit: onlyLooking(cwd, REVIEWER_LOOKS.message, this.#store.getChat(turn.chatId).createdAt),
      log: () => {},
    })
    // While an agent works there too, like one that waits for this merge, a new file is its own.
    if (folder && !this.#isWorkedOn(workspaceId)) await this.#removeNew(turn, workspaceId, [folder], before)
    if (signal.aborted) return stopped
    if (result.failed !== null) {
      step({ kind: 'review', state: 'failed', text: 'could not run' })
      return { ok: false, fix: false, why: `The review could not run: ${result.failed}` }
    }
    const read = readReview(result.text)
    if (!read) {
      step({ kind: 'review', state: 'failed', text: 'gave no verdict' })
      return { ok: false, fix: false, why: 'The reviewer said neither that the change is fine nor what is wrong.' }
    }
    const { ok, findings } = read
    this.#store.append(turn, { type: 'review.finished', ok, findings, merge: true })
    if (!ok) {
      const count = problemsIn(findings)
      step({ kind: 'review', state: 'failed', text: `found ${count === 1 ? 'a problem' : `${count} problems`}` })
      return { ok: false, fix: true, why: 'The review found problems.', work: reviewFound(findings), holds: true }
    }
    green.reviewed = { from, to: tree }
    step({ kind: 'review', state: 'ok', text: 'found nothing' })
    return { ok: true, tree }
  }

  /**
   * The CI of the project on this computer, before a merge of the Decider when the CI on GitHub could not run, like at
   * the limit of its minutes, as the owner decided on 2026-12-10: on exactly the commit `sha`, which the task's own folder
   * has, the commands that the user set for it (`ci.set`), one after the other, in the data guard unless the project has
   * Full access, like the checks. A command in a container needs Docker. Without such commands, the checks of the task
   * are its CI, which passed on this commit already.
   */
  async localCiForMerge(
    turn: Turn,
    { sha, signal, step }: { sha: string; signal: AbortSignal; step: (step: MergeStep) => void },
  ): Promise<LocalCiResult> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const short = sha.slice(0, 7)
    const [{ head, clean }, tree] = await Promise.all([
      this.#workspaces.committed(workspaceId),
      this.#workspaces.tree(workspaceId),
    ])
    if (head !== sha || !clean) {
      step({ kind: 'local', state: 'failed', text: 'the files changed' })
      return { ok: false, why: 'the files of the task changed meanwhile.' }
    }
    const commands = this.#store.getCi(projectId) ?? []
    if (commands.length === 0) {
      const own = this.#checksIn(workspaceId).find(({ repository }) => repository === null)
      if (own && this.#greenOf(workspaceId).checked === checkedAs(tree, own.checks)) {
        step({ kind: 'local', state: 'ok', text: `Vecdo's checks passed on ${short}` })
        return { ok: true }
      }
      step({ kind: 'local', state: 'failed', text: 'none on this computer' })
      return { ok: false, why: 'the project has no CI on this computer.' }
    }
    const running = this.#runningFor(signal)
    if (commands.some(({ container }) => container)) {
      const why = 'the CI of the project on this computer runs in a container'
      const { ok, text } = this.#services
        ? await this.#bringUp(turn, running, { ports: null, onlyDocker: true, why, tellsMissing: true })
        : { ok: await dockerRuns(), text: '' }
      if (!ok) {
        step({ kind: 'local', state: 'failed', text: 'Docker does not run' })
        return { ok: false, why: `Docker does not run, which its CI on this computer needs. ${text}`.trim() }
      }
    }
    const shown = commands.map(({ name, command }) => ({ name: `${name} (CI here)`, command }))
    const leave = await this.#turnToCheck(turn, running, shown)
    if (!leave) return { ok: false, why: 'Vecdo stopped before its CI on this computer was done.' }
    try {
      // Exactly the commit that is merged, also after it waited for its turn.
      const [now, files] = await Promise.all([
        this.#workspaces.committed(workspaceId),
        this.#workspaces.tree(workspaceId),
      ])
      if (now.head !== sha || !now.clean || files !== tree) {
        step({ kind: 'local', state: 'failed', text: 'the files changed' })
        return { ok: false, why: 'the files of the task changed meanwhile.' }
      }
      return await this.#runLocalCi(turn, running, { sha, tree, commands, signal, step })
    } finally {
      leave()
    }
  }

  /** Runs the commands of the CI on this computer, when it is their turn, on the files `tree` of the commit `sha`. */
  async #runLocalCi(
    turn: Turn,
    running: Running,
    {
      sha,
      tree,
      commands,
      signal,
      step,
    }: { sha: string; tree: string; commands: CiCommand[]; signal: AbortSignal; step: (step: MergeStep) => void },
  ): Promise<LocalCiResult> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { path } = this.#store.getWorkspace(workspaceId)
    const short = sha.slice(0, 7)
    const names = andList(commands.map(({ name }) => name))
    step({ kind: 'local', state: 'running', text: `${names} ${commands.length === 1 ? 'runs' : 'run'} on ${short}` })
    const { guard, closed } = await this.#guardOfChecks(turn, path)
    for (const { name, command, container, image } of commands) {
      // A stop that came while nothing ran: no command starts any more.
      if (signal.aborted) return { ok: false, why: 'Vecdo stopped before its CI on this computer was done.' }
      const shown = `${name} (CI here)`
      const run = async (): Promise<FailedCheck> => {
        this.#store.append(turn, { type: 'check.started', name: shown, command })
        running.check = new AbortController()
        const writable = [path, gitCommonDir(path)]
        const { signal: stop } = running.check
        // A container of the CI is started by the engine itself, with a copy of the commit and no folder of this
        // computer. A script of the project that starts one gets it through the filter of Docker of the task.
        const result: CheckResult = await (container
          ? runInContainer({ repository: path, sha, image: image ?? '', command, signal: stop, timeoutMs: LOCAL_CI_MS })
          : runCheck(command, path, guard, writable, stop, {
              timeoutMs: LOCAL_CI_MS,
              marks: this.marksFor(turn.chatId),
            })
        ).catch((error: unknown) => ({ ok: false, seconds: 0, output: (error as Error).message }))
        const lack = result.ok ? null : await this.#lackOf(turn, running, shown, result, closed)
        running.check = null
        const ended = { name: shown, command, ...result, lack }
        this.#ended(turn, ended)
        return ended
      }
      let ended = await run()
      let why = ''
      while (ended.lack) {
        const before = await this.#workspaces.tree(workspaceId)
        const { there, missing } = await this.#supplied(turn, running, [ended], true)
        why = missing?.text ?? ''
        if (there.length === 0) break
        // Exactly the commit that is merged, also after it waited for a service.
        if ((await this.#workspaces.tree(workspaceId)) !== before) {
          step({ kind: 'local', state: 'failed', text: 'the files changed' })
          return { ok: false, why: 'the files of the task changed meanwhile.' }
        }
        // A stop that came while Vecdo looked at them: it does not run again.
        if (signal.aborted) break
        ended = await run()
      }
      if (signal.aborted) return { ok: false, why: 'Vecdo stopped before its CI on this computer was done.' }
      if (ended.lack) {
        step({ kind: 'local', state: 'failed', text: `${name} needs ${ended.lack.text}` })
        const says = `its CI on this computer says nothing of the code, because ${needWords([ended])}.`
        return { ok: false, why: `${says} ${why}`.trim() }
      }
      if (!ended.ok) {
        step({ kind: 'local', state: 'failed', text: `${name} fails on ${short}` })
        return { ok: false, why: `its CI on this computer failed: ${name}.` }
      }
    }
    if ((await this.#workspaces.tree(workspaceId)) !== tree) {
      step({ kind: 'local', state: 'failed', text: 'changed files' })
      return { ok: false, why: 'its CI on this computer changed files.' }
    }
    step({ kind: 'local', state: 'ok', text: `${names} ${commands.length === 1 ? 'passes' : 'pass'} on ${short}` })
    return { ok: true }
  }

  /** The CI that the user has set for a project on this computer, or the checks of its tasks without it. */
  localCi(projectId: string): LocalCi {
    const set = this.#store.getCi(projectId)
    if (set && set.length > 0) return { commands: set, automatic: false }
    const commands = this.checks(projectId).checks.map((check) => ({ ...check, container: false, image: null }))
    return { commands, automatic: true }
  }

  setLocalCi(projectId: string, commands: CiCommand[] | null): LocalCi {
    // Vecdo starts the container itself, from an image the user chose.
    const imageless = commands?.find(({ container, image }) => container && !image)
    if (imageless)
      throw new RequestError(
        'invalid',
        `"${imageless.command}" runs in a container, which needs the image to start, like: vecdo ci set --container "${imageless.command}" --image node:26`,
      )
    this.#store.setCi(projectId, commands && commands.length > 0 ? commands : null)
    return this.localCi(projectId)
  }

  /** A run of checks and a review for a merge, outside of the work of a turn, which `signal` stops. */
  #runningFor(signal: AbortSignal): Running {
    const running: Running = {
      ...{ before: () => '', words: '', attachments: [] },
      ...{ run: null, worker: null, messages: [], stoppedBy: null, stoppedFor: null, next: null, makeWay: null },
      goesAlong: [],
      ...{ done: Promise.resolve(), over: Promise.resolve(), clock: null, leave: () => {}, left: null },
      ...{ check: null, toldChecking: '', declined: false },
      ...{ pausing: null, safe: null, settle: null, wake: null, own: new Set<string>(), resumes: null, chosen: null },
      docker: false,
      tries: noTries(),
    }
    const stop = () => {
      running.stoppedBy = 'engine'
      running.check?.abort()
      running.run?.stop()
    }
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    return running
  }

  /** Runs a reviewer until it has answered. Its events are not part of the chat, only its answer is. */
  async #review(
    turn: Turn,
    running: Running,
    input: TurnInput,
    ms = REVIEW_MS,
  ): Promise<{ text: string; failed: string | null }> {
    const { id, label } = input.account
    let run = input
    for (;;) {
      // A stop that came while the request was made, before the reviewer runs.
      if (running.stoppedBy) return { text: '', failed: 'Stopped' }
      const { over, goesOn, session, ...result } = await this.#reviewRun(turn, running, run, ms)
      if (over?.is === 'used' && !over.onlyHere) this.#tellBudget(turn, id, true)
      if (over?.is === 'used' || over?.is === 'unticked' || (!over && !goesOn)) return result
      if (over?.is === 'held') await this.#untilFree(turn, running, input, over.why)
      // A key without a budget spends only what the user has allowed for the task, also in a review, and asks at the cap.
      const refused = over?.is === 'asks' && !(await this.#allowSpending(turn, id))
      if (running.stoppedBy) return { text: '', failed: 'Stopped' }
      if (refused) {
        running.declined = true
        return { text: '', failed: `the task does not spend more with "${label}", as you chose` }
      }
      // It goes on where it was stopped, in its own clean session, so that what it has done is not paid for twice. Should
      // the CLI no longer have that session, the reviewer gets the whole request again first, never only the words to go on.
      if (session) {
        const again = { session: { id: session, account: input.account }, text: REVIEW_GO_ON }
        run = { ...input, ...again, withoutConversation: `${input.text}\n\n` }
      }
    }
  }

  /**
   * One run of a reviewer. `over`: why its key may not spend more, before it answered. `goesOn`: its CLI has spent all
   * that it was given, and there is more by now. `session`: its own conversation, which it can go on with.
   */
  async #reviewRun(
    turn: Turn,
    running: Running,
    input: TurnInput,
    ms: number,
  ): Promise<{ text: string; failed: string | null; over: Over | null; goesOn: boolean; session: string | null }> {
    const { id } = input.account
    const session = input.session?.id ?? null
    const maintenance = await this.#untilCliReady(input.account.family, () => running.stoppedBy !== null)
    if (maintenance) {
      const doing = maintenance === 'update' ? 'updating' : 'installing'
      return {
        text: '',
        failed: `Vecdo is ${doing} ${FAMILY_NAMES[input.account.family]}. Try again in a moment.`,
        ...{ over: null, goesOn: false, session },
      }
    }
    // A key only reviews its own work, so what it costs belongs to the account of the turn.
    const spender = this.#spends(turn, running, input)
    if (spender && 'is' in spender) return { text: '', failed: spender.why, over: spender, goesOn: false, session }
    let text = ''
    let failed: string | null = 'The reviewer ended without a result'
    let atLimit = false
    let started = session
    const active = { family: input.account.family }
    this.#reviewing.add(active)
    const timer = setTimeout(() => running.run?.stop(), ms)
    try {
      if (spender) this.#logSpending(turn, input.account)
      const key = spender && { command: this.#secrets.command(id), left: spender.left }
      running.run = this.#adapters[input.account.family].run({ ...input, key })
      for await (const event of running.run.events) {
        if (event.type === 'session.started') started = event.nativeSessionId
        if (event.type === 'text.delta') text += event.text
        if (event.type === 'cost') {
          this.#store.append(turn, event)
          spender?.spent(event.usd)
          this.#tellBudget(turn, id, spender?.over?.is === 'used')
          // It only reads, so nothing of it is left half done.
          if (spender?.over) running.run?.stop()
        }
        if (event.type === 'usage') {
          this.#store.recordUsage({ turnId: turn.id, accountId: id, model: input.model, kind: 'review', ...event })
        }
        if (event.type === 'turn.finished') failed = null
        if (event.type === 'turn.failed') failed = event.message
        atLimit = event.type === 'turn.failed' && event.reason === 'limit'
        if (event.type === 'turn.finished' || event.type === 'turn.failed') break
      }
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error)
    } finally {
      this.#reviewing.delete(active)
      clearTimeout(timer)
      running.run = null
      spender?.end()
    }
    if (failed === null) return { text, failed, over: null, goesOn: false, session: started }
    const over = spender?.over ?? null
    const goesOn = !over && atLimit && spender?.usedAll === true
    return { text, failed: over?.why ?? failed, over, goesOn, session: started }
  }

  /**
   * What the user asked for in the task, for a reviewer or the title. Never the words of a wake-up, which Vecdo wrote
   * and in which tasks are quoted: for such a turn it is what the user wrote before it, and that Vecdo began this one.
   */
  #asked(turn: Turn): string {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const first = this.#store.listTurns(workspaceId).find(({ chatId }) => chatId === turn.chatId)
    const { turn: own, begun } = askedIn(this.#store, turn)
    const texts = [first ?? own, own]
      .flatMap((one) => (one?.text && one.text !== CONTINUE ? [one] : []))
      .map((one) => inReplyTo(this.#store.quoteOf(one.id), 1_000) + askedAbout(one))
    const added = this.#store
      .readTurn(turn.id)
      .flatMap((event) =>
        event.type === 'message.added' && !event.byVecdo
          ? [inReplyTo(event.quote, 1_000) + askedAbout({ ...event, about: event.about ?? null })]
          : [],
      )
    const asked = [...new Set([...texts, ...added])].join('\n\nThen the user wrote:\n')
    const all = begun ? [asked, BEGUN_ASKED[begun]].filter(Boolean).join('\n\n') : asked || turn.text
    return withoutSecrets(this.#store.quoted(turn.chatId, all))
  }

  /** Removes the files that a reviewer has made in the folders of the task, although it may only look. */
  async #removeNew(
    turn: Turn,
    workspaceId: string,
    folders: TaskFolder[],
    before: Map<string | null, Set<string>>,
  ): Promise<void> {
    const own: string[] = []
    for (const folder of folders) {
      const known = before.get(folder.repository)
      if (!known) continue
      const now = await this.#workspaces.untracked(workspaceId, folder.repository).catch(() => [])
      const made = now.filter((file) => !known.has(file))
      for (const file of made) rmSync(join(folder.path, file), { force: true })
      // Left by pnpm when it stopped early: not the reviewer's doing.
      own.push(...made.filter((file) => !/(^|\/)_tmp_\d+_[0-9a-f]+$/.test(file)).map((file) => fileIn(folder, file)))
    }
    if (own.length > 0)
      this.#notice(turn, `The reviewer made files, although it may only look. They were removed: ${own.join(', ')}`)
  }

  /**
   * The turn of a task to run `checks`, while those of a few others run at most, and not on a computer that is very busy
   * (check-queue.ts). One turn for all of them, so that what they check does not change between two. Gives what ends it,
   * which has to be called, or `null` when the turn or the merge was stopped first. The time limits of the checks begin
   * after it.
   */
  async #turnToCheck(turn: Turn, running: Running, checks: Check[]): Promise<(() => void) | null> {
    if (running.stoppedBy) return null
    this.#inRound(turn, running)
    const stop = new AbortController()
    running.check = stop
    this.#waitToCheck.add(turn.id)
    try {
      return await this.#checkQueue.enter(stop.signal, (waitsFor, others) => {
        const waiting = checks.map(({ name, command }) => ({ name, command }))
        this.#store.append(turn, { type: 'check.waiting', checks: waiting, waitsFor, running: others })
      })
    } finally {
      running.check = null
      this.#waitToCheck.delete(turn.id)
    }
  }

  /**
   * Runs the checks of each folder one after the other, in a folder the first time after installing what is missing.
   * Those of the other repositories say where they ran, like "test in backend". `null` when they cannot run on this
   * computer.
   */
  async #check(turn: Turn, running: Running, folders: Checked[], setUp: Set<string>): Promise<FailedCheck[] | null> {
    const failed: FailedCheck[] = []
    for (const folder of folders) {
      if (folder.checks.length === 0) continue
      const { path } = folder
      const setup = setUp.has(path) ? null : setupFor(path)
      setUp.add(path)
      for (const own of setup ? [setup, ...folder.checks] : folder.checks) {
        // A stop that came while nothing ran: no check starts any more.
        if (running.stoppedBy) return failed
        const check = namedIn(folder, own)
        this.#store.append(turn, { type: 'check.started', name: check.name, command: check.command })
        running.check = new AbortController()
        let result: CheckResult
        let lack: Lack | null = null
        try {
          const { guard, closed } = await this.#guardOfChecks(turn, path)
          const marks = this.marksFor(turn.chatId)
          const { signal } = running.check
          result = await runCheck(check.command, path, guard, [path, gitCommonDir(path)], signal, { marks })
          // Cut off, as the user wants no more checks, it neither passed nor failed.
          if (running.stoppedBy === 'enough') return failed
          // Packages come from no service of the project, and are not installed once more with one.
          if (own === setup) delete result.unreached
          else if (!result.ok) lack = await this.#lackOf(turn, running, check.name, result, closed)
        } catch (error) {
          // Like on a computer without the data guard.
          const output = (error as Error).message
          this.#store.append(turn, { type: 'check.finished', name: check.name, ok: false, seconds: 0, output })
          this.#notice(turn, `The checks cannot run here: ${output}`)
          return null
        } finally {
          running.check = null
        }
        this.#ended(turn, { ...check, ...result, lack })
        if (running.stoppedBy) return failed
        if (!result.ok) failed.push({ ...check, ...result, lack })
        if (!result.ok && own === setup) break // without the packages the others fail as well
      }
    }
    return failed
  }

  #ended(turn: Turn, { name, ok, seconds, output, lack }: FailedCheck): void {
    const needs = lack ? { needs: lack.text } : {}
    this.#store.append(turn, { type: 'check.finished', name, ok, seconds, output: ok ? '' : output, ...needs })
  }

  /**
   * The guard of the checks of a turn, and whether Docker is closed in it. With Full access they run as the agents do,
   * without the guard, like the tests of Vecdo itself need; those of a task of Vecdo Bot in the minimum guard, like its
   * agent.
   */
  async #guardOfChecks(turn: Turn, path: string): Promise<{ guard: Guard; closed: boolean }> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const full = fullGuardOf(this.#store, projectId, turn.chatId)
    if (full) return { guard: full, closed: accessOf(this.#store, projectId, turn.chatId).led }
    const docker = this.#dockerOf(turn)
    const guard = withDocker(throughProxy(this.#guard, await this.#proxyOf(workspaceId), path), docker)
    return { guard, closed: docker === null }
  }

  /** The service of the project that a check needed and did not find. `null`: as far as Vecdo can tell the code failed. */
  async #lackOf(
    turn: Turn,
    running: Running,
    check: string,
    { unreached, output, seconds }: CheckResult,
    closed: boolean,
  ): Promise<Lack | null> {
    if (!this.#services || !unreached?.any) return null
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const failed = { project: projectId, task: workspaceId, unreached, output, seconds, closed }
    const lack = await this.#services.lacking(failed, running.check?.signal).catch((error) => {
      console.error('Vecdo could not look for what a check needs', error)
      return null
    })
    // It ran once more with the service already, so what it says now it says of the code.
    return lack?.back && lacksOf({ name: check, lack }).every((each) => running.served?.get(each)) ? null : lack
  }

  /**
   * Checks that failed because a service of the project is not there, like its database in a Docker that is closed: Vecdo
   * brings it up and runs only these once more, as the owner asked on 2026-12-29, with those that may have failed by it
   * too (`isUnsure`). The checks of other tasks need not wait meanwhile, because Docker may take minutes. One that finds
   * only then what else it needs, like the database once Docker itself is there, gets that too. What a check still lacks
   * after that the chat says, and nobody is asked to change the code for it.
   *
   * When somebody changes files meanwhile, like the user, all checks run again, because the others have not seen these.
   * With `onlyThese`, for a merge, none does (`changed`): the files of before are what is merged, and an agent would be
   * asked to commit what the user is writing, as if the checks had written it.
   */
  async #withServices(
    turn: Turn,
    running: Running,
    folders: Checked[],
    setUp: Set<string>,
    first: FailedCheck[] | null,
    { onlyThese = false } = {},
  ): Promise<{ failed: FailedCheck[] | null; changed: boolean }> {
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const missed: Missing[] = []
    let failed = first
    for (;;) {
      const lacking = failed?.filter(isLacking) ?? []
      if (!failed || lacking.length === 0 || running.stoppedBy) return { failed, changed: false }
      const beside = lackBeside(lacking)
      const unsure = beside ? failed.filter(isUnsure) : []
      for (const one of unsure) {
        one.lack = beside
        // Said of its run that has ended already, so that nobody takes that for a failure of the code meanwhile.
        this.#ended(turn, { ...one, seconds: 0, output: '' })
      }
      const trees = await this.#workspaces.trees(workspaceId).catch(() => null)
      const { there, missing } = await this.#supplied(turn, running, lacking)
      if (missing) missed.push(missing)
      if (there.length === 0) {
        const all = [...lacking, ...unsure]
        const lacks = all.flatMap(lacksOf)
        // What was tried just now has a line in the chat that needs an end. Else the chat hears only what is new.
        const isNews = missed.length > 0 || lacks.some((each) => !running.lacked?.has(each))
        if (isNews && !running.stoppedBy) this.#store.append(turn, { type: 'notice', ...couldNotTell(all, missed) })
        running.lacked = new Set([...(running.lacked ?? []), ...lacks])
        return { failed, changed: false }
      }
      const those = [...there, ...unsure]
      const isOne = (folder: Checked, check: Check) => those.some(({ name }) => name === namedIn(folder, check).name)
      const again = folders.map((all) => ({ ...all, checks: all.checks.filter((check) => isOne(all, check)) }))
      const leave = await this.#turnToCheck(turn, running, again.flatMap(checksOf))
      if (!leave) return { failed, changed: false }
      try {
        // Files that changed meanwhile are not those that the other checks have seen.
        const changed = (await this.#changed(workspaceId, folders, trees)).length > 0
        if (changed && onlyThese) return { failed, changed }
        const others = changed ? [] : failed.filter((one) => !those.includes(one))
        const second = await this.#check(turn, running, changed ? folders : again, setUp)
        failed = second && [...others, ...second]
      } finally {
        leave()
      }
    }
  }

  /**
   * Of checks that lack a service those that find it now, because it is there again or Vecdo brings it up: each by its own
   * service, and each of these once in a turn, so that a check that never finds it does not run twice at each fix.
   * `missing`: why the others do not, which the chat hears from here only with `tellsMissing`.
   */
  async #supplied(
    turn: Turn,
    running: Running,
    lacking: FailedCheck[],
    tellsMissing = false,
  ): Promise<{ there: FailedCheck[]; missing: Missing | null }> {
    const served = running.served ?? new Map<string, boolean>()
    running.served = served
    // One whose service could not be had runs again too once that is there by itself.
    const first = lacking.filter((one) =>
      lacksOf(one).some((each) => !served.has(each) || (one.lack?.back && !served.get(each))),
    )
    const wanted = first.filter(({ lack }) => lack?.helps && !lack.back)
    const brought = wanted.length > 0 ? await this.#bringUp(turn, running, { ...needOf(wanted), tellsMissing }) : null
    if (running.stoppedBy) return { there: [], missing: null }
    const there = first.filter((one) => isSupplied(one, brought ? brought.up : []))
    for (const one of first) for (const each of lacksOf(one)) served.set(each, there.includes(one))
    return { there, missing: brought?.ok === false && brought.text ? brought : null }
  }

  /** Opens Docker where it is closed and starts what a turn needs of its project, until it is there or cannot be had. */
  async #bringUp(turn: Turn, running: Running, need: CheckNeed): Promise<Brought> {
    if (!this.#services) return { ok: false, up: null, text: '', short: '' }
    const { workspaceId } = this.#store.getChat(turn.chatId)
    const { projectId } = this.#store.getWorkspace(workspaceId)
    const stop = new AbortController()
    running.check = stop
    if (running.stoppedBy) stop.abort()
    try {
      return await this.#services.bringUp({
        ...{ ...need, turn, project: projectId, task: workspaceId, signal: stop.signal },
        tell: (said) => this.#store.append(turn, { type: 'notice', ...said }),
      })
    } finally {
      running.check = null
    }
  }

  /**
   * Lets one account after the other work, until the turn has an end. An agent that stops for a reason that passes, like
   * a lost connection, an error of the provider, a crash of its CLI or silence, is tried again in the same turn, as the
   * owner decided on 2026-12-18: up to ten times, after waits that grow from five seconds to five minutes, and the count
   * starts again when a step of it has finished. Never after a stop of the user, a usage limit, a login that was
   * refused or anything else that trying again cannot fix.
   */
  async #agents(turn: Turn, running: Running, first: TurnInput, { takesMessages = true } = {}): Promise<End> {
    const tried = new Set<string>()
    let input = first
    /** The message of this run as it is, without what Vecdo puts in front of it when it is sent once more. */
    let plain = first
    let worked = false
    /** A CLI has taken the conversation up in this run, so it may have kept the message. */
    let began = false
    let limit: Failure | undefined
    const renewed = new Set<string>()
    /** `same`: after an error that cut it off, when its CLI may have kept the message that it gets once more. */
    const again = (why: string, changes: Partial<TurnInput> = {}, same = false) => {
      plain = { ...plain, ...changes }
      input = this.#again(turn, plain, worked, why, same && began)
    }
    for (;;) {
      // A stop can come while nothing runs, like between the review and the fix: then nothing starts any more.
      if (running.stoppedBy) return running.stoppedBy
      if (running.next && takesMessages) {
        const { next } = running
        running.next = null
        const why = this.#closedSince(turn, input.account.id, next)
        if (why) {
          this.#store.choose(turn.chatId, null)
          this.#notice(
            turn,
            `The task stays with ${input.account.label}, because ${next.account.label} ${why.replace('the owner', 'you')}.`,
          )
          again('the switch to another account was not done')
        } else {
          input = this.#handOver(turn, running, plain, next, worked)
          plain = input
          if (next.by === 'user') running.chosen = next.account.id
          // Who the user chose begins anew, also with what it may try at its own limit.
          tried.clear()
          limit = undefined
          worked = false
          began = false
          running.tries = noTries()
          running.asksLogin = false
        }
      }
      if (running.asksLogin) {
        running.asksLogin = false
        const kept = await this.#keptNow(turn, input)
        const others = new Set([...tried, input.account.id])
        const next = kept ? await this.#nextAccount(turn.chatId, input, others) : null
        // Stopped, or another login chosen meanwhile, which counts more.
        if (running.stoppedBy || running.next) continue
        if (kept && !next) {
          return { type: 'turn.failed', reason: 'limit', message: `${kept} Its agent did not begin`, kept: true }
        }
        if (next) {
          this.#store.append(turn, { type: 'account.switched', from: input.account.id, to: next.id })
          again('the account had less left than is kept for the user', { account: next })
        }
      }
      const { account } = input
      tried.add(account.id)
      const { hung, ...attempt } = await this.#attempt(turn, running, input, takesMessages)
      let { end } = attempt
      worked ||= attempt.worked
      began ||= attempt.began
      // Without a word and without a step nothing is done, whatever its CLI says: such an end is never shown as "Done".
      const isSilent = end.type === 'turn.finished' && !attempt.worked && !this.#mayBeSilent(turn)
      if (isSilent) end = { type: 'turn.failed', reason: 'other', message: SILENT_END }
      // It got somewhere: errors that pass are counted anew after that. Not those of no known kind, and not all of the
      // turn, or an error that comes back after every step would be tried without end.
      if (attempt.progressed) running.tries.row = 0
      // It has done the last that the user wanted, so nobody checks, reviews or fixes anything after it.
      if (running.isLast && takesMessages && end.type === 'turn.finished') running.stoppedBy ??= 'enough'
      // A stopped agent often reports a failure. The stop is the real reason.
      if (running.stoppedBy) return end.type === 'turn.finished' ? end : running.stoppedBy
      // It was stopped for the one that the user chose, or could not go on before that.
      if (running.next && takesMessages && end.type !== 'turn.finished') continue

      // A key with a budget spends as far as that, and nobody is asked (key-budget.ts). While what is left of it is held
      // for others that work with it now, the task waits for them.
      const { over } = attempt
      if (over?.is === 'used' && !over.onlyHere) this.#tellBudget(turn, account.id, true)
      if (over?.is === 'held') {
        await this.#untilFree(turn, running, input, over.why, takesMessages)
        if (running.stoppedBy) return running.stoppedBy
        again('what was left of the budget of its API key was held for other agents, and there is room again')
        continue
      }
      // One without a budget spends only as much as the user has allowed for this task, and asks at the cap.
      if (over?.is === 'asks') {
        const more = await this.#allowSpending(turn, account.id)
        if (running.stoppedBy) return running.stoppedBy
        if (!more) {
          this.#notice(turn, `The task does not spend more with "${account.label}", as you chose.`)
          running.declined = true
          return 'user'
        }
        again('the user has allowed more money for this task')
        continue
      }
      if (attempt.goesOn) {
        again('the budget of its API key has room again')
        continue
      }

      if (hung && end.type !== 'turn.finished') {
        const minutes = `${Math.round(this.#silenceMs / 60_000)} minutes`
        const silent: Failure = {
          type: 'turn.failed',
          reason: 'other',
          message: `The agent said nothing for ${minutes}`,
        }
        const go = await this.#tryAgain(turn, running, account, silent, 'row')
        if (go !== true) return go
        again('you did not react any more', {}, true)
        continue
      }

      // A CLI that keeps the login in the account's own folder, which its turns may write, like Antigravity on Windows:
      // renewing it outside cannot help, so the turn ends at once with what the user does about it.
      const signIn =
        end.type === 'turn.failed' && end.reason === 'auth' && account.kind === 'login'
          ? this.#adapters[account.family].notSignedInHere?.(account)
          : null
      if (signIn) return { type: 'turn.failed', reason: 'auth', message: signIn }

      // A CLI cannot save a renewed login in the data guard, which keeps the keychain closed. Asking the CLI about the
      // account outside of it renews the login, once per account and turn.
      if (end.type === 'turn.failed' && end.reason === 'auth' && account.kind === 'login' && !renewed.has(account.id)) {
        renewed.add(account.id)
        const checked = await this.check(account.id).catch(() => null)
        if (running.stoppedBy) return running.stoppedBy
        if (checked?.info?.signedIn) {
          this.#notice(
            turn,
            `The sign-in of ${account.label} could not be renewed in the data guard, which keeps the keychain closed, so Vecdo renewed it outside. The agent goes on.`,
          )
          again('the sign-in had to be renewed', { account: checked })
          continue
        }
      }

      // What a CLI calls a short limit of requests, or says in words that nobody knows, is the usage limit of the plan
      // when the login has nothing left: then it goes the way of limits, which waits for the reset or goes on with
      // another account, and is not tried again. The words of a CLI change with an update of it, what is left does not.
      const isUnclear = end.type === 'turn.failed' && (end.reason === 'rate' || end.reason === 'other')
      if (end.type === 'turn.failed' && isUnclear && !attempt.final && (await this.#usedUp(input))) {
        end = { ...end, reason: 'limit' }
      }
      if (running.stoppedBy) return running.stoppedBy

      // A computer without a data guard gets none by trying again, nor does Windows let a CLI start that it blocks: only
      // by what the user does about it.
      if (attempt.final) return end

      // It did nothing: it is asked again, as seldom as after an error that nobody knows the kind of.
      if (isSilent && end.type === 'turn.failed') {
        const go = await this.#tryAgain(turn, running, account, end, 'silent')
        if (go !== true) return typeof go === 'string' ? go : { ...end, message: staysSilent(running.tries.silent > 0) }
        input = this.#afterSilence(turn, plain, worked)
        continue
      }

      // An error that passes, and a little of one that nobody knows the kind of.
      if (end.type === 'turn.failed' && retriesOf(end.reason) > 0) {
        const go = await this.#tryAgain(turn, running, account, end, end.reason === 'other' ? 'unknown' : 'row')
        if (go === true) {
          again(cutOffBy(end.reason), {}, true)
          continue
        }
        // A login that is refused through all of the tries is at a limit, whatever its CLI calls it: another one goes on,
        // or the task waits and goes on much later. With a key, which costs money, it stays the user's.
        const isLimit = typeof go === 'object' && go.type === 'turn.failed' && go.reason === 'rate'
        if (!isLimit || account.kind !== 'login') return go
        end = { ...go, reason: 'limit' }
      }

      const unusable = end.type === 'turn.failed' && UNUSABLE.has(end.reason)
      if (end.type === 'turn.failed' && end.reason === 'limit') limit ??= end
      const next = limit && unusable ? await this.#nextAccount(turn.chatId, input, tried) : null
      if (running.stoppedBy) return running.stoppedBy
      // What it was told first, but with the reset of the login that was tried last: that one is waited for. A key resets
      // nothing, so what ended with one says why.
      if (!next) {
        if (over || !unusable || !limit) return end
        return { ...limit, resetsAt: end.type === 'turn.failed' ? end.resetsAt : undefined }
      }
      if (over) this.#notice(turn, `${over.why}.`)
      this.#store.append(turn, { type: 'account.switched', from: account.id, to: next.id })
      running.tries.row = 0 // the errors of another login are its own
      again('the usage limit of the account was reached, and now continue with another account', { account: next })
    }
  }

  /**
   * Why the agent of a turn does not begin on its login that waited for room, maybe long after that login was chosen: in a
   * chat of Vecdo Bot it has less by now than the user keeps for themselves. `null`: it may, as its CLI says now.
   */
  async #keptNow({ chatId }: Turn, { account, model }: TurnInput): Promise<string | null> {
    if (account.kind !== 'login' || !ofBot(this.#store, chatId)) return null
    const checked = await this.check(account.id).catch(() => this.#store.getAccount(account.id))
    return keptFrom(this.#store, chatId, checked, model)
  }

  /** Whether the login of a turn has nothing left of its plan for the model, as its CLI says now. Never a key. */
  async #usedUp({ account, model }: TurnInput): Promise<boolean> {
    if (account.kind !== 'login') return false
    const checked = await this.check(account.id).catch(() => null)
    if (!checked) return false
    const { left, sure } = leftNow(checked, model)
    return sure && left !== null && left < 1
  }

  /**
   * Before a turn is tried again after `failure`: says in the chat which try of `of` it is and why, and waits, longer
   * each time. `true` when it is time to try. Else how the turn ends: stopped, since a stop or a pause ends the waiting
   * at once, or failed, when all tries are used. While the internet is not there, it waits for the network instead, as
   * long as that takes, and that uses none of the tries: a computer that is offline or asleep cannot make an agent work.
   */
  #tryAgain(turn: Turn, running: Running, ...why: [Account, Failure, TryKind]): Promise<true | End> {
    return this.asleep(turn, () => this.#untilNextTry(turn, running, ...why))
  }

  async #untilNextTry(
    turn: Turn,
    running: Running,
    account: Account,
    failure: Failure,
    kind: TryKind,
  ): Promise<true | End> {
    const host = this.#adapters[account.family].reaches ?? null
    const { reason, message } = failure
    const { tries } = running
    // Each kind has its own count: tries after lost connections take none of the two after an error nobody knows.
    const of = kind === 'row' ? RETRIES : RETRIES_UNKNOWN
    let offline = !(await this.#online(host).catch(() => true))
    if (running.stoppedBy) return running.stoppedBy
    if (!offline) {
      if (tries[kind] >= of) return { type: 'turn.failed', reason, message: gaveUp(tries[kind], message) }
      if (tries.all >= RETRIES_TURN) return { type: 'turn.failed', reason, message: gaveUpInAll(tries.all, message) }
      tries[kind]++
      tries.all++
      const ms = this.#retryWait(tries[kind])
      const tried = { attempt: tries[kind], of, reason, message, total: tries.all }
      this.#store.append(turn, { type: 'retry', ...tried, at: Date.now() + ms })
      await this.#sleep(running, ms)
      if (running.stoppedBy) return running.stoppedBy
      // Who the user chose meanwhile goes on, without more waiting.
      if (running.next) return true
      offline = !(await this.#online(host).catch(() => true))
    }
    if (offline) {
      this.#store.append(turn, { type: 'retry', attempt: tries[kind], of, reason, message, total: tries.all, at: null })
      while (offline) {
        await this.#sleep(running, this.#networkPollMs)
        if (running.stoppedBy) return running.stoppedBy
        if (running.next) return true
        offline = !(await this.#online(host).catch(() => true))
      }
      if (running.stoppedBy) return running.stoppedBy
      this.#notice(turn, 'The network is back, so the agent goes on.')
    }
    return true
  }

  /** Waits, until a stop, a pause or a switch of the user ends the waiting. */
  #sleep(running: Running, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer)
        if (running.wake === done) running.wake = null
        resolve()
      }
      const timer = setTimeout(done, ms)
      running.wake = done
    })
  }

  /**
   * Why a switch that waited for the end of a step is not done any more, like when the user paused that account since.
   * What they chose in the task themselves counts, also a paused one, but not one that they removed.
   */
  #closedSince({ chatId }: Turn, now: string, { account: { id }, model, by }: NonNullable<Running['next']>) {
    const account = this.#store.getAccount(id)
    if (by === 'user') return account.removedAt === null ? null : 'was removed'
    // With the same login only the model or the effort changes.
    if (id === now) return null
    return closedFor(account, model, chosenBy(this.#store, chatId, account, this.#store.ledByBot(chatId)))
  }

  /**
   * The turn for who the user chose to go on with it. The same kind of agent has the conversation and goes on where it was.
   * Another kind gets what was asked, said and done in this turn, and the notes of the task for what was before.
   */
  #handOver(
    turn: Turn,
    running: Running,
    input: TurnInput,
    next: NonNullable<Running['next']>,
    worked: boolean,
  ): TurnInput {
    const { account, model, effort, by } = next
    const events = this.#store.readTurn(turn.id)
    this.#store.append(turn, {
      ...{ type: 'account.switched', from: input.account.id, to: account.id, by },
      ...{ model, effort },
    })
    const chosen = { ...input, account, model, effort }
    if (account.family === input.account.family)
      return this.#again(turn, chosen, worked, 'the user chose another account or model for you, which you use now')
    const session = this.#sessionOf(turn, account.family)
    const begun = events.some(({ type }) => type === 'text.delta' || type === 'tool.started' || type === 'skill.used')
    const { before, words, attachments, messages } = running
    // What it missed since it was last here, unless that was earlier in this turn, when it was told already.
    const missed = session?.turnId === turn.id ? '' : before(session)
    if (!begun) return { ...chosen, session, attachments, text: missed + words }
    // As the agent before it got them, with the files and folders. What that one has not taken in comes by itself.
    const asked = [words, ...messages.filter(({ read }) => read).map(({ text }) => text)]
    const text = missed + takenOver(asked.join('\n\nThen the user wrote:\n'), withoutSecrets(soFar(events)), events)
    // What it was about to be told, like the checks that fail.
    return { ...chosen, session, attachments, text: worked ? text : `${text}\n\n${input.text}` }
  }

  /**
   * The same turn once more. When the agent has worked, it goes on, and is told what had started and may or may not have
   * finished, like a push or a migration, so that it looks before it runs that again. When nothing was done yet, it gets
   * the message once more: it may not even have kept it. But a CLI that had taken the conversation up (`began`) may have
   * it already, so the agent is told that it is the same message, and does not take it for a second one.
   */
  #again(turn: Turn, input: TurnInput, worked: boolean, why: string, began = false): TurnInput {
    const session = this.#sessionOf(turn, input.account.family)
    // The conversation has the files already, when the agent has worked.
    if (worked) return { ...input, session, text: goOn(why, this.#store.readTurn(turn.id)), attachments: [] }
    return began && session ? { ...input, session, text: sameAgain(why) + input.text } : { ...input, session }
  }

  /** The same turn once more for an agent that ended it without a word and without a step, which it is told. */
  #afterSilence(turn: Turn, input: TurnInput, worked: boolean): TurnInput {
    const session = this.#sessionOf(turn, input.account.family)
    if (worked) return { ...input, session, text: goOnAfterSilence(this.#store.readTurn(turn.id)), attachments: [] }
    return { ...input, session, text: session ? SILENT_AGAIN + input.text : input.text }
  }

  /**
   * Whether the agent of a turn may end it without a word: only Vecdo Bot when Vecdo woke it, which is told to end its turn
   * when there is nothing to do, and only where the user waits for no answer.
   */
  #mayBeSilent({ id, chatId }: Turn): boolean {
    return this.#isBot(chatId) && !this.#isAwaited(id, 'message.read')
  }

  /**
   * Whether the user waits for an answer of Vecdo Bot in a turn: they began it, wrote in it (`wrote`) or pressed Resume on
   * the bot, or it goes on with such a turn that was cut off, like by a limit or a restart. There what they wrote counts
   * also when the bot had not read it, because it is told of it now.
   */
  #isAwaited(turnId: string, wrote: 'message.read' | 'message.added'): boolean {
    const isTheirs = (event: TurnEvent) => event.type === wrote || (event.type === 'turn.started' && !event.byVecdo)
    if (this.#store.readTurn(turnId).some(isTheirs)) return true
    return this.#store
      .listWakes({ turnId })
      .some(({ kind, about }) =>
        kind === 'bot.cut' ? this.#isAwaited(about.turnId, 'message.added') : kind === 'bot.resumed',
      )
  }

  /**
   * Keeps a password or a key that the agent wrote as a secret of the task, and says so in the chat, before the words
   * are stored with its name in its place. `null` when it could not be kept: then it is only hidden, like in the chat of
   * Vecdo Bot, which has no secrets. `added`: it is a new one.
   */
  #keepSecret(turn: Turn, value: string, name: string, note: string): { name: string; added: boolean } | null {
    if (this.#isBot(turn.chatId)) return null
    try {
      const kept = this.#taskSecrets.keep(turn.chatId, { name, value, note, by: 'agent' })
      if (kept.added) this.#store.append(turn, { type: 'secret.saved', name: kept.name, note: kept.note, by: 'agent' })
      return kept
    } catch (error) {
      // Never the value, only why.
      console.error('A secret of the chat could not be kept:', error instanceof Error ? error.message : String(error))
      return null
    }
  }

  /**
   * What an agent asks with, like a command, as it may be stored: a password or a key in it is kept as a secret of the
   * task and hidden, as in what the agent writes. A question may come before the chat has the command, or without it,
   * like for what runs outside the data guard.
   */
  hidden(turn: Turn, text: string, place: WordsPlace): string {
    let tried = 0
    const keep: Keep = (value, name, note) =>
      tried++ < MOST_KEPT_AT_ONCE
        ? (this.#keepSecret(turn, value, name, note)?.name ?? null)
        : this.#taskSecrets.nameOf(turn.chatId, value)
    return hideInChat(text, place, keep, 0, this.#taskSecrets.known(turn.chatId))
  }

  /**
   * One account works on the turn until it ends in one way or another. `takesMessages`: whether what the user writes
   * meanwhile goes to it.
   */
  async #attempt(turn: Turn, running: Running, input: TurnInput, takesMessages = true) {
    let end: TurnEvent = { type: 'turn.failed', reason: 'crashed', message: 'The agent ended without a result' }
    let worked = false
    let hung = false
    let final = false
    /** The CLI has taken the conversation up, so it may have kept the message. */
    let began = false
    /** A step has worked: the agent got somewhere. One that failed may have failed for the same reason as the turn. */
    let progressed = false
    // Nothing waits between here and the start of the agent, so that an update never begins beside one.
    await this.#cliReady(turn, running, input.account.family)
    if (running.stoppedBy) return { end, worked, hung, began, progressed, over: null, goesOn: false }
    const { id } = input.account
    /** How many events of the turn the answers before this one account for: each answer hands over its own. */
    let handedUntil = this.#store.readTurn(turn.id).length
    // A key keeps its budget on every try, together with all others that work with it.
    const spender = this.#spends(turn, running, input)
    if (spender && 'is' in spender)
      return { end: noBudget(spender.why), worked, hung, began, progressed, over: spender, goesOn: false }
    const busy = new Set<string>()
    const timer = setTimeout(() => {
      if (busy.size > 0) return void timer.refresh()
      hung = true
      running.run?.stop()
    }, this.#silenceMs)
    // What the agent writes, with its passwords and keys kept and hidden before they are stored (see the loop below).
    // Only so many new ones in one go: an answer with hundreds of tokens, like a log or fixtures, would fill the task
    // with secrets that nobody asked for. The rest is hidden and not kept, and the chat says so once.
    let keptNow = 0
    let toldMany = false
    const keep: Keep = (value, name, note) => {
      if (keptNow >= MOST_KEPT_AT_ONCE) {
        const has = this.#taskSecrets.nameOf(turn.chatId, value)
        if (has === null && !toldMany) this.#notice(turn, manySecrets(MOST_KEPT_AT_ONCE))
        toldMany ||= has === null
        return has
      }
      const kept = this.#keepSecret(turn, value, name, note)
      if (kept?.added) keptNow++
      return kept?.name ?? null
    }
    // And the values that the task has as secrets already, wherever the agent writes one again, as they are now.
    const known = () => this.#taskSecrets.known(turn.chatId)
    const masker = new ChatMasker(keep, known)
    // Vecdo Bot says itself which of several messages it answers now, in a line that is no word of its answer.
    const apart = this.#isBot(turn.chatId) ? new AnswersApart() : null
    const writes = (text: string) => {
      for (const said of apart?.push(text) ?? [text]) {
        const event = typeof said === 'string' ? said && { type: 'text.delta' as const, text: said } : said
        const stored = event && ('numbers' in event ? answerBegins(this.#store, turn, event) : event)
        if (stored) this.#store.append(turn, stored)
      }
    }
    const shownAll = () => {
      writes(masker.flush())
      const rest = apart?.flush()
      if (rest) this.#store.append(turn, { type: 'text.delta', text: rest })
    }
    // What the chat says once a command has run well, like data of a database here that it deletes without a question:
    // never before, as the review of #167 asked, so that a command that fails, or that the guard blocks, claims nothing.
    const told = new Told((text) => this.#store.append(turn, { type: 'notice', text }))
    /** The steps that run now, of every kind, which a switch of the user lets end. */
    const steps = new Map<string, ToolKind>()
    /** The steps that wait for a permission of the user, so they have not run, and those whose step is not known. */
    const asking = new Set<string>()
    let askingUnnamed = 0
    /** Those that ended before they had it, like of an agent that the CLI had started itself and that was stopped. */
    const takenBack = new Set<string>()
    /** The commands that were let run, by their step, until they end. */
    const letRun = new Map<string, { command: string; folder: string | null; used: string[] }>()
    /** Whether a question or a permission of it waits for an answer. */
    const isAsked = () =>
      this.#store.listDecisions({ status: 'waiting', chatId: turn.chatId }).some(({ turnId }) => turnId === turn.id)
    running.makeWay = () => {
      if (!running.next || !takesMessages) return
      if (busy.size === 0 && steps.size === 0) return void running.run?.stop()
      // What only waits for a place or for its turn has not begun, and may wait for long. Not while another command of it
      // is judged, which may merge something or keep something first.
      const commands = places.coming + (running.commandsWait ?? 0)
      const isHeld = commands + (running.toolsWait ?? 0) > 0 && asking.size + askingUnnamed <= commands
      if (!isHeld || isAsked() || !running.safe?.()) return
      running.run?.stop()
      places.stops()
    }
    if (takesMessages) {
      // Where a pause may stop the agent, so that no lock and no half-written file is left: no command runs and no file
      // is written. A step that only reads leaves nothing half done. A turn that waits for the user does nothing: the
      // step that asks, like a tool that shows a question, or a command that waits for its permission, has not run.
      running.safe = () => {
        if (running.outside) return false
        let commands = 0
        let others = 0
        for (const [step, kind] of steps) {
          if (asking.has(step)) continue
          if (kind === 'edit') return false
          if (kind === 'command') commands++
          if (kind === 'other') others++
        }
        return commands <= askingUnnamed && (others <= (running.toolsWait ?? 0) || isAsked())
      }
    }
    /** After each thing the agent says: a pause that waits for its step to end stops it now. */
    const settled = () => {
      if (running.pausing && !running.stoppedBy && running.safe?.()) this.#pauseNow(turn.id, running, false)
    }
    /** What its steps cost comes although none has ended: something of it spends meanwhile, like agents of its own. */
    let spendsMeanwhile = false
    let stepEnded = false
    /**
     * Its key has no room for one more step: it ends once no step of it runs, so that no command and no file is left half
     * done. Its model goes on only after all of them, so that costs nothing, but where something spends meanwhile.
     */
    const endsForBudget = () => {
      if (spender?.over && !running.stoppedBy && (steps.size === 0 || spendsMeanwhile)) running.run?.stop()
    }
    if (takesMessages) running.settle = settled
    const thoughts = new Thoughts(
      (text) => this.#store.append(turn, { type: 'thinking', text }),
      (text) => known().hide(text),
    )
    /** The commands that nobody was asked about and that did not run, by the id of their step. */
    const notRun = new Map<string, 'aside' | 'left' | 'way'>()
    /** Commands take as long as they take, and so do answers of the user. */
    const wait = async <T>(work: Promise<T>): Promise<T> => {
      const id = randomUUID()
      busy.add(id)
      return work.finally(() => {
        busy.delete(id)
        timer.refresh()
      })
    }
    // What its agent runs that uses much of the computer waits for its turn with the checks. Who only looks has a time in
    // which it has to end, like a reviewer, and mostly reads.
    const places = new CommandPlaces({
      ...{ queue: this.#checkQueue, chatId: turn.chatId },
      told: (held) => {
        this.#store.setHeld(turn.chatId, held)
        if (held) running.makeWay?.()
      },
      changed: () => this.#looksIdle(turn),
    })
    running.places = input.readOnly ? null : places
    /** What goes on in the background, as its CLI said it last. */
    let jobs: Job[] = []
    running.waits = (asked) => {
      // Also while one of its own agents waits for the user: no CLI says which of them asks.
      if (places.isBusy || jobs.some(({ works }) => works)) return false
      // Not every CLI says that a step began before it asks for it, and some never say which step that is.
      const unsaid = [...asking].filter((step) => !steps.has(step)).length
      const asleep = running.asleep ?? 0
      // Beside a question it may go on, like Codex, so that one is no step that waits for the user.
      const held = asked.filter((id) => !running.questions?.has(id)).length + asleep
      return running.resting || (asked.length + asleep > 0 && Math.max(steps.size + unsaid, askingUnnamed) <= held)
    }
    this.#looksIdle(turn)
    try {
      if (spender) this.#logSpending(turn, input.account)
      this.#lines?.starts(turn.id, id)
      running.run = this.#adapters[input.account.family].run({
        ...input,
        key: spender && { command: this.#secrets.command(id), left: spender.left },
        log: (line) => {
          timer.refresh()
          input.log(line)
        },
        ended: (tool, ok, printed) => {
          if (asking.has(tool)) takenBack.add(tool)
          places.ended(tool)
          this.#looksIdle(turn)
          // Shown to the user when they are asked, so without what is secret in it, of which nothing is kept here.
          const hide = (line: string) => hideInChat(line, { fence: null }, () => null, 0, known())
          const state = this.#tried.ended(turn.chatId, tool, ok, printed, hide)
          this.#lines?.ended(turn.id, tool, ok, printed)
          const step = letRun.get(tool)
          letRun.delete(tool)
          if (step) this.#store.endAside(step.used, endOf(step.command, ok, state === 'blocked'))
          if (step && ok && state !== 'blocked')
            settleRan(this.#store, turn.chatId, step.command, step.folder, this.isUnguarded(turn.id))
        },
        goesOn: (tool, job) => places.goesOn(tool, job),
        // What the agent wants here is work, and not every CLI says that it began a step for it, like Claude with its own
        // tool for questions. Taken for an agent that did nothing, it would do the same once more.
        useTool: (server, tool, args) => {
          worked = true
          return input.useTool(server, tool, args)
        },
        ask: (question, inWords) => {
          worked = true
          const asked = wait(input.ask(question, inWords))
          // The user is asked: a pause need not wait any longer.
          settled()
          return asked
        },
        permit: async (command, folder, about, shell, tool) => {
          worked = true
          if (tool) asking.add(tool)
          else askingUnnamed++
          // An agent that only waited works again, before it has to have a place for this.
          this.#looksIdle(turn)
          let permission: Permission
          try {
            const asked = wait<Permission>(input.permit(command, folder, about, shell, tool))
            // A pause need not wait for this command: it has not run, and does not before this answers.
            settled()
            permission = await asked
          } catch (error) {
            if (tool) places.ended(tool)
            throw error
          } finally {
            if (tool) asking.delete(tool)
            else askingUnnamed--
          }
          // An agent that ends what it fixes, as the user ended the work, still needs its commands for that.
          const isStopped = running.stoppedBy !== null && running.stoppedBy !== 'enough'
          const refused = !permission.allowed || isStopped
          if (tool && (takenBack.delete(tool) || refused)) places.ended(tool)
          else if (tool) places.begins(tool)
          this.#looksIdle(turn)
          const at = folder === null ? null : resolve(input.cwd, folder ?? '')
          if (tool && !input.readOnly && !this.isUnguarded(turn.id))
            this.#tried.begins(turn.chatId, tool, command, at, shell, refused)
          const used = permission.allowed ? (permission.used ?? []) : []
          if (tool && !input.readOnly && !refused) {
            letRun.set(tool, { command, folder: at, used })
            this.#lines?.begins(turn.id, tool, { line: withoutShell(command), folder: at })
          }
          // Stopped or paused while it was asked: it must not start now, also when nothing had to be asked.
          if (isStopped) return { allowed: false, message: 'The turn was stopped, so this did not run.' }
          if (!permission.allowed && permission.instead && tool) notRun.set(tool, permission.instead)
          if (!permission.allowed || !permission.told) return permission
          told.after(command, permission.told, tool)
          return { allowed: true }
        },
      })
      if (takesMessages) running.worker = running.run
      for await (const event of running.run.events) {
        // Nobody waits for it any more, and it writes nothing.
        if (running.left) break
        timer.refresh()
        if (event.type === 'turn.finished' || isTakenUp([event])) this.#takenUp(turn, running)
        // Beside a question that it asked it may go on, which nothing but its words shows.
        if (event.type === 'text.delta' || event.type === 'thinking') this.botPlaces.says(turn.id)
        if (event.type === 'thinking') {
          // What it said before goes before it, also what still waited for the end of its line.
          shownAll()
          thoughts.add(event.text)
          continue
        }
        thoughts.end()
        // A CLI that has only just started can take messages now.
        this.#give(running)
        if (event.type === 'turn.finished' || event.type === 'turn.failed') {
          shownAll()
          end = event
          break
        }
        if (event.type === 'message.read') {
          const message = running.messages.find(({ id }) => id === event.id)
          if (!message || message.read) continue // the CLI says it more than once, or it is not one of ours
          message.read = true
        }
        if (event.type === 'usage') {
          // Kept for the usage, not part of the chat.
          this.#store.recordUsage({ turnId: turn.id, accountId: id, model: input.model, kind: 'turn', ...event })
          continue
        }
        if (event.type === 'session.started') began = true
        if (event.type === 'tool.started' && (event.kind === 'command' || event.kind === 'other')) busy.add(event.id)
        if (event.type === 'tool.finished') busy.delete(event.id)
        if (event.type === 'tool.started') steps.set(event.id, event.kind)
        if (event.type === 'tool.finished') steps.delete(event.id)
        if (event.type === 'tool.finished' && event.ok) progressed = true
        if (event.type === 'tool.started' && event.kind === 'command') told.started(event.id, event.title)
        // An agent that waits for its jobs in the background is quiet until one ends, which may take hours.
        if (event.type === 'jobs') {
          jobs = event.jobs
          places.jobs(jobs.map(({ id }) => id))
          running.resting = event.waiting && jobs.length > 0
          if (running.resting) busy.add(JOBS)
          else busy.delete(JOBS)
        }
        if (['tool.started', 'tool.finished', 'jobs'].includes(event.type)) this.#looksIdle(turn)
        worked ||= isWork(event)
        // A password or a key in what the agent writes is kept and hidden before it is stored, as the owner decided
        // on 2026-12-10 (5a). Words that wait for the end of their line go before anything else, so the order holds.
        if (event.type === 'text.delta') {
          writes(masker.push(event.text))
          continue
        }
        shownAll()
        const instead = event.type === 'tool.finished' && !event.ok ? notRun.get(event.id) : undefined
        this.#store.append(
          turn,
          event.type === 'tool.started'
            ? { ...event, title: hideInChat(event.title, IN_SHELL, keep, 0, known()) }
            : event.type === 'tool.finished' && instead
              ? { ...event, instead }
              : event,
        )
        if (event.type === 'tool.finished') {
          told.finished(event.id, event.ok)
          this.#lookAfter(turn.chatId, steps.size === 0 ? 'still' : 'working')
        }
        running.makeWay()
        settled()
        if (event.type === 'tool.finished') stepEnded = true
        if (event.type === 'cost') {
          spendsMeanwhile = steps.size > 0 && !stepEnded
          stepEnded = false
          spender?.spent(event.usd)
          this.#tellBudget(turn, id, spender?.over?.is === 'used')
        }
        endsForBudget()
        // An answer that ended while its jobs still run hands over now, not when they end, which may be hours later. Also
        // one after which the agent goes on because they have just ended: its next answer has only its own list.
        if (event.type === 'jobs' && event.waiting) handedUntil = await this.#delivery.note(turn, handedUntil)
        // It has answered that the user stopped the work, and what it waits for is not wanted either, or not now.
        if (running.resting && !running.stoppedBy && this.#store.isStopped(turn.chatId)) this.#cut(turn.id, running)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // A program that is not there or may not run does not come back by trying again often, nor does a guard in which
      // Windows starts nothing: its kind is not known.
      const missing =
        ['ENOENT', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException)?.code ?? '') || isGuardFailure(message)
      const retry = error instanceof NotStarted ? error.retry : missing ? 'little' : 'often'
      final = error instanceof NoGuard || retry === 'never'
      const passes = !final && retry === 'often' && !(error instanceof RequestError)
      end = { type: 'turn.failed', reason: passes ? 'crashed' : 'other', message }
    }
    // First of all, so that nothing that fails here holds what is left of the budget of its key, or a place of others.
    spender?.end()
    places.close()
    running.places = null
    running.waits = null
    clearTimeout(timer)
    shownAll()
    thoughts.end()
    // What the CLI never said the end of may have run: told rather than kept from the user.
    told.rest()
    this.#lookAfter(turn.chatId, 'over')
    running.run = null
    running.worker = null
    running.makeWay = null
    running.safe = null
    running.settle = null
    // One that ended well has read each answer that it waited for.
    if (end.type !== 'turn.finished') {
      this.#decisions.runEnded(turn.id)
      this.#tried.runEnded(turn.id)
    }
    running.resting = false
    this.#looksIdle(turn)
    // The next run gets what this one did not take in.
    for (const message of running.messages) message.given &&= message.read
    // What the answer hands over shows with it, before the checks and the review, which may take long.
    if (end.type === 'turn.finished' && !running.stoppedBy) await this.#delivery.note(turn, handedUntil)
    // Only what Vecdo counts itself says that a budget ended it. A CLI also reports a rate limit or a billing error as a
    // limit: that goes the way of limits. And where its CLI has spent all that it was given and there is more by now, like
    // in a new month, it goes on.
    const over = end.type === 'turn.finished' ? null : (spender?.over ?? null)
    if (over) end = noBudget(over.why)
    const goesOn = !over && end.type === 'turn.failed' && end.reason === 'limit' && spender?.usedAll === true
    return { end, worked, hung, final, began, progressed, over, goesOn }
  }

  /**
   * As whom an agent spends with the key that it works with, or why it may not begin (key-budget.ts). `null`: a login.
   * Whatever starts a turn or goes on with one comes through here, so nothing works by itself with a key that the user did
   * not tick, where it has to be ticked: also when they unticked it while the task waited, or since it was chosen. Nor
   * with one that Vecdo took by itself, once they turned that off.
   */
  #spends(turn: Turn, { chosen }: Running, input: TurnInput): Spender | Over | null {
    const { account } = input
    if (account.kind !== 'key') return null
    const unticked = chosen === account.id ? null : untickedKey(this.#store, turn.chatId, account)
    return unticked ? { is: 'unticked', why: unticked.why } : this.#budget.begin(this.#wantsOf(turn, input))
  }

  /** For whom it spends, with how long the conversation is that its agent takes along, which the first step may pay anew. */
  #wantsOf({ chatId }: Turn, { account, model, session }: TurnInput): Wants {
    const tokens = session ? this.#store.sessionTokens(chatId, session.id) : 0
    return { chatId, accountId: account.id, model, tokens }
  }

  /** Nobody is asked while the budget of a key has room, so the log says once in a month that a task spends with it. */
  #logSpending(turn: Turn, { id }: Account): void {
    const account = this.#store.getAccount(id)
    const { kind, label, budget } = account
    if (kind !== 'key' || budget === null || this.#store.saysSpending(turn.chatId, id)) return
    const detail = `${leftOfBudget(account)} is left for this month, and the agents that work with it end before they pass that.`
    this.#store.pass(
      turn,
      { category: 'spend', title: `Work with the API key "${label}"?`, detail, by: 'budget' },
      'passed',
    )
  }

  /**
   * Says once in a month that 80% of the budget of a key is spent, in the chat of who spent it, and keeps when it is used
   * up (`isUsed`), which the end of the turn says, or its going on with a login. The apps tell both once, by the account.
   */
  #tellBudget(turn: Turn, accountId: string, isUsed = false): void {
    if (this.#store.tellBudget(accountId, isUsed)?.part !== 80) return
    const { label, budget, spent } = this.#store.getAccount(accountId)
    this.#notice(
      turn,
      `80% of the budget of "${label}" for this month is spent: ${dollars(spent)} of ${dollars(budget ?? 0)}.`,
    )
  }

  /**
   * Waits for the others that work with the same key, which hold what is left of its budget (key-budget.ts), and says so.
   * A stop and a pause end that at once, and where the user may switch the agent that waits (`switches`), that too.
   */
  async #untilFree(turn: Turn, running: Running, input: TurnInput, why: string, switches = false): Promise<void> {
    const wants = this.#wantsOf(turn, input)
    const waits = () => !running.stoppedBy && !(switches && running.next) && this.#budget.waits(wants)
    if (waits()) this.#notice(turn, `${why}. The task waits, and goes on by itself as soon as there is room.`)
    const enough = this.#budget.whenFree(wants.accountId, () => running.wake?.())
    await this.asleep(turn, async () => {
      // The month ends and a budget is changed without a word of the others.
      while (waits()) await this.#sleep(running, KEY_LOOK_MS)
    })
    enough()
  }

  /** Asks how much more the task may spend with a key that has no budget, and keeps the answer. `false`: nothing more. */
  async #allowSpending(turn: Turn, accountId: string): Promise<boolean> {
    const { label } = this.#store.getAccount(accountId)
    const { allowed } = this.#store.taskSpending(turn.chatId, accountId)
    const id = randomUUID()
    const asked = { id, label, offer: TASK_CAP_USD, allowed }
    // Asked again when the task goes on after a pause and still has nothing left, so a pause does not keep it.
    const running = this.#running.get(turn.id)
    running?.own.add(id)
    // A stop of the turn ends the waiting.
    const usd = await this.#decisions
      .spend(turn, asked)
      .catch((error) => (error instanceof JudgedAgain ? ('again' as const) : null))
    running?.own.delete(id)
    if (usd === 'again') return this.#allowSpending(turn, accountId)
    // Set aside for the user, who is not asked now, or left out: nothing of this task can go on without it, so the task
    // waits for them, and only it. They did not say that it may not spend more.
    if (usd === null && (this.#store.isOnList(id) || this.#store.isLeftOut(id)))
      void this.pause(turn.id, 'user', spendAside(label, this.#store.isOnList(id)))
    if (usd === null) return false
    this.#store.allowSpending({ id, chatId: turn.chatId, accountId, usd })
    return true
  }

  /** Who reviews, as the user chose it. `null`: the agent that did the work, also while the chosen account is paused. */
  #reviewer() {
    const { reviewer } = this.#store.getSettings()
    return reviewer && !isPaused(this.#store.getAccount(reviewer.accountId)) ? reviewer : null
  }

  /**
   * The account that goes on at a limit, by the one rule of `nextAccounts`, with what is left now. In the tasks of
   * Vecdo Bot only one that the user ticked for it.
   */
  async #nextAccount(chatId: string, { account, model }: TurnInput, tried: Set<string>): Promise<Account | null> {
    if (!maySwitch(this.#store, chatId)) return null
    await this.checkOthers(account, tried)
    const from = this.#store.getAccount(account.id)
    const own = from.info ? from : ((await this.#join(account.id).catch(() => null)) ?? from)
    return goesOnWith(this.#store, chatId, own, model, tried)[0] ?? null
  }

  /** Asks the other logins of a family what they have left now, before one of them takes work over. */
  async checkOthers({ id, family }: Pick<Account, 'id' | 'family'>, tried = new Set([id])): Promise<void> {
    const others = this.#store.listAccounts().filter((a) => a.kind === 'login' && a.family === family)
    await Promise.all(others.filter((a) => !tried.has(a.id)).map((a) => this.#join(a.id).catch(() => null)))
  }
}

/**
 * The notices of commands that go without a question, like deleting data of a database on this computer, said once the
 * command has run well. A command is found by its words among those that have started, else it is the next to start.
 */
export class Told {
  readonly #say: (text: string) => void
  readonly #open: { id: string; title: string }[] = []
  readonly #waiting: {
    command: string
    tool: string | null
    started: boolean
    texts: string[]
    /** Without an id and a title of its words: the tools that may be its command, and whether one of them ran well. */
    maybe: Set<string>
    ran: boolean
  }[] = []

  constructor(say: (text: string) => void) {
    this.#say = say
  }

  /**
   * What to say once `command` has run well, as the re-reviews of the freedom fixes asked: with the tool of `tool`, the
   * id that the CLI gave with its request, or else with the tool whose title is the command; never with another one.
   */
  after(command: string, texts: string[], tool?: string): void {
    if (tool !== undefined) {
      const started = this.#open.some(({ id }) => id === tool)
      this.#waiting.push({ command, tool, started, texts, maybe: new Set(), ran: false })
      return
    }
    const taken = new Set(this.#waiting.map(({ tool }) => tool))
    const open = this.#open.find(({ id, title }) => !taken.has(id) && sameCommand(title, command))
    // Tools that are open and of no other notice may be its command, with a title that says what it does.
    const maybe = new Set(this.#open.filter(({ id }) => !taken.has(id) && id !== open?.id).map(({ id }) => id))
    this.#waiting.push({ command, tool: open?.id ?? null, started: open !== undefined, texts, maybe, ran: false })
  }

  started(id: string, title: string): void {
    this.#open.push({ id, title })
    // Allowed before the CLI said that it starts it: by its id, or else the notice of the same words.
    const waiting =
      this.#waiting.find(({ tool }) => tool === id) ??
      this.#waiting.find(({ tool, command }) => tool === null && sameCommand(title, command))
    if (waiting) {
      waiting.tool = id
      waiting.started = true
      return
    }
    for (const unpaired of this.#waiting) if (unpaired.tool === null) unpaired.maybe.add(id)
  }

  finished(id: string, ok: boolean): void {
    const at = this.#open.findIndex((tool) => tool.id === id)
    if (at >= 0) this.#open.splice(at, 1)
    for (const waiting of this.#waiting.filter(({ tool, started }) => tool === id && started)) {
      this.#waiting.splice(this.#waiting.indexOf(waiting), 1)
      if (ok) for (const text of waiting.texts) this.#say(text)
    }
    if (ok)
      for (const unpaired of this.#waiting) if (unpaired.tool === null && unpaired.maybe.has(id)) unpaired.ran = true
  }

  /**
   * At the end of a run: what started and never said its end may have run, so it is told. A notice that Vecdo could not
   * pair with a tool is told when a tool that may be its command ran well, like one whose title says what it does, so
   * that none is lost, as the re-review of cc88d93 asked; never when nothing ran, like after a Stop, as the re-review of
   * bdd047f asked.
   */
  rest(): void {
    for (const { texts, tool, started, ran } of this.#waiting.splice(0)) {
      if (started || (tool === null && ran)) for (const text of texts) this.#say(text)
    }
  }
}

/**
 * Whether the title of a tool that a CLI shows is the command that was allowed, also shortened or without its shell,
 * like Codex shows `psql -c "…'u1'…"` for the `/bin/zsh -lc '…'"'"'u1'"'"'…'` that it asks about.
 */
function sameCommand(title: string, command: string): boolean {
  const a = withoutShell(title).trim()
  const b = withoutShell(command).trim()
  return a !== '' && b !== '' && (a === b || (a.length >= 3 && b.includes(a)) || (b.length >= 3 && a.includes(b)))
}
