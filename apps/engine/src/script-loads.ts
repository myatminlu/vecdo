import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, normalize } from 'node:path'
import { isSecretFile } from './attachments.ts'
import { losesItsWay } from './bot-scripts.ts'
import { onlyEdits, onlyReads, textsOfPython, writesItsWords } from './only-edits.ts'
import { readItself } from './own-files.ts'
import { findOnPath, isInside } from './platform.ts'
import { definesFunction, printsByWords, RUNS_BY_OPTION, realOf, runs } from './policy.ts'
import {
  AS_TEXT,
  ASSIGNMENT,
  type Call,
  callsIn,
  endOfParentheses,
  ownWords,
  SPLITS,
  SPREADS,
  shellRuns,
} from './shell.ts'
import { printsNumber, sumsIn } from './shell-sums.ts'

// All that a script loads, as Vecdo finds it in the script itself: the files that it runs, those that these run, and the
// lists that it reads by their names. By what is in them the engine tells that a script which the user let run for the
// rest of a task is still the same one (script-for-task.ts). So it goes by what is known, like the programs below and the
// code of python that only edits texts, and never by what is not: with a program that is on no list, a file whose name
// comes from a word of the line, a page or another program, and code that is made while it runs, nobody can tell that
// nothing has changed, and the user is asked each time. What a page says is code also where a shell computes with it,
// where it may be an option of a program, and where it is the server of an address.
//
// The name of a file that the text makes, like "$(dirname "$0")/text.py", is found with all values that the text gives
// its parts, in each folder in which it may run. These may be more files than it loads, and never fewer. Only for sh,
// bash and dash: zsh has many more names that change what runs, and more ways to make code of a value.

export interface Loaded {
  /** The files by their whole paths, each with a digest of what it says: `null` for one that is not there now. */
  files: ReadonlyMap<string, string | null>
  /** Those of them that run, the script itself first. The others are only read. */
  code: ReadonlyMap<string, Code>
  /** The places that it may write, for `mayBeIn`. */
  writes: readonly string[]
}

/** What a file that runs says, `null` for one that is not there, and in which language. */
export interface Code {
  text: string | null
  language: 'sh' | 'python'
}

/** How a line starts a script. */
export interface Started {
  /** `null`: by its first line, like ./x.sh. */
  program: 'sh' | 'python' | null
  /** Python with -I, which looks for no module beside the script. */
  isolated: boolean
  /** As the line names it, from the folder in which it starts. */
  file: string
  folder: string
}

const split = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/))

/**
 * Programs and words of the shell that only read what they are given, or make empty files, and load nothing, whatever
 * their options are. Those of which that is not so with each option and each word are looked at by themselves (`#reads`).
 */
const READS = split(`
  : true false test [ [[ echo printf cat head tail cut tr sort uniq wc nl paste join comm column fold expand rev tac seq
  grep egrep fgrep ls stat du df basename dirname realpath readlink pwd date sleep wait diff cmp cksum md5 md5sum shasum
  sha1sum sha256sum od strings jq sed gsed awk gawk mawk nawk find gh shift getopts return exit break continue type which
  id whoami uname hostname sw_vers local readonly declare typeset export unset set shopt read trap cd pushd popd mkdir
  rmdir touch rm mktemp chmod for while until do done if then elif else fi case esac select in { } ( )
`)
/** Those that write what their words name, with the options that name nothing: not cp -t there. */
const WRITES = split('cp mv ln tee')
const WRITES_WITH = /^-[afinprsvLPHR]+$/
/** Programs before another one, which run just that. */
const WRAPS = split('xargs time timeout gtimeout nohup nice command env exec')
/** Words of the shell itself that run something, load it or change what a name means. */
const CHANGERS = split(`
  . alias bind builtin caller command compgen complete compopt coproc dirs disown enable eval exec fc fg bg hash help
  history jobs kill let logout mapfile readarray source suspend times ulimit umask
`)
/** A program that is installed, by its whole path. */
const INSTALLED = /^\/(usr\/|usr\/local\/|opt\/homebrew\/)?s?bin\/(?!\.)[\w.-]+$/
/** A first line with which the system starts a shell or python that is installed, and gives it nothing to load. */
const FIRST =
  /^#![ \t]?\/(?:usr\/(?:local\/)?|opt\/homebrew\/)?bin\/(?:env[ \t]+)?(?:(?:ba|da)?sh|(python)[\d.]*)(?:[ \t]+-([euxI]+))?[ \t]*$/
/** What gh only looks at: its other commands start git, an editor or an extension. */
const GH_LOOKS = /^(api|search|(repo|release|pr|issue|run|workflow) (view|list|diff|checks|status))\b/
/** Options by which jq loads code, and how that says so itself. */
const JQ_LOADS = /^(-[a-zA-Z]*[Lf]|--(from-file|library-path))|\b(import|include)\s*"/
/** Options of curl with nothing after them. */
const CURL_ALONE = split(`
  silent show-error location fail fail-early fail-with-body compressed retry-all-errors retry-connrefused get head include
  globoff parallel parallel-immediate no-progress-meter progress-bar ipv4 ipv6 http1.0 http1.1 http2 http3 tlsv1.2
  tlsv1.3 create-dirs no-buffer path-as-is disable verbose
`)
/** Those before a file that it writes, and those before a word that is only that, whatever stands in it. */
const CURL_WRITES = split('output dump-header cookie-jar etag-save stderr')
const CURL_TAKES = split(`
  user-agent referer max-time connect-timeout retry retry-delay retry-max-time request max-redirs range limit-rate rate
  parallel-max proto proto-redir proto-default max-filesize speed-limit speed-time data-raw
`)
/** Those before a word that may name a file, like @page.json, and what more curl may do by one. */
const CURL_READS = split(`
  header data data-urlencode data-binary data-ascii json url-query cookie time-cond etag-compare write-out url
`)
/** The same by one letter. */
const CURL_LETTERS = new Map(
  Object.entries({
    ...{ A: 'user-agent', b: 'cookie', c: 'cookie-jar', d: 'data', D: 'dump-header', e: 'referer', H: 'header' },
    ...{ m: 'max-time', o: 'output', r: 'range', w: 'write-out', X: 'request', y: 'speed-time', Y: 'speed-limit' },
    z: 'time-cond',
  }),
)
const CURL_LETTERS_ALONE = /^[BfgGiIjkLNRsSvZ0-346#]$/
/** Variables by which a shell and other programs find what they load, and those with whose value a shell computes. */
const LOADERS =
  /^(PATH|CDPATH|PWD|OLDPWD|HOME|ENV|SHELL|SHELLOPTS|BASHOPTS|PS4|TMPDIR|HOSTALIASES|OPTIND|HISTCMD|S?RANDOM|SECONDS|LINENO|EPOCH[A-Z]*|npm_\w+|(BASH|LD|DYLD|PYTHON|NODE|NPM|GIT|SSH|GH|CURL|AWK|PERL|RUBY|JQ|LESS|OPENSSL|SSL)[A-Z0-9_]*)$/
/** Those that a shell sets itself, whatever a text sets them to. */
const SET_BY_SHELL = /^(_|REPLY|OPTARG|FUNCNAME|GROUPS|DIRSTACK|PIPESTATUS|MAPFILE|COPROC)$/
/** Words of the shell whose words are the names of variables, which they set or hand on. */
const SETS = split('export readonly local declare typeset read unset')
/** Words of the shell before a command that is one of its own. */
const KEYWORDS = split('if then else elif do while until ! {')
/** Python's own modules, of which a file beside the script would take the place. */
const OF_PYTHON = split(`
  abc annotationlib antigravity argparse array ast asyncio atexit base64 bdb binascii bisect builtins bz2 cProfile
  calendar cmath cmd code codecs codeop collections colorsys compileall compression concurrent configparser contextlib
  contextvars copy copyreg csv ctypes curses dataclasses datetime dbm decimal difflib dis doctest email encodings
  ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt
  getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib importlib inspect io ipaddress
  itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder msvcrt
  multiprocessing netrc nt ntpath nturl2path numbers opcode operator optparse os pathlib pdb pickle pickletools pkgutil
  platform plistlib poplib posix posixpath pprint profile profiling pstats pty pwd py_compile pyclbr pydoc pydoc_data
  pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex
  shutil signal site sitecustomize smtplib socket socketserver sqlite3 sre_compile sre_constants sre_parse ssl stat
  statistics string stringprep struct subprocess symtable sys sysconfig syslog tabnanny tarfile tempfile termios textwrap
  this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing
  unicodedata unittest urllib usercustomize uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xml xmlrpc
  zipapp zipfile zipimport zlib zoneinfo
`)

// What stands in a value for a part of it that no text says.

/** A word of the line, whose place Vecdo looks at there, or a new file of mktemp: neither runs, nor lies above what does. */
const GIVEN = '\uE010'
/** A name alone, like basename prints it, with no / in it. */
const NAME = '\uE011'
/** Anything, like what a page says. */
const ANY = '\uE012'
/** Digits, with signs between them where it is a date: a shell may compute with it. */
const NUMBER = '\uE013'
const UNKNOWN = /[\uE010-\uE013]/
/** What may begin with a -, and so be an option. */
const MAY_BE_OPTION = /^[-\uE011\uE012]/
/** What may lead to another server than the text and the words of the line say. */
const MAY_LEAD_AWAY = /^([-\uE011\uE012]|[a-z]+:\/\/[^/?#]*[\uE011\uE012])/i

/**
 * How much of it Vecdo reads: files, letters of code, bytes of a list, values of a word, how many words it looks up for
 * these, and how often it looks again. The engine does nothing else meanwhile.
 */
const MOST_FILES = 40
const LONGEST = 40_000
const BIGGEST = 20_000_000
const MOST_VALUES = 64
const MOST_WORDS = 10_000
const ROUNDS = 12

/** All that a script loads, `null` where Vecdo cannot tell all of it. */
export function loadsOf(started: Started): Loaded | null {
  try {
    return new Loads(started).all()
  } catch {
    // Code that it does not know (`cannotTell`), a text that nests too deep for it, or a file that goes while it looks.
    return null
  }
}

/** Ends the look: Vecdo cannot tell what this file or this code loads, whatever is found later. */
function cannotTell(what: string): never {
  throw new Error(`Vecdo cannot tell what this loads: ${what}`)
}

type ValuesOf = (word: string) => string[]

class Loads {
  readonly #started: Started
  readonly #files = new Map<string, string | null>()
  readonly #code = new Map<string, Code>()
  /** The texts of sh that run, each with its calls, and the code of python. */
  readonly #texts = new Map<string, Call[]>()
  readonly #python = new Set<string>()
  /** All that a shell computes in these texts. */
  readonly #sums = new Set<string>()
  /** The folders in which they may run. */
  readonly #folders: Set<string>
  /** What $0 may be: the scripts as they were called, and a name alone, like that of a function in zsh. */
  readonly #names: Set<string>
  /** The words that its functions and scripts get, and those that its code of python gets. */
  readonly #handed = new Set<string>()
  readonly #toPython = new Set<string>()
  /** The files that it writes, and the folders that it makes. */
  readonly #written = new Set<string>()
  readonly #made = new Set<string>()
  /** How many words it has looked up, and what it found in the texts that it has now, by what it asked. */
  #looked = 0
  readonly #known = new Map<string, unknown>()

  constructor(started: Started) {
    this.#started = started
    this.#folders = new Set([started.folder])
    this.#names = new Set([started.file, 'sh'])
  }

  all(): Loaded | null {
    const { program, file, isolated } = this.#started
    if (!this.#runsFile([file], program, isolated)) return null
    // What is found later may say what an earlier call loads, like a value in a file with settings: until nothing comes.
    for (let round = 0; round < ROUNDS; round++) {
      const before = this.#found()
      const calls = [...this.#texts.values()].flat()
      const isKnown = calls.map((call) => this.#knows(call)).every(Boolean)
      if (this.#found() !== before) continue
      const isPlain = isKnown && [...this.#sums].every((sum) => this.#isNumber(sum))
      const writes = isPlain ? this.#staysAsItIs(calls) : null
      return writes && { files: this.#files, code: this.#code, writes }
    }
    return null
  }

  #found(): string {
    const found = [this.#code, this.#texts, this.#python, this.#folders, this.#names]
    return [...found, this.#handed, this.#toPython, this.#written, this.#made].map(({ size }) => size).join(' ')
  }

  /**
   * Once all that runs is known: the places that it writes, `null` when it may write what runs. Keeps what the lists say
   * that it reads by their names, but none that it writes, like the log of its last run.
   */
  #staysAsItIs(calls: readonly Call[]): string[] | null {
    const held = heldBy(this.#code.keys())
    const python = [...this.#python]
    const byPython = python.every(onlyReads) ? [] : [...this.#toPython]
    const written = [...this.#written, ...byPython].flatMap((value) => this.#places(value))
    if (written.some((place) => mayBeIn(held, place)) || !python.every(writesItsWords)) return null
    const words = calls.flatMap((call) => call.words.flatMap((word) => this.#values(marksOf(call, word))))
    const texts = python.flatMap((code) => (textsOfPython(code) ?? []).map(({ text }) => text))
    // Also a name in a word, like @lists/names.json of curl and what code of awk reads.
    const names = new Set([...words, ...texts].flatMap((value) => [value, ...value.split(/[\s'"`=@:,;<>|()]+/)]))
    for (const place of new Set([...names].flatMap((name) => this.#places(name))))
      if (!UNKNOWN.test(place) && !place.startsWith('/dev/') && !written.includes(place) && isFile(place))
        this.#keep(place)
    return written
  }

  /** Keeps what a file says now, or that it is not there. */
  #keep(path: string): void {
    if (this.#files.has(path)) return
    if (this.#files.size >= MOST_FILES || isSecretFile(path)) cannotTell('too many files, or one with a secret')
    const bytes = readItself(path, { limit: BIGGEST, follow: true })
    if (!bytes && lstatSync(path, { throwIfNoEntry: false })) cannotTell('no file, or one that is too big')
    this.#files.set(path, bytes && createHash('sha256').update(bytes).digest('hex'))
  }

  /** Adds a file that runs. */
  #load(path: string, program: Started['program'], isolated: boolean): void {
    if (this.#code.has(path)) return
    // One that a program has open in this moment is another one for each.
    if (/^\/(dev|proc)\//.test(path)) cannotTell('no file of the disk')
    this.#keep(path)
    const text = readItself(path, { limit: LONGEST, follow: true })?.toString('utf8') ?? null
    if (text === null && this.#files.get(path) !== null) cannotTell('too long')
    // Its first line counts where the file itself is the program. Without one a shell runs it.
    const [first = null] = (program === null && /^#![^\n]*/.exec(text ?? '')) || []
    const [known, python, options = ''] = FIRST.exec(first ?? '') ?? []
    if (first !== null && known === undefined) cannotTell('its first line')
    const language = program ?? (python ? 'python' : 'sh')
    this.#code.set(path, { text, language })
    if (text === null) return
    if (language === 'sh') this.#runsText(text)
    else this.#runsPython(text, [dirname(realOf(path))], isolated || options.includes('I'))
  }

  /** Adds the files of these names, in each folder in which it may run. `false`: nobody can tell which these are. */
  #runsFile(names: readonly string[], program: Started['program'], isolated = false): boolean {
    // What ends with a / is a folder, which nothing runs, like scripts/$name where the name is empty.
    const places = names.filter((name) => !name.endsWith('/')).flatMap((name) => this.#places(name))
    if (places.some((place) => UNKNOWN.test(place))) return false
    if (program !== 'python') for (const name of names) this.#names.add(name)
    for (const place of places) this.#load(place, program, isolated)
    return true
  }

  /** Adds a text of sh that runs. */
  #runsText(text: string): void {
    if (this.#texts.has(text)) return
    const sums = sumsIn(text)
    // Also one that opens a file for a number that a variable gets, like {x}<list.txt.
    if (!sums || /[\r\0\uE000-\uE0FF]|\{\w+\}[<>]/.test(text) || losesItsWay(text)) cannotTell('a text of sh')
    addAll(this.#sums, sums)
    this.#texts.set(text, callsIn(text))
    this.#known.clear()
  }

  /** What `find` says of the texts, found once for the same ones. */
  #once<T>(asked: string, find: (texts: string[]) => T): T {
    if (!this.#known.has(asked)) this.#known.set(asked, find([...this.#texts.keys()]))
    return this.#known.get(asked) as T
  }

  /** Adds code of python: only where it loads modules of python itself and starts nothing. `folders`: where it looks first. */
  #runsPython(code: string, folders: readonly string[], isolated: boolean): void {
    if (!onlyEdits(code)) cannotTell('code of python')
    this.#python.add(code)
    if (!isolated && folders.some((folder) => UNKNOWN.test(folder) || hasModule(folder))) cannotTell('its modules')
  }

  /** Whether Vecdo knows all that a call runs and loads. */
  #knows(call: Call): boolean {
    const own = commandOf(call)
    const { path, args, env, inner } = runs(own)
    if (inner !== null || !this.#sets(own, Object.keys(env), path)) return false
    for (const file of call.outputs ?? []) addAll(this.#written, this.#values(marksOf(call, file)))
    const before = own
      .slice(0, own.length - (path === '' ? 0 : args.length + 1))
      .filter((word) => !ASSIGNMENT.test(word))
    // Whether there is such a program.
    if (before.some((word, n) => word === 'command' && /^-[vV]$/.test(before[n + 1] ?? ''))) return true
    if (!isWrapped(before)) return false
    if (path === '') return true
    // What xargs puts in the place of {}, or else at the end, is what comes in.
    const isFed = before.some((word) => basename(word) === 'xargs')
    const signs = isFed ? signsOf(before) : []
    const fed = isFed ? this.#comesIn(call) : []
    const valuesOf = (word: string): string[] => {
      const marks = marksOf(call, word)
      if (marks === null || !signs.some((sign) => marks.includes(sign))) return this.#values(marks)
      return fed.flatMap((one) => this.#values(signs.reduce((all, sign) => all.replaceAll(sign, one), marks)))
    }
    const words = isFed && signs.length === 0 ? [...args, ...fed] : args
    // Its own functions come first, but not behind xargs, env and the like.
    if (before.every((word) => word === 'time') && this.#isFunction(path)) {
      this.#hands(words, valuesOf)
      // Before the line that defines it, the program of that name runs.
      if (!isProgram(path)) return true
    }
    // Outside quotes a value that is empty is no word, and the next one is the program.
    if (marksOf(call, path)?.includes(SPLITS)) return false
    const names = READS.has(path) ? [path] : valuesOf(path).filter((name) => name !== '')
    if (names.length === 0 || names.some((name) => UNKNOWN.test(name))) return false
    const [name = '', ...others] = names
    if (others.length > 0 || (name.includes('/') && !INSTALLED.test(name)))
      return this.#hands(words, valuesOf) && names.every((one) => one.includes('/')) && this.#runsFile(names, null)
    return this.#program(basename(name), words, call, valuesOf)
  }

  #isFunction(name: string): boolean {
    return this.#once(`function ${name}`, (texts) => definesFunction(name, texts))
  }

  /** The lines that come into a call: the words that a printf before it prints, one in each, or else anything. */
  #comesIn({ producer }: Call): string[] {
    const [program, format = '', ...words] = producer ? ownWords(producer) : []
    if (!producer || program !== 'printf' || !/^%s\\[n0]$/.test(format) || this.#isFunction('printf')) return [ANY]
    const values = words.flatMap((word) => this.#values(marksOf(producer, word)))
    return values.every((value) => value === GIVEN || /^[\w./:-]*$/.test(value)) ? [...new Set(values)] : [ANY]
  }

  /** Whether Vecdo knows all that a program loads with these words. */
  #program(name: string, args: string[], call: Call, valuesOf: ValuesOf): boolean {
    if (READS.has(name)) return this.#reads(name, args, call, valuesOf)
    if (name === 'curl') return this.#curl(args, valuesOf)
    if (/^(ba|da)?sh$/.test(name)) return this.#shell(args, valuesOf)
    if (/^python[\d.]*$/.test(name)) return this.#runsPythonWith(args, call, valuesOf)
    if (name === '.' || name === 'source')
      return this.#hands(args.slice(1), valuesOf) && this.#runsFile(valuesOf(args[0] ?? ''), 'sh')
    if (!WRITES.has(name)) return false
    const values = args.flatMap(valuesOf)
    const isOption = (value: string) => value.startsWith('-')
    addAll(
      this.#written,
      values.filter((value) => !isOption(value)),
    )
    return values.every((value) => !isOption(value) || WRITES_WITH.test(value))
  }

  #reads(name: string, args: string[], call: Call, valuesOf: ValuesOf): boolean {
    const [first = '', second = ''] = args
    if (args.some((arg) => RUNS_BY_OPTION.test(arg))) return false
    const isNoOption = (word: string) => valuesOf(word).every((value) => !MAY_BE_OPTION.test(value))
    if (/^([gmn]?awk|g?sed|sort|uniq|find|jq)$/.test(name)) {
      // A value that awk gets with -v is no code.
      const isText = (word: string) =>
        call.literal?.get(word) === true || (/awk$/.test(name) && /^(-v)?\w+=/.test(word))
      const isPrinting = printsByWords(name, args, isText, isNoOption) === true
      return isPrinting && !(name === 'jq' && args.some((arg) => JQ_LOADS.test(arg)))
    }
    if (name === 'gh')
      return GH_LOOKS.test(args.join(' ')) && args.every((arg) => arg.startsWith('-') || isNoOption(arg))
    if (name === 'shopt')
      return args.every((arg) => /^(-[suq]|nullglob|dotglob|globstar|failglob|nocaseglob|nocasematch)$/.test(arg))
    if (name === 'trap') return /^-?$/.test(first) || this.#runsLines(valuesOf(first))
    if (/^(test|\[\[?)$/.test(name)) {
      // With two words the first is a sign, like -f, also one that a page says.
      if (args.filter((arg) => !/^\]\]?$/.test(arg)).length === 2 && !/^(-\w|!)$/.test(first)) return false
      return args.every((arg, n) => this.#isPlainTest(name, arg, args[n - 1] ?? '', args[n + 1] ?? '', call))
    }
    if (name === 'mkdir') addAll(this.#made, args.flatMap(valuesOf))
    if (name === 'cd' || name === 'pushd') this.#goes(args, valuesOf)
    // A name that stands in the option itself, which nobody finds there.
    if ((name === 'printf' && /^-v./.test(first)) || (name === 'read' && /^-\w*a\w/.test(`${first} ${second}`)))
      return false
    if (name !== 'set') return true
    const end = args.indexOf('--')
    return isPlainSet(end < 0 ? args : args.slice(0, end)) && this.#hands(end < 0 ? [] : args.slice(end + 1), valuesOf)
  }

  /** Whether a sign of a test makes no code of the words beside it: [[ computes with those of -gt, and -v takes a name. */
  #isPlainTest(name: string, sign: string, before: string, after: string, call: Call): boolean {
    if (/^-[vR]$/.test(sign)) return /^\w+$/.test(after)
    const isCompared = name === '[[' && /^-(eq|ne|[lg][et])$/.test(sign)
    return !isCompared || [before, after].every((word) => this.#isNumber(marksOf(call, word)))
  }

  /**
   * Whether Vecdo knows each option of curl and each server that it asks, whatever a page says: a word that this begins
   * may be an option, the name of a file like @x.txt, or an address of the user's own network.
   */
  #curl(args: string[], valuesOf: ValuesOf): boolean {
    const isKnown = (option: string, values: string[]): boolean => {
      if (CURL_WRITES.has(option)) addAll(this.#written, values)
      if (option === 'url') return !values.some((value) => MAY_LEAD_AWAY.test(value))
      if (option === 'write-out') return !values.some((value) => UNKNOWN.test(value) || value.includes('%output{'))
      return !CURL_READS.has(option) || !values.some((value) => /^[\uE011\uE012]/.test(value))
    }
    // The option whose word comes next.
    let option = ''
    for (const arg of args) {
      const values = valuesOf(arg)
      if (option !== '' || !arg.startsWith('-')) {
        if (!isKnown(option || 'url', values)) return false
        option = ''
      } else if (arg.startsWith('--')) {
        const name = arg.slice(2)
        const isTaking = [CURL_WRITES, CURL_TAKES, CURL_READS].some((all) => all.has(name))
        if (!isTaking && !CURL_ALONE.has(name)) return false
        if (isTaking) option = name
      } else {
        const at = [...arg].findIndex((letter, n) => n > 0 && !CURL_LETTERS_ALONE.test(letter))
        const name = at < 0 ? '' : CURL_LETTERS.get(arg[at] ?? '')
        if (name === undefined || arg === '-') return false
        const joined = values.map((value) => value.slice(at + 1))
        if (at === arg.length - 1) option = name
        else if (at > 0 && !isKnown(name, joined)) return false
      }
    }
    return true
  }

  #shell(args: string[], valuesOf: ValuesOf): boolean {
    const ran = shellRuns(args)
    if (typeof ran === 'string') return ran === 'nothing'
    const word = 'line' in ran ? ran.line : ran.file
    const at = args.indexOf(word)
    // Not as the shell of a sign-in or with a file of settings, which it loads first.
    if (!args.slice(0, at).every((arg) => /^-[euxc]*o?$|^pipefail$/.test(arg))) return false
    this.#hands(args.slice(at + 1), valuesOf)
    if ('file' in ran) return this.#runsFile(valuesOf(word), 'sh')
    // The word after the line is its $0.
    addAll(this.#names, valuesOf(args[at + 1] ?? 'sh'))
    return this.#runsLines(valuesOf(word))
  }

  #runsPythonWith(args: string[], call: Call, valuesOf: ValuesOf): boolean {
    let codes: string[] | null = null
    const at = args.findIndex((arg) => !/^-[IuBsESqO]+$/.test(arg))
    const [first = '-', ...rest] = at < 0 ? [] : args.slice(at)
    const isolated = args.slice(0, at < 0 ? undefined : at).some((arg) => arg.includes('I'))
    addAll(this.#toPython, rest.flatMap(valuesOf))
    if (first === '-c') codes = valuesOf(rest[0] ?? '')
    // From a heredoc whose text stands there, or else nobody knows what comes in.
    else if (first === '-')
      codes = call.stdin === '' || call.several || (call.expands && /[$`\\]/.test(call.stdin)) ? null : [call.stdin]
    else return !first.startsWith('-') && this.#runsFile(valuesOf(first), 'python', isolated)
    if (!codes || codes.some((code) => UNKNOWN.test(code))) return false
    for (const code of codes) this.#runsPython(code, [...this.#folders], isolated)
    return true
  }

  /** Adds the lines that a word gives a shell. */
  #runsLines(texts: readonly string[]): boolean {
    if (texts.some((text) => UNKNOWN.test(text))) return false
    for (const text of texts) this.#runsText(text)
    return true
  }

  /** The words that a function or a script gets are what its $1 may be. */
  #hands(words: readonly string[], valuesOf: ValuesOf): true {
    addAll(this.#handed, words.flatMap(valuesOf))
    return true
  }

  /** Where cd leads is one more folder in which all of it may run: none that is not there, but one that it makes. */
  #goes(args: readonly string[], valuesOf: ValuesOf): void {
    const [to] = args.filter((arg) => !/^(--|-[LP])$/.test(arg))
    // Back to one of them.
    if (to === '-') return
    const places = to === undefined ? [homedir()] : valuesOf(to).flatMap((value) => this.#places(value))
    const made = [...this.#made, ...this.#written].flatMap((value) => this.#places(value))
    const isThere = (place: string) => isFolder(place) || made.some((folder) => isInside(folder, place))
    addAll(
      this.#folders,
      places.filter((place) => UNKNOWN.test(place) || isThere(place)),
    )
    if (this.#folders.size > MOST_VALUES) cannotTell('too many folders')
  }

  /**
   * Whether a call sets only variables of the script itself, by names that stand there: none by which something finds
   * what it loads, and of those that other programs get, only what the texts read themselves.
   */
  #sets(own: readonly string[], before: readonly string[], program: string): boolean {
    const after = SETS.has(program) ? own.slice(own.indexOf(program) + 1) : []
    // A name for another variable, a value that is computed, and a list that is made of a text.
    if (program !== 'read' && after.some((word) => /^[-+][a-zA-Z]*[niaA]/.test(word))) return false
    // An element of a list, whose number is computed.
    const numbers = own.flatMap((word) => (ASSIGNMENT.test(word) ? (/^\w+\[([^\]]*)\]/.exec(word)?.[1] ?? []) : []))
    if (!numbers.every((number) => this.#isNumber(number))) return false
    const nameOf = (word: string) => /^[A-Za-z_]\w*(?=(\[[^\]]*\])?\+?=|$)/.exec(word)?.[0] ?? null
    const isValue = (word: string) => program === 'read' && /^(\d+(\.\d+)?)?$/.test(word)
    const named = after.filter((word) => !/^[-+]/.test(word) && !isValue(word)).map(nameOf)
    if (program === 'printf' && own.includes('-v')) named.push(nameOf(own[own.indexOf('-v') + 1] ?? ''))
    if ([...before, ...named].some((name) => name === null || LOADERS.test(name))) return false
    const isFunction = after.some((word) => /^-[a-zA-Z]*f/.test(word))
    const handsOn = /^(export|declare|typeset)$/.test(program) && !isFunction ? named : program === '' ? [] : before
    return handsOn.every((name) => name === 'IFS' || this.#isRead(name ?? ''))
  }

  /**
   * Whether a shell computes there only with numbers, by all that the texts say, and sets nothing: a value like a[$(…)]
   * would be code for it. `seen`: the names of which that is asked already.
   */
  #isNumber(sum: string | null, seen: ReadonlySet<string> = new Set()): boolean {
    return this.#values(sum).every((value) => {
      const isPlain = /^(?:[\w\s\uE013<>!&|?:,()~^%*/]|[-+](?![-+])|[=!<>]=)*$/.test(value) && !/<<=|>>=/.test(value)
      const names = value.match(/(?<!\w)[A-Za-z_]\w*/g) ?? []
      return isPlain && names.every((name) => seen.has(name) || this.#isNumber(`$${name}`, new Set([...seen, name])))
    })
  }

  /** Whether the texts read a variable themselves. */
  #isRead(name: string): boolean {
    const reads = new RegExp(String.raw`\$\{?[#!]?${name}(?!\w)`)
    return this.#once(`read ${name}`, (texts) => texts.some((text) => reads.test(text)))
  }

  /** Where a value leads: a relative one in each folder in which it may stand, and an empty one nowhere. */
  #places(value: string): string[] {
    if (value === '') return []
    const isWhole = isAbsolute(value) || value.startsWith(GIVEN)
    const all = isWhole ? [value] : [...this.#folders].map((folder) => `${folder}/${value}`)
    return all.map((place) => {
      // Up from a place that is not known, as a name alone does too when it is "..".
      const leadsUp = UNKNOWN.test(place) && /(^|\/)(\.\.(\/|$)|\uE011\/)/.test(place)
      if (value.startsWith('~') || leadsUp) return ANY
      // Where a word of the line leads was looked at from the folder in which that starts.
      return place.startsWith(GIVEN) && this.#folders.size > 1 ? `${ANY}${place.slice(1)}` : tidy(place)
    })
  }

  /**
   * The values that a word may have, with the marks of the shell on it (`Call.marked`), by what the texts say, and with
   * one of the letters above for what they do not. `seen`: the variables whose values are being looked for.
   */
  #values(marked: string | null, seen: ReadonlySet<string> = new Set()): string[] {
    if (marked === null) return [ANY]
    if (this.#looked++ > MOST_WORDS) cannotTell('too many words')
    // The { of a variable is none that spreads.
    const marks = marked.replace(VARIABLE, '${')
    let all = ['']
    let splits = false
    for (let at = 0; at < marks.length; ) {
      const letter = marks[at] ?? ''
      const next = marks[at + 1] ?? ''
      let found = [letter]
      let length = 1
      if (letter === AS_TEXT) [found, length] = [[next], 2]
      else if (letter === SPLITS) [found, splits] = [[''], true]
      // What a * finds has the letters around it.
      else if (letter === SPREADS && next === '*') [found, length] = [[ANY], 2]
      else if (letter === '$') [found, length] = this.#expanded(marks, at, seen)
      else if (letter === SPREADS || letter === '`') return [ANY]
      all = [...new Set(all.flatMap((one) => found.map((other) => one + other)))]
      if (all.length > MOST_VALUES) return [ANY]
      at += length
    }
    // Outside quotes a value is parted at its blanks, or where IFS says.
    const hasOwnSigns = splits && this.#once('IFS', (texts) => texts.some((text) => /\bIFS=/.test(text)))
    const parts = hasOwnSigns ? /./s : /[\s*?[\]]/
    return splits && all.some((one) => parts.test(one.replaceAll(GIVEN, ''))) ? [ANY] : all
  }

  /** The values of what begins at a $, and how long it is. */
  #expanded(text: string, at: number, seen: ReadonlySet<string>): [string[], number] {
    if (text[at + 1] === '(') {
      const end = endOfParentheses(text, at + 1)
      const inner = text.slice(at + 2, end)
      // What a shell computes is a number, and is looked at by itself (`#sums`).
      return [/^\(.*\)$/s.test(inner) ? [NUMBER] : this.#printed(inner, seen), end + 1 - at]
    }
    const [all, braced, marked = '', bare] =
      /^\$(?:\{(#?\w+|[@*])(?:\[0\])?([^${}`]*)\}|([A-Za-z_]\w*|[\d@*#?!$-]))/.exec(text.slice(at, at + 400)) ?? []
    const name = braced ?? bare
    if (all === undefined || name === undefined) return [[ANY], text.length - at]
    if (/^[#?!$-]/.test(name)) return [[name === '-' ? NAME : NUMBER], all.length]
    const values = this.#valuesOf(name, seen)
    const change = marked.replace(MARKS, '')
    const other = /^:?-([\w./@+-]*)$/.exec(change)?.[1]
    if (other !== undefined) return [[...values, other], all.length]
    if (change === '' || /^:?\?/.test(change)) return [values, all.length]
    const cut = (value: string) => {
      const slash = value.lastIndexOf('/')
      if (change === '##*/') return UNKNOWN.test(value.slice(slash + 1)) ? NAME : value.slice(slash + 1)
      return change !== '%/*' || UNKNOWN.test(value) ? ANY : slash < 0 ? value : value.slice(0, slash)
    }
    return [values.map(cut), all.length]
  }

  #valuesOf(name: string, seen: ReadonlySet<string>): string[] {
    if (name === '0' || name === 'BASH_SOURCE') return [...this.#names]
    if (/^[1-9@*]/.test(name)) return [GIVEN, ...this.#handed]
    if (name === 'PWD') return [...this.#folders]
    // Neither the line nor the script sets these, and nothing that runs is in the folder that the guard gives for files.
    if (name === 'HOME') return [homedir()]
    if (name === 'TMPDIR') return [GIVEN]
    if (/^(RANDOM|SECONDS|LINENO|UID|EUID|PPID|EPOCHSECONDS)$/.test(name)) return [NUMBER]
    const isOwn = seen.has(name) || SET_BY_SHELL.test(name)
    const given = isOwn ? null : this.#once(`given ${name}`, () => this.#given(name))
    if (!given || given.length === 0) return [ANY]
    // Before it is set it is empty.
    return [...new Set(['', ...given.flatMap((value) => this.#values(value, new Set([...seen, name])))])]
  }

  /** What the texts set a variable to, with the marks on it: `null` where something else may set it, like read. */
  #given(name: string): (string | null)[] | null {
    const isMore = new RegExp(String.raw`\$\{${name}(\[[^\]]*\])?:?=|(?<![\w$])${name}(\[[^\]]*\]=|\+=|=\()`)
    if ([...this.#texts.keys()].some((text) => isMore.test(text))) return null
    const found: (string | null)[] = []
    for (const call of [...this.#texts.values()].flat()) {
      const own = commandOf(call)
      if (own[0] === 'for' && own[1] === name) {
        found.push(...(own.length > 2 ? own.slice(3).map((word) => marksOf(call, word)) : ['$@']))
        continue
      }
      const at = own.findIndex((word) => !ASSIGNMENT.test(word))
      const isSet = at >= 0 && SETS.has(own[at] ?? '') && own[at] !== 'read'
      for (const [n, word] of own.entries()) {
        if (word === name && !isSet) return null
        if (word.startsWith(`${name}=`) && (at < 0 || n < at || isSet))
          found.push(marksOf(call, word)?.slice(name.length + 1) ?? null)
      }
    }
    return found
  }

  /** What a command in $( … ) prints: a folder or a path that it makes of another one, a name, a number, or anything. */
  #printed(text: string, seen: ReadonlySet<string>): string[] {
    const calls = callsIn(text).filter(({ inside }) => !inside)
    const programs = calls.map((call) => ownWords(call)[0] ?? '')
    // Not by a function or a file of its own that is called like such a program.
    if (programs.some((name) => (name.includes('/') && !INSTALLED.test(name)) || this.#isFunction(name))) return [ANY]
    if (calls.length > 0 && printsNumber(calls)) return [NUMBER]
    const [first, second, ...more] = calls
    const isAlone = (call: Call) => !call.piped && !call.stdin && (call.inputs ?? []).length === 0
    if (!first || more.length > 0 || !calls.every(isAlone)) return [ANY]
    const [program = '', ...args] = ownWords(first).filter((word) => !/^(--|-[LPfem])$/.test(word))
    const valuesOf = (arg = '') => this.#values(marksOf(first, arg), seen)
    const values = args.length === 1 ? valuesOf(args[0]) : [ANY]
    if (second) {
      // cd "$(dirname "$0")" && pwd, also where it could not go there.
      const isPwd = ownWords(second).every((word, n) => (n === 0 ? word === 'pwd' : /^-[LP]$/.test(word)))
      return program === 'cd' && isPwd ? [...values.flatMap((value) => this.#places(value)), ...this.#folders] : [ANY]
    }
    if (program === 'pwd') return [...this.#folders]
    if (program === 'mktemp') return [GIVEN]
    if (program === 'date') {
      const [format, ...others] = args.filter((arg) => arg.startsWith('+'))
      return format !== undefined && others.length === 0 ? valuesOf(format).map(dateAs) : [ANY]
    }
    if (program === 'uname') return [args.every((arg) => /^-[smrnp]$/.test(arg)) ? NAME : ANY]
    if (program === 'basename') return values.map((value) => (UNKNOWN.test(value) ? NAME : basename(value)))
    if (program === 'dirname') return values.map((value) => (UNKNOWN.test(value) ? ANY : dirname(value)))
    if (program !== 'realpath' && program !== 'readlink') return [ANY]
    const places = values.flatMap((value) => this.#places(value))
    return places.flatMap((place) => (UNKNOWN.test(place) ? [ANY] : [place, realOf(place)]))
  }
}

const MARKS = new RegExp(`[${AS_TEXT}${SPLITS}${SPREADS}]`, 'g')
const VARIABLE = new RegExp(String.raw`(?<!${AS_TEXT})\$${SPREADS}\{`, 'g')

function addAll<T>(all: Set<T>, more: Iterable<T>): void {
  for (const one of more) all.add(one)
}

/** A word of a call with the marks of the shell, see `Call.marked`: itself where it has none. */
function marksOf(call: Call, word: string): string | null {
  const marks = call.marked?.get(word)
  return marks === undefined ? word : marks
}

/** The words of a call without its files and without the words of the shell before a command, like then and !. */
function commandOf(call: Call): string[] {
  const own = ownWords(call)
  const at = own.findIndex((word) => !KEYWORDS.has(word))
  return at > 0 ? own.slice(at) : own
}

/** Whether what stands before a program only runs that, in the same folder: known programs with plain options and numbers. */
function isWrapped(words: readonly string[]): boolean {
  const isWrap = (word: string) => WRAPS.has(INSTALLED.test(word) ? basename(word) : word)
  // Not -C, which goes elsewhere, nor -a and -o, which name a file.
  const isOwn = (word: string) =>
    /^-[0-9EIJLPRceiklnprstuvx]+([{}%@\w]{1,2})?$|^\d+(\.\d+)?[smhd]?$|^[{}%@\w]{1,2}$/.test(word)
  return words.every((word, n) => isWrap(word) || (n > 0 && isOwn(word)))
}

/** Whether a word is the name of something that runs also where no function has it. */
const isProgram = (name: string): boolean =>
  READS.has(name) || CHANGERS.has(name) || findOnPath(name, undefined, programFolders()) !== null
const programFolders = (): string[] => [
  ...(process.env.PATH ?? '').split(delimiter),
  ...['/bin', '/usr/bin', '/sbin', '/usr/sbin', '/usr/local/bin', '/opt/homebrew/bin'],
]

/** What date prints with a format: digits, a name with letters in it, or anything where it may have a /. */
function dateAs(format: string): string {
  if (/^\+(%[-_0]?[CFGHIMNRSTUVWYdegjklmsuwy]|[-_:. ])+$/.test(format)) return NUMBER
  return /^\+(%[-_0^#]?[ABCFGHIMNPRSTUVWYZabdeghjklmpsuwyz]|[\w:. -])+$/.test(format) ? NAME : ANY
}

/** The signs in whose place xargs puts what comes in, none where that comes at the end. */
function signsOf(words: readonly string[]): string[] {
  return words.flatMap((word, n) => {
    const joined = /^(?:-[a-zA-Z0-9]*[IJi]|--replace=)(.+)$/s.exec(word)?.[1]
    if (joined) return [joined]
    return /^-[a-zA-Z0-9]*[IJ]$/.test(word) ? [words[n + 1] ?? '{}'] : /^(-\w*i|--replace)$/.test(word) ? ['{}'] : []
  })
}

/** These files and all folders above them, by their places on the disk, for `mayBeIn`. */
export function heldBy(files: Iterable<string>): ReadonlySet<string> {
  return new Set([...files].flatMap((file) => withFolders(realOf(file))).map(alike))
}

/**
 * Whether a place may be one of these files and folders. By how it ends where not all of it is known, like
 * "$out/$name.txt"; else one that begins with a word of the line is none, because that is looked at there.
 */
export function mayBeIn(held: ReadonlySet<string>, place: string): boolean {
  // Right under / lies nothing of a task, and no guard lets it write there.
  if (!UNKNOWN.test(place)) return place !== '/' && held.has(alike(realOf(place)))
  const end = alike(place.replace(/^[\s\S]*[\uE010-\uE013]/, ''))
  if (place === GIVEN || ![...held].some((one) => one.endsWith(end))) return false
  const slash = place.lastIndexOf('/')
  return slash < 0 || place.includes(ANY, slash) || (slash > 0 && mayBeIn(held, place.slice(0, slash)))
}

/** A file and all folders above it. */
function withFolders(file: string): string[] {
  const up = dirname(file)
  return up === file ? [file] : [file, ...withFolders(up)]
}

/** A path as the disk of a Mac compares it, on which capitals make no other file. */
const alike = (path: string): string => path.normalize().toLowerCase()

/** A path without a . or a / that changes nothing. */
const tidy = (path: string): string => normalize(path).replace(/(?<=.)\/$/, '')

/** Whether set gets only options that change nothing of what runs. */
const isPlainSet = (options: readonly string[]): boolean =>
  options.every((arg) => /^[-+][euxfC]*o?$|^(pipefail|errexit|nounset|xtrace|noglob|noclobber)$/.test(arg))

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false

/** Whether python would load something in this folder in the place of a module of its own. */
function hasModule(folder: string): boolean {
  const isOwn = (name: string) => name.startsWith('_') || OF_PYTHON.has(name.split('.')[0] ?? '')
  return entriesOf(folder).some((name) => {
    if (!isOwn(name) || name === '__pycache__') return false
    return /\.(py\w?|so|pyd)$/.test(name) || entriesOf(join(folder, name)).some((one) => one.startsWith('__init__.'))
  })
}

/** The names of what is in a folder, none where it is none. */
function entriesOf(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}
