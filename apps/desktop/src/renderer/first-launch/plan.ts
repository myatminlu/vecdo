import type { EngineClient } from '@vecdo/client'
import {
  type Account,
  type Agent,
  FAMILY_NAMES,
  type Family,
  type FoundProject,
  RequestError,
  type Settings,
  turningOn,
} from '@vecdo/protocol'
import { AGENTS, type AgentFamily } from '../accounts/connecting.ts'
import { startClone } from '../new-conversation/clones.ts'
import { knowsFullPermission } from '../permission/plan.ts'
import { type Chosen, pathOf } from './steps.ts'

// What the setup finds on this computer and what Start does, without the screen, so that it can be tested.

/** A project used this recently is ticked at first. */
const RECENT_MS = 7 * 24 * 60 * 60 * 1000
/** Projects shown before "Show more". */
export const SHOWN_PROJECTS = 5
/** So long the start waits at most for what the CLIs say of the logins it added, which is only good to know. */
const CHECKS_MS = 5_000

export const INSTALL_PAGES: Partial<Record<Family, string>> = {
  claude: 'https://code.claude.com/docs/en/setup',
  codex: 'https://developers.openai.com/codex/cli',
  antigravity: 'https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli',
}

/**
 * Whether the setup is shown: until the user finished it with Start. `begun`: this app showed it before, so closing it
 * right after an account was connected is no end of it, and its other questions still come. Else an account that somebody
 * is signed in to says that Vecdo was set up before it had these. One that nobody ever signed in to is what a sign-in
 * leaves that was cancelled, or that the app was closed in, so it is no reason to skip the setup.
 */
export const needsSetup = (
  accounts: Account[],
  { cliSetupDone }: Pick<Settings, 'cliSetupDone'>,
  begun: boolean,
): boolean =>
  !cliSetupDone && (begun || accounts.every(({ kind, info, email }) => kind === 'login' && !info?.signedIn && !email))

// ---- Accounts ----

/** Somebody is signed in to the CLI of an agent on this computer: at Start that becomes an account, while it is ticked. */
export interface FoundLogin {
  family: AgentFamily
  /** Like "Max", `null` when the CLI does not say it. */
  plan: string | null
  use: boolean
  /** The id of the account, made now, so that pressing Start again does not add it twice. */
  id: string
}

export const foundLogins = (agents: Agent[]): FoundLogin[] =>
  AGENTS.flatMap((family) => {
    const agent = agents.find((one) => one.family === family)
    if (!agent?.path || !agent.defaultLogin?.signedIn) return []
    return [{ family, plan: agent.defaultLogin.plan, use: true, id: newId() }]
  })

/** The account that such a login is: that of the CLI itself, or the one that Antigravity has. */
export const accountOf = ({ family }: Pick<FoundLogin, 'family'>, accounts: readonly Account[]) =>
  accounts.find(
    (account) =>
      account.family === family && account.kind === 'login' && (account.home === null || family === 'antigravity'),
  )

/** The agents whose own login becomes an account at Start, so that another account of one gets a folder of its own. */
export const reservedLocalFamilies = (logins: readonly FoundLogin[]): ReadonlySet<Family> =>
  new Set(logins.filter(({ use }) => use).map(({ family }) => family))

// ---- Projects ----

/** A project that was found with the chats of the CLIs. */
export interface ProjectChoice {
  path: string
  name: string
  worktrees: number
  families: Family[]
  chats: number
  lastUsedAt: number
  use: boolean
  /** A project of Vecdo already. */
  added: boolean
  id: string
}

/** The one used last first. That one is ticked, those of the last week, and those that are projects already. */
export const projectChoices = (found: FoundProject[], now = Date.now()): ProjectChoice[] =>
  found
    .toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)
    .map(({ projectId, ...project }, n) => {
      const added = projectId !== null
      return {
        ...project,
        added,
        use: added || n === 0 || now - project.lastUsedAt < RECENT_MS,
        id: projectId ?? newId(),
      }
    })

/** "3 of 14 projects". */
export const selectedNote = (projects: readonly ProjectChoice[]) =>
  `${projects.filter(({ use }) => use).length} of ${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`

/** Their names in a sentence, like "my-shop, landing-page and 3 more". */
export function namesOf(projects: readonly Pick<ProjectChoice, 'name'>[], most = 2): string {
  const names = projects.map(({ name }) => name)
  if (names.length <= most + 1) return [names.slice(0, -1).join(', '), names.at(-1)].filter(Boolean).join(' and ')
  return `${names.slice(0, most).join(', ')} and ${names.length - most} more`
}

// ---- Start ----

/** The questions of "Ask me before an agent". Deleting and spending are always asked, so they cannot be turned off. */
export type AskBefore = Settings['askBefore']

/**
 * What Start says of permissions: full permission, with its risk under it on the same screen, or to be asked. An engine
 * from before it is told nothing of it.
 */
export function permissionOf(settings: Settings | null, way: 'full' | 'ask'): Partial<Settings> {
  if (!settings || !knowsFullPermission(settings)) return {}
  return way === 'full' ? turningOn(settings) : { fullPermission: false }
}

/** What the user chose to begin with cannot be made so: they are brought back to that question, with why. */
export class ChoiceProblem extends Error {
  /** Git does not know whom the versions are by, so the user is asked. */
  readonly needsAuthor: boolean

  constructor(why: string, needsAuthor = false) {
    super(why)
    this.needsAuthor = needsAuthor
  }
}

/**
 * What Start does: the found projects that are ticked are added, what the user chose to begin with is made, the ticked
 * logins become accounts, and the settings are kept. Gives the project that the first message is for, which a repository
 * may only become later. `chosen`: `null` for the found one that was used last.
 */
export async function startUsing(
  client: EngineClient,
  {
    logins,
    projects,
    chosen,
    askBefore,
    permission = {},
  }: {
    logins: readonly FoundLogin[]
    projects: readonly ProjectChoice[]
    chosen: Chosen | null
    askBefore: AskBefore
    /** See `permissionOf`. */
    permission?: Partial<Settings>
  },
): Promise<string | null> {
  let first: string | null = null
  // The one used last comes last, so that it is the newest project too: what looks for the newest one finds that.
  for (const { id, path } of projects.filter(({ use }) => use).toReversed())
    first = (await addFound(client, id, path)) ?? first
  if (chosen) first = await make(client, chosen)
  const checks: Promise<unknown>[] = []
  for (const { id, family } of logins.filter(({ use }) => use)) {
    await client.request('account.add', { id, family, label: FAMILY_NAMES[family], home: null })
    // Model/plan refresh is best-effort once the account exists so a transient CLI check failure cannot strand setup.
    checks.push(client.request('account.check', { id }).catch(() => {}))
  }
  await client.request('settings.set', { askBefore, ...permission, cliSetupDone: true })
  // The first task then has its models. A CLI that does not answer keeps nobody here: it is asked again later.
  let timer: ReturnType<typeof setTimeout> | undefined
  const longEnough = new Promise((resolve) => {
    timer = setTimeout(resolve, CHECKS_MS)
  })
  await Promise.race([Promise.all(checks), longEnough])
  clearTimeout(timer)
  return first
}

/** One that cannot be added, like because its folder is gone since, keeps nobody here: they never asked for it by name. */
const addFound = (client: EngineClient, id: string, path: string): Promise<string | null> =>
  client.request('project.add', { id, path }).then(
    (project) => project.id,
    (error: unknown) => {
      if (error instanceof RequestError) return null
      throw error
    },
  )

/** Makes the folder, its git and the project, and gives the id of that. The same choice again makes nothing twice. */
async function make(client: EngineClient, chosen: Chosen): Promise<string> {
  if (chosen.kind === 'clone') {
    startClone(client, chosen)
    return chosen.id
  }
  try {
    return await makeHere(client, chosen)
  } catch (error) {
    // A connection that was lost says nothing of the choice.
    if (error instanceof RequestError) throw new ChoiceProblem(error.message)
    throw error
  }
}

async function makeHere(client: EngineClient, chosen: Exclude<Chosen, { kind: 'clone' }>): Promise<string> {
  const { id, name, author } = chosen
  const path = pathOf(chosen)
  const isNew = chosen.kind === 'new'
  if (isNew && !(await client.request('project.list', {})).some((project) => project.id === id)) {
    const there = await client.request('folder.look', { path })
    if (there && (!there.empty || there.git))
      throw new ChoiceProblem(`${name} is there already. Take another name, or choose that folder.`)
  }
  const project = await client.request('project.add', { id, path, ...(isNew ? { create: true } : {}) })
  if (project.git || !(isNew ? chosen.git : chosen.connects)) return project.id
  const { needsAuthor } = await client.request('project.connectGit', { id: project.id, ...(author ? { author } : {}) })
  if (needsAuthor) throw new ChoiceProblem('Git writes your name beside each version, so it needs one.', true)
  return project.id
}

export { shortPath } from '../../shared/paths.ts'

const newId = () => crypto.randomUUID()
