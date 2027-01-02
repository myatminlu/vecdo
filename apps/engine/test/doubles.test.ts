import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import type { AgentEvent } from '@vecdo/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { AgentAdapter } from '../src/adapter.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { doubledIn, freeDoubled, putAllBack, type Users } from '../src/doubles.ts'
import { startEngine } from '../src/engine.ts'
import { addAccount, collect, connect, ended, memorySecrets, temporaryFolder } from './helpers.ts'

// Settings › Storage › Compact: what the histories of folders and the backups keep twice goes, and never the only copy
// of anything, as the owner asked on 2026-12-27.

const MB = 1024 * 1024

const git = (repository: string, args: string[], input: string | Buffer = '') =>
  execFileSync('git', ['--git-dir', repository, ...args], { input, stdio: 'pipe', maxBuffer: 64 * MB })
    .toString()
    .trim()

/** Every object that git finds, also what no branch names. */
const objectsOf = (repository: string) =>
  git(repository, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']).split('\n')

const blob = (repository: string, bytes = MB) => git(repository, ['hash-object', '-w', '--stdin'], randomBytes(bytes))

/** Writes these objects into a pack of their own, and leaves what is there, as upkeep does that may remove no pack. */
const pack = (repository: string, objects: string[]) =>
  git(repository, ['pack-objects', '-q', join(repository, 'objects', 'pack', 'pack')], `${objects.join('\n')}\n`)

const packsOf = (repository: string) => readdirSync(join(repository, 'objects', 'pack')).sort()
const inPacks = (repository: string, name: string) => join(repository, 'objects', 'pack', name)

/** Every file below the objects, with its size, to see that nothing changed. */
const filesOf = (repository: string) =>
  readdirSync(join(repository, 'objects'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => `${join(parentPath, name)} ${statSync(join(parentPath, name)).size}`)
    .sort()

const nobody: Users = { working: () => [], alone: (work) => work() }

/**
 * A history as the upkeep in the guard left it: objects that no branch names, loose, in a first pack, and all of them
 * again in a later one.
 */
function grown(format = 'sha1') {
  const repository = join(temporaryFolder(), 'folders', 'shop.git')
  execFileSync('git', ['init', '--quiet', '--bare', `--object-format=${format}`, repository])
  git(repository, ['config', 'core.compression', '0'])
  const one = blob(repository)
  const two = blob(repository)
  const first = pack(repository, [one, two])
  const three = blob(repository)
  const last = pack(repository, [one, two, three])
  return { repository, one, two, three, first, last }
}

test.each(['sha1', 'sha256'])('only second copies go, and git still finds every object (%s)', async (format) => {
  const { repository, first, last } = grown(format)
  git(repository, ['multi-pack-index', 'write'])
  const only = blob(repository)
  const before = objectsOf(repository)
  const { bytes } = await doubledIn(repository)
  // The first pack, and the loose files of the three that the last one has.
  expect(bytes).toBeGreaterThanOrEqual(5 * MB)

  expect(await freeDoubled(repository, nobody)).toEqual({ freed: bytes })
  expect(objectsOf(repository)).toEqual(before)
  expect(objectsOf(repository)).toContain(only)
  git(repository, ['fsck', '--full'])
  expect(packsOf(repository).some((name) => name.includes(first))).toBe(false)
  expect(packsOf(repository).filter((name) => name.endsWith('.pack'))).toEqual([`pack-${last}.pack`])
  // The list over all packs named one that is gone.
  expect(packsOf(repository)).not.toContain('multi-pack-index')
  // Nothing is left beside it, and there is nothing more to do.
  expect(readdirSync(join(repository, '..'))).toEqual(['shop.git'])
  expect(await freeDoubled(repository, nobody)).toEqual({ freed: 0 })
})

test('nothing goes while a task works, also one that began while the packs were proven', async () => {
  const { repository } = grown()
  const before = filesOf(repository)
  const works = { why: 'works', tasks: ['film'] }
  expect(await freeDoubled(repository, { ...nobody, working: () => ['film'] })).toEqual(works)
  let asked = 0
  expect(await freeDoubled(repository, { ...nobody, working: () => (++asked > 1 ? ['film'] : []) })).toEqual(works)
  expect(asked).toBe(2)
  expect(filesOf(repository)).toEqual(before)
})

test('nothing goes when what would stay is damaged, or only says that it has the objects', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => log.mockRestore())
  const { repository, last } = grown()
  const file = inPacks(repository, `pack-${last}.pack`)
  const whole = readFileSync(file)
  chmodSync(file, 0o644)
  writeFileSync(file, Buffer.concat([whole.subarray(0, MB), Buffer.from('damaged'), whole.subarray(MB + 7)]))
  const before = filesOf(repository)
  expect(await freeDoubled(repository, nobody)).toEqual({ why: 'damaged', tasks: [] })
  expect(filesOf(repository)).toEqual(before)
  writeFileSync(file, whole)

  // An agent may make new files there. A small pack with the list of the big one would let the big one go.
  const small = pack(repository, [blob(repository, 1000)])
  const forged = 'f'.repeat(40)
  copyFileSync(inPacks(repository, `pack-${last}.idx`), inPacks(repository, `pack-${forged}.idx`))
  copyFileSync(inPacks(repository, `pack-${small}.pack`), inPacks(repository, `pack-${forged}.pack`))
  expect((await doubledIn(repository)).goes).toContain(join('pack', `pack-${last}.pack`))
  const withForged = filesOf(repository)
  expect(await freeDoubled(repository, nobody)).toEqual({ why: 'damaged', tasks: [] })
  expect(filesOf(repository)).toEqual(withForged)
})

test('when git does not find an object after all, everything comes back', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => log.mockRestore())
  const { repository, first } = grown()
  const only = blob(repository, 1000)
  const loose = join(repository, 'objects', only.slice(0, 2), only.slice(2))
  const before = filesOf(repository)
  const aside = `${repository}.aside`
  const alone: Users['alone'] = async (work) => {
    const done = work()
    // Something else takes the only copy of an object while the files are set aside.
    while (!existsSync(aside)) await new Promise((resolve) => setImmediate(resolve))
    expect(packsOf(repository)).not.toContain(`pack-${first}.idx`)
    rmSync(loose, { force: true })
    return done
  }
  expect(await freeDoubled(repository, { ...nobody, alone })).toEqual({ why: 'failed', tasks: [] })
  expect(filesOf(repository)).toEqual(before.filter((line) => !line.startsWith(loose)))
  expect(existsSync(aside)).toBe(false)
})

test('what was set aside when the engine ended comes back, and what git has made again stays', async () => {
  const { repository, first, one } = grown()
  const before = filesOf(repository)
  const aside = `${repository}.aside`
  mkdirSync(join(aside, 'pack'), { recursive: true })
  mkdirSync(join(aside, one.slice(0, 2)))
  for (const name of packsOf(repository).filter((file) => file.includes(first))) {
    renameSync(inPacks(repository, name), join(aside, 'pack', name))
  }
  const loose = join(one.slice(0, 2), one.slice(2))
  copyFileSync(join(repository, 'objects', loose), join(aside, loose))
  putAllBack(join(repository, '..'), join(repository, '..', 'not-there'))
  expect(filesOf(repository)).toEqual(before)
  expect(readdirSync(join(repository, '..'))).toEqual(['shop.git'])
  git(repository, ['fsck', '--full'])

  // Of a project that is gone, nothing comes back.
  mkdirSync(join(repository, '..', 'gone.git.aside', 'pack'), { recursive: true })
  putAllBack(join(repository, '..'))
  expect(readdirSync(join(repository, '..'))).toEqual(['shop.git'])
})

test('a pack that git still fetches stays, and only what a killed git left long ago goes', async () => {
  const { repository, first, last } = grown()
  writeFileSync(inPacks(repository, `pack-${first}.keep`), '')
  const old = inPacks(repository, 'tmp_pack_old')
  const now = inPacks(repository, 'tmp_pack_now')
  for (const path of [old, now]) writeFileSync(path, randomBytes(MB))
  const days = Date.now() / 1000 - 3 * 24 * 60 * 60
  utimesSync(old, days, days)
  const result = await freeDoubled(repository, nobody)
  // The three loose files, and the old one.
  expect(result).toEqual({ freed: expect.any(Number) })
  expect('freed' in result && result.freed).toBeGreaterThanOrEqual(4 * MB)
  expect(existsSync(old)).toBe(false)
  expect(existsSync(now)).toBe(true)
  for (const name of [first, last]) expect(existsSync(inPacks(repository, `pack-${name}.pack`))).toBe(true)
})

test('a file that has another name too is not told as freed', async () => {
  const { repository, first, one, two, three } = grown()
  const backup = join(repository, '..', 'backup.pack')
  linkSync(inPacks(repository, `pack-${first}.pack`), backup)
  const loose = [one, two, three].map((name) => join(repository, 'objects', name.slice(0, 2), name.slice(2)))
  const { bytes } = await doubledIn(repository)
  expect(bytes).toBeLessThan(loose.reduce((sum, path) => sum + statSync(path).size, 0) + 100_000)
  expect(await freeDoubled(repository, nobody)).toEqual({ freed: bytes })
  expect(statSync(backup).size).toBeGreaterThanOrEqual(2 * MB)
})

/** An agent that writes "file=text", and asks with "ask". */
const writer: AgentAdapter = {
  ...echoAdapter(),
  run: (input) => ({
    stop() {},
    events: (async function* (): AsyncGenerator<AgentEvent> {
      if (input.text === 'ask') await input.ask({ title: 'Go on?', detail: null, options: [], multiple: false })
      const [name = '', text] = input.text.split('=')
      if (text !== undefined && !input.readOnly) writeFileSync(join(input.cwd, name), text)
      yield { type: 'text.delta', text: 'Written.' }
      yield { type: 'turn.finished' }
    })(),
  }),
}

test('Compact of a folder without git keeps what Undo needs, says what waits, and what it frees is measured before', async () => {
  const echo = echoAdapter({ delayMs: 0 })
  const dataDir = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    dataDir,
    { echo, claude: writer, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  await client.request('settings.set', { review: false })
  const accountId = await addAccount(client, 'claude', 'Writer', temporaryFolder())
  const folder = temporaryFolder()
  writeFileSync(join(folder, 'notes.md'), 'Notes\n')
  const project = await client.request('project.add', { id: randomUUID(), path: folder })
  const create = { id: randomUUID(), projectId: project.id, name: 'Film' }
  const workspace = await client.request('workspace.create', create)
  const chat = await client.request('chat.create', { id: randomUUID(), workspaceId: workspace.id, title: 'Film' })
  const events = await collect(client, chat.id)
  let turns = 0
  const say = async (text: string) => {
    const turn = { id: randomUUID(), chatId: chat.id, accountId, model: 'm', text }
    await client.request('turn.start', turn)
    await ended(events, ++turns)
    return turn.id
  }
  const film = randomBytes(MB).toString('hex')
  await say(`film.txt=${film}`)
  const second = await say('film.txt=cut')

  const history = join(dataDir, 'folders', `${project.id}.git`)
  // No branch has the film: `git gc --prune=now` would take it, with the copy before the last turn.
  const all = objectsOf(history)
  const named = git(history, ['rev-list', '--objects', '--all', '--reflog'])
  expect(all.filter((name) => !named.includes(name)).length).toBeGreaterThan(2)
  pack(history, all)
  pack(history, [...all, blob(history, 100)])
  const before = objectsOf(history)
  const measured = async () => (await client.request('storage.get', {})).projects[0]
  const doubled = (await measured())?.doubled ?? 0
  expect(doubled).toBeGreaterThan(4 * MB)

  // While the task waits for an answer, nothing of its project goes, and the answer says for which task.
  void client.request('turn.start', { id: randomUUID(), chatId: chat.id, accountId, model: 'm', text: 'ask' })
  const waiting = () => client.request('decision.list', { status: 'waiting' })
  await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 10_000 })
  const files = filesOf(history)
  expect(await client.request('storage.clean', { what: 'backups' })).toEqual({
    freed: 0,
    left: [{ projectId: project.id, why: 'works', workspaceIds: [workspace.id] }],
  })
  expect(filesOf(history)).toEqual(files)
  const [question] = await waiting()
  await client.request('decision.answer', { id: question?.id ?? '', answer: 'Yes' })
  await ended(events, ++turns)

  // Pressed twice, it runs once.
  const [cleaned, again] = await Promise.all([
    client.request('storage.clean', { what: 'backups' }),
    client.request('storage.clean', { what: 'backups' }),
  ])
  expect(cleaned.left).toEqual([])
  expect(cleaned.freed).toBeGreaterThanOrEqual(doubled)
  expect(again).toEqual(cleaned)
  const after = new Set(objectsOf(history))
  expect(before.filter((name) => !after.has(name))).toEqual([])
  expect((await measured())?.doubled).toBe(0)

  await client.request('turn.undo', { id: second })
  expect(readFileSync(join(workspace.path, 'film.txt'), 'utf8')).toBe(film)
})
