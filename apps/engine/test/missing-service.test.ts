import { expect, test } from 'vitest'
import { composeServicesIn, Unreached } from '../src/missing-service.ts'

// What a check says that it could not reach. Whether that is really missing, the engine finds out itself
// (project-services.test.ts): these words alone never excuse a failure.

const saidBy = (...parts: string[]) => {
  const unreached = new Unreached()
  for (const part of parts) unreached.add(part)
  return { docker: unreached.docker, closed: unreached.closed, ports: [...unreached.ports].sort((a, b) => a - b) }
}
const nothing = { docker: false, closed: false, ports: [] }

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
  ['with colours', '\u001b[31mError: connect ECONNREFUSED \u001b[1m127.0.0.1:55432\u001b[22m\u001b[39m', 55432],
])('it finds the port of this computer that %s could not reach', (_who, text, port) => {
  expect(saidBy(text)).toEqual({ docker: false, closed: false, ports: [port] })
})

test.each([
  'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?',
  'failed to connect to the docker API at unix:///Users/me/.docker/run/docker.sock; check if the path is correct',
  'Error response from daemon: Docker does not run on this computer.',
  'error during connect: in the default daemon configuration on Windows, the docker client must be run with elevated privileges',
  'open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified.',
  'Error: Could not find a working container runtime strategy',
])('it finds that Docker itself was not there: %s', (text) => {
  expect(saidBy(text)).toEqual({ ...nothing, docker: true })
})

test('a guard that keeps Docker closed is not a Docker that is closed', () => {
  const text = 'permission denied while trying to connect to the docker API at unix:///Users/me/.docker/run/docker.sock'
  expect(saidBy(text)).toEqual({ ...nothing, closed: true })
})

test.each([
  'connect ECONNREFUSED 10.0.0.4:5432',
  'connect ECONNREFUSED 203.0.113.9:443',
  'dial tcp 192.168.1.20:6379: connect: connection refused',
  "Can't reach database server at `db.example.com:5432`",
  'expected 5432 to be 5433',
  'Listening on http://127.0.0.1:3000',
  'the test "it says ECONNREFUSED" failed',
  'connect ECONNREFUSED 127.0.0.1:99999',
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
`
  const all = composeServicesIn(text)
  const code = ['web', 'worker', 'dev', 'whole', 'here', 'proxy', 'before-the-proxy']
  expect(all.filter((one) => one.code).map(({ name }) => name)).toEqual(code)
  expect(all.find(({ name }) => name === 'worker')?.ports).toEqual([4000])
})

test.each([
  '',
  'services: [',
  'services:\n  a: 5\n  b:\n    ports: 12\n',
  '[]',
  'services:\n  a:\n    ports: [{}, null]\n',
  // One that was made to keep whoever reads it busy.
  `services:\n  a:\n    volumes: ["${'.'.repeat(80)}x"]\n    expose: ["${'1'.repeat(200_000)}x"]\n`,
])('a compose file that says no ports has none, and is read at once: %#', (text) => {
  expect(portsIn(text)).toEqual([])
})
