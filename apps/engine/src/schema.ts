import type {
  About,
  AccountInfo,
  Attachment,
  AuthorityClass,
  AutomationTrigger,
  BudgetTold,
  CardWords,
  Check,
  CiCommand,
  DeciderCouncil,
  DeciderItem,
  DeciderMerge,
  DeciderTrace,
  Decision,
  DecisionCategory,
  DecisionOption,
  DoneBy,
  FailureReason,
  FoundChat,
  News,
  Pause,
  Preference,
  Schedule,
  SharedFolder,
  TaskRepository,
  TextChip,
  TrashItem,
  TriedInGuard,
  TurnEvent,
  Workspace,
} from '@vecdo/protocol'
import { sql } from 'drizzle-orm'
import type { Where } from './databases.ts'
import type { DatabaseAt } from './databases-taken.ts'
import type { IdeaAddition } from './idea-additions.ts'
import type { NoteAbout } from './note-entries.ts'

/**
 * What the watcher of an automation knows, kept between its looks: when it looked last, the keys of what it has seen,
 * the ETags of GitHub, which make a look that finds nothing new free, and what it found that waits for a run.
 */
/** Text from outside that the agent of a chat has read (`Store.markOutside`). */
export interface Outside {
  /** The first time, and what. */
  at: number
  what: string
  /** The same of the last time, where that was another one. */
  last?: number
  lastWhat?: string
  /** Who read it from outside, each with when that was last: other chats by their ids, and "" for this one itself. */
  from?: Record<string, number>
}

/** What came only with words of Vecdo Bot, which holds while the agent works on these (outside-mark.ts). */
export interface OutsideByBot extends Outside {
  /** The last event of the chat before the newest of them. */
  after: number
}

export interface WatchState {
  checkedAt: number
  seen: string[]
  etags: Record<string, string>
  waiting: News[]
}

import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const FAMILIES = ['claude', 'codex', 'antigravity', 'echo'] as const
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'] as const
const CATEGORIES = [
  'question',
  'push',
  'publish',
  'deploy',
  'data',
  'history',
  'secret',
  'tool',
  'spend',
  'guard',
  'signIn',
] as const
const PASSED_BY = [
  'fullPermission',
  'words',
  'fullAccess',
  'always',
  'task',
  'bypass',
  'guard',
  'settings',
  'kept',
  'here',
  'green',
  'budget',
  'read',
  'looks',
  'own',
  'left',
] as const

/** One row per setting that was changed. */
export const settings = sqliteTable('setting', {
  key: text().primaryKey(),
  value: text({ mode: 'json' }).notNull(),
})

export const accounts = sqliteTable('account', {
  id: text().primaryKey(),
  family: text({ enum: FAMILIES }).notNull(),
  label: text().notNull(),
  home: text(),
  kind: text({ enum: ['login', 'key'] })
    .notNull()
    .default('login'),
  budget: real(),
  /** What was told of that budget last, see `Account.budgetTold`. */
  budgetTold: text('budget_told', { mode: 'json' }).$type<BudgetTold>(),
  /** The last 4 letters of an API key. The key itself is in the keychain. */
  keyHint: text('key_hint'),
  createdAt: integer('created_at').notNull(),
  info: text({ mode: 'json' }).$type<AccountInfo>(),
  /** Who the account is, see `Account.email`. */
  email: text(),
  checkedAt: integer('checked_at'),
  /** When the user pauses it, see `Account.pause`. */
  pause: text({ mode: 'json' }).$type<Pause>(),
  /** Turns, costs and decisions keep referring to a removed account. */
  removedAt: integer('removed_at'),
})

export const projects = sqliteTable('project', {
  id: text().primaryKey(),
  name: text().notNull(),
  path: text().notNull().unique(),
  /** `false`: a folder without git, whose history Vecdo keeps in a git folder of its own. */
  git: integer({ mode: 'boolean' }).notNull().default(true),
  /** The branch the folder was on when the engine last looked. */
  branch: text(),
  /** When a task of it was last made or got a message. Filled in for older rows by the migration. */
  usedAt: integer('used_at'),
  createdAt: integer('created_at').notNull(),
  /** What the user has set. `null`: found in the project. */
  checks: text({ mode: 'json' }).$type<Check[]>(),
  /** The CI on this computer that the user has set, for when the one on GitHub could not run. `null`: the checks. */
  ci: text({ mode: 'json' }).$type<CiCommand[]>(),
  /** The other repositories of the same product, whole paths. Agents in its tasks may read them. */
  repositories: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
  /** Since when the sidebar leaves it out, as the user asked. Its tasks go on. */
  hiddenAt: integer('hidden_at'),
  /**
   * `full`: its agents and checks run without the data guard and without the usual questions, as the user chose for it.
   * `guarded`: in the guard, and what the guard blocks runs outside it only when the user allows it.
   */
  access: text({ enum: ['guarded', 'full'] })
    .notNull()
    .default('guarded'),
  /**
   * The user left it out of Full access for every project (`Settings.fullAccess`): they chose the guard for it, and that
   * counts more, also after they turn that off and on again.
   */
  keptGuarded: integer('kept_guarded', { mode: 'boolean' }).notNull().default(false),
  /** Full permission in this project alone, which counts only with the signature of an app. `null`: as in the settings. */
  fullPermission: integer('full_permission', { mode: 'boolean' }),
  /** This computer, the place for chats about no folder, in a folder of Vecdo's own. At most one. */
  computer: integer({ mode: 'boolean' }).notNull().default(false),
  /**
   * Since when Vecdo Bot leads all its tasks for the user, and until when (`null`: until they take it back). Both count
   * only with the signature of their app (`handedProjectSubject`).
   */
  handedAt: integer('handed_at'),
  handedUntil: integer('handed_until'),
  /** Since when Vecdo has forgotten it, with its tasks. The row stays for what its tasks cost. */
  removedAt: integer('removed_at'),
})

export const workspaces = sqliteTable(
  'workspace',
  {
    id: text().primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    name: text().notNull(),
    branch: text().notNull(),
    path: text().notNull().unique(),
    base: text(),
    /** A copy of a folder without git. Filled in for older rows by the migration, from their project. */
    copy: integer({ mode: 'boolean' }).notNull().default(false),
    /** The other repositories of the project that the task may change too, each with the task's folder of it. */
    repositories: text({ mode: 'json' }).$type<TaskRepository[]>().notNull().default([]),
    /** The main chat that split this task off and manages it, `null` for a task of its own. */
    leadChatId: text('lead_chat_id'),
    /**
     * Since when Vecdo Bot leads it for the user, and until when (`null`: until they take it back). Both count only with
     * the signature of their app (`handedSubject`).
     */
    handedAt: integer('handed_at'),
    handedUntil: integer('handed_until'),
    /** Since when the user keeps it for themselves although Vecdo Bot leads its project or its main chat. */
    keptAt: integer('kept_at'),
    /** Who was chosen to manage the tasks of this main chat while Vecdo Bot leads it (managing.ts), `null`: nobody chose. */
    manager: text({ mode: 'json' }).$type<NonNullable<Workspace['manager']>>(),
    /** The automation that started this task as one of its runs. */
    automationId: text('automation_id'),
    createdAt: integer('created_at').notNull(),
    /** Since when it is archived: out of the sidebar, its folder removed, what it had kept in the backups. */
    archivedAt: integer('archived_at'),
    /** Since when the lists leave it out, as the user asked. Nothing of it stops, moves or goes. */
    hiddenAt: integer('hidden_at'),
    /** Whether it needed the user then, or a problem had stopped it: they knew, so only what is newer comes up. */
    hiddenNeeds: integer('hidden_needs', { mode: 'boolean' }).notNull().default(false),
    /** Since when it is deleted, with its chats. The rows stay for what its turns cost, their events go. */
    deletedAt: integer('deleted_at'),
  },
  (t) => [index('workspace_project').on(t.projectId)],
)

/**
 * The branches that a task made itself in a folder of it, as the engine found them after a turn, outside the data guard:
 * the next guard leaves them open like the task's own branch.
 */
export const madeBranches = sqliteTable(
  'made_branch',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    /** The folder of the task in which it made it, its own or that of another repository. */
    path: text().notNull(),
    branch: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.path, t.branch] })],
)

/**
 * The branches of which the engine saw that a task made them itself and stood on them, so that a pull request from one
 * can be the task's own (own-branches.ts). Unlike those above, they open nothing in a guard.
 */
export const ownBranches = sqliteTable(
  'own_branch',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    path: text().notNull(),
    branch: text().notNull(),
    /** When the turn began in which it was made: it was not there before. */
    since: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.path, t.branch] })],
)

export const chats = sqliteTable(
  'chat',
  {
    id: text().primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    title: text().notNull(),
    createdAt: integer('created_at').notNull(),
    /** The chat of a CLI that this one continues. Its first turn takes over that conversation. */
    continues: text({ mode: 'json' }).$type<FoundChat>(),
    /** The newest `context.updated` of the chat, with the model of its turn. Older rows have no model. */
    context: text({ mode: 'json' }).$type<{
      usedTokens: number
      windowTokens: number | null
      at: number
      model?: string | null
    }>(),
    /** When the user or its agent gave it its title. Its agent writes one only before that. */
    titledAt: integer('titled_at'),
    /** The newest event that the user has seen in an app, so that every app shows the same chats as new. */
    readSeq: integer('read_seq').notNull().default(0),
    /** Since when what its agent asks for may be what a text from outside wanted, like a page of the web (authority.ts). */
    outside: text({ mode: 'json' }).$type<Outside>(),
    /** The same of what came only with words of Vecdo Bot, which holds while its agent works on these. */
    outsideByBot: text('outside_by_bot', { mode: 'json' }).$type<OutsideByBot>(),
  },
  (t) => [index('chat_workspace').on(t.workspaceId)],
)

/** The conversation the CLI keeps itself. Accounts of one family can continue each other's. */
export const nativeSessions = sqliteTable(
  'native_session',
  {
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    family: text({ enum: FAMILIES }).notNull(),
    sessionId: text('session_id').notNull(),
    /** Who has the newest version of it. */
    accountId: text('account_id').references(() => accounts.id),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.family] })],
)

export const turns = sqliteTable(
  'turn',
  {
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    model: text().notNull(),
    effort: text({ enum: EFFORTS }),
    text: text().notNull(),
    /** The lines of a file that the message is about. */
    about: text({ mode: 'json' }).$type<About>(),
    status: text({ enum: ['running', 'finished', 'failed', 'stopped', 'interrupted', 'paused'] }).notNull(),
    createdAt: integer('created_at').notNull(),
    endedAt: integer('ended_at'),
    head: text(),
    result: text(),
    /** Why a failed turn ended, for the user. */
    failure: text({ mode: 'json' }).$type<{ reason: FailureReason; message: string }>(),
    /** Written by the Decider in the place of the user. */
    byDecider: integer('by_decider', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    // With the time, so that the last turn of a chat is found without reading and sorting all of them: every list of
    // chats asks for it, and timers ask for these lists.
    index('turn_chat').on(t.chatId, t.createdAt),
    index('turn_created').on(t.createdAt),
    // Two turns at once would write to the same agent session.
    uniqueIndex('turn_one_running_per_chat').on(t.chatId).where(sql`${t.status} = 'running'`),
  ],
)

/** What API keys were charged. Rows are only ever added. */
export const costs = sqliteTable(
  'cost',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    turnId: text('turn_id')
      .notNull()
      .references(() => turns.id),
    at: integer().notNull(),
    usd: real().notNull(),
  },
  (t) => [index('cost_account').on(t.accountId, t.at)],
)

/**
 * What agents used, as their CLIs said: the tokens of a turn, of a review of it, of the Decider about it or of a title,
 * and what that would cost at API prices. Rows are only ever added.
 */
export const usages = sqliteTable(
  'usage',
  {
    turnId: text('turn_id')
      .notNull()
      .references(() => turns.id),
    /** Who used it: the account of the turn, of its reviewer or of the Decider. */
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    model: text().notNull(),
    kind: text({ enum: ['turn', 'review', 'decider', 'title', 'check'] }).notNull(),
    at: integer().notNull(),
    input: integer().notNull(),
    cacheRead: integer('cache_read').notNull(),
    cacheWrite: integer('cache_write').notNull(),
    output: integer().notNull(),
    /** What it would cost at API prices, as the CLI estimates it. `null` when it does not say. */
    usd: real(),
  },
  (t) => [index('usage_at').on(t.at), index('usage_turn').on(t.turnId)],
)

/**
 * What the CLIs said about the limits of accounts at their checks, for the line of a week. Only a check that says
 * something else than the one before is kept, and none older than 60 days.
 */
export const limitChecks = sqliteTable(
  'limit_check',
  {
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    at: integer().notNull(),
    period: text({ enum: ['session', 'week', 'month', 'other'] }).notNull(),
    model: text(),
    usedPercent: real('used_percent').notNull(),
    resetsAt: integer('resets_at'),
    minutes: integer(),
  },
  (t) => [index('limit_check_account').on(t.accountId, t.at)],
)

/**
 * The hosts that the programs of a task reached through the proxy of the engine, on Windows, where the guard has no
 * network of its own (network.ts): how often, how much, and what Vecdo did not connect. Never what went through.
 */
export const networkHosts = sqliteTable(
  'network_host',
  {
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    host: text().notNull(),
    port: integer().notNull(),
    firstAt: integer('first_at').notNull(),
    lastAt: integer('last_at').notNull(),
    connections: integer().notNull(),
    sent: integer().notNull(),
    received: integer().notNull(),
    refused: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.host, t.port] })],
)

export const decisions = sqliteTable(
  'decision',
  {
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    turnId: text('turn_id')
      .notNull()
      .references(() => turns.id),
    /** The account that asks. Filled in for older rows by the migration, from their turn. */
    accountId: text('account_id').references(() => accounts.id),
    category: text({ enum: CATEGORIES }).notNull(),
    title: text().notNull(),
    detail: text(),
    /** What the agent says the command does, in its own words. */
    about: text(),
    options: text({ mode: 'json' }).$type<DecisionOption[]>().notNull(),
    multiple: integer({ mode: 'boolean' }).notNull(),
    status: text({ enum: ['waiting', 'answered', 'dropped', 'held'] }).notNull(),
    answer: text(),
    createdAt: integer('created_at').notNull(),
    answeredAt: integer('answered_at'),
    /** Answered by Vecdo with the option the agent recommended, because nobody answered in time. */
    byVecdo: integer('by_vecdo', { mode: 'boolean' }).notNull().default(false),
    /** Answered by the Decider. */
    byDecider: integer('by_decider', { mode: 'boolean' }).notNull().default(false),
    /** The Decider thinks about it. */
    deciding: integer({ mode: 'boolean' }).notNull().default(false),
    /** A move to the Trash: what would go, with the sizes Vecdo measured. */
    trash: text({ mode: 'json' }).$type<TrashItem[]>(),
    /** What else the same command line does, which the answer allows too, the most severe first. */
    also: text({ mode: 'json' }).$type<Decision['also']>().notNull().default([]),
    /** Whether Vecdo keeps what the command takes away first, with what or why not, in words. */
    backup: text({ mode: 'json' }).$type<Decision['backup']>(),
    /** What its answer brings about, in exact words, where those of its category would be wrong. */
    consequence: text(),
    /** Answered with `vecdo` in a terminal while an app was known: it counted once. */
    fromTerminal: integer('from_terminal', { mode: 'boolean' }).notNull().default(false),
    /** What an answer grants beyond this once, by the label of its option. */
    lasting: text({ mode: 'json' }).$type<Decision['lasting']>().notNull().default({}),
    /** What Vecdo Bot would answer, which it only suggests (vecdo-bot.ts). */
    suggestion: text({ mode: 'json' }).$type<Decision['suggestion']>(),
    /** What Vecdo Bot may do about it, told from the command itself when it was asked (authority.ts). */
    authority: text({ mode: 'json' }).$type<Decision['authority']>(),
    /** Answered by Vecdo Bot, which is never an answer of the user. */
    byBot: integer('by_bot', { mode: 'boolean' }).notNull().default(false),
    /** What Vecdo Bot did with it. */
    bot: text({ mode: 'json' }).$type<Decision['bot']>(),
    /** What an answer of the user to it teaches (learned.ts). Only the engine reads it. */
    teaches: text({ mode: 'json' }).$type<Teaches>(),
    /** Set aside for the user while they are not asked, and how that stands (aside.ts). */
    aside: text({ mode: 'json' }).$type<Decision['aside']>(),
    /** With full permission: how Vecdo told the task to do it so that nobody has to be asked (full-permission.ts). */
    way: text({ enum: ['plain', 'alone', 'own'] }),
    /** What a phone of the user is told of it (phone-view.ts). Only the engine reads it. */
    onPhone: text('on_phone', { mode: 'json' }).$type<OnPhone>(),
  },
  (t) => [index('decision_status').on(t.status), index('decision_chat').on(t.chatId)],
)

/**
 * What went on without a question (`Passed`), whatever let it. A table of its own, beside the decisions, whose answers
 * count for what Vecdo learns: this is nobody's answer. Each row is written in the same moment as its event in the chat,
 * and goes with its task.
 */
export const passed = sqliteTable(
  'passed',
  {
    id: text().primaryKey(),
    at: integer().notNull(),
    projectId: text('project_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    turnId: text('turn_id').notNull(),
    accountId: text('account_id').notNull(),
    category: text({ enum: CATEGORIES }).notNull(),
    title: text().notNull(),
    detail: text(),
    folder: text(),
    by: text({ enum: PASSED_BY }).notNull(),
    /** Vecdo could not read all of it first. */
    unread: integer({ mode: 'boolean' }).notNull().default(false),
    /** What Vecdo kept first, for Undo. */
    backupId: text('backup_id'),
    /** The words of the user that asked for it, and what of an agent these answer. */
    words: text(),
    wordsTo: text('words_to'),
    /** How it ended, of what ran outside the guard: the engine ran it itself, and the chat does not say it. */
    ended: text({ enum: ['well', 'failed'] }),
  },
  (t) => [
    index('passed_at').on(t.at),
    index('passed_chat').on(t.chatId, t.at),
    index('passed_project').on(t.projectId, t.at),
  ],
)

/**
 * What an answer of the user to a question teaches: a refusal ends what was learned of each of its `parts`, and a yes
 * counts for `rule` and `class`, which a question has only when it is about one thing that Vecdo Bot may learn. `folder`:
 * where its command runs, from the folder of its task, `null` there. Questions from before 2026-12-24 do not say it.
 * `exact`: a digest of what it brings that its words do not say, like the files of a skill, or the scripts of a line once
 * somebody read them (lines-read.ts), and `cut`: its words are too long, so they do not say all of it. By both the engine
 * tells what the user let its task do from their list (let-do.ts), and Vecdo Bot allows nothing that is cut. `tried`: how a
 * command ended in the guard before it was asked to run outside of it (tried.ts), which teaches nothing and is told with
 * the question. `dropped`: the step that the user took off their list and that this is too, in other words, by its id, as
 * the engine found it (own-merges.ts). `doneBy`: what gets it done that is left out with full permission (left-steps.ts),
 * which teaches nothing either. `scripts`:
 * digests of the scripts that the line runs with all that these load, by which the engine tells that the user allowed
 * exactly them once and may let them run for the rest of the task (script-for-task.ts).
 */
export interface Teaches {
  parts: { category: DecisionCategory; title: string; covers: string }[]
  learns: { rule: string; class: AuthorityClass } | null
  folder?: string | null
  exact?: string
  cut?: true
  tried?: TriedInGuard
  dropped?: string
  doneBy?: DoneBy
  scripts?: string[]
}

/**
 * What a phone of the user is told of a question: the `same` as the computer, when its words are those of an agent, or
 * only these, when the engine wrote them and they name a login, a key, money or where something is on the computer.
 * What is not here is not told. `rest`: what the computer says besides, like which login it is.
 */
export type OnPhone = 'same' | PhoneWords
export interface PhoneWords {
  title: string
  detail?: string | null
  about?: string | null
  consequence?: string | null
  rest?: string
}

/**
 * What the user allowed again and again themselves, in an app, as the engine counts it (learned.ts): the only place from
 * which Vecdo Bot learns what it may do. `counting`: not enough yet, which no client sees. `allowed`: the answers that
 * count, each of which a device of the user signed. `by`: whether it widened by itself, because it can be undone, or
 * the user handed it over, which their app signed. `again`: it was taken back once, so it never widens by itself.
 */
export const learned = sqliteTable(
  'learned',
  {
    id: text().primaryKey(),
    /** Empty: in every project. Not `null`, of which each is another to a unique index. */
    projectId: text('project_id').notNull(),
    category: text({ enum: CATEGORIES }).notNull(),
    title: text().notNull(),
    rule: text().notNull(),
    covers: text().notNull(),
    class: text({ enum: ['A', 'B', 'C', 'N'] }).notNull(),
    status: text({ enum: ['counting', 'offered', 'kept', 'active'] }).notNull(),
    by: text({ enum: ['itself', 'user'] }),
    again: integer({ mode: 'boolean' }).notNull().default(false),
    allowed: text({ mode: 'json' }).$type<{ decisionId: string; answer: string; at: number }[]>().notNull(),
    since: integer(),
    used: integer().notNull().default(0),
    lastUsedAt: integer('last_used_at'),
    changedAt: integer('changed_at').notNull(),
  },
  (t) => [uniqueIndex('learned_rule').on(t.projectId, t.category, t.title, t.rule, t.covers, t.class)],
)

const TOPICS = [
  'approach',
  'priority',
  'merge',
  'scope',
  'taste',
  'release',
  'data',
  'money',
  'access',
  'other',
] as const

/** Each time the Decider thought about a question, and what the user answered. Rows are kept for learning. */
export const deciderRuns = sqliteTable(
  'decider_run',
  {
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    turnId: text('turn_id')
      .notNull()
      .references(() => turns.id),
    kind: text({ enum: ['question', 'next'] })
      .notNull()
      .default('question'),
    decisionId: text('decision_id').references(() => decisions.id),
    mode: text({ enum: ['learn', 'on'] }).notNull(),
    status: text({ enum: ['thinking', 'decided', 'advised', 'failed', 'skipped'] }).notNull(),
    topic: text({ enum: TOPICS }),
    answer: text(),
    confidence: integer(),
    reason: text(),
    leftToUser: text('left_to_user'),
    trace: text({ mode: 'json' }).$type<DeciderTrace>(),
    items: text({ mode: 'json' }).$type<DeciderItem[]>(),
    council: text({ mode: 'json' }).$type<DeciderCouncil>(),
    /** The pull request it decided to merge, and what became of it. */
    merge: text({ mode: 'json' }).$type<DeciderMerge>(),
    rating: text({ enum: ['up', 'down'] }),
    wanted: text(),
    why: text(),
    ratedAt: integer('rated_at'),
    userAnswer: text('user_answer'),
    agreed: integer({ mode: 'boolean' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    model: text().notNull(),
    createdAt: integer('created_at').notNull(),
    decidedAt: integer('decided_at'),
  },
  (t) => [index('decider_run_chat').on(t.chatId), index('decider_run_decision').on(t.decisionId)],
)

/**
 * The devices of the user that the engine knows (`devices.ts`): never a key, only its public half. An app is here with
 * how it came: `introduction`, the signature of the key of the terminal for one that came with it, or the request of an
 * accepted app that said it is the user's, in `granted`, as for a phone. A row without either is no device.
 */
export const devices = sqliteTable('device', {
  id: text().primaryKey(),
  kind: text({ enum: ['app', 'terminal', 'phone'] }).notNull(),
  name: text().notNull(),
  publicKey: text('public_key').notNull(),
  state: text({ enum: ['accepted', 'pending'] }).notNull(),
  tied: integer({ mode: 'boolean' }).notNull().default(false),
  addedAt: integer('added_at').notNull(),
  addedBy: text('added_by'),
  introduction: text(),
  seenAt: integer('seen_at'),
})

/** A request that granted something, with the signature of the device that asked, as it was signed. */
export const proofs = sqliteTable('proof', {
  id: text().primaryKey(),
  deviceId: text('device_id').notNull(),
  at: integer().notNull(),
  method: text().notNull(),
  /** Its params as they came, as one text (`canonical`). */
  params: text().notNull(),
  signature: text().notNull(),
})

/**
 * What is granted now, each with the request that granted it: Full access of a project, a command that is always
 * allowed, a setting of what agents may do, an answer, a device. A row elsewhere that grants one of these without a row
 * here, whose request an accepted device signed and which says exactly this, grants nothing.
 */
export const granted = sqliteTable('granted', {
  what: text().primaryKey(),
  value: text().notNull(),
  proofId: text('proof_id')
    .notNull()
    .references(() => proofs.id),
})

/** Commands the user has allowed for good in one project. A command must be exactly the same, a tool the same tool. */
export const allowedCommands = sqliteTable(
  'allowed_command',
  {
    id: text().primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    category: text({ enum: CATEGORIES }).notNull(),
    title: text().notNull(),
    detail: text(),
    decisionId: text('decision_id')
      .notNull()
      .references(() => decisions.id),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('allowed_command_project').on(t.projectId)],
)

/** What the user has allowed a task to spend with an API key, one row per answer. Rows are only ever added. */
export const keyAllowances = sqliteTable(
  'key_allowance',
  {
    /** The decision that asked. */
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    usd: real().notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('key_allowance_chat').on(t.chatId, t.accountId)],
)

/** Servers with tools for all agents. Secrets for them are in the keychain, not here. */
export const mcpServers = sqliteTable('mcp_server', {
  id: text().primaryKey(),
  name: text().notNull().unique(),
  command: text({ mode: 'json' }).$type<string[]>(),
  url: text(),
  /** Only the names. */
  headers: text({ mode: 'json' }).$type<string[]>().notNull(),
  /** What a program gets in its environment. Only the names, the values are in the keychain. */
  env: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
  /** The user believes what it says about its tools: those it marks as only reading run without asking. */
  trusted: integer({ mode: 'boolean' }).notNull().default(false),
  /** Where a program may change files besides its own folder, caches and temporary folders. Chosen by the user. */
  folders: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
  createdAt: integer('created_at').notNull(),
})

/** The work log. Rows are only ever added. */
export const events = sqliteTable(
  'event',
  {
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    seq: integer().notNull(),
    turnId: text('turn_id')
      .notNull()
      .references(() => turns.id),
    at: integer().notNull(),
    event: text({ mode: 'json' }).$type<TurnEvent>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.seq] }), index('event_turn').on(t.turnId)],
)

/** What the user taught the Decider with a 👎. Forgotten ones keep their row, with `removedAt`. */
export const deciderLessons = sqliteTable(
  'decider_lesson',
  {
    id: text().primaryKey(),
    projectId: text('project_id').references(() => projects.id),
    text: text().notNull(),
    runId: text('run_id').references(() => deciderRuns.id),
    createdAt: integer('created_at').notNull(),
    removedAt: integer('removed_at'),
  },
  (t) => [index('decider_lesson_project').on(t.projectId)],
)

/** The kinds of questions that the Decider has learned to answer by itself, and those the user paused. */
export const deciderTopics = sqliteTable('decider_topic', {
  topic: text({ enum: TOPICS }).primaryKey(),
  earnedAt: integer('earned_at'),
  paused: integer({ mode: 'boolean' }).notNull().default(false),
})

/**
 * Tasks that Vecdo starts by itself at the times the user set. Removed ones keep their row, because the tasks of their
 * runs refer to them.
 */
export const automations = sqliteTable(
  'automation',
  {
    id: text().primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    name: text().notNull(),
    prompt: text().notNull(),
    schedule: text({ mode: 'json' }).$type<Schedule>().notNull(),
    /** What starts its runs: its times, or something that happens in GitHub or in a folder. */
    trigger: text({ mode: 'json' }).$type<AutomationTrigger>().notNull().default({ kind: 'schedule' }),
    /** What its watcher knows: when it looked last, what it has seen, and what waits for a run. */
    watch: text({ mode: 'json' }).$type<WatchState>(),
    /** What its runs may do: only read and report, ask before changes, or change code on its own branch. */
    mode: text({ enum: ['report', 'ask', 'code'] })
      .notNull()
      .default('ask'),
    /** The branch each run starts from. `null`: the branch the project is on. */
    from: text('from_branch'),
    /** The one branch of an automation that changes code, which its runs go on with until it is merged. */
    branch: text(),
    repositories: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id),
    model: text().notNull(),
    effort: text({ enum: EFFORTS }),
    on: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** Why Vecdo turned it off itself. */
    stopped: text(),
    /** The marked task whose words Vecdo Bot had before it when it wrote those of this one. Its runs are marked too. */
    outside: text(),
    /** Since when its times count: made, turned on or its times changed. */
    since: integer().notNull(),
    createdAt: integer('created_at').notNull(),
    removedAt: integer('removed_at'),
  },
  (t) => [index('automation_project').on(t.projectId)],
)

/** Each time an automation ran, or was due and did not. A time of its schedule has one row at most. */
export const automationRuns = sqliteTable(
  'automation_run',
  {
    id: text().primaryKey(),
    automationId: text('automation_id')
      .notNull()
      .references(() => automations.id),
    /** The time of the schedule. `null` for "Run now", of which there may be many. */
    dueAt: integer('due_at'),
    status: text({ enum: ['starting', 'started', 'skipped', 'failed'] }).notNull(),
    reason: text(),
    /** Its agent found nothing to do or report, so the run was put away at once. */
    nothing: integer({ mode: 'boolean' }).notNull().default(false),
    /** What happened that started it, for an automation that waits for something to happen. */
    news: text({ mode: 'json' }).$type<News[]>().notNull().default([]),
    /** Made before the task, so that a run that an end of the engine cut off is made with the same ids. */
    workspaceId: text('workspace_id'),
    chatId: text('chat_id'),
    turnId: text('turn_id'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('automation_run_due').on(t.automationId, t.dueAt),
    index('automation_run_automation').on(t.automationId, t.createdAt),
  ],
)

/** What agents look at again later, once, in the chat where they planned it. */
export const followUps = sqliteTable(
  'follow_up',
  {
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    title: text().notNull(),
    prompt: text().notNull(),
    dueAt: integer('due_at').notNull(),
    onlyReads: integer('only_reads', { mode: 'boolean' }).notNull(),
    status: text({ enum: ['waiting', 'started', 'cancelled', 'failed'] }).notNull(),
    reason: text(),
    /** Made before the turn, so that one that an end of the engine cut off does not start twice. */
    turnId: text('turn_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('follow_up_chat').on(t.chatId), index('follow_up_due').on(t.status, t.dueAt)],
)

/** What the user keeps for later: words with files and folders, like a message that is not sent yet. */
export const ideas = sqliteTable('idea', {
  id: text().primaryKey(),
  text: text().notNull(),
  chips: text({ mode: 'json' }).$type<TextChip[]>().notNull(),
  attachments: text({ mode: 'json' }).$type<Attachment[]>().notNull(),
  folders: text({ mode: 'json' }).$type<SharedFolder[]>().notNull(),
  projectId: text('project_id'),
  createdAt: integer('created_at').notNull(),
  changedAt: integer('changed_at').notNull(),
  usedAt: integer('used_at'),
  /** What was added at its end, so that each is added once and can be taken out again (idea-additions.ts). */
  additions: text({ mode: 'json' }).$type<IdeaAddition[]>().notNull().default([]),
})

/** How the user likes to work, as agents noticed or the user wrote. */
export const preferences = sqliteTable('preference', {
  id: text().primaryKey(),
  text: text().notNull(),
  status: text({ enum: ['noticed', 'active', 'removed'] }).notNull(),
  seen: text({ mode: 'json' }).$type<Preference['seen']>().notNull(),
  byUser: integer('by_user', { mode: 'boolean' }).notNull(),
  createdAt: integer('created_at').notNull(),
  changedAt: integer('changed_at').notNull(),
})

/**
 * The requests to pause and to resume that were done, by the id that their client made, with what they answered: the same
 * request again does nothing again, also after tasks were paused or resumed in between.
 */
export const pauseRequests = sqliteTable('pause_request', {
  id: text().primaryKey(),
  kind: text({ enum: ['pause', 'resume'] }).notNull(),
  at: integer().notNull(),
  result: text({ mode: 'json' }).notNull(),
})

/**
 * What the engine kept before a command took it away, see `Backups.keep`. `making`: not proven yet, which never counts
 * and goes when the engine starts again. `items`: what exactly it holds, which only the engine reads.
 */
export const keptBackups = sqliteTable(
  'backup',
  {
    id: text().primaryKey(),
    projectId: text('project_id').notNull(),
    workspaceId: text('workspace_id'),
    chatId: text('chat_id'),
    decisionId: text('decision_id'),
    kind: text({ enum: ['files', 'branches', 'stash', 'worktree', 'push', 'database'] }).notNull(),
    what: text().notNull(),
    detail: text().notNull(),
    command: text().notNull(),
    where: text().notNull(),
    bytes: integer().notNull(),
    status: text({ enum: ['making', 'kept', 'undone'] }).notNull(),
    items: text({ mode: 'json' }).$type<unknown>().notNull(),
    undoOf: text('undo_of'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    undoneAt: integer('undone_at'),
  },
  (t) => [index('backup_decision').on(t.decisionId)],
)

/** What the engine knows of a thing of the local setup besides what clients see (`local-setup.ts`). Never a password. */
export interface LocalItems {
  /** How a command or an env file names it, looked at again before each use. */
  at?: DatabaseAt
  /** The server that it is on, the same for the same server only, `null` when Vecdo could not get in. */
  server?: string | null
  /** The container that it is in, or that it is. */
  container?: { id: string; name: string } | null
  /** Who made that container and when, as its labels say: a workspace. */
  containerBy?: string | null
  containerAt?: number | null
  /** What tells it from another one of its name that is made after it, `null` where its server has nothing like it. */
  birth?: string | null
  /** What its server counts of its sessions, and since when that is the same. */
  activity?: string | null
  quietSince?: number | null
  /** An env file of the project names it. */
  inEnv?: string | null
  /** The port of this computer that leads to it. */
  port?: number | null
  /** An env file by its path in the folder of the repository. */
  file?: string
  /** Where the database is that it leads to, never its address, `null` when it names none. */
  leads?: Where | null
}

/**
 * What a project has on this computer for its work, as the engine saw it: databases, containers, ports, env files and
 * where a test account is written (`local-setup.ts`). `key`: what makes it the same thing. `madeBy`: the workspace whose
 * command made it, only when the engine saw that it was not there before the command and was after it. `uses`: when each
 * task used it last. `backupId`: what was kept when it was removed.
 */
export const localThings = sqliteTable(
  'local_thing',
  {
    id: text().primaryKey(),
    projectId: text('project_id').notNull(),
    kind: text({ enum: ['database', 'container', 'port', 'env', 'account'] }).notNull(),
    key: text().notNull(),
    name: text().notNull(),
    what: text().notNull(),
    where: text().notNull(),
    bytes: integer(),
    /** `gone`: it went without Vecdo, which no client sees, so that who made it is still known when it is made again. */
    status: text({ enum: ['there', 'stopped', 'unknown', 'removed', 'gone'] }).notNull(),
    madeBy: text('made_by'),
    /** Its name when it made it, which stays when the task is deleted. */
    madeByName: text('made_by_name'),
    madeAt: integer('made_at'),
    reason: text(),
    copyOf: text('copy_of'),
    uses: text({ mode: 'json' }).$type<Record<string, number>>().notNull(),
    usedAt: integer('used_at'),
    seenAt: integer('seen_at').notNull(),
    lookedAt: integer('looked_at').notNull(),
    items: text({ mode: 'json' }).$type<LocalItems>().notNull(),
    backupId: text('backup_id'),
    removedBy: text('removed_by', { enum: ['user', 'bot', 'task'] }),
    removedAt: integer('removed_at'),
  },
  (t) => [uniqueIndex('local_thing_key').on(t.projectId, t.kind, t.key)],
)

/** What a row of the wake queue is about: the chat it happened in, its turn, and the question when it is one. */
export interface WakeAbout {
  chatId: string
  turnId: string
  decisionId?: string
  /** For Vecdo Bot: nothing ran between these times (`bot.away`). */
  away?: { from: number; to: number; why: 'slept' | 'off' }
  /** For Vecdo Bot: the pull request of the task, as GitHub said it. */
  pull?: { number: number; title: string; url: string }
  /** For Vecdo Bot: the project that the user handed over (`bot.project`). */
  projectId?: string
  /** For Vecdo Bot: the card that the user pressed, after which it goes on with something (`bot.card`). */
  cardId?: string
  /** For Vecdo Bot: what is wrong after a merge or a release (`main.red`, `release.red`, bot-after.ts). */
  trouble?: string
  /** For Vecdo Bot: what it waited for and why, in its words (`bot.waited`, bot-waits.ts). */
  waited?: { what: string; why: string }
  /** For Vecdo Bot: the tasks that write to each other on and on (`task.round`, to-and-fro.ts). */
  round?: { is: 'round' | 'oneWay'; times: number; chatIds: string[] }
}

/**
 * The wake queue: what happened that a chat is told about, like a task that it started and that finished, asks or
 * failed. A row is stored before anything is sent, so nothing is lost when the engine ends, and the chat is woken once
 * for all that wait (`wakes.ts`). `id`: what happened, the same each time it is heard, so that it is stored once. `kind`
 * is open text and `about` what it is about, so that more kinds can be told without another table: what is said of each
 * is read from the database again when the chat is woken. `held`: only from an engine before 2026-12-23,
 * which held it back when a chat was woken often; it waits again when this one starts. `turnId`: the turn that told it,
 * made before the turn, so that an end of the engine in between does not tell it twice.
 */
export const wakes = sqliteTable(
  'wake',
  {
    id: text().primaryKey(),
    chatId: text('chat_id')
      .notNull()
      .references(() => chats.id),
    kind: text().notNull(),
    about: text({ mode: 'json' }).$type<WakeAbout>().notNull(),
    status: text({ enum: ['waiting', 'held', 'sent', 'dropped'] }).notNull(),
    /** Why it was dropped or is held. */
    reason: text(),
    dueAt: integer('due_at').notNull(),
    turnId: text('turn_id'),
    createdAt: integer('created_at').notNull(),
    /** When it was sent or dropped. */
    endedAt: integer('ended_at'),
  },
  (t) => [index('wake_chat').on(t.chatId, t.status), index('wake_turn').on(t.turnId)],
)

/**
 * What Vecdo Bot did by itself and what was done with it, written down before it happens (vecdo-bot.ts). The brakes
 * count from here, so that they hold when the engine restarts in the middle: how many tasks it started, and how often it
 * took over the tasks of a main chat.
 */
export const botLog = sqliteTable(
  'bot_log',
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    text: text().notNull(),
    /** The chat that it is about, without a reference, so that the count stays when a task is deleted. */
    chatId: text('chat_id'),
    /** The question that it is about, without a reference for the same reason. */
    decisionId: text('decision_id'),
    at: integer().notNull(),
  },
  (t) => [index('bot_log_at').on(t.at)],
)

/**
 * What became of the notes of Vecdo Bot (bot-notes.ts): each entry that was added, changed or taken out, written down before
 * the note is. So nothing goes without a copy, and it is known when each entry was noted and in which turn.
 */
export const botNoteChanges = sqliteTable(
  'bot_note_changes',
  {
    id: text().primaryKey(),
    at: integer().notNull(),
    /** `memory`, `todo`, or `plans/<name>`. */
    note: text().notNull(),
    /** The heading that the entry stands under, empty for none. */
    under: text().notNull(),
    /** What stood there before. `null`: nothing did, or it is so long ago that it was forgotten. */
    was: text(),
    /** What stands there since. `null`: it was taken out. */
    now: text(),
    /** The turn in which the bot wrote it, without a reference. `null`: the user did. */
    turnId: text('turn_id'),
    /** Where each of the two is from, and where what went stood, so that it can come back. */
    about: text({ mode: 'json' }).$type<NoteAbout>(),
  },
  (t) => [index('bot_note_changes_at').on(t.at)],
)

/** How sure a mark is, the surest first, see `Authority.said`. */
export const CARRIED_SURE = ['always', 'here', 'maybe'] as const

/**
 * The turns of Vecdo Bot that had words from outside before them, each with the marked task of which it had them
 * (`Authority.spreads`). `sure`: that they are from there, only for this turn itself, or maybe. Written before the turn
 * begins, so without references. No row is ever taken away, and none gets less sure.
 */
export const botCarried = sqliteTable('bot_carried', {
  turnId: text('turn_id').primaryKey(),
  chatId: text('chat_id').notNull(),
  sure: text({ enum: CARRIED_SURE }).notNull().default('always'),
})

/**
 * The cards that Vecdo Bot prepared for the user (`cards.ts`). `change`: what the kind of the card worked out then, which
 * is exactly what its button does, and `words` all that the card says of it. `about`: what it is about within its kind.
 * `chatId` and `turnId`: where it was prepared, without references, so that what the user pressed stays written down when
 * that is deleted.
 */
export const botCards = sqliteTable(
  'bot_card',
  {
    id: text().primaryKey(),
    kind: text().notNull(),
    chatId: text('chat_id').notNull(),
    turnId: text('turn_id').notNull(),
    about: text().notNull(),
    change: text({ mode: 'json' }).$type<unknown>().notNull(),
    words: text({ mode: 'json' }).$type<CardWords>().notNull(),
    /** The task from which the bot had words of the outside before it when it prepared the card, see `CardAt.outside`. */
    outside: text({ mode: 'json' }).$type<{ chatId: string; name: string; earlier?: true }>(),
    state: text({ enum: ['open', 'doing', 'done', 'left', 'changed', 'failed', 'over'] }).notNull(),
    /** What the user chose on it, as its kind read it. */
    choice: text({ mode: 'json' }).$type<unknown>(),
    said: text(),
    result: text({ mode: 'json' }).$type<unknown>(),
    /** What the bot is told after it, when it goes on with something then. */
    tells: text(),
    at: integer().notNull(),
    until: integer().notNull(),
    /** When its change began, written down before anything of it happens, so that it never happens twice. */
    begunAt: integer('begun_at'),
    endedAt: integer('ended_at'),
  },
  (t) => [index('bot_card_at').on(t.at)],
)
