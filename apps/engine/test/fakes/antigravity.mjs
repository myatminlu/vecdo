// Behaves like the parts of the Antigravity CLI that the engine uses, as seen with version 1.5.29. The message decides
// what happens, and FAKE_LOGIN whether somebody is signed in. With AGY_CLI_FORCE_FILE_TOKEN_STORAGE, as on Windows,
// only the login file in its app data folder signs it in, which its `login` writes after the callback of the browser.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { askedFor, callHub, hubTools, skillsIn } from './agent-tools.mjs'

const all = process.argv.slice(2)
/** The value of a flag, as `--name=value` or `--name value`. */
const flag = (...names) => {
  for (const [n, arg] of all.entries()) {
    for (const name of names) {
      if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1)
      if (arg === name) return all[n + 1]
    }
  }
  return undefined
}
// The command comes after the flags of the whole CLI, like `agy --settings {...} --app_data_dir=x acp`.
const args = all.slice(all.findIndex((arg, n) => !arg.startsWith('--') && all[n - 1] !== '--settings'))
const folder = flag('--gemini-dir', '--gemini_dir')
const appDataDir = flag('--app_data_dir')
if (appDataDir && /^([a-zA-Z]:)?[\\/]/.test(appDataDir)) {
  console.error(`Failed to start: must not be absolute: ${appDataDir}`)
  process.exit(1)
}
const appData = folder ? resolve(folder, appDataDir ?? 'antigravity-cli') : null
const tokenFile = appData && join(appData, 'antigravity-oauth-token')
const fileStore = Boolean(process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE)
const signedIn =
  process.env.FAKE_LOGIN !== 'signed out' && (!fileStore || (tokenFile !== null && existsSync(tokenFile)))
const fail = (text) => {
  console.error(text)
  process.exit(1)
}

if (args[0] === 'login' && args.includes('--no-browser')) {
  // Like `agy login --no-browser`: Google's page shows a code, which the user pastes. FAKE_CODE_WORDS: what it says then.
  const redirect = encodeURIComponent('https://antigravity.google/oauth-callback')
  const url = `https://accounts.google.com/o/oauth2/auth?client_id=fake-client&redirect_uri=${redirect}&response_type=code&state=${randomUUID()}`
  console.log(`Open this URL in a browser to sign in with Google:\n\n  ${url}\n`)
  console.log('Paste the authorization code (or full callback URL) and press Enter: ')
  createInterface({ input: process.stdin }).once('line', (code) => {
    if (code !== 'a-code') fail(`Error: login failed: the code ${code} is not valid`)
    mkdirSync(appData, { recursive: true })
    writeFileSync(tokenFile, JSON.stringify({ fake: true }))
    console.log('Signed in.')
    process.exit(0)
  })
} else if (args[0] === 'login') {
  // Like `agy login`: a page of Google that comes back to it on this computer, with the code or why not.
  const state = randomUUID()
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/auth/callback' || url.searchParams.get('state') !== state) {
      response.writeHead(400).end('Invalid or missing state parameter.')
      return
    }
    const code = url.searchParams.get('code')
    if (code) {
      mkdirSync(appData, { recursive: true })
      writeFileSync(tokenFile, JSON.stringify({ fake: true }))
    }
    // It ends once the connection is over, so once the browser has read its answer. When the answer is only sent, the
    // browser may not have it yet: ended there, on Windows it now and then got a reset connection instead.
    request.socket.once('close', () => {
      if (!code) fail(process.env.FAKE_CANCEL_WORDS ?? 'Error: login cancelled: access_denied')
      console.log('Signed in.')
      process.exit(0)
    })
    response.setHeader('Connection', 'close')
    response.end(code ? 'Signed in' : 'Sign-in cancelled')
  })
  // FAKE_PAGE_DELAY_MS: like an agy that takes long to start, on a busy computer.
  const delay = Number(process.env.FAKE_PAGE_DELAY_MS ?? 0)
  server.listen(0, '127.0.0.1', () => setTimeout(showPage, delay))
  function showPage() {
    // FAKE_BACK_PORT: another port than its own, where nobody answers, like the one of a guard that lets nobody in.
    const port = process.env.FAKE_BACK_PORT ?? server.address().port
    const redirect = encodeURIComponent(`http://localhost:${port}/auth/callback`)
    const page = process.env.FAKE_LOGIN_PAGE ?? 'https://accounts.google.com/o/oauth2/auth'
    // A line of its log that names an address, which is not the page.
    console.error('W1211 12:00:00.000000 1 server.go:1] fetching https://daily-cloudcode-pa.googleapis.com/v1 failed')
    console.log('Opening your browser to sign in with Google...')
    console.log("If the browser doesn't open automatically, visit:\n")
    const url = `${page}?access_type=offline&client_id=fake-client&redirect_uri=${redirect}&response_type=code&state=${state}`
    const waiting = () => console.log('Waiting for sign-in to complete...')
    if (process.env.FAKE_PAGES === 'split') {
      // A line of its log in the middle of the line of the page, which comes in two pieces.
      process.stdout.write(`  ${url.slice(0, 40)}`)
      setTimeout(() => {
        console.error('W1211 12:00:01.000000 1 server.go:2] still starting')
        setTimeout(() => {
          process.stdout.write(`${url.slice(40)}\n\n`)
          waiting()
        }, 50)
      }, 50)
      return
    }
    console.log(`  ${url}\n`)
    if (process.env.FAKE_PAGES === 'two') console.log(`  ${url.replace('state=', 'state=other-')}\n`)
    waiting()
  }
} else if (args[0] === 'models') {
  if (!signedIn) fail('Error: Please sign in to view available models. Launch the CLI without arguments to sign in.')
  console.log('gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)')
  process.exit(0)
} else if (args[0] === 'usage') {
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
} else acp()

async function acp() {
  const settings = JSON.parse(flag('--settings'))
  const say = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
  const update = (sessionId, sessionUpdate, more) =>
    say({ method: 'session/update', params: { sessionId, update: { sessionUpdate, ...more } } })
  const file = (id) => join(appData, 'conversations', `${id}.db`)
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
  async function work(sessionId, said) {
    const request = askedFor(said)
    const text = (words) => update(sessionId, 'agent_message_chunk', { content: { type: 'text', text: words } })
    const tool = (toolCallId, status, more) => update(sessionId, 'tool_call_update', { toolCallId, status, ...more })
    // Like its protocol answers an error of its own: only with these two words, and what happened beside them.
    if (request.startsWith('refuse')) throw { message: 'Internal error', data: { details: request.slice(7) } }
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
      const { content } = await askUs('elicitation/create', {
        sessionId,
        mode: 'form',
        requestedSchema: { properties },
      })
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
    } else if (request === 'limit' || request.startsWith('limit: ')) {
      // "limit: <words>", because what agy says of a limit changes with its updates of itself.
      text(`\n⚠ ${request.slice(7) || 'Individual quota reached. Resets in 126h59m49s.'}\n`)
    } else if (request === 'warn') {
      text('\n⚠ This is dangerous.\n')
      text('But it is done.')
    } else if (request === 'nothing') {
      return 'end_turn'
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
      const patience = hub?.timeoutSeconds && hub.timeoutSeconds * 1_000
      text(hub ? await callHub(hub.url, hub.headers, name, JSON.parse(json), patience) : 'no hub')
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
          .join() || 'none',
      )
    else {
      appendFileSync(file(sessionId), `${said}\n`)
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
      if (!signedIn) throw { code: -32000, message: 'Authentication required' }
      if (!existsSync(file(sessionId))) throw { code: -32002, message: `Session not found: ${sessionId}` }
      // One that it cannot read, like of another version.
      if (readFileSync(file(sessionId), 'utf8') === 'broken')
        throw { code: -32603, message: 'cannot load conversation' }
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
          ({ code = -32603, message, data }) => say({ id, error: { code, message, data } }),
        )
    }
  }
}
