import {
  type Change,
  type Chat,
  type ChatEvent,
  type ChatPart,
  type Decision,
  type Device,
  type DeviceSigner,
  isProven,
  type Level,
  type Method,
  MOST_WORDS,
  methods,
  type Params,
  PROTOCOL_VERSION,
  type Project,
  RequestError,
  type Result,
  ServerMessage,
  type Subject,
  type Turn,
  type Wanted,
  WORDS,
  type Workspace,
} from '@vecdo/protocol'

type Pending = { method: string; resolve: (result: unknown) => void; reject: (error: Error) => void }
/** What a terminal shows, and the end of its shell. */
export type TerminalMessage = Extract<ServerMessage, { type: 'terminal.output' | 'terminal.exited' }>

/** What an agent does in the browser of a task, for the client that hosts the browser. */
export type BrowserMessage = Extract<ServerMessage, { type: 'browser.command' }>

/** What comes of the microphone that this client opened. */
export type VoiceMessage = Extract<ServerMessage, { type: 'voice' }>

/** One connection to an engine. Uses only web APIs, so it also runs in a browser window and on a phone. */
export class EngineClient {
  /** Resolves when the connection ends, for any reason. */
  readonly closed: Promise<void>
  readonly #socket: WebSocket
  readonly #pending = new Map<number, Pending>()
  readonly #listeners = new Map<string, (event: ChatEvent) => void>()
  /** Whether the engine knows `chat.unwatch`. One from before it is asked once. */
  #unwatches = true
  /** The same of `chat.part`. */
  #parts = true
  readonly #decisionListeners = new Set<(decision: Decision) => void>()
  readonly #changeListeners = new Set<(change: Change) => void>()
  readonly #terminalListeners = new Set<(message: TerminalMessage) => void>()
  readonly #browserListeners = new Set<(message: BrowserMessage) => void>()
  readonly #voiceListeners = new Set<(message: VoiceMessage) => void>()
  readonly #confirmingListeners = new Set<(method: string) => void>()
  /** What the answers of the questions that wait grant beyond this once, by the id of the question. */
  readonly #lasting = new Map<string, Record<string, Subject[]>>()
  #nextId = 1
  #signer: DeviceSigner | null = null
  /** The messages that the user wrote in this app since it started, also over a connection that is gone. */
  static readonly #wrote = new Set<string>()
  #level: Level = 'read'
  #device: Device | null = null
  #standsIn = false

  /**
   * `device`: what proves that this client is the user's (`DeviceSigner`). Without it, or when the engine does not know
   * the device, the connection only reads.
   */
  static async connect({
    url,
    token,
    device = null,
  }: {
    url: string
    token: string
    device?: DeviceSigner | null
  }): Promise<EngineClient> {
    const socket = new WebSocket(url)
    const client = new EngineClient(socket)
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      client.closed.then(() => reject(new Error(`Cannot connect to the engine at ${url}`)))
    })
    try {
      const { challenge } = await client.request('hello', { protocol: PROTOCOL_VERSION, token })
      // An engine before devices had keys takes everything from whoever has its key.
      if (challenge === undefined) client.#level = 'app'
      else if (device) await client.#prove(device, challenge)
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

  /** Whether the connection has ended: nothing can be asked over it any more, and nothing is answered. */
  get isClosed(): boolean {
    return this.#socket.readyState >= WebSocket.CLOSING
  }

  /** What this connection may do: `read` without a device that the engine knows. */
  get level(): Level {
    return this.#level
  }

  /** The device of this connection as the engine knows it, `null` without one. */
  get device(): Device | null {
    return this.#device
  }

  /** Whether this is the terminal where the engine knows no app, which may do what an app may. */
  get standsIn(): boolean {
    return this.#standsIn
  }

  async #prove(device: DeviceSigner, challenge: string): Promise<void> {
    const { id, kind, name, publicKey, tied } = device
    const { signature, introduction } = await device.prove(challenge)
    const proved = await this.request('device.prove', { id, kind, name, publicKey, tied, signature, introduction })
    this.#level = proved.level
    this.#device = proved.device
    this.#standsIn = proved.standsIn
    // Only a device that the engine knows signs what it grants.
    this.#signer = proved.device ? device : null
  }

  /** Signs the request of a terminal that the user confirmed in this app, for `confirmation.answer`. */
  async signFor(method: string, params: unknown): Promise<{ at: number; signature: string } | undefined> {
    if (!this.#signer || !isProven(method)) return undefined
    const at = Date.now()
    return { at, signature: await this.#signer.sign(at, method, params) }
  }

  /** `once`: the same for a request that is asked again over another connection, see `ClientMessage`. */
  request<M extends Method>(method: M, params: Params<M>, { once }: { once?: string } = {}): Promise<Result<M>> {
    if (this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('The connection to the engine is not open'))
    }
    // What grants something carries the signature of this device, which the engine keeps with what it granted.
    if (this.#signer && isProven(method)) {
      const said = this.#withGrants(method, params)
      return this.signFor(method, said).then((proof) => this.#send(method, said, { proof, once }))
    }
    return this.#send(method, params, { once })
  }

  /**
   * Sends a message that the user wrote themselves in the box of an app, with the signature of the app over their words
   * (`WORDS`): what they ask for with it, Vecdo Bot and the tasks may do. Also for the answers that they gave in a card,
   * of an agent or of the Decider: the engine finds what they answer in what that wrote, and tells it from their own
   * words (whose-words.ts). But for no other message that the app puts together for them: `request` sends that one.
   */
  async write(params: Params<'turn.start'>): Promise<Turn> {
    const { id, chatId, text } = params
    if (!this.#signer || this.#level !== 'app' || text.length > MOST_WORDS) return this.request('turn.start', params)
    const at = Date.now()
    // One that cannot be signed is sent all the same, and only allows less.
    const signature = await this.#signer.sign(at, WORDS, { id, chatId, text }).catch(() => null)
    if (signature === null) return this.request('turn.start', params)
    EngineClient.#wrote.add(id)
    return this.request('turn.start', { ...params, signed: { at, signature } })
  }

  /** Whether the user wrote this message in this app, so that what it asks for needs no other yes of theirs. */
  wrote(messageId: string): boolean {
    return EngineClient.#wrote.has(messageId)
  }

  /**
   * An answer with what it grants beyond this once, as its question named it, like the rule that "Always" allows: so the
   * signature of the device says exactly what the user granted.
   */
  #withGrants<M extends Method>(method: M, params: Params<M>): Params<M> {
    if (method !== 'decision.answer') return params
    const answer = params as Params<'decision.answer'>
    const grants = this.#lasting.get(answer.id)?.[answer.answer.trim()]
    return (answer.grants === undefined && grants?.length ? { ...answer, grants } : answer) as Params<M>
  }

  #remember(decision: Decision): void {
    if (decision.status === 'waiting' && decision.lasting && Object.keys(decision.lasting).length > 0) {
      this.#lasting.set(decision.id, decision.lasting)
    } else this.#lasting.delete(decision.id)
  }

  #send<M extends Method>(
    method: M,
    params: Params<M>,
    also: { proof?: { at: number; signature: string } | undefined; once?: string | undefined },
  ): Promise<Result<M>> {
    if (this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('The connection to the engine is not open'))
    }
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      this.#pending.set(id, {
        method,
        resolve: (result) => {
          const parsed = methods[method].result.safeParse(result)
          if (parsed.success && method === 'decision.list') {
            for (const decision of parsed.data as Decision[]) this.#remember(decision)
          }
          if (parsed.success) resolve(parsed.data as Result<M>)
          else reject(new Error(`Unexpected answer to ${method}: ${parsed.error.message}`))
        },
        reject,
      })
      // What is not there is left out.
      this.#socket.send(JSON.stringify({ id, method, params, ...also }))
    })
  }

  /**
   * The part of a chat that ends with the event `until`, so that a long one opens with its end (`chat.part`). `watch`
   * goes on after it. `null`: the engine is from before the parts, and gives a chat only with all of its events.
   */
  async part(chatId: string, until: number, wanted: Wanted): Promise<ChatPart | null> {
    if (!this.#parts) return null
    try {
      return await this.request('chat.part', { chatId, until, wanted })
    } catch (error) {
      if (!(error instanceof RequestError) || error.code !== 'invalid') throw error
      this.#parts = false
      return null
    }
  }

  /**
   * Calls `listener` for every event of a chat after `afterSeq`, old and new, in order.
   * To continue after a lost connection, connect again and pass the last `seq` you handled.
   */
  async watch(chatId: string, afterSeq: number, listener: (event: ChatEvent) => void): Promise<void> {
    this.#listeners.set(chatId, listener)
    await this.request('chat.watch', { chatId, afterSeq })
  }

  /**
   * Stops the events of a chat: `listener` is not called any more, and the engine does not send them. To follow the chat
   * again, `watch` it after the last `seq` you handled. An engine from before `chat.unwatch` goes on sending, which is
   * then only not listened to.
   */
  async unwatch(chatId: string): Promise<void> {
    this.#listeners.delete(chatId)
    if (!this.#unwatches) return
    try {
      await this.request('chat.unwatch', { chatId })
    } catch (error) {
      if (!(error instanceof RequestError) || error.code !== 'invalid') throw error
      this.#unwatches = false
    }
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

  /**
   * Calls `listener` with what agents do in the browser, after `browser.host`. Each one is answered with
   * `browser.result`. Gives what stops listening.
   */
  onBrowser(listener: (message: BrowserMessage) => void): () => void {
    this.#browserListeners.add(listener)
    return () => this.#browserListeners.delete(listener)
  }

  /** Calls `listener` with what is heard and said after `voice.start`. Gives what stops listening. */
  onVoice(listener: (message: VoiceMessage) => void): () => void {
    this.#voiceListeners.add(listener)
    return () => this.#voiceListeners.delete(listener)
  }

  /**
   * Calls `listener` when a request of this terminal waits until the user says yes in an app, with its method. Its
   * result comes after that.
   */
  onConfirming(listener: (method: string) => void): void {
    this.#confirmingListeners.add(listener)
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
      this.#remember(message.decision)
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
    if (message.type === 'browser.command') {
      for (const listener of this.#browserListeners) listener(message)
      return
    }
    if (message.type === 'voice') {
      for (const listener of this.#voiceListeners) listener(message)
      return
    }
    if (message.type === 'confirming') {
      const waiting = this.#pending.get(message.id)
      if (waiting) for (const listener of this.#confirmingListeners) listener(waiting.method)
      return
    }
    const pending = this.#pending.get(message.id)
    this.#pending.delete(message.id)
    if (message.type === 'result') pending?.resolve(message.result)
    else pending?.reject(new RequestError(message.code, message.message))
  }
}

/** The title of a new task: the first line of what to do, at most 60 letters. */
export const taskTitle = (text: string) => text.split('\n')[0]?.slice(0, 60).trim() || text.trim().slice(0, 60)

/**
 * Makes the workspace and the chat of a new task, named after the first line of what to do. Its new branch starts from
 * `from`, or from the branch the project is on; with `branch` it goes on with that branch instead. It may change the
 * other `repositories` of the project too. The same `ids` make nothing twice, like when a client tries again after a lost
 * connection.
 */
export async function createTask(
  client: EngineClient,
  project: Project,
  text: string,
  {
    from = null,
    branch = null,
    repositories = [],
    ids = { workspaceId: crypto.randomUUID(), chatId: crypto.randomUUID() },
  }: {
    from?: string | null
    branch?: string | null
    repositories?: string[]
    ids?: { workspaceId: string; chatId: string }
  } = {},
): Promise<{ workspace: Workspace; chat: Chat }> {
  const name = taskTitle(text)
  const workspace = await client.request('workspace.create', {
    ...{ id: ids.workspaceId, projectId: project.id, name },
    ...{ from, branch, ...(repositories.length > 0 ? { repositories } : {}) },
  })
  const chat = await client.request('chat.create', { id: ids.chatId, workspaceId: workspace.id, title: name })
  return { workspace, chat }
}

export * from './phone.ts'
export * from './phone-link.ts'
export * from './phone-screen.ts'
