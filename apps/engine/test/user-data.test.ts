import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { AntigravityAdapter } from '../src/adapters/antigravity.ts'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { CodexAdapter } from '../src/adapters/codex.ts'
import { echoAdapter } from '../src/adapters/echo.ts'
import { startEngine } from '../src/engine.ts'
import { keepLogins, keepUndeleted, macGuard } from '../src/guard.ts'
import { memorySecrets, temporaryFolder } from './helpers.ts'

// The tokens of the user's own MCP servers, and the conversations of the user's own Claude Code, stay the user's (#258b).

const darwin = process.platform === 'darwin'
/** A folder that is in no open folder of the guard, unlike the folder of temporary files. */
const outsideTemporary = fileURLToPath(new URL('../node_modules', import.meta.url))

/** Whether a line of sh ends well in the guard, with these open folders and own logins, and `args` as $1 and on. */
function sh(line: string, { open = [] as string[], logins = [] as string[] }, ...args: string[]): boolean {
  const [file = '', ...rest] = macGuard(['/bin/sh', '-c', line, 'sh', ...args], open, [], logins)
  return spawnSync(file, rest, { timeout: 20_000 }).status === 0
}

test("the adapters name the files with the tokens of the user's MCP servers, and the user's conversations", () => {
  const folder = temporaryFolder()
  const claude = new ClaudeAdapter({
    ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir: folder },
  })
  const home = homedir()
  expect(claude.loginFiles()).toEqual(
    expect.arrayContaining([
      join(home, '.claude.json*'),
      join(home, '.claude', 'settings.json'),
      join(home, '.claude', 'settings.local.json'),
    ]),
  )
  expect(claude.userData()).toEqual([join(home, '.claude', 'projects')])
  const codex = new CodexAdapter({ guard: (command) => command }).loginFiles()
  for (const name of ['auth.json', 'config.toml*', '.env', '.codex-global-state.json*', '..codex-global-state.json*']) {
    expect(codex).toContain(join(home, '.codex', name))
  }
  const gemini = join(folder, 'gemini')
  const antigravity = new AntigravityAdapter({ guard: (command) => command, rootDir: folder, home: gemini })
  for (const name of [
    'settings.json',
    '.env',
    'config/mcp_config.json',
    'antigravity/mcp_config.json',
    'antigravity-ide/mcp_config.json',
  ]) {
    expect(antigravity.loginFiles()).toContain(join(gemini, name))
  }
})

test.runIf(darwin)("only the turns of the user's own login read the settings with its MCP tokens", () => {
  const home = realpathSync(mkdtempSync(join(outsideTemporary, '.guard-tokens-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const { HOME } = process.env
  process.env.HOME = home
  onTestFinished(() => {
    process.env.HOME = HOME
  })
  const codex = new CodexAdapter({ guard: (command) => command }).loginFiles()
  keepLogins(...codex)
  mkdirSync(join(home, '.codex'))
  for (const name of ['config.toml', 'config.toml.bak.1781265074', '.env']) {
    writeFileSync(join(home, '.codex', name), 'token = "x"\n')
  }
  for (const name of ['config.toml', 'config.toml.bak.1781265074', '.env']) {
    const file = join(home, '.codex', name)
    // A turn of another account or family.
    expect(sh('cat "$1"', {}, file)).toBe(false)
    // A turn of the first login of Codex, whose own settings they are.
    expect(sh('cat "$1"', { open: [join(home, '.codex')], logins: codex }, file)).toBe(true)
  }
  // The rest of its folder can still be read, like the version it says.
  writeFileSync(join(home, '.codex', 'version.json'), '{}')
  expect(sh('cat "$1"', {}, join(home, '.codex', 'version.json'))).toBe(true)
})

test.runIf(darwin)(
  'settings with tokens kept as links, like in a folder of dotfiles, are closed where they lead',
  () => {
    const home = realpathSync(mkdtempSync(join(outsideTemporary, '.guard-dotfiles-')))
    onTestFinished(() => rmSync(home, { recursive: true, force: true }))
    const { HOME } = process.env
    process.env.HOME = home
    onTestFinished(() => {
      process.env.HOME = HOME
    })
    const folder = temporaryFolder()
    const codex = new CodexAdapter({ guard: (command) => command }).loginFiles()
    const claude = new ClaudeAdapter({
      ...{ guard: (command) => command, historyDir: folder, linkDir: folder, checkDir: folder, tmpDir: folder },
    }).loginFiles()
    keepLogins(...codex, ...claude)
    const dotfiles = join(home, 'dotfiles')
    mkdirSync(dotfiles)
    mkdirSync(join(home, '.codex'))
    // Each is named with `*`, which the system does not follow into the file that a link leads to.
    const linked = [
      ['.codex/config.toml', codex],
      ['.codex/.codex-global-state.json', codex],
      ['.claude.json', claude],
    ] as const
    for (const [name] of linked) {
      const target = join(dotfiles, name.replaceAll('/', '-'))
      writeFileSync(target, 'token = "x"\n')
      symlinkSync(target, join(home, name))
    }
    for (const [name, own] of linked) {
      const file = join(home, name)
      // A turn of another account or family, by the link and by where it leads.
      expect(sh('cat "$1"', {}, file)).toBe(false)
      expect(sh('cat "$1"', {}, realpathSync(file))).toBe(false)
      // A turn of the login whose settings they are.
      expect(sh('cat "$1"', { logins: [...own] }, file)).toBe(true)
    }
    // Files of such a name that are no links, like many old copies, are named by the pattern alone, so that the profile
    // stays small enough for the system, and a link to a folder closes no folder.
    for (let copy = 0; copy < 50; copy++) writeFileSync(join(home, `.claude.json.corrupted.${copy}`), '{}')
    const shared = join(dotfiles, 'shared')
    mkdirSync(shared)
    writeFileSync(join(shared, 'notes.md'), 'notes\n')
    symlinkSync(shared, join(home, '.codex', 'config.toml.d'))
    const [, , profile = ''] = macGuard(['/usr/bin/true'], [])
    expect(profile).not.toContain('corrupted')
    expect(profile).not.toContain(shared)
    expect(sh('cat "$1"', {}, join(shared, 'notes.md'))).toBe(true)
  },
)

test.runIf(darwin)("a turn adds to the user's conversations, but never deletes, moves or replaces one", () => {
  const home = realpathSync(mkdtempSync(join(outsideTemporary, '.guard-projects-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const projects = join(home, 'projects')
  const other = join(projects, '-Users-me-shop')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, 'chat.jsonl'), 'mine\n')
  // The conversations of the task, in Vecdo's data folder, through a link, as `shareHistory` makes it.
  const history = realpathSync(mkdtempSync(join(outsideTemporary, '.guard-history-')))
  onTestFinished(() => rmSync(history, { recursive: true, force: true }))
  writeFileSync(join(history, 'old.jsonl'), 'old\n')
  symlinkSync(history, join(projects, '-task'))
  keepUndeleted(projects)
  const open = { open: [home, history] }
  expect(sh('rm "$1"', open, join(other, 'chat.jsonl'))).toBe(false)
  expect(sh('mv "$1" "$1.gone"', open, join(other, 'chat.jsonl'))).toBe(false)
  expect(sh('echo x > "$1.new" && mv "$1.new" "$1"', open, join(other, 'chat.jsonl'))).toBe(false)
  expect(sh('rm -rf "$1"', open, other)).toBe(false)
  expect(sh('mv "$1" "$1.gone"', open, other)).toBe(false)
  expect(readFileSync(join(other, 'chat.jsonl'), 'utf8')).toBe('mine\n')
  // New conversations and folders, as Claude Code makes them.
  expect(sh('echo x >> "$1"', open, join(other, 'new.jsonl'))).toBe(true)
  expect(sh('mkdir -p "$1/sub" && echo x > "$1/sub/a.jsonl"', open, join(projects, '-new'))).toBe(true)
  // Its own, through the link, are the task's.
  expect(sh('echo x >> "$1/new.jsonl" && rm "$1/old.jsonl"', open, join(projects, '-task'))).toBe(true)
})

test.runIf(darwin)('the engine keeps the data of the adapters from being deleted from the start', async () => {
  const folder = temporaryFolder()
  const data = join(folder, 'conversations')
  const engine = await startEngine(
    join(folder, 'data'),
    {
      ...{ claude: { ...echoAdapter(), userData: () => [data] }, codex: echoAdapter() },
      ...{ antigravity: echoAdapter(), echo: echoAdapter() },
    },
    { guard: (command) => command, secrets: memorySecrets() },
  )
  onTestFinished(() => engine.close())
  const [, , profile = ''] = macGuard(['/usr/bin/true'], [])
  expect(profile).toMatch(/^\(deny file-write-unlink .*\)$/m)
  const escaped = data.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  expect(profile).toContain(`(regex ${JSON.stringify(`^${escaped}/[^/]+(/|$)`)})`)
})
