import { execFile } from 'node:child_process'
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { arch, cpus, homedir, hostname, release, totalmem, userInfo, version } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { type Account, FAMILY_NAMES, type Family, type Turn } from '@vecdo/protocol'
import { codeOf } from './code.ts'
import { gitProgram, windowsGuardState } from './guard.ts'
import { looksLikeCode, withoutSecrets } from './masking.ts'
import type { Adapters } from './runner.ts'
import type { Store } from './store.ts'
import { windowsHelper } from './windows-helper.ts'

// What helps whoever helps the user to find out why something does not work, as one text the user saves and sends, like
// a friend who tries Vecdo on Windows: the versions, the system, the data guard, the agents found, the accounts without
// their names, and the task the user chose with the ends of the logs. The logs of a CLI hold whatever the agent read
// and ran, like a whole .env file, so of every line only its kind stays whole: each text in it is read as the CLI wrote
// it, without the \ of JSON, has its secrets hidden, and is then cut short. It never holds a key, a password, a login,
// an email address, the name of an account, of the user or of this computer, and the home folder is ~, however a path
// writes it.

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
/** How long the look for an agent may take, like `claude --version`, or for the name of the user in git. */
const DETECT_MS = 15_000
const GIT_MS = 5_000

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
  const who: Who = { people: await gitPeople(), computer: hostname() }
  const turn = turnId === null ? null : turnId ? (store.findTurn(turnId) ?? null) : newestTurn(store)
  // In what the agents and the CLIs said, also the names of the accounts, which are free text, and the answers of the
  // user to questions about a secret, which an agent may repeat.
  const answers = turn ? secretAnswers(store.readTurn(turn.id)) : []
  const hide = (text: string) => redacted(text, secrets, { ...who, accounts, answers })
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
      : [section('Last task', [turnId === null ? 'not included' : turnId ? 'gone' : 'no task yet'])]),
    section('engine.log', logLines(join(dataDir, 'engine.log'), hide)),
  ]
  const text = redacted(parts.join('\n'), secrets, who)
  return { name: `vecdo-diagnostics-${now.toISOString().slice(0, 10)}.txt`, text }
}

const run = promisify(execFile)

/** The name of the user in git, which commits show, like in git log or git blame. */
async function gitPeople(): Promise<string[]> {
  try {
    const { stdout } = await run(gitProgram(), ['config', '--global', 'user.name'], {
      timeout: GIT_MS,
      windowsHide: true,
    })
    return stdout.trim() ? [stdout.trim()] : []
  } catch {
    return [] // no git, or no name in it
  }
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

/**
 * A value of JSON with each text hidden and cut, and few items of a list. Under a name like token, cookies or auth every
 * text is secret, but not one whose own name only says something about it, like type; a number only under a name like
 * otp or pin, as the tokens of a usage are counts.
 */
function cleaned(value: unknown, hide: Hide, depth = 0, secret = false): unknown {
  if (typeof value === 'string') return secret ? '[hidden key]' : shortened(value, hide)
  if (value === null || typeof value !== 'object') return value
  if (depth >= DEPTH) return '[…]'
  if (Array.isArray(value)) {
    const items = value.slice(0, ITEMS).map((item) => cleaned(item, hide, depth + 1, secret))
    return value.length > ITEMS ? [...items, `… ${value.length - ITEMS} more`] : items
  }
  const entries = Object.entries(value)
  const kept = entries.slice(0, FIELDS).map(([name, item]) => {
    const inSecret = isSecretName(name) || (secret && !aboutASecret(name))
    const shown =
      typeof item === 'number' && inSecret && isSecretNumber(name)
        ? '[hidden key]'
        : cleaned(item, hide, depth + 1, inSecret)
    return [shortened(name, hide), shown]
  })
  return Object.fromEntries(entries.length > FIELDS ? [...kept, ['…', `${entries.length - FIELDS} more`]] : kept)
}

/** A text without its secrets, cut after they are hidden. */
function shortened(text: string, hide: Hide, length = TEXT_LENGTH): string {
  if (text.length > BLOB_LENGTH && !/\s/.test(text.slice(0, BLOB_LENGTH))) return `[${text.length} characters]`
  if (text.length <= LOOK_LENGTH) return cut(hide(text), length)
  // A key cut at the end of what is looked at is not found: its start goes.
  return cut(`${hide(text.slice(0, LOOK_LENGTH)).replace(/[A-Za-z0-9+/=_.-]{8,}$/, '')}…`, length)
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

/** The last lines of a file, of which only the end is read. `null` when it is not there, or cannot be read. */
function tailOf(file: string): string[] | null {
  let handle: number
  try {
    handle = openSync(file, 'r')
  } catch {
    return null // not there, or gone meanwhile
  }
  try {
    const size = fstatSync(handle).size
    const start = Math.max(0, size - LOG_BYTES)
    const buffer = Buffer.alloc(size - start)
    readSync(handle, buffer, 0, buffer.length, start)
    const lines = buffer.toString('utf8').split(/\r?\n/)
    // The end of a line that began before, unless it is all there is: the end of one very long line.
    if (start > 0 && lines.length > 1) lines.shift()
    return lines.filter(Boolean).slice(-LOG_LINES)
  } catch {
    return null
  } finally {
    closeSync(handle)
  }
}

/** Who a text must not tell of. */
export interface Who {
  home?: string
  /** The name of the user on this computer. */
  user?: string
  /** The name of this computer, which is often the name of its owner, like AUNGS-LAPTOP. */
  computer?: string
  /** Names of people, like the name of the user in git. */
  people?: string[]
  accounts?: Pick<Account, 'label' | 'email' | 'info'>[]
  /** What the user answered to questions about a secret. */
  answers?: string[]
}

/**
 * Without the given secrets, passwords, keys and tokens (masking.ts and more), the value after every name of a secret,
 * also in JSON within a text, the word after "password" in what a user wrote, the names and emails of the accounts as
 * "account 2", email addresses, people, the home folder as ~, the folders and names of users, and of this computer.
 */
export function redacted(text: string, secrets: string[], who: Who = {}): string {
  const { home = homedir(), user = userName(), computer, people = [], accounts = [], answers = [] } = who
  let out = text
  for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join('[hidden key]')
  for (const answer of answers) {
    const trimmed = answer.trim()
    if (trimmed.length >= 4)
      out = out.replace(new RegExp(`(?<![\\w])${escaped(trimmed)}(?![\\w])`, 'g'), '[hidden answer]')
  }
  out = withoutSecrets(out)
  out = out.replace(SECRET_IN_LINK, '$1[hidden key]')
  out = out.replace(FIELD, (field, slash: string, name: string, between: string) =>
    isSecretName(name) ? `${slash}"${name}${slash}"${between}${slash}"[hidden key]${slash}"` : field,
  )
  out = out.replace(NAMED_VALUE, (named, name: string, between: string, value: string) =>
    isSecretName(name) && hidesValue(name, value) ? `${name}${between}[hidden key]` : named,
  )
  out = out.replace(USER_SECRET, (said, before: string, value: string) =>
    hidesValue('password', value) ? `${before}[hidden password]` : said,
  )
  for (const [name, n] of namesOf(accounts)) out = out.replace(name, `account ${n}`)
  out = out.replace(GIT_NAME, '$1[person]').replace(PERSON, '$1[person]')
  for (const person of people) {
    const named = wordIn(person)
    if (named) out = out.replace(named, '[person]')
  }
  out = out.replace(GITHUB_LOGIN, '$1[user]')
  out = out.replace(EMAIL, '[email]').replace(EMAIL_IN_LINK, '[email]')
  const inHome = homeIn(home)
  if (inHome) out = out.replace(inHome, '~')
  out = out.replace(SHORT_HOME, '~')
  out = out.replace(WINDOWS_USER, '$1[user]').replace(UNIX_USER, '$1[user]')
  const named = wordIn(user)
  if (named) out = out.replace(named, '[user]')
  const machine = computer?.split('.')[0]
  const onComputer = machine && machine.toLowerCase() !== 'localhost' ? wordIn(machine) : null
  return onComputer ? out.replace(onComputer, '[computer]') : out
}

/** What masking.ts leaves in a link, as it may be a word elsewhere: ?key=…, &code=…, &auth=…. */
const SECRET_IN_LINK = /([?&#](?:key|code|session|session_?id|sid|auth|pass|pwd)=)([^&#\s"'\\`)]{4,4096})/gi

/** A field of JSON in a text, also in JSON within JSON with its \". The name is the second group. */
const FIELD = /(?<!\\)(\\*)"([\w$.-]{1,60})\1"(\s*:\s*)\1"(?:[^"\\\n]|\\.){0,4000}?\1"/g

/**
 * A value after a name, in any form: aws_secret_access_key = …, refresh_token: …, //registry/:_authToken=…,
 * 'access_token': '…' or client-key-data: …. It is hidden when the name is one of a secret (isSecretName).
 */
const NAMED_VALUE =
  /(?<![\w$.-])([A-Za-z_$][\w$.-]{0,60})(["']?[^\S\n]{0,4}[:=][^\S\n]{0,4})("[^"\n]{1,4096}"|'[^'\n]{1,4096}'|[^\s"',;}\])]{1,4096})/g

/** Whether the value after the name of a secret is one, not a placeholder like ${TOKEN}, nor a count like max_tokens=8. */
function hidesValue(name: string, value: string): boolean {
  const bare = value.replace(/^["']|["']$/g, '')
  if (!bare || bare.startsWith('[hidden') || /^(?:true|false|null|none|yes|no|on|off)$/i.test(bare)) return false
  // The scheme of an Authorization, whose secret after it masking.ts hides.
  if (/^(?:bearer|basic|token|digest|bot|negotiate|ntlm)$/i.test(bare)) return false
  if (/^[<{[$%]/.test(bare) || /^your[_-]/i.test(bare) || looksLikeCode(bare)) return false
  return !/^\d+$/.test(bare) || isSecretNumber(name)
}

/**
 * The word after "password" or စကားဝှက် in what a user wrote, like "my password is sunshine" or "the password for it is
 * Sunshine!", which masking.ts leaves there, as it may be a word of a sentence.
 */
const USER_SECRET =
  /(\b(?:password|passcode|passphrase|passwd)\b(?:[^\n.!?]{0,24}?\s(?:is|was|are)\s{1,4}|\s{0,4}[:=]\s{0,4}|\s{1,4})|(?:စကားဝှက်|လျှို့ဝှက်နံပါတ်)\s{0,4}(?:က|ကို|ဟာ|သည်|မှာ|:|=)?\s{0,4})("[^"\n]{1,256}"|'[^'\n]{1,256}'|[^\s"',;]{1,256})/giu

/** The answers of the user to questions about a secret, like the password of an account to test with. */
function secretAnswers(events: ReturnType<Store['readTurn']>): string[] {
  const questions = new Set<string>()
  const answers: string[] = []
  for (const event of events) {
    if (event.type === 'decision.asked' && SECRET_QUESTION.test(event.title)) questions.add(event.decisionId)
    if (event.type === 'decision.answered' && questions.has(event.decisionId)) answers.push(event.answer)
  }
  return answers
}

/** Questions whose answer is a secret, like the password of an account to test with. */
const SECRET_QUESTION =
  /password|passcode|passphrase|passwd|\bpin\b|\bkeys?\b|token|secret|credential|\bcode\b|\botp\b|2fa|log ?in|sign ?in|စကားဝှက်|လျှို့ဝှက်/i

/** The parts of a name like accessToken, client_secret or DB_PASSWORD: access token, client secret, db password. */
function partsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** The parts of the names of fields that hold a secret, like accessToken, client_secret, DB_PASSWORD or sessionId. */
const SECRET_IN_NAME =
  /token|secret|password|passwd|passphrase|apikey|accesskey|privatekey|authorization|cookie|credential|sessionid|connectionstring/
const SECRET_NAMES = new Set(['key', 'pass', 'pwd', 'auth', 'sid', 'dsn', 'otp', 'pin'])
/** The end of a name that only says something about a secret, like apiKeySource, token_type or key_file. */
const ABOUT_A_SECRET = new Set([
  ...['source', 'type', 'kind', 'mode', 'method', 'status', 'state', 'provider', 'helper', 'hint', 'name'],
  ...['count', 'length', 'expires', 'expiry', 'at', 'in', 'ttl', 'file', 'path', 'url', 'uri', 'env', 'set'],
])
/** Names under which a number is a secret too, like otp or pin; under others it is a count, like input_tokens. */
const SECRET_NUMBERS = new Set(['otp', 'pin', 'passcode', 'password', 'passwd', 'pwd', 'pass', 'code'])

const aboutASecret = (name: string) => ABOUT_A_SECRET.has(partsOf(name).at(-1) ?? '')
const isSecretNumber = (name: string) => partsOf(name).some((part) => SECRET_NUMBERS.has(part))

/** Whether a field holds a secret, by its name. */
export function isSecretName(name: string): boolean {
  const parts = partsOf(name)
  const last = parts.at(-1)
  if (!last || ABOUT_A_SECRET.has(last)) return false
  return SECRET_IN_NAME.test(parts.join('')) || parts.some((part) => SECRET_NAMES.has(part))
}

/** The person of a commit, like "Author: Name <name@example.com>" of git log, or a trailer like Co-authored-by. */
const PERSON =
  /\b((?:Author|Commit|Committer|Signed-off-by|Co-authored-by|Reviewed-by):\s{1,4})[^<\n\\]{0,200}<[^>\n\\]{0,200}>/gi
/** The name in the settings of git, like user.name=… of git config --list. */
const GIT_NAME = /(\buser\.name\s{0,4}=\s{0,4})([^\n"']{1,200})/g
/** The login of GitHub that gh auth status shows. */
const GITHUB_LOGIN = /(\bLogged in to \S{1,100} (?:account|as)\s{1,4})([^\s(]{1,100})/gi

/** Not git@ of a remote, which is no person. Also in a link, with %40. */
const EMAIL = /(?<![\w.%+-])(?!git@)[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/g
const EMAIL_IN_LINK = /(?<![\w.%+-])[\w.+-]{1,64}%40[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b/gi

/** Names of accounts that are also words of the file, like a label "Claude", stay. */
const NOT_A_NAME = /^(?:claude|claude code|codex|antigravity|gemini|chatgpt|openai|anthropic|google|echo|vecdo)$/i

/** The patterns of the names of a list of accounts, made once for all the texts of a file. */
const NAMES = new WeakMap<object, [RegExp, number][]>()

/**
 * The labels and emails of the accounts, the longest first, each with the number of its account. In any case, but a
 * short word of a label only as it was written, as "Work" is also a word of a sentence.
 */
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
      new RegExp(
        `(?<![\\w@.+-])${spaced(escaped(name))}(?![\\w@-])`,
        /[\s@\d]/.test(name) || name.length >= 6 ? 'gi' : 'g',
      ),
      n,
    ])
  NAMES.set(accounts, patterns)
  return patterns
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A space of a name in a path or a command: as it is, in a link, or escaped with \ like in Git Bash. */
const spaced = (pattern: string) => pattern.replaceAll(' ', String.raw`(?: |%20|\+|\\{1,8} )`)

/** A slash of a path: either one, the \ of JSON, also in JSON within JSON, or in a link. */
const SLASH = String.raw`(?:\\{1,8}|/|%5C|%2F)`

/** The patterns of the home folders, made once. */
const HOMES = new Map<string, RegExp | null>()

/**
 * The home folder as a path writes it: with either slash, with each \ doubled in JSON, like /c/Users of Git Bash or the
 * c$ of a share, in a link, and in any case. Not a home that is only the root, which every path starts with.
 */
function homeIn(home: string): RegExp | null {
  const made = HOMES.get(home)
  if (made !== undefined) return made
  const parts = home.split(/[\\/]+/).filter(Boolean)
  const drive = /^[A-Za-z]:$/.test(parts[0] ?? '') ? parts.shift() : undefined
  const start = drive ? `(?:${drive[0]}(?::|%3A|\\$)|/${drive[0]})` : ''
  // Not the start of a longer name, like C:\Users\me2 beside C:\Users\me.
  const pattern =
    parts.length > 0
      ? new RegExp(`${start}${parts.map((part) => SLASH + spaced(escaped(part))).join('')}(?![\\w-])`, 'gi')
      : null
  HOMES.set(home, pattern)
  return pattern
}

/** The short name that Windows gives a folder in C:\Users with a long name, like C:\Users\FRIEND~1 in TEMP. */
const SHORT_HOME = new RegExp(String.raw`(?:\b[A-Za-z]:|/[A-Za-z])${SLASH}Users${SLASH}[^\\/\s"'~%]{1,8}~\d+`, 'gi')

/**
 * The folder of another user, or of this one in another form: C:\Users\name, /c/Users/name, /Users/name, /home/name,
 * /var/home/name, \\wsl.localhost\…\home\name. Not the folders that are no person's, like Public or Shared.
 */
const WINDOWS_USER = new RegExp(
  String.raw`(\b[A-Za-z]:${SLASH}Users${SLASH}|(?<![\w.-])/[A-Za-z]/Users/)(?!(?:Public|Default|Default User|All Users|defaultuser0|\[user\])(?=[\\/"'\s%]|$))((?:[^\\/"'\n<>|:*?%]|\\ ){1,100})`,
  'gi',
)
const UNIX_USER =
  /((?<![\w.-])\/(?:var\/)?(?:Users|home)\/|\\{1,8}(?:var\\{1,8})?(?:Users|home)\\{1,8})(?!(?:Shared|Public|Default|\[user\])(?=[\\/"'\s]|$))((?:[^\\/"'\s<>|:*?]|\\ ){1,100})/g

/** Names that tell nobody's name, and that are words of the file too. */
const NO_PERSON = new Set([
  ...['user', 'users', 'admin', 'administrator', 'root', 'runner', 'runneradmin', 'guest', 'default', 'public'],
  ...['test', 'owner', 'home', 'node', 'ubuntu', 'vscode', 'codespace', 'git', 'docker', 'vecdo', 'unknown'],
])

/** The patterns of names as words, made once. */
const WORDS = new Map<string, RegExp | null>()

/** A name as a word in any case, like the name of the user, which is often the name of a person. */
function wordIn(name: string): RegExp | null {
  const made = WORDS.get(name)
  if (made !== undefined) return made
  const trimmed = name.trim()
  const pattern =
    trimmed.length >= 3 && !NO_PERSON.has(trimmed.toLowerCase())
      ? new RegExp(`(?<![\\w.-])${spaced(escaped(trimmed))}(?![\\w-])`, 'gi')
      : null
  WORDS.set(name, pattern)
  return pattern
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
