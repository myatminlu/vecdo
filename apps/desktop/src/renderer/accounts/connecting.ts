import type { EngineClient } from '@vecdo/client'
import { type Account, AGENT_NAMES, FAMILY_NAMES, type Family } from '@vecdo/protocol'
import { useWindowList, WindowList } from '../state/window-list.ts'
import { connectLogin } from './connect.ts'
import { asSentence, cancelSignIn, runSignIn } from './sign-ins.ts'

// An account that a message box connects, as the owner asked on 2026-12-28, so that nobody has to leave what they write
// for it. One at a time in a window, and the same in each of its boxes: it goes on when another screen is opened, and
// what went wrong stands there until the user has seen it.

/** The agents that somebody can sign in to, in this order. */
export const AGENTS = ['claude', 'codex', 'antigravity'] as const satisfies Family[]
export type AgentFamily = (typeof AGENTS)[number]

export interface Connect {
  /** The same from its beginning to its end, also when it is tried again. Its sign-in has it as well. */
  readonly id: string
  /** The account, once it is known which one it is. */
  readonly account: string | null
  readonly family: AgentFamily
  /** The account that is signed out and that this signs in again. `null` for a new one. */
  readonly again: string | null
  /** What the user knows it by, like "Claude", or the name of an account that is signed out. */
  readonly name: string
  readonly since: number
  /**
   * `looks`: whether its agent is here and somebody is signed in to it already. `installs`: the installer of its maker
   * runs. `waits`: for the browser of the user. `failed`, with why, and `done` stay for the user to see.
   */
  readonly step: 'looks' | 'installs' | 'waits' | 'failed' | 'done'
  /** Why, but not of its sign-in: that the window keeps for every screen (`FailedSignIn`), and here it is `null`. */
  readonly problem: string | null
  /** Its agent is not on this computer and did not install, so the page of its maker helps. */
  readonly missing: boolean
}

interface Running extends Connect {
  /** The try that says how far it is. One that was begun anew since says nothing any more. */
  readonly tried: symbol
  /** The account that was made for it, which goes again when nobody signs in to it. */
  readonly made: string | null
  /** The installer that runs is its own, which ends with it: one that another screen began goes on without it. */
  readonly installs: boolean
}

/** So long the box says that an account is connected. */
export const DONE_MS = 10_000

const connects = new WindowList<Running>()

/** What a box connects now, or how that ended. `null` when none did. */
export const useConnect = (client: EngineClient | null): Connect | null => useWindowList(connects, client)[0] ?? null

/** Somebody signed in to it once. One that nobody did is what a sign-in leaves that was cancelled. */
const wasSignedIn = ({ email, info }: Account) => Boolean(email || info?.signedIn)

/**
 * Connects the account of an agent, or signs one in again that is signed out (`again`), and gives the id of the connect.
 * What ran before in the boxes of this window ends: whoever picks another one has given that up, and who picks the same
 * one again wants a new try of it.
 */
export function connectAccount(
  client: EngineClient,
  accounts: Account[],
  family: AgentFamily,
  again?: Account,
): string {
  const [before] = connects.of(client)
  // Also with the account that it made, like after a try of that one in Accounts: a new connect would take it away.
  const isSame = (one: Running) => one.again === (again?.id ?? null) || (again !== undefined && one.made === again.id)
  if (before && before.step !== 'done' && before.family === family && isSame(before)) {
    void run(client, before, accounts)
    return before.id
  }
  dropConnect(client)
  const id = again?.id ?? crypto.randomUUID()
  void run(
    client,
    { id, family, again: again?.id ?? null, name: again?.label ?? FAMILY_NAMES[family], made: null, installs: false },
    accounts,
  )
  return id
}

/** Once more, after it failed, or with a new page in the browser while it waits. */
export function connectAgain(client: EngineClient, accounts: Account[]): void {
  const [one] = connects.of(client)
  if (one) void run(client, one, accounts)
}

/**
 * The first account of an agent is that of the CLI itself, which may be signed in already. Beside another one it gets a
 * folder of its own.
 */
const modeOf = (accounts: Account[], family: AgentFamily, again: string | null): 'auto' | 'local' =>
  accounts.some(
    (account) =>
      account.kind === 'login' &&
      account.family === family &&
      account.id !== again &&
      account.removedAt === null &&
      wasSignedIn(account),
  )
    ? 'auto'
    : 'local'

/** Whether a new account of an agent is the one that its CLI may be signed in to on this computer already. */
export const takesOwnLogin = (accounts: Account[], family: AgentFamily) => modeOf(accounts, family, null) === 'local'

/**
 * Cancels what the boxes connect, or puts away how it ended. The box is free with the same click, whatever the browser
 * and the program of the agent still do. An installer that it began ends too, and an account that nobody signed in to
 * does not stay.
 */
export function dropConnect(client: EngineClient): void {
  const [one] = connects.of(client)
  if (!one) return
  connects.remove(client, () => true)
  cancelSignIn(client, one.id)
  if (one.installs) leaves(client, client.request('agent.cancelUpdate', { what: one.family }))
  if (one.made && one.step !== 'done') leave(client, one.made)
}

/** The installers that end and the accounts that go again now, for which the next one waits, so that it takes up none. */
const leaving = new WeakMap<EngineClient, Promise<unknown>>()

const leaves = (client: EngineClient, what: Promise<unknown>): void =>
  void leaving.set(client, Promise.all([leaving.get(client), what.catch(() => {})]))

const leave = (client: EngineClient, id: string): void => leaves(client, forget(client, id))

async function forget(client: EngineClient, id: string): Promise<void> {
  const accounts = await client.request('account.list', {}).catch(() => [])
  const account = accounts.find((a) => a.id === id)
  // Somebody signed in to it after all, like in another window: then it is an account of theirs.
  if (account && !wasSignedIn(account)) await client.request('account.remove', { id }).catch(() => {})
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function run(
  client: EngineClient,
  { id, family, again, name, made, installs }: Pick<Running, 'id' | 'family' | 'again' | 'name' | 'made' | 'installs'>,
  accounts: Account[],
): Promise<void> {
  const tried = Symbol(name)
  connects.remove(client, () => true)
  connects.add(client, {
    ...{ id, family, again, name, made, installs, tried, account: again, since: Date.now() },
    ...{ step: 'looks', problem: null, missing: false },
  })
  /** Not once the user cancelled it, began it anew or picked another one. */
  const still = () => connects.of(client).some((one) => one.tried === tried)
  const set = (change: Partial<Running>) =>
    connects.change(
      client,
      (one) => one.tried === tried,
      (one) => ({ ...one, ...change }),
    )
  const fail = (problem: string) => set({ step: 'failed', problem, installs: false })
  const drop = () => connects.remove(client, (one) => one.tried === tried)
  const hear = (step: 'made' | 'browser', { id: account }: Account) => {
    if (step === 'browser') return set({ account, step: 'waits', since: Date.now() })
    // Cancelled while it was made: nobody signs in to it any more. Begun anew meanwhile, the new try has it.
    if (!connects.of(client).some((one) => one.id === id)) return leave(client, account)
    connects.change(
      client,
      (one) => one.id === id,
      (one) => ({ ...one, made: account }),
    )
  }
  try {
    await leaving.get(client)
    const agents = await client.request('agent.list', { programsOnly: true })
    if (!still()) return
    const agent = agents.find((one) => one.family === family)
    if (agent && !agent.path) {
      set({ step: 'installs', since: Date.now(), missing: true, installs: installs || !agent.maintenance })
      const { ok, cancelled, output, help } = await client.request('agent.install', { what: family })
      if (!still()) return
      if (cancelled) return drop() // on another screen, like Accounts: there is nothing to say of it here
      // The last line of its installer, and what the user can do then.
      const last = output.trim().split('\n').at(-1)?.trim()
      if (!ok)
        return fail(
          [`${AGENT_NAMES[family]} did not install.`, last && asSentence(last), help].filter(Boolean).join(' '),
        )
      set({ step: 'looks', since: Date.now(), missing: false, installs: false })
    }
    const account = await runSignIn(client, id, 'account.login', (signal) =>
      connectLogin(client, id, family, '', modeOf(accounts, family, again), signal, hear),
    ).catch(() => undefined)
    if (!still()) return
    if (account === undefined) return set({ step: 'failed' })
    if (!account) return drop() // cancelled there too, where the account stands
    set({ step: 'done', name: account.label, account: account.id })
    setTimeout(drop, DONE_MS)
  } catch (error) {
    if (still()) fail(messageOf(error))
  }
}
