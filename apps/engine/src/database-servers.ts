import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { DATABASE_IMAGES, engineWhere, listenerNow } from './databases.ts'
import type { DatabaseAt, ServerAt } from './databases-taken.ts'
import { NotKept } from './kept-files.ts'
import { refusingLinks } from './own-files.ts'
import { program } from './platform.ts'
import { type ChildProcessWithoutNullStreams, spawn } from './processes.ts'

// How the engine reaches the server of a database that it keeps, as the owner decided on 2026-12-19: with the tools of
// the server itself, so that they are never of another version, inside its container or beside its program, and never
// with a password of its own. What these programs say comes from a server that an agent may have made, so nothing of it
// reaches the chat or a log: only fixed sentences, numbers, and names that are checked.

/** What a database holds, at one moment, so that two can be compared. */
export interface DatabaseState {
  /** The rows of each table, with a number for what is in them. */
  tables: Record<string, { rows: number; hash: string }>
  /** Where each sequence is. It moves outside of every moment, so one that moved meanwhile has both, see `sameState`. */
  counters: Record<string, string>
  later?: Record<string, string>
  /** One number for the names of everything else in it, like columns, indexes and functions. */
  names: string
  /** Views of tables that are gone, which no copy can make again: they are not in it, and in none of the numbers. */
  broken?: string[]
}

/** A server of databases, as the engine reaches it for one of them. The tests have one that only pretends. */
export interface DatabaseServer {
  engine: 'postgres' | 'mysql'
  /** The same for the same server only, also when its container was made again with the same data. */
  id: string
  /** The database that the command means. */
  name: string
  /** Which server it is, for the user, like "PostgreSQL 18 in the container shop-db-1". */
  where: string
  /** How big the database is, `null` when it is not there. */
  size(): Promise<number | null>
  /** The free bytes where the server keeps its data, when that is another disk than this computer's. */
  free(): Promise<number | null>
  /**
   * Copies the database as it is at one moment into `file`, of at most `room` bytes, with what it holds at that same
   * moment, and with what belongs to it besides, like its owner. Nothing is copied when it still is as one of `known`.
   */
  dump(
    file: string,
    room: number,
    known: (state: DatabaseState) => boolean,
  ): Promise<{ state: DatabaseState; about: string }>
  /** Makes the database `scratch` out of `file`, all of it or an error, and says what it holds then. */
  load(file: string, scratch: string, about: string): Promise<DatabaseState>
  /** Removes a database that `load` made. Nothing when it is not there. */
  drop(scratch: string): Promise<void>
  /**
   * Puts what `file` has in the place of the database, as `scratch` first where the server can. `was`: what is there
   * now and was kept, as `digestOfState` says it, `null` for nothing. When something changed since, it stays as it is.
   */
  replace(file: string, scratch: string, old: string, about: string, was: string | null): Promise<DatabaseState>
  /** Puts back what a `replace` that never ended left. */
  repair(scratch: string, old: string): Promise<void>
  /**
   * Removes the database, which was kept with `was` in it, as `digestOfState` says it. Nothing when somebody is
   * connected to it, or when something changed since: then `putBack` gives it back as it is.
   */
  remove(old: string, was: string): Promise<void>
  /** Gives the database its name back after a `remove` that never ended. Fails when there is another one of it now. */
  putBack(old: string): Promise<void>
  /** Makes the database `name` out of `file`, by way of `scratch` where the server can. Fails when it is there. */
  copyAs(file: string, scratch: string, name: string, about: string): Promise<DatabaseState>
  /** What the server knows of who uses the database. */
  activity(): Promise<Activity>
  /** The container that the server is in, `null` for one that runs beside Vecdo. */
  container: { id: string; name: string } | null
}

/**
 * `connected`: how many are connected now. `sessions`: what the server counts of all that ever were, the same as long as
 * nobody connects, `null` for a server that does not count them for one database. `birth`: another one for each database
 * that is made, also of the same name, `null` for a server that does not say. `newest`: the highest `birth` of all that
 * are on the server, so that one made later has a higher one, and one that only got another name has not.
 */
export interface Activity {
  connected: number
  sessions: string | null
  birth: string | null
  newest: string | null
}

/** Finds the server of a database that a command names, by looking again what is there now. Throws `NotKept`. */
export type FindServer = (at: ServerDatabase, signal: AbortSignal) => Promise<DatabaseServer>

export type ServerDatabase = Exclude<DatabaseAt, { engine: 'sqlite' }>

/** Whether what a copy gave back is what was there: the same tables with the same rows, and all else by its name. */
export function sameState(kept: DatabaseState, back: DatabaseState): boolean {
  const [tables, others] = [Object.entries(kept.tables), Object.keys(back.tables)]
  if (tables.length !== others.length || kept.names !== back.names) return false
  const counters = Object.entries(kept.counters)
  if (counters.length !== Object.keys(back.counters).length) return false
  return (
    tables.every(([name, { rows, hash }]) => back.tables[name]?.rows === rows && back.tables[name]?.hash === hash) &&
    counters.every(([name, at]) => {
      const now = back.counters[name]
      return now !== undefined && (now === at || now === kept.later?.[name] || between(now, at, kept.later?.[name]))
    })
  )
}

/** Whether a sequence that moved while it was copied was copied on the way, like at 7 between 5 and 9. */
function between(now: string, before: string, after: string | undefined): boolean {
  if (after === undefined || after === before) return false
  const number = (text: string) => (/^-?\d+/.test(text) ? BigInt(/^-?\d+/.exec(text)?.[0] ?? '0') : null)
  const [it, one, two] = [number(now), number(before), number(after)]
  if (it === null || one === null || two === null) return false
  return one <= two ? it >= one && it <= two : it <= one && it >= two
}

/** One number for what a database holds. */
export function digestOfState({ tables, counters, names }: DatabaseState): string {
  const sha = createHash('sha256')
  const lines = (record: Record<string, unknown>) => Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1))
  sha.update(JSON.stringify([lines(tables), lines(counters), names]))
  return sha.digest('hex')
}

export const rowsOf = ({ tables }: DatabaseState): number =>
  Object.values(tables).reduce((sum, { rows }) => sum + rows, 0)

/** How a program of a server starts, in its container or beside it. */
export interface Start {
  file: string
  args: string[]
  env: NodeJS.ProcessEnv
}

/** The most that a program of a server may answer, besides a copy that goes into a file. */
const ANSWER = 64 * 1024 * 1024

/** What went wrong in a program of a server: only for `whyOf` of its kind, never shown. */
export class ToolFailed extends Error {
  readonly said: string
  constructor(said: string) {
    super('A program of the server of a database failed')
    this.said = said
  }
}

/** Starts a program of a server, which ends with `signal`. */
export function startTool({ file, args, env }: Start, signal: AbortSignal): ChildProcessWithoutNullStreams {
  return spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'], signal, killSignal: 'SIGKILL' })
}

/** Runs a program of a server: with `input`, or the bytes of `from`, and its output as text, or into the file `into`. */
export async function runTool(
  start: Start,
  signal: AbortSignal,
  { input, from, into, room = ANSWER }: { input?: string; from?: string; into?: string; room?: number } = {},
): Promise<string> {
  const writing = into
    ? await open(into, refusingLinks(constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL), 0o600)
    : null
  try {
    return await new Promise<string>((done, failed) => {
      const child = startTool(start, signal)
      const parts: Buffer[] = []
      let said = ''
      let bytes = 0
      let written = Promise.resolve()
      let error: Error | null = null
      const stop = (why: Error) => {
        error ??= why
        child.kill('SIGKILL')
      }
      child.stdout.on('data', (part: Buffer) => {
        bytes += part.length
        if (bytes > room) return stop(new NotKept('its copy is bigger than what Vecdo keeps of a database'))
        if (!writing) return void parts.push(part)
        // One part after another, so that a slow disk never fills the memory. Each waits for the one before it all the
        // same, because Node lets the output of a program that has ended go on by itself.
        child.stdout.pause()
        written = written
          .then(() => writeAll(writing, part))
          .then(
            () => void child.stdout.resume(),
            () => stop(new NotKept('the copy could not be written to the disk')),
          )
      })
      child.stderr.on('data', (part: Buffer) => {
        if (said.length < 20_000) said += part.toString('utf8')
      })
      // It may end before it has read everything, which its exit tells.
      child.stdin.on('error', () => {})
      if (from !== undefined) {
        const reading = createReadStream(from)
        reading.on('error', () => stop(new NotKept('the copy could not be read')))
        child.on('close', () => reading.destroy())
        reading.pipe(child.stdin)
      } else child.stdin.end(input ?? '')
      child.on('error', (why) => {
        error ??= signal.aborted ? tookTooLong() : new ToolFailed(why.message)
      })
      child.on('close', async (code) => {
        await written
        if (error) failed(error)
        else if (signal.aborted) failed(tookTooLong())
        else if (code !== 0) failed(new ToolFailed(said))
        else done(Buffer.concat(parts).toString('utf8'))
      })
    })
  } finally {
    if (writing) {
      await writing.sync().catch(() => {})
      await writing.close()
    }
  }
}

async function writeAll(file: Awaited<ReturnType<typeof open>>, part: Buffer): Promise<void> {
  for (let done = 0; done < part.length; ) done += (await file.write(part, done, part.length - done)).bytesWritten
}

/** A copy that was not ready in time. */
export class TookTooLong extends NotKept {}
export const tookTooLong = () => new TookTooLong('it took too long')

/** The first JSON of what a program printed. What does not read like that is of no server that Vecdo knows. */
export function jsonOf<T>(text: string): T {
  try {
    return JSON.parse(text.trim()) as T
  } catch {
    throw new ToolFailed('no JSON')
  }
}

/** A container of the Docker of this computer, as Docker itself says now. */
export interface Container {
  id: string
  name: string
  /** The port that its server listens on in it. */
  port: number | null
}

/** Docker of this computer. */
export const dockerStart = (args: string[]): Start => ({ file: program('docker'), args, env: process.env })

/** A program in a container, with these variables, which are never a password. */
export function inContainer(id: string, tool: string, args: string[], env: Record<string, string> = {}): Start {
  const set = Object.entries({ LC_ALL: 'C', ...env }).flatMap(([key, value]) => ['-e', `${key}=${value}`])
  return dockerStart(['exec', '-i', ...set, id, tool, ...args])
}

/**
 * The one running container that a command means, looked up again: by its name, as the service of a project of compose,
 * or by the port that it publishes on this computer. Only of an image of a database, and only of the local Docker.
 * `null` when it is no container that listens on the port.
 */
export async function containerOf(server: ServerAt, inside: number, signal: AbortSignal): Promise<Container | null> {
  if (server.kind === 'socket') return null
  // A server of this computer may listen on the port of a container too, and then it is the one that answers.
  if (server.kind === 'port' && listenerNow({ port: server.port }) !== 'container') return null
  if (engineWhere('docker', [], {}) !== 'here') {
    if (server.kind === 'port') return null
    throw new NotKept('Docker of this computer is not the one that the engine of Vecdo reaches')
  }
  const list = (...filters: string[]) =>
    runTool(dockerStart(['container', 'ls', '--no-trunc', '--format', '{{.ID}}', ...filters]), signal)
      .then((text) => text.split('\n').filter(Boolean))
      .catch(() => [])
  const label = (name: string, value: string) => ['--filter', `label=com.docker.compose.${name}=${value}`]
  const ids =
    server.kind === 'container'
      ? [server.name]
      : server.kind === 'port'
        ? await list('--filter', `publish=${server.port}`)
        : await list(
            ...label('project', server.project),
            ...label('service', server.service),
            ...label('oneoff', 'False'),
          )
  const [id, another] = ids
  if (id === undefined) throw new NotKept('its container does not run')
  if (another !== undefined) throw new NotKept('Vecdo cannot tell which of its containers it is')
  const fields =
    '[{{json .Id}},{{json .Name}},{{json .State.Running}},{{json .Config.Image}},{{json .NetworkSettings.Ports}}]'
  const said = await runTool(dockerStart(['container', 'inspect', '--format', fields, id]), signal).catch(() => null)
  if (said === null) throw new NotKept('its container is not there')
  type Ports = Record<string, { HostPort?: string }[] | null> | null
  const [whole, name, running, image, ports] = jsonOf<[string, string, boolean, string, Ports]>(said)
  if (!running) throw new NotKept('its container does not run')
  if (!/^[0-9a-f]{64}$/.test(whole) || !DATABASE_IMAGES.test(image)) {
    throw new NotKept('its container is not of an image of a database that Vecdo knows')
  }
  let port = server.kind === 'port' ? null : server.port
  if (server.kind === 'port') {
    const published = Object.entries(ports ?? {}).filter(([, to]) =>
      to?.some(({ HostPort }) => HostPort === String(server.port)),
    )
    port = Number(/^(\d+)\/tcp$/.exec(published[0]?.[0] ?? '')?.[1]) || null
    if (published.length !== 1 || port === null) throw new NotKept('Vecdo cannot tell which server its port leads to')
  }
  return { id: whole, name: shownName(name.replace(/^\//, '')), port: port ?? inside }
}

/** A name of a server for the user, only when it is one: what else it says may be written to be read by an agent. */
export const shownName = (name: string, other = 'with a name of its own'): string =>
  /^[\p{L}\p{N}_][\p{L}\p{N}_.@ -]{0,62}$/u.test(name) && !/\s{2}|\s\S+\s\S+\s/.test(name) ? name : other
