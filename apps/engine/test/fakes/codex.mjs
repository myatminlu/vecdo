// Behaves like the parts of the Codex CLI that the engine uses. The message and the name of the login folder decide
// what happens.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const home = process.env.CODEX_HOME
const say = (message) => console.log(JSON.stringify(message))
const rollout = (id) => globSync(join(home, `sessions/*/*/*/rollout-*-${id}.jsonl`))[0]
const complete = (status, error = null) =>
  say({ method: 'turn/completed', params: { turn: { id: 'turn', status, error } } })

const limited = home.endsWith('-limited')
const signedIn = !home.endsWith('-signed-out') || existsSync(join(home, 'signed-in'))

if (process.argv[2] === 'login') {
  writeFileSync(join(home, 'signed-in'), '')
  process.exit(0)
}

const methods = {
  'model/list': () => ({ data: [{ model: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', isDefault: true }] }),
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
  'thread/resume': ({ threadId }) => {
    if (!rollout(threadId)) throw new Error(`no rollout found for thread id ${threadId}`)
    return { thread: { id: threadId } }
  },
  'turn/start': ({ threadId, input }) => {
    const request = input[0].text
    setImmediate(() => {
      if (request === 'question') say({ id: 'q1', method: 'item/tool/requestUserInput', params: {} })
      else if (request === 'half the work') {
        appendFileSync(rollout(threadId), 'half done\n')
        say({ method: 'item/agentMessage/delta', params: { itemId: 'm0', delta: 'half done' } })
        complete('failed', { message: 'You have hit your usage limit', codexErrorInfo: 'usageLimitExceeded' })
      } else if (request === 'limit' || limited)
        complete('failed', { message: 'You have hit your usage limit', codexErrorInfo: 'usageLimitExceeded' })
      else if (request !== 'wait') {
        appendFileSync(rollout(threadId), `${request}\n`)
        say({ method: 'item/started', params: { item: { type: 'agentMessage', id: 'm1', text: '' } } })
        const all = readFileSync(rollout(threadId), 'utf8').trim().split('\n').join('|')
        say({ method: 'item/agentMessage/delta', params: { itemId: 'm1', delta: all } })
        complete('completed')
      }
    })
    return { turn: { id: 'turn' } }
  },
  'turn/interrupt': () => {
    setImmediate(() => complete('interrupted'))
    return {}
  },
}

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, error } = JSON.parse(line)
  if (error) complete('failed', { message: `No answer: ${error.message}` })
  if (!method || id === undefined) continue
  try {
    say({ id, result: methods[method](params) })
  } catch (problem) {
    say({ id, error: { code: -32600, message: problem.message } })
  }
}
