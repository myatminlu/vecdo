import { setTimeout as sleep } from 'node:timers/promises'
import { type Account, AGENT_NAMES, type Family, RequestError, SIGN_IN_CANCELLED } from '@vecdo/protocol'
import type { AgentAdapter } from './adapter.ts'
import { sealPrivate } from './windows-helper.ts'

// The sign-ins of the CLIs that run now. A sign-in waits for a browser of which the engine hears nothing: one that
// refuses the account, like a plan without the agent, or that the user closed, never comes back. So whoever waits for it
// is let go at once when it is stopped, and its program ends behind them, however long that takes.

/** How long a new sign-in waits for the program of the one before it, which is ended for sure long before that. */
const ENDS_WITHIN_MS = 15_000

/** Who asked for a sign-in, like a connection of an app. It ends when none of them is there any more. */
export type Asker = object

interface Open {
  account: Account
  askers: Set<Asker>
  answer: Promise<Account>
  stop(why: RequestError): void
}

interface Running {
  account: Account
  /** It was stopped, and only its program may still run. */
  signal: AbortSignal
  done: Promise<void>
}

export class SignIns {
  readonly #adapters: Record<Family, AgentAdapter>
  /** Those that somebody waits for, by account. */
  readonly #open = new Map<string, Open>()
  /** Every sign-in whose program may still run, also after it was stopped. */
  readonly #running = new Set<Running>()
  #closing = false

  constructor(adapters: Record<Family, AgentAdapter>) {
    this.#adapters = adapters
  }

  /** Whether the CLI of this kind of agent signs somebody in, or is still ending one that was stopped. */
  runs(family: Family): boolean {
    return [...this.#running].some(({ account }) => account.family === family)
  }

  /**
   * Signs `account` in, in its folder, and then does `finish`, which gives the account as it is then. Asked for again
   * while it waits, it is the same one, whose page shows again where Vecdo can, but for another folder, where the newer
   * one counts. `fresh`: the folder is one that Vecdo
   * made, in which nobody was signed in before, so that nothing of a sign-in that is stopped stays there. `signedOut`
   * is told when such a login had to be taken away again.
   */
  start(
    account: Account,
    by: Asker,
    {
      fresh,
      finish,
      signedOut,
    }: { fresh: boolean; finish: (signal: AbortSignal) => Promise<Account>; signedOut?: () => Promise<unknown> },
  ): Promise<Account> {
    if (this.#closing) return Promise.reject(shuttingDown())
    const open = this.#open.get(account.id)
    if (open && open.account.home !== account.home) {
      open.stop(new RequestError('busy', `Another sign-in of ${account.label} began.`))
    } else if (open) {
      open.askers.add(by)
      this.#adapters[account.family].showSignIn?.(account)
      return open.answer
    }
    const adapter = this.#adapters[account.family]
    if (adapter.signsInOneAtATime) {
      const why = `Another sign-in of ${AGENT_NAMES[account.family]} began, and only one can be open at a time.`
      for (const other of [...this.#open.values()])
        if (other.account.family === account.family) other.stop(new RequestError('busy', why))
    }
    // Only those that were stopped, as the others end when their user is done, and only where two get in each other's way:
    // in the same folder, or at the port of a CLI that has one for all of them.
    const before = [...this.#running]
      .filter(
        ({ account: { family, home }, signal }) =>
          signal.aborted && family === account.family && (adapter.signsInOneAtATime || home === account.home),
      )
      .map(({ done }) => done)
    const stopped = Promise.withResolvers<never>()
    const abort = new AbortController()
    const { signal } = abort
    const signIn = async () => {
      if (!(await endedBy(before))) {
        const name = AGENT_NAMES[account.family]
        throw new RequestError('busy', `The sign-in of ${name} before this one is still ending. Try again in a moment.`)
      }
      signal.throwIfAborted()
      try {
        await adapter.login(account, signal)
      } finally {
        if (account.home) sealPrivate([account.home])
      }
      // What comes back only after the stop is not taken.
      signal.throwIfAborted()
      return finish(signal)
    }
    const work = signIn()
    const running: Running = {
      ...{ account, signal },
      done: work
        .then(
          () => {},
          () => {},
        )
        .then(() => (signal.aborted && fresh ? this.#forget(account, signedOut) : undefined))
        .finally(() => void this.#running.delete(running)),
    }
    this.#running.add(running)
    const answer = Promise.race([work, stopped.promise]).finally(
      () => this.#open.get(account.id)?.answer === answer && this.#open.delete(account.id),
    )
    stopped.promise.catch(() => {}) // the answer has ended already
    this.#open.set(account.id, {
      ...{ account, answer, askers: new Set([by]) },
      stop: (why) => {
        this.#open.delete(account.id)
        stopped.reject(why)
        abort.abort()
      },
    })
    return answer
  }

  /** Lets everybody who waits for the sign-in of this account go at once, and ends its program. */
  stop(accountId: string): void {
    this.#open.get(accountId)?.stop(new RequestError('busy', SIGN_IN_CANCELLED))
  }

  /** Who asked for sign-ins is gone, like an app that was closed: those that nobody else waits for end. */
  left(by: Asker): void {
    for (const { account, askers } of [...this.#open.values()])
      if (askers.delete(by) && askers.size === 0) this.stop(account.id)
  }

  /** Ends all of them with the engine: none may keep waiting for the browser. */
  async close(): Promise<void> {
    this.#closing = true
    for (const open of [...this.#open.values()]) open.stop(shuttingDown())
    await Promise.all([...this.#running].map(({ done }) => done))
  }

  /**
   * The browser may have come back in the moment of the stop. In a folder of Vecdo's own the CLI then forgets that login
   * again, so that none is left that nobody sees. A login that the user's terminal shares stays: it is theirs.
   */
  async #forget(account: Account, signedOut?: () => Promise<unknown>): Promise<void> {
    const { check, signOut } = this.#adapters[account.family]
    // One that began meanwhile in the same folder decides who is signed in there, and the end of the engine never waits.
    if (!account.home || !signOut || this.#closing) return
    if (this.#open.get(account.id)?.account.home === account.home) return
    try {
      const adapter = this.#adapters[account.family]
      if (!(await check.call(adapter, account, null)).signedIn) return
      await signOut.call(adapter, account)
      await signedOut?.()
    } catch (error) {
      console.error(`Whether a stopped sign-in left an account signed in could not be looked at`, error)
    }
  }
}

const shuttingDown = () => new RequestError('busy', 'The engine is shutting down')

/** Whether all of these ended, waiting for them a while. */
async function endedBy(all: Promise<void>[]): Promise<boolean> {
  if (all.length === 0) return true
  const late = new AbortController()
  const ended = Promise.all(all).then(() => true)
  const waited = sleep(ENDS_WITHIN_MS, false, { signal: late.signal }).catch(() => false)
  return Promise.race([ended, waited]).finally(() => late.abort())
}
