import type { Account } from '@vecdo/protocol'

// Keeps what the accounts have left true without a client: after the computer woke up, when a limit has reset, and when
// the last check could not read the limits, like without the internet. The app asks on its own while it is open; this is
// for what no client notices, and for tasks that go on while nobody looks.

/** How often it looks. Its timer stops while the computer sleeps, so it compares the clock. */
const TICK_MS = 30_000
/** A tick that comes this late says that the computer slept. */
const SLEPT_MS = 90_000
/** An account that was asked this short ago is not asked again by itself. */
const ASKED_MS = 60_000
/** The longest wait that a provider may ask for, and below it the waits between tries that do not bring the limits. */
const MOST_WAIT_MS = 60 * 60_000
const RETRY_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000]

export class LimitWatch {
  readonly #accounts: () => Account[]
  readonly #check: (id: string) => Promise<Account>
  readonly #now: () => number
  readonly #timer: NodeJS.Timeout
  /** Logins whose limits could not be read: how often in a row, and when they are asked again. */
  readonly #failed = new Map<string, { tries: number; next: number }>()
  #last: number
  #asking = false
  #closed = false

  constructor(
    accounts: () => Account[],
    check: (id: string) => Promise<Account>,
    { now = Date.now, tickMs = TICK_MS }: { now?: () => number; tickMs?: number } = {},
  ) {
    this.#accounts = accounts
    this.#check = check
    this.#now = now
    this.#last = now()
    this.#timer = setInterval(() => void this.tick(), tickMs)
    this.#timer.unref()
  }

  close(): void {
    this.#closed = true
    clearInterval(this.#timer)
  }

  /** Asks the logins whose limits may be something else now, one after the other, so that no crowd of CLIs starts. */
  async tick(): Promise<void> {
    const now = this.#now()
    const slept = now - this.#last > SLEPT_MS
    this.#last = now
    if (this.#asking || this.#closed) {
      // What a wake asks for is not lost when the tick before still asks.
      if (slept) this.#last = now - SLEPT_MS - 1
      return
    }
    this.#asking = true
    try {
      for (const account of this.#accounts()) {
        if (this.#closed) return
        if (account.kind !== 'login' || account.removedAt !== null || !account.info?.signedIn) continue
        if (now - (account.checkedAt ?? 0) < ASKED_MS) continue
        if (slept || this.#due(account, now)) await this.#ask(account)
      }
    } finally {
      this.#asking = false
    }
  }

  #due(account: Account, now: number): boolean {
    const failed = this.#failed.get(account.id)
    if (failed) return failed.next <= now
    const { limits = [], limitsAt } = account.info ?? {}
    const said = limitsAt === undefined ? account.checkedAt : limitsAt
    if (said === null) return true
    // A check after the last answer could not read them.
    if ((account.checkedAt ?? said) - said >= ASKED_MS) return true
    return limits.some(({ resetsAt }) => resetsAt !== null && resetsAt > said && resetsAt <= now)
  }

  async #ask({ id }: Account): Promise<void> {
    const before = this.#now()
    const checked = await this.#check(id).catch(() => null)
    const info = checked?.info
    if (info && (!info.signedIn || info.limitsAt === undefined || (info.limitsAt ?? 0) >= before)) {
      this.#failed.delete(id)
      return
    }
    const tries = this.#failed.get(id)?.tries ?? 0
    const wait = RETRY_MS[Math.min(tries, RETRY_MS.length - 1)] ?? ASKED_MS
    const now = this.#now()
    // The provider said itself from when on it answers again: right after that, and not before.
    const retryAt = info?.limitsProblem?.why === 'busy' ? info.limitsProblem.retryAt : null
    const next = retryAt === null ? now + wait : Math.max(now + ASKED_MS, Math.min(retryAt, now + MOST_WAIT_MS))
    this.#failed.set(id, { tries: tries + 1, next })
  }
}
