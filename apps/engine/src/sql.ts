import { resolve } from 'node:path'
import { allOptions, type Client, clientValues, positionals, readSmall } from './databases.ts'
import { type Call, programOf, SPLITS, SPREADS } from './shell.ts'

/**
 * What a client of a database is about to do, as far as Vecdo can see it, as the review of #167 asked: only reading
 * when every statement visibly only reads, deleting when some statement deletes, and changing in every other case, also
 * when the statements come in a way that Vecdo cannot read, like from pg_dump through a pipe.
 */
export type Effect = 'read' | 'change' | 'delete'

/** Statements and commands that delete data or what holds it. */
export const DESTROYS_DATA =
  /\b(drop\s+(table|database|schema|view|materialized\s+view|column|type|role|user|index|owned|extension|function|procedure|sequence|trigger|policy|collection)\b|truncate\b|delete\s+(\w+\s+)?from\b|delete\s+\w+\s*(,\s*\w+\s*)*from\b|flushall|flushdb|dropDatabase|deleteMany|deleteOne|findOneAndDelete|\.remove\(|\.drop\(|\balter\s+table\s+\S+\s+drop\b|\breset\s+(master|binary\s+logs)\b|\bpurge\s+(binary|master)\s+logs\b)/i

/** The first words of statements that only read. */
const READS = /^\s*(select|show|explain(?!\s+analy[sz]e)|describe|desc|values|table\s)\b/i

/** Words that make a statement that starts like reading write, like SELECT … INTO or EXPLAIN (ANALYZE). */
const WRITES_IN_READS =
  /\binto\b|\banaly[sz]e\b|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_create_|pg_drop_|pg_promote|lo_unlink|lo_import|lo_export|dblink|nextval|setval|set_config|pg_advisory|pg_read_server_files|pg_write|\bcopy\b/i

/**
 * The commands of the clients themselves that only show something or say how it is shown, each up to the end of its line
 * or the next one: those of psql, with nothing in `…`, which it runs in a shell, and \g without a file or a program;
 * the letters of mysql; and those of sqlite3 and duckdb, at the start of a line.
 */
const PSQL_SHOWS =
  /^\\(?:(?:d[A-Za-z]*\+?|l(?:ist)?\+?|z|s[fv]\+?|[xatHCfpqrh?]|gdesc|q?echo|warn|pset|encoding|timing|conninfo|errverbose)(?![\w+|])(?:[^\\`'";\n]|'[^'\\\n]*'|"[^"\\`\n]*")*|gx?(?!\w))(?:[ \t]*;)?[ \t]*(?=[\n\\]|$)/
const MYSQL_SHOWS = /^\\[GghspcqwWnt]/
const SQLITE_SHOWS =
  /^\.(?:tables|schema|fullschema|indexes|indices|databases|dbinfo|dump|headers?|mode|nullvalue|separator|width|timer|stats|show|help|changes|eqp|echo|print|bail|quit|exit|version)(?!\w)[^\n;|`'"]*(?=\n|$)/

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
  read_csv read_csv_auto read_parquet read_json read_json_auto sleep pg_sleep pg_sleep_for pg_sleep_until currval lastval
  uuidv4 uuidv7 variance stddev any_value median first last row_to_json num_nulls num_nonnulls grouping similarity
  word_similarity strict_word_similarity levenshtein unaccent pg_walfile_name pg_options_to_table postgis_version
  postgis_full_version postgis_lib_version postgis_lib_build_date postgis_scripts_installed postgis_geos_version
  postgis_proj_version postgis_libxml_version`.split(/\s+/),
)

/**
 * The families of functions that only compute, like json_extract, to_char, date_trunc or st_distance of PostGIS, each by
 * its names: a function of the user may begin the same way and write, like make_refund(5) or to_trash(id).
 */
const READING_FAMILIES = [
  // JSON of PostgreSQL, MySQL, SQLite and DuckDB.
  /^jsonb?_(agg|array|arrayagg|array_(append|elements|elements_text|insert|length)|build_(array|object)|concat|contained|contains|contains_path|delete|delete_path|depth|each|each_text|error_position|exists|exists_all|exists_any|extract|extract_path|extract_path_text|extract_string|group_array|group_object|insert|keys|length|merge|merge_patch|merge_preserve|object|object_agg|object_keys|objectagg|overlaps|patch|path_(exists|match|query|query_array|query_first)|populate_record|populate_recordset|pretty|query|quote|remove|replace|scalar|schema_valid|search|serialize|set|set_lax|storage_free|storage_size|strip_nulls|structure|table|to_record|to_recordset|to_tsvector|transform|tree|type|typeof|unquote|valid|value)(_unique)?(_strict)?(_tz)?$/,
  /^array_(agg|append|avg|cat|concat|contains|dims|distinct|fill|has|length|lower|max|min|ndims|positions?|prepend|remove|replace|reverse|sample|shuffle|slice|sort|sum|to_json|to_string|to_tsvector|unique|upper|value)$/,
  /^list_(agg|aggregate|any_value|append|avg|concat|contains|count|distinct|extract|filter|first|has|has_all|has_any|last|max|median|min|position|prepend|reduce|reverse|reverse_sort|slice|sort|sum|transform|unique|value|zip)$/,
  /^struct_(extract|insert|pack)$/,
  /^regexp_(count|escape|extract|extract_all|full_match|instr|like|match|matches|replace|split_to_array|split_to_table|substr)$/,
  /^to_(ascii|base32|base64|bin|char|date|days|hex|jsonb?|number|oct|seconds|timestamp|tsquery|tsvector|years|months|weeks|hours|minutes|milliseconds|microseconds|reg(class|collation|namespace|oper|operator|proc|procedure|role|type|typemod))$/,
  /^(date_(add|bin|diff|format|part|sub|subtract|trunc)|time_(bucket|bucket_gapfill|format|to_sec)|str_(split|to_date)|string_(agg|split|split_regex|to_array|to_table))$/,
  /^(current_(catalog|database|date|query|role|schemas?|setting|time|timestamp|user)|make_(date|interval|time|timestamp|timestamptz)|ts_(debug|delete|filter|headline|lexize|parse|rank|rank_cd|token_type))$/,
  /^(percentile_(cont|disc)|regr_(avgx|avgy|count|intercept|r2|slope|sxx|sxy|syy)|(var|stddev|covar)_(pop|samp)|bit_(and|count|length|or|xor)|bool_(and|or)|uuid_generate_v\w+|uuid_extract_(timestamp|version)|gen_random_(bytes|uuid))$/,
  /^has_(any_column|column|database|foreign_data_wrapper|function|language|parameter|schema|sequence|server|table|tablespace|type)_privilege$/,
  // The names of PostgreSQL itself, which nobody else gives.
  /^(pg_get|pg_stat_get)_\w+$|^pg_size_(pretty|bytes)$/,
  // PostGIS.
  /^st_(area|asbinary|asewkt|asgeojson|askml|assvg|astext|astwkb|azimuth|boundary|buffer|centroid|closestpoint|collect|contains|convexhull|coveredby|covers|crosses|difference|disjoint|distance|distancesphere|distancespheroid|dump|dumppoints|dwithin|endpoint|envelope|equals|expand|extent|force2d|geogfromtext|geogfromwkb|geohash|geometryn|geometrytype|geomfromewkt|geomfromgeojson|geomfromtext|geomfromwkb|intersection|intersects|isempty|issimple|isvalid|isvalidreason|length|linefromtext|makeenvelope|makeline|makepoint|makepolygon|makevalid|maxdistance|npoints|numgeometries|numpoints|overlaps|perimeter|point|pointfromtext|pointn|pointonsurface|setsrid|simplify|snaptogrid|srid|startpoint|subdivide|tileenvelope|touches|transform|translate|union|within|x|xmax|xmin|y|ymax|ymin|z)$/,
]

/** How a client reads what differs between databases, as the re-review of cc88d93 found. */
export interface SqlRules {
  /** PostgreSQL: one setting in a SET, whose value may be a list, like SET search_path TO a, b. */
  postgres: boolean
  /** Whether -- is a comment also before other than a space: PostgreSQL reads --x as one, MySQL reads 1--1 as a sum. */
  dashes: boolean
  /** Whether $tag$ starts a quote, as in PostgreSQL. MySQL has none, and $ may be part of a name, like foo$x$. */
  dollars: boolean
  /** Whether # is a comment to the end of its line, as in MySQL, or a sign, as in PostgreSQL; `null` when either. */
  hash: boolean | null
  /** Whether a backslash may escape a quote in a string, like E'…' of PostgreSQL or a string of MySQL. */
  backslash: boolean
  /**
   * Whether [x] is a name, as in SQL Server and SQLite, so that [--] or ['] in it hides nothing, as the re-review of
   * ead0d89 found; `null` when either, then one with a comment, a quote or a ; in it cannot be read.
   */
  brackets?: boolean | null
  /** Whether a statement may begin without a ; before it, as in SQL Server: select 1 update orders set total = 0. */
  loose?: true
}

/** The rules of SQL that a client of a database reads by. */
export function sqlRules(client: string): SqlRules {
  if (client === 'psql' || client === 'pgcli') {
    return { postgres: true, dashes: true, dollars: true, hash: false, backslash: true }
  }
  if (client === 'mysql' || client === 'mariadb' || client === 'mycli') {
    return { postgres: false, dashes: false, dollars: false, hash: true, backslash: true }
  }
  if (client === 'sqlite3' || client === 'litecli' || client === 'sqlcmd') {
    const rules = { postgres: false, dashes: true, dollars: false, hash: false, backslash: false, brackets: true }
    return client === 'sqlcmd' ? { ...rules, loose: true } : rules
  }
  return UNSURE
}

/** The rules of a client whose database Vecdo cannot tell, like usql or duckdb: the reading that sees the most. */
const UNSURE: SqlRules = {
  ...{ postgres: false, dashes: false, dollars: false, hash: null, backslash: true, brackets: null, loose: true },
}

/**
 * SQL read in one pass with its quotes, as the re-review of the freedom fixes asked: its comments go, and what stands in
 * strings, in dollar quotes and in quoted names is emptied, so that a -- or a ; in a string hides nothing. `null` for
 * what cannot be read so, as the client may read it otherwise: a quote that is not closed; /*! … *\/, which MySQL runs
 * although it looks like a comment; a quote after a backslash, which E'…' of PostgreSQL and MySQL may take as part of
 * the string; and, where the database may be either, a # before a quote on its line, a comment for MySQL and a sign for
 * PostgreSQL. A dollar quote starts only where no name goes on, and -- is a comment only before a space, where the client
 * may be MySQL.
 *
 * `commands`: how a command of the client itself begins, like \d of psql. Each that only shows ends a statement, and with
 * any other the text cannot be read: psql reads its words in another way than SQL, so that a quote after \echo ends with
 * its line and hides none after it.
 */
export function readSql(sql: string, rules: SqlRules = UNSURE, commands?: RegExp): string | null {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i] ?? ''
    const next = sql[i + 1] ?? ''
    if (commands && (c === '\\' || (c === '.' && /(^|\n)[ \t]*$/.test(sql.slice(Math.max(0, i - 200), i))))) {
      const shows = commands.exec(sql.slice(i, i + 2000))?.[0]
      if (shows === undefined) return null
      out += ';'
      i += shows.length
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1
      for (;;) {
        if (j >= sql.length) return null
        if (sql[j] === c) {
          if (c !== '`' && rules.backslash) {
            let run = 0
            while (j - 1 - run > i && sql[j - 1 - run] === '\\') run++
            if (run % 2 === 1) return null
          }
          if (sql[j + 1] === c) {
            j += 2
            continue
          }
          break
        }
        j++
      }
      // Quoted names keep a name, so that "orders"(…) still reads as a call.
      out += c === "'" ? "''" : `${c}x${c}`
      i = j + 1
      continue
    }
    if (c === '[' && rules.brackets !== undefined && rules.brackets !== false) {
      // A name in brackets, with ]] for a ] in it.
      let j = i + 1
      while (j < sql.length && !(sql[j] === ']' && sql[j + 1] !== ']')) j += sql[j] === ']' ? 2 : 1
      if (j >= sql.length) return null
      if (rules.brackets === null && /--|\/\*|['"`#;]/.test(sql.slice(i + 1, j))) return null
      if (rules.brackets) {
        out += '"x"'
        i = j + 1
        continue
      }
    }
    const inName = /[A-Za-z0-9_$]/.test(sql[i - 1] ?? '')
    const tag = c === '$' && rules.dollars && !inName ? /^\$[A-Za-z_][\w]*\$|^\$\$/.exec(sql.slice(i))?.[0] : undefined
    if (tag) {
      const end = sql.indexOf(tag, i + tag.length)
      if (end === -1) return null
      out += "''"
      i = end + tag.length
      continue
    }
    const line = () => {
      const end = sql.indexOf('\n', i)
      return end === -1 ? sql.length : end
    }
    if ((c === '-' && next === '-' && (rules.dashes || /^\s?$/.test(sql[i + 2] ?? ''))) || (c === '#' && rules.hash)) {
      out += ' '
      i = line()
      continue
    }
    if (c === '#' && rules.hash === null && /['"`]/.test(sql.slice(i, line()))) return null
    if (c === '/' && next === '*') {
      // Of MySQL, and with an M of MariaDB.
      if (/^M?!/i.test(sql.slice(i + 2, i + 4))) return null
      const end = sql.indexOf('*/', i + 2)
      if (end === -1) return null
      out += ' '
      i = end + 2
      continue
    }
    out += c
    i++
  }
  return out
}

/**
 * The functions that a statement calls, already read by `readSql`. `null` when Vecdo cannot tell, like for a function of
 * a schema of the user.
 */
function functionsCalled(read: string): string[] | null {
  // A name with the names of its columns, like AS g(n) or t(n) of WITH RECURSIVE t(n) AS (…), calls nothing.
  const plain = withoutColumnsOfWith(read.replace(/"x"|`x`/g, 'x')).replace(/\bas\s+[a-z_][\w$]*\s*\(/gi, 'as (')
  const names: string[] = []
  for (const [, first = '', second] of plain.matchAll(/([a-z_][\w$]*)(?:\s*\.\s*([a-z_][\w$]*))?\s*\(/gi)) {
    if (second === undefined) names.push(first.toLowerCase())
    else if (/^(pg_catalog|information_schema)$/i.test(first)) names.push(second.toLowerCase())
    else return null
  }
  return names
}

/**
 * A statement read by `readSql` without the names of the columns of the parts of its WITH, like (n) of WITH RECURSIVE
 * t(n) AS (…), which would look like a call of t. Only the parts of the WITH itself, one after the other: what does not
 * read like them stays as it is, so that it counts as a call that Vecdo does not know.
 */
function withoutColumnsOfWith(read: string): string {
  const head = /^\s*\(*\s*with\s+(recursive\s+)?/i.exec(read)
  if (!head) return read
  let at = head[0].length
  let out = read.slice(0, at)
  for (;;) {
    const part =
      /^([a-z_][\w$]*)\s*(\(\s*[a-z_][\w$]*(\s*,\s*[a-z_][\w$]*)*\s*\))?\s*as\s+(not\s+)?(materialized\s+)?\(/i.exec(
        read.slice(at),
      )
    if (!part) return read
    out += `${part[1]} as (`
    at += part[0].length
    // Its body, to the parenthesis that closes it.
    const body = at
    let depth = 1
    while (at < read.length && depth > 0) {
      if (read[at] === '(') depth++
      else if (read[at] === ')') depth--
      at++
    }
    if (depth > 0) return read
    out += read.slice(body, at)
    const comma = /^\s*,\s*/.exec(read.slice(at))
    if (!comma) return out + read.slice(at)
    out += comma[0]
    at += comma[0].length
  }
}

/** Whether a statement calls only functions that read, like count or now, and none of the user that may write. */
function callsOnlyReading(statement: string): boolean {
  const reading = (name: string) =>
    BEFORE_PARENTHESES.has(name) || READING_FUNCTIONS.has(name) || READING_FAMILIES.some((family) => family.test(name))
  return functionsCalled(statement)?.every(reading) === true
}

/** Whether SQL visibly only reads: each of its statements, split at ;, read by the rules of its client. */
export function onlyReads(sql: string, rules: SqlRules = UNSURE): boolean {
  // Comments and strings say nothing about what a statement does, read in one pass so that none hides another.
  const read = readSql(sql, rules, showsIn(rules))
  if (read === null) return false
  const statements = read
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '')
  // Nothing at all, or only commands of the client itself that show something.
  if (statements.length === 0) return read.includes(';') && /[\\.]/.test(sql)
  return statements.every((statement) => {
    // (SELECT 1) UNION ALL (SELECT 2) reads like the SELECT in it.
    const body = statement.replace(/^\(+\s*/, '')
    // A short list of settings of the session and of transactions, as the re-review of the freedom fixes asked.
    if (SESSION.some((pattern) => pattern.test(body)) || setsTheSession(body, rules)) return true
    // The database that the next statements of MySQL are for.
    if (isMySql(rules) && /^use\s+(`x`|[\w$-]+)$/i.test(body)) return true
    if (rules.loose && BEGINS_WRITING.test(body)) return false
    // COPY … TO STDOUT only sends rows to the client: of a table, or of a query that only reads itself. Never TO a file
    // or a PROGRAM of the server, and never FROM.
    const copy =
      /^copy\s+(?:\((.*)\)|[a-z_][\w$]*(?:\s*\.\s*[a-z_][\w$]*)?(?:\s*\([\w$\s,]*\))?)\s+to\s+stdout\b([\w\s,()=']*)$/is.exec(
        body,
      )
    if (copy) return (copy[1] === undefined || onlyReads(copy[1], rules)) && !/\bprogram\b/i.test(copy[2] ?? '')
    // A WITH whose parts only read, unlike one with DELETE … RETURNING in it.
    const reads = /^with\b/i.test(body) ? !CHANGES_IN_WITH.test(body) : READS.test(body)
    return reads && !WRITES_IN_READS.test(body) && callsOnlyReading(body)
  })
}

const isMySql = (rules: SqlRules) => rules.hash === true
/** How the commands of a client begin that only show something, see `readSql`. */
const showsIn = (rules: SqlRules) =>
  isMySql(rules) ? MYSQL_SHOWS : rules.postgres ? PSQL_SHOWS : rules.brackets === true ? SQLITE_SHOWS : OF_ANY
const OF_ANY = new RegExp(`${PSQL_SHOWS.source}|${SQLITE_SHOWS.source}`)
/** The first words of statements that write, where one may begin anywhere, and GO of sqlcmd, which ends one. */
const BEGINS_WRITING =
  /\b(insert|update|delete|merge|exec|execute|alter|create|drop|truncate|grant|revoke|deny|backup|restore|bulk|kill|shutdown|reconfigure|dbcc|go)\b/i

/**
 * Whether a SET only sets the session, every one of its settings, as the re-review of cc88d93 found SET autocommit = 1,
 * GLOBAL read_only = 0: a variable of the session or of the user, like @x or @@session.sql_mode, its names, role, time
 * zone or transaction, with values that only read. Not GLOBAL, PERSIST, PASSWORD or DEFAULT ROLE, and not a value that
 * calls a function that Vecdo does not know, which may write.
 */
function setsTheSession(body: string, rules: SqlRules): boolean {
  const set = /^set\s+(.*)$/is.exec(body)
  if (!set) return false
  // MySQL sets more than one in a list; a SET of PostgreSQL is one, whose value may be a list.
  const items = rules.postgres ? [set[1] ?? ''] : outsideParentheses(set[1] ?? '', ',')
  return items.every((item) => {
    const text = item.trim()
    if (
      /^(session\s+|local\s+)?(names|character\s+set|charset|role|time\s+zone|transaction|constraints)\b/i.test(text)
    ) {
      return callsOnlyReading(text)
    }
    const variable =
      /^((session|local)\s+(?!@)|@@((session|local)\.)?(?!(global|persist|persist_only)\.)|@)?(?!(global|persist|persist_only|password|default)\b)[a-z_][\w$]*(\.[a-z_][\w$]*)?\s*(:=|=|\bto\b)(.*)$/is.exec(
        text,
      )
    return variable !== null && !WRITES_IN_READS.test(variable.at(-1) ?? '') && callsOnlyReading(variable.at(-1) ?? '')
  })
}

/** The parts of a text between a sign, outside parentheses, like the settings of SET a = f(1, 2), b = 3. */
function outsideParentheses(text: string, sign: string): string[] {
  const parts: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if (text[i] === sign && depth === 0) {
      parts.push(text.slice(from, i))
      from = i + 1
    }
  }
  parts.push(text.slice(from))
  return parts
}

/**
 * Statements of the session and of transactions that change no data, and nothing else: not RESET MASTER or REPLICA, or
 * COMMIT PREPARED. SET is read by `setsTheSession`.
 */
const SESSION = [
  /^reset\s+(?!master\b|slave\b|replica\b|binary\b|persist\b|query\b)([a-z_][\w.]*|all)\s*$/i,
  // With the modes of a transaction, like BEGIN ISOLATION LEVEL REPEATABLE READ or START TRANSACTION READ ONLY.
  /^(begin|start\s+transaction|end|abort)(\s+(work|transaction))?(\s*,?\s*(isolation\s+level\s+(serializable|repeatable\s+read|read\s+committed|read\s+uncommitted)|read\s+(only|write)|(not\s+)?deferrable|with\s+consistent\s+snapshot))*\s*$/i,
  /^(commit|rollback)(\s+(work|transaction))?(\s+and\s+(no\s+)?chain)?\s*$/i,
  /^(savepoint|release(\s+savepoint)?)\s+[a-z_]\w*\s*$/i,
  /^rollback(\s+(work|transaction))?\s+to\s+(savepoint\s+)?[a-z_]\w*\s*$/i,
]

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

/** The options of redis-cli that take a value, before its command, and those with which it does something without one. */
const REDIS_VALUES = new Set(
  `-h -p -t -s -a -u -n -r -i -d -D -X --user --pass --sni --cacert --cacertdir --cert --key --tls-ciphers
  --tls-ciphersuites --pattern --quoted-pattern --count --cursor --rdb --functions-rdb --eval --pipe-timeout
  --memkeys-samples --lru-test --intrinsic-latency --show-pushes`.split(/\s+/),
)
const REDIS_DOES = /^--(eval|rdb|functions-rdb|pipe|lru-test|cluster|ldb|ldb-sync-mode|slave|replica)$/
const REDIS_SHOWS = /^--(scan|bigkeys|memkeys|hotkeys|stat|latency|latency-history|latency-dist)$/

function redisEffect(args: readonly string[]): Effect | null {
  let i = 0
  let shows = false
  while (i < args.length && (args[i] ?? '').startsWith('-')) {
    if (REDIS_DOES.test(args[i] ?? '')) return 'change'
    shows ||= REDIS_SHOWS.test(args[i] ?? '')
    i += REDIS_VALUES.has(args[i] ?? '') ? 2 : 1
  }
  if (shows && i >= args.length) return 'read'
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

/** Programs that only write their own words or files to a pipe, whose output Vecdo can read. */
const LITERAL_PRODUCERS = new Set(['echo', 'printf', 'cat'])

/**
 * What echo or printf writes, `null` where another letter or word may come out than stands there: by an escape, like
 * \x3b for a ;, or by a % that Vecdo does not follow. A \n is a new line, as most shells read it for echo too.
 */
function said(program: string, words: readonly string[]): string | null {
  const [format = '', ...values] = words
  let text = words.filter((word, n) => !(n === 0 && /^-[neE]+$/.test(word))).join(' ')
  if (program === 'printf') {
    const directives = format.replaceAll('%%', '').match(/%.?/g) ?? []
    if (directives.length > 1 || directives.some((directive) => directive !== '%s')) return null
    text =
      directives.length > 0 && values.length > 0
        ? values.map((each) => format.replace('%s', () => each)).join('')
        : format
  }
  const plain = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t')
  return /\\[\dabcefrvxuU]/.test(plain) ? null : plain
}

/**
 * The statements of a client of a database in a line: inline, from the files it reads with -f or <, its heredoc, and
 * what a pipe gives it, read where the pipe starts with echo, printf or cat of files; and whether some come in a way
 * that Vecdo cannot read. `calls` are those of the line, `index` where the client's call is, `folder` where relative
 * files are. `fill`: what the shell makes of a text with $ in it, by the values that the line gives; `open`, that it
 * puts in something that nobody can read first, like select count(*) from $t with t=$(cat list.txt).
 */
export function clientStatements(
  client: Client,
  calls: readonly Call[],
  index: number,
  folder: string | null,
  fill?: Fill,
): { texts: string[]; unseen: boolean; open: boolean } {
  const { name, args, call } = client
  const texts: string[] = []
  let unseen = false
  let open = false
  const add = (text: string, isOpen: boolean) => {
    const filled = isOpen && fill && /[$`]/.test(text) ? fill(text) : [text]
    open ||= filled === null
    texts.push(...(filled ?? [text]))
  }
  /** Whether the shell puts something into a word of a call, or a part of it like the value of --command=…. */
  const expands = ({ literal }: Call, part: string) =>
    [...(literal ?? [])].some(([word, isText]) => !isText && word.endsWith(part))
  // `folder` null: the client runs on another computer, whose files are not those of this one, as in a container.
  const file = (path: string) => {
    const text = folder === null || client.inside ? null : readSmall(resolve(folder, path))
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
    ...(name === 'duckdb' ? allOptions(args, ['-s'], []) : []),
    ...(['mysql', 'mariadb', 'mycli'].includes(name)
      ? allOptions(args, ['-e'], ['--execute', '--init-command', '--init-command-add'])
      : []),
    ...(name === 'mongosh' || name === 'mongo' ? allOptions(args, [], ['--eval']) : []),
    ...(name === 'sqlcmd' ? allOptions(args, ['-Q', '-q'], []) : []),
    ...(sqlite ? [...allOptions(args, ['-cmd'], []), ...positionals(args, clientValues('sqlite')).slice(1)] : []),
  ]
  for (const text of inline) add(text, expands(call, text))
  // Files of statements, which the client reads.
  for (const path of [
    ...allOptions(args, ['-f'], ['--file']),
    ...allOptions(args, ['-i'], ['--input-file']),
    ...(sqlite ? allOptions(args, ['-init', '--init'], []) : []),
  ])
    file(path)
  for (const path of call.inputs ?? []) file(path)
  if (call.stdin) add(call.stdin, call.expands === true || expands(call, call.stdin.slice(0, -1)))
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
        if (producer.stdin) add(producer.stdin, producer.expands === true)
      } else {
        const text = said(program, producer.words.slice(1))
        if (text === null) unseen = true
        else
          add(
            text,
            [...(producer.literal ?? [])].some(([, isText]) => !isText),
          )
      }
      if (!producer.piped) break
      at--
    }
  }
  // What comes into its container from this computer, where nothing in there gives it something else.
  if (client.inside && !call.piped && !call.stdin && !call.inputs?.length) {
    unseen ||= client.inside.unseen === true
    if (client.inside.text) texts.push(client.inside.text)
  }
  // Statements that load others, which Vecdo does not follow.
  const loads = /\\i\b|\\ir\b|\\include\b|\.read\s|\bsource\s|(^|[;\n])[ \t]*\\\.\s|(^|\n)[ \t]*:r\s/
  if (texts.some((text) => loads.test(text))) unseen = true
  return { texts, unseen, open }
}

/** Every text that the shell may make of one with $ in it, `null` where nobody can read first what it puts in. */
export type Fill = (text: string) => string[] | null

/**
 * The effect of a client of a database in a line, by its statements: only reading when every statement visibly only
 * reads, deleting when one deletes, and changing in every other case.
 */
export function clientEffect(
  client: Client,
  calls: readonly Call[],
  index: number,
  folder: string | null,
  fill?: Fill,
): Effect {
  if (onlyTells(client)) return 'read'
  const effect = effectOf(client, calls, index, folder, fill)
  // What it reads first by itself may be a file that nobody read, where the line says which.
  const startsWithOwn = calls.slice(0, index + 1).some(({ words }) => words.some((word) => STARTS_WITH.test(word)))
  return effect === 'read' && (startsWithOwn || mayGetOptions(client, fill)) ? 'change' : effect
}
/** By these a client says what it is and ends, whatever comes in: alone, as the words beside one may be read first. */
const TELLS: ReadonlySet<string> = new Set(['--version', '--help', '-V', '-?'])
const TELLS_TOO: Readonly<Record<string, readonly string[]>> = {
  sqlite3: ['-version', '-help'],
  'redis-cli': ['-v'],
  'valkey-cli': ['-v'],
}
function onlyTells({ name, args }: Client): boolean {
  const [only = '', ...more] = args
  return more.length === 0 && (TELLS.has(only) || TELLS_TOO[name]?.includes(only) === true)
}
/** "$@", $* and "${A[@]}", of which the shell makes as many words as there are. */
const AS_MANY = /^\uE001?\$(?:[@*]|\{(?:[@*]|\w+\[[@*]\])\})/
/**
 * Whether the shell may give a client an option that does not stand there as one, like -f wipe.sql: by a word that it
 * makes several of, like "$@" or $(cat a), or by a value that the line gives a variable.
 */
function mayGetOptions({ args, call }: Client, fill?: Fill): boolean {
  return args.some((arg, n) => {
    const marks = (call.marked?.get(arg) ?? arg).replaceAll(SPREADS, '')
    if (AS_MANY.test(marks)) return true
    // What stands behind an option is its value.
    if (!marks.includes('$') || /^-/.test(args[n - 1] ?? '')) return false
    if (marks.startsWith(`${SPLITS}$(`)) return true
    const given = marks.startsWith(SPLITS) ? /^-|\s-/ : /^-/
    return fill?.(arg)?.some((text) => given.test(text)) === true
  })
}
/** Variables by which a client reads a file with statements before all else, like ~/.psqlrc. */
const STARTS_WITH =
  /^(?:HOME|USERPROFILE|APPDATA|XDG_CONFIG_HOME|PSQLRC|PGSYSCONFDIR|MYSQL_HOME|MARIADB_HOME|SQLCMDINI)=/
function effectOf(client: Client, calls: readonly Call[], index: number, folder: string | null, fill?: Fill): Effect {
  const { name, args, call } = client
  if (name === 'dropdb') return 'delete'
  if (name === 'pg_restore') {
    if (args.some((arg) => /^(-c|--clean|--create)$/.test(arg))) return 'delete'
    // Without a database it only lists what is in the file, or writes it out as SQL.
    return client.unread || args.some((arg) => /^(-d|--dbname)$/.test(arg)) ? 'change' : 'read'
  }
  if (name === 'mysqladmin') return mysqladminEffect(args)
  let unseen = false
  if (name === 'redis-cli' || name === 'valkey-cli') {
    const effect = redisEffect(args)
    if (effect !== null && !call.piped && !call.stdin) return effect
    unseen = true
  }
  const statements = clientStatements(client, calls, index, folder, fill)
  const { texts } = statements
  unseen ||= statements.unseen || statements.open
  const all = texts.join('\n')
  // .restore of sqlite3 puts another database in place of this one.
  if (/(^|\n)[ \t]*\.restore\b/.test(all)) return 'delete'
  if (DESTROYS_DATA.test(all)) return 'delete'
  // Its scripts are JavaScript, which says the same in too many ways: none of them counts as one that only reads.
  if (name === 'mongosh' || name === 'mongo') return 'change'
  // psql -l only lists the databases.
  if (!unseen && all.trim() === '' && !client.unread && args.some((arg) => /^(-l|--list)$/.test(arg))) return 'read'
  if (unseen || all.trim() === '') return 'change'
  // An option that Vecdo does not know may bring statements too, and so may a variable of psql, like :x with -v x=….
  if (client.unread) return 'change'
  const variables = allOptions(args, ['-v'], ['--set', '--variable'])
  if (variables.some((each) => !/^\w+(=[\w.,@-]*)?$/.test(each)) && OF_PSQL_VARIABLE.test(all)) return 'change'
  // Each by itself: the end of one, like that of a -c, also ends its statement.
  return texts.every((text) => text.trim() === '' || onlyReads(text, sqlRules(name))) ? 'read' : 'change'
}
/** A variable of psql in a statement, like :x, :'x' or :"x", but no cast like ::text. */
const OF_PSQL_VARIABLE = /(?<!:):(?:\w|['"{])/

/** The options of mysqladmin that take the next word, those that take none, and the letters behind which a value stands. */
const ADMIN_VALUED = new Set(
  `-h -u -P -S -i -c --host --user --port --socket --sleep --count --protocol --connect-timeout --shutdown-timeout
  --default-character-set --default-auth --plugin-dir --ssl-mode --ssl-ca --ssl-cert --ssl-key --bind-address`.split(
    /\s+/,
  ),
)
const ADMIN_ALONE = new Set(
  `-w -r -E -s -b -f -C -v -p -V -? --wait --relative --vertical --silent --no-beep --force --compress --verbose --password
  --version --help --no-defaults`.split(/\s+/),
)
const ADMIN_STUCK = new Set(['-h', '-u', '-P', '-S', '-i', '-c', '-p', '-w'])
function isAdminOption(arg: string): boolean {
  const [name = '', value] = arg.split('=')
  if (ADMIN_ALONE.has(arg) || (value !== undefined && (ADMIN_VALUED.has(name) || ADMIN_ALONE.has(name)))) return true
  return !arg.startsWith('--') && ADMIN_STUCK.has(arg.slice(0, 2))
}

/**
 * What mysqladmin does by its commands, each also by the start of its name, like proc for processlist. With an option that
 * Vecdo does not know, or no command that it finds, it counts as one that changes: which word is a command nobody can tell.
 */
function mysqladminEffect(args: readonly string[]): Effect {
  const commands: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (!arg.startsWith('-')) commands.push(arg)
    else if (ADMIN_VALUED.has(arg)) n++
    else if (!isAdminOption(arg)) return 'change'
  }
  if (commands.length === 0)
    return args.some((arg) => ['--version', '-V', '--help', '-?'].includes(arg)) ? 'read' : 'change'
  if (commands.some((command) => /^dr/.test(command))) return 'delete'
  const shows = (command: string) =>
    command.length > 3 &&
    ['extended-status', 'ping', 'processlist', 'status', 'variables', 'version'].some((name) =>
      name.startsWith(command),
    )
  return commands.every(shows) ? 'read' : 'change'
}

/**
 * Whether Vecdo does not see what a client changes, like psql -c "$1" in a function of the shell, or one that gets its
 * statements in a way that nobody can read first: it counts as changing, and may only read.
 */
export function isUnseen(
  client: Client,
  calls: readonly Call[],
  index: number,
  folder: string | null,
  fill?: Fill,
): boolean {
  const { name, args, call } = client
  if (name === 'dropdb' || name === 'pg_restore' || name === 'mysqladmin') return false
  // Its command stands there itself, like SET.
  if (/^(redis|valkey)-cli$/.test(name) && redisEffect(args) !== null && !call.piped && !call.stdin) return false
  const { texts, unseen, open } = clientStatements(client, calls, index, folder, fill)
  return unseen || open || texts.every((text) => text.trim() === '') || texts.some((text) => ONLY_A_VARIABLE.test(text))
}
const ONLY_A_VARIABLE = /^\s*(?:\$\{?\w+\}?|\$[@*])\s*;?\s*$/

/** Statements that change what holds the rows, like a table or an index, but not a database or a user of the server. */
const SCHEMA =
  /^\s*(create|alter|drop|rename|truncate|comment\s+on)\b(?!\s+(or\s+replace\s+)?(global\s+|local\s+)?(temp|temporary|user|role|group|login|tablespace|server|subscription|publication|event\s+trigger)\b)/i

/** Whether SQL changes the schema of a database, or drops it, as far as Vecdo can read it. */
export function changesSchema(sql: string, client: string): boolean {
  const read = readSql(sql, sqlRules(client))
  // What cannot be read in one pass: its words count, also those in strings, which is never too little.
  if (read === null) return /\b(create|alter|drop|rename|truncate)\b/i.test(sql)
  return read
    .split(';')
    .some((statement) => SCHEMA.test(statement) && !/^\s*(create|alter)\s+(database|schema)\b/i.test(statement))
}

/** A command of psql that may do something else than show, print, set or copy. */
const OTHER_META =
  /\\(?![\s\\'"!]|(?:echo|qecho|warn|d\w*|l|set|unset|timing|x|q|r|p|pset|a|t|g|gx|o|w|copy|conninfo|encoding|h)(?!\w))/

/**
 * Which databases SQL names itself: those that it drops, whether it changes others too, and what stands before a table
 * with a dot, which is a database for MySQL. `null` when Vecdo cannot tell: a name in a variable or in a string, one of
 * a USE, or SQL that it cannot read.
 */
export function namesOfDatabases(
  sql: string,
  client: string,
): { dropped: string[]; others: boolean; qualified: string[] } | null {
  const rules = sqlRules(client)
  const read = readSql(sql, rules)
  // Each line by itself, so that a text of empty lines takes no longer than another.
  if (read === null || /(^|;|\n)[^\S\n]*use\b/i.test(read)) return null
  // Commands of the client itself, of which only these stay in the database that it is in: not \u of mysql, which is
  // USE, nor \gexec of psql, which runs what a query gives.
  if (rules.postgres ? OTHER_META.test(sql) : /\\[ur]\b/i.test(sql)) return null
  const statements = read.split(';').filter((statement) => statement.trim() !== '')
  const drops = statements.filter((statement) => /^\s*drop\s+(database|schema)\b/i.test(statement))
  // DROP SCHEMA of PostgreSQL drops what is in one database, of MySQL the database.
  const databases = drops.filter((statement) => !rules.postgres || /^\s*drop\s+database\b/i.test(statement))
  const what = rules.postgres ? 'database' : '(?:database|schema)'
  const name = '("(?:[^"]|"")+"|`(?:[^`]|``)+`|[A-Za-z_][\\w$-]*)'
  const found = [...sql.matchAll(new RegExp(`\\bdrop\\s+${what}\\s+(?:if\\s+exists\\s+)?${name}`, 'gi'))].map(
    ([, word = '']) => plainName(word, rules.postgres),
  )
  // Each one that it drops has to have a name that was read, and no other text that looks like one.
  if (found.length !== databases.length) return null
  const others = statements.some(
    (statement) =>
      !databases.includes(statement) &&
      !/^\s*(create|alter)\s+database\b/i.test(statement) &&
      !/^\s*\\/.test(statement) &&
      !onlyReads(statement, rules),
  )
  const qualified = [
    ...sql.matchAll(
      /\b(?:table|from|into|update|truncate|join|on|view|index|exists|references|like)\s+`?([\w$-]+)`?\s*\.\s*`?[\w$-]+/gi,
    ),
  ].map(([, before = '']) => before)
  return { dropped: [...new Set(found)], others, qualified }
}

/** The databases that SQL makes, by their names as they stand in it. */
export function databasesMade(sql: string, client: string): string[] {
  const rules = sqlRules(client)
  if (readSql(sql, rules) === null) return []
  const what = rules.postgres ? 'database' : '(?:database|schema)'
  const name = '("(?:[^"]|"")+"|`(?:[^`]|``)+`|[A-Za-z_][\\w$-]*)'
  const made = sql.matchAll(
    new RegExp(`(?:^|;|\\n)[^\\S\\n]*create\\s+${what}\\s+(?:if\\s+not\\s+exists\\s+)?${name}`, 'gi'),
  )
  return [...made].map(([, word = '']) => plainName(word, rules.postgres))
}

/** A name as the server takes it: without its quotes, and in small letters where PostgreSQL makes them so. */
function plainName(word: string, postgres: boolean | undefined): string {
  if (/^["`]/.test(word)) return word.slice(1, -1).replaceAll(word[0] === '"' ? '""' : '``', word[0] ?? '')
  return postgres ? word.toLowerCase() : word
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
export function clientEscapes(
  client: Client,
  calls: readonly Call[],
  index: number,
  folder: string | null,
  fill?: Fill,
): Escapes {
  const escapes: Escapes = { commands: [], server: [], unreadable: false, switches: false }
  const { name } = client
  const command = (text: string | null | undefined) => {
    const inner = (text ?? '').trim()
    if (inner === '') escapes.unreadable = true
    else escapes.commands.push(inner)
  }
  const { texts } = clientStatements(client, calls, index, folder, fill)
  // What gets the rows with -o, like psql -o '|sh'.
  if (['psql', 'pgcli', 'usql'].includes(name))
    for (const to of allOptions(client.args, ['-o'], ['--output'])) if (/^\s*\|/.test(to)) command(to.replace('|', ''))
  for (const text of texts) {
    if (['psql', 'pgcli', 'usql'].includes(name)) {
      // What stands in `…` after a command of psql runs in a shell, like \\echo `date`.
      for (const [, , inner] of text.matchAll(/(^|[\n\\])[^\n]*?\\[a-z?]+[^\n`]*`([^\n`]*)`/g)) command(inner)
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
