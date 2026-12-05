import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { EngineClient } from '@vecdo/client'
import { type Account, type Chat, type Project, percentLeft, type Workspace } from '@vecdo/protocol'

// What the commands and the interactive screen have in common.

/** What the user calls a task: a workspace with its newest chat. */
export interface Task {
  chat: Chat
  workspace: Workspace
}

export const taskName = (workspace: Workspace) => workspace.branch.replace(/^vecdo\//, '')

/** The repository of a folder. Adding it again changes nothing. */
export const projectAt = (client: EngineClient, folder: string): Promise<Project> =>
  client.request('project.add', { id: randomUUID(), path: resolve(folder) })

/** Makes the workspace and the chat of a new task, named after the first line of what to do. */
export async function createTask(client: EngineClient, project: Project, text: string): Promise<Task> {
  const name = text.split('\n')[0]?.slice(0, 60).trim() || text.trim().slice(0, 60)
  const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: project.id, name })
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

export function mostLeft(accounts: Account[]): Account {
  const [best] = accounts.filter((a) => a.info?.signedIn).sort((a, b) => leftOf(b) - leftOf(a))
  if (!best) throw new Error('No account is signed in. See: vecdo accounts')
  return best
}

export async function defaultModel(client: EngineClient, account: Account): Promise<string> {
  const { info } = account.info ? account : await client.request('account.check', { id: account.id })
  const model = info?.models.find((m) => m.isDefault)?.id
  if (!model) throw new Error(`${account.label} is not signed in. Use: vecdo accounts login "${account.label}"`)
  return model
}
