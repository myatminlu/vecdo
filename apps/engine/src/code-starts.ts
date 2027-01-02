import { type Piece, PUT_IN, piecesOfPython, piecesOfScript } from './code-pieces.ts'
import { NAME, partsWith } from './letters.ts'
import { onlyReadsAndStarts } from './only-edits.ts'

// Which programs code of JavaScript or Python starts, like git of execFileSync('git', ['show', rev]). The code is taken apart
// as its language reads it, so a text that only stands there, like a line that a test judges, is no command, and it makes no
// difference how the line gives the code: behind -e, in a heredoc or through a pipe.
//
// It goes by the modules that can start one and follows every name that the code gives them. What it cannot follow, like
// one that is handed on or a command that the code only makes when it runs, it tells as that and never as nothing.

/** What code starts. */
export interface Begun {
  /** Each as a line of sh, in which $UNSAID stands for what the code only knows when it runs. */
  lines: string[]
  /** It may start something that nobody can tell from it. */
  isHidden: boolean
  /**
   * Modules that talk to another computer or to a database by themselves, like ssh2 and psycopg2, or to where the system
   * or a browser keeps passwords, like keyring.
   */
  reaches: string[]
  /** All its names and texts, among which are the variables that it gives what it starts. */
  words: string[]
  /** It may run a word or a variable that its line gives it, like eval(process.argv[2]). */
  runsWords: boolean
}

/**
 * How a function gets what it starts: as one line for a shell, as a program and a list of its words, as either of these,
 * as a file of code, or in a way that is not followed here.
 */
type Kind = 'line' | 'words' | 'either' | 'file' | 'other'
/** A module that starts programs, by its functions that do. `rest`: all else that is known of it, where that matters. */
interface Starter {
  of: ReadonlyMap<string, Kind>
  rest?: ReadonlySet<string>
}
/** What a name of the code stands for. */
type Bound = Kind | Starter
type Pieces = readonly Piece[]
interface Place {
  pieces: Pieces
  at: number
}
/** A function of the code itself, and what it calls what it gets. `isRest`: all that come from there on. */
interface Own {
  name: Piece
  takes: readonly { name: string; isRest: boolean }[]
}

const setOf = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/))
const kinds = (all: Partial<Record<Kind, string>>): ReadonlyMap<string, Kind> =>
  new Map(
    Object.entries(all).flatMap(([kind, names]) =>
      [...setOf(names)].map((name): [string, Kind] => [name, kind as Kind]),
    ),
  )
const OF_NODE: Starter = {
  of: kinds({ line: 'exec execSync', words: 'execFile execFileSync spawn spawnSync', file: 'fork' }),
  rest: setOf('ChildProcess'),
}
const OF_PYTHON: ReadonlyMap<string, Starter> = new Map([
  [
    'subprocess',
    {
      of: kinds({ either: 'run call check_call check_output Popen', line: 'getoutput getstatusoutput' }),
      rest: setOf(`PIPE STDOUT DEVNULL CalledProcessError TimeoutExpired SubprocessError CompletedProcess Process
      list2cmdline`),
    },
  ],
  [
    'os',
    {
      of: kinds({
        line: 'system popen',
        other: `execl execle execlp execlpe execv execve execvp execvpe spawnl spawnle spawnlp spawnlpe spawnv spawnve
        spawnvp spawnvpe posix_spawn posix_spawnp startfile`,
      }),
    },
  ],
  ['asyncio', { of: kinds({ line: 'create_subprocess_shell', other: 'create_subprocess_exec' }) }],
])

/** Modules by what they do: they start programs in a way of their own, or they talk to what is elsewhere or closed. */
interface Modules {
  starts: ReadonlySet<string>
  reaches: ReadonlySet<string>
  /** Words of code that gets something from elsewhere, or that makes text of what nobody can read. */
  brings: ReadonlySet<string>
  /** Words of code that reads a file, and of code that gets something from its line. */
  reads: ReadonlySet<string>
  gets: ReadonlySet<string>
  /** Words without which no code starts anything. */
  names: ReadonlySet<string>
}
const OF_SCRIPT: Modules = {
  starts: setOf(`execa zx cross-spawn node-pty shelljs tinyexec nano-spawn open repl cluster inspector bun bun:ffi ffi
    ffi-napi koffi`),
  reaches: setOf(`ssh2 node-ssh ssh2-sftp-client ssh2-promise simple-ssh node-scp pg pg-promise postgres mysql mysql2
    mariadb mongodb mongoose redis ioredis bull bullmq mssql tedious oracledb cassandra-driver neo4j-driver amqplib
    kafkajs @prisma/client typeorm sequelize knex @aws-sdk aws-sdk @azure @google-cloud googleapis google-auth-library
    firebase-admin @supabase dockerode @kubernetes @octokit octokit simple-git isomorphic-git nodemailer resend stripe
    twilio keytar keychain @napi-rs/keyring`),
  brings: setOf(`fetch WebSocket http https http2 net tls node:http node:https node:http2 node:net node:tls undici axios
    got node-fetch ws atob base64 base64url hex stdin`),
  reads: setOf('readFile readFileSync'),
  gets: setOf('argv env'),
  names: setOf('child_process process Bun Deno globalThis global require import eval Function constructor'),
}
const OF_PY: Modules = {
  starts: setOf(`pexpect ptyprocess sh plumbum invoke pty runpy ctypes cffi webbrowser builtins pip venv ensurepip
    distutils commands popen2 IPython code codeop pdb bdb timeit profile cProfile trace doctest`),
  reaches:
    setOf(`paramiko fabric asyncssh netmiko spur telnetlib ftplib smtplib psycopg2 psycopg pymysql MySQLdb mysqlclient
    mysql pymongo motor redis celery pika kafka sqlalchemy asyncpg aiomysql pymssql pyodbc cx_Oracle oracledb
    clickhouse_connect clickhouse_driver boto3 botocore aiobotocore azure google.cloud googleapiclient firebase_admin
    supabase docker kubernetes git pygit2 dulwich github gitlab stripe twilio keyring secretstorage keychain
    browser_cookie3 pycookiecheat`),
  brings:
    setOf(`urllib requests httpx aiohttp socket http codecs b64decode b32decode b16decode a85decode b85decode fromhex
    unhexlify decompress stdin input`),
  reads: setOf('open read_text'),
  gets: setOf('argv environ getenv'),
  names: setOf('import __import__ import_module os subprocess eval exec compile getattr globals modules'),
}

/** More starts than that nobody looks at, and no more functions or texts in one another than this. */
const MOST = 100
const DEEPEST = 3
/** What stands for a value that only the code knows: a variable that no line sets. And for more words, or none. */
const UNSAID = '"$UNSAID"'
const MORE = '$UNSAID'
const COMMA: Piece = { kind: 'sign', text: ',' }
const UNKNOWN: Piece = { kind: 'other', text: '' }

const isSign = (piece: Piece | undefined, sign: string): boolean => piece?.kind === 'sign' && piece.text === sign
const isName = (piece: Piece | undefined, name?: string): boolean =>
  piece?.kind === 'name' && (name === undefined || piece.text === name)
const CLOSES: ReadonlyMap<string, string> = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
])
const ENDS = setOf(') ] }')

/** Of another thing, like pattern.exec( … ), but not in a list, like ...spawn. */
const isOfAnother = (pieces: Pieces, at: number): boolean => isSign(pieces[at - 1], '.') && !isSign(pieces[at - 2], '.')
/** Whether a name only says what something in an object is called, like spawn of { spawn: fake }. */
const isKey = (pieces: Pieces, at: number): boolean =>
  isSign(pieces[at + 1], ':') && (isSign(pieces[at - 1], '{') || isSign(pieces[at - 1], ','))

/** Where the bracket closes that opens at a place, which is the end of the code where it does not. */
function closeOf(pieces: Pieces, open: number): number {
  let depth = 0
  for (let at = open; at < pieces.length; at++) {
    const { kind, text } = pieces[at] as Piece
    if (kind !== 'sign') continue
    if (CLOSES.has(text)) depth++
    else if (ENDS.has(text) && --depth === 0) return at
  }
  return pieces.length
}

/** Pieces between one sign and the next, but for those in brackets. */
function partedBy(pieces: Pieces, sign: string): Piece[][] {
  const parts: Piece[][] = [[]]
  let depth = 0
  for (const piece of pieces) {
    if (piece.kind === 'sign' && CLOSES.has(piece.text)) depth++
    else if (piece.kind === 'sign' && ENDS.has(piece.text)) depth--
    if (depth === 0 && isSign(piece, sign)) parts.push([])
    else parts.at(-1)?.push(piece)
  }
  return parts
}
const inList = (pieces: Pieces): Piece[][] => partedBy(pieces, ',').filter((each) => each.length > 0)
/** What a call gets besides its program and the words of that, like cwd=x and { cwd: x }. */
const optionsOf = (rest: readonly Pieces[]): readonly Pieces[] =>
  rest.flatMap((each) => (isSign(each[0], '{') ? inList(within(each) ?? []) : [each]))
/** Shells that read a line as Vecdo does, by the names that code gives them. */
const ARE_SHELLS = setOf(`sh bash dash zsh /bin/sh /bin/bash /bin/dash /bin/zsh /usr/bin/sh /usr/bin/bash /usr/bin/dash
  /usr/bin/zsh`)
const YES_OR_NO = setOf('true false undefined null True False None')
/** Whether a value says only whether a shell gets the line, and not which one: yes or no, or two things compared. */
const isWhether = (value: Pieces): boolean =>
  value.length === 1
    ? value[0]?.kind === 'name' && YES_OR_NO.has(value[0].text)
    : value.some((piece, at) => isSign(piece, '=') && ['=', '!'].some((sign) => isSign(value[at - 1], sign))) &&
      !value.some((piece) => ['?', '|', '&', '('].some((sign) => isSign(piece, sign)))
/** Whether code hands on options that stand elsewhere, as in run(words, **more), so that any may be among them. */
const handsOnOptions = (pieces: Pieces): boolean =>
  pieces.some(
    (piece, at) =>
      isSign(piece, '*') && isSign(pieces[at + 1], '*') && ['(', ','].some((sign) => isSign(pieces[at - 1], sign)),
  )
/** What stands in brackets, where that is all there is, as in ['show', rev]. */
const within = (pieces: Pieces): Pieces | null =>
  pieces[0]?.kind === 'sign' && CLOSES.has(pieces[0].text) && closeOf(pieces, 0) === pieces.length - 1
    ? pieces.slice(1, -1)
    : null

const PLAIN = new Set('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_./:=@%+,-')
export const isPlain = (text: string): boolean => [...text].every((letter) => PLAIN.has(letter))
/** A word of a shell that is this text. */
const quoted = (text: string): string =>
  text === ''
    ? "''"
    : text
        .split(PUT_IN)
        .map((part) => (isPlain(part) ? part : `'${part.split("'").join(`'\\''`)}'`))
        .join(UNSAID)

/** The code of one language, and what it starts. */
abstract class Code {
  protected readonly found: Begun = { lines: [], isHidden: false, reaches: [], words: [], runsWords: false }
  protected readonly parts: readonly Pieces[]
  /** Where each name stands by itself: not as what something of another thing is called. */
  protected readonly places = new Map<string, Place[]>()
  /** What each name stands for that the code gives one of these functions or modules. */
  protected readonly bound = new Map<string, Bound>()
  /** The pieces that give a name, and no use of it. */
  protected readonly gives = new Set<Piece>()
  protected readonly depth: number
  readonly #modules: Modules
  /** The names of what belongs to other things, like run of self.run, but not of subprocess.run. */
  readonly #ofOthers = new Set<string>()
  #owns: readonly Own[] = []
  #looked = 0
  /** What it starts may get something from it to read, and may work in another folder than the line. */
  #isFed = false
  #moves = false

  constructor(parts: readonly Pieces[], depth: number, modules: Modules) {
    this.parts = parts
    this.depth = depth
    this.#modules = modules
    for (const pieces of parts)
      for (const [at, { kind, text }] of pieces.entries()) {
        if (kind !== 'name' && kind !== 'text') continue
        this.found.words.push(text)
        if (kind === 'text') continue
        if (FEEDS.has(text) && !isOfItself(pieces, at)) this.#isFed = true
        if (text === 'chdir') this.#moves = true
        if (isOfAnother(pieces, at) || isKey(pieces, at)) continue
        const places = this.places.get(text)
        if (places) places.push({ pieces, at })
        else this.places.set(text, [{ pieces, at }])
      }
  }

  begun(): Begun {
    this.loads()
    this.#owns = this.owns()
    for (const { name } of this.#owns) this.gives.add(name)
    for (const pieces of this.parts)
      for (const [at, { kind, text }] of pieces.entries()) {
        const of = pieces[at - 2]
        if (
          kind === 'name' &&
          isOfAnother(pieces, at) &&
          !(isName(of) && typeof this.bound.get(of?.text ?? '') === 'object')
        )
          this.#ofOthers.add(text)
      }
    this.#uses()
    this.others()
    return this.found
  }

  /** Finds what the code loads, and the names that it gives that. */
  protected abstract loads(): void
  /** The functions that the code makes itself and gives a name. */
  protected abstract owns(): Own[]
  /** What else runs something, without one of these names. */
  protected abstract others(): void
  /** The program and its words, each for a shell, `null` where nobody can tell the program. */
  protected abstract wordsOf(first: Pieces, rest: readonly Pieces[]): string[] | null
  /** Takes other code apart that this one runs. */
  protected abstract inner(code: string): Begun | null
  /** Whether the code gives a name its value there, and never another one, as in const a = … */
  protected abstract isGiven(place: Place): boolean
  /** Whether a statement may end before this piece. */
  protected abstract endsBefore(piece: Piece | undefined): boolean

  protected hide(): void {
    this.found.isHidden = true
  }

  /** Whether one more place may be looked at: where there are too many, nobody can tell all that the code starts. */
  protected looks(): boolean {
    if (++this.#looked > MOST) this.hide()
    return !this.found.isHidden
  }

  protected takes(module: string): void {
    // Only what the package says of itself.
    if (module.endsWith('.json')) return
    const [scope = '', name = ''] = module.split('/')
    const [first = '', second = ''] = scope.split('.')
    // Of mysql2/promise the first part, of google.cloud.storage the first two, and of @prisma/client all of it.
    const names = [scope, `${scope}/${name}`, first, `${first}.${second}`]
    if (names.some((each) => this.#modules.starts.has(each))) this.hide()
    if (names.some((each) => this.#modules.reaches.has(each))) this.found.reaches.push(module)
  }

  protected bind(name: Piece, what: Bound): void {
    const before = this.bound.get(name.text)
    if (before !== undefined && before !== what) this.hide()
    this.gives.add(name)
    this.bound.set(name.text, what)
  }

  /** Every place at which the code uses such a name. */
  #uses(): void {
    for (const [name, what] of this.bound)
      for (const { pieces, at } of this.places.get(name) ?? []) {
        if (this.gives.has(pieces[at] as Piece)) continue
        if (typeof what === 'string') {
          this.#called(pieces, at + 1, what)
          continue
        }
        const dot = isSign(pieces[at + 1], '?') ? at + 2 : at + 1
        // Handed on as a whole, or asked for one by a name that the code makes.
        if (!isSign(pieces[dot], '.') || !isName(pieces[dot + 1])) this.hide()
        else this.use(pieces, dot + 1, what)
      }
  }

  /** A name after the dot of such a module. */
  protected use(pieces: Pieces, at: number, { of, rest }: Starter): void {
    const name = pieces[at]?.text ?? ''
    const kind = of.get(name)
    if (kind) this.#called(pieces, at + 1, kind)
    // By which one may get the others as well, like cp.default and os.__dict__.
    else if (name.startsWith('__') || rest?.has(name) === false) this.hide()
  }

  /** What stands behind the name of such a function: what it starts is known only where it is called there. */
  #called(pieces: Pieces, at: number, kind: Kind): void {
    const isLookedAt = isSign(pieces[at], '(') && this.looks()
    const lines = isLookedAt ? this.#linesOf(pieces.slice(at + 1, closeOf(pieces, at)), kind, 0) : null
    if (lines === null || this.found.lines.length + lines.length > MOST) this.hide()
    else this.found.lines.push(...lines)
  }

  #linesOf(between: Pieces, kind: Kind, depth: number): string[] | null {
    const [first = [], ...rest] = inList(between)
    const line = kind === 'line' || kind === 'either' ? this.lineOf(first) : null
    const words = line === null ? this.#byWords(first, rest, kind) : [line]
    // Where the code itself does not say it, what it calls its own function with may.
    if (words === null || words.some((word) => word === MORE || (line !== null && word.includes(MORE)))) {
      const called = depth < DEEPEST ? this.#asCalled(between, kind, depth) : null
      if (called !== null) return called
    }
    if (words === null) return null
    const hasShell = rest.some((each) => each.some((piece) => isName(piece, 'shell')))
    if (!this.#isByItself(rest, hasShell)) return null
    // With a shell the words are one line for it, so what stands in them is read once more.
    const ways = [words.join(' '), ...(hasShell && line === null ? [words.map(textOfWord).join(' ')] : [])]
    // A program that reads what comes in, like a shell, may run that.
    const fed = this.#isFed
      ? ways.map((way) => `cat ${UNSAID} | ${line === null ? way : `sh -c ${quoted(way)}`}`)
      : ways
    return this.#foldersOf(rest).flatMap((folder) => fed.map((way) => folder + way))
  }

  #byWords(first: Pieces, rest: readonly Pieces[], kind: Kind): string[] | null {
    if (kind === 'words' || kind === 'either') return this.wordsOf(first, rest)
    const file = kind === 'file' ? this.textOf(first) : PUT_IN
    return file === '' || file.startsWith(PUT_IN) ? null : ['node', quoted(file)]
  }

  /**
   * Whether the program is the one that its words name: with executable='/bin/x' another one gets these words, and with
   * { shell: '/bin/x' } another one than a shell gets the line.
   */
  #isByItself(rest: readonly Pieces[], hasShell: boolean): boolean {
    if (this.namesProgram(rest)) return false
    return optionsOf(rest).every((option) => {
      const [name] = option
      const isProgram = isName(name, 'executable')
      // { shell } alone is that of the code.
      const value = this.valueOf(option.length === 1 ? option : option.slice(2))
      if (!isProgram && (!isName(name, 'shell') || this.#saysWhether(value))) return true
      const [only, ...more] = value
      return (hasShell || !isProgram) && more.length === 0 && only?.kind === 'text' && ARE_SHELLS.has(only.text)
    })
  }

  /** The same of a value, also by a name that the code gives it once and uses only there. */
  #saysWhether(value: Pieces): boolean {
    if (isWhether(value)) return true
    const places = value.length === 1 && value[0]?.kind === 'name' ? (this.places.get(value[0].text) ?? []) : []
    const [given] = places
    if (places.length !== 2 || !given || !isSign(given.pieces[given.at + 1], '=') || !this.isGiven(given)) return false
    const [only, next] = given.pieces.slice(given.at + 2)
    return only !== undefined && isWhether([only]) && this.endsBefore(next)
  }

  /** Whether one of the words behind the first of a call is the program by its place alone. */
  protected namesProgram(_rest: readonly Pieces[]): boolean {
    return false
  }

  /** How it goes to where it works: nowhere, as its words say, or either where they may only say so when they run. */
  #foldersOf(rest: readonly Pieces[]): string[] {
    const options = optionsOf(rest)
    const folder = options.find(([name]) => isName(name, 'cwd'))
    if (folder) return [`cd ${quoted(this.textOf(folder.slice(2)) || PUT_IN)} && `]
    const mayHave = options.some((each) => each.length === 1 || isSign(each[0], '.') || isSign(each[0], '*'))
    return mayHave || this.#moves ? ['', `cd ${UNSAID} && `] : ['']
  }

  /**
   * The same for each place at which the code calls a function of its own that hands on what it gets, like g('show', rev)
   * of g = lambda *a: run(['git', *a]). `null` where there is none, or where nobody can tell all of them.
   */
  #asCalled(between: Pieces, kind: Kind, depth: number): string[] | null {
    const names = new Set(between.flatMap((piece, at) => (isValue(between, at) ? [piece.text] : [])))
    const owns = this.#owns.filter(({ takes }) => takes.some(({ name }) => names.has(name)))
    if (owns.length === 0) return null
    const lines: string[] = []
    for (const own of owns) {
      if (this.#ofOthers.has(own.name.text)) return null
      for (const { pieces, at } of this.places.get(own.name.text) ?? []) {
        if (this.gives.has(pieces[at] as Piece)) continue
        // Handed on itself, as in map(g, all).
        if (!isSign(pieces[at + 1], '(') || !this.looks()) return null
        const given = inList(pieces.slice(at + 2, closeOf(pieces, at + 1)))
        const found = this.#linesOf(filled(between, own, given), kind, depth + 1)
        if (found === null) return null
        lines.push(...found)
      }
    }
    return lines
  }

  /** The line that a text gives, `null` where its program stands nowhere. */
  protected lineOf(pieces: Pieces): string | null {
    const text = this.textOf(pieces)
    return text === '' || text.trimStart().startsWith(PUT_IN) ? null : text.split(PUT_IN).join(MORE)
  }

  /** A text as the code gives it, with `PUT_IN` for each part of it that stands nowhere. */
  protected textOf(given: Pieces, depth = 0): string {
    const pieces = this.valueOf(given)
    // Texts that stand side by side are one in Python.
    if (pieces.every(({ kind }) => kind === 'text')) return pieces.map(({ text }) => text).join('')
    if (depth > DEEPEST) return PUT_IN
    const inner = isSign(pieces[0], '(') ? within(pieces) : null
    if (inner) return this.textOf(inner, depth + 1)
    const parts = partedBy(pieces, '+')
    return parts.length > 1 ? parts.map((part) => this.textOf(part, depth + 1)).join('') : PUT_IN
  }

  /** A text or a list in the place of a name that the code gives it and then uses only once. */
  protected valueOf(pieces: Pieces): Pieces {
    const [only, ...more] = pieces
    const places = more.length === 0 && only?.kind === 'name' ? (this.places.get(only.text) ?? []) : []
    const [given] = places
    if (places.length !== 2 || !given || !isSign(given.pieces[given.at + 1], '=') || !this.isGiven(given)) return pieces
    const from = given.at + 2
    const isList = isSign(given.pieces[from], '[')
    const to = isList ? closeOf(given.pieces, from) : from
    const isKnown = (isList || given.pieces[from]?.kind === 'text') && this.endsBefore(given.pieces[to + 1])
    return isKnown ? given.pieces.slice(from, to + 1) : pieces
  }

  /** The words of a list, like ['show', rev], where the code gives one, also of ['show'] + names. */
  protected listOf(pieces: Pieces): string[] {
    return partedBy(pieces, '+').flatMap((part) => {
      const list = this.valueOf(part)
      const inner = isSign(list[0], '{') ? null : within(list)
      if (inner === null) return [MORE]
      return inList(inner).map((each) =>
        isSign(each[0], '.') || isSign(each[0], '*') ? MORE : quoted(this.textOf(each)),
      )
    })
  }

  /**
   * What eval( … ) and the like run. What stands there is read as code too. What does not is a file of the project that
   * the code reads or loads, or one of the texts that it has itself, which are all read as code where it reads no file.
   */
  protected runsText(pieces: Pieces, open: number): void {
    if (!this.looks()) return
    const between = pieces.slice(open + 1, closeOf(pieces, open))
    const texts = inList(between).map((each) => this.textOf(each))
    for (const text of texts) if (!this.#runs(text.split(PUT_IN).join('UNSAID'))) this.hide()
    if (!texts.some((text) => text.includes(PUT_IN))) return
    const { brings, reads, gets, names } = this.#modules
    const all = this.parts.flat()
    const read = all.filter((_, at) => reads.has(all[at - 2]?.text ?? '') && isSign(all[at - 1], '('))
    // readFileSync(0) and open('/dev/stdin') read what comes in.
    const isInput = read.some(({ kind, text }) => kind === 'other' || text.startsWith('/dev/'))
    const isMade = between.some(({ text }) => MAKES.has(text))
    // By its first part too, like urllib of __import__('urllib.request').
    const isBrought = all.some(({ text }) => brings.has(text) || brings.has(text.split('.', 1)[0] ?? ''))
    if (isInput || isMade || isBrought) this.hide()
    this.found.runsWords ||= all.some(({ text }) => gets.has(text))
    if (read.length > 0) return
    for (const { kind, text } of all)
      if (kind === 'text' && !this.#runs(text) && partsWith(text, NAME).some((word) => names.has(word))) this.hide()
  }

  /** Takes a text apart as code and adds what that starts: `false` where it cannot be read as that. */
  #runs(text: string): boolean {
    if (!this.looks()) return true
    const begun = this.depth < DEEPEST ? this.inner(text) : null
    if (begun?.isHidden) this.hide()
    this.found.lines.push(...(begun?.lines ?? []))
    this.found.reaches.push(...(begun?.reaches ?? []))
    this.found.runsWords ||= begun?.runsWords === true
    return begun !== null
  }
}

/** What makes a text of numbers. */
const MAKES = setOf('fromCharCode fromCodePoint chr')

/** With these a program may get something to read from the code. */
const FEEDS = setOf('input stdin stdio communicate')
/** What the code itself reads, like process.stdin. */
const isOfItself = (pieces: Pieces, at: number): boolean =>
  isSign(pieces[at - 1], '.') && (isName(pieces[at - 2], 'process') || isName(pieces[at - 2], 'sys'))
/** Whether a name stands there for what it has. */
const isValue = (pieces: Pieces, at: number): boolean =>
  isName(pieces[at]) && !isOfAnother(pieces, at) && !isKey(pieces, at)
/** check=True, by which Python gives a function something by its name. */
const isNamed = (pieces: Pieces): boolean => isName(pieces[0]) && isSign(pieces[1], '=') && !isSign(pieces[2], '=')

/** What a function of the code starts, with what it gets at one place instead of its own names for that. */
function filled(between: Pieces, { takes }: Own, given: readonly Pieces[]): Piece[] {
  const made: Piece[] = []
  const all = given.filter((each) => !isNamed(each))
  for (const [at, piece] of between.entries()) {
    const n = isValue(between, at) ? takes.findIndex(({ name }) => name === piece.text) : -1
    if (n < 0) {
      made.push(piece)
      continue
    }
    const isRest = takes[n]?.isRest === true
    const byName = given.find((each) => isNamed(each) && isName(each[0], piece.text))?.slice(2)
    const mine = byName ? [byName] : isRest ? all.slice(n) : all.slice(n, n + 1)
    const inner = mine.flatMap((each, i) => (i > 0 ? [COMMA, ...each] : each))
    // *a and ...a put the words of a list among others.
    const isSpread = isSign(made.at(-1), '*') || (isSign(made.at(-1), '.') && isSign(made.at(-2), '.'))
    const words = !isSpread ? null : isRest ? inner : within(inner)
    if (words) {
      while (isSign(made.at(-1), '*') || isSign(made.at(-1), '.')) made.pop()
      made.push(...words)
    } else if (isRest) made.push({ kind: 'sign', text: '[' }, ...inner, { kind: 'sign', text: ']' })
    else made.push(...(inner.length > 0 ? inner : [UNKNOWN]))
  }
  return made
}

/** A word of `quoted` as a shell reads it. */
const textOfWord = (word: string): string =>
  word
    .split(UNSAID)
    .map((part) => (part.startsWith("'") && part.endsWith("'") ? part.slice(1, -1).split(`'\\''`).join("'") : part))
    .join(MORE)

/** What gives a module in JavaScript, by its name in brackets, and the one that starts programs. */
const LOADS = setOf('require import getBuiltinModule')
const STARTER = 'child_process'
/** What only looks for a text or keeps it, like names.includes('child_process'). */
const KEEPS_TEXT =
  setOf(`includes indexOf lastIndexOf startsWith endsWith split has get add set push concat join replace
  replaceAll test match equal strictEqual deepEqual toBe toEqual toContain log error warn`)
/** A text that stands there to its last letter. */
const isWhole = (piece: Piece | undefined): boolean => piece?.kind === 'text' && !piece.text.includes(PUT_IN)
const withoutNode = (module: string): string => (module.startsWith('node:') ? module.slice('node:'.length) : module)
/** Whether a word is the name of that module, which code may get from its line, like require(process.argv[1]). */
export const isStarter = (word: string): boolean => withoutNode(word) === STARTER
/** Whether a name that the code makes may be that of this module, like 'child_' + rest. */
function mayBecome(made: string, module: string): boolean {
  const parts = made.split(PUT_IN)
  const [first = ''] = parts
  return parts.some((part) => part !== '') && module.startsWith(first) && module.endsWith(parts.at(-1) ?? '')
}
/** Before a list, and not before the name of something in another thing. */
const BEFORE_LIST = setOf('return of in await case default yield typeof else')
/** What starts a program without a module. */
const WITHOUT_MODULE: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['Bun', setOf('spawn spawnSync $')],
  ['Deno', setOf('Command run dlopen')],
  ['process', setOf('binding _linkedBinding dlopen execve')],
  ['globalThis', new Set([STARTER])],
  ['global', new Set([STARTER])],
])
/** What runs a text as code: of the language itself, and of its module vm. */
const RUNS_TEXT = setOf('eval Function _compile compileFunction runInContext runInNewContext runInThisContext Script')
const AFTER_STATEMENT = setOf('; , ) }')
/** Before a name that gets a value and is no part of another thing. */
const BEFORE_NAME = setOf('; , { } )')

class Script extends Code {
  /** The name of the module that starts programs stands there as a text that loads nothing by itself. */
  #isNamed = false

  constructor(parts: readonly Pieces[], depth: number) {
    super(parts, depth, OF_SCRIPT)
  }

  protected inner(code: string): Begun | null {
    return begunByScript(code, this.depth + 1)
  }

  protected loads(): void {
    // Code behind -e has the modules of node by their names, without loading them.
    this.bound.set(STARTER, OF_NODE)
    for (const pieces of this.parts)
      for (const [at, { kind, text }] of pieces.entries())
        if (kind === 'text') this.#load(pieces, at, withoutNode(text))
    for (const pieces of this.parts)
      for (const [at, { kind, text }] of pieces.entries()) {
        if (kind !== 'name' || !LOADS.has(text)) continue
        const next = pieces[at + 1]
        // Handed on itself, as in const load = require.
        if (this.#isNamed && text !== 'import' && !isSign(next, '(') && !isSign(next, '.')) this.hide()
        if (!isSign(next, '(') || (isWhole(pieces[at + 2]) && isSign(pieces[at + 3], ')'))) continue
        // By a name that the code makes: that of a file of the project, or the one that stands there elsewhere.
        if (!this.looks()) return
        const made = this.textOf(pieces.slice(at + 2, closeOf(pieces, at + 1)))
        if (this.#isNamed || [STARTER, `node:${STARTER}`].some((name) => mayBecome(made, name))) this.hide()
      }
    for (const [name, places] of this.places) if (this.bound.has(name)) for (const place of places) this.#alias(place)
  }

  #load(pieces: Pieces, at: number, module: string): void {
    const before = pieces[at - 1]
    const by = pieces[at - 2]
    const isFrom = isName(before, 'from') || isName(before, 'import')
    const isCall = isSign(before, '(') && by?.kind === 'name' && LOADS.has(by.text)
    if (isFrom || isCall) this.takes(module)
    if (module.startsWith('data:')) this.#address(pieces, at, module)
    if (module !== STARTER) return
    if (!isFrom && !isCall) {
      this.#isNamed = true
      // By another name for require, like that of createRequire( … ), or as part of a thing that has it.
      const keeps = isName(by) && isSign(pieces[at - 3], '.') && KEEPS_TEXT.has(by?.text ?? '')
      if (isSign(before, '(') && by !== undefined && !keeps) this.hide()
      const isOfThing = isSign(by, ')') || isSign(by, ']') || (isName(by) && !BEFORE_LIST.has(by?.text ?? ''))
      if (isSign(before, '[') && isOfThing) this.hide()
      return
    }
    if (!this.looks()) return
    const start = isFrom ? pieces.findLastIndex((piece, n) => n < at && isName(piece, 'import')) : -1
    const isFollowed = isCall
      ? this.#given(pieces, at)
      : start >= 0 && this.#bindAll(pieces.slice(start + 1, Math.max(start + 1, at - 1)))
    if (!isFollowed) this.hide()
  }

  /** Code that stands in an address itself, like 'data:text/javascript,' + encodeURIComponent('export default 1'). */
  #address(pieces: Pieces, at: number, address: string): void {
    const begin = address.slice(0, address.indexOf(',') + 1)
    if (!begin.includes('script')) return
    const isMade = isSign(pieces[at + 1], '+') && isName(pieces[at + 2], 'encodeURIComponent')
    const isAll = isMade && isSign(pieces[at + 3], '(') && !isSign(pieces[closeOf(pieces, at + 3) + 1], '+')
    if (begin === address && !begin.includes('base64') && isAll) this.runsText(pieces, at + 3)
    else this.hide()
  }

  /** What require('child_process') or import(…) of it is given to. */
  #given(pieces: Pieces, at: number): boolean {
    if (!isSign(pieces[at + 1], ')')) return false
    let first = at - 2
    while (isSign(pieces[first - 1], '.') && isName(pieces[first - 2])) first -= 2
    let last = at + 1
    if (isName(pieces[first - 1], 'await')) first--
    if (isSign(pieces[first - 1], '(') && isSign(pieces[last + 1], ')')) {
      first--
      last++
    }
    if (isSign(pieces[last + 1], '.')) {
      const name = pieces[last + 2]
      if (isName(name, 'then')) return this.#inThen(pieces, last + 3)
      this.use(pieces, last + 2, OF_NODE)
      return name?.kind === 'name'
    }
    // const { spawn } = require( … ), also behind another one in the same const.
    const to = first - 1
    if (!isSign(pieces[to], '=')) return false
    let from = to - 1
    if (isSign(pieces[from], '}')) while (from > 0 && !isSign(pieces[from], '{')) from--
    const before = pieces[from - 1]
    const isWhole = before === undefined || before.kind === 'name' || BEFORE_NAME.has(before.text)
    return isWhole && this.#bindAll(pieces.slice(from, to))
  }

  /** .then(({ execSync }) => …) and .then((all) => …) */
  #inThen(pieces: Pieces, at: number): boolean {
    if (!isSign(pieces[at], '(')) return false
    const from = isName(pieces[at + 1], 'async') ? at + 2 : at + 1
    const isIn = isSign(pieces[from], '(')
    const to = isIn ? closeOf(pieces, from) : from + 1
    return isSign(pieces[isIn ? to + 1 : to], '=') && this.#bindAll(pieces.slice(isIn ? from + 1 : from, to))
  }

  /** The names that a clause like cp, { execSync as run } or * as cp gives: `false` where it is another thing. */
  #bindAll(pieces: Pieces): boolean {
    return partedBy(pieces, ',').every((each) => {
      const [first, second, third] = each
      if (each.length === 0 || isName(first, 'type')) return true
      const names = isSign(first, '{') ? within(each) : null
      if (names) return partedBy(names, ',').every((one) => this.#bindOne(one))
      const name = isSign(first, '*') && isName(second, 'as') ? third : each.length === 1 ? first : undefined
      if (name?.kind !== 'name') return false
      this.bind(name, OF_NODE)
      return true
    })
  }

  #bindOne(one: Pieces): boolean {
    const [first, by, second] = one
    if (one.length === 0 || isName(first, 'type')) return true
    const isOther = one.length === 3 && (isName(by, 'as') || isSign(by, ':'))
    const name = isOther ? second : first
    if (first?.kind !== 'name' || name?.kind !== 'name' || (one.length !== 1 && !isOther)) return false
    this.gives.add(first)
    const kind = first.text === 'default' ? OF_NODE : OF_NODE.of.get(first.text)
    if (kind) this.bind(name, kind)
    return kind !== undefined || OF_NODE.rest?.has(first.text) === true
  }

  /** const run = promisify(execFile) and promisify(cp.execFile) */
  #alias({ pieces, at }: Place): void {
    const what = this.bound.get(pieces[at]?.text ?? '')
    const last = typeof what === 'object' && isSign(pieces[at + 1], '.') ? at + 2 : at
    const kind = typeof what === 'object' ? what.of.get(pieces[last]?.text ?? '') : what
    if (!kind || !isSign(pieces[at - 1], '(') || !isSign(pieces[last + 1], ')')) return
    if (!isName(pieces[at - 2], 'promisify')) return
    const first = isSign(pieces[at - 3], '.') ? at - 4 : at - 2
    const name = pieces[first - 2]
    if (!isSign(pieces[first - 1], '=') || name?.kind !== 'name' || !isName(pieces[first - 3], 'const')) return
    this.gives.add(pieces[at] as Piece)
    this.bind(name, kind)
  }

  /** function f(a) { … }, f = (...a) => … and f = a => … */
  protected owns(): Own[] {
    const owns: Own[] = []
    const add = (name: Piece | undefined, takes: Pieces) => {
      const named = partedBy(takes, ',').map((each) => {
        const isRest = isSign(each[0], '.')
        return { name: (isRest ? each[3] : each[0])?.text ?? '', isRest }
      })
      if (name?.kind === 'name') owns.push({ name, takes: named })
    }
    for (const pieces of this.parts)
      for (const [at, piece] of pieces.entries()) {
        if (isName(piece, 'function') && isName(pieces[at + 1]) && isSign(pieces[at + 2], '('))
          add(pieces[at + 1], pieces.slice(at + 3, closeOf(pieces, at + 2)))
        if (!isName(piece) || !isSign(pieces[at + 1], '=') || isOfAnother(pieces, at)) continue
        const from = isName(pieces[at + 2], 'async') ? at + 3 : at + 2
        const isIn = isSign(pieces[from], '(')
        const to = isIn ? closeOf(pieces, from) : from
        if (isSign(pieces[to + 1], '=') && isSign(pieces[to + 2], '>'))
          add(piece, isIn ? pieces.slice(from + 1, to) : pieces.slice(from, from + 1))
      }
    return owns
  }

  protected others(): void {
    for (const pieces of this.parts)
      for (const [at, piece] of pieces.entries()) {
        if (piece.kind !== 'name') continue
        const next = pieces[at + 1]
        // (async () => {}).constructor( … ) is the same as Function( … ).
        const isMaker = piece.text === 'constructor' && isOfAnother(pieces, at) && isSign(next, '(')
        if (isMaker || (RUNS_TEXT.has(piece.text) && !isName(pieces[at - 1], 'function'))) this.#textAt(pieces, at)
        const begins = WITHOUT_MODULE.get(piece.text)
        const dot = isSign(next, '?') ? at + 2 : at + 1
        // By a name that the code makes, but not where it gives that something, as in globalThis[name] = …
        const isMade = isSign(next, '[') && !isSign(pieces[closeOf(pieces, at + 1) + 1], '=')
        if (begins && (isSign(pieces[dot], '.') ? begins.has(pieces[dot + 1]?.text ?? '') : isMade)) this.hide()
        // $`git status`, as in scripts of zx and bun.
        if (piece.text === '$' && next?.kind === 'text') this.hide()
      }
  }

  #textAt(pieces: Pieces, at: number): void {
    const before = pieces[at - 1]
    if (isSign(pieces[at + 1], '(')) this.runsText(pieces, at + 1)
    // new Worker(code, { eval: true })
    else if (isKey(pieces, at)) this.hide()
    // By another name, but not in x instanceof Function and x === Function.
    else if (isSign(before, '(') || isSign(before, ',') || (isSign(before, '=') && !isSign(pieces[at - 2], '=')))
      this.hide()
  }

  protected wordsOf(first: Pieces, rest: readonly Pieces[]): string[] | null {
    const [of, , what] = first
    const isNode = first.length === 3 && isName(of, 'process') && (isName(what, 'execPath') || isName(what, 'argv0'))
    const program = isNode ? 'node' : this.textOf(first)
    if (program === '' || program.includes(PUT_IN)) return null
    const [list] = rest
    return [quoted(program), ...(list === undefined || isSign(list[0], '{') ? [] : this.listOf(list))]
  }

  protected isGiven({ pieces, at }: Place): boolean {
    return isName(pieces[at - 1], 'const')
  }

  protected endsBefore(piece: Piece | undefined): boolean {
    return piece === undefined || piece.kind === 'name' || (piece.kind === 'sign' && AFTER_STATEMENT.has(piece.text))
  }
}

/** The same in Python, what loads a module there by its name, and by what code gets everything that is loaded. */
const RUNS_TEXT_OF_PYTHON = setOf('eval exec execfile compile')
const LOADS_IN_PYTHON = setOf('__import__ import_module')
const HAS_ALL = setOf('__builtins__ __globals__ __subclasses__')
const HAS_NAMES = setOf('globals locals')

class Python extends Code {
  constructor(parts: readonly Pieces[], depth: number) {
    super(parts, depth, OF_PY)
  }

  protected inner(code: string): Begun | null {
    return begunByPython(code, this.depth + 1)
  }

  protected loads(): void {
    // What stands in a text is an expression, and loads nothing.
    const [pieces = []] = this.parts
    for (let at = 0; at < pieces.length; at++) {
      const isImport = isName(pieces[at], 'import')
      if ((!isImport && !isName(pieces[at], 'from')) || !this.#begins(pieces, at)) continue
      const from = at + 1
      while (!this.endsBefore(pieces[at + 1])) at++
      const words = pieces.slice(from, at + 1)
      for (const piece of words) this.gives.add(piece)
      if (isImport) this.#imports(words)
      else this.#importsFrom(words)
    }
  }

  #begins(pieces: Pieces, at: number): boolean {
    const before = pieces[at - 1]
    return before === undefined || before.kind === 'line' || isSign(before, ';') || isSign(before, ':')
  }

  protected endsBefore(piece: Piece | undefined): boolean {
    return piece === undefined || piece.kind === 'line' || isSign(piece, ';')
  }

  /** import os, subprocess as sp */
  #imports(words: Pieces): void {
    for (const each of partedBy(words, ',')) {
      const as = each.findIndex((piece) => isName(piece, 'as'))
      const path = as < 0 ? each : each.slice(0, as)
      const name = as < 0 ? each[0] : each[as + 1]
      this.takes(path.map(({ text }) => text).join(''))
      const starter = OF_PYTHON.get(path[0]?.text ?? '')
      // import os.path gives os itself as well.
      if (starter && name && (as < 0 || path.length === 1)) this.bind(name, starter)
    }
  }

  /** from subprocess import run, check_output as out */
  #importsFrom(words: Pieces): void {
    const by = words.findIndex((piece) => isName(piece, 'import'))
    const module = words.slice(0, Math.max(0, by))
    const path = module.map(({ text }) => text).join('')
    this.takes(path)
    const starter = OF_PYTHON.get(path)
    const all = words.slice(by + 1).filter((piece) => !isSign(piece, '(') && !isSign(piece, ')'))
    for (const each of inList(all)) {
      const name = each[0]?.text ?? ''
      // from google.cloud import storage, and from asyncio import subprocess
      this.takes(`${path}.${name}`)
      const what = starter?.of.get(name) ?? OF_PYTHON.get(name)
      if (what) this.bind(each.at(-1) as Piece, what)
      else if (starter && (name === '*' || name.startsWith('__') || starter.rest?.has(name) === false)) this.hide()
    }
  }

  /** def f(a): … and f = lambda *a: … */
  protected owns(): Own[] {
    const owns: Own[] = []
    const add = (name: Piece | undefined, takes: Pieces) => {
      const named = partedBy(takes, ',').map((each) => {
        const isRest = isSign(each[0], '*')
        return { name: (isRest ? each[1] : each[0])?.text ?? '', isRest }
      })
      if (name?.kind === 'name') owns.push({ name, takes: named })
    }
    for (const pieces of this.parts)
      for (const [at, piece] of pieces.entries()) {
        if (isName(piece, 'def') && isSign(pieces[at + 2], '('))
          add(pieces[at + 1], pieces.slice(at + 3, closeOf(pieces, at + 2)))
        if (!isName(piece, 'lambda') || !isSign(pieces[at - 1], '=') || isOfAnother(pieces, at - 2)) continue
        let to = at + 1
        while (to < pieces.length && !isSign(pieces[to], ':')) to++
        add(pieces[at - 2], pieces.slice(at + 1, to))
      }
    return owns
  }

  protected others(): void {
    for (const pieces of this.parts)
      for (const [at, { kind, text }] of pieces.entries()) {
        if (kind !== 'name') continue
        const isOf = isOfAnother(pieces, at)
        // sys.modules['os'], globals()['os'], and shutil.os.system( … )
        if (HAS_ALL.has(text) || (text === 'modules' && isOf && isName(pieces[at - 2], 'sys'))) this.hide()
        if (this.bound.size > 0 && !isOf && HAS_NAMES.has(text) && isSign(pieces[at + 1], '(')) this.hide()
        const starter = isOf && isSign(pieces[at + 1], '.') ? OF_PYTHON.get(text) : undefined
        if (starter) this.use(pieces, at + 2, starter)
        if (!isSign(pieces[at + 1], '(') || isName(pieces[at - 1], 'def')) continue
        if (LOADS_IN_PYTHON.has(text)) {
          const module = pieces[at + 2]
          if (module?.kind !== 'text' || !isSign(pieces[at + 3], ')') || OF_PYTHON.has(module.text)) this.hide()
          else this.takes(module.text)
        } else if (RUNS_TEXT_OF_PYTHON.has(text) && !isOf) this.runsText(pieces, at + 1)
      }
  }

  protected override lineOf(pieces: Pieces): string | null {
    // 'git show x'.split() and shlex.split('git show x')
    const isSplit = pieces.length === 5 && isSign(pieces[1], '.') && isName(pieces[2], 'split')
    if (isSplit && pieces[0]?.kind === 'text') return super.lineOf(pieces.slice(0, 1))
    const isOfShlex = pieces.length === 6 && isName(pieces[0], 'shlex') && isName(pieces[2], 'split')
    return super.lineOf(isOfShlex ? pieces.slice(4, 5) : pieces)
  }

  protected wordsOf(given: Pieces): string[] | null {
    const first = this.valueOf(given)
    if (!isSign(first[0], '[') && !isSign(first[0], '(')) return null
    const [program = '', ...words] = this.listOf(first)
    // [sys.executable, '-m', 'pytest']
    const isPython = isName(first[1], 'sys') && isSign(first[2], '.') && isName(first[3], 'executable')
    if (isPython && (isSign(first[4], ',') || first.length === 5)) return ['python3', ...words]
    return program === '' || program.includes(MORE) ? null : [program, ...words]
  }

  /** The third one of subprocess, whatever the first says: run(['ls'], 0, '/tmp/go'). */
  protected override namesProgram([, third]: readonly Pieces[]): boolean {
    return third !== undefined && !isSign(third[1], '=') && !isName(third[0], 'None') && !isSign(third[0], '*')
  }

  protected isGiven({ pieces, at }: Place): boolean {
    return this.#begins(pieces, at)
  }
}

/** What code of node starts, `null` where it cannot be taken apart for sure. */
export function begunByScript(code: string, depth = 0): Begun | null {
  const parts = piecesOfScript(code)
  return parts && new Script(parts, depth).begun()
}

/** The same of Python. */
export function begunByPython(code: string, depth = 0): Begun | null {
  const parts = piecesOfPython(code)
  return parts && new Python(parts, depth).begun()
}

/**
 * The lines that code of Python starts which only reads and prints besides, so that they are all that it does: `null`
 * where it does more, or nobody can tell each of them.
 */
export function linesOfReader(code: string): readonly string[] | null {
  const begun = onlyReadsAndStarts(code) ? begunByPython(code) : null
  if (!begun || begun.isHidden || begun.runsWords || begun.reaches.length > 0) return null
  if (piecesOfPython(code)?.some(handsOnOptions) !== false) return null
  // By other variables, like PATH, the same name may be another program.
  return begun.words.includes('env') ? null : begun.lines
}
