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

/** Words that make a statement that starts like reading write, like SELECT … INTO or functions with effects. */
const WRITES_IN_READS =
  /\binto\b|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_create_|pg_drop_|pg_promote|lo_unlink|lo_import|lo_export|dblink|nextval|setval|set_config|pg_advisory|pg_read_server_files|pg_write|\bcopy\b|\\(!|copy|o\b|w\b|g\b|gexec|i\b|ir\b|setenv|cd\b)/i

/** Whether SQL visibly only reads: each of its statements, split at ;. */
export function onlyReads(sql: string): boolean {
  const statements = sql
    .split(/;|\n(?=\s*\\)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '')
  if (statements.length === 0) return false
  return statements.every((statement) => READS.test(statement) && !WRITES_IN_READS.test(statement))
}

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
 * The effect of a client of a database in a line: from its inline statements, the files it reads with -f or <, its
 * heredoc, and what a pipe gives it, read where the pipe starts with echo, printf or cat of files. `calls` are those of
 * the line, `index` where the client's call is, `folder` where relative files are.
 */
export function clientEffect(client: Client, calls: readonly Call[], index: number, folder: string): Effect {
  const { name, args, call } = client
  const texts: string[] = []
  let unseen = false
  const file = (path: string) => {
    const text = readSmall(resolve(folder, path))
    if (text === null) unseen = true
    else texts.push(text)
  }
  if (name === 'dropdb') return 'delete'
  if (name === 'pg_restore') return args.some((arg) => /^(-c|--clean|--create)$/.test(arg)) ? 'delete' : 'change'
  if (name === 'mysqladmin')
    return args.includes('drop')
      ? 'delete'
      : args.some((arg) => /^(create|flush|kill|shutdown|password|reload|refresh)/.test(arg))
        ? 'change'
        : 'read'
  if (name === 'redis-cli' || name === 'valkey-cli') {
    const effect = redisEffect(args)
    if (effect !== null && !call.piped && !call.stdin) return effect
    unseen = true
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
  if (texts.some((text) => /\\i\b|\\ir\b|\.read\s|\bsource\s/.test(text))) unseen = true
  const all = texts.join('\n')
  if (name === 'mongosh' || name === 'mongo') {
    if (DESTROYS_DATA.test(all)) return 'delete'
    return !unseen && all.trim() !== '' ? mongoEffect(all) : 'change'
  }
  if (DESTROYS_DATA.test(all)) return 'delete'
  if (unseen || all.trim() === '') return 'change'
  return onlyReads(all) ? 'read' : 'change'
}
