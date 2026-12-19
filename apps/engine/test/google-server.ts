import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import type { GoogleServer } from '@vecdo/protocol'
import { onTestFinished } from 'vitest'

/** The client of the user's own, as the tests type it. */
export const CLIENT = { id: '1234-own.apps.googleusercontent.com', secret: 'GOCSPX-the-secret-of-the-client' }
export const READS = 'https://google.test/auth/mail.readonly'
export const WRITES = 'https://google.test/auth/mail.modify'

/**
 * An MCP server like Google's for mail and calendar, as they answered on 2026-12-19: no app can register, only a client
 * of the user's own signs in, with its secret. It lists its tools to everyone and wants a sign-in only when one is used,
 * lists scopes that change something too, names itself in the answer of a sign-in (`iss`), and renews a sign-in without
 * giving a new refresh token. `answers` says what a tool gives. `accounts`: the server whose sign-in this one uses, since
 * all of Google has one.
 */
export async function startGoogle(
  answers: (tool: string, args: Record<string, unknown>) => unknown = () => ({}),
  accounts?: { base: string; tokens: Set<string> },
) {
  const asked = { scopes: [] as string[], urls: [] as URL[], renewing: 0, renewals: 0, calls: [] as string[] }
  /** What the server does from now on, which a test changes. */
  const does = {
    /** The scope it says it gave. `undefined`: it does not say. */
    gives: READS as string | undefined,
    /** What the page of the sign-in comes back with instead of a code, like "access_denied". */
    refuses: null as string | null,
    /** The page of the sign-in says something and never comes back. */
    staysOpen: false,
    /** It answers a renewal with an error of its own, like when it is down for a moment. */
    isDown: false,
    /** Held back until it is resolved, to see what happens while a sign-in is renewed. */
    renewsAfter: Promise.resolve() as Promise<void>,
  }
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const tokens = accounts?.tokens ?? new Set<string>()
  const refreshes = new Set<string>()
  let base = ''

  const http = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', base)
    const json = (status: number, body: unknown, headers = {}) =>
      void response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      return json(200, {
        ...{ resource: `${base}/mcp/v1self`, authorization_servers: [`${accounts?.base ?? base}/`] },
        scopes_supported: [WRITES, READS],
      })
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, {
        ...{ issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token` },
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['plain', 'S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        authorization_response_iss_parameter_supported: true,
      })
    }
    if (url.pathname === '/authorize') {
      asked.urls.push(url)
      asked.scopes.push(url.searchParams.get('scope') ?? '')
      const redirect = url.searchParams.get('redirect_uri') ?? ''
      // A client for a desktop app may come back to any port of this computer, and nowhere else.
      if (url.searchParams.get('client_id') !== CLIENT.id || !redirect.startsWith('http://127.0.0.1:')) {
        return json(400, { error: 'invalid_request' })
      }
      if (does.staysOpen) return json(403, { error: 'client_user_mismatch' })
      const back = new URL(redirect)
      back.searchParams.set('state', url.searchParams.get('state') ?? '')
      back.searchParams.set('iss', base)
      if (does.refuses) back.searchParams.set('error', does.refuses)
      else {
        const code = randomUUID()
        const isS256 = url.searchParams.get('code_challenge_method') === 'S256'
        codes.set(code, { challenge: isS256 ? (url.searchParams.get('code_challenge') ?? '') : 'none', redirect })
        back.searchParams.set('code', code)
      }
      return void response.writeHead(302, { location: back.href }).end()
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(await text(request))
      if (form.get('client_id') !== CLIENT.id || form.get('client_secret') !== CLIENT.secret) {
        return json(401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' })
      }
      const isRenewal = form.get('grant_type') === 'refresh_token'
      if (form.get('scope')) asked.scopes.push(form.get('scope') ?? '')
      if (isRenewal) {
        asked.renewing++
        await does.renewsAfter
        if (does.isDown) return void response.writeHead(503).end('<html>Try again later</html>')
        if (!refreshes.has(form.get('refresh_token') ?? '')) {
          return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })
        }
        asked.renewals++
      } else {
        const code = codes.get(form.get('code') ?? '')
        const verifier = createHash('sha256')
          .update(form.get('code_verifier') ?? '')
          .digest('base64url')
        if (!code || code.challenge !== verifier || code.redirect !== form.get('redirect_uri')) {
          return json(400, { error: 'invalid_grant' })
        }
        codes.delete(form.get('code') ?? '')
      }
      const token = `ya29.${randomBytes(24).toString('hex')}`
      tokens.add(token)
      const refresh = `1//0${randomBytes(24).toString('hex')}`
      if (!isRenewal) refreshes.add(refresh)
      return json(200, {
        ...{ access_token: token, token_type: 'Bearer', expires_in: 3599 },
        ...(isRenewal ? {} : { refresh_token: refresh }),
        ...(does.gives === undefined ? {} : { scope: does.gives }),
      })
    }
    if (!url.pathname.startsWith('/mcp')) return json(404, {})
    if (request.method !== 'POST') return void response.writeHead(405).end()
    const { id, method, params } = JSON.parse(await text(request))
    if (id === undefined) return void response.writeHead(202).end()
    const result = (of: unknown) => ({ jsonrpc: '2.0', id, result: of })
    if (method === 'initialize') {
      const server = { name: 'StatelessServer', version: 'ESF' }
      const { protocolVersion } = params
      return json(200, result({ capabilities: { tools: {} }, protocolVersion, serverInfo: server }))
    }
    if (method === 'tools/list') return json(200, result({ tools: TOOLS }))
    if (method !== 'tools/call') return json(200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'No' } })
    const said = (words: string, isError = false) => ({ content: [{ type: 'text', text: words }], isError })
    if (!tokens.has(request.headers.authorization?.replace(/^Bearer /, '') ?? '')) {
      const header = { 'www-authenticate': 'Bearer realm="https://google.test/", error="invalid_token"' }
      return json(401, result(said('Request had invalid authentication credentials.', true)), header)
    }
    asked.calls.push(params.name)
    if (params.name === 'list_calendars') {
      const header = { 'www-authenticate': `Bearer error="insufficient_scope", scope="${WRITES}"` }
      return json(403, result(said('Request had insufficient authentication scopes.', true)), header)
    }
    const answer = answers(params.name, params.arguments ?? {})
    json(
      200,
      result(
        typeof answer === 'string' ? said(answer) : { ...said(JSON.stringify(answer)), structuredContent: answer },
      ),
    )
  })
  http.listen(0, '127.0.0.1')
  await once(http, 'listening')
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  onTestFinished(async () => {
    http.closeAllConnections()
    http.close()
  })
  const server: GoogleServer = { name: 'gmail', label: 'Gmail', url: `${base}/mcp/v1self`, scope: READS }
  return {
    ...{ server, base, url: server.url, asked, does, tokens, refreshes },
    /** An hour passes: the tokens for using tools end, and the sign-in is renewed with the one that lasts. */
    anHourPasses: () => tokens.clear(),
    /** The user takes the access back in their Google Account, or it expires. */
    takeBack: () => {
      tokens.clear()
      refreshes.clear()
    },
  }
}

const tool = (name: string, readOnlyHint: boolean) => ({
  ...{ name, description: name, inputSchema: { type: 'object', properties: {} } },
  annotations: { readOnlyHint, destructiveHint: false },
})

const TOOLS = [
  ...[tool('search_threads', true), tool('list_events', true), tool('list_calendars', true)],
  ...[tool('create_draft', false), tool('trash_thread', false)],
]
