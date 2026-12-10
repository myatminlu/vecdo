// Passwords and keys that users paste into messages, like a login for testing. The agent of the task still gets the
// message as it is, since the user wrote it for that agent. The notes that other agents and reviewers read, and what
// they find in the history, have them hidden. The notes are long, so no pattern may start again inside a long word:
// that would take time that grows with the square of its length.

/** What a hidden secret was, in the words that replace it. */
export type SecretKind = 'password' | 'key'

/** How a hidden secret begins, so that it is not hidden twice. */
const HIDDEN = '[hidden'

/**
 * Keys and tokens with a known format, hidden as a whole wherever they appear, each with a name for what it is. The chat
 * uses them too (`chat-secrets.ts`).
 */
export const KEY_SHAPES: { find: RegExp; name: string }[] = [
  { find: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, name: 'private-key' },
  { find: /\bsk-ant-[A-Za-z0-9_-]{20,512}/g, name: 'anthropic-key' },
  { find: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,512}/g, name: 'openai-key' },
  { find: /\bgh[pousr]_[A-Za-z0-9]{30,255}\b/g, name: 'github-token' },
  { find: /\bgithub_pat_[A-Za-z0-9_]{40,255}\b/g, name: 'github-token' },
  { find: /\bglpat-[A-Za-z0-9_-]{20,255}/g, name: 'gitlab-token' },
  { find: /\bxox[abposr]-[A-Za-z0-9-]{10,255}/g, name: 'slack-token' },
  { find: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, name: 'aws-access-key' },
  { find: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, name: 'google-api-key' },
  { find: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,255}\b/g, name: 'stripe-key' },
  { find: /\bnpm_[A-Za-z0-9]{36}\b/g, name: 'npm-token' },
  { find: /\beyJ[A-Za-z0-9_-]{10,4096}\.eyJ[A-Za-z0-9_-]{10,8192}\.[A-Za-z0-9_-]{10,4096}/g, name: 'token' },
  // The sign-in of Google, which Vecdo never keeps: an access token and a refresh token.
  { find: /\bya29\.[A-Za-z0-9_-]{20,2048}/g, name: 'google-sign-in' },
  { find: /(?<![\w/])1\/\/0[A-Za-z0-9_-]{20,2048}/g, name: 'google-sign-in' },
]

const KEYS = KEY_SHAPES.map(({ find }) => find)

/** A value in quotes, or up to the next space or comma. */
const VALUE = String.raw`("[^"\n]{4,}"|'[^'\n]{4,}'|[^\s"',;]{4,})`
/** What comes between a name and its value: "password: x", "password is x", "password က x", `"token": "x"`. */
const BETWEEN = String.raw`["']?\s*(?:[:=]|=>|->|\bis\b|\bwas\b|\bto\b|ကို|က)?\s*`

/**
 * Hidden after what names them. The first group stays, the second is the secret. `always`: whatever the value is, since
 * the place says it is secret. `named`: whatever the value is after a colon or an equals sign, like "password: sunshine".
 * `strict`: only a value with a letter and a digit, where a plain word is likely.
 */
const NAMED: { kind: SecretKind; find: RegExp; always?: boolean; named?: boolean; strict?: boolean }[] = [
  { kind: 'key', find: /(\b(?:Bearer|Basic)\s+)([A-Za-z0-9._~+/=-]{16,})/g, always: true },
  // The password in a link like postgres://user:password@host.
  { kind: 'password', find: /((?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(?=@)/gi, always: true },
  // Not pwd, the shell command.
  {
    kind: 'password',
    find: new RegExp(`((?:\\b(?:password|passwd|passcode)\\b|စကားဝှက်|လျှို့ဝှက်နံပါတ်)${BETWEEN})${VALUE}`, 'giu'),
    named: true,
  },
  {
    kind: 'key',
    find: new RegExp(
      `(\\b(?:secret|token|api[ _-]?key|access[ _-]?key|client[ _-]?secret|private[ _-]?key|auth[ _-]?token)\\b["']?\\s*(?:[:=]|=>|->|\\bis\\b)\\s*)${VALUE}`,
      'giu',
    ),
    named: true,
  },
  // Like OPENAI_API_KEY=… or DB_PASSWORD: … in a pasted .env file. Not MAX_TOKENS=4096.
  {
    kind: 'key',
    find: /(\b[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?)[A-Z0-9_]*\s*[:=]\s*)("[^"\n]{8,}"|'[^'\n]{8,}'|[^\s"',;]{8,})/g,
  },
  // A login written as "name@example.com, Pa55word".
  {
    kind: 'password',
    find: /((?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?:\s*[,/|:]\s*|\s+))([^\s,;]{6,})/g,
    strict: true,
  },
]

/** Words that only stand for a value, like <your password>, ${PASSWORD} or ****. */
const PLACEHOLDER =
  /^(?:[<{[$%].*|\*+|x+|\.+|null|none|nil|undefined|true|false|required|optional|empty|string|number|hidden|redacted|changeme)$/i

const bareOf = (value: string) => value.replace(/^["']|["']$/g, '').replace(/[.!?)]+$/, '')

/** Whether a value is likely a secret and not a word of a sentence, like "the password is wrong". */
function looksSecret(value: string, strict: boolean): boolean {
  const bare = bareOf(value)
  if (bare.length < 4 || PLACEHOLDER.test(bare)) return false
  if (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(bare) || /^[a-z][a-z0-9+.-]*:\/\//i.test(bare)) return false
  if (/^\d+$/.test(bare)) return !strict && bare.length >= 6
  const mixed = /\d/.test(bare) && /\p{L}/u.test(bare)
  if (strict) return mixed
  return mixed || /[^\p{L}\p{N}]/u.test(bare) || bare.length >= 12
}

/** The text with its passwords and keys replaced by "[hidden password]" or "[hidden key]", and what was hidden. */
export function hideSecrets(text: string): { text: string; kinds: SecretKind[] } {
  const kinds = new Set<SecretKind>()
  let hidden = text
  for (const pattern of KEYS) {
    hidden = hidden.replace(pattern, () => {
      kinds.add('key')
      return `${HIDDEN} key]`
    })
  }
  for (const { kind, find, always = false, named = false, strict = false } of NAMED) {
    hidden = hidden.replace(find, (match, before: string, value: string, at: number, all: string) => {
      // Not the word "password" of a secret hidden before, nor that secret again, nor the name of one that the chat
      // hid as "🔑 password (hidden)" (chat-secrets.ts).
      if (all.slice(0, at).endsWith(`${HIDDEN} `) || value.startsWith(HIDDEN) || value.startsWith('(hidden)')) {
        return match
      }
      const isNamed = named && /[:=]\s*$/.test(before) && bareOf(value).length >= 4 && !PLACEHOLDER.test(bareOf(value))
      if (!(always || isNamed || looksSecret(value, strict))) return match
      kinds.add(kind)
      return `${before}${HIDDEN} ${kind}]`
    })
  }
  return { text: hidden, kinds: [...kinds] }
}

/** The text with its passwords and keys hidden. */
export const withoutSecrets = (text: string): string => hideSecrets(text).text
