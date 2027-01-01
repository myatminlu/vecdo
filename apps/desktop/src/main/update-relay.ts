import { randomBytes } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ASK_AS_ANYBODY, type DownloadProgress } from '../shared/updates.ts'

// How far the download of an update is, on macOS. Squirrel.Mac downloads without saying how much it has, so Vecdo hands
// it the feed and the files itself, from a server that only this computer reaches, and counts what goes through. Nothing
// about what may be installed changes: the feed and the files come from the same places as before, and Squirrel.Mac still
// checks the digest of the feed and that Apple's signature is of the same developer. No Electron here, so that tests can
// run it.

/** The least time between two reports of the progress. */
const REPORT_EVERY_MS = 250

export interface Relay {
  /** The feed for Squirrel.Mac. */
  url: string
  /** Whether a file broke off since this was asked last: then a new check gets it without this server. */
  brokeOff(): boolean
  close(): void
}

/** The file of a feed that Squirrel.Mac downloads: the whole app, or the delta of it. */
interface File {
  url: string
  size: number
  version: string | null
}

/** An entry of a feed with the address of a file and its size, as far as it is one. */
function fileOf(entry: unknown): { url: string; size: number } | null {
  const { url, size } = (entry ?? {}) as { url?: unknown; size?: unknown }
  return typeof url === 'string' ? { url, size: typeof size === 'number' && size > 0 ? size : 0 } : null
}

/**
 * Serves the feed at `feed` on this computer, with the files of its releases at addresses of its own, which it gets from
 * where the feed says when Squirrel.Mac asks for them. A feed it does not understand goes through as it is, and a file
 * that it does not get is left to Squirrel.Mac at its own address, so that an update never depends on it.
 */
export async function startRelay({
  feed,
  fetch,
  onProgress,
  now = () => Date.now(),
}: {
  feed: string
  fetch: (url: string, init: { signal: AbortSignal } & typeof ASK_AS_ANYBODY) => Promise<Response>
  onProgress: (progress: DownloadProgress) => void
  now?: () => number
}): Promise<Relay> {
  // Only who knows this address gets an answer, so that no page in a browser of this computer does.
  const secret = randomBytes(24).toString('hex')
  const files = new Map<string, File>()
  /** A file broke off on its way: the next try goes to its own address, without this server. */
  let broken = false
  let told = false

  /** Over HTTPS, like the feed itself; only a feed of a test on this computer names files that are there too. */
  const trusted = (url: string) => {
    try {
      const { protocol, origin } = new URL(url)
      return protocol === 'https:' || origin === new URL(feed).origin
    } catch {
      return false
    }
  }

  /** The feed with the files of its releases at the addresses of this server. */
  const rewritten = (body: string): string => {
    if (broken) return body
    const parsed = JSON.parse(body) as { currentRelease?: unknown; releases?: { updateTo?: Record<string, unknown> }[] }
    const version = typeof parsed.currentRelease === 'string' ? parsed.currentRelease : null
    const own = (entry: unknown) => {
      const file = fileOf(entry)
      if (!file || !trusted(file.url)) return entry
      const id = randomBytes(8).toString('hex')
      files.set(id, { ...file, version })
      return { ...(entry as object), url: `${base()}/file/${id}` }
    }
    files.clear()
    const releases = parsed.releases?.map((release) =>
      release.updateTo
        ? {
            ...release,
            updateTo: {
              ...(own(release.updateTo) as object),
              ...(release.updateTo.delta ? { delta: own(release.updateTo.delta) } : {}),
            },
          }
        : release,
    )
    return JSON.stringify({ ...parsed, ...(releases ? { releases } : {}) })
  }

  const sendFeed = async (response: ServerResponse, signal: AbortSignal) => {
    let from: Response
    let body: string
    try {
      from = await fetch(feed, { signal, ...ASK_AS_ANYBODY })
      body = await from.text()
    } catch (error) {
      if (signal.aborted) throw error
      // Like without a network: Squirrel.Mac then says in its own words what is wrong.
      return void response.writeHead(302, { location: feed }).end()
    }
    try {
      if (from.ok) body = rewritten(body)
    } catch {} // not a feed that this understands: Squirrel.Mac reads it as it is
    response.writeHead(from.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body)
  }

  const sendFile = async (file: File, response: ServerResponse, signal: AbortSignal) => {
    let from: Response
    try {
      from = await fetch(file.url, { signal, ...ASK_AS_ANYBODY })
      if (!from.ok || !from.body) throw new Error(`HTTP ${from.status}`)
    } catch (error) {
      if (signal.aborted) throw error
      broken = true
      response.writeHead(302, { location: file.url }).end()
      return
    }
    const length = from.headers.get('content-encoding') ? 0 : Number(from.headers.get('content-length') ?? 0)
    const total = length || file.size
    response.writeHead(200, {
      'content-type': 'application/octet-stream',
      ...(length ? { 'content-length': length } : {}),
    })
    let received = 0
    let reported = Number.NEGATIVE_INFINITY
    const report = (last = false) => {
      if (!last && now() - reported < REPORT_EVERY_MS) return
      reported = now()
      onProgress({ version: file.version, received, total: Math.max(total, received) })
    }
    report()
    try {
      for await (const chunk of from.body as unknown as AsyncIterable<Uint8Array>) {
        received += chunk.byteLength
        // As fast as Squirrel.Mac takes it, so that the whole app does not wait in memory.
        if (!response.write(chunk)) await drained(response, signal)
        report()
      }
    } catch (error) {
      broken = true
      throw error
    }
    response.end()
    report(true)
  }

  const server = createServer((request, response) => {
    const [, given, what, id] = (request.url ?? '').split('/')
    if (given !== secret || request.method !== 'GET') return void response.writeHead(404).end()
    const gone = new AbortController()
    response.on('close', () => gone.abort())
    const file = what === 'file' ? files.get(id ?? '') : undefined
    const sent = what === 'feed' ? sendFeed(response, gone.signal) : file ? sendFile(file, response, gone.signal) : null
    if (!sent) return void response.writeHead(404).end()
    sent.catch(() => {
      // Squirrel.Mac says what a broken connection means.
      if (response.headersSent) response.destroy()
      else response.writeHead(502).end()
    })
  })
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${secret}`
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  server.unref()
  return {
    url: `${base()}/feed`,
    brokeOff: () => {
      const now = broken && !told
      told ||= broken
      return now
    },
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

/** Until a response takes more, or who asked is gone. */
function drained(response: ServerResponse, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const gone = () => reject(new Error('The download was stopped'))
    if (signal.aborted) return gone()
    signal.addEventListener('abort', gone, { once: true })
    response.once('drain', () => {
      signal.removeEventListener('abort', gone)
      resolve()
    })
  })
}
