import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import type { DecisionCategory } from '@vecdo/protocol'
import {
  clientWhere,
  DATABASE_CLIENTS,
  dropdbWhere,
  hostOfAddress,
  isHere,
  remakeOf,
  shown,
  toolWhere,
  type Where,
  wordsShown,
} from './databases.ts'
import { readItself } from './own-files.ts'
import { isInside as isWithin, realPath } from './platform.ts'
import { type Call, callsIn, type Dialect, powerShellScript, programOf } from './shell.ts'

/** Why the user is asked before a command runs. */
export interface Concern {
  category: Exclude<DecisionCategory, 'question'>
  title: string
  /**
   * What "Always allow in this project" allows from then on: a kind of action, like `gh pr merge` for every pull request,
   * or else this command, without the rest of its line.
   */
  rule?: string
  /** The task's own branch or its pull request, which can be undone: asked only when the user wants that. */
  own?: true
  /**
   * Data on this computer that the project can make again, like a database on localhost or in a container of Docker: not
   * asked, as the owner decided on 2026-12-10, but told in the chat with this text, what goes and how to make it again.
   */
  told?: string
}

/** Scripts call scripts. Deeper than this is not followed. */
const MAX_DEPTH = 4

/**
 * Looks for things that cannot be undone or leave this computer: pushing, publishing, deploying, deleting data or git
 * history. Everything else an agent does in its workspace needs no permission.
 *
 * Agents are told to ask as well. This catches what they forget, it does not stop someone who hides a command.
 * `workspace` is the folder of the task, or all its folders with its own first, when it changes other repositories too.
 * `folder` is where the command starts, when that is not the task's own folder. `computer`: a chat of This computer, where
 * deleting anything outside the agent's own folder is asked too.
 */
export function concernOf(
  command: string,
  workspace: string | readonly string[],
  folder?: string,
  computer = false,
): Concern | null {
  return concernsOf(command, workspace, folder, 0, computer)[0] ?? null
}

/** Every concern of a command line, in the order of its parts, so that none hides behind another. */
export function concernsOf(
  command: string,
  workspace: string | readonly string[],
  folder?: string,
  depth = 0,
  computer = false,
  dialect: Dialect = 'sh',
): Concern[] {
  const folders = typeof workspace === 'string' ? [workspace] : workspace
  try {
    return concernsAt(command, { workspace: folders, folder: folder ?? folders[0] ?? '', computer, dialect }, depth)
  } catch {
    // Like a line nested too deep for the reader, or an address that cannot be decoded: asked, never let through.
    return [data('Run this? Vecdo could not tell what it changes.')]
  }
}

/**
 * The concerns of a line that runs at `place`, which keeps for what it calls where that runs, like in a container or
 * with the variables of a service elsewhere.
 */
function concernsAt(command: string, place: Place, depth: number): Concern[] {
  if (depth > MAX_DEPTH) return []
  const { dialect } = place
  const calls = callsIn(command, dialect)
  const found: Concern[] = []
  let at = place
  const clients: { call: Call; at: Place }[] = []
  const state: LineState = { exported: {}, shell: {}, allexport: false, read: null, unknown: false, braced: null }
  at = { ...at, line: command }
  for (const call of calls) {
    found.push(...concernsOfCall(call, at, depth, dialect))
    if (call.words.some(isClient)) clients.push({ call, at })
    // What a part sets for the next ones, like export DATABASE_URL=… or source .env.production.
    follow(call.words, state, at, dialect)
    at = { ...at, env: { ...place.env, ...state.exported }, ...(state.unknown ? { unknown: true } : {}) }
    const [program = '', ...rest] = call.words
    // Options of cd: -P of sh, /d of cmd, -Path of PowerShell.
    const target = rest.find((word) => !(dialect === 'sh' ? /^-/ : /^[-/]/).test(word))
    if (CHANGES_FOLDER.has(dialect === 'sh' ? program : program.toLowerCase()) && target) at = inFolder(at, target)
  }
  found.push(...databaseConcerns(command, clients))
  return found
}

/**
 * What the clients of databases in a line do, like psql or docker exec db psql. SQL can come from anywhere in the line,
 * for example through a pipe, or from a file that a client reads. Deleting data of a database on this computer is told,
 * as the owner decided on 2026-12-10, deleting it elsewhere or where Vecdo cannot tell is asked, and so is changing a
 * database that is known to be elsewhere. Only reading is never asked.
 */
function databaseConcerns(command: string, clients: { call: Call; at: Place }[]): Concern[] {
  if (clients.length === 0) return []
  const placed = clients.map(({ call, at }) => {
    const index = call.words.findIndex(isClient)
    // What runs it with variables of its own, like dotenv -e .env.production, or of a service elsewhere, like railway.
    const around = runnersIn(call.words.slice(0, index), at.folder)
    const env = { ...at.env, ...around.env, ...assignments(call.words) }
    // A container engine in front of it whose engine is another computer, like DOCKER_CONTEXT=prod docker exec.
    const engine = call.words.slice(0, index).findIndex((word) => CONTAINER_PROGRAMS.has(programOf(word)))
    const engineAway =
      engine >= 0 &&
      engineElsewhere(programOf(call.words[engine] ?? ''), call.words.slice(engine + 1, index), { ...at, env })
    const where: Where =
      at.remote || around.reach === 'remote' || engineAway
        ? 'elsewhere'
        : at.unknown || around.reach === 'unknown'
          ? 'unknown'
          : clientWhere(call.words, index, env, at.container === true)
    return { call, at, where }
  })
  const away = placed.filter(({ where }) => where !== 'here')
  // What the clients that are not here read from files, like psql -f migrate.sql or mysql shop < dump.sql.
  const files = away.flatMap(({ call, at }) =>
    call.words.filter((word) => /\.(sql|psql|js|mongodb)$/i.test(word)).map((word) => read(word, at.folder) ?? ''),
  )
  const sql = [command, ...files].join('\n')
  const [first] = placed
  if (DESTROYS_DATA.test(sql)) {
    const asked = data('Delete database data?')
    if (away.length > 0 || !first || first.at.computer) return [asked]
    const what = command.length <= 240 ? command : wordsShown(first.call.words)
    return [{ ...asked, told: toldDeleting('Deletes data of a database on this computer', what, first.at) }]
  }
  if (away.some(({ where }) => where === 'elsewhere') && CHANGES_DATA.test(sql)) {
    return [data('Change a database elsewhere?')]
  }
  return []
}

/** The notice of data on this computer that goes without a question: what, and how the project makes it again. */
function toldDeleting(what: string, command: string, at: Place): string {
  const remake = remakeOf(at.folder, at.workspace[0] ?? at.folder)
  const again = remake
    ? `To make it again: ${remake}.`
    : 'Vecdo found no migrations or seed of the project that make it again.'
  return `${what}, without asking: ${shown(command).replace(/[.;\s]+$/, '')}. ${again}`
}

/** The variables that a call sets for itself, like DATABASE_URL=… in DATABASE_URL=… npx prisma migrate deploy. */
function assignments(words: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {}
  for (const word of words) {
    const assignment = /^(\w+)=(.*)$/s.exec(word)
    if (assignment) env[assignment[1] ?? ''] = assignment[2] ?? ''
    else if (!WRAPPERS.has(programOf(word)) && !/^-/.test(word)) break
  }
  return env
}

interface Place {
  /** The folders of the task, its own first. */
  workspace: readonly string[]
  folder: string
  /** In a chat of This computer, see `COMPUTER_RULES`. */
  computer: boolean
  /** The language of the command: sh, or the PowerShell and cmd of Windows. */
  dialect: Dialect
  /** The variables that the call sets for itself, like DATABASE_URL=… in front of it. */
  env?: Record<string, string>
  /** It runs with the variables of a service elsewhere, like railway run: every database it reaches is elsewhere. */
  remote?: boolean
  /** Variables that Vecdo cannot read decide where its databases are, like of doppler run: unknown, not here. */
  unknown?: boolean
  /** It runs in a container of this computer, like docker compose run, where other containers count as here. */
  container?: boolean
  /** The whole line, for SQL that a tool reads from elsewhere in it, like echo "DROP …" | prisma db execute --stdin. */
  line?: string
}

/** What changes the folder of the next commands: cd of sh and cmd, and Set-Location of PowerShell. */
const CHANGES_FOLDER = new Set(['cd', 'pushd', 'chdir', 'set-location', 'sl', 'push-location'])

/** Where a command is after `cd target`. An unknown target, like a variable, changes nothing. */
function inFolder(at: Place, target: string): Place {
  const path = target.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir())
  return /^-|\$|%/.test(path) ? at : { ...at, folder: resolve(at.folder, path) }
}

const SHELL_WORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', 'time', 'function'])
const WRAPPERS = new Set([
  'sudo',
  'env',
  'command',
  'exec',
  'nohup',
  'nice',
  'timeout',
  'xargs',
  'caffeinate',
  'npx',
  'bunx',
  'cross-env',
])
const RUNNERS = new Set([
  'npm exec',
  'pnpm exec',
  'pnpm dlx',
  'yarn exec',
  'yarn dlx',
  'bun x',
  'bundle exec',
  'uv run',
  'poetry run',
])
/**
 * Whether an option of a program takes the next word as its value, also at the end of a cluster of short options, like
 * -iu deploy of sudo, as getopt reads them.
 */
function takesValue(option: string, values: ReadonlySet<string> | undefined): boolean {
  if (!values) return false
  if (values.has(option)) return true
  return /^-[A-Za-z]{2,}$/.test(option) && values.has(`-${option.at(-1)}`)
}

/** Options of the wrappers whose value is the next word, like -u deploy of sudo. */
const WRAPPER_VALUES: Record<string, ReadonlySet<string>> = {
  sudo: new Set([
    '-u',
    '--user',
    '-g',
    '--group',
    '-h',
    '--host',
    '-p',
    '--prompt',
    '-C',
    '-D',
    '-r',
    '-t',
    '-U',
    '-T',
  ]),
  timeout: new Set(['-s', '--signal', '-k', '--kill-after']),
  npx: new Set(['-p', '--package']),
  bunx: new Set(['-p', '--package']),
  nice: new Set(['-n', '--adjustment']),
  env: new Set(['-u', '--unset', '-C', '--chdir']),
  xargs: new Set(['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a', '--arg-file', '--max-args', '--max-procs']),
  caffeinate: new Set(['-t', '-w']),
}

/** Options of the runners whose value is the next word, like -w api of npm exec or --with of uv run. */
const RUNNER_VALUES = new Set([
  ...['-w', '--workspace', '-F', '--filter', '-C', '--dir', '--package', '-p', '--resume-from', '--with'],
  ...['--python', '--project', '--directory', '--env-file', '-c', '--call', '--extra', '--group'],
])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish'])

/** Programs that are another one by another name. */
const ALIASES: Record<string, string> = { 'sequelize-cli': 'sequelize', 'podman-compose': 'docker-compose' }

/** Whether a word runs a client of a database, also psql of Heroku, which talks to its database there. */
const isClient = (word: string) => DATABASE_CLIENTS.has(programOf(word)) || word === 'pg:psql'

/**
 * The arguments from the subcommand on, without the options in front of it, like -n production in kubectl -n production
 * delete deployment api. `values`: the options whose value is the next word.
 */
function afterOptions(args: readonly string[], values: ReadonlySet<string> = new Set()): string[] {
  let i = 0
  while (i < args.length) {
    const arg = args[i] ?? ''
    if (arg === '--' || !arg.startsWith('-') || arg === '-') break
    i += !arg.includes('=') && values.has(arg) ? 2 : 1
  }
  return args.slice(i)
}

/**
 * Programs that run a command with the variables of a service, with their options whose value is the next word. Railway
 * gives those of its deployed service, so its databases are elsewhere; Doppler and Infisical those of the config or
 * environment they are given, elsewhere for one of production, and else unknown to Vecdo.
 */
const SERVICE_RUNNERS: Record<string, { values: ReadonlySet<string>; config: string[] | null }> = {
  railway: { values: new Set(['-s', '--service', '-e', '--environment', '-p', '--project']), config: null },
  doppler: {
    values: new Set([
      ...['-p', '--project', '-c', '--config', '--token', '--scope', '--mount', '--mount-format', '--mount-template'],
      ...['--fallback', '--fallback-passphrase', '--name-transformer', '--command'],
    ]),
    config: ['-c', '--config'],
  },
  infisical: {
    values: new Set(['--env', '--path', '--projectId', '--token', '--tags', '--domain', '--command']),
    config: ['--env'],
  },
}
/** Names of environments and configs of production, like prd of Doppler or production of env-cmd. */
const LIVE = /(^|[-_.])(prod|prd|production|live|staging|stage|stg|preprod)([-_.\d]|$)/i
/** Programs that run a command with the variables of files, like dotenv -e .env.production --. */
const FILE_RUNNERS = new Set(['dotenv', 'dotenv-cli', 'dotenvx', 'env-cmd'])

/** A program in front of a command that runs it with variables of its own. */
interface Runner {
  /** The command that it runs. */
  rest: string[]
  env: Record<string, string>
  /** Its variables win over those set in front of it, like with dotenv -o and env-cmd. */
  override: boolean
  /** `remote`: its databases are elsewhere, like with railway run. `unknown`: variables Vecdo cannot read decide. */
  reach: 'remote' | 'unknown' | null
}

/**
 * A program in front of a command that runs it with variables of its own: of files, like dotenv -e .env.production --,
 * or of a service, like railway run. `null` for any other program.
 */
function environmentRunner(words: readonly string[], folder: string): Runner | null {
  const [first = '', second = ''] = words
  const program = programOf(first)
  const service = SERVICE_RUNNERS[program]
  if (service && second === 'run') {
    const options = words.slice(2)
    const end = options.indexOf('--')
    const front = end >= 0 ? options.slice(0, end) : options
    const optionValue = (names: string[]) => {
      for (let i = 0; i < front.length; i++) {
        const [name = '', inline] = (front[i] ?? '').split(/=(.*)/s)
        if (names.includes(name)) return inline ?? front[i + 1]
      }
      return undefined
    }
    const config = service.config ? optionValue(service.config) : undefined
    const reach = !service.config || (config !== undefined && LIVE.test(config)) ? 'remote' : 'unknown'
    // A command given as one text, like doppler run --command "npm run reset".
    const given = optionValue(['--command'])
    if (given) return { rest: ['sh', '-c', given], env: {}, override: false, reach }
    const rest = end >= 0 ? options.slice(end + 1) : afterOptions(options, service.values)
    return { rest: rest[0] === '--' ? rest.slice(1) : rest, env: {}, override: false, reach }
  }
  if (!FILE_RUNNERS.has(program) || (program === 'dotenvx' && second !== 'run')) return null
  // dotenv [-e file]… [-v NAME=value]… [-c [environment]] [-o] [--] command; dotenvx run [-f file]… [-e NAME=value]…
  // [-o] [--] command; env-cmd [-f file] [-e environments] [--no-override] command. Without a file, .env.
  const files: string[] = []
  const env: Record<string, string> = {}
  const set = (assignment: string) => {
    const [name = '', value = ''] = assignment.split(/=(.*)/s)
    if (name) env[name] = value
  }
  let live = false
  let override = program === 'env-cmd'
  const environments: string[] = []
  let rcFile: string | null = null
  let i = program === 'dotenvx' ? 2 : 1
  for (; i < words.length; i++) {
    const word = words[i] ?? ''
    if (word === '--' || !word.startsWith('-')) break
    const [option = '', inline] = word.split(/=(.*)/s)
    const value = () => inline ?? words[++i] ?? ''
    if (program === 'dotenvx') {
      if (['-f', '--env-file'].includes(option)) files.push(value())
      else if (['-e', '--env'].includes(option)) set(value())
      else if (['-o', '--overload'].includes(option)) override = true
      else if (['--env-keys-file', '--convention', '--ops-off'].includes(option) && inline === undefined) value()
    } else if (program === 'env-cmd') {
      if (['-f', '--file'].includes(option)) files.push(value())
      else if (['-e', '--environments'].includes(option)) {
        environments.push(...value().split(','))
        live ||= environments.some((name) => LIVE.test(name))
      } else if (['-r', '--rc-file'].includes(option)) rcFile = value()
      else if (option === '--no-override') override = false
    } else if (option === '-e') files.push(value())
    else if (option === '-v') set(value())
    else if (['-o', '--override'].includes(option)) override = true
    else if (option === '-p') value()
    else if (option === '-c') {
      // Cascading: .env.<environment>.local, .env.<environment>, .env.local and .env.
      const next = inline ?? (words[i + 1] && !words[i + 1]?.startsWith('-') ? words[++i] : undefined)
      if (next) files.push(`.env.${next}.local`, `.env.${next}`)
      files.push('.env.local', '.env')
      live ||= next !== undefined && LIVE.test(next)
    }
  }
  let unknown = false
  // env-cmd -e reads its environments from .env-cmdrc, not from .env.
  if (program === 'env-cmd' && environments.length > 0) {
    const rc = rcFile ?? ['.env-cmdrc', '.env-cmdrc.json'].find((name) => read(name, folder) !== null)
    let parsed: Record<string, Record<string, unknown>> | null = null
    try {
      parsed = rc ? JSON.parse(read(rc, folder) ?? 'null') : null
    } catch {
      parsed = null
    }
    if (!parsed) unknown = true
    for (const name of environments) {
      for (const [variable, value] of Object.entries(parsed?.[name] ?? {})) env[variable] = String(value)
    }
  }
  const fallback = program === 'env-cmd' && environments.length > 0 ? [] : ['.env']
  for (const file of files.length > 0 ? files : fallback) {
    const found = variablesIn(file, folder)
    // A file that Vecdo cannot read, like "$ENV_FILE", decides where its databases are without Vecdo knowing.
    if (found === null) unknown ||= files.length > 0 && !/\.local$/.test(file)
    // Several files: the first wins, unless the later ones are told to override.
    for (const [name, value] of Object.entries(found ?? {})) {
      if (override) env[name] = value
      else env[name] ??= value
    }
  }
  const rest = words.slice(i)
  return {
    rest: rest[0] === '--' ? rest.slice(1) : rest,
    env: live ? { ...env, NODE_ENV: 'production' } : env,
    override,
    reach: unknown ? 'unknown' : null,
  }
}

/**
 * The variables of a file like .env: NAME=value, also with export in front, in quotes and with comments. `null` when it
 * cannot be read, like one named by a variable.
 */
function variablesIn(file: string, folder: string): Record<string, string> | null {
  const lines = linesOf(file, folder)
  return lines && Object.fromEntries(lines.map(({ name, value }) => [name, value]))
}

/** The lines of a file like .env, each with whether it exports its variable to what runs later. `null`: unreadable. */
function linesOf(file: string, folder: string): { name: string; value: string; exported: boolean }[] | null {
  if (/[$%`]/.test(file)) return null
  const text = read(file.replace(/^~(?=[\\/]|$)/, homedir()), folder)
  if (text === null) return null
  const lines: { name: string; value: string; exported: boolean }[] = []
  for (const line of text.split(/\r?\n/)) {
    // Linear on purpose: a line of 200 KB of spaces must not take seconds.
    const found = /^\s*(export\s+)?([\w.-]+)\s*=(.*)$/s.exec(line.length > 10_000 ? '' : line)
    if (!found) continue
    const [, exported, name = '', raw = ''] = found
    const value = raw.trim()
    const quoted = /^(['"])(.*?)\1\s*(#.*)?$/.exec(value)
    lines.push({ name, value: quoted ? (quoted[2] ?? '') : value.replace(/\s+#.*$/, ''), exported: !!exported })
  }
  return lines
}

/** What runs a database client in the words in front of it: the variables it gets, and where they put its databases. */
function runnersIn(words: readonly string[], folder: string): { env: Record<string, string>; reach: Runner['reach'] } {
  const env: Record<string, string> = {}
  let reach: Runner['reach'] = null
  for (let i = 0; i < words.length; i++) {
    const program = programOf(words[i] ?? '')
    if (!FILE_RUNNERS.has(program) && !Object.hasOwn(SERVICE_RUNNERS, program)) continue
    const runner = environmentRunner(words.slice(i), folder)
    if (!runner) continue
    for (const [name, value] of Object.entries(runner.env)) {
      if (runner.override) env[name] = value
      else env[name] ??= value
    }
    reach = reach === 'remote' || runner.reach === 'remote' ? 'remote' : (reach ?? runner.reach)
  }
  return { env, reach }
}

/**
 * What the parts of a line set for the parts after them, as a shell does: only exported variables reach the programs
 * that run later, like with export, set -a, or export lines of a file that is sourced. Others stay in the shell, where
 * export NAME may export them later. `read`: the last file that a part read, like cat .env.production in export $(cat
 * .env.production | xargs), whose words the shell reader shows before. `unknown`: variables that Vecdo cannot read.
 */
interface LineState {
  exported: Record<string, string>
  shell: Record<string, string>
  allexport: boolean
  read: string | null
  unknown: boolean
  /** The name in ${env:NAME} of PowerShell, which the shell reader gives before its `${} = value`. */
  braced: string | null
}

/** Programs that read a file, like cat .env.production, which a substitution like $(cat file | xargs) gives on. */
const READS_FILE = new Set(['cat', 'grep', 'egrep', 'xargs', 'sed', 'awk', 'head', 'tail', 'sort'])

function follow(words: readonly string[], state: LineState, at: Place, dialect: Dialect): void {
  const [first = '', ...rest] = words
  const assignment = /^(\w+)=(.*)$/s
  const set = (name: string, value: string, exported: boolean) => {
    if (exported || state.allexport) state.exported[name] = value
    else state.shell[name] = value
  }
  const sourced = (file: string | null) => {
    const lines = file === null ? null : linesOf(file, at.folder)
    if (lines === null) state.unknown = true
    for (const { name, value, exported } of lines ?? []) set(name, value, exported)
  }
  if (dialect === 'cmd') {
    // set NAME=value of cmd is a variable of what runs later.
    const [, name = '', value = ''] =
      /^(\w+)=(.*)$/s.exec(first.toLowerCase() === 'set' ? (rest.join(' ') ?? '') : '') ?? []
    if (name) state.exported[name] = value
    return
  }
  if (dialect === 'powershell') {
    // $env:NAME="value" and ${env:NAME} = "value", also with spaces around =.
    const [, name = '', value = ''] = /^\$\{?env:(\w+)\}?\s*=\s*(.*)$/is.exec(words.join(' ')) ?? []
    if (name) state.exported[name] = value.replace(/^(['"])(.*)\1$/s, '$2')
    // ${env:NAME} = "value", which the reader gives as env:NAME, then ${} = value.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the word the shell reader gives for ${…} of PowerShell
    if (words[0] === '${}' && words[1] === '=' && state.braced) state.exported[state.braced] = words[2] ?? ''
    state.braced = words.length === 1 ? (/^env:(\w+)$/i.exec(first)?.[1] ?? null) : null
    // Set-Item env:NAME value, also with -Path, -LiteralPath and -Value, and its alias si.
    if (['set-item', 'si', 'new-item', 'ni'].includes(first.toLowerCase())) {
      const path = rest.findIndex((word) => /^env:\w+$/i.test(word))
      const named = rest[path]?.slice(4)
      const given = rest.findIndex((word) => /^-value$/i.test(word))
      const value = given >= 0 ? rest[given + 1] : rest.slice(path + 1).find((word) => !word.startsWith('-'))
      if (path >= 0 && named && value !== undefined) state.exported[named] = value
    }
    return
  }
  if (first === 'set' && ['-a', '-o allexport'].includes(rest.join(' '))) state.allexport = true
  else if (first === 'set' && ['+a', '+o allexport'].includes(rest.join(' '))) state.allexport = false
  else if (words.length > 0 && words.every((word) => assignment.test(word))) {
    for (const word of words) {
      const [, name = '', value = ''] = assignment.exec(word) ?? []
      set(name, value, false)
    }
  } else if (['export', 'declare', 'typeset', 'local'].includes(first)) {
    const exporting = first === 'export' || rest.some((word) => /^-\w*x/.test(word))
    for (const word of rest) {
      const [, name = '', value] = /^(\w+)(?:=(.*))?$/s.exec(word) ?? []
      if (name && value !== undefined) set(name, value, exporting)
      else if (name && exporting && name in state.shell) state.exported[name] = state.shell[name] ?? ''
      // export $(cat .env.production | xargs) exports every variable of the file.
      else if (word === '$()' && exporting) {
        const lines = state.read === null ? null : linesOf(state.read, at.folder)
        if (lines === null) state.unknown = true
        for (const { name: each, value: found } of lines ?? []) state.exported[each] = found
      }
    }
  } else if ((first === 'source' || first === '.') && rest[0]) sourced(rest[0])
  else if (first === 'eval' && rest.some((word) => word.includes('$('))) sourced(state.read)
  else if (first === 'eval') for (const call of callsIn(rest.join(' '), 'sh')) follow(call.words, state, at, 'sh')
  else if (READS_FILE.has(programOf(first))) {
    const file = rest.filter((word) => !word.startsWith('-')).at(-1)
    state.read = file ?? state.read
  }
}

/** The global options of programs whose value is the next word, which can stand before their subcommand. */
const GLOBAL_VALUES = {
  docker: new Set(['-H', '--host', '-c', '--context', '--config', '-l', '--log-level', '--tlscacert', '--tlscert']),
  kubectl: new Set([
    ...['-n', '--namespace', '--context', '--cluster', '--kubeconfig', '-s', '--server', '--user', '--token', '--as'],
    ...['--as-group', '--as-uid', '--request-timeout', '--certificate-authority', '--client-certificate'],
    ...['--client-key', '--tls-server-name', '--cache-dir', '-v', '--v', '--vmodule', '--profile', '--username'],
    ...['--password', '--log-file', '--log-dir', '--profile-output', '--log-flush-frequency', '--stderrthreshold'],
    '--kuberc',
  ]),
  helm: new Set([
    ...['-n', '--namespace', '--kube-context', '--kubeconfig', '--kube-apiserver', '--kube-as-user'],
    ...['--kube-as-group', '--kube-token', '--kube-ca-file', '--kube-tls-server-name', '--registry-config'],
    ...['--repository-cache', '--repository-config', '--burst-limit', '--qps'],
  ]),
  pulumi: new Set(['-C', '--cwd', '-s', '--stack', '--color', '--tracing', '--profiling', '-v', '--verbose']),
} as const
/** Options of docker compose before its subcommand whose value is the next word. */
const COMPOSE_VALUES = new Set([
  ...['-H', '--host', '-c', '--context'],
  ...['-f', '--file', '-p', '--project-name', '--profile', '--env-file', '--project-directory', '--ansi', '--progress'],
  '--parallel',
])
/** Options of docker run and exec, and of compose run and exec, whose value is the next word. */
const RUN_VALUES = new Set([
  ...['-e', '--env', '--env-file', '-w', '--workdir', '-u', '--user', '--name', '-v', '--volume', '-p', '--publish'],
  ...['--network', '--net', '--entrypoint', '-l', '--label', '--label-file', '--platform', '--mount', '--cpus', '-m'],
  ...['--memory', '--add-host', '--hostname', '-h', '--gpus', '--pull', '--restart', '--ulimit', '--log-driver'],
  ...['--log-opt', '--device', '--cap-add', '--cap-drop', '--security-opt', '--tmpfs', '--shm-size', '--ipc', '--pid'],
  ...['--dns', '--expose', '--link', '--volumes-from', '--detach-keys', '--index', '--cidfile', '--stop-signal'],
  ...['--stop-timeout', '--runtime', '--userns', '--uts', '--group-add', '--ip', '--ip6', '--network-alias', '-a'],
  ...['--attach', '--sysctl', '--domainname', '--mac-address', '--cgroup-parent', '--memory-swap', '--cpu-shares'],
  ...['--pids-limit', '--health-cmd', '--health-interval', '--health-retries', '--health-timeout', '--cpuset-cpus'],
  ...['--health-start-period', '--memory-reservation', '--blkio-weight', '--oom-score-adj', '--storage-opt'],
])
const CONTAINER_PROGRAMS = new Set(['docker', 'podman', 'nerdctl', 'docker-compose'])
/** podman takes the global options of docker and its own, like --connection of a machine elsewhere. */
const PODMAN_VALUES = new Set([
  ...GLOBAL_VALUES.docker,
  ...['--connection', '--url', '--identity', '--root', '--runroot', '--storage-driver'],
])
/** The global options of a container engine whose value is the next word. */
const engineValues = (program: string) => (program === 'podman' ? PODMAN_VALUES : GLOBAL_VALUES.docker)

/**
 * What a program runs somewhere else, with the place where it runs: in a container, like docker compose run api npx
 * prisma migrate reset, on this computer unless its engine is another one, or on a server of Heroku.
 */
function innerCommand(
  program: string,
  args: readonly string[],
  at: Place,
  own: Record<string, string>,
): { words: string[]; at: Place } | null {
  if (program === 'heroku' && args[0] === 'run') {
    const words = afterOptions(args.slice(1), new Set(['-a', '--app', '-r', '--remote', '-s', '--size', '-e', '--env']))
    return words.length > 0 ? { words: words[0] === '--' ? words.slice(1) : words, at: { ...at, remote: true } } : null
  }
  if (!CONTAINER_PROGRAMS.has(program)) return null
  const parts = enginePartsOf(program, args)
  if (!parts || (parts.verb !== 'run' && parts.verb !== 'exec')) return null
  // The options of run or exec, then the container, its image or the service of compose, then what runs in it.
  const target = afterOptions(parts.rest, RUN_VALUES)
  const options = parts.rest.slice(0, parts.rest.length - target.length)
  const words = target.slice(1)
  if (words.length === 0) return null
  // What runs in a container works on its files, not on those of this computer.
  const inside = { ...at, computer: false }
  if (engineElsewhere(program, args, at)) return { words, at: { ...inside, remote: true } }
  // Its variables are those given to the container, also by compose, and not those of this shell.
  const host = { ...process.env, ...at.env, ...own } as Record<string, string>
  const given = parts.compose ? composeEnvironment(at.folder, parts.composeOptions, host) : { env: {}, unknown: false }
  const env: Record<string, string> = { ...given.env }
  let unknown = given.unknown
  for (let i = 0; i < options.length; i++) {
    const [option = '', inline] = (options[i] ?? '').split(/=(.*)/s)
    if (!['-e', '--env', '--env-file'].includes(option)) continue
    const value = inline ?? options[++i] ?? ''
    if (option === '--env-file') {
      const found = variablesIn(value, at.folder)
      if (found === null) unknown = true
      Object.assign(env, found ?? {})
    } else if (value.includes('=')) {
      const [name = '', set = ''] = value.split(/=(.*)/s)
      env[name] = set
    } else if (value in host) env[value] = host[value] ?? '' // -e NAME gives the one of this shell
  }
  return { words, at: { ...inside, container: true, env, ...(unknown ? { unknown: true } : {}) } }
}

/**
 * A command of a container engine, without its global options: whether it is compose with the options of compose, its
 * verb, like run, exec or volume rm, and the rest after it. docker-compose and podman-compose are compose itself.
 */
function enginePartsOf(
  program: string,
  args: readonly string[],
): { compose: boolean; composeOptions: readonly string[]; verb: string; rest: string[] } | null {
  let rest = program === 'docker-compose' ? ['compose', ...args] : afterOptions(args, engineValues(program))
  const compose = rest[0] === 'compose'
  let composeOptions: readonly string[] = []
  if (compose) {
    const afterCompose = afterOptions(rest.slice(1), COMPOSE_VALUES)
    composeOptions = rest.slice(1, rest.length - afterCompose.length)
    rest = afterCompose
  } else if (['container', 'image', 'volume', 'network', 'system', 'builder', 'buildx'].includes(rest[0] ?? '')) {
    return { compose, composeOptions, verb: rest.slice(0, 2).join(' '), rest: rest.slice(2) }
  }
  const [verb, ...after] = rest
  return verb === undefined ? null : { compose, composeOptions, verb, rest: after }
}

/**
 * The variables that compose gives its containers, as far as Vecdo can read them: of the files of compose in play (given
 * with -f, by COMPOSE_FILE, or the usual one with its override), their env_file and environment, with ${NAME} of this
 * shell or of .env. `unknown` when a file in play cannot be read, or one names a database elsewhere, since Vecdo does
 * not know which service uses what.
 */
function composeEnvironment(
  folder: string,
  options: readonly string[],
  host: Record<string, string>,
): { env: Record<string, string>; unknown: boolean } {
  const values = (names: string[]) =>
    options.flatMap((option, i) => {
      const [name = '', inline] = option.split(/=(.*)/s)
      return names.includes(name) ? [inline ?? options[i + 1] ?? ''] : []
    })
  const directory = resolve(folder, values(['--project-directory']).at(-1) ?? '.')
  const usual = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'].find(
    (name) => read(name, directory) !== null,
  )
  const overrides = ['compose.override.yaml', 'compose.override.yml', 'docker-compose.override.yml'].filter(
    (name) => read(name, directory) !== null,
  )
  const given = values(['-f', '--file'])
  const fromEnv = host.COMPOSE_FILE ? host.COMPOSE_FILE.split(/[:;]/) : []
  const files = given.length > 0 ? given : fromEnv.length > 0 ? fromEnv : usual ? [usual, ...overrides] : []
  if (files.length === 0) return { env: {}, unknown: false } // no compose here: it would fail
  const envFiles = values(['--env-file'])
  const interpolation: Record<string, string> = {}
  for (const file of envFiles.length > 0 ? envFiles : ['.env']) {
    Object.assign(interpolation, variablesIn(file, directory) ?? {})
  }
  Object.assign(interpolation, host)
  const fill = (value: string) =>
    value.replace(/\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)/g, (_, braced, fallback, bare) => {
      const name = braced ?? bare
      return interpolation[name] ?? fallback ?? ''
    })
  const env: Record<string, string> = {}
  let unknown = false
  for (const file of files) {
    const text = read(file, directory)
    if (text === null) {
      unknown = true
      continue
    }
    // env_file: one file, or a list of them.
    for (const [, inline = '', list = ''] of text.matchAll(
      /^[ \t]*env_file:[ \t]*(\S*)[ \t]*\n?((?:[ \t]*-[ \t]*\S+[ \t]*\n?)*)/gm,
    )) {
      for (const path of [inline, ...list.split('\n').map((line) => line.replace(/^\s*-\s*/, ''))]) {
        const name = fill(path.trim().replace(/^['"]|['"]$/g, ''))
        if (!name || name === '|' || name === '>') continue
        const found = variablesIn(name, directory)
        if (found === null) unknown = true
        Object.assign(env, found ?? {})
      }
    }
    // environment: NAME: value, NAME=value, and NAME alone, which gives the one of this shell.
    for (const [, name = '', value] of text.matchAll(/^[ \t]*-?[ \t]*([A-Z_][A-Z0-9_]*)[ \t]*(?:[:=][ \t]*(.*))?$/gm)) {
      if (value === undefined) {
        if (name in host) env[name] = host[name] ?? ''
      } else env[name] = fill(value.trim().replace(/^(['"])(.*)\1$/, '$2'))
    }
  }
  // A database elsewhere among them: which service uses it, Vecdo does not know.
  for (const value of Object.values(env)) {
    for (const [address] of value.matchAll(/\b(postgres(ql)?|mysql|mariadb|mongodb(\+srv)?|rediss?):\/\/[^\s'"]+/gi)) {
      const hostname = hostOfAddress(address)
      if (hostname && !/[$%]/.test(hostname) && !isHere(hostname, true)) unknown = true
    }
  }
  return { env, unknown }
}

/**
 * Whether a container engine is the one of another computer, by its own options in front of its subcommand, like docker
 * -H ssh://server or a context of it, or by DOCKER_HOST. Not by the options of what runs in it, like sh -c.
 */
function engineElsewhere(program: string, args: readonly string[], at: Place): boolean {
  const own = args.slice(0, args.length - afterOptions(args, engineValues(program)).length)
  const options = program === 'podman' ? /^(-c|--connection|-r|--remote|--url|--host)(=|$)/ : /^(--host|--context)(=|$)/
  // Also with the value written on, like -Hssh://server or -cprod.
  if (own.some((word) => options.test(word) || /^-[Hc]/.test(word))) return true
  // The variables of the command, not those of Vecdo, which may name a local context like the one of Docker Desktop.
  const env = at.env ?? {}
  const context = env.DOCKER_CONTEXT ?? env.CONTAINER_CONNECTION
  const local = /^(default|desktop-linux|desktop-windows|colima|orbstack|rancher-desktop|podman-machine-default)$/
  return /^(tcp|ssh):/.test(env.DOCKER_HOST ?? env.CONTAINER_HOST ?? '') || (!!context && !local.test(context))
}
const DESTROYS_DATA =
  /\b(drop\s+(table|database|schema|view|column|type|role|user)\b|truncate\s+["\w]|delete\s+from\b|flushall|flushdb|dropDatabase|deleteMany)|\.drop\(/i
/** What changes a database without deleting from it: writing rows, its tables and its users. */
const CHANGES_DATA =
  /\b(insert\s+into|update\s+[\w."`[\]]+\s+set|alter\s+(table|database|schema|index|view|type|role|user|sequence)|create\s+(or\s+replace\s+)?(table|database|schema|index|view|function|trigger|type|role|user|extension|sequence)|grant|revoke|merge\s+into|copy\s+[\w."]+\s+from|insertOne|insertMany|updateOne|updateMany|replaceOne|bulkWrite|createCollection|renameCollection)\b/i

function concernsOfCall({ words, stdin }: Call, at: Place, depth: number, dialect: Dialect): Concern[] {
  if (depth > MAX_DEPTH) return []
  let rest = words
  // The variables that the program gets: of files, like of dotenv -e .env.production, and set in front of it, which win.
  const files: Record<string, string> = {}
  const set: Record<string, string> = {}
  const take = (word: string) => {
    const assignment = /^(\w+)=(.*)$/s.exec(word)
    if (assignment) set[assignment[1] ?? ''] = assignment[2] ?? ''
  }
  /** What the runners in front ask about themselves, like doppler run, which can show the secrets of Doppler. */
  const runners: Concern[] = []
  // What stands in front of the program that really runs.
  for (;;) {
    const [first = '', second = ''] = rest
    const runner = environmentRunner(rest, at.folder)
    if (SHELL_WORDS.has(first) || /^\w+=/.test(first)) {
      take(first)
      rest = rest.slice(1)
      // time -p of sh.
      if (first === 'time') while (/^-/.test(rest[0] ?? '')) rest = rest.slice(1)
    } else if (WRAPPERS.has(programOf(first))) {
      const wrapper = programOf(first)
      const values = WRAPPER_VALUES[wrapper]
      rest = rest.slice(1)
      while (/^(-.*|\w+=.*|\d+(\.\d+)?[smhd]?|\$\(\))$/.test(rest[0] ?? '')) {
        const word = rest[0] ?? ''
        const [option = ''] = word.split('=')
        // Variables of a substitution, like env $(cat .env.production | xargs), are unknown to Vecdo.
        if (word === '$()') at = { ...at, unknown: true }
        // A command given as one text, like npx -c "prisma migrate reset" or env -S "git push --force".
        const text = (option === '-S' || option === '--split-string') && wrapper === 'env'
        if (((['-c', '--call'].includes(option) && wrapper === 'npx') || text) && (word.split('=')[1] ?? rest[1])) {
          const given = word.includes('=') ? (word.split(/=(.*)/s)[1] ?? '') : (rest[1] ?? '')
          rest = text ? [...(callsIn(given, 'sh')[0]?.words ?? []), ...rest.slice(2)] : ['sh', '-c', given]
          break
        }
        take(word)
        rest = rest.slice(!word.includes('=') && takesValue(word, values) ? 2 : 1)
      }
    } else if (RUNNERS.has(`${first} ${second}`)) {
      // Its options, like -w api of npm exec or --env-file of uv run, and a command given as one text with -c.
      const options = rest.slice(2)
      rest = afterOptions(options, RUNNER_VALUES)
      const front = options.slice(0, options.length - rest.length)
      for (let i = 0; i < front.length; i++) {
        const [option = '', inline] = (front[i] ?? '').split(/=(.*)/s)
        const value = inline ?? front[i + 1] ?? ''
        if (option === '--env-file') {
          for (const [name, found] of Object.entries(variablesIn(value, at.folder) ?? {})) files[name] ??= found
        }
        if ((option === '-c' || option === '--call') && value) rest = ['sh', '-c', value]
      }
      if (rest[0] === '--') rest = rest.slice(1)
    } else if (runner) {
      // Like dotenv, which does not change a variable that is set already, unless it is told to.
      for (const [name, value] of Object.entries(runner.env)) {
        if (runner.override) set[name] = value
        else if (!(name in set) && !(name in (at.env ?? {}))) files[name] ??= value
      }
      if (runner.reach === 'remote') at = { ...at, remote: true }
      else if (runner.reach === 'unknown') at = { ...at, unknown: true }
      const asked = RULES[programOf(first)]?.(rest.slice(1, rest.length - runner.rest.length), { ...at, env: set })
      if (asked)
        runners.push({ ...asked, rule: asked.rule ?? rest.slice(0, rest.length - runner.rest.length).join(' ') })
      rest = runner.rest
    } else break
  }
  return [...runners, ...concernsOfProgram(rest, { ...files, ...set }, at, stdin, depth, dialect)]
}

/** What the program of a call does, after what stands in front of it. `own`: the variables that it gets. */
function concernsOfProgram(
  rest: string[],
  own: Record<string, string>,
  at: Place,
  stdin: string,
  depth: number,
  dialect: Dialect,
): Concern[] {
  const [path = '', ...args] = rest
  // PowerShell and cmd do not tell capitals from small letters in the names of programs. A version of a package, like
  // prisma@5 of npx, is the same program.
  const named = (dialect === 'sh' ? programOf(path) : programOf(path).toLowerCase()).replace(/(?<=.)@[^/@]*$/, '')
  const program = ALIASES[named] ?? named

  if (program === 'powershell' || program === 'pwsh') {
    const inner = powerShellScript(args) ?? (stdin || null)
    return inner ? concernsAt(inner, { ...at, dialect: 'powershell' }, depth + 1) : []
  }
  if (program === 'cmd') {
    const option = args.findIndex((arg) => /^\/[ck]$/i.test(arg))
    const inner = option >= 0 ? args.slice(option + 1).join(' ') : stdin
    return inner ? concernsAt(inner, { ...at, dialect: 'cmd' }, depth + 1) : []
  }
  if (program === 'invoke-expression' || program === 'iex') {
    return concernsAt(args.join(' '), { ...at, dialect: 'powershell' }, depth + 1)
  }
  // A script of the project, named with its folder, like .\deploy.ps1: what it runs counts. Not npm.cmd of PATH.
  const isScript = /^(\.{0,2}[\\/]|[a-z]:[\\/])/i.test(path)
  if (isScript && /\.ps1$/i.test(path)) {
    return concernsAt(read(path, at.folder) ?? '', { ...at, dialect: 'powershell' }, depth + 1)
  }
  if (isScript && /\.(cmd|bat)$/i.test(path)) {
    return concernsAt(read(path, at.folder) ?? '', { ...at, dialect: 'cmd' }, depth + 1)
  }

  if (SHELLS.has(program)) {
    const option = args.findIndex((arg) => /^-\w*c\w*$/.test(arg))
    const inner =
      option >= 0
        ? args[option + 1]
        : stdin ||
          read(
            args.find((arg) => !arg.startsWith('-')),
            at.folder,
          )
    return inner ? concernsAt(inner, { ...at, dialect: 'sh', env: { ...at.env, ...own } }, depth + 1) : []
  }
  if (program === 'eval')
    return concernsAt(args.join(' '), { ...at, dialect: 'sh', env: { ...at.env, ...own } }, depth + 1)
  if (/^\.{0,2}\//.test(path) && /\.(ba|z)?sh$/.test(path)) {
    return concernsAt(read(path, at.folder) ?? '', { ...at, dialect: 'sh', env: { ...at.env, ...own } }, depth + 1)
  }
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(program)) {
    return concernsOfPackage(program, args, { ...at, env: { ...at.env, ...own } }, depth)
  }

  const here = { ...at, env: { ...at.env, ...own } }
  const concern = RULES[program]?.(args, here) ?? (at.computer ? (COMPUTER_RULES[program]?.(args, here) ?? null) : null)
  const found: Concern[] = concern ? [{ ...concern, rule: concern.rule ?? [program, ...args].join(' ') }] : []
  // What runs in a container, on this computer or on the one of its engine, or on a server of Heroku, counts too.
  const inner = innerCommand(program, args, here, own)
  if (inner) found.push(...concernsOfCall({ words: inner.words, stdin }, inner.at, depth + 1, 'sh'))
  return found
}

/** `npm run something`, where what counts is the command behind it. */
function concernsOfPackage(program: string, args: string[], at: Place, depth: number): Concern[] {
  if (args.includes('--dry-run') || args.includes('--help')) return []
  const folders = ['-C', '--dir', '--prefix', '--cwd']
  const packages = ['-F', '--filter', '--workspace', ...(program === 'npm' ? ['-w'] : [])]
  const values = ['--reporter', '--loglevel', '--registry', '--store-dir', '--color']
  let place = at
  let words: string[] = []
  /** Where each of `words` is in `args`. */
  let places: number[] = []
  for (let i = 0; i < args.length; i++) {
    const [option = '', value] = args[i]?.split('=', 2) ?? []
    if (!option.startsWith('-')) {
      words.push(option)
      places.push(i)
    }
    if (folders.includes(option)) place = inFolder(place, value ?? args[i + 1] ?? '')
    if (value === undefined && [...folders, ...packages, ...values].includes(option)) i++
  }
  if (words[0] === 'workspace') {
    // of yarn
    words = words.slice(2)
    places = places.slice(2)
  }
  // What a package manager runs from the packages of the project: pnpm exec, pnpm dlx, yarn exec, bun x and npm exec.
  if (['exec', 'dlx', 'x'].includes(words[0] ?? '') && places[1] !== undefined) {
    return concernsOfCall(
      { words: args.slice(places[1]).filter((arg) => arg !== '--'), stdin: '' },
      place,
      depth + 1,
      'sh',
    )
  }
  const at0 = words[0] === 'run' || words[0] === 'run-script' ? 1 : 0
  const name = words[at0] ?? ''
  const from = places[at0] ?? -1
  let scripts: Record<string, string> = {}
  try {
    scripts = JSON.parse(read('package.json', place.folder) ?? '{}').scripts ?? {}
  } catch {
    // Not valid right now, the agent may be editing it.
  }
  const script = Object.hasOwn(scripts, name) && scripts[name]
  // The words after the name of a script go to its command, like pnpm prisma migrate reset to "prisma": "dotenv -- prisma".
  const extra = from < 0 ? [] : args.slice(from + 1).filter((arg, i) => i > 0 || arg !== '--')
  if (script) return concernsAt([script, ...extra.map(quoted)].join(' '), { ...place, dialect: 'sh' }, depth + 1)
  // A tool of the project that pnpm, yarn or bun run by its name, like pnpm prisma migrate reset: what it does counts,
  // also of one that runs another, like pnpm dotenv -e .env.production -- prisma.
  const runsBins = program !== 'npm' && !(program === 'pnpm' && words[0] === 'run')
  const isTool = Object.hasOwn(RULES, name) || WRAPPERS.has(name) || environmentRunner([name, ...extra], place.folder)
  if (runsBins && from >= 0 && isTool) {
    return concernsOfCall({ words: args.slice(from), stdin: '' }, place, depth + 1, 'sh')
  }
  const concern = registry(words, place) ?? byName([name], place)
  return concern ? [{ ...concern, rule: concern.rule ?? [program, ...args].join(' ') }] : []
}

/** A word for a shell, in quotes when it has to be. */
const quoted = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)

function read(file: string | undefined, cwd: string): string | null {
  try {
    // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
    return readItself(resolve(cwd, file ?? ''), { limit: 200_000, follow: true })?.toString('utf8') ?? null
  } catch {
    return null
  }
}

type Rule = (args: string[], at: Place) => Concern | null

const push = (title: string): Concern => ({ category: 'push', title })
const publish = (title: string): Concern => ({ category: 'publish', title })
const deploy = (title: string): Concern => ({ category: 'deploy', title })
const data = (title: string): Concern => ({ category: 'data', title })
const history = (title: string): Concern => ({ category: 'history', title })
const secret = (title: string): Concern => ({ category: 'secret', title })

/** Asks for everything except the words that only look. */
const unless = (concern: Concern, ...harmless: string[]): Rule => {
  const words = new Set([...harmless, 'help', 'version', 'login', 'logout', 'whoami', 'auth'])
  return (args) => {
    if (args.some((arg) => ['--help', '-h', '--version', '-v', '--dry-run'].includes(arg))) return null
    const verbs = args.filter((arg) => !arg.startsWith('-'))
    return verbs.length > 0 && verbs.slice(0, 2).some((verb) => words.has(verb)) ? null : concern
  }
}

/** Asks when the arguments start with one of the given words, like "compose down". */
const when = (...cases: [RegExp, Concern][]): Rule => {
  return (args) => {
    if (args.includes('--dry-run') || args.includes('--help')) return null
    const line = args.join(' ')
    return cases.find(([pattern]) => pattern.test(line))?.[1] ?? null
  }
}

/**
 * Whether a folder is in a checkout that a folder of the task was made from. That one belongs to the user, and is usually
 * on the main branch.
 */
function isOfUser({ workspace, folder }: Place): boolean {
  const isInside = (parent: string) => isWithin(real(parent), real(folder))
  if (workspace.some(isInside)) return false
  return workspace.some((task) => {
    const checkout = /^gitdir: (.+)\/\.git\/worktrees\//.exec(read('.git', task) ?? '')?.[1]
    return checkout !== undefined && isInside(checkout)
  })
}

function real(path: string): string {
  try {
    return realPath(path)
  } catch {
    return path
  }
}

const CHANGES_CHECKOUT = new Set(
  'am apply checkout cherry-pick clean commit merge mv pull rebase reset restore revert rm stash switch'.split(' '),
)

const git: Rule = (all, start) => {
  let args = all
  let at = start
  while (args[0]?.startsWith('-')) {
    if (args[0] === '-C' || args[0] === '--work-tree') at = inFolder(at, args[1] ?? '')
    args = args.slice(['-C', '-c', '--git-dir', '--work-tree'].includes(args[0]) ? 2 : 1)
  }
  const [command = '', ...rest] = args
  const has = (...options: string[]) => rest.some((arg) => options.includes(arg))
  if (CHANGES_CHECKOUT.has(command) && isOfUser(at) && !forwardToServer(command, rest, at)) {
    return history('Change your own checkout of the project?')
  }
  switch (command) {
    case 'fetch': {
      // Like git fetch origin main:main, which only moves main forward to the server's. Not with + or --force, and not
      // from this repository itself, like git fetch . HEAD:main, which puts the work of the task on main.
      const intoMain = rest.filter((arg) => /:(refs\/heads\/)?(main|master)$/.test(arg))
      const [remote] = rest.filter((arg) => !arg.startsWith('-'))
      const forced = has('--force', '-f') || intoMain.some((arg) => arg.startsWith('+'))
      return intoMain.length > 0 && (forced || remote === '.' || remote === undefined)
        ? history('Change the main branch?')
        : null
    }
    case 'push': {
      if (has('--dry-run', '-n')) return null
      if (has('--delete', '-d') || rest.some((arg) => /^:./.test(arg))) return data('Delete a branch on the server?')
      const forced = rest.some((arg) => /^(-f|--force.*|--mirror|\+.+)$/.test(arg))
      // Not the same category, so that a standing permission to push does not cover it.
      if (forced) return data('Push and overwrite what is on the server?')
      const current = ownBranch(at)
      const targets = pushTargets(rest, current)
      if (current && targets?.every((target) => target === current))
        return { ...push('Push its own branch?'), own: true, rule: 'git push of its own branch' }
      return { ...push('Push to the server?'), ...(targets ? { rule: `git push to ${targets.join(' ')}` } : {}) }
    }
    case 'switch':
    case 'checkout':
      return has('main', 'master') && !has('--', '-b', '-B', '-c', '-C')
        ? history('Work directly on the main branch?')
        : null
    case 'branch':
      return has('-D', '-M', '-f', '--force') ? history('Delete or move a branch?') : null
    case 'update-ref':
    case 'filter-branch':
    case 'filter-repo':
      return history('Rewrite the git history?')
    case 'reflog':
      return has('expire', 'delete') ? history('Delete the git history that is needed to undo?') : null
    case 'gc':
      return rest.some((arg) => arg.startsWith('--prune'))
        ? history('Delete the git history that is needed to undo?')
        : null
    case 'stash':
      return has('drop', 'clear') ? history('Delete stashed changes?') : null
    case 'worktree':
      return has('remove', 'prune') ? history('Delete a worktree?') : null
  }
  return null
}

const gh: Rule = (args, at) => {
  const [group = '', verb = ''] = args.filter((arg) => !arg.startsWith('-'))
  const has = (...options: string[]) => args.some((arg) => options.includes(arg))
  if (group === 'api') {
    const writes = args.some((arg) => /^(-f|-F|--field|--raw-field|--input)/.test(arg))
    const method = /(?:-X|--method)[ =]?(\w+)/.exec(args.join(' '))?.[1]?.toUpperCase()
    return (method ?? (writes ? 'POST' : 'GET')) === 'GET' ? null : push('Change something on GitHub?')
  }
  // Its own pull request can be closed again, like its branch can be deleted.
  if (group === 'pr' && verb === 'create') return { ...push('Open a pull request?'), own: true, rule: 'gh pr create' }
  if (group === 'pr' && (verb === 'edit' || verb === 'ready'))
    return { ...push('Change a pull request?'), own: true, rule: `gh pr ${verb}` }
  if (group === 'pr' && verb === 'merge')
    return {
      ...push('Merge the pull request?'),
      rule: args.includes('--admin') ? 'gh pr merge --admin' : 'gh pr merge',
    }
  if (group === 'release' && verb === 'create') return { ...publish('Publish a release?'), rule: 'gh release create' }
  if (group === 'repo' && verb === 'delete') return data('Delete the repository on GitHub?')
  if (group === 'auth' && (verb === 'token' || (verb === 'status' && has('-t', '--show-token')))) {
    return secret('Show the key of GitHub?')
  }
  const looks = ['view', 'list', 'status', 'diff', 'checks', 'watch', 'download', 'clone', 'checkout', 'browse']
  const concern = unless(
    push('Change something on GitHub?'),
    ...looks,
    'search',
    'config',
    'alias',
    'extension',
    'completion',
  )(args, at)
  // Like a comment on any issue or pull request. A call of the API stays this one call.
  return concern && group && verb ? { ...concern, rule: `gh ${group} ${verb}` } : concern
}

/**
 * Whether a command only moves the checkout forward to the commits of the server, like git pull --ff-only or git merge
 * --ff-only origin/main, which needs no permission, as the owner decided on 2026-12-10: git refuses when it would lose
 * work. Not to a branch of this computer, like that of the task, which would put its work in the user's checkout.
 */
function forwardToServer(command: string, args: string[], at: Place): boolean {
  if (!args.includes('--ff-only')) return false
  const refs = args.filter((arg) => !arg.startsWith('-'))
  if (command === 'pull') return refs[0] !== '.'
  if (command !== 'merge' || refs.length === 0) return false
  const remotes = [...(read('.git/config', at.folder) ?? '').matchAll(/^\s*\[remote "([^"]+)"\]/gm)].map(
    (match) => match[1] ?? '',
  )
  return refs.every((ref) =>
    (remotes.length > 0 ? remotes : ['origin', 'upstream']).some((name) => ref.startsWith(`${name}/`)),
  )
}

/** Branches that others work on too. A push to them is never only the task's own business. */
const SHARED =
  /^(main|master|trunk|develop|development|dev|staging|stage|production|prod|release|gh-pages)$|^(release|hotfix)\//

/**
 * The branch that a worktree of the task is on, when the command runs in it and the branch is not one that others work
 * on too, like main or the default branch of the server.
 */
function ownBranch({ workspace, folder }: Place): string | null {
  const task = workspace.find((path) => isWithin(real(path), real(folder)))
  if (!task) return null
  const pointer = /^gitdir: (.+)$/m.exec(read('.git', task) ?? '')?.[1]?.trim()
  const gitDir = pointer ? resolve(task, pointer) : join(task, '.git')
  const branch = /^ref: refs\/heads\/(.+)$/m.exec(read('HEAD', gitDir) ?? '')?.[1]?.trim()
  if (!branch || SHARED.test(branch)) return null
  const common = resolve(gitDir, read('commondir', gitDir)?.trim() ?? '.')
  const defaults = /^ref: refs\/remotes\/[^/]+\/(.+)$/m
    .exec(read('refs/remotes/origin/HEAD', common) ?? '')?.[1]
    ?.trim()
  return branch === defaults ? null : branch
}

/**
 * The branches a `git push` writes to: those of its refspecs, or the branch it is on without any. `null` when that is
 * unclear, like for tags or all branches.
 */
function pushTargets(args: string[], current: string | null): string[] | null {
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (['--all', '--branches', '--tags', '--follow-tags', '--mirror', '--prune'].includes(arg)) return null
    if (['--repo', '-o', '--push-option', '--receive-pack', '--exec'].includes(arg)) i++
    else if (!arg.startsWith('-')) words.push(arg)
  }
  const refspecs = words.slice(1) // after the remote
  if (refspecs.length === 0) return current ? [current] : null
  const targets = refspecs.map((spec) => {
    const target = spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec
    return target === 'HEAD' || target === '' ? current : target.replace(/^refs\/heads\//, '')
  })
  return targets.every((target): target is string => target !== null && !target.startsWith('refs/')) ? targets : null
}

const registry = when([/^(npm )?(publish|unpublish|deprecate)\b/, publish('Publish a package?')])
/** For tasks that are defined where this does not look. */
const byName = when([
  /(^|[\s:#])((deploy|publish|release)(:\S*)?|deploy[-_]\S*)(\s|$)/,
  deploy('Run this? By its name it deploys or publishes.'),
])
/**
 * Docker and Podman. Deleting volumes by their name or of the project of compose is told, as the owner decided on
 * 2026-12-10, since they are on this computer and the project makes them again. Pruning deletes those of all projects,
 * so it is asked, and so is everything on an engine of another computer.
 */
const containers =
  (program: string): Rule =>
  (args, at) =>
    containersOf(program, args, at)
function containersOf(program: string, args: string[], at: Place): Concern | null {
  if (args.includes('--dry-run') || args.includes('--help')) return null
  // Its subcommand after its global options, like docker --context prod system prune.
  const line = (program === 'docker-compose' ? ['compose', ...args] : afterOptions(args, engineValues(program))).join(
    ' ',
  )
  if (/^(image )?push\b/.test(line)) return publish('Publish an image?')
  const prunes = /^(volume prune|system prune)\b/.test(line)
  const named = /^volume (rm|remove)\b/.test(line) || /^compose\b.* down\b.*( -v| --volumes)\b/.test(line)
  if (!prunes && !named) return null
  const asked = data('Delete Docker data?')
  const elsewhere = engineElsewhere(program, args, at)
  if (prunes || elsewhere || at.computer) return asked
  return {
    ...asked,
    told: toldDeleting('Deletes Docker volumes on this computer with their data', `docker ${line}`, at),
  }
}

/**
 * A tool that changes a database by the settings of the project, like prisma or rails: deleting data is told when the
 * database is on this computer and asked otherwise, and changing it is asked when it is known to be elsewhere. `asks`:
 * changes that are asked also where Vecdo cannot tell, like prisma migrate deploy, which is how production is changed.
 */
const databaseTool =
  (
    tool: string,
    deletes: RegExp,
    changes: RegExp | null = null,
    asks: RegExp | null = null,
    /** The SQL that it runs, like of prisma db execute, from its file or its line. */
    sqlOf: ((args: string[], at: Place) => string) | null = null,
  ): Rule =>
  (args, at) => {
    if (args.includes('--dry-run') || args.includes('--help')) return null
    const line = args.join(' ')
    const drops = deletes.test(line) || DESTROYS_DATA.test(sqlOf?.(args, at) ?? '')
    if (!drops && !changes?.test(line) && !asks?.test(line)) return null
    const where: Where = at.remote
      ? 'elsewhere'
      : at.unknown
        ? 'unknown'
        : toolWhere(tool, args, at.env ?? {}, at.folder, at.workspace[0] ?? at.folder, at.container === true)
    if (drops) {
      if (where !== 'here' || at.computer) return sql
      return { ...sql, told: toldDeleting('Deletes data of a database on this computer', `${tool} ${line}`, at) }
    }
    if (where === 'elsewhere') return data('Change a database elsewhere?')
    return where === 'unknown' && asks?.test(line) ? data('Change the database?') : null
  }
const cloud: Rule = (args) => {
  const reads =
    /^(list|ls|describe|get|show|help|version|info|lookup|wait|tail|filter|sts|configure|config|sso|auth|login)/
  const verbs = args.filter((arg) => !arg.startsWith('-') && !arg.includes('/')).slice(0, 4)
  return verbs.length === 0 || verbs.some((verb) => reads.test(verb)) ? null : deploy('Change something in the cloud?')
}
/**
 * ssh. A command on the other computer that only reads, like tail of a log, needs no permission, as the owner decided on
 * 2026-12-10. Everything else is asked, also a shell without a command, since what it will do cannot be known.
 */
const otherComputer: Rule = (args) => {
  const withValue = /^-[bcDEeFIiJLlmOopQRSWw]$/
  let i = 0
  while (i < args.length && args[i]?.startsWith('-')) i += withValue.test(args[i] ?? '') ? 2 : 1
  const remote = args.slice(i + 1).join(' ')
  return remote && readsOnly(remote) ? null : deploy('Run this on another computer?')
}

/** Programs that only show something, here or on another computer, with what they may be asked to show. */
const READERS: Record<string, RegExp | null> = {
  cat: null,
  head: null,
  tail: null,
  less: null,
  ls: null,
  df: null,
  du: null,
  free: null,
  uptime: null,
  uname: null,
  whoami: null,
  id: null,
  hostname: null,
  ps: null,
  pwd: null,
  grep: null,
  egrep: null,
  rg: null,
  wc: null,
  stat: null,
  file: null,
  date: null,
  sort: null,
  uniq: null,
  cut: null,
  which: null,
  echo: null,
  journalctl: null,
  find: /^(?!.*\s-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b)/,
  systemctl: /^(status|is-active|is-enabled|is-failed|list-units|list-timers|show)\b/,
  docker: /^((container|image) )?(ps|logs|inspect|images|ls|stats|top|version|info|port)\b/,
  kubectl: /^(get|describe|logs|top|version|explain|api-resources)\b/,
  git: /^(log|status|show|diff|rev-parse|remote -v|describe|blame)\b/,
}

/**
 * Whether a command, like one for another computer, only reads: each of its programs only shows something, nothing is
 * written into a file, and SQL in it neither deletes nor changes. Passwords and keys are not read either.
 */
function readsOnly(command: string): boolean {
  const writes = command.replace(/\d*>&\d+/g, '').replace(/\d*>\s*\/dev\/null/g, '')
  if (/>/.test(writes) || DESTROYS_DATA.test(command) || CHANGES_DATA.test(command)) return false
  return callsIn(command).every(({ words }) => {
    const [program = '', ...rest] = words[0] === 'sudo' ? words.slice(1).filter((word) => !word.startsWith('-')) : words
    const name = programOf(program)
    if (DATABASE_CLIENTS.has(name)) return true
    if (!Object.hasOwn(READERS, name)) return false
    const allowed = READERS[name]
    if (allowed && !allowed.test(rest.join(' '))) return false
    return !rest.some((word) => SECRET_FILES.some((pattern) => pattern.test(word.replace(/^~\//, ''))))
  })
}
/**
 * scp and rsync. Copying from another computer only reads there, as the owner decided on 2026-12-10, and needs no
 * permission. Copying to it, or deleting what was copied there, is asked.
 */
const copy: Rule = (args) => {
  const withValue = new Set(['-c', '-D', '-F', '-i', '-J', '-l', '-o', '-P', '-S', '-X', '-e', '-f', '-B', '-T'])
  const words: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (withValue.has(arg)) i++
    else if (!arg.startsWith('-')) words.push(arg)
  }
  const isRemote = (word: string) => /^rsync:\/\//.test(word) || /^([\w.-]+@)?[\w.-]{2,}:/.test(word)
  const target = words.at(-1)
  if (target === undefined || !words.some(isRemote)) return null
  if (isRemote(target) || args.some((arg) => arg.startsWith('--remove-source-files'))) {
    return deploy('Copy files to another computer?')
  }
  return null
}
const sql = data('Delete database data?')
/** What deletes data in rails and rake: also truncating every table, purging and planting the seed again. */
/** manage.py of Django: flush and reset_db delete the data of its database. */
const django = databaseTool('django', /^(flush|reset_db|sqlflush)\b/, /^migrate\b/)
const djangoOf = (args: string[], at: Place) =>
  basename(args[0] ?? '') === 'manage.py' ? django(args.slice(1), at) : null
const RAILS_DELETES =
  /^db:(drop|reset|setup|migrate:(reset|down|redo)|rollback|schema:load|truncate_all|purge|seed:replant)\b|^db:migrate\b.*\bVERSION=0\b|^runner\b.*\b(delete_all|destroy_all|delete_by|destroy_by|drop_table|truncate)\b/
const site = deploy('Deploy?')

/** Commands that show a password, a key or a token, which agents never read, as the owner decided on 2026-12-10. */
const keys = (title: string, ...cases: RegExp[]): Rule => {
  return (args) => (cases.some((pattern) => pattern.test(args.join(' '))) ? secret(title) : null)
}

/**
 * Files in the home folder with passwords, keys and tokens: of ssh, of cloud tools and CLIs, of the logins of the agents
 * and of browsers. Reading everything else needs no permission, as the owner decided on 2026-12-10.
 */
const SECRET_FILES = [
  /^(\.ssh|\.aws|\.azure|\.gnupg|\.password-store|\.config\/gcloud|Library\/Keychains)\/?$/,
  /^\.ssh\/(?!.*\.pub$|config$|known_hosts|authorized_keys)./,
  /^\.aws\/(credentials|sso\/cache\/)/,
  /^\.config\/gcloud\/(credentials\.db|access_tokens\.db|application_default_credentials\.json|legacy_credentials\/)/,
  /^\.azure\/(msal_token_cache|accessTokens\.json)/,
  /^\.(netrc|git-credentials|npmrc|pypirc|pgpass|my\.cnf)$/,
  /^\.config\/(gh\/hosts\.yml|hub)$/,
  /^\.docker\/config\.json$/,
  /^\.kube\/config$/,
  /^\.cargo\/credentials(\.toml)?$/,
  /^\.gem\/credentials$/,
  /^\.terraform\.d\/credentials\.tfrc\.json$/,
  /^\.(gnupg|password-store)\//,
  /^\.claude\/\.credentials\.json$/,
  /^\.codex\/auth\.json$/,
  /^\.gemini\/oauth_creds\.json$/,
  /^Library\/Keychains\//,
  /\/(Cookies|Login Data|Web Data)$/,
]

/** Programs that show or copy what a file holds, like cat or cp, asked about when the file has keys in it. */
const showsFiles: Rule = (args, at) => {
  const home = homedir()
  const secretIn = (path: string) => {
    const whole = placeOf(path, at)
    // With / also on Windows, like the patterns.
    const inHome = whole.slice(home.length + 1).replaceAll('\\', '/')
    return isWithin(home, whole) && SECRET_FILES.some((pattern) => pattern.test(inHome))
  }
  return operands(args).some(secretIn) ? secret('Read a password or key?') : null
}

const RULES: Record<string, Rule> = {
  git,
  gh,
  make: byName,
  just: byName,
  task: byName,
  turbo: byName,
  nx: byName,
  cargo: when([/^(publish|yank)\b/, publish('Publish a package?')]),
  gem: when([/^(push|yank)\b/, publish('Publish a package?')]),
  twine: when([/^upload\b/, publish('Publish a package?')]),
  uv: when([/^publish\b/, publish('Publish a package?')]),
  poetry: when([/^publish\b/, publish('Publish a package?')]),
  dart: when([/^pub publish\b/, publish('Publish a package?')]),
  flutter: when([/^pub publish\b/, publish('Publish a package?')]),
  pod: when([/^trunk push\b/, publish('Publish a package?')]),
  vsce: when([/^publish\b/, publish('Publish the extension?')]),
  eas: when([/^(submit|update)\b/, publish('Send the app to users?')]),
  fastlane: () => publish('Run fastlane? It can send the app to users.'),
  docker: containers('docker'),
  // docker-compose and podman-compose, the older programs of compose.
  'docker-compose': containers('docker-compose'),
  podman: containers('podman'),
  vercel: unless(
    site,
    'ls',
    'list',
    'logs',
    'inspect',
    'env',
    'dev',
    'build',
    'link',
    'pull',
    'git',
    'teams',
    'switch',
  ),
  netlify: when([/^(deploy|sites:delete|env:(set|unset))\b/, site]),
  wrangler: when([/^(deploy|publish|delete|rollback)\b/, site], [/^d1 .*--remote\b/, sql], [/^secret\b/, site]),
  firebase: when([/^(deploy|hosting:disable|firestore:delete|database:remove)\b/, site]),
  fly: unless(site, 'status', 'logs', 'apps', 'list', 'info', 'proxy'),
  flyctl: unless(site, 'status', 'logs', 'apps', 'list', 'info', 'proxy'),
  railway: when([/^(up|down|redeploy|delete)\b/, site]),
  heroku: when(
    [/^pg:(reset|push|copy|backups:(restore|delete))\b/, sql],
    [/^(container:release|apps:destroy|releases:rollback|run)\b/, site],
  ),
  supabase: (args, at) =>
    when([/^(functions deploy|secrets set|projects delete)\b/, site])(args, at) ??
    databaseTool('supabase', /^db reset\b/, /^db push\b/)(args, at),
  serverless: when([/^(deploy|remove)\b/, site]),
  sls: when([/^(deploy|remove)\b/, site]),
  sst: when([/^(deploy|remove)\b/, site]),
  cdk: when([/^(deploy|destroy)\b/, site]),
  // Also after their global options, like terraform -chdir=infra/prod apply.
  terraform: (args, at) =>
    when([/^(apply|destroy|import|state (rm|push))\b/, deploy('Change the servers?')])(afterOptions(args), at),
  tofu: (args, at) =>
    when([/^(apply|destroy|import|state (rm|push))\b/, deploy('Change the servers?')])(afterOptions(args), at),
  terragrunt: (args, at) =>
    when([/^(run-all )?(apply|destroy|import|state (rm|push))\b/, deploy('Change the servers?')])(
      afterOptions(args),
      at,
    ),
  pulumi: (args, at) =>
    when([/^(up|update|destroy|down|dn)\b/, deploy('Change the servers?')])(
      afterOptions(args, GLOBAL_VALUES.pulumi),
      at,
    ),
  'ansible-playbook': () => deploy('Change the servers?'),
  kubectl: (args, at) => {
    // Its subcommand after its global options, like kubectl -n production delete deployment api.
    const rest = afterOptions(args, GLOBAL_VALUES.kubectl)
    // What runs in a container of the cluster, after --, needs no permission when it only reads.
    const end = rest.indexOf('--')
    if (rest[0] === 'exec' && end > 0 && readsOnly(rest.slice(end + 1).join(' '))) return null
    return when([
      /^(apply|delete|create|replace|patch|scale|rollout (restart|undo)|drain|edit|set|exec)\b/,
      deploy('Change the cluster?'),
    ])(rest, at)
  },
  helm: (args, at) =>
    when(
      [/^(install|upgrade|uninstall|un|delete|del|rollback)\b/, deploy('Change the cluster?')],
      [/^push\b/, publish('Publish a chart?')],
    )(afterOptions(args, GLOBAL_VALUES.helm), at),
  ssh: otherComputer,
  diskutil: when([
    /^(erase\w*|zeroDisk|randomDisk|secureErase|reformat|partitionDisk|apfs (deleteVolume|deleteContainer|eraseVolume))\b/,
    data('Erase a disk?'),
  ]),
  tmutil: when([/^(delete|deletelocalsnapshots|thinlocalsnapshots)\b/, data('Delete backups of Time Machine?')]),
  security: when([
    /^(find-(generic|internet)-password|dump-keychain|export)\b/,
    { category: 'secret', title: 'Read a password from the keychain?' },
  ]),
  scp: copy,
  rsync: copy,
  dropdb: (args, at) => {
    if (at.remote || at.unknown || dropdbWhere(args, at.env ?? {}) !== 'here' || at.computer) return sql
    return { ...sql, told: toldDeleting('Deletes a database on this computer', `dropdb ${args.join(' ')}`, at) }
  },
  prisma: databaseTool(
    'prisma',
    /^migrate reset\b|--accept-data-loss\b|--force-reset\b/,
    /^(db (push|execute)|migrate dev)\b/,
    /^migrate deploy\b/,
    (args, at) => {
      if (args[0] !== 'db' || args[1] !== 'execute') return ''
      const file = args.findIndex((arg) => arg === '--file' || arg.startsWith('--file='))
      const path = file < 0 ? undefined : (args[file]?.split('=')[1] ?? args[file + 1])
      return `${read(path, at.folder) ?? ''}\n${args.includes('--stdin') ? (at.line ?? '') : ''}`
    },
  ),
  'drizzle-kit': databaseTool('drizzle-kit', /^(drop|push\b.* --force)\b/, /^(push|migrate)\b/),
  sequelize: databaseTool('sequelize', /^db:(drop|migrate:undo|seed:undo)\b/, /^db:(migrate|seed)/),
  knex: databaseTool('knex', /^migrate:rollback\b/, /^(migrate:(latest|up)|seed:run)\b/),
  rails: databaseTool('rails', RAILS_DELETES, /^db:(migrate|seed)\b/),
  rake: databaseTool('rake', RAILS_DELETES, /^db:(migrate|seed)\b/),
  artisan: databaseTool('artisan', /^(migrate:(fresh|reset|refresh|rollback)|db:wipe)\b/, /^(migrate|db:seed)\b/),
  aws: (args, at) =>
    keys(
      'Show a password or key of AWS?',
      /^secretsmanager get-secret-value\b/,
      /^ssm get-parameters?\b.*--with-decryption/,
      /^configure (get|export-credentials)\b/,
      /^ecr get-login-password\b/,
    )(args, at) ?? cloud(args, at),
  gcloud: (args, at) =>
    keys(
      'Show a password or key of Google Cloud?',
      /^secrets versions access\b/,
      /^auth (print-access-token|print-identity-token|application-default print-access-token)\b/,
    )(args, at) ?? cloud(args, at),
  az: (args, at) =>
    keys(
      'Show a password or key of Azure?',
      /^keyvault secret (show|download)\b/,
      /^account get-access-token\b/,
    )(args, at) ?? cloud(args, at),
  op: keys('Show a password of 1Password?', /^(read|inject|item get|document get)\b/),
  ...Object.fromEntries(
    [
      'cat',
      'less',
      'more',
      'head',
      'tail',
      'bat',
      'base64',
      'xxd',
      'od',
      'hexdump',
      'strings',
      'cp',
      'ditto',
      'tar',
      'zip',
      'openssl',
      'jq',
      'yq',
    ].map((program) => [program, showsFiles]),
  ),
  vault: keys('Show a secret of Vault?', /^(read|kv get|kv\s+get)\b/),
  doppler: keys('Show the secrets of Doppler?', /^(secrets|run)\b/),
  php: (args, at) => (basename(args[0] ?? '') === 'artisan' ? (RULES.artisan?.(args.slice(1), at) ?? null) : null),
  // Laravel Sail runs artisan in its container.
  sail: (args, at) =>
    args[0] === 'artisan' ? (RULES.artisan?.(args.slice(1), { ...at, container: true }) ?? null) : null,
  // manage.py of Django.
  python: (args, at) => djangoOf(args, at),
  python3: (args, at) => djangoOf(args, at),
}

/**
 * In a chat of This computer, as the owner decided on 2026-12-10, everything outside the agent's own folder belongs to the
 * user and Vecdo keeps no copy of it: whatever deletes there is asked, with the command, also a cache, so that the user
 * sees what goes. Temporary folders stay free.
 */
const COMPUTER_RULES: Record<string, Rule> = {
  rm: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  rmdir: (args, at) => (deletesOutside(cmdOperands(operands(args)), at) ? data('Delete folders?') : null),
  unlink: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  srm: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  shred: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  trash: (args, at) => (deletesOutside(operands(args), at) ? data('Move to the Trash?') : null),
  // PowerShell and cmd of Windows, whose program names come here in small letters.
  'remove-item': (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  ri: (args, at) => (deletesOutside(operands(args), at) ? data('Delete files?') : null),
  del: (args, at) => (deletesOutside(cmdOperands(args), at) ? data('Delete files?') : null),
  erase: (args, at) => (deletesOutside(cmdOperands(args), at) ? data('Delete files?') : null),
  rd: (args, at) => (deletesOutside(cmdOperands(args), at) ? data('Delete folders?') : null),
  'trash-put': (args, at) => (deletesOutside(operands(args), at) ? data('Move to the Trash?') : null),
  gio: (args, at) =>
    args[0] === 'trash' && deletesOutside(operands(args.slice(1)), at) ? data('Move to the Trash?') : null,
  mv: (args, at) => {
    const [target] = operands(args).slice(-1)
    return target !== undefined && isInside(placeOf(target, at), join(homedir(), '.Trash'))
      ? data('Move to the Trash?')
      : null
  },
  find: (args, at) => {
    const deletes = args.some(
      (arg, n) =>
        arg === '-delete' ||
        (/^-(exec|execdir|ok|okdir)$/.test(arg) && /^(rm|rmdir|unlink|trash)$/.test(basename(args[n + 1] ?? ''))),
    )
    // The folders it searches come before its first test, like -name.
    const roots = args
      .slice(
        0,
        Math.max(
          0,
          args.findIndex((arg) => /^[-(!]/.test(arg)),
        ),
      )
      .filter(Boolean)
    return deletes && deletesOutside(roots.length > 0 ? roots : ['.'], at) ? data('Delete files?') : null
  },
  docker: (args, at) =>
    when([/^((container|image|builder|buildx|network|volume|system) )?(prune|rm|rmi)\b/, data('Delete Docker data?')])(
      afterOptions(args, GLOBAL_VALUES.docker),
      at,
    ),
  podman: (args, at) =>
    when([/^((container|image|builder|network|volume|system) )?(prune|rm|rmi)\b/, data('Delete Podman data?')])(
      afterOptions(args, GLOBAL_VALUES.docker),
      at,
    ),
  xcrun: when([/^simctl (delete|erase)\b/, data('Delete simulators?')]),
  brew: when([/^(cleanup|uninstall|remove|rm|rmtree|autoremove|untap)\b/, data('Remove what Homebrew installed?')]),
  osascript: (args) => (/\bempty\s+(the\s+)?trash\b/i.test(args.join(' ')) ? data('Empty the Trash?') : null),
}

/** The words of a command that are not its options. After "--" every word is one. */
function operands(args: string[]): string[] {
  const end = args.indexOf('--')
  const before = end === -1 ? args : args.slice(0, end)
  return [...before.filter((arg) => !arg.startsWith('-')), ...(end === -1 ? [] : args.slice(end + 1))]
}

/** The operands of a command of cmd, without its switches like /s, /q or /a:h. */
function cmdOperands(args: string[]): string[] {
  return operands(args).filter((arg) => !/^\/[a-z](:\S*)?$/i.test(arg))
}

/** Whether one of these paths is outside the folders of the task and the temporary folders, or cannot be known. */
function deletesOutside(paths: string[], at: Place): boolean {
  // /tmp and the like are temporary in sh, also in Git Bash on Windows, which keeps its own there. In PowerShell and cmd
  // /tmp is C:\tmp, a folder like any other.
  const temporary = at.dialect === 'sh' ? ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders'] : []
  const own = [...at.workspace, tmpdir(), ...temporary]
  return paths.some((path) => {
    if (/[$`]/.test(path.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, ''))) return true // a variable it cannot know
    const place = placeOf(path, at)
    // Resolved like the place, from the folder of the command, which on Windows puts /tmp on the drive of that folder
    // on both sides, like C:\tmp.
    return !own.some((folder) => isInside(place, resolve(at.folder, folder)))
  })
}

/** A path of a command as a whole path, with ~ and $HOME as the home folder. */
function placeOf(path: string, at: Place): string {
  return resolve(at.folder, path.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir()))
}

function isInside(path: string, folder: string): boolean {
  const whole = real(path)
  return [folder, real(folder)].some((parent) => `${whole}${sep}`.startsWith(`${parent}${sep}`))
}
