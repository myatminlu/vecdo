import { expect, test } from 'vitest'
import { composeServicesIn, isCalledLike, isForCode, Unreached } from '../src/missing-service.ts'

// What a check says that it could not reach. Whether that is really missing, the engine finds out itself
// (project-services.test.ts): these words alone never excuse a failure.

const saidBy = (...parts: string[]) => {
  const unreached = new Unreached()
  for (const part of parts) unreached.add(part)
  const { docker, closed, vague, ports } = unreached
  return { docker, closed, vague, ports: [...ports].sort((a, b) => a - b) }
}
const nothing = { docker: false, closed: false, vague: false, ports: [] }

test.each([
  ['Node', 'Error: connect ECONNREFUSED 127.0.0.1:55432', 55432],
  ['Node over IPv6', 'Error: connect ECONNREFUSED ::1:5432', 5432],
  [
    'Node, both at once',
    "  code: 'ECONNREFUSED',\n  syscall: 'connect',\n  address: '127.0.0.1',\n  port: 55432\n",
    55432,
  ],
  [
    'libpq',
    'connection to server at "localhost" (127.0.0.1), port 5433 failed: Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?',
    5433,
  ],
  [
    'an older libpq',
    'could not connect to server: Connection refused\n\tIs the server running on host "localhost" (127.0.0.1) and accepting\n\tTCP/IP connections on port 5432?',
    5432,
  ],
  ['Prisma', "Can't reach database server at `localhost:5434`", 5434],
  ['Prisma, in two pieces', "Can't reach database server at `127.0.0.1`:`5434`", 5434],
  ['MySQL', "ERROR 2003 (HY000): Can't connect to MySQL server on '127.0.0.1:3307' (61)", 3307],
  ['Go', 'dial tcp 127.0.0.1:6379: connect: connection refused', 6379],
  ['Go over IPv6', 'dial tcp [::1]:6379: connect: connection refused', 6379],
  [
    'Go on Windows',
    'dial tcp 127.0.0.1:6379: connectex: No connection could be made because the target machine actively refused it.',
    6379,
  ],
  [
    'Redis of Python',
    'redis.exceptions.ConnectionError: Error 61 connecting to localhost:6380. Connection refused.',
    6380,
  ],
  ['Java', 'org.postgresql.util.PSQLException: Connection to localhost:5432 refused. Check that the hostname', 5432],
  ['Netty', 'AbstractChannel$AnnotatedConnectException: Connection refused: localhost/127.0.0.1:6379', 6379],
  ['asyncio of Python', "ConnectionRefusedError: [Errno 61] Connect call failed ('127.0.0.1', 5432)", 5432],
  [
    'asyncio of Python, both at once',
    "OSError: Multiple exceptions: [Errno 61] Connect call failed ('::1', 5432, 0, 0), [Errno 61] Connect call failed ('127.0.0.1', 5432)",
    5432,
  ],
  [
    'urllib3 of Python',
    "HTTPConnectionPool(host='localhost', port=9200): Max retries exceeded with url: /_cluster/health (Caused by NewConnectionError('<urllib3.connection.HTTPConnection object at 0x104d3b0>: Failed to establish a new connection: [Errno 61] Connection refused'))",
    9200,
  ],
  ['Ruby', 'Errno::ECONNREFUSED: Connection refused - connect(2) for 127.0.0.1:6379', 6379],
  ['Ruby, by the name', 'Errno::ECONNREFUSED: Connection refused - connect(2) for "localhost" port 9200', 9200],
  ['Elixir', '(DBConnection.ConnectionError) tcp connect (localhost:5432): connection refused - :econnrefused', 5432],
  [
    '.NET',
    'Npgsql.NpgsqlException (0x80004005): Failed to connect to 127.0.0.1:5432\n ---> System.Net.Sockets.SocketException (61): Connection refused',
    5432,
  ],
  ['Redis of .NET', 'RedisConnectionException: UnableToConnect on localhost:6379/Interactive, Initializing', 6379],
  ['curl', "curl: (7) Failed to connect to localhost port 9200 after 0 ms: Couldn't connect to server", 9200],
  ['netcat', 'nc: connectx to localhost port 9200 (tcp) failed: Connection refused', 9200],
  ['wget', 'Connecting to localhost (localhost)|127.0.0.1|:9200... failed: Connection refused.', 9200],
  ['Lettuce of Java', 'RedisConnectionException: Unable to connect to localhost/<unresolved>:6379', 6379],
  ['Kafka', 'Connection to node -1 (localhost/127.0.0.1:9092) could not be established.', 9092],
  ['a browser', 'page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:8025/api', 8025],
  ['a script that waits for it', 'timeout occurred after 15 seconds waiting for localhost:5432', 5432],
  ['wait-on', 'Error: Timed out waiting for: tcp:5432', 5432],
  ['wait-on by the computer', 'Error: Timed out waiting for: tcp:127.0.0.1:5432', 5432],
  ['a connection that takes too long', 'Error: connect ETIMEDOUT 127.0.0.1:5432', 5432],
  [
    'MariaDB of Java',
    'SQLNonTransientConnectionException: Socket fail to connect to host:address=(host=localhost)(port=3307)(type=primary). Connection refused',
    3307,
  ],
  [
    'Swift',
    'NIOConnectionError(host: "localhost", port: 5432, connectionErrors: connection refused (errno: 61))',
    5432,
  ],
  [
    'Bun',
    'error: Unable to connect. Is the computer able to access the url?\n  path: "http://localhost:6333/collections",\n errno: 0,\n  code: "ConnectionRefused"',
    6333,
  ],
  // The socket of a database that runs without Docker, which has the port in its name.
  [
    'libpq on a socket',
    'psql: error: connection to server on socket "/tmp/.s.PGSQL.5432" failed: No such file or directory\n\tIs the server running locally and accepting connections on that socket?',
    5432,
  ],
  [
    'an older libpq on a socket',
    'could not connect to server: No such file or directory\n\tIs the server running locally and accepting\n\tconnections on Unix domain socket "/var/run/postgresql/.s.PGSQL.5433"?',
    5433,
  ],
  ['pg_isready', '/tmp:5432 - no response', 5432],
  ['with colours', '\u001b[31mError: connect ECONNREFUSED \u001b[1m127.0.0.1:55432\u001b[22m\u001b[39m', 55432],
])('it finds the port of this computer that %s could not reach', (_who, text, port) => {
  expect(saidBy(text)).toEqual({ ...nothing, ports: [port] })
})

test('it finds each of the ports in one line', () => {
  expect(saidBy('connect to localhost:5432 and localhost:6379: connection refused').ports).toEqual([5432, 6379])
})

test.each([
  // Node tries both addresses of `localhost`. Jest 29 shows nothing of what it says of them, and many logs neither.
  ['Jest 29', '  ● the orders › are listed\n\n    AggregateError:\n\n\n'],
  [
    'a log of Node',
    "  [cause]: AggregateError [ECONNREFUSED]: \n      at internalConnectMultiple (node:net:1426:18) {\n    code: 'ECONNREFUSED',\n    [errors]: [ [Error], [Error] ]\n  }",
  ],
  [
    'a log in JSON',
    '{"err":{"type":"AggregateError","message":"","stack":"AggregateError [ECONNREFUSED]: \\n    at internalConnectMultiple (node:net:1426:18)","code":"ECONNREFUSED"}}',
  ],
  ['Rust', '2026-12-30T09:46:11Z ERROR error communicating with database: Connection refused (os error 61)'],
  ['PHP', 'SQLSTATE[HY000] [2002] Connection refused (Connection: mysql, SQL: select * from `users`)'],
  ['PHP with its own line', 'PDOException: SQLSTATE[HY000] [2002] Connection refused in /app/src/Db.php:42'],
  ['Java', 'Caused by: java.net.ConnectException: Connection refused'],
  ['a script', 'Migration failed: AggregateError'],
  ['MySQL of Python', "(2003, \"Can't connect to MySQL server on 'localhost' ([Errno 61] Connection refused)\")"],
  // The port is the one of the program itself.
  [
    'Dart',
    'SocketException: Connection refused (OS Error: Connection refused, errno = 61), address = localhost, port = 51234',
  ],
  // What waits for its database until the time of a hook is over.
  ['Jest', '    thrown: "Exceeded timeout of 5000 ms for a hook.\n    Add a timeout value to this test'],
  ['Vitest', 'HookTimeoutError: Hook timed out in 10000ms.\nIf this is a long-running hook, pass a timeout value'],
  ['Mongoose', 'MongooseError: Operation `users.insertOne()` buffering timed out after 10000ms'],
  ['MongoDB', 'MongoServerSelectionError: Server selection timed out after 30000 ms'],
  ['docker exec', 'Error response from daemon: Container c44a5ecc1355 is not running'],
  ['docker compose exec', 'service "postgres" is not running'],
  // As Gradle shows an error at first: the classes of all that it was caused by, and no message.
  [
    'Gradle',
    '    java.lang.IllegalStateException at DefaultCacheAwareContextLoaderDelegate.java:180\n        Caused by: org.postgresql.util.PSQLException at ConnectionFactoryImpl.java:352\n            Caused by: java.net.ConnectException at Net.java:-2',
  ],
  ['sqlx of Rust', 'Error: pool timed out while waiting for an open connection'],
  ['sqlx of Rust in a test', 'called `Result::unwrap()` on an `Err` value: PoolTimedOut'],
  ['httpx of Python', 'httpx.ConnectError: All connection attempts failed'],
  ['Node, of a request', 'TypeError: fetch failed'],
  ['Supabase', "{ message: 'TypeError: fetch failed', details: '', hint: '', code: '' }"],
  [
    'ioredis',
    'MaxRetriesPerRequestError: Reached the max retries per request limit (which is 20). Refer to "maxRetriesPerRequest" option for details.',
  ],
  ['Sequelize', 'SequelizeConnectionRefusedError: '],
  ['a browser without its address', 'net::ERR_CONNECTION_REFUSED'],
  ['Bun, of a database', 'PostgresError: Connection closed\n code: "ERR_POSTGRES_CONNECTION_CLOSED"'],
  [
    'SQL Server of .NET',
    'SqlException (0x80131904): A network-related or instance-specific error occurred while establishing a connection to SQL Server. The server was not found or was not accessible.',
  ],
  ['MySQL of .NET', 'MySqlException (0x80004005): Unable to connect to any of the specified MySQL hosts.'],
  ['RabbitMQ of .NET', 'BrokerUnreachableException: None of the specified endpoints were reachable'],
  ['MySQL without its port', "Mysql2::Error::ConnectionError: Can't connect to MySQL server on '127.0.0.1' (61)"],
  ['MariaDB without its port', "OperationalError: (2002, \"Can't connect to server on 'localhost' (36)\")"],
  // Vecdo cannot tell these words from those above, and only looks because of them.
  ['the name of a test', 'the test "it says ECONNREFUSED" failed'],
])('it finds that something is missing where %s does not say what', (_who, text) => {
  expect(saidBy(text)).toEqual({ ...nothing, vague: true })
})

test('it finds that a database had only begun to start', () => {
  const starting = (text: string) => {
    const unreached = new Unreached()
    unreached.add(text)
    return [unreached.vague, unreached.starting]
  }
  expect(starting('FATAL:  the database system is starting up')).toEqual([true, true])
  expect(starting('FATAL:  the database system is not yet accepting connections')).toEqual([true, true])
  expect(starting('ReplyError: LOADING Redis is loading the dataset in memory')).toEqual([true, true])
  expect(starting('/tmp:5432 - rejecting connections')).toEqual([true, true])
  expect(starting('Caused by: java.net.ConnectException: Connection refused')).toEqual([true, false])
})

test.each([
  'Error: Process from config.webServer was not able to start. Exit code: 1',
  'Error: Timed out waiting 60000ms from config.webServer.',
  'Cypress could not verify that this server is running:',
  'Cypress failed to verify that your server is running.',
])('a server of a check itself that did not start may need what is missing, and says nothing of that: %s', (text) => {
  const unreached = new Unreached()
  unreached.add(text)
  // Alone it is a failure of the code. Beside a check without its database nobody can tell (`isUnsure`).
  expect(saidBy(text)).toEqual(nothing)
  expect(unreached.any).toBe(true)
})

test('one that names a port of this computer anywhere says where', () => {
  expect(saidBy('AggregateError:\n', 'connect ECONNREFUSED 127.0.0.1:3000')).toEqual({ ...nothing, ports: [3000] })
})

test.each([
  'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?',
  'failed to connect to the docker API at unix:///Users/me/.docker/run/docker.sock; check if the path is correct',
  'Error response from daemon: Docker does not run on this computer.',
  'error during connect: in the default daemon configuration on Windows, the docker client must be run with elevated privileges',
  'open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.',
  // Windows says it in the language of the user.
  'open //./pipe/dockerDesktopLinuxEngine: Das System kann die angegebene Datei nicht finden.',
  'Error: Could not find a working container runtime strategy',
  "ERROR: Couldn't connect to Docker daemon at http+docker://localhost - is it running?",
  "docker.errors.DockerException: Error while fetching server API version: ('Connection aborted.', FileNotFoundError(2, 'No such file or directory'))",
  'Docker is either not running or misconfigured. Please ensure that Docker is running and that the endpoint is properly configured.',
  'panic: rootless Docker not found',
  // Scripts of a project that look for it themselves.
  'Docker is not running.',
  'Docker daemon is not running. Please start Docker and try again.',
  'Error: connect ENOENT /var/run/docker.sock',
  'Error: connect ECONNREFUSED /Users/me/.docker/run/docker.sock',
  // Docker Desktop while it starts or is paused.
  'request returned 500 Internal Server Error for API route and version http://%2F%2F.%2Fpipe%2FdockerDesktopLinuxEngine/v1.47/containers/json, check if the server supports the requested API version',
  'Error response from daemon: dial unix docker.raw.sock: connect: connection refused',
  'Error response from daemon: Docker Desktop is manually paused. Unpause it through the Whale menu or Dashboard.',
  // The filter of Vecdo, meanwhile.
  'Error response from daemon: Docker did not answer: it takes requests and says nothing, like while it starts.',
])('it finds that Docker itself was not there: %s', (text) => {
  expect(saidBy(text)).toEqual({ ...nothing, docker: true })
})

test.each([
  'permission denied while trying to connect to the docker API at unix:///Users/me/.docker/run/docker.sock',
  'Error: connect EPERM /Users/me/.docker/run/docker.sock',
  'Error: connect EACCES /var/run/docker.sock',
  "Error while fetching server API version: ('Connection aborted.', PermissionError(13, 'Permission denied'))",
  'open //./pipe/docker_engine: Access is denied.',
])('a guard that keeps Docker closed is not a Docker that is closed: %s', (text) => {
  expect(saidBy(text)).toEqual({ ...nothing, closed: true })
})

test.each([
  'connect ECONNREFUSED 10.0.0.4:5432',
  'connect ECONNREFUSED 203.0.113.9:443',
  'dial tcp 192.168.1.20:6379: connect: connection refused',
  "Can't reach database server at `db.example.com:5432`",
  'expected 5432 to be 5433',
  'Listening on http://127.0.0.1:3000',
  'connect ECONNREFUSED 127.0.0.1:99999',
  "Connect call failed ('10.0.0.4', 5432)",
  "HTTPConnectionPool(host='api.example.com', port=443): Max retries exceeded (Caused by: Connection refused)",
  'Failed to connect to db.example.com port 5432 after 3 ms',
  'Failed to connect to [2001:db8::1]:5432: Connection refused',
  'connect ENOENT /tmp/shop.sock',
  'connect ECONNREFUSED /tmp/shop.sock',
  'AggregateError: All promises were rejected',
  '✓ it throws an AggregateError',
  'Error: Test timed out in 5000ms.',
  "Can't connect to MySQL server on 'db.example.com' (61)",
  'Error: Timed out waiting for: tcp:10.0.0.4:5432',
  '✓ it says that the fetch failed',
  'DOCKER_HOST=unix:///var/run/docker.sock',
])('nothing of this computer is missing in: %s', (text) => {
  expect(saidBy(text)).toEqual(nothing)
})

test('what comes in two pieces is found, and what is far above the end as well', () => {
  expect(saidBy('Error: connect ECONNREF', 'USED 127.0.0.1:55432\n', 'x'.repeat(50_000)).ports).toEqual([55432])
})

test('a check that names very many ports is not kept as a list without an end', () => {
  const many = Array.from({ length: 500 }, (_, n) => `connect ECONNREFUSED 127.0.0.1:${10_000 + n}`).join('\n')
  expect(saidBy(many).ports.length).toBeLessThanOrEqual(20)
})

/** The ports that a compose file gives to its services. */
const portsIn = (text: string) =>
  composeServicesIn(text)
    .flatMap(({ ports }) => ports)
    .sort((a, b) => a - b)

test('the ports of this computer that a compose file gives to its services', () => {
  const text = `
name: shop
services:
  postgres:
    image: postgres:18
    ports:
      - '127.0.0.1:\${LOCAL_POSTGRES_PORT:-55432}:5432'
  mail:
    ports: ["51025:1025", "58025:8025/tcp"]
  search:
    ports:
      - target: 9200
        published: "59200"
        protocol: tcp
  range:
    ports: ["7000-7002:7000-7002"]
  # Docker chooses these itself, and nobody knows them before.
  inside:
    ports: ["8080", "\${PORT}:80"]
    expose: ["9999"]
`
  expect(portsIn(text)).toEqual([7000, 7001, 7002, 51025, 55432, 58025, 59200])
})

test('it finds which services of a compose file run the code of the project itself', () => {
  const text = `
x-app: &app
  build: .
  ports: ["4000:4000"]
services:
  postgres:
    build: ./postgres
    ports: ["55432:5432"]
  queue:
    build: ./queue
    expose: [5672]
  search:
    build: ./search
    ports: [{ target: 9200, published: "59200" }]
  mail:
    image: axllent/mailpit
    volumes: ["./mail.conf:/mail.conf", "./data/:/data", "mail:/var"]
  web:
    build: { context: ../web }
    ports: ["3000:3000"]
  worker:
    <<: *app
  dev:
    image: node:24
    volumes: [".:/app"]
  whole:
    image: node:24
    volumes: [{ type: bind, source: ../.., target: /app }]
  here:
    image: node:24
    volumes: ["\${PWD}/:/app:ro"]
  proxy:
    image: nginx:1
    ports: ["8080:80"]
    depends_on: [web]
  before-the-proxy:
    image: varnish
    depends_on: { proxy: { condition: service_started } }
  # It waits for the code, and is a database all the same.
  cache:
    image: valkey/valkey
    ports: ["56379:6379"]
    depends_on: [web]
  # What the project built and keeps in a registry, a database among it, and what others did.
  storefront:
    image: "\${REGISTRY:-ghcr.io/acme}/shop-storefront:\${TAG}"
    ports: ["3001:3000"]
  admin:
    image: "\${ADMIN_IMAGE:-shop-admin:2}"
  own-database:
    image: ghcr.io/acme/shop-postgres
    ports: ["55433:5432"]
  auth:
    image: quay.io/keycloak/keycloak:26.0
    ports: ["8081:8080"]
  # Only what runs a part of its code, which it gets from here, and the same without any.
  backend:
    image: python:3.14-slim
    volumes: ["./backend:/backend"]
  functions:
    image: mcr.microsoft.com/dotnet/sdk:10.0
    volumes: [{ type: bind, source: ./functions, target: /app }]
  mock:
    image: node:24
    volumes: ["cache:/root/.npm", "/app/node_modules"]
  # Its pages and its code in whatever shows or runs them, by where they are in there.
  site:
    image: nginx:1
    ports: ["8082:80"]
    volumes: ["./dist:/usr/share/nginx/html:ro"]
  blog:
    image: wordpress
    volumes: [{ type: bind, source: ./theme, target: /var/www/html/wp-content/themes/shop }]
  jobs:
    image: acme/runner
    volumes: ["\${JOBS:-./jobs}:/app/jobs", 'C:\\shop\\more:/more']
  windows:
    image: acme/runner
    volumes: ['C:\\shop\\jobs:/app']
  rooted:
    image: acme/runner
    volumes: ["\${ROOT:-..}:/work"]
  # Settings and data of a service, and a volume that is no folder of this computer.
  gate:
    image: nginx:1
    volumes: ["./nginx.conf:/etc/nginx/nginx.conf:ro", "pages:/usr/share/nginx/html"]
  tables:
    image: nocodb/nocodb
    volumes: ["./tables:/usr/app/data/", "./tables.json:/app/tables.json"]
`
  const all = composeServicesIn(text, ['shop'])
  const ofIt = ['storefront', 'admin', 'backend', 'functions', 'site', 'blog', 'jobs', 'windows', 'rooted']
  const code = ['web', 'worker', 'dev', 'whole', 'here', 'proxy', 'before-the-proxy', ...ofIt]
  expect(all.filter((one) => one.code).map(({ name }) => name)).toEqual(code)
  expect(all.find(({ name }) => name === 'worker')?.ports).toEqual([4000])
})

test('it knows where in a container code and pages are, and that settings and data there are none', () => {
  const [code, none] = [
    [
      ...['/app', '/app/', '/app/src', '/code', '/src/web', '/srv', '/workspace', '/usr/src/app', '/var/www/html'],
      ...['/usr/share/nginx/html/docs', '/usr/local/apache2/htdocs', '/usr/local/tomcat/webapps/shop.war', '/var/task'],
      ...['/home/node/app', '/usr/share/nginx/html/index.html', '/app/database'],
    ],
    [
      ...['', '/', '/data', '/etc/nginx/conf.d', '/docker-entrypoint-initdb.d', '/opt/keycloak/data/import', '/apps'],
      ...['/app/data', '/app/data/', '/app/config', '/app/realm.json', '/srv/logs', '/var/www/html/uploads', '/config'],
      ...['/home/node/.n8n', '/application', 'app'],
    ],
  ]
  for (const place of code) expect(isForCode(place), place).toBe(true)
  for (const place of none) expect(isForCode(place), place).toBe(false)
})

test('an image is of the project when it is called like one of its folders', () => {
  const [own, other] = [
    ['shop', 'shop:2', 'acme/shop', 'ghcr.io/acme/shop-web:2', 'localhost:5000/Shop_api@sha256:0a1b', 'acme/my-shop'],
    ['postgres', 'shopify/mock', 'acme/shopify-mock', 'shop/web', 'acme/work-shops', '', 'sha256:0a1b'],
  ]
  for (const image of own) expect(isCalledLike(image, ['docs', 'shop']), image).toBe(true)
  for (const image of other) expect(isCalledLike(image, ['docs', 'shop']), image).toBe(false)
  // However the two write their words.
  for (const image of ['acme/bakery-shop-web', 'acme/bakeryshop']) {
    expect(isCalledLike(image, ['BakeryShop']), image).toBe(true)
    expect(isCalledLike(image, ['bakery_shop']), image).toBe(true)
  }
  // One of a service that has the word in its own name, and a folder without a letter that an image can have.
  expect(isCalledLike('getmeili/meilisearch:v1', ['search'])).toBe(false)
  expect(isCalledLike('axllent/mailpit', ['mail'])).toBe(false)
  for (const image of ['acme/web', '']) expect(isCalledLike(image, ['ဆိုင်', '']), image).toBe(false)
})

test.each([
  '',
  'services: [',
  'services:\n  a: 5\n  b:\n    ports: 12\n',
  '[]',
  'services:\n  a:\n    ports: [{}, null]\n',
  // One that was made to keep whoever reads it busy.
  `services:\n  a:\n    volumes: ["${'.'.repeat(80)}x"]\n    expose: ["${'1'.repeat(200_000)}x"]\n`,
  `services:\n  a:\n    image: "${'/:@-'.repeat(50_000)}\\n"\n`,
  `services:\n  a:\n    volumes: ["${':/a'.repeat(50_000)}!", "./x:/app${'/data'.repeat(50_000)}!"]\n`,
])('a compose file that says no ports has none, and is read at once: %#', (text) => {
  expect(portsIn(text)).toEqual([])
})
