// Whether Python code only reads, compares and writes texts and files. Agents change files with such code all day, like
// s = s.replace('…', '…') over a heredoc, and the texts in it are often lines of a program, a test or a script that name
// commands, like git push origin main. Nothing of these texts runs, so they are no commands of the line.
//
// It goes by what is known as harmless and never by what is not: every name after a dot, every module and every name that
// comes from one has to be on a list, so code that starts a program, reaches a server or deletes a file is not such code,
// whatever it calls these there. What it cannot take apart for sure, like letters that Python reads in another way than
// they look, is not either, and then all of it is judged as before.

const split = (words: string) => new Set(words.trim().split(/\s+/))

/**
 * What of Python itself can run a text, or gets at a thing by a name that the code only makes when it runs. Nothing else
 * comes without a module or a dot, so these are named here and the rest is not.
 */
const REACHES_ALL = split(
  `eval exec execfile compile getattr setattr delattr globals locals vars dir breakpoint input raw_input help reload
  memoryview apply`,
)
/** Modules of Python itself that start nothing and reach nothing but files, by the names below: `system` of `os` is none. */
const MODULES = split(
  `re json sys os io pathlib textwrap string math time datetime collections itertools copy difflib html csv base64
  hashlib glob fnmatch unicodedata typing dataclasses enum random statistics struct operator bisect heapq pprint
  tomllib zlib gzip`,
)
/** The names after a dot that only read, compare, make or write texts, lists and files. */
const HARMLESS = split(`
  capitalize casefold center count decode encode endswith expandtabs find format format_map index isalnum isalpha isascii
  isdecimal isdigit isidentifier islower isnumeric isprintable isspace istitle isupper join ljust lower lstrip maketrans
  partition removeprefix removesuffix replace rfind rindex rjust rpartition rsplit rstrip split splitlines startswith
  strip swapcase title translate upper zfill hex fromhex
  append extend insert pop sort reverse clear copy deepcopy keys values items get setdefault update add discard union
  intersection difference symmetric_difference issubset issuperset isdisjoint most_common elements popleft appendleft
  rotate fromkeys
  read readline readlines write writelines close seek tell flush closed buffer reconfigure
  read_text write_text read_bytes write_bytes open exists is_file is_dir is_symlink name stem suffix suffixes parent
  parents parts with_suffix with_name with_stem joinpath resolve absolute as_posix relative_to is_relative_to glob iglob
  rglob iterdir mkdir makedirs stat st_size st_mtime st_mode expanduser home cwd samefile match full_match
  path getcwd listdir scandir walk environ sep linesep isfile isdir islink lexists basename dirname splitext abspath
  realpath getsize getmtime relpath normpath commonpath commonprefix expandvars
  compile sub subn search fullmatch findall finditer escape unescape group groups groupdict start end span string pattern
  flags lastindex lastgroup S M I X A U L DOTALL MULTILINE IGNORECASE VERBOSE ASCII UNICODE Pattern Match error
  load loads dump dumps JSONDecodeError
  argv stdin stdout stderr exit maxsize version_info platform dont_write_bytecode __name__
  OrderedDict defaultdict Counter namedtuple deque ChainMap
  dedent indent wrap fill shorten
  datetime date timedelta timezone utc now today utcnow strftime isoformat fromisoformat fromtimestamp timestamp
  total_seconds combine year month day hour minute second microsecond weekday isoweekday tzinfo astimezone days seconds
  time monotonic perf_counter sleep localtime gmtime
  chain islice product combinations permutations groupby zip_longest accumulate repeat cycle takewhile dropwhile starmap
  sqrt floor ceil inf nan pi log log2 log10 exp pow isclose isnan prod fsum gcd hypot sin cos tan atan2 radians degrees
  unified_diff ndiff context_diff SequenceMatcher ratio quick_ratio get_close_matches get_matching_blocks get_opcodes
  reader writer writerow writerows DictReader DictWriter writeheader fieldnames QUOTE_ALL QUOTE_MINIMAL
  b64encode b64decode urlsafe_b64encode urlsafe_b64decode sha1 sha256 sha512 md5 blake2b hexdigest digest
  fnmatch fnmatchcase filter normalize category combining east_asian_width
  Path PurePath PurePosixPath StringIO BytesIO TextIOWrapper
  Any Optional Union List Dict Set Tuple Iterable Iterator Callable Sequence Mapping NamedTuple TypedDict Literal
  dataclass field asdict astuple Enum IntEnum StrEnum auto value
  Random seed random randint randrange choice choices shuffle sample uniform
  mean median stdev mode quantiles
  pack unpack calcsize unpack_from pack_into
  itemgetter bisect bisect_left bisect_right insort heappush heappop heapify nlargest nsmallest pprint pformat
  compress decompress crc32 adler32
  real imag numerator denominator bit_length to_bytes from_bytes is_integer as_integer_ratio
  ascii_letters ascii_lowercase ascii_uppercase digits punctuation whitespace printable hexdigits Template substitute
  safe_substitute args message msg lineno pos
`)
/** What starts a program, and what such a one is asked for: the module, and names after a dot. */
const STARTS_BY = 'subprocess'
const STARTS = split(`
  run Popen call check_call check_output getoutput getstatusoutput system popen
  communicate wait poll pid returncode output cmd timeout PIPE STDOUT DEVNULL
  CompletedProcess CalledProcessError TimeoutExpired SubprocessError
`)
const OPENS: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' }

/** The longest code that it looks at, so that nobody waits for it. */
const LONGEST = 400_000

export interface Token {
  kind: 'name' | 'text' | 'number' | 'sign' | 'line'
  /** What stands there, of a text without its quotes. */
  text: string
  /** Where a text stands in the code itself, not where it is in what another one runs between its braces. */
  place?: { from: number; to: number }
  /** The letters right before the quotes of a text, like the f of f'…', and what such a one runs between its braces. */
  prefix?: string
  puts?: Token[][]
}

/** All of `code` only reads, compares and writes texts and files. */
export function onlyEdits(code: string): boolean {
  const tokens = tokensOfPython(code)
  return tokens !== null && unknownIn(tokens) === null
}

/** Whether Python takes the letters of its code for what they are here. */
function isReadAsItStands(code: string): boolean {
  // Letters that no editor shows, which Python takes for the end of a line or stops at.
  if (code.length > LONGEST || /[^\P{Cc}\n\t]/u.test(code)) return false
  // Python reads its code as this comment says, so the same letters may be other ones to it than here.
  const [first = '', second = ''] = code.split('\n', 2)
  return ![first, second].some((line) => /^\s*#.*coding[=:]/.test(line) && !/coding[=:]\s*utf-?8(?![\w-])/i.test(line))
}

/**
 * The names after a dot that write, make or open a file, or show the variables of the system, which can be passwords.
 * `open` stands there for that of a path or of another module: the one of Python itself is looked at by its words.
 */
const MORE_THAN_READS = split('open write_text write_bytes mkdir makedirs environ expandvars')
/** Those that move or copy a file where they stand after a path, and only make another text or list after these. */
const MOVES_FILES = split('replace copy')

/**
 * All of `code` only reads files, computes and prints: it opens a file with nothing but the words for reading it, so that
 * what it writes goes nowhere but to who runs it. As it writes none, a module that it loads late is the same as before.
 */
export const onlyReads = (code: string): boolean =>
  keepsModules(code) && opensOnly(code, opensToRead, { loadsLate: true })

/** The same of code that besides starts programs: which ones these are, and that no other one is, code-starts.ts tells. */
export const onlyReadsAndStarts = (code: string): boolean =>
  keepsModules(code) && opensOnly(code, opensToRead, { loadsLate: true, starts: true })

/** What code may use of sys: nothing that says where modules come from, nor sys itself by another name. */
const OF_SYS = split('argv exit stdin stdout stderr version_info platform maxsize dont_write_bytecode')
/** Whether code leaves it alone from where Python takes the modules that it loads, which a list in sys says. */
export function keepsModules(code: string): boolean {
  const tokens = tokensOfPython(code)
  if (tokens === null) return false
  const text = (at: number) => tokens[at]?.text
  let begins = 0
  return tokens.every((token, at) => {
    if (token.kind === 'line' || token.text === ';') begins = at + 1
    if (token.kind !== 'name' || token.text !== 'sys') return true
    if (text(at + 1) === '.' && text(at - 1) !== '.') return OF_SYS.has(text(at + 2) ?? '')
    if (text(begins) === 'import') return text(at + 1) !== 'as' && text(at - 1) !== '.'
    if (text(begins) !== 'from' || at !== begins + 1) return false
    const end = tokens.findIndex((each, n) => n > at && (each.kind === 'line' || each.text === ';'))
    const named = tokens.slice(at + 2, end < 0 ? undefined : end)
    return named.every(({ kind, text: each }) => (kind === 'name' ? OF_SYS.has(each) : each !== '*'))
  })
}

/** The same, but it may also write what a word of its line names, like sys.argv[2]: no file by a name of its own. */
export const writesItsWords = (code: string): boolean =>
  opensOnly(
    code,
    (all) => opensToRead(all) || /^sys\.argv\[\d+\]$/.test((all[0] ?? []).map(({ text }) => text).join('')),
  )

/** What may stand in code besides what only edits. */
interface Besides {
  /** A module that is loaded after the code did something. */
  loadsLate?: boolean
  /** What starts a program (`STARTS`). */
  starts?: boolean
}

/** All of `code` only edits, and opens only what `isFine` with the words of open( … ). */
function opensOnly(code: string, isFine: (all: readonly Token[][]) => boolean, besides: Besides = {}): boolean {
  const tokens = tokensOfPython(code)
  if (tokens === null || unknownIn(tokens, besides) !== null) return false
  const text = (at: number) => tokens[at]?.text
  let hasPaths = false
  let moves = false
  for (let at = 0; at < tokens.length; at++) {
    const { kind, text: name } = tokens[at] as Token
    // '{0.environ}'.format(os) shows them too.
    if (kind === 'text' && name.includes('environ')) return false
    if (kind !== 'name') continue
    // Python 2 opens a file with this name as well.
    if (name === 'file' && text(at + 1) === '(') return false
    if (/^(?:os|pathlib)$/.test(name)) hasPaths = true
    if (MOVES_FILES.has(name)) moves = true
    const isOpen = name === 'open' && text(at - 1) !== '.' && text(at - 1) !== 'import' && text(at + 1) === '('
    if (isOpen ? !isFine(argumentsAt(tokens, at + 1)) : MORE_THAN_READS.has(name)) return false
  }
  return !(hasPaths && moves)
}

/** The arguments of a call whose ( is at `start`. */
function argumentsAt(tokens: readonly Token[], start: number): Token[][] {
  const found: Token[][] = [[]]
  let depth = 0
  for (let at = start + 1; at < tokens.length; at++) {
    const token = tokens[at] as Token
    if (token.kind === 'line') continue
    if (token.kind === 'sign' && /[)\]}]/.test(token.text) && depth-- === 0) break
    if (token.kind === 'sign' && OPENS[token.text]) depth++
    if (depth === 0 && token.kind === 'sign' && token.text === ',') found.push([])
    else found.at(-1)?.push(token)
  }
  return found.filter((words) => words.length > 0)
}

/** open(…) with a file, and besides it only what says that it is read, and how its letters are. */
function opensToRead(all: readonly Token[][]): boolean {
  return all.every((words, n) => {
    const [first, second, third] = words
    if (first?.kind === 'sign' && first.text === '*') return false
    const isReading = (token?: Token) => token?.kind === 'text' && /^(?:[rtb]|r[tb]|[tb]r)$/.test(token.text)
    if (first?.kind === 'name' && second?.text === '=' && third?.text !== '=') {
      if (first.text === 'file') return true
      if (words.length !== 3) return false
      return first.text === 'mode' ? isReading(third) : /^(?:encoding|errors|newline|buffering)$/.test(first.text)
    }
    return n === 0 || (n === 1 && words.length === 1 && isReading(first))
  })
}

/**
 * The texts of Python code with where they stand, none of a comment, in which a quote like that of "it's" would pair with
 * the next one: `null` where it cannot tell them for sure.
 */
export function textsOfPython(code: string): { text: string; from: number; to: number }[] | null {
  if (code.length > LONGEST) return null
  return tokensOf(code, 0)?.flatMap(({ text, place }) => (place ? [{ text, ...place }] : [])) ?? null
}

/** All of the code taken apart, for who looks at more than its names. */
export const tokensOfPython = (code: string): Token[] | null => (isReadAsItStands(code) ? tokensOf(code, 0) : null)

/** The code taken apart, `null` where it cannot tell for sure what is a text and what runs. */
function tokensOf(code: string, depth: number): Token[] | null {
  if (depth > 3) return null
  const tokens: Token[] = []
  const open: string[] = []
  for (let at = 0; at < code.length; ) {
    const char = code.charAt(at)
    if (char === ' ' || char === '\t') at++
    else if (char === '\\' && code.charAt(at + 1) === '\n') at += 2
    else if (char === '\n') {
      if (open.length === 0) tokens.push({ kind: 'line', text: '\n' })
      at++
    } else if (char === '#') {
      const end = code.indexOf('\n', at)
      at = end < 0 ? code.length : end
    } else if (char === '"' || char === "'") {
      const before = tokens.at(-1)
      // The letters right before it say how it is read, like r'…' and f'…'.
      const isPrefix = before?.kind === 'name' && /[A-Za-z]/.test(code.charAt(at - 1)) && isTextPrefix(before.text)
      const text = textAt(code, at)
      if (text === null) return null
      if (isPrefix) tokens.pop()
      const token: Token = {
        ...{ kind: 'text', text: text.body },
        ...(depth === 0 ? { place: { from: at, to: text.end } } : {}),
        ...(isPrefix ? { prefix: before.text } : {}),
      }
      tokens.push(token)
      if (isPrefix && /[ft]/i.test(before.text)) {
        const inner = expressionsIn(text.body)
        if (inner === null) return null
        token.puts = []
        for (const expression of inner) {
          const found = tokensOf(expression, depth + 1)
          if (found === null) return null
          token.puts.push(found)
          tokens.push({ kind: 'sign', text: '(' }, ...found, { kind: 'sign', text: ')' })
        }
      }
      at = text.end
    } else if (/[A-Za-z_]/.test(char)) {
      const [name = ''] = /^\w+/.exec(code.slice(at, at + 200)) ?? []
      // Python takes other letters for these, like those of ｅｘｅｃ, so none may stand here.
      if (name.length === 200) return null
      tokens.push({ kind: 'name', text: name })
      at += name.length
    } else if (/\d/.test(char) || (char === '.' && /\d/.test(code.charAt(at + 1)))) {
      const [number = ''] =
        /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*(?:\.(?!\.)[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?)/.exec(
          code.slice(at, at + 400),
        ) ?? []
      if (number === '' || number.length === 400) return null
      tokens.push({ kind: 'number', text: number })
      at += number.length
    } else if (/[-+*/%@&|^~<>=!()[\]{}:;,.]/.test(char)) {
      // ! alone is none of Python: it runs a program in IPython.
      if (char === '!' && code.charAt(at + 1) !== '=') return null
      const closes = OPENS[char]
      if (closes) open.push(closes)
      else if (/[)\]}]/.test(char) && open.pop() !== char) return null
      tokens.push({ kind: 'sign', text: char })
      at++
    } else return null
  }
  return open.length === 0 ? tokens : null
}

const isTextPrefix = (name: string): boolean => /^(?:[rbuft]|[bft]r|r[bft])$/i.test(name)

/** The text that begins with the quotes at `at`, and where it ends. */
function textAt(code: string, at: number): { body: string; end: number } | null {
  const quote = code.charAt(at)
  const isLong = code.startsWith(quote.repeat(3), at)
  const closes = isLong ? quote.repeat(3) : quote
  const from = at + closes.length
  for (let n = from; n < code.length; n++) {
    const char = code.charAt(n)
    // Also in r'…', where the \ stays and the quote after it does not end the text either.
    if (char === '\\') n++
    else if (code.startsWith(closes, n)) return { body: code.slice(from, n), end: n + closes.length }
    else if (char === '\n' && !isLong) return null
  }
  return null
}

/** What an f'…' runs between its braces. One that uses its own quotes in there is not read: older ones end there. */
function expressionsIn(body: string): string[] | null {
  const found: string[] = []
  for (let at = 0; at < body.length; at++) {
    const char = body.charAt(at)
    if (char !== '{' && char !== '}') continue
    if (body.charAt(at + 1) === char) {
      at++
      continue
    }
    if (char === '}') return null
    let depth = 1
    let end = at + 1
    for (; end < body.length && depth > 0; end++) {
      const inner = body.charAt(end)
      if (inner === '\\' || inner === '#') return null
      if (inner === '{') depth++
      if (inner === '}') depth--
    }
    if (depth > 0) return null
    // How it is shown, like !r and :>8, is no code, but for what stands in braces of its own there.
    found.push(body.slice(at + 1, end - 1).replace(/![rsa](?=\s*(?::|$))/, ''))
    at = end - 1
  }
  return found
}

/** The first name that is not known to be harmless, or that can run a text; `null` where there is none. */
function unknownIn(tokens: readonly Token[], { loadsLate = false, starts = false }: Besides = {}): string | null {
  let hasCalled = false
  for (let at = 0; at < tokens.length; at++) {
    const { kind, text } = tokens[at] as Token
    if (kind === 'sign' && text === '(') hasCalled = true
    if (kind !== 'name') continue
    const before = tokens[at - 1]
    if (before?.kind === 'sign' && before.text === '.') {
      if (!HARMLESS.has(text) && !(starts && STARTS.has(text))) return `.${text}`
      continue
    }
    const begins =
      before === undefined || before.kind === 'line' || (before.kind === 'sign' && /[;:]/.test(before.text))
    if (text === 'import' || (text === 'from' && begins)) {
      // A module can be a file that the code wrote itself a moment ago, so they all come before it does anything.
      let end = at
      while (end < tokens.length && tokens[end]?.kind !== 'line' && tokens[end]?.text !== ';') end++
      const words = tokens.slice(at, end)
      if (!begins || (hasCalled && !loadsLate) || !importsHarmless(words, starts))
        return words.map((word) => word.text).join(' ')
      at = end - 1
      continue
    }
    if (REACHES_ALL.has(text) || (text.startsWith('__') && !/^__(?:name|file)__$/.test(text))) return text
  }
  return null
}

/** import a, b.c as d, and from a.b import c, d as e. */
function importsHarmless(words: readonly Token[], starts: boolean): boolean {
  const names = words.map(({ text }) => text).filter((text) => text !== '(' && text !== ')')
  const isFrom = names[0] === 'from'
  const at = isFrom ? names.indexOf('import') : 0
  if (at < 0) return false
  const isModule = (parts: readonly string[]) =>
    (starts && parts.length === 1 && parts[0] === STARTS_BY) ||
    (MODULES.has(parts[0] ?? '') && parts.slice(1).every((part) => part === '.' || HARMLESS.has(part)))
  const isKnown = (name: string) => HARMLESS.has(name) || (starts && STARTS.has(name))
  if (isFrom && !isModule(names.slice(1, at))) return false
  const all: string[][] = [[]]
  for (const name of names.slice(at + 1))
    if (name === ',') all.push([])
    else all.at(-1)?.push(name)
  return all
    .filter((each, n) => each.length > 0 || n < all.length - 1)
    .every((each) => {
      const as = each.indexOf('as')
      const what = as < 0 ? each : each.slice(0, as)
      const called = as < 0 ? [] : each.slice(as + 1)
      if (called.length > 1 || called.some((name) => !/^[A-Za-z]\w*$/.test(name))) return false
      return isFrom ? what.length === 1 && isKnown(what[0] ?? '') : isModule(what)
    })
}
