import type { Account, AccountStatus, AgentEvent } from '@vecdo/protocol'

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
  status(account: Account): Promise<AccountStatus>
}
