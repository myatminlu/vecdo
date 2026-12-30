import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { main, places, withoutNpm } from '../npm/vecdo/lib/vecdo.js'

// The small package `vecdo` of npm (npm/vecdo). Each test brings a computer of its own, so that none opens the app of
// whoever runs it.

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const manifest = JSON.parse(read('npm/vecdo/package.json'))
const downloads = 'https://github.com/myatminlu/vecdo/releases/latest'

let home: string
let out: string[]
let err: string[]
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'npm-vecdo-')))
  out = []
  err = []
  vi.spyOn(console, 'log').mockImplementation((text) => void out.push(text))
  vi.spyOn(console, 'error').mockImplementation((text) => void err.push(text))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(home, { recursive: true, force: true })
})

const computer = (platform: string, more: object = {}) => ({
  platform,
  home,
  env: {},
  exists: () => false,
  opener: process.execPath,
  ...more,
})

test('the package runs nothing at its install, needs no other package and names no address of a person', () => {
  for (const field of ['scripts', 'dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies'])
    expect(manifest).not.toHaveProperty(field)
  for (const file of [...manifest.files, 'package.json', 'README.md'])
    expect(read(`npm/vecdo/${file}`)).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)
})

test('its license is the one of Vecdo, and its version is below that of Vecdo, which the full command will have', () => {
  const vecdo = JSON.parse(read('package.json'))
  expect(manifest.license).toBe(vecdo.license)
  expect(read('npm/vecdo/LICENSE')).toBe(read('LICENSE'))
  const [own, whole] = [manifest.version, vecdo.version].map((version: string) => version.split('.').map(Number))
  const first = own.findIndex((part: number, index: number) => part !== whole[index])
  expect(own[first]).toBeLessThan(whole[first])
})

test('it looks only where the installers of Vecdo put the app', () => {
  expect(places({ platform: 'darwin', home: '/Users/ana', env: {} })).toEqual([
    '/Applications/Vecdo.app',
    '/Users/ana/Applications/Vecdo.app',
  ])
  const exe = 'C:\\Users\\Ana B\\AppData\\Local\\Programs\\vecdo\\Vecdo.exe'
  const windows = { platform: 'win32', home: 'C:\\Users\\Ana B' }
  expect(places({ ...windows, env: { LOCALAPPDATA: 'C:\\Users\\Ana B\\AppData\\Local' } })).toEqual([exe])
  expect(places({ ...windows, env: {} })).toEqual([exe])
  expect(places({ platform: 'linux', home: '/home/ana', env: {} })).toEqual([])
})

test('what npm adds to the environment does not reach the app, and what the user set does', () => {
  // npm writes its own names in small letters, but for these three.
  const npm = {
    npm_config_user_agent: 'npm/11.19.0',
    npm_config_yes: 'true',
    npm_config_prefix: '/x',
    npm_command: 'exec',
    INIT_CWD: '/x',
    NODE: '/x/node',
    COLOR: '0',
  }
  const user = { NPM_TOKEN: 'of the user', NPM_CONFIG_REGISTRY: 'https://npm.example', HOME: '/Users/ana' }
  const PATH = ['/x/node_modules/.bin', '/x/lib/node-gyp-bin', '/usr/bin', '/own/node_modules/.bin'].join(':')
  expect(withoutNpm({ platform: 'darwin', env: { ...npm, ...user, PATH } })).toEqual({
    ...user,
    PATH: '/usr/bin:/own/node_modules/.bin',
  })
  const Path = ['C:\\x\\node_modules\\.bin', 'C:\\Windows'].join(';')
  expect(withoutNpm({ platform: 'win32', env: { ...npm, ...user, Path } })).toEqual({ ...user, Path: 'C:\\Windows' })

  // Without npm in between, like after `npm install -g vecdo`, each of these names is the user's.
  const { npm_config_user_agent, ...own } = { ...npm, ...user, PATH }
  expect(withoutNpm({ platform: 'darwin', env: { ...own, ELECTRON_RUN_AS_NODE: '1' } })).toEqual(own)
})

test('--help and --version say what it is, and anything else is refused', async () => {
  for (const option of ['--help', '-h']) expect(await main([option], computer('darwin'))).toBe(0)
  expect(out[0]).toContain('not on npm yet')
  for (const option of ['--version', '-v']) expect(await main([option], computer('darwin'))).toBe(0)
  expect(out.slice(2)).toEqual([manifest.version, manifest.version])
  // A command of the full command line, also where the app is: it does not open instead.
  expect(await main(['tasks'], computer('darwin', { exists: () => true }))).toBe(1)
  expect(err[0]).toContain('does not know "tasks"')
})

test('without the app it shows the official downloads', async () => {
  for (const [platform, file] of [
    ['darwin', 'Vecdo-Intel.dmg'],
    ['win32', 'Vecdo-Setup-<version>.exe'],
    ['linux', 'no Vecdo app for this system yet'],
  ] as const) {
    expect(await main([], computer(platform))).toBe(1)
    expect(err.at(-1)).toContain(downloads)
    expect(err.at(-1)).toContain(file)
  }
})

test('it opens the app in the home folder, without what npm added, and says when it did not open', async () => {
  // In place of `open`, Node.js runs the file that stands for the app, which writes down how it was started.
  const app = join(home, 'Applications', 'Vecdo.app')
  mkdirSync(join(home, 'Applications'))
  writeFileSync(
    app,
    `require('fs').writeFileSync('seen', JSON.stringify([process.cwd(), process.env.npm_config_yes, process.env.NPM_TOKEN]))`,
  )
  const mac = computer('darwin', {
    env: { ...process.env, npm_config_user_agent: 'npm/11.19.0', npm_config_yes: 'true', NPM_TOKEN: 'of the user' },
    exists: (path: string) => path !== '/Applications/Vecdo.app',
  })
  expect(await main([], mac)).toBe(0)
  expect(out[0]).toMatch(/^Opened .*Vecdo\.app$/)
  expect(JSON.parse(readFileSync(join(home, 'seen'), 'utf8'))).toEqual([home, null, 'of the user'])

  writeFileSync(app, `console.error('The application cannot be opened.'); process.exit(1)`)
  expect(await main([], mac)).toBe(1)
  expect(err.at(-1)).toContain('could not be opened: The application cannot be opened.')
  expect(await main([], { ...mac, opener: join(home, 'nothing') })).toBe(1)
  expect(await main([], computer('win32', { exists: () => true }))).toBe(1)
  expect(err.at(-1)).toContain('ENOENT')
})
