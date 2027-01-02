import { randomUUID } from 'node:crypto'
import { accessSync, constants } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import {
  type About,
  type Account,
  type AccountInfo,
  type Allowed,
  type Aside,
  type Ask,
  type Attachment,
  type Automation,
  type AutomationRun,
  accessSubject,
  allowedSubject,
  answeredItself,
  answerSubject,
  asksIn,
  type Backup,
  BOT_DEFAULTS,
  type BotAction,
  type BotAnswer,
  type BotAway,
  type BotCard,
  type BotPull,
  type BotSettings,
  type BotTask,
  type BotTold,
  type BudgetTold,
  botSubject,
  budgetLeft,
  type Change,
  type Chat,
  type ChatEvent,
  type ChatStatus,
  type Check,
  type CiCommand,
  CONTINUE,
  canonical,
  cutOffMerge,
  DECIDER_DEFAULTS,
  type DeciderLesson,
  type DeciderRun,
  DeciderTopic,
  type DeciderTopicState,
  type Decision,
  type Device,
  type DidStep,
  DOCKER_DEFAULTS,
  type DocsOffer,
  type DocsSetting,
  type Effort,
  type Family,
  type FollowUp,
  type FoundChat,
  FULL_ACCESS_DEFAULTS,
  type FullAccess,
  followReset,
  fullPermissionSubject,
  type GoOn,
  type Held,
  handedEverythingSubject,
  handedProjectSubject,
  handedSubject,
  hasFullPermission,
  type Idea,
  isGoverning,
  isLookedFirst,
  isPaused,
  LEFT_DEFAULTS,
  type Leading,
  type LeadingBy,
  type LetDo,
  type LimitCheck,
  type LimitsProblem,
  type LimitWindow,
  type Lined,
  lastStatusJson,
  leadsProject,
  ledTasks,
  leftText,
  lentSubject,
  loginChanged,
  moreOf,
  type NetworkHost,
  type News,
  OLD_BRAKES,
  ONLY_THERE,
  type Params,
  type Passed,
  type PassedOn,
  type Pause,
  type PausedAs,
  type PauseState,
  PERMISSION,
  type Preference,
  type Project,
  type ProjectAccess,
  type PullOver,
  type Quote,
  RequestError,
  type Rests,
  type Result,
  readStatus,
  type SaidSo,
  Settings,
  type SharedFolder,
  type StatusKind,
  type Stays,
  StaysYours,
  type StepNow,
  type Subject,
  saidAt,
  scriptSubject,
  searchWords,
  settingSubjects,
  type TaskRepository,
  type TextChip,
  type Tokens,
  type Turn,
  type TurnEvent,
  type Usage,
  unaskedTasks,
  type VecdoBot,
  VOICE_DEFAULTS,
  type WasHidden,
  type Way,
  type WentOn,
  WORDS,
  type Woke,
  type Workspace,
  type WorksWith,
  weekResetsAt,
  withoutTaskLinks,
  wordsSubject,
  writerOf,
} from '@vecdo/protocol'
import Database from 'better-sqlite3'
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  max,
  min,
  ne,
  not,
  notInArray,
  or,
  type SQL,
  sql,
  sum,
} from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import type { SaidLimit } from './adapter.ts'
import { droppedOf } from './asks.ts'
import type { AfterState } from './bot-after.ts'
import type { Wait } from './bot-waits.ts'
import type { EndedPull } from './ended-pulls.ts'
import type { PullRequest } from './github.ts'
import { type Here, wereHere } from './here.ts'
import type { IdeaAddition } from './idea-additions.ts'
import { deciderLeaves, isLeftToAgent } from './instructions.ts'
import type { LateAsked } from './late-asks.ts'
import { isKept } from './log-lines.ts'
import { withoutSecrets } from './masking.ts'
import type { Order } from './order.ts'
import {
  isNews,
  type Marks,
  markedAt,
  newestOf,
  type OutsideNow,
  OWN,
  readersOf,
  together,
  wasByBot,
} from './outside-mark.ts'
import { withoutSaid } from './reader-says.ts'
import { notTheirs } from './reports.ts'
import {
  accounts,
  allowedCommands,
  automationRuns,
  automations,
  botCards,
  botCarried,
  botLog,
  botNoteChanges,
  CARRIED_SURE,
  chats,
  costs,
  deciderLessons,
  deciderRuns,
  deciderTopics,
  decisions,
  devices,
  events,
  followUps,
  granted,
  ideas,
  keptBackups,
  keyAllowances,
  learned,
  limitChecks,
  localThings,
  madeBranches,
  mcpServers,
  nativeSessions,
  networkHosts,
  type OnPhone,
  ownBranches,
  passed,
  pauseRequests,
  preferences,
  projects,
  proofs,
  settings,
  type Teaches,
  turns,
  usages,
  type WatchState,
  wakes,
  workspaces,
} from './schema.ts'
import { hasRefused } from './their-no.ts'
import type { Mark } from './todo-marks.ts'
import { countUsage, type UsageAccount, type UsageTurn } from './usage.ts'
import { asName, asSeen } from './vecdo-bot-lines.ts'
import { chosenBy, closedFor } from './vecdo-bot-rules.ts'
import { isOwners, mayAsk, ownWords, typedBy, type Wrote } from './whose-words.ts'

const MIGRATIONS = fileURLToPath(new URL('../drizzle', import.meta.url))

const DAY_MS = 24 * 60 * 60_000
/** How long what the CLIs said about limits is kept, for the lines of weeks and months. */
const LIMIT_CHECKS_MS = 60 * DAY_MS
/** So many of the newest changes that Vecdo Bot made in its notes are looked at for those that the user may take back. */
const NOTES_LOOKED_AT = 1_000

export type StoredMcpServer = typeof mcpServers.$inferSelect
/** A device with how it came: the signature of the key of the terminal for an app that came with it. */
export type StoredDevice = Device & { introduction: string | null }
export type StoredProof = typeof proofs.$inferSelect
/** What the user allowed again and again, as the engine counts it (learned.ts). */
export type LearnedRow = typeof learned.$inferSelect
/** What became of an entry in a note of Vecdo Bot, and when. */
export type NoteChangeRow = typeof botNoteChanges.$inferSelect

/** The phone of the user that a message was written on. */
export type OfPhone = Pick<Device, 'id' | 'name'>

/** Something said or decided in a task, found by `searchHistory`. */
export interface Found {
  chatId: string
  workspaceId: string
  task: string
  branch: string
  at: number
  what: 'asked' | 'answered' | 'decided'
  text: string
  /** The turn in which it was said, not known of a decision. */
  turnId: string | null
  /** They asked it on a phone (`mayAsk`). */
  onPhone?: boolean
}

type NewAccount = Pick<Account, 'id' | 'family' | 'label' | 'home'> & {
  /** Only for an API key. */
  budget?: number | undefined
  keyHint?: string | undefined
}

/** Agents ask before they push, merge, deploy or publish, until the user turns it off. */
/** Its own branch can be deleted and a pull request closed, so they are not asked at first. */
export const ASK_BEFORE = { push: true, publish: true, branch: false, backedUp: false, unread: false }

/**
 * How much of a command or of what a tool was given the log of what went without a question keeps (`Passed`), so that it
 * can be read later what was done: nearly always all of it. The chat, where it is listed, says less of a very long one.
 */
const PASSED_DETAIL = 64_000
const PASSED_IN_CHAT = 8_000
/** How much of the words of the user it keeps, which stand in their chat as a whole. */
const PASSED_WORDS = 600

/** The key of the servers that the user removed, beside the settings, which `Settings` leaves out. */
const REMOVED_MCP = 'removedMcpServers'
/** Where the skills came from that Vecdo added, by their folder. */
const SKILL_ORIGINS = 'skillOrigins'
/** The key of what is paused, beside the settings. */
const PAUSE = 'pause'
/** The keys of what is kept for some chats, by their ids: with what they go on, and how they came to their API keys. */
const CHOSEN = 'chosen'
const KEYS_CAME = 'keysCame'
/** And where the user ended the work (`EnoughKept`). */
const ENOUGH = 'enough'
/** The documents that the work of a chat left behind (`DocsKept`), and by project what the user set for these. */
const DOCS = 'docs'
const DOCS_OF = 'docsOf'
/** All of these that go with a chat. */
const OF_CHATS = [CHOSEN, KEYS_CAME, ENOUGH, DOCS]
/** The key of what the engine keeps of Vecdo Bot, beside the settings, which clients see. */
const BOT = 'vecdoBotState'
/** The keys of what the engine keeps for when the user comes back, and of the pull requests that it looked at. */
const AWAY = 'vecdoBotAway'
const PULLS = 'vecdoBotPulls'
/** The key of what became of the pull requests that ended, for whatever still links to them (ended-pulls.ts). */
const ENDED_PULLS = 'endedPulls'
/** The key of what the engine knows of the goals of Vecdo Bot and has told of them. */
const GOALS = 'vecdoBotGoals'
/** What the bot was told of what was left open, what the engine looks at after merges and releases, and what it waits for. */
const ROUND = 'vecdoBotRound'
const AFTER = 'vecdoBotAfter'
const WAITS = 'vecdoBotWaits'
/** Which chats asked something at the end of their last answer that may go on without the user (late-asks.ts). */
const LATE_ASKED = 'lateAsked'
/** The key of how long the microphone was open on the last day that it was, beside the settings. */
const VOICE_DAY = 'voiceDay'
/** What Vecdo knows of the Docker that it opened (`DockerKept`), so that a restart of the engine changes nothing. */
const DOCKER_KEPT = 'dockerKept'
/** The setting that says how full permission began after an update (`beginPermission`), which only the engine changes. */
const BEGAN = 'fullPermissionBegan'

/** Whose message is another piece of work for an agent. What Vecdo or the Decider writes goes on with the same. */
const WRITES: ReadonlySet<Quote['who']> = new Set(['user', 'bot', 'task'])
type Began = NonNullable<Settings['fullPermissionBegan']>

/**
 * What is paused, as the engine keeps it: since when everything is held (`all`), and the chats that are pausing, whose
 * agents still end a step, so that a turn that an end of the engine cuts off meanwhile is paused and not interrupted.
 */
export type Paused = { all: number | null; pausing: Record<string, { by: 'user' | 'account'; at: number }> }

/** With what a chat goes on, as the user chose it for later (`Store.choose`). `by`: who did it for them, and when. */
export type Chosen = WorksWith & { by: 'user' | 'bot'; at: number }

/** Something that the user wrote themselves in a chat, or said (`Store.ownerWords`). */
export interface OwnerWords {
  id: string
  seq: number
  at: number
  text: string
  chips?: TextChip[] | undefined
  /** The files that they added to it. */
  attachments?: Attachment[] | undefined
  byVoice: boolean
  onPhone: boolean
}

/**
 * How a chat came to an API key that the user did not put there themselves. `words`: they wrote it to Vecdo Bot. `itself`:
 * nobody chose it, Vecdo took it because no ticked login had anything left (`keysAtLimit`). What a task splits off has it
 * as that task has it.
 */
export type KeyCame = 'words' | 'itself'

/**
 * That the user stopped the work in a chat, in whatever way (enough.ts). `stands`: nothing goes on there by itself.
 * `asked`: a turn began there since for something that they wrote, and whether it opens the work again shows when it ends.
 * `over`: they let it go on, and only their no of `at` is left, before which their words asked for nothing any more.
 */
export interface EnoughKept {
  is: 'stands' | 'asked' | 'over'
  /**
   * They stopped it only for now: `stop` with the button of that name, also where they had an agent stop it, `pause` with
   * Pause or in words like "hold on".
   * Missing: they ended it for good, because they are satisfied or want nothing more of it.
   */
  how?: 'stop' | 'pause' | undefined
  at: number
  /** Only of an engine before `before`: how they had stopped it for now before they ended it. */
  was?: 'stop' | 'pause' | undefined
  /** The no of an end or a stop before it, which a pause is none of (`stoppedByUser`). */
  no?: number | undefined
  /** Their words, short and without secrets, `undefined` for a press. */
  words?: string | undefined
  /** They pressed that it is done, so nothing of theirs is read for it, and nobody is started by it. */
  pressed?: true | undefined
  /**
   * How they had stopped or ended it before this end, which it is again when they take this back. `asked`: what they had
   * written there since waited for something, like a limit. What this end cut off stands with its turn (`from`).
   */
  before?: EnoughKept | undefined
  /** There was something in the chat that they had not read when they pressed it, as there is when they take it back. */
  unread?: true | undefined
  left: string[]
  /**
   * What of that the end took away itself or left unanswered, which stays so. All else is looked at anew each time that the
   * chat says it.
   */
  took?: string[] | undefined
  /** How many files of it were in no commit, where there were any. */
  files?: number | undefined
  /** The follow-ups that it cancelled, which come back when the user takes it back, but none that an end before it did. */
  followUps: string[]
  /** What else comes back then: the steps that waited for their yes, what a pause had kept, and what the bot waited for. */
  steps?: { id: string; aside: Aside }[] | undefined
  held?: string[] | undefined
  waits?: Wait[] | undefined
  /** The history of the chat does not say it yet, because its turn still ends. */
  untold?: true | undefined
  /** They had ended it before and say it once more: what the history says of that already, which counts if nothing was done. */
  said?: string[] | undefined
  /** They wanted one more thing with the same words, and its agent does it first, also after a limit or a restart. */
  more?: true | undefined
  /** The turn that answered them while it stands (`turn.paused.still`). */
  answered?: string | undefined
  /**
   * While it is `asked`: the turns with the words for which its agent hears something again, also one that a limit cut off,
   * or that of another agent, which they had write there. While it `stands`: they marked it as done meanwhile, which cut
   * that off, and took the mark back. No agent is done with it and nobody reads it for that, so the chat says that it was
   * stopped, and not how they had ended it, until they write there again or let it go on.
   */
  from?: string[] | undefined
  /** What they are asked once, because it would have to go on (`Chat.goOn`), and whether that is settled. */
  asks?: (GoOn & { settled?: true | undefined }) | undefined
}

/** Whether they ended it for good, and nothing that they wrote there since was cut off. */
const isEnded = ({ is, how, from = [] }: EnoughKept): boolean => is === 'stands' && !how && from.length === 0

/** What the engine keeps of the documents of a project that the work of a chat left behind (docs-offer.ts). */
export interface DocsKept {
  /** What stands under the last answer, until the user answers it or another turn there has finished. */
  offer?: DocsOffer | undefined
  /** When they said no, after which nothing is offered in this chat any more. */
  no?: number | undefined
  /** They said yes: what its agent brings up to date now, since the turn `since`, until it has ended or they stop it. */
  doing?: (Pick<DocsOffer, 'files' | 'what'> & { since: string }) | undefined
  /** The time of the offer that they answered last, so that the same answer once more does nothing. */
  answered?: number | undefined
}

/** What the engine keeps of Vecdo Bot (vecdo-bot.ts). Whether it is on, and its brakes, are in `Settings.vecdoBot`. */
export interface BotState {
  /** Its chat, of This computer, since it was turned on for the first time. */
  chatId: string | null
  workspaceId: string | null
  /**
   * Since when it is stopped, by the user with its button. `chatIds`: the tasks that the button paused, which go on when
   * it does. `vecdo`: only in what an engine before 2026-12-23 left, which ends when this one starts.
   */
  stopped: { at: number; by: 'user' | 'vecdo'; chatIds: string[] } | null
  /** When the engine last looked at the clock, so that it knows for how long nothing ran. */
  seenAt: number | null
  /** When its last turn began or ended, and the board then, so that it does not look at the same again. */
  lookedAt: number | null
  saw: string | null
  /** Since when it answers nothing any more, because a trip wire was touched, until the user lets it again (authority.ts). */
  halted: { at: number; why: string } | null
  /** The logins that the user lent it below what is kept for them, each until when (`lentLogins`). */
  lent: Record<string, number>
  /**
   * Everything that the user handed over at once, since when and until when, with the ids of the tasks and projects that
   * they took back since. It counts only with the signature of their app for exactly that time (`handedEverything`).
   */
  everything: { at: number; until: number | null; kept: string[] } | null
  /** Their order to finish everything (standing-order.ts), which ends for good with whatever ends it. */
  order: Order | null
  /** The messages that gave such an order, the newest last: once it is over, they ask only for what they name. */
  ordered: string[]
  /** When they took back what they had written to it, with Stop on it or "Take everything back". */
  noAt: number | null
  /**
   * The chats whose new agents were refused, because as many work as the user allows, and for which it was not told since
   * that there is room: its own, or a main chat that it leads. How many they wanted, and for how many was room.
   */
  refused: Record<string, { agents: number; room: number }>
}

/** What says that something is handed to Vecdo Bot, and until when. */
interface Handed {
  id: string
  handedAt?: number | null | undefined
  handedUntil?: number | null | undefined
}

/** Whether something is handed over and its time, when it has one, is still to come. */
const isUnderWay = ({ handedAt, handedUntil }: Omit<Handed, 'id'>, now: number): boolean =>
  !!handedAt && (handedUntil == null || handedUntil > now)

/**
 * What is stored of Full access for every project, with what Vecdo starts with where it says nothing. A place that this
 * version does not know, like one of a newer one, is every project: it takes more away from agents, never less.
 */
function fullAccessIn(stored: unknown): FullAccess {
  const { all, ...rest } = (stored ?? {}) as Partial<Record<keyof FullAccess, unknown>>
  const stays = (part: Stays) => (rest[part] === undefined ? 'nowhere' : StaysYours.catch('all').parse(rest[part]))
  return { all: all === true, merge: stays('merge'), deploy: stays('deploy'), publish: stays('publish') }
}

/** What the first chat of a task is called, which is the name of the task that the user sees (`calledOf`). */
const FIRST_TITLE = sql<
  string | null
>`(select c.title from chat c where c.workspace_id = workspace.id order by c.created_at limit 1)`

/** How something stands that was set aside for the user (`Aside`): `open` is what is on their list. */
const ASIDE_STATE = sql<Aside['state']>`${decisions.aside} ->> '$.state'`
const ASIDE_AT = sql<number>`${decisions.aside} ->> '$.at'`
/** Why something is on the list of the user again that they let its task do before. */
const ASIDE_CHANGED =
  'You let its task do this before, but it is not the same any more: what it does, or what Vecdo can keep of it, is different now.'

/** The user let the task do this before, from their list, so it goes on without a new question. */
const wasLet = ({ aside }: Decision): boolean => aside?.state === 'used'

/** A new question, or a permission that a task needs, as `addDecision` and `addUnasked` keep it. */
export type NewDecision = Pick<Decision, 'id' | 'category' | 'title' | 'detail' | 'options' | 'multiple'> &
  Partial<
    Pick<Decision, 'about' | 'trash' | 'also' | 'backup' | 'consequence' | 'lasting' | 'authority' | 'bot' | 'aside'>
  > & { teaches?: Teaches | null; onPhone?: OnPhone | null }

/** How a permission stands that Vecdo answered itself, with what allows nothing: nobody has decided it. */
const unasked = (answer: string) => ({
  ...{ status: 'answered' as const, answer, answeredAt: Date.now(), byVecdo: true },
})

const NO_BOT: BotState = {
  ...{
    chatId: null,
    workspaceId: null,
    stopped: null,
    seenAt: null,
    lookedAt: null,
    saw: null,
    halted: null,
    lent: {},
    everything: null,
    ...{ order: null, ordered: [], noAt: null, refused: {} },
  },
}

/** A time in which everything was handed over and the user was not asked (while-away.ts). */
export interface AwayTime {
  /** Since when they have not seen what happened: since they handed it over, or since they last looked. */
  from: number
  /** The same for what went wrong, also in a time before this one that they never looked at. */
  since: number
  /** Its end, `null` while it goes on. */
  to: number | null
  /** What they had taken back of it when it ended (`BotState.everything`). */
  kept: string[]
  /** When nothing ran although work was open. */
  off: BotAway['off']
  /**
   * The user's own time between two of these, when they never put the first away: what ended then they were told of as
   * always, so it is not told as something that happened while they were away.
   */
  between: { from: number; to: number }[]
  /** Its summary, as things stood when it ended, for the chat when they never put it away and hand over anew. */
  unsaid: string | null
  /** Why Vecdo Bot had no login to work on when it ended, `null` when it had one: later nobody could tell. */
  problem: string | null
  /** When the user was there in it (here.ts). Nobody kept it in a time that began with an engine from before that. */
  here?: Here
}

/** What the engine keeps for when the user comes back, beside `BotState`, which is read all the time. */
export interface AwayState {
  /** `null`: there is none, or the user has put it away. */
  time: AwayTime | null
  /** The last morning for which the summary is done, and the last summary that was told. */
  day: number | null
  told: BotTold | null
  /** The automations that Vecdo turned off by itself in that time, by their ids, and when. */
  turnedOff: Record<string, number>
  /** The tasks that Vecdo put away by itself since then, like older runs of automations, by their ids, and when. */
  tidied: Record<string, number>
  /** The turns that had asked the user something and still ran when their task became theirs again (asks.ts), by chat. */
  asked: Record<string, string>
}

const NO_AWAY: AwayState = { time: null, day: null, told: null, turnedOff: {}, tidied: {}, asked: {} }
const awaySince = (from: number, since = from, between: AwayTime['between'] = []): AwayTime => ({
  ...{ from, since, to: null, kept: [], off: [], between, unsaid: null, problem: null },
})

/**
 * A pull request as GitHub said it at the last look, and since when it is so. `passed`: its checks were green on this
 * commit, which its state does not say any more once it is merged. `covers`: the last turn of its task, when the folders
 * of the task then had exactly this commit and nothing besides, so that the word of GitHub is about all that it did.
 * `repo` and `branch`: where it is and from what branch. `beside`: the name of its repository, where that is another one
 * than the task's own folder has. `files`: what it changes (bot-pull-line.ts). `endedAt`: when it was merged or closed, as
 * GitHub says. `mergesItself` and `review`: who brings on an open one, as in `PullRequest` (pull-moves.ts). `notRun`: it
 * has checks, and GitHub could not run them.
 * `byLog`: only the log of git in the folder of its task says that it is its own (made-here.ts), which an agent can write
 * too. So it is shown, and nothing that decides something goes by it.
 */
export type KnownPull = BotPull & {
  since: number
  endedAt?: number
  mergesItself?: boolean
  review?: PullRequest['review']
  notRun?: boolean
  byLog?: boolean
  passed?: boolean
  covers?: string
  repo?: string
  beside?: string
  branch?: string
  files?: { count: number; paths: string[] }
}

/** What the engine keeps of the rounds of Vecdo Bot (bot-rounds.ts), so that a restart tells it nothing twice. */
export interface RoundState {
  /** What it was told, by what it stays although its task went on: what exactly it was, how often, and when last. */
  told: Record<string, { key: string; times: number; at: number }>
  /** What it put away. */
  away: Record<string, { key: string; at: number }>
  /** When it was told last of what is left from long ago. */
  longAgo: number
}

const NO_ROUND: RoundState = { told: {}, away: {}, longAgo: 0 }

/**
 * The pull requests that the engine looked at, one for each task, and since when GitHub gives no answer, `null` while it
 * does. `others`: what it knows of the other ones of these tasks, by which each is told once (vecdo-bot-pulls.ts).
 */
export interface KnownPulls {
  list: KnownPull[]
  others?: KnownPull[]
  silent: number | null
}

/** A step of a goal as the engine saw it last, beside what the bot wrote of it. */
export interface KnownStep {
  text: string
  /** The chat of its task, also after that is deleted. */
  chatId: string | null
  ticked: boolean
  /** When the bot wrote or ticked it, or took the tick away. */
  moved: number
  now: StepNow
  /**
   * The last turn of its task when it was over, with those of the tasks below it, so that what was proven then stays
   * proven while nothing goes on there.
   */
  turnId: string | null
  /** The chat said that it is done, which it says once. */
  told: boolean
  /** What the bot wrote behind it that it waits for, and since when. */
  mark?: Mark & { since: number }
  /** By this Vecdo finds the step again for which it waits (`Wait.steps`), and what of that has come last. */
  id?: string
  came?: { at: number; what: string }
  /** The phones because of whose words it is there, by their ids (whose-goals.ts). */
  phones?: string[]
}

/** A goal of Vecdo Bot, which stays the same one when the bot names it anew or changes its steps (bot-goals.ts). */
export interface KnownGoal {
  id: string
  title: string
  since: number
  /** When the bot last changed its steps. */
  moved: number
  /** When something last went on in its tasks, also in one that was put away or deleted since. */
  wentOn?: number
  /** The times by which the last look knew that, of which each counts once. */
  seen?: number[]
  steps: KnownStep[]
  /** Steps that the bot took out before they were done. */
  left: string[]
  /** When its chat last said that a step is done, that it is stuck, and what came out of it. */
  saidAt: number | null
  stuckAt: number | null
  /** When something had last gone on there, as far as Vecdo knew as its chat said that. Not known of older ones. */
  stuckOn?: number
  /** When the user had last written to the bot then. Not known of older ones. */
  wrote?: number | null
  reportedAt: number | null
  /** The user wrote in the turn in which the bot wrote it first, or they wrote it. Not known of older ones. */
  theirs?: boolean
  /** The phones on which they did, by their ids: it is theirs only while each of these is (whose-goals.ts). */
  phones?: string[]
  /** The bot took it off its list. `asked`: in a turn in which the user wrote. */
  gone: { at: number; asked: boolean } | null
}

/** What the engine keeps of the goals: what it told is written down before it is told. */
export interface KnownGoals {
  list: KnownGoal[]
  news: VecdoBot['goalNews']
  /** What a notification still has to tell, because the last one was only a moment ago. */
  untold: { done: number; untested: number; out: number; stuck: number; needs?: number; dropped: number }
}

/** Events after which a chat looks different: another status, decision, account or fullness of the context window. */
const CHANGES_CHAT = new Set<TurnEvent['type']>([
  'decision.asked',
  'decision.answered',
  'account.switched',
  'context.updated',
  'turn.finished',
  'turn.failed',
  'turn.stopped',
  'turn.paused',
])

/**
 * What is asked, with the tasks in it by their names alone: it stands in lists, on buttons and in notifications, where
 * nothing of it opens. What a question says besides keeps where these names lead, for the card in the chat.
 */
const inPlainWords = (decision: NewDecision): NewDecision => ({
  ...decision,
  title: withoutTaskLinks(decision.title),
  ...(decision.about ? { about: withoutTaskLinks(decision.about) } : {}),
  options: decision.options.map(({ description, ...option }) => ({
    ...{ ...option, label: withoutTaskLinks(option.label) },
    description: description && withoutTaskLinks(description),
  })),
})

/**
 * How a task is called: like its first chat, the one name that the user sees of it everywhere, so that whoever tells of it
 * means the same. `made`: how it was called when it was made.
 */
function calledOf(made: string, firstTitle: string | null): Pick<Workspace, 'name' | 'formerName'> {
  const formerName = asName(made) || made
  const name = (firstTitle && asName(firstTitle)) || formerName
  return name === formerName ? { name } : { name, formerName }
}

/** All that an agent wrote in a question. */
const askedIn = ({ title, detail, about, options }: Pick<Decision, 'title' | 'detail' | 'about' | 'options'>): string =>
  [title, detail, about, ...options.flatMap(({ label, description }) => [label, description])]
    .filter(Boolean)
    .join('\n')

/**
 * A step that was left out, as Vecdo itself showed it to the user, and where in which chat (`Store.shownSteps`). `ofChat`:
 * of the task whose step it is. `asks`: a yes of theirs in that chat counts for it.
 */
export interface ShownStep {
  id: string
  ofChat: string
  chatId: string
  seq: number
  at: number
  title: string
  detail: string | null
  folder: string | undefined
  asks: boolean
  /** When it was left out, before it was shown, and why, as the message says it to them. */
  leftAt: number
  why: string
}

/** What was written in a chat until its event `last`. `goesOn`: the text to which what an agent writes next belongs. */
interface WroteIn {
  last: number
  goesOn: number | null
  all: Wrote[]
}
/** So many of the last steps of an agent are looked through for what it did since something (`didSince`). */
const DID_STEPS = 400
/** For so long at most a command ran before the time at which somebody wants to know what ran, and after it. */
const RAN_MS = 6 * 60 * 60_000
/** So many orders to finish everything are remembered, more than are given while their words count. */
const ORDERS_KEPT = 50
/** A little longer than words of the user count (their-words.ts), and of so many older turns the answers, in as many chats. */
const WROTE_MS = 8 * 24 * 60 * 60_000
const WROTE_TURNS = 500
const WROTE_CHATS = 8
/** Before the time of every event. */
const EVER = -1

/** Events after which a turn no longer only waits for the commands of its agent (`Rests`), besides those that end it. */
const ENDS_REST = new Set<TurnEvent['type']>([
  ...(['jobs', 'message.added', 'text.delta', 'tool.started', 'retry', 'account.switched'] as const),
])

/** The first thing that an answer asks the user in one line, and how many there are. `null` when it asks nothing. */
export function todoOfAsks(asks: readonly Ask[]): { text: string; count: number } | null {
  const [first] = asks
  if (first === undefined) return null
  const line = first.text.replace(/\s+/g, ' ').trim()
  return { text: line.length > TODO_CHARS ? `${line.slice(0, TODO_CHARS - 1)}…` : line, count: asks.length }
}

/** How long that point is at most: it is for one line of a list, and goes with every change of its chat. */
const TODO_CHARS = 300

/**
 * What the status of an answer says of these kinds, point by point. The last status counts: an agent that goes on without
 * a tool, like after a message of the user, writes its next answer behind the one before.
 */
export function pointsOf(answer: string | null, kinds: readonly StatusKind[]): string[] {
  const json = lastStatusJson(answer ?? '')
  const sections = json === null ? null : readStatus(json)
  return (sections ?? []).flatMap(({ kind, items }) => (kinds.includes(kind) ? items : []))
}

/** So many of the commands for which an agent waits are told by their names. */
const MOST_RUNS = 5

/** A turn that only waits for commands of its agent, or did before in this turn. */
interface Resting {
  turnId: string
  rests: Rests | null
  asked: Rests['todo']
  asks: Ask[]
  /** Whether clients heard that nothing of it waits for the user, because they are not asked. */
  unasked: boolean
}

/** The status of a turn after this event, when the event ends it. */
function endStatus(event: TurnEvent): Turn['status'] | undefined {
  if (event.type === 'turn.finished') return 'finished'
  if (event.type === 'turn.failed') return 'failed'
  if (event.type === 'turn.stopped') return event.by === 'user' ? 'stopped' : 'interrupted'
  if (event.type === 'turn.paused') return 'paused'
  return undefined
}

/** A row of the wake queue: something that happened, which a chat is told about (`wakes.ts`). */
export type Wake = typeof wakes.$inferSelect

/** Whose agent stopped a task, where it was not the user: one of another task, or Vecdo Bot. */
export type StoppedByAgent = NonNullable<BotTask['stoppedBy']>

/**
 * Who answers a question. `vecdo`: with the option that the agent recommended, because nobody answered in time.
 * `decider`: the Decider. `bot`: Vecdo Bot, through its gate (authority.ts). Only `user` is an answer of the user.
 */
export type AnsweredBy = 'user' | 'vecdo' | 'decider' | 'bot'

/** Who writes a message, when that is the user themselves, by whatever way. */
const BY_THEM: ReadonlySet<TurnBy> = new Set<TurnBy>(['user', 'voice', 'correction'])

/** Who writes a message: see `start` of the runner. */
export type TurnBy =
  | 'user'
  | 'voice'
  | 'task'
  | 'bot'
  | 'correction'
  | 'decider'
  | 'vecdo'
  | 'letDo'
  | 'resume'
  | 'moved'
  | 'automation'
  | FollowUp

/** A time to pause an account at may be this long ago, for the way of the request and a clock that is a little behind. */
const LATE_MS = 5 * 60_000

/** When this month began, on the clock of this computer: the budget of a key is for a month. */
function monthStart(): number {
  const now = new Date(Date.now())
  return new Date(now.getFullYear(), now.getMonth()).getTime()
}

/** The newest turn of a chat first. Of two that began in the same millisecond that is the one that was written later. */
const NEWEST_TURN = [desc(turns.createdAt), sql`${turns}.rowid desc`]

/**
 * What is read of each chat for how it is now (`#withActivity`), prepared once: lists of hundreds of chats are read often,
 * like each time that a task is hidden, and to build these anew for each chat took most of that time.
 */
function readsOfChat(db: ReturnType<typeof drizzle>) {
  const chatId = sql.placeholder('chatId')
  const { id: decisionId, title, category } = decisions
  const isWaiting = and(eq(decisions.chatId, chatId), eq(decisions.status, 'waiting'))
  return {
    lastTurn: db
      .select()
      .from(turns)
      .where(eq(turns.chatId, chatId))
      .orderBy(...NEWEST_TURN)
      .limit(1)
      .prepare(),
    lastSeq: db
      .select({ seq: max(events.seq) })
      .from(events)
      .where(eq(events.chatId, chatId))
      .prepare(),
    waiting: db
      .select({ decisionId, title, category })
      .from(decisions)
      .where(isWaiting)
      // What is the user's already comes before what somebody looks at first (`isLookedFirst`), so that none of it is hidden.
      .orderBy(
        sql`${decisions.deciding} or coalesce(json_extract(${decisions.bot}, '$.did'), '') = 'looks'`,
        asc(decisions.createdAt),
      )
      .limit(1)
      .prepare(),
    asked: db
      .select({ at: max(decisions.createdAt), answeredAt: max(decisions.answeredAt) })
      .from(decisions)
      .where(eq(decisions.chatId, chatId))
      .prepare(),
  }
}

/** All engine data. An event is on disk before anyone hears about it. */
export class Store {
  readonly #sqlite: Database.Database
  readonly #db: ReturnType<typeof drizzle>
  readonly #reads: ReturnType<typeof readsOfChat>
  readonly #listeners = new Set<(event: ChatEvent) => void>()
  /** What is kept for some chats, by the key of its row (`#ofChats`), read once: every list of chats asks for it. */
  readonly #kept = new Map<string, Record<string, unknown>>()
  /** While the same is done to many chats (`together`): the rows of `#kept` still to be written, and whether a pause changed. */
  #together: { keys: Set<string>; pause: boolean } | null = null
  readonly #decisionListeners = new Set<(decision: Decision) => void>()
  readonly #changeListeners = new Set<(change: Change) => void>()
  /** The running turns whose agent has ended an answer and waits for its commands, or did, with what it asked last. */
  readonly #resting = new Map<string, Resting>()
  /** Since when the watcher of an automation cannot look. Known while the engine runs, which looks soon after its start. */
  readonly #blind = new Map<string, number>()
  /** The chats that wait for their turn to go on by themselves, as `start-line.ts` has them. */
  readonly #lined = new Map<string, Lined>()
  /** The chats of which a command has not begun yet, because something else goes first. */
  readonly #held = new Map<string, Held>()
  /** The turns whose agents only wait now, by their ids, see `setIdle`. */
  readonly #idle = new Set<string>()
  /** The turns that began without the data guard and whose agents are still there, by their ids, see `setUnguarded`. */
  readonly #unguarded = new Set<string>()
  /** Whose agent stopped these turns, `null` for the user, which does not change any more, see `stoppedByAgent`. */
  readonly #stops = new Map<string, StoppedByAgent | null>()
  /** What was written in the chats that somebody asked about last, see `wroteBefore`. */
  readonly #wrote = new Map<string, WroteIn>()
  /** When the user last wrote in a chat after `since`, as far as it was read until `seq`, see `#userWroteAfter`. */
  readonly #wroteLast = new Map<string, { seq: number; since: number; at: number | null }>()
  /** When old checks of limits were last removed. */
  #prunedChecks = 0
  /**
   * Hides the values that a chat has as secrets in words that an agent wrote or a command gave out, before they are
   * stored: the engine sets it when it starts (task-secrets.ts). Here, in the one place that stores the events and the
   * questions of a chat, so that no way into the database is left out. What the user wrote themselves stays as it is.
   * Without it nothing is hidden, like in a test of the store alone.
   */
  hides: (chatId: string, text: string) => string = (_chatId, text) => text

  /**
   * What the database has of a chat as everyone but its user and its own agent reads it, like another task, Vecdo Bot, a
   * reviewer or the notes of the project: also without a value that the user typed themselves before it was kept.
   */
  quoted<T>(chatId: string, value: T): T {
    return eachText(value, (text) => this.hides(chatId, text))
  }
  /** Whether an accepted device of the user granted this (`devices.ts`). `null`: nobody checks, like in a test of the store alone. */
  #grants: ((subject: Subject) => boolean) | null = null

  constructor(file: string) {
    this.#sqlite = new Database(file, { timeout: 500 })
    try {
      // The lock is held until the process ends, also after a crash, so only one engine can use the folder.
      this.#sqlite.pragma('locking_mode = EXCLUSIVE')
      this.#sqlite.pragma('journal_mode = WAL')
      this.#sqlite.exec('BEGIN IMMEDIATE; COMMIT')
    } catch (error) {
      this.#sqlite.close()
      if ((error as { code?: string }).code?.startsWith('SQLITE_BUSY')) {
        throw new Error(`Another engine is already using ${file}`, { cause: error })
      }
      throw error
    }
    this.#sqlite.pragma('synchronous = NORMAL')
    this.#db = drizzle({ client: this.#sqlite })
    // Migrations may replace tables that others refer to, so the references are only checked afterwards.
    this.#sqlite.pragma('foreign_keys = OFF')
    migrate(this.#db, { migrationsFolder: MIGRATIONS })
    this.#sqlite.pragma('foreign_keys = ON')
    this.#reads = readsOfChat(this.#db)
    // No turn can be running yet, so these belong to an engine that died. One that the user had asked to pause is
    // paused, with what it waited for kept: after a restart, nothing goes on with it by itself.
    const { all, pausing } = this.getPause()
    for (const turn of this.#db.select().from(turns).where(eq(turns.status, 'running')).all()) {
      const asked = pausing[turn.chatId]
      // And one that they had stopped or paused in this turn, whose agent was still ending, is that.
      const stop = this.stopOf(turn.chatId)
      const how = stop && !stop.more && stop.at >= turn.createdAt ? stop.how : undefined
      if (asked || how === 'pause') this.pauseTurn(turn, asked?.by ?? 'user', true)
      else this.append(turn, { type: 'turn.stopped', by: how === 'stop' ? 'user' : 'engine' })
    }
    if (Object.keys(pausing).length > 0) this.setPause({ all, pausing: {} })
    this.#endDeciding()
  }

  /**
   * Nor does the Decider think yet, or merge anything: what an engine that died had begun of that is over. Else its task
   * would wait for good for somebody who looks at it, and the chat would show a merge that is still being verified.
   */
  #endDeciding(): void {
    const now = Date.now()
    const isChecking = sql`json_extract(${deciderRuns.merge}, '$.state') = 'checking'`
    const begun = or(eq(deciderRuns.status, 'thinking'), isChecking)
    for (const { id, turnId, status, merge } of this.#db.select().from(deciderRuns).where(begun).all()) {
      if (status === 'thinking')
        this.changeDeciderRun(id, { status: 'failed', leftToUser: 'Vecdo ended before it was done.', decidedAt: now })
      if (merge?.state !== 'checking') continue
      const cut = cutOffMerge(merge, 'Vecdo ended before it had merged it.', now)
      this.changeDeciderRun(id, { merge: cut })
      const turn = this.findTurn(turnId)
      if (turn) this.append(turn, { type: 'merge', runId: id, merge: cut })
    }
  }

  close(): void {
    this.#sqlite.close()
  }

  /**
   * What was written so far is on the disk after this, also when the computer loses its power then. Without it, that can
   * still take back what was written last (`synchronous = NORMAL`), which is enough where nothing outside depends on it.
   */
  flush(): void {
    this.#sqlite.pragma('wal_checkpoint(PASSIVE)')
  }

  onEvent(listener: (event: ChatEvent) => void): void {
    this.#listeners.add(listener)
  }

  onDecision(listener: (decision: Decision) => void): void {
    this.#decisionListeners.add(listener)
  }

  /** The settings, accounts, projects, workspaces and chats, each time one of them has changed. */
  onChange(listener: (change: Change) => void): void {
    this.#changeListeners.add(listener)
  }

  #changed(change: Change): void {
    for (const listener of this.#changeListeners) listener(change)
  }

  /**
   * From now on, a row that grants something counts only when `check` says that a device of the user granted exactly
   * that: Full access of a project, a command that is always allowed, a setting of what agents may do (`devices.ts`).
   */
  useGrants(check: (subject: Subject) => boolean): void {
    this.#grants = check
  }

  /** Whether a device of the user granted this, as far as anybody checks. */
  isGranted(subject: Subject): boolean {
    return this.#grants ? this.#grants(subject) : true
  }

  getSettings(): Settings {
    return this.#settings(true)
  }

  /** The settings as they are stored, also what no device granted: only to tell the user what waits to be taken over. */
  storedSettings(): Settings {
    return this.#settings(false)
  }

  #settings(proven: boolean): Settings {
    const changed = this.#db.select().from(settings).all()
    // Going around a limit by itself may break the terms of a provider, so the user has to turn it on.
    const defaults = {
      // Nobody has said anything about it: agents ask until an app turns it on and tells the user (`beginPermission`).
      fullPermission: null,
      autoSwitch: false,
      review: true,
      // The owner asked for work that goes on day and night: with the same login, which costs no money by use, and after a
      // restart also with the same API key, as far as its budget.
      goOnAtReset: true,
      goOnAfterRestart: true,
      keepAwake: true,
      learnPreferences: true,
      // A chat hears of the tasks it started, as the owner chose on 2026-12-19: with the same login, or the same API key as
      // far as its budget.
      wakeLeads: true,
      // Folders go only when the user said so.
      cleanUpFinished: false,
      skillsOff: [],
      reviewer: null,
      cliPaths: {},
      cliAutoUpdate: true,
      // As Claude Code does by itself. Who turns it off reads first what goes with it.
      claudeTelemetry: true,
      cliSetupDone: false,
      askBefore: ASK_BEFORE,
      fullAccess: FULL_ACCESS_DEFAULTS,
      answerAfter: null,
      lastUsed: {},
      modelOrder: [],
      menuModels: [],
      startsOn: null,
      defaults: {},
      splitDefaults: {},
      decider: DECIDER_DEFAULTS,
      vecdoBot: BOT_DEFAULTS,
      voice: VOICE_DEFAULTS,
      docker: DOCKER_DEFAULTS,
      leftRunning: LEFT_DEFAULTS,
    }
    const all = Object.fromEntries(changed.map((row) => [row.key, row.value]))
    if (all.vecdoBot) all.vecdoBot = this.#withoutOldBrakes(all.vecdoBot as Partial<BotSettings>)
    // What says what agents may do counts only as a device of the user granted it: else it is as Vecdo starts.
    const stored = proven && this.#grants ? this.#provenSettings(all, defaults) : all
    // A switch that came later is missing in what was stored before.
    const askBefore = { ...ASK_BEFORE, ...(stored.askBefore as object | undefined) }
    const decider = { ...DECIDER_DEFAULTS, ...(stored.decider as object | undefined) }
    // A limit of wake-ups that was saved before 2026-12-23 counts no more, nor one that an older window sends.
    const vecdoBot = { ...BOT_DEFAULTS, ...(stored.vecdoBot as object | undefined), wakesADay: null }
    const voice = { ...VOICE_DEFAULTS, ...(stored.voice as object | undefined) }
    const docker = { ...DOCKER_DEFAULTS, ...(stored.docker as object | undefined) }
    const leftRunning = { ...LEFT_DEFAULTS, ...(stored.leftRunning as object | undefined) }
    const fullAccess = proven ? this.#provenFullAccess(all.fullAccess) : fullAccessIn(all.fullAccess)
    return Settings.parse({
      ...defaults,
      ...stored,
      askBefore,
      decider,
      vecdoBot,
      voice,
      docker,
      leftRunning,
      fullAccess,
    })
  }

  /** Full access for every project, and what stays the user's own, as `getSettings` has it. */
  fullAccess(): FullAccess {
    return this.#provenFullAccess(this.#storedFullAccess())
  }

  #storedFullAccess(): unknown {
    return this.#db.select({ value: settings.value }).from(settings).where(eq(settings.key, 'fullAccess')).get()?.value
  }

  /**
   * Whether every project has Full access, which counts only as a device of the user granted it. By itself, because each
   * look at a project asks it, and nothing there goes by what stays theirs.
   */
  #isFullForAll(stored = this.#storedFullAccess()): boolean {
    const isOn = fullAccessIn(stored).all
    return isOn && settingSubjects('fullAccess', { all: true }).every((subject) => this.isGranted(subject))
  }

  /**
   * What stays theirs takes something away from agents, so it counts as it is stored, and never less than what a device of
   * the user said last: to take that back grants something.
   */
  #provenFullAccess(stored: unknown): FullAccess {
    const now = fullAccessIn(stored)
    const whatOf = (part: Stays) => `setting fullAccess.${part}`
    const said = this.#db
      .select({ what: granted.what, value: granted.value })
      .from(granted)
      .where(inArray(granted.what, [whatOf('merge'), whatOf('deploy'), whatOf('publish')]))
      .all()
    const signed = (part: Stays): StaysYours => {
      const what = whatOf(part)
      const value = said.find((one) => one.what === what)?.value
      const last = StaysYours.options.find((each) => canonical(each) === value)
      return last && this.isGranted({ what, value: canonical(last) }) ? last : 'nowhere'
    }
    const stays = (part: Stays) => moreOf(now[part], signed(part))
    const all = this.#isFullForAll(stored)
    return { all, merge: stays('merge'), deploy: stays('deploy'), publish: stays('publish') }
  }

  /** What was kept of the Docker that Vecdo opened, `null` for nothing. */
  getDockerKept(): unknown {
    return this.#db.select().from(settings).where(eq(settings.key, DOCKER_KEPT)).get()?.value ?? null
  }

  keepDocker(value: object | null): void {
    if (value === null) this.#db.delete(settings).where(eq(settings.key, DOCKER_KEPT)).run()
    else {
      this.#db
        .insert(settings)
        .values({ key: DOCKER_KEPT, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } })
        .run()
    }
  }

  /** For how many seconds the microphone was open, on the last day that it was. */
  getVoiceDay(): { day: string; seconds: number } {
    const value = this.#db.select().from(settings).where(eq(settings.key, VOICE_DAY)).get()?.value
    return { day: '', seconds: 0, ...(value as { day: string; seconds: number } | undefined) }
  }

  setVoiceDay(value: { day: string; seconds: number }): void {
    this.#db
      .insert(settings)
      .values({ key: VOICE_DAY, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
  }

  /** What the engine keeps of Vecdo Bot. */
  getBot(): BotState {
    const value = this.#db.select().from(settings).where(eq(settings.key, BOT)).get()?.value
    return { ...NO_BOT, ...(value as Partial<BotState> | undefined) }
  }

  changeBot(changes: Partial<BotState>): BotState {
    // Once they stopped it, or its trip wire did, their order to finish everything is over, also after that.
    const ends = changes.stopped || changes.halted ? { order: null } : {}
    const before = this.getBot()
    const { order } = changes
    const ordered = order
      ? { ordered: [...before.ordered.filter((id) => id !== order.messageId), order.messageId].slice(-ORDERS_KEPT) }
      : {}
    const no = changes.stopped?.by === 'user' ? { noAt: changes.stopped.at } : {}
    const value = { ...before, ...changes, ...ends, ...ordered, ...no }
    this.#db
      .insert(settings)
      .values({ key: BOT, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
    return value
  }

  /** What the engine keeps for when the user comes back (while-away.ts). */
  getAway(): AwayState {
    const value = this.#db.select().from(settings).where(eq(settings.key, AWAY)).get()?.value
    if (value) return { ...NO_AWAY, ...(value as Partial<AwayState>) }
    // Handed over while an engine ran that did not keep it yet.
    const { everything } = this.getBot()
    return everything ? { ...NO_AWAY, time: awaySince(everything.at) } : NO_AWAY
  }

  changeAway(changes: Partial<AwayState>): AwayState {
    const value = { ...this.getAway(), ...changes }
    this.#keep(AWAY, value)
    return value
  }

  /** The pull requests of tasks as they were at the last look, so that a restart does not forget what changed when. */
  getPulls(): KnownPulls {
    const value = this.#db.select().from(settings).where(eq(settings.key, PULLS)).get()?.value
    return { list: [], silent: null, ...(value as Partial<KnownPulls> | undefined) }
  }

  setPulls(pulls: KnownPulls): void {
    this.#keep(PULLS, pulls)
  }

  /** The pull requests that were merged or closed, by the task that made them. */
  getEndedPulls(): Record<string, EndedPull[]> {
    const value = this.#db.select().from(settings).where(eq(settings.key, ENDED_PULLS)).get()?.value
    return (value as Record<string, EndedPull[]> | undefined) ?? {}
  }

  setEndedPulls(pulls: Record<string, readonly EndedPull[]>): void {
    this.#keep(ENDED_PULLS, pulls)
  }

  /** The goals of Vecdo Bot as the engine knows them. `null`: it never looked at them yet. */
  getGoals(): KnownGoals | null {
    const value = this.#db.select().from(settings).where(eq(settings.key, GOALS)).get()?.value
    return (value as KnownGoals | undefined) ?? null
  }

  setGoals(goals: KnownGoals): void {
    this.#keep(GOALS, goals)
  }

  getRound(): RoundState {
    const value = this.#db.select().from(settings).where(eq(settings.key, ROUND)).get()?.value
    return { ...NO_ROUND, ...(value as Partial<RoundState> | undefined) }
  }

  setRound(round: RoundState): void {
    this.#keep(ROUND, round)
  }

  /** What the engine still looks at after merges and releases (bot-after.ts). */
  getAfter(): AfterState {
    const value = this.#db.select().from(settings).where(eq(settings.key, AFTER)).get()?.value
    return { merges: [], releases: {}, ...(value as Partial<AfterState> | undefined) }
  }

  setAfter(after: AfterState): void {
    this.#keep(AFTER, after)
  }

  /** What goes on without the user when they do not answer in time, by its chat (late-asks.ts). */
  getLateAsked(): LateAsked {
    const value = this.#db.select().from(settings).where(eq(settings.key, LATE_ASKED)).get()?.value
    return (value as LateAsked | undefined) ?? {}
  }

  setLateAsked(asked: LateAsked): void {
    this.#keep(LATE_ASKED, asked)
  }

  /** What Vecdo Bot waits for (bot-waits.ts). */
  getWaits(): Wait[] {
    const value = this.#db.select().from(settings).where(eq(settings.key, WAITS)).get()?.value
    return (value as Wait[] | undefined) ?? []
  }

  setWaits(waits: Wait[]): void {
    this.#keep(WAITS, waits)
  }

  #keep(key: string, value: unknown): void {
    this.#db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run()
  }

  /**
   * Turns Vecdo Bot on or off. Not through `changeSettings`, because turning it on also makes its chat. `answers`: whether
   * it answers the questions of its tasks, which stays as it is when it is not said.
   */
  switchBot(on: boolean, answers?: boolean): Settings {
    const before = this.getSettings().vecdoBot ?? BOT_DEFAULTS
    const value = { ...before, on, ...(answers === undefined ? {} : { answers }) }
    this.#db
      .insert(settings)
      .values({ key: 'vecdoBot', value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
    const now = this.getSettings()
    this.#changed({ kind: 'settings', settings: now })
    return now
  }

  /** Tells clients how Vecdo Bot and its board are now. */
  botChanged(bot: VecdoBot): void {
    this.#changed({ kind: 'bot', bot })
  }

  /** Writes down what Vecdo Bot does, before it does it, so that its brakes count it whatever happens then. */
  logBot(action: BotAction): void {
    this.#db.insert(botLog).values(this.#logged(action)).onConflictDoNothing().run()
  }

  #logged(action: BotAction): BotAction {
    return action.chatId ? this.quoted(action.chatId, action) : action
  }

  /** What Vecdo Bot did, the newest first: all, or only what is of these kinds, of this time and in one chat. */
  listBotLog(
    limit: number,
    { kinds, from, to, chatId }: Omit<Params<'bot.log'>, 'limit'> & { chatId?: string } = {},
  ): BotAction[] {
    const some = and(
      kinds ? inArray(botLog.kind, kinds) : undefined,
      from === undefined ? undefined : gte(botLog.at, from),
      to === undefined ? undefined : lte(botLog.at, to),
      chatId ? eq(botLog.chatId, chatId) : undefined,
    )
    return this.#db.select().from(botLog).where(some).orderBy(desc(botLog.at), desc(sql`rowid`)).limit(limit).all()
  }

  /**
   * How often Vecdo Bot did something since a time, also in one chat. Also what is written down for a time to come,
   * like after the clock was set back, so that a clock never gives it more than its brakes.
   */
  countBotLog(kinds: string[], since: number, chatId?: string): number {
    const counted = and(
      inArray(botLog.kind, kinds),
      gte(botLog.at, since),
      chatId ? eq(botLog.chatId, chatId) : undefined,
    )
    return this.#db.select({ id: botLog.id }).from(botLog).where(counted).all().length
  }

  /** When Vecdo Bot last did one of these, or one of these was done with it. */
  lastBotLog(kinds: string[]): number | null {
    const row = this.#db
      .select({ at: max(botLog.at) })
      .from(botLog)
      .where(inArray(botLog.kind, kinds))
      .get()
    return row?.at ?? null
  }

  /** Whether a request of a client to stop Vecdo Bot or to let it go on was done already. */
  didBot(id: string): boolean {
    return this.#db.select({ id: botLog.id }).from(botLog).where(eq(botLog.id, id)).get() !== undefined
  }

  /** Forgets what Vecdo Bot did before a time, but for the rows with these ids (`keeps`). */
  forgetBotLog(before: number, keeps: string[]): void {
    this.#db
      .delete(botLog)
      .where(and(lt(botLog.at, before), notInArray(botLog.id, keeps)))
      .run()
  }

  /** Keeps what becomes of entries in the notes of Vecdo Bot, before the notes are written (bot-notes.ts). */
  keepNoteChanges(rows: readonly NoteChangeRow[]): void {
    if (rows.length > 0)
      this.#db
        .insert(botNoteChanges)
        .values([...rows])
        .run()
  }

  /** What became of them, the newest first: of all notes or of one, since a time, and only what the user did or the bot. */
  noteChanges({ note, since, by }: { note?: string; since?: number; by?: 'user' | 'bot' }): NoteChangeRow[] {
    const some = and(
      note === undefined ? undefined : eq(botNoteChanges.note, note),
      since === undefined ? undefined : gte(botNoteChanges.at, since),
      by && (by === 'user' ? isNull(botNoteChanges.turnId) : isNotNull(botNoteChanges.turnId)),
    )
    return this.#db.select().from(botNoteChanges).where(some).orderBy(desc(botNoteChanges.at), desc(sql`rowid`)).all()
  }

  /** Some of them, in the order in which they were written down. */
  noteChangesOf(ids: readonly string[]): NoteChangeRow[] {
    const some = inArray(botNoteChanges.id, [...ids])
    return this.#db.select().from(botNoteChanges).where(some).orderBy(sql`rowid`).all()
  }

  /**
   * What the user may want to see of it since a time, the newest first: all that they did themselves and that became of words
   * of theirs. Of the rest what became of the memory, and of the todo list and the plans, which the bot words anew all the
   * time, only what went, and as much of that as is ever looked at.
   */
  noteChangesToShow(since: number): NoteChangeRow[] {
    const isTheirs = or(
      isNull(botNoteChanges.turnId),
      sql`json_extract(${botNoteChanges.about}, '$.was.theirs') is not null`,
    )
    const isOther = or(eq(botNoteChanges.note, 'memory'), isNull(botNoteChanges.now))
    // By its time and not by its row, so that what was written at once is there whole, like a goal with its steps.
    const last = this.#db
      .select({ at: botNoteChanges.at })
      .from(botNoteChanges)
      .where(and(gte(botNoteChanges.at, since), isOther))
      .orderBy(desc(botNoteChanges.at))
      .limit(1)
      .offset(NOTES_LOOKED_AT - 1)
      .get()
    const those = and(
      gte(botNoteChanges.at, since),
      or(isTheirs, and(gte(botNoteChanges.at, last?.at ?? since), isOther)),
    )
    return this.#db.select().from(botNoteChanges).where(those).orderBy(desc(botNoteChanges.at), desc(sql`rowid`)).all()
  }

  dropNoteChanges(ids: readonly string[]): void {
    if (ids.length > 0)
      this.#db
        .delete(botNoteChanges)
        .where(inArray(botNoteChanges.id, [...ids]))
        .run()
  }

  /** Forgets what an entry said before, and not when it was written. */
  emptyNoteChange(id: string): void {
    this.#db.update(botNoteChanges).set({ was: null }).where(eq(botNoteChanges.id, id)).run()
  }

  /**
   * Whether Vecdo Bot is on, without all the other settings: only as a device of the user turned it on (`bot.switch`),
   * like every setting of what Vecdo may do. A row that says so without that is as Vecdo starts, off.
   */
  botIsOn(): boolean {
    return this.botRow().on && this.isGranted(botSubject(true))
  }

  /**
   * What its row says, whoever wrote that: what turning it off, or taking its answering away, has to end. The word of the
   * device that does that counts before the engine gets to it, so by then its settings say it already.
   */
  botRow(): { on: boolean; answers: boolean } {
    const value = this.#db.select().from(settings).where(eq(settings.key, 'vecdoBot')).get()?.value
    const { on, answers } = (value ?? {}) as { on?: boolean; answers?: boolean }
    return { on: on === true, answers: answers === true }
  }

  /**
   * The chats of the tasks that Vecdo Bot leads (`ledTasks`): those that it started, and those that the user handed over,
   * one by one, with their whole project or all at once, until the time that they chose. Never the chat of the bot
   * itself. None while the bot is off: then they are the user's, as every other task.
   */
  ledChats(now = Date.now()): Set<string> {
    const { chatId: botId } = this.getBot()
    if (!botId || !this.botIsOn()) return new Set()
    const places = this.#places()
    const led = this.#leading(botId, places, now)
    return new Set([...places].flatMap(([id, workspaceId]) => (id !== botId && led.has(workspaceId) ? [id] : [])))
  }

  /** Whether Vecdo Bot leads the task of a chat. */
  ledByBot(chatId: string): boolean {
    return this.ledChats().has(chatId)
  }

  /** The tasks that are the bot's by what the user said, also while it is off and leads none of them. */
  handedOver(now = Date.now()): Set<string> {
    const { chatId: botId } = this.getBot()
    return botId ? this.#leading(botId, this.#places(), now) : new Set()
  }

  /**
   * Whether the user is not asked in the task of a chat, and nothing waits for them there: they handed over everything,
   * Vecdo Bot leads the task, and they took neither it nor its project back since. Not while the bot is off or stopped,
   * nor while the task pauses: then it is asked as always, and kept for them.
   */
  withoutAsking(chatId: string, now = Date.now()): boolean {
    return this.unaskedChats(now).has(chatId) && !this.held(chatId)
  }

  /** The chats where `withoutAsking` holds, also those that pause. */
  unaskedChats(now = Date.now()): Set<string> {
    const { chatId: botId, stopped, everything } = this.getBot()
    if (!everything || !botId || stopped || !this.botIsOn()) return new Set()
    return this.#unaskedBy(botId, now)
  }

  /**
   * The chats of all that the user handed over at once, by what its row says: also while the bot is stopped, and when its
   * time is over, until the engine has ended it. Only so that nothing gets lost meanwhile of what these ask (asks.ts): it
   * says nothing of what anybody may do there.
   */
  handedChats(now = Date.now()): Set<string> {
    const { chatId: botId, everything } = this.getBot()
    if (!everything || !botId) return new Set()
    const { until } = everything
    return this.#unaskedBy(botId, until === null ? now : Math.min(now, until - 1), everything)
  }

  #unaskedBy(botId: string, now: number, everything = this.handedEverything(now)): Set<string> {
    const places = this.#places()
    const tasks = unaskedTasks(...this.#leadingBy(botId, places, now, everything))
    return new Set([...places].flatMap(([id, workspaceId]) => (tasks.has(workspaceId) ? [id] : [])))
  }

  #leading(botId: string, places: ReadonlyMap<string, string>, now: number): Set<string> {
    return ledTasks(...this.#leadingBy(botId, places, now))
  }

  /** All that says who leads which task, as far as it counts now. */
  #leadingBy(
    botId: string,
    places: ReadonlyMap<string, string>,
    now: number,
    everything = this.handedEverything(now),
  ): [Leading[], LeadingBy] {
    const { id, projectId, leadChatId, handedAt, handedUntil, keptAt } = workspaces
    const tasks = this.#db
      .select({ id, projectId, leadChatId, handedAt, handedUntil, keptAt })
      .from(workspaces)
      .all()
      .map((task) => (task.handedAt === null || this.#isHanded(task, now) ? task : { ...task, handedAt: null }))
    const projects = everything ? this.listProjects() : this.handedProjects(now)
    return [tasks, { botId, projects, placeOf: (chatId) => places.get(chatId), everything }]
  }

  /** The tasks of these chats, by their workspaces. */
  placesOf(chatIds: ReadonlySet<string>): Set<string> {
    return new Set([...this.#places()].flatMap(([id, workspaceId]) => (chatIds.has(id) ? [workspaceId] : [])))
  }

  /** The task of each chat. */
  #places(): Map<string, string> {
    const all = this.#db.select({ id: chats.id, workspaceId: chats.workspaceId }).from(chats).all()
    return new Map(all.map((chat) => [chat.id, chat.workspaceId]))
  }

  /** The task of a chat, without reading how the chat is. */
  taskOf(chatId: string): string | undefined {
    return this.#db.select({ id: chats.workspaceId }).from(chats).where(eq(chats.id, chatId)).get()?.id
  }

  /** Gives a task another main chat, like Vecdo Bot when the user hands it over, or none. */
  setLead(workspaceId: string, leadChatId: string | null): Workspace {
    this.getWorkspace(workspaceId)
    return this.#changeWorkspace(workspaceId, { leadChatId })
  }

  /**
   * Vecdo Bot leads a task for the user since then, until a time or until they take it back, or with `null` no longer.
   * After its time they keep it, also where the bot leads its project. Without an end they keep it no longer.
   */
  setHanded(workspaceId: string, handedAt: number | null, until: number | null = null): Workspace {
    this.getWorkspace(workspaceId)
    if (handedAt !== null) return this.#changeWorkspace(workspaceId, { handedAt, handedUntil: until, keptAt: until })
    this.removeGranted(handedSubject(workspaceId).what)
    return this.#changeWorkspace(workspaceId, { handedAt, handedUntil: null })
  }

  /** The user keeps a task for themselves since then, whoever leads its project or its main chat, or with `null` no longer. */
  setKept(workspaceId: string, keptAt: number | null): Workspace {
    this.getWorkspace(workspaceId)
    return this.#changeWorkspace(workspaceId, { keptAt })
  }

  #changeWorkspace(id: string, changes: Partial<typeof workspaces.$inferInsert>): Workspace {
    this.#db.update(workspaces).set(changes).where(eq(workspaces.id, id)).run()
    const workspace = this.getWorkspace(id)
    this.#changed({ kind: 'workspace', workspace })
    return workspace
  }

  /** Who manages the tasks of a main chat that Vecdo Bot leads (managing.ts), `null`: as nobody chose. */
  setManager(workspaceId: string, manager: Workspace['manager'] | null): Workspace {
    this.getWorkspace(workspaceId)
    return this.#changeWorkspace(workspaceId, { manager })
  }

  /** The same for a whole project, with the tasks that begin in it later. */
  setProjectHanded(projectId: string, handedAt: number | null, until: number | null = null): Project {
    this.getProject(projectId)
    if (handedAt === null) this.removeGranted(handedProjectSubject(projectId).what)
    const row = { handedAt, handedUntil: handedAt === null ? null : until }
    this.#db.update(projects).set(row).where(eq(projects.id, projectId)).run()
    return this.#projectChanged(projectId)
  }

  /**
   * Since when the row of a task or a project says that it is handed over, `null` when it does not or its time is over.
   * Only for a request that changes the time: its signature stands where that of the time before was, so the row counts
   * no more, and the request has to know that this is no new hand-over.
   */
  handedSince(what: 'task' | 'project', id: string, now = Date.now()): number | null {
    const table = what === 'task' ? workspaces : projects
    const { handedAt, handedUntil } = table
    const row = this.#db.select({ handedAt, handedUntil }).from(table).where(eq(table.id, id)).get()
    return row && isUnderWay(row, now) ? row.handedAt : null
  }

  /** The projects that Vecdo Bot leads as a whole by what counts now, never This computer. */
  handedProjects(now = Date.now()): Project[] {
    return this.#projects(and(isNotNull(projects.handedAt), eq(projects.computer, false)))
      .orderBy(asc(projects.handedAt))
      .all()
      .map((project) => this.#provenProject(project, now))
      .filter(({ handedAt }) => handedAt)
  }

  /**
   * Everything that the user handed over at once, while it counts: with the signature of their app for exactly that
   * time, and until then. `null`: only what they handed over one by one.
   */
  handedEverything(now = Date.now()): BotState['everything'] {
    const { everything } = this.getBot()
    if (!everything || !isUnderWay({ handedAt: everything.at, handedUntil: everything.until }, now)) return null
    return this.isGranted(handedEverythingSubject(everything.until)) ? everything : null
  }

  /** Whether Vecdo Bot leads a whole project: the user handed it over by itself, or with everything. */
  leadsProject(project: Pick<Project, 'id' | 'computer' | 'handedAt'>): boolean {
    return leadsProject(project, this.handedEverything())
  }

  /**
   * Everything is handed over since then, until a time or until the user takes it back, or with `null` no longer. With it
   * begins or ends the time of which they are told when they come back. `end`: see `AwayTime`.
   */
  setEverything(
    everything: BotState['everything'],
    now = Date.now(),
    end: Partial<Pick<AwayTime, 'unsaid' | 'problem'>> = {},
  ): void {
    const { everything: before } = this.getBot()
    const { time, turnedOff } = this.getAway()
    this.#db.transaction(() => {
      // Not when only its time is over.
      const isTaken = !everything && before && (before.until === null || now < before.until)
      this.changeBot({
        everything,
        ...(everything?.at === before?.at ? {} : { order: null }),
        ...(isTaken ? { noAt: now } : {}),
      })
      if (everything && everything.at !== before?.at) {
        // What went wrong in a time before it, and what they never looked at, is still told.
        const since = time?.since ?? everything.at
        const still = Object.entries(turnedOff).filter(([, at]) => at >= since)
        const own = time && time.to !== null ? [{ from: time.to, to: everything.at }] : []
        const between = [...(time?.between ?? []), ...own]
        // They pressed it, so they were there then.
        const begins = { ...awaySince(everything.at, since, between), here: wereHere(everything.at) }
        this.changeAway({ time: begins, turnedOff: Object.fromEntries(still) })
      } else if (!everything && before && time) {
        this.changeAway({ time: { ...time, to: Math.min(now, before.until ?? now), kept: before.kept, ...end } })
      }
    })
    if (!everything) this.removeGranted(handedEverythingSubject().what)
  }

  /** While everything is handed over: a task or a project is the user's again, or once more the bot's with the rest. */
  keepOfEverything(id: string, kept: boolean): void {
    const { everything } = this.getBot()
    if (!everything || everything.kept.includes(id) === kept) return
    const others = everything.kept.filter((one) => one !== id)
    this.changeBot({ everything: { ...everything, kept: kept ? [...others, id] : others } })
  }

  /**
   * Whether the user handed a task to Vecdo Bot, and its time is not over: a row that says so without the signature of
   * their app for exactly that time hands nothing.
   */
  #isHanded({ id, handedAt, handedUntil }: Handed, now: number): boolean {
    return isUnderWay({ handedAt, handedUntil }, now) && this.isGranted(handedSubject(id, handedUntil ?? null))
  }

  #isProjectHanded({ id, handedAt, handedUntil }: Handed, now: number): boolean {
    return isUnderWay({ handedAt, handedUntil }, now) && this.isGranted(handedProjectSubject(id, handedUntil ?? null))
  }

  /**
   * Clears what was handed over until a time that has come, which counts no more already (`ledChats`), and gives it: only
   * what the user really had handed over.
   */
  endHandOvers(now = Date.now()): { projects: Project[]; tasks: Workspace[] } {
    const overProjects = this.#projects(lte(projects.handedUntil, now)).all()
    const overTasks = this.#workspaces(lte(workspaces.handedUntil, now)).all()
    // Looked at before they are cleared, which takes their signatures away.
    const wasProject = overProjects.filter((one) => this.isGranted(handedProjectSubject(one.id, one.handedUntil)))
    const wasTask = overTasks.filter((one) => this.isGranted(handedSubject(one.id, one.handedUntil)))
    for (const { id } of overProjects) this.setProjectHanded(id, null)
    for (const { id } of overTasks) this.setHanded(id, null)
    return {
      projects: wasProject.map(({ id }) => this.getProject(id)),
      tasks: wasTask.map(({ id }) => this.getWorkspace(id)),
    }
  }

  /** Lends a login to Vecdo Bot until then, or with `null` takes it back. What is over goes too. */
  setLent(accountId: string, until: number | null, now = Date.now()): void {
    const { [accountId]: _, ...others } = this.getBot().lent
    const lent = Object.fromEntries(Object.entries(others).filter(([, end]) => end > now))
    this.changeBot({ lent: until === null ? lent : { ...lent, [accountId]: until } })
    if (until === null) this.removeGranted(lentSubject(accountId, 0).what)
  }

  /** The logins that the user lent to Vecdo Bot and that count now: only with the signature of exactly that time. */
  lentLogins(now = Date.now()): Map<string, number> {
    const lent = Object.entries(this.getBot().lent)
    return new Map(lent.filter(([id, until]) => until > now && this.isGranted(lentSubject(id, until))))
  }

  /** What Vecdo Bot would answer to a question that waits. Whether it still waits. */
  suggestAnswer(id: string, said: NonNullable<Decision['suggestion']>): boolean {
    const chatId = this.findDecision(id)?.chatId
    if (chatId === undefined) return false
    const suggestion = this.quoted(chatId, said)
    const waits = and(eq(decisions.id, id), eq(decisions.status, 'waiting'))
    const { changes } = this.#db.update(decisions).set({ suggestion }).where(waits).run()
    if (changes > 0) this.#publishDecision(id)
    return changes > 0
  }

  /** When something last happened in a turn. */
  lastEventAt(turnId: string): number | null {
    const row = this.#db
      .select({ at: max(events.at) })
      .from(events)
      .where(eq(events.turnId, turnId))
      .get()
    return row?.at ?? null
  }

  /**
   * What is stored of Vecdo Bot without the numbers that Vecdo began with before 0.1.10, which were stored with everything
   * else as soon as anything of it was set. One that the user chose has the signature of their app, and stays.
   */
  #withoutOldBrakes(stored: Partial<BotSettings>): Partial<BotSettings> {
    const isOld = ([part, value]: [string, unknown]) =>
      value === OLD_BRAKES[part as keyof typeof OLD_BRAKES] &&
      !(this.#grants && this.isGranted({ what: `setting vecdoBot.${part}`, value: canonical(value) }))
    return Object.fromEntries(Object.entries(stored).filter((each) => !isOld(each)))
  }

  /** The stored settings without what no device of the user granted. What is as Vecdo starts needs nobody. */
  #provenSettings(stored: Record<string, unknown>, defaults: Record<string, unknown>): Record<string, unknown> {
    const kept: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(stored)) {
      // Off grants nothing, so that it counts as it is, also from a terminal, and when the app that said it is gone: what
      // the user does not want to be sent never begins to be sent again by itself.
      if (!isGoverning(key) || ((key === 'fullPermission' || key === 'claudeTelemetry') && value === false)) {
        kept[key] = value
        continue
      }
      const start = defaults[key]
      const [first, ...more] = settingSubjects(key, value)
      if (first?.what === `setting ${key}` && more.length === 0) {
        if (canonical(value) === canonical(start) || this.isGranted(first)) kept[key] = value
        continue
      }
      const parts = Object.entries(value as Record<string, unknown>).flatMap(([part, each]): [string, unknown][] => {
        const begins = (start as Record<string, unknown> | undefined)?.[part]
        const what = `setting ${key}.${part}`
        if (canonical(each) === canonical(begins) || this.isGranted({ what, value: canonical(each) })) {
          return [[part, each]]
        }
        // That Vecdo opens Docker, or ends what tasks left running, is on at first. Off grants nothing here either, also
        // when the app that said it is gone.
        if ((key === 'docker' || key === 'leftRunning') && each === false) return [[part, each]]
        // The logins and keys of Vecdo Bot that the user ticked: the engine takes one out itself when its account is
        // removed, so fewer of them than a device granted still count, and never one more.
        if (key === 'vecdoBot' && (part === 'logins' || part === 'keys') && Array.isArray(each)) {
          const ticked = this.#grantedList(what)
          const left = each.filter((login) => ticked.includes(login))
          return left.length > 0 ? [[part, left]] : []
        }
        return []
      })
      kept[key] = Object.fromEntries(parts)
    }
    return kept
  }

  /** The list that a device of the user granted for this, or none. */
  #grantedList(what: string): unknown[] {
    const row = this.findGranted(what)
    if (!row || !this.isGranted({ what, value: row.value })) return []
    try {
      const list: unknown = JSON.parse(row.value)
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }

  /**
   * Servers of the CLIs that the user has removed from Vecdo, by what they are (`mcpFingerprint`), so that the automatic
   * import does not bring them back. Kept apart from the settings, which clients see.
   */
  removedMcpServers(): string[] {
    const row = this.#db.select().from(settings).where(eq(settings.key, REMOVED_MCP)).get()
    return Array.isArray(row?.value) ? row.value.filter((item): item is string => typeof item === 'string') : []
  }

  /** Where the skills came from that Vecdo added or wrote, by their folder. */
  skillOrigins(): Record<string, { kind: 'git' | 'folder' | 'file' | 'written'; from: string; addedAt: number }> {
    const row = this.#db.select().from(settings).where(eq(settings.key, SKILL_ORIGINS)).get()
    return row?.value && typeof row.value === 'object' && !Array.isArray(row.value)
      ? (row.value as ReturnType<Store['skillOrigins']>)
      : {}
  }

  /** What is paused, as it was kept. */
  getPause(): Paused {
    const value = this.#db.select().from(settings).where(eq(settings.key, PAUSE)).get()?.value as
      | Partial<Paused>
      | undefined
    const pausing = value?.pausing && typeof value.pausing === 'object' ? value.pausing : {}
    return { all: typeof value?.all === 'number' ? value.all : null, pausing }
  }

  /** With what a chat goes on instead of what its last turn used, `null` when nobody chose anything. */
  chosenFor(chatId: string): Chosen | null {
    return this.#ofChats<Chosen>(CHOSEN)[chatId] ?? null
  }

  /**
   * Keeps with what a chat goes on, so that neither the end of the turn that runs nor that of the engine loses it. The
   * next turn there takes it (`goesOnAs`), whoever starts it, and it starts none.
   */
  choose(chatId: string, chosen: Omit<Chosen, 'at'> | null): void {
    const { lastTurn } = this.getChat(chatId)
    if (chosen?.by === 'user')
      this.#byHand(chatId, chosen.accountId, !lastTurn || this.goesOnAs(lastTurn).accountId !== chosen.accountId)
    this.#keepChosen(chatId, chosen && { ...chosen, at: Date.now() })
    this.#chatChanged(chatId)
  }

  #keepChosen(chatId: string, chosen: Chosen | null): void {
    this.#keepOfChat(CHOSEN, chatId, chosen)
  }

  /** How a chat came to an API key. `null`: the user put it there themselves, or it never had it. */
  keyCame(chatId: string, accountId: string): KeyCame | null {
    return this.#ofChats<Record<string, KeyCame>>(KEYS_CAME)[chatId]?.[accountId] ?? null
  }

  /** Keeps that, also after the chat has gone on with another account: the key may come back to it. */
  setKeyCame(chatId: string, accountId: string, came: KeyCame | null): void {
    const all: Record<string, KeyCame> = this.#ofChats<Record<string, KeyCame>>(KEYS_CAME)[chatId] ?? {}
    const { [accountId]: before = null, ...others } = all
    if (came === before) return
    const keys = came ? { ...others, [accountId]: came } : others
    this.#keepOfChat(KEYS_CAME, chatId, Object.keys(keys).length > 0 ? keys : null)
  }

  /** What is known of how the user stopped the work in a chat, `null` when they never did, or took it back. */
  enoughKept(chatId: string): EnoughKept | null {
    return this.#ofChats<EnoughKept>(ENOUGH)[chatId] ?? null
  }

  /** How the user stopped the work in a chat, while that holds, in whatever way. */
  stopOf(chatId: string): EnoughKept | null {
    const kept = this.enoughKept(chatId)
    return kept?.is === 'stands' ? kept : null
  }

  /**
   * Whether nothing goes on by itself in a chat, because the user ended, stopped or paused the work there, and nothing
   * that they wanted first is left.
   */
  isStopped(chatId: string): boolean {
    const kept = this.stopOf(chatId)
    return kept !== null && !kept.more
  }

  /** The end that the user gave the work in a chat for good, while it holds: also nobody is woken for what is left. */
  enoughOf(chatId: string): EnoughKept | null {
    const kept = this.stopOf(chatId)
    return kept && isEnded(kept) ? kept : null
  }

  /** Whether they ended it for good, and nothing that they wanted first is left. */
  isAtRest(chatId: string): boolean {
    const kept = this.enoughOf(chatId)
    return kept !== null && !kept.more
  }

  /** The chats in which the user ended the work for good, and in which that holds. */
  chatsWithEnough(): string[] {
    const all = Object.entries(this.#ofChats<EnoughKept>(ENOUGH))
    return all.flatMap(([chatId, kept]) => (isEnded(kept) ? [chatId] : []))
  }

  /** The chats that the user stopped in whatever way, and in which that holds. */
  chatsStopped(): string[] {
    const all = Object.entries(this.#ofChats<EnoughKept>(ENOUGH))
    return all.flatMap(([chatId, { is }]) => (is === 'stands' ? [chatId] : []))
  }

  /** Those of which something is still to be told or found out, like after the engine ended in between. */
  enoughsToSettle(): string[] {
    const all = Object.entries(this.#ofChats<EnoughKept>(ENOUGH))
    return all.flatMap(([chatId, kept]) => (kept.is === 'asked' || (kept.untold && isEnded(kept)) ? [chatId] : []))
  }

  /** The chats whose last turn the user stopped, of which nothing is kept, as an older engine left them, with when. */
  stoppedBefore(): Map<string, number> {
    const known = this.#ofChats<EnoughKept>(ENOUGH)
    const { chatId: botId } = this.getBot()
    const rests = this.listChats().filter(({ id, status }) => status === 'stopped' && id !== botId && !known[id])
    const byAgent = this.stoppedByAgent(rests)
    return new Map(
      rests.flatMap(({ id, lastTurn, updatedAt }) =>
        byAgent.has(id) ? [] : [[id, lastTurn?.endedAt ?? updatedAt] as const],
      ),
    )
  }

  /** What the user is asked about a chat that they stopped (`Chat.goOn`) is settled: it stays as it is. */
  settleGoOn(chatId: string): void {
    const kept = this.enoughKept(chatId)
    if (kept?.asks && !kept.asks.settled) this.setEnough(chatId, { ...kept, asks: { ...kept.asks, settled: true } })
  }

  /** Keeps several at once, of which nothing was known. */
  addStops(stops: ReadonlyMap<string, EnoughKept>): void {
    if (stops.size === 0) return
    this.#keepAll(ENOUGH, { ...Object.fromEntries(stops), ...this.#ofChats<EnoughKept>(ENOUGH) })
  }

  setEnough(chatId: string, kept: EnoughKept | null): void {
    this.#keepOfChat(ENOUGH, chatId, kept)
    this.#chatChanged(chatId)
    // Which paused chats "Resume all" leaves is part of what is paused.
    this.#pauseChanges()
  }

  /**
   * The same done to many chats, like marking them as done. What is kept of one stands in a row with that of all others, so
   * it is written once at the end, and what is paused is told once: with a thousand of them each one wrote and looked
   * through all the others, and the engine heard nobody for half a minute. What is read meanwhile is new already.
   */
  together(work: () => void): void {
    if (this.#together) {
      work()
      return
    }
    const some = { keys: new Set<string>(), pause: false }
    this.#together = some
    try {
      work()
    } finally {
      this.#together = null
      for (const key of some.keys) this.#keepAll(key, this.#ofChats(key))
      if (some.pause) this.pauseChanged()
    }
  }

  /** What is kept of the documents that the work of a chat left behind. */
  docsKept(chatId: string): DocsKept {
    return this.#ofChats<DocsKept>(DOCS)[chatId] ?? {}
  }

  setDocs(chatId: string, kept: DocsKept): Chat {
    const isEmpty = Object.values(kept).every((one) => one === undefined)
    this.#keepOfChat(DOCS, chatId, isEmpty ? null : kept)
    return this.#chatChanged(chatId)
  }

  /** What the user set for the documents of a project. */
  docsOf(projectId: string): DocsSetting {
    return this.#ofChats<DocsSetting>(DOCS_OF)[projectId] ?? 'ask'
  }

  setDocsOf(projectId: string, docs: DocsSetting): Project {
    this.getProject(projectId)
    this.#keepOfChat(DOCS_OF, projectId, docs === 'ask' ? null : docs)
    // What was offered in its chats stands there no more, or again.
    for (const { id } of this.listWorkspaces(projectId))
      for (const chat of this.listChats(id)) if (this.docsKept(chat.id).offer) this.#chatChanged(chat.id)
    return this.#projectChanged(projectId)
  }

  /**
   * The user works with an account in a chat themselves. With an API key that the chat did not have (`moves`), or that they
   * had the bot give it, it is theirs from now on. Not with one that Vecdo took there by itself: they only go on with it.
   */
  #byHand(chatId: string, accountId: string, moves: boolean): void {
    if (moves || this.keyCame(chatId, accountId) === 'words') this.setKeyCame(chatId, accountId, null)
  }

  /** What is kept under a key, by the id of a chat, or of a project (`DOCS_OF`). */
  #ofChats<T>(key: string): Record<string, T> {
    const known = this.#kept.get(key)
    if (known) return known as Record<string, T>
    const kept = this.#db.select().from(settings).where(eq(settings.key, key)).get()?.value ?? {}
    this.#kept.set(key, kept as Record<string, T>)
    return kept as Record<string, T>
  }

  #keepOfChat<T>(key: string, chatId: string, of: T | null): void {
    const { [chatId]: before, ...others } = this.#ofChats<T>(key)
    if (of === null && before === undefined) return
    this.#keepAll(key, of === null ? others : { ...others, [chatId]: of })
  }

  #keepAll<T>(key: string, value: Record<string, T>): void {
    if (this.#together) this.#together.keys.add(key)
    else
      this.#db
        .insert(settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } })
        .run()
    this.#kept.set(key, value)
  }

  /** A turn with who goes on after it: who worked there last, unless the user chose someone else since. */
  goesOnAs<T extends WorksWith & { chatId: string }>(turn: T): T {
    const { accountId, model, effort } = this.#chosenStill(turn) ?? turn
    return { ...turn, accountId, model, effort }
  }

  /**
   * What was chosen after a turn, while it may still be used there: not a login that was removed, and in a task that
   * Vecdo Bot leads none that the bot chose for the user and that it may not use there now, like one that they do not
   * tick any more, or that has only what is kept for them. An API key that it chose for them needs its tick in their own
   * tasks too. `isLed`: whether the bot leads a chat, where many are asked.
   */
  #chosenStill(
    { chatId, accountId }: WorksWith & { chatId: string },
    isLed = (id: string) => this.ledByBot(id),
  ): Chosen | null {
    const chosen = this.chosenFor(chatId)
    const account = chosen && this.getAccount(chosen.accountId)
    if (!account || account.removedAt !== null) return null
    if (chosen.by === 'user' || chosen.accountId === accountId) return chosen
    const rules = chosenBy(this, chatId, account, true)
    const isClosed = isLed(chatId)
      ? closedFor(account, chosen.model, rules) !== null
      : account.kind === 'key' && !rules.keys?.includes(account.id)
    return isClosed ? null : chosen
  }

  setPause(value: Paused): PauseState {
    this.#db
      .insert(settings)
      .values({ key: PAUSE, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
    return this.pauseChanged()
  }

  /**
   * Whether nothing may start by itself now: anywhere, after "Pause all", in this chat, which is paused or pausing, or
   * in a task of Vecdo Bot while the user has stopped it and all that it started. What the user starts themselves is
   * not held.
   */
  held(chatId?: string): boolean {
    const { all, pausing } = this.getPause()
    if (all !== null) return true
    if (!chatId) return false
    if (chatId in pausing || this.heldWithBot(chatId)) return true
    // Vecdo Bot begins anew at each wake-up: a turn of it that "Pause all" ended is nothing that has to go on.
    return this.findChat(chatId)?.lastTurn?.status === 'paused' && chatId !== this.getBot().chatId
  }

  /** Whether the user stopped Vecdo Bot, and with it this chat: its own, or one of a task that it leads. */
  heldWithBot(chatId: string): boolean {
    const { stopped, chatId: botId } = this.getBot()
    return stopped?.by === 'user' && (chatId === botId || this.ledByBot(chatId))
  }

  /** What clients know of what is paused. */
  pauseState(): PauseState {
    const { all, pausing } = this.getPause()
    const kept = this.#db
      .select({ id: decisions.id })
      .from(decisions)
      .where(and(eq(decisions.status, 'held'), notInArray(decisions.chatId, this.#deletedChats())))
      .all().length
    // One whose turn has ended is paused already, also in the moment before it is taken off the list.
    const working = Object.keys(pausing).filter((chatId) => this.findChat(chatId)?.lastTurn?.status === 'running')
    return { all, pausing: working, kept, own: this.#ownPaused() }
  }

  /** The paused chats that the user stopped by themselves, in whatever way, which "Resume all" leaves. */
  #ownPaused(): string[] {
    const stopped = this.chatsStopped()
    if (stopped.length === 0) return []
    // The newest turn of each: SQLite gives the other columns of the row that has the maximum.
    const { chatId, status, createdAt } = turns
    const last = this.#db
      .select({ chatId, status, at: max(createdAt) })
      .from(turns)
      .where(inArray(chatId, stopped))
      .groupBy(chatId)
      .all()
    return last.flatMap((turn) => (turn.status === 'paused' ? [turn.chatId] : []))
  }

  /** Tells clients what is paused now, like after a question was kept. */
  pauseChanged(): PauseState {
    const pause = this.pauseState()
    this.#changed({ kind: 'pause', pause })
    return pause
  }

  #pauseChanges(): void {
    if (this.#together) this.#together.pause = true
    else this.pauseChanged()
  }

  /** What a request to pause or to resume answered when it was done, by the id of its client. */
  findPauseRequest(id: string): { kind: 'pause' | 'resume'; result: unknown } | undefined {
    return this.#db.select().from(pauseRequests).where(eq(pauseRequests.id, id)).get()
  }

  addPauseRequest(id: string, kind: 'pause' | 'resume', result: unknown): void {
    this.#db.insert(pauseRequests).values({ id, kind, at: Date.now(), result }).onConflictDoNothing().run()
  }

  /** Remembers where a skill came from that Vecdo added, or forgets it when it is taken away. */
  noteSkillOrigin(path: string, origin: ReturnType<Store['skillOrigins']>[string] | null): void {
    const value = { ...this.skillOrigins() }
    if (origin) value[path] = origin
    else delete value[path]
    this.#db
      .insert(settings)
      .values({ key: SKILL_ORIGINS, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
  }

  /** Remembers that the user removed a server of a CLI, or forgets it when they add it again. */
  rememberMcpRemoved(fingerprint: string, removed: boolean): void {
    const now = new Set(this.removedMcpServers())
    if (removed === now.has(fingerprint)) return
    if (removed) now.add(fingerprint)
    else now.delete(fingerprint)
    const value = [...now]
    this.#db
      .insert(settings)
      .values({ key: REMOVED_MCP, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
  }

  changeSettings(changes: Params<'settings.set'>): Settings {
    const { reviewer, decider, vecdoBot, voice, docker, leftRunning, startsOn, fullAccess, cliPaths = {} } = changes
    // A key would be charged for every review, every decision and every new task, which the user did not choose to pay
    // for, and for everything that Vecdo Bot does itself. For its tasks the keys have a list of their own.
    const chosen = [startsOn, ...(vecdoBot?.logins ?? [])].flatMap((accountId) => (accountId ? [{ accountId }] : []))
    for (const agent of [reviewer, decider?.thinker, decider?.second, vecdoBot?.worksOn, ...chosen]) {
      if (!agent) continue
      const account = this.usableAccount(agent.accountId)
      if (account.kind === 'key')
        throw new RequestError('invalid', `"${account.label}" is an API key. Choose an account that you sign in to.`)
    }
    for (const id of vecdoBot?.keys ?? []) {
      const { kind, label, budget } = this.usableAccount(id)
      if (kind !== 'key')
        throw new RequestError('invalid', `"${label}" is no API key, so it is in the list of the accounts.`)
      if (budget === null)
        throw new RequestError('invalid', `"${label}" has no budget for a month. Set one in Settings › Accounts first.`)
    }
    for (const [family, path] of Object.entries(cliPaths)) {
      if (!isAbsolute(path)) throw new RequestError('invalid', `Give the whole path of the program for ${family}`)
      try {
        accessSync(path, constants.X_OK)
      } catch {
        throw new RequestError('not_found', `There is no program at ${path}`)
      }
    }
    const set = this.getSettings()
    const began = set.fullPermissionBegan
    // What came with full permission after an update goes with it: a question waits as long as it did before.
    const takesTime = !!began?.time && changes.fullPermission === false && changes.answerAfter === undefined
    const merged = {
      ...changes,
      ...(takesTime ? { answerAfter: null } : {}),
      ...(decider ? { decider: { ...set.decider, ...decider } } : {}),
      // Whether it is on is never changed here, whatever the request holds (`switchBot`).
      ...(vecdoBot
        ? { vecdoBot: { ...BOT_DEFAULTS, ...set.vecdoBot, ...vecdoBot, on: set.vecdoBot?.on ?? false } }
        : {}),
      ...(voice ? { voice: { ...VOICE_DEFAULTS, ...set.voice, ...voice } } : {}),
      ...(docker ? { docker: { ...DOCKER_DEFAULTS, ...set.docker, ...docker } } : {}),
      ...(leftRunning ? { leftRunning: { ...LEFT_DEFAULTS, ...set.leftRunning, ...leftRunning } } : {}),
      ...(fullAccess ? { fullAccess: { ...FULL_ACCESS_DEFAULTS, ...set.fullAccess, ...fullAccess } } : {}),
      // A client that does not know a question of "When to ask" leaves it as the user set it.
      ...(changes.askBefore ? { askBefore: { ...set.askBefore, ...changes.askBefore } } : {}),
    }
    for (const [key, value] of Object.entries(merged)) {
      if (value === undefined) continue
      // Gone is the same as the default.
      if (value === null) this.#db.delete(settings).where(eq(settings.key, key)).run()
      else
        this.#db
          .insert(settings)
          .values({ key, value })
          .onConflictDoUpdate({ target: settings.key, set: { value } })
          .run()
    }
    // The user says themselves how it is now, so nothing of how it began counts or is told any more.
    if (changes.fullPermission !== undefined) this.#db.delete(settings).where(eq(settings.key, BEGAN)).run()
    // Nor does a time that they set themselves go with it any more.
    else if (began?.time && changes.answerAfter !== undefined) this.#keepBegan({ ...began, time: false })
    if (takesTime) for (const { what } of settingSubjects('answerAfter', null)) this.removeGranted(what)
    // What turned full permission on before grants nothing once it was turned off without a signature (levels.ts).
    if (changes.fullPermission === false) {
      if (this.getBot().order) this.changeBot({ order: null })
      const [off] = settingSubjects('fullPermission', false)
      if (off && !this.isGranted(off)) this.removeGranted(off.what)
    }
    // The same for Full access in every project. What each of them has then its own row says again, to clients too.
    const [off] = fullAccess?.all === false ? settingSubjects('fullAccess', { all: false }) : []
    if (off && !this.isGranted(off)) this.removeGranted(off.what)
    const now = this.getSettings()
    this.#changed({ kind: 'settings', settings: now })
    if (fullAccess?.all !== undefined)
      for (const project of this.listProjects()) if (!project.computer) this.#changed({ kind: 'project', project })
    return now
  }

  /**
   * Whether anybody has said something about full permission for every project: that it is on or off, also where no
   * device granted it, or that a device of the user signed something about it, whatever became of the row.
   */
  saidOfPermission(): boolean {
    const row = this.#db.select({ key: settings.key }).from(settings).where(eq(settings.key, 'fullPermission')).get()
    return row !== undefined || settingSubjects('fullPermission', true).some(({ what }) => this.findGranted(what))
  }

  /**
   * Full permission turned on by an app itself after an update (`permission.begin`), in one step with what the user is
   * told of it and with the chats that still ask, because something waited there for them.
   */
  beginPermission(answerAfter?: number): Settings {
    const time = answerAfter !== undefined
    const began: Began = { at: Date.now(), told: false, asks: this.#waitedForUser(), time }
    this.#db.transaction(() => {
      this.changeSettings({ fullPermission: true, ...(time ? { answerAfter } : {}) })
      this.#keepBegan(began)
    })
    return this.getSettings()
  }

  /** The user closed the notice of it. Without one there is nothing to remember. */
  toldOfPermission(): Settings {
    const began = this.getSettings().fullPermissionBegan
    if (began && !began.told) this.#keepBegan({ ...began, told: true })
    return this.getSettings()
  }

  /**
   * In this chat full permission counts from now on, also where it began while something waited there for the user: they
   * allowed all of it or wrote there, or its turn ended without it.
   */
  asksNoMore(chatId: string): void {
    const began = this.getSettings().fullPermissionBegan
    if (!began?.asks.includes(chatId)) return
    this.#keepBegan({ ...began, asks: began.asks.filter((id) => id !== chatId) })
  }

  #keepBegan(value: Began): void {
    this.#db
      .insert(settings)
      .values({ key: BEGAN, value })
      .onConflictDoUpdate({ target: settings.key, set: { value } })
      .run()
    this.#changed({ kind: 'settings', settings: this.getSettings() })
  }

  /**
   * The chats in which a permission waits for the user now, is kept for them by a pause, or waited when the engine ended
   * and is asked again when the turn goes on: no turn has ended there since.
   */
  #waitedForUser(): string[] {
    const cutOff = or(
      inArray(decisions.status, ['waiting', 'held']),
      and(eq(decisions.status, 'dropped'), eq(turns.status, 'interrupted')),
    )
    const rows = this.#db
      .select({ chatId: decisions.chatId, at: turns.createdAt })
      .from(decisions)
      .innerJoin(turns, eq(turns.id, decisions.turnId))
      .where(and(cutOff, ne(decisions.category, 'question'), isNull(decisions.aside), isNull(decisions.answer)))
      .all()
    const ended = (chatId: string, after: number) =>
      this.#db
        .select({ id: turns.id })
        .from(turns)
        .where(
          and(eq(turns.chatId, chatId), gt(turns.createdAt, after), inArray(turns.status, ['finished', 'stopped'])),
        )
        .get() !== undefined
    return [...new Set(rows.filter(({ chatId, at }) => !ended(chatId, at)).map(({ chatId }) => chatId))]
  }

  addAccount({ id, family, label, home, budget, keyHint }: NewAccount): Account {
    const twin = this.listAccounts().find((a) => a.id !== id && a.family === family && a.home === home)
    if (twin) throw new RequestError('invalid', `This account was already added as "${twin.label}"`)
    const kind = budget === undefined ? 'login' : 'key'
    this.#db
      .insert(accounts)
      .values({
        ...{ id, family, label, home, kind, budget: budget ?? null },
        ...{ keyHint: keyHint ?? null, createdAt: Date.now() },
      })
      .onConflictDoNothing()
      .run()
    return this.#accountChanged(id)
  }

  /** After the key of an account was replaced. */
  setKeyHint(id: string, keyHint: string): void {
    this.#db.update(accounts).set({ keyHint }).where(eq(accounts.id, id)).run()
    this.#accountChanged(id)
  }

  #accountChanged(id: string): Account {
    const account = this.getAccount(id)
    this.#changed({ kind: 'account', account })
    return account
  }

  getAccount(id: string): Account {
    return this.#withSpent(found('account', id, this.#db.select().from(accounts).where(eq(accounts.id, id)).get()))
  }

  /** An account that can still be used, not one that was removed. */
  usableAccount(id: string): Account {
    const account = this.getAccount(id)
    if (account.removedAt) throw new RequestError('invalid', `"${account.label}" was removed`)
    return account
  }

  /**
   * An account that something new may start on. One that the user has paused only `byHand`, when the user chose it
   * themselves: neither Vecdo nor an agent ever starts on it.
   */
  startableAccount(id: string, byHand = false): Account {
    const account = this.usableAccount(id)
    if (!byHand && isPaused(account))
      throw new RequestError(
        'busy',
        `"${account.label}" is paused, so nothing starts on it by itself. You can still choose it by hand, or another one.`,
      )
    return account
  }

  /** Pauses an account, also from a time to come, or resumes it with `null`. */
  pauseAccount(id: string, pause: Pause | null, now = Date.now()): Account {
    const account = this.usableAccount(id)
    if (pause && pause.from < now - LATE_MS)
      throw new RequestError('invalid', 'That time has passed already. Pause it now, or at a time still to come.')
    if (pause?.until && pause.until <= Math.max(pause.from, now))
      throw new RequestError('invalid', 'A pause has to end after it starts, and later than now')
    if (!pause) return this.#setPause(id, null)
    const from = Math.max(pause.from, now)
    const set = { ...pause, from, stop: pause.stop ?? from > now }
    return this.#setPause(id, followReset(set, weekResetsAt(account, now), now))
  }

  /** What the pause of an account still has to do, see `Pause.stop`. */
  setPauseStop(id: string, stop: boolean): Account {
    const { pause } = this.getAccount(id)
    return pause ? this.#setPause(id, { ...pause, stop }) : this.getAccount(id)
  }

  #setPause(id: string, pause: Pause | null): Account {
    this.#db.update(accounts).set({ pause }).where(eq(accounts.id, id)).run()
    return this.#accountChanged(id)
  }

  #withSpent(account: typeof accounts.$inferSelect): Account {
    if (account.kind === 'login') return { ...account, spent: 0 }
    const month = monthStart()
    const total = this.#db
      .select({ usd: sum(costs.usd).mapWith(Number) })
      .from(costs)
      .where(and(eq(costs.accountId, account.id), gte(costs.at, month)))
      .get()
    // What was told of another month or another budget says nothing of this one.
    const told = account.budgetTold
    const budgetTold = told?.month === month && told.budget === account.budget ? told : null
    return { ...account, spent: total?.usd ?? 0, budgetTold }
  }

  /**
   * Whether the user is to be told of the budget of a key now, and keeps that they were: that 80% of it is spent, or that
   * it is used up, which `isUsed` says before the last of it is spent. Each once in a month, also after a restart. `null`:
   * nothing new.
   */
  tellBudget(id: string, isUsed = false): BudgetTold | null {
    const account = this.getAccount(id)
    const { kind, budget, spent, budgetTold } = account
    if (kind !== 'key' || budget === null) return null
    const part = isUsed || budgetLeft(account) === 0 ? 100 : spent >= budget * 0.8 ? 80 : null
    if (part === null || (budgetTold && budgetTold.part >= part)) return null
    const told: BudgetTold = { part, at: Date.now(), month: monthStart(), budget }
    this.#db.update(accounts).set({ budgetTold: told }).where(eq(accounts.id, id)).run()
    this.#accountChanged(id)
    return told
  }

  /**
   * The answer of a check. One that ends after the account was removed changes nothing, so it does not come back. The
   * first one that is signed in says who the account is; later ones never change that, so that another login in the
   * terminal does not quietly become this account. `taken`: the user chose this login, by a sign-in through Vecdo or by
   * taking over the terminal's, so it is who the account is from now on.
   */
  saveAccountInfo(id: string, info: AccountInfo, taken = false): Account {
    const usable = and(eq(accounts.id, id), isNull(accounts.removedAt))
    const before = this.getAccount(id)
    const email = info.signedIn && info.email && (taken || !before.email) ? info.email : before.email
    // Not the limits of someone else, after the terminal signed in with another login.
    const own = !email || !info.email || info.email === email
    const same = before.info?.signedIn === true && before.info.email === info.email
    const kept = withKnownLimits(info, same ? before.info : null, before.checkedAt)
    // A pause that was chosen as a time before the reset of the week moves with it.
    const pause = before.pause && own ? followReset(before.pause, weekResetsAt({ info: kept })) : before.pause
    const { changes } = this.#db
      .update(accounts)
      .set({ info: kept, email, checkedAt: Date.now(), pause })
      .where(usable)
      .run()
    if (changes > 0 && info.signedIn && own && info.limits.length > 0) this.#noteLimits(id, kept.limits)
    return changes > 0 ? this.#accountChanged(id) : this.getAccount(id)
  }

  /**
   * How full the limits of every model are, as the provider said beside an answer to an agent of this login: what is
   * known is as new as that answer, without a question to the provider. Whether it fits what was known: not when a limit
   * resets at another time, like after the terminal signed in with another login, which only a check can tell. A limit that
   * no check has named is left out, because the list of them is the one of the checks.
   */
  sayLimits(id: string, said: readonly SaidLimit[], now = Date.now()): boolean {
    const account = this.getAccount(id)
    const { info } = account
    if (account.kind !== 'login' || account.removedAt !== null || !info?.signedIn || info.limitsAt == null) return true
    if (loginChanged(account)) return true
    let news = false
    const noted: LimitWindow[] = []
    for (const window of info.limits) {
      const found = window.model === null ? said.find(({ period }) => period === window.period) : undefined
      if (!found) continue
      const isOver = window.resetsAt === null || window.resetsAt <= now
      const isSame = window.resetsAt !== null && Math.abs((found.resetsAt ?? 0) - window.resetsAt) <= SAME_RESET_MS
      if (!isOver && !isSame) return false
      const { usedPercent } = found
      // Every task says it after many of its answers, and each word of it is drawn in every window.
      const isNews = !isSame || Math.abs(usedPercent - window.usedPercent) >= 0.1
      if (!isNews && now - (saidAt(window, info.limitsAt) ?? 0) < SAID_AGAIN_MS) continue
      news = true
      if (!isSame || Math.abs(usedPercent - window.usedPercent) >= 0.5) noted.push({ ...window, ...found })
    }
    if (!news) return true
    const limits = info.limits.map((window) => {
      const found = window.model === null ? said.find(({ period }) => period === window.period) : undefined
      return found ? { ...window, usedPercent: found.usedPercent, resetsAt: found.resetsAt, at: now } : window
    })
    const kept = { ...info, limits }
    const pause = account.pause ? followReset(account.pause, weekResetsAt({ info: kept })) : account.pause
    this.#db.update(accounts).set({ info: kept, pause }).where(eq(accounts.id, id)).run()
    this.#noteLimits(id, noted, now)
    this.#accountChanged(id)
    return true
  }

  /** A check that failed as a whole: what is left is as old as before, and now it is known why. */
  limitsUnsaid(id: string, problem: LimitsProblem): void {
    const { info, kind } = this.getAccount(id)
    if (kind !== 'login' || !info?.signedIn) return
    const limitsProblem = { ...problem, since: info.limitsProblem?.since ?? problem.since }
    this.#db
      .update(accounts)
      .set({ info: { ...info, limitsProblem } })
      .where(eq(accounts.id, id))
      .run()
    this.#accountChanged(id)
  }

  /** Keeps what a check said about each limit, when it is not what the one before said. */
  #noteLimits(accountId: string, limits: LimitWindow[], now = Date.now()): void {
    for (const window of limits) {
      const same = and(
        eq(limitChecks.accountId, accountId),
        eq(limitChecks.period, window.period),
        window.model === null ? isNull(limitChecks.model) : eq(limitChecks.model, window.model),
      )
      const last = this.#db.select().from(limitChecks).where(same).orderBy(desc(limitChecks.at)).limit(1).get()
      if (last && last.usedPercent === window.usedPercent && last.resetsAt === window.resetsAt) continue
      const { period, model, usedPercent, resetsAt, minutes } = window
      this.#db.insert(limitChecks).values({ accountId, at: now, period, model, usedPercent, resetsAt, minutes }).run()
    }
    if (now - this.#prunedChecks < DAY_MS) return
    this.#prunedChecks = now
    this.#db
      .delete(limitChecks)
      .where(lt(limitChecks.at, now - LIMIT_CHECKS_MS))
      .run()
  }

  /**
   * What the checks of an account said about its limits since the longest of those that run now began, oldest first.
   * Without a known length, of the last 8 days.
   */
  limitHistory(accountId: string, now = Date.now()): LimitCheck[] {
    const starts = (this.getAccount(accountId).info?.limits ?? []).flatMap(({ resetsAt, minutes }) =>
      resetsAt !== null && minutes !== null && resetsAt > now ? [resetsAt - minutes * 60_000] : [],
    )
    const since = starts.length > 0 ? Math.min(...starts) : now - 8 * DAY_MS
    return this.#db
      .select()
      .from(limitChecks)
      .where(and(eq(limitChecks.accountId, accountId), gte(limitChecks.at, since)))
      .orderBy(asc(limitChecks.at))
      .all()
      .map(({ at, period, model, usedPercent, resetsAt, minutes }) => ({
        ...{ at, period, model, usedPercent, resetsAt },
        minutes,
      }))
  }

  /**
   * What an agent used, as its CLI said: in a turn, in a review of it, as the Decider about it, or for a title. `usd`:
   * what it would cost at API prices, `null` when the CLI does not say.
   */
  recordUsage(used: {
    turnId: string
    accountId: string
    model: string
    kind: 'turn' | 'review' | 'decider' | 'title' | 'check'
    tokens: Tokens
    usd: number | null
  }): void {
    const { turnId, accountId, model, kind, tokens, usd } = used
    this.#db
      .insert(usages)
      .values({ ...{ turnId, accountId, model, kind, at: Date.now() }, ...tokens, usd })
      .run()
  }

  /** What agents did between the edges, see `usage.get`. */
  usage({ edges, accountId, columns }: Params<'usage.get'>, now = Date.now()): Usage {
    const from = edges[0] ?? 0
    const to = edges.at(-1) ?? 0
    const place = { workspaceId: workspaces.id, projectId: workspaces.projectId }
    const started = and(gte(turns.createdAt, from), lt(turns.createdAt, to))
    const found = this.#db
      .select({ turn: turns, ...place })
      .from(turns)
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(started)
      .all()
    const byTurn = new Map<string, UsageTurn>()
    for (const { turn, workspaceId, projectId } of found) {
      byTurn.set(turn.id, {
        ...{ workspaceId, projectId, accountId: turn.accountId, model: turn.model, createdAt: turn.createdAt },
        ...{ endedAt: turn.endedAt, waits: [], checks: 0, reviews: [] },
      })
    }
    const asked = this.#db
      .select({ turnId: decisions.turnId, from: decisions.createdAt, to: decisions.answeredAt })
      .from(decisions)
      .innerJoin(turns, eq(decisions.turnId, turns.id))
      .where(started)
      .all()
    for (const { turnId, from: asking, to: answered } of asked)
      byTurn.get(turnId)?.waits.push({ from: asking, to: answered })
    // Reviews and checks, found by the beginning of their events, which is faster than reading each one.
    const ran = this.#db
      .select({ turnId: events.turnId, at: events.at, event: events.event })
      .from(events)
      .innerJoin(turns, eq(events.turnId, turns.id))
      .where(
        and(started, or(sql`${events.event} like '{"type":"review.%'`, sql`${events.event} like '{"type":"check.%'`)),
      )
      .orderBy(asc(events.turnId), asc(events.seq))
      .all()
    const waitsToCheck = new Map<string, UsageTurn['waits'][number]>()
    for (const { turnId, at, event } of ran) {
      const turn = byTurn.get(turnId)
      if (!turn) continue
      if (event.type === 'check.finished') turn.checks += Math.max(0, event.seconds) * 1000
      // The time that the checks waited for their turn is no work either. It ends with the first that starts.
      if (event.type === 'check.waiting' && !waitsToCheck.has(turnId)) {
        const wait: UsageTurn['waits'][number] = { from: at, to: null }
        waitsToCheck.set(turnId, wait)
        turn.waits.push(wait)
      }
      if (event.type === 'check.started') {
        const wait = waitsToCheck.get(turnId)
        if (wait) wait.to = at
        waitsToCheck.delete(turnId)
      }
      if (event.type === 'review.started') {
        turn.reviews.push({ accountId: event.accountId, model: event.model, from: at, to: null })
      }
      const review = turn.reviews.at(-1)
      if (event.type === 'review.finished' && review && review.to === null) review.to = at
    }
    const decider = this.#db
      .select({ run: deciderRuns, ...place })
      .from(deciderRuns)
      .innerJoin(chats, eq(deciderRuns.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(gte(deciderRuns.createdAt, from), lt(deciderRuns.createdAt, to)))
      .all()
      .filter(({ run }) => run.status !== 'skipped')
      .map(({ run, workspaceId, projectId }) => ({
        ...{ workspaceId, projectId, accountId: run.accountId, model: run.model, from: run.createdAt },
        to: run.decidedAt ?? (run.status === 'thinking' ? now : null),
      }))
    const said = this.#db
      .select({ used: usages, ...place })
      .from(usages)
      .innerJoin(turns, eq(usages.turnId, turns.id))
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(gte(usages.at, from), lt(usages.at, to)))
      .all()
      .map(({ used, workspaceId, projectId }) => ({
        ...{ workspaceId, projectId, accountId: used.accountId, model: used.model, at: used.at, usd: used.usd },
        tokens: { input: used.input, cacheRead: used.cacheRead, cacheWrite: used.cacheWrite, output: used.output },
      }))
    const charged = this.#db
      .select({ cost: costs, model: turns.model, ...place })
      .from(costs)
      .innerJoin(turns, eq(costs.turnId, turns.id))
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(gte(costs.at, from), lt(costs.at, to)))
      .all()
      .map(({ cost, model, workspaceId, projectId }) => ({
        ...{ workspaceId, projectId, model },
        ...{ accountId: cost.accountId, at: cost.at, usd: cost.usd },
      }))
    const known = this.#db.select().from(accounts).all()
    const titles = new Map<string, string>()
    for (const chat of this.#db.select().from(chats).orderBy(desc(chats.createdAt)).all()) {
      titles.set(chat.workspaceId, chat.title) // the oldest chat of a task comes last and stays
    }
    return countUsage({
      ...{ edges, columns, now, tasks: titles, turns: [...byTurn.values()], decider, said, charged },
      accounts: new Map(
        known.map(({ id, label, family, kind }): [string, UsageAccount] => [id, { id, label, family, kind }]),
      ),
      projects: new Map(
        this.#db
          .select()
          .from(projects)
          .all()
          .map(({ id, name, git, computer }) => [id, { name, git, computer }]),
      ),
      only: accountId ?? null,
    })
  }

  /** What the user has allowed a task to spend with a key, in US dollars, and what it has spent with it. */
  taskSpending(chatId: string, accountId: string): { allowed: number; spent: number } {
    const allowed = this.#db
      .select({ usd: sum(keyAllowances.usd) })
      .from(keyAllowances)
      .where(and(eq(keyAllowances.chatId, chatId), eq(keyAllowances.accountId, accountId)))
      .get()
    const spent = this.#db
      .select({ usd: sum(costs.usd) })
      .from(costs)
      .innerJoin(turns, eq(costs.turnId, turns.id))
      .where(and(eq(turns.chatId, chatId), eq(costs.accountId, accountId)))
      .get()
    return { allowed: Number(allowed?.usd ?? 0), spent: Number(spent?.usd ?? 0) }
  }

  /** What the last steps of a chat with a key and a model cost, the newest first, in US dollars. */
  lastCosts(accountId: string, model: string, chatId: string, most: number): number[] {
    return this.#db
      .select({ usd: costs.usd })
      .from(costs)
      .innerJoin(turns, eq(costs.turnId, turns.id))
      .where(and(eq(costs.accountId, accountId), eq(turns.chatId, chatId), eq(turns.model, model)))
      .orderBy(desc(costs.at), desc(sql`${costs}.rowid`))
      .limit(most)
      .all()
      .map(({ usd }) => usd)
  }

  /** What the first step of a chat with a key and a model cost, of the chats that began last with them. */
  firstCosts(accountId: string, model: string, most: number): number[] {
    const at = min(costs.at)
    return (
      this.#db
        // Of a group SQLite gives the other columns from the row with the smallest time.
        .select({ usd: costs.usd, at })
        .from(costs)
        .innerJoin(turns, eq(costs.turnId, turns.id))
        .where(and(eq(costs.accountId, accountId), eq(turns.model, model)))
        .groupBy(turns.chatId)
        .orderBy(desc(at))
        .limit(most)
        .all()
        .map(({ usd }) => usd)
    )
  }

  /** Whether the log says already that a chat spends with a key in this month. */
  saysSpending(chatId: string, accountId: string): boolean {
    const wanted = [eq(passed.chatId, chatId), eq(passed.accountId, accountId), eq(passed.by, 'budget')]
    const row = this.#db.select({ id: passed.id }).from(passed)
    return row.where(and(...wanted, gte(passed.at, monthStart()))).get() !== undefined
  }

  /** What was spent with each key between two times, in US dollars, and when last. */
  spentBetween(from: number, to: number): { accountId: string; usd: number; at: number }[] {
    return this.#db
      .select({ accountId: costs.accountId, usd: sum(costs.usd), at: max(costs.at) })
      .from(costs)
      .where(and(gte(costs.at, from), lte(costs.at, to)))
      .groupBy(costs.accountId)
      .all()
      .map(({ accountId, usd, at }) => ({ accountId, usd: Number(usd ?? 0), at: at ?? from }))
  }

  /** The answer to a `spend` decision: the task may spend this much more with the key. */
  allowSpending({ id, chatId, accountId, usd }: { id: string; chatId: string; accountId: string; usd: number }): void {
    this.#db
      .insert(keyAllowances)
      .values({ id, chatId, accountId, usd, createdAt: Date.now() })
      .onConflictDoNothing()
      .run()
  }

  setBudget(id: string, budget: number): void {
    this.#db.update(accounts).set({ budget }).where(eq(accounts.id, id)).run()
    this.#accountChanged(id)
  }

  /** A login started a turn: it is the last used of its agent now, with this model and effort. */
  noteUse({ id: accountId, family, kind }: Account, model: string, effort: Effort | null): void {
    if (kind !== 'login') return
    const { lastUsed } = this.getSettings()
    this.changeSettings({ lastUsed: { ...lastUsed, [family]: { accountId, model, effort, at: Date.now() } } })
  }

  /** Those that were removed only with `removed`. */
  listAccounts({ removed = false } = {}): Account[] {
    const rows = this.#db
      .select()
      .from(accounts)
      .where(removed ? undefined : isNull(accounts.removedAt))
      .orderBy(asc(accounts.createdAt))
      .all()
    return rows.map((account) => this.#withSpent(account))
  }

  renameAccount(id: string, label: string): Account {
    this.usableAccount(id)
    this.#db.update(accounts).set({ label }).where(eq(accounts.id, id)).run()
    return this.#accountChanged(id)
  }

  /** The folder of the login, after it got one of its own. */
  moveAccount(id: string, home: string): Account {
    this.usableAccount(id)
    this.#db.update(accounts).set({ home }).where(eq(accounts.id, id)).run()
    return this.#accountChanged(id)
  }

  /** The conversations of a CLI that an account has the newest version of. */
  sessionsOf(accountId: string, family: Family): string[] {
    return this.#db
      .select({ sessionId: nativeSessions.sessionId })
      .from(nativeSessions)
      .where(and(eq(nativeSessions.accountId, accountId), eq(nativeSessions.family, family)))
      .all()
      .map(({ sessionId }) => sessionId)
  }

  /** Only marks it, because turns, costs and decisions keep referring to it. */
  removeAccount(id: string): void {
    this.#db.update(accounts).set({ removedAt: Date.now() }).where(eq(accounts.id, id)).run()
    this.#changed({ kind: 'removed', what: 'account', id })
  }

  /**
   * Adds a folder once: adding it again returns the project it already is. One that Vecdo had forgotten comes back
   * without its tasks and as a new one: nothing that the user had set for it counts any more, like Full access, commands
   * that are always allowed, checks, linked repositories, what becomes of its documents or what the Decider and Vecdo Bot
   * learned there. Only its rules and its memory do, which are files that stay (`context.ts`), and that they left it out
   * of Full access for every project. One that was hidden shows again, since the user asked for it.
   */
  addProject(
    project: Omit<Project, 'createdAt' | 'usedAt' | 'repositories' | 'hiddenAt' | 'access' | 'computer' | 'docs'> &
      Partial<Pick<Project, 'computer'>>,
  ): Project {
    this.#db
      .insert(projects)
      .values({ ...project, createdAt: Date.now() })
      .onConflictDoNothing()
      .run()
    const forgotten = this.#forgotten(project.path)
    if (forgotten) {
      const { name, git, branch, computer = false } = project
      const anew = { access: 'guarded' as const, checks: null, ci: null, repositories: [], usedAt: null }
      this.#db
        .update(projects)
        .set({ name, git, branch, computer, ...anew })
        .where(eq(projects.id, forgotten.id))
        .run()
      this.removeGranted(accessSubject(forgotten.id).what)
      for (const { id } of this.listAllowed(forgotten.id, true)) this.removeAllowed(id)
      this.#keepOfChat(DOCS_OF, forgotten.id, null)
      this.#db.delete(learned).where(eq(learned.projectId, forgotten.id)).run()
      this.#db
        .update(deciderLessons)
        .set({ removedAt: Date.now() })
        .where(and(eq(deciderLessons.projectId, forgotten.id), isNull(deciderLessons.removedAt)))
        .run()
    }
    this.#db
      .update(projects)
      .set({ removedAt: null, hiddenAt: null })
      .where(and(eq(projects.path, project.path), or(isNotNull(projects.removedAt), isNotNull(projects.hiddenAt))))
      .run()
    const added = this.#provenProject(
      found('project', project.path, this.#projects(eq(projects.path, project.path)).get()),
    )
    this.#changed({ kind: 'project', project: added })
    return added
  }

  #forgotten(path: string): { id: string } | undefined {
    return this.#db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.path, path), isNotNull(projects.removedAt)))
      .get()
  }

  /** Whether a folder was a project that the user removed, see `addProject`. */
  wasProject(path: string): boolean {
    return this.#forgotten(path) !== undefined
  }

  /**
   * Until when Vecdo Bot leads a folder from the moment it becomes a project, because the user handed over everything,
   * which is every project that is added later too. `null` when it does not, also for one that comes back with its id
   * as a project that they took back since (`addProject`).
   */
  leadsFrom(path: string): { until: number | null } | null {
    const everything = this.handedEverything()
    if (!everything) return null
    const before = this.#forgotten(path)
    return before && everything.kept.includes(before.id) ? null : { until: everything.until }
  }

  /**
   * How freely agents work in a folder from the moment it becomes a project: with Full access where the user gave that to
   * every project, but for one that comes back and that they had left out of it (`addProject`).
   */
  accessFrom(path: string): { access: ProjectAccess; isLeftOut: boolean } {
    if (!this.#isFullForAll()) return { access: 'guarded', isLeftOut: false }
    const before = this.#db
      .select({ keptGuarded: projects.keptGuarded })
      .from(projects)
      .where(and(eq(projects.path, path), isNotNull(projects.removedAt)))
      .get()
    return before?.keptGuarded ? { access: 'guarded', isLeftOut: true } : { access: 'full', isLeftOut: false }
  }

  getProject(id: string): Project {
    return this.#provenProject(found('project', id, this.#projects(eq(projects.id, id)).get()))
  }

  listProjects(): Project[] {
    const all = this.#isFullForAll()
    return this.#projects()
      .orderBy(asc(projects.createdAt))
      .all()
      .map((project) => this.#provenProject(project, Date.now(), all))
  }

  /**
   * Full access counts only as a device of the user granted it, to this project or to every one but This computer and
   * those that they left out: else the project is in the guard. The same for one that is handed to Vecdo Bot, until its
   * time is over, and for full permission.
   */
  #provenProject(project: Project, now = Date.now(), all = this.#isFullForAll()): Project {
    const isOpen =
      (all && !project.computer && !project.keptGuarded) ||
      (project.access === 'full' && this.isGranted(accessSubject(project.id)))
    const access: ProjectAccess = isOpen ? 'full' : 'guarded'
    const isHanded = !project.handedAt || this.#isProjectHanded(project, now)
    const fullPermission = this.#provenPermission(project)
    const docs = this.docsOf(project.id)
    return { ...project, access, ...(isHanded ? {} : { handedAt: null, handedUntil: null }), fullPermission, docs }
  }

  /**
   * What a project says itself about full permission. Off counts as it is, because it grants nothing. On counts only with
   * the signature of a device. A row that says neither is as in the settings, unless what a device signed last turned it
   * off here.
   */
  #provenPermission({ id, fullPermission = null }: Pick<Project, 'id' | 'fullPermission'>): boolean | null {
    if (fullPermission === false) return false
    if (fullPermission && this.isGranted(fullPermissionSubject(id, true))) return true
    const off = fullPermissionSubject(id, false)
    return this.findGranted(off.what)?.value === off.value ? false : null
  }

  /** The projects that have Full access in their row, also where no device granted it. */
  storedFullAccess(): Pick<Project, 'id' | 'name'>[] {
    return this.#projects(eq(projects.access, 'full'))
      .all()
      .map(({ id, name }) => ({ id, name }))
  }

  /** The projects in whose row full permission is on, the same. */
  storedFullPermission(): Pick<Project, 'id' | 'name'>[] {
    return this.#projects(eq(projects.fullPermission, true))
      .all()
      .map(({ id, name }) => ({ id, name }))
  }

  /** The projects Vecdo knows, without those it has forgotten. */
  #projects(where?: SQL) {
    const { id, name, path, git, branch, usedAt, createdAt, repositories, hiddenAt, access, computer } = projects
    const { handedAt, handedUntil, fullPermission, keptGuarded } = projects
    return this.#db
      .select({
        ...{ id, name, path, git, branch, usedAt, createdAt, repositories, hiddenAt, access, computer },
        ...{ handedAt, handedUntil, fullPermission, keptGuarded },
      })
      .from(projects)
      .where(and(isNull(projects.removedAt), where))
  }

  /**
   * How freely the agents of a project work. The guard counts more than Full access for every project (`fullAccess`).
   * While every project has that, one that comes back in has it as the others do: nothing of its own, which would stay
   * once it is turned off, where nobody expects it.
   */
  setProjectAccess(id: string, access: ProjectAccess): Project {
    const { computer } = this.getProject(id)
    const asAll = access === 'full' && !computer && this.#isFullForAll()
    const row = { ...(asAll ? {} : { access }), keptGuarded: access !== 'full' }
    const now = this.#db.update(projects).set(row).where(eq(projects.id, id)).returning().get()
    // What granted Full access grants nothing once it was taken back, nor where the project has none of its own.
    if (now?.access !== 'full') this.removeGranted(accessSubject(id).what)
    return this.#projectChanged(id)
  }

  /** Full permission in one project: on, off, or with `null` as in the settings. */
  setFullPermission(id: string, on: boolean | null): Project {
    this.getProject(id)
    this.#db.update(projects).set({ fullPermission: on }).where(eq(projects.id, id)).run()
    // What a device signed before counts no more once it was turned off without a signature (levels.ts).
    const subject = fullPermissionSubject(id, on)
    if (!this.isGranted(subject)) this.removeGranted(subject.what)
    return this.#projectChanged(id)
  }

  /**
   * Whether the agent of a chat works with full permission now, as the owner decided on 2026-12-25: nothing that it does
   * waits for a permission of the user (full-permission.ts). The one place that says so, asked at each permission, so that
   * turning it on or off counts at once. Never the chat of Vecdo Bot, which has no permissions. An automation that the
   * user made with "Ask first" keeps asking in the tasks of its runs, and in those that they split off: what the user
   * said of that one thing counts before what they said of all. `there`: whether it would, once its task is in that
   * project (moves.ts).
   */
  fullPermissionIn(chatId: string, there?: Project): boolean {
    const task = this.#taskOf(chatId)
    if (!task || chatId === this.getBot().chatId || this.#asksFirst(task)) return false
    const [settings, project] = [this.getSettings(), there ?? this.getProject(task.projectId)]
    // What waited there for a yes when an app turned it on by itself is asked as before, until they said something.
    if (project.fullPermission !== true && settings.fullPermissionBegan?.asks.includes(chatId)) return false
    return hasFullPermission(settings, project)
  }

  /**
   * Whether what only the user decides is left out in the task of a chat, and not put on a list of theirs. So it is with
   * full permission there, and so it is everywhere while it is on in the settings, as they asked on 2026-12-27: also in a
   * task that asks first of its own, like a run of an automation with "Ask first" while everything is handed over. This
   * says only where it is written down. It lets nothing go, and such a task asks again once they are asked.
   */
  leavesOut(chatId: string): boolean {
    return this.getSettings().fullPermission === true || this.fullPermissionIn(chatId)
  }

  #taskOf(chatId: string): Workspace | undefined {
    const chat = this.#db.select({ workspaceId: chats.workspaceId }).from(chats).where(eq(chats.id, chatId)).get()
    return chat && this.findWorkspace(chat.workspaceId)
  }

  /** Whether a task is of an automation with "Ask first", itself or as one that a run of it split off. */
  #asksFirst(task: Workspace): boolean {
    const seen = new Set<string>()
    for (let at: Workspace | undefined = task; at && !seen.has(at.id); ) {
      seen.add(at.id)
      // Also of one that was removed since: what the user chose for it still counts for its runs.
      const mode = at.automationId
        ? this.#db.select({ mode: automations.mode }).from(automations).where(eq(automations.id, at.automationId)).get()
        : undefined
      if (mode?.mode === 'ask') return true
      at = at.leadChatId ? this.#taskOf(at.leadChatId) : undefined
    }
    return false
  }

  /**
   * Whether no permission waits for the user in the task of a chat now: it works with full permission, or they handed
   * over everything (`withoutAsking`). What only they decide is set aside for them there. Not while the task pauses: then
   * it is asked as always, and kept for them. Questions of an agent about its work are no permissions.
   */
  setsAside(chatId: string, now = Date.now()): boolean {
    return this.withoutAsking(chatId, now) || (!this.held(chatId) && this.fullPermissionIn(chatId))
  }

  /** Leaves a project out of the sidebar, or shows it again. */
  hideProject(id: string, hidden: boolean): Project {
    const { hiddenAt } = this.getProject(id)
    if (hidden === (hiddenAt !== null)) return this.getProject(id)
    this.#db
      .update(projects)
      .set({ hiddenAt: hidden ? Date.now() : null })
      .where(eq(projects.id, id))
      .run()
    return this.#projectChanged(id)
  }

  /** Vecdo forgets a project, whose tasks are deleted already. The row stays for what they cost. */
  removeProject(id: string): void {
    this.getProject(id)
    this.removeGranted(handedProjectSubject(id).what)
    // What Vecdo Bot learned there goes too: a project that is added again begins anew.
    this.#db.delete(learned).where(eq(learned.projectId, id)).run()
    // Its automations would only fail from now on. The tasks of their runs went with the project.
    for (const automation of this.listAutomations().filter(({ projectId }) => projectId === id))
      this.removeAutomation(automation.id)
    // Last, so that the project is still there to be removed again when the engine ends in between.
    const row = { removedAt: Date.now(), handedAt: null, handedUntil: null }
    this.#db.update(projects).set(row).where(eq(projects.id, id)).run()
    this.#changed({ kind: 'removed', what: 'project', id })
  }

  /** The other repositories of the same product. Clients hear about the change. */
  renameProject(id: string, name: string): Project {
    this.getProject(id)
    this.#db.update(projects).set({ name }).where(eq(projects.id, id)).run()
    return this.#projectChanged(id)
  }

  setRepositories(id: string, repositories: string[]): Project {
    this.getProject(id)
    this.#db.update(projects).set({ repositories }).where(eq(projects.id, id)).run()
    return this.#projectChanged(id)
  }

  /** The branch the folder of a project is on now. Clients hear about it when it is another one. */
  setProjectBranch(id: string, branch: string | null): Project {
    const before = this.getProject(id)
    if (before.branch === branch) return before
    this.#db.update(projects).set({ branch }).where(eq(projects.id, id)).run()
    return this.#projectChanged(id)
  }

  /** Everyday of before is This computer now, with its folder, tasks and notes. */
  becomeComputer(id: string): Project {
    this.#db.update(projects).set({ computer: true, name: 'This computer' }).where(eq(projects.id, id)).run()
    return this.#projectChanged(id)
  }

  /** A folder without git has one of its own now. Its tasks of before stay copies. */
  connectGit(id: string, branch: string | null): Project {
    this.#db.update(projects).set({ git: true, branch }).where(eq(projects.id, id)).run()
    return this.#projectChanged(id)
  }

  /** The chats of a project that work or wait for the user now. */
  busyChats(projectId: string): Chat[] {
    const ids = new Set(this.listWorkspaces(projectId).map(({ id }) => id))
    return this.listChats().filter(
      ({ workspaceId, status }) => ids.has(workspaceId) && ['running', 'waiting'].includes(status),
    )
  }

  /** A task of the project was made or got a message, for "Recent". Not from Vecdo Bot, see `addWorkspace`. */
  #projectUsed(id: string): void {
    this.#db.update(projects).set({ usedAt: Date.now() }).where(eq(projects.id, id)).run()
    this.#projectChanged(id)
  }

  #projectChanged(id: string): Project {
    const project = this.getProject(id)
    this.#changed({ kind: 'project', project })
    return project
  }

  /** What the user has set for the project, `null` when nothing is set. */
  getChecks(projectId: string): Check[] | null {
    const row = this.#db.select({ checks: projects.checks }).from(projects).where(eq(projects.id, projectId)).get()
    return found('project', projectId, row).checks
  }

  setChecks(projectId: string, checks: Check[] | null): void {
    this.getProject(projectId)
    this.#db.update(projects).set({ checks }).where(eq(projects.id, projectId)).run()
  }

  /** The CI on this computer that the user has set for the project, `null` when nothing is set. */
  getCi(projectId: string): CiCommand[] | null {
    const row = this.#db.select({ ci: projects.ci }).from(projects).where(eq(projects.id, projectId)).get()
    return found('project', projectId, row).ci
  }

  setCi(projectId: string, ci: CiCommand[] | null): void {
    this.getProject(projectId)
    this.#db.update(projects).set({ ci }).where(eq(projects.id, projectId)).run()
  }

  addWorkspace(
    workspace: Omit<
      Workspace,
      | 'createdAt'
      | 'repositories'
      | 'leadChatId'
      | 'handedAt'
      | 'handedUntil'
      | 'keptAt'
      | 'manager'
      | 'automationId'
      | 'archivedAt'
      | 'hiddenAt'
      | 'hiddenNeeds'
    > & {
      leadChatId?: string | null
    },
  ): Workspace {
    const main = workspace.leadChatId ? this.taskOf(workspace.leadChatId) : undefined
    const row = {
      ...{ ...workspace, repositories: [], leadChatId: workspace.leadChatId ?? null, automationId: null },
      ...{ handedAt: null, handedUntil: null, keptAt: null, manager: null, createdAt: Date.now(), archivedAt: null },
      // What a hidden main chat splits off would else come up by itself, without what it belongs to.
      hiddenAt: main ? (this.findWorkspace(main)?.hiddenAt ?? null) : null,
      hiddenNeeds: false,
    }
    this.#db.insert(workspaces).values(row).run()
    // As it is read from now on, also by who makes it once more: its name is in plain words from the first moment.
    const made = this.getWorkspace(row.id)
    this.#changed({ kind: 'workspace', workspace: made })
    // Not for Vecdo Bot, its chat and the tasks that it starts: "Recent" is where the user works, and what a new
    // conversation begins with.
    const bot = this.getBot()
    const byBot = row.id === bot.workspaceId || (row.leadChatId !== null && row.leadChatId === bot.chatId)
    if (!byBot) this.#projectUsed(workspace.projectId)
    return made
  }

  /**
   * A task is in another project from now on, with a folder there (`Workspaces.move`). It goes on without the other
   * repositories of the project that it left and without the branches that it made there.
   */
  moveWorkspace(id: string, to: Pick<Workspace, 'projectId' | 'path' | 'branch' | 'base' | 'copy'>): Workspace {
    this.getWorkspace(id)
    this.#db.transaction((tx) => {
      const { projectId, path, branch, base, copy } = to
      const set = { projectId, path, branch, base, copy, repositories: [] }
      tx.update(workspaces).set(set).where(eq(workspaces.id, id)).run()
      tx.delete(madeBranches).where(eq(madeBranches.workspaceId, id)).run()
      tx.delete(ownBranches).where(eq(ownBranches.workspaceId, id)).run()
    })
    const workspace = this.getWorkspace(id)
    this.#changed({ kind: 'workspace', workspace })
    this.#projectUsed(workspace.projectId)
    return workspace
  }

  /** The conversations of CLIs that a chat has, one for each family. */
  conversationsOf(chatId: string): { family: Family; id: string }[] {
    return this.#db
      .select({ family: nativeSessions.family, id: nativeSessions.sessionId })
      .from(nativeSessions)
      .where(eq(nativeSessions.chatId, chatId))
      .all()
  }

  /** A CLI cannot go on with its conversation of a chat: the next turn begins a new one, from the notes of the task. */
  forgetSession(chatId: string, family: Family): void {
    this.#db
      .delete(nativeSessions)
      .where(and(eq(nativeSessions.chatId, chatId), eq(nativeSessions.family, family)))
      .run()
  }

  /** The moves of the task of a chat to other projects (`task.moved`), the oldest first, each with the turn it follows. */
  movesOf(chatId: string): (Extract<TurnEvent, { type: 'task.moved' }> & { turnId: string })[] {
    return this.#db
      .select({ turnId: events.turnId, event: events.event })
      .from(events)
      .where(and(eq(events.chatId, chatId), isKind('task.moved')))
      .orderBy(asc(events.seq))
      .all()
      .flatMap(({ turnId, event }) => (event.type === 'task.moved' ? [{ ...event, turnId }] : []))
  }

  /** The folders of all tasks there ever were, also of those that were archived or deleted, which keep their names. */
  workspacePaths(): Set<string> {
    return new Set(
      this.#db
        .select({ path: workspaces.path })
        .from(workspaces)
        .all()
        .map(({ path }) => path),
    )
  }

  /** Another repository of the project that a task may change too, with the task's folder of it. Once each. */
  addTaskRepository(id: string, added: TaskRepository): Workspace {
    const { repositories } = this.getWorkspace(id)
    if (repositories.some(({ repository }) => repository === added.repository)) return this.getWorkspace(id)
    this.#db
      .update(workspaces)
      .set({ repositories: [...repositories, added] })
      .where(eq(workspaces.id, id))
      .run()
    const workspace = this.getWorkspace(id)
    this.#changed({ kind: 'workspace', workspace })
    return workspace
  }

  /** The branches that a task made itself in a folder of it (`madeBranches`). */
  madeBranches(workspaceId: string, path: string): string[] {
    return this.#db
      .select({ branch: madeBranches.branch })
      .from(madeBranches)
      .where(and(eq(madeBranches.workspaceId, workspaceId), eq(madeBranches.path, path)))
      .all()
      .map(({ branch }) => branch)
  }

  /** Keeps these as the branches that a task made itself in a folder of it, instead of those before. */
  keepMadeBranches(workspaceId: string, path: string, branches: string[]): void {
    this.#db.transaction((tx) => {
      tx.delete(madeBranches)
        .where(and(eq(madeBranches.workspaceId, workspaceId), eq(madeBranches.path, path)))
        .run()
      for (const branch of new Set(branches)) tx.insert(madeBranches).values({ workspaceId, path, branch }).run()
    })
  }

  /** The branches that the engine saw a task make itself, or all tasks (own-branches.ts). */
  ownBranches(workspaceId?: string): (typeof ownBranches.$inferSelect)[] {
    const whose = workspaceId === undefined ? undefined : eq(ownBranches.workspaceId, workspaceId)
    return this.#db.select().from(ownBranches).where(whose).all()
  }

  /** One of them, since the first turn that had it. */
  addOwnBranch(branch: typeof ownBranches.$inferInsert): void {
    this.#db.insert(ownBranches).values(branch).onConflictDoNothing().run()
  }

  /** Forgets those of a task that are not among these any more. */
  keepOwnBranches(workspaceId: string, there: string[]): void {
    const those = this.ownBranches(workspaceId).filter(({ branch }) => !there.includes(branch))
    for (const { path, branch } of those) {
      const which = [eq(ownBranches.workspaceId, workspaceId), eq(ownBranches.path, path)]
      this.#db
        .delete(ownBranches)
        .where(and(...which, eq(ownBranches.branch, branch)))
        .run()
    }
  }

  /** A task that goes on on another branch. What it started from no longer counts. */
  switchWorkspace(id: string, branch: string): Workspace {
    this.getWorkspace(id)
    this.#db.update(workspaces).set({ branch, base: null }).where(eq(workspaces.id, id)).run()
    const workspace = this.getWorkspace(id)
    this.#changed({ kind: 'workspace', workspace })
    return workspace
  }

  /** Whether a task was deleted. Not one that was never here, like when the database is an older copy of itself. */
  wasDeleted(id: string): boolean {
    const row = this.#db.select({ at: workspaces.deletedAt }).from(workspaces).where(eq(workspaces.id, id)).get()
    return typeof row?.at === 'number'
  }

  findWorkspace(id: string): Workspace | undefined {
    const row = this.#workspaces(eq(workspaces.id, id)).get()
    return row && this.#asGranted(row)
  }

  getWorkspace(id: string): Workspace {
    return found('workspace', id, this.findWorkspace(id))
  }

  listWorkspaces(projectId?: string): Workspace[] {
    return this.#workspaces(projectId ? eq(workspaces.projectId, projectId) : undefined)
      .orderBy(asc(workspaces.createdAt))
      .all()
      .map((row) => this.#asGranted(row))
  }

  /** The tasks that a main chat split off and that are not archived, in the order in which they were made. */
  listMembers(leadChatId: string): Workspace[] {
    return this.#workspaces(and(eq(workspaces.leadChatId, leadChatId), isNull(workspaces.archivedAt)))
      .orderBy(asc(workspaces.createdAt))
      .all()
      .map((row) => this.#asGranted(row))
  }

  #asGranted({ firstTitle, ...row }: Workspace & { firstTitle: string | null }): Workspace {
    const workspace = { ...row, ...calledOf(row.name, firstTitle) }
    return !row.handedAt || this.#isHanded(row, Date.now())
      ? workspace
      : { ...workspace, handedAt: null, handedUntil: null }
  }

  /** The tasks that are not deleted. */
  #workspaces(where?: SQL) {
    const { deletedAt: _, ...columns } = getTableColumns(workspaces)
    return this.#db
      .select({ ...columns, firstTitle: FIRST_TITLE })
      .from(workspaces)
      .where(and(isNull(workspaces.deletedAt), where))
  }

  /**
   * The ids of the files of a task's chats: those of messages, those that agents showed or handed over, and the pictures
   * of the choices of their questions.
   */
  attachmentsOf(workspaceId: string): string[] {
    const ofTask = this.#db.select({ id: chats.id }).from(chats).where(eq(chats.workspaceId, workspaceId))
    const kinds = sql`json_extract(${events.event}, '$.type') in ('turn.started', 'message.added', 'file.shown', 'delivered')`
    const rows = this.#db
      .select({ event: events.event })
      .from(events)
      .where(and(inArray(events.chatId, ofTask), kinds))
      .all()
    const files = rows.flatMap(({ event }) =>
      event.type === 'file.shown'
        ? [event.file.id]
        : event.type === 'delivered'
          ? event.items.flatMap((item) => (item.kind === 'file' ? [item.file.id] : []))
          : event.type === 'turn.started' || event.type === 'message.added'
            ? (event.attachments ?? []).map(({ id }) => id)
            : [],
    )
    const asked = this.#db
      .select({ options: decisions.options })
      .from(decisions)
      .where(inArray(decisions.chatId, ofTask))
      .all()
    const pictures = asked.flatMap(({ options }) => options.flatMap(({ picture }) => (picture ? [picture.id] : [])))
    return [...files, ...pictures]
  }

  /**
   * The files that agents showed or handed over in a chat, which it keeps, each with the whole path of its original, in
   * the order they came: so that a file that has not changed since is not kept again.
   */
  keptOf(chatId: string): { file: Attachment; from: string }[] {
    const kinds = sql`json_extract(${events.event}, '$.type') in ('file.shown', 'delivered')`
    const rows = this.#db
      .select({ event: events.event })
      .from(events)
      .where(and(eq(events.chatId, chatId), kinds))
      .orderBy(asc(events.seq))
      .all()
    return rows.flatMap(({ event }) =>
      event.type === 'file.shown'
        ? event.from
          ? [{ file: event.file, from: event.from }]
          : []
        : event.type === 'delivered'
          ? event.items.flatMap((item) =>
              item.kind === 'file' && item.from ? [{ file: item.file, from: item.from }] : [],
            )
          : [],
    )
  }

  /**
   * The whole paths of what the chats of a task handed over without a copy in the chat: folders, and files too large for
   * one. They are only where they are. With what its main chat handed over, and that one's, which may be in the folder of
   * the task that built it.
   */
  handedOnDiskOf(workspaceId: string): string[] {
    const tasks = new Set<string>()
    for (let id: string | undefined = workspaceId; id && !tasks.has(id); ) {
      tasks.add(id)
      const lead: string | null | undefined = this.findWorkspace(id)?.leadChatId
      id = lead ? this.findChat(lead)?.workspaceId : undefined
    }
    const ofTasks = this.#db
      .select({ id: chats.id })
      .from(chats)
      .where(inArray(chats.workspaceId, [...tasks]))
    const rows = this.#db
      .select({ event: events.event })
      .from(events)
      .where(and(inArray(events.chatId, ofTasks), sql`json_extract(${events.event}, '$.type') = 'delivered'`))
      .all()
    const paths = rows.flatMap(({ event }) =>
      event.type === 'delivered'
        ? event.items.flatMap((item) => (item.kind === 'large' || item.kind === 'folder' ? [item.from] : []))
        : [],
    )
    return [...new Set(paths)]
  }

  /** The whole paths of the folders that the user shared with the messages of a task's chats. */
  sharedFoldersOf(workspaceId: string): string[] {
    const ofTask = this.#db.select({ id: chats.id }).from(chats).where(eq(chats.workspaceId, workspaceId))
    const kinds = sql`json_extract(${events.event}, '$.type') in ('turn.started', 'message.added')`
    const shared = sql`json_extract(${events.event}, '$.folders') is not null`
    const rows = this.#db
      .select({ event: events.event })
      .from(events)
      .where(and(inArray(events.chatId, ofTask), kinds, shared))
      .all()
    const paths = rows.flatMap(({ event }) =>
      event.type === 'turn.started' || event.type === 'message.added'
        ? (event.folders ?? []).map(({ path }) => path)
        : [],
    )
    return [...new Set(paths)]
  }

  /** Vecdo put a task away by itself: what went wrong in it, or what it leaves, the user is told as if it were there. */
  markTidied({ id, archivedAt }: Pick<Workspace, 'id' | 'archivedAt'>): void {
    const { time, tidied } = this.getAway()
    if (!time || archivedAt === null) return
    const still = Object.entries(tidied).filter(([, at]) => at >= time.since)
    this.changeAway({ tidied: { ...Object.fromEntries(still), [id]: archivedAt } })
  }

  /** Archives a task, or brings it back with `null`. One that is put away is no longer handed to Vecdo Bot. */
  archiveWorkspace(id: string, at: number | null): Workspace {
    if (this.getWorkspace(id).handedAt && at !== null) this.setHanded(id, null)
    const changes = { archivedAt: at, ...(at === null ? {} : { manager: null }) }
    this.#db.update(workspaces).set(changes).where(eq(workspaces.id, id)).run()
    if (at !== null) this.#forgetScripts(id)
    const workspace = this.getWorkspace(id)
    this.#changed({ kind: 'workspace', workspace })
    return workspace
  }

  /**
   * Leaves tasks out of the lists, or shows them there again, see `workspace.hide`. The tasks of a main chat have the same
   * time as it, by which they come back with it: one that the user hid by itself before stays hidden then. So no two
   * requests have the same time, however soon one comes after the other, as when an Undo hides them again. `needs`: which
   * of them need the user now, or were stopped by a problem (`TaskStates.heldUp`), which is kept with the time.
   */
  hideWorkspaces(
    ids: readonly string[],
    hidden: boolean,
    needs = (_: readonly string[]): readonly string[] => [],
  ): Workspace[] {
    const { workspaceId: botId } = this.getBot()
    if (hidden && botId && ids.includes(botId))
      throw new RequestError('invalid', 'This is the chat of Vecdo Bot, which is no task.')
    // One that was deleted meanwhile is in no list, and keeps none of the others.
    const given = [...new Set(ids)].flatMap((id) => this.findWorkspace(id) ?? [])
    const all = this.listWorkspaces()
    const places = this.#places()
    const below = Map.groupBy(all, ({ leadChatId }) => leadChatId && places.get(leadChatId))
    const times = new Set(all.map(({ hiddenAt }) => hiddenAt))
    let at = Date.now()
    while (times.has(at)) at++
    const changing = new Set<string>()
    const change = ({ id, hiddenAt = null, archivedAt }: Workspace): void => {
      if (changing.has(id) || archivedAt !== null || (!hidden && hiddenAt === null)) return
      changing.add(id)
      for (const one of below.get(id) ?? [])
        if (one.hiddenAt === hiddenAt || (hidden && one.hiddenAt === null)) change(one)
    }
    given.forEach(change)
    const held = hidden ? needs([...changing]) : []
    this.#db
      .update(workspaces)
      .set({ hiddenAt: hidden ? at : null, hiddenNeeds: inArray(workspaces.id, held) })
      .where(inArray(workspaces.id, [...changing]))
      .run()
    return [...changing].map((id) => {
      const workspace = this.getWorkspace(id)
      this.#changed({ kind: 'workspace', workspace })
      return workspace
    })
  }

  /**
   * Gives tasks back how they were hidden, as an Undo does: each since when it was, by which it comes back with its main
   * chat or stays by itself, and with what the user knew of it then. Nothing goes along with them.
   */
  hideAsBefore(was: readonly WasHidden[]): Workspace[] {
    const { workspaceId: botId } = this.getBot()
    const now = Date.now()
    const changed: string[] = []
    this.#db.transaction((tx) => {
      for (const { workspaceId: id, hiddenAt: at, hiddenNeeds = false } of was) {
        const task = this.findWorkspace(id)
        if (!task || task.archivedAt !== null || id === botId) continue
        // Never later than now: what comes to need the user from now on is always newer.
        const hiddenAt = at && Math.min(at, now)
        const how = { hiddenAt, hiddenNeeds: hiddenAt !== null && hiddenNeeds }
        if ((task.hiddenAt ?? null) === how.hiddenAt && (task.hiddenNeeds ?? false) === how.hiddenNeeds) continue
        tx.update(workspaces).set(how).where(eq(workspaces.id, id)).run()
        changed.push(id)
      }
    })
    return changed.map((id) => {
      const workspace = this.getWorkspace(id)
      this.#changed({ kind: 'workspace', workspace })
      return workspace
    })
  }

  /** The user writes in a task themselves, so it is not what they want out of sight any more. */
  #inUse(id: string): void {
    if (this.getWorkspace(id).hiddenAt) this.hideWorkspaces([id], false)
  }

  /** Adds what the programs of a task did with hosts since the last time (network.ts). */
  addNetwork(workspaceId: string, reached: (Omit<NetworkHost, 'firstAt' | 'lastAt'> & { at: number })[]): void {
    const there = this.#db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).get()
    if (reached.length === 0 || !there) return
    this.#db.transaction((tx) => {
      for (const { host, port, connections, sent, received, refused, at } of reached) {
        tx.insert(networkHosts)
          .values({ workspaceId, host, port, firstAt: at, lastAt: at, connections, sent, received, refused })
          .onConflictDoUpdate({
            target: [networkHosts.workspaceId, networkHosts.host, networkHosts.port],
            set: {
              lastAt: at,
              connections: sql`${networkHosts.connections} + ${connections}`,
              sent: sql`${networkHosts.sent} + ${sent}`,
              received: sql`${networkHosts.received} + ${received}`,
              refused: sql`${networkHosts.refused} + ${refused}`,
            },
          })
          .run()
      }
    })
  }

  /** The hosts that the programs of a task reached, the last one first. */
  listNetwork(workspaceId: string): NetworkHost[] {
    this.getWorkspace(workspaceId)
    return this.#db
      .select({
        ...{ host: networkHosts.host, port: networkHosts.port, firstAt: networkHosts.firstAt },
        ...{ lastAt: networkHosts.lastAt, connections: networkHosts.connections, sent: networkHosts.sent },
        ...{ received: networkHosts.received, refused: networkHosts.refused },
      })
      .from(networkHosts)
      .where(eq(networkHosts.workspaceId, workspaceId))
      .orderBy(desc(networkHosts.lastAt))
      .all()
  }

  /**
   * Deletes a task with its chats: what they said goes, the rows of their turns stay for what they cost, without their
   * words.
   */
  deleteWorkspace(id: string): void {
    this.getWorkspace(id)
    this.removeGranted(handedSubject(id).what)
    this.#forgetScripts(id)
    const ofTask = this.#db.select({ id: chats.id }).from(chats).where(eq(chats.workspaceId, id))
    this.#db.transaction((tx) => {
      tx.update(workspaces).set({ deletedAt: Date.now() }).where(eq(workspaces.id, id)).run()
      tx.delete(events).where(inArray(events.chatId, ofTask)).run()
      tx.delete(networkHosts).where(eq(networkHosts.workspaceId, id)).run()
      tx.delete(passed).where(inArray(passed.chatId, ofTask)).run()
      // Nobody is told any more what waited for its chats.
      tx.delete(wakes).where(inArray(wakes.chatId, ofTask)).run()
      tx.update(turns).set({ text: '', result: null }).where(inArray(turns.chatId, ofTask)).run()
    })
    for (const chat of ofTask.all()) {
      for (const key of OF_CHATS) this.#keepOfChat(key, chat.id, null)
      this.#wroteLast.delete(chat.id)
    }
    this.#changed({ kind: 'removed', what: 'workspace', id })
  }

  /** `titled`: its agent writes no other title, like for the run of an automation, which has the name of it. */
  createChat(
    { id, workspaceId, title }: Params<'chat.create'>,
    continues: FoundChat | null = null,
    titled = false,
  ): Chat {
    const { name } = this.getWorkspace(workspaceId)
    const now = Date.now()
    const row = { id, workspaceId, title, createdAt: now, continues, titledAt: titled ? now : null }
    this.#db.insert(chats).values(row).onConflictDoNothing().run()
    const workspace = this.getWorkspace(workspaceId)
    if (workspace.name !== name) this.#changed({ kind: 'workspace', workspace })
    return this.#chatChanged(id)
  }

  /**
   * Whether the running turn of a chat only waits for the commands of its agent, and since when. What it asks waits for
   * the user only where they are asked: else Vecdo Bot has it first (`asksAtRest`), see `asksPassOn`.
   */
  #restsOf(chatId: string, turnId: string | undefined): Rests | null {
    const known = this.#resting.get(chatId)
    if (!known?.rests || known.turnId !== turnId) return null
    return known.unasked ? { ...known.rests, todo: null } : known.rests
  }

  /** What of these questions waits for the user, in one line: without what they dropped and what is settled. */
  #todoOf(chatId: string, turnId: string, asks: readonly Ask[]): ReturnType<typeof todoOfAsks> {
    const dropped = droppedOf(this, chatId, { turnId, asks: [...asks] })
    return todoOfAsks(asks.filter((_, n) => !dropped.has(n + 1)))
  }

  /**
   * Something of what the last answer of a chat asks waits for the user no more (`settles`, each in its words), which its
   * history says, with why: the user put it away, or the engine saw itself that it is settled (settled-asks.ts). A chat
   * that they have read stays read, because nothing in it is new for them. While its agent only waits for its commands,
   * clients hear what is left of it.
   */
  settles(
    turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>,
    why: string,
    settles: string[],
    over: PullOver[] = [],
  ): void {
    const { chatId } = turn
    const { lastSeq, readSeq } = this.getChat(chatId)
    const text = [why, ...settles.map((one) => `“${one}”`)].join(settles.length === 1 ? ' ' : '\n')
    this.append(turn, { type: 'notice', text, settles, ...(over.length > 0 ? { over } : {}) })
    const known = this.#resting.get(chatId)
    if (known?.rests?.todo) {
      const left = this.#todoOf(chatId, known.turnId, known.asks ?? [])
      const todo = left && { ...left, at: known.rests.todo.at }
      this.#resting.set(chatId, { ...known, rests: { ...known.rests, todo }, asked: todo })
      this.#chatChanged(chatId)
    }
    if (readSeq !== undefined && readSeq >= lastSeq) this.readChat(chatId, this.getChat(chatId).lastSeq)
  }

  /** What the history of a turn says that is settled of what it asks, and since when (`settles`). */
  settledIn(turnId: string): readonly { text: string; at: number }[] {
    const known = this.#settled.get(turnId)
    if (known) return known
    const isSettled = sql`${events.event} like ${'{"type":"notice"%"settles":%'}`
    const rows = this.#db
      .select({ at: events.at, event: events.event })
      .from(events)
      .where(and(eq(events.turnId, turnId), isSettled))
      .all()
    const settled = rows.flatMap(({ at, event }) =>
      event.type === 'notice' ? (event.settles ?? []).map((text) => ({ text, at })) : [],
    )
    if (this.#settled.size >= 1_000) this.#settled.delete(this.#settled.keys().next().value ?? '')
    this.#settled.set(turnId, settled)
    return settled
  }

  /** What `settledIn` read before, by the turn, until something more of it is settled. */
  readonly #settled = new Map<string, readonly { text: string; at: number }[]>()

  /**
   * What a chat asks the user while its agent only waits, also where they are not asked now, with what they dropped of
   * it. `null`: nothing that they did not drop.
   */
  asksAtRest(chatId: string): { turnId: string; at: number; asks: Ask[] } | null {
    const { turnId, rests, asks = [] } = this.#resting.get(chatId) ?? {}
    return turnId && rests?.todo ? { turnId, at: rests.todo.at, asks } : null
  }

  /**
   * Clients hear anew of the chats that ask something while their agent only waits, once it changed whether the user is
   * asked there: what they took back waits for them again. Gives those in which nobody asks them any more.
   */
  asksPassOn(): string[] {
    const passed: string[] = []
    for (const [chatId, known] of this.#resting) {
      const unasked = this.withoutAsking(chatId)
      if (!known.rests?.todo || unasked === known.unasked) continue
      this.#resting.set(chatId, { ...known, unasked })
      this.#chatChanged(chatId)
      if (unasked) passed.push(chatId)
    }
    return passed
  }

  /** How many points the last answer of a chat left to the user and nobody settled (`decide` of its status). */
  asksOf({ id, lastTurn }: Pick<Chat, 'id' | 'lastTurn'>): number {
    return (lastTurn && this.#todoOf(id, lastTurn.id, asksIn(lastWords(this.readTurn(lastTurn.id))))?.count) ?? 0
  }

  /**
   * What an event says about whether a turn only waits for commands of its agent in the background (`Rests`), which began
   * with `seq`. The agent goes on when one ends or the user writes, and a turn that ends rests no more. Kept in memory: a
   * turn never outlives the engine. Returns whether the chat looks different now.
   */
  #restsAfter({ id: turnId, chatId }: Pick<Turn, 'id' | 'chatId'>, event: TurnEvent, seq: number): boolean {
    const known = this.#resting.get(chatId)
    const before = known?.turnId === turnId ? known : undefined
    if (event.type === 'jobs' && event.waiting && event.jobs.length > 0) {
      const jobs = event.jobs.length
      const runs = event.jobs.slice(0, MOST_RUNS).map(({ title, since }) => ({ title, since }))
      // Another of its commands ended or began, and the agent has said nothing new.
      if (before?.rests) {
        const { rests } = before
        if (rests.jobs === jobs && isDeepStrictEqual(rests.runs, runs)) return false
        this.#resting.set(chatId, { ...before, rests: { ...rests, jobs, runs } })
        return true
      }
      const now = Date.now()
      const asks = asksIn(lastWords(this.readTurn(turnId)))
      const left = this.#todoOf(chatId, turnId, asks)
      const todo = left && { ...left, at: before?.asked?.text === left.text ? before.asked.at : now }
      const unasked = todo !== null && this.withoutAsking(chatId)
      this.#resting.set(chatId, { turnId, rests: { since: now, seq, jobs, runs, todo }, asked: todo, asks, unasked })
      return true
    }
    const ended = endStatus(event) !== undefined
    if (!before || (!ended && !ENDS_REST.has(event.type))) return false
    // What it asked stays known while its turn runs, so that the same is not news again.
    if (ended) this.#resting.delete(chatId)
    // Someone has answered it: asked again after that, it is a new question.
    else
      this.#resting.set(chatId, { ...before, rests: null, ...(event.type === 'message.added' ? { asked: null } : {}) })
    return before.rests !== null
  }

  /** The tasks with a chat that waits for its turn to go on by itself (`setLined`), by their ids. */
  linedTasks(): Set<string> {
    if (this.#lined.size === 0) return new Set()
    const ofThem = inArray(chats.id, [...this.#lined.keys()])
    return new Set(
      this.#db
        .select({ id: chats.workspaceId })
        .from(chats)
        .where(ofThem)
        .all()
        .map(({ id }) => id),
    )
  }

  /** Where a chat is in the line of those that go on by themselves (`start-line.ts`), `null` when it is not in it. */
  setLined(id: string, lined: Lined | null): void {
    if (lined) this.#lined.set(id, lined)
    else if (!this.#lined.delete(id)) return
    if (this.findChat(id)) this.#chatChanged(id)
  }

  /**
   * What of the agent of a chat waits for its turn to begin (command-places.ts, bot-places.ts), `null` when nothing does
   * any more.
   */
  setHeld(id: string, held: Held | null): void {
    if (held) this.#held.set(id, held)
    else if (!this.#held.delete(id)) return
    if (this.findChat(id)) this.#chatChanged(id)
  }

  /**
   * That the agent of a turn does nothing now but wait, for the user or for a command in the background that does not use
   * the computer much (`Runner`), or that it works again. Such a one does not count among those that work at once.
   */
  setIdle(turnId: string, isIdle: boolean): void {
    if (isIdle) this.#idle.add(turnId)
    else this.#idle.delete(turnId)
  }

  isIdle(turnId: string): boolean {
    return this.#idle.has(turnId)
  }

  /**
   * That the agent of a turn works without the data guard, which every client shows of its chat, or that it is gone. One
   * that does not end when it is told to is still there after its turn, and may change every file until it has ended.
   */
  setUnguarded({ id, chatId }: Pick<Turn, 'id' | 'chatId'>, unguarded: boolean): void {
    if (unguarded) this.#unguarded.add(id)
    else if (!this.#unguarded.delete(id)) return
    if (this.findChat(chatId)) this.#chatChanged(chatId)
  }

  /**
   * Whether the task of a turn that has ended waits for its turn to go on with it by itself, see `setLined`. Not one that
   * runs and whose agent waits for room, which stops and pauses like any other that runs.
   */
  goesOnSoon({ id, chatId }: Pick<Turn, 'id' | 'chatId'>): boolean {
    const last = this.#lined.has(chatId) ? this.findChat(chatId)?.lastTurn : null
    return last?.id === id && last.status !== 'running'
  }

  /**
   * By the user, or by its agent after the first answer. Either way the agent does not write another one. With its first
   * chat the task is called so too, as the board, the notes and every question name it. What it was called before its
   * agent did that is kept (`Workspace.formerName`), so that it is found by it. Two tasks that the user calls the same are
   * called the same, but no agent gives its task the name of another one, for which it would be taken.
   */
  renameChat(id: string, title: string, { byAgent = false } = {}): Chat {
    const { workspaceId } = this.getChat(id)
    const isTask = this.listChats(workspaceId)[0]?.id === id
    const called = byAgent ? (isTask ? this.#ofItsOwn(asName(title), workspaceId) : asName(title)) : title
    this.#db.update(chats).set({ title: called, titledAt: Date.now() }).where(eq(chats.id, id)).run()
    if (isTask && !byAgent) this.#db.update(workspaces).set({ name: title }).where(eq(workspaces.id, workspaceId)).run()
    if (isTask) this.#changed({ kind: 'workspace', workspace: this.getWorkspace(workspaceId) })
    return this.#chatChanged(id)
  }

  /** A name that no other task has or had, for which a number makes another one of it, like "Login (2)". */
  #ofItsOwn(name: string, workspaceId: string): string {
    const key = (one: string) => asSeen(one).toLowerCase()
    const taken = new Set(
      this.listWorkspaces().flatMap(({ id, name: its, formerName }) =>
        id === workspaceId ? [] : [key(its), key(formerName ?? its)],
      ),
    )
    let own = name
    for (let n = 2; taken.has(key(own)); n++) own = `${name} (${n})`
    return own
  }

  /** The same for many. `from`: only one that is still called so. Gives those that are called otherwise now. */
  renameChats(wanted: Params<'chat.renameMany'>['chats']): Result<'chat.renameMany'>['renamed'] {
    const known = wanted.map(({ id, title, from }) => ({ now: this.getChat(id).title, id, title, from }))
    return known.flatMap(({ now, id, title, from }) => {
      if (now === title || (from !== undefined && from !== now)) return []
      this.renameChat(id, title)
      return [{ chatId: id, from: now, to: title }]
    })
  }

  /**
   * The user has seen a chat up to the event `seq`, in any app. It never goes back and never past the newest event, so
   * that the same request changes nothing the second time, and clients hear the chat only when it changed.
   */
  readChat(id: string, seq: number): Chat {
    const chat = this.getChat(id)
    const read = Math.min(seq, chat.lastSeq)
    if (read <= (chat.readSeq ?? 0)) return chat
    this.#db.update(chats).set({ readSeq: read }).where(eq(chats.id, id)).run()
    return this.#chatChanged(id)
  }

  /**
   * Marks a chat as unread again by moving `readSeq` just behind `lastSeq`, or behind the answer after which its turn
   * only waits (`Rests`). An empty chat (`lastSeq === 0`) or one that is already unread changes nothing and notifies
   * nobody.
   */
  unreadChat(id: string): Chat {
    const chat = this.getChat(id)
    if (chat.lastSeq === 0) return chat
    const target = Math.min(chat.lastSeq, chat.rests?.seq ?? chat.lastSeq) - 1
    if ((chat.readSeq ?? 0) <= target) return chat
    this.#db.update(chats).set({ readSeq: target }).where(eq(chats.id, id)).run()
    return this.#chatChanged(id)
  }

  /** Whether nobody has given the chat a title yet, besides the one it was made with. */
  untitled(id: string): boolean {
    return this.#db.select({ titledAt: chats.titledAt }).from(chats).where(eq(chats.id, id)).get()?.titledAt === null
  }

  #chatChanged(id: string): Chat {
    const chat = this.getChat(id)
    this.#changed({ kind: 'chat', chat })
    return chat
  }

  findChat(id: string): Chat | undefined {
    const row = this.#db
      .select()
      .from(chats)
      .where(and(eq(chats.id, id), notInArray(chats.id, this.#deletedChats())))
      .get()
    return row && this.#withActivity(row)
  }

  /** The task of a chat, where that was deleted: whose something is that still runs only this says (left-behind.ts). */
  deletedTaskOf(chatId: string): Workspace | undefined {
    const { deletedAt: _, ...columns } = getTableColumns(workspaces)
    return this.#db
      .select(columns)
      .from(workspaces)
      .innerJoin(chats, eq(chats.workspaceId, workspaces.id))
      .where(and(eq(chats.id, chatId), isNotNull(workspaces.deletedAt)))
      .get()
  }

  /** The chats of deleted tasks, which are gone for everyone. */
  #deletedChats() {
    return this.#db
      .select({ id: chats.id })
      .from(chats)
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(isNotNull(workspaces.deletedAt))
  }

  getChat(id: string): Chat {
    return found('chat', id, this.findChat(id))
  }

  /** The conversation of a CLI that a chat continues, as long as it has none of its own for this family. */
  continued(chatId: string, family: Family): { id: string; account: Account; turnId: string } | undefined {
    const row = this.#db.select({ continues: chats.continues }).from(chats).where(eq(chats.id, chatId)).get()
    const from = row?.continues
    if (!from || from.family !== family || !from.accountId) return undefined
    return { id: from.sessionId, account: this.getAccount(from.accountId), turnId: '' }
  }

  /**
   * When the agent of a chat first read text from outside, and what, and when it did so last. `null`: it has not, as far
   * as Vecdo can tell. What it read itself, or got from another task, holds for good. What came only with words of Vecdo
   * Bot holds while it works on these, as the owner asked on 2026-12-29: until it has finished an answer and gets the next
   * message that brings none, whoever writes that. `of`: for what it `wants` to do now; for what it `said` last, which may
   * be from before that was over; for all that it `ever` said, and for what was written before it read that; or only what
   * is its `own` for good.
   */
  outsideOf(chatId: string, of: 'wants' | 'said' | 'ever' | 'own' = 'wants'): OutsideNow | null {
    const { own, byBot } = this.#marksOf(chatId)
    if (!byBot || of === 'own') return own
    const { after, ...mark } = byBot
    if (of !== 'ever' && !this.#worksOn(chatId, after, of)) return own
    return own ? together(own, mark) : { ...mark, passes: true }
  }

  #marksOf(chatId: string): Marks {
    const { outside, outsideByBot } = chats
    const row = this.#db.select({ outside, outsideByBot }).from(chats).where(eq(chats.id, chatId)).get()
    const own = row?.outside ?? null
    const byBot = row?.outsideByBot ?? null
    if (!own || byBot || !wasByBot(own)) return { own, byBot }
    const before = and(eq(events.chatId, chatId), lt(events.at, own.last ?? own.at))
    const after =
      this.#db
        .select({ seq: max(events.seq) })
        .from(events)
        .where(before)
        .get()?.seq ?? 0
    return { own: null, byBot: { ...own, after } }
  }

  /**
   * Whether the agent of a chat still works on what came after this event: it finished no answer since, or got no message
   * of anybody after that. What Vecdo itself starts there goes on with the same work. `said`: or it finished no other
   * answer since that was over.
   */
  #worksOn(chatId: string, after: number, of: 'wants' | 'said'): boolean {
    const finished = (from: number) => this.#eventsAfter(chatId, 'turn.finished', from).next().value?.seq ?? null
    const first = finished(after)
    if (first === null) return true
    for (const { seq, event } of this.#eventsAfter(chatId, 'turn.started', first)) {
      if (event.type !== 'turn.started' || event.woke || !WRITES.has(writerOf(event))) continue
      return of === 'said' && finished(seq) === null
    }
    return true
  }

  /** The events of one kind in a chat after that one, in their order, a few at a time, because a message can be long. */
  *#eventsAfter(chatId: string, type: TurnEvent['type'], after: number): Generator<{ seq: number; event: TurnEvent }> {
    const { seq, event } = events
    const few = 5
    for (let from = after; ; ) {
      const rows = this.#db
        .select({ seq, event })
        .from(events)
        .where(and(eq(events.chatId, chatId), gt(seq, from), sql`${event} like ${`{"type":"${type}"%`}`))
        .orderBy(asc(seq))
        .limit(few)
        .all()
      yield* rows
      from = rows.at(-1)?.seq ?? from
      if (rows.length < few) return
    }
  }

  /**
   * Marks a chat whose agent read text from outside now. `from`: the chats whose words brought it, which bring nothing
   * new until somebody has read something else since, nor what they have of this chat itself. `byBot`: they came with
   * words of Vecdo Bot. Such a mark holds only for a while (`outsideOf`), and so does what comes from a chat that has no
   * other one.
   */
  markOutside(chatId: string, what: string, from: readonly string[] = [OWN], byBot = false): void {
    const { own, byBot: passing } = this.#marksOf(chatId)
    const at = Date.now()
    const marks = from.map((id) => ({ id, ...(id === OWN ? { own: null, byBot: null } : this.#marksOf(id)) }))
    const { [chatId]: _, ...brought } = newestOf(
      ...marks.map(({ id, own: of, byBot: through }) => {
        const { [OWN]: itself, ...others } = newestOf(readersOf(of), readersOf(through))
        // Of one without a mark nobody knows more than that it brings something now, like a skill that the bot read.
        if (!of && !through) return { [id]: at }
        return itself === undefined ? others : { ...others, [id]: itself }
      }),
    )
    const said = withoutSecrets(this.hides(chatId, what)).slice(0, 200)
    const passes = byBot || marks.every(({ own: of, byBot: through }) => !of && through)
    if (!passes) {
      if (!isNews(brought, readersOf(own))) return
      const outside = markedAt(own, at, said, brought)
      this.#db.update(chats).set({ outside }).where(eq(chats.id, chatId)).run()
      return
    }
    const holds = passing !== null && this.#worksOn(chatId, passing.after, 'wants')
    const isNew = isNews(brought, newestOf(readersOf(own), readersOf(passing)))
    // The same once more is no new mark, but it is not over either while such words still come.
    if (!isNew && !holds) return
    const { after: __, ...mark } = passing ?? { after: 0, at, what: said, from: {} }
    const now = isNew ? markedAt(holds ? mark : null, at, said, newestOf(mark.from ?? {}, brought)) : mark
    const last = this.#db
      .select({ seq: max(events.seq) })
      .from(events)
      .where(eq(events.chatId, chatId))
      .get()?.seq
    const outsideByBot = { ...now, after: last ?? 0 }
    // What an older version kept as if it stayed is among it now.
    this.#db.update(chats).set({ outside: own, outsideByBot }).where(eq(chats.id, chatId)).run()
  }

  /** When the user last stopped the agent of a chat themselves. 0: never. */
  stoppedByUser(chatId: string): number {
    const { event, at } = events
    const byUser = [
      sql`${event} like ${'{"type":"turn.stopped"%'}`,
      sql`json_extract(${event}, '$.by') = 'user'`,
      sql`json_extract(${event}, '$.byTask') is null`,
      sql`json_extract(${event}, '$.byBot') is null`,
    ]
    const last = this.#db
      .select({ at })
      .from(events)
      .where(and(eq(events.chatId, chatId), ...byUser))
    const { chatId: bot, noAt } = this.getBot()
    // That they ended the work there takes back what they wanted before it, as Stop does. A pause does not.
    const kept = this.enoughKept(chatId)
    const ended = (kept?.how === 'pause' ? kept.no : kept?.at) ?? 0
    // Its button stops all that it leads, also while no turn of its own runs.
    return Math.max(last.orderBy(desc(events.seq)).limit(1).get()?.at ?? 0, (chatId === bot && noAt) || 0, ended)
  }

  /** Of which marked task a turn of Vecdo Bot had words before it: the first of the surest. */
  carriedBy(turnId: string): Pick<typeof botCarried.$inferSelect, 'chatId' | 'sure'> | null {
    const { chatId, sure } = botCarried
    return this.#db.select({ chatId, sure }).from(botCarried).where(eq(botCarried.turnId, turnId)).get() ?? null
  }

  addCarried(turnId: string, { chatId, sure }: Pick<typeof botCarried.$inferSelect, 'chatId' | 'sure'>): void {
    const before = this.carriedBy(turnId)
    if (before && CARRIED_SURE.indexOf(before.sure) <= CARRIED_SURE.indexOf(sure)) return
    const set = { chatId, sure }
    this.#db
      .insert(botCarried)
      .values({ turnId, ...set })
      .onConflictDoUpdate({ target: botCarried.turnId, set })
      .run()
  }

  /** `isLed` and `botId`: which chats Vecdo Bot leads, and its own one, where many are asked. */
  #withActivity(
    { continues, titledAt: _, context: own, outside: _o, outsideByBot: _b, ...chat }: typeof chats.$inferSelect,
    isLed?: (chatId: string) => boolean,
    botId = this.getBot().chatId,
  ): Chat {
    const context = own && { usedTokens: own.usedTokens, windowTokens: own.windowTokens, at: own.at }
    const chatId = chat.id
    const lastTurn = this.#reads.lastTurn.get({ chatId }) ?? null
    const last = this.#reads.lastSeq.get({ chatId })
    // Only the running turn can wait. A turn that ends drops what it waited for.
    const waiting = this.#reads.waiting.get({ chatId })
    const asked = this.#reads.asked.get({ chatId })
    const status: ChatStatus = !lastTurn
      ? 'new'
      : lastTurn.status === 'running' && waiting
        ? 'waiting'
        : lastTurn.status
    const times = [chat.createdAt, lastTurn?.createdAt, lastTurn?.endedAt, asked?.at, asked?.answeredAt]
    const about = continues && {
      ...{ family: continues.family, title: continues.title },
      ...{ path: continues.path, updatedAt: continues.updatedAt },
    }
    // Only for the one chat that needs it, because it reads the events of the turn.
    const isBot = lastTurn !== null && chatId === botId
    const byUser = isBot ? { byUser: this.#userWroteLast(eq(events.turnId, lastTurn.id)) !== null } : {}
    const lined = this.#lined.get(chat.id)
    const held = this.#held.get(chat.id)
    const isUnguarded = lastTurn !== null && this.#unguarded.has(lastTurn.id)
    const chosen = lastTurn && this.#chosenStill(lastTurn, isLed)
    const next = chosen && { next: { accountId: chosen.accountId, model: chosen.model, effort: chosen.effort } }
    return {
      ...(lined ? { lined } : {}),
      ...(held ? { held } : {}),
      ...this.#asksFor(chat, status, lastTurn?.id),
      ...(isUnguarded ? { unguarded: true } : {}),
      ...{
        ...chat,
        ...byUser,
        ...next,
        context,
        lastTurn,
        lastSeq: last?.seq ?? 0,
        status,
        waitingFor: waiting ?? null,
      },
      rests: status === 'running' ? this.#restsOf(chat.id, lastTurn?.id) : null,
      ...{ updatedAt: Math.max(...times.map((time) => time ?? 0)), continues: about },
    }
  }

  /** What clients hear of how the user stopped the work in a chat. */
  #stopFor(chatId: string, status: ChatStatus, turnId: string | undefined): Pick<Chat, 'enough' | 'goOn' | 'answered'> {
    const kept = this.stopOf(chatId)
    if (!kept) return {}
    const { at, left, files, how, from = [], asks, answered } = kept
    // Not where a line of before stands there again, nor where they want one more thing first: it comes after that.
    const isComing = kept.untold && kept.pressed && !kept.said && !kept.more
    // Of one that they stopped or paused while it worked its last turn says so, and of one in which a press had cut off
    // what they had written there.
    const isSaid =
      from.length > 0 ||
      (how !== undefined && (status === 'paused' || status === 'running' || (how === 'stop' && status === 'stopped')))
    const { settled, ...goOn } = asks ?? {}
    // Not while its agent still ends its step: only what rests can go on, and a "Go on" of before that would be lost.
    const isAsked = asks && !settled && status !== 'running' && status !== 'waiting'
    return {
      ...(isSaid
        ? {}
        : {
            enough: {
              ...{ at, left, files },
              ...(how ? { now: true as const } : {}),
              ...(isComing ? { untold: true as const } : {}),
            },
          }),
      ...(isAsked ? { goOn: goOn as GoOn } : {}),
      ...(status === 'paused' && answered !== undefined && answered === turnId ? { answered: true } : {}),
    }
  }

  /** What stands in a chat of a stop, and of the documents: never both questions at once, and that one counts more. */
  #asksFor(chat: { id: string; workspaceId: string }, status: ChatStatus, turnId: string | undefined): Partial<Chat> {
    const stop = this.#stopFor(chat.id, status, turnId)
    return stop.goOn ? stop : { ...stop, ...this.#docsFor(chat, status) }
  }

  /**
   * The offer that stands under the last answer of a chat, while its work is finished and its project lets one stand. Not
   * where they marked it as done: that is the end of it.
   */
  #docsFor({ id, workspaceId }: { id: string; workspaceId: string }, status: ChatStatus): Pick<Chat, 'docs'> {
    const { offer, no } = status === 'finished' && !this.enoughOf(id)?.pressed ? this.docsKept(id) : {}
    if (!offer || no !== undefined || this.docsOf(this.getWorkspace(workspaceId).projectId) !== 'ask') return {}
    return { docs: offer }
  }

  listChats(workspaceId?: string): Chat[] {
    // Which ones the bot leads is read once for all of them, and only when one asks.
    let led: Set<string> | undefined
    const isLed = (chatId: string) => {
      led ??= this.ledChats()
      return led.has(chatId)
    }
    const { chatId: botId } = this.getBot()
    return this.#db
      .select()
      .from(chats)
      .where(
        and(workspaceId ? eq(chats.workspaceId, workspaceId) : undefined, notInArray(chats.id, this.#deletedChats())),
      )
      .orderBy(asc(chats.createdAt))
      .all()
      .map((chat) => this.#withActivity(chat, isLed, botId))
  }

  /** The tasks with a chat whose id begins so: one, when it is enough of an id. Without reading how each chat is. */
  tasksWithChat(start: string): Set<string> {
    const rows = this.#db
      .select({ id: chats.workspaceId })
      .from(chats)
      .where(and(sql`substr(${chats.id}, 1, ${start.length}) = ${start}`, notInArray(chats.id, this.#deletedChats())))
      .all()
    return new Set(rows.map(({ id }) => id))
  }

  /**
   * The chats with a turn that runs, also one that waits for an answer, and those that wait for their turn to go on by
   * themselves (`setLined`), in the order in which they were made: without reading how all the others are.
   */
  chatsInTurn(): Chat[] {
    const running = this.#db.select({ id: turns.chatId }).from(turns).where(eq(turns.status, 'running')).all()
    const ids = new Set([...running.map(({ id }) => id), ...this.#lined.keys()])
    return [...ids].flatMap((id) => this.findChat(id) ?? []).toSorted((a, b) => a.createdAt - b.createdAt)
  }

  /** The tasks in which a chat works now or waits for an answer. */
  workingTasks(): Set<string> {
    const rows = this.#db
      .select({ id: chats.workspaceId })
      .from(turns)
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .where(eq(turns.status, 'running'))
      .all()
    return new Set(rows.map(({ id }) => id))
  }

  /** Whether the files were put back after the last thing the agent knows about. A note for the user may come after that. */
  wasUndone(chatId: string): boolean {
    const last = this.#db
      .select()
      .from(events)
      .where(and(eq(events.chatId, chatId), sql`${events.event} not like '{"type":"notice"%'`))
      .orderBy(desc(events.seq))
      .limit(1)
      .get()
    return last?.event.type === 'turn.undone'
  }

  /**
   * How long a conversation is that a CLI keeps for a chat, in tokens, as it said last while it worked with that one. What
   * the chat says itself (`Chat.context`) is of whoever worked there last, and each family has a conversation of its own.
   * Where nothing was said of this one, as long as the longest that is known there.
   */
  sessionTokens(chatId: string, sessionId: string): number {
    const kinds = sql`json_extract(${events.event}, '$.type') in ('session.started', 'context.updated')`
    const rows = this.#db
      .select({ event: events.event })
      .from(events)
      .where(and(eq(events.chatId, chatId), kinds))
      .orderBy(desc(events.seq))
      .all()
    let longest = 0
    /** What was said last in the run that is looked at, from its end to its beginning. */
    let said: number | null = null
    for (const { event } of rows) {
      if (event.type === 'context.updated') {
        said ??= event.usedTokens
        longest = Math.max(longest, event.usedTokens)
      }
      if (event.type !== 'session.started') continue
      if (event.nativeSessionId === sessionId && said !== null) return said
      said = null
    }
    return longest
  }

  /**
   * The conversation that the CLI of this family keeps for a chat, the account that used it last, and the last turn
   * that is in it. Turns of other families are not.
   */
  findSession(chatId: string, family: Family): { id: string; account: Account; turnId: string } | undefined {
    const session = this.#db
      .select({ id: nativeSessions.sessionId, accountId: nativeSessions.accountId })
      .from(nativeSessions)
      .where(and(eq(nativeSessions.chatId, chatId), eq(nativeSessions.family, family)))
      .get()
    if (!session?.accountId) return undefined
    const taken = this.#db
      .select({ turnId: events.turnId })
      .from(events)
      .where(and(eq(events.chatId, chatId), sql`${events.event} ->> '$.nativeSessionId' = ${session.id}`))
      .orderBy(desc(events.seq))
      .limit(1)
      .get()
    return taken && { id: session.id, account: this.getAccount(session.accountId), ...taken }
  }

  findTurn(id: string): Turn | undefined {
    return this.#db.select().from(turns).where(eq(turns.id, id)).get()
  }

  /**
   * When each turn of every chat ran, also of deleted ones: from its start to its end, `null` while it runs. The files
   * that set up a shell count as changed by a turn when they changed then (S6-2).
   */
  turnTimes(): { start: number; end: number | null }[] {
    return this.#db.select({ start: turns.createdAt, end: turns.endedAt }).from(turns).all()
  }

  /** The tasks in which an agent worked at some moment between two times. */
  workedBetween(from: number, until: number): Set<string> {
    const then = and(lte(turns.createdAt, until), or(isNull(turns.endedAt), gte(turns.endedAt, from)))
    const ids = this.#db.selectDistinct({ id: chats.workspaceId }).from(turns)
    const all = ids.innerJoin(chats, eq(turns.chatId, chats.id)).where(then).all()
    return new Set(all.map(({ id }) => id))
  }

  /** How many turns run now, also those that wait for a decision. */
  runningTurns(): number {
    return this.#db.select({ id: turns.id }).from(turns).where(eq(turns.status, 'running')).all().length
  }

  /** The turns of all chats in a workspace, oldest first. */
  listTurns(workspaceId: string): Turn[] {
    return this.#db
      .select({ turn: turns })
      .from(turns)
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .where(eq(chats.workspaceId, workspaceId))
      .orderBy(asc(turns.createdAt))
      .all()
      .map(({ turn }) => turn)
  }

  /** The first and the last turn of a task. `null`: it has none. */
  endsOfTurns(workspaceId: string): [first: Turn, last: Turn] | null {
    const end = (order: SQL) =>
      this.#db
        .select({ turn: turns })
        .from(turns)
        .innerJoin(chats, eq(turns.chatId, chats.id))
        .where(eq(chats.workspaceId, workspaceId))
        .orderBy(order)
        .limit(1)
        .get()?.turn
    const [first, last] = [end(asc(turns.createdAt)), end(desc(turns.createdAt))]
    return first && last ? [first, last] : null
  }

  /** The newest turns of a chat, the newest first. `before`: only those that came before this one. */
  lastTurns(chatId: string, most: number, before: string | null = null): Turn[] {
    const at = sql`(${turns.createdAt}, ${turns}.rowid)`
    const older =
      before === null ? undefined : sql`${at} < (select created_at, rowid from ${turns} where id = ${before})`
    return this.#db
      .select()
      .from(turns)
      .where(and(eq(turns.chatId, chatId), older))
      .orderBy(...NEWEST_TURN)
      .limit(most)
      .all()
  }

  setHead(turnId: string, head: string): void {
    this.#db.update(turns).set({ head }).where(eq(turns.id, turnId)).run()
  }

  /**
   * `decider`: the Decider writes in the place of the user, to go on with what the agent asked. `vecdo`: Vecdo goes on
   * after a limit or a shutdown, while the user is away.
   */
  startTurn(
    { id, chatId, accountId, model, effort = null, text, about = null, again }: Params<'turn.start'>,
    attachments: Attachment[] = [],
    by: TurnBy = 'user',
    folders: SharedFolder[] = [],
    news: News[] = [],
    chips: TextChip[] = [],
    woke: Woke | null = null,
    quote: Quote | null = null,
    letDo: LetDo | null = null,
    passes: readonly PassedOn[] = [],
    /** The phone of the user that it was written on. */
    phone: OfPhone | null = null,
    wentOn: WentOn | null = null,
  ): Turn {
    const byDecider = by === 'decider'
    const { workspaceId, lastTurn: before } = this.getChat(chatId)
    const goesOn = before && this.goesOnAs(before).accountId
    const { automationId } = this.getWorkspace(workspaceId)
    const turn: Turn = {
      ...{ id, chatId, accountId, model, effort, text, about, status: 'running', createdAt: Date.now() },
      ...{ endedAt: null, head: null, result: null, failure: null, byDecider },
    }
    const record = this.#db.transaction((tx) => {
      const running = tx
        .select({ id: turns.id })
        .from(turns)
        .where(and(eq(turns.chatId, chatId), eq(turns.status, 'running')))
        .get()
      if (running) throw new RequestError('busy', 'This chat already has a running turn')
      tx.insert(turns).values(turn).run()
      const started = {
        ...{ type: 'turn.started' as const, accountId, model, effort, text },
        ...(byDecider ? { byDecider } : {}),
        ...(by === 'vecdo' || by === 'moved' || by === 'letDo' ? { byVecdo: true } : {}),
        ...(by === 'resume' || (by === 'moved' && before?.status === 'paused') ? { resumed: true } : {}),
        // Not where the user chose this login, nor where Resume leaves an API key: then no pause moved it.
        ...(before &&
        (by === 'moved' || (by === 'resume' && isPaused(this.getAccount(before.accountId)))) &&
        before.accountId !== accountId &&
        this.chosenFor(chatId)?.accountId !== accountId
          ? { movedFrom: before.accountId }
          : {}),
        // Only Vecdo wakes a chat: never marked on what anybody else wrote.
        ...(by === 'vecdo' && woke ? { woke } : {}),
        ...(by === 'letDo' && letDo ? { letDo } : {}),
        ...(by === 'vecdo' && wentOn ? { wentOn } : {}),
        // What Vecdo Bot writes, and what the user only said, is marked like what another task writes: nothing takes it
        // for words that the user wrote.
        ...(by === 'task' || by === 'bot' || by === 'voice' ? { byTask: true } : {}),
        ...(by === 'bot' ? { byBot: true } : {}),
        // Only the bot passes on what they wrote to it, and only where that stands is kept as such.
        ...(by === 'bot' && passes.length > 0 ? { passes: [...passes] } : {}),
        ...(by === 'voice' ? { byVoice: true } : {}),
        ...(by === 'correction' ? { byCorrection: true } : {}),
        ...(by === 'user' && phone !== null ? { fromPhone: phone.name, phoneId: phone.id } : {}),
        ...(by === 'automation' && automationId ? { automationId } : {}),
        ...(typeof by === 'object' ? { followUp: { id: by.id, title: by.title } } : {}),
        ...(news.length > 0 ? { news } : {}),
        ...(about ? { about } : {}),
        ...(quote ? { quote } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(folders.length > 0 ? { folders } : {}),
        ...(chips.length > 0 ? { chips } : {}),
        ...(again ? { again } : {}),
      }
      return this.#insertEvent(tx, turn, started)
    })
    // Whoever started it said with what, so what was chosen for it is used up.
    this.#keepChosen(chatId, null)
    if (BY_THEM.has(by)) this.#byHand(chatId, accountId, goesOn !== accountId)
    // Nobody chose this key for it. Of a new task whoever makes it says how it came to its key.
    else if (before && goesOn !== accountId && this.getAccount(accountId).kind === 'key')
      this.setKeyCame(chatId, accountId, 'itself')
    this.#publish(record)
    this.#chatChanged(chatId)
    if (BY_THEM.has(by)) this.#inUse(workspaceId)
    if (by !== 'bot' && chatId !== this.getBot().chatId) this.#projectUsed(this.getWorkspace(workspaceId).projectId)
    return turn
  }

  /** A message of the user for a turn that runs. `null` when the turn has ended meanwhile. */
  addMessage(
    turnId: string,
    {
      id,
      text,
      about,
      quote = null,
      attachments,
      folders = [],
      chips = [],
      by = 'user',
      letDo = null,
      passes = [],
      phone = null,
    }: {
      id: string
      text: string
      about: About | null
      quote?: Quote | null
      attachments: Attachment[]
      folders?: SharedFolder[]
      chips?: TextChip[]
      by?: TurnBy
      letDo?: LetDo | null
      passes?: readonly PassedOn[]
      phone?: OfPhone | null
    },
  ): Turn | null {
    const record = this.#db.transaction((tx) => {
      const turn = tx
        .select({ chatId: turns.chatId, status: turns.status })
        .from(turns)
        .where(eq(turns.id, turnId))
        .get()
      if (turn?.status !== 'running') return null
      const added = {
        ...{ type: 'message.added' as const, id, text },
        ...(by === 'task' || by === 'bot' || by === 'voice' || by === 'letDo' ? { byTask: true } : {}),
        ...(by === 'letDo' ? { byVecdo: true } : {}),
        ...(by === 'letDo' && letDo ? { letDo } : {}),
        ...(by === 'bot' ? { byBot: true } : {}),
        ...(by === 'bot' && passes.length > 0 ? { passes: [...passes] } : {}),
        ...(by === 'voice' ? { byVoice: true } : {}),
        ...(by === 'correction' ? { byCorrection: true } : {}),
        ...(by === 'user' && phone !== null ? { fromPhone: phone.name, phoneId: phone.id } : {}),
        ...(about ? { about } : {}),
        ...(quote ? { quote } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(folders.length > 0 ? { folders } : {}),
        ...(chips.length > 0 ? { chips } : {}),
      }
      return this.#insertEvent(tx, { id: turnId, chatId: turn.chatId }, added)
    })
    if (!record) return null
    const rests = this.#restsAfter({ id: turnId, chatId: record.chatId }, record.event, record.seq)
    this.#publish(record)
    if (rests) this.#chatChanged(record.chatId)
    if (BY_THEM.has(by)) this.#inUse(this.getChat(record.chatId).workspaceId)
    return this.findTurn(turnId) ?? null
  }

  /** The number of the event before the newest `most` turns of a chat, 0 when it has no more than these. */
  beforeTurns(chatId: string, most: number): number {
    const turn = this.#db
      .select({ id: turns.id })
      .from(turns)
      .where(eq(turns.chatId, chatId))
      .orderBy(desc(turns.createdAt))
      .limit(1)
      .offset(most - 1)
      .get()
    if (!turn) return 0
    const first = this.#db
      .select({ seq: min(events.seq) })
      .from(events)
      .where(eq(events.turnId, turn.id))
      .get()?.seq
    return first ? first - 1 : 0
  }

  /** The turn that got the message with this id while it ran, for a request that is repeated. */
  findMessage(chatId: string, id: string): Turn | undefined {
    const row = this.#db
      .select({ turnId: events.turnId })
      .from(events)
      .where(
        and(eq(events.chatId, chatId), isKind('message.added'), sql`json_extract(${events.event}, '$.id') = ${id}`),
      )
      .get()
    return row && this.findTurn(row.turnId)
  }

  /**
   * What works on `turn` did not end when it was told to, so the turn ended without it (`Runner`): what it still reports
   * with this very object is not stored any more, but what Vecdo itself found out after it, like files that it kept.
   */
  leave(turn: Turn): void {
    this.#left.add(turn)
  }

  readonly #left = new WeakSet<object>()

  /**
   * Adds an event to the log. An event that ends the turn also sets its status. Its words go through `hides` first,
   * but for those of the user. `row`: what went on without a question (`pass`), kept in the same moment.
   */
  append(turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>, said: TurnEvent, row?: typeof passed.$inferInsert): void {
    // What went on without a question (`row`) stays in the log of the user, whoever did it and whenever.
    if (this.#left.has(turn) && !row && said.type !== 'notice' && said.type !== 'backup') return
    const event = withoutValues(said, (text) => this.hides(turn.chatId, text))
    const dropped: string[] = []
    let charged: string | null = null
    let afterEnd = false
    const record = this.#db.transaction((tx) => {
      const prior = tx.select({ status: turns.status }).from(turns).where(eq(turns.id, turn.id)).get()?.status
      afterEnd = prior !== undefined && prior !== 'running'
      const status = endStatus(event)
      if (status) {
        const result = lastWords(this.readTurn(turn.id))
        const failure = event.type === 'turn.failed' ? { reason: event.reason, message: event.message } : null
        tx.update(turns).set({ status, endedAt: Date.now(), result, failure }).where(eq(turns.id, turn.id)).run()
        // A paused turn keeps what it waited for. Any other end drops it, also what was kept while it was pausing.
        const paused = status === 'paused'
        const open = and(
          eq(decisions.turnId, turn.id),
          paused ? eq(decisions.status, 'waiting') : inArray(decisions.status, ['waiting', 'held']),
        )
        for (const { id } of tx.select({ id: decisions.id }).from(decisions).where(open).all()) dropped.push(id)
        tx.update(decisions)
          .set({ status: paused ? 'held' : 'dropped', deciding: false })
          .where(open)
          .run()
      }
      if (event.type === 'account.switched') {
        // What was chosen for this has happened. A limit does not take the choice away.
        if (event.by) this.#keepChosen(turn.chatId, null)
        if (event.by === 'user') this.#byHand(turn.chatId, event.to, event.from !== event.to)
        // At a limit nobody chose who goes on.
        if (!event.by && this.getAccount(event.to).kind === 'key') this.setKeyCame(turn.chatId, event.to, 'itself')
        // With another model only when the user chose one. At a limit the model stays.
        const { model, effort } = event
        tx.update(turns)
          .set({ accountId: event.to, ...(model ? { model, effort: effort ?? null } : {}) })
          .where(eq(turns.id, turn.id))
          .run()
      }
      // Another one than at the beginning, when the turn was switched at a limit.
      const current = () =>
        tx.select({ accountId: turns.accountId }).from(turns).where(eq(turns.id, turn.id)).get()?.accountId ??
        turn.accountId
      if (event.type === 'cost') {
        const cost = { accountId: current(), turnId: turn.id, at: Date.now(), usd: event.usd }
        tx.insert(costs).values(cost).run()
        charged = cost.accountId
      }
      if (event.type === 'context.updated') {
        // A CLI that says the size of the window only now and then, like Claude Code with its result, keeps the last one
        // of the model, and a new chat starts with the one that the model has in another chat.
        const model = tx.select({ model: turns.model }).from(turns).where(eq(turns.id, turn.id)).get()?.model ?? null
        const before = tx.select({ context: chats.context }).from(chats).where(eq(chats.id, turn.chatId)).get()?.context
        const same = before?.windowTokens && (!before.model || before.model === model) ? before.windowTokens : null
        const windowTokens = event.windowTokens ?? same ?? (model === null ? null : windowOf(tx, model))
        const context = { usedTokens: event.usedTokens, windowTokens, at: Date.now(), model }
        tx.update(chats).set({ context }).where(eq(chats.id, turn.chatId)).run()
      }
      if (event.type === 'session.started') {
        const { id: accountId, family } = this.getAccount(current())
        const session = { sessionId: event.nativeSessionId, accountId }
        tx.insert(nativeSessions)
          .values({ chatId: turn.chatId, family, ...session })
          .onConflictDoUpdate({ target: [nativeSessions.chatId, nativeSessions.family], set: session })
          .run()
      }
      if (row) tx.insert(passed).values(row).run()
      return this.#insertEvent(tx, turn, event)
    })
    if (event.type === 'notice' && event.settles) this.#settled.delete(turn.id)
    // Its agent ended its answer without what waited for the user: what it wants later is new. But what they refused
    // stays refused until they write there.
    if (event.type === 'turn.finished' && !hasRefused(this, turn.chatId)) this.asksNoMore(turn.chatId)
    const rests = !afterEnd && this.#restsAfter(turn, event, record.seq)
    this.#publish(record)
    for (const id of dropped) this.#publishDecision(id)
    if (charged) this.#accountChanged(charged)
    if (CHANGES_CHAT.has(event.type) || afterEnd || rests) this.#chatChanged(turn.chatId)
    if (event.type === 'turn.paused' || dropped.length > 0) this.#pauseChanges()
  }

  /**
   * Something goes on without a question: it is written into the log of what was done (`Passed`), whatever let it, in the
   * same moment as what the chat says of it. `said`: `passed` for the event that is the row itself, another event, or
   * `null` where the chat says nothing.
   */
  pass(
    turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>,
    what: Pick<Passed, 'category' | 'title' | 'detail' | 'by' | 'unread'> &
      Partial<Pick<Passed, 'folder' | 'backupId'>> &
      SaidSo,
    said: 'passed' | TurnEvent | null,
  ): void {
    const task = this.#taskOf(turn.chatId)
    if (!task) return
    const { category, by, unread, backupId = null } = what
    // Without the values that the task keeps as secrets and what else looks like one, before it is cut: half of one
    // would no longer be found.
    const { title, detail, folder, words, wordsTo } = eachText(
      this.quoted(turn.chatId, {
        ...{ title: what.title, detail: what.detail, folder: what.folder ?? null },
        ...{ words: withoutSecrets(what.words ?? '') || null, wordsTo: withoutSecrets(what.wordsTo ?? '') || null },
      }),
      withoutSecrets,
    )
    const row = {
      ...{ id: randomUUID(), at: Date.now(), projectId: task.projectId, workspaceId: task.id, chatId: turn.chatId },
      ...{ turnId: turn.id, accountId: this.findTurn(turn.id)?.accountId ?? turn.accountId, category, title, folder },
      ...{ detail: detail && shortened(detail, PASSED_DETAIL), by, unread: unread === true, backupId },
      ...{ words: words && shortened(words, PASSED_WORDS), wordsTo: wordsTo && shortened(wordsTo, PASSED_WORDS) },
    }
    const itself = {
      ...{
        type: 'passed' as const,
        id: row.id,
        category,
        title,
        detail: detail && shortened(detail, PASSED_IN_CHAT),
        by,
      },
      ...(unread ? { unread } : {}),
      ...(backupId ? { backupId } : {}),
      ...(row.words ? { words: row.words } : {}),
      ...(row.wordsTo ? { wordsTo: row.wordsTo } : {}),
    }
    if (said) this.append(turn, said === 'passed' ? itself : said, row)
    else this.#db.insert(passed).values(row).run()
  }

  /**
   * The steps of all tasks that went on because the user had asked for them in their own words, the newest first. Known by
   * these words: a line that does more is in the log for the most severe of it, which may have needed none (`by`).
   */
  passedByWords(from: number): Passed[] {
    return this.#db
      .select()
      .from(passed)
      .where(and(gte(passed.at, from), isNotNull(passed.words)))
      .orderBy(desc(passed.at), desc(sql`rowid`))
      .all()
      .map(passedOf)
  }

  /**
   * How a step of the log ended that runs outside the guard, which the engine saw itself: the newest of this line in this
   * turn. `undefined`: it cannot tell, and then nothing is written down.
   */
  endPassed({ id: turnId, chatId }: Pick<Turn, 'id' | 'chatId'>, line: string, ended: Aside['ended']): void {
    if (ended === undefined) return
    const said = this.hides(chatId, line)
    const row = this.#db
      .select({ id: passed.id, detail: passed.detail })
      .from(passed)
      .where(and(eq(passed.turnId, turnId), isNull(passed.ended)))
      .orderBy(desc(passed.at), desc(sql`rowid`))
      .all()
      .find(({ detail }) => isKept(detail, said))
    if (row) this.#db.update(passed).set({ ended }).where(eq(passed.id, row.id)).run()
  }

  /** What went on without a question between two times, only whose it was and what Undo puts back. */
  passedBetween(from: number, to: number): Pick<Passed, 'chatId' | 'backupId'>[] {
    return this.#db
      .select({ chatId: passed.chatId, backupId: passed.backupId })
      .from(passed)
      .where(and(gte(passed.at, from), lte(passed.at, to)))
      .all()
  }

  /** What went on without a question, the newest first. A page never ends between two of the same moment. */
  listPassed({ projectId, projectIds, chatId, before, search = '', limit = 100 }: Params<'passed.list'>): {
    passed: Passed[]
    more: boolean
  } {
    const has = (word: string) => {
      const pattern = `%${word.replace(/[\\%_]/g, '\\$&')}%`
      const parts = [passed.title, passed.detail, passed.folder]
      return or(...parts.map((column) => sql`${column} like ${pattern} escape '\\'`))
    }
    const wanted = [
      projectId === undefined ? undefined : eq(passed.projectId, projectId),
      projectIds === undefined ? undefined : inArray(passed.projectId, projectIds),
      chatId === undefined ? undefined : eq(passed.chatId, chatId),
      ...searchWords(search).map(has),
    ]
    const rows = (...of: (SQL | undefined)[]) =>
      this.#db
        .select()
        .from(passed)
        .where(and(...wanted, before === undefined ? undefined : lt(passed.at, before), ...of))
        .orderBy(desc(passed.at), desc(sql`rowid`))
    const first = rows().limit(limit).all()
    const end = first.length < limit ? undefined : first.at(-1)?.at
    const page = end === undefined ? first : rows(gte(passed.at, end)).all()
    const more = end !== undefined && rows(lt(passed.at, end)).limit(1).all().length > 0
    return { passed: page.map(passedOf), more }
  }

  /**
   * Keeps what a turn waits for, because its task is being paused: nobody can answer it until the task goes on. Those of
   * `except` are dropped instead, like a question of Vecdo itself, which it asks again when it comes to it. Gives how many
   * are kept.
   */
  holdDecisions(turnId: string, except: readonly string[] = []): number {
    const waiting = and(eq(decisions.turnId, turnId), eq(decisions.status, 'waiting'))
    const ids = this.#db.select({ id: decisions.id }).from(decisions).where(waiting).all()
    for (const { id } of ids) {
      const status = except.includes(id) ? 'dropped' : 'held'
      this.#db.update(decisions).set({ status, deciding: false }).where(eq(decisions.id, id)).run()
      this.#publishDecision(id)
    }
    if (ids.length > 0) this.#pauseChanges()
    return this.#db
      .select({ id: decisions.id })
      .from(decisions)
      .where(and(eq(decisions.turnId, turnId), eq(decisions.status, 'held')))
      .all().length
  }

  /** What a paused chat waited for and keeps, oldest first. */
  heldDecisions(chatId: string): Decision[] {
    return this.listDecisions({ status: 'held', chatId })
  }

  /** A kept question waits again, in the turn that goes on with its task. `false` when it is not kept any more. */
  reopenDecision(id: string, turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>, bot: Decision['bot'] = null): boolean {
    const accountId = this.findTurn(turn.id)?.accountId ?? turn.accountId
    const { changes } = this.#db
      .update(decisions)
      .set({ status: 'waiting', turnId: turn.id, accountId, bot })
      .where(and(eq(decisions.id, id), eq(decisions.status, 'held'), eq(decisions.chatId, turn.chatId)))
      .run()
    if (changes === 0) return false
    this.#publishDecision(id)
    this.append(turn, { type: 'decision.asked', decisionId: id, title: this.getDecision(id).title })
    this.#pauseChanges()
    return true
  }

  /** What a chat kept is dropped, like when the user writes something new instead of resuming it. Gives what was. */
  dropHeld(chatId: string, ids?: readonly string[]): string[] {
    const held = this.heldDecisions(chatId).filter(({ id }) => !ids || ids.includes(id))
    return this.#holds(
      chatId,
      held.map(({ id }) => id),
      'dropped',
    )
  }

  /** What was dropped there is kept again, for when its task goes on: the user took back why it was dropped. */
  holdAgain(chatId: string, ids: readonly string[]): string[] {
    const dropped = ids.filter((id) => {
      const decision = this.findDecision(id)
      return decision?.chatId === chatId && decision.status === 'dropped'
    })
    return this.#holds(chatId, dropped, 'held')
  }

  #holds(chatId: string, ids: string[], status: 'held' | 'dropped'): string[] {
    for (const id of ids) {
      this.#db.update(decisions).set({ status }).where(eq(decisions.id, id)).run()
      this.#publishDecision(id)
    }
    if (ids.length > 0) {
      this.#chatChanged(chatId)
      this.#pauseChanges()
    }
    return ids
  }

  /**
   * Ends a turn as paused, with what it waits for kept. `cut`: its step could not end first, like when the engine ended.
   * `why`: Vecdo itself paused it.
   */
  pauseTurn(
    turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>,
    by: 'user' | 'account',
    cut: boolean,
    why?: string | undefined,
  ): void {
    const waits = and(eq(decisions.turnId, turn.id), inArray(decisions.status, ['waiting', 'held']))
    const kept = this.#db.select({ id: decisions.id }).from(decisions).where(waits).all().length
    const as = why ? { why } : by === 'user' ? this.#pausedAs(turn) : {}
    this.append(turn, { type: 'turn.paused', by, kept, ...(cut ? { cut } : {}), ...as })
  }

  /**
   * The words with which the user paused a turn, or that they had stopped the work there before it, which only answered
   * them (`SaidEnough.endsAs`). One that they paused while it did something there is a pause like any other.
   */
  #pausedAs({ id, chatId }: Pick<Turn, 'id' | 'chatId'>): Pick<PausedAs, 'said' | 'still'> {
    const stop = this.stopOf(chatId)
    if (!stop?.how || stop.more) return {}
    if (stop.answered === id) return { still: stop.how === 'stop' ? 'stopped' : 'paused' }
    return stop.words && stop.at >= (this.findTurn(id)?.createdAt ?? 0) ? { said: stop.words } : {}
  }

  /** Clients hear about the decision before anything that names it. */
  addDecision(turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>, decision: NewDecision): void {
    this.#insertDecision(turn, decision, { status: 'waiting' })
    this.#publishDecision(decision.id)
    this.append(turn, { type: 'decision.asked', decisionId: decision.id, title: inPlainWords(decision).title })
  }

  /**
   * A permission that nobody is asked, because nothing waits for the user in a task of theirs with full permission
   * (`setsAside`): Vecdo answers it at once, with what allows nothing, so that no app shows a card for it. `settle` says
   * what becomes of it once it can be compared with the list of the user: why it is theirs, and in which way its task
   * does it first. Without a way it is set aside for them, on that list.
   */
  addUnasked(
    turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>,
    decision: NewDecision,
    answer: string,
    settle: (decision: Decision) => { why: string; way: Way | null },
  ): void {
    const { id, title } = decision
    this.#insertDecision(turn, decision, unasked(answer))
    const { why, way } = settle(this.getDecision(id))
    if (way) {
      this.#db.update(decisions).set({ way }).where(eq(decisions.id, id)).run()
      this.#publishDecision(id)
    } else this.#putAside(id, Date.now(), why)
    this.append(turn, { type: 'decision.asked', decisionId: id, title, unasked: true })
    this.append(turn, { type: 'decision.answered', decisionId: id, answer, instead: way ? 'way' : this.#asideNow(id) })
  }

  /**
   * Takes back a permission that waits, because what counts has changed, and it is judged by that as if it came only now
   * (`Decisions.judgeAgain`). Nobody has answered it. Whether it still waited.
   */
  withdrawDecision(id: string): boolean {
    const { changes } = this.#db
      .update(decisions)
      .set({ status: 'dropped', deciding: false })
      .where(and(eq(decisions.id, id), eq(decisions.status, 'waiting')))
      .run()
    if (changes === 0) return false
    this.#publishDecision(id)
    this.#chatChanged(this.getDecision(id).chatId)
    return true
  }

  /** Sets one aside that waits, like when nobody was there who had let its task ask it. Whether it still waited. */
  setAsideNow(id: string, answer: string, why: string): boolean {
    const { changes } = this.#db
      .update(decisions)
      .set({ ...unasked(answer), deciding: false, bot: null })
      .where(and(eq(decisions.id, id), eq(decisions.status, 'waiting')))
      .run()
    if (changes === 0) return false
    this.#putAside(id, Date.now(), why)
    const { turnId } = this.getDecision(id)
    const turn = found('turn', turnId, this.findTurn(turnId))
    this.append(turn, { type: 'decision.answered', decisionId: id, answer, instead: this.#asideNow(id) })
    return true
  }

  /** What a task was only told in a turn to do in this other way, and nobody set aside, the oldest first. */
  toldAnotherWay({ id: turnId, chatId }: Pick<Turn, 'id' | 'chatId'>, way: Way): Decision[] {
    const its = sql`coalesce(${decisions.way}, ${decisions.bot} ->> '$.way') = ${way}`
    return this.#db
      .select()
      .from(decisions)
      .where(and(eq(decisions.chatId, chatId), eq(decisions.turnId, turnId), isNull(decisions.aside), its))
      .orderBy(asc(decisions.createdAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /** The same was left out after all, from when it was wanted on, because its task did not do it in another way either. */
  leaveTold({ id, createdAt }: Pick<Decision, 'id' | 'createdAt'>, why: string): void {
    this.#putAside(id, createdAt, why)
  }

  /** How a chat says what became of a permission that nobody gave: it waits on the list of the user, or it was left out. */
  #asideNow(id: string): 'aside' | 'left' {
    return this.leavesOut(this.getDecision(id).chatId) ? 'left' : 'aside'
  }

  #insertDecision(
    turn: Pick<Turn, 'id' | 'chatId' | 'accountId'>,
    decision: NewDecision,
    now: { status: 'waiting' } | ReturnType<typeof unasked>,
  ): void {
    // At a limit, another account may have gone on with the turn.
    const accountId = this.findTurn(turn.id)?.accountId ?? turn.accountId
    // What an agent asks, and the command or the arguments of a tool that it wants to use, never have a value that the
    // task keeps as a secret, in none of its words: `mysql -p<value>` is asked as `mysql -p🔑 name (hidden)`.
    decision = inPlainWords(this.quoted(turn.chatId, decision))
    const { about = null, trash = null, also = [], consequence = null } = decision
    const row = {
      ...{ ...decision, about, trash, also, consequence, backup: decision.backup ?? null },
      ...{ chatId: turn.chatId, turnId: turn.id, accountId, ...now },
      ...{ lasting: decision.lasting ?? {}, authority: decision.authority ?? null, bot: decision.bot ?? null },
    }
    this.#db
      .insert(decisions)
      .values({ ...row, createdAt: Date.now() })
      .run()
  }

  getDecision(id: string): Decision {
    return found('decision', id, this.findDecision(id))
  }

  findDecision(id: string): Decision | undefined {
    const row = this.#db.select().from(decisions).where(eq(decisions.id, id)).get()
    return row && this.#withAccount(row)
  }

  /**
   * `deleted`: also those of deleted tasks, which are gone for everyone, but whose answers the notes of the project keep
   * (`listAnswers`).
   */
  listDecisions(filter: {
    status?: Decision['status'] | undefined
    chatId?: string | undefined
    deleted?: boolean
  }): Decision[] {
    return this.#db
      .select()
      .from(decisions)
      .where(
        and(
          filter.status ? eq(decisions.status, filter.status) : undefined,
          filter.chatId ? eq(decisions.chatId, filter.chatId) : undefined,
          filter.deleted ? undefined : notInArray(decisions.chatId, this.#deletedChats()),
        ),
      )
      .orderBy(asc(decisions.createdAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /** The migration has given every older decision an account, so the turn is only a net. */
  #withAccount({ accountId, teaches, onPhone: _onPhone, ...decision }: typeof decisions.$inferSelect): Decision {
    return {
      ...decision,
      ...(teaches?.tried && { tried: teaches.tried }),
      ...(teaches?.doneBy && { doneBy: teaches.doneBy }),
      accountId: accountId ?? found('turn', decision.turnId, this.findTurn(decision.turnId)).accountId,
    }
  }

  /** What was decided in the user's place between two times, also in tasks that are deleted since, the oldest first. */
  decidedBetween(from: number, to: number): Decision[] {
    const theirs = or(eq(decisions.byBot, true), eq(decisions.byVecdo, true), eq(decisions.byDecider, true))
    return this.#db
      .select()
      .from(decisions)
      .where(
        and(eq(decisions.status, 'answered'), gte(decisions.answeredAt, from), lte(decisions.answeredAt, to), theirs),
      )
      .orderBy(asc(decisions.answeredAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /** What an answer of the user to a question teaches, as the engine told it when it was asked (learned.ts). */
  teachesOf(id: string): Teaches | null {
    const row = this.#db.select({ teaches: decisions.teaches }).from(decisions).where(eq(decisions.id, id)).get()
    return row?.teaches ?? null
  }

  /** What a phone is told of a question, as whoever asked it said, `null` when they said nothing (phone-view.ts). */
  onPhoneOf(id: string): OnPhone | null {
    const row = this.#db.select({ onPhone: decisions.onPhone }).from(decisions).where(eq(decisions.id, id)).get()
    return row?.onPhone ?? null
  }

  /**
   * What the user was asked between two times, each with what it teaches: not what somebody answered in their place, nor
   * what Vecdo Bot still looks at, nor what they let a task do from their list, about which nobody asked them again.
   */
  askedSince(since: number, until: number): (Teaches | null)[] {
    return this.#db
      .select({ teaches: decisions.teaches, bot: decisions.bot })
      .from(decisions)
      .where(
        and(
          gte(decisions.createdAt, since),
          lt(decisions.createdAt, until),
          eq(decisions.byBot, false),
          eq(decisions.byDecider, false),
          eq(decisions.byVecdo, false),
          isNull(decisions.aside),
        ),
      )
      .all()
      .flatMap(({ teaches, bot }) => (bot?.did === 'looks' ? [] : [teaches]))
  }

  /** What the user allowed again and again, of the projects that are still there. */
  listLearned(): LearnedRow[] {
    return this.#db.select().from(learned).orderBy(asc(learned.changedAt), asc(learned.id)).all()
  }

  findLearned(
    rule: Pick<LearnedRow, 'projectId' | 'category' | 'title' | 'rule' | 'covers' | 'class'>,
  ): LearnedRow | undefined {
    const { projectId, category, title, covers } = rule
    return this.#db
      .select()
      .from(learned)
      .where(
        and(
          ...[eq(learned.projectId, projectId), eq(learned.category, category), eq(learned.title, title)],
          ...[eq(learned.rule, rule.rule), eq(learned.covers, covers), eq(learned.class, rule.class)],
        ),
      )
      .get()
  }

  putLearned(row: LearnedRow): void {
    this.#db.insert(learned).values(row).onConflictDoUpdate({ target: learned.id, set: row }).run()
  }

  /**
   * The answered questions of all tasks of a project, or of one of them, the oldest first, also of tasks that are deleted
   * since. Not the permissions, of which a project has thousands.
   */
  listAnswers(projectId: string, workspaceId?: string): (Decision & { workspaceId: string; task: string })[] {
    const answered = and(eq(decisions.status, 'answered'), eq(decisions.category, 'question'))
    return this.#db
      .select({ decision: decisions, workspace: workspaces, firstTitle: FIRST_TITLE })
      .from(decisions)
      .innerJoin(chats, eq(decisions.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(
        and(eq(workspaces.projectId, projectId), workspaceId ? eq(workspaces.id, workspaceId) : undefined, answered),
      )
      .orderBy(asc(decisions.createdAt))
      .all()
      .map(({ decision, workspace, firstTitle }) => ({
        ...this.#withAccount(decision),
        workspaceId: workspace.id,
        task: calledOf(workspace.name, firstTitle).name,
      }))
  }

  /**
   * Returns whether the answer counts. It does not when another client was faster or the turn has ended. `vecdo`: with
   * the option the agent recommended, because nobody answered in time. `decider`: by the Decider. `fromTerminal`: with
   * `vecdo` in a terminal while an app was known, which counts once. `bot`: by Vecdo Bot, with why, and with the line of
   * its log, which is kept in the same moment, so that its trip wires count every answer whatever happens then. `aside`:
   * it is set aside for the user, on their list.
   */
  answerDecision(
    id: string,
    answer: string,
    by: AnsweredBy = 'user',
    fromTerminal = false,
    bot: { said: BotAnswer; log: BotAction; aside?: boolean } | null = null,
  ): boolean {
    if ((by === 'bot') !== (bot !== null)) throw new Error('What Vecdo Bot answers says why, and only that')
    const chatId = this.findDecision(id)?.chatId
    if (bot && chatId !== undefined) answer = this.hides(chatId, answer)
    const answered = this.#db.transaction((tx) => {
      const { changes } = tx
        .update(decisions)
        .set({
          ...{ status: 'answered', answer, answeredAt: Date.now(), fromTerminal, deciding: false },
          ...{ byVecdo: by === 'vecdo', byDecider: by === 'decider', byBot: by === 'bot' },
          ...(bot && chatId !== undefined ? { bot: this.quoted(chatId, bot.said) } : {}),
        })
        .where(and(eq(decisions.id, id), eq(decisions.status, 'waiting')))
        .run()
      if (changes > 0 && bot) tx.insert(botLog).values(this.#logged(bot.log)).run()
      return changes > 0
    })
    if (!answered) return false
    if (bot?.aside) this.#putAside(id, bot.log.at)
    const decided = this.getDecision(id)
    const turn = found('turn', decided.turnId, this.findTurn(decided.turnId))
    this.#publishDecision(id)
    const itself = answeredItself(decided) ? (isLeftToAgent(answer) ? 'decides' : 'chose') : null
    const instead = bot?.aside ? this.#asideNow(id) : bot?.said.way ? 'way' : itself
    const who = bot
      ? { byBot: true as const, ...(instead ? { instead } : {}) }
      : wasLet(decided)
        ? { instead: 'let' }
        : by === 'vecdo' && isLeftToAgent(answer)
          ? { instead: 'late' }
          : {}
    this.append(turn, { type: 'decision.answered', decisionId: id, answer, ...who })
    return true
  }

  /**
   * Puts a permission on the list of the user, once for each step, however often its task wants that. When more than its
   * words is the same as before, the row that is there stays, so that what they answer is what they read; else this one
   * takes its place. A step that they do not want is not put there again. `itsWhy`: why it is theirs, where Vecdo Bot
   * does not say it with the question itself.
   *
   * With full permission there is no such list, as the owner asked on 2026-12-26: it is left out (`left`), which is
   * written down the same way and asks nobody.
   */
  #putAside(id: string, at: number, itsWhy?: string): void {
    const decision = this.getDecision(id)
    const why = itsWhy ?? decision.bot?.left ?? null
    const folder = this.teachesOf(id)?.folder
    const row = { at, times: 1, ...(folder ? { folder } : {}) }
    const dropped = this.droppedAside(decision)
    const state = this.leavesOut(decision.chatId) ? 'left' : 'open'
    const first = this.#sameAside(decision)
    const isSame = !dropped && first?.aside?.state === state && this.#sameFacts(first, decision)
    if (isSame) this.asideAgain(decision, why, at)
    const of = dropped ?? (isSame ? first : undefined)
    if (of) {
      this.#setAside(id, { state: 'same', ...row, of: of.id })
      return
    }
    if (first?.aside) {
      const isOfFirst = sql`${decisions.aside} ->> '$.of' = ${first.id}`
      const ofThis = { aside: sql`json_set(${decisions.aside}, '$.of', ${id})` }
      this.#db.update(decisions).set(ofThis).where(isOfFirst).run()
      this.#setAside(first.id, { ...first.aside, state: 'same', of: id })
    }
    // The user had let its task do it, and it is not the same any more. Older versions wrote only until when.
    const isChanged = first?.aside?.letAt !== undefined || first?.aside?.until !== undefined
    this.#setAside(id, {
      ...{ state, ...row, times: (first?.aside?.times ?? 0) + 1 },
      ...(isChanged ? { why: `${ASIDE_CHANGED} ${why ?? ''}`.trim() } : itsWhy ? { why: itsWhy } : {}),
    })
  }

  /** Whether what the engine found about two steps with the same words is the same too. */
  #sameFacts(one: Decision, other: Decision): boolean {
    const factsOf = ({ id, consequence, backup }: Decision) => {
      const { parts = null, exact = null } = this.teachesOf(id) ?? {}
      return JSON.stringify([withoutSaid(consequence), backup ?? null, parts, exact])
    }
    return factsOf(one) === factsOf(other)
  }

  /**
   * A task wants a step again that is on the list of the user, and does not get it. The list says why it was so the last
   * time: what nobody could look at at first, Vecdo Bot may have refused since. The one on the list.
   */
  asideAgain(decision: Decision, why: string | null, at: number): Decision | undefined {
    const first = this.#sameAside(decision)
    if (!first?.aside) return first
    // And what gets it done now, which may be another thing than the last time.
    const { doneBy } = decision
    if (doneBy && doneBy !== first.doneBy)
      this.#db
        .update(decisions)
        .set({ teaches: sql`json_set(${decisions.teaches}, '$.doneBy', ${doneBy})` })
        .where(and(eq(decisions.id, first.id), isNotNull(decisions.teaches)))
        .run()
    this.#setAside(first.id, { ...first.aside, at, times: first.aside.times + 1, ...(why ? { why } : {}) })
    return first
  }

  /**
   * What stands so about exactly the same step of the same task, in the same folder: on the list or left out, unless it
   * says else.
   */
  #sameAside(
    { id, chatId, category, title, detail, also }: Decision,
    states: Aside['state'][] = ['open', 'left'],
  ): Decision | undefined {
    const step = [eq(decisions.category, category), eq(decisions.title, title), eq(decisions.also, also)]
    const folder = this.teachesOf(id)?.folder ?? null
    return this.#asideIn(chatId, detail, folder, states, [...step, ne(decisions.id, id)]).at(-1)
  }

  /** What was set aside and stands so, of one task or of the others of its project that are open, the oldest first. */
  asidesOf(chatId: string, states: Aside['state'][], others = false): Decision[] {
    const { projectId } = this.getWorkspace(this.getChat(chatId).workspaceId)
    const there = this.#db
      .select({ id: chats.id })
      .from(chats)
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(eq(workspaces.projectId, projectId), isNull(workspaces.archivedAt), isNull(workspaces.deletedAt)))
    const whose = others
      ? and(ne(decisions.chatId, chatId), inArray(decisions.chatId, there))
      : eq(decisions.chatId, chatId)
    return this.#db
      .select()
      .from(decisions)
      .where(and(inArray(ASIDE_STATE, states), whose))
      .orderBy(asc(decisions.createdAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /** What stands so about this line of a task in this folder, the oldest first. */
  #asideIn(
    chatId: string,
    detail: string | null,
    folder: string | null,
    states: Aside['state'][],
    also: SQL[] = [],
  ): Decision[] {
    return this.#db
      .select()
      .from(decisions)
      .where(
        and(
          ...[eq(decisions.chatId, chatId), inArray(ASIDE_STATE, states), ...also],
          detail === null ? isNull(decisions.detail) : eq(decisions.detail, detail),
          sql`${decisions.teaches} ->> '$.folder' is ${folder}`,
        ),
      )
      .orderBy(asc(decisions.createdAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /**
   * That the user does not want exactly this step of this task: they dropped it from their list, or refused it when it
   * was asked again. Until they write something new there, which may change what they want of it. Also where the engine
   * found that it is the same in other words (`Teaches.dropped`), unless exactly this waits on their list.
   */
  droppedAside(decision: Decision): Decision | undefined {
    const { dropped: id } = this.teachesOf(decision.id) ?? {}
    const inOtherWords = id !== undefined && !this.#sameAside(decision) ? this.findDecision(id) : undefined
    const dropped = inOtherWords ?? this.#sameAside(decision, ['dropped'])
    return dropped && this.#isDropped(dropped) ? dropped : undefined
  }

  /** Whether what they dropped still counts: they wrote nothing there since. */
  #isDropped({ chatId, aside }: Decision): boolean {
    return aside?.state === 'dropped' && this.lastWordAt(chatId) <= aside.at
  }

  /**
   * Whether the user decided on their list that this command runs outside the data guard once, or not at all. That
   * counts before what its agent says this time of where it has to run.
   */
  isOutsideDecided(chatId: string, command: string): boolean {
    const of = [eq(decisions.category, 'guard')]
    const last = this.#asideIn(chatId, this.hides(chatId, command), null, ['allowed', 'dropped'], of).at(-1)
    return last !== undefined && (last.aside?.state === 'allowed' || this.#isDropped(last))
  }

  /** How often a task has wanted a step that is on the list of the user: in all, and in the turn that wants it now. */
  triesAside(decision: Decision): { all: number; here: number } {
    const first = this.#sameAside(decision) ?? this.droppedAside(decision)
    if (!first?.aside) return { all: 0, here: 0 }
    const isOne = or(eq(decisions.id, first.id), sql`${decisions.aside} ->> '$.of' = ${first.id}`)
    const { here } = this.#db
      .select({ here: count() })
      .from(decisions)
      .where(and(eq(decisions.turnId, decision.turnId), isOne))
      .get() ?? { here: 0 }
    return { all: first.aside.times, here }
  }

  /** Whether something waits on the list of the user, itself or as the same step of its task. */
  isOnList(id: string): boolean {
    return this.#standsAs(id) === 'open'
  }

  /** Whether something was left out with full permission, itself or as the same step of its task. */
  isLeftOut(id: string): boolean {
    return this.#standsAs(id) === 'left'
  }

  #standsAs(id: string): Aside['state'] | undefined {
    const { state, of } = this.findDecision(id)?.aside ?? {}
    return state === 'same' && of !== undefined ? this.findDecision(of)?.aside?.state : state
  }

  /**
   * With full permission nothing waits on the list of the user, so what stands there of such a task was left out, also
   * when they turned it on only now. It stays written down, and what its task still needs it tries again. Which.
   */
  leaveOut(): Decision[] {
    const open = this.#db.select().from(decisions).where(eq(ASIDE_STATE, 'open')).all()
    const there = new Map<string, boolean>()
    const isThere = (chatId: string) => {
      const known = there.get(chatId) ?? this.leavesOut(chatId)
      there.set(chatId, known)
      return known
    }
    const those = open.filter(({ chatId }) => isThere(chatId))
    for (const { id, aside } of those) if (aside) this.#setAside(id, { ...aside, state: 'left' })
    return those.map(({ id }) => this.getDecision(id))
  }

  /** The signature that let a task do something from the list counts once: it goes with the state that it made. */
  #setAside(id: string, aside: Aside): void {
    const before = this.findDecision(id)?.aside
    const wasLet = before?.state === 'allowed' && before.of === undefined
    if (wasLet && aside.state !== 'allowed') this.removeGranted(answerSubject(id, PERMISSION.once).what)
    this.#db.update(decisions).set({ aside }).where(eq(decisions.id, id)).run()
    this.#publishDecision(id)
  }

  /** How something that is set aside for the user stands from now on (let-do.ts). */
  changeAside(id: string, changes: Pick<Aside, 'state'> & Partial<Aside>): Decision {
    const decision = this.getDecision(id)
    if (!decision.aside) throw new Error(`${id} was not set aside`)
    let aside: Aside = { ...decision.aside, ...changes }
    if (aside.state === 'open') {
      // Back on the list it stands for itself, whatever let it be asked before. The same step may stand there already,
      // which its task wanted once more meanwhile: once only. With full permission there is no list.
      const { of: _, ...before } = aside
      const itself: Aside = { ...before, state: this.leavesOut(decision.chatId) ? 'left' : 'open' }
      const there = this.#sameAside(decision)
      aside = there ? { ...itself, state: 'same', of: there.id } : itself
    }
    this.#setAside(id, aside)
    return this.getDecision(id)
  }

  /**
   * The same step as one on the list of the user was asked again and is decided now: allowed, so that it is done, or
   * refused by the user. Then it is no longer on their list.
   */
  settleAside(decision: Decision, state: 'used' | 'dropped'): void {
    for (const before of ['open', 'left', 'allowed'] as const) {
      const first = this.#sameAside(decision, [before])
      if (first?.aside) this.#setAside(first.id, { ...first.aside, state, at: Date.now() })
    }
  }

  /**
   * A command goes on now, also without a question, like after the user changed what is asked: it waits no more.
   * `outside`: it ran outside the data guard, and well. One that runs in it says nothing of the same outside of it, which
   * is what an agent tries first. `ended`: what is known of its end already.
   */
  settleRun(chatId: string, line: string, folder: string | null, outside = false, ended?: Aside['ended']): void {
    const of = outside ? [] : [ne(decisions.category, 'guard')]
    for (const { id, aside } of this.#asideIn(
      chatId,
      this.hides(chatId, line),
      folder,
      ['open', 'left', 'allowed'],
      of,
    ))
      if (aside) this.#setAside(id, { ...aside, state: 'used', at: Date.now(), ...(ended ? { ended } : {}) })
  }

  /** The same of a tool, with what it is given, which has no line that says it. */
  settleTool(chatId: string, title: string, detail: string | null): void {
    const of = [eq(decisions.category, 'tool'), eq(decisions.title, title)]
    const given = detail === null ? null : this.hides(chatId, detail)
    for (const { id, aside } of this.#asideIn(chatId, given, null, ['open', 'left', 'allowed'], of))
      if (aside) this.#setAside(id, { ...aside, state: 'used', at: Date.now() })
  }

  /**
   * What stood on the list of the user, or was let by them, and goes on with this command or tool, which was let pass
   * since then: their ids, for `endAside` once it ended. `category`: only of this one, or, with `not`, of every other.
   */
  usedSince(
    { chatId, detail, folder }: Pick<Decision, 'chatId' | 'detail'> & { folder: string | null },
    since: number,
    category: Decision['category'],
    not = false,
  ): string[] {
    const those = [(not ? ne : eq)(decisions.category, category), gte(ASIDE_AT, since)]
    return this.#asideIn(chatId, detail === null ? null : this.hides(chatId, detail), folder, ['used'], those).flatMap(
      ({ id, aside }) => (aside?.ended === undefined ? [id] : []),
    )
  }

  /** How that ended, as the engine saw it itself. `undefined`: it cannot tell, and then nothing is written down. */
  endAside(ids: readonly string[], ended: Aside['ended']): void {
    if (ended === undefined) return
    for (const id of ids) {
      const aside = this.findDecision(id)?.aside
      if (aside?.state === 'used') this.#setAside(id, { ...aside, ended })
    }
  }

  /** What the user let tasks do from their list and was not done yet, in one chat or in all, the oldest first. */
  listLetDo(chatId?: string): Decision[] {
    return this.#db
      .select()
      .from(decisions)
      .where(and(eq(ASIDE_STATE, 'allowed'), chatId === undefined ? undefined : eq(decisions.chatId, chatId)))
      .orderBy(asc(decisions.createdAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /**
   * The steps of a task, or of all, that did not run and may still: on the list of the user, left out, or let by them, but
   * not what they are asked about now. The oldest first.
   */
  listOpenSteps(chatId?: string): Decision[] {
    const states: Aside['state'][] = ['open', 'left', 'allowed']
    const of = chatId === undefined ? undefined : eq(decisions.chatId, chatId)
    return this.#db
      .select()
      .from(decisions)
      .where(and(inArray(ASIDE_STATE, states), notInArray(decisions.status, ['waiting', 'held']), of))
      .orderBy(asc(decisions.createdAt))
      .all()
      .map((row) => this.#withAccount(row))
  }

  /** What is set aside for the user and waits for them, the newest first, but of tasks that were put away or deleted. */
  listAside(most: number): Decision[] {
    return this.#asideNewest('open', most, 0)
  }

  /** What was left out since then with full permission, the newest first: nobody is asked about it. */
  listLeftOut(most: number, since: number): Decision[] {
    return this.#asideNewest('left', most, since)
  }

  #asideNewest(state: Aside['state'], most: number, since: number): Decision[] {
    const open = this.#db
      .select({ id: chats.id })
      .from(chats)
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(isNull(workspaces.archivedAt), isNull(workspaces.deletedAt)))
    return this.#db
      .select()
      .from(decisions)
      .where(and(eq(ASIDE_STATE, state), inArray(decisions.chatId, open), gte(ASIDE_AT, since)))
      .orderBy(desc(ASIDE_AT))
      .limit(most)
      .all()
      .map((row) => this.#withAccount(row))
  }

  /**
   * What Vecdo Bot did with a question that waits, like leaving it to the user, with the line of its log. Whether it
   * still waits: nothing is changed, nor written into the log, once it does not.
   */
  setBotAnswer(id: string, said: BotAnswer, log: BotAction | null = null): boolean {
    const chatId = this.findDecision(id)?.chatId
    if (chatId === undefined) return false
    const changed = this.#db.transaction((tx) => {
      const { changes } = tx
        .update(decisions)
        .set({ bot: this.quoted(chatId, said) })
        .where(and(eq(decisions.id, id), eq(decisions.status, 'waiting')))
        .run()
      if (changes > 0 && log) tx.insert(botLog).values(this.#logged(log)).run()
      return changes > 0
    })
    if (changed) this.#publishDecision(id)
    return changed
  }

  /**
   * Who looks at what the agents of these chats ask before the user is called to it: Vecdo Bot, and else the Decider. A
   * chat in which anything is theirs already is not there, like one with a permission beside a question that the Decider
   * thinks about. `since`: what was asked before then is theirs too, whatever the Decider still does with it.
   */
  lookedAtFirst(since = 0): Map<string, 'bot' | 'decider'> {
    const who = new Map<string, 'bot' | 'decider' | null>()
    for (const decision of this.listDecisions({ status: 'waiting' })) {
      const { chatId, bot, createdAt } = decision
      const isBots = bot?.did === 'looks'
      const before = who.get(chatId)
      if (before === null || !isLookedFirst(decision) || (!isBots && createdAt < since)) who.set(chatId, null)
      else who.set(chatId, isBots || before === 'bot' ? 'bot' : 'decider')
    }
    return new Map([...who].flatMap(([id, first]) => (first ? [[id, first] as const] : [])))
  }

  /** Those of them that Vecdo Bot looks at: none of what they ask is the user's yet. */
  askingBot(): Set<string> {
    return new Set([...this.lookedAtFirst()].flatMap(([id, who]) => (who === 'bot' ? [id] : [])))
  }

  /** The decisions whose id begins so, as Vecdo Bot names them. At most two, which is enough to tell that it is not one. */
  decisionsLike(prefix: string): Decision[] {
    if (!/^[0-9a-f][0-9a-f-]{7,35}$/.test(prefix)) return []
    return this.#db
      .select()
      .from(decisions)
      .where(and(like(decisions.id, `${prefix}%`), notInArray(decisions.chatId, this.#deletedChats())))
      .limit(2)
      .all()
      .map((row) => this.#withAccount(row))
  }

  /**
   * What the user wrote themselves in a chat last, the oldest first: never what Vecdo, the Decider, Vecdo Bot, another
   * task, an automation or a follow-up wrote in their place. `since`: all from then on, and so many of those before it.
   * `id`: of the message. `byVoice`: they said it, and Talk wrote it down. `onPhone`: they wrote it on a phone. Neither
   * asks for what only they decide (`mayAsk`).
   *
   * What is written on a phone, which may be in other hands, never comes in the place of the rest: where some of it is
   * among the last, so many of the rest come, and beside them so many of these. Else a dozen words there would hide a
   * "not yet" of the app from whoever reads the last dozen, like the independent check.
   */
  ownerWords(chatId: string, most: number, since: number | null = null): OwnerWords[] {
    const last = (which?: SQL): OwnerWords[] => {
      const those = and(eq(events.chatId, chatId), this.#byUser(), which)
      const after = since === null ? undefined : and(those, gte(events.at, since))
      const newer = after ? (this.#db.select({ all: count() }).from(events).where(after).get()?.all ?? 0) : 0
      const rows = this.#db
        .select({ event: events.event, at: events.at, seq: events.seq, turnId: events.turnId })
        .from(events)
        .where(those)
        .orderBy(desc(events.seq))
        .limit(most + newer)
        .all()
      return rows.flatMap(({ event, at, seq, turnId }) => {
        if ((event.type !== 'turn.started' || event.woke) && event.type !== 'message.added') return []
        const id = event.type === 'message.added' ? event.id : turnId
        const { text, chips, attachments, byVoice, fromPhone } = event
        const heard = { byVoice: byVoice === true, onPhone: fromPhone !== undefined }
        return event.byCorrection ? [] : [{ id, seq, at, text, chips, attachments, ...heard }]
      })
    }
    const phone = sql`json_extract(${events.event}, '$.fromPhone')`
    const all = last()
    const words = all.some(({ onPhone }) => onPhone) ? [...last(isNull(phone)), ...last(isNotNull(phone))] : all
    return words.toSorted((a, b) => a.seq - b.seq)
  }

  /**
   * What the user wrote in a chat between two times, the oldest first. By its turns, so that in a chat of years nothing else
   * is read for it.
   */
  ownerWordsBetween(chatId: string, from: number, to: number): { seq: number; at: number; text: string }[] {
    const during = and(
      ...[eq(turns.chatId, chatId), lt(turns.createdAt, to)],
      or(isNull(turns.endedAt), gte(turns.endedAt, from)),
    )
    const some = this.#db.select({ id: turns.id }).from(turns).where(during)
    const those = and(inArray(events.turnId, some), this.#byUser(), gte(events.at, from), lt(events.at, to))
    const rows = this.#db.select().from(events).where(those).orderBy(asc(events.seq)).all()
    return rows.flatMap(({ event, at, seq }) =>
      (event.type === 'turn.started' || event.type === 'message.added') && isOwners(event)
        ? [{ seq, at, text: event.text }]
        : [],
    )
  }

  /**
   * When the user last wrote or said something in a chat that may take back a "no" that was said there: never on a phone,
   * where nothing that they write lets anything go on. 0: never.
   */
  lastWordAt(chatId: string): number {
    return this.ownerWords(chatId, 1).findLast(({ onPhone }) => !onPhone)?.at ?? 0
  }

  /** One message of the user by its place in a chat, as `ownerWords` has it. `null`: what stands there is none of theirs. */
  ownerWordAt(chatId: string, seq: number): OwnerWords | null {
    const row = this.eventAt(chatId, seq)
    if (!row || (row.event.type !== 'turn.started' && row.event.type !== 'message.added') || !isOwners(row.event))
      return null
    const { event, at, turnId } = row
    const { text, chips, attachments, byVoice, fromPhone } = event
    return {
      ...{ id: event.type === 'message.added' ? event.id : turnId, seq, at, text, chips, attachments },
      ...{ byVoice: byVoice === true, onPhone: fromPhone !== undefined },
    }
  }

  /** What Vecdo Bot passed on to a task of what the user wrote to it, since a time (`PassedOn`). */
  passedOn(chatId: string, since: number): PassedOn[] {
    const passes = sql`json_extract(${events.event}, '$.passes') is not null`
    const kinds = ['turn.started', 'message.added'].map((kind) => sql`${events.event} like ${`{"type":"${kind}"%`}`)
    return this.#db
      .select({ event: events.event })
      .from(events)
      .where(and(eq(events.chatId, chatId), gte(events.at, since), or(...kinds), passes))
      .all()
      .flatMap(({ event }) =>
        (event.type === 'turn.started' || event.type === 'message.added') && event.byBot ? (event.passes ?? []) : [],
      )
  }

  /**
   * The steps that Vecdo itself showed the user since a time, because they were left out (left-steps.ts), the oldest
   * first: what each is, and where it was shown. `chatId`: those of this task, wherever they were shown. `shownIn`: those
   * that were shown in this chat, of whichever task.
   */
  shownSteps(which: { chatId: string } | { shownIn: string }, since: number): ShownStep[] {
    const { chatId: bot } = this.getBot()
    const places = 'shownIn' in which ? [which.shownIn] : [which.chatId, bot].filter((id) => id !== null)
    const rows = this.#db
      .select({ chatId: events.chatId, seq: events.seq, at: events.at, event: events.event })
      .from(events)
      .where(
        and(
          inArray(events.chatId, [...new Set(places)]),
          gte(events.at, since),
          sql`${events.event} like ${'{"type":"notice"%'}`,
          sql`(json_extract(${events.event}, '$.asks') is not null or json_extract(${events.event}, '$.steps') is not null)`,
        ),
      )
      .orderBy(asc(events.at), asc(events.seq))
      .all()
    return rows.flatMap(({ event, ...place }) => {
      if (event.type !== 'notice') return []
      const { asks = [], steps = [] } = event
      return [...new Set([...steps.map(({ id }) => id), ...asks])].flatMap((id) => {
        const step = this.#db.select().from(decisions).where(eq(decisions.id, id)).get()
        if (!step || ('chatId' in which && step.chatId !== which.chatId)) return []
        const { chatId: ofChat, title, detail, aside, createdAt } = step
        const why = steps.find((one) => one.id === id)?.why ?? ''
        // Once it was left out again since then, only its first time is known.
        const leftAt = aside && aside.at <= place.at ? aside.at : createdAt
        return [{ ...place, id, ofChat, title, detail, folder: aside?.folder, asks: asks.includes(id), leftAt, why }]
      })
    })
  }

  /**
   * What the agents of a chat did since a time, by the names of their steps, the newest first: the commands that they ran
   * and the files that they changed, and nothing that only reads. Not what they only wanted, like a second step that was
   * left out right after the first one: where one did not run, its end says so, which the engine writes (`instead`).
   */
  didSince(chatId: string, since: number): { kind: 'command' | 'edit'; title: string }[] {
    const rowsOf = (type: TurnEvent['type'], ...more: SQL[]) =>
      this.#db
        .select({ seq: events.seq, event: events.event })
        .from(events)
        .where(and(eq(events.chatId, chatId), sql`${events.event} like ${`{"type":"${type}"%`}`, ...more))
        .orderBy(desc(events.seq))
    const begun = rowsOf('tool.started', gte(events.at, since)).limit(DID_STEPS).all()
    const oldest = begun.at(-1)?.seq
    if (oldest === undefined) return []
    const isNotRun = sql`json_extract(${events.event}, '$.instead') is not null`
    const notRun = new Set(
      rowsOf('tool.finished', gt(events.seq, oldest), isNotRun)
        .all()
        .map(({ seq, event: end }) => {
          // Another run of a CLI may name its steps the same, so it is the last one of that name before.
          const isOfIt = ({ type, ...event }: TurnEvent) =>
            type === 'tool.started' && 'id' in event && 'id' in end && event.id === end.id
          return begun.find((one) => one.seq < seq && isOfIt(one.event))?.seq
        }),
    )
    return begun.flatMap(({ seq, event }) =>
      event.type === 'tool.started' && (event.kind === 'command' || event.kind === 'edit') && !notRun.has(seq)
        ? [{ kind: event.kind, title: event.title }]
        : [],
    )
  }

  /**
   * The commands of the agents of a task that ran at some moment between two times, and ended well, as the engine saw each
   * begin and end. One that did not end well may not have run at all, like after a no of the user or Stop.
   */
  ranBetween(workspaceId: string, from: number, until: number): string[] {
    const isOf = (type: TurnEvent['type']) => sql`${events.event} like ${`{"type":"${type}"%`}`
    const steps = this.#db
      .select({ chatId: events.chatId, at: events.at, event: events.event })
      .from(events)
      .innerJoin(chats, eq(events.chatId, chats.id))
      .where(
        and(
          eq(chats.workspaceId, workspaceId),
          gte(events.at, from - RAN_MS),
          lte(events.at, until + RAN_MS),
          or(and(isOf('tool.started'), lte(events.at, until)), isOf('tool.finished')),
        ),
      )
      .orderBy(asc(events.chatId), asc(events.seq))
      .all()
    // Another run of a CLI may name its steps the same, so an end is that of the last one of its name before.
    const begun = new Map<string, string>()
    return steps.flatMap(({ chatId, at, event }) => {
      if (event.type !== 'tool.started' && event.type !== 'tool.finished') return []
      const step = JSON.stringify([chatId, event.id])
      const line = begun.get(step)
      begun.delete(step)
      if (event.type === 'tool.finished') return line !== undefined && event.ok && at >= from ? [line] : []
      if (event.kind === 'command') begun.set(step, event.title)
      return []
    })
  }

  /** What a chat says already that went on because the user had asked for it (`did` of a notice), since a time. */
  toldDone(chatId: string, since: number): DidStep[] {
    return this.#db
      .select({ event: events.event })
      .from(events)
      .where(
        and(
          eq(events.chatId, chatId),
          gte(events.at, since),
          sql`${events.event} like ${'{"type":"notice"%'}`,
          sql`json_extract(${events.event}, '$.did') is not null`,
        ),
      )
      .all()
      .flatMap(({ event }) => (event.type === 'notice' ? (event.did ?? []) : []))
  }

  /** While the Decider thinks about a question that waits. */
  setDeciding(id: string, deciding: boolean): void {
    const { changes } = this.#db
      .update(decisions)
      .set({ deciding })
      .where(and(eq(decisions.id, id), eq(decisions.status, 'waiting')))
      .run()
    if (changes > 0) this.#publishDecision(id)
  }

  addDeciderRun(run: Omit<DeciderRun, 'createdAt' | 'rating' | 'wanted' | 'why' | 'ratedAt'>): DeciderRun {
    const said = this.quoted(run.chatId, run)
    const row = { ...said, rating: null, wanted: null, why: null, ratedAt: null, createdAt: Date.now() }
    this.#db.insert(deciderRuns).values(row).run()
    this.#changed({ kind: 'decider', run: row })
    return row
  }

  changeDeciderRun(id: string, changes: Partial<Omit<DeciderRun, 'id' | 'createdAt'>>): DeciderRun {
    const { chatId } = this.getDeciderRun(id)
    this.#db.update(deciderRuns).set(this.quoted(chatId, changes)).where(eq(deciderRuns.id, id)).run()
    const run = this.getDeciderRun(id)
    this.#changed({ kind: 'decider', run })
    return run
  }

  getDeciderRun(id: string): DeciderRun {
    return found('decider run', id, this.#db.select().from(deciderRuns).where(eq(deciderRuns.id, id)).get())
  }

  /** The newest first. */
  listDeciderRuns({
    chatId,
    decisionId,
    limit = 100,
  }: {
    chatId?: string | undefined
    decisionId?: string | undefined
    limit?: number | undefined
  }) {
    return this.#db
      .select()
      .from(deciderRuns)
      .where(
        and(
          chatId ? eq(deciderRuns.chatId, chatId) : undefined,
          decisionId ? eq(deciderRuns.decisionId, decisionId) : undefined,
          notInArray(deciderRuns.chatId, this.#deletedChats()),
        ),
      )
      .orderBy(desc(deciderRuns.createdAt))
      .limit(limit)
      .all()
  }

  /** How many times the Decider has thought since then, to keep to the limit of the day. Not when it did not run. */
  countDeciderRuns(since: number): number {
    const [row] = this.#db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(deciderRuns)
      .where(and(gte(deciderRuns.createdAt, since), sql`${deciderRuns.status} != 'skipped'`))
      .all()
    return row?.count ?? 0
  }

  /**
   * For each kind of question: how often the Decider answered as the user did, of the times that could be told. The
   * questions of agents, and each thing they asked at the end of a turn.
   */
  agreementByTopic(): Map<DeciderTopic, { agreed: number; total: number }> {
    const counts = new Map<DeciderTopic, { agreed: number; total: number }>()
    const add = (topic: DeciderTopic, agreed: boolean) => {
      const count = counts.get(topic) ?? { agreed: 0, total: 0 }
      counts.set(topic, { agreed: count.agreed + (agreed ? 1 : 0), total: count.total + 1 })
    }
    const rows = this.#db
      .select({
        kind: deciderRuns.kind,
        topic: deciderRuns.topic,
        agreed: deciderRuns.agreed,
        items: deciderRuns.items,
      })
      .from(deciderRuns)
      .where(sql`${deciderRuns.agreed} is not null or ${deciderRuns.items} is not null`)
      .all()
    for (const { kind, topic, agreed, items } of rows) {
      if (kind === 'question' && topic && agreed !== null) add(topic, agreed)
      for (const item of items ?? []) if (item.agreed !== null) add(item.topic, item.agreed)
    }
    return counts
  }

  addLesson(lesson: Omit<DeciderLesson, 'createdAt'>): DeciderLesson {
    // The Decider reads it for every task of the project.
    const text = lesson.runId ? this.quoted(this.getDeciderRun(lesson.runId).chatId, lesson.text) : lesson.text
    const row = { ...lesson, text, createdAt: Date.now() }
    this.#db.insert(deciderLessons).values(row).run()
    return row
  }

  /** What the Decider has learned, the newest first. With a project: those of it and of every project. */
  listLessons(projectId?: string, limit = 500): DeciderLesson[] {
    return this.#db
      .select({
        id: deciderLessons.id,
        projectId: deciderLessons.projectId,
        text: deciderLessons.text,
        runId: deciderLessons.runId,
        createdAt: deciderLessons.createdAt,
      })
      .from(deciderLessons)
      .where(
        and(
          isNull(deciderLessons.removedAt),
          projectId === undefined
            ? undefined
            : or(isNull(deciderLessons.projectId), eq(deciderLessons.projectId, projectId)),
        ),
      )
      .orderBy(desc(deciderLessons.createdAt))
      .limit(limit)
      .all()
  }

  forgetLesson(id: string): void {
    const { changes } = this.#db
      .update(deciderLessons)
      .set({ removedAt: Date.now() })
      .where(and(eq(deciderLessons.id, id), isNull(deciderLessons.removedAt)))
      .run()
    if (changes === 0) throw new RequestError('not_found', 'There is no such lesson')
  }

  /** Each kind of question: how often the Decider answered like the user, since when it answers it, and whether paused. */
  topicStates(): DeciderTopicState[] {
    const counts = this.agreementByTopic()
    const rows = new Map(
      this.#db
        .select()
        .from(deciderTopics)
        .all()
        .map((row) => [row.topic, row]),
    )
    return DeciderTopic.options.map((topic) => ({
      topic,
      ...(counts.get(topic) ?? { agreed: 0, total: 0 }),
      earnedAt: rows.get(topic)?.earnedAt ?? null,
      paused: rows.get(topic)?.paused ?? false,
    }))
  }

  /** The Decider answers a kind of question by itself from now on. Returns whether that is new. */
  markEarned(topic: DeciderTopic): boolean {
    const known = this.#db.select().from(deciderTopics).where(eq(deciderTopics.topic, topic)).get()
    if (known?.earnedAt) return false
    this.#db
      .insert(deciderTopics)
      .values({ topic, earnedAt: Date.now() })
      .onConflictDoUpdate({ target: deciderTopics.topic, set: { earnedAt: Date.now() } })
      .run()
    return true
  }

  pauseTopic(topic: DeciderTopic, paused: boolean): DeciderTopicState {
    this.#db
      .insert(deciderTopics)
      .values({ topic, paused })
      .onConflictDoUpdate({ target: deciderTopics.topic, set: { paused } })
      .run()
    return this.topicStates().find((state) => state.topic === topic) as DeciderTopicState
  }

  /** The project that a chat works in. */
  projectOf(chatId: string): string {
    const row = this.#db
      .select({ projectId: workspaces.projectId })
      .from(chats)
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(eq(chats.id, chatId))
      .get()
    return found('chat', chatId, row).projectId
  }

  addAllowed(allowed: Omit<Allowed, 'createdAt'>): Allowed {
    const row = { ...allowed, createdAt: Date.now() }
    this.#db.insert(allowedCommands).values(row).run()
    this.#changed({ kind: 'allowed', allowed: row })
    return row
  }

  /** Exactly the same command, or for a tool the same tool. Only a rule that a device of the user granted counts. */
  findAllowed(projectId: string, { category, title, detail }: Pick<Allowed, 'category' | 'title' | 'detail'>) {
    return this.#db
      .select()
      .from(allowedCommands)
      .where(
        and(
          eq(allowedCommands.projectId, projectId),
          eq(allowedCommands.category, category),
          detail === null ? eq(allowedCommands.title, title) : eq(allowedCommands.detail, detail),
        ),
      )
      .all()
      .find((row) => this.isGranted(allowedSubject(row.projectId, row)))
  }

  /** `stored`: also the rules that no device granted, which count for nothing. */
  listAllowed(projectId?: string, stored = false): Allowed[] {
    return this.#db
      .select()
      .from(allowedCommands)
      .where(projectId ? eq(allowedCommands.projectId, projectId) : undefined)
      .orderBy(asc(allowedCommands.createdAt))
      .all()
      .filter((row) => stored || this.isGranted(allowedSubject(row.projectId, row)))
  }

  /** Removing it again changes nothing, like every repeated request. */
  removeAllowed(id: string): void {
    const row = this.#db.select().from(allowedCommands).where(eq(allowedCommands.id, id)).get()
    const { changes } = this.#db.delete(allowedCommands).where(eq(allowedCommands.id, id)).run()
    if (row) {
      // What granted it grants nothing once it was taken back, unless another row says the same.
      const { what } = allowedSubject(row.projectId, row)
      const same = this.listAllowed(row.projectId, true).some(
        (other) => allowedSubject(other.projectId, other).what === what,
      )
      if (!same) this.removeGranted(what)
    }
    if (changes > 0) this.#changed({ kind: 'removed', what: 'allowed', id })
  }

  // ---- The devices of the user, and what they granted (devices.ts) ----

  listDevices(): StoredDevice[] {
    return this.#db.select().from(devices).orderBy(asc(devices.addedAt)).all()
  }

  putDevice(device: StoredDevice): void {
    this.#db.insert(devices).values(device).onConflictDoUpdate({ target: devices.id, set: device }).run()
  }

  seenDevice(id: string, seenAt: number): void {
    this.#db.update(devices).set({ seenAt }).where(eq(devices.id, id)).run()
  }

  removeDevice(id: string): void {
    this.#db.delete(devices).where(eq(devices.id, id)).run()
  }

  /** Keeps a request that granted something, and what it granted, in place of what was granted under the same names. */
  keepGranted(proof: StoredProof, subjects: readonly Subject[]): void {
    if (subjects.length === 0) return
    this.#db.transaction((tx) => {
      tx.insert(proofs).values(proof).onConflictDoNothing().run()
      for (const { what, value } of subjects) {
        tx.insert(granted)
          .values({ what, value, proofId: proof.id })
          .onConflictDoUpdate({ target: granted.what, set: { value, proofId: proof.id } })
          .run()
      }
    })
    this.#forgetProofs()
  }

  /** What is granted under this name, with the request that granted it. */
  findGranted(what: string): { value: string; proof: StoredProof } | undefined {
    return this.#db
      .select({ value: granted.value, proof: proofs })
      .from(granted)
      .innerJoin(proofs, eq(proofs.id, granted.proofId))
      .where(eq(granted.what, what))
      .get()
  }

  /** Whether an app of the user signed the words of this message when they wrote it (`WORDS`). */
  hasWords(messageId: string): boolean {
    const row = this.findGranted(wordsSubject(messageId, '').what)
    return row !== undefined && this.isGranted(wordsSubject(messageId, row.value))
  }

  /** Forgets what the user wrote before a time, when nothing goes by it any more: their messages stay as they are. */
  forgetWords(before: number): void {
    const old = this.#db
      .select({ id: proofs.id })
      .from(proofs)
      .where(and(eq(proofs.method, WORDS), lt(proofs.at, before)))
    const { changes } = this.#db.delete(granted).where(inArray(granted.proofId, old)).run()
    if (changes > 0) this.#forgetProofs()
  }

  removeGranted(what: string): void {
    const { changes } = this.#db.delete(granted).where(eq(granted.what, what)).run()
    if (changes > 0) this.#forgetProofs()
  }

  /** The scripts that the user let run for the rest of a task, in each of its chats, end with it (script-for-task.ts). */
  #forgetScripts(workspaceId: string): void {
    for (const { id } of this.#db
      .select({ id: chats.id })
      .from(chats)
      .where(eq(chats.workspaceId, workspaceId))
      .all()) {
      const { what } = scriptSubject(id, '')
      const isIts = and(gte(granted.what, what), lt(granted.what, `${what}\uffff`))
      for (const each of this.#db.select({ what: granted.what }).from(granted).where(isIts).all())
        this.removeGranted(each.what)
    }
  }

  /** Requests that grant nothing any more are not kept. */
  #forgetProofs(): void {
    this.#db
      .delete(proofs)
      .where(notInArray(proofs.id, this.#db.select({ id: granted.proofId }).from(granted)))
      .run()
  }

  /** The answers that count for a whole task, of tasks that are still there: what a first app takes over. */
  answersWith(answers: readonly string[]): { id: string; answer: string; title: string }[] {
    return this.#db
      .select({ id: decisions.id, answer: decisions.answer, title: decisions.title })
      .from(decisions)
      .where(
        and(
          eq(decisions.status, 'answered'),
          inArray(decisions.answer, [...answers]),
          notInArray(decisions.chatId, this.#deletedChats()),
        ),
      )
      .all()
      .map(({ id, answer, title }) => ({ id, answer: answer ?? '', title }))
  }

  addMcpServer(server: Omit<StoredMcpServer, 'createdAt' | 'trusted' | 'folders'>): StoredMcpServer {
    const twin = this.listMcpServers().find((s) => s.name === server.name && s.id !== server.id)
    if (twin) throw new RequestError('invalid', `There is a server "${server.name}" already`)
    this.#db
      .insert(mcpServers)
      .values({ ...server, createdAt: Date.now() })
      .onConflictDoNothing()
      .run()
    return this.getMcpServer(server.id)
  }

  getMcpServer(id: string): StoredMcpServer {
    return found('MCP server', id, this.#db.select().from(mcpServers).where(eq(mcpServers.id, id)).get())
  }

  listMcpServers(): StoredMcpServer[] {
    return this.#db.select().from(mcpServers).orderBy(asc(mcpServers.createdAt)).all()
  }

  changeMcpServer(id: string, fields: Partial<Pick<StoredMcpServer, 'trusted' | 'folders'>>): StoredMcpServer {
    this.getMcpServer(id)
    this.#db.update(mcpServers).set(fields).where(eq(mcpServers.id, id)).run()
    return this.getMcpServer(id)
  }

  removeMcpServer(id: string): void {
    this.#db.delete(mcpServers).where(eq(mcpServers.id, id)).run()
  }

  /**
   * What was asked, answered or decided in the tasks of a project, or of all with `projectId` null, with all the words in
   * it. The newest first, without the turn that asks, when one asks.
   */
  searchHistory(projectId: string | null, query: string, limit: number, besides: string | null): Found[] {
    const words = searchWords(query)
    if (words.length === 0) return []
    const pattern = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`
    const all = (column: Parameters<typeof like>[0]) =>
      and(...words.map((word) => sql`${column} like ${pattern(word)} escape '\\'`))
    // Deleted tasks are gone for agents too.
    const ofProject = and(
      isNull(workspaces.deletedAt),
      projectId === null ? undefined : eq(workspaces.projectId, projectId),
    )
    const notAsking = besides === null ? undefined : sql`${turns.id} != ${besides}`
    const turnRows = this.#db
      .select({ turn: turns, workspace: workspaces, firstTitle: FIRST_TITLE })
      .from(turns)
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(ofProject, notAsking, or(all(turns.text), all(turns.result))))
      .orderBy(desc(turns.createdAt))
      .limit(limit)
      .all()
    const decisionRows = this.#db
      .select({ decision: decisions, workspace: workspaces, firstTitle: FIRST_TITLE })
      .from(decisions)
      .innerJoin(chats, eq(decisions.chatId, chats.id))
      .innerJoin(workspaces, eq(chats.workspaceId, workspaces.id))
      .where(and(ofProject, eq(decisions.status, 'answered'), or(all(decisions.title), all(decisions.answer))))
      .orderBy(desc(decisions.createdAt))
      .limit(limit)
      .all()
    type Row = { workspace: typeof workspaces.$inferSelect; firstTitle: string | null }
    const task = ({ workspace: { id, name, branch }, firstTitle }: Row, chatId: string) => ({
      chatId,
      workspaceId: id,
      task: calledOf(name, firstTitle).name,
      branch,
    })
    const hasAll = (text: string | null) => words.every((word) => text?.toLowerCase().includes(word.toLowerCase()))
    return [
      ...turnRows.flatMap(({ turn, ...its }) => [
        // Not what Vecdo wrote itself, like to wake a chat, in which tasks are quoted: nobody asked that.
        ...(hasAll(turn.text) && !this.begunByVecdo(turn.id)
          ? [
              {
                ...{ ...task(its, turn.chatId), turnId: turn.id, at: turn.createdAt },
                ...{ what: 'asked' as const, text: turn.text },
                onPhone: this.startOf(turn.id)?.fromPhone !== undefined,
              },
            ]
          : []),
        ...(hasAll(turn.result)
          ? [
              {
                ...{ ...task(its, turn.chatId), turnId: turn.id },
                at: turn.endedAt ?? turn.createdAt,
                what: 'answered' as const,
                text: turn.result ?? '',
              },
            ]
          : []),
      ]),
      ...decisionRows.map(({ decision, ...its }) => ({
        ...{ ...task(its, decision.chatId), turnId: null },
        at: decision.answeredAt ?? decision.createdAt,
        what: 'decided' as const,
        text: `${decision.title} → ${decision.answer}${notTheirs(decision)}`,
      })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
      .map((found) => this.quoted(found.chatId, found))
  }

  // ---- Automations ----

  /** The automations that are not removed, the first made first, each with its newest run. */
  listAutomations(): Automation[] {
    return this.#db
      .select()
      .from(automations)
      .where(isNull(automations.removedAt))
      .orderBy(asc(automations.createdAt))
      .all()
      .map((row) => this.#automation(row))
  }

  findAutomation(id: string): Automation | undefined {
    const row = this.#db
      .select()
      .from(automations)
      .where(and(eq(automations.id, id), isNull(automations.removedAt)))
      .get()
    return row && this.#automation(row)
  }

  getAutomation(id: string): Automation {
    return found('automation', id, this.findAutomation(id))
  }

  #automation({ removedAt: _, watch: __, outside: ___, ...row }: typeof automations.$inferSelect): Automation {
    const [lastRun = null] = this.listAutomationRuns(row.id, 1)
    const blindSince = this.#blind.get(row.id)
    return { ...row, lastRun, ...(blindSince === undefined ? {} : { blindSince }) }
  }

  #automationChanged(id: string): Automation {
    const automation = this.getAutomation(id)
    this.#changed({ kind: 'automation', automation })
    return automation
  }

  /** The task from which text of outside may be in the words of an automation, see `saveAutomation`. */
  outsideIn(automationId: string): string | null {
    const row = this.#db
      .select({ outside: automations.outside })
      .from(automations)
      .where(eq(automations.id, automationId))
    return row.get()?.outside ?? null
  }

  /**
   * Makes an automation, or changes it. Its times count from now when it is made or they change, so that a time that has
   * passed already does not run at once. The same request again changes nothing. `outside`: the task from which text of
   * outside may be in its words, which stays with it like the mark of a chat (`markOutside`). `on`: turned on or off too
   * (`switchAutomation`).
   */
  saveAutomation(
    params: Params<'automation.save'> & { branch: string | null; outside?: string | null | undefined; on?: boolean },
    now = Date.now(),
  ): Automation {
    const { id, projectId, name, prompt, schedule, accountId, model, branch, outside, on } = params
    const trigger = params.trigger ?? { kind: 'schedule' as const }
    const fields = {
      ...{ projectId, name, prompt, schedule, trigger, accountId, model, branch },
      ...{ mode: params.mode ?? ('ask' as const), from: params.from ?? null, repositories: params.repositories ?? [] },
      ...{ effort: params.effort ?? null, ...(outside ? { outside } : {}) },
    }
    const before = this.#db.select().from(automations).where(eq(automations.id, id)).get()
    if (before?.removedAt) throw new RequestError('invalid', `"${before.name}" was removed`)
    if (!before) {
      this.#db
        .insert(automations)
        .values({ id, ...fields, on: on ?? true, stopped: null, since: now, createdAt: now })
        .run()
      return this.#automationChanged(id)
    }
    // One that waited for something else had times that started nothing, so they count from now too.
    const timesOf = (one: Pick<Automation, 'schedule' | 'trigger'>) =>
      JSON.stringify([one.trigger.kind, sortedSchedule(one.schedule)])
    const sameTimes = timesOf(before) === timesOf({ schedule, trigger })
    // What another trigger, or another place, waits for starts again from what is there now.
    const sameWatch = JSON.stringify(before.trigger) === JSON.stringify(trigger) && before.projectId === projectId
    this.#db
      .update(automations)
      .set({
        ...{ ...fields, ...(sameTimes ? {} : { since: now }), ...(sameWatch ? {} : { watch: null }) },
        ...(on === undefined || on === before.on ? {} : switched(before, on, now, sameWatch ? before.watch : null)),
      })
      .where(eq(automations.id, id))
      .run()
    return this.#automationChanged(id)
  }

  /** What the watcher of an automation knows, `null` before its first look. */
  getWatch(id: string): WatchState | null {
    return (
      this.#db.select({ watch: automations.watch }).from(automations).where(eq(automations.id, id)).get()?.watch ?? null
    )
  }

  setWatch(id: string, watch: WatchState): void {
    this.#db.update(automations).set({ watch }).where(eq(automations.id, id)).run()
  }

  /** The watcher of an automation could not look now, or it could with `null`. Clients hear of it when that changes. */
  setBlind(id: string, at: number | null): void {
    if ((at === null) === !this.#blind.has(id)) return
    if (at === null) this.#blind.delete(id)
    else this.#blind.set(id, at)
    this.#automationChanged(id)
  }

  /** The watcher of an automation starts again from nothing, and what waited for a run is gone. */
  forgetWatch(id: string): void {
    this.#db.update(automations).set({ watch: null }).where(eq(automations.id, id)).run()
  }

  /**
   * On, with its times counting from now, or off. Turned on, it forgets why Vecdo turned it off. What one waits for counts
   * from now too, but where Vecdo turned it off itself: what came meanwhile it still gets, except files, which nothing watches
   * while it is off.
   */
  switchAutomation(id: string, on: boolean, now = Date.now()): Automation {
    this.#blind.delete(id)
    const automation = this.getAutomation(id)
    if (automation.on === on) return automation
    this.#db
      .update(automations)
      .set(switched(automation, on, now, this.getWatch(id)))
      .where(eq(automations.id, id))
      .run()
    return this.#automationChanged(id)
  }

  /** Vecdo turns it off itself, and says why, like after a run that could not start. */
  stopAutomation(id: string, why: string): Automation {
    this.getAutomation(id)
    this.#db.update(automations).set({ on: false, stopped: why }).where(eq(automations.id, id)).run()
    const { time, turnedOff } = this.getAway()
    if (time && time.to === null) this.changeAway({ turnedOff: { ...turnedOff, [id]: Date.now() } })
    return this.#automationChanged(id)
  }

  /** The tasks of its runs stay, like other tasks. */
  removeAutomation(id: string): void {
    this.getAutomation(id)
    this.#db.update(automations).set({ removedAt: Date.now() }).where(eq(automations.id, id)).run()
    this.#changed({ kind: 'removed', what: 'automation', id })
  }

  /**
   * Adds a run. A time of the schedule has one run at most, so another for the same time, like from a second look of the
   * engine, gives the one that is there, and so does the same id again.
   */
  addAutomationRun(
    run: Omit<AutomationRun, 'createdAt' | 'nothing' | 'news'> & { turnId: string | null; news?: News[] },
  ): AutomationRun {
    const same = this.findAutomationRun(run.id)
    if (same) return same
    const inserted = this.#db
      .insert(automationRuns)
      .values({ ...run, createdAt: Date.now() })
      .onConflictDoNothing()
      .returning({ id: automationRuns.id })
      .all()
    if (inserted.length === 0 && run.dueAt !== null) {
      const due = and(eq(automationRuns.automationId, run.automationId), eq(automationRuns.dueAt, run.dueAt))
      const row = this.#db.select().from(automationRuns).where(due).get()
      if (row) return runOf(row)
    }
    this.#automationChanged(run.automationId)
    return this.getAutomationRun(run.id)
  }

  changeAutomationRun(id: string, changes: Pick<AutomationRun, 'status' | 'reason'>): AutomationRun {
    const run = this.getAutomationRun(id)
    this.#db.update(automationRuns).set(changes).where(eq(automationRuns.id, id)).run()
    if (this.findAutomation(run.automationId)) this.#automationChanged(run.automationId)
    return this.getAutomationRun(id)
  }

  /** The run whose task has this chat. */
  runOfChat(chatId: string): AutomationRun | undefined {
    const row = this.#db.select().from(automationRuns).where(eq(automationRuns.chatId, chatId)).get()
    return row && runOf(row)
  }

  /**
   * Whether the user wrote in a task themselves, also while it worked: then it is theirs too, and Vecdo does not put it
   * away by itself. What Vecdo, the Decider or an automation sent does not count, nor the words with which Vecdo goes on
   * when the user resumes what they paused, like every task at "Resume all".
   */
  userWrote(workspaceId: string): boolean {
    const type = sql`json_extract(${events.event}, '$.type')`
    const byVecdo = sql`json_extract(${events.event}, '$.byVecdo') is 1`
    const byUser = or(
      and(sql`${type} = 'message.added'`, not(byVecdo)),
      and(
        sql`${type} = 'turn.started'`,
        sql`json_extract(${events.event}, '$.byDecider') is not 1`,
        not(byVecdo),
        sql`json_extract(${events.event}, '$.resumed') is not 1`,
        sql`json_extract(${events.event}, '$.automationId') is null`,
        sql`json_extract(${events.event}, '$.followUp') is null`,
      ),
    )
    const row = this.#db
      .select({ seq: events.seq })
      .from(events)
      .innerJoin(chats, eq(chats.id, events.chatId))
      .where(and(eq(chats.workspaceId, workspaceId), byUser))
      .limit(1)
      .get()
    return row !== undefined
  }

  /** What the user keeps for later, the newest first. */
  listIdeas(): Idea[] {
    return this.#ideas().orderBy(desc(ideas.createdAt)).all()
  }

  findIdea(id: string): Idea | undefined {
    return this.#ideas().where(eq(ideas.id, id)).get()
  }

  #ideas() {
    const { additions: _, ...columns } = getTableColumns(ideas)
    return this.#db.select(columns).from(ideas)
  }

  /** What was added at the end of an idea, the oldest first. */
  additionsTo(id: string): IdeaAddition[] {
    const row = this.#db.select({ all: ideas.additions }).from(ideas).where(eq(ideas.id, id)).get()
    return row?.all ?? []
  }

  /** Adds an idea, or puts this in the place of the one with its id. `additions`: those of it by now, when they change. */
  saveIdea(idea: Idea, additions?: IdeaAddition[]): Idea {
    const row = additions ? { ...idea, additions } : idea
    this.#db.insert(ideas).values(row).onConflictDoUpdate({ target: ideas.id, set: row }).run()
    this.#changed({ kind: 'idea', idea })
    return idea
  }

  removeIdea(id: string): void {
    this.#db.delete(ideas).where(eq(ideas.id, id)).run()
    this.#changed({ kind: 'removed', what: 'idea', id })
  }

  /** How the user likes to work, the first noticed first. */
  listPreferences(): Preference[] {
    return this.#db.select().from(preferences).orderBy(asc(preferences.createdAt)).all()
  }

  findPreference(id: string): Preference | undefined {
    return this.#db.select().from(preferences).where(eq(preferences.id, id)).get()
  }

  savePreference(preference: Preference): Preference {
    const there = { target: preferences.id, set: preference }
    this.#db.insert(preferences).values(preference).onConflictDoUpdate(there).run()
    this.#changed({ kind: 'preference', preference })
    return preference
  }

  /** An old one that does not count. Clients find it gone when they ask again. */
  dropPreference(id: string): void {
    this.#db.delete(preferences).where(eq(preferences.id, id)).run()
  }

  /** Everything that was said in a chat, oldest first: to read who wrote what. */
  saidIn(chatId: string): { turnId: string; event: TurnEvent }[] {
    return this.#db
      .select({ turnId: events.turnId, event: events.event })
      .from(events)
      .where(
        and(
          eq(events.chatId, chatId),
          sql`json_extract(${events.event}, '$.type') in ('turn.started', 'message.added', 'text.delta', 'notice')`,
        ),
      )
      .orderBy(asc(events.seq))
      .all()
  }

  /** What the engine kept before commands took it away and proved, the newest first. Never one that is still made. */
  listBackups(): Backup[] {
    return this.keptRows()
      .filter(({ status }) => status !== 'making')
      .map(backupOf)
  }

  /** Every row of the backups, also one that is still made, with what only the engine reads, the newest first. */
  keptRows(): KeptRow[] {
    return this.#db.select().from(keptBackups).orderBy(desc(keptBackups.createdAt)).all()
  }

  findKept(id: string): KeptRow | undefined {
    return this.#db.select().from(keptBackups).where(eq(keptBackups.id, id)).get()
  }

  /** Writes a backup down, or how it is now. Clients hear of it once it is proven. */
  saveKept(kept: KeptRow): Backup {
    // What exactly it holds stays as it is, which only the engine reads, to put it back.
    const { chatId, command, what, detail } = kept
    const row = chatId === null ? kept : { ...kept, ...this.quoted(chatId, { command, what, detail }) }
    this.#db.insert(keptBackups).values(row).onConflictDoUpdate({ target: keptBackups.id, set: row }).run()
    const backup = backupOf(row)
    if (row.status !== 'making') this.#changed({ kind: 'backup', backup })
    return backup
  }

  /** Clients hear of it only when they knew it: not of one that was still made. */
  dropKept(id: string): void {
    const known = this.findKept(id)?.status !== 'making'
    const { changes } = this.#db.delete(keptBackups).where(eq(keptBackups.id, id)).run()
    if (changes > 0 && known) this.#changed({ kind: 'removed', what: 'backup', id })
  }

  /** The cards that Vecdo Bot prepared for the user, the newest first (`cards.ts`). */
  listCards(limit: number): StoredCard[] {
    return this.#db.select().from(botCards).orderBy(desc(botCards.at), desc(sql`rowid`)).limit(limit).all()
  }

  /** Those that wait for the user, and those that Vecdo does now, the oldest first. */
  openCards(): StoredCard[] {
    const open = inArray(botCards.state, ['open', 'doing'])
    return this.#db.select().from(botCards).where(open).orderBy(asc(botCards.at)).all()
  }

  findCard(id: string): StoredCard | undefined {
    return this.#db.select().from(botCards).where(eq(botCards.id, id)).get()
  }

  addCard(card: StoredCard): void {
    this.#db.insert(botCards).values(card).run()
    this.#changed({ kind: 'card', card: cardOf(card) })
  }

  /** What a card says and stands for never changes, only what became of it. */
  changeCard(id: string, changes: Partial<Omit<StoredCard, 'id' | 'kind' | 'change' | 'words'>>): StoredCard {
    this.#db.update(botCards).set(changes).where(eq(botCards.id, id)).run()
    const card = found('card', id, this.findCard(id))
    this.#changed({ kind: 'card', card: cardOf(card) })
    return card
  }

  /** What a project has on this computer for its work, the first seen first (`local-setup.ts`). */
  localThings(projectId?: string): LocalRow[] {
    return this.#db
      .select()
      .from(localThings)
      .where(projectId === undefined ? undefined : eq(localThings.projectId, projectId))
      .orderBy(asc(localThings.seenAt), asc(sql`rowid`))
      .all()
  }

  findLocal(id: string): LocalRow | undefined {
    return this.#db.select().from(localThings).where(eq(localThings.id, id)).get()
  }

  saveLocal(row: LocalRow): LocalRow {
    this.#db.insert(localThings).values(row).onConflictDoUpdate({ target: localThings.id, set: row }).run()
    this.#changed({ kind: 'local', projectId: row.projectId })
    return row
  }

  dropLocal({ id, projectId }: Pick<LocalRow, 'id' | 'projectId'>): void {
    const { changes } = this.#db.delete(localThings).where(eq(localThings.id, id)).run()
    if (changes > 0) this.#changed({ kind: 'local', projectId })
  }

  /**
   * Stores something that a chat is to be told, before anything is sent. The same `id` is stored once. `again`: one that
   * was dropped waits again, like a task that Vecdo was going to go on with and then could not. Whether it waits now.
   */
  addWake(wake: Pick<Wake, 'id' | 'chatId' | 'kind' | 'about' | 'dueAt'>, again = false): boolean {
    const row = {
      ...wake,
      status: 'waiting' as const,
      reason: null,
      turnId: null,
      createdAt: Date.now(),
      endedAt: null,
    }
    const { changes } = this.#db.insert(wakes).values(row).onConflictDoNothing().run()
    if (changes > 0 || !again) return changes > 0
    const dropped = and(eq(wakes.id, wake.id), eq(wakes.status, 'dropped'))
    const waits = { status: 'waiting' as const, reason: null, endedAt: null, turnId: null, dueAt: wake.dueAt }
    return this.#db.update(wakes).set(waits).where(dropped).run().changes > 0
  }

  /** What the wake queue holds, oldest first: of a chat that is told, of the turn that told it, or with a status. */
  listWakes(
    of: { chatId?: string | undefined; turnId?: string | undefined; status?: Wake['status'][] | undefined } = {},
  ): Wake[] {
    const { chatId, turnId, status } = of
    return this.#db
      .select()
      .from(wakes)
      .where(
        and(
          chatId ? eq(wakes.chatId, chatId) : undefined,
          turnId ? eq(wakes.turnId, turnId) : undefined,
          status ? inArray(wakes.status, status) : undefined,
        ),
      )
      .orderBy(asc(wakes.createdAt), asc(wakes.id))
      .all()
  }

  /**
   * What a turn told its chat of, when Vecdo began it itself to wake the chat (`Wakes`): none of its words are the
   * user's. From the first event of the turn, which stays when the queue has forgotten it. `null` for every other turn.
   */
  wokeOf(turnId: string): Woke | null {
    return this.startOf(turnId)?.woke ?? null
  }

  /**
   * Whether Vecdo wrote what a turn began with: news that woke the chat, what the user let its task do, or that it goes on
   * because nobody answered what it asked.
   */
  begunByVecdo(turnId: string): 'woke' | 'letDo' | 'docs' | 'wentOn' | null {
    const { woke, letDo, wentOn } = this.startOf(turnId) ?? {}
    if (woke) return 'woke'
    if (letDo) return letDo.docs ? 'docs' : 'letDo'
    return wentOn ? 'wentOn' : null
  }

  /** Whether Vecdo Bot started a task: it wrote the first message there. */
  startedByBot(workspaceId: string): boolean {
    const first = this.#db
      .select({ id: turns.id })
      .from(turns)
      .innerJoin(chats, eq(turns.chatId, chats.id))
      .where(eq(chats.workspaceId, workspaceId))
      .orderBy(asc(turns.createdAt), sql`${turns}.rowid`)
      .limit(1)
      .get()
    return first !== undefined && this.startOf(first.id)?.byBot === true
  }

  /** How a turn began, like by whom. */
  startOf(turnId: string): Extract<TurnEvent, { type: 'turn.started' }> | null {
    const first = this.#db
      .select({ event: events.event })
      .from(events)
      .where(eq(events.turnId, turnId))
      .orderBy(asc(events.seq))
      .limit(1)
      .get()
    return first?.event.type === 'turn.started' ? first.event : null
  }

  /**
   * Forgets what was sent or dropped before a time, but not that a main chat heard of the last turn of a task: only that
   * says that what the task asks was passed on (`readBy` in while-away.ts).
   */
  forgetWakes(before: number): void {
    const last = this.listChats().flatMap(({ lastTurn }) => lastTurn?.id ?? [])
    const about = sql`json_extract(${wakes.about}, '$.turnId')`
    const isOver = or(eq(wakes.status, 'dropped'), ne(wakes.kind, 'task.finished'), notInArray(about, last))
    const done = and(inArray(wakes.status, ['sent', 'dropped']), lt(wakes.endedAt, before), isOver)
    this.#db.delete(wakes).where(done).run()
  }

  changeWakes(ids: string[], changes: Partial<Pick<Wake, 'status' | 'reason' | 'dueAt' | 'turnId' | 'endedAt'>>): void {
    if (ids.length > 0) this.#db.update(wakes).set(changes).where(inArray(wakes.id, ids)).run()
  }

  findWake(id: string): Wake | undefined {
    return this.#db.select().from(wakes).where(eq(wakes.id, id)).get()
  }

  /** What any chat was told about a turn, or is to be told. */
  wakesAbout(turnId: string): Wake[] {
    const about = eq(sql`json_extract(${wakes.about}, '$.turnId')`, turnId)
    return this.#db.select().from(wakes).where(about).all()
  }

  /** How often chats were told something of a kind about a turn. */
  countWakes(kind: string, turnId: string): number {
    const about = eq(sql`json_extract(${wakes.about}, '$.turnId')`, turnId)
    const told = and(eq(wakes.status, 'sent'), eq(wakes.kind, kind), about)
    return this.#db.select({ id: wakes.id }).from(wakes).where(told).all().length
  }

  /**
   * When the user last wrote themselves within some events, like those of one turn. Not what Vecdo, the Decider, an
   * automation, a follow-up or the agent of another task wrote, nor the words with which Vecdo goes on when the user
   * resumes what they paused. `null`: never.
   */
  #userWroteLast(within: SQL): number | null {
    const row = this.#db
      .select({ at: max(events.at) })
      .from(events)
      .where(and(within, this.#byUser()))
      .get()
    return row?.at ?? null
  }

  /** Whether the user wrote themselves in a chat after a time, or said it to Talk. */
  userWroteSince(chatId: string, since: number): boolean {
    return this.#userWroteAfter(chatId, since) !== null
  }

  /**
   * When the user last wrote themselves in a chat, where that was after a time. Timers ask that of many chats, twice a
   * minute and after each change, so what was read stays known and only what came after it is read: an event never
   * changes, and goes only with its task (`deleteWorkspace`).
   */
  #userWroteAfter(chatId: string, since: number): number | null {
    const before = this.#wroteLast.get(chatId)
    // Without a word of theirs after `before.since`, one from before that may still be after `since`.
    const known = before && (before.at !== null || before.since <= since) ? before : { seq: 0, since, at: null }
    const isTheirs = and(gt(events.at, known.since), this.#byUser())
    const theirs = sql`max(case when ${isTheirs} then ${events.at} end)`
    const came = this.#db
      // Read as the time of an event: SQLite may give a big integer, with which nothing can be counted.
      .select({ seq: max(events.seq), at: theirs.mapWith(events.at) as SQL<number | null> })
      .from(events)
      .where(and(eq(events.chatId, chatId), gt(events.seq, known.seq)))
      .get()
    const at = came?.at == null ? known.at : Math.max(came.at, known.at ?? came.at)
    // What is read in a transaction may be taken back with it, and then another event gets the same number.
    if (!this.#sqlite.inTransaction) this.#wroteLast.set(chatId, { ...known, seq: came?.seq ?? known.seq, at })
    return at !== null && at > since ? at : null
  }

  /** When the user last wrote themselves in a turn, or said it to Talk, to begin it or meanwhile. `null`: they did not. */
  userWroteIn(turnId: string): number | null {
    const itself = sql`json_extract(${events.event}, '$.byCorrection') is not 1`
    return this.#userWroteLast(sql`${eq(events.turnId, turnId)} and ${itself}`)
  }

  /** The same anywhere in a chat. */
  userWroteTo(chatId: string): number | null {
    return this.#userWroteAfter(chatId, EVER)
  }

  /**
   * When somebody last asked for something in a chat: the user, an agent, an automation or a plan, in whatever words. Not
   * that it goes on with what was cut off, which Vecdo or the user says with "Continue", nor what Vecdo tells a main chat
   * of its tasks. `null`: never.
   */
  askedLast(chatId: string): number | null {
    const flag = (name: string) => sql`json_extract(${events.event}, ${`$.${name}`})`
    const goesOn = sql`(${flag('byVecdo')} is 1 or ${flag('resumed')} is 1 or ${flag('text')} = ${CONTINUE})`
    const isNew = sql`(${flag('letDo')} is not null or ${flag('wentOn')} is not null)`
    const row = this.#db
      .select({ at: max(events.at) })
      .from(events)
      .where(
        and(
          eq(events.chatId, chatId),
          or(
            sql`${events.event} like ${'{"type":"message.added"%'}`,
            and(sql`${events.event} like ${'{"type":"turn.started"%'}`, sql`(not ${goesOn} or ${isNew})`),
          ),
        ),
      )
      .get()
    return row?.at ?? null
  }

  /** With what each of these tasks began, by its workspace: the beginning of what it was asked first. */
  askedFirst(workspaceIds: string[]): Map<string, string> {
    const rows = this.#db
      // SQLite gives the text of the row with the smallest time.
      .select({ id: chats.workspaceId, text: sql<string>`substr(${turns.text}, 1, 4000)`, at: min(turns.createdAt) })
      .from(turns)
      .innerJoin(chats, eq(chats.id, turns.chatId))
      .where(inArray(chats.workspaceId, workspaceIds))
      .groupBy(chats.workspaceId)
      .all()
    return new Map(rows.map(({ id, text }) => [id, text]))
  }

  /** The events that are words of the user themselves, also those that they only said. */
  #byUser(): SQL | undefined {
    const type = sql`json_extract(${events.event}, '$.type')`
    const flag = (name: string) => sql`json_extract(${events.event}, ${`$.${name}`})`
    const notOfTask = sql`(${flag('byTask')} is not 1 or ${flag('byVoice')} is 1)`
    return or(
      and(sql`${type} = 'message.added'`, notOfTask),
      and(
        sql`${type} = 'turn.started'`,
        sql`${flag('byDecider')} is not 1`,
        sql`${flag('byVecdo')} is not 1`,
        sql`${flag('resumed')} is not 1`,
        notOfTask,
        sql`${flag('automationId')} is null`,
        sql`${flag('followUp')} is null`,
      ),
    )
  }

  /** What agents look at again later: all that wait or could not start, and the newest that ran or were cancelled. */
  listFollowUps(): FollowUp[] {
    const there = this.#db
      .select({ followUp: followUps })
      .from(followUps)
      .innerJoin(chats, eq(chats.id, followUps.chatId))
      .innerJoin(workspaces, eq(workspaces.id, chats.workspaceId))
      .where(isNull(workspaces.deletedAt))
    const all = there
      .orderBy(asc(followUps.dueAt))
      .all()
      .map(({ followUp }) => followUp)
    const open = all.filter(({ status }) => status === 'waiting' || status === 'failed')
    return [...open, ...all.filter((one) => !open.includes(one)).slice(-200)]
  }

  getFollowUp(id: string): FollowUp {
    return found('follow-up', id, this.findFollowUp(id))
  }

  findFollowUp(id: string): FollowUp | undefined {
    return this.#db.select().from(followUps).where(eq(followUps.id, id)).get()
  }

  /** The follow-up whose turn this is, also when a limit or a restart came in between. */
  followUpOf(turnId: string): FollowUp | undefined {
    const its = and(eq(followUps.turnId, turnId), eq(followUps.status, 'started'))
    return this.#db.select().from(followUps).where(its).get()
  }

  addFollowUp(planned: FollowUp): FollowUp {
    const followUp = this.quoted(planned.chatId, planned)
    this.#db.insert(followUps).values(followUp).onConflictDoNothing().run()
    return this.#followUpChanged(followUp.id)
  }

  changeFollowUp(id: string, changes: Partial<Omit<FollowUp, 'id' | 'chatId' | 'createdAt'>>): FollowUp {
    this.#db.update(followUps).set(changes).where(eq(followUps.id, id)).run()
    return this.#followUpChanged(id)
  }

  #followUpChanged(id: string): FollowUp {
    const followUp = this.getFollowUp(id)
    this.#changed({ kind: 'followup', followUp })
    return followUp
  }

  /** Its agent found nothing to do or report this time. */
  markNothing(id: string): AutomationRun {
    const run = this.getAutomationRun(id)
    this.#db.update(automationRuns).set({ nothing: true }).where(eq(automationRuns.id, id)).run()
    if (this.findAutomation(run.automationId)) this.#automationChanged(run.automationId)
    return this.getAutomationRun(id)
  }

  /** The tasks of the runs whose agents found nothing to do or report. */
  quietRuns(): Set<string> {
    const { workspaceId, nothing } = automationRuns
    const rows = this.#db.select({ workspaceId }).from(automationRuns).where(eq(nothing, true)).all()
    return new Set(rows.flatMap((run) => run.workspaceId ?? []))
  }

  findAutomationRun(id: string): AutomationRun | undefined {
    const row = this.#db.select().from(automationRuns).where(eq(automationRuns.id, id)).get()
    return row && runOf(row)
  }

  getAutomationRun(id: string): AutomationRun {
    return found('run of an automation', id, this.findAutomationRun(id))
  }

  /** The runs of an automation, the newest first. */
  listAutomationRuns(automationId: string, limit = 500): AutomationRun[] {
    return this.#db
      .select()
      .from(automationRuns)
      .where(eq(automationRuns.automationId, automationId))
      .orderBy(desc(automationRuns.createdAt), desc(sql`rowid`))
      .limit(limit)
      .all()
      .map(runOf)
  }

  /** The newest time of its schedule that has a run, started or not. */
  lastDue(automationId: string): number | null {
    const row = this.#db
      .select({ due: max(automationRuns.dueAt) })
      .from(automationRuns)
      .where(eq(automationRuns.automationId, automationId))
      .get()
    return row?.due ?? null
  }

  /** Runs whose tasks were being made when the engine ended, with the ids they are made with. */
  startingRuns(): (AutomationRun & { turnId: string | null })[] {
    return this.#db
      .select()
      .from(automationRuns)
      .where(eq(automationRuns.status, 'starting'))
      .all()
      .map((row) => ({ ...runOf(row), turnId: row.turnId }))
  }

  /** The task is a run of this automation, before its chat is made, so that it is never shown as another task. */
  markRun(workspaceId: string, automationId: string): Workspace {
    this.getWorkspace(workspaceId)
    this.#db.update(workspaces).set({ automationId }).where(eq(workspaces.id, workspaceId)).run()
    const workspace = this.getWorkspace(workspaceId)
    this.#changed({ kind: 'workspace', workspace })
    return workspace
  }

  #publishDecision(id: string): void {
    const decision = this.getDecision(id)
    for (const listener of this.#decisionListeners) listener(decision)
  }

  readEvents(chatId: string, afterSeq: number, limit: number): ChatEvent[] {
    return this.#db
      .select()
      .from(events)
      .where(and(eq(events.chatId, chatId), gt(events.seq, afterSeq)))
      .orderBy(asc(events.seq))
      .limit(limit)
      .all()
  }

  /** The newest events of a chat up to `until`, the newest first. */
  readEventsBack(chatId: string, until: number, limit: number): ChatEvent[] {
    return this.#db
      .select()
      .from(events)
      .where(and(eq(events.chatId, chatId), lte(events.seq, until)))
      .orderBy(desc(events.seq))
      .limit(limit)
      .all()
  }

  /** What a turn had up to `until` that a part of its chat needs which begins after that (`ONLY_THERE`). */
  readNeededAfter(turnId: string, until: number): ChatEvent[] {
    const type = sql`json_extract(${events.event}, '$.type')`
    return this.#db
      .select()
      .from(events)
      .where(and(eq(events.turnId, turnId), lte(events.seq, until), notInArray(type, [...ONLY_THERE])))
      .orderBy(asc(events.seq))
      .all()
  }

  /**
   * The pages that agents showed in a chat up to `until`. By how the words of an event begin, which takes 1 ms for 20,000
   * events: to read each of them as JSON takes three times that.
   */
  readPages(chatId: string, until: number): ChatEvent[] {
    return this.#db
      .select()
      .from(events)
      .where(and(eq(events.chatId, chatId), lte(events.seq, until), sql`${events.event} like '{"type":"artifact"%'`))
      .orderBy(asc(events.seq))
      .all()
  }

  /** The events of one turn. */
  readTurn(turnId: string): TurnEvent[] {
    const ofTurn = this.#db.select({ event: events.event }).from(events).where(eq(events.turnId, turnId))
    return ofTurn
      .orderBy(asc(events.seq))
      .all()
      .map(({ event }) => event)
  }

  /** The events of some kinds in the turns of a task, by their turns: a few of the thousands that a long one has. */
  readKinds(workspaceId: string, kinds: readonly TurnEvent['type'][]): Map<string, TurnEvent[]> {
    const ofTask = this.#db.select({ id: chats.id }).from(chats).where(eq(chats.workspaceId, workspaceId))
    const rows = this.#db
      .select({ turnId: events.turnId, event: events.event })
      .from(events)
      .where(and(inArray(events.chatId, ofTask), or(...kinds.map(isKind))))
      .orderBy(asc(events.chatId), asc(events.seq))
      .all()
    return new Map(
      [...Map.groupBy(rows, ({ turnId }) => turnId)].map(([turnId, all]) => [turnId, all.map(({ event }) => event)]),
    )
  }

  /**
   * Which of these chats an agent stopped by its own judgment, and not the user, themselves or with their words to that
   * agent (enough.ts): the agent of another task, or Vecdo Bot. By their ids.
   */
  stoppedByAgent(chats: readonly Pick<Chat, 'id' | 'status' | 'lastTurn'>[]): Map<string, StoppedByAgent> {
    const turnOf = ({ status, lastTurn }: Pick<Chat, 'status' | 'lastTurn'>) =>
      status === 'stopped' && lastTurn ? lastTurn.id : null
    const asked = chats.flatMap((chat) => turnOf(chat) ?? []).filter((id) => !this.#stops.has(id))
    for (let first = 0; first < asked.length; first += 500) {
      const some = asked.slice(first, first + 500)
      const isStop = sql`${events.event} like ${'{"type":"turn.stopped"%'}`
      const rows = this.#db
        .select()
        .from(events)
        .where(and(inArray(events.turnId, some), isStop))
        .all()
      for (const id of some) this.#stops.set(id, null)
      for (const { turnId, event } of rows)
        if (event.type === 'turn.stopped' && event.byTask) this.#stops.set(turnId, event.byBot ? 'bot' : 'task')
    }
    return new Map(
      chats.flatMap((chat) => {
        const by = this.#stops.get(turnOf(chat) ?? '')
        return by && !this.stopOf(chat.id) ? [[chat.id, by] as const] : []
      }),
    )
  }

  /** The files that the agents of these chats showed since then, and what they handed over, each with its chat. */
  shownBy(chatIds: readonly string[], since: number): ChatEvent[] {
    const kinds = ['file.shown', 'delivered'].map((kind) => sql`${events.event} like ${`{"type":"${kind}"%`}`)
    return this.#db
      .select()
      .from(events)
      .where(and(inArray(events.chatId, [...chatIds]), gte(events.at, since), or(...kinds)))
      .orderBy(asc(events.at))
      .all()
  }

  /**
   * Of these turns, which have ended, those in which the agent said nothing after the last words of the user, with when
   * the user wrote them.
   */
  unanswered(turnIds: readonly string[]): Map<string, number> {
    const found = new Map<string, number>()
    const last = { turnId: events.turnId, seq: max(events.seq), at: max(events.at) }
    for (let first = 0; first < turnIds.length; first += 500) {
      const some = inArray(events.turnId, turnIds.slice(first, first + 500))
      const says = sql`${events.event} like ${'{"type":"text.delta"%'}`
      const [asked, said] = [this.#byUser(), says].map((which) =>
        this.#db.select(last).from(events).where(and(some, which)).groupBy(events.turnId).all(),
      )
      const saidAt = new Map(said?.map(({ turnId, seq }) => [turnId, seq ?? 0]))
      for (const { turnId, seq, at } of asked ?? [])
        if (seq !== null && at !== null && seq > (saidAt.get(turnId) ?? 0)) found.set(turnId, at)
    }
    return found
  }

  /**
   * What says how these turns ended besides their status: their checks, their reviews, how a pause or a limit goes on, what
   * of them was cut off (`cut`), and the notes that it does not go on (`stays`).
   */
  endsOf(turnIds: readonly string[]): Map<string, TurnEvent[]> {
    const ends = new Map<string, TurnEvent[]>(turnIds.map((id) => [id, []]))
    // Found by the beginning of their events, which is faster than reading each one, and not too many at once.
    const kinds = [
      'check.finished"',
      'check.waiting"',
      'review.',
      'turn.paused"',
      'turn.waits"',
      'turn.finished","cut"',
      'notice"%"stays":true',
    ]
    const isEnd = or(...kinds.map((kind) => sql`${events.event} like ${`{"type":"${kind}%`}`))
    for (let first = 0; first < turnIds.length; first += 500) {
      const some = inArray(events.turnId, turnIds.slice(first, first + 500))
      const found = this.#db.select({ turnId: events.turnId, event: events.event }).from(events)
      for (const { turnId, event } of found.where(and(some, isEnd)).orderBy(asc(events.seq)).all())
        ends.get(turnId)?.push(event)
    }
    return ends
  }

  /** The switches of tasks in the chat of Vecdo Bot (vecdo-bot-switch.ts), the newest first. */
  switchesOf(chatId: string): { at: number; event: Extract<TurnEvent, { type: 'tasks.switched' }> }[] {
    return this.#db
      .select({ at: events.at, event: events.event })
      .from(events)
      .where(and(eq(events.chatId, chatId), sql`${events.event} like '{"type":"tasks.switched"%'`))
      .orderBy(desc(events.seq))
      .all()
      .flatMap(({ at, event }) => (event.type === 'tasks.switched' ? [{ at, event }] : []))
  }

  /** Whether the user themselves switched a turn to something else after this time, in the task. */
  userSwitched(turnId: string, since: number): boolean {
    return this.#db
      .select({ event: events.event })
      .from(events)
      .where(
        and(eq(events.turnId, turnId), gt(events.at, since), sql`${events.event} like '{"type":"account.switched"%'`),
      )
      .all()
      .some(({ event }) => event.type === 'account.switched' && event.by === 'user')
  }

  /** The same with when each happened and its number in the chat. */
  eventsOf(turnId: string): ChatEvent[] {
    return this.#db.select().from(events).where(eq(events.turnId, turnId)).orderBy(asc(events.seq)).all()
  }

  /**
   * What agents and the user wrote in a chat before one of its messages, the oldest first, so that the words of an agent
   * in it are told apart (whose-words.ts): all that was written in the last days, also in a turn that still runs, and of
   * older ones their answers, and what agents asked. Of the user only what they typed and an app of theirs signed.
   */
  wroteBefore(chatId: string, seq: number): Wrote[] {
    const known = this.#wrote.get(chatId) ?? this.#wroteLongAgo(chatId)
    // The newest ones stay, as many chats may be asked about.
    this.#wrote.delete(chatId)
    this.#wrote.set(chatId, known)
    for (const old of this.#wrote.keys()) {
      if (this.#wrote.size <= WROTE_CHATS) break
      this.#wrote.delete(old)
    }
    const kinds = 'text.delta turn.started message.added decision.asked decision.answered notice card.asked'.split(' ')
    const rows = this.#db
      .select({ seq: events.seq, at: events.at, turnId: events.turnId, event: events.event })
      .from(events)
      .where(
        and(
          eq(events.chatId, chatId),
          gt(events.seq, known.last),
          or(...kinds.map((kind) => sql`${events.event} like ${`{"type":"${kind}"%`}`)),
        ),
      )
      .orderBy(asc(events.seq))
      .all()
    for (const row of rows) this.#addWrote(known, row)
    return known.all.filter((one) => one.seq < seq)
  }

  #addWrote(known: WroteIn, { seq, at, turnId, event }: Pick<ChatEvent, 'seq' | 'at' | 'turnId' | 'event'>): void {
    known.last = seq
    if (event.type === 'text.delta') {
      // One text until the next message, in one that is new, as what was read of the one before counts no more.
      const last = known.goesOn === null ? undefined : known.all[known.goesOn]
      if (known.goesOn !== null && last) known.all[known.goesOn] = { ...last, at, text: last.text + event.text }
      else known.goesOn = known.all.push({ seq, at, by: 'agent', text: event.text }) - 1
      return
    }
    if (event.type === 'decision.asked') {
      const id = event.decisionId
      const asked = this.#db.select().from(decisions).where(eq(decisions.id, id)).get()
      const waits = event.unasked ? {} : { waits: { id, until: null, theirs: false } }
      known.all.push({ seq, by: 'agent', text: asked ? askedIn(asked) : event.title, asked: true, ...waits })
      return
    }
    if (event.type === 'decision.answered') {
      const id = event.decisionId
      if (!known.all.some(({ waits }) => waits?.id === id)) return
      const by = this.#db.select().from(decisions).where(eq(decisions.id, id)).get()
      const theirs = by !== undefined && !by.byBot && !by.byDecider && !by.byVecdo
      known.all = known.all.map((one) => (one.waits?.id === id ? { ...one, waits: { id, until: seq, theirs } } : one))
      // What an agent writes after it is told apart from what it wrote before it.
      known.goesOn = null
      return
    }
    // What Vecdo shows them with a command of an agent in it is no word of theirs, and what they write next may answer it.
    if (event.type === 'notice') {
      const { left } = event
      // A card of the Decider, whose words their answer in it repeats. One about a question that waits asks nothing more.
      if (left?.decisionId) known.all.push({ seq, by: 'agent', text: event.text, left, asked: true })
      if (left?.decisionId === null) {
        known.goesOn = null
        known.all.push({ seq, at, by: 'agent', text: event.text, left })
      }
      if (!event.steps?.length && !event.asks?.length && !event.did?.length) return
      known.goesOn = null
      known.all.push({ seq, by: 'agent', text: event.text, steps: event.asks ?? [] })
      return
    }
    // A card waits for a press, but who writes "yes" below it may mean that.
    if (event.type === 'card.asked') {
      known.goesOn = null
      known.all.push({ seq, by: 'agent', text: event.text, asked: true, card: true })
      return
    }
    if (event.type !== 'turn.started' && event.type !== 'message.added') return
    known.goesOn = null
    const isAgents = event.byTask || event.byBot || (event.type === 'turn.started' && event.byDecider)
    if (isAgents && !event.byVoice) known.all.push({ seq, by: 'agent', text: event.text })
    const id = event.type === 'message.added' ? event.id : turnId
    if (isOwners(event) && !mayAsk(event)) known.all.push({ seq, by: 'phone', text: '' })
    if (mayAsk(event) && !event.byVoice && this.isGranted(wordsSubject(id, event.text)))
      known.all.push({ seq, by: 'user', text: ownWords(typedBy(event)) })
  }

  /** The answers of the turns of a chat that ended long ago, and from which event on all is read. */
  #wroteLongAgo(chatId: string): WroteIn {
    const since = Date.now() - WROTE_MS
    const old = and(eq(turns.chatId, chatId), lt(turns.endedAt, since))
    const newer = this.#db
      .select({ id: turns.id })
      .from(turns)
      .where(and(eq(turns.chatId, chatId), or(isNull(turns.endedAt), gte(turns.endedAt, since))))
    const first = this.#db
      .select({ seq: min(events.seq) })
      .from(events)
      .where(inArray(events.turnId, newer))
      .get()
    const end = this.#db
      .select({ seq: max(events.seq) })
      .from(events)
      .where(eq(events.chatId, chatId))
      .get()
    const answers = this.#db
      .select({ result: turns.result })
      .from(turns)
      .where(and(old, isNotNull(turns.result)))
      .orderBy(desc(turns.createdAt))
      .limit(WROTE_TURNS)
      .all()
      .toReversed()
      .flatMap(({ result }) => (result ? [{ seq: 0, by: 'agent' as const, text: result }] : []))
    const asked = this.#db
      .select()
      .from(decisions)
      .where(and(eq(decisions.chatId, chatId), lt(decisions.createdAt, since)))
      .orderBy(desc(decisions.createdAt))
      .limit(WROTE_TURNS)
      .all()
      .map((one) => ({ seq: 0, by: 'agent' as const, text: askedIn(one), asked: true as const }))
    // A card of the Decider stays open until they write there, however old it is.
    const cards = this.#db
      .select({ items: deciderRuns.items })
      .from(deciderRuns)
      .where(and(eq(deciderRuns.chatId, chatId), eq(deciderRuns.kind, 'next'), lt(deciderRuns.createdAt, since)))
      .orderBy(desc(deciderRuns.createdAt))
      .limit(WROTE_TURNS)
      .all()
      .flatMap(({ items }) => {
        const those = (items ?? []).filter(({ leftToUser }) => leftToUser !== null)
        if (those.length === 0) return []
        const left = deciderLeaves(those, false)
        return [{ seq: 0, by: 'agent' as const, text: leftText(left), left, asked: true as const }]
      })
    const all = [...asked, ...cards.toReversed(), ...answers]
    return { last: first?.seq ? first.seq - 1 : (end?.seq ?? 0), goesOn: null, all }
  }

  /**
   * Whether something that an agent asked still waited in a chat at this time, also a permission: then nobody knows
   * whether a "yes" that the user wrote there answers that or a text beside it. What nobody was asked waited for nothing.
   */
  waitedAt(chatId: string, at: number): boolean {
    const open = or(isNull(decisions.answeredAt), gte(decisions.answeredAt, at))
    // Of one that was dropped nobody wrote down when, but none waits longer than its turn, unless a pause holds it.
    const runs = or(eq(decisions.status, 'held'), isNull(turns.endedAt), gte(turns.endedAt, at))
    const found = this.#db
      .select({ id: decisions.id })
      .from(decisions)
      .innerJoin(turns, eq(turns.id, decisions.turnId))
      .where(and(eq(decisions.chatId, chatId), lte(decisions.createdAt, at), open, runs))
    return found.limit(1).get() !== undefined
  }

  eventAt(chatId: string, seq: number): ChatEvent | undefined {
    const place = and(eq(events.chatId, chatId), eq(events.seq, seq))
    return this.#db.select().from(events).where(place).get()
  }

  /** The message that the user replied to with the one that began a turn. */
  quoteOf(turnId: string): Quote | null {
    const first = this.#db.select({ event: events.event }).from(events).where(eq(events.turnId, turnId))
    const event = first.orderBy(asc(events.seq)).limit(1).get()?.event
    return (event?.type === 'turn.started' && event.quote) || null
  }

  /** The same with a message of a chat by its place there, also one into a turn that ran. */
  quoteAt(chatId: string, seq: number): Quote | null {
    const event = this.eventAt(chatId, seq)?.event
    return ((event?.type === 'turn.started' || event?.type === 'message.added') && event.quote) || null
  }

  #insertEvent(
    tx: Pick<ReturnType<typeof drizzle>, 'select' | 'insert'>,
    turn: Pick<Turn, 'id' | 'chatId'>,
    event: TurnEvent,
  ): ChatEvent {
    const last = tx
      .select({ seq: max(events.seq) })
      .from(events)
      .where(eq(events.chatId, turn.chatId))
      .get()
    const record = { chatId: turn.chatId, seq: (last?.seq ?? 0) + 1, turnId: turn.id, at: Date.now(), event }
    tx.insert(events).values(record).run()
    return record
  }

  #publish(event: ChatEvent): void {
    for (const listener of this.#listeners) listener(event)
  }
}

const passedOf = ({ unread, words, wordsTo, ended, ...row }: typeof passed.$inferSelect): Passed => ({
  ...row,
  ...(unread ? { unread } : {}),
  ...(words ? { words } : {}),
  ...(wordsTo ? { wordsTo } : {}),
  ...(ended ? { ended } : {}),
})

/** What the agent said after the last thing it did. */
/** The size of the context window of a model, from the chat that used it last. `null` when no chat knows it. */
function windowOf(tx: Pick<ReturnType<typeof drizzle>, 'select'>, model: string): number | null {
  const size = sql<number | null>`json_extract(${chats.context}, '$.windowTokens')`
  const row = tx
    .select({ size })
    .from(chats)
    .where(and(sql`json_extract(${chats.context}, '$.model') = ${model}`, sql`${size} > 0`))
    .orderBy(desc(sql`json_extract(${chats.context}, '$.at')`))
    .limit(1)
    .get()
  // SQLite may give a big integer, which JSON cannot hold.
  return row?.size == null ? null : Number(row.size)
}

/** Steps after which the agent answers anew: what it did, and what Vecdo checked and reviewed after its answer. */
const ANSWERS_ANEW = new Set<TurnEvent['type']>(['tool.started', 'skill.used', 'check.finished', 'review.finished'])

/** Whether an event is of a kind, by how its JSON begins: SQLite tells it without reading all of it. */
const isKind = (type: TurnEvent['type']) => sql`${events.event} like ${`{"type":"${type}"%`}`

/**
 * The last answer of the agent in a turn, like the report after a review of its fixes, without the answers before.
 * `null` when it said nothing.
 */
export function lastWords(events: TurnEvent[]): string | null {
  const words: string[] = []
  for (const event of events.toReversed()) {
    if (event.type === 'text.delta') words.push(event.text)
    else if (ANSWERS_ANEW.has(event.type) && words.some((word) => word.trim())) break
  }
  return words.reverse().join('').trim() || null
}

function found<T>(what: string, id: string, row: T | undefined): T {
  if (!row) throw new RequestError('not_found', `No ${what} ${id}`)
  return row
}

const runOf = ({ turnId: _, ...row }: typeof automationRuns.$inferSelect): AutomationRun => row

/** The same days and times in the same order, so that a schedule written in another order is the same. */
export const sortedSchedule = ({ days, times }: Automation['schedule']): Automation['schedule'] => ({
  days: days.toSorted((a, b) => a - b),
  times: times.toSorted(),
})

/** What changes in an automation that is turned on or off, see `Store.switchAutomation`. */
const switched = (
  { stopped, trigger }: Pick<Automation, 'stopped' | 'trigger'>,
  on: boolean,
  now: number,
  watch: WatchState | null,
) => {
  if (!on) return { on }
  // An event of a calendar is news until it starts, so which of them had a run stays known, but not those that waited.
  const again = watch && trigger.kind === 'service' && trigger.event === 'calendarSoon'
  const waited = new Set(watch?.waiting.map(({ key }) => key))
  const fromNow = again
    ? { ...watch, checkedAt: 0, seen: watch.seen.filter((key) => !waited.has(key)), waiting: [] }
    : null
  return { on, stopped: null, since: now, ...(stopped === null ? { watch: fromNow } : {}) }
}

/** Parts that are no words but one of a few, a name or an id, which clients take only as they are. */
const NO_WORDS = new Set([
  ...['type', 'kind', 'artifactKind', 'mediaType', 'category', 'status', 'state', 'mode', 'topic', 'method', 'by'],
  ...['id', 'name', 'chatId', 'turnId', 'accountId', 'decisionId', 'runId', 'workspaceId', 'projectId', 'model'],
  ...['backupId'],
])

/** The first `most` letters of a text, which then says how much of it is missing. */
function shortened(text: string, most: number): string {
  if (text.length <= most) return text
  return `${text.slice(0, most)}… (${(text.length - most).toLocaleString('en-US')} more letters)`
}

/** `value` with `change` over every text in it, also of what it holds, but for `NO_WORDS`. */
export function eachText<T>(value: T, change: (text: string) => string): T {
  if (typeof value === 'string') return change(value) as T
  if (Array.isArray(value)) return value.map((each) => eachText(each, change)) as T
  if (value === null || typeof value !== 'object') return value
  const parts = Object.entries(value).map(([key, each]) => [key, NO_WORDS.has(key) ? each : eachText(each, change)])
  return Object.fromEntries(parts) as T
}

/**
 * An event with `hide` over the words in it that an agent wrote or a command gave out. Not what the user wrote, like
 * their message or their answer, nor names and ids, which are no words. Every kind of event is here, so that a new one
 * cannot be forgotten: one that is missing does not compile.
 */
function withoutValues(event: TurnEvent, hide: (text: string) => string): TurnEvent {
  switch (event.type) {
    case 'text.delta':
    case 'thinking':
    case 'notice':
    case 'preference':
    case 'tool.started':
    case 'artifact':
    case 'decision.asked':
    case 'file.shown':
    case 'delivered':
    case 'jobs':
    case 'followup':
    case 'backup':
    case 'learned':
    case 'unread.ran':
    case 'passed':
    case 'lead.asked':
    case 'lend.asked':
    case 'card.asked':
    case 'app.asked':
    case 'tasks.renamed':
    case 'tasks.switched':
    case 'handed':
    case 'goal':
    case 'review.finished':
    case 'secret.saved':
    case 'merge':
    case 'check.waiting':
    case 'check.started':
    case 'check.finished':
      return eachText(event, hide)
    // Their `reason` is one of a few.
    case 'retry':
    case 'turn.failed':
      return { ...event, message: hide(event.message) }
    // What the user wrote. What an agent, Vecdo Bot or the Decider wrote in their place was hidden before (`Runner.start`).
    case 'answer.begins':
    case 'turn.started':
    case 'message.added':
    case 'decision.answered':
    // No words of anyone, but the names of projects.
    case 'task.moved':
    case 'session.started':
    case 'tool.finished':
    case 'skill.used':
    case 'cost':
    case 'usage':
    case 'context.updated':
    case 'message.read':
    case 'turn.finished':
    case 'turn.stopped':
    case 'turn.paused':
    case 'account.switched':
    case 'turn.waits':
    case 'turn.undone':
    case 'review.started':
      return event
    default:
      return event satisfies never
  }
}

/** Two times of a reset closer than this are the same one: some say it to the second, some to less. */
const SAME_RESET_MS = 2 * 60_000
/** What is said again and is the same is kept as new only this often. */
const SAID_AGAIN_MS = 60_000
/** So long Claude Code gives the last answer about the limits again instead of asking (2.1.358). */
const ANSWER_AGAIN_MS = 60_000

/**
 * What a check said, with the limits of the check before when it could not read them, like without the internet: what was
 * known stays, with its time. An answer without any limit is not believed either while one that was used still runs.
 */
export function withKnownLimits(
  info: AccountInfo,
  before: AccountInfo | null,
  checkedAt: number | null,
  now = Date.now(),
): AccountInfo {
  if (!before || !info.signedIn) return info
  const running = before.limits.some(
    ({ usedPercent, resetsAt }) => usedPercent > 0 && resetsAt !== null && resetsAt > now,
  )
  if (info.limitsAt !== null && (info.limits.length > 0 || info.limitsAt === undefined || !running)) {
    // A CLI may give an answer of the last minute again. What an agent heard since then is newer.
    const newer = (window: LimitWindow) =>
      before.limits.find(
        (one) =>
          one.period === window.period &&
          one.model === window.model &&
          now - (one.at ?? 0) < ANSWER_AGAIN_MS &&
          Math.abs((one.resetsAt ?? 0) - (window.resetsAt ?? 0)) <= SAME_RESET_MS &&
          one.usedPercent > window.usedPercent,
      )
    return info.limits.some(newer) ? { ...info, limits: info.limits.map((one) => newer(one) ?? one) } : info
  }
  // What older engines have kept has no time of its own: the one of its check. Without limits it said nothing.
  const at = before.limitsAt === undefined && before.limits.length > 0 ? checkedAt : before.limitsAt
  // Without a word of why, they were not asked for: what was in the way before still is.
  const problem = info.limitsProblem
    ? { ...info.limitsProblem, since: before.limitsProblem?.since ?? info.limitsProblem.since }
    : before.limitsProblem
  return { ...info, limits: before.limits, limitsAt: at ?? null, ...(problem ? { limitsProblem: problem } : {}) }
}

/** A card of Vecdo Bot as the engine keeps it, with the change that it stands for. */
export type StoredCard = typeof botCards.$inferSelect

/** A card as clients see it, without the change, which only its kind reads. */
export const cardOf = ({ id, kind, words, state, said, result, at, until, endedAt }: StoredCard): BotCard => ({
  ...{ id, kind, title: words.title, state, said },
  ...(result === null ? {} : { result }),
  ...{ at, until, endedAt },
})

/** A thing of the local setup as the engine keeps it, with how it finds it again (`items`). */
export type LocalRow = typeof localThings.$inferSelect

/** A backup as the engine keeps it, with what exactly it holds (`items`). */
export type KeptRow = typeof keptBackups.$inferSelect

/** A backup as clients see it: one that is proven. */
export function backupOf({ items: _, decisionId: __, status, ...row }: KeptRow): Backup {
  return { ...row, status: status === 'undone' ? 'undone' : 'kept' }
}
