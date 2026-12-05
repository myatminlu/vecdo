import {
  type Change,
  type ChatEvent,
  type Decision,
  type Method,
  methods,
  type Params,
  PROTOCOL_VERSION,
  RequestError,
  type Result,
  ServerMessage,
} from '@vecdo/protocol'

type Pending = { resolve: (result: unknown) => void; reject: (error: Error) => void }
/** What a terminal shows, and the end of its shell. */
export type TerminalMessage = Extract<ServerMessage, { type: 'terminal.output' | 'terminal.exited' }>

/** One connection to an engine. Uses only web APIs, so it also runs in a browser window and on a phone. */
export class EngineClient {
  /** Resolves when the connection ends, for any reason. */
  readonly closed: Promise<void>
  readonly #socket: WebSocket
  readonly #pending = new Map<number, Pending>()
  readonly #listeners = new Map<string, (event: ChatEvent) => void>()
  readonly #decisionListeners = new Set<(decision: Decision) => void>()
  readonly #changeListeners = new Set<(change: Change) => void>()
  readonly #terminalListeners = new Set<(message: TerminalMessage) => void>()
  #nextId = 1

  static async connect({ url, token }: { url: string; token: string }): Promise<EngineClient> {
    const socket = new WebSocket(url)
    const client = new EngineClient(socket)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      client.closed.then(() => reject(new Error(`Cannot connect to the engine at ${url}`)))
    })
    try {
      await client.request('hello', { protocol: PROTOCOL_VERSION, token })
    } catch (error) {
      client.close()
      throw error
    }
    return client
  }

  private constructor(socket: WebSocket) {
    this.#socket = socket
    socket.addEventListener('message', (message) => this.#receive(String(message.data)))
    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', () => {
        for (const { reject } of this.#pending.values()) reject(new Error('The connection to the engine was closed'))
        this.#pending.clear()
        resolve()
      })
    })
  }

  request<M extends Method>(method: M, params: Params<M>): Promise<Result<M>> {
    if (this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('The connection to the engine is not open'))
    }
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      this.#pending.set(id, {
        resolve: (result) => {
          const parsed = methods[method].result.safeParse(result)
          if (parsed.success) resolve(parsed.data as Result<M>)
          else reject(new Error(`Unexpected answer to ${method}: ${parsed.error.message}`))
        },
        reject,
      })
      this.#socket.send(JSON.stringify({ id, method, params }))
    })
  }

  /**
   * Calls `listener` for every event of a chat after `afterSeq`, old and new, in order.
   * To continue after a lost connection, connect again and pass the last `seq` you handled.
   */
  async watch(chatId: string, afterSeq: number, listener: (event: ChatEvent) => void): Promise<void> {
    this.#listeners.set(chatId, listener)
    await this.request('chat.watch', { chatId, afterSeq })
  }

  /** Calls `listener` for every decision of any chat that is asked, answered or dropped from now on. */
  onDecision(listener: (decision: Decision) => void): void {
    this.#decisionListeners.add(listener)
  }

  /**
   * Calls `listener` for every change of the settings, accounts, projects, workspaces, chats, MCP servers and commands
   * that are always allowed, from now on.
   * Read the lists after this has resolved; a change that comes after a list is newer than the list.
   */
  async watchEngine(listener: (change: Change) => void): Promise<void> {
    this.#changeListeners.add(listener)
    await this.request('engine.watch', {})
  }

  /** Calls `listener` with the output and the end of the terminals that this connection has opened. */
  onTerminal(listener: (message: TerminalMessage) => void): void {
    this.#terminalListeners.add(listener)
  }

  close(): void {
    this.#socket.close()
  }

  #receive(data: string): void {
    const message = ServerMessage.parse(JSON.parse(data))
    if (message.type === 'event') {
      this.#listeners.get(message.event.chatId)?.(message.event)
      return
    }
    if (message.type === 'decision') {
      for (const listener of this.#decisionListeners) listener(message.decision)
      return
    }
    if (message.type === 'change') {
      for (const listener of this.#changeListeners) listener(message.change)
      return
    }
    if (message.type === 'terminal.output' || message.type === 'terminal.exited') {
      for (const listener of this.#terminalListeners) listener(message)
      return
    }
    const pending = this.#pending.get(message.id)
    this.#pending.delete(message.id)
    if (message.type === 'result') pending?.resolve(message.result)
    else pending?.reject(new RequestError(message.code, message.message))
  }
}
