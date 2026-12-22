import { randomBytes } from 'node:crypto'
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
  sameState,
  ToolFailed,
  tookTooLong,
} from './database-servers.ts'
import { NotKept } from './kept-files.ts'

// MySQL and MariaDB, in a container of this computer. They have no snapshot that two programs can share, so what the
// database holds is counted before the copy and after it: only when both are the same, and the throwaway database that
// the copy is loaded into has it too, is the copy of one moment. The engine never knows the password: the container has
// it in a variable of its own, or in the file that this names, and only a program in the container reads it there.

/** Gives the programs of the container its own password, in a variable that no list of programs shows. */
const WITH_PASSWORD = `
p="$MYSQL_ROOT_PASSWORD$MARIADB_ROOT_PASSWORD"
f="$MYSQL_ROOT_PASSWORD_FILE"
[ -n "$f" ] || f="$MARIADB_ROOT_PASSWORD_FILE"
if [ -z "$p" ] && [ -n "$f" ]; then p="$(cat "$f")"; fi
MYSQL_PWD="$p"
export MYSQL_PWD
unset MYSQL_HOST MYSQL_TCP_PORT MYSQL_TEST_LOGIN_FILE
one="$1"
other="$2"
shift 2
if command -v "$one" >/dev/null 2>&1; then exec "$one" --protocol=socket -uroot "$@"; fi
exec "$other" --protocol=socket -uroot "$@"`

const name = (word: string) => `\`${word.replaceAll('`', '``')}\``
const text = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`

const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_$ .@+-]{0,62}$/u
const SERVERS_OWN = /^(mysql|sys|information_schema|performance_schema)$/i
/** The names of the databases that Vecdo makes for a moment, so that it never removes another one. */
const SCRATCH = /^vecdo_(proof|undo|old)_[0-9a-f]{16}$/

/** What went wrong, in words of Vecdo's own: what the server says may hold rows, or words meant for an agent. */
function whyOf(error: unknown): Error {
  if (!(error instanceof ToolFailed)) return error instanceof Error ? error : new NotKept('it could not be copied')
  const code = /ERROR (\d{4})\b|error: (\d{4})\b/i.exec(error.said)
  const number = Number(code?.[1] ?? code?.[2])
  if (number === 1045 || number === 1698) {
    return new NotKept('its container does not say how Vecdo gets in, and Vecdo never reads a password')
  }
  if ([1044, 1142, 1227, 1370].includes(number)) return new NotKept('its server does not let it be copied whole')
  if ([1021, 1114, 3675].includes(number) || /No space left/i.test(error.said)) {
    return new NotKept('the disk of its server is full')
  }
  if ([1205, 1317, 3024, 1969].includes(number)) return tookTooLong()
  if ([2002, 2003, 2006, 2013].includes(number)) return new NotKept('its server does not answer')
  return new NotKept('it could not be copied and proven')
}

const own = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    throw whyOf(error)
  }
}

/** The server that a command means: only in a container, whose own password it can use without reading it. */
export async function findMysql(at: ServerDatabase, signal: AbortSignal): Promise<DatabaseServer> {
  return own(async () => {
    if (at.server.kind === 'socket') throw new NotKept('Vecdo keeps a database of MySQL only in a container')
    const container = await containerOf(at.server, 3306, signal)
    if (!container) throw new NotKept('Vecdo keeps a database of MySQL only in a container')
    if (!at.name || !NAME.test(at.name) || SERVERS_OWN.test(at.name)) {
      throw new NotKept('Vecdo cannot tell which one it is')
    }
    return new Mysql(container, at.name, signal).open()
  })
}

/** Settings of a session in which values are written and counted the same everywhere. */
const SAME_WORDS = ['SET NAMES utf8mb4', "SET SESSION time_zone = '+00:00'", 'SET SESSION TRANSACTION READ ONLY']

class Mysql implements DatabaseServer {
  readonly engine = 'mysql'
  id = ''
  where = ''
  readonly name: string
  readonly #container: Container
  readonly #signal: AbortSignal
  #maria = false

  constructor(container: Container, database: string, signal: AbortSignal) {
    this.#container = container
    this.name = database
    this.#signal = signal
  }

  async open(): Promise<this> {
    const [said = ''] = await this.#ask([`SELECT JSON_OBJECT('version', @@version, 'only', CONCAT(@@read_only, ''))`])
    const self = jsonOf<{ version: string; only: string }>(said)
    this.#maria = /mariadb/i.test(self.version)
    const version = /^\d+\.\d+/.exec(self.version)?.[0] ?? ''
    const major = Number(version.split('.')[0])
    if (this.#maria ? major < 10 : major < 8) throw new NotKept('its MySQL is older than what Vecdo keeps')
    if (!/^(0|OFF)$/i.test(self.only)) throw new NotKept('its server only follows another one')
    // MariaDB has no number of its own that stays, MySQL has one: either way the same container, or the same data.
    const [uuid = ''] = this.#maria ? [''] : await this.#ask(['SELECT @@server_uuid'])
    this.id = `mysql ${/^[0-9a-f-]{36}$/.test(uuid) ? uuid : this.#container.id}`
    this.where = `${this.#maria ? 'MariaDB' : 'MySQL'} ${version} in the container ${this.#container.name}`
    return this
  }

  /** A client of the container, as its image calls it, and with another name for images that have only that. */
  #start(tool: 'mysql' | 'mysqldump', args: string[]): Start {
    const other = tool === 'mysql' ? 'mariadb' : 'mariadb-dump'
    return inContainer(this.#container.id, 'sh', ['-c', WITH_PASSWORD, 'vecdo', other, tool, ...args])
  }

  /** Runs statements, one after another in one session, and gives the lines that they print. */
  async #ask(statements: string[], database?: string): Promise<string[]> {
    const args = ['--batch', '--raw', '--skip-column-names', '--binary-mode', ...(database ? [database] : [])]
    const input = `${statements.join(';\n')};\n`
    const said = await runTool(this.#start('mysql', args), this.#signal, { input })
    return said.split('\n').filter(Boolean)
  }

  size(): Promise<number | null> {
    return own(async () => {
      const [said = ''] = await this.#ask([
        `SELECT JSON_ARRAY((SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = ${text(this.name)}),
          (SELECT COALESCE(SUM(data_length + index_length), 0) FROM information_schema.tables
            WHERE table_schema = ${text(this.name)}))`,
      ])
      const [there, bytes] = jsonOf<[number, number | string]>(said)
      return there === 0 ? null : Number(bytes)
    })
  }

  async free(): Promise<number | null> {
    const start = inContainer(this.#container.id, 'sh', ['-c', 'df -Pk /var/lib/mysql'])
    const said = await runTool(start, this.#signal).catch(() => '')
    const blocks = Number(/\s(\d+)\s+\d+%\s/.exec(said.split('\n')[1] ?? '')?.[1])
    return Number.isFinite(blocks) ? blocks * 1024 : null
  }

  /** What a database holds now. Refuses what a copy of one moment cannot have, like tables that take no part in one. */
  async #state(database: string): Promise<DatabaseState> {
    const of = text(database)
    const [said = ''] = await this.#ask([
      ...SAME_WORDS,
      `SELECT JSON_ARRAY(
        (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ${of}
          AND table_type = 'BASE TABLE' AND COALESCE(engine, '') <> 'InnoDB'),
        (SELECT COUNT(*) FROM information_schema.events WHERE event_schema = ${of}),
        (SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema = ${of}
          AND INSTR(action_statement, ';;') > 0),
        (SELECT COUNT(*) FROM information_schema.routines WHERE routine_schema = ${of}
          AND INSTR(COALESCE(routine_definition, ''), ';;') > 0))`,
    ])
    const [others, events, triggers, routines] = jsonOf<number[]>(said)
    if (others) throw new NotKept('it has tables that are not of InnoDB, which cannot be copied at one moment')
    if (events) throw new NotKept('it has events, which would run in the copy too')
    // The two signs that end a statement in the copy: what comes after them would run by itself when it is loaded.
    if (triggers || routines) throw new NotKept('one of its triggers or functions cannot be copied safely')
    const tables = await this.#names(database, 'BASE TABLE')
    const broken = await this.#broken(database)
    const counted = await this.#ask(
      [
        ...SAME_WORDS,
        ...tables.flatMap((table) => [
          `SELECT CONCAT('rows ', COUNT(*)) FROM ${name(database)}.${name(table)}`,
          `CHECKSUM TABLE ${name(database)}.${name(table)} EXTENDED`,
        ]),
      ],
      database,
    )
    if (counted.length !== tables.length * 2) throw new NotKept('its tables could not be counted')
    const state: DatabaseState = { tables: {}, counters: {}, names: '', broken }
    for (const [n, table] of tables.entries()) {
      const rows = Number(/^rows (\d+)$/.exec(counted[n * 2] ?? '')?.[1])
      const hash = /\t(\d+)$/.exec(counted[n * 2 + 1] ?? '')?.[1]
      if (!Number.isSafeInteger(rows) || hash === undefined) throw new NotKept('its tables could not be counted')
      state.tables[table] = { rows, hash }
    }
    const [names = ''] = await this.#ask(NAMES(of, broken))
    state.names = names
    return state
  }

  /** The tables or the views of a database, one name in a line, in hexadecimal, so that each stays one. */
  async #names(database: string, type: 'BASE TABLE' | 'VIEW'): Promise<string[]> {
    const listed = await this.#ask([
      `SELECT HEX(table_name) FROM information_schema.tables WHERE table_schema = ${text(database)}
        AND table_type = '${type}' ORDER BY table_name`,
    ])
    const names = listed.map((hex) => Buffer.from(hex, 'hex').toString('utf8'))
    if (names.some((one) => /\p{Cc}/u.test(one))) throw new NotKept('one of its tables has a name with a break in it')
    return names
  }

  /** The views that no longer work, like of a table that is gone. */
  async #broken(database: string): Promise<string[]> {
    const views = await this.#names(database, 'VIEW')
    if (views.length === 0) return []
    const mark = `vecdo-${randomBytes(12).toString('hex')}`
    const each = views.flatMap((view) => [`CHECK TABLE ${name(database)}.${name(view)}`, `SELECT '${mark}'`])
    const said = (await this.#ask(each)).join('\n').split(mark)
    if (said.length !== views.length + 1) throw new NotKept('its views could not be read')
    return views.filter((_, n) => !/\tstatus\tOK\s*$/.test(said[n] ?? ''))
  }

  dump(
    file: string,
    room: number,
    known: (state: DatabaseState) => boolean,
  ): Promise<{ state: DatabaseState; about: string }> {
    return own(async () => {
      const [about = ''] = await this.#ask([
        `SELECT JSON_OBJECT('charset', default_character_set_name, 'collation', default_collation_name)
          FROM information_schema.schemata WHERE schema_name = ${text(this.name)}`,
      ])
      const state = await this.#state(this.name)
      if (known(state)) return { state, about }
      const args = [
        ...['--single-transaction', '--quick', '--routines', '--triggers', '--hex-blob', '--skip-comments'],
        ...['--skip-lock-tables', '--default-character-set=utf8mb4', '--no-tablespaces'],
        ...(state.broken ?? []).map((view) => `--ignore-table=${this.name}.${view}`),
        ...(this.#maria ? [] : ['--set-gtid-purged=OFF', '--column-statistics=0']),
      ]
      await runTool(this.#start('mysqldump', [...args, '--', this.name]), this.#signal, { into: file, room })
      if (!sameState(state, await this.#state(this.name))) {
        throw new NotKept('something wrote into it while it was copied')
      }
      return { state, about }
    })
  }

  load(file: string, scratch: string, about: string): Promise<DatabaseState> {
    return own(async () => {
      if (!SCRATCH.test(scratch)) throw new Error('Not a database of Vecdo')
      await this.#fill(file, scratch, about)
      return this.#state(scratch)
    })
  }

  async #fill(file: string, database: string, about: string): Promise<void> {
    const { charset, collation } = jsonOf<{ charset: string; collation: string }>(about)
    if (!/^\w+$/.test(charset) || !/^\w+$/.test(collation)) throw new NotKept('its language cannot be read')
    await this.#ask([`CREATE DATABASE ${name(database)} CHARACTER SET ${charset} COLLATE ${collation}`])
    // As plain statements: no command of the client itself, like \! or source, is one in this mode.
    const args = ['--binary-mode', '--batch', '--default-character-set=utf8mb4', '--one-database', database]
    await runTool(this.#start('mysql', args), this.#signal, { from: file })
  }

  drop(scratch: string): Promise<void> {
    return own(async () => {
      if (!SCRATCH.test(scratch)) throw new Error('Not a database of Vecdo')
      await this.#ask([`DROP DATABASE IF EXISTS ${name(scratch)}`])
    })
  }

  /**
   * MySQL cannot give a database another name, so the copy is loaded once more as `scratch`, which proves that it still
   * can be, and then in the place of the database.
   */
  replace(file: string, scratch: string, _old: string, about: string, was: string | null): Promise<DatabaseState> {
    return own(async () => {
      const proven = await this.load(file, scratch, about)
      if (was !== null) {
        if (digestOfState(await this.#state(this.name)) !== was) {
          throw new NotKept('something wrote into it meanwhile. It is as it was')
        }
        await this.#ask([`DROP DATABASE ${name(this.name)}`])
      }
      try {
        await this.#fill(file, this.name, about)
        const state = await this.#state(this.name)
        if (!sameState(proven, state)) throw new NotKept('what came out of its copy is not what was kept')
        await this.drop(scratch)
        return state
      } catch (error) {
        const why = whyOf(error).message
        throw new NotKept(`${why}. It is not whole now: put it back again, or what was there, which was kept first`)
      }
    })
  }

  repair(scratch: string): Promise<void> {
    return this.drop(scratch)
  }

  get container(): { id: string; name: string } {
    return { id: this.#container.id, name: this.#container.name }
  }

  activity(): Promise<Activity> {
    return own(async () => {
      const connected = `SELECT COUNT(*) FROM information_schema.processlist WHERE db = ${text(this.name)}`
      return { connected: Number((await this.#ask([connected]))[0]), sessions: null, birth: null, newest: null }
    })
  }

  remove(_old: string, was: string): Promise<void> {
    return own(async () => {
      const alone = async () => {
        if ((await this.activity()).connected !== 0) throw new NotKept('something is connected to it now')
      }
      await alone()
      if (digestOfState(await this.#state(this.name)) !== was) throw new NotKept('something wrote into it meanwhile')
      await alone()
      await this.#ask([`DROP DATABASE ${name(this.name)}`])
    })
  }

  /** It had its name all the time. */
  async putBack(): Promise<void> {}

  copyAs(file: string, _scratch: string, database: string, about: string): Promise<DatabaseState> {
    return own(async () => {
      if (!NAME.test(database) || SERVERS_OWN.test(database)) throw new Error('Not a name of a database')
      const there = `SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = ${text(database)}`
      if ((await this.#ask([there]))[0] !== '0') throw new NotKept('there is one of that name')
      try {
        await this.#fill(file, database, about)
        return await this.#state(database)
      } catch (error) {
        // Half of one is no copy, and it was made just now.
        await this.#ask([`DROP DATABASE IF EXISTS ${name(database)}`]).catch(() => {})
        throw error
      }
    })
  }
}

/** One number for the names of all that is in a database besides its rows, but for the views that no longer work. */
const NAMES = (of: string, broken: readonly string[]): string[] => {
  const mark = randomBytes(4).toString('hex')
  const works = broken.length > 0 ? `AND table_name NOT IN (${broken.map(text).join(', ')})` : ''
  return [
    `SET SESSION group_concat_max_len = 1073741824`,
    `SELECT SHA2(GROUP_CONCAT(line ORDER BY BINARY line SEPARATOR '\\n'), 256) FROM (
      SELECT CONCAT_WS(' ', 'table', table_type, table_name, engine, table_collation) AS line
        FROM information_schema.tables WHERE table_schema = ${of} ${works}
      UNION ALL SELECT CONCAT_WS(' ', 'column', table_name, ordinal_position, column_name, column_type, is_nullable,
          column_default IS NOT NULL, extra) FROM information_schema.columns WHERE table_schema = ${of} ${works}
      UNION ALL SELECT CONCAT_WS(' ', 'index', table_name, index_name, seq_in_index, column_name, non_unique)
        FROM information_schema.statistics WHERE table_schema = ${of}
      UNION ALL SELECT CONCAT_WS(' ', 'constraint', table_name, constraint_type, constraint_name)
        FROM information_schema.table_constraints WHERE table_schema = ${of}
      UNION ALL SELECT CONCAT_WS(' ', 'routine', routine_type, routine_name, SHA2(routine_definition, 256))
        FROM information_schema.routines WHERE routine_schema = ${of}
      UNION ALL SELECT CONCAT_WS(' ', 'trigger', event_object_table, trigger_name, action_timing, event_manipulation,
          SHA2(action_statement, 256)) FROM information_schema.triggers WHERE trigger_schema = ${of}
      UNION ALL SELECT 'end') AS names_${mark}`,
  ]
}
