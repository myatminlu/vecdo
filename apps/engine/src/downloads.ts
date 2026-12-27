import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

// What the engine gets from the makers of the programs that it installs: over https only and only from their own servers,
// also where an address leads elsewhere.

/** An address of a maker, and the servers that it may lead to. */
export interface Source {
  address: string
  hosts: string[]
}

/** A file of a maker that never changes: Vecdo knows its size and its SHA-256 beforehand. */
export interface FixedFile extends Source {
  bytes: number
  sha256: string
}

/** How often an address may lead elsewhere: those of the makers lead once, to their downloads. */
const REDIRECTS = 5
/** How often a download that broke off goes on where it stopped, without a byte more in between. */
const RETRIES = 4
/** One that never began is tried only once more: without the internet, the user hears it at once. */
const RETRIES_AT_FIRST = 1
const RETRY_MS = 2_000
/** A download that brings nothing for this long has broken off. */
const STALLED_MS = 60_000
/** And how long all of one may take, also on a slow line. */
const DOWNLOAD_MS = 60 * 60_000

/** What no second try makes right: an address that leads away from its maker, or a file that is not the one of its maker. */
class Wrong extends Error {}

/** What the servers of a source answer: with 200, or with 206 where a `range` was asked for. Else it throws with why. */
export async function follow(
  { address, hosts }: Source,
  get: typeof fetch,
  signal: AbortSignal,
  range?: string,
): Promise<Response> {
  let url = new URL(address)
  for (let hop = 0; ; hop++) {
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || !hosts.includes(url.hostname)) {
      throw new Wrong(`it led to ${url.href}, which is not ${hosts.join(' or ')} over https`)
    }
    const response = await get(url, { redirect: 'manual', signal, ...(range ? { headers: { range } } : {}) })
    const next = response.headers.get('location')
    if ([301, 302, 303, 307, 308].includes(response.status) && next) {
      if (hop >= REDIRECTS) throw new Error('it led elsewhere too often')
      url = new URL(next, url)
      continue
    }
    if (response.status !== 200 && !(range && response.status === 206)) {
      throw new Error(`the server answered ${response.status}`)
    }
    return response
  }
}

/** What fetch says is only "fetch failed" or "terminated"; why is in its cause, like a name that was not found. */
export const causeOf = (error: unknown): Error =>
  error instanceof Error && error.cause instanceof Error ? error.cause : (error as Error)

export interface Getting {
  get: typeof fetch
  signal?: AbortSignal | undefined
  /** How much of it is there, from 0 to 1. */
  progress?: (part: number) => void
  /** How long it waits before it goes on after it broke off. Shorter in tests. */
  retryMs?: number | undefined
}

/**
 * Gets `source` into the new file `file`, and goes on where it stopped when the line breaks off. What counts is what is
 * on the disk in the end: a file of another size or with another SHA-256 throws, before anything of it runs.
 */
export async function getFile(
  source: FixedFile,
  file: string,
  { get, signal: stop, progress, retryMs = RETRY_MS }: Getting,
): Promise<void> {
  const all = AbortSignal.any([AbortSignal.timeout(DOWNLOAD_MS), ...(stop ? [stop] : [])])
  // Only a new file, never one that is there or what a link leads to.
  const to = await open(file, 'wx', 0o600)
  let size = 0
  const goOn = async () => {
    const stalled = new AbortController()
    const timer = setTimeout(() => stalled.abort(new Error('nothing came any more')), STALLED_MS)
    try {
      const signal = AbortSignal.any([all, stalled.signal])
      const response = await follow(source, get, signal, size > 0 ? `bytes=${size}-` : undefined)
      if (response.status === 200) size = 0 // a server that knows no ranges begins anew
      for await (const part of response.body ?? []) {
        timer.refresh()
        if (size + part.length > source.bytes) throw new Wrong('it is larger than the one that its maker published')
        await to.write(part, 0, part.length, size)
        size += part.length
        progress?.(size / source.bytes)
      }
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    for (let failed = 0; size < source.bytes; ) {
      const before = size
      let why: Error = new Error('it broke off')
      try {
        await goOn()
      } catch (error) {
        why = causeOf(error)
        if (all.aborted || why instanceof Wrong || isDiskProblem(why)) throw why
      }
      if (size >= source.bytes) break
      failed = size > before ? 0 : failed + 1
      if (failed > (size > 0 ? RETRIES : RETRIES_AT_FIRST)) throw why
      await wait(retryMs * (failed + 1), undefined, { signal: all })
    }
  } finally {
    await to.close()
  }
  const hash = createHash('sha256')
  for await (const part of createReadStream(file)) hash.update(part as Buffer)
  if (hash.digest('hex') !== source.sha256) throw new Wrong('it is not the file that its maker published')
}

const codeOf = (error: unknown) => (error as { code?: unknown } | null)?.code
const isDiskProblem = (error: Error) => ['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EIO'].includes(String(codeOf(error)))

export const isDiskFull = (error: unknown) => ['ENOSPC', 'EDQUOT'].includes(String(codeOf(causeOf(error))))

const NOT_REACHED = new Set([
  ...['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN'],
  ...['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET'],
])

/** Why a download did not work, for the user: a sentence after "Vecdo could not download it: ", with what helps. */
export function whyNotGot(error: unknown, { address }: Source): string {
  const { name, message } = causeOf(error)
  const code = String(codeOf(causeOf(error)))
  const host = new URL(address).hostname
  if (isDiskFull(error)) return 'the disk is full. Make room on it, then try again.'
  if (NOT_REACHED.has(code)) return `this computer does not reach ${host}. Connect it to the internet, then try again.`
  if (/CERT|SELF_SIGNED|UNABLE_TO_/.test(code)) {
    return `the network of this computer puts itself between Vecdo and ${host}. Try again in another network.`
  }
  return `${name === 'TimeoutError' ? 'it took too long' : message}. Try again.`
}
