// Behaves like the parts of the Claude CLI that the engine uses. The message and the name of the login folder decide
// what happens.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.CLAUDE_CONFIG_DIR
const args = process.argv.slice(2)
const say = (message) => console.log(JSON.stringify(message))
const limited = home.endsWith('-limited')
const signedIn = !home.endsWith('-signed-out') || existsSync(join(home, 'signed-in'))

if (args[0] === 'auth' && args[1] === 'login') {
  console.log('Opening browser to sign in…')
  if (!home.includes('changed-their-mind')) writeFileSync(join(home, 'signed-in'), '')
  process.exit(0)
}

const answers = {
  initialize: () => ({
    account: signedIn ? { email: 'someone@example.com', subscriptionType: 'Claude Max' } : { tokenSource: 'none' },
    models: [
      { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)' },
      { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
      { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5' },
    ],
  }),
  get_usage: () => {
    const percent = limited ? 100 : Number(/-(\d+)$/.exec(home)?.[1] ?? 0)
    const limit = { kind: 'weekly_all', group: 'weekly', percent, resets_at: '2099-01-01T00:00:00+00:00', scope: null }
    return { rate_limits: signedIn ? { limits: [limit] } : null }
  },
}

const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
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

const end = (result, is_error = false) =>
  say({ type: 'result', subtype: 'success', is_error, result, session_id: session })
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

const asked = new Map()
const askUs = (tool_name, input) =>
  new Promise((resolve) => {
    const request_id = `r${asked.size}`
    asked.set(request_id, resolve)
    say({ type: 'control_request', request_id, request: { subtype: 'can_use_tool', tool_name, input } })
  })

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_response') {
    asked.get(message.response.request_id)(message.response.response)
    continue
  }
  if (message.type === 'control_request') {
    const { subtype } = message.request
    if (subtype === 'interrupt') end('interrupted', true)
    else say({ type: 'control_response', response: { request_id: message.request_id, response: answers[subtype]() } })
    continue
  }
  const request = message.message.content
  appendFileSync(transcript, '') // the real one keeps every message
  say({ type: 'system', subtype: 'init', session_id: session, model: option('--model') })
  if (request === 'question') {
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
    askUs('Bash', { command: request.slice(4) }).then(({ behavior, message: reason }) => {
      text(behavior === 'allow' ? 'it ran' : reason)
      end('ok')
    })
  } else if (request === 'environment') {
    text(JSON.stringify(Object.keys(process.env).filter((name) => /CLAUDE|ANTHROPIC|OPENAI|CODEX|VECDO/.test(name))))
    end('ok')
  } else if (request === 'wait') {
    text('waiting')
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
