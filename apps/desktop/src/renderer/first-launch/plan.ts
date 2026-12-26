import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Agent,
  FAMILY_NAMES,
  type Family,
  type FoundProject,
  type Project,
  type Settings,
  turningOn,
} from '@vecdo/protocol'

import { connectLogin } from '../accounts/connect.ts'
import { knowsFullPermission } from '../permission/plan.ts'

// What the first launch shows and what "Start using Vecdo" does, without the screen, so that it can be tested.

/** The agents of the first launch, in this order. */
const FAMILIES: Family[] = ['claude', 'codex', 'antigravity']
/** A project used this recently is ticked at first. */
const RECENT_MS = 7 * 24 * 60 * 60 * 1000
/** Projects shown before "Show more". */
export const SHOWN_PROJECTS = 5

export const INSTALL_PAGES: Partial<Record<Family, string>> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  antigravity: 'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli',
}

/** Ready: signed in. Sign in or install: the button says what to do first. */
export type AgentState = 'ready' | 'sign-in' | 'install'

/** The login of an agent in its own folder, which becomes an account when it is ticked. */
export interface AgentChoice {
  family: Family
  state: AgentState
  /** Like "Signed in, Max plan". */
  detail: string
  use: boolean
  label: string
  /** The id of the account, made now, so that pressing Start again does not add it twice. */
  id: string
  /** Whether the account is there already, like after signing in on this screen. */
  added: boolean
  installable?: boolean
}

export function agentChoices(agents: Agent[]): AgentChoice[] {
  return FAMILIES.flatMap((family): AgentChoice[] => {
    const agent = agents.find((a) => a.family === family)
    if (!agent) return []
    const login = agent.defaultLogin
    const state: AgentState = !agent.path ? 'install' : login?.signedIn ? 'ready' : 'sign-in'
    const detail = !agent.path
      ? 'Not installed'
      : !login
        ? 'Did not answer'
        : login.signedIn
          ? `Signed in${login.plan ? `, ${login.plan} plan` : ''}`
          : 'Not signed in'
    return [
      {
        family,
        state,
        detail,
        use: state === 'ready',
        label: FAMILY_NAMES[family],
        id: newId(),
        added: false,
        ...(agent.installable === undefined ? {} : { installable: agent.installable }),
      },
    ]
  })
}

/** A folder to bring in, found with the chats of the CLIs or picked by the user. */
export interface ProjectChoice {
  path: string
  name: string
  /** Found ones are repositories. A picked one may be a folder without git. */
  git: boolean
  worktrees: number
  families: Family[]
  chats: number
  /** `null` for a folder the user picked. */
  lastUsedAt: number | null
  use: boolean
  /** A project of Vecdo already. */
  added: boolean
  id: string
}

/** The most recent first. Those used in the last week are ticked, and those that are projects already. */
export function projectChoices(found: FoundProject[], now = Date.now()): ProjectChoice[] {
  return found
    .toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map(({ name, path, worktrees, families, chats, lastUsedAt, projectId }) => {
      const added = projectId !== null
      const use = added || now - lastUsedAt < RECENT_MS
      return { name, path, git: true, worktrees, families, chats, lastUsedAt, use, added, id: newId() }
    })
}

/**
 * A folder the user picked, which was added as a project at once, so that it is known whether it has git. It comes before
 * the ones that were found. Picking one again changes nothing.
 */
export function withPicked(projects: ProjectChoice[], { id, name, path, git }: Project): ProjectChoice[] {
  const known = projects.find((project) => project.path === path)
  if (known) return projects.map((project) => (project === known ? { ...project, use: true, added: true } : project))
  const picked = { name, path, git, worktrees: 0, families: [], chats: 0, lastUsedAt: null, use: true, added: true }
  return [{ ...picked, id }, ...projects]
}

/** The questions of "Ask me before an agent". Deleting and spending are always asked, so they cannot be turned off. */
export type AskBefore = Settings['askBefore']

/**
 * What "Start using Vecdo" says of permissions: full permission, which is chosen at first, as the owner decided on
 * 2026-12-25, with the risk under it on the same screen, or to be asked. An engine from before it is told nothing of it.
 */
export function permissionOf(settings: Settings | null, way: 'full' | 'ask'): Partial<Settings> {
  if (!settings || !knowsFullPermission(settings)) return {}
  return way === 'full' ? turningOn(settings) : { fullPermission: false }
}

/** What "Start using Vecdo" does: the ticked logins become accounts, the ticked folders projects. */
export async function startUsing(
  client: EngineClient,
  {
    agents,
    projects,
    askBefore,
    permission = {},
    onAgentAdded,
    onAgentRemoved,
    onProjectAdded,
  }: {
    agents: AgentChoice[]
    projects: ProjectChoice[]
    askBefore: AskBefore
    /** See `permissionOf`. */
    permission?: Partial<Settings>
    onAgentAdded?: (id: string) => void
    onAgentRemoved?: (id: string, nextId: string) => void
    onProjectAdded?: (id: string) => void
  },
): Promise<void> {
  for (const { family, state, use, label, id, added } of agents) {
    if (added && !use) {
      await client.request('account.remove', { id })
      onAgentRemoved?.(id, newId())
    } else if (added) await client.request('account.rename', { id, label: label.trim() || FAMILY_NAMES[family] })
    else if (use && state === 'ready') {
      await client.request('account.add', { id, family, label: label.trim() || FAMILY_NAMES[family], home: null })
      onAgentAdded?.(id)
      // Model/plan refresh is best-effort once the account exists so a transient CLI check failure cannot strand setup.
      await client.request('account.check', { id }).catch(() => {})
    }
  }
  for (const { id, path } of projects.filter(({ use, added }) => use && !added)) {
    await client.request('project.add', { id, path })
    onProjectAdded?.(id)
  }
  await client.request('settings.set', { askBefore, ...permission, cliSetupDone: true })
}

/** Families whose local CLI login is already staged to be added on "Start using Vecdo". */
export function reservedLocalFamilies(agents: AgentChoice[] | null): ReadonlySet<Family> {
  return new Set((agents ?? []).filter((a) => a.state === 'ready' && a.use && !a.added).map((a) => a.family))
}

/** Reflects a local/primary login added from the dialog in the matching first-launch row. */
export function withAddedLogin(agents: AgentChoice[], account: Account): AgentChoice[] {
  if (account.kind !== 'login' || (account.home !== null && account.family !== 'antigravity')) return agents
  const signedIn = account.info?.signedIn ?? false
  const detail = signedIn ? `Signed in${account.info?.plan ? `, ${account.info.plan} plan` : ''}` : 'Not signed in'
  return agents.map((row) =>
    row.family === account.family
      ? {
          ...row,
          id: account.id,
          added: true,
          state: signedIn ? 'ready' : 'sign-in',
          detail,
          use: signedIn,
          label: account.label,
        }
      : row,
  )
}

/** Signs in the login of an agent in its own CLI, which opens the browser. It is an account from then on. */
export async function signIn(client: EngineClient, agent: AgentChoice): Promise<AgentChoice> {
  const label = agent.label.trim() || FAMILY_NAMES[agent.family]
  const account = await connectLogin(client, agent.id, agent.family, label, 'local')
  const { info } = account
  const signedIn = info?.signedIn ?? false
  const detail = signedIn ? `Signed in${info?.plan ? `, ${info.plan} plan` : ''}` : 'Not signed in'
  return { ...agent, id: account.id, added: true, state: signedIn ? 'ready' : 'sign-in', detail, use: signedIn }
}

/** "3 of 14 selected". */
export const selectedNote = (projects: ProjectChoice[]) =>
  `${projects.filter(({ use }) => use).length} of ${projects.length} selected`

/** "1 of 3 ready". */
export const readyNote = (agents: AgentChoice[]) =>
  `${agents.filter(({ state }) => state === 'ready').length} of ${agents.length} ready`

/** A path in the home folder starts with "~", like in the terminal. */
export const shortPath = (path: string, home: string | null) =>
  home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path

const newId = () => crypto.randomUUID()
