import { execFileSync } from 'node:child_process'
import { program, systemProgram } from './platform.ts'

// What Vecdo looks at on this computer to tell whether a database is here: the programs that listen on a port or a
// socket, whether a port answers, and the containers of the local Docker. The only programs that the judging of
// commands starts, by their whole paths, so that databases.ts and the rest that read the commands of agents start none
// (programs.test.ts).

/** The names of the programs in what lsof prints with -Fc. */
const names = (out: string) =>
  out
    .split('\n')
    .filter((line) => line.startsWith('c'))
    .map((line) => line.slice(1))

/** What Vecdo looks at on this computer, which the tests replace. */
export const probe = {
  /**
   * The names of the programs that listen on a port or a socket of this computer: `[]` for none, `null` when it cannot
   * tell. A server of a database listens itself; a tunnel to another computer is ssh, kubectl and the like.
   */
  listener(target: { port: number } | { socket: string }): string[] | null {
    // Windows has no lsof: netstat says which process listens, and tasklist its name.
    if (process.platform === 'win32') return 'port' in target ? windowsListeners(target.port) : null
    const args =
      'port' in target
        ? ['+c', '0', '-nP', `-iTCP:${target.port}`, '-sTCP:LISTEN', '-Fc']
        : ['+c', '0', '-nP', '-Fc', '--', target.socket]
    let found: string[] | null
    try {
      found = names(
        execFileSync(systemProgram('lsof'), args, {
          encoding: 'utf8',
          timeout: 4_000,
          stdio: ['ignore', 'pipe', 'ignore'],
        }),
      )
    } catch (error) {
      const { status, stdout, code } = error as { status?: number | null; stdout?: string; code?: string }
      if (code === 'ENOENT' || status === undefined || status === null) return null
      // lsof ends with 1 when it found nothing.
      found = names(stdout ?? '')
    }
    // lsof shows only the programs of this user; netstat of macOS also those of others, like the server of the
    // installer of PostgreSQL, which runs as the user postgres, as the re-review of the freedom fixes found.
    if (found.length === 0 && 'port' in target && process.platform === 'darwin') return macListeners(target.port)
    return found
  },
  /** Whether something answers on a port of this computer, which lsof may not show, like a program of another user. */
  answers(port: number): boolean {
    const kept = answered.get(port)
    if (kept && Date.now() - kept.at < 5_000) return kept.answers
    let answers: boolean
    try {
      // -G is the time to connect of the nc of macOS; that of Linux has -w.
      const wait = process.platform === 'darwin' ? '-G' : '-w'
      execFileSync(systemProgram('nc'), ['-z', wait, '1', '127.0.0.1', String(port)], {
        stdio: 'ignore',
        timeout: 3_000,
      })
      answers = true
    } catch (error) {
      // Without nc, like on Windows, nothing tells: it may answer, as the re-review of the freedom fixes asked.
      answers = (error as { code?: string }).code === 'ENOENT'
    }
    answered.set(port, { at: Date.now(), answers })
    return answers
  },
  /** The images of the containers of the local Docker that publish a port, `null` when docker cannot tell. */
  publishedImages(port: number): string[] | null {
    return dockerSays(['container', 'ls', '--filter', `publish=${port}`, '--format', '{{.Image}}'])
  },
  /** The image of a container of the local Docker by its name, `null` when there is none or docker cannot tell. */
  containerImage(name: string): string | null {
    return dockerSays(['inspect', '--format', '{{.Config.Image}}', name])?.[0] ?? null
  },
}

/** What `answers` said lately, by port. */
const answered = new Map<number, { at: number; answers: boolean }>()

/** The names of the programs that listen on a port, by netstat of macOS, which names those of every user. */
function macListeners(port: number): string[] | null {
  try {
    const out = execFileSync(systemProgram('netstat'), ['-anv', '-p', 'tcp'], {
      encoding: 'utf8',
      timeout: 4_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return listenersIn(out, port, 'mac')
  } catch {
    return null
  }
}

/** The names of the programs that listen on a port, by netstat and tasklist of Windows. */
function windowsListeners(port: number): string[] | null {
  try {
    const run = (name: string, args: string[]) =>
      execFileSync(systemProgram(name), args, {
        encoding: 'utf8',
        timeout: 4_000,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      })
    const pids = listenersIn(
      `${run('netstat.exe', ['-ano', '-p', 'TCP'])}\n${run('netstat.exe', ['-ano', '-p', 'TCPv6'])}`,
      port,
      'windows',
    )
    return [...new Set(pids)].map((pid) => {
      const row = run('tasklist.exe', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']).trim()
      return (/^"([^"]+)"/.exec(row)?.[1] ?? pid).replace(/\.exe$/i, '')
    })
  } catch {
    return null
  }
}

/**
 * What listens on a port in the output of netstat: the names of the programs on macOS (from its process:pid column),
 * the ids of the processes on Windows.
 */
export function listenersIn(out: string, port: number, from: 'mac' | 'windows'): string[] {
  return out.split(/\r?\n/).flatMap((line) => {
    const parts = line.trim().split(/\s+/)
    if (from === 'windows') {
      // Its state is in the language of Windows, like ABHÖREN; a listening socket has no foreign address, 0.0.0.0:0.
      const listens = /^TCP/i.test(parts[0] ?? '') && /^(0\.0\.0\.0|\[::\]|\*):(0|\*)$/.test(parts[2] ?? '')
      return listens && (parts[1] ?? '').endsWith(`:${port}`) && parts[4] ? [parts[4]] : []
    }
    if (!/^tcp/.test(parts[0] ?? '') || parts[5] !== 'LISTEN' || !(parts[3] ?? '').endsWith(`.${port}`)) return []
    const owner = parts.slice(6).find((part) => /^[^\d:][^:]*:\d+$/.test(part))
    return owner ? [owner.replace(/:\d+$/, '')] : []
  })
}

/** What docker said lately, by its words. */
const said = new Map<string, { at: number; lines: string[] | null }>()

/** The lines that the docker of this computer prints, `null` when it cannot run, kept for a few seconds. */
function dockerSays(args: string[]): string[] | null {
  const key = args.join('\0')
  const kept = said.get(key)
  if (kept && Date.now() - kept.at < 5_000) return kept.lines
  const lines = dockerRuns(args)
  said.set(key, { at: Date.now(), lines })
  return lines
}

function dockerRuns(args: string[]): string[] | null {
  try {
    const out = execFileSync(program('docker'), args, {
      encoding: 'utf8',
      timeout: 4_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return out
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
  } catch {
    return null
  }
}
