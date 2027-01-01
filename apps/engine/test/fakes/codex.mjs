// Behaves like the parts of the Codex CLI that the engine uses. The message and the name of the login folder decide
// what happens.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { askedFor, callHub, hubTools } from './agent-tools.mjs'
import { deviceSignIn, noteProgram } from './device-sign-in.mjs'
import { signIn, signOut } from './sign-in.mjs'

const home = process.env.CODEX_HOME
const settings = process.argv.flatMap((arg, n, all) => (all[n - 1] === '-c' ? [arg] : []))
const say = (message) => console.log(JSON.stringify(message))
const rollout = (id) => globSync(join(home, `sessions/*/*/*/rollout-*-${id}.jsonl`))[0]
let turn = 0
let isActive = false
const complete = (status, error = null) => {
  isActive = false
  say({ method: 'turn/completed', params: { turn: { id: `turn${turn}`, status, error } } })
}

const limited = home.endsWith('-limited')
// FAKE_SIGNED_OUT: also the folders that Vecdo made itself, whose names say nothing.
const signedOut = home.endsWith('-signed-out') || Boolean(process.env.FAKE_SIGNED_OUT)
const signedIn = !signedOut || existsSync(join(home, 'signed-in'))

if (process.argv[2] === 'login') {
  if (process.argv.includes('--help')) {
    // One from before it had codes does not know them.
    const codes = process.env.FAKE_OLD_CLI ? '' : '      --device-auth\n          \n\n'
    console.log(`Manage login\n\nUsage: codex login [OPTIONS] [COMMAND]\n\nOptions:\n${codes}  -h, --help`)
    process.exit(0)
  }
  const byCode = process.argv.includes('--device-auth')
  await noteProgram(home, byCode ? 'device' : 'browser')
  if (byCode) deviceSignIn(home)
  else signIn(home)
  await new Promise(() => {})
}
if (process.argv[2] === 'logout') signOut(home)
// The sign-in to a server it connects to itself, which keeps what it was given. Like the real one (0.174.0), it needs no
// terminal. A server whose name says so refuses it.
if (process.argv[2] === 'mcp' && process.argv[3] === 'login') {
  const name = process.argv.at(-1) ?? ''
  console.log(
    `Authorize \`${name}\` by opening this URL in your browser:\nhttps://mcp.figma.com/authorize?client=codex`,
  )
  if (name.includes('refuses')) {
    console.error(`Error: OAuth login failed for \`${name}\`: the authorization server refused the registration`)
    process.exit(1)
  }
  writeFileSync(join(home, 'mcp-login'), process.argv.slice(4).join(' '))
  console.log(`Successfully logged in to MCP server '${name}'.`)
  process.exit(0)
}
// The servers it is given with -c, and whether the login has signed in to each, like the real one says in its list.
if (process.argv[2] === 'mcp' && process.argv[3] === 'list') {
  const login = existsSync(join(home, 'mcp-login')) ? readFileSync(join(home, 'mcp-login'), 'utf8') : ''
  const servers = settings.flatMap((setting) => {
    const [, name, url] = /^mcp_servers\.([\w-]+)=\{url="([^"]+)"/.exec(setting) ?? []
    if (!name) return []
    const auth_status = login.endsWith(` ${name}`) ? 'o_auth' : 'not_logged_in'
    return [{ name, enabled: true, transport: { type: 'streamable_http', url }, auth_status }]
  })
  say(servers)
  process.exit(0)
}

/** What a thread has used so far: its tokens and what it would cost. */
const used = (threadId) => {
  const file = `${rollout(threadId)}.usage`
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { input: 0, cached: 0, output: 0, usd: 0 }
}

const asked = new Map()
const askUs = (method, params, then) => {
  asked.set('q1', then)
  say({ id: 'q1', method, params })
}
const steered = []
let onSteer
let endsBeforeStop = false

const methods = {
  'turn/steer': ({ input }) => {
    if (!isActive) throw new Error('no active turn to steer')
    steered.push(input[0].text)
    onSteer?.()
    return {}
  },
  'model/list': () => ({
    data: [
      {
        ...{ model: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', isDefault: true, defaultReasoningEffort: 'medium' },
        supportedReasoningEfforts: ['low', 'medium', 'xhigh'].map((reasoningEffort) => ({ reasoningEffort })),
      },
    ],
  }),
  'account/rateLimits/read': () => ({
    rateLimits: {
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 4_000_000_000 },
      secondary: { usedPercent: limited ? 100 : 55, windowDurationMins: 10_080, resetsAt: 4_000_000_000 },
    },
  }),
  initialize: () => ({}),
  'account/read': () => ({
    account: signedIn ? { type: 'chatgpt', email: 'someone@example.com', planType: 'plus' } : null,
  }),
  'thread/start': () => {
    const id = randomUUID()
    const folder = join(home, 'sessions/2026/01/02')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `rollout-2026-01-02T03-04-05-${id}.jsonl`), '')
    return { thread: { id } }
  },
  // The threads the test has written, a page at a time like the real one.
  'thread/list': ({ limit = 25, cursor, sourceKinds }) => {
    const file = join(home, 'threads.json')
    // Like the real one: without kinds it leaves out "codex exec".
    const kinds = sourceKinds ?? ['cli', 'vscode']
    // A version that does not know all the kinds of today.
    if (sourceKinds && existsSync(join(home, 'older-version'))) throw new Error('Invalid request: unknown variant')
    const all = (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []).filter((thread) =>
      kinds.includes(thread.source ?? 'cli'),
    )
    const from = Number(cursor ?? 0)
    const next = from + limit < all.length ? String(from + limit) : null
    return { data: all.slice(from, from + limit), nextCursor: next }
  },
  // What a thread has cost, as it estimates it, kept beside it like the conversation.
  'account/usage/read': ({ threadId }) => ({
    summary: {},
    dailyUsageBuckets: null,
    threadUsage: threadId
      ? {
          threadId,
          estimatedUsageCreditsMicros: 0,
          estimatedUsageUsdMicros: used(threadId).usd * 1_000_000,
          groups: [],
        }
      : null,
  }),
  'thread/resume': ({ threadId }) => {
    if (!rollout(threadId)) throw new Error(`no rollout found for thread id ${threadId}`)
    return { thread: { id: threadId } }
  },
  'turn/start': ({ threadId, input, effort }) => {
    const said = input[0].text
    const request = askedFor(said)
    // An error of its own, with what happened beside the words of JSON-RPC, which say nothing.
    if (request.startsWith('refuse')) throw { code: -32603, message: 'Internal error', data: request.slice(7) }
    turn++
    isActive = true
    say({ method: 'turn/started', params: { turn: { id: `turn${turn}` } } })
    setImmediate(() => {
      const answerWith = (text) => {
        say({ method: 'item/agentMessage/delta', params: { itemId: 'm0', delta: text } })
        complete('completed')
      }
      const askLater = () => {
        const questions = [{ title: 'Which currency?', options: ['USD', 'EUR'] }]
        say({
          method: 'item/completed',
          params: { item: { type: 'agentMessage', id: 'm1', text: 'Which?', questions } },
        })
      }
      if (request === 'question and then nothing left to do') {
        askLater()
        complete('completed')
      } else if (request === 'question, and the end is heard late') {
        askLater()
        isActive = false
        const id = `turn${turn}`
        setTimeout(() => say({ method: 'turn/completed', params: { turn: { id, status: 'completed' } } }), 150)
      } else if (request === 'question, and it ends just before it hears of the stop') {
        askLater()
        endsBeforeStop = true
      } else if (request.startsWith('The answer to your question')) answerWith(`new turn: ${request}`)
      else if (request.startsWith('pictures')) {
        const pictures = input
          .filter((item) => item.type === 'localImage')
          .map((item) => item.path.split(/[\\/]/).at(-1))
        answerWith(`pictures: ${pictures.join(', ')}`)
      } else if (request === 'question while working') {
        onSteer = () => answerWith(`while working: ${steered.join()}`)
        askLater()
      } else if (request === 'question') {
        const options = [{ label: 'USD', description: 'Dollars' }, { label: 'EUR' }]
        askUs(
          'item/tool/requestUserInput',
          { questions: [{ id: 'currency', question: 'Which currency?', options }] },
          (a) => answerWith(JSON.stringify(a.answers)),
        )
      } else if (request.startsWith('ask ')) {
        // "ask <question> | <option> | <option>", like the one of Claude.
        const [question, ...labels] = request
          .slice(4)
          .split('|')
          .map((part) => part.trim())
        const options = labels.map((label) => ({ label }))
        askUs('item/tool/requestUserInput', { questions: [{ id: 'asked', question, options }] }, (a) =>
          answerWith(JSON.stringify(a.answers)),
        )
      } else if (request.startsWith('run ')) {
        const [, cwd = null, line] = /^run (?:in (\S+): )?(.*)$/s.exec(request)
        // "run <command> — <why>", like the reason that Codex gives sometimes.
        const [command, reason = null] = line.split(' — ')
        // Like the real one, it asks with the id of the item, which starts and ends once it is allowed.
        const itemId = `command-${randomUUID()}`
        askUs('item/commandExecution/requestApproval', { itemId, command, cwd, reason }, ({ decision }) => {
          if (decision === 'accept') {
            const item = { type: 'commandExecution', id: itemId, command }
            say({ method: 'item/started', params: { item: { ...item, status: 'inProgress' } } })
            say({ method: 'item/completed', params: { item: { ...item, status: 'completed' } } })
          }
          // What is said about a refusal comes as another message.
          setTimeout(() => answerWith(decision === 'accept' ? 'it ran' : `${decision}: ${steered.join()}`), 100)
        })
      } else if (request.startsWith('write ')) {
        writeFileSync(join(process.cwd(), request.slice(6)), 'written\n')
        answerWith('wrote')
      } else if (request.startsWith('hubtool ')) {
        // "hubtool <name> <arguments>": uses any tool of the hub, like ask_user, and says what it answered.
        const [, name = '', json = '{}'] = /^hubtool (\S+)\s*(.*)$/s.exec(request) ?? []
        const hub = settings.find((setting) => setting.startsWith('mcp_servers.vecdo='))
        if (!hub) answerWith('no hub')
        else {
          const [, url] = /url="([^"]+)"/.exec(hub)
          const [, variable] = /bearer_token_env_var="(\w+)"/.exec(hub)
          const seconds = /tool_timeout_sec=(\d+)/.exec(hub)?.[1]
          const headers = { Authorization: `Bearer ${process.env[variable]}` }
          callHub(url, headers, name, JSON.parse(json), seconds && Number(seconds) * 1_000).then(answerWith)
        }
      } else if (request === 'hub') {
        const hub = settings.find((setting) => setting.startsWith('mcp_servers.vecdo='))
        const off = settings.flatMap(
          (setting) => /^mcp_servers\.([\w-]+)\.enabled=false$/.exec(setting)?.slice(1) ?? [],
        )
        if (!hub) answerWith(`off: ${off.join(',')} no hub`)
        else {
          const [, url] = /url="([^"]+)"/.exec(hub)
          const [, variable] = /bearer_token_env_var="(\w+)"/.exec(hub)
          const approval = /default_tools_approval_mode="(\w+)"/.exec(hub)?.[1]
          hubTools(url, { Authorization: `Bearer ${process.env[variable]}` }).then((tools) =>
            answerWith(`off: ${off.join(',')} approval: ${approval} tools: ${tools}`),
          )
        }
      } else if (request === 'agents') {
        // What it is told about the agents that it starts.
        answerWith(settings.filter((setting) => setting.startsWith('agents.')).join('; ') || 'nothing of its own')
      } else if (request === 'servers') {
        // The servers it connects to itself besides the hub, with how it asks before their tools, and those that are off.
        const own = settings.flatMap((setting) => {
          const [, name, url, mode = 'auto'] =
            /^mcp_servers\.([\w-]+)=\{url="([^"]+)"(?:.*default_tools_approval_mode="(\w+)")?/.exec(setting) ?? []
          return name && name !== 'vecdo' ? [`${name} ${url} ${mode}`] : []
        })
        const off = settings.flatMap(
          (setting) => /^mcp_servers\.([\w-]+)\.enabled=false$/.exec(setting)?.slice(1) ?? [],
        )
        answerWith(`${own.join(', ')}; off: ${off.join(',')}`)
      } else if (request.startsWith('mcptool ')) {
        // Like the real one: before a tool of a server that has to ask first, it asks its client, and a refusal fails it.
        const [, server, tool, ...words] = request.split(' ')
        const asks = settings.some(
          (setting) =>
            setting.startsWith(`mcp_servers.${server}=`) && setting.includes('default_tools_approval_mode="prompt"'),
        )
        if (!asks) answerWith('it used it')
        else {
          const meta = {
            codex_approval_kind: 'mcp_tool_call',
            tool_name: tool,
            tool_params: { input: words.join(' ') },
          }
          const message = `Allow the ${server} MCP server to run tool "${tool}"?`
          const schema = { type: 'object', properties: {} }
          askUs(
            'mcpServer/elicitation/request',
            { threadId, serverName: server, mode: 'form', message, requestedSchema: schema, _meta: meta },
            ({ action }) =>
              // What is said about a refusal comes as another message.
              setTimeout(() => answerWith(action === 'accept' ? 'it used it' : `${action}: ${steered.join()}`), 100),
          )
        }
      } else if (request === 'skills') {
        const off = settings.find((setting) => setting.startsWith('skills.config='))
        answerWith(
          `off: ${[...(off ?? '').matchAll(/path="([^"]+)", enabled=false/g)].map(([, path]) => path.split(/[\\/]+/).at(-2)).join(',')}`,
        )
      } else if (request === 'change files') askUs('item/fileChange/requestApproval', {}, (a) => answerWith(a.decision))
      else if (request === 'effort') answerWith(effort ?? 'none')
      else if (request === 'something new') askUs('item/new/request', {}, (_, error) => answerWith(error.message))
      else if (request === 'half the work') {
        appendFileSync(rollout(threadId), 'half done\n')
        say({ method: 'item/agentMessage/delta', params: { itemId: 'm0', delta: 'half done' } })
        complete('failed', { message: 'You have hit your usage limit', codexErrorInfo: 'usageLimitExceeded' })
      } else if (request.startsWith('use ')) {
        // "use <input tokens> <dollars>": one request, said twice like the real one sometimes does.
        const [, input, usd] = request.split(' ')
        const before = used(threadId)
        const last = {
          inputTokens: Number(input),
          cachedInputTokens: 100,
          outputTokens: 20,
          totalTokens: Number(input) + 20,
        }
        const now = {
          input: before.input + last.inputTokens,
          cached: before.cached + last.cachedInputTokens,
          output: before.output + last.outputTokens,
          usd: before.usd + Number(usd),
        }
        writeFileSync(`${rollout(threadId)}.usage`, JSON.stringify(now))
        const total = {
          inputTokens: now.input,
          cachedInputTokens: now.cached,
          outputTokens: now.output,
          totalTokens: 0,
        }
        const update = { method: 'thread/tokenUsage/updated', params: { tokenUsage: { last, total } } }
        say(update)
        say(update)
        answerWith('used')
      } else if (request === 'nothing') complete('completed')
      else if (request === 'limit' || limited)
        complete('failed', { message: 'You have hit your usage limit', codexErrorInfo: 'usageLimitExceeded' })
      else if (request !== 'wait') {
        appendFileSync(rollout(threadId), `${said}\n`)
        say({ method: 'item/started', params: { item: { type: 'agentMessage', id: 'm1', text: '' } } })
        const all = readFileSync(rollout(threadId), 'utf8').trim().split('\n').join('|')
        say({ method: 'item/agentMessage/delta', params: { itemId: 'm1', delta: all } })
        complete('completed')
      }
    })
    return { turn: { id: `turn${turn}` } }
  },
  'turn/interrupt': () => {
    setImmediate(() => complete(endsBeforeStop ? 'completed' : 'interrupted'))
    return {}
  },
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result, error } = JSON.parse(line)
  if (!method) asked.get(id)(result, error)
  if (!method || id === undefined) continue
  try {
    say({ id, result: methods[method](params) })
  } catch (problem) {
    say({ id, error: { code: problem.code ?? -32600, message: problem.message, data: problem.data } })
  }
}
