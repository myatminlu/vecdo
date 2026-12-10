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
import { KeyProxy } from '../apps/engine/src/key-proxy.ts'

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

const sse = (events: object[]) =>
  events.map((data) => `event: ${(data as { type: string }).type}\ndata: ${JSON.stringify(data)}\n\n`).join('')

/** The stand-in: the commands of the prompt one by one, then "done". Every answer used 1000 tokens in and 50 out. */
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
        appendFileSync(HEARD, `${JSON.stringify({ method: request.method, url: request.url, key: named })}\n`)
        if (key !== REAL && key !== OWN) {
          response.writeHead(401, { 'content-type': 'application/json' })
          response.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
          return
        }
        const json = body ? JSON.parse(body) : {}
        // The commands that the prompt names, one for each answer, after the tool results that came back so far.
        const prompt = JSON.stringify(json.messages?.[0]?.content ?? '')
        const wanted = Object.keys(COMMANDS).filter((name) => prompt.includes(`<${name}>`))
        const results = (json.messages ?? []).flatMap((message: { content: unknown }) =>
          Array.isArray(message.content)
            ? message.content.filter((part: { type: string }) => part.type === 'tool_result')
            : [],
        ).length
        const next = Array.isArray(json.tools) ? wanted[results] : undefined
        const input = json.big === true ? 400_000 : 1000
        const usage = {
          input_tokens: input,
          output_tokens: 1,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        }
        const block = next
          ? { type: 'tool_use', id: `toolu_${Date.now()}`, name: 'Bash', input: {} }
          : { type: 'text', text: '' }
        const delta = next
          ? { type: 'input_json_delta', partial_json: JSON.stringify({ command: COMMANDS[next], description: next }) }
          : { type: 'text_delta', text: 'done' }
        const message = { id: 'msg_1', type: 'message', role: 'assistant', model: json.model, content: [], usage }
        const stop = next ? 'tool_use' : 'end_turn'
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

async function main(): Promise<void> {
  mkdirSync(HOME, { recursive: true })
  mkdirSync('/tmp/work', { recursive: true })
  const account: Account = {
    ...{ id: 'key-1', family: 'claude', label: 'Lab key', home: HOME, kind: 'key', budget: 5, spent: 0 },
    ...{ keyHint: '-xyz', createdAt: Date.now(), info: null },
  }
  const adapter = new ClaudeAdapter({ guard: (command) => command, historyDir: '/tmp/history', linkDir: '/tmp/links' })
  const proxy = new KeyProxy()

  /** One turn as the runner starts it, with the commands that the stand-in hands out. */
  const turn = async (commands: string[]) => {
    const grant = await proxy.grant({ api: ANTHROPIC_API, account: account.id, key: REAL, left: () => 5 })
    const lines: string[] = []
    const input = {
      ...{ account, model: 'claude-sonnet-4-5', effort: null, instructions: 'A check of Vecdo.', attachments: [] },
      key: { url: grant.url, token: grant.token, left: 5, heard: grant.heard },
      text: `Run the commands with Bash, one by one. ${commands.map((name) => `<${name}>`).join(' ')}`,
      ...{ withoutConversation: '', cwd: '/tmp/work', writable: [], readOnly: false, session: null },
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
    return { events, grant, lines }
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
  check(first.events.at(-1)?.type === 'turn.finished', 'a turn as usual ends as usual, with a command in between')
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
    second.events.at(-1)?.type === 'turn.failed' && second.grant.stopped() === 'someone else',
    'a command that uses the key of the turn stops the turn',
  )
  check(
    !second.events.some((event) => event.type === 'text.delta' && event.text.includes('done')),
    'and the turn goes no further',
  )

  await proxy.close()
  console.log(failed.length === 0 ? 'All good.' : `${failed.length} failed.`)
  process.exitCode = failed.length === 0 ? 0 : 1
}

if (process.argv[2] === 'api') api()
else await main()
