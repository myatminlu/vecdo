import type { Method } from '@vecdo/protocol'

// A client asks for something, and its connection ends before the answer comes. It asks once more over the next one, because
// nobody told it whether that was done. What is here does nothing twice by itself, but the second time it would answer
// otherwise: that tasks had an account already which they got with this very request, or that nothing was shown again. The
// user would read something that is not so, and get no Undo. So `once` of `ClientMessage` says that it is the same request,
// which is done once and answered twice.

/** Of these alone the answers are kept: what only looks is looked at anew, and nothing like a secret stays anywhere. */
const KEPT: ReadonlySet<Method> = new Set([
  ...(['workspace.hide', 'workspace.archive', 'workspace.restore', 'workspace.delete', 'chat.switchMany'] as const),
  ...(['workspace.archiveMany', 'workspace.restoreMany', 'workspace.deleteMany', 'chat.done', 'chat.notDone'] as const),
])

/** So many answers are kept, in memory alone: a client that lost its connection asks soon, and for few. */
const MOST = 20

export class AskedTwice {
  readonly #answers = new Map<string, Promise<unknown>>()

  /** Does it, or gives the answer that the same request of the same device got, also while that is still being done. */
  answer(
    { deviceId, method, once }: { deviceId: string | null; method: Method; once: string | undefined },
    work: () => Promise<unknown>,
  ): Promise<unknown> {
    if (once === undefined || !KEPT.has(method)) return work()
    const key = [deviceId, method, once].join(' ')
    const known = this.#answers.get(key)
    if (known) return known
    const answer = work()
    this.#answers.set(key, answer)
    // What failed was not done, so it is done when it is asked again.
    answer.catch(() => this.#answers.delete(key))
    const [oldest] = this.#answers.keys()
    if (oldest !== undefined && this.#answers.size > MOST) this.#answers.delete(oldest)
    return answer
  }
}
