import { readdir } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import {
  addressOfTool,
  engineWhere,
  hostWhere,
  type NamedDatabase,
  type Place,
  readSmall,
  type Where,
} from './databases.ts'
import { type DatabaseAt, takenByTool } from './databases-taken.ts'
import { PROJECT_LABEL, TASK_LABEL } from './docker-rules.ts'
import { composeServicesIn } from './missing-service.ts'
import { isInside, program, systemProgram } from './platform.ts'
import { execFile } from './processes.ts'

// What the engine looks at for the list of the local setup of a project (`local-setup.ts`): the containers of the Docker
// of this computer, the programs that listen or are connected on it with the folder each works in, and by their names
// the files of a project that say how it is set up. It only reads. A password in such a file never leaves this module.

/** A container of the Docker of this computer, as Docker itself says now. */
export interface SeenContainer {
  id: string
  name: string
  image: string
  running: boolean
  madeAt: number | null
  /** The ports of this computer that lead into it. */
  ports: number[]
  /** The task that made it, by the label of the Docker filter, and its project. */
  task: string | null
  project: string | null
  /** The folder that compose started it in, with the names of its project and its service. */
  folder: string | null
  compose: { project: string; service: string } | null
  /** The folders and files of this computer that it sees. */
  mounts: string[]
}

/** A program with the folder that it works in, and a port of this computer that it listens on or is connected to. */
export interface SeenProgram {
  name: string
  folder: string
  listens: number[]
  connects: number[]
}

/** How the engine looks, which the tests replace. `null`: it cannot tell, which is never the same as nothing. */
export interface LocalEyes {
  /** `running`: only those that run, and `null` when they are more than can be looked at. */
  containers(running?: boolean): Promise<SeenContainer[] | null>
  programs(): Promise<SeenProgram[] | null>
}

const LOOK_MS = 20_000
/** How much longer one gets to end after it was told to. */
const LATE_MS = 1_000

/**
 * What a program says that only looks. `env`: instead of the environment of the engine. One that does not end in time, like
 * where it waits for a disk that does not answer, counts as one that failed, because nobody can wait for it.
 */
export const said = (
  file: string,
  args: string[],
  { ms = LOOK_MS, env }: { ms?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<string> =>
  new Promise((done, failed) => {
    const options = { encoding: 'utf8' as const, timeout: ms, maxBuffer: 32 * 1024 * 1024, windowsHide: true }
    const late = setTimeout(() => failed(new Error(`${basename(file)} did not answer in time`)), ms + LATE_MS)
    late.unref()
    execFile(file, args, { ...options, ...(env ? { env } : {}) }, (error, stdout) => {
      clearTimeout(late)
      // lsof ends with 1 when it could not see everything, and docker when one of the containers that it was asked for is
      // gone. Both still say what they saw.
      if (error && typeof error.code !== 'number') failed(error)
      else if (error && stdout === '') failed(error)
      else done(stdout)
    })
  })

/** The label in which compose says in which folder it started a container. */
export const COMPOSE_FOLDER = 'com.docker.compose.project.working_dir'

const FIELDS = [
  ...['.Id', '.Name', '.Config.Image', '.State.Running', '.Created', '.NetworkSettings.Ports', '.Mounts'],
  ...[TASK_LABEL, PROJECT_LABEL, COMPOSE_FOLDER].map((label) => `(index .Config.Labels "${label}")`),
  ...['com.docker.compose.project', 'com.docker.compose.service'].map((label) => `(index .Config.Labels "${label}")`),
]
/** More containers than a computer has: what comes after them is not looked at. */
const MOST_CONTAINERS = 300

type Ports = Record<string, { HostPort?: string }[] | null> | null
type Mounts = { Type?: string; Source?: string }[] | null
type Fields = [string, string, string, boolean, string, Ports, Mounts, ...(string | null)[]]

/** The containers in what `docker inspect` prints with `FIELDS`, one in a line. */
export function containersIn(out: string): SeenContainer[] {
  return out.split('\n').flatMap((line) => {
    if (line.trim() === '') return []
    let fields: Fields
    try {
      fields = JSON.parse(line) as Fields
    } catch {
      return []
    }
    const [id, name, image, running, made, ports, mounts, task, project, folder, composed, service] = fields
    if (!/^[0-9a-f]{64}$/.test(id)) return []
    const published = Object.values(ports ?? {}).flatMap((to) => (to ?? []).map(({ HostPort }) => Number(HostPort)))
    return [
      {
        ...{ id, name: name.replace(/^\//, ''), image, running, madeAt: Date.parse(made) || null },
        ports: [...new Set(published.filter((port) => port > 0))],
        ...{ task: task || null, project: project || null, folder: folder || null },
        compose: composed && service ? { project: composed, service } : null,
        mounts: (mounts ?? []).flatMap(({ Type, Source }) => (Type === 'bind' && Source ? [outside(Source)] : [])),
      },
    ]
  })
}

/**
 * A folder of this computer that Docker Desktop says by where its machine has it: on a Mac /host_mnt/Users/…, and on
 * Windows /run/desktop/mnt/host/c/Users/… for C:\Users\….
 */
function outside(folder: string): string {
  const own = folder.replace(/^(\/host_mnt|\/run\/desktop\/mnt\/host)(?=\/)/, '')
  const [, disk, rest = ''] = (own !== folder && /^\/([a-z])(\/.*)?$/i.exec(own)) || []
  return disk ? `${disk.toUpperCase()}:${rest.replaceAll('/', '\\') || '\\'}` : own
}

async function containers(running = false): Promise<SeenContainer[] | null> {
  // Only the Docker of this computer: another one has nothing of the local setup.
  if (engineWhere('docker', [], {}) !== 'here') return null
  try {
    const listed = await said(program('docker'), ['container', 'ls', running ? '-q' : '-aq', '--no-trunc'])
    const ids = listed.split('\n').filter((id) => /^[0-9a-f]{64}$/.test(id))
    if (ids.length === 0) return []
    if (running && ids.length > MOST_CONTAINERS) return null
    const format = `[${FIELDS.map((field) => `{{json ${field}}}`).join(',')}]`
    return containersIn(
      await said(program('docker'), ['inspect', '--format', format, ...ids.slice(0, MOST_CONTAINERS)]),
    )
  } catch {
    return null
  }
}

/** Ports that the system gives out by itself, like to tests, are no part of a setup. */
const FIRST_OF_SYSTEM = 32_768

/** What lsof prints of the connections of TCP (-Fpcn), as the ports of each program, by its id. */
export function programsIn(out: string): Map<number, Omit<SeenProgram, 'folder'>> {
  const programs = new Map<number, Omit<SeenProgram, 'folder'>>()
  let now: Omit<SeenProgram, 'folder'> | null = null
  for (const line of out.split('\n')) {
    const value = line.slice(1)
    if (line.startsWith('p')) {
      now = { name: '', listens: [], connects: [] }
      programs.set(Number(value), now)
    } else if (!now) continue
    else if (line.startsWith('c')) now.name = value
    else if (line.startsWith('n')) {
      const [from = '', to] = value.split('->')
      const port = Number(/:(\d+)$/.exec(to ?? from)?.[1])
      // Connected to this computer itself, or listening on it.
      const own = to === undefined || /^(127(\.\d+){3}|\[::1\]|localhost):/.test(to)
      const list = to === undefined ? now.listens : now.connects
      if (own && port > 0 && port < FIRST_OF_SYSTEM && !list.includes(port)) list.push(port)
    }
  }
  for (const [id, { listens, connects }] of programs) {
    if (listens.length + connects.length === 0) programs.delete(id)
  }
  return programs
}

/** The folders of programs in what lsof prints of them (-d cwd -Fpn). */
export function foldersIn(out: string): Map<number, string> {
  const folders = new Map<number, string>()
  let id = 0
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) id = Number(line.slice(1))
    else if (line.startsWith('n/')) folders.set(id, line.slice(1))
  }
  return folders
}

async function programs(): Promise<SeenProgram[] | null> {
  // Windows says no folder of a program.
  if (process.platform === 'win32') return null
  try {
    const lsof = systemProgram('lsof')
    const found = programsIn(await said(lsof, ['+c', '0', '-nP', '-iTCP', '-sTCP:LISTEN,ESTABLISHED', '-Fpcn']))
    if (found.size === 0) return []
    const folders = foldersIn(await said(lsof, ['-a', '-d', 'cwd', '-p', [...found.keys()].join(','), '-Fpn']))
    return [...found].flatMap(([id, one]) => {
      const folder = folders.get(id)
      return folder ? [{ ...one, folder }] : []
    })
  } catch {
    return null
  }
}

export const localEyes: LocalEyes = { containers, programs }

/** What the files of a project say of its setup, by their paths in it. */
export interface SetupFiles {
  /** Files with settings for this computer, like .env.local, and where the database is that each leads to. */
  env: { file: string; leads: Where | null }[]
  /** The databases that these name, only those that are on this computer. */
  databases: { at: DatabaseAt; file: string }[]
  /** An email in a file that plants data, with a password beside it, which stays in there. */
  accounts: { email: string; file: string }[]
}

/** Folders that tools make, where nothing of a setup is. */
const SKIPPED =
  /^(node_modules|dist|build|out|target|vendor|coverage|venv|__pycache__|Pods|DerivedData|tmp|logs?|public|static|assets)$/
const ENV = /^(\.env(\.[\w-]+)*|[\w-]+\.env|\.dev\.vars)$/
/** An example has no settings, and those of other places are none of this computer: the list does not have them. */
const NOT_HERE = /example|sample|template|dist|defaults?$|prod|stag|live|release|preview/i
/** Whatever may be an env file by its name, or by that of its folder, like .env.staging, .envrc or .envs/.local/.db. */
const ANY_ENV = /(^|[._-])(flask)?env(s|rc)?([._~-]|$)|^\.dev\.vars/i
/** The hidden folders in which such a file may be. */
const HIDDEN = /^\.(env\w*|devcontainer|docker|config|secrets?)$/i
const SEEDS =
  /^(\w*[._-])?(seed(s|er|ers|ing)?|DatabaseSeeder|fixtures?)([._-]\w+)*\.(ts|mts|js|mjs|cjs|py|rb|php|sql|json|ya?ml)$/i
const SEED_FOLDERS = /(^|\/)(seeds?|seeders?|fixtures?)\//i
/** A file of compose, like docker-compose.yml or compose.test.yaml. */
const COMPOSE = /^(docker-)?compose([._-][\w.-]+)?\.ya?ml$/i
/** How far the list looks into a project, and how far Vecdo does before it removes a database by itself. */
const FIRST = { folders: 400, depth: 3 }
const EVERY = { folders: 5_000, depth: 40 }
/** How many accounts of all files are named, the first ones, which are those of an owner or an admin most of the time. */
const MOST_ACCOUNTS = 3

/** Looks through the first folders of a project for the files that say how it is set up. */
export async function setupFiles(root: string): Promise<SetupFiles> {
  const { every, seeds } = await filesOf(root, FIRST)
  const env = every.filter((file) => ENV.test(basename(file)) && !NOT_HERE.test(basename(file)))
  return {
    env: env.map((file) => ({ file, leads: envLeads(join(root, file), root) })),
    databases: env.flatMap((file) => databasesOf(join(root, file), root).map((at) => ({ at, file }))),
    accounts: seeds
      .flatMap((file) => accountsOf(join(root, file)).map((email) => ({ email, file })))
      .slice(0, MOST_ACCOUNTS),
  }
}

/** The ports of databases whose address says none, by its scheme. */
const USUAL_PORTS: [scheme: RegExp, port: number][] = [
  [/^postgres/i, 5432],
  [/^(mysql|mariadb)/i, 3306],
  [/^(redis|valkey)/i, 6379],
  [/^mongodb/i, 27_017],
]

/** What the files of a project say of its services on this computer. */
export interface ServiceFiles {
  /** The ports in its compose files, and in the addresses of databases in its env files. */
  ports: number[]
  /** It has a compose file, so what is missing can be in Docker. */
  compose: boolean
  /** The services in these files that run the code of the project itself, whose ports are not among the others. */
  code: string[]
}

/**
 * Looks through the first folders of a project for its services, its own and those of its repositories. Of its env files
 * nothing but ports leaves this module.
 */
export async function serviceFiles(...roots: string[]): Promise<ServiceFiles> {
  const all = await Promise.all(
    roots.map(async (root) => {
      const { every, compose } = await filesOf(root, FIRST)
      const env = every.filter((file) => ENV.test(basename(file)) && !NOT_HERE.test(basename(file)))
      const read = (files: string[]) => files.map((file) => readSmall(join(root, file)) ?? '')
      return { env: read(env), compose: read(compose) }
    }),
  )
  const settings = all.flatMap(({ env }) => env).flatMap(settingsOf)
  const ofDatabases = settings.flatMap(([, value]) => {
    const address = OF_DATABASE.test(value) ? plainAddress(value) : ''
    const here = /^[\w+]+:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?(?:[/?]|$)/i.exec(address)
    const usual = USUAL_PORTS.find(([scheme]) => scheme.test(address))?.[1]
    const port = here && (here[1] ? Number(here[1]) : usual)
    return port ? [port] : []
  })
  const compose = all.flatMap((of) => of.compose)
  const names = roots.map((root) => basename(root))
  const services = compose.flatMap((text) => composeServicesIn(text, names))
  // By the name: another file of the same project can take the image that the first one builds.
  const code = new Set(services.filter((one) => one.code).map(({ name }) => name))
  const ofCompose = services.filter(({ name }) => !code.has(name)).flatMap(({ ports }) => ports)
  return { ports: [...new Set([...ofDatabases, ...ofCompose])], compose: compose.length > 0, code: [...code] }
}

/**
 * Whether an env file in a folder has the name of a database in it, in an address or as a setting of its own, like
 * DB_NAME=shop: any env file, also an example or one of another place, and in whatever folder but what an install or a
 * build makes. One that cannot be read may have it, and so may a folder that cannot be read, like on a disk that is not
 * there now, or that has more in it than Vecdo looks through.
 */
export async function envSays(root: string, name: string): Promise<boolean> {
  const words = [name, encodeURIComponent(name)].map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const said = new RegExp(`(?<![\\w-])(${words.join('|')})(?![\\w-])`, 'i')
  const { every, all } = await filesOf(root, EVERY)
  return !all || every.some((file) => said.test(readSmall(join(root, file)) ?? name))
}

/**
 * The files of a folder that may be env files, those that plant data and those of compose, by their paths in it. `all`:
 * whether there was nothing more to look through, and nothing that could not be read.
 */
async function filesOf(
  root: string,
  far: typeof FIRST,
): Promise<{ every: string[]; seeds: string[]; compose: string[]; all: boolean }> {
  const every: string[] = []
  const seeds: string[] = []
  const compose: string[] = []
  let folders = [root]
  let looked = 0
  let readable = true
  for (let depth = 0; depth <= far.depth && folders.length > 0; depth++) {
    const next: string[] = []
    for (const folder of folders) {
      if (++looked > far.folders) return { every, seeds, compose, all: false }
      const entries = await readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
        // One inside that went just now has nothing in it any more.
        if (folder === root || error.code !== 'ENOENT') readable = false
        return []
      })
      // The packages of Python, whatever the folder is called.
      if (entries.some(({ name }) => name === 'pyvenv.cfg')) continue
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const path = join(folder, entry.name)
        const inside = relative(root, path).split(sep).join('/')
        const ofEnv = inside.split('/').some((part) => ANY_ENV.test(part))
        if (entry.isDirectory()) {
          const open = ofEnv || !entry.name.startsWith('.') || HIDDEN.test(entry.name)
          if (open && !SKIPPED.test(entry.name)) next.push(path)
          // A link to the env file of another folder is one too.
        } else if (!entry.isFile() && !entry.isSymbolicLink()) continue
        else if (ofEnv) every.push(inside)
        else if (COMPOSE.test(entry.name)) compose.push(inside)
        else if (SEEDS.test(entry.name) || (SEED_FOLDERS.test(inside) && /\.\w+$/.test(entry.name))) seeds.push(inside)
      }
    }
    folders = next
  }
  return { every, seeds, compose, all: readable && folders.length === 0 }
}

/** The settings in the text of an env file, without their quotes and without what a # says behind them. */
const settingsOf = (text: string): [name: string, value: string][] =>
  [...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=(.*)$/gm)].map(([, name = '', value = '']) => [
    name,
    value.trim().replace(/^(["'])(.*?)\1.*$|(^|\s+)#.*$/, '$2'),
  ])

/** An address without what only a program wants to know, like jdbc: before it or +asyncpg behind its scheme. */
const plainAddress = (address: string): string => address.replace(/^jdbc:/i, '').replace(/^(\w+)\+(?!srv)\w+:/, '$1:')

const KINDS = 'db|database|pg|postgres(?:ql)?|mysql|mariadb|ms_?sql|sql|mongo(?:db)?|redis|valkey|supabase'
/** A setting that is the address of a database, or the host of one, by its name. */
const ADDRESS = new RegExp(`(^|_)(${KINDS})(_\\w+)?_?(url|uri|dsn)$`, 'i')
const HOST = new RegExp(`(^|_)(${KINDS})(_\\w+)?_?(host|hostname|hostaddr|server)$`, 'i')
/** And whatever its name is, by its value. */
const OF_DATABASE =
  /^(jdbc:)?(postgres(ql)?|mysql|mariadb|mongodb|rediss?|valkeys?|sqlserver|mssql|cockroachdb|clickhouse|libsql|prisma)(\+\w+)?:\/\//i
/** The program that takes the port of a server by itself, by a word of the scheme or the name of a setting. */
const clientFor = (word: string): string =>
  /my|maria/i.test(word)
    ? 'mysql'
    : /redis|valkey/i.test(word)
      ? 'redis-cli'
      : /mongo/i.test(word)
        ? 'mongosh'
        : /ms_?sql|sqlserver/i.test(word)
          ? 'sqlcmd'
          : 'psql'

/**
 * Where the database is that a program reaches which is started with an env file: on this computer, elsewhere, or
 * nowhere that Vecdo can tell. The worst of all that it names, and `null` when it names none.
 */
export function envLeads(file: string, root: string): Where | null {
  const text = readSmall(file)
  if (text === null) return 'unknown'
  const place = { folder: dirname(file), task: [root] }
  const settings = settingsOf(text)
  const wheres = settings.flatMap(([name, value]) => {
    if (value === '') return []
    if (OF_DATABASE.test(value)) return [addressLeads(value, place)]
    if (HOST.test(name) && !value.includes('://')) {
      const port = name.replace(/(host|hostname|hostaddr|server)$/i, 'port').toLowerCase()
      return [hostLeads(value, settings.find(([other]) => other.toLowerCase() === port)?.[1], clientFor(name), place)]
    }
    if (!ADDRESS.test(name) && !HOST.test(name)) return []
    if (/^https?:/i.test(value)) {
      // The service of a database, like that of Supabase. On this computer it is no server of one itself.
      const where = addressLeads(value, place)
      return where === 'elsewhere' ? [where] : []
    }
    if (value.includes('://') || /^(file|sqlite):/i.test(value)) return [addressLeads(value, place)]
    if (/^[\w./-]+\.(db|sqlite3?)$/i.test(value)) return ['here' as const]
    // As pairs, like host=localhost dbname=shop, or like app@tcp(localhost:3306)/shop.
    const host = /(?:^|\s)host=(\S+)|\btcp\(([^)]*)\)/i.exec(value)
    const port = /(?:^|\s)port=(\d+)/i.exec(value)?.[1]
    return [host ? hostLeads(host[1] ?? host[2] ?? '', port, clientFor(name), place) : ('unknown' as const)]
  })
  return (['elsewhere', 'unknown', 'here'] as const).find((where) => wheres.includes(where)) ?? null
}

function addressLeads(address: string, place: Place): Where {
  const plain = plainAddress(address)
  if (/^(file|sqlite):/i.test(plain)) return 'here'
  const [, scheme = '', authority = '', rest = ''] = /^([a-z][\w+.-]*):\/\/([^/?#;]*)(.*)$/i.exec(plain) ?? []
  // Its query names another host, which only PostgreSQL's own reading follows.
  if (/[?&;](host|hostaddr|service|socket|unix_socket)=/i.test(rest)) return addressOfTool(plain, place)
  const hosts = authority.slice(authority.lastIndexOf('@') + 1).split(',')
  const wheres = hosts.map((host) => hostLeads(host, undefined, clientFor(scheme), place))
  return (['elsewhere', 'unknown'] as const).find((where) => wheres.includes(where)) ?? 'here'
}

function hostLeads(host: string, port: string | undefined, client: string, place: Place): Where {
  let plain = host
  try {
    plain = decodeURIComponent(host)
  } catch {
    // As it stands there.
  }
  const where = hostWhere(plain, port, client, place)
  // A name without a dot, like db, is a container of compose, or a computer of the network.
  return where === 'elsewhere' && /^[\w-]+(:\d+)?$/.test(plain) ? 'unknown' : where
}

/** The databases of this computer that the addresses in an env file name, without their passwords. */
export function databasesOf(file: string, root: string): DatabaseAt[] {
  const found = new Map<string, DatabaseAt>()
  for (const [, value] of settingsOf(readSmall(file) ?? '')) {
    const address = plainAddress(value)
    if (!/^(postgres(ql)?|mysql|mariadb):\/\//i.test(address)) continue
    const named: NamedDatabase[] = []
    const place = { folder: dirname(file), task: [root], found: (one: NamedDatabase) => void named.push(one) }
    if (addressOfTool(address, place) !== 'here') continue
    const { at } = takenByTool(named, false)
    if (at) found.set(JSON.stringify(at), at)
  }
  return [...found.values()]
}

/** How many lines a password may be away from the email that it belongs to. */
const BESIDE = 6

/** The emails of accounts that a file plants with a password. */
export function accountsOf(file: string): string[] {
  const lines = (readSmall(file) ?? '').split('\n')
  const passwords = lines.flatMap((line, n) => (/pass(word|wd|_hash)?\b|password/i.test(line) ? [n] : []))
  const emails = lines.flatMap((line, n) =>
    passwords.some((at) => Math.abs(at - n) <= BESIDE)
      ? [
          ...line.matchAll(
            /(?<![\w.+-])[a-z0-9][\w.+-]{0,40}@[a-z0-9][a-z0-9-]{0,40}(\.[a-z0-9-]{1,40}){0,3}\.[a-z]{2,20}(?![\w-])/gi,
          ),
        ]
          .map(([email]) => email)
          .filter((email) => !/^git@|@example\.org$/i.test(email))
      : [],
  )
  return [...new Set(emails)]
}

/** The folder of `folders` that a path is in, the innermost one. */
export const folderOf = (path: string, folders: readonly string[]): string | null =>
  folders.filter((folder) => isInside(folder, path)).sort((a, b) => b.length - a.length)[0] ?? null

/** The folder of a program as the list shows it: in its project, or the name of the project's own. */
export const placeIn = (root: string, folder: string): string =>
  relative(root, folder).split(sep).join('/') || basename(root)
