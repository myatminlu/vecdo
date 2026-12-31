import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { APP, RequestError } from '@vecdo/protocol'
import { systemProgram } from './platform.ts'
import { execFile } from './processes.ts'

const exec = promisify(execFile)

// The engine as a service of the user's session: it starts when the user logs in, and again after a crash, so that work
// goes on after a restart of the computer without opening Vecdo. An engine that was told to stop ends without an error,
// so it stays stopped. launchd on macOS, systemd on Linux.

const LABEL = `com.${APP.id}.engine`
const UNIT = `${APP.id}-engine.service`

/** How the engine is started: the Node.js that runs it now and its program, with what it needs to find the CLIs. */
export interface Program {
  command: string[]
  env: Record<string, string>
  log: string
}

export interface Service {
  /** Whether this computer can have it, and whether it is set up. */
  get(): { supported: boolean; on: boolean }
  set(on: boolean): Promise<{ supported: boolean; on: boolean }>
}

const xml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/** The LaunchAgent of the engine. */
export function launchAgent({ command, env, log }: Program): string {
  const strings = (list: string[]) => list.map((item) => `<string>${xml(item)}</string>`).join('')
  const vars = Object.entries(env)
    .map(([key, value]) => `<key>${xml(key)}</key><string>${xml(value)}</string>`)
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${strings(command)}</array>
<key>EnvironmentVariables</key><dict>${vars}</dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>60</integer>
<key>StandardOutPath</key><string>${xml(log)}</string>
<key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`
}

/** The systemd unit of the engine, for the user. */
export function systemdUnit({ command, env, log }: Program): string {
  const quote = (word: string) => `"${word.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
  return `[Unit]
Description=${APP.name} engine

[Service]
ExecStart=${command.map(quote).join(' ')}
${Object.entries(env)
  .map(([key, value]) => `Environment=${quote(`${key}=${value}`)}`)
  .join('\n')}
Restart=on-failure
RestartSec=60
StandardOutput=append:${log}
StandardError=append:${log}

[Install]
WantedBy=default.target
`
}

/** Runs a program of the system, like launchctl. */
type Run = (command: string, args: string[]) => Promise<unknown>

/**
 * The service of this computer's system, or one that says it is not supported. `home` and `run` are for tests, which
 * must not touch the user's own services.
 */
export function hostService(
  program: Program,
  { home = homedir(), run = exec as Run, platform = process.platform } = {},
): Service {
  if (platform === 'darwin') {
    const file = join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`)
    const domain = `gui/${process.getuid?.() ?? 0}`
    return {
      get: () => ({ supported: true, on: existsSync(file) }),
      async set(on) {
        // Taken out first, also when it is set up again with another program.
        await run(systemProgram('launchctl'), ['bootout', `${domain}/${LABEL}`]).catch(() => {}) // it was not loaded
        if (!on) rmSync(file, { force: true })
        else {
          mkdirSync(dirname(file), { recursive: true })
          writeFileSync(file, launchAgent(program), { mode: 0o644 })
          await run(systemProgram('launchctl'), ['bootstrap', domain, file]).catch((error: Error) => {
            rmSync(file, { force: true })
            throw new RequestError('internal', `macOS did not take the service: ${error.message}`)
          })
        }
        return { supported: true, on: existsSync(file) }
      },
    }
  }
  if (platform === 'linux') {
    const file = join(home, '.config', 'systemd', 'user', UNIT)
    return {
      get: () => ({ supported: true, on: existsSync(file) }),
      async set(on) {
        if (!on) {
          await run(systemProgram('systemctl'), ['--user', 'disable', UNIT]).catch(() => {})
          rmSync(file, { force: true })
        } else {
          mkdirSync(dirname(file), { recursive: true })
          writeFileSync(file, systemdUnit(program), { mode: 0o644 })
          await run(systemProgram('systemctl'), ['--user', 'daemon-reload']).catch(() => {})
          await run(systemProgram('systemctl'), ['--user', 'enable', UNIT]).catch((error: Error) => {
            rmSync(file, { force: true })
            throw new RequestError('internal', `systemd did not take the service: ${error.message}`)
          })
        }
        return { supported: true, on: existsSync(file) }
      },
    }
  }
  const unsupported = { supported: false, on: false }
  return {
    get: () => unsupported,
    set: async () => {
      // There the app starts itself (start-at-login.ts of the app).
      const why =
        platform === 'win32'
          ? `On Windows the app of ${APP.name} turns this on: Settings › General › Start with your computer`
          : `${APP.name} cannot start by itself on this system yet`
      throw new RequestError('invalid', why)
    },
  }
}
