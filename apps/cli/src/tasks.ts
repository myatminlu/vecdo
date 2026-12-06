import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Chat,
  type Effort,
  loginsByLeft,
  newTaskModel,
  type Project,
  percentLeft,
  type Settings,
  type Workspace,
} from '@vecdo/protocol'

// What the commands and the interactive screen have in common.

/** What the user calls a task: a workspace with its newest chat. */
export interface Task {
  chat: Chat
  workspace: Workspace
}

export const taskName = (workspace: Workspace) => workspace.branch.replace(/^vecdo\//, '')

/** The repository of a folder, or the folder itself when it has no git. Adding it again changes nothing. */
export const projectAt = (client: EngineClient, folder: string): Promise<Project> =>
  client.request('project.add', { id: randomUUID(), path: resolve(folder) })

/**
 * Makes the workspace and the chat of a new task, named after the first line of what to do. Its new branch starts from
 * `from`, or from the branch the project is on; with `branch` it goes on with that branch instead.
 */
export async function createTask(
  client: EngineClient,
  project: Project,
  text: string,
  { from = null, branch = null }: { from?: string | null; branch?: string | null } = {},
): Promise<Task> {
  const name = text.split('\n')[0]?.slice(0, 60).trim() || text.trim().slice(0, 60)
  const workspace = await client.request('workspace.create', {
    id: randomUUID(),
    projectId: project.id,
    name,
    from,
    branch,
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
  return { workspace, chat }
}

/** All tasks, oldest first. */
export async function listTasks(client: EngineClient): Promise<Task[]> {
  const [workspaces, chats] = await Promise.all([client.request('workspace.list', {}), client.request('chat.list', {})])
  return workspaces.flatMap((workspace) => {
    const chat = chats.findLast((c) => c.workspaceId === workspace.id)
    return chat ? [{ workspace, chat }] : []
  })
}

export async function findTask(client: EngineClient, name?: string): Promise<Task> {
  if (!name) throw new Error('Which task? See: vecdo tasks')
  const [projects, workspaces] = await Promise.all([
    client.request('project.list', {}),
    client.request('workspace.list', {}),
  ])
  const full = (w: Workspace) => `${projects.find((p) => p.id === w.projectId)?.name}/${taskName(w)}`
  const matches = workspaces.filter((w) => taskName(w) === name || full(w) === name)
  const [workspace] = matches
  if (!workspace) throw new Error(`There is no task "${name}". See: vecdo tasks`)
  if (matches.length > 1) throw new Error(`Which one do you mean: ${matches.map(full).join(', ')}?`)
  const chat = (await client.request('chat.list', { workspaceId: workspace.id })).at(-1)
  if (!chat) throw new Error(`The task "${name}" was not started completely. Start it again: vecdo new "..."`)
  return { chat, workspace }
}

/** What is left of an account for its default model. */
export const leftOf = ({ info }: Account, model = info?.models.find((m) => m.isDefault)?.id ?? null) =>
  percentLeft(info?.limits ?? [], model)

/**
 * The accounts to choose from when the user does not say one. Never an API key, because it costs money. Stays with the
 * agent of the first account, because agents differ more than accounts.
 */
export function usualAccounts(accounts: Account[]): Account[] {
  const logins = accounts.filter((a) => a.kind === 'login')
  return logins.filter((a) => a.family === logins[0]?.family)
}

export async function accountWithMostLeft(client: EngineClient, accounts: Account[]): Promise<Account> {
  const same = usualAccounts(accounts)
  if (same.length === 0 && accounts.length > 0) throw new Error(ONLY_KEYS)
  return mostLeft(await Promise.all(same.map((a) => client.request('account.check', { id: a.id }).catch(() => a))))
}

export const ONLY_KEYS = 'There are only API keys, and they cost money. Say which one to use.'

/** The login with the most left for the default model, by the same rule as going on at a limit. */
export function mostLeft(accounts: Account[]): Account {
  const [first] = accounts
  const model = first?.info?.models.find((m) => m.isDefault)?.id ?? null
  const [best] = first ? loginsByLeft(accounts, first.family, model) : []
  if (!best) throw new Error('No account is signed in. See: vecdo accounts')
  return best
}

/** What a client starts with: a login, and its model and effort when they are known. */
export interface Start {
  account: Account
  model: string | null
  effort: Effort | null
}

/**
 * The login of the last message, while it is signed in and has something left, else the login of the same agent with the
 * most left, and else the usual one. Its model and effort are the "Model for new tasks" of its agent, else those of the
 * last message. Reads only what the accounts say already.
 */
export function startWith(accounts: Account[], settings: Pick<Settings, 'lastUsed' | 'defaults'>): Start {
  const start = startingLogin(accounts, settings.lastUsed)
  const chosen = settings.defaults[start.account.family]
  if (chosen && start.account.info?.models.some((m) => m.id === chosen.model)) return { ...start, ...chosen }
  return start
}

function startingLogin(accounts: Account[], lastUsed: Settings['lastUsed']): Start {
  const logins = accounts.filter((a) => a.kind === 'login')
  const [last] = Object.values(lastUsed)
    .flatMap((use) => (use && logins.some((a) => a.id === use.accountId) ? [use] : []))
    .sort((a, b) => b.at - a.at)
  const before = last && logins.find((a) => a.id === last.accountId)
  if (last && before) {
    const left = (account: Account) => (account.info?.signedIn ? leftOf(account, last.model) : 0)
    if (left(before) > 0) return { account: before, model: last.model, effort: last.effort }
    const [best] = logins.filter((a) => a.family === before.family).sort((a, b) => left(b) - left(a))
    if (best && left(best) > 0) {
      const has = best.info?.models.some((m) => m.id === last.model) ?? false
      return { account: best, model: has ? last.model : null, effort: has ? last.effort : null }
    }
  }
  const usual = usualAccounts(accounts)
  if (usual.length === 0 && accounts.length > 0) throw new Error(ONLY_KEYS)
  return { account: mostLeft(usual), model: null, effort: null }
}

/** `startWith`, after asking the CLIs about the logins it may choose from. */
export async function startingChoice(client: EngineClient, accounts: Account[]): Promise<Start> {
  const { lastUsed, defaults } = await client.request('settings.get', {})
  const families = new Set([
    ...usualAccounts(accounts).map(({ family }) => family),
    ...Object.values(lastUsed).flatMap((use) => accounts.find((a) => a.id === use?.accountId)?.family ?? []),
  ])
  const checked = await Promise.all(
    accounts.map((a) =>
      a.kind === 'login' && families.has(a.family) ? client.request('account.check', { id: a.id }).catch(() => a) : a,
    ),
  )
  return startWith(checked, { lastUsed, defaults })
}

/** The model and effort a new task of the account starts with, by the one rule of `newTaskModel`. */
export async function defaultModel(
  client: EngineClient,
  account: Account,
): Promise<{ model: string; effort: Effort | null }> {
  const [checked, { defaults }] = await Promise.all([
    account.info ? account : client.request('account.check', { id: account.id }),
    client.request('settings.get', {}),
  ])
  const choice = newTaskModel(checked, defaults)
  if (!choice) throw new Error(`${account.label} is not signed in. Use: vecdo accounts login "${account.label}"`)
  return choice
}
