import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Chat,
  type Effort,
  newTaskModel,
  type Project,
  mostLeft as protocolMostLeft,
  startWith as protocolStartWith,
  type Settings,
  type Start,
  taskName,
  usualAccounts,
  type Workspace,
} from '@vecdo/protocol'

// What the commands and the interactive screen have in common. The rules that every client follows are in
// packages/protocol and packages/client.

export { createTask } from '@vecdo/client'
export { leftIsKnown, leftOf, type Start, taskName, usualAccounts } from '@vecdo/protocol'

/** What the user calls a task: a workspace with its newest chat. */
export interface Task {
  chat: Chat
  workspace: Workspace
}

/**
 * The repository of a folder, or the folder itself when it has no git. Adding it again changes nothing. The home folder,
 * which is no project, is This computer: chats about anything and about the computer itself.
 */
export function projectAt(client: EngineClient, folder: string): Promise<Project> {
  const path = resolve(folder)
  if (isHome(path)) return client.request('project.computer', { id: randomUUID() })
  return client.request('project.add', { id: randomUUID(), path })
}

function isHome(path: string): boolean {
  try {
    return realpathSync(path) === realpathSync(homedir())
  } catch {
    return false
  }
}

/** All tasks that are not archived, oldest first. An archived one is still found by its name. */
export async function listTasks(client: EngineClient): Promise<Task[]> {
  const [workspaces, chats] = await Promise.all([client.request('workspace.list', {}), client.request('chat.list', {})])
  return workspaces.flatMap((workspace) => {
    if (workspace.archivedAt !== null) return []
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

export async function accountWithMostLeft(client: EngineClient, accounts: Account[]): Promise<Account> {
  const same = usualAccounts(accounts)
  if (same.length === 0 && accounts.length > 0) throw new Error(ONLY_KEYS)
  return mostLeft(await Promise.all(same.map((a) => client.request('account.check', { id: a.id }).catch(() => a))))
}

export const ONLY_KEYS = 'There are only API keys, and they cost money. Say which one to use.'
const NOBODY = 'No account is signed in. See: vecdo accounts'

/** The login with the most left for the default model, by the same rule as going on at a limit. */
export function mostLeft(accounts: Account[]): Account {
  const best = protocolMostLeft(accounts)
  if (!best) throw new Error(NOBODY)
  return best
}

/** The login and model that a new task starts with, by the rule of `startWith` in the protocol, or why there is none. */
export function startWith(accounts: Account[], settings: Pick<Settings, 'lastUsed' | 'defaults'>): Start {
  if (usualAccounts(accounts).length === 0 && accounts.length > 0) throw new Error(ONLY_KEYS)
  const start = protocolStartWith(accounts, settings)
  if (!start) throw new Error(NOBODY)
  return start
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
