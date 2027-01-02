import {
  type Account,
  AGENT_NAMES,
  type Agent,
  ago,
  type Chat,
  dollars,
  FAMILY_NAMES,
  type Family,
  type FoundMcpServer,
  GOOGLE_SERVERS,
  type GoogleServer,
  googleServerAt,
  type McpLogin,
  type McpServer,
  type Model,
  type Settings,
  type SettingsPlace,
  type Skill,
  WITHOUT_METRICS,
  WITHOUT_TELEMETRY,
} from '@vecdo/protocol'
import { shortPath } from '../../shared/paths.ts'
import { nextMonth } from '../composer/limits.ts'
import { theKeychain } from '../where.ts'

// What the Settings pages show, without React, so that tests can check them.

/** The pages of Settings that are there. The others of the sidebar come later. */
export type SettingsPage = SettingsPlace | `project:${string}`

/** A tab of the Agents page: the logins of one agent, or every API key. */
export type AgentTab = Family | 'keys'

/** The tabs in the order of the design. Echo, the agent for tests, only shows when it has an account. */
export function agentTabs(accounts: Account[]): AgentTab[] {
  const echo = accounts.some((account) => account.family === 'echo' && account.kind === 'login')
  return ['claude', 'codex', 'antigravity', ...(echo ? (['echo'] as const) : []), 'keys']
}

export const tabName = (tab: AgentTab) => (tab === 'keys' ? 'API keys' : AGENT_NAMES[tab])

/** The accounts of a tab, in the order they were added. */
export function accountsOf(accounts: Account[], tab: AgentTab): Account[] {
  return accounts.filter((account) =>
    tab === 'keys' ? account.kind === 'key' : account.kind === 'login' && account.family === tab,
  )
}

/** Like "3 signed in", or "2 saved" for keys. */
export function headingNote(accounts: Account[], tab: AgentTab): string {
  if (tab === 'keys') return `${accounts.length} saved`
  return `${accounts.filter((account) => account.info?.signedIn).length} signed in`
}

export { shortPath }

/** The status of a login. A check that has not come yet says nothing wrong. */
export function statusOf(account: Account): { text: string; connected: boolean } {
  if (account.info === null) return { text: 'Not checked yet', connected: false }
  return account.info.signedIn ? { text: 'Connected', connected: true } : { text: 'Not signed in', connected: false }
}

/**
 * Whether the user set an account as the one that new tasks start on. `null`: it cannot be, like a key, which costs money,
 * or a login that is not signed in, or the engine is older and knows no such setting.
 */
export function startsHere(settings: Settings | null, { id, kind, info }: Account): boolean | null {
  if (kind !== 'login' || !settings || settings.startsOn === undefined) return null
  return settings.startsOn === id || (info?.signedIn ? false : null)
}

/** The second line of an account: the email of a login, or which API and the end of a key. */
export function secondLine(account: Account): string {
  if (account.kind === 'key') {
    const api = `${FAMILY_NAMES[account.family]} API`
    return account.keyHint ? `${api}, ends in ${account.keyHint}` : api
  }
  if (account.info?.email) return account.info.email
  if (account.info?.signedIn !== false) return ''
  // Antigravity has a folder of its own only on Windows, where Vecdo keeps a sign-in of its own, apart from the user's agy.
  return account.family === 'antigravity' && account.home
    ? 'Sign in once in Vecdo, which keeps its own Antigravity sign-in here'
    : 'Sign in again to use it'
}

/** The titles of the tasks that have an account now, also where it only waits, like "Upgrade Next.js and Coupon codes". */
export function workingOn(account: Account, chats: Chat[]): string {
  const titles = chats
    .filter(
      ({ status, lastTurn }) => (status === 'running' || status === 'waiting') && lastTurn?.accountId === account.id,
    )
    .map((chat) => chat.title)
  if (titles.length === 0) return 'None'
  return titles.length === 1 ? (titles[0] ?? '') : `${titles.slice(0, -1).join(', ')} and ${titles.at(-1)}`
}

/** Settings / Detail: one fact of an opened account. */
export interface Detail {
  label: string
  value: string
  /** A path, in Geist Mono. */
  code?: boolean
  /** The budget of a key, which the user can change right there. */
  budget?: boolean
}

/** Settings / Account details: a few facts about an account. */
export function detailsOf(
  account: Account,
  chats: Chat[],
  { macOS, home }: { macOS: boolean; home: string | null },
  now = Date.now(),
): Detail[] {
  const agent = AGENT_NAMES[account.family]
  const working = { label: 'Tasks now', value: workingOn(account, chats) }
  if (account.kind === 'key') {
    return [
      { label: 'Runs with', value: agent },
      { label: 'Kept in', value: macOS ? 'The Keychain on this Mac' : theKeychain().replace(/^t/, 'T') },
      ...budgetDetails(account, now),
      working,
    ]
  }
  const models = account.info?.models.length ?? 0
  return [
    { label: 'Signs in with', value: `${agent}, in your browser` },
    account.home
      ? { label: 'Its own folder', value: shortPath(account.home, home), code: true }
      : { label: 'Its folder', value: `The usual one of ${agent}` },
    ...(models > 0 ? [{ label: 'Models', value: `${models} with this plan` }] : []),
    working,
  ]
}

/** What a key has spent, and its budget. */
function budgetDetails({ budget, spent }: Account, now: number): Detail[] {
  const was = dollars(Math.round(spent * 100) / 100)
  if (budget === null)
    return [
      { label: 'Spent this month', value: was },
      { label: 'Monthly budget', value: 'None: each task asks before it spends', budget: true },
    ]
  return [
    { label: 'Spent this month', value: `${was} of ${dollars(budget)}. It starts again on ${nextMonth(now)}` },
    { label: 'Monthly budget', value: dollars(budget), budget: true },
  ]
}

/** The models that the logins of an agent offer, each once, the default of the CLI first. */
export function modelsOf(accounts: Account[], family: Family): Model[] {
  const seen = new Map<string, Model>()
  for (const account of accounts) {
    if (account.family !== family || account.kind !== 'login') continue
    for (const model of account.info?.models ?? []) if (!seen.has(model.id)) seen.set(model.id, model)
  }
  return [...seen.values()].sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
}

/** Like "Opus 5.5, high", or "Codex default" when the CLI chooses. */
export function defaultLabel(settings: Settings, family: Family, models: Model[], withEffort: boolean): string {
  const chosen = settings.defaults[family]
  if (!chosen) return `${FAMILY_NAMES[family]} default`
  const name = models.find((model) => model.id === chosen.model)?.name ?? chosen.model
  return withEffort && chosen.effort ? `${name}, ${chosen.effort}` : name
}

/** The effort of "Effort", with a capital, like "High", or the default of the model. */
export function effortLabel(settings: Settings, family: Family): string {
  const effort = settings.defaults[family]?.effort
  return effort ? `${effort.charAt(0).toUpperCase()}${effort.slice(1)}` : 'Model default'
}

/** "Who reviews": the agent that did the work, or an account and its model, like "Codex Work, GPT-5.5". */
export function reviewerLabel(settings: Settings, accounts: Account[]): string {
  const { reviewer } = settings
  if (!reviewer) return 'The agent that did the work'
  const account = accounts.find(({ id }) => id === reviewer.accountId)
  if (!account) return 'An account that was removed'
  const model = account.info?.models.find(({ id }) => id === reviewer.model)?.name ?? reviewer.model
  return `${FAMILY_NAMES[account.family]} ${account.label}, ${model}`
}

/** The accounts that can review, with their models: logins that are signed in. A key would cost money. */
export function reviewerChoices(accounts: Account[]): { account: Account; models: Model[] }[] {
  return accounts
    .filter((account) => account.kind === 'login' && account.info?.signedIn && account.info.models.length > 0)
    .map((account) => ({ account, models: account.info?.models ?? [] }))
}

/** What "Go on with what the agent recommends after" offers, in minutes. `null`: a question waits for the user. */
export const ANSWER_AFTER = [null, 5, 15, 30, 60] as const

/** Like "15 minutes", or "Never". */
export const answerAfterLabel = (minutes: number | null) =>
  minutes === null ? 'Never' : minutes === 1 ? '1 minute' : `${minutes} minutes`

/** "Model for new tasks" without the agent's own entry, so that the CLI chooses again. */
export function withoutDefault(settings: Settings, family: Family): Settings['defaults'] {
  const { [family]: _gone, ...rest } = settings.defaults
  return rest
}

/**
 * The switch for the telemetry of Claude Code, with what goes with it, which the user reads before they turn it off.
 * `null`: the engine is older and turns nothing off. Where Vecdo itself was started without that telemetry, the switch
 * never says that it is sent (`Agent.telemetryOff`), and with nothing left that it changes, it cannot be pressed.
 */
export function telemetryRow(
  { claudeTelemetry }: Pick<Settings, 'claudeTelemetry'>,
  agent: Pick<Agent, 'telemetryOff'> | null,
): { on: boolean; fixed: boolean; detail: string } | null {
  if (claudeTelemetry === undefined) return null
  const { metrics = null, errors = null } = agent?.telemetryOff ?? {}
  if (metrics && errors) {
    const started = `Off, because Vecdo was started with ${metrics} and ${errors}, which it leaves as they are.`
    return { on: false, fixed: true, detail: `${started} ${WITHOUT_METRICS}` }
  }
  const part = metrics
    ? `Now only error reports, because Vecdo was started with ${metrics}.`
    : errors
      ? `Now only usage metrics, because Vecdo was started with ${errors}.`
      : null
  const sent = claudeTelemetry
    ? (part ?? 'Claude Code sends them to Anthropic by itself.')
    : 'Claude Code sends none of them to Anthropic.'
  const begins = 'An agent that works now follows a change from its next turn.'
  const without = metrics && claudeTelemetry ? WITHOUT_METRICS : WITHOUT_TELEMETRY
  return { on: claudeTelemetry, fixed: false, detail: `${sent} ${without} ${begins}` }
}

/** A command line as its words, like a shell splits it: spaces apart, quotes keep spaces in a word. */
export function splitCommand(line: string): string[] {
  const words: string[] = []
  let word = ''
  let quote: string | null = null
  let started = false
  for (const letter of line.trim()) {
    if (quote) {
      if (letter === quote) quote = null
      else word += letter
    } else if (letter === '"' || letter === "'") {
      quote = letter
      started = true
    } else if (/\s/.test(letter)) {
      if (started || word) words.push(word)
      word = ''
      started = false
    } else word += letter
  }
  if (started || word) words.push(word)
  return words
}

/** A header like "Authorization: Bearer abc" as its name and value, `null` when it does not look like one. */
export function headerOf(line: string): [string, string] | null {
  const [, name, value] = /^([\w-]+):\s*(.+)$/.exec(line.trim()) ?? []
  return name && value ? [name, value] : null
}

/** What a server says next to its name, and whether it is connected. */
export function serverStatus(server: McpServer): { text: string; tone: 'done' | 'waiting' | 'off' } {
  if (server.signingIn) return { text: 'Signing in…', tone: 'waiting' }
  switch (server.status) {
    case 'connected':
      return { text: 'Connected', tone: 'done' }
    case 'login':
      return { text: 'Sign in needed', tone: 'off' }
    case 'waiting':
      // Nothing connects to it until then, like after a start of Vecdo or once it closed the connection itself.
      return { text: 'Connects when an agent needs it', tone: 'off' }
    case 'failed':
      return { text: 'Not connected', tone: 'off' }
    case 'direct':
      return directStatus(server.logins)
  }
}

/**
 * A server that the CLIs connect to themselves, like Figma: how many of the logins that can are signed in to it, like
 * "1 of 6 accounts". Amber while some are not, so that it is seen before an agent needs it.
 */
export function directStatus(logins: McpLogin[]): { text: string; tone: 'done' | 'waiting' | 'off' } {
  const able = logins.filter(({ state }) => state !== 'unsupported')
  if (able.length === 0) return { text: 'Through Claude Code and Codex', tone: 'off' }
  if (able.some(({ state }) => state === 'signingIn')) return { text: 'Signing in…', tone: 'waiting' }
  if (able.every(({ state }) => state === 'unknown')) return { text: 'Not checked yet', tone: 'off' }
  const signedIn = able.filter(({ state }) => state === 'signedIn').length
  return {
    text:
      able.length === 1 ? (signedIn === 1 ? 'Signed in' : 'Not signed in') : `${signedIn} of ${able.length} accounts`,
    tone: signedIn === able.length ? 'done' : 'waiting',
  }
}

/** What a login's CLI says of its own sign-in to a server like Figma, like "Signed in · checked 2m ago". */
export function signInText({ state, checkedAt }: McpLogin, server: string, now = Date.now()): string {
  const checked =
    checkedAt === null ? '' : now - checkedAt < 60_000 ? ' · checked just now' : ` · checked ${ago(checkedAt, now)} ago`
  switch (state) {
    case 'signedIn':
      return `Signed in${checked}`
    case 'signedOut':
      return `Not signed in${checked}`
    case 'unknown':
      return 'Not checked yet'
    case 'signingIn':
      return 'Waiting for the browser…'
    case 'unsupported':
      return `${server} does not let it in`
  }
}

/**
 * Whether a server elsewhere may have a sign-in to do again. One on this computer, like the Figma app's, has none unless
 * it asks for one.
 */
export const hasSignIn = ({ url, status }: McpServer) =>
  url !== null && (status === 'login' || !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(url))

/**
 * Which of Gmail and Google Calendar can be added still, and the one that is here already, whose client of the user's own
 * serves the other too.
 */
export function googleLeft(servers: McpServer[]): { left: GoogleServer[]; here: McpServer | null } {
  const isHere = (google: GoogleServer) => servers.some(({ url }) => googleServerAt(url, [google]))
  return {
    left: GOOGLE_SERVERS.filter((google) => !isHere(google)),
    here: servers.find(({ url }) => googleServerAt(url, GOOGLE_SERVERS)) ?? null,
  }
}

/** A name for a new server that no other has, like "gmail" or "gmail-2". */
export function freeName(name: string, servers: Pick<McpServer, 'name'>[]): string {
  const taken = new Set(servers.map((server) => server.name))
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${name}-${n}`
    if (!taken.has(free)) return free
  }
}

/**
 * What the CLI of a login said when its sign-in to a server like Figma failed, like "Couldn't complete authentication",
 * while it is not signed in. `null` when there is nothing to say.
 */
export const signInProblem = (login: McpLogin, cli: string): string | null =>
  login.error && login.state !== 'signedIn' && login.state !== 'signingIn' ? `${cli} said: ${login.error}` : null

/** The logins of a server like Figma that are not signed in yet, which "Sign in the missing" signs in. */
export const missingLogins = (logins: McpLogin[]) =>
  logins.filter(({ state }) => state === 'signedOut' || state === 'unknown')

/** Like "5 tools, 2 ask first", or with full permission, when none asks, "5 tools, 2 may change something". */
export function toolsNote(server: McpServer, fullPermission = false): string {
  const count = server.tools.length
  const asking = server.tools.filter((tool) => tool.asks).length
  const tools = count === 1 ? '1 tool' : `${count} tools`
  if (asking === 0) return tools
  const what = fullPermission ? 'may change something' : 'ask first'
  return `${tools}, ${asking === count && count > 1 ? 'all' : asking} ${what}`
}

/**
 * Where a server of another agent comes from and what it is, like "In Claude Code and Codex, for ~/shop · npx
 * chrome-devtools-mcp" or "In Codex · mcp.render.com, with Authorization".
 */
export function foundDetail(server: FoundMcpServer, home: string | null): string {
  const from = `In ${server.from.join(' and ')}${server.project ? `, for ${shortPath(server.project, home)}` : ''}`
  const what = server.command
    ? server.command.map((word) => shortPath(word, home)).join(' ')
    : (() => {
        const url = new URL(server.url ?? 'http://unknown')
        return `${url.host}${server.headers.length > 0 ? `, with ${server.headers.join(', ')}` : ''}`
      })()
  return `${from} · ${what}`
}

/** The name of a tool as the server calls it, without the name of the server that agents see in front of it. */
export const toolName = (server: McpServer, name: string) =>
  name.startsWith(`${server.name}__`) ? name.slice(server.name.length + 2) : name

/** A day like "19 Aug", for when a skill was added or updated. */
const shortDay = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/**
 * Where a skill comes from, in a few words: "Built-in", "Claude Code", "github.com/vercel/ai · updated 19 Aug",
 * "Folder ~/Design/skills · linked", "From release.skill" or "Written in Vecdo · 10 Dec". `null` when nothing says it.
 */
export function skillSource(skill: Skill): string | null {
  if (skill.scope === 'builtin') return 'Built-in'
  if (skill.scope === 'agent') return skill.from ? skill.from.charAt(0).toUpperCase() + skill.from.slice(1) : null
  const origin = skill.origin
  if (!origin) return skill.scope === 'project' ? 'In the repository' : null
  switch (origin.kind) {
    case 'git': {
      const when = origin.updatedAt ?? origin.addedAt
      return when ? `${origin.from} · ${origin.updatedAt ? 'updated' : 'added'} ${shortDay(when)}` : origin.from
    }
    case 'folder':
      return `Folder ${origin.from} · linked`
    case 'file':
      return `From ${origin.from}`
    case 'written':
      return origin.from === 'Vecdo'
        ? `Written in Vecdo${origin.addedAt ? ` · ${shortDay(origin.addedAt)}` : ''}`
        : `Written by ${origin.from}`
  }
}

/** A group of skills of Skills and MCP: Vecdo's own, the user's, those of other agents, and those of each project. */
export interface SkillGroup {
  key: string
  title: string
  note: string
  skills: Skill[]
}

/** The skills in their groups, in the order of the page, each group by name. */
export function skillGroups(
  skills: { project: string | null; skill: Skill }[],
  userFolder = '~/.agents/skills',
): SkillGroup[] {
  const of = (scope: Skill['scope']) => skills.filter(({ skill }) => skill.scope === scope).map(({ skill }) => skill)
  const projects = [
    ...new Set(skills.flatMap(({ project, skill }) => (skill.scope === 'project' && project ? [project] : []))),
  ]
  const mine = of('user')
  return [
    { key: 'builtin', title: 'Vecdo’s own', note: '', skills: of('builtin') },
    { key: 'user', title: 'Yours, for every project', note: `${userFolder} · ${mine.length}`, skills: mine },
    { key: 'agent', title: 'From your other agents', note: 'they come along by themselves', skills: of('agent') },
    ...projects.map((project) => ({
      key: `project:${project}`,
      title: project,
      note: '.agents/skills of the repository',
      skills: skills
        .filter((each) => each.project === project && each.skill.scope === 'project')
        .map(({ skill }) => skill),
    })),
  ].filter(({ skills: list }) => list.length > 0)
}

/** Whether a skill fits the words of the search: its name, what it is for, or where it comes from. */
export function skillFits(skill: Skill, words: string): boolean {
  const wanted = words.trim().toLowerCase()
  if (!wanted) return true
  return [skill.name, skill.description, skillSource(skill) ?? ''].some((text) => text.toLowerCase().includes(wanted))
}

/**
 * A skill of the list by its name, like one that an agent used, also a skill of a plugin like "figma:figma-use" by the
 * name after the plugin. `null` when the list does not have it.
 */
export function findSkill(skills: { skill: Skill }[], name: string): Skill | null {
  const own = name.includes(':') ? name.slice(name.lastIndexOf(':') + 1) : name
  return (
    skills.find(({ skill }) => skill.name === name)?.skill ??
    skills.find(({ skill }) => skill.name === own)?.skill ??
    null
  )
}
