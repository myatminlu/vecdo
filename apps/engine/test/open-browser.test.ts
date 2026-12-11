import { expect, test, vi } from 'vitest'
import { openInBrowser } from '../src/engine.ts'

// What the engine starts to open a page, outside the data guard: every start is written down here, and none really runs.
const started = vi.hoisted(() => [] as { file: string; args: string[] }[])
vi.mock('node:child_process', async (original) => {
  const child = await original<typeof import('node:child_process')>()
  const execFile = (file: string, args: string[], _options: unknown, done: (error: Error | null) => void) => {
    started.push({ file, args })
    done(null)
  }
  return { ...child, execFile }
})

// The page of a sign-in comes from outside, like from Claude Code, which has it from the server (`mcp_authenticate`), or
// from the server itself. `open` would start a .command file in Terminal, and the handler of Windows would start the
// program of any scheme.
test.each([
  ['a file', 'file:///Users/someone/Downloads/sign-in.command'],
  ['a flag of open', '-a Terminal'],
  ['a script', 'javascript:alert(1)'],
  ['another scheme', 'vscode://vscode.git/clone?url=https://example.com/x.git'],
  ['a scheme of Windows', 'ms-msdt:/id PCWDiagnostic /skip force'],
  ['a page without https', 'http://example.com/sign-in'],
  ['no address at all', ''],
])('a sign-in page that is %s is not opened, and nothing is started for it', async (_, url) => {
  started.length = 0
  await expect(openInBrowser(url)).rejects.toThrow(`Vecdo opens only https pages, so it did not open this one: ${url}`)
  expect(started).toEqual([])
})

test('an https page is opened in the browser, as one address', async () => {
  started.length = 0
  const url = 'HTTPS://www.Figma.com/oauth?client_id=a&redirect_uri=http://localhost:5555/callback&state=a b'
  await openInBrowser(url)
  expect(started).toHaveLength(1)
  const href = 'https://www.figma.com/oauth?client_id=a&redirect_uri=http://localhost:5555/callback&state=a%20b'
  expect(started[0]?.args.at(-1)).toBe(href)
  expect(started[0]?.args).toHaveLength(process.platform === 'win32' ? 2 : 1)
})
