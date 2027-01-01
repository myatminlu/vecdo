// What the fake CLIs do with a message, the hub and the skills, after each has found them in its own way.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

/**
 * What the user asks for in a message. It stands behind what Vecdo tells the agent of work that they had stopped, and
 * before that of a turn which only answered them then.
 */
export const askedFor = (said) => said.replace(/^(\(The user had [^)]*\)\n\n)?(\(Vecdo, the app: at [^)]*\)\n\n)?/, '')

/** The names of the tools of the hub, as an agent sees them. */
export async function hubTools(url, headers) {
  const client = new Client({ name: 'fake-agent', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
    return (await client.listTools()).tools.map(({ name }) => name).join(' ')
  } catch (error) {
    return `failed: ${error.message}`
  } finally {
    await client.close()
  }
}

/** How long the real CLIs wait for a call that says nothing at most, or less for a test, which does not wait for minutes. */
const PATIENCE_MS = Number(process.env.FAKE_PATIENCE_MS ?? 5 * 60_000)

/**
 * Calls a tool of the hub, like an agent does, and gives what it answered. `patienceMs`: how long the settings of the
 * server let the call take, each CLI in its own way. Without that the CLI gives the call up after a limit of its own.
 */
export async function callHub(url, headers, name, args, patienceMs = PATIENCE_MS) {
  const client = new Client({ name: 'fake-agent', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
    const { content } = await client.callTool({ name, arguments: args }, { timeout: patienceMs })
    return content.map((part) => part.text ?? '').join('')
  } catch (error) {
    return `failed: ${error.message}`
  } finally {
    await client.close()
  }
}

/** The names of the skills in some folders, like a CLI reads them: one folder with a SKILL.md per skill. */
export function skillsIn(folders) {
  const names = folders.flatMap((folder) => {
    try {
      return readdirSync(folder).filter((name) => statSync(join(folder, name, 'SKILL.md'), { throwIfNoEntry: false }))
    } catch {
      return []
    }
  })
  return [...new Set(names)].sort().join(' ')
}
