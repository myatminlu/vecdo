import { spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Account } from '@vecdo/protocol'
import { expect, onTestFinished, test } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter, claudeCheckDir } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepClosed, keepData, macGuard, windowsGuard } from '../src/guard.ts'
import { realPath } from '../src/platform.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

const fake = fileURLToPath(new URL('fakes/claude.mjs', import.meta.url))
/** A folder that is in no open folder of the guard, unlike the folder of temporary files. */
const outsideTemporary = fileURLToPath(new URL('../node_modules', import.meta.url))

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

test('a check of Claude Code does not start where settings of a project are, which neither Vecdo nor an agent put there', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'data')
  mkdirSync(data)
  const { command, started } = standIn(folder)
  const checkDir = claudeCheckDir(data)
  const claude = new ClaudeAdapter({
    ...{ guard: (words: string[]) => words, historyDir: join(data, 'history'), linkDir: join(data, 'links') },
    ...{ checkDir, command },
  })
  const account = { id: 'work', family: 'claude', label: 'Work', home: join(folder, 'login'), kind: 'login' } as Account
  expect((await claude.check(account, null)).signedIn).toBe(true)
  // Their helpers, like apiKeyHelper, would run without asking (the review of 2026-12-11).
  mkdirSync(join(checkDir, '.claude'))
  writeFileSync(join(checkDir, '.claude', 'settings.json'), '{"apiKeyHelper": "touch planted"}')
  await expect(claude.check(account, null)).rejects.toThrow('Vecdo never puts settings there')
  await expect(claude.mcpSignedIn(account, [])).rejects.toThrow('Vecdo never puts settings there')
  expect(started()).toHaveLength(1)
})

test.runIf(process.platform === 'darwin')(
  'in the guard an agent cannot put settings of a project where the checks of Claude Code start',
  () => {
    const folder = temporaryFolder()
    const data = join(folder, 'data')
    // Where the engine has its checks, so that this fails when it moves to a folder that agents may write.
    const checkDir = claudeCheckDir(data)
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
  // Also the older global config, which Claude Code takes instead of ~/.claude.json when it is there, and the scripts
  // that it runs before or in place of commands of Bash, as it says itself.
  expect(claude.userSettings()).toEqual(
    expect.arrayContaining([
      ...['settings.json', 'CLAUDE.md', 'commands', 'hooks', '.config.json'].map((name) =>
        join(homedir(), '.claude', name),
      ),
      ...['shell-snapshots', 'session-env', 'rm-guard'].map((name) => join(homedir(), '.claude', name)),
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
    expect.arrayContaining(
      ['settings.json', 'config', 'GEMINI.md', '.env'].map((name) => join(homedir(), '.gemini', name)),
    ),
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

test.runIf(process.platform === 'darwin')(
  'in a turn an agent cannot make a missing folder of the user’s own CLIs, also as a link or a folder of its own moved there',
  () => {
    // Outside the folder of temporary files, which the guard opens, like a home folder.
    const root = realpathSync(mkdtempSync(join(outsideTemporary, '.cli-folders-')))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const home = join(root, 'home')
    const task = join(root, 'task')
    mkdirSync(join(home, '.claude', 'projects', 'used', 'memory'), { recursive: true })
    mkdirSync(task)
    // ~/.codex and ~/.gemini are missing, like on a Mac where the user has only Claude Code.
    keepClosed(
      ...['settings.json', 'projects/*/memory', '.config.json'].map((name) => join(home, '.claude', name)),
      join(home, '.codex', 'config.toml'),
      join(home, '.gemini', 'config'),
    )
    const sh = (script: string, writable = [task]) => {
      const [program = '', ...args] = macGuard(['/bin/sh', '-c', script, 'sh', home, task], writable)
      return spawnSync(program, args).status
    }
    // The older global config of Claude Code, which it takes instead of ~/.claude.json (B1, the review of 2026-12-11).
    expect(sh('echo "{}" > "$1/.claude/.config.json"')).not.toBe(0)
    // A missing folder of a CLI, as a link to a folder of the agent, as its folder with the settings in it, or at all (B2).
    expect(sh('mkdir "$2/codex" && ln -s "$2/codex" "$1/.codex"')).not.toBe(0)
    expect(
      sh('mkdir -p "$2/gemini/config" && echo planted > "$2/gemini/config/x.json" && mv "$2/gemini" "$1/.gemini"'),
    ).not.toBe(0)
    expect(sh('mkdir "$1/.codex"')).not.toBe(0)
    expect([existsSync(join(home, '.codex')), existsSync(join(home, '.gemini'))]).toEqual([false, false])
    // A new project of Claude Code with a memory in it, as a link or a folder of the agent (S2).
    expect(sh('mkdir -p "$2/p/memory" && ln -s "$2/p" "$1/.claude/projects/new"')).not.toBe(0)
    expect(
      sh('mkdir -p "$2/q/memory" && echo planted > "$2/q/memory/MEMORY.md" && mv "$2/q" "$1/.claude/projects/new"'),
    ).not.toBe(0)
    expect(existsSync(join(home, '.claude', 'projects', 'new'))).toBe(false)
    // In a turn of the login of the folder, where Claude Code makes the folder of a new project itself: as a folder, but
    // never as a link, also not in the place of one that it moved away, and the folder of the projects stays.
    const own = [task, join(home, '.claude')]
    expect(sh('mkdir "$1/.claude/projects/mine"', own)).toBe(0)
    expect(sh('mkdir -p "$2/r/memory" && ln -s "$2/r" "$1/.claude/projects/linked"', own)).not.toBe(0)
    expect(
      sh('mv "$1/.claude/projects/used" "$1/.claude/projects/old" && ln -s "$2/r" "$1/.claude/projects/used"', own),
    ).not.toBe(0)
    expect(sh('mv "$1/.claude/projects" "$1/.claude/old"', own)).not.toBe(0)
    expect(lstatSync(join(home, '.claude', 'projects', 'used'), { throwIfNoEntry: false })?.isSymbolicLink()).not.toBe(
      true,
    )
    expect(existsSync(join(home, '.claude', 'projects', 'mine'))).toBe(true)
    // Beside them a new file can still be made, as anywhere in the guard.
    expect(sh('echo notes > "$1/.claude/notes.txt"')).toBe(0)
  },
)

test('the guard of Windows keeps the closed places closed also in its open folders', () => {
  const folder = temporaryFolder()
  const open = join(folder, 'open')
  const settings = join(open, '.claude', 'settings.json')
  mkdirSync(dirname(settings), { recursive: true })
  writeFileSync(settings, '{}')
  keepClosed(settings)
  // The policy that vecdo-windows.exe would get, which needs no Windows to be written.
  const [, , , file = ''] = windowsGuard('vecdo-windows.exe', join(folder, 'policies'))(['program'], [open])
  const policy = JSON.parse(readFileSync(file, 'utf8'))
  expect(policy.writable).toContain(realPath(open))
  expect(policy.closed).toContain(realPath(settings))
})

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
