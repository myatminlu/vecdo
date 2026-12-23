import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { type WebSocket, WebSocketServer } from 'ws'
import type { Google } from '../../src/voice-google.ts'

// A pretended Google for the voice: the WebSocket of its Live API and its list of models, as its docs describe them. What
// it says is up to the test.

export interface FakeLine {
  /** The key in the header, and the address with which it came. */
  key: string | undefined
  address: string | undefined
  // biome-ignore lint/suspicious/noExplicitAny: the messages of Google are looked at in every place
  setup: any
  /** What came after the setup, in its order: `start`, `end`, or a piece of sound, a text or an answer as it came. */
  got: unknown[]
  /** The pieces of sound that came, in base64. */
  sounds: string[]
  /** What came of its calls, in the order in which it came. */
  answers: { id: string; name: string; response: { result: string }; willContinue?: true; scheduling?: string }[]
  closed: { code: number } | null
  say(message: object): void
  /** What it hears now, and what it heard for good. */
  hears(text: string): void
  heard(text: string): void
  over(): void
  /** Calls a tool. Gives the id of the call. */
  calls(name: string, args?: Record<string, unknown>): string
  close(code: number, reason?: string): void
  /** Is gone without a word, like when the network is. */
  drop(): void
  /** Nothing comes through any more, or all of it at once: like a network that hangs. */
  hangs(hangs: boolean): void
}

export interface FakeGoogle {
  google: Google
  lines: FakeLine[]
  /** What it answers about a key: the next of them, and the last one again and again. */
  models: { status: number; body?: object }[]
  /** The keys that were asked about. */
  asked: (string | undefined)[]
  /** Whether a new line is answered with `setupComplete` at once. */
  answers: boolean
  /** The status with which the next lines are refused, before they are a WebSocket. */
  refuses: number | null
  line(at?: number): FakeLine
  close(): Promise<void>
}

export async function fakeGoogle(): Promise<FakeGoogle> {
  const server = createServer((request, response) => {
    fake.asked.push(request.headers['x-goog-api-key'] as string | undefined)
    const next = fake.models.length > 1 ? fake.models.shift() : fake.models[0]
    response.writeHead(next?.status ?? 200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(next?.body ?? { models: [] }))
  })
  const sockets = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request, socket, head) => {
    if (fake.refuses !== null) {
      socket.end(`HTTP/1.1 ${fake.refuses} Refused\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
      return
    }
    sockets.handleUpgrade(request, socket, head, (ws) => {
      fake.lines.push(lineOf(ws, request.headers['x-goog-api-key'] as string | undefined, request.url, fake))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as AddressInfo
  const fake: FakeGoogle = {
    google: { live: `ws://127.0.0.1:${port}/live`, models: `http://127.0.0.1:${port}/models` },
    lines: [],
    models: [{ status: 200 }],
    asked: [],
    answers: true,
    refuses: null,
    line(at = -1) {
      const line = fake.lines.at(at)
      if (!line) throw new Error('Nobody called Google')
      return line
    },
    async close() {
      for (const ws of sockets.clients) ws.terminate()
      const closed = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await closed
    },
  }
  return fake
}

function lineOf(ws: WebSocket, key: string | undefined, address: string | undefined, fake: FakeGoogle): FakeLine {
  // As Google does, in frames of bytes and not of text.
  const say = (message: object) => ws.send(Buffer.from(JSON.stringify(message)))
  let calls = 0
  const line: FakeLine = {
    ...{ key, address, setup: null, got: [], sounds: [], answers: [], closed: null, say },
    hears: (text) => say({ serverContent: { interimInputTranscription: { text } } }),
    // One without letters comes without its text.
    heard: (text) => say({ serverContent: { inputTranscription: text ? { text } : {} } }),
    over: () => say({ serverContent: { generationComplete: true } }),
    calls: (name, args = {}) => {
      const id = `call-${++calls}`
      say({ toolCall: { functionCalls: [{ id, name, args }] } })
      return id
    },
    close: (code, reason = '') => ws.close(code, reason),
    drop: () => ws.terminate(),
    hangs: (hangs) => (hangs ? ws.pause() : ws.resume()),
  }
  ws.on('close', (code) => {
    line.closed = { code }
  })
  ws.on('message', (data) => {
    const message = JSON.parse(String(data))
    if (message.setup) {
      line.setup = message.setup
      if (fake.answers) say({ setupComplete: {} })
      return
    }
    const input = message.realtimeInput
    if (input?.audio) line.sounds.push(input.audio.data)
    if (message.toolResponse) line.answers.push(...message.toolResponse.functionResponses)
    line.got.push(input?.activityStart ? 'start' : input?.activityEnd ? 'end' : (input?.audio?.data ?? message))
  })
  return line
}
