import { existsSync } from 'node:fs'
import { basename, dirname, sep } from 'node:path'
import { promisify } from 'node:util'
import {
  type Account,
  type Agent,
  type Chat,
  FAMILY_NAMES,
  type Family,
  type FoundChat,
  type FoundProject,
  type Params,
  RequestError,
  type Workspace,
} from '@vecdo/protocol'
import type { CliChat } from './adapter.ts'
import { engineGit, gitEnv, gitProgram } from './guard.ts'
import { CLI_FAMILIES, type CliFamily, canUpdateCli, cliMaintenance } from './install.ts'
import { realPath } from './platform.ts'
import { execFile } from './processes.ts'
import type { Adapters } from './runner.ts'
import type { Store } from './store.ts'
import type { Workspaces } from './workspaces.ts'

const exec = promisify(execFile)

/** Reading all chats takes a moment, and they rarely change while the user chooses. */
const FRESH_MS = 60_000
const AT_ONCE = 8

/** A chat of a CLI, with the git repository it belongs to. */
type Found = CliChat & {
  family: Family
  /** The folder of the login it was found in. */
  home: string | null
  accountId: string | null
  /** The repository, and the worktree of it that the chat was in. */
  root: string
  top: string
}

/**
 * Brings in what the user did before Vecdo: the CLIs on this computer, and the repositories with their chats. The chats
 * stay where they are; one of them can be continued as a task.
 */
export class Importer {
  readonly #store: Store
  readonly #workspaces: Workspaces
  readonly #adapters: Adapters
  readonly #dataDir: string
  /** Also the logins in the CLIs' own folders, which may not be accounts of Vecdo yet. */
  readonly #defaultLogins: boolean
  /** What the last reading found, for the steps that come right after it. */
  #cache: { at: number; logins: string; chats: Promise<Found[]> } | null = null
  /** Default-login checks currently running against CLI processes, by the CLI that they run. */
  readonly #checking = new Map<CliFamily, number>()
  /** Last detected CLI program per family, reused while maintenance runs so polling never executes the binary. */
  #detected = new Map<CliFamily, { path: string; version: string | null } | null>()

  constructor(parts: {
    store: Store
    workspaces: Workspaces
    adapters: Adapters
    dataDir: string
    defaultLogins: boolean
  }) {
    this.#store = parts.store
    this.#workspaces = parts.workspaces
    this.#adapters = parts.adapters
    this.#dataDir = real(parts.dataDir)
    this.#defaultLogins = parts.defaultLogins
  }

  /** Whether it runs this CLI now, to ask where it is, which version it has or who is signed in. */
  busyWith(family: CliFamily): boolean {
    return (this.#checking.get(family) ?? 0) > 0
  }

  /** The CLIs, and whether the login in their own folder is signed in. */
  agents({ programsOnly }: Params<'agent.list'> = {}): Promise<Agent[]> {
    const { cliPaths } = this.#store.getSettings()
    return Promise.all(
      CLI_FAMILIES.map(async (family) => {
        const adapter = this.#adapters[family]
        const custom = !!cliPaths[family]
        let maintenance = cliMaintenance(this.#dataDir, family)
        let found = this.#detected.get(family) ?? null
        let info = null
        if (!maintenance) {
          this.#checking.set(family, (this.#checking.get(family) ?? 0) + 1)
          try {
            found = (await adapter.detect?.().catch(() => null)) ?? null
            this.#detected.set(family, found)
            maintenance = cliMaintenance(this.#dataDir, family)
            if (found && !programsOnly && !maintenance) {
              info = await adapter.check(defaultLogin(family), null).catch(() => null)
            }
          } finally {
            this.#checking.set(family, (this.#checking.get(family) ?? 0) - 1)
          }
        }
        const script = adapter.installScript?.()
        const telemetryOff = adapter.telemetryOff?.()
        return {
          family,
          path: found?.path ?? null,
          version: found?.version ?? null,
          defaultLogin: info && { signedIn: info.signedIn, email: info.email, plan: info.plan },
          ...(script ? { installable: !found && !custom } : {}),
          ...(found && script ? { updateable: !custom && canUpdateCli(this.#adapters, family, found.path) } : {}),
          ...(maintenance ? { maintenance } : {}),
          ...(telemetryOff ? { telemetryOff } : {}),
        }
      }),
    )
  }

  /** The repositories with chats, the most recent first. */
  async scan(): Promise<FoundProject[]> {
    const projects = this.#store.listProjects()
    const byRoot = Map.groupBy(await this.#chats(true), ({ root }) => root)
    return [...byRoot]
      .map(([root, chats]) => ({
        name: basename(root),
        path: root,
        worktrees: new Set(chats.map(({ top }) => top).filter((top) => top !== root)).size,
        families: [...new Set(chats.map(({ family }) => family))],
        chats: chats.length,
        lastUsedAt: Math.max(...chats.map(({ updatedAt }) => Math.round(updatedAt))),
        projectId: projects.find((project) => real(project.path) === root)?.id ?? null,
      }))
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
  }

  /** The chats in a project and its worktrees, the newest first. */
  async chats(projectId: string): Promise<FoundChat[]> {
    const root = real(this.#store.getProject(projectId).path)
    return (await this.#chats())
      .filter((chat) => chat.root === root)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(({ family, sessionId, title, cwd, updatedAt, accountId }) => ({
        ...{ family, sessionId, title, path: cwd },
        ...{ updatedAt: Math.round(updatedAt), accountId },
      }))
  }

  /** Continues a chat of a CLI as a task, in a workspace of its own like every task. */
  async open({ chatId, workspaceId, projectId, family, sessionId }: Params<'import.open'>) {
    const existing = this.#store.findChat(chatId)
    if (existing) return { chat: existing, workspace: this.#store.getWorkspace(existing.workspaceId) }
    const find = (chats: Found[]) => chats.find((chat) => chat.family === family && chat.sessionId === sessionId)
    // A chat that is newer than the last reading needs another one.
    const found = find(await this.#chats()) ?? find(await this.#chats(true))
    if (!found) throw new RequestError('not_found', 'This chat is not there any more')
    const project = this.#store.getProject(projectId)
    if (found.root !== real(project.path)) throw new RequestError('invalid', 'This chat belongs to another project')
    if (!found.accountId) {
      const where = found.home ? `--home ${found.home}` : '--default'
      throw new RequestError(
        'invalid',
        `First add the ${FAMILY_NAMES[family]} account that has this chat: vecdo accounts add ${family} "Main" ${where}`,
      )
    }
    const workspace: Workspace = await this.#workspaces.create({ id: workspaceId, projectId, name: found.title })
    this.#adapters[family].adopt?.(found, workspace.path)
    const { title, cwd: path, updatedAt, accountId } = found
    const continues = { family, sessionId, title, path, updatedAt: Math.round(updatedAt), accountId }
    const chat: Chat = this.#store.createChat({ id: chatId, workspaceId: workspace.id, title }, continues)
    return { chat, workspace }
  }

  #chats(fresh = false): Promise<Found[]> {
    // Another account has other folders with chats.
    const logins = JSON.stringify(this.#store.listAccounts().map(({ family, home }) => [family, home]))
    const cache = this.#cache
    if (!fresh && cache && cache.logins === logins && Date.now() - cache.at < FRESH_MS) return cache.chats
    const chats = this.#read()
    this.#cache = { at: Date.now(), logins, chats }
    chats.catch(() => {
      this.#cache = null
    })
    return chats
  }

  /** Asks every CLI about the chats of every login, and finds the repository of each chat. */
  async #read(): Promise<Found[]> {
    const accounts = this.#store.listAccounts().filter(({ kind }) => kind === 'login')
    const all: Omit<Found, 'root' | 'top'>[] = []
    for (const family of CLI_FAMILIES) {
      const adapter = this.#adapters[family]
      if (!adapter.chats) continue
      // One question per folder of a login. An account of Vecdo can be the default login of the CLI as well.
      const logins = new Map<string | null, Account>()
      if (this.#defaultLogins) logins.set(null, defaultLogin(family))
      for (const account of accounts) if (account.family === family) logins.set(account.home, account)
      const seen = new Set<string>()
      for (const [home, account] of logins) {
        const accountId = accounts.find((a) => a.family === family && a.home === home)?.id ?? null
        for (const chat of await adapter.chats(account).catch(() => [])) {
          if (seen.has(chat.sessionId)) continue // a folder that the user shares between logins
          seen.add(chat.sessionId)
          all.push({ ...chat, family, home, accountId })
        }
      }
    }
    const places = await placesOf([...new Set(all.map(({ cwd }) => cwd))])
    return all.flatMap((chat) => {
      const place = places.get(chat.cwd)
      // Vecdo's own workspaces are tasks already.
      if (!place || isInside(place.top, this.#dataDir)) return []
      return [{ ...chat, ...place }]
    })
  }
}

/** The repository of each folder, `null` for folders that are gone or not in a repository. */
async function placesOf(folders: string[]): Promise<Map<string, { root: string; top: string } | null>> {
  const places = new Map<string, { root: string; top: string } | null>()
  for (let n = 0; n < folders.length; n += AT_ONCE) {
    const some = folders.slice(n, n + AT_ONCE)
    const found = await Promise.all(some.map((folder) => repositoryOf(folder)))
    for (const [index, folder] of some.entries()) places.set(folder, found[index] ?? null)
  }
  return places
}

async function repositoryOf(folder: string): Promise<{ root: string; top: string } | null> {
  // A folder of a repository may be gone, like an old package. The repository is still there.
  let place = folder
  while (!existsSync(place) && dirname(place) !== place) place = dirname(place)
  try {
    const args = ['-C', place, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']
    const [top = '', common = ''] = (await exec(gitProgram(), [...engineGit(place), ...args], { env: gitEnv() })).stdout
      .trim()
      .split('\n')
    // A worktree belongs to the repository whose commits it uses.
    const root = basename(common) === '.git' ? dirname(common) : top
    return { root: real(root), top: real(top) }
  } catch {
    return null
  }
}

/** The CLI's own folder, as a login that Vecdo can ask the CLI about. */
function defaultLogin(family: Family): Account {
  return {
    ...{ id: '', family, label: FAMILY_NAMES[family], home: null, kind: 'login', budget: null },
    ...{ spent: 0, keyHint: null, createdAt: 0, info: null, checkedAt: null, removedAt: null },
  }
}

function real(path: string): string {
  try {
    return realPath(path)
  } catch {
    return path
  }
}

const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}${sep}`)
