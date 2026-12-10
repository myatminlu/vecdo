import { execFile } from 'node:child_process'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { CacheKind, CacheStorage, DockerStorage, DockerTaskStorage, Workspace } from '@vecdo/protocol'
import { dockerSocket, TASK_LABEL } from './docker-filter.ts'
import { isWindows } from './platform.ts'

const exec = promisify(execFile)

/**
 * What agents leave outside Vecdo's own folder, as the owner asked on 2026-12-10, so that the user sees what takes how
 * much where and whether it can go: what tasks made in Docker, by the labels of the filter, and the caches of tools.
 * Only what loses no work is cleaned, and of Docker only what archived or deleted tasks made, never the user's own.
 */

/** Asks the Docker of this computer, from the engine, outside the guard. `null` when it does not answer. */
export function askDocker(
  socket: string,
  method: string,
  path: string,
  timeoutMs = 60_000,
): Promise<{ status: number; json: unknown } | null> {
  return new Promise((done) => {
    const asking = request(
      { socketPath: socket, method, path, headers: { host: 'docker' }, timeout: timeoutMs },
      (answer) => {
        const parts: Buffer[] = []
        answer.on('data', (part: Buffer) => parts.push(part))
        answer.on('end', () => {
          const text = Buffer.concat(parts).toString('utf8')
          let json: unknown = null
          try {
            json = text ? JSON.parse(text) : null
          } catch {
            // Like the empty answer of a removal.
          }
          done({ status: answer.statusCode ?? 0, json })
        })
      },
    )
    asking.on('timeout', () => asking.destroy())
    asking.on('error', () => done(null))
    asking.end()
  })
}

/** The images of databases, so that a volume that one uses can be named as its data. */
const DATABASES =
  /(^|\/)(postgres|postgis|pgvector|timescaledb|mysql|mariadb|mongo|redis|valkey|clickhouse|cockroach|neo4j|elasticsearch|opensearch|cassandra|couchdb|influxdb|supabase\/postgres|mssql)/i

interface DiskUsage {
  LayersSize?: number
  Images?: DockerImage[] | null
  Containers?: DockerContainer[] | null
  Volumes?: DockerVolume[] | null
  BuildCache?: { Size?: number }[] | null
  ImageUsage?: { TotalSize?: number; Items?: DockerImage[] | null }
  ContainerUsage?: { TotalSize?: number; Items?: DockerContainer[] | null }
  VolumeUsage?: { TotalSize?: number; Items?: DockerVolume[] | null }
  BuildCacheUsage?: { TotalSize?: number }
}
interface DockerImage {
  Id?: string
  Size?: number
  SharedSize?: number
  Labels?: Record<string, string> | null
}
interface DockerContainer {
  Id?: string
  Image?: string
  State?: string
  SizeRw?: number
  Labels?: Record<string, string> | null
  Mounts?: { Type?: string; Name?: string }[] | null
}
interface DockerVolume {
  Name?: string
  Labels?: Record<string, string> | null
  UsageData?: { Size?: number } | null
}

const positive = (size: number | undefined) => (size !== undefined && size > 0 ? size : 0)
const sum = <T>(items: T[], size: (item: T) => number) => items.reduce((all, item) => all + size(item), 0)

/**
 * What Docker takes and what the agents of Vecdo made in it, by task. `workspaces`: all tasks, also archived ones, to tell
 * what still belongs to an open task. `null` when Docker does not run.
 */
export async function measureDocker(
  workspaces: Workspace[],
  socket: string | null = dockerSocket(),
): Promise<DockerStorage | null> {
  if (!socket || !existsSync(socket)) return null
  const answer = await askDocker(socket, 'GET', '/system/df', 120_000)
  if (!answer || answer.status !== 200 || !answer.json) return null
  const usage = answer.json as DiskUsage
  const images = usage.ImageUsage?.Items ?? usage.Images ?? []
  const containers = usage.ContainerUsage?.Items ?? usage.Containers ?? []
  const volumes = usage.VolumeUsage?.Items ?? usage.Volumes ?? []
  const of = (labels: Record<string, string> | null | undefined) => labels?.[TASK_LABEL]
  const imageBytes = (image: DockerImage) => Math.max(0, positive(image.Size) - positive(image.SharedSize))
  const tasks = new Map<string, DockerTaskStorage>()
  const taskOf = (workspaceId: string) => {
    const known = tasks.get(workspaceId)
    if (known) return known
    const workspace = workspaces.find(({ id }) => id === workspaceId)
    const state = !workspace ? 'deleted' : workspace.archivedAt !== null ? 'archived' : 'open'
    const fresh: DockerTaskStorage = {
      ...{ workspaceId, state, containers: 0, containerBytes: 0, images: 0, imageBytes: 0 },
      ...{ volumes: [], running: false },
    }
    tasks.set(workspaceId, fresh)
    return fresh
  }
  // Which database uses which volume, by the image of a container that has it.
  const databaseOf = new Map<string, string>()
  for (const container of containers) {
    if (!DATABASES.test(container.Image ?? '')) continue
    for (const mount of container.Mounts ?? []) {
      if (mount.Type === 'volume' && mount.Name) databaseOf.set(mount.Name, container.Image ?? '')
    }
  }
  for (const container of containers) {
    const id = of(container.Labels)
    if (!id) continue
    const task = taskOf(id)
    task.containers++
    task.containerBytes += positive(container.SizeRw)
    if (container.State === 'running') task.running = true
  }
  for (const image of images) {
    const id = of(image.Labels)
    if (!id) continue
    const task = taskOf(id)
    task.images++
    task.imageBytes += imageBytes(image)
  }
  for (const volume of volumes) {
    const id = of(volume.Labels)
    if (!id || !volume.Name) continue
    const bytes = positive(volume.UsageData?.Size ?? undefined)
    taskOf(id).volumes.push({ name: volume.Name, bytes, database: databaseOf.get(volume.Name) ?? null })
  }
  const ours = <T>(items: T[], labels: (item: T) => Record<string, string> | null | undefined) =>
    items.filter((item) => of(labels(item)))
  return {
    images: usage.ImageUsage?.TotalSize ?? usage.LayersSize ?? sum(images, imageBytes),
    containers: usage.ContainerUsage?.TotalSize ?? sum(containers, ({ SizeRw }) => positive(SizeRw)),
    volumes: usage.VolumeUsage?.TotalSize ?? sum(volumes, ({ UsageData }) => positive(UsageData?.Size)),
    buildCache: usage.BuildCacheUsage?.TotalSize ?? sum(usage.BuildCache ?? [], ({ Size }) => positive(Size)),
    ours: {
      images: sum(
        ours(images, ({ Labels }) => Labels),
        imageBytes,
      ),
      containers: sum(
        ours(containers, ({ Labels }) => Labels),
        ({ SizeRw }) => positive(SizeRw),
      ),
      volumes: sum(
        ours(volumes, ({ Labels }) => Labels),
        ({ UsageData }) => positive(UsageData?.Size),
      ),
    },
    tasks: [...tasks.values()].toSorted((a, b) => taskBytes(b) - taskBytes(a)),
  }
}

/** Everything a task made in Docker, with its volumes. */
export const taskBytes = (task: DockerTaskStorage) =>
  task.containerBytes + task.imageBytes + sum(task.volumes, ({ bytes }) => bytes)

/**
 * Removes what archived or deleted tasks made in Docker: their containers and images, and with `volumes` their volumes,
 * which are data. Never anything of an open task, nor what Vecdo did not make. `workspaceIds`: only those tasks.
 * Returns how many bytes went.
 */
export async function cleanDocker(
  workspaces: Workspace[],
  { volumes = false, workspaceIds }: { volumes?: boolean; workspaceIds?: string[] | undefined } = {},
  socket: string | null = dockerSocket(),
): Promise<number> {
  const measured = await measureDocker(workspaces, socket)
  if (!measured || !socket) return 0
  const chosen = measured.tasks.filter(
    ({ state, workspaceId }) => state !== 'open' && (!workspaceIds || workspaceIds.includes(workspaceId)),
  )
  let freed = 0
  for (const task of chosen) {
    const filters = encodeURIComponent(JSON.stringify({ label: [`${TASK_LABEL}=${task.workspaceId}`] }))
    const listed = async (path: string) => {
      const answer = await askDocker(socket, 'GET', `${path}?all=1&filters=${filters}`)
      return Array.isArray(answer?.json) ? (answer.json as { Id?: string; Name?: string }[]) : []
    }
    let gone = true
    for (const { Id } of await listed('/containers/json')) {
      const removed = Id && (await askDocker(socket, 'DELETE', `/containers/${Id}?force=1`))
      if (!removed || removed.status >= 300) gone = false
    }
    if (gone) freed += task.containerBytes
    let images = true
    for (const { Id } of await listed('/images/json')) {
      // Not forced: an image that a container of someone else uses stays.
      const removed = Id && (await askDocker(socket, 'DELETE', `/images/${encodeURIComponent(Id)}`))
      if (!removed || removed.status >= 300) images = false
    }
    if (images) freed += task.imageBytes
    for (const { Id } of await listed('/networks')) {
      if (Id) await askDocker(socket, 'DELETE', `/networks/${Id}`)
    }
    if (!volumes) continue
    for (const volume of task.volumes) {
      const removed = await askDocker(socket, 'DELETE', `/volumes/${encodeURIComponent(volume.name)}`)
      if (removed && removed.status < 300) freed += volume.bytes
    }
  }
  return freed
}

interface Cache {
  kind: CacheKind
  /** Where it is: the folders that are measured, the first that is there. */
  folders: () => string[]
  safe: boolean
  /** Cleans it, the way of its tool where there is one. */
  clean: (folders: string[]) => Promise<void>
}

const home = () => homedir()
const local = (...parts: string[]) => join(process.env.LOCALAPPDATA ?? join(home(), 'AppData', 'Local'), ...parts)
const library = (...parts: string[]) => join(home(), 'Library', ...parts)
const onMac = process.platform === 'darwin'

/** Removes what is in the folders, but not the folders themselves, which their tools expect. */
const emptied = async (folders: string[]) => {
  for (const folder of folders) {
    for (const name of existsSync(folder) ? readdirSync(folder) : []) {
      rmSync(join(folder, name), { recursive: true, force: true })
    }
  }
}
const run = (command: string, args: string[]) => async () => {
  await exec(command, args, { timeout: 10 * 60_000, shell: isWindows })
}

/** The caches that agents fill most, where their tools keep them on this system. */
const CACHES: Cache[] = [
  {
    kind: 'pnpm',
    folders: () =>
      onMac
        ? [library('pnpm', 'store')]
        : isWindows
          ? [local('pnpm', 'store')]
          : [join(home(), '.local/share/pnpm/store')],
    safe: true,
    // Only the packages that no project uses any more.
    clean: run('pnpm', ['store', 'prune']),
  },
  {
    kind: 'npm',
    folders: () => [isWindows ? local('npm-cache', '_cacache') : join(home(), '.npm', '_cacache')],
    safe: true,
    clean: run('npm', ['cache', 'clean', '--force']),
  },
  {
    kind: 'yarn',
    folders: () => [
      onMac ? library('Caches', 'Yarn') : isWindows ? local('Yarn', 'Cache') : join(home(), '.cache/yarn'),
    ],
    safe: true,
    clean: emptied,
  },
  { kind: 'bun', folders: () => [join(home(), '.bun', 'install', 'cache')], safe: true, clean: emptied },
  {
    kind: 'xcode',
    folders: () => (onMac ? [library('Developer', 'Xcode', 'DerivedData')] : []),
    safe: true,
    clean: emptied,
  },
  {
    kind: 'simulators',
    folders: () => (onMac ? unavailableSimulators() : []),
    safe: true,
    clean: run('xcrun', ['simctl', 'delete', 'unavailable']),
  },
  {
    kind: 'homebrew',
    folders: () => (onMac ? [library('Caches', 'Homebrew')] : [join(home(), '.cache/Homebrew')]),
    safe: true,
    clean: run('brew', ['cleanup', '--prune=all']),
  },
  { kind: 'gradle', folders: () => [join(home(), '.gradle', 'caches')], safe: true, clean: emptied },
  { kind: 'cocoapods', folders: () => (onMac ? [library('Caches', 'CocoaPods')] : []), safe: true, clean: emptied },
  {
    kind: 'playwright',
    folders: () =>
      onMac
        ? [library('Caches', 'ms-playwright')]
        : isWindows
          ? [local('ms-playwright')]
          : [join(home(), '.cache/ms-playwright')],
    // Tests need npx playwright install again, so it is not in Safe to clean.
    safe: false,
    clean: emptied,
  },
]

/** The folders of simulators of iOS versions that are not installed any more, which can never start again. */
function unavailableSimulators(): string[] {
  const devices = library('Developer', 'CoreSimulator', 'Devices')
  if (!existsSync(devices)) return []
  return cachedUnavailable.map((udid) => join(devices, udid)).filter((path) => existsSync(path))
}

/** Asked of simctl when the caches are measured, since it takes a moment. */
let cachedUnavailable: string[] = []

async function findUnavailable(): Promise<void> {
  if (!onMac) return
  const { stdout } = await exec('xcrun', ['simctl', 'list', 'devices', 'unavailable', '-j'], { timeout: 30_000 }).catch(
    () => ({ stdout: '' }),
  )
  try {
    const listed = JSON.parse(stdout)?.devices ?? {}
    cachedUnavailable = Object.values(listed as Record<string, { udid?: string }[]>).flatMap((devices) =>
      devices.flatMap(({ udid }) => (udid ? [udid] : [])),
    )
  } catch {
    cachedUnavailable = []
  }
}

/** Caches smaller than this are not shown. */
const MIN_CACHE = 1_000_000

/** The caches that are on this computer, with their sizes, the biggest first. `size` measures a folder. */
export async function measureCaches(size: (path: string) => Promise<number>): Promise<CacheStorage[]> {
  await findUnavailable()
  const measured = await Promise.all(
    CACHES.map(async ({ kind, folders, safe }) => {
      const there = folders().filter((folder) => existsSync(folder))
      const sizes = await Promise.all(there.map(size))
      return { kind, bytes: sum(sizes, (bytes) => bytes), safe, there: there.length > 0 }
    }),
  )
  // An empty folder of a cache still takes a block on Linux, and a cache this small is not worth a row.
  return measured
    .filter(({ there, bytes }) => there && bytes >= MIN_CACHE)
    .map(({ kind, bytes, safe }) => ({ kind, bytes, safe }))
    .toSorted((a, b) => b.bytes - a.bytes)
}

/** Cleans these caches, or all that are safe. Returns how many bytes went, measured before and after. */
export async function cleanCaches(
  kinds: CacheKind[] | undefined,
  size: (path: string) => Promise<number>,
): Promise<{ freed: number; failed: string[] }> {
  await findUnavailable()
  const chosen = CACHES.filter(({ kind, safe }) => (kinds ? kinds.includes(kind) : safe))
  let freed = 0
  const failed: string[] = []
  for (const cache of chosen) {
    const folders = cache.folders().filter((folder) => existsSync(folder))
    if (folders.length === 0) continue
    const before = sum(await Promise.all(folders.map(size)), (bytes) => bytes)
    try {
      await cache.clean(folders)
    } catch (error) {
      failed.push(`${cache.kind}: ${(error as Error).message.split('\n')[0]}`)
    }
    const after = sum(
      await Promise.all(
        cache
          .folders()
          .filter((folder) => existsSync(folder))
          .map(size),
      ),
      (b) => b,
    )
    freed += Math.max(0, before - after)
  }
  return { freed, failed }
}
