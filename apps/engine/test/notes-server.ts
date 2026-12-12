import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { onTestFinished } from 'vitest'
// @ts-expect-error a plain JavaScript file without types
import { notesServer } from './fakes/notes-mcp.mjs'

/**
 * The notes server over HTTP, behind a key in a header or behind OAuth with registration and PKCE, like most services
 * with a remote MCP server. Everything is kept in memory.
 */
export async function startNotes(login: { header: string } | 'oauth' | { client: string; secret: string }) {
  const notes = ['The launch colour is teal.']
  const calls: string[] = []
  const stats = { registrations: 0, logins: 0, refused: 0, scopes: [] as string[], secrets: [] as string[] }
  // Like Google's servers: no registration, only a client of the user's own, which asks for the scopes it wants.
  const own = typeof login === 'object' && 'client' in login ? login : null
  const isOauth = login === 'oauth' || own !== null
  const clients = new Map<string, { redirect_uris: string[] }>()
  const codes = new Map<string, string>()
  const tokens = new Set<string>()
  const mcp = toNodeHandler(createMcpHandler(() => notesServer(notes, calls)))
  let base = ''

  const isAllowed = (request: IncomingMessage) =>
    isOauth
      ? tokens.has(request.headers.authorization?.replace(/^Bearer /, '') ?? '')
      : typeof login === 'object' && 'header' in login && request.headers['x-api-key'] === login.header

  const http = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', base)
    const json = (status: number, body: object) =>
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    const form = async () => new URLSearchParams(await text(request))
    if (!isOauth && url.pathname !== '/mcp') return void response.writeHead(404).end()
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      // A server like Google's lists also scopes that change something.
      const scopes = own ? { scopes_supported: ['notes.read', 'notes.write'] } : {}
      return json(200, { resource: `${base}/mcp`, authorization_servers: [base], ...scopes })
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, {
        issuer: base,
        ...{ authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token` },
        ...(own ? {} : { registration_endpoint: `${base}/register` }),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: own ? ['client_secret_post'] : ['none'],
      })
    }
    if (own && url.pathname === '/register') return json(404, { error: 'registration is not supported' })
    if (url.pathname === '/register') {
      stats.registrations++
      const client = { ...JSON.parse(await text(request)), client_id: randomUUID() }
      clients.set(client.client_id, client)
      return json(201, client)
    }
    if (url.pathname === '/authorize') {
      const redirect = url.searchParams.get('redirect_uri') ?? ''
      const client = url.searchParams.get('client_id') ?? ''
      // A desktop client of the user's own may come back to any port of this computer.
      const isKnown = own
        ? client === own.client && redirect.startsWith('http://127.0.0.1:')
        : clients.get(client)?.redirect_uris.includes(redirect)
      if (!isKnown) return json(400, { error: 'invalid_request' })
      stats.scopes.push(url.searchParams.get('scope') ?? '')
      stats.logins++
      const code = randomUUID()
      codes.set(code, url.searchParams.get('code_challenge') ?? '')
      const back = new URL(redirect)
      back.searchParams.set('code', code)
      back.searchParams.set('state', url.searchParams.get('state') ?? '')
      return void response.writeHead(302, { location: back.href }).end()
    }
    if (url.pathname === '/token') {
      const params = await form()
      if (own) {
        stats.secrets.push(params.get('client_secret') ?? '')
        if (params.get('client_secret') !== own.secret) return json(401, { error: 'invalid_client' })
        if (params.get('scope')) stats.scopes.push(params.get('scope') ?? '')
      }
      const verifier = createHash('sha256')
        .update(params.get('code_verifier') ?? '')
        .digest('base64url')
      const isRefresh = params.get('grant_type') === 'refresh_token'
      if (!isRefresh && codes.get(params.get('code') ?? '') !== verifier) return json(400, { error: 'invalid_grant' })
      codes.delete(params.get('code') ?? '')
      const token = randomBytes(16).toString('hex')
      tokens.add(token)
      return json(200, { access_token: token, token_type: 'Bearer', expires_in: 3600, refresh_token: randomUUID() })
    }
    if (url.pathname !== '/mcp') return void response.writeHead(404).end()
    if (!isAllowed(request)) {
      stats.refused++
      const challenge = `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`
      return void response
        .writeHead(401, isOauth ? { 'www-authenticate': challenge } : {})
        .end('{"error":"unauthorized"}')
    }
    await mcp(request, response)
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  onTestFinished(async () => {
    http.closeAllConnections()
    http.close()
  })
  return { url: `${base}/mcp`, notes, calls, stats, forgetLogins: () => tokens.clear() }
}

/**
 * The notes server without a sign-in, on this computer, which answers nothing until `up`: like the server of the Figma
 * app while the app is closed.
 */
export async function lateNotes() {
  const mcp = toNodeHandler(createMcpHandler(() => notesServer()))
  const http = createServer((request, response) => void mcp(request, response))
  // A port that is free now, and that nothing answers on until it is up.
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  const { port } = http.address() as AddressInfo
  await new Promise((resolve) => http.close(resolve))
  onTestFinished(async () => {
    http.closeAllConnections()
    http.close()
  })
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    up: async () => {
      http.listen(port, '127.0.0.1')
      await once(http, 'listening')
    },
  }
}

/** What a browser does with the sign-in page of the server: it follows the redirects back to the engine. */
export async function browser(url: string): Promise<void> {
  let next = url
  for (let hops = 0; hops < 5; hops++) {
    const response = await fetch(next, { redirect: 'manual' })
    const location = response.headers.get('location')
    if (!location) return
    next = new URL(location, next).href
  }
}

async function text(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString()
}
