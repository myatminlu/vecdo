import { isIP } from 'node:net'
import { ABC, DIGITS, DOTTED, folded, hasOne, isOf, lettersOf, PLAIN, setOf, wordsIn } from './letters.ts'

// The parts of what names another computer in a line: the address of a page, the one with which somebody signs in, and a host
// by itself. An address is read by the reader of the platform, as a program that goes there reads it, and what programs read
// in more than one way is nobody's: who asks has to tell that.

const LABEL = lettersOf([...PLAIN, '-'].join(''))

/** Whether a text is an address in numbers, also one of six groups in brackets. */
export const isNumbered = (host: string): boolean => isIP(withoutBrackets(host)) !== 0

const withoutBrackets = (host: string): string => (host[0] === '[' && host.at(-1) === ']' ? host.slice(1, -1) : host)

/** Whether a text looks like the host of a server on the web, like db.example.com, also with the dot of the root behind it. */
export function isHostName(text: string): boolean {
  if (!text.includes('.')) return false
  const labels = (text.endsWith('.') ? text.slice(0, -1) : text).split('.')
  const last = labels.pop() ?? ''
  const isLabel = (label: string) => isOf(label, LABEL) && label[0] !== '-' && label.at(-1) !== '-'
  const isTop = (last.length > 1 && isOf(last, ABC)) || (folded(last).startsWith('xn--') && isLabel(last))
  return labels.length > 0 && isTop && labels.every(isLabel)
}

const HERE = setOf('localhost 127.0.0.1 ::1 0.0.0.0')
/** Whether a host is this computer. */
export const isHere = (host: string): boolean => HERE.has(folded(withoutBrackets(host)))

const SCHEME = lettersOf([...PLAIN, '+.-'].join(''))
const ENDS_HOST = lettersOf('/?#')

/** An address with its scheme, like https://db.example.com/shop: `host` as it is written, and `real` as programs take it. */
export interface Address {
  scheme: string
  host: string
  real: string
  /** Its way behind the host, in parts. */
  path: string[]
}

/** `null`: it is none. `'unread'`: it looks like one, and nobody can say where it goes, or programs go to different hosts. */
export function addressOf(text: string): Address | 'unread' | null {
  const at = text.indexOf('://')
  if (at < 1 || !ABC.has(text[0] ?? '') || !isOf(text.slice(0, at), SCHEME)) return null
  const [whole = ''] = wordsIn(text)
  if (whole.includes('\\')) return 'unread'
  try {
    const { protocol, hostname, pathname } = new URL(whole)
    const scheme = protocol.slice(0, -1)
    const [authority = ''] = cutAtOne(whole.slice(at + 3), ENDS_HOST)
    const { host } = withPort(authority.slice(authority.lastIndexOf('@') + 1))
    // http:example.com and http:///example.com are one of the web too, and no host stands there.
    if (host === '' && scheme !== 'file') return 'unread'
    return { scheme, host, real: hostname || host, path: pathname.split('/').filter(Boolean) }
  } catch {
    return 'unread'
  }
}

/** What stands before the first of some letters, and from there on. */
function cutAtOne(text: string, letters: ReadonlySet<string>): [string, string] {
  let at = 0
  while (at < text.length && !letters.has(text[at] ?? '')) at++
  return [text.slice(0, at), text.slice(at)]
}

/** A host with its port behind it, where it has one. */
export function withPort(text: string): { host: string; port?: string } {
  const at = text.lastIndexOf(':')
  const port = text.slice(at + 1)
  const isInBrackets = text[0] === '[' && text.indexOf(']') > at
  return at >= 0 && !isInBrackets && isOf(port, DIGITS) ? { host: text.slice(0, at), port } : { host: text }
}

const USER = lettersOf([...DOTTED, '+'].join(''))

/** Who signs in where, like deploy@db.example.com or git@github.com:me/shop.git, with what stands behind the : there. */
export function signInOf(text: string): { user: string; host: string; path?: string } | null {
  const at = text.indexOf('@')
  if (!isOf(text.slice(0, Math.max(at, 0)), USER)) return null
  const rest = text.slice(at + 1)
  const close = rest[0] === '[' ? rest.indexOf(']') : -1
  const colon = rest.indexOf(':', close + 1)
  const host = colon < 0 ? rest : rest.slice(0, colon)
  if (!(close > 0 ? isNumbered(host) : isOf(host, DOTTED))) return null
  return { user: text.slice(0, at), host, ...(colon < 0 ? {} : { path: rest.slice(colon + 1) }) }
}

/** A computer by its name in the settings of ssh, with a path on it, like shop:/srv/app. A drive of Windows is none. */
export function pathThere(text: string): { host: string; path: string } | null {
  const at = text.indexOf(':')
  const host = text.slice(0, Math.max(at, 0))
  return isOf(host, DOTTED) && !text.startsWith('//', at + 1) ? { host, path: text.slice(at + 1) } : null
}

/** A host without a scheme as curl takes it, with or without its port, and what comes after it: `null` where that is no host. */
export function bareHost(text: string): { host: string; rest?: string } | null {
  const at = text.indexOf('/')
  const { host } = withPort(at < 0 ? text : text.slice(0, at))
  if (host === '' || (host.includes(':') && !isNumbered(host))) return null
  return { host, ...(at < 0 ? {} : { rest: text.slice(at) }) }
}

/** Where everybody has repositories, or images of containers, so that the host alone names nothing. */
const FORGES = setOf(
  'github.com gitlab.com bitbucket.org codeberg.org ghcr.io docker.io quay.io registry.gitlab.com public.ecr.aws gcr.io',
)
const OF_WWW = setOf('github.com gitlab.com bitbucket.org codeberg.org')

export function isOfEverybody(host: string): boolean {
  const name = folded(host)
  if (FORGES.has(name) || (name.startsWith('www.') && OF_WWW.has(name.slice(4)))) return true
  // Like eu.gcr.io and europe-docker.pkg.dev.
  const [first = '', ...rest] = name.split('.')
  return isOf(first, LABEL) && (rest.join('.') === 'gcr.io' || rest.join('.') === 'pkg.dev')
}

/** Letters with which a program may read another address than the one that stands there. */
const TURNS = lettersOf('\\%')

/** Whether an address goes where it looks. */
export const isPlainAddress = (address: string): boolean => {
  if (hasOne(address, TURNS) || address.includes('..') || wordsIn(address).join('') !== address) return false
  const [authority] = cutAtOne(address.slice(address.indexOf('://') + 3), ENDS_HOST)
  const scheme = folded(address.slice(0, Math.max(address.indexOf('://'), 0)))
  return !((scheme === 'http' || scheme === 'https') && authority.includes('@'))
}
