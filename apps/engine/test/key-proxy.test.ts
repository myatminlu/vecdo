import { once } from 'node:events'
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { connect } from 'node:net'
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ANTHROPIC_API } from '../src/adapters/claude.ts'
import { estimateTokens, type GrantOptions, KeyProxy, KeyWatch, SOMEONE_ELSE, type Usage } from '../src/key-proxy.ts'

const REAL = 'sk-ant-api03-the-real-key_000'

interface Heard {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: Buffer
}

/** A stand-in for the API, which answers with `answer` and keeps what it was sent. */
async function fakeApi(answer: (request: IncomingMessage, response: ServerResponse, body: Buffer) => void) {
  const heard: Heard[] = []
  const closed: string[] = []
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      const body = Buffer.concat(chunks)
      heard.push({ method: request.method ?? '', url: request.url ?? '', headers: request.headers, body })
      answer(request, response, body)
    })
    response.on('close', () => {
      if (!response.writableFinished) closed.push(request.url ?? '')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.closeAllConnections()
    return new Promise<void>((resolve) => server.close(() => resolve()))
  })
  return { url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), heard, closed }
}

async function setup(
  answer: (request: IncomingMessage, response: ServerResponse, body: Buffer) => void,
  options: Partial<GrantOptions> = {},
  { watchLagMs }: { watchLagMs?: number } = {},
) {
  const api = await fakeApi(answer)
  const proxy = new KeyProxy({ upstream: () => api.url, ...(watchLagMs === undefined ? {} : { watchLagMs }) })
  onTestFinished(() => proxy.close())
  const usages: Usage[] = []
  const grant = await proxy.grant({
    api: ANTHROPIC_API,
    account: 'account-1',
    key: REAL,
    left: () => 10,
    onUsage: (usage) => usages.push(usage),
    ...options,
  })
  return { api, proxy, grant, usages }
}

const sse = (...events: object[]) =>
  events.map((data) => `event: ${(data as { type: string }).type}\ndata: ${JSON.stringify(data)}\n\n`).join('')

const START = {
  type: 'message_start',
  message: {
    model: 'claude-opus-5-5',
    usage: { input_tokens: 12, cache_read_input_tokens: 100, cache_creation_input_tokens: 7, output_tokens: 1 },
  },
}
const DELTA = { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 42 } }

/** Sends a request to the model with the key of the turn, and gives up on its answer as soon as some of it came. */
function cutAfterStart({ url, token }: { url: string; token: string }) {
  const { hostname, port } = new URL(url)
  return async (body: object) => {
    const request = http.request({
      hostname,
      port,
      method: 'POST',
      path: '/v1/messages',
      headers: { 'x-api-key': token },
    })
    request.on('error', () => {})
    request.end(JSON.stringify(body))
    const [response] = (await once(request, 'response')) as [IncomingMessage]
    response.on('error', () => {})
    await once(response, 'data')
    request.destroy()
  }
}

/** A request as the CLI sends it, without what fetch adds or takes away. */
function send(
  url: string,
  {
    method = 'POST',
    path = '/v1/messages?beta=true',
    headers = {},
    body = '',
  }: {
    method?: string
    path?: string
    headers?: Record<string, string>
    body?: string | Buffer
  },
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer; response: IncomingMessage }> {
  const { hostname, port } = new URL(url)
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname, port, method, path, headers }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks), response }),
      )
      response.on('error', reject)
    })
    request.on('error', reject)
    request.end(body)
  })
}

test('the real key goes on in place of the key of the turn, and nothing else of the request changes', async () => {
  const said = vi.spyOn(console, 'error')
  const logged = vi.spyOn(console, 'log')
  const { api, grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'request-id': 'req_1' })
    response.end(
      JSON.stringify({ type: 'message', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 9 } }),
    )
  })
  // Words of more than one byte, which have to arrive as they were sent.
  const body = Buffer.from(
    JSON.stringify({ model: 'claude-opus-5-5', messages: [{ role: 'user', content: 'မင်္ဂလာပါ 👋' }] }),
  )
  const answer = await send(grant.url, {
    headers: {
      'x-api-key': grant.token,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'claude-code-20250219,interleaved-thinking-2025-05-14',
      'user-agent': 'claude-cli/2.1.340 (external, sdk-cli)',
      'x-stainless-retry-count': '0',
      'content-type': 'application/json',
      'content-length': String(body.length),
    },
    body,
  })
  expect(answer.status).toBe(200)
  expect(answer.headers['request-id']).toBe('req_1')
  expect(JSON.parse(answer.body.toString())).toMatchObject({ usage: { input_tokens: 5, output_tokens: 9 } })

  const [heard] = api.heard
  expect(heard?.url).toBe('/v1/messages?beta=true')
  expect(heard?.body.equals(body)).toBe(true)
  expect(heard?.headers).toMatchObject({
    'x-api-key': REAL,
    host: 'api.anthropic.com',
    'anthropic-version': '2023-06-01',
    'anthropic-beta': 'claude-code-20250219,interleaved-thinking-2025-05-14',
    'user-agent': 'claude-cli/2.1.340 (external, sdk-cli)',
    'x-stainless-retry-count': '0',
    'content-length': String(body.length),
  })
  expect(JSON.stringify(heard?.headers)).not.toContain(grant.token)
  expect(usages).toEqual([{ model: 'claude-opus-5-5', input: 5, output: 9, cacheRead: 0, cacheWrite: 0 }])
  // Nothing of either key in what the engine says.
  for (const call of [...said.mock.calls, ...logged.mock.calls]) {
    expect(JSON.stringify(call)).not.toContain(REAL)
    expect(JSON.stringify(call)).not.toContain(grant.token)
  }
})

test('a stream comes back event by event as it comes, and what it used counts', async () => {
  let more: () => void = () => {}
  const { grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(sse(START))
    // The rest only after the CLI got the start: a proxy that waits for the end would never get there.
    more = () => response.end(sse(DELTA, { type: 'message_stop' }))
  })
  const { hostname, port } = new URL(grant.url)
  const request = http.request({
    hostname,
    port,
    method: 'POST',
    path: '/v1/messages',
    headers: { 'x-api-key': grant.token },
  })
  request.end('{}')
  const [response] = (await once(request, 'response')) as [IncomingMessage]
  expect(response.headers['content-type']).toBe('text/event-stream')
  const [first] = (await once(response, 'data')) as [Buffer]
  expect(first.toString()).toContain('message_start')
  expect(usages).toEqual([]) // not before the end of the answer
  // But what it used so far counts while it is on the way.
  await vi.waitFor(() => expect(grant.used()).toMatchObject({ input: 12, cacheRead: 100, cacheWrite: 7 }))
  more()
  const rest: Buffer[] = []
  response.on('data', (chunk: Buffer) => rest.push(chunk))
  await once(response, 'end')
  expect(Buffer.concat(rest).toString()).toContain('message_stop')
  await vi.waitFor(() => expect(usages).toHaveLength(1))
  expect(usages[0]).toEqual({ model: 'claude-opus-5-5', input: 12, output: 42, cacheRead: 100, cacheWrite: 7 })
  expect(grant.used()).toEqual(usages[0])
})

test('a compressed answer reaches the CLI as it was, and what it used counts, also cut into small pieces', async () => {
  const packed = gzipSync(sse(START, DELTA, { type: 'message_stop' }))
  const { grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'content-encoding': 'gzip' })
    // Byte by byte, with words cut in the middle.
    let at = 0
    const next = () => {
      if (at >= packed.length) return void response.end()
      response.write(packed.subarray(at, at + 7))
      at += 7
      setImmediate(next)
    }
    next()
  })
  const answer = await send(grant.url, { headers: { 'x-api-key': grant.token, 'accept-encoding': 'gzip' }, body: '{}' })
  expect(answer.headers['content-encoding']).toBe('gzip')
  expect(answer.body.equals(packed)).toBe(true)
  await vi.waitFor(() => expect(usages).toHaveLength(1))
  expect(usages[0]).toMatchObject({ input: 12, output: 42, cacheRead: 100, cacheWrite: 7 })
})

test('a request without the key of a turn goes on as it is, like an app of the project with a key of its own', async () => {
  const { api, grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ type: 'message', usage: { input_tokens: 1, output_tokens: 1 } }))
  })
  const own = await send(grant.url, {
    path: '/v1/files',
    method: 'GET',
    headers: { 'x-api-key': 'sk-ant-api03-their-own' },
  })
  expect(own.status).toBe(200)
  const none = await send(grant.url, { method: 'HEAD', path: '/api/hello' })
  expect(none.status).toBe(200)
  expect(api.heard.map(({ method, url, headers }) => [method, url, headers['x-api-key'] ?? null])).toEqual([
    ['GET', '/v1/files', 'sk-ant-api03-their-own'],
    ['HEAD', '/api/hello', null],
  ])
  expect(JSON.stringify(api.heard)).not.toContain(REAL)
  expect(usages).toEqual([]) // not of the task
})

test('a key of a turn is refused for what its CLI never asks, after the turn, and when the money is used up', async () => {
  let left = 1
  const { api, proxy, grant } = await setup(
    (_, response) => {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end('{"input_tokens":3}')
    },
    { left: () => left },
  )
  const headers = { 'x-api-key': grant.token }
  const files = await send(grant.url, { method: 'GET', path: '/v1/files', headers })
  expect(files.status).toBe(403)
  expect(JSON.parse(files.body.toString())).toMatchObject({ type: 'error', error: { type: 'permission_error' } })
  const batches = await send(grant.url, { path: '/v1/messages/batches', headers, body: '{}' })
  expect(batches.status).toBe(403)
  for (const path of ['/v1/models/..', '/v1/models/.', '/v1/messages/../files', '/v1/models/%2e%2e']) {
    expect((await send(grant.url, { method: 'GET', path, headers })).status, path).toBe(403)
  }
  // Also behind "Bearer", the way of ANTHROPIC_AUTH_TOKEN.
  const bearer = await send(grant.url, {
    method: 'GET',
    path: '/v1/files',
    headers: { authorization: `Bearer ${grant.token}` },
  })
  expect(bearer.status).toBe(403)

  left = 0
  const spent = await send(grant.url, { headers, body: '{}' })
  expect(spent.status).toBe(400)
  expect(JSON.parse(spent.body.toString()).error.message).toContain('used up')
  // Counting tokens costs nothing.
  expect((await send(grant.url, { path: '/v1/messages/count_tokens', headers, body: '{}' })).status).toBe(200)
  expect((await send(grant.url, { method: 'GET', path: '/v1/models?limit=1000', headers })).status).toBe(200)
  expect(api.heard.map(({ url }) => url)).toEqual(['/v1/messages/count_tokens', '/v1/models?limit=1000'])

  grant.revoke()
  left = 10
  const after = await send(grant.url, { headers, body: '{}' })
  expect(after.status).toBe(401)
  expect(JSON.parse(after.body.toString())).toMatchObject({ error: { type: 'authentication_error' } })
  // A made up one is the same, and never goes on to the API.
  const madeUp = await send(grant.url, { headers: { 'x-api-key': 'vecdo-turn-guessed' }, body: '{}' })
  expect(madeUp.status).toBe(401)
  // Another grant has its own key.
  const other = await proxy.grant({ api: ANTHROPIC_API, account: 'account-2', key: REAL, left: () => 10 })
  expect(other.token).not.toBe(grant.token)
  expect(other.url).toBe(grant.url) // the same port for the same API
  expect(api.heard).toHaveLength(2)
})

test('only requests for this address are taken, not those of a page that found the port, nor for other sites', async () => {
  const { api, grant } = await setup((_, response) => response.end())
  const headers = { 'x-api-key': grant.token }
  expect((await send(grant.url, { headers: { ...headers, host: 'evil.example' }, body: '{}' })).status).toBe(400)
  expect((await send(grant.url, { headers, path: 'http://evil.example/v1/messages', body: '{}' })).status).toBe(400)
  expect((await send(grant.url, { headers, path: '//evil.example/v1/messages', body: '{}' })).status).toBe(400)
  expect(api.heard).toEqual([])
})

test('when the CLI gives up on a request, or the turn ends, the request to the API ends too', async () => {
  const { api, grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(sse(START)) // and never more
  })
  const { hostname, port } = new URL(grant.url)
  const request = http.request({
    hostname,
    port,
    method: 'POST',
    path: '/v1/messages',
    headers: { 'x-api-key': grant.token },
  })
  request.end('{}')
  const [response] = (await once(request, 'response')) as [IncomingMessage]
  await once(response, 'data')
  request.destroy()
  await vi.waitFor(() => expect(api.closed).toEqual(['/v1/messages']))
  // What it used up to there costs that, and counts, but not as an answer that ended, which the CLI counts.
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(grant.used()).toMatchObject({ input: 12, cacheRead: 100, cacheWrite: 7 })
  expect(usages).toEqual([])

  const again = http.request({
    hostname,
    port,
    method: 'POST',
    path: '/v1/messages',
    headers: { 'x-api-key': grant.token },
  })
  again.on('error', () => {}) // it is cut off
  again.end('{}')
  const [second] = (await once(again, 'response')) as [IncomingMessage]
  second.on('error', () => {})
  await once(second, 'data')
  grant.revoke()
  await vi.waitFor(() => expect(api.closed).toHaveLength(2))
})

test('an API that cannot be reached answers in its own format, so that the CLI tries again', async () => {
  const closed = http.createServer()
  await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve))
  const port = (closed.address() as AddressInfo).port
  await new Promise<void>((resolve) => closed.close(() => resolve()))
  const proxy = new KeyProxy({ upstream: () => new URL(`http://127.0.0.1:${port}`) })
  onTestFinished(() => proxy.close())
  const grant = await proxy.grant({ api: ANTHROPIC_API, account: 'account-1', key: REAL, left: () => 10 })
  const answer = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: '{}' })
  expect(answer.status).toBe(502)
  const said = JSON.parse(answer.body.toString())
  expect(said).toMatchObject({ type: 'error', error: { type: 'api_error' } })
  expect(said.error.message).toContain('api.anthropic.com')
  expect(JSON.stringify(said)).not.toContain(REAL)
})

test('the watch holds against what the CLI said only answers that ended a while before, twice, or once at the end', () => {
  let clock = 0
  let flying = 0
  const ends: { at: number; tokens: number }[] = []
  const ended = (asOf: number) => ends.findLast(({ at }) => at <= asOf)?.tokens ?? 0
  const end = (tokens: number) => ends.push({ at: clock, tokens: (ends.at(-1)?.tokens ?? 0) + tokens })
  const options = { ended, all: () => (ends.at(-1)?.tokens ?? 0) + flying, now: () => clock, lagMs: 1_000 }
  const watch = new KeyWatch(options)
  // An answer of the CLI that ended a moment before it said what it used: not yet held against it.
  clock = 10_000
  end(300_000)
  clock = 10_050
  expect(watch.heard(0)).toBe(false)
  expect(watch.heard(0)).toBe(false)
  clock = 12_000
  expect(watch.heard(300_000)).toBe(false)
  // Answers of its subagents on the way count for nothing here, however big.
  flying = 900_000
  expect(watch.heard(300_000)).toBe(false)
  expect(watch.heard(300_000)).toBe(false)
  flying = 0
  // Small requests of the CLI that it does not count itself stay within a tenth.
  end(100_000)
  clock = 14_000
  expect(watch.heard(300_000)).toBe(false)
  expect(watch.heard(300_000)).toBe(false)
  // Someone else asks the model with the key: twice in a row more had ended than the CLI says.
  end(500_000)
  clock = 16_000
  expect(watch.heard(310_000)).toBe(false)
  clock = 17_000
  expect(watch.heard(320_000)).toBe(true)

  // At the end of a round, when the CLI has counted all its answers, once is enough.
  expect(new KeyWatch(options).heard(900_000, true)).toBe(false)
  expect(new KeyWatch(options).heard(400_000, true)).toBe(true)

  // While the CLI says nothing, like during a long command: only what it could never have used unsaid, also with what
  // is about to go.
  const quiet = new KeyWatch({ ended: () => 0, all: () => flying, now: () => clock })
  flying = 1_900_000
  expect(quiet.unsaid()).toBe(false)
  expect(quiet.unsaid(200_000)).toBe(true)
})

/** Bytes as they are, on a connection of their own, like a process that writes its own requests. */
function raw(port: number, bytes: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.write(bytes))
    let said = ''
    socket.on('data', (chunk) => {
      said += chunk
      if (/\r\n\r\n/.test(said)) socket.end()
    })
    socket.on('close', () => resolve(said))
    socket.on('error', reject)
  })
}

test('a body never runs into the next request to the API, whatever a request says about its length', async () => {
  const { api, grant } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"type":"message","usage":{"input_tokens":1,"output_tokens":1}}')
  })
  const port = Number(new URL(grant.url).port)
  // A request that it hides in a body, which would get the real key of the request after it on the same connection.
  const hidden = 'DELETE /v1/files/file_of_the_user HTTP/1.1\r\nhost: api.anthropic.com\r\nx-ignore: '
  const host = `Host: 127.0.0.1:${port}`
  const chunked = `GET /x HTTP/1.1\r\n${host}\r\nTransfer-Encoding: chunked\r\n\r\n${hidden.length.toString(16)}\r\n${hidden}\r\n0\r\n\r\n`
  expect(await raw(port, chunked)).toMatch(/^HTTP\/1\.1 200/)
  const named = `DELETE /y HTTP/1.1\r\n${host}\r\nConnection: content-length\r\nContent-Length: ${hidden.length}\r\n\r\n${hidden}`
  expect(await raw(port, named)).toMatch(/^HTTP\/1\.1 200/)
  // Then the CLI asks the model with the key of its turn.
  expect((await send(grant.url, { headers: { 'x-api-key': grant.token }, body: '{}' })).status).toBe(200)
  expect(api.heard.map(({ method, url }) => `${method} ${url}`)).toEqual([
    'GET /x',
    'DELETE /y',
    'POST /v1/messages?beta=true',
  ])
  expect(api.heard[0]?.body.toString()).toBe(hidden)
  expect(api.heard[1]?.body.toString()).toBe(hidden)
  expect(api.heard.filter(({ headers }) => headers['x-api-key'] === REAL)).toHaveLength(1)
})

test('an answer that the API ends with an error costs nothing', async () => {
  const { grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(sse(START, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }))
  })
  const answer = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: '{}' })
  expect(answer.body.toString()).toContain('overloaded_error')
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(usages).toEqual([])
  expect(grant.used()).toMatchObject({ input: 0, output: 0, cacheRead: 0 })
})

test('one key asks the model only so often at the same time, and the CLI tries again', async () => {
  const held: ServerResponse[] = []
  const { grant } = await setup((request, response) => {
    if (request.url !== '/v1/messages') return void response.end('{"input_tokens":3}')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(sse(START))
    held.push(response)
  })
  const { hostname, port } = new URL(grant.url)
  const asking = Array.from({ length: 16 }, () => {
    const request = http.request({
      hostname,
      port,
      method: 'POST',
      path: '/v1/messages',
      headers: { 'x-api-key': grant.token },
    })
    request.on('error', () => {})
    request.end('{}')
    return request
  })
  await vi.waitFor(() => expect(held).toHaveLength(16))
  const more = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: '{}' })
  expect(more.status).toBe(429)
  expect(JSON.parse(more.body.toString())).toMatchObject({ error: { type: 'rate_limit_error' } })
  // Counting tokens is not asking the model.
  expect(
    (await send(grant.url, { path: '/v1/messages/count_tokens', headers: { 'x-api-key': grant.token } })).status,
  ).toBe(200)
  for (const request of asking) request.destroy()
})

test('when far more goes through a key than its CLI could have used unsaid, the proxy stops it by itself', async () => {
  const { grant } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ type: 'message', usage: { input_tokens: 2_500_000, output_tokens: 10 } }))
  })
  const headers = { 'x-api-key': grant.token }
  expect((await send(grant.url, { headers, body: '{}' })).status).toBe(200)
  const stopped = await send(grant.url, { headers, body: '{}' })
  expect(stopped.status).toBe(403)
  expect(JSON.parse(stopped.body.toString())).toMatchObject({
    error: { type: 'permission_error', message: SOMEONE_ELSE },
  })
  expect(grant.stopped()).toBe('someone else')
  expect((await send(grant.url, { headers, body: '{}' })).status).toBe(401)
})

test('what the CLI says it used finds someone else with its key, and a removed account ends its keys', async () => {
  const answer = (_: IncomingMessage, response: ServerResponse) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ type: 'message', usage: { input_tokens: 300_000, output_tokens: 10 } }))
  }
  const { proxy, grant } = await setup(answer, {}, { watchLagMs: 0 })
  const headers = { 'x-api-key': grant.token }
  expect(grant.heard(0)).toBe(false)
  expect((await send(grant.url, { headers, body: '{}' })).status).toBe(200)
  expect(grant.heard(300_010)).toBe(false) // the CLI used it itself
  // Two more answers that the CLI does not know of.
  expect((await send(grant.url, { headers, body: '{}' })).status).toBe(200)
  expect((await send(grant.url, { headers, body: '{}' })).status).toBe(200)
  expect(grant.heard(300_010)).toBe(false)
  expect(grant.heard(300_010)).toBe(true)
  expect(grant.stopped()).toBe('someone else')
  expect((await send(grant.url, { headers, body: '{}' })).status).toBe(401)

  const one = await proxy.grant({ api: ANTHROPIC_API, account: 'one', key: REAL, left: () => 10 })
  const two = await proxy.grant({ api: ANTHROPIC_API, account: 'two', key: REAL, left: () => 10 })
  proxy.revokeAccount('one')
  expect((await send(one.url, { headers: { 'x-api-key': one.token }, body: '{}' })).status).toBe(401)
  expect((await send(two.url, { headers: { 'x-api-key': two.token }, body: '{}' })).status).toBe(200)
})

/** A body of about `tokens` tokens of text, as the proxy estimates it. */
const bodyOf = (tokens: number) =>
  JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'x'.repeat(tokens * 3) }] })

test('a request to the model counts its estimate from the start, also when its answer is cut off or never comes', async () => {
  const held: ServerResponse[] = []
  const { grant, api } = await setup((_, response) => void held.push(response)) // and never answers
  const { hostname, port } = new URL(grant.url)
  const ask = () => {
    const request = http.request({
      ...{ hostname, port, method: 'POST', path: '/v1/messages' },
      headers: { 'x-api-key': grant.token, 'content-type': 'application/json' },
    })
    request.on('error', () => {})
    request.end(bodyOf(900_000))
    return request
  }
  // On the way, before any answer: its estimate counts at once.
  const first = ask()
  await vi.waitFor(() => expect(held).toHaveLength(1))
  expect(grant.counted()).toBeGreaterThanOrEqual(900_000)
  expect(grant.used()).toMatchObject({ input: 0, output: 0 })
  // Cut off before the answer, as a command could do again and again: it still counts.
  first.destroy()
  await vi.waitFor(() => expect(api.closed).toHaveLength(1))
  const second = ask()
  await vi.waitFor(() => expect(held).toHaveLength(2))
  second.destroy()
  await vi.waitFor(() => expect(api.closed).toHaveLength(2))
  expect(grant.counted()).toBeGreaterThanOrEqual(1_800_000)
  // The next would go past what the CLI could have used unsaid: refused, and the key is stopped.
  const third = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: bodyOf(900_000) })
  expect(third.status).toBe(403)
  expect(JSON.parse(third.body.toString())).toMatchObject({ error: { message: SOMEONE_ELSE } })
  expect(grant.stopped()).toBe('someone else')
  expect(held).toHaveLength(2)
})

test('requests to the model on the way count together, so that many at once cannot get past the limit', async () => {
  const held: ServerResponse[] = []
  const { grant } = await setup((_, response) => void held.push(response))
  const { hostname, port } = new URL(grant.url)
  const statuses = await Promise.all(
    [1, 2, 3].map(
      (n) =>
        new Promise<number>((resolve) => {
          const request = http.request(
            {
              ...{ hostname, port, method: 'POST', path: '/v1/messages' },
              headers: { 'x-api-key': grant.token, 'content-type': 'application/json' },
            },
            (response) => resolve(response.statusCode ?? 0),
          )
          request.on('error', () => resolve(-1))
          // One after another, so that the order is known.
          setTimeout(() => request.end(bodyOf(800_000)), n * 100)
          // The first two are held by the API and never answer: they end with the test.
          setTimeout(() => resolve(0), 2_000)
        }),
    ),
  )
  // 800,000 + 800,000 on the way, and 800,000 more would be past 2,000,000: refused, and the two on the way end with the
  // key.
  expect(statuses).toEqual([-1, -1, 403])
  expect(held).toHaveLength(2)
})

test('answers on the way and answers cut off are never held against what the CLI said, only those that ended', async () => {
  let more: (() => void)[] = []
  const { grant } = await setup(
    (_, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(sse({ type: 'message_start', message: { model: 'm', usage: { input_tokens: 400_000 } } }))
      more.push(() => response.end(sse(DELTA, { type: 'message_stop' })))
    },
    {},
    { watchLagMs: 0 },
  )
  const { hostname, port } = new URL(grant.url)
  const stream = () => {
    const request = http.request({
      ...{ hostname, port, method: 'POST', path: '/v1/messages' },
      headers: { 'x-api-key': grant.token },
    })
    request.on('error', () => {})
    request.end('{}')
    return once(request, 'response').then(([response]) => {
      ;(response as IncomingMessage).on('data', () => {}).on('error', () => {})
      return request
    })
  }
  // Like subagents of the CLI: three answers on the way at each word of the CLI, which has not counted them yet.
  const flying = await Promise.all([stream(), stream(), stream()])
  await vi.waitFor(() => expect(grant.used().input).toBe(1_200_000))
  expect(grant.heard(0)).toBe(false)
  expect(grant.heard(0)).toBe(false)
  expect(grant.heard(0)).toBe(false)
  // One that the CLI gave up on, like when it tried again: neither.
  flying[0]?.destroy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(grant.heard(0)).toBe(false)
  expect(grant.heard(0)).toBe(false)
  // When the others end, the CLI says so too.
  for (const end of more.splice(1)) end()
  await vi.waitFor(() => expect(grant.used().output).toBe(84))
  expect(grant.heard(800_084)).toBe(false)
  expect(grant.heard(800_084, true)).toBe(false)
  expect(grant.stopped()).toBeNull()
  more = []
})

test('an answer packed in a way that the proxy cannot read counts its estimate, as it cannot say what it used', async () => {
  const { grant, usages } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'compress' })
    response.end('not readable')
  })
  const answer = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: bodyOf(500_000) })
  expect(answer.status).toBe(200)
  expect(answer.body.toString()).toBe('not readable')
  await vi.waitFor(() => expect(grant.counted()).toBeGreaterThanOrEqual(500_000))
  expect(usages).toEqual([]) // not as an answer that ended, which the CLI counts
})

test('an answer that reached its end counts as one, also when the CLI closes the connection as soon as it read the end', async () => {
  const { grant, usages } = await setup(
    (_, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      // The end of the answer, but not of the response, which the API sends a moment later.
      response.write(sse(START, DELTA, { type: 'message_stop' }))
    },
    {},
    { watchLagMs: 0 },
  )
  const { hostname, port } = new URL(grant.url)
  const request = http.request({
    ...{ hostname, port, method: 'POST', path: '/v1/messages' },
    headers: { 'x-api-key': grant.token },
  })
  request.on('error', () => {})
  request.end('{}')
  const [response] = (await once(request, 'response')) as [IncomingMessage]
  let text = ''
  for await (const chunk of response) {
    text += chunk
    if (text.includes('message_stop')) break // and closes, like the CLI
  }
  request.destroy()
  await vi.waitFor(() => expect(usages).toHaveLength(1))
  expect(usages[0]).toMatchObject({ input: 12, output: 42, cacheRead: 100, cacheWrite: 7 })
  // So it is held against what the CLI says: here it said so.
  expect(grant.heard(161)).toBe(false)
  expect(grant.heard(161, true)).toBe(false)
})

test('an answer that does not reach its end counts at least 200,000 tokens, also after its start said less', async () => {
  const { grant, api } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(sse(START)) // and nothing more
  })
  const { hostname, port } = new URL(grant.url)
  // Like a command that sends a PDF by its address, which the API reads for far more than its few letters, and gives up
  // on each answer once it started.
  const pdf = { type: 'document', source: { type: 'url', url: 'https://example.com/a.pdf' } }
  const cut = async () => {
    const request = http.request({
      ...{ hostname, port, method: 'POST', path: '/v1/messages' },
      headers: { 'x-api-key': grant.token },
    })
    request.on('error', () => {})
    request.end(JSON.stringify({ model: 'm', messages: [{ role: 'user', content: [pdf] }] }))
    const [response] = (await once(request, 'response')) as [IncomingMessage]
    response.on('error', () => {})
    await once(response, 'data')
    request.destroy()
  }
  for (let n = 1; n <= 10; n++) {
    await cut()
    await vi.waitFor(() => expect(grant.counted()).toBeGreaterThanOrEqual(n * 200_000))
  }
  expect(api.closed).toHaveLength(10)
  // What the answers said they used stays what they said.
  expect(grant.used()).toMatchObject({ input: 120, cacheRead: 1_000 })
  // Ten of them are as much as the CLI could use unsaid: the next is refused, and the key is stopped.
  const next = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: bodyOf(10) })
  expect(next.status).toBe(403)
  expect(grant.stopped()).toBe('someone else')
})

test('an answer cut off after its start counts what went in and its max_tokens, so that drops never stop the key', async () => {
  const { grant, api } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(sse(START)) // and nothing more
  })
  const cut = cutAfterStart(grant)
  // Like the network dropping six streams at once, twice (review round 4, F3): each counts what went in, 119 as its
  // start said, and as much as it may answer, never its whole context.
  for (let n = 0; n < 12; n++) await cut({ model: 'm', max_tokens: 4_096, messages: [{ role: 'user', content: 'hi' }] })
  await vi.waitFor(() => expect(api.closed).toHaveLength(12))
  await vi.waitFor(() => expect(grant.counted()).toBe(12 * (119 + 4_096)))
  expect(grant.stopped()).toBeNull()
})

test('an answer cut off counts its whole context when the API may do more for it, or nothing says how much it answers', async () => {
  const { grant, api } = await setup((_, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.write(sse(START)) // and nothing more
  })
  const cut = cutAfterStart(grant)
  const messages = [{ role: 'user', content: 'hi' }]
  // A search on the web, which the API runs itself and may ask the model again for.
  await cut({ model: 'm', max_tokens: 4_096, tools: [{ type: 'web_search_20250305', name: 'web_search' }], messages })
  await vi.waitFor(() => expect(grant.counted()).toBe(200_000))
  // The tools of the CLI itself still count by max_tokens.
  const own = { name: 'Read', description: 'Reads a file', input_schema: { type: 'object' } }
  await cut({ model: 'm', max_tokens: 4_096, tools: [own, { ...own, type: 'custom' }], messages })
  await vi.waitFor(() => expect(grant.counted()).toBe(200_000 + 119 + 4_096))
  // No max_tokens, or one that is no number of tokens.
  await cut({ model: 'm', messages })
  await cut({ model: 'm', max_tokens: '4096', messages })
  await vi.waitFor(() => expect(grant.counted()).toBe(3 * 200_000 + 119 + 4_096))
  expect(api.closed).toHaveLength(4)
  expect(grant.stopped()).toBeNull()
})

test('an answer cut off before its start counts its whole context, the large one when the request asks for it', async () => {
  const { grant, api } = await setup(() => {}) // and never answers
  const { hostname, port } = new URL(grant.url)
  const ask = (headers: Record<string, string>) => {
    const request = http.request({
      ...{ hostname, port, method: 'POST', path: '/v1/messages' },
      headers: { 'x-api-key': grant.token, ...headers },
    })
    request.on('error', () => {})
    request.end(JSON.stringify({ model: 'm', max_tokens: 4_096, messages: [{ role: 'user', content: 'hi' }] }))
    return request
  }
  // Nothing said yet what went in, which could be as much as its context holds.
  const first = ask({})
  await vi.waitFor(() => expect(api.heard).toHaveLength(1))
  first.destroy()
  await vi.waitFor(() => expect(grant.counted()).toBe(200_000))
  const large = ask({ 'anthropic-beta': 'interleaved-thinking-2025-05-14,context-1m-2025-08-07' })
  await vi.waitFor(() => expect(api.heard).toHaveLength(2))
  large.destroy()
  await vi.waitFor(() => expect(grant.counted()).toBe(1_200_000))
  expect(grant.stopped()).toBeNull()
})

test('a picture and a PDF in base64 are estimated at what the API counts for them, the rest by its letters', () => {
  const data = 'A'.repeat(300_000) // like base64
  const estimate = (json: unknown) => estimateTokens(json, ANTHROPIC_API)
  const asked = (block: object) => ({ messages: [{ role: 'user', content: [block] }] })
  const picture = { type: 'base64', media_type: 'image/png', data }
  expect(estimate(asked({ type: 'image', source: picture }))).toBeLessThan(2_000)
  // Also in the result of a tool.
  const result = { type: 'tool_result', tool_use_id: 't', content: [{ type: 'image', source: picture }] }
  expect(estimate(asked(result))).toBeLessThan(2_000)
  // A PDF counts by its letters, but never more than its pages could: a scanned one of 5 MB (review round 4, F2).
  const pdf = (letters: number) => ({ type: 'base64', media_type: 'application/pdf', data: 'A'.repeat(letters) })
  expect(estimate(asked({ type: 'document', source: pdf(30_000) }))).toBeGreaterThanOrEqual(10_000)
  const scanned = estimate(asked({ type: 'document', source: pdf(Math.ceil((5 * 1024 * 1024 * 4) / 3)) }))
  expect(scanned).toBeGreaterThanOrEqual(100_000)
  expect(scanned).toBeLessThan(101_000)
  // What only looks like a picture, elsewhere than in the content, counts by its letters (F4), and so does a text.
  expect(estimate({ messages: [], metadata: { type: 'image', source: picture } })).toBeGreaterThanOrEqual(100_000)
  expect(estimate(asked({ type: 'image', source: { ...picture, media_type: 'text/plain' } }))).toBeGreaterThan(99_999)
  expect(
    estimate(asked({ type: 'document', source: { type: 'text', media_type: 'text/plain', data } })),
  ).toBeGreaterThan(99_999)
  expect(estimate({ data })).toBeGreaterThanOrEqual(100_000)
  // The names count too (F4).
  expect(estimate({ ['k'.repeat(300_000)]: 1 })).toBeGreaterThanOrEqual(100_000)
  // And no depth of nesting stops it (F5).
  const deep = JSON.parse(`${'['.repeat(1_000_000)}"x"${']'.repeat(1_000_000)}`)
  expect(estimate(deep)).toBe(1)
})

test('a request to the model that comes packed is refused, and never sent on', async () => {
  const { grant, api } = await setup((_, response) => response.end('{}'))
  // What it holds is not always what the API unpacks: Node stops after the first of several streams (review round 4, F4).
  const twice = Buffer.concat([gzipSync(bodyOf(10)), Buffer.alloc(8), gzipSync(bodyOf(900_000))])
  const tries = [
    { coding: 'gzip', body: gzipSync(bodyOf(900_000)) },
    { coding: 'gzip', body: twice },
    { coding: 'br', body: brotliCompressSync(bodyOf(10)) },
    { coding: 'identity, deflate', body: deflateSync(bodyOf(10)) },
    { coding: 'zstd', body: Buffer.from('x') },
    { coding: 'compress', body: Buffer.from('x') },
    { coding: 'toString', body: Buffer.from('x') },
  ]
  for (const { coding, body } of tries) {
    const refused = await send(grant.url, { headers: { 'x-api-key': grant.token, 'content-encoding': coding }, body })
    expect(refused.status, coding).toBe(403)
    expect(String(refused.body), coding).toContain('only as it is')
  }
  expect(api.heard).toHaveLength(0)
  // As it is, it goes on.
  const plain = await send(grant.url, {
    headers: { 'x-api-key': grant.token, 'content-encoding': 'identity' },
    body: bodyOf(10),
  })
  expect(plain.status).toBe(200)
  expect(api.heard).toHaveLength(1)
  expect(grant.stopped()).toBeNull()
})

test('a request nested ever so deep is estimated and goes on, and never stops the proxy', async () => {
  // Each answer says what it used, as the API's do: one without it would count as cut off, as much as its context.
  const { grant, api } = await setup((_, response) =>
    response.end(JSON.stringify({ type: 'message', usage: { input_tokens: 1, output_tokens: 1 } })),
  )
  const deep = `{"model":"m","messages":${'['.repeat(2_000_000)}${']'.repeat(2_000_000)}}`
  const sent = await send(grant.url, { headers: { 'x-api-key': grant.token }, body: deep })
  expect(sent.status).toBe(200)
  expect(api.heard).toHaveLength(1)
  // And its place among those at once is free again.
  for (let n = 0; n < 20; n++) {
    expect((await send(grant.url, { headers: { 'x-api-key': grant.token }, body: bodyOf(10) })).status).toBe(200)
  }
})
