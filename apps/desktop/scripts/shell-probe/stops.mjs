// What ends a command of the real Claude Code in the guard of Windows, with its own switch that leaves out its cmd.exe and
// as it is: one in the background, one over its time, one that Claude stops, and Stop in Vecdo. Started and ended by the
// code of Vecdo itself (AgentProcess), and after each the programs of the guard that are left. Never merged.
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join, resolve as whole } from 'node:path'
import { pathToFileURL } from 'node:url'
import { agents } from './model.mjs'

const load = (name) => import(pathToFileURL(join(whole('apps/engine'), 'src', name)).href)
const { windowsGuard, windowsGuardState } = await load('guard.ts')
const { windowsHelper } = await load('windows-helper.ts')
const { AgentProcess } = await load('agent-process.ts')
const old = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const root = join(homedir(), 'stops')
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
console.log(`Claude Code: ${spawnSync(claude, ['--version'], { encoding: 'utf8' }).stdout.trim()}`)
for (const shell of [old, 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'])
  spawnSync(shell, ['-NoProfile', '-Command', 'Get-NoSuchThing; Start-Sleep 16'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The shells, node and claude that run now, but those of this script and of the runner. */
function running() {
  const query =
    'Get-CimInstance Win32_Process | Where-Object { $_.Name -match \'^(node|cmd|powershell|pwsh|claude|vecdo-windows|conhost)\\.exe$\' } | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$($_.CommandLine)" }'
  const { stdout } = spawnSync(old, ['-NoProfile', '-Command', query], { encoding: 'utf8' })
  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, parent, name, ...words] = line.split('|')
      return { pid: Number(pid), parent: Number(parent), name, words: words.join('|') }
    })
    .filter(({ pid, parent, words }) => pid !== process.pid && !words.includes('Win32_Process') && parent !== undefined)
}
const baseline = new Set(running().map(({ pid }) => pid))
/** Of the commands alone: Claude, the helper and the consoles of both are told apart. */
function left() {
  const all = running().filter(({ pid }) => !baseline.has(pid))
  const commands = all.filter(({ name }) => /^(node|cmd|powershell|pwsh)/i.test(name))
  const others = all.filter(({ name }) => /^(claude|vecdo-windows)/i.test(name))
  const say = (list) => list.map(({ name }) => name.replace('.exe', '')).join(' ') || 'nothing'
  return `${say(commands)} (Claude and the helper: ${say(others)})`
}

const SERVER = `node -e "require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); let n = 0; setInterval(() => console.log('line ' + ++n), 300)"`
const outputs = (said) => [...said.matchAll(/[A-Z]:[^\s"]+?\.output/g)].map(([path]) => path.replaceAll('\\\\', '\\'))
const shell = (input) => () => ({ name: 'PowerShell', input: { description: 'Try', ...input } })

/** What the model asks for, one after the other, and what is done while it runs. */
const SCENES = {
  'in the background, ends with 3': {
    steps: [
      shell({ command: "'begun'; Start-Sleep 7; 'done'; exit 3", run_in_background: true }),
      (said) => shell({ command: `Start-Sleep 2; Get-Content '${outputs(said)[0]}'` })(),
      (said) => shell({ command: `Start-Sleep 9; Get-Content '${outputs(said)[0]}'` })(),
    ],
  },
  'in the background, ends well': {
    steps: [
      shell({ command: "Start-Sleep 2; 'fine'; node --version", run_in_background: true }),
      (said) => shell({ command: `Start-Sleep 7; Get-Content '${outputs(said)[0]}'` })(),
    ],
  },
  'over its time': { steps: [shell({ command: SERVER, timeout: 4_000 })] },
  'over its time, nothing goes to the background': {
    steps: [shell({ command: SERVER, timeout: 4_000 })],
    env: { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' },
  },
  'stopped by Claude': {
    steps: [
      shell({ command: SERVER, run_in_background: true }),
      shell({ command: 'Start-Sleep 3' }),
      (said) => ({ name: 'TaskStop', input: { task_id: /ID: (\w+)/.exec(said)?.[1] ?? 'none' } }),
    ],
  },
  'Stop in Vecdo': {
    steps: [shell({ command: SERVER, run_in_background: true }), shell({ command: SERVER, timeout: 60_000 })],
    stopAfter: 1,
  },
}

function model(steps, seen) {
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (data) => (text += data))
    request.on('end', () => {
      if (!/\/messages(\?|$)/.test(request.url)) return response.writeHead(404).end('{}')
      const body = JSON.parse(text || '{}')
      const all = (body.messages ?? []).flatMap(({ content }) => (Array.isArray(content) ? content : []))
      const results = all.filter(({ type }) => type === 'tool_result')
      const words = JSON.stringify(body.messages)
      for (const [note] of words.matchAll(/<task-notification>.*?<\/task-notification>/g))
        seen.notes.add(/<summary>.*?<\/summary>/.exec(note)?.[0] ?? note.slice(0, 300))
      const mine = (body.tools ?? []).some(({ name }) => name === 'PowerShell')
      if (mine)
        seen.results = results.map(({ content, is_error }) => ({ failed: is_error, said: JSON.stringify(content) }))
      const step = mine ? steps[results.length] : undefined
      if (step) seen.asked = results.length + 1
      const call = step?.(seen.results.map(({ said }) => said).join(' '))
      const content = call
        ? { type: 'tool_use', id: `toolu_${results.length}`, name: call.name, input: {} }
        : { type: 'text', text: '' }
      const delta = call
        ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) }
        : { type: 'text_delta', text: 'ready' }
      const usage = { input_tokens: 1, output_tokens: 1 }
      const message = { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], usage }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const data of [
        { type: 'message_start', message: { ...message, stop_reason: null, stop_sequence: null } },
        { type: 'content_block_start', index: 0, content_block: content },
        { type: 'content_block_delta', index: 0, delta },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage },
        { type: 'message_stop' },
      ])
        response.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`)
      response.end()
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

let count = 0
async function play(name, { steps, env = {}, stopAfter }, extra) {
  const seen = { results: [], notes: new Set(), asked: 0 }
  const server = await model(steps, seen)
  const home = join(root, `home-${++count}`).replaceAll('\\', '/')
  const cwd = join(root, `task-${count}`)
  for (const folder of [join(home, 'claude'), cwd]) mkdirSync(folder, { recursive: true })
  const [agent] = agents(server.address().port, home, { claude, codex: claude })
  const command = [agent.command[0], '-p', '--input-format', 'stream-json', ...agent.command.slice(3)]
  const began = Date.now()
  const at = () => `${((Date.now() - began) / 1_000).toFixed(1)} s`
  const cli = new AgentProcess(guard(command, [cwd, home, tmpdir()]), {
    cwd,
    env: { ...clean, ...agent.env, ENABLE_TOOL_SEARCH: 'false', ...env, ...extra },
  })
  let results = 0
  ;(async () => {
    for await (const line of cli.lines) if (line.includes('"type":"result"')) results += 1
  })()
  cli.send({
    type: 'user',
    message: { role: 'user', content: 'Try' },
    parent_tool_use_id: null,
    session_id: '',
  })
  const until = async (test, ms) => {
    for (const end = Date.now() + ms; Date.now() < end && !test(); ) await sleep(100)
    return test()
  }
  const lines = []
  if (stopAfter !== undefined) {
    await until(() => seen.asked > stopAfter, 40_000)
    await sleep(4_000)
    lines.push(`while both run: ${left()}`)
    const pressed = Date.now()
    cli.send({ type: 'control_request', request_id: 's', request: { subtype: 'interrupt', cancel_queued: true } })
    const ended = await until(() => results > 0, 5_000)
    lines.push(ended ? `the turn ended ${Date.now() - pressed} ms after Stop` : 'the turn did not end within 5 s')
    await sleep(1_500)
    lines.push(`before Vecdo ends Claude: ${left()}`)
  } else {
    const back = await until(() => results > 0, 60_000)
    lines.push(back ? `the turn ended at ${at()}` : 'the turn did not end within 60 s')
    await sleep(3_000)
    lines.push(`3 s later, Claude still there: ${left()}`)
  }
  cli.kill()
  await sleep(4_500)
  lines.push(`after Vecdo ended it: ${left()}`)
  server.close()
  console.log(`\n  ${name}`)
  for (const { failed, said } of seen.results) console.log(`     ${failed ? 'FAILED' : 'ok    '} ${said.slice(0, 260)}`)
  for (const note of seen.notes) console.log(`     told: ${note.slice(0, 260)}`)
  for (const line of lines) console.log(`     ${line}`)
}

for (const [title, extra] of [
  ['With the switch', { CLAUDE_CODE_DISABLE_WINDOWS_SHELL_LAUNCHER: '1' }],
  ['As it is', {}],
]) {
  console.log(`\n${title}`)
  for (const [name, scene] of Object.entries(SCENES)) await play(name, scene, extra)
}
process.exit(0)
