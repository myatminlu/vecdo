import {
  PHONE_VERSION,
  PhoneMessage,
  type PhoneMethod,
  type PhoneParams,
  type PhoneResult,
  phoneMethods,
  phoneText,
} from '@vecdo/protocol'

/** What proves a phone. The key itself stays where the phone keeps it, like in its hardware: only this reaches it. */
export interface PhoneSigner {
  id: string
  /** Signs with P-256 and SHA-256, and gives the 64 bytes of r and s in base64. */
  sign(text: string): Promise<string>
}

/** The computer refused something. The message is for the user, `code` for the app: "unauthorized", "invalid" and more. */
export class PhoneError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'PhoneError'
    this.code = code
  }
}

/** What the computer tells a phone without being asked. */
export type PhoneHeard = Exclude<PhoneMessage, { type: 'result' | 'error' }>

/** How long nothing may be heard while an answer is awaited. After that the line is dead, whatever the network says. */
const ANSWER_MS = 10_000

interface Pending {
  method: PhoneMethod
  resolve: (result: unknown) => void
  reject: (error: Error) => void
}

/** One line of a phone to the engine (`phone.ts` of the protocol). Uses only web APIs, so it also runs on a phone. */
export class PhoneClient {
  /** Resolves when the line ends, for any reason. */
  readonly closed: Promise<void>
  readonly #socket: WebSocket
  readonly #heard: (message: PhoneHeard) => void
  readonly #answerMs: number
  readonly #pending = new Map<number, Pending>()
  #nextId = 1
  #name = ''
  #ended = false
  #end: () => void = () => {}
  #timer: ReturnType<typeof setTimeout> | undefined

  /** Calls the computer and proves this phone. `heard` gets what the computer tells it, in order. */
  static async connect({
    url,
    signer,
    heard,
    answerMs = ANSWER_MS,
  }: {
    url: string
    signer: PhoneSigner
    heard: (message: PhoneHeard) => void
    answerMs?: number
  }): Promise<PhoneClient> {
    const socket = new WebSocket(url)
    const client = new PhoneClient(socket, heard, answerMs)
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => client.close(), answerMs)
        socket.addEventListener('open', () => resolve(), { once: true })
        client.closed.then(() => reject(new Error('Your computer cannot be reached')))
        client.closed.then(() => clearTimeout(timer))
        socket.addEventListener('open', () => clearTimeout(timer), { once: true })
      })
      const { challenge } = await client.request('phone.hello', { version: PHONE_VERSION })
      const signature = await signer.sign(phoneText(signer.id, challenge))
      client.#name = (await client.request('phone.prove', { id: signer.id, signature })).name
    } catch (error) {
      client.close()
      throw error
    }
    return client
  }

  private constructor(socket: WebSocket, heard: (message: PhoneHeard) => void, answerMs: number) {
    this.#socket = socket
    this.#heard = heard
    this.#answerMs = answerMs
    this.closed = new Promise((resolve) => {
      this.#end = resolve
    })
    socket.addEventListener('message', (message) => this.#receive(String(message.data)))
    socket.addEventListener('close', () => this.#over())
  }

  /** How the user called this phone on the computer. */
  get name(): string {
    return this.#name
  }

  request<M extends PhoneMethod>(method: M, params: PhoneParams<M>): Promise<PhoneResult<M>> {
    if (this.#ended || this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('There is no line to your computer'))
    }
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { method, resolve: resolve as (result: unknown) => void, reject })
      this.#wait()
      this.#socket.send(JSON.stringify({ id, method, params }))
    })
  }

  /** Hangs up. It does not wait for the network, which may be gone. */
  close(): void {
    this.#socket.close()
    this.#over()
  }

  #over(): void {
    if (this.#ended) return
    this.#ended = true
    clearTimeout(this.#timer)
    for (const { reject } of this.#pending.values()) reject(new Error('The line to your computer was lost'))
    this.#pending.clear()
    this.#end()
  }

  /** Hangs up when an answer is awaited and nothing at all is heard. To ask more gives a dead line no more time. */
  #wait(): void {
    if (this.#pending.size > 0) this.#timer ??= setTimeout(() => this.close(), this.#answerMs)
  }

  #receive(data: string): void {
    if (this.#ended) return
    const message = read(data)
    // Something came, so the line lives, also when a newer engine says what this phone does not know yet.
    const answers = message?.type === 'result' || message?.type === 'error'
    const pending = answers ? this.#pending.get(message.id) : undefined
    if (answers) this.#pending.delete(message.id)
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#wait()
    if (!message) return
    if (message.type === 'error') pending?.reject(new PhoneError(message.code, message.message))
    else if (message.type !== 'result') this.#heard(message)
    else if (pending) {
      const result = phoneMethods[pending.method].result.safeParse(message.result)
      if (result.success) pending.resolve(result.data)
      else pending.reject(new PhoneError('protocol_mismatch', 'This phone does not understand your computer'))
    }
  }
}

/** A message of the engine, `null` for one that this phone does not know. */
function read(data: string): PhoneMessage | null {
  try {
    return PhoneMessage.safeParse(JSON.parse(data)).data ?? null
  } catch {
    return null
  }
}
