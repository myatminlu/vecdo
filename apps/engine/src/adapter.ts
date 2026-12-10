import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Account, AccountInfo, AgentEvent, Decision, Effort } from '@vecdo/protocol'
import type { Guard } from './guard.ts'
import type { KeyApi } from './key-proxy.ts'
import type { Dialect } from './shell.ts'
import type { SkillFolders } from './skills.ts'

export type Question = Pick<Decision, 'title' | 'detail' | 'options' | 'multiple'>
export type Permission = { allowed: true } | { allowed: false; message: string }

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

/** Where a CLI sends its requests with an API key, and what it sends instead of the key (key-proxy.ts). */
export interface KeyAddress {
  /** The base URL of the API for the CLI: the proxy on this computer. */
  url: string
  /** What the CLI sends instead of the key. Only the proxy takes it, and only while the turn runs. */
  token: string
  /**
   * A file with `token`, which in the data guard only this turn reads, so that the token is in no environment or command
   * line of a process. `null` on Windows, whose guard reads no single file in a closed folder.
   */
  file: string | null
}

/** The key of a turn of an account with an API key. */
export interface TurnKey extends KeyAddress {
  /** What may still be spent in US dollars. */
  left: number
  /**
   * What the CLI says it has used in this run, by what it weighs (`weightOf` in key-proxy.ts), each time it says so;
   * `final` at the end of a round, when it has counted all its answers. `true`: more went through the proxy with this key
   * than the CLI used, so something else uses it, and the proxy has ended it.
   */
  heard(run: number, final?: boolean): boolean
  /**
   * How the proxy asks the CLI to say what it used, which the adapter gives on through `heard`: before the proxy stops a
   * key through which more went than the CLI said, as answers that ended may not be in what it said yet.
   */
  asks(ask: () => void): void
}

export interface TurnInput {
  account: Account
  model: string
  /** `null` when the CLI decides. */
  effort: Effort | null
  /**
   * For an account with an API key: where the CLI sends its requests, Vecdo's proxy on this computer, with a key for this
   * turn that only the proxy takes, and what may still be spent in US dollars. The CLI never gets the real key.
   */
  key: TurnKey | null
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
   * The project has Full access, as the user chose: the agent runs without the data guard. Never for one that may only
   * look, like a reviewer or the Decider.
   */
  unguarded?: boolean
  /** The folders with skills. Each adapter shows them to its CLI in its own way. */
  skills: SkillFolders
  /** The MCP server of the engine, with the key for this turn. The key has to stay out of the arguments of a command. */
  hub: { url: string; token: string } | null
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
  /** Asks the user and waits for the answer. Fails when the turn is stopped, like `permit`. */
  ask(question: Question): Promise<string>
  /**
   * To be called before every command the agent runs. Asks the user only when it matters. `about`: what the agent says
   * the command does, in its own words, which the user reads first. `shell`: the language of the command, sh unless the
   * agent wrote PowerShell or cmd, as on Windows.
   */
  permit(command: string, folder?: string, about?: string | null, shell?: Dialect): Promise<Permission>
  /** Keeps what the CLI said, word for word, for finding mistakes in an adapter. */
  log(line: string): void
}

export interface AgentRun {
  /** Ends after `turn.finished` or `turn.failed`. */
  events: AsyncIterable<AgentEvent>
  /** Asks the agent to stop. `events` must end soon after. */
  stop(): void
  /**
   * Gives the agent a message of the user while it works, which it takes in at its next step. `events` reports
   * `message.read` then, and does not end before. `false` when it cannot take one now: the engine gives it after the run.
   */
  say?(message: { id: string; text: string }): boolean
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
  /** Where the CLI is installed, and its version. `null` when it is not installed. */
  detect?(): Promise<{ path: string; version: string | null } | null>
  /**
   * The command of its maker that installs the CLI on this computer, `null` where there is none that runs without the
   * user, like on Linux, where each system installs in its own way.
   */
  installer?(): string[] | null
  /** Uses this program as the CLI from now on. `null` looks for it again. */
  useCli?(path: string | null): void
  /** The chats the CLI keeps for a login, as far as it shows them. Only reads. */
  chats?(account: Account): Promise<CliChat[]>
  /** Gets a chat of the CLI ready to be continued by a turn in `cwd`. The chat itself stays where it is. */
  adopt?(chat: CliChat, cwd: string): void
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
  /** The API that the CLI sends its requests to with an API key, which Vecdo's proxy talks to for it. */
  readonly keyApi?: KeyApi
  /** The CLI keeps one login for the whole computer, so there can only be one account. */
  readonly hasOneLogin?: boolean
  run(input: TurnInput): AgentRun
  /** Asks the CLI about the login. Must not use anything of the plan. `key`: like that of a turn, for an API key. */
  check(account: Account, key: KeyAddress | null): Promise<AccountInfo>
  /** Runs the sign-in of the CLI, which opens the browser. Ends when the user is done. */
  login(account: Account): Promise<void>
}

/**
 * The data guard for a turn: none for an agent of a project with Full access, but always for one that only looks. One
 * that only looks, like a reviewer, cannot make new files in the workspace, which the guard keeps closed, so on macOS
 * the caches that its tools make by themselves, like those of Python and pytest, go to the temporary folder instead.
 */
export function guardFor(guard: Guard, input: Pick<TurnInput, 'unguarded' | 'readOnly'>): Guard {
  if (input.readOnly && process.platform === 'darwin') {
    return (command, ...rest) => guard(['/usr/bin/env', ...lookingEnv(), ...command], ...rest)
  }
  return input.unguarded && !input.readOnly ? (command) => command : guard
}

/** Where the tools of an agent that only looks keep their caches: not in the workspace. */
function lookingEnv(): string[] {
  const pytest = `${process.env.PYTEST_ADDOPTS ?? ''} -p no:cacheprovider`.trim()
  return [`PYTHONPYCACHEPREFIX=${join(tmpdir(), 'vecdo-pycache')}`, `PYTEST_ADDOPTS=${pytest}`]
}
