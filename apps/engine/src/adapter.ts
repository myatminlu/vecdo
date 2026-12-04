import type { AgentEvent } from '@vecdo/protocol'

export interface TurnInput {
  model: string
  text: string
}

export interface AgentRun {
  /** Ends after `turn.finished` or `turn.failed`. */
  events: AsyncIterable<AgentEvent>
  /** Asks the agent to stop. `events` must end soon after. */
  stop(): void
}

/** Runs turns for one account. Everything specific to a CLI stays behind this interface. */
export interface AgentAdapter {
  run(input: TurnInput): AgentRun
}
