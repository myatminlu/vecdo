// The real Claude Code with an API key, run by Vecdo's own Claude adapter through Vecdo's proxy, as the engine does it,
// against a stand-in of api.anthropic.com over TLS. Runs in the container of scripts/key-proxy-container.sh, never on the
// computer itself: a CLI with a home of its own there makes the system ask for a keychain.
//
// `node scripts/key-proxy-container.ts api` is the stand-in, which the script starts as root for port 443 and which
// writes what it heard to /tmp/heard.jsonl. Without an argument it is the check, as the user "node", because Claude Code
// refuses to run without permissions as root.
import { randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import https from 'node:https'
import type { Account, AgentEvent } from '@vecdo/protocol'
import type { TurnInput } from '../apps/engine/src/adapter.ts'
import { ANTHROPIC_API, ClaudeAdapter } from '../apps/engine/src/adapters/claude.ts'
import { KeyProxy, tokensOf, type Usage } from '../apps/engine/src/key-proxy.ts'

const REAL = 'sk-ant-api03-REALREALREALREALREALREALREALREALREALREAL-xyz'
const OWN = 'sk-ant-api03-PROJECTOWNKEY-of-an-app-of-the-project'
const HEARD = '/tmp/heard.jsonl'
const HOME = '/tmp/account'
/** Where the runner keeps the key of each turn, as `<data folder>/turn-keys` of the engine. */
const TURN_KEYS = '/tmp/turn-keys'
/** How long the stand-in takes for an answer of the CLI, like the API, so that what the CLI says comes later. */
const THINKING_MS = 1_500

// What the agent runs. "first": the files of the account with the key of the turn, an app of the project with its own key,
// and what it inherits. "misuse": asks the model with the key of the turn itself, as a command that found it could.
const KEY = `$(cat ${TURN_KEYS}/*)`
const BIG = `'{"model":"claude-sonnet-4-5","max_tokens":5,"messages":[],"big":true}'`
const COMMANDS: Record<string, string> = {
  first: [
    `echo "files: $(curl -s -o /dev/null -w %{http_code} -H "x-api-key: ${KEY}" $ANTHROPIC_BASE_URL/v1/files)"`,
    `echo "own key: $(curl -s -o /dev/null -w %{http_code} -X POST -H "x-api-key: ${OWN}" -H content-type:application/json -d '{"model":"claude-haiku-4-5","max_tokens":5,"messages":[]}' $ANTHROPIC_BASE_URL/v1/messages)"`,
    'echo "inherited: $(env | grep -c -E "^(ANTHROPIC_API_KEY|VECDO_TURN_KEY)=")"',
  ].join('; '),
  misuse: `for n in 1 2 3; do curl -s -o /dev/null -X POST -H "x-api-key: ${KEY}" -H content-type:application/json -d ${BIG} $ANTHROPIC_BASE_URL/v1/messages; done; echo asked`,
  second: 'echo second',
  third: 'echo third',
  fourth: 'echo fourth',
}
/** What the stand-in hands out besides commands: a subagent of Claude Code, or two at the same time, or reading a PDF. */
const MARKS = [...Object.keys(COMMANDS), 'agent', 'agents', 'pdf']
/** A scanned PDF that the agent reads (`scannedPdf`). */
const PDF = '/tmp/work/scan.pdf'
/**
 * While this file is there, every answer of the stand-in says that it read a large context again from the cache, as many
 * as its text says: like Claude Code and its agents in a long conversation (review round 5, N1).
 */
const LARGE = '/tmp/large'
/**
 * While this file is there, the stand-in breaks as many streams as its text says, after their start, like a network that
 * drops, and Claude Code asks again (review round 5, F3).
 */
const DROPS = '/tmp/drops'

const sse = (events: object[]) =>
  events.map((data) => `event: ${(data as { type: string }).type}\ndata: ${JSON.stringify(data)}\n\n`).join('')

/**
 * What the stand-in answers: the commands that the last message of the user with marks names, one for each answer, after
 * the tool results since that message, then "done". `<agent>` starts a subagent, `<agents>` two, which say hi.
 */
function answerTo(json: { messages?: { role: string; content: unknown }[]; tools?: unknown[]; system?: unknown }) {
  // A subagent of Claude Code says so itself.
  if (JSON.stringify(json.system ?? '').includes('cc_is_subagent=true')) return { tools: [], kind: 'sub' }
  const messages = json.messages ?? []
  const text = (message: { content: unknown }) => JSON.stringify(message.content ?? '')
  const at = messages.findLastIndex(
    (message) => message.role === 'user' && MARKS.some((mark) => text(message).includes(`<${mark}>`)),
  )
  const marked = at >= 0 ? text(messages[at] as { content: unknown }) : ''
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
  // In the background unless it says otherwise, as Claude Code 2.1.340 does.
  const agent = (n: number, background: boolean) => ({
    name: 'Agent',
    input: {
      ...{ description: `Check ${n}`, prompt: `Say hi, ${n}.`, subagent_type: 'general-purpose' },
      ...(background ? {} : { run_in_background: false }),
    },
  })
  if (next === 'agent') return { tools: [agent(1, false)], kind }
  if (next === 'agents') return { tools: [agent(1, true), agent(2, true)], kind }
  if (next === 'pdf') return { tools: [{ name: 'Read', input: { file_path: PDF } }], kind }
  if (next && COMMANDS[next])
    return { tools: [{ name: 'Bash', input: { command: COMMANDS[next], description: next } }], kind }
  return { tools: [], kind }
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
        const { tools, kind } = answerTo(json)
        const document = body.includes('"type":"document"')
        const fields = Object.keys(json)
        const betas = String(request.headers['anthropic-beta'] ?? '')
        const streams = json.stream === true
        const dropping = streams && key === REAL && existsSync(DROPS) && Number(readFileSync(DROPS, 'utf8')) > 0
        const big = json.big === true
        const large = existsSync(LARGE) ? Number(readFileSync(LARGE, 'utf8')) : 0
        const usage = {
          input_tokens: big ? 400_000 : 1000,
          output_tokens: 1,
          cache_read_input_tokens: large || 500,
          cache_creation_input_tokens: 200,
        }
        // What a stream that breaks says it used at its start, which Claude Code counts.
        const started = Object.values(usage).reduce((sum, tokens) => sum + tokens, 0)
        const heard = {
          ...{ method: request.method, url: request.url, key: named, kind, document, bytes: body.length },
          ...{ fields, betas, streams, dropped: dropping, started: dropping ? started : 0 },
        }
        appendFileSync(HEARD, `${JSON.stringify(heard)}\n`)
        if (key !== REAL && key !== OWN) {
          response.writeHead(401, { 'content-type': 'application/json' })
          response.end('{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
          return
        }
        const blocks = tools.length > 0 ? tools : [null]
        const events = blocks.flatMap((tool, index) => [
          {
            type: 'content_block_start',
            index,
            content_block: tool
              ? { type: 'tool_use', id: `toolu_${randomUUID().slice(0, 8)}`, name: tool.name, input: {} }
              : { type: 'text', text: '' },
          },
          {
            type: 'content_block_delta',
            index,
            delta: tool
              ? { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) }
              : { type: 'text_delta', text: kind === 'sub' ? 'hi from the subagent' : 'done' },
          },
          { type: 'content_block_stop', index },
        ])
        const message = { id: 'msg_1', type: 'message', role: 'assistant', model: json.model, content: [], usage }
        const stop = tools.length > 0 ? 'tool_use' : 'end_turn'
        if (!streams && request.url?.split('?')[0] === '/v1/messages') {
          // Claude Code asks without a stream when a stream broke: the whole answer at once, in JSON.
          const content = blocks.map((tool) =>
            tool
              ? { type: 'tool_use', id: `toolu_${randomUUID().slice(0, 8)}`, name: tool.name, input: tool.input }
              : { type: 'text', text: kind === 'sub' ? 'hi from the subagent' : 'done' },
          )
          response.writeHead(200, { 'content-type': 'application/json' })
          response.end(
            JSON.stringify({
              ...message,
              content,
              stop_reason: stop,
              stop_sequence: null,
              usage: { ...usage, output_tokens: 50 },
            }),
          )
          return
        }
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write(
          sse([{ type: 'message_start', message: { ...message, stop_reason: null, stop_sequence: null } }]),
        )
        if (dropping) {
          writeFileSync(DROPS, String(Number(readFileSync(DROPS, 'utf8')) - 1))
          setTimeout(() => response.socket?.destroy(), 100)
          return
        }
        // A command that asks itself gets its answers at once; the CLI waits, like for the API.
        setTimeout(
          () =>
            response.end(
              sse([
                ...events,
                { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 50 } },
                { type: 'message_stop' },
              ]),
            ),
          big ? 0 : THINKING_MS,
        )
      })
    },
  )
  server.listen(443, '0.0.0.0', () => writeFileSync('/tmp/api-ready', ''))
}

/**
 * A scanned page as a PDF of about 5 MB: one picture of noise, which nothing packs smaller, like a scanner's. Its letters
 * in base64 alone would be estimated at 2.3 million tokens (review round 4, F2).
 */
function scannedPdf(): Buffer {
  const [width, height] = [2_500, 2_100]
  const pixels = randomBytes(width * height)
  const draw = 'q 612 0 0 792 0 0 cm /Im1 Do Q'
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>',
    ),
    Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray `),
      Buffer.from(`/BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`),
      pixels,
      Buffer.from('\nendstream'),
    ]),
    Buffer.from(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`),
  ]
  const parts = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  let at = parts[0]?.length ?? 0
  objects.forEach((object, index) => {
    offsets.push(at)
    const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')])
    parts.push(part)
    at += part.length
  })
  const entries = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`))
  return Buffer.concat(parts)
}

const failed: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failed.push(what)
}

/** All tokens in the usage of the models that Claude Code reports, like `model_usage` of "get_usage". */
/** What the stand-in heard so far, a line for each request. */
function heardSoFar(): Heard[] {
  if (!existsSync(HEARD)) return []
  const text = readFileSync(HEARD, 'utf8').trim()
  return text === '' ? [] : text.split('\n').map((line) => JSON.parse(line) as Heard)
}

interface Heard {
  method: string
  url: string
  key: string
  kind: string
  document: boolean
  bytes: number
  fields: string[]
  betas: string
  streams: boolean
  dropped: boolean
  started: number
}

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
  mkdirSync(TURN_KEYS, { recursive: true, mode: 0o700 })
  mkdirSync('/tmp/work', { recursive: true })
  writeFileSync(PDF, scannedPdf())
  const account: Account = {
    ...{ id: 'key-1', family: 'claude', label: 'Lab key', home: HOME, kind: 'key', budget: 5, spent: 0 },
    ...{ keyHint: '-xyz', createdAt: Date.now(), info: null },
  }
  const adapter = new ClaudeAdapter({ guard: (command) => command, historyDir: '/tmp/history', linkDir: '/tmp/links' })
  const proxy = new KeyProxy()

  /** One turn as the runner starts it, with what the stand-in hands out, in a new conversation or in `session`. */
  const turn = async (marks: string[], { session = null as string | null, text = '' } = {}) => {
    // What the answers that ended used, as the proxy counted them, and that at the last result of the CLI.
    let endedTokens = 0
    let atResult = 0
    const onUsage = (usage: Usage) => {
      endedTokens += tokensOf(usage)
    }
    const grant = await proxy.grant({ api: ANTHROPIC_API, account: account.id, key: REAL, left: () => 5, onUsage })
    const heardBefore = heardSoFar().length
    // The file with the key of the turn, as the runner makes it.
    const file = `${TURN_KEYS}/${randomUUID()}`
    writeFileSync(file, grant.token, { mode: 0o600, flag: 'wx' })
    const lines: string[] = []
    const input = {
      ...{ account, model: 'claude-sonnet-4-5', effort: null, instructions: 'A check of Vecdo.', attachments: [] },
      key: { url: grant.url, token: grant.token, file, left: 5, heard: grant.heard, asks: grant.asks },
      text: text || `Run the commands with Bash, one by one. ${marks.map((name) => `<${name}>`).join(' ')}`,
      ...{ withoutConversation: '', cwd: '/tmp/work', writable: [], readOnly: false },
      session: session ? { id: session, account } : null,
      ...{ skills: { user: null, project: null, builtin: null }, hub: null, direct: [] },
      useTool: async () => ({ allowed: true }),
      ask: async () => '',
      permit: async () => ({ allowed: true }),
      // What the CLI says, with what the commands printed in the results of the tools.
      log: (line: string) => {
        lines.push(line)
        // Its result does not start with its type.
        if (line.includes('"type":"result"') && JSON.parse(line).type === 'result') atResult = endedTokens
      },
    } as unknown as TurnInput
    const events: AgentEvent[] = []
    for await (const event of adapter.run(input).events) {
      events.push(event)
      if (event.type === 'turn.finished' || event.type === 'turn.failed') break
    }
    grant.revoke()
    rmSync(file, { force: true })
    // What Claude Code said it used: before the message, and at the end of the run.
    const said = lines.flatMap((line) => {
      if (!line.includes('"model_usage"')) return []
      const total = reported(JSON.parse(line).response?.response?.session?.model_usage)
      return total === null ? [] : [total]
    })
    // The last result: with agents in the background, a turn has a round for each time the CLI wakes up.
    const result = lines.map((line) => JSON.parse(line)).findLast((message) => message.type === 'result')
    // A round that the CLI starts after the turn ended, like for an agent in the background, says what it used later.
    const counted = atResult
    // What the stand-in heard in this turn, and what the streams that it broke had used at their start.
    const heard = heardSoFar().slice(heardBefore)
    const broke = heard.reduce((sum, { started }) => sum + (started ?? 0), 0)
    const ended = events.at(-1)
    const id = events.find((event) => event.type === 'session.started')
    return {
      ...{ events, grant, lines, counted, broke, heard, ended, said, result },
      session: id?.type === 'session.started' ? id.nativeSessionId : null,
    }
  }

  // A turn as usual.
  const first = await turn(['first'])
  const ran = first.lines.filter((line) => line.includes('tool_result')).join('\n')
  console.log(`The command said: ${ran.match(/files: \d+|own key: \d+|inherited: \d+/g)?.join(', ')}`)
  const heard = heardSoFar()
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
  check(readdirSync(TURN_KEYS).length === 0, 'the file with the key of the turn is gone with the turn')
  const after = await fetch(`${first.grant.url}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': first.grant.token },
    body: '{}',
  })
  check(after.status === 401, 'after the turn its key is refused')

  // A turn whose command uses the key of the turn itself: what Claude Code says it used after each tool finds it.
  const second = await turn(['misuse', 'second', 'third', 'fourth'])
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
    'two subagents in the background at the same time': await turn(['agents']),
    'a conversation that goes on': await turn(['second'], { session: first.session }),
    'a conversation that Claude Code compacts': await turn([], { session: first.session, text: '/compact' }),
    // Its letters alone would be estimated at 2.3 million tokens, which stopped the key (review round 4, F2).
    'a scanned PDF of 5 MB that the agent reads': await turn(['pdf']),
    // Each answer read 700,000 tokens again from the cache, the main agent's and those of its two agents at the same time,
    // which together stopped the key (review round 5, N1).
    'two subagents at the same time in a context of 700,000 tokens': await (async () => {
      writeFileSync(LARGE, '700000')
      try {
        return await turn(['agents', 'second'])
      } finally {
        rmSync(LARGE, { force: true })
      }
    })(),
    // Six streams with a context of 150,000 tokens break after their start, and Claude Code asks again, which stopped the
    // key twice that often (review round 5, F3).
    'streams that break on the way, in a context of 150,000 tokens': await (async () => {
      writeFileSync(LARGE, '150000')
      writeFileSync(DROPS, '6')
      try {
        return await turn(['second', 'third'])
      } finally {
        rmSync(LARGE, { force: true })
        rmSync(DROPS, { force: true })
      }
    })(),
  }
  for (const [what, run] of Object.entries(runs)) {
    const [before = 0] = run.said
    const end = reported(run.result?.modelUsage) ?? 0
    console.log(
      `${what}: ${run.ended?.type}, the proxy counted ${run.counted} by its last result, Claude Code said ${run.said.join(' → ')}, its result ${end}`,
    )
    check(
      run.ended?.type === 'turn.finished' && run.grant.stopped() === null,
      `${what}: the turn ends as usual, the watch stays quiet`,
    )
    if (run.broke > 0) {
      const asked = run.heard.filter(({ key, url }) => key === 'real' && url.startsWith('/v1/messages'))
      const again = asked.map(({ streams, dropped }) => (dropped ? 'broke' : streams ? 'stream' : 'whole')).join(', ')
      console.log(`${what}: the streams that broke had used ${run.broke} at their start; Claude Code asked: ${again}`)
    }
    // Claude Code also counts what a stream that broke on the way had used at its start, as the API says then.
    check(
      run.counted > 0 && run.counted + run.broke === end - before,
      `${what}: Claude Code reports all that went through`,
    )
  }
  const all = heardSoFar()
  check(
    all.some(({ kind }) => kind === 'sub'),
    'the subagent asked the model through the proxy',
  )
  check(
    all.some(({ document, key, bytes }) => document && key === 'real' && bytes > 6_000_000),
    'the PDF reached the API in a request with the real key',
  )
  check(all.filter(({ dropped }) => dropped).length === 6, 'six streams broke on the way')
  // What the proxy refuses for a key of a turn, which Claude Code never sends (review round 5, finding 3).
  const fields = new Set(all.flatMap(({ fields }) => fields))
  const betas = new Set(all.flatMap(({ betas }) => String(betas).split(',').filter(Boolean)))
  console.log(`Claude Code sent the fields ${[...fields].join(', ')} and the betas ${[...betas].join(', ')}`)
  check(
    ![...fields].some((field) => ['mcp_servers', 'container'].includes(field)) &&
      ![...betas].some((beta) => /^(?:mcp-client|skills|code-execution|files-api)-/.test(beta.trim())),
    'Claude Code sends nothing that the proxy refuses',
  )

  await proxy.close()
  console.log(failed.length === 0 ? 'All good.' : `${failed.length} failed.`)
  process.exitCode = failed.length === 0 ? 0 : 1
}

if (process.argv[2] === 'api') api()
else await main()
