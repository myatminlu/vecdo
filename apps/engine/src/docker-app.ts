import { lstatSync, readlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { Running } from './computer-look.ts'
import { said } from './local-look.ts'
import { readItself } from './own-files.ts'
import { systemProgram } from './platform.ts'
import { inLine } from './vecdo-bot-lines.ts'

// The apps that bring Docker to a computer, and how Vecdo opens and closes one, as the owner asked on 2026-12-29. This
// list is all that there is: which one it is comes from what is installed and from what the docker command of the user is
// set to, never from a task, a page, a file or an issue, so nothing here takes a name or a path. On a Mac an app counts
// only with the signature of its maker, because whoever writes in /Applications could put another one there, and Vecdo
// opens it outside every guard. Opening is all that it is: nothing here installs, updates or signs in to anything.

export interface DockerApp {
  name: 'docker-desktop' | 'orbstack' | 'rancher-desktop'
  title: string
  /** Its program among those that run, on every system. */
  runs: RegExp
  /** The contexts that it gives the docker command, and where its socket is. */
  contexts: string[]
  socket: RegExp
  /** Its folder in /Applications, who signs it, and its own tool that ends it, by its path in there. */
  mac: { app: string; id: string; team: string; tool: string; quit: string[] }
  /** Its program and that tool in the folder of the programs of all users, where only an administrator writes. */
  windows?: { app: string; tool: string; quit: string[] }
  /** Its unit for systemd, in the folder of the system. */
  linux?: { unit: string }
}

const QUIT_DESKTOP = ['desktop', 'stop', '--timeout', '60']

/** Each signature was read from the app itself or from two sources on 2026-12-30. */
export const DOCKER_APPS: readonly DockerApp[] = [
  {
    ...{ name: 'docker-desktop', title: 'Docker Desktop', runs: /(^|\/)com\.docker\.backend$/ },
    ...{ contexts: ['desktop-linux', 'desktop-windows'], socket: /\/\.docker\/(run|desktop)\/|com\.docker\.docker/ },
    mac: {
      ...{ app: 'Docker.app', id: 'com.docker.docker', team: '9BNSXJN65R' },
      ...{ tool: 'Contents/Resources/cli-plugins/docker-desktop', quit: QUIT_DESKTOP },
    },
    windows: {
      app: 'Docker\\Docker\\Docker Desktop.exe',
      ...{ tool: 'Docker\\Docker\\resources\\cli-plugins\\docker-desktop.exe', quit: QUIT_DESKTOP },
    },
    linux: { unit: 'docker-desktop' },
  },
  {
    ...{ name: 'orbstack', title: 'OrbStack', runs: /(^|\/)OrbStack( Helper)?$/ },
    ...{ contexts: ['orbstack'], socket: /\/\.orbstack\// },
    mac: {
      ...{ app: 'OrbStack.app', id: 'dev.kdrag0n.MacVirt', team: 'HUAQ24HBR6' },
      ...{ tool: 'Contents/MacOS/bin/orb', quit: ['stop'] },
    },
  },
  {
    ...{ name: 'rancher-desktop', title: 'Rancher Desktop', runs: /(^|\/)Rancher Desktop$/ },
    ...{ contexts: ['rancher-desktop'], socket: /\/\.rd\// },
    mac: {
      ...{ app: 'Rancher Desktop.app', id: 'io.rancherdesktop.app', team: '2Q6FHJR3H3' },
      ...{ tool: 'Contents/Resources/resources/darwin/bin/rdctl', quit: ['shutdown'] },
    },
    windows: {
      app: 'Rancher Desktop\\Rancher Desktop.exe',
      ...{ tool: 'Rancher Desktop\\resources\\resources\\win32\\bin\\rdctl.exe', quit: ['shutdown'] },
    },
  },
]

/** The computer as this module sees it, which tests make up. */
export interface Here {
  system: NodeJS.Platform
  home: string
  env: Record<string, string | undefined>
  /** Whose a file or folder is, without following a link: `null` when it is not there. */
  owner(path: string): number | null
  /** Where a link leads, `null` for none. */
  link(path: string): string | null
  read(path: string): string | null
  /** Runs a program by its whole path, and throws when it says that it failed. */
  run(file: string, args: string[], ms: number): Promise<unknown>
}

const orNull = <T>(look: () => T): T | null => {
  try {
    return look()
  } catch {
    return null
  }
}

export const HERE: Here = {
  system: process.platform,
  home: homedir(),
  env: process.env,
  owner: (path) => orNull(() => lstatSync(path).uid),
  link: (path) => orNull(() => readlinkSync(path)),
  read: (path) => orNull(() => readItself(path, { limit: 1024 * 1024, follow: true })?.toString('utf8') ?? null),
  run: (file, args, ms) => said(file, args, { ms }),
}

/** How long the system gets to check a signature and to take the order to open an app, and a tool to end one. */
const CHECK_MS = 60_000
const OPEN_MS = 30_000
const QUIT_MS = 90_000

/** Where the app is on this computer, `null` when it is not there, or not where only its installer puts it. */
export function placeOf(app: DockerApp, here: Here = HERE): string | null {
  if (here.system === 'darwin') {
    const folders = ['/Applications', posix.join(here.home, 'Applications')]
    const places = folders.map((folder) => posix.join(folder, app.mac.app))
    // Not one that is a link: what it leads to can become another one after its signature was checked.
    return places.find((place) => here.owner(place) !== null && here.link(place) === null) ?? null
  }
  if (here.system === 'win32') {
    const place = app.windows && win32.join(here.env.ProgramFiles || 'C:\\Program Files', app.windows.app)
    return place && here.owner(place) !== null ? place : null
  }
  // One of the user in their own folder could be of anybody who writes there.
  const unit = app.linux && ['/usr/lib', '/lib'].map((lib) => `${lib}/systemd/user/${app.linux?.unit}.service`)
  return unit?.find((place) => here.owner(place) === 0) ?? null
}

/** What the docker command of the user is set to: an app of the list, `any` when that is not said, or `other`. */
export function setTo(here: Here = HERE): DockerApp | 'any' | 'other' {
  const bySocket = (path: string) => DOCKER_APPS.find(({ socket }) => socket.test(path))
  if (here.env.DOCKER_HOST) return bySocket(here.env.DOCKER_HOST) ?? 'other'
  const { join } = here.system === 'win32' ? win32 : posix
  const config = here.env.DOCKER_CONFIG || join(here.home, '.docker')
  const settings = orNull(
    () => JSON.parse(here.read(join(config, 'config.json')) ?? '{}') as { currentContext?: unknown },
  )
  const context = here.env.DOCKER_CONTEXT || settings?.currentContext
  if (typeof context === 'string' && context !== '' && context !== 'default') {
    return DOCKER_APPS.find(({ contexts }) => contexts.includes(context)) ?? 'other'
  }
  const usual = here.system === 'win32' ? null : here.link('/var/run/docker.sock')
  return usual === null ? 'any' : (bySocket(usual) ?? 'other')
}

/** Whether an app runs, also while it still starts or waits for the user. */
export const appRuns = (all: readonly Pick<Running, 'file'>[], app: DockerApp): boolean =>
  all.some(({ file }) => app.runs.test(file))

/**
 * The app that brings Docker here: the one that the docker command is set to, and where that is not said, one that runs
 * already, or else the first of the list that is installed. `null`: none that Vecdo opens.
 */
export function appHere(running: readonly Pick<Running, 'file'>[], here: Here = HERE): DockerApp | null {
  const set = setTo(here)
  if (set === 'other') return null
  const installed = DOCKER_APPS.filter((app) => (set === 'any' || app === set) && placeOf(app, here) !== null)
  return installed.find((app) => appRuns(running, app)) ?? installed[0] ?? null
}

/** Why an app was not opened or closed, and what the user does about it, in words for them. */
export class NotOpened extends Error {}

/** How much of the words of a system stands in that. */
const WHY_LETTERS = 160

/** What a program said why it failed: the first line after the one that only says its command again. */
export function whyIn(error: unknown): string | null {
  const [, ...lines] = (error as Error).message.split('\n')
  return lines.map((line) => line.trim()).find((line) => line !== '') ?? null
}

/** Throws unless the app is signed by its maker and nothing in it was changed. Windows and Linux: see `placeOf`. */
async function isGenuine(app: DockerApp, place: string, here: Here): Promise<void> {
  if (here.system !== 'darwin') return
  const { id, team } = app.mac
  const needs = `anchor apple generic and identifier "${id}" and certificate leaf[subject.OU] = "${team}"`
  try {
    await here.run(systemProgram('codesign'), ['--verify', '--strict', `-R=${needs}`, place], CHECK_MS)
  } catch (error) {
    // It says something of the app only when it came to an end, which it may not in time on a busy computer.
    throw new NotOpened(
      typeof (error as { code?: unknown }).code === 'number'
        ? `${place} does not have the signature of its maker, so it may be another app. Install it again from its maker`
        : `This computer did not say in time who made ${place}. Open it yourself`,
    )
  }
}

/** Opens an app of the list, behind what the user has in front of them. It says nothing of whether Docker is ready. */
export async function openApp(app: DockerApp, here: Here = HERE): Promise<void> {
  const place = placeOf(app, here)
  if (place === null) throw new NotOpened(`${app.title} is not installed where Vecdo looks for it`)
  await isGenuine(app, place, here)
  try {
    if (here.system === 'darwin') await here.run(systemProgram('open'), ['-g', '-j', place], OPEN_MS)
    else if (here.system === 'win32') {
      // Through the Explorer, so that it is no program of the engine, which Windows would end together with it. It always
      // says that it failed.
      const explorer = win32.join(here.env.SystemRoot || 'C:\\Windows', 'explorer.exe')
      await here.run(explorer, [place], OPEN_MS).catch(() => {})
    } else await here.run(systemProgram('systemctl'), ['--user', 'start', app.linux?.unit ?? ''], OPEN_MS)
  } catch (error) {
    const why = whyIn(error)
    const said = why ? `The system says: ${inLine(why, WHY_LETTERS).replace(/\.$/, '')}` : 'The system did not say why'
    throw new NotOpened(`${said}. Open it yourself`)
  }
}

/** Ends an app of the list with its own tool, which ends its containers as a quit by the user does. */
export async function closeApp(app: DockerApp, here: Here = HERE): Promise<void> {
  const place = placeOf(app, here)
  if (place === null) throw new NotOpened(`${app.title} is not installed where Vecdo looks for it`)
  await isGenuine(app, place, here)
  if (here.system === 'linux') {
    await here.run(systemProgram('systemctl'), ['--user', 'stop', app.linux?.unit ?? ''], QUIT_MS)
    return
  }
  const own = here.system === 'darwin' ? app.mac : app.windows
  const tool =
    here.system === 'darwin'
      ? posix.join(place, app.mac.tool)
      : win32.join(here.env.ProgramFiles || 'C:\\Program Files', app.windows?.tool ?? '')
  if (!own || here.owner(tool) === null) throw new NotOpened(`This ${app.title} has no command with which it is closed`)
  await here.run(tool, own.quit, QUIT_MS)
}
