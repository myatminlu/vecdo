// Behaves like the parts of the Antigravity CLI that the engine uses, as seen with version 1.5.24. The message decides
// what happens, and FAKE_LOGIN whether somebody is signed in.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { callHub, hubTools, skillsIn } from './agent-tools.mjs'

const args = process.argv.slice(2)
const signedIn = process.env.FAKE_LOGIN !== 'signed out'
const fail = (text) => {
  console.error(text)
  process.exit(1)
}

if (args[0] === 'models') {
  if (!signedIn) fail('Error: Please sign in to view available models. Launch the CLI without arguments to sign in.')
  console.log('gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)')
  process.exit(0)
}
if (args[0] === 'usage') {
  if (!signedIn) fail('Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.')
  const bucket = (window, remaining_fraction, more) => ({
    ...{ window, remaining_fraction, reset_time: '2099-01-01T00:00:00Z', ...more },
  })
  const groups = [
    { name: 'Gemini Models', buckets: [bucket('weekly', 0.25), bucket('5h', 1)] },
    { name: 'Claude and GPT models', buckets: [bucket('weekly', 0), bucket('5h', 1, { disabled: true })] },
  ]
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups } } }))
  process.exit(0)
}

const folder = args[args.indexOf('--gemini-dir') + 1]
const settings = JSON.parse(args[args.indexOf('--settings') + 1])
const say = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
const update = (sessionId, sessionUpdate, more) =>
  say({ method: 'session/update', params: { sessionId, update: { sessionUpdate, ...more } } })
const file = (id) => join(folder, 'antigravity-cli/conversations', `${id}.db`)
const asked = new Map()
let asks = 0
const askUs = (method, params) =>
  new Promise((resolve) => {
    const id = ++asks
    asked.set(id, resolve)
    say({ id, method, params })
  })
let model
let endPrompt

/** Like the real one, the result of a prompt comes when the agent has ended. */
async function work(sessionId, request) {
  const text = (words) => update(sessionId, 'agent_message_chunk', { content: { type: 'text', text: words } })
  const tool = (toolCallId, status, more) => update(sessionId, 'tool_call_update', { toolCallId, status, ...more })
  update(sessionId, 'usage_update', { used: 0, size: 1048576 })
  if (request === 'question') {
    const toolCallId = 'q'
    update(sessionId, 'tool_call', { toolCallId, name: 'ask_question', kind: 'other', title: 'Run ask_question' })
    const choice = (words) => words.map((title, n) => ({ const: String(n + 1), title }))
    const properties = {
      q1: { type: 'string', title: 'Which currency?', oneOf: choice(['USD', 'EUR']) },
      q1_other: { type: 'string', title: 'Other' },
      q2: { type: 'array', title: 'Which days?', items: { anyOf: choice(['Mon', 'Tue', 'Wed']) } },
      q2_other: { type: 'string', title: 'Other' },
      q3: { type: 'string', title: 'Which size?', oneOf: choice(['S', 'L']) },
      q3_other: { type: 'string', title: 'Other' },
    }
    const { content } = await askUs('elicitation/create', { sessionId, mode: 'form', requestedSchema: { properties } })
    tool(toolCallId, 'completed')
    text(JSON.stringify(content))
  } else if (request.startsWith('run ')) {
    // "run <command> — <what it does>", which it says in the title, or else the command again.
    const [CommandLine, about] = request.slice(4).split(' — ')
    const toolCall = {
      toolCallId: 'c',
      name: 'run_command',
      args: { CommandLine },
      kind: 'execute',
      title: about ?? CommandLine,
    }
    update(sessionId, 'tool_call', { ...toolCall, status: 'in_progress' })
    const options = [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ]
    const { outcome } = await askUs('session/request_permission', { sessionId, toolCall, options })
    const isAllowed = outcome.optionId === 'allow'
    tool('c', isAllowed ? 'completed' : 'failed')
    if (isAllowed) text('it ran') // after a refusal it ends without a word
  } else if (request === 'limit') {
    text('\n⚠ Individual quota reached. Resets in 126h59m49s.\n')
  } else if (request === 'warn') {
    text('\n⚠ This is dangerous.\n')
    text('But it is done.')
  } else if (request === 'wait') {
    text('waiting')
    return new Promise((resolve) => (endPrompt = () => resolve('cancelled')))
  } else if (request.startsWith('write ')) {
    writeFileSync(join(process.cwd(), request.slice(6)), 'written\n')
    text('wrote')
  } else if (request.startsWith('hubtool ')) {
    // "hubtool <name> <arguments>": uses any tool of the hub, like ask_user, and says what it answered.
    const [, name = '', json = '{}'] = /^hubtool (\S+)\s*(.*)$/s.exec(request) ?? []
    const config = join(folder, 'config/mcp_config.json')
    const hub = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')).mcpServers.vecdo : null
    text(hub ? await callHub(hub.url, hub.headers, name, JSON.parse(json)) : 'no hub')
  } else if (request === 'hub') {
    const config = join(folder, 'config/mcp_config.json')
    const servers = existsSync(config) ? Object.entries(JSON.parse(readFileSync(config, 'utf8')).mcpServers) : []
    const answers = await Promise.all(
      servers.map(async ([name, { url, headers }]) => `${name}: ${await hubTools(url, headers)}`),
    )
    text(answers.join('\n') || 'no servers')
  } else if (request === 'skills') {
    const config = join(folder, 'config/skills.json')
    const entries = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')).entries.map(({ path }) => path) : []
    text(skillsIn([join(process.cwd(), '.agents/skills'), join(folder, 'config/skills'), ...entries]) || 'no skills')
  } else if (request === 'settings')
    text(JSON.stringify({ settings, model, rules: readFileSync(join(folder, 'GEMINI.md'), 'utf8') }))
  else if (request === 'environment')
    text(
      Object.keys(process.env)
        .filter((name) => /^(GEMINI|AGY|OPENAI)/.test(name))
        .join(),
    )
  else {
    appendFileSync(file(sessionId), `${request}\n`)
    text(readFileSync(file(sessionId), 'utf8').trim().split('\n').join('|'))
  }
  return 'end_turn'
}

const methods = {
  initialize: () => ({ protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server' } }),
  'session/new': () => {
    if (!signedIn) throw { code: -32000, message: 'Authentication required' }
    const sessionId = randomUUID()
    mkdirSync(dirname(file(sessionId)), { recursive: true })
    appendFileSync(file(sessionId), '')
    update(sessionId, 'available_commands_update', { availableCommands: [] })
    return { sessionId }
  },
  'session/resume': ({ sessionId }) => {
    if (!existsSync(file(sessionId))) throw { code: -32002, message: `Session not found: ${sessionId}` }
    return {}
  },
  'session/set_model': ({ modelId }) => {
    if (modelId === 'unknown') throw { code: -32602, message: 'Unknown model: unknown' }
    model = modelId
    return {}
  },
  'session/prompt': async ({ sessionId, prompt }) => ({ stopReason: await work(sessionId, prompt[0].text) }),
  'session/cancel': () => endPrompt?.(),
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result, error } = JSON.parse(line)
  if (!method) asked.get(id)(result ?? { error })
  else {
    Promise.resolve()
      .then(() => methods[method](params))
      .then(
        (answer) => id !== undefined && say({ id, result: answer }),
        ({ code = -32603, message }) => say({ id, error: { code, message } }),
      )
  }
}
