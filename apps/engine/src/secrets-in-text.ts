import { createHash } from 'node:crypto'
import { isNoSecret, isSignIn, KEY_SHAPES, secretsIn } from '@vecdo/protocol'
import { BLANKS, endOf, folded, hasOne, lettersOf, nextOf, partsBetween, setOf, wordsIn } from './letters.ts'
import { secretsOf, unspacedAt, withoutSecrets } from './masking.ts'

// What of a text looks like a password or a key, where that holds up the work: a push with documents (docs-offer.ts) and what
// Vecdo Bot writes to a task (vecdo-bot-tools.ts). The notes of Vecdo hide much more (masking.ts), because a word too many
// does no harm there: the HMAC of "the secret = HMAC of its id", the type of `token: string` and the manager of "a password
// manager". Here it would stop the work, so each place where a name of a password stands is looked at once more. What has
// the shape of a key or of a password that somebody made up is one. What only stands there as one, like a plain word behind
// "password:", may be one: that tells who knows what the text means, the agent that wrote it, and it hears where it stands.

/** Something in a text that looks like a password or a key. */
export interface Seen {
  value: string
  /** It is one by its shape, whatever anybody says of it. */
  isSure: boolean
  /** The line, from 1 on. */
  line: number
  /** What stands around it in its line, without it. */
  shown: string
}

/** Something in a document that looks like a password or a key, and where: never the value itself. */
export interface InDocs extends Omit<Seen, 'value'> {
  /** The document as the user reads its name. */
  file: string
  /** The commit that wrote it, where it is not pushed yet: nothing for the document as it is now. */
  commit: string | null
  /** What this one is called by. */
  mark: string
}

/** The documents in which they are, each once. */
export const filesOf = (found: readonly InDocs[]): string[] => [...new Set(found.map(({ file }) => file))]

/** What something is called by, so that nobody has to keep it itself. */
export const markOf = (file: string, value: string): string =>
  createHash('sha256')
    .update(JSON.stringify([file, value]))
    .digest('hex')

// ---- What stands there ----

const QUOTES = lettersOf('"\'`“”‘’')
const OPENS = lettersOf('([{<')
const CLOSES = lettersOf(')]}>')
/** What may stand around a word that does not belong to it. */
const BESIDE = lettersOf('"\'`“”‘’()[]{}<>.,;:!?*_|။၊')
/** What says that a value follows: password: x, PASSWORD=x, password => x, and admin / x. */
const SIGNS = lettersOf(':=>/')
/** What parts a word or a name in several, like one-time, confirmed_at and docs/keys. */
const JOINTS = lettersOf('._-/')
/** What a list goes on with, and what ends a word of it. */
const COMMAS = lettersOf(',;၊')
const AFTER_WORD = new Set([...BLANKS, ...COMMAS, ...SIGNS])
/** What says it in a sentence: the password is x, and password က x. */
const SAYS = setOf('is was to က ကို')
/** What parts the words of a name and of a phrase. */
const IN_NAMES = lettersOf('._-/ ')
/** What code has and hardly a password: getOrThrow<string>(, and the | of a pattern. */
const OF_CODE = lettersOf('()<>[]{}|=;`\\')
/** What parts a token, like the sk_live of its key. */
const IN_TOKENS = lettersOf('_-./+=:,')

/** What code calls a password, a key or a token. */
const NAMES = setOf(
  `password passwd passphrase passcode pass pwd secret secrets token tokens key keys apikey credential credentials auth
  hash username user email login id name field`,
)
/** What documents say that one is made of, kept as or like, and what every image of a database is set up with. */
const KINDS = setOf(
  `string str text varchar char character bytes byte bytea blob buffer uint8array arraybuffer int integer number float
  bigint boolean bool object any unknown never date datetime timestamp uuid uuidv4 uuidv7 ulid jwt jwe jws hmac sha1
  sha256 sha512 md5 hs256 hs512 rs256 es256 eddsa ed25519 aes aes-256 aes-256-gcm chacha20 argon2 argon2i argon2id
  bcrypt scrypt pbkdf2 base64 base64url hex utf8 utf-8 ascii pem der pkcs8 x509 oauth oauth2 oidc saml totp hotp otp
  webauthn rsa ecdsa hashed encrypted masked random generated expired revoked invalid valid missing wrong rotated unset
  postgres`,
)

/** How a value stands in its line. */
interface Place {
  /** Without what stands around it. */
  bare: string
  isQuoted: boolean
  /** A sign says that it is the value, or it is given to an option, as in -px. */
  isSet: boolean
  /** Right behind that sign, as in PASSWORD=x. */
  isNext: boolean
  /** A word of the sentence says so: the password is x. */
  isSaid: boolean
  isInBrackets: boolean
  /** The sentence goes on behind it, or a list of words. */
  goesOn: boolean
  /** The rest of it is left out, as in sk_live_…. */
  isCut: boolean
}

const HAS_LETTER = /\p{L}/u
const HAS_SMALL = /\p{Ll}/u
const SMALL_WORDS = /^\p{Ll}+(?: \p{Ll}+)+$/u
/** Of more with a number in it somebody made a sentence, and no password. */
const MOST_WORDS = 6
/** What a password has, and not a word. */
const HAS_SIGN = /[\p{N}!@#$%^&*~]/u
const ONLY_LETTERS = /^[\p{L}\p{M}]+$/u
const ONLY_DIGITS = /^\p{N}+$/u
/** A name as code writes it, like ownSecrets, and what belongs to something, like user.password. */
const IN_CAMELS = /^\p{L}*\p{Ll}\p{Lu}\p{L}*$/u
const OWNED = /^[\p{L}_$]+(?:\.[\p{L}_$]+)+$/u
const WORD = /[\p{L}\p{N}]/u
const CAPITAL = /(?=\p{Lu})/u

/** Only plain words, one or several that are joined. */
const isWords = (text: string): boolean => {
  const parts = partsBetween(text, JOINTS)
  return parts.length > 0 && parts.every((part) => ONLY_LETTERS.test(part))
}

/** One letter makes up half of it, like the x of sk_live_xxxxxxxxxxxx: nobody takes that for a real one. */
function isFilled(value: string): boolean {
  const times = new Map<string, number>()
  for (const letter of value) times.set(letter, (times.get(letter) ?? 0) + 1)
  return Math.max(0, ...times.values()) * 2 >= value.length
}

/** A part as no word or name has it, but a token: many letters with digits between them. */
const isRandom = (bare: string): boolean =>
  partsBetween(bare, IN_TOKENS).some((part) => part.length >= 16 && /\p{N}/u.test(part) && HAS_LETTER.test(part))

/** A key of a known format is one wherever it stands, and so is a sign-in of an account. But not where only its edges are. */
function isKey(value: string): boolean {
  if (isFilled(value) || (value.startsWith('-----BEGIN') && !isRandom(value))) return false
  return isSignIn(value) || KEY_SHAPES.some(({ find }) => value.search(find) >= 0)
}

/** Whether the sentence goes on with a word right behind a value, or a list with words that commas part: name, task, trip. */
function goesOnAt(line: string, to: number): boolean {
  const behind = endOf(line, QUOTES, to)
  const after = endOf(line, COMMAS, behind)
  const next = endOf(line, QUOTES, endOf(line, BLANKS, after))
  if (!BLANKS.has(line[after] ?? '') || !WORD.test(line[next] ?? '')) return false
  return after === behind || COMMAS.has(line[nextOf(line, AFTER_WORD, next)] ?? '')
}

/** How what stands at a place of a line stands there, and `null` where it is no value of the name before it at all. */
function placeAt(line: string, at: number, value: string): Place | null {
  const [first = '', behind = ''] = [value[0], line[at - 1]]
  // "Set password" and "Change password": the quote ends what stands before it. Nor is it one behind <password>, or the
  // beginning of a block of code.
  if (QUOTES.has(first) && (WORD.test(behind) || BLANKS.has(value[1] ?? ''))) return null
  if (CLOSES.has(first) || value.startsWith('```')) return null
  const from = Math.min(endOf(line, BESIDE, at), at + value.length)
  let to = at + value.length
  while (to > from && BESIDE.has(line[to - 1] ?? '')) to--
  const quote = line[from - 1] ?? ''
  const isQuoted = QUOTES.has(quote)
  // password (`410 SET_UP_AGAIN`): all that stands in the quotes.
  const closes = isQuoted ? line.indexOf(quote, from) : -1
  if (closes > endOf(line, BESIDE, to)) to = closes

  let before = from
  while (before > 0 && (QUOTES.has(line[before - 1] ?? '') || BLANKS.has(line[before - 1] ?? ''))) before--
  const sign = line[before - 1] ?? ''
  let word = before
  while (word > 0 && !BLANKS.has(line[word - 1] ?? '')) word--
  const isOption = line[word] === '-' && before - word > 1
  // password/key and secret-less are one word with the name before it.
  if (!isOption && WORD.test(behind) && JOINTS.has(first) && isWords(value)) return null

  const end = at + value.length
  const isCutAt = (place: number) => line[place] === '…' || line.startsWith('...', place)
  const hasDots = [line.slice(from, end), line.slice(from, to)].some(
    (text) => text.includes('…') || text.includes('...'),
  )
  return {
    ...{ bare: line.slice(from, to), isQuoted, isSet: SIGNS.has(sign) || isOption, isNext: before === from },
    isSaid: SAYS.has(folded(line.slice(word, before))),
    isInBrackets: OPENS.has(first),
    goesOn: goesOnAt(line, to),
    isCut: hasDots || isCutAt(to) || isCutAt(end),
  }
}

/** Whether what stands like this is a password for sure, whether it may be one, or `null` for a word of the text. */
function kindOf({ bare, ...place }: Place, isShaped: boolean): 'sure' | 'maybe' | null {
  // In a script without spaces, like Burmese, what follows the name is the next word.
  if (bare.length < 4 || KINDS.has(folded(bare)) || NAMES.has(folded(bare)) || unspacedAt(bare) === 0) return null
  if ((isNoSecret(bare) && !ONLY_DIGITS.test(bare)) || isFilled(bare)) return null
  const { isQuoted, isSet, isNext, goesOn } = place
  const isMixed = HAS_LETTER.test(bare) && HAS_SIGN.test(bare)
  // Words that somebody made a password of, and no sentence and no name of a button.
  if (hasOne(bare, BLANKS)) {
    const isPhrase = SMALL_WORDS.test(bare) || (isMixed && wordsIn(bare).length <= MOST_WORDS && !bare.includes('. '))
    return isQuoted && isSet && isPhrase && !saysName(bare) ? 'maybe' : null
  }
  // The beginning of a token opens nothing, and the first part of a JWT only says how it is signed.
  if (place.isCut) return isRandom(bare) && (!bare.startsWith('eyJ') || bare.includes('.')) ? 'maybe' : null
  if (hasOne(bare, OF_CODE)) return isMixed && (isShaped || isNext) ? 'maybe' : null
  if (isMixed && (isShaped || isRandom(bare))) return 'sure'
  // password (hunter2), but not password (D-097), and the password is hunter2, but not that it is a 12-letter word.
  const isOne = partsBetween(bare, JOINTS).some((part) => HAS_SMALL.test(part) && HAS_SIGN.test(part))
  if (isMixed) return isQuoted || isSet || ((place.isInBrackets || place.isSaid) && isOne) ? 'maybe' : null
  // The name of something in code that has one: hashedPassword, user.password and access_token.
  const isCamel = IN_CAMELS.test(bare)
  if ((isCamel || OWNED.test(bare)) && (!(isSet && isQuoted) || (isCamel && saysName(bare)))) return null
  if (bare.includes('_') && saysName(bare) && !(isSet && (isQuoted || isNext))) return null
  return isQuoted || (isSet && !goesOn) ? 'maybe' : null
}

/** Whether one of its words is a name of a password itself. */
const saysName = (bare: string): boolean =>
  partsBetween(bare, IN_NAMES).some((part) => part.split(CAPITAL).some((one) => NAMES.has(folded(one))))

// ---- All of a text ----

/** More in one text nobody reads one by one. */
const MOST = 50
/** So much of its line stands before it and after it. */
const AROUND = { before: 70, after: 40 }

/** What stands around it, without it and without any other one. */
function shownAt(line: string, at: number, value: string): string {
  const [from, to] = [Math.max(0, at - AROUND.before), at + value.length + AROUND.after]
  const before = withoutSecrets(line.slice(from, at)).trimStart()
  const after = withoutSecrets(line.slice(at + value.length, to)).trimEnd()
  return `${from > 0 ? '…' : ''}${before}[hidden]${after}${to < line.length ? '…' : ''}`
}

const valuesIn = (text: string): { shaped: string[]; all: Set<string> } => {
  const shaped = secretsIn(text).map(({ value }) => value)
  return { shaped, all: new Set([...shaped, ...secretsOf(text)]) }
}

/** What in a text looks like a password or a key, each once, where it stands first as one. */
export function seenIn(text: string): Seen[] {
  const { shaped, all } = valuesIn(text)
  // The longest first: Hunter2Hunter2! is the same one as Hunter2Hunter2, which another rule finds there.
  const values = [...all].filter((value) => value.trim() !== '').sort((a, b) => b.length - a.length)
  if (values.length === 0) return []
  const lines = text.split('\n')
  // Of a word that stands in many places only those count where its line says that it is one.
  const named = new Map<string, number[]>()
  for (const [n, line] of lines.entries())
    for (const value of valuesIn(line).all) named.set(value, [...(named.get(value) ?? []), n])
  const found: Seen[] = []
  // Another rule finds the same one without its last sign.
  const isPart = (value: string, line: string, at: number) =>
    found.some((one) => one.value !== value && line.startsWith(one.value, at - one.value.indexOf(value)))
  for (const value of values) {
    if (found.length >= MOST) break
    const [first = ''] = value.split('\n').filter((line) => line.trim() !== '')
    const isShaped = shaped.some((one) => one.includes(value) || value.includes(one))
    for (const { n, before } of named.get(value)?.map((n) => ({ n, before: '' })) ?? belowName(lines, value, first)) {
      const line = lines[n] ?? ''
      const kindAt = (at: number) => {
        if (isPart(value, line, at)) return null
        const stands = placeAt(before + line, before.length + at, first)
        return isKey(value) ? 'sure' : stands && kindOf(stands, isShaped)
      }
      const at = placesOf(line, first).find((at) => kindAt(at) !== null)
      if (at === undefined) continue
      found.push({ value, isSure: kindAt(at) === 'sure', line: n + 1, shown: shownAt(line, at, first) })
      break
    }
  }
  return found.sort((a, b) => a.line - b.line)
}

/** The lines of a value whose name stands in the line before it, as of "Password:", and of a key of several lines. */
function belowName(lines: readonly string[], value: string, first: string): { n: number; before: string }[] {
  const there = [...lines.keys()].filter((n) => lines[n]?.includes(first)).slice(0, MOST)
  if (isKey(value)) return there.map((n) => ({ n, before: '' }))
  return there
    .map((n) => ({ n, before: `${lines.slice(0, n).findLast((line) => line.trim() !== '') ?? ''} ` }))
    .filter(({ n, before }) => valuesIn(before + lines[n]).all.has(value))
}

function placesOf(line: string, value: string): number[] {
  const places: number[] = []
  for (let at = line.indexOf(value); at >= 0; at = line.indexOf(value, at + value.length)) places.push(at)
  return places
}

// ---- Who has heard of it ----

/** An answer comes no faster. What the same answer wanted besides, it wanted before anybody told it of this. */
const READS_MS = 1_000
/** Of so many it is kept what they have heard. */
const MOST_TOLD = 100

/**
 * What an agent has heard of that only may be a password. It wrote the text and knows what it means, so what it leaves there
 * after that is none. What is one by its shape goes nowhere, whatever anybody says of it.
 */
export class HeardOf {
  /** By who was told, and by what it is called: when. */
  readonly #told = new Map<string, Map<string, number>>()

  /** What of these holds the work of somebody up. `asked`: when they wanted it, because to look for these takes a while. */
  unheard<One extends { isSure: boolean; mark: string }>(
    who: string,
    found: readonly One[],
    asked = Date.now(),
  ): One[] {
    const told = this.#told.get(who)
    return found.filter(({ isSure, mark }) => {
      const at = told?.get(mark)
      return isSure || at === undefined || asked - at < READS_MS
    })
  }

  tells(who: string, found: readonly { mark: string }[]): void {
    const told = this.#told.get(who) ?? new Map<string, number>()
    for (const { mark } of found) if (!told.has(mark)) told.set(mark, Date.now())
    this.#told.delete(who)
    this.#told.set(who, told)
    const [oldest] = this.#told.keys()
    if (this.#told.size > MOST_TOLD && oldest !== undefined) this.#told.delete(oldest)
  }
}
