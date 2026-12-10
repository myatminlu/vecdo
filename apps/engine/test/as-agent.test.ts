import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { copyAsAgent, copyFileAsAgent, sameAsAgent } from '../src/as-agent.ts'
import { type Guard, keepPrivate, keepUnreadable, macGuard } from '../src/guard.ts'
import { temporaryFolder } from './helpers.ts'

// The engine runs outside the data guard. What an agent names, it copies as the agent could read it itself: in the
// guard, so that the engine is never the way around it to the key of the engine or the login of another account.

/** A data folder like that of the engine, with its key and the login of an account, and a folder of a task. */
function places() {
  const data = join(temporaryFolder(), 'data')
  const work = join(temporaryFolder(), 'work')
  const into = join(temporaryFolder(), 'kept')
  const key = join(data, 'engine.json')
  const login = join(data, 'accounts', 'another', 'auth.json')
  for (const folder of [join(data, 'accounts', 'another', 'skill'), join(work, 'skill', 'more'), into])
    mkdirSync(folder, { recursive: true })
  writeFileSync(key, '{"token":"of the engine"}')
  writeFileSync(login, '{"tokens":"of another account"}')
  writeFileSync(join(data, 'accounts', 'another', 'skill', 'SKILL.md'), 'A skill of another account')
  writeFileSync(join(work, 'report.txt'), 'made by the agent')
  writeFileSync(join(work, 'skill', 'SKILL.md'), 'A skill of the agent')
  writeFileSync(join(work, 'skill', 'more', 'notes.md'), 'More of it')
  return { data, work, into, key, login }
}

test.runIf(process.platform === 'darwin')(
  'a file that an agent names is copied in the data guard, which refuses what is closed to agents, also behind a link',
  () => {
    const { data, work, into, key, login } = places()
    keepUnreadable(key)
    keepPrivate(join(data, 'accounts'))
    const copy = (from: string, name: string) => copyAsAgent(macGuard, 'file', from, join(into, name), into)
    expect(copy(join(work, 'report.txt'), 'report.txt')).toBe(true)
    expect(readFileSync(join(into, 'report.txt'), 'utf8')).toBe('made by the agent')
    expect(copy(key, 'key.json')).toBe(false)
    expect(copy(login, 'login.json')).toBe(false)
    symlinkSync(key, join(work, 'notes.json'))
    symlinkSync(join(data, 'accounts'), join(work, 'others'))
    expect(copy(join(work, 'notes.json'), 'notes.json')).toBe(false)
    expect(copy(join(work, 'others', 'another', 'auth.json'), 'auth.json')).toBe(false)
    expect(copy(join(work, 'gone.txt'), 'gone.txt')).toBe(false)
    // Nothing of them is where agents read.
    expect(readdirSync(into)).toEqual(['report.txt'])
  },
)

test.runIf(process.platform === 'darwin')(
  'a folder that an agent names is copied in the data guard, without its links, and not from the folder of another account',
  () => {
    const { data, work, into, key } = places()
    keepUnreadable(key)
    keepPrivate(join(data, 'accounts'))
    symlinkSync(key, join(work, 'skill', 'key.json'))
    symlinkSync(join(data, 'accounts', 'another'), join(work, 'skill', 'another'))
    mkdirSync(join(work, 'skill', '.git'))
    writeFileSync(join(work, 'skill', '.git', 'config'), 'x')
    expect(copyAsAgent(macGuard, 'folder', join(work, 'skill'), join(into, 'skill'), into)).toBe(true)
    expect(readdirSync(join(into, 'skill')).toSorted()).toEqual(['SKILL.md', 'more'])
    expect(readFileSync(join(into, 'skill', 'more', 'notes.md'), 'utf8')).toBe('More of it')
    // The skill of another account, by its whole path and through a link to its folder.
    const theirs = join(data, 'accounts', 'another', 'skill')
    expect(copyAsAgent(macGuard, 'folder', theirs, join(into, 'theirs'), into)).toBe(false)
    symlinkSync(join(data, 'accounts'), join(work, 'others'))
    const linked = join(work, 'others', 'another', 'skill')
    expect(copyAsAgent(macGuard, 'folder', linked, join(into, 'linked'), into)).toBe(false)
    for (const name of ['theirs', 'linked'])
      expect(existsSync(join(into, name, 'SKILL.md')), `${name} was copied`).toBe(false)
  },
)

test.runIf(process.platform === 'darwin')(
  'two files are compared in the data guard, so that the engine does not even compare what is closed to agents',
  async () => {
    const { data, work, into, key } = places()
    keepUnreadable(key)
    keepPrivate(join(data, 'accounts'))
    writeFileSync(join(into, 'report.txt'), 'made by the agent')
    writeFileSync(join(into, 'key.json'), '{"token":"of the engine"}')
    expect(await sameAsAgent(macGuard, join(into, 'report.txt'), join(work, 'report.txt'))).toBe(true)
    writeFileSync(join(work, 'report.txt'), 'made by the agent, and changed')
    expect(await sameAsAgent(macGuard, join(into, 'report.txt'), join(work, 'report.txt'))).toBe(false)
    // The same bytes as the key say nothing: it is not read.
    expect(await sameAsAgent(macGuard, join(into, 'key.json'), key)).toBe(false)
    symlinkSync(key, join(work, 'notes.json'))
    expect(await sameAsAgent(macGuard, join(into, 'key.json'), join(work, 'notes.json'))).toBe(false)
    expect(await sameAsAgent(null, join(into, 'key.json'), key)).toBe(true)
    expect(await sameAsAgent(null, join(into, 'key.json'), join(work, 'gone.json'))).toBe(false)
    // A file is copied the same way without holding the engine up.
    expect(await copyFileAsAgent(macGuard, join(work, 'report.txt'), join(into, 'later.txt'), into)).toBe(true)
    expect(readFileSync(join(into, 'later.txt'), 'utf8')).toBe('made by the agent, and changed')
    expect(await copyFileAsAgent(macGuard, key, join(into, 'later.json'), into)).toBe(false)
    expect(await copyFileAsAgent(null, join(work, 'gone.txt'), join(into, 'gone.txt'), into)).toBe(false)
    expect(existsSync(join(into, 'later.json'))).toBe(false)
  },
)

test('a computer without a guard copies itself, since its agents run as the user', () => {
  const { work, into } = places()
  const none: Guard = () => {
    throw new Error('This computer has no data guard')
  }
  for (const [guard, name] of [
    [null, 'a'],
    [none, 'b'],
  ] as const) {
    expect(copyAsAgent(guard, 'file', join(work, 'report.txt'), join(into, `${name}.txt`), into)).toBe(true)
    expect(copyAsAgent(guard, 'folder', join(work, 'skill'), join(into, name), into)).toBe(true)
    expect(readFileSync(join(into, name, 'more', 'notes.md'), 'utf8')).toBe('More of it')
    expect(copyAsAgent(guard, 'file', join(work, 'gone.txt'), join(into, `${name}-gone.txt`), into)).toBe(false)
  }
  // A guard that leaves the command as it is, like in tests and in a project with Full access, runs it.
  const same: Guard = (command) => command
  expect(copyAsAgent(same, 'file', join(work, 'report.txt'), join(into, 'c.txt'), into)).toBe(true)
  expect(readFileSync(join(into, 'c.txt'), 'utf8')).toBe('made by the agent')
})
