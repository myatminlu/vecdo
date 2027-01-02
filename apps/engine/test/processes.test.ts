import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, test, vi } from 'vitest'
import { endingIn, execFile, execFileSync, hidden, spawn, spawnSync } from '../src/processes.ts'

// What node:child_process is given by processes.ts: the options of every start, which then really runs.
const given = vi.hoisted(() => [] as { how: string; options: unknown }[])
vi.mock('node:child_process', async (original) => {
  const child = await original<typeof import('node:child_process')>()
  const noting =
    (how: string, start: (...parts: unknown[]) => unknown) =>
    (...parts: unknown[]) => {
      given.push({
        how,
        options: parts.find((part) => typeof part === 'object' && part !== null && !Array.isArray(part)),
      })
      return start(...parts)
    }
  const execFile = noting('execFile', child.execFile as never)
  // Its form for promisify, as node:child_process has it, noted as well.
  Object.defineProperty(execFile, promisify.custom, {
    value: noting('execFile promisified', promisify(child.execFile) as never),
  })
  return {
    ...child,
    execFile,
    execFileSync: noting('execFileSync', child.execFileSync as never),
    spawn: noting('spawn', child.spawn as never),
    spawnSync: noting('spawnSync', child.spawnSync as never),
  }
})

const root = fileURLToPath(new URL('../../..', import.meta.url))

/** The files of the program in a folder, without its tests. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path)
    return /\.(?:[cm]?[jt]sx?)$/.test(entry.name) ? [path] : []
  })
}

test('nothing of the engine, the app or vecdo starts a program but through processes.ts', () => {
  const folders = ['apps/engine/src', 'apps/desktop/src', 'apps/cli/src', 'packages']
  const files = folders
    .flatMap((folder) => sources(join(root, folder)))
    .filter((file) => !/\/(?:test|dist)\//.test(file))
  expect(files.length).toBeGreaterThan(50)
  const own = (name: string) => join('apps', 'engine', 'src', name)
  // One looks for the name of the module in the code of agents, and loads it nowhere.
  const looksFor = own('code-starts.ts')
  const named = files
    .filter((file) => relative(root, file) !== own('processes.ts'))
    .filter((file) => /["'](?:node:)?child_process["']/.test(readFileSync(file, 'utf8')))
    .map((file) => relative(root, file))
  expect(named.filter((file) => file !== looksFor)).toEqual([])
  const code = readFileSync(join(root, looksFor), 'utf8').split('\n')
  const loads = /\b(?:from|import|require|getBuiltinModule)\s*\(?\s*["'](?:node:)?child_process/
  expect(code.filter((line) => loads.test(line) && !/^\s*(?:\/\*|\*|\/\/)/.test(line))).toEqual([])
  // Nor does one start with a window of its own on purpose.
  const shown = files.filter((file) => /windowsHide:\s*false/.test(readFileSync(file, 'utf8')))
  expect(shown.map((file) => relative(root, file))).toEqual([])
})

test('every call of a program has windowsHide in its options, also where it has none', () => {
  const done = () => {}
  const cases: [parts: unknown[], shown: unknown[], withArguments?: boolean][] = [
    [[], [{ windowsHide: true }]],
    [[['-v']], [['-v'], { windowsHide: true }]],
    [
      [['-v'], { cwd: '/x' }],
      [['-v'], { cwd: '/x', windowsHide: true }],
    ],
    [[{ cwd: '/x' }], [{ cwd: '/x', windowsHide: true }]],
    [
      [['-v'], done],
      [['-v'], { windowsHide: true }, done],
    ],
    [[done], [{ windowsHide: true }, done]],
    [
      [['-v'], { timeout: 5 }, done],
      [['-v'], { timeout: 5, windowsHide: true }, done],
    ],
    // Options left out are filled in, arguments left out stay.
    [
      [['-v'], undefined, done],
      [['-v'], { windowsHide: true }, done],
    ],
    [
      [['-v'], null, done],
      [['-v'], { windowsHide: true }, done],
    ],
    [
      [undefined, done],
      [undefined, { windowsHide: true }, done],
    ],
    [[undefined], [undefined, { windowsHide: true }]],
    [[null, done], [{ windowsHide: true }, done], false],
    // What a call says itself stays.
    [
      [['-v'], { windowsHide: true }],
      [['-v'], { windowsHide: true }],
    ],
  ]
  for (const [parts, shown, withArguments] of cases) expect(hidden(parts, withArguments), String(parts)).toEqual(shown)
  // The options of a call are not changed, as a caller may use them again.
  const options = { cwd: '/x' }
  hidden([[], options])
  expect(options).toEqual({ cwd: '/x' })
})

test('what a work starts ends with its time, also what it starts after it, and nothing else does', async () => {
  const run = promisify(execFile)
  const waits = ['-e', 'setInterval(() => {}, 1000)']
  const others = run(process.execPath, ['-e', 'setTimeout(() => process.stdout.write("done"), 1500)'])
  const started = Date.now()
  const work = endingIn(500, async () => {
    const first = await run(process.execPath, waits).catch((error: Error) => error.name)
    const then = await new Promise((resolve) =>
      execFile(process.execPath, waits, { encoding: 'utf8' }, (error) => resolve(error?.name)),
    )
    return [first, then]
  })
  expect(await work).toEqual(['AbortError', 'AbortError'])
  expect(Date.now() - started).toBeGreaterThanOrEqual(490)
  expect((await others).stdout).toBe('done')
  // One that is done in time gives what it says, and its options stay its own.
  const options = { encoding: 'utf8' as const }
  expect(await endingIn(60_000, () => run(process.execPath, ['-e', 'console.log(1)'], options))).toMatchObject({
    stdout: '1\n',
  })
  expect(options).toEqual({ encoding: 'utf8' })
})

test('programs start as before, each without a window of its own', async () => {
  given.length = 0
  const script = ['-e', 'process.stdout.write("hi")']
  const run = promisify(execFile)
  expect(await run(process.execPath, script)).toEqual({ stdout: 'hi', stderr: '' })
  expect(await run(process.execPath, script, { encoding: 'utf8' })).toEqual({ stdout: 'hi', stderr: '' })
  const said = await new Promise<string>((resolve, reject) =>
    execFile(process.execPath, script, (error, stdout) => (error ? reject(error) : resolve(stdout))),
  )
  expect(said).toBe('hi')
  const failed = await new Promise<Error | null>((resolve) =>
    execFile(process.execPath, ['-e', 'process.exit(3)'], { timeout: 10_000 }, (error) => resolve(error)),
  )
  expect(failed).toMatchObject({ code: 3 })
  expect(execFileSync(process.execPath, script, { encoding: 'utf8' })).toBe('hi')
  expect(spawnSync(process.execPath, script, { encoding: 'utf8' }).stdout).toBe('hi')
  const child = spawn(process.execPath, script)
  let out = ''
  child.stdout.on('data', (data) => {
    out += data
  })
  expect(await new Promise((resolve) => child.on('close', resolve))).toBe(0)
  expect(out).toBe('hi')
  expect(given.map(({ how }) => how)).toEqual([
    'execFile promisified',
    'execFile promisified',
    'execFile',
    'execFile',
    'execFileSync',
    'spawnSync',
    'spawn',
  ])
  for (const { how, options } of given) expect(options, how).toMatchObject({ windowsHide: true })
})
