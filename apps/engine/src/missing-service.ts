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
  new RegExp(String.raw`${REFUSED}[^]{0,40}?server running on host ['"]${HERE}['"][^]{0,80}?on port (\d{1,5})\b`, 'gi'),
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
  const said =
    long ?? (typeof entry === 'string' ? /^(?:.*:)?([^:]+):[^:]+$/.exec(withDefaults(entry))?.[1] : undefined)
  const [, from, to = from] = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(withDefaults(String(said ?? '')).trim()) ?? []
  const [first, last] = [Number(from), Number(to)]
  if (!(first > 0) || last >= 65_536 || last < first || last - first > MOST_OF_A_RANGE) return []
  return Array.from({ length: last - first + 1 }, (_, n) => first + n)
}

/**
 * The ports in a container by which it is known as something that a project uses, whoever made its image: mail (1025),
 * SQL Server, Oracle, MySQL, NATS, Postgres, RabbitMQ, Redis, Neo4j, ClickHouse, Cassandra, Kafka, Elasticsearch,
 * memcached, CockroachDB and MongoDB.
 */
const KNOWN = [1025, 1433, 1521, 3306, 4222, 5432, 5672, 6379, 7687, 8123, 9042, 9092, 9200, 11211, 26257, 27017]
/** Whether one of these ports is known, as Docker and compose write them: 5432, "5432/tcp" or "55432:5432". */
export const isKnownInside = (ports: readonly unknown[]): boolean =>
  ports.some((port) => KNOWN.includes(Number(/(\d+)(?:\/\w+)?$/.exec(String(port).slice(-20))?.[1])))

/** A service in a compose file. */
export interface ComposeService {
  name: string
  /** The ports of this computer that lead to it. */
  ports: number[]
  /**
   * It runs the code of the project itself, or needs one that does, like a proxy before it: its image is built here, or
   * a whole folder is in it from where the file is. What is known by its port is none, like a database with more in it.
   */
  code: boolean
}

/** A whole folder in `volumes`: the one of the file or one above it, like ".:/app" or "../..". */
const WHOLE = /^(?:\$\{?PWD\}?\/?|(?:\.{1,2}(?:\/|(?=:|$)))+)(?=:|$)/
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** The services in a compose file. Only read: nothing in it runs. */
export function composeServicesIn(text: string): ComposeService[] {
  let file: unknown
  try {
    file = parse(text, { maxAliasCount: 50, merge: true })
  } catch {
    return []
  }
  const services = (file as { services?: unknown } | null)?.services
  if (!services || typeof services !== 'object') return []
  const all = Object.entries(services).map(([name, service]) => {
    const { build, depends_on, expose, ports, volumes } = (service ?? {}) as Record<string, unknown>
    const inside = listOf(ports).map((entry) => (entry as { target?: unknown } | null)?.target ?? entry)
    const from = listOf(volumes).map((entry) => (entry as { source?: unknown } | null)?.source ?? entry)
    return {
      ...{ name, ports: [...new Set(listOf(ports).flatMap(publishedIn))] },
      known: isKnownInside([...inside, ...listOf(expose)]),
      built: build != null || from.some((entry) => WHOLE.test(String(entry))),
      needs: Array.isArray(depends_on) ? depends_on : Object.keys(depends_on ?? {}),
    }
  })
  const code = new Set(all.filter(({ built, known }) => built && !known))
  // Those that are added on the way are looked at too.
  for (const { name } of code) for (const one of all) if (!one.known && one.needs.includes(name)) code.add(one)
  return all.map((one) => ({ name: one.name, ports: one.ports, code: code.has(one) }))
}
