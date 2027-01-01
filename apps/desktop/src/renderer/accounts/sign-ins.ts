import type { EngineClient } from '@vecdo/client'
import { type Account, type DeviceCode, type Family, SIGN_IN_CANCELLED, type SignInState } from '@vecdo/protocol'
import { useEffect } from 'react'
import { useWindowList, WindowList } from '../state/window-list.ts'

// The sign-ins that this window waits for, the same on every screen: one that began in the setup goes on after it, and
// can be cancelled in Accounts. The browser of a CLI may never come back, like when the account has no plan for the agent
// or its page was closed, so no screen waits for one: Cancel counts at once here, and the engine ends the program.

/** In the folder that the account has, which the first one shares with the terminal, or in a new one of its own. */
export type SignInMethod = 'account.login' | 'account.separate'

/** A sign-in that waits for the user in their browser. */
export interface SignIn {
  /** The account, by the id that it has or gets. */
  readonly id: string
  /** The same by the engine, which can sign in to one that is there already in place of a new one. */
  readonly account: string
  /** When the user began it. */
  readonly since: number
  /**
   * What it is, for Try again on any screen: of one for a folder of its own a plain one would sign the terminal of the
   * user in with another login.
   */
  readonly method: SignInMethod
  /** How it gets its answer, by the account of the engine, where a code can be another way than the browser. */
  readonly answer?: SignInState & { accountId: string; enter?: EnterCode }
}

/** The code that the user enters in a browser, and until when it counts by the clock of this window. */
export interface EnterCode extends Pick<DeviceCode, 'code' | 'page'> {
  readonly until: number
}

interface Running extends SignIn {
  readonly abort: AbortController
}

const signIns = new WindowList<Running>()

export const useSignIns = (client: EngineClient | null): readonly SignIn[] => useWindowList(signIns, client)
export const signInsNow = (client: EngineClient): readonly SignIn[] => signIns.of(client)

/** Whether a sign-in is that of this account. */
export const isOf =
  (account: string) =>
  (one: Pick<SignIn, 'id' | 'account'>): boolean =>
    one.id === account || one.account === account

/**
 * One that did not work. It stands at its account on every screen, because nobody waits before a page for minutes, until
 * a new one begins, somebody is signed in, or the user has read it. Only this window has it, and nothing keeps it.
 */
export interface FailedSignIn extends Pick<SignIn, 'id' | 'account' | 'method'> {
  readonly at: number
  /** Why, and what to do: one line of plain text, of which a CLI or a page may have written a part. */
  readonly why: string
  /** Somebody was signed in to the account when it began, and still is. */
  readonly wasIn: boolean
}

/** They outlive the connection: with an engine that starts anew the window gets another one. */
const WINDOW = {}
const failures = new WindowList<FailedSignIn>()

/** The user has read why the sign-in of this account did not work, or begins a new one. */
export const forgetFailed = (account: string): void => failures.remove(WINDOW, isOf(account))

/**
 * The sign-ins that did not work, the newest last. One is over once somebody is signed in to its account in another way,
 * like in the terminal, also when that ends later, which the `accounts` of the screen say.
 */
export function useFailedSignIns(accounts: readonly Account[]): FailedSignIn[] {
  const isOver = ({ account, wasIn }: FailedSignIn) =>
    !wasIn && accounts.some(({ id, info }) => id === account && info?.signedIn)
  useEffect(() => failures.remove(WINDOW, isOver))
  return useWindowList(failures, WINDOW).filter((one) => !isOver(one))
}

/** The most that is said of why: more than any sentence of Vecdo. */
const WHY_LENGTH = 400

/** What a program said last often has no end, and another sentence comes after it. */
export const asSentence = (said: string): string => (/[.!?…]$/.test(said) ? said : `${said}.`)

/** Why a sign-in did not work, for the user. */
function whyNot(error: unknown): string {
  const said = (error instanceof Error ? error.message : String(error)).trim()
  if (/^The (?:connection to the )?engine (?:is|was) /.test(said))
    return 'The connection to the engine was lost, which ended the sign-in. Try again.'
  if (said.length > WHY_LENGTH) return `${[...said].slice(0, WHY_LENGTH - 1).join('')}…`
  return asSentence(said)
}

/**
 * Runs the sign-in of an account until it ends, or until the user cancels it: then this answers `null` at once, whatever
 * its program still does, and what `work` says after that is taken by nobody. Beginning it again ends the one before.
 * When it does not work, it throws why in words for the user, which then stand at the account (`FailedSignIn`).
 * `wasIn`: somebody is signed in to the account already.
 */
export async function runSignIn<T>(
  client: EngineClient,
  id: string,
  method: SignInMethod,
  work: (signal: AbortSignal) => Promise<T>,
  wasIn = false,
): Promise<T | null> {
  cancelSignIn(client, id)
  forgetFailed(id)
  const one: Running = { id, account: id, method, since: Date.now(), abort: new AbortController() }
  signIns.add(client, one)
  const { signal } = one.abort
  const cancelled = new Promise<null>((resolve) => {
    signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  try {
    return await Promise.race([cancelled, work(signal)])
  } catch (error) {
    // In another window it is the same user who cancelled it.
    if (signal.aborted || (error instanceof Error && error.message === SIGN_IN_CANCELLED)) return null
    const { account } = signIns.of(client).find(({ abort }) => abort === one.abort) ?? one
    const why = whyNot(error)
    forgetFailed(account)
    failures.add(WINDOW, { id, account, method, at: Date.now(), why, wasIn })
    throw new Error(why, { cause: error })
  } finally {
    signIns.remove(client, ({ abort }) => abort === one.abort)
  }
}

/** Signs an account in that is there already. `null` when the user cancelled it. */
export const signInTo = (
  client: EngineClient,
  { id, info }: Pick<Account, 'id' | 'info'>,
  method: SignInMethod,
): Promise<Account | null> =>
  runSignIn(client, id, method, (signal) => requestSignIn(client, method, id, signal), info?.signedIn)

/** Ends the sign-in of an account, and says whether one ran. The screens are free with the same click. */
export function cancelSignIn(client: EngineClient, id: string): boolean {
  const ended = signIns.of(client).filter(isOf(id))
  signIns.remove(client, isOf(id))
  for (const { abort } of ended) abort.abort()
  return ended.length > 0
}

/**
 * Asks the engine for the sign-in of an account, in the folder that it has or in a new one of its own, and to end it when
 * `signal` says so. Fails too when the CLI ended well and nobody is signed in.
 */
export async function requestSignIn(
  client: EngineClient,
  method: SignInMethod,
  id: string,
  signal?: AbortSignal,
): Promise<Account> {
  signal?.throwIfAborted()
  signIns.change(
    client,
    ({ abort }) => abort.signal === signal,
    (one) => ({ ...one, account: id }),
  )
  forgetFailed(id)
  const stop = () => void client.request('account.stopLogin', { id }).catch(() => {}) // an engine that is gone ended it
  signal?.addEventListener('abort', stop, { once: true })
  const looking = signal && setInterval(() => void lookHow(client, id, signal), LOOK_MS)
  try {
    const account = await client.request(method, { id })
    if (!account.info?.signedIn)
      throw new Error(`The sign-in ended, but ${account.label} is not signed in yet. Try again.`)
    return account
  } finally {
    clearInterval(looking)
    signal?.removeEventListener('abort', stop)
  }
}

/** So often a window asks how the sign-in that it waits for gets its answer, which the engine may change by itself. */
const LOOK_MS = 1_000

async function lookHow(client: EngineClient, id: string, signal: AbortSignal): Promise<void> {
  const how = await client.request('account.signInState', { id }).catch(() => null)
  const given = how?.by === 'device' ? await client.request('account.deviceCode', { id }).catch(() => null) : null
  const enter = given ? { code: given.code, page: given.page, until: Date.now() + given.left } : undefined
  signIns.change(
    client,
    ({ abort, answer }) =>
      abort.signal === signal && (answer?.by !== how?.by || answer?.why !== how?.why || !isSame(answer?.enter, enter)),
    ({ answer: _, ...one }) => (how ? { ...one, answer: { ...how, accountId: id, ...(enter ? { enter } : {}) } } : one),
  )
}

/** The answers of the engine take a moment, so the same end is never exactly the same. */
const isSame = (one: EnterCode | undefined, other: EnterCode | undefined) =>
  one?.code === other?.code && Math.abs((one?.until ?? 0) - (other?.until ?? 0)) < 2_000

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

/** For a code that the user enters in the browser: any one will do, because nothing has to come back to this computer. */
const ENTER_HELP =
  'Sign in on the page of OpenAI, here or on your phone, and enter the code there. Vecdo goes on by itself.'

/** The same for a sign-in with a code, and why it is one when the user did not ask for it. */
export const codeHelp = ({ by, why }: SignInState): string =>
  by === 'device'
    ? ENTER_HELP
    : `${why === 'unreachable' ? 'This computer does not let the browser come back to the agent by itself. ' : ''}Sign in on the page in your browser. It then shows a code: copy it and paste it here.`
