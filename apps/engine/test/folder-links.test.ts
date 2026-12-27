import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

// What Vecdo puts into a folder without git, or takes out again, takes the place of what is there only once it is whole.

/** What this computer refuses for now: links, like a Windows without its Developer Mode, or room for a file. */
const refuses = vi.hoisted(() => ({ links: false, room: false }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const failed = (code: string, syscall: string) =>
    Object.assign(new Error(`${code}: no, ${syscall}`), { code, syscall })
  return {
    ...fs,
    symlinkSync: (...args: Parameters<typeof fs.symlinkSync>) => {
      if (refuses.links) throw failed('EPERM', 'symlink')
      fs.symlinkSync(...args)
    },
    writeSync: (...args: Parameters<typeof fs.writeSync>) => {
      if (refuses.room && String(args[1]).startsWith('Too big')) throw failed('ENOSPC', 'write')
      return fs.writeSync(...args)
    },
  }
})

/** A folder without git with what `fill` makes in it, and the copy of a task of it. */
async function setup(fill: (folder: string) => void) {
  onTestFinished(() => void Object.assign(refuses, { links: false, room: false }))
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
    takeOut: () => client.request('workspace.unapply', { id }),
  }
}

// Each change here has another size than what was there: git may not see one of the same size within the same second.

/** Changes where a link of the copy leads. Git for Windows has it there as a file with that text. */
function lead(link: string, target: string) {
  if (!lstatSync(link).isSymbolicLink()) return writeFileSync(link, target)
  rmSync(link)
  symlinkSync(target, link)
}

const text = (...path: string[]) => readFileSync(join(...path), 'utf8')
/** Where a link leads, as git writes it. */
const leads = (...path: string[]) => readlinkSync(join(...path)).replaceAll('\\', '/')

test('a link that the system itself cannot make leaves what was there, and the other files go on', async () => {
  const { folder, copy, put, takeOut } = await setup((folder) => {
    for (const name of ['a.md', 'shortcut', 'z.md']) writeFileSync(join(folder, name), `Old ${name}`)
  })
  for (const name of ['a.md', 'z.md']) writeFileSync(join(copy, name), `Newer ${name}`)
  // Longer than any system lets a link be. Git keeps it as a link, with the file that stands for it in the copy.
  const long = 'x'.repeat(40_000)
  writeFileSync(join(copy, 'shortcut'), long)
  const inCopy = (args: string[], input?: string) =>
    execFileSync('git', ['-C', copy, ...args], { input })
      .toString()
      .trim()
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
  const why = expect.stringMatching(
    process.platform === 'win32' ? /it is a link, .* Developer Mode/ : /does not allow it, or a program holds it/,
  )
  const failed = [
    { path: 'broken', why },
    { path: 'month', why },
  ]

  refuses.links = true
  expect(await put()).toEqual({ written: ['new.md'], removed: [], conflicts: [], failed })
  old()
  expect(readdirSync(folder).sort()).toEqual(names)

  // Once links can be made, putting it in again does the rest.
  refuses.links = false
  expect(await put()).toEqual({ written: ['broken', 'month'], removed: [], conflicts: [] })
  expect([leads(folder, 'month'), leads(folder, 'broken')]).toEqual(['february', 'february'])
  expect(text(folder, 'month', 'report.md')).toBe('february')
  expect(readdirSync(folder).sort()).toEqual(names)

  // The same for taking it out, which can be tried again too.
  refuses.links = true
  expect(await takeOut()).toEqual({ written: [], removed: [], conflicts: [], failed })
  expect(text(folder, 'month', 'report.md')).toBe('february')
  refuses.links = false
  expect(await takeOut()).toEqual({ written: ['broken', 'month'], removed: [], conflicts: [] })
  old()
  expect(readdirSync(folder).sort()).toEqual(names)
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
  expect(readdirSync(folder).sort()).toEqual(['Plan.md', 'latest', 'reports'])
}, 60_000)
