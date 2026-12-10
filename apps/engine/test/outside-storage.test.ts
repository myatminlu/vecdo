import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Workspace } from '@vecdo/protocol'
import { test as anyTest, expect, onTestFinished } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { TASK_LABEL } from '../src/docker-filter.ts'
import { startEngine } from '../src/engine.ts'
import { cleanCaches, cleanDocker, measureCaches, measureDocker } from '../src/outside-storage.ts'
import { sizeOf } from '../src/storage.ts'
import { connect, temporaryFolder } from './helpers.ts'

// What agents leave outside Vecdo's folder: in Docker, by the labels of the filter, and in the caches of tools.

// A Docker of the tests is a unix socket in /tmp, and the caches are found by HOME, which Windows has neither of.
const test = anyTest.skipIf(process.platform === 'win32')

const OPEN = 'aaaaaaaa-0000-4000-8000-000000000001'
const ARCHIVED = 'bbbbbbbb-0000-4000-8000-000000000002'
const DELETED = 'cccccccc-0000-4000-8000-000000000003'
const label = (id: string) => ({ [TASK_LABEL]: id, 'vecdo.project': 'p' })
const workspace = (id: string, archived: boolean) => ({ id, archivedAt: archived ? 1 : null }) as unknown as Workspace
const workspaces = [workspace(OPEN, false), workspace(ARCHIVED, true)]

/** What Docker says about its disk, as docker 29 answers /system/df. */
const usage = {
  ImageUsage: {
    TotalSize: 24_000,
    Items: [
      { Id: 'sha256:img-archived', Size: 1_900, SharedSize: 100, Labels: label(ARCHIVED) },
      { Id: 'sha256:img-user', Size: 5_000, SharedSize: 0, Labels: {} },
    ],
  },
  ContainerUsage: {
    TotalSize: 400,
    Items: [
      {
        Id: 'c-open',
        Image: 'postgres:17',
        State: 'running',
        SizeRw: 50,
        Labels: label(OPEN),
        Mounts: [{ Type: 'volume', Name: 'seed_pgdata' }],
      },
      { Id: 'c-archived', Image: 'node:26', State: 'exited', SizeRw: 120, Labels: label(ARCHIVED), Mounts: [] },
      {
        Id: 'c-deleted',
        Image: 'redis:7',
        State: 'exited',
        SizeRw: 30,
        Labels: label(DELETED),
        Mounts: [{ Type: 'volume', Name: 'old_cache' }],
      },
      {
        Id: 'c-user',
        Image: 'postgres:16',
        State: 'running',
        SizeRw: 200,
        Labels: {},
        Mounts: [{ Type: 'volume', Name: 'mine' }],
      },
    ],
  },
  VolumeUsage: {
    TotalSize: 4_200,
    Items: [
      { Name: 'seed_pgdata', Labels: label(OPEN), UsageData: { Size: 820 } },
      { Name: 'login_pgdata', Labels: label(ARCHIVED), UsageData: { Size: 1_400 } },
      { Name: 'old_cache', Labels: label(DELETED), UsageData: { Size: 60 } },
      { Name: 'mine', Labels: null, UsageData: { Size: 1_900 } },
    ],
  },
  BuildCacheUsage: { TotalSize: 9_700 },
}

/** A Docker that answers /system/df and the lists, and keeps what it was asked to remove. */
async function fakeDocker(answer: object = usage) {
  const dir = mkdtempSync('/tmp/vs-')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const socket = join(dir, 'docker.sock')
  const removed: string[] = []
  const server = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? '/', 'http://d')
    const reply = (status: number, json: unknown) => {
      outgoing.writeHead(status, { 'Content-Type': 'application/json' })
      outgoing.end(JSON.stringify(json))
    }
    if (incoming.method === 'DELETE') {
      removed.push(url.pathname)
      return reply(200, [])
    }
    if (url.pathname === '/system/df') return reply(200, answer)
    const task = /vecdo\.task=([\w-]+)/.exec(decodeURIComponent(url.search))?.[1] ?? ''
    const containers = usage.ContainerUsage.Items.filter(
      ({ Labels }) => (Labels as Record<string, string>)[TASK_LABEL] === task,
    )
    if (url.pathname === '/containers/json')
      return reply(
        200,
        containers.map(({ Id }) => ({ Id })),
      )
    const images = usage.ImageUsage.Items.filter(
      ({ Labels }) => (Labels as Record<string, string>)[TASK_LABEL] === task,
    )
    if (url.pathname === '/images/json')
      return reply(
        200,
        images.map(({ Id }) => ({ Id })),
      )
    if (url.pathname === '/networks') return reply(200, task ? [{ Id: `net-${task.slice(0, 4)}` }] : [])
    reply(404, { message: 'no' })
  })
  await new Promise<void>((done) => server.listen(socket, done))
  onTestFinished(() => void server.close())
  return { socket, removed }
}

test('Docker is measured by task from the labels, with Vecdo’s part and the databases that use volumes', async () => {
  const { socket } = await fakeDocker()
  const docker = await measureDocker(workspaces, socket)
  expect(docker).toMatchObject({ images: 24_000, containers: 400, volumes: 4_200, buildCache: 9_700 })
  expect(docker?.ours).toEqual({ images: 1_800, containers: 200, volumes: 2_280 })
  expect(docker?.tasks).toEqual([
    {
      ...{ workspaceId: ARCHIVED, state: 'archived', containers: 1, containerBytes: 120, images: 1, imageBytes: 1_800 },
      ...{ volumes: [{ name: 'login_pgdata', bytes: 1_400, database: null }], running: false },
    },
    {
      ...{ workspaceId: OPEN, state: 'open', containers: 1, containerBytes: 50, images: 0, imageBytes: 0 },
      ...{ volumes: [{ name: 'seed_pgdata', bytes: 820, database: 'postgres:17' }], running: true },
    },
    {
      ...{ workspaceId: DELETED, state: 'deleted', containers: 1, containerBytes: 30, images: 0, imageBytes: 0 },
      ...{ volumes: [{ name: 'old_cache', bytes: 60, database: 'redis:7' }], running: false },
    },
  ])
  // Older versions of Docker answer with the lists alone.
  const { socket: older } = await fakeDocker({
    LayersSize: 7_000,
    Images: usage.ImageUsage.Items,
    Containers: usage.ContainerUsage.Items,
    Volumes: usage.VolumeUsage.Items,
    BuildCache: [{ Size: 300 }, { Size: 200 }],
  })
  expect(await measureDocker(workspaces, older)).toMatchObject({
    images: 7_000,
    containers: 400,
    volumes: 4_180,
    buildCache: 500,
  })
  expect(await measureDocker(workspaces, '/tmp/no-such-docker.sock')).toBeNull()
})

test('only what archived and deleted tasks made goes, never of an open task or the user, and volumes only when asked', async () => {
  const { socket, removed } = await fakeDocker()
  const freed = await cleanDocker(workspaces, {}, socket)
  expect(removed.toSorted()).toEqual(
    [
      '/containers/c-archived',
      '/containers/c-deleted',
      `/images/${encodeURIComponent('sha256:img-archived')}`,
      `/networks/net-${ARCHIVED.slice(0, 4)}`,
      `/networks/net-${DELETED.slice(0, 4)}`,
    ].toSorted(),
  )
  expect(freed).toBe(120 + 1_800 + 30)
  removed.length = 0
  const withData = await cleanDocker(workspaces, { volumes: true, workspaceIds: [ARCHIVED, OPEN] }, socket)
  expect(removed).toContain('/volumes/login_pgdata')
  expect(removed.some((path) => /c-open|seed_pgdata|mine|c-user|img-user|old_cache/.test(path))).toBe(false)
  expect(withData).toBe(120 + 1_800 + 1_400)
})

test('the caches of tools are measured where they are, and cleaned the way that keeps what comes back by itself', async () => {
  const home = mkdtempSync('/tmp/vh-')
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const before = process.env.HOME
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = before
  })
  expect(homedir()).toBe(home)
  const mac = process.platform === 'darwin'
  const yarn = mac ? join(home, 'Library/Caches/Yarn') : join(home, '.cache/yarn')
  const playwright = mac ? join(home, 'Library/Caches/ms-playwright') : join(home, '.cache/ms-playwright')
  const gradle = join(home, '.gradle/caches')
  for (const [folder, kilobytes] of [
    [yarn, 4_000],
    [playwright, 3_000],
    [gradle, 2_000],
  ] as const) {
    mkdirSync(join(folder, 'v1'), { recursive: true })
    writeFileSync(join(folder, 'v1', 'blob'), Buffer.alloc(kilobytes * 1024, 1))
  }
  const caches = await measureCaches(sizeOf)
  expect(caches.map(({ kind, safe }) => [kind, safe])).toEqual([
    ['yarn', true],
    ['playwright', false],
    ['gradle', true],
  ])
  // All that are safe: not the browsers of Playwright, which tests need to install again.
  const { freed, failed } = await cleanCaches(['yarn', 'gradle'], sizeOf)
  expect(failed).toEqual([])
  expect(freed).toBeGreaterThanOrEqual(5_000 * 1024)
  expect((await measureCaches(sizeOf)).map(({ kind }) => kind)).toEqual(['playwright'])
})

test('Clean all of Safe to clean never takes volumes, and volumes go only for the tasks named', async () => {
  const { socket, removed } = await fakeDocker()
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    {
      outside: { docker: () => socket, caches: false },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  // None of the tasks of this Docker is in this engine, so they count as deleted.
  const storage = await client.request('storage.get', {})
  expect(storage.docker?.tasks.map(({ state }) => state)).toEqual(['deleted', 'deleted', 'deleted'])
  expect(storage.caches).toEqual([])
  await client.request('storage.clean', { what: 'safe' })
  expect(removed.some((path) => path.startsWith('/volumes/'))).toBe(false)
  expect(removed).toContain('/containers/c-open')
  removed.length = 0
  expect(await client.request('storage.clean', { what: 'volumes' })).toEqual({ freed: 0 })
  expect(removed).toEqual([])
  await client.request('storage.clean', { what: 'volumes', workspaceIds: [DELETED] })
  expect(removed.filter((path) => path.startsWith('/volumes/'))).toEqual(['/volumes/old_cache'])
})
