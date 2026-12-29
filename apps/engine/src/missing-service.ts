import { stripVTControlCharacters } from 'node:util'
import { parse } from 'yaml'

// What a check says that it could not reach on this computer, like a database whose container does not run. These are
// words of a program that an agent may have changed, so they never excuse a failure by themselves: `project-services.ts`
// looks itself whether nothing is there, and whether it is a service of the project at all. A server that the code of the
// task starts itself, and that did not start, is a fault of the code.

/** This computer, as programs write it in an address. */
const HERE = String.raw`(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?|\[?::ffff:127(?:\.\d{1,3}){3}\]?)`
/** Between a host and its port, like `:`, or as Prisma writes them: `localhost`:`5432`. */
const TO_PORT = '[`\'"]?:[`\'"]?'
const REFUSED = String.raw`(?:connection refused|actively refused|ECONNREFUSED|refused\b)`

/** Where a port of this computer stands in what programs say when nobody answers there. */
const PORTS: RegExp[] = [
  // Node, and what is built on it: connect ECONNREFUSED 127.0.0.1:5432
  new RegExp(String.raw`ECONNREFUSED\s+${HERE}${TO_PORT}(\d{1,5})\b`, 'gi'),
  // The fields of an error of Node, one in a line.
  new RegExp(
    String.raw`ECONNREFUSED['"]?,?[^}]{0,120}?address['"]?:\s*['"]${HERE}['"],?\s*['"]?port['"]?:\s*(\d{1,5})\b`,
    'gi',
  ),
  // libpq: connection to server at "localhost" (127.0.0.1), port 5432 failed: Connection refused
  new RegExp(String.raw`server at ['"]${HERE}['"][^\n]{0,60}?, port (\d{1,5}) failed: ${REFUSED}`, 'gi'),
  new RegExp(
    String.raw`${REFUSED}[^]{0,40}?server running on host ['"]${HERE}['"][^]{0,80}?on port (\d{1,5})\b`,
    'gi',
  ),
  // Prisma: Can't reach database server at `localhost:5432`
  new RegExp(String.raw`can't reach database server at [\`'"]?${HERE}${TO_PORT}(\d{1,5})\b`, 'gi'),
  // MySQL: Can't connect to MySQL server on '127.0.0.1:3306' (61)
  new RegExp(String.raw`can't connect to (?:\w+ )?server on ['"]${HERE}${TO_PORT}(\d{1,5})\b`, 'gi'),
  // Go: dial tcp 127.0.0.1:6379: connect: connection refused
  new RegExp(String.raw`dial tcp ${HERE}:(\d{1,5}): connect(?:ex)?: [^\n]{0,80}?${REFUSED}`, 'gi'),
  // Python and Java: connecting to localhost:6379. Connection refused. Connection to localhost:5432 refused.
  new RegExp(String.raw`connect(?:ing|ion) to ${HERE}:(\d{1,5})\.? ${REFUSED}`, 'gi'),
]

/** What docker, its libraries and the filter of Vecdo say when there is no Docker to talk to. */
const DOCKER =
  /cannot connect to the docker daemon|is the docker daemon running|failed to connect to the docker api|docker does not run on this computer|error during connect: [^\n]{0,80}docker|pipe[\\/]docker(DesktopLinuxEngine|_engine)\b|could not find a (working container runtime|valid docker environment)/i
/** The same where a guard keeps it closed, which no Docker that runs changes. */
const CLOSED = /permission denied while trying to connect to the docker/i

/** As much of what came before is looked at again with what comes next, so that nothing is lost between two pieces. */
const OVERLAP = 600
/** A check that names more ports than this says nothing about the services of a project. */
const MOST_PORTS = 20

/** Collects from what a check prints, piece by piece, what it could not reach. */
export class Unreached {
  readonly ports = new Set<number>()
  /** Docker itself was not there. */
  docker = false
  /** Docker was refused by a guard. */
  closed = false
  #before = ''

  add(piece: Buffer | string): void {
    const text = this.#before + stripVTControlCharacters(String(piece))
    this.#before = text.slice(-OVERLAP)
    this.closed ||= CLOSED.test(text)
    this.docker ||= DOCKER.test(text)
    if (!/refused|reach|connect to/i.test(text)) return
    for (const pattern of PORTS) {
      for (const [, digits] of text.matchAll(pattern)) {
        const port = Number(digits)
        if (port > 0 && port < 65_536 && this.ports.size < MOST_PORTS) this.ports.add(port)
      }
    }
  }

  /** Whether it says that anything was missing. */
  get any(): boolean {
    return this.docker || this.closed || this.ports.size > 0
  }
}

/** A range like 7000-7002 is of a few ports: more of them are no list that anybody wrote for a service. */
const MOST_OF_A_RANGE = 50

/** `${NAME:-55432}` as compose reads it without a setting. One without a default is left as it is, and names no port. */
const withDefaults = (text: string): string => text.replace(/\$\{\w+:?-([^{}]*)\}/g, '$1')

/** The ports of this computer in one entry of `ports`: "5432:5432", "127.0.0.1:5432:5432/tcp" or the long form. */
function publishedIn(entry: unknown): number[] {
  const long = entry && typeof entry === 'object' ? (entry as { published?: unknown }).published : undefined
  const said = long ?? (typeof entry === 'string' ? /^(?:.*:)?([^:]+):[^:]+$/.exec(withDefaults(entry))?.[1] : undefined)
  const [, from, to = from] = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(withDefaults(String(said ?? '')).trim()) ?? []
  const [first, last] = [Number(from), Number(to)]
  if (!(first > 0) || last >= 65_536 || last < first || last - first > MOST_OF_A_RANGE) return []
  return Array.from({ length: last - first + 1 }, (_, n) => first + n)
}

/** The ports of this computer that a compose file gives to its services. Only read: nothing in it runs. */
export function composePortsIn(text: string): number[] {
  let file: unknown
  try {
    file = parse(text, { maxAliasCount: 50 })
  } catch {
    return []
  }
  const services = (file as { services?: unknown } | null)?.services
  if (!services || typeof services !== 'object') return []
  const entries = Object.values(services).flatMap((service) => {
    const ports = (service as { ports?: unknown } | null)?.ports
    return Array.isArray(ports) ? (ports as unknown[]) : []
  })
  return [...new Set(entries.flatMap(publishedIn))].sort((a, b) => a - b)
}
