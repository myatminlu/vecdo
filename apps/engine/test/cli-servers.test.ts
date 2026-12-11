import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Account } from '@vecdo/protocol'
import { expect, test } from 'vitest'
import { ClaudeAdapter } from '../src/adapters/claude.ts'
import { serversOf } from '../src/adapters/servers.ts'
import { serverName, takeOver, withoutBrowserSandbox } from '../src/mcp-servers.ts'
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
  const adapter = new ClaudeAdapter({ guard: (command) => command, historyDir: home, linkDir: home, checkDir: home })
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
