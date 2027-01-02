import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { Backups, type KeepLimits } from '../src/backups.ts'
import { startEngine } from '../src/engine.ts'
import { envFilesIn } from '../src/env-files.ts'
import { Store } from '../src/store.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  notOnWindowsYet,
  temporaryFolder,
  temporaryRepository,
  textOf,
} from './helpers.ts'

// An env file, like `.env`, is in no commit and in no copy of the files: Vecdo keeps it before a turn, whatever writes
// over it, and says so only when it changed.

vi.setConfig({ testTimeout: 60_000 })

const FORMER = 'TOKEN=former-value-of-the-user\n'

/** An engine whose agent runs "do <command>" once Vecdo let it, and "edit <command>" without a word, like its own tools. */
async function setup(limits: Partial<KeepLimits> = {}, ignored = '.env*\nnode_modules\n') {
  const dataDir = join(temporaryFolder(), 'data')
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run: (input) => {
      const [, how, command = ''] = /(?:^|\n\n)(do|edit) (.*)$/s.exec(input.text) ?? []
      if (!how) return echo.run(input)
      return {
        stop() {},
        events: (async function* (): AsyncGenerator<AgentEvent> {
          const permission = how === 'do' ? await input.permit(command) : { allowed: true as const }
          if (permission.allowed) spawnSync('/bin/sh', ['-c', command], { cwd: input.cwd })
          yield { type: 'text.delta', text: permission.allowed ? 'ran' : 'refused' }
          yield { type: 'turn.finished' }
        })(),
      }
    },
  }
  const start = async () => {
    const engine = await startEngine(
      dataDir,
      { echo: agent, claude: agent, codex: agent, antigravity: agent },
      { secrets: memorySecrets(), guard: (command) => command, keeping: { limits } },
    )
    onTestFinished(() => engine.close())
    return { engine, client: await connect(engine) }
  }
  const { engine, client } = await start()
  const accountId = await addAccount(client, 'echo')
  const repository = realpathSync(temporaryRepository())
  writeFileSync(join(repository, '.gitignore'), ignored)
  execFileSync('git', ['-C', repository, 'add', '-A'])
  execFileSync('git', ['-C', repository, 'commit', '--quiet', '-m', 'Ignore'])
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  const workspace = await client.request('workspace.create', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Test' },
  })
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Test' })
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string) => {
    const from = events.length
    await client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'echo', text })
    await ended(events, ++turns)
    const said = events.slice(from).map(({ event }) => event)
    return {
      text: textOf(events.slice(from)),
      kept: said.flatMap((event) => (event.type === 'backup' ? [event] : [])),
      notices: said.flatMap((event) => (event.type === 'notice' ? [event.text] : [])),
      order: said.map(({ type }) => type),
    }
  }
  const held = () => {
    const folder = join(dataDir, 'backups', 'kept')
    return existsSync(folder) ? readdirSync(folder) : []
  }
  const path = realpathSync(workspace.path)
  const backups = () => client.request('backup.list', {})
  return { engine, client, start, accountId, dataDir, project, repository, path, chat, events, say, held, backups }
}

notOnWindowsYet('an env file that a command writes over is kept first, unasked, and Undo brings it back', async () => {
  const { client, say, path, backups, events, held } = await setup()
  writeFileSync(join(path, '.env'), FORMER)
  chmodSync(join(path, '.env'), 0o600)
  const said = await say('do echo TOKEN=other > .env')
  expect(said.text).toBe('ran')
  expect(said.kept).toMatchObject([{ what: 'File .env', detail: '', asked: false, kind: 'env' }])
  // Before the end of the turn, which is the last that a chat has of it.
  expect(said.order.at(-1)).toBe('turn.finished')
  expect(await client.request('decision.list', {})).toEqual([])
  expect(await backups()).toMatchObject([{ kind: 'files', status: 'kept', where: path }])
  // What is in it is said nowhere.
  expect(JSON.stringify([events, await backups()])).not.toContain('former-value')

  await client.request('backup.undo', { id: said.kept[0]?.id ?? '' })
  expect(readFileSync(join(path, '.env'), 'utf8')).toBe(FORMER)
  // What the Undo wrote over is kept too.
  expect(held()).toHaveLength(1)
})

notOnWindowsYet('whatever writes it: a tool of the agent, a script, rm, and one deep in the project', async () => {
  const { say, path } = await setup()
  mkdirSync(join(path, 'apps', 'web'), { recursive: true })
  writeFileSync(join(path, 'apps', 'web', '.env.local'), FORMER)
  writeFileSync(join(path, '.env'), FORMER)
  // Its own tool, of which the engine hears nothing before.
  const edited = await say('edit echo A=1 > apps/web/.env.local')
  expect(edited.kept).toMatchObject([{ what: 'File .env.local', detail: 'apps/web', kind: 'env' }])
  // A name that no reader of commands finds.
  expect((await say('edit n=nv; echo A=1 >> ".e$n"')).kept).toMatchObject([{ what: 'File .env' }])
  expect((await say('edit rm .env')).kept).toMatchObject([{ what: 'File .env' }])
})

notOnWindowsYet('what a message changes that comes in the moment in which the turn ends is kept too', async () => {
  const { client, say, path, chat, accountId, backups } = await setup()
  writeFileSync(join(path, '.env'), FORMER)
  const { settleEnv } = Backups.prototype
  const settles = vi.spyOn(Backups.prototype, 'settleEnv').mockImplementationOnce(async function (this: Backups, id) {
    const own = { id: randomUUID(), chatId: chat.id, accountId, model: 'echo' }
    await client.request('turn.start', { ...own, text: 'edit echo TOKEN=other > .env' })
    return settleEnv.call(this, id)
  })
  onTestFinished(() => settles.mockRestore())
  const said = await say('Look at it')
  expect(readFileSync(join(path, '.env'), 'utf8')).toBe('TOKEN=other\n')
  expect(said.kept).toMatchObject([{ what: 'File .env', kind: 'env' }])
  expect(said.order.at(-1)).toBe('turn.finished')
  expect(await backups()).toMatchObject([{ kind: 'files', status: 'kept', where: path }])
})

notOnWindowsYet('what did not change leaves nothing: no line, no backup and no copy', async () => {
  const { say, path, backups, held } = await setup()
  writeFileSync(join(path, '.env'), FORMER)
  for (const text of ['hello', 'do cat README.md', `edit printf '${FORMER.trim()}\\n' > .env`, 'edit touch .env']) {
    expect((await say(text)).kept).toEqual([])
  }
  // One that the agent makes itself takes nothing of the user.
  expect((await say('edit echo A=1 > .env.test')).kept).toEqual([])
  expect(await backups()).toEqual([])
  expect(held()).toEqual([])
})

notOnWindowsYet('a file that cannot be kept holds nothing up, and the chat says why once it changed', async () => {
  const { say, path, backups, held } = await setup({ each: 5 })
  writeFileSync(join(path, '.env'), FORMER)
  expect((await say('hello')).notices).toEqual([])
  const said = await say('do echo A=1 > .env')
  expect(said.text).toBe('ran')
  expect(said.kept).toEqual([])
  expect(said.notices.join('\n')).toMatch(/\.env changed, and Vecdo kept nothing of it first, because it is bigger/)
  expect(await backups()).toEqual([])
  expect(held()).toEqual([])
})

notOnWindowsYet('an engine that stopped in the middle of a turn finds what changed when it starts again', async () => {
  const { engine, start, say, path, dataDir, project, chat, held } = await setup()
  writeFileSync(join(path, '.env'), FORMER)
  await say('edit echo A=1 > .env')
  await engine.close()
  // As such an engine left it: still made, for a turn that never told what became of it.
  const store = new Store(join(dataDir, 'data.db'))
  const [row] = store.keptRows()
  if (!row) throw new Error('Nothing was kept')
  const [turn] = store.listTurns(store.getChat(chat.id).workspaceId)
  store.saveKept({ ...row, status: 'making', items: { ...(row.items as object), turnId: turn?.id } })
  store.close()
  const { client } = await start()
  await vi.waitFor(async () => {
    expect(await client.request('backup.list', {})).toMatchObject([
      { id: row.id, status: 'kept', projectId: project.id },
    ])
  })
  expect(held()).toEqual([row.id])
  await client.request('backup.undo', { id: row.id })
  expect(readFileSync(join(path, '.env'), 'utf8')).toBe(FORMER)
})

notOnWindowsYet('only env files, by where they really are, and never one outside the project', async () => {
  const { say, path, repository, backups, held } = await setup()
  for (const name of ['.env', '.env.local', '.env.example', '.environment', 'x.env'])
    writeFileSync(join(path, name), 'A')
  mkdirSync(join(path, 'node_modules', 'x'), { recursive: true })
  writeFileSync(join(path, 'node_modules', 'x', '.env'), 'A')
  expect((await envFilesIn([path])).map(({ path }) => path).sort()).toEqual(
    ['.env', '.env.local'].map((name) => join(path, name)),
  )
  // A link is the file that it leads to: the one of the user's checkout is kept, once.
  writeFileSync(join(repository, '.env'), FORMER)
  rmSync(join(path, '.env'))
  symlinkSync(join(repository, '.env'), join(path, '.env'))
  expect((await envFilesIn([path, repository])).map(({ path }) => path)).toContain(join(repository, '.env'))
  expect((await say('edit echo A=1 > .env')).kept).toMatchObject([{ what: 'File .env' }])
  expect(await backups()).toMatchObject([{ where: repository }])
  // One that an agent leads to a file elsewhere, like a key, is never copied: the engine reads as the user.
  const elsewhere = join(realpathSync(temporaryFolder()), 'id_ed25519')
  writeFileSync(elsewhere, 'KEY')
  rmSync(join(path, '.env'))
  symlinkSync(elsewhere, join(path, '.env'))
  const before = held()
  const said = await say('edit echo B > .env')
  expect(said.kept).toEqual([])
  expect(said.notices.join('\n')).toContain('in no folder of this project')
  expect(held()).toEqual(before)
})

notOnWindowsYet("without the data guard also the env file of the user's own checkout is kept", async () => {
  const { client, say, project, repository, backups } = await setup()
  writeFileSync(join(repository, '.env'), FORMER)
  await client.request('project.access', { id: project.id, access: 'full' })
  const said = await say(`edit echo A=1 > '${repository}/.env'`)
  expect(said.kept).toMatchObject([{ what: 'File .env', kind: 'env' }])
  expect(await backups()).toMatchObject([{ where: repository }])
  await client.request('backup.undo', { id: said.kept[0]?.id ?? '' })
  expect(readFileSync(join(repository, '.env'), 'utf8')).toBe(FORMER)
})
