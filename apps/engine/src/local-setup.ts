import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  type LocalSetup as Listed,
  LOCAL_IDLE_DAYS,
  type LocalTask,
  type LocalThing,
  RequestError,
  type Turn,
} from '@vecdo/protocol'
import type { Backups, Taking } from './backups.ts'
import type { Activity, DatabaseServer, FindServer, ServerDatabase } from './database-servers.ts'
import { listenerNow, remakeOf, type Where } from './databases.ts'
import type { DatabaseAt, Reached, ServerAt, Taken } from './databases-taken.ts'
import { NotKept } from './kept-files.ts'
import { envLeads, envSays, folderOf, type LocalEyes, placeIn, type SeenContainer, setupFiles } from './local-look.ts'
import { withoutSecrets } from './masking.ts'
import type { LocalItems } from './schema.ts'
import { type StatesOf, stoodOf } from './stands-words.ts'
import type { LocalRow, Store } from './store.ts'
import { bytesInWords } from './trash.ts'
import { slug } from './workspaces.ts'

// The local setup of a project, as the owner decided on 2026-12-19: what it has on this computer for its work, like its
// databases, containers and ports, is written down once and used again by every task. The engine makes the list from
// what it sees itself, never from what an agent says: from the databases that commands reach, looked at again each
// time, from Docker and the programs that listen, and from the names of files. No password is ever in it.

const DAY = 24 * 60 * 60_000
const IDLE_MS = LOCAL_IDLE_DAYS * DAY
/** How long what is there no longer, or does not run, stays in the list. */
const FORGET_MS = 30 * DAY
/** How long a look counts as now, for one after another, and how often the end of a turn looks at everything again. */
const FRESH_MS = 10_000
const AGAIN_MS = 5 * 60_000
/** How long the engine looks for one database, and for how long a command waits for it before it runs. */
const LOOK_MS = 15_000
const BEFORE_MS = 4_000
/** How old the last look may be for a turn that begins, and how long the turn waits for another one. */
const TELL_MS = 60 * 60_000
const TELL_WAIT_MS = 3_000
/** Uses of the same task within this time are one. */
const SAME_USE_MS = 60_000
const MOST_USES = 40
/** How long one that could not be kept waits before Vecdo tries to remove it by itself again. */
const TRY_AGAIN_MS = DAY

/** The databases that every server has, which are of no project unless its env file names one. */
const OF_SERVER = /^(postgres|template[01]|mysql|sys|information_schema|performance_schema)$/i
/** Those that Vecdo makes for a moment (`database-backups.ts`). */
const OF_VECDO = /^vecdo_(proof|undo|old)_[0-9a-f]{16}$/
const ofNobody = (name: string | null) => name !== null && (OF_SERVER.test(name) || OF_VECDO.test(name))

/** A task of a project that has a setup, with where it works. */
interface Place {
  projectId: string
  workspaceId: string
}

/** What a command of a task reaches, until it was looked at after the command. */
interface Pending {
  place: Place
  reached: Reached
  /**
   * How it was right before a command that may make it: whether none of its name was there, and the `newest` of its
   * server. `null` for any other command, and once the command has surely ended, because who made it later is not known.
   */
  was: { gone: boolean; newest: string | null } | null
}

/** What Vecdo finds where a command or an env file says that a database is. */
type Look =
  | ({ is: 'there'; server: DatabaseServer | null; bytes: number } & Activity)
  /** Its server says that it has none of that name, or its file is not there. */
  | { is: 'gone'; newest: string | null }
  /** Nothing answers there now. */
  | { is: 'stopped' }
  | { is: 'unknown'; why: string }

type Found = Partial<
  Pick<LocalRow, 'name' | 'what' | 'where' | 'bytes' | 'status' | 'madeBy' | 'madeAt' | 'madeByName'>
> &
  Partial<Pick<LocalRow, 'reason' | 'copyOf' | 'usedAt'>> & { items?: LocalItems }

export class LocalSetup {
  readonly #store: Store
  readonly #backups: Pick<Backups, 'removeDatabase' | 'copyDatabase'>
  /** The folders of a project: its own first, then its other repositories and those of its tasks. */
  readonly #foldersOf: (projectId: string) => string[]
  readonly #find: FindServer
  readonly #eyes: LocalEyes | null
  readonly #now: () => number
  readonly #stateOf: StatesOf
  readonly #pending = new Map<string, Pending[]>()
  readonly #looking = new Map<string, Promise<void>>()
  readonly #looked = new Map<string, number>()
  readonly #removing = new Map<string, Promise<LocalThing>>()
  /** When what could not be kept was last tried. */
  readonly #tried = new Map<string, number>()
  /** Why a task makes another database, by the task and its name, until the engine sees it. */
  readonly #reasons = new Map<string, string>()
  #containers: { at: number; list: Promise<SeenContainer[] | null> } | null = null
  #sweeping: Promise<void> | null = null
  #again = false

  /** Without `eyes` it sees nothing and has nothing in it, like in the tests of everything else. */
  constructor(parts: {
    store: Store
    backups: Pick<Backups, 'removeDatabase' | 'copyDatabase'>
    foldersOf: (projectId: string) => string[]
    find: FindServer
    eyes: LocalEyes | null
    now?: (() => number) | undefined
    /** How a task stands now, as all else that shows it says it. */
    stateOf?: StatesOf
  }) {
    this.#store = parts.store
    this.#backups = parts.backups
    this.#foldersOf = parts.foldersOf
    this.#find = parts.find
    this.#eyes = parts.eyes
    this.#now = parts.now ?? Date.now
    this.#stateOf = parts.stateOf ?? (() => undefined)
    this.#store.onChange((change) => {
      if (change.kind === 'backup' && change.backup.status === 'undone') this.#back(change.backup.id)
      if (change.kind === 'removed' && change.what === 'backup') this.#forgotten(change.id)
      if (change.kind === 'workspace' && change.workspace.archivedAt !== null) void this.sweep()
      if (change.kind === 'removed' && change.what === 'workspace') void this.sweep()
      if (change.kind === 'removed' && change.what === 'project') this.#withoutProject(change.id)
    })
  }

  /** What Vecdo knew of a project that it has no more, but for the copies of its tasks, which still go. */
  #withoutProject(projectId: string): void {
    for (const row of this.#all(projectId)) {
      if (row.copyOf === null || row.status === 'removed' || row.status === 'gone') this.#store.dropLocal(row)
    }
  }

  // What commands of tasks reach.

  /**
   * Before a command of a task runs: what it reaches is looked at once it has ended (`after`). For one that may make a
   * database, what is there already, because only what was not there before is made by the task. What it deletes (`taken`)
   * is written down first, so that it is still known who made it when something makes it again.
   */
  async before(chatId: string, reached: readonly Reached[], taken: readonly Taken[]): Promise<void> {
    const goes = taken.flatMap(({ at, deletes }) => (deletes && at && at.engine !== 'sqlite' ? [at] : []))
    const place = reached.length + goes.length > 0 ? this.#placeOf(chatId) : null
    if (!place) return
    for (const at of goes) {
      const look = ofNobody(at.name) ? null : await this.#lookAt(at, BEFORE_MS)
      if (look?.is === 'there') await this.#database(place.projectId, at, look)
    }
    const pending = await Promise.all(
      reached.map(async (one): Promise<Pending> => {
        const makes = one.makes && one.at && one.at.engine !== 'sqlite' && one.here() ? one.at : null
        const look = makes && (await this.#lookAt(makes, BEFORE_MS))
        const seen = look?.is === 'there' || look?.is === 'gone'
        return { place, reached: one, was: seen ? { gone: look.is === 'gone', newest: look.newest } : null }
      }),
    )
    // What goes is looked at again too, also when the command names it only to delete it.
    const gone = goes.map((at): Pending => ({ place, reached: { at, makes: false, here: () => true }, was: null }))
    this.#pending.set(chatId, [...(this.#pending.get(chatId) ?? []), ...gone, ...pending])
  }

  /**
   * After a command of a task has ended: what it reached is looked at, and put down as used by the task, or as made by
   * it. What is not there yet is looked at again after the next one, until the turn is `over`. `still`: nothing of the
   * turn runs any more, so the command has ended for sure, and what comes later was not made by it.
   */
  async after(chatId: string, when: 'working' | 'still' | 'over'): Promise<void> {
    const pending = this.#pending.get(chatId)
    this.#pending.delete(chatId)
    const place = this.#placeOf(chatId)
    if (!place) return
    if (pending) {
      const waits: Pending[] = []
      // The command that may have made one first, before what only looks at it finds it without a maker.
      for (const one of pending.sort((a, b) => Number(a.was === null) - Number(b.was === null))) {
        if ((await this.#reached(one)) || when === 'over') continue
        waits.push(when === 'still' ? { ...one, was: null } : one)
      }
      if (waits.length > 0) this.#pending.set(chatId, [...waits, ...(this.#pending.get(chatId) ?? [])])
    }
    if (when === 'over' && this.#now() - (this.#looked.get(place.projectId) ?? 0) > AGAIN_MS)
      await this.look(place.projectId)
  }

  /** Whether what a command reached is there, which is put down then. */
  async #reached({ place, reached, was }: Pending): Promise<boolean> {
    const { at, server } = reached
    if (at && at.engine !== 'sqlite' && ofNobody(at.name)) return true
    // Not on this computer, so it is nothing of the setup, and it is not even looked at.
    if (!reached.here()) return true
    if (server) {
      const container = (await this.#seenContainers())?.find((one) => leadsTo(server, one))
      if (container) this.#used(this.#container(place.projectId, container), place.workspaceId)
      return true
    }
    if (!at) return true
    const look = await this.#lookAt(at)
    const made = look.is === 'there' && was !== null && madeSince(was, look)
    const row = await this.#database(place.projectId, at, look, made ? { maker: place.workspaceId } : {})
    if (!row) return look.is !== 'gone'
    this.#used(row, place.workspaceId)
    return true
  }

  /** Puts down that a task uses a thing now. */
  #used(row: LocalRow, workspaceId: string): void {
    const now = this.#now()
    if (now - (row.uses[workspaceId] ?? 0) < SAME_USE_MS) return
    const uses = Object.entries({ ...row.uses, [workspaceId]: now }).sort(([, a], [, b]) => b - a)
    this.#save({ ...row, uses: Object.fromEntries(uses.slice(0, MOST_USES)), usedAt: now })
  }

  /** Writes a database down as it was looked at. `null` when there is nothing to write down. */
  async #database(
    projectId: string,
    at: DatabaseAt,
    look: Look,
    { inEnv, maker }: { inEnv?: string; maker?: string } = {},
  ): Promise<LocalRow | null> {
    if (at.engine === 'sqlite') {
      const root = folderOf(at.file, this.#foldersOf(projectId))
      if (look.is !== 'there' || !root) return null
      // Each task has a file of its own in its folder: one row for all of them, by its place in the project.
      const place = placeIn(root, at.file)
      const where = placeIn(root, dirname(at.file))
      return this.#put(projectId, 'database', `file ${place}`, {
        ...{ name: basename(at.file), what: 'SQLite', where, bytes: look.bytes, status: 'there', items: { at } },
      })
    }
    const named = this.#all(projectId).find((row) => row.kind === 'database' && sameAddress(row.items.at, at))
    if (look.is === 'gone') {
      if (named) this.#gone(named)
      return null
    }
    if (look.is === 'there' && look.server) {
      const { server } = look
      const container = server.container
        ? ((await this.#seenContainers())?.find(({ id }) => id === server.container?.id) ?? null)
        : null
      const by = container && this.#madeBy(projectId, container)
      const port = portOf(at.server) ?? container?.ports[0] ?? null
      const key = `${server.id} ${server.name}`
      const before = this.#all(projectId).find((row) => row.kind === 'database' && row.key === key)
      const { activity = null, quietSince = null, birth = null } = before?.items ?? {}
      const other = birth !== null && look.birth !== null && birth !== look.birth
      const again = before && (before.status === 'gone' || before.status === 'removed' || other)
      const quiet = !again && look.sessions !== null && look.sessions === activity
      // Who made the one before is known, and it was no task as far as Vecdo saw: so what is there in its place is not
      // the task's either, whatever made it again.
      const known = before ?? (named?.items.server == null ? named : undefined)
      const now = this.#now()
      // What Vecdo could not get into before is that one, by its address.
      if (named && named.key !== key && named.items.server == null) this.#store.dropLocal(named)
      return this.#put(projectId, 'database', key, {
        ...{ name: server.name, what: server.where.replace(/ (in the container .*|on this computer)$/, '') },
        ...{ where: port === null ? 'this computer' : `localhost:${port}`, bytes: look.bytes, status: 'there' },
        // Somebody whom Vecdo did not see used it since the look before.
        ...(activity !== null && look.sessions !== null && !quiet ? { usedAt: now } : {}),
        ...(maker && (known ? again && known.madeBy !== null : true)
          ? this.#madeNow(maker, server.name, known)
          : again
            ? { ...NOBODYS, ...GONE }
            : {}),
        items: {
          birth: look.birth ?? birth,
          ...{ at: { ...at, name: server.name }, server: server.id, container: server.container, port },
          ...{ containerBy: by ?? null, containerAt: container?.madeAt ?? null },
          ...{ activity: look.sessions, quietSince: look.sessions === null ? null : quiet ? (quietSince ?? now) : now },
          inEnv: inEnv ?? before?.items.inEnv ?? null,
        },
      })
    }
    // It does not run, or Vecdo cannot get in: what is known of it stays, and what is new is only its address.
    if (named && named.status !== 'gone' && named.status !== 'removed')
      return this.#save({ ...named, status: look.is, lookedAt: this.#now() })
    if (named || look.is !== 'unknown' || at.name === null) return null
    const port = portOf(at.server)
    return this.#put(projectId, 'database', `? ${JSON.stringify([at.engine, at.server, at.name])}`, {
      ...{ name: at.name, what: at.engine === 'postgres' ? 'PostgreSQL' : 'MySQL', status: 'unknown' },
      ...{ where: port === null ? 'this computer' : `localhost:${port}`, bytes: null },
      items: { at, server: null, port, inEnv: inEnv ?? null },
    })
  }

  async #lookAt(at: DatabaseAt, ms = LOOK_MS): Promise<Look> {
    if (at.engine === 'sqlite') {
      const file = statSync(at.file, { throwIfNoEntry: false })
      if (!file?.isFile()) return { is: 'gone', newest: null }
      return { is: 'there', server: null, bytes: file.size, ...UNCOUNTED }
    }
    try {
      const server = await this.#find(at, AbortSignal.timeout(ms))
      const bytes = await server.size()
      const activity = await server.activity().catch(() => UNCOUNTED)
      return bytes === null ? { is: 'gone', newest: activity.newest } : { is: 'there', server, bytes, ...activity }
    } catch (error) {
      const why = error instanceof NotKept ? error.message : 'Vecdo cannot look into it'
      return (await this.#runs(at.server)) ? { is: 'unknown', why } : { is: 'stopped' }
    }
  }

  /** Whether something answers where a server should be. */
  async #runs(server: ServerAt): Promise<boolean> {
    if (server.kind === 'port') return listenerNow({ port: server.port }) !== null
    if (server.kind === 'socket') return listenerNow({ socket: server.path }) !== null
    return (await this.#seenContainers())?.some((one) => one.running && leadsTo(server, one)) ?? false
  }

  // What the engine looks at by itself.

  /** Looks at everything of a project again, once at a time. */
  look(projectId: string): Promise<void> {
    const now = this.#looking.get(projectId)
    if (now) return now
    const looking = this.#look(projectId)
      .catch((error) => console.error('The local setup of a project could not be looked at', error))
      .finally(() => this.#looking.delete(projectId))
    this.#looking.set(projectId, looking)
    return looking
  }

  async #look(projectId: string): Promise<void> {
    const project = this.#store.listProjects().find(({ id }) => id === projectId)
    if (!this.#eyes || !project || project.computer) return
    this.#looked.set(projectId, this.#now())
    const folders = this.#foldersOf(projectId)
    const roots = [project.path, ...project.repositories]
    const files = await Promise.all(roots.map((root) => setupFiles(root)))
    this.#files(projectId, roots, files)
    // The databases that an env file of the project names, then those that are known already and it does not name.
    const inEnv = new Map(
      files.flatMap(({ databases }) => databases).map(({ at, file }) => [JSON.stringify(at), { at, file }]),
    )
    const named = new Set<string>()
    let all = true
    for (const { at, file } of inEnv.values()) {
      const look = await this.#lookAt(at)
      const row = await this.#database(projectId, at, look, { inEnv: file })
      if (row) named.add(row.id)
      // One that does not run may be the same as another row, by another way to it.
      if (look.is === 'stopped' || look.is === 'unknown') all = false
    }
    for (const row of this.#rows(projectId)) {
      const { at } = row.items
      if (row.kind !== 'database' || row.status === 'removed' || !at || named.has(row.id)) continue
      // Its env file no longer names it.
      const known = row.items.inEnv && all ? this.#save({ ...row, items: { ...row.items, inEnv: null } }) : row
      const look = await this.#lookAt(at)
      if (look.is === 'gone') this.#gone(known)
      else if (look.is !== 'there' && this.#now() - known.lookedAt > FORGET_MS) this.#store.dropLocal(known)
      else if (look.is === 'there') {
        const now = await this.#database(projectId, at, look)
        // Another server listens there now, like the one of another project, so its own does not run.
        if (now && now.id !== known.id && known.status !== 'stopped') this.#save({ ...known, status: 'stopped' })
      } else if (known.status !== look.is) this.#save({ ...known, status: look.is })
    }
    const programs = await this.#eyes.programs()
    const containers = await this.#seenContainers()
    this.#listContainers(projectId, containers)
    for (const { name, folder, listens, connects } of programs ?? []) {
      const inside = folderOf(folder, folders)
      if (inside === null) continue
      const task = this.#taskIn(projectId, folder)
      for (const port of listens) {
        const row = this.#put(projectId, 'port', String(port), {
          ...{ name: String(port), what: plain(name) ?? 'a program', where: placeIn(inside, folder), status: 'there' },
          ...{ usedAt: this.#now() },
        })
        if (task) this.#used(row, task)
      }
      // A program of a task that is connected to a server of a container uses that.
      for (const port of task ? connects : []) {
        const row = this.#rows(projectId).find((one) => one.kind === 'container' && one.items.port === port)
        if (row && task) this.#used(row, task)
      }
    }
    if (programs) {
      const listens = new Set(programs.flatMap(({ listens }) => listens.map(String)))
      for (const row of this.#rows(projectId)) {
        if (row.kind !== 'port' || listens.has(row.name)) continue
        if (this.#now() - (row.usedAt ?? row.seenAt) > FORGET_MS) this.#store.dropLocal(row)
        else if (row.status !== 'stopped') this.#save({ ...row, status: 'stopped' })
      }
    }
  }

  /** The env files, and the test accounts with the file that has their password. */
  #files(projectId: string, roots: readonly string[], files: readonly Awaited<ReturnType<typeof setupFiles>>[]): void {
    const there = new Set<string>()
    for (const [n, { env, accounts }] of files.entries()) {
      // Of another repository of the project, with its name before it.
      const before = n === 0 ? '' : `${basename(roots[n] ?? '')}/`
      for (const { file, leads } of env.filter(({ file }) => isPath(file))) {
        const row = this.#put(projectId, 'env', `${before}${file}`, {
          ...{
            name: `${before}${file}`,
            what: 'env file',
            where: roots[n] ?? '',
            status: 'there',
            items: { file, leads },
          },
        })
        there.add(row.id)
      }
      for (const { email, file } of accounts.filter(({ file }) => isPath(file))) {
        const row = this.#put(projectId, 'account', email, {
          ...{ name: email, what: 'test account', where: `${before}${file}`, status: 'there' },
        })
        there.add(row.id)
      }
    }
    for (const row of this.#rows(projectId)) {
      if ((row.kind === 'env' || row.kind === 'account') && !there.has(row.id)) this.#store.dropLocal(row)
    }
  }

  /** The containers of the project, but for those whose databases are in the list. */
  #listContainers(projectId: string, containers: readonly SeenContainer[] | null): void {
    if (!containers) {
      // Docker is closed or does not answer, so none is told as one that runs, or is in use, by what was so before.
      for (const row of this.#rows(projectId)) {
        if (row.kind === 'container' && (row.status === 'there' || row.status === 'stopped'))
          this.#save({ ...row, status: 'unknown' })
      }
      return
    }
    const folders = this.#foldersOf(projectId)
    const withDatabase = new Set(
      this.#rows(projectId).flatMap(({ kind, items }) =>
        kind === 'database' && items.container ? [items.container.id] : [],
      ),
    )
    const there = new Set<string>()
    for (const one of containers) {
      const own = one.project === projectId || (one.folder !== null && folderOf(one.folder, folders) !== null)
      if (own && !withDatabase.has(one.id)) there.add(this.#container(projectId, one).id)
    }
    for (const row of this.#rows(projectId)) {
      if (row.kind === 'container' && !there.has(row.id)) this.#store.dropLocal(row)
    }
  }

  #container(projectId: string, one: SeenContainer): LocalRow {
    const by = this.#madeBy(projectId, one)
    const [port = null] = one.ports
    return this.#put(projectId, 'container', one.id, {
      ...{ name: plain(one.name) ?? one.id.slice(0, 12), what: plain(one.image) ?? 'an image of its own' },
      where: one.ports.map((each) => `localhost:${each}`).join(', '),
      status: one.running ? 'there' : 'stopped',
      ...(by ? { madeBy: by, madeByName: this.#nameOf(by) } : {}),
      madeAt: one.madeAt,
      items: { container: { id: one.id, name: one.name }, port },
    })
  }

  /** The task that made a container: by the label of the Docker filter, or by the folder that compose started it in. */
  #madeBy(projectId: string, { task, project, folder }: SeenContainer): string | null {
    if (task && project === projectId) return task
    return folder === null ? null : this.#taskIn(projectId, folder)
  }

  /** The task in whose folder a path is, `null` for one in a folder of the user. */
  #taskIn(projectId: string, path: string): string | null {
    const tasks = this.#store.listWorkspaces(projectId)
    const folders = tasks.flatMap((one) => [one.path, ...one.repositories.map(({ path }) => path)])
    const inside = folderOf(path, folders)
    const task = tasks.find((one) => one.path === inside || one.repositories.some(({ path }) => path === inside))
    return task?.id ?? null
  }

  #seenContainers(): Promise<SeenContainer[] | null> {
    const now = this.#now()
    if (!this.#containers || now - this.#containers.at > FRESH_MS) {
      this.#containers = { at: now, list: this.#eyes?.containers() ?? Promise.resolve(null) }
    }
    return this.#containers.list
  }

  // What the user, the agents and Vecdo Bot see and do.

  /** The setup of a project as clients see it. */
  async list(projectId: string, look = false): Promise<Listed> {
    const project = this.#store.getProject(projectId)
    if (project.computer) return { things: [], remake: null }
    if (look) await this.look(projectId)
    return {
      things: this.#rows(projectId).map((row) => this.#thing(row)),
      remake: remakeOf(project.path, project.path),
    }
  }

  /** What a task is told when a turn of it begins: looked at again when that is long ago, for a moment at most. */
  async tell(chatId: string): Promise<string[]> {
    const place = this.#placeOf(chatId)
    if (!place) return []
    if (this.#now() - (this.#looked.get(place.projectId) ?? 0) > TELL_MS) {
      let timer: NodeJS.Timeout | undefined
      const enough = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, TELL_WAIT_MS)
      })
      await Promise.race([this.look(place.projectId), enough])
      clearTimeout(timer)
    }
    this.#lookAtChangedEnv(place.projectId)
    return this.told(place.projectId, place.workspaceId)
  }

  /** An env file that was changed since it was looked at may lead elsewhere now, which a task has to know at once. */
  #lookAtChangedEnv(projectId: string): void {
    for (const row of this.#rows(projectId)) {
      if (row.kind !== 'env' || !row.items.file) continue
      const path = join(row.where, row.items.file)
      const changed = statSync(path, { throwIfNoEntry: false })?.ctimeMs ?? 0
      if (changed <= row.lookedAt) continue
      this.#save({ ...row, items: { ...row.items, leads: envLeads(path, row.where) }, lookedAt: this.#now() })
    }
  }

  /** What a new task is told, as it was last seen, in words that change only when the setup does. */
  told(projectId: string, workspaceId: string): string[] {
    const rows = this.#rows(projectId).filter(({ status }) => status !== 'removed')
    const lines = [
      ...rows
        // A copy is of its task alone.
        .filter(({ kind, copyOf, madeBy }) => kind === 'database' && (copyOf === null || madeBy === workspaceId))
        .map(
          (row) =>
            `- ${databaseLine(row)}${row.copyOf ? `, the copy of ${row.copyOf} for this task: use this one` : ''}`,
        ),
      ...rows.filter(({ kind }) => kind === 'container').map((row) => `- ${kindLine(row)}`),
      ...this.#toldBesides(projectId),
    ]
    const { path } = this.#store.getProject(projectId)
    const remake = lines.length > 0 ? remakeOf(path, path) : null
    return remake ? [...lines, `- Its data is made again with ${remake}`] : lines
  }

  /** The ports, env files and test accounts for a task. */
  #toldBesides(projectId: string): string[] {
    const of = (kind: LocalRow['kind']) => this.#rows(projectId).filter((row) => row.kind === kind)
    const lines: string[] = []
    const ports = of('port').map(({ name, where }) => `${name} (${isPath(where) ? where : 'the project'})`)
    if (ports.length > 0) lines.push(`- Ports on which servers of the project listened: ${ports.join(', ')}`)
    const env = (...leads: (Where | null)[]) =>
      of('env')
        .filter(({ items }) => leads.includes(items.leads ?? null))
        .map(({ name }) => name)
        .join(', ')
    // One that leads elsewhere, like to production, is never one to copy: the app writes there as soon as it starts.
    const [own, away, unsure] = [env('here', null), env('elsewhere'), env('unknown')]
    if (own) {
      lines.push(
        `- Env files in the user's folder of the project: ${own}. Copy one to the same place in yours, without showing what is in it`,
      )
    }
    if (away) {
      lines.push(
        `- Env files in the user's folder of the project that lead to a database which is not on this computer: ${away}. Do not start the app, migrate or seed with one of them or with a copy. Use a local database instead, in an env file of your own`,
      )
    }
    if (unsure) {
      lines.push(
        `- Env files in the user's folder of the project that lead to a database of which Vecdo cannot tell where it is: ${unsure}. Find out first, without showing what is in them. Unless it is on this computer, do not start the app, migrate or seed with one of them or with a copy, and use a local database instead, in an env file of your own`,
      )
    }
    for (const { name, where } of of('account')) lines.push(`- Test account ${name}: its password is in ${where}`)
    return lines
  }

  /** The setup for an agent that asks, looked at now. `making`: the database that it is about to make, and why. */
  async forAgent(turn: Pick<Turn, 'chatId'>, making: { name: string; reason: string } | null): Promise<string> {
    const place = this.#placeOf(turn.chatId)
    if (!place) return 'This chat belongs to no project with a local setup.'
    if (making) {
      if (this.#reasons.size > 500) this.#reasons.clear()
      this.#reasons.set(`${place.workspaceId} ${making.name}`, plainReason(making.reason))
    }
    await this.look(place.projectId)
    const lines = this.#rows(place.projectId)
      .filter(({ status, kind }) => status !== 'removed' && (kind === 'database' || kind === 'container'))
      .map((row) => {
        const { madeBy, copyOf, bytes, status, usedToday, why } = this.#thing(row)
        const parts = [
          kindLine(row),
          status === 'stopped' && 'it does not run now: start that one again',
          status === 'unknown' && `Vecdo cannot look into it${why ? `, because ${why}` : ''}`,
          copyOf &&
            `a copy of ${copyOf} for the task "${madeBy?.name ?? 'of before'}"${row.madeBy === place.workspaceId ? ', which is this one' : ': not yours'}`,
          !copyOf && madeBy && `made by the task "${madeBy.name}"`,
          bytes !== null && bytesInWords(bytes),
          usedToday.length > 0 && `used today by ${usedToday.length === 1 ? 'one task' : `${usedToday.length} tasks`}`,
        ]
        return `- ${parts.filter(Boolean).join('; ')}`
      })
    const all = [...lines, ...this.#toldBesides(place.projectId)]
    if (all.length === 0)
      return 'Vecdo has seen nothing of a local setup of this project yet. Make it the way the project says, under its own names: the next tasks use it again.'
    const { path } = this.#store.getProject(place.projectId)
    const remake = remakeOf(path, path)
    if (remake) all.push(`- Its data is made again with ${remake}`)
    const said = making
      ? `\n\nNoted why you make ${making.name}, for the user, who sees it in the settings of the project.`
      : ''
    return `The local setup of the project, looked at just now:\n${all.join('\n')}${said}`
  }

  /**
   * Makes a copy of a database of the setup for a task that changes the schema or destroys data, on the same server. The
   * engine makes and proves it, and removes it when the task is archived.
   */
  async copy(turn: Pick<Turn, 'chatId'>, name: string, reason: string): Promise<string> {
    const place = this.#placeOf(turn.chatId)
    if (!place) throw new RequestError('invalid', 'This chat belongs to no project with a local setup')
    await this.look(place.projectId)
    const rows = this.#rows(place.projectId).filter(({ kind, status }) => kind === 'database' && status !== 'removed')
    const named = rows.filter((row) => row.name === name)
    const [row, another] = named
    const known = rows.map((one) => one.name).join(', ')
    if (!row) throw new RequestError('not_found', `The setup has no database ${name}. It has: ${known || 'none'}`)
    if (another)
      throw new RequestError('invalid', `Two servers have a database ${name}, so Vecdo cannot tell which one`)
    const { at } = row.items
    if (!at || at.engine === 'sqlite') {
      throw new RequestError('invalid', `${name} is a file, and your folder has its own: change that one`)
    }
    if (row.copyOf !== null && row.madeBy === place.workspaceId) return this.#useCopy(row)
    const mine = rows.find(
      (one) => one.copyOf === row.name && one.madeBy === place.workspaceId && one.items.server === row.items.server,
    )
    if (mine) return this.#useCopy(mine)
    const target = await this.#freeName(at, row.name, this.#nameOf(place.workspaceId))
    const taking: Taking = { ...place, chatId: turn.chatId, decisionId: null, command: `A copy of ${row.name}` }
    const made = await this.#backups.copyDatabase(at, target, taking)
    if ('why' in made) {
      throw new RequestError(
        'invalid',
        `Vecdo could not copy ${name}, because ${made.why}. Make one of your own on the same server the way the project does, with its migrations and its seed, under the name ${target}, and say why first with local_setup`,
      )
    }
    const copy = { ...at, name: target }
    const saved = await this.#database(place.projectId, copy, await this.#lookAt(copy))
    if (!saved) throw new RequestError('invalid', `The copy ${target} was made and is not there any more`)
    this.#used(
      this.#save({
        ...{ ...saved, copyOf: row.name, reason: plainReason(reason), madeAt: this.#now() },
        ...{ madeBy: place.workspaceId, madeByName: this.#nameOf(place.workspaceId) },
      }),
      place.workspaceId,
    )
    this.#used(row, place.workspaceId)
    const holds = `${made.tables} ${made.tables === 1 ? 'table' : 'tables'} with ${made.rows.toLocaleString('en')} rows`
    return `Made ${target}, a copy of ${row.name} with the same ${holds}. ${this.#useCopy(saved)}`
  }

  #useCopy({ name, copyOf, where }: LocalRow): string {
    return `Use ${name} at ${where} for this task: in the env file of your own folder, put this name in the place of ${copyOf ?? 'the shared one'} and leave the user and the password as they are, without showing them. It goes when the task is archived.`
  }

  /** A name for a copy that its server does not have yet. */
  async #freeName(at: ServerDatabase, name: string, task: string): Promise<string> {
    const of = slug(task, 'copy').replaceAll('-', '_').slice(0, 24).replace(/_+$/, '')
    for (let n = 1; n <= 20; n++) {
      const end = `_task_${of}${n === 1 ? '' : `_${n}`}`
      let start = name
      // As many letters as a name may have, counted as the servers do, in bytes.
      while (Buffer.byteLength(start + end) > 63) start = [...start].slice(0, -1).join('')
      if ((await this.#lookAt({ ...at, name: start + end })).is === 'gone') return start + end
    }
    throw new RequestError('invalid', `Vecdo finds no free name for a copy of ${name} on its server`)
  }

  /** Removes a database for the user, once it is kept and proven. */
  remove(id: string, by: 'user' | 'bot' | 'task' = 'user'): Promise<LocalThing> {
    const now = this.#removing.get(id)
    if (now) return now
    const removing = this.#remove(id, by).finally(() => this.#removing.delete(id))
    this.#removing.set(id, removing)
    return removing
  }

  async #remove(id: string, by: 'user' | 'bot' | 'task'): Promise<LocalThing> {
    const row = this.#store.findLocal(id)
    if (!row) throw new RequestError('not_found', 'This is not in the local setup any more')
    // Asked again, like after a lost answer.
    if (row.status === 'removed') return this.#thing(row)
    const { at, server } = row.items
    if (row.kind !== 'database' || !at || at.engine === 'sqlite') {
      throw new RequestError('invalid', 'Vecdo removes only databases of a server from here')
    }
    // A name is no proof: the same server has to be there, looked at now.
    const look = await this.#lookAt(at)
    if (look.is === 'gone') {
      this.#gone(row)
      throw new RequestError('not_found', `${row.name} is not there any more`)
    }
    if (look.is !== 'there') {
      const why = look.is === 'stopped' ? 'its server does not run' : look.why
      throw new RequestError('invalid', `${row.name} stays as it is, because ${why}.`)
    }
    if (look.server?.id !== server) {
      throw new RequestError('invalid', `${row.name} stays as it is, because another server is there now.`)
    }
    if (by !== 'user' && look.birth !== (row.items.birth ?? null)) {
      throw new RequestError('invalid', `${row.name} stays as it is, because it was made again meanwhile.`)
    }
    // Before all the work of a copy. The server is asked again when the database is about to go.
    if (look.connected > 0) {
      throw new RequestError('invalid', `${row.name} stays as it is, because something is connected to it now.`)
    }
    if (by !== 'user' && this.#now() - (this.#tried.get(id) ?? 0) < TRY_AGAIN_MS) {
      throw new RequestError('invalid', `${row.name} stays as it is, because it could not be kept today.`)
    }
    const task = row.madeBy ? this.#store.findWorkspace(row.madeBy) : undefined
    const taking: Taking = {
      ...{ projectId: row.projectId, workspaceId: task?.id ?? null, chatId: null, decisionId: null },
      command: BY[by],
    }
    const made = await this.#backups.removeDatabase(at, taking, () => {
      if (by === 'bot' && !this.#botWorks()) return 'Vecdo Bot was stopped meanwhile'
      const used = by !== 'user' && this.#store.findLocal(id)?.usedAt !== row.usedAt
      const begun = [...this.#pending.values()].flat().some((one) => sameDatabase(one.reached.at, at))
      return used || begun ? 'a task has just begun to use it' : null
    })
    if ('why' in made) {
      this.#tried.set(id, this.#now())
      throw new RequestError('invalid', `${row.name} stays as it is, because ${made.why}.`)
    }
    const removed = { status: 'removed' as const, backupId: made.backup.id, removedBy: by, removedAt: this.#now() }
    return this.#thing(this.#save({ ...(this.#store.findLocal(id) ?? row), ...removed }))
  }

  /** An Undo put a database back that was removed from here. It is the user's from then on: it never goes by itself. */
  #back(backupId: string): void {
    for (const row of this.#store.localThings().filter((one) => one.backupId === backupId)) {
      const now = this.#now()
      const items = { ...row.items, birth: null, activity: null, quietSince: null }
      this.#save({ ...row, ...NOBODYS, ...GONE, status: 'there', items, usedAt: now, lookedAt: now })
    }
  }

  /** It went without Vecdo: no client sees it, and for a while it stays known who made it. */
  #gone(row: LocalRow): void {
    if (row.status !== 'removed' && row.status !== 'gone') {
      this.#save({ ...row, status: 'gone', items: { ...row.items, quietSince: null }, lookedAt: this.#now() })
    }
  }

  /** What is known of a database that a command of a task has just made, and of the copy that it had before. */
  #madeNow(workspaceId: string, name: string, before: LocalRow | undefined): Partial<LocalRow> {
    const own = before?.madeBy === workspaceId
    const key = `${workspaceId} ${name}`
    const reason = this.#reasons.get(key) ?? (own ? before.reason : null)
    this.#reasons.delete(key)
    return {
      ...{ ...NOBODYS, ...GONE, madeBy: workspaceId, madeByName: this.#nameOf(workspaceId), madeAt: this.#now() },
      ...{ reason, copyOf: own ? before.copyOf : null },
    }
  }

  /** What was kept of a removed one is gone too, so there is nothing left to show. */
  #forgotten(backupId: string): void {
    for (const row of this.#store.localThings()) if (row.backupId === backupId) this.#gone({ ...row, status: 'there' })
  }

  /**
   * What goes by itself: the copies of tasks that were archived, and, while Vecdo Bot is on, what a task made that has
   * ended and nobody used for 7 days. Each is kept and proven first, or it stays.
   */
  sweep(): Promise<void> {
    if (this.#sweeping) {
      // Something may have ended that the one that runs has passed already.
      this.#again = true
      return this.#sweeping
    }
    const sweeping = async () => {
      do {
        this.#again = false
        await this.#sweep().catch((error) => console.error('The local setup could not be tidied up', error))
      } while (this.#again)
      this.#sweeping = null
    }
    this.#sweeping = sweeping()
    return this.#sweeping
  }

  async #sweep(): Promise<void> {
    if (!this.#eyes) return
    const kept = new Set(this.#store.listBackups().map(({ id }) => id))
    const copies: string[] = []
    for (const row of this.#store.localThings()) {
      if (row.status === 'removed') {
        if (!row.backupId || !kept.has(row.backupId)) this.#gone({ ...row, status: 'there' })
        continue
      }
      if (row.status === 'gone') {
        if (this.#now() - row.lookedAt > FORGET_MS) this.#store.dropLocal(row)
        continue
      }
      if (row.kind !== 'database' || row.madeBy === null) continue
      const task = this.#store.findWorkspace(row.madeBy)
      if (row.copyOf !== null && (!task || task.archivedAt !== null)) copies.push(row.id)
    }
    await this.#lookAtThose(copies)
    for (const id of copies) {
      const row = this.#store.findLocal(id)
      // As it is after the look: still that copy, and in no env file that somebody uses.
      if (row?.status !== 'there' || row.copyOf === null || row.madeBy === null) continue
      if (!(await this.#inSomeEnv(row))) await this.#removeByItself(row, 'task')
    }
    if (!this.#botWorks()) return
    const mayGo = this.#store.localThings().filter((row) => this.#mayGo(row))
    const old = mayGo.map(({ id }) => id)
    await this.#lookAtThose(old)
    for (const id of old) {
      // As it is after the look: whether somebody used it.
      const row = this.#store.findLocal(id)
      if (row?.status !== 'there' || !this.#mayGo(row)) continue
      if (!(await this.#inSomeEnv(row))) await this.#removeByItself(row, 'bot')
    }
  }

  /** Whether Vecdo Bot is on, and neither it nor everything is stopped, by the user or by Vecdo. */
  #botWorks(): boolean {
    return this.#store.botIsOn() && this.#store.getBot().stopped === null && !this.#store.held()
  }

  /** Looks again at the projects that have one of these. */
  async #lookAtThose(ids: readonly string[]): Promise<void> {
    const projects = new Set(ids.flatMap((id) => this.#store.findLocal(id)?.projectId ?? []))
    for (const projectId of projects) await this.look(projectId)
  }

  /**
   * Whether Vecdo Bot may remove a database, as far as the list knows without looking: a task of Vecdo made it, as the
   * engine saw itself, that task has ended, and for 7 days nobody used it, neither a command that the engine saw nor, as
   * its server counts them, anybody else. Where the server does not count that, like MySQL, it stays for the user.
   */
  #mayGo(row: LocalRow): boolean {
    if (row.kind !== 'database' || row.madeBy === null || row.madeAt === null) return false
    if (row.status === 'removed' || row.status === 'gone') return false
    const { quietSince } = row.items
    const since = this.#now() - IDLE_MS
    if (!quietSince || quietSince > since) return false
    return this.#ended(row.madeBy) && Math.max(row.madeAt, row.usedAt ?? 0) <= since
  }

  /**
   * Whether an env file has its name in it, in the folders of any project or of a task that is not archived, whose tests
   * or server may use it. Whatever stands beside the name there: when in doubt, it is that database.
   */
  async #inSomeEnv({ name }: LocalRow): Promise<boolean> {
    const folders = this.#store.listProjects().flatMap((project) => {
      if (project.computer) return []
      const tasks = this.#store.listWorkspaces(project.id).filter(({ archivedAt }) => archivedAt === null)
      const ofTasks = tasks.flatMap((task) => [task.path, ...task.repositories.map(({ path }) => path)])
      return [project.path, ...project.repositories, ...ofTasks]
    })
    for (const folder of new Set(folders)) if (await envSays(folder, name)) return true
    return false
  }

  async #removeByItself(row: LocalRow, by: 'bot' | 'task'): Promise<void> {
    // What cannot be kept, or is used after all, stays, and is tried again the next time.
    const removed = await this.remove(row.id, by).catch(() => null)
    if (!removed) return
    const why =
      by === 'task'
        ? `The database ${row.name}, the copy that this task had, went with it.`
        : `Vecdo Bot removed the database ${row.name}, which this task made: nobody used it for ${LOCAL_IDLE_DAYS} days.`
    const text = `${why} It is kept for 7 days: Undo is in the settings of the project, under Local setup.`
    const turns = row.madeBy && this.#store.findWorkspace(row.madeBy) ? this.#store.listTurns(row.madeBy) : []
    const last = turns.at(-1)
    if (last) this.#store.append(last, { type: 'notice', text })
    if (by === 'bot') {
      this.#store.logBot({ id: randomUUID(), kind: 'local', text: why, chatId: last?.chatId ?? null, at: this.#now() })
    }
  }

  // The rows.

  #placeOf(chatId: string): Place | null {
    if (!this.#eyes) return null
    const workspace = this.#store.findWorkspace(this.#store.findChat(chatId)?.workspaceId ?? '')
    if (!workspace || this.#store.getProject(workspace.projectId).computer) return null
    return { projectId: workspace.projectId, workspaceId: workspace.id }
  }

  #rows(projectId: string): LocalRow[] {
    return this.#all(projectId).filter(({ status }) => status !== 'gone')
  }

  /** Also what went without Vecdo. */
  #all(projectId: string): LocalRow[] {
    return this.#store.localThings(projectId)
  }

  /** Writes a thing down as it was found now, or how it is now when it is known. */
  #put(projectId: string, kind: LocalRow['kind'], key: string, found: Found): LocalRow {
    const now = this.#now()
    const before = this.#all(projectId).find((row) => row.kind === kind && row.key === key)
    if (!before) {
      return this.#save({
        ...{ id: randomUUID(), projectId, kind, key, name: key, what: '', where: '', bytes: null, status: 'there' },
        ...{ ...NOBODYS, ...GONE, uses: {}, usedAt: null, seenAt: now, items: {} },
        ...found,
        lookedAt: now,
      })
    }
    return this.#save({ ...before, ...found, items: { ...before.items, ...found.items }, lookedAt: now })
  }

  #save(row: LocalRow): LocalRow {
    const before = this.#store.findLocal(row.id)
    const { lookedAt: _, ...now } = row
    // Only that it was looked at again tells nobody anything.
    if (before) {
      const { lookedAt, ...was } = before
      if (JSON.stringify(was) === JSON.stringify(now) && row.lookedAt - lookedAt < DAY) return before
    }
    return this.#store.saveLocal(row)
  }

  /** The name of a task, as its chat has it. */
  #nameOf(workspaceId: string): string {
    const name = this.#store.findWorkspace(workspaceId)?.name
    const [chat] = this.#store.listChats(workspaceId)
    return name === undefined ? 'a task that was deleted' : chat ? this.#store.quoted(chat.id, name) : name
  }

  /**
   * Whether a task is finished: archived or deleted, or all that was asked in it is done and nothing in it is open, like
   * its pull request. One that works, waits, is paused, failed or was stopped is not: the user may go on with it.
   */
  #ended(workspaceId: string): boolean {
    const task = this.#store.findWorkspace(workspaceId)
    if (!task || task.archivedAt !== null) return true
    const chats = this.#store.listChats(workspaceId)
    return (
      chats.some(({ status }) => status === 'finished') &&
      chats.every((chat) => {
        const { is } = stoodOf(chat, this.#stateOf)
        return chat.status === 'new' || (chat.status === 'finished' && (is === 'done' || is === 'new'))
      })
    )
  }

  #thing(row: LocalRow): LocalThing {
    const { id, projectId, kind, name, what, where, bytes, reason, copyOf, seenAt, usedAt, madeAt, items } = row
    // What is gone is in no list.
    const status = row.status === 'gone' ? 'removed' : row.status
    const task = (workspaceId: string | null | undefined, known: string | null = null): LocalTask | null => {
      if (!workspaceId) return null
      const there = this.#store.findWorkspace(workspaceId)
      return { workspaceId, name: there ? this.#nameOf(workspaceId) : (known ?? 'a task that was deleted') }
    }
    const today = new Date(this.#now()).setHours(0, 0, 0, 0)
    const usedToday = Object.entries(row.uses).filter(
      ([workspaceId, at]) => at >= today && this.#store.findWorkspace(workspaceId),
    )
    const { container } = items
    const last = Math.max(usedAt ?? 0, madeAt ?? 0, seenAt)
    const file = items.at?.engine === 'sqlite'
    const why = kind !== 'database' ? null : file ? 'It is a file, which goes with its folder' : null
    return {
      ...{ id, projectId, kind, name, what, where, bytes, status, reason, copyOf, seenAt, usedAt, madeAt },
      container:
        kind === 'database' && container
          ? { name: container.name, madeBy: task(items.containerBy), madeAt: items.containerAt ?? null }
          : null,
      madeBy: task(row.madeBy, row.madeByName),
      usedToday: usedToday.flatMap(([workspaceId]) => task(workspaceId) ?? []),
      taskEnded: row.madeBy !== null && this.#ended(row.madeBy),
      inUse:
        status !== 'removed' &&
        (Boolean(items.inEnv) || this.#now() - last < IDLE_MS || (row.madeBy !== null && !this.#ended(row.madeBy))),
      removable: kind === 'database' && !file && status === 'there' && process.platform !== 'win32',
      why,
      removed:
        status === 'removed' && row.backupId && row.removedBy && row.removedAt
          ? { backupId: row.backupId, by: row.removedBy, at: row.removedAt }
          : null,
    }
  }
}

/** Made by nobody that Vecdo knows. */
const NOBODYS = { madeBy: null, madeByName: null, madeAt: null, reason: null, copyOf: null }
const UNCOUNTED: Activity = { connected: 0, sessions: null, birth: null, newest: null }
const GONE = { backupId: null, removedBy: null, removedAt: null }
const BY = {
  user: 'Remove in the local setup of the project',
  bot: `Vecdo Bot, after ${LOCAL_IDLE_DAYS} days without use`,
  task: 'Its task was archived',
}

/** A name that is only a name, so that it can stand in the words that an agent reads. */
const plain = (name: string): string | null => (/^[\p{L}\p{N}_][\p{L}\p{N}_.@/:+-]{0,120}$/u.test(name) ? name : null)
const isPath = (path: string): boolean => /^[\w.][\w./@+-]{0,160}$/.test(path)

/** Why an agent makes another one, in one line and without a password. */
const plainReason = (reason: string): string => withoutSecrets(reason).replace(/\s+/g, ' ').trim().slice(0, 240)

/**
 * Whether a database was made since a look, and did not only get its name, like one of the user that a line renames. A
 * server that does not say which one it is, like MySQL, has no other names for one either.
 */
const madeSince = (was: { gone: boolean; newest: string | null }, { birth }: Activity): boolean =>
  birth === null && was.newest === null
    ? was.gone
    : birth !== null && was.newest !== null && Number(birth) > Number(was.newest)

/** The port of this computer that a command names for a server. */
function portOf(server: ServerAt): number | null {
  if (server.kind === 'port') return server.port
  return server.kind === 'socket' ? Number(/\.s\.PGSQL\.(\d+)$/.exec(server.path)?.[1]) || null : null
}

/** Whether a container is the one that a command means. */
function leadsTo(server: ServerAt, one: SeenContainer): boolean {
  if (server.kind === 'port') return one.ports.includes(server.port)
  if (server.kind === 'container') return one.name === server.name || one.id.startsWith(server.name)
  return server.kind === 'service' && one.compose?.project === server.project && one.compose.service === server.service
}

/** Whether two commands name a database the same way, whoever connects. */
function sameAddress(a: DatabaseAt | undefined, b: DatabaseAt | undefined): boolean {
  if (!a || !b || a.engine !== b.engine) return false
  if (a.engine === 'sqlite' || b.engine === 'sqlite')
    return a.engine === b.engine && JSON.stringify(a) === JSON.stringify(b)
  return a.name === b.name && JSON.stringify(a.server) === JSON.stringify(b.server)
}

/** Whether two may be the same database of a server, whatever way leads to it. */
const sameDatabase = (a: DatabaseAt | undefined, b: DatabaseAt | undefined): boolean =>
  a !== undefined && b !== undefined && a.engine !== 'sqlite' && a.engine === b.engine && a.name === b.name

const databaseLine = ({ name, what, where, items }: LocalRow): string =>
  `${what} database ${plain(name) ?? 'with a name of its own'} at ${where}${items.container ? ` (container ${plain(items.container.name) ?? 'of its own'})` : ''}`
const kindLine = (row: LocalRow): string =>
  row.kind === 'database'
    ? databaseLine(row)
    : `Container ${row.name} (${row.what})${row.where ? ` at ${row.where}` : ''}`
