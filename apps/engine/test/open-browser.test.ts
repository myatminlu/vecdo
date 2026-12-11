import { expect, test, vi } from 'vitest'
import { openInBrowser } from '../src/engine.ts'

// What the engine starts to open a page, outside the data guard: every start is written down here, and none really runs.
// A page whose address says so cannot be opened, like when the browser is missing.
const started = vi.hoisted(() => [] as { file: string; args: string[] }[])
vi.mock('node:child_process', async (original) => {
  const child = await original<typeof import('node:child_process')>()
  const execFile = (file: string, args: string[], _options: unknown, done: (error: Error | null) => void) => {
    started.push({ file, args })
    done(args.some((arg) => arg.includes('no-browser')) ? new Error('Command failed') : null)
  }
  return { ...child, execFile }
})

const refused = (url: string) =>
  `Vecdo opens only https pages and pages of this computer, so it did not open this one: ${url}`

// The page of a sign-in comes from outside, like from Claude Code, which has it from the server (`mcp_authenticate`), or
// from the server itself. `open` would start a .command file in Terminal, and the handler of Windows would start the
// program of any scheme.
test.each([
  ['a file', 'file:///Users/someone/Downloads/sign-in.command'],
  ['a file of this computer by its name', 'file://localhost/Users/someone/Downloads/sign-in.command'],
  ['a flag of open', '-a Terminal'],
  ['a script', 'javascript:alert(1)'],
  ['another scheme', 'vscode://vscode.git/clone?url=https://example.com/x.git'],
  ['a scheme of Windows', 'ms-msdt:/id PCWDiagnostic /skip force'],
  ['a page elsewhere without https', 'http://example.com/sign-in'],
  ['a page elsewhere named like this computer', 'http://localhost.example.com/sign-in'],
  ['a page elsewhere named like its address', 'http://127.0.0.1.nip.io/sign-in'],
  ['no address at all', ''],
])('a sign-in page that is %s is not opened, and nothing is started for it', async (_, url) => {
  started.length = 0
  await expect(openInBrowser(url)).rejects.toThrow(refused(url))
  expect(started).toEqual([])
})

test.each([
  [
    'an https page',
    'HTTPS://www.Figma.com/oauth?client_id=a&redirect_uri=http://localhost:5555/callback&state=a b',
    'https://www.figma.com/oauth?client_id=a&redirect_uri=http://localhost:5555/callback&state=a%20b',
  ],
  // The sign-in of a server that runs on this computer, which the MCP rules allow without https.
  ['a page of this computer', 'http://localhost:5555/authorize?state=a', 'http://localhost:5555/authorize?state=a'],
  ['a page of its address', 'http://127.0.0.1:5555/authorize', 'http://127.0.0.1:5555/authorize'],
  ['a page of its address in IPv6', 'http://[::1]:5555/authorize', 'http://[::1]:5555/authorize'],
])('%s is opened in the browser, as one address', async (_, url, href) => {
  started.length = 0
  await openInBrowser(url)
  expect(started).toHaveLength(1)
  expect(started[0]?.args.at(-1)).toBe(href)
  expect(started[0]?.args).toHaveLength(process.platform === 'win32' ? 2 : 1)
})

// The sign-in that gave the page ends with it, so the page would lead nowhere.
test('when the browser cannot be opened, the sign-in says so and to try again, without the page', async () => {
  started.length = 0
  const url = 'https://www.figma.com/oauth?state=no-browser'
  await expect(openInBrowser(url)).rejects.toThrow('Vecdo could not open your browser for the sign-in. Try again.')
  expect(started).toHaveLength(1)
})
