import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import {
  type ClientRequest,
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions,
  request as requestOf,
} from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import electronUpdater from 'electron-updater'
import { afterEach, expect, test } from 'vitest'
import { appUpdateYml } from '../src/shared/app-update.ts'

// What an update of Vecdo for Windows tells GitHub: nothing by which it knows one installation from another.
// electron-updater makes a random number, keeps it in .updaterId and sends it each time as x-user-staging-id, for
// releases that only some of the users get, which Vecdo does not make. patches/electron-updater@….patch takes that out.
//
// electron-updater runs here as the app has it, with the app-update.yml of a release. Only what it asks GitHub goes to a
// server of this computer, which writes down every header. When this fails after an update of the package, look for what
// it sends now, and change the patch.

/** How electron-updater asks for something: all of it but the one call of Electron, which tests do not have. */
const { ElectronHttpExecutor } = createRequire(import.meta.url)('electron-updater/out/electronHttpExecutor.js') as {
  ElectronHttpExecutor: new () => object
}

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close()
})

const sha512 = (data: Buffer) => createHash('sha512').update(data).digest('base64')
const BLOCK = 1_000
/** An installer of ten parts, of which two versions have all but some in common. */
const installer = (parts: string) => Buffer.concat([...parts].map((part) => Buffer.alloc(BLOCK, part)))
const OLD = installer('abcdefghij')
const NEW = installer('abXdefYhij')
/** The blockmap that electron-builder makes beside an installer: which parts it has. */
const blockmap = (file: Buffer) => {
  const parts = Array.from({ length: file.length / BLOCK }, (_, at) => file.subarray(at * BLOCK, (at + 1) * BLOCK))
  const checksums = parts.map((part) => createHash('sha256').update(part).digest('base64'))
  const files = [{ name: 'file', offset: 0, checksums, sizes: parts.map((part) => part.length) }]
  return gzipSync(JSON.stringify({ version: '2', files }))
}

interface Asked {
  url: string
  headers: IncomingHttpHeaders
}

/** GitHub with a release 0.2.0 of Vecdo, as far as electron-updater asks for it. */
async function github(digest = sha512(NEW)) {
  const asked: Asked[] = []
  const releases = '/myatminlu/vecdo/releases'
  const latest = [
    'version: 0.2.0',
    `files:\n  - url: Vecdo-Setup-0.2.0.exe\n    sha512: ${digest}\n    size: ${NEW.length}`,
    `path: Vecdo-Setup-0.2.0.exe\nsha512: ${digest}`,
    "releaseDate: '2027-01-01T00:00:00.000Z'\n",
  ].join('\n')
  const files: Record<string, string | Buffer> = {
    [`${releases}.atom`]: `<?xml version="1.0"?><feed><entry><title>0.2.0</title><content>New</content><link href="https://github.com${releases}/tag/v0.2.0"/></entry></feed>`,
    [`${releases}/latest`]: JSON.stringify({ tag_name: 'v0.2.0' }),
    [`${releases}/download/v0.2.0/latest.yml`]: latest,
    [`${releases}/download/v0.2.0/Vecdo-Setup-0.2.0.exe`]: NEW,
    [`${releases}/download/v0.2.0/Vecdo-Setup-0.2.0.exe.blockmap`]: blockmap(NEW),
    [`${releases}/download/v0.1.0/Vecdo-Setup-0.1.0.exe.blockmap`]: blockmap(OLD),
  }
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost')
    asked.push({ url: `https://${request.headers.host}${request.url}`, headers: request.headers })
    // As GitHub does: a number for who asks, and each file of a release from another host.
    response.setHeader('set-cookie', `_octo=GH1.1.${asked.length}; Max-Age=31536000; path=/`)
    if (request.headers.host === 'github.com' && pathname.includes('/download/'))
      return void response.writeHead(302, { location: `https://release-assets.githubusercontent.com${pathname}` }).end()
    const file = files[pathname]
    if (file === undefined) return void response.writeHead(404).end()
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '') ?? []
    if (from === undefined) return void response.end(file)
    response.writeHead(206).end(Buffer.from(file).subarray(Number(from), Number(to) + 1))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closing.push(() => {
    server.closeAllConnections()
    server.close()
  })
  return { asked, port: (server.address() as AddressInfo).port }
}

/**
 * An installed Vecdo 0.1.0 for Windows that looks for a new version, with the updater as `updates.ts` sets it. It gets
 * only the parts of the installer that changed, or without `parts` all of it, as where the earlier one is gone.
 */
async function installation(port: number, parts = true) {
  const home = mkdtempSync(join(tmpdir(), 'vecdo-update-'))
  closing.push(() => rmSync(home, { recursive: true, force: true }))
  const userData = join(home, 'Vecdo')
  const cache = join(home, 'vecdo-updater')
  for (const folder of [userData, cache]) mkdirSync(folder)
  const config = join(home, 'app-update.yml')
  writeFileSync(config, appUpdateYml({}))
  // What the installer of 0.1.0 left, so that only the parts that changed are downloaded.
  writeFileSync(join(cache, 'installer.exe'), OLD)
  const updater = new electronUpdater.NsisUpdater(null, {
    ...{ version: '0.1.0', name: 'Vecdo', isPackaged: true, appUpdateConfigPath: config },
    ...{ userDataPath: userData, baseCachePath: home, whenReady: async () => {} },
    ...{ quit: () => {}, relaunch: () => {}, onQuit: () => {} },
  } as never)
  updater.logger = null
  updater.autoInstallOnAppQuit = false
  updater.on('error', () => {})
  /** `net.request` of Electron, as far as the updater needs it: a redirect is an event. Each host is this test's server. */
  class ToTest extends ElectronHttpExecutor {
    createRequest(options: RequestOptions, answer: (response: IncomingMessage) => void): ClientRequest {
      const { hostname, path, headers } = options
      const asking = requestOf({ host: '127.0.0.1', port, path, headers: { ...headers, host: hostname ?? '' } })
      asking.on('response', (response) => {
        const { location } = response.headers
        if (!location) return answer(response)
        response.resume()
        const to = new URL(location)
        const next = { ...options, hostname: to.hostname, path: to.pathname + to.search }
        Object.assign(asking, { followRedirect: () => this.createRequest(next, answer).end() })
        asking.emit('redirect', response.statusCode, 'GET', location)
      })
      return asking
    }
  }
  const _testOnlyOptions = { platform: 'win32', isUseDifferentialDownload: parts }
  Object.assign(updater, { httpExecutor: new ToTest(), _testOnlyOptions })
  return { updater, userData, cache }
}

test('two installations say exactly the same to GitHub, from the look for a version to the last part of it', async () => {
  const { asked, port } = await github()
  /** All that one installation asks until it has the new version. */
  const update = async (parts: boolean) => {
    const { updater, userData, cache } = await installation(port, parts)
    // Twice, because what the first look gets may not come along with the next one.
    updater.autoDownload = false
    await updater.checkForUpdates()
    updater.autoDownload = true
    const found = await updater.checkForUpdates()
    const [file] = (await found?.downloadPromise) ?? []
    expect(readFileSync(file ?? '').equals(NEW)).toBe(true)
    expect(readdirSync(join(cache, 'pending'))).toContain('Vecdo-Setup-0.2.0.exe')
    // Nor does it make such a number for later.
    expect(readdirSync(userData)).toEqual([])
    return asked.splice(0)
  }
  const inParts = await update(true)
  const whole = await update(false)
  expect(await update(true)).toEqual(inParts)
  expect(await update(false)).toEqual(whole)

  // All of it was asked for: the list, which is the newest, latest.yml, both blockmaps, and the installer in each way.
  const names = (one: Asked[]) =>
    new Set(one.map(({ url, headers }) => `${new URL(url).pathname.split('/').at(-1)} ${headers.range ?? ''}`.trim()))
  const look = ['releases.atom', 'latest', 'latest.yml']
  expect(names(whole)).toEqual(new Set([...look, 'Vecdo-Setup-0.2.0.exe']))
  expect(names(inParts)).toEqual(
    new Set([
      ...[...look, 'Vecdo-Setup-0.2.0.exe.blockmap', 'Vecdo-Setup-0.1.0.exe.blockmap'],
      ...['Vecdo-Setup-0.2.0.exe bytes=2000-2999', 'Vecdo-Setup-0.2.0.exe bytes=6000-6999'],
    ]),
  )
  // And no header but these, of which each says the same for everybody.
  const all = [...inParts, ...whole].map(({ headers }) => headers)
  expect([...new Set(all.flatMap((headers) => Object.keys(headers)))].sort()).toEqual([
    'accept',
    'cache-control',
    'connection',
    'host',
    'range',
    'user-agent',
  ])
  expect(new Set(all.map((headers) => headers['user-agent']))).toEqual(new Set(['electron-builder']))
})

test.each([true, false])('an installer that is not the one of latest.yml is refused (in parts: %s)', async (parts) => {
  const { port } = await github(sha512(OLD))
  const { updater, cache } = await installation(port, parts)
  const found = await updater.checkForUpdates()
  await expect(found?.downloadPromise).rejects.toThrow('sha512 checksum mismatch')
  const pending = join(cache, 'pending')
  expect(existsSync(pending) ? readdirSync(pending) : []).toEqual([])
})
