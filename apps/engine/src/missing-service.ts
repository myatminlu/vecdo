import { stripVTControlCharacters } from 'node:util'
import { parse } from 'yaml'

// What a check says that it could not reach on this computer, like a database whose container does not run. These are
// words of a program that an agent may have changed, so they never excuse a failure by themselves: `project-services.ts`
// looks itself whether nothing is there, and whether it is a service of the project at all. A server that the code of the
// task starts itself, and that did not start, is a fault of the code.

/** This computer, as programs write it in an address. */
const HERE = String.raw`(?<!\w)(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[?(?:::1|(?:0:){7}1|::ffff:127(?:\.\d{1,3}){3})\]?)`
/**
 * An address here with its port, however a program writes the two: localhost:5432, `localhost`:`5432`, "localhost" port
 * 5432, "localhost" (127.0.0.1), port 5432, ('127.0.0.1', 5432), host='localhost', port=5432 or
 * (host=localhost)(port=5432), and tcp:5432 of wait-on.
 */
const ADDRESS = new RegExp(
  `(?:${HERE}${String.raw`(?:/<unresolved>)?['"\`|]?(?: \([\w.:]+\))?(?::['"\`]?|,? (?:port[ =:] ?)?|\)\(port=)|\btcp:(?!\d+\.))(\d{1,5})\b`}`,
  'gi',
)
/** What a line says when nobody answered at the address in it. */
const NOBODY =
  /refused\b|connect call failed|unabletoconnect|no response|not be established|time(?:d ?)?out|(?:can't|cannot|couldn't|could not|failed to|unable to) (?:reach|connect)/i
/** The same in more than one line, or without the name of this computer. */
const IN_LINES = [
  // The fields of an error of Node, libpq before its version 14, and Bun.
  String.raw`ECONNREFUSED['"],?[^}]{0,120}?address['"]?:\s*['"]${HERE}['"],?\s*['"]?port['"]?:\s*(\d{1,5})\b`,
  String.raw`connection refused[^]{0,40}?server running on host ['"]${HERE}['"][^]{0,80}?on port (\d{1,5})\b`,
  String.raw`able to access the url\?\s+path: ['"]\w+://${HERE}:(\d{1,5})\b`,
  // The socket of a Postgres that runs without Docker, as libpq says it, before its version 14 too, and pg_isready.
  String.raw`server on socket ['"][^'"\n]{0,200}\.s\.PGSQL\.(\d{1,5})['"] failed: (?:no such file|connection refused)`,
  String.raw`accepting\s+connections on unix domain socket ['"][^'"\n]{0,200}\.s\.PGSQL\.(\d{1,5})\b`,
  String.raw`(?:/tmp|/run/postgresql):(\d{1,5}) - no response`,
].map((pattern) => new RegExp(pattern, 'gi'))
/** A connection that was refused, in a line without an address, here or elsewhere: "Connection refused (os error 61)". */
const REFUSED = /ECONNREFUSED|connection[ _]?refused|actively refused/i
const ELSEWHERE = /(?:\d{1,3}(?:\.\d{1,3}){3}|\])['"`|]?:\d|\bport[ =]\d|\.sock\b/i
/** A database that answers, and has only begun to start. */
const STARTING =
  /the database system is (?:starting up|not yet accepting)|LOADING Redis is loading|\d - rejecting connections/i
/** What else a check says that lacks something, and not what. */
const VAGUE = new RegExp(
  [
    // Node tries both addresses of `localhost` and throws one error for them, of which Jest 29 and many logs show no more.
    String.raw`\bAggregateError:\s*$|(?:^|:)\s*AggregateError\s*$`,
    // Setting up waits for a database until its time is over: Vitest, Jest, Mongoose and MongoDB.
    String.raw`\bhook timed out in \d|\btimeout of \d+ ?ms for a hook\b|\b(?:buffering|server selection) timed out\b`,
    // docker exec and docker compose exec.
    String.raw`\b(?:container|service) \S{1,80} is not running\b`,
    // Java in the short form of Gradle, which leaves out the message, then ioredis, sqlx, httpx, `fetch` of Node and Bun.
    String.raw`\bjava\.net\.ConnectException\b|\bmax retries per request limit\b|\bpool ?timed ?out\b`,
    String.raw`\ball connection attempts failed\b|(?:^|[:'"])\s*fetch failed(?=\s*$|['"])|\bERR_(?:POSTGRES|MYSQL|REDIS)_CONNECTION_`,
    // SQL Server, MySQL and RabbitMQ of .NET.
    String.raw`\bestablishing a connection to SQL Server\b|\bconnect to any of the specified\b|\bspecified endpoints were reachable\b`,
    // Clients of MySQL say which computer, and not always at which port.
    String.raw`(?:can't|cannot|could not|failed to|unable to) (?:reach|connect to) [^\n]{0,60}?${HERE}`,
    STARTING.source,
  ].join('|'),
  'i',
)

/** A server that a check starts itself and that did not start, as Playwright and Cypress say it: never why. */
const OWN_SERVER = /\bfrom config\.webServer\b|\bcypress (?:could not|failed to) verify that (?:this|your) server\b/i

/** What docker, its libraries and the filter of Vecdo say when there is no Docker to talk to, or none that is ready. */
const DOCKER = new RegExp(
  [
    "(?:cannot|couldn't) connect to (?:the )?docker daemon",
    'is the docker daemon running',
    'failed to connect to the docker api',
    'docker (?:does not run on this computer|did not answer: it takes requests|is either not running or misconfigured)',
    'docker desktop is (?:unable to start|manually paused)',
    // Scripts that look for it themselves.
    "docker (?:(?:daemon|desktop|engine) )?(?:is not|isn't) running",
    String.raw`error during connect: [^\n]{0,80}docker`,
    'could not find a (?:working container runtime|valid docker environment)|rootless docker not found',
    'error while fetching server api version',
    // Its pipe on Windows, which says in the language of the user why it is not there.
    String.raw`pipe(?:[\\/]|%2F)docker(?:DesktopLinuxEngine|_engine)\b`,
  ].join('|'),
  'i',
)
/** Its socket, as programs name it when they cannot talk to it. */
const SOCKET = /docker[\w.-]{0,40}\.sock\b/i
const NO_SOCKET = /refused\b|ENOENT|not found|no such file|internal server error/i
/** The same where a guard keeps it closed, which no Docker that runs changes. */
const NOT_ALLOWED = /permission|not permitted|access is denied|EPERM|EACCES/i
const TO_DOCKER = /connect to the docker|server api version|pipe[\\/]docker/i

/** One of these words is in every line that says any of this, so that the many others cost little. */
const HINT =
  /refused|connect|reach|docker|container runtime|aggregateerror|time(?:d ?)?out|no response|be established|not running|the database system|loading redis|max retries|fetch failed|webserver|cypress/i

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
  /** Something answered that was not ready yet. */
  starting = false
  #vague = false
  #ownServer = false
  #before = ''

  add(piece: Buffer | string): void {
    const text = this.#before + stripVTControlCharacters(String(piece))
    this.#before = text.slice(-OVERLAP)
    for (const line of text.split('\n')) {
      if (!HINT.test(line)) continue
      if (NOBODY.test(line)) this.#name(line.matchAll(ADDRESS))
      this.#vague ||= (REFUSED.test(line) && !ELSEWHERE.test(line)) || VAGUE.test(line)
      this.starting ||= STARTING.test(line)
      this.#ownServer ||= OWN_SERVER.test(line)
      const [socket, closed] = [SOCKET.test(line), NOT_ALLOWED.test(line)]
      if (closed) this.closed ||= socket || TO_DOCKER.test(line)
      else this.docker ||= DOCKER.test(line) || (socket && NO_SOCKET.test(line))
    }
    for (const pattern of IN_LINES) this.#name(text.matchAll(pattern))
  }

  #name(found: Iterable<RegExpExecArray>): void {
    for (const [, digits] of found) {
      const port = Number(digits)
      if (port > 0 && port < 65_536 && this.ports.size < MOST_PORTS) this.ports.add(port)
    }
  }

  /** Whether it lacked something, as far as its words tell, and names no port of this computer. */
  get vague(): boolean {
    return this.#vague && this.ports.size === 0
  }

  /** Whether it says that anything was missing, also its own server, which may need what else is. */
  get any(): boolean {
    return this.docker || this.closed || this.#vague || this.#ownServer || this.ports.size > 0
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

/** The last part of the name of an image, like shop-web of ghcr.io/acme/shop-web:2. */
const lastOf = (image: string): string => image.slice(image.lastIndexOf('/') + 1).split(/[:@]/, 1)[0] ?? ''
/** A name by its words, like " bakery shop " for "Bakery_shop". */
const wordsOf = (name: string): string => ` ${(name.toLowerCase().match(/[a-z0-9]+/g) ?? []).join(' ')} `

/**
 * Whether an image is called like one of these folders, as what a project builds and keeps in a registry is, like
 * ghcr.io/acme/shop-web:2 of the folder `shop`. What runs in it is the code of the project, of another day.
 */
export function isCalledLike(image: string, folders: readonly string[]): boolean {
  const joined = (words: string) => words.replaceAll(' ', '')
  const called = wordsOf(lastOf(image))
  return folders.map(wordsOf).some((name) => {
    const whole = joined(name)
    // The two often write their words in other ways: the folder BakeryShop, and the image bakery-shop-web.
    return whole !== '' && (called.includes(name) || (whole.length >= 5 && joined(called).startsWith(whole)))
  })
}

/** Images that answer nobody by themselves: what runs in them is code that they get, like that of the project. */
const ONLY_RUNS =
  /^(?:node|bun|deno|python|ruby|php|golang|rust|openjdk|eclipse-temurin|amazoncorretto|maven|gradle|elixir|swift|sdk|aspnet)$/i
export const onlyRuns = (image: string): boolean => ONLY_RUNS.test(lastOf(image))

/** Where code and pages are in a container that gets them, like /usr/src/app and /usr/share/nginx/html, however deep. */
const PLACE_OF_CODE =
  /^\/(?:app|code|src|srv|site|www|public|workspaces?|usr\/(?:src|app|share\/(?:nginx|caddy)|local\/(?:apache2\/htdocs|tomcat\/webapps))|var\/(?:www|task)|opt\/app|home\/[^/]+\/(?:app|src))(?:\/|$)/i
/** Settings and data, which a service can have there too. */
const NO_CODE =
  /\/(?:data|db|conf(?:ig)?|logs?|cache|storage|uploads?|backups?|certs?|ssl|secrets?)\/?$|\.(?:ya?ml|json|toml|ini|conf|cfg|env|properties|pem|crt|key|sql|db|sqlite3?|log)$/i
/** Whether what a container gets at this place in it is code that it runs, or pages that it shows. */
export const isForCode = (place: string): boolean => PLACE_OF_CODE.test(place) && !NO_CODE.test(place)

/** A service in a compose file. */
export interface ComposeService {
  name: string
  /** The ports of this computer that lead to it. */
  ports: number[]
  /**
   * It runs the code of the project itself, or needs one that does, like a proxy before it: its image is built here or
   * called like the project, or a folder of this computer is in it, a whole one, in what only runs code or where code and
   * pages are. What is known by its port is none, like a database with more in it.
   */
  code: boolean
}

/** A whole folder in `volumes`: the one of the file or one above it, like ".:/app" or "../..". */
const WHOLE = /^(?:\$\{?PWD\}?\/?|(?:\.{1,2}(?:\/|(?=:|$)))+)(?=:|$)/
/** A folder or a file of this computer there, and no volume by its name. */
const FROM_HERE = /^(?:[./~$]|[a-z]:[\\/])/i
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** What is in a container, and at which place, by an entry of `volumes`: "./web:/app:ro" or the long form. */
function mountOf(entry: unknown): { from: string; to: string } {
  if (typeof entry !== 'string') {
    const { source, target } = (entry ?? {}) as { source?: unknown; target?: unknown }
    return { from: String(source ?? ''), to: String(target ?? '') }
  }
  // Without a colon it is a volume without a name, and nothing of this computer.
  const [, from = '', to = ''] = /^(.*?):(\/[^:]*)(?::[\w,]+)?$/.exec(withDefaults(entry)) ?? []
  return { from, to }
}

/** The services in a compose file. Only read: nothing in it runs. `folders`: how the folders of its project are called. */
export function composeServicesIn(text: string, folders: readonly string[] = []): ComposeService[] {
  let file: unknown
  try {
    file = parse(text, { maxAliasCount: 50, merge: true })
  } catch {
    return []
  }
  const services = (file as { services?: unknown } | null)?.services
  if (!services || typeof services !== 'object') return []
  const all = Object.entries(services).map(([name, service]) => {
    const { build, depends_on, expose, image, ports, volumes } = (service ?? {}) as Record<string, unknown>
    const inside = listOf(ports).map((entry) => (entry as { target?: unknown } | null)?.target ?? entry)
    const mounts = listOf(volumes).map(mountOf)
    const called = withDefaults(String(image ?? ''))
    return {
      ...{ name, ports: [...new Set(listOf(ports).flatMap(publishedIn))] },
      known: isKnownInside([...inside, ...listOf(expose)]),
      own:
        build != null ||
        isCalledLike(called, folders) ||
        mounts.some(({ from }) => WHOLE.test(from)) ||
        mounts.some(({ from, to }) => FROM_HERE.test(from) && (onlyRuns(called) || isForCode(to))),
      needs: Array.isArray(depends_on) ? depends_on : Object.keys(depends_on ?? {}),
    }
  })
  const code = new Set(all.filter(({ own, known }) => own && !known))
  // Those that are added on the way are looked at too.
  for (const { name } of code) for (const one of all) if (!one.known && one.needs.includes(name)) code.add(one)
  return all.map((one) => ({ name: one.name, ports: one.ports, code: code.has(one) }))
}
