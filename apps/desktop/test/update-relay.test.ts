import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { startRelay } from '../src/main/update-relay.ts'
import { type DownloadProgress, feedOf } from '../src/shared/updates.ts'

// The server on this computer through which Squirrel.Mac reads an update, so that Vecdo can say how far it is. What it
// must never do is stand in the way of an update.

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

async function serve(handle: RequestListener) {
  const server = createServer(handle)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closing.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const ZIP = Buffer.alloc(400_000, 'z')
const DELTA = Buffer.alloc(3_000, 'd')

/** A release on a server of this computer, and the relay in front of it. `file`: how it gives a file. */
async function release(file?: RequestListener) {
  const asked: string[] = []
  const origin = await serve((request, response) => {
    asked.push(request.url ?? '')
    if (request.url === '/feed.json') return void response.end(JSON.stringify(feed))
    if (file) return void file(request, response)
    const body = request.url === '/app.zip' ? ZIP : DELTA
    response.writeHead(200, { 'content-length': body.length }).end(body)
  })
  const sha256 = 'a'.repeat(64)
  const feed = feedOf({
    version: '0.2.0',
    date: new Date(0),
    zip: { url: `${origin}/app.zip`, sha256, size: ZIP.length },
    delta: { from: '0.1.0', url: `${origin}/app.delta`, sha256, size: DELTA.length },
  })
  const ways: object[] = []
  const progress: DownloadProgress[] = []
  let time = 0
  const relay = await startRelay({
    feed: `${origin}/feed.json`,
    fetch: (url, { signal, ...how }) => {
      ways.push(how)
      return fetch(url, { signal, ...how })
    },
    onProgress: (one) => progress.push(one),
    now: () => (time += 1_000),
  })
  closing.push(relay.close)
  const read = async () => {
    const { updateTo } = (await (await fetch(relay.url)).json()).releases[0]
    return updateTo as (typeof feed.releases)[0]['updateTo']
  }
  return { origin, feed, asked, ways, progress, relay, read }
}

test('the feed stays as it is but for the addresses of its files, which come through with their progress', async () => {
  const { origin, feed, asked, ways, progress, relay, read } = await release()
  const updateTo = await read()
  const original = feed.releases[0]?.updateTo
  expect({ ...updateTo, url: original?.url, delta: { ...updateTo.delta, url: original?.delta?.url } }).toEqual(original)
  for (const url of [updateTo.url, updateTo.delta?.url ?? '']) {
    expect(url.startsWith(origin)).toBe(false)
    expect(new URL(url).origin).toBe(new URL(relay.url).origin)
  }
  // Only the file that is asked for is downloaded: the delta, not the whole app.
  const delta = Buffer.from(await (await fetch(updateTo.delta?.url ?? '')).arrayBuffer())
  expect(delta.equals(DELTA)).toBe(true)
  expect(asked).toEqual(['/feed.json', '/app.delta'])
  // No cookie is kept or sent, by which GitHub would know this installation again.
  expect(ways).toEqual(asked.map(() => ({ cache: 'no-store', credentials: 'omit' })))
  expect(progress.at(-1)).toEqual({ version: '0.2.0', received: 3_000, total: 3_000 })

  progress.length = 0
  const whole = await fetch(updateTo.url)
  expect(whole.headers.get('content-length')).toBe('400000')
  expect(Buffer.from(await whole.arrayBuffer()).equals(ZIP)).toBe(true)
  expect(progress[0]).toEqual({ version: '0.2.0', received: 0, total: 400_000 })
  expect(progress.at(-1)?.received).toBe(400_000)
  const counts = progress.map(({ received }) => received)
  expect(counts).toEqual(counts.toSorted((a, b) => a - b))
})

test('nothing answers without the address that only Vecdo knows, and no file but those of the feed', async () => {
  const { relay, read } = await release()
  await read()
  const { origin, pathname } = new URL(relay.url)
  const own = pathname.split('/')[1]
  for (const path of ['/', '/feed', '/x/feed', `/${own}/file/`, `/${own}/file/../feed.json`, `/${own}/other`])
    expect((await fetch(`${origin}${path}`)).status, path).toBe(404)
  expect((await fetch(relay.url, { method: 'POST' })).status).toBe(404)
})

test('no release yet, and a feed it does not understand, go through as they are', async () => {
  const origin = await serve((request, response) =>
    request.url === '/none.json' ? response.writeHead(404).end('Not Found') : response.end('not a feed'),
  )
  for (const [path, status, body] of [
    ['none.json', 404, 'Not Found'],
    ['odd.json', 200, 'not a feed'],
  ] as const) {
    const relay = await startRelay({
      feed: `${origin}/${path}`,
      fetch: (url, init) => fetch(url, init),
      onProgress() {},
    })
    closing.push(relay.close)
    const answer = await fetch(relay.url)
    expect([answer.status, await answer.text()]).toEqual([status, body])
  }
})

test('a file that it does not get is left to Squirrel.Mac at its own address, and from then on every one', async () => {
  let refuses = true
  const { origin, read } = await release((_, response) => {
    if (refuses) return void response.writeHead(503).end()
    response.end(ZIP)
  })
  const { url } = await read()
  const answer = await fetch(url, { redirect: 'manual' })
  expect([answer.status, answer.headers.get('location')]).toEqual([302, `${origin}/app.zip`])
  refuses = false
  expect((await read()).url).toBe(`${origin}/app.zip`)
})

test('a file that breaks off breaks off for Squirrel.Mac too, never as if it were whole; the next try goes without it', async () => {
  const { origin, progress, read, relay } = await release((_, response) => {
    response.writeHead(200, { 'content-length': ZIP.length })
    response.write(ZIP.subarray(0, 1_000), () => response.destroy())
  })
  const { url } = await read()
  await expect(fetch(url).then((answer) => answer.arrayBuffer())).rejects.toThrow()
  expect(progress.every(({ received, total }) => received < total)).toBe(true)
  // Said once, for one more check.
  expect([relay.brokeOff(), relay.brokeOff()]).toEqual([true, false])
  expect((await read()).url).toBe(`${origin}/app.zip`)
})

test('without a network, Squirrel.Mac asks at the own address of the feed, and says itself what is wrong', async () => {
  const feed = 'https://example.com/feed.json'
  const relay = await startRelay({ feed, fetch: () => Promise.reject(new Error('offline')), onProgress() {} })
  closing.push(relay.close)
  const answer = await fetch(relay.url, { redirect: 'manual' })
  expect([answer.status, answer.headers.get('location')]).toEqual([302, feed])
  expect(relay.brokeOff()).toBe(false)
})

test('a feed may name files over HTTPS or where it is itself, nothing else', async () => {
  const origin = await serve((_, response) =>
    response.end(
      JSON.stringify({
        currentRelease: '0.2.0',
        releases: [{ version: '0.2.0', updateTo: { url: 'http://10.0.0.2/app.zip', size: 1 } }],
      }),
    ),
  )
  const relay = await startRelay({
    feed: `${origin}/feed.json`,
    fetch: (url, init) => fetch(url, init),
    onProgress() {},
  })
  closing.push(relay.close)
  expect((await (await fetch(relay.url)).json()).releases[0].updateTo.url).toBe('http://10.0.0.2/app.zip')
})
