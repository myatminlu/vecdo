import { execFileSync, execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import {
  keepLogins,
  sshAgent,
  windowsGuard,
  windowsHasGuard,
  windowsSsh,
  windowsSshAgentInGuard,
} from '../src/guard.ts'
import { testCredentials } from '../src/secrets.ts'
import { windowsHelper } from '../src/windows-helper.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

// vecdo-windows.exe, which CI builds on Windows before the tests. Elsewhere there is none, and these do not run.
const helper = windowsHelper()

test.runIf(helper !== null)('keys and long texts are kept in the Credential Manager, and removed', async () => {
  // Names of their own, never those of Vecdo on this computer.
  const prefix = `VecdoTest-${randomUUID().slice(0, 8)}`
  const secrets = testCredentials(helper as string, prefix)
  onTestFinished(async () => {
    await secrets.remove('key')
    await secrets.saveText('login', null)
  })

  await secrets.save('key', 'sk-ant-api03-abc_DEF-123')
  // The command that Claude Code runs with cmd.exe prints it, and nothing else.
  const env = { ...process.env, VECDO_SECRETS: prefix }
  expect(execSync(secrets.command('key'), { encoding: 'utf8', env })).toBe('sk-ant-api03-abc_DEF-123')
  await expect(secrets.save('key', 'not "a" key')).rejects.toThrow('This is not a key')

  // Longer than Windows keeps in one secret, and in any script.
  const text = JSON.stringify({ token: 'x'.repeat(7_000), name: 'မြန်မာ' })
  await secrets.saveText('login', text)
  expect(await secrets.readText('login')).toBe(text)
  await secrets.saveText('login', 'short')
  expect(await secrets.readText('login')).toBe('short')

  await secrets.saveText('login', null)
  expect(await secrets.readText('login')).toBeNull()
  await secrets.remove('key')
  expect(() => execSync(secrets.command('key'), { encoding: 'utf8', env, stdio: 'pipe' })).toThrow()
})

// The guard of Windows, which needs Windows 11 24H2 or later with its update of October 2026: on GitHub the image
// windows-11-arm has it, windows-latest does not.
const guarded = helper !== null && (await windowsHasGuard(helper))

// The job of CI on windows-11-arm says that its image has the guard, so that the test below cannot be skipped there.
test.runIf(process.env.VECDO_EXPECT_GUARD === '1')('this Windows has the guard', () => {
  expect(guarded).toBe(true)
})

test.runIf(guarded)(
  'in the guard of Windows a program changes only its folders, and not what stays closed',
  async () => {
    const open = temporaryFolder()
    // Not in the folder of temporary files, which the guard opens.
    const outside = mkdtempSync(join(homedir(), 'vecdo-guard-'))
    onTestFinished(() => rmSync(outside, { recursive: true, force: true }))
    writeFileSync(join(outside, 'mine.txt'), 'mine')
    mkdirSync(join(open, 'hooks'))
    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const script = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
      `tryTo('write', () => fs.writeFileSync(${JSON.stringify(join(open, 'new.txt'))}, 'ok'))`,
      `tryTo('change', () => fs.writeFileSync(${JSON.stringify(join(outside, 'mine.txt'))}, 'changed'))`,
      `tryTo('create', () => fs.writeFileSync(${JSON.stringify(join(outside, 'new.txt'))}, 'new'))`,
      `tryTo('hook', () => fs.writeFileSync(${JSON.stringify(join(open, 'hooks', 'post-checkout'))}, 'x'))`,
      `tryTo('read', () => fs.readFileSync(${JSON.stringify(join(outside, 'mine.txt'))}))`,
    ].join('; ')
    const [file = '', ...args] = guard([process.execPath, '-e', script], [open], [join(open, 'hooks')])
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true })
    expect(said.trim().split(/\r?\n/)).toEqual(['write yes', 'change no', 'create no', 'hook no', 'read yes'])
    expect(readFileSync(join(outside, 'mine.txt'), 'utf8')).toBe('mine')
  },
  120_000,
)

test.runIf(guarded)(
  'in the guard of Windows neither the key of the engine nor the logins of the other accounts can be read',
  async () => {
    const data = temporaryFolder()
    const dataDir = join(data, 'vecdo')
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const key = join(dataDir, 'engine.json')
    expect(readFileSync(key, 'utf8')).toContain(engine.token)
    // Like the auth.json of Codex in the folder of each account.
    const own = join(dataDir, 'accounts', 'own')
    const other = join(dataDir, 'accounts', 'other')
    for (const [folder, login] of [
      [own, 'own login'],
      [other, 'other login'],
    ] as const) {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'auth.json'), login)
    }
    const note = join(dataDir, 'context', 'note.md')
    mkdirSync(join(dataDir, 'context'), { recursive: true })
    writeFileSync(note, 'notes')
    const guard = windowsGuard(helper as string, join(data, 'policies'))
    const script = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
      `tryTo('key', () => fs.readFileSync(${JSON.stringify(key)}))`,
      `tryTo('other', () => fs.readFileSync(${JSON.stringify(join(other, 'auth.json'))}))`,
      `tryTo('own', () => fs.readFileSync(${JSON.stringify(join(own, 'auth.json'))}))`,
      `tryTo('note', () => fs.readFileSync(${JSON.stringify(note)}))`,
    ].join('; ')
    // The data of Vecdo lies in the folder of temporary files here, which the guard opens: what is closed in it wins.
    const [file = '', ...args] = guard([process.execPath, '-e', script], [own])
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true })
    expect(said.trim().split(/\r?\n/)).toEqual(['key no', 'other no', 'own yes', 'note yes'])
  },
  120_000,
)

test.runIf(guarded)(
  'in the guard of Windows the default login of a CLI outside the data of Vecdo is read only by the agents of that login',
  () => {
    const home = temporaryFolder()
    // Like the first logins of Codex and Claude Code, which their adapters name.
    const codex = join(home, '.codex', 'auth.json')
    const claude = join(home, '.claude.json*')
    keepLogins(codex, claude)
    const files = { codex, claude: join(home, '.claude.json'), settings: join(home, '.codex', 'config.toml') }
    for (const [name, path] of Object.entries(files)) {
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, name)
    }
    const guard = windowsGuard(helper as string, join(home, 'policies'))
    const reads = (own: string[]) => {
      const script = [
        "const fs = require('node:fs')",
        "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
        ...Object.entries(files).map(
          ([name, path]) => `tryTo('${name}', () => fs.readFileSync(${JSON.stringify(path)}))`,
        ),
      ].join('; ')
      // The folders of the test lie in the folder of temporary files, which the guard opens: what is closed in it wins.
      const [file = '', ...args] = guard([process.execPath, '-e', script], [], [], own)
      return execFileSync(file, args, { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)
    }
    expect(reads([codex])).toEqual(['codex yes', 'claude no', 'settings yes'])
    expect(reads([claude])).toEqual(['codex no', 'claude yes', 'settings yes'])
    expect(reads([])).toEqual(['codex no', 'claude no', 'settings yes'])
  },
  120_000,
)

test.runIf(guarded)(
  'in the guard of Windows files with passwords, keys and tokens cannot be read, as on macOS, and the rest of their folders can',
  () => {
    const home = temporaryFolder()
    const secret = {
      aws: '.aws/credentials',
      gcloud: 'AppData/Roaming/gcloud/credentials.db',
      netrc: '_netrc',
      git: '.git-credentials',
      chrome: 'AppData/Local/Google/Chrome/User Data/Default/Network/Cookies',
      logins: 'AppData/Local/Google/Chrome/User Data/Profile 1/Login Data',
      cookieKey: 'AppData/Local/Google/Chrome/User Data/Local State',
      edge: 'AppData/Local/Microsoft/Edge/User Data/Default/Network/Cookies',
      opera: 'AppData/Roaming/Opera Software/Opera Stable/Login Data',
      vecdo: 'AppData/Roaming/Vecdo/Partitions/vecdo-browser/Network/Cookies',
      firefox: 'AppData/Roaming/Mozilla/Firefox/Profiles/abcd.default-release/logins.json',
    }
    const open = {
      // The Credential Manager stays open, as the CLIs and git sign in with it, like the keychain on macOS.
      credentials: 'AppData/Roaming/Microsoft/Credentials/ABC123',
      awsConfig: '.aws/config',
      bookmarks: 'AppData/Local/Google/Chrome/User Data/Default/Bookmarks',
      publicKey: '.ssh/id_test.pub',
    }
    for (const path of [...Object.values(secret), ...Object.values(open)]) {
      mkdirSync(dirname(join(home, path)), { recursive: true })
      writeFileSync(join(home, path), 'x')
    }
    const guard = windowsGuard(helper as string, join(home, 'policies'), home)
    const files = { ...secret, ...open }
    const script = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
      ...Object.entries(files).map(
        ([name, path]) => `tryTo('${name}', () => fs.readFileSync(${JSON.stringify(join(home, path))}))`,
      ),
    ].join('; ')
    // The home of the test lies in the folder of temporary files, which the guard opens: what is closed in it wins.
    const [file = '', ...args] = guard([process.execPath, '-e', script], [])
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)
    expect(said).toEqual([
      ...Object.keys(secret).map((name) => `${name} no`),
      ...Object.keys(open).map((n) => `${n} yes`),
    ])
  },
  120_000,
)

test.runIf(guarded)(
  'in the guard of Windows the keys of ssh that ssh-agent holds are closed only when git signs with it there',
  () => {
    const home = temporaryFolder()
    mkdirSync(join(home, '.ssh'))
    for (const name of ['held', 'other']) {
      writeFileSync(join(home, '.ssh', name), 'private')
      writeFileSync(join(home, '.ssh', `${name}.pub`), `ssh-ed25519 AAAA${name} me@here`)
    }
    const { keys } = sshAgent
    const { gitUsesIt, agentInGuard } = windowsSsh
    onTestFinished(() => {
      sshAgent.keys = keys
      windowsSsh.gitUsesIt = gitUsesIt
      windowsSsh.agentInGuard = agentInGuard
    })
    sshAgent.keys = () => ['ssh-ed25519 AAAAheld']
    const guard = windowsGuard(helper as string, join(home, 'policies'), home)
    const reads = () => {
      const script = [
        "const fs = require('node:fs')",
        "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
        ...['held', 'held.pub', 'other'].map(
          (name) => `tryTo('${name}', () => fs.readFileSync(${JSON.stringify(join(home, '.ssh', name))}))`,
        ),
      ].join('; ')
      const [file = '', ...args] = guard([process.execPath, '-e', script], [])
      return execFileSync(file, args, { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)
    }
    windowsSsh.agentInGuard = true
    windowsSsh.gitUsesIt = () => true
    expect(reads()).toEqual(['held no', 'held.pub yes', 'other yes'])
    // Git reads the key itself when the agent cannot be reached from the guard, or with the ssh of Git for Windows.
    windowsSsh.agentInGuard = false
    expect(reads()).toEqual(['held yes', 'held.pub yes', 'other yes'])
    windowsSsh.agentInGuard = true
    windowsSsh.gitUsesIt = () => false
    expect(reads()).toEqual(['held yes', 'held.pub yes', 'other yes'])
  },
  120_000,
)

// Only where the job of CI may start the agent of Windows: whether the guard reaches it, which decides the test above.
test.runIf(guarded && process.env.VECDO_EXPECT_GUARD === '1')(
  'the guard of Windows tells whether ssh-agent can be reached from within it',
  async () => {
    const powershell = (command: string) =>
      execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true })
    powershell('Set-Service ssh-agent -StartupType Manual; Start-Service ssh-agent')
    const folder = temporaryFolder()
    const key = join(folder, 'id_probe')
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key], { windowsHide: true })
    execFileSync('ssh-add', [key], { windowsHide: true, stdio: 'ignore' })
    onTestFinished(() => {
      try {
        execFileSync('ssh-add', ['-d', key], { windowsHide: true, stdio: 'ignore' })
      } catch {}
    })
    const guard = windowsGuard(helper as string, join(folder, 'policies'))
    const reached = await windowsSshAgentInGuard(guard)
    const [file = '', ...args] = guard(['ssh-add', '-l'], [])
    let inside: string
    try {
      inside = execFileSync(file, args, { encoding: 'utf8', windowsHide: true })
    } catch (error) {
      const { status, stdout, stderr } = error as { status?: number; stdout?: string; stderr?: string }
      inside = `exit ${status}: ${stdout ?? ''} ${stderr ?? ''}`
    }
    console.log(`ssh-agent from within the guard: ${reached}; ssh-add -l said: ${inside.trim()}`)
    expect(typeof reached).toBe('boolean')
  },
  120_000,
)
