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
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { copyAsAgent } from '../src/as-agent.ts'
import { Attachments } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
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

// The engine runs outside the guard. What an agent names, like the file of show_file or the folder of add_skill, it
// copies in the guard (as-agent.ts), so that it is never the way to the key of the engine or the login of another
// account: on Windows in a container of vecdo-windows.exe, like every program of an agent.
test.runIf(guarded)(
  'in the guard of Windows the engine keeps no file for an agent that is closed to agents, also behind a link',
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
    const other = join(dataDir, 'accounts', 'other')
    mkdirSync(join(other, 'skill'), { recursive: true })
    writeFileSync(join(other, 'auth.json'), 'other login')
    writeFileSync(join(other, 'skill', 'SKILL.md'), 'A skill of another account')
    // The folder of a task with what the agent made, a link to the key under another name, and a junction to the
    // folder of the accounts, which is the link to a folder that everyone may make on Windows.
    const work = join(data, 'work')
    mkdirSync(join(work, 'skill', 'more'), { recursive: true })
    writeFileSync(join(work, 'shot.txt'), 'the result')
    writeFileSync(join(work, 'skill', 'SKILL.md'), 'A skill of the agent')
    writeFileSync(join(work, 'skill', 'more', 'notes.md'), 'More of it')
    const hasLink = linkedFile(key, join(work, 'notes.json'))
    symlinkSync(join(dataDir, 'accounts'), join(work, 'others'), 'junction')

    const guard = windowsGuard(helper as string, join(data, 'policies'))
    const kept = join(dataDir, 'attachments')
    const attachments = new Attachments(kept, guard)
    const closed = (name: string) =>
      `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the login of another account`
    expect(() => attachments.keepFile(key)).toThrow(closed('engine.json'))
    expect(() => attachments.keepFile(join(other, 'auth.json'))).toThrow(closed('auth.json'))
    expect(() => attachments.keepFile(join(work, 'others', 'other', 'auth.json'))).toThrow(closed('auth.json'))
    if (hasLink) expect(() => attachments.keepFile(join(work, 'notes.json'))).toThrow(closed('notes.json'))
    // Nothing of them is left where agents read the kept files.
    expect(readdirSync(kept)).toEqual([])
    // A file of the task is kept as before, and one that is not there says so.
    const shot = attachments.keepFile(join(work, 'shot.txt'))
    expect(readFileSync(shot.path, 'utf8')).toBe('the result')
    expect(() => attachments.keepFile(join(work, 'gone.mp4'))).toThrow('No file')
    expect(readdirSync(kept)).toEqual([shot.id])

    // A folder, like a skill that an agent adds: its own without its links and .git, never that of another account.
    const into = join(data, 'skills')
    mkdirSync(join(work, 'skill', '.git'), { recursive: true })
    mkdirSync(into)
    writeFileSync(join(work, 'skill', '.git', 'config'), 'x')
    symlinkSync(other, join(work, 'skill', 'another'), 'junction')
    if (hasLink) linkedFile(key, join(work, 'skill', 'key.json'))
    expect(copyAsAgent(guard, 'folder', join(work, 'skill'), join(into, 'skill'), into)).toBe(true)
    expect(readdirSync(join(into, 'skill')).toSorted()).toEqual(['SKILL.md', 'more'])
    expect(readFileSync(join(into, 'skill', 'more', 'notes.md'), 'utf8')).toBe('More of it')
    expect(copyAsAgent(guard, 'folder', join(other, 'skill'), join(into, 'theirs'), into)).toBe(false)
    const behindLink = join(work, 'others', 'other', 'skill')
    expect(copyAsAgent(guard, 'folder', behindLink, join(into, 'linked'), into)).toBe(false)
    for (const name of ['theirs', 'linked']) {
      expect(existsSync(join(into, name, 'SKILL.md')), `${name} was copied`).toBe(false)
    }
  },
  180_000,
)
