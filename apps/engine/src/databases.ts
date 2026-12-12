import { statSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { withoutSecrets } from './masking.ts'
import { readItself } from './own-files.ts'
import { isInside } from './platform.ts'
import { programOf } from './shell.ts'

/**
 * Where the data is that a command changes or deletes, as the owner decided on 2026-12-10: a database on this computer,
 * on localhost, behind a unix socket, in a container of Docker or in a file like SQLite, belongs to work that the project
 * can make again, so agents change and delete it without asking, and Vecdo tells the user what went and how to make it
 * again. One elsewhere is asked. `unknown`: Vecdo cannot tell, which is asked like elsewhere before data goes.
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
  'sqlcmd',
])

/** Programs that run the next words in a container of this computer, with the word that does it. */
const CONTAINER_ENGINES = new Set(['docker', 'podman', 'nerdctl', 'docker-compose'])

/** Programs that run the next words on another computer, like a server or a cluster. */
const OTHER_COMPUTERS = new Set(['ssh', 'kubectl', 'oc', 'fly', 'flyctl', 'heroku', 'railway', 'render', 'gcloud'])

/**
 * Whether a host is this computer: localhost and its addresses, the names that containers use for it, a unix socket and
 * the name of this computer. In a container also the short name of another container, like db of docker compose.
 */
export function isHere(host: string, inContainer = false): boolean {
  const bare = host
    .trim()
    .replace(/^tcp:/i, '')
    .replace(/^\[(.*)\](:\d+)?$/, '$1')
    .replace(/(?<=[^:]):\d+$/, '') // a port, also after an address of IPv4
    .replace(/[,\\].*$/, '') // the port and instance of sqlcmd, like localhost,1433 or .\SQLEXPRESS
    .toLowerCase()
  if (bare === '' || bare.startsWith('/') || bare === '.' || bare === '(local)' || bare.startsWith('(localdb)')) {
    return true
  }
  if (/^(localhost|.+\.localhost|0\.0\.0\.0|::1?|127(\.\d{1,3}){3})$/.test(bare)) return true
  if (/^(host|gateway)\.(docker|containers)\.internal$|^host\.lima\.internal$/.test(bare)) return true
  const self = hostname().toLowerCase()
  if (bare === self || bare === self.replace(/\.local$/, '') || bare === `${self}.local`) return true
  return inContainer && /^[a-z0-9][a-z0-9_-]*$/.test(bare)
}

/**
 * The host in the address of a database, like postgres://me:secret@db.example.com:5432/shop: `''` for none, which is this
 * computer, and `null` when it is no address. A cluster of MongoDB found by DNS is elsewhere by its kind.
 */
export function hostOfAddress(address: string): string | null {
  if (/^(file:|sqlite:)/i.test(address) || /\.(db|sqlite3?|duckdb)$/i.test(address)) return ''
  const url = /^([a-z][\w+.-]*):\/\/(?:[^@/?#]*@)?(\[[^\]]*\]|[^/?#,]*)[^?#]*(\?[^#]*)?/i.exec(address)
  if (!url) return null
  const [, scheme = '', host = '', query = ''] = url
  if (/\+srv$/i.test(scheme)) return 'srv.cluster.elsewhere'
  // postgresql:///shop?host=/var/run/postgresql: the host stands in the query.
  const inQuery = /[?&]host=([^&]*)/.exec(query)?.[1]
  return host || (inQuery ? decodeURIComponent(inQuery) : '')
}

/** The value of an option, like -h db, -hdb, --host db or --host=db. */
function optionOf(args: readonly string[], short: string[], long: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    for (const name of long) {
      if (arg === name) return args[i + 1]
      if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1)
    }
    for (const name of short) {
      if (arg === name) return args[i + 1]
      if (arg.startsWith(name) && arg.length > name.length && !arg.startsWith('--')) return arg.slice(name.length)
    }
  }
  return undefined
}

/** Where a host or address that a command names is. A variable, like "$DATABASE_URL", cannot be known. */
function whereOf(value: string, inContainer: boolean): Where {
  if (/[$%`]/.test(value)) return 'unknown'
  const host = hostOfAddress(value) ?? value
  return isHere(host, inContainer) ? 'here' : 'elsewhere'
}

/**
 * Where the database is that the client at `index` of a call talks to: by its options and the variables in front of the
 * call, and by what runs it, like docker exec, which runs it in a container here, or ssh, which runs it elsewhere.
 */
export function clientWhere(
  words: readonly string[],
  index: number,
  env: Record<string, string | undefined>,
  /** It runs in a container already, like in sh -c of docker compose exec. */
  inside = false,
): Where {
  const before = words.slice(0, index).map(programOf)
  if (before.some((word) => OTHER_COMPUTERS.has(word))) return 'elsewhere'
  const engine = before.findIndex((word) => CONTAINER_ENGINES.has(word))
  const inContainer =
    inside || (engine >= 0 && before.slice(engine + 1).some((word) => word === 'exec' || word === 'run'))
  if (inContainer) {
    // A container engine of another computer, like docker -H ssh://server or a context of it.
    const options = words.slice(engine + 1, index)
    const host = optionOf(options, ['-H'], ['--host']) ?? env.DOCKER_HOST
    if (optionOf(options, ['-c'], ['--context']) !== undefined) return 'unknown'
    if (host && !/^(unix|npipe):/.test(host) && whereOf(host.replace(/^\w+:\/\//, ''), false) !== 'here') {
      return 'elsewhere'
    }
  }
  const client = programOf(words[index] ?? '')
  const args = words.slice(index + 1)
  const named = (value: string | undefined) => (value === undefined ? undefined : whereOf(value, inContainer))
  // Inside a container, the variables of this computer do not count.
  const fromEnv = (name: string) => (inContainer ? undefined : (env[name] ?? process.env[name]))
  const positional = args.filter((arg) => !arg.startsWith('-'))
  const address = positional.find((arg) => /^[a-z][\w+.-]*:\/\//i.test(arg) || /^\$/.test(arg))
  switch (client) {
    case 'sqlite3':
    case 'litecli':
      return 'here'
    case 'duckdb':
      return args.some((arg) => /^(md|motherduck):/i.test(arg)) ? 'elsewhere' : 'here'
    case 'psql':
    case 'pgcli':
    case 'usql': {
      const dbname = optionOf(args, ['-d'], ['--dbname'])
      const conninfo = [dbname, ...positional].find((arg) => arg !== undefined && /(^|\s)host=/.test(arg))
      return (
        named(optionOf(args, ['-h'], ['--host'])) ??
        named(conninfo && /(?:^|\s)host=(\S+)/.exec(conninfo)?.[1]) ??
        named(dbname && /:\/\/|^\$/.test(dbname) ? dbname : undefined) ??
        named(address) ??
        named(fromEnv('PGHOST')) ??
        'here'
      )
    }
    case 'mysql':
    case 'mariadb':
    case 'mycli':
      if (optionOf(args, ['-S'], ['--socket']) !== undefined) return 'here'
      return named(optionOf(args, ['-h'], ['--host'])) ?? named(address) ?? named(fromEnv('MYSQL_HOST')) ?? 'here'
    case 'mongosh':
    case 'mongo': {
      const hostAndDb = positional.find((arg) => /^[\w.-]+(:\d+)?\/\w/.test(arg))
      return named(optionOf(args, [], ['--host'])) ?? named(address) ?? named(hostAndDb?.replace(/\/.*$/, '')) ?? 'here'
    }
    case 'redis-cli':
      return named(optionOf(args, ['-h'], [])) ?? named(optionOf(args, ['-u'], [])) ?? 'here'
    case 'sqlcmd':
      return named(optionOf(args, ['-S'], [])) ?? named(fromEnv('SQLCMDSERVER')) ?? 'here'
    default:
      return 'unknown'
  }
}

/** Where dropdb and createdb of PostgreSQL work, which take the options of psql. */
export function dropdbWhere(args: readonly string[], env: Record<string, string | undefined>): Where {
  return clientWhere(['psql', ...args], 0, env)
}

/** Values that make a tool work on a database of production or staging. */
const LIVE = /^(prod|production|live|staging|stage)$/i

/**
 * Where the database is of a tool that changes it by the settings of the project, like prisma, drizzle-kit, rails or
 * artisan: by an address in the command, by the environment it names, and else by the address in the files of the project
 * that it reads, like .env, schema.prisma or config/database.yml. `folder` is where it runs, `root` the folder of the task.
 * `inContainer`: it runs in a container of this computer, like with docker compose run, where the short name of another
 * container, like db, is here too.
 */
export function toolWhere(
  tool: string,
  args: readonly string[],
  env: Record<string, string | undefined>,
  folder: string,
  root: string,
  inContainer = false,
): Where {
  for (const name of ['NODE_ENV', 'RAILS_ENV', 'RACK_ENV', 'APP_ENV', 'MIX_ENV']) {
    if (LIVE.test(env[name] ?? '')) return 'elsewhere'
  }
  const environment = optionOf(args, ['-e'], ['--env', '--environment'])
  if (environment && LIVE.test(environment)) return 'elsewhere'
  const address = optionOf(args, [], ['--url', '--db-url', '--database-url', '--from-url', '--to-url'])
  if (address) return whereOf(address, inContainer)
  // db push goes to the linked project unless --local, and db reset to the database here unless --linked.
  if (tool === 'supabase') {
    if (args[0] === 'db' && args[1] === 'push') return args.includes('--local') ? 'here' : 'elsewhere'
    return args.includes('--linked') ? 'elsewhere' : 'here'
  }
  if (tool === 'wrangler') return args.includes('--remote') ? 'elsewhere' : 'here'
  const files = settingsOf(tool, args, folder, root)
  if (files.local) return 'here'
  const names = [...files.names, ...ADDRESS_NAMES]
  for (const name of names) {
    const value = env[name] ?? dotEnv(name, folder, root) ?? process.env[name]
    if (value !== undefined && value !== '') return whereOf(value, inContainer)
  }
  return files.host === undefined ? 'unknown' : whereOf(files.host, inContainer)
}

/** The variables that usually hold the address or the host of the database of a project. */
const ADDRESS_NAMES = [
  'DATABASE_URL',
  'DB_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'MYSQL_URL',
  'MONGODB_URI',
  'MONGO_URL',
  'DB_HOST',
  'PGHOST',
  'MYSQL_HOST',
]

/**
 * What the settings of a tool say: the variables it takes the address from, like env("DATABASE_URL") in schema.prisma,
 * whether its database is a file here, like SQLite, and the host written in them, like in config/database.yml of rails.
 */
function settingsOf(
  tool: string,
  args: readonly string[],
  folder: string,
  root: string,
): { names: string[]; local: boolean; host?: string } {
  const read = (file: string) => readSmall(resolve(folder, file)) ?? readSmall(resolve(root, file))
  if (tool === 'prisma') {
    const schema = read(optionOf(args, [], ['--schema']) ?? 'prisma/schema.prisma') ?? read('schema.prisma') ?? ''
    const source = /datasource\s+\w+\s*\{([^}]*)\}/.exec(schema)?.[1] ?? ''
    return {
      names: [...source.matchAll(/env\(\s*"(\w+)"\s*\)/g)].map((match) => match[1] ?? ''),
      local: /provider\s*=\s*"sqlite"/.test(source),
    }
  }
  if (tool === 'drizzle-kit') {
    const config =
      ['drizzle.config.ts', 'drizzle.config.js', 'drizzle.config.mjs', 'drizzle.config.json'].map(read).find(Boolean) ??
      ''
    return {
      names: [...config.matchAll(/process\.env\.(\w+)|process\.env\[\s*["'](\w+)["']\s*\]/g)].map(
        (match) => match[1] ?? match[2] ?? '',
      ),
      local: /dialect\s*:\s*["']sqlite["']/.test(config) && !/turso|libsql/.test(config),
    }
  }
  if (tool === 'rails' || tool === 'rake') {
    const settings = read('config/database.yml') ?? ''
    // The block of development, until the next one that is not indented.
    const block = /^development:\s*\n((?:[ \t]+.*\n?|\s*\n)*)/m.exec(settings)?.[1] ?? ''
    const host = /^\s+host:\s*["']?([^"'\s#]+)/m.exec(block)?.[1]
    const url = /^\s+url:\s*["']?([^"'\s#]+)/m.exec(block)?.[1]
    return {
      names: [],
      local: /adapter:\s*sqlite/.test(block),
      ...(url ? { host: url } : host ? { host } : settings ? { host: '' } : {}),
    }
  }
  if (tool === 'artisan') {
    const connection = dotEnv('DB_CONNECTION', folder, root)
    return { names: ['DB_HOST'], local: connection === 'sqlite' }
  }
  return { names: [], local: false }
}

/** The value of a variable in the .env files of a folder and its parents up to the folder of the task. */
function dotEnv(name: string, folder: string, root: string): string | undefined {
  for (const place of upTo(folder, root)) {
    for (const file of ['.env.local', '.env.development.local', '.env.development', '.env']) {
      const text = readSmall(join(place, file))
      if (!text) continue
      const line = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`, 'm').exec(text)?.[1]
      if (line !== undefined) return line.trim().replace(/^(["'])(.*)\1$/, '$2')
    }
  }
  return undefined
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

function readSmall(path: string): string | null {
  try {
    // Opened once, so that a pipe put in its place after a look never keeps the engine waiting.
    return readItself(path, { limit: 200_000, follow: true })?.toString('utf8') ?? null
  } catch {
    return null
  }
}

/**
 * How the project makes its database again, as far as Vecdo can tell: its own scripts for migrations and a seed, like
 * pnpm db:migrate, then pnpm db:seed, or else the ways of prisma, rails, artisan or django. `null` when it finds none.
 */
export function remakeOf(folder: string, root: string): string | null {
  for (const place of upTo(folder, root)) {
    const scripts = packageScripts(place)
    const names = Object.keys(scripts)
    const migrate = names.find((name) => /(^|[:_-])(migrate|migrations?:run|migrate:deploy|push|setup)$/i.test(name))
    const seed = names.find((name) => /(^|[:_-])seed$/i.test(name))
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
      return `npx prisma migrate deploy${seeds ? ', then npx prisma db seed' : ''}`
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
    if (['bun.lock', 'bun.lockb'].some((file) => exists(join(place, file)))) return 'bun run'
  }
  return 'npm run'
}

function exists(path: string): boolean {
  try {
    statSync(path)
    return true
  } catch {
    return false
  }
}

/** A command as it is written, without passwords and keys, and at most `max` letters long. */
export function shown(command: string, max = 240): string {
  const hidden = withoutSecrets(command)
    // mysql -psecret, where the password follows the option without a space.
    .replace(/(\b(?:mysql|mariadb|mycli)\b[^|;&\n]*?\s-p)(?!\s)("[^"]*"|'[^']*'|\S+)/g, '$1[hidden password]')
    .replace(/\s+/g, ' ')
    .trim()
  return hidden.length > max ? `${hidden.slice(0, max - 1)}…` : hidden
}

/** The words of a call as one command again, with quotes around the words that need them. */
export function wordsShown(words: readonly string[]): string {
  return words.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : JSON.stringify(word))).join(' ')
}
