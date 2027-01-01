import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { expect, test } from 'vitest'
import { Backups } from '../src/backups.ts'
import { doubledIn } from '../src/doubles.ts'
import { type Erasing, erase, gitLines, isUntidy } from '../src/erase.ts'
import { Gates, isNoted, unname } from '../src/unnamed.ts'
import { temporaryFolder } from './helpers.ts'

// The copies before each message of a task that the user deleted go from the disk, and never what anything else needs,
// as the owner decided on 2027-01-01. Here in one repository of the backups, and with tasks in `erase-tasks.test.ts`.

const MB = 1024 * 1024
const US = {
  ...{ GIT_AUTHOR_NAME: 'Vecdo', GIT_AUTHOR_EMAIL: 'vecdo@localhost' },
  ...{ GIT_COMMITTER_NAME: 'Vecdo', GIT_COMMITTER_EMAIL: 'vecdo@localhost' },
}

const git = (repository: string, args: string[], input: string | Buffer = '', env = {}) =>
  execFileSync('git', ['--git-dir', repository, ...args], {
    ...{ input, stdio: 'pipe', maxBuffer: 256 * MB },
    env: { ...process.env, ...env },
  })
    .toString()
    .trim()

/** Every object that git finds, also what nothing names. */
const objectsOf = (repository: string) =>
  git(repository, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)']).split('\n')

/** Whether any object has this text, whatever names it. */
const has = (repository: string, text: string) =>
  git(repository, ['cat-file', '--batch-all-objects', '--batch']).includes(text)

const inPacks = (repository: string) => join(repository, 'objects', 'pack')
const packsOf = (repository: string) => readdirSync(inPacks(repository)).filter((name) => name.endsWith('.pack'))

/** Every file of a repository with what is in it, to see that nothing changed. */
const filesOf = (repository: string) =>
  Object.fromEntries(
    readdirSync(repository, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => [join(parentPath, name), readFileSync(join(parentPath, name)).toString('base64')]),
  )

/** All objects of a repository in one pack, as git leaves them after many copies. */
function packAll(repository: string): void {
  git(repository, ['pack-objects', '-q', join(inPacks(repository), 'pack')], `${objectsOf(repository).join('\n')}\n`)
  git(repository, ['prune-packed', '-q'])
}

const secret = () => `never-committed-${randomBytes(16).toString('hex')}`

/** The copy of a repository in the backups, with copies of tasks as `save` makes them. */
function shop(format = 'sha1') {
  const root = temporaryFolder()
  const source = join(root, 'source.git')
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', `--object-format=${format}`, source])
  const commitIn = (
    repository: string,
    files: Record<string, string>,
    parents: string[],
    subject: string,
    env = US,
  ) => {
    const entries = Object.entries(files).map(
      ([name, text]) => `100644 blob ${git(repository, ['hash-object', '-w', '--stdin'], text)}\t${name}\n`,
    )
    const tree = git(repository, ['mktree'], entries.join(''))
    return git(repository, ['commit-tree', tree, ...parents.flatMap((one) => ['-p', one]), '-m', subject], '', env)
  }
  const main = commitIn(source, { 'README.md': '# Shop\n' }, [], 'First')
  git(source, ['update-ref', 'refs/heads/main', main])
  packAll(source)
  const repository = join(root, 'backups', 'shop.git')
  execFileSync('git', ['clone', '--quiet', '--bare', '--local', source, repository])
  git(repository, ['config', 'core.logAllRefUpdates', 'always'])
  const last = new Map<string, string>()
  /** What a task has in its folder before a message. */
  const copy = (task: string, turn: string, files: Record<string, string>) => {
    const before = last.get(task)
    const commit = commitIn(repository, files, [main, ...(before ? [before] : [])], `Before ${turn}`)
    git(repository, ['update-ref', `refs/vecdo/${task}/${turn}`, commit])
    last.set(task, commit)
    return commit
  }
  const textOf = (task: string, turn: string, file: string) =>
    git(repository, ['cat-file', 'blob', `refs/vecdo/${task}/${turn}:${file}`])
  return { root, source, repository, main, commitIn, copy, textOf }
}

const how = (given: Partial<Erasing> = {}): Erasing => ({
  ...{ alone: (work) => work(), free: async () => 1_000_000 * MB, spare: 0, signal: new AbortController().signal },
  ...given,
})

const forget = (repository: string, task: string) => unname(repository, [`refs/vecdo/${task}/`])

test.each(['sha1', 'sha256'])(
  'only what the deleted task needed goes, in files of its own and in packs (%s)',
  async (format) => {
    const { repository, source, main, commitIn, copy, textOf } = shop(format)
    const [packed, loose, shared, others, unknown] = [secret(), secret(), secret(), secret(), secret()]
    copy('gone', 't1', { 'notes.txt': packed, 'both.txt': shared })
    copy('stays', 't1', { 'mine.txt': others, 'both.txt': shared })
    // What nothing names and Vecdo did not make: nobody has proven that it is needless.
    const foreign = commitIn(repository, { 'x.txt': unknown }, [main], 'Before lunch', {
      ...{ GIT_AUTHOR_NAME: 'Somebody', GIT_AUTHOR_EMAIL: 'somebody@example.com' },
      ...{ GIT_COMMITTER_NAME: 'Somebody', GIT_COMMITTER_EMAIL: 'somebody@example.com' },
    })
    packAll(repository)
    copy('gone', 't2', { 'notes.txt': loose })
    const needed = git(repository, ['rev-list', '--objects', '--no-object-names', 'main', 'refs/vecdo/stays/t1'])
    const users = filesOf(source)

    expect(await forget(repository, 'gone')).toBe(true)
    expect(git(repository, ['for-each-ref', 'refs/vecdo/gone/'])).toBe('')
    expect(has(repository, packed)).toBe(true)
    expect(isUntidy(repository)).toBe(true)

    expect(await erase(repository, how())).toBe('done')
    for (const text of [packed, loose]) expect(has(repository, text)).toBe(false)
    for (const text of [shared, others, unknown]) expect(has(repository, text)).toBe(true)
    expect(objectsOf(repository)).toEqual(expect.arrayContaining([...needed.split('\n'), foreign]))
    expect(textOf('stays', 't1', 'both.txt')).toBe(shared)
    git(repository, ['fsck', '--full', '--strict'])
    // The first pack of the backup is a link to this one.
    expect(filesOf(source)).toEqual(users)
    expect(readdirSync(join(repository, '..'))).toEqual(['shop.git'])
    expect(isUntidy(repository)).toBe(false)
  },
)

test('what a name had before is needed as well, and goes with the name', async () => {
  const { repository, main, commitIn, copy } = shop()
  const [rewritten, over] = [secret(), secret()]
  // Somebody rewrote a branch: only its log has the commit from before, and Undo takes it from there.
  const was = commitIn(repository, { 'work.txt': rewritten }, [main], 'Work')
  git(repository, ['update-ref', 'refs/heads/feature', was])
  git(repository, ['update-ref', 'refs/heads/feature', main])
  // The task that goes began there, so its copies lead to that commit too.
  const began = commitIn(repository, { 'work.txt': rewritten }, [was], 'Before t0')
  git(repository, ['update-ref', 'refs/vecdo/gone/t0', began])
  // And a copy that was made twice under one name.
  copy('gone', 't1', { 'notes.txt': over })
  git(repository, ['update-ref', 'refs/vecdo/gone/t1', commitIn(repository, { a: 'b' }, [main], 'Before t1')])
  packAll(repository)
  await forget(repository, 'gone')
  await erase(repository, how())
  expect(has(repository, over)).toBe(false)
  expect(has(repository, rewritten)).toBe(true)
  expect(git(repository, ['rev-parse', 'feature@{1}'])).toBe(was)
})

test('the copies of a task that an older Vecdo deleted go as well, by who made them', async () => {
  const { repository, copy } = shop()
  const [first, second, others] = [secret(), secret(), secret()]
  copy('gone', 't1', { 'notes.txt': first })
  copy('gone', 't2', { 'notes.txt': second })
  copy('stays', 't1', { 'mine.txt': others })
  packAll(repository)
  // As it was before: only the names went, and nobody wrote down what they led to.
  for (const turn of ['t1', 't2']) git(repository, ['update-ref', '-d', `refs/vecdo/gone/${turn}`])
  expect(isUntidy(repository)).toBe(true)
  await erase(repository, how())
  for (const text of [first, second]) expect(has(repository, text)).toBe(false)
  expect(has(repository, others)).toBe(true)
  expect(isUntidy(repository)).toBe(false)
})

test('a pack for which the disk has no room waits, with all that is in it', async () => {
  const { repository, copy } = shop()
  const [packed, loose, others] = [secret(), secret(), secret()]
  copy('gone', 't1', { 'notes.txt': packed })
  copy('stays', 't1', { 'mine.txt': others })
  packAll(repository)
  copy('gone', 't2', { 'notes.txt': loose })
  await forget(repository, 'gone')
  const full = how({ free: async () => 10 * MB, spare: 10 * MB })
  const packs = packsOf(repository)
  for (let n = 0; n < 2; n++) {
    expect(await erase(repository, full)).toBe('room')
    // What needs no room went at once.
    expect([has(repository, packed), has(repository, loose)]).toEqual([true, false])
    expect(packsOf(repository)).toEqual(packs)
    expect(isUntidy(repository)).toBe(true)
  }
  // Nobody can tell how much there is.
  expect(await erase(repository, how({ free: async () => null }))).toBe('room')
  expect(await erase(repository, how({ free: async () => 11 * MB, spare: 10 * MB }))).toBe('done')
  expect([has(repository, packed), has(repository, others)]).toEqual([false, true])
  git(repository, ['fsck', '--full', '--strict'])
})

test('a pack of which nothing stays needs no room', async () => {
  const { repository, copy } = shop()
  const text = secret()
  const before = objectsOf(repository)
  copy('gone', 't1', { 'notes.txt': text })
  const own = objectsOf(repository).filter((object) => !before.includes(object))
  git(repository, ['pack-objects', '-q', join(inPacks(repository), 'pack')], `${own.join('\n')}\n`)
  git(repository, ['prune-packed', '-q'])
  expect(packsOf(repository)).toHaveLength(2)
  await forget(repository, 'gone')
  expect(await erase(repository, how({ free: async () => 0, spare: MB }))).toBe('done')
  expect(packsOf(repository)).toHaveLength(1)
  expect(has(repository, text)).toBe(false)
})

test.each(['before', 'after'])(
  'an engine that ends at any moment leaves all that is needed, and the next one goes on (%s)',
  async (when) => {
    const { repository, copy, textOf } = shop()
    const [packed, loose, others] = [secret(), secret(), secret()]
    copy('gone', 't1', { 'notes.txt': packed })
    copy('stays', 't1', { 'mine.txt': others })
    packAll(repository)
    copy('gone', 't2', { 'notes.txt': loose })
    await forget(repository, 'gone')
    let ends = 0
    // Twice at each, because what has gone already leaves less to do the next time.
    for (let run = 0; ; run++) {
      const at = Math.floor(run / 2)
      const end = new AbortController()
      let calls = 0
      const work = async <T>(one: () => Promise<T>) => {
        const isNow = calls++ === at
        if (isNow && when === 'before') end.abort()
        const did = await one()
        if (isNow) end.abort()
        return did
      }
      const packs = packsOf(repository)
      const ended = await erase(repository, how({ alone: work, signal: end.signal })).then(
        () => false,
        () => true,
      )
      expect(textOf('stays', 't1', 'mine.txt')).toBe(others)
      git(repository, ['fsck', '--full', '--strict'])
      expect(readdirSync(join(repository, '..'))).toEqual(['shop.git'])
      if (!ended) break
      ends++
      // No pack was half changed: the old one is there, or one without what goes.
      expect(packsOf(repository)).toEqual(packs)
      expect(isUntidy(repository)).toBe(true)
    }
    expect(ends).toBeGreaterThan(1)
    for (const text of [packed, loose]) expect(has(repository, text)).toBe(false)
    expect(isUntidy(repository)).toBe(false)
  },
)

test('whoever ends a git waits until all that it started has ended too', async () => {
  const { root, repository } = shop()
  const late = join(repository, 'late')
  const end = new AbortController()
  // A git that starts another program, which does not listen at first, as the git.exe of Windows starts the real one.
  const isWindows = process.platform === 'win32'
  const slow = `alias.slow=!trap '' TERM; echo begun; sleep ${isWindows ? 30 : 1}; echo late > "${late.replaceAll('\\', '/')}"`
  const ended = gitLines(repository, ['-c', slow, 'slow'], [], end.signal, (line) => line === 'begun' && end.abort())
  await expect(ended).rejects.toThrow()
  // Windows ends all of it at once, with its job.
  expect(existsSync(late)).toBe(!isWindows)
  // And it does not let go of a folder in which a program still works.
  rmSync(root, { recursive: true, maxRetries: 5 })
  expect(existsSync(root)).toBe(false)
})

test.each(['half of a pack', 'a whole pack'])('one that is ended while git writes leaves not %s', async (what) => {
  const { repository, copy, textOf } = shop()
  const [others, later] = [secret(), secret()]
  const gone = copy('gone', 't1', { 'notes.txt': secret() })
  copy('stays', 't1', { 'mine.txt': others })
  const all = objectsOf(repository)
  packAll(repository)
  await forget(repository, 'gone')
  const files = readdirSync(inPacks(repository))
  const goes = git(repository, ['rev-list', '--objects', gone, '^main']).split('\n')
  const stays = all.filter((object) => !goes.some((line) => line.startsWith(object)))
  const write = (objects: string[]) =>
    git(repository, ['pack-objects', '-q', join(inPacks(repository), 'pack')], `${objects.join('\n')}\n`)
  let theirs = ''
  const end = new AbortController()
  // Right after git has begun with the new pack. It leaves it unfinished then, or still finishes it, as on Windows, where
  // ending it takes a moment. And another task has got a pack of its own meanwhile, with one object that is only there.
  end.signal.addEventListener('abort', () => {
    if (what === 'half of a pack') writeFileSync(join(inPacks(repository), 'tmp_pack_half'), 'half')
    else expect(files.join()).not.toContain(write(stays))
    const commit = copy('later', 't1', { 'mine.txt': later })
    theirs = write([...stays, ...git(repository, ['rev-list', '--objects', '--no-object-names', commit]).split('\n')])
    git(repository, ['prune-packed', '-q'])
  })
  const free = async () => {
    setTimeout(() => end.abort(), 0)
    return 1_000_000 * MB
  }
  await expect(erase(repository, how({ signal: end.signal, free }))).rejects.toThrow()
  const left = readdirSync(inPacks(repository)).filter((name) => !name.includes(theirs))
  expect(left.sort()).toEqual(files.sort())
  expect(textOf('stays', 't1', 'mine.txt')).toBe(others)
  expect(textOf('later', 't1', 'mine.txt')).toBe(later)
  git(repository, ['fsck', '--full', '--strict'])
})

test('one that was killed between the new pack and the end of the old one goes on', async () => {
  const { repository, copy, textOf } = shop()
  const [packed, others] = [secret(), secret()]
  copy('gone', 't1', { 'notes.txt': packed })
  copy('stays', 't1', { 'mine.txt': others })
  packAll(repository)
  await forget(repository, 'gone')
  // The new pack is there, and only the first file of the old one has moved.
  const [old = ''] = packsOf(repository).filter((name) =>
    git(repository, ['verify-pack', '-v', join(inPacks(repository), name.replace('.pack', '.idx'))]).includes(
      git(repository, ['rev-parse', 'refs/vecdo/stays/t1']),
    ),
  )
  const aside = join(repository, '..', 'aside')
  let moved = false
  const end = new AbortController()
  const killed = how({
    alone: async (work) => {
      if (!moved && packsOf(repository).length > 2) {
        mkdirSync(aside)
        renameSync(join(inPacks(repository), old), join(aside, old))
        moved = true
        end.abort()
      }
      return work()
    },
    signal: end.signal,
  })
  await expect(erase(repository, killed)).rejects.toThrow()
  expect(moved).toBe(true)
  rmSync(aside, { recursive: true })
  expect(textOf('stays', 't1', 'mine.txt')).toBe(others)
  expect(await erase(repository, how())).toBe('done')
  expect(has(repository, packed)).toBe(false)
  expect(textOf('stays', 't1', 'mine.txt')).toBe(others)
  git(repository, ['fsck', '--full', '--strict'])
})

test.each(['in files of their own', 'in a pack'])('what another copy names meanwhile stays (%s)', async (where) => {
  const { repository, copy, textOf } = shop()
  const [same, mine] = [secret(), secret()]
  copy('gone', 't1', { 'notes.txt': same, 'mine.txt': mine })
  copy('stays', 't1', { 'a.txt': 'a' })
  if (where === 'in a pack') packAll(repository)
  await forget(repository, 'gone')
  let calls = 0
  const meanwhile = how({
    // Right before something goes, a message of another task has the same file: git finds it there and writes nothing.
    alone: async (work) => {
      if (calls++ === 1) copy('stays', 't2', { 'same.txt': same })
      return work()
    },
  })
  expect(await erase(repository, meanwhile)).toBe('done')
  expect(textOf('stays', 't2', 'same.txt')).toBe(same)
  expect(has(repository, mine)).toBe(false)
  git(repository, ['fsck', '--full', '--strict'])
})

test('a task that is deleted while another one goes is not forgotten', async () => {
  const { repository, copy } = shop()
  const [first, second] = [secret(), secret()]
  copy('gone', 't1', { 'notes.txt': first })
  copy('later', 't1', { 'notes.txt': second })
  await forget(repository, 'gone')
  let calls = 0
  const meanwhile = how({
    alone: async (work) => {
      if (calls++ === 1) await forget(repository, 'later')
      return work()
    },
  })
  await erase(repository, meanwhile)
  expect([has(repository, first), has(repository, second)]).toEqual([false, true])
  expect(isUntidy(repository)).toBe(true)
  await erase(repository, how())
  expect(has(repository, second)).toBe(false)
  expect(isUntidy(repository)).toBe(false)
})

test('nothing goes where git cannot tell what is needed', async () => {
  const { repository, copy } = shop()
  const text = secret()
  copy('gone', 't1', { 'notes.txt': text })
  const other = copy('stays', 't1', { 'mine.txt': 'mine' })
  await forget(repository, 'gone')
  const loose = (object: string) => join(repository, 'objects', object.slice(0, 2), object.slice(2))

  // A folder of a copy that stays is missing, so nobody knows which files were in it.
  const tree = git(repository, ['rev-parse', `${other}^{tree}`])
  const kept = readFileSync(loose(tree))
  rmSync(loose(tree))
  const before = objectsOf(repository)
  await expect(erase(repository, how())).rejects.toThrow(tree)
  expect(objectsOf(repository)).toEqual(before)
  writeFileSync(loose(tree), kept, { mode: 0o444 })

  // A name that leads to nothing.
  const broken = join(repository, 'refs', 'vecdo', 'stays', 'broken')
  writeFileSync(broken, `${'1'.repeat(40)}\n`)
  await expect(erase(repository, how())).rejects.toThrow()
  expect(has(repository, text)).toBe(true)
  rmSync(broken)

  // No name at all, as in a folder that is damaged.
  const empty = join(temporaryFolder(), 'empty.git')
  execFileSync('git', ['init', '--quiet', '--bare', empty])
  await expect(erase(empty, how())).rejects.toThrow('Nothing has a name')

  expect(await erase(repository, how())).toBe('done')
  expect(has(repository, text)).toBe(false)
})

test('a file that is missing, as in a clone that leaves files on its server, holds nothing up', async () => {
  const { repository, copy } = shop()
  const text = secret()
  copy('gone', 't1', { 'notes.txt': text })
  copy('stays', 't1', { 'mine.txt': 'on the server' })
  await forget(repository, 'gone')
  const file = git(repository, ['rev-parse', 'refs/vecdo/stays/t1:mine.txt'])
  rmSync(join(repository, 'objects', file.slice(0, 2), file.slice(2)))
  expect(await erase(repository, how())).toBe('done')
  expect(has(repository, text)).toBe(false)
})

test('a list of a pack that Vecdo cannot read is never taken for one without these objects', async () => {
  const { repository, copy } = shop()
  const text = secret()
  copy('gone', 't1', { 'notes.txt': text })
  await forget(repository, 'gone')
  writeFileSync(join(inPacks(repository), `pack-${'a'.repeat(40)}.idx`), 'of another kind')
  writeFileSync(join(inPacks(repository), `pack-${'a'.repeat(40)}.pack`), '')
  await expect(erase(repository, how())).rejects.toThrow()
})

test('what goes is not found by a list of git over its packs, and what git left unfinished goes too', async () => {
  const { repository, copy, textOf } = shop()
  const [text, others] = [secret(), secret()]
  copy('gone', 't1', { 'notes.txt': text })
  copy('stays', 't1', { 'mine.txt': others })
  packAll(repository)
  git(repository, ['multi-pack-index', 'write'])
  git(repository, ['commit-graph', 'write', '--reachable'])
  await forget(repository, 'gone')
  await erase(repository, how())
  expect(has(repository, text)).toBe(false)
  expect(textOf('stays', 't1', 'mine.txt')).toBe(others)
  git(repository, ['fsck', '--full', '--strict'])
  expect(await doubledIn(repository)).toMatchObject({ bytes: 0 })
})

test('a large file in the same pack is copied as it is', async () => {
  const { repository, copy, textOf } = shop()
  const text = secret()
  const film = randomBytes(8 * MB).toString('hex')
  copy('gone', 't1', { 'notes.txt': text, 'film.txt': film })
  copy('stays', 't1', { 'film.txt': film })
  packAll(repository)
  await forget(repository, 'gone')
  const size = () => packsOf(repository).reduce((sum, name) => sum + statSync(join(inPacks(repository), name)).size, 0)
  const before = size()
  await erase(repository, how())
  expect(Math.abs(size() - before)).toBeLessThan(10_000)
  expect(textOf('stays', 't1', 'film.txt')).toBe(film)
  expect(has(repository, text)).toBe(false)
})

test('a name is taken away at once, and what it led to is written down before', async () => {
  const { repository, main, copy } = shop()
  const commit = copy('gone', 't1', { a: 'a' })
  expect(await forget(repository, 'not-there')).toBe(false)
  expect(isNoted(repository, 'tips')).toBe(false)
  await forget(repository, 'gone')
  expect(readFileSync(join(repository, 'vecdo', 'tips'), 'utf8')).toBe(`${commit}\n`)
  // A branch goes by its whole name, and not with those below it.
  git(repository, ['update-ref', 'refs/heads/vecdo/pay/later', main])
  expect(await unname(repository, ['refs/heads/vecdo/pay'])).toBe(false)
  // A line that was cut off, or that somebody else wrote, names nothing.
  appendFileSync(join(repository, 'vecdo', 'tips'), `${commit.slice(3)}\n--all\n`)
  expect(await erase(repository, how())).toBe('done')
  expect(existsSync(join(repository, 'vecdo', 'tips'))).toBe(false)
})

test('copies of a task that has left stay, until the user deletes it', async () => {
  const { root, repository, copy } = shop()
  const text = secret()
  copy('moved', 't1', { 'notes.txt': text })
  const backups = new Backups(join(root, 'backups'))
  const heard: string[] = []
  backups.useEraser((name) => heard.push(name))
  const kept = {
    ...{ backup: 'shop', source: root, path: root, branch: 'vecdo/moved', workspaceId: 'moved' },
    ...{ scratch: 'moved', plain: false },
  }
  await backups.leave(kept)
  expect(await backups.has(kept, 't1')).toBe(false)
  await backups.forgetDeleted('shop', () => false)
  await erase(repository, how())
  expect(has(repository, text)).toBe(true)
  expect(heard).toEqual([])
  await backups.forgetDeleted('shop', (id) => id === 'moved')
  expect(heard).toEqual([basename(repository, '.git')])
  await erase(repository, how())
  expect(has(repository, text)).toBe(false)
})

test('who has a repository alone waits for those who use it, and they for it', async () => {
  const gates = new Gates()
  const said: string[] = []
  const held = () => {
    let end = () => {}
    const until = new Promise<void>((resolve) => {
      end = resolve
    })
    return { until, end }
  }
  const [first, alone] = [held(), held()]
  const rest = () => new Promise((resolve) => setImmediate(resolve))
  const using = gates.using('shop', async () => {
    said.push('copies')
    await first.until
    // A copy may look at another one while somebody waits.
    await gates.using('shop', async () => void said.push('looks'))
  })
  const erases = gates.alone('shop', async () => {
    said.push('erases')
    await alone.until
    said.push('erased')
  })
  await gates.using('other', async () => void said.push('elsewhere'))
  await rest()
  expect(said).toEqual(['copies', 'elsewhere'])
  first.end()
  await using
  await rest()
  const later = gates.using('shop', async () => void said.push('later'))
  await rest()
  expect(said).toEqual(['copies', 'elsewhere', 'looks', 'erases'])
  alone.end()
  await Promise.all([erases, later])
  expect(said).toEqual(['copies', 'elsewhere', 'looks', 'erases', 'erased', 'later'])
  // One that fails lets the others go on.
  await expect(gates.alone('shop', () => Promise.reject(new Error('no')))).rejects.toThrow('no')
  await gates.using('shop', async () => {})
})
