import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Workspace } from '@vecdo/protocol'
import { expect, onTestFinished, type TestContext } from 'vitest'
import { Backups } from '../src/backups.ts'
import { CleanUp } from '../src/clean-up.ts'
import { type ComputerEyes, computerEyes, type Running } from '../src/computer-look.ts'
import { keepData } from '../src/guard.ts'
import { type SeenContainer, said } from '../src/local-look.ts'
import { systemProgram } from '../src/platform.ts'
import { StorageOfData } from '../src/storage.ts'
import { Store } from '../src/store.ts'
import { Terminals } from '../src/terminals.ts'
import { Workspaces } from '../src/workspaces.ts'
import { temporaryFolder, temporaryRepository } from './helpers.ts'
import { pretendEyes, program, running } from './pretend-computer.ts'

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' })
    .toString()
    .trim()

/** Writes a file, with the folders that it is in. */
export const write = (path: string, text: string | Buffer) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/**
 * Cleaning up with the real store, git and folders, and with what the computer says made up. `real`: it says itself which
 * programs run where, and the terminals of Vecdo are real shells. `lookMs`: how long a look at one task may take, and `finishedMs`: after how long one that nobody used goes by itself.
 * `unusedMs`: after how long one that is not finished counts as unused.
 */
export function setup({
  running: first = [] as Running[],
  real = false,
  lookMs = 60_000,
  finishedMs = 86_400_000,
  unusedMs = 86_400_000,
} = {}) {
  const dataDir = join(temporaryFolder(), 'data')
  mkdirSync(dataDir)
  keepData(dataDir)
  const store = new Store(join(dataDir, 'data.db'))
  onTestFinished(() => store.close())
  const backups = new Backups(join(dataDir, 'backups'))
  const workspaces = new Workspaces(store, backups, join(dataDir, 'workspaces'), join(dataDir, 'folders'), dataDir)
  /** What runs on this computer, and the terminals of Vecdo in which something runs. The tests change it. */
  const here = {
    programs: [program(1, 0, '/sbin/launchd', { own: false }), ...first] as Running[],
    placed: true,
    containers: [] as SeenContainer[] | null,
    mounts: [] as string[] | null,
    shells: [] as number[],
    busy: false,
    frees: (_: string): number | null => null,
    /** What is open in each task, so that it is not done (task-states.ts). */
    open: null as string | null,
  }
  const terminals = new Terminals(store, { shell: ['/bin/sh'] })
  onTestFinished(() => terminals.closeAll())
  // As the engine does it: the shells of a task end before its folders go.
  workspaces.useLeaving(
    ({ id }) => terminals.closeTask(id),
    () => {},
    () => () => {},
  )
  const storage = new StorageOfData(dataDir, store, workspaces, {
    terminalRuns: async (id) => (real ? terminals.busyTask(id) : here.busy),
    open: () => here.open,
    removed: (id): ReturnType<CleanUp['goes']> => cleanUp.goes(id),
    ...{ finishedMs, unusedMs, lookMs },
  })
  const pretended: ComputerEyes = pretendEyes({
    system: 'linux',
    programs: async () => {
      const seen = await running(here.programs)()
      return seen && { ...seen, placed: here.placed }
    },
  })
  const cleanUp: CleanUp = new CleanUp({
    ...{ store, workspaces, storage, folder: join(dataDir, 'workspaces'), lookMs },
    eyes: real ? computerEyes() : pretended,
    docker: async () => here.containers,
    shells: (id) => (real ? terminals.shellsOf(id) : here.shells),
    open: () => here.open,
    ...(real ? {} : { mounts: async () => here.mounts, frees: async (folder: string) => here.frees(folder) }),
  })
  const account = store.addAccount({ id: randomUUID(), family: 'echo', label: 'echo', home: null })

  const addProject = async (name = 'shop') => {
    const repository = join(temporaryFolder(), name)
    mkdirSync(repository)
    temporaryRepository(repository)
    writeFileSync(join(repository, '.gitignore'), 'node_modules/\ndist/\n.env\n.context/\n')
    git(repository, 'add', '-A')
    git(repository, 'commit', '--quiet', '-m', 'Ignore')
    return workspaces.addProject({ id: randomUUID(), path: repository })
  }
  /** The user or its agent did something in a chat, and it ended so. */
  const turn = (
    chatId: string,
    end: 'turn.finished' | 'turn.failed' | 'turn.paused' | null = 'turn.finished',
    text = '',
  ) => {
    const started = store.startTurn({ id: randomUUID(), chatId, accountId: account.id, model: 'any', text: 'Do it' })
    if (text) store.append(started, { type: 'text.delta', text })
    if (end === 'turn.finished') store.append(started, { type: 'turn.finished' })
    if (end === 'turn.failed') store.append(started, { type: 'turn.failed', reason: 'invalid', message: 'It broke' })
    if (end === 'turn.paused') store.pauseTurn(started, 'user', false)
    return started
  }
  const make = async (projectId: string, name: string) => {
    const workspace = await workspaces.create({ id: randomUUID(), projectId, name })
    const chat = store.createChat({ id: randomUUID(), workspaceId: workspace.id, title: name })
    return { workspace, chat }
  }
  /** Commits a file in the folder of a task, and brings all of its branch into the main branch, as a squash merge does. */
  const merged = ({ path, projectId, branch }: Workspace, file: string) => {
    write(join(path, file), `${file} of ${branch}\n`)
    git(path, 'add', '-A')
    git(path, 'commit', '--quiet', '-m', file)
    const repository = store.getProject(projectId).path
    git(repository, 'merge', '--quiet', '--squash', branch)
    git(repository, 'commit', '--quiet', '-m', `${branch}: ${file}`)
  }
  /** A task whose work is all in the main branch, and whose agent is done. */
  const finished = async (name: string, projectId: string) => {
    const made = await make(projectId, name)
    turn(made.chat.id)
    merged(made.workspace, `${made.workspace.branch.split('/').at(-1)}.txt`)
    return made
  }
  const gone = ({ id, path }: Workspace) => store.getWorkspace(id).archivedAt !== null && !existsSync(path)
  const there = ({ id, path }: Workspace) => store.getWorkspace(id).archivedAt === null && existsSync(path)
  /** Why a task that is named does not come on a card, `null` when it does. */
  const why = async ({ id }: Workspace) => {
    const { items, stays } = await cleanUp.find([id])
    return items.length > 0 ? null : (stays[0]?.why ?? 'nothing is said')
  }
  return {
    ...{ dataDir, store, workspaces, storage, cleanUp, here, account, terminals },
    ...{ addProject, make, turn, merged, finished, gone, there, why },
  }
}

/** A container of Docker as Vecdo sees it. */
export const container = (more: Partial<SeenContainer>): SeenContainer => ({
  ...{ id: 'c'.repeat(64), name: 'shop-db-1', image: 'postgres', running: true, madeAt: null, ports: [], task: null },
  ...{ project: null, folder: null, compose: null, mounts: [] },
  ...more,
})

/** Whether macOS refuses this in a sandbox, like the data guard of a task. The CI, where all tests run, has none. */
export const needs = async ({ skip }: TestContext, what: string, program: string, args: string[]) => {
  if (process.platform !== 'darwin') return
  const refused = await said(systemProgram(program), args).then(
    () => false,
    () => true,
  )
  if (process.env.CI) expect(refused, `the CI starts ${program}`).toBe(false)
  skip(refused, `A sandbox around this test refuses ${what}: it says something only outside of one, like in the CI`)
}
