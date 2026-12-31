import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { arch, cpus, homedir, hostname, release, totalmem, userInfo, version } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { type Account, type Decision, FAMILY_NAMES, type Family, KnownValues, type Turn } from '@vecdo/protocol'
import { codeOf } from './code.ts'
import { gitProgram, windowsGuardState } from './guard.ts'
import { isPlaceholder, lineUpTo, looksLikeCode, unspacedAt, withoutSecrets } from './masking.ts'
import { foundPrograms, powerShell } from './platform.ts'
import { execFile } from './processes.ts'
import type { Adapters } from './runner.ts'
import type { Store } from './store.ts'
import { isAppExecutionAlias, startFailures, windowsHelper } from './windows-helper.ts'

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
/**
 * What a text in a task or a log may be long: the words of the agent and what failed, and of the rest, like what a tool
 * read or a command printed, only its start, which is enough to find out why something does not work.
 */
const TEXT_LENGTH = 300
const SHORT_LENGTH = 120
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
  /**
   * The values of the secrets of the tasks as they are when the file is made, those of the task in the file first: the
   * log of a CLI has them as the agent gave them to `save_secret` or read them from their files.
   */
  kept?: (chatId: string | null) => string[]
  /** Until the log of a turn that has ended is on the disk whole (`Runner.logWritten`). */
  logWritten?: (turnId: string) => Promise<void>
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
  { store, adapters, dataDir, secrets: engineOwn, kept, logWritten }: DiagnosticsParts,
  { client, turnId }: DiagnosticsAsk = {},
): Promise<{ name: string; text: string }> {
  const now = new Date()
  const accounts = store.listAccounts({ removed: true })
  const who: Who = { people: await gitPeople(), computer: hostname() }
  const turn = turnId === null ? null : turnId ? (store.findTurn(turnId) ?? null) : newestTurn(store)
  // What the CLI said last, often why it failed, can still be on its way to the log.
  if (turn) await logWritten?.(turn.id)
  // In what the agents and the CLIs said, also the names of the accounts, which are free text, and the answers of the
  // user to questions about a secret in every chat, which an agent may use again in a later task: also those of tasks
  // that were deleted since, as the notes of the project keep what was decided in them.
  const { ids, ...asked } = secretAnswers(store.listDecisions({ status: 'answered', deleted: true }))
  // And the secrets of the tasks, wherever a CLI or an agent repeated one: as a whole like a key of the engine, and like
  // the answer to a question for a password, which also finds a short one and one written with a \ before its signs.
  const values = [...new Set((kept?.(turn?.chatId ?? null) ?? []).map((value) => value.trim()))].filter(Boolean)
  const secrets = [...engineOwn, ...values]
  const answered = {
    ...asked,
    answers: [...asked.answers, ...values],
    passwords: [...asked.passwords, ...values],
  }
  const hide = (text: string) => redacted(text, secrets, { ...who, accounts, ...answered })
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
    section('Data guard', [...(await guardLines()), ...secretLines(adapters)]),
    ...(process.platform === 'win32' ? [section('Programs', programLines(hide))] : []),
    section('Agents', await agentLines(adapters)),
    section('Accounts', accountLines(accounts)),
    section('Sign-ins', loginLines(accounts, adapters, hide)),
    section('Projects', projectLines(store)),
    ...(turn
      ? taskSections(store, dataDir, turn, accounts, hide, new Set(ids))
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

/**
 * The files of secrets that the user's CLIs keep outside the keychain, which the guard keeps from every agent: whether
 * they are there, never what is in them.
 */
function secretLines(adapters: Adapters): string[] {
  return Object.values(adapters)
    .flatMap((adapter) => adapter.userSecrets?.() ?? [])
    .map((path) => {
      let there = false
      try {
        lstatSync(path)
        there = true
      } catch {}
      return `closed to every agent: ${path}, ${there ? 'there' : 'not there'}`
    })
}

/**
 * On Windows, the programs that the engine found when it started (`findPrograms`), with those that are an App Execution
 * Alias of the Microsoft Store, the PowerShell in which the commands of agents run, whether the folder of those aliases
 * is on the PATH of the engine, and every program that Windows did not start since, with its error, like 1920 for the
 * friend's pwsh.exe of the Store, which no runner of GitHub showed.
 */
function programLines(hide: Hide): string[] {
  const aliases = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Microsoft', 'WindowsApps')
  const onPath = (process.env.PATH ?? '')
    .split(delimiter)
    .some((folder) => folder.replace(/[\\/]+$/, '').toLowerCase() === aliases.toLowerCase())
  const failures = startFailures()
  return [
    `${aliases} on the PATH of the engine: ${onPath ? 'yes' : 'no'}`,
    ...foundPrograms().map(([name, path]) =>
      path
        ? `${name}: ${path}${isAppExecutionAlias(path) ? ', an App Execution Alias of the Microsoft Store' : ''}`
        : `${name}: not found`,
    ),
    `PowerShell for the commands of agents: ${powerShell()}`,
    ...(failures.length > 0
      ? failures.map((failure) => `Windows did not start: ${cleanedLine(failure, hide)}`)
      : ['Windows did not start: nothing since the engine started']),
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
      if ('problem' in found) return `${name}: ${shortened(found.problem, withoutSecrets, PLAIN_LENGTH)}`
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
      account.kind === 'key' ? 'an API key' : account.home ? 'a sign-in in its own folder' : "the CLI's own sign-in"
    const info = account.info
    const state = info
      ? `${info.signedIn ? 'signed in' : 'not signed in'}${info.plan ? `, ${info.plan}` : ''}`
      : 'not checked'
    return `account ${n + 1}, ${FAMILY_NAMES[account.family]}: ${login}, ${state}${account.removedAt ? ', removed' : ''}`
  })
}

/**
 * Where the CLIs keep the logins of the accounts that are there, by their number in Accounts, as their adapters say:
 * whether a login file is there, never what is in it, and what the CLI logged about it, cleaned like every log.
 */
function loginLines(accounts: Account[], adapters: Adapters, hide: Hide): string[] {
  const lines = accounts.flatMap((account, n) => {
    if (account.removedAt || account.kind !== 'login') return []
    let said: string[] = []
    try {
      said = adapters[account.family].diagnose?.(account) ?? []
    } catch (error) {
      said = [`could not be looked at: ${(error as Error).message}`]
    }
    return said.map((line) => `account ${n + 1}: ${cleanedLine(line, hide)}`)
  })
  return lines.length > 0 ? lines : ['nothing to say']
}

function projectLines(store: Store): string[] {
  const projects = store.listProjects()
  return [
    `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}, ${projects.filter((project) => project.access === 'full').length} with Full access`,
  ]
}

/**
 * A turn with what happened in it and the end of its log. `secret`: the questions about a secret, whose answers the
 * events show as "[hidden answer]", whatever they look like: only a password-like word of them is hidden elsewhere.
 */
function taskSections(
  store: Store,
  dataDir: string,
  turn: Turn,
  accounts: Account[],
  hide: Hide,
  secret: Set<string>,
): string[] {
  const chat = store.findChat(turn.chatId)
  const workspace = chat ? store.findWorkspace(chat.workspaceId) : undefined
  const project = workspace ? store.getProject(workspace.projectId) : null
  const account = accounts.find(({ id }) => id === turn.accountId)
  // The words of the agent come in many small pieces: one event for the pieces that follow each other.
  const merged: object[] = []
  for (const event of store.readTurn(turn.id)) {
    // What an agent thinks may say anything about the work of the user, and explains no problem of Vecdo.
    if (event.type === 'thinking') continue
    const before = merged.at(-1) as { type?: string; text?: string } | undefined
    if (event.type === 'text.delta' && before?.type === 'text') before.text += event.text
    else if (event.type === 'decision.answered' && secret.has(event.decisionId))
      merged.push({ ...event, answer: '[hidden answer]' })
    else merged.push(event.type === 'text.delta' ? { type: 'text', text: event.text } : event)
  }
  return [
    section('Last task', [
      `project: ${project ? `${project.git ? 'with git' : 'without git'}, ${project.access === 'full' ? 'Full access' : 'in the guard'}` : 'gone'}`,
      `agent: ${account ? FAMILY_NAMES[account.family] : 'unknown'}, ${turn.model}`,
      `status: ${turn.status}, started ${new Date(turn.createdAt).toISOString()}${turn.endedAt ? `, ended ${new Date(turn.endedAt).toISOString()}` : ''}`,
      `message: ${shortened(turn.text, hide)}`,
      ...endOf(
        merged.map((event) => {
          // What the agent and Vecdo said stays longer, like what failed.
          const said = ['text', 'notice', 'turn.failed', 'decision.asked'].includes(
            (event as { type?: string }).type ?? '',
          )
          return cut(JSON.stringify(cleaned(event, hide, lengthOf(event, said))), LINE_LENGTH)
        }),
      ),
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
    : cut(JSON.stringify(cleaned(value, hide, lengthOf(value))), LINE_LENGTH)
}

/** How long the texts of an event or a line of a CLI may be: long when it failed, or for what was said. */
function lengthOf(value: unknown, said = false): number {
  return said || failed(value) ? TEXT_LENGTH : SHORT_LENGTH
}

/** Whether a line of JSON tells that something failed, like is_error of Claude Code or a status "failed" of Codex. */
function failed(value: unknown, depth = 0): boolean {
  if (value === null || typeof value !== 'object' || depth > 6) return false
  if (Array.isArray(value)) return value.slice(0, ITEMS).some((item) => failed(item, depth + 1))
  for (const [name, item] of Object.entries(value).slice(0, FIELDS)) {
    if (/^(?:is_?error|error)$/i.test(name) && item !== null && item !== false && item !== undefined) return true
    if (/^(?:ok|success)$/i.test(name) && item === false) return true
    if (/^exit_?code$/i.test(name) && typeof item === 'number' && item !== 0) return true
    if (/^(?:type|subtype|status|reason)$/i.test(name) && typeof item === 'string' && /error|fail/i.test(item))
      return true
    if (typeof item === 'object' && failed(item, depth + 1)) return true
  }
  return false
}

/**
 * A value of JSON with each text hidden and cut, and few items of a list. Under a name like token, cookies or auth every
 * text is secret, but not one whose own name only says something about it, like type; a number only under a name like
 * otp or pin, as the tokens of a usage are counts.
 */
function cleaned(value: unknown, hide: Hide, length = TEXT_LENGTH, depth = 0, secret = false): unknown {
  if (typeof value === 'string') return secret ? '[hidden key]' : shortened(value, hide, length)
  if (value === null || typeof value !== 'object') return value
  if (depth >= DEPTH) return '[…]'
  if (Array.isArray(value)) {
    const items = value.slice(0, ITEMS).map((item) => cleaned(item, hide, length, depth + 1, secret))
    return value.length > ITEMS ? [...items, `… ${value.length - ITEMS} more`] : items
  }
  const entries = Object.entries(value)
  // A pair of a name and a value, wherever the two are in the object: {"name": "DB_PASSWORD", "value": …} of kubectl or
  // a cookie of a HAR file, {"Name": "/prod/db/password", "Type": …, "Value": …} of AWS, {"key": …, "value": …} of
  // Postman, or {"ParameterKey": …, "ParameterValue": …} of CloudFormation. And the value of an object that says it is
  // a secret, like an output of Terraform: {"sensitive": true, "value": …}.
  const pairName = entries.find(
    ([name, item]) => PAIR_NAME.test(name) && typeof item === 'string' && isSecretName(item),
  )?.[1] as string | undefined
  const sensitive = entries.some(([name, item]) => name.toLowerCase() === 'sensitive' && item === true)
  const kept = entries.slice(0, FIELDS).map(([name, item]) => {
    const pairValue = (pairName !== undefined || sensitive) && PAIR_VALUE.test(name)
    const inSecret = (isSecretName(name) && holdsSecret(name, item)) || pairValue || (secret && !aboutASecret(name))
    const secretNumber = isSecretNumber(name) || (pairValue && (sensitive || isSecretNumber(pairName ?? '')))
    const shown =
      typeof item === 'number' && inSecret && secretNumber
        ? '[hidden key]'
        : cleaned(item, hide, length, depth + 1, inSecret)
    return [shortened(name, hide), shown]
  })
  return Object.fromEntries(entries.length > FIELDS ? [...kept, ['…', `${entries.length - FIELDS} more`]] : kept)
}

/** UUID, like the id of a session of a CLI, which finds its transcript and is no secret. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The fields of a pair by their names, in any case: name, key or ParameterKey, and value or ParameterValue. */
const PAIR_NAME = /^\w{0,40}(?:name|key)$/i
const PAIR_VALUE = /^\w{0,40}value$/i

/**
 * Whether the value of a field named like a secret is one. Not a key that was pressed, like {"key": "Enter"}, the name
 * of a secret under a name like ParameterKey, whose value has a field of its own, nor the id of a session that is a
 * UUID.
 */
function holdsSecret(name: string, value: unknown): boolean {
  if (typeof value !== 'string') return true
  const parts = partsOf(name)
  if (parts.length === 1 && parts[0] === 'key') return value.length >= 20 || (value.length >= 8 && /\d/.test(value))
  if (parts.at(-1) === 'key' && !SECRET_IN_NAME.test(parts.join('')) && isSecretName(value) && !/\d/.test(value))
    return false
  if (parts.join('').endsWith('sessionid') || parts.join('') === 'sid') return !UUID.test(value)
  return true
}

/** A text without its secrets, cut after they are hidden. */
function shortened(text: string, hide: Hide, length = TEXT_LENGTH): string {
  if (text.length > BLOB_LENGTH && !/\s/.test(text.slice(0, BLOB_LENGTH))) return `[${text.length} characters]`
  const longer = text.length > LOOK_LENGTH
  // A key cut at the end of what is looked at is not found: its start goes.
  let hidden = longer ? hide(text.slice(0, LOOK_LENGTH)).replace(/[A-Za-z0-9+/=_.-]{8,}$/, '') : hide(text)
  // The start of a private key whose end is not in it, like one longer than what is looked at.
  hidden = hidden.replace(/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*$/, '[hidden key]')
  return cut(longer ? `${hidden}…` : hidden, length)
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
  /**
   * What the user answered to questions about a secret. Of an answer, what looks like a secret is hidden everywhere, like
   * Sunshine2026 of "admin / Sunshine2026", not its words, as an answer like "none" is a word of the file too.
   */
  answers?: string[]
  /**
   * Of these, the answers to a question for the secret itself, like "What is the password?": hidden as a whole too,
   * whatever they look like.
   */
  passwords?: string[]
  /**
   * Of an answer, the words that it has from its own question, in small letters, which are no secret there, like
   * password of "token / password" to "Should I log in with the token or the password?".
   */
  plain?: Map<string, string[]>
}

/** No words of a question, the same each time, like NONE. */
const NO_WORDS = new Map<string, string[]>()

/** No answers, the same list each time, so that its patterns are made once. */
const NONE: string[] = []

/** The secrets of a list in the ways they are written, made once for the list: see `writtenOf`. */
const WRITTEN = new WeakMap<string[], KnownValues>()

/**
 * The given secrets as the log of a CLI has them: a value with a line break, a quote or a letter that is not ASCII is
 * written as JSON there, and a tool that reads a file gives a key line by line. More than the chat hides: every line of
 * 8 characters and more, also one of words.
 */
function writtenOf(secrets: string[]): KnownValues {
  let written = WRITTEN.get(secrets)
  if (!written) {
    written = new KnownValues(
      secrets.map((value) => ({ name: 'key', value })),
      { line: 8, spaced: true },
    )
    WRITTEN.set(secrets, written)
  }
  return written
}

/** A sign of ASCII written as \u0073 in JSON within a text, or as %22 in a link. */
const WRITTEN_SIGN = /\\u00([2-7][0-9a-fA-F])|%([2-7][0-9a-fA-F])/g

/**
 * Without the given secrets, passwords, keys and tokens (masking.ts and more), the value after every name of a secret,
 * also in JSON within a text, the word after "password" in what a user wrote, the names and emails of the accounts as
 * "account 2", email addresses, people, the home folder as ~, the folders and names of users, and of this computer.
 */
export function redacted(text: string, secrets: string[], who: Who = {}): string {
  const hidden = redactedAsWritten(text, secrets, who)
  // A sign of ASCII written as \u0073 in JSON within a text, or as %22 in a link, like a key that a tool escaped or a
  // state in JSON of a link: read as itself, to find what only shows then. The text stays as it was written, like a
  // link with its %20, unless something was found.
  if (!hidden.includes('%') && !hidden.includes('\\u00')) return hidden
  const read = hidden.replace(WRITTEN_SIGN, (_, escaped: string | undefined, inLink: string | undefined) =>
    String.fromCharCode(Number.parseInt(escaped ?? inLink ?? '', 16)),
  )
  if (read === hidden) return hidden
  const found = redactedAsWritten(read, secrets, who)
  return found === read ? hidden : found
}

function redactedAsWritten(text: string, secrets: string[], who: Who): string {
  const { home = homedir(), user = userName(), computer, people = [], accounts = [] } = who
  let out = text
  for (const secret of secrets) if (secret.length >= 8) out = out.split(secret).join('[hidden key]')
  out = writtenOf(secrets).hide(out, () => '[hidden key]')
  for (const answer of answersIn(who.answers ?? NONE, who.passwords ?? NONE, who.plain ?? NO_WORDS))
    out = out.replace(answer, '[hidden answer]')
  out = withoutSecrets(out)
  out = out.replace(COOKIE_JAR, '$1[hidden key]')
  out = out.replace(FLAT_OBJECT, (object) =>
    SENSITIVE.test(object) || [...object.matchAll(PAIR_NAMED)].some(([, , name = '']) => isSecretName(name))
      ? object.replace(PAIR_VALUED, (_, before: string, slash: string) => `${before}${slash}"[hidden key]${slash}"`)
      : object,
  )
  out = out.replace(PAIR, (pair, before: string, slash: string, name: string) =>
    isSecretName(name) ? `${before}${slash}"[hidden key]${slash}"` : pair,
  )
  out = out.replace(YAML_PAIR, (pair, before: string, name: string) =>
    isSecretName(name) ? `${before}[hidden key]` : pair,
  )
  out = out.replace(YAML_BLOCK, (pair, before: string, indent: string, name: string) =>
    isSecretName(name) ? `${before}${indent}  [hidden key]\n` : pair,
  )
  out = out.replace(YAML_NEXT, (pair, before: string, _indent: string, name: string, value: string) =>
    isSecretName(name) && hidesValue(name, value.trim(), ':') ? `${before}[hidden key]` : pair,
  )
  for (const pair of [SHORT_PAIR, FLAG_PAIR]) {
    out = out.replace(pair, (said, before: string, name: string, value: string) =>
      isSecretName(name) && hidesValue('password', value, ':') ? `${before}[hidden key]` : said,
    )
  }
  out = out.replace(SECRET_SET, (said, before: string, value: string) =>
    hidesValue('password', value, ':') ? `${before}[hidden key]` : said,
  )
  out = out.replace(SECRET_IN_LINK, (said, before: string, value: string) =>
    value.startsWith('[hidden') ? said : `${before}[hidden key]`,
  )
  out = out.replace(FIELD, (field, slash: string, name: string, between: string, value: string) =>
    isSecretName(name) && holdsSecret(name, value)
      ? `${slash}"${name}${slash}"${between}${slash}"[hidden key]${slash}"`
      : field,
  )
  out = out.replace(SET_LINE, (said, before: string, name: string, between: string, value: string) => {
    // Only where its start alone is hidden below: not the tag of "Key=team,Value=web", nor what holds a hidden secret.
    const start = value.slice(0, value.search(/[,;]/))
    const secret = isSecretName(name) && hidesValue(name, start, between) && holdsSecret(name, start)
    return secret && !value.includes('[hidden') ? `${before}[hidden key]` : said
  })
  out = out.replace(NAMED_VALUE, (named, name: string, between: string, value: string, at: number, all: string) =>
    isSecretName(name) &&
    hidesValue(name, value, between, `${lineUpTo(all, at)}${name}${between}`) &&
    holdsSecret(name, value.replace(/^["']|["']$/g, ''))
      ? `${name}${between}[hidden key]`
      : named,
  )
  out = out.replace(USER_SECRET, (said, before: string, value: string) => {
    // Without quotes, the word ends where a script without spaces begins: sunshine of "စကားဝှက်က sunshineပါ". What
    // begins in such a script is the next words of the sentence, unless it has a letter and a digit, like パスワード123.
    const end = /^["']/.test(value) ? -1 : unspacedAt(value)
    const mixed = /\d/.test(value) && /\p{L}/u.test(value)
    const word = end < 0 ? value : end > 0 ? value.slice(0, end) : mixed ? value : ''
    return word && hidesValue('password', word, before) ? `${before}[hidden password]${value.slice(word.length)}` : said
  })
  for (const [name, n] of namesOf(accounts)) out = out.replace(name, `account ${n}`)
  out = out.replace(GIT_NAME, '$1[person]').replace(PERSON, '$1[person]').replace(PERSON_OF_MAIL, '$1[person]')
  for (const person of people) {
    const named = wordIn(person)
    if (named) out = out.replace(named, '[person]')
  }
  out = out.replace(GITHUB_LOGIN, '$1[user]')
  out = out.replace(EMAIL, '[email]').replace(EMAIL_IN_LINK, '[email]')
  const inHome = homeIn(home)
  if (inHome) out = out.replace(inHome, '~')
  // The home folder as Claude Code names the folders of its projects after it: -Users-me-proj, C--Users-Me-proj.
  const encoded = encodedHome(home)
  if (encoded) out = out.replace(encoded, '~')
  out = out.replace(SHORT_HOME, '~')
  out = out.replace(WINDOWS_USER, '$1[user]').replace(UNIX_USER, '$1[user]').replace(ENCODED_USER, '$1[user]')
  const named = wordIn(user)
  if (named) out = out.replace(named, '[user]')
  const machine = computer?.split('.')[0]
  const onComputer = machine && machine.toLowerCase() !== 'localhost' ? wordIn(machine) : null
  return onComputer ? out.replace(onComputer, '[computer]') : out
}

/** What masking.ts leaves in a link, as it may be a word elsewhere: ?key=…, &code=…, &auth=…, &pw=…. */
const SECRET_IN_LINK = /([?&#](?:key|code|session|session_?id|sid|auth|pass|pwd|pw)=)([^&#\s"'\\`)]{4,4096})/gi

/** A field of JSON in a text, also in JSON within JSON with its \". The name is the second group. */
const FIELD = /(?<!\\)(\\*)"([\w$.-]{1,60})\1"(\s*:\s*)\1"((?:[^"\\\n]|\\.){0,4000}?)\1"/g

/**
 * An object of JSON with no other one in it, also within a text, in which a pair of a name and a value can be, wherever
 * the two are: {"name": "DB_PASSWORD", "value": "…"} of kubectl or HAR, {"Name": "/prod/db/password", "Type": …, "Value":
 * "…"} of AWS, {"key": …, "value": …} of Postman, {"ParameterKey": …, "ParameterValue": …} of CloudFormation.
 */
const FLAT_OBJECT = /\{[^{}]{1,4000}\}/g
/** The name of a pair, also in JSON within JSON with its \". The name is the second group. */
const PAIR_NAMED = /(?<!\\)(\\*)"\w{0,40}(?:name|key)\1"\s*:\s*\1"((?:[^"\\\n]|\\.){1,200}?)\1"/gi
/** The value of a pair, up to its text, and the \ of its quotes. */
const PAIR_VALUED = /(?<!\\)((\\*)"\w{0,40}value\2"\s*:\s*)\2"(?:[^"\\\n]|\\.){0,4000}?\2"/gi
/** An object that says of its value that it is a secret, like an output of Terraform: {"sensitive": true, "value": "…"}. */
const SENSITIVE = /"sensitive\\*"\s*:\s*true\b/i
/**
 * A few other fields between the name of a pair and its value, each a text, a word or a small object or list without
 * another one in it: "tags": {} of az keyvault secret show, whose object FLAT_OBJECT does not take. Each field is taken
 * once as it first ends (a lookahead and its group, as JavaScript has no atomic group): a text of JSON within JSON could
 * else also end at any later \\", which tries every way to split the fields, and that grows with the power of their count.
 */
const FIELDS_BETWEEN = String.raw`(?:(?=(\s*,\s*\2"[\w$.-]{1,60}\2"\s*:\s*(?:\2"(?:[^"\\\n]|\\.){0,300}?\2"|\{[^{}]{0,300}\}|\[[^\][]{0,300}\]|[\w.+-]{1,40})))\4){0,6}?`
/** A pair whose value follows its name, also in an object that holds another one or is longer. */
const PAIR = new RegExp(
  String.raw`(?<!\\)((\\*)"\w{0,40}(?:name|key)\2"\s*:\s*\2"((?:[^"\\\n]|\\.){1,200}?)\2"${FIELDS_BETWEEN}\s*,\s*\2"\w{0,40}value\2"\s*:\s*)\2"(?:[^"\\\n]|\\.){0,4000}?\2"`,
  'gi',
)

/**
 * The same in YAML, like env of kubectl: "- name: DB_PASSWORD" with "value: …" in the next line. No run of spaces is
 * looked at twice, and none further than a line is indented: a log can hold thousands of them.
 */
const YAML_PAIR =
  /(^[ \t]{0,200}(?:-[ \t]{1,8})?name:[ \t]{0,8}["']?([\w$./-]{1,100})["']?[ \t]{0,8}\r?\n[ \t]{0,200}value:[ \t]{0,8})[^\n]{1,4096}/gm

/**
 * A value in the lines below its name in YAML: the lines of a block, like "password: >-", as far as they are indented
 * more, and the one line of "api_key:" with its value below it. Not what a map has below its name, like "tokens:" with
 * "input: 1200", nor a list.
 */
const YAML_BLOCK =
  /(^([ \t]{0,200})([\w$.-]{1,60}):[ \t]{1,8}[|>][-+\d]{0,2}[ \t]{0,8}\r?\n)((?:\2[ \t]+[^\n]*(?:\n|$)){1,50})/gm
const YAML_NEXT =
  /(^([ \t]{0,200})([\w$.-]{1,60}):[ \t]{0,8}\r?\n\2[ \t]{1,200})(?![ \t]|-[ \t]|[\w$."'/-]{1,100}:(?:[ \t]|\r?$))([^\n]{1,4096})/gm

/** A value given to a command, in quotes or up to the next space. */
const GIVEN = String.raw`("[^"\n]{1,1024}"|'[^'\n]{1,1024}'|[^\s"',;]{1,1024})`
/** A pair as a command takes it: ParameterKey=DBPassword,ParameterValue=… of CloudFormation, or Key=…,Value=… of a tag. */
const SHORT_PAIR = new RegExp(
  String.raw`(\b\w{0,40}(?:Name|Key)=["']?([^\s,;"']{1,200})["']?,[ \t]{0,4}\w{0,40}Value=)${GIVEN}`,
  'g',
)
/** And as two flags of one command: aws ssm put-parameter --name /prod/db/password --type SecureString --value …. */
const FLAG_PAIR = new RegExp(
  String.raw`((?<![\w-])--name(?:=|[ \t]{1,8})["']?([^\s"']{1,200})["']?(?:[ \t]{1,8}[^\s|;&]{1,200}){0,8}?[ \t]{1,8}--value(?:=|[ \t]{1,8}))${GIVEN}`,
  'g',
)
/** A secret set with a command: gh secret set NAME --body …. */
const SECRET_SET = new RegExp(
  String.raw`(\bsecret[ \t]{1,8}set(?:[ \t]{1,8}[^\s|;&]{1,200}){0,8}?[ \t]{1,8}(?:--body|-b)(?:=|[ \t]{0,8}))${GIVEN}`,
  'g',
)

/** A line of a cookie jar of curl or a browser: domain, subdomains, path, secure, expiry, name, and the value. */
const COOKIE_JAR =
  /^((?:#HttpOnly_)?[^\t\n]{1,253}\t(?:TRUE|FALSE)\t[^\t\n]{1,1024}\t(?:TRUE|FALSE)\t\d{1,12}\t[^\t\n]{1,256}\t)[^\t\n]{1,4096}$/gm

/**
 * A value after a name, in any form: aws_secret_access_key = …, refresh_token: …, //registry/:_authToken=…,
 * 'access_token': '…' or client-key-data: …. It is hidden when the name is one of a secret (isSecretName).
 */
const NAMED_VALUE =
  /(?<![\w$.-])([A-Za-z_$][\w$.-]{0,60})(["']?[^\S\n]{0,4}(?::=|[:=])[^\S\n]{0,4})("[^"\n]{1,4096}"|'[^'\n]{1,4096}'|[^\s"',;}\])]{1,4096})/g

/**
 * A line that sets a name to a value with a comma or a semicolon in it, which ends at the next space, as an .env file,
 * the set of cmd.exe and an INI file have it: "db_password=pa,ss99word", "set DB_PASSWORD=pa,ss" or "DB_PASSWORD =
 * pa;ss". Elsewhere a value ends at its comma, like in "connect(password=pw, port=p)". The value is the fourth group.
 */
const SET_LINE =
  /(^[ \t]{0,40}(?:(?:export|set|SET|ENV)[ \t]{1,8}|-[ \t]{1,8})?([A-Za-z_][\w.-]{0,60})([ \t]{0,4}=[ \t]{0,4}))(?=[^\s"',;]{1,1024}[,;][^\s"']{1,1024}(?:\s|$))([^\s"']{3,1024})/gm

/**
 * Whether the value after the name of a secret is one, not a placeholder like ${TOKEN}, code after `before`, like the
 * property of "token = response.data.token", nor a count like max_tokens=8. `line`: its line up to the value.
 */
function hidesValue(name: string, value: string, before: string, line = before): boolean {
  const bare = value.replace(/^["']|["']$/g, '')
  if (!bare || bare.startsWith('[hidden') || /^(?:true|false|null|none|yes|no|on|off)$/i.test(bare)) return false
  // Only signs, like the = of := in Go, whose value follows, or the >- of a block of YAML before the \n of JSON.
  if (!/[\p{L}\p{N}]/u.test(bare.replace(/\\[nrt]/g, ''))) return false
  // The scheme of an Authorization, whose secret after it masking.ts hides.
  if (/^(?:bearer|basic|token|digest|bot|negotiate|ntlm)$/i.test(bare)) return false
  if (/^[<{[$%]/.test(bare) || /^your[_-]/i.test(bare) || looksLikeCode(value, before, line)) return false
  return !/^\d+$/.test(bare) || isSecretNumber(name)
}

/**
 * The word after "password" or စကားဝှက် in what a user wrote, like "my password is sunshine" or "the password for it is
 * Sunshine!", which masking.ts leaves there, as it may be a word of a sentence. Not a word in Burmese or another script
 * that is written without spaces, which is the next words of the sentence, like in "ပတ်စ်ဝဒ် ပြောင်းတဲ့ စာမျက်နှာ": there
 * the word ends where that script begins, like before the ပါ of "စကားဝှက်က sunshineပါ".
 */
const USER_SECRET =
  /(\b(?:password|passcode|passphrase|passwd)\b(?:[^\n.!?]{0,24}?\s(?:is|was|are)\s{1,4}|\s{0,4}[:=]\s{0,4}|\s{1,4})|(?:စကားဝှက်|လျှို့ဝှက်နံပါတ်|ပတ်စ်ဝဒ်)\s{0,4}(?:က|ကို|ဟာ|သည်|မှာ|:|=)?\s{0,4})("[^"\n]{1,256}"|'[^'\n]{1,256}'|[^\s"',;]{1,256})/giu

/**
 * The answers of the user to questions about a secret, like the password of an account to test with: `answers`, in
 * which a secret may be, and of them the `passwords`, the answers to a question for the secret itself. `ids`: the
 * questions whose answer itself is never shown, like "admin / sunshinedaisy" to a question about a login. `plain`: of
 * an answer, the words that it has from its own question.
 */
export function secretAnswers(
  decisions: Decision[],
): Required<Pick<Who, 'answers' | 'passwords' | 'plain'>> & { ids: string[] } {
  const answers: string[] = []
  const passwords: string[] = []
  const plain = new Map<string, string[]>()
  const ids: string[] = []
  for (const { id, category, title, detail, options, answer } of decisions) {
    if (!answer?.trim()) continue
    const asked = `${title}\n${detail ?? ''}`
    // A code that was sent, by its digits or by its capital letters with a digit, like X7K9P2: "code" alone is a word
    // of most questions about code. Not the code of an error, like TS2345 to "Which error code does the build show?",
    // which the file needs: letters count unless every code that the question names is of such a kind, so X7K9P2 to
    // "The build failed with exit code 1. What is the code you received by email?" is one that was sent.
    const said = answer.trim()
    const codes = asked.match(/\bcodes?\b/gi)?.length ?? 0
    const sent =
      /^\d[\d -]{2,10}\d$/.test(said) ||
      (CODE_WITH_LETTERS.test(said) && codes > (asked.match(PLAIN_CODES)?.length ?? 0))
    const code = category === 'question' && codes > 0 && sent
    if (!code && category !== 'secret' && !SECRET_QUESTION.test(asked)) continue
    // Not an option that was chosen, like "Allow" of a permission, "Bitwarden" or "Yes, use 1Password", also several of
    // them chosen together. But an option of a question that is one word and looks like a password is one: Starlight2028
    // of "Which of these passwords is the one of staging?".
    const labels = new Set(options.map(({ label }) => label))
    const parts = labels.has(answer) ? [answer] : answer.split(/,\s*/)
    if (parts.every((part) => labels.has(part))) {
      if (category !== 'question') continue
      // Nor the login of an option whose second part looks like a password: "admin / Sunshine2026" of "Which login
      // should the tests use?". Not "email / password".
      const isSecret = (part: string) => {
        const second = unended(LOGIN.exec(part.replace(/\s+/g, ' '))?.[1] ?? '')
        return (!/\s/.test(part) && likePassword(part)) || likePassword(second) || LONG_WORD.test(second)
      }
      answers.push(...parts.filter(isSecret))
      // What was chosen in a question about a secret is not shown in its event either, like bluegiraffe of "Which of
      // these is the Wi-Fi password?".
      ids.push(id)
      continue
    }
    ids.push(id)
    answers.push(answer)
    if (code || (category === 'question' && ASKS_FOR_A_SECRET.test(asked))) passwords.push(answer)
    const words = new Set(`${asked}\n${[...labels].join('\n')}`.toLowerCase().split(NOT_OF_A_WORD))
    const own = answer.slice(0, LONGEST_ANSWER).toLowerCase().split(BETWEEN_WORDS).map(unended)
    const known = own.filter((word) => word.length >= 4 && words.has(word))
    if (known.length > 0) plain.set(answer, [...(plain.get(answer) ?? []), ...known])
  }
  return { answers, passwords, plain, ids }
}

/**
 * Each kind of code in a question that is no secret, which the file needs: an error code, an exit code or a status code.
 * Not a response code or a result code, as a card reader and a bank call the code that they send.
 */
const PLAIN_CODES = /\b(?:error|exit|status|return|http|source|country|language|colou?r|zip|postal|area)[- ]codes?\b/gi
/** A code that was sent with letters, which has a digit too: X7K9P2 or A1B2-C3D4. */
const CODE_WITH_LETTERS = /^(?=[A-Z-]*\d)[A-Z0-9]{4,12}(?:-[A-Z0-9]{3,12}){0,3}$/
/** What stands between the words of a question. */
const NOT_OF_A_WORD = /[^\p{L}\p{N}_-]+/u
/**
 * A word of 12 letters or digits and more, like a token of letters only or the words of a password manager with dashes:
 * no word of a sentence, as masking.ts judges a value of letters.
 */
const LONG_WORD = /^[A-Za-z0-9_-]{12,256}$/
/** Of a longer answer, like a log pasted into it, only its start counts: each of its words is a pattern of its own. */
const LONGEST_ANSWER = 4_000
/** No pattern of an answer is longer, so that it is never too large for a regular expression. */
const LONGEST_SECRET = 256

/** The patterns of the answers made once, the longest first. */
const ANSWERS = new WeakMap<object, { passwords: string[]; plain: Map<string, string[]>; patterns: RegExp[] }>()

/** At what an answer is split into its words: also the : of "admin:Sunshine2026" and the = of "pass=Sunshine2026". */
const BETWEEN_WORDS = /[\s,;/|:=\\]+/

/** A word without the quotes and brackets around it: Sunshine2026 of `Sunshine2026`. */
const unquoted = (word: string) => word.replace(/^["'`“”‘’([{<]+/, '').replace(/["'`“”‘’)\]}>]+$/, '')
/** And without what ends a sentence after it: Sunshine2026 of "Sunshine2026." or of Sunshine2026!. */
const unended = (word: string) => unquoted(word).replace(/[.,!?:;။၊"'`“”‘’)\]}>]+$/, '')

/**
 * Whether a word looks like a password and not like a word of a sentence, the name of a file or of something in code:
 * 6 characters or more with a letter and a digit, or a sign that neither has, so not that's, package.json or
 * node_modules; or 16 letters and more, which no word of a sentence has. Not a placeholder like $TOKEN.
 */
function likePassword(word: string): boolean {
  if (word.length < 6 || word.length > LONGEST_SECRET || /^[<{[$%]/.test(word)) return false
  if (SERVER.test(word) || FILE.test(word)) return false
  return /^[A-Za-z]{16,}$/.test(word) || (/\p{L}/u.test(word) && /[\d!"#$%&()*+<>?@[\]^`{|}~]/.test(word))
}

/**
 * The address of a server, which has digits but is no password, like the answer to "Which URL should the login
 * callback use?": with its port, like localhost:3000, with two dots and more, like staging-02.example.com, or with an
 * ending that only addresses have. In small letters, as addresses are written.
 */
const SERVER =
  /^(?:(?:localhost|(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}):\d{1,5}|(?:[a-z0-9-]{1,63}\.){2,8}[a-z]{2,24}|[a-z0-9-]{1,63}\.(?:com|org|net|io|dev|app|ai|co|me|sh|cloud|local|internal|test|example))$/
/** The name of a file by its ending, also with its folders: login2.ts or src/step-1.md. */
const FILE =
  /(?:^|[\\/])[\w.@-]{1,100}\.(?:[cm]?[jt]sx?|json|md|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|php|html?|s?css|ya?ml|toml|xml|sql|sh|txt|log|lock|png|jpe?g|gif|svg|pdf|csv)$/

/**
 * The password of a login in an answer that is nothing else, whatever it looks like: sunshinedaisy of "admin /
 * sunshinedaisy", of "admin | sunshinedaisy" or of "admin:sunshinedaisy". Not the file of src/login.ts, which has no
 * space at its /, the port of localhost:3000, nor the path of C:\keys.
 */
const LOGIN = /^[^\s/|:]{1,64}(?: [/|] ?| ?[/|] |:(?![\\/]|\d+$))(\S{4,256})$/

/**
 * In an answer to a question for the secret itself, the word that a label gives as it, whatever it looks like:
 * sunshinedaisy of "The password is sunshinedaisy.", of "user: admin, password: sunshinedaisy" or of "စကားဝှက်က
 * sunshinedaisy ပါ".
 */
const LABELLED =
  /(?:\bpass(?:word|code|phrase|wd)?|\bpwd?|\bpin|စကားဝှက်|လျှို့ဝှက်နံပါတ်|ပတ်စ်ဝဒ်)\s{0,4}(?:\b(?:is|was)\b|[:=]|ကို|က)\s{0,4}(\S{1,256})/giu
/** What follows such a word: the end of what is said or of a part of it, or words in a script like Burmese. */
const ENDS_THERE = /^["'`“”‘’)\]}>]*(?:[.,;!?။၊]|\s*$|\s*[([]|\s*\P{ASCII})/u

/**
 * The words that labels give as the secret in an answer. Only a word that ends what is said about it, so not the stored
 * of "The password is stored in the vault", and of a word that runs on into Burmese what is written in ASCII.
 */
function labelled(answer: string): string[] {
  const words: string[] = []
  for (const match of answer.matchAll(LABELLED)) {
    const said = match[1] ?? ''
    const word = unended(/^[!-~“”‘’]+/.exec(said)?.[0] ?? '')
    if (!word || isPlaceholder(word) || /^[a-z][a-z0-9+.-]*:\/\//i.test(word)) continue
    const after = answer.slice(match.index + match[0].length - said.length + said.indexOf(word) + word.length)
    if (ENDS_THERE.test(after) && (word.length >= 6 || (word.length >= 4 && /\d/.test(word)))) words.push(word)
  }
  return words
}

/**
 * What of the answers is hidden everywhere. Of every answer about a secret:
 * - each word that looks like a password (likePassword), like Sunshine2026 of "admin / Sunshine2026", of "The password
 *   is Sunshine2026." or of "စကားဝှက်က Sunshine2026ပါ";
 * - the answer itself when it is such a word, a code of 6 digits and more, or one word of 12 letters and more
 *   (LONG_WORD), like a token of letters only;
 * - the answer as it was written when it has more words than one, which is found only where the agent or a CLI repeats
 *   it, like the result of AskUserQuestion of Claude Code or the words of Vecdo to Codex: never its words alone, which
 *   are words of the file too;
 * - the second part of a login (LOGIN) that is no word of a sentence: digits, or a long word, like sunshinedaisy of
 *   "admin / sunshinedaisy". A shorter word may be a word of the file, like GitHub of "Google / GitHub" or production of
 *   "staging / production": of such a login only its two parts together, as a command takes them, like admin:sunshine
 *   or admin sunshine.
 *
 * Of an answer to a question for the secret itself also the whole answer, whatever it looks like, the word that a label
 * gives as it (labelled), and each number of 4 digits and more. `plain`: of an answer, the words of its own question,
 * which are neither the second part of a login nor what a label gives, like password of "token / password".
 */
function answersIn(answers: string[], passwords: string[], plain: Map<string, string[]>): RegExp[] {
  const made = ANSWERS.get(answers)
  if (made?.passwords === passwords && made.plain === plain) return made.patterns
  const hidden = new Set<string>()
  const isPlain = (answer: string, word: string) =>
    isPlaceholder(word) || (plain.get(answer)?.includes(word.toLowerCase()) ?? false)
  for (const answer of answers) {
    const whole = answer.trim().slice(0, LONGEST_ANSWER)
    // A link is an address, not a password, though it has signs.
    const link = /^[a-z][a-z0-9+.-]*:\/\//i.test(whole)
    const single = /\s/.test(whole) || link ? [] : [whole]
    // Of a word with letters of another script, like Sunshine2026ပါ, also what is written in ASCII.
    const words = whole.split(BETWEEN_WORDS).flatMap((word) => [word, ...(word.match(/[!-~]{6,}/g) ?? [])])
    for (const word of [...single, ...words]) {
      for (const form of [unquoted(word), unended(word)]) if (likePassword(form)) hidden.add(form)
    }
    for (const word of single.map(unended)) if (/^\d{6,256}$/.test(word) || LONG_WORD.test(word)) hidden.add(word)
    const said = whole.replace(/\s+/g, ' ')
    if (/\s/.test(said) && said.length <= LONGEST_SECRET) {
      for (const form of [said, unended(said)]) if (form.length >= 10) hidden.add(form)
    }
    const second = link ? '' : unended(LOGIN.exec(said)?.[1] ?? '')
    // A login as it was written, also a short one like "sa / pass": no phrase of the file looks like it.
    if (second && said.length <= LONGEST_SECRET) hidden.add(said)
    if (!second || likePassword(second)) continue
    const first = /^[^\s/|:]+/.exec(said)?.[0] ?? ''
    // Alone only what is no word of a sentence nor of the question; else the two parts together, as a command takes
    // them, also when the second is a word of the question or a placeholder like changeme.
    if ((/^\d{4,}$/.test(second) || LONG_WORD.test(second)) && !isPlain(answer, second)) hidden.add(second)
    else if (first) for (const between of [':', ' ']) hidden.add(`${first}${between}${second}`)
  }
  for (const answer of passwords) {
    const whole = unended(answer.trim().slice(0, LONGEST_ANSWER).replace(/\s+/g, ' '))
    const counts = whole.length >= 6 || (whole.length >= 4 && /\d/.test(whole))
    if (counts && whole.length <= LONGEST_SECRET) hidden.add(whole)
    const login = /^\S{1,64} ?[/|:] ?(\S{6,256})$/.exec(whole)
    if (login?.[1] && !isPlain(answer, login[1])) hidden.add(login[1])
    for (const word of whole.split(BETWEEN_WORDS).map(unended)) if (/^\d{4,256}$/.test(word)) hidden.add(word)
    for (const word of labelled(whole)) if (!isPlain(answer, word)) hidden.add(word)
  }
  const patterns = [...hidden]
    .sort((a, b) => b.length - a.length)
    .map((word) => new RegExp(`(?<![\\w])${asUsed(word)}(?![\\w])`, 'g'))
  ANSWERS.set(answers, { passwords, plain, patterns })
  return patterns
}

/**
 * The pattern of a secret as a command or JSON may write it: with a \ before its signs, like "Pa55word\!" in a shell,
 * and any space between its words, also with a \ before it, like "correct\ horse" in a shell.
 */
const asUsed = (secret: string) =>
  [...secret]
    .map((sign) =>
      sign === ' ' ? String.raw`(?:\\{0,4}\s)+` : /[\p{L}\p{N}_]/u.test(sign) ? sign : `\\\\{0,4}${escaped(sign)}`,
    )
    .join('')

/** Questions for a secret itself, like the password of an account to test with, a PIN or a code that was sent. */
const ASKS_FOR_A_SECRET =
  /pass(?:word|code|phrase|wd)|\bpins?\b|\botps?\b|\b2fa\b|\bmfa\b|\b(?:verification|security|confirmation|one[- ]time|sms|recovery|backup|auth\w*|log[- ]?in|sign[- ]?in)[- ]codes?\b|စကားဝှက်|လျှို့ဝှက်|ပတ်စ်ဝဒ်/i
/** Questions in whose answer a secret may be: those, and what names a key, a token or a login. */
const SECRET_QUESTION = new RegExp(
  String.raw`${ASKS_FOR_A_SECRET.source}|\bkeys?\b|token|secret|credential|log[- ]?in|sign[- ]?in`,
  'i',
)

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
  /token|secret|password|passwd|passphrase|apikey|accesskey|privatekey|authorization|cookie|credential|sessionid|connectionstring|verificationcode|authcode|otpcode|onetimecode|securitycode|mfacode|totp|recoverycode|backupcode/
const SECRET_NAMES = new Set(['key', 'pass', 'pwd', 'auth', 'sid', 'dsn', 'otp', 'pin'])
/** The end of a name that only says something about a secret, like apiKeySource, token_type or key_file. */
const ABOUT_A_SECRET = new Set([
  ...['source', 'type', 'kind', 'mode', 'method', 'status', 'state', 'provider', 'helper', 'hint', 'name'],
  ...['count', 'length', 'expires', 'expiry', 'at', 'in', 'ttl', 'file', 'path', 'url', 'uri', 'env', 'set'],
  ...['rounds', 'iterations', 'min', 'max', 'limit', 'policy'],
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
/**
 * The person of an email, like 'From: "Name" <name@example.com>': where a line starts, and with an address, as "from:"
 * and "to:" are words of code too, like in move(from: Point<number>, to: Point<number>).
 */
const PERSON_OF_MAIL =
  /((?:^|(?<=\\[nr]))[ \t]{0,8}(?:From|To|Cc|Bcc|Reply-To|Sender):[ \t]{1,4})[^<\n\\]{0,200}<[^>\n\\@]{0,200}@[^>\n\\]{0,200}>/gim
/** The name in the settings of git, like user.name=… of git config --list. */
const GIT_NAME = /(\buser\.name\s{0,4}=\s{0,4})([^\n"']{1,200})/g
/** The login of GitHub that gh auth status shows. */
const GITHUB_LOGIN = /(\bLogged in to \S{1,100} (?:account|as)\s{1,4})([^\s(]{1,100})/gi

/** A \ that is not written twice, like the one of \n in JSON: one, three, five or seven of them. */
const ONE_SLASH = String.raw`(?<!\\)(?:\\\\){0,3}\\`
/**
 * Not git@ of a remote, which is no person. Also right after a \, like the folder of an account in a path of Windows:
 * …\legacy_credentials\name@example.com. Only not from the n, r or t of a \n, \r or \t of a text in JSON, but after it,
 * as in origin\tgit@github.com, whose git@ stays however often its \ is written. Also in a link, with %40.
 */
const EMAIL = new RegExp(
  String.raw`(?:(?<![\w.%+-])(?!(?<=${ONE_SLASH})[nrt])|(?<=${ONE_SLASH}[nrt]))(?!(?:(?<=\\)[nrt])?git@)[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}\b`,
  'g',
)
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
const SLASH = String.raw`(?:\\{1,8}|/|%5C|%2F|%255C|%252F)`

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

/** The patterns of the home folders as Claude Code names its folders, made once. */
const ENCODED = new Map<string, RegExp | null>()

/**
 * The home folder as Claude Code names the folders of its projects after it, every sign as -: -Users-me for /Users/me,
 * C--Users-Me for C:\Users\Me. Not within a longer name, like -Users-me2.
 */
function encodedHome(home: string): RegExp | null {
  const made = ENCODED.get(home)
  if (made !== undefined) return made
  const encoded = home.replace(/[^a-zA-Z0-9]/g, '-')
  const pattern =
    /[a-zA-Z0-9]{2}/.test(encoded) && home.split(/[\\/]+/).filter(Boolean).length > 1
      ? new RegExp(`(?<![A-Za-z0-9])${escaped(encoded)}(?![A-Za-z0-9])`, 'gi')
      : null
  ENCODED.set(home, pattern)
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

/**
 * The folder of a user of another system as Claude Code names the folders of its projects after it, like
 * …/projects/-home-name-proj of WSL on a Windows whose own home is C:\Users\Name.
 */
const ENCODED_USER = /([\\/](?:-|[A-Za-z]--)(?:home|Users)-)(?!\[user\])([A-Za-z0-9]{1,64})(?=-)/g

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
