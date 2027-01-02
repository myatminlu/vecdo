import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { homedir, hostname, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { isEngineSocket } from './guard.ts'
import { listenersIn, probe } from './local-servers.ts'
import { withoutSecrets } from './masking.ts'
import { readItself } from './own-files.ts'
import { isInside } from './platform.ts'
import { ASSIGNMENT, type Call, isScriptName, ownWords, programOf } from './shell.ts'
import { behindPerl } from './shell-words.ts'

// What looks at this computer, for the tests that replace it.
export { listenersIn, probe }

/**
 * Where the data is that a command changes or deletes, as the owner decided on 2026-12-10: data of a database on this
 * computer is the project's to make again, so agents change and delete it without a question, and Vecdo tells the user
 * what went. "Here" is a short list of what is provably on this computer, as the review of #167 asked: a server of a
 * database that listens here itself, a container of the local Docker, or a file of the task. Everything else, also what
 * Vecdo cannot tell, is `unknown` and asked like elsewhere.
 */
export type Where = 'here' | 'elsewhere' | 'unknown'

/** The programs that talk to a database, whose own options say where it is. */
export const DATABASE_CLIENTS = new Set([
  'psql',
  'pgcli',
  'usql',
  'mysql',
  'mariadb',
  'mycli',
  'sqlite3',
  'litecli',
  'duckdb',
  'mongosh',
  'mongo',
  'redis-cli',
  'valkey-cli',
  'sqlcmd',
  'dropdb',
  'pg_restore',
  'mysqladmin',
])

/**
 * The images of databases, whose data the project makes again with its migrations and seed: a short list of the names
 * of their images, with any tag, as the re-review of the freedom fixes asked. Only whole names count, so that an image
 * like myorg/postgres-proxy, which may lead to a database elsewhere, is never taken for one.
 */
export const DATABASE_IMAGES =
  /(^|\/)(postgres|postgresql|postgis|pgvector|timescaledb(-ha)?|mysql|mysql-server|mariadb|percona(-server)?|mongo|mongodb|mongodb-(community|enterprise)-server|redis|redis-stack(-server)?|valkey|keydb|dragonfly|clickhouse|clickhouse-server|cockroach|azure-sql-edge|supabase\/postgres|mssql\/server)(:|@|$)/i

/** The programs of the engines of containers, which publish the ports of their containers on this computer. */
const ENGINES = /^(com\.docker\.back|com\.docker\.vpnk|vpnkit-bridge|docker-proxy|orbstack|OrbStack)/i

/** Servers of databases, and the programs with which the Docker of this computer publishes a port of a container. */
const SERVERS =
  /^(postgres|postmaster|mysqld|mariadbd|mariadb|redis-server|valkey-server|mongod|mongos|clickhouse|cockroach|sqlservr|com\.docker\.back|com\.docker\.vpnk|vpnkit-bridge|docker-proxy|orbstack)/i

/** Folders where servers of this computer keep their sockets. Others, like /cloudsql of a proxy of Google, are unknown. */
const SOCKET_FOLDERS = [
  '/tmp',
  '/private/tmp',
  '/var/run/postgresql',
  '/run/postgresql',
  '/var/pgsql_socket',
  '/var/run/mysqld',
  '/run/mysqld',
  '/opt/homebrew/var/mysql',
  '/usr/local/var/mysql',
]

/** Whether what listens on a port or a socket of this computer is a server here, or may lead elsewhere. */
/** What listened, for a few seconds, so that a line of several clients asks lsof once. */
const listened = new Map<string, { at: number; names: string[] | null; from: typeof probe.listener }>()

function listenerWhere(target: { port: number } | { socket: string }, before = false): Where {
  // Nothing to connect to, unless the line starts something before the client that may make it.
  if ('socket' in target && !existsSync(target.socket)) return before ? 'unknown' : 'here'
  const key = JSON.stringify(target)
  const kept = listened.get(key)
  const fresh = kept && kept.from === probe.listener && Date.now() - kept.at < 5_000
  const listening = fresh ? kept.names : probe.listener(target)
  if (!fresh) listened.set(key, { at: Date.now(), names: listening, from: probe.listener })
  if (listening === null) return 'unknown'
  if (listening.length === 0) {
    if (before) return 'unknown'
    // Something of another user, which lsof cannot see, may still answer.
    if ('port' in target) return probe.answers(target.port) ? 'unknown' : 'here'
    return 'unknown'
  }
  if (!listening.every((name) => SERVERS.test(name))) return 'unknown'
  // A port that Docker publishes is here only for a container of a database, not for a proxy to the cloud in one, like
  // cloud-sql-proxy or pgbouncer, as the re-review of the freedom fixes found.
  if ('port' in target && listening.some((name) => ENGINES.test(name))) {
    const images = probe.publishedImages(target.port)
    return images !== null && images.length > 0 && images.every((image) => DATABASE_IMAGES.test(image))
      ? 'here'
      : 'unknown'
  }
  return 'here'
}

/**
 * Who listens on a port or a socket of this computer now, looked at again and never as it was a moment ago: containers,
 * or a server that runs here by itself. `null` when nobody does, when Vecdo cannot tell, and when both do, since only one
 * of them answers.
 */
export function listenerNow(target: { port: number } | { socket: string }): 'container' | 'program' | null {
  const key = JSON.stringify(target)
  listened.delete(key)
  if (listenerWhere(target) !== 'here') return null
  const names = listened.get(key)?.names ?? []
  if (names.length === 0) return null
  const engines = names.filter((name) => ENGINES.test(name))
  return engines.length === 0 ? 'program' : engines.length === names.length ? 'container' : null
}

/** The names of this computer itself, and of its loopback. */
function isLoopback(host: string): boolean {
  // An address of IPv4 written as one of IPv6, like ::ffff:10.0.0.5, is that address of IPv4.
  const bare = host
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/^(0{0,4}:){0,5}:?ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '')
  if (/^(0{0,4}:){7}0{0,3}1$/.test(bare)) return true
  if (/^(localhost|0\.0\.0\.0|::1?|127(\.\d{1,3}){3})$/.test(bare) || bare.endsWith('.localhost')) return true
  const self = hostname().toLowerCase()
  return bare === self || bare === self.replace(/\.local$/, '') || bare === `${self}.local`
}

/** What a command connects to: a socket, a port of a host, a file, or what cannot be known. */
export type Target =
  | { kind: 'default'; port?: number }
  | { kind: 'socket'; path: string }
  | { kind: 'tcp'; host: string; port: number | null }
  | { kind: 'file'; path: string }
  | { kind: 'memory' }
  | { kind: 'unknown' }
  | { kind: 'elsewhere' }

/** The folders whose files are the task's, and where the command runs. */
export interface Place {
  folder: string
  task: readonly string[]
  /**
   * The line starts something before the client, like node fwd.js &, which may listen on the port by the time the
   * client runs: then that nothing listens now says nothing, as the re-review of the freedom fixes found.
   */
  before?: boolean
  /** The container that the client runs in, see `Client`. */
  container?: { of?: string; how?: 'compose' | 'exec' | 'run' }
  /** Hears of each database that `toolWhere` found by the settings of a tool, see `NamedDatabase`. */
  found?: (named: NamedDatabase) => void
}

/**
 * A database as the settings of a tool name it, for `databases-taken.ts`: where its server or its file is, and its name
 * and user, never its password. `files`: where a file of SQLite may be, which tools take from different folders.
 */
export interface NamedDatabase {
  engine: 'postgres' | 'mysql' | 'sqlite'
  target?: Target
  name?: string
  user?: string
  files?: string[]
}

/**
 * Whether a container is one of a database: a service of compose in the folder with an image of a database, a
 * container of such a service or with such an image, or one that runs such an image.
 */
function isDatabaseContainer(
  { of = '', how }: { of?: string; how?: 'compose' | 'exec' | 'run' },
  folder: string,
): boolean {
  if (of === '') return false
  if (how === 'run') return DATABASE_IMAGES.test(of)
  const services = composeImages(folder)
  if (how === 'compose') return DATABASE_IMAGES.test(services.get(of) ?? '')
  // A container by its name: of a service, like shop-db-1, or else what docker says of it.
  for (const [service, image] of services) {
    if (
      of === service ||
      new RegExp(`^[\\w.-]+[-_]${service.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[-_]\\d+$`).test(of)
    ) {
      return DATABASE_IMAGES.test(image)
    }
  }
  const image = probe.containerImage(of)
  return image !== null && DATABASE_IMAGES.test(image)
}

/**
 * The image that a build of compose makes, by the images that its Dockerfile starts FROM, as the re-review of the
 * freedom fixes asked: postgres:17 for build: ./db with FROM postgres:17. With more stages, an image that is not of a
 * database wins, so that a build with node in it never counts as a database. `undefined` when Vecdo cannot read it.
 */
export function builtImage(folder: string, context: string, dockerfile = 'Dockerfile'): string | undefined {
  const text = readSmall(resolve(folder, context, dockerfile))
  if (text === null) return undefined
  const stages = new Set<string>()
  const images: string[] = []
  for (const [, image = '', stage] of text.matchAll(/^[ \t]*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/gim)) {
    if (!stages.has(image.toLowerCase())) images.push(image)
    if (stage) stages.add(stage.toLowerCase())
  }
  return images.find((image) => !DATABASE_IMAGES.test(image)) ?? images.at(-1)
}

/** The services of the project of compose in a folder with their images, also by their container_name. */
function composeImages(folder: string): Map<string, string> {
  const images = new Map<string, string>()
  for (const file of ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']) {
    const text = readSmall(join(folder, file))
    if (text === null) continue
    let inServices = false
    let indent = -1
    let service = ''
    const built = new Map<string, { context: string; dockerfile?: string; inline?: boolean }>()
    const named = new Map<string, string>()
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\s+#.*$/, '')
      const content = line.trim()
      if (content === '' || content.startsWith('#')) continue
      const depth = line.length - line.trimStart().length
      if (depth === 0) {
        inServices = /^services:\s*$/.test(content)
        indent = -1
        continue
      }
      if (!inServices) continue
      if (indent === -1) indent = depth
      if (depth === indent) {
        service = /^([\w.-]+):\s*$/.exec(content)?.[1] ?? ''
        continue
      }
      const image = /^image:\s*["']?([^"'\s]+)/.exec(content)?.[1]
      if (image && service && !built.has(service)) images.set(service, image)
      // build: ./db, or its context: and dockerfile:, by the images that the Dockerfile starts FROM: what is built is
      // what the Dockerfile says, whatever image: calls it.
      if (service && /^build:/.test(content)) {
        built.set(service, { context: /^build:\s*["']?([^"'\s{]+)/.exec(content)?.[1] ?? '.' })
      }
      const build = built.get(service)
      if (build) {
        build.context = /^context:\s*["']?([^"'\s]+)/.exec(content)?.[1] ?? build.context
        build.dockerfile = /^dockerfile:\s*["']?([^"'\s]+)/.exec(content)?.[1] ?? build.dockerfile
        if (/^dockerfile_inline:/.test(content)) build.inline = true
      }
      const container = /^container_name:\s*["']?([\w.-]+)/.exec(content)?.[1]
      if (container && service) named.set(container, service)
    }
    for (const [service, build] of built) {
      images.set(service, build.inline ? '' : (builtImage(folder, build.context, build.dockerfile) ?? ''))
    }
    for (const [container, service] of named) images.set(container, images.get(service) ?? '')
  }
  return images
}

/** Where one target is. `inContainer`: the client runs in a container of the local Docker. */
function targetWhere(target: Target, client: string, inContainer: boolean, place: Place): Where {
  switch (target.kind) {
    case 'memory':
      return 'here'
    case 'unknown':
      return 'unknown'
    case 'elsewhere':
      return 'elsewhere'
    case 'file':
      return isTaskFile(target.path, place) ? 'here' : 'unknown'
    case 'default':
      if (!inContainer) return defaultWhere(client, target.port, place.before)
      // In a container of a database, its own server; in another one, like an api with PGHOST of production in its
      // settings, where it goes cannot be told, as the re-review of the freedom fixes found.
      return place.container && !isDatabaseContainer(place.container, place.folder) ? 'unknown' : 'here'
    case 'socket': {
      if (inContainer) return 'here'
      const folder = dirname(target.path)
      if (!SOCKET_FOLDERS.some((known) => folder === known || target.path === known)) return 'unknown'
      return listenerWhere({ socket: target.path }, place.before)
    }
    case 'tcp': {
      const host = target.host.toLowerCase()
      const port = target.port ?? DEFAULT_PORTS[client] ?? null
      if (/\.orb\.local$/.test(host) || host === 'host.orb.internal') return 'here'
      if (inContainer) {
        if (isLoopback(host)) return 'here'
        // Another container of the same project of compose, like db. Any other name may be found through the search
        // domains of this computer, like prod.example.com for prod.
        if (composeNames(place.folder).has(host)) return 'here'
      }
      if (host === '' || isLoopback(host) || /^(host|gateway)\.(docker|containers)\.internal$/.test(host)) {
        return port === null ? 'unknown' : listenerWhere({ port }, place.before)
      }
      return 'elsewhere'
    }
  }
}

const DEFAULT_PORTS: Record<string, number> = {
  psql: 5432,
  pgcli: 5432,
  usql: 5432,
  dropdb: 5432,
  pg_restore: 5432,
  mysql: 3306,
  mariadb: 3306,
  mycli: 3306,
  mysqladmin: 3306,
  'redis-cli': 6379,
  'valkey-cli': 6379,
  mongosh: 27017,
  mongo: 27017,
  sqlcmd: 1433,
}

/**
 * Where a client goes without a host: the socket of PostgreSQL or MySQL, or the port of the others on localhost. On
 * Windows PostgreSQL and MySQL go to localhost too. Without a socket they connect to nothing.
 */
function defaultWhere(client: string, given?: number, before = false): Where {
  const port = given ?? DEFAULT_PORTS[client]
  if (process.platform !== 'win32' && ['psql', 'pgcli', 'usql', 'dropdb', 'pg_restore'].includes(client)) {
    const sockets = ['/tmp', '/var/run/postgresql', '/run/postgresql'].map((folder) =>
      join(folder, `.s.PGSQL.${port ?? 5432}`),
    )
    const found = sockets.find((socket) => existsSync(socket))
    return found ? listenerWhere({ socket: found }, before) : before ? 'unknown' : 'here'
  }
  if (process.platform !== 'win32' && ['mysql', 'mariadb', 'mycli', 'mysqladmin'].includes(client)) {
    const found = ['/tmp/mysql.sock', '/var/run/mysqld/mysqld.sock', '/run/mysqld/mysqld.sock'].find((socket) =>
      existsSync(socket),
    )
    return found ? listenerWhere({ socket: found }, before) : before ? 'unknown' : 'here'
  }
  return port === undefined ? 'unknown' : listenerWhere({ port }, before)
}

/** The names that the containers of the project of compose in a folder have for each other: services and their names. */
function composeNames(folder: string): Set<string> {
  const names = new Set<string>()
  for (const file of ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']) {
    const text = readSmall(join(folder, file))
    if (text === null) continue
    let inServices = false
    let indent = -1
    for (const raw of text.split('\n')) {
      const line = raw.replace(/\s+#.*$/, '')
      const content = line.trim()
      if (content === '' || content.startsWith('#')) continue
      const depth = line.length - line.trimStart().length
      if (depth === 0) {
        inServices = /^services:\s*$/.test(content)
        indent = -1
        continue
      }
      if (!inServices) continue
      if (indent === -1) indent = depth
      const service = depth === indent ? /^([\w.-]+):\s*$/.exec(content)?.[1] : undefined
      const named = /^container_name:\s*["']?([\w.-]+)/.exec(content)?.[1]
      for (const name of [service, named]) if (name) names.add(name.toLowerCase())
    }
  }
  return names
}

/** A file of the task or of a temporary folder: a database there is the task's. */
export function isTaskFile(path: string, place: Place): boolean {
  if (/[$`%]/.test(path)) return false
  const whole = resolve(place.folder, path.replace(/^~(?=\/|$)/, homedir()))
  let real: string
  try {
    let existing = whole
    while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing)
    real = realpathSync(existing) + whole.slice(existing.length)
  } catch {
    return false
  }
  const folders = [...place.task, tmpdir(), '/tmp', '/private/tmp'].flatMap((folder) => {
    try {
      return [folder, realpathSync(folder)]
    } catch {
      return [folder]
    }
  })
  return folders.some((folder) => isInside(folder, real))
}

/** The value of the LAST of an option, like psql takes it: -h db, -hdb, --host db or --host=db. */
export function lastOption(args: readonly string[], short: string[], long: string[]): string | undefined {
  const all = allOptions(args, short, long)
  return all.at(-1)
}

/** All values of an option, like each -c of psql. Not after --. */
export function allOptions(args: readonly string[], short: string[], long: string[]): string[] {
  const found: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') break
    let matched = false
    for (const name of long) {
      if (arg === name && args[i + 1] !== undefined) {
        found.push(args[i + 1] as string)
        matched = true
      } else if (arg.startsWith(`${name}=`)) {
        found.push(arg.slice(name.length + 1))
      }
    }
    for (const name of short) {
      if (arg === name && args[i + 1] !== undefined) {
        found.push(args[i + 1] as string)
        matched = true
      } else if (arg.startsWith(name) && arg.length > name.length && !arg.startsWith('--')) {
        found.push(arg.slice(name.length))
      }
    }
    if (matched) i++
  }
  return found
}

/** The options of each client that take a value, so that the value, like the SQL of -c, is never taken for more. */
/** The options of a client: its short letters as getopt writes them, `x:` with a value and `x::` with one stuck to it, and
 * its long names, `true` with a value, `false` without, and 'optional' with one after =. */
interface OptionTable {
  short: string
  long: Record<string, boolean | 'optional'>
  /** It takes _ for - in long names, like --ssl_mode of mysql. */
  underscores?: boolean
}

const PSQL: OptionTable = {
  short: 'aAbc:d:eEf:F:h:HlL:no:p:P:qR:sStT:U:v:VwWxXz?01',
  long: {
    ...{
      'echo-all': false,
      'no-align': false,
      command: true,
      dbname: true,
      'echo-errors': false,
      'echo-queries': false,
    },
    ...{ 'echo-hidden': false, file: true, 'field-separator': true, 'field-separator-zero': false, host: true },
    ...{ html: false, list: false, 'log-file': true, 'no-readline': false, output: true, port: true, pset: true },
    ...{ quiet: false, 'record-separator': true, 'record-separator-zero': false, 'single-step': false },
    ...{ 'single-line': false, 'tuples-only': false, 'table-attr': true, username: true, set: true, variable: true },
    ...{ version: false, 'no-password': false, password: false, expanded: false, 'no-psqlrc': false },
    ...{ 'single-transaction': false, help: 'optional', csv: false },
  },
}

const DROPDB: OptionTable = {
  short: 'eh:ifp:U:wWV?',
  long: {
    ...{ echo: false, host: true, 'if-exists': false, interactive: false, force: false, port: true, username: true },
    ...{ 'no-password': false, password: false, 'maintenance-db': true, help: false, version: false },
  },
}

const PG_RESTORE: OptionTable = {
  short: 'acCd:ef:F:h:I:j:lL:n:N:Op:P:RsS:t:T:U:vwWx1V?',
  long: {
    ...{
      clean: false,
      create: false,
      'data-only': false,
      dbname: true,
      'exit-on-error': false,
      file: true,
      format: true,
    },
    ...{ host: true, index: true, jobs: true, list: false, 'use-list': true, schema: true, 'exclude-schema': true },
    ...{ 'no-owner': false, port: true, function: true, 'schema-only': false, superuser: true, table: true },
    ...{ trigger: true, username: true, verbose: false, version: false, 'no-password': false, password: false },
    ...{ 'no-privileges': false, 'no-acl': false, 'single-transaction': false, 'disable-triggers': false },
    ...{ 'enable-row-security': false, 'if-exists': false, 'no-comments': false, 'no-data-for-failed-tables': false },
    ...{ 'no-publications': false, 'no-security-labels': false, 'no-subscriptions': false, section: true },
    ...{ 'no-table-access-method': false, 'no-tablespaces': false, 'strict-names': false, role: true, help: false },
    ...{ 'use-set-session-authorization': false, filter: true, 'transaction-size': true },
  },
}

const MYSQL: OptionTable = {
  underscores: true,
  short: 'ABCD:e:EfFh:HinNop::P:qrsS:tTu:vVwWX?',
  long: {
    ...{ host: true, port: true, user: true, password: 'optional', database: true, execute: true, socket: true },
    ...{ protocol: true, 'login-path': true, 'defaults-file': true, 'defaults-extra-file': true, 'no-defaults': false },
    ...{
      'defaults-group-suffix': true,
      batch: false,
      silent: false,
      'skip-column-names': false,
      'column-names': false,
    },
    ...{ raw: false, table: false, vertical: false, force: false, verbose: false, xml: false, html: false },
    ...{ unbuffered: false, compress: false, 'ssl-mode': true, 'ssl-ca': true, 'ssl-cert': true, 'ssl-key': true },
    ...{ 'init-command': true, 'connect-timeout': true, 'default-character-set': true, 'max-allowed-packet': true },
    ...{ 'local-infile': 'optional', comments: false, 'skip-comments': false, 'binary-mode': false, pager: 'optional' },
    ...{ 'no-pager': false, tee: true, 'no-tee': false, 'auto-rehash': false, 'skip-auto-rehash': false, quick: false },
    ...{ 'safe-updates': false, 'show-warnings': false, 'line-numbers': false, 'skip-line-numbers': false },
    ...{ 'one-database': false, reconnect: false, 'skip-reconnect': false, delimiter: true, prompt: true },
    ...{ 'binary-as-hex': false, 'get-server-public-key': false, 'default-auth': true, 'plugin-dir': true },
    ...{ help: false, version: false, 'print-defaults': false, 'dns-srv-name': true, 'ssl-verify-server-cert': false },
  },
}

/** The clients whose options are read like getopt reads them. Others keep the reading below. */
const TABLES: Record<string, OptionTable> = {
  psql: PSQL,
  dropdb: DROPDB,
  pg_restore: PG_RESTORE,
  mysql: MYSQL,
  mariadb: MYSQL,
}

/**
 * The arguments of a client written out the way its getopt reads them, as the re-review of the freedom fixes asked:
 * clusters like -qAtXh db as -q -A -t -X -h db, a value stuck to its letter like -p5433 apart, a long option by the
 * unique start of its name, like --hos=db, by its whole name, and options after the name of the database too. `null`
 * when an option is not one of the client's own or not unique: then Vecdo cannot tell where the client goes.
 */
export function asGetoptReads(args: readonly string[], table: OptionTable): string[] | null {
  const out: string[] = []
  const names = Object.keys(table.long)
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') {
      out.push(...args.slice(i))
      break
    }
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      const written = equals === -1 ? arg.slice(2) : arg.slice(2, equals)
      const given = table.underscores ? written.replaceAll('_', '-') : written
      const starting = names.filter((name) => name.startsWith(given))
      const name = names.includes(given) ? given : starting.length === 1 ? starting[0] : undefined
      if (name === undefined || given === '') return null
      const takes = table.long[name]
      if (takes === true) out.push(`--${name}`, equals === -1 ? (args[++i] ?? '') : arg.slice(equals + 1))
      else if (equals === -1) out.push(`--${name}`)
      else if (takes === 'optional') out.push(`--${name}=${arg.slice(equals + 1)}`)
      else return null
      continue
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const letter = arg[j] ?? ''
        const at = table.short.indexOf(letter)
        if (letter === ':' || at === -1) return null
        const kind = table.short.slice(at + 1, at + 3)
        const rest = arg.slice(j + 1)
        if (kind === '::') {
          out.push(rest === '' ? `-${letter}` : `-${letter}${rest}`)
          break
        }
        if (kind.startsWith(':')) {
          out.push(`-${letter}`, rest !== '' ? rest : (args[++i] ?? ''))
          break
        }
        out.push(`-${letter}`)
      }
      continue
    }
    out.push(arg)
  }
  return out
}

/** The options of a table that take a value, as they stand after `asGetoptReads`. */
function valuedOf(...tables: OptionTable[]): string[] {
  return tables.flatMap((table) => [
    ...[...table.short.matchAll(/(\w|\?)(?=:(?!:))/g)].map(([letter]) => `-${letter}`),
    ...Object.entries(table.long).flatMap(([name, takes]) => (takes === true ? [`--${name}`] : [])),
  ])
}

const CLIENT_VALUES: Record<string, Set<string>> = {
  postgres: new Set([
    ...valuedOf(PSQL, DROPDB, PG_RESTORE),
    ...['-c', '--command', '-f', '--file', '-o', '--output', '-L', '--log-file', '-v', '--set', '--variable'],
    ...[
      '-P',
      '--pset',
      '-F',
      '--field-separator',
      '-R',
      '--record-separator',
      '-T',
      '--table-attr',
      '-U',
      '--username',
    ],
    ...['-p', '--port', '-h', '--host', '-d', '--dbname', '--maintenance-db', '-j', '--jobs', '-n', '--schema'],
    ...['-t', '--table', '-S', '--superuser', '-O', '--owner', '-E', '--encoding', '-T', '--template', '--role'],
  ]),
  sqlite: new Set([
    '-cmd',
    '-separator',
    '-nullvalue',
    '-newline',
    '-init',
    '-vfs',
    '-maxsize',
    '-lookaside',
    '-pagecache',
    '-mmap',
    '-heap',
    '-c',
    '-s',
    '-f',
  ]),
}

/** The words of a client that are no option nor the value of one, like the name of a database or a file. */
export function positionals(args: readonly string[], valued: Set<string>): string[] {
  const found: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') {
      found.push(...args.slice(i + 1))
      break
    }
    if (valued.has(arg)) i++
    else if (!arg.startsWith('-')) found.push(arg)
  }
  return found
}

/** The pairs of a connection string of libpq, like "host = db port=5432 dbname='shop'". */
function conninfo(text: string): Record<string, string> | null {
  if (!/(^|\s)\w+\s*=/.test(text) || /^[a-z][\w+.-]*:\/\//i.test(text)) return null
  const pairs: Record<string, string> = {}
  for (const match of text.matchAll(/(\w+)\s*=\s*('(?:[^'\\]|\\.)*'|\S*)/g)) {
    pairs[(match[1] ?? '').toLowerCase()] = (match[2] ?? '').replace(/^'(.*)'$/s, '$1')
  }
  return pairs
}

/**
 * What a connection string of libpq sets itself, as an address or as pairs: its hosts, with or without their ports, and
 * its ports. `null` for the plain name of a database, `'unknown'` for what Vecdo cannot follow, like service or hostaddr.
 */
function connectionString(value: string): { hosts?: string; ports?: string } | 'unknown' | null {
  if (/^postgres(ql)?:\/\//i.test(value)) {
    const url = /^postgres(?:ql)?:\/\/(?:[^@/?#]*@)?([^/?#]*)[^?#]*(?:\?([^#]*))?/i.exec(value)
    if (!url) return 'unknown'
    const params = new URLSearchParams(url[2] ?? '')
    if (params.has('hostaddr') || params.has('service')) return 'unknown'
    // libpq keeps the last of a parameter that is given more than once.
    const last = (name: string) => params.getAll(name).at(-1)
    let hosts: string
    try {
      hosts = last('host') ?? decodeURIComponent(url[1] ?? '')
    } catch {
      return 'unknown'
    }
    return { hosts: hosts || undefined, ports: last('port') || undefined }
  }
  const pairs = conninfo(value)
  if (!pairs) return null
  if ('service' in pairs || 'hostaddr' in pairs) return 'unknown'
  return { hosts: pairs.host || undefined, ports: pairs.port || undefined }
}

/** The hosts and ports of an address of PostgreSQL, also several, and what its query says. */
function postgresTargets(address: string): Target[] {
  const set = connectionString(address)
  if (set === null || set === 'unknown') return [{ kind: 'unknown' }]
  if (set.hosts === undefined) return [{ kind: 'default', port: Number(set.ports) || undefined }]
  return hostsOf(set.hosts, set.ports)
}

/** One host, with a port after a colon or apart, as a target: a path is a folder with a socket of PostgreSQL. */
function hostTarget(part: string, port?: string): Target {
  const host = part.trim()
  if (host === '') return { kind: 'default' }
  if (/[$`]/.test(host)) return { kind: 'unknown' }
  if (host.startsWith('/')) return { kind: 'socket', path: join(host, `.s.PGSQL.${Number(port) || 5432}`) }
  const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(host)
  if (bracket) return { kind: 'tcp', host: bracket[1] ?? '', port: Number(bracket[2] ?? port) || null }
  // Two colons or more: an address of IPv6 without brackets, which has no port of its own.
  if ((host.match(/:/g) ?? []).length >= 2) return { kind: 'tcp', host, port: Number(port) || null }
  const [name = '', own] = host.split(':')
  return { kind: 'tcp', host: name, port: Number(own ?? port) || null }
}

/**
 * Where psql and the other programs of libpq go. As libpq takes them, a connection string in the place of the name of
 * the database overrides -h and -p where it sets them, which override PGHOST and PGPORT. Each connection string counts,
 * also one that libpq would take for a user or a file, so that none of them may lead elsewhere unseen.
 */
function postgresWhere(args: readonly string[], env: Record<string, string | undefined>): Target[] {
  const variable = (name: string) => env[name] ?? process.env[name]
  for (const name of ['PGHOSTADDR', 'PGSERVICE', 'PGSERVICEFILE']) {
    if (variable(name) !== undefined) return [{ kind: 'unknown' }]
  }
  const host = lastOption(args, ['-h'], ['--host']) ?? variable('PGHOST')
  const port = lastOption(args, ['-p'], ['--port']) ?? variable('PGPORT')
  const at = (hosts?: string, ports?: string): Target[] =>
    hosts === undefined ? [{ kind: 'default', port: Number(ports) || undefined }] : hostsOf(hosts, ports)
  // The name of a database may be an address or a connection string; the SQL of -c never is.
  const values = [
    ...allOptions(args, ['-d'], ['--dbname', '--maintenance-db']),
    ...positionals(args, CLIENT_VALUES.postgres as Set<string>),
  ]
  const targets: Target[] = []
  for (const value of values) {
    if (/^\$|\$\{|\$\(|\$.*(:\/\/|=)/.test(value)) return [{ kind: 'unknown' }]
    const set = connectionString(value)
    if (set === 'unknown') return [{ kind: 'unknown' }]
    if (set !== null) targets.push(...at(set.hosts ?? host, set.ports ?? port))
  }
  return targets.length > 0 ? targets : at(host, port)
}

/**
 * A file of SQLite, also given as an address like file:/Users/someone/analytics.db?mode=rw, whose path counts, as the
 * re-review of the freedom fixes found. One that Vecdo cannot read as a path is unknown.
 */
function sqliteFile(file: string): Target {
  if (!/^file:/i.test(file)) return { kind: 'file', path: file }
  const path = /^file:(?:\/\/(?:localhost)?(?=\/))?([^?#]*)/i.exec(file)?.[1]
  if (!path) return { kind: 'unknown' }
  try {
    return { kind: 'file', path: decodeURIComponent(path) }
  } catch {
    return { kind: 'unknown' }
  }
}

/** Several hosts of -h, PGHOST or a connection string, each with its own port or the one given, all of which count. */
function hostsOf(hosts: string, port?: string): Target[] {
  if (/[$`]/.test(hosts) || /[$`]/.test(port ?? '')) return [{ kind: 'unknown' }]
  const ports = (port ?? '').split(',')
  return hosts.split(',').map((host, n) => hostTarget(host, ports[n] ?? ports[0]))
}

/** The option files of MySQL that its clients read by themselves. */
const MYSQL_OPTION_FILES = () => [
  '/etc/my.cnf',
  '/etc/mysql/my.cnf',
  '/usr/local/etc/my.cnf',
  '/opt/homebrew/etc/my.cnf',
  join(homedir(), '.my.cnf'),
]

function mysqlWhere(args: readonly string[], env: Record<string, string | undefined>): Target[] {
  if (args.some((arg) => /^--(login-path|defaults-file|defaults-extra-file|defaults-group-suffix)\b/.test(arg))) {
    return [{ kind: 'unknown' }]
  }
  const address = args.find((arg) => /^mysqlx?:\/\//i.test(arg))
  if (address) {
    const host = /^[^:]+:\/\/(?:[^@/]*@)?([^/:?]*)(?::(\d+))?/.exec(address)
    return [{ kind: 'tcp', host: host?.[1] ?? '', port: Number(host?.[2]) || 3306 }]
  }
  const variable = (name: string) => env[name] ?? process.env[name]
  const socket = lastOption(args, ['-S'], ['--socket']) ?? variable('MYSQL_UNIX_PORT')
  if (socket) return [{ kind: 'socket', path: socket }]
  const host = lastOption(args, ['-h'], ['--host']) ?? variable('MYSQL_HOST')
  const port = Number(lastOption(args, ['-P'], ['--port']) ?? variable('MYSQL_TCP_PORT')) || 3306
  if (host !== undefined) {
    if (/[$`]/.test(host)) return [{ kind: 'unknown' }]
    // localhost means the socket of MySQL, unless TCP is asked for.
    const protocol = lastOption(args, [], ['--protocol'])?.toLowerCase()
    if (host === 'localhost' && protocol !== 'tcp') return [{ kind: 'default', port }]
    return [{ kind: 'tcp', host, port }]
  }
  // A host in an option file or a login path counts like one given.
  if (existsSync(join(homedir(), '.mylogin.cnf'))) return [{ kind: 'unknown' }]
  for (const file of MYSQL_OPTION_FILES()) {
    const host = /^[ \t]*host[ \t]*=[ \t]*["']?([^"'\s#]+)/m.exec(readSmall(file) ?? '')?.[1]
    if (host && !isLoopback(host)) return [{ kind: 'unknown' }]
  }
  return [{ kind: 'default', port }]
}

/** Where a client goes, by its own options. `env`: the variables that the call sets for itself. */
export function clientTargets(
  client: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
): Target[] {
  switch (client) {
    case 'psql':
    case 'pgcli':
    case 'usql':
    case 'dropdb':
    case 'pg_restore':
      return postgresWhere(args, env)
    case 'mysql':
    case 'mariadb':
    case 'mycli':
    case 'mysqladmin':
      return mysqlWhere(args, env)
    case 'sqlite3':
    case 'litecli': {
      if (/\battach\b|-init\b/i.test(args.join(' '))) return [{ kind: 'unknown' }]
      const [file] = positionals(args, CLIENT_VALUES.sqlite as Set<string>)
      return file === undefined || file === ':memory:' ? [{ kind: 'memory' }] : [sqliteFile(file)]
    }
    case 'duckdb': {
      if (/\battach\b|\b(md|motherduck|s3|gcs|gs|az|https?):|postgres|mysql|sqlite_scan/i.test(args.join(' '))) {
        return [{ kind: 'unknown' }]
      }
      const [file] = positionals(args, CLIENT_VALUES.sqlite as Set<string>)
      return file === undefined || file === ':memory:' ? [{ kind: 'memory' }] : [{ kind: 'file', path: file }]
    }
    case 'redis-cli':
    case 'valkey-cli': {
      const address = lastOption(args, ['-u'], [])
      if (address) {
        const host = /^rediss?:\/\/(?:[^@/]*@)?([^/:?]*)(?::(\d+))?/.exec(address)
        return host ? [{ kind: 'tcp', host: host[1] ?? '', port: Number(host[2]) || 6379 }] : [{ kind: 'unknown' }]
      }
      const socket = lastOption(args, ['-s'], [])
      if (socket) return [{ kind: 'socket', path: socket }]
      const port = Number(lastOption(args, ['-p'], [])) || 6379
      return [{ kind: 'tcp', host: lastOption(args, ['-h'], []) ?? '127.0.0.1', port }]
    }
    case 'mongosh':
    case 'mongo': {
      const address = args.find((arg) => /^mongodb(\+srv)?:\/\//i.test(arg))
      if (address) {
        if (/^mongodb\+srv:/i.test(address)) return [{ kind: 'elsewhere' }]
        const hosts = /^mongodb:\/\/(?:[^@/]*@)?([^/?]*)/i.exec(address)?.[1] ?? ''
        return hosts.split(',').map((part) => hostTarget(part, '27017'))
      }
      // An address that the shell puts in when it runs, like "$MONGO_URL".
      if (args.some((arg) => /^["']?[$`]/.test(arg))) return [{ kind: 'unknown' }]
      const port = lastOption(args, [], ['--port']) ?? '27017'
      if (/[$`]/.test(port)) return [{ kind: 'unknown' }]
      const host = lastOption(args, [], ['--host'])
      if (host) return host.split(',').map((part) => hostTarget(part.replace(/^[^/]*\//, ''), port))
      const positional = args.find((arg) => /^[\w.-]+(:\d+)?\/\w/.test(arg))
      if (positional) return [hostTarget(positional.replace(/\/.*$/, ''), port)]
      return [{ kind: 'tcp', host: '127.0.0.1', port: Number(port) || 27017 }]
    }
    case 'sqlcmd': {
      const server = lastOption(args, ['-S'], []) ?? env.SQLCMDSERVER ?? process.env.SQLCMDSERVER
      if (server === undefined) return [{ kind: 'tcp', host: '127.0.0.1', port: 1433 }]
      const [host = '', port] = server.replace(/^tcp:/i, '').split(/[,\\]/)
      if (host === '.' || /^\(local(db)?\)/i.test(host)) {
        return [{ kind: 'tcp', host: '127.0.0.1', port: Number(port) || 1433 }]
      }
      return [{ kind: 'tcp', host, port: Number(port) || 1433 }]
    }
    default:
      return [{ kind: 'unknown' }]
  }
}

/** The options of the programs that wrap another one which take a value, like sudo -u postgres. */
const WRAPPER_VALUES: Record<string, Set<string>> = {
  sudo: new Set([
    ...['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '-U', '-R', '-a', '-c', '--user', '--group'],
    ...['--close-from', '--chdir', '--host', '--prompt', '--role', '--type', '--other-user', '--command-timeout'],
    ...['--chroot', '--auth-type', '--login-class'],
  ]),
  // -P, -L and -U are of the env of macOS and BSD, -a and --argv0 of the newer GNU env.
  env: new Set(['-u', '-C', '-P', '-L', '-U', '-a', '--unset', '--chdir', '--argv0']),
  exec: new Set(['-a']),
  nice: new Set(['-n', '--adjustment']),
  timeout: new Set(['-s', '-k', '--signal', '--kill-after']),
  ionice: new Set(['-c', '-n', '-p', '-P', '-u', '--class', '--classdata', '--pid', '--pgid', '--uid']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']),
  // -J, -R and -S are of the xargs of macOS and BSD. --eof, --max-lines and --replace take a value only after a =.
  xargs: new Set([
    ...['-n', '-I', '-L', '-P', '-s', '-d', '-E', '-a', '-J', '-R', '-S'],
    ...['--max-args', '--max-procs', '--max-chars', '--delimiter', '--arg-file', '--process-slot-var'],
  ]),
  caffeinate: new Set(['-t', '-w']),
  time: new Set(['-f', '-o', '--format', '--output']),
  doas: new Set(['-a', '-C', '-u']),
  flock: new Set(['-w', '--wait', '--timeout', '-E', '--conflict-exit-code']),
  lockf: new Set(['-t']),
  taskpolicy: new Set(['-c', '-d', '-g', '-j', '-l', '-m', '-p', '-P', '-S', '-t']),
  arch: new Set(['-arch', '-d', '-e']),
  'sandbox-exec': new Set(['-D', '-f', '-n', '-p']),
  wsl: new Set(['-d', '--distribution', '--distribution-id', '-u', '--user', '--cd', '--shell-type']),
}

/** The options with which a wrapper runs a line of its own, like env -S '…' and flock x.lock -c '…'. */
const SPLITS: Record<string, [string, string]> = { env: ['-S', '--split-string'], flock: ['-c', '--command'] }

/**
 * The long option that takes a value which a word names, whole or by its start, as GNU programs take an option by the
 * start of its name, like env --s for --split-string. A start that names more options than one makes the program
 * fail and run nothing, so taking it as one that takes a value is never less careful.
 */
function longValued(word: string, valued: Iterable<string>): string | undefined {
  const name = /^--[^=]+/.exec(word)?.[0]
  if (name === undefined) return undefined
  const long = [...valued].filter((option) => option.startsWith('--'))
  return long.find((option) => option === name) ?? long.find((option) => option.startsWith(name))
}

/** Programs that run the next words, like sudo or timeout 60. */
export const WRAPPERS = new Set([
  'sudo',
  'env',
  'command',
  'exec',
  'nohup',
  'nice',
  'timeout',
  'caffeinate',
  'time',
  'stdbuf',
  'ionice',
  'xargs',
  // Of sh and zsh, which run the next word like command does.
  'builtin',
  'noglob',
  'nocorrect',
  // As the re-review of ead0d89 found setsid rm -rf ~/Documents free; flock with the file that it locks.
  'setsid',
  'flock',
  // Of macOS: flock there, and what starts a program with another priority, for another processor or in a sandbox.
  'lockf',
  'taskpolicy',
  'arch',
  'sandbox-exec',
  'doas',
  'unbuffer',
  'chronic',
  // Sets the variables before the program, like env, as hyderabad's rows of #176 found
  // pnpm cross-env NODE_ENV=production prisma migrate reset --force free.
  'cross-env',
  // The Linux of Windows, like wsl -d Ubuntu git push.
  'wsl',
])

/**
 * Where the program of a call starts: after the variables in front of it and the programs that wrap it with their own
 * options only, like sudo -u postgres, and the variables that the call sets for it.
 */
export function withoutWrappers(words: readonly string[]): {
  start: number
  env: Record<string, string>
  /** A command line that env -S runs itself, before the words from `start`. */
  split?: string
} {
  const env: Record<string, string> = {}
  let split: string | undefined
  let i = 0
  while (i < words.length) {
    const word = words[i] ?? ''
    const assignment = ASSIGNMENT.exec(word)
    if (assignment) {
      env[assignment[1] ?? ''] = assignment[2] ?? ''
      i++
      continue
    }
    const behind = behindPerl(words, i)
    if (behind > 0) {
      i = behind
      if (i < words.length - 1) continue
      // One word alone perl gives a shell, as a line.
      return { start: words.length, env, split: words[i] ?? '' }
    }
    const program = programOf(word)
    if (!WRAPPERS.has(program)) break
    i++
    const valued = WRAPPER_VALUES[program] ?? new Set<string>()
    const [short, long] = SPLITS[program] ?? []
    let locked = false
    while (i < words.length) {
      const next = words[i] ?? ''
      // command -v ssh and command -V ssh only tell where a program is, and run none.
      if (program === 'command' && /^-[a-zA-Z]*[vV]/.test(next)) return { start: words.length, env }
      // A cluster of letters, like -iu postgres or -uroot of sudo and -iS '…' of env: a letter that takes a value
      // takes the rest of the word, or the next word, as the re-review of the freedom fixes found. Also after -0, like
      // xargs -0I {} sh -c '{}', whose {} was taken for the program. But arch has names of processors, like -arm64e.
      const isCluster = program !== 'arch' && /^-[a-zA-Z0]/.test(next) && !next.startsWith('--')
      const cluster = isCluster ? next.slice(1) : null
      // Of xargs, what stands right behind -i, -e and -l is their value, like the P of -iP.
      const letters = [...((program === 'xargs' ? cluster?.replace(/[iel].*$/s, '') : cluster) ?? '')]
      const at = letters.findIndex((letter) => valued.has(`-${letter}`) || `-${letter}` === short)
      const named = longValued(next, long ? [...valued, long] : valued)
      if (named !== undefined) {
        const equals = next.indexOf('=')
        if (named === long) split = equals >= 0 ? next.slice(equals + 1) : (words[i + 1] ?? '')
        i += equals >= 0 ? 1 : 2
      } else if (cluster !== null && at >= 0) {
        const rest = cluster.slice(at + 1)
        if (`-${cluster[at]}` === short) split = rest !== '' ? rest : (words[i + 1] ?? '')
        i += rest !== '' ? 1 : 2
      } else if (valued.has(next)) {
        // By this one arch gives the program a variable.
        if (program === 'arch' && next === '-e') {
          const [name = '', ...value] = (words[i + 1] ?? '').split('=')
          env[name] = value.join('=')
        }
        i += 2
      } else if (next.startsWith('-') && next !== '-' && next !== '--') i++
      else if (next === '--') {
        i++
        break
      } else if (
        (program === 'env' || program === 'cross-env' || (program === 'sudo' && !next.startsWith('/'))) &&
        next.includes('=')
      ) {
        // env sets every word with = before the program, also X+=1, a[0]=1 or foo.bar=1, which sh would not, and sudo
        // each one that does not start with /.
        const [name = '', ...value] = next.split('=')
        env[name] = value.join('=')
        i++
      } else if (program === 'timeout' && /^\d+(\.\d+)?[smhd]?$/.test(next)) i++
      else if ((program === 'flock' || program === 'lockf') && !locked) {
        // The file or folder that it locks, before what it runs.
        locked = true
        i++
      } else break
    }
  }
  return split === undefined ? { start: i, env } : { start: i, env, split }
}

/** The options of docker and podman that take a value, before their subcommand. */
const DOCKER_GLOBAL_VALUES = new Set([
  '-H',
  '--host',
  '-c',
  '--context',
  '--config',
  '-l',
  '--log-level',
  '--tlscacert',
  '--tlscert',
  '--tlskey',
  '--connection',
  '--url',
  '--identity',
  '--root',
  '--runroot',
  '--storage-driver',
  '--cgroup-manager',
])
const COMPOSE_VALUES = new Set([
  // Of docker-compose, compose of old: the engine.
  '-H',
  '--host',
  '-c',
  '--context',
  '-f',
  '--file',
  '-p',
  '--project-name',
  '--project-directory',
  '--env-file',
  '--profile',
  '--ansi',
  '--progress',
  '--parallel',
])
const EXEC_VALUES = new Set([
  '-e',
  '--env',
  '--env-file',
  '-u',
  '--user',
  '-w',
  '--workdir',
  '--detach-keys',
  '--index',
])
const RUN_VALUES = new Set([
  ...EXEC_VALUES,
  '-v',
  '--volume',
  '--mount',
  '--network',
  '--net',
  '--name',
  '-p',
  '--publish',
  '--entrypoint',
  '-l',
  '--label',
  '--platform',
  '--pull',
  '-h',
  '--hostname',
  '--add-host',
  '--dns',
  '-m',
  '--memory',
  '--cpus',
  '--restart',
  '--log-driver',
  '--log-opt',
  '--link',
  '--volumes-from',
  '--cap-add',
  '--cap-drop',
  '--device',
  '--ulimit',
  '--gpus',
  '--ipc',
  '--pid',
  '--security-opt',
  '--stop-signal',
  '--tmpfs',
  '--shm-size',
  '--cidfile',
])

/** The global options of docker or podman, and where its subcommand starts. */
export function dockerGlobals(words: readonly string[], start: number): { options: string[]; next: number } {
  const options: string[] = []
  let i = start
  while (i < words.length && (words[i] ?? '').startsWith('-')) {
    const word = words[i] ?? ''
    options.push(word)
    if (DOCKER_GLOBAL_VALUES.has(word)) {
      options.push(words[i + 1] ?? '')
      i += 2
    } else i++
  }
  return { options, next: i }
}

/** The subcommand of compose and where its own words start, after its options. */
export function composeStart(
  words: readonly string[],
  start: number,
): { sub: string; next: number; options: string[] } {
  const options: string[] = []
  let i = start
  while (i < words.length && (words[i] ?? '').startsWith('-')) {
    const word = words[i] ?? ''
    options.push(word)
    if (COMPOSE_VALUES.has(word)) {
      options.push(words[i + 1] ?? '')
      i += 2
    } else i++
  }
  return { sub: words[i] ?? '', next: i + 1, options }
}

/**
 * Where the engine of docker or podman is, like the docker command finds it: its options, then DOCKER_HOST and
 * DOCKER_CONTEXT, then the current context of its settings. Only a socket of this computer is here.
 */
export function engineWhere(
  program: string,
  options: readonly string[],
  env: Record<string, string | undefined>,
): Where {
  const variable = (name: string) => env[name] ?? process.env[name]
  if (program === 'podman') {
    if (options.some((option) => /^(-r|--remote|--connection|-c|--url)(=|$)/.test(option))) return 'unknown'
    if (variable('CONTAINER_HOST') || variable('CONTAINER_CONNECTION')) return 'unknown'
    return podmanDefault()
  }
  const host = lastOption(options, ['-H'], ['--host']) ?? variable('DOCKER_HOST')
  if (host !== undefined) return addressWhere(host)
  // The settings that this call uses, as the re-review of the freedom fixes asked: --config or its DOCKER_CONFIG.
  const config = lastOption(options, [], ['--config']) ?? variable('DOCKER_CONFIG') ?? join(homedir(), '.docker')
  const context = lastOption(options, ['-c'], ['--context']) ?? variable('DOCKER_CONTEXT') ?? currentContext(config)
  if (!context || context === 'default') return 'here'
  const address = contextHost(context, config)
  return address === null ? 'unknown' : addressWhere(address)
}

/** A socket of docker on this computer is here, any other address is not. */
function addressWhere(address: string): Where {
  if (/^npipe:\/\//.test(address)) return 'here'
  // A socket where the engines of this computer keep theirs, or one that a server here listens on: not one that ssh
  // forwards from another computer, as the re-review of the freedom fixes found.
  const socket = /^unix:\/\/(.+)$/.exec(address)?.[1]
  if (socket !== undefined) return isEngineSocket(socket) ? 'here' : listenerWhere({ socket })
  const local = /^tcp:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?\/?$/.exec(address)
  if (local) return listenerWhere({ port: Number(local[2]) || 2375 })
  return address === '' ? 'unknown' : 'elsewhere'
}

function currentContext(config: string): string | null {
  try {
    const value = JSON.parse(readSmall(join(config, 'config.json')) ?? '{}')?.currentContext
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

/** The address of a context of docker by its name, from its settings. */
function contextHost(name: string, config: string): string | null {
  const meta = join(config, 'contexts', 'meta')
  try {
    for (const folder of readdirSync(meta)) {
      const found = JSON.parse(readSmall(join(meta, folder, 'meta.json')) ?? 'null')
      if (found?.Name === name) {
        const host = found?.Endpoints?.docker?.Host
        return typeof host === 'string' ? host : null
      }
    }
  } catch {
    // No contexts.
  }
  return null
}

/** The default connection of podman: its machine on this computer, or a server elsewhere. */
function podmanDefault(): Where {
  for (const file of [
    join(homedir(), '.config/containers/podman-connections.json'),
    join(homedir(), '.local/share/containers/podman-connections.json'),
  ]) {
    try {
      const json = JSON.parse(readSmall(file) ?? 'null')
      const connections = json?.Connection?.Connections ?? {}
      const name = json?.Connection?.Default
      const uri = name ? connections[name]?.URI : undefined
      if (typeof uri !== 'string') continue
      return /^unix:\/\//.test(uri) || /^ssh:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//.test(uri) ? 'here' : 'unknown'
    } catch {
      // Another file.
    }
  }
  return process.platform === 'linux' ? 'here' : 'unknown'
}

/** Variables of a container that only say who connects, not where. */
export const CREDENTIALS =
  /^(PGPASSWORD|PGUSER|PGDATABASE|MYSQL_PWD|MYSQL_PASSWORD|MYSQL_USER|MYSQL_DATABASE|REDISCLI_AUTH)(=|$)/

/**
 * A line that a shell runs in a container, like that of docker exec -i shop-db-1 sh -c '…' < fill.sql: `words`, what runs
 * it there, `folder`, where docker runs, and `text`, what comes in from this computer, for a client that gets nothing
 * else, or `unseen` where Vecdo cannot read that first.
 */
export interface Inside {
  words: readonly string[]
  folder: string
  text?: string
  unseen?: boolean
}

/** A client of a database in a call, with where it runs. */
export interface Client {
  call: Call
  /** Its program, like psql. */
  name: string
  args: string[]
  /**
   * It runs in a container of a docker or podman whose engine is `engine`, with variables of its own when `env`. `of`:
   * the service of compose, the container or the image it runs in, and `how` it is reached.
   */
  container: {
    engine: Where
    env: boolean
    of?: string
    how?: 'compose' | 'exec' | 'run'
    /** The program, like docker, its own options, and those of compose, like -p shop: what `of` is a name in. */
    program?: string
    globals?: readonly string[]
    compose?: readonly string[]
  } | null
  /** The variables that the call sets for it. */
  env: Record<string, string>
  /** Its options are not all its own, like a misspelt or unknown one: where it goes cannot be told. */
  unread?: boolean
  /** It stands in a line that runs in its container, whose files are not those of this computer. */
  inside?: Inside
}

/** A client with its arguments as its getopt reads them, `unread` when they cannot be read so. */
function withArgs(client: Omit<Client, 'unread'>): Client {
  const table = TABLES[client.name]
  if (!table) return client
  const args = asGetoptReads(client.args, table)
  return args ? { ...client, args } : { ...client, unread: true }
}

/**
 * The client of a database that a call runs: the program itself, or in a container with exec or run of docker. `passed`:
 * the variables that it gets from the calls around it, like PGHOST=… in front of npm run db:drop.
 */
export function clientIn(call: Call, passed: Record<string, string> = {}): Client | null {
  const words = ownWords(call)
  const { start, env: own } = withoutWrappers(words)
  const env = { ...passed, ...own }
  const program = programOf(words[start] ?? '')
  if (DATABASE_CLIENTS.has(program)) {
    return withArgs({ call, name: program, args: words.slice(start + 1), container: null, env })
  }
  if (!['docker', 'podman', 'nerdctl', 'docker-compose'].includes(program)) return null
  const globals = dockerGlobals(words, start + 1)
  let i = globals.next
  let sub = words[i] ?? ''
  const isCompose = program === 'docker-compose' || sub === 'compose'
  let composeOptions: readonly string[] = []
  if (isCompose) {
    const compose = composeStart(words, sub === 'compose' ? i + 1 : i)
    composeOptions = compose.options
    sub = compose.sub
    i = compose.next - 1
  } else if (sub === 'container') {
    i++
    sub = words[i] ?? ''
  }
  if (sub !== 'exec' && sub !== 'run') return null
  i++
  const values = sub === 'run' ? RUN_VALUES : EXEC_VALUES
  let containerEnv = false
  let hostNetwork = false
  while (i < words.length && (words[i] ?? '').startsWith('-')) {
    const word = words[i] ?? ''
    const [name = '', inline] = word.split('=', 2)
    // A variable that may say where the database is, unlike a password or a user: also a file of them.
    const value =
      name === '-e' || name === '--env' ? (inline ?? words[i + 1] ?? '') : /^-e./.test(word) ? word.slice(2) : ''
    if (
      name === '--env-file' ||
      ((name === '-e' || name === '--env' || /^-e./.test(word)) && !CREDENTIALS.test(value))
    ) {
      containerEnv = true
    }
    if (/^(--network|--net)$/.test(name) && (inline ?? words[i + 1]) === 'host') hostNetwork = true
    i += values.has(name) && inline === undefined ? 2 : 1
  }
  const of = words[i] ?? ''
  i++ // the container, the service or the image
  // Also behind what starts it there, like env PGHOST=… psql.
  const behind = withoutWrappers(words.slice(i))
  i += behind.start
  if (Object.keys(behind.env).some((name) => !CREDENTIALS.test(name))) containerEnv = true
  const inner = programOf(words[i] ?? '')
  if (!DATABASE_CLIENTS.has(inner)) return null
  const engine = engineWhere(program === 'docker-compose' ? 'docker' : program, globals.options, env)
  return withArgs({
    call,
    name: inner,
    args: words.slice(i + 1),
    // With the network of the computer, a container reaches what this computer does.
    container: hostNetwork
      ? null
      : {
          ...{ engine, env: containerEnv, of, how: isCompose ? 'compose' : sub },
          ...{ program, globals: program === 'docker-compose' ? [] : globals.options, compose: composeOptions },
        },
    env,
  })
}

/** The client of a database that a call of a line in a container runs, see `Inside`: as docker runs it there itself. */
export function clientInside(call: Call, inside: Inside): Client | null {
  const words = ownWords(call)
  const { start, env } = withoutWrappers(words)
  if (!DATABASE_CLIENTS.has(programOf(words[start] ?? ''))) return null
  const there = clientIn({ words: [...inside.words, ...words.slice(start)], stdin: '' })
  return there && { ...there, call, env, inside }
}

/**
 * Whether a client in a container that docker finds by its name only goes to the server in there: then nothing that a line
 * sets on this computer leads it elsewhere, but which engine docker talks to (`changesEngine`).
 */
export function staysInside(client: Client): boolean {
  return (
    client.container?.how === 'exec' &&
    client.unread !== true &&
    clientTargets(client.name, client.args, {}).every(
      (target) => target.kind === 'default' || (target.kind === 'tcp' && isLoopback(target.host)),
    )
  )
}

/** Where a client goes: every place it may connect to has to be here. */
export function clientWhere(client: Client, place: Place): Where {
  if (client.container) {
    if (client.container.engine !== 'here') return client.container.engine
    if (client.container.env) return 'unknown'
  }
  if (client.unread) return 'unknown'
  const targets = clientTargets(client.name, client.args, client.container ? {} : client.env)
  const inside = client.container ? { ...place, container: client.container } : place
  const wheres = targets.map((target) => targetWhere(target, client.name, client.container !== null, inside))
  if (wheres.every((where) => where === 'here')) return 'here'
  return wheres.includes('unknown') ? 'unknown' : 'elsewhere'
}

/** Programs that open a tunnel to another computer, after which a port of this computer may lead there. */
export function opensTunnel(call: Call): boolean {
  const { words } = call
  const { start } = withoutWrappers(words)
  const program = programOf(words[start] ?? '')
  const rest = words.slice(start + 1)
  const line = rest.join(' ')
  switch (program) {
    case 'ssh':
      return rest.some((word) => /^-[A-Za-z]*[LRDWwN]/.test(word))
    case 'autossh':
    case 'sshuttle':
    case 'socat':
    case 'ngrok':
    case 'cloud-sql-proxy':
    case 'cloud_sql_proxy':
    case 'boundary':
    case 'tsh':
    case 'teleport':
    case 'chisel':
    case 'frpc':
      return true
    case 'kubectl':
    case 'oc':
      return /(^|\s)(port-forward|proxy)(\s|$)/.test(line)
    case 'fly':
    case 'flyctl':
      return /(^|\s)proxy(\s|$)/.test(line)
    case 'gcloud':
      return /start-iap-tunnel|\bsql\s+connect\b|\s-L\s/.test(line)
    case 'aws':
      return /\bssm\s+start-session\b/.test(line)
    case 'az':
      return /\bbastion\s+tunnel\b/.test(line)
    case 'cloudflared':
      return /\baccess\s+tcp\b/.test(line)
    default:
      return false
  }
}

/** Programs that change the variables of the shell, or run another one with variables from elsewhere. */
const ENV_PROGRAMS = new Set([
  'export',
  'unset',
  'source',
  '.',
  'setx',
  'typeset',
  'declare',
  'dotenv',
  'dotenvx',
  'env-cmd',
  'direnv',
  'doppler',
  'infisical',
  'chamber',
  'envchain',
  'aws-vault',
  'with-env',
])
const ENV_FILE = /(^|[\\/])\.env(\.[\w.-]+)?$/
/** The options of set by their names that change nothing about variables, unlike allexport and keyword. */
const SET_OPTIONS =
  /^(pipefail|errexit|nounset|xtrace|verbose|noglob|noclobber|errtrace|functrace|posix|monitor|notify)$/
const COPIES = new Set(['cp', 'mv', 'ln', 'tee', 'install', 'rsync', 'ditto'])

/**
 * Whether a call changes the variables that later calls of the line see, or the .env files that tools read: export,
 * source, set -a, an assignment on its own, copying onto .env, vercel env pull and the like.
 */
export function changesEnv(call: Call): boolean {
  const { words } = call
  // One that only the line itself looks at, like n=3, says nothing to others: what it puts into their words is looked at
  // there.
  if (words.length > 0 && words.every((word) => ASSIGNMENT.test(word)))
    return words.some((word) => !isScriptName(ASSIGNMENT.exec(word)?.[1] ?? ''))
  const { start } = withoutWrappers(words)
  const program = programOf(words[start] ?? '').toLowerCase()
  const rest = words.slice(start + 1)
  if (ENV_PROGRAMS.has(program) || program === 'eval') return true
  // set -a exports each, set -k those behind a program too, and cmd sets one with set NAME=….
  const isOption = (n: number) => /^[-+]\w*o$/.test(rest[n - 1] ?? '')
  if (
    program === 'set' &&
    rest.some((word, n) => (isOption(n) ? !SET_OPTIONS.test(word) : /^-(?!-)\w*[ak]|^(allexport|\w+=)/.test(word)))
  )
    return true
  if (program === 'op' && rest[0] === 'run') return true
  if (program === 'vercel' && /^env\s+pull/.test(rest.join(' '))) return true
  if (program === 'netlify' && /^env:/.test(rest[0] ?? '')) return true
  if (switchesEngine(program, rest)) return true
  if ((call.outputs ?? []).some((file) => ENV_FILE.test(file))) return true
  return COPIES.has(program) && rest.some((word) => ENV_FILE.test(word))
}

/** The variables by which docker or podman find their engine and their settings, or a shell its programs. */
const FINDS_ENGINE = /^(DOCKER_|PODMAN_|CONTAINER|COMPOSE_|XDG_|LD_|DYLD_|BASH_|(HOME|PATH|ENV|ZDOTDIR|IFS|TMPDIR)$)/

/**
 * Whether a call may change which engine later calls of docker talk to: of what changes the variables of a line
 * (`changesEnv`), all but those that it names itself and docker does not read, and the .env files, which only compose does.
 */
export function changesEngine(call: Call): boolean {
  if (!changesEnv(call)) return false
  const words = ownWords(call)
  const others = (named: readonly string[]) =>
    named.every((word) => {
      const name = /^([A-Za-z_]\w*)(=|$)/.exec(word)?.[1]
      return name !== undefined && !FINDS_ENGINE.test(name)
    })
  if (words.length > 0 && words.every((word) => ASSIGNMENT.test(word))) return !others(words)
  const { start } = withoutWrappers(words)
  const program = programOf(words[start] ?? '')
  const rest = words.slice(start + 1)
  if (program === 'export' || program === 'unset') return !others(rest)
  // What is left of those that only write a .env file, or copy one.
  if (ENV_PROGRAMS.has(program) || /^(eval|set|op|vercel|netlify)$/.test(program)) return true
  return switchesEngine(program, rest)
}

/**
 * Whether a call switches the engine that later calls of docker or podman talk to, like `docker context use prod`
 * before `docker compose down -v`: Vecdo reads the current context before the line runs, so it cannot tell.
 */
function switchesEngine(program: string, rest: readonly string[]): boolean {
  if (program !== 'docker' && program !== 'podman') return false
  const words = rest.slice(dockerGlobals(rest, 0).next)
  if (program === 'docker') return words[0] === 'context' && /^(use|update|import)$/.test(words[1] ?? '')
  return (
    words[0] === 'system' &&
    words[1] === 'connection' &&
    (/^(default|rename)$/.test(words[2] ?? '') || words.includes('--default') || words.includes('-d'))
  )
}

/** The same in the text of a line, which PowerShell writes like $env:PGHOST = "…" or Set-Item env:PGHOST. */
export const changesEnvIn = (text: string) =>
  /\$env:\w+\s*=|\$\{env:\w+\}\s*=|\[Environment\]::SetEnvironmentVariable|\b(set-item|new-item|si|ni)\s+(-(literal)?path\s+)?['"]?env:/i.test(
    text,
  )

/** The environments of a project that are this computer. Any other, like production_eu, is unknown. */
const LOCAL_ENVIRONMENTS = /^(development|dev|local|test|testing)$/i

/** The url of prisma.config.ts that is one variable alone, like process.env["DATABASE_URL"]! or env("DATABASE_URL"). */
const OF_PRISMA =
  /\burl\s*:\s*(?:env\(\s*["'](\w+)["']\s*\)|process\.env\.(\w+)|process\.env\[\s*["'](\w+)["']\s*\])\s*(?:!|\bas\s+string\b)?\s*(?=[,}])/

/**
 * Where the database is of a tool that changes it by the settings of the project, like prisma or rails, as the review
 * of #167 asked: here only when the variable that the tool's own settings name comes, from the file that THIS tool
 * loads, as an address here. Another environment, --database, settings that load their own variables, or a guess like
 * DATABASE_URL is unknown.
 */
export function toolWhere(
  tool: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
  place: Place,
): Where {
  const value = (name: string, files: string[]) => env[name] ?? process.env[name] ?? fromFiles(name, files)
  const environment = lastOption(args, ['-e'], ['--env', '--environment'])
  if (environment !== undefined && !LOCAL_ENVIRONMENTS.test(environment)) return 'unknown'
  for (const name of ['NODE_ENV', 'RAILS_ENV', 'RACK_ENV', 'APP_ENV', 'MIX_ENV']) {
    const set = env[name] ?? process.env[name]
    if (set !== undefined && !LOCAL_ENVIRONMENTS.test(set)) return 'unknown'
  }
  if (
    args.some((arg) => /^--(url|db-url|database-url|from-url|to-url|database|connection|schema-url)(=|$)/.test(arg))
  ) {
    const address = lastOption(args, [], ['--url', '--db-url', '--database-url'])
    return address ? addressOfTool(address, place) : 'unknown'
  }
  switch (tool) {
    case 'prisma': {
      // Prisma 7 names the database in prisma.config.ts, which loads .env itself only with dotenv/config, as the
      // re-review of the freedom fixes asked. Any other way to load variables cannot be told.
      // The config that --config names, else the one of the folder; one that cannot be read is unknown.
      const named = lastOption(args, [], ['--config'])
      const config =
        named !== undefined
          ? readSmall(resolve(place.folder, named))
          : ['prisma.config.ts', 'prisma.config.js', 'prisma.config.mjs', 'prisma.config.mts']
              .map((file) => readSmall(join(place.folder, file)))
              .find((text) => text !== null)
      if (named !== undefined && config === null) return 'unknown'
      if (config) {
        const loadsEnv =
          /['"]dotenv\/config['"]/.test(config) && !/config\(\s*\{|(?<!\bprocess)\.env\.|loadEnvFile/.test(config)
        const literal = /\burl\s*:\s*["'`]([^"'`$]+)["'`]/.exec(config)?.[1]
        if (literal) return addressOfTool(literal, place)
        // The variable that is all of its url, as prisma init writes it, else the first one that it names with a dot.
        const own = OF_PRISMA.exec(config)
        const other =
          own || /\burl\s*:\s*process\.env\[/.test(config)
            ? null
            : /\burl\s*:\s*env\(\s*["'](\w+)["']\s*\)|process\.env\.(\w+)/.exec(config)
        const variable = own?.[1] ?? own?.[2] ?? own?.[3] ?? other?.[1] ?? other?.[2]
        if (!variable) {
          // A config that only names the schema: the datasource is in the schema, as before.
          if (/datasource\s*:/.test(config)) return 'unknown'
        } else {
          const found =
            env[variable] ??
            process.env[variable] ??
            (loadsEnv ? fromFiles(variable, [join(place.folder, '.env')]) : undefined)
          return found === undefined ? 'unknown' : addressOfTool(found, place)
        }
      }
      const schemaPath = lastOption(args, [], ['--schema']) ?? 'prisma/schema.prisma'
      // A schema in several files has its datasource in one of the files of prisma/schema.
      const folderFiles = (folder: string) => {
        try {
          return readdirSync(folder)
            .filter((name) => name.endsWith('.prisma'))
            .map((name) => join(folder, name))
        } catch {
          return []
        }
      }
      const candidates = [
        resolve(place.folder, schemaPath),
        resolve(place.folder, 'schema.prisma'),
        ...folderFiles(resolve(place.folder, 'prisma/schema')),
        ...folderFiles(resolve(place.folder, schemaPath)),
      ]
      const schemaFile = candidates.find(
        (file) => existsSync(file) && /datasource\s+\w+\s*\{/.test(readSmall(file) ?? ''),
      )
      if (!schemaFile) return 'unknown'
      if (config && !/['"]dotenv\/config['"]/.test(config)) return 'unknown'
      const source = /datasource\s+\w+\s*\{([^}]*)\}/.exec(readSmall(schemaFile) ?? '')?.[1] ?? ''
      // A file of SQLite is named from the folder of the schema, or from where prisma runs.
      const folders = [dirname(schemaFile), join(place.folder, 'prisma'), place.folder]
      const literal = /\burl\s*=\s*"([^"]+)"/.exec(source)?.[1]
      if (literal) return addressOfTool(literal, place, folders)
      const name = /\burl\s*=\s*env\(\s*"(\w+)"\s*\)/.exec(source)?.[1]
      if (!name) return 'unknown'
      // Prisma loads .env of the project and of the folder of the schema, never .env.local.
      const found = value(name, [join(place.folder, '.env'), join(dirname(schemaFile), '.env')])
      return found === undefined ? 'unknown' : addressOfTool(found, place, folders)
    }
    case 'drizzle-kit': {
      const config = ['drizzle.config.ts', 'drizzle.config.js', 'drizzle.config.mjs', 'drizzle.config.json']
        .map((file) => readSmall(join(place.folder, file)))
        .find(Boolean)
      if (!config) return 'unknown'
      // One that loads variables from a file of its own choice, like .env.production, is unknown.
      if (/config\(\s*\{[^}]*path|\.env\.|loadEnvConfig|process\.loadEnvFile/s.test(config)) return 'unknown'
      const literal = /\burl\s*:\s*["'`]([^"'`$]+)["'`]/.exec(config)?.[1]
      if (literal) return addressOfTool(literal, place)
      const name = /process\.env\.(\w+)|process\.env\[\s*["'](\w+)["']\s*\]/.exec(config)
      const variable = name?.[1] ?? name?.[2]
      if (!variable) return 'unknown'
      // drizzle-kit loads no .env itself; only a config that imports dotenv/config loads .env.
      const files = /dotenv\/config|require\(\s*["']dotenv["']\s*\)\.config\(\s*\)/.test(config)
        ? [join(place.folder, '.env')]
        : []
      const found = value(variable, files)
      return found === undefined ? 'unknown' : addressOfTool(found, place)
    }
    case 'rails':
    case 'rake': {
      const url = env.DATABASE_URL ?? process.env.DATABASE_URL
      if (url !== undefined) return addressOfTool(url, place)
      const settings = readSmall(join(place.folder, 'config/database.yml'))
      if (!settings || /<%/.test(settings)) return 'unknown'
      const own = /^development:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(settings)?.[1] ?? ''
      // With what it takes from another block, like <<: *default, whose host counts where it names none itself.
      const from = [...own.matchAll(/<<:\s*\*([\w-]+)/g)].map(([, name]) => {
        return new RegExp(`^[\\w-]+:\\s*&${name}\\s*\\n((?:[ \\t]+.*\\n?|\\s*\\n)*)`, 'm').exec(settings)?.[1]
      })
      if (from.includes(undefined)) return 'unknown'
      const block = [own, ...from].join('\n')
      // What another environment takes, like RAILS_ENV=test, is in its own block, which is not read here.
      const chosen = env.RAILS_ENV ?? process.env.RAILS_ENV ?? env.RACK_ENV ?? process.env.RACK_ENV ?? environment
      const found = (named: NamedDatabase) => {
        if (chosen === undefined || chosen === 'development') place.found?.(named)
      }
      if (/adapter:\s*sqlite/.test(block)) {
        const file = /^\s+database:\s*["']?([^"'\s#]+)/m.exec(block)?.[1]
        if (file) found({ engine: 'sqlite', files: [resolve(place.folder, file)] })
        return file && isTaskFile(file, place) ? 'here' : 'unknown'
      }
      if (/^\s+url:/m.test(block)) return 'unknown'
      const client = /postgres/.test(block) ? 'psql' : 'mysql'
      const host = /^\s+host:\s*["']?([^"'\s#]+)/m.exec(block)?.[1]
      const port = /^\s+port:\s*["']?(\d+)/m.exec(block)?.[1]
      found({
        engine: client === 'psql' ? 'postgres' : 'mysql',
        target: host === undefined ? { kind: 'default' } : hostTarget(host, port),
        name: /^\s+database:\s*["']?([^"'\s#]+)/m.exec(block)?.[1],
        user: /^\s+username:\s*["']?([^"'\s#]+)/m.exec(block)?.[1],
      })
      return host === undefined ? defaultWhere(client) : targetWhere(hostTarget(host, port), client, false, place)
    }
    case 'artisan': {
      const files = [join(place.folder, '.env')]
      const connection = value('DB_CONNECTION', files)
      if (connection === 'sqlite') {
        const file = value('DB_DATABASE', files)
        if (file) place.found?.({ engine: 'sqlite', files: [resolve(place.folder, file)] })
        return file && isTaskFile(file, place) ? 'here' : 'unknown'
      }
      const url = value('DB_URL', files) ?? value('DATABASE_URL', files)
      if (url !== undefined) return addressOfTool(url, place)
      const host = value('DB_HOST', files)
      if (host === undefined) return 'unknown'
      const client = connection === 'pgsql' ? 'psql' : 'mysql'
      const target = hostTarget(host, value('DB_PORT', files))
      place.found?.({
        ...{ engine: connection === 'pgsql' ? 'postgres' : 'mysql', target },
        ...{ name: value('DB_DATABASE', files), user: value('DB_USERNAME', files) },
      })
      return targetWhere(target, client, false, place)
    }
    case 'supabase':
      if (args[0] === 'db' && args[1] === 'push') {
        return args.includes('--local') ? engineWhere('docker', [], env) : 'elsewhere'
      }
      return args.includes('--linked') ? 'elsewhere' : engineWhere('docker', [], env)
    case 'wrangler':
      return args.includes('--remote') ? 'elsewhere' : 'here'
    default:
      return 'unknown'
  }
}

/**
 * Where an address that a tool was given is, like postgresql://localhost:5433/dev or file:./dev.db. `folders`: from
 * where the tool may name a file of SQLite.
 */
export function addressOfTool(address: string, place: Place, folders: readonly string[] = [place.folder]): Where {
  if (/[$`]/.test(address)) return 'unknown'
  if (place.found) for (const named of namedBy(address, folders)) place.found(named)
  const file = /^(file:|sqlite:\/*)(.+)$/i.exec(address)?.[2]
  if (file) return isTaskFile(file.replace(/\?.*$/, ''), place) ? 'here' : 'unknown'
  if (/^postgres(ql)?:\/\//i.test(address)) {
    const wheres = postgresTargets(address).map((target) => targetWhere(target, 'psql', false, place))
    if (wheres.every((where) => where === 'here')) return 'here'
    return wheres.includes('unknown') ? 'unknown' : 'elsewhere'
  }
  if (/^(mysql|mariadb)(\+\w+)?:\/\//i.test(address)) {
    const host = /^[^:]+:\/\/(?:[^@/]*@)?([^/:?]*)(?::(\d+))?/.exec(address)
    return targetWhere({ kind: 'tcp', host: host?.[1] ?? '', port: Number(host?.[2]) || 3306 }, 'mysql', false, place)
  }
  return 'unknown'
}

/** Where a server is that a setting names by its host, like DB_HOST of an env file, for a program like `client`. */
export const hostWhere = (host: string, port: string | undefined, client: string, place: Place): Where =>
  targetWhere(hostTarget(host, port), client, false, place)

/** The database that an address names, without its password: none for an address that Vecdo cannot read. */
export function namedBy(address: string, folders: readonly string[]): NamedDatabase[] {
  const file = /^(file:|sqlite:\/*)(.+)$/i.exec(address)?.[2]?.replace(/\?.*$/, '')
  if (file) return [{ engine: 'sqlite', files: [...new Set(folders.map((folder) => resolve(folder, file)))] }]
  const parts =
    /^(postgres(?:ql)?|mysql|mariadb)(?:\+\w+)?:\/\/(?:([^:@/?#]*)(?::[^@/]*)?@)?[^/?#]*(?:\/([^?#]*))?/i.exec(address)
  if (!parts) return []
  const [, scheme = '', user = '', name = ''] = parts
  const engine = /^postgres/i.test(scheme) ? 'postgres' : 'mysql'
  const targets = engine === 'postgres' ? postgresTargets(address) : clientTargets('mysql', [address], {})
  // Several hosts are several databases, of which a tool takes the one that answers.
  const target = targets.length === 1 ? targets[0] : undefined
  // What its query says of them counts more, which Vecdo does not follow.
  if (!target || /[?&](dbname|user|options)=/i.test(address)) return [{ engine }]
  try {
    const [as, database] = [decodeURIComponent(user), decodeURIComponent(name)]
    return [{ engine, target, name: database || undefined, user: as || undefined }]
  } catch {
    return [{ engine }]
  }
}

/** The value of a variable in these files, the first that has it. */
function fromFiles(name: string, files: string[]): string | undefined {
  for (const file of files) {
    const text = readSmall(file)
    if (!text) continue
    const line = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`, 'm').exec(text)?.[1]
    if (line !== undefined) return line.trim().replace(/^(["'])(.*)\1$/, '$2')
  }
  return undefined
}

/** The text of a small file, up to 200 kB, read as `readItself` does. `null` when it is no such file. */
export function readSmall(path: string): string | null {
  try {
    // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
    return readItself(path, { limit: 200_000, follow: true })?.toString('utf8') ?? null
  } catch {
    return null
  }
}

/** A folder and its parents up to `root`, when it is inside it. */
function upTo(folder: string, root: string): string[] {
  const places = [folder]
  let place = folder
  while (place !== root && isInside(root, place) && dirname(place) !== place) {
    place = dirname(place)
    places.push(place)
  }
  return places
}

/**
 * How the project makes its database again, as far as Vecdo can tell: only its own scripts that migrate or seed, like
 * pnpm db:migrate, then pnpm db:seed, never one whose name says that it deploys or pushes, or else the ways of prisma,
 * rails, artisan or django. `null` when it finds none.
 */
export function remakeOf(folder: string, root: string): string | null {
  const migrateName = /^(db[:_-])?(migrate|migrations?([:_-](run|up|apply))?)$/i
  const seedName = /^(db[:_-])?seed$/i
  for (const place of upTo(folder, root)) {
    const names = Object.keys(packageScripts(place))
    const migrate = names.find((name) => migrateName.test(name))
    const seed = names.find((name) => seedName.test(name))
    if (migrate || seed) {
      const run = runnerOf(place, root)
      return [migrate, seed]
        .filter((name): name is string => name !== undefined)
        .map((name) => `${run} ${name}`)
        .join(', then ')
    }
  }
  for (const place of upTo(folder, root)) {
    if (readSmall(join(place, 'prisma/schema.prisma'))) {
      const seeds = /"seed"\s*:/.test(readSmall(join(place, 'package.json')) ?? '')
      return `npx prisma migrate dev${seeds ? ', which also seeds' : ''}`
    }
    if (readSmall(join(place, 'config/database.yml'))) return 'bin/rails db:setup'
    if (readSmall(join(place, 'artisan'))) return 'php artisan migrate --seed'
    if (readSmall(join(place, 'manage.py'))) return 'python manage.py migrate'
  }
  return null
}

function packageScripts(folder: string): Record<string, string> {
  try {
    const scripts = JSON.parse(readSmall(join(folder, 'package.json')) ?? '{}').scripts
    return scripts && typeof scripts === 'object' ? scripts : {}
  } catch {
    return {}
  }
}

/** How scripts of package.json run in this project, by its lockfile, like pnpm db:seed. */
function runnerOf(folder: string, root: string): string {
  for (const place of [...upTo(folder, root), root]) {
    if (readSmall(join(place, 'pnpm-lock.yaml')) !== null) return 'pnpm'
    if (readSmall(join(place, 'yarn.lock')) !== null) return 'yarn'
    if (['bun.lock', 'bun.lockb'].some((file) => existsSync(join(place, file)))) return 'bun run'
  }
  return 'npm run'
}

/** A command as it is written, without passwords and keys, and at most `max` letters long. */
export function shown(command: string, max = 240): string {
  const hidden = withoutSecrets(command)
    // Passwords that the clients take on the command line or from variables, also short ones.
    .replace(/\b(\w*(?:PASSWORD|PWD|SECRET|TOKEN|AUTH))=(?!\[hidden)("[^"]*"|'[^']*'|\S+)/gi, '$1=[hidden]')
    .replace(/(\b(?:redis-cli|valkey-cli)\b[^|;&\n]*?\s-a\s+)(?!\[hidden)("[^"]*"|'[^']*'|\S+)/g, '$1[hidden]')
    .replace(
      /(\b(?:mysql|mariadb|mycli|mysqladmin)\b[^|;&\n]*?\s-p)(?!\s|\[hidden)("[^"]*"|'[^']*'|\S+)/g,
      '$1[hidden]',
    )
    .replace(/(--pass(?:word)?[= ])(?!\[hidden)("[^"]*"|'[^']*'|\S+)/g, '$1[hidden]')
    .replace(/\b(password\s*=\s*)(?!\[hidden)('[^']*'|[^\s'"]+)/gi, '$1[hidden]')
    // The password of an address, also without a user, like redis://:s3cret@localhost, and -P of sqlcmd.
    .replace(/(\b[a-z][\w+.-]*:\/\/[^\s:@/]*:)(?!\[hidden)([^\s@/]+)(@)/gi, '$1[hidden]$3')
    .replace(/(\bsqlcmd\b[^|;&\n]*?\s-P\s*)(?!\[hidden)("[^"]*"|'[^']*'|\S+)/g, '$1[hidden]')
    .replace(/(\bmongo(?:sh)?\b[^|;&\n]*?\s(?:-p|--password)\s+)(?!\[hidden)("[^"]*"|'[^']*'|\S+)/g, '$1[hidden]')
    .replace(/\s+/g, ' ')
    .trim()
  return hidden.length > max ? `${hidden.slice(0, max - 1)}…` : hidden
}

/** The words of a call as one command again, with quotes around the words that need them. */
export function wordsShown(words: readonly string[]): string {
  return words.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word))).join(' ')
}

/** The options with values of a family of clients, for those who read their statements. */
export const clientValues = (family: 'postgres' | 'sqlite') => CLIENT_VALUES[family] as Set<string>
