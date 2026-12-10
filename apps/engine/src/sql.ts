import { resolve } from 'node:path'
import { allOptions, type Client, clientValues, positionals, readSmall } from './databases.ts'
import { type Call, programOf } from './shell.ts'

/**
 * What a client of a database is about to do, as far as Vecdo can see it, as the review of #167 asked: only reading
 * when every statement visibly only reads, deleting when some statement deletes, and changing in every other case, also
 * when the statements come in a way that Vecdo cannot read, like from pg_dump through a pipe.
 */
export type Effect = 'read' | 'change' | 'delete'

/** Statements and commands that delete data or what holds it. */
export const DESTROYS_DATA =
  /\b(drop\s+(table|database|schema|view|materialized\s+view|column|type|role|user|index|owned|extension|function|procedure|sequence|trigger|policy|collection)\b|truncate\b|delete\s+(\w+\s+)?from\b|delete\s+\w+\s*(,\s*\w+\s*)*from\b|flushall|flushdb|dropDatabase|deleteMany|deleteOne|findOneAndDelete|\.remove\(|\.drop\(|\balter\s+table\s+\S+\s+drop\b)/i

/** The first words of statements that only read. */
const READS =
  /^\s*(select|show|explain(?!\s+analy[sz]e)|describe|desc|values|table\s|\\(d[a-z+]*|l\+?|dt|di|dv|du|dn|df|conninfo|timing|x|q|echo|pset|encoding)\b)/i

/** Words that make a statement that starts like reading write, like SELECT … INTO, EXPLAIN (ANALYZE) or \! of psql. */
const WRITES_IN_READS =
  /\binto\b|\banaly[sz]e\b|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_create_|pg_drop_|pg_promote|lo_unlink|lo_import|lo_export|dblink|nextval|setval|set_config|pg_advisory|pg_read_server_files|pg_write|\bcopy\b|\\(!|copy|o\b|w\b|g\b|gexec|i\b|ir\b|setenv|cd\b)/i

/** Words of SQL that stand before a parenthesis without calling a function, and names of types, like varchar(20). */
const BEFORE_PARENTHESES = new Set(
  `in exists any all some values over filter within as from join on using and or not when then else where by having
  limit offset lateral row array cast interval extract position substring overlay trim select with is between like ilike
  case distinct union except intersect rows range table window explain match against index key for of escape collate
  zone similar to varchar char character nchar numeric decimal timestamp timestamptz time timetz date int integer bigint
  smallint float double real bit varbit bool boolean text bytea json jsonb uuid inet cidr`.split(/\s+/),
)

/** Functions that only read and compute, of PostgreSQL, MySQL, SQLite and DuckDB. */
const READING_FUNCTIONS = new Set(
  `count sum avg min max coalesce nullif greatest least now age random abs ceil ceiling floor round trunc sign sqrt cbrt
  exp ln log log10 log2 power pow mod div pi degrees radians sin cos tan asin acos atan atan2 width_bucket generate_series
  generate_subscripts unnest cardinality row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value
  last_value nth_value mode every corr lower upper initcap length len char_length character_length octet_length substr
  left right lpad rpad ltrim rtrim btrim replace translate reverse repeat concat concat_ws format split_part strpos
  starts_with md5 sha1 sha2 sha224 sha256 sha384 sha512 encode decode ascii chr quote_ident quote_literal quote_nullable
  version user session_user localtime localtimestamp clock_timestamp statement_timestamp transaction_timestamp timeofday
  justify_days justify_hours justify_interval isfinite pg_typeof format_type obj_description col_description
  shobj_description pg_database_size pg_relation_size pg_table_size pg_indexes_size pg_total_relation_size
  pg_column_size pg_tablespace_size pg_relation_filenode pg_relation_filepath pg_is_in_recovery pg_last_wal_receive_lsn
  pg_last_wal_replay_lsn pg_last_xact_replay_timestamp pg_current_wal_lsn pg_wal_lsn_diff pg_backend_pid
  pg_postmaster_start_time pg_conf_load_time pg_blocking_pids pg_has_role pg_table_is_visible pg_function_is_visible
  pg_type_is_visible pg_encoding_to_char pg_client_encoding inet_client_addr inet_server_addr inet_server_port host
  hostmask masklen netmask network broadcast family abbrev ifnull isnull if iif year month day dayofweek dayofmonth
  dayofyear week weekday weekofyear hour minute second microsecond quarter last_day curdate curtime sysdate datediff
  timestampdiff timestampadd adddate subdate unix_timestamp from_unixtime sec_to_time time_to_sec period_add period_diff
  group_concat field elt find_in_set instr locate hex unhex conv bin oct inet_aton inet_ntoa inet6_aton inet6_ntoa
  database schema found_rows row_count last_insert_id connection_id uuid uuid_short utc_date utc_time utc_timestamp
  convert_tz convert typeof printf julianday strftime strptime datetime unixepoch total likelihood likely unlikely glob
  quote randomblob zeroblob changes total_changes sqlite_version sqlite_source_id soundex today epoch epoch_ms
  read_csv read_csv_auto read_parquet read_json read_json_auto`.split(/\s+/),
)

/** The families of functions that only compute, like json_extract, to_char, date_trunc or st_distance of PostGIS. */
const READING_PREFIXES =
  /^(json|jsonb|array|list|struct|regexp|to|st|date|time|pg_get|pg_stat_get|pg_size|has|current|make|string|str|ts|percentile|regr|var|stddev|covar|bit|bool|uuid_generate|gen_random)_/

/**
 * The functions that a statement calls, without what stands in strings and comments. `null` when Vecdo cannot tell,
 * like for a function of a schema of the user or a body in dollar quotes.
 */
function functionsCalled(statement: string): string[] | null {
  const plain = statement
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"((?:[^"]|"")*)"/g, '$1')
    // A name with the names of its columns, like AS g(n), calls nothing.
    .replace(/\bas\s+[a-z_][\w$]*\s*\(/gi, 'as (')
  if (/\$\w*\$/.test(plain)) return null
  const names: string[] = []
  for (const [, first = '', second] of plain.matchAll(/([a-z_][\w$]*)(?:\s*\.\s*([a-z_][\w$]*))?\s*\(/gi)) {
    if (second === undefined) names.push(first.toLowerCase())
    else if (/^(pg_catalog|information_schema)$/i.test(first)) names.push(second.toLowerCase())
    else return null
  }
  return names
}

/** Whether a statement calls only functions that read, like count or now, and none of the user that may write. */
function callsOnlyReading(statement: string): boolean {
  const reading = (name: string) =>
    BEFORE_PARENTHESES.has(name) || READING_FUNCTIONS.has(name) || READING_PREFIXES.test(name)
  return functionsCalled(statement)?.every(reading) === true
}

/** Whether SQL visibly only reads: each of its statements, split at ;. */
export function onlyReads(sql: string): boolean {
  // Comments say nothing about what a statement does.
  const statements = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split(/;|\n(?=\s*\\)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '')
  if (statements.length === 0) return false
  return statements.every((statement) => {
    // (SELECT 1) UNION ALL (SELECT 2) reads like the SELECT in it.
    const body = statement.replace(/^\(+\s*/, '')
    // Settings of the session and transactions, as the re-review of the freedom fixes asked: not those of the server.
    if (SESSION.test(body)) return true
    const words = body.replace(/'(?:[^']|'')*'/g, "''")
    // A WITH whose parts only read, unlike one with DELETE … RETURNING in it.
    const reads = /^with\b/i.test(body) ? !CHANGES_IN_WITH.test(words) : READS.test(body)
    return reads && !WRITES_IN_READS.test(body) && callsOnlyReading(body)
  })
}

/** Statements of the session and of transactions, which change no data: not SET GLOBAL or PERSIST of MySQL. */
const SESSION =
  /^(set(?!\s+(global|persist|persist_only|@@global|@@persist)\b)|reset|begin|commit|rollback|end|abort|start\s+transaction|savepoint|release)\b/i

/** What a part of a WITH can do that changes data. */
const CHANGES_IN_WITH =
  /\b(insert|update|delete|merge|truncate|drop|alter|create|grant|revoke|copy|call|do|lock|vacuum|refresh)\b/i

/** The commands of redis that only read. */
const REDIS_READS = new Set([
  'GET',
  'MGET',
  'KEYS',
  'SCAN',
  'TTL',
  'PTTL',
  'TYPE',
  'EXISTS',
  'INFO',
  'PING',
  'DBSIZE',
  'HGET',
  'HMGET',
  'HGETALL',
  'HKEYS',
  'HVALS',
  'HLEN',
  'HEXISTS',
  'LRANGE',
  'LLEN',
  'LINDEX',
  'SMEMBERS',
  'SCARD',
  'SISMEMBER',
  'ZRANGE',
  'ZCARD',
  'ZSCORE',
  'ZRANK',
  'STRLEN',
  'XRANGE',
  'XLEN',
  'XINFO',
  'MEMORY',
  'SLOWLOG',
  'CLIENT',
  'LATENCY',
  'TIME',
  'ROLE',
  'LASTSAVE',
])
const REDIS_DELETES = /^(FLUSHALL|FLUSHDB|DEL|UNLINK|SHUTDOWN|GETDEL|HDEL|LREM|SREM|ZREM|XDEL|XTRIM|EXPIRE|PEXPIRE)$/i

/** The options of redis-cli that take a value, before its command. */
const REDIS_VALUES = new Set([
  '-h',
  '-p',
  '-s',
  '-a',
  '-u',
  '-n',
  '-r',
  '-i',
  '--user',
  '--pass',
  '--tls',
  '--sni',
  '--cacert',
  '--cert',
  '--key',
  '-x',
])

function redisEffect(args: readonly string[]): Effect | null {
  let i = 0
  while (i < args.length && (args[i] ?? '').startsWith('-')) i += REDIS_VALUES.has(args[i] ?? '') ? 2 : 1
  const command = (args[i] ?? '').toUpperCase()
  if (command === '') return null // interactive or from stdin
  if (REDIS_DELETES.test(command)) return 'delete'
  if (command === 'CONFIG') return (args[i + 1] ?? '').toUpperCase() === 'GET' ? 'read' : 'change'
  // CLIENT KILL, SLOWLOG RESET or MEMORY PURGE change, unlike CLIENT LIST, as the re-review of the freedom fixes found.
  const sub = (args[i + 1] ?? '').toUpperCase()
  const reading: Record<string, RegExp> = {
    CLIENT: /^(LIST|INFO|GETNAME|ID|GETREDIR|TRACKINGINFO|NO-EVICT|NO-TOUCH|HELP)?$/,
    SLOWLOG: /^(GET|LEN|HELP)$/,
    LATENCY: /^(LATEST|HISTORY|DOCTOR|GRAPH|HISTOGRAM|HELP)$/,
    MEMORY: /^(USAGE|STATS|DOCTOR|MALLOC-STATS|HELP)$/,
  }
  if (reading[command]) return reading[command].test(sub) ? 'read' : 'change'
  return REDIS_READS.has(command) ? 'read' : 'change'
}

/** What mongosh evaluates: only reading with find, count and the like, without $out or $merge. */
function mongoEffect(script: string): Effect {
  if (DESTROYS_DATA.test(script)) return 'delete'
  const reads =
    /^\s*((db\.\w+\.|db\.getCollection\([^)]*\)\.)(find|findOne|countDocuments|estimatedDocumentCount|count|distinct|aggregate|getIndexes|stats)\(|db\.(stats|getCollectionNames|getName)\(|show\s+\w+)/
  const statements = script
    .split(/;|\n/)
    .map((part) => part.trim())
    .filter(Boolean)
  const visiblyReads = statements.every((part) => reads.test(part) && !/\$out|\$merge/.test(part))
  return statements.length > 0 && visiblyReads ? 'read' : 'change'
}

/** Programs that only write their own words or files to a pipe, whose output Vecdo can read. */
const LITERAL_PRODUCERS = new Set(['echo', 'printf', 'cat'])

/**
 * The statements of a client of a database in a line: inline, from the files it reads with -f or <, its heredoc, and
 * what a pipe gives it, read where the pipe starts with echo, printf or cat of files; and whether some come in a way
 * that Vecdo cannot read. `calls` are those of the line, `index` where the client's call is, `folder` where relative
 * files are.
 */
function statementsOf(
  client: Client,
  calls: readonly Call[],
  index: number,
  folder: string | null,
): { texts: string[]; unseen: boolean } {
  const { name, args, call } = client
  const texts: string[] = []
  let unseen = false
  // `folder` null: the client runs on another computer, whose files are not those of this one.
  const file = (path: string) => {
    const text = folder === null ? null : readSmall(resolve(folder, path))
    if (text === null) unseen = true
    else texts.push(text)
  }
  // mongosh also runs the files of JavaScript that it is given, after the address.
  if (name === 'mongosh' || name === 'mongo') {
    for (const path of args.filter((arg) => /\.(js|mjs|cjs)$/i.test(arg) && !arg.startsWith('-'))) file(path)
  }
  // Inline statements, by the options of each client: -e of psql only echoes.
  const sqlite = name === 'sqlite3' || name === 'litecli' || name === 'duckdb'
  const inline = [
    ...(['psql', 'pgcli', 'usql', 'duckdb'].includes(name) ? allOptions(args, ['-c'], ['--command']) : []),
    ...(['mysql', 'mariadb', 'mycli'].includes(name) ? allOptions(args, ['-e'], ['--execute']) : []),
    ...(name === 'mongosh' || name === 'mongo' ? allOptions(args, [], ['--eval']) : []),
    ...(name === 'sqlcmd' ? allOptions(args, ['-Q', '-q'], []) : []),
    ...(sqlite ? [...allOptions(args, ['-cmd'], []), ...positionals(args, clientValues('sqlite')).slice(1)] : []),
  ]
  texts.push(...inline)
  // Files of statements, which the client reads.
  for (const path of [...allOptions(args, ['-f'], ['--file']), ...allOptions(args, ['-i'], ['--input-file'])])
    file(path)
  for (const path of call.inputs ?? []) file(path)
  if (call.stdin) texts.push(call.stdin)
  // Through a pipe, from the calls before it in the same pipeline.
  if (call.piped) {
    let at = index - 1
    while (at >= 0) {
      const producer = calls[at] as Call
      const program = programOf(producer.words[0] ?? '')
      if (!LITERAL_PRODUCERS.has(program)) {
        unseen = true
        break
      }
      if (program === 'cat') {
        const files = producer.words.slice(1).filter((word) => !word.startsWith('-'))
        for (const path of files) file(path)
        if (producer.stdin) texts.push(producer.stdin)
      } else {
        texts.push(producer.words.slice(1).join(' '))
      }
      if (!producer.piped) break
      at--
    }
  }
  // Statements that load others, which Vecdo does not follow.
  const loads = /\\i\b|\\ir\b|\\include\b|\.read\s|\bsource\s|(^|[;\n])\s*\\\.\s|(^|\n)\s*:r\s/
  if (texts.some((text) => loads.test(text))) unseen = true
  return { texts, unseen }
}

/**
 * The effect of a client of a database in a line, by its statements: only reading when every statement visibly only
 * reads, deleting when one deletes, and changing in every other case.
 */
export function clientEffect(client: Client, calls: readonly Call[], index: number, folder: string | null): Effect {
  const { name, args, call } = client
  if (name === 'dropdb') return 'delete'
  if (name === 'pg_restore') return args.some((arg) => /^(-c|--clean|--create)$/.test(arg)) ? 'delete' : 'change'
  if (name === 'mysqladmin')
    return args.includes('drop')
      ? 'delete'
      : args.some((arg) => /^(create|flush|kill|shutdown|password|reload|refresh)/.test(arg))
        ? 'change'
        : 'read'
  let unseen = false
  if (name === 'redis-cli' || name === 'valkey-cli') {
    const effect = redisEffect(args)
    if (effect !== null && !call.piped && !call.stdin) return effect
    unseen = true
  }
  const statements = statementsOf(client, calls, index, folder)
  const { texts } = statements
  unseen ||= statements.unseen
  const all = texts.join('\n')
  // .restore of sqlite3 puts another database in place of this one.
  if (/(^|\n)\s*\.restore\b/.test(all)) return 'delete'
  if (name === 'mongosh' || name === 'mongo') {
    if (DESTROYS_DATA.test(all)) return 'delete'
    return !unseen && all.trim() !== '' ? mongoEffect(all) : 'change'
  }
  if (DESTROYS_DATA.test(all)) return 'delete'
  if (unseen || all.trim() === '') return 'change'
  return onlyReads(all) ? 'read' : 'change'
}

/** What the statements of a client do besides SQL. */
export interface Escapes {
  /** Commands that the client runs on this computer, like \\! of psql, .shell of sqlite3 or system of mysql. */
  commands: string[]
  /** Commands that the server runs, like COPY … TO PROGRAM of PostgreSQL: on this computer when the server is here. */
  server: string[]
  /** A command that Vecdo cannot read, like JavaScript of mongosh that may start programs. */
  unreadable: boolean
  /** The statements connect to another database, like \\c of psql, .open of sqlite3 or connect of mysql. */
  switches: boolean
}

/** The text of a string of SQL in single quotes, `null` for any other way of writing it. */
function literal(text: string): string | null {
  const quoted = /^'((?:[^']|'')*)'$/.exec(text.trim())
  return quoted ? (quoted[1] ?? '').replaceAll("''", "'") : null
}

/**
 * What the statements of a client do besides SQL, as Vecdo has to follow it: the commands that they run on this
 * computer, which count like commands of their own, and whether they connect elsewhere, so that the client's database
 * cannot be known. A shell of psql in a database here may not delete what a command of its own would be asked for.
 */
export function clientEscapes(client: Client, calls: readonly Call[], index: number, folder: string): Escapes {
  const escapes: Escapes = { commands: [], server: [], unreadable: false, switches: false }
  const { name } = client
  const command = (text: string | null | undefined) => {
    const inner = (text ?? '').trim()
    if (inner === '') escapes.unreadable = true
    else escapes.commands.push(inner)
  }
  const { texts } = statementsOf(client, calls, index, folder)
  for (const text of texts) {
    if (['psql', 'pgcli', 'usql'].includes(name)) {
      for (const [, inner] of text.matchAll(/\\!([^\n]*)/g)) command(inner)
      for (const [, inner] of text.matchAll(/\\(?:o|out|g|gx|w|write)[ \t]*\|([^\n]*)/g)) command(inner)
      for (const [, inner = ''] of text.matchAll(/\\copy\b[^\n]*?\bprogram\s+('(?:[^']|'')*'|\S+)/gi)) {
        command(literal(inner))
      }
      for (const [, inner = ''] of text.matchAll(/(?<!\\)\bcopy\b[^;]*?\bprogram\s+('(?:[^']|'')*'|\S+)/gi)) {
        const program = literal(inner)
        if (program === null) escapes.unreadable = true
        else escapes.server.push(program)
      }
      if (/\\c(?:onnect)?(?!\w)/.test(text)) escapes.switches = true
    }
    if (['mysql', 'mariadb', 'mycli'].includes(name)) {
      for (const [, inner] of text.matchAll(/(?:^|[;\n])[ \t]*system[ \t]+([^\n]*)/gi)) command(inner)
      for (const [, inner] of text.matchAll(/\\!([^\n]*)/g)) command(inner)
      for (const [, inner] of text.matchAll(/(?:^|[;\n])[ \t]*(?:pager|\\P)[ \t]+([^\n;]*)/gi)) command(inner)
      if (/(?:^|[;\n])[ \t]*(?:connect|\\r)\b/i.test(text)) escapes.switches = true
    }
    if (['sqlite3', 'litecli', 'duckdb'].includes(name)) {
      for (const line of text.split('\n')) {
        const trimmed = line.trim()
        const shell = /^\.(?:shell|system)\b(.*)$/i.exec(trimmed)
        if (shell) command(shell[1])
        const piped = /^\.(?:output|once)\b(?:\s+-\w+)*\s+\|(.*)$/i.exec(trimmed)
        if (piped) command(piped[1])
        if (/^\.(?:open|connection)\b/i.test(trimmed)) escapes.switches = true
      }
    }
    if (name === 'sqlcmd') {
      for (const [, inner] of text.matchAll(/(?:^|\n)[ \t]*:?!![ \t]*([^\n]*)/g)) command(inner)
      if (/(?:^|\n)[ \t]*:connect\b/i.test(text)) escapes.switches = true
    }
    if (name === 'mongosh' || name === 'mongo') {
      // JavaScript, which can start programs or read files.
      if (
        /\b(require|load|import|runProgram|_?runMongoProgram|exec|execSync|spawn|spawnSync)\s*\(|\bprocess\s*\.|\bfs\s*\./.test(
          text,
        )
      ) {
        escapes.unreadable = true
      }
      if (/\b(connect|Mongo)\s*\(|\bnew\s+Mongo\b/.test(text)) escapes.switches = true
    }
  }
  escapes.commands = [...new Set(escapes.commands)]
  return escapes
}
