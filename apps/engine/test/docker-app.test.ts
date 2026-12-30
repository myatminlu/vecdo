import { expect, test } from 'vitest'
import {
  appHere,
  appRuns,
  closeApp,
  DOCKER_APPS,
  type DockerApp,
  type Here,
  NotOpened,
  openApp,
  placeOf,
  setTo,
} from '../src/docker-app.ts'

// Which app Vecdo opens for Docker, and how, on a computer that each test makes up. No app is opened or closed here.

const named = (name: DockerApp['name']) => DOCKER_APPS.find((app) => app.name === name) as DockerApp
const [desktop, orbstack, rancher] = [named('docker-desktop'), named('orbstack'), named('rancher-desktop')]

interface Made {
  system?: NodeJS.Platform
  /** What is there, with whose it is. */
  files?: Record<string, number>
  links?: Record<string, string>
  config?: object | string
  env?: Record<string, string>
  /** Programs that say no, by their names, and those that take too long. The others do what they were told. */
  fails?: string[]
  hangs?: string[]
}

function computer({ system = 'darwin', files = {}, links = {}, config, env = {}, fails = [], hangs = [] }: Made = {}) {
  const ran: string[][] = []
  const here: Here = {
    ...{ system, home: '/Users/me', env },
    owner: (path) => files[path] ?? null,
    link: (path) => links[path] ?? null,
    read: (path) =>
      path.endsWith('config.json') && config !== undefined
        ? typeof config === 'string'
          ? config
          : JSON.stringify(config)
        : null,
    run: async (file, args) => {
      const name = file.split(/[\\/]/).at(-1) ?? ''
      ran.push([name, ...args])
      const failed = (words: string, how: object) => Object.assign(new Error(`Command failed: ${file}${words}`), how)
      if (fails.includes(name)) throw failed(`\n${name} said why\nand more`, { code: 1 })
      if (hangs.includes(name)) throw failed('', { code: null, killed: true })
    },
  }
  return { here, ran }
}

const MAC = { '/Applications/Docker.app': 501, '/Applications/OrbStack.app': 501 }

test('the list has only the three apps, each with the signature of its maker', () => {
  expect(DOCKER_APPS.map(({ title, mac }) => `${title} ${mac.id} ${mac.team}`)).toEqual([
    'Docker Desktop com.docker.docker 9BNSXJN65R',
    'OrbStack dev.kdrag0n.MacVirt HUAQ24HBR6',
    'Rancher Desktop io.rancherdesktop.app 2Q6FHJR3H3',
  ])
})

test('nobody can name an app: there is no word that opens one', () => {
  // The functions take an app of the list, what runs and the computer, and nothing that a task could give them.
  expect(appHere.length).toBe(1)
  expect(setTo.length).toBe(0)
  expect(openApp.length).toBe(1)
})

test('it is the app that the docker command of the user is set to', () => {
  expect(setTo(computer({ config: { currentContext: 'desktop-linux' } }).here)).toBe(desktop)
  expect(setTo(computer({ config: { currentContext: 'orbstack' } }).here)).toBe(orbstack)
  expect(setTo(computer({ config: { currentContext: 'rancher-desktop' } }).here)).toBe(rancher)
  expect(setTo(computer({ env: { DOCKER_CONTEXT: 'orbstack' }, config: { currentContext: 'x' } }).here)).toBe(orbstack)
  // The usual socket leads into one of them when no context says it.
  const links = { '/var/run/docker.sock': '/Users/me/.orbstack/run/docker.sock' }
  expect(setTo(computer({ links }).here)).toBe(orbstack)
  expect(setTo(computer({ links, config: { currentContext: 'default' } }).here)).toBe(orbstack)
  expect(setTo(computer({ env: { DOCKER_HOST: 'unix:///Users/me/.docker/run/docker.sock' } }).here)).toBe(desktop)
})

test.each([
  ['another computer', { env: { DOCKER_HOST: 'ssh://me@server' } }],
  ['another computer by a context', { config: { currentContext: 'production' } }],
  ['colima, which is no app', { config: { currentContext: 'colima' } }],
  ['a socket of something else', { links: { '/var/run/docker.sock': '/Users/me/.colima/default/docker.sock' } }],
])('it opens nothing where docker is set to %s', (_what, made: Made) => {
  expect(appHere([], computer({ files: MAC, ...made }).here)).toBeNull()
})

test('without a word of the user it is the first that is installed, and settings that cannot be read say nothing', () => {
  expect(appHere([], computer({ files: MAC }).here)).toBe(desktop)
  expect(appHere([], computer({ files: { '/Applications/OrbStack.app': 501 }, config: '{' }).here)).toBe(orbstack)
  expect(appHere([], computer({ files: { '/Users/me/Applications/Docker.app': 501 } }).here)).toBe(desktop)
  expect(appHere([], computer().here)).toBeNull()
  // Set to one that is not there: another one would have other containers.
  const set = { files: MAC, config: { currentContext: 'rancher-desktop' } }
  expect(appHere([], computer(set).here)).toBeNull()
})

test('of two that are installed it is the one that runs already, unless docker is set to the other one', () => {
  const runs = [{ file: '/Applications/OrbStack.app/Contents/MacOS/OrbStack' }]
  expect(appHere(runs, computer({ files: MAC }).here)).toBe(orbstack)
  expect(appHere(runs, computer({ files: MAC, config: { currentContext: 'desktop-linux' } }).here)).toBe(desktop)
  // One that runs from elsewhere is none of the list.
  expect(appHere(runs, computer({ files: { '/Applications/Docker.app': 501 } }).here)).toBe(desktop)
})

test('on a Mac it checks who signed the app before it opens it, behind the other windows', async () => {
  const { here, ran } = computer({ files: MAC })
  await openApp(desktop, here)
  expect(ran).toEqual([
    [
      ...['codesign', '--verify', '--strict'],
      '-R=anchor apple generic and identifier "com.docker.docker" and certificate leaf[subject.OU] = "9BNSXJN65R"',
      '/Applications/Docker.app',
    ],
    ['open', '-g', '-j', '/Applications/Docker.app'],
  ])
})

test('an app that somebody else put in its place is never opened nor closed', async () => {
  for (const does of [openApp, closeApp]) {
    const { here, ran } = computer({ files: MAC, fails: ['codesign'] })
    await expect(does(orbstack, here)).rejects.toThrow(
      '/Applications/OrbStack.app does not have the signature of its maker, so it may be another app',
    )
    expect(ran.map(([name]) => name)).toEqual(['codesign'])
  }
})

test('a check of the signature that takes too long says nothing bad of the app, which stays as it is', async () => {
  for (const does of [openApp, closeApp]) {
    const { here, ran } = computer({ files: MAC, hangs: ['codesign'] })
    await expect(does(desktop, here)).rejects.toThrow(
      /^This computer did not say in time who made \/Applications\/Docker\.app\. Open it yourself$/,
    )
    expect(ran.map(([name]) => name)).toEqual(['codesign'])
  }
})

test('a link in the place of an app is not followed', async () => {
  const { here, ran } = computer({ files: MAC, links: { '/Applications/Docker.app': '/tmp/other.app' } })
  expect(placeOf(desktop, here)).toBeNull()
  await expect(openApp(desktop, here)).rejects.toThrow(NotOpened)
  expect(ran).toEqual([])
})

test('on Windows it is only the app in the folder of the programs of all users', async () => {
  const place = 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe'
  const { here, ran } = computer({ system: 'win32', files: { [place]: 0 }, fails: ['explorer.exe'] })
  expect(appHere([], here)).toBe(desktop)
  await openApp(desktop, here) // the Explorer always says that it failed
  expect(ran).toEqual([['explorer.exe', place]])
  const ofUser = { 'C:\\Users\\me\\AppData\\Local\\Programs\\Rancher Desktop\\Rancher Desktop.exe': 0 }
  expect(appHere([], computer({ system: 'win32', files: ofUser }).here)).toBeNull()
  // There is no OrbStack for Windows.
  expect(placeOf(orbstack, here)).toBeNull()
})

test('on Linux it is Docker Desktop by its unit of the system, never one of the user, and never what needs a password', async () => {
  const unit = '/usr/lib/systemd/user/docker-desktop.service'
  const { here, ran } = computer({ system: 'linux', files: { [unit]: 0 } })
  expect(appHere([], here)).toBe(desktop)
  await openApp(desktop, here)
  await closeApp(desktop, here)
  expect(ran).toEqual([
    ['systemctl', '--user', 'start', 'docker-desktop'],
    ['systemctl', '--user', 'stop', 'docker-desktop'],
  ])
  expect(appHere([], computer({ system: 'linux', files: { [unit]: 1000 } }).here)).toBeNull()
  expect(appHere([], computer({ system: 'linux' }).here)).toBeNull()
})

test('it is closed only with its own command, and says so when it has none', async () => {
  const tool = '/Applications/Docker.app/Contents/Resources/cli-plugins/docker-desktop'
  const { here, ran } = computer({ files: { ...MAC, [tool]: 501 } })
  await closeApp(desktop, here)
  expect(ran.at(-1)).toEqual(['docker-desktop', 'desktop', 'stop', '--timeout', '60'])
  expect(ran.flat()).not.toContain('--force')
  await expect(closeApp(desktop, computer({ files: MAC }).here)).rejects.toThrow(
    /has no command with which it is closed/,
  )
})

test('one that does not open says what the system said and what the user does, and never the command', async () => {
  const opened = (made: Made) => openApp(desktop, computer({ files: MAC, ...made }).here)
  await expect(opened({ fails: ['open'] })).rejects.toThrow(/^The system says: open said why\. Open it yourself$/)
  await expect(opened({ hangs: ['open'] })).rejects.toThrow(/^The system did not say why\. Open it yourself$/)
})

test('each app is seen among the programs that run, on every system', () => {
  const all = (...files: string[]) => files.map((file) => ({ file }))
  const backend = '/Applications/Docker.app/Contents/MacOS/com.docker.backend'
  expect(appRuns(all('/sbin/launchd', backend), desktop)).toBe(true)
  expect(appRuns(all('/com.docker.backend'), desktop)).toBe(true) // as Windows says it
  expect(appRuns(all('/Applications/OrbStack.app/Contents/MacOS/OrbStack'), orbstack)).toBe(true)
  expect(appRuns(all('/Applications/Rancher Desktop.app/Contents/MacOS/Rancher Desktop'), rancher)).toBe(true)
  expect(appRuns(all('/sbin/launchd', '/usr/local/bin/docker'), desktop)).toBe(false)
})
