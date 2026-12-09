import { readFileSync } from 'node:fs'
import type { CliServer } from '../adapter.ts'

// The servers of an `mcpServers` object, in the form most CLIs write it. Each adapter knows where its CLI keeps it.

/**
 * Whether a tool of a server that a CLI connects to itself, like Figma's, only reads, by its name. Those run without
 * asking, the others ask the user first, like the tools of the hub. Figma's `create_session` only starts the session that
 * every read of a file needs first, and changes nothing in a file, so it does not ask in every new project either. The
 * hub uses it too for the server of the Figma app, which says nothing about its tools.
 */
export const onlyReads = (tool: string) =>
  /^(get|list|search|read|find|whoami|download)(_|$)/.test(tool) || tool === 'create_session'

/** A JSON file, or `null` when it is not there or not JSON. */
export function readJson(path: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The texts of an object, like the headers or the environment of a server. */
export function textsOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  )
}

/**
 * The servers of an `mcpServers` object: a program with `command`, `args` and `env`, or an address with `url` and
 * `headers`. `sse`: the type, or the field, that names an address of the old SSE kind, which the hub cannot reach, so
 * those are left out. `expand` fills in what the CLI fills in, like the folder of a plugin.
 */
export function serversOf(
  value: unknown,
  project: string | null,
  { sse = 'sse', expand = (text: string) => text } = {},
): CliServer[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value).flatMap(([name, entry]): CliServer[] => {
    if (!entry || typeof entry !== 'object') return []
    const server = entry as Record<string, unknown>
    if (server.disabled === true || server.type === sse) return []
    if (typeof server.command === 'string' && server.command) {
      const args = Array.isArray(server.args) ? server.args.filter((arg) => typeof arg === 'string') : []
      const env = Object.fromEntries(Object.entries(textsOf(server.env)).map(([key, text]) => [key, expand(text)]))
      return [{ name, command: [server.command, ...args].map(expand), url: null, headers: {}, env, project }]
    }
    const url = [server.httpUrl, server.serverUrl, sse === 'url' ? null : server.url].find(
      (field): field is string => typeof field === 'string' && /^https?:\/\//.test(field),
    )
    return url ? [{ name, command: null, url: expand(url), headers: textsOf(server.headers), env: {}, project }] : []
  })
}
