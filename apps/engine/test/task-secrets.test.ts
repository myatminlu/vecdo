import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { SecretRefused, secretName, TaskSecrets } from '../src/task-secrets.ts'
import { temporaryFolder } from './helpers.ts'

// The secrets of a task: a file of its own for each value, which only the user reads, and goes away with the task.

const setup = () => {
  const secrets = new TaskSecrets(join(temporaryFolder(), 'secrets'))
  return { secrets, chat: randomUUID() }
}

test('a value is a file that only the user can read, and the folder only they can open', () => {
  const { secrets, chat } = setup()
  const kept = secrets.keep(chat, {
    name: 'Test Admin',
    value: 'Xy7!pq9Z',
    note: 'the admin  of the test server',
    by: 'agent',
  })
  expect(kept).toEqual({ name: 'test-admin', note: 'the admin of the test server', added: true })
  const file = secrets.pathOf(chat, 'test-admin')
  expect(readFileSync(file, 'utf8')).toBe('Xy7!pq9Z')
  if (process.platform !== 'win32') {
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(secrets.folderOf(chat)).mode & 0o777).toBe(0o700)
    expect(statSync(secrets.root).mode & 0o777).toBe(0o700)
  }
  expect(secrets.list(chat)).toEqual([
    { name: 'test-admin', note: 'the admin of the test server', by: 'agent', at: expect.any(Number) },
  ])
  expect(secrets.read(chat, 'test-admin')).toBe('Xy7!pq9Z')
  // Nothing is left half written.
  expect(readdirSync(secrets.folderOf(chat)).filter((name) => name.endsWith('.new'))).toEqual([])
})

test('the same value keeps its name, another one gets a number, and save_secret replaces by name', () => {
  const { secrets, chat } = setup()
  secrets.keep(chat, { name: 'password', value: 'one-1111', note: '', by: 'agent' })
  expect(secrets.keep(chat, { name: 'db-password', value: 'one-1111', note: '', by: 'agent' })).toMatchObject({
    name: 'password',
    added: false,
  })
  expect(secrets.keep(chat, { name: 'password', value: 'two-2222', note: '', by: 'agent' }).name).toBe('password-2')
  expect(
    secrets.keep(chat, { name: 'password', value: 'three-3333', note: '', by: 'agent' }, { replace: true }).name,
  ).toBe('password')
  expect(secrets.read(chat, 'password')).toBe('three-3333')
  expect(secrets.list(chat).map(({ name }) => name)).toEqual(['password-2', 'password'])
})

test('never a sign-in of Claude, ChatGPT or Google, nor an empty or a huge value', () => {
  const { secrets, chat } = setup()
  const keep = (value: string) => () => secrets.keep(chat, { name: 'x', value, note: '', by: 'user' })
  expect(keep(`sk-ant-oat01-${'Zz9'.repeat(10)}`)).toThrow(SecretRefused)
  expect(keep(`ya29.${'a0Af'.repeat(8)}`)).toThrow(/never keeps/)
  expect(keep('   ')).toThrow(/empty/)
  expect(keep('x'.repeat(64 * 1024 + 1))).toThrow(/64 KB/)
  expect(secrets.list(chat)).toEqual([])
})

test('a task that is deleted takes its secrets along, and nothing reaches another task', () => {
  const { secrets, chat } = setup()
  const other = randomUUID()
  secrets.keep(chat, { name: 'a', value: 'first-value', note: '', by: 'user' })
  secrets.keep(other, { name: 'a', value: 'other-value', note: '', by: 'user' })
  expect(secrets.chats().sort()).toEqual([chat, other].sort())
  secrets.forget(chat)
  expect(existsSync(secrets.folderOf(chat))).toBe(false)
  expect(secrets.read(other, 'a')).toBe('other-value')
  expect(secrets.remove(other, 'a')).toBe(true)
  expect(secrets.list(other)).toEqual([])
  // A name or a chat that is not one never reaches a path outside.
  expect(() => secrets.folderOf('../../etc')).toThrow(SecretRefused)
  expect(secretName('../../passwd')).toBe('passwd')
  expect(secretName('OPENAI_API_KEY')).toBe('openai-api-key')
})
