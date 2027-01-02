import type {
  Account,
  AccountInfo,
  Agent,
  AgentEvent,
  Decision,
  DeviceCode,
  Effort,
  LimitWindow,
  SignInState,
} from '@vecdo/protocol'
import { fullAccessGuard, type Guard, throughProxy, withDocker, withReadable } from './guard.ts'
import type { Dialect } from './shell.ts'
import type { SkillFolders } from './skills.ts'
import { givesTemporary } from './temporaries.ts'

export type Question = Pick<Decision, 'title' | 'detail' | 'options' | 'multiple'>
/**
 * Whether a command may run. `told`: what the chat says once it has run well, like data of a database on this computer
 * that it deletes without a question, as the review of #167 asked: never before, so that a command that fails, or that
 * the data guard blocks, claims nothing. `instead`: nobody was asked, so what does not run did not fail either.
 */
export type Permission =
  /** `used`: what stood on the list of the user and is done with this now, whose end is written there (`Aside.ended`). */
  | { allowed: true; told?: string[]; used?: string[] }
  | { allowed: false; message: string; instead?: 'aside' | 'left' | 'way' }

/** The notice for a conversation that the CLI no longer has. */
export const CONVERSATION_LOST =
  'The earlier conversation was not found. The agent goes on from the notes of this task.'

/**
 * How full the context window is, from the numbers of a CLI. Nothing when they are no numbers of tokens, like after a
 * change of its format, because clients check every event and every chat.
 */
export function contextUpdated(used: unknown, size: unknown): AgentEvent[] {
  if (!Number.isSafeInteger(used) || (used as number) < 0) return []
  const windowTokens = Number.isSafeInteger(size) && (size as number) > 0 ? (size as number) : null
  return [{ type: 'context.updated', usedTokens: used as number, windowTokens }]
}

/** A folder with skills of another agent, a skill in each folder below it. */
export interface SkillSource {
  folder: string
  /** Like "Claude Code" or "the vercel plugin of Claude Code". */
  from: string
}

export interface TurnInput {
  account: Account
  model: string
  /** `null` when the CLI decides. */
  effort: Effort | null
  /** For an account with an API key: the shell command that prints it, and what may still be spent in US dollars. */
  key: { command: string; left: number } | null
  /** What the agent is told before the conversation. Not every CLI notices when it changes later. */
  instructions: string
  text: string
  /** The files of the message, which the text names already. A CLI that shows pictures to the model adds those. */
  attachments: { name: string; mediaType: string; path: string; size: number }[]
  /** Has to stand in front of the text when the CLI starts a new conversation. Empty for the first message. */
  withoutConversation: string
  /** The folder the agent works in. */
  cwd: string
  /** Other folders it has to write to, like the one with the commits. */
  writable: string[]
  /** It may only look, like a reviewer: the guard keeps `cwd` closed. Its CLI's own folders stay open. */
  readOnly: boolean
  /**
   * Folders that the guard keeps from everything else, which it may read but not change: the secrets of its own task.
   * Never for one that may only look, like a reviewer or the Decider, nor for Vecdo Bot.
   */
  readable?: string[]
  /**
   * It has the tools of the hub and no other, like Vecdo Bot: the CLI leaves out its own, so there is no shell, no
   * file and no web that it could reach, whatever a text asks it to do.
   */
  onlyHub?: boolean
  /**
   * It answers this once and nobody goes on with it, like who reads a command line: its CLI keeps nothing of it, where it
   * can do so, because there would be a file for each.
   */
  once?: boolean
  /**
   * The project has Full access, as the user chose: the agent runs without the data guard. Never for one that may only
   * look, like a reviewer or the Decider.
   */
  unguarded?: boolean
  /**
   * Vecdo Bot leads the task (`Store.ledByBot`): with Full access its agent runs in the minimum guard, never without
   * one, so that what the bot starts cannot reach what Vecdo keeps to itself.
   */
  led?: boolean
  /** What it has in its environment so that Vecdo knows what its task started, also once it has ended (program-marks.ts). */
  marks?: Record<string, string>
  /** The folders with skills. Each adapter shows them to its CLI in its own way. */
  skills: SkillFolders
  /**
   * The proxy of the engine for this task, like `127.0.0.1:52011`, through which its programs in the guard of Windows
   * reach the network, which they have none of their own (network.ts). Not on other systems.
   */
  network?: string | null
  /** The MCP server of the engine, with the key for this turn. The key has to stay out of the arguments of a command. */
  hub: { url: string; token: string } | null
  /**
   * The socket of Vecdo's filter of Docker for the task, when its agent works in the data guard: docker and docker
   * compose go through it without a question (`docker-filter.ts`). `null` without the guard or the filter.
   */
  docker?: string | null
  /**
   * Servers that let only certain apps sign in, like Figma. A CLI on their list connects to them itself, with its own
   * sign-in, as the owner decided; the others leave them out.
   */
  direct: DirectServer[]
  /** Asks the user before a tool of a server in `direct` that may change something. */
  useTool(server: string, tool: string, input: Record<string, unknown>): Promise<Permission>
  /**
   * What the CLI says about its sign-in to a server in `direct` when it connects, like at the start of a turn: whether
   * the login is signed in to it.
   */
  signedIn?(server: string, signedIn: boolean): void
  /** The conversation to continue, and the account that used it last. */
  session: { id: string; account: Account } | null
  /**
   * Asks the user and waits for the answer. Fails when the turn is stopped, like `permit`. `inWords`: the CLI takes any
   * words as an answer, so that it says who gave it when that was not the user. Else it is only the answer.
   */
  ask(question: Question, inWords?: boolean): Promise<string>
  /**
   * To be called before every command the agent runs. Asks the user only when it matters. It may take long until it
   * answers, also where nobody is asked: a command that uses much of this computer waits here for its turn
   * (command-places.ts), so no time limit of the CLI may have begun by then. `folder`: where it runs,
   * `undefined` for the folder of the task, and `null` when the CLI does not say where, like after a `cd` that its shell
   * keeps: never the folder of the task then, because what ran there counts (tried.ts). `about`: what the agent says
   * the command does, in its own words, which the user reads first. `shell`: the language of the command, sh unless the
   * agent wrote PowerShell or cmd, as on Windows. `tool`: the id of the tool that will run it, when the CLI gives one
   * with its request, so that what is told goes with exactly that tool. Without it nothing says when the command ends, so
   * that it waits for no turn.
   */
  permit(
    command: string,
    folder?: string | null,
    about?: string | null,
    shell?: Dialect,
    tool?: string,
  ): Promise<Permission>
  /**
   * A command of the agent goes on in the background, by the id that `permit` had, as the job with this id in the list of
   * `jobs`: the agent left it there, or its CLI moved it there because it took long. Its end is that this list has it no
   * more, and not that its tool has ended.
   */
  goesOn?(tool: string, job: string): void
  /**
   * How a command of the agent ended, with what it printed, as the CLI gave it to the agent, by the id that `permit` had:
   * before the event that says so. Also one of an agent that the CLI started itself, which shows nowhere else.
   */
  ended?(tool: string, ok: boolean, printed: string): void
  /**
   * How full the limits of every model are now, as the provider said with an answer to this agent: it costs no question
   * of its own. Only limits that count everything, never one of a model alone.
   */
  limitsSaid?(limits: SaidLimit[]): void
  /** Keeps what the CLI said, word for word, for finding mistakes in an adapter. */
  log(line: string): void
}

/** One limit of a login as the provider says it beside an answer. */
export type SaidLimit = Pick<LimitWindow, 'period' | 'usedPercent' | 'resetsAt'>

export interface AgentRun {
  /** Ends after `turn.finished` or `turn.failed`. */
  events: AsyncIterable<AgentEvent>
  /** Asks the agent to stop. `events` must end soon after. */
  stop(): void
  /**
   * Whether its program has ended or never began, so that nothing of it changes a file any more, also when `events` has
   * not ended (`Runner.stop`). A run that does not say it may still work.
   */
  gone?(): boolean
  /**
   * Gives the agent a message of the user while it works, which it takes in at its next step. `events` reports
   * `message.read` then, and does not end before. `false` when it cannot take one now: the engine gives it after the run.
   * `attachments`: its files, for an agent that can open none itself and sees only the pictures among them.
   */
  say?(message: { id: string; text: string; attachments?: TurnInput['attachments'] }): boolean
  /**
   * The CLI connects again to a server in `direct`, like after the login has signed in to it while the agent works, so
   * that its tools are there in this same run. Whether they are now.
   */
  reconnect?(server: string): Promise<boolean>
}

/** A chat that a CLI keeps itself, in the folder of a login. */
export interface CliChat {
  sessionId: string
  title: string
  /** The folder it was started in. */
  cwd: string
  updatedAt: number
  /** Where the CLI keeps it, when it is a file. */
  file: string | null
}

/** A server that the CLIs connect to themselves, by its name and address. */
export interface DirectServer {
  name: string
  url: string
}

/** An MCP server that the user has set up in a CLI, as far as the hub needs it to take it over. */
export interface CliServer {
  name: string
  /** A program and its arguments. Else `url`. */
  command: string[] | null
  url: string | null
  headers: Record<string, string>
  env: Record<string, string>
  /** The folder of the project it was set up for, `null` for all. */
  project: string | null
  /** It is a part of the app of the CLI and works only with it. */
  ownApp?: boolean
}

/** Everything specific to one CLI stays behind this interface. */
export interface AgentAdapter {
  /**
   * The files of the CLI's default login outside the data of Vecdo, like ~/.codex/auth.json of the first login of Codex:
   * nothing in the data guard reads them but the agents of that login, so that agents of other accounts and families
   * cannot. A path may have `*` as in `Guard`.
   */
  loginFiles?(): string[]
  /** Where the CLI is installed, and its version. `null` when it is not installed. */
  detect?(): Promise<{ path: string; version: string | null } | null>
  /**
   * The address of its maker's script that installs the CLI on this computer, the one of `irm <address> | iex` on its
   * page, which the engine gets itself and runs as a file (install.ts), and the maker's own servers, the only ones that
   * the address may lead to. `null` where there is none that runs without the user, like on Linux, where each system
   * installs in its own way.
   */
  installScript?(): { address: string; hosts: string[]; interpreter?: 'sh' | 'bash' } | null
  /**
   * Takes away the half of a program that this installer left when it was cut off, where the installer itself would take
   * it for an installed one and do nothing. Only what does not start, and nothing else there. Without it, the installer
   * puts a whole one in the place of a half one by itself.
   */
  removeHalf?(): Promise<void>
  /** Whether the native installer owns this particular binary. Custom and package-manager paths are left alone. */
  canUpdateCli?(path: string): boolean
  /** The native updater when it is a CLI command. Otherwise use the native installation script again. */
  updateCli?(path: string): string[]
  /**
   * Whether its update leaves a program of it that still runs as it is, so that an update needs to wait only for the
   * turns that worked when it was asked for, and not for those that began after it (engine.ts). Only where that was
   * looked at: without it, an update waits until no turn of the CLI works at all.
   */
  updatesBesideRunning?(): boolean
  /** Uses this program as the CLI from now on. `null` looks for it again. */
  useCli?(path: string | null): void
  /**
   * Whether the CLI may tell its maker how it is used and what went wrong in it. Every program of it that starts from now
   * on goes by it, and one that runs already as it began.
   */
  useTelemetry?(on: boolean): void
  /**
   * What every program of the CLI gets, whoever starts it: also its installer and its updater, which the engine runs itself
   * (install.ts), and what asks it for its version.
   */
  ownEnv?(): Record<string, string>
  /** Which variables of the engine itself turn its telemetry off already, `null` when none does (`Agent.telemetryOff`). */
  telemetryOff?(): NonNullable<Agent['telemetryOff']> | null
  /**
   * What in the CLI's own folder of the user, that of its first login, would start programs or give it instructions later,
   * outside the guard, like its settings with their hooks and servers. Nothing in a turn of any account may make or change
   * them: the user's own CLI in a terminal reads them too (H2, the review of 2026-12-11).
   */
  userSettings?(): string[]
  /**
   * The names of what the CLI follows or runs where it finds them, in a project and in the folders above it, like its
   * instructions and the folder of a project's settings: a folder ends with `/`. Outside the open folders nothing in the
   * guard may make one (`keepUnmade` of guard.ts), so that no agent leaves one for the user's own CLI or the next agent
   * in a folder of the user (L1).
   */
  projectSettings?(): string[]
  /**
   * Folders of the CLI in Vecdo's data folder that nothing in the guard may read but the turns of the CLI that each one is
   * for, which open their own folder in them, like the folders of Antigravity for each workspace: agy keeps its
   * conversations there, and in the guard, which closes the keychain, also its login. The engine names them when it
   * starts (`keepPrivate`).
   */
  privateFolders?(): string[]
  /**
   * The places through which the user's own CLI, or its app, takes orders, like its sockets for messages and its daemon,
   * and what holds the keys for them, like the lock files of the servers of the editors. Nothing in a turn of any account
   * may reach them: what they start runs outside the guard, as the user (#207b). The CLI of a turn of Vecdo needs none of
   * them. The engine names them when it starts (`keepOut`).
   */
  userControl?(): string[]
  /**
   * The folders where the user's own CLI keeps the user's own data, like its conversations, which a turn of the login
   * that shares the folder writes beside them: nothing in the guard deletes, moves or replaces what is in them (#258b).
   * The engine names them when it starts (`keepUndeleted`).
   */
  userData?(): string[]
  /**
   * Removes what the CLI left in the folders of the engine that only its turns use, when no turn has used it for days.
   * Runs when the engine starts, before any turn, and never fails.
   */
  tidy?(): Promise<void>
  /**
   * The two models of a login that read what a command line runs before anybody is asked about it (line-judge.ts), by
   * their ids: only those of which it was measured on real lines that together they overlook nothing. Without it nobody
   * reads for the agents of this CLI, and all is asked as the policy says, but what Vecdo itself knows without a model
   * (lines-read.ts).
   */
  readers?(account: Account): readonly [string, string] | null
  /** The chats the CLI keeps for a login, as far as it shows them. Only reads. */
  chats?(account: Account): Promise<CliChat[]>
  /** Gets a chat of the CLI ready to be continued by a turn in `cwd`. The chat itself stays where it is. */
  adopt?(chat: CliChat, cwd: string): void
  /**
   * Gets a conversation of Vecdo ready to go on in another folder, when its task goes to another project. Whether the CLI
   * can go on with it there: else the next turn begins a new one, from the notes of the task. Not there: the CLI finds a
   * conversation by its id, wherever it works.
   */
  followTask?(sessionId: string, from: string, to: string): boolean
  /** Brings the conversations an account had in its old folder to its new one, when the CLI keeps them there. */
  moveSessions?(from: Account, to: Account, sessionIds: string[]): void
  /**
   * The MCP servers the user has set up in the CLI for this login: for all projects, and for the folders in `projects`.
   * Only reads, and only what a server needs, so that the hub can take them over when the user wants.
   */
  mcpServers?(account: Account, projects: string[]): Promise<CliServer[]>
  /**
   * Runs the CLI's own sign-in to a server it connects to itself, in the browser, outside the data guard: the CLI keeps
   * the sign-in in the keychain, which the guard keeps closed. Ends when the user is done there, or when `signal` stops it,
   * and fails with the CLI's own words. `open` shows a page in the user's browser, for a CLI that leaves that to its app.
   * Not there: the CLI cannot connect to such servers.
   */
  mcpLogin?(
    account: Account,
    server: DirectServer,
    signal?: AbortSignal,
    open?: (url: string) => Promise<void>,
  ): Promise<void>
  /**
   * Asks the CLI whether the login is signed in to each of these servers that it connects to itself, by their names:
   * `null` when it cannot tell, like without the network. The CLI looks at its own sign-in; Vecdo never sees it.
   */
  mcpSignedIn?(account: Account, servers: DirectServer[]): Promise<Record<string, boolean | null>>
  /**
   * The folders where the CLI keeps skills of this login itself, like `~/.claude/skills` and those of its plugins, so that
   * every agent gets them. Only reads.
   */
  skillFolders?(account: Account): SkillSource[]
  /** What an API key for this CLI looks like, when it can use one. It then reports `cost` events. */
  readonly keyPattern?: RegExp
  /** The CLI gives the pictures among the `attachments` of a message to the model itself, and not only their names. */
  readonly showsPictures?: boolean
  /** The CLI keeps one login for the whole computer, so there can only be one account. */
  readonly hasOneLogin?: boolean
  /**
   * The host that the CLI has to reach to work, like "api.anthropic.com". Vecdo looks whether a connection to it can be
   * made before it tries a turn again after a lost connection, and before it resumes paused tasks: it opens the
   * connection and closes it, and sends nothing. None: the agent works without the internet.
   */
  readonly reaches?: string
  /**
   * The one login of the CLI is kept in a folder of Vecdo for its account (`home`), not where the CLI keeps it for the
   * user, like that of Antigravity on Windows, whose keychain the data guard keeps closed. Its account gets that folder,
   * also one that was added before. Only the adapter knows on which systems: the engine makes the folder.
   */
  readonly ownLoginFolder?: boolean
  /**
   * Files where the CLI keeps secrets of the user outside the keychain, like the plugin secrets of Antigravity on Windows,
   * which no agent of any account may read: the guard keeps them unreadable, also when they come later.
   */
  userSecrets?(): string[]
  run(input: TurnInput): AgentRun
  /**
   * Asks the CLI about the login. Must not use anything of the plan. `limits`: `false` while the provider wants to be left
   * alone with the question how much is left (`LimitsProblem.retryAt`), which is then not asked.
   */
  check(account: Account, keyCommand: string | null, options?: { limits?: boolean }): Promise<AccountInfo>
  /**
   * Runs the sign-in of the CLI, which opens the browser. Ends when the user is done, or when `signal` stops it, like
   * when the engine ends: then nothing of it may keep running.
   */
  login(account: Account, signal?: AbortSignal): Promise<void>
  /**
   * The CLI forgets the login of this account, whose folder is one of Vecdo's own: after a sign-in that was stopped, but
   * that the CLI had finished in that moment. Never for a login that the CLI shares with the user's terminal.
   */
  signOut?(account: Account): Promise<void>
  /** Shows the page of the sign-in that waits once more, where Vecdo opens it itself. */
  showSignIn?(account: Account): void
  /** How the sign-in that waits gets its answer, where a code can be another way to it. `null` when none waits. */
  signInState?(account: Account): SignInState | null
  /** Goes on with a code instead, for a browser that does not come back. */
  signInByCode?(account: Account): void | Promise<void>
  /**
   * The code that the user pasted, only for the CLI: it is kept nowhere. It fails when the sign-in goes on waiting for
   * another one, and whether it was right says `login`.
   */
  giveSignInCode?(account: Account, pasted: string): void | Promise<void>
  /** The code that the user enters on a page of the agent's maker, while the sign-in waits for that. */
  deviceCode?(account: Account): DeviceCode | null
  /** Opens that page. */
  openDevicePage?(account: Account): Promise<void>
  /** Goes on with the browser that comes back by itself, after `signInByCode`. */
  signInByBrowser?(account: Account): void
  /** Two sign-ins of the CLI at once get in each other's way, like at the port that the browser comes back to. */
  signsInOneAtATime?: boolean
  /**
   * Why a turn of this account that the CLI says is not signed in ends at once, where renewing the login outside the
   * guard cannot help, because the CLI keeps it in the account's own folder, which its turns may write: what the user
   * does about it. `null` where renewing it can help.
   */
  notSignedInHere?(account: Account): string | null
  /**
   * For the diagnostics: where the CLI keeps the login of this account and whether it is there, never what it is, and
   * what the CLI said about it. Lines that the diagnostics clean of secrets and names like every other.
   */
  diagnose?(account: Account): string[]
}

/**
 * The data guard for a turn: none for an agent of a project with Full access, the minimum guard for one of a task that
 * Vecdo Bot leads there (`fullAccessGuard`), but always the data guard for one that only looks. One
 * that only looks, like a reviewer, cannot make new files in the workspace, which the guard keeps closed, so on macOS
 * the tools that would make caches there, like Python and pytest, are told not to. The data guard of one that works has
 * the filter of Docker of its task (`docker`). In every guard the agent of a task reads the secrets of its own task
 * (`readable`), and one that only looks never does, whatever its turn or the one that starts a command names for it.
 */
export function guardFor(
  guard: Guard,
  input: Pick<TurnInput, 'unguarded' | 'readOnly' | 'readable' | 'cwd' | 'led' | 'network' | 'docker'>,
): Guard {
  if (input.readOnly) {
    const mac = process.platform === 'darwin'
    const looks = mac ? guard : withDocker(throughProxy(guard, input.network), input.docker)
    // With the folder that it looks at: on macOS it makes nothing in its git folder, like the lock of a `git status`,
    // which it could not take away again, and on Windows git takes it for the user's own (`safeTasks`). Without a folder
    // to read, and every other argument as it is, also those that the guard gets later.
    return (command, writable, closed = [], logins = [], looked = [], docker = null, _readable = [], ...later) =>
      (looks as (command: string[], ...rest: unknown[]) => string[])(
        mac ? ['/usr/bin/env', ...lookingEnv(), ...asProgram(command), ...command] : command,
        ...[writable, closed, logins, [...looked, input.cwd], docker, [], ...(later as unknown[])],
      )
  }
  const open = input.unguarded
    ? fullAccessGuard(input.led === true)
    : withDocker(throughProxy(guard, input.network, input.cwd), input.docker)
  return withReadable(open, input.readable)
}

/** How the CLI of a turn is started in its guard (`guardFor`), of which the policy learns its temporary folder. */
export function inGuard(
  guard: Guard,
  input: Parameters<typeof guardFor>[1],
  ...given: Parameters<Guard>
): ReturnType<Guard> {
  const command = guardFor(guard, input)(...given)
  if (!input.readOnly) givesTemporary(input.cwd, command)
  return command
}

/**
 * How the tools of an agent that only looks make no caches: Python writes no bytecode and pytest keeps no cache. Not in
 * a folder of the temporary folder either, which every task can write: another task could put its bytecode there for the
 * files of this one, and the review would run it (the review of 2026-12-11). Python still reads the bytecode of the
 * task's own folder, which only the task itself made.
 */
function lookingEnv(): string[] {
  const pytest = `${process.env.PYTEST_ADDOPTS ?? ''} -p no:cacheprovider`.trim()
  return ['PYTHONDONTWRITEBYTECODE=1', `PYTEST_ADDOPTS=${pytest}`]
}

/**
 * What env needs before `command` so that it runs it: env takes every word with `=` before the program for a variable,
 * so a program whose path has one runs through the shell, which takes it as it is.
 */
const asProgram = ([program = '']: string[]) => (program.includes('=') ? ['/bin/sh', '-c', 'exec "$0" "$@"'] : [])
