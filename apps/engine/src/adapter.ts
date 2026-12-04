import type { Account, AccountInfo, AgentEvent, Decision } from '@vecdo/protocol'

export type Question = Pick<Decision, 'title' | 'detail' | 'options' | 'multiple'>
export type Permission = { allowed: true } | { allowed: false; message: string }

/** Tells every agent how to work with the user. Each adapter passes it on in the way of its CLI. */
export const INSTRUCTIONS = `You work on your own in a separate git worktree with its own branch. Files, commands, packages and commits in it need no permission, so never ask for that.

Decide small things yourself. Use your question tool when the request can mean different things with clearly different results, or when a choice is hard to change later. Ask early, give 2 to 4 options and recommend one. The user may also write their own answer.

The user is asked automatically before a command pushes, publishes, deploys, deletes data or deletes git history. Keep such a command separate from others, so that the rest is not held up. When the user does not allow it, do not try to reach the same in another way. Say in your final answer what is left to do.`

export interface TurnInput {
  account: Account
  model: string
  text: string
  /** The folder the agent works in. */
  cwd: string
  /** Other folders it has to write to, like the one with the commits. */
  writable: string[]
  /** The conversation to continue, and the account that used it last. */
  session: { id: string; account: Account } | null
  /** Asks the user and waits for the answer. Fails when the turn is stopped, like `permit`. */
  ask(question: Question): Promise<string>
  /** To be called before every command the agent runs. Asks the user only when it matters. */
  permit(command: string, folder?: string): Promise<Permission>
  /** Keeps what the CLI said, word for word, for finding mistakes in an adapter. */
  log(line: string): void
}

export interface AgentRun {
  /** Ends after `turn.finished` or `turn.failed`. */
  events: AsyncIterable<AgentEvent>
  /** Asks the agent to stop. `events` must end soon after. */
  stop(): void
}

/** Everything specific to one CLI stays behind this interface. */
export interface AgentAdapter {
  run(input: TurnInput): AgentRun
  /** Asks the CLI about the login. Must not use anything of the plan. */
  check(account: Account): Promise<AccountInfo>
  /** Runs the sign-in of the CLI, which opens the browser. Ends when the user is done. */
  login(account: Account): Promise<void>
}
