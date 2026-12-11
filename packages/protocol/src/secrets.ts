// Passwords and keys that an agent writes in the chat, as the owner decided on 2026-12-10 (5a). Vecdo keeps each value
// as a secret of the task first, so that nothing is lost, and then stores and shows the words with "🔑 name (hidden)" in
// its place, so that the value reaches neither the database nor the chat. Only clear shapes count: keys and tokens of a
// known format, and values after words like password, secret, token or api_key with ":" or "=". Commit SHAs, UUIDs,
// hashes of lockfiles, base64 of images, links without a password and code that only names a variable stay as they are.
// No pattern may start again inside a long word, which would take time that grows with the square of its length.

/** A slash of a link, also as \/, as PHP writes it in JSON. */
const S = String.raw`\\{0,2}/`

/** What the link of a webhook of Office goes on with: not the bracket, the quote or the full stop after it. */
const REST_OF_LINK = String.raw`[^\s"'<>()\x60]{9,1023}[^\s"'<>()\x60.,;:!?]`

/**
 * Keys and tokens with a known format, hidden as a whole wherever they appear, each with a name for what it is. The chat
 * uses them too. Each one has an end, so that none looks further than a secret can be long, and each one that the chat
 * should hide while it is still coming has its start in `MAY_BEGIN`.
 */
export const KEY_SHAPES: { find: RegExp; name: string }[] = [
  // Also of PGP, and no longer than a key, so that a start without its end takes no time.
  {
    find: /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,20000}?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/g,
    name: 'private-key',
  },
  // The private lines of a key of PuTTY.
  { find: /Private-Lines:\s*\d+\r?\n(?:[A-Za-z0-9+/=]{16,}\r?\n?){1,100}/g, name: 'private-key' },
  { find: /\bsk-ant-[A-Za-z0-9_-]{20,512}/g, name: 'anthropic-key' },
  { find: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,512}/g, name: 'openai-key' },
  { find: /\bgh[pousr]_[A-Za-z0-9]{30,255}\b/g, name: 'github-token' },
  { find: /\bgithub_pat_[A-Za-z0-9_]{40,255}\b/g, name: 'github-token' },
  { find: /\bglpat-[A-Za-z0-9_-]{20,255}/g, name: 'gitlab-token' },
  { find: /\bxox[abposre]-[A-Za-z0-9-]{10,255}/g, name: 'slack-token' },
  { find: /\bxapp-\d-[A-Za-z0-9-]{10,255}/g, name: 'slack-token' },
  { find: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, name: 'aws-access-key' },
  { find: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, name: 'google-api-key' },
  { find: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,255}\b/g, name: 'stripe-key' },
  { find: /\bwhsec_[A-Za-z0-9+/=]{20,255}/g, name: 'stripe-webhook-secret' },
  { find: /\bnpm_[A-Za-z0-9]{36}\b/g, name: 'npm-token' },
  { find: /\bhf_[A-Za-z0-9]{30,255}\b/g, name: 'huggingface-token' },
  // The token of a Telegram bot.
  { find: /(?<!\d)\d{8,10}:AA[A-Za-z0-9_-]{30,255}/g, name: 'telegram-bot-token' },
  // A JWT, also one that was cut after its second part.
  { find: /\beyJ[A-Za-z0-9_-]{10,4096}\.eyJ[A-Za-z0-9_-]{10,8192}(?:\.[A-Za-z0-9_-]{0,4096})?/g, name: 'token' },
  // The sign-in of Google, which Vecdo never keeps: an access token and a refresh token.
  { find: /\bya29\.[A-Za-z0-9_-]{20,2048}/g, name: 'google-sign-in' },
  { find: /(?<![\w/])1\/\/0[A-Za-z0-9_-]{20,2048}/g, name: 'google-sign-in' },
  // Links of webhooks, which post with nothing else: of Slack, Discord, Office and Zapier.
  {
    find: new RegExp(
      String.raw`https:${S}${S}hooks\.slack\.com${S}(?:services|workflows|triggers)${S}[\w/\\-]{8,255}`,
      'g',
    ),
    name: 'slack-webhook',
  },
  {
    find: new RegExp(
      String.raw`https:${S}${S}(?:ptb\.|canary\.)?discord(?:app)?\.com${S}api${S}webhooks${S}\d{1,32}${S}[\w-]{20,255}`,
      'g',
    ),
    name: 'discord-webhook',
  },
  // The name of the organisation in front is at most 27 characters long.
  {
    find: new RegExp(String.raw`https:${S}${S}[\w.-]{1,32}\.webhook\.office\.com${S}${REST_OF_LINK}`, 'g'),
    name: 'teams-webhook',
  },
  {
    find: new RegExp(String.raw`https:${S}${S}outlook\.office(?:365)?\.com${S}webhook${S}${REST_OF_LINK}`, 'g'),
    name: 'teams-webhook',
  },
  {
    find: new RegExp(String.raw`https:${S}${S}hooks\.zapier\.com${S}hooks${S}catch${S}[\w/\\-]{6,255}`, 'g'),
    name: 'zapier-webhook',
  },
  { find: /\bAGE-SECRET-KEY-1[0-9A-Z]{50,255}/g, name: 'age-key' },
  { find: /\bGOCSPX-[A-Za-z0-9_-]{20,255}/g, name: 'google-client-secret' },
]

/** What stands in the chat for a value that Vecdo kept as a secret of the task. */
export const secretMark = (name: string): string => `🔑 ${name} (hidden)`

/** What stands for a sign-in of Claude, ChatGPT or Google, which Vecdo never keeps (AGENTS.md). */
export const SIGN_IN_MARK = '[hidden sign-in]'

/** What stands for a kept value inside a link, where a space would break the link. */
export const IN_LINK_MARK = '•••'

/** What stands for a value that could not be kept, like on a full disk: hidden all the same. */
export const NOT_KEPT_MARK = '[hidden]'

/**
 * Keeps a value as a secret of the task before it is hidden, and gives its name: the same name again for the same value.
 * `name` is what it seems to be, like "db-password", and `note` the words before it. `null`: it could not be kept.
 */
export type Keep = (value: string, name: string, note: string) => string | null

/** The words of base64url, as in a JSON web token, with web APIs alone, so that apps on a phone can use it too. */
function fromBase64Url(text: string): string {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const bytes = Uint8Array.from(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)), (letter) =>
    letter.charCodeAt(0),
  )
  return new TextDecoder().decode(bytes)
}

/** Whether a value is a sign-in of Claude, ChatGPT or Google, which the app never reads or keeps. */
export function isSignIn(value: string): boolean {
  if (/^(?:sk-ant-oat|ya29\.|1\/\/0)/.test(value)) return true
  const [head, payload] = value.split('.')
  if (!head?.startsWith('eyJ') || !payload) return false
  try {
    const claims: unknown = JSON.parse(fromBase64Url(payload))
    if (typeof claims !== 'object' || claims === null) return false
    const { iss, aud } = claims as { iss?: unknown; aud?: unknown }
    return /openai\.com|chatgpt\.com|accounts\.google\.com|googleapis\.com|anthropic\.com|claude\.ai/i.test(
      `${String(iss ?? '')} ${JSON.stringify(aud ?? '')}`,
    )
  } catch {
    return false
  }
}

/** The words that name a secret, at the end of a name like DB_PASSWORD, githubToken, api_key or client_secret. */
const SECRET_WORD =
  '(?:pass(?:word|wd|code|phrase)|secret[_-]?key|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)'

/**
 * A name that ends in one of them, not after a dot like config.token, or "စကားဝှက်". At most 60 characters, so that
 * words that stream in need to wait for so many at most (`HOLD`).
 */
const NAME = String.raw`(?<![\p{L}\p{N}_.$-])([\p{L}\p{N}_-]{0,48}?${SECRET_WORD}|စကားဝှက်)(?![\p{L}\p{N}_-])`

/**
 * A name, what comes between it and its value, and the value: `password: x`, `**Password:** x`, `"token": "x"`,
 * `OPENAI_API_KEY=x` or `စကားဝှက်: x`. Not `token == x`, `token?: string` or `std::token`.
 */
const NAMED = new RegExp(
  NAME +
    String.raw`((?:\*{1,2}|_{1,2})?["']?[ \t]*(?::=|=>|:(?!:)|=(?!=))(?:\*{1,2}|_{1,2})?[ \t]*)` +
    String.raw`("[^"\n]{0,2048}"|'[^'\n]{0,2048}'|\x60[^\x60\n]{0,2048}\x60|[^\s"'\x60,;|<>(){}\[\]]{1,2048})`,
  'giu',
)

/** Tokens that only count words or pages, like max_tokens or nextPageToken, or the special ones of a tokenizer. */
const NOT_SECRET_TOKEN =
  /^(?:next|page|nextpage|continuation|cursor|cancel|cancellation|sync|resume|max|min|num|count|total|input|output|completion|prompt|special|stop|eos|bos|pad|unk|mask|sep|cls|start|end|word|sub|piece|byte|csrf|xsrf)$/i

/** Names of no particular secret, which the format of a key names better, like token: ghp_… → github-token. */
const PLAIN_NAME = /^(?:token|secret|key|api-key|apikey|access-token|auth-token|password)$/

/** A password in a link, like postgres://app:password@localhost. */
const LINK_LOGIN = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,30}):\/\/([^\s:/@]{1,128}):([^\s@/]{1,256})@/gi
/** What is before the password of such an address, at the end of some words. */
const LOGIN_START = /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{1,128}:$/i

/** Values that are no secret, whatever names them. */
const NOT_SECRET: RegExp[] = [
  // Placeholders, like <your token>, ${TOKEN}, {{ secrets.X }}, $TOKEN, %TOKEN%, **** or YOUR_API_KEY.
  /^[<{[$%]/,
  /\$\{|\{\{|%\{|<%|\$\(/,
  /^(?:\*+|•+|x+|\.+|…|-+|=+|#+|_+)$/i,
  /^(?:null|none|nil|undefined|true|false|yes|no|on|off|required|optional|empty|string|str|number|int|integer|float|boolean|bool|object|any|unknown|bytes|text|varchar|hidden|redacted|changeme|example|sample|dummy|placeholder|secret|password|passwd|pass|pwd|token|key|todo|tbd|n\/a|na)$/i,
  /^(?:your|my|the|some|insert|replace|enter)[\s_-]/i,
  /[_-]here$/i,
  /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/,
  // A UUID, or a commit SHA.
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^[0-9a-f]{7,40}$/,
  // A version or where a package comes from, like ^4.0.0 in package.json.
  /^[\^~><=v]*\d+(?:\.\d+)+(?:[-+][\w.-]+)?$/,
  /^[\^~]\d/,
  /^(?:workspace|npm|file|link|catalog|portal|patch|github|git\+[a-z]+):/i,
  // A link, an image as base64, an email address, a path, or a tag of YAML.
  /^[a-z][a-z0-9+.-]*:\/\//i,
  /^data:/i,
  /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/,
  /^(?:\/|\.{1,2}\/|~\/|[A-Za-z]:\\)/,
  /^[\w.-]+(?:\/[\w.-]+)+\.\w{1,8}$/,
  /^!/,
]

/** A variable, a property or a call, like apiKey, config.token or process.env.TOKEN. */
const VARIABLE = /^[A-Za-z_$][\w$]*(?:(?:\?\.|\.|::|->)[A-Za-z_$][\w$]*)*[;!]?$/
const PROPERTY = /^[A-Za-z_$][\w$]*(?:(?:\?\.|\.|::|->)[A-Za-z_$][\w$]*)+[;!]?$/

/** Code in which a value without quotes is still a value, like a .env file, YAML or a shell. */
const LITERAL_LANGUAGES = new Set([
  'env',
  'dotenv',
  'ini',
  'toml',
  'yaml',
  'yml',
  'properties',
  'conf',
  'cfg',
  'config',
  'sh',
  'bash',
  'zsh',
  'shell',
  'console',
  'dockerfile',
])

/** A line like `export API_TOKEN=…` or `DB_PASSWORD=…`, of a .env file or a shell. */
const ENV_LINE = /^\s{0,16}(?:export\s{1,4})?[A-Z][A-Z0-9_]{0,80}=/

/** Where words are: in a fence of code, and of which language. */
export interface WordsPlace {
  fence: { mark: string; language: string } | null
  /**
   * A command that an agent runs: only keys of a known format, passwords in links and assignments like `API_TOKEN=…`
   * count, since a pattern of sed or grep there names words that are no secret, like "token: .".
   */
  command?: boolean
}

interface Found {
  start: number
  end: number
  name: string
  /** Inside a link, where a space would break it. */
  inLink: boolean
}

type Span = [number, number]

/** Whether a value that a name names is a secret, in prose or in code. */
function isSecretValue(
  value: string,
  name: string,
  { quoted, code, literal }: { quoted: boolean; code: boolean; literal: boolean },
): boolean {
  if (value.length < 4 || value.length > 1_000) return false
  if (/^\d+$/.test(value)) return /pass|စကားဝှက်/i.test(name) && value.length >= 6
  if (NOT_SECRET.some((pattern) => pattern.test(value))) return false
  if (value.toLowerCase() === name.toLowerCase()) return false
  if (quoted) return true
  if (PROPERTY.test(value)) return false
  // In code a word without quotes is a variable, like `token: myToken`, but in a .env file or YAML it is the value.
  return !(code && !literal && VARIABLE.test(value))
}

/** The name for a secret from the name in the words, like DB_PASSWORD → db-password. */
export function secretNameOf(words: string): string {
  if (words === 'စကားဝှက်') return 'password'
  const name = words
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return name.slice(0, 40).replace(/-+$/, '') || 'secret'
}

/** The parts of a line that are code: from a run of backticks to the next run of as many. */
function codeSpans(text: string): Span[] {
  const runs = [...text.matchAll(/`+/g)].map((match) => [match.index, match[0].length] as const)
  const spans: Span[] = []
  for (let i = 0; i < runs.length; i++) {
    const [start, length] = runs[i] ?? [0, 0]
    const close = runs.findIndex(([, other], j) => j > i && other === length)
    if (close === -1) continue
    const [end] = runs[close] ?? [0]
    spans.push([start, end + length])
    i = close
  }
  return spans
}

/** The parts of a line that are links: the targets of [words](target), and <https://…>. */
function linkSpans(text: string): Span[] {
  return [...text.matchAll(/\]\([^()\s]{0,4096}|<[a-z][a-z0-9+.-]{0,30}:[^\s<>]{0,4096}>/gi)].map((match) => [
    match.index,
    match.index + match[0].length,
  ])
}

/**
 * Runs of base64, like an image or a hash of a lockfile, in which a key that seems to be there is only chance: an image
 * from "data:" on, and every run of 60 or more of its characters. A loop, since a pattern would keep a step for each
 * character of a run of megabytes.
 */
function base64Spans(text: string): Span[] {
  const spans: Span[] = []
  const isBase64 = (code: number) =>
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 ||
    code === 47
  for (let i = 0; i < text.length; ) {
    if (!isBase64(text.charCodeAt(i))) {
      i++
      continue
    }
    let end = i
    while (end < text.length && isBase64(text.charCodeAt(end))) end++
    let to = end
    while (to < text.length && to - end < 2 && text[to] === '=') to++
    if (end - i >= 60) spans.push([i, to])
    i = Math.max(to, i + 1)
  }
  for (let at = text.indexOf('data:'); at !== -1; at = text.indexOf('data:', at + 5)) {
    const comma = text.indexOf(';base64,', at)
    if (comma === -1 || comma - at > 100 || /\s/.test(text.slice(at, comma))) continue
    let end = comma + 8
    while (end < text.length && (isBase64(text.charCodeAt(end)) || text[end] === '=')) end++
    spans.push([at, end])
  }
  return spans
}

const inside = (spans: Span[], start: number, end: number) => spans.some(([from, to]) => from <= start && end <= to)

/** What is secret in some words, with where each one is. */
function findIn(text: string, place: WordsPlace): Found[] {
  const found: Found[] = []
  const fenced = place.fence !== null
  const code = codeSpans(text)
  const links = linkSpans(text)
  const literalFence = place.fence !== null && LITERAL_LANGUAGES.has(place.fence.language)
  const add = (start: number, end: number, name: string) => {
    if (end <= start || found.some((other) => start < other.end && other.start < end)) return
    found.push({ start, end, name, inLink: inside(links, start, end) })
  }
  for (const match of text.matchAll(NAMED)) {
    const [, words = '', between = '', raw = ''] = match
    if (place.command && !(/^[A-Z][A-Z0-9_]*$/.test(words) && between.trim() === '=')) continue
    const prefix = words.replace(new RegExp(`${SECRET_WORD}$`, 'iu'), '').replace(/[_-]+$/, '')
    if (/token$/i.test(words) && NOT_SECRET_TOKEN.test(prefix)) continue
    let start = match.index + words.length + between.length
    const span = code.find(([from, to]) => from <= match.index && start < to)
    const inCode = fenced || span !== undefined
    const lineStart = text.lastIndexOf('\n', match.index) + 1
    const codeLine = span ? text.slice(span[0], span[1]).replace(/^`+|`+$/g, '') : text.slice(lineStart)
    const literal = literalFence || (inCode && !place.fence?.language && ENV_LINE.test(codeLine))
    const quote = raw[0] ?? ''
    let value = raw
    if (quote === '"' || quote === "'" || quote === '`') {
      // A value in backticks in prose is code of its own, and goes as a whole. In quotes only what is inside goes.
      const asWhole = quote === '`' && !fenced
      const inner = raw.slice(1, -1)
      if (!isSecretValue(inner, words, { quoted: true, code: inCode, literal })) continue
      if (asWhole) add(start, start + raw.length, secretNameOf(words))
      else add(start + 1, start + 1 + inner.length, secretNameOf(words))
      continue
    }
    // In a link, the value of ?token=… ends at the next & or #.
    const before = text[match.index - 1]
    if (before === '?' || before === '&') value = value.split(/[&#]/)[0] ?? ''
    // Without the marks of Markdown around it, like **x**, and a full stop or comma after it. A ! or ? may be part of a
    // password, and so may _ or * that are not around it.
    value = value.replace(/[.,:;]+$/, '')
    const lead = /^[*_]+/.exec(value)?.[0] ?? ''
    if (lead && value.length > lead.length * 2 && value.endsWith(lead)) {
      start += lead.length
      value = value.slice(lead.length, -lead.length)
    }
    if (isSecretValue(value, words, { quoted: false, code: inCode, literal })) {
      add(start, start + value.length, secretNameOf(words))
    }
  }
  for (const match of text.matchAll(LINK_LOGIN)) {
    const [, scheme = '', user = '', password = ''] = match
    const lowered = password.toLowerCase()
    if (password.length < 4 || lowered === user.toLowerCase() || lowered === scheme.toLowerCase()) continue
    if (NOT_SECRET.some((pattern) => pattern.test(password))) continue
    const start = match.index + scheme.length + 3 + user.length + 1
    add(start, start + password.length, secretNameOf(`${scheme}-password`))
  }
  const base64 = base64Spans(text)
  for (const { find, name } of KEY_SHAPES) {
    for (const match of text.matchAll(find)) {
      const start = match.index
      const end = start + match[0].length
      // A key that a run of base64 only seems to have: the run goes on before or after it.
      if (base64.some(([from, to]) => from <= start && end <= to && (from < start || end < to))) continue
      const named = found.find((other) => other.start <= start && end <= other.end)
      if (named && PLAIN_NAME.test(named.name)) named.name = name
      else if (!named) add(start, end, name)
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

/**
 * What clearly looks like a password or a key in some words, like what the user pasted, by the same rules as the chat,
 * with a name for each: never a sign-in of Claude, ChatGPT or Google, which Vecdo does not keep.
 */
export function secretsIn(text: string, place: WordsPlace = { fence: null }): { value: string; name: string }[] {
  return findIn(text, place)
    .map(({ start, end, name }) => ({ value: text.slice(start, end), name }))
    .filter(({ value }) => !isSignIn(value))
}

/**
 * A note is made of no more than so much of the line before a secret, its end: a long run of marks, like a line of "=",
 * would take a step for each pair of them.
 */
const NOTE_FROM = 400

/** The words before a secret on its line, to remember what it is, without the other secrets. */
function noteOf(text: string, at: Found, all: Found[]): string {
  let before = ''
  const line = text.lastIndexOf('\n', at.start - 1) + 1
  let from = Math.max(line, at.start - NOTE_FROM)
  const whole = from === line
  for (const other of all) {
    if (other.start >= at.start) break
    if (other.end <= from) continue
    before += `${text.slice(from, other.start)}…`
    from = other.end
  }
  before += text.slice(from, at.start)
  const tidy = (words: string) =>
    words
      .replace(/[`*_>#|"']+/g, ' ')
      .replace(/^\s*[-+]\s+/, '')
      .replace(/\s+/g, ' ')
      // What was bold before a colon, like **Host**: …, has no space before it.
      .replace(/ (?=[:：,;])/g, '')
      // Nor what led to the value at the end: a colon, "=" or the bracket it is in.
      .replace(/[\s:：=<([{]+$/, '')
      .trim()
  // The start of the address that a password is in, like "postgres://app:", is no word about it: the words before it
  // are, where there are any.
  const words = tidy(before.replace(LOGIN_START, '')) || tidy(before)
  if (words.length <= 80 && (whole || !words)) return words
  // Never half of a letter of two parts, like 🔑, at its start.
  return `…${words.slice(-79).replace(/^[\uDC00-\uDFFF]/, '')}`
}

/**
 * The words from `from` on, with what is secret in them kept and hidden. What comes before `from` was shown already, and
 * only says what the rest is in. `place` says whether it is in code.
 */
export function hideInChat(text: string, place: WordsPlace, keep: Keep, from = 0): string {
  const found = findIn(text, place)
  let hidden = ''
  let at = from
  for (const secret of found) {
    // Nothing secret begins in what was shown, see ChatMasker; if it did, the rest of it is hidden all the same.
    if (secret.end <= from) continue
    const value = text.slice(secret.start, secret.end)
    let mark = SIGN_IN_MARK
    if (!isSignIn(value)) {
      const name = keep(value, secret.name, noteOf(text, secret, found))
      mark = secret.inLink ? IN_LINK_MARK : name === null ? NOT_KEPT_MARK : secretMark(name)
    }
    hidden += text.slice(at, Math.max(secret.start, from)) + mark
    at = secret.end
  }
  return hidden + text.slice(at)
}

/** The fence of code that a line opens or closes, like ```ts. */
function fenceOf(line: string): { mark: string; language: string } | null {
  const match = /^ {0,3}(`{3,64}|~{3,64})[ \t]{0,16}([^\s`]{0,64})/.exec(line)
  return match ? { mark: match[1] ?? '', language: (match[2] ?? '').toLowerCase() } : null
}

/** Where a secret may begin in words that are still coming: a name with ":" or "=" or nothing yet after it, or a key. */
const MAY_BEGIN = new RegExp(
  [
    String.raw`${NAME}(?:\*{1,2}|_{1,2})?["']?[ \t]*(?:[:=]|$)`,
    String.raw`\bsk-`,
    String.raw`\b[sr]k_`,
    String.raw`\bgh[pousr]_`,
    String.raw`\bgithub_pat_`,
    String.raw`\bglpat-`,
    String.raw`\bxox[abposre]-`,
    String.raw`\bxapp-`,
    String.raw`\bwhsec_`,
    String.raw`\bhf_`,
    String.raw`(?<!\d)\d{8,10}:AA`,
    'Private-Lines:',
    String.raw`\b(?:AKIA|ASIA)`,
    String.raw`\bAIza`,
    String.raw`\bnpm_`,
    String.raw`\beyJ`,
    String.raw`\bya29\.`,
    String.raw`(?<![\w/])1\/\/0`,
    '-----BEGIN',
    String.raw`(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{1,128}:`,
    // The links of webhooks, each start shorter than `HOLD`, so that it is found before any of it is given out.
    String.raw`https:${S}${S}hooks\.(?:slack|zapier)\.com`,
    String.raw`https:${S}${S}(?:ptb\.|canary\.)?discord(?:app)?\.com${S}api${S}webhooks`,
    String.raw`https:${S}${S}[\w.-]{1,32}\.webhook\.office\.com`,
    String.raw`https:${S}${S}outlook\.office(?:365)?\.com${S}webhook`,
    String.raw`\bAGE-SECRET-KEY-1`,
    String.raw`\bGOCSPX-`,
  ].join('|'),
  'giu',
)

const BEGIN_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/
const END_KEY = /-----END [A-Z ]*PRIVATE KEY-----/
/** A private key that does not end is hidden from its start after this much. */
const MOST_KEY = 64 * 1024

/**
 * Hides secrets in the words of an agent while they stream in. A line that may have one waits until it ends, and a
 * private key until its last line; everything else shows at once, but for its last word, which may still become a key.
 * Nothing changes its order: `flush` gives the rest before anything else of the agent is stored.
 */
export class ChatMasker {
  readonly #keep: Keep
  readonly #place: WordsPlace = { fence: null }
  /** What was given out of the line that is still coming, in its pieces, so that a long line is not copied each time. */
  #given: string[] = []
  #givenLength = 0
  /** The end of what was given out, which a secret that begins in it would need. */
  #tail = ''
  /** The rest of the line, which waits. */
  #rest = ''
  /** A private key that has begun, with its lines so far, which waits for its end. */
  #key: string | null = null

  constructor(keep: Keep) {
    this.#keep = keep
  }

  /** Takes words of the agent, and gives what can be shown now, hidden where it is secret. */
  push(text: string): string {
    let shown = ''
    this.#rest += text
    for (let end = this.#rest.indexOf('\n'); end !== -1; end = this.#rest.indexOf('\n')) {
      const line = this.#given.join('') + this.#rest.slice(0, end + 1)
      const sent = this.#givenLength
      this.#rest = this.#rest.slice(end + 1)
      this.#given = []
      this.#givenLength = 0
      this.#tail = ''
      shown += this.#whole(line, sent)
    }
    if (this.#key !== null || this.#rest.includes('-----BEGIN')) return shown
    // Up to where a secret may begin, and never the end, which is still growing. Only the end of what was given out
    // and what waits are looked at: a long line costs no more for each piece.
    const words = this.#tail + this.#rest
    const from = this.#tail.length
    let until = Math.max(from, endStart(words))
    const begins = new RegExp(MAY_BEGIN)
    for (let match = begins.exec(words); match; match = begins.exec(words)) {
      if (match.index + match[0].length <= from) continue
      until = Math.min(until, Math.max(from, match.index))
      break
    }
    // A line that waits that long has its secret whole by now: what it has goes, hidden, and the rest goes on.
    if (until === from && this.#rest.length > MOST_WAIT) return shown + this.#hideSoFar()
    if (until > from) shown += this.#give(words.slice(from, until))
    return shown
  }

  /** Gives all that waits, hidden, like at the end of the answer or before a tool. */
  flush(): string {
    let shown = ''
    if (this.#key !== null) shown = this.#keyThatGoesOn(this.#key + this.#given.join('') + this.#rest)
    else if (this.#rest)
      shown = hideInChat(this.#given.join('') + this.#rest, this.#place, this.#keep, this.#givenLength)
    this.#key = null
    this.#given = []
    this.#givenLength = 0
    this.#tail = ''
    this.#rest = ''
    return shown
  }

  /** Gives out words of the line that hold no secret. */
  #give(words: string): string {
    this.#given.push(words)
    this.#givenLength += words.length
    this.#tail = (this.#tail + words).slice(-HOLD)
    this.#rest = this.#rest.slice(words.length)
    return words
  }

  /** Hides what waits of a line so far and gives it out, as if the line ended there. */
  #hideSoFar(): string {
    const line = this.#given.join('') + this.#rest
    const hidden = hideInChat(line, this.#place, this.#keep, this.#givenLength)
    this.#given = [line]
    this.#givenLength = line.length
    this.#tail = line.slice(-HOLD)
    this.#rest = ''
    return hidden
  }

  /** A whole line, of which `sent` characters were given out already. */
  #whole(line: string, sent: number): string {
    if (this.#key !== null) {
      this.#key += line
      if (END_KEY.test(line)) {
        const key = this.#key
        this.#key = null
        return hideInChat(key, this.#place, this.#keep)
      }
      if (this.#key.length < MOST_KEY) return ''
      const key = this.#key
      this.#key = null
      return this.#keyThatGoesOn(key)
    }
    const fence = fenceOf(line)
    if (fence && this.#place.fence === null) {
      this.#place.fence = fence
      return line.slice(sent)
    }
    const open = this.#place.fence
    if (fence && open && fence.mark[0] === open.mark[0] && fence.mark.length >= open.mark.length && !fence.language) {
      this.#place.fence = null
      return line.slice(sent)
    }
    const begin = BEGIN_KEY.exec(line)
    if (begin && !END_KEY.test(line.slice(begin.index))) {
      // What comes before the key on its line goes now; the key waits for its end.
      const start = Math.max(begin.index, sent)
      this.#key = line.slice(start)
      return hideInChat(line.slice(0, start), this.#place, this.#keep, sent)
    }
    return hideInChat(line, this.#place, this.#keep, sent)
  }

  /** A private key without its end, like one cut off: hidden from its start, and kept as it is. */
  #keyThatGoesOn(key: string): string {
    const start = Math.max(0, key.indexOf('-----BEGIN'))
    const value = key.slice(start).trimEnd()
    const name = this.#keep(value, 'private-key', '')
    const mark = name === null ? NOT_KEPT_MARK : secretMark(name)
    return `${key.slice(0, start)}${mark}${key.slice(start + value.length)}`
  }
}

/** The most that a line which may hold a secret waits for its end: its secret is whole long before. */
const MOST_WAIT = 64 * 1024

/** The most that the end of words waits for while it grows, which is more than a name or the start of a key has. */
const HOLD = 64

/**
 * Where the end of the words that may still grow into a secret begins: their last word, or of a long one, like a run of
 * base64, its last `HOLD` characters. Looks back over those alone, so that a long line costs no more for each piece.
 */
function endStart(words: string): number {
  const from = Math.max(0, words.length - HOLD)
  for (let i = words.length - 1; i >= from; i--) if (/\s/.test(words[i] ?? '')) return i + 1
  return from
}
