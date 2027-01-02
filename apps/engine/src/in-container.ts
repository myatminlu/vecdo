import { CREDENTIALS, clientInside, type Inside, WRAPPERS, withoutWrappers } from './databases.ts'
import { type Call, callsIn, ownWords, programOf, SHELLS, shellRuns } from './shell.ts'
import { isHarmlessName, showsWith, split } from './shows-only.ts'
import { clientEscapes, clientStatements } from './sql.ts'

// A line that a shell runs in the container of a database, like docker exec shop-db-1 sh -c 'createdb shop_two; psql …':
// whether its clients reach the server there, as they do without the rest of the line. By lists of what is known to leave
// them as they are, never of what is not: any other program there may write a file that a client reads at its start, or
// put something of its own on the port of the server.

/** Whether nothing in a line that runs in a container leads its clients of databases elsewhere. */
export function leavesClients(line: string, calls: readonly Call[], inside: Inside, depth = 0): boolean {
  if (depth > 3 || SAYS_WHERE.test(line) || DEFINES.test(line)) return false
  return calls.every((call, index) => leaves(call, index, calls, inside, depth))
}

/** What tells the clients of databases where they go or what they do first, however a line comes to name it. */
const SAYS_WHERE =
  /PG(?:HOST|PORT|SERVICE|SYSCONF|OPTIONS|PASSFILE)|PSQLRC|psqlrc|pg_service|pgpass|MYSQL_(?:HOST|UNIX|TCP|HOME|TEST)|my\.cnf|mylogin|login-path|REDISCLI_RC|redisclirc|mongoshrc|mongorc|SQLCMD|\/etc\//
/** A function, which may have the name of a program. */
const DEFINES = /\bfunction\s+[\w-]|(?:^|[\s;&|({])[\w-]+\s*\(\s*\)/

/** Programs in the container that are no client, and only write what they are told to: files, and new databases. */
const MAKES = split(
  'createdb createuser pg_isready pg_dump pg_dumpall mysqldump mariadb-dump mongodump rm rmdir mkdir touch',
)
/** Programs that write the files that they name. */
const WRITES = split('cp mv gzip gunzip zstd unzstd xz unxz tee')
/** What writes the statements that a client gets through a pipe, for the same server. */
const DUMPS = split('pg_dump pg_restore mysqldump mariadb-dump')
/** What only ends a part of a line. */
const ENDS = split('done fi } )')
/** What starts another program as it is, and adds nothing to its words. */
const STARTS = split('sudo env command exec nohup nice time timeout stdbuf builtin')

/** A variable that says neither where a client goes nor which program a name is. */
const isOwn = (name: string) => CREDENTIALS.test(name) || isHarmlessName(name)
const isOwnWord = (word: string) => isOwn(/^([A-Za-z_]\w*)(?:=|$)/.exec(word)?.[1] ?? '')

/**
 * A file that no client reads by itself: one in a temporary folder, a stream, or one of data by its name. Not one that
 * begins with a dot, that a variable names or that leaves its folder.
 */
const isData = (path: string): boolean =>
  /^\/dev\/(null|stdout|stderr|tty|fd\/[12])$/.test(path) ||
  (/^[\w@%+:,./-]+$/.test(path) &&
    !/(^|\/)\./.test(path.replace(/^\.\//, '')) &&
    (/^\/(var\/)?tmp\//.test(path) || !path.includes('/') || DATA.test(path)))
const DATA = /\.(sql|dump|csv|tsv|json|txt|log|bak|tar|gz|zst|xz|bz2|tgz)$/i

function leaves(call: Call, index: number, calls: readonly Call[], inside: Inside, depth: number): boolean {
  if (!(call.outputs ?? []).every(isData)) return false
  const words = ownWords(call)
  const { start, env, split: line } = withoutWrappers(words)
  if (line !== undefined || !Object.keys(env).every(isOwn)) return false
  // Not through xargs, whose client gets words that come in.
  const isOther = (name: string) => (WRAPPERS.has(name) || name === 'perl') && !STARTS.has(name)
  if (words.slice(0, start).some((word) => isOther(programOf(word)))) return false
  // Only variables, or command -v of a program.
  if (start >= words.length) return true
  const name = words[start] ?? ''
  // A program of the system, not one that a turn put into a folder of its own.
  if (name.includes('/') && !/^\/(usr\/|usr\/local\/)?s?bin\/|^\/usr\/lib\/postgresql\/\d+\/bin\//.test(name))
    return false
  const program = programOf(name)
  const args = words.slice(start + 1)
  if (ENDS.has(program)) return args.length === 0
  if (program === 'for') return isHarmlessName(args[0] ?? '')
  if (program === '[[') return args.at(-1) === ']]' && showsWith('test', args.slice(0, -1))
  if (program === 'export' || program === 'unset') return args.every(isOwnWord)
  if (MAKES.has(program)) return args.every((arg) => /^(rm|rmdir|mkdir|touch)$/.test(program) || writesData(arg))
  if (WRITES.has(program) && args.every((arg) => /^-[\w=-]*$/.test(arg) || isData(arg))) return true
  if (SHELLS.has(program)) {
    const takes = shellRuns(args)
    if (takes === 'nothing') return true
    const own = takes === 'input' && !call.expands && !call.several ? call.stdin : ''
    const lines = typeof takes === 'object' && 'line' in takes ? takes.line : own
    return lines !== '' && leavesClients(lines, callsIn(lines, 'sh'), inside, depth + 1)
  }
  return leavesClient(call, index, calls, inside, depth) ?? showsWith(program, args)
}

/** An option or a name, and a file only of data, like -f /tmp/shop.dump or --file=/tmp/shop.dump. */
const writesData = (arg: string) => !/[/~$`]|^\./.test(arg) || isData(arg.replace(/^(--[\w-]+=|-[a-zA-Z])/, ''))

/** What of psql writes a file, sets a variable or loads statements: \o, \w, \g, \s, \setenv, \i and the like. */
const OF_FILES = /\\(o|out|w|write|g|gx|s|setenv|lo_export|i|ir|include|include_relative)\s+[^\s;]/

/** The same of a client of a database, `null` for any other program: what it does besides its statements, and these. */
function leavesClient(
  call: Call,
  index: number,
  calls: readonly Call[],
  inside: Inside,
  depth: number,
): boolean | null {
  const { text: _, unseen: __, ...alone } = inside
  const client = clientInside(call, alone)
  if (!client) return null
  const { name, args } = client
  const writes = args.filter((_, n) => /^(-o|--output|-L|--log-file|--tee)$/.test(args[n - 1] ?? ''))
  if (!writes.every(isData) || args.some((arg) => /^(--output|--log-file|--tee)=/.test(arg))) return false
  if (client.unread) return false
  const { texts, unseen } = clientStatements(client, calls, index, null)
  const { commands, server, unreadable } = clientEscapes(client, calls, index, null)
  if (unreadable || texts.some((text) => OF_FILES.test(text))) return false
  if (![...commands, ...server].every((text) => leavesClients(text, callsIn(text, 'sh'), inside, depth + 1)))
    return false
  // These read no statement that could connect elsewhere, and a dump of the same server has none.
  if (/^(dropdb|pg_restore|mysqladmin)$/.test(name)) return true
  const from = call.piped ? programOf(call.producer?.words[0] ?? '') : ''
  return (!unseen && !(call.piped && texts.every((text) => text.trim() === ''))) || DUMPS.has(from)
}
