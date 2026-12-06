import type { EngineClient } from '@vecdo/client'
import { type Agent, FAMILY_NAMES, type Family, type FoundProject, type Project, type Settings } from '@vecdo/protocol'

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
  antigravity: 'https://antigravity.google/download',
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
    return [{ family, state, detail, use: state === 'ready', label: FAMILY_NAMES[family], id: newId(), added: false }]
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

/** What "Start using Vecdo" does: the ticked logins become accounts, the ticked folders projects. */
export async function startUsing(
  client: EngineClient,
  { agents, projects, askBefore }: { agents: AgentChoice[]; projects: ProjectChoice[]; askBefore: AskBefore },
): Promise<void> {
  for (const { family, state, use, label, id, added } of agents) {
    if (added && !use) await client.request('account.remove', { id })
    else if (added) await client.request('account.rename', { id, label: label.trim() || FAMILY_NAMES[family] })
    else if (use && state === 'ready') {
      await client.request('account.add', { id, family, label: label.trim() || FAMILY_NAMES[family], home: null })
    }
  }
  for (const { id, path } of projects.filter(({ use, added }) => use && !added)) {
    await client.request('project.add', { id, path })
  }
  await client.request('settings.set', { askBefore })
}

/** Signs in the login of an agent in its own CLI, which opens the browser. It is an account from then on. */
export async function signIn(client: EngineClient, agent: AgentChoice): Promise<AgentChoice> {
  const label = agent.label.trim() || FAMILY_NAMES[agent.family]
  if (!agent.added) await client.request('account.add', { id: agent.id, family: agent.family, label, home: null })
  const { info } = await client.request('account.login', { id: agent.id })
  const signedIn = info?.signedIn ?? false
  const detail = signedIn ? `Signed in${info?.plan ? `, ${info.plan} plan` : ''}` : 'Not signed in'
  return { ...agent, added: true, state: signedIn ? 'ready' : 'sign-in', detail, use: signedIn }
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
