// What a command of curl, wget, HTTPie, xh or PowerShell sends over the web, as the line itself says it: where to, in which
// way, and whether as somebody. Each program is read by its own rules, because they write the same in many ways: curl
// takes `-sd a=b`, `-da=b` and an address without a scheme, and HTTPie sends as soon as there is an `a=b`. What stands in
// a file that a line only names, like one of curl -K, is not read here.

export interface WebRequest {
  /** Every address, as it stands there: maybe without a scheme, and with $ where the shell puts something in. */
  addresses: string[]
  /** GET, POST, …, by what the line says or sends. PUT where a variable says it, which may be anything. */
  method: string
  /** It is done as somebody: with a password, a key, a token or a cookie. */
  signed: boolean
}

/**
 * The options of a program that have a value: the letters of the short ones, and the names of the long ones. `alone`:
 * those without one whose name begins one of these, like --head beside --header.
 */
interface Options {
  letters: string
  names: ReadonlySet<string>
  alone: ReadonlySet<string>
}

const split = (words: string) => new Set(words.split(/\s+/))

const CURL: Options = {
  alone: split('head netrc crlf ftp-ssl-ccc'),
  letters: 'AbcCdDeEFhHKmoPQrtTuUwxXyYz',
  names: split(
    `abstract-unix-socket alt-svc aws-sigv4 cacert capath cert cert-type ciphers config connect-timeout connect-to
    continue-at cookie cookie-jar create-file-mode crlfile curves data data-ascii data-binary data-raw data-urlencode
    delegation dns-interface dns-ipv4-addr dns-ipv6-addr dns-servers doh-url dump-header ech egd-file engine etag-compare
    etag-save expect100-timeout form form-string ftp-account ftp-alternative-to-user ftp-method ftp-port
    ftp-ssl-ccc-mode happy-eyeballs-timeout-ms haproxy-clientip header help hostpubmd5 hostpubsha256 hsts interface
    ip-tos ipfs-gateway json keepalive-cnt keepalive-time key key-type krb libcurl limit-rate local-port login-options
    mail-auth mail-from mail-rcpt max-filesize max-redirs max-time netrc-file noproxy oauth2-bearer output output-dir
    parallel-max pass pinnedpubkey preproxy proto proto-default proto-redir proxy proxy-cacert proxy-capath proxy-cert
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

const VARIES = /[$`]/
/** A header with a password, a key, a token or a cookie, or one that a variable gives whole. */
const OF_SOMEBODY =
  /^["']?(?:[$`]|(?:proxy-)?authorization|cookie|[\w-]*(?:token|api-?key|secret))(?:["']?\s*[:=]|\W|$)/im

/** An option of a line: its name without dashes, a letter for a short one, and what it is given. */
interface Given {
  name: string
  value: string
}

/** The options and the other words of a line. */
function read(args: readonly string[], options: Options): { given: Given[]; words: string[] } {
  const { letters, names } = options
  const given: Given[] = []
  const words: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    if (arg === '--') {
      words.push(...args.slice(n + 1))
      break
    }
    const [, long, joined] = /^--([^=]+)(?:=(.*))?$/s.exec(arg) ?? []
    if (long !== undefined) {
      const name = nameOf(long, options)
      given.push({ name, value: joined ?? (names.has(name) ? (args[++n] ?? '') : '') })
      continue
    }
    if (!/^-./.test(arg)) {
      words.push(arg)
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

/** A long option may be written shorter, as long as only one begins so. --expand-data of curl is --data with variables. */
function nameOf(long: string, { names, alone }: Options): string {
  const name = long.replace(/^expand-/, '')
  if (names.has(name) || alone.has(name)) return name
  const [only, ...others] = [...names].filter((one) => one.startsWith(name))
  return only !== undefined && others.length === 0 ? only : name
}

/** What a variable names may be anything, so it counts as what changes something. */
const methodOf = (said: string): string => {
  const name = said.replace(/^[=:"'\s]+/, '')
  return VARIES.test(name) ? 'PUT' : (/^[A-Za-z]+/.exec(name)?.[0] ?? '').toUpperCase()
}

/** Each request of a line of curl: one, or more with --next between them. */
function ofCurl(args: readonly string[], more: (words: string[]) => string[] = (words) => words): WebRequest[] {
  const { given, words } = read(args, CURL)
  // Which address stands after which --next does not matter: all of them get the most that one does.
  const parts: Given[][] = [[]]
  for (const { name, value } of given) {
    const long = Object.hasOwn(LONG, name) ? (LONG[name] ?? name) : name
    if (long === 'next') parts.push([])
    else parts.at(-1)?.push({ name: long, value })
  }
  const addresses = [...more(words), ...given.flatMap(({ name, value }) => (name === 'url' ? [value] : []))]
  return parts.map((options) => {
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
  return [{ addresses: words, method: said === undefined ? (sends ? 'POST' : 'GET') : methodOf(said), signed }]
}

/** What divides an item of HTTPie: a=b, a:=1 and a@file are sent, a==b is part of the address, and a:b is a header. */
const ITEM = /^(?:\\.|[^\\=:@])*(==|:=|=|@|:)/s

function itemsOf([first = '', ...rest]: readonly string[]): { method?: string; address: string; items: string[] } {
  // A word of letters alone before the address is the method.
  const isMethod = (/^[A-Za-z]+$/.test(first) || /^["']?\$/.test(first)) && rest.length > 0
  const [address = '', ...items] = isMethod ? rest : [first, ...rest]
  return { ...(isMethod ? { method: methodOf(first) } : {}), address, items }
}
const sendsItems = (items: readonly string[]) => items.some((item) => /^(?::?=|@)$/.test(ITEM.exec(item)?.[1] ?? ''))

function ofHttpie(args: readonly string[], hasInput: boolean): WebRequest[] {
  const { given, words } = read(args, HTTPIE)
  if (given.some(({ name }) => name === 'offline' || name === 'curl')) return []
  const { method, address, items } = itemsOf(words)
  const reads = hasInput && !given.some(({ name }) => name === 'ignore-stdin' || name === 'I')
  const sends = reads || sendsItems(items) || given.some(({ name }) => name === 'raw')
  const signed =
    given.some(({ name }) => /^(?:a|auth|session.*|cert)$/.test(name)) || items.some((item) => OF_SOMEBODY.test(item))
  return [{ addresses: address ? [address] : [], method: method ?? (sends ? 'POST' : 'GET'), signed }]
}

/** curl with the words of HTTPie. */
function ofCurlie(args: readonly string[]): WebRequest[] {
  const { method, address, items } = itemsOf(read(args, CURL).words)
  const sent = method ?? (sendsItems(items) ? 'POST' : null)
  return ofCurl(args, () => (address ? [address] : [])).map((request) => ({
    ...{ ...request, method: sent && request.method === 'GET' ? sent : request.method },
    signed: request.signed || items.some((item) => OF_SOMEBODY.test(item)),
  }))
}

/** The options of PowerShell without a value. */
const SWITCHES = split(
  `usebasicparsing skipcertificatecheck noproxy disablekeepalive usedefaultcredentials passthru resume
  skiphttperrorcheck skipheadervalidation preserveauthorizationonredirect preservehttpmethodonredirect
  allowunencryptedauthentication allowinsecureredirect followrellink proxyusedefaultcredentials verbose debug`,
)
/** Each may be written shorter, down to where another one begins the same. */
const isShort = (name: string, long: string, least: number) => name.length >= least && long.startsWith(name)

function ofPowerShell(args: readonly string[]): WebRequest[] {
  const given: Given[] = []
  const words: string[] = []
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? ''
    const [, name = '', joined] = /^-([A-Za-z]+)(?::(.*))?$/s.exec(arg) ?? []
    const low = name.toLowerCase()
    if (low === '') words.push(arg)
    else if (joined !== undefined) given.push({ name: low, value: joined })
    else given.push({ name: low, value: [...SWITCHES].some((one) => one.startsWith(low)) ? '' : (args[++n] ?? '') })
  }
  const value = (long: string, least: number) => given.findLast(({ name }) => isShort(name, long, least))?.value
  const said = value('method', 2) ?? value('custommethod', 2) ?? given.find(({ name }) => name === 'cm')?.value
  const puts = value('infile', 3) !== undefined
  const sends = puts || value('body', 1) !== undefined || value('form', 2) !== undefined
  const address = value('uri', 2) ?? words[0]
  const headers = value('headers', 1)
  const signed =
    (headers !== undefined && headers !== '') ||
    value('credential', 2) !== undefined ||
    value('token', 2) !== undefined ||
    value('websession', 1) !== undefined ||
    given.some(({ name }) => isShort(name, 'usedefaultcredentials', 4))
  const method = said === undefined ? (sends ? 'POST' : 'GET') : methodOf(said)
  return [{ addresses: address ? [address] : [], method, signed }]
}

/** The programs that it knows. */
export const WEB: ReadonlySet<string> = split(
  'curl wget wget2 http https xh xhs curlie invoke-restmethod irm invoke-webrequest iwr',
)

/**
 * The requests that a command makes. `hasInput`: something is piped into it, which HTTPie sends. In Windows PowerShell
 * curl and wget are other names of Invoke-WebRequest, so they are read as that where they have its options.
 */
export function webRequests(program: string, args: readonly string[], hasInput = false): WebRequest[] {
  if (/^(?:invoke-|irm$|iwr$)/.test(program)) return ofPowerShell(args)
  if (/^(?:curl|wget)$/.test(program) && args.some((arg) => /^-(?:method|body|infile|uri)(?::|$)/i.test(arg)))
    return ofPowerShell(args)
  if (program === 'curl') return ofCurl(args)
  if (program === 'curlie') return ofCurlie(args)
  if (program.startsWith('wget')) return ofWget(args)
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
