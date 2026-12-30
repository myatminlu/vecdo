import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Change } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// What the user keeps for later: words with their files and folders, which stay until they are deleted.

const file = (name: string, words: string) => ({
  ...{ id: randomUUID(), name, mediaType: 'text/plain', data: Buffer.from(words).toString('base64') },
})

async function setup() {
  const echo = echoAdapter({ delayMs: 0 })
  const data = join(temporaryFolder(), 'data')
  const engine = await startEngine(
    data,
    { echo, claude: echo, codex: echo, antigravity: echo },
    { guard: (command: string[]) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const changes: Change[] = []
  await client.watchEngine((change) => void changes.push(change))
  return { client, data, changes }
}

test('an idea keeps its words, files and folders in their places, and a change puts the files it has now', async () => {
  const { client, changes } = await setup()
  const folder = join(temporaryFolder(), 'designs')
  mkdirSync(folder)
  writeFileSync(join(folder, 'a.txt'), 'a')
  const [notes, log] = [file('notes.txt', 'one'), file('log.txt', 'two')]
  const id = randomUUID()
  const text = `See notes.txt and ${folder}`
  const saved = await client.request('idea.save', {
    ...{ id, text, attachments: [notes, log], folders: [folder], projectId: null },
    chips: [
      { at: 4, length: 9, attachment: notes.id },
      { at: 18, length: folder.length, folder },
      { at: 4, length: 900, attachment: log.id },
    ],
  })
  expect(saved.chips).toHaveLength(2) // the one outside of the words is left out
  expect(saved.attachments.map(({ name, size }) => [name, size])).toEqual([
    ['notes.txt', 3],
    ['log.txt', 3],
  ])
  expect(saved.folders[0]).toMatchObject({ files: 1 })
  expect(saved.usedAt).toBeNull()
  expect((await client.request('attachment.read', { id: log.id })).name).toBe('log.txt')

  // A folder that is gone meanwhile does not hold up a change, and a file that was taken out goes.
  rmSync(folder, { recursive: true })
  const changed = { id, text: 'See notes.txt', chips: [], attachments: [notes], folders: [folder], projectId: null }
  expect(await client.request('idea.save', changed)).toMatchObject({
    createdAt: saved.createdAt,
    text: 'See notes.txt',
  })
  await expect(client.request('attachment.read', { id: log.id })).rejects.toThrow('No attachment')
  expect(await client.request('idea.list', {})).toHaveLength(1)
  expect(changes.filter(({ kind }) => kind === 'idea')).toHaveLength(2)
  await expect(
    client.request('idea.save', { ...changed, id: randomUUID(), folders: [join(folder, 'nowhere')] }),
  ).rejects.toThrow()
})

test('an idea keeps a file by its place, also once it is gone from there', async () => {
  const { client } = await setup()
  const path = join(temporaryFolder(), 'huge.mov')
  writeFileSync(path, 'x'.repeat(5_000))
  const text = `Cut ${path}`
  const chips = [{ at: 4, length: path.length, folder: path }]
  const params = { id: randomUUID(), text, chips, attachments: [], folders: [path], projectId: null }
  const known = { path, name: 'huge.mov', file: true, bytes: 5_000 }
  expect(await client.request('idea.save', params)).toMatchObject({ chips, folders: [known] })
  rmSync(path)
  const changed = await client.request('idea.save', { ...params, text: `${text} now` })
  expect(changed).toMatchObject({ text: `${text} now`, chips, folders: [known] })
})

test('an idea that was used waits under Used, can wait again, and goes with its files when it is deleted', async () => {
  const { client, data, changes } = await setup()
  const picture = file('a.txt', 'x')
  const id = randomUUID()
  await client.request('idea.save', { id, text: 'a', chips: [], attachments: [picture], folders: [], projectId: null })
  const used = await client.request('idea.use', { id, used: true })
  expect(used.usedAt).not.toBeNull()
  expect(await client.request('idea.use', { id, used: true })).toEqual(used)
  expect((await client.request('idea.use', { id, used: false })).usedAt).toBeNull()
  const kept = join(data, 'attachments', picture.id)
  expect(existsSync(kept)).toBe(true)
  await client.request('idea.remove', { id })
  await client.request('idea.remove', { id })
  expect(existsSync(kept)).toBe(false)
  expect(await client.request('idea.list', {})).toEqual([])
  expect(changes.at(-1)).toEqual({ kind: 'removed', what: 'idea', id })
})
