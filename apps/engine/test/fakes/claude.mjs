// Behaves like the parts of the Claude CLI that the engine uses. The message and the name of the login folder decide
// what happens.
import { execSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { askedFor, callHub, hubTools, skillsIn } from './agent-tools.mjs'
import { signIn, signOut } from './sign-in.mjs'

const home = process.env.CLAUDE_CONFIG_DIR
const args = process.argv.slice(2)
const say = (message) => console.log(JSON.stringify(message))
const limited = home.endsWith('-limited')
// FAKE_SIGNED_OUT: also the folders that Vecdo made itself, whose names say nothing.
const signedOut = home.endsWith('-signed-out') || Boolean(process.env.FAKE_SIGNED_OUT)
const signedIn = !signedOut || existsSync(join(home, 'signed-in'))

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
  // FAKE_OLD_CLI: one that takes no code yet.
  signIn(home, () => home.includes('changed-their-mind') || writeFileSync(join(home, 'signed-in'), ''), {
    takesCode: !process.env.FAKE_OLD_CLI,
  })
  await new Promise(() => {})
}
if (args[0] === 'auth' && args[1] === 'logout') signOut(home)

// FAKE_CHECK_WAITS: a check of the login says that it began, in the file `<this>.began`, and answers once this file is there.
const checkWaits = process.env.FAKE_CHECK_WAITS
if (checkWaits && args.includes('--no-session-persistence')) {
  writeFileSync(`${checkWaits}.began`, '')
  while (!existsSync(checkWaits)) await new Promise((resolve) => setTimeout(resolve, 20))
}

// An API key comes from a command in the settings. The cost belongs to the conversation, also in the next process.
const settings = JSON.parse(args.includes('--settings') ? args[args.indexOf('--settings') + 1] : '{}')
const key = settings.apiKeyHelper && execSync(settings.apiKeyHelper).toString().trim()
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
  // What the CLI answers itself, without asking Anthropic.
  get_session_cost: () => ({ text: `Estimated cost:        $${bill().toFixed(4)}\nTotal duration (API):  0s` }),
  get_usage: () => {
    // Outside the data guard the CLI can save a renewed login, unless the login is gone.
    if (!existsSync(join(home, 'stays-expired'))) rmSync(join(home, 'token-expired'), { force: true })
    const percent = limited ? 100 : Number(/-(\d+)$/.exec(home)?.[1] ?? 0)
    const limit = { kind: 'weekly_all', group: 'weekly', percent, resets_at: '2099-01-01T00:00:00+00:00', scope: null }
    return { session: { total_cost_usd: bill() }, rate_limits: signedIn && !key ? limits() : null }
    // The file `usage-busy` in its folder: Anthropic refuses the question. The CLI then answers with old figures, without the
    // list, and says why only among what is for finding mistakes (measured with 2.1.358).
    function limits() {
      appendFileSync(join(home, 'usage-asked'), 'x')
      if (!existsSync(join(home, 'usage-busy'))) return { limits: [limit] }
      if (args.includes('--debug-to-stderr')) {
        const at = new Date().toISOString()
        console.error(`${at} [DEBUG] fetchUtilization: 429 remembered for this bearer; not asking again for 300s`)
        console.error(`${at} [ERROR] Failed to load usage data: Request failed with status code 429`)
      }
      return { seven_day: { utilization: percent, resets_at: limit.resets_at } }
    }
  },
}

const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
/** What it is told, which is in a file where the command line has no room for it. */
const told = (name) => {
  const file = option(`${name}-file`)
  return file === undefined ? option(name) : readFileSync(file, 'utf8')
}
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
/** The commands of "job" and "leaves" that run in the background, by their id. They end with the process. */
const jobs = new Map()
/** What ended in the background and the agent has not heard of: the CLI wakes it with each in another round. */
const news = []
/** What "leaves" says about the CLI and its agent. */
let plan = {}
/** Whether the agent works for "job" or "leaves": what ends meanwhile waits for its next request or the next round. */
let busy = false
// The commands that the last process left running in the background when it ended, one in each line. Like the real one,
// the next process reports them as stopped, all in one round of its own without a model, and answers the message in the
// round after. With a login that round is over before it has read the message, which stands behind "get_usage", for which
// it asks Anthropic (2.1.354 to 2.1.358). Where that answer is there at once, like with a key, the message is in its
// queue by then, as it was in 2.1.339: "read first" at the end of the list. "no answer" there: Anthropic does not answer
// before Vecdo gives up on a CLI that it stopped, which reads nothing until then.
const READ_FIRST = 'read first'
const NO_ANSWER = 'no answer'
const left = `${transcript}.background`
let unfinished = option('--resume') && existsSync(left) ? readFileSync(left, 'utf8') : null
/** `queued`: the message that it has read before. */
function reportUnfinished(queued) {
  for (const summary of unfinished.split('\n'))
    say({ type: 'system', subtype: 'task_notification', status: 'stopped', reason: 'unfinished_at_resume', summary })
  sayState('running')
  if (queued) lifecycle(queued, 'queued')
  say({
    ...{ type: 'system', subtype: 'init', session_id: session, model: option('--model'), mcp_servers: mcpServers() },
    // An older one does not name what it can do.
    ...(queued ? {} : { capabilities: ['interrupt_receipt_v1', 'msg_lifecycle_v1'] }),
  })
  const about = { session_id: session, total_cost_usd: bill(), origin: { kind: 'task-notification' } }
  say({ type: 'result', subtype: 'success', is_error: false, result: '', num_turns: 0, ...about })
  sayState('idle')
  rmSync(left)
  unfinished = null
}
const end = (result, is_error = false, num_turns = 1) => {
  lifecycle(current, 'completed')
  current = null
  // The tokens of this round, and the cost of the whole conversation, like the real one.
  const usage = { input_tokens: 2, cache_read_input_tokens: 300, cache_creation_input_tokens: 40, output_tokens: 7 }
  const total = { session_id: session, total_cost_usd: bill(), ...(num_turns > 0 ? { usage } : {}) }
  // Only messages of a person count as queued, never the end of a command in the background.
  say({ type: 'result', subtype: 'success', is_error, result, num_turns, queued_turn_count: 0, ...total })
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
const askUs = (tool_name, input, tool_use_id) =>
  new Promise((resolve) => {
    const request_id = `r${asked.size}`
    asked.set(request_id, resolve)
    const request = { subtype: 'can_use_tool', tool_name, input, ...(tool_use_id ? { tool_use_id } : {}) }
    say({ type: 'control_request', request_id, request })
  })

/** The ids that are called back before a command, for a client that asked for it when it began. */
let calledBack = []
/** Like the real one: before it asks whether a command may run, it says where its shell stands. */
const askToRun = async (input, tool_use_id, cwd = process.cwd()) => {
  for (const callback_id of calledBack) {
    const told = { session_id: session, cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: input }
    await new Promise((resolve) => {
      const request_id = `r${asked.size}`
      asked.set(request_id, resolve)
      const request = { subtype: 'hook_callback', callback_id, input: { ...told, tool_use_id }, tool_use_id }
      say({ type: 'control_request', request_id, request })
    })
  }
  return askUs('Bash', input, tool_use_id)
}

/** What the session does now, for a client that asked for it, unless "leaves" plays an older CLI. */
function sayState(state) {
  if (process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS !== '1' || plan.states === false) return
  say({ type: 'system', subtype: 'session_state_changed', state, session_id: session })
}

/** A request to the model, which takes in all that has ended in the background until now. */
function askModel() {
  news.length = 0
  say({ type: 'system', subtype: 'status', status: 'requesting', session_id: session })
}

function listJobs() {
  if (plan.lists === false) return
  const tasks = [...jobs.values()].map(({ task }) => task)
  say({ type: 'system', subtype: 'background_tasks_changed', tasks, session_id: session })
}

/**
 * Runs a command in the background, which ends after `ms`, or when `endJob` says so. `step`: the use of a tool that began
 * it, which the real one names here and nowhere else before the result of that step (2.1.358).
 */
function startJob(description, ms, step) {
  const task_id = `b${jobs.size + 1}`
  const task = { task_id, task_type: 'local_bash', description, start_time: Date.now() }
  jobs.set(task_id, { task, timer: ms === undefined ? undefined : setTimeout(() => endJob(task_id), ms) })
  listJobs()
  const begun = { ...task, ...(step ? { tool_use_id: step } : {}), is_backgrounded: true }
  say({ type: 'system', subtype: 'task_started', ...begun })
  return task_id
}

/** The CLI says at once that one has ended, and tells the agent at its next request, or wakes it with another round. */
function endJob(task_id) {
  const { task, timer } = jobs.get(task_id)
  clearTimeout(timer)
  jobs.delete(task_id)
  say({ type: 'system', subtype: 'task_updated', task_id, patch: { status: 'completed' } })
  say({ type: 'system', subtype: 'task_notification', task_id, status: 'completed', summary: task.description })
  listJobs()
  news.push(task)
  if (!busy) setImmediate(goOn)
}

/**
 * After a result, like the real one (measured with 2.1.341 to 2.1.353): another round at once for each command that ended
 * and that the agent has not heard of, of which only the last one asks the model, then one for each message of the user
 * that came meanwhile. Only when nothing is left it says that it is idle, also while other commands still run.
 */
async function goOn() {
  if (busy || plan.wakes === false) return
  while (news.length > 0 || queue.length > 0) {
    busy = working = true
    sayState('running')
    const init = () =>
      say({ type: 'system', subtype: 'init', session_id: session, model: option('--model'), mcp_servers: mcpServers() })
    init()
    if (news.length > 0) {
      for (let more = news.length - 1; more > 0; more--) {
        end('', false, 0)
        init()
      }
      askModel()
      if (plan.runs) {
        const { behavior } = await askUs('Bash', { command: plan.runs }, 'after-the-job')
        text(behavior === 'allow' ? ' and it went on' : ' and its tools failed')
      } else text(' and it has ended')
    } else {
      current = queue.shift()
      lifecycle(current, 'started')
      askModel()
      text(` heard ${current.message.content}`)
    }
    end('ok')
    busy = working = false
  }
  sayState('idle')
}

/** "leaves": see where it is asked. */
async function leaves() {
  busy = working = true
  sayState('running')
  askModel()
  for (const job of plan.jobs) startJob(job)
  const endAll = () => {
    for (const id of [...jobs.keys()]) endJob(id)
  }
  if (plan.end === 'before') endAll()
  askModel()
  text(plan.says ?? 'it runs in the background')
  if (plan.until === 'message') while (queue.length === 0) await new Promise((resolve) => setTimeout(resolve, 10))
  if (plan.end === 'during') endAll()
  end('ok')
  busy = working = false
  if (plan.end === 'after') endAll()
  void goOn()
}

/** Called once Vecdo has asked what the conversation has cost so far. */
let costAsked = () => {}

/**
 * Every step is one answer of the model, and all but the last one use a tool. Like the real one (measured with 2.1.358) it
 * looks after each answer, also the last one, whether this process has spent `--max-budget-usd`, and ends then at once.
 * With a key Vecdo asks after each tool what was spent, and the next step waits for that. A step of the real one takes
 * seconds, but here that question came after the next step too once the computer was slow, so two counted as a dear one.
 */
async function spend(usd, steps) {
  const most = Number(option('--max-budget-usd') ?? Number.POSITIVE_INFINITY)
  const before = bill()
  const now = (event) => say({ type: 'stream_event', parent_tool_use_id: null, event })
  for (let step = 1; step <= steps; step++) {
    now({ type: 'message_start' })
    writeFileSync(`${transcript}.cost`, String(bill() + usd))
    text(`step ${step} `)
    now({ type: 'message_delta', delta: { stop_reason: step < steps ? 'tool_use' : 'end_turn' } })
    if (bill() - before >= most - 1e-9) {
      const total = { session_id: session, total_cost_usd: bill(), num_turns: step }
      const errors = [`Reached maximum budget ($${most})`]
      console.log(JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, errors, ...total }))
      process.exit(1)
    }
    if (step < steps) {
      const asked = new Promise((resolve) => {
        costAsked = resolve
      })
      say({ type: 'user', parent_tool_use_id: null, message: { content: [] } })
      if (key) await asked
    }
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
  if (message.type === 'user' && unfinished !== null) reportUnfinished(message)
  else if (message.type === 'user') lifecycle(message, 'queued')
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
    } else if (
      (subtype === 'get_usage' && process.env.FAKE_NO_COST) ||
      (subtype === 'get_session_cost' && process.env.FAKE_OLD_CLI)
    ) {
      // As the real one answers what it does not know (measured with 2.1.358).
      const error = `Unsupported control request subtype: ${subtype}`
      const response = { subtype: 'error', request_id: message.request_id, error, error_code: 'unsupported_request' }
      say({ type: 'control_response', response })
    } else {
      if (subtype === 'initialize')
        calledBack = (message.request.hooks?.PreToolUse ?? []).flatMap(({ hookCallbackIds }) => hookCallbackIds)
      if (
        ['get_usage', 'get_session_cost'].includes(subtype) &&
        unfinished !== null &&
        !unfinished.endsWith(READ_FIRST)
      ) {
        const waits = unfinished.endsWith(NO_ANSWER)
        reportUnfinished()
        if (waits) await new Promise((resolve) => setTimeout(resolve, 60_000))
      }
      say({ type: 'control_response', response: { request_id: message.request_id, response: answers[subtype]() } })
      if (subtype === 'get_usage') costAsked()
    }
    continue
  }
  const content = message.message.content
  // Pictures come as blocks before the words.
  const said = Array.isArray(content) ? (content.find((block) => block.type === 'text')?.text ?? '') : content
  const request = askedFor(said)
  const pictures = Array.isArray(content) ? content.filter((block) => block.type === 'image') : []
  current = message
  lifecycle(message, 'started')
  // The real one keeps every message, but where it is told to keep nothing.
  if (!args.includes('--no-session-persistence')) appendFileSync(transcript, '')
  if (existsSync(join(home, 'token-expired'))) {
    // In the data guard, as seen with Claude Code 2.1.337.
    const why = "Failed to refresh OAuth token: can't save to the Keychain. If locked, run `security unlock-keychain`."
    const content = [{ type: 'text', text: why }]
    say({ type: 'assistant', parent_tool_use_id: null, error: 'invalid_request', message: { content } })
    end(why, true)
    continue
  }
  say({ type: 'system', subtype: 'init', session_id: session, model: option('--model'), mcp_servers: mcpServers() })
  if (request === '/compact' || request === '/cost') {
    // Commands of its own, for which it asks no model: what they did is in a line of its own or only in the result.
    const content = '<local-command-stdout>Compacted </local-command-stdout>'
    if (request === '/compact') say({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content } })
    end(request === '/cost' ? 'Estimated cost: $0.01' : '', false, 0)
  } else if (request.startsWith('heard ')) {
    // "heard <percent>": Anthropic says with its answer how full the week is now, as 2.1.358 passes it on.
    const resetsAt = Date.parse('2099-01-01T00:00:00Z') / 1000
    const week = { utilization: Number(request.slice(6)) / 100, resetsAt, status: 'allowed' }
    const info = { status: 'allowed', resetsAt, rateLimitType: 'seven_day', unifiedWindows: { seven_day: week } }
    say({ type: 'rate_limit_event', rate_limit_info: info })
    text('heard')
    end('heard')
  } else if (request === 'nothing') {
    // Ends without a word and without a step.
    end('', false, 1)
  } else if (request.startsWith('ask ')) {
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
    // Like the real one: the tool use first, then the question with its id, then its result.
    const id = `run-${asked.size}`
    const input = { command, ...(description ? { description } : {}) }
    say({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input }] },
    })
    askToRun(input, id).then(({ behavior, message: reason }) => {
      const is_error = behavior !== 'allow'
      say({
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: id, is_error }] },
      })
      text(behavior === 'allow' ? 'it ran' : reason)
      end('ok')
    })
  } else if (request.startsWith('shell ')) {
    // "shell [[<command>, <folder in which it runs>], …]": one after the other, as its shell keeps a `cd`.
    void (async () => {
      const said = []
      for (const [n, [command, cwd]] of JSON.parse(request.slice(6)).entries()) {
        const { behavior, message: reason } = await askToRun({ command }, `shell-${n}`, cwd)
        said.push(behavior === 'allow' ? 'it ran' : reason)
      }
      text(said.join('\n'))
      end('ok')
    })()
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
    if (tool === 'Read') {
      // A tool of Claude Code itself that reads a file, which asks wherever a file is outside its folder.
      askUs(tool, { file_path: input.join(' ') }).then(({ behavior, message: reason }) => {
        text(behavior === 'allow' ? 'it read it' : reason)
        end('ok')
      })
    } else if (!ask.some((rule) => tool === rule || tool.startsWith(`${rule}__`))) {
      text('it used it')
      end('ok')
    } else {
      askUs(tool, { input: input.join(' ') }).then(({ behavior, message: reason }) => {
        text(behavior === 'allow' ? 'it used it' : reason)
        end('ok')
      })
    }
  } else if (key === 'sk-ant-wrong') {
    say({ type: 'system', subtype: 'api_retry', attempt: 3, error_status: 401, error: 'authentication_failed' })
  } else if (request.startsWith('spend ')) {
    const [, usd, steps] = request.split(' ').map(Number)
    spend(usd, steps)
  } else if (request.startsWith('pictures')) {
    text(`pictures: ${pictures.map((block) => `${block.source.media_type} ${block.source.data.length}`).join(', ')}`)
    end('ok')
  } else if (request.startsWith('steps ')) {
    steps(Number(request.slice(6)))
  } else if (request === 'jobs told') {
    // Whether the agent was told that Vecdo waits for its jobs in the background.
    text(told('--append-system-prompt')?.includes('# Long work and watching') ? 'told' : 'not told')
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
  } else if (request === 'own') {
    // What of its own it has: its tools, what it reads from the folder it runs in, its words and its skills.
    const own = ['--tools', '--setting-sources', '--system-prompt', '--append-system-prompt', '--add-dir']
    text(JSON.stringify(Object.fromEntries(own.map((name) => [name, option(name) ?? null]))))
    end('ok')
  } else if (request === 'instructions') {
    text(told('--append-system-prompt') ?? 'none')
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
  } else if (request.startsWith('hubtool ')) {
    // "hubtool <name> <arguments>": uses any tool of the hub, like ask_user, and says what it answered.
    const [, name = '', json = '{}'] = /^hubtool (\S+)\s*(.*)$/s.exec(request) ?? []
    const config = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}')
    const hub = config.mcpServers.vecdo
    const headers = Object.fromEntries(
      Object.entries(hub?.headers ?? {}).map(([key, value]) => [
        key,
        value.replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] ?? ''),
      ]),
    )
    text(hub ? await callHub(hub.url, headers, name, JSON.parse(json), hub.timeout) : 'no hub')
    end('ok')
  } else if (request.startsWith('hubtools ')) {
    // "hubtools [[name, arguments], …]": calls tools of the hub one after another, like an agent that checks its work in
    // the browser of the task, and says what each answered.
    const calls = JSON.parse(request.slice(9))
    const config = JSON.parse(option('--mcp-config') ?? '{"mcpServers":{}}')
    const hub = config.mcpServers.vecdo
    const headers = Object.fromEntries(
      Object.entries(hub?.headers ?? {}).map(([key, value]) => [
        key,
        value.replace(/\$\{(\w+)\}/g, (_, v) => process.env[v] ?? ''),
      ]),
    )
    const said = []
    for (const [name, input] of calls)
      said.push(`${name}: ${hub ? await callHub(hub.url, headers, name, input) : 'no hub'}`)
    text(said.join('\n\n'))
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
    text(JSON.stringify(Object.keys(process.env).filter((name) => /CLAUDE|ANTHROPIC|OPENAI|CODEX|VECDO/.test(name))))
    end('ok')
  } else if (request === 'wait') {
    text('waiting')
  } else if (request.startsWith('job ')) {
    // "job <ms> <what>": ends its answer while a command of its own runs in the background, like a render. Like the real
    // one, it wakes the agent in another round when the command ends, as long as nothing has ended the process.
    const [, ms, ...what] = request.split(' ')
    sayState('running')
    startJob(what.join(' '), Number(ms))
    askModel()
    text('it runs in the background')
    end('ok')
    sayState('idle')
  } else if (request.startsWith('behind ')) {
    // "behind <file> <command>": runs a command in the background, for which it asks like "run", and which goes on like
    // "job" until the file is there.
    const [, file, ...words] = request.split(' ')
    const command = words.join(' ')
    const input = { command, run_in_background: true }
    const id = `behind-${asked.size}`
    sayState('running')
    say({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_use', id, name: 'Bash', input }] },
    })
    askUs('Bash', input, id).then(() => {
      const job = startJob(command, undefined, id)
      const look = setInterval(() => {
        if (!existsSync(file)) return
        clearInterval(look)
        endJob(job)
      }, 20)
      const content = `Command running in background with ID: ${job}. Output is being written to: /tmp/${job}.output`
      say({
        type: 'user',
        parent_tool_use_id: null,
        message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
        tool_use_result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: job },
      })
      askModel()
      text('it runs in the background')
      end('ok')
      sayState('idle')
    })
  } else if (request.startsWith('leaves ')) {
    // "leaves <json>": like "job", with the commands `jobs`, which `end` "before" its last request to the model, "during"
    // its answer or right "after" it. `says`: its answer, which goes on `until` a "message" of the user came. `runs`: the
    // command that it runs once it was woken. `wakes`, `states` and `lists` are false for a CLI that begins no other
    // round and is not idle either, one that does not say its state, and one that lists no commands.
    plan = JSON.parse(request.slice(7))
    void leaves()
  } else if (request.startsWith('background ')) {
    // "background <what>": leaves a command running in the background at the end of its answer, like a long render. How
    // the next process reports it stands at `left`.
    writeFileSync(left, request.slice(11))
    appendFileSync(transcript, `${request}\n`)
    text('it runs in the background')
    end('ok')
  } else if (request.startsWith('leave ')) {
    // "leave <answers|breaks> <file>": a program that it started in a session of its own, like a server with `setsid`,
    // holds its output and runs on until the file is gone. It "answers" and ends as always, or "breaks" off in the middle.
    const [, how, file] = request.split(' ')
    const holder = spawn(process.execPath, [fileURLToPath(new URL('runs-on.mjs', import.meta.url)), file], {
      stdio: ['ignore', 'inherit', 'inherit'],
      detached: true,
    })
    holder.unref()
    writeFileSync(file, String(holder.pid))
    if (how === 'breaks') process.exit(1)
    text('it runs on')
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
    appendFileSync(transcript, `${said}\n`)
    text(readFileSync(transcript, 'utf8').trim().split('\n').join('|'))
    end('ok')
  }
}
// Its input has ended: commands end with it, and what it asks gets no answer any more, like "Stream closed".
for (const { timer } of jobs.values()) clearTimeout(timer)
if (plan.runs) for (const resolve of asked.values()) resolve({ behavior: 'deny', message: 'Stream closed' })
