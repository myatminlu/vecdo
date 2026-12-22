import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type Activity,
  type Container,
  containerOf,
  type DatabaseServer,
  type DatabaseState,
  digestOfState,
  inContainer,
  jsonOf,
  runTool,
  type ServerDatabase,
  type Start,
  startTool,
  ToolFailed,
  tookTooLong,
} from './database-servers.ts'
import { listenerNow } from './databases.ts'
import type { ServerAt } from './databases-taken.ts'
import { NotKept } from './kept-files.ts'
import type { ChildProcessWithoutNullStreams } from './processes.ts'

// PostgreSQL. One session keeps a snapshot open: what the database holds is counted in it, and pg_dump copies the very
// same moment, so that rows written meanwhile are in neither, and a yes is never about two moments. The copy is then
// loaded into a throwaway database of the same server, which has the same version, the same extensions, like pgvector,
// and the same roles, and is counted the same way.

type Tool = 'psql' | 'pg_dump' | 'pg_restore'

/** How the tools of one server start: in its container, or those of its version on this computer. */
interface Reach {
  start(tool: Tool, args: string[], options?: string): Start
  container: Container | null
}

/** Settings that change how a value is written, set the same wherever values are compared. */
const SAME_WORDS = [
  ...['timezone=UTC', 'datestyle=ISO', 'intervalstyle=postgres', 'bytea_output=hex', 'extra_float_digits=1'],
  ...['lc_monetary=C', 'row_security=off', 'search_path=pg_catalog', 'xmloption=content', 'jit=off'],
]
/** How long one statement, and waiting for a lock, may take: something else, like a migration, may hold a table. */
const PATIENCE = ['statement_timeout=170000', 'lock_timeout=10000', 'idle_in_transaction_session_timeout=300000']

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`
const text = (value: string) => `'${value.replaceAll("'", "''")}'`

/** What a name may be, so that no program of PostgreSQL takes it for an address or an option. */
const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ .@+-]{0,62}$/u

/** What went wrong, in words of Vecdo's own: what the server says may hold rows, or words meant for an agent. */
function whyOf(error: unknown): Error {
  if (!(error instanceof ToolFailed)) return error instanceof Error ? error : new NotKept('it could not be copied')
  const { said } = error
  const code = /(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b/.exec(said)?.[1]
  if (code === '42501' || /permission denied|must be (owner|superuser|member)|not permitted/i.test(said)) {
    return new NotKept('the user of the command may not copy all of it, or may not make the database that proves it')
  }
  if (/password|fe_sendauth|authentication failed|pg_hba\.conf|Peer auth/i.test(said) || code?.startsWith('28')) {
    return new NotKept('its server asks for a password, which Vecdo never reads')
  }
  if (code === '53100' || /No space left/i.test(said)) return new NotKept('the disk of its server is full')
  if (code === '57014' || code === '55P03' || /timeout|canceling/i.test(said)) return tookTooLong()
  if (
    /connection to server|could not connect|Connection refused|starting up|shutting down|is not running/i.test(said)
  ) {
    return new NotKept('its server does not answer')
  }
  if (/version mismatch|unsupported version|unrecognized/i.test(said)) {
    return new NotKept('the tools of its server are of another version')
  }
  return new NotKept('it could not be copied and proven')
}

const own = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    throw whyOf(error)
  }
}

/** psql with nothing of the user's settings, that never asks for a password, stops at the first error, and names it. */
const PSQL = ['-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate']

/** One session of psql that stays open, for a transaction that others look into. */
class Session {
  readonly #child: ChildProcessWithoutNullStreams
  #out = ''
  #said = ''
  #ended: Error | null = null
  #heard: () => void = () => {}

  constructor(start: Start, signal: AbortSignal) {
    this.#child = startTool(start, signal)
    this.#child.stdout.on('data', (part: Buffer) => {
      this.#out += part.toString('utf8')
      if (this.#out.length > 256 * 1024 * 1024) this.close()
      this.#heard()
    })
    this.#child.stderr.on('data', (part: Buffer) => {
      if (this.#said.length < 20_000) this.#said += part.toString('utf8')
    })
    this.#child.stdin.on('error', () => {})
    const end = () => {
      this.#ended ??= signal.aborted ? tookTooLong() : new ToolFailed(this.#said)
      this.#heard()
    }
    this.#child.on('error', end)
    this.#child.on('close', end)
  }

  /** Runs statements and gives the lines that they print. */
  async ask(sql: string): Promise<string[]> {
    const mark = `vecdo-${randomBytes(12).toString('hex')}`
    this.#child.stdin.write(`${sql}\n\\echo ${mark}\n`)
    for (;;) {
      const at = this.#out.indexOf(`${mark}\n`)
      if (at >= 0) {
        const lines = this.#out.slice(0, at).split('\n').filter(Boolean)
        this.#out = this.#out.slice(at + mark.length + 1)
        return lines
      }
      if (this.#ended) throw this.#ended
      await new Promise<void>((heard) => {
        this.#heard = heard
      })
    }
  }

  close(): void {
    this.#ended ??= new ToolFailed('closed')
    this.#child.stdin.end()
    this.#child.kill('SIGKILL')
  }
}

/** The server that a command means, with the user it connects as and never more rights than that. */
export async function findPostgres(at: ServerDatabase, signal: AbortSignal): Promise<DatabaseServer> {
  return own(async () => {
    const container = await containerOf(at.server, 5432, signal)
    let { name, user } = at
    if (container && (name === null || user === null)) {
      // Whom and which psql takes there by itself: its two variables, or the user of the container.
      const script = 'printf "%s\\n" "$PGUSER" "$PGDATABASE"; id -un'
      const start = inContainer(container.id, 'sh', ['-c', script])
      const [as = '', database = '', self = ''] = (await runTool(start, signal)).split('\n')
      user ??= as || self
      name ??= database || user
    }
    if (!name || !user || !NAME.test(name) || !NAME.test(user)) throw new NotKept('Vecdo cannot tell which one it is')
    const reach = container ? insideOf(container) : await besideOf(at.server, name, user, signal)
    return new Postgres(reach, name, user, signal).open()
  })
}

/** The tools of the server in its container, as the user that docker exec has there, through its own socket. */
function insideOf(container: Container): Reach {
  // Not where the variables of the container lead, like PGHOST of another server.
  const without = ['PGHOST', 'PGHOSTADDR', 'PGSERVICE'].flatMap((name) => ['-u', name])
  const port = ['-p', String(container.port ?? 5432)]
  return {
    container,
    start: (tool, args, options = '') =>
      inContainer(container.id, 'env', [...without, tool, ...port, ...args], {
        ...{ PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'vecdo', PGOPTIONS: options },
      }),
  }
}

/** Where the tools of a version of PostgreSQL are on this computer, each by its whole path. */
const FOLDERS = (version: number): string[] => [
  ...[`/opt/homebrew/opt/postgresql@${version}/bin`, `/usr/local/opt/postgresql@${version}/bin`],
  ...[`/usr/lib/postgresql/${version}/bin`, `/usr/pgsql-${version}/bin`, `/Library/PostgreSQL/${version}/bin`],
  `/Applications/Postgres.app/Contents/Versions/${version}/bin`,
  ...['/opt/homebrew/opt/libpq/bin', '/usr/local/opt/libpq/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'],
]
const VERSIONS = [18, 17, 16, 15, 14, 13, 12]

/** The tools of this computer that are of the version of the server that listens on a port or a socket. */
async function besideOf(server: ServerAt, name: string, user: string, signal: AbortSignal): Promise<Reach> {
  if (server.kind !== 'port' && server.kind !== 'socket') throw new NotKept('its container is not there')
  const socket = server.kind === 'socket' ? /^(.*)\/\.s\.PGSQL\.(\d+)$/.exec(server.path) : null
  if (server.kind === 'socket' && !socket) throw new NotKept('Vecdo cannot tell which one it is')
  // Looked at again, because a port or a socket may have another owner by now, like a tunnel.
  const target = server.kind === 'port' ? { port: server.port } : { socket: server.path }
  if (listenerNow(target) !== 'program') throw new NotKept('Vecdo cannot tell which server answers there')
  const [host, port] = server.kind === 'port' ? ['127.0.0.1', server.port] : [socket?.[1] ?? '', socket?.[2] ?? '']
  // Nothing of the user's own settings, where a password or another server may be.
  const env = {
    ...{ PATH: '/usr/bin:/bin', LC_ALL: 'C', PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'vecdo' },
    ...{ PGPASSFILE: '/dev/null', PGSERVICEFILE: '/dev/null', PGSYSCONFDIR: '/dev/null' },
  }
  const reach = (folder: string): Reach => ({
    container: null,
    start: (tool, args, options = '') => ({
      ...{ file: join(folder, tool), args: ['-h', host, '-p', String(port), ...args] },
      env: { ...env, PGOPTIONS: options },
    }),
  })
  const any = VERSIONS.flatMap(FOLDERS).find((folder) => existsSync(join(folder, 'psql')))
  if (!any) throw new NotKept('Vecdo finds no tools of PostgreSQL on this computer')
  // Never in the database itself, whose server counts who comes in.
  const from = fromBeside(name)
  const said = await runTool(reach(any).start('psql', [...PSQL, '-U', user, '-d', from, '-c', VERSION]), signal)
  const version = Math.floor(Number(said) / 10_000)
  for (const folder of FOLDERS(version)) {
    if (!(['psql', 'pg_dump', 'pg_restore'] as const).every((tool) => existsSync(join(folder, tool)))) continue
    const own = await runTool({ file: join(folder, 'pg_dump'), args: ['--version'], env }, signal).catch(() => '')
    if (Number(/\b(\d+)(?:\.\d+)*\b/.exec(own)?.[1]) === version) return reach(folder)
  }
  throw new NotKept(`Vecdo finds no tools of PostgreSQL ${version} on this computer, only of another version`)
}

/** The database from which another one is looked at, made and removed. */
const fromBeside = (name: string): string => (name === 'postgres' ? 'template1' : 'postgres')

const VERSION = "SELECT current_setting('server_version_num')"

/** What belongs to a database besides what is in it, which a dump leaves out. */
interface About {
  owner: string
  encoding: string
  collate: string
  ctype: string
  provider: string
  locale: string | null
  rules: string | null
  limit: number
  comment: string | null
  settings: string[]
  roles: { role: string; settings: string[] }[]
  /** `null`: as PostgreSQL makes one. */
  grants: { to: string | null; what: string; pass: boolean }[] | null
}

/** Settings whose value is a list of names, which stands in SQL as it is and not as one text. */
const LISTS = new Set(['search_path', 'temp_tablespaces', 'local_preload_libraries', 'session_preload_libraries'])
const LIST = /^("(?:[^"]|"")*"|[A-Za-z_][\w$]*)(\s*,\s*("(?:[^"]|"")*"|[A-Za-z_][\w$]*))*$/

function setting(entry: string): string {
  const [, name = '', value = ''] = /^([\w.]+)=(.*)$/s.exec(entry) ?? []
  if (!name) throw new NotKept('one of its settings cannot be read')
  const named = name.split('.').map(ident).join('.')
  if (!LISTS.has(name.toLowerCase())) return `SET ${named} TO ${text(value)}`
  if (value === '' || value === '""') return `SET ${named} TO ''`
  if (!LIST.test(value)) throw new NotKept('one of its settings cannot be read')
  return `SET ${named} TO ${value}`
}

class Postgres implements DatabaseServer {
  readonly engine = 'postgres'
  id = ''
  where = ''
  readonly name: string
  readonly #reach: Reach
  readonly #user: string
  readonly #signal: AbortSignal
  #version = 0
  /** The database from which others are made and removed, never the one that is kept. */
  #from: string

  constructor(reach: Reach, name: string, user: string, signal: AbortSignal) {
    this.#reach = reach
    this.name = name
    this.#user = user
    this.#signal = signal
    this.#from = fromBeside(name)
  }

  async open(): Promise<this> {
    type Self = { version: number; id: string; makes: boolean; standby: boolean }
    const self = await this.#one<Self>(`SELECT json_build_object(
      'version', current_setting('server_version_num')::int,
      'id', (SELECT system_identifier::text FROM pg_control_system()),
      'makes', (SELECT rolcreatedb OR rolsuper FROM pg_roles WHERE rolname = current_user),
      'standby', pg_is_in_recovery())`)
    this.#version = Math.floor(self.version / 10_000)
    if (this.#version < 12) throw new NotKept('its PostgreSQL is older than what Vecdo keeps')
    if (self.standby) throw new NotKept('its server only follows another one')
    if (!self.makes) {
      throw new NotKept('the user of the command may not make the database on its server that proves a copy')
    }
    this.id = `postgres ${self.id}`
    const { container } = this.#reach
    this.where = `PostgreSQL ${this.#version} ${container ? `in the container ${container.name}` : 'on this computer'}`
    return this
  }

  /** Runs one statement in a database and gives what it prints as JSON. */
  async #one<T>(sql: string, database = this.#from): Promise<T> {
    return jsonOf<T>(await this.#run([sql], database))
  }

  #run(statements: string[], database = this.#from): Promise<string> {
    const commands = statements.flatMap((sql) => ['-c', sql])
    const options = PATIENCE.map((set) => `-c ${set}`).join(' ')
    const start = this.#reach.start('psql', [...PSQL, '-U', this.#user, '-d', database, ...commands], options)
    return runTool(start, this.#signal)
  }

  size(): Promise<number | null> {
    return own(async () => {
      const { bytes, space } = await this.#one<{ bytes: number | null; space: string | null }>(
        `SELECT json_build_object('bytes', (SELECT pg_database_size(oid) FROM pg_database WHERE datname = ${text(this.name)}),
          'space', (SELECT spcname FROM pg_database d JOIN pg_tablespace t ON t.oid = d.dattablespace
            WHERE datname = ${text(this.name)}))`,
      )
      if (space !== null && space !== 'pg_default') throw new NotKept('it is in a tablespace of its own')
      return bytes
    })
  }

  async free(): Promise<number | null> {
    const { container } = this.#reach
    if (!container) {
      const space = await statfs('/').catch(() => null)
      return space ? space.bavail * space.bsize : null
    }
    // Where the images of PostgreSQL keep the data, also of a volume, which df shows apart.
    const start = inContainer(container.id, 'sh', ['-c', 'df -Pk "$PGDATA" || df -Pk /var/lib/postgresql'])
    const said = await runTool(start, this.#signal).catch(() => '')
    const blocks = Number(/\s(\d+)\s+\d+%\s/.exec(said.split('\n')[1] ?? '')?.[1])
    return Number.isFinite(blocks) ? blocks * 1024 : null
  }

  #session(database: string): Session {
    const options = [...PATIENCE, ...SAME_WORDS].map((set) => `-c ${set}`).join(' ')
    return new Session(this.#reach.start('psql', [...PSQL, '-U', this.#user, '-d', database], options), this.#signal)
  }

  dump(
    file: string,
    room: number,
    known: (state: DatabaseState) => boolean,
  ): Promise<{ state: DatabaseState; about: string }> {
    return own(async () => {
      const about = JSON.stringify(await this.#about())
      const session = this.#session(this.name)
      try {
        await session.ask('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;')
        const [snapshot = ''] = await session.ask('SELECT pg_export_snapshot();')
        if (!/^[0-9A-F-]{3,64}$/i.test(snapshot)) throw new NotKept('its server gave no moment to copy it at')
        const state = await stateIn(session)
        if (known(state)) return { state, about }
        const args = [
          ...['-w', '-U', this.#user, '-d', this.name, '--format=custom', '--compress=3', '--lock-wait-timeout=10s'],
          ...[`--snapshot=${snapshot}`, '--load-via-partition-root', '--quote-all-identifiers'],
        ]
        await runTool(this.#reach.start('pg_dump', args), this.#signal, { into: file, room })
        // A sequence moves outside of the snapshot: where each was before and after the copy.
        return { state: { ...state, later: await countersIn(session) }, about }
      } finally {
        session.close()
      }
    })
  }

  load(file: string, scratch: string, about: string): Promise<DatabaseState> {
    return own(async () => {
      await this.#make(scratch, JSON.parse(about) as About)
      const args = ['-w', '-U', this.#user, '-d', scratch, '--exit-on-error', '--single-transaction']
      await runTool(this.#reach.start('pg_restore', args), this.#signal, { from: file })
      return this.#state(scratch)
    })
  }

  async #state(database: string): Promise<DatabaseState> {
    const session = this.#session(database)
    try {
      await session.ask('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;')
      return await stateIn(session)
    } finally {
      session.close()
    }
  }

  drop(scratch: string): Promise<void> {
    return own(async () => {
      if (!SCRATCH.test(scratch)) throw new Error('Not a database of Vecdo')
      const force = this.#version >= 13 ? ' WITH (FORCE)' : ''
      await this.#run([`DROP DATABASE IF EXISTS ${ident(scratch)}${force}`])
    })
  }

  async #about(): Promise<About> {
    // The locale of ICU has another name in each version, so the row comes as a whole.
    type Row = Record<string, string | null>
    const about = await this.#one<Omit<About, 'locale' | 'rules' | 'provider'> & { row: Row; owner: string }>(
      `SELECT json_build_object('row', to_json(d), 'owner', pg_get_userbyid(d.datdba),
        'encoding', pg_encoding_to_char(d.encoding), 'collate', d.datcollate, 'ctype', d.datctype,
        'limit', d.datconnlimit, 'comment', shobj_description(d.oid, 'pg_database'),
        'settings', coalesce((SELECT to_json(setconfig) FROM pg_db_role_setting
          WHERE setdatabase = d.oid AND setrole = 0), '[]'::json),
        'roles', coalesce((SELECT json_agg(json_build_object('role', pg_get_userbyid(setrole), 'settings', setconfig))
          FROM pg_db_role_setting WHERE setdatabase = d.oid AND setrole <> 0), '[]'::json),
        'grants', CASE WHEN d.datacl IS NULL THEN NULL ELSE coalesce((SELECT json_agg(json_build_object(
          'to', CASE WHEN grantee = 0 THEN NULL ELSE pg_get_userbyid(grantee) END, 'what', privilege_type,
          'pass', is_grantable)) FROM aclexplode(d.datacl)), '[]'::json) END)
        FROM pg_database d WHERE datname = ${text(this.name)}`,
    )
    const { row, ...rest } = about
    return {
      ...rest,
      provider: row.datlocprovider ?? 'c',
      locale: row.datlocale ?? row.daticulocale ?? null,
      rules: row.daticurules ?? null,
    }
  }

  /** Makes an empty database like the one that was kept, out of the one that has nothing in it. */
  async #make(scratch: string, about: About): Promise<void> {
    if (!SCRATCH.test(scratch)) throw new Error('Not a database of Vecdo')
    const parts = [`ENCODING ${text(about.encoding)}`, `LC_COLLATE ${text(about.collate)}`]
    parts.push(`LC_CTYPE ${text(about.ctype)}`)
    if (this.#version >= 15) {
      const provider = { i: 'icu', b: 'builtin', c: 'libc' }[about.provider]
      if (!provider) throw new NotKept('its language has a provider that Vecdo does not know')
      parts.push(`LOCALE_PROVIDER ${provider}`)
      if (provider === 'icu') parts.push(`ICU_LOCALE ${text(about.locale ?? '')}`)
      if (provider === 'builtin') parts.push(`BUILTIN_LOCALE ${text(about.locale ?? '')}`)
      if (about.rules) parts.push(`ICU_RULES ${text(about.rules)}`)
    }
    await this.#run([`CREATE DATABASE ${ident(scratch)} TEMPLATE template0 ${parts.join(' ')}`])
  }

  /** What `load` leaves out, because a scratch database needs none of it: whose it is, its settings and its rights. */
  async #like(database: string, about: About): Promise<void> {
    const it = ident(database)
    const { settings, roles, grants, limit, comment, owner } = about
    const statements = [
      ...settings.map((entry) => `ALTER DATABASE ${it} ${setting(entry)}`),
      ...roles.flatMap(({ role, settings }) =>
        settings.map((entry) => `ALTER ROLE ${ident(role)} IN DATABASE ${it} ${setting(entry)}`),
      ),
      ...(comment === null ? [] : [`COMMENT ON DATABASE ${it} IS ${text(comment)}`]),
      ...(limit === -1 ? [] : [`ALTER DATABASE ${it} CONNECTION LIMIT ${Number(limit)}`]),
      ...(owner === this.#user ? [] : [`ALTER DATABASE ${it} OWNER TO ${ident(owner)}`]),
    ]
    if (grants) {
      statements.push(`REVOKE ALL ON DATABASE ${it} FROM PUBLIC, ${ident(owner)}`)
      for (const { to, what, pass } of grants) {
        if (!/^(CREATE|CONNECT|TEMPORARY)$/.test(what)) throw new NotKept('one of its rights cannot be read')
        const option = pass && to !== null ? ' WITH GRANT OPTION' : ''
        statements.push(`GRANT ${what} ON DATABASE ${it} TO ${to === null ? 'PUBLIC' : ident(to)}${option}`)
      }
    }
    if (statements.length > 0) await this.#run(statements)
  }

  replace(file: string, scratch: string, old: string, about: string, was: string | null): Promise<DatabaseState> {
    return own(async () => {
      const state = await this.load(file, scratch, about)
      await this.#like(scratch, JSON.parse(about) as About)
      const [it, back, away] = [ident(this.name), ident(scratch), ident(old)]
      if (was === null) {
        await this.#run([`ALTER DATABASE ${back} RENAME TO ${it}`])
        return state
      }
      // Nobody is in it when it changes its name. What connects again finds the one that was put back.
      await this.#run([`ALTER DATABASE ${it} WITH ALLOW_CONNECTIONS false`])
      try {
        await this.#alone(this.name)
        const swap = `BEGIN; ALTER DATABASE ${it} RENAME TO ${away}; ALTER DATABASE ${back} RENAME TO ${it}; COMMIT`
        await this.#run([swap])
      } catch (error) {
        await this.#run([`ALTER DATABASE ${it} WITH ALLOW_CONNECTIONS true`])
        throw error
      }
      await this.#run([`ALTER DATABASE ${away} WITH ALLOW_CONNECTIONS true`])
      // What goes now is exactly what was kept before, or it stays: somebody wrote in between.
      if (digestOfState(await this.#state(old)) !== was) {
        await this.repair(scratch, old)
        throw new NotKept('something wrote into it meanwhile. It is as it was')
      }
      await this.drop(old)
      return state
    })
  }

  /** Waits until nobody is connected to a database that takes no new connections. */
  async #alone(database: string): Promise<void> {
    for (let tries = 0; ; tries++) {
      const others = await this.#one<number>(
        `SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
          WHERE datname = ${text(database)} AND pid <> pg_backend_pid()`,
      )
      if (others === 0) return
      if (tries === 50) throw new NotKept('something stays connected to it')
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }

  get container(): { id: string; name: string } | null {
    const { container } = this.#reach
    return container && { id: container.id, name: container.name }
  }

  activity(): Promise<Activity> {
    return own(async () => {
      // Each server from 14 on counts the sessions of a database and how long they were, only those of clients.
      const counted = `(SELECT concat_ws(' ', sessions, session_time, stats_reset) FROM pg_stat_database
        WHERE datname = ${text(this.name)})`
      return this.#one<Activity>(`SELECT json_build_object(
        'connected', (SELECT count(*) FROM pg_stat_activity WHERE datname = ${text(this.name)}),
        'sessions', ${this.#version >= 14 ? counted : 'NULL::text'},
        'birth', (SELECT oid::text FROM pg_database WHERE datname = ${text(this.name)}),
        'newest', (SELECT max(oid)::text FROM pg_database))`)
    })
  }

  remove(old: string, was: string): Promise<void> {
    return own(async () => {
      const [it, away] = [ident(this.name), ident(old)]
      const alone = async () => {
        // Nobody's connection is cut for it: what somebody works with is not unused.
        if ((await this.activity()).connected > 0) throw new NotKept('something is connected to it now')
      }
      await alone()
      await this.#run([`ALTER DATABASE ${it} WITH ALLOW_CONNECTIONS false`])
      try {
        await alone()
        await this.#run([`ALTER DATABASE ${it} RENAME TO ${away}`])
      } catch (error) {
        await this.#run([`ALTER DATABASE ${it} WITH ALLOW_CONNECTIONS true`])
        throw error
      }
      await this.#run([`ALTER DATABASE ${away} WITH ALLOW_CONNECTIONS true`])
      // What goes is exactly what was kept, or it stays: somebody wrote in between.
      if (digestOfState(await this.#state(old)) !== was) throw new NotKept('something wrote into it meanwhile')
      await this.drop(old)
    })
  }

  putBack(old: string): Promise<void> {
    return own(async () => {
      const there = await this.#one<string[]>(
        `SELECT coalesce(json_agg(datname), '[]'::json) FROM pg_database
          WHERE datname IN (${[this.name, old].map(text).join(', ')})`,
      )
      if (there.includes(old)) {
        if (there.includes(this.name)) throw new NotKept('there is another one of its name now')
        await this.#run([`ALTER DATABASE ${ident(old)} RENAME TO ${ident(this.name)}`])
      }
      if (there.length > 0) await this.#run([`ALTER DATABASE ${ident(this.name)} WITH ALLOW_CONNECTIONS true`])
    })
  }

  copyAs(file: string, scratch: string, name: string, about: string): Promise<DatabaseState> {
    return own(async () => {
      if (!NAME.test(name)) throw new Error('Not a name of a database')
      const state = await this.load(file, scratch, about)
      await this.#like(scratch, JSON.parse(about) as About)
      // Fails when there is one of that name, which stays as it is.
      await this.#run([`ALTER DATABASE ${ident(scratch)} RENAME TO ${ident(name)}`])
      return state
    })
  }

  repair(scratch: string, old: string): Promise<void> {
    return own(async () => {
      const there = await this.#one<string[]>(
        `SELECT coalesce(json_agg(datname), '[]'::json) FROM pg_database
          WHERE datname IN (${[this.name, scratch, old].map(text).join(', ')})`,
      )
      const [it, back, away] = [ident(this.name), ident(scratch), ident(old)]
      if (there.includes(old)) {
        await this.#run([`ALTER DATABASE ${away} WITH ALLOW_CONNECTIONS false`])
        await this.#alone(old)
        if (there.includes(this.name)) {
          // The one that was put back made its way in, and nobody can tell what the other got since: as it was.
          await this.#run([`ALTER DATABASE ${it} WITH ALLOW_CONNECTIONS false`])
          await this.#alone(this.name)
          await this.#run([
            `BEGIN; ALTER DATABASE ${it} RENAME TO ${back}; ALTER DATABASE ${away} RENAME TO ${it}; COMMIT`,
          ])
        } else await this.#run([`ALTER DATABASE ${away} RENAME TO ${it}`])
      }
      if (there.includes(old) || there.includes(this.name)) {
        await this.#run([`ALTER DATABASE ${it} WITH ALLOW_CONNECTIONS true`])
      }
      await this.drop(scratch)
    })
  }
}

/** The names of the databases that Vecdo makes for a moment, so that it never removes another one. */
export const SCRATCH = /^vecdo_(proof|undo|old)_[0-9a-f]{16}$/

/** What is no part of the database itself: what the server has, and what an extension brings, which a dump names only. */
const OWN = (oid: string, catalog: string) =>
  `NOT EXISTS (SELECT FROM pg_depend x WHERE x.classid = '${catalog}'::regclass AND x.objid = ${oid} AND x.deptype = 'e')`
const USERS = `n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'`

async function countersIn(session: Session): Promise<Record<string, string>> {
  const [listed = '[]'] = await session.ask(
    `SELECT coalesce(json_agg(format('%I.%I', n.nspname, c.relname) ORDER BY 1), '[]'::json)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'S' AND ${USERS};`,
  )
  const names = jsonOf<string[]>(listed)
  const said = await session.ask(
    names.map((name) => `SELECT json_build_array(last_value, is_called) FROM ${name};`).join('\n'),
  )
  if (said.length !== names.length) throw new NotKept('its sequences could not be read')
  return Object.fromEntries(names.map((name, n) => [name, jsonOf<[number, boolean]>(said[n] ?? '').join(' ')]))
}

/** What a database holds at the moment of the transaction that is open in the session. */
async function stateIn(session: Session): Promise<DatabaseState> {
  // What a copy would leave out, or what leads to another server.
  const [unknown = ''] = await session.ask(`SELECT json_build_object(
    'foreign', (SELECT count(*) FROM pg_foreign_server),
    'publications', (SELECT count(*) FROM pg_publication),
    'subscriptions', (SELECT count(s.oid) FROM pg_subscription s
      WHERE s.subdbid = (SELECT oid FROM pg_database WHERE datname = current_database())),
    'large', (SELECT count(*) FROM pg_largeobject_metadata));`)
  const has = jsonOf<Record<'foreign' | 'publications' | 'subscriptions' | 'large', number>>(unknown)
  if (has.foreign > 0) throw new NotKept('it has tables of another server in it')
  if (has.publications + has.subscriptions > 0) throw new NotKept('it is copied to or from another server')
  const [listed = '[]'] = await session.ask(
    `SELECT coalesce(json_agg(json_build_array(format('%I.%I', n.nspname, c.relname), c.relkind) ORDER BY 1), '[]'::json)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relpersistence <> 't' AND ${USERS};`,
  )
  const tables = jsonOf<[string, string][]>(listed)
  // Each row as text, with a name that no column has, so that the row is meant and never a column. Their sum does not
  // depend on the order in which they come.
  const row = 'vecdo_the_row'
  const hash = `sum(('x' || substr(md5(${row}::text), 1, 15))::bit(60)::bigint)`
  const said = await session.ask(
    tables
      .map(([name, kind]) => {
        const from = kind === 'p' ? name : `ONLY ${name}`
        return `SELECT json_build_array(count(*), coalesce(${hash}, 0)::text) FROM ${from} AS ${row};`
      })
      .join('\n'),
  )
  if (said.length !== tables.length) throw new NotKept('its tables could not be counted')
  const state: DatabaseState = { tables: {}, counters: {}, names: '' }
  for (const [n, [name]] of tables.entries()) {
    const [rows, sum] = jsonOf<[number, string]>(said[n] ?? '')
    state.tables[name] = { rows, hash: sum }
  }
  if (has.large > 0) {
    const [large = ''] = await session.ask(
      `SELECT json_build_array(count(*), coalesce(sum(('x' || substr(md5(loid::text || ' ' || pageno::text || ' ' ||
        md5(data)), 1, 15))::bit(60)::bigint), 0)::text) FROM pg_catalog.pg_largeobject;`,
    )
    const [rows, sum] = jsonOf<[number, string]>(large)
    state.tables['large objects'] = { rows, hash: `${has.large} ${sum}` }
  }
  state.counters = await countersIn(session)
  const [names = ''] = await session.ask(`${NAMES};`)
  state.names = names
  return state
}

/** One number for the names of all that is in a database besides its rows, in an order that no locale changes. */
const NAMES = `WITH it(line) AS (
  SELECT concat_ws(' ', 'relation', c.relkind, c.relpersistence, n.nspname, c.relname)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE ${USERS} AND c.relkind <> 't' AND c.relpersistence <> 't' AND ${OWN('c.oid', 'pg_class')}
  UNION ALL SELECT concat_ws(' ', 'column', n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
      a.attnotnull, a.atthasdef, a.attidentity, a.attgenerated,
      row_number() OVER (PARTITION BY a.attrelid ORDER BY a.attnum))
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE ${USERS} AND a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p', 'v', 'm', 'c')
      AND c.relpersistence <> 't' AND ${OWN('c.oid', 'pg_class')}
  UNION ALL SELECT concat_ws(' ', 'constraint', o.contype, n.nspname, c.relname, o.conname, o.convalidated)
    FROM pg_constraint o JOIN pg_namespace n ON n.oid = o.connamespace LEFT JOIN pg_class c ON c.oid = o.conrelid
    WHERE ${USERS} AND o.contype <> 'n' AND ${OWN('coalesce(nullif(o.conrelid, 0), o.contypid)', 'pg_class')}
  UNION ALL SELECT concat_ws(' ', 'function', p.prokind, n.nspname, p.proname,
      pg_get_function_identity_arguments(p.oid), md5(p.prosrc))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${USERS} AND ${OWN('p.oid', 'pg_proc')}
  UNION ALL SELECT concat_ws(' ', 'trigger', n.nspname, c.relname, t.tgname, t.tgenabled)
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE NOT t.tgisinternal AND ${USERS} AND ${OWN('t.oid', 'pg_trigger')}
  UNION ALL SELECT concat_ws(' ', 'policy', n.nspname, c.relname, p.polname, p.polcmd)
    FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE ${USERS}
  UNION ALL SELECT concat_ws(' ', 'type', t.typtype, n.nspname, t.typname,
      (SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid))
    FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE ${USERS} AND t.typtype IN ('e', 'd', 'r') AND ${OWN('t.oid', 'pg_type')}
  UNION ALL SELECT concat_ws(' ', 'schema', n.nspname) FROM pg_namespace n
    WHERE ${USERS} AND ${OWN('n.oid', 'pg_namespace')}
  UNION ALL SELECT concat_ws(' ', 'extension', e.extname) FROM pg_extension e
) SELECT to_json(md5(coalesce(string_agg(line, E'\\n' ORDER BY line COLLATE "C"), ''))) FROM it`
