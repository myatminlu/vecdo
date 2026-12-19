import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { serversOf } from '../src/adapters/servers.ts'
import {
  browserEnv,
  chromeChosenIn,
  chromeSettings,
  serverName,
  smallFileOf,
  takeOver,
  withOwnBrowserProfile,
  withoutBrowserSandbox,
  withoutBrowserWindow,
} from '../src/mcp-servers.ts'
import { temporaryFolder } from './helpers.ts'

const json = (path: string, value: unknown) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(value))
}

test('the servers of an mcpServers object: programs and addresses, without those of the old SSE or switched off', () => {
  const servers = {
    shop: { command: 'npx', args: ['shop-mcp', 1], env: { TOKEN: 't-1', N: 2 } },
    web: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer b-1' } },
    old: { type: 'sse', url: 'https://old.example.com/sse' },
    off: { command: 'off-mcp', disabled: true },
    broken: { url: 'file:///etc/passwd' },
  }
  expect(serversOf(servers, null)).toEqual([
    { name: 'shop', command: ['npx', 'shop-mcp'], url: null, headers: {}, env: { TOKEN: 't-1' }, project: null },
    {
      ...{ name: 'web', command: null, url: 'https://mcp.example.com/mcp' },
      ...{ headers: { Authorization: 'Bearer b-1' }, env: {}, project: null },
    },
  ])
  // In the settings of Gemini and Antigravity a plain url is the old SSE, and httpUrl the new kind.
  const gemini = { a: { url: 'https://a.example.com/sse' }, b: { httpUrl: 'https://b.example.com/mcp' } }
  expect(serversOf(gemini, '/p', { sse: 'url' }).map(({ name, url, project }) => [name, url, project])).toEqual([
    ['b', 'https://b.example.com/mcp', '/p'],
  ])
  expect(serversOf(null, null)).toEqual([])
  expect(serversOf(['a'], null)).toEqual([])
})

test('Claude Code: the servers of the login, of the projects, in .mcp.json and of the plugins that are on', async () => {
  const home = temporaryFolder()
  const shop = temporaryFolder()
  const plugin = join(home, 'plugins', 'cache', 'market', 'design', '1.0.0')
  // Claude names a project by the folder it was started in, which may be a link.
  const link = join(temporaryFolder(), 'shop-link')
  symlinkSync(shop, link)
  json(join(home, '.claude.json'), {
    oauthAccount: { emailAddress: 'someone@example.com' },
    mcpServers: { browser: { type: 'stdio', command: 'npx', args: ['browser-mcp'] }, vecdo: { url: 'http://x' } },
    projects: {
      [shop]: { mcpServers: { db: { command: 'db-mcp' } } },
      [link]: { mcpServers: { cache: { command: 'cache-mcp' } } },
      '/elsewhere': { mcpServers: { other: { command: 'other-mcp' } } },
    },
  })
  json(join(shop, '.mcp.json'), { mcpServers: { docs: { type: 'http', url: 'https://docs.example.com/mcp' } } })
  json(join(home, 'settings.json'), { enabledPlugins: { 'design@market': true, 'off@market': false } })
  json(join(home, 'plugins', 'installed_plugins.json'), {
    plugins: {
      'design@market': [{ installPath: plugin }],
      'off@market': [{ installPath: join(home, 'off') }],
    },
  })
  json(join(plugin, '.mcp.json'), { design: { command: `${'$'}{CLAUDE_PLUGIN_ROOT}/bin/design-mcp` } })
  json(join(home, 'off', '.mcp.json'), { off: { command: 'off-mcp' } })
  const adapter = new ClaudeAdapter({
    guard: (command) => command,
    historyDir: home,
    linkDir: home,
    checkDir: home,
    tmpDir: home,
  })
  const account = { family: 'claude', home, kind: 'login' } as Account
  const servers = await adapter.mcpServers(account, [shop])
  expect(servers.map(({ name, command, url, project }) => [name, command?.join(' ') ?? url, project])).toEqual([
    ['browser', 'npx browser-mcp', null],
    ['db', 'db-mcp', shop],
    ['cache', 'cache-mcp', shop],
    ['docs', 'https://docs.example.com/mcp', shop],
    ['design', `${plugin}/bin/design-mcp`, null],
  ])
  expect(JSON.stringify(servers)).not.toContain('someone@example.com') // only the parts about servers
})

test('names the hub can use, and servers without the headers that name another app', () => {
  expect([serverName('node_repl'), serverName('My Server!'), serverName('vecdo'), serverName('__')]).toEqual([
    'node-repl',
    'my-server',
    null,
    null,
  ])
  const figma = takeOver({
    ...{ name: 'figma', command: null, url: 'https://mcp.figma.com/mcp' },
    ...{ headers: { 'X-Figma-Plugin-Bundle': 'x' }, env: {}, project: null },
  })
  // Claude Code connects to Figma itself, without the header of Claude's plugin.
  expect(figma).toMatchObject({ url: 'https://mcp.figma.com/mcp', headers: {} })
  const web = takeOver({
    ...{ name: 'web', command: null, url: 'https://mcp.example.com/mcp', env: {}, project: null },
    headers: { Authorization: 'Bearer b', 'User-Agent': 'codex', 'X-Source': 'codex', 'X-Plugin-Version': '2' },
  })
  expect(web.headers).toEqual({ Authorization: 'Bearer b' })
})

test('a server that starts Chrome starts it without its own sandbox, which cannot run inside the data guard', () => {
  expect(withoutBrowserSandbox(['npx', '-y', 'chrome-devtools-mcp@latest'])).toEqual([
    ...['npx', '-y', 'chrome-devtools-mcp@latest'],
    '--chromeArg=--no-sandbox',
  ])
  // Once only, and nothing for other servers.
  const already = ['npx', 'chrome-devtools-mcp', '--chromeArg=--no-sandbox']
  expect(withoutBrowserSandbox(already)).toEqual(already)
  expect(withoutBrowserSandbox(['node', 'notes-mcp.mjs'])).toEqual(['node', 'notes-mcp.mjs'])
})

test('chrome-devtools-mcp of the hub gets a profile of its own, so that it never meets the Chrome of another copy', () => {
  // Like on 2026-12-10: "The browser is already running for …/chrome-devtools-mcp/chrome-profile", beside other agents.
  expect(withOwnBrowserProfile(['npx', '-y', 'chrome-devtools-mcp@latest'])).toEqual([
    ...['npx', '-y', 'chrome-devtools-mcp@latest'],
    '--isolated',
  ])
  expect(withOwnBrowserProfile(['node', '/opt/chrome-devtools-mcp/build/src/index.js', '--headless'])).toEqual([
    ...['node', '/opt/chrome-devtools-mcp/build/src/index.js', '--headless'],
    '--isolated',
  ])
  // The user chose which Chrome it uses: a profile, a Chrome that runs, a file of settings, or this flag itself. Some of
  // them cannot go together with --isolated, and chrome-devtools-mcp would not start.
  for (const chosen of [
    ['--isolated'],
    ['--isolated=false'],
    ['--no-isolated'],
    ['--userDataDir', '/Users/me/chrome'],
    ['--user-data-dir=/Users/me/chrome'],
    ['--browserUrl', 'http://127.0.0.1:9222'],
    ['--browser-url=http://127.0.0.1:9222'],
    ['-u', 'http://127.0.0.1:9222'],
    ['--wsEndpoint=ws://127.0.0.1:9222/devtools/browser/1'],
    ['-w', 'ws://127.0.0.1:9222/devtools/browser/1'],
    ['--autoConnect'],
    ['--auto-connect'],
    ['--config', 'chrome-devtools.json'],
  ]) {
    const command = ['npx', '-y', 'chrome-devtools-mcp@latest', ...chosen]
    expect(withOwnBrowserProfile(command)).toEqual(command)
  }
  // Flags of npx before it are not its own, and other servers are left alone, also wrappers with a similar name.
  expect(withOwnBrowserProfile(['npx', '-u', 'chrome-devtools-mcp'])).toEqual([
    'npx',
    '-u',
    'chrome-devtools-mcp',
    '--isolated',
  ])
  for (const wrapper of [
    ['npx', 'my-chrome-devtools-mcp-proxy'],
    ['npx', '@acme/chrome-devtools-mcp-plus'],
  ]) {
    expect(withOwnBrowserProfile(wrapper)).toEqual(wrapper)
    expect(withoutBrowserSandbox(wrapper)).toEqual(wrapper)
  }
  const installed = ['node', '/x/node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js']
  expect(withOwnBrowserProfile(installed)).toEqual([...installed, '--isolated'])
  // Its bin file alone, and the shims of npm on Windows.
  for (const program of [
    ['node', '/opt/bin/chrome-devtools-mcp.js'],
    ['C:\\Users\\me\\AppData\\Roaming\\npm\\chrome-devtools-mcp.cmd'],
    ['chrome-devtools-mcp.exe'],
  ]) {
    expect(withoutBrowserSandbox(program)).toEqual([...program, '--chromeArg=--no-sandbox'])
    expect(withOwnBrowserProfile(program)).toEqual([...program, '--isolated'])
  }
  // Its file of settings chose already.
  expect(withOwnBrowserProfile(['npx', 'chrome-devtools-mcp'], true)).toEqual(['npx', 'chrome-devtools-mcp'])
  expect(withOwnBrowserProfile(['npx', '@playwright/mcp', '--user-data-dir', 'x'])).toEqual([
    ...['npx', '@playwright/mcp', '--user-data-dir', 'x'],
  ])
  // With the flag for Chrome's sandbox, both.
  expect(withOwnBrowserProfile(withoutBrowserSandbox(['npx', 'chrome-devtools-mcp']))).toEqual([
    ...['npx', 'chrome-devtools-mcp', '--chromeArg=--no-sandbox'],
    '--isolated',
  ])
})

test('a server that starts Chrome starts it without a window, unless the user chose which Chrome it is', () => {
  // Like on 2026-12-17: windows of Chrome kept opening over what the user did.
  const started = ['npx', '-y', 'chrome-devtools-mcp@latest', '--chromeArg=--no-sandbox', '--isolated']
  expect(withoutBrowserWindow(started)).toEqual([...started, '--headless'])
  for (const chosen of [
    ['--headless'],
    ['--headless=false'],
    ['--no-headless'],
    ['--isolated=false'],
    ['--user-data-dir=/Users/me/chrome'],
    ['--browserUrl', 'http://127.0.0.1:9222'],
    ['--autoConnect'],
  ]) {
    const command = ['npx', 'chrome-devtools-mcp', ...chosen]
    expect(withoutBrowserWindow(command)).toEqual(command)
  }
  // Its file of settings chose already, and other servers are left alone.
  expect(withoutBrowserWindow(started, true)).toEqual(started)
  expect(withoutBrowserWindow(['node', 'notes-mcp.mjs'])).toEqual(['node', 'notes-mcp.mjs'])
  // Playwright's reads it from its environment.
  expect(browserEnv(['npx', '@playwright/mcp@latest'])).toEqual({
    ...{ PLAYWRIGHT_MCP_SANDBOX: 'false', PLAYWRIGHT_MCP_HEADLESS: 'true' },
  })
  for (const flag of ['--extension', '--user-data-dir=/Users/me/pw', '--cdp-endpoint', '--config'])
    expect(browserEnv(['npx', '@playwright/mcp@latest', flag])).toEqual({ PLAYWRIGHT_MCP_SANDBOX: 'false' })
})

test('the file of settings that chrome-devtools-mcp finds by itself decides too, where it would find it', () => {
  const home = temporaryFolder()
  const config = (folder: string, settings: string) => {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'config.json'), settings)
  }
  const unix = (env: Record<string, string>) => chromeChosenIn(chromeSettings({ HOME: home, ...env }, 'darwin', home))
  // None: --isolated goes in.
  expect(unix({})).toBe(false)
  // ~/.config/cd4a/config.json with a profile or a Chrome that runs: it stays as the user set it.
  config(join(home, '.config', 'cd4a'), '{"userDataDir": "/Users/me/chrome"}')
  expect(unix({})).toBe(true)
  config(join(home, '.config', 'cd4a'), '\uFEFF{"autoConnect": true}')
  expect(unix({})).toBe(true)
  config(join(home, '.config', 'cd4a'), '{"isolated": false}')
  expect(unix({})).toBe(true)
  config(join(home, '.config', 'cd4a'), '{"headless": true, "autoConnect": false}')
  expect(unix({})).toBe(false)
  // As chrome-devtools-mcp counts it, "" and null are given too, and would meet --isolated.
  config(join(home, '.config', 'cd4a'), '{"userDataDir": ""}')
  expect(unix({})).toBe(true)
  config(join(home, '.config', 'cd4a'), '{"userDataDir": null}')
  expect(unix({})).toBe(true)
  config(join(home, '.config', 'cd4a'), '{"broken": ')
  expect(unix({})).toBe(true)
  // $XDG_CONFIG_HOME comes first when it is a whole path, and only then the folder in home.
  const xdg = join(home, 'xdg')
  config(join(xdg, 'cd4a'), '{"categoryEmulation": true}')
  expect(unix({ XDG_CONFIG_HOME: xdg })).toBe(false)
  expect(unix({ XDG_CONFIG_HOME: 'relative' })).toBe(true)
  // $PLUGIN_DATA/cd4a.config.json before both.
  const plugin = join(home, 'plugin')
  mkdirSync(plugin, { recursive: true })
  writeFileSync(join(plugin, 'cd4a.config.json'), '{"browserUrl": "http://127.0.0.1:9222"}')
  expect(unix({ XDG_CONFIG_HOME: xdg, PLUGIN_DATA: plugin })).toBe(true)
  // Windows: %LOCALAPPDATA%/Google/cd4a/config.json.
  const local = join(home, 'local')
  config(join(local, 'Google', 'cd4a'), '{"wsEndpoint": "ws://127.0.0.1:9222/devtools/browser/1"}')
  expect(chromeChosenIn(chromeSettings({ LOCALAPPDATA: local }, 'win32', join(home, 'nobody')))).toBe(true)
  // Without discovery it reads no file.
  expect(unix({ PLUGIN_DATA: plugin, CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY: '1' })).toBe(false)
  // A folder that cannot be looked into: chrome-devtools-mcp finds no file there either.
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const closed = join(home, 'closed')
    config(join(closed, 'cd4a'), '{"userDataDir": "/Users/me/chrome"}')
    chmodSync(closed, 0o000)
    try {
      expect(unix({ XDG_CONFIG_HOME: closed })).toBe(false)
      // A $PLUGIN_DATA that cannot be looked into is passed over, and the file in home still counts.
      expect(unix({ PLUGIN_DATA: closed })).toBe(true)
    } finally {
      chmodSync(closed, 0o700)
    }
  }
})

test('the file of settings of chrome-devtools-mcp is read also through a link, but only as a small file, never a pipe', () => {
  const home = temporaryFolder()
  const folder = join(home, '.config', 'cd4a')
  mkdirSync(folder, { recursive: true })
  const config = join(folder, 'config.json')
  const unix = () => chromeChosenIn(chromeSettings({ HOME: home }, 'darwin', home))
  // A link in its place, like tools for dotfiles make: read as the file it leads to, as chrome-devtools-mcp reads it, on
  // every system.
  writeFileSync(join(home, 'plain.json'), '{"headless": true}')
  symlinkSync(join(home, 'plain.json'), config)
  expect(smallFileOf(config)).toBe('{"headless": true}')
  expect(unix()).toBe(false)
  writeFileSync(join(home, 'plain.json'), '{"userDataDir": "/Users/me/chrome"}')
  expect(unix()).toBe(true)
  // Too large to be settings.
  rmSync(config)
  writeFileSync(config, `{"a": "${'x'.repeat(70_000)}"}`)
  expect(smallFileOf(config)).toBeNull()
  expect(unix()).toBe(true)
  // A plain small file is read.
  writeFileSync(config, '{"headless": true}')
  expect(smallFileOf(config)).toBe('{"headless": true}')
  expect(unix()).toBe(false)
  // A pipe, also behind a link, would hold a plain read up for ever: it is no file, and nothing waits for it. There is
  // then no file of settings, as chrome-devtools-mcp finds none.
  if (process.platform !== 'win32') {
    const pipe = join(home, 'pipe')
    execFileSync('mkfifo', [pipe])
    rmSync(config)
    symlinkSync(pipe, config)
    const started = Date.now()
    expect(smallFileOf(pipe)).toBeNull()
    expect(smallFileOf(config)).toBeNull()
    expect(unix()).toBe(false)
    rmSync(config)
    execFileSync('mkfifo', [config])
    expect(smallFileOf(config)).toBeNull()
    expect(unix()).toBe(false)
    expect(Date.now() - started).toBeLessThan(1_000)
  }
})
