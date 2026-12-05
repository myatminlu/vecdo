import { copyFileSync, globSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { Account, AccountInfo, AgentEvent, LimitWindow, ToolKind } from '@vecdo/protocol'
import { type AgentAdapter, type AgentRun, CONVERSATION_LOST, type TurnInput } from '../adapter.ts'
import { AgentProcess, cleanEnv, findCli, runLogin } from '../agent-process.ts'
import type { Guard } from '../guard.ts'
import { withoutShell, withoutWay } from '../shell.ts'
import { TextBlocks } from './text.ts'

interface Options {
  guard: Guard
  /** The CLI to start. Found automatically when empty. */
  command?: string[]
}

const STOP_GRACE_MS = 5_000
const CHECK_TIMEOUT_MS = 20_000

// biome-ignore lint/suspicious/noExplicitAny: the format belongs to the CLI and changes between versions
type Json = any

export class CodexAdapter implements AgentAdapter {
  readonly #options: Options

  constructor(options: Options) {
    this.#options = options
  }

  run(input: TurnInput): AgentRun {
    let server: AppServer | undefined
    let interrupt: (() => void) | undefined
    const start = () => {
      const command = this.#options.guard(this.#command(), [input.cwd, ...input.writable, codexHome(input.account)])
      server = new AppServer(command, input.cwd, input.account)
      return server
    }
    return {
      events: follow(start, input, (stop) => {
        interrupt = stop
      }),
      stop() {
        if (!interrupt) server?.process.kill() // it has not heard the message yet
        interrupt?.()
        setTimeout(() => server?.process.kill(), STOP_GRACE_MS).unref()
      },
    }
  }

  async check(account: Account): Promise<AccountInfo> {
    const server = new AppServer(this.#command(), homedir(), account)
    const timer = setTimeout(() => server.process.kill(), CHECK_TIMEOUT_MS)
    const listening = server.listen(() => {})
    try {
      await server.initialize()
      const login = await server.account()
      if (!login) return { signedIn: false, email: null, plan: null, models: [], limits: [] }
      const [models, usage] = await Promise.all([
        server.call('model/list', {}),
        server.call('account/rateLimits/read', {}).catch(() => null), // an API key has no limits
      ])
      return codexInfo(login, models, usage)
    } finally {
      clearTimeout(timer)
      await server.process.finish(2_000)
      await listening
    }
  }

  async login(account: Account): Promise<void> {
    await runLogin([...this.#cli(), 'login'], env(account))
  }

  #cli(): string[] {
    return this.#options.command ?? [findCli('codex')]
  }

  #command(): string[] {
    const settings = [
      'features.default_mode_request_user_input=true', // without it the agent has no tool to ask the user something
      'project_doc_fallback_filenames=["CLAUDE.md"]', // for projects without an AGENTS.md
    ]
    return [...this.#cli(), 'app-server', ...settings.flatMap((setting) => ['-c', setting])]
  }
}

async function* follow(
  start: () => AppServer,
  input: TurnInput,
  onInterrupt: (stop: () => void) => void,
): AsyncGenerator<AgentEvent> {
  const sessionId = input.session ? bringSession(input.session, input.account) : null
  const server = start()
  const parse = codexParser(input.cwd)
  const events: AgentEvent[] = []
  let wake = () => {}
  const push = (more: AgentEvent[]) => {
    events.push(...more)
    wake()
  }
  let ended = false
  let thread: Thread | undefined
  server.onRequest = (message) => answerRequest(message, input, (text) => thread?.steer(text).catch(() => {}))
  const listening = server
    .listen((line, message) => {
      if (!message.method?.endsWith('/delta')) input.log(line) // the full text follows in one piece
      if (thread?.handle(message) !== 'goes on') push(parse(message))
    })
    .finally(() => {
      ended = true
      wake()
    })

  const begin = async () => {
    await server.initialize()
    if (!(await server.account())) {
      // Without a login Codex would try again and again for half a minute.
      push([{ type: 'turn.failed', reason: 'auth', message: `${input.account.label} is not signed in to Codex` }])
      return
    }
    const options = {
      cwd: input.cwd,
      model: input.model,
      developerInstructions: input.instructions,
      // The guard protects the files. Its sandbox and the one of Codex cannot be used together.
      sandbox: 'danger-full-access',
      // Codex asks us before commands. With the other policies it does not, when there is no sandbox of its own.
      approvalPolicy: 'untrusted',
    }
    const answer = sessionId
      ? await server.call('thread/resume', { threadId: sessionId, ...options })
      : await server.call('thread/start', options)
    if (input.session && !sessionId) push([{ type: 'notice', text: CONVERSATION_LOST }])
    thread = new Thread(server, answer.thread.id, input, (event) => push([event]))
    onInterrupt(() => thread?.interrupt())
    await thread.say(sessionId ? input.text : input.withoutConversation + input.text)
  }
  let problem: unknown
  begin().catch((error) => {
    problem = error
    server.process.kill()
  })

  for (;;) {
    const event = events.shift()
    if (event?.type === 'turn.finished' || event?.type === 'turn.failed') {
      await server.process.finish()
      await listening
      yield event
      return
    }
    if (event) yield event
    else if (ended) throw problem ?? new Error(server.process.stderr.trim() || 'Codex ended without a result')
    else await new Promise<void>((resolve) => (wake = resolve))
  }
}

/**
 * The turns of Codex that belong to one turn of ours. Codex can ask something and go on without the answer. When it has
 * nothing left to do before the answer comes, its turn ends, and the answer starts the next one.
 */
class Thread {
  readonly #server: AppServer
  readonly #id: string
  readonly #input: TurnInput
  readonly #tell: (event: AgentEvent) => void
  #started = false
  #turnId: string | null = null
  #openQuestions = 0

  constructor(server: AppServer, id: string, input: TurnInput, tell: (event: AgentEvent) => void) {
    this.#server = server
    this.#id = id
    this.#input = input
    this.#tell = tell
  }

  /** Follows what Codex reports. Says when the end of its turn is not the end of ours. */
  handle({ method, params }: Json): 'goes on' | undefined {
    if (method === 'turn/started') {
      // From now on this account has the newest version of the conversation.
      if (!this.#started) this.#tell({ type: 'session.started', nativeSessionId: this.#id })
      this.#started = true
      this.#turnId = params.turn.id
    }
    if (method === 'item/completed') for (const question of params.item.questions ?? []) this.#ask(question)
    if (method !== 'turn/completed') return undefined
    if (params.turn.id !== this.#turnId) return 'goes on' // an answer has already started the next one
    this.#turnId = null
    return params.turn.status === 'completed' && this.#openQuestions > 0 ? 'goes on' : undefined
  }

  /** Gives the agent a message while it works. Fails when it has just ended. */
  async steer(text: string): Promise<void> {
    if (!this.#turnId) throw new Error('No turn is running')
    const input = [{ type: 'text', text }]
    await this.#server.call('turn/steer', { threadId: this.#id, expectedTurnId: this.#turnId, input })
  }

  async say(text: string): Promise<void> {
    await this.#server.call('turn/start', { threadId: this.#id, input: [{ type: 'text', text }] })
  }

  interrupt(): void {
    if (this.#turnId) {
      this.#server.call('turn/interrupt', { threadId: this.#id, turnId: this.#turnId }).catch(() => {})
    } else this.#tell({ type: 'turn.failed', reason: 'other', message: 'Interrupted' })
  }

  async #ask({ title, options }: { title: string; options?: string[] }): Promise<void> {
    this.#openQuestions++
    try {
      const choices = (options ?? []).map((label) => ({ label, description: null }))
      const answer = await this.#input.ask({ title, detail: null, options: choices, multiple: false })
      const text = `The answer to your question "${title}": ${answer}`
      const inTime = await this.steer(text).then(
        () => true,
        () => false,
      )
      if (!inTime) await this.say(text)
      this.#openQuestions--
      // Codex used the answer and ended before we heard that it has arrived.
      if (inTime && !this.#turnId && this.#openQuestions === 0) this.#tell({ type: 'turn.finished' })
    } catch {
      // The turn is being stopped, or Codex has ended. Both are noticed elsewhere.
    }
  }
}

/** Codex wants to run a command, change files or ask the user something. */
async function answerRequest(
  { method, params }: Json,
  { ask, permit }: TurnInput,
  steer: (text: string) => void,
): Promise<Json> {
  switch (method) {
    case 'item/fileChange/requestApproval':
      return { decision: 'accept' }
    case 'item/commandExecution/requestApproval': {
      const permission = await permit(params.command ?? '', params.cwd ?? undefined)
      if (permission.allowed) return { decision: 'accept' }
      steer(permission.message) // the answer itself has no place for the reason
      return { decision: 'decline' }
    }
    case 'item/tool/requestUserInput': {
      const answers = params.questions.map(async (q: Json) => {
        const options = (q.options ?? []).map((o: Json) => ({ label: o.label, description: o.description ?? null }))
        return [q.id, { answers: [await ask({ title: q.question, detail: null, options, multiple: false })] }]
      })
      return { answers: Object.fromEntries(await Promise.all(answers)) }
    }
  }
  throw new Error(`Not supported by this client: ${method}`)
}

/** `codex app-server`, which speaks JSON-RPC in lines. */
class AppServer {
  readonly process: AgentProcess
  /** Answers what Codex asks. */
  onRequest = async (message: Json): Promise<Json> => {
    throw new Error(`Not supported by this client: ${message.method}`)
  }
  readonly #waiting = new Map<number, { resolve: (result: Json) => void; reject: (error: Error) => void }>()
  #nextId = 1

  constructor(command: string[], cwd: string, account: Account) {
    this.process = new AgentProcess(command, { cwd, env: env(account) })
  }

  async listen(onNotification: (line: string, message: Json) => void): Promise<void> {
    for await (const line of this.process.lines) {
      let message: Json
      try {
        message = JSON.parse(line)
      } catch {
        continue // not part of the protocol, for example a warning
      }
      if (message.method && message.id !== undefined) {
        // Without an answer Codex would wait forever.
        const { id } = message
        this.onRequest(message).then(
          (result) => this.process.send({ id, result }),
          (error) => this.process.send({ id, error: { code: -32601, message: error.message } }),
        )
      } else if (message.method) {
        onNotification(line, message)
      } else {
        const waiting = this.#waiting.get(message.id)
        this.#waiting.delete(message.id)
        if (message.error) waiting?.reject(new Error(message.error.message))
        else waiting?.resolve(message.result)
      }
    }
    const error = new Error(this.process.stderr.trim() || 'Codex ended')
    for (const { reject } of this.#waiting.values()) reject(error)
    this.#waiting.clear()
  }

  call(method: string, params: Json): Promise<Json> {
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject })
      this.process.send({ id, method, params })
    })
  }

  async initialize(): Promise<void> {
    await this.call('initialize', {
      clientInfo: { name: 'vecdo', title: 'Vecdo', version: '0.0.0' },
      capabilities: { experimentalApi: true }, // for the questions to the user
    })
    this.process.send({ method: 'initialized' })
  }

  /** `null` when nobody is signed in. */
  async account(): Promise<Json> {
    return (await this.call('account/read', { refreshToken: false })).account
  }
}

/** Translates the answers about the login, the models and the limits. */
export function codexInfo(login: Json, models: Json, usage: Json): AccountInfo {
  const { primary, secondary } = usage?.rateLimits ?? {}
  return {
    signedIn: true,
    email: login.email ?? null,
    plan: login.planType ? login.planType[0].toUpperCase() + login.planType.slice(1) : null,
    models: models.data.map((m: Json) => ({ id: m.model, name: m.displayName, isDefault: m.isDefault })),
    limits: [primary, secondary].filter(Boolean).map((w: Json) => ({
      period: periodOf(w.windowDurationMins),
      model: null,
      usedPercent: w.usedPercent,
      resetsAt: w.resetsAt ? w.resetsAt * 1_000 : null,
    })),
  }
}

function periodOf(minutes: number | null): LimitWindow['period'] {
  if (!minutes) return 'other'
  const days = minutes / 60 / 24
  return days <= 1 ? 'session' : days <= 7 ? 'week' : 'month'
}

/** Translates the notifications of `codex app-server`. */
export function codexParser(cwd: string): (message: Json) => AgentEvent[] {
  const blocks = new TextBlocks()
  return ({ method, params }) => {
    switch (method) {
      case 'item/agentMessage/delta':
        return blocks.delta(params.delta)
      case 'item/started': {
        if (params.item.type === 'agentMessage') blocks.start()
        const tool = describeItem(params.item, cwd)
        return tool ? [{ type: 'tool.started', id: params.item.id, ...tool }] : []
      }
      case 'item/completed':
        if (!describeItem(params.item, cwd)) return []
        return [{ type: 'tool.finished', id: params.item.id, ok: !['failed', 'declined'].includes(params.item.status) }]
      case 'turn/completed': {
        const { status, error } = params.turn
        if (status === 'completed') return [{ type: 'turn.finished' }]
        return [
          { type: 'turn.failed', reason: failureReason(error), message: error?.message ?? `Codex ended: ${status}` },
        ]
      }
    }
    return []
  }
}

function failureReason(error: Json): Extract<AgentEvent, { type: 'turn.failed' }>['reason'] {
  const info = error?.codexErrorInfo
  if (info === 'usageLimitExceeded') return 'limit'
  if (info === 'modelNotFound') return 'model_unavailable'
  if (info === 'unauthorized') return 'auth'
  // Connection problems come as an object, like { httpConnectionFailed: { httpStatusCode: 401 } }.
  const details = info && typeof info === 'object' ? Object.values<Json>(info)[0] : null
  return details?.httpStatusCode === 401 ? 'auth' : 'other'
}

/** Nothing for items that are not tools, like messages and reasoning. */
function describeItem(item: Json, cwd: string): { kind: ToolKind; title: string } | null {
  switch (item.type) {
    case 'commandExecution':
      return { kind: 'command', title: withoutWay(withoutShell(item.command), cwd) }
    case 'fileChange':
      return { kind: 'edit', title: item.changes.map((c: { path: string }) => relative(cwd, c.path)).join(', ') }
    case 'webSearch':
      return { kind: 'web', title: item.query }
    case 'mcpToolCall':
      return { kind: 'other', title: `${item.server}: ${item.tool}` }
  }
  return null
}

function env(account: Account): Record<string, string | undefined> {
  return cleanEnv(account.home ? { CODEX_HOME: account.home } : {})
}

function codexHome(account: Account): string {
  return account.home ?? join(homedir(), '.codex')
}

/**
 * Codex keeps a conversation in one file below the folder of the account. When another account continues it, that
 * account gets a copy. Returns nothing when the file is gone, so that a new conversation starts.
 */
function bringSession({ id, account: from }: { id: string; account: Account }, to: Account): string | null {
  const find = (account: Account) => {
    const root = join(codexHome(account), 'sessions')
    const [file] = globSync(`*/*/*/rollout-*-${id}.jsonl`, { cwd: root })
    return file ? { root, file } : null
  }
  const source = find(from)
  if (!source) return null
  if (codexHome(from) !== codexHome(to)) {
    const copy = join(codexHome(to), 'sessions', source.file)
    mkdirSync(dirname(copy), { recursive: true, mode: 0o700 })
    copyFileSync(join(source.root, source.file), copy)
  }
  return id
}
