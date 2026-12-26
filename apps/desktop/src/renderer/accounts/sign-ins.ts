import type { EngineClient } from '@vecdo/client'
import type { Account, Family } from '@vecdo/protocol'
import { useSyncExternalStore } from 'react'

// The sign-ins that this window waits for, the same on every screen: one that began in the setup goes on after it, and
// can be cancelled in Accounts. The browser of a CLI may never come back, like when the account has no plan for the agent
// or its page was closed, so no screen waits for one: Cancel counts at once here, and the engine ends the program.

/** A sign-in that waits for the user in their browser. */
export interface SignIn {
  /** The account, by the id that it has or gets. */
  readonly id: string
  /** When the user began it. */
  readonly since: number
}

interface Running extends SignIn {
  readonly abort: AbortController
}

/** Those of one engine. The list is made anew with each change, so that React sees it. */
class SignIns {
  list: readonly Running[] = []
  readonly #listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  set(list: readonly Running[]): void {
    this.list = list
    for (const listener of this.#listeners) listener()
  }
}

const engines = new WeakMap<EngineClient, SignIns>()
function of(client: EngineClient): SignIns {
  const known = engines.get(client) ?? new SignIns()
  engines.set(client, known)
  return known
}

export function useSignIns(client: EngineClient): readonly SignIn[] {
  const signIns = of(client)
  return useSyncExternalStore(signIns.subscribe, () => signIns.list)
}

/**
 * Runs the sign-in of an account until it ends, or until the user cancels it: then this answers `null` at once, whatever
 * its program still does, and what `work` says after that is taken by nobody. Beginning it again ends the one before.
 */
export async function runSignIn<T>(
  client: EngineClient,
  id: string,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T | null> {
  cancelSignIn(client, id)
  const signIns = of(client)
  const one: Running = { id, since: Date.now(), abort: new AbortController() }
  signIns.set([...signIns.list, one])
  const { signal } = one.abort
  const cancelled = new Promise<null>((resolve) => {
    signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  try {
    return await Promise.race([cancelled, work(signal)])
  } catch (error) {
    if (signal.aborted) return null
    throw error
  } finally {
    signIns.set(signIns.list.filter((each) => each !== one))
  }
}

/** Ends the sign-in of an account, if one runs. The screens are free with the same click. */
export function cancelSignIn(client: EngineClient, id: string): void {
  const signIns = of(client)
  const ended = signIns.list.filter((one) => one.id === id)
  if (ended.length === 0) return
  signIns.set(signIns.list.filter((one) => one.id !== id))
  for (const { abort } of ended) abort.abort()
}

/**
 * Asks the engine for the sign-in of an account, in the folder that it has or in a new one of its own, and to end it when
 * `signal` says so.
 */
export async function requestSignIn(
  client: EngineClient,
  method: 'account.login' | 'account.separate',
  id: string,
  signal?: AbortSignal,
): Promise<Account> {
  signal?.throwIfAborted()
  const stop = () => void client.request('account.stopLogin', { id }).catch(() => {}) // an engine that is gone ended it
  signal?.addEventListener('abort', stop, { once: true })
  try {
    return await client.request(method, { id })
  } finally {
    signal?.removeEventListener('abort', stop)
  }
}

/**
 * What the account of each agent has to be, in a few words before the sign-in, from the pages of their makers on
 * 2026-12-26: code.claude.com/docs/en/setup, learn.chatgpt.com/docs/pricing and antigravity.google/docs/faq.
 */
export const NEEDS: Partial<Record<Family, string>> = {
  claude: 'Needs a paid Claude plan or a Console account, not the free plan',
  codex: 'Needs a ChatGPT account, best with a paid plan: a free one is limited',
  antigravity: 'Needs a personal Google account, a free one works. 18 or older, not in every country',
}

/** What to do while a sign-in waits. Vecdo never knows why nothing comes back, so it does not say that it does. */
export const WAITING_HELP =
  'Finish the sign-in in your browser. Vecdo cannot see what the browser shows: if it says no, or its page is gone, cancel or try again. Vecdo stops waiting by itself after a few minutes.'
