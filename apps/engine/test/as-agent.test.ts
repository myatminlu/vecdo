import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import {
  copyAsAgent,
  copyFolder,
  isElsewhere,
  lookAsAgent,
  notPlainFolder,
  readFileItself,
  removeItself,
} from '../src/as-agent.ts'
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
      copyAsAgent(macGuard, 'file', from, join(into, name), into, { bytes: most })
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
    expect(await copyAsAgent(guard, 'file', report, join(into, `${name}-large.txt`), into, { bytes: 3 })).toBe('large')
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
  expect(await copyAsAgent(same, 'file', report, join(into, 'f.txt'), into, { bytes: 3 })).toBe('large')
  expect(await copyAsAgent(same, 'folder', join(work, 'skill'), join(into, 'g'), into)).toBe('copied')
})

test('a copy is only ever a new file or a new folder: what is already in its place is not written into', async () => {
  const { work, into } = places()
  const same: Guard = (command) => command
  const victim = join(work, 'victim.txt')
  writeFileSync(victim, 'of the user')
  // A link in the place of the copy of a file, and a file there.
  symlinkSync(victim, join(into, 'report.txt'))
  expect(await copyAsAgent(same, 'file', join(work, 'report.txt'), join(into, 'report.txt'), into)).toBe('failed')
  expect(readFileSync(victim, 'utf8')).toBe('of the user')
  writeFileSync(join(into, 'there.txt'), 'already there')
  expect(await copyAsAgent(same, 'file', join(work, 'report.txt'), join(into, 'there.txt'), into)).toBe('failed')
  expect(readFileSync(join(into, 'there.txt'), 'utf8')).toBe('already there')
  // The same for a folder: also a link to a folder there is not filled.
  const elsewhere = join(work, 'elsewhere')
  mkdirSync(elsewhere)
  symlinkSync(elsewhere, join(into, 'skill'))
  expect(await copyAsAgent(same, 'folder', join(work, 'skill'), join(into, 'skill'), into)).toBe('failed')
  expect(readdirSync(elsewhere)).toEqual([])
  // A file that the user cannot read either is no secret of Vecdo: it fails like anything else. Not for root, who can.
  // Windows cannot tell the two apart, see the next test.
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    chmodSync(join(work, 'report.txt'), 0o000)
    expect(await copyAsAgent(same, 'file', join(work, 'report.txt'), join(into, 'unread.txt'), into)).toBe('failed')
  }
})

// Windows has one error for every refusal. So a file that its own rights keep from the user ends in the guard like one
// that the guard keeps from agents: refused either way, with the words "agents may not read it", which are true of it.
test.runIf(process.platform === 'win32')(
  'on Windows a file that its rights keep from the user is refused like one that the guard keeps closed',
  async () => {
    const { work, into } = places()
    const same: Guard = (command) => command
    const report = join(work, 'report.txt')
    const user = userInfo().username
    for (const file of [report, join(work, 'skill', 'SKILL.md')]) {
      execFileSync('icacls', [file, '/deny', `${user}:(R)`])
      // So that the folder of the test can be looked through and removed again.
      onTestFinished(() => void execFileSync('icacls', [file, '/remove:d', user]))
    }
    const told = () => {
      try {
        return readFileSync(report, 'utf8')
      } catch (error) {
        return (error as NodeJS.ErrnoException).code
      }
    }
    const ends = {
      'what Node is told': told(),
      file: await copyAsAgent(same, 'file', report, join(into, 'unread.txt'), into),
      folder: await copyAsAgent(same, 'folder', join(work, 'skill'), join(into, 'skill'), into),
      // Without a guard nothing is closed to agents, so there it is a failure like any other.
      'a file without a guard': await copyAsAgent(null, 'file', report, join(into, 'unguarded.txt'), into),
      'a folder without a guard': await copyAsAgent(null, 'folder', join(work, 'skill'), join(into, 'unguarded'), into),
    }
    // In the log before it is checked, so that one run shows all that Windows says.
    console.log(`A file that its rights keep from the user, on Windows: ${JSON.stringify(ends)}`)
    expect(ends).toEqual({
      'what Node is told': 'EPERM',
      file: 'closed',
      folder: 'closed',
      'a file without a guard': 'failed',
      'a folder without a guard': 'failed',
    })
    for (const name of ['unread.txt', 'unguarded.txt']) expect(existsSync(join(into, name)), name).toBe(false)
  },
)

// The same for a look at what an agent named (delivered.ts): in the guard what its rights keep from the user is closed,
// and without a guard it is a failure like any other.
test.runIf(process.platform === 'win32')(
  'on Windows a look at a file or a folder that its rights keep from the user says closed in the guard, as a copy does',
  async () => {
    const { work } = places()
    const same: Guard = (command) => command
    const user = userInfo().username
    // A file that may not be read, and a folder that may not be listed.
    const denied = [
      [join(work, 'report.txt'), '(R)'],
      [join(work, 'skill'), '(RD)'],
    ] as const
    for (const [path, right] of denied) execFileSync('icacls', [path, '/deny', `${user}:${right}`])
    let ends: Record<string, string[]> = {}
    try {
      const asked = denied.map(([path]) => ({ path }))
      ends = {
        'in the guard': (await lookAsAgent(same, asked, 1024)).map(({ kind }) => kind),
        'without a guard': (await lookAsAgent(null, asked, 1024)).map(({ kind }) => kind),
      }
    } finally {
      // So that the folder of the test can be looked through and removed again.
      for (const [path] of denied) execFileSync('icacls', [path, '/remove:d', user])
    }
    // In the log before it is checked, so that one run shows all that Windows says.
    console.log(`A look at what its rights keep from the user, on Windows: ${JSON.stringify(ends)}`)
    expect(ends).toEqual({ 'in the guard': ['closed', 'closed'], 'without a guard': ['failed', 'failed'] })
  },
)

onMac('a folder of submodules that cannot be read does not keep the guard from being made, and stays closed', () => {
  const { work } = places()
  mkdirSync(join(work, '.git', 'modules', 'lib'), { recursive: true })
  chmodSync(join(work, '.git', 'modules'), 0o000)
  try {
    const profile = macGuard(['/usr/bin/true'], [work]).join(' ')
    expect(profile).toContain(`${join(work, '.git', 'modules').replace(/^\/var\//, '/private/var/')}`)
  } finally {
    chmodSync(join(work, '.git', 'modules'), 0o700)
  }
})

onMac(
  'a link named .git that leads to itself does not keep the guard from being made, and the git folder stays closed',
  () => {
    const { work } = places()
    // The git folder of a project, which every task of it may write in, like for its commits.
    const git = join(work, '.git')
    mkdirSync(join(git, 'objects'), { recursive: true })
    mkdirSync(join(git, 'hooks'))
    writeFileSync(join(git, 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(git, 'config'), '[core]\n')
    // What an agent can do there: ln -s .git "$(git rev-parse --git-common-dir)/.git"
    symlinkSync('.git', join(git, '.git'))
    expect(() => statSync(join(git, '.git'))).toThrow('ELOOP')
    const seen = (path: string) => path.replace(/^\/var\//, '/private/var/')
    const profile = macGuard(['/usr/bin/true'], [git]).join(' ')
    // What starts programs later stays closed, and so does the link itself.
    for (const closed of ['config', 'hooks', '.git']) expect(profile).toContain(`"${seen(join(git, closed))}"`)
    // And the same for the folder of the task above it.
    expect(() => macGuard(['/usr/bin/true'], [work, git])).not.toThrow()
  },
)

test('a folder is plain when it is a folder itself with only folders and files in it, and not more than it may hold', () => {
  const { work } = places()
  const folder = join(work, 'skill')
  const most = { files: 10, bytes: 1_000 }
  expect(notPlainFolder(folder, most)).toBeNull()
  // Folders count like files: SKILL.md, more and more/notes.md are three.
  expect(notPlainFolder(folder, { files: 3, bytes: 1_000 })).toBeNull()
  expect(notPlainFolder(folder, { files: 2, bytes: 1_000 })).toBe('it has more than 2 files and folders')
  for (let n = 0; n < 5; n++) mkdirSync(join(folder, 'more', `empty-${n}`))
  expect(notPlainFolder(folder, { files: 7, bytes: 1_000 })).toBe('it has more than 7 files and folders')
  for (let n = 0; n < 5; n++) rmSync(join(folder, 'more', `empty-${n}`), { recursive: true })
  expect(notPlainFolder(folder, { files: 10, bytes: 5 })).toBe('it is too large')
  expect(notPlainFolder(join(work, 'report.txt'), most)).toBe('it is no folder')
  expect(notPlainFolder(join(work, 'gone'), most)).toBe('it is no folder')
  if (process.platform === 'win32') return
  symlinkSync(folder, join(work, 'link'))
  expect(notPlainFolder(join(work, 'link'), most)).toBe('it is no folder')
  symlinkSync(join(work, 'report.txt'), join(folder, 'more', 'report.txt'))
  expect(notPlainFolder(folder, most)).toBe('it has a link')
  rmSync(join(folder, 'more', 'report.txt'))
  execFileSync('mkfifo', [join(folder, 'more', 'pipe')])
  expect(notPlainFolder(folder, most)).toBe('it has something that is no file')
})

const mode = (path: string) => lstatSync(path).mode & 0o777
const notOnWindows = test.skipIf(process.platform === 'win32')

// A copy with the modes of the agent's folder could not be removed again, and the engine did not start any more.
notOnWindows(
  "the copy of a folder is made anew: its folders can be changed, its files are the user's, and it holds no more than it may",
  async () => {
    const { work, into } = places()
    const skill = join(work, 'skill')
    writeFileSync(join(skill, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 })
    writeFileSync(join(skill, 'open.md'), 'For all', { mode: 0o666 })
    mkdirSync(join(skill, 'ref'))
    writeFileSync(join(skill, 'ref', 'a.md'), 'hi')
    // As an agent can leave them: a folder that may not be changed, and one that may not even be read by others.
    chmodSync(join(skill, 'ref'), 0o500)
    chmodSync(join(skill, 'more'), 0o755)
    onTestFinished(() => chmodSync(join(skill, 'ref'), 0o700))
    const same: Guard = (command) => command
    const copies = {
      'in the guard': () => copyAsAgent(same, 'folder', skill, join(into, 'in the guard'), into),
      'without a guard': () => copyAsAgent(null, 'folder', skill, join(into, 'without a guard'), into),
      'by the engine': () => copyFolder(skill, join(into, 'by the engine')),
    }
    for (const [name, copy] of Object.entries(copies)) {
      expect(await copy(), name).toBe('copied')
      const copied = join(into, name)
      expect(readdirSync(copied).toSorted()).toEqual(['SKILL.md', 'more', 'open.md', 'ref', 'run.sh'])
      expect(readFileSync(join(copied, 'ref', 'a.md'), 'utf8')).toBe('hi')
      for (const folder of ['', 'ref', 'more']) expect(mode(join(copied, folder)), `${name}/${folder}`).toBe(0o700)
      // A file runs when it ran before, and is the user's alone.
      expect(mode(join(copied, 'run.sh'))).toBe(0o700)
      for (const file of ['SKILL.md', 'open.md', join('ref', 'a.md')]) expect(mode(join(copied, file))).toBe(0o600)
      // So it is removed like any folder.
      rmSync(copied, { recursive: true })
    }

    // SKILL.md, more, more/notes.md, open.md, ref, ref/a.md and run.sh are seven, with 65 bytes: not one more of
    // either, and the copy ends where there is more, not after it.
    const bytes = ['SKILL.md', 'more/notes.md', 'open.md', 'ref/a.md', 'run.sh']
      .map((file) => statSync(join(skill, file)).size)
      .reduce((sum, size) => sum + size, 0)
    const most = (files: number, size: number, name: string) =>
      copyAsAgent(same, 'folder', skill, join(into, name), into, { files, bytes: size })
    expect(await most(7, bytes, 'fits')).toBe('copied')
    expect(await most(6, bytes, 'files')).toBe('large')
    expect(await most(7, bytes - 1, 'bytes')).toBe('large')
    expect(await copyFolder(skill, join(into, 'engine'), { files: 6 })).toBe('large')
    mkdirSync(join(skill, 'more', 'deep'))
    for (let n = 0; n < 40; n++) mkdirSync(join(skill, 'more', 'deep', `empty-${n}`))
    expect(await most(20, bytes, 'folders')).toBe('large')
    expect(readdirSync(join(into, 'folders')).length).toBeLessThan(21)
  },
)

notOnWindows(
  'what the engine made is removed whatever was done to it, never through a link, and what cannot go stops nothing',
  async () => {
    const { work, into } = places()
    // What a link in the folder leads to: a folder that may not be changed, with a file in it.
    const victim = join(work, 'victim')
    mkdirSync(victim)
    writeFileSync(join(victim, 'kept.txt'), 'of the user')
    chmodSync(victim, 0o500)
    onTestFinished(() => chmodSync(victim, 0o700))
    const left = join(into, 'left')
    mkdirSync(join(left, 'closed', 'deeper'), { recursive: true })
    mkdirSync(join(left, 'unread'))
    writeFileSync(join(left, 'closed', 'deeper', 'a.md'), 'x')
    writeFileSync(join(left, 'unread', 'b.md'), 'x')
    symlinkSync(victim, join(left, 'link'))
    symlinkSync(join(victim, 'kept.txt'), join(left, 'closed', 'file-link'))
    const locked = [join(left, 'closed', 'locked.md'), join(left, 'closed', 'deeper')]
    writeFileSync(join(left, 'closed', 'locked.md'), 'x')
    chmodSync(join(left, 'closed', 'deeper'), 0o500)
    // Locked, like with "chflags uchg": neither the file nor what is in the folder can be removed, nor its mode changed.
    if (process.platform === 'darwin') for (const path of locked) execFileSync('/usr/bin/chflags', ['uchg', path])
    chmodSync(join(left, 'closed'), 0o500)
    chmodSync(join(left, 'unread'), 0o000)
    // Whatever happens below, the folder of the test goes at its end.
    onTestFinished(() => {
      if (!existsSync(left)) return
      const unlock = () => process.platform === 'darwin' && execFileSync('/usr/bin/chflags', ['-R', 'nouchg', left])
      for (const step of [unlock, () => execFileSync('/bin/chmod', ['-R', 'u+rwx', left]), unlock]) {
        try {
          step()
        } catch {
          // The next step opens what this one could not reach.
        }
      }
    })
    // Root, like in a container, removes it anyway.
    const root = process.getuid?.() === 0
    if (!root) expect(() => rmSync(left, { recursive: true, force: true })).toThrow()
    expect(await removeItself(left)).toBe(true)
    expect(existsSync(left)).toBe(false)
    // The folder behind the link is as it was.
    expect(mode(victim)).toBe(0o500)
    expect(readFileSync(join(victim, 'kept.txt'), 'utf8')).toBe('of the user')
    // A link itself goes, not what it leads to; and nothing there is fine.
    symlinkSync(victim, join(into, 'only-a-link'))
    expect(await removeItself(join(into, 'only-a-link'))).toBe(true)
    expect(readdirSync(victim)).toEqual(['kept.txt'])
    expect(await removeItself(join(into, 'never-there'))).toBe(true)
    // What cannot be removed at all, like in a folder that may not be changed, is said, never thrown.
    if (root) return
    const stuck = join(victim, 'kept.txt')
    expect(await removeItself(stuck)).toBe(false)
    expect(readFileSync(stuck, 'utf8')).toBe('of the user')
  },
)

// On Windows everyone may make a junction, the link to a folder, and a file may be marked as not to be written.
test.runIf(process.platform === 'win32')(
  'on Windows what the engine made is removed with its junctions and files that may not be written, never what a junction leads to',
  async () => {
    const { work, into } = places()
    const victim = join(work, 'victim')
    mkdirSync(join(victim, 'deeper'), { recursive: true })
    writeFileSync(join(victim, 'kept.txt'), 'of the user')
    writeFileSync(join(victim, 'deeper', 'kept.txt'), 'of the user too')
    const left = join(into, 'left')
    mkdirSync(join(left, 'closed', 'deeper'), { recursive: true })
    writeFileSync(join(left, 'closed', 'deeper', 'a.md'), 'x')
    writeFileSync(join(left, 'closed', 'locked.md'), 'x')
    // Like with "attrib +R".
    chmodSync(join(left, 'closed', 'locked.md'), 0o444)
    symlinkSync(victim, join(left, 'junction'), 'junction')
    symlinkSync(join(victim, 'deeper'), join(left, 'closed', 'deeper', 'junction'), 'junction')
    expect(lstatSync(join(left, 'junction')).isSymbolicLink()).toBe(true)
    expect(readdirSync(join(left, 'junction')).toSorted()).toEqual(['deeper', 'kept.txt'])
    expect(await removeItself(left)).toBe(true)
    expect(existsSync(left)).toBe(false)
    const untouched = () => {
      expect(readdirSync(victim).toSorted()).toEqual(['deeper', 'kept.txt'])
      expect(readFileSync(join(victim, 'kept.txt'), 'utf8')).toBe('of the user')
      expect(readFileSync(join(victim, 'deeper', 'kept.txt'), 'utf8')).toBe('of the user too')
    }
    untouched()
    // A junction itself goes, not what it leads to.
    symlinkSync(victim, join(into, 'only-a-junction'), 'junction')
    expect(await removeItself(join(into, 'only-a-junction'))).toBe(true)
    expect(lstatSync(join(into, 'only-a-junction'), { throwIfNoEntry: false })).toBeUndefined()
    untouched()
    // A junction is no plain folder, and nothing in a folder with one is read by the engine outside the guard.
    symlinkSync(victim, join(into, 'again'), 'junction')
    expect(notPlainFolder(join(into, 'again'), { files: 10, bytes: 1_000 })).toBe('it is no folder')
    mkdirSync(join(into, 'with-one'))
    symlinkSync(victim, join(into, 'with-one', 'junction'), 'junction')
    expect(notPlainFolder(join(into, 'with-one'), { files: 10, bytes: 1_000 })).toBe('it has a link')
    // Nor copied through: the copy of a folder leaves its junctions out, and a junction itself is no folder to copy.
    writeFileSync(join(into, 'with-one', 'mine.md'), 'mine')
    expect(await copyFolder(join(into, 'with-one'), join(into, 'copy'))).toBe('copied')
    expect(readdirSync(join(into, 'copy'))).toEqual(['mine.md'])
    expect(await copyFolder(join(into, 'again'), join(into, 'copy-of-a-junction'))).toBe('missing')
    expect(existsSync(join(into, 'copy-of-a-junction'))).toBe(false)
  },
)

onMac(
  'what an agent named is looked at in the data guard: nothing of what is closed to agents is said, not even its size',
  async () => {
    const { data, work, into, key } = places()
    keepUnreadable(key)
    keepPrivate(join(data, 'accounts'))
    writeFileSync(join(into, 'report.txt'), 'made by the agent')
    writeFileSync(join(into, 'key.json'), '{"token":"of the engine"}')
    mkdirSync(join(work, 'shots'))
    symlinkSync(key, join(work, 'notes.json'))
    symlinkSync(join(work, 'report.txt'), join(work, 'link.txt'))
    // A large file of another account, with nothing in it.
    writeFileSync(join(data, 'accounts', 'history.sqlite'), '')
    truncateSync(join(data, 'accounts', 'history.sqlite'), 60 * 1024 * 1024)
    const look = (path: string, like?: string) => lookAsAgent(macGuard, [{ path, like }], 1024).then(([seen]) => seen)
    const report = realpathSync(join(work, 'report.txt'))
    // A file with its size, and whether it has the bytes of a file that the engine kept.
    expect(await look(join(work, 'report.txt'))).toEqual({ kind: 'file', size: 17, real: report, same: false })
    expect(await look(join(work, 'report.txt'), join(into, 'report.txt'))).toMatchObject({ kind: 'file', same: true })
    // By a link, it is the file that the link leads to.
    expect(await look(join(work, 'link.txt'), join(into, 'report.txt'))).toMatchObject({ real: report, same: true })
    writeFileSync(join(work, 'report.txt'), 'made by the agent, and changed')
    expect(await look(join(work, 'report.txt'), join(into, 'report.txt'))).toMatchObject({ size: 30, same: false })
    // As large, with other bytes.
    writeFileSync(join(work, 'report.txt'), 'made by an agent!')
    expect(await look(join(work, 'report.txt'), join(into, 'report.txt'))).toMatchObject({ size: 17, same: false })
    expect(await look(join(work, 'shots'))).toEqual({ kind: 'folder', real: realpathSync(join(work, 'shots')) })
    expect(await look(join(work, 'gone.txt'))).toEqual({ kind: 'missing' })
    // The key, also behind a link, the folder of the accounts and a large file in it: closed, and nothing more is said.
    // The same bytes as the key say nothing either: it is not read.
    for (const closed of [
      key,
      join(work, 'notes.json'),
      join(data, 'accounts'),
      join(data, 'accounts', 'history.sqlite'),
    ])
      expect(await look(closed, join(into, 'key.json')), closed).toEqual({ kind: 'closed' })
    // Many in one go, in their order, and a path of another computer is not even looked at.
    expect(
      (
        await lookAsAgent(
          macGuard,
          [
            { path: key },
            { path: '//server/share/a' },
            { path: join(work, 'shots') },
            { path: join(work, 'gone.txt') },
          ],
          1024,
        )
      ).map(({ kind }) => kind),
    ).toEqual(['closed', 'missing', 'folder', 'missing'])
    // A guard that fails for another reason looks at nothing.
    const broken: Guard = () => {
      throw new Error('ENOTDIR')
    }
    expect(await lookAsAgent(broken, [{ path: join(work, 'report.txt') }], 1024)).toEqual([{ kind: 'failed' }])
  },
)

notOnWindows(
  'a look never waits for a pipe that was put in the place of a file, and reads no more than it may, with a guard or without',
  async () => {
    const { work, into } = places()
    writeFileSync(join(into, 'kept.txt'), 'made')
    execFileSync('mkfifo', [join(work, 'pipe.txt')])
    // A file without an end, like one that a job of the agent still writes: larger than what is compared.
    writeFileSync(join(work, 'huge.bin'), '')
    truncateSync(join(work, 'huge.bin'), 3 * 1024 * 1024 * 1024)
    writeFileSync(join(into, 'huge.bin'), '')
    truncateSync(join(into, 'huge.bin'), 3 * 1024 * 1024 * 1024)
    const guards: (Guard | null)[] = process.platform === 'darwin' ? [null, macGuard] : [null]
    for (const guard of guards) {
      const started = Date.now()
      const seen = await lookAsAgent(
        guard,
        [
          { path: join(work, 'pipe.txt'), like: join(into, 'kept.txt') },
          { path: join(into, 'kept.txt'), like: join(work, 'pipe.txt') },
          { path: join(work, 'huge.bin'), like: join(into, 'huge.bin') },
        ],
        1024 * 1024,
      )
      // The pipe is no file, a file is not like a pipe, and what is larger than a chat keeps is not read at all.
      expect(seen).toMatchObject([
        { kind: 'missing' },
        { kind: 'file', size: 4, same: false },
        { kind: 'file', size: 3 * 1024 * 1024 * 1024, same: false },
      ])
      expect(Date.now() - started).toBeLessThan(20_000)
    }
    // Without a guard nothing is closed to agents: the engine looks itself, in a process of its own.
    expect(await lookAsAgent(null, [{ path: join(into, 'kept.txt'), like: join(into, 'kept.txt') }], 1024)).toEqual([
      { kind: 'file', size: 4, real: realpathSync(join(into, 'kept.txt')), same: true },
    ])
  },
)

test('paths as long as an agent may name them are looked at in goes that fit a command line of Windows, in their order', async () => {
  const { work, into } = places()
  writeFileSync(join(into, 'report.txt'), 'made by the agent')
  // Nearly as long as a path may be on macOS, each compared with a file that is as far away.
  const deep = (root: string, name: string) => join(root, ...Array(150).fill('deep'), name)
  const asked = Array.from({ length: 40 }, (_, n) =>
    n % 13 === 0
      ? { path: join(work, 'report.txt'), like: join(into, 'report.txt') }
      : { path: deep(work, `${n}.txt`), like: deep(into, `${n}.txt`) },
  )
  // A guard that lets everything through, and notes what it is asked to run.
  const goes: string[][] = []
  const guard: Guard = (command) => {
    goes.push(command)
    return command
  }
  const seen = await lookAsAgent(guard, asked, 1024)
  expect(seen.map(({ kind }) => kind)).toEqual(asked.map((_, n) => (n % 13 === 0 ? 'file' : 'missing')))
  expect(seen.filter(({ kind }) => kind === 'file')).toMatchObject(Array(4).fill({ size: 17, same: true }))
  // All of them at once would not fit in the 32 767 letters of a command line of Windows, where the whole look would
  // fail then. Each go fits, with room for what the guard puts in front.
  expect(asked.reduce((all, { path, like }) => all + path.length + like.length, 0)).toBeGreaterThan(32_767)
  expect(goes.length).toBeGreaterThan(1)
  for (const command of goes) expect(command.join(' ').length).toBeLessThan(24_000)
})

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
  // Only as much as is asked for, like the top of a long file.
  expect(readFileItself(report, { most: 4 })).toBe('made')
  expect(readFileItself(report, { most: 0 })).toBe('')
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
