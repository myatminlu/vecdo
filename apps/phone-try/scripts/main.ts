import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { startWorld, type World } from './world.ts'

// `pnpm phone:try`: a phone to try Vecdo with before there is one, as a page in the browser of this computer, and beside
// it a computer that is pretended too (`world.ts`). Ends with ctrl+c, and leaves nothing behind.

const PORT = Number(process.env.PORT) || 4390
/** More than the longest thing that the page asks. */
const MOST_BYTES = 10_000
/** So long it may take to end. */
const END_MS = 5_000

let world: World | null = null
let page = ''

/** What the page beside the phone asks of the computer. No other page that is open in a browser may. */
async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const says = (status: number, body: string) => {
    response.writeHead(status, { 'content-type': status === 200 ? 'application/json' : 'text/plain' }).end(body)
  }
  const { host, origin } = request.headers
  const writes = request.method === 'POST'
  if (host !== new URL(page || 'http://-').host || (writes && origin !== page)) return says(403, 'Not from here')
  if (!world) return says(503, 'The computer still starts')
  try {
    if (!writes) return says(200, JSON.stringify(await world.look()))
    let body = ''
    for await (const part of request.setEncoding('utf8')) {
      body += part
      if (body.length > MOST_BYTES) return says(413, 'Too long')
    }
    says(200, JSON.stringify(await world.act(JSON.parse(body))))
  } catch (error) {
    says(400, error instanceof Error ? error.message : String(error))
  }
}

const vite = await createServer({
  ...{ configFile: false, root: dirname(dirname(fileURLToPath(import.meta.url))), logLevel: 'warn' },
  server: { host: '127.0.0.1', port: PORT },
  plugins: [
    react(),
    {
      name: 'computer',
      configureServer: ({ middlewares }) =>
        void middlewares.use('/computer', (request, response) => void answer(request, response)),
    },
  ],
})
await vite.listen()
page = new URL(vite.resolvedUrls?.local[0] ?? `http://127.0.0.1:${PORT}`).origin

/** However this ends, also while the computer still starts, nothing of it stays. */
const folder = mkdtempSync(join(tmpdir(), 'vecdo-phone-'))
process.on('exit', () => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))

let ends = false
/** Once: pnpm passes ctrl+c on, so that it comes twice, and the second one must not cut the first one short. */
async function end(): Promise<void> {
  if (ends) return
  ends = true
  setTimeout(() => process.exit(), END_MS)
  await Promise.allSettled([vite.close(), world?.close()])
  process.exit()
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void end())

world = await startWorld({ page, folder })
console.log(`\n  A pretended phone and computer: ${page}\n  Stop them with ctrl+c.\n`)
