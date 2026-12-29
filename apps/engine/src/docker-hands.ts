import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { uptime } from 'node:os'
import type { ComputerLook, ComputerNow } from '@vecdo/protocol'
import { type ComputerEyes, computerEyes, type Running } from './computer-look.ts'
import { engineWhere } from './databases.ts'
import { appHere, appRuns, closeApp, HERE, type Here, openApp } from './docker-app.ts'
import { openDockerPort } from './docker-filter.ts'
import { said } from './local-look.ts'
import { foundProgram, program, systemProgram } from './platform.ts'
import { CONTAINER_FIELDS, serviceContainersIn } from './project-containers.ts'
import type { DockerHands } from './project-services.ts'

// What `project-services.ts` sees and does on this computer. Of docker it uses four commands, and a test holds it to them:
// `version`, `container ls` and `container inspect` only look, and `container start` starts one that is there. There is
// none here that makes, builds, pulls, stops, changes or removes something, or that signs in.

const LOOK_MS = 10_000
const START_MS = 60_000
/** More containers than a computer has: what comes after them is not looked at. */
const MOST_CONTAINERS = 300
const ID = /^[0-9a-f]{64}$/

/** From this on a battery is low, as macOS warns of it. */
const LOW_BATTERY = 20
/** What Docker itself needs at least, where the system does not say whether its memory is short. */
const NEEDS_MEMORY = 2 * 1024 ** 3

/** Whether the computer has room for an app like Docker Desktop. What nobody can tell holds nothing back. */
export function roomOf(
  memory: ComputerNow['memory'] | null,
  battery: ComputerLook['battery'],
): 'free' | 'memory' | 'battery' {
  if (battery && !battery.plugged && battery.percent <= LOW_BATTERY) return 'battery'
  const free = memory && memory.used !== null ? memory.total - memory.used : null
  return (memory?.short ?? (free !== null && free < NEEDS_MEMORY)) ? 'memory' : 'free'
}

/** What docker says why something failed: the first line after the one that only says the command again. */
export function reasonOf(error: unknown): string {
  const [, ...lines] = (error as Error).message.split('\n')
  const said = lines.map((line) => line.trim()).find((line) => line !== '')
  return said?.replace(/^Error response from daemon: /, '') ?? 'Docker did not answer in time'
}

/**
 * The ports of this computer that somebody is connected to, from what lsof (-Fn), netstat of Windows (-ano) or
 * /proc/net/tcp says. `null` for what says nothing at all: something always listens on a computer.
 */
export function connectedIn(out: string, system: NodeJS.Platform): Set<number> | null {
  const ports = new Set<number>()
  let some = false
  for (const line of out.split(/\r?\n/)) {
    const [, from, to] =
      (system === 'darwin'
        ? /^n.*?:(\d+|\*)(?:->.*:(\d+))?$/
        : system === 'win32'
          ? /^\s*TCP\s+\S+:(\d+)\s+\S+:(\d+)\s/i
          : /^\s*\d+: [0-9A-F]+:([0-9A-F]{4}) [0-9A-F]+:([0-9A-F]{4}) /
      ).exec(line) ?? []
    if (from === undefined) continue
    some = true
    const [own, other] = [from, to ?? '0'].map((port) => Number.parseInt(port, system === 'linux' ? 16 : 10))
    // What only listens has no other side.
    if (own && other) for (const port of [own, other]) ports.add(port)
  }
  return some ? ports : null
}

async function connected(): Promise<Set<number> | null> {
  if (process.platform === 'darwin') {
    const args = ['-nP', '-iTCP', '-sTCP:LISTEN,ESTABLISHED', '-Fn']
    return connectedIn(await said(systemProgram('lsof'), args, { ms: LOOK_MS }), 'darwin')
  }
  const all =
    process.platform === 'win32'
      ? ['TCP', 'TCPv6'].map((of) => said(systemProgram('netstat.exe'), ['-ano', '-p', of], { ms: LOOK_MS }))
      : ['tcp', 'tcp6'].map((of) => readFile(`/proc/net/${of}`, 'utf8').catch(() => ''))
  return connectedIn((await Promise.all(all)).join('\n'), process.platform === 'win32' ? 'win32' : 'linux')
}

/** How long a connection has to stay: the proxy of Docker takes one at once, and ends it where nobody is behind it. */
const STAYS_MS = 300
const CONNECT_MS = 2_000

/** Whether somebody answers on a port of this computer and stays there. Nothing is sent to it. */
export async function answersOn(port: number): Promise<boolean> {
  const on = (host: string) =>
    new Promise<boolean>((done) => {
      const socket = connect({ host, port })
      let timer = setTimeout(() => end(false), CONNECT_MS)
      const end = (is: boolean) => {
        clearTimeout(timer)
        socket.destroy()
        done(is)
      }
      socket.once('connect', () => {
        clearTimeout(timer)
        timer = setTimeout(() => end(true), STAYS_MS)
      })
      socket.once('data', () => end(true))
      for (const over of ['end', 'close', 'error']) socket.once(over, () => end(false))
    })
  return (await Promise.all(['127.0.0.1', '::1'].map(on))).includes(true)
}

/** The docker command, which runs as long as somebody is in a container with it, or builds an image. No port shows that. */
const COMMAND = /(^|\/)(docker(-compose|-buildx)?|com\.docker\.cli)$/

/** What of the computer the tests make up. */
export interface HandsParts {
  eyes?: Pick<ComputerEyes, 'programs' | 'memory' | 'battery'>
  here?: Here
  /** Whether the docker command goes to a Docker of this computer. */
  isHere?: () => boolean
  /** Whether there is a docker command at all. */
  isThere?: () => boolean
  docker?: (args: string[], ms: number) => Promise<string>
  /** The ports of this computer on which a Docker may answer, instead of the usual ones. */
  ports?: () => number[]
}

export function dockerHands({
  eyes = computerEyes(),
  here = HERE,
  isHere = () => engineWhere('docker', [], {}) === 'here',
  isThere = () => foundProgram('docker') !== null,
  docker = (args, ms) => said(program('docker'), args, { ms }),
  ports,
}: HandsParts = {}): DockerHands {
  /** The programs of the user, `null` when the system does not say them. */
  const programs = async (): Promise<Running[] | null> => {
    const now = await eyes.programs().catch(() => null)
    return now?.all.filter(({ own }) => own) ?? null
  }
  /** Whether the app ran when that was last said, for when it is not. */
  let ran = false
  return {
    async look() {
      // Never the Docker of another computer, whatever answers there.
      if (!isHere()) return { is: 'other' }
      const ready = await docker(['version', '--format', '{{.Server.Version}}'], LOOK_MS).then(
        (version) => version.trim() !== '',
        () => false,
      )
      if (ready) return { is: 'ready' }
      const all = await programs()
      const app = appHere(all ?? [], here)
      if (!app) return { is: isThere() ? 'other' : 'none' }
      if (all) ran = appRuns(all, app)
      return { is: ran ? 'starting' : 'closed', app: app.title }
    },
    async program() {
      const all = await programs()
      const app = all && appHere(all, here)
      if (!all || !app) return null
      const own = all.filter((one) => appRuns([one], app))
      // It starts itself a few times more: the one counts that none of these started.
      const first = own.filter(({ parent }) => !own.some(({ id }) => id === parent)).map(({ id }) => id)
      return first.length === 0 ? 0 : Math.min(...first)
    },
    async open() {
      const app = appHere((await programs()) ?? [], here)
      if (!app) throw new Error('There is no app here that Vecdo opens for Docker')
      await openApp(app, here)
    },
    async close() {
      const app = appHere((await programs()) ?? [], here)
      if (app) await closeApp(app, here)
    },
    async containers() {
      if (!isHere()) return null
      try {
        const listed = await docker(['container', 'ls', '--all', '--quiet', '--no-trunc'], LOOK_MS)
        const ids = listed.split('\n').filter((id) => ID.test(id))
        if (ids.length === 0) return []
        const asked = ids.slice(0, MOST_CONTAINERS)
        return serviceContainersIn(
          await docker(['container', 'inspect', '--format', CONTAINER_FIELDS, ...asked], LOOK_MS),
        )
      } catch {
        return null
      }
    },
    async start(id) {
      if (!ID.test(id) || !isHere()) throw new Error('This is no container of this computer')
      try {
        await docker(['container', 'start', id], START_MS)
      } catch (error) {
        throw new Error(reasonOf(error))
      }
    },
    answers: answersOn,
    openPort: () => openDockerPort(ports?.()),
    async used(asked) {
      const all = await programs()
      if (!all) return null
      if (all.some(({ file }) => COMMAND.test(file))) return true
      if (asked.length === 0) return false
      const now = await connected().catch(() => null)
      return now && asked.some((port) => now.has(port))
    },
    async room() {
      const [memory, battery] = await Promise.all([eyes.memory().catch(() => null), eyes.battery().catch(() => null)])
      return roomOf(memory, battery)
    },
    upSince: () => Date.now() - uptime() * 1000,
  }
}
