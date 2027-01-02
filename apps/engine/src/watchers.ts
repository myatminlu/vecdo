import { existsSync, type FSWatcher, watch } from 'node:fs'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import type { CallToolResult } from '@modelcontextprotocol/server'
import { type AutomationTrigger, type News, RequestError } from '@vecdo/protocol'
import { cleanEnv } from './agent-process.ts'
import { NO_GITHUB_CLI, NOT_SIGNED_IN } from './github.ts'
import { gitEnv, gitProgram, program, unguardedGit } from './guard.ts'
import { type McpServers, ToolFailed } from './mcp-servers.ts'
import { execFile } from './processes.ts'
import type { WatchState } from './schema.ts'

// Watchers: what starts automations that wait for something to happen, as the owner decided on 2026-12-09 (1B). The
// engine looks itself, every 15 minutes while the computer is awake, without an agent and so without using a plan: in
// GitHub through its CLI, which has the sign-in, with ETags, so that a look that finds nothing costs nothing of its
// limit, and in folders through the events of the system. A run starts only when there is something new, with all of it.

const exec = promisify(execFile)

/** How often a watcher looks. */
export const WATCH_MS = 15 * 60_000
/** How many runs a watcher starts in a day at most (1B). What it finds after that waits for the next day. */
export const RUNS_A_DAY = 10
/** How many keys of what was seen are kept, the newest. */
const SEEN = 500
/** How many changed files one look gives at most. */
const FILES = 50
/** How long GitHub may take to answer one look. */
const GITHUB_MS = 30_000
/** Folders whose changes are no news: those of git, of packages, of the notes of Vecdo, and of the Finder. */
const IGNORED = /(^|[/\\])(\.git|node_modules|\.context|\.DS_Store)([/\\]|$)/

/** What a look found: all news that waits for a run, and what the watcher knows for the next look. */
export interface Look {
  news: News[]
  state: WatchState
}

export const EMPTY: WatchState = { checkedAt: 0, seen: [], etags: {}, waiting: [] }

/**
 * Adds what a look found to what waits. The first look of a watcher only notes what is there already, so that only
 * what comes after it is news. `found` is `null` when nothing changed since the last look.
 */
export function noted(
  state: WatchState | null,
  found: News[] | null,
  now: number,
  etags: Record<string, string>,
): Look {
  if (!state)
    return { news: [], state: { checkedAt: now, seen: (found ?? []).map(({ key }) => key), etags, waiting: [] } }
  if (found === null) return { news: state.waiting, state: { ...state, checkedAt: now, etags } }
  const seen = new Set(state.seen)
  const fresh = found.filter(({ key }) => !seen.has(key))
  const waiting = [...state.waiting, ...fresh.filter(({ key }) => !state.waiting.some((other) => other.key === key))]
  const keys = [...state.seen, ...fresh.map(({ key }) => key)].slice(-SEEN)
  return { news: waiting, state: { checkedAt: now, seen: keys, etags, waiting } }
}

/** What git says of a folder, nothing where it does not. */
async function gitSays(path: string, ...args: string[]): Promise<string> {
  try {
    return (await exec(gitProgram(), [...unguardedGit(path), ...args], { env: gitEnv() })).stdout.trim()
  } catch {
    return ''
  }
}

/** The repository of a folder on GitHub, like "octo/shop-web", from its remote origin. */
export async function githubRepository(path: string): Promise<string> {
  if (!existsSync(path)) throw new RequestError('invalid', `${path} is not there any more`)
  // As written in the settings of the repository, before an `insteadOf` of the user points it elsewhere.
  const url = await gitSays(path, 'config', '--get', 'remote.origin.url')
  const found = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)
  if (!found?.[1]) {
    throw new RequestError(
      'invalid',
      `${path} has no repository on GitHub as its origin, which a watcher of GitHub needs`,
    )
  }
  return found[1]
}

/** The main branch of a folder, as origin says it, else "main". */
async function mainBranch(path: string): Promise<string> {
  const head = await gitSays(path, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD')
  return head.startsWith('refs/remotes/origin/') ? head.slice('refs/remotes/origin/'.length) : 'main'
}

type GithubTrigger = Extract<AutomationTrigger, { kind: 'github' }>

/** Looks in GitHub through its CLI, which has the sign-in. Vecdo never sees its token. */
export class GithubWatcher {
  readonly #command: string[]

  /** `command`: the fake of a test. Else gh as it is at each look, since Vecdo may get it only later (own-gh.ts). */
  constructor(command: string[] = []) {
    this.#command = command
  }

  /** What is new in the repository of `path` for this trigger since the last look. */
  async look(trigger: GithubTrigger, path: string, state: WatchState | null, now: number): Promise<Look> {
    const repository = await githubRepository(path)
    const query = (words: string) => `search/issues?per_page=30&q=${encodeURIComponent(`${words} repo:${repository}`)}`
    const branch = trigger.branch ?? (await mainBranch(path))
    const address = {
      checkFailed: `repos/${repository}/actions/runs?status=failure&per_page=20&branch=${encodeURIComponent(branch)}`,
      reviewRequested: query('is:pr is:open review-requested:@me'),
      myPullRequests: query('is:pr is:open author:@me'),
      issueLabeled: `repos/${repository}/issues?state=open&per_page=30&labels=${encodeURIComponent(trigger.label ?? '')}`,
      issueOpened: `repos/${repository}/issues?state=open&per_page=30&sort=created&direction=desc`,
    }[trigger.event]
    const etags = state?.etags ?? {}
    const answer = await this.#get(address, etags[address] ?? null)
    const kept = answer.etag ? { [address]: answer.etag } : {}
    if (answer.body === null) return noted(state, null, now, kept)
    return noted(state, newsOf(trigger, branch, answer.body), now, kept)
  }

  /** One answer of the API of GitHub, `body: null` when it has not changed since the ETag. */
  async #get(address: string, etag: string | null): Promise<{ body: unknown; etag: string | null }> {
    const [cli = program('gh'), ...first] = this.#command
    const args = [...first, 'api', '-i', ...(etag ? ['-H', `If-None-Match: ${etag}`] : []), address]
    const options = {
      env: cleanEnv({ GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }),
      timeout: GITHUB_MS,
      maxBuffer: 20_000_000,
    }
    // The CLI ends with an error for "304 Not Modified", which is what it says when nothing changed.
    const output = await exec(cli, args, options).then(
      ({ stdout }) => stdout,
      (error: { code?: string; stdout?: string; stderr?: string }) => {
        if (error.code === 'ENOENT') throw new RequestError('not_found', NO_GITHUB_CLI)
        if (/^HTTP\/[\d.]+ 304/.test(error.stdout ?? '')) return error.stdout ?? ''
        const said = (error.stderr ?? '').trim()
        if (/auth login|not logged|authentication|HTTP 401/i.test(said))
          throw new RequestError('unauthorized', NOT_SIGNED_IN)
        throw new Error(`GitHub did not answer: ${said.split('\n')[0] || 'no reason'}`)
      },
    )
    const [head = '', ...rest] = output.split(/\r?\n\r?\n/)
    const tag = /^etag:\s*(.+)$/im.exec(head)?.[1]?.trim() ?? null
    if (/^HTTP\/[\d.]+ 304/.test(head)) return { body: null, etag: tag ?? etag }
    return { body: JSON.parse(rest.join('\n\n') || 'null'), etag: tag }
  }
}

/** What GitHub answered, as news. */
function newsOf(trigger: GithubTrigger, branch: string, body: unknown): News[] {
  const field = (item: unknown, name: string) => (item as Record<string, unknown> | null)?.[name]
  const text = (item: unknown, name: string) => String(field(item, name) ?? '')
  const time = (item: unknown, name: string) => Date.parse(text(item, name)) || 0
  if (trigger.event === 'checkFailed') {
    const runs = field(body, 'workflow_runs')
    return (Array.isArray(runs) ? runs : []).map((run) => ({
      key: `run:${text(run, 'id')}`,
      title: `${text(run, 'name')} failed on ${branch}: ${text(run, 'display_title')}`,
      url: text(run, 'html_url') || null,
      at: time(run, 'created_at'),
    }))
  }
  const items = trigger.event === 'reviewRequested' || trigger.event === 'myPullRequests' ? field(body, 'items') : body
  return (Array.isArray(items) ? items : [])
    .filter(
      (item) =>
        trigger.event === 'reviewRequested' || trigger.event === 'myPullRequests' || !field(item, 'pull_request'),
    )
    .map((item) => {
      const number = text(item, 'number')
      // A pull request of the user is news each time it changes, the others once.
      const key = trigger.event === 'myPullRequests' ? `pr:${number}:${text(item, 'updated_at')}` : `#${number}`
      return {
        key,
        title: `#${number} ${text(item, 'title')}`,
        url: text(item, 'html_url') || null,
        at: time(item, trigger.event === 'issueOpened' ? 'created_at' : 'updated_at'),
      }
    })
}

/**
 * Watches folders through the events of the system (FSEvents on macOS, inotify on Linux) while their automations are
 * on, and keeps which files changed until the next look.
 */
export class FolderWatcher {
  readonly #watching = new Map<string, { path: string; watcher: FSWatcher; changed: Map<string, number> }>()

  /** Watches the folder of each automation in `wanted` by its id, and stops watching the others. */
  sync(wanted: Map<string, string>): void {
    for (const [id, watching] of this.#watching) {
      if (wanted.get(id) === watching.path) continue
      watching.watcher.close()
      this.#watching.delete(id)
    }
    for (const [id, path] of wanted) {
      if (this.#watching.has(id)) continue
      const changed = new Map<string, number>()
      try {
        const own = basename(path)
        const watcher = watch(path, { recursive: true }, (_event, file) => {
          const name = file?.toString()
          if (!name || IGNORED.test(name)) return
          // An event of the folder itself, like its making that the system tells late, comes with the name of the folder.
          if (name === own && !existsSync(join(path, name))) return
          changed.set(name, Date.now())
        })
        watcher.on('error', () => {
          watcher.close()
          this.#watching.delete(id)
        })
        this.#watching.set(id, { path, watcher, changed })
      } catch (error) {
        console.error(`The folder ${path} cannot be watched`, error)
      }
    }
  }

  /** The files that changed in the folder of an automation since its last look. */
  look(id: string, path: string, state: WatchState | null, now: number): Look {
    const watching = this.#watching.get(id)
    if (!watching) throw new RequestError('not_found', `${path} cannot be watched: it is not there`)
    const files = [...watching.changed].toSorted(([, a], [, b]) => b - a)
    watching.changed.clear()
    // A file is news again each time it changes, so what was seen does not count here, only what waits.
    const before = state ?? EMPTY
    const changed = new Set(files.map(([file]) => file))
    const waiting = [
      ...files.map(([file, at]) => ({ key: file, title: file, url: null, at })),
      ...before.waiting.filter(({ key }) => !changed.has(key)),
    ].slice(0, FILES)
    return { news: waiting, state: { ...before, checkedAt: now, waiting } }
  }

  close(): void {
    for (const { watcher } of this.#watching.values()) watcher.close()
    this.#watching.clear()
  }
}

type ServiceTrigger = Extract<AutomationTrigger, { kind: 'service' }>

/** How a watcher asks a service: one tool of its MCP server that only reads, its arguments, and the news in its answer. */
interface Preset {
  tool: string
  /** Whether the first look only notes what is there. Not for events of a calendar, which are news until they start. */
  baseline?: false
  args: (where: string | null, now: number) => Record<string, unknown>
  news: (answer: unknown, now: number) => News[]
}

/** A local time without an offset, like "2026-12-10T09:30:00", as Google Calendar's tool wants it. */
function localTime(at: number): string {
  const date = new Date(at)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:00`
}

const field = (item: unknown, name: string): unknown => (item as Record<string, unknown> | null)?.[name]
const words = (item: unknown, name: string) => {
  const value = field(item, name)
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}
const listIn = (answer: unknown, ...names: string[]): unknown[] => {
  for (const name of names) {
    const value = field(answer, name)
    if (Array.isArray(value)) return value
  }
  return Array.isArray(answer) ? answer : []
}

/**
 * What each event asks, as the research of 2026-12-10 found the official servers: Sentry's `search_issues`, Linear's
 * `list_issues`, Gmail's `search_threads` and Google Calendar's `list_events`, which all only read.
 */
const PRESETS: Record<ServiceTrigger['event'], Preset> = {
  sentryNewIssue: {
    tool: 'search_issues',
    args: (where) => {
      const [organizationSlug, projectSlugOrId] = (where ?? '').split('/')
      return {
        ...(organizationSlug ? { organizationSlug } : {}),
        ...(projectSlugOrId ? { projectSlugOrId } : {}),
        ...{ query: 'is:unresolved', sort: 'new', period: '24h', limit: 25 },
      }
    },
    news: (answer) =>
      listIn(answer, 'issues').map((issue) => ({
        key: words(issue, 'shortId') || words(issue, 'id'),
        title: `${words(issue, 'shortId')} ${words(issue, 'title')}`.trim(),
        url: words(issue, 'url') || words(issue, 'permalink') || null,
        at: Date.parse(words(issue, 'firstSeen')) || 0,
      })),
  },
  linearAssigned: {
    tool: 'list_issues',
    args: (where) => ({ assignee: 'me', orderBy: 'createdAt', limit: 50, ...(where ? { team: where } : {}) }),
    news: (answer) => linearIssues(answer),
  },
  linearLabeled: {
    tool: 'list_issues',
    args: (where) => ({ label: where ?? '', orderBy: 'createdAt', limit: 50 }),
    news: (answer) => linearIssues(answer),
  },
  gmailNewMail: {
    tool: 'search_threads',
    // Of each thread only its newest message, with who sent it and its subject, but never what it says.
    args: (where) => ({
      query: `${where ? `(${where})` : 'in:inbox'} newer_than:2d`,
      ...{ pageSize: 50, view: 'THREAD_VIEW_SUMMARY' },
    }),
    news: (answer) =>
      listIn(answer, 'threads').flatMap((thread) => {
        const last = listIn(thread, 'messages').at(-1)
        // What the user sent is no new mail, like their answer in a thread, unless they sent it to themselves.
        const labels = listIn(field(last, 'labelIds'))
        if (labels.includes('SENT') && !labels.includes('INBOX')) return []
        return [
          {
            // A new message in a thread that was seen is news too.
            key: words(last, 'id') || words(thread, 'id'),
            title: `${words(last, 'sender')}: ${words(last, 'subject')}`.replace(/^: /, ''),
            url: words(thread, 'viewUrl') || words(last, 'viewUrl') || null,
            at: Date.parse(words(last, 'date')) || 0,
          },
        ]
      }),
  },
  calendarSoon: {
    tool: 'list_events',
    baseline: false,
    // Each look is 15 minutes after the one before, so an event is found 30 to 45 minutes before it starts.
    // The times are those of this computer, which Google would else read in the time zone of the calendar.
    args: (_where, now) => ({
      ...{ startTime: localTime(now), endTime: localTime(now + 45 * 60_000), orderBy: 'startTime' },
      timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
    news: (answer, now) =>
      listIn(answer, 'events')
        .filter((event) => words(event, 'status') !== 'cancelled')
        .flatMap((event) => {
          const start = field(event, 'start')
          const at = Date.parse(words(start, 'dateTime') || words(start, 'date')) || 0
          // An event of the whole day, or one that has started, needs no brief.
          if (!words(start, 'dateTime') || at < now) return []
          return [
            {
              key: `${words(event, 'id')}@${at}`,
              title: words(event, 'summary') || 'An event',
              url: words(event, 'htmlLink') || null,
              at,
            },
          ]
        }),
  },
}

/** The issues in an answer of Linear, whose form its documents do not say: each with an identifier or id, and a title. */
function linearIssues(answer: unknown): News[] {
  return listIn(answer, 'issues', 'nodes', 'data').flatMap((issue) => {
    const key = words(issue, 'identifier') || words(issue, 'id')
    if (!key) return []
    const title = words(issue, 'title')
    return [
      {
        key,
        title: `${words(issue, 'identifier')} ${title}`.trim(),
        url: words(issue, 'url') || null,
        at: Date.parse(words(issue, 'createdAt')) || 0,
      },
    ]
  })
}

/**
 * What a tool answered: its structured content, or the JSON of its text. An answer that cannot be read is told without
 * its words, which can be those of a mail and would stand in the log.
 */
function answerOf(result: CallToolResult, name: string): unknown {
  const text = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
  if (result.isError) throw new Error(`${name} answered with an error: ${text.slice(0, 300)}`)
  if (result.structuredContent) return result.structuredContent
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${name} answered with a text that Vecdo cannot read, of ${text.length} letters`)
  }
}

/**
 * Asks services through their MCP servers of Settings › MCP and skills, with the sign-in that the engine keeps for them,
 * and only with tools that read: one that says it may change something is never called.
 */
export class ServiceWatcher {
  readonly #servers: Pick<McpServers, 'call' | 'tools'>
  readonly #nameOf: (id: string) => string | null

  constructor(servers: Pick<McpServers, 'call' | 'tools'>, nameOf: (id: string) => string | null) {
    this.#servers = servers
    this.#nameOf = nameOf
  }

  async look(trigger: ServiceTrigger, state: WatchState | null, now: number): Promise<Look> {
    const name = this.#nameOf(trigger.serverId)
    if (!name) throw new RequestError('not_found', 'Its MCP server was removed in Settings › MCP and skills')
    const preset = PRESETS[trigger.event]
    const listed = (await this.#servers.tools()).find(
      ({ id, tool }) => id === trigger.serverId && tool.name === preset.tool,
    )
    if (
      listed &&
      (listed.tool.annotations?.readOnlyHint === false || listed.tool.annotations?.destructiveHint === true)
    ) {
      throw new RequestError(
        'invalid',
        `${preset.tool} of ${name} says that it may change something, so Vecdo does not call it`,
      )
    }
    const result = await this.#servers.call(name, preset.tool, preset.args(trigger.where, now)).catch((error) => {
      // That the user has to sign in again stops its automation, which any other error of the tool does not.
      const { cause } = error instanceof ToolFailed ? error : {}
      throw cause instanceof RequestError && cause.code === 'unauthorized' ? cause : error
    })
    const found = preset.news(answerOf(result, name), now).filter(({ key }) => key)
    return noted(preset.baseline === false ? (state ?? EMPTY) : state, found, now, {})
  }
}
