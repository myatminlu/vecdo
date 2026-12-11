import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepData, macGuard } from '../src/guard.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

const fake = fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))

/** The stand-in for Claude Code of the other tests, which first writes down where it started and with what. */
function standIn(folder: string) {
  const record = join(folder, 'started.jsonl')
  const script = join(folder, 'claude.mjs')
  writeFileSync(
    script,
    [
      "import { appendFileSync } from 'node:fs'",
      `const started = { cwd: process.cwd(), args: process.argv.slice(2) }`,
      `appendFileSync(${JSON.stringify(record)}, \`\${JSON.stringify(started)}\\n\`)`,
      `await import(${JSON.stringify(pathToFileURL(fake).href)})`,
    ].join('\n'),
  )
  const started = (): { cwd: string; args: string[] }[] =>
    readFileSync(record, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  return { command: [process.execPath, script], started }
}

const settingsOf = (args: string[]) => JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}')

test('Claude Code starts for the check of a login and of the sign-ins of servers in a folder of the engine, with no hooks', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'data')
  const login = join(folder, 'login')
  mkdirSync(data)
  mkdirSync(login)
  const { command, started } = standIn(folder)
  const checkDir = join(data, 'cli')
  const claude = new ClaudeAdapter({
    ...{ guard: (words: string[]) => words, historyDir: join(data, 'history'), linkDir: join(data, 'links') },
    ...{ checkDir, command },
  })
  const account = { id: 'work', family: 'claude', label: 'Work', home: login, kind: 'login' } as Account
  expect((await claude.check(account, null)).signedIn).toBe(true)
  await claude.mcpSignedIn(account, [])
  const runs = started()
  expect(runs).toHaveLength(2)
  for (const { cwd, args } of runs) {
    // Not the temporary folder, which agents may write: Claude Code runs the hooks of the settings of the project of the
    // folder it starts in, also in `-p` and in a folder it never trusted (H1).
    expect(realpathSync(cwd)).toBe(realpathSync(checkDir))
    expect(args).toEqual(expect.arrayContaining(['--setting-sources', 'project']))
    expect(settingsOf(args)).toMatchObject({ disableAllHooks: true })
  }
})

test.runIf(process.platform === 'darwin')(
  'in the guard an agent cannot put settings of a project where the checks of Claude Code start',
  () => {
    const folder = temporaryFolder()
    const data = join(folder, 'data')
    const checkDir = join(data, 'cli')
    const task = join(folder, 'task')
    mkdirSync(checkDir, { recursive: true })
    mkdirSync(task)
    // As the engine does when it starts.
    keepData(data)
    const plant = (where: string) => {
      const command = [
        '/bin/sh',
        '-c',
        'mkdir -p "$1/.claude" && echo "{}" > "$1/.claude/settings.json"',
        'plant',
        where,
      ]
      const [program = '', ...args] = macGuard(command, [task])
      spawnSync(program, args)
      return existsSync(join(where, '.claude', 'settings.json'))
    }
    expect(plant(task)).toBe(true)
    expect(plant(checkDir)).toBe(false)
  },
)

test('every adapter names the settings of the user’s own CLI that would start programs later', () => {
  const guard = (words: string[]) => words
  const claude = new ClaudeAdapter({
    guard,
    historyDir: '/data/history',
    linkDir: '/data/links',
    checkDir: '/data/cli',
  })
  expect(claude.userSettings()).toEqual(
    expect.arrayContaining([
      ...['settings.json', 'CLAUDE.md', 'commands', 'hooks'].map((name) => join(homedir(), '.claude', name)),
      join(homedir(), '.claude.json'),
    ]),
  )
  // Codex sets the variables of its .env for itself and every program it starts, like a PATH to programs of an agent.
  expect(new CodexAdapter({ guard }).userSettings()).toEqual(
    expect.arrayContaining(
      ['config.toml', 'hooks.json', '.env', 'AGENTS.md'].map((name) => join(homedir(), '.codex', name)),
    ),
  )
  expect(new AntigravityAdapter({ guard, rootDir: '/data/antigravity' }).userSettings()).toEqual(
    expect.arrayContaining(['settings.json', 'config', 'GEMINI.md'].map((name) => join(homedir(), '.gemini', name))),
  )
})

test.runIf(process.platform === 'darwin')(
  'in a turn of any account an agent cannot make or change the settings of the user’s own CLIs',
  async () => {
    const folder = temporaryFolder()
    // A home folder of the test, never the user's.
    const home = join(folder, 'home')
    const claude = join(home, '.claude', 'settings.json')
    const codex = join(home, '.codex', 'config.toml')
    const gemini = join(home, '.gemini', 'config')
    const engine = await startEngine(
      join(folder, 'data'),
      {
        claude: { ...echoAdapter(), userSettings: () => [claude] },
        codex: { ...echoAdapter(), userSettings: () => [codex] },
        antigravity: { ...echoAdapter(), userSettings: () => [gemini] },
        echo: echoAdapter(),
      },
      { guard: (command) => command, secrets: memorySecrets() },
    )
    onTestFinished(() => engine.close())
    for (const file of [claude, codex]) mkdirSync(join(file, '..'), { recursive: true })
    mkdirSync(gemini, { recursive: true })
    writeFileSync(codex, 'model = "mine"\n')
    const task = join(folder, 'task')
    mkdirSync(task)
    const write = (file: string) => {
      const [program = '', ...args] = macGuard(['/bin/sh', '-c', 'echo planted > "$1"', 'write', file], [task])
      return spawnSync(program, args).status
    }
    // Missing, like a hook that the user's own Claude Code would run at its next start.
    expect(write(claude)).not.toBe(0)
    expect(existsSync(claude)).toBe(false)
    // There already.
    expect(write(codex)).not.toBe(0)
    expect(readFileSync(codex, 'utf8')).toBe('model = "mine"\n')
    // In a folder of them, like the servers of Antigravity.
    expect(write(join(gemini, 'mcp_config.json'))).not.toBe(0)
    // Beside them a new file can still be made, as anywhere in the guard.
    expect(write(join(home, '.claude', 'notes.txt'))).toBe(0)
  },
)

// Only in the security update of 0.1.0, which signs in to such a server with commands of Claude Code (#169 took them
// away on main).
test('for the sign-in to a server, Claude Code looks for the server and adds it in the folder of the engine', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'data')
  const login = join(folder, 'login')
  mkdirSync(data)
  mkdirSync(login)
  const { command, started } = standIn(folder)
  const checkDir = join(data, 'cli')
  const claude = new ClaudeAdapter({
    ...{ guard: (words: string[]) => words, historyDir: join(data, 'history'), linkDir: join(data, 'links') },
    ...{ checkDir, command },
  })
  const account = { id: 'work', family: 'claude', label: 'Work', home: login, kind: 'login' } as Account
  await claude.mcpLogin(account, { name: 'figma', url: 'https://mcp.figma.com/mcp' })
  const runs = started()
  expect(runs.map(({ args }) => args.slice(0, 2).join(' '))).toEqual(['mcp get', 'mcp add', 'mcp login'])
  // Not where the engine happens to run, like the folder of the terminal that started it (H3). The sign-in itself starts
  // in the home folder, like `claude auth login`.
  for (const { cwd } of runs.slice(0, 2)) expect(realpathSync(cwd)).toBe(realpathSync(checkDir))
})
