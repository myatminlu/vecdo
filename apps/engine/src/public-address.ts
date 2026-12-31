import { lookup } from 'node:dns/promises'
import { BlockList, isIP, isIPv4, isIPv6 } from 'node:net'

// Whether an address is one of the internet, like https://example.com/page. Only with those a script that the user let run
// for the rest of a task runs without a question where they never saw them (script-for-task.ts): one in their own network,
// like a router, a database or another program of this computer, has what only they may see and do. So the name of a
// server counts only when everything that it leads to is public now.
//
// A moment later it may lead elsewhere, and a server can send a program on to any other address. Vecdo does not see that,
// here as little as for a line with curl alone, which is not asked either: what holds both is the guard of the task.

/** What the system finds for the name of a server, which programs like curl ask as well. */
export type Lookup = (host: string) => Promise<string[]>
export const systemLookup: Lookup = async (host) => (await lookup(host, { all: true })).map(({ address }) => address)

/** The parts of the internet that are none: of this computer, a network at home or in an office, and for tests. */
const NOT_PUBLIC = new BlockList()
for (const part of [
  '0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.0.2.0/24',
  '192.88.99.0/24 192.168.0.0/16 198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/3',
  // Those of IPv6 that have another address in them, and for documents.
  '2001::/23 2001:db8::/32 2002::/16 3fff::/20',
].flatMap((parts) => parts.split(' '))) {
  const [start = '', length = ''] = part.split('/')
  NOT_PUBLIC.addSubnet(start, Number(length), isIPv4(start) ? 'ipv4' : 'ipv6')
}
/** The only part of IPv6 of which servers of the internet have their addresses. */
const GLOBAL = new BlockList()
GLOBAL.addSubnet('2000::', 3, 'ipv6')

export function isPublic(address: string): boolean {
  if (isIPv4(address)) return !NOT_PUBLIC.check(address)
  return isIPv6(address) && GLOBAL.check(address, 'ipv6') && !NOT_PUBLIC.check(address, 'ipv6')
}

/** Ends of names that lead into a network of one's own, or to no server that everybody reaches. */
const OWN_NAMES = /\.(local|localhost|localdomain|internal|intranet|lan|home|corp|private|test|invalid|arpa|onion)$/i
const ADDRESS =
  /^https?:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59}))(?:[/?#].*)?$/is

/**
 * The name of the server in a plain address of a page: `null` for all else, like one with a number, a port, a password or
 * another scheme, and for one whose path leads up, which could be the name of a file for a script.
 */
export function publicHost(address: string): string | null {
  if (address.length > 2000 || /[\p{C}\p{Z}'"`$\\<>|^{}]|(^|[/\\])(\.|%2e){1,2}([/?#\\]|$)/iu.test(address)) return null
  const host = ADDRESS.exec(address)?.[1]
  return host === undefined || OWN_NAMES.test(host) ? null : host.toLowerCase()
}

/** A number as programs take one for an address: 127.1, 0x7f000001 and 2130706433 are 127.0.0.1, but 30 is a number. */
const AS_NUMBER = /^(?=.*\.|0x|\d{9})(0x[0-9a-f]*|\d+)(\.(0x[0-9a-f]*|\d+)){0,3}$/i

/**
 * Whether a word names a server by a number or by a name of one's own network, also without http:// before it, as curl
 * takes it: 192.168.1.1/admin, localhost:3000 or printer.local.
 */
export function isOwnServer(word: string): boolean {
  const [host = ''] = word
    // Letters that look like others are those for a server too, like the digits in a circle.
    .normalize('NFKC')
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^[^/?#]*@/, '')
    .split(/[/?#\\]/)
  // An address of IPv6 may end like one with a port.
  return [host, host.replace(/:\d*$/, '')].some((one) => {
    const name = one.replace(/^\[|\]$/g, '').replace(/\.$/, '')
    return isIP(name) !== 0 || AS_NUMBER.test(name) || /^localhost$/i.test(name) || OWN_NAMES.test(name)
  })
}

/** Not more names than a line has that somebody reads, not longer than anybody waits for a command, and two at once. */
const MOST = 40
const WAIT_MS = 3000
const AT_ONCE = 2
let looking = 0
const waiting: (() => void)[] = []

/**
 * Whether all of these servers are public by now, as far as the system says it in time. Of the whole engine only two names
 * are looked for at once, because each takes one of the few threads that also read its files.
 */
export async function arePublic(hosts: Iterable<string>, look: Lookup, waitMs = WAIT_MS): Promise<boolean> {
  const names = [...new Set(hosts)]
  if (names.length > MOST) return false
  let isOver = false
  const isPublicNow = async (name: string) => {
    while (looking >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
    looking++
    try {
      const found = isOver ? [] : await look(name)
      return found.length > 0 && found.every(isPublic)
    } catch {
      return false
    } finally {
      looking--
      waiting.shift()?.()
    }
  }
  let timer: NodeJS.Timeout | undefined
  const inTime = new Promise<false>((resolve) => {
    timer = setTimeout(resolve, waitMs, false)
  })
  try {
    return await Promise.race([inTime, Promise.all(names.map(isPublicNow)).then((all) => all.every(Boolean))])
  } finally {
    isOver = true
    clearTimeout(timer)
  }
}
