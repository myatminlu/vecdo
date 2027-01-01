// Passwords and keys that an agent writes in the chat, as the owner decided on 2026-12-10 (5a). Vecdo keeps each value
// as a secret of the task first, so that nothing is lost, and then stores and shows the words with "🔑 name (hidden)" in
// its place, so that the value reaches neither the database nor the chat. Only clear shapes count: keys and tokens of a
// known format, and values after words like password, secret, token or api_key with ":" or "=", which among words must
// look like a password too, since "Password: must be at least 12 characters" is a sentence. Commit SHAs, UUIDs, hashes
// of lockfiles, base64 of images, links without a password and code that only names a variable stay as they are.
// What the task has as a secret already is hidden wherever an agent writes it again, whatever its shape (`KnownValues`).
// No pattern may start again inside a long word, and nothing looks back over the words for each secret in them, which
// would take time that grows with the square of their length.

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
  // The private lines of a key of PuTTY: every line of base64 after their number, also a short last one, and never the
  // start of the line after them, like the "Private" of "Private-MAC:".
  {
    find: /Private-Lines:[ \t]*\d{1,4}\r?\n[A-Za-z0-9+/]{1,512}={0,2}(?:\r?\n[A-Za-z0-9+/]{1,512}={0,2}){0,1023}(?![\w:=+/-])/g,
    name: 'private-key',
  },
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
  // A JWT, also one that was cut after its second part. Not from the middle of a run of its own characters, which
  // would look through the run again from each "eyJ" in it.
  {
    find: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,4096}\.eyJ[A-Za-z0-9_-]{10,8192}(?:\.[A-Za-z0-9_-]{0,4096})?/g,
    name: 'token',
  },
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

/** The sign-ins with a format of their own: of Claude, with its token that gets a new one, and of Google. */
const SIGN_IN = /\bsk-ant-o[ar]t\d|\bya29\.[A-Za-z0-9_-]{20}|(?<![\w/])1\/\/0[A-Za-z0-9_-]{20}/
/** A JSON web token, whose second part says who gave it. */
const WEB_TOKEN = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,4096}\.(eyJ[A-Za-z0-9_-]{10,8192})/g
const SIGNS_IN = /openai\.com|chatgpt\.com|accounts\.google\.com|googleapis\.com|anthropic\.com|claude\.ai/i

/**
 * Whether a value is a sign-in of Claude, ChatGPT or Google, or has one in it, like "Bearer ya29.…" or the file of
 * credentials of a CLI: the app never reads or keeps those.
 */
export function isSignIn(value: string): boolean {
  if (SIGN_IN.test(value)) return true
  for (const [, payload = ''] of value.matchAll(WEB_TOKEN)) {
    try {
      const claims: unknown = JSON.parse(fromBase64Url(payload))
      if (typeof claims !== 'object' || claims === null) continue
      const { iss, aud } = claims as { iss?: unknown; aud?: unknown }
      if (SIGNS_IN.test(`${String(iss ?? '')} ${JSON.stringify(aud ?? '')}`)) return true
    } catch {
      // Not a token after all.
    }
  }
  return false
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

/** Whether a value is none whatever names it, like <your token>, YOUR_API_KEY, a version or a path. */
export const isNoSecret = (value: string): boolean => NOT_SECRET.some((pattern) => pattern.test(value))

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

/** A name as a .env file or a shell has it, like API_TOKEN, and what may be before it on its line. */
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/
const BEFORE_ENV_NAME = /^\s{0,16}(?:export\s{1,4})?$/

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
  /** A secret that the task has already, under this name: nothing new is kept. */
  kept: boolean
}

type Span = [number, number]

/**
 * Scripts that are written without spaces between the words, like Burmese: there a value ends where the script begins,
 * like in "hunter22ပါ", and a word of the script after "စကားဝှက်:" is a word of the sentence.
 */
const UNSPACED =
  /[\p{Script=Myanmar}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

/** A number with what it counts, like 12-character, 30s, 64bit, 8-64 or 100%: of a sentence about a password. */
const NUMBER_OF = /^\d{1,5}(?:[.,]\d{1,3})?(?:[-–]\d{1,5})?(?:%|[-–]\p{L}+|\p{L}{1,3})?$/u

/** The names of ways to sign, encrypt and write, which have digits like a password has: SHA256, RS256, base64, ed25519. */
const WAY =
  '(?:(?:hmac|sha|aes|des|rsa|dsa|ecdsa|eddsa|ecdh|curve|secp|prime|argon|pbkdf|bcrypt|scrypt|oauth|oidc|base|utf|tls|ssl|ssh|jwt|totp|hotp|https?|ipv|iso|rfc|pkcs|fips|chacha|poly|blake|crc|erc)[-_]?\\d{0,5}|ed(?:25519|448)|x(?:25519|448|509)|[hrep]s(?:256|384|512)|md[245])'
const IS_WAY = new RegExp(`^${WAY}(?:[a-z]{1,3}\\d?)?$`, 'i')

/** Whether a value only names such ways, with numbers and plain words around them, like HMAC-SHA256 or RS256-signed. */
function namesWay(value: string): boolean {
  const parts = value.split(/[-_/.+]/)
  return (
    parts.some((part) => IS_WAY.test(part)) &&
    parts.every((part) => IS_WAY.test(part) || /^(?:\d+|\p{L}*)$/u.test(part))
  )
}

/**
 * Whether a value without quotes among words looks like a password or a key, and not like the next word of the sentence,
 * as in "Password: must be at least 12 characters", "Token: Authentication tokens expire" or "access_token: expires_in":
 * letters with digits, or a sign inside it that passwords have and words have not.
 */
function looksSecret(value: string): boolean {
  const bare = value.replace(/[!?]+$/, '')
  if (NUMBER_OF.test(bare) || namesWay(bare)) return false
  if (/\d/.test(bare) && /\p{L}/u.test(bare)) return bare.length >= 6
  return bare.length >= 8 && /[!@#$%^&*~]/.test(bare)
}

/** Whether a value that a name names is a secret, in prose or in code. */
function isSecretValue(
  value: string,
  name: string,
  { quoted, code, literal }: { quoted: boolean; code: boolean; literal: boolean },
): boolean {
  if (value.length < 4 || value.length > 1_000) return false
  if (/^\d+$/.test(value)) return /pass|စကားဝှက်/i.test(name) && value.length >= 6
  if (isNoSecret(value)) return false
  if (value.toLowerCase() === name.toLowerCase()) return false
  if (quoted) return true
  if (PROPERTY.test(value)) return false
  // In a .env file, YAML or a shell, what is after the name is its value, whatever it looks like.
  if (literal) return true
  // In other code a word without quotes is a variable, like `token: myToken`.
  if (code && VARIABLE.test(value)) return false
  return looksSecret(value)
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
 * Runs of base64, like an image or a hash of a lockfile, in which a key that seems to be there is only chance: every run
 * of 60 or more of its characters, and an image from "data:" on. Each list in its order. A loop, since a pattern would
 * keep a step for each character of a run of megabytes.
 */
function base64Spans(text: string): { runs: Span[]; images: Span[] } {
  const runs: Span[] = []
  const images: Span[] = []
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
    if (end - i >= 60) runs.push([i, to])
    i = Math.max(to, i + 1)
  }
  for (let at = text.indexOf('data:'); at !== -1; at = text.indexOf('data:', at + 5)) {
    // What kind of image it is comes before ";base64,", in no more than a hundred characters: no further is looked.
    const kind = text.slice(at, at + 108)
    const comma = kind.indexOf(';base64,')
    if (comma === -1 || /\s/.test(kind.slice(0, comma))) continue
    let end = at + comma + 8
    while (end < text.length && (isBase64(text.charCodeAt(end)) || text[end] === '=')) end++
    images.push([at, end])
  }
  return { runs, images }
}

/** The span that has a place of the words in it, of spans in their order of which none is in another. */
function spanAt(spans: Span[], at: number): Span | undefined {
  let low = 0
  let high = spans.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const span = spans[middle] as Span
    if (span[1] <= at) low = middle + 1
    else if (span[0] > at) high = middle - 1
    else return span
  }
  return undefined
}

/** The least that a value has for the chat to hide it wherever an agent writes it again. */
export const LEAST_KNOWN = 8
/** The least that a line of a value of many lines has for that, like a line of a private key. */
const LEAST_LINE = 16
/** As many lines of one value at most: more than the longest key has. */
const MOST_LINES = 256
/** The first and the last line of a private key, which say nothing of it. */
const KEY_EDGE = /^-----(?:BEGIN|END) [A-Z ]+-----$/

function base64Of(text: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * The ways in which a value is written again: as it is, as JSON has it, as a link has it, as base64, and every line of a
 * value of many lines, like those of a private key. `line` is the least that such a line has, and `spaced` takes lines
 * with spaces too, for what hides more than the chat, like a diagnostics file.
 */
export function formsOf(value: string, { line = LEAST_LINE, spaced = false } = {}): string[] {
  const whole = value.trim()
  const forms = new Set<string>()
  const add = (form: string) => {
    if (form.length >= LEAST_KNOWN) forms.add(form)
  }
  add(whole)
  const json = JSON.stringify(whole).slice(1, -1)
  add(json)
  add(json.replace(/[\u0080-\uffff]/g, (letter) => `\\u${letter.charCodeAt(0).toString(16).padStart(4, '0')}`))
  try {
    const link = encodeURIComponent(whole)
    add(link)
    add(link.replace(/%20/g, '+'))
  } catch {
    // Half a character of two has no such form.
  }
  if (whole.length >= LEAST_KNOWN && whole.length <= 4_096) {
    for (const base64 of [base64Of(whole), base64Of(`${whole}\n`)]) {
      add(base64)
      add(base64.replace(/=+$/, ''))
      add(base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))
    }
  }
  const lines = whole.split(/\r?\n/)
  if (lines.length > 1) {
    for (const words of lines.slice(0, MOST_LINES)) {
      const one = words.trim()
      if (one.length >= line && (spaced || !/\s/.test(one)) && !KEY_EDGE.test(one)) forms.add(one)
    }
  }
  return [...forms]
}

/** A secret that the task has already, with its value. */
export interface KnownSecret {
  name: string
  value: string
}

/**
 * The values of the secrets that a task has, to find where an agent writes one again, like in `mysql -p<value>` or
 * "signed in with <value>": there it is hidden under the name it has. Only values of 8 characters and more, in the ways
 * they are written (`formsOf`). Looks at each place of the words once, however many values there are.
 */
export class KnownValues {
  /** The forms by their first characters, the longest first. */
  readonly #byStart = new Map<string, { form: string; name: string }[]>()
  /** Every shorter start of a form, for words that end in the middle of one. */
  readonly #starts = new Set<string>()
  readonly #firsts = new Set<number>()
  readonly #forms: { line?: number; spaced?: boolean }

  /** `forms`: which lines of a value of many lines count, see `formsOf`. */
  constructor(secrets: Iterable<KnownSecret> = [], forms: { line?: number; spaced?: boolean } = {}) {
    this.#forms = forms
    for (const secret of secrets) this.add(secret)
  }

  /** One more secret that the task has now. The first name of a value stays the name it is hidden under. */
  add({ name, value }: KnownSecret): void {
    for (const form of formsOf(value, this.#forms)) {
      const start = form.slice(0, LEAST_KNOWN)
      const forms = this.#byStart.get(start) ?? []
      if (forms.length === 0) this.#byStart.set(start, forms)
      if (forms.some((other) => other.form === form)) continue
      // The longest first, so that a value is hidden whole where another one is its start.
      const before = forms.findIndex((other) => other.form.length < form.length)
      forms.splice(before === -1 ? forms.length : before, 0, { form, name })
      for (let length = 1; length < LEAST_KNOWN; length++) this.#starts.add(form.slice(0, length))
      this.#firsts.add(form.charCodeAt(0))
    }
  }

  /** Where the values are in some words, in their order, with the name of each. */
  find(text: string): { start: number; end: number; name: string }[] {
    const found: { start: number; end: number; name: string }[] = []
    if (this.#byStart.size === 0) return found
    for (let at = 0; at + LEAST_KNOWN <= text.length; at++) {
      if (!this.#firsts.has(text.charCodeAt(at))) continue
      const forms = this.#byStart.get(text.slice(at, at + LEAST_KNOWN))
      const whole = forms?.find(({ form }) => text.startsWith(form, at))
      if (!whole) continue
      found.push({ start: at, end: at + whole.form.length, name: whole.name })
      at += whole.form.length - 1
    }
    return found
  }

  /**
   * The words with every value in them hidden under its name, for what an agent wrote that is no answer, like a note.
   * `mark`: what stands for a value, when it is not its name in the chat.
   */
  hide(text: string, mark: (name: string) => string = secretMark): string {
    const found = this.find(text)
    if (found.length === 0) return text
    const hidden: string[] = []
    let at = 0
    for (const { start, end, name } of found) {
      hidden.push(text.slice(at, start), mark(name))
      at = end
    }
    hidden.push(text.slice(at))
    return hidden.join('')
  }

  /**
   * Where in words that are still coming, from `from` up to `until`, a value begins: one that is whole, or one of which
   * the words have only the start so far. -1 when none does.
   */
  mayBegin(words: string, from: number, until: number): number {
    if (this.#byStart.size === 0) return -1
    for (let at = from; at < until; at++) {
      if (!this.#firsts.has(words.charCodeAt(at))) continue
      const left = words.length - at
      if (left < LEAST_KNOWN) {
        if (this.#starts.has(words.slice(at))) return at
        continue
      }
      const forms = this.#byStart.get(words.slice(at, at + LEAST_KNOWN))
      if (!forms) continue
      const rest = left < (forms[0]?.form.length ?? 0) ? words.slice(at) : ''
      if (forms.some(({ form }) => (left >= form.length ? words.startsWith(form, at) : form.startsWith(rest))))
        return at
    }
    return -1
  }
}

/**
 * What is secret in some words, with where each one is, in their order. `known`: the values that the task has as secrets
 * already. Every step looks on from where the one before was, so that long words with many secrets take no longer for
 * each one.
 */
function findIn(text: string, place: WordsPlace, known: KnownValues | null = null): Found[] {
  const found: Found[] = []
  /** Which of `found` has each place of the words, as its number and one more: 0 where none has it. */
  const taken = new Uint32Array(text.length)
  const fenced = place.fence !== null
  const code = codeSpans(text)
  const links = linkSpans(text)
  const literalFence = place.fence !== null && LITERAL_LANGUAGES.has(place.fence.language)
  const add = (start: number, end: number, name: string, kept = false) => {
    if (end <= start) return
    for (let at = start; at < end; at++) if (taken[at]) return
    const link = spanAt(links, start)
    found.push({ start, end, name, inLink: link !== undefined && end <= link[1], kept })
    taken.fill(found.length, start, end)
  }
  // What the task has as a secret already comes first, and keeps the name it has.
  for (const { start, end, name } of known?.find(text) ?? []) add(start, end, name, true)
  let lineStart = 0
  let lineEnd = text.indexOf('\n')
  for (const match of text.matchAll(NAMED)) {
    const [, words = '', between = '', raw = ''] = match
    const isEnvName = ENV_NAME.test(words) && between.trim() === '='
    if (place.command && !isEnvName) continue
    const prefix = words.replace(new RegExp(`${SECRET_WORD}$`, 'iu'), '').replace(/[_-]+$/, '')
    if (/token$/i.test(words) && NOT_SECRET_TOKEN.test(prefix)) continue
    let start = match.index + words.length + between.length
    while (lineEnd !== -1 && lineEnd < match.index) {
      lineStart = lineEnd + 1
      lineEnd = text.indexOf('\n', lineStart)
    }
    const span = spanAt(code, match.index)
    const inSpan = span !== undefined && start < span[1]
    const inCode = fenced || inSpan
    // A line like `export API_TOKEN=…` or `DB_PASSWORD=…`, of a .env file or a shell, also among words: there what is
    // after the name is its value. Only the name that begins the line or the code, never one after other words on it.
    let literal = literalFence
    if (!literal && !place.fence?.language && isEnvName && between === '=') {
      let from = lineStart
      if (inSpan) for (from = span[0]; text[from] === '`'; ) from++
      literal = match.index - from <= 32 && BEFORE_ENV_NAME.test(text.slice(from, match.index))
    }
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
    // Among words it ends where a script without spaces begins, like the ပါ of "hunter22ပါ".
    if (!inCode) {
      const script = value.search(UNSPACED)
      if (script !== -1) value = value.slice(0, script)
    }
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
    if (isNoSecret(password)) continue
    const start = match.index + scheme.length + 3 + user.length + 1
    add(start, start + password.length, secretNameOf(`${scheme}-password`))
  }
  const { runs, images } = base64Spans(text)
  for (const { find, name } of KEY_SHAPES) {
    for (const match of text.matchAll(find)) {
      const start = match.index
      const end = start + match[0].length
      // A key that a run of base64 only seems to have: the run goes on before or after it.
      if (
        [spanAt(runs, start), spanAt(images, start)].some(
          (run) => run !== undefined && end <= run[1] && (run[0] < start || end < run[1]),
        )
      ) {
        continue
      }
      const at = taken[start] ?? 0
      const owner = at > 0 ? found[at - 1] : undefined
      const named = owner && end <= owner.end ? owner : undefined
      if (named && !named.kept && PLAIN_NAME.test(named.name)) named.name = name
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
 * would take a step for each pair of them, and a long line a step for each of its secrets.
 */
const NOTE_FROM = 400

/** The words before a secret on its line, to remember what it is, without the other secrets: `all[index]` is it. */
function noteOf(text: string, all: Found[], index: number): string {
  const at = all[index] as Found
  const first = Math.max(0, at.start - NOTE_FROM)
  const lineBreak = text.slice(first, at.start).lastIndexOf('\n')
  const from = lineBreak === -1 ? first : first + lineBreak + 1
  const whole = lineBreak !== -1 || first === 0
  // From the secret back over the others before it on the line, with "…" for each of them.
  const parts: string[] = []
  let until = at.start
  for (let before = index - 1; before >= 0; before--) {
    const other = all[before] as Found
    if (other.end <= from) break
    parts.push(`…${text.slice(other.end, until)}`)
    until = other.start
  }
  parts.push(text.slice(from, Math.max(from, until)))
  const before = parts.reverse().join('')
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
 * only says what the rest is in. `place` says whether it is in code, and `known` has the values that the task has as
 * secrets already, which are hidden under their names wherever they are written again.
 */
export function hideInChat(
  text: string,
  place: WordsPlace,
  keep: Keep,
  from = 0,
  known: KnownValues | null = null,
): string {
  const found = findIn(text, place, known)
  const hidden: string[] = []
  let at = from
  found.forEach((secret, index) => {
    // Nothing secret begins in what was shown, see ChatMasker; if it did, the rest of it is hidden all the same.
    if (secret.end <= from) return
    const value = text.slice(secret.start, secret.end)
    let mark = SIGN_IN_MARK
    if (secret.kept) mark = secret.inLink ? IN_LINK_MARK : secretMark(secret.name)
    else if (!isSignIn(value)) {
      const name = keep(value, secret.name, noteOf(text, found, index))
      mark = secret.inLink ? IN_LINK_MARK : name === null ? NOT_KEPT_MARK : secretMark(name)
    }
    hidden.push(text.slice(at, Math.max(secret.start, from)), mark)
    at = secret.end
  })
  hidden.push(text.slice(at))
  return hidden.join('')
}

/**
 * The fence of code that a line opens or closes, like ```ts: also of a list or a quote, which is further in, and on the
 * line of the item of the list itself.
 */
function fenceOf(line: string): { mark: string; language: string } | null {
  const match =
    /^[ \t]{0,12}(?:>[ \t]{0,4}){0,4}(?:(?:[-*+]|\d{1,9}[.)])[ \t]{1,4})?(`{3,64}|~{3,64})[ \t]{0,16}([^\s`]{0,64})/.exec(
      line,
    )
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
    '(?<![A-Za-z0-9_-])eyJ',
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

const BEGIN_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/
const END_KEY = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/
/** The line after which the private lines of a key of PuTTY come, and such a line. */
const BEGIN_LINES = /Private-Lines:[ \t]*\d/
const KEY_LINE = /^[A-Za-z0-9+/]+={0,2}\r?\n$/
/** A private key that does not end is hidden from its start after this much. */
const MOST_KEY = 64 * 1024

/**
 * Hides secrets in the words of an agent while they stream in. A line that may have one waits until it ends, and a
 * private key until its last line; everything else shows at once, but for its last word, which may still become a key,
 * unless it ends its sentence.
 * Nothing changes its order: `flush` gives the rest before anything else of the agent is stored. `known` gives the
 * values that the task has as secrets at that moment, which are hidden wherever the agent writes one again.
 */
export class ChatMasker {
  readonly #keep: Keep
  readonly #known: () => KnownValues | null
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
  /** Whether that key is the private lines of a key of PuTTY, which end with the last line of base64. */
  #keyOfLines = false

  constructor(keep: Keep, known: () => KnownValues | null = () => null) {
    this.#keep = keep
    this.#known = known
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
    const last = endStart(words)
    // The last word of a sentence grows no further, so that an answer is whole also while its agent works on in silence.
    const ended = words.length - last < HOLD && ENDS_SENTENCE.test(words.slice(last))
    let until = ended ? words.length : Math.max(from, last)
    const begins = new RegExp(MAY_BEGIN)
    for (let match = begins.exec(words); match; match = begins.exec(words)) {
      if (match.index + match[0].length <= from) continue
      until = Math.min(until, Math.max(from, match.index))
      break
    }
    // Nor from where a secret of the task begins, of which the rest may still come.
    if (until > from) {
      const known = this.#known()?.mayBegin(words, from, until) ?? -1
      if (known !== -1) until = known
    }
    // A line that waits that long has its secret whole by now: what it has goes, hidden, and the rest goes on.
    if (until === from && this.#rest.length > MOST_WAIT) return shown + this.#hideSoFar()
    if (until > from) shown += this.#give(words.slice(from, until))
    return shown
  }

  /** Gives all that waits, hidden, like at the end of the answer or before a tool. */
  flush(): string {
    let shown = ''
    const rest = this.#given.join('') + this.#rest
    if (this.#key !== null) shown = this.#keyOfLines ? this.#hide(this.#key + rest) : this.#hideKey(this.#key + rest)
    else if (this.#rest) shown = this.#hide(rest, this.#givenLength)
    this.#key = null
    this.#given = []
    this.#givenLength = 0
    this.#tail = ''
    this.#rest = ''
    return shown
  }

  #hide(words: string, from = 0): string {
    return hideInChat(words, this.#place, this.#keep, from, this.#known())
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
    const hidden = this.#hide(line, this.#givenLength)
    this.#given = [line]
    this.#givenLength = line.length
    this.#tail = line.slice(-HOLD)
    this.#rest = ''
    return hidden
  }

  /** A whole line, of which `sent` characters were given out already. */
  #whole(line: string, sent: number): string {
    if (this.#key !== null && this.#keyOfLines) {
      if (KEY_LINE.test(line) && this.#key.length < MOST_KEY) {
        this.#key += line
        return ''
      }
      // Its lines ended with the line before: the key goes, hidden, and this line like any other.
      const key = this.#key
      this.#key = null
      return this.#hide(key) + this.#whole(line, sent)
    }
    if (this.#key !== null) {
      this.#key += line
      if (!END_KEY.test(line) && this.#key.length < MOST_KEY) return ''
      const key = this.#key
      this.#key = null
      return this.#hideKey(key)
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
    const begin = BEGIN_KEY.exec(line) ?? BEGIN_LINES.exec(line)
    if (begin && !END_KEY.test(line.slice(begin.index))) {
      // What comes before the key on its line goes now; the key waits for its end.
      const start = Math.max(begin.index, sent)
      this.#key = line.slice(start)
      this.#keyOfLines = !BEGIN_KEY.test(line)
      return this.#hide(line.slice(0, start), sent)
    }
    return this.#hide(line, sent)
  }

  /**
   * A private key from its first line to its last, however long it is, or without its end, like one cut off: kept as it
   * is and hidden as a whole. What is before and after it on its lines goes like any other words.
   */
  #hideKey(key: string): string {
    const start = Math.max(0, key.indexOf('-----BEGIN'))
    const last = END_KEY.exec(key.slice(start))
    const end = last ? start + last.index + last[0].length : start + key.slice(start).trimEnd().length
    const value = key.slice(start, end)
    const known = this.#known()?.find(value)[0]
    let mark = known?.start === 0 && known.end === value.length ? secretMark(known.name) : null
    if (mark === null) {
      const name = isSignIn(value) ? null : this.#keep(value, 'private-key', '')
      mark = name === null ? NOT_KEPT_MARK : secretMark(name)
    }
    return `${this.#hide(key.slice(0, start))}${mark}${this.#hide(key.slice(end))}`
  }
}

/** The most that a line which may hold a secret waits for its end: its secret is whole long before. */
const MOST_WAIT = 64 * 1024

/** The most that the end of words waits for while it grows, which is more than a name or the start of a key has. */
const HOLD = 64

/**
 * A last word that ends its sentence, like "Done.": no key has such a sign in its start but the one in `MAY_BEGIN`, and
 * after it a new word begins. Not a link or an address, which goes on after a full stop, like "https://hooks.".
 */
const ENDS_SENTENCE = /^[^\s/\\:]*[.!?…။]["')\]*]{0,3}$/u

/**
 * Where the end of the words that may still grow into a secret begins: their last word, or of a long one, like a run of
 * base64, its last `HOLD` characters. Looks back over those alone, so that a long line costs no more for each piece.
 */
function endStart(words: string): number {
  const from = Math.max(0, words.length - HOLD)
  for (let i = words.length - 1; i >= from; i--) if (/\s/.test(words[i] ?? '')) return i + 1
  return from
}
