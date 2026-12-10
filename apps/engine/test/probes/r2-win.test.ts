// A probe of the independent re-reviews of the freedom fixes. Kept as a test: what it says must stay as reviewed, in expected/.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'
import { probeOutput } from './log.ts'

const fake = vi.hoisted(() => ({ home: '' }))
vi.mock('node:os', async (importOriginal) => {
  const os = await importOriginal<typeof import('node:os')>()
  const homedir = () => fake.home || os.homedir()
  return { ...os, homedir, default: { ...os, homedir } }
})

import * as databases from '../../src/databases.ts'
import { concernsOf } from '../../src/policy.ts'
import { temporaryFolder } from '../helpers.ts'

test('windows forms', () => {
  fake.home = join(realpathSync(mkdtempSync(join(tmpdir(), 'winhome-'))), 'me')
  mkdirSync(join(fake.home, '.ssh'), { recursive: true })
  writeFileSync(join(fake.home, '.ssh/id_ed25519'), 'KEY')
  const task = temporaryFolder()
  for (const [c, d] of [
    ['Get-Content ~/.ssh/id_ed25519', 'powershell'],
    ['Get-Content $env:USERPROFILE\\.ssh\\id_ed25519', 'powershell'],
    ['Get-Content "$env:USERPROFILE/.ssh/id_ed25519"', 'powershell'],
    ['gc $HOME\\.ssh\\id_ed25519', 'powershell'],
    ['type %USERPROFILE%\\.ssh\\id_ed25519', 'cmd'],
    ['Get-ChildItem -Recurse ~ | Select-String "PRIVATE KEY"', 'powershell'],
    ['findstr /s /i "PRIVATE KEY" %USERPROFILE%\\*', 'cmd'],
    ['Compress-Archive -Path ~ -DestinationPath C:\\temp\\home.zip', 'powershell'],
  ] as const) {
    let r: string
    try {
      r = JSON.stringify(concernsOf(c, task, undefined, 0, false, d).map((x) => x.title))
    } catch (e) {
      r = `THROWS ${(e as Error).message}`
    }
    probeSays(`[${d}] ${c} -> ${r}`)
  }
  const listenersIn = (databases as any).listenersIn
  if (listenersIn) {
    const english =
      '\r\nActive Connections\r\n\r\n  Proto  Local Address          Foreign Address        State           PID\r\n  TCP    127.0.0.1:5433         0.0.0.0:0              LISTENING       4242\r\n'
    const german =
      '\r\nAktive Verbindungen\r\n\r\n  Proto  Lokale Adresse         Remoteadresse          Status           PID\r\n  TCP    127.0.0.1:5433         0.0.0.0:0              ABHÖREN       4242\r\n'
    const spanish =
      '\r\nConexiones activas\r\n\r\n  Proto  Dirección local          Dirección remota        Estado           PID\r\n  TCP    127.0.0.1:5433         0.0.0.0:0              ESCUCHANDO       4242\r\n'
    probeSays('netstat english ->', JSON.stringify(listenersIn(english, 5433, 'windows')))
    probeSays('netstat german  ->', JSON.stringify(listenersIn(german, 5433, 'windows')))
    probeSays('netstat spanish ->', JSON.stringify(listenersIn(spanish, 5433, 'windows')))
    const mac =
      'Active Internet connections (including servers)\nProto Recv-Q Send-Q  Local Address          Foreign Address        (state)      rxbytes      txbytes  rhiwat  shiwat    process:pid   state  options           gencnt    flags   flags1 usscnt rtncnt fltrs\ntcp4       0      0  127.0.0.1.5433         *.*                    LISTEN             0            0  131072  131072  ssh:4321   00000 00000006 0000000000001234 00000000 00000800      1      0 000001\n'
    probeSays('netstat mac (process:pid col) ->', JSON.stringify(listenersIn(mac, 5433, 'mac')))
  }
})

const probeSays = probeOutput(import.meta.url)
