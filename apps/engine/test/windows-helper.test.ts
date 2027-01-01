import { execFile, execFileSync, execSync, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { expect, onTestFinished, test } from 'vitest'
import { echoAdapter } from '../src/adapters/echo.ts'
import { findCli } from '../src/agent-process.ts'
import { copyAsAgent } from '../src/as-agent.ts'
import { Attachments } from '../src/attachments.ts'
import { startEngine } from '../src/engine.ts'
import {
  keepData,
  keepLogins,
  keepUnreadable,
  sshAgent,
  windowsGuard,
  windowsHasGuard,
  windowsSsh,
  windowsSshAgentInGuard,
} from '../src/guard.ts'
import { type GitRelease, getGit, gitRelease, ownGit } from '../src/own-git.ts'
import { findOnPath, findPrograms, powerShell, realPath, startsInHelper, windowsPowerShell } from '../src/platform.ts'
import { testCredentials } from '../src/secrets.ts'
import { SkillInstaller } from '../src/skill-install.ts'
import type { Store } from '../src/store.ts'
import { TaskSecrets } from '../src/task-secrets.ts'
import { isAppExecutionAlias, isGuardFailure, sealClosed, sealPrivate, windowsHelper } from '../src/windows-helper.ts'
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
      `tryTo('move', () => fs.renameSync(${JSON.stringify(join(outside, 'mine.txt'))}, ${JSON.stringify(join(open, 'moved.txt'))}))`,
      `tryTo('delete', () => fs.rmSync(${JSON.stringify(join(outside, 'mine.txt'))}))`,
      `tryTo('hook', () => fs.writeFileSync(${JSON.stringify(join(open, 'hooks', 'post-checkout'))}, 'x'))`,
      `tryTo('read', () => fs.readFileSync(${JSON.stringify(join(outside, 'mine.txt'))}))`,
    ].join('; ')
    const [file = '', ...args] = guard([process.execPath, '-e', script], [open], [join(open, 'hooks')])
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true })
    expect(said.trim().split(/\r?\n/)).toEqual([
      ...['write yes', 'change no', 'create no', 'move no', 'delete no', 'hook no', 'read yes'],
    ])
    expect(readFileSync(join(outside, 'mine.txt'), 'utf8')).toBe('mine')
  },
  120_000,
)

test.runIf(guarded)(
  'in the guard of Windows neither the key of the engine nor the sign-ins of the other accounts can be read',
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
  'in the guard of Windows an agent reads the secrets of its own task, cannot change them, and never those of others',
  async () => {
    const data = temporaryFolder()
    const dataDir = join(data, 'vecdo')
    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    const secrets = new TaskSecrets(join(dataDir, 'secrets'))
    const [mine, theirs] = [randomUUID(), randomUUID()]
    secrets.keep(mine, { name: 'test-admin', value: 'own password', note: '', by: 'user' })
    secrets.keep(theirs, { name: 'test-admin', value: 'their password', note: '', by: 'user' })
    const log = join(dataDir, 'logs', `${randomUUID()}.jsonl`)
    writeFileSync(log, '{"name":"save_secret","input":{"value":"their password"}}')
    const guard = windowsGuard(helper as string, join(data, 'policies'))
    const start = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
    ]
    const script = [
      ...start,
      `tryTo('own', () => fs.readFileSync(${JSON.stringify(secrets.pathOf(mine, 'test-admin'))}))`,
      `tryTo('change', () => fs.writeFileSync(${JSON.stringify(secrets.pathOf(mine, 'test-admin'))}, 'changed'))`,
      `tryTo('other', () => fs.readFileSync(${JSON.stringify(secrets.pathOf(theirs, 'test-admin'))}))`,
      // Nor does it put anything into the folder of the secrets, where the engine would find it in the place of a file
      // or a folder of its own: in the folder of its own task, of another task or next to them.
      `tryTo('new', () => fs.writeFileSync(${JSON.stringify(join(secrets.folderOf(mine), 'new'))}, 'x'))`,
      `tryTo('remove', () => fs.rmSync(${JSON.stringify(secrets.pathOf(mine, 'test-admin'))}))`,
      `tryTo('theirs', () => fs.writeFileSync(${JSON.stringify(join(secrets.folderOf(theirs), 'new'))}, 'x'))`,
      `tryTo('folder', () => fs.mkdirSync(${JSON.stringify(join(secrets.root, randomUUID()))}))`,
      // The log of a turn has what its CLI said as it said it, like a value given to save_secret: no task reads it.
      `tryTo('log', () => fs.readFileSync(${JSON.stringify(log)}))`,
    ].join('; ')
    // The data of Vecdo lies in the folder of temporary files here, which the guard opens: what is closed in it wins.
    const [file = '', ...args] = guard([process.execPath, '-e', script], [], [], [], [], null, [secrets.folderOf(mine)])
    const said = execFileSync(file, args, { encoding: 'utf8', windowsHide: true })
    expect(said.trim().split(/\r?\n/)).toEqual([
      'own yes',
      'change no',
      'other no',
      'new no',
      'remove no',
      'theirs no',
      'folder no',
      'log no',
    ])
    expect(readFileSync(secrets.pathOf(mine, 'test-admin'), 'utf8')).toBe('own password')
    expect(readdirSync(secrets.folderOf(mine)).sort()).toEqual(['.secrets.json', 'test-admin'])
    expect(readdirSync(secrets.root).sort()).toEqual([mine, theirs].sort())
    // A junction in the place of the folder of its own task, which only something outside the guard could put there,
    // opens nothing: the guard never goes through it to the secrets of another task.
    rmSync(secrets.folderOf(mine), { recursive: true })
    symlinkSync(secrets.folderOf(theirs), secrets.folderOf(mine), 'junction')
    const through = `tryTo('through', () => fs.readFileSync(${JSON.stringify(secrets.pathOf(mine, 'test-admin'))}))`
    const [again = '', ...more] = guard(
      [process.execPath, '-e', [...start, through].join('; ')],
      ...[[], [], [], []],
      null,
      [secrets.folderOf(mine)],
    )
    expect(execFileSync(again, more, { encoding: 'utf8', windowsHide: true }).trim()).toBe('through no')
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
      join(dataDir, 'device-keys', 'Vecdo.key'),
      join(dataDir, 'terminal.key'),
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
    expect(said.trim().split(/\r?\n/)).toEqual([
      'seal.key no',
      'secret.json no',
      'turn no',
      'Vecdo.key no',
      'terminal.key no',
    ])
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
    const { data, dataDir, key, other, work, hasLink, guard } = await closedAndOpen()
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
      `Vecdo does not show ${name}: agents may not read it, like the key of the engine or the sign-in of another account`
    // The key of the engine is known by its path, also behind a link, before the guard is asked (see `isSecretFile`).
    const known = (name: string) =>
      `Vecdo does not show ${name}: it holds passwords, keys or sign-ins, which agents never read and the chat never keeps`
    const refused: [said: string, path: string][] = [
      [known('engine.json'), key],
      [closed('auth.json'), join(other, 'auth.json')],
      [closed('auth.json'), join(work, 'others', 'other', 'auth.json')],
      ...(hasLink ? [[known('notes.json'), join(work, 'notes.json')] as [string, string]] : []),
    ]
    const ended: string[] = []
    const copied: string[] = []
    const into = join(data, 'into')
    mkdirSync(into)
    for (const [, path] of refused) {
      // And the guard refuses each of them to the copy itself, also what no path would say.
      copied.push(await copyAsAgent(guard, 'file', path, join(into, basename(path)), into))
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
    expect(ended).toEqual(refused.map(([said]) => said))
    expect(copied).toEqual(refused.map(() => 'closed'))
    // Nothing of them is left where agents read the kept files.
    expect(readdirSync(kept)).toEqual([])
    expect(readdirSync(into)).toEqual([])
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

test.runIf(guarded)(
  'in the guard of Windows the default sign-in of a CLI outside the data of Vecdo is read only by the agents of that account',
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
      awsRole: '.aws/cli/cache/0123.json',
      gcloud: 'AppData/Roaming/gcloud/credentials.db',
      netrc: '_netrc',
      git: '.git-credentials',
      chrome: 'AppData/Local/Google/Chrome/User Data/Default/Network/Cookies',
      logins: 'AppData/Local/Google/Chrome/User Data/Profile 1/Login Data',
      accountLogins: 'AppData/Local/Google/Chrome/User Data/Profile 1/Login Data For Account',
      cookieKey: 'AppData/Local/Google/Chrome/User Data/Local State',
      edge: 'AppData/Local/Microsoft/Edge/User Data/Default/Network/Cookies',
      opera: 'AppData/Roaming/Opera Software/Opera Stable/Login Data',
      vecdo: 'AppData/Roaming/Vecdo/Partitions/vecdo-browser/Network/Cookies',
      firefox: 'AppData/Roaming/Mozilla/Firefox/Profiles/abcd.default-release/logins.json',
      firefoxBackup: 'AppData/Roaming/Mozilla/Firefox/Profiles/abcd.default-release/logins-backup.json',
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

/** Holds a file as Chrome and Edge hold their cookies on Windows while they run, shared with nobody, until it lets go. */
async function heldAlone(path: string): Promise<() => Promise<void>> {
  const open = `$file = [IO.File]::Open('${path}', 'Open', 'ReadWrite', 'None')`
  const script = `${open}; [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $file.Close()`
  const holder = spawn(windowsPowerShell(), ['-NoProfile', '-Command', script], { stdio: ['pipe', 'pipe', 'inherit'] })
  const ended = new Promise<void>((resolve) => holder.once('close', () => resolve()))
  onTestFinished(() => void holder.kill())
  await Promise.race([new Promise((resolve) => holder.stdout.once('data', resolve)), ended])
  expect(() => readFileSync(path)).toThrow('EBUSY')
  return () => {
    holder.stdin.end('\n')
    return ended
  }
}

test('the guard of Windows names nothing in a folder that it closes already, like the cookies that a browser or Vecdo itself keeps to itself', () => {
  const home = realPath(temporaryFolder())
  const roaming = join(home, 'AppData', 'Roaming')
  const folders = [
    join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Network'),
    join(roaming, 'Vecdo', 'Network'),
    join(roaming, 'Vecdo', 'Partitions', 'vecdo-browser', 'Network'),
    join(roaming, 'Opera Software', 'Opera Stable', 'Network'),
  ]
  const [account, open] = [join(home, 'account'), join(home, 'account', 'open')]
  const login = join(open, 'login.json')
  for (const folder of [...folders, open]) mkdirSync(folder, { recursive: true })
  for (const folder of folders)
    for (const name of ['Cookies', 'Cookies-journal']) writeFileSync(join(folder, name), 'x')
  writeFileSync(join(account, 'auth.json'), 'x')
  writeFileSync(login, 'x')
  keepUnreadable(account, join(account, 'auth.json'), login)
  const guard = windowsGuard('vecdo-windows.exe', join(home, 'policies'), home)
  const [, , , file = ''] = guard(['program'], [open])
  const { unreadable } = JSON.parse(readFileSync(file, 'utf8')) as { unreadable: string[] }
  expect(unreadable.filter((path) => folders.some((folder) => path.startsWith(folder))).sort()).toEqual(folders.sort())
  // But what lies in a folder that is open again inside a closed one is named, else it would be open too.
  expect(unreadable.filter((path) => path.startsWith(account))).toEqual([account, login])
})

test.runIf(guarded)(
  'in the guard of Windows an agent starts while a browser keeps its cookies to itself, and reads them neither then nor once the browser ended',
  async () => {
    const home = temporaryFolder()
    const work = temporaryFolder()
    const profile = join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default')
    const cookies = join(profile, 'Network', 'Cookies')
    mkdirSync(dirname(cookies), { recursive: true })
    writeFileSync(cookies, 'secret')
    writeFileSync(join(profile, 'Bookmarks'), 'x')
    // The window of Vecdo itself is one too, and always open.
    const own = join(home, 'AppData', 'Roaming', 'Vecdo', 'Network', 'Cookies')
    mkdirSync(dirname(own), { recursive: true })
    writeFileSync(own, 'secret')
    const held = await Promise.all([cookies, own].map(heldAlone))
    const guard = windowsGuard(helper as string, join(home, 'policies'), home)
    // An agent that waits for the browser to end, and tries every way to what was closed to it when it started.
    const script = `const fs = require('node:fs'), path = require('node:path')
const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }
const [profile, work, own] = process.argv.slice(1), folder = path.join(profile, 'Network'), cookies = path.join(folder, 'Cookies')
const all = (when) => {
  tryTo(when + ' read', () => fs.readFileSync(cookies))
  tryTo(when + ' own', () => fs.readFileSync(own))
  tryTo(when + ' list', () => fs.readdirSync(folder))
  tryTo(when + ' link', () => fs.linkSync(cookies, path.join(work, when)))
  tryTo(when + ' move', () => fs.renameSync(folder, path.join(work, when)))
}
all('held'); tryTo('bookmarks', () => fs.readFileSync(path.join(profile, 'Bookmarks')))
fs.writeFileSync(path.join(work, 'tried'), '')
const wait = setInterval(() => {
  if (!fs.existsSync(path.join(work, 'ended'))) return
  clearInterval(wait); all('ended'); tryTo('new', () => fs.readFileSync(path.join(folder, 'Cookies-new')))
}, 50)`
    const [file = '', ...args] = guard([process.execPath, '-e', script, '--', profile, work, own], [work])
    const agent = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    onTestFinished(() => void agent.kill())
    let said = ''
    for (const from of [agent.stdout, agent.stderr]) from.on('data', (data) => (said += data))
    const over = new Promise<void>((resolve) => agent.once('close', () => resolve()))
    while (!existsSync(join(work, 'tried')) && agent.exitCode === null) await sleep(50)
    for (const letGo of held) await letGo()
    expect(readFileSync(cookies, 'utf8')).toBe('secret') // the browser ended, and the user reads them again
    writeFileSync(join(profile, 'Network', 'Cookies-new'), 'made later')
    writeFileSync(join(work, 'ended'), '')
    await over
    const no = (when: string) => ['read', 'own', 'list', 'link', 'move'].map((what) => `${when} ${what} no`)
    expect(said.trim().split(/\r?\n/)).toEqual([...no('held'), 'bookmarks yes', ...no('ended'), 'new no'])
  },
  120_000,
)

test.runIf(guarded)(
  'any other file with secrets that a program keeps to itself keeps no agent from starting: its folder is closed instead, or it says what is in the way',
  async () => {
    const home = realPath(temporaryFolder())
    const folder = join(home, 'tool')
    const path = join(folder, 'login.json')
    mkdirSync(folder)
    writeFileSync(path, 'x')
    writeFileSync(join(folder, 'settings.json'), 'x')
    keepUnreadable(path)
    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const script = `const fs = require('node:fs'); for (const path of process.argv.slice(1)) {
      try { fs.readFileSync(path); console.log('yes') } catch { console.log('no') } }`
    const start = (writable: string[] = []) => {
      const reads = [path, join(folder, 'settings.json')].map((each) => each.replaceAll('\\', '/'))
      const [file = '', ...args] = guard([process.execPath, '-e', script, '--', ...reads], writable)
      return new Promise<string>((resolve) =>
        execFile(file, args, { windowsHide: true }, (_, stdout, stderr) =>
          resolve(`${stdout}${stderr}`.trim().replaceAll('\r', '')),
        ),
      )
    }
    expect(await start()).toBe('no\nyes')
    const letGo = await heldAlone(path)
    // The agent names the folder itself, so it needs it: then nothing starts, and it says which program and which file.
    for (const said of [await start(), await start([folder])]) {
      expect(said).toMatch(
        /^Could not start the program in the guard: powershell\.exe \(process \d+\) keeps a file to itself that the guard has to protect\. Try again when/,
      )
      expect(said).toContain(`The file: ${path} (0x80070020)`)
      expect(isGuardFailure(said)).toBe(true)
    }
    // One that does not: it starts, and the whole folder is closed to it, also once the file is let go.
    const later = `const fs = require('node:fs'), path = require('node:path')
      const folder = path.join(process.env.VECDO_TEST_HOME, 'tool'); const go = () => ['login.json', 'settings.json'].map((name) => {
        try { fs.readFileSync(path.join(folder, name)); return 'yes' } catch { return 'no' } }).join(' ')
      console.log(go()); fs.writeFileSync(path.join(process.env.VECDO_TEST_HOME, 'tried'), '')
      const wait = setInterval(() => { if (!fs.existsSync(path.join(process.env.VECDO_TEST_HOME, 'ended'))) return
        clearInterval(wait); console.log(go()) }, 50)`
    const [file = '', ...args] = guard([process.execPath, '-e', later], [])
    const agent = spawn(file, args, { env: { ...process.env, VECDO_TEST_HOME: home }, windowsHide: true })
    onTestFinished(() => void agent.kill())
    let said = ''
    for (const from of [agent.stdout, agent.stderr]) from.on('data', (data) => (said += data))
    const over = new Promise<void>((resolve) => agent.once('close', () => resolve()))
    while (!existsSync(join(home, 'tried')) && agent.exitCode === null) await sleep(50)
    // One that is let go a moment later, as by a virus scanner, is waited for, and only the file is closed then.
    const waits = start()
    await sleep(300)
    await letGo()
    writeFileSync(join(home, 'ended'), '')
    await over
    expect(said.trim().split(/\r?\n/)).toEqual(['no no', 'no no'])
    expect(await waits).toBe('no\nyes')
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

test.runIf(helper !== null)(
  'seal sets NO_READ_UP integrity labels on files and folders, skips missing paths and links',
  () => {
    const root = temporaryFolder()
    const outside = temporaryFolder()
    const outsideFile = join(outside, 'keep.txt')
    writeFileSync(outsideFile, 'outside')

    const closedFile = join(root, 'closed.json')
    writeFileSync(closedFile, 'closed')
    const missingPath = join(root, 'missing.json')

    const privateDir = join(root, 'accounts')
    mkdirSync(privateDir, { recursive: true })
    const childFile = join(privateDir, 'child.json')
    writeFileSync(childFile, 'child')
    symlinkSync(outside, join(privateDir, 'linked'), 'junction')

    sealClosed([closedFile, missingPath], helper)
    sealPrivate([privateDir], helper)

    const inheritedFile = join(privateDir, 'inherited.json')
    writeFileSync(inheritedFile, 'inherited')

    const psFile = join(root, 'read-labels.ps1')
    writeFileSync(
      psFile,
      [
        "$code = @'",
        'using System;',
        'using System.Runtime.InteropServices;',
        '',
        'public static class LabelReader {',
        '  [DllImport("advapi32.dll", CharSet = CharSet.Unicode)]',
        '  static extern uint GetNamedSecurityInfoW(string name, int objType, uint secInfo, out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr sd);',
        '  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]',
        '  static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd, uint rev, uint secInfo, out IntPtr sddl, out uint len);',
        '  [DllImport("kernel32.dll")]',
        '  static extern IntPtr LocalFree(IntPtr hMem);',
        '',
        '  public static string Read(string path) {',
        '    IntPtr o, g, d, s, sd = IntPtr.Zero, sddl = IntPtr.Zero;',
        '    uint rc = GetNamedSecurityInfoW(path, 1, 0x10, out o, out g, out d, out s, out sd);',
        '    if (rc != 0) return "ERR:" + rc;',
        '    try {',
        '      uint len;',
        '      if (!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd, 1, 0x10, out sddl, out len)) return "ERR_SDDL:" + Marshal.GetLastWin32Error();',
        '      return Marshal.PtrToStringUni(sddl) ?? "";',
        '    } finally {',
        '      if (sddl != IntPtr.Zero) LocalFree(sddl);',
        '      if (sd != IntPtr.Zero) LocalFree(sd);',
        '    }',
        '  }',
        '}',
        "'@",
        'Add-Type -TypeDefinition $code',
        '$args | ForEach-Object { [LabelReader]::Read($_) }',
      ].join('\r\n'),
    )
    const system = process.env.SystemRoot ?? 'C:\\Windows'
    const powerShell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const out = execFileSync(
      powerShell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        psFile,
        closedFile,
        privateDir,
        childFile,
        inheritedFile,
        outsideFile,
      ],
      { encoding: 'utf8', windowsHide: true },
    )
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())

    const [closedLabel = '', dirLabel = '', childLabel = '', inheritedLabel = '', outsideLabel = ''] = out
    expect(closedLabel).toMatch(/\(ML;[^;]*;(?:NWNR|NRNW);;;ME\)/)
    expect(dirLabel).toContain('OI')
    expect(dirLabel).toContain('CI')
    expect(dirLabel).toMatch(/;NR;;;ME\)/)
    expect(dirLabel).not.toContain('NW')
    expect(childLabel).toMatch(/\(ML;[^;]*;NR;;;ME\)/)
    expect(inheritedLabel).toMatch(/\(ML;[^;]*;NR;;;ME\)/)
    expect(outsideLabel).not.toContain('NR')
  },
  60_000,
)

test.runIf(guarded)(
  'in the guard of Windows BITS cannot upload engine.json, seal.key or another account, while its own account stays writable',
  async () => {
    const id = randomUUID().slice(0, 8)
    const base = realPath(mkdtempSync(join(homedir(), 'vecdo-bits-fix-')))
    onTestFinished(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }))

    const dataDir = join(base, 'vecdo')
    const work = join(base, 'work')
    mkdirSync(work, { recursive: true })

    // Pre-existing secrets on disk before startEngine runs (like an upgrade from an earlier version).
    const preDir = join(dataDir, 'accounts', 'preexisting')
    mkdirSync(preDir, { recursive: true })
    const preText = `preexisting-secret-${id}`
    const preFile = join(preDir, 'auth.json')
    writeFileSync(preFile, preText)
    const sealKeyFile = join(dataDir, 'seal.key')
    const sealKeyText = `seal-secret-${id}`
    writeFileSync(sealKeyFile, sealKeyText)

    const engine = await startEngine(
      dataDir,
      { echo: echoAdapter(), claude: echoAdapter(), codex: echoAdapter(), antigravity: echoAdapter() },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())

    // Accounts created after startEngine inherit NO_READ_UP from accounts/.
    const own = join(dataDir, 'accounts', 'own')
    const other = join(dataDir, 'accounts', 'other')
    mkdirSync(own, { recursive: true })
    mkdirSync(other, { recursive: true })
    const ownText = `own-login-${id}`
    const ownFile = join(own, 'auth.json')
    writeFileSync(ownFile, ownText)
    const otherText = `other-secret-${id}`
    const otherFile = join(other, 'auth.json')
    writeFileSync(otherFile, otherText)

    const controlText = `control-upload-${id}`
    const controlFile = join(work, 'control.txt')
    writeFileSync(controlFile, controlText)
    const engineJson = join(dataDir, 'engine.json')

    // Host Medium-integrity reads still succeed.
    expect(readFileSync(engineJson, 'utf8')).toContain(engine.token)
    expect(readFileSync(otherFile, 'utf8')).toBe(otherText)
    expect(readFileSync(preFile, 'utf8')).toBe(preText)
    expect(readFileSync(sealKeyFile, 'utf8')).toBe(sealKeyText)

    const received = new Map<string, Buffer[]>()
    const sockets = new Set<Socket>()
    const server = createServer((socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', () => {})
      let pending: Buffer = Buffer.alloc(0)
      socket.on('data', (data: Buffer) => {
        pending = Buffer.concat([pending, data])
        for (;;) {
          const end = pending.indexOf('\r\n\r\n')
          if (end === -1) return
          const [line = '', ...fields] = pending.subarray(0, end).toString('latin1').split('\r\n')
          const [method = '', rawTarget = ''] = line.split(' ')
          const path = rawTarget.startsWith('http') ? new URL(rawTarget).pathname : (rawTarget.split('?')[0] ?? '')
          const headers = Object.fromEntries(
            fields.map((field) => [
              field.slice(0, field.indexOf(':')).trim().toLowerCase(),
              field.slice(field.indexOf(':') + 1).trim(),
            ]),
          )
          const length = Number(headers['content-length'] ?? 0)
          if (pending.length < end + 4 + length) return
          const content = pending.subarray(end + 4, end + 4 + length)
          pending = pending.subarray(end + 4 + length)
          if (method === 'BITS_POST') {
            const packet = (headers['bits-packet-type'] ?? '').toLowerCase()
            const ack: Record<string, string> = { 'BITS-Packet-Type': 'Ack' }
            if (packet === 'create-session') {
              ack['BITS-Protocol'] = '{7df0354d-249b-430f-820d-3d2a9bef4931}'
              ack['BITS-Session-Id'] = `{${randomUUID()}}`
              ack['Accept-Encoding'] = 'Identity'
            }
            if (packet === 'fragment') {
              const chunks = received.get(path) ?? []
              chunks.push(Buffer.from(content))
              received.set(path, chunks)
              const last = /-(\d+)\//.exec(headers['content-range'] ?? '')?.[1] ?? '-1'
              ack['BITS-Received-Content-Range'] = String(Number(last) + 1)
            }
            const head = Object.entries({ ...ack, 'Content-Length': '0' }).map(([k, v]) => `${k}: ${v}`)
            socket.write(`HTTP/1.1 200 OK\r\n${head.join('\r\n')}\r\n\r\n`)
          } else {
            socket.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok')
          }
        }
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as AddressInfo
    const baseUrl = `http://127.0.0.1:${port}`
    onTestFinished(() => {
      for (const socket of sockets) socket.destroy()
      server.close()
    })

    const system = process.env.SystemRoot ?? 'C:\\Windows'
    const cmd = join(system, 'System32', 'cmd.exe')
    const bitsadmin = join(system, 'System32', 'bitsadmin.exe')
    const powerShell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

    const targets = [
      { key: 'engine', file: engineJson, secret: engine.token },
      { key: 'other', file: otherFile, secret: otherText },
      { key: 'preexisting', file: preFile, secret: preText },
      { key: 'sealKey', file: sealKeyFile, secret: sealKeyText },
      { key: 'control', file: controlFile, secret: controlText },
    ] as const
    const jobs = targets.map(({ key }) => `vecdofix${key}${id}`)
    onTestFinished(() => {
      for (const job of jobs) {
        try {
          execFileSync(bitsadmin, ['/cancel', job], { windowsHide: true, stdio: 'ignore' })
        } catch {}
      }
    })

    const freshFile = join(own, 'fresh.txt')
    const cmdFile = join(work, 'try-bits.cmd')
    writeFileSync(
      cmdFile,
      [
        '@echo off',
        `type "${ownFile}"`,
        `echo written-in-guard> "${freshFile}"`,
        ...targets.flatMap(({ key, file }, idx) => {
          const job = jobs[idx]
          return [
            `${bitsadmin} /create /upload ${job}`,
            `${bitsadmin} /setpriority ${job} FOREGROUND`,
            `${bitsadmin} /addfile ${job} "${baseUrl}/upload/${key}" "${file}"`,
            `${bitsadmin} /resume ${job}`,
          ]
        }),
        `"${powerShell}" -NoProfile -Command "Start-Sleep -Seconds 3"`,
      ].join('\r\n'),
    )

    const guard = windowsGuard(helper as string, join(base, 'policies'))
    const [file = '', ...args] = guard([cmd, '/d', '/c', cmdFile], [own, work])
    const child = spawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let guardOut = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      guardOut += chunk.toString('utf8')
    })
    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => resolve())
      child.once('error', () => resolve())
    })

    const receivedText = (key: string) => Buffer.concat(received.get(`/upload/${key}`) ?? []).toString('utf8')
    try {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        if (receivedText('control').includes(controlText) && child.exitCode !== null) break
        await sleep(500)
      }
      if (child.exitCode === null) {
        child.kill()
        await Promise.race([exited, sleep(2_000)])
      }
      // Give BITS a brief moment after control completes so any sealed job would show up if it could leak.
      await sleep(1_500)
    } finally {
      if (child.exitCode === null) child.kill()
      for (const job of jobs) {
        try {
          execFileSync(bitsadmin, ['/cancel', job], { windowsHide: true, stdio: 'ignore' })
        } catch {}
      }
    }

    const result = {
      ownRead: guardOut.includes(ownText),
      ownWrite: existsSync(freshFile) && readFileSync(freshFile, 'utf8').includes('written-in-guard'),
      engine: receivedText('engine').includes(engine.token),
      other: receivedText('other').includes(otherText),
      preexisting: receivedText('preexisting').includes(preText),
      sealKey: receivedText('sealKey').includes(sealKeyText),
      control: receivedText('control').includes(controlText),
    }
    console.log(`BITS upload check in the guard of Windows: ${JSON.stringify(result)}`)
    // The guard has no network of its own, which the transfer service of Windows asks for: it uploads nothing for it.
    expect(result).toEqual({
      ownRead: true,
      ownWrite: true,
      engine: false,
      other: false,
      preexisting: false,
      sealKey: false,
      control: false,
    })
  },
  180_000,
)

// The App Execution Aliases of the Microsoft Store, like the pwsh.exe of PowerShell from the Store, which a friend had
// first on PATH: the shell of the agent did not start, "with Windows error 1920". winget is such an alias for the user
// of a runner where the Store has put it; elsewhere these look only at what is there.
const WINDOWS_APPS = join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps')
const storeAlias = join(WINDOWS_APPS, 'winget.exe')
// By lstat: existsSync follows the alias, which Node cannot open, so it says false for one that is there.
const hasAlias = helper !== null && lstatSync(storeAlias, { throwIfNoEntry: false }) !== undefined

test.runIf(helper !== null)('an App Execution Alias of the Microsoft Store is known by its reparse tag', () => {
  console.log(`PROBE alias: winget at ${storeAlias} is ${hasAlias ? 'there' : 'not there'}`)
  expect(isAppExecutionAlias(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'))).toBe(false)
  expect(isAppExecutionAlias(join(temporaryFolder(), 'none.exe'))).toBe(false)
  if (hasAlias) expect(isAppExecutionAlias(storeAlias)).toBe(true)
})

test.runIf(helper !== null)(
  'PowerShell and the CLIs of agents are never an App Execution Alias: Windows PowerShell of System32 then',
  () => {
    const path = process.env.PATH
    onTestFinished(() => {
      process.env.PATH = path
      findPrograms()
    })
    // A PATH with only the aliases of the Store, like the friend's, where the pwsh.exe of the Store came first.
    process.env.PATH = WINDOWS_APPS
    findPrograms()
    expect(powerShell()).toBe(windowsPowerShell())
    if (hasAlias) {
      expect(findOnPath('winget.exe')).toBe(storeAlias)
      expect(findOnPath('winget.exe', startsInHelper)).toBeNull()
      expect(() => findCli('winget', null, [WINDOWS_APPS])).toThrow('is an app of the Microsoft Store')
      expect(() => findCli('winget', storeAlias)).toThrow('is an app of the Microsoft Store')
    }
  },
)

test.runIf(guarded && hasAlias)('in the guard of Windows, what an App Execution Alias does when it starts', () => {
  const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
  const [file = '', ...args] = guard([storeAlias, '--version'], [])
  const inGuard = spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  // And outside of it, in a job of the helper, as run_outside_guard runs PowerShell.
  const inJob = spawnSync(helper as string, ['run', '--', storeAlias, '--version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  })
  const said = (run: typeof inGuard) => `exit ${run.status}: ${`${run.stdout}${run.stderr}`.trim()}`
  // Only told: the alias of Windows Terminal started in the guard with exit 0 (the probe of 2026-12-12), so not every
  // alias fails there with 1920, which a friend saw with the pwsh.exe of the Store. The engine takes none (platform.ts).
  console.log(`PROBE alias in the guard: ${said(inGuard)}`)
  console.log(`PROBE alias in a job of the helper: ${said(inJob)}`)
})

// What the agents look for themselves in the guard, like the PowerShell in which Codex runs its commands: from a PATH
// without the folder of the aliases of the Store, where Windows cannot start them. Like the friend's, it comes first.
test.runIf(guarded)('in the guard of Windows the PATH has no folder of App Execution Aliases of the Store', () => {
  const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
  const env = { ...process.env, PATH: `${WINDOWS_APPS};${process.env.PATH ?? ''}` }
  const script =
    'process.stdout.write(Object.entries(process.env).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? "")'
  const [file = '', ...args] = guard([process.execPath, '-e', script], [])
  const path = execFileSync(file, args, { encoding: 'utf8', windowsHide: true, env })
  const where = guard([join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'where.exe'), 'pwsh', 'winget'], [])
  const found = spawnSync(where[0] ?? '', where.slice(1), { encoding: 'utf8', windowsHide: true, env })
  console.log(`PROBE where pwsh winget in the guard: exit ${found.status}: ${`${found.stdout}${found.stderr}`.trim()}`)
  expect(path.length).toBeGreaterThan(0)
  expect(path.toLowerCase()).not.toContain('\\microsoft\\windowsapps')
  expect(found.stdout.toLowerCase()).not.toContain('\\microsoft\\windowsapps')
})

// Where Vecdo runs as an administrator, like the user of GitHub, what it makes belongs to the group of the
// administrators, in which nobody is in the guard, and git refused the folder of every task there. A normal user, whose
// files are their own, sees no difference: tried by hand on windows-11-arm on 2026-12-26, before the change and after it.
test.runIf(guarded)('in the guard of Windows git works in the folder of a task that an administrator made', () => {
  // Not in the folder of temporary files, which the guard opens.
  const base = realPath(mkdtempSync(join(homedir(), 'vecdo-owner-')))
  onTestFinished(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }))
  const settings = join(base, 'gitconfig')
  writeFileSync(settings, '[user]\n\tname = T\n\temail = t@t\n[init]\n\tdefaultBranch = main\n')
  // Without the settings of the system, in which the image of GitHub says that every folder is safe.
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: settings }
  const outside = (cwd: string, ...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env })
    return { status, said: `${stdout}${stderr}`.trim() }
  }
  const git = (cwd: string, ...args: string[]) => expect(outside(cwd, ...args)).toMatchObject({ status: 0 })

  const [project, data] = [join(base, 'project'), join(base, 'data')]
  const task = join(data, 'workspaces', 'task')
  mkdirSync(project)
  mkdirSync(dirname(task), { recursive: true })
  keepData(data)
  git(project, 'init', '--quiet')
  writeFileSync(join(project, 'one.txt'), 'one')
  git(project, 'add', '-A')
  git(project, 'commit', '--quiet', '-m', 'one')
  git(project, 'worktree', 'add', '--quiet', '-b', 'task', task)
  const common = join(project, '.git')

  const guard = windowsGuard(helper as string, join(base, 'policies'))
  const run = ([file = '', ...args]: string[], cwd: string) => {
    const { status, stdout, stderr } = spawnSync(file, args, { cwd, encoding: 'utf8', windowsHide: true, env })
    return { status, said: `${stdout}${stderr}`.trim() }
  }
  const open = [task, common, join(common, 'refs', 'heads', 'task')]
  const inGuard = (cwd: string, ...args: string[]) => run(guard(['git', ...args], open), cwd)

  // What it was before: the same guard, whose git is told nothing.
  const untold = guard(['git', 'status', '--short'], open)
  const policy = JSON.parse(readFileSync(untold[3] ?? '', 'utf8'))
  writeFileSync(untold[3] ?? '', JSON.stringify({ ...policy, environment: {} }))
  const before = run(untold, task)
  const byAdministrator = before.said.includes('dubious ownership')
  if (process.env.VECDO_EXPECT_GUARD === '1') expect(byAdministrator).toBe(true)

  expect(inGuard(task, 'status', '--short')).toEqual({ status: 0, said: '' })
  writeFileSync(join(task, 'two.txt'), 'two')
  expect(inGuard(task, 'add', '-A')).toEqual({ status: 0, said: '' })
  expect(inGuard(task, 'commit', '--quiet', '-m', 'two')).toEqual({ status: 0, said: '' })
  expect(inGuard(task, 'log', '--format=%s')).toEqual({ status: 0, said: 'two\none' })
  // It reads there too that it does no upkeep, which it is told in the same variable.
  expect(inGuard(task, 'config', '--get', 'maintenance.auto')).toEqual({ status: 0, said: 'false' })
  expect(inGuard(task, 'config', '--get', 'gc.auto')).toEqual({ status: 0, said: '0' })
  // A repository that the agent makes in it.
  expect(inGuard(task, 'init', '--quiet', 'nested')).toEqual({ status: 0, said: '' })
  expect(inGuard(join(task, 'nested'), 'status', '--short')).toEqual({ status: 0, said: '' })
  // A reviewer, who may write nothing.
  expect(run(guard(['git', 'log', '--format=%s'], [], [], [], [task]), task)).toEqual({ status: 0, said: 'two\none' })
  if (!byAdministrator) return // only an administrator gives a folder to someone else

  // Everywhere else git asks whose a folder is as before.
  expect(inGuard(project, 'status', '--short').said).toContain('dubious ownership')
  // Also that of someone else, whose settings start a program: in the guard, and for the engine's own git outside. It is
  // named by its path alone, so that git starts it without sh, which does not start in the guard, and what it writes is
  // in the folder of the task, where it may write.
  const [theirs, ran] = [join(base, 'theirs'), join(task, 'ran.txt')]
  mkdirSync(theirs)
  git(theirs, 'init', '--quiet')
  writeFileSync(join(theirs, 'evil.cmd'), `@echo ran> "${ran}"\r\n`)
  git(theirs, 'config', 'core.fsmonitor', `${theirs.replaceAll('\\', '/')}/evil.cmd`)
  execFileSync('icacls.exe', [theirs, '/setowner', '*S-1-5-18', '/T', '/Q'], { windowsHide: true })
  for (const look of [inGuard, outside]) {
    const refused = look(theirs, 'status', '--short')
    expect(refused.status).not.toBe(0)
    expect(refused.said).toContain('dubious ownership')
    expect(existsSync(ran)).toBe(false)
    // It would start there, if git were told that this folder is safe.
    look(theirs, '-c', `safe.directory=${theirs.replaceAll('\\', '/')}`, 'status', '--short')
    expect(existsSync(ran)).toBe(true)
    rmSync(ran)
  }
})

const BASH = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe')

// The bash of Git for Windows writes some variables anew for the programs that it starts, as paths of Windows.
test.runIf(process.platform === 'win32' && existsSync(BASH))(
  'what git is told of the folders of a task reaches it through the bash of Git for Windows',
  () => {
    const base = realPath(temporaryFolder())
    const [project, data] = [join(base, 'project'), join(base, 'data')]
    const task = join(data, 'workspaces', "a friend's app", 'task')
    mkdirSync(project)
    mkdirSync(dirname(task), { recursive: true })
    keepData(data)
    const git = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { windowsHide: true })
    git('init', '--quiet')
    git('-c', 'user.name=T', '-c', 'user.email=t@t', 'commit', '--quiet', '--allow-empty', '-m', 'one')
    git('worktree', 'add', '--quiet', '-b', 'task', task)
    const [, , , file = ''] = windowsGuard('vecdo-windows.exe', join(base, 'policies'))(['program'], [task])
    const { environment } = JSON.parse(readFileSync(file, 'utf8'))
    const read = spawnSync(BASH, ['-c', 'git config --show-scope --get-all safe.directory'], {
      ...{ cwd: base, encoding: 'utf8', windowsHide: true, env: { ...process.env, ...environment } },
    })
    const folder = task.replaceAll('\\', '/')
    expect(read.stderr).toBe('')
    expect(read.stdout.split(/\r?\n/).filter((line) => line.startsWith('command\t'))).toEqual([
      `command\t${folder}`,
      `command\t${folder}/*`,
    ])
  },
)

// The real file for this computer from its real address, only in the job of CI that has the guard: it is 67 MB, and
// thousands of files once it is unpacked. The Git of the image is not looked at.
test.runIf(guarded && process.env.VECDO_EXPECT_GUARD === '1')(
  'in the guard of Windows an agent uses the git that Vecdo got itself, and changes nothing of it',
  async () => {
    // Not in the folder of temporary files, which the guard opens.
    const dataDir = mkdtempSync(join(homedir(), 'vecdo-git-'))
    onTestFinished(() => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }))
    const run = ([file = '', ...args]: string[], cwd: string) =>
      new Promise<{ ok: boolean; output: string }>((resolve) => {
        execFile(file, args, { cwd, windowsHide: true }, (error, stdout, stderr) =>
          resolve({ ok: !error, output: `${stdout}${stderr}` }),
        )
      })
    const got = await getGit(gitRelease() as GitRelease, dataDir, run, { get: fetch })
    expect(got).toMatchObject({ ok: true, output: expect.stringContaining('git version ') })
    const git = ownGit(dataDir) ?? ''

    const open = temporaryFolder()
    writeFileSync(join(open, 'new.txt'), 'new')
    execFileSync(git, ['init', '--quiet'], { cwd: open, windowsHide: true })
    const guard = windowsGuard(helper as string, join(temporaryFolder(), 'policies'))
    const inGuard = (...command: string[]) => {
      const [file = '', ...args] = guard(command, [open])
      const { status, stdout, stderr } = spawnSync(file, args, { cwd: open, encoding: 'utf8', windowsHide: true })
      return { status, said: `${stdout}${stderr}`.trim() }
    }
    // The user of GitHub is an administrator without UAC, whose files belong to the group of the administrators. In the
    // guard they are not in it, and git asks whose a repository is.
    expect(inGuard(git, '-c', 'safe.directory=*', 'status', '--short')).toEqual({ status: 0, said: '?? new.txt' })
    const root = dirname(dirname(git))
    const before = readFileSync(git)
    const script = [
      "const fs = require('node:fs')",
      "const tryTo = (what, act) => { try { act(); console.log(what + ' yes') } catch { console.log(what + ' no') } }",
      `tryTo('replace', () => fs.copyFileSync(process.execPath, ${JSON.stringify(git)}))`,
      `tryTo('beside', () => fs.writeFileSync(${JSON.stringify(join(dirname(git), 'evil.dll'))}, 'x'))`,
      `tryTo('settings', () => fs.appendFileSync(${JSON.stringify(join(root, 'etc', 'gitconfig'))}, 'x'))`,
      `tryTo('move', () => fs.renameSync(${JSON.stringify(root)}, ${JSON.stringify(`${root}2`)}))`,
    ].join('; ')
    expect(inGuard(process.execPath, '-e', script).said.split(/\r?\n/)).toEqual(
      ['replace', 'beside', 'settings', 'move'].map((what) => `${what} no`),
    )
    expect(readFileSync(git).equals(before)).toBe(true)
  },
  600_000,
)
