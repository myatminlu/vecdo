import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { copyAsAgent, isElsewhere, readFileItself, sameAsAgent } from '../src/as-agent.ts'
import { type Guard, hostGuard, keepPrivate, keepUnreadable, macGuard, NoGuard } from '../src/guard.ts'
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

const onMac = test.runIf(process.platform === 'darwin')

onMac(
  'a file that an agent names is copied in the data guard, which refuses what is closed to agents, also behind a link',
  async () => {
    const { data, work, into, key, login } = places()
    keepUnreadable(key)
    keepPrivate(join(data, 'accounts'))
    const copy = (from: string, name: string, most?: number) =>
      copyAsAgent(macGuard, 'file', from, join(into, name), into, most)
    expect(await copy(join(work, 'report.txt'), 'report.txt')).toBe('copied')
    expect(readFileSync(join(into, 'report.txt'), 'utf8')).toBe('made by the agent')
    expect(await copy(key, 'key.json')).toBe('closed')
    expect(await copy(login, 'login.json')).toBe('closed')
    symlinkSync(key, join(work, 'notes.json'))
    symlinkSync(join(data, 'accounts'), join(work, 'others'))
    expect(await copy(join(work, 'notes.json'), 'notes.json')).toBe('closed')
    expect(await copy(join(work, 'others', 'another', 'auth.json'), 'auth.json')).toBe('closed')
    // What is not there, what is no file, and what is larger than it may be: said by the copy in the guard itself, so
    // that the engine does not look at what an agent named.
    expect(await copy(join(work, 'gone.txt'), 'gone.txt')).toBe('missing')
    expect(await copy(join(work, 'skill'), 'skill.txt')).toBe('missing')
    truncateSync(join(work, 'report.txt'), 2_000)
    expect(await copy(join(work, 'report.txt'), 'large.txt', 1_999)).toBe('large')
    expect(await copy(join(work, 'report.txt'), 'fits.txt', 2_000)).toBe('copied')
    // Nothing of the others is where agents read.
    expect(readdirSync(into).toSorted()).toEqual(['fits.txt', 'report.txt'])
  },
)

onMac(
  'a folder that an agent names is copied in the data guard, without its links, and not from the folder of another account',
  async () => {
    const { data, work, into, key } = places()
    keepUnreadable(key)
    keepPrivate(join(data, 'accounts'))
    symlinkSync(key, join(work, 'skill', 'key.json'))
    symlinkSync(join(data, 'accounts', 'another'), join(work, 'skill', 'another'))
    mkdirSync(join(work, 'skill', '.git'))
    writeFileSync(join(work, 'skill', '.git', 'config'), 'x')
    expect(await copyAsAgent(macGuard, 'folder', join(work, 'skill'), join(into, 'skill'), into)).toBe('copied')
    expect(readdirSync(join(into, 'skill')).toSorted()).toEqual(['SKILL.md', 'more'])
    expect(readFileSync(join(into, 'skill', 'more', 'notes.md'), 'utf8')).toBe('More of it')
    // The skill of another account, by its whole path and through a link to its folder.
    const theirs = join(data, 'accounts', 'another', 'skill')
    expect(await copyAsAgent(macGuard, 'folder', theirs, join(into, 'theirs'), into)).toBe('closed')
    symlinkSync(join(data, 'accounts'), join(work, 'others'))
    const linked = join(work, 'others', 'another', 'skill')
    expect(await copyAsAgent(macGuard, 'folder', linked, join(into, 'linked'), into)).toBe('closed')
    for (const name of ['theirs', 'linked'])
      expect(existsSync(join(into, name, 'SKILL.md')), `${name} was copied`).toBe(false)
    // A file is no folder, and a pipe in a folder is not waited for.
    expect(await copyAsAgent(macGuard, 'folder', join(work, 'report.txt'), join(into, 'file'), into)).toBe('missing')
    execFileSync('mkfifo', [join(work, 'skill', 'pipe')])
    expect(await copyAsAgent(macGuard, 'folder', join(work, 'skill'), join(into, 'piped'), into)).toBe('failed')
  },
)

// An agent can make the guard fail, like with a file where it expects a folder. That must never mean "no guard".
onMac('a guard that an agent broke still keeps closed what it keeps closed', async () => {
  const { data, into, login } = places()
  keepPrivate(join(data, 'accounts'))
  // What made the guard of macOS throw, in the folder that the copy goes into.
  mkdirSync(join(into, '.git'))
  writeFileSync(join(into, '.git', 'modules'), '')
  expect(() => macGuard(['/usr/bin/true'], [into])).not.toThrow()
  expect(await copyAsAgent(macGuard, 'file', login, join(into, 'auth.json'), into)).toBe('closed')
  expect(existsSync(join(into, 'auth.json'))).toBe(false)
})

test('only a computer without a guard copies without one: a guard that fails for another reason copies nothing', async () => {
  const { work, into } = places()
  const report = join(work, 'report.txt')
  const broken: Guard = () => {
    throw new Error("ENOTDIR: not a directory, scandir '.git/modules'")
  }
  expect(await copyAsAgent(broken, 'file', report, join(into, 'a.txt'), into)).toBe('failed')
  expect(await copyAsAgent(broken, 'folder', join(work, 'skill'), join(into, 'a'), into)).toBe('failed')
  expect(readdirSync(into)).toEqual([])

  // The guard of a computer without one says so itself, and no guard at all is the same.
  const none: Guard = () => {
    throw new NoGuard('This computer has no data guard')
  }
  for (const [guard, name] of [
    [null, 'b'],
    [none, 'c'],
  ] as const) {
    expect(await copyAsAgent(guard, 'file', report, join(into, `${name}.txt`), into)).toBe('copied')
    expect(await copyAsAgent(guard, 'folder', join(work, 'skill'), join(into, name), into)).toBe('copied')
    expect(readFileSync(join(into, name, 'more', 'notes.md'), 'utf8')).toBe('More of it')
    expect(await copyAsAgent(guard, 'file', join(work, 'gone.txt'), join(into, `${name}-gone.txt`), into)).toBe(
      'missing',
    )
    expect(await copyAsAgent(guard, 'file', report, join(into, `${name}-large.txt`), into, 3)).toBe('large')
  }
  if (process.platform !== 'darwin') {
    // Where this computer has no guard, its guard throws exactly that.
    expect(() => hostGuard()(['true'], [])).toThrow(NoGuard)
  }
  // A guard that leaves the command as it is, like in tests, runs it: Node gets the paths after "--".
  const same: Guard = (command) => command
  expect(await copyAsAgent(same, 'file', report, join(into, 'd.txt'), into)).toBe('copied')
  expect(readFileSync(join(into, 'd.txt'), 'utf8')).toBe('made by the agent')
  expect(await copyAsAgent(same, 'file', join(work, 'gone.txt'), join(into, 'e.txt'), into)).toBe('missing')
  expect(await copyAsAgent(same, 'file', report, join(into, 'f.txt'), into, 3)).toBe('large')
  expect(await copyAsAgent(same, 'folder', join(work, 'skill'), join(into, 'g'), into)).toBe('copied')
})

onMac(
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
    // Without a guard the engine compares itself, and a guard that fails for another reason compares nothing.
    expect(await sameAsAgent(null, join(into, 'key.json'), key)).toBe(true)
    expect(await sameAsAgent(null, join(into, 'key.json'), join(work, 'gone.json'))).toBe(false)
    const broken: Guard = () => {
      throw new Error('ENOTDIR')
    }
    expect(await sameAsAgent(broken, join(into, 'key.json'), join(into, 'key.json'))).toBe(false)
    expect(await sameAsAgent(null, '//server/share/a', '//server/share/a')).toBe(false)
  },
)

test('a path of another computer is not even looked at', async () => {
  for (const path of ['\\\\server\\share\\report.txt', '//server/share/report.txt', '  \\\\?\\UNC\\server\\x'])
    expect(isElsewhere(path), path).toBe(true)
  for (const path of ['/Users/me/report.txt', 'C:\\Users\\me\\report.txt', 'docs/report.txt', '~/report.txt'])
    expect(isElsewhere(path), path).toBe(false)
  let asked = false
  const guard: Guard = (command) => {
    asked = true
    return command
  }
  const into = temporaryFolder()
  expect(await copyAsAgent(guard, 'file', '//server/share/report.txt', join(into, 'x'), into)).toBe('missing')
  expect(asked).toBe(false)
})

test('what an agent wrote is read as a file itself: never through a link, and never from a pipe', () => {
  const { work } = places()
  const report = join(work, 'report.txt')
  expect(readFileItself(report)).toBe('made by the agent')
  expect(readFileItself(join(work, 'gone.txt'))).toBeNull()
  expect(readFileItself(join(work, 'skill'))).toBeNull()
  if (process.platform === 'win32') return
  symlinkSync(report, join(work, 'link.txt'))
  expect(readFileItself(join(work, 'link.txt'))).toBeNull()
  // In a folder of the user's own, where files are often links, what a link leads to counts.
  expect(readFileItself(join(work, 'link.txt'), { links: true })).toBe('made by the agent')
  // A pipe that nobody writes to would hold the engine up for good.
  execFileSync('mkfifo', [join(work, 'pipe.md')])
  symlinkSync(join(work, 'pipe.md'), join(work, 'link-to-pipe.md'))
  const started = Date.now()
  expect(readFileItself(join(work, 'pipe.md'))).toBeNull()
  expect(readFileItself(join(work, 'pipe.md'), { links: true })).toBeNull()
  expect(readFileItself(join(work, 'link-to-pipe.md'), { links: true })).toBeNull()
  expect(Date.now() - started).toBeLessThan(2_000)
})
