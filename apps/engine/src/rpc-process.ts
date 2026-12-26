import { AgentProcess } from './agent-process.ts'
import { withDetails } from './problems.ts'

// biome-ignore lint/suspicious/noExplicitAny: the formats belong to the CLIs and change between versions
export type Json = any

/** The CLI refused a request. */
export class RpcError extends Error {
  readonly code: number
  constructor({ code, message, data }: { code: number; message?: string; data?: unknown }) {
    super(withDetails(typeof message === 'string' && message ? message : 'Error', data))
    this.code = code
  }
}

/** A CLI that speaks JSON-RPC in lines, in both directions. */
export class RpcProcess {
  readonly process: AgentProcess
  /** Answers what the CLI asks. */
  onRequest = async (message: Json): Promise<Json> => {
    throw new Error(`Not supported by this client: ${message.method}`)
  }
  /** Hears the whole line in which the CLI refused a request, for the log. */
  onRefusal: (line: string) => void = () => {}
  readonly #header: Json
  readonly #waiting = new Map<number, { resolve: (result: Json) => void; reject: (error: Error) => void }>()
  #nextId = 1

  /** `header` is added to every message. */
  constructor(
    command: string[],
    { header = {}, ...options }: { cwd: string; env: Record<string, string | undefined>; header?: Json },
  ) {
    this.#header = header
    this.process = new AgentProcess(command, options)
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
        // Without an answer the CLI would wait forever.
        const { id } = message
        this.onRequest(message).then(
          (result) => this.#send({ id, result }),
          (error) => this.#send({ id, error: { code: -32601, message: error.message } }),
        )
      } else if (message.method) {
        onNotification(line, message)
      } else {
        const waiting = this.#waiting.get(message.id)
        this.#waiting.delete(message.id)
        if (message.error) {
          this.onRefusal(line)
          waiting?.reject(new RpcError(message.error))
        } else waiting?.resolve(message.result)
      }
    }
    const error = new Error(this.process.stderr.trim() || 'The CLI ended')
    for (const { reject } of this.#waiting.values()) reject(error)
    this.#waiting.clear()
  }

  call(method: string, params: Json): Promise<Json> {
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject })
      this.#send({ id, method, params })
    })
  }

  notify(method: string, params?: Json): void {
    this.#send({ method, params })
  }

  #send(message: Json): void {
    this.process.send({ ...this.#header, ...message })
  }
}
