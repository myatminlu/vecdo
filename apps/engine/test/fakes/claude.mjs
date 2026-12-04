// Behaves like the parts of the Claude CLI that the engine uses. The message decides what happens.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.CLAUDE_CONFIG_DIR
const args = process.argv.slice(2)
const say = (message) => console.log(JSON.stringify(message))

if (args[0] === 'auth') {
  const loggedIn = !home.endsWith('signed-out')
  say({ loggedIn, email: loggedIn ? 'someone@example.com' : null, subscriptionType: loggedIn ? 'max' : null })
  process.exit(loggedIn ? 0 : 1)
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

for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line)
  if (message.type === 'control_request') {
    end('interrupted', true)
    continue
  }
  const request = message.message.content
  say({ type: 'system', subtype: 'init', session_id: session, model: option('--model') })
  if (request === 'environment') {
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
  } else if (request === 'limit') {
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
