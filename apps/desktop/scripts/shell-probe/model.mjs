// A model that is none: it tells Claude Code (Messages API) and Codex (Responses API) to run one command, and then ends.
import { createServer } from 'node:http'

const events = (response, list) => {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const data of list) response.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`)
  response.end()
}
const usage = { input_tokens: 1, output_tokens: 1 }

/** `command`: what each agent is told to run. `seen`: which tool it offered, when it was told, and what came back. */
export function fakeModel(command, seen, wanted = ['PowerShell', 'Bash']) {
  const claude = (body, response) => {
    const tools = (body.tools ?? []).map(({ name }) => name)
    const last = body.messages?.at(-1)?.content
    const result = Array.isArray(last) ? last.find(({ type }) => type === 'tool_result') : null
    const tool = wanted.find((name) => tools.includes(name))
    const message = {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage,
    }
    const block = (content, delta, reason) => [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: content },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: reason, stop_sequence: null }, usage },
      { type: 'message_stop' },
    ]
    if (result)
      seen.push({ at: Date.now(), result: JSON.stringify(result.content).slice(0, 700), error: result.is_error })
    if (tool && !result) {
      seen.push({ at: Date.now(), tool, shells: tools.filter((name) => /shell|bash/i.test(name)) })
      const input = JSON.stringify({ command, description: 'Try' })
      return events(
        response,
        block(
          { type: 'tool_use', id: 'toolu_1', name: tool, input: {} },
          { type: 'input_json_delta', partial_json: input },
          'tool_use',
        ),
      )
    }
    events(response, block({ type: 'text', text: '' }, { type: 'text_delta', text: 'ready' }, 'end_turn'))
  }
  const codex = (body, response) => {
    const tools = (body.tools ?? []).map(({ name, type }) => name ?? type)
    const results = (body.input ?? []).filter(({ type }) => /_call_output$/.test(type))
    const tool = ['exec_command', 'shell_command', 'shell'].find((name) => tools.includes(name))
    const answer = {
      id: `resp_${results.length}`,
      object: 'response',
      status: 'completed',
      output: [],
      usage: { ...usage, total_tokens: 2 },
    }
    const last = results.at(-1)
    if (last) seen.push({ at: Date.now(), result: JSON.stringify(last.output).slice(0, 700) })
    const session = last && /session ID (\d+)/i.exec(JSON.stringify(last.output))?.[1]
    let item = { type: 'message', role: 'assistant', id: 'm1', content: [{ type: 'output_text', text: 'ready' }] }
    const call = (name, args) => ({
      type: 'function_call',
      id: `f${results.length}`,
      call_id: `c${results.length}`,
      name,
      arguments: JSON.stringify(args),
    })
    if (tool && !last) {
      seen.push({ at: Date.now(), tool, shells: tools })
      item = tool === 'exec_command' ? call(tool, { cmd: command }) : call(tool, { command })
    } else if (session && results.length < 20) item = call('write_stdin', { session_id: Number(session), chars: '' })
    events(response, [
      { type: 'response.created', response: { ...answer, status: 'in_progress' } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: answer },
    ])
  }
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (data) => (text += data))
    request.on('end', () => {
      let body = {}
      try {
        body = JSON.parse(text || '{}')
      } catch {}
      if (request.method === 'POST' && /\/messages(\?|$)/.test(request.url)) return claude(body, response)
      if (request.method === 'POST' && /\/responses(\?|$)/.test(request.url)) return codex(body, response)
      response.writeHead(/count_tokens/.test(request.url) ? 200 : 404, { 'content-type': 'application/json' })
      response.end(/count_tokens/.test(request.url) ? '{"input_tokens":1}' : '{"error":{"message":"none"}}')
    })
  })
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() })),
  )
}

/** How each is started, with settings of its own in `home` and no login. */
export const agents = (port, home, programs) => [
  {
    name: 'Claude Code',
    command: [
      programs.claude,
      '-p',
      'Try',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'bypassPermissions',
      '--model',
      'claude-sonnet-5-6',
    ],
    env: {
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
      ANTHROPIC_API_KEY: 'none',
      CLAUDE_CONFIG_DIR: `${home}/claude`,
      CLAUDE_CODE_USE_POWERSHELL_TOOL: '1',
      DISABLE_AUTOUPDATER: '1',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    },
  },
  {
    name: 'Codex',
    command: [
      programs.codex,
      'exec',
      '--skip-git-repo-check',
      '--json',
      '--dangerously-bypass-approvals-and-sandbox',
      '-c',
      'model_provider="none"',
      '-c',
      `model_providers.none={name="none",base_url="http://127.0.0.1:${port}/v1",wire_api="responses",env_key="NONE_KEY"}`,
      '-c',
      'model="gpt-5.5"',
      'Try',
    ],
    env: { NONE_KEY: 'none', CODEX_HOME: `${home}/codex` },
  },
]
