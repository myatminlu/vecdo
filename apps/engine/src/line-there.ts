import { basename, dirname } from 'node:path'
import { isValue, startedBy, wordsIn } from './line-names.ts'
import { type Call, callsIn, programOf } from './shell.ts'

// What a command line runs on another computer through ssh, for its reader (line-files.ts).
//
// Nobody here sees a file that lies there. It may be another one than the agent copied: the copy may have failed, the file
// here may have changed since, somebody else may have written it, or it only has the same name. So a script counts as seen
// only in two ways, in which none of that matters. Its text goes from here with the line itself, into the input of a shell
// there. Or the computer there compares the file with what was copied, in the same line and right before it runs, so that
// another file runs nothing (`proofOf`). All else that runs there is named as not shown, and its agent hears how to write
// it so that it is seen.
//
// What a script starts there is looked for by a list of programs that are the same on every computer. One that is not on
// it, or a file by its place, may do anything, and then the line is not seen whole.

/** A copy that a task made on another computer, by what the engine saw itself (own-there.ts). */
export interface Copy {
  /** The file here that it was made of, by its whole path. */
  file: string
  /** The SHA-256 of what was copied. */
  sum: string
}

/** In what a text is written that runs there. `own`: as its first line says it, like #!/bin/sh. */
export type Language = 'sh' | 'python' | 'own'

/** A file here whose text goes to another computer. */
export interface Goes {
  host: string
  /** In which language it runs there, or `null` for data. */
  runs: Language | null
  /** What its reader is told of that, beside its name. */
  as: string
  /** What the text here has to be, so that it is the one there. */
  sum?: string
}

/** What a line does on one other computer. */
export interface There {
  host: string
  /** `name`: as the line says it, from the folder where it is then. */
  files: (Goes & { name: string })[]
  /** What runs there and cannot be shown. */
  hidden: string[]
}

/** A call of ssh by its words. */
interface Asked {
  host: string
  /** The line that runs there, '' for a shell. */
  line: string
  /** Its words up to the host. */
  start: readonly string[]
  /** Vecdo knows each option as one that only says how to connect. */
  known: boolean
  /** This computer puts a value into it before it goes, where that may be a command for the shell there. */
  filled: boolean
}

/** Letters of options of ssh after which a value stands, and those that only say how to connect. */
const VALUED = new Set('BbcDEeFIiJLlmOoPpQRSWw')
const CONNECTS = new Set('46aCiklnopqTtvx')
/** The settings of -o of that kind. */
const SETTINGS = new Set([
  ...['BatchMode', 'ConnectTimeout', 'ConnectionAttempts', 'LogLevel', 'RequestTTY'],
  ...['ServerAliveInterval', 'ServerAliveCountMax', 'StrictHostKeyChecking'],
])

/** What a call of ssh asks for, `null` for every other call and one that names no computer. */
export function askedThere({ words: all, inputs = [], outputs = [], literal }: Call): Asked | null {
  const [program = '', ...words] = startedBy(all)
  if (programOf(program) !== 'ssh') return null
  let known = program === 'ssh'
  let at = 0
  for (; words[at]?.startsWith('-') && words[at] !== '--'; at++) {
    const letters = [...(words[at] ?? '').slice(1)]
    const valued = letters.findIndex((letter) => VALUED.has(letter))
    // What follows such a letter is its value, in the same word or in the next one.
    const value = valued < 0 ? '' : letters.slice(valued + 1).join('') || (words[++at] ?? '')
    const options = valued < 0 ? letters : letters.slice(0, valued + 1)
    if (!options.every((letter) => CONNECTS.has(letter))) known = false
    if (options.at(-1) === 'o' && !SETTINGS.has(value.split('=')[0] ?? '')) known = false
  }
  if (words[at] === '--') at++
  const host = words[at]
  if (host === undefined) return null
  // The files of < and > stand among the words too, after those that ssh gets.
  const files = [...inputs, ...outputs]
  const rest = words.slice(at + 1)
  while (rest.length > 0 && files.includes(rest.at(-1) ?? '')) rest.pop()
  return {
    ...{ host, line: rest.join(' '), start: [program, ...words.slice(0, at + 1)] },
    ...{ known: known && isPlain(host), filled: rest.some((word) => literal?.get(word) === false) },
  }
}

/** Whether a word is only itself to every shell: letters, digits and a few signs. */
export const isPlain = (word: string): boolean =>
  word !== '' && [...word].every((letter) => isLetter(letter) || '._-:/=@,+%'.includes(letter))

const isLetter = (letter: string): boolean =>
  (letter >= 'a' && letter <= 'z') || (letter >= 'A' && letter <= 'Z') || (letter >= '0' && letter <= '9')

/**
 * What has to stand in front of a command there, so that it runs only while the file is what was copied. Vecdo tells its
 * agents to write exactly this, and knows it again letter by letter.
 */
export const proofOf = (path: string, { sum }: Pick<Copy, 'sum'>, quote: '"' | "'" = '"'): string =>
  `echo ${quote}${sum}  ${path}${quote} | sha256sum -c --status && `

/** What follows such a proof in a line there, `null` where it does not begin with one. */
export function afterProof(line: string, path: string, copy: Pick<Copy, 'sum'>): string | null {
  const proof = (['"', "'"] as const).map((quote) => proofOf(path, copy, quote)).find((each) => line.startsWith(each))
  return proof === undefined ? null : line.slice(proof.length)
}

/** The copy of a file at a place on another computer, `null` for a file that Vecdo did not see being copied. */
export type CopyOf = (host: string, path: string) => Copy | null

/** What a line does on other computers, each call of ssh by itself. */
export function thereIn(calls: readonly Call[], copyOf: CopyOf = () => null): There[] {
  return calls.flatMap((call) => {
    const asked = askedThere(call)
    if (!asked) return []
    const { host, line, known, filled } = asked
    const there: There = { host, files: [], hidden: [] }
    if (!known) there.hidden.push(`Where ${host} is, by the options of ssh in this line`)
    if (filled) there.hidden.push(`What a value of this line is when it goes to ${host}`)
    const input = inputOf(call)
    const proven = provenIn(line, host, copyOf)
    if (proven) {
      const { path, copy, runs } = proven
      there.files.push({ name: copy.file, host, runs, as: `the same text as ${path} on ${host}`, sum: copy.sum })
      if (input) there.hidden.push(`What comes into ${path} on ${host}`)
      return [there]
    }
    const { hidden, reads } = line === '' ? { hidden: [], reads: 'sh' as const } : looksInto(line, host, input !== null)
    there.hidden.push(...hidden)
    if (reads && !input) there.hidden.push(`What a program on ${host} gets to run`)
    if (input === 'unknown') there.hidden.push(`What comes in for ${host}`)
    else if (input && 'text' in input && reads) there.hidden.push(...unseenIn(input.text, reads, host))
    else if (input && 'file' in input)
      there.files.push({
        name: input.file,
        ...{ host, runs: reads, as: reads ? `its text runs on ${host}` : `its text goes to ${host}` },
      })
    return [there]
  })
}

/** Commands that may stand beside ssh in a line, and cd: they start nothing, and what they do stands in their words. */
const BESIDE = new Set(['cat', 'cut', 'date', 'echo', 'grep', 'head', 'printf', 'tail', 'tr', 'true', 'uniq', 'wc'])

/**
 * Whether a line runs something on other computers through ssh and does nothing beside that. Only then is all that it
 * does there what `thereIn` says: another program, or a script here, may reach such a computer in its own way, what is
 * written into a file may be what goes there next, and in a folder that nobody can tell a name is another file.
 */
export function isOnlyThere(calls: readonly Call[]): boolean {
  const others = calls.filter((call) => !askedThere(call))
  const isBeside = ({ words: [program = '', folder = '', ...more] }: Call) =>
    program === 'cd' ? isName(folder) && !folder.startsWith('-') && more.length === 0 : BESIDE.has(program)
  const writes = calls.some(({ outputs = [] }) => outputs.some((file) => file !== '/dev/null'))
  return others.length < calls.length && others.every(isBeside) && !writes
}

/** What comes into a call: a text of the line, a file, what nobody can tell, or nothing. */
function inputOf(call: Call): { text: string } | { file: string } | 'unknown' | null {
  const { stdin, inputs = [], piped, producer, expands } = call
  const files = inputs.filter((file) => file !== '/dev/null')
  if (piped) {
    const [program, file = '', ...more] = producer?.words ?? []
    const isOneFile = program === 'cat' && isName(file) && !file.startsWith('-') && more.length === 0
    return isOneFile && files.length === 0 && stdin === '' ? { file } : 'unknown'
  }
  const [file] = files
  if (file === undefined) return stdin === '' ? null : expands && hasValue(stdin) ? 'unknown' : { text: stdin }
  return files.length === 1 && stdin === '' && isName(file) ? { file } : 'unknown'
}

/** Signs that the shell reads in the name of a file, but for the home folder in front of it. */
const SIGNS = '$`*?[]{}()<>|&;!"\'\\\n'
const isName = (file: string): boolean => {
  const rest = HOMES.find((home) => file.startsWith(home)) ?? ''
  return file !== '' && ![...file.slice(rest.length)].some((letter) => SIGNS.includes(letter))
}
const HOMES = ['~/', '$HOME/']

/** Whether a text that this computer fills in before it goes has a value or a command in it. */
const hasValue = (text: string): boolean =>
  [...text].some((letter, at) => (letter === '$' || letter === '`') && text[at - 1] !== '\\')

/** The copy that a line there compares first and then runs, alone and once. */
function provenIn(line: string, host: string, copyOf: CopyOf): { path: string; copy: Copy; runs: Language } | null {
  const path = line.split('  ')[1]?.split('"')[0]?.split("'")[0] ?? ''
  const copy = isPlain(path) && path.startsWith('/') ? copyOf(host, path) : null
  const rest = copy ? afterProof(line, path, copy) : null
  if (!copy || rest === null) return null
  const [call, ...others] = callsOf(rest) ?? []
  // Alone, and the file named once, so that nothing in the line changes it after it was compared.
  if (!call || others.length > 0 || call.part || call.stdin !== '' || call.inputs || call.outputs) return null
  if (rest.split(basename(path)).length !== 2 || call.words.some(isLed)) return null
  const [program = '', file] = startedBy(call.words)
  if (program === path) return { path, copy, runs: 'own' }
  const reads = readsAs(program)
  return reads && file === path ? { path, copy, runs: reads } : null
}

function callsOf(text: string): Call[] | null {
  try {
    return callsIn(text)
  } catch {
    return null
  }
}

const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'ash', 'ksh'])

/** In what the text is written that a program reads, `null` for one that runs none. */
function readsAs(program: string): 'sh' | 'python' | null {
  const name = programOf(program)
  if (SHELLS.has(name)) return 'sh'
  return name === 'python' || name === 'python3' ? 'python' : null
}

/** What runs in a text on another computer and is not shown, for the reader and for the agent that wrote it. */
export function unseenIn(text: string, language: Language, host: string): string[] {
  if (language === 'python') return unseenInPython(text, host)
  if (language === 'sh') return looksInto(text, host, false).hidden
  const [first = ''] = text.split('\n')
  const words = first.startsWith('#!') ? first.slice(2).trim().split(' ') : []
  const program = programOf(words[0] ?? '') === 'env' ? words[1] : words[0]
  const reads = program === undefined ? null : readsAs(program)
  return reads ? unseenIn(text, reads, host) : [`What runs it on ${host}: its first line names no shell and no Python`]
}

/**
 * The commands of a text that runs there. `comesIn`: something comes into it, which one of its programs may run. `reads`:
 * the language of the one that does.
 */
function looksInto(text: string, host: string, comesIn: boolean): { hidden: string[]; reads: 'sh' | 'python' | null } {
  const calls = callsOf(withoutGaps(text))
  if (!calls) return { hidden: [`A command for ${host} that Vecdo cannot take apart`], reads: null }
  const hidden = new Set<string>()
  const hides = (what: string) => hidden.add(`What ${what.slice(0, 120)} runs on ${host}`)
  const own = functionsIn(text, calls)
  let reads: 'sh' | 'python' | null = null
  for (const call of calls) {
    for (const word of call.words) if (isLed(word)) hides(word)
    const { program, rest } = programIn(call.words)
    if (program === '' || own.has(program) || OF_SHELL.has(program)) continue
    const language = readsAs(program)
    if (!language) {
      const name = isOfSystem(program) ? basename(program) : program
      if (!KNOWN.has(name) || !isShown(name, rest)) hides([program, ...rest].join(' '))
      continue
    }
    // With -n a shell only reads whether a script is well written.
    if (language === 'sh' && rest[0] === '-n') continue
    const code = codeIn(rest, language)
    const file = rest.find((word) => !word.startsWith('-'))
    const isFromInput = rest.includes(language === 'sh' ? '-s' : '-') || file === undefined
    if (code !== null) for (const each of unseenIn(code, language, host)) hidden.add(each)
    else if (!isFromInput) hides([program, ...rest].join(' '))
    else if (call.stdin !== '') for (const each of unseenIn(call.stdin, language, host)) hidden.add(each)
    // Only the first of them gets what comes in.
    else if (call.piped || call.inputs || reads || !comesIn) hides([program, ...rest].join(' '))
    else reads = language
  }
  return { hidden: [...hidden], reads }
}

/** The code that a program gets among its words, like after -c. */
function codeIn(words: readonly string[], language: 'sh' | 'python'): string | null {
  const at = words.findIndex((word) => word === '-c' || (language === 'sh' && (word === '-lc' || word === '-ec')))
  // An option that comes later is a word for the code.
  return at < 0 || words.slice(0, at).some((word) => !word.startsWith('-')) ? null : (words[at + 1] ?? '')
}

/** The program that a command starts in the end, also behind a find that starts it for each file. */
function programIn(words: readonly string[]): { program: string; rest: readonly string[] } {
  const [program = '', ...rest] = startedBy(words)
  // `command -v docker` only asks where it is.
  const isAsked = words[0] === 'command' && (words[1] === '-v' || words[1] === '-V')
  if (isValue(program) || isAsked) return { program: '', rest: [] }
  const at = programOf(program) === 'find' ? rest.findIndex((word) => STARTS.has(word)) : -1
  return at < 0 ? { program, rest } : programIn(rest.slice(at + 1))
}

/**
 * A text without the gaps in its values, which are no ends of words: with 0 in the place of $((…)), which runs nothing
 * where it only has names, numbers and signs, and with ${NAME:-a b} as one word where only plain words stand in it.
 */
function withoutGaps(text: string): string {
  const sums = within(text, ['$((', '))'], (sum) =>
    [...sum].every((letter) => isLetter(letter) || ' _+-*/%'.includes(letter)) ? '0' : null,
  )
  return within(sums, ['${', '}'], (value) =>
    [...value].every((letter) => isLetter(letter) || ' _:-?=+./,'.includes(letter))
      ? `\${${value.split(' ').join('_')}}`
      : null,
  )
}

/** A text with each piece that stands between two signs as `make` says it, or as it was where that is `null`. */
function within(text: string, [opens, closes]: [string, string], make: (piece: string) => string | null): string {
  const [first = '', ...more] = text.split(opens)
  return more.reduce((all, piece) => {
    const end = piece.indexOf(closes)
    const made = end < 0 ? null : make(piece.slice(0, end))
    return made === null ? all + opens + piece : all + made + piece.slice(end + closes.length)
  }, first)
}

/** What starts a program for each file that find finds. */
const STARTS = new Set(['-exec', '-execdir', '-ok', '-okdir'])

/** Variables by which another program or library runs than the line says, or against another engine. */
const LEADS = new Set([
  ...['PATH', 'BASH_ENV', 'ENV', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'PYTHONPATH', 'PYTHONSTARTUP', 'PYTHONHOME'],
  ...['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'PROMPT_COMMAND'],
])

/** Whether a word sets one of them, but for a PATH that only has folders of the system. */
function isLed(word: string): boolean {
  const at = word.indexOf('=')
  const name = word.slice(0, at)
  if (at < 1 || !LEADS.has(name)) return false
  const folders = word
    .slice(at + 1)
    .split('"')
    .join('')
    .split(':')
  return name !== 'PATH' || !folders.every((folder) => PROGRAMS.has(folder) || folder === '$PATH')
}

/** Folders of the programs of a system. */
const SYSTEM = new Set(['/bin', '/usr/bin', '/sbin', '/usr/sbin'])
const PROGRAMS = new Set([...SYSTEM, '/usr/local/bin', '/usr/local/sbin'])
const isOfSystem = (path: string): boolean => path.startsWith('/') && SYSTEM.has(dirname(path))

/** Words of the shell itself, after which nothing starts. */
const OF_SHELL = new Set([
  ...['for', 'select', 'case', 'esac', 'function', '[[', '((', '{', '}', '(', ')', 'fi', 'done', 'do', 'then', 'else'],
])

/** Commands of docker that run nothing but a container as it was made. */
const DOCKER = new Set([
  ...['ps', 'inspect', 'logs', 'images', 'info', 'version', 'stats', 'top', 'port', 'events', 'wait', 'diff'],
  ...['start', 'stop', 'restart', 'kill', 'pause', 'unpause', 'rename', 'rm', 'rmi'],
])
/** Those that stand after network, volume, image and container. */
const DOCKER_PARTS = new Set(['network', 'volume', 'image', 'container'])
const OF_PARTS = new Set(['ls', 'list', 'connect', 'disconnect', 'prune', ...DOCKER])
/** Parts of docker that may start what a file there says, and the commands of them that only look. */
const DOCKER_RUNS = new Set(['compose', 'config', 'context', 'node', 'secret', 'service', 'stack', 'swarm', 'system'])
const ONLY_LOOKS = new Set([
  ...['df', 'events', 'images', 'info', 'inspect', 'list', 'logs', 'ls', 'port', 'ps', 'services', 'show', 'top'],
])

/** Programs that run what a file says that their words name. */
const BY_FILE = new Set(['awk', 'gawk', 'sed'])

/** Whether the words of a program that is known show all that it runs. */
function isShown(name: string, [first = '', second = '', ...more]: readonly string[]): boolean {
  if (name === 'docker')
    return (
      DOCKER.has(first) ||
      (DOCKER_PARTS.has(first) && OF_PARTS.has(second)) ||
      (DOCKER_RUNS.has(first) && ONLY_LOOKS.has(second))
    )
  if (!BY_FILE.has(name)) return true
  return ![first, second, ...more].some((word) =>
    word.startsWith('--') ? word.startsWith('--fi') : word.startsWith('-') && word.includes('f'),
  )
}

/** Programs, and commands of the shell, that are the same on every computer, so that their names say what they do. */
const KNOWN = new Set([
  ...['[', '[[', ':', 'alias', 'break', 'cd', 'continue', 'declare', 'dirs', 'echo', 'exit', 'export', 'false'],
  ...['getopts', 'hash', 'jobs', 'kill', 'let', 'local', 'mapfile', 'popd', 'printf', 'pushd', 'pwd', 'read'],
  ...['readarray', 'readonly', 'return', 'set', 'shift', 'shopt', 'sleep', 'test', 'times', 'trap', 'true', 'type'],
  ...['typeset', 'ulimit', 'umask', 'unalias', 'unset', 'wait'],
  // Those that start another program do nothing where none follows (`startedBy`).
  ...['command', 'env', 'exec', 'nice', 'time'],
  ...['apt', 'apt-cache', 'apt-get', 'awk', 'base64', 'basename', 'cat', 'chmod', 'chown', 'cksum', 'cmp', 'column'],
  ...['comm', 'cp', 'curl', 'cut', 'date', 'df', 'diff', 'dig', 'dirname', 'dmesg', 'docker', 'dpkg', 'du', 'egrep'],
  ...['expand', 'fgrep', 'file', 'find', 'fold', 'free', 'gawk', 'getent', 'grep', 'groups', 'gunzip', 'gzip', 'head'],
  ...['host', 'hostname', 'hostnamectl', 'id', 'iostat', 'ip', 'join', 'journalctl', 'jq', 'last', 'ln', 'logger'],
  ...['ls', 'lsblk', 'lscpu', 'lsof', 'md5sum', 'mkdir', 'mktemp', 'mv', 'netstat', 'nginx', 'nproc', 'nslookup'],
  ...['od', 'openssl', 'paste', 'pgrep', 'ping', 'pkill', 'printenv', 'ps'],
  ...['pwdx', 'readlink', 'realpath', 'rev', 'rm', 'rmdir', 'sed', 'seq', 'sha1sum', 'sha256sum', 'sha512sum'],
  ...['shasum', 'shuf', 'sort', 'split', 'ss', 'stat', 'strings', 'sync', 'systemctl', 'systemd-analyze', 'tac'],
  ...['tail', 'tar', 'tee', 'timedatectl', 'top', 'touch', 'tr', 'tree', 'truncate', 'ufw', 'uname', 'uniq', 'unzip'],
  ...['uptime', 'vmstat', 'wc'],
  ...['wget', 'which', 'who', 'whoami', 'xz', 'yes', 'zcat', 'zip'],
])

/**
 * The functions that a script defines, each at the start of a line, like go() {. Not one in a text between quotes or in
 * what a command gets, where the same words define nothing and the name would be a program of that computer.
 */
function functionsIn(text: string, calls: readonly Call[]): Set<string> {
  const names = new Set<string>()
  const texts = calls.flatMap(({ words, stdin }) => [...words, stdin])
  for (const line of text.split('\n').map((each) => each.trim())) {
    const isNamed = line.startsWith('function ')
    const [name = '', after] = (isNamed ? line.slice('function '.length).trim() : line).split('()')
    const own = after === undefined && isNamed ? (name.split(' ')[0] ?? '') : name.trim()
    if ((after === undefined && !isNamed) || !isPlain(own) || own.includes('/')) continue
    if (!texts.some((each) => each.includes(line))) names.add(own)
  }
  return names
}

/** Modules that come with Python and start nothing by themselves. */
const OF_PYTHON = new Set([
  ...['argparse', 'base64', 'collections', 'contextlib', 'csv', 'dataclasses', 'datetime', 'decimal', 'email'],
  ...['enum', 'errno', 'fnmatch', 'functools', 'glob', 'gzip', 'hashlib', 'hmac', 'html', 'http', 'io', 'ipaddress'],
  ...['itertools', 'json', 'logging', 'math', 'operator', 'os', 'pathlib', 'platform', 'random', 're', 'secrets'],
  ...['select', 'shutil', 'socket', 'sqlite3', 'ssl', 'statistics', 'string', 'struct', 'sys', 'tempfile'],
  ...['textwrap', 'threading', 'time', 'traceback', 'types', 'typing', 'unicodedata', 'urllib', 'uuid', 'zlib'],
  '__future__',
])
/** What code of Python starts a program with, or loads code by a name that it makes. */
const STARTS_MORE = [
  ...['subprocess', '.system', '.popen', '.execv', '.execl', '.spawn', 'posix_spawn', 'pty', 'runpy', 'importlib'],
  ...['__import__', '__builtins__', 'exec(', 'eval(', 'compile(', 'getattr(', 'ctypes', 'pickle', 'marshal'],
]

function unseenInPython(text: string, host: string): string[] {
  const hidden = new Set<string>()
  const { modules, names, all } = importsIn(text)
  if (!all) hidden.add(`All that the code loads on ${host}`)
  for (const name of modules)
    if (!OF_PYTHON.has(name)) hidden.add(`What the module ${name.slice(0, 60)} runs on ${host}`)
  const more = STARTS_MORE.find((word) => text.includes(word) || names.some((name) => name.startsWith(word)))
  if (more !== undefined) hidden.add(`What the code starts on ${host} with ${more}`)
  return [...hidden]
}

/**
 * The modules that code of Python loads by their names. `names`: what it takes out of one, with a dot before it as if it
 * was called there. `all`: whether each import in it is one of these.
 */
function importsIn(text: string): { modules: Set<string>; names: string[]; all: boolean } {
  const modules = new Set<string>()
  const names: string[] = []
  let count = 0
  const parts = text.split('\n').flatMap((line) => line.split(';').flatMap((part) => part.split(':')))
  for (const part of parts) {
    const [first = '', second = '', third = ''] = part.trim().split(' ').filter(Boolean)
    if (first !== 'import' && !(first === 'from' && third === 'import')) continue
    count++
    const named = first === 'from' ? [second] : part.trim().slice('import'.length).split(',')
    if (first === 'from') names.push(...wordsIn(part, true).map((name) => `.${name}`))
    for (const each of named) modules.add(each.trim().split(' ')[0]?.split('.')[0] ?? '')
  }
  return { modules, names, all: wordsIn(text, true).filter((word) => word === 'import').length === count }
}
