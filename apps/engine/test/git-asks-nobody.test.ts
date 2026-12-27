import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { AgentProcess, cleanEnv, envOf } from '../src/agent-process.ts'
import { runCheck } from '../src/checks.ts'
import { gitAsksNobody } from '../src/platform.ts'
import { runOutside } from '../src/task-tools.ts'
import { temporaryFolder } from './helpers.ts'

const windows = process.platform === 'win32'

/**
 * A server that wants a sign-in, and what of git may ask for one: a credential helper, which like the Git Credential
 * Manager reads in GCM_INTERACTIVE whether it may, and the program with a window that git asks after it. Both write down
 * that they were asked.
 */
async function signIn({ askpass }: { askpass: boolean }) {
  const folder = temporaryFolder()
  const server = createServer((_, response) => {
    response.writeHead(401, { 'www-authenticate': 'Basic realm="shop"' }).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => void server.close())
  const asked = join(folder, 'asked')
  const settings = join(folder, 'gitconfig')
  const helper = `!f() { echo "$1 \${GCM_INTERACTIVE:-may ask}" >> '${asked.replaceAll('\\', '/')}'; }; f`
  execFileSync('git', ['config', '--file', settings, 'credential.helper', helper])
  const program = join(folder, 'askpass')
  writeFileSync(program, `#!/bin/sh\necho window >> '${asked.replaceAll('\\', '/')}'\nexit 1\n`)
  chmodSync(program, 0o755)
  vi.stubEnv('GIT_CONFIG_GLOBAL', settings)
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  vi.stubEnv('LC_ALL', 'C')
  for (const name of ['GCM_INTERACTIVE', 'GIT_TERMINAL_PROMPT', 'GIT_ASKPASS']) vi.stubEnv(name, undefined)
  vi.stubEnv('SSH_ASKPASS', askpass ? program.replaceAll('\\', '/') : undefined)
  onTestFinished(() => void vi.unstubAllEnvs())
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/shop.git`
  return {
    folder,
    args: ['ls-remote', url],
    line: `git ls-remote ${url}`,
    /** Who was asked since the last time, each once. */
    told() {
      const lines = existsSync(asked) ? readFileSync(asked, 'utf8').split('\n').filter(Boolean) : []
      rmSync(asked, { force: true })
      return [...new Set(lines)]
    },
  }
}

test('the git of an agent, of its commands outside the guard and of a check asks nobody for a sign-in', async () => {
  const { folder, args, line, told } = await signIn({ askpass: false })
  for (const readOnly of [false, true]) {
    const agent = new AgentProcess(['git', ...args], { cwd: folder, env: cleanEnv(envOf({ readOnly })) })
    for await (const _ of agent.lines);
    await agent.finish()
    expect(agent.stderr).toContain('terminal prompts disabled')
    expect(told()).toEqual(['get never'])
  }

  const outside = await runOutside(line, folder, () => false)
  expect(outside.output).toContain('terminal prompts disabled')
  expect(told()).toEqual(['get never'])

  const check = await runCheck(line, folder, (command) => command, [folder], new AbortController().signal)
  expect(check).toMatchObject({ ok: false, output: expect.stringContaining('terminal prompts disabled') })
  expect(told()).toEqual(['get never'])
}, 120_000)

test('the terminal of the user is where they sign in: nothing keeps git from asking there', async () => {
  const { folder, args, told } = await signIn({ askpass: true })
  await new Promise((resolve) => execFile('git', args, { cwd: folder, env: cleanEnv({}), timeout: 60_000 }, resolve))
  expect(told()).toEqual(['get may ask', 'window'])
}, 120_000)

test('a program of the user that gives git their password stays, and Git Bash gets none with a window', () => {
  vi.stubEnv('SSH_ASKPASS', '/usr/bin/ksshaskpass')
  onTestFinished(() => void vi.unstubAllEnvs())
  const quiet = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  expect(gitAsksNobody(true)).toEqual(quiet)
  vi.stubEnv('SSH_ASKPASS', undefined)
  expect(gitAsksNobody(true)).toEqual({ ...quiet, SSH_ASKPASS: 'false' })
  expect(gitAsksNobody(false)).toEqual(quiet)
})

// Claude Code runs commands in Git Bash, which as a login shell names the program of Git for Windows with a window.
test.runIf(windows)(
  'a login shell of Git Bash asks nobody either',
  async () => {
    const { folder, line, told } = await signIn({ askpass: false })
    // Like C:/Program Files/Git/mingw64/libexec/git-core.
    const core = execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim()
    const bash = join(core, '..', '..', '..', 'bin', 'bash.exe')
    const agent = new AgentProcess([bash, '-lc', `echo "asks [$SSH_ASKPASS]"; ${line}`], {
      cwd: folder,
      env: cleanEnv(envOf({ readOnly: false })),
    })
    const said: string[] = []
    for await (const text of agent.lines) said.push(text)
    await agent.finish()
    expect(said.join('\n')).toContain('asks [false]')
    expect(agent.stderr).toContain('terminal prompts disabled')
    expect(told()).toEqual(['get never'])
  },
  120_000,
)
