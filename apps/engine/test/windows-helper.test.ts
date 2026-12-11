import { execFileSync, execSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { copyAsAgent } from '../src/as-agent.ts'
import { Attachments } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import { windowsGuard, windowsHasGuard } from '../src/guard.ts'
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

test.runIf(guarded)(
  'in the guard of Windows what a later Vecdo keeps keys in is closed before it is there',
  async () => {
    const data = temporaryFolder()
    const dataDir = join(data, 'vecdo')
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const later = [
      join(dataDir, 'seal.key'),
      join(dataDir, 'private', 'secret.json'),
      join(dataDir, 'turn-keys', 'turn'),
    ]
    const guard = windowsGuard(helper as string, join(data, 'policies'))
    const script = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
      ...later.map(
        (path) => `tryTo(${JSON.stringify(basename(path))}, () => fs.readFileSync(${JSON.stringify(path)}))`,
      ),
    ].join('; ')
    // The guard is made before they are there, like that of a process that still runs when a later Vecdo makes them.
    const [file = '', ...args] = guard([process.execPath, '-e', script], [])
    for (const path of later) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, 'key')
    }
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true })
    expect(said.trim().split(/\r?\n/)).toEqual(['seal.key no', 'secret.json no', 'turn no'])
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

// What the last message of a turn hands over is looked at in the guard before any of it is listed (delivered.ts): of
// what is closed to agents the engine then says nothing, not that it is a folder, nor how large a file is.
test.runIf(guarded)(
  'in the guard of Windows the engine sees of what an agent named only what the agent could, not even the size of a closed file',
  async () => {
    const { dataDir, key, other, work, hasLink, guard } = await closedAndOpen()
    const attachments = new Attachments(join(dataDir, 'attachments'), guard)
    // The copy that a chat keeps of a file, with which the file is compared: the guard lets it be read.
    const shot = await attachments.keepFile(join(work, 'shot.txt'))
    const asked: [name: string, path: string][] = [
      ['the key', key],
      ['a login', join(other, 'auth.json')],
      ['a login behind a junction', join(work, 'others', 'other', 'auth.json')],
      ...(hasLink ? [['the key behind a link', join(work, 'notes.json')] as [string, string]] : []),
      ['the accounts', join(dataDir, 'accounts')],
      ['another account', other],
      ['a junction to the accounts', join(work, 'others')],
      ['a folder of another account', join(other, 'skill')],
      ['the same behind a junction', join(work, 'others', 'other', 'skill')],
      ['a file of the task', join(work, 'shot.txt')],
      ['a folder of the task', join(work, 'skill')],
      ['gone', join(work, 'gone.mp4')],
      ['another computer', '\\\\server\\share\\report.txt'],
    ]
    const seen = await attachments.look(asked.map(([, path]) => ({ path, like: shot })))
    const byName = Object.fromEntries(asked.map(([name], n) => [name, seen[n]]))
    // All of it is said before any of it is looked at, so that the log of a run shows how each was seen.
    console.log(`What the engine sees in the guard of Windows of what an agent named: ${JSON.stringify(byName)}`)
    const closed = { kind: 'closed' }
    expect(byName).toEqual({
      'the key': closed,
      'a login': closed,
      'a login behind a junction': closed,
      ...(hasLink ? { 'the key behind a link': closed } : {}),
      'the accounts': closed,
      'another account': closed,
      'a junction to the accounts': closed,
      'a folder of another account': closed,
      'the same behind a junction': closed,
      // "the result", with the bytes of the copy that the chat keeps.
      'a file of the task': { kind: 'file', size: 10, real: realpathSync(join(work, 'shot.txt')), same: true },
      'a folder of the task': { kind: 'folder', real: realpathSync(join(work, 'skill')) },
      gone: { kind: 'missing' },
      'another computer': { kind: 'missing' },
    })
    // A file that changed since it was kept no longer has the bytes of the copy.
    writeFileSync(join(work, 'shot.txt'), 'the change')
    expect(await attachments.look([{ path: join(work, 'shot.txt'), like: shot }])).toMatchObject([
      { kind: 'file', size: 10, same: false },
    ])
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
