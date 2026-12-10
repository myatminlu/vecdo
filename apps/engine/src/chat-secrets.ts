// Passwords and keys that an agent writes in the chat, as the owner decided on 2026-12-10 (5a). Vecdo keeps each value
// as a secret of the task first, so that nothing is lost, and then stores and shows the words with "🔑 name (hidden)" in
// its place, so that the value reaches neither the database nor the chat. Only clear shapes count: keys and tokens of a
// known format, and values after words like password, secret, token or api_key with ":" or "=". Commit SHAs, UUIDs,
// hashes of lockfiles, base64 of images, links without a password and code that only names a variable stay as they are.
// No pattern may start again inside a long word, which would take time that grows with the square of its length.

import { KEY_SHAPES } from './masking.ts'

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

/** Whether a value is a sign-in of Claude, ChatGPT or Google, which the app never reads or keeps. */
export function isSignIn(value: string): boolean {
  if (/^(?:sk-ant-oat|ya29\.|1\/\/0)/.test(value)) return true
  const [head, payload] = value.split('.')
  if (!head?.startsWith('eyJ') || !payload) return false
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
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

/** A name that ends in one of them, not after a dot like config.token, or "စကားဝှက်". */
const NAME = String.raw`(?<![\p{L}\p{N}_.$-])([\p{L}\p{N}_-]*?${SECRET_WORD}|စကားဝှက်)(?![\p{L}\p{N}_-])`

/**
 * A name, what comes between it and its value, and the value: `password: x`, `**Password:** x`, `"token": "x"`,
 * `OPENAI_API_KEY=x` or `စကားဝှက်: x`. Not `token == x`, `token?: string` or `std::token`.
 */
const NAMED = new RegExp(
  NAME +
    String.raw`((?:\*{1,2}|_{1,2})?["']?[ \t]*(?::=|=>|:(?!:)|=(?!=))(?:\*{1,2}|_{1,2})?[ \t]*)` +
    String.raw`("[^"\n]*"|'[^'\n]*'|\x60[^\x60\n]*\x60|[^\s"'\x60,;|<>(){}\[\]]+)`,
  'giu',
)

/** Tokens that only count words or pages, like max_tokens or nextPageToken, or the special ones of a tokenizer. */
const NOT_SECRET_TOKEN =
  /^(?:next|page|nextpage|continuation|cursor|cancel|cancellation|sync|resume|max|min|num|count|total|input|output|completion|prompt|special|stop|eos|bos|pad|unk|mask|sep|cls|start|end|word|sub|piece|byte|csrf|xsrf)$/i

/** Names of no particular secret, which the format of a key names better, like token: ghp_… → github-token. */
const PLAIN_NAME = /^(?:token|secret|key|api-key|apikey|access-token|auth-token|password)$/

/** A password in a link, like postgres://app:password@localhost. */
const LINK_LOGIN = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*):\/\/([^\s:/@]+):([^\s@/]+)@/gi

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
const ENV_LINE = /^\s*(?:export\s+)?[A-Z][A-Z0-9_]*=/

/** Where words are: in a fence of code, and of which language. */
export interface Place {
  fence: { mark: string; language: string } | null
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
export function nameOf(words: string): string {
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
  return [...text.matchAll(/\]\([^()\s]*|<[a-z][a-z0-9+.-]*:[^\s<>]*>/gi)].map((match) => [
    match.index,
    match.index + match[0].length,
  ])
}

/** Runs of base64, like an image or a hash of a lockfile, in which a key that seems to be there is only chance. */
function base64Spans(text: string): Span[] {
  return [...text.matchAll(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+|[A-Za-z0-9+/]{60,}={0,2}/g)].map((match) => [
    match.index,
    match.index + match[0].length,
  ])
}

const inside = (spans: Span[], start: number, end: number) => spans.some(([from, to]) => from <= start && end <= to)

/** What is secret in some words, with where each one is. */
function findIn(text: string, place: Place): Found[] {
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
      if (asWhole) add(start, start + raw.length, nameOf(words))
      else add(start + 1, start + 1 + inner.length, nameOf(words))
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
      add(start, start + value.length, nameOf(words))
    }
  }
  for (const match of text.matchAll(LINK_LOGIN)) {
    const [, scheme = '', user = '', password = ''] = match
    const lowered = password.toLowerCase()
    if (password.length < 4 || lowered === user.toLowerCase() || lowered === scheme.toLowerCase()) continue
    if (NOT_SECRET.some((pattern) => pattern.test(password))) continue
    const start = match.index + scheme.length + 3 + user.length + 1
    add(start, start + password.length, nameOf(`${scheme}-password`))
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

/** The words before a secret on its line, to remember what it is, without the other secrets. */
function noteOf(text: string, at: Found, all: Found[]): string {
  let before = ''
  let from = text.lastIndexOf('\n', at.start - 1) + 1
  for (const other of all) {
    if (other.start >= at.start) break
    if (other.end <= from) continue
    before += `${text.slice(from, other.start)}…`
    from = other.end
  }
  before += text.slice(from, at.start)
  const words = before
    .replace(/[`*_>#|"']+/g, ' ')
    .replace(/^\s*[-+]\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  return words.length > 80 ? `…${words.slice(-79)}` : words
}

/**
 * The words from `from` on, with what is secret in them kept and hidden. What comes before `from` was shown already, and
 * only says what the rest is in. `place` says whether it is in code.
 */
export function hideInChat(text: string, place: Place, keep: Keep, from = 0): string {
  const found = findIn(text, place)
  let hidden = ''
  let at = from
  for (const secret of found) {
    if (secret.start < from) continue // nothing secret begins in what was shown, see ChatMasker
    const value = text.slice(secret.start, secret.end)
    let mark = SIGN_IN_MARK
    if (!isSignIn(value)) {
      const name = keep(value, secret.name, noteOf(text, secret, found))
      mark = secret.inLink ? IN_LINK_MARK : name === null ? NOT_KEPT_MARK : secretMark(name)
    }
    hidden += text.slice(at, secret.start) + mark
    at = secret.end
  }
  return hidden + text.slice(at)
}

/** The fence of code that a line opens or closes, like ```ts. */
function fenceOf(line: string): { mark: string; language: string } | null {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line)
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
    String.raw`\bxox[abposr]-`,
    String.raw`\b(?:AKIA|ASIA)`,
    String.raw`\bAIza`,
    String.raw`\bnpm_`,
    String.raw`\beyJ`,
    String.raw`\bya29\.`,
    String.raw`(?<![\w/])1\/\/0`,
    '-----BEGIN',
    String.raw`(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:`,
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
  readonly #place: Place = { fence: null }
  /** The line that is still coming, from its start, of which `#sent` characters were given out. */
  #line = ''
  #sent = 0
  /** A private key that has begun, with its lines so far, which waits for its end. */
  #key: string | null = null

  constructor(keep: Keep) {
    this.#keep = keep
  }

  /** Takes words of the agent, and gives what can be shown now, hidden where it is secret. */
  push(text: string): string {
    let shown = ''
    this.#line += text
    for (let end = this.#line.indexOf('\n'); end !== -1; end = this.#line.indexOf('\n')) {
      const line = this.#line.slice(0, end + 1)
      const sent = this.#sent
      this.#line = this.#line.slice(end + 1)
      this.#sent = 0
      shown += this.#whole(line, sent)
    }
    if (this.#key !== null || this.#line.includes('-----BEGIN', this.#sent)) return shown
    // Up to where a secret may begin, and never the last word, which is still growing.
    let until = Math.max(this.#sent, wordStart(this.#line, this.#line.length))
    const begins = new RegExp(MAY_BEGIN)
    begins.lastIndex = this.#sent
    for (let match = begins.exec(this.#line); match; match = begins.exec(this.#line)) {
      if (match.index + match[0].length <= this.#sent) continue
      until = Math.min(until, Math.max(this.#sent, wordStart(this.#line, match.index)))
      break
    }
    if (until > this.#sent) {
      shown += this.#line.slice(this.#sent, until)
      this.#sent = until
    }
    return shown
  }

  /** Gives all that waits, hidden, like at the end of the answer or before a tool. */
  flush(): string {
    let shown = ''
    if (this.#key !== null) shown = this.#keyThatGoesOn(this.#key + this.#line)
    else if (this.#line.length > this.#sent) shown = hideInChat(this.#line, this.#place, this.#keep, this.#sent)
    this.#key = null
    this.#line = ''
    this.#sent = 0
    return shown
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

/** Where the word that ends at `at` begins: after the space before it. Looks back over that word alone. */
function wordStart(words: string, at: number): number {
  for (let i = at - 1; i >= 0; i--) if (/\s/.test(words[i] ?? '')) return i + 1
  return 0
}
