import { DOTTED, endOf, hasOne, lettersOf, nextOf, partsWith, setOf } from './letters.ts'
import { onlyEdits } from './only-edits.ts'
import { ASSIGNMENT, type Call, ownWords, programOf } from './shell.ts'
import { showsWith, UNKNOWN } from './shows-only.ts'

// Whether what a line of sh runs may be something that the line itself brings in from another computer, like curl … | sh,
// or that it makes of letters which nobody can read, like base64 -d | sh. Nobody can read such a thing before it runs, so
// it is asked about each time, while a script that lies here already runs at once in the guard of its task (`Still` of
// policy.ts).
//
// It goes by the programs of the line and by where that goes which they bring, and never by a word that stands somewhere
// in it: "links", "http" and the escape of a colour are in the texts of every other line, and agents were told no for
// these all day. What only goes to the screen, to a program that looks for something in it, or into a file with text that
// nothing in the line names, is not run by it. What it cannot follow to its end counts as run.

/** The program of a call with its words, as the policy reads them: after sudo, timeout and the like. */
type Runs = (words: readonly string[]) => { path: string; args: string[] }

interface Program {
  name: string
  /** The words after its name, as they stand there. */
  given: readonly string[]
  /** The same with `UNKNOWN` for what the shell puts in. */
  args: readonly string[]
}

/** What a program brings: whether it prints it, and into which files it writes it, `null` where nobody can tell which. */
interface Brought {
  prints: boolean
  files: readonly string[] | null
}
const PRINTS: Brought = { prints: true, files: [] }
const WRITES: Brought = { prints: true, files: null }

/** Of these all that they print is from elsewhere. */
const PRINTS_IT = setOf('ssh mosh http https httpie lynx w3m links telnet socat')
/** These write files of which the line does not say all names. */
const WRITES_IT = setOf('sftp ftp lftp aria2c axel rclone certutil bitsadmin uudecode')
/** Of these only some commands bring something in. */
const CLOUD = setOf('aws gsutil gcloud az kubectl oc')
const COPIES = setOf('cp sync exec run scp ssh')
/** The names by which code starts one of them: those that are no word of anything else. */
const NAMED = setOf('curl wget wget2 aria2c ssh scp sftp rsync rclone ncat netcat socat lftp')

const isWritten = (word: string): boolean => !word.includes('$') && !word.includes('`')
const lastPart = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
const isOption = (word: string): boolean => word.startsWith('-') && word !== '-'
const MANY = lettersOf('*?[')

// ---- What a program brings in ----

const HERE = setOf('localhost 127.0.0.1 [::1] 0.0.0.0')
const ENDS_HOST = lettersOf('/?#')
/** The computer of an address, with or without https:// before it. */
function hostOf(address: string): string {
  const scheme = address.indexOf('://')
  const rest = scheme < 0 ? address : address.slice(scheme + 3)
  const all = rest.slice(0, nextOf(rest, ENDS_HOST))
  const host = all.slice(all.lastIndexOf('@') + 1)
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : (host.split(':')[0] ?? '')
}
const isHere = (address: string): boolean => HERE.has(hostOf(address).toLowerCase())

/** The options of curl that take a value. After one that is not here a word counts as an address. */
const CURL = {
  letters: lettersOf('AbcCdDeEFhHKmoPQrtTuUwxXyYz'),
  names: setOf(
    `user-agent cookie cookie-jar continue-at data data-raw data-ascii data-binary data-urlencode dump-header referer
    cert cert-type key key-type cacert capath form form-string header config max-time connect-timeout output output-dir
    range telnet-option upload-file user proxy-user write-out proxy request speed-limit speed-time time-cond retry
    retry-delay retry-max-time limit-rate max-redirs max-filesize interface resolve connect-to unix-socket url json
    oauth2-bearer trace trace-ascii stderr ciphers tls-max pinnedpubkey doh-url preproxy socks5 socks5-hostname socks4
    socks4a noproxy etag-save etag-compare expect100-timeout keepalive-time local-port proto proto-default proto-redir
    parallel-max rate variable create-file-mode libcurl`,
  ),
}
/** With these a request goes elsewhere than its address says, or the line does not say what it does. */
const CURL_TURNS = setOf(
  'proxy preproxy resolve connect-to unix-socket abstract-unix-socket socks5 socks5-hostname socks4 socks4a config',
)
const CURL_FILES = setOf('output cookie-jar dump-header trace trace-ascii stderr etag-save libcurl')
const CURL_LETTERS: Readonly<Record<string, string>> = {
  ...{ o: 'output', O: 'remote-name', c: 'cookie-jar', D: 'dump-header', x: 'proxy', K: 'config', w: 'write-out' },
}

/** The options of curl by their names with their values, and the addresses. */
function curlWords(given: readonly string[]): { options: [string, string][]; addresses: string[] } {
  const options: [string, string][] = []
  const addresses: string[] = []
  for (let n = 0; n < given.length; n++) {
    const word = given[n] ?? ''
    if (word.startsWith('--')) {
      const name = word.slice(2)
      const value = CURL.names.has(name) ? (given[++n] ?? '') : ''
      if (name === 'url') addresses.push(value)
      else options.push([name, value])
    } else if (isOption(word)) {
      for (let at = 1; at < word.length; at++) {
        const letter = word[at] ?? ''
        const takes = CURL.letters.has(letter)
        const value = takes ? word.slice(at + 1) || (given[++n] ?? '') : ''
        options.push([CURL_LETTERS[letter] ?? letter, value])
        if (takes) break
      }
    } else addresses.push(word)
  }
  return { options, addresses }
}

function byCurl({ given }: Program): Brought | null {
  const { options, addresses } = curlWords(given)
  const names = new Set(options.map(([name]) => name))
  const turns = [...CURL_TURNS].some((name) => names.has(name))
  if (!turns && addresses.length > 0 && addresses.every(isHere)) return null
  if (names.has('config') || names.has('remote-name') || names.has('remote-name-all')) return WRITES
  const files = options.flatMap(([name, value]) => (CURL_FILES.has(name) && value !== '-' ? [value] : []))
  const goesToFiles = options.filter(([name, value]) => name === 'output' && value !== '-').length >= addresses.length
  // A header of the answer may be anything, and -w can show it.
  const shows = options.some(
    ([name, value]) => name === 'write-out' && (value.includes('%header') || !isWritten(value)),
  )
  return { prints: !goesToFiles || addresses.length === 0 || shows || names.has('i') || names.has('v'), files }
}

function byWget({ given }: Program): Brought | null {
  if (given.includes('--spider')) return null
  const at = given.findIndex((word) => isOption(word) && !word.startsWith('--') && word.includes('O'))
  const word = given[at] ?? ''
  const file = at < 0 ? '' : word.slice(word.indexOf('O') + 1) || (given[at + 1] ?? '')
  const long = given.find((one) => one.startsWith('--output-document='))
  const into = long === undefined ? file : long.slice(long.indexOf('=') + 1)
  return into === '' ? WRITES : into === '-' ? PRINTS : { prints: false, files: [into] }
}

/** Whether a word of scp and rsync names a file of another computer: with a : before any /. */
const isRemote = (word: string): boolean => {
  const colon = word.indexOf(':')
  const slash = word.indexOf('/')
  return colon >= 0 && (slash < 0 || colon < slash)
}

function byCopy({ given }: Program): Brought | null {
  const words = given.filter((word) => !isOption(word))
  const to = words.at(-1) ?? ''
  // What they send there does not come in, and what stands in a variable nobody knows.
  if (isRemote(to) || (words.every(isWritten) && !words.some(isRemote))) return null
  const files = words.slice(0, -1).map((word) => lastPart(word.slice(word.indexOf(':') + 1)))
  return { prints: false, files: files.every((file) => file !== '') ? [...files, to] : null }
}

function byGit({ given }: Program): Brought | null {
  let at = 0
  while (isOption(given[at] ?? '')) at += given[at] === '-C' || given[at] === '-c' ? 2 : 1
  const [command, ...rest] = given.slice(at)
  if (command === 'archive') return rest.some((word) => word.startsWith('--remote')) ? WRITES : null
  if (command !== 'clone') return null
  // A folder of this computer, like `git clone . copy`, and never what only looks like one.
  const from = rest.find((word) => !isOption(word)) ?? ''
  const isFolder = isWritten(from) && !isRemote(from) && ['.', '/', '~'].some((letter) => from.startsWith(letter))
  return isFolder ? null : WRITES
}

function byNetcat({ given }: Program): Brought | null {
  const letters = given.filter((word) => isOption(word) && !word.startsWith('--')).join('')
  // Only whether something answers there.
  if (letters.includes('z')) return null
  const [host] = given.filter((word) => !isOption(word))
  return host !== undefined && isHere(host) ? null : PRINTS
}

/** What is made of letters that nobody can read. */
function byDecoder({ name, given }: Program): Brought | null {
  const letters = given.filter((word) => isOption(word) && !word.startsWith('--')).join('')
  if (name === 'base64' || name === 'base32') {
    if (!given.includes('--decode') && !letters.includes('d') && !letters.includes('D')) return null
    return given.includes('-o') ? WRITES : PRINTS
  }
  if (name === 'openssl') {
    if (!given.includes('-d') && !given.includes('-a')) return null
    const at = given.indexOf('-out')
    return at < 0 ? PRINTS : { prints: false, files: [given[at + 1] ?? ''] }
  }
  if (!letters.includes('r')) return null
  const [, into] = given.filter((word) => !isOption(word))
  return into === undefined ? PRINTS : { prints: false, files: [into] }
}

const ENGINES = setOf('docker podman nerdctl')
/** A word with which docker asks the engine of another computer, before its command. */
const ENGINE = setOf('-H --host -c --context')
function byEngine({ given }: Program, sets: ReadonlySet<string>): Brought | null {
  const first = given.findIndex((word) => !isOption(word))
  const front = given.slice(0, first < 0 ? given.length : first)
  const isOther = front.some((word) => ENGINE.has(word.split('=')[0] ?? ''))
  return isOther || sets.has('DOCKER_HOST') || sets.has('DOCKER_CONTEXT') ? WRITES : null
}

const DECODERS = setOf('base64 base32 openssl xxd')
function broughtBy(program: Program, sets: ReadonlySet<string>): Brought | null {
  const { name, given } = program
  if (name === 'curl') return byCurl(program)
  if (name === 'wget' || name === 'wget2') return byWget(program)
  if (name === 'scp' || name === 'rsync') return byCopy(program)
  if (name === 'git') return byGit(program)
  if (name === 'nc' || name === 'ncat' || name === 'netcat') return byNetcat(program)
  if (name === 'gh') return given.includes('download') || given.includes('clone') ? WRITES : PRINTS
  if (DECODERS.has(name)) return byDecoder(program)
  if (ENGINES.has(name)) return byEngine(program, sets)
  if (CLOUD.has(name)) return given.some((word) => COPIES.has(word)) ? WRITES : null
  return PRINTS_IT.has(name) ? PRINTS : WRITES_IT.has(name) ? WRITES : null
}

// ---- Where it goes ----

const NOWHERE = setOf('/dev/null /dev/stderr /dev/tty')
/** Files of these kinds are text, pictures or sound: nothing runs them that the line does not give them to by name. */
const ONLY_DATA = setOf(
  'txt log out err csv tsv md html htm png jpg jpeg gif webp ico bmp svg pdf mp4 mov webm mp3 wav m4a jsonl ndjson',
)
/** Words of the shell that shape a line, and programs to which a word is never a command or a file that they run. */
const TAKES_TEXT = setOf(
  `for case select done fi esac } ) do then else if while until : true false [ [[ test export local readonly declare
  typeset unset return exit break continue shift wait sleep kill cd pushd popd mkdir rm rmdir touch ls git gh printf echo
  say pbcopy less more jq tee trap date read mapfile readarray`,
)
/** Programs that get what comes in as the value of a variable. */
const INTO_VALUES = setOf('read mapfile readarray')
const INTERPRETERS = setOf('python python3 node nodejs deno bun ruby perl php tsx ts-node')
const isInterpreter = (name: string): boolean => INTERPRETERS.has(name) || name.startsWith('python3.')
/** What of git puts a change into the files of the project. */
const APPLIES = setOf('apply am')

/** All that a line runs, with what stands in its variables where it says so itself. */
class Line {
  readonly #calls: readonly Call[]
  readonly #programs = new Map<Call, Program | null>()
  /** What gets the output of a call, by a pipe or as a part of a group. */
  readonly #takers = new Map<Call, Call[]>()
  /** What writes the output of a group into files. */
  readonly #ends = new Map<Call, Call[]>()
  /** The variables of the line with the one text that it gives each, `null` for one that may have another. */
  readonly #values = new Map<string, string | null>()

  constructor(calls: readonly Call[], runs: Runs) {
    this.#calls = calls
    const add = (all: Map<Call, Call[]>, from: Call, to: Call) => {
      const its = all.get(from)
      if (its) its.push(to)
      else all.set(from, [to])
    }
    for (const call of calls) {
      for (const word of call.words) {
        const [, name = '', value = ''] = ASSIGNMENT.exec(word) ?? []
        if (name !== '') this.#values.set(name, this.#values.has(name) || !isWritten(value) ? null : value)
      }
      if (call.producer) add(this.#takers, call.producer, call)
      for (const inner of call.fromGroup ?? []) add(this.#takers, inner, call)
      for (const inner of call.group ?? []) add(this.#ends, inner, call)
    }
    // One that is named in another way, like by read or for, may have any text.
    for (const { words } of calls) for (const word of words) if (this.#values.has(word)) this.#values.set(word, null)
    for (const call of calls) this.#programs.set(call, this.#programOf(call, runs))
  }

  /** The names of the variables that it sets. */
  get sets(): ReadonlySet<string> {
    return new Set(this.#values.keys())
  }

  /** A word with the text of each variable in it that the line gives it itself. */
  #filled(word: string): string {
    if (!word.includes('$')) return word
    let text = ''
    for (let at = 0; at < word.length; ) {
      // Many times the same long text would be too much to look through.
      if (text.length > LONGEST) return word
      const dollar = word.indexOf('$', at)
      if (dollar < 0) return text + word.slice(at)
      const isBraced = word[dollar + 1] === '{'
      const from = dollar + (isBraced ? 2 : 1)
      const end = endOf(word, NAMES, from)
      const value = isBraced && word[end] !== '}' ? undefined : this.#values.get(word.slice(from, end))
      const next = isBraced ? end + 1 : end
      text +=
        word.slice(at, dollar) + (typeof value === 'string' ? value : word.slice(dollar, Math.max(next, dollar + 1)))
      at = Math.max(next, dollar + 1)
    }
    return text
  }

  #programOf(call: Call, runs: Runs): Program | null {
    const { path, args } = runs(ownWords(call))
    const first = this.#filled(path)
    if (first === '' ? !call.words.every((word) => ASSIGNMENT.test(word)) : !isWritten(first)) return null
    const given = args.map((word) => (call.literal?.get(word) === true ? word : this.#filled(word)))
    const mark = (word: string, n: number) =>
      call.literal?.get(args[n] ?? '') === true || isWritten(word) ? word : UNKNOWN + word.replaceAll('$', UNKNOWN)
    return { name: first === '' ? '' : programOf(first), given, args: given.map(mark) }
  }

  /** Whether a call only shows or keeps what it gets, and runs none of it. What it prints goes on. */
  #onlyTakes(call: Call): boolean {
    const program = this.#programs.get(call)
    if (!program) return false
    const { name, given, args } = program
    if (name === 'git' && given.some((word) => APPLIES.has(word))) return false
    if (TAKES_TEXT.has(name) || showsWith(name, args)) return true
    if (!isInterpreter(name)) return name === ''
    // A script of its own gets it as data, and code that stands in the line can be read.
    const [first = ''] = given
    const code = given.find((_, n) => given[n - 1] === '-c' || given[n - 1] === '-e')
    return code === undefined ? first !== '' && !isOption(first) && isWritten(first) && first !== '-' : onlyEdits(code)
  }

  /** Whether the value of a variable, or what stands in `$(…)`, may be run somewhere in the line. */
  #mayRunValues(seen: Set<Call>): boolean {
    return this.#calls.some((call) => {
      const program = this.#programs.get(call)
      if (program?.args.every((word) => !word.includes(UNKNOWN))) return false
      return !this.#onlyTakes(call) || this.mayRunOutput(call, seen)
    })
  }

  /** Whether what a call prints may get to run. */
  mayRunOutput(call: Call, seen: Set<Call> = new Set()): boolean {
    if (seen.has(call)) return false
    seen.add(call)
    if (seen.size > MOST) return true
    const program = this.#programs.get(call)
    const tees = program?.name === 'tee' ? program.given.filter((word) => !isOption(word)) : []
    const enders = this.#ends.get(call) ?? []
    const files = [...(call.outputs ?? []), ...tees, ...enders.flatMap(({ outputs = [] }) => outputs)]
    if (files.some((file) => this.mayRunFile(file, call, seen))) return true
    if (call.inside && this.#mayRunValues(seen)) return true
    // What stands in a function goes where something calls it.
    if (isInFunction(call)) return this.#calls.some((one) => one.piped === true && !this.#onlyTakes(one))
    return (this.#takers.get(call) ?? []).some((taker) => {
      const gets = INTO_VALUES.has(this.#programs.get(taker)?.name ?? '')
      return !this.#onlyTakes(taker) || (gets && this.#mayRunValues(seen)) || this.mayRunOutput(taker, seen)
    })
  }

  /** Whether a file that a call writes may be run by the line, or changes what runs there, like a package.json. */
  mayRunFile(file: string, by: Call, seen: Set<Call>): boolean {
    const path = this.#filled(file)
    if (NOWHERE.has(path)) return false
    const name = lastPart(path)
    const dot = name.lastIndexOf('.')
    if (name === '' || !isWritten(name) || hasOne(name, MANY) || dot <= 0) return true
    if (!ONLY_DATA.has(name.slice(dot + 1).toLowerCase())) return true
    return this.#calls.some((call) => {
      const program = this.#programs.get(call)
      if (call === by || !program) return call !== by
      const isNamed = [program.name, ...program.given, ...call.words].some((word) => word.includes(name))
      const isAny = isInterpreter(program.name) || SHELLS.has(program.name)
      if (!isNamed && !(isAny && program.given.some((word) => hasOne(word, MANY)))) return false
      return !this.#onlyTakes(call) || this.mayRunOutput(call, seen)
    })
  }

  /** What each call brings in, or makes of what nobody can read. */
  brought(): { call: Call; brings: Brought }[] {
    return this.#calls.flatMap((call) => {
      const program = this.#programs.get(call)
      const brings = program ? broughtBy(program, this.sets) : null
      return brings ? [{ call, brings }] : []
    })
  }

  /** Whether a program of the line, or code in it, starts one that brings something in, in a way that nobody follows. */
  hidesOne(): boolean {
    const isNamed = (word: string) => NAMED.has(programOf(word.split(' ')[0] ?? ''))
    const isByVariable = this.#calls.some((call) => this.#programs.get(call) === null)
    return this.#calls.some((call) => {
      if ([...call.words, ...(call.inputs ?? [])].some((word) => SOCKETS.some((one) => word.includes(one)))) return true
      const program = this.#programs.get(call)
      // A name in a variable, behind which a program may stand.
      if (isByVariable && call.words.some((word) => isNamed(ASSIGNMENT.exec(word)?.[2] ?? ''))) return true
      if (!program) return call.words.slice(1).some(isNamed)
      const { name, given } = program
      if (STARTS_OTHERS.has(name)) return given.some(isNamed)
      if (POWERSHELLS.has(name)) return given.some((word) => word.toLowerCase().startsWith('-e'))
      const codes = isInterpreter(name) ? [call.stdin, ...given.filter(hasGap)] : this.#written(call)
      return codes.some((code) => code !== '' && namesOne(code) && !onlyEdits(code))
    })
  }

  /** The text that a call writes into a file which may be run, like cat > x.mjs <<'EOF'. */
  #written(call: Call): string[] {
    const isKept = (call.outputs ?? []).some((file) => !ONLY_DATA.has(file.slice(file.lastIndexOf('.') + 1)))
    return isKept && !SHELLS.has(this.#programs.get(call)?.name ?? '') ? [call.stdin] : []
  }
}

const NAMES = lettersOf('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_')
const SHELLS = setOf('sh bash zsh dash ksh . source eval exec')
const POWERSHELLS = setOf('pwsh powershell')
const STARTS_OTHERS = setOf('find parallel watch entr script tmux screen')
const SOCKETS = ['/dev/tcp/', '/dev/udp/']
const hasGap = (word: string): boolean => word.includes(' ') || word.includes('\n')
/** How many calls are followed from one before Vecdo takes it for run, and how long a word with its values may be. */
const MOST = 200
const LONGEST = 10_000

/** Whether code names a program that brings something in. */
const namesOne = (code: string): boolean => partsWith(code, DOTTED).some((word) => NAMED.has(word))

/** Whether a call stands in a function. */
function isInFunction({ part }: Call): boolean {
  for (let at = part ?? null; at; at = at.within) if (at.runs === 'later') return true
  return false
}

/** Whether a letter that a text gives by its number, like \x67 or \147, is one that a command could have. */
const isOfCommand = (code: number): boolean => code >= 0x20 && code < 0x7f
const HEX = lettersOf('0123456789abcdefABCDEF')
const OCTAL = lettersOf('01234567')
/**
 * Whether a text gives letters of a command by their numbers, so that nobody reads them there: not the escape of a colour,
 * like \x1b[0m and \033[0m, nor what is no letter of these.
 */
function hidesLetters(text: string): boolean {
  for (let at = text.indexOf('\\'); at >= 0; at = text.indexOf('\\', at + 1)) {
    const isHex = text[at + 1] === 'x'
    const digits = text.slice(at + (isHex ? 2 : 1), at + (isHex ? 4 : 4))
    const end = endOf(digits, isHex ? HEX : OCTAL)
    if (end < digits.length || digits.length < (isHex ? 2 : 3)) continue
    if (isOfCommand(Number.parseInt(digits, isHex ? 16 : 8))) return true
  }
  return false
}

/**
 * Whether the line may run what it brings in itself. `calls`: all that it runs, also in its scripts. `shown`: those whose
 * words are only looked for or shown (only-shown.ts). `runs`: how the policy finds the program of a call.
 */
export function mayRunWhatComes(calls: readonly Call[], shown: ReadonlySet<Call>, runs: Runs): boolean {
  const line = new Line(calls, runs)
  if (line.hidesOne()) return true
  const hides = (call: Call) =>
    [...call.words, call.stdin].some((text) => text !== '' && hidesLetters(text) && !onlyEdits(text))
  if (calls.some((call) => !shown.has(call) && hides(call))) return true
  const brought = line.brought()
  if (brought.length > MOST) return true
  return brought.some(
    ({ call, brings: { prints, files } }) =>
      files === null ||
      files.some((file) => line.mayRunFile(file, call, new Set())) ||
      (prints && line.mayRunOutput(call)),
  )
}
