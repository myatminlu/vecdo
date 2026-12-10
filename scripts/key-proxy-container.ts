// The real Claude Code with an API key, run by Vecdo's own Claude adapter through Vecdo's proxy, as the engine does it,
// against a stand-in of api.anthropic.com over TLS. Runs in the container of scripts/key-proxy-container.sh, never on the
// computer itself: a CLI with a home of its own there makes the system ask for a keychain.
//
// `node scripts/key-proxy-container.ts api` is the stand-in, which the script starts as root for port 443 and which
// writes what it heard to /tmp/heard.jsonl. Without an argument it is the check, as the user "node", because Claude Code
// refuses to run without permissions as root.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import type { Account, AgentEvent } from '@vecdo/protocol'
import type { TurnInput } from '../apps/engine/src/adapter.ts'
import { ANTHROPIC_API, ClaudeAdapter } from '../apps/engine/src/adapters/claude.ts'
import { KeyProxy, tokensOf } from '../apps/engine/src/key-proxy.ts'

const REAL = 'sk-ant-api03-REALREALREALREALREALREALREALREALREALREAL-xyz'
const OWN = 'sk-ant-api03-PROJECTOWNKEY-of-an-app-of-the-project'
const HEARD = '/tmp/heard.jsonl'
const HOME = '/tmp/account'

// What the agent runs. "first": the files of the account with the key of the turn, an app of the project with its own key,
// and what it inherits. "misuse": asks the model with the key of the turn itself, as a command that found it could.
const KEY = `$(cat ${HOME}/turn-keys/*)`
const BIG = `'{"model":"claude-sonnet-4-5","max_tokens":5,"messages":[],"big":true}'`
const COMMANDS: Record<string, string> = {
  first: [
    `echo "files: $(curl -s -o /dev/null -w %{http_code} -H "x-api-key: ${KEY}" $ANTHROPIC_BASE_URL/v1/files)"`,
    `echo "own key: $(curl -s -o /dev/null -w %{http_code} -X POST -H "x-api-key: ${OWN}" -H content-type:application/json -d '{"model":"claude-haiku-4-5","max_tokens":5,"messages":[]}' $ANTHROPIC_BASE_URL/v1/messages)"`,
    'echo "inherited: $(env | grep -c -E "^(ANTHROPIC_API_KEY|VECDO_TURN_KEY)=")"',
  ].join('; '),
  misuse: `for n in 1 2 3; do curl -s -o /dev/null -X POST -H "x-api-key: ${KEY}" -H content-type:application/json -d ${BIG} $ANTHROPIC_BASE_URL/v1/messages; done; echo asked`,
  second: 'echo second',
}
/** What the stand-in hands out besides commands: a subagent of Claude Code, and the words of that subagent. */
const MARKS = [...Object.keys(COMMANDS), 'agent', 'sub']

const sse = (events: object[]) =>
  events.map((data) => `event: ${(data as { type: string }).type}\ndata: ${JSON.stringify(data)}\n\n`).join('')

/**
 * What the stand-in answers: the commands that the last message with marks names, one for each answer, after the tool
 * results since that message, then "done". `<agent>` starts a subagent, whose own message has `<sub>`.
 */
function answerTo(json: { messages?: { role: string; content: unknown }[]; tools?: unknown[] }) {
  const messages = json.messages ?? []
  const text = (message: { content: unknown }) => JSON.stringify(message.content ?? '')
  const at = messages.findLastIndex((message) => MARKS.some((mark) => text(message).includes(`<${mark}>`)))
  const marked = at >= 0 ? text(messages[at] as { content: unknown }) : ''
  if (marked.includes('<sub>')) return { tool: null, kind: 'sub' }
  const names = MARKS.filter((mark) => marked.includes(`<${mark}>`))
  const results = messages
    .slice(at + 1)
    .flatMap((message) =>
      Array.isArray(message.content)
        ? message.content.filter((part: { type: string }) => part.type === 'tool_result')
        : [],
    ).length
  const next = Array.isArray(json.tools) ? names[results] : undefined
  const last = text(messages.at(-1) ?? { content: '' }).toLowerCase()
  const kind = at < 0 || last.includes('summar') ? 'other' : 'main'
  if (next === 'agent') {
    const input = {
      description: 'Check',
      prompt: '<sub> Say hi.',
      subagent_type: 'general-purpose',
      run_in_background: false,
    }
    return { tool: { name: 'Agent', input }, kind }
  }
  if (next && COMMANDS[next])
    return { tool: { name: 'Bash', input: { command: COMMANDS[next], description: next } }, kind }
  return { tool: null, kind }
}

/** The stand-in. Every answer used 1,000 tokens in, 500 from the cache, 200 into it, and 50 out. */
function api(): void {
  const server = https.createServer(
    { key: readFileSync('/tmp/lab-key.pem'), cert: readFileSync('/tmp/lab-cert.pem') },
    (request, response) => {
      let body = ''
      request.on('data', (chunk) => {
        body += chunk
      })
      request.on('end', () => {
        const key = String(request.headers['x-api-key'] ?? '')
        const named =
          key === REAL ? 'real' : key === OWN ? 'own' : key.startsWith('vecdo-turn-') ? 'turn' : key || 'none'
        const json = body && request.url?.startsWith('/v1/messages') ? JSON.parse(body) : {}
        const { tool, kind } = answerTo(json)
        appendFileSync(HEARD, `${JSON.stringify({ method: request.method, url: request.url, key: named, kind })}\n`)
        if (key !== REAL && key !== OWN) {
          response.writeHead(401, { 'content-type': 'application/json' })
          response.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
          return
        }
        const input = json.big === true ? 400_000 : 1000
        const usage = {
          input_tokens: input,
          output_tokens: 1,
          cache_read_input_tokens: 500,
          cache_creation_input_tokens: 200,
        }
        const block = tool
          ? { type: 'tool_use', id: `toolu_${Date.now()}`, name: tool.name, input: {} }
          : { type: 'text', text: '' }
        const delta = tool
          ? { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) }
          : { type: 'text_delta', text: kind === 'sub' ? 'hi from the subagent' : 'done' }
        const message = { id: 'msg_1', type: 'message', role: 'assistant', model: json.model, content: [], usage }
        const stop = tool ? 'tool_use' : 'end_turn'
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.end(
          sse([
            { type: 'message_start', message: { ...message, stop_reason: null, stop_sequence: null } },
            { type: 'content_block_start', index: 0, content_block: block },
            { type: 'content_block_delta', index: 0, delta },
            { type: 'content_block_stop', index: 0 },
            { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 50 } },
            { type: 'message_stop' },
          ]),
        )
      })
    },
  )
  server.listen(443, '0.0.0.0', () => writeFileSync('/tmp/api-ready', ''))
}

const failed: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed.push(what)
}

/** All tokens in the usage of the models that Claude Code reports, like `model_usage` of "get_usage". */
function reported(models: unknown): number | null {
  if (!models || typeof models !== 'object') return null
  let total = 0
  for (const used of Object.values(models) as Record<string, number>[]) {
    total += (used.inputTokens ?? 0) + (used.outputTokens ?? 0)
    total += (used.cacheReadInputTokens ?? 0) + (used.cacheCreationInputTokens ?? 0)
  }
  return total
}

async function main(): Promise<void> {
  mkdirSync(HOME, { recursive: true })
  mkdirSync('/tmp/work', { recursive: true })
  const account: Account = {
    ...{ id: 'key-1', family: 'claude', label: 'Lab key', home: HOME, kind: 'key', budget: 5, spent: 0 },
    ...{ keyHint: '-xyz', createdAt: Date.now(), info: null },
  }
  const adapter = new ClaudeAdapter({ guard: (command) => command, historyDir: '/tmp/history', linkDir: '/tmp/links' })
  const proxy = new KeyProxy()

  /** One turn as the runner starts it, with what the stand-in hands out, in a new conversation or in `session`. */
  const turn = async (marks: string[], { session = null as string | null, text = '' } = {}) => {
    const grant = await proxy.grant({ api: ANTHROPIC_API, account: account.id, key: REAL, left: () => 5 })
    const lines: string[] = []
    const input = {
      ...{ account, model: 'claude-sonnet-4-5', effort: null, instructions: 'A check of Vecdo.', attachments: [] },
      key: { url: grant.url, token: grant.token, left: 5, heard: grant.heard },
      text: text || `Run the commands with Bash, one by one. ${marks.map((name) => `<${name}>`).join(' ')}`,
      ...{ withoutConversation: '', cwd: '/tmp/work', writable: [], readOnly: false },
      session: session ? { id: session, account } : null,
      ...{ skills: { user: null, project: null, builtin: null }, hub: null, direct: [] },
      useTool: async () => ({ allowed: true }),
      ask: async () => '',
      permit: async () => ({ allowed: true }),
      // What the CLI says, with what the commands printed in the results of the tools.
      log: (line: string) => lines.push(line),
    } as unknown as TurnInput
    const events: AgentEvent[] = []
    for await (const event of adapter.run(input).events) {
      events.push(event)
      if (event.type === 'turn.finished' || event.type === 'turn.failed') break
    }
    grant.revoke()
    // What Claude Code said it used: before the message, and at the end of the run.
    const said = lines.flatMap((line) => {
      if (!line.includes('"model_usage"')) return []
      const total = reported(JSON.parse(line).response?.response?.session?.model_usage)
      return total === null ? [] : [total]
    })
    const result = lines.map((line) => JSON.parse(line)).find((message) => message.type === 'result')
    const counted = tokensOf(grant.used())
    const ended = events.at(-1)
    const id = events.find((event) => event.type === 'session.started')
    return {
      ...{ events, grant, lines, counted, ended, said, result },
      session: id?.type === 'session.started' ? id.nativeSessionId : null,
    }
  }

  // A turn as usual.
  const first = await turn(['first'])
  const ran = first.lines.filter((line) => line.includes('tool_result')).join('\n')
  console.log(`The command said: ${ran.match(/files: \d+|own key: \d+|inherited: \d+/g)?.join(', ')}`)
  const heard = readFileSync(HEARD, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  console.log(`The API heard: ${JSON.stringify(heard)}`)
  const real = heard.filter(({ url, key }) => url.startsWith('/v1/messages') && key === 'real')
  check(first.ended?.type === 'turn.finished', 'a turn as usual ends as usual, with a command in between')
  check(
    heard.every(({ key }) => key !== 'turn'),
    'the API never gets the key of the turn',
  )
  check(real.length === 2, 'both requests of the CLI reach the API with the real key')
  check(/files: 403/.test(ran), 'the key of the turn cannot reach the files of the account')
  check(
    /own key: 200/.test(ran) && heard.some(({ key }) => key === 'own'),
    'an app of the project with a key of its own goes on as it is',
  )
  check(
    /inherited: 0/.test(ran),
    'the commands of the agent inherit no key, neither ANTHROPIC_API_KEY nor the turn key',
  )
  check(first.grant.stopped() === null, 'the watch stays quiet when only the CLI uses the key')
  check(readdirSync(`${HOME}/turn-keys`).length === 0, 'the file with the key of the turn is gone with the turn')
  const after = await fetch(`${first.grant.url}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': first.grant.token },
    body: '{}',
  })
  check(after.status === 401, 'after the turn its key is refused')

  // A turn whose command uses the key of the turn itself: what Claude Code says it used after each tool finds it.
  const second = await turn(['misuse', 'second'])
  check(
    second.ended?.type === 'turn.failed' && second.grant.stopped() === 'someone else',
    'a command that uses the key of the turn stops the turn',
  )
  check(
    !second.events.some((event) => event.type === 'text.delta' && event.text.includes('done')),
    'and the turn goes no further',
  )

  // What Claude Code does besides: a subagent, a conversation that goes on, and one that it compacts. The watch only
  // stays quiet when Claude Code reports all that it sends.
  const runs = {
    'a subagent': await turn(['agent']),
    'a conversation that goes on': await turn(['second'], { session: first.session }),
    'a conversation that Claude Code compacts': await turn([], { session: first.session, text: '/compact' }),
  }
  for (const [what, run] of Object.entries(runs)) {
    const [before = 0] = run.said
    const end = reported(run.result?.modelUsage) ?? 0
    console.log(
      `${what}: ${run.ended?.type}, the proxy counted ${run.counted}, Claude Code said ${run.said.join(' → ')}, its result ${end}`,
    )
    check(
      run.ended?.type === 'turn.finished' && run.grant.stopped() === null,
      `${what}: the turn ends as usual, the watch stays quiet`,
    )
    check(run.counted > 0 && run.counted === end - before, `${what}: Claude Code reports all that went through`)
  }
  const kinds = readFileSync(HEARD, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).kind)
  check(kinds.includes('sub'), 'the subagent asked the model through the proxy')

  await proxy.close()
  console.log(failed.length === 0 ? 'All good.' : `${failed.length} failed.`)
  process.exitCode = failed.length === 0 ? 0 : 1
}

if (process.argv[2] === 'api') api()
else await main()
