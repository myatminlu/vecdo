import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// What Vecdo puts into a folder without git, or takes out again, takes the place of what is there only once it is whole.

/**
 * What this computer refuses for now: links, with a code like a Windows without its Developer Mode has it, room for a file, or to move
 * something, like while a program holds it.
 */
const refuses = vi.hoisted(() => ({ links: '', room: false, move: (_from: string, _to: string): boolean => false }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const failed = (code: string, syscall: string) =>
    Object.assign(new Error(`${code}: no, ${syscall}`), { code, syscall })
  return {
    ...fs,
    symlinkSync: (...args: Parameters<typeof fs.symlinkSync>) => {
      if (refuses.links) throw failed(refuses.links, 'symlink')
      fs.symlinkSync(...args)
    },
    renameSync: (...args: Parameters<typeof fs.renameSync>) => {
      if (refuses.move(String(args[0]), String(args[1]))) throw failed('EPERM', 'rename')
      fs.renameSync(...args)
    },
    writeSync: (...args: Parameters<typeof fs.writeSync>) => {
      if (refuses.room && String(args[1]).startsWith('Too big')) throw failed('ENOSPC', 'write')
      return fs.writeSync(...args)
    },
  }
})

/** A folder without git with what `fill` makes in it, and the copy of a task of it. */
async function setup(fill: (folder: string) => void) {
  const allowed = { ...refuses }
  onTestFinished(() => void Object.assign(refuses, allowed))
  const folder = join(temporaryFolder(), 'Reports')
  mkdirSync(folder)
  fill(folder)
  const echo = echoAdapter({ delayMs: 0 })
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  const { id: projectId } = await client.request('project.add', { id: randomUUID(), path: folder })
  const { id, path: copy } = await client.request('workspace.create', { id: randomUUID(), projectId, name: 'Write' })
  return {
    ...{ folder, copy },
    put: (keep?: Record<string, 'folder' | 'task'>) => client.request('workspace.apply', { id, ...(keep && { keep }) }),
    takeOut: (keep?: Record<string, 'folder' | 'before'>) =>
      client.request('workspace.unapply', { id, ...(keep && { keep }) }),
    /** git in the copy, as the agent of the task may use it. */
    inCopy: (args: string[], input?: string) =>
      execFileSync('git', ['-C', copy, ...args], { input })
        .toString()
        .trim(),
  }
}

// Each change here has another size than what was there: git may not see one of the same size within the same second.

/** Changes where a link of the copy leads. Git for Windows has it there as a file with that text. */
function lead(link: string, target: string) {
  if (!lstatSync(link).isSymbolicLink()) return writeFileSync(link, target)
  rmSync(link)
  symlinkSync(target, link)
}

/** Every file and link in a folder, also those that Vecdo makes for a moment, but not what is where a link leads. */
const all = (folder: string, inside = ''): string[] =>
  readdirSync(join(folder, inside), { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${inside}${entry.name}`
      return entry.isDirectory() ? all(folder, `${path}/`) : [path]
    })
    .sort()

/** What is told of a file that was to be removed while another one could not be written. */
const waits = 'it is to be removed, but stays until the others are written'
const noLinks = expect.stringMatching(
  process.platform === 'win32' ? /it is a link, .* Developer Mode/ : /does not allow it, or a program holds it/,
)

const text = (...path: string[]) => readFileSync(join(...path), 'utf8')
/** Where a link leads, as git writes it. */
const leads = (...path: string[]) => readlinkSync(join(...path)).replaceAll('\\', '/')

test('a link that the system itself cannot make leaves what was there, and the other files go on', async () => {
  const { folder, copy, put, takeOut, inCopy } = await setup((folder) => {
    for (const name of ['a.md', 'shortcut', 'z.md']) writeFileSync(join(folder, name), `Old ${name}`)
  })
  for (const name of ['a.md', 'z.md']) writeFileSync(join(copy, name), `Newer ${name}`)
  // Longer than any system lets a link be. Git keeps it as a link, with the file that stands for it in the copy.
  const long = 'x'.repeat(40_000)
  writeFileSync(join(copy, 'shortcut'), long)
  inCopy(['config', 'core.symlinks', 'false'])
  inCopy(['update-index', '--cacheinfo', `120000,${inCopy(['hash-object', '-w', '--stdin'], long)},shortcut`])

  const done = await put()
  expect(done).toEqual({
    written: ['a.md', 'z.md'],
    removed: [],
    conflicts: [],
    failed: [{ path: 'shortcut', why: expect.any(String) }],
  })
  // Why, and not the whole of what the system says, which has all of the link in it.
  expect(done.failed?.[0]?.why.length).toBeLessThan(200)
  expect(readdirSync(folder).sort()).toEqual(['a.md', 'shortcut', 'z.md'])
  expect(['a.md', 'shortcut', 'z.md'].map((name) => text(folder, name))).toEqual([
    'Newer a.md',
    'Old shortcut',
    'Newer z.md',
  ])
  // Nothing more can be done the second time, which does not forget what the first one did.
  expect(await put()).toMatchObject({ written: [], failed: [{ path: 'shortcut' }] })
  expect(await takeOut()).toEqual({ written: ['a.md', 'z.md'], removed: [], conflicts: [] })
  expect(['a.md', 'shortcut', 'z.md'].map((name) => text(folder, name))).toEqual([
    'Old a.md',
    'Old shortcut',
    'Old z.md',
  ])
}, 60_000)

test('where nobody may make a link the old one stays, also when it is broken or leads to a folder', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    for (const name of ['january', 'february']) {
      mkdirSync(join(folder, name))
      writeFileSync(join(folder, name, 'report.md'), name)
    }
    symlinkSync('january', join(folder, 'month'))
    symlinkSync('nowhere', join(folder, 'broken'))
  })
  lead(join(copy, 'month'), 'february')
  lead(join(copy, 'broken'), 'february')
  writeFileSync(join(copy, 'new.md'), 'New')
  const old = () => {
    expect([leads(folder, 'month'), leads(folder, 'broken')]).toEqual(['january', 'nowhere'])
    expect(text(folder, 'month', 'report.md')).toBe('january')
  }
  const names = ['broken', 'february', 'january', 'month', 'new.md']
  const failed = [
    { path: 'broken', why: noLinks },
    { path: 'month', why: noLinks },
  ]

  refuses.links = 'EPERM'
  expect(await put()).toEqual({ written: ['new.md'], removed: [], conflicts: [], failed })
  old()
  expect(readdirSync(folder).sort()).toEqual(names)

  // Once links can be made, putting it in again does the rest.
  refuses.links = ''
  expect(await put()).toEqual({ written: ['broken', 'month'], removed: [], conflicts: [] })
  expect([leads(folder, 'month'), leads(folder, 'broken')]).toEqual(['february', 'february'])
  expect(text(folder, 'month', 'report.md')).toBe('february')
  expect(readdirSync(folder).sort()).toEqual(names)

  // The same for taking it out, which can be tried again too, and takes out what both have put in.
  refuses.links = 'EPERM'
  expect(await takeOut()).toEqual({
    ...{ written: [], removed: [], conflicts: [] },
    failed: [...failed, { path: 'new.md', why: waits }],
  })
  expect(text(folder, 'month', 'report.md')).toBe('february')
  expect(readdirSync(folder).sort()).toEqual(names)
  refuses.links = ''
  expect(await takeOut()).toEqual({ written: ['broken', 'month'], removed: ['new.md'], conflicts: [] })
  old()
  expect(readdirSync(folder).sort()).toEqual(names.filter((name) => name !== 'new.md'))
  await expect(takeOut()).rejects.toThrow('Nothing of Write is in the folder to be taken out again')
}, 60_000)

test('on a full disk the file of the user stays', async () => {
  const { folder, copy, put } = await setup((folder) => writeFileSync(join(folder, 'film.txt'), 'Of the user'))
  writeFileSync(join(copy, 'film.txt'), 'Too big')
  refuses.room = true
  expect(await put()).toMatchObject({ written: [], failed: [{ path: 'film.txt', why: 'the disk is full' }] })
  expect(readdirSync(folder)).toEqual(['film.txt'])
  expect(text(folder, 'film.txt')).toBe('Of the user')
}, 60_000)

test('a file takes the place of a link or of a file only to read, and nothing goes where a link leads', async () => {
  const outside = temporaryFolder()
  mkdirSync(join(outside, 'photos'))
  writeFileSync(join(outside, 'photos', 'cat.txt'), 'Cat')
  writeFileSync(join(outside, 'diary.txt'), 'Diary')
  const { folder, copy, put, takeOut } = await setup((folder) => {
    symlinkSync(join(outside, 'photos'), join(folder, 'photos'))
    symlinkSync(join(outside, 'diary.txt'), join(folder, 'diary.txt'))
    writeFileSync(join(folder, 'fixed.txt'), 'Fixed')
    chmodSync(join(folder, 'fixed.txt'), 0o444)
  })
  // Each a file of its own in the copy, which git tells from the link that was there.
  execFileSync('git', ['-C', copy, 'rm', '--quiet', '--cached', 'photos', 'diary.txt'])
  for (const name of ['photos', 'diary.txt', 'fixed.txt']) {
    rmSync(join(copy, name), { force: true })
    writeFileSync(join(copy, name), `Newer ${name}`)
  }
  expect(await put()).toEqual({ written: ['diary.txt', 'fixed.txt', 'photos'], removed: [], conflicts: [] })
  for (const name of ['photos', 'diary.txt', 'fixed.txt']) {
    expect(lstatSync(join(folder, name)).isFile()).toBe(true)
    expect(text(folder, name)).toBe(`Newer ${name}`)
  }
  expect(await takeOut()).toEqual({ written: ['fixed.txt', 'diary.txt', 'photos'], removed: [], conflicts: [] })
  expect(text(folder, 'photos', 'cat.txt')).toBe('Cat')
  expect(readdirSync(folder).sort()).toEqual(['diary.txt', 'fixed.txt', 'photos'])
  expect([text(outside, 'photos', 'cat.txt'), text(outside, 'diary.txt')]).toEqual(['Cat', 'Diary'])
}, 60_000)

test('a folder of the user in the place of a file or a link stays, unless it is empty', async () => {
  const { folder, copy, put } = await setup((folder) => {
    symlinkSync('nowhere', join(folder, 'link'))
    for (const name of ['empty', 'full']) writeFileSync(join(folder, name), `Old ${name}`)
  })
  lead(join(copy, 'link'), 'elsewhere')
  for (const name of ['empty', 'full']) writeFileSync(join(copy, name), `Newer ${name}`)
  for (const name of ['link', 'empty', 'full']) {
    rmSync(join(folder, name))
    mkdirSync(join(folder, name))
  }
  for (const name of ['link', 'full']) writeFileSync(join(folder, name, 'mine.txt'), 'Of the user')
  expect((await put()).conflicts).toEqual(['empty', 'full', 'link'])
  const why = 'a folder with other files is in its place'
  expect(await put({ link: 'task', empty: 'task', full: 'task' })).toEqual({
    ...{ written: ['empty'], removed: [], conflicts: [] },
    failed: [
      { path: 'full', why },
      { path: 'link', why },
    ],
  })
  expect(text(folder, 'empty')).toBe('Newer empty')
  for (const name of ['link', 'full']) expect(text(folder, name, 'mine.txt')).toBe('Of the user')
}, 60_000)

test('a link to a folder that comes with it leads there, and a new name in other letters is not removed', async () => {
  const { folder, copy, put } = await setup((folder) => writeFileSync(join(folder, 'plan.md'), 'Plan'))
  mkdirSync(join(copy, 'reports'))
  writeFileSync(join(copy, 'reports', 'may.md'), 'May')
  symlinkSync('reports', join(copy, 'latest'))
  // On a disk of a Mac or of Windows, `Plan.md` is the same file as `plan.md`.
  rmSync(join(copy, 'plan.md'))
  execFileSync('git', ['-C', copy, 'rm', '--quiet', '--cached', 'plan.md'])
  writeFileSync(join(copy, 'Plan.md'), 'Plan')
  expect(await put()).toEqual({
    written: ['Plan.md', 'reports/may.md', 'latest'],
    removed: ['plan.md'],
    conflicts: [],
  })
  expect(text(folder, 'latest', 'may.md')).toBe('May')
  expect(text(folder, 'Plan.md')).toBe('Plan')
  expect(readdirSync(folder).sort()).toEqual(['Plan.md', 'latest', 'reports'])
}, 60_000)

test('a new name that cannot be written leaves the old one, of a file and of a link, in and out', async () => {
  const { folder, put, takeOut, inCopy } = await setup((folder) => {
    writeFileSync(join(folder, 'film.txt'), 'Too big')
    writeFileSync(join(folder, 'other.txt'), 'Other')
    mkdirSync(join(folder, 'january'))
    writeFileSync(join(folder, 'january', 'report.md'), 'January')
    symlinkSync('january', join(folder, 'month'))
  })
  inCopy(['mv', 'film.txt', 'movie.txt'])
  inCopy(['mv', 'month', 'winter'])
  inCopy(['mv', 'other.txt', 'another.txt'])
  const old = () => {
    expect(text(folder, 'film.txt')).toBe('Too big')
    expect([leads(folder, 'month'), text(folder, 'month', 'report.md')]).toEqual(['january', 'January'])
  }

  Object.assign(refuses, { links: 'EPERM', room: true })
  expect(await put()).toEqual({
    ...{ written: ['another.txt'], removed: [], conflicts: [] },
    failed: [
      { path: 'movie.txt', why: 'the disk is full' },
      { path: 'winter', why: noLinks },
      ...['film.txt', 'month', 'other.txt'].map((path) => ({ path, why: waits })),
    ],
  })
  old()
  expect(all(folder)).toEqual(['another.txt', 'film.txt', 'january/report.md', 'month', 'other.txt'])

  Object.assign(refuses, { links: '', room: false })
  expect(await put()).toEqual({
    ...{ written: ['movie.txt', 'winter'], removed: ['film.txt', 'month', 'other.txt'], conflicts: [] },
  })
  const after = ['another.txt', 'january/report.md', 'movie.txt', 'winter']
  expect(all(folder)).toEqual(after)
  expect([text(folder, 'movie.txt'), leads(folder, 'winter')]).toEqual(['Too big', 'january'])

  // Taking it out writes the old names first, and removes the new ones only when these are there.
  Object.assign(refuses, { links: 'EPERM', room: true })
  const out = await takeOut()
  expect(out).toMatchObject({ written: ['other.txt'], removed: [], conflicts: [] })
  expect(out.failed?.map(({ path }) => path).sort()).toEqual([
    'another.txt',
    'film.txt',
    'month',
    'movie.txt',
    'winter',
  ])
  expect(all(folder)).toEqual([...after, 'other.txt'].sort())
  expect([text(folder, 'movie.txt'), leads(folder, 'winter')]).toEqual(['Too big', 'january'])

  Object.assign(refuses, { links: '', room: false })
  expect((await takeOut()).failed).toBeUndefined()
  old()
  expect(all(folder)).toEqual(['film.txt', 'january/report.md', 'month', 'other.txt'])
}, 60_000)

test('a name in other letters leaves the old one when it cannot be written, and is there in its letters else', async () => {
  const { folder, put, takeOut, inCopy } = await setup((folder) => {
    writeFileSync(join(folder, 'plan.md'), 'Too big')
    symlinkSync('plan.md', join(folder, 'latest'))
    mkdirSync(join(folder, 'docs'))
    writeFileSync(join(folder, 'docs', 'read.md'), 'Read')
  })
  // In two steps, as git moves nothing over the same name in other letters where the disk takes both for one.
  for (const [from = '', to = ''] of [
    ['plan.md', 'Plan.md'],
    ['latest', 'Latest'],
    ['docs', 'Docs'],
  ]) {
    inCopy(['mv', from, `${from}-moved`])
    inCopy(['mv', `${from}-moved`, to])
  }
  const [before, after] = [
    ['docs/read.md', 'latest', 'plan.md'],
    ['Docs/read.md', 'Latest', 'Plan.md'],
  ]
  Object.assign(refuses, { links: 'EPERM', room: true })
  const done = await put()
  expect(done.failed).toEqual(
    expect.arrayContaining([
      { path: 'Plan.md', why: 'the disk is full' },
      { path: 'plan.md', why: waits },
      { path: 'latest', why: waits },
    ]),
  )
  expect(text(folder, 'plan.md')).toBe('Too big')
  expect(leads(folder, 'latest')).toBe('plan.md')
  expect(all(folder)).toEqual(expect.arrayContaining(['latest', 'plan.md']))

  Object.assign(refuses, { links: '', room: false })
  expect((await put()).failed).toBeUndefined()
  expect(all(folder)).toEqual(after)
  expect([text(folder, 'Plan.md'), leads(folder, 'Latest'), text(folder, 'Docs', 'read.md')]).toEqual([
    ...['Too big', 'plan.md', 'Read'],
  ])
  // All of it is there, so there is nothing more to put in, also where the disk takes both names for one.
  expect(await put()).toEqual({ written: [], removed: [], conflicts: [] })
  expect((await takeOut()).failed).toBeUndefined()
  expect(all(folder)).toEqual(before)
  expect([text(folder, 'plan.md'), leads(folder, 'latest'), text(folder, 'docs', 'read.md')]).toEqual([
    ...['Too big', 'plan.md', 'Read'],
  ])
}, 60_000)

test('a folder steps aside for a file or a link in its place, and comes back when that cannot be written', async () => {
  const { folder, copy, put } = await setup((folder) => {
    for (const path of ['notes/may/first.md', 'notes/second.md', 'photos/cat.txt', 'mixed/old.md']) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), `Old ${path}`)
    }
    symlinkSync('nowhere', join(folder, 'link'))
    symlinkSync('may', join(folder, 'notes', 'latest'))
  })
  for (const name of ['notes', 'mixed']) {
    rmSync(join(copy, name), { recursive: true })
    writeFileSync(join(copy, name), `Too big ${name}`)
  }
  // Kept as a link by git also where the copy has a file for it, as with Git for Windows.
  rmSync(join(copy, 'photos'), { recursive: true })
  execFileSync('git', ['-C', copy, 'rm', '--quiet', '-r', '--cached', 'photos'])
  execFileSync('git', ['-C', copy, 'mv', 'link', 'photos'])
  // Of the user, who did not say that it goes.
  writeFileSync(join(folder, 'mixed', 'mine.txt'), 'Of the user')
  const notes = ['notes/latest', 'notes/may/first.md', 'notes/second.md']
  const old = ['link', 'mixed/mine.txt', 'mixed/old.md', ...notes, 'photos/cat.txt']
  const going = ['link', 'mixed/old.md', ...notes, 'photos/cat.txt']
  const other = 'a folder with other files is in its place'

  Object.assign(refuses, { links: 'EPERM', room: true })
  expect(await put()).toEqual({
    ...{ written: [], removed: [], conflicts: [] },
    failed: [
      { path: 'mixed', why: other },
      { path: 'notes', why: 'the disk is full' },
      { path: 'photos', why: noLinks },
      ...going.map((path) => ({ path, why: waits })),
    ],
  })
  expect(all(folder)).toEqual(old)
  for (const path of ['notes/may/first.md', 'photos/cat.txt']) expect(text(folder, path)).toBe(`Old ${path}`)

  // A program holds the place, so that the folder cannot come back either: then it is told where it is.
  Object.assign(refuses, { links: '', room: false, move: (_: string, to: string) => to === join(folder, 'notes') })
  const { written, failed = [] } = await put()
  expect(written).toEqual(['photos'])
  const why = failed.find(({ path }) => path === 'notes')?.why ?? ''
  expect(why).toMatch(/^this computer does not allow it, or a program holds it\. What was there could not come back, /)
  const aside = why.replace(/^.* is now at /, '')
  expect(text(aside, 'may', 'first.md')).toBe('Old notes/may/first.md')
  expect(leads(folder, 'photos')).toBe('nowhere')

  refuses.move = () => false
  expect(await put()).toMatchObject({ written: ['notes'], failed: [{ path: 'mixed', why: other }, {}, {}] })
  expect(text(folder, 'notes')).toBe('Too big notes')
  expect(text(folder, 'mixed', 'mine.txt')).toBe('Of the user')
}, 60_000)

test('names as long as a disk takes them are put in and taken out', async () => {
  // 255 bytes, which are all on Linux, and 255 letters, which are all on a Mac and on Windows.
  const names = [`${'မ'.repeat(84)}.md`, `${'r'.repeat(252)}.md`]
  const link = 'l'.repeat(255)
  const { folder, copy, put, takeOut } = await setup((folder) => {
    for (const name of names) writeFileSync(join(folder, name), 'Old')
    symlinkSync('nowhere', join(folder, link))
    chmodSync(join(folder, names[0] ?? ''), 0o444)
  })
  for (const name of names) {
    rmSync(join(copy, name), { force: true })
    writeFileSync(join(copy, name), 'Newer')
  }
  lead(join(copy, link), 'elsewhere')
  const all = [...names, link].sort()
  const now = () => [...names.map((name) => text(folder, name)), leads(folder, link)]
  expect((await put()).failed).toBeUndefined()
  expect(now()).toEqual(['Newer', 'Newer', 'elsewhere'])
  expect(readdirSync(folder).sort()).toEqual(all)
  expect((await takeOut()).failed).toBeUndefined()
  expect(now()).toEqual(['Old', 'Old', 'nowhere'])
  expect(readdirSync(folder).sort()).toEqual(all)
}, 60_000)

test('what the user changed between two halves of putting it in is asked about and never lost', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    for (const name of ['a.md', 'b.md', 'c.md', 'gone.md', 'mine.md']) writeFileSync(join(folder, name), 'Old')
    symlinkSync('nowhere', join(folder, 'link'))
  })
  for (const name of ['a.md', 'b.md', 'new.md']) writeFileSync(join(copy, name), 'Of the task')
  rmSync(join(copy, 'gone.md'))
  lead(join(copy, 'link'), 'elsewhere')
  refuses.links = 'EPERM'
  expect(await put()).toMatchObject({ written: ['a.md', 'b.md', 'new.md'], removed: [] })
  for (const name of ['b.md', 'new.md', 'mine.md']) writeFileSync(join(folder, name), `Of the user, ${name}`)
  refuses.links = ''
  expect((await put()).conflicts).toEqual(['b.md', 'new.md'])
  expect(await put({ 'b.md': 'task', 'new.md': 'folder' })).toEqual({
    ...{ written: ['b.md', 'link'], removed: ['gone.md'], conflicts: [] },
  })

  // Both halves are taken out, but nothing that the user wrote since the first.
  expect(await takeOut()).toEqual({ written: [], removed: [], conflicts: ['new.md'] })
  expect(text(folder, 'a.md')).toBe('Of the task')
  const done = await takeOut({ 'new.md': 'folder' })
  expect(done.written.sort()).toEqual(['a.md', 'b.md', 'gone.md', 'link'])
  expect([done.removed, done.failed]).toEqual([[], undefined])
  const now = Object.fromEntries(readdirSync(folder).map((name) => [name, name === 'link' ? '' : text(folder, name)]))
  expect(now).toEqual({
    ...{ 'a.md': 'Old', 'b.md': 'Of the user, b.md', 'c.md': 'Old', 'gone.md': 'Old', link: '' },
    ...{ 'mine.md': 'Of the user, mine.md', 'new.md': 'Of the user, new.md' },
  })
  expect(leads(folder, 'link')).toBe('nowhere')
}, 60_000)

test('once all of a task is in the folder, taking out the next change leaves what was there before it', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    for (const name of ['a.md', 'b.md']) writeFileSync(join(folder, name), 'Too big')
  })
  writeFileSync(join(copy, 'a.md'), 'First')
  writeFileSync(join(copy, 'b.md'), 'Too big for now')
  refuses.room = true
  expect(await put()).toMatchObject({ written: ['a.md'], failed: [{ path: 'b.md' }] })
  refuses.room = false
  expect(await put()).toEqual({ written: ['b.md'], removed: [], conflicts: [] })

  writeFileSync(join(copy, 'c.md'), 'Third')
  expect(await put()).toEqual({ written: ['c.md'], removed: [], conflicts: [] })
  expect(await takeOut()).toEqual({ written: [], removed: ['c.md'], conflicts: [] })
  expect([text(folder, 'a.md'), text(folder, 'b.md')]).toEqual(['First', 'Too big for now'])
  await expect(takeOut()).rejects.toThrow('Nothing of Write')
}, 60_000)

test('what was taken out only in part and put in again is taken out whole', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    writeFileSync(join(folder, 'a.md'), 'Old')
    symlinkSync('nowhere', join(folder, 'link'))
  })
  writeFileSync(join(copy, 'a.md'), 'Newer')
  lead(join(copy, 'link'), 'elsewhere')
  expect((await put()).failed).toBeUndefined()
  refuses.links = 'EPERM'
  expect(await takeOut()).toMatchObject({ written: ['a.md'], failed: [{ path: 'link', why: noLinks }] })
  refuses.links = ''
  expect(await put()).toEqual({ written: ['a.md'], removed: [], conflicts: [] })
  expect(await takeOut()).toEqual({ written: ['a.md', 'link'], removed: [], conflicts: [] })
  expect([text(folder, 'a.md'), leads(folder, 'link')]).toEqual(['Old', 'nowhere'])
}, 60_000)

test('a program that holds a link is told as that, and not as a right that is missing', async () => {
  const { folder, copy, put } = await setup((folder) => symlinkSync('nowhere', join(folder, 'link')))
  lead(join(copy, 'link'), 'elsewhere')
  refuses.move = (from) => from.startsWith(folder) && from.endsWith('.new')
  expect(await put()).toMatchObject({
    failed: [{ path: 'link', why: 'this computer does not allow it, or a program holds it' }],
  })
  // A drive that knows no links gives a code on Windows that else says that a folder is in the way.
  refuses.move = () => false
  refuses.links = 'EISDIR'
  expect((await put()).failed).toEqual([{ path: 'link', why: 'it is a link, and this drive takes none' }])
  expect(leads(folder, 'link')).toBe('nowhere')
  expect(readdirSync(folder)).toEqual(['link'])
}, 60_000)

test('a file of the user that the history does not have is asked about before it is written over', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    writeFileSync(join(folder, '.gitignore'), 'settings.txt\nshortcut\n')
    writeFileSync(join(folder, 'settings.txt'), 'Of the user')
    symlinkSync('nowhere', join(folder, 'shortcut'))
  })
  writeFileSync(join(copy, '.gitignore'), '')
  for (const name of ['settings.txt', 'shortcut']) writeFileSync(join(copy, name), 'By the task')
  const theirs = () =>
    expect([text(folder, 'settings.txt'), leads(folder, 'shortcut')]).toEqual(['Of the user', 'nowhere'])
  expect(await put()).toEqual({ written: [], removed: [], conflicts: ['settings.txt', 'shortcut'] })
  theirs()
  expect((await put({ 'settings.txt': 'task', shortcut: 'task' })).written).toEqual([
    ...['.gitignore', 'settings.txt', 'shortcut'],
  ])
  expect([text(folder, 'settings.txt'), text(folder, 'shortcut')]).toEqual(['By the task', 'By the task'])
  // As it was kept before it went, it comes back.
  expect(await takeOut()).toMatchObject({ removed: [], conflicts: [] })
  theirs()
}, 60_000)

test('taking a task out leaves the files of the user that its .gitignore does not leave out any more', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    writeFileSync(join(folder, '.gitignore'), 'photos\nsettings.txt\n')
    mkdirSync(join(folder, 'photos'))
    writeFileSync(join(folder, 'photos', 'cat.txt'), 'Cat')
    writeFileSync(join(folder, 'settings.txt'), 'Of the user')
  })
  writeFileSync(join(copy, '.gitignore'), '')
  writeFileSync(join(copy, 'new.md'), 'New')
  expect(await put()).toEqual({ written: ['.gitignore', 'new.md'], removed: [], conflicts: [] })
  expect(await takeOut()).toEqual({ written: ['.gitignore'], removed: ['new.md'], conflicts: [] })
  expect(all(folder)).toEqual(['.gitignore', 'photos/cat.txt', 'settings.txt'])
  expect([text(folder, 'photos', 'cat.txt'), text(folder, 'settings.txt')]).toEqual(['Cat', 'Of the user'])
}, 60_000)

test('a file of the user that has the name of a new one in other letters is not lost', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => writeFileSync(join(folder, 'a.md'), 'A'))
  writeFileSync(join(copy, 'Plan.md'), 'Of the task')
  writeFileSync(join(folder, 'plan.md'), 'Of the user')
  const done = await put()
  // Two files on most disks of Linux, and one on those of a Mac and of Windows.
  if (existsSync(join(folder, 'PLAN.MD'))) {
    expect(done).toEqual({ written: [], removed: [], conflicts: ['Plan.md'] })
    expect(await put({ 'Plan.md': 'task' })).toMatchObject({ written: ['Plan.md'] })
    expect(text(folder, 'plan.md')).toBe('Of the task')
  } else expect(done.written).toEqual(['Plan.md'])
  expect((await takeOut()).failed).toBeUndefined()
  expect(text(folder, 'plan.md')).toBe('Of the user')
  expect(readdirSync(folder)).toHaveLength(2)
}, 60_000)

test('what the user saves while Vecdo writes is not lost', async () => {
  const { folder, copy, put, inCopy } = await setup((folder) => {
    for (const name of ['a.md', 'b.md', 'plan.md']) writeFileSync(join(folder, name), 'Old')
    mkdirSync(join(folder, 'notes'))
    writeFileSync(join(folder, 'notes', 'first.md'), 'Old')
  })
  /** Once `Vecdo` moves something to `name`, the user saves these files. */
  const saving = (name: string, ...files: string[]) => {
    refuses.move = (from, to) => {
      if (from.startsWith(folder) && to.endsWith(name)) {
        refuses.move = () => false
        for (const file of files) writeFileSync(join(folder, file), 'Saved meanwhile')
      }
      return false
    }
  }
  const why = 'it was changed meanwhile, so it stays as it is'
  inCopy(['mv', 'plan.md', 'concept.md'])
  writeFileSync(join(copy, 'a.md'), 'Of the task')
  saving('a.md', 'plan.md')
  expect(await put()).toEqual({
    ...{ written: ['a.md', 'concept.md'], removed: [], conflicts: [] },
    failed: [{ path: 'plan.md', why }],
  })
  expect(text(folder, 'plan.md')).toBe('Saved meanwhile')
  // From then on it is asked, as for any file that both have changed.
  expect((await put()).conflicts).toEqual(['plan.md'])
  expect(await put({ 'plan.md': 'folder' })).toEqual({ written: [], removed: [], conflicts: [] })

  // The same for a file that is written over, and for one in a folder that makes room for a file.
  for (const name of ['b.md', 'c.md']) writeFileSync(join(copy, name), 'Of the task')
  rmSync(join(copy, 'notes'), { recursive: true })
  writeFileSync(join(copy, 'notes'), 'Of the task')
  saving('b.md', 'c.md')
  const over = await put({ 'plan.md': 'folder' })
  expect(over).toMatchObject({ written: ['b.md', 'notes'], failed: [{ path: 'c.md', why }] })
  expect([text(folder, 'b.md'), text(folder, 'c.md')]).toEqual(['Of the task', 'Saved meanwhile'])
}, 60_000)

test('a folder comes back when the user saves something in it while it makes room', async () => {
  const { folder, copy, put } = await setup((folder) => {
    mkdirSync(join(folder, 'notes'))
    writeFileSync(join(folder, 'notes', 'first.md'), 'Old')
  })
  rmSync(join(copy, 'notes'), { recursive: true })
  writeFileSync(join(copy, 'notes'), 'Of the task')
  for (const file of ['first.md', 'second.md']) {
    refuses.move = (from, to) => {
      // Between the look at the folder and the moment when it steps aside.
      if (from === join(folder, 'notes') && to.endsWith('.old')) writeFileSync(join(from, file), 'Saved meanwhile')
      return false
    }
    expect((await put()).failed).toEqual([
      { path: 'notes', why: 'a folder with other files is in its place' },
      { path: 'notes/first.md', why: waits },
    ])
    expect(text(folder, 'notes', file)).toBe('Saved meanwhile')
    writeFileSync(join(folder, 'notes', 'first.md'), 'Old')
  }
  expect(all(folder)).toEqual(['notes/first.md', 'notes/second.md'])
}, 60_000)

test('a folder makes room by the files that are in it, not by names that only look the same', async () => {
  const { folder, copy, put } = await setup((folder) => {
    for (const path of ['notes/first.md', 'papers/\u1026.md']) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), 'Old')
    }
  })
  for (const name of ['notes', 'papers']) {
    rmSync(join(copy, name), { recursive: true })
    writeFileSync(join(copy, name), 'Of the task')
  }
  // The user gives one other letters, and makes one whose name looks the same: another file but on a Mac.
  renameSync(join(folder, 'notes', 'first.md'), join(folder, 'notes', 'First.md'))
  const looksTheSame = join(folder, 'papers', '\u1025\u102e.md')
  const another = !existsSync(looksTheSame)
  if (another) writeFileSync(looksTheSame, 'Of the user')
  const { written, failed = [] } = await put()
  const oneFile = existsSync(join(folder, 'NOTES'))
  expect(written).toEqual([...(oneFile ? ['notes'] : []), ...(another ? [] : ['papers'])])
  expect(failed.map(({ path }) => path)).toEqual(expect.arrayContaining(another ? ['papers'] : []))
  if (another) expect(text(looksTheSame)).toBe('Of the user')
  if (!oneFile) expect(text(folder, 'notes', 'First.md')).toBe('Old')
}, 60_000)

test('a folder that a program holds is tried once for its new letters, and what is told and taken out fits it', async () => {
  const names = ['a.md', 'b.md', 'c.md']
  const { folder, copy, put, takeOut, inCopy } = await setup((folder) => {
    mkdirSync(join(folder, 'docs'))
    for (const name of names) writeFileSync(join(folder, 'docs', name), name)
  })
  inCopy(['mv', 'docs', 'moved'])
  inCopy(['mv', 'moved', 'Docs'])
  writeFileSync(join(copy, 'Docs', 'a.md'), 'Of the task')
  const [old, now] = [names.map((name) => `docs/${name}`), names.map((name) => `Docs/${name}`)]
  const oneFolder = existsSync(join(folder, 'DOCS'))
  let tries = 0
  refuses.move = (_, to) => to === join(folder, 'Docs') && ++tries > 0
  const { written, removed, failed } = await put()
  if (oneFolder) {
    // Windows is asked again for a second, as a program may hold something only for a moment.
    expect(tries).toBe(process.platform === 'win32' ? 10 : 1)
    expect([written, removed]).toEqual([old, []])
    const held = 'which could not get the new letters: this computer does not allow it, or a program holds it'
    const why = (name: string) => `what is in it is in docs/${name}, ${held}`
    expect(failed).toEqual(names.map((name) => ({ path: `Docs/${name}`, why: why(name) })))
    expect(all(folder)).toEqual(old)
    // What was done can be taken out as it is, and be done again, now with the letters.
    expect(await takeOut()).toEqual({ written: ['docs/a.md'], removed: [], conflicts: [] })
    expect(text(folder, 'docs', 'a.md')).toBe('a.md')
    expect((await put()).failed).toHaveLength(3)
    refuses.move = () => false
    expect(await put()).toEqual({ written: now, removed: old, conflicts: [] })
  } else expect([written, removed]).toEqual([now, old])
  expect(all(folder)).toEqual(now)
  expect(text(folder, 'Docs', 'a.md')).toBe('Of the task')
  expect(await put()).toEqual({ written: [], removed: [], conflicts: [] })
  expect((await takeOut()).failed).toBeUndefined()
  expect(all(folder)).toEqual(old)
  expect(text(folder, 'docs', 'a.md')).toBe('a.md')
}, 60_000)

test('a folder with new letters that also has a file of the user is taken out whole', async () => {
  const { folder, copy, put, takeOut, inCopy } = await setup((folder) => {
    mkdirSync(join(folder, 'docs'))
    for (const name of ['a.md', 'b.md']) writeFileSync(join(folder, 'docs', name), 'Old')
  })
  inCopy(['mv', 'docs', 'moved'])
  inCopy(['mv', 'moved', 'Docs'])
  for (const name of ['a.md', 'new.md']) writeFileSync(join(copy, 'Docs', name), 'Of the task')
  writeFileSync(join(folder, 'docs', 'mine.md'), 'Of the user')
  expect((await put()).failed).toBeUndefined()
  expect([text(folder, 'Docs', 'a.md'), text(folder, 'Docs', 'new.md')]).toEqual(['Of the task', 'Of the task'])
  expect(await put()).toEqual({ written: [], removed: [], conflicts: [] })
  expect(await takeOut()).toMatchObject({ conflicts: [] })
  expect(all(folder)).toEqual(['docs/a.md', 'docs/b.md', 'docs/mine.md'])
  expect(text(folder, 'docs', 'a.md')).toBe('Old')
  expect(text(folder, 'docs', 'mine.md')).toBe('Of the user')
}, 60_000)

test('a file of the user where the folder of a file was is asked about, and holds up nothing else', async () => {
  const { folder, copy, put } = await setup((folder) => {
    mkdirSync(join(folder, 'notes'))
    for (const path of ['notes/a.md', 'b.md']) writeFileSync(join(folder, path), 'Old')
  })
  for (const path of ['notes/a.md', 'b.md']) writeFileSync(join(copy, path), 'Of the task')
  rmSync(join(folder, 'notes'), { recursive: true })
  writeFileSync(join(folder, 'notes'), 'Of the user')
  expect((await put()).conflicts).toEqual(['notes/a.md'])
  expect(await put({ 'notes/a.md': 'folder' })).toEqual({ written: ['b.md'], removed: [], conflicts: [] })
  expect(text(folder, 'notes')).toBe('Of the user')
}, 60_000)
