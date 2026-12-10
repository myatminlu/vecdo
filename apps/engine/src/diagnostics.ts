import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs'
import { arch, cpus, homedir, release, totalmem, userInfo, version } from 'node:os'
import { join } from 'node:path'
import { type Account, FAMILY_NAMES, type Family, type Turn } from '@vecdo/protocol'
import { codeOf } from './code.ts'
import { windowsGuardState } from './guard.ts'
import { withoutSecrets } from './masking.ts'
import type { Adapters } from './runner.ts'
import type { Store } from './store.ts'
import { windowsHelper } from './windows-helper.ts'

// What helps whoever helps the user to find out why something does not work, as one text the user saves and sends, like
// a friend who tries Vecdo on Windows: the versions, the system, the data guard, the agents found, the accounts without
// their names, and the task the user chose with the ends of the logs. The logs of a CLI hold whatever the agent read
// and ran, like a whole .env file, so of every line only its kind stays whole: each text in it is read as the CLI wrote
// it, without the \ of JSON, has its secrets hidden, and is then cut short. It never holds a key, a password, a login,
// an email address, the name of an account or of the user, and the home folder is ~, however a path writes it.

/** The lines from the end of a log, and how much of its end is read at most. */
const LOG_LINES = 300
const LOG_BYTES = 4 * 2 ** 20
/** What a text in a task or a log may be long, like the words of the agent or what a command printed. */
const TEXT_LENGTH = 300
/** A line of a log that is not JSON, like one of a stack trace. */
const PLAIN_LENGTH = 500
/** One line, and the task or a log in all, of which the end is kept. */
const LINE_LENGTH = 2_000
const PART_LENGTH = 60_000
/** How much of a text is looked at for secrets before it is cut: more than any key is long. */
const LOOK_LENGTH = 8_000
/** A text this long without a space, like base64 of a picture or a signed link, says only its length. */
const BLOB_LENGTH = 200
/** How many items of a list, fields of an object, and how deep. */
const ITEMS = 20
const FIELDS = 50
const DEPTH = 8
/** How long the look for an agent may take, like `claude --version`. */
const DETECT_MS = 15_000

export interface DiagnosticsParts {
  store: Store
  adapters: Adapters
  dataDir: string
  /** Secrets that the text must not hold, like the token of the engine. */
  secrets: string[]
}

export interface DiagnosticsAsk {
  /** The app and its version, which the engine does not know. */
  client?: string
  /** The task whose events and log the file holds, as `lastTaskOf` showed it to the user; `null` for none. */
  turnId?: string | null
}

/** The task that the file would hold, the newest of all chats, so that the user sees it before saving. */
export function lastTaskOf(store: Store): { turnId: string; title: string } | null {
  const turn = newestTurn(store)
  if (!turn) return null
  const title = store.findChat(turn.chatId)?.title.trim() || turn.text.trim().split('\n')[0] || 'A task'
  return { turnId: turn.id, title: title.length > 80 ? `${title.slice(0, 79)}…` : title }
}

export async function collectDiagnostics(
  { store, adapters, dataDir, secrets }: DiagnosticsParts,
  { client, turnId }: DiagnosticsAsk = {},
): Promise<{ name: string; text: string }> {
  const now = new Date()
  const accounts = store.listAccounts({ removed: true })
  // In what the agents and the CLIs said, also the names of the accounts, which are free text.
  const hide = (text: string) => redacted(text, secrets, { accounts })
  const turn = turnId === null ? null : turnId ? (store.findTurn(turnId) ?? null) : newestTurn(store)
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
    section('Accounts', accountLines(accounts)),
    section('Projects', projectLines(store)),
    ...(turn
      ? taskSections(store, dataDir, turn, accounts, hide)
      : [section('Last task', [turnId === null ? 'left out by the user' : turnId ? 'gone' : 'no task yet'])]),
    section('engine.log', logLines(join(dataDir, 'engine.log'), hide)),
  ]
  return { name: `vecdo-diagnostics-${now.toISOString().slice(0, 10)}.txt`, text: redacted(parts.join('\n'), secrets) }
}

function section(title: string, lines: string[]): string {
  return [`== ${title}`, ...(lines.length > 0 ? lines : ['(nothing)']), ''].join('\n')
}

function newestTurn(store: Store): Turn | null {
  let newest: Turn | null = null
  for (const chat of store.listChats()) {
    const turn = chat.lastTurn
    if (turn && (!newest || turn.createdAt > newest.createdAt)) newest = turn
  }
  return newest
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
      if ('problem' in found) return `${name}: ${found.problem.slice(0, PLAIN_LENGTH)}`
      return `${name}: ${found.path}${found.version ? `, ${found.version}` : ''}`
    }),
  )
}

/**
 * The accounts by their CLI, whether they are signed in and their plan, never their names or emails. Removed ones too,
 * as "account 2" in a log is the second of this list.
 */
function accountLines(accounts: Account[]): string[] {
  return accounts.map((account, n) => {
    const login =
      account.kind === 'key' ? 'an API key' : account.home ? 'a login in its own folder' : "the CLI's own login"
    const info = account.info
    const state = info
      ? `${info.signedIn ? 'signed in' : 'not signed in'}${info.plan ? `, ${info.plan}` : ''}`
      : 'not checked'
    return `account ${n + 1}, ${FAMILY_NAMES[account.family]}: ${login}, ${state}${account.removedAt ? ', removed' : ''}`
  })
}

function projectLines(store: Store): string[] {
  const projects = store.listProjects()
  return [
    `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}, ${projects.filter((project) => project.access === 'full').length} with Full access`,
  ]
}

/** A turn with what happened in it and the end of its log. */
function taskSections(store: Store, dataDir: string, turn: Turn, accounts: Account[], hide: Hide): string[] {
  const chat = store.findChat(turn.chatId)
  const workspace = chat ? store.findWorkspace(chat.workspaceId) : undefined
  const project = workspace ? store.getProject(workspace.projectId) : null
  const account = accounts.find(({ id }) => id === turn.accountId)
  // The words of the agent come in many small pieces: one event for the pieces that follow each other.
  const merged: object[] = []
  for (const event of store.readTurn(turn.id)) {
    const before = merged.at(-1) as { type?: string; text?: string } | undefined
    if (event.type === 'text.delta' && before?.type === 'text') before.text += event.text
    else merged.push(event.type === 'text.delta' ? { type: 'text', text: event.text } : event)
  }
  return [
    section('Last task', [
      `project: ${project ? `${project.git ? 'with git' : 'without git'}, ${project.access === 'full' ? 'Full access' : 'in the guard'}` : 'gone'}`,
      `agent: ${account ? FAMILY_NAMES[account.family] : 'unknown'}, ${turn.model}`,
      `status: ${turn.status}, started ${new Date(turn.createdAt).toISOString()}${turn.endedAt ? `, ended ${new Date(turn.endedAt).toISOString()}` : ''}`,
      `message: ${shortened(turn.text, hide)}`,
      ...endOf(merged.map((event) => cut(JSON.stringify(cleaned(event, hide)), LINE_LENGTH))),
    ]),
    section('Log of the task', logLines(join(dataDir, 'logs', `${turn.id}.jsonl`), hide)),
  ]
}

type Hide = (text: string) => string

/** The end of a log, every line without secrets and short. */
function logLines(file: string, hide: Hide): string[] {
  const lines = tailOf(file)
  return lines ? endOf(lines.map((line) => cleanedLine(line, hide))) : ['(no file)']
}

/**
 * A line of a log without secrets and short. Of a line of JSON, like what a CLI says, its numbers and short words stay,
 * like the kind of an event, an exit code and its times, and each text is read without the \ of JSON, hidden and cut.
 */
export function cleanedLine(line: string, hide: Hide): string {
  let value: unknown
  try {
    value = line.startsWith('{') || line.startsWith('[') ? JSON.parse(line) : undefined
  } catch {}
  return value === undefined
    ? shortened(line, hide, PLAIN_LENGTH)
    : cut(JSON.stringify(cleaned(value, hide)), LINE_LENGTH)
}

/** A value of JSON with each text hidden and cut, few items of a list, and the value of a field named like a secret hidden. */
function cleaned(value: unknown, hide: Hide, depth = 0): unknown {
  if (typeof value === 'string') return shortened(value, hide)
  if (value === null || typeof value !== 'object') return value
  if (depth >= DEPTH) return '[…]'
  if (Array.isArray(value)) {
    const items = value.slice(0, ITEMS).map((item) => cleaned(item, hide, depth + 1))
    return value.length > ITEMS ? [...items, `… ${value.length - ITEMS} more`] : items
  }
  const entries = Object.entries(value)
  const kept = entries.slice(0, FIELDS).map(([name, item]) => [
    shortened(name, hide),
    // A number stays, like the tokens of a usage.
    isSecretName(name) && item !== null && (typeof item === 'string' || typeof item === 'object')
      ? '[hidden key]'
      : cleaned(item, hide, depth + 1),
  ])
  return Object.fromEntries(entries.length > FIELDS ? [...kept, ['…', `${entries.length - FIELDS} more`]] : kept)
}

/** A text without its secrets, cut after they are hidden. */
function shortened(text: string, hide: Hide, length = TEXT_LENGTH): string {
  if (text.length > BLOB_LENGTH && !/\s/.test(text.slice(0, BLOB_LENGTH))) return `[${text.length} characters]`
  const hidden = hide(text.slice(0, LOOK_LENGTH))
  return text.length > LOOK_LENGTH ? cut(`${hidden}…`, length) : cut(hidden, length)
}

/** Cut to `length`, without the start of a word that looks like a key, which no rule finds when it is cut. */
function cut(text: string, length: number): string {
  if (text.length <= length) return text
  return `${text.slice(0, length).replace(/[A-Za-z0-9+/=_.-]{12,}$/, '')}…`
}

/** The last lines that fit into a part. */
function endOf(lines: string[]): string[] {
  let length = 0
  let start = lines.length
  for (const line of lines.toReversed()) {
    if (length + line.length + 1 > PART_LENGTH) break
    length += line.length + 1
    start--
  }
  return start > 0 ? [`(${start} lines before)`, ...lines.slice(start)] : lines
}

/** The last lines of a file, of which only the end is read. */
function tailOf(file: string): string[] | null {
  if (!existsSync(file)) return null
  const handle = openSync(file, 'r')
  try {
    const size = fstatSync(handle).size
    const start = Math.max(0, size - LOG_BYTES)
    const buffer = Buffer.alloc(size - start)
    readSync(handle, buffer, 0, buffer.length, start)
    const lines = buffer.toString('utf8').split(/\r?\n/)
    if (start > 0) lines.shift() // the end of a line that began before
    return lines.filter(Boolean).slice(-LOG_LINES)
  } finally {
    closeSync(handle)
  }
}

/** Who a text must not tell of: the home folder, the name of the user on this computer, and the accounts. */
export interface Who {
  home?: string
  user?: string
  accounts?: Pick<Account, 'label' | 'email' | 'info'>[]
}

/**
 * Without the given secrets, passwords, keys and tokens (masking.ts and more), values of fields named like a secret, also
 * in JSON within a text, the names and emails of the accounts as "account 2", email addresses, the people of commits,
 * and the home folder as ~ and the folders of users, whose names are often the names of people.
 */
export function redacted(text: string, secrets: string[], { home = homedir(), user, accounts = [] }: Who = {}): string {
  let out = text
  for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join('[hidden key]')
  out = withoutSecrets(out)
  out = out.replace(SECRET_IN_LINK, '$1[hidden key]')
  out = out.replace(FIELD, (field, slash: string, name: string, between: string) =>
    isSecretName(name) ? `${slash}"${name}${slash}"${between}${slash}"[hidden key]${slash}"` : field,
  )
  for (const [name, n] of namesOf(accounts)) out = out.replace(name, `account ${n}`)
  out = out.replace(PERSON, '$1[person]')
  out = out.replace(EMAIL, '[email]')
  const inHome = homeIn(home)
  if (inHome) out = out.replace(inHome, '~')
  out = out.replace(SHORT_HOME, '~')
  out = out.replace(WINDOWS_USER, '$1[user]').replace(UNIX_USER, '$1[user]')
  const named = userIn(user ?? userName())
  return named ? out.replace(named, '[user]') : out
}

/** What masking.ts leaves in a link, as it may be a word elsewhere: ?key=…, &code=…, &sig=…. */
const SECRET_IN_LINK = /([?&](?:key|code|sig|signature|session|session_?id|sid|auth|pass|pwd)=)([^&#\s"'\\]{4,})/gi

/** A field of JSON in a text, also in JSON within JSON with its \". The name is the second group. */
const FIELD = /(?<!\\)(\\*)"([\w$.-]{1,60})\1"(\s*:\s*)\1"(?:[^"\\\n]|\\.){0,4000}?\1"/g

/** The parts of the names of fields that hold a secret, like accessToken, client_secret, DB_PASSWORD or sessionId. */
const SECRET_IN_NAME =
  /token|secret|password|passwd|passphrase|apikey|accesskey|privatekey|authorization|cookie|credential|sessionid|connectionstring/
const SECRET_NAMES = new Set(['key', 'pass', 'pwd', 'auth', 'sid', 'dsn', 'otp'])
/** The end of a name that only says something about a secret, like apiKeySource, token_type or key_file. */
const ABOUT_A_SECRET = new Set([
  ...['source', 'type', 'kind', 'mode', 'method', 'status', 'state', 'provider', 'helper', 'hint', 'name'],
  ...['count', 'length', 'expires', 'expiry', 'at', 'in', 'ttl', 'file', 'path', 'url', 'uri', 'env', 'set'],
])

/** Whether a field of JSON holds a secret, by its name. */
export function isSecretName(name: string): boolean {
  const parts = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const last = parts.at(-1)
  if (!last || ABOUT_A_SECRET.has(last)) return false
  return SECRET_IN_NAME.test(parts.join('')) || parts.some((part) => SECRET_NAMES.has(part))
}

/** The person of a commit, like "Author: Name <name@example.com>" of git log, or a trailer like Co-authored-by. */
const PERSON = /\b((?:Author|Commit|Committer|Signed-off-by|Co-authored-by|Reviewed-by):\s+)[^<\n\\]*<[^>\n\\]*>/gi

/** Not git@ of a remote, which is no person. */
const EMAIL = /(?<![\w.%+-])(?!git@)[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g

/** Names of accounts that are also words of the file, like a label "Claude", stay. */
const NOT_A_NAME = /^(?:claude|claude code|codex|antigravity|gemini|chatgpt|openai|anthropic|google|echo|vecdo)$/i

/** The patterns of the names of a list of accounts, made once for all the texts of a file. */
const NAMES = new WeakMap<object, [RegExp, number][]>()

/** The labels and emails of the accounts, the longest first, each with the number of its account. */
function namesOf(accounts: Pick<Account, 'label' | 'email' | 'info'>[]): [RegExp, number][] {
  const made = NAMES.get(accounts)
  if (made) return made
  const names: [string, number][] = []
  accounts.forEach((account, n) => {
    for (const name of [account.label, account.email, account.info?.email]) {
      const trimmed = name?.trim()
      if (trimmed && trimmed.length >= 3 && !NOT_A_NAME.test(trimmed)) names.push([trimmed, n + 1])
    }
  })
  const patterns = names
    .sort(([a], [b]) => b.length - a.length)
    .map(([name, n]): [RegExp, number] => [
      new RegExp(`(?<![\\w@.+-])${escaped(name)}(?![\\w@-])`, name.includes('@') ? 'gi' : 'g'),
      n,
    ])
  NAMES.set(accounts, patterns)
  return patterns
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A slash of a path: either one, the \ of JSON, or in a link. */
const SLASH = String.raw`(?:\\\\|\\|/|%5C|%2F)`

/**
 * The home folder as a path writes it: with either slash, with each \ doubled in JSON, like /c/Users of Git Bash, in a
 * link, and in any case. Not a home that is only the root, which every path starts with.
 */
function homeIn(home: string): RegExp | null {
  const parts = home.split(/[\\/]+/).filter(Boolean)
  const drive = /^[A-Za-z]:$/.test(parts[0] ?? '') ? parts.shift() : undefined
  if (parts.length === 0) return null
  const start = drive ? `(?:${drive[0]}(?::|%3A)|/${drive[0]})` : ''
  // Not the start of a longer name, like C:\Users\me2 beside C:\Users\me.
  const names = parts.map((part) => SLASH + escaped(part).replaceAll(' ', '(?: |%20|\\+)'))
  return new RegExp(`${start}${names.join('')}(?![\\w-])`, 'gi')
}

/** The short name that Windows gives a folder in C:\Users with a long name, like C:\Users\FRIEND~1 in TEMP. */
const SHORT_HOME = new RegExp(String.raw`(?:\b[A-Za-z]:|/[A-Za-z])${SLASH}Users${SLASH}[^\\/\s"'~%]{1,8}~\d+`, 'gi')

/** The folder of another user, or of this one in another form: C:\Users\name, /c/Users/name, /Users/name, /home/name. */
const WINDOWS_USER = new RegExp(
  String.raw`(\b[A-Za-z]:${SLASH}Users${SLASH}|(?<![\w.-])/[A-Za-z]/Users/)(?!(?:Public|Default|Default User|All Users|defaultuser0|\[user\])(?=[\\/"'\s%]|$))([^\\/"'\n<>|:*?%]+)`,
  'gi',
)
const UNIX_USER = /((?<![\w.-])\/(?:Users|home)\/)(?!(?:Shared|\[user\])(?=[/"'\s]|$))([^/"'\s<>|:*?]+)/g

/** Names of users that tell nobody's name, and that are words of the file too. */
const NO_PERSON = new Set([
  ...['user', 'users', 'admin', 'administrator', 'root', 'runner', 'runneradmin', 'guest', 'default', 'public'],
  ...['test', 'owner', 'home', 'node', 'ubuntu', 'vscode', 'codespace', 'git', 'docker', 'vecdo'],
])

/** The name of the user on this computer as a word, which is often the name of a person. */
function userIn(name: string): RegExp | null {
  if (name.length < 3 || NO_PERSON.has(name.toLowerCase())) return null
  return new RegExp(`(?<![\\w.-])${escaped(name)}(?![\\w-])`, 'gi')
}

let user: string | undefined

function userName(): string {
  if (user === undefined) {
    try {
      user = userInfo().username
    } catch {
      user = '' // a user without a name, like in some containers
    }
  }
  return user
}
