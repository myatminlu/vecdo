// The real Claude Code through Vecdo's proxy, as the engine uses it with an API key, to a stand-in of api.anthropic.com
// over TLS. Runs in the container of scripts/key-proxy-container.sh, never on the computer itself: a CLI with a home of
// its own there makes the system ask for a keychain.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import https from 'node:https'
import { ANTHROPIC_API } from '../apps/engine/src/adapters/claude.ts'
import { KeyProxy, type Usage } from '../apps/engine/src/key-proxy.ts'

const REAL = 'sk-ant-api03-REALREALREALREALREALREALREALREALREALREAL-xyz'
const OWN = 'sk-ant-api03-PROJECTOWNKEY-of-an-app-of-the-project'
const heard: { method: string; url: string; key: string }[] = []
const failed: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed.push(what)
}

// What the agent runs: the files of the account with the key of the turn, and an app of the project with its own key.
const COMMAND = [
  'echo "files: $(curl -s -o /dev/null -w %{http_code} -H "x-api-key: $VECDO_TURN_KEY" $ANTHROPIC_BASE_URL/v1/files)"',
  `echo "own key: $(curl -s -o /dev/null -w %{http_code} -X POST -H "x-api-key: ${OWN}" -H content-type:application/json -d '{"model":"claude-haiku-4-5","max_tokens":5,"messages":[]}' $ANTHROPIC_BASE_URL/v1/messages)"`,
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a variable of the shell
  'echo "ANTHROPIC_API_KEY: ${ANTHROPIC_API_KEY:+set}"',
].join('; ')

const sse = (events: object[]) =>
  events.map((data) => `event: ${(data as { type: string }).type}\ndata: ${JSON.stringify(data)}\n\n`).join('')

/** The stand-in: first a command for the Bash tool, then "done". Every answer used 1000 tokens in and 50 out. */
const api = https.createServer(
  { key: readFileSync('/tmp/lab-key.pem'), cert: readFileSync('/tmp/lab-cert.pem') },
  (request, response) => {
    let body = ''
    request.on('data', (chunk) => {
      body += chunk
    })
    request.on('end', () => {
      const key = String(request.headers['x-api-key'] ?? '')
      const named = key === REAL ? 'real' : key === OWN ? 'own' : key.startsWith('vecdo-turn-') ? 'turn' : key || 'none'
      heard.push({ method: request.method ?? '', url: request.url ?? '', key: named })
      if (key !== REAL && key !== OWN) {
        response.writeHead(401, { 'content-type': 'application/json' })
        response.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
        return
      }
      const json = body ? JSON.parse(body) : {}
      const last = json.messages?.at(-1)
      const answered =
        Array.isArray(last?.content) && last.content.some((part: { type: string }) => part.type === 'tool_result')
      const done = !Array.isArray(json.tools) || answered
      const usage = { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
      const block = done
        ? { type: 'text', text: '' }
        : { type: 'tool_use', id: `toolu_${Date.now()}`, name: 'Bash', input: {} }
      const delta = done
        ? { type: 'text_delta', text: 'done' }
        : { type: 'input_json_delta', partial_json: JSON.stringify({ command: COMMAND, description: 'Try the proxy' }) }
      const message = { id: 'msg_1', type: 'message', role: 'assistant', model: json.model, content: [], usage }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(
        sse([
          { type: 'message_start', message: { ...message, stop_reason: null, stop_sequence: null } },
          { type: 'content_block_start', index: 0, content_block: block },
          { type: 'content_block_delta', index: 0, delta },
          { type: 'content_block_stop', index: 0 },
          {
            type: 'message_delta',
            delta: { stop_reason: done ? 'end_turn' : 'tool_use' },
            usage: { output_tokens: 50 },
          },
          { type: 'message_stop' },
        ]),
      )
    })
  },
)
await new Promise<void>((resolve) => api.listen(443, '0.0.0.0', resolve))

// As the runner and the Claude adapter do it.
const proxy = new KeyProxy()
const counted: Usage[] = []
const grant = await proxy.grant({
  api: ANTHROPIC_API,
  key: REAL,
  left: () => 5,
  onUsage: (usage) => counted.push(usage),
})
const settings = JSON.stringify({ env: { ANTHROPIC_BASE_URL: grant.url }, apiKeyHelper: 'printenv VECDO_TURN_KEY' })
const script = [
  'cd /tmp/work &&',
  `env HOME=/home/node CLAUDE_CONFIG_DIR=/tmp/cfg CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 DISABLE_AUTOUPDATER=1 VECDO_TURN_KEY=${grant.token}`,
  "timeout 120 claude -p 'Try the proxy with Bash, then say done.' --output-format stream-json --verbose",
  `--model claude-sonnet-4-5 --permission-mode bypassPermissions --setting-sources project --strict-mcp-config --settings '${settings}'`,
].join(' ')
// Not as root, which Claude Code refuses to run without permissions.
const output = await new Promise<string>((resolve) => {
  const child = spawn('su', ['node', '-s', '/bin/bash', '-c', script], { stdio: ['ignore', 'pipe', 'inherit'] })
  let text = ''
  child.stdout.on('data', (chunk) => {
    text += chunk
  })
  child.on('close', () => resolve(text))
})

// biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI
const messages: any[] = output
  .split('\n')
  .filter((line) => line.startsWith('{'))
  .map((line) => JSON.parse(line))
const init = messages.find((message) => message.type === 'system' && message.subtype === 'init')
const result = messages.find((message) => message.type === 'result')
const ran = messages
  .filter((message) => message.type === 'user')
  .flatMap((message) => message.message.content)
  .filter((part) => part.type === 'tool_result')
  .map((part) => String(part.content))
  .join('\n')
console.log(`Claude Code ${messages.find((message) => message.claude_code_version)?.claude_code_version ?? ''}`)
console.log(`The command of the agent said:\n${ran}`)
console.log(`The API heard: ${JSON.stringify(heard)}`)

check(init?.apiKeySource === 'apiKeyHelper', 'the CLI takes the key of the turn from its helper')
check(result?.subtype === 'success' && result?.result === 'done', 'the turn ends as usual, with a command in between')
check(
  heard.every(({ key }) => key !== 'turn'),
  'the API never gets the key of the turn',
)
const asked = heard.filter(({ url, key }) => url.startsWith('/v1/messages') && key === 'real')
check(asked.length === 2, 'both requests of the CLI reach the API with the real key')
check(/files: 403/.test(ran), 'the key of the turn cannot reach the files of the account')
check(/own key: 200/.test(ran), 'an app of the project with a key of its own goes on as it is')
check(heard.filter(({ key }) => key === 'own').length === 1, 'and the API gets that key, not the real one')
check(/ANTHROPIC_API_KEY:\s*$/m.test(ran), 'the commands of the agent inherit no ANTHROPIC_API_KEY')
// biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI
const reported = Object.values(result?.modelUsage ?? {}) as any[]
const sum = (name: string) => reported.reduce((total, usage) => total + (usage[name] ?? 0), 0)
const { usage } = grant.used()
check(
  usage.input === sum('inputTokens') && usage.output === sum('outputTokens') && counted.length === 2,
  `the proxy counted what the CLI says it used (${usage.input} in, ${usage.output} out)`,
)
grant.revoke()
const after = await fetch(`${grant.url}/v1/messages`, {
  method: 'POST',
  headers: { 'x-api-key': grant.token },
  body: '{}',
})
check(after.status === 401, 'after the turn its key is refused')
await proxy.close()
api.close()
console.log(failed.length === 0 ? 'All good.' : `${failed.length} failed.`)
process.exitCode = failed.length === 0 ? 0 : 1
