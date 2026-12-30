// What a command of curl, wget, HTTPie, xh or PowerShell sends over the web, as the line itself says it: where to, in which
// way, and whether as somebody. Each program is read by its own rules, because they write the same in many ways: curl
// takes `-sd a=b`, `-da=b` and an address without a scheme, and HTTPie sends as soon as there is an `a=b`. What stands in
// a file that a line only names, like one of curl -K, is not read here.
//
// Of an option that is not known here nobody can say whether the next word is its value: a list of all of them is out of
// date with the next version of a program. So that word counts as both, and nothing gets lost behind it.

export interface WebRequest {
  /** Every address, as it stands there: maybe without a scheme, and with $ where the shell puts something in. */
  addresses: string[]
  /** By what the line says or sends: GET, HEAD, OPTIONS, POST or DELETE. PUT for all else, also what a variable says. */
  method: string
  /** It is done as somebody: with a password, a key, a token or a cookie, wherever the line has it. */
  signed: boolean
}

/**
 * The options of a program that have a value: the letters of the short ones, and the names of the long ones. `alone`:
 * those without one that would else be taken for a shorter form of one of these, like --head for --header.
 */
interface Options {
  letters: string
  names: ReadonlySet<string>
  alone: ReadonlySet<string>
}

const split = (words: string) => new Set(words.split(/\s+/))

const CURL: Options = {
  alone: split('head netrc crlf ftp-ssl ftp-ssl-ccc parallel socks5-gssapi'),
  letters: 'AbcCdDeEFhHKmoPQrtTuUwxXyYz',
  names: split(
    `abstract-unix-socket alt-svc aws-sigv4 cacert capath cert cert-type ciphers config connect-timeout connect-to
    continue-at cookie cookie-jar create-file-mode crlfile curves data data-ascii data-binary data-raw data-urlencode
    delegation dns-interface dns-ipv4-addr dns-ipv6-addr dns-servers doh-url dump-header ech egd-file engine etag-compare
    etag-save expect100-timeout form form-string ftp-account ftp-alternative-to-user ftp-method ftp-port
    ftp-ssl-ccc-mode happy-eyeballs-timeout-ms haproxy-clientip header help hostpubmd5 hostpubsha256 hsts interface
    ip-tos ipfs-gateway json keepalive-cnt keepalive-time key key-type knownhosts krb libcurl limit-rate local-port login-options
    mail-auth mail-from mail-rcpt max-filesize max-redirs max-time netrc-file noproxy oauth2-bearer output output-dir
    parallel-max parallel-max-host pass pinnedpubkey preproxy proto proto-default proto-redir proxy proxy-cacert proxy-capath proxy-cert
    proxy-cert-type proxy-ciphers proxy-crlfile proxy-header proxy-key proxy-key-type proxy-pass proxy-pinnedpubkey
    proxy-service-name proxy-tls13-ciphers proxy-tlsauthtype proxy-tlspassword proxy-tlsuser proxy-user proxy1.0 pubkey
    quote random-file range rate referer request request-target resolve retry retry-delay retry-max-time sasl-authzid
    service-name sigalgs socks4 socks4a socks5 socks5-gssapi-service socks5-hostname speed-limit speed-time stderr
    telnet-option tftp-blksize time-cond tls-max tls13-ciphers tlsauthtype tlspassword tlsuser trace trace-ascii
    trace-config unix-socket upload-file upload-flags url url-query user user-agent variable vlan-priority write-out`,
  ),
}
const WGET: Options = {
  alone: new Set(),
  letters: 'aABDeiIlOoPQRtTUwX',
  names: split(
    `accept accept-regex append-output base bind-address body-data body-file ca-certificate ca-directory certificate
    certificate-type ciphers compression config connect-timeout crl-file cut-dirs default-page directory-prefix
    dns-servers dns-timeout domains egd-file exclude-directories exclude-domains execute follow-tags ftp-password
    ftp-user header hsts-file http-password http-user ignore-tags include-directories input-file level limit-rate
    load-cookies local-encoding max-redirect method output-document output-file password pinnedpubkey post-data post-file
    prefer-family private-key private-key-type progress proxy-password proxy-user quota read-timeout referer regex-type
    reject reject-regex rejected-log remote-encoding report-speed restrict-file-names retry-on-http-error save-cookies
    secure-protocol start-pos timeout tries use-askpass user user-agent wait waitretry warc-dedup warc-file warc-header
    warc-max-size warc-tempdir`,
  ),
}
const HTTPIE: Options = {
  alone: split('form'),
  letters: 'aApPos',
  names: split(
    `auth auth-type boundary cert cert-key cert-key-pass ciphers default-scheme format-options generate history-print
    http-version interface max-headers max-redirects output pretty print proxy raw resolve response-charset
    response-mime session session-read-only ssl style timeout verify`,
  ),
}
/** The letters of curl and the names that count here. Both write the same thing. */
const LONG: Record<string, string> = {
  d: 'data',
  F: 'form',
  T: 'upload-file',
  X: 'request',
  G: 'get',
  I: 'head',
  H: 'header',
  u: 'user',
  b: 'cookie',
  E: 'cert',
  n: 'netrc',
  ':': 'next',
}

/** A header with a password, a key, a token or a cookie, or one that a variable gives whole. */
const OF_SOMEBODY =
  /^["']?(?:[$`]|(?:proxy-)?authorization|cookie|[\w-]*(?:token|api-?key|secret))(?:["']?\s*[:=]|\W|$)/im
/**
 * What names a password, a key or a token wherever it stands in a line: in the address, in what is sent, or as the
 * variable that gives it. The token of a page is how one reads on, and no key.
 */
const NAMES_KEY: readonly RegExp[] = [
  /authorization["']?\s*[:=]|api[-_]?key|x-[\w-]{0,60}token/i,
  /(?:(?<!page[-_]?)token|secret|passw(?:or)?d|passphrase|credentials?)["'\\\]]*\s*:?[:=]/i,
  /[?&](?:key|auth|sig|signature)=/i,
  /[$][\w:{]*(?:token|secret|passw(?:or)?d|key)\b/i,
]
const namesKey = (text: string): boolean => NAMES_KEY.some((pattern) => pattern.test(text))
/** What stands elsewhere: in a variable, in a file or in what is piped in, or a table of PowerShell. */
const ELSEWHERE = /[$`]|(?:^|=)@/
/** An address with a name or a password before its host. */
const NAMES_USER = /^["']?(?:[a-z][\w+.-]*:\/\/)?[^/?#@\s]+@/i

/** An option of a line: its name without dashes, a letter for a short one, and what it is given. */
interface Given {
  name: string
  value: string
}

/** Another word of a line. `maybe`: it stands behind an option that is not known, so it may be the value of that. */
interface Word {
  text: string
  maybe: boolean
  /** That option is a shorter form of one with a value, as far as anybody knows: then it hardly is a word of its own. */
  hardly?: boolean
}
interface Line {
  given: Given[]
  words: Word[]
}

function read(args: readonly string[], options: Options): Line {
  const { letters, names, alone } = options
  const given: Given[] = []
  const words: Word[] = []
  let maybe = -1
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (arg === '--') {
      words.push(...args.slice(n + 1).map((text) => ({ text, maybe: false })))
      break
    }
    const [, long, joined] = /^--([^=]+)(?:=(.*))?$/s.exec(arg) ?? []
    if (long !== undefined) {
      const name = nameOf(long, options)
      const isValued = names.has(plainName(long))
      if (joined !== undefined || alone.has(name)) given.push({ name, value: joined ?? '' })
      else given.push({ name, value: args[n + 1] ?? '' })
      if (joined === undefined && isValued) n++
      else if (joined === undefined && !alone.has(name)) maybe = n + 1
      continue
    }
    if (!/^-./.test(arg)) {
      words.push({ text: arg, maybe: n === maybe })
      continue
    }
    // Letters together, up to one with a value, which is the rest of the word or the next one.
    for (let at = 1; at < arg.length; at++) {
      const name = arg[at] ?? ''
      const isValued = letters.includes(name)
      given.push({ name, value: isValued ? arg.slice(at + 1) || (args[++n] ?? '') : '' })
      if (isValued) break
    }
  }
  return { given, words }
}

/** --expand-data of curl is --data with variables. */
const plainName = (long: string) => long.replace(/^expand-/, '')

/** A long option may be written shorter, as long as only one begins so. */
function nameOf(long: string, { names, alone }: Options): string {
  const name = plainName(long)
  if (names.has(name) || alone.has(name)) return name
  const [only, ...others] = [...names].filter((one) => one.startsWith(name))
  return only !== undefined && others.length === 0 ? only : name
}

/** What a variable names may be anything, so it counts as what changes something, like every method not known here. */
const methodOf = (said: string): string =>
  /^[=:"'\s]*(get|head|options|post|delete)["'\s]*$/i.exec(said)?.[1]?.toUpperCase() ?? 'PUT'

/** Each way to ask once, however often the line says it: requests of the same addresses differ in nothing else. */
const eachOnce = (requests: readonly WebRequest[]): WebRequest[] => [
  ...new Map(requests.map((request) => [`${request.method} ${request.signed}`, request])).values(),
]

/** Each request of a line of curl: one, or more with --next between them. */
function ofCurl({ given, words }: Line): WebRequest[] {
  // Which address stands after which --next does not matter: all of them get the most that one does.
  const parts: Given[][] = [[]]
  for (const { name, value } of given) {
    const long = Object.hasOwn(LONG, name) ? (LONG[name] ?? name) : name
    if (long === 'next') parts.push([])
    else parts.at(-1)?.push({ name: long, value })
  }
  const addresses = [...words.map(({ text }) => text), ...urlsOf(given)].map((address) => broughtHere(address, given))
  const requests = parts.map((options) => {
    const value = (name: string) => options.findLast((one) => one.name === name)?.value
    const has = (pattern: RegExp) => options.some(({ name }) => pattern.test(name))
    const said = value('request')
    const sent = has(/^upload-file$/) ? 'PUT' : has(/^(?:data(?:-.+)?|json|form(?:-string)?)$/) ? 'POST' : 'GET'
    const method = said !== undefined ? methodOf(said) : has(/^head$/) ? 'HEAD' : has(/^get$/) ? 'GET' : sent
    const headers = options.flatMap(({ name, value }) => (name === 'header' ? [value] : [])).join('\n')
    const signed = has(/^(?:user|oauth2-bearer|aws-sigv4|cookie|cert|netrc.*)$/) || OF_SOMEBODY.test(headers)
    // An upload changes what is there, whatever the line calls it.
    return { addresses, method: sent === 'PUT' && method !== 'DELETE' ? 'PUT' : method, signed }
  })
  return eachOnce(requests)
}
const urlsOf = (given: readonly Given[]) => given.flatMap(({ name, value }) => (name === 'url' ? [value] : []))

const THIS_COMPUTER = /^(?:localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i

/**
 * An address of curl as it is where --resolve or --connect-to says that its name is this computer, and nothing else that
 * it is another one. Not through another server, which finds the name itself, nor with settings from a file.
 */
function broughtHere(address: string, given: readonly Given[]): string {
  const [all = '', scheme = '', name = '', port = /^https$/i.test(scheme) ? '443' : '80'] =
    /^["']?(https?):\/\/([\w.-]+)(?::(\d+))?(?=[/?#]|$)/i.exec(address) ?? []
  if (all === '' || given.some(({ name }) => /^(?:[xK]|config|(?:pre)?proxy|socks.*|doh-url)$/.test(name)))
    return address
  const isIt = (host: string, at: string) =>
    (host === '*' || host.toLowerCase() === name.toLowerCase()) && (at === '*' || at === port)
  const places = given.flatMap(({ name: option, value }) => {
    if (option === 'resolve') {
      const [, host = '', at = '', to = ''] = /^\+?([^:]+):(\d+):(.+)$/.exec(value) ?? []
      return isIt(host, at) ? to.split(',') : []
    }
    if (option !== 'connect-to') return []
    const [, host = '', at = '', to = ''] = /^([^:]*):(\d*):(\[[^\]]*\]|[^:]*):\d*$/.exec(value) ?? []
    return to !== '' && isIt(host || '*', at || '*') ? [to] : []
  })
  const isHere = places.length > 0 && places.every((place) => THIS_COMPUTER.test(place))
  return isHere ? `${scheme}://localhost:${port}${address.slice(all.length)}` : address
}

function ofWget(args: readonly string[]): WebRequest[] {
  // -nv, -nH and the like are options of their own.
  const { given, words } = read(
    args.filter((arg) => !/^-n./.test(arg)),
    WGET,
  )
  const said = given.findLast(({ name }) => name === 'method')?.value
  const sends = given.some(({ name }) => /^(?:post|body)-(?:data|file)$/.test(name))
  const headers = given.flatMap(({ name, value }) => (name === 'header' ? [value] : [])).join('\n')
  const signed =
    given.some(({ name }) => /^(?:(?:http-)?(?:user|password)|load-cookies|certificate)$/.test(name)) ||
    OF_SOMEBODY.test(headers)
  return [
    {
      addresses: words.map(({ text }) => text),
      method: said === undefined ? (sends ? 'POST' : 'GET') : methodOf(said),
      signed,
    },
  ]
}

/** What divides an item of HTTPie: a=b, a:=1 and a@file are sent, a==b is part of the address, and a:b is a header. */
const ITEM = /^(?:\\.|[^\\=:@])*(==|:=|=|@|:)/s

/** Headers that no host is called like, so that a variable behind one is no port. */
const HEADERS = split(
  `accept accept-encoding accept-language authorization content-type cookie proxy-authorization user-agent x-api-key
  x-auth-token`,
)
/**
 * What can only be an item, like q==x, Accept:json or photo@./x.png, and no address: what stands where that has its host
 * could be none. me:pw@example.com, me@example.com and example:$PORT may be both, so they are not meant.
 */
function isOnlyItem(word: string): boolean {
  const [host = ''] = word.replace(/^["']/, '').split(/[/?#]/, 1)
  if (host.includes('@')) return /@(?:\.{1,2}|~)?$/.test(host) && word.includes('/')
  const [, name = '', sign, value = ''] = /^([^:=$`]+)(:=|=|:)(.*)$/s.exec(host) ?? []
  if (sign !== ':') return sign !== undefined
  return /^[\w-]+$/.test(name) && (HEADERS.has(name.toLowerCase()) || /^[^\d$`]/.test(value))
}
/** What is an address and no item, although it has a colon: with a scheme, or of this computer. */
const ONLY_ADDRESS =
  /^["']?(?:[a-z][\w+.-]*:\/\/|[:[]|(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|host\.docker\.internal)(?:[:/]|$))/i

/** One way in which the words of HTTPie may be meant. `sends` and `signed`: what the items behind the address do. */
interface Meant {
  method?: string
  address: string
  sends: boolean
  signed: boolean
}

/**
 * The words of a line of HTTPie in each way that they may be meant, because their order says what they are: a method of
 * letters or none, the address, and then the items. A variable may be the method or the address, and what stands before
 * the address and is neither has to be the value of an option. A line can have thousands of words that are not known, so
 * each word is looked at once, for what the words before it may say and what those behind it do.
 */
function eachWay(words: readonly Word[]): Meant[] {
  const behind: { sends: boolean; signed: boolean; sure: string | undefined }[] = []
  let last = { sends: false, signed: false, sure: undefined as string | undefined }
  for (const { text, maybe } of words.toReversed()) {
    behind.push(last)
    last = {
      sends: last.sends || /^(?::?=|@)$/.test(ITEM.exec(text)?.[1] ?? ''),
      signed: last.signed || OF_SOMEBODY.test(text),
      sure: maybe ? last.sure : text,
    }
  }
  behind.reverse()

  const ways: Meant[] = []
  // What the words before may say as the method, and whether one of them surely is no value of an option.
  let methods = new Set<string>()
  let byVariable = false
  let hasSure = false
  for (const [at, { text, maybe }] of words.entries()) {
    const { sure, ...items } = behind[at] ?? last
    const isName = /^[A-Za-z]+$/.test(text)
    const isVariable = /^["']?[$`]/.test(text)
    const isMethod = sure !== undefined && (isName || (isVariable && (!ITEM.test(sure) || ONLY_ADDRESS.test(sure))))
    if (!hasSure && !isMethod) ways.push({ address: text, ...items })
    for (const method of methods) ways.push({ method, address: text, ...items })
    if (byVariable && !methods.has('PUT') && !isOnlyItem(text)) ways.push({ method: 'PUT', address: text, ...items })
    if (maybe && hasSure) continue
    if (!maybe) {
      // The second word that is no value of an option is the address at the latest.
      if (hasSure) break
      hasSure = true
      methods = new Set()
      byVariable = false
    }
    if (isName) methods.add(methodOf(text))
    if (isVariable) byVariable = true
  }
  return ways
}

function ofHttpie(args: readonly string[], hasInput: boolean): WebRequest[] {
  const line = read(args, HTTPIE)
  const has = (pattern: RegExp) => line.given.some(({ name }) => pattern.test(name))
  if (has(/^(?:offline|curl)$/)) return []
  const sendsAll = (hasInput && !has(/^(?:ignore-stdin|I)$/)) || has(/^raw$/)
  const isSigned = has(/^(?:a|auth|session.*|cert)$/)
  return eachWay(line.words).map(({ method, address, sends, signed }) => ({
    addresses: [address],
    method: method ?? (sendsAll || sends ? 'POST' : 'GET'),
    signed: isSigned || signed,
  }))
}

/** curl with the words of HTTPie. */
function ofCurlie(args: readonly string[]): WebRequest[] {
  const { given, words } = read(args, CURL)
  // At most a few of them, as each counts once.
  const own = ofCurl({ given, words: [] })
  const requests = eachWay(words).flatMap(({ method, address, sends, signed }) =>
    own.map((request) => ({
      addresses: [address],
      method: request.method === 'GET' ? (method ?? (sends ? 'POST' : 'GET')) : request.method,
      signed: request.signed || signed,
    })),
  )
  const addresses = urlsOf(given)
  return [...requests, ...eachOnce([...own, ...requests]).map((request) => ({ ...request, addresses }))]
}

/** The options of PowerShell that have a value, and those without one. */
const VALUES = split(
  `authentication body certificate certificatethumbprint connectiontimeoutseconds contenttype credential custommethod
  erroraction errorvariable form headers httpversion infile informationaction informationvariable maximumfollowrellink
  maximumredirection maximumretrycount method operationtimeoutseconds outbuffer outfile outvariable pipelinevariable
  progressaction proxy proxycredential responseheadersvariable retryintervalsec sessionvariable sslprotocol
  statuscodevariable timeoutsec token transferencoding unixsocket uri useragent warningaction warningvariable websession
  cm ea ev infa iv ob ov pv wa wv`,
)
const SWITCHES = split(
  `usebasicparsing skipcertificatecheck noproxy disablekeepalive usedefaultcredentials passthru resume
  skiphttperrorcheck skipheadervalidation preserveauthorizationonredirect preservehttpmethodonredirect
  allowunencryptedauthentication allowinsecureredirect followrellink proxyusedefaultcredentials verbose debug`,
)
/** Each may be written shorter, down to where another one begins the same. */
const isShort = (name: string, long: string, least: number) => name.length >= least && long.startsWith(name)

function ofPowerShell(args: readonly string[]): WebRequest[] {
  const given: Given[] = []
  const words: Word[] = []
  let maybe = -1
  let hardly = -1
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    const [, name = '', joined] = /^-([A-Za-z]+)(?::(.*))?$/s.exec(arg) ?? []
    const low = name.toLowerCase()
    if (low === '') words.push({ text: arg, maybe: n === maybe, hardly: n === hardly })
    else if (joined !== undefined || SWITCHES.has(low)) given.push({ name: low, value: joined ?? '' })
    else {
      given.push({ name: low, value: args[n + 1] ?? '' })
      if (VALUES.has(low)) n++
      else {
        maybe = n + 1
        const begins = (one: string) => one.startsWith(low)
        if ([...VALUES].some(begins) && ![...SWITCHES].some(begins)) hardly = n + 1
      }
    }
  }
  const value = (long: string, least: number) => given.findLast(({ name }) => isShort(name, long, least))?.value
  const said = value('method', 2) ?? value('custommethod', 2) ?? given.find(({ name }) => name === 'cm')?.value
  const puts = value('infile', 3) !== undefined
  const sends = puts || value('body', 1) !== undefined || value('form', 2) !== undefined
  const uri = value('uri', 2)
  const addresses = uri === undefined ? mayBeAddress(words) : [uri]
  const headers = value('headers', 1)
  const signed =
    (headers !== undefined && headers !== '') ||
    value('credential', 2) !== undefined ||
    value('token', 2) !== undefined ||
    value('websession', 1) !== undefined ||
    given.some(({ name }) => isShort(name, 'usedefaultcredentials', 4))
  const method = said === undefined ? (sends ? 'POST' : 'GET') : methodOf(said)
  return [{ addresses, method, signed }]
}

/**
 * The words of a line of PowerShell that may be its address: the first one that is surely no value of an option, and all
 * before it. The value of a shorter form, like Post in `-Met Post`, counts only where there is nothing else.
 */
function mayBeAddress(words: readonly Word[]): string[] {
  const first = words.findIndex(({ maybe }) => !maybe)
  const all = first < 0 ? words : words.slice(0, first + 1)
  const likely = all.filter(({ hardly }) => !hardly)
  const some = likely.length > 0 ? likely : all
  const like = some.filter(({ text, maybe }) => !maybe || /[.:/$`]|^localhost$/i.test(text))
  return (like.length > 0 ? like : some).map(({ text }) => text)
}

/**
 * Whether what is called curl or wget may be Invoke-WebRequest, by what that needs to send something: -Method, also
 * shorter, or another whole name. -fo of curl is -f and -o, and -me of wget is -m and -e, so what follows counts too.
 */
function isInPowerShell(args: readonly string[]): boolean {
  return args.some((arg, n) => {
    const [, name = '', joined] = /^-([A-Za-z]+)(?::(.*))?$/s.exec(arg) ?? []
    const low = name.toLowerCase()
    if (/^(?:method|body|infile|uri)$/.test(low)) return true
    return (
      isShort(low, 'method', 2) &&
      /^["']?(?:[$`(]|(?:post|put|patch|delete|merge)\b)/i.test(joined ?? args[n + 1] ?? '')
    )
  })
}
/** Those of its options that curl would take for -T, an upload. */
const NO_UPLOAD = /^-(?:TimeoutSec|TransferEncoding)$/i

/** The programs that it knows. */
export const WEB: ReadonlySet<string> = split(
  'curl wget wget2 http https xh xhs curlie invoke-restmethod irm invoke-webrequest iwr',
)

/** What there is beside the words of a command. `hasInput`: something is piped into it. `line`: all that it stands in. */
export interface Beside {
  hasInput?: boolean
  line?: string
}

/**
 * The requests that a command makes. What is piped into it HTTPie sends, and where a part of it stands elsewhere, like in
 * a variable that the line sets before, a key that the whole line names may be in that. In Windows PowerShell
 * curl and wget are other names of Invoke-WebRequest, so they are read as that too where they have its options.
 */
export function webRequests(program: string, args: readonly string[], beside: Beside = {}): WebRequest[] {
  const { hasInput = false, line = '' } = beside
  const isElsewhere = hasInput || args.some((arg) => ELSEWHERE.test(arg))
  const isSigned = namesKey(args.join(' ')) || (isElsewhere && namesKey(line))
  const requests = waysOf(args).flatMap((words) => requestsOf(program, words, hasInput))
  return requests.map((request) => ({
    ...request,
    signed: request.signed || isSigned || request.addresses.some((address) => NAMES_USER.test(address)),
  }))
}

/** The most ways to read a line with words like ${name:+-d x}: each once with what stands in it, and once without. */
const MOST_WAYS = 16

/** The words of a command as it gets them: as they stand there where nobody can say which words are of a ${name:+…}. */
function waysOf(args: readonly string[]): (readonly string[])[] {
  const opened = (text: string) => text.split('{').length - text.split('}').length
  let ways: string[][] = [[]]
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    const [, first] = /^\$\{\w+:?\+(.*)$/s.exec(arg) ?? []
    if (first === undefined) {
      for (const way of ways) way.push(arg)
      continue
    }
    const words = [first]
    for (let open = 1 + opened(first); open > 0 && n + 1 < args.length; open += opened(words.at(-1) ?? ''))
      words.push(args[++n] ?? '')
    const last = words.pop() ?? ''
    if (!last.endsWith('}') || ways.length === MOST_WAYS) return [args]
    const inside = [...words, last.slice(0, -1)].filter((word) => word !== '')
    ways = ways.flatMap((way) => [way, [...way, ...inside]])
  }
  return ways
}

function requestsOf(program: string, args: readonly string[], hasInput: boolean): WebRequest[] {
  if (/^(?:invoke-|irm$|iwr$)/.test(program)) return ofPowerShell(args)
  // Which of both it is the line does not say for sure, so it counts as both.
  const other = /^(?:curl|wget)$/.test(program) && isInPowerShell(args) ? ofPowerShell(args) : []
  if (program === 'curl') {
    const own = args.filter((arg) => !NO_UPLOAD.test(arg))
    return [...ofCurl(read(own, CURL)), ...other]
  }
  if (program === 'curlie') return ofCurlie(args)
  if (program.startsWith('wget')) return [...ofWget(args), ...other]
  return ofHttpie(args, hasInput)
}

/** The host of an address, also of one without a scheme, in small letters. */
export const hostOf = (address: string): string =>
  address
    .replace(/^["']/, '')
    .replace(/^[a-z][\w+.-]*:\/\//i, '')
    .replace(/^[^@/?#]*@/, '')
    .replace(/(?!^)[:/?#].*$/s, '')
    .toLowerCase()
