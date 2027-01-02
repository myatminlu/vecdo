import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  type Account,
  type EngineInfo,
  FAMILY_NAMES,
  Family,
  isOutOfSight,
  type Params,
  RequestError,
  type Result,
  type Settings,
  type Turn,
} from '@vecdo/protocol'
import { AccessMerges } from './access-merges.ts'
import { AccountPauses } from './account-pauses.ts'
import { Attachments } from './attachments.ts'
import { Authority } from './authority.ts'
import { Automations } from './automations.ts'
import { Backups, type Keeping } from './backups.ts'
import { BotApp } from './bot-app.ts'
import { BotPlaces, type PlaceTimes } from './bot-places.ts'
import { Browser, BrowserTools } from './browser.ts'
import type { AnyCardKind } from './cards/kind.ts'
import { CARD_KINDS } from './cards/kinds.ts'
import { Cards } from './cards.ts'
import { besideIn, type Crowded } from './check-queue.ts'
import { Checker } from './checker.ts'
import { CleanUp } from './clean-up.ts'
import { closesInTime } from './closing.ts'
import { codeOf } from './code.ts'
import { Computer } from './computer.ts'
import type { ComputerEyes } from './computer-look.ts'
import { Confirmations } from './confirmations.ts'
import { Context } from './context.ts'
import { findServer } from './database-backups.ts'
import { Decider } from './decider.ts'
import { Decisions } from './decisions.ts'
import { DEVICE_KEYS, TERMINAL_KEY } from './device-key.ts'
import { Devices } from './devices.ts'
import { collectDiagnostics, type DiagnosticsAsk, lastTaskOf } from './diagnostics.ts'
import { DockerFilter } from './docker-filter.ts'
import { DocsOffers } from './docs-offer.ts'
import { putAllBack } from './doubles.ts'
import { EndedPulls } from './ended-pulls.ts'
import { SaidEnough } from './enough.ts'
import { notMerged } from './enough-words.ts'
import { Eraser } from './erase.ts'
import { FileFinder } from './find-files.ts'
import { lookAt } from './folder-look.ts'
import { FollowUps } from './follow-ups.ts'
import { GitHub, repositoryOf } from './github.ts'
import { GithubForGit } from './github-git.ts'
import { GithubSignIn } from './github-sign-in.ts'
import { type Awake, GoingOn, systemAwake } from './going-on.ts'
import {
  findPrograms,
  type Guard,
  hostGuard,
  keepClosed,
  keepData,
  keepKnown,
  keepLogins,
  keepOut,
  keepPrivate,
  keepPrograms,
  keepUndeleted,
  keepUnmade,
  keepUnreadable,
  ownPrograms,
} from './guard.ts'
import { Hub } from './hub.ts'
import { Ideas } from './ideas.ts'
import { Importer } from './importer.ts'
import { InTheirPlace } from './in-their-place.ts'
import {
  type CliFamily,
  cancelInstall,
  ensureCliReady,
  findGit,
  type Installing,
  install,
  installsNow,
  needGit,
  unpacks,
  wasCancelled,
} from './install.ts'
import { LateAsks } from './late-asks.ts'
import { LeftBehind, type LeftTimes } from './left-behind.ts'
import { LeftContainers } from './left-containers.ts'
import { LeftSteps } from './left-steps.ts'
import { LetDo } from './let-do.ts'
import { LimitWatch } from './limit-watch.ts'
import { LinesRead } from './lines-read.ts'
import { type LocalEyes, serviceFiles } from './local-look.ts'
import { LocalSetup } from './local-setup.ts'
import { MadeHere } from './made-here.ts'
import { Many } from './many.ts'
import { MarkedByUser } from './marked-done.ts'
import { McpServers } from './mcp-servers.ts'
import { type Asleep, Merging } from './merging.ts'
import { Moves } from './moves.ts'
import type { Network } from './network.ts'
import { networkProbe, type Online } from './online.ts'
import { OpenHere } from './open-here.ts'
import { OwnBranches } from './own-branches.ts'
import { createOwn, makeOwnFolder, renameOver } from './own-files.ts'
import { findGh, getGh, isOldGh, tidyOwnGhs } from './own-gh.ts'
import { isOldGit, tidyOwnGits } from './own-git.ts'
import { OwnMerges } from './own-merges.ts'
import type { OwnRelease } from './own-programs.ts'
import { Pauses } from './pauses.ts'
import { openPhoneDoor, type PhoneDelays, Phones } from './phones.ts'
import { foundProgram, realPath, systemProgram, withLongPaths, withoutModulesOfPowerShell7 } from './platform.ts'
import { byTurns, setupFiles } from './policy.ts'
import { Preferences } from './preferences.ts'
import { execFile } from './processes.ts'
import type { MarkEyes } from './program-marks.ts'
import { type DockerHands, ProjectServices, type ServiceTimes } from './project-services.ts'
import type { Lookup } from './public-address.ts'
import { followPath } from './registered-path.ts'
import { type Adapters, Runner } from './runner.ts'
import { keepFromAgents } from './secret-paths.ts'
import { hostSecrets, type Secrets } from './secrets.ts'
import { startServer } from './server.ts'
import type { Service } from './service.ts'
import { SetAside } from './set-aside.ts'
import { SettledAsks } from './settled-asks.ts'
import { sharedWith } from './shared-folders.ts'
import type { Asker } from './sign-ins.ts'
import { SkillInstaller } from './skill-install.ts'
import { Skills } from './skills.ts'
import { StandingOrder } from './standing-order.ts'
import { type LineTimes, roomIn } from './start-line.ts'
import { StorageOfData } from './storage.ts'
import { Store } from './store.ts'
import { Switching } from './switching.ts'
import { TaskSecrets } from './task-secrets.ts'
import { TaskStates } from './task-states.ts'
import { TaskTools } from './task-tools.ts'
import { Terminals } from './terminals.ts'
import { TheirMerges } from './their-merges.ts'
import { TheirWords } from './their-words.ts'
import type { Trash } from './trash.ts'
import { type BotDelays, VecdoBot } from './vecdo-bot.ts'
import { OwnerGate } from './vecdo-bot-owner.ts'
import { BotPulls } from './vecdo-bot-pulls.ts'
import { BotSwitches } from './vecdo-bot-switch.ts'
import { BotTools } from './vecdo-bot-tools.ts'
import { Voice, type VoiceTimes } from './voice.ts'
import type { Google } from './voice-google.ts'
import { Talk } from './voice-talk.ts'
import { VoiceTools } from './voice-tools.ts'
import { type WakeDelays, Wakes } from './wakes.ts'
import { Widens } from './widens.ts'
import { sealClosed, sealPrivate } from './windows-helper.ts'
import { WorkLeft } from './work-left.ts'
import { isMadeAgain, Workspaces } from './workspaces.ts'

export interface Engine extends EngineInfo {
  /** Where it keeps everything, with the key of the terminal among its own files. */
  dataDir: string
  /** Where the user's phones call. `null` when it opened no door for them. */
  phoneUrl: string | null
  /** `forGood`: no other engine goes on right after it, so what the tasks left running and nobody uses ends with it. */
  close(how?: { forGood?: boolean }): Promise<void>
  /** What its end waits for now, for the log of one that does not end. `null` before it closes. */
  closingAt(): string | null
  /**
   * Pauses every task that an account works on, each at a safe point like "Pause all", and gives their turns when all
   * have ended as paused: for an account that is paused at a time, whose tasks then go on with another one.
   */
  pauseAccount(accountId: string): Promise<Turn[]>
}

interface Options {
  silenceMs?: number
  secrets?: Secrets
  /** The folder with the skills of the user for all projects, usually `~/.agents/skills`. */
  userSkills?: string | null
  /** Whether the Figma desktop app is on this computer, whose own server is suggested then. Not in tests. */
  figmaApp?: () => boolean
  /** Opens a page in the browser, for the sign-in of an MCP server. */
  openBrowser?: (url: string) => Promise<void>
  /** The data guard for the checks of projects. The adapters have it as well. */
  guard?: Guard
  /** The proxy through which the guard of Windows reaches the network, which keeps the hosts of each task. */
  network?: Network
  /**
   * Docker for the agents in the guard, through a socket of Vecdo for each task (`docker-filter.ts`). On macOS by
   * default, where the guard closes Docker otherwise; `null` for none.
   */
  docker?: DockerFilter | null
  /** Also look for chats in the CLIs' own folders, for logins that are not accounts yet. Not in tests. */
  defaultLogins?: boolean
  /** The shell of the terminals of the tool panel, and how long one stays without a client. The user's own by default. */
  terminals?: { shell?: string[]; aloneMs?: number }
  /** Whether the agent of a chat writes its first title after its first answer. Not in tests, whose agents are pretended. */
  titles?: boolean
  /** How long a minute of the settings lasts, like "Answer questions after". Shorter in tests. */
  minuteMs?: number
  /** How long a terminal waits for a yes in an app (`confirmations.ts`). Shorter in tests. */
  confirmMs?: number
  /** What keeps the computer awake while agents work or wait. The program of the system by default. */
  awake?: Awake
  /** Whether the internet is there, for tries after an error and before tasks are resumed. A fake in tests. */
  online?: Online
  /** To which addresses the name of a server leads, for the addresses that a script gets. Told in tests. */
  lookup?: Lookup
  /** How long a pause waits for the step that runs, and how long the tries after an error wait. Shorter in tests. */
  pauseGraceMs?: number
  /** How long a turn that was told to stop may take to end, before it ends without what works on it. Shorter in tests. */
  stopWithinMs?: number
  retryWait?: (attempt: number) => number
  networkPollMs?: number
  /** How long a task waits for a limit to reset when the CLI says no time, and how often it looks. Shorter in tests. */
  goOnRetryMs?: number
  goOnTickMs?: number
  /** After how long nobody has used a task it counts as unused for the storage. 30 days but in tests. */
  unusedMs?: number
  /**
   * After how long a finished task is cleaned up by itself, how often Vecdo looks for them, and how long a look waits
   * for the server of a project. Shorter in tests.
   */
  finished?: { afterMs?: number; everyMs?: number; fetchMs?: number }
  /**
   * When the checks of a task, and the tests and builds of its agent, wait for their turn: `crowded` says whether the
   * computer is very busy, which tests pretend, and otherwise it never is. `places`: how many run at once at most. The
   * times are shorter in tests.
   */
  checkQueue?: { crowded?: Crowded; places?: number; patienceMs?: number; lookMs?: number }
  /** How long an agent of Vecdo Bot only waits before it counts no more as one that works. Shorter in tests. */
  botPlaces?: PlaceTimes
  /**
   * How long tasks that go on by themselves wait for each other (`start-line.ts`). Whether the computer is very busy
   * they ask as the checks do, with the `crowded` of `checkQueue`. The times are shorter in tests.
   */
  startLine?: LineTimes
  /** For how long what agents start waits at most until this computer has room for it. Shorter in tests. */
  roomMs?: number
  /** How often it is looked for what goes on without an answer of the user (late-asks.ts), and the clock. In tests. */
  lateAsks?: { tickMs?: number; now?: () => number }
  /** How the engine starts with the user's session. Not set up in tests. */
  service?: Service
  /** What `engine.quit` does: the program of the engine ends. Only the engine closes in tests. */
  quit?: (forGood: boolean) => void
  /**
   * Bring in the MCP servers of the CLIs by itself: at the start, for a new login and now and then. Not in tests, which
   * look at the servers that were found.
   */
  importTools?: boolean
  /** Asks the CLIs again for limits that may have changed, like after a sleep or a reset. Off in tests. */
  watchLimits?: boolean
  /** Let the production engine maintain installed CLIs. Tests use their own installer fixtures. */
  maintainClis?: boolean | { idleCheckMs: number }
  /** The git that the engine gets where a task needs one and there is none (own-git.ts). None in tests. */
  ownGit?: Pick<Installing, 'git' | 'get' | 'retryMs' | 'free'>
  /** The GitHub CLI that the engine gets once the user connects GitHub and has none (own-gh.ts). None in tests. */
  ownGh?: { release: OwnRelease | null } & Pick<Installing, 'get' | 'retryMs' | 'free'>
  /** How often an update of a CLI that waits looks whether its CLI rests now. Shorter in tests. */
  cliWaitMs?: number
  /** The GitHub CLI, which lists the repositories of the user and merges what the Decider decided. `gh` by default. */
  githubCommand?: string[]
  /** When the copies of deleted tasks go from the disk, which is sooner in tests. */
  erasing?: ConstructorParameters<typeof Eraser>[0]['times']
  /** How much is kept of what commands take away, the room of the disk and the clock for it. Other in tests. */
  keeping?: Partial<Pick<Keeping, 'limits' | 'free' | 'now' | 'pullRequests' | 'pullRequestsInto' | 'servers'>>
  /** How the engine sees the containers and programs of this computer for the local setup. Without it there is none. */
  local?: LocalEyes
  /**
   * How it sees how this computer is and what uses it (computer.ts), and how far apart it looks twice, which is shorter
   * in tests. Without it nobody is told.
   */
  computer?: ComputerEyes
  computerGapMs?: number
  /**
   * How it sees and ends what tasks left running (left-behind.ts), with a clock and times that are others in tests.
   * Without it, and on Windows, nothing is marked, looked at or stopped. `null`: this system needs none.
   */
  leftBehind?: {
    eyes: MarkEyes | null
    now?: () => number
    wait?: (ms: number) => Promise<unknown>
    times?: Partial<LeftTimes>
  }
  /**
   * How it opens Docker and starts the containers of a project when a check or a task needs them (project-services.ts),
   * with a clock and times that are others in tests. Without it nothing is opened or started.
   */
  services?: {
    hands: DockerHands
    now?: () => number
    wait?: (ms: number) => Promise<unknown>
    times?: Partial<ServiceTimes>
  }
  /**
   * Gets what says for a waiting question whether the engine kept what its command takes away and proved it
   * (`Decisions.keepFor`), which whoever answers for the user asks first. Tests ask it.
   */
  keepGate?: (keepFor: Decisions['keepFor']) => void
  /** How often it looks whether the time of a pause of an account has come, see `AccountPauses`. Shorter in tests. */
  accountPauseMs?: number
  /** How often automations look whether a time has come, and their clock. Shorter and pretended in tests. */
  automations?: { tickMs?: number; now?: () => number }
  /**
   * How often a merge of the Decider asks GitHub again, how long it waits for the checks on GitHub, and for them to
   * show. Shorter in tests.
   */
  merging?: { pollMs?: number; waitMs?: number; noChecksMs?: number }
  /**
   * The folders of this computer whose files the links of chats may show besides those of the tasks and their projects:
   * the home folder and the temporary folders by default. Others in tests, whose folders are all temporary.
   */
  ownFolders?: string[]
  /** How Vecdo moves files to the Trash for the agents of This computer: the user's own Trash, but in tests. */
  trash?: Trash
  /**
   * How long a chat is told later about the tasks it started, how long its hour lasts, and its clock, which are others
   * in tests. `held`: whether nothing may start by itself in a chat now for another reason than a pause of the user,
   * which always holds it.
   */
  wakes?: Partial<WakeDelays> & { now?: () => number; held?: (chatId: string) => boolean }
  /** How often it is looked at how all tasks stand, and how long what changed gathers, which are others in tests. */
  states?: { tickMs?: number; soonMs?: number }
  /** How long after a turn a chat goes to the project of its tasks (`Moves`), which is another time in tests. */
  moveAfterMs?: number
  /** How long Vecdo Bot waits for what, and its clock, which are others in tests. */
  vecdoBot?: Partial<BotDelays> & {
    now?: () => number
    /** How long the independent check may take, whether one permission is taken as a sample, and the minimum guard. */
    checkMs?: number
    sampled?: () => boolean
    minimum?: () => boolean
    /** The kinds of cards that it can prepare (cards/kinds.ts). */
    cards?: readonly AnyCardKind[]
  }
  /**
   * Opens a door for the user's phones on this computer (`phones.ts`): on which port, for which pages, and how long it
   * waits for what. Only in tests and for the pretended phone of `pnpm phone:try`. The released engine has none yet.
   */
  phones?: { port?: number; origins?: readonly string[] } & Partial<PhoneDelays>
  /**
   * Another Google, and other times, for the voice in tests. Never from the environment: the key of the user goes there.
   */
  voice?: { google?: Google; times?: Partial<VoiceTimes>; now?: () => number }
}

/** How often the settings of the CLIs are looked at again for new MCP servers. */
const IMPORT_EVERY_MS = 15 * 60_000
/** As many values of secrets as a diagnostics file looks for: far more than the tasks of a user have. */
const MOST_KEPT_VALUES = 1000
/** How often finished tasks are looked for, when the user lets them go by themselves. */
const CLEAN_UP_EVERY_MS = 60 * 60_000
/** How often what was kept for Undo longer than its days is removed. */
const SWEEP_EVERY_MS = 60 * 60_000
const CLI_IDLE_CHECK_MS = 60_000
const CLI_UPDATE_EVERY_MS = 24 * 60 * 60_000
/** How often an update that waits for its CLI looks whether it rests now. */
const CLI_WAIT_MS = 2_000
/** So long the end of the engine waits for a git that only reads, like in a big folder. Then nothing is lost without it. */
const GIT_ENDS_WITHIN_MS = 10_000

/** The last 4 letters of an API key, which the screens show. Never more of it leaves the keychain. */
const hintOf = (secret: string) => secret.slice(-4)

/** Starts an engine that keeps everything it stores in `dataDir`. */
export async function startEngine(
  dataDir: string,
  adapters: Adapters,
  {
    secrets = hostSecrets(),
    userSkills = null,
    figmaApp = () => false,
    openBrowser = openInBrowser,
    guard = hostGuard(),
    defaultLogins = false,
    docker = process.platform === 'darwin' ? new DockerFilter({ folder: join(dataDir, 'docker') }) : null,
    ...options
  }: Options = {},
): Promise<Engine> {
  // The address and the key of the engine are for the user's apps: nothing in the guard may read them. Nor the logins of
  // the accounts in their folders, like the auth.json of Codex: an agent reads only the folder of its own account.
  // Nor what a later Vecdo keeps keys in: the key that seals its secrets in the keychain, the files with secrets before
  // they are moved into place, and the keys of the turns of API keys. They are closed before any of them is there, so
  // that a process that a guard of this Vecdo started, and that still runs after an update made them, cannot read them.
  const file = join(dataDir, 'engine.json')
  keepUnreadable(file, `${file}.new`, join(dataDir, 'seal.key'))
  // Nor the key of the terminal, with which `vecdo` proves that it runs in a terminal of the user (devices.ts).
  const terminalKey = join(dataDir, TERMINAL_KEY)
  keepUnreadable(terminalKey, `${terminalKey}.new`)
  // Nor Vecdo's own database, with the chats and decisions of every project.
  // With the copies that are kept beside it, like data.db.before-15-18, which hold the same.
  keepUnreadable(...['data.db', 'data.db-wal', 'data.db-shm', 'data.db.*'].map((name) => join(dataDir, name)))
  keepPrivate(join(dataDir, 'accounts'), join(dataDir, 'private'), join(dataDir, 'turn-keys'))
  // Nor the keys of the user's apps, which each app keeps in a file of its own there.
  const deviceKeys = join(dataDir, DEVICE_KEYS)
  keepPrivate(deviceKeys)
  // Nor what Vecdo kept of what commands took away, for Undo: it can hold an env file with secrets.
  keepPrivate(join(dataDir, 'backups', 'kept'))
  // Nor the folders of the CLIs there that are only for their own turns, like those of Antigravity for each workspace,
  // with the login that agy writes in one when the guard closes the keychain.
  keepPrivate(...Object.values(adapters).flatMap((adapter) => adapter.privateFolders?.() ?? []))
  // Nor the default logins of the CLIs outside the data, like ~/.codex/auth.json: only the agents of that login.
  keepLogins(...Object.values(adapters).flatMap((adapter) => adapter.loginFiles?.() ?? []))
  // Nothing in the guard writes in the data folder but its own folders there, nor moves it (guard.ts).
  keepData(dataDir)
  // Nor makes or changes what the user's own CLIs would run later, like their settings with hooks, in a turn of any
  // account (H2).
  keepClosed(...Object.values(adapters).flatMap((adapter) => adapter.userSettings?.() ?? []))
  // Nor, outside its own folders, what a CLI would follow or run later in a folder of the user, like the instructions of
  // a project (L1).
  keepUnmade(...Object.values(adapters).flatMap((adapter) => adapter.projectSettings?.() ?? []))
  // Nor reaches what the user's own CLIs take orders through, like the sockets of the sessions of Claude Code (#207b).
  keepOut(...Object.values(adapters).flatMap((adapter) => adapter.userControl?.() ?? []))
  // Nor deletes the user's own data that a turn writes beside, like the conversations of the user's own Claude Code.
  keepUndeleted(...Object.values(adapters).flatMap((adapter) => adapter.userData?.() ?? []))
  // Nor the secrets that a CLI keeps for the user in a file, like the plugin secrets of Antigravity on Windows.
  const userSecrets = Object.values(adapters).flatMap((adapter) => adapter.userSecrets?.() ?? [])
  keepUnreadable(...userSecrets)
  // Nor, in the minimum guard, where everything else of the computer is open, the programs of Vecdo itself, which run
  // outside every guard.
  keepPrograms(...ownPrograms())
  // The git that the engine runs itself, by its whole path, found before any agent runs. Also the one that Vecdo got
  // itself on a computer without one.
  findPrograms()
  findGit(dataDir)
  findGh(dataDir)
  // Every PowerShell that it starts, and the CLIs, checks and terminals that it starts, takes the modules of its own,
  // also when a terminal of PowerShell 7 started Vecdo and left its modules first.
  if (process.platform === 'win32') {
    const modules = withoutModulesOfPowerShell7(process.env.PSModulePath)
    if (modules === undefined) delete process.env.PSModulePath
    else process.env.PSModulePath = modules
    // Its own git, and that of the CLIs, checks and terminals.
    process.env.GIT_CONFIG_PARAMETERS = withLongPaths()
    // What is installed while the engine of the app runs, like Node.js, is found too.
    if (options.maintainClis === true) followPath()
  }
  const logDir = join(dataDir, 'logs')
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  // Nor the secrets of the tasks: the agent of a task reads only those of its own task (`readable` of its turn).
  // And nothing in the guard changes or makes anything in their folder, which the engine alone writes: no link or
  // pipe in the place of a file of the engine. It is made now, before anything runs in the guard.
  const taskSecrets = new TaskSecrets(join(dataDir, 'secrets'))
  taskSecrets.prepare()
  // What a diagnostics file must not hold: the secrets of its task first, then those of the other tasks.
  const keptValues = (chatId: string | null): string[] =>
    [...new Set([...(chatId ? [chatId] : []), ...taskSecrets.chats()])]
      .flatMap((chat) => taskSecrets.values(chat))
      .slice(0, MOST_KEPT_VALUES)
  // Reading what Vecdo kept of what commands took away is reading a secret, also where no guard is (`secret-paths.ts`),
  // and so is reading the secrets of another task.
  for (const at of [dataDir, realPath(dataDir)]) keepFromAgents(join(at, 'backups', 'kept'), join(at, 'secrets'))
  if (!makeOwnFolder(logDir, dataDir, { heal: true })) throw new Error(`${logDir} could not be made`)
  // Nor the logs of the turns, which have all that a CLI said as it said it: also a value that an agent gave to
  // save_secret or read from a secret of its task, which another task must not find there.
  keepPrivate(taskSecrets.root, logDir)
  keepClosed(taskSecrets.root)
  const accountsDir = join(dataDir, 'accounts')
  if (!makeOwnFolder(accountsDir, dataDir)) throw new Error(`${accountsDir} could not be made`)
  if (!makeOwnFolder(deviceKeys, dataDir)) throw new Error(`${deviceKeys} could not be made`)
  const closedSecrets = [
    file,
    `${file}.new`,
    join(dataDir, 'seal.key'),
    terminalKey,
    `${terminalKey}.new`,
    join(dataDir, 'private'),
    join(dataDir, 'turn-keys'),
    deviceKeys,
    join(dataDir, 'guard'),
  ].filter((path) => existsSync(path))
  sealClosed(closedSecrets)
  // Those of the user's CLIs too, which are not Vecdo's own: one that cannot be marked never keeps Vecdo from starting.
  try {
    sealClosed(userSecrets.filter((path) => existsSync(path)))
  } catch (error) {
    console.error('A file of secrets of a CLI could not be marked closed', error)
  }
  sealPrivate([accountsDir])
  const store = new Store(join(dataDir, 'data.db'))
  // What an agent writes besides its answer, like a command it asks about, a note or what it found in a review, never
  // reaches the database with a value that its task keeps as a secret.
  store.hides = (chatId, text) => taskSecrets.known(chatId).hide(text)
  // From here on, a row that grants something counts only with the signature of a device of the user.
  const devices = new Devices(store, dataDir)
  sealClosed([terminalKey])
  const confirmations = new Confirmations(store, options.confirmMs)
  // Nor anything new in the user's own folders of the projects, where no task works (L1).
  keepKnown(() =>
    store
      .listProjects()
      .filter((project) => !project.computer)
      .flatMap((project) => [project.path, ...project.repositories]),
  )
  options.network?.keepWith((workspaceId, reached) => store.addNetwork(workspaceId, reached))
  // What the CLIs left in folders of the engine that no turn has used for days, like the temporary files of Claude Code:
  // only now, as the one engine of this folder, before any turn of it runs.
  await Promise.all(Object.values(adapters).map((adapter) => adapter.tidy?.()))
  // A file that sets up a shell counts as changed by a turn when it changed while one ran, also before the engine started
  // again (S6-2).
  setupFiles.changedByTurn = byTurns(() => store.turnTimes())
  /**
   * The folder of a login that Vecdo keeps for the CLI's one account (`ownLoginFolder`), like that of Antigravity on
   * Windows, which the guard keeps from the agents of every other account: `null` where the CLI keeps it itself.
   */
  const ownFolderOf = (account: Pick<Account, 'id' | 'family'>): string | null => {
    if (!adapters[account.family].ownLoginFolder) return null
    const folder = join(accountsDir, account.id)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    sealPrivate([folder])
    return folder
  }
  // Also for an account that was added before its CLI kept the login there, once: it signs in again there, and is not
  // signed in until then, so that it never looks usable and fails only in a task.
  for (const account of store.listAccounts()) {
    if (account.kind !== 'login' || account.home || account.removedAt) continue
    const folder = ownFolderOf(account)
    if (!folder) continue
    store.moveAccount(account.id, folder)
    if (account.info) store.saveAccountInfo(account.id, { ...account.info, signedIn: false })
  }
  // The programs the user has chosen for the agents, and whether Claude Code may send its telemetry, now and whenever they
  // change. Before anything here starts a CLI.
  const useClis = ({ cliPaths, claudeTelemetry }: Settings) => {
    for (const family of Family.options) adapters[family].useCli?.(cliPaths[family] ?? null)
    adapters.claude.useTelemetry?.(claudeTelemetry !== false)
  }
  useClis(store.getSettings())
  store.onChange((change) => {
    if (change.kind === 'settings') useClis(change.settings)
  })
  const decisions = new Decisions(store, {
    minuteMs: options.minuteMs,
    secretsOf: (chatId) => taskSecrets.folderOf(chatId),
    minimum: options.vecdoBot?.minimum,
    lookup: options.lookup,
  })
  // Its words follow how the user wants to be talked to, like in Burmese, from the notes made below.
  const decider = new Decider(store, adapters, {
    style: () => context.style(),
    // Made below, and only asked once the engine runs.
    pictureAt: (picture) => attachments.pathOf(picture),
    dataDir,
  })
  decisions.useDecider(decider)
  decider.useAnswer((id, answer) => void decisions.answer(id, answer, 'decider'))
  const backups = new Backups(join(dataDir, 'backups'))
  const workspaces = new Workspaces(store, backups, join(dataDir, 'workspaces'), join(dataDir, 'folders'), dataDir, {
    ownFolders: options.ownFolders,
  })
  // Automations without code worked in Everyday before it became This computer.
  workspaces.adoptEveryday()
  const context = new Context(store, join(dataDir, 'context'))
  // The skills of the user's other agents and Vecdo's own come along for every agent, unless the user turned them off
  // or has one of the same name. One look for each folder of a CLI: logins that share it have the same skills.
  const skillSources = () => {
    const looked = new Set<string>()
    return store.listAccounts().flatMap((account) => {
      const where = `${account.family}:${account.home ?? ''}`
      if (account.kind !== 'login' || looked.has(where)) return []
      looked.add(where)
      return adapters[account.family].skillFolders?.(account) ?? []
    })
  }
  // Adding skills, as the owner chose on 2026-12-10: into the folder for every project, with the list of npx skills.
  const installer = new SkillInstaller({
    ...{ user: userSkills, staging: join(dataDir, 'skill-staging'), store, guard },
    haveGit: () => haveGit(),
  })
  // What was copied to be looked at before the engine last ended is not used again. It never keeps the engine from
  // starting, whatever was left there.
  await installer.forgetStaged()
  // Nor an older git or GitHub CLI that Vecdo got itself, or one that broke off. Now that this engine has the data
  // folder alone.
  tidyOwnGits(dataDir)
  tidyOwnGhs(dataDir)
  const skills = new Skills(userSkills, {
    ...{ linkDir: join(dataDir, 'skills'), off: () => store.getSettings().skillsOff },
    others: skillSources,
    origin: (path, scope) => installer.originOf(path, scope),
  })
  const mcp = new McpServers({
    ...{ store, secrets, adapters, openBrowser, guard, folder: join(dataDir, 'mcp'), dataDir },
    callbackUrl: () => hub.callbackUrl,
    figmaApp,
  })
  const hub = new Hub({ store, decisions, servers: mcp })
  await hub.start()
  mcp.connectAll()
  const attachments = new Attachments(join(dataDir, 'attachments'), guard)
  const online = options.online ?? networkProbe()
  const ownBranches = new OwnBranches(store)
  const places = new BotPlaces(store, options.botPlaces)
  const runner = new Runner({
    attachments,
    store,
    ownBranches,
    workspaces,
    context,
    decisions,
    adapters,
    secrets,
    taskSecrets,
    skills,
    hub,
    guard,
    docker,
    marksFor: (chatId) => leftBehind.marksFor(chatId),
    logDir,
    dataDir,
    ...options,
    online,
    checkQueue: { ...options.checkQueue, beside: (begun) => besideIn(computer)(begun) },
    places,
  })
  const pauses = new Pauses({ store, runner, adapters, online })
  const preferences = new Preferences(store)
  const ideas = new Ideas({ store, attachments, look: () => sharedWith(dataDir) })
  const followUps = new FollowUps({ store, workspaces, runner, ...options.automations })
  // Work goes on while the user is away, with the same login: after a limit has reset and after a shutdown.
  const goingOn = new GoingOn({
    store,
    awake: options.awake ?? systemAwake(() => store.getSettings().keepAwake),
    check: (id) => runner.check(id),
    start: (params, byHand) => runner.start(params, 'vecdo', '', [], null, byHand),
    instead: (turn) => accountPauses.instead(turn),
    pause: (turn) => void runner.pauseAtRest(turn, 'user'),
    ...{ retryMs: options.goOnRetryMs, tickMs: options.goOnTickMs },
    line: { crowded: options.checkQueue?.crowded, ...options.startLine },
  })
  // At the time that the user set, the agents of an account stop and their tasks go on with another login.
  const accountPauses = new AccountPauses({
    ...{ store, runner, pauses, tickMs: options.accountPauseMs },
    waits: (chatId) => goingOn.goesOn(chatId) === 'yes',
  })
  const github = new GitHub(options.githubCommand)
  const githubCli = () => {
    const found = foundProgram('gh')
    return options.githubCommand ?? (found ? [found] : null)
  }
  const githubForGit = new GithubForGit({ dataDir, github, command: githubCli })
  workspaces.useGithub(githubForGit)
  const { release: ghRelease = null, ...gettingGh } = options.ownGh ?? {}
  const githubSignIn = new GithubSignIn({
    ...{ dataDir, github, git: githubForGit, command: githubCli, open: openBrowser },
    ...{ release: ghRelease, getting: gettingGh },
  })
  // What waited while something was held goes on: what waited for a limit or was cut off, what is due, and the chats that
  // have news of their tasks. The wake queue after going on, which may have gone on with what a shutdown cut off.
  const released = () => {
    goingOn.begin()
    accountPauses.move()
    wakes.begin()
    void automations.tick()
    void followUps.tick()
  }
  // How this computer is and what uses it, for whoever asks.
  const computer = new Computer({
    ...{ eyes: options.computer ?? null, store, folder: dataDir, gapMs: options.computerGapMs },
    // The internet is there when one of the hosts can be reached that the agents of the user need.
    online: async () => {
      const families = new Set(store.listAccounts().map(({ family }) => family))
      const hosts = [...families].flatMap((family) => adapters[family].reaches ?? [])
      const reached = await Promise.all((hosts.length > 0 ? hosts : [null]).map((host) => online(host)))
      return reached.includes(true)
    },
    own: () => leftBehind.list(),
  })
  const room = roomIn(computer, {
    ...{ crowded: options.checkQueue?.crowded, patienceMs: options.roomMs },
    agents: (withinMs) => runner.agents(withinMs),
  })
  runner.useLine(goingOn, room)
  // The pull requests of all tasks as GitHub says them, by which it is known how a task stands and what of its questions
  // is settled. The clock of Vecdo Bot looks at them, also while it is off.
  const madeHere = new MadeHere()
  const pulls = new BotPulls({
    ...{ store, github, origin: (id, repository) => workspaces.origin(id, repository) },
    isAllIn: (id, commit) => workspaces.isAllIn(id, commit),
    made: (folder) => madeHere.in(folder),
    ended: (pull, chatId) => {
      vecdoBot.pullEnded(pull, chatId)
      enough.pullEnded(pull, chatId)
    },
  })
  const settledAsks = new SettledAsks({
    ...{ store, github, repositoriesOf: (id) => pulls.repositories(id), pullsOf: (id) => pulls.of(id) },
  })
  // What became of those that ended, for good, for the chats that still link to them.
  const endedPulls = new EndedPulls({
    ...{ store, github, pulls, origin: (id) => pulls.read(() => workspaces.originOfProject(id)) },
  })
  // Vecdo Bot, off until the user turns it on (vecdo-bot.ts).
  const vecdoBot: VecdoBot = new VecdoBot({
    ...{ store, workspaces, runner, pauses, computer, released, skills, notes: join(dataDir, 'context') },
    rules: () => context.rulesForBot(),
    ...{ pulls, stateOf: (chat) => states.of(chat) },
    looked: async (now) => {
      await settledAsks.look(now)
      await endedPulls.look(now)
    },
    github,
    goesOn: (chatId) => goingOn.goesOn(chatId) !== 'no' && !goingOn.waitsForUser(chatId),
    ...{ stateBy: (chat, pull) => states.by(chat, pull), left: (chat, pulls) => left.of(chat, pulls) },
    ...{ delays: options.vecdoBot, now: options.vecdoBot?.now },
  })
  // What did not go in of the work of a task whose pull requests are all over.
  const left: WorkLeft = new WorkLeft({
    ...{ store, read: (id, shas) => pulls.read(() => workspaces.workLeft(id, shas)) },
    ...{ changed: () => states.lookSoon(), now: options.vecdoBot?.now },
  })
  // How each task stands, for all that shows it (task-states.ts).
  const states: TaskStates = new TaskStates({
    ...{ store, pulls, left, ended: endedPulls, stands: (turnId) => vecdoBot.stands(turnId) },
    goesOn: (chatId) => goingOn.goesOn(chatId),
    ...{ late: (chat, log) => lateAsks.stands(chat, log), delays: options.states, now: options.vecdoBot?.now },
  })
  // What tasks ask at the end of an answer and nobody answers goes on with what their agents recommend (late-asks.ts).
  const lateAsks: LateAsks = new LateAsks({
    ...{ store, stateOf: (chat) => states.of(chat), changed: () => states.lookSoon() },
    goOn: (ended, text, wentOn) => runner.goOnBy(ended, text, 'vecdo', wentOn),
    ...{ minuteMs: options.minuteMs, now: options.vecdoBot?.now, ...options.lateAsks },
  })
  // A chat that split off tasks is told when one of them finishes, asks or fails, with the login that worked there.
  // Nothing wakes a chat that the user paused, nor any chat after "Pause all": what waits stays in the queue, and is
  // looked at again where everything is released.
  const wakes = new Wakes({
    store,
    start: (params, woke) => {
      // What it is told has words of its tasks, also of one that read text from outside.
      for (const { chatId } of woke.tasks) if (store.outsideOf(chatId, 'said')) authority.spreads(chatId, params.chatId)
      runner.start(params, 'vecdo', '', [], woke)
    },
    goesOn: (chatId) => (goingOn.waitsForUser(chatId) ? 'no' : goingOn.goesOn(chatId)),
    held: (chatId) => store.held(chatId) || options.wakes?.held?.(chatId) === true,
    isQuiet: (turnId) => enough.isQuiet(turnId),
    ...{ delays: options.wakes, now: options.wakes?.now, bot: vecdoBot, stateOf: (chat) => states.of(chat) },
  })
  vecdoBot.useWakes(wakes)
  // What a project has on this computer for its work, which its tasks use again (local-setup.ts).
  const localSetup = new LocalSetup({
    ...{ store, backups, eyes: options.local ?? null, find: options.keeping?.servers ?? findServer },
    ...{ foldersOf: (projectId) => workspaces.keptFolders(projectId), now: options.keeping?.now },
    stateOf: (chat) => states.of(chat),
  })
  // Docker for the checks and the tasks of a project, which Vecdo opens itself when it is closed.
  const services = options.services
    ? new ProjectServices({
        ...{ ...options.services, store, folders: () => workspaces.foldersOfProjects() },
        usesDocker: (workspaceId) => docker?.isUsedBy(workspaceId) === true,
        files: async (projectId) => {
          const { path, repositories } = store.getProject(projectId)
          return serviceFiles(path, ...repositories)
        },
      })
    : null
  if (services) runner.useServices(services)
  // What Vecdo Bot may answer for the user, and the independent check before what it lets go on in some cases.
  const checker = new Checker({
    ...{ store, adapters, dataDir, folder: join(dataDir, 'check'), attachments },
    ...{ checkMs: options.vecdoBot?.checkMs, now: options.vecdoBot?.now },
  })
  // What a line of an agent runs is read before anybody is asked about it, with the login with which that agent works.
  const lines = new LinesRead({
    ...{ store, adapters, checker, now: options.vecdoBot?.now },
    style: () => context.style(),
  })
  decisions.useLines(lines)
  runner.useLines(lines)
  // A task that wants too much of what is the user's: only they let it go on.
  const pause = (turnId: string, why: string) => {
    runner.pause(turnId, 'user', why).catch((error) => console.error(`The turn ${turnId} could not be paused`, error))
  }
  const authority = new Authority({
    ...{ store, decisions, checker, bot: vecdoBot, unguarded: (turnId) => runner.isUnguarded(turnId), pause },
    ...{ now: options.vecdoBot?.now, sampled: options.vecdoBot?.sampled, minimum: options.vecdoBot?.minimum },
  })
  decisions.useGate(authority)
  vecdoBot.useGate(authority)
  // What Vecdo Bot does in the place of the user, decided in one place for all of its tools.
  const inTheirPlace = new InTheirPlace({
    ...{ store, bot: vecdoBot, authority, checker, now: options.vecdoBot?.now },
    pausedAt: (chatId) => pauses.pausedAt(chatId),
    gate: new OwnerGate({
      ...{ store, carries: (turnId) => authority.carries(turnId) },
      fromTerminal: (messageId) => !store.hasWords(messageId),
    }),
  })
  // The same in a task that they lead themselves with full permission: what stays theirs there is left out.
  const setAside = new SetAside({
    ...{ store, decisions, pause, now: options.vecdoBot?.now },
    tell: (text) => vecdoBot.saysLeftOut(text),
  })
  decisions.useSetAside(setAside)
  // Tasks that go on with another account, model or effort, as the user chose it in the app or wrote it to Vecdo Bot.
  const switching = new Switching({
    ...{ store, runner, now: options.vecdoBot?.now },
    goingOn: { goesOn: (chatId) => goingOn.goesOn(chatId), chosen: (chatIds) => goingOn.chosen(chatIds) },
  })
  const switches = new BotSwitches({
    ...{ store, bot: vecdoBot, place: inTheirPlace, runner, switching, now: options.vecdoBot?.now },
    goingOn: { goesOn: (chatId) => goingOn.goesOn(chatId) },
  })
  // What the user does to many tasks with one request.
  const many = new Many({ store, workspaces, open: (workspaceId) => states.openIn(workspaceId) })
  // What the user lets a task do from the list of what was set aside for them.
  const letDo = new LetDo({
    ...{ store, runner, pauses, bot: vecdoBot, now: options.vecdoBot?.now },
    dropped: (decision) => authority.learned.dropped(decision),
  })
  decisions.useLetDo(letDo)
  hub.useSteps(letDo)
  vecdoBot.useLetDo({
    tick: () => {
      letDo.tick()
      setAside.tick()
    },
  })
  // What the user stopped goes on only when they let it (enough.ts).
  const enough: SaidEnough = new SaidEnough({
    ...{ store, checker, runner, workspaces, pulls, followUps, letDo, lateAsks, goingOn, decider, wakes },
    ...{ bot: vecdoBot, waits: vecdoBot.waits },
  })
  // What they mark as done themselves, one task or many at once (marked-done.ts).
  const marked = new MarkedByUser({ store, enough, runner, decider, stateOf: (chat) => states.of(chat) })
  runner.useEnough(enough)
  pauses.useEnough(enough)
  followUps.useEnough(enough)
  // The documents that finished work leaves behind are offered to them once.
  const docs = new DocsOffers({ store, workspaces, runner })
  runner.useDocs(docs)
  const taskTools = new TaskTools({
    local: localSetup,
    ...{ store, workspaces, runner, decisions, context, attachments, dataDir, taskSecrets },
    ...{ followUps, preferences, wakes },
    ...{ trash: options.trash, network: options.network, bot: vecdoBot, guard, services, enough },
    stateOf: (chat) => states.of(chat),
  })
  // What the bot prepares for one press of the user, for what only they change.
  const cards = new Cards({
    ...{ store, bot: vecdoBot, kinds: options.vecdoBot?.cards ?? CARD_KINDS },
    ...{ gate: authority, place: inTheirPlace, now: options.vecdoBot?.now },
  })
  vecdoBot.useCards(cards)
  hub.useTasks(taskTools)
  hub.useGate(authority)
  taskTools.useGate(authority)
  runner.useAuthority(authority)
  // Their one word to finish everything, by which also what goes live goes on.
  const order = new StandingOrder({
    ...{ store, github, workspaces, checker, bot: vecdoBot, now: options.vecdoBot?.now },
  })
  // What was left out is shown to them once, with the reason and what gets it done.
  const leftSteps = new LeftSteps({ store, now: options.vecdoBot?.now })
  store.onDecision((decision) => leftSteps.changed(decision))
  vecdoBot.useSteps(leftSteps)
  runner.useSteps(leftSteps)
  hub.useBot({
    is: (chatId) => vecdoBot.is(chatId),
    tools: new BotTools({
      ...{ bot: vecdoBot, gate: authority, store, workspaces, runner, tasks: taskTools },
      ...{ computer, attachments, skills, cards, switches },
      place: inTheirPlace,
      ...{ order, services, enough, stateOf: (chat) => states.of(chat) },
      steps: leftSteps,
      app: new BotApp({ store, place: inTheirPlace, pauses, runner, bot: vecdoBot, marked }),
      now: options.vecdoBot?.now,
    }),
  })
  runner.useBot(vecdoBot)
  hub.useRunner(runner)
  hub.useSkills(installer)
  // What commands take away is kept first and proven by the engine itself, from what it finds itself (`Backups.keep`).
  backups.attach({
    store,
    projects: () => store.listProjects().map(({ id }) => id),
    foldersOf: (projectId) => workspaces.keptFolders(projectId),
    repositoryOf: (workspaceId, folder) => workspaces.keptOf(workspaceId, folder),
    taskFolders: () => workspaces.taskFolders(),
    madeAgain: isMadeAgain,
    pullRequests: async (address, branch) => {
      const repository = repositoryOf(address)
      return repository ? github.pullRequestsFrom(repository, branch).catch(() => null) : null
    },
    pullRequestsInto: async (address, branch) => {
      const repository = repositoryOf(address)
      return repository ? github.pullRequestsInto(repository, branch).catch(() => null) : null
    },
    ...options.keeping,
  })
  decisions.useBackups(backups)
  decisions.useLocalSetup(localSetup)
  runner.useLocalSetup(localSetup)
  decisions.useHiding((turn, text, place) => runner.hidden(turn, text, place))
  options.keepGate?.((decisionId) => decisions.keepFor(decisionId))
  const automations = new Automations({
    ...{ store, workspaces, runner, gate: authority, github, githubCommand: options.githubCommand, servers: mcp },
    ...options.automations,
  })
  const browser = new Browser()
  const browserTools = new BrowserTools({ store, decisions, attachments, browser })
  hub.useBrowser(browserTools)
  browserTools.useGate(authority)
  // What a command of an agent would open in another app, like `open report.pdf`, is shown in Vecdo instead.
  const openHere = new OpenHere({ store, attachments, browser: browserTools })
  runner.useOpenHere(openHere)
  taskTools.useOpenHere(openHere)
  runner.useDecider(decider)
  // What the Decider decided to merge, as the user allowed: the engine verifies everything itself first.
  // What changes what agents may do is looked at once more, alone.
  const settings = Object.values(adapters).flatMap((adapter) => adapter.projectSettings?.() ?? [])
  const widens = new Widens({ store, workspaces, github, checker, settings })
  const green = widens.after((turn, how) => runner.greenForMerge(turn, how))
  const asleep: Asleep = (turn, wait) => runner.asleep(turn, wait)
  const merging = new Merging({
    ...{ store, workspaces, github, ownBranches, green, asleep, ...options.merging },
    localCi: (turn, how) => runner.localCiForMerge(turn, how),
  })
  decider.useMerging(merging)
  // And what a task asks to merge while the user handed over everything and is not asked.
  const ownMerges = new OwnMerges({
    ...{ store, github, merging, green, checker, order, asleep, ...options.merging },
    // A stop of theirs counts more than what lets it merge.
    whyNot: (turn) => {
      const stop = store.stopOf(turn.chatId)
      return stop && !stop.more ? notMerged(stop) : authority.whyNotIn(turn)
    },
    note: (text, chatId) => vecdoBot.noteAction('merged', text, chatId),
  })
  decisions.useMerges(ownMerges)
  decisions.useOrder(order)
  const theirMerges = new TheirMerges({ store, github, workspaces, merging })
  // With Full access agents merge by themselves, so what the engine leaves of that goes on as its line stands.
  const access = { store, github, branches: ownBranches, merges: ownMerges, theirs: theirMerges, widens, checker }
  decisions.useAccess(new AccessMerges({ ...access, now: options.vecdoBot?.now }))
  // And what they asked for in their own words is done there, without a press.
  decisions.useWords(new TheirWords({ store, checker, now: options.vecdoBot?.now }), theirMerges)
  decisions.useWidens(widens)
  // It goes on with the account, model and effort of the turn it answers.
  // Not while the task is held, like after "Pause all": then it goes on when the hold ends.
  decider.useGoOn((ended, text) => runner.goOnBy(ended, text, 'decider'))
  // What the user wanted instead of an answer of the Decider: a message of theirs, which a running turn takes in.
  decider.useTell((ended, text) => {
    const { chatId, accountId, model, effort } = store.goesOnAs(ended)
    try {
      runner.start({ id: randomUUID(), chatId, accountId, model, effort, text }, 'correction')
    } catch (error) {
      console.error(`What the user wanted could not reach ${chatId}`, error)
    }
  })
  const saveKey = async ({ id, family }: Pick<Account, 'id' | 'family'>, secret: string) => {
    const pattern = adapters[family].keyPattern
    if (!pattern) throw new RequestError('invalid', `${FAMILY_NAMES[family]} cannot use an API key here yet`)
    if (!pattern.test(secret)) throw new RequestError('invalid', `This is not an API key for ${FAMILY_NAMES[family]}`)
    await secrets.save(id, secret)
  }
  const changeAccount = async ({ id, budget, secret }: Params<'account.change'>): Promise<Account> => {
    const account = store.usableAccount(id)
    if (account.kind !== 'key')
      throw new RequestError('invalid', `"${account.label}" is no API key, so it has no budget`)
    if (secret) {
      await saveKey(account, secret)
      store.setKeyHint(id, hintOf(secret))
    }
    if (budget) store.setBudget(id, budget)
    return store.getAccount(id)
  }
  const addAccount = async ({ home, key, ...account }: Params<'account.add'>): Promise<Account> => {
    if (key) {
      await saveKey(account, key.secret)
      const folder = join(dataDir, 'accounts', account.id)
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      return store.addAccount({ ...account, home: folder, budget: key.budget, keyHint: hintOf(key.secret) })
    }
    if (adapters[account.family].hasOneLogin) {
      const other = store.listAccounts().find((a) => a.family === account.family && a.id !== account.id)
      if (!other) return store.addAccount({ ...account, home: ownFolderOf(account) })
      const name = FAMILY_NAMES[account.family]
      throw new RequestError(
        'invalid',
        `${name} has one account for this computer, and that is "${other.label}" already`,
      )
    }
    if (home && !existsSync(home)) throw new RequestError('not_found', `No folder ${home}`)
    const folder = home === undefined ? join(dataDir, 'accounts', account.id) : home
    if (home === undefined) mkdirSync(join(dataDir, 'accounts', account.id), { recursive: true, mode: 0o700 })
    return store.addAccount({ ...account, home: folder })
  }
  /** Keeps its folder: chats it had may go on with another account, which takes over the conversation from there. */
  const removeAccount = async ({ id }: Params<'account.remove'>): Promise<Result<'account.remove'>> => {
    const account = store.getAccount(id)
    if (account.removedAt) return {}
    const busy = store
      .listChats()
      .filter(({ status, lastTurn }) => (status === 'running' || status === 'waiting') && lastTurn?.accountId === id)
    if (busy.length > 0) {
      const tasks = busy.length === 1 ? 'a task' : `${busy.length} tasks`
      throw new RequestError(
        'busy',
        `${account.label} works on ${tasks} now. Stop ${busy.length === 1 ? 'it' : 'them'} first.`,
      )
    }
    // Before anything waits, so that no turn can start with it in between.
    store.removeAccount(id)
    runner.signIns.stop(id)
    automations.accountRemoved(id)
    const { reviewer, startsOn, vecdoBot: bot } = store.getSettings()
    if (reviewer?.accountId === id) store.changeSettings({ reviewer: null })
    if (startsOn === id) store.changeSettings({ startsOn: null })
    if (bot?.logins.includes(id))
      store.changeSettings({ vecdoBot: { logins: bot.logins.filter((login) => login !== id) } })
    if (bot?.keys?.includes(id)) store.changeSettings({ vecdoBot: { keys: bot.keys.filter((key) => key !== id) } })
    if (account.kind === 'key') await secrets.remove(id)
    return {}
  }
  /**
   * A first login of the computer shares the folder of the user's own CLI. With a sign-in of its own in a folder of its
   * own, its agents never reach the user's settings. Its conversations come along.
   */
  const separateAccount = async ({ id }: Params<'account.separate'>, by: Asker): Promise<Account> => {
    const account = store.usableAccount(id)
    if (account.home) return account // a repeated request
    const adapter = adapters[account.family]
    if (account.kind !== 'login' || adapter.hasOneLogin) {
      throw new RequestError('invalid', `${FAMILY_NAMES[account.family]} has one account for the whole computer`)
    }
    const working = store
      .listChats()
      .some(({ status, lastTurn }) => (status === 'running' || status === 'waiting') && lastTurn?.accountId === id)
    if (working) throw new RequestError('busy', `${account.label} works on a task now. Stop it first.`)
    ensureCliReady(dataDir, account.family)
    const folder = join(dataDir, 'accounts', id)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const moved = { ...account, home: folder }
    return runner.signIns.start(moved, by, {
      fresh: true,
      async finish(signal) {
        const info = await adapter.check(moved, null)
        signal.throwIfAborted() // cancelled meanwhile: it stays where it was
        if (!info.signedIn)
          throw new RequestError('unauthorized', `${account.label} is not signed in in its own folder`)
        // Whoever signs in is who it is from now on: the email Vecdo had for a login of the terminal may be the
        // terminal's other login, and the user sees in the list who it is now.
        adapter.moveSessions?.(account, moved, store.sessionsOf(id, account.family))
        store.moveAccount(id, folder)
        // Signed in on purpose in its own folder: that login is who the account is now.
        return store.saveAccountInfo(id, info, true)
      },
    })
  }
  const token = randomBytes(32).toString('base64url')
  const importer = new Importer({ store, workspaces, adapters, dataDir, defaultLogins })
  /**
   * What runs the CLI of a kind of agent now. An update of it waits only for that, as the owner chose on 2026-12-19 (E1),
   * and no longer for an engine that does nothing at all, which one with agents nearly all the time never is, nor for
   * what runs another CLI. `turns`: how many of its agents work on a turn that the update waits for (`counted`).
   * `other`: something short runs it: a sign-in, a check, a review, a title or the Decider with an agent of it, or Vecdo
   * asking this CLI for its version and MCP servers.
   */
  type Counted = ReadonlySet<string> | null
  const cliWork = (family: CliFamily, counted: Counted): { turns: number; other: boolean } => {
    const { turns, other } = runner.cliWork(family)
    return {
      turns: counted ? turns.filter((id) => counted.has(id)).length : turns.length,
      other: other || checker.runs(family) || mcp.busyWith(family) || importer.busyWith(family),
    }
  }
  const cliBusy = (family: CliFamily, counted: Counted) => {
    const { turns, other } = cliWork(family, counted)
    return turns > 0 || other
  }
  /**
   * The turns that an update of this CLI waits for when it is asked for now. Where the update leaves a program that
   * runs as it is (`updatesBesideRunning` of the adapter, looked at for each installer), only those that work now:
   * with agents that take turns all day, one always begins before the last has ended, and an update that waited for
   * all of them at once would never get its turn. `null`, where that is not known: every turn of the CLI, also later.
   */
  const countedNow = (family: CliFamily): Counted =>
    adapters[family].updatesBesideRunning?.() ? new Set(runner.cliWork(family).turns) : null
  const stopInstalls = new AbortController()
  /** What is installed or updated. One that the user cancelled only ends still: who asks after that gets a new one. */
  const installing = new Map<
    Params<'agent.install'>['what'],
    { work: Promise<Result<'agent.install'>>; cancelled: boolean }
  >()
  /**
   * The updates that wait until the turns that they count have ended (`counted`, see `countedNow`), and since when.
   * While an update runs, new turns of that CLI wait for it and start on the new version (`#cliReady` of the runner),
   * and so do its reviews and the Decider. `automatic`: Vecdo asked for it itself, which it does only while automatic
   * updates are on.
   *
   * The files of the three CLIs are safe to replace while a program of them still runs, like one in the user's own
   * terminal, as looked at on 2026-12-19 on macOS: Claude Code and Codex keep each version in a file or folder of its
   * own and only change a link (`~/.local/share/claude/versions`, `~/.codex/packages/standalone/releases`), and remove
   * an old one only when nothing uses it; `agy update` puts a new file in the place of the old one, which a running
   * program keeps until it ends. Each adapter says so where it was looked at (`updatesBesideRunning`), and only there
   * an update leaves the turns out that began after it was asked for. Not known for Linux, and on Windows a running
   * program cannot be replaced: there an update never begins while Vecdo itself runs a turn of that CLI.
   */
  const waitingUpdates = new Map<CliFamily, { automatic: boolean; since: number; counted: Counted }>()
  /** How the last update of each CLI ended, for its row, until the next one waits or begins. */
  const endedUpdates = new Map<CliFamily, { ok: boolean; said: string | null; at: number }>()
  /** Automatic updates were turned off while one of Vecdo's own waited or began: it is not done, and nothing failed. */
  const turnedOff = new RequestError('busy', 'Automatic updates of the CLIs are off.')
  let waitingTimer: NodeJS.Timeout | null = null
  const wait = (family: CliFamily, automatic: boolean, counted: Counted): Result<'agent.install'> => {
    const already = waitingUpdates.get(family)
    // One that the user asked for stays theirs, also when Vecdo asks for the same, and it waits for what it waited for.
    waitingUpdates.set(family, {
      automatic: automatic && (already?.automatic ?? true),
      since: already?.since ?? Date.now(),
      counted: already ? already.counted : counted,
    })
    endedUpdates.delete(family)
    waitingTimer ??= setInterval(beginWaiting, options.cliWaitMs ?? CLI_WAIT_MS)
    waitingTimer.unref()
    return { ok: true, output: '', waiting: true }
  }
  /** Begins each update whose turns have ended. Asked at once when a turn ends, and now and then for the rest. */
  const beginWaiting = () => {
    for (const [family, { automatic, counted }] of waitingUpdates) {
      if (stopInstalls.signal.aborted) break
      if (automatic && store.getSettings().cliAutoUpdate === false) waitingUpdates.delete(family)
      else if (!cliBusy(family, counted))
        void manageCli({ what: family, update: true }, automatic, counted).catch(() => {})
    }
    if (waitingUpdates.size > 0 || !waitingTimer) return
    clearInterval(waitingTimer)
    waitingTimer = null
  }
  // The moment its last turn ends is the one an update waits for: it begins then, before the next turn does.
  runner.whenTurnEnds(beginWaiting)
  const cancelUpdate = async ({ what }: Params<'agent.cancelUpdate'>): Promise<Result<'agent.cancelUpdate'>> => {
    waitingUpdates.delete(what)
    const one = installing.get(what)
    if (one) one.cancelled = true
    await cancelInstall(dataDir, what)
    await one?.work.catch(() => {}) // all of it, with what looks at the CLI after its installer
    return {}
  }
  /** `waited`: the turns that an update that waited counted, which it goes on with; without it, those of now. */
  const manageCli = (
    params: Params<'agent.install'>,
    automatic = false,
    waited?: Counted,
  ): Promise<Result<'agent.install'>> => {
    const { what, update } = params
    const existing = installing.get(what)
    if (existing && !existing.cancelled) return existing.work
    const counted = !update || what === 'git' ? null : waited !== undefined ? waited : countedNow(what)
    const beforeChange = () => {
      stopInstalls.signal.throwIfAborted()
      const settings = store.getSettings()
      if (what !== 'git' && settings.cliPaths[what]) {
        throw new RequestError('invalid', 'This CLI uses a custom path. Use automatic detection to manage it here.')
      }
      if (!update || what === 'git') return
      if (automatic && settings.cliAutoUpdate === false) throw turnedOff
      if (cliBusy(what, counted))
        throw new RequestError('busy', `${FAMILY_NAMES[what]} works now. Its update waits for it.`)
    }
    // An update whose CLI works now waits for it, instead of failing: the answer says so, and `agent.list` what for.
    if (
      update &&
      what !== 'git' &&
      !stopInstalls.signal.aborted &&
      !store.getSettings().cliPaths[what] &&
      cliBusy(what, counted)
    ) {
      return Promise.resolve(wait(what, automatic, counted))
    }
    if (what !== 'git') {
      waitingUpdates.delete(what)
      endedUpdates.delete(what)
    }
    const ended = (result: Result<'agent.install'>) => {
      if (update && what !== 'git' && !stopInstalls.signal.aborted && !result.cancelled) {
        const said = result.ok ? null : (result.output.split('\n').filter(Boolean).at(-1) ?? null)
        endedUpdates.set(what, { ok: result.ok, said, at: Date.now() })
      }
      return result
    }
    // After the one that ends still.
    const work: Promise<Result<'agent.install'>> = Promise.resolve(existing?.work.catch(() => {}))
      .then(() => {
        if (one.cancelled && what !== 'git') return wasCancelled(what, update === true)
        beforeChange()
        return install(params, {
          ...options.ownGit,
          adapters,
          dataDir,
          signal: stopInstalls.signal,
          beforeChange,
          async afterChange(family) {
            const adapter = adapters[family]
            const found = await adapter.detect?.().catch((error: Error) => error)
            if (found === null) {
              return { ok: false, output: `${FAMILY_NAMES[family]} could not be found after the installer finished.` }
            }
            if (found instanceof Error) {
              const output = `${FAMILY_NAMES[family]} is installed, but this computer does not start it (${found.message}). A virus scanner or a rule of the computer may block it, or its file is damaged.`
              return { ok: false, output }
            }
            await Promise.allSettled(
              store
                .listAccounts()
                .filter((a) => a.family === family && a.kind === 'login')
                .map(({ id }) => runner.check(id, { duringMaintenance: true })),
            )
            return undefined
          },
        })
      })
      .then(ended, (error: unknown) => {
        if (error === turnedOff) return { ok: true, output: '' }
        // Its CLI began to work just before the installer would have started: it waits again.
        const busy = error instanceof RequestError && error.code === 'busy'
        if (busy && update && what !== 'git' && !stopInstalls.signal.aborted) return wait(what, automatic, counted)
        if (update && what !== 'git' && !stopInstalls.signal.aborted) {
          endedUpdates.set(what, {
            ok: false,
            said: error instanceof Error ? error.message : String(error),
            at: Date.now(),
          })
        }
        throw error
      })
      .finally(() => installing.get(what) === one && installing.delete(what))
    const one = { work, cancelled: false }
    installing.set(what, one)
    return work
  }
  /**
   * Waits until this computer has a git, which every task needs, as the owner decided on 2026-12-26: on a Windows
   * without one Vecdo gets it by itself, once for all who wait. On a Mac only the user begins that, and what needs git
   * waits for one that comes. Fails with why it could not, and what the user can do.
   */
  const haveGit = async () => {
    const { path, getting } = findGit(dataDir)
    if (options.ownGit?.git && !path && (!options.ownGit.git.from || getting !== null)) {
      const { ok, output, help } = await manageCli({ what: 'git' })
      if (!ok) throw new RequestError('not_found', ['Every task needs Git.', output, help].filter(Boolean).join(' '))
    }
    needGit(dataDir)
  }
  workspaces.useGit(haveGit)
  // One that Vecdo got before comes anew with a Vecdo that has a newer one, for the next start of the engine.
  if (options.ownGit?.git && isOldGit(dataDir, options.ownGit.git)) {
    void manageCli({ what: 'git', update: true }).catch((error) => console.warn('Git could not be updated', error))
  }
  if (ghRelease && isOldGh(dataDir, ghRelease)) {
    const { signal } = stopInstalls
    void getGh(ghRelease, dataDir, unpacks(signal), { get: fetch, ...gettingGh, signal }).then(
      ({ ok, output }) => ok || console.warn('The GitHub CLI could not be updated', output),
      (error) => console.warn('The GitHub CLI could not be updated', error),
    )
  }
  /** The CLIs with what an update of each waits for, or how its last one ended. */
  const agents = async (params: Params<'agent.list'>): Promise<Result<'agent.list'>> => {
    const found = await importer.agents(params)
    return found.map((agent) => {
      if (agent.family === 'echo') return agent
      const waiting = waitingUpdates.get(agent.family)
      const ended = endedUpdates.get(agent.family)
      if (waiting)
        return {
          ...agent,
          update: { state: 'waiting', ...cliWork(agent.family, waiting.counted), said: null, at: waiting.since },
        }
      if (!ended || agent.maintenance) return agent
      const state = ended.ok ? ('done' as const) : ('failed' as const)
      return { ...agent, update: { state, turns: 0, other: false, said: ended.said, at: ended.at } }
    })
  }
  const terminals = new Terminals(store, options.terminals)
  const voiceTools = new VoiceTools({
    ...{ store, workspaces, runner, decisions, gate: authority },
    stateOf: (chat) => states.of(chat),
  })
  const voice = new Voice({
    store,
    // The voice answers how the user wants every agent to, like in Burmese.
    talk: (parts) => new Talk({ ...parts, tools: voiceTools, style: context.style() }),
    ...options.voice,
  })
  // What the work of tasks left running, like a server that an agent started with `nohup`, which ends with nothing else.
  const { leftBehind: looks, computer: eyes, services: docked } = options
  const leftContainers =
    looks?.eyes && eyes && docked && docker
      ? new LeftContainers({
          ...{ docker, folder: join(dataDir, 'docker', 'started'), computer: eyes },
          used: (ports) => docked.hands.used(ports),
          // The one that worked last, also of a task that is deleted: one without a turn could not say what became of them.
          chatOf: (task) => store.endsOfTurns(task)?.[1].chatId ?? null,
        })
      : null
  const leftBehind = new LeftBehind({
    ...{ eyes: null, ...looks, computer: eyes ?? null, more: leftContainers ? [leftContainers] : [], store, dataDir },
    stateOf: (chat) => states.of(chat),
    shows: (chatId) => server.shows(chatId),
  })
  // The shells of a task end before its folders go, and so do its containers that see them and what else works in them. A
  // deleted task takes its notes and the files of its chats along, once its folders have gone.
  workspaces.useLeaving(
    async (workspace) => {
      await Promise.all([terminals.closeTask(workspace.id), docker?.leave(workspace.id), leftBehind.leaves(workspace)])
    },
    (workspace) => {
      attachments.forget(store.attachmentsOf(workspace.id))
      context.forgetTask(workspace.id)
      for (const chat of store.listChats(workspace.id)) taskSecrets.forget(chat.id)
      for (const turn of store.listTurns(workspace.id)) rmSync(join(logDir, `${turn.id}.jsonl`), { force: true })
    },
    (going) => goingOn.leaving(going.flatMap(({ id }) => store.listChats(id).map((chat) => chat.id))),
  )
  const moves = new Moves({
    ...{ store, workspaces, context, adapters, afterMs: options.moveAfterMs },
    terminalRuns: (workspaceId) => terminals.busyTask(workspaceId),
  })
  // What a remove left when the engine stopped meanwhile, or a folder that could not go at once.
  void workspaces.removeLeftovers()
  // And what freeing the backups had set aside when the engine stopped, before anything looks for it.
  putAllBack(join(dataDir, 'folders'), join(dataDir, 'backups'))
  // The copies of a task that the user deletes go from the disk too, in the background.
  const eraser = new Eraser({
    ...{ backups, wasDeleted: (id) => store.wasDeleted(id), times: options.erasing },
    ...{ free: options.keeping?.free && (() => options.keeping?.free?.(backups.folder) ?? Promise.resolve(null)) },
    spare: options.keeping?.limits?.spare,
  })
  const storage = new StorageOfData(dataDir, store, workspaces, {
    ...(options.unusedMs === undefined ? {} : { unusedMs: options.unusedMs }),
    ...(options.finished?.afterMs === undefined ? {} : { finishedMs: options.finished.afterMs }),
    ...(options.finished?.fetchMs === undefined ? {} : { fetchMs: options.finished.fetchMs }),
    terminalRuns: (workspaceId) => terminals.busyTask(workspaceId),
    open: (workspaceId) => states.openIn(workspaceId),
    removed: (workspaceId) => cleaner.goes(workspaceId),
  })
  const cleaner: CleanUp = new CleanUp({
    ...{ store, workspaces, storage, folder: join(dataDir, 'workspaces') },
    ...{ eyes: options.computer ?? null, docker: options.local?.containers ?? null },
    shells: (workspaceId) => terminals.shellsOf(workspaceId),
    open: (workspaceId) => states.openIn(workspaceId),
  })
  cards.use({ store, workspaces, runner, automations, storage, github, dataDir, cleanUp: cleaner })
  let engine: Engine | null = null
  const parts = {
    adapters,
    ...{
      store,
      context,
      decisions,
      decider,
      runner,
      workspaces,
      moves,
      skills,
      installer,
      mcp,
      importer,
      terminals,
      attachments,
      storage,
      automations,
      followUps,
      lateAsks,
      vecdoBot,
      cards,
      letDo,
      switches,
      switching,
      many,
      inTheirPlace,
      enough,
      marked,
      docs,
      computer,
      leftBehind,
      pauses,
      ideas,
      preferences,
      backups,
      localSetup,
      browser,
      devices,
      confirmations,
      taskSecrets,
      states,
    },
    ...{ addAccount, changeAccount, removeAccount, separateAccount },
    ...{ install: manageCli, cancelUpdate, agents, findGit: () => findGit(dataDir, options.ownGit?.git) },
    installsNow: () => installsNow(dataDir),
    service: options.service ?? noService,
    voice,
    github,
    githubSignIn,
    look: (path: string) => lookAt(path, { store, dataDir }),
    finder: new FileFinder(store, workspaces),
    // Not before the engine is there, which a client cannot ask before it has started anyway.
    quit: (forGood: boolean) => (options.quit ? options.quit(forGood) : void engine?.close({ forGood })),
    diagnostics: (ask: DiagnosticsAsk) =>
      collectDiagnostics(
        {
          store,
          adapters,
          dataDir,
          secrets: [token],
          kept: (chatId) => keptValues(chatId),
          logWritten: (turnId) => runner.logWritten(turnId),
        },
        ask,
      ),
    diagnosticsTask: () => lastTaskOf(store),
  }
  const server = await startServer(parts, token)
  const info: EngineInfo = { url: server.url, token, pid: process.pid, code: codeOf() }

  // Before all who would go on with a task: whether the user has ended the work in it.
  store.onEvent((event) => enough.heard(event))
  // Then going on, so that the wake queue knows whether Vecdo goes on with a task by itself.
  store.onEvent((event) => goingOn.heard(event))
  // The bot before the queue, which may wake it again at once when its turn ends.
  store.onEvent((event) => vecdoBot.heard(event))
  store.onEvent((event) => authority.heard(event))
  store.onEvent((event) => letDo.heard(event))
  store.onEvent((event) => wakes.heard(event))
  store.onEvent((event) => moves.heard(event))
  store.onEvent((event) => lateAsks.heard(event))
  store.onEvent((event) => states.heard(event))
  // The last, because it writes into the chat of the turn that ended.
  store.onEvent((event) => leftSteps.heard(event))
  store.onEvent((event) => leftBehind.heard(event))
  store.onChange((change) => {
    if (change.kind !== 'settings') return
    goingOn.refresh()
    // It may have been turned on just now.
    leftBehind.begin()
  })
  pauses.onPaused((chatIds) => goingOn.paused(chatIds))
  enough.begin()
  goingOn.begin()
  accountPauses.begin()
  // After "Resume all".
  pauses.onReleased(released)
  vecdoBot.begin()
  cards.begin()
  wakes.begin()
  // Tasks that start by themselves at the times the user set. After going on, which may need the same folders.
  automations.begin()
  followUps.begin()
  // After all that says which task goes on by itself.
  states.onChange(() => vecdoBot.changed())
  states.begin()
  leftBehind.begin()
  lateAsks.begin()
  const isAway = (chatId: string): boolean => {
    const chat = store.findChat(chatId)
    const task = chat && store.findWorkspace(chat.workspaceId)
    return chat && task?.hiddenAt ? isOutOfSight(task, { ...chat, state: states.of(chat) }) : false
  }
  // Last, so that a phone is told what everything else has heard already.
  const phones = options.phones ? new Phones({ store, devices, bot: vecdoBot, isAway }, options.phones) : null
  const phoneDoor = phones && (await openPhoneDoor(phones, options.phones))

  // Once a day, each CLI by itself: one that works now waits until it rests, like an update that the user asked for. A
  // failed download can be retried immediately from Accounts.
  let nextCliUpdate = 0
  const updateClis = async () => {
    if (Date.now() < nextCliUpdate || stopInstalls.signal.aborted) return
    const settings = store.getSettings()
    const hasAccount = store.listAccounts().some(({ family }) => family !== 'echo')
    if (settings.cliAutoUpdate === false || (!settings.cliSetupDone && !hasAccount)) return
    nextCliUpdate = Date.now() + CLI_UPDATE_EVERY_MS
    const found = await importer.agents({ programsOnly: true })
    for (const { family } of found.filter((agent) => agent.updateable && !agent.maintenance)) {
      if (stopInstalls.signal.aborted) break
      // One that waits already is the user's, or of the day before.
      if (waitingUpdates.has(family as CliFamily)) continue
      try {
        const { ok, cancelled } = await manageCli({ what: family as CliFamily, update: true }, true)
        if (!ok && !cancelled && !stopInstalls.signal.aborted)
          console.warn(`${FAMILY_NAMES[family]} could not be updated.`)
      } catch {
        if (!stopInstalls.signal.aborted) console.warn(`${FAMILY_NAMES[family]} could not be updated.`)
      }
    }
  }
  const cliUpdates = options.maintainClis
    ? setInterval(
        () => void updateClis().catch(() => console.warn('CLI updates could not be checked.')),
        options.maintainClis === true ? CLI_IDLE_CHECK_MS : options.maintainClis.idleCheckMs,
      )
    : null
  cliUpdates?.unref()

  // What was kept for Undo goes after its days, and what an engine that stopped in the middle left half made at once.
  // The local setup after it, of which some goes by itself once it is kept.
  const sweep = () =>
    void backups
      .sweep()
      .catch((error) => console.error('Old backups could not be removed', error))
      .then(() => localSetup.sweep())
  sweep()
  const sweeping = setInterval(sweep, SWEEP_EVERY_MS)
  sweeping.unref()

  // Finished tasks go by themselves when the user turned that on: now and then, and as soon as it is turned on.
  const cleanUp = () =>
    void storage.cleanFinished().catch((error) => console.error('Finished tasks could not be cleaned up', error))
  const cleaningUp = setInterval(cleanUp, options.finished?.everyMs ?? CLEAN_UP_EVERY_MS)
  cleaningUp.unref()
  let cleansUp = store.getSettings().cleanUpFinished === true
  store.onChange((change) => {
    if (change.kind !== 'settings') return
    const on = store.getSettings().cleanUpFinished === true
    if (on && !cleansUp) cleanUp()
    cleansUp = on
  })

  // With its telemetry off, Claude Code has fewer models, so its accounts say anew which ones, as after an update of it:
  // else the user would choose one that is not there any more.
  let telemetry = store.getSettings().claudeTelemetry !== false
  store.onChange((change) => {
    if (change.kind !== 'settings') return
    const on = store.getSettings().claudeTelemetry !== false
    if (on === telemetry) return
    telemetry = on
    // One that cannot be asked now keeps what it said last, and is asked again with its limits.
    for (const { id, family } of store.listAccounts()) if (family === 'claude') void runner.check(id).catch(() => {})
  })

  // Every agent gets the MCP servers that the user has set up in their CLIs, without a step of the user.
  const importTools = () =>
    void mcp.importFound().catch((error) => console.error('The MCP servers of the CLIs could not be brought in', error))
  const limitWatch = options.watchLimits
    ? new LimitWatch(
        () => store.listAccounts(),
        (id) => runner.check(id),
      )
    : null
  const importing = options.importTools ? setInterval(importTools, IMPORT_EVERY_MS) : null
  if (options.importTools) {
    importing?.unref()
    importTools()
    const logins = new Set(store.listAccounts().map(({ id }) => id))
    store.onChange((change) => {
      if (change.kind !== 'account' || logins.has(change.account.id)) return
      logins.add(change.account.id)
      importTools()
    })
  }

  // Apps on this computer read this file to find the engine. Replaced in one step, so nobody reads half of it: first as
  // engine.json.new, which no guard lets read, also not the guard of an older Vecdo, then moved into place. Never through
  // a link that something put there, which would write the key of the engine into a file of its choice. Only the engine
  // that holds the database gets here, so no other engine writes it at the same moment.
  const part = `${file}.new`
  rmSync(part, { force: true }) // a link itself, never what it leads to
  createOwn(part, JSON.stringify(info), 0o600, 0, () => sealClosed([part]))
  renameOver(part, file) // tried again on Windows while something has it open for a moment

  let closingAt: string | null = null
  engine = {
    ...info,
    dataDir,
    phoneUrl: phoneDoor?.url ?? null,
    pauseAccount: (accountId) => pauses.pauseAccount(accountId),
    closingAt: () => closingAt,
    async close({ forGood = false } = {}) {
      const end = (what: string, ended: unknown) => {
        closingAt = what
        return ended
      }
      await end('the proxies of the tasks', options.network?.closeAll())
      if (importing) clearInterval(importing)
      limitWatch?.close()
      if (cliUpdates) clearInterval(cliUpdates)
      if (waitingTimer) clearInterval(waitingTimer)
      clearInterval(cleaningUp)
      clearInterval(sweeping)
      stopInstalls.abort()
      await end('the sign-in to GitHub', githubSignIn.close())
      rmSync(file, { force: true })
      phones?.close()
      await phoneDoor?.close()
      const shells = terminals.closeAll()
      voice.close()
      goingOn.rest()
      accountPauses.close()
      automations.close()
      followUps.close()
      lateAsks.close()
      enough.close()
      vecdoBot.close()
      states.close()
      settledAsks.close()
      endedPulls.close()
      const reading = pulls.close()
      wakes.close()
      moves.close()
      authority.close()
      await end('a card', cards.close())
      // Before the independent check, which it may wait for, and long before the database.
      await end('a merge', ownMerges.close())
      await end('the independent check', checker.close())
      await end('the Decider', decider.close())
      services?.end()
      await end('the agents', runner.close())
      await end('what tasks left running', leftBehind.close(forGood))
      await end('an installer', Promise.allSettled([...installing.values()].map(({ work }) => work)))
      docker?.closeAll()
      goingOn.close()
      await end('the clients', server.close())
      await end('the MCP servers', mcp.close())
      await end('the hub', hub.stop())
      await end('the terminals', shells)
      await end('git in the folders of tasks', closesInTime(reading, GIT_ENDS_WITHIN_MS))
      await end('git in the backups', eraser.close())
      store.close()
    },
  }
  return engine
}

/** Without a program to start, like in tests, the engine does not start with the session. */
const noService: Service = {
  get: () => ({ supported: false, on: false }),
  set: async () => {
    throw new RequestError('invalid', 'This engine cannot start by itself')
  },
}

/** The names of this computer, whose pages may come without https, like the sign-in of a server that runs here. */
const THIS_COMPUTER = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * The browser of the user, with a sign-in page. On Windows through the shell of Windows, without cmd.exe, which would read
 * `&` in the address. Only a page on the web, by https, or one of this computer, by http too: the address comes from
 * outside, like from a server or from the CLI that signs in to it, and `open`, `rundll32` and `xdg-open` run outside the
 * data guard, where a file, another scheme or `-a Terminal` would start a program. Anything else is not opened, and
 * nothing is started for it.
 */
export async function openInBrowser(url: string): Promise<void> {
  let page: URL | null = null
  try {
    page = new URL(url)
  } catch {}
  const here = page?.protocol === 'http:' && THIS_COMPUTER.has(page.hostname)
  if (!page || (page.protocol !== 'https:' && !here)) {
    throw new Error(`Vecdo opens only https pages and pages of this computer, so it did not open this one: ${url}`)
  }
  const { href } = page
  await new Promise<void>((resolve, reject) => {
    // The sign-in that gave the page stops with this, so the page is of no use any more.
    const done = (error: Error | null) =>
      error ? reject(new Error('Vecdo could not open your browser for the sign-in. Try again.')) : resolve()
    const options = { windowsHide: true }
    if (process.platform === 'darwin') execFile(systemProgram('open'), [href], options, done)
    else if (process.platform === 'win32') {
      execFile(systemProgram('rundll32.exe'), ['url.dll,FileProtocolHandler', href], options, done)
    } else execFile(systemProgram('xdg-open'), [href], options, done)
  })
}
