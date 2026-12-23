import { execFile, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EngineClient } from '@vecdo/client'
import { expect, onTestFinished, test, vi } from 'vitest'
import { terminalSigner } from '../../engine/src/device-key.ts'
import { realPath } from '../../engine/src/platform.ts'
import { notOnWindowsYet } from '../../engine/test/helpers.ts'
import { parseAnswer } from '../src/answer.ts'

// The folder of the notes as the CLI writes it, with the separator of this system.
const NOTES = join('~', 'notes')

const VECDO = fileURLToPath(new URL('../bin/vecdo.js', import.meta.url))
// The tests here get 150 seconds. Each runs many commands one after the other, and every command starts Node.js again,
// which takes seconds on the slowest Macs of GitHub: a test of 9 seconds on Linux once took 64 there.
/**
 * How long a test waits for a task to get somewhere. Two commands, the engine, the agents and git can share a quarter of a
 * computer in the slow container, where two tasks once took more than 15 seconds to ask their questions.
 */
const SLOW_MS = 60_000

function setup() {
  const folder = realPath(mkdtempSync(join(tmpdir(), 'vecdo-cli-')))
  const home = join(folder, 'data')
  const repository = join(folder, 'shop')
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', repository])
  writeFileSync(join(repository, 'README.md'), 'x')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args])
  git('add', '-A')
  git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '--quiet', '-m', 'First')
  const pipe = (input: string, ...args: string[]) =>
    new Promise<{ code: number; output: string }>((resolve) => {
      const child = execFile(
        process.execPath,
        [VECDO, ...args],
        // Its own home folder, so that the skills of this computer are not seen.
        // USERPROFILE is the home folder on Windows.
        {
          cwd: repository,
          env: { ...process.env, HOME: folder, USERPROFILE: folder, VECDO_HOME: home, NO_COLOR: '1' },
        },
        (error, stdout, stderr) => resolve({ code: Number(error?.code ?? 0), output: stdout + stderr }),
      )
      child.stdin?.end(input)
    })
  const vecdo = (...args: string[]) => pipe('', ...args)
  onTestFinished(async () => {
    await vecdo('quit')
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  })
  return { folder, home, repository, vecdo, pipe }
}

test('a task from the first command to the last', async () => {
  const { home, repository, vecdo } = setup()
  expect((await vecdo('accounts')).output).toContain('No accounts yet')
  expect((await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')).output).toContain('Added echo Parrot')
  expect((await vecdo('accounts')).output).toMatch(/echo +Parrot/)

  const started = await vecdo('new', 'Fix the login')
  expect(started.code).toBe(0)
  expect(started.output).toContain('Task fix-the-login in shop')
  expect(started.output).toContain('> Fix the login\necho Parrot, echo\n\nFix the login\n\nDone.')
  const folder = /Folder (.+)/.exec(started.output)?.[1] ?? ''
  expect(existsSync(join(folder, 'README.md'))).toBe(true)

  const more = await vecdo('say', 'fix-the-login', 'and', 'logout')
  expect(more.output).toContain('> and logout')
  expect(more.output).not.toContain('> Fix the login') // only the new part

  expect((await vecdo('tasks')).output).toMatch(/shop .*\n +fix-the-login +finished +echo Parrot/)
  const all = (await vecdo('watch', 'fix-the-login')).output
  expect(all).toContain('> Fix the login')
  expect(all).toContain('> and logout')
  expect(execFileSync('git', ['-C', repository, 'status', '--porcelain']).toString()).toBe('')

  expect((await vecdo('quit')).output).toContain('The engine is stopped')
  expect((await vecdo('quit')).output).toContain('was not running')
  expect((await vecdo('tasks')).output).toContain('fix-the-login') // starts the engine again
  expect(readFileSync(join(home, 'engine.log'), 'utf8')).toContain('is listening')
}, 150_000)

test('a task waits for the user and goes on after the answer', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
  const task = vecdo('new', 'ask Which colour? | Red | Blue')
  const waiting = async () => {
    const { output } = await vecdo('decisions')
    expect(output).toContain('Which colour?\n  1  Red\n  2  Blue')
  }
  await vi.waitFor(waiting, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('tasks')).output).toMatch(/ask-which-colour-red +waiting/)
  expect((await vecdo('answer', 'ask-which-colour-red', '2')).output).toContain('Which colour? Blue')
  const { output } = await task
  expect(output).toContain('Waiting for you\nWhich colour?\n  1  Red')
  expect(output).toContain('Answer with: vecdo answer ask-which-colour-red')
  expect(output).toContain('Answer: Blue')
  expect(output).toContain('You said: Blue\n\nDone.')

  const push = vecdo('say', 'ask-which-colour-red', 'run git push origin main')
  const asksToPush = async () =>
    expect((await vecdo('decisions')).output).toContain('Push to the server?\ngit push origin main\n  1  Allow')
  await vi.waitFor(asksToPush, { timeout: SLOW_MS, interval: 300 })
  await vecdo('answer', 'ask-which-colour-red', 'after', 'lunch')
  expect((await push).output).toContain('The user did not allow this. They said: after lunch')
  expect((await vecdo('answer', 'ask-which-colour-red', '1')).output).toContain('does not wait for an answer')

  // Stopping the engine does not wait for an answer either.
  const left = vecdo('say', 'ask-which-colour-red', 'run git push origin main')
  await vi.waitFor(asksToPush, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('quit')).output).toContain('The engine is stopped')
  expect((await left).code).toBe(1)
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
}, 150_000)

test('what the user has to do outside Vecdo is among the decisions until it is done', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  // Longer than this test may take: the job ends with the engine, never by itself while the commands still look.
  const task = vecdo('new', 'job 600000 Watch the keychain | Allow the dialog of macOS')
  const waits = async () =>
    expect((await vecdo('decisions')).output).toContain('Allow the dialog of macOS\nFor you to do\n')
  await vi.waitFor(waits, { timeout: SLOW_MS, interval: 300 })
  // There is nothing to answer.
  expect((await vecdo('decisions')).output).not.toContain('Answer with')
  expect((await vecdo('tasks')).output).toMatch(/job-600000\S* +waiting/)
  await vecdo('quit')
  await task
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
}, 150_000)

test('work that was cut off goes on with one command', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  // Cut off, it waits for "continue" here. That it goes on by itself is tested in the engine.
  await vecdo('nonstop', 'restart', 'off')
  expect((await vecdo('continue')).output).toContain('Nothing was cut off')
  const cut = [vecdo('new', 'ask One? | Yes'), vecdo('new', 'ask Two? | Yes')]
  const bothWait = async () => expect((await vecdo('decisions')).output).toMatch(/One\?.*Two\?|Two\?.*One\?/s)
  await vi.waitFor(bothWait, { timeout: SLOW_MS, interval: 300 })
  await vecdo('quit')
  await Promise.all(cut)

  expect((await vecdo('tasks')).output).toMatch(/ask-one-yes +interrupted.*Go on .*: vecdo continue/s)
  const { output } = await vecdo('continue')
  expect(output).toContain('ask-one-yes goes on.')
  expect(output).toContain('ask-two-yes goes on.')
  const bothDone = async () => expect((await vecdo('tasks')).output.match(/finished/g)).toHaveLength(2)
  await vi.waitFor(bothDone, { timeout: SLOW_MS, interval: 300 })
  const again = (await vecdo('continue', 'ask-one-yes')).output
  expect(again).toContain('> Go on where you stopped.')
  expect(again).not.toContain('cut off') // only the first time
}, 150_000)

test('everything that works is paused with one command, and goes on with another', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('pause')).output).toContain('No task works now.')
  expect((await vecdo('resume')).output).toContain('Nothing is paused.')
  const watching = [vecdo('new', 'ask One? | Yes'), vecdo('new', 'ask Two? | Yes')]
  const bothWait = async () => expect((await vecdo('decisions')).output).toMatch(/One\?.*Two\?|Two\?.*One\?/s)
  await vi.waitFor(bothWait, { timeout: SLOW_MS, interval: 300 })

  const paused = (await vecdo('pause')).output
  expect(paused).toMatch(
    /Paused: ask-(one|two)-yes, ask-(one|two)-yes\. 2 questions are kept\. Follow-ups and automations/,
  )
  expect(paused).toContain('Go on with everything: vecdo resume')
  // Who watched them hears that they are paused, and their questions wait for nobody meanwhile.
  for (const { output } of await Promise.all(watching)) {
    expect(output).toContain('Paused by you. Its question is kept and comes back when it goes on.')
  }
  expect((await vecdo('decisions')).output).toContain('Nobody waits for you')
  expect((await vecdo('tasks')).output).toMatch(/ask-one-yes +paused.*Go on with what is paused: vecdo resume/s)

  // One of them by its name: everything else stays held, until all of it is resumed.
  const first = (await vecdo('resume', 'ask-one-yes')).output
  expect(first).toContain('Going on: ask-one-yes.')
  expect(first).toContain('Everything else is still held, like follow-ups and automations. End that: vecdo resume')
  const rest = (await vecdo('resume')).output
  expect(rest).toContain('Going on: ask-two-yes.')
  expect(rest).not.toContain('still held')
  // The questions are back, and the tasks go on with the answers.
  await vi.waitFor(bothWait, { timeout: SLOW_MS, interval: 300 })
  await vecdo('answer', 'ask-one-yes', '1')
  await vecdo('answer', 'ask-two-yes', '1')
  const bothDone = async () => expect((await vecdo('tasks')).output.match(/finished/g)).toHaveLength(2)
  await vi.waitFor(bothDone, { timeout: SLOW_MS, interval: 300 })

  // One task by its name: nothing else is held, and "continue" resumes it too.
  const one = vecdo('say', 'ask-one-yes', 'ask Three? | Yes')
  const asksThree = async () => expect((await vecdo('decisions')).output).toContain('Three?')
  await vi.waitFor(asksThree, { timeout: SLOW_MS, interval: 300 })
  expect((await vecdo('pause', 'ask-one-yes')).output).toMatch(/^Paused: ask-one-yes\. One question is kept\.\n/)
  await one
  expect((await vecdo('continue', 'ask-one-yes')).output).toContain('Going on: ask-one-yes.')
  await vi.waitFor(asksThree, { timeout: SLOW_MS, interval: 300 })
}, 150_000)

test('rules and notes', async () => {
  const { vecdo, pipe } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await pipe('Use tabs.', 'edit', 'rules')).output).toContain('Saved the rules for shop.')
  expect((await pipe('Use tabs.', 'edit', 'rules')).output).toContain('Nothing changed.')
  expect((await pipe('Be nice.', 'edit', 'rules', '--all')).output).toContain('Saved the rules for all projects.')
  expect(await vecdo('edit', 'rules')).toMatchObject({ code: 1, output: expect.stringContaining('is empty') })
  expect(await vecdo('edit', 'tasks')).toMatchObject({ code: 1, output: expect.stringContaining('You can edit') })
  await vecdo('new', 'Fix the login')
  const project = (await vecdo('notes')).output
  expect(project).toContain('--- rules.md\nUse tabs.')
  expect(project).toContain('`vecdo/fix-the-login`, finished')
  expect((await vecdo('notes', 'fix-the-login')).output).toMatch(/--- brief\.md.*Fix the login.*--- progress\.md/s)
}, 150_000)

test('effort and the changes of a task from the command line', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = await vecdo('new', 'Fix it', '-e', 'high')
  expect(started.output).toContain('> Fix it\necho Parrot, echo, high')
  expect((await vecdo('say', 'fix-it', 'more')).output).toContain('echo Parrot, echo, high') // it stays
  expect((await vecdo('say', 'fix-it', 'more', '-e', 'max')).output).toContain('Echo has no effort "max"')
  expect((await vecdo('say', 'fix-it', 'more', '-e', 'loud')).output).toContain('The effort is one of: low, medium')
  expect((await vecdo('diff', 'fix-it')).output).toContain('Nothing has changed yet.')
  const folder = /Folder (.+)/.exec(started.output)?.[1] ?? ''
  writeFileSync(join(folder, 'README.md'), 'changed\n')
  const { output } = await vecdo('diff', 'fix-it')
  expect(output).toContain('-x\n\\ No newline at end of file\n+changed')
}, 150_000)

test('without an app the terminal takes over what was allowed before the devices had keys, and says what', async () => {
  const { home, vecdo } = setup()
  expect((await vecdo('ask')).output).not.toContain('Vecdo keeps')
  await vecdo('quit')
  // As a version before the keys left it: a setting of what agents may do, which no device signed.
  const Database = createRequire(new URL('../../engine/package.json', import.meta.url))('better-sqlite3')
  const db = new Database(join(home, 'data.db'))
  db.prepare("insert or replace into setting (key, value) values ('review', 'false')").run()
  db.close()
  const first = (await vecdo('ask')).output
  expect(first).toContain(
    'Vecdo keeps what you allowed before, now with the key of this terminal:\n  Stop reviewing the work of agents',
  )
  expect((await vecdo('ask')).output).not.toContain('Vecdo keeps')
}, 150_000)

test('a typed answer is a number, several numbers or own words', () => {
  const options = ['Red', 'Blue', 'Green'].map((label) => ({ label, description: null }))
  expect(parseAnswer({ options, multiple: false }, ' 2 ')).toBe('Blue')
  expect(parseAnswer({ options, multiple: true }, '1, 3')).toBe('Red, Green')
  expect(parseAnswer({ options, multiple: false }, '1, 3')).toBe('1, 3')
  expect(parseAnswer({ options, multiple: false }, '7')).toBe('7')
  expect(parseAnswer({ options, multiple: false }, '2 colours, red first')).toBe('2 colours, red first')
  expect(parseAnswer({ options: [], multiple: false }, 'အပြာရောင်')).toBe('အပြာရောင်')
})

test('mistakes are explained in one line', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const mistakes: [string[], string][] = [
    [['nonsense'], 'Unknown command "nonsense"'],
    [['new'], 'Say what to do'],
    [['new', 'x', '-a', 'Nobody'], 'There is no account "Nobody". You have: echo/Parrot'],
    [['new', 'x', '-p', tmpdir()], 'holds the data of Vecdo'], // a folder without git, but with the data inside
    [['say', 'missing', 'x'], 'There is no task "missing"'],
    [['accounts', 'add', 'copilot', 'X'], 'Say which agent and a name'],
    [['auto-switch', 'maybe'], 'auto-switch on'],
    [['accounts', '--wrong'], "Unknown option '--wrong'"],
  ]
  for (const [args, message] of mistakes) {
    const { code, output } = await vecdo(...args)
    expect(output).toContain(message)
    expect(output).not.toContain('    at ') // no stack trace
    expect(code, args.join(' ')).toBe(1)
  }
}, 150_000)

test('the skills and the MCP servers that every agent gets', async () => {
  const { folder, repository, vecdo } = setup()
  // Only those Vecdo brings along at first.
  const own = (await vecdo('skills')).output
  expect(own).toContain('Brought along by Vecdo:\n  bug-fixing')
  expect(own).toContain('vecdo skills off <name>')
  const off = (await vecdo('skills', 'off', 'bug-fixing')).output
  expect(off).toMatch(/bug-fixing +off/)
  expect((await vecdo('skills', 'on', 'bug-fixing')).output).not.toMatch(/bug-fixing +off/)
  expect((await vecdo('skills', 'off', 'review')).output).toContain('There is no skill "review". There are: bug-fixing')
  const skill = (where: string, name: string) => {
    mkdirSync(join(where, name), { recursive: true })
    writeFileSync(join(where, name, 'SKILL.md'), `---\nname: ${name}\ndescription: How to ${name}.\n---\n`)
  }
  skill(join(folder, '.agents/skills'), 'review')
  skill(join(repository, '.agents/skills'), 'release')
  // The names stand in one column with those of Vecdo, the longest of which is code-implementation.
  const row = (name: string, about: string) => `  ${name.padEnd('code-implementation'.length)}  ${about}`
  expect((await vecdo('skills')).output).toContain(
    `For all projects, in ~/.agents/skills:\n${row('review', 'How to review.')}\nFor this project, in .agents/skills:\n${row('release', 'How to release.')}\n`,
  )
  // Any skill can be turned off now, also one of the user.
  expect((await vecdo('skills', 'off', 'review')).output).toMatch(/review +off/)
  await vecdo('skills', 'on', 'review')
  // From a folder, which is linked, and taken away again.
  const drafts = join(folder, 'drafts')
  skill(drafts, 'docs-writer')
  const linked = await vecdo('skills', 'add', join(drafts, 'docs-writer'))
  expect(linked.output).toContain('Added from')
  expect(linked.output).toContain(': docs-writer')
  expect((await vecdo('skills')).output).toContain(row('docs-writer', 'How to docs-writer.'))
  expect((await vecdo('skills', 'remove', 'docs-writer')).output).toContain('docs-writer is taken away.')
  expect((await vecdo('skills')).output).not.toContain('docs-writer')

  expect((await vecdo('mcp')).output).toContain('No MCP servers yet.')
  const notes = fileURLToPath(new URL('../../engine/test/fakes/notes-mcp.mjs', import.meta.url))
  const added = await vecdo('mcp', 'add', 'notes', '--', process.execPath, notes, 'stdio')
  // Like an agent, a program only starts in the data guard, which only exists on macOS and Windows 11 for now.
  const macOS = process.platform === 'darwin'
  if (macOS) {
    // Not trusted yet, so every tool asks.
    expect(added.output).toContain('notes  3 tools, all ask you first\n')
    expect(added.output).toContain('Agents get its tools from their next message on.')
    expect((await vecdo('mcp')).output).toMatch(/^notes {2}3 tools, all ask you first\n {2}\S*node .+\n$/)
  } else if (process.platform === 'win32') {
    // The Windows of GitHub has no guard: its MXC needs Windows 11.
    expect(added.output).toContain('This Windows has no data guard')
  } else {
    expect(added.output).toContain('can only run on macOS and Windows 11 for now')
  }
  const trusted = await vecdo('mcp', 'trust', 'notes')
  expect(trusted.output).toContain('Agents use the tools notes marks as only reading without asking.')
  if (macOS) expect(trusted.output).toContain('notes  3 tools, 2 ask you first\n')
  mkdirSync(join(folder, 'notes'))
  const given = await vecdo('mcp', 'folders', 'notes', join(folder, 'notes'))
  expect(given.output).toContain(`\n  may change files in ${NOTES}\n`)
  expect(given.output).toContain(`temporary folders, notes may change files in ${NOTES}.`)
  expect((await vecdo('mcp', 'folders', 'notes')).output).toContain('notes may change files only in its own folder')
  expect((await vecdo('mcp', 'add', 'notes', '--', 'other')).output).toContain('There is a server "notes" already')
  expect((await vecdo('mcp', 'add', 'Bad Name', '--', 'x')).output).toContain('Use small letters, digits and hyphens')
  expect((await vecdo('mcp', 'add', 'nothing')).output).toContain('Say what to start or where it is')
  expect((await vecdo('mcp', 'add', 'web', '--url', 'https://example.com/mcp', '--header', 'oops')).output).toContain(
    'A header looks like "Name: value"',
  )
  expect((await vecdo('mcp', 'login', 'notes')).output).toContain('notes is a program on this computer')
  expect((await vecdo('mcp', 'remove', 'notes')).output).toContain('Removed notes.')
  expect((await vecdo('mcp', 'remove', 'notes')).output).toContain('There is no MCP server "notes"')
}, 150_000)

test('the checks of a repository, found or set', async () => {
  const { repository, vecdo } = setup()
  expect((await vecdo('checks')).output).toBe(
    'No checks were found in this project. Set them, like: vecdo checks set "npm test"\n',
  )
  writeFileSync(join(repository, 'package.json'), JSON.stringify({ scripts: { test: 'node -e 1' } }))
  const intro = 'They run after an agent has changed something, and what fails goes back to the agent:'
  expect((await vecdo('checks')).output).toBe(`Found in the project. ${intro}\n  test: npm run test\n`)
  expect((await vecdo('checks', 'set', 'pnpm check', 'pnpm build')).output).toBe(
    `Set by you. ${intro}\n  pnpm check\n  pnpm build\n`,
  )
  expect((await vecdo('checks', 'off')).output).toContain('No checks run for this project.')
  expect((await vecdo('checks', 'auto')).output).toContain('  test: npm run test')
  expect((await vecdo('checks', 'set')).output).toContain('Say what to run')
  expect((await vecdo('checks', 'sometimes')).output).toContain('Unknown: checks sometimes')
}, 150_000)

test('who reviews a change', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const rest = 'reviews every change that is more than documentation, in a clean session, after the checks.\n'
  expect((await vecdo('review')).output).toBe(`The agent that did the work ${rest}`)
  expect((await vecdo('review', 'by', 'Parrot')).output).toBe(`echo Parrot (echo) ${rest}`)
  expect((await vecdo('review', 'by', 'same')).output).toBe(`The agent that did the work ${rest}`)
  expect((await vecdo('review', 'off')).output).toBe('Changes are not reviewed. Turn it on with: vecdo review on\n')
  expect((await vecdo('review', 'on')).output).toBe(`The agent that did the work ${rest}`)
  expect((await vecdo('review', 'by', 'Nobody')).output).toContain('There is no account "Nobody"')
  expect((await vecdo('review', 'sometimes')).output).toContain('Say "vecdo review on"')
}, 150_000)

test('a folder without git works like a repository, and apply puts a task into it', async () => {
  const { folder, vecdo } = setup()
  const plain = join(folder, 'notes')
  mkdirSync(plain)
  writeFileSync(join(plain, 'ideas.md'), 'Ideas\n')
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = await vecdo('new', 'Hello', '-p', plain)
  expect(started.output).toContain('Task hello in notes')
  expect(started.output).toContain('Hello\n\nDone.')
  expect((await vecdo('tasks')).output).toContain(`notes ${plain}, no git`)
  expect((await vecdo('apply', 'hello')).output).toContain(`${NOTES} has all changes of this task already.`)
  expect(existsSync(join(plain, '.git'))).toBe(false)
  await vecdo('new', 'In the repository')
  expect((await vecdo('apply', 'in-the-repository')).output).toContain('shop is a repository: merge the branch')
}, 150_000)

test('a task on a new branch from another one, or on one that is there already', async () => {
  const { repository, vecdo } = setup()
  execFileSync('git', ['-C', repository, 'branch', 'feature'])
  execFileSync('git', ['-C', repository, 'branch', 'idle'])
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('new', 'From it', '--from', 'feature')).output).toContain('Task from-it in shop')
  expect((await vecdo('new', 'Go on', '--branch', 'feature')).output).toContain('Task feature in shop')
  const branches = (await vecdo('branches')).output
  expect(branches).toMatch(/ {2}feature +\d+m +the task feature\n/)
  expect(branches).toMatch(/ {2}main +\d+m +checked out in the repository\n/)
  expect(branches).toMatch(/ {2}vecdo\/from-it +\d+m +the task from-it\n/)
  expect(branches).toMatch(/ {2}idle +\d+m +merged\n/) // nobody has it, and all of it is in main
  expect(branches).toMatch(/\n\nA task can go on with one that nobody has: vecdo new "what to do" --branch <name>\n$/)
  const again = await vecdo('new', 'Again', '--branch', 'feature')
  expect(again.code).toBe(1)
  expect(again.output).toContain('feature is checked out in the folder of the task "Go on"')
}, 150_000)

test('a folder without git gets git when you say so, and apply can be undone', async () => {
  const { folder, vecdo } = setup()
  // The name of the user for the first commit, in the home folder of the test.
  writeFileSync(join(folder, '.gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n')
  const plain = join(folder, 'notes')
  mkdirSync(plain)
  writeFileSync(join(plain, 'ideas.md'), 'Ideas\n')
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const started = await vecdo('new', 'Hello', '-p', plain)
  writeFileSync(join(/Folder (.+)/.exec(started.output)?.[1] ?? '', 'plan.md'), 'Plan\n')
  expect((await vecdo('git', 'connect', '-p', plain)).output).toContain(
    `These tasks have changes that are not in ${NOTES} yet, so it has no git yet:\n  hello: plan.md`,
  )
  expect(existsSync(join(plain, '.git'))).toBe(false)
  expect((await vecdo('apply', 'hello')).output).toContain(`Put into ${NOTES}: plan.md`)
  expect((await vecdo('apply', 'hello', '--undo')).output).toContain(`Removed from ${NOTES}: plan.md`)
  expect(existsSync(join(plain, 'plan.md'))).toBe(false)
  await vecdo('apply', 'hello')
  const connected = (await vecdo('git', 'connect', '-p', plain)).output
  expect(connected).toContain(`${NOTES} has git now, on the branch `)
  expect(connected).toMatch(/has git now, on the branch \S+, with a first commit of its files\./)
  expect(execFileSync('git', ['-C', plain, 'ls-files'], { encoding: 'utf8' })).toBe('ideas.md\nplan.md\n')
  expect((await vecdo('git', 'connect', '-p', plain)).output).toContain(`${NOTES} has git already.`)
}, 150_000)

test('the model that new tasks start with', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('models')).output).toMatch(/Echo\n {2}Echo echo {2}← new tasks\n/)
  expect((await vecdo('models', 'echo', 'echo', 'high')).output).toContain(
    'New tasks of Echo start with echo, effort high.',
  )
  expect((await vecdo('models')).output).toContain('← new tasks, high, set by you')
  expect((await vecdo('models', 'echo', 'other')).output).toContain('Echo has no model "other". It has: echo')
  expect((await vecdo('models', 'echo', 'echo', 'extreme')).output).toContain('The effort is one of')
  const started = await vecdo('new', 'Hello')
  expect(started.output).toContain('echo Parrot, echo, high')
  expect((await vecdo('models', 'echo', 'auto')).output).toContain('the default model of its CLI')
}, 150_000)

test('when agents ask, and what is always allowed', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  const asking = (await vecdo('ask')).output
  expect(asking).toContain('They ask before pushing to other branches, merging or deploying.')
  expect(asking).toContain('They do not ask before pushing their own branch or opening its pull request.')
  expect(asking).toContain('A question waits until you answer.')
  const off = (await vecdo('ask', 'push', 'off')).output
  expect(off).toContain('They do not ask before pushing to other branches, merging or deploying.')
  expect((await vecdo('ask', 'after', '15')).output).toContain('A question waits 15 minutes, then the agent goes on')
  expect((await vecdo('ask', 'after', 'soon')).output).toContain('Say "vecdo ask after 15", in minutes')
  expect((await vecdo('ask', 'sometimes')).output).toContain('Say "vecdo ask push off"')
  expect((await vecdo('allowed')).output).toContain('Nothing is always allowed in shop.')
  const ran = await vecdo('new', 'run git push')
  expect(ran.output).toContain('I would run it now: git push')
  expect((await vecdo('allowed', 'remove', '1')).output).toContain('Say the number of one')
}, 150_000)

test('a project knows the other repositories of its product, which its agents read', async () => {
  const { folder, vecdo } = setup()
  const backend = join(folder, 'shop-api')
  mkdirSync(backend)
  expect((await vecdo('repos')).output).toContain(
    'shop has no other repositories. Add one, like: vecdo repos add ../backend',
  )
  const added = (await vecdo('repos', 'add', backend)).output
  expect(added).toContain('shop is one part of a product.')
  expect(added).toContain('shop-api')
  expect((await vecdo('repos', 'add', join(folder, 'missing'))).output).toContain('There is no folder')
  expect((await vecdo('repos', 'remove', backend)).output).toContain('shop has no other repositories.')
}, 150_000)

test('work goes on while the user is away, until the user says otherwise', async () => {
  const { vecdo } = setup()
  const at = (await vecdo('nonstop')).output
  expect(at).toContain('goes on with the same login when the limit resets. Never with an API key.')
  expect(at).toContain('goes on when Vecdo runs again.')
  expect(at).toContain('The computer stays awake while agents work or wait for a limit')
  expect((await vecdo('nonstop', 'reset', 'off')).output).toContain('A task that a limit stopped waits for you.')
  expect((await vecdo('nonstop', 'restart', 'off')).output).toContain('waits for you: vecdo continue')
  expect((await vecdo('nonstop', 'awake', 'off')).output).toContain('The computer may go to sleep while agents work.')
  expect((await vecdo('nonstop', 'sometimes')).output).toContain('Say "vecdo nonstop reset off"')
}, 150_000)

test('automations are listed, started now and turned off from the command line', async () => {
  const { home, repository, vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  expect((await vecdo('automations')).output).toContain('No automations yet. Make one in the app, under Automations.')
  // They are made in the app.
  const found = JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8'))
  // As the user, where there is no app: with the key of the terminal, which stands in for it.
  const client = await EngineClient.connect({ ...found, device: terminalSigner(home) })
  onTestFinished(() => client.close())
  const [account] = await client.request('account.list', {})
  const project = await client.request('project.add', { id: randomUUID(), path: repository })
  await client.request('automation.save', {
    ...{ id: randomUUID(), projectId: project.id, name: 'Dependency check', prompt: 'Checked the dependencies.' },
    ...{ schedule: { days: [1, 2, 3, 4, 5], times: ['09:00'] }, accountId: account?.id ?? '', model: 'echo' },
  })
  const listed = (await vecdo('automations')).output
  expect(listed).toContain('1. Dependency check  Every weekday at 9:00 am · asks first · shop · Parrot echo')
  expect(listed).toMatch(/next .+9:00 am · not run yet/)
  expect((await vecdo('automations', 'run', 'dependency check')).output).toMatch(
    /Dependency check runs now: vecdo watch dependency-check-/,
  )
  expect((await vecdo('automations', 'off', '1')).output).toContain('Dependency check is off.')
  expect((await vecdo('automations')).output).toMatch(/off · last .+: ran/)
  expect((await vecdo('automations', 'on', 'Dependency check')).output).toContain('runs at its times again, from now')
  expect((await vecdo('automations', 'run', 'nightly')).output).toContain(
    'There is no automation "nightly". You have: "Dependency check"',
  )
}, 150_000)

test('the Decider is off at first, learns or is on when the user says, and keeps to a limit a day', async () => {
  const { vecdo } = setup()
  expect((await vecdo('decider')).output).toContain('The Decider is off: you answer the questions of agents.')
  const learning = (await vecdo('decider', 'learn')).output
  expect(learning).toContain('The Decider learns: it answers the questions of agents only for itself')
  expect(learning).toContain('It makes at most 100 decisions a day.')
  const on = (await vecdo('decider', 'on')).output
  expect(on).toContain('Production, deleting, money and access are always yours.')
  expect((await vecdo('decider', 'limit', 'unlimited')).output).toContain('It has no limit a day.')
  const others = (await vecdo('decider', 'second', 'others')).output
  expect(others).toContain('The agent that asked thinks.')
  expect(others).toContain('The second opinion: an agent of another family, with your logins.')
  expect((await vecdo('decider', 'depth', 'deep')).output).toContain(
    'A council questions every answer it gives itself.',
  )
  expect((await vecdo('decider', 'sure', '90')).output).toContain('Less sure than 90%, it leaves the question to you.')
  expect((await vecdo('decider', 'sure', '20')).output).toContain('Say "vecdo decider sure 80", from 50 to 99.')
  expect((await vecdo('decider', 'limit', '0')).output).toContain('Say "vecdo decider limit 100"')
  expect((await vecdo('decider', 'sometimes')).output).toContain('Say "vecdo decider learn"')
  expect((await vecdo('decider', 'log')).output).toContain('The Decider has not thought about anything yet.')
}, 150_000)

test('an account gets another name and is removed, and an old task still names it', async () => {
  const { vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('new', 'Fix the login')
  expect((await vecdo('accounts', 'rename', 'Parrot', 'Magpie')).output).toBe('Parrot is called Magpie now.\n')
  expect((await vecdo('accounts', 'rename', 'Magpie')).output).toContain('Say the new name')
  const removed = (await vecdo('accounts', 'remove', 'Magpie')).output
  expect(removed).toContain('Removed echo Magpie from Vecdo. Its old chats still name it.')
  expect(removed).toContain('Its login stays in the folder of echo itself')
  expect((await vecdo('accounts')).output).toContain('No accounts yet')
  expect((await vecdo('watch', 'fix-the-login')).output).toContain('> Fix the login\necho Magpie, echo')
  expect((await vecdo('say', 'fix-the-login', 'More')).output).toContain('No account is signed in')
}, 150_000)

test('the secrets of a task are listed without their values, and one is removed by its name', async () => {
  const { home, vecdo } = setup()
  await vecdo('accounts', 'add', 'echo', 'Parrot', '--default')
  await vecdo('new', 'Fix the login')
  expect((await vecdo('secret', 'fix-the-login')).output).toBe('fix-the-login has no secrets.\n')
  // A secret is given in the app, or kept by an agent. Its value is made of parts: no password of anyone.
  const found = JSON.parse(readFileSync(join(home, 'engine.json'), 'utf8'))
  const client = await EngineClient.connect({ ...found, device: terminalSigner(home) })
  onTestFinished(() => client.close())
  const [chat] = await client.request('chat.list', {})
  const chatId = chat?.id ?? ''
  const value = ['Xy7', 'pq9', 'Zz4'].join('-')
  await client.request('secret.add', { chatId, name: 'test-admin', value })
  await client.request('secret.add', { chatId, name: 'staging-db', value: `${value}-2` })
  const listed = (await vecdo('secret', 'fix-the-login')).output
  expect(listed).toContain('🔑 test-admin (hidden) · from you')
  expect(listed).toContain('🔑 staging-db (hidden) · from you')
  expect(listed).toContain('Remove it: vecdo secret rm')
  expect(listed).not.toContain(value)

  const which = await vecdo('secret', 'rm', 'fix-the-login')
  expect(which.output).toBe('Which one: vecdo secret rm fix-the-login <name>\n')
  expect(which.code).toBe(1)
  const removed = await vecdo('secret', 'rm', 'fix-the-login', 'test-admin')
  expect(removed.output).toBe('Removed test-admin. The agent of fix-the-login can no longer read it.\n')
  expect(removed.code).toBe(0)
  // Only that one is gone, with its value: the other stays as it was.
  expect((await client.request('secret.list', { chatId })).map(({ name }) => name)).toEqual(['staging-db'])
  expect((await client.request('secret.reveal', { chatId, name: 'staging-db' })).value).toBe(`${value}-2`)
  await expect(client.request('secret.reveal', { chatId, name: 'test-admin' })).rejects.toThrow('no such secret')
  const again = await vecdo('secret', 'rm', 'fix-the-login', 'test-admin')
  expect(again.output).toBe('fix-the-login has no secret "test-admin". Its secrets: vecdo secret fix-the-login\n')
  expect(again.code).toBe(1)
  // Words that are no name of a secret are explained in one line too, whatever is asked of them.
  for (const what of ['rm', 'reveal', 'copy']) {
    const wrong = await vecdo('secret', what, 'fix-the-login', 'Not A Name')
    expect(wrong.output).toBe('fix-the-login has no secret "Not A Name". Its secrets: vecdo secret fix-the-login\n')
    expect(wrong.code).toBe(1)
  }
  expect((await vecdo('secret', 'rm', 'missing', 'x')).output).toContain('There is no task "missing"')
  expect((await vecdo('--help')).output).toContain(
    'vecdo secret rm <task> <name>           remove one that is no longer needed. Its agent can no longer read it',
  )
}, 150_000)

notOnWindowsYet(
  'repositories with chats of Claude Code are brought in, and their chats are listed',
  async () => {
    const { folder, repository, vecdo } = setup()
    // A chat of Claude Code in its own folder, below the home folder of this test.
    const chats = join(folder, '.claude/projects', repository.replace(/[^a-zA-Z0-9]/g, '-'))
    mkdirSync(chats, { recursive: true })
    const lines = [
      { type: 'ai-title', aiTitle: 'Fix the login', sessionId: 's1' },
      { type: 'user', cwd: repository, sessionId: 's1', message: { role: 'user', content: 'Fix it' } },
    ]
    writeFileSync(join(chats, 's1.jsonl'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
    expect((await vecdo('import')).output).toMatch(
      /^1 repository has chats, 1 is not added yet:\n {2}shop +1 chat +\d+m {2}Claude · ~\/shop\n/,
    )
    expect((await vecdo('import', 'shop')).output).toContain('Added shop, 1 chat.')
    expect((await vecdo('import')).output).toMatch(/0 are not added yet:\n.*· ~\/shop · added\n/s)
    expect((await vecdo('import', 'nothing')).output).toContain('No repository with chats is called "nothing"')
    expect((await vecdo('chats')).output).toMatch(/^ {2}1 +\d+m {2}Claude +Fix the login\n/)
    // Its login is not an account of Vecdo in this test.
    expect((await vecdo('chats', 'open', '1')).output).toContain(
      'First add the login of Claude that has this chat: vecdo accounts add claude "Main" --default',
    )
    expect((await vecdo('chats', 'open', '9')).output).toContain('There is no chat "9"')
  },
  150_000,
)
