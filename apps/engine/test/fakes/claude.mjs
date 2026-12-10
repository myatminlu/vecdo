// Behaves like the parts of the Claude CLI that the engine uses. The message and the name of the login folder decide
// what happens.
import { execSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { callHub, hubTools, skillsIn } from './agent-tools.mjs'

const home = process.env.CLAUDE_CONFIG_DIR
const args = process.argv.slice(2)
const say = (message) => console.log(JSON.stringify(message))
const limited = home.endsWith('-limited')
const signedIn = !home.endsWith('-signed-out') || existsSync(join(home, 'signed-in'))

// The servers of the settings of the login, and its own sign-ins to them, in files of its folder.
const listed = (file) => (existsSync(join(home, file)) ? readFileSync(join(home, file), 'utf8').split('\n') : [])
if (args[0] === 'mcp' && args[1] === 'get') process.exit(listed('mcp-added').includes(args[2]) ? 0 : 1)
if (args[0] === 'mcp' && args[1] === 'add') {
  appendFileSync(join(home, 'mcp-added'), `${args.at(-2)}\n`)
  process.exit(0)
}
if (args[0] === 'mcp' && args[1] === 'login') {
  // Like the real one (2.1.340), which wants a terminal for it.
  if (!process.stdout.isTTY) {
    console.log(`Starting authentication for "${args[2]}"…`)
    console.log(
      `Couldn't complete authentication for "${args[2]}": this isn't an interactive terminal. Re-run in one — e.g. \`ssh -t\` — and paste the redirect URL when prompted.`,
    )
    process.exit(1)
  }
  console.log('Opening browser to sign in…')
  if (!home.includes('changed-their-mind')) appendFileSync(join(home, 'mcp-signed-in'), `${args[2]}\n`)
  process.exit(0)
}

if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Opening browser to sign in…')
  if (!home.includes('changed-their-mind')) writeFileSync(join(home, 'signed-in'), '')
  process.exit(0)
}

// An API key comes from a command in the settings, and goes to the base URL of the settings. The cost belongs to the
// conversation, also in the next process.
const settings = JSON.parse(args.includes('--settings') ? args[args.indexOf('--settings') + 1] : '{}')
const key = settings.apiKeyHelper && execSync(settings.apiKeyHelper).toString().trim()
// For the tests, which try it during and after the turn. Not that of a check of the account, which has no model.
if (key && args.includes('--model')) writeFileSync(join(home, 'key-of-turn'), key)

/** What the model used in this process, as the real one counts it and says in "get_usage". */
const modelTokens = { input: 0, output: 0 }

/** Asks the model through the base URL with the key, like the real one with an API key. The status of the answer. */
async function askModel() {
  const base = settings.env?.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'
  const body = { model: option('--model'), max_tokens: 1, stream: true, messages: [{ role: 'user', content: 'hi' }] }
  const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }
  const response = await fetch(`${base}/v1/messages?beta=true`, { method: 'POST', headers, body: JSON.stringify(body) })
  const used = { input: 0, output: 0 }
  for (const line of (await response.text()).split('\n')) {
    if (!line.startsWith('data:')) continue
    const data = JSON.parse(line.slice(5))
    const usage =
      data.type === 'message_start' ? data.message?.usage : data.type === 'message_delta' ? data.usage : null
    used.input = usage?.input_tokens ?? used.input
    used.output = usage?.output_tokens ?? used.output
  }
  if (response.status === 200) {
    modelTokens.input += used.input
    modelTokens.output += used.output
  }
  return response.status
}
const bill = () => (existsSync(`${transcript}.cost`) ? Number(readFileSync(`${transcript}.cost`, 'utf8')) : 0)

// Who is signed in: someone else after a sign-in in the terminal, when the folder says so.
const email = existsSync(join(home, 'email')) ? readFileSync(join(home, 'email'), 'utf8').trim() : 'someone@example.com'

const answers = {
  initialize: () => ({
    account: key
      ? { tokenSource: 'apiKeyHelper' }
      : signedIn
        ? { email, subscriptionType: 'Claude Max' }
        : { tokenSource: 'none' },
    models: [
      { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' },
      {
        value: 'opus',
        resolvedModel: 'claude-opus-5-5',
        displayName: 'Opus 5.5',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
      },
      { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
    ],
  }),
  // Ultracode is on for the login unless its folder says otherwise, like with an older CLI.
  get_settings: () => ({
    applied: { model: 'claude-opus-5-5', ultracodeAvailable: !home.endsWith('-no-ultracode') },
  }),
  // The servers of --mcp-config: connected when the login has signed in to them, else wanting a sign-in.
  mcp_status: () => ({ mcpServers: mcpServers() }),
  // Connects again: the next status reads the sign-ins of the folder again.
  mcp_reconnect: () => ({}),
  get_usage: () => {
    // Outside the data guard the CLI can save a renewed login, unless the login is gone.
    if (!existsSync(join(home, 'stays-expired'))) rmSync(join(home, 'token-expired'), { force: true })
    const percent = limited ? 100 : Number(/-(\d+)$/.exec(home)?.[1] ?? 0)
    const limit = { kind: 'weekly_all', group: 'weekly', percent, resets_at: '2099-01-01T00:00:00+00:00', scope: null }
    const { input: inputTokens, output: outputTokens } = modelTokens
    const used = { inputTokens, outputTokens, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }
    const model_usage = key ? { model_usage: { 'claude-opus-5-5': used } } : {}
    return {
      session: { total_cost_usd: bill(), ...model_usage },
      rate_limits: signedIn && !key ? { limits: [limit] } : null,
    }
  },
}

const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
function mcpServers() {
  const { mcpServers: servers = {} } = JSON.parse(option('--mcp-config') ?? '{}')
  return Object.keys(servers).map((name) => ({
    name,
    status: name === 'vecdo' || listed('mcp-signed-in').includes(name) ? 'connected' : 'needs-auth',
  }))
}
const session = option('--resume') ?? option('--session-id')
const transcript = join(home, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${session}.jsonl`)
if (option('--resume') && !existsSync(transcript)) {
  console.error(`No conversation found with session ID: ${session}`)
  process.exit(1)
}
if (option('--session-id') && existsSync(transcript)) {
  console.error(`Session ID ${session} is already in use`)
  process.exit(1)
}

/** The message that is answered now. */
let current = null
/** A command of "job" that runs in the background. It ends with the process. */
let job = null
// A command of the last process that still ran in the background when it ended. Like the real one (2.1.339), the next
// process reports it as stopped, in a round of its own without a model, and queues the message for the round after.
const left = `${transcript}.background`
let unfinished = option('--resume') && existsSync(left) ? readFileSync(left, 'utf8') : null
const end = (result, is_error = false) => {
  lifecycle(current, 'completed')
  current = null
  // The tokens of this round, and the cost of the whole conversation, like the real one.
  const usage = { input_tokens: 2, cache_read_input_tokens: 300, cache_creation_input_tokens: 40, output_tokens: 7 }
  // Like the real one (2.1.340), whose result does not start with its type.
  say({
    duration_api_ms: 1,
    type: 'result',
    subtype: 'success',
    is_error,
    result,
    session_id: session,
    total_cost_usd: bill(),
    usage,
    // What the model used in this process, as the real one says it at the end of a round.
    modelUsage: {
      'claude-opus-5-5': {
        ...{ inputTokens: modelTokens.input, outputTokens: modelTokens.output },
        ...{ cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
      },
    },
  })
}
const text = (value) => {
  say({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'content_block_start', content_block: { type: 'text', text: '' } },
  })
  say({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: value } },
  })
}

/**
 * Like the real one (2.1.340): it registers itself with the server, listens for the browser on this computer, and gives
 * the page to its app, which opens it. Here the page and the way back are one: opening it signs the login in, unless the
 * user changes their mind. A server whose name says so refuses Claude Code.
 */
async function authenticate(name) {
  if (name.includes('refuses')) {
    return { subtype: 'error', error: `The authorization server of ${name} does not let Claude Code register` }
  }
  const callback = createServer((_request, response) => {
    if (!home.includes('changed-their-mind')) appendFileSync(join(home, 'mcp-signed-in'), `${name}\n`)
    response.end('Authentication successful. You can close this window.')
    callback.close()
  })
  await new Promise((resolve) => callback.listen(0, '127.0.0.1', resolve))
  const { port } = callback.address()
  const authUrl = `http://127.0.0.1:${port}/authorize?server=${name}`
  return {
    subtype: 'success',
    response: {
      authUrl,
      requiresUserAction: true,
      callbackExpected: true,
      redirectScheme: 'localhost',
      callbackPort: port,
    },
  }
}

const asked = new Map()
const askUs = (tool_name, input) =>
  new Promise((resolve) => {
    const request_id = `r${asked.size}`
    asked.set(request_id, resolve)
    say({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name, input } })
  })

/** Every step is one answer of the model, and all but the last one use a tool. */
async function spend(usd, steps) {
  for (let step = 1; step <= steps; step++) {
    writeFileSync(`${transcript}.cost`, String(bill() + usd))
    text(`step ${step} `)
    if (step < steps) say({ type: 'user', parent_tool_use_id: null, message: { content: [] } })
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  end('ok')
}

// Like the real one: a message with an id is queued, and its fate reported. One that comes while it works is taken in
// at the next step, and one that comes during the last step gets a round of its own after the result.
let working = false
const queue = []
function lifecycle(message, state) {
  if (message?.uuid) say({ type: 'command_lifecycle', command_uuid: message.uuid, state, session_id: session })
}

/** "steps 3": three steps of the model, each taking a moment. */
async function steps(count) {
  working = true
  const taken = []
  for (let step = 1; step <= count; step++) {
    text(`step ${step} `)
    say({ type: 'user', parent_tool_use_id: null, message: { content: [] } })
    await new Promise((resolve) => setTimeout(resolve, 500))
    if (step === count) break
    for (const message of queue.splice(0)) {
      taken.push(message)
      lifecycle(message, 'started')
      text(`heard ${message.message.content} `)
    }
  }
  for (const message of taken) lifecycle(message, 'completed')
  end('ok')
  working = false
  for (const message of queue.splice(0)) {
    current = message
    lifecycle(message, 'started')
    text(`late ${message.message.content}`)
    end('ok')
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'user' && unfinished !== null) {
    say({
      type: 'system',
      subtype: 'task_notification',
      status: 'stopped',
      reason: 'unfinished_at_resume',
      summary: unfinished,
    })
    lifecycle(message, 'queued')
    say({ type: 'system', subtype: 'init', session_id: session, model: option('--model'), mcp_servers: mcpServers() })
    say({
      duration_api_ms: 0,
      type: 'result',
      subtype: 'success',
      is_error: false,
      num_turns: 0,
      session_id: session,
      total_cost_usd: bill(),
    })
    rmSync(left)
    unfinished = null
  } else if (message.type === 'user') lifecycle(message, 'queued')
  if (message.type === 'user' && working) {
    queue.push(message)
    continue
  }
  if (message.type === 'control_response') {
    asked.get(message.response.request_id)(message.response.response)
    continue
  }
  if (message.type === 'control_request') {
    const { subtype } = message.request
    if (subtype === 'interrupt') {
      end('interrupted', true)
      process.exit(0)
    } else if (subtype === 'mcp_authenticate') {
      void authenticate(message.request.serverName).then((answer) =>
        say({ type: 'control_response', response: { request_id: message.request_id, ...answer } }),
      )
    } else say({ type: 'control_response', response: { request_id: message.request_id, response: answers[subtype]() } })
    continue
  }
  const content = message.message.content
  // Pictures come as blocks before the words.
  const request = Array.isArray(content) ? (content.find((block) => block.type === 'text')?.text ?? '') : content
  const pictures = Array.isArray(content) ? content.filter((block) => block.type === 'image') : []
  current = message
  lifecycle(message, 'started')
  appendFileSync(transcript, '') // the real one keeps every message
  if (key && (await askModel()) === 401) {
    // Like the real one with a key that the API does not take: it tries again, and the engine ends it.
    say({ type: 'system', subtype: 'api_retry', attempt: 3, error_status: 401, error: 'authentication_failed' })
    continue
  }
  if (existsSync(join(home, 'token-expired'))) {
    // In the data guard, as seen with Claude Code 2.1.337.
    const why = "Failed to refresh OAuth token: can't save to the Keychain. If locked, run `security unlock-keychain`."
    const content = [{ type: 'text', text: why }]
    say({ type: 'assistant', parent_tool_use_id: null, error: 'invalid_request', message: { content } })
    end(why, true)
    continue
  }
  say({ type: 'system', subtype: 'init', session_id: session, model: option('--model'), mcp_servers: mcpServers() })
  if (request.startsWith('ask ')) {
    // "ask <question> | <option> | <option>", like a question of the model with its own options.
    const [question = '', ...labels] = request
      .slice(4)
      .split('|')
      .map((part) => part.trim())
    const questions = [{ question, header: 'Question', options: labels.map((label) => ({ label })) }]
    askUs('AskUserQuestion', { questions }).then(({ updatedInput }) => {
      text(JSON.stringify(updatedInput.answers))
      end('ok')
    })
  } else if (request === 'question') {
    const options = [{ label: 'USD', description: 'Dollars' }, { label: 'EUR' }]
    const questions = [
      { question: 'Which currency?', header: 'Currency', options },
      { question: 'Which days?', options: [{ label: 'Mon' }, { label: 'Tue' }], multiSelect: true },
    ]
    askUs('AskUserQuestion', { questions }).then(({ updatedInput }) => {
      text(JSON.stringify(updatedInput.answers))
      end('ok')
    })
  } else if (request.startsWith('run ')) {
    // "run <command> — <what it does>", like the description that Claude Code gives its commands.
    const [command, description] = request.slice(4).split(' — ')
    askUs('Bash', { command, ...(description ? { description } : {}) }).then(({ behavior, message: reason }) => {
      text(behavior === 'allow' ? 'it ran' : reason)
      end('ok')
    })
  } else if (request === 'servers') {
    // The servers of --mcp-config, and the tools it asks about first.
    const config = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}')
    const servers = Object.entries(config.mcpServers).map(([name, { url }]) => `${name} ${url}`)
    text(`${servers.join(', ')}; asks: ${(settings.permissions?.ask ?? []).join(',')}`)
    end('ok')
  } else if (request.startsWith('mcptool ')) {
    // Like the real one with an "ask" rule: a tool of a server of its own asks before it runs.
    const [, tool, ...input] = request.split(' ')
    const ask = settings.permissions?.ask ?? []
    if (!ask.some((rule) => tool === rule || tool.startsWith(`${rule}__`))) {
      text('it used it')
      end('ok')
    } else {
      askUs(tool, { input: input.join(' ') }).then(({ behavior, message: reason }) => {
        text(behavior === 'allow' ? 'it used it' : reason)
        end('ok')
      })
    }
  } else if (request.startsWith('spend ')) {
    const [, usd, steps] = request.split(' ').map(Number)
    spend(usd, steps)
  } else if (request.startsWith('pictures')) {
    text(`pictures: ${pictures.map((block) => `${block.source.media_type} ${block.source.data.length}`).join(', ')}`)
    end('ok')
  } else if (request.startsWith('steps after misuse ')) {
    // Works on once the test has used the key of the turn itself, and says what it used after each step.
    const count = Number(request.slice('steps after misuse '.length))
    working = true
    void (async () => {
      while (!existsSync(join(home, 'misused'))) await new Promise((resolve) => setTimeout(resolve, 50))
      await steps(count)
    })()
  } else if (request.startsWith('steps ')) {
    steps(Number(request.slice(6)))
  } else if (request === 'jobs told') {
    // Whether the agent was told that Vecdo waits for its jobs in the background.
    text(option('--append-system-prompt')?.includes('# Long work and watching') ? 'told' : 'not told')
    end('ok')
  } else if (request.startsWith('signin ') || /figma\.com\/design\//.test(request)) {
    // "signin <server>", or a link to a Figma file: asks for the sign-in of its login with sign_in of the hub, and goes
    // on reading, like the real one, which answers questions of Vecdo while a tool runs.
    const hub = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}').mcpServers.vecdo
    const headers = Object.fromEntries(
      Object.entries(hub?.headers ?? {}).map(([key, value]) => [
        key,
        value.replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] ?? ''),
      ]),
    )
    working = true
    const server = request.startsWith('signin ') ? request.slice(7).trim() : 'figma'
    void callHub(hub.url, headers, 'sign_in', { server }).then((said) => {
      working = false
      text(said)
      end('ok')
    })
  } else if (request === 'keychain') {
    // Like a CLI that tries to save a sign-in in the data guard, which keeps the keychain closed.
    console.error('security: SecKeychainItemCreateFromContent (<default>): A default keychain could not be found.')
    setTimeout(() => {
      text('it could not save the sign-in')
      end('ok')
    }, 100)
  } else if (request === 'disallowed') {
    text(option('--disallowedTools') ?? 'none')
    end('ok')
  } else if (request === 'instructions') {
    text(option('--append-system-prompt') ?? 'none')
    end('ok')
  } else if (request === 'effort') {
    text(`${option('--effort') ?? 'none'}${settings.ultracode ? ' with ultracode' : ''}`)
    end('ok')
  } else if (request.startsWith('write ')) {
    writeFileSync(join(process.cwd(), request.slice(6)), 'written\n')
    text('wrote')
    end('ok')
  } else if (request.startsWith('uses ') || existsSync(join(home, 'uses.json'))) {
    // "uses <file>": uses the tools that the file lists as JSON, like [{"name": "Read", "input": {"file_path": "a.ts"}}],
    // one after the other, and then says what the file's "said" is. With uses.json in the folder of the login, any
    // message does that, so that pictures of the app show words of a person.
    const file = request.startsWith('uses ') ? request.slice(5) : join(home, 'uses.json')
    const { tools, said = 'done' } = JSON.parse(readFileSync(file, 'utf8'))
    tools.forEach(({ name, input, failed = false }, n) => {
      const id = `use-${n}`
      say({
        type: 'assistant',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_use', id, name, input }] },
      })
      say({
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed }] },
      })
    })
    text(said)
    end('ok')
  } else if (request.startsWith('answer ')) {
    // "answer <file>": answers with the words of the file as they are, like Markdown with tables.
    text(readFileSync(request.slice(7).trim(), 'utf8'))
    end('ok')
  } else if (request.startsWith('showfile ')) {
    // "showfile <path> | <title>": shows a file it made with show_file of the hub, like a screenshot of the app.
    const [path = '', title = ''] = request
      .slice(9)
      .split('|')
      .map((part) => part.trim())
    const config = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}')
    const hub = config.mcpServers.vecdo
    const headers = Object.fromEntries(
      Object.entries(hub?.headers ?? {}).map(([key, value]) => [
        key,
        value.replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] ?? ''),
      ]),
    )
    text(hub ? await callHub(hub.url, headers, 'show_file', { path, title }) : 'no hub')
    end('ok')
  } else if (request.startsWith('show ')) {
    // "show <file>": shows the HTML page in the file with show_artifact of the hub, like an agent that draws a screen.
    const html = readFileSync(request.slice(5).trim(), 'utf8')
    const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? 'Page'
    const config = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}')
    const hub = config.mcpServers.vecdo
    const headers = Object.fromEntries(
      Object.entries(hub?.headers ?? {}).map(([key, value]) => [
        key,
        value.replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] ?? ''),
      ]),
    )
    text(hub ? await callHub(hub.url, headers, 'show_artifact', { title, html }) : 'no hub')
    end('ok')
  } else if (request === 'hub') {
    // Like the real one: only the servers of --mcp-config, with ${VARIABLES} from the environment.
    const config = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}')
    const servers = Object.entries(config.mcpServers)
    const answers = await Promise.all(
      servers.map(async ([name, { url, headers = {} }]) => {
        const real = Object.fromEntries(
          Object.entries(headers).map(([key, value]) => [
            key,
            value.replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] ?? ''),
          ]),
        )
        return `${name}: ${await hubTools(url, real)}`
      }),
    )
    text(answers.join('\n') || 'no servers')
    end('ok')
  } else if (request === 'skills') {
    // With only the project settings: .claude/skills of the project and of every --add-dir folder.
    const added = args.flatMap((arg, n) => (args[n - 1] === '--add-dir' ? [arg] : []))
    text(skillsIn([process.cwd(), ...added].map((folder) => join(folder, '.claude/skills'))) || 'no skills')
    end('ok')
  } else if (request === 'environment') {
    const names = Object.keys(process.env).filter((name) => /CLAUDE|ANTHROPIC|OPENAI|CODEX|VECDO/.test(name))
    // Whether a real key of Anthropic is anywhere in it.
    const keys = Object.values(process.env).some((value) => value?.includes('sk-ant-'))
    text(JSON.stringify({ names, keys }))
    end('ok')
  } else if (request === 'wait') {
    text('waiting')
  } else if (request.startsWith('job ')) {
    // "job <ms> <what>": ends its answer while a command of its own runs in the background, like a render. Like the real
    // one, it wakes the agent in another round when the command ends, as long as nothing has ended the process.
    const [, ms, ...what] = request.split(' ')
    const task = { task_id: 'b1', task_type: 'local_bash', description: what.join(' '), start_time: Date.now() }
    say({ type: 'system', subtype: 'task_started', ...task, is_backgrounded: true })
    say({ type: 'system', subtype: 'background_tasks_changed', tasks: [task] })
    text('it runs in the background')
    end('ok')
    job = setTimeout(() => {
      say({
        type: 'system',
        subtype: 'task_notification',
        task_id: 'b1',
        status: 'completed',
        summary: task.description,
      })
      say({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })
      say({ type: 'system', subtype: 'init', session_id: session, model: option('--model'), mcp_servers: mcpServers() })
      text(' and it has ended')
      end('ok')
    }, Number(ms))
  } else if (request.startsWith('background ')) {
    // "background <what>": leaves a command running in the background at the end of its answer, like a long render.
    writeFileSync(left, request.slice(11))
    appendFileSync(transcript, `${request}\n`)
    text('it runs in the background')
    end('ok')
  } else if (request.startsWith('hang ')) {
    // Started a command, and does not react to anything any more.
    const child = spawn('sleep', ['1000'], { stdio: 'ignore' })
    writeFileSync(request.slice(5), String(child.pid))
    process.on('SIGTERM', () => {})
    for await (const _ of createInterface({ input: process.stdin }));
    await new Promise((resolve) => setTimeout(resolve, 1_000_000))
  } else if (request === 'limit' || limited || request === 'half the work') {
    if (request === 'half the work') {
      appendFileSync(transcript, 'half done\n')
      text('half done')
    }
    say({
      type: 'assistant',
      parent_tool_use_id: null,
      error: 'rate_limit',
      message: { content: [{ type: 'text', text: 'You have hit your weekly limit' }] },
    })
    end('You have hit your weekly limit', true)
  } else {
    appendFileSync(transcript, `${request}\n`)
    text(readFileSync(transcript, 'utf8').trim().split('\n').join('|'))
    end('ok')
  }
}
clearTimeout(job)
