// What mongosh only reads with, for `clientEffect` in sql.ts. Its scripts are JavaScript, and to tell what any of them
// does is to read JavaScript as it does. So Vecdo knows one small form of a query and nothing else: what is not exactly
// that is a change, and is asked. This is the only place that says where a statement ends.

/** What a collection is asked, and what a cursor is told and asked: by the names of these alone. */
const GIVES_CURSOR = /^(?:find|aggregate)$/
const GIVES_DATA = /^(?:findOne|countDocuments|estimatedDocumentCount|count|distinct|getIndexes|stats)$/
const OF_DATABASE = /^(?:stats|getCollectionNames|getName)$/
const KEEPS_CURSOR =
  /^(?:limit|skip|sort|project|projection|pretty|hint|maxTimeMS|batchSize|collation|comment|readPref|readConcern)$/
const ENDS_CURSOR = /^(?:toArray|explain|hasNext|next|itcount|size|count|objsLeftInBatch)$/
/** What makes a value, also behind `new`. */
const MAKES_VALUE =
  /^(?:Date|ObjectId|ISODate|UUID|Timestamp|NumberLong|NumberInt|NumberDecimal|Long|Int32|Decimal128)$/
const PLAIN_VALUE = /^(?:true|false|null|undefined)$/
const IS_CALLED = [GIVES_CURSOR, GIVES_DATA, OF_DATABASE, KEEPS_CURSOR, ENDS_CURSOR, MAKES_VALUE, /^getCollection$/]

const SHOWS = /^show[ \t]+(?:dbs|databases|collections|tables|users|roles|profile|logs)$/
/** Letters that nobody sees, and what ends a line for JavaScript alone, like \r and U+2028: also in a text. */
const UNSEEN = /[^\P{C}\t\n]|[^\S\t\n ]/u
/** What hides a word, like $out in "$o" + "ut" or "\x24out", what runs a text, and what gives an object other names. */
const HIDES = /`|=>|\+|\\[xu\d]|[)\]]\s*\(|\bfunction\b|__proto__/
/** What writes or runs code in the database, also as "$\out", which is the same to JavaScript. */
const WRITES = /\$(?:out|merge|function|accumulator|where)/

const NAME = /[A-Za-z_$][\w$]*/y
const TEXT = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/y
const NUMBER = /\d+(?:\.\d+)?(?![\w$.])/y
/** Only ever read where a value begins, so that its first / never divides. Without a quote, and no / in brackets. */
const PATTERN = /\/(?![/*])(?:[^/\\[\]"']|\\[^"']|\[(?:[^\]\\/"']|\\[^"'])+\])+\/[a-z]*/y
const DEEPEST = 50

/** Whether a statement, which stands in one line, is a query as `readsMongo` knows it. */
function isQuery(statement: string): boolean {
  let at = 0
  const take = (word: RegExp | string): string | null => {
    while (statement[at] === ' ' || statement[at] === '\t') at++
    let found: string | null = null
    if (typeof word === 'string') found = statement.startsWith(word, at) ? word : null
    else {
      word.lastIndex = at
      found = word.exec(statement)?.[0] ?? null
    }
    at += found?.length ?? 0
    return found
  }
  /** The name of what is called behind a dot, with its ( taken. */
  const called = (): string => {
    const name = take('.') === null ? null : take(NAME)
    return name !== null && take('(') !== null ? name : ''
  }
  /** Values with a comma between them, until `end`. */
  const values = (end: string, deep: number): boolean => {
    while (take(end) === null) {
      if (!value(deep)) return false
      if (take(',') === null) return take(end) !== null
    }
    return true
  }
  const pairs = (deep: number): boolean => {
    while (take('}') === null) {
      if ((take(NAME) ?? take(TEXT) ?? take(NUMBER)) === null || take(':') === null || !value(deep)) return false
      if (take(',') === null) return take('}') !== null
    }
    return true
  }
  /** The parts of data that is there, by their names. */
  const parts = (): boolean => {
    for (;;) {
      if (take('.') !== null) {
        if (!/^(?!_(?!id$))/.test(take(NAME) ?? '_')) return false
      } else if (take('[') !== null) {
        if ((take(TEXT) ?? take(NUMBER)) === null || take(']') === null) return false
      } else return true
    }
  }
  /** What stands behind `db`: a question to it or to one collection, and what its answer is asked. */
  const query = (deep: number): boolean => {
    const first = take('.') === null ? null : take(NAME)
    if (first === null || first.startsWith('_')) return false
    if (take('(') !== null) {
      if (OF_DATABASE.test(first)) return values(')', deep) && parts()
      if (first !== 'getCollection' || take(TEXT) === null || take(')') === null) return false
    }
    const asks = called()
    if (GIVES_DATA.test(asks)) return values(')', deep) && parts()
    if (!GIVES_CURSOR.test(asks) || !values(')', deep)) return false
    for (;;) {
      const before = at
      if (take('.') === null) return true
      at = before
      const name = called()
      if (ENDS_CURSOR.test(name)) return values(')', deep) && parts()
      if (!KEEPS_CURSOR.test(name) || !values(')', deep)) return false
    }
  }
  const value = (deep: number): boolean => {
    if (deep > DEEPEST) return false
    if (take(TEXT) !== null || take(PATTERN) !== null) return true
    if (take('-') !== null) return take(NUMBER) !== null
    if (take(NUMBER) !== null) return true
    if (take('[') !== null) return values(']', deep + 1)
    if (take('{') !== null) return pairs(deep + 1)
    const name = take(NAME)
    if (name === 'db') return query(deep + 1)
    const made = name === 'new' ? take(NAME) : name
    if (made !== null && MAKES_VALUE.test(made)) return take('(') !== null && values(')', deep + 1)
    return name !== null && PLAIN_VALUE.test(name)
  }
  return take(NAME) === 'db' && query(0) && at === statement.length
}

/**
 * Whether a script only reads: each line, and each part of one between two `;`, is a `show` or one query that begins
 * with `db`. A `;` in a text, a query over several lines, a remark, and any sign between two values are none, so that a
 * `/` stands only where a value begins, and nothing is guessed.
 */
export function readsMongo(script: string): boolean {
  if (UNSEEN.test(script) || HIDES.test(script) || WRITES.test(script.replaceAll('\\', ''))) return false
  // Also in a text: so nothing that is taken for one by mistake calls anything else.
  const calls = [...script.matchAll(/([\w$]+)\s*\(/g)].map(([, name = '']) => name)
  if (!calls.every((name) => IS_CALLED.some((known) => known.test(name)))) return false
  const statements = script
    .split(/[;\n]/)
    .map((statement) => statement.trim())
    .filter(Boolean)
  return statements.length > 0 && statements.every((statement) => SHOWS.test(statement) || isQuery(statement))
}

const ALONE =
  /^--(?:quiet|norc|tls|ssl|ipv6|verbose|retryWrites|tlsAllowInvalidCertificates|tlsAllowInvalidHostnames|json(?:=\w+)?)$/
const VALUED =
  /^(?:-[upf]|--(?:eval|file|username|password|host|port|authenticationDatabase|authenticationMechanism|tlsCAFile|tlsCertificateKeyFile|tlsCRLFile|apiVersion))$/

/**
 * Whether mongosh is only told where to connect, and what `clientStatements` reads: no other option, which could load
 * or start something, and no file behind the address or in its place, whatever its name.
 */
export function onlyConnects(args: readonly string[]): boolean {
  const places: string[] = []
  let isNamed = false
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (!arg.startsWith('-')) {
      places.push(arg)
      continue
    }
    const [name = ''] = arg.split('=')
    isNamed ||= name === '--host'
    if (ALONE.test(arg) || /^-[up]./.test(arg)) continue
    if (!VALUED.test(name)) return false
    // A password that it asks for has no word behind it.
    if (name === arg && !(name === '-p' && /^(?:-|$)/.test(args[n + 1] ?? ''))) n++
  }
  const [place = ''] = places
  // What a variable gives may be a file as well, which it then runs at the server that --host names.
  return places.length < 2 && !/\s|\.(?:[cm]?[jt]s|mongodb)$/i.test(place) && !(isNamed && /[^\w.:/-]/.test(place))
}
