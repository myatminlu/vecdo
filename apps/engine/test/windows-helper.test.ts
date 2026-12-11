import { execFileSync, execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { copyAsAgent } from '../src/as-agent.ts'
import { Attachments } from '../src/attachments.ts'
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
import { SkillInstaller } from '../src/skill-install.ts'
import type { Store } from '../src/store.ts'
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

/**
 * A link to a file, which Windows lets only administrators and developers make: `false` where it may not be made. The
 * job of CI on windows-11-arm may, so that what is behind a link is tested there.
 */
function linkedFile(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, 'file')
    return true
  } catch (error) {
    if (process.env.VECDO_EXPECT_GUARD === '1') throw error
    return false
  }
}

/**
 * An engine with its key and the login of another account, the folder of a task with what an agent made and with links
 * to what is closed to it, and the guard of Windows. A junction is the link to a folder that everyone may make there.
 */
async function closedAndOpen() {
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
  const other = join(dataDir, 'accounts', 'other')
  mkdirSync(join(other, 'skill'), { recursive: true })
  writeFileSync(join(other, 'auth.json'), 'other login')
  writeFileSync(join(other, 'skill', 'SKILL.md'), 'A skill of another account')
  const work = join(data, 'work')
  mkdirSync(join(work, 'skill', 'more'), { recursive: true })
  writeFileSync(join(work, 'shot.txt'), 'the result')
  writeFileSync(join(work, 'skill', 'SKILL.md'), 'A skill of the agent')
  writeFileSync(join(work, 'skill', 'more', 'notes.md'), 'More of it')
  const hasLink = linkedFile(key, join(work, 'notes.json'))
  symlinkSync(join(dataDir, 'accounts'), join(work, 'others'), 'junction')
  const guard = windowsGuard(helper as string, join(data, 'policies'))
  return { data, dataDir, key, other, work, hasLink, guard }
}

// The engine runs outside the guard. What an agent names, like the file of show_file or the folder of add_skill, it
// copies in the guard (as-agent.ts), so that it is never the way to the key of the engine or the login of another
// account: on Windows in a container of vecdo-windows.exe, like every program of an agent.
test.runIf(guarded)(
  'in the guard of Windows the engine keeps no file for an agent that is closed to agents, also behind a link',
  async () => {
    const { dataDir, key, other, work, hasLink, guard } = await closedAndOpen()
    // What the guard gives a program that opens what is closed: EPERM, by which the copy says "closed" and not "failed".
    const opening = (name: string, path: string) =>
      `try { fs.closeSync(fs.openSync(${JSON.stringify(path)}, 'r')); console.log('${name} opened') } catch (error) { console.log('${name} ' + error.code) }`
    const script = [
      "const fs = require('node:fs')",
      opening('key', key),
      opening('other', join(other, 'auth.json')),
      opening('behind a junction', join(work, 'others', 'other', 'auth.json')),
      ...(hasLink ? [opening('behind a link', join(work, 'notes.json'))] : []),
      opening('own', join(work, 'shot.txt')),
      opening('gone', join(work, 'gone.mp4')),
    ].join('; ')
    const [file = '', ...args] = guard([process.execPath, '-e', script], [work])
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)

    const kept = join(dataDir, 'attachments')
    const attachments = new Attachments(kept, guard)
    const closed = (name: string) =>
      `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the login of another account`
    const refused: [name: string, path: string][] = [
      ['engine.json', key],
      ['auth.json', join(other, 'auth.json')],
      ['auth.json', join(work, 'others', 'other', 'auth.json')],
      ...(hasLink ? [['notes.json', join(work, 'notes.json')] as [string, string]] : []),
    ]
    const ended: string[] = []
    for (const [, path] of refused) {
      ended.push(
        await attachments.keepFile(path).then(
          () => 'kept',
          (error: Error) => error.message,
        ),
      )
    }
    // All of it is said before any of it is looked at, so that the log of a run shows how each ended.
    console.log(`What the guard of Windows gives a program that opens a file: ${said.join(', ')}`)
    console.log(`What the engine says to an agent that shows a closed file: ${JSON.stringify(ended)}`)
    expect(said).toEqual([
      'key EPERM',
      'other EPERM',
      'behind a junction EPERM',
      ...(hasLink ? ['behind a link EPERM'] : []),
      'own opened',
      'gone ENOENT',
    ])
    expect(ended).toEqual(refused.map(([name]) => closed(name)))
    // Nothing of them is left where agents read the kept files.
    expect(readdirSync(kept)).toEqual([])
    // A file of the task is kept as before, and one that is not there says so.
    const shot = await attachments.keepFile(join(work, 'shot.txt'))
    expect(readFileSync(shot.path, 'utf8')).toBe('the result')
    await expect(attachments.keepFile(join(work, 'gone.mp4'))).rejects.toThrow('No file')
    expect(readdirSync(kept)).toEqual([shot.id])
  },
  180_000,
)

test.runIf(guarded)(
  'in the guard of Windows the engine copies a folder of an agent without its links, and never that of another account',
  async () => {
    const { data, dataDir, key, other, work, hasLink, guard } = await closedAndOpen()
    // A folder, like a skill that an agent adds: with a git folder, a junction to the folder of another account, and a
    // link to the key of the engine in it.
    const into = join(data, 'skills')
    mkdirSync(join(work, 'skill', '.git'), { recursive: true })
    mkdirSync(into)
    writeFileSync(join(work, 'skill', '.git', 'config'), 'x')
    symlinkSync(other, join(work, 'skill', 'another'), 'junction')
    if (hasLink) linkedFile(key, join(work, 'skill', 'key.json'))
    const copy = (from: string, name: string, most = {}) =>
      copyAsAgent(guard, 'folder', from, join(into, name), into, most)
    const ended = {
      own: await copy(join(work, 'skill'), 'skill'),
      // More than it may hold: SKILL.md, more and more/notes.md are three.
      large: await copy(join(work, 'skill'), 'large', { files: 2 }),
      theirs: await copy(join(other, 'skill'), 'theirs'),
      'behind a junction': await copy(join(work, 'others', 'other', 'skill'), 'linked'),
      // A junction in the place of the folder itself is no folder.
      'a junction': await copy(join(work, 'others'), 'junction'),
      gone: await copy(join(work, 'gone'), 'gone'),
    }
    // The same as add_skill does it: the copy that is looked at before the question is the engine's own, with nothing
    // of another account in it, and a folder of another account gives none.
    const staging = join(dataDir, 'skill-staging')
    const store = { skillOrigins: () => ({}), noteSkillOrigin: () => {} } as unknown as Store
    const skills = new SkillInstaller({ user: join(data, 'agents', 'skills'), staging, store, guard })
    const id = randomUUID()
    const staged = await skills.stage(id, join(work, 'skill')).catch((error: Error) => error.message)
    const inStaged = existsSync(staged) ? readdirSync(staged).toSorted() : []
    const refused: string[] = []
    for (const folder of [join(other, 'skill'), join(work, 'others', 'other', 'skill')]) {
      refused.push(
        await skills.stage(randomUUID(), folder).then(
          () => 'copied',
          (error: Error) => error.message,
        ),
      )
    }
    // All of it is said before any of it is looked at, so that the log of a run shows how each ended.
    console.log(`How the copies of folders ended in the guard of Windows: ${JSON.stringify(ended)}`)
    console.log(`The copy of a skill of an agent: ${staged} with ${JSON.stringify(inStaged)}`)
    console.log(`What the engine says to an agent that adds a closed folder as a skill: ${JSON.stringify(refused)}`)
    expect(ended).toEqual({
      own: 'copied',
      large: 'large',
      theirs: 'closed',
      'behind a junction': 'closed',
      'a junction': 'missing',
      gone: 'missing',
    })
    expect(readdirSync(join(into, 'skill')).toSorted()).toEqual(['SKILL.md', 'more'])
    expect(readFileSync(join(into, 'skill', 'more', 'notes.md'), 'utf8')).toBe('More of it')
    for (const name of ['theirs', 'linked', 'junction']) {
      expect(existsSync(join(into, name, 'SKILL.md')), `${name} was copied`).toBe(false)
      expect(existsSync(join(into, name, 'other')), `${name} was copied`).toBe(false)
    }
    expect(staged).toBe(join(staging, id, 'skill'))
    expect(inStaged).toEqual(['SKILL.md', 'more'])
    expect(() => skills.checkStaged(id)).not.toThrow()
    await skills.unstage(id)
    for (const why of refused) expect(why).toContain('could not be copied: agents may not read all of it')
    expect(readdirSync(staging)).toEqual([])
  },
  180_000,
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
