import { randomUUID } from 'node:crypto'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, vi } from 'vitest'
import type { TurnInput } from '../src/adapter.ts'

// An agent that runs nothing and does what a test says when it says it, as its CLI would tell it: for what the engine
// does with agents that work at the same time.

const PATIENTLY = { timeout: 20_000 }

/** Long enough for what should not happen to have happened. */
export const quiet = () => new Promise((resolve) => setTimeout(resolve, 150))

/** A command in the background, as a CLI lists it. */
export const job = (id: string, title = `Job ${id}`) => ({ id, title, since: 1 })

/** One run of an agent. */
export class Run {
  readonly input: TurnInput
  readonly #steps: (AgentEvent | null)[] = []
  #wake = () => {}

  constructor(input: TurnInput) {
    this.input = input
  }

  /** `null`: its CLI ends. */
  play(...events: (AgentEvent | null)[]) {
    this.#steps.push(...events)
    this.#wake()
  }

  /** It answers, and its turn ends. */
  ends(text = 'Done.') {
    this.play({ type: 'text.delta', text }, { type: 'turn.finished' }, null)
  }

  /** It has answered and only waits for these jobs, `[]` once it goes on. */
  rests(...ids: string[]) {
    this.play({ type: 'jobs', jobs: ids.map((id) => job(id)), waiting: ids.length > 0 })
  }

  async *events(): AsyncGenerator<AgentEvent> {
    for (;;) {
      const step = this.#steps.shift()
      if (step === null) return
      if (step) yield step
      else await new Promise<void>((resolve) => (this.#wake = resolve))
    }
  }

  /** It wants to run a command: the step, the question whether it may, and later its end. */
  command(line: string) {
    const id = randomUUID()
    const is = { now: 'asks' as 'asks' | 'runs' | 'refused' | 'over', message: '' }
    this.play({ type: 'tool.started', id, kind: 'command', title: line })
    this.input.permit(line, undefined, null, 'sh', id).then(
      (permission) => {
        is.now = permission.allowed ? 'runs' : 'refused'
        if (!permission.allowed) is.message = permission.message
      },
      () => (is.now = 'over'),
    )
    const finished = (ok: boolean) => this.play({ type: 'tool.finished', id, ok })
    return {
      is,
      runs: () => vi.waitFor(() => expect(is.now).toBe('runs'), PATIENTLY),
      ends: (ok = true) => {
        this.input.ended?.(id, ok, '')
        finished(ok)
      },
      /** It goes on in the background as this job, and the agent goes on beside it. */
      goesOn: (as: string) => {
        this.input.goesOn?.(id, as)
        finished(true)
        this.play({ type: 'jobs', jobs: [job(as, line)], waiting: false })
      },
    }
  }

  /** It asks the user something, with its own tool for that. */
  asks(title: string, ...options: string[]) {
    const id = randomUUID()
    this.play({ type: 'tool.started', id, kind: 'other', title: 'A question' })
    const question = {
      ...{ title, detail: null, multiple: false },
      options: options.map((label) => ({ label, description: '' })),
    }
    const is = { answer: null as string | null }
    this.input.ask(question).then(
      (answer) => {
        is.answer = answer
        this.play({ type: 'tool.finished', id, ok: true })
      },
      () => (is.answer = 'over'),
    )
    return is
  }
}
