import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { type ChatEvent, FULL_ACCESS, PERMISSION, trashChosen, trashOnly } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter, TurnInput } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { Store } from '../src/store.ts'
import { hostTrash, trashRefusal } from '../src/trash.ts'
import {
  addAccount,
  collect,
  connect,
  ended,
  memorySecrets,
  notOnWindowsYet,
  temporaryFolder,
  textOf,
} from './helpers.ts'

// "This computer", as the owner asked on 2026-12-10: chats without a folder and without git, about anything and about
// this computer itself, like why its disk is full. Its agents look first, and deleting is asked every time.

/**
 * An engine with the echo agent, which also writes a report and a package.json with a failing check into its folder
 * when it is told "write", so that checks and a review would have something to do. Things go to a Trash of the test,
 * or to none, as on Windows, with `missing`.
 */
async function setup(missing?: string) {
  const data = join(temporaryFolder(), 'data')
  const home = realpathSync(temporaryFolder())
  const inputs: TurnInput[] = []
  const echo = echoAdapter({ delayMs: 0 })
  const agent: AgentAdapter = {
    ...echo,
    run(input) {
      inputs.push(input)
      if (input.text.endsWith('write')) {
        writeFileSync(join(input.cwd, 'report.md'), '# What takes space\n')
        writeFileSync(join(input.cwd, 'package.json'), JSON.stringify({ scripts: { check: 'exit 1' } }))
        writeFileSync(
          join(input.cwd, '.context/task/learned.md'),
          '- Docker volumes hold the databases of 6 projects.\n',
        )
      }
      return echo.run(input)
    },
  }
  const trashed: string[] = []
  const engine = await startEngine(
    data,
    { echo: agent, claude: agent, codex: agent, antigravity: agent },
    {
      secrets: memorySecrets(),
      guard: (command: string[]) => command,
      trash: {
        home,
        move: async (paths) => {
          trashed.push(...paths)
          return []
        },
        ...(missing ? { missing } : {}),
      },
    },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const accountId = await addAccount(client, 'echo', 'Echo Work')
  await client.request('account.check', { id: accountId })
  const computer = await client.request('project.computer', { id: randomUUID() })
  /** A chat of This computer, and a way to talk in it. */
  const chat = async (name: string) => {
    const workspace = await client.request('workspace.create', { id: randomUUID(), projectId: computer.id, name })
    const made = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: name })
    const events = await collect(client, made.id)
    /** Says something and waits for the answer. `answer`: what the user answers when the agent asks. */
    const say = async (text: string, answer?: string) => {
      const from = events.length
      const turns = events.filter(({ event }) => event.type === 'turn.started').length
      await client.request('turn.start', { id: randomUUID(), chatId: made.id, accountId, model: 'echo', text })
      const asked = answer ? await answerIn(made.id, answer) : null
      await ended(events, turns + 1)
      return { text: textOf(events.slice(from)), asked, events: events.slice(from) }
    }
    return { workspace, chat: made, events, say, client }
  }
  const answerIn = async (chatId: string, answer: string) => {
    const asked = await vi.waitFor(
      async () => {
        const decision = (await client.request('decision.list', { status: 'waiting' })).find((d) => d.chatId === chatId)
        if (!decision) throw new Error('Nothing asked yet')
        return decision
      },
      { timeout: 20_000, interval: 50 },
    )
    await client.request('decision.answer', { id: asked.id, answer })
    return asked
  }
  return { client, data, home, computer, chat, inputs, trashed }
}

const tool = (name: string, args: object = {}) => `tool ${name} ${JSON.stringify(args)}`
const isType = (type: string) => (record: ChatEvent) => record.event.type === type

test('This computer is made once, in a folder of Vecdo, which is no folder to add', async () => {
  const { client, data, computer } = await setup()
  expect(computer).toMatchObject({ name: 'This computer', git: false, branch: null, computer: true, access: 'guarded' })
  expect(computer.path).toBe(join(realpathSync(data), 'computer'))
  expect(existsSync(computer.path)).toBe(true)
  expect(await client.request('project.computer', { id: randomUUID() })).toMatchObject({ id: computer.id })
  const other = await client.request('project.add', { id: randomUUID(), path: temporaryFolder() })
  expect(other.computer).toBe(false)
  expect((await client.request('project.list', {})).map(({ id, computer: is }) => [id, is])).toEqual([
    [computer.id, true],
    [other.id, false],
  ])
  // Its folder is Vecdo's: added as a folder, it is This computer still.
  expect(await client.request('project.add', { id: randomUUID(), path: computer.path })).toMatchObject({
    id: computer.id,
    computer: true,
  })
  await expect(client.request('project.connectGit', { id: computer.id })).rejects.toThrow('gets no git')
  // Removed from Vecdo, it comes back without its chats.
  await client.request('project.remove', { id: computer.id })
  expect(await client.request('project.computer', { id: randomUUID() })).toMatchObject({ id: computer.id })
})

test('the Everyday of automations without code is This computer now, with its id and its tasks', async () => {
  const data = join(temporaryFolder(), 'data')
  mkdirSync(join(data, 'everyday'), { recursive: true })
  const before = new Store(join(data, 'data.db'))
  const everyday = before.addProject({
    ...{ id: randomUUID(), name: 'Everyday', path: join(realpathSync(data), 'everyday') },
    ...{ git: false, branch: null },
  })
  before.close()
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    data,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command: string[]) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  expect(await client.request('project.list', {})).toEqual([
    expect.objectContaining({ id: everyday.id, name: 'This computer', computer: true }),
  ])
  expect(await client.request('project.computer', { id: randomUUID() })).toMatchObject({ id: everyday.id })
})

test('a chat of This computer works in a folder of its own, about this computer, without checks and reviews', async () => {
  const { client, computer, chat, inputs } = await setup()
  const disk = await chat('Free up disk space')
  expect(disk.workspace.copy).toBe(true)
  const { events } = await disk.say('Find what takes the space and write')
  const [input] = inputs
  expect(input?.cwd).toBe(disk.workspace.path)
  expect(input?.instructions).toContain('# This computer')
  expect(input?.instructions).toContain(`Their home folder is ${homedir()}`)
  expect(input?.instructions).toContain(`Your own folder, ${disk.workspace.path}`)
  expect(input?.instructions).toContain('move_to_trash')
  expect(input?.instructions).toContain('# Show it in Vecdo')
  expect(input?.instructions).not.toContain('# A folder without git')
  expect(input?.instructions).not.toContain('separate git worktree')
  // What it wrote, a report and a package.json, is neither checked nor reviewed.
  expect(events.filter(isType('check.started'))).toEqual([])
  expect(events.filter(isType('review.started'))).toEqual([])
  expect(existsSync(join(disk.workspace.path, 'report.md'))).toBe(true)
  // What it learned is about this computer, for its next chats.
  expect(events.filter(isType('notice')).map(({ event }) => event.type === 'notice' && event.text)).toContain(
    'Remembered one thing for This computer:\n- Docker volumes hold the databases of 6 projects.',
  )
  // Its files stay in its folder: there is no folder of the user to put them into.
  await expect(client.request('workspace.apply', { id: disk.workspace.id })).rejects.toThrow('nothing to put in')
  expect(readdirSync(computer.path)).toEqual([])
})

test('deleting outside its own folder is asked, also with Full access, and inside it not', async () => {
  const { client, computer, chat } = await setup()
  const disk = await chat('Free up disk space')
  const inside = await disk.say(`run rm -rf ${join(disk.workspace.path, 'measure.sh')}`)
  expect(inside.text).toContain('I would run it now')
  // The echo agent only asks: nothing of the user's is deleted here.
  const outside = await disk.say('run rm -rf ~/Library/Caches/vecdo-test — A cache', PERMISSION.no)
  expect(outside.asked).toMatchObject({ category: 'data', title: 'Delete files?', about: 'A cache' })
  await client.request('project.access', { id: computer.id, access: 'full' })
  const docker = await disk.say('run docker builder prune --all --force', PERMISSION.once)
  expect(docker.asked).toMatchObject({ category: 'data', title: 'Delete Docker data?' })
  expect(docker.text).toContain('I would run it now')
})

test('what goes without a question first in a line does not let deleting after it pass', async () => {
  const { client, computer, chat } = await setup()
  await client.request('project.access', { id: computer.id, access: 'full' })
  const disk = await chat('Free up disk space')
  const line = 'npm publish && rm -rf ~/Library/Caches/vecdo-test'
  const refused = await disk.say(`run ${line} — A cache`, PERMISSION.no)
  expect(refused.asked).toMatchObject({ category: 'data', title: 'Delete files?', about: 'A cache', also: [] })
  expect(refused.text).toContain('The user did not allow this.')
  // Without Full access the publish is asked too, in the same question.
  await client.request('project.access', { id: computer.id, access: 'guarded' })
  const both = await disk.say(`run ${line}`, PERMISSION.no)
  expect(both.asked).toMatchObject({
    ...{ category: 'data', title: 'Delete files?' },
    also: [{ category: 'publish', title: 'Publish a package?' }],
  })
})

test('with Full access, a command outside the data guard is still asked when it deletes data', async () => {
  const { client, computer, chat, data } = await setup()
  await client.request('project.access', { id: computer.id, access: 'full' })
  const disk = await chat('Free up disk space')
  const marker = join(data, 'ran')
  const why = 'The volumes of old projects'
  const refused = await disk.say(
    tool('run_outside_guard', { command: `docker volume prune -f; touch ${marker}`, why }),
    PERMISSION.no,
  )
  expect(refused.asked).toMatchObject({ category: 'data', title: 'Delete Docker data?', about: why })
  expect(refused.text).toContain('Failed: The user did not allow this')
  expect(existsSync(marker)).toBe(false)
  // What only needs the guard to be gone runs without a question, as in the user's own terminal.
  const free = await disk.say(tool('run_outside_guard', { command: `touch ${marker}`, why: 'A file outside' }))
  expect(free.asked).toBeNull()
  expect(existsSync(marker)).toBe(true)
  expect(free.text).toContain('exit code 0')
})

test('where Vecdo has no Trash, as on Windows, the agent hears it before the user is asked for nothing', async () => {
  const { chat, home, trashed } = await setup('It cannot, so tell the user.')
  writeFileSync(join(home, 'big.zip'), 'x')
  const disk = await chat('Free up disk space')
  const said = await disk.say(tool('move_to_trash', { paths: [join(home, 'big.zip')], why: 'Old' }))
  expect(said.asked).toBeNull()
  expect(said.text).toContain('Nothing went to the Trash. It cannot, so tell the user.')
  expect(trashed).toEqual([])
  expect(typeof hostTrash().missing).toBe(process.platform === 'win32' ? 'string' : 'undefined')
})

// The Trash of these is the one of macOS and Linux, with their paths; the Recycle Bin of Windows comes later.
notOnWindowsYet('move_to_trash measures what goes, asks with the list, and moves only after a yes', async () => {
  const { chat, home, trashed } = await setup()
  const caches = join(home, 'Library', 'Caches', 'big')
  mkdirSync(caches, { recursive: true })
  writeFileSync(join(caches, 'blob'), Buffer.alloc(2_000_000, 1))
  mkdirSync(join(home, 'Documents'))
  const disk = await chat('Free up disk space')
  const why = 'A cache that comes back by itself'

  const refused = await disk.say(tool('move_to_trash', { paths: ['~/Library/Caches/big'], why }), PERMISSION.no)
  expect(refused.asked).toMatchObject({ category: 'data', about: why })
  expect(refused.asked?.title).toMatch(/^Move one item to the Trash\? 2\.\d MB$/)
  expect(refused.asked?.detail).toMatch(/^ +2\.\d MB {2}~\/Library\/Caches\/big$/)
  expect(refused.asked?.options.map(({ label }) => label)).toEqual([PERMISSION.once, PERMISSION.no])
  expect(refused.text).toContain('The user did not let these go to the Trash')
  expect(trashed).toEqual([])

  const moved = await disk.say(tool('move_to_trash', { paths: [caches], why }), PERMISSION.once)
  expect(trashed).toEqual([caches])
  expect(moved.text).toMatch(/Moved to the Trash, 2\.\d MB together:/)
  expect(moved.events.filter(isType('notice')).map(({ event }) => event.type === 'notice' && event.text)).toEqual([
    expect.stringMatching(/^Moved to the Trash, 2\.\d MB:\n +2\.\d MB {2}~\/Library\/Caches\/big$/),
  ])

  // What it may never ask for is refused before anyone is asked.
  const never = await disk.say(tool('move_to_trash', { paths: ['~/Documents', '/etc/hosts', '~/gone'], why }))
  expect(never.asked).toBeNull()
  expect(never.text).toContain('~/Documents holds your own things as a whole')
  expect(never.text).toContain('/etc/hosts is outside your home folder')
  expect(never.text).toContain('~/gone is not there')
  expect(trashed).toEqual([caches])
})

notOnWindowsYet('the user can keep some of what an agent wants to move to the Trash', async () => {
  const { chat, home, trashed } = await setup()
  const big = join(home, 'Movies', 'big.mov')
  const small = join(home, 'Downloads', 'old.zip')
  for (const [file, size] of [
    [big, 3_000_000],
    [small, 1_000],
  ] as const) {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, Buffer.alloc(size, 1))
  }
  const disk = await chat('Free up disk space')
  const turn = disk.say(tool('move_to_trash', { paths: [small, big], why: 'Old downloads' }))
  const asked = await vi.waitFor(
    async () => {
      const [decision] = await disk.client.request('decision.list', { status: 'waiting' })
      if (!decision) throw new Error('Nothing asked yet')
      return decision
    },
    { timeout: 20_000, interval: 50 },
  )
  // The largest first, each with its size as Vecdo measured it.
  expect(asked.trash?.map(({ path }) => path)).toEqual([big, small])
  expect(asked.trash?.[0]?.bytes).toBeGreaterThanOrEqual(3_000_000)
  await disk.client.request('decision.answer', { id: asked.id, answer: trashOnly([big]) })
  const { text } = await turn
  expect(trashed).toEqual([big])
  expect(text).toContain('The user kept these, so leave them as they are:')
  expect(text).toContain('~/Downloads/old.zip')
  expect(trashChosen(trashOnly([small, '/not/asked']), asked.trash ?? [])).toEqual([small])
  expect(trashChosen('Only the movie', asked.trash ?? [])).toBeNull()
})

notOnWindowsYet(
  'the Trash never takes the system, the folders of the user as a whole, keys, Vecdo or its projects',
  () => {
    const home = realpathSync(temporaryFolder())
    const dataDir = join(home, 'vecdo')
    const project = join(home, 'Dev', 'shop')
    for (const folder of ['Library/Caches/x', 'Documents/old', '.ssh', 'Library/Keychains', 'Dev/shop/node_modules']) {
      mkdirSync(join(home, folder), { recursive: true })
    }
    mkdirSync(dataDir)
    const refusal = (path: string) => trashRefusal(path, { dataDir, projects: [project], home })
    expect(refusal('~/Library/Caches/x')).toBeNull()
    expect(refusal('~/Documents/old')).toBeNull()
    expect(refusal('~/Dev/shop/node_modules')).toBeNull()
    expect(refusal('~')).toContain('holds your own things as a whole')
    expect(refusal('~/Documents')).toContain('holds your own things as a whole')
    expect(refusal('~/Library')).toContain('holds your own things as a whole')
    expect(refusal('~/.ssh')).toContain('logins, keys or the Trash')
    expect(refusal('~/Library/Keychains')).toContain('logins, keys or the Trash')
    expect(refusal('~/vecdo')).toContain('the data of Vecdo')
    expect(refusal('~/Dev/shop')).toContain('a project of Vecdo')
    expect(refusal('~/Dev')).toContain('a project of Vecdo')
    expect(refusal('/usr/bin')).toContain('outside your home folder')
    expect(refusal('Library/Caches/x')).toContain('not a whole path')
  },
)

test('Full access for This computer is asked like for any project', async () => {
  const { client, computer, chat, data } = await setup()
  const disk = await chat('Clean up Downloads')
  const marker = join(data, 'moved')
  const asked = await disk.say(tool('run_outside_guard', { command: `touch ${marker}`, why: 'Downloads' }), FULL_ACCESS)
  expect(asked.asked?.options.map(({ label }) => label)).toEqual([PERMISSION.once, FULL_ACCESS, PERMISSION.no])
  expect(asked.asked?.options[1]?.description).toContain('Every agent of This computer')
  expect((await client.request('project.list', {})).find(({ id }) => id === computer.id)?.access).toBe('full')
})
