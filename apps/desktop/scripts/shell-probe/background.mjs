// A command that Claude Code runs in the background in the guard of Windows, with and without its own cmd.exe: whether it
// goes on, what is in its output, how its end is told, and whether one that does not end is gone with Claude. Never merged.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as whole } from 'node:path'
import { pathToFileURL } from 'node:url'
import { agents } from './model.mjs'

const load = (name) => import(pathToFileURL(join(whole('apps/engine'), 'src', name)).href)
const { windowsGuard, windowsGuardState } = await load('guard.ts')
const { windowsHelper } = await load('windows-helper.ts')
const old = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const root = join(homedir(), 'background')
mkdirSync(root, { recursive: true })
const helper = windowsHelper()
console.log(`guard: ${JSON.stringify(await windowsGuardState(helper))}`)
const guard = windowsGuard(helper, join(tmpdir(), 'probe-guard'))
const clean = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(github_.*|runner_.*|actions_.*)$/i.test(name)),
)
spawnSync(old, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://claude.ai/install.ps1 | iex'], {
  stdio: 'ignore',
})
const claude = join(homedir(), '.local', 'bin', 'claude.exe')
spawnSync(old, ['-NoProfile', '-Command', 'Get-NoSuchThing; Start-Sleep 25'], { stdio: 'ignore' })

// What the model asks for, one after the other. The third reads the output of the first where Claude said that it is.
const STEPS = [
  () => ({ command: "Start-Sleep 4; 'written' | Out-File bg.txt; node --version; exit 0", run_in_background: true }),
  () => ({ command: 'node -e "setInterval(() => console.log(\'server\'), 500)"', run_in_background: true }),
  (said) => ({
    command: `Start-Sleep 12; Get-Content bg.txt; ${[...said.matchAll(/[A-Z]:[^\s"]+?\.output/g)].map(([path]) => `'--'; Get-Content -TotalCount 2 '${path.replaceAll('\\\\', '\\')}'`).join('; ')}`,
  }),
]
function model(seen) {
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (data) => (text += data))
    request.on('end', () => {
      if (!/\/messages(\?|$)/.test(request.url)) return response.writeHead(404).end('{}')
      const body = JSON.parse(text || '{}')
      const all = (body.messages ?? []).flatMap(({ content }) => (Array.isArray(content) ? content : []))
      const results = all.filter(({ type }) => type === 'tool_result')
      seen.results = results.map(({ content, is_error }) => ({ error: is_error, said: JSON.stringify(content) }))
      for (const part of JSON.stringify(body.messages).matchAll(/<task-notification>.*?<\/task-notification>/g))
        seen.notes.add(part[0].replace(/\\n/g, ' ').slice(0, 500))
      const step = (body.tools ?? []).some(({ name }) => name === 'PowerShell') ? STEPS[results.length] : undefined
      const content = step
        ? { type: 'tool_use', id: `toolu_${results.length}`, name: 'PowerShell', input: {} }
        : { type: 'text', text: '' }
      const input = step && { description: 'Try', ...step(seen.results.map(({ said }) => said).join(' ')) }
      const delta = step
        ? { type: 'input_json_delta', partial_json: JSON.stringify(input) }
        : { type: 'text_delta', text: 'ready' }
      const usage = { input_tokens: 1, output_tokens: 1 }
      const message = { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], usage }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const data of [
        { type: 'message_start', message: { ...message, stop_reason: null, stop_sequence: null } },
        { type: 'content_block_start', index: 0, content_block: content },
        { type: 'content_block_delta', index: 0, delta },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: step ? 'tool_use' : 'end_turn', stop_sequence: null }, usage },
        { type: 'message_stop' },
      ])
        response.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`)
      response.end()
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}
const nodes = () =>
  spawnSync(
    old,
    [
      '-NoProfile',
      '-Command',
      "@(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*setInterval*' }).Count",
    ],
    { encoding: 'utf8' },
  ).stdout.trim()

for (const [title, extra] of [
  ['as it is', {}],
  ['without its cmd.exe', { CLAUDE_CODE_DISABLE_WINDOWS_SHELL_LAUNCHER: '1' }],
]) {
  const seen = { results: [], notes: new Set() }
  const server = await model(seen)
  const name = title.replaceAll(/\W/g, '')
  const home = join(root, `home-${name}`).replaceAll('\\', '/')
  const cwd = join(root, `task-${name}`)
  for (const folder of [join(home, 'claude'), cwd]) mkdirSync(folder, { recursive: true })
  const [agent] = agents(server.address().port, home, { claude, codex: claude })
  const [program, ...args] = guard(agent.command, [cwd, home, tmpdir()])
  const began = Date.now()
  let ended = null
  const child = spawn(program, args, {
    cwd,
    env: { ...clean, ...agent.env, ...extra },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.on('close', (code) => (ended = { code, ms: Date.now() - began }))
  while (!ended && Date.now() - began < 60_000 && seen.results.length < STEPS.length)
    await new Promise((resolve) => setTimeout(resolve, 200))
  await new Promise((resolve) => setTimeout(resolve, 5_000))
  const before = nodes()
  child.kill()
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  console.log(`\n${title}: ${ended ? `ended ${JSON.stringify(ended)}` : 'was stopped by us'}`)
  for (const { error, said } of seen.results) console.log(`   ${error ? 'FAILED' : 'ok    '} ${said.slice(0, 500)}`)
  for (const note of seen.notes) console.log(`   told: ${note}`)
  console.log(`   the server ran ${before} times before the stop, ${nodes()} after it`)
  server.close()
}
process.exit(0)
