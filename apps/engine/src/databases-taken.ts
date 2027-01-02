import { existsSync, realpathSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { resolve } from 'node:path'
import {
  allOptions,
  type Client,
  clientTargets,
  clientValues,
  lastOption,
  type NamedDatabase,
  namedBy,
  positionals,
  type Target,
  withoutWrappers,
} from './databases.ts'
import { programOf } from './shell.ts'
import { changesSchema, clientStatements, databasesMade, namesOfDatabases } from './sql.ts'

/**
 * Exactly one database, as a command itself names it, for the backup that the engine makes before the command runs.
 * Never with a password: how the engine gets in is its own matter (`database-backups.ts`).
 */
export type DatabaseAt =
  | { engine: 'sqlite'; file: string }
  | {
      engine: 'postgres' | 'mysql'
      server: ServerAt
      /** `null`: the one that a client takes in that container without a name. */
      name: string | null
      /** Who the command connects as, `null` for the one that a client takes in that container by itself. */
      user: string | null
    }

/** Where the server of a database listens, as a command reaches it. The engine looks again what is there. */
export type ServerAt =
  | { kind: 'port'; port: number }
  | { kind: 'socket'; path: string }
  /** In a container of the Docker of this computer, by its name, or as a service of a project of compose. */
  | { kind: 'container'; name: string; port: number | null }
  | { kind: 'service'; project: string; service: string; port: number | null }

/** What a command does to a database: `null` for `at` when Vecdo cannot tell from the command exactly which one it is. */
export interface Taken {
  at: DatabaseAt | null
  /** It is a file that is not there yet, so nothing of it goes. */
  none?: true
  /** It is of a kind that Vecdo does not keep, like Redis, or a whole volume of Docker. */
  other?: 'kind' | 'volume'
  /** It deletes data, not only changes what holds it. */
  deletes: boolean
}

/**
 * What a command reaches, also when it only reads, for the list of the local setup of a project (`local-setup.ts`): a
 * database, or the server of another kind, like Redis. `makes`: the command may make it. `here`: whether it is on this
 * computer, looked at only when it is asked, since finding out what listens on a port takes a moment.
 */
export interface Reached {
  at?: DatabaseAt
  server?: ServerAt
  makes: boolean
  here: () => boolean
}

/** One name for a database, so that a line that takes it twice keeps it once. */
export const keyOfDatabase = (at: DatabaseAt): string => JSON.stringify(at)

/** The programs of a family of databases that Vecdo can keep. */
const FAMILY: Record<string, 'postgres' | 'mysql' | 'sqlite'> = {
  ...{ psql: 'postgres', pgcli: 'postgres', dropdb: 'postgres', pg_restore: 'postgres' },
  ...{ mysql: 'mysql', mariadb: 'mysql', mycli: 'mysql', mysqladmin: 'mysql' },
  ...{ sqlite3: 'sqlite', litecli: 'sqlite' },
}

/**
 * What a client of a database that deletes or changes something takes, and whether it changes the schema. `project`: the
 * name of the project of compose that a service is of, as compose finds it in the folder. `folder`: where the client
 * runs, `null` when Vecdo cannot tell.
 */
export function takenByClient(
  client: Client,
  calls: Parameters<typeof clientStatements>[1],
  index: number,
  folder: string | null,
  deletes: boolean,
  project: () => string | null,
): Taken & { schema: boolean } {
  const family = FAMILY[client.name]
  if (!family) return { at: null, other: 'kind', deletes, schema: false }
  if (folder === null) return { at: null, deletes, schema: false }
  const { texts, unseen } = clientStatements(client, calls, index, folder)
  const schema = texts.some((text) => changesSchema(text, client.name))
  // Statements that Vecdo cannot read may be about any database of the server.
  if (unseen || client.unread) return { at: null, deletes, schema }
  return { ...databaseOf(client, family, texts, folder, project), deletes, schema }
}

/** The databases that a client reaches or makes, as it names them itself, and nothing where Vecdo cannot tell. */
export function reachedByClient(
  client: Client,
  calls: Parameters<typeof clientStatements>[1],
  index: number,
  folder: string,
  here: () => boolean,
  project: () => string | null,
): Reached[] {
  const family = FAMILY[client.name]
  if (client.unread) return []
  if (!family) {
    const targets = clientTargets(client.name, client.args, client.container ? {} : client.env)
    const [target] = targets
    const port = OTHERS[client.name]
    if (targets.length !== 1 || !target || port === undefined) return []
    const server =
      client.container || target.kind === 'tcp' || target.kind === 'default'
        ? serverOf(client, target, project, port)
        : null
    return server ? [{ server, makes: false, here }] : []
  }
  const { texts, unseen } = clientStatements(client, calls, index, folder)
  if (unseen) return []
  const made = family === 'sqlite' ? [] : databasesMade(texts.join('\n;\n'), client.name).filter(isName)
  const { at } = databaseOf(client, family, texts, folder, project, made.length > 0)
  if (!at) return []
  if (at.engine === 'sqlite') return [{ at, makes: false, here }]
  return [
    // The one that it only connects to, to make another, is no database of the project.
    ...(made.length > 0 ? [] : [{ at, makes: false, here }]),
    ...made.map((name) => ({ at: { ...at, name }, makes: true, here })),
  ]
}

/** The ports of the servers of other kinds that a project may have, as their clients take them by themselves. */
const OTHERS: Record<string, number> = { 'redis-cli': 6379, 'valkey-cli': 6379, mongosh: 27017, mongo: 27017 }

/**
 * The words of createdb, or of mysqladmin create, as those of the program that removes a database of the same name,
 * which Vecdo reads the same way. `null` for any other call, and for options that it does not know.
 */
export function asDropping(words: readonly string[]): string[] | null {
  const at = words.findIndex((word) => programOf(word) === 'createdb')
  if (at < 0) {
    const admin = words.findIndex((word) => programOf(word) === 'mysqladmin')
    const create = words.indexOf('create', admin + 1)
    return admin >= 0 && create > 0 ? words.map((word, n) => (n === create ? 'drop' : word)) : null
  }
  const own: string[] = []
  const rest = words.slice(at + 1)
  for (let n = 0; n < rest.length; n++) {
    const word = rest[n] ?? ''
    if (
      /^(-[TOElDS]|--(template|owner|encoding|locale|lc-collate|lc-ctype|tablespace|strategy|locale-provider|icu-locale|maintenance-db))$/.test(
        word,
      )
    )
      n++
    else if (
      !/^(-[TOElDS].|--(template|owner|encoding|locale|lc-collate|lc-ctype|tablespace|strategy|locale-provider|icu-locale|maintenance-db)=)/.test(
        word,
      )
    )
      own.push(word)
  }
  return [...words.slice(0, at), 'dropdb', ...own]
}

function databaseOf(
  client: Client,
  family: 'postgres' | 'mysql' | 'sqlite',
  texts: readonly string[],
  folder: string,
  project: () => string | null,
  /** Which one it is connected to does not matter, like where it makes another. */
  anyName = false,
): Pick<Taken, 'at' | 'none'> {
  // As another user of this computer, whose sockets and passwords are not the engine's.
  const { start } = withoutWrappers(client.call.words)
  if (client.call.words.slice(0, start).some((word) => /^(sudo|doas|su|runuser)$/.test(programOf(word)))) return UNSURE
  const targets = clientTargets(client.name, client.args, client.container ? {} : client.env)
  const [target] = targets
  // Several hosts are several databases, of which the client takes the one that answers.
  if (targets.length !== 1 || !target) return UNSURE
  if (family === 'sqlite') {
    if (client.container || target.kind !== 'file' || texts.some((text) => /\battach\b/i.test(text))) return UNSURE
    return sqliteAt([resolve(folder, target.path.replace(/^~(?=\/|$)/, homedir()))])
  }
  const said = family === 'postgres' ? postgresNames(client) : mysqlNames(client)
  if (!said) return UNSURE
  const named = namesOfDatabases(texts.join('\n;\n'), client.name)
  if (!named) return UNSURE
  // One that it drops is what goes, not the one that it is connected to, from which it is dropped.
  const [dropped, another] = named.dropped
  if (another !== undefined || (dropped !== undefined && named.others)) return UNSURE
  const server = serverOf(client, target, project)
  if (!server) return UNSURE
  // Its tables by the name of another database, like shop.orders of MySQL.
  const name = dropped ?? said.name
  if (family === 'mysql' && name === null && !anyName) return UNSURE
  if (family === 'mysql' && named.qualified.some((other) => other !== name)) return UNSURE
  return { at: { engine: family, server, name, user: said.user } }
}

/** The database that a tool of the project takes, like prisma migrate reset, as its settings name it. */
export function takenByTool(named: readonly NamedDatabase[], deletes: boolean): Taken {
  const [one, another] = [...new Set(named.map((each) => JSON.stringify(each)))].map(
    (each) => JSON.parse(each) as NamedDatabase,
  )
  if (!one || another) return { at: null, deletes }
  if (one.engine === 'sqlite') return { ...sqliteAt(one.files ?? []), deletes }
  const { target, name, user } = one
  const server = target && hostServer(target, one.engine)
  if (!server || !name || !isName(name) || (user !== undefined && !isName(user))) return { at: null, deletes }
  const as = user ?? (one.engine === 'postgres' ? ownName() : null)
  return { at: { engine: one.engine, server, name, user: as }, deletes }
}

/** Vecdo cannot tell which database it is. */
const UNSURE = { at: null }

/** The one file of SQLite that is there, of those that a tool may mean. */
function sqliteAt(files: readonly string[]): Pick<Taken, 'at' | 'none'> {
  if (files.length === 0 || files.some((file) => /[$`%*]/.test(file))) return UNSURE
  const there = new Set<string>()
  for (const file of files) {
    try {
      there.add(realpathSync(file))
    } catch {
      // Not there.
    }
  }
  const [file, another] = there
  if (file === undefined) return { at: null, none: true }
  return another === undefined ? { at: { engine: 'sqlite', file } } : UNSURE
}

/** What a name of a database or a user may be, so that it is only a name for every program that gets it. */
const isName = (name: string): boolean => name.length <= 63 && !/[\p{Cc}$`%]/u.test(name) && !/^[-\s]|\s$/.test(name)

const ownName = (): string | null => {
  try {
    return userInfo().username
  } catch {
    return null
  }
}

/** The database and the user that a client of PostgreSQL is given, as libpq takes them. `null`: Vecdo cannot tell. */
function postgresNames(client: Client): { name: string | null; user: string | null } | null {
  const { name: program, args, container } = client
  const words = positionals(args, clientValues('postgres'))
  // pg_restore reads the file that its word names, and with --create makes a database that only that file names.
  if (program === 'pg_restore' && args.some((arg) => arg === '-C' || arg === '--create')) return null
  const connects = program === 'pg_restore' || program === 'dropdb' ? [] : words
  const options = program === 'dropdb' ? [] : allOptions(args, ['-d'], ['--dbname'])
  // psql takes its first word for the database when no option names it, and the next for the user.
  const place = options.at(-1) ?? connects[0]
  const second = options.length > 0 ? connects[0] : connects[1]
  if (options.length > 1) return null
  const set: { name?: string; user?: string } = {}
  if (place !== undefined && /^postgres(ql)?:\/\//i.test(place)) {
    const [named] = namedBy(place, [])
    if (!named?.target) return null
    Object.assign(set, { name: named.name, user: named.user })
  } else if (place !== undefined && /(^|\s)\w+\s*=/.test(place)) {
    // Pairs like "host=localhost dbname=shop", which say more than Vecdo reads here.
    const pair = (key: string) => new RegExp(`(?:^|\\s)${key}\\s*=\\s*([\\w.-]+)(?=\\s|$)`).exec(place)?.[1]
    if (/(^|\s)options\s*=/.test(place)) return null
    Object.assign(set, { name: pair('dbname'), user: pair('user') })
    if (/(^|\s)(dbname|user)\s*=/.test(place) && set.name === undefined && set.user === undefined) return null
  } else if (place !== undefined) set.name = place
  // Variables that docker sets for the client say who and which, which Vecdo does not follow.
  if (container && setsNames(client)) return null
  const variable = (key: string) => (container ? undefined : (client.env[key] ?? process.env[key]))
  const user = set.user ?? lastOption(args, ['-U'], ['--username']) ?? second ?? variable('PGUSER') ?? null
  const as = user ?? (container ? execUser(client) : ownName())
  let name: string | null
  if (program === 'dropdb') {
    if (words.length !== 1) return null
    name = words[0] ?? null
  } else name = set.name ?? variable('PGDATABASE') ?? (container && user === null ? null : as)
  if (program === 'pg_restore' && set.name === undefined) return null
  if ((name !== null && !isName(name)) || (as !== null && !isName(as))) return null
  return { name, user: as }
}

/** The database that a client of MySQL is given. Its user does not matter: the engine gets in by itself. */
function mysqlNames(client: Client): { name: string | null; user: string | null } | null {
  const { name: program, args } = client
  if (setsNames(client)) return null
  if (program === 'mysqladmin') {
    const name = args[args.indexOf('drop') + 1]
    return args.includes('drop') && name !== undefined && isName(name) ? { name, user: null } : null
  }
  const address = args.find((arg) => /^(mysqlx?|mariadb):\/\//i.test(arg))
  if (address) {
    const [named] = namedBy(address, [])
    return named?.name && isName(named.name) ? { name: named.name, user: null } : null
  }
  const valued = new Set(['-h', '-P', '-u', '-D', '-e', '-S', '--host', '--port', '--user', '--database', '--execute'])
  for (const name of ['--socket', '--protocol', '--init-command', '--default-character-set', '--ssl-mode'])
    valued.add(name)
  const word = positionals(args, valued)[0]
  const name = lastOption(args, ['-D'], ['--database']) ?? word ?? null
  return name === null || isName(name) ? { name, user: null } : null
}

/** Whether docker exec sets who connects or to which database, like -e PGDATABASE=shop. */
const setsNames = (client: Client): boolean =>
  client.container !== null &&
  client.call.words.some((word) => /^(-e|--env=)?(PGUSER|PGDATABASE|MYSQL_USER|MYSQL_DATABASE)(=|$)/.test(word))

/** The user of docker exec -u, as whom a client connects when it is given none. */
function execUser(client: Client): string | null {
  const { words } = client.call
  const before = words.slice(0, words.indexOf(client.container?.of ?? ''))
  const user = lastOption(before, ['-u'], ['--user'])?.split(':')[0]
  return user && !/^\d+$/.test(user) ? user : null
}

/** Where the server of a client is. `null`: Vecdo cannot tell, or cannot reach it itself. */
function serverOf(
  client: Client,
  target: Target,
  project: () => string | null,
  /** The port of a server of another kind, which has no socket that Vecdo knows. */
  other?: number,
): ServerAt | null {
  const { container } = client
  const engine = FAMILY[client.name] === 'mysql' ? 'mysql' : 'postgres'
  if (!container && other !== undefined) {
    return { kind: 'port', port: (target.kind === 'tcp' || target.kind === 'default' ? target.port : null) ?? other }
  }
  if (!container) return hostServer(target, engine)
  // Its own server, in the container itself: a name, like db, is of another container.
  const own =
    target.kind === 'default' ||
    target.kind === 'socket' ||
    (target.kind === 'tcp' && /^(localhost|127(\.\d+){3}|::1)$/i.test(target.host))
  if (!own || container.engine !== 'here' || container.env || !container.of) return null
  // Only the Docker that the engine talks to by itself, not one that the call names.
  if (container.program !== 'docker' && container.program !== 'docker-compose') return null
  if ((container.globals ?? []).length > 0) return null
  if (Object.keys(client.env).some((name) => /^(DOCKER|COMPOSE)_/.test(name))) return null
  const port = target.kind === 'default' || target.kind === 'tcp' ? (target.port ?? null) : null
  if (!/^[\w.-]{1,200}$/.test(container.of)) return null
  if (container.how === 'exec') return { kind: 'container', name: container.of, port }
  if (container.how !== 'compose') return null
  // One of several containers of a service, by its number.
  if (client.call.words.some((word) => /^--index(=|$)/.test(word))) return null
  const name = project()
  return name && /^[a-z0-9][\w-]{0,200}$/.test(name)
    ? { kind: 'service', project: name, service: container.of, port }
    : null
}

const SOCKETS: Record<'postgres' | 'mysql', (port: number) => string[]> = {
  postgres: (port) => ['/tmp', '/var/run/postgresql', '/run/postgresql'].map((folder) => `${folder}/.s.PGSQL.${port}`),
  mysql: () => ['/tmp/mysql.sock', '/var/run/mysqld/mysqld.sock', '/run/mysqld/mysqld.sock'],
}
const PORTS = { postgres: 5432, mysql: 3306 }

/** A server that a program of this computer reaches itself, by a port or a socket. */
function hostServer(target: Target, engine: 'postgres' | 'mysql'): ServerAt | null {
  if (target.kind === 'socket') return { kind: 'socket', path: target.path }
  if (target.kind === 'tcp') return { kind: 'port', port: target.port ?? PORTS[engine] }
  if (target.kind !== 'default') return null
  const path = SOCKETS[engine](target.port ?? PORTS[engine]).find((socket) => existsSync(socket))
  return path ? { kind: 'socket', path } : null
}
