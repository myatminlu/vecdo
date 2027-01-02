import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { hostService, launchAgent, type Service, systemdUnit } from '../src/service.ts'
import { connect, memorySecrets, temporaryFolder } from './helpers.ts'

const program = {
  command: ['/opt/homebrew/bin/node', '/Applications/Vecdo & Co.app/engine/main.ts'],
  env: { PATH: '/opt/homebrew/bin:/usr/bin', VECDO_HOME: '/Users/me/vecdo' },
  log: '/Users/me/vecdo/engine.log',
}

test('the LaunchAgent starts the engine at login and after a crash, but not after it was told to stop', () => {
  const plist = launchAgent(program)
  expect(plist).toContain('<key>Label</key><string>com.vecdo.engine</string>')
  expect(plist).toContain('<string>/Applications/Vecdo &amp; Co.app/engine/main.ts</string>')
  expect(plist).toContain('<key>PATH</key><string>/opt/homebrew/bin:/usr/bin</string>')
  expect(plist).toContain('<key>RunAtLoad</key><true/>')
  // An engine that ends without an error, like after "vecdo quit", stays stopped.
  expect(plist).toContain('<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>')
  const unit = systemdUnit(program)
  expect(unit).toContain('ExecStart="/opt/homebrew/bin/node" "/Applications/Vecdo & Co.app/engine/main.ts"')
  expect(unit).toContain('Environment="VECDO_HOME=/Users/me/vecdo"')
  expect(unit).toContain('Restart=on-failure')
})

test('macOS: it is set up and taken out with launchctl, in a home of the test', async () => {
  const home = temporaryFolder()
  const ran: string[] = []
  const service = hostService(program, {
    home,
    platform: 'darwin',
    run: async (command, args) => void ran.push([command, ...args].join(' ')),
  })
  const file = join(home, 'Library', 'LaunchAgents', 'com.vecdo.engine.plist')
  expect(service.get()).toEqual({ supported: true, on: false })
  expect(await service.set(true)).toEqual({ supported: true, on: true })
  expect(readFileSync(file, 'utf8')).toBe(launchAgent(program))
  expect(ran).toEqual([
    // By the whole path of the system's launchctl, never one that comes first on PATH.
    expect.stringMatching(/^(\/|[A-Za-z]:\\)\S*launchctl bootout gui\/\d+\/com\.vecdo\.engine$/),
    expect.stringMatching(/^(\/|[A-Za-z]:\\)\S*launchctl bootstrap gui\/\d+ /),
  ])
  expect(await service.set(false)).toEqual({ supported: true, on: false })
  expect(existsSync(file)).toBe(false)
  // When macOS refuses it, nothing is left behind.
  const refusing = hostService(program, {
    home,
    platform: 'darwin',
    run: async (_, args) => {
      if (args[0] === 'bootstrap') throw new Error('Input/output error')
    },
  })
  await expect(refusing.set(true)).rejects.toThrow('macOS did not take the service: Input/output error')
  expect(existsSync(file)).toBe(false)
  // On Windows the app does it, and a terminal is told where.
  const windows = hostService(program, { home, platform: 'win32' })
  expect(windows.get()).toEqual({ supported: false, on: false })
  await expect(windows.set(true)).rejects.toThrow('Settings › General › Start with your computer')
})

test('the app and the terminal ask the engine whether it starts with the session, and change it', async () => {
  let on = false
  const service: Service = {
    get: () => ({ supported: true, on }),
    set: async (want) => {
      on = want
      return { supported: true, on }
    },
  }
  const echo = echoAdapter()
  const engine = await startEngine(
    join(temporaryFolder(), 'data'),
    { echo, claude: echo, codex: echo, antigravity: echo },
    { secrets: memorySecrets(), guard: (command) => command, service },
  )
  onTestFinished(() => engine.close())
  const client = await connect(engine)
  expect(await client.request('service.get', {})).toEqual({ supported: true, on: false })
  expect(await client.request('service.set', { on: true })).toEqual({ supported: true, on: true })
  expect(on).toBe(true)
})
