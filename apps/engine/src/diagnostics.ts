import { existsSync, readFileSync } from 'node:fs'
import { arch, cpus, homedir, release, totalmem, version } from 'node:os'
import { join } from 'node:path'
import { FAMILY_NAMES, type Family, type Turn } from '@vecdo/protocol'
import { codeOf } from './code.ts'
import { windowsGuardState } from './guard.ts'
import type { Adapters } from './runner.ts'
import type { Store } from './store.ts'
import { windowsHelper } from './windows-helper.ts'

// What helps whoever helps the user to find out why something does not work, as one text the user saves and sends, like
// a friend who tries Vecdo on Windows: the versions, the system, the data guard, the agents found, the accounts without
// their names, and the last task with the ends of the logs. It never holds a key, a login, the name or email of an
// account, or another chat, and the home folder is ~.

/** The lines from the end of a log. */
const LOG_LINES = 300
/** What a part of the last task may be long, and the task in all. */
const PART_LENGTH = 2_000
const TASK_LENGTH = 60_000
/** How long the look for an agent may take, like `claude --version`. */
const DETECT_MS = 15_000

export interface DiagnosticsParts {
  store: Store
  adapters: Adapters
  dataDir: string
  /** Secrets that the text must not hold, like the token of the engine. */
  secrets: string[]
}

export async function collectDiagnostics(
  { store, adapters, dataDir, secrets }: DiagnosticsParts,
  client?: string,
): Promise<{ name: string; text: string }> {
  const now = new Date()
  const parts = [
    section('Vecdo', [
      `app: ${client ?? 'not said'}`,
      `engine: ${codeOf()}`,
      `Node.js: ${process.version}`,
      `data: ${dataDir}`,
      `made: ${now.toISOString()}`,
    ]),
    section('System', [
      `${process.platform} ${release()} (${version()}), ${arch()}`,
      `${cpus().length} processors, ${Math.round(totalmem() / 2 ** 30)} GB of memory`,
    ]),
    section('Data guard', await guardLines()),
    section('Agents', await agentLines(adapters)),
    section('Accounts', accountLines(store)),
    section('Projects', projectLines(store)),
    ...lastTask(store, dataDir),
    section('engine.log', tail(join(dataDir, 'engine.log'))),
  ]
  return { name: `vecdo-diagnostics-${now.toISOString().slice(0, 10)}.txt`, text: redacted(parts.join('\n'), secrets) }
}

function section(title: string, lines: string[]): string {
  return [`== ${title}`, ...(lines.length > 0 ? lines : ['(nothing)']), ''].join('\n')
}

/** Which guard this system has: the sandbox of macOS, MXC on Windows with why not, or none. */
async function guardLines(): Promise<string[]> {
  if (process.platform === 'darwin') return ['the sandbox of macOS (sandbox-exec)']
  if (process.platform !== 'win32') return ['none on this system: agents run only in projects with Full access']
  const helper = windowsHelper()
  if (!helper) return ['vecdo-windows.exe was not found, so there is no guard']
  const { ok, said } = await windowsGuardState(helper)
  return [
    `vecdo-windows.exe: ${helper}`,
    ok ? 'Microsoft Execution Containers: yes, agents run in the guard' : 'Microsoft Execution Containers: no',
    ...(said ? [`it said: ${said}`] : []),
  ]
}

/** The CLIs found, with their versions, as the first launch finds them. */
async function agentLines(adapters: Adapters): Promise<string[]> {
  const families = (Object.keys(adapters) as Family[]).filter((family) => family !== 'echo')
  return Promise.all(
    families.map(async (family) => {
      const found = await Promise.race([
        adapters[family].detect?.().catch((error: Error) => ({ problem: error.message })) ?? Promise.resolve(null),
        new Promise<{ problem: string }>((resolve) =>
          setTimeout(() => resolve({ problem: `no answer in ${DETECT_MS / 1000} seconds` }), DETECT_MS).unref(),
        ),
      ])
      const name = FAMILY_NAMES[family]
      if (!found) return `${name}: not found`
      if ('problem' in found) return `${name}: ${found.problem}`
      return `${name}: ${found.path}${found.version ? `, ${found.version}` : ''}`
    }),
  )
}

/** The accounts by their CLI, whether they are signed in and their plan, never their names or emails. */
function accountLines(store: Store): string[] {
  return store.listAccounts().map((account, n) => {
    const login =
      account.kind === 'key' ? 'an API key' : account.home ? 'a login in its own folder' : "the CLI's own login"
    const info = account.info
    const state = info
      ? `${info.signedIn ? 'signed in' : 'not signed in'}${info.plan ? `, ${info.plan}` : ''}`
      : 'not checked'
    return `${n + 1}. ${FAMILY_NAMES[account.family]}: ${login}, ${state}`
  })
}

function projectLines(store: Store): string[] {
  const projects = store.listProjects()
  return [
    `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}, ${projects.filter((project) => project.access === 'full').length} with Full access`,
  ]
}

/** The newest turn of all chats, with what happened in it and the end of its log. */
function lastTask(store: Store, dataDir: string): string[] {
  let last: { turn: Turn; workspaceId: string } | null = null
  for (const chat of store.listChats()) {
    const turn = chat.lastTurn
    if (turn && (!last || turn.createdAt > last.turn.createdAt)) last = { turn, workspaceId: chat.workspaceId }
  }
  if (!last) return [section('Last task', ['no task yet'])]
  const { turn } = last
  const workspace = store.findWorkspace(last.workspaceId)
  const project = workspace ? store.getProject(workspace.projectId) : null
  const account = store.listAccounts({ removed: true }).find(({ id }) => id === turn.accountId)
  // The words of the agent come in many small pieces: one line for the pieces that follow each other.
  const merged: object[] = []
  for (const event of store.readTurn(turn.id)) {
    const before = merged.at(-1) as { type?: string; text?: string } | undefined
    if (event.type === 'text.delta' && before?.type === 'text') before.text += event.text
    else merged.push(event.type === 'text.delta' ? { type: 'text', text: event.text } : event)
  }
  let events = merged
    .map((event) => JSON.stringify(event))
    .map((line) => (line.length > PART_LENGTH ? `${line.slice(0, PART_LENGTH)}…` : line))
  // The end, which says how it went, when it is long.
  while (events.join('\n').length > TASK_LENGTH && events.length > 1) events = events.slice(1)
  return [
    section('Last task', [
      `project: ${project ? `${project.git ? 'with git' : 'without git'}, ${project.access === 'full' ? 'Full access' : 'in the guard'}` : 'gone'}`,
      `agent: ${account ? FAMILY_NAMES[account.family] : 'unknown'}, ${turn.model}`,
      `status: ${turn.status}, started ${new Date(turn.createdAt).toISOString()}${turn.endedAt ? `, ended ${new Date(turn.endedAt).toISOString()}` : ''}`,
      `message: ${turn.text.slice(0, PART_LENGTH)}`,
      ...events,
    ]),
    section('Log of the last task', tail(join(dataDir, 'logs', `${turn.id}.jsonl`))),
  ]
}

function tail(file: string): string[] {
  if (!existsSync(file)) return ['(no file)']
  return readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-LOG_LINES)
}

/** Without the given secrets, keys and tokens of the usual kinds, values of fields named like a secret, and the home folder. */
export function redacted(text: string, secrets: string[]): string {
  let out = text
  for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join('[secret]')
  out = out.split(homedir()).join('~')
  // On Windows a path can come with the other slash, like C:/Users/me.
  out = out.split(homedir().replaceAll('\\', '/')).join('~')
  out = out.replace(
    /("(?:[\w-]*(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|credential)[\w-]*)"\s*:\s*)"[^"]*"/gi,
    '$1"[secret]"',
  )
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/g, '$1 [secret]')
  out = out.replace(
    /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[opsu]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,
    '[secret]',
  )
  return out
}
